// 오늘 초안을 쓸 대상을 고릅니다.
//   - 오늘 스냅샷 항목 가운데 승인된 글·초안·버린 기록(content/rejected/<slug>.json)이 없는 것
//   - 그다음, 7일 안에 Trending 에 나왔는데 글이 없는 것(개수를 넘겨 밀렸거나 실패한 것). 다음 날 목록에서 내려가도 빠지지 않게 하려는 것입니다
//   - 주제로 넓혀 더한 저장소(계약 2.9)는 expandTargets 로 따로 셉니다. 개발자용으로 나온 것은 넣지 않습니다(Trending 의 개발자용은 그대로 다룹니다)
//   - 설명서가 .cache/readme/<slug>.md 에 없으면 건너뜁니다
//   - config/blocked.json 에서 scope 가 all 인 저장소는 빼고, translation 인 저장소는 번역만 하지 않습니다
//   - 우선순위: 오늘 것 먼저, 그 안에서 쉬운 정도가 개발자용(dev)·확인 중(unknown)이 아닌 것 먼저, 그다음 오늘 늘어난 개발자 관심(별) 순
//   - 개수: limit (기본 config.site.limits.draftsPerDay), 넓힌 것은 expandLimit (기본 config/topics.json 의 perDay)
//   - 돈을 내고 만든 초안이 검사에서 버려진 적이 있으면 시도 기록(data/tries.json)을 보고 건너뜁니다
import path from 'node:path';
import { DIR } from '../lib/paths.mjs';
import { exists, readJson, readText } from '../lib/io.mjs';
import { isValidSlug, isValidFullName, toSlug } from '../lib/slug.mjs';
import { sha256 } from './text.mjs';
import { defaultJobsDir, safeReadJson } from './jobs.mjs';
import { PROMPT_VERSION } from './prompts.mjs';
import { listWork } from './worklist.mjs';
import { openTries } from './tries.mjs';

/** 프로그램이 스스로 버린 초안의 기록 위치 */
export function autoRejectedPath(jobsDir, slug) {
  return path.join(jobsDir, slug, 'rejected.json');
}

/** 같은 설명서·같은 지시문으로 이미 버려진 적이 있는지 가리는 열쇠값 */
export function inputKey(readmeText) {
  return sha256(`${PROMPT_VERSION}\n${sha256(readmeText)}`);
}

/**
 * 사이트에서 빼 달라는 요청을 받은 저장소(config/blocked.json).
 * 돌려주는 값: Map<slug, 'all' | 'translation'>. 파일이 없으면 빈 Map.
 * 읽을 수 없거나 잘못 적은 줄이 있으면 오류를 냅니다. 요청이 반영되지 않은 채 초안을 만들면 안 되기 때문입니다.
 */
export function loadBlocked(dirs = DIR) {
  const out = new Map();
  if (!dirs.config) return out;
  let raw;
  try {
    raw = readJson(path.join(dirs.config, 'blocked.json'), null);
  } catch (e) {
    throw new Error(`config/blocked.json 을 읽지 못했습니다: ${String(e.message).slice(0, 120)}`);
  }
  if (raw === null) return out;
  if (!Array.isArray(raw.repos)) throw new Error('config/blocked.json 에 repos 배열이 없습니다.');
  for (const r of raw.repos) {
    if (!isValidSlug(r?.slug) || !['all', 'translation'].includes(r?.scope)) throw new Error(`config/blocked.json 에 잘못된 줄이 있습니다: ${String(JSON.stringify(r)).slice(0, 120)}`);
    if (out.get(r.slug) !== 'all') out.set(r.slug, r.scope);
  }
  return out;
}

function loadRepoFrom(dirs, slug) {
  try {
    return readJson(path.join(dirs.repos, `${slug}.json`), null);
  } catch {
    return null;
  }
}

/**
 * 대상을 고릅니다.
 *   snapshot: 오늘 스냅샷(계약 2.1). slugs를 주면 스냅샷에 없어도 저장소 사실(data/repos)에서 이름을 찾습니다.
 *   limit: 고를 개수(오늘 것과 밀린 것을 합쳐서), expandLimit: 넓힌 저장소에서 따로 고를 개수, maxTotal: 둘을 합친 상한
 *   slugs: 직접 지정한 slug 배열(없으면 스냅샷 전체에서 고름)
 *   force: true면 초안이 이미 있거나 프로그램이 버린 적이 있어도 다시 고릅니다(승인된 글·운영자가 버린 글은 그래도 건너뜁니다)
 *   skipAutoRejected: 같은 설명서로 프로그램이 이미 버린 것은 건너뜁니다(API 비용을 다시 쓰지 않기 위함)
 *   blocked: 빼 달라는 요청을 받은 저장소(loadBlocked 결과). force 여도 지킵니다
 *   tries: 시도 기록(openTries 결과)
 * 돌려주는 값: { targets, expandTargets, skipped: [{ slug, reason }] }. 대상 하나는 { slug, fullName, item, repo, readmePath, readme, noTranslate, group } 입니다
 */
export function selectTargets({ snapshot, limit, expandLimit = 0, maxTotal = Infinity, slugs = null, force = false, skipAutoRejected = true, dirs = DIR, jobsDir = defaultJobsDir(), blocked = loadBlocked(dirs), tries = openTries(dirs, { record: false }) } = {}) {
  const skipped = [];
  const items = new Map();
  for (const it of snapshot?.items || []) {
    if (it && typeof it.slug === 'string') items.set(it.slug, it);
  }
  const direct = Boolean(slugs && slugs.length);
  const work = direct ? null : listWork({ dirs, snapshot, blocked });
  const groupOf = new Map(); // slug -> 'today' | 'backlog' | 'expand'
  if (work) {
    for (const slug of work.backlog) groupOf.set(slug, 'backlog');
    for (const slug of work.expand) groupOf.set(slug, 'expand');
    for (const slug of work.expandDev) skipped.push({ slug, reason: '넓혀 더한 저장소인데 개발자용으로 판정돼 쉬운 설명을 만들지 않습니다.' });
  }
  const wanted = direct ? [...new Set(slugs)] : [...items.keys(), ...groupOf.keys()];
  const candidates = [];

  for (const slug of wanted) {
    if (!isValidSlug(slug)) {
      skipped.push({ slug: String(slug).slice(0, 80), reason: 'slug 형식이 아닙니다.' });
      continue;
    }
    if (blocked.get(slug) === 'all') {
      skipped.push({ slug, reason: '빼 달라는 요청을 받은 저장소입니다(config/blocked.json).' });
      continue;
    }
    const item = items.get(slug) || null;
    const repo = loadRepoFrom(dirs, slug);
    const fullName = [repo?.fullName, item?.fullName].find((n) => isValidFullName(n) && toSlug(n) === slug);
    if (!fullName) {
      skipped.push({ slug, reason: '오늘 스냅샷과 저장소 사실 어디에도 이름이 없습니다.' });
      continue;
    }
    if (exists(path.join(dirs.tools, `${slug}.json`))) {
      skipped.push({ slug, reason: '이미 승인된 글이 있습니다.' });
      continue;
    }
    if (exists(path.join(dirs.rejected, `${slug}.json`))) {
      skipped.push({ slug, reason: '운영자가 버린 기록이 있습니다.' });
      continue;
    }
    if (!force && exists(path.join(dirs.drafts, `${slug}.json`))) {
      skipped.push({ slug, reason: '이미 초안이 있습니다.' });
      continue;
    }
    const readmePath = path.join(dirs.readmeCache, `${slug}.md`);
    const readme = readText(readmePath, null);
    if (readme === null || readme.trim() === '') {
      skipped.push({ slug, reason: '받아 둔 설명서가 없습니다(.cache/readme).' });
      continue;
    }
    if (!force && skipAutoRejected) {
      const key = inputKey(readme);
      const rej = safeReadJson(autoRejectedPath(jobsDir, slug));
      if ((rej && rej.inputKey === key) || tries.triedOut(slug, 'draft', key)) {
        skipped.push({ slug, reason: '같은 설명서로 만든 초안이 검사에서 이미 버려졌거나, 여러 번 해 봐도 통과하지 못했습니다(다시 하려면 --force).' });
        continue;
      }
    }
    candidates.push({ slug, fullName, item, repo, readmePath, readme, noTranslate: blocked.get(slug) === 'translation', group: groupOf.get(slug) ?? 'today' });
  }

  // 오늘 것 먼저. 그 안에서 쉬운 것(개발자용·확인 중이 아닌 것) 먼저, 그다음 오늘 늘어난 별이 많은 순, 같으면 Trending 순위 순.
  // 밀린 것은 쉬운 것 먼저, 그다음 최근에 Trending 에 나온 순입니다(listWork 가 돌려준 차례).
  const easyFirst = (c) => (c.repo?.ease?.level && !['dev', 'unknown'].includes(c.repo.ease.level) ? 0 : 1);
  const gain = (c) => (Number.isFinite(c.item?.starsToday) ? c.item.starsToday : -1);
  const rank = (c) => (Number.isFinite(c.item?.rank) ? c.item.rank : 9999);
  const today = candidates.filter((c) => c.group === 'today').sort((a, b) => easyFirst(a) - easyFirst(b) || gain(b) - gain(a) || rank(a) - rank(b) || a.slug.localeCompare(b.slug));
  const backlog = candidates.filter((c) => c.group === 'backlog').sort((a, b) => easyFirst(a) - easyFirst(b)); // 같은 단계 안에서는 원래 차례가 유지됩니다.
  const trending = [...today, ...backlog];
  const expand = candidates.filter((c) => c.group === 'expand');

  const whole = (v, fallback) => (Number.isInteger(v) && v >= 0 ? v : fallback);
  const n = whole(limit, trending.length);
  const targets = trending.slice(0, n);
  const m = Math.max(0, Math.min(whole(expandLimit, 0), maxTotal - targets.length));
  const expandTargets = expand.slice(0, m);
  for (const c of trending.slice(n)) skipped.push({ slug: c.slug, reason: `오늘 쓸 개수(${n}개)를 넘어 다음으로 미뤘습니다.` });
  for (const c of expand.slice(m)) skipped.push({ slug: c.slug, reason: `넓힌 저장소를 하루에 쓰는 개수(${m}개)를 넘어 다음으로 미뤘습니다.` });
  return { targets, expandTargets, skipped };
}
