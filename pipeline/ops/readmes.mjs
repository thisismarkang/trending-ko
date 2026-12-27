#!/usr/bin/env node
// 설명서 다시 받기: 자동 실행(GitHub Actions)에서 초안을 쓰거나 검사하기 전에, 설명서 원문만 다시 받아 .cache/readme/ 에 둡니다.
//
//   node pipeline/ops/readmes.mjs [--slug=a,b]
//
// 왜 필요한가: 설명서 원문은 남의 글이라 저장소에 올리지 않습니다(.cache 는 올리지 않는 폴더). 그래서 자동 실행의 새 작업에는 설명서가 없습니다.
// 수집을 통째로 다시 돌리지 않고, 수집이 적어 둔 사실(data/repos/<slug>.json 의 readme.path, defaultBranch)로 파일 하나씩만 받습니다.
//   - raw.githubusercontent.com 에서 받으므로 GitHub API 한도를 쓰지 않고, 열쇠도 보내지 않습니다.
//   - 받은 글의 지문(sha256)이 수집 때 적어 둔 값과 같을 때만 저장합니다. 다르면(수집 뒤에 설명서가 바뀜) 건너뜁니다.
//     초안 검사는 "수집이 본 그 설명서"를 기준으로 해야 하기 때문입니다. 건너뛴 저장소는 다음 수집 뒤에 다시 됩니다.
//   - 기본 대상은 가장 최근 스냅샷의 저장소와, 초안이나 번역이 남은 저장소(draft/worklist.mjs)입니다. --slug 로 직접 고를 수 있습니다.
import path from 'node:path';
import { DIR } from '../lib/paths.mjs';
import { readText } from '../lib/io.mjs';
import { latestSnapshot } from '../lib/store.mjs';
import { isValidSlug, isValidFullName, toSlug } from '../lib/slug.mjs';
import { createGithub } from '../lib/github.mjs';
import { loadBlocked } from '../draft/select.mjs';
import { listWork, waitingSlugs } from '../draft/worklist.mjs';
import { isMain, isPlainObject, readJsonSafe, writeTextAtomic, parseOptions, oneLine, sha256 } from './util.mjs';

const PATH_RE = /^[A-Za-z0-9._-]{1,60}$/; // 설명서는 저장소 맨 위의 파일만 받습니다.

/**
 * 돌려주는 값: { ok, summary, saved: [slug], same: [slug], changed: [slug], missing: [slug], failed: [{ slug, error }] }
 *   saved: 새로 받아 저장함, same: 이미 같은 글이 있어 그대로 둠, changed: 수집 뒤에 바뀌어 건너뜀, missing: 받을 설명서가 없음
 */
export async function fetchReadmes({ slugs, dirs = DIR, gh, log = () => {} }) {
  const saved = [];
  const same = [];
  const changed = [];
  const missing = [];
  const failed = [];
  for (const slug of slugs) {
    if (!isValidSlug(slug)) continue;
    const repo = readJsonSafe(path.join(dirs.repos, `${slug}.json`));
    const info = isPlainObject(repo?.readme) ? repo.readme : null;
    const usable =
      isPlainObject(repo) &&
      isValidFullName(repo.fullName) &&
      toSlug(repo.fullName) === slug &&
      repo.status?.exists !== false &&
      info?.found === true &&
      typeof info.path === 'string' &&
      PATH_RE.test(info.path) &&
      typeof info.sha256 === 'string' &&
      /^[0-9a-f]{64}$/.test(info.sha256);
    if (!usable) {
      missing.push(slug);
      continue;
    }
    const file = path.join(dirs.readmeCache, `${slug}.md`);
    const have = readText(file, null);
    if (have !== null && sha256(have) === info.sha256) {
      same.push(slug);
      continue;
    }
    try {
      const branch = typeof repo.defaultBranch === 'string' && repo.defaultBranch ? repo.defaultBranch : 'HEAD';
      const text = await gh.getRaw(repo.fullName, branch, info.path, { ttlHours: 1 });
      if (typeof text !== 'string') {
        missing.push(slug);
      } else if (sha256(text) !== info.sha256) {
        changed.push(slug);
      } else {
        writeTextAtomic(file, text);
        saved.push(slug);
      }
    } catch (e) {
      failed.push({ slug, error: oneLine(String(e?.message ?? e), 200) });
      log(`설명서를 받지 못했습니다 ${slug}: ${oneLine(String(e?.message ?? e), 200)}`);
    }
  }
  const parts = [`설명서 ${saved.length}개 받음`];
  if (same.length) parts.push(`${same.length}개는 이미 있음`);
  if (changed.length) parts.push(`${changed.length}개는 수집 뒤에 바뀌어 건너뜀`);
  if (missing.length) parts.push(`${missing.length}개는 받을 설명서가 없음`);
  if (failed.length) parts.push(`${failed.length}개 실패`);
  // 하나도 못 받고 실패만 있으면(인터넷이 안 되는 경우) 실패로 칩니다.
  const ok = !(failed.length > 0 && saved.length + same.length === 0);
  return { ok, summary: `${parts.join(', ')}.`, saved, same, changed, missing, failed };
}

/** 실행 입구. deps는 시험용입니다: { dirs, gh, fetchImpl, snapshot, log } */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log ?? ((line) => console.log(line));
  const dirs = deps.dirs ?? DIR;
  const { values, errors } = parseOptions(argv, { slug: 'string' });
  if (errors.length) {
    for (const e of errors) log(e);
    return { ok: false, summary: errors.join(' ') };
  }
  try {
    let slugs;
    if (values.slug) {
      slugs = values.slug.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    } else {
      const snapshot = deps.snapshot !== undefined ? deps.snapshot : latestSnapshot();
      // 밀린 초안, 빈 번역, 넓힌 저장소, 묶음으로 보낸 번역도 설명서가 있어야 쓰고 검사할 수 있습니다.
      let blocked = new Map();
      try {
        if (dirs.config) blocked = loadBlocked(dirs);
      } catch (e) {
        // 여기서 멈추면 승인 처리까지 막힙니다. 빼 달라는 목록은 초안을 쓰는 곳과 받는 곳이 다시 지킵니다.
        log(`빼 달라는 목록을 읽지 못했습니다: ${oneLine(String(e?.message ?? e), 200)}`);
      }
      const left = listWork({ dirs, snapshot, blocked });
      slugs = [...left.today, ...left.backlog, ...left.translate, ...left.expand, ...(dirs.runs || dirs.batches ? waitingSlugs(dirs) : [])];
    }
    slugs = [...new Set(slugs)].filter(isValidSlug);
    if (!slugs.length) {
      const summary = '설명서를 받을 저장소가 없습니다(스냅샷이 없습니다).';
      log(summary);
      return { ok: true, summary, saved: [] };
    }
    // 열쇠는 넘기지 않습니다(파일 받기에는 필요 없습니다).
    const gh = deps.gh ?? createGithub({ token: '', cacheDir: dirs.githubCache ?? DIR.githubCache, ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}) });
    const result = await fetchReadmes({ slugs, dirs, gh, log });
    log(`설명서 다시 받기를 ${result.ok ? '마쳤습니다' : '하지 못했습니다'}. ${result.summary}`);
    return result;
  } catch (e) {
    const summary = `설명서 다시 받기에 실패했습니다: ${oneLine(String(e?.message ?? e), 300)}`;
    log(summary);
    return { ok: false, summary, saved: [] };
  }
}

if (isMain(import.meta.url)) {
  const result = await main();
  process.exitCode = result.ok ? 0 : 1;
}
