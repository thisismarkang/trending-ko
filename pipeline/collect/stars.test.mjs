// 별 기록 시험. 저장해 둔 본보기 응답과 가짜 gh 만 씁니다. 인터넷에 나가지 않습니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DIR } from '../lib/paths.mjs';
import { readJson } from '../lib/io.mjs';
import { RateLimitError } from '../lib/github.mjs';
import { weeksToGains, needsHistory, needsSecondPage, fetchHistoryPage, mergeHistory, buildStars, noHistory } from './stars.mjs';

const weeks = readJson(path.join(DIR.fixtures, 'api-star-history-linkedin-skills.json'));
const NOW = new Date('2026-12-27T01:03:31Z'); // 본보기 응답을 받은 시각(UTC), 일요일

test('주 단위 응답을 날짜로 풉니다: week 는 일요일 0시(UTC), days 는 일~토', () => {
  // 1797724800 = 2026-12-20(일) 00:00 UTC, days = [11, 22, 19, 26, 39, 53, 425]
  assert.equal(new Date(1797724800 * 1000).toISOString(), '2026-12-20T00:00:00.000Z');
  assert.equal(new Date(1797724800 * 1000).getUTCDay(), 0);
  const gains = weeksToGains(weeks, NOW);
  assert.equal(gains['2026-12-20'], 11); // 일
  assert.equal(gains['2026-12-21'], 22); // 월
  assert.equal(gains['2026-12-22'], 19);
  assert.equal(gains['2026-12-23'], 26);
  assert.equal(gains['2026-12-24'], 39);
  assert.equal(gains['2026-12-25'], 53); // 금
  assert.equal(gains['2026-12-26'], 425); // 토
  assert.equal(gains['2026-12-13'], 27); // 그 전 주 일요일
  assert.equal(gains['2026-12-19'], 12); // 그 전 주 토요일
});

test('30주 = 210일이 모두 들어가고, 0인 날도 0으로 적고, 합계가 맞습니다', () => {
  const gains = weeksToGains(weeks, NOW);
  const dates = Object.keys(gains);
  assert.equal(dates.length, 210);
  assert.equal(dates[0], '2026-12-26'); // 최신 날짜부터
  assert.equal(dates[dates.length - 1], '2026-05-31'); // 가장 오래된 주의 일요일
  assert.equal(gains['2026-07-05'], 0); // days 가 0인 날
  const total = weeks.reduce((s, w) => s + w.total, 0);
  assert.equal(
    Object.values(gains).reduce((s, n) => s + n, 0),
    total,
  );
});

test('오늘(UTC)보다 뒤 날짜는 넣지 않습니다', () => {
  // 수요일(2026-12-23)에 받았다고 치면 목·금·토는 아직 오지 않은 날입니다.
  const gains = weeksToGains(weeks, new Date('2026-12-23T10:00:00Z'));
  assert.equal(gains['2026-12-23'], 26); // 오늘은 넣음
  assert.equal('2026-12-24' in gains, false);
  assert.equal('2026-12-25' in gains, false);
  assert.equal('2026-12-26' in gains, false);
  assert.equal(Object.keys(gains).length, 207);

  // 한국 시간으로는 이미 다음 날이어도 UTC 날짜가 기준입니다.
  const edge = weeksToGains(weeks, new Date('2026-12-22T23:30:00Z')); // KST 12-23 08:30
  assert.equal(edge['2026-12-22'], 19);
  assert.equal('2026-12-23' in edge, false);
});

test('모양이 이상한 응답은 건너뜁니다', () => {
  assert.deepEqual(weeksToGains(null, NOW), {});
  assert.deepEqual(weeksToGains({ message: 'x' }, NOW), {});
  const gains = weeksToGains([{ week: 'x', days: [1] }, { week: 1797724800, days: [1, null, 'a', 4] }, null], NOW);
  assert.deepEqual(gains, { '2026-12-23': 4, '2026-12-20': 1 });
});

test('별 이력은 없거나 받은 지 7일이 넘었을 때만 다시 받습니다', () => {
  assert.equal(needsHistory(null, NOW), true);
  assert.equal(needsHistory({ slug: 'a--b', daily: {} }, NOW), true);
  assert.equal(needsHistory({ history: noHistory(null) }, NOW), true);
  assert.equal(needsHistory({ history: { source: 'api', fetchedAt: '2026-12-21T10:00:00+09:00', gains: {} } }, NOW), false); // 6일 전
  assert.equal(needsHistory({ history: { source: 'api', fetchedAt: '2026-12-19T10:00:00+09:00', gains: {} } }, NOW), true); // 8일 전
  assert.equal(needsHistory({ history: { source: 'none', fetchedAt: '2026-12-26T10:00:00+09:00', gains: {} } }, NOW), false); // 어제 물어봤는데 없다고 함
});

function fakeGh(routes) {
  const seen = [];
  return {
    seen,
    async get(p) {
      seen.push(p);
      const r = routes[p];
      if (r instanceof Error) throw r;
      if (!r) return { status: 404, data: null, headers: {}, fromCache: false };
      return { status: r.status ?? 200, data: r.data, headers: r.headers ?? {}, fromCache: false };
    },
  };
}

test('1쪽을 받아 이력을 만듭니다(다음 쪽이 있으면 complete=false)', async () => {
  const gh = fakeGh({
    '/repos/sergebulaev/linkedin-skills/stargazers/history': {
      data: weeks,
      headers: { link: '<https://api.github.com/repositories/1210670063/stargazers/history?page=2>; rel="next", <https://api.github.com/repositories/1210670063/stargazers/history?page=2>; rel="last"' },
    },
  });
  const page = await fetchHistoryPage({ fullName: 'sergebulaev/linkedin-skills', gh, page: 1, now: NOW });
  assert.equal(page.state, 'ok');
  assert.equal(page.hasNext, true);
  const history = mergeHistory(null, page, { page: 1, now: NOW });
  assert.equal(history.source, 'api');
  assert.equal(history.fetchedAt, '2026-12-27T10:03:31+09:00');
  assert.equal(history.complete, false);
  assert.equal(history.pages, 1);
  assert.equal(Object.keys(history.gains).length, 210);
  assert.equal(needsSecondPage(history), true);
});

test('2쪽을 합치면 더 오래된 날짜가 붙고, 다음 쪽이 없으면 complete=true', async () => {
  const older = [{ week: 1797724800 - 30 * 7 * 86400, total: 6, days: [1, 1, 1, 1, 1, 1, 0] }];
  const gh = fakeGh({
    '/repos/a/b/stargazers/history': { data: weeks, headers: { link: '<https://api.github.com/repositories/1/stargazers/history?page=2>; rel="next"' } },
    '/repos/a/b/stargazers/history?page=2': { data: older, headers: {} },
  });
  const h1 = mergeHistory(null, await fetchHistoryPage({ fullName: 'a/b', gh, page: 1, now: NOW }), { page: 1, now: NOW });
  const p2 = await fetchHistoryPage({ fullName: 'a/b', gh, page: 2, now: NOW });
  assert.equal(gh.seen[1], '/repos/a/b/stargazers/history?page=2');
  const h2 = mergeHistory(h1, p2, { page: 2, now: NOW });
  assert.equal(h2.complete, true);
  assert.equal(h2.pages, 2);
  assert.equal(Object.keys(h2.gains).length, 217);
  assert.equal(h2.gains['2026-05-24'], 1);
  assert.equal(h2.gains['2026-12-26'], 425);
  assert.equal(needsSecondPage(h2), false);
});

test('다시 받을 때 이전 기록과 이어지면 예전 날짜를 지키고 "다 받음"을 이어받습니다', () => {
  const prev = { source: 'api', fetchedAt: '2026-12-19T06:00:00+09:00', complete: true, pages: 2, gains: { '2026-12-18': 5, '2026-01-01': 3 } };
  const page = { state: 'ok', gains: weeksToGains(weeks, NOW), hasNext: true };
  const merged = mergeHistory(prev, page, { page: 1, now: NOW });
  assert.equal(merged.gains['2026-01-01'], 3); // 예전 날짜는 그대로
  assert.equal(merged.gains['2026-12-18'], 20); // 겹치는 날짜는 새 값으로
  assert.equal(merged.complete, true);
  assert.equal(merged.pages, 2);

  // 빈 날이 생길 만큼 오래된 기록이면 이어받지 않습니다.
  const gap = { source: 'api', fetchedAt: '2026-01-10T06:00:00+09:00', complete: true, pages: 2, gains: { '2026-01-09': 5 } };
  const merged2 = mergeHistory(gap, page, { page: 1, now: NOW });
  assert.equal(merged2.complete, false);
  assert.equal(merged2.pages, 1);
  assert.equal(merged2.gains['2026-01-09'], 5);
});

test('못 받으면 source: none, 한도 오류는 그대로 올라갑니다', async () => {
  const none = await fetchHistoryPage({ fullName: 'a/b', gh: fakeGh({}), page: 1, now: NOW });
  assert.equal(none.state, 'none');
  assert.deepEqual(mergeHistory(null, none, { now: NOW }), { source: 'none', fetchedAt: '2026-12-27T10:03:31+09:00', complete: false, gains: {} });

  const later = await fetchHistoryPage({ fullName: 'a/b', gh: fakeGh({ '/repos/a/b/stargazers/history': { status: 202, data: {} } }), page: 1, now: NOW });
  assert.equal(later.state, 'later');
  assert.deepEqual(mergeHistory(null, later, { now: NOW }), { source: 'none', fetchedAt: null, complete: false, gains: {} });

  const limited = fakeGh({ '/repos/a/b/stargazers/history': new RateLimitError('한도') });
  await assert.rejects(() => fetchHistoryPage({ fullName: 'a/b', gh: limited, page: 1, now: NOW }), RateLimitError);

  // 예전에 받은 이력이 있으면 '없음' 답을 받아도 버리지 않습니다.
  const prev = { source: 'api', fetchedAt: '2026-12-01T06:00:00+09:00', complete: true, pages: 1, gains: { '2026-11-30': 2 } };
  assert.deepEqual(mergeHistory(prev, none, { now: NOW }).gains, { '2026-11-30': 2 });
});

test('별 기록 조립: 오늘 별 수를 daily 에 적고 이전 날짜는 지킵니다', () => {
  const prev = { slug: 'a--b', daily: { '2026-12-26': 7213, '2026-12-25': 7100 }, history: { source: 'api', fetchedAt: 'x', complete: true, gains: { '2026-12-25': 53 } } };
  const stars = buildStars({ slug: 'a--b', prev, date: '2026-12-27', starsTotal: 7284 });
  assert.deepEqual(stars.daily, { '2026-12-25': 7100, '2026-12-26': 7213, '2026-12-27': 7284 });
  assert.deepEqual(stars.history, prev.history);
  assert.deepEqual(Object.keys(stars), ['slug', 'daily', 'history']);

  // 같은 날 다시 돌리면 덮어씁니다. 숫자를 못 읽은 날은 적지 않습니다.
  assert.equal(buildStars({ slug: 'a--b', prev: stars, date: '2026-12-27', starsTotal: 7290 }).daily['2026-12-27'], 7290);
  assert.deepEqual(buildStars({ slug: 'a--b', prev: null, date: '2026-12-27', starsTotal: null }), { slug: 'a--b', daily: {}, history: { source: 'none', fetchedAt: null, complete: false, gains: {} } });
});
