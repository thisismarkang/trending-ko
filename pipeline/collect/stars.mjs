// 저장소별 별 수 기록(계약 2.3)을 만듭니다.
//  - daily: 우리가 매일 적는 그날의 전체 별 수
//  - history.gains: 별 이력 API에서 받은 날짜별 "늘어난 수"
// 별 이력 API는 최신 주부터 30주씩 한 쪽으로 줍니다: [{ week: 일요일 0시(UTC)의 유닉스초, total, days: [일,월,화,수,목,금,토] }]
import { kstIso, addDays } from '../lib/kst.mjs';
import { nextLink } from '../lib/github.mjs';
import { isDateString, numOrNull } from './util.mjs';

/** 별 이력은 이만큼 지나면 다시 받습니다. */
export const HISTORY_MAX_AGE_DAYS = 7;
const DAY_SECONDS = 86400;

/** 이력을 못 받았을 때의 값 */
export function noHistory(fetchedAt = null) {
  return { source: 'none', fetchedAt, complete: false, gains: {} };
}

function utcDate(d) {
  return d.toISOString().slice(0, 10);
}

/** 날짜가 최신인 것부터 오게 정렬합니다(파일이 바뀐 곳을 보기 쉽게). */
function sortGains(gains) {
  return Object.fromEntries(Object.entries(gains).sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0)));
}

/**
 * 주 단위 응답을 날짜별 늘어난 수로 풉니다.
 * week는 그 주 일요일 0시(UTC), days[0]이 일요일입니다. 날짜는 UTC 날짜 그대로 적습니다.
 * 오늘(UTC)보다 뒤 날짜는 아직 오지 않은 날이므로 넣지 않습니다.
 */
export function weeksToGains(weeks, now = new Date()) {
  const today = utcDate(now);
  const gains = {};
  if (!Array.isArray(weeks)) return gains;
  for (const w of weeks) {
    if (!w || !Number.isFinite(w.week) || !Array.isArray(w.days)) continue;
    for (let i = 0; i < 7 && i < w.days.length; i++) {
      const n = w.days[i];
      if (typeof n !== 'number' || !Number.isFinite(n)) continue;
      const day = utcDate(new Date((w.week + i * DAY_SECONDS) * 1000));
      if (day > today) continue;
      gains[day] = n;
    }
  }
  return sortGains(gains);
}

/** 별 이력을 (다시) 받아야 하는지: 이력이 없거나, 받은 지 7일이 넘었을 때 */
export function needsHistory(stars, now = new Date()) {
  const h = stars?.history;
  if (!h || !h.fetchedAt) return true;
  const t = Date.parse(h.fetchedAt);
  if (!Number.isFinite(t)) return true;
  return now.getTime() - t > HISTORY_MAX_AGE_DAYS * DAY_SECONDS * 1000;
}

/** 2쪽을 더 받을 만한지: 1쪽만 받았고 그 뒤가 더 있을 때 */
export function needsSecondPage(history) {
  return Boolean(history && history.source === 'api' && history.complete === false && (history.pages ?? 1) < 2);
}

function historyPath(fullName, page) {
  return page > 1 ? `/repos/${fullName}/stargazers/history?page=${page}` : `/repos/${fullName}/stargazers/history`;
}

/**
 * 별 이력 한 쪽을 받습니다.
 * 돌려주는 값: { state: 'ok', gains, hasNext } | { state: 'none' }(이 저장소는 이력을 주지 않음) | { state: 'later' }(아직 계산 중)
 * 한도 때문에 못 받으면 RateLimitError가 그대로 올라갑니다.
 */
export async function fetchHistoryPage({ fullName, gh, page = 1, now = new Date() }) {
  const res = await gh.get(historyPath(fullName, page));
  if (res.status === 404) return { state: 'none' };
  if (res.status !== 200 || !Array.isArray(res.data)) return { state: 'later' };
  return { state: 'ok', gains: weeksToGains(res.data, now), hasNext: nextLink(res.headers?.link) !== null };
}

/**
 * 받은 쪽을 이전 이력에 합칩니다.
 *  - complete: 저장소가 생긴 날부터 빠짐없이 다 있으면 true.
 *  - pages: 가장 최근에 합친 쪽 수(1 또는 2). 2쪽을 받았는지 기억하려고 둡니다.
 */
export function mergeHistory(prevHistory, pageResult, { page = 1, now = new Date() } = {}) {
  const base = prevHistory && prevHistory.source === 'api' && prevHistory.gains ? prevHistory : null;
  const fetchedAt = kstIso(now);

  if (pageResult.state === 'none') {
    // 예전에 받은 것이 있으면 버리지 않고, 다시 묻는 시점만 미룹니다.
    return base ? { ...base, fetchedAt } : noHistory(fetchedAt);
  }
  if (pageResult.state !== 'ok') return base ?? noHistory(null);

  const fresh = pageResult.gains;
  const gains = sortGains({ ...(base?.gains ?? {}), ...fresh });
  if (page >= 2) {
    return { source: 'api', fetchedAt: base?.fetchedAt ?? fetchedAt, complete: !pageResult.hasNext, pages: 2, gains };
  }

  // 1쪽: 이전 기록과 날짜가 이어지면(빈 날이 없으면) 이전의 '다 받음' 상태와 쪽 수를 이어받습니다.
  const freshDates = Object.keys(fresh).sort();
  const baseDates = base ? Object.keys(base.gains).sort() : [];
  const joined = freshDates.length > 0 && baseDates.length > 0 && freshDates[0] <= addDays(baseDates[baseDates.length - 1], 1);
  return {
    source: 'api',
    fetchedAt,
    complete: joined && base.complete === true ? true : !pageResult.hasNext,
    pages: joined ? Math.max(base.pages ?? 1, 1) : 1,
    gains,
  };
}

/**
 * 별 기록 한 건을 조립합니다. starsTotal이 숫자이면 그날(date) 칸에 적습니다.
 * history를 주지 않으면 이전 것을 그대로 두고, 이전 것도 없으면 "못 받음"으로 둡니다.
 */
export function buildStars({ slug, prev = null, date, starsTotal = null, history = undefined }) {
  const daily = { ...(prev?.daily && typeof prev.daily === 'object' ? prev.daily : {}) };
  if (isDateString(date) && numOrNull(starsTotal) !== null) daily[date] = starsTotal;
  const sortedDaily = Object.fromEntries(Object.entries(daily).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));
  return { slug, daily: sortedDaily, history: history ?? prev?.history ?? noHistory(null) };
}
