// 사이트를 만들 때 쓰는 자료를 한 번에 읽어 ctx(문맥)로 묶습니다.
// - 수집 전이라 data/repos 가 비어 있어도 죽지 않습니다. 그때는 쉬운 정도를 "확인 중"으로 둡니다.
// - 보통 빌드에서는 content/drafts 폴더를 아예 읽지 않습니다(초안이 한 글자도 새지 않게).
// - 바깥에서 온 slug 와 저장소 이름은 형식 검사를 통과한 것만 씁니다.
import path from 'node:path';
import { ROOT } from '../../pipeline/lib/paths.mjs';
import { readJson, listJsonNames } from '../../pipeline/lib/io.mjs';
import { kstIso } from '../../pipeline/lib/kst.mjs';
import { isValidSlug, isValidFullName, toSlug, repoUrl, toolPath } from '../../pipeline/lib/slug.mjs';
import { loadConfig } from '../../pipeline/lib/store.mjs';

export const EASE_IDS = ['ready', 'prep', 'paste', 'dev', 'unknown'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

// 판정 규칙 모듈(pipeline/rules/index.mjs)이 있으면 그 effectiveEase 를 쓰고,
// 아직 없거나 불러오지 못하면 아래의 같은 규칙을 씁니다.
let rulesEffectiveEase = null;
try {
  const mod = await import('../../pipeline/rules/index.mjs');
  if (typeof mod.effectiveEase === 'function') rulesEffectiveEase = mod.effectiveEase;
} catch {
  rulesEffectiveEase = null;
}

/** 어느 규칙을 쓰고 있는지: 'rules'(판정 규칙 모듈) 또는 'builtin'(이 파일의 같은 규칙) */
export const easeRuleSource = rulesEffectiveEase ? 'rules' : 'builtin';

function isConfirmedReady(repo, approved) {
  return repo?.ease?.candidateReady === true && approved?.review?.easeConfirmed === true;
}

/**
 * 계약 4절과 같은 규칙(pipeline/rules 의 effectiveEase 와 똑같이 맞춰 둡니다).
 * 후보이고 승인된 글에서 운영자가 확인했을 때만 'ready'. 저장된 값이 'ready' 여도 확인이 없으면 'prep'.
 */
export function builtinEffectiveEase(repo, approved) {
  if (isConfirmedReady(repo, approved)) return 'ready';
  const level = repo?.ease?.level;
  if (level === 'ready') return 'prep';
  return EASE_IDS.includes(level) ? level : 'unknown';
}

function resolveEase(repo, approved) {
  if (!repo) return 'unknown';
  let ease;
  try {
    ease = rulesEffectiveEase ? rulesEffectiveEase(repo, approved) : builtinEffectiveEase(repo, approved);
  } catch {
    ease = builtinEffectiveEase(repo, approved);
  }
  if (!EASE_IDS.includes(ease)) ease = 'unknown';
  // 안전띠: 운영자가 확인하지 않은 "바로 쓸 수 있어요"는 화면에 내보내지 않습니다.
  if (ease === 'ready' && !isConfirmedReady(repo, approved)) ease = 'prep';
  return ease;
}

function readJsonStrict(file, root) {
  try {
    return readJson(file, null);
  } catch (e) {
    const rel = path.relative(root, file).replace(/\\/g, '/');
    throw new Error(`자료 파일을 읽지 못했습니다: ${rel} (${e.message})`);
  }
}

function numOrNull(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function str(v) {
  return typeof v === 'string' ? v : '';
}

/**
 * 승인된 글로 쳐도 되는지(계약 2.5). 셋을 모두 지켜야 합니다:
 * review.status 가 approved, review.checked 의 세 칸(what, who, caution)이 모두 true, approvedAt 이 올바른 시각.
 */
export function isApprovedContent(content) {
  const r = content?.review;
  if (r?.status !== 'approved') return false;
  if (!['what', 'who', 'caution'].every((k) => r.checked?.[k] === true)) return false;
  return typeof r.approvedAt === 'string' && TIME_RE.test(r.approvedAt) && !Number.isNaN(Date.parse(r.approvedAt));
}

/**
 * 이용 조건 원문 한 파일(data/licenses/<slug>.json, 계약 2.7)을 화면에서 쓰는 모양으로 바꿉니다. 이용 조건 전문이 비었으면 null.
 * 저작권 줄과 전문은 바깥 글이므로 화면에는 글자로만 넣습니다.
 */
export function licenseDocOf(raw, slug) {
  if (!raw || typeof raw !== 'object' || raw.slug !== slug || !str(raw.text).trim()) return null;
  return {
    spdx: str(raw.spdx),
    url: str(raw.url),
    copyright: (Array.isArray(raw.copyright) ? raw.copyright : []).map((v) => str(v).trim()).filter(Boolean),
    text: raw.text,
    notice: str(raw.notice).trim() ? raw.notice : '',
    fetchedAt: str(raw.fetchedAt),
  };
}

/**
 * 의견 기능을 이번 빌드의 화면에 보일지(config/site.json 의 voices).
 *   shown        구역과 약속 화면을 만드는지. 공개 빌드는 enabled 가 true 일 때만, 미리보기 빌드는 늘 만듭니다.
 *   previewOnly  미리보기라서만 보이는지. 이때는 화면에 "공개 사이트에서는 아직 꺼져 있습니다"라고 적습니다.
 *   siteKey      사람 확인(Turnstile)의 공개 값. 모양이 이상하면 ''
 */
export function voicesMode(ctx) {
  const v = ctx?.config?.site?.voices;
  const enabled = v?.enabled === true;
  const siteKey = /^[A-Za-z0-9_-]{10,100}$/.test(str(v?.turnstileSiteKey)) ? v.turnstileSiteKey : '';
  return { shown: enabled || ctx?.mode?.drafts === true, previewOnly: !enabled, siteKey };
}

/** 모아 둔 의견 숫자(data/voices/summary.json, 계약 2.11) -> Map<slug, { tried, helped, skip, voices }>. 이름이나 숫자가 이상한 줄은 뺍니다. */
function voiceCountsOf(file, warnings) {
  const out = new Map();
  let raw;
  try {
    raw = readJson(file, null);
  } catch {
    // 곁들이는 숫자라서, 파일이 깨졌다고 그날의 화면 전체를 멈추지 않습니다.
    warnings.push('data/voices/summary.json 을 읽지 못해 의견 숫자를 넣지 않았습니다.');
    return out;
  }
  if (raw === null) return out;
  if (!raw || typeof raw.tools !== 'object' || !raw.tools || Array.isArray(raw.tools)) {
    warnings.push('data/voices/summary.json 의 모양이 달라 의견 숫자를 넣지 않았습니다.');
    return out;
  }
  for (const [slug, c] of Object.entries(raw.tools)) {
    const counts = Object.fromEntries(['tried', 'helped', 'skip', 'voices'].map((k) => [k, c?.[k]]));
    if (isValidSlug(slug) && Object.values(counts).every((n) => Number.isInteger(n) && n >= 0)) out.set(slug, counts);
    else warnings.push(`data/voices/summary.json 에 이름이나 숫자가 맞지 않는 줄이 있어 뺐습니다: ${String(slug).slice(0, 60)}`);
  }
  return out;
}

/** 저장소 사실은 있는데 이용 조건이 적혀 있지 않은지(계약 2.5: 이때는 "따라 하기"를 싣지 않습니다) */
function hasNoLicense(repo) {
  return !!repo && !str(repo.license?.spdx);
}

/** 일감 id 목록 -> 직무 id 목록 (중복 없이, jobs.json 순서대로). 넘겨받은 config 로 계산합니다. */
export function jobsFor(taskIds, config) {
  const set = new Set();
  for (const id of taskIds || []) for (const j of config.taskById[id]?.jobs || []) set.add(j);
  return config.jobs.map((j) => j.id).filter((id) => id !== 'all' && set.has(id));
}

let _current = null;

/** 가장 최근에 loadSiteData 로 만든 ctx. 부품과 layout 이 ctx 를 따로 받지 않았을 때 씁니다. */
export function currentCtx() {
  if (!_current) _current = loadSiteData();
  return _current;
}

/** 시험에서 손으로 만든 ctx 를 "지금 ctx"로 정할 때 씁니다. */
export function setCurrentCtx(ctx) {
  _current = ctx;
  return ctx;
}

/**
 * 사이트 자료를 읽습니다.
 * @param {object} opt
 * @param {boolean} opt.drafts  true 이면 미리보기 빌드(초안도 "검수 전 초안" 표시로 보여 줌)
 * @param {string}  opt.root    data/ 와 content/ 가 들어 있는 폴더(시험용. 기본은 저장소 폴더)
 * @param {object}  opt.config  설정(시험용. 기본은 config 폴더)
 * @param {string}  opt.base    사이트 주소(기본은 config.site.url)
 * @param {Date}    opt.now     만든 시각(시험용)
 */
export function loadSiteData({ drafts = false, root = ROOT, config = loadConfig(), base = '', now = new Date() } = {}) {
  const dir = {
    snapshots: path.join(root, 'data', 'snapshots'),
    repos: path.join(root, 'data', 'repos'),
    licenses: path.join(root, 'data', 'licenses'),
    rankings: path.join(root, 'data', 'rankings'),
    tools: path.join(root, 'content', 'tools'),
    drafts: path.join(root, 'content', 'drafts'),
    rejected: path.join(root, 'content', 'rejected'),
    picks: path.join(root, 'content', 'picks'),
    voices: path.join(root, 'data', 'voices'),
    expand: path.join(root, 'data', 'expand'),
  };
  const warnings = [];
  const site = config.site;
  const blocked = loadBlocked(root);

  // 1) 스냅샷(날짜별 Trending 기록)
  const dates = listJsonNames(dir.snapshots).filter((n) => DATE_RE.test(n));
  const snapshots = new Map();
  const latestItem = new Map(); // slug -> 그 저장소가 나온 가장 최근 스냅샷의 항목(이름과 원문 설명을 얻는 데 씀)
  for (const date of dates) {
    const snap = readJsonStrict(path.join(dir.snapshots, `${date}.json`), root);
    if (!snap || !Array.isArray(snap.items)) {
      warnings.push(`스냅샷 ${date} 의 모양이 달라 건너뜁니다.`);
      continue;
    }
    const items = [];
    for (const it of snap.items) {
      const ok = isValidSlug(it?.slug) && isValidFullName(it?.fullName) && toSlug(it.fullName) === it.slug;
      if (!ok) {
        warnings.push(`스냅샷 ${date} 에 이름 형식이 맞지 않는 항목이 있어 뺐습니다.`);
        continue;
      }
      if (blocked.get(it.slug) === 'all') continue; // 삭제 요청을 받은 저장소
      const item = {
        rank: numOrNull(it.rank),
        slug: it.slug,
        fullName: it.fullName,
        description: str(it.description),
        language: str(it.language),
        starsTotal: numOrNull(it.starsTotal),
        forks: numOrNull(it.forks),
        starsToday: numOrNull(it.starsToday),
      };
      items.push(item);
      latestItem.set(item.slug, item); // 날짜순으로 돌므로 마지막에 쓴 것이 가장 최근 것
    }
    snapshots.set(date, { date, collectedAt: str(snap.collectedAt), source: str(snap.source), items });
  }
  const snapDates = [...snapshots.keys()];
  const todayDate = snapDates.length ? snapDates[snapDates.length - 1] : null;
  const today = todayDate ? snapshots.get(todayDate) : null;
  const prevDate = snapDates.length > 1 ? snapDates[snapDates.length - 2] : null;
  const todayBySlug = new Map((today?.items || []).map((it) => [it.slug, it]));

  // 2) 알고 있는 모든 slug
  const slugs = new Set(latestItem.keys());
  for (const s of listJsonNames(dir.repos)) if (isValidSlug(s)) slugs.add(s);
  for (const s of listJsonNames(dir.tools)) if (isValidSlug(s)) slugs.add(s);
  if (drafts) for (const s of listJsonNames(dir.drafts)) if (isValidSlug(s)) slugs.add(s);

  for (const [s, scope] of blocked) if (scope === 'all') slugs.delete(s);

  // 의견 숫자(하루 한 번 모아 둔 것). 의견 기능이 화면에 보이지 않을 때는 숫자도 넘기지 않습니다.
  const voiceCounts = voicesMode({ config, mode: { drafts } }).shown ? voiceCountsOf(path.join(dir.voices, 'summary.json'), warnings) : new Map();

  // 3) 저장소마다 한 덩어리(tool)로 묶기
  const tools = new Map();
  for (const slug of slugs) {
    const repoRaw = readJsonStrict(path.join(dir.repos, `${slug}.json`), root);
    const repo = repoRaw && typeof repoRaw === 'object' ? repoRaw : null;

    let approved = readJsonStrict(path.join(dir.tools, `${slug}.json`), root);
    if (approved && (approved.slug !== slug || !isApprovedContent(approved))) {
      warnings.push(`content/tools/${slug}.json 은 이름이 다르거나 승인 표시(approved, 확인한 세 칸, 승인 시각)가 다 갖춰지지 않아 승인된 글로 치지 않습니다.`);
      approved = null;
    }
    let draft = drafts ? readJsonStrict(path.join(dir.drafts, `${slug}.json`), root) : null;
    if (draft && draft.slug !== slug) draft = null;
    if (blocked.get(slug) === 'translation') {
      if (approved) approved = { ...approved, translation: null };
      if (draft) draft = { ...draft, translation: null };
    }
    // 이용 조건이 없는 저장소는 글에 "따라 하기"가 들어 있어도 싣지 않습니다.
    if (hasNoLicense(repo) && (approved || draft)?.howto) {
      warnings.push(`${slug} 은 이용 조건이 적혀 있지 않은 저장소라 "따라 하기"를 싣지 않았습니다.`);
      if (approved) approved = { ...approved, howto: null };
      if (draft) draft = { ...draft, howto: null };
    }

    const snapItem = latestItem.get(slug) || null;
    const fullName = [repo?.fullName, snapItem?.fullName, approved?.fullName, draft?.fullName].find(
      (n) => isValidFullName(n) && toSlug(n) === slug,
    );
    if (!fullName) {
      warnings.push(`${slug} 의 저장소 이름을 알 수 없어 건너뜁니다.`);
      continue;
    }

    const content = approved || draft || null;
    const isApproved = !!approved;
    const isDraft = !approved && !!draft;
    const ease = resolveEase(repo, approved);
    const taskIds = [
      ...new Set((Array.isArray(content?.tasks) ? content.tasks : []).map((t) => t?.id).filter((id) => config.taskById[id])),
    ];
    const t = todayBySlug.get(slug) || null;
    const approvedAt = str(approved?.review?.approvedAt);
    // 운영자가 소개 글을 싣지 않기로 한 저장소입니다. 이름과 숫자만 둡니다.
    const isNameOnly = !content && readJsonStrict(path.join(dir.rejected, `${slug}.json`), root) !== null;

    tools.set(slug, {
      slug,
      fullName,
      url: repoUrl(fullName),
      path: toolPath(slug),
      repo,
      content,
      licenseDoc: licenseDocOf(readJsonStrict(path.join(dir.licenses, `${slug}.json`), root), slug), // 이용 조건 원문. 없으면 null(번역문을 싣지 않습니다)
      hasText: !!content,
      isNameOnly,
      isApproved,
      isDraft,
      ease,
      easeLevel: config.easeById[ease] || config.easeById.unknown,
      jobs: jobsFor(taskIds, config),
      taskIds,
      prerequisites: (Array.isArray(repo?.prerequisites) ? repo.prerequisites : []).filter((id) => config.prereqById[id]),
      checks: (Array.isArray(repo?.checks) ? repo.checks : []).filter((c) => c && typeof c.text === 'string' && c.text),
      today: t ? { rank: t.rank, starsToday: t.starsToday, starsTotal: t.starsTotal } : null,
      indexable: site.launched === true && isApproved,
      // 아래는 계약에 더한 편의 칸입니다.
      name: str(content?.koName) || fullName, // 화면에 쓸 이름(한국어 이름이 있으면 그것)
      description: isNameOnly ? '' : str(repo?.description) || str(snapItem?.description), // 원문 설명(바깥 글). 이름과 숫자만 두기로 한 저장소에는 싣지 않습니다.
      language: str(repo?.language) || str(snapItem?.language),
      starsTotal: t?.starsTotal ?? numOrNull(repo?.starsTotal) ?? snapItem?.starsTotal ?? null,
      trending: repo?.trending && typeof repo.trending === 'object' ? repo.trending : null,
      isFree: ease === 'ready', // "돈 내지 않고 되는 것" = 운영자가 확인한 "바로 쓸 수 있어요"
      isGone: repo?.status?.exists === false,
      voices: voiceCounts.get(slug) || null, // 의견 숫자 { tried, helped, skip, voices }. 모아 둔 파일이 없거나 이 도구의 숫자가 없으면 null
      lastmod: (approvedAt || str(repo?.updatedAt) || todayDate || '').slice(0, 10),
    });
  }

  // 4) 순위와 운영자가 고른 것
  const rankingsRaw = readJsonStrict(path.join(dir.rankings, 'latest.json'), root);
  const rankings = rankingsRaw && typeof rankingsRaw.periods === 'object' && rankingsRaw.periods ? rankingsRaw : null;

  const picksRaw = readJsonStrict(path.join(dir.picks, 'week.json'), root);
  const picks = picksRaw
    ? {
        updatedAt: str(picksRaw.updatedAt),
        items: (Array.isArray(picksRaw.items) ? picksRaw.items : [])
          .filter((p) => isValidSlug(p?.slug))
          .map((p) => ({ slug: p.slug, reason: str(p.reason) })),
      }
    : null;

  const expand = expandOf(path.join(dir.expand, 'latest.json'), warnings);

  const baseUrl = String(base || site.url || '').replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s<>"']+$/i.test(baseUrl)) {
    throw new Error(`사이트 주소가 올바르지 않습니다: ${baseUrl.slice(0, 80) || '(비어 있음)'}`);
  }

  const ctx = {
    config,
    mode: { drafts: !!drafts },
    generatedAt: kstIso(now),
    today,
    dates: snapDates,
    rankings,
    picks,
    expand,
    tools,
    todayTools: (today?.items || []).map((it) => tools.get(it.slug)).filter(Boolean),
    // 아래는 계약에 더한 편의 칸입니다.
    todayDate,
    prevDate,
    snapshots,
    base: baseUrl,
    assetVersion: '',
    warnings,
    root,
  };
  _current = ctx;
  return ctx;
}

/**
 * 업무 주제로 넓혀 더한 것의 목록(data/expand/latest.json, 계약 2.9절) -> [{ slug, topic, label, addedAt }] (새로 더한 것이 앞).
 * 첫 넓히기 전에는 파일이 없으므로 빈 목록입니다. 깨졌거나 이상한 줄은 알림만 남기고 뺍니다.
 */
function expandOf(file, warnings) {
  const WARN = 'data/expand/latest.json 을 읽지 못해 업무 주제로 찾은 도구를 넣지 않았습니다.';
  let raw;
  try {
    raw = readJson(file, null);
  } catch {
    warnings.push(WARN);
    return [];
  }
  if (raw === null) return [];
  if (!Array.isArray(raw.items)) {
    warnings.push(WARN);
    return [];
  }
  const out = new Map();
  for (const it of raw.items) {
    const ok = isValidSlug(it?.slug) && /^[a-z0-9-]{1,40}$/.test(str(it?.topic)) && str(it?.label);
    if (!ok) warnings.push('data/expand/latest.json 에 모양이 맞지 않는 줄이 있어 뺐습니다.');
    else if (!out.has(it.slug)) out.set(it.slug, { slug: it.slug, topic: it.topic, label: str(it.label), addedAt: str(it.addedAt).slice(0, 10) });
  }
  return [...out.values()];
}

/** 업무 주제로 찾아 더했고 아직 Trending 에는 나온 적이 없는 도구인지 */
export function isExpanded(tool) {
  return !!tool.repo?.expand && !(tool.trending?.daysSeen > 0) && !tool.today;
}

/** 업무 주제로 찾은 도구 가운데 화면에 실을 것: 글이 있고 사라지지 않은 것만 [{ tool, topic, label, addedAt }] */
export function expandedRows(ctx) {
  return ctx.expand
    .map((it) => ({ ...it, tool: ctx.tools.get(it.slug) }))
    .filter((r) => r.tool && r.tool.hasText && !r.tool.isGone);
}

/** 오늘 순위가 있는 것 먼저(순위순), 그다음 전체 별이 많은 순 */
export function sortTools(list) {
  return [...list].sort((a, b) => {
    const ra = a.today?.rank ?? Infinity;
    const rb = b.today?.rank ?? Infinity;
    if (ra !== rb) return ra - rb;
    return (b.starsTotal ?? 0) - (a.starsTotal ?? 0);
  });
}

/** 쉬운 것 먼저(바로 → 준비물 → 명령), 같은 단계에서는 쓸 일감이 있는 것 먼저, 그다음 오늘 관심이 많이 몰린 순 */
export function easyFirst(list) {
  const order = { ready: 0, prep: 1, paste: 2, unknown: 3, dev: 4 };
  return [...list].sort(
    (a, b) =>
      (order[a.ease] ?? 3) - (order[b.ease] ?? 3) ||
      (b.taskIds.length > 0) - (a.taskIds.length > 0) ||
      (b.today?.starsToday ?? 0) - (a.today?.starsToday ?? 0),
  );
}

/** 순위에서 서로 견준 저장소의 수. 순위 파일에 없으면 지금 알고 있는 저장소 수로 대신합니다. */
export function trackedCount(ctx) {
  const n = ctx.rankings?.trackedCount;
  if (Number.isInteger(n) && n >= 0) return n;
  return [...ctx.tools.values()].filter((t) => !t.isGone && !isExpanded(t)).length;
}

/** 사이트에서 뺄 저장소(config/blocked.json). 돌려주는 값: Map<slug, 'all' | 'translation'>. 파일이 없으면 빈 Map */
export function loadBlocked(root = ROOT) {
  const raw = readJsonStrict(path.join(root, 'config', 'blocked.json'), root);
  const out = new Map();
  for (const r of Array.isArray(raw?.repos) ? raw.repos : []) {
    // 잘못 적은 줄은 조용히 넘기지 않습니다. 삭제 요청이 반영되지 않은 채 공개되면 안 되기 때문입니다.
    if (!isValidSlug(r?.slug) || !['all', 'translation'].includes(r?.scope)) throw new Error(`config/blocked.json 에 잘못된 줄이 있습니다: ${JSON.stringify(r)?.slice(0, 120)}`);
    out.set(r.slug, r.scope);
  }
  return out;
}

/** 쉬운 정도별 개수: { ready, prep, paste, dev, unknown } */
export function easeCounts(list) {
  const counts = Object.fromEntries(EASE_IDS.map((id) => [id, 0]));
  for (const t of list) counts[t.ease] = (counts[t.ease] || 0) + 1;
  return counts;
}

/** config/collections.json 의 모음 하나에 들어가는 도구들(사라진 저장소 제외) */
export function collectionTools(ctx, collection) {
  const m = collection?.match || {};
  const hasEase = Array.isArray(m.ease) && m.ease.length > 0;
  const hasTasks = Array.isArray(m.tasks) && m.tasks.length > 0;
  if (!hasEase && !hasTasks) return [];
  return sortTools(
    [...ctx.tools.values()].filter((t) => {
      if (t.isGone) return false;
      if (hasEase && !m.ease.includes(t.ease)) return false;
      if (hasTasks && !t.taskIds.some((id) => m.tasks.includes(id))) return false;
      return true;
    }),
  );
}

/** 한 직무에 맞는 도구들(글이 있는 것만. 사라진 저장소 제외) */
export function jobTools(ctx, jobId) {
  return sortTools([...ctx.tools.values()].filter((t) => !t.isGone && t.hasText && (jobId === 'all' || t.jobs.includes(jobId))));
}

/** 직무별로 승인된 도구가 몇 개인지: { office: 3, … } */
export function approvedJobCounts(ctx) {
  const counts = {};
  for (const t of ctx.tools.values()) {
    if (!t.isApproved || t.isGone) continue;
    for (const j of t.jobs) counts[j] = (counts[j] || 0) + 1;
  }
  return counts;
}

/** 어느 날짜 스냅샷의 줄들: [{ tool, rank, starsToday, starsTotal }] (그날 순서대로) */
export function dayRows(ctx, date) {
  const snap = ctx.snapshots.get(date);
  if (!snap) return [];
  return snap.items
    .map((it) => ({ tool: ctx.tools.get(it.slug), rank: it.rank, starsToday: it.starsToday, starsTotal: it.starsTotal }))
    .filter((r) => r.tool);
}
