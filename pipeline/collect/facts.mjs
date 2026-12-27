// 저장소 하나의 사실(계약 2.2)을 채웁니다.
// 받는 일(fetchRepoInputs, fetchTreePaths, fetchReleaseNames)과 조립하는 일(buildFacts)을 나눠 두었습니다.
// 조립은 인터넷 없이 되는 순수 계산이라, 다 계산한 뒤에 한 번에 파일로 쓸 수 있습니다.
import path from 'node:path';
import { DIR } from '../lib/paths.mjs';
import { kstIso, toKstDate, diffDays } from '../lib/kst.mjs';
import { toSlug, repoUrl, isValidSlug, isValidFullName } from '../lib/slug.mjs';
import { RateLimitError, GithubHttpError } from '../lib/github.mjs';
import { sha256, writeTextAtomic, mapLimit, isDateString, str, numOrNull } from './util.mjs';

/** 설명서를 찾는 순서 */
export const README_CANDIDATES = ['README.md', 'readme.md', 'README.MD', 'Readme.md', 'README.rst', 'README.txt', 'README'];
/** 있는지 찔러 보는 파일들 */
export const PROBE_FILES = [
  'SKILL.md',
  '.claude-plugin/plugin.json',
  '.claude-plugin/marketplace.json',
  'package.json',
  'pyproject.toml',
  'setup.py',
  'requirements.txt',
  'Cargo.toml',
  'go.mod',
  'Dockerfile',
  'docker-compose.yml',
  'index.html',
];
/** 라이선스 파일 후보(하나 찾으면 나머지는 찾지 않습니다) */
export const LICENSE_FILES = ['LICENSE', 'LICENSE.md', 'LICENSE.txt'];
/** 배포 파일 목록은 자주 바뀌지 않아 3일 동안 받아 둔 것을 씁니다(API 호출을 아끼려고). */
export const RELEASES_TTL_HOURS = 72;

const HIDE_MISSING = '저장소를 찾을 수 없습니다(지워졌거나 비공개로 바뀌었습니다). 설치 안내를 숨깁니다.';
const HIDE_RETURNED = '한동안 찾을 수 없다가 다시 나타난 저장소입니다. 운영자가 다시 확인할 때까지 설치 안내를 숨깁니다.';

/** 오류·사유 글에 넣을 이름에서 이상한 글자를 뺍니다(바깥에서 온 글이므로). */
function cleanName(v) {
  return str(v).replace(/[^A-Za-z0-9._/-]/g, '').slice(0, 80);
}

/**
 * Trending에 나온 날짜들로 trending 칸을 만듭니다.
 * streak은 마지막으로 나온 날까지 하루도 빠지지 않고 이어진 날 수입니다(어제도 있었으면 +1, 아니면 1).
 */
export function trendingFromDates(seenDates = []) {
  const dates = [...new Set(seenDates)].filter(isDateString).sort();
  if (!dates.length) return { firstSeen: null, lastSeen: null, daysSeen: 0, streak: 0 };
  let streak = 1;
  for (let i = dates.length - 1; i > 0 && diffDays(dates[i - 1], dates[i]) === 1; i--) streak++;
  return { firstSeen: dates[0], lastSeen: dates[dates.length - 1], daysSeen: dates.length, streak };
}

/** 판정 규칙이 아직 없을 때 쓰는 "확인 중" 값 */
export function neutralEvaluation(api = null, reason = '아직 판정하지 못했습니다.') {
  const lic = api?.license && typeof api.license === 'object' ? api.license : null;
  const spdx = str(lic?.spdx_id) || null;
  return {
    signals: {
      kind: 'unknown',
      hasSkillMd: false,
      hasPluginManifest: false,
      webDemoUrl: '',
      installers: [],
      executableFiles: [],
      commandBlocks: 0,
      pipeToShell: false,
      requiresApiKey: false,
      mentionsPaidPlan: false,
      needsCoding: false,
    },
    ease: { level: 'unknown', ruleIds: [], candidateReady: false },
    prerequisites: [],
    checks: [],
    license: { spdx, name: str(lic?.name), translateAllowed: false, reason, plain: '' },
  };
}

/** 판정 규칙 파일이 없을 때 대신 쓰는 함수(쉬운 정도는 '확인 중'으로 둡니다). */
export function fallbackEvaluate({ api, tree = [] }) {
  const out = neutralEvaluation(api, '판정 규칙이 아직 없어 번역해도 되는지 정하지 못했습니다.');
  out.signals.hasSkillMd = tree.includes('SKILL.md');
  out.signals.hasPluginManifest = tree.includes('.claude-plugin/plugin.json');
  return out;
}

/** 저장소 정보를 아직 못 받았을 때의 빈 사실. 계약 2.2의 칸을 모두 갖춥니다. */
export function blankFacts(fullName, item = null) {
  const neutral = neutralEvaluation(null, '아직 저장소 정보를 받지 못했습니다.');
  return {
    slug: toSlug(fullName),
    fullName,
    url: repoUrl(fullName),
    description: str(item?.description),
    homepage: '',
    topics: [],
    language: str(item?.language),
    license: neutral.license,
    createdAt: null,
    pushedAt: null,
    ageDays: null,
    isFork: false,
    parentFullName: null,
    ownerType: '',
    ownerLogin: '',
    repoId: null,
    archived: false,
    defaultBranch: '',
    starsTotal: numOrNull(item?.starsTotal),
    forks: numOrNull(item?.forks),
    readme: { found: false, path: '', bytes: 0, sha256: '', fetchedAt: null },
    signals: neutral.signals,
    ease: neutral.ease,
    prerequisites: [],
    checks: [],
    trending: trendingFromDates([]),
    status: { exists: true, lastCheckedAt: null, installGuideHidden: false, hideReason: '' },
    updatedAt: null,
  };
}

/**
 * 저장소 하나에 필요한 자료를 받습니다.
 *  (가) API '/repos/{fullName}' 1회 (apiData를 주면 부르지 않습니다 — 검색 결과를 그대로 쓸 때)
 *  (나) 설명서: README.md, readme.md … 순으로 찾아 .cache/readme/<slug>.md 에 저장(writeReadme=false 면 나중에 saveReadme 로)
 *  (다) 파일 유무: 정해진 파일들을 찔러 보고 있는 경로만 tree에, LICENSE 글자는 licenseText에
 * (나)(다)는 raw.githubusercontent.com 으로 받아 API 한도를 쓰지 않습니다.
 * 한도 때문에 저장소 정보를 못 받으면 RateLimitError를 그대로 던집니다.
 */
export async function fetchRepoInputs({ fullName, gh, prev = null, readmeDir = DIR.readmeCache, apiData = null, writeReadme = true }) {
  const slug = toSlug(fullName);
  const out = {
    slug,
    fullName,
    exists: true,
    api: null,
    apiStale: false, // 한도 때문에 기한 지난 받아 둔 것을 썼는지
    checkedAt: null, // 저장소 정보를 실제로 받은 시각
    readme: { found: false, path: '', text: '' },
    tree: [],
    licenseText: '',
    licensePath: '', // 찾은 이용 조건 파일의 이름
    rawError: '', // 설명서·파일 확인 중 오류가 났으면 그 글
  };

  if (apiData && typeof apiData === 'object') {
    out.api = apiData;
  } else {
    const res = await gh.get(`/repos/${fullName}`, { staleOk: true });
    out.checkedAt = res.savedAt ?? null;
    if (res.status === 404 || !res.data || typeof res.data !== 'object') {
      out.exists = false;
      return out;
    }
    out.api = res.data;
    out.apiStale = Boolean(res.stale);
  }

  const branch = str(out.api.default_branch) || 'HEAD';
  try {
    // 어제 찾은 이름이 있으면 그것부터 봅니다(헛걸음을 줄이려고).
    const known = prev?.readme?.found && README_CANDIDATES.includes(prev.readme.path) ? [prev.readme.path] : [];
    for (const name of [...new Set([...known, ...README_CANDIDATES])]) {
      const text = await gh.getRaw(fullName, branch, name);
      if (typeof text === 'string') {
        out.readme = { found: true, path: name, text };
        break;
      }
    }
    const found = await mapLimit(PROBE_FILES, 4, async (p) => ((await gh.getRaw(fullName, branch, p)) === null ? null : p));
    out.tree = found.filter(Boolean);
    for (const name of LICENSE_FILES) {
      const text = await gh.getRaw(fullName, branch, name);
      if (typeof text === 'string') {
        out.tree.push(name);
        out.licenseText = text;
        out.licensePath = name;
        break;
      }
    }
  } catch (e) {
    if (!(e instanceof GithubHttpError)) throw e;
    out.rawError = e.message;
  }

  // 여러 저장소를 한꺼번에 돌릴 때(run.mjs)는 writeReadme=false 로 받아 두기만 하고, 사실 파일을 쓸 때 같이 씁니다.
  if (writeReadme) saveReadme({ inputs: out, readmeDir });
  return out;
}

/**
 * 받은 설명서 원문을 .cache/readme/<slug>.md 에 씁니다. 사실(facts.readme)에 반영되는 경우에만 씁니다:
 * 설명서를 찾았고, 파일 확인이 중간에 실패하지 않았을 때. 쓴 경우 true.
 */
export function saveReadme({ inputs, readmeDir = DIR.readmeCache }) {
  if (!inputs || inputs.exists === false || !inputs.readme?.found || inputs.rawError || !isValidSlug(inputs.slug)) return false;
  writeTextAtomic(path.join(readmeDir, `${inputs.slug}.md`), inputs.readme.text);
  return true;
}

export const TREE_TTL_HOURS = 72;
/**
 * 전체 파일 목록을 줄여서 받아 두는 방법의 이름표. pickNotablePaths 가 고르는 기준을 바꾸면 이 값도 바꿉니다.
 * (이름표가 다른 받아 둔 파일은 다시 통째로 받아 새 기준으로 고릅니다.)
 */
export const TREE_REDUCE_TAG = 'tree-v1';
const NOTABLE_EXT = /\.(exe|msi|dmg|pkg|appimage|deb|apk|sh|bat|cmd|ps1)$/i;

/**
 * 저장소 전체 파일 목록에서 판정에 쓸 경로만 고릅니다(목록이 너무 길어지지 않게 종류마다 상한을 둡니다).
 * 맨 위 파일, 어느 폴더에 있든 SKILL.md, .claude-plugin 안의 파일, 실행되는 파일, scripts 폴더의 스크립트.
 */
export function pickNotablePaths(paths = []) {
  const top = [];
  const skills = [];
  const plugin = [];
  const execs = [];
  const scripts = [];
  for (const p of Array.isArray(paths) ? paths : []) {
    if (typeof p !== 'string' || !p || p.length > 300) continue;
    if (!p.includes('/')) {
      if (top.length < 200) top.push(p);
    } else if (/(?:^|\/)SKILL\.md$/i.test(p)) {
      if (skills.length < 100) skills.push(p);
    } else if (/(?:^|\/)\.claude-plugin\/[^/]+$/.test(p)) {
      if (plugin.length < 20) plugin.push(p);
    } else if (NOTABLE_EXT.test(p)) {
      if (execs.length < 60) execs.push(p);
    } else if (/(?:^|\/)scripts\/[^/]+\.(py|js|mjs|ts|rb)$/i.test(p)) {
      if (scripts.length < 40) scripts.push(p);
    }
  }
  return [...top, ...skills, ...plugin, ...execs, ...scripts];
}

/** 전체 파일 목록 응답에서 파일(blob)의 경로만 꺼냅니다. */
function blobPaths(data) {
  return data.tree.filter((n) => n && n.type === 'blob' && typeof n.path === 'string').map((n) => n.path);
}

/**
 * 전체 파일 목록 응답을 받아 두기 전에 줄입니다(큰 저장소는 응답이 수 MB 라서, 고른 경로만 남깁니다).
 * 원래 응답과 같은 모양({ tree: [{ path, type }], truncated })을 유지해, 예전에 통째로 받아 둔 파일과 똑같이 읽힙니다.
 * total 은 줄이기 전의 파일 수입니다.
 */
export function reduceTree(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.tree)) return data;
  const all = blobPaths(data);
  return {
    sha: str(data.sha),
    truncated: Boolean(data.truncated),
    total: all.length,
    tree: pickNotablePaths(all).map((p) => ({ path: p, type: 'blob' })),
  };
}

/**
 * 저장소 전체 파일 목록(API 1회). 하위 폴더의 SKILL.md 와 실행 파일을 보기 위한 것입니다.
 * 돌려주는 값: { paths: 고른 경로들, total: 전체 파일 수, truncated: GitHub가 목록을 잘라서 줬는지 } 또는 null(없음).
 *  - 없는 저장소·가지(404)와 빈 저장소(409)는 null.
 *  - 한도 때문에 못 받으면 RateLimitError를 던집니다(받아 둔 것이 있으면 기한이 지났어도 그것을 씁니다).
 *  - 받아 둘 때는 고른 경로만 남깁니다(reduceTree).
 */
export async function fetchTreePaths({ fullName, branch, gh }) {
  const ref = encodeURIComponent(str(branch) || 'HEAD');
  let res;
  try {
    res = await gh.get(`/repos/${fullName}/git/trees/${ref}?recursive=1`, { ttlHours: TREE_TTL_HOURS, staleOk: true, reduce: reduceTree, reduceTag: TREE_REDUCE_TAG });
  } catch (e) {
    if (e instanceof GithubHttpError && e.status === 409) return null; // 아직 아무것도 올리지 않은 빈 저장소
    throw e;
  }
  if (!res || res.status === 404 || !res.data || !Array.isArray(res.data.tree)) return null;
  const all = blobPaths(res.data);
  const total = Number.isInteger(res.data.total) && res.data.total >= all.length ? res.data.total : all.length;
  return { paths: pickNotablePaths(all), total, truncated: Boolean(res.data.truncated) };
}

/** fetchTreePaths 가 준 경로를 받은 자료(inputs.tree)에 겹치지 않게 더합니다. 더했으면 true. */
export function addTreePaths(inputs, treeResult) {
  if (!inputs || !treeResult || !Array.isArray(treeResult.paths)) return false;
  inputs.tree = [...new Set([...(Array.isArray(inputs.tree) ? inputs.tree : []), ...treeResult.paths])];
  return true;
}

/**
 * 최신 배포에 붙은 파일 이름들. 배포가 없으면 [].
 * 한도 때문에 못 받으면 RateLimitError를 던집니다(받아 둔 것이 있으면 기한이 지났어도 그것을 씁니다).
 */
export async function fetchReleaseNames({ fullName, gh }) {
  const res = await gh.get(`/repos/${fullName}/releases/latest`, { ttlHours: RELEASES_TTL_HOURS, staleOk: true });
  if (res.status === 404 || !res.data || typeof res.data !== 'object') return [];
  const assets = Array.isArray(res.data.assets) ? res.data.assets : [];
  return assets.map((a) => str(a?.name)).filter(Boolean).slice(0, 200);
}

/** GitHub가 알려 준 지금 이름이 우리가 따라가던 이름과 다르면 그 이름, 같으면 ''. (대소문자만 다른 것은 같은 것으로 봅니다) */
function movedName(api, fullName) {
  const name = str(api?.full_name);
  return name && name.toLowerCase() !== fullName.toLowerCase() ? name : '';
}

/**
 * 주인·번호·이름이 바뀌었는지 봅니다. 바뀌었으면 사유(한국어 한 줄), 아니면 ''.
 * 견주는 기준: 주인과 번호는 이전 사실(prev.ownerLogin, prev.repoId), 이름은 따라가던 이름(fullName)과
 * 운영자가 확인하고 받아들인 이름(prev.status.acceptedFullName — unhide.mjs 가 적습니다).
 */
function detectChange(prev, api, fullName) {
  const login = str(api.owner?.login);
  if (prev && Number.isFinite(prev.repoId) && Number.isFinite(api.id) && prev.repoId !== api.id) {
    return '저장소 번호가 바뀌었습니다. 같은 이름으로 새로 만든 저장소일 수 있어 설치 안내를 숨깁니다.';
  }
  if (prev && str(prev.ownerLogin) && login && prev.ownerLogin.toLowerCase() !== login.toLowerCase()) {
    return `저장소 주인이 바뀌었습니다(전: ${cleanName(prev.ownerLogin)}, 지금: ${cleanName(login)}). 설치 안내를 숨깁니다.`;
  }
  const moved = movedName(api, fullName);
  if (moved && moved.toLowerCase() !== str(prev?.status?.acceptedFullName).toLowerCase()) {
    return `저장소가 다른 이름(${cleanName(moved)})으로 옮겨졌습니다. 설치 안내를 숨깁니다.`;
  }
  return '';
}

/**
 * status 칸을 만듭니다. 계약 2.2의 네 칸에 더해, 필요할 때만 두 칸을 붙입니다.
 *  - movedTo: GitHub가 알려 준 지금 이름이 따라가던 이름과 다를 때 그 이름
 *  - acceptedFullName: 운영자가 확인하고 받아들인 이름(unhide.mjs 가 적은 것을 그대로 이어 갑니다)
 */
function makeStatus({ exists, lastCheckedAt, hidden, reason, movedTo = '', prevStatus = null }) {
  const status = { exists, lastCheckedAt, installGuideHidden: hidden, hideReason: reason };
  if (movedTo && isValidFullName(movedTo)) status.movedTo = movedTo; // 바깥에서 온 글이라 이름 모양일 때만 적습니다.
  const accepted = str(prevStatus?.acceptedFullName);
  if (accepted && isValidFullName(accepted)) status.acceptedFullName = accepted;
  return status;
}

function checkEvaluation(result) {
  const ok =
    result &&
    typeof result === 'object' &&
    result.signals &&
    typeof result.signals === 'object' &&
    result.ease &&
    typeof result.ease === 'object' &&
    Array.isArray(result.prerequisites) &&
    Array.isArray(result.checks) &&
    result.license &&
    typeof result.license === 'object';
  if (!ok) throw new Error('판정 결과의 모양이 계약(4절)과 다릅니다.');
  return result;
}

/**
 * 받은 자료로 사실 한 건을 조립합니다(인터넷 없음).
 *  - inputs가 null: 저장소 정보를 못 받음 → 이전 사실(없으면 빈 사실)에 오늘 Trending 숫자와 trending 칸만 고칩니다.
 *  - inputs.exists가 false: 저장소가 없음(404) → exists=false, 설치 안내 숨김, 이전 사실은 유지합니다.
 *  - 그 밖: 판정 규칙(evaluate)을 불러 signals·ease·prerequisites·checks·license를 채웁니다.
 * seenDates: 이 저장소가 Trending에 나온 날짜들(스냅샷에서 셉니다).
 * offline: 받아 둔 것만으로 다시 만드는 중(--offline). 새로 받은 것이 없으므로 "언제 받았는지"를 지금으로 바꾸지 않습니다:
 *   updatedAt 과 readme.fetchedAt 은 이전 값(없으면 받아 둔 시각)을 유지하고,
 *   오늘 목록에 없는 저장소의 별·복사본 수는 기한 지난 받아 둔 값으로 되돌리지 않습니다.
 */
export function buildFacts({ fullName, item = null, prev = null, inputs = null, releases = [], evaluate, config, date, now = new Date(), seenDates = [], offline = false }) {
  const nowIso = kstIso(now);
  /** 오프라인이면 이전에 적어 둔 시각을 유지합니다(없으면 받아 둔 시각, 그것도 없으면 지금). */
  const stamp = (prevValue) => (offline ? str(prevValue) || str(inputs?.checkedAt) || nowIso : nowIso);
  const base = prev && typeof prev === 'object' ? structuredClone(prev) : blankFacts(fullName, item);
  const facts = {
    ...blankFacts(fullName, item),
    ...base,
    slug: toSlug(fullName),
    fullName,
    url: repoUrl(fullName),
    trending: trendingFromDates(seenDates),
    updatedAt: stamp(prev?.updatedAt),
  };
  const prevStatus = prev?.status && typeof prev.status === 'object' ? prev.status : null;

  if (!inputs) {
    // 저장소 정보를 못 받았습니다. 오늘 Trending 화면에서 읽은 것만 반영합니다.
    // (오프라인에서 이전 사실이 있으면 그것을 그대로 둡니다 — 받아 둔 것이 없는 칸은 이전 값 유지)
    if (item && !(offline && prev)) {
      if (str(item.description)) facts.description = item.description;
      if (str(item.language)) facts.language = item.language;
      if (numOrNull(item.starsTotal) !== null) facts.starsTotal = item.starsTotal;
      if (numOrNull(item.forks) !== null) facts.forks = item.forks;
    }
    return facts;
  }

  if (inputs.exists === false) {
    facts.status = makeStatus({ exists: false, lastCheckedAt: inputs.checkedAt || nowIso, hidden: true, reason: HIDE_MISSING, prevStatus });
    return facts;
  }

  const api = inputs.api;
  facts.description = str(api.description) || str(item?.description);
  facts.homepage = str(api.homepage);
  facts.topics = Array.isArray(api.topics) ? api.topics.filter((t) => typeof t === 'string').slice(0, 30) : [];
  facts.language = str(api.language) || str(item?.language);
  facts.createdAt = str(api.created_at) || null;
  facts.pushedAt = str(api.pushed_at) || null;
  facts.ageDays = facts.createdAt && Number.isFinite(Date.parse(facts.createdAt)) ? Math.max(0, diffDays(toKstDate(facts.createdAt), date)) : null;
  facts.isFork = api.fork === true;
  facts.parentFullName = str(api.parent?.full_name) || null;
  facts.ownerType = str(api.owner?.type);
  facts.ownerLogin = str(api.owner?.login);
  facts.repoId = numOrNull(api.id);
  facts.archived = api.archived === true;
  facts.defaultBranch = str(api.default_branch);
  // 기한 지난 받아 둔 정보라면 별 수는 오늘 Trending 화면의 숫자가 더 새것입니다.
  // 다만 오프라인에서는 이전 사실의 숫자가 더 새것일 수 있어 그것을 둡니다:
  // 그날 목록에 없는 저장소이거나, 이전 사실이 바로 그날 받은 것일 때(그날 API 값은 스냅샷보다 뒤에 받은 값입니다).
  const prevSameDay = Boolean(prev) && Number.isFinite(Date.parse(str(prev.updatedAt))) && toKstDate(prev.updatedAt) === date;
  const preferPrev = offline && Boolean(prev) && inputs.apiStale && (!item || prevSameDay);
  const preferItem = inputs.apiStale && item && !preferPrev;
  facts.starsTotal =
    (preferItem ? numOrNull(item.starsTotal) : null) ?? (preferPrev ? numOrNull(prev.starsTotal) : null) ?? numOrNull(api.stargazers_count) ?? numOrNull(item?.starsTotal);
  facts.forks = (preferItem ? numOrNull(item.forks) : null) ?? (preferPrev ? numOrNull(prev.forks) : null) ?? numOrNull(api.forks_count) ?? numOrNull(item?.forks);

  if (inputs.rawError) {
    // 설명서·파일 확인이 중간에 실패했습니다. 반쪽 자료로 판정하지 않고 이전 판정을 그대로 둡니다.
    if (!prev?.signals) Object.assign(facts, neutralEvaluation(api, '설명서와 파일을 확인하지 못해 아직 판정하지 못했습니다.'));
  } else {
    const text = inputs.readme.found ? inputs.readme.text : '';
    const hash = inputs.readme.found ? sha256(text) : '';
    // 오프라인에서 내용이 그대로면 처음 받은 시각을 유지합니다.
    const sameReadme = prev?.readme && typeof prev.readme === 'object' && Boolean(prev.readme.found) === inputs.readme.found && str(prev.readme.sha256) === hash;
    const fetchedAt = stamp(sameReadme ? prev.readme.fetchedAt : '');
    facts.readme = inputs.readme.found
      ? { found: true, path: inputs.readme.path, bytes: Buffer.byteLength(text, 'utf8'), sha256: hash, fetchedAt }
      : { found: false, path: '', bytes: 0, sha256: '', fetchedAt };
    const result = checkEvaluation(
      evaluate({ api, readme: text, licenseText: inputs.licenseText || '', tree: [...inputs.tree], releases: [...(releases || [])], config, now }),
    );
    facts.signals = result.signals;
    facts.ease = result.ease;
    facts.prerequisites = result.prerequisites;
    facts.checks = result.checks;
    facts.license = result.license;
  }

  // 한 번 숨긴 설치 안내는 운영자가 직접 풀 때까지 그대로 둡니다.
  let hidden = prevStatus?.installGuideHidden === true;
  let reason = hidden ? str(prevStatus.hideReason) : '';
  if (prevStatus && prevStatus.exists === false) {
    hidden = true;
    reason = HIDE_RETURNED;
  }
  const change = detectChange(prev, api, fullName);
  if (change) {
    hidden = true;
    reason = change;
  }
  facts.status = makeStatus({ exists: true, lastCheckedAt: inputs.checkedAt || nowIso, hidden, reason, movedTo: movedName(api, fullName), prevStatus });
  return facts;
}

/**
 * 저장소 하나를 한 번에: 받기 → (여유가 있으면) 전체 파일 목록·배포 파일 → 조립.
 * 여러 저장소를 API 예산 순서대로 돌릴 때는 run.mjs처럼 fetchRepoInputs·fetchTreePaths·fetchReleaseNames·buildFacts를 따로 부릅니다.
 */
export async function collectFacts({ fullName, item = null, prev = null, gh, evaluate, config, date, now = new Date(), seenDates = [], readmeDir = DIR.readmeCache, withReleases = true, withTree = true }) {
  const inputs = await fetchRepoInputs({ fullName, gh, prev, readmeDir });
  let releases = [];
  if (inputs.exists && inputs.api) {
    if (withTree) {
      try {
        addTreePaths(inputs, await fetchTreePaths({ fullName, branch: inputs.api.default_branch, gh }));
      } catch (e) {
        if (!(e instanceof RateLimitError)) throw e; // 한도가 없으면 찔러 본 파일만으로 판정합니다.
      }
    }
    if (withReleases) {
      try {
        releases = await fetchReleaseNames({ fullName, gh });
      } catch (e) {
        if (!(e instanceof RateLimitError)) throw e; // 한도가 없으면 배포 파일은 빈 목록으로 둡니다.
      }
    }
  }
  return buildFacts({ fullName, item, prev, inputs, releases, evaluate, config, date, now, seenDates });
}
