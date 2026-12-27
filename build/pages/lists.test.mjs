// 순위와 목록 화면(rank, easy, day, job, collection) 시험.
// 가짜 자료(build/fixtures/site)와 임시 폴더(os.tmpdir 아래)에 직접 만든 자료만 씁니다.
// 실제 data/, content/, dist/ 는 건드리지 않고, 인터넷도 쓰지 않습니다.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse, HTMLElement } from 'node-html-parser';
import { loadSiteData } from '../lib/data.mjs';
import { build } from '../build.mjs';
import { FIXTURE_ROOT, testConfig, makeTmp, removeTmp, readTree, copyFixture } from '../fixtures/helpers.mjs';
import { pages as rankPages, canCompare, PERIODS } from './rank.mjs';
import { pages as easyPages, easyLists } from './easy.mjs';
import { pages as dayPages } from './day.mjs';
import { pages as jobPages } from './job.mjs';
import { pages as collectionPages, toolSection, hasFreeChoice, longDate, isSafeId } from './collection.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NOW = new Date('2026-12-27T01:00:00Z');
const DRAFT_MARK = '초안표식ZZZ';
const FIXED_NOTE = '순위는 관심이 몰린 정도입니다. 좋다거나 안전하다는 뜻이 아닙니다.';
const NONE_NOTE = '아직 기록이 모자라 계산하지 못했습니다. 기록이 쌓이면 채워집니다.';
const EASE_NOTE = '쉬운 정도일 뿐, 안전 표시가 아닙니다';
const MODULES = { rank: rankPages, easy: easyPages, day: dayPages, job: jobPages, collection: collectionPages };

const tmps = [];
after(() => tmps.forEach(removeTmp));

// ---------- 도우미 ----------

function load({ root = FIXTURE_ROOT, site, config, drafts = false, base = '' } = {}) {
  return loadSiteData({ root, config: config || testConfig(site), drafts, base, now: NOW });
}

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n');
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** 가짜 자료를 임시 폴더로 복사합니다(고쳐 쓸 수 있게). */
function tmpRoot(keep) {
  const root = copyFixture(keep);
  tmps.push(root);
  return root;
}

/**
 * 가짜 자료에 승인된 도구 n개(마케팅 일감, "준비물이 있어요")를 더한 임시 자료 폴더.
 * 더한 도구는 오늘 목록에는 없고, 이번 주 순위의 5위부터 차례로 들어갑니다.
 */
function richRoot(n) {
  const root = tmpRoot();
  const repoBase = readJson(path.join(root, 'data', 'repos', 'acme--post-writer.json'));
  const toolBase = readJson(path.join(root, 'content', 'tools', 'acme--post-writer.json'));
  const rankFile = path.join(root, 'data', 'rankings', 'latest.json');
  const rankings = readJson(rankFile);
  for (let i = 1; i <= n; i++) {
    const slug = `bulk--tool-${i}`;
    const fullName = `bulk/tool-${i}`;
    writeJson(path.join(root, 'data', 'repos', `${slug}.json`), {
      ...repoBase,
      slug,
      fullName,
      url: `https://github.com/${fullName}`,
      description: `Bulk tool ${i}`,
      starsTotal: 1000 - i,
      trending: { firstSeen: '2026-12-20', lastSeen: '2026-12-20', daysSeen: 1, streak: 0 },
    });
    writeJson(path.join(root, 'content', 'tools', `${slug}.json`), {
      ...toolBase,
      slug,
      fullName,
      koName: `홍보 도우미 ${i}호`,
      what: `홍보 글을 돕습니다 ${i}.`,
      review: { ...toolBase.review, approvedAt: '2026-12-25T09:00:00+09:00' },
    });
    rankings.periods.week.items.push({ rank: 4 + i, slug, gain: 100 - i, prevRank: 4 + i, move: 'same', moveBy: 0, streakDays: 2 });
  }
  rankings.trackedCount = 6 + n;
  writeJson(rankFile, rankings);
  return root;
}

/** 마케팅 직무에 소개글을 넣은 설정 */
function withIntro(intro, site = {}) {
  const config = testConfig(site);
  config.jobs = config.jobs.map((j) => (j.id === 'marketing' ? { ...j, intro } : j));
  return config;
}

/** 순위 파일을 고쳐 쓴 임시 자료 폴더 */
function rootWithRankings(change) {
  const root = tmpRoot();
  const file = path.join(root, 'data', 'rankings', 'latest.json');
  const rankings = readJson(file);
  writeJson(file, change(rankings) || rankings);
  return root;
}

const get = (list, p) => {
  const found = list.find((x) => x.path === p);
  assert.ok(found, `${p} 화면이 있어야 합니다`);
  return found;
};
const hasNoindex = (text) => /<meta name="robots" content="noindex/.test(text);
const mainOf = (text) => text.match(/<main[\s\S]*<\/main>/)[0];
const count = (text, re) => (text.match(re) || []).length;

/** 다섯 모듈이 만든 화면을 모두 모읍니다. */
function allPages(ctx) {
  return Object.values(MODULES).flatMap((fn) => fn(ctx));
}

// ---------- 1. 순위 ----------

test('순위: 기간 탭 6개가 저마다 주소를 가진 링크이고, /rank/ 는 이번 주를 보여 줍니다', () => {
  const ctx = load();
  const list = rankPages(ctx);
  assert.deepEqual(
    list.map((p) => p.path),
    ['/rank/', '/rank/today/', '/rank/week/', '/rank/month/', '/rank/quarter/', '/rank/half/', '/rank/year/'],
  );
  for (const p of list) {
    const doc = parse(p.html);
    const tabs = doc.querySelectorAll('.seg a');
    assert.deepEqual(tabs.map((a) => a.getAttribute('href')), PERIODS.map((d) => `/rank/${d.id}/`));
    assert.deepEqual(tabs.map((a) => a.text), ['오늘', '이번 주', '이번 달', '분기', '반기', '올해']);
    assert.equal(tabs.filter((a) => a.getAttribute('aria-current') === 'page').length, 1, `${p.path}: 켜진 탭은 하나`);
    assert.ok(p.html.includes(`<p class="notice">${FIXED_NOTE}</p>`), `${p.path}: 고정 문구`);
    assert.match(p.html, /집계 대상: 이 사이트가 추적한 저장소 6개 · 기준: 기간 안에 늘어난 별 수/, `${p.path}: 집계 대상`);
    assert.match(p.html, /<a href="\/rank\/" aria-current="page">순위<\/a>/, `${p.path}: 하단 탭`);
    assert.equal(p.lastmod, '2026-12-27');
  }
  const first = get(list, '/rank/').html;
  const week = get(list, '/rank/week/').html;
  assert.match(first, /<h1 class="page-title">이번 주 순위<\/h1>/);
  assert.match(first, /<a href="\/rank\/week\/" aria-current="page">이번 주<\/a>/);
  assert.equal(mainOf(first), mainOf(week), '/rank/ 와 /rank/week/ 는 같은 순위를 보여 줍니다');
  assert.ok(!first.includes('지금은 오늘 순위입니다'));
  assert.match(get(list, '/rank/today/').html, /<h1 class="page-title">오늘 순위<\/h1>/);
  assert.match(get(list, '/rank/today/').html, /<title>오늘 순위 · /);
  assert.match(first, /<title>순위 · /);
});

test('순위: 일부 기록(partial)이면 설명을 그대로 보여 주고, 기간 날짜와 줄 내용이 맞습니다', () => {
  const ctx = load();
  const week = get(rankPages(ctx), '/rank/week/').html;
  assert.match(week, /<p class="notice rank-note">12월 26일부터의 기록으로 계산했습니다<\/p>/);
  // 기간은 접지 않고 제목 바로 아래에 늘 보입니다.
  assert.match(week, /<h1 class="page-title">이번 주 순위<\/h1>\n<p class="lead rank-range">최근 6일 동안 늘어난 별을 세었습니다\(12월 21일~12월 27일\)\.<\/p>/);
  const rows = parse(week).querySelectorAll('ol.rank-list > li');
  assert.equal(rows.length, 3, '모르는 저장소(nobody--nothing)는 건너뜁니다');
  assert.deepEqual(rows.map((li) => li.querySelector('.tool-row__rank').text), ['1', '2', '3']);
  assert.deepEqual(rows.map((li) => li.querySelector('a').getAttribute('href')), [
    '/tool/acme--sheet-helper/',
    '/tool/acme--post-writer/',
    '/tool/devcorp--core-lib/',
  ]);
  // 승인된 글이 있으면 한국어 이름과 원래 이름, 없으면 원래 이름만
  assert.equal(rows[0].querySelector('.tool-row__name').text, '엑셀 표 정리 도우미');
  assert.equal(rows[0].querySelector('.tool-row__orig').text, 'Acme/sheet-helper');
  assert.equal(rows[2].querySelector('.tool-row__name').text, 'DevCorp/core-lib');
  assert.match(rows[2].querySelector('.tool-row__orig').text, /^A low-level parsing library/, '한국어 이름이 없으면 원문 설명');
  // 쉬운 정도 딱지와 늘어난 수
  assert.match(rows[0].innerHTML, /ease-tag--ready[\s\S]*바로 됨/);
  assert.match(rows[2].innerHTML, /ease-tag--dev[\s\S]*개발자용/);
  assert.deepEqual(rows.map((li) => li.querySelector('.tool-row__stat').text), ['이번 주 별 +1,800', '이번 주 별 +640', '이번 주 별 +210']);
  assert.ok(week.includes(EASE_NOTE));
  // 오늘은 하루짜리 기간이고, Trending 화면 순서라는 설명이 붙습니다.
  const today = get(rankPages(ctx), '/rank/today/').html;
  assert.match(today, /<p class="lead rank-range">12월 27일 하루 동안 늘어난 별을 함께 적었습니다\. 순서는 GitHub Trending 화면 그대로입니다\.<\/p>/);
  assert.ok(!today.includes('rank-note'), '설명(note)이 비어 있으면 자리를 만들지 않습니다');
});

test('순위: 계산하지 못한 기간(none)에는 정해 둔 문구만 나옵니다', () => {
  const ctx = load();
  for (const id of ['month', 'quarter', 'half', 'year']) {
    const p = get(rankPages(ctx), `/rank/${id}/`);
    assert.ok(p.html.includes(NONE_NOTE), `${id}: 빈 상태 문구`);
    assert.match(p.html, /<a href="\/rank\/today\/">오늘 순위 보기<\/a>/);
    assert.equal(count(p.html, /<li class="row/g), 0);
    assert.equal(p.indexable, false);
  }
  // none 인 기간에 설명(note)이 적혀 있어도 정해 둔 문구를 씁니다.
  const root = rootWithRankings((r) => {
    r.periods.month.note = '기계가 적어 둔 다른 설명';
  });
  const month = get(rankPages(load({ root })), '/rank/month/').html;
  assert.ok(month.includes(NONE_NOTE));
  assert.ok(!month.includes('기계가 적어 둔 다른 설명'));
});

test('순위: 이번 주가 none 이면 /rank/ 는 오늘을 보여 줍니다', () => {
  const root = rootWithRankings((r) => {
    r.periods.week = { ...r.periods.week, coverage: 'none', note: '', items: [] };
  });
  const list = rankPages(load({ root }));
  const first = get(list, '/rank/').html;
  assert.match(first, /<h1 class="page-title">오늘 순위<\/h1>/);
  assert.match(first, /<a href="\/rank\/today\/" aria-current="page">오늘<\/a>/);
  assert.match(first, /이번 주 순위는 기록이 더 쌓이면 보여 드립니다\. 지금은 오늘 순위입니다\./);
  assert.equal(count(first, /<li class="row/g), 2);
  assert.ok(get(list, '/rank/week/').html.includes(NONE_NOTE));
});

test('순위: 순위 자료가 없어도 죽지 않고, 오늘 순위는 오늘 스냅샷으로 보여 줍니다', () => {
  const root = tmpRoot((rel) => !rel.startsWith('data/rankings/'));
  const ctx = load({ root });
  assert.equal(ctx.rankings, null);
  const list = rankPages(ctx);
  assert.equal(list.length, 7);
  const first = get(list, '/rank/').html;
  assert.match(first, /<h1 class="page-title">오늘 순위<\/h1>/);
  const rows = parse(first).querySelectorAll('ol.rank-list > li');
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.map((li) => li.querySelector('.tool-row__rank').text), ['1', '2', '3', '4', '5']);
  assert.equal(rows[0].querySelector('.tool-row__stat').text, '오늘 별 +1,280');
  assert.equal(rows[4].querySelector('.tool-row__stat'), null, '숫자를 모르면 숫자 자리를 만들지 않습니다');
  assert.ok(!mainOf(first).includes('class="move'), '견줄 전날 기록이 없으므로 변동 표시가 없습니다');
  assert.match(first, /전날 순위 기록이 없어 오르내림은 표시하지 않았습니다\./);
  assert.match(first, /집계 대상: 이 사이트가 추적한 저장소 6개/);
  for (const id of ['week', 'month', 'quarter', 'half', 'year']) assert.ok(get(list, `/rank/${id}/`).html.includes(NONE_NOTE));
  for (const p of list) assert.equal(p.indexable, false);
  // 기간 날짜는 오늘 목록 날짜에서 거꾸로 세어 적습니다(계약 2.4절: 최근 7·30·90·180·365일).
  assert.match(first, /rank-range">12월 27일 하루 동안/);
  // 계산하지 못한 기간에는 "세었습니다"라고 적지 않습니다. 해가 바뀌는 기간에는 연도까지 적습니다.
  assert.match(get(list, '/rank/week/').html, /최근 7일 동안 늘어난 별을 세는 순위입니다\(12월 20일~12월 27일\)\./);
  assert.match(get(list, '/rank/month/').html, /최근 30일 동안 늘어난 별을 세는 순위입니다\(11월 27일~12월 27일\)\./);
  assert.match(get(list, '/rank/year/').html, /최근 365일 동안 늘어난 별을 세는 순위입니다\(2025년 12월 27일~2026년 12월 27일\)\./);
});

test('순위: 자료가 하나도 없거나, 기간 칸이 비어 있어도({}) 죽지 않습니다', () => {
  const empty = makeTmp('tk-root-');
  tmps.push(empty);
  const list = rankPages(load({ root: empty }));
  assert.equal(list.length, 7);
  for (const p of list) {
    assert.ok(p.html.includes(NONE_NOTE));
    assert.ok(!p.html.includes('오늘 순위 보기'), '오늘 목록도 없으면 오늘 순위 링크를 두지 않습니다');
    assert.match(p.html, /집계 대상: 이 사이트가 추적한 저장소 0개 · 기준: 기간 안에 늘어난 별 수<\/p>/);
    assert.ok(!p.html.includes('rank-range'), '날짜를 모르면 기간을 적지 않습니다');
    assert.ok(hasNoindex(p.html));
  }
  // 계약 2.4절의 본보기처럼 기간이 빈 칸({})으로 온 경우와 모양이 틀린 경우
  const root = rootWithRankings((r) => {
    r.periods.week = {};
    r.periods.month = null;
    r.periods.quarter = { coverage: 'full', items: 'not-a-list' };
    r.periods.half = { coverage: 'full', note: '', items: [null, 3, { slug: 7 }, { slug: 'nobody--nothing', rank: 1 }] };
    delete r.periods.year;
    delete r.trackedCount;
  });
  const odd = rankPages(load({ root }));
  for (const id of ['week', 'month', 'quarter', 'year']) assert.ok(get(odd, `/rank/${id}/`).html.includes(NONE_NOTE), id);
  assert.match(get(odd, '/rank/half/').html, /이 기간에는 순위에 오른 저장소가 없습니다\./);
  assert.match(get(odd, '/rank/').html, /<h1 class="page-title">오늘 순위<\/h1>/);
});

test('순위: 변동 표시는 전날과 견줄 수 있을 때만 나옵니다', () => {
  assert.equal(canCompare({ move: 'new', prevRank: null }), true);
  assert.equal(canCompare({ move: 'up', prevRank: 3, moveBy: 2 }), true);
  assert.equal(canCompare({ move: 'same', prevRank: 1 }), true);
  assert.equal(canCompare({ move: 'same', prevRank: null, streakDays: 9 }), false);
  assert.equal(canCompare({ move: 'up', prevRank: null, moveBy: 2 }), false);
  assert.equal(canCompare(null), false);

  // 견줄 수 있을 때: ▲ n, 새로 뜸, ▼ n, n일 연속
  const withPrev = rootWithRankings((r) => {
    r.periods.today.items.push({ rank: 3, slug: 'devcorp--core-lib', gain: 210, prevRank: 3, move: 'same', moveBy: 0, streakDays: 5 });
  });
  const week = get(rankPages(load()), '/rank/week/').html;
  const moves = parse(week)
    .querySelectorAll('ol.rank-list > li')
    .map((li) => li.querySelector('.tool-row__move')?.text || '');
  assert.deepEqual(moves, ['▲ 11칸 오름', '새로 뜸', '▼ 11칸 내림']);
  assert.match(week, /<span class="tool-row__move"><span class="move move--up"><span aria-hidden="true">▲ 1<\/span><span class="sr-only">1칸 오름<\/span><\/span><\/span>/);
  assert.match(week, /<span class="tool-row__move"><span class="move move--new">새로 뜸<\/span><\/span>/);
  const today = get(rankPages(load({ root: withPrev })), '/rank/today/').html;
  assert.match(today, /<span class="tool-row__move"><span class="move">5일 연속<\/span><\/span>/);
  assert.match(today, /&#39;새로 뜸&#39;은 전날 순위에 없던 것/);

  // 전날 기록이 없을 때(계약 2.4절: prevRank null, move 'same'): 연속 일수가 커도, 값이 섞여 와도 표시하지 않습니다.
  const noPrev = rootWithRankings((r) => {
    r.periods.today.items = [
      { rank: 1, slug: 'acme--sheet-helper', gain: 1280, prevRank: null, move: 'same', moveBy: 0, streakDays: 3 },
      { rank: 2, slug: 'acme--post-writer', gain: 640, prevRank: null, move: 'same', moveBy: 0, streakDays: 1 },
      { rank: 3, slug: 'devcorp--core-lib', gain: 210, prevRank: null, move: 'up', moveBy: 2, streakDays: 7 },
    ];
  });
  const plain = get(rankPages(load({ root: noPrev })), '/rank/today/').html;
  assert.equal(count(plain, /<li class="row/g), 3);
  assert.ok(!mainOf(plain).includes('class="move'), '변동 표시가 없어야 합니다');
  assert.ok(!mainOf(plain).includes('tool-row__move'));
  assert.ok(!plain.includes('일 연속<'));
  assert.match(plain, /전날 순위 기록이 없어 오르내림은 표시하지 않았습니다\./);
});

test('순위: 정해 둔 개수(rankTop)까지만 보여 주고, 10개가 넘으면 접어 둡니다', () => {
  const root = richRoot(12);
  const full = get(rankPages(load({ root })), '/rank/week/').html;
  assert.equal(count(full, /<li class="row/g), 15);
  assert.match(full, /<section class="section" id="rank-list" data-list data-limit="10" aria-labelledby="rank-list-title">/);
  assert.match(full, /<button type="button" class="btn btn-text btn-block" data-list-more hidden>외 <span data-list-more-count>0<\/span>개 더 보기<\/button>/);
  assert.match(full, /집계 대상: 이 사이트가 추적한 저장소 18개/);

  const config = testConfig();
  config.site.limits = { ...config.site.limits, rankTop: 4 };
  const cut = get(rankPages(load({ root, config })), '/rank/week/').html;
  assert.equal(count(cut, /<li class="row/g), 4);
  assert.ok(!cut.includes('data-list-more'), '접을 것이 없으면 "더 보기" 단추를 만들지 않습니다');
  assert.ok(!cut.includes('data-limit'));

  // 가짜 자료의 기본 설정은 20위까지
  const many = richRoot(25);
  assert.equal(count(get(rankPages(load({ root: many })), '/rank/week/').html, /<li class="row/g), 20);
});

test('순위: 출시했고 승인된 글이 5개 이상 실린 화면만 검색에 엽니다', () => {
  // 가짜 자료: 이번 주에 승인된 글 2개 → 출시해도 noindex
  for (const p of rankPages(load({ site: { launched: true } }))) {
    assert.equal(p.indexable, false, p.path);
    assert.ok(hasNoindex(p.html), p.path);
  }
  // 승인된 글 4개(2 + 2) → 아직 noindex, 5개(2 + 3) → 열림
  const four = rankPages(load({ root: richRoot(2), site: { launched: true } }));
  assert.equal(get(four, '/rank/week/').indexable, false);
  assert.ok(hasNoindex(get(four, '/rank/week/').html));

  const root = richRoot(3);
  const open = rankPages(load({ root, site: { launched: true } }));
  for (const p of ['/rank/', '/rank/week/']) {
    assert.equal(get(open, p).indexable, true, p);
    assert.ok(!hasNoindex(get(open, p).html), p);
  }
  for (const p of ['/rank/today/', '/rank/month/', '/rank/quarter/', '/rank/half/', '/rank/year/']) {
    assert.equal(get(open, p).indexable, false, p);
    assert.ok(hasNoindex(get(open, p).html), p);
  }
  // 출시 전이면 모두 noindex
  for (const p of rankPages(load({ root }))) {
    assert.equal(p.indexable, false, p.path);
    assert.ok(hasNoindex(p.html), p.path);
  }
  // 미리보기 빌드는 출시 뒤여도 noindex(layout 이 막습니다)
  for (const p of rankPages(load({ root, site: { launched: true }, drafts: true }))) assert.ok(hasNoindex(p.html), p.path);
});

// ---------- 2. 쉬운 것만 ----------

test('쉬운 것만: "바로 쓸 수 있어요"와 "준비물이 있어요"만, 오늘 것 먼저 나옵니다', () => {
  const ctx = load({ site: { launched: true } });
  const list = easyPages(ctx);
  assert.equal(list.length, 1);
  const p = list[0];
  assert.equal(p.path, '/easy/');
  assert.equal(p.indexable, false);
  assert.ok(hasNoindex(p.html), '걸러 본 화면은 출시 뒤에도 noindex');
  assert.match(p.html, /<a href="\/easy\/" aria-current="page">쉬운 것만<\/a>/);

  // 위에 두 단계의 뜻과 고지
  const top = p.html.match(/<dl class="kv level-list">[\s\S]*?<\/dl>/)[0];
  assert.match(top, /바로 쓸 수 있어요[\s\S]*검은 창 없이, 열쇠\(API 키\) 없이, 무료 계정으로 핵심 기능이 됩니다\. 운영자가 직접 해 본 것에만 붙입니다\./);
  assert.match(top, /준비물이 있어요[\s\S]*검은 창은 필요 없지만 유료 요금제, 열쇠\(API 키\), 프로그램 설치 중 하나가 필요합니다\./);
  assert.equal(count(top, /<dt>/g), 2);
  // 지금 나오지 않은 딱지의 뜻은 적지 않습니다.
  const onlyPrep = tmpRoot();
  const sheet = path.join(onlyPrep, 'content', 'tools', 'acme--sheet-helper.json');
  const c = readJson(sheet);
  writeJson(sheet, { ...c, review: { ...c.review, easeConfirmed: false } });
  const prepTop = easyPages(load({ root: onlyPrep }))[0].html.match(/<dl class="kv level-list">[\s\S]*?<\/dl>/)[0];
  assert.ok(prepTop.includes('준비물이 있어요') && !prepTop.includes('바로 쓸 수 있어요'));
  assert.match(p.html, /쉬운 정도일 뿐, 안전 표시가 아닙니다\. <a href="\/guide\/ease-levels\/">딱지 뜻 보기<\/a>/);
  assert.match(p.html, /<p class="lead">검은 창\(글자로 명령을 넣는 프로그램\)을 쓰지 않아도 되는 것만 골랐습니다\. 돈을 내야 하는 것도 섞여 있으니 준비물을 먼저 보세요\.<\/p>/);

  const items = parse(p.html).querySelectorAll('main [data-item]');
  assert.deepEqual(items.map((el) => el.getAttribute('data-slug')), ['acme--sheet-helper', 'acme--post-writer']);
  assert.deepEqual(items.map((el) => el.getAttribute('data-ease')), ['ready', 'prep']);
  for (const slug of ['devcorp--core-lib', 'newbie--draft-tool', 'ghost--no-facts']) {
    assert.ok(!mainOf(p.html).includes(slug), `${slug} 는 쉬운 것이 아니므로 나오지 않습니다`);
  }
  // 전에 뜬 것 가운데 글이 없는 것(oldie--yesterday-only)은 싣지 않습니다.
  assert.ok(!mainOf(p.html).includes('oldie--yesterday-only'));
  assert.ok(!p.html.includes('전에 뜬 것 중에서'));
  // 스위치는 걸러 볼 거리가 있을 때만(하나는 돈 내지 않고 되고 하나는 아님)
  assert.match(p.html, /<p class="list-switch" hidden data-js-show><label class="switch"><input type="checkbox" data-free-switch> 돈 내지 않고 되는 것만<\/label><\/p>/);
  assert.match(p.html, /<section class="section" id="easy-today" data-list data-list-filters="free" aria-labelledby="easy-today-title">/);
});

test('쉬운 것만: 전에 뜬 것은 글이 있는 것만, 오늘 것 다음에 나옵니다', () => {
  const root = richRoot(12);
  const ctx = load({ root });
  const { today, tracked } = easyLists(ctx);
  assert.deepEqual(today.map((t) => t.slug), ['acme--sheet-helper', 'acme--post-writer']);
  assert.equal(tracked.length, 12);
  assert.ok(tracked.every((t) => t.isApproved && t.ease === 'prep' && !t.today));
  const html = easyPages(ctx)[0].html;
  assert.ok(html.indexOf('오늘 뜬 것 중에서') < html.indexOf('전에 뜬 것 중에서'));
  const section = html.match(/<section class="section" id="easy-tracked"[\s\S]*?<\/section>/)[0];
  assert.equal(count(section, /<article class="card tool-card/g), 12);
  assert.match(section, /^<section class="section" id="easy-tracked" data-list data-list-filters="free" data-limit="10"/);
  assert.match(section, /data-list-more hidden/);
  assert.ok(section.includes(EASE_NOTE));

  // 미리보기에서는 초안도 "검수 전 초안" 표시와 함께(쉬운 단계인 것만)
  const draftRoot = tmpRoot();
  const repoFile = path.join(draftRoot, 'data', 'repos', 'oldie--yesterday-only.json');
  writeJson(path.join(draftRoot, 'content', 'drafts', 'oldie--yesterday-only.json'), {
    ...readJson(path.join(draftRoot, 'content', 'drafts', 'newbie--draft-tool.json')),
    slug: 'oldie--yesterday-only',
    fullName: readJson(repoFile).fullName,
  });
  const preview = easyPages(load({ root: draftRoot, drafts: true }))[0].html;
  const trackedSection = preview.match(/<section class="section" id="easy-tracked"[\s\S]*?<\/section>/)[0];
  assert.match(trackedSection, /data-slug="oldie--yesterday-only"/);
  assert.match(trackedSection, /<span class="tag tag-draft">검수 전 초안<\/span>/);
  const normal = easyPages(load({ root: draftRoot }))[0].html;
  assert.ok(!normal.includes(DRAFT_MARK));
  assert.ok(!mainOf(normal).includes('oldie--yesterday-only'));
});

test('쉬운 것만: 0개면 빈 상태와 [오늘 전체 보기]가 나옵니다', () => {
  // 저장소 사실이 없으면 모두 "확인 중"이라 쉬운 것이 없습니다.
  const root = tmpRoot((rel) => rel === 'data/snapshots/2026-12-27.json');
  const p = easyPages(load({ root }))[0];
  assert.match(p.html, /<p class="empty">지금은 검은 창 없이 쓸 수 있는 것이 없습니다\./);
  assert.match(p.html, /<a class="btn btn-primary" href="\/#today-all">오늘 전체 보기<\/a>/);
  assert.equal(count(p.html, /data-item/g), 0);
  assert.ok(!p.html.includes('data-free-switch'));
  assert.ok(p.html.includes(EASE_NOTE), '위쪽 두 단계 풀이 아래');
  assert.ok(hasNoindex(p.html));

  const empty = makeTmp('tk-root-');
  tmps.push(empty);
  const none = easyPages(load({ root: empty }))[0];
  assert.match(none.html, /아직 첫 목록을 모으지 못했습니다\./);
  assert.match(none.html, /href="\/#today-all">오늘 전체 보기<\/a>/);
});

// ---------- 3. 날짜별 기록 ----------

test('날짜별 기록: 그날 스냅샷의 전체 목록과 이전·다음 날짜 링크가 있습니다', () => {
  const ctx = load();
  const list = dayPages(ctx);
  assert.deepEqual(list.map((p) => p.path), ['/day/2026-12-26/', '/day/2026-12-27/']);
  assert.deepEqual(list.map((p) => p.lastmod), ['2026-12-26', '2026-12-27']);

  const d26 = get(list, '/day/2026-12-26/').html;
  assert.match(d26, /<h1 class="page-title">2026년 12월 26일에 뜬 도구<\/h1>/);
  assert.match(d26, /12월 26일 \(토\) 오전 6:12에 모았습니다/);
  const rows26 = parse(d26).querySelectorAll('ol.list > li');
  assert.deepEqual(rows26.map((li) => li.getAttribute('data-slug')), ['oldie--yesterday-only', 'acme--sheet-helper']);
  // 순위와 숫자는 오늘 것이 아니라 그날 것
  assert.deepEqual(rows26.map((li) => li.querySelector('.tool-row__rank').text), ['1', '2']);
  assert.deepEqual(rows26.map((li) => li.querySelector('.tool-row__stat').text), ['이날 별 +300', '이날 별 +520']);
  assert.match(d26, /<span class="btn btn-line day-nav__none">이전 기록 없음<\/span>/);
  assert.match(d26, /<a class="btn btn-line" href="\/day\/2026-12-27\/" rel="next">다음 기록 · 12월 27일<\/a>/);
  assert.match(d26, /<a class="btn btn-primary" href="\/">오늘 목록 보기<\/a>/);
  assert.match(d26, /이날 뜬 전체 <span class="count">2<\/span>/);
  assert.ok(d26.includes(EASE_NOTE));

  const d27 = get(list, '/day/2026-12-27/').html;
  assert.equal(count(d27, /<li class="row tool-row/g), 5, '이름 형식이 틀린 항목은 빠집니다');
  assert.match(d27, /<a class="btn btn-line" href="\/day\/2026-12-26\/" rel="prev">이전 기록 · 12월 26일<\/a>/);
  assert.match(d27, /<a class="btn btn-line" href="\/">첫 화면으로<\/a>/);
  assert.match(d27, /가장 최근에 모은 목록입니다\./);
  // 숫자를 모르는 줄에는 숫자 자리를 만들지 않습니다.
  const ghost = parse(d27).querySelector('li[data-slug="ghost--no-facts"]');
  assert.equal(ghost.querySelector('.tool-row__stat'), null);
  assert.equal(ghost.querySelector('.tool-row__rank').text, '5');
});

test('날짜별 기록: 언제나 noindex 입니다(출시 뒤에도, 승인된 글이 아무리 많아도)', () => {
  const root = richRoot(12);
  // 승인된 도구를 그날 목록에도 넣어 승인된 글이 많이 실린 날을 만듭니다.
  const snapFile = path.join(root, 'data', 'snapshots', '2026-12-26.json');
  const snap = readJson(snapFile);
  for (let i = 1; i <= 12; i++) {
    snap.items.push({ rank: 2 + i, slug: `bulk--tool-${i}`, fullName: `bulk/tool-${i}`, description: '', language: '', starsTotal: 100, forks: 1, starsToday: 10 });
  }
  writeJson(snapFile, snap);
  for (const opt of [{}, { site: { launched: true } }, { site: { launched: true }, drafts: true }]) {
    const list = dayPages(load({ root, ...opt }));
    assert.equal(list.length, 2);
    for (const p of list) {
      assert.equal(p.indexable, false, p.path);
      assert.ok(hasNoindex(p.html), `${p.path} 는 noindex 여야 합니다`);
      assert.ok(!p.html.includes('ad-slot'));
    }
  }
  assert.equal(count(get(dayPages(load({ root, site: { launched: true } })), '/day/2026-12-26/').html, /<li class="row tool-row/g), 14);
});

test('날짜별 기록: 기록이 없으면 화면을 만들지 않고, 빈 날도 죽지 않습니다', () => {
  const empty = makeTmp('tk-root-');
  tmps.push(empty);
  assert.deepEqual(dayPages(load({ root: empty })), []);

  const root = tmpRoot((rel) => rel.startsWith('data/snapshots/'));
  writeJson(path.join(root, 'data', 'snapshots', '2025-12-31.json'), { date: '2025-12-31', collectedAt: '', source: '', items: [] });
  const list = dayPages(load({ root }));
  assert.deepEqual(list.map((p) => p.path), ['/day/2025-12-31/', '/day/2026-12-26/', '/day/2026-12-27/']);
  const old = get(list, '/day/2025-12-31/').html;
  assert.match(old, /<h1 class="page-title">2025년 12월 31일에 뜬 도구<\/h1>/);
  assert.match(old, /이 날의 기록에는 보여 드릴 저장소가 없습니다\./);
  assert.ok(!old.includes('에 모았습니다'), '모은 시각을 모르면 적지 않습니다');
  assert.match(get(list, '/day/2026-12-26/').html, /href="\/day\/2025-12-31\/" rel="prev">이전 기록 · 12월 31일<\/a>/);
});

// ---------- 4. 직무별 ----------

test('직무별: 전체(all)는 만들지 않고, 그 직무에 맞는 승인된 글만 카드로 나옵니다', () => {
  const ctx = load();
  const list = jobPages(ctx);
  assert.deepEqual(
    list.map((p) => p.path),
    ['office', 'hr', 'data', 'marketing', 'sales', 'planning', 'design', 'edu', 'solo', 'study'].map((id) => `/job/${id}/`),
  );
  assert.ok(!list.some((p) => p.path === '/job/all/'));

  const marketing = get(list, '/job/marketing/').html;
  assert.match(marketing, /<h1 class="page-title">마케팅·홍보 일에 쓸 만한 것<\/h1>/);
  const cards = parse(marketing).querySelectorAll('main article.tool-card');
  assert.deepEqual(cards.map((el) => el.getAttribute('data-slug')), ['acme--post-writer']);
  assert.match(marketing, /<p class="example__job">마케팅·홍보<\/p>/, '그 직무의 예시를 먼저 보여 줍니다');
  // 지금 도구가 있는 일감만 딱지로 앞에 두고, 나머지는 "아직 없음" 한 줄로 적습니다.
  const post = ctx.tools.get('acme--post-writer');
  const tasks = ctx.config.tasks.filter((t) => t.jobs.includes('marketing'));
  const filled = tasks.filter((t) => post.taskIds.includes(t.id)).map((t) => t.label);
  const waiting = tasks.filter((t) => !post.taskIds.includes(t.id)).map((t) => t.label);
  assert.ok(filled.includes('SNS·블로그 글쓰기') && waiting.length > 0);
  const head = parse(marketing).querySelector('.page-head');
  assert.equal(head.querySelector('.tags__label').text, '이런 일에 쓰는 도구를 모읍니다');
  assert.deepEqual(head.querySelectorAll('.tag').map((el) => el.text), filled);
  assert.equal(head.querySelector('.note').text, `아직 없음: ${waiting.join(', ')}`);
  assert.match(marketing, /<a class="chip" href="\/job\/marketing\/" aria-current="page">마케팅·홍보<\/a>/);
  assert.ok(marketing.includes(EASE_NOTE));

  const office = get(list, '/job/office/').html;
  assert.deepEqual(parse(office).querySelectorAll('main article.tool-card').map((el) => el.getAttribute('data-slug')), ['acme--sheet-helper']);

  // 맞는 것이 없는 직무: 빈 상태와 [오늘 전체 보기]
  const hr = get(list, '/job/hr/').html;
  assert.equal(count(hr, /<article/g), 0);
  assert.match(hr, /아직 이 일에 맞는 도구가 없습니다\. 맞는 것이 올라오면 여기에 모입니다\./);
  assert.match(hr, /<p class="note">이런 일에 쓰는 도구를 모읍니다: 회의록 정리, /);
  assert.ok(!hr.includes('아직 없음'), '하나도 없으면 빈 상태 문구로 충분합니다');
  assert.match(hr, /href="\/#today-all">오늘 전체 보기<\/a>/);

  // 보통 빌드에는 초안이 한 글자도 없습니다.
  for (const p of list) {
    assert.ok(!p.html.includes(DRAFT_MARK), p.path);
    assert.ok(!p.html.includes('검수 전 초안'), p.path);
  }
});

test('직무별: 미리보기에서는 초안도 "검수 전 초안" 표시와 함께 나옵니다', () => {
  const list = jobPages(load({ drafts: true }));
  const study = get(list, '/job/study/').html;
  const cards = parse(study).querySelectorAll('main article.tool-card');
  assert.deepEqual(cards.map((el) => el.getAttribute('data-slug')), ['newbie--draft-tool']);
  assert.match(study, /<article class="card tool-card is-draft"/);
  assert.match(study, /<span class="tag tag-draft">검수 전 초안<\/span>/);
  assert.ok(study.includes(DRAFT_MARK));
  // 초안은 승인된 항목으로 세지 않습니다.
  assert.match(study, /맞는 도구를 모으는 중입니다\. 운영자가 읽고 승인한 설명만 싣고, 지금까지 0개입니다\./);
  for (const p of list) assert.ok(hasNoindex(p.html), p.path);
});

test('직무별: 승인된 항목이 5개 미만이면 noindex 이고 "모으는 중" 안내가 붙습니다', () => {
  // 가짜 자료: 직무마다 승인된 글이 많아야 1개
  for (const p of jobPages(load({ site: { launched: true } }))) {
    assert.equal(p.indexable, false, p.path);
    assert.ok(hasNoindex(p.html), p.path);
    assert.match(p.html, /<p class="lead">맞는 도구를 모으는 중입니다\./, p.path);
    assert.equal(count(mainOf(p.html), /운영자가 읽고 승인한 설명/g), 1, `${p.path}: 같은 안내를 되풀이하지 않습니다`);
  }
  // 4개(1 + 3): 아직 noindex
  const four = get(jobPages(load({ root: richRoot(3), site: { launched: true } })), '/job/marketing/');
  assert.equal(four.indexable, false);
  assert.ok(hasNoindex(four.html));
  assert.match(four.html, /지금까지 4개입니다\./);

  // 5개(1 + 4)여도 운영자가 쓴 소개글이 없으면 검색에 열지 않습니다. 빈칸뿐인 소개글도 없는 것으로 봅니다.
  const root = richRoot(4);
  for (const intro of [undefined, '', '  \n ', 5]) {
    const bare = get(jobPages(load({ root, config: withIntro(intro, { launched: true }) })), '/job/marketing/');
    assert.equal(bare.indexable, false, String(intro));
    assert.ok(hasNoindex(bare.html));
    assert.ok(!bare.html.includes('모으는 중') && !bare.html.includes('job-intro'));
  }

  // 5개이고 소개글이 있으면: 출시 뒤에는 검색에 열리고 안내가 사라집니다.
  const launched = jobPages(load({ root, config: withIntro('홍보 글을 <b>자주</b> 쓰는 분을 위한 모음입니다.', { launched: true }) }));
  const five = get(launched, '/job/marketing/');
  assert.match(five.html, /<p class="lead job-intro">홍보 글을 &lt;b&gt;자주&lt;\/b&gt; 쓰는 분을 위한 모음입니다\.<\/p>/);
  assert.equal(five.indexable, true);
  assert.ok(!hasNoindex(five.html));
  assert.ok(!five.html.includes('모으는 중'));
  assert.equal(count(five.html, /<article class="card tool-card/g), 5);
  assert.equal(five.lastmod, '2026-12-26');
  // 같은 자료에서도 5개가 안 되는 직무는 그대로 noindex
  const office = get(launched, '/job/office/');
  assert.equal(office.indexable, false);
  assert.ok(hasNoindex(office.html));
  assert.match(office.html, /모으는 중/);
  // 출시한 뒤에는 5개 이상인 직무만 이웃 링크로 내보냅니다(지금 보는 직무는 남깁니다).
  const chips = (text) => parse(text).querySelectorAll('.chips a').map((a) => a.getAttribute('href'));
  assert.deepEqual(chips(five.html), ['/job/marketing/', '/job/design/', '/job/solo/']);
  assert.deepEqual(chips(office.html), ['/job/office/', '/job/marketing/', '/job/design/', '/job/solo/']);

  // 출시 전: 5개 이상이어도 noindex
  const before = get(jobPages(load({ root, config: withIntro('소개') })), '/job/marketing/');
  assert.equal(before.indexable, false);
  assert.ok(hasNoindex(before.html));
  assert.ok(!before.html.includes('모으는 중'));
  // 미리보기: 출시 뒤여도 noindex
  assert.ok(hasNoindex(get(jobPages(load({ root, config: withIntro('소개', { launched: true }), drafts: true })), '/job/marketing/').html));
});

test('직무별: 주소로 쓸 수 없는 직무 id 는 건너뜁니다', () => {
  const config = testConfig();
  config.jobs = [...config.jobs, { id: '../evil', label: '나쁜 주소' }, { id: 'Has Space', label: '빈칸' }, { id: 'ok-job', label: '' }];
  const list = jobPages(load({ config }));
  assert.equal(list.length, 10);
  assert.ok(list.every((p) => /^\/job\/[a-z0-9-]+\/$/.test(p.path)));
  assert.equal(isSafeId('a-1'), true);
  assert.equal(isSafeId('A'), false);
  assert.equal(isSafeId(''), false);
  assert.equal(isSafeId(null), false);
});

// ---------- 5. 모음 ----------

test('모음: 조건에 맞는 도구를 보여 주고, 글이 있는 것은 카드로 없는 것은 한 줄로 나옵니다', () => {
  const ctx = load();
  const list = collectionPages(ctx);
  assert.deepEqual(list.map((p) => p.path), ['/collection/no-terminal/', '/collection/free-account/', '/collection/meeting-docs/', '/collection/excel/']);

  const noTerminal = get(list, '/collection/no-terminal/').html;
  assert.match(noTerminal, /<h1 class="page-title">검은 창 없이 쓰는 것<\/h1>/);
  const doc = parse(noTerminal);
  assert.deepEqual(doc.querySelectorAll('main article.tool-card').map((el) => el.getAttribute('data-slug')), ['acme--sheet-helper', 'acme--post-writer']);
  assert.deepEqual(doc.querySelectorAll('main .list-group li.tool-row').map((el) => el.getAttribute('data-slug')), ['oldie--yesterday-only']);
  assert.match(noTerminal, /여기에 모인 것 <span class="count" data-list-count>3<\/span>/);
  assert.match(noTerminal, /설명을 준비하고 있는 것 · 사실만 보여 드립니다/);
  assert.match(noTerminal, /<span class="tool-row__stat">개발자 관심\(별\) 4\.1천<\/span>/);
  assert.match(noTerminal, /모은 기준: 쉬운 정도가 &#39;바로 쓸 수 있어요&#39; 또는 &#39;준비물이 있어요&#39;인 것\./);
  assert.match(noTerminal, /data-free-switch/);
  assert.ok(noTerminal.includes(EASE_NOTE));
  // 다른 모음 링크: 항목이 있는 것만
  assert.deepEqual(doc.querySelectorAll('.tiles a').map((a) => a.getAttribute('href')), ['/collection/free-account/', '/collection/excel/']);

  // 모두 돈 내지 않고 되는 모음에는 스위치를 두지 않습니다.
  const free = get(list, '/collection/free-account/').html;
  assert.deepEqual(parse(free).querySelectorAll('main [data-item]').map((el) => el.getAttribute('data-slug')), ['acme--sheet-helper']);
  assert.ok(!free.includes('data-free-switch'));
  assert.ok(!free.includes('data-list-filters'));

  const excel = get(list, '/collection/excel/').html;
  assert.match(excel, /모은 기준: 이런 일에 쓰는 것\(엑셀·표 정리, 데이터 분석·그래프\)\./);
  assert.deepEqual(parse(excel).querySelectorAll('main [data-item]').map((el) => el.getAttribute('data-slug')), ['acme--sheet-helper']);

  // 항목이 없는 모음: 빈 상태와 [오늘 전체 보기]
  const meeting = get(list, '/collection/meeting-docs/').html;
  assert.match(meeting, /아직 이 모음에 맞는 도구가 없습니다\./);
  assert.match(meeting, /href="\/#today-all">오늘 전체 보기<\/a>/);
  assert.equal(count(meeting, /data-item/g), 0);
});

test('모음: 소개글이 없으면 그 자리를 비우고, 승인 5개 이상과 소개글이 모두 있을 때만 검색에 엽니다', () => {
  const root = richRoot(4); // 검은 창 없이 쓰는 것: 승인된 글 2 + 4 = 6개
  const withIntro = (text, id = 'no-terminal') => {
    const config = testConfig({ launched: true });
    config.collections.collections.find((c) => c.id === id).intro = text;
    return config;
  };

  // 소개글 없음: 자리도 없고, 승인된 글이 충분해도 noindex
  const plain = get(collectionPages(load({ root, site: { launched: true } })), '/collection/no-terminal/');
  assert.ok(!plain.html.includes('collection-intro'), '소개글 자리를 비워 둡니다');
  assert.equal(parse(plain.html).querySelectorAll('.page-head .lead').length, 0);
  assert.equal(plain.indexable, false);
  assert.ok(hasNoindex(plain.html));
  // 빈칸뿐인 소개글도 없는 것으로 칩니다.
  const blank = get(collectionPages(load({ root, config: withIntro('  \n ') })), '/collection/no-terminal/');
  assert.equal(blank.indexable, false);
  assert.ok(!blank.html.includes('collection-intro'));

  // 소개글 있음 + 승인 6개 + 출시: 열림. 소개글은 글자 그대로 나옵니다.
  const intro = '검은 창을 열지 않아도 되는 것만 모았습니다.\n\n<b>굵게</b> 쓴 글자도 글자로만 나옵니다.';
  const open = get(collectionPages(load({ root, config: withIntro(intro) })), '/collection/no-terminal/');
  assert.equal(open.indexable, true);
  assert.ok(!hasNoindex(open.html));
  assert.match(open.html, /<p class="lead collection-intro">검은 창을 열지 않아도 되는 것만 모았습니다\.<\/p><p class="lead collection-intro">&lt;b&gt;굵게&lt;\/b&gt; 쓴 글자도 글자로만 나옵니다\.<\/p>/);
  assert.ok(!open.html.includes('<b>굵게</b>'));
  assert.equal(open.lastmod, '2026-12-27');

  // 소개글이 있어도 승인된 글이 모자라면 noindex(돈 내지 않고 되는 것: 1개)
  const few = get(collectionPages(load({ root, config: withIntro('소개글입니다.', 'free-account') })), '/collection/free-account/');
  assert.equal(few.indexable, false);
  assert.ok(hasNoindex(few.html));
  assert.match(few.html, /<p class="lead collection-intro">소개글입니다\.<\/p>/);

  // minApproved 를 올리면 그 기준을 따릅니다.
  const strict = withIntro(intro);
  strict.collections.minApproved = 7;
  assert.equal(get(collectionPages(load({ root, config: strict })), '/collection/no-terminal/').indexable, false);

  // 출시 전과 미리보기는 noindex
  const pre = withIntro(intro);
  pre.site.launched = false;
  const before = get(collectionPages(load({ root, config: pre })), '/collection/no-terminal/');
  assert.equal(before.indexable, false);
  assert.ok(hasNoindex(before.html));
  assert.ok(hasNoindex(get(collectionPages(load({ root, config: withIntro(intro), drafts: true })), '/collection/no-terminal/').html));
});

test('모음: 주소로 쓸 수 없는 id, 겹친 id, 조건이 없는 모음을 견딥니다', () => {
  const config = testConfig();
  config.collections.collections = [
    ...config.collections.collections,
    { id: '../x', label: '나쁜 주소', match: { ease: ['ready'] }, intro: '' },
    { id: 'no-terminal', label: '겹친 id', match: { ease: ['dev'] }, intro: '' },
    { id: 'no-match', label: '조건 없음', intro: '' },
    null,
  ];
  const list = collectionPages(load({ config }));
  assert.deepEqual(list.map((p) => p.path), ['/collection/no-terminal/', '/collection/free-account/', '/collection/meeting-docs/', '/collection/excel/', '/collection/no-match/']);
  const noMatch = get(list, '/collection/no-match/').html;
  assert.match(noMatch, /아직 이 모음에 맞는 도구가 없습니다\./);
  assert.ok(!noMatch.includes('모은 기준'));
  assert.ok(!list.some((p) => p.html.includes('겹친 id')));
});

// ---------- 6. 같이 쓰는 부품 ----------

test('목록 구역: 걸러 볼 거리가 없으면 app.js 용 속성을 붙이지 않습니다', () => {
  const ctx = load();
  const tools = [ctx.tools.get('acme--sheet-helper'), ctx.tools.get('acme--post-writer'), ctx.tools.get('oldie--yesterday-only')];
  assert.equal(hasFreeChoice(tools), true);
  assert.equal(hasFreeChoice([tools[0]]), false);
  assert.equal(hasFreeChoice([tools[1], tools[2]]), false);
  assert.equal(hasFreeChoice([]), false);

  const plain = String(toolSection(tools, { ctx, id: 'x-list', title: '제목' }));
  assert.match(plain, /^<section class="section" id="x-list" aria-labelledby="x-list-title">/);
  assert.ok(!plain.includes('data-list-empty') && !plain.includes('data-list-more') && !plain.includes('data-limit'));

  const filtered = String(toolSection(tools, { ctx, id: 'x-list', title: '제목', free: true, limit: 2 }));
  assert.match(filtered, /^<section class="section" id="x-list" data-list data-list-filters="free" data-limit="2" aria-labelledby="x-list-title">/);
  assert.match(filtered, /<p class="empty" data-list-empty hidden>돈 내지 않고 되는 것이 여기에는 없습니다\./);
  assert.match(filtered, /data-list-more hidden/);
  // 글이 있는 것이 먼저(카드), 없는 것이 뒤(한 줄)
  assert.ok(filtered.indexOf('<article') < filtered.indexOf('<ul class="list">'));

  assert.equal(longDate('2026-01-05'), '2026년 1월 5일');
  assert.equal(longDate('어제'), '');
  assert.equal(longDate(null), '');
});

// ---------- 7. 모든 목록 화면에 대한 확인 ----------

test('바깥에서 온 글은 어느 목록 화면에서도 글자로만 나옵니다', () => {
  // 순위 파일의 설명, 모음 소개글에도 태그를 넣어 봅니다.
  const root = rootWithRankings((r) => {
    r.periods.week.note = '<b>굵게</b> 12월 26일부터 <script>alert("xss-note")</script>';
    r.periods.today.note = '<i>기울임</i> 참고';
  });
  const config = testConfig();
  config.collections.collections[0].intro = '소개 <script>alert("xss-intro")</script>';
  for (const drafts of [false, true]) {
    const ctx = load({ root, config, drafts });
    const list = allPages(ctx);
    assert.ok(list.length >= 24);
    for (const p of list) {
      assert.ok(!p.html.includes('<script>alert'), `${p.path}: 바깥 글의 <script> 가 태그로 들어갔습니다`);
      assert.ok(!/<img/i.test(p.html), `${p.path}: 바깥 글의 <img> 가 태그로 들어갔습니다`);
      assert.ok(!/<(b|i)>(굵게|기울임)/.test(p.html), `${p.path}: 바깥 글의 태그가 살아 있습니다`);
      for (const m of p.html.matchAll(/<script\b([^>]*)>/g)) assert.match(m[1], /\ssrc="\/assets\/[^"]+"/, `${p.path}: 스크립트는 우리 파일만`);
      assert.ok(!/\s(?:src|srcset)="(?:https?:)?\/\//.test(p.html), `${p.path}: 바깥 그림·스크립트를 부르면 안 됩니다`);
    }
    const page = (p) => get(list, p).html;
    // 저장소 원문 설명(스냅샷·저장소 사실)
    assert.match(page('/day/2026-12-27/'), /A low-level parsing library\. &lt;script&gt;alert\(&quot;xss-core&quot;\)&lt;\/script&gt;/);
    assert.match(page('/day/2026-12-27/'), /&quot;&gt;&lt;img src=x onerror=alert\(&quot;xss-ghost&quot;\)&gt;/);
    // 승인된 글의 한국어 이름
    const koName = /홍보 글 초안 도우미 &lt;img src=x onerror=alert\(&quot;xss-koname&quot;\)&gt;/;
    for (const p of ['/rank/', '/rank/today/', '/rank/week/', '/easy/', '/day/2026-12-27/', '/job/marketing/', '/collection/no-terminal/']) assert.match(page(p), koName, p);
    // 순위 파일의 설명과 모음 소개글
    assert.match(page('/rank/week/'), /<p class="notice rank-note">&lt;b&gt;굵게&lt;\/b&gt; 12월 26일부터 &lt;script&gt;alert\(&quot;xss-note&quot;\)&lt;\/script&gt;<\/p>/);
    assert.match(page('/rank/today/'), /<p class="note rank-note">&lt;i&gt;기울임&lt;\/i&gt; 참고<\/p>/);
    assert.match(page('/collection/no-terminal/'), /<p class="lead collection-intro">소개 &lt;script&gt;alert\(&quot;xss-intro&quot;\)&lt;\/script&gt;<\/p>/);
  }
});

test('모든 목록 화면: 뼈대가 맞습니다(제목 하나, id 겹침 없음, 링크·단추 모양, 광고 자리 없음)', () => {
  const empty = makeTmp('tk-root-');
  tmps.push(empty);
  const cases = [
    {},
    { drafts: true },
    { site: { launched: true, ads: { enabled: true, publisherId: 'pub-1234567890123456' } } },
    { root: richRoot(12), site: { launched: true, ads: { enabled: true, publisherId: 'pub-1234567890123456' } } },
    { root: tmpRoot((rel) => rel === 'data/snapshots/2026-12-27.json') },
    { root: empty },
  ];
  const tags = ['section', 'article', 'div', 'ul', 'ol', 'li', 'p', 'a', 'span', 'details', 'nav', 'h2', 'h3', 'button', 'label', 'dl', 'dt', 'dd'];
  for (const opt of cases) {
    const list = allPages(load(opt));
    const paths = list.map((p) => p.path);
    assert.equal(new Set(paths).size, paths.length, '한 주소는 한 번만 만듭니다');
    for (const p of list) {
      const where = `${p.path}${opt.drafts ? ' (미리보기)' : ''}`;
      assert.match(p.path, /^\/(?:[A-Za-z0-9._-]+\/)+$/, where);
      assert.equal(typeof p.indexable, 'boolean', where);
      assert.match(p.lastmod, /^\d{4}-\d{2}-\d{2}$/, where);
      // 검색에 열지 않는 화면에는 반드시 noindex 가 있습니다(없으면 빌드가 멈춥니다).
      if (!p.indexable) assert.ok(hasNoindex(p.html), `${where}: noindex 가 있어야 합니다`);
      const doc = parse(p.html);
      assert.equal(doc.querySelector('html').getAttribute('lang'), 'ko', where);
      assert.equal(doc.querySelectorAll('h1').length, 1, `${where}: 큰 제목은 하나`);
      const ids = doc.querySelectorAll('[id]').map((el) => el.getAttribute('id'));
      assert.equal(new Set(ids).size, ids.length, `${where}: 같은 id 가 두 번 나오면 안 됩니다`);
      for (const el of doc.querySelectorAll('[aria-labelledby]')) {
        assert.ok(ids.includes(el.getAttribute('aria-labelledby')), `${where}: 이름표 ${el.getAttribute('aria-labelledby')} 가 없습니다`);
      }
      for (const a of doc.querySelectorAll('a')) {
        const href = a.getAttribute('href');
        assert.ok(href, `${where}: 링크에는 주소가 있어야 합니다`);
        if (href.startsWith('#')) assert.ok(ids.includes(href.slice(1)), `${where}: ${href} 가 가리키는 곳이 없습니다`);
        else assert.match(href, /^\/(?!\/)/, `${where}: 사이트 안 주소여야 합니다: ${href}`);
      }
      for (const b of doc.querySelectorAll('button').filter((el) => !el.closest('.site-search'))) assert.equal(b.getAttribute('type'), 'button', where);
      assert.equal(doc.querySelectorAll('img, iframe, object, embed, form:not(.site-search)').length, 0, where);
      for (const tag of tags) {
        const open = count(p.html, new RegExp(`<${tag}[\\s>]`, 'g'));
        const close = count(p.html, new RegExp(`</${tag}>`, 'g'));
        assert.equal(open, close, `${where}: <${tag}> 여닫는 수가 다릅니다`);
      }
      // 목록 화면에는 광고 자리를 만들지 않습니다(광고가 켜져 있어도).
      assert.ok(!p.html.includes('ad-slot') && !p.html.includes('adsbygoogle'), `${where}: 광고 자리가 있습니다`);
      assert.match(p.html, /<link rel="stylesheet" href="\/assets\/lists\.css">/, where);
      // 딱지가 나오는 화면에는 "쉬운 정도일 뿐…"이 본문에 있습니다. 바닥글에서는 되풀이하지 않습니다.
      if (mainOf(p.html).includes('class="badge-ease ')) assert.ok(mainOf(p.html).includes(EASE_NOTE), where);
      assert.ok(!p.html.replace(mainOf(p.html), '').includes(EASE_NOTE), `${where}: 바닥글`);
      // 화면 글에 쓰지 않기로 한 말(정해 둔 고지 두 문장은 빼고 봅니다)
      const text = mainOf(p.html)
        .replace(/<[^>]+>/g, ' ')
        .replaceAll('안전 표시가 아닙니다', '')
        .replaceAll('좋다거나 안전하다는 뜻이 아닙니다', '');
      for (const word of ['안전', '검증', '최고', '보장', '추천']) assert.ok(!text.includes(word), `${where}: 화면 글에 "${word}" 가 있습니다`);
      // 낱말 규칙: 영어 낱말을 그대로 쓰지 않습니다.
      for (const word of ['터미널에', '리포지토리', '레포지토리', '리드미']) assert.ok(!text.includes(word), `${where}: 화면 글에 "${word}" 가 있습니다`);
    }
  }
});

test('보통 빌드에는 초안이 한 글자도 없고, 미리보기에는 표시와 함께 나옵니다', () => {
  for (const p of allPages(load({ site: { launched: true } }))) {
    assert.ok(!p.html.includes(DRAFT_MARK), `${p.path} 에 초안 글이 있습니다`);
    assert.ok(!p.html.includes('검수 전 초안'), `${p.path} 에 초안 표시가 있습니다`);
    assert.ok(!p.html.includes('미리보기:'), `${p.path} 에 미리보기 띠가 있습니다`);
  }
  const preview = allPages(load({ drafts: true, site: { launched: true } }));
  for (const p of preview) {
    assert.ok(hasNoindex(p.html), `${p.path} 는 noindex 여야 합니다`);
    assert.ok(p.html.includes('미리보기:'), `${p.path} 에 미리보기 띠가 있어야 합니다`);
  }
  // 초안의 한국어 이름은 순위 줄에서도 표시와 함께 나옵니다.
  const root = rootWithRankings((r) => {
    r.periods.today.items.push({ rank: 4, slug: 'newbie--draft-tool', gain: 400, prevRank: null, move: 'new', moveBy: 0, streakDays: 1 });
  });
  const today = get(rankPages(load({ root, drafts: true })), '/rank/today/').html;
  assert.match(today, /<li class="row tool-row is-draft rank-item"[^>]*data-slug="newbie--draft-tool"/);
  assert.match(today, /긴 문서 요약기 초안표식ZZZ<\/span><\/span> <span class="tool-row__orig">newbie\/draft-tool<\/span>[\s\S]{0,400}?<span class="tag tag-draft">초안<\/span>/);
  // 같은 자료의 보통 빌드에서는 원래 이름만 나옵니다.
  const normal = get(rankPages(load({ root })), '/rank/today/').html;
  assert.ok(!normal.includes(DRAFT_MARK));
  assert.match(normal, /<span class="tool-row__name">newbie\/draft-tool<\/span><\/span>/);
});

test('꾸밈 파일 lists.css: base.css 의 색 변수만 쓰고, 바깥 것을 부르지 않습니다', () => {
  const css = fs.readFileSync(path.join(HERE, '..', 'assets', 'lists.css'), 'utf8');
  const body = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/#[0-9A-Fa-f]{3,8}\b/.test(body), '색을 직접 적지 않습니다');
  assert.ok(!/\b(rgb|rgba|hsl|hsla)\(/.test(body));
  assert.ok(!/\b(green|red|lime|crimson|tomato|orange|yellow)\b/i.test(body));
  assert.ok(!/@import|url\(/.test(body), '바깥 글꼴·그림을 부르지 않습니다');
  assert.ok(!/prefers-color-scheme/.test(body), '다크 모드는 만들지 않습니다');
  const base = fs.readFileSync(path.join(HERE, '..', 'assets', 'base.css'), 'utf8');
  for (const m of body.matchAll(/var\((--[a-z-]+)\)/g)) assert.ok(base.includes(`${m[1]}:`), `base.css 에 없는 변수: ${m[1]}`);
  // 이 화면들이 쓰는 클래스가 정의되어 있습니다.
  assert.ok(base.includes('.tool-row__move'));
  for (const cls of ['.day-nav__none', '.level-list', '.list-switch', '.list-actions', '.list-group']) assert.ok(body.includes(cls), cls);
});

// ---------- 8. app.js 와 맞물리는지 ----------
// 브라우저 없이, 만든 화면을 node-html-parser 로 읽어 app.js 를 그 위에서 돌려 봅니다(build/app.test.mjs 와 같은 방식).
// 실제 브라우저에서의 확인은 따로 해야 합니다.

const APP_JS = fs.readFileSync(path.join(HERE, '..', 'assets', 'app.js'), 'utf8');
const MEMORY_KEY = 'trending-ko:v1';

HTMLElement.prototype.addEventListener = function (type, fn) {
  this.__listeners ??= {};
  (this.__listeners[type] ??= []).push(fn);
};

function fire(el, type) {
  assert.ok(el, `${type} 을 보낼 요소가 있어야 합니다`);
  for (const fn of el.__listeners?.[type] || []) fn({ target: el, preventDefault() {} });
}

/** 화면을 읽고 app.js 를 돌립니다. stored 는 이 기기에 기억해 둔 값(직무·무료 스위치·본 것). */
function boot(htmlText, stored = null) {
  const root = parse(htmlText);
  const store = new Map();
  if (stored) store.set(MEMORY_KEY, JSON.stringify(stored));
  const window = {
    location: { href: 'http://localhost:4321/' },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => void store.set(k, String(v)) },
  };
  const document = {
    readyState: 'complete',
    querySelectorAll: (sel) => root.querySelectorAll(sel),
    querySelector: (sel) => root.querySelector(sel),
    addEventListener: () => {},
  };
  vm.runInNewContext(APP_JS, { document, window, navigator: {}, setTimeout: () => 0, console });
  const one = (sel) => root.querySelector(sel);
  const all = (sel) => root.querySelectorAll(sel);
  const shown = (sel) => all(sel).filter((el) => !el.hasAttribute('hidden'));
  const slugs = (sel) => shown(sel).map((el) => el.getAttribute('data-slug'));
  const saved = () => (store.has(MEMORY_KEY) ? JSON.parse(store.get(MEMORY_KEY)) : null);
  return { one, all, shown, slugs, saved };
}

test('app.js: 순위는 처음에 10줄만 펼쳐 두고, "더 보기"를 누르면 모두 보입니다', () => {
  const html = get(rankPages(load({ root: richRoot(12) })), '/rank/week/').html;
  // 스크립트가 돌기 전(또는 꺼져 있을 때)에는 모두 보입니다.
  assert.equal(parse(html).querySelectorAll('#rank-list [data-item]').filter((el) => el.hasAttribute('hidden')).length, 0);
  const p = boot(html);
  assert.equal(p.shown('#rank-list [data-item]').length, 10);
  const more = p.one('#rank-list [data-list-more]');
  assert.ok(!more.hasAttribute('hidden'));
  assert.equal(p.one('#rank-list [data-list-more-count]').textContent, '5');
  fire(more, 'click');
  assert.equal(p.shown('#rank-list [data-item]').length, 15);
  assert.ok(more.hasAttribute('hidden'));

  // 10줄 이하인 순위에는 접는 장치가 없고, 모두 보입니다.
  const short = boot(get(rankPages(load()), '/rank/week/').html);
  assert.equal(short.shown('#rank-list [data-item]').length, 3);
  assert.equal(short.one('[data-list-more]'), null);
});

test('app.js: 쉬운 것만의 "돈 내지 않고 되는 것만" 스위치가 두 목록을 함께 거릅니다', () => {
  const html = easyPages(load({ root: richRoot(3) }))[0].html;
  const p = boot(html);
  assert.ok(!p.one('.list-switch').hasAttribute('hidden'), '스크립트가 있으면 스위치가 보입니다');
  assert.deepEqual(p.slugs('#easy-today [data-item]'), ['acme--sheet-helper', 'acme--post-writer']);
  assert.equal(p.slugs('#easy-tracked [data-item]').length, 3);
  assert.ok(p.one('#easy-today [data-list-empty]').hasAttribute('hidden'));

  const sw = p.one('[data-free-switch]');
  sw.checked = true;
  fire(sw, 'change');
  assert.deepEqual(p.slugs('#easy-today [data-item]'), ['acme--sheet-helper']);
  assert.equal(p.one('#easy-today [data-list-count]').textContent, '1');
  assert.ok(p.one('#easy-today [data-list-empty]').hasAttribute('hidden'));
  // 전에 뜬 것은 모두 "준비물이 있어요"라서 0개: 빈 상태 문구가 나옵니다.
  assert.deepEqual(p.slugs('#easy-tracked [data-item]'), []);
  assert.equal(p.one('#easy-tracked [data-list-count]').textContent, '0');
  assert.ok(!p.one('#easy-tracked [data-list-empty]').hasAttribute('hidden'));
  assert.equal(p.saved().free, true, '첫 화면의 스위치와 같은 곳에 기억합니다');

  sw.checked = false;
  fire(sw, 'change');
  assert.equal(p.slugs('#easy-today [data-item]').length, 2);
  assert.equal(p.slugs('#easy-tracked [data-item]').length, 3);
  assert.ok(p.one('#easy-tracked [data-list-empty]').hasAttribute('hidden'));

  // 첫 화면에서 켜 둔 스위치를 기억하고 들어오면 처음부터 걸러져 있습니다.
  const again = boot(html, { free: true });
  assert.equal(again.one('[data-free-switch]').checked, true);
  assert.deepEqual(again.slugs('main [data-item]'), ['acme--sheet-helper']);
});

test('app.js: 모음의 스위치는 카드와 한 줄짜리를 함께 거르고, 10개가 넘으면 접어 둡니다', () => {
  const p = boot(get(collectionPages(load()), '/collection/no-terminal/').html);
  assert.deepEqual(p.slugs('#collection-list [data-item]'), ['acme--sheet-helper', 'acme--post-writer', 'oldie--yesterday-only']);
  const sw = p.one('[data-free-switch]');
  sw.checked = true;
  fire(sw, 'change');
  assert.deepEqual(p.slugs('#collection-list [data-item]'), ['acme--sheet-helper']);
  assert.equal(p.shown('#collection-list .list-group [data-item]').length, 0);
  assert.equal(p.one('#collection-list [data-list-count]').textContent, '1');

  const big = boot(get(collectionPages(load({ root: richRoot(12) })), '/collection/no-terminal/').html);
  assert.equal(big.all('#collection-list [data-item]').length, 15);
  assert.equal(big.shown('#collection-list [data-item]').length, 10);
  assert.equal(big.one('#collection-list [data-list-more-count]').textContent, '5');
  fire(big.one('#collection-list [data-list-more]'), 'click');
  assert.equal(big.shown('#collection-list [data-item]').length, 15);
});

test('app.js: 스위치가 없는 목록 화면은 기억해 둔 조건으로 걸러지지 않고, "본 것" 기억도 건드리지 않습니다', () => {
  const stored = { jobs: ['hr'], free: true, last: { date: '2026-12-26', slugs: ['a--b'] }, prev: null };
  const ctx = load();
  const pagesToCheck = [
    get(jobPages(ctx), '/job/marketing/'),
    get(collectionPages(ctx), '/collection/free-account/'),
    get(dayPages(ctx), '/day/2026-12-27/'),
    get(rankPages(ctx), '/rank/week/'),
  ];
  for (const page of pagesToCheck) {
    const total = parse(page.html).querySelectorAll('main [data-item]').length;
    assert.ok(total > 0, page.path);
    const p = boot(page.html, stored);
    assert.equal(p.shown('main [data-item]').length, total, `${page.path}: 감춰진 것이 없어야 합니다`);
    assert.equal(p.all('.is-seen, .is-new').length, 0, page.path);
    assert.deepEqual(p.saved(), stored, `${page.path}: 기억을 바꾸지 않습니다`);
  }
  // 스위치가 있는 화면도 "본 것" 기억(첫 화면의 새로 올라온 것 계산)은 건드리지 않습니다.
  for (const page of [easyPages(ctx)[0], get(collectionPages(ctx), '/collection/no-terminal/')]) {
    const p = boot(page.html, stored);
    assert.deepEqual(p.saved().last, stored.last, page.path);
    assert.ok(!page.html.includes('data-seen-scope'), page.path);
  }
});

// ---------- 9. 실제 빌드에 넣어 보기 ----------
// 다른 담당이 만들고 있는 화면 모듈과 섞이지 않게, 첫 화면과 이 다섯 모듈만 부르는 임시 화면 폴더로 빌드합니다.

function shimPagesDir() {
  const dir = makeTmp('tk-pages-');
  tmps.push(dir);
  const url = (name) => JSON.stringify(pathToFileURL(path.join(HERE, name)).href);
  fs.writeFileSync(path.join(dir, 'home.mjs'), `export { pages } from ${url('home.mjs')};\n`);
  for (const name of Object.keys(MODULES)) fs.writeFileSync(path.join(dir, `${name}.mjs`), `export { pages } from ${url(`${name}.mjs`)};\n`);
  return dir;
}

async function buildLists(opt = {}) {
  const dir = makeTmp();
  tmps.push(dir);
  const outDir = path.join(dir, 'dist');
  const result = await build({
    root: opt.root || FIXTURE_ROOT,
    outDir,
    pagesDir: shimPagesDir(),
    config: opt.config || testConfig(opt.site),
    drafts: !!opt.drafts,
    base: opt.base || '',
    now: NOW,
  });
  return { result, files: readTree(outDir) };
}

test('빌드: 출시 전에는 목록 화면이 모두 noindex 로 만들어지고, 첫 화면의 링크가 이어집니다', async () => {
  const { result, files } = await buildLists();
  assert.equal(result.ok, true);
  for (const name of [
    'rank/index.html',
    'rank/today/index.html',
    'rank/week/index.html',
    'rank/month/index.html',
    'rank/quarter/index.html',
    'rank/half/index.html',
    'rank/year/index.html',
    'easy/index.html',
    'day/2026-12-26/index.html',
    'day/2026-12-27/index.html',
    'job/marketing/index.html',
    'collection/no-terminal/index.html',
    'assets/lists.css',
  ]) {
    assert.ok(name in files, `${name} 이 있어야 합니다`);
  }
  assert.ok(!('job/all/index.html' in files));
  for (const [name, text] of Object.entries(files)) {
    if (!name.endsWith('.html')) continue;
    assert.ok(hasNoindex(text), `${name} 은 noindex 여야 합니다`);
    assert.ok(!text.includes(DRAFT_MARK), `${name} 에 초안 글이 있습니다`);
  }
  assert.ok(!files['sitemap.xml'].includes('<url>'));
  assert.match(files['rank/index.html'], /<link rel="stylesheet" href="\/assets\/lists\.css\?v=[0-9a-f]{8}">/);
  // 첫 화면과 목록 화면이 가리키는 순위·쉬운 것만·날짜·모음·직무 주소가 실제로 만들어졌습니다.
  let checked = 0;
  for (const [name, text] of Object.entries(files)) {
    if (!name.endsWith('.html')) continue;
    for (const m of text.matchAll(/\shref="(\/(?:rank|easy|day|collection|job)\/[^"#?]*)/g)) {
      assert.ok(`${m[1].slice(1)}index.html` in files, `${name} 이 가리키는 ${m[1]} 화면이 없습니다`);
      checked++;
    }
  }
  assert.ok(checked > 50);
});

test('빌드: 출시 뒤에도 날짜별 기록과 쉬운 것만은 사이트맵에 없고, 조건을 채운 순위·직무 화면만 들어갑니다', async () => {
  const config = withIntro('홍보 글을 자주 쓰는 분을 위한 모음입니다.', { launched: true });
  config.collections.collections.find((c) => c.id === 'no-terminal').intro = '검은 창을 열지 않아도 되는 것만 모았습니다.';
  const { files } = await buildLists({ root: richRoot(4), config, base: 'https://example.test' });
  const locs = [...files['sitemap.xml'].matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace('https://example.test', ''));
  assert.ok(!locs.some((l) => l.startsWith('/day/')), '날짜별 기록은 사이트맵에 넣지 않습니다');
  assert.ok(!locs.includes('/easy/'), '걸러 본 화면은 사이트맵에 넣지 않습니다');
  assert.deepEqual(
    locs.filter((l) => /^\/(rank|job|collection)\//.test(l)).sort(),
    ['/collection/no-terminal/', '/job/marketing/', '/rank/', '/rank/week/'],
    '승인된 글이 5개여도 소개글이 없는 직무(design, solo)는 들어가지 않습니다',
  );
  for (const name of ['day/2026-12-26/index.html', 'day/2026-12-27/index.html', 'easy/index.html', 'job/office/index.html', 'job/design/index.html', 'rank/today/index.html', 'collection/excel/index.html']) {
    assert.ok(hasNoindex(files[name]), `${name} 은 noindex 여야 합니다`);
  }
  for (const name of ['rank/index.html', 'rank/week/index.html', 'job/marketing/index.html', 'collection/no-terminal/index.html']) {
    assert.ok(!hasNoindex(files[name]), `${name} 은 검색에 열려야 합니다`);
    assert.ok(!files[name].includes('ad-slot'), `${name} 에 광고 자리가 없어야 합니다`);
  }
});

test('빌드: 미리보기는 출시 뒤여도 모든 목록 화면이 noindex', async () => {
  const { files } = await buildLists({ root: richRoot(4), site: { launched: true }, drafts: true });
  for (const [name, text] of Object.entries(files)) {
    if (name.endsWith('.html')) assert.ok(hasNoindex(text), `${name} 은 noindex 여야 합니다`);
  }
  assert.ok(!files['sitemap.xml'].includes('<url>'));
});
