// 기간 순위 계산 — 순수 계산만 합니다(파일도 인터넷도 쓰지 않습니다).
// 자료 모양은 docs/계약.md 2.4절을 따르고, 파일 읽고 쓰기는 run.mjs 가 맡습니다.
//
// 기간 창을 잡는 법
//   - 오늘(today): from = to = 오늘. Trending 화면이 보여 준 순서와 "오늘 늘어난 별"을 그대로 씁니다.
//   - 그 밖(7·30·90·180·365일): from = 오늘 - N일, to = 오늘.
//     "from 날 아침에 적은 별 수"에서 "to 날 아침에 적은 별 수"까지 늘어난 양, 곧 N일치입니다.
//
// 늘어난 수를 구하는 순서 (저장소마다)
//   1) 별 이력(stars.history.gains)이 기간을 덮으면 그 합
//   2) 아니면 매일 기록(stars.daily)의 끝 날짜 값 - 시작 날짜 값
//   2-1) 이력은 며칠 전에 받은 것이고 매일 기록은 그 뒤부터 있으면, 앞쪽은 이력·뒤쪽은 매일 기록으로 이어 붙입니다
//   3) 그래도 시작 날짜까지 닿지 않으면, 기간 안에서 가장 이른 기록부터의 증가분(부분 자료로 표시)
//   기간이 시작된 뒤에 만들어진 저장소는 시작 날짜 값을 0으로 봅니다(만든 뒤 전체가 곧 기간 전체).
//
// 날짜 근사 (꼭 알아 둘 점)
//   history.gains 의 날짜는 UTC(세계 표준시) 날짜이고, 우리 날짜는 한국 날짜입니다.
//   수집은 한국 시간 아침에 돌기 때문에 "UTC 날짜 u 에 늘어난 수"는
//   거의 "우리 날짜 u+1 아침까지 하루 동안 늘어난 수"와 같습니다.
//   그래서 이력으로 더할 때는 UTC 날짜 from ~ (to - 1일), 곧 N일치를 더합니다.
//   수집 시각에 따라 최대 하루쯤 어긋날 수 있고, 이 사실을 기간의 note 에도 적습니다.
//
// 기간의 coverage (계약 2.4)
//   - none: 추적하는 저장소 가운데 이 기간을 계산할 수 있는 것이 하나도 없음
//   - partial: 순위 안에 기간 중간부터 계산한 항목이 있거나, 기록이 모자라 순위에서 빠진 추적 저장소가 있음
//     (note 에 "추적하는 N개 중 M개는 기록이 모자라 빠졌습니다"를 적습니다)
//   - full: 추적하는 저장소를 모두, 기간 전체로 계산함
import { addDays, kstIso, toKstDate } from '../lib/kst.mjs';
import { isValidSlug } from '../lib/slug.mjs';

/** 파일에 남기는 순위 개수. 화면은 config.site.limits.rankTop 개만 씁니다. */
export const DEFAULT_LIMIT = 50;

/** 기간 목록 (계약 2.4절의 id와 이름) */
export const PERIODS = [
  { id: 'today', label: '오늘', days: 1, basis: 'trending' },
  { id: 'week', label: '이번 주', days: 7, span: '7일 치', basis: 'star-gain' },
  { id: 'month', label: '이번 달', days: 30, span: '30일 치', basis: 'star-gain' },
  { id: 'quarter', label: '분기', days: 90, span: '90일 치', basis: 'star-gain' },
  { id: 'half', label: '반기', days: 180, span: '180일 치', basis: 'star-gain' },
  { id: 'year', label: '올해', days: 365, span: '1년 치', basis: 'star-gain' },
];

const NOTE_UTC = '개발자 관심(별) 이력의 날짜는 세계 표준시(UTC) 기준이라, 한국 날짜와 최대 하루 차이가 날 수 있습니다.';
const NOTE_NONE = '아직 이 기간을 계산할 기록이 없습니다. 기록이 쌓이면 보여 드립니다.';
const NOTE_NO_GAIN = '이 기간에 개발자 관심(별)이 늘어난 저장소가 없습니다.';
const NOTE_NO_TRENDING = '오늘의 Trending 기록이 없습니다.';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 'YYYY-MM-DD' 모양이고 달력에 실제로 있는 날짜인지 */
export function isDateString(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const t = Date.parse(s + 'T00:00:00Z');
  if (Number.isNaN(t)) return false;
  // 2월 30일처럼 없는 날짜가 다음 달로 넘어가 읽히는 경우를 막습니다.
  const d = new Date(t);
  return d.getUTCDate() === Number(s.slice(8, 10)) && d.getUTCMonth() + 1 === Number(s.slice(5, 7));
}

/** 기간의 시작·끝 날짜. today 는 하루, 나머지는 from = date - N일 */
export function periodWindow(date, periodId) {
  const def = PERIODS.find((p) => p.id === periodId);
  if (!def) throw new Error(`모르는 기간입니다: ${String(periodId).slice(0, 40)}`);
  if (!isDateString(date)) throw new Error(`날짜 형식이 아닙니다: ${String(date).slice(0, 40)}`);
  if (def.id === 'today') return { from: date, to: date, days: 1 };
  return { from: addDays(date, -def.days), to: date, days: def.days };
}

// ---------- 저장소 하나의 별 기록 읽기 ----------

/** 매일 기록: 날짜가 맞고 숫자인 것만 */
function readDaily(stars) {
  const map = new Map();
  const src = stars && stars.daily;
  if (src && typeof src === 'object') {
    for (const [d, v] of Object.entries(src)) {
      if (isDateString(d) && Number.isFinite(v)) map.set(d, v);
    }
  }
  return { map, dates: [...map.keys()].sort() };
}

/** 시각 글자('2026-12-27T05:42:10+09:00' 같은 것)의 UTC 날짜. 읽을 수 없으면 null */
function utcDateOf(v) {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toISOString().slice(0, 10);
}

/**
 * 별 이력: { entries, start, end, complete } 또는 null(쓸 수 없음)
 *   start = 이력에 있는 가장 이른 UTC 날짜
 *   end   = 이력이 닿는 마지막 UTC 날짜. 받은 시각(fetchedAt)의 UTC 날짜를 쓰고, 없으면 가장 늦은 날짜
 *   complete = 저장소가 만들어진 때까지 이력을 끝까지 받았다는 표시
 */
function readHistory(stars) {
  const h = stars && stars.history;
  if (!h || typeof h !== 'object' || h.source === 'none') return null;
  if (!h.gains || typeof h.gains !== 'object') return null;
  const entries = [];
  let start = null;
  let last = null;
  for (const [d, v] of Object.entries(h.gains)) {
    if (!isDateString(d) || !Number.isFinite(v)) continue;
    entries.push([d, v]);
    if (start === null || d < start) start = d;
    if (last === null || d > last) last = d;
  }
  const complete = h.complete === true;
  const end = utcDateOf(h.fetchedAt) ?? last;
  if (end === null || (entries.length === 0 && !complete)) return null;
  return { entries, start, end, complete };
}

/** 만든 날: { utc, kst } 또는 null */
function readCreated(createdAt) {
  const utc = utcDateOf(createdAt);
  if (utc === null) return null;
  return { utc, kst: toKstDate(createdAt) };
}

/** 이력에서 UTC 날짜 a ~ b (둘 다 포함)에 늘어난 수의 합 */
function sumGains(history, a, b) {
  let sum = 0;
  for (const [d, v] of history.entries) if (d >= a && d <= b) sum += v;
  return sum;
}

/** 저장소 하나의 기록을 계산하기 좋게 한 번만 풀어 둡니다(기간 다섯 개가 같이 씀). */
function parseRecord(stars, createdAt) {
  return { daily: readDaily(stars), history: readHistory(stars), created: readCreated(createdAt) };
}

/**
 * 저장소 하나가 기간(from ~ to) 동안 늘린 별 수.
 * 돌려주는 값: { gain, coverage: 'full' | 'partial', since, method: 'history' | 'daily' | 'mixed' } 또는 null(계산할 자료 없음)
 *   since  = 실제로 계산을 시작한 날짜(full 이면 from 과 같음)
 *   method = history(별 이력의 합), daily(매일 기록의 차), mixed(앞은 이력·뒤는 매일 기록)
 * endValue 는 끝 날짜의 전체 별 수입니다. 주지 않으면 매일 기록의 to 날짜 값을 씁니다.
 */
export function windowGain({ from, to, stars, createdAt = null, endValue } = {}) {
  return gainInWindow(parseRecord(stars, createdAt), from, to, endValue);
}

function gainInWindow({ daily, history, created }, from, to, endValue) {
  if (!isDateString(from) || !isDateString(to) || from >= to) return null;
  const end = Number.isFinite(endValue) ? endValue : daily.map.get(to);
  const hasEnd = Number.isFinite(end);
  // 이력으로 더할 마지막 UTC 날짜 (위의 "날짜 근사" 참고)
  const lastUtc = addDays(to, -1);

  // 이력이 start 날짜까지 거슬러 닿는가: 끝까지 받았거나, 그 날짜 이전부터 있거나, 만든 날 이전부터 있으면 닿습니다.
  const historyReaches = (start) => {
    if (!history) return false;
    if (history.complete) return true;
    if (history.start === null) return false;
    return history.start <= start || (created !== null && history.start <= created.utc);
  };
  // start 날짜의 전체 별 수: 매일 기록에 있으면 그 값, 그날 이후에 만들어진 저장소면 0
  const startValue = (start) => {
    if (daily.map.has(start)) return daily.map.get(start);
    if (created !== null && created.kst >= start) return 0;
    return null;
  };

  // start 날짜부터 to 날짜까지 빠짐없이 계산할 수 있으면 { gain, method }, 아니면 null
  const gainSince = (start) => {
    // 1) 별 이력이 처음부터 끝까지 덮음
    if (historyReaches(start) && history.end >= lastUtc) {
      return { gain: sumGains(history, start, lastUtc), method: 'history' };
    }
    // 2) 매일 기록의 끝 날짜 값 - 시작 날짜 값
    const sv = startValue(start);
    if (sv !== null && hasEnd) return { gain: end - sv, method: 'daily' };
    // 2-1) 이어 붙이기: 이력이 닿는 데까지는 이력, 그 뒤는 매일 기록
    if (historyReaches(start) && hasEnd) {
      const dayAfterHistory = addDays(history.end, 1);
      const latestJoin = dayAfterHistory < lastUtc ? dayAfterHistory : lastUtc;
      let join = null;
      for (const d of daily.dates) if (d > start && d <= latestJoin) join = d; // 날짜순이라 마지막 것이 가장 늦은 날
      if (join !== null) {
        return { gain: sumGains(history, start, addDays(join, -1)) + end - daily.map.get(join), method: 'mixed' };
      }
    }
    return null;
  };

  // 늘어난 수는 끝 날짜의 전체 별 수를 넘을 수 없습니다. 이력은 스냅샷보다 조금 뒤에 받기 때문에
  // (그 사이에 붙은 별까지 들어 있어) 새로 만들어진 저장소에서 합이 전체 수를 살짝 넘을 수 있어, 전체 수에서 자릅니다.
  const capped = (gain) => Math.round(hasEnd && gain > end ? end : gain);

  const full = gainSince(from);
  if (full) return { gain: capped(full.gain), coverage: 'full', since: from, method: full.method };

  // 3) 시작 날짜까지 닿지 않음: 기간 안에서 가장 이른 기록부터 계산하고 부분 자료로 표시
  const candidates = [];
  const firstDaily = daily.dates.find((d) => d > from && d < to);
  if (firstDaily) candidates.push(firstDaily);
  if (history && history.start !== null && history.start > from && history.start < to) candidates.push(history.start);
  candidates.sort();
  for (const since of candidates) {
    const part = gainSince(since);
    if (part) return { gain: capped(part.gain), coverage: 'partial', since, method: part.method };
  }
  return null;
}

// ---------- 순위 만들기 ----------

function toList(v) {
  if (!v) return [];
  if (Array.isArray(v)) return v;
  if (v instanceof Map) return [...v.values()];
  if (typeof v === 'object') return Object.values(v);
  return [];
}

function lookup(mapLike, key) {
  if (!mapLike) return undefined;
  if (mapLike instanceof Map) return mapLike.get(key);
  return Object.hasOwn(mapLike, key) ? mapLike[key] : undefined;
}

/** 화면용 날짜. 기준 날짜와 해가 다르면 해도 적습니다. */
function humanDate(d, refDate) {
  const [y, m, day] = d.split('-').map(Number);
  const sameYear = y === Number(refDate.slice(0, 4));
  return sameYear ? `${m}월 ${day}일` : `${y}년 ${m}월 ${day}일`;
}

/** 스냅샷 항목 중 쓸 수 있는 것만, 스냅샷 순서 그대로 (slug 모양이 틀리거나 겹치는 것은 뺌) */
function snapshotItems(snapshot) {
  const out = [];
  const seen = new Set();
  for (const it of Array.isArray(snapshot?.items) ? snapshot.items : []) {
    if (!it || !isValidSlug(it.slug) || seen.has(it.slug)) continue;
    seen.add(it.slug);
    out.push(it);
  }
  return out;
}

/** 전날 순위 파일이 비교에 쓸 수 있는 것인지. 날짜가 적혀 있는데 전날이 아니면 쓰지 않습니다. */
function usablePrev(prevRankings, date) {
  if (!prevRankings || typeof prevRankings !== 'object') return null;
  if (!prevRankings.periods || typeof prevRankings.periods !== 'object') return null;
  if (prevRankings.date && prevRankings.date !== addDays(date, -1)) return null;
  return prevRankings;
}

/**
 * 순위와 변동을 붙입니다.
 *   rows: 순위 순서대로 [{ slug, gain, ... }]
 *   prevPeriod: 전날 같은 기간(없거나 비어 있으면 변동을 표시하지 않음 → 모두 same, prevRank null)
 *   streakOf(slug, fallback): 연속 일수를 따로 정할 때(오늘 순위)
 */
function withMoves(rows, prevPeriod, streakOf = null) {
  const prevItems = Array.isArray(prevPeriod?.items) && prevPeriod.items.length > 0 ? prevPeriod.items : null;
  const prevBySlug = new Map();
  if (prevItems) {
    prevItems.forEach((p, i) => {
      if (!p || typeof p.slug !== 'string' || prevBySlug.has(p.slug)) return;
      const rank = Number.isInteger(p.rank) && p.rank > 0 ? p.rank : i + 1;
      const streak = Number.isInteger(p.streakDays) && p.streakDays > 0 ? p.streakDays : 1;
      prevBySlug.set(p.slug, { rank, streak });
    });
  }
  return rows.map((row, i) => {
    const rank = i + 1;
    const p = prevBySlug.get(row.slug);
    let prevRank = null;
    let move = 'same';
    let moveBy = 0;
    let streakDays = 1;
    if (prevItems && !p) {
      move = 'new'; // 전날 목록에 없던 것만 new
    } else if (p) {
      prevRank = p.rank;
      moveBy = Math.abs(p.rank - rank);
      move = p.rank > rank ? 'up' : p.rank < rank ? 'down' : 'same';
      streakDays = p.streak + 1;
    }
    if (streakOf) streakDays = streakOf(row.slug, streakDays);
    const item = { rank, slug: row.slug, gain: row.gain, prevRank, move, moveBy, streakDays };
    if (row.partial) {
      item.partial = true; // 부분 자료 표시 (기간 전체가 아니라 since 날짜부터 계산)
      item.since = row.since;
    }
    return item;
  });
}

/** 오늘: 스냅샷 순서 그대로, gain = 오늘 늘어난 별 */
function buildToday(def, date, items, repoBySlug, prevPeriod, cap) {
  const rows = items.slice(0, cap).map((it) => ({
    slug: it.slug,
    gain: Number.isFinite(it.starsToday) ? it.starsToday : null,
  }));
  const ranked = withMoves(rows, prevPeriod, (slug, fallback) => {
    const streak = repoBySlug.get(slug)?.trending?.streak;
    return Number.isInteger(streak) && streak > 0 ? streak : fallback;
  });
  return {
    label: def.label,
    from: date,
    to: date,
    basis: def.basis,
    coverage: ranked.length > 0 ? 'full' : 'none',
    note: ranked.length > 0 ? '' : NOTE_NO_TRENDING,
    items: ranked,
  };
}

/** 부분 자료가 섞였을 때의 설명. span 은 "1년 치" 같은 기간 이름입니다. */
function partialNote(top, date, span) {
  const partials = top.filter((r) => r.partial);
  const dates = [...new Set(partials.map((r) => r.since))].sort();
  const first = humanDate(dates[0], date);
  const last = humanDate(dates[dates.length - 1], date);
  const since = dates.length === 1 ? `${first}` : `이르면 ${first}, 늦으면 ${last}`;
  const all = partials.length === top.length;
  const who = all ? `${top.length}개 모두` : `${top.length}개 가운데 ${partials.length}개는`;
  const counted = `${who} ${span} 기록을 다 받지 못해 ${since}부터 늘어난 별만 세었습니다.`;
  // 모두가 같은 날부터 센 것이면 서로 견주는 데는 문제가 없습니다. 센 기간이 다를 때만 순위가 낮게 나올 수 있습니다.
  return all && dates.length === 1 ? counted : `${counted} 그래서 실제보다 순위가 낮을 수 있습니다.`;
}

/** 7일·30일·90일·180일·365일: 추적 중인 모든 저장소를 기간 안에 늘어난 별 수로 줄 세웁니다. */
function buildStarGain(def, date, tracked, prevPeriod, cap) {
  const { from, to } = periodWindow(date, def.id);
  const rows = [];
  let computed = 0;
  for (const t of tracked) {
    const r = gainInWindow(t.record, from, to, t.endValue);
    if (!r) continue;
    computed += 1;
    if (!(r.gain > 0)) continue; // 0 이하(줄었거나 그대로)는 순위에서 뺍니다
    rows.push({ slug: t.slug, gain: r.gain, starsTotal: t.starsTotal, partial: r.coverage === 'partial', since: r.since, method: r.method });
  }
  // 늘어난 수 큰 순 → 전체 별 수 큰 순 → slug 순
  rows.sort((a, b) => b.gain - a.gain || b.starsTotal - a.starsTotal || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const top = rows.slice(0, cap);

  const base = { label: def.label, from, to, basis: def.basis };
  if (computed === 0) return { ...base, coverage: 'none', note: NOTE_NONE, items: [] };

  const notes = [];
  const anyPartial = top.some((r) => r.partial);
  if (top.length === 0) notes.push(NOTE_NO_GAIN);
  if (anyPartial) notes.push(partialNote(top, date, def.span));
  // 기록이 모자라 이 기간을 계산하지 못한 저장소는 순위에 없습니다. 그런 저장소가 하나라도 있으면
  // 이 순위는 추적하는 저장소 전체를 견준 것이 아니므로 "일부 자료"로 표시합니다.
  const skipped = tracked.length - computed;
  if (skipped > 0) notes.push(`추적하는 ${tracked.length}개 중 ${skipped}개는 기록이 모자라 빠졌습니다.`);
  if (top.some((r) => r.method !== 'daily')) notes.push(NOTE_UTC);

  return { ...base, coverage: anyPartial || skipped > 0 ? 'partial' : 'full', note: notes.join(' '), items: withMoves(top, prevPeriod) };
}

/**
 * 기간 순위를 계산합니다 (계약 2.4절 모양).
 *   date: 기준 날짜(한국 날짜 'YYYY-MM-DD')
 *   snapshot: 그날의 Trending 스냅샷(계약 2.1절). 없으면 오늘 순위는 비어 있습니다.
 *   repos: 추적 중인 저장소 사실(계약 2.2절)의 배열. slug 를 열쇠로 한 객체나 Map 도 됩니다.
 *   starsBySlug: slug -> 별 기록(계약 2.3절). 객체나 Map
 *   prevRankings: 전날 순위 파일 내용. 없으면 null (변동을 표시하지 않음)
 *   limit: 기간마다 남길 개수(기본 50)
 *   generatedAt: 만든 시각 글자(주지 않으면 지금)
 */
export function computeRankings({
  date,
  snapshot = null,
  repos = [],
  starsBySlug = {},
  prevRankings = null,
  limit = DEFAULT_LIMIT,
  generatedAt = kstIso(),
} = {}) {
  if (!isDateString(date)) throw new Error(`날짜 형식이 아닙니다: ${String(date).slice(0, 40)}`);
  const cap = Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_LIMIT;
  const prev = usablePrev(prevRankings, date);

  const items = snapshotItems(snapshot);
  // 스냅샷이 같은 날 것일 때만 그 안의 전체 별 수를 "끝 날짜 값"의 대신으로 씁니다.
  const snapshotIsForDate = !snapshot?.date || snapshot.date === date;
  const snapBySlug = new Map(snapshotIsForDate ? items.map((it) => [it.slug, it]) : []);

  const repoBySlug = new Map();
  const tracked = [];
  for (const repo of toList(repos)) {
    if (!repo || typeof repo !== 'object' || !isValidSlug(repo.slug) || repoBySlug.has(repo.slug)) continue;
    repoBySlug.set(repo.slug, repo);
    if (repo.status && repo.status.exists === false) continue; // 사라진 저장소는 줄 세우지 않습니다
    // 주제로 넓혀 더한 저장소(계약 2.9)는 Trending 에 나온 적이 없으면 줄 세우지 않습니다.
    // 별이 많은 유명 프로그램이 기간 순위를 채워 "Trending 순위"가 아니게 되기 때문입니다. 한 번이라도 나오면 그때부터 넣습니다.
    if (repo.expand && !(repo.trending?.daysSeen > 0) && !snapBySlug.has(repo.slug)) continue;
    const stars = lookup(starsBySlug, repo.slug) || null;

    // 끝 날짜의 전체 별 수: 매일 기록 → 같은 날 스냅샷 → 같은 날 고쳐 쓴 저장소 사실
    let endValue = stars?.daily && Number.isFinite(stars.daily[date]) ? stars.daily[date] : undefined;
    if (endValue === undefined) {
      const snap = snapBySlug.get(repo.slug);
      if (snap && Number.isFinite(snap.starsTotal)) endValue = snap.starsTotal;
    }
    if (endValue === undefined && Number.isFinite(repo.starsTotal) && utcDateOf(repo.updatedAt) !== null && toKstDate(repo.updatedAt) === date) {
      endValue = repo.starsTotal;
    }
    const starsTotal = endValue ?? (Number.isFinite(repo.starsTotal) ? repo.starsTotal : 0);
    tracked.push({ slug: repo.slug, record: parseRecord(stars, repo.createdAt), endValue, starsTotal });
  }

  const periods = {};
  for (const def of PERIODS) {
    const prevPeriod = prev ? prev.periods[def.id] : null;
    periods[def.id] =
      def.id === 'today'
        ? buildToday(def, date, items, repoBySlug, prevPeriod, cap)
        : buildStarGain(def, date, tracked, prevPeriod, cap);
  }

  return { date, generatedAt, trackedCount: tracked.length, periods };
}
