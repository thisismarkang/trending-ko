// 순위 계산 시험. 인터넷과 실제 data/ 를 쓰지 않습니다(가짜 자료와 pipeline/fixtures 만 씀).
// 돌리는 법: node --test "pipeline/rank/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DIR } from '../lib/paths.mjs';
import { readJson } from '../lib/io.mjs';
import { toSlug } from '../lib/slug.mjs';
import { computeRankings, periodWindow, windowGain, isDateString, PERIODS, DEFAULT_LIMIT } from './compute.mjs';

const DATE = '2026-12-27';
const OLD = '2020-01-01T00:00:00Z'; // 어느 기간보다도 먼저 만들어진 저장소
const FRESH_FETCH = '2026-12-27T05:42:10+09:00'; // UTC 로는 12월 26일 20:42

const repo = (slug, extra = {}) => ({ slug, fullName: slug.replace('--', '/'), createdAt: OLD, starsTotal: 1000, ...extra });
const snap = (items) => ({ date: DATE, collectedAt: `${DATE}T05:41:12+09:00`, source: 'https://github.com/trending', items });
/** 매일 기록만으로 "7일 동안 gain 만큼 늘어난" 별 기록을 만듭니다. */
const weekStars = (slug, gain, total = 1000) => ({ slug, daily: { '2026-12-20': total - gain, [DATE]: total }, history: { source: 'none' } });

// ---------- 기간 창 ----------

test('기간 창: 오늘은 하루, 나머지는 오늘에서 7·30·90·180·365일 전부터', () => {
  assert.deepEqual(periodWindow(DATE, 'today'), { from: DATE, to: DATE, days: 1 });
  assert.deepEqual(periodWindow(DATE, 'week'), { from: '2026-12-20', to: DATE, days: 7 });
  assert.deepEqual(periodWindow(DATE, 'month'), { from: '2026-11-27', to: DATE, days: 30 });
  assert.deepEqual(periodWindow(DATE, 'quarter'), { from: '2026-09-28', to: DATE, days: 90 });
  assert.deepEqual(periodWindow(DATE, 'half'), { from: '2026-06-30', to: DATE, days: 180 });
  assert.deepEqual(periodWindow(DATE, 'year'), { from: '2025-12-27', to: DATE, days: 365 });
});

test('기간 창: 해가 바뀌거나 윤달이 끼어도 날짜가 맞습니다', () => {
  assert.equal(periodWindow('2027-01-03', 'week').from, '2026-12-27');
  assert.equal(periodWindow('2028-03-01', 'week').from, '2028-02-23');
  assert.equal(periodWindow('2028-03-01', 'month').from, '2028-01-31');
});

test('기간 창: 틀린 날짜와 모르는 기간은 오류', () => {
  assert.throws(() => periodWindow('2026-13-01', 'week'));
  assert.throws(() => periodWindow('2026-02-30', 'week'));
  assert.throws(() => periodWindow('20261227', 'week'));
  assert.throws(() => periodWindow(DATE, 'decade'));
  assert.equal(isDateString(DATE), true);
  assert.equal(isDateString('2026-02-30'), false);
  assert.equal(isDateString(null), false);
});

test('순위 결과에 기간마다 이름·시작·끝·기준이 채워집니다', () => {
  const r = computeRankings({ date: DATE, snapshot: snap([]), repos: [], starsBySlug: {}, generatedAt: 'T' });
  assert.equal(r.date, DATE);
  assert.equal(r.generatedAt, 'T');
  assert.deepEqual(Object.keys(r.periods), ['today', 'week', 'month', 'quarter', 'half', 'year']);
  const labels = { today: '오늘', week: '이번 주', month: '이번 달', quarter: '분기', half: '반기', year: '올해' };
  for (const def of PERIODS) {
    const p = r.periods[def.id];
    assert.equal(p.label, labels[def.id]);
    assert.equal(p.from, periodWindow(DATE, def.id).from);
    assert.equal(p.to, DATE);
    assert.equal(p.basis, def.id === 'today' ? 'trending' : 'star-gain');
    assert.deepEqual(Object.keys(p), ['label', 'from', 'to', 'basis', 'coverage', 'note', 'items']);
  }
});

// ---------- 덮임 판정 (저장소 하나) ----------

test('덮임: 별 이력이 기간을 덮으면 그 합 — UTC 날짜 from ~ to 하루 전까지 7일치만 더합니다', () => {
  const stars = {
    daily: { [DATE]: 9999 },
    history: {
      source: 'api',
      fetchedAt: FRESH_FETCH,
      complete: false,
      gains: {
        '2026-12-19': 1000, // 기간 밖(시작 전)
        '2026-12-20': 1, '2026-12-21': 2, '2026-12-22': 4, '2026-12-23': 8, '2026-12-24': 16, '2026-12-25': 32, '2026-12-26': 64,
        '2026-12-27': 5000, // 오늘 UTC 날짜분은 아직 덜 찬 날이라 넣지 않습니다
      },
    },
  };
  assert.deepEqual(windowGain({ from: '2026-12-20', to: DATE, stars, createdAt: OLD }), { gain: 127, coverage: 'full', since: '2026-12-20', method: 'history' });
});

test('덮임: 이력이 며칠 전에 받은 것이면(끝이 안 닿으면) 매일 기록의 끝 값 - 시작 값', () => {
  const stars = {
    daily: { '2026-12-20': 100, '2026-12-23': 111, [DATE]: 150 },
    history: { source: 'api', fetchedAt: '2026-12-20T05:40:00+09:00', complete: false, gains: { '2026-12-01': 3, '2026-12-19': 7 } },
  };
  assert.deepEqual(windowGain({ from: '2026-12-20', to: DATE, stars, createdAt: OLD }), { gain: 50, coverage: 'full', since: '2026-12-20', method: 'daily' });
});

test('덮임: 이력을 못 받은 저장소(source none)는 매일 기록만 씁니다', () => {
  const stars = { daily: { '2026-12-20': 100, [DATE]: 130 }, history: { source: 'none', gains: { '2026-12-22': 999 } } };
  assert.equal(windowGain({ from: '2026-12-20', to: DATE, stars, createdAt: OLD }).gain, 30);
  assert.equal(windowGain({ from: '2026-12-20', to: DATE, stars, createdAt: OLD }).method, 'daily');
});

test('덮임: 앞쪽은 이력, 뒤쪽은 매일 기록으로 이어 붙여도 기간 전체로 칩니다', () => {
  // 이력은 12월 24일 아침(UTC 12월 23일)에 받았고, 매일 기록은 12월 24일부터 있습니다.
  const stars = {
    daily: { '2026-12-24': 500, '2026-12-25': 520, '2026-12-26': 530, [DATE]: 560 },
    history: {
      source: 'api', fetchedAt: '2026-12-24T05:40:00+09:00', complete: false,
      gains: { '2026-12-15': 9, '2026-12-19': 100, '2026-12-20': 1, '2026-12-21': 2, '2026-12-22': 3, '2026-12-23': 4 },
    },
  };
  // 이력 12/20~12/23 = 10, 매일 기록 12/24 → 12/27 = 60
  assert.deepEqual(windowGain({ from: '2026-12-20', to: DATE, stars, createdAt: OLD }), { gain: 70, coverage: 'full', since: '2026-12-20', method: 'mixed' });
});

test('덮임: 시작 날짜 값이 없으면 기간 안의 가장 이른 기록부터 계산하고 부분 자료로 표시', () => {
  const stars = { daily: { '2026-12-25': 100, '2026-12-26': 130, [DATE]: 190 }, history: { source: 'none' } };
  assert.deepEqual(windowGain({ from: '2026-12-20', to: DATE, stars, createdAt: OLD }), { gain: 90, coverage: 'partial', since: '2026-12-25', method: 'daily' });
});

test('덮임: 이력이 기간 중간부터만 있으면 부분, 끝까지 받은 이력(complete)이면 전체', () => {
  const gains = { '2026-12-22': 5, '2026-12-23': 5, '2026-12-24': 5, '2026-12-25': 5, '2026-12-26': 5 };
  const cut = { daily: {}, history: { source: 'api', fetchedAt: FRESH_FETCH, complete: false, gains } };
  assert.deepEqual(windowGain({ from: '2026-12-20', to: DATE, stars: cut, createdAt: OLD }), { gain: 25, coverage: 'partial', since: '2026-12-22', method: 'history' });
  const whole = { daily: {}, history: { source: 'api', fetchedAt: FRESH_FETCH, complete: true, gains } };
  assert.deepEqual(windowGain({ from: '2026-12-20', to: DATE, stars: whole, createdAt: OLD }), { gain: 25, coverage: 'full', since: '2026-12-20', method: 'history' });
});

test('덮임: 기록이 오늘 하루치뿐이거나 아예 없으면 계산하지 못합니다', () => {
  assert.equal(windowGain({ from: '2026-12-20', to: DATE, stars: { daily: { [DATE]: 500 } }, createdAt: OLD }), null);
  assert.equal(windowGain({ from: '2026-12-20', to: DATE, stars: null, createdAt: OLD }), null);
  assert.equal(windowGain({ from: '2026-12-20', to: DATE, stars: { daily: {}, history: { source: 'api', gains: {} } }, createdAt: OLD }), null);
  // 끝 날짜 값이 없으면 매일 기록으로는 계산하지 못합니다
  assert.equal(windowGain({ from: '2026-12-20', to: DATE, stars: { daily: { '2026-12-20': 10, '2026-12-26': 20 } }, createdAt: OLD }), null);
});

// ---------- 늦게 만들어진 저장소 ----------

test('늦게 만들어진 저장소: 기간이 시작된 뒤에 만들어졌으면 만든 뒤 전체가 기간 전체(full)', () => {
  const stars = { daily: { [DATE]: 6000 }, history: { source: 'none' } };
  const createdAt = '2026-12-10T03:00:00Z';
  // 7일 창(12/20~)보다 먼저 만들어졌고 기록이 오늘뿐이라 계산 못 함
  assert.equal(windowGain({ from: '2026-12-20', to: DATE, stars, createdAt }), null);
  // 30일 창(11/27~) 안에서 만들어졌으므로 지금의 별 수 전체가 곧 늘어난 수
  assert.deepEqual(windowGain({ from: '2026-11-27', to: DATE, stars, createdAt }), { gain: 6000, coverage: 'full', since: '2026-11-27', method: 'daily' });
});

test('늦게 만들어진 저장소: 이력이 만든 날 이전부터 있으면 이력의 합을 전체로 칩니다', () => {
  const stars = {
    daily: { [DATE]: 6000 },
    history: { source: 'api', fetchedAt: FRESH_FETCH, complete: false, gains: { '2026-12-06': 0, '2026-12-10': 1500, '2026-12-18': 2500, '2026-12-26': 1900 } },
  };
  assert.deepEqual(windowGain({ from: '2026-11-27', to: DATE, stars, createdAt: '2026-12-10T03:00:00Z' }), { gain: 5900, coverage: 'full', since: '2026-11-27', method: 'history' });
});

test('늦게 만들어진 저장소: 이력의 합이 끝 날짜의 전체 별 수를 넘으면 전체 수에서 자릅니다', () => {
  // 실제 자료에서 본 경우: 스냅샷은 09:52(전체 10,788), 이력은 11:13에 받아 그 사이에 붙은 20개까지 들어 있었습니다.
  const stars = {
    daily: { [DATE]: 10788 },
    history: { source: 'api', fetchedAt: '2026-12-27T11:13:18+09:00', complete: true, gains: { '2026-10-20': 5000, '2026-12-01': 5364, '2026-12-26': 444 } },
  };
  const createdAt = '2026-10-20T10:05:59Z';
  assert.deepEqual(windowGain({ from: '2026-09-28', to: DATE, stars, createdAt }), { gain: 10788, coverage: 'full', since: '2026-09-28', method: 'history' });
  // 전체 수를 넘지 않는 기간은 그대로입니다.
  assert.equal(windowGain({ from: '2026-12-20', to: DATE, stars, createdAt }).gain, 444);
  // 끝 날짜의 전체 수를 모르면 자르지 않습니다.
  assert.equal(windowGain({ from: '2026-09-28', to: DATE, stars: { ...stars, daily: {} }, createdAt }).gain, 10808);
});

test('늦게 만들어진 저장소: 순위에서도 full 로 들어갑니다', () => {
  const young = repo('aa--young', { createdAt: '2026-12-10T03:00:00Z', starsTotal: 6000 });
  const r = computeRankings({ date: DATE, snapshot: snap([]), repos: [young], starsBySlug: { 'aa--young': { daily: { [DATE]: 6000 }, history: { source: 'none' } } } });
  assert.equal(r.periods.week.coverage, 'none');
  assert.equal(r.periods.month.coverage, 'full');
  assert.deepEqual(r.periods.month.items.map((i) => [i.slug, i.gain]), [['aa--young', 6000]]);
  assert.equal(r.periods.year.items[0].gain, 6000);
  assert.equal('partial' in r.periods.month.items[0], false);
});

// ---------- 오늘 순위 ----------

test('오늘: 스냅샷 순서 그대로, gain 은 오늘 늘어난 별, 연속 일수는 저장소 사실에서', () => {
  const snapshot = snap([
    { rank: 1, slug: 'aa--one', fullName: 'aa/one', starsTotal: 100, starsToday: 5 },
    { rank: 2, slug: 'bb--two', fullName: 'bb/two', starsTotal: 900, starsToday: 800 },
    { rank: 3, slug: '../evil', fullName: 'x', starsTotal: 1, starsToday: 1 }, // slug 모양이 아니면 뺍니다
    { rank: 4, slug: 'cc--three', fullName: 'cc/three', starsTotal: 50, starsToday: null },
    { rank: 5, slug: 'aa--one', fullName: 'aa/one', starsTotal: 100, starsToday: 5 }, // 겹치면 처음 것만
  ]);
  const repos = [repo('aa--one', { trending: { streak: 4 } }), repo('bb--two', { trending: { streak: 1 } })];
  const today = computeRankings({ date: DATE, snapshot, repos, starsBySlug: {} }).periods.today;
  assert.equal(today.basis, 'trending');
  assert.equal(today.coverage, 'full');
  assert.equal(today.note, '');
  assert.deepEqual(today.items, [
    { rank: 1, slug: 'aa--one', gain: 5, prevRank: null, move: 'same', moveBy: 0, streakDays: 4 },
    { rank: 2, slug: 'bb--two', gain: 800, prevRank: null, move: 'same', moveBy: 0, streakDays: 1 },
    { rank: 3, slug: 'cc--three', gain: null, prevRank: null, move: 'same', moveBy: 0, streakDays: 1 },
  ]);
});

test('오늘: 스냅샷이 비어 있으면 none 과 빈 목록', () => {
  const today = computeRankings({ date: DATE, snapshot: null, repos: [], starsBySlug: {} }).periods.today;
  assert.equal(today.coverage, 'none');
  assert.deepEqual(today.items, []);
  assert.match(today.note, /기록이 없습니다/);
});

// ---------- 정렬·제외·개수 ----------

test('동점: 늘어난 수가 같으면 전체 별 수가 큰 쪽, 그것도 같으면 slug 순', () => {
  const repos = [repo('zz--tie'), repo('mm--tie'), repo('aa--small'), repo('bb--big'), repo('cc--top')];
  const starsBySlug = {
    'zz--tie': weekStars('zz--tie', 50, 2000),
    'mm--tie': weekStars('mm--tie', 50, 2000),
    'aa--small': weekStars('aa--small', 50, 300),
    'bb--big': weekStars('bb--big', 50, 90000),
    'cc--top': weekStars('cc--top', 51, 100),
  };
  const week = computeRankings({ date: DATE, snapshot: snap([]), repos, starsBySlug }).periods.week;
  assert.deepEqual(week.items.map((i) => i.slug), ['cc--top', 'bb--big', 'mm--tie', 'zz--tie', 'aa--small']);
  assert.deepEqual(week.items.map((i) => i.rank), [1, 2, 3, 4, 5]);
  assert.deepEqual(week.items.map((i) => i.gain), [51, 50, 50, 50, 50]);
});

test('음수·0 증가 제외: 줄었거나 그대로인 저장소는 순위에 넣지 않습니다', () => {
  const repos = [repo('aa--up'), repo('bb--flat'), repo('cc--down')];
  const starsBySlug = { 'aa--up': weekStars('aa--up', 3), 'bb--flat': weekStars('bb--flat', 0), 'cc--down': weekStars('cc--down', -40) };
  const r = computeRankings({ date: DATE, snapshot: snap([]), repos, starsBySlug });
  assert.equal(r.trackedCount, 3);
  assert.deepEqual(r.periods.week.items.map((i) => i.slug), ['aa--up']);
  assert.equal(r.periods.week.coverage, 'full');
});

test('늘어난 저장소가 하나도 없으면 빈 목록과 그 사실을 적은 note', () => {
  const r = computeRankings({ date: DATE, snapshot: snap([]), repos: [repo('bb--flat')], starsBySlug: { 'bb--flat': weekStars('bb--flat', 0) } });
  assert.deepEqual(r.periods.week.items, []);
  assert.equal(r.periods.week.coverage, 'full');
  assert.match(r.periods.week.note, /늘어난 저장소가 없습니다/);
});

test('개수: 기본은 위에서 50개까지, limit 을 주면 그만큼', () => {
  const repos = [];
  const starsBySlug = {};
  for (let i = 1; i <= 60; i++) {
    const slug = `own--r${String(i).padStart(2, '0')}`;
    repos.push(repo(slug));
    starsBySlug[slug] = weekStars(slug, i);
  }
  const all = computeRankings({ date: DATE, snapshot: snap([]), repos, starsBySlug });
  assert.equal(DEFAULT_LIMIT, 50);
  assert.equal(all.trackedCount, 60);
  assert.equal(all.periods.week.items.length, 50);
  assert.equal(all.periods.week.items[0].slug, 'own--r60');
  assert.equal(all.periods.week.items[49].slug, 'own--r11');
  const few = computeRankings({ date: DATE, snapshot: snap([]), repos, starsBySlug, limit: 3 });
  assert.deepEqual(few.periods.week.items.map((i) => i.gain), [60, 59, 58]);
});

test('추적 저장소: slug 를 열쇠로 한 객체나 Map 으로 줘도 되고, 사라진 저장소는 뺍니다', () => {
  const a = repo('aa--one');
  const gone = repo('bb--gone', { status: { exists: false } });
  const starsBySlug = new Map([['aa--one', weekStars('aa--one', 10)], ['bb--gone', weekStars('bb--gone', 99)]]);
  const fromObject = computeRankings({ date: DATE, snapshot: snap([]), repos: { 'aa--one': a, 'bb--gone': gone }, starsBySlug });
  const fromMap = computeRankings({ date: DATE, snapshot: snap([]), repos: new Map([['aa--one', a], ['bb--gone', gone]]), starsBySlug });
  for (const r of [fromObject, fromMap]) {
    assert.equal(r.trackedCount, 1);
    assert.deepEqual(r.periods.week.items.map((i) => i.slug), ['aa--one']);
  }
});

test('주제로 넓혀 더한 저장소: Trending 에 나온 적이 없으면 순위에도 추적 수에도 넣지 않습니다', () => {
  const expand = { topic: 'pdf', label: 'PDF 편집', addedAt: '2026-12-25' };
  const never = { firstSeen: null, lastSeen: null, daysSeen: 0, streak: 0 };
  const repos = [
    repo('a--trending', { trending: { firstSeen: DATE, lastSeen: DATE, daysSeen: 1, streak: 1 } }),
    repo('b--famous', { expand, trending: never }),
    repo('c--both', { expand, trending: { firstSeen: '2026-12-26', lastSeen: '2026-12-26', daysSeen: 1, streak: 0 } }),
    repo('d--today', { expand, trending: never }), // 오늘 막 올라왔는데 사실이 아직 안 고쳐진 경우
  ];
  const starsBySlug = Object.fromEntries([['a--trending', 10], ['b--famous', 900], ['c--both', 20], ['d--today', 5]].map(([s, g]) => [s, weekStars(s, g)]));
  const items = [{ rank: 1, slug: 'd--today', fullName: 'd/today', description: '', language: '', starsTotal: 1000, forks: 0, starsToday: 5 }];
  const r = computeRankings({ date: DATE, snapshot: snap(items), repos, starsBySlug, generatedAt: 'T' });
  assert.deepEqual(r.periods.week.items.map((i) => i.slug), ['c--both', 'a--trending', 'd--today']);
  assert.equal(r.trackedCount, 3);
  assert.deepEqual(r.periods.today.items.map((i) => i.slug), ['d--today']);
  for (const p of Object.values(r.periods)) assert.ok(!JSON.stringify(p).includes('b--famous'));
});

test('끝 날짜 값: 매일 기록에 오늘 값이 없으면 같은 날 스냅샷의 전체 별 수를 씁니다', () => {
  const snapshot = snap([{ rank: 1, slug: 'aa--one', fullName: 'aa/one', starsTotal: 700, starsToday: 20 }]);
  const starsBySlug = { 'aa--one': { daily: { '2026-12-20': 600 }, history: { source: 'none' } } };
  const r = computeRankings({ date: DATE, snapshot, repos: [repo('aa--one')], starsBySlug });
  assert.equal(r.periods.week.items[0].gain, 100);
});

// ---------- 변동 ----------

const moveFixture = () => {
  const repos = [repo('aa--a'), repo('bb--b'), repo('cc--c'), repo('dd--d')];
  const starsBySlug = { 'bb--b': weekStars('bb--b', 400), 'aa--a': weekStars('aa--a', 300), 'cc--c': weekStars('cc--c', 200), 'dd--d': weekStars('dd--d', 100) };
  const snapshot = snap([
    { rank: 1, slug: 'bb--b', fullName: 'bb/b', starsTotal: 1000, starsToday: 9 },
    { rank: 2, slug: 'dd--d', fullName: 'dd/d', starsTotal: 1000, starsToday: 8 },
  ]);
  return { repos, starsBySlug, snapshot };
};
const prevItem = (rank, slug, streakDays) => ({ rank, slug, gain: 1, prevRank: null, move: 'same', moveBy: 0, streakDays });

test('변동: 전날과 비교해 new / up / down / same 과 오르내린 칸 수, 연속 일수', () => {
  const { repos, starsBySlug, snapshot } = moveFixture();
  const prevRankings = {
    date: '2026-12-26',
    periods: {
      today: { items: [prevItem(1, 'zz--old', 2), prevItem(2, 'bb--b', 3)] },
      week: { items: [prevItem(1, 'aa--a', 5), prevItem(2, 'ee--gone', 9), prevItem(3, 'cc--c', 2), prevItem(4, 'bb--b', 1)] },
    },
  };
  const r = computeRankings({ date: DATE, snapshot, repos, starsBySlug, prevRankings });
  assert.deepEqual(r.periods.week.items, [
    { rank: 1, slug: 'bb--b', gain: 400, prevRank: 4, move: 'up', moveBy: 3, streakDays: 2 },
    { rank: 2, slug: 'aa--a', gain: 300, prevRank: 1, move: 'down', moveBy: 1, streakDays: 6 },
    { rank: 3, slug: 'cc--c', gain: 200, prevRank: 3, move: 'same', moveBy: 0, streakDays: 3 },
    { rank: 4, slug: 'dd--d', gain: 100, prevRank: null, move: 'new', moveBy: 0, streakDays: 1 },
  ]);
  // 오늘 순위도 같은 방식. 저장소 사실에 연속 일수가 없으면 전날 값 + 1
  assert.deepEqual(r.periods.today.items, [
    { rank: 1, slug: 'bb--b', gain: 9, prevRank: 2, move: 'up', moveBy: 1, streakDays: 4 },
    { rank: 2, slug: 'dd--d', gain: 8, prevRank: null, move: 'new', moveBy: 0, streakDays: 1 },
  ]);
  // 전날 파일에 그 기간이 없으면(month) 변동을 표시하지 않습니다
  assert.equal(r.periods.month.items.length, 4);
  for (const item of r.periods.month.items) {
    assert.equal(item.move, 'same');
    assert.equal(item.prevRank, null);
  }
});

test('전날 파일 없음: 모두 same, prevRank 는 null, 연속 일수 1', () => {
  const { repos, starsBySlug, snapshot } = moveFixture();
  const r = computeRankings({ date: DATE, snapshot, repos, starsBySlug, prevRankings: null });
  for (const item of [...r.periods.week.items, ...r.periods.today.items]) {
    assert.equal(item.prevRank, null);
    assert.equal(item.move, 'same');
    assert.equal(item.moveBy, 0);
    assert.equal(item.streakDays, 1);
  }
  assert.equal(r.periods.week.items.length, 4);
});

test('전날 파일이 있어도 날짜가 전날이 아니거나 그 기간이 비어 있었으면 변동을 표시하지 않습니다', () => {
  const { repos, starsBySlug, snapshot } = moveFixture();
  const stale = { date: '2026-12-20', periods: { week: { items: [prevItem(1, 'aa--a', 5)] } } };
  const emptyWeek = { date: '2026-12-26', periods: { week: { coverage: 'none', items: [] } } };
  for (const prevRankings of [stale, emptyWeek]) {
    const week = computeRankings({ date: DATE, snapshot, repos, starsBySlug, prevRankings }).periods.week;
    assert.deepEqual(week.items.map((i) => i.move), ['same', 'same', 'same', 'same']);
    assert.deepEqual(week.items.map((i) => i.prevRank), [null, null, null, null]);
  }
});

// ---------- 기간의 coverage 와 note ----------

test('자료 없음: 계산할 기록이 하나도 없으면 none 과 빈 items', () => {
  const repos = [repo('aa--one'), repo('bb--two')];
  const starsBySlug = { 'aa--one': { daily: { [DATE]: 500 }, history: { source: 'none' } } }; // 오늘 하루치뿐, bb--two 는 기록 없음
  const r = computeRankings({ date: DATE, snapshot: snap([]), repos, starsBySlug });
  assert.equal(r.trackedCount, 2);
  for (const id of ['week', 'month', 'quarter', 'half', 'year']) {
    assert.equal(r.periods[id].coverage, 'none');
    assert.deepEqual(r.periods[id].items, []);
    assert.match(r.periods[id].note, /기록이 없습니다/);
  }
});

test('부분 자료: 순위에 부분 항목이 하나라도 있으면 partial, note 에 언제부터의 기록인지 적습니다', () => {
  const repos = [repo('aa--full'), repo('bb--part'), repo('cc--nodata')];
  const starsBySlug = {
    'aa--full': weekStars('aa--full', 40),
    'bb--part': { daily: { '2026-12-25': 100, [DATE]: 190 }, history: { source: 'none' } },
  };
  const week = computeRankings({ date: DATE, snapshot: snap([]), repos, starsBySlug }).periods.week;
  assert.equal(week.coverage, 'partial');
  assert.deepEqual(week.items.map((i) => i.slug), ['bb--part', 'aa--full']);
  assert.equal(week.items[0].partial, true);
  assert.equal(week.items[0].since, '2026-12-25');
  assert.equal('partial' in week.items[1], false);
  assert.match(week.note, /^2개 가운데 1개는 7일 치 기록을 다 받지 못해 12월 25일부터 늘어난 별만 세었습니다\. 그래서 실제보다 순위가 낮을 수 있습니다\./);
  assert.match(week.note, /추적하는 3개 중 1개는 기록이 모자라 빠졌습니다\./);
  assert.doesNotMatch(week.note, /세계 표준시/); // 이력을 쓰지 않았으므로 날짜 근사 설명은 없습니다
});

test('빠진 저장소: 순위 항목이 모두 기간 전체여도, 기록이 모자라 빠진 추적 저장소가 있으면 partial 이고 몇 개인지 적습니다', () => {
  const repos = [repo('aa--one'), repo('bb--two'), repo('cc--new'), repo('dd--none'), repo('ee--gone', { status: { exists: false } })];
  const starsBySlug = {
    'aa--one': weekStars('aa--one', 40),
    'bb--two': weekStars('bb--two', 0), // 계산은 됐지만 늘지 않아 순위에 없음 — "빠진" 것으로 세지 않습니다
    'cc--new': { daily: { [DATE]: 500 }, history: { source: 'none' } }, // 오늘 하루치뿐
    // dd--none 은 별 기록 파일이 아예 없음
    'ee--gone': weekStars('ee--gone', 99), // 사라진 저장소는 추적 수에 넣지 않습니다
  };
  const r = computeRankings({ date: DATE, snapshot: snap([]), repos, starsBySlug });
  assert.equal(r.trackedCount, 4);
  const week = r.periods.week;
  assert.equal(week.coverage, 'partial');
  assert.equal(week.note, '추적하는 4개 중 2개는 기록이 모자라 빠졌습니다.');
  assert.deepEqual(week.items.map((i) => [i.slug, i.gain]), [['aa--one', 40]]);
  assert.equal('partial' in week.items[0], false); // 항목 자체는 기간 전체로 계산한 것입니다

  // 빠진 것이 없으면 full 이고 note 도 비어 있습니다.
  const whole = computeRankings({ date: DATE, snapshot: snap([]), repos: repos.slice(0, 2), starsBySlug }).periods.week;
  assert.equal(whole.coverage, 'full');
  assert.equal(whole.note, '');

  // 계산된 저장소가 늘지 않아 순위가 비어도, 빠진 저장소가 있으면 partial 입니다.
  const flat = computeRankings({ date: DATE, snapshot: snap([]), repos: [repo('bb--two'), repo('dd--none')], starsBySlug }).periods.week;
  assert.equal(flat.coverage, 'partial');
  assert.deepEqual(flat.items, []);
  assert.equal(flat.note, '이 기간에 개발자 관심(별)이 늘어난 저장소가 없습니다. 추적하는 2개 중 1개는 기록이 모자라 빠졌습니다.');

  // 계산할 수 있는 저장소가 하나도 없으면 partial 이 아니라 none 입니다.
  const none = computeRankings({ date: DATE, snapshot: snap([]), repos: [repo('cc--new'), repo('dd--none')], starsBySlug }).periods.week;
  assert.equal(none.coverage, 'none');
  assert.deepEqual(none.items, []);
});

test('빠진 저장소: 기간마다 따로 셉니다(짧은 기간은 full, 긴 기간은 partial 일 수 있습니다)', () => {
  // aa--old 는 30주치 이력만 있는 오래된 저장소, bb--week 는 7일 전과 오늘의 매일 기록만 있는 저장소
  const gains = {};
  for (let i = 1; i <= 210; i++) gains[new Date(Date.parse(`${DATE}T00:00:00Z`) - i * 86400000).toISOString().slice(0, 10)] = 2;
  const repos = [repo('aa--old'), repo('bb--week')];
  const starsBySlug = {
    'aa--old': { daily: { [DATE]: 5000 }, history: { source: 'api', fetchedAt: FRESH_FETCH, complete: false, gains } },
    'bb--week': weekStars('bb--week', 30),
  };
  const r = computeRankings({ date: DATE, snapshot: snap([]), repos, starsBySlug });
  assert.equal(r.periods.week.coverage, 'full');
  assert.deepEqual(r.periods.week.items.map((i) => [i.slug, i.gain]), [['bb--week', 30], ['aa--old', 14]]);
  // 한 달 창: bb--week 는 7일 전부터의 기록뿐이라 부분 항목으로 들어갑니다(빠진 것은 아님).
  assert.equal(r.periods.month.coverage, 'partial');
  assert.doesNotMatch(r.periods.month.note, /기록이 모자라 빠졌습니다/);
  assert.equal(r.periods.month.items.length, 2);
});

test('부분 자료: 모두 같은 날부터면 한 문장, 날짜가 여럿이면 이른 날과 늦은 날을 적습니다', () => {
  const same = computeRankings({
    date: DATE, snapshot: snap([]), repos: [repo('aa--one'), repo('bb--two')],
    starsBySlug: {
      'aa--one': { daily: { '2026-12-26': 100, [DATE]: 110 } },
      'bb--two': { daily: { '2026-12-26': 100, [DATE]: 120 } },
    },
  }).periods.year;
  assert.equal(same.coverage, 'partial');
  // 모두 같은 날부터 센 것이면 서로 견주는 데 문제가 없으므로, 순위가 낮을 수 있다고 적지 않습니다.
  assert.equal(same.note, '2개 모두 1년 치 기록을 다 받지 못해 12월 26일부터 늘어난 별만 세었습니다.');

  const mixed = computeRankings({
    date: '2027-01-02', snapshot: null, repos: [repo('aa--one'), repo('bb--two')],
    starsBySlug: {
      'aa--one': { daily: { '2026-12-30': 100, '2027-01-02': 110 } },
      'bb--two': { daily: { '2027-01-01': 100, '2027-01-02': 120 } },
    },
  }).periods.week;
  assert.equal(mixed.note, '2개 모두 7일 치 기록을 다 받지 못해 이르면 2026년 12월 30일, 늦으면 1월 1일부터 늘어난 별만 세었습니다. 그래서 실제보다 순위가 낮을 수 있습니다.');
});

// ---------- 본보기 별 이력 (pipeline/fixtures) ----------

test('본보기 별 이력: linkedin-skills 의 저장 자료로 7·30·90·180·365일 증가분이 맞게 나옵니다', () => {
  const api = readJson(path.join(DIR.fixtures, 'api-repo-linkedin-skills.json'));
  const weeks = readJson(path.join(DIR.fixtures, 'api-star-history-linkedin-skills.json'));
  // 계약 2.3절: 주(일요일 0시 UTC) + 요일 순서 → UTC 날짜별 늘어난 수
  const gains = {};
  for (const w of weeks) {
    w.days.forEach((n, i) => {
      gains[new Date((w.week + i * 86400) * 1000).toISOString().slice(0, 10)] = n;
    });
  }
  const slug = toSlug(api.full_name);
  assert.equal(slug, 'sergebulaev--linkedin-skills');
  const total = api.stargazers_count;
  const repos = [{ slug, fullName: api.full_name, createdAt: api.created_at, starsTotal: total, trending: { streak: 1 } }];
  const starsBySlug = { [slug]: { slug, daily: { [DATE]: total }, history: { source: 'api', fetchedAt: FRESH_FETCH, complete: false, gains } } };
  const snapshot = snap([{ rank: 11, slug, fullName: api.full_name, starsTotal: total, starsToday: 71 }]);

  const r = computeRankings({ date: DATE, snapshot, repos, starsBySlug, prevRankings: null });
  assert.equal(r.trackedCount, 1);
  assert.deepEqual(r.periods.today.items, [{ rank: 1, slug, gain: 71, prevRank: null, move: 'same', moveBy: 0, streakDays: 1 }]);
  // 가장 최근 주(12/20~12/26)의 합은 API 가 준 주간 합계와 같아야 합니다
  assert.equal(weeks[0].total, 595);
  assert.equal(r.periods.week.items[0].gain, 595);
  assert.equal(r.periods.month.items[0].gain, 1054);
  assert.equal(r.periods.quarter.items[0].gain, 3701);
  assert.equal(r.periods.half.items[0].gain, 7032);
  // 365일 창(2025-12-27~)은 이력 30주로는 못 덮지만, 저장소가 2026년 4월에 만들어졌으므로 지금의 별 수 전체가 곧 늘어난 수
  assert.equal(r.periods.year.items[0].gain, total);
  for (const id of ['week', 'month', 'quarter', 'half', 'year']) {
    assert.equal(r.periods[id].coverage, 'full', id);
    assert.equal(r.periods[id].items.length, 1);
    assert.equal('partial' in r.periods[id].items[0], false);
  }
  // 이력으로 계산한 기간에는 날짜 근사(UTC와 한국 날짜)를 note 에 적습니다
  assert.match(r.periods.week.note, /세계 표준시\(UTC\)/);
  assert.match(r.periods.week.note, /최대 하루/);
  assert.equal(r.periods.year.note, '');
});
