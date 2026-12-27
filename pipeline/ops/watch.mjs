#!/usr/bin/env node
// 공개한 저장소 감시: 승인된 글이 있는 저장소가 사라졌거나 주인이 바뀌었는지 확인하고, 그렇다면 설치 안내를 숨깁니다.
//
//   node pipeline/ops/watch.mjs [--max=<n>]
//
// 수집(pipeline/collect)은 오늘 Trending 목록에 있는 저장소만 확인합니다. 이 프로그램은 수집 뒤에 돌면서,
// 오늘 목록에 없는 "승인된 글이 있는 저장소"를 맡습니다.
//   - 저장소 하나에 GitHub API 1회(`/repos/{owner}/{repo}`)만 씁니다. pipeline/lib/github.mjs 의 createGithub 를 씁니다.
//   - 하루 상한(--max, 기본 100개)이 있습니다. 확인한 지 가장 오래된 것부터 봅니다. 남은 것은 다음 날 이어서 봅니다.
//   - GitHub 호출 한도에 닿으면 거기서 멈추고, 한 데까지 저장한 뒤 0으로 끝냅니다.
//   - 고치는 것은 data/repos/<slug>.json 의 status 칸뿐입니다(계약 2.2). 판정(쉬운 정도 등)은 건드리지 않습니다.
//   - 한 번 숨긴 설치 안내는 이 프로그램이 다시 켜지 않습니다. 운영자가 확인하고 직접 풉니다.
//   - 저장소 이름·주인 이름은 바깥에서 온 글이라, 사유 글에 넣을 때 이름에 쓸 수 있는 글자만 남깁니다.
// 실행 파일이 새로 생겼는지는 여기서 보지 않습니다(호출이 더 필요합니다). 그 확인은 그 저장소가 다시 Trending 에 나올 때 수집이 합니다.
import path from 'node:path';
import { DIR } from '../lib/paths.mjs';
import { kstIso, kstDate } from '../lib/kst.mjs';
import { latestSnapshot } from '../lib/store.mjs';
import { isValidFullName, toSlug } from '../lib/slug.mjs';
import { createGithub, RateLimitError, GithubHttpError, GithubNetworkError } from '../lib/github.mjs';
import { slugsIn } from './prs.mjs';
import { isMain, isPlainObject, readJsonSafe, writeJsonAtomic, parseOptions, oneLine, recordRunStep } from './util.mjs';

const DEFAULT_MAX = 100;
// 사유 글은 수집(pipeline/collect/facts.mjs)이 쓰는 글과 같은 뜻으로 맞췄습니다.
const HIDE_MISSING = '저장소를 찾을 수 없습니다(지워졌거나 비공개로 바뀌었습니다). 설치 안내를 숨깁니다.';
const HIDE_RETURNED = '한동안 찾을 수 없다가 다시 나타난 저장소입니다. 운영자가 다시 확인할 때까지 설치 안내를 숨깁니다.';
const HIDE_NEW_ID = '저장소 번호가 바뀌었습니다. 같은 이름으로 새로 만든 저장소일 수 있어 설치 안내를 숨깁니다.';

function str(v) {
  return typeof v === 'string' ? v : '';
}

function cleanName(v) {
  return str(v).replace(/[^A-Za-z0-9._/-]/g, '').slice(0, 80);
}

/**
 * 이전 사실(prev)과 방금 받은 저장소 정보(api, 없으면 null = 404)로 새 status 를 만듭니다. 인터넷 없이 되는 계산입니다.
 * 돌려주는 값: { status, event }  — event: '' | 'gone' | 'returned' | 'changed' (이번에 새로 숨긴 까닭)
 */
export function nextStatus({ prev, api, checkedAt }) {
  const old = isPlainObject(prev?.status) ? prev.status : {};
  const base = { ...old, exists: true, lastCheckedAt: checkedAt, installGuideHidden: old.installGuideHidden === true, hideReason: old.installGuideHidden === true ? str(old.hideReason) : '' };

  if (!isPlainObject(api)) {
    const first = old.exists !== false;
    return { status: { ...base, exists: false, installGuideHidden: true, hideReason: HIDE_MISSING }, event: first ? 'gone' : '' };
  }

  let event = '';
  let reason = '';
  const fullName = str(prev?.fullName);
  const login = str(api.owner?.login);
  const nowName = str(api.full_name);
  if (old.exists === false) {
    event = 'returned';
    reason = HIDE_RETURNED;
  }
  if (Number.isFinite(prev?.repoId) && Number.isFinite(api.id) && prev.repoId !== api.id) {
    event = 'changed';
    reason = HIDE_NEW_ID;
  } else if (str(prev?.ownerLogin) && login && prev.ownerLogin.toLowerCase() !== login.toLowerCase()) {
    event = 'changed';
    reason = `저장소 주인이 바뀌었습니다(전: ${cleanName(prev.ownerLogin)}, 지금: ${cleanName(login)}). 설치 안내를 숨깁니다.`;
  } else if (nowName && fullName && nowName.toLowerCase() !== fullName.toLowerCase() && nowName.toLowerCase() !== str(old.acceptedFullName).toLowerCase()) {
    // 운영자가 확인하고 받아들인 이름(status.acceptedFullName)이면 달라진 것으로 치지 않습니다.
    event = 'changed';
    reason = `저장소가 다른 이름(${cleanName(nowName)})으로 옮겨졌습니다. 설치 안내를 숨깁니다.`;
  }

  const status = { ...base };
  if (nowName && fullName && nowName.toLowerCase() !== fullName.toLowerCase() && isValidFullName(nowName)) status.movedTo = nowName;
  else delete status.movedTo;
  if (reason) {
    // 이미 숨겨져 있었고 같은 사유면 새 일로 치지 않습니다(매일 같은 알림이 나가지 않게).
    if (old.installGuideHidden === true && str(old.hideReason) === reason) event = '';
    status.installGuideHidden = true;
    status.hideReason = reason;
  }
  return { status, event };
}

/**
 * 돌려주는 값: { ok, summary, apiCalls, checked, hidden: [{ slug, reason }], left, limited }
 *   deps: { dirs, gh, snapshot, now, max, log }
 */
export async function watch({ dirs = DIR, gh, snapshot = null, now = () => new Date(), max = DEFAULT_MAX, log = () => {} } = {}) {
  const today = new Set((snapshot?.items || []).map((it) => it?.slug).filter((s) => typeof s === 'string'));
  const targets = [];
  let noFacts = 0;
  for (const slug of slugsIn(dirs.tools)) {
    if (today.has(slug)) continue; // 오늘 목록에 있는 것은 수집이 방금 확인했습니다.
    const repo = readJsonSafe(path.join(dirs.repos, `${slug}.json`));
    if (!isPlainObject(repo) || !isValidFullName(repo.fullName) || toSlug(repo.fullName) !== slug) {
      noFacts++;
      continue;
    }
    targets.push({ slug, repo, last: str(repo.status?.lastCheckedAt) });
  }
  // 확인한 지 오래된 것부터(한 번도 안 본 것이 맨 앞)
  targets.sort((a, b) => a.last.localeCompare(b.last) || a.slug.localeCompare(b.slug));
  const todo = targets.slice(0, Math.max(0, max));

  const hidden = [];
  const failed = [];
  let checked = 0;
  let limited = false;
  for (const { slug, repo } of todo) {
    let res;
    try {
      res = await gh.get(`/repos/${repo.fullName}`, { ttlHours: 20 });
    } catch (e) {
      if (e instanceof RateLimitError) {
        limited = true;
        log(`GitHub 호출 한도에 닿아 감시를 멈춥니다: ${oneLine(e.message, 200)}`);
        break;
      }
      if (e instanceof GithubHttpError && e.status !== 401) {
        failed.push(slug);
        continue; // 이 저장소만 건너뛰고 다음으로 갑니다.
      }
      if (e instanceof GithubNetworkError) {
        failed.push(slug);
        if (failed.length >= 3 && checked === 0) throw e; // 처음부터 계속 연결이 안 되면 그만둡니다.
        continue;
      }
      throw e;
    }
    const api = res.status === 404 || !isPlainObject(res.data) ? null : res.data;
    const { status, event } = nextStatus({ prev: repo, api, checkedAt: res.savedAt || kstIso(now()) });
    writeJsonAtomic(path.join(dirs.repos, `${slug}.json`), { ...repo, status });
    checked++;
    if (event) {
      hidden.push({ slug, reason: status.hideReason });
      log(`설치 안내 숨김 ${slug}: ${status.hideReason}`);
    }
  }

  const left = targets.length - checked;
  const parts = [`승인된 글의 저장소 ${checked}개 확인`];
  if (hidden.length) parts.push(`설치 안내를 새로 숨긴 것 ${hidden.length}개(${hidden.slice(0, 3).map((h) => h.slug).join(', ')}${hidden.length > 3 ? ' 등' : ''})`);
  if (failed.length) parts.push(`확인하지 못한 것 ${failed.length}개`);
  if (left > 0) parts.push(`${left}개는 ${limited ? 'GitHub 호출 한도 때문에' : '하루 상한 때문에'} 다음에 확인`);
  if (noFacts) parts.push(`저장소 사실이 없어 건너뛴 것 ${noFacts}개`);
  if (!targets.length) parts.length = 0;
  const summary = parts.length ? `${parts.join(', ')}.` : '오늘 목록 밖에서 확인할 승인된 글이 없습니다.';
  return { ok: true, summary, apiCalls: gh.calls ?? 0, checked, hidden, left, limited };
}

/** 실행 입구. deps는 시험용입니다: { dirs, gh, fetchImpl, token, snapshot, now, log } */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log ?? ((line) => console.log(line));
  const now = deps.now ?? (() => new Date());
  const dirs = deps.dirs ?? DIR;
  const { values, errors } = parseOptions(argv, { max: 'int' });
  if (errors.length) {
    for (const e of errors) log(e);
    return { ok: false, summary: errors.join(' ') };
  }
  const startedAt = kstIso(now());
  let gh = null;
  let result;
  try {
    gh =
      deps.gh ??
      createGithub({
        token: deps.token ?? process.env.GITHUB_TOKEN,
        cacheDir: dirs.githubCache ?? DIR.githubCache,
        now,
        ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
        ...(deps.retryDelayMs !== undefined ? { retryDelayMs: deps.retryDelayMs } : {}),
      });
    const snapshot = deps.snapshot !== undefined ? deps.snapshot : latestSnapshot();
    result = await watch({ dirs, gh, snapshot, now, ...(values.max !== undefined ? { max: values.max } : {}), log });
    log(`공개한 저장소 감시를 마쳤습니다. ${result.summary}`);
  } catch (e) {
    const message = oneLine(String(e?.message ?? e), 300);
    result = { ok: false, summary: `공개한 저장소 감시에 실패했습니다: ${message}`, apiCalls: gh?.calls ?? 0, error: message };
    log(result.summary);
  }
  if (deps.recordRun !== false && (result.checked > 0 || !result.ok)) {
    try {
      recordRunStep(dirs.runs, kstDate(now()), { name: 'watch', startedAt, endedAt: kstIso(now()), ok: result.ok, summary: result.summary, apiCalls: result.apiCalls ?? 0, error: result.error ?? '' });
    } catch {
      // 실행 기록을 못 써도 감시 결과는 그대로 둡니다.
    }
  }
  return result;
}

if (isMain(import.meta.url)) {
  const result = await main();
  process.exitCode = result.ok ? 0 : 1;
}
