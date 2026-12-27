// 주제로 넓히기(계약 2.9): Trending 에는 업무용 프로그램이 드물어서, 업무 주제의 저장소를 날마다 조금 더합니다.
// --expand 옵션과 GitHub 열쇠(GITHUB_TOKEN)가 둘 다 있을 때만 돕니다. 설정은 config/topics.json 입니다.
//   1) 먼저 넣을 저장소(seedRepos)를 주제를 돌아가며 씁니다. 사람이 살펴 고른 것이라 별·낱말·최근 고침·이용 조건 기준은 쓰지 않습니다.
//   2) 다 쓰면 주제어로 검색합니다(별 많은 순). 이때는 filters 의 기준을 모두 지켜야 합니다.
//      검색 결과 한 건은 '/repos/{이름}' 응답과 거의 같은 모양이라, 저장소 정보를 따로 부르지 않고 그대로 씁니다.
// 이 거르기는 넓혀 더하는 저장소에만 씁니다. Trending 에 나온 저장소는 개발자용이어도 모두 그대로 다룹니다.
import path from 'node:path';
import { readJson, exists, listJsonNames } from '../lib/io.mjs';
import { diffDays } from '../lib/kst.mjs';
import { isValidFullName, isValidSlug, toSlug } from '../lib/slug.mjs';
import { RateLimitError } from '../lib/github.mjs';
import { str, isDateString } from './util.mjs';

const TOPIC_RE = /^[a-z0-9][a-z0-9-]{0,49}$/;
const PASS_DAYS = 60; // 넘긴 후보를 다시 보지 않는 날수

/** config/topics.json 을 읽어 쓸 수 있는 값만 남깁니다. */
export function readTopicsConfig(configDir) {
  const raw = readJson(path.join(configDir, 'topics.json'), null) ?? {};
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const list = (v) => (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string').map((x) => x.trim()).filter(Boolean);
  const int = (v, fallback, max) => (Number.isInteger(v) && v > 0 ? Math.min(v, max) : fallback);
  const minStars = (v, fallback) => (Number.isInteger(v) && v >= 0 ? v : fallback);
  const topics = [...new Set(list(raw.topics).filter((t) => TOPIC_RE.test(t)))];
  const f = obj(raw.filters);
  const topicRules = {};
  const seedRepos = {};
  for (const t of topics) {
    const rule = obj(obj(raw.topicRules)[t]);
    topicRules[t] = { label: str(rule.label).trim().slice(0, 40) || t, jobs: list(rule.jobs), minStars: minStars(rule.minStars, minStars(raw.minStars, 1000)) };
    const seeds = list(obj(raw.seedRepos)[t]).filter(isValidFullName);
    if (seeds.length) seedRepos[t] = seeds;
  }
  return {
    perDay: int(raw.perDay, 10, 10), // 하루 최대 10개
    perTopic: int(raw.perTopic, 20, 50),
    minStars: minStars(raw.minStars, 1000),
    topics,
    filters: {
      pushedWithinDays: int(f.pushedWithinDays, null, 3650),
      requireLicense: f.requireLicense === true,
      maxPerTopicPerDay: int(f.maxPerTopicPerDay, null, 10), // 적지 않으면 주제마다 몇 개인지 따지지 않습니다.
      excludeWords: list(f.excludeWords).map((w) => w.toLowerCase()),
      excludeRepos: list(f.excludeRepos).filter(isValidFullName),
    },
    topicRules,
    seedRepos,
  };
}

/** 주제 하나의 검색 경로 */
export function searchPath(topic, { minStars, perTopic }) {
  const q = `topic:${topic} stars:>=${minStars} archived:false`;
  return `/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=${perTopic}`;
}

/** 넓혀 더한 기록을 두는 곳. 폴더를 따로 넘기지 않았으면 저장소 사실 옆입니다. */
export function expandDir(dirs) {
  return dirs.expand ?? path.join(path.dirname(dirs.repos), 'expand');
}

/** 넘긴 후보 가운데 아직 다시 보지 않을 것들. 돌려주는 값: Set<slug> */
export function recentlyPassed(dir, date) {
  const out = new Set();
  for (const name of listJsonNames(dir)) {
    if (!isDateString(name) || Math.abs(diffDays(name, date)) > PASS_DAYS) continue;
    let rec = null;
    try {
      rec = readJson(path.join(dir, `${name}.json`), null);
    } catch {
      continue; // 깨진 기록 하나 때문에 넓히기가 멈추지 않게 합니다.
    }
    for (const p of Array.isArray(rec?.passed) ? rec.passed : []) if (isValidSlug(p?.slug)) out.add(p.slug);
  }
  return out;
}

/** 검색으로 찾은 저장소가 filters 의 기준에 맞지 않는 까닭. 맞으면 ''. */
export function filterReason(api, filters, date) {
  if (filters.requireLicense) {
    const spdx = str(api?.license?.spdx_id);
    if (!spdx || spdx === 'NOASSERTION') return '이용 조건이 분명하지 않음';
  }
  if (filters.pushedWithinDays) {
    const t = Date.parse(str(api?.pushed_at));
    if (!Number.isFinite(t) || Date.parse(`${date}T23:59:59+09:00`) - t > filters.pushedWithinDays * 86400000) return '오래 고치지 않음';
  }
  const text = [str(api?.full_name), str(api?.description), ...(Array.isArray(api?.topics) ? api.topics.filter((t) => typeof t === 'string') : [])].join(' ').toLowerCase();
  const word = filters.excludeWords.find((w) => text.includes(w));
  return word ? `빼기로 한 낱말: ${word}` : '';
}

/**
 * 새 후보를 찾습니다. 파일은 쓰지 않습니다.
 *  - enabled(--expand)와 열쇠가 둘 다 있어야 돕니다.
 *  - 이미 추적 중인 저장소(data/repos에 있음), 오늘 목록에 있는 저장소, 빼 달라는 요청을 받은 저장소(blocked 의 all), 최근에 넘긴 것(passed)은 뺍니다.
 *  - alreadyAdded: 오늘 이미 더한 것들 [{ slug, topic }]. 합쳐서 하루 perDay개, 주제마다 maxPerTopicPerDay개를 넘지 않습니다.
 *  - accept(후보): 후보를 더 살펴 받을지 정하는 함수. { ok: true } | { ok: false, reason } | { ok: false, stop: true }(한도에 닿음)
 *      reason 이 있으면 넘긴 것으로 적어 한동안 다시 보지 않고, 없으면(일시적인 실패) 적지 않아 다음에 다시 봅니다.
 *  - maxTries: 살펴보는 후보 수의 상한(API 호출을 아끼려고)
 * 돌려주는 값: { skipped, note, candidates: [{ slug, fullName, api, topic, label }], passed: [{ slug, topic, reason }], limited }
 */
export async function findCandidates({ gh, enabled = false, topicsConfig, reposDir, todaySlugs = new Set(), alreadyAdded = [], passed: before = new Set(), blocked = new Map(), date, accept = async () => ({ ok: true }), maxTries = null }) {
  const none = (note) => ({ skipped: true, note, candidates: [], passed: [], limited: false });
  if (!enabled) return none('');
  if (!gh.hasToken) return none('GitHub 열쇠(GITHUB_TOKEN)가 없어 후보 넓히기를 건너뛰었습니다.');
  const { perDay, topics } = topicsConfig;
  const filters = { pushedWithinDays: null, requireLicense: false, maxPerTopicPerDay: null, excludeWords: [], excludeRepos: [], ...topicsConfig.filters };
  const ruleOf = (topic) => ({ label: topic, minStars: topicsConfig.minStars, ...topicsConfig.topicRules?.[topic] });
  const room = perDay - alreadyAdded.length;
  if (!topics.length) return none('config/topics.json 에 주제어가 없어 후보 넓히기를 건너뛰었습니다.');
  if (room <= 0) return none(`오늘은 후보를 이미 ${alreadyAdded.length}개 더해서 더 넓히지 않았습니다.`);

  // 날마다 perDay 칸씩 옮겨 시작해, 앞쪽 주제만 계속 뽑히지 않고 며칠이면 모든 주제를 한 번씩 돕니다.
  const start = (Math.abs(Math.floor(Date.parse(`${date}T00:00:00Z`) / 86400000)) * perDay) % topics.length;
  const order = [...topics.slice(start), ...topics.slice(0, start)];

  const candidates = [];
  const passed = [];
  const excluded = new Set(filters.excludeRepos.map(toSlug));
  const taken = new Set(alreadyAdded.map((a) => a.slug));
  const perTopicCount = new Map();
  const countUp = (topic) => perTopicCount.set(topic, (perTopicCount.get(topic) ?? 0) + 1);
  for (const a of alreadyAdded) if (a.topic) countUp(a.topic);
  const topicFull = (topic) => filters.maxPerTopicPerDay !== null && (perTopicCount.get(topic) ?? 0) >= filters.maxPerTopicPerDay;
  const triesMax = maxTries ?? Infinity;
  let tries = 0;
  let limited = false;
  const done = () => limited || candidates.length >= room || tries >= triesMax;

  const known = (slug) => !isValidSlug(slug) || taken.has(slug) || todaySlugs.has(slug) || before.has(slug) || excluded.has(slug) || blocked.get(slug) === 'all' || exists(path.join(reposDir, `${slug}.json`));
  const pass = (slug, topic, reason) => {
    taken.add(slug);
    passed.push({ slug, topic, reason });
  };
  const call = async (p) => {
    try {
      return await gh.get(p);
    } catch (e) {
      if (!(e instanceof RateLimitError)) throw e;
      limited = true;
      return null;
    }
  };
  /** 저장소 하나를 살펴 받거나 넘깁니다. slug 는 우리가 찾던 이름, api 는 GitHub 가 돌려준 정보 */
  const consider = async (topic, slug, api) => {
    const fullName = str(api?.full_name);
    const real = isValidFullName(fullName) ? toSlug(fullName) : '';
    if (real !== slug && (!real || known(real))) return pass(slug, topic, '이름이 바뀌었거나 이미 있음'); // 이름을 바꾼 저장소
    if (api.private === true || api.disabled === true || api.archived === true || api.fork === true) return pass(slug, topic, '보관됐거나 복사본임');
    const c = { slug: real, fullName, api, topic, label: ruleOf(topic).label };
    tries++;
    const r = await accept(c);
    if (r.stop) {
      limited = true;
      return undefined;
    }
    taken.add(real);
    taken.add(slug);
    if (r.ok) {
      candidates.push(c);
      countUp(topic);
    } else if (r.reason) pass(slug, topic, r.reason);
    return undefined;
  };

  // ---- 1) 먼저 넣을 저장소: 주제를 돌며 하나씩 ----
  let left = true;
  while (left && !done()) {
    left = false;
    for (const topic of order) {
      if (done()) break;
      if (topicFull(topic)) continue;
      const name = (topicsConfig.seedRepos?.[topic] ?? []).find((n) => !known(toSlug(n)));
      if (!name) continue;
      left = true;
      const slug = toSlug(name);
      const res = await call(`/repos/${name}`);
      if (!res) break;
      if (!res.data) pass(slug, topic, '저장소를 찾을 수 없음');
      else await consider(topic, slug, res.data);
    }
  }

  // ---- 2) 모자라면 검색 ----
  for (const topic of order) {
    if (done()) break;
    if (topicFull(topic)) continue;
    const res = await call(searchPath(topic, { ...topicsConfig, minStars: ruleOf(topic).minStars }));
    for (const api of Array.isArray(res?.data?.items) ? res.data.items : []) {
      if (done() || topicFull(topic)) break;
      const fullName = str(api?.full_name);
      if (!isValidFullName(fullName) || api.private === true || api.disabled === true || api.archived === true || api.fork === true) continue;
      const slug = toSlug(fullName);
      if (known(slug) || filterReason(api, filters, date)) continue;
      await consider(topic, slug, api);
    }
  }

  let note = `후보 넓히기로 ${candidates.length}개를 더했습니다.`;
  if (passed.length) note += ` 개발자용이거나 쓸 수 없어 넘긴 것 ${passed.length}개.`;
  if (limited) note += ' 한도 때문에 일부 주제는 찾지 못했습니다.';
  return { skipped: false, note, candidates, passed, limited };
}

/**
 * 지금까지 넓혀 더한 것의 목록(data/expand/latest.json)을 저장소 사실에서 다시 만듭니다. 새로 더한 것이 앞입니다.
 *   repos: 저장소 사실의 배열
 */
export function buildExpandList(repos, { date, blocked = new Map() }) {
  const items = repos
    .filter((r) => r?.expand && isValidSlug(r.slug) && r.status?.exists !== false && blocked.get(r.slug) !== 'all')
    .map((r) => ({ slug: r.slug, topic: str(r.expand.topic), label: str(r.expand.label), addedAt: str(r.expand.addedAt) }))
    .sort((a, b) => b.addedAt.localeCompare(a.addedAt) || a.slug.localeCompare(b.slug));
  return { date, items };
}
