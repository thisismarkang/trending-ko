// build/assets/app.js 시험.
// 브라우저 없이, 가짜 자료로 만든 첫 화면을 node-html-parser 로 읽어 app.js 를 그 위에서 돌려 봅니다.
// (실제 브라우저와 카카오톡 속 브라우저에서의 확인은 따로 해야 합니다.)
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { parse, HTMLElement } from 'node-html-parser';
import { build } from './build.mjs';
import { FIXTURE_ROOT, pagesFixture, testConfig, makeTmp, removeTmp } from './fixtures/helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_JS = fs.readFileSync(path.join(HERE, 'assets', 'app.js'), 'utf8');
const KEY = 'trending-ko:v1';
const tmp = makeTmp();
let homeHtml = '';
let easyHtml = '';
let searchHtml = '';

before(async () => {
  const outDir = path.join(tmp, 'dist');
  await build({ root: FIXTURE_ROOT, pagesDir: pagesFixture('pages-app'), config: testConfig(), now: new Date('2026-12-27T01:00:00Z'), outDir });
  homeHtml = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
  easyHtml = fs.readFileSync(path.join(outDir, 'easy', 'index.html'), 'utf8');
  searchHtml = fs.readFileSync(path.join(outDir, 'search', 'index.html'), 'utf8');
});
after(() => removeTmp(tmp));

// node-html-parser 의 요소에 "누르기"를 흉내 낼 최소한의 기능을 더합니다.
HTMLElement.prototype.addEventListener = function (type, fn) {
  this.__listeners ??= {};
  (this.__listeners[type] ??= []).push(fn);
};
function fire(el, type, extra = {}) {
  assert.ok(el, `${type} 을 보낼 요소가 있어야 합니다`);
  for (const fn of el.__listeners?.[type] || []) fn({ target: el, preventDefault() {}, ...extra });
}

/** 화면을 읽고 app.js 를 돌립니다. storage: 'ok' | 'throws' | 'missing' */
function boot(htmlText, { stored = null, storage = 'ok', share = false, hash = '', search = '' } = {}) {
  const root = parse(htmlText);
  const store = new Map();
  if (stored) store.set(KEY, JSON.stringify(stored));
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => void store.set(k, String(v)),
  };
  const location = { href: `http://localhost:4321/${hash}`, pathname: '/', search, hash };
  const window = { location, history: { replaceState: (_s, _t, url) => void (location.hash = url.includes('#') ? url.slice(url.indexOf('#')) : '') } };
  if (storage === 'ok') window.localStorage = localStorage;
  else if (storage === 'throws') {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new Error('SecurityError: 저장이 막힌 환경');
      },
    });
  }
  const docListeners = {};
  const copied = [];
  const document = {
    readyState: 'complete',
    querySelectorAll: (s) => root.querySelectorAll(s),
    querySelector: (s) => root.querySelector(s),
    addEventListener: (type, fn) => void (docListeners[type] ??= []).push(fn),
  };
  const navigator = { clipboard: { writeText: (t) => (copied.push(t), Promise.resolve()) } };
  if (share) navigator.share = () => Promise.resolve();
  vm.runInNewContext(APP_JS, { document, window, navigator, setTimeout: () => 0, console });
  const $ = (s) => root.querySelector(s);
  const $$ = (s) => root.querySelectorAll(s);
  const visible = (s) => $$(s).filter((el) => !el.hasAttribute('hidden'));
  const slugs = (s) => visible(s).map((el) => el.getAttribute('data-slug'));
  const saved = () => (store.has(KEY) ? JSON.parse(store.get(KEY)) : null);
  return { root, $, $$, visible, slugs, saved, copied, docListeners, location };
}

const ROWS = '#today-all [data-item]';
const ALL_ROWS = ['acme--sheet-helper', 'acme--post-writer', 'devcorp--core-lib', 'newbie--draft-tool', 'ghost--no-facts'];

test('처음 방문: 스크립트가 있어야 쓰는 것이 보이고, 걸러진 것은 없습니다', () => {
  // 스크립트가 돌기 전에도 줄은 모두 보이고, 직무 줄은 직무별 화면으로 가는 링크입니다.
  const raw = parse(homeHtml);
  assert.equal(raw.querySelectorAll('[data-item]').filter((el) => el.hasAttribute('hidden')).length, 0);
  assert.equal(raw.querySelector('[data-job-chip="office"]').getAttribute('href'), '/job/office/');
  assert.ok(raw.querySelector('[data-free-switch]').closest('label').hasAttribute('hidden'), '스위치는 스크립트가 있어야 쓸 수 있습니다');

  const p = boot(homeHtml);
  assert.equal(p.$$('[data-js-show]').filter((el) => el.hasAttribute('hidden')).length, 0);
  assert.deepEqual(p.slugs(ROWS), ALL_ROWS);
  assert.ok(p.$('[data-new-since]').hasAttribute('hidden'), '처음 방문에는 "새로 올라온 것" 띠가 없습니다');
  assert.equal(p.$$('.is-seen').length, 0);
  assert.equal(p.$$('#today-all [data-list-empty]').filter((el) => !el.hasAttribute('hidden')).length, 0);
  assert.equal(p.$('[data-job-chip="all"]').getAttribute('aria-pressed'), 'true');
  assert.equal(p.$('[data-ease-filter=""]').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(p.saved().last, { date: '2026-12-27', slugs: ALL_ROWS });
});

test('직무 줄: 고른 직무의 도구만 보이고, 제목과 개수가 바뀌고, 기억합니다', () => {
  const p = boot(homeHtml);
  const chip = p.$('[data-job-chip="marketing"]');
  assert.equal(chip.getAttribute('role'), 'button');
  let moved = true;
  fire(chip, 'click', { preventDefault: () => (moved = false) });
  assert.equal(moved, false, '직무별 화면으로 옮겨 가지 않고 이 목록을 거릅니다');
  assert.deepEqual(p.slugs(ROWS), ['acme--post-writer']);
  assert.equal(p.$('[data-job-title]').textContent, '오늘 뜬 것 가운데 마케팅·홍보');
  assert.equal(p.$('#today-all [data-list-count]').textContent, '1');
  assert.equal(chip.getAttribute('aria-pressed'), 'true');
  assert.equal(p.$('[data-job-chip="all"]').getAttribute('aria-pressed'), 'false');
  assert.deepEqual(p.saved().jobs, ['marketing']);

  // 두 개까지: 둘 중 하나에만 맞아도 보입니다.
  fire(p.$('[data-job-chip="data"]'), 'click');
  assert.deepEqual(p.slugs(ROWS), ['acme--sheet-helper', 'acme--post-writer']);
  assert.equal(p.$('[data-job-title]').textContent, '오늘 뜬 것 가운데 마케팅·홍보 · 엑셀·데이터');

  // 세 번째를 고르면 가장 먼저 고른 것이 빠집니다.
  fire(p.$('[data-job-chip="edu"]'), 'click');
  assert.deepEqual(p.saved().jobs, ['data', 'edu']);
  assert.deepEqual(p.slugs(ROWS), ['acme--sheet-helper']);

  // 다시 누르면 풀립니다. 맞는 것이 0개면 빈 상태 문구가 나옵니다.
  fire(p.$('[data-job-chip="data"]'), 'keydown', { key: ' ' });
  assert.deepEqual(p.slugs(ROWS), []);
  assert.ok(!p.$('#today-all [data-list-empty]').hasAttribute('hidden'));
  assert.match(p.$('#today-all [data-list-empty]').textContent, /오늘은 고르신 조건에 맞는 도구가 없습니다\. 비슷한 일을 하나 더 골라 보시거나\(예: 사무·문서\)/);
  assert.match(p.$('#today-all [data-list-empty]').textContent, /개발자용은 직무가 정해져 있지 않아 직무를 고르면 빠집니다/);
  assert.ok(p.$('#today-all [data-list-empty="free"]').hasAttribute('hidden'), '스위치 때문에 빈 것이 아니면 스위치 이야기를 하지 않습니다');
  assert.equal(p.$('#today-all [data-list-count]').textContent, '0');

  // "전체"를 누르면 처음으로 돌아갑니다.
  fire(p.$('[data-job-chip="all"]'), 'click');
  assert.deepEqual(p.slugs(ROWS), ALL_ROWS);
  assert.equal(p.$('[data-job-title]').textContent, '오늘 뜬 도구');
  assert.ok(p.$('#today-all [data-list-empty]').hasAttribute('hidden'));
  assert.deepEqual(p.saved().jobs, []);
});

test('기억해 둔 직무와 스위치는 다음 방문 때 그대로 적용됩니다', () => {
  const p = boot(homeHtml, { stored: { jobs: ['marketing', '없는직무', 'all'], free: false } });
  assert.deepEqual(p.slugs(ROWS), ['acme--post-writer']);
  assert.equal(p.$('[data-job-chip="marketing"]').getAttribute('aria-pressed'), 'true');
  assert.equal(p.$('[data-job-title]').textContent, '오늘 뜬 것 가운데 마케팅·홍보');

  const q = boot(homeHtml, { stored: { free: true } });
  assert.equal(q.$('[data-free-switch]').checked, true);
  assert.deepEqual(q.slugs(ROWS), ['acme--sheet-helper']);
});

test('"오늘 전체 보기"로 들어오면 기억해 둔 직무와 스위치를 이번에만 쓰지 않습니다', () => {
  const p = boot(homeHtml, { hash: '#today-all', stored: { jobs: ['marketing'], free: true } });
  assert.deepEqual(p.slugs(ROWS), ALL_ROWS);
  assert.equal(p.$('[data-job-chip="all"]').getAttribute('aria-pressed'), 'true');
  assert.equal(p.$('[data-free-switch]').checked, false);
  assert.deepEqual(p.saved().jobs, ['marketing'], '기억은 그대로 둡니다');
  assert.equal(p.saved().free, true);
  // 직접 고르면 주소에서 표시를 떼어, 새로 고쳐도 고른 것이 남습니다.
  fire(p.$('[data-job-chip="data"]'), 'click');
  assert.deepEqual(p.saved().jobs, ['data']);
  assert.equal(p.location.hash, '');

  const q = boot(homeHtml, { hash: '#today-all' });
  const sw = q.$('[data-free-switch]');
  sw.checked = true;
  fire(sw, 'change');
  assert.equal(q.location.hash, '');
});

test('"새로 올라온 것 N개" 띠를 누르면 거르기가 풀려, 적힌 수만큼 보입니다', () => {
  const p = boot(homeHtml, { stored: { jobs: ['marketing'], free: true, last: { date: '2026-12-26', slugs: ['acme--sheet-helper', 'acme--post-writer'] } } });
  fire(p.$('[data-ease-filter="dev"]'), 'click');
  assert.equal(p.$('[data-new-count]').textContent, '3');
  assert.equal(p.visible('#today-all .is-new[data-item]').length, 0, '거르는 동안에는 새것이 가려져 있습니다');
  fire(p.$('[data-new-since] a'), 'click');
  assert.deepEqual(p.slugs(ROWS), ALL_ROWS);
  assert.equal(p.visible('#today-all .is-new[data-item]').length, 3);
  assert.equal(p.$('[data-job-chip="all"]').getAttribute('aria-pressed'), 'true');
  assert.equal(p.$('[data-ease-filter=""]').getAttribute('aria-pressed'), 'true');
  assert.equal(p.$('[data-free-switch]').checked, false);
  assert.deepEqual(p.saved().jobs, ['marketing'], '기억은 지우지 않습니다');
});

test('빈 상태의 "예: ○○"는 이미 고른 직무나, 쉬운 정도 때문에 빈 때에는 나오지 않습니다', () => {
  const p = boot(homeHtml);
  const example = p.$('#today-all [data-job-example]');
  assert.equal(example.getAttribute('data-job-example'), 'office');
  fire(p.$('[data-job-chip="edu"]'), 'click');
  assert.ok(!example.hasAttribute('hidden'));
  fire(p.$('[data-ease-filter="dev"]'), 'click');
  assert.deepEqual(p.slugs(ROWS), []);
  assert.ok(example.hasAttribute('hidden'));
});

test('"돈 내지 않고 되는 것만" 스위치', () => {
  const p = boot(homeHtml);
  const sw = p.$('[data-free-switch]');
  sw.checked = true;
  fire(sw, 'change');
  assert.deepEqual(p.slugs(ROWS), ['acme--sheet-helper']);
  assert.equal(p.saved().free, true);
  sw.checked = false;
  fire(sw, 'change');
  assert.deepEqual(p.slugs(ROWS), ALL_ROWS);
  assert.equal(p.saved().free, false);
});

test('스위치 때문에 하나도 안 남으면, 스위치를 끄면 된다고 알립니다', () => {
  const p = boot(homeHtml);
  const byFree = p.$('#today-all [data-list-empty="free"]');
  const byJob = p.$('#today-all [data-list-empty]');
  fire(p.$('[data-job-chip="marketing"]'), 'click'); // 맞는 것 1개(준비물 있음)
  const sw = p.$('[data-free-switch]');
  sw.checked = true;
  fire(sw, 'change');
  assert.deepEqual(p.slugs(ROWS), []);
  assert.ok(!byFree.hasAttribute('hidden'));
  assert.ok(byFree.querySelector('button[data-free-off]'), '바로 끌 수 있는 단추가 있습니다');
  assert.ok(byJob.hasAttribute('hidden'), '두 문구가 함께 나오지 않습니다');
  // 스위치를 켠 채로 맞는 도구가 아예 없는 일을 고르면, 스위치 탓이 아니므로 보통 문구가 나옵니다.
  fire(p.$('[data-job-chip="marketing"]'), 'click');
  fire(p.$('[data-job-chip="edu"]'), 'click');
  assert.deepEqual(p.slugs(ROWS), []);
  assert.ok(byFree.hasAttribute('hidden'));
  assert.ok(!byJob.hasAttribute('hidden'));
});

test('쉬운 정도 탭: 그 종류만 걸러 보고, 직무와 함께 쓸 수 있습니다', () => {
  const p = boot(homeHtml);
  assert.equal(p.$('[data-ease-current]').textContent, '쉬운 정도');
  const dev = p.$('[data-ease-filter="dev"]');
  const every = p.$('[data-ease-filter=""]');
  assert.equal(dev.getAttribute('role'), 'button');
  fire(dev, 'click');
  assert.deepEqual(p.slugs(ROWS), ['devcorp--core-lib']);
  assert.equal(dev.getAttribute('aria-pressed'), 'true');
  assert.equal(every.getAttribute('aria-pressed'), 'false');
  assert.equal(p.$('[data-ease-current]').textContent, '개발자용', '접힌 채로도 고른 것이 보입니다');
  assert.equal(p.$('#today-all [data-list-count]').textContent, '1');

  // 다른 것을 누르면 바뀌고, 같은 것을 다시 누르면 풀립니다.
  fire(p.$('[data-ease-filter="ready"]'), 'click');
  assert.deepEqual(p.slugs(ROWS), ['acme--sheet-helper']);
  assert.equal(dev.getAttribute('aria-pressed'), 'false');
  fire(p.$('[data-ease-filter="ready"]'), 'click');
  assert.deepEqual(p.slugs(ROWS), ALL_ROWS);
  assert.equal(every.getAttribute('aria-pressed'), 'true');

  // 키보드 빈칸 글쇠로도 됩니다. '전체'로 풉니다.
  fire(p.$('[data-ease-filter="paste"]'), 'keydown', { key: ' ' });
  assert.deepEqual(p.slugs(ROWS), ['newbie--draft-tool']);
  fire(every, 'click');
  assert.deepEqual(p.slugs(ROWS), ALL_ROWS);
  fire(every, 'click');
  assert.deepEqual(p.slugs(ROWS), ALL_ROWS, "'전체'는 다시 눌러도 전체입니다");
  assert.equal(p.saved().ease, undefined, '쉬운 정도로 걸러 본 것은 기억하지 않습니다');

  // 두 줄을 함께 고르면 둘 다 맞는 것만 남습니다.
  fire(p.$('[data-job-chip="data"]'), 'click');
  fire(p.$('[data-ease-filter="prep"]'), 'click');
  assert.deepEqual(p.slugs(ROWS), []);
  fire(p.$('[data-ease-filter="ready"]'), 'click');
  assert.deepEqual(p.slugs(ROWS), ['acme--sheet-helper']);
});

test('두 번째 방문: "지난번에 보신 뒤 새로 올라온 것 N개" 띠와 이미 본 것 표시', () => {
  const stored = { last: { date: '2026-12-26', slugs: ['acme--sheet-helper', 'oldie--yesterday-only'] } };
  const p = boot(homeHtml, { stored });
  const band = p.$('[data-new-since]');
  assert.ok(!band.hasAttribute('hidden'));
  assert.equal(p.$('[data-new-count]').textContent, '4');
  const seen = p.$$('.is-seen').map((el) => el.getAttribute('data-slug'));
  assert.deepEqual(seen, ['acme--sheet-helper']);
  assert.equal(p.$$('.is-new').length, 4);
  assert.deepEqual(p.saved().prev, stored.last);
  assert.equal(p.saved().last.date, '2026-12-27');

  // 같은 날 다시 와도 비교 기준(그 전에 본 목록)은 그대로입니다.
  const again = boot(homeHtml, { stored: p.saved() });
  assert.equal(again.$('[data-new-count]').textContent, '4');
  assert.deepEqual(again.saved().prev, stored.last);

  // 새로 올라온 것이 없으면 띠가 뜨지 않습니다.
  const same = boot(homeHtml, { stored: { last: { date: '2026-12-26', slugs: p.saved().last.slugs } } });
  assert.ok(same.$('[data-new-since]').hasAttribute('hidden'));
  assert.equal(same.$$('.is-new').length, 0);
});

test('저장이 막힌 환경(카카오톡 속 브라우저 등)에서도 오류 없이 돌아갑니다', () => {
  for (const storage of ['throws', 'missing']) {
    const p = boot(homeHtml, { storage });
    assert.equal(p.$$('[data-js-show]').filter((el) => el.hasAttribute('hidden')).length, 0, storage);
    fire(p.$('[data-job-chip="marketing"]'), 'click');
    assert.deepEqual(p.slugs(ROWS), ['acme--post-writer'], storage);
    fire(p.$('[data-job-chip="all"]'), 'click');
    fire(p.$('[data-ease-filter="dev"]'), 'click');
    assert.deepEqual(p.slugs(ROWS), ['devcorp--core-lib'], storage);
    assert.ok(p.$('[data-new-since]').hasAttribute('hidden'), storage);
  }
});

test('기억해 둔 값이 깨져 있어도 오류 없이 돌아갑니다', () => {
  for (const stored of ['문자열', 42, { jobs: 'marketing', last: '어제', prev: { slugs: 3 }, free: 'yes' }, []]) {
    const p = boot(homeHtml, { stored });
    assert.deepEqual(p.slugs(ROWS), ALL_ROWS);
    assert.ok(p.$('[data-new-since]').hasAttribute('hidden'));
  }
});

test('공유: 링크 복사, 소개 문구 복사, 휴대폰 공유창', async () => {
  // 공유 단추는 카드에 있습니다. 첫 화면은 줄 목록이라 '쉬운 것만' 화면으로 봅니다.
  assert.ok(boot(easyHtml).$('[data-share-action="native"]').hasAttribute('hidden'), '공유창이 없는 기기에서는 그 단추가 없습니다');
  const p = boot(easyHtml, { share: true });
  const box = p.$('[data-share][data-share-url="http://localhost:4321/tool/acme--sheet-helper/"]');
  const native = box.querySelector('[data-share-action="native"]');
  assert.ok(!native.hasAttribute('hidden'), '공유창이 있는 기기에서는 단추가 보입니다');
  fire(box.querySelector('[data-share-action="copy-link"]'), 'click');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(p.copied, ['http://localhost:4321/tool/acme--sheet-helper/']);
  assert.equal(box.querySelector('.share__status').textContent, '링크를 복사했습니다.');
  fire(box.querySelector('[data-share-action="copy-text"]'), 'click');
  await new Promise((r) => setImmediate(r));
  assert.equal(
    p.copied[1],
    '엑셀 표 정리 도우미 (Acme/sheet-helper)\n뒤죽박죽인 표를 올리면 열 이름과 빈칸을 정리해 줍니다.\nhttp://localhost:4321/tool/acme--sheet-helper/',
  );
  assert.equal(box.querySelector('.share__status').textContent, '소개 문구를 복사했습니다.');
  fire(native, 'click'); // 오류 없이 지나가면 됩니다
  // 그림 저장: 이 환경에는 그림판(canvas)이 없으므로 링크의 기본 동작(SVG 받기)에 맡깁니다.
  let prevented = false;
  fire(box.querySelector('[data-share-action="save-image"]'), 'click', { preventDefault: () => (prevented = true) });
  assert.equal(prevented, false);
});

test('메뉴: Esc 나 바깥을 누르면 닫힙니다', () => {
  const p = boot(homeHtml);
  const menu = p.$('[data-menu]');
  menu.setAttribute('open', '');
  for (const fn of p.docListeners.click) fn({ target: menu.querySelector('summary') });
  assert.ok(menu.hasAttribute('open'), '메뉴 안을 누르면 그대로');
  // 메뉴를 연 채 [쉬운 정도]를 누르면 메뉴는 닫힙니다(두 창이 함께 열려 있지 않습니다).
  for (const fn of p.docListeners.click) fn({ target: p.$('.filter__more summary') });
  assert.ok(!menu.hasAttribute('open'));
  menu.setAttribute('open', '');
  for (const fn of p.docListeners.click) fn({ target: p.$('main') });
  assert.ok(!menu.hasAttribute('open'));
  menu.setAttribute('open', '');
  for (const fn of p.docListeners.keydown) fn({ key: 'a' });
  assert.ok(menu.hasAttribute('open'));
  for (const fn of p.docListeners.keydown) fn({ key: 'Escape' });
  assert.ok(!menu.hasAttribute('open'));
});

test('app.js 는 바깥 주소를 부르지 않고, 옛 브라우저에서도 읽히는 문법만 씁니다', () => {
  assert.ok(!/https?:\/\//.test(APP_JS), '바깥 주소가 없어야 합니다');
  assert.ok(!/\b(fetch|XMLHttpRequest|sendBeacon|import\s*\(|eval\s*\(|document\.cookie)\b/.test(APP_JS));
  assert.ok(!/=>|\blet\s|\bconst\s|`|\?\.|\?\?/.test(APP_JS), '화살표 함수, let/const, 템플릿 글자, ?. 를 쓰지 않습니다');
});

test('찾기: 낱말이 모두 들어 있는 줄만 남기고, 없으면 없다고 알립니다', () => {
  const all = boot(searchHtml);
  assert.ok(all.visible('[data-search]').length >= 5, '낱말이 없으면 모두 보입니다');
  assert.ok(all.$('[data-search-empty]').hasAttribute('hidden'));

  const one = boot(searchHtml, { search: `?q=${encodeURIComponent('엑셀')}+${encodeURIComponent('정리')}` });
  assert.deepEqual(one.slugs('[data-search]'), ['acme--sheet-helper']);
  assert.equal(one.$('[data-search-count]').textContent, '1');
  assert.equal(one.$('[data-search-title]').textContent, "'엑셀 정리' 찾은 결과");
  assert.equal(one.$('.site-search input').value, '엑셀 정리');
  assert.deepEqual(boot(searchHtml, { search: '?q=ACME%2FSHEET' }).slugs('[data-search]'), ['acme--sheet-helper'], '영문 이름은 대소문자를 가리지 않습니다');

  const none = boot(searchHtml, { hash: '#q=%3Czzz%3E' });
  assert.deepEqual(none.slugs('[data-search]'), []);
  assert.ok(!none.$('[data-search-empty]').hasAttribute('hidden'));
  assert.equal(none.$$('main zzz').length, 0, '적은 글은 글자로만 나옵니다');
  assert.ok(boot(searchHtml, { search: '?q=%E0%A4%A' }).visible('[data-search]').length >= 5, '깨진 주소는 없는 셈 칩니다');
});

test('검색창: 낱말을 # 뒤에 적어 찾기 화면으로 가므로 서버로 가지 않습니다', () => {
  const send = (p, word) => {
    let stopped = false;
    p.$('.site-search input').value = word;
    fire(p.$('.site-search'), 'submit', { preventDefault: () => (stopped = true) });
    return stopped;
  };
  const home = boot(homeHtml);
  assert.equal(send(home, ' 엑셀 정리 '), true, '폼을 그대로 보내지 않습니다');
  assert.equal(home.location.href, `/search/#q=${encodeURIComponent('엑셀 정리')}`);
  assert.equal(send(home, '  '), true);
  assert.equal(home.location.href, '/search/', '빈 칸이면 모든 도구');

  // 찾기 화면에서는 화면을 옮기지 않고 다시 찾습니다. 예시 낱말을 눌러도 같습니다.
  const p = boot(searchHtml, { hash: `#q=${encodeURIComponent('엑셀 정리')}` });
  const every = p.$$('[data-search]').length;
  assert.deepEqual(p.slugs('[data-search]'), ['acme--sheet-helper']);
  assert.ok(p.$('[data-search-note]').hasAttribute('hidden'), '그대로 맞으면 덧붙이는 말이 없습니다');
  assert.equal(p.$('[data-search-say]').textContent, '1개를 찾았습니다.');
  send(p, '');
  assert.equal(p.visible('[data-search]').length, every);
  assert.equal(p.$('[data-search-title]').textContent, '모든 도구');
  const word = p.$('[data-search-word]');
  assert.ok(word && !word.closest('p').hasAttribute('hidden'), '눌러 볼 낱말이 있습니다');
  fire(word, 'click');
  assert.ok(p.visible('[data-search]').length >= 1 && p.$('[data-search-empty]').hasAttribute('hidden'), '예시 낱말은 하나라도 나오는 것만 보입니다');
  assert.equal(p.$('.site-search input').value, word.getAttribute('data-search-word'));
});

test('찾기: 문장으로 적어도 조사와 흔한 말을 떼고 찾고, 그랬다고 알립니다', () => {
  const ask = (q) => boot(searchHtml, { hash: `#q=${encodeURIComponent(q)}` });
  const loose = ask('엑셀을 정리하고 싶어요');
  assert.deepEqual(loose.slugs('[data-search]'), ['acme--sheet-helper']);
  assert.match(loose.$('[data-search-note]').textContent, /낱말을 줄여 '엑셀' 찾은 결과/);
  assert.ok(!loose.$('[data-search-note]').hasAttribute('hidden'));
  // 조사가 붙은 말이 어느 설명에 우연히 그대로 있어도, 조사를 뗀 말로 찾습니다.
  const rowsHtml = '<div data-search-list><p data-search-note hidden></p><ul><li data-search="뉴스를 모읍니다" data-slug="a"></li><li data-search="뉴스 요약" data-slug="b"></li></ul></div>';
  assert.deepEqual(boot(rowsHtml, { hash: `#q=${encodeURIComponent('뉴스를 모으고 싶어요')}` }).slugs('[data-search]'), ['a', 'b']);
  // 모두 맞는 것이 없으면 일부만 맞는 것을, 그렇다고 밝히고 보입니다.
  const some = ask('엑셀 우주선');
  assert.deepEqual(some.slugs('[data-search]'), ['acme--sheet-helper']);
  assert.match(some.$('[data-search-note]').textContent, /모두 들어 있는 도구는 없습니다.*일부만 맞는 것/);
  // 하나도 안 맞으면 억지로 보이지 않습니다.
  const none = ask('우주선');
  assert.deepEqual(none.slugs('[data-search]'), []);
  assert.ok(none.$('[data-search-note]').hasAttribute('hidden'));
  assert.equal(none.$('[data-search-say]').textContent, '찾은 도구가 없습니다.');
});

test('스위치를 켜 두면 목록 위에 알리고, 거기서 바로 끌 수 있습니다', () => {
  const p = boot(homeHtml, { stored: { free: true } });
  const line = p.$('.board [data-free-on]');
  assert.ok(!line.hasAttribute('hidden'), '다음에 와서 켜져 있을 때도 알립니다');
  assert.match(line.textContent, /돈 내지 않고 되는 것만 보는 중/);
  assert.equal(p.$('[data-job-title]').textContent, '오늘 뜬 것 가운데 고른 것', '전체인 척하지 않습니다');
  fire(line.querySelector('[data-free-off]'), 'click');
  assert.ok(line.hasAttribute('hidden'));
  assert.equal(p.$('[data-free-switch]').checked, false);
  assert.deepEqual(p.slugs(ROWS), ALL_ROWS);
  assert.equal(p.saved().free, false);
  assert.equal(p.$('[data-job-title]').textContent, '오늘 뜬 도구');
  assert.ok(boot(homeHtml).$('.board [data-free-on]').hasAttribute('hidden'));
});

test('[쉬운 정도] 창: 고르면 닫히고, 밖을 누르면 닫히기만 합니다(아래 도구로 가지 않습니다)', () => {
  const p = boot(homeHtml);
  const box = p.$('.filter__more');
  const click = (target) => {
    const ev = { target, stopped: false, preventDefault: () => (ev.stopped = true), stopPropagation() {} };
    for (const fn of p.docListeners.click) fn(ev);
    return ev.stopped;
  };
  box.setAttribute('open', '');
  fire(p.$('[data-ease-filter="dev"]'), 'click');
  assert.ok(!box.hasAttribute('open'), '고른 결과를 창이 가리지 않습니다');
  box.setAttribute('open', '');
  const sw = p.$('[data-free-switch]');
  sw.checked = true;
  fire(sw, 'change');
  assert.ok(!box.hasAttribute('open'));

  box.setAttribute('open', '');
  assert.equal(click(p.$(`${ROWS} a`)), true, '창을 닫으려고 누른 것이 도구 링크를 열지 않습니다');
  assert.ok(!box.hasAttribute('open'));
  assert.equal(click(p.$(`${ROWS} a`)), false, '닫힌 뒤에는 그대로 눌립니다');
  box.setAttribute('open', '');
  assert.equal(click(p.$('[data-job-chip="office"]')), false, '직무는 한 번에 눌립니다');
  assert.ok(!box.hasAttribute('open'));
});

test('직무를 세 가지째 고르면 무엇이 빠졌는지 알립니다', () => {
  const p = boot(homeHtml);
  const note = p.$('[data-job-note]');
  assert.equal(note.getAttribute('role'), 'status');
  for (const id of ['office', 'marketing']) fire(p.$(`[data-job-chip="${id}"]`), 'click');
  assert.equal(note.textContent, '');
  fire(p.$('[data-job-chip="data"]'), 'click');
  assert.equal(note.textContent, '직무는 두 가지까지 고를 수 있습니다. 뺀 것: 사무·문서');
  fire(p.$('[data-job-chip="data"]'), 'click');
  assert.equal(note.textContent, '');
});
