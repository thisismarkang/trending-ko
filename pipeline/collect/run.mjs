// 매일 수집: Trending 받기 → 스냅샷 → 저장소 사실·설명서·별 기록 (계약 5절)
//
// 쓰는 법:  node pipeline/collect/run.mjs [--date=YYYY-MM-DD] [--from-file=<html>] [--force] [--max-api=<n>] [--no-history] [--expand] [--offline]
//
// API 호출을 아끼는 순서(열쇠가 없으면 시간당 60회뿐입니다):
//   1) 오늘 항목의 저장소 정보 → 2) 별 이력 1쪽 → 2.5) 전체 파일 목록 → 3) 배포 파일 → 4) 별 이력 2쪽
//   → 4.5) 초안·번역이 밀린 저장소의 사실 다시 받기 → 5) 묶음 조회·후보 넓히기
// 한도(--max-api 또는 GitHub 한도)에 닿으면 거기서 멈추고, 한 데까지 저장한 뒤 0으로 끝냅니다.
// 다음 실행은 받아 둔 것(.cache/github)을 다시 쓰고 빠진 것만 채웁니다.
// 스냅샷은 Trending을 읽은 직후에 쓰고(하루 한 번만 읽기 위해), 나머지 파일은 다 계산한 뒤에 한꺼번에 씁니다.
//
// --offline (판정 규칙을 고친 뒤 다시 판정할 때 씁니다)
//   인터넷에 전혀 나가지 않고, 받아 둔 것(.cache/github)만 써서 — 기한이 지났어도 — 사실을 다시 만듭니다.
//   - 그날 스냅샷이 이미 있어야 합니다(Trending을 새로 받지 않습니다).
//   - 저장소 정보나 설명서를 받아 둔 것이 없는 저장소는 이전 사실을 그대로 둡니다.
//   - 전체 파일 목록·배포 파일을 받아 둔 것이 없으면 빈 목록으로 판정합니다(수집 때 못 받았을 때와 같습니다).
//   - 별 이력은 이전 것을 그대로 두고, 묶음 조회·후보 넓히기는 하지 않습니다.
//   - 이용 조건 원문(data/licenses)도 받아 둔 것으로 만듭니다. NOTICE 가 있는데 받아 둔 것이 없으면 쓰지 않고 다음 수집에 맡깁니다.
//   - 그날 목록에 없는 추적 저장소(data/repos)도 받아 둔 것이 있으면 같이 다시 판정합니다.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, DIR } from '../lib/paths.mjs';
import { kstDate, kstIso, kstHuman } from '../lib/kst.mjs';
import { readJson, readText, exists, listJsonNames, removeFile } from '../lib/io.mjs';
import { loadConfig } from '../lib/store.mjs';
import { isValidSlug, isValidFullName, toSlug } from '../lib/slug.mjs';
import { createGithub, RateLimitError, BudgetError, GithubHttpError, GithubNetworkError } from '../lib/github.mjs';
import { parseTrending, fetchTrending, TRENDING_URL } from './trending.mjs';
import { fetchRepoInputs, fetchReleaseNames, fetchTreePaths, addTreePaths, buildFacts, fallbackEvaluate, saveReadme } from './facts.mjs';
import { fetchLicenseExtras, planLicenseFile } from './licenses.mjs';
import { hasTranslation } from '../draft/license-doc.mjs';
import { needsHistory, needsSecondPage, fetchHistoryPage, mergeHistory, buildStars } from './stars.mjs';
import { runBatch } from './batch.mjs';
import { findCandidates, readTopicsConfig, expandDir, recentlyPassed, buildExpandList } from './expand.mjs';
import { loadBlocked } from '../draft/select.mjs';
import { listWork } from '../draft/worklist.mjs';
import { writeJsonAtomic, isMain, isDateString, numOrNull } from './util.mjs';

const DEFAULT_MAX_API = 200;
const MAX_REFRESH = 10; // 초안·번역이 밀린 저장소의 사실을 하루에 다시 받는 수(하나에 API 3번)

/** 명령 옵션을 읽습니다. 모르는 옵션은 오타일 수 있어 오류로 알립니다. */
export function parseOptions(argv) {
  const o = { date: null, fromFile: null, force: false, maxApi: DEFAULT_MAX_API, noHistory: false, expand: false, offline: false };
  for (const a of argv) {
    if (a === '--force') o.force = true;
    else if (a === '--no-history') o.noHistory = true;
    else if (a === '--expand') o.expand = true;
    else if (a === '--offline') o.offline = true;
    else if (a.startsWith('--date=')) {
      o.date = a.slice('--date='.length);
      if (!isDateString(o.date)) throw new Error(`--date 는 YYYY-MM-DD 모양이어야 합니다: ${o.date}`);
    } else if (a.startsWith('--from-file=')) {
      o.fromFile = a.slice('--from-file='.length);
      if (!o.fromFile) throw new Error('--from-file 뒤에 파일 경로를 적어 주세요.');
    } else if (a.startsWith('--max-api=')) {
      const n = Number(a.slice('--max-api='.length));
      if (!Number.isInteger(n) || n < 0) throw new Error(`--max-api 는 0 이상의 정수여야 합니다: ${a}`);
      o.maxApi = n;
    } else {
      throw new Error(`모르는 옵션입니다: ${a}`);
    }
  }
  if (o.offline && o.force && !o.fromFile) {
    throw new Error('--offline 에서는 Trending 화면을 새로 받지 않으므로 --force 를 함께 쓸 수 없습니다(--from-file 로 저장된 화면을 줄 때만 됩니다).');
  }
  return o;
}

/** 깨진 파일 하나 때문에 전체가 멈추지 않게, 못 읽으면 null로 칩니다. */
function readJsonSafe(p) {
  try {
    return readJson(p, null);
  } catch {
    return null;
  }
}

/** 판정 규칙(pipeline/rules/index.mjs)을 불러옵니다. 파일이 아직 없으면 '확인 중'으로 두는 대신 함수를 씁니다. */
async function loadEvaluate() {
  const file = path.join(ROOT, 'pipeline', 'rules', 'index.mjs');
  if (!exists(file)) return { evaluate: fallbackEvaluate, missing: true };
  const mod = await import(pathToFileURL(file).href);
  if (typeof mod.evaluate !== 'function') throw new Error('pipeline/rules/index.mjs 에 evaluate 함수가 없습니다.');
  return { evaluate: mod.evaluate, missing: false };
}

/** 그날 스냅샷을 구합니다. 이미 있으면 그대로 쓰고(--force 가 아니면), 없으면 Trending을 한 번 읽어 바로 씁니다. */
async function getSnapshot({ opts, date, today, dirs, now, fetchImpl }) {
  const file = path.join(dirs.snapshots, `${date}.json`);
  const existing = readJsonSafe(file);
  if (!opts.force && existing && Array.isArray(existing.items) && existing.items.length > 0) {
    return { snapshot: existing, note: `${date} 스냅샷이 이미 있어 Trending을 다시 받지 않음` };
  }

  let items;
  let collectedAt;
  let note;
  if (opts.fromFile) {
    const p = path.resolve(opts.fromFile);
    const html = readText(p, null);
    if (html === null) throw new Error(`--from-file 로 준 파일이 없습니다: ${p}`);
    items = parseTrending(html);
    // 저장된 화면은 그 파일이 만들어진 때가 실제 수집 시각입니다(같은 날짜일 때만 믿습니다).
    const mtime = fs.statSync(p).mtime;
    collectedAt = kstDate(mtime) === date ? kstIso(mtime) : kstIso(now());
    note = '저장된 화면에서 읽음';
  } else {
    if (opts.offline) {
      const latest = listJsonNames(dirs.snapshots).filter(isDateString).sort().pop();
      const hint = latest ? ` 가장 최근 스냅샷은 ${latest} 입니다. --date=${latest} 를 붙여 다시 돌려 주세요.` : ' 먼저 --offline 없이 수집을 한 번 돌려 주세요.';
      throw new Error(`${date} 스냅샷이 없습니다. --offline 에서는 Trending 화면을 새로 받지 않습니다.${hint}`);
    }
    if (date !== today) {
      throw new Error(`${date} 스냅샷이 없습니다. 지난 날짜의 Trending은 다시 받을 수 없으니 --from-file 로 저장된 화면을 주세요.`);
    }
    ({ items } = await fetchTrending({ fetchImpl }));
    collectedAt = kstIso(now());
    note = 'Trending 새로 받음';
  }
  const snapshot = { date, collectedAt, source: TRENDING_URL, items };
  writeJsonAtomic(file, snapshot);
  return { snapshot, note };
}

/** 모든 스냅샷을 훑어 저장소마다 Trending에 나온 날짜들을 모읍니다. */
function seenDatesIndex(snapshotsDir, current) {
  const index = new Map();
  for (const name of listJsonNames(snapshotsDir)) {
    if (!isDateString(name)) continue;
    const snap = name === current.date ? current : readJsonSafe(path.join(snapshotsDir, `${name}.json`));
    for (const it of Array.isArray(snap?.items) ? snap.items : []) {
      if (typeof it?.slug !== 'string') continue;
      if (!index.has(it.slug)) index.set(it.slug, []);
      index.get(it.slug).push(name);
    }
  }
  return index;
}

async function collect(argv, deps, gate) {
  const opts = parseOptions(argv);
  const now = deps.now ?? (() => new Date());
  const dirs = { ...DIR, ...(deps.dirs ?? {}) };
  dirs.licenses = deps.dirs?.licenses ?? path.join(path.dirname(dirs.repos), 'licenses'); // 이용 조건 원문(계약 2.7)
  // 번역문이 남아 있는지 볼 곳. 폴더를 바꿔 넣은 시험에서는 넘겨받은 것만 봅니다(실제 content/ 를 보지 않게).
  const contentDirs = [deps.dirs ? deps.dirs.drafts : dirs.drafts, deps.dirs ? deps.dirs.tools : dirs.tools].filter(Boolean);
  const today = kstDate(now());
  const date = opts.date ?? today;
  const fetchImpl = deps.fetchImpl ?? fetch;

  const gh =
    deps.gh ??
    createGithub({
      token: deps.token ?? process.env.GITHUB_TOKEN,
      cacheDir: dirs.githubCache,
      fetchImpl,
      now,
      maxCalls: opts.maxApi,
      offline: opts.offline,
      ...(deps.retryDelayMs !== undefined ? { retryDelayMs: deps.retryDelayMs } : {}),
    });
  gate.gh = gh;

  // ---- 0) 스냅샷 ----
  const { snapshot, note: snapNote } = await getSnapshot({ opts, date, today, dirs, now, fetchImpl });
  const items = snapshot.items.filter((it) => it && isValidFullName(it.fullName) && isValidSlug(it.slug));
  if (!items.length) throw new Error(`${date} 스냅샷에 쓸 수 있는 항목이 없습니다.`);

  const config = deps.config ?? loadConfig();
  let evaluate = deps.evaluate;
  let rulesMissing = false;
  if (!evaluate) ({ evaluate, missing: rulesMissing } = await loadEvaluate());

  const newWork = (extra) => ({
    inputs: null,
    releases: null,
    history: undefined,
    miss: { repo: false, history: false, tree: false, releases: false, page2: false },
    error: '',
    ...extra,
  });
  const work = items.map((item) =>
    newWork({
      item,
      slug: item.slug,
      fullName: item.fullName,
      prev: readJsonSafe(path.join(dirs.repos, `${item.slug}.json`)),
      prevStars: readJsonSafe(path.join(dirs.stars, `${item.slug}.json`)),
    }),
  );
  const todaySlugs = new Set(work.map((w) => w.slug));

  // 오프라인(다시 판정)일 때는 그날 목록에 없는 추적 저장소도 받아 둔 것이 있으면 같이 다시 판정합니다.
  // 판정 규칙이 바뀌면 Trending에서 내려간 저장소의 판정도 같이 바뀌어야 하기 때문입니다. 별 기록은 건드리지 않습니다.
  const extras = [];
  if (opts.offline) {
    for (const slug of listJsonNames(dirs.repos)) {
      if (!isValidSlug(slug) || todaySlugs.has(slug)) continue;
      const prev = readJsonSafe(path.join(dirs.repos, `${slug}.json`));
      if (!prev || typeof prev !== 'object' || prev.status?.exists === false || !isValidFullName(prev.fullName) || toSlug(prev.fullName) !== slug) continue;
      extras.push(newWork({ item: null, slug, fullName: prev.fullName, prev, prevStars: null, extra: true }));
    }
  }
  const all = [...work, ...extras];

  const stats = { repoOk: 0, repoGone: 0, historyNew: 0, historyKept: 0, treeOk: 0, releasesOk: 0, treeTruncated: 0, page2: 0 };
  let limit = null; // 처음 만난 한도 오류

  /** 한도 오류(오프라인에서 받아 둔 것이 없는 경우 포함)와 저장소 하나짜리 오류는 여기서 받아 넘기고, 그 밖의 오류는 실행 전체를 실패시킵니다. */
  const handle = (e, w, what) => {
    if (e instanceof RateLimitError) {
      limit ??= e;
      w.miss[what] = true;
    } else if (e instanceof GithubHttpError && e.status !== 401) {
      w.error ||= e.message;
    } else {
      throw e;
    }
  };

  // ---- 1) 저장소 정보 (+ 설명서와 파일 확인은 API 한도를 쓰지 않음) ----
  for (const w of all) {
    try {
      w.inputs = await fetchRepoInputs({ fullName: w.fullName, gh, prev: w.prev, readmeDir: dirs.readmeCache, writeReadme: false });
      if (w.inputs.rawError) w.error ||= w.inputs.rawError;
      if (w.extra) continue;
      if (w.inputs.exists === false) stats.repoGone++;
      // 한도 때문에 기한 지난 받아 둔 정보로 대신했으면 "못 채움"으로 셉니다. 오프라인에서는 기한 지난 것을 쓰는 것이 정상입니다.
      else if (w.inputs.apiStale && !opts.offline) w.miss.repo = true;
      else if (!w.inputs.rawError) stats.repoOk++;
    } catch (e) {
      handle(e, w, 'repo');
    }
  }

  // ---- 2) 별 이력 1쪽 (오프라인에서는 이전 이력을 그대로 둡니다) ----
  for (const w of work) {
    w.history = w.prevStars?.history;
    if (opts.noHistory || opts.offline || w.inputs?.exists === false) continue;
    if (!needsHistory(w.prevStars, now())) {
      stats.historyKept++;
      continue;
    }
    try {
      const page = await fetchHistoryPage({ fullName: w.fullName, gh, page: 1, now: now() });
      w.history = mergeHistory(w.prevStars?.history, page, { page: 1, now: now() });
      if (page.state === 'ok') stats.historyNew++;
    } catch (e) {
      handle(e, w, 'history');
    }
  }

  // ---- 2.5) 저장소 전체 파일 목록 (하위 폴더의 SKILL.md 와 실행 파일을 보려고) ----
  for (const w of all) {
    if (!w.inputs?.api || w.inputs.exists === false) continue;
    try {
      const t = await fetchTreePaths({ fullName: w.fullName, branch: w.inputs.api.default_branch, gh });
      w.tree = t;
      if (addTreePaths(w.inputs, t)) {
        if (!w.extra) {
          stats.treeOk++;
          if (t.truncated) stats.treeTruncated++; // 파일이 아주 많아 GitHub가 목록을 잘라서 준 저장소
        }
      }
    } catch (e) {
      handle(e, w, 'tree');
    }
  }

  // ---- 2.7) 이용 조건 원문: NOTICE 와 이름이 다른 LICENSE (번역을 허락하는 라이선스만. API 한도를 쓰지 않음) ----
  const licenseOk = new Set(Array.isArray(config?.licenses?.translateAllowed) ? config.licenses.translateAllowed : []);
  const addLicense = async (w) => {
    if (licenseOk.has(w.inputs?.api?.license?.spdx_id)) await fetchLicenseExtras({ inputs: w.inputs, treeResult: w.tree, gh });
  };
  for (const w of all) await addLicense(w);

  // ---- 3) 배포 파일 이름 ----
  for (const w of all) {
    if (!w.inputs?.api || w.inputs.exists === false) continue;
    try {
      w.releases = await fetchReleaseNames({ fullName: w.fullName, gh });
      if (!w.extra) stats.releasesOk++;
    } catch (e) {
      handle(e, w, 'releases');
    }
  }

  // ---- 4) 별 이력 2쪽 (여유가 있을 때) ----
  if (!opts.noHistory && !opts.offline) {
    for (const w of work) {
      if (!needsSecondPage(w.history)) continue;
      try {
        const page = await fetchHistoryPage({ fullName: w.fullName, gh, page: 2, now: now() });
        if (page.state === 'ok') {
          w.history = mergeHistory(w.history, page, { page: 2, now: now() });
          stats.page2++;
        } else if (page.state === 'none') {
          w.history = { ...w.history, pages: 2 }; // 2쪽이 없다고 답했으니 다시 묻지 않습니다.
        }
      } catch (e) {
        handle(e, w, 'page2');
      }
    }
  }

  // 빼 달라는 요청을 받은 저장소는 다시 받지도, 새로 더하지도 않습니다. 목록을 읽지 못하면 그 두 가지를 하지 않습니다(수집은 그대로 합니다).
  let blocked = new Map();
  let blockedError = '';
  try {
    blocked = loadBlocked(dirs);
  } catch (e) {
    blockedError = String(e?.message ?? e);
  }

  // ---- 4.5) 초안이나 번역이 밀린 저장소의 사실 다시 받기 ----
  // 오늘 목록에 없는 저장소의 사실은 낡습니다. 설명서가 그사이 바뀌었으면 초안 프로그램이 설명서를 다시 받지 못해 영영 밀리므로, 할 일이 남은 것만 새로 받습니다.
  // 오래 안 본 것부터 돌아가며 받고, 자료를 다 받은 것만 고쳐 씁니다.
  const refreshed = [];
  const content = deps.dirs ?? dirs; // 폴더를 바꿔 넣은 시험에서는 넘겨받은 것만 봅니다.
  if (!opts.offline && date === today && !blockedError && content.drafts && content.tools) {
    const left = listWork({ dirs: { repos: dirs.repos, drafts: content.drafts, tools: content.tools, rejected: content.rejected }, snapshot, blocked });
    const load = (slugs) => slugs.filter((s) => !todaySlugs.has(s)).map((slug) => ({ slug, prev: readJsonSafe(path.join(dirs.repos, `${slug}.json`)) }));
    const oldFirst = (list) => list.sort((a, b) => String(a.prev?.updatedAt ?? '').localeCompare(String(b.prev?.updatedAt ?? '')));
    const wanted = [...oldFirst(load(left.backlog)), ...oldFirst(load([...left.expand, ...left.translate]))].slice(0, MAX_REFRESH);
    for (const { slug, prev } of wanted) {
      const w = newWork({ item: null, slug, fullName: prev.fullName, prev, prevStars: null });
      try {
        w.inputs = await fetchRepoInputs({ fullName: w.fullName, gh, prev, readmeDir: dirs.readmeCache, writeReadme: false });
        if (w.inputs.rawError || w.inputs.apiStale) continue;
        if (w.inputs.exists !== false && w.inputs.api) {
          w.tree = await fetchTreePaths({ fullName: w.fullName, branch: w.inputs.api.default_branch, gh });
          addTreePaths(w.inputs, w.tree);
          w.releases = await fetchReleaseNames({ fullName: w.fullName, gh });
          await addLicense(w);
        }
        refreshed.push(w);
      } catch (e) {
        if (e instanceof RateLimitError) break;
        if (!(e instanceof GithubNetworkError) && !(e instanceof GithubHttpError && e.status !== 401)) throw e;
      }
    }
  }

  // ---- 5) 묶음 조회·후보 넓히기 (오늘 날짜로 돌릴 때만: 지금 받은 숫자를 지난 날짜에 적으면 안 되므로. 오프라인에서는 하지 않음) ----
  const extraNotes = [];
  let batchUpdates = [];
  const expandWork = [];
  const expandFile = path.join(expandDir(dirs), `${date}.json`);
  const expandRecord = readJsonSafe(expandFile);
  const listOf = (v) => (Array.isArray(v) ? v : []).filter((x) => isValidSlug(x?.slug));
  const alreadyAdded = listOf(expandRecord?.added);
  if (opts.expand) {
    // 오늘 기록이 깨졌거나 쓰다 만 날에도 하루 몫을 넘기지 않게, 저장소 사실에 적힌 "더한 날"도 함께 봅니다.
    const facts = listJsonNames(dirs.repos).map((s) => readJsonSafe(path.join(dirs.repos, `${s}.json`)));
    for (const r of facts) {
      if (r?.expand?.addedAt !== date || !isValidSlug(r.slug) || alreadyAdded.some((a) => a.slug === r.slug)) continue;
      alreadyAdded.push({ slug: r.slug, topic: String(r.expand.topic ?? ''), label: String(r.expand.label ?? '') });
    }
  }
  const alreadyPassed = listOf(expandRecord?.passed);
  let newlyPassed = [];
  /** 후보를 오늘 항목과 같은 자료로 판정해 받을지 정합니다. 받은 것은 expandWork 에 넣습니다. */
  const acceptCandidate = async (c) => {
    const w = { ...c, inputs: null, releases: [], history: undefined, error: '' };
    w.inputs = await fetchRepoInputs({ fullName: c.fullName, gh, readmeDir: dirs.readmeCache, apiData: c.api, writeReadme: false });
    if (w.inputs.rawError) return { ok: false }; // 일시적인 실패. 다음에 다시 봅니다.
    if (!w.inputs.readme.found) return { ok: false, reason: '설명서가 없음' };
    // 전체 파일 목록과 배포 파일(설치 파일이 있는지)까지 있어야 제대로 판정합니다. 한도에 닿으면 이 후보는 다음 날로 미룹니다.
    for (const step of [
      async () => {
        w.tree = await fetchTreePaths({ fullName: c.fullName, branch: c.api?.default_branch, gh });
        addTreePaths(w.inputs, w.tree);
      },
      async () => {
        w.releases = await fetchReleaseNames({ fullName: c.fullName, gh });
      },
    ]) {
      try {
        await step();
      } catch (e) {
        if (e instanceof RateLimitError) return { ok: false, stop: true };
        if (!(e instanceof GithubHttpError && e.status !== 401)) throw e;
      }
    }
    await addLicense(w);
    try {
      w.facts = buildFacts({ fullName: w.fullName, inputs: w.inputs, releases: w.releases, evaluate, config, date, now: now(), seenDates: [] });
    } catch {
      return { ok: false }; // 판정하지 못한 후보는 더하지 않습니다.
    }
    if (w.facts.ease.level === 'dev') return { ok: false, reason: '개발자용으로 판정됨' };
    w.facts.expand = { topic: c.topic, label: c.label, addedAt: date };
    if (!opts.noHistory) {
      try {
        const page = await fetchHistoryPage({ fullName: c.fullName, gh, page: 1, now: now() });
        w.history = mergeHistory(null, page, { page: 1, now: now() });
      } catch (e) {
        if (!(e instanceof RateLimitError) && !(e instanceof GithubHttpError && e.status !== 401)) throw e;
      }
    }
    expandWork.push(w);
    return { ok: true };
  };
  if (opts.offline) {
    if (opts.expand) extraNotes.push('오프라인이라 후보 넓히기는 하지 않았습니다.');
  } else if (date === today) {
    try {
      const batch = await runBatch({ gh, reposDir: dirs.repos, todaySlugs });
      batchUpdates = batch.updates;
      if (batch.note) extraNotes.push(batch.note);
    } catch (e) {
      if (!(e instanceof GithubNetworkError) && !(e instanceof GithubHttpError && e.status !== 401)) throw e;
      extraNotes.push(`묶음 조회는 실패했습니다(${e.message}).`);
    }
    try {
      const topicsConfig = readTopicsConfig(dirs.config);
      const passed = recentlyPassed(expandDir(dirs), date);
      const found = await findCandidates({
        gh,
        enabled: opts.expand && !blockedError,
        topicsConfig,
        reposDir: dirs.repos,
        todaySlugs,
        alreadyAdded,
        passed,
        blocked,
        date,
        accept: acceptCandidate,
        maxTries: topicsConfig.perDay * 3,
      });
      newlyPassed = found.passed;
      if (opts.expand && blockedError) extraNotes.push(`후보 넓히기를 건너뛰었습니다(${blockedError}).`);
      if (found.note) extraNotes.push(found.note);
    } catch (e) {
      if (!(e instanceof GithubNetworkError) && !(e instanceof GithubHttpError && e.status !== 401)) throw e;
      extraNotes.push(`후보 넓히기는 실패했습니다(${e.message}).`);
    }
  } else if (opts.expand) {
    extraNotes.push('지난 날짜로 돌려서 후보 넓히기와 묶음 조회는 하지 않았습니다.');
  }

  // ---- 조립 (여기까지 쓴 것은 스냅샷과, 받아 둔 응답(.cache/github)뿐입니다) ----
  const seen = seenDatesIndex(dirs.snapshots, snapshot);
  const out = [];
  const readmes = []; // 사실에 반영된 설명서 원문만 .cache/readme 에 씁니다.
  const licenseGone = []; // 이제 번역이 허락되지 않아 지울 이용 조건 파일
  const licenseStats = { written: 0, kept: 0, missing: [], translated: [] };
  const isTranslated = (slug) => contentDirs.some((d) => hasTranslation(readJsonSafe(path.join(d, `${slug}.json`))));
  const planLicense = (w, facts) => {
    const file = path.join(dirs.licenses, `${w.slug}.json`);
    const fetchedAt = (opts.offline && w.inputs?.checkedAt) || kstIso(now());
    const plan = planLicenseFile({ facts, inputs: w.inputs, prev: readJsonSafe(file), fetchedAt, translated: isTranslated(w.slug) });
    if (plan.action === 'write') {
      out.push({ file, data: plan.data });
      licenseStats.written++;
    } else if (plan.action === 'remove') licenseGone.push(file);
    else if (plan.reason === 'same') licenseStats.kept++;
    else if (plan.reason === 'missing') licenseStats.missing.push(w.slug);
    else if (plan.reason === 'translated') licenseStats.translated.push(w.slug);
  };
  let evalErrors = 0;
  let firstEvalError = '';
  for (const w of work) {
    const common = { fullName: w.fullName, item: w.item, prev: w.prev, evaluate, config, date, now: now(), seenDates: seen.get(w.slug) ?? [date], offline: opts.offline };
    let facts;
    try {
      facts = buildFacts({ ...common, inputs: w.inputs, releases: w.releases ?? [] });
      readmes.push(w.inputs);
      planLicense(w, facts);
    } catch (e) {
      // 이 저장소만 판정에 실패했습니다. 이전 사실을 유지하고 오늘 숫자만 반영합니다.
      evalErrors++;
      firstEvalError ||= String(e?.message ?? e);
      w.error ||= `판정 오류: ${String(e?.message ?? e).slice(0, 120)}`;
      facts = buildFacts({ ...common, inputs: null });
    }
    const apiStars = date === today && w.inputs?.api && !w.inputs.apiStale ? numOrNull(w.inputs.api.stargazers_count) : null;
    const stars = buildStars({ slug: w.slug, prev: w.prevStars, date, starsTotal: numOrNull(w.item.starsTotal) ?? apiStars, history: w.history });
    out.push({ file: path.join(dirs.repos, `${w.slug}.json`), data: facts });
    out.push({ file: path.join(dirs.stars, `${w.slug}.json`), data: stars });
  }
  if (evalErrors > 0 && evalErrors === work.length) {
    throw new Error(`모든 저장소에서 판정이 실패했습니다: ${firstEvalError.slice(0, 200)}`);
  }

  // 오프라인: 그날 목록에 없는 추적 저장소. 받아 둔 것으로 판정까지 된 것만 고쳐 쓰고, 나머지는 파일을 건드리지 않습니다.
  let extraJudged = 0;
  for (const w of extras) {
    if (!w.inputs || w.inputs.exists === false || w.inputs.rawError) continue;
    try {
      const facts = buildFacts({ fullName: w.fullName, prev: w.prev, inputs: w.inputs, releases: w.releases ?? [], evaluate, config, date, now: now(), seenDates: seen.get(w.slug) ?? [], offline: true });
      out.push({ file: path.join(dirs.repos, `${w.slug}.json`), data: facts });
      readmes.push(w.inputs);
      planLicense(w, facts);
      extraJudged++;
    } catch {
      // 이 저장소만 판정에 실패했습니다. 이전 사실을 그대로 둡니다.
    }
  }

  let refreshCount = 0;
  for (const w of refreshed) {
    try {
      const facts = buildFacts({ fullName: w.fullName, prev: w.prev, inputs: w.inputs, releases: w.releases ?? [], evaluate, config, date, now: now(), seenDates: seen.get(w.slug) ?? [] });
      out.push({ file: path.join(dirs.repos, `${w.slug}.json`), data: facts });
      if (w.inputs.exists !== false) {
        readmes.push(w.inputs);
        planLicense(w, facts);
      }
      refreshCount++;
    } catch {
      // 이 저장소만 판정에 실패했습니다. 이전 사실을 그대로 둡니다.
    }
  }
  if (refreshCount) extraNotes.unshift(`초안이나 번역이 밀린 저장소 ${refreshCount}개의 사실을 다시 받았습니다.`);

  for (const u of batchUpdates) {
    if (!isValidSlug(u.slug)) continue;
    const prevStars = readJsonSafe(path.join(dirs.stars, `${u.slug}.json`));
    out.push({ file: path.join(dirs.stars, `${u.slug}.json`), data: buildStars({ slug: u.slug, prev: prevStars, date, starsTotal: u.starsTotal }) });
  }

  const added = [];
  for (const w of expandWork) {
    readmes.push(w.inputs);
    planLicense(w, w.facts);
    out.push({ file: path.join(dirs.repos, `${w.slug}.json`), data: w.facts });
    out.push({ file: path.join(dirs.stars, `${w.slug}.json`), data: buildStars({ slug: w.slug, date, starsTotal: numOrNull(w.api?.stargazers_count), history: w.history }) });
    added.push({ slug: w.slug, topic: w.topic, label: w.label });
  }

  // ---- 쓰기 (다 계산한 뒤 한꺼번에, 파일마다 임시 파일에 쓰고 이름 바꾸기) ----
  for (const inputs of readmes) saveReadme({ inputs, readmeDir: dirs.readmeCache });
  for (const o of out) writeJsonAtomic(o.file, o.data);
  for (const file of licenseGone) removeFile(file);
  if (added.length || newlyPassed.length) writeJsonAtomic(expandFile, { date, added: [...alreadyAdded, ...added], passed: [...alreadyPassed, ...newlyPassed] });
  if (opts.expand && !opts.offline && date === today && !blockedError) {
    // 넓혀 더한 것 전부의 목록(화면의 "주제별로 더 보기"가 씁니다). 사실에서 다시 만들므로 사라지거나 빼 달라고 한 것은 저절로 빠집니다.
    const list = buildExpandList(listJsonNames(dirs.repos).map((s) => readJsonSafe(path.join(dirs.repos, `${s}.json`))), { date, blocked });
    const latest = path.join(expandDir(dirs), 'latest.json');
    if (list.items.length || exists(latest)) writeJsonAtomic(latest, list);
  }

  // ---- 요약 ----
  const count = (what) => work.filter((w) => w.miss[what]).length;
  const missAny = work.filter((w) => Object.values(w.miss).some(Boolean)).length;
  const failed = work.filter((w) => w.error);
  let summary;
  if (opts.offline) {
    summary = `${work.length}개를 받아 둔 것만으로 다시 만들었습니다(${snapNote}, --offline 이라 인터넷에 나가지 않음).`;
    summary += ` 저장소 정보 ${stats.repoOk}개, 전체 파일 목록 ${stats.treeOk}개, 배포 파일 ${stats.releasesOk}개를 받아 둔 것에서 읽어 다시 판정했습니다.`;
    if (stats.repoGone) summary += ` 찾을 수 없는 저장소 ${stats.repoGone}개.`;
    if (count('repo')) summary += ` 저장소 정보나 설명서를 받아 둔 것이 없어 이전 값을 그대로 둔 저장소 ${count('repo')}개.`;
    if (count('tree') || count('releases')) {
      summary += ` 받아 둔 것이 없어 빈 목록으로 판정한 것: 전체 파일 목록 ${count('tree')}개, 배포 파일 ${count('releases')}개.`;
    }
    if (extras.length) {
      summary += ` 그날 목록에 없는 추적 저장소 ${extras.length}개 가운데 ${extraJudged}개도 다시 판정했습니다(받아 둔 것이 모자라 그대로 둔 것 ${extras.length - extraJudged}개).`;
    }
    summary += ' 개발자 관심(별) 이력은 그대로 두었습니다.';
  } else {
    summary = `${work.length}개 수집(${snapNote}).`;
    summary += ` 저장소 정보 ${stats.repoOk}개, 개발자 관심(별) 이력 ${stats.historyNew}개(이미 있음 ${stats.historyKept}개), 전체 파일 목록 ${stats.treeOk}개, 배포 파일 ${stats.releasesOk}개를 채웠습니다.`;
    if (stats.page2) summary += ` 별 이력 2쪽 ${stats.page2}개.`;
    if (stats.repoGone) summary += ` 찾을 수 없는 저장소 ${stats.repoGone}개.`;
    if (missAny) {
      summary += ` 한도 때문에 ${missAny}개를 못 채웠습니다(저장소 정보 ${count('repo')}, 별 이력 ${count('history')}, 전체 파일 목록 ${count('tree')}, 배포 파일 ${count('releases')}, 별 이력 2쪽 ${count('page2')}).`;
      if (limit instanceof BudgetError) summary += ' 이번 실행의 호출 상한(--max-api)에 닿았습니다.';
      else if (limit?.resetAt) summary += ` GitHub 한도는 ${kstHuman(limit.resetAt.toISOString())}에 다시 찹니다.`;
      summary += ' 다음 실행에서 빠진 것만 이어서 채웁니다.';
    }
  }
  if (stats.treeTruncated) summary += ` 파일이 아주 많아 GitHub가 전체 파일 목록을 잘라서 준 저장소 ${stats.treeTruncated}개(받은 데까지만 봤습니다).`;
  if (licenseStats.written || licenseStats.kept || licenseStats.missing.length || licenseStats.translated.length || licenseGone.length) {
    summary += ` 이용 조건 원문 ${licenseStats.written}개를 새로 적었습니다(그대로 ${licenseStats.kept}개${licenseGone.length ? `, 번역 대상이 아니게 되어 지움 ${licenseGone.length}개` : ''}).`;
    const miss = licenseStats.missing;
    if (miss.length) summary += ` 전문이나 NOTICE를 받지 못해 적지 못한 저장소 ${miss.length}개(${miss.slice(0, 3).join(', ')}${miss.length > 3 ? ' 등' : ''}). 번역문은 싣지 않습니다.`;
    const old = licenseStats.translated;
    if (old.length) summary += ` 번역이 허락되는지가 달라졌지만 번역문이 남아 있어 이용 조건 원문을 그대로 둔 저장소 ${old.length}개(${old.slice(0, 3).join(', ')}${old.length > 3 ? ' 등' : ''}). 번역문을 내릴지 정해 주세요.`;
  }
  if (failed.length) {
    summary += ` 오류가 난 저장소 ${failed.length}개(${failed
      .slice(0, 3)
      .map((w) => w.slug)
      .join(', ')}${failed.length > 3 ? ' 등' : ''}).`;
  }
  if (rulesMissing) summary += ' 판정 규칙 파일이 아직 없어 쉬운 정도는 "확인 중"으로 두었습니다.';
  for (const n of extraNotes) summary += ` ${n}`;
  summary += ` API 호출 ${gh.calls}번${gh.remaining !== null && gh.remaining !== undefined ? `(남은 호출 ${gh.remaining})` : ''}.`;

  return {
    ok: true,
    summary,
    apiCalls: gh.calls,
    date,
    offline: opts.offline,
    limited: !opts.offline && missAny > 0, // 오프라인에서 받아 둔 것이 없는 것은 "한도로 일부만 함"이 아닙니다.
    counts: {
      items: work.length,
      ...stats,
      missed: missAny,
      errors: failed.length,
      batch: batchUpdates.length,
      expanded: added.length,
      refreshed: refreshCount,
      extras: extras.length,
      extrasJudged: extraJudged,
      licenses: licenseStats.written + licenseStats.kept,
      licensesMissing: licenseStats.missing.length,
    },
  };
}

/**
 * 계약 5절: { ok, summary }를 돌려줍니다(apiCalls 등도 함께).
 * deps는 시험용입니다: { dirs, fetchImpl, gh, token, evaluate, config, now, log, logError, retryDelayMs }
 */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log ?? ((line) => console.log(line));
  const logError = deps.logError ?? ((line) => console.error(line));
  const gate = { gh: null };
  try {
    const result = await collect(argv, deps, gate);
    log(`${result.offline ? '다시 판정을 마쳤습니다.' : '수집을 마쳤습니다.'} ${result.summary}`);
    return result;
  } catch (e) {
    const message = String(e?.message ?? e);
    const summary = `수집에 실패했습니다: ${message}`;
    logError(summary);
    return { ok: false, summary, apiCalls: gate.gh?.calls ?? 0, error: message };
  }
}

if (isMain(import.meta.url)) {
  const result = await main();
  // daily.mjs 가 결과(요약, API 호출 수)를 읽을 수 있게 정해 준 파일에 남깁니다.
  const resultFile = process.env.TRENDING_KO_STEP_RESULT;
  if (resultFile) {
    try {
      writeJsonAtomic(resultFile, { ok: result.ok, summary: result.summary, apiCalls: result.apiCalls ?? 0, error: result.error ?? '' });
    } catch {
      // 결과 파일을 못 써도 종료 코드로 성공·실패는 전해집니다.
    }
  }
  process.exitCode = result.ok ? 0 : 1;
}
