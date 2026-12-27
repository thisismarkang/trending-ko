// 초안 프로그램에 남은 일을 셉니다. 네 곳이 같은 기준을 쓰도록 여기 모아 둡니다.
//   - 초안 대상 고르기(select.mjs), 빈 번역 채우기(run.mjs)
//   - 설명서 다시 받기(ops/readmes.mjs): 여기 나온 저장소의 설명서가 있어야 초안을 쓰고 검사할 수 있습니다
//   - 수집(collect/run.mjs): 오늘 목록에 없는 저장소는 사실이 낡으므로, 할 일이 남은 것만 다시 받습니다
import path from 'node:path';
import { DIR } from '../lib/paths.mjs';
import { diffDays, kstDate } from '../lib/kst.mjs';
import { exists, listJsonNames } from '../lib/io.mjs';
import { isValidSlug, isValidFullName, toSlug } from '../lib/slug.mjs';
import { safeReadJson } from './jobs.mjs';

/** Trending 에서 내려간 뒤에도 초안 대상에 두는 날수 */
export const BACKLOG_DAYS = 7;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 주제로 넓혀 더했고 Trending 에는 나온 적이 없는 저장소인지(계약 2.9) */
export function isExpandOnly(repo) {
  return Boolean(repo?.expand && typeof repo.expand === 'object') && !(repo?.trending?.daysSeen > 0);
}

/** 이미 글이 있는지: 'approved' | 'rejected' | 'draft' | '' */
export function contentState(dirs, slug) {
  if (dirs.tools && exists(path.join(dirs.tools, `${slug}.json`))) return 'approved';
  if (dirs.rejected && exists(path.join(dirs.rejected, `${slug}.json`))) return 'rejected';
  if (dirs.drafts && exists(path.join(dirs.drafts, `${slug}.json`))) return 'draft';
  return '';
}

/** 번역만 채우면 되는 초안인지. 운영자가 승인한 글은 건드리지 않습니다. */
export function needsTranslation(draft, repo) {
  return draft?.translation === null && draft?.review?.status === 'draft' && repo?.license?.translateAllowed === true;
}

/** 묶음으로 보낸 번역의 기록을 두는 곳(계약 2.10). 폴더를 따로 넘기지 않았으면 실행 기록 옆입니다. */
export function batchesDir(dirs) {
  return dirs.batches ?? path.join(path.dirname(dirs.runs), 'batches');
}

/** 아직 결과를 받지 못한 묶음에 번역이 들어 있는 저장소들 */
export function waitingSlugs(dirs) {
  const out = new Set();
  for (const name of listJsonNames(batchesDir(dirs))) {
    const rec = safeReadJson(path.join(batchesDir(dirs), `${name}.json`));
    for (const slug of Object.keys(rec?.slugs && typeof rec.slugs === 'object' ? rec.slugs : {})) if (isValidSlug(slug)) out.add(slug);
  }
  return out;
}

/**
 * 그날 돈을 내고 만든 초안 수(검사에서 버려진 것 포함). 같은 날 두 번 돌려도 하루에 정한 수를 넘지 않게 하는 데 씁니다.
 *   tries: 시도 기록(openTries 결과). 돌려주는 값: { trending, expand }
 */
export function madeOn(date, { dirs = DIR, tries = null } = {}) {
  const slugs = new Set(tries?.triedOn(date, 'draft') ?? []);
  for (const dir of [dirs.drafts, dirs.tools].filter(Boolean)) {
    for (const slug of listJsonNames(dir)) {
      const ai = safeReadJson(path.join(dir, `${slug}.json`))?.ai;
      const at = Date.parse(ai?.generatedAt ?? '');
      if (ai?.provider !== 'file' && Number.isFinite(at) && kstDate(new Date(at)) === date) slugs.add(slug);
    }
  }
  const expand = [...slugs].filter((slug) => isExpandOnly(safeReadJson(path.join(dirs.repos, `${slug}.json`)))).length;
  return { trending: slugs.size - expand, expand };
}

/**
 * 남은 일을 종류별로 돌려줍니다. 파일은 읽기만 합니다.
 *   today: 오늘 스냅샷의 저장소 전부(스냅샷 차례)
 *   backlog: 며칠 안에 Trending 에 나왔는데 글이 없는 것(최근에 나온 것부터, 별 많은 순)
 *   translate: 번역만 빈 초안(Trending 것 먼저, 새로 쓴 것부터)
 *   expand: 넓힌 저장소 가운데 글이 없는 것(먼저 더한 것부터). 개발자용은 expandDev 에 따로 둡니다
 */
export function listWork({ dirs = DIR, snapshot = null, blocked = new Map(), backlogDays = BACKLOG_DAYS } = {}) {
  const today = [...new Set((snapshot?.items || []).map((it) => it?.slug).filter(isValidSlug))];
  const todaySet = new Set(today);
  const date = DATE_RE.test(snapshot?.date ?? '') ? snapshot.date : null;
  const backlog = [];
  const translate = [];
  const expand = [];
  const expandDev = [];
  for (const slug of listJsonNames(dirs.repos)) {
    if (!isValidSlug(slug) || blocked.get(slug) === 'all') continue;
    const repo = safeReadJson(path.join(dirs.repos, `${slug}.json`));
    if (!repo || typeof repo !== 'object' || repo.status?.exists === false || !isValidFullName(repo.fullName) || toSlug(repo.fullName) !== slug) continue;
    const state = contentState(dirs, slug);
    if (state === 'draft') {
      if (blocked.has(slug) || repo.license?.translateAllowed !== true) continue;
      const draft = safeReadJson(path.join(dirs.drafts, `${slug}.json`));
      if (needsTranslation(draft, repo)) translate.push({ slug, last: isExpandOnly(repo) ? 1 : 0, at: String(draft.ai?.generatedAt ?? '') });
      continue;
    }
    if (state !== '' || todaySet.has(slug)) continue;
    if (isExpandOnly(repo)) {
      (repo.ease?.level === 'dev' ? expandDev : expand).push({ slug, at: String(repo.expand.addedAt ?? '') });
    } else if (date && repo.trending?.daysSeen > 0 && DATE_RE.test(repo.trending.lastSeen ?? '')) {
      const ago = diffDays(repo.trending.lastSeen, date);
      if (ago >= 1 && ago <= backlogDays) backlog.push({ slug, at: repo.trending.lastSeen, stars: Number.isFinite(repo.starsTotal) ? repo.starsTotal : 0 });
    }
  }
  const bySlug = (a, b) => a.slug.localeCompare(b.slug);
  backlog.sort((a, b) => b.at.localeCompare(a.at) || b.stars - a.stars || bySlug(a, b));
  translate.sort((a, b) => a.last - b.last || b.at.localeCompare(a.at) || bySlug(a, b));
  expand.sort((a, b) => a.at.localeCompare(b.at) || bySlug(a, b));
  const names = (list) => list.map((x) => x.slug);
  return { today, backlog: names(backlog), translate: names(translate), expand: names(expand), expandDev: names(expandDev) };
}
