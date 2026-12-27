// 도구 화면의 "써 보신 분들의 이야기" 구역(build/pages/tool.mjs)과 그 스크립트·꾸밈(build/assets/voices.js, voices.css) 시험.
// 스크립트 시험은 사이트에서 돌 코드(worker/voices.mjs)와 메모리 저장소에 이어서 봅니다. 인터넷에 나가지 않습니다.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { parse, HTMLElement } from 'node-html-parser';
import { loadSiteData } from './lib/data.mjs';
import { testConfig, copyFixture, removeTmp } from './fixtures/helpers.mjs';
import { pages } from './pages/tool.mjs';
import { handleApi, HUMAN_ACTION } from '../worker/voices.mjs';
import { openPreviewD1 } from '../tools/lib/d1-preview.mjs';

const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets');
const JS = fs.readFileSync(path.join(ASSETS, 'voices.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ASSETS, 'voices.css'), 'utf8');
const NOW = new Date('2026-12-27T01:00:00Z');
const SITE = 'https://site.example';
const SLUG = 'acme--sheet-helper';
const SITE_KEY = '0x4AAAAAAA_test-key';
const OFF = { enabled: false, turnstileSiteKey: '' };
const ON = { enabled: true, turnstileSiteKey: SITE_KEY };
const EVIL = '<img src=x onerror=alert(1)><script>alert(2)</script>';
const cleanups = [];
after(() => cleanups.forEach((f) => f()));

const root = copyFixture();
cleanups.push(() => removeTmp(root));
{
  // 따라 하기가 있는 도구로 만듭니다(따라 하기 끝의 단추를 보려고).
  const file = path.join(root, 'content', 'tools', `${SLUG}.json`);
  const content = JSON.parse(fs.readFileSync(file, 'utf8'));
  content.howto = { minutes: 5, device: 'any', steps: [{ text: '화면을 엽니다.', find: '', copy: '' }], done: '', troubles: [], remove: '' };
  fs.writeFileSync(file, JSON.stringify(content));
}

function render({ voices = OFF, drafts = false, counts = null, site = {} } = {}) {
  const ctx = loadSiteData({ root, config: testConfig({ voices, ...site }), drafts, now: NOW });
  if (counts) ctx.tools.get(SLUG).voices = counts;
  return new Map(pages(ctx).map((p) => [p.path.split('/')[2], p.html]));
}
const sectionOf = (text) => text.match(/<section class="section voices"[\s\S]*?<\/section>/)?.[0] || '';

// ---------- 화면 ----------

test('꺼짐: 공개 빌드에는 구역도 스크립트도 꾸밈도 없습니다', () => {
  for (const voices of [OFF, undefined, { enabled: 'true' }]) {
    for (const [slug, text] of render({ voices })) {
      assert.equal(sectionOf(text), '', slug);
      for (const gone of ['voices.js', 'voices.css', 'data-voices', '#voices', '/voices-policy/', '써 보신 분들의']) assert.ok(!text.includes(gone), `${slug}: ${gone}`);
    }
  }
});

test('켜짐: 글이 있는 도구, 초안뿐인 도구, 사실만 있는 도구에 모두 구역이 있습니다', () => {
  const out = render({ voices: ON });
  assert.equal(out.size, 6);
  for (const [slug, text] of out) {
    const box = sectionOf(text);
    assert.match(box, new RegExp(`data-voices data-voices-slug="${slug}" data-voices-sitekey="${SITE_KEY}">`), slug);
    assert.match(text, /<link rel="stylesheet" href="\/assets\/voices\.css">/);
    assert.match(text, /<script src="\/assets\/voices\.js" defer><\/script>/);
    assert.ok(!box.includes('미리보기') && !box.includes('data-voices-preview'), `${slug}: 공개 화면에 미리보기 글이 없습니다`);
    assert.ok(!text.includes('challenges.cloudflare.com'), '사람 확인은 화면에 미리 넣지 않습니다');
    assert.match(box, /<a href="\/voices-policy\/">의견 남기기 약속<\/a>/);
    assert.match(box, /접속 주소는 저장하지 않고, 스팸을 막는 데 쓰는 하루짜리 암호값만 이틀 안에 지웁니다\./);
  }
  // 자리: 따라 하기와 설명서 다음, "같은 일에 쓰는 다른 도구"와 "틀린 곳이 있나요?" 앞
  const text = out.get(SLUG);
  const at = (mark) => text.indexOf(mark);
  assert.ok(at('id="howto"') > 0 && at('id="howto"') < at('id="readme-ko"') && at('id="readme-ko"') < at('id="voices"') && at('id="voices"') < at('id="fix-title"'));
});

test('미리보기: 꺼져 있어도 구역이 보이고, 공개 사이트에서는 꺼져 있다고 적습니다', () => {
  for (const [slug, text] of render({ voices: OFF, drafts: true })) {
    const box = sectionOf(text);
    assert.match(box, /<b>미리보기에서만 보입니다\. 공개 사이트에서는 아직 꺼져 있습니다\.<\/b>/, slug);
    assert.match(box, /data-voices-preview="1"/);
    assert.match(box, /미리보기에서는 사람 확인을 건너뜁니다\./);
  }
  const on = sectionOf(render({ voices: ON, drafts: true }).get(SLUG));
  assert.ok(!on.includes('공개 사이트에서는 아직 꺼져 있습니다'), '켠 뒤에는 그렇게 적지 않습니다');
  assert.match(on, /data-voices-preview="1"/);
});

test('모아 둔 숫자: 0은 적지 않고, 비율이나 별점을 적지 않습니다', () => {
  const line = (counts) => sectionOf(render({ voices: ON, counts }).get(SLUG)).match(/data-voices-before>([^<]*)</)?.[1];
  assert.equal(line(null), undefined);
  assert.equal(line({ tried: 0, helped: 0, skip: 0, voices: 0 }), undefined);
  assert.equal(line({ tried: 1234, helped: 0, skip: 2, voices: 3 }), '써 봤어요 1,234명 · 나한텐 필요 없어요 2명 · 의견 3개');
  const box = sectionOf(render({ voices: ON, counts: { tried: 5, helped: 3, skip: 1, voices: 1 } }).get(SLUG));
  assert.ok(!/%|별점|★|순위|추천|👍|👎/.test(box));
});

test('[됐어요] [막혔어요]: 의견 구역이 있으면 구글 설문 대신 그 구역으로 갑니다', () => {
  const site = { feedbackFormUrl: 'https://forms.example/abc' };
  const on = render({ voices: ON, site }).get(SLUG);
  assert.match(on, /<a class="btn btn-line" href="#voices" data-voices-jump="">됐어요<\/a><a class="btn btn-line" href="#voices" data-voices-jump="ask">막혔어요<\/a>/);
  assert.ok(!on.includes('forms.example'));
  const off = render({ voices: OFF, site }).get(SLUG);
  assert.ok(off.includes('forms.example') && !off.includes('#voices'));
});

test('구역의 뼈대: 이름표가 가리키는 곳이 있고, 폼·그림·틀·style 이 없습니다', () => {
  for (const opt of [{ voices: ON }, { voices: OFF, drafts: true }]) {
    const tree = parse(render(opt).get(SLUG));
    const ids = tree.querySelectorAll('[id]').map((el) => el.getAttribute('id'));
    assert.equal(new Set(ids).size, ids.length);
    const box = tree.querySelector('#voices');
    assert.equal(box.querySelectorAll('form, img, iframe, script, style').length, 0);
    for (const el of box.querySelectorAll('[aria-labelledby]')) assert.ok(ids.includes(el.getAttribute('aria-labelledby')));
    for (const el of box.querySelectorAll('[aria-controls]')) assert.ok(ids.includes(el.getAttribute('aria-controls')));
    for (const el of box.querySelectorAll('label[for]')) assert.ok(ids.includes(el.getAttribute('for')), el.getAttribute('for'));
    for (const el of box.querySelectorAll('button')) assert.equal(el.getAttribute('type'), 'button');
    assert.equal(box.querySelectorAll('[data-voices-kind]').length, 4);
    assert.ok(!/\son[a-z]+=|\sstyle=/.test(box.toString()));
    assert.ok(!box.toString().includes('ad-slot'));
  }
});

test('voices.css: 색 변수만 쓰고, 누르는 것은 44px 이상이고, 넘치지 않게 합니다', () => {
  const base = fs.readFileSync(path.join(ASSETS, 'base.css'), 'utf8');
  assert.deepEqual([...new Set(CSS.match(/#[0-9A-Fa-f]{3,8}\b/g) || [])], ['#FFFFFF'], '진한 바탕 위의 흰 글자 말고는 색을 직접 적지 않습니다');
  assert.ok(!/\b(?:rgb|hsl)a?\(|url\(|@import|prefers-color-scheme|expression\(/.test(CSS));
  const defined = new Set([...base.matchAll(/(--[a-z-]+)\s*:/g)].map((m) => m[1]));
  for (const m of CSS.matchAll(/var\((--[a-z-]+)\)/g)) assert.ok(defined.has(m[1]), `base.css 에 없는 변수: ${m[1]}`);
  assert.equal((CSS.match(/{/g) || []).length, (CSS.match(/}/g) || []).length);
  const rule = (sel) => CSS.slice(CSS.indexOf(`${sel} {`), CSS.indexOf('}', CSS.indexOf(`${sel} {`)));
  assert.match(rule('.voices-react__btn'), /min-height: 64px/);
  for (const sel of ['.voice__act', '.voices-kind', '.voices-form__agree', ".voices input[type='text'], .voices textarea"]) assert.match(rule(sel), /min-height: var\(--tap\)/, sel);
  for (const sel of ['.voices-react', '.voices-kinds']) assert.match(rule(sel), /minmax\(0, 1fr\)/, sel);
  for (const sel of ['.voice__body', '.voice__reply']) assert.match(rule(sel), /overflow-wrap: anywhere/, `${sel}: 긴 영문도 줄을 바꿉니다`);
  assert.match(rule(".voices input[type='text'], .voices textarea"), /font-size: 16px/, '휴대폰에서 글자 칸을 눌렀을 때 화면이 커지지 않게');
  // 화면에 쓰는 이 구역만의 이름에는 꾸밈이 있습니다.
  const used = new Set([...sectionOf(render({ voices: ON }).get(SLUG)).matchAll(/class="([^"]+)"/g), ...JS.matchAll(/'((?:voice|voices)[a-z_-]*(?: [a-z_-]+)*)'/g)].flatMap((m) => m[1].split(' ')).filter((c) => /^voices?(?:[-_]|$)/.test(c) && c !== 'voice'));
  for (const c of used) assert.ok(CSS.includes(`.${c}`), `.${c} 꾸밈이 없습니다`);
});

test('voices.js: 바깥 주소는 사람 확인 하나뿐이고, 글을 HTML 로 넣지 않습니다', () => {
  assert.deepEqual([...new Set([...JS.matchAll(/https?:\/\/([^/'"\s]+)/g)].map((m) => m[1]))], ['challenges.cloudflare.com']);
  for (const bad of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function', '.cookie', 'XMLHttpRequest', 'import(', 'sendBeacon']) assert.ok(!JS.includes(bad), `voices.js 에 ${bad} 가 있습니다`);
  assert.ok(JS.includes(`HUMAN_ACTION = '${HUMAN_ACTION}'`), '사람 확인에 붙이는 이름은 서버와 같아야 합니다');
  for (const word of ['안전', '추천', '검증', '보장', '최고', '완벽']) assert.ok(!JS.includes(word), word);
});

// ---------- 스크립트를 진짜 처리 코드에 이어서 ----------

// node-html-parser 의 요소에 브라우저의 기능을 최소한만 더합니다(이 시험 파일 안에서만).
HTMLElement.prototype.addEventListener = function (type, fn) {
  ((this.__on ??= {})[type] ??= []).push(fn);
};
for (const [name, read] of [['value', (el) => el.getAttribute('value') ?? ''], ['checked', (el) => el.hasAttribute('checked')]]) {
  Object.defineProperty(HTMLElement.prototype, name, {
    configurable: true,
    get() {
      return this[`__${name}`] ?? read(this);
    },
    set(v) {
      this[`__${name}`] = v;
    },
  });
}
const click = (el) => (el.__on?.click || []).forEach((fn) => fn({ target: el, preventDefault() {} }));
/** 보낸 요청이 모두 답을 받고, 그 답으로 화면을 그릴 때까지 기다립니다(컴퓨터가 바쁠 때도 흔들리지 않게 시간이 아니라 요청 수를 봅니다). */
let inFlight = 0;
const settle = async () => {
  for (let quiet = 0; quiet < 25; quiet = inFlight ? 0 : quiet + 1) await new Promise((r) => setImmediate(r));
};

/** 도구 화면 하나를 열고 voices.js 를 돌립니다. */
async function open({ html = render({ voices: ON }).get(SLUG), store = {}, observer = false, turnstile = true, down = false, env, ip = '203.0.113.7' } = {}) {
  const page = parse(html);
  const calls = [];
  const scripts = [];
  const e = env || newEnv();
  let seen = null;
  const window = {
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => void (store[k] = String(v)) },
    crypto: globalThis.crypto,
    navigator: { clipboard: { writeText: async (t) => void (window.copied = t) } },
    confirm: () => true,
    fetch: async (url, init = {}) => {
      calls.push(`${init.method || 'GET'} ${url}`);
      if (down) throw new TypeError('끊김');
      const headers = { ...(init.headers || {}), 'CF-Connecting-IP': ip, ...(init.method === 'POST' ? { Origin: SITE } : {}) };
      inFlight++;
      try {
        const res = await handleApi(new Request(SITE + url, { method: init.method || 'GET', headers, body: init.body }), e);
        return new Response(await res.text(), { status: res.status, headers: res.headers });
      } finally {
        inFlight--;
      }
    },
    ...(observer
      ? {
          IntersectionObserver: class {
            constructor(fn) {
              seen = fn;
            }
            observe() {}
            disconnect() {}
          },
        }
      : {}),
  };
  const document = {
    readyState: 'complete',
    querySelector: (s) => page.querySelector(s),
    querySelectorAll: (s) => page.querySelectorAll(s),
    createElement: (tag) => new HTMLElement(tag, {}, '', null),
    addEventListener() {},
    head: {
      appendChild(s) {
        scripts.push(s.getAttribute('src'));
        const type = turnstile ? 'load' : 'error';
        if (turnstile) window.turnstile = { render: (_el, o) => (window.human = o, o.callback('token-ok'), 'w1'), reset: () => void (window.resets = (window.resets || 0) + 1) };
        (s.__on?.[type] || []).forEach((fn) => fn());
      },
    },
  };
  vm.runInNewContext(JS, { document, window, console, setTimeout: () => 0 });
  await settle();
  const box = page.querySelector('#voices');
  const part = (name) => box.querySelector(`[data-voices-${name}]`);
  const visible = (el) => !!el && !el.hasAttribute('hidden');
  return {
    page, box, part, visible, calls, scripts, store, window, env: e,
    come: async () => (seen([{ isIntersecting: true }]), settle()),
    press: async (el) => (click(el), settle()),
    react: (what) => box.querySelector(`[data-voices-what="${what}"]`),
    items: () => part('list').querySelectorAll('li'),
    act: (el, text) => el.querySelectorAll('button').find((b) => b.textContent === text),
  };
}

function newEnv() {
  const DB = openPreviewD1(':memory:');
  cleanups.push(() => DB.close());
  return { DB, ASSETS: { fetch: async () => new Response('', { status: 200 }) }, verifyHuman: async (t) => t === 'token-ok', now: () => NOW.getTime() };
}
const addShown = (env, over = {}) => {
  const v = { id: 'a'.repeat(16), kind: 'tried', nick: '', body: '써 봤습니다.', reply: '', flags: '', status: 'shown', by: 0, at: NOW.getTime() / 1000, ...over };
  return env.DB.prepare('INSERT INTO voices (id, slug, kind, nick, body, reply, flags, status, by_operator, key_hash, created_at, decided_at, cleared_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11, ?11)')
    .bind(v.id, SLUG, v.kind, v.nick, v.body, v.reply, v.flags, v.status, v.by, 'x', v.at)
    .run();
};

test('스크립트: 구역이 가까워질 때 한 번만 부르고, 바깥 스크립트는 부르지 않습니다', async () => {
  const p = await open({ observer: true });
  assert.deepEqual(p.calls, []);
  assert.ok(!p.visible(p.part('react')));
  await p.come();
  await p.come();
  assert.deepEqual(p.calls, [`GET /api/v1/tools/${SLUG}/voices`]);
  assert.ok(p.visible(p.part('react')) && p.visible(p.part('open')) && p.visible(p.part('empty')));
  for (const name of ['status', 'list', 'more', 'form', 'done', 'mine', 'closed', 'note']) assert.ok(!p.visible(p.part(name)), name);
  assert.deepEqual(p.scripts, []);
  assert.deepEqual(p.store, {}, '아무것도 하지 않은 분의 기기에는 적지 않습니다');
});

test('스크립트: 서버가 멈추면 이 구역에만 알리고 나머지는 그대로 둡니다', async () => {
  const p = await open({ down: true });
  assert.equal(p.part('status').textContent, '지금은 의견을 불러오지 못합니다. 화면의 다른 내용은 그대로 보실 수 있습니다.');
  assert.ok(!p.visible(p.part('react')) && !p.visible(p.part('open')));
  assert.ok(!p.visible(p.part('empty')), '글을 남길 수 없는데 글을 청하지 않습니다');
  // 의견 구역이 없는 화면에서 돌려도 오류가 없습니다.
  assert.doesNotThrow(() => vm.runInNewContext(JS, { document: { readyState: 'complete', querySelector: () => null }, window: {}, console }));
});

test('스크립트: 누르기는 표시와 숫자가 바뀌고, 다시 누르면 취소되고, 도움과 필요 없음은 하나만 켜집니다', async () => {
  const p = await open();
  const state = () => ['tried', 'helped', 'skip'].map((w) => `${p.react(w).getAttribute('aria-pressed') === 'true' ? '눌림' : '-'}${p.visible(p.react(w).querySelector('b')) ? p.react(w).querySelector('b').textContent : ''}`);
  assert.deepEqual(state(), ['-', '-', '-'], '0은 보이지 않습니다');
  await p.press(p.react('tried'));
  await p.press(p.react('helped'));
  assert.deepEqual(state(), ['눌림1명', '눌림1명', '-']);
  assert.ok(p.visible(p.react('tried').querySelector('.voices-react__on')));
  await p.press(p.react('skip'));
  assert.deepEqual(state(), ['눌림1명', '-', '눌림1명']);
  await p.press(p.react('tried'));
  assert.deepEqual(state(), ['-', '-', '눌림1명']);
  // 화면을 다시 열어도 눌러 둔 것이 표시됩니다.
  const saved = JSON.parse(p.store['trending-ko:voices:v1']);
  assert.match(saved.device, /^[0-9a-f]{32}$/);
  assert.deepEqual(saved.reacts, { [SLUG]: { skip: 1 } });
  const again = await open({ store: p.store, env: p.env });
  assert.equal(again.react('skip').getAttribute('aria-pressed'), 'true');
  // 서버가 받지 않으면 누르기 전으로 되돌리고 까닭을 적습니다.
  await p.env.DB.prepare("UPDATE settings SET v = 'off' WHERE k = 'react'").run();
  await again.press(again.react('tried'));
  assert.equal(again.react('tried').getAttribute('aria-pressed'), 'false');
  assert.match(again.part('status').textContent, /잠시 닫아 두었습니다/);
});

test('스크립트: 악성 글은 글자로만 나오고 요소가 되지 않습니다', async () => {
  const env = newEnv();
  await addShown(env, { nick: '<b>굵게</b>', body: `${EVIL} https://evil.example`, reply: EVIL, flags: 'command' });
  const p = await open({ env });
  const [li] = p.items();
  assert.equal(li.querySelector('.voice__body').textContent, `${EVIL} https://evil.example`);
  assert.equal(li.querySelector('.voice__nick').textContent, '<b>굵게</b>');
  assert.equal(li.querySelector('.voice__reply').querySelector('span').textContent, EVIL);
  assert.equal(p.box.querySelectorAll('img, script, iframe').length, 0);
  assert.equal(li.querySelectorAll('a, code, pre, [data-copy]').length, 0, '방문자 글에 링크·코드 칸·복사 단추를 만들지 않습니다');
  assert.equal(li.querySelector('.voice__warn').textContent, '명령은 원문 설명서와 같은지 보고 쓰세요.');
  assert.ok(p.visible(p.part('note')) && !p.visible(p.part('empty')));
});

test('스크립트: 5개만 펼치고, 가린 글은 자리만, 운영자 글에는 표시가 붙습니다', async () => {
  const env = newEnv();
  for (let i = 0; i < 6; i++) await addShown(env, { id: `b${'2'.repeat(14)}${i + 2}`, body: `글 ${i}`, at: NOW.getTime() / 1000 - i });
  await addShown(env, { id: 'c'.repeat(16), kind: 'howto', by: 1, body: '직접 해 봤습니다.', at: 1 });
  await addShown(env, { id: 'd'.repeat(16), status: 'held', body: '가린 글의 내용', at: NOW.getTime() / 1000 + 5 });
  const p = await open({ env });
  assert.equal(p.items().length, 5);
  assert.match(p.items()[0].textContent, /^쓰는 법운영자/, '쓰는 법이 맨 앞');
  assert.equal(p.items()[1].textContent, '확인할 때까지 잠시 가린 의견입니다(12월 27일부터).');
  assert.ok(!p.box.toString().includes('가린 글의 내용'));
  assert.equal(p.part('more').textContent, '의견 더 보기 (3개)');
  await p.press(p.part('more'));
  assert.equal(p.items().length, 8);
  assert.ok(!p.visible(p.part('more')));
});

test('스크립트: 글 남기기를 누른 뒤에만 사람 확인을 부르고, 보낸 글과 지우기 번호를 보여 줍니다', async () => {
  const p = await open();
  assert.deepEqual(p.scripts, []);
  await p.press(p.part('open'));
  assert.deepEqual(p.scripts, ['https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit']);
  assert.deepEqual([p.window.human.sitekey, p.window.human.action], [SITE_KEY, HUMAN_ACTION]);
  assert.ok(p.visible(p.part('form')) && !p.visible(p.part('open')));

  const send = () => p.press(p.part('send'));
  p.part('body').value = '짧은 글';
  await send();
  assert.equal(p.part('error').textContent, '글은 10자 이상 적어 주세요.');
  p.part('body').value = '설정에서 파일을 올리면 바로 정리됩니다.';
  await send();
  assert.match(p.part('error').textContent, /만 14세 이상/);
  p.part('agree').checked = true;
  p.part('nick').value = '운영자';
  await send();
  assert.match(p.part('error').textContent, /운영자나 회사로 보이는 별명/, '서버의 까닭을 그대로 보여 줍니다');
  p.part('nick').value = '총무 3년차';
  await send();
  assert.ok(p.visible(p.part('done')) && !p.visible(p.part('form')) && p.visible(p.part('open')));
  assert.equal(p.window.resets, 1, '증표는 한 번만 쓰므로 받아들여진 뒤에 새로 받습니다');
  const key = p.part('key').textContent;
  assert.match(key, /^[2-9A-Z]{4}(?:-[2-9A-Z]{4}){3}$/);
  await p.press(p.part('copy'));
  assert.equal(p.window.copied, key);
  // 내 화면에는 기다리는 글이 바로 보입니다.
  assert.match(p.part('mine-list').textContent, /설정에서 파일을 올리면 바로 정리됩니다\.운영자가 읽는 중입니다\. 보통 하루 안에 올립니다\./);
  // 다른 분의 화면에는 아직 없습니다.
  const other = await open({ env: p.env });
  assert.equal(other.items().length, 0);
  assert.ok(!other.visible(other.part('mine')));

  // 다시 열면 상태를 알려 주고, 번호 없이도 이 기기에서 지울 수 있습니다.
  await p.env.DB.prepare("UPDATE voices SET status = 'rejected', why = '관계없는 글'").run();
  const again = await open({ store: p.store, env: p.env });
  assert.match(again.part('mine-list').textContent, /올리지 않았습니다\. 까닭: 관계없는 글/);
  await again.press(again.act(again.part('mine-list'), '내 글 지우기'));
  assert.equal((await p.env.DB.prepare('SELECT COUNT(*) AS n FROM voices').all()).results[0].n, 0);
  assert.deepEqual(JSON.parse(p.store['trending-ko:voices:v1']).mine, []);
  assert.ok(!again.visible(again.part('mine')));
});

test('스크립트: 사람 확인을 부르지 못하면 다른 브라우저를 권하고, 증표 없이 보내지 않습니다', async () => {
  const p = await open({ turnstile: false });
  await p.press(p.part('open'));
  assert.match(p.part('error').textContent, /크롬이나 사파리 같은 다른 브라우저/);
  p.part('body').value = '설정에서 파일을 올리면 바로 정리됩니다.';
  p.part('agree').checked = true;
  const before = p.calls.length;
  await p.press(p.part('send'));
  assert.equal(p.calls.length, before);
});

test('스크립트: 공개 값(sitekey)이 없거나 글 받기를 끄면 단추 대신 안내가 나옵니다', async () => {
  const noKey = await open({ html: render({ voices: { enabled: true, turnstileSiteKey: '' } }).get(SLUG) });
  assert.ok(!noKey.visible(noKey.part('open')) && noKey.visible(noKey.part('closed')));
  const env = newEnv();
  await env.DB.prepare("UPDATE settings SET v = 'off' WHERE k = 'write'").run();
  const off = await open({ env });
  assert.ok(!off.visible(off.part('open')) && off.visible(off.part('closed')));
  for (const p of [noKey, off]) assert.ok(!p.visible(p.part('empty')), '글을 받지 않을 때는 "한 줄만 알려 주세요"도 보이지 않습니다');
});

test('스크립트: 미리보기에서는 사람 확인을 부르지 않고 보낼 수 있습니다', async () => {
  const env = { ...newEnv(), verifyHuman: async () => true };
  const p = await open({ html: render({ voices: OFF, drafts: true }).get(SLUG), env });
  await p.press(p.part('open'));
  p.part('body').value = '미리보기에서 남겨 보는 글입니다.';
  p.part('agree').checked = true;
  await p.press(p.part('send'));
  assert.ok(p.visible(p.part('done')), p.part('error').textContent);
  assert.deepEqual(p.scripts, []);
});

test('스크립트: 신고하고, 지우기 번호로 다른 기기에서 쓴 글을 지웁니다', async () => {
  const env = newEnv();
  const writer = await open({ env });
  await writer.press(writer.part('open'));
  writer.part('body').value = '설정에서 파일을 올리면 바로 정리됩니다.';
  writer.part('agree').checked = true;
  await writer.press(writer.part('send'));
  const key = writer.part('key').textContent;
  await env.DB.prepare("UPDATE voices SET status = 'shown', cleared_at = 1").run();

  const p = await open({ env, ip: '198.51.100.7' });
  const [li] = p.items();
  const panel = li.querySelector('.voice__panel');
  assert.ok(!p.visible(panel));
  await p.press(p.act(li, '신고·지우기'));
  assert.ok(p.visible(panel));
  await p.press(p.act(panel, '광고입니다'));
  assert.match(panel.textContent, /알려 주셔서 고맙습니다\. 운영자가 확인합니다\./);
  assert.equal(await env.DB.prepare('SELECT why FROM reports').first('why'), 'ad');
  const input = panel.querySelector('input');
  input.value = '2222-2222-2222-2222';
  await p.press(p.act(panel, '지우기'));
  assert.match(panel.textContent, /지우기 번호가 맞지 않습니다/);
  input.value = key.toLowerCase();
  await p.press(p.act(panel, '지우기'));
  assert.equal(p.items().length, 0);
  assert.equal(p.part('status').textContent, '글을 지웠습니다.');
});

test('스크립트: [막혔어요]는 말머리만 골라 두고, 글 쓰는 칸과 사람 확인은 [글 남기기]를 누른 뒤에만 엽니다', async () => {
  const p = await open({ observer: true });
  const jump = p.page.querySelectorAll('[data-voices-jump]');
  assert.equal(jump.length, 2);
  await p.press(jump[1]); // 의견을 불러오기 전
  await p.press(jump[1]); // 불러온 뒤
  assert.ok(p.visible(p.part('open')) && !p.visible(p.part('form')));
  assert.deepEqual(p.scripts, [], '개인정보처리방침: 누르시기 전에는 사람 확인을 불러오지 않습니다');
  await p.press(p.part('open'));
  assert.ok(p.visible(p.part('form')));
  assert.equal(p.scripts.length, 1);
  const picked = p.box.querySelectorAll('[data-voices-kind]').filter((i) => i.checked).map((i) => i.getAttribute('value'));
  assert.deepEqual(picked, ['ask']);
  assert.equal(p.part('body').getAttribute('placeholder'), '무엇이 궁금한지, 어디까지 해 보셨는지 적어 주세요.');
});

test('스크립트: 저장이 막힌 브라우저에서도 멈추지 않습니다', async () => {
  const p = await open();
  p.window.localStorage.setItem = () => {
    throw new Error('막힘');
  };
  await p.press(p.react('tried'));
  assert.equal(p.react('tried').getAttribute('aria-pressed'), 'true');
  const broken = await open({ store: { 'trending-ko:voices:v1': '{"mine":[null,{"id":5}],"reacts":7' } });
  assert.ok(broken.visible(broken.part('react')));
  // 기기 값이 깨져 있으면 새로 만듭니다. 그대로 보내면 서버가 늘 거절합니다.
  const badDevice = await open({ store: { 'trending-ko:voices:v1': '{"device":"x"}' } });
  await badDevice.press(badDevice.react('tried'));
  assert.equal(badDevice.react('tried').getAttribute('aria-pressed'), 'true');
});
