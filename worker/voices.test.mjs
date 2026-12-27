// 의견 남기기 API(worker/voices.mjs) 시험. 저장소는 node:sqlite 로 흉내 낸 것(메모리)만 쓰고, 인터넷에 나가지 않습니다.
// 진짜 Cloudflare 에서는 돌려 보지 않았습니다. 여기서 보는 것은 처리 순서와 규칙입니다.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from './index.mjs';
import { LIMITS, HUMAN_ACTION, HUMAN_CHECK_URL, ipUnit, normalizeKey, randomCode, sha256 } from './voices.mjs';
import { openPreviewD1 } from '../tools/lib/d1-preview.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE = 'https://site.example';
const SLUG = 'acme--sheet-helper';
const OTHER = 'acme--post-writer';
const ADMIN_KEY = 'k'.repeat(43);
const START = Date.parse('2026-12-27T01:00:00Z'); // 한국 시간 오전 10시
const DAY_MS = 86400000;
const BODY = '설정 메뉴에서 파일을 올리면 바로 정리됩니다.';

let env;
let nowMs;
let asked; // 사람 확인에 넘어온 증표
const realFetch = globalThis.fetch;

beforeEach(() => {
  nowMs = START;
  asked = [];
  env = {
    DB: openPreviewD1(':memory:'),
    ASSETS: {
      fetch: async (req) => {
        const { pathname, origin } = new URL(req.url);
        assert.equal(origin, SITE);
        return new Response('화면', { status: [`/tool/${SLUG}/`, `/tool/${OTHER}/`, '/'].includes(pathname) ? 200 : 404 });
      },
    },
    ADMIN_KEY,
    now: () => nowMs,
    verifyHuman: async (token) => {
      asked.push(token);
      return token === 'ok';
    },
  };
  globalThis.fetch = async (url) => {
    throw new Error(`시험에서 바깥으로 나가면 안 됩니다: ${url}`);
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
  env.DB.close();
});

/** 요청 하나. 기본은 우리 화면에서 온 JSON 요청입니다. */
async function call(method, url, body, { ip = '203.0.113.7', headers = {}, raw } = {}) {
  const h = { 'CF-Connecting-IP': ip, ...(method === 'POST' ? { Origin: SITE, 'Content-Type': 'application/json' } : {}), ...headers };
  for (const k of Object.keys(h)) if (h[k] === null) delete h[k];
  const res = await worker.fetch(new Request(SITE + url, { method, headers: h, ...(method === 'POST' ? { body: raw ?? JSON.stringify(body ?? {}) } : {}) }), env);
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, json: text.startsWith('{') ? JSON.parse(text) : null };
}
const admin = (method, url, body, opt = {}) => call(method, `/api/admin/${url}`, body, { ...opt, headers: { Origin: null, Authorization: `Bearer ${ADMIN_KEY}`, ...(opt.headers || {}) } });
const list = async (slug = SLUG) => (await call('GET', `/api/v1/tools/${slug}/voices`)).json;
const voice = (over = {}) => ({ kind: 'howto', nick: '총무 3년차', body: BODY, agree: true, human: 'ok', website: '', ...over });
const post = (over = {}, opt = {}, slug = SLUG) => call('POST', `/api/v1/tools/${slug}/voices`, voice(over), opt);
const decide = (id, to, why = '') => admin('POST', `voices/${id}/decide`, { to, why });
const report = (id, ip, why = 'ad') => call('POST', `/api/v1/voices/${id}/report`, { why }, { ip });
const react = (what, on, device = 'a'.repeat(32), opt = {}, slug = SLUG) => call('POST', `/api/v1/tools/${slug}/react`, { what, on, device }, opt);
const rows = async (sql, ...params) => (await env.DB.prepare(sql).bind(...params).all()).results;
/** 글 하나를 보내고 올립니다. */
async function shown(over = {}, opt = {}, slug = SLUG) {
  const r = (await post(over, opt, slug)).json;
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal((await decide(r.id, 'shown')).status, 200);
  return r;
}

// ---------- 나눠 보내기 ----------

test('/api/ 가 아닌 주소는 만들어 둔 파일로 보내고, 없는 /api/ 주소는 JSON 404 입니다', async () => {
  assert.equal((await call('GET', '/')).text, '화면');
  assert.equal((await call('GET', '/nope/')).status, 404);
  for (const url of ['/api/', '/api/v1/', '/api/v2/summary', '/api/v1/tools/x', `/api/v1/tools/${SLUG}/voices/extra`, '/api/admin', '/api/admin/']) {
    const r = await call('GET', url);
    assert.equal(r.status, 404, url);
    assert.equal(r.json?.ok, false, url);
  }
  for (const [method, url] of [['PUT', '/api/v1/summary'], ['POST', '/api/v1/summary'], ['DELETE', `/api/v1/tools/${SLUG}/voices`], ['GET', `/api/v1/tools/${SLUG}/react`], ['GET', '/api/v1/voices/mine']]) {
    assert.equal((await call(method, url)).status, 405, `${method} ${url}`);
  }
});

test('모든 응답에 검색 막기와 형식 지키기 머리글이 붙고, 오류도 한국어로 답합니다', async () => {
  for (const r of [await call('GET', `/api/v1/tools/${SLUG}/voices`), await call('GET', '/api/v1/summary'), await post({ kind: 'x' }), await call('GET', '/api/admin/queue'), await call('GET', '/api/none')]) {
    assert.equal(r.headers.get('X-Robots-Tag'), 'noindex');
    assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(r.headers.get('Content-Type'), 'application/json; charset=utf-8');
    assert.equal(r.headers.get('Access-Control-Allow-Origin'), null, '다른 사이트가 읽어 가게 열지 않습니다');
    if (!r.json.ok) assert.match(r.json.message, /[가-힣]/);
  }
  assert.equal((await call('GET', `/api/v1/tools/${SLUG}/voices`)).headers.get('Cache-Control'), 'public, max-age=60');
  assert.equal((await call('GET', '/api/v1/summary')).headers.get('Cache-Control'), 'public, max-age=300');
  assert.equal((await post()).headers.get('Cache-Control'), 'no-store');
});

test('저장소가 없거나 고장 나면 안쪽 사정을 드러내지 않습니다', async () => {
  const good = env.DB;
  env.DB = undefined;
  assert.equal((await call('GET', '/api/v1/summary')).status, 503);
  env.DB = { prepare: () => { throw new Error('SQLITE 비밀 사정'); } };
  const r = await call('GET', '/api/v1/summary');
  assert.equal(r.status, 500);
  assert.ok(!r.text.includes('SQLITE') && !r.text.includes('사정'));
  env.DB = good;
});

// ---------- 바꾸는 요청의 문 ----------

test('바꾸는 요청: 다른 사이트, 다른 형식, 4KB 넘는 글, 이상한 모양을 막습니다', async () => {
  const url = `/api/v1/tools/${SLUG}/voices`;
  for (const origin of ['https://evil.example', 'http://site.example', 'null', `${SITE}.evil.example`, null]) {
    assert.equal((await call('POST', url, voice(), { headers: { Origin: origin } })).status, 403, String(origin));
  }
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'application/jsonp', null]) {
    assert.equal((await call('POST', url, voice(), { headers: { 'Content-Type': type } })).status, 415, String(type));
  }
  assert.equal((await call('POST', url, voice(), { headers: { 'Content-Type': 'application/json; charset=utf-8' } })).status, 201);
  assert.equal((await call('POST', url, null, { raw: JSON.stringify({ ...voice(), pad: 'x'.repeat(4096) }) })).status, 413);
  for (const raw of ['', '{', '[]', '"글"', 'null', '5', Buffer.from([0x7b, 0xff, 0x7d])]) assert.equal((await call('POST', url, null, { raw })).status, 400);
  assert.equal((await rows('SELECT COUNT(*) AS n FROM voices'))[0].n, 1);
});

test('4KB 한도: 길이를 속여도 읽는 도중에 멈춥니다', async () => {
  let sent = 0;
  const body = new ReadableStream({
    pull(c) {
      sent++;
      if (sent > 1000) c.close();
      else c.enqueue(new Uint8Array(1024));
    },
  });
  const res = await worker.fetch(new Request(`${SITE}/api/v1/tools/${SLUG}/voices`, { method: 'POST', body, duplex: 'half', headers: { Origin: SITE, 'Content-Type': 'application/json' } }), env);
  assert.equal(res.status, 413);
  assert.ok(sent < 20, `${sent}번 읽었습니다`);
});

// ---------- 누르기 ----------

test('누르기: 한 기기 한 번, 다시 누르면 취소, 도움과 필요 없음은 하나만 켜집니다', async () => {
  assert.deepEqual((await react('tried', true)).json, { ok: true, counts: { tried: 1, helped: 0, skip: 0 } });
  assert.deepEqual((await react('tried', true)).json.counts, { tried: 1, helped: 0, skip: 0 }, '같은 기기에서 또 눌러도 한 번');
  assert.deepEqual((await react('helped', true)).json.counts, { tried: 1, helped: 1, skip: 0 });
  assert.deepEqual((await react('skip', true)).json.counts, { tried: 1, helped: 0, skip: 1 }, '필요 없음을 누르면 도움이 꺼집니다');
  assert.deepEqual((await react('helped', true)).json.counts, { tried: 1, helped: 1, skip: 0 });
  assert.deepEqual((await react('helped', true, 'b'.repeat(32))).json.counts, { tried: 1, helped: 2, skip: 0 });
  assert.deepEqual((await react('helped', false)).json.counts, { tried: 1, helped: 1, skip: 0 });
  assert.deepEqual((await react('helped', false)).json.counts, { tried: 1, helped: 1, skip: 0 });
  assert.deepEqual((await list()).counts, { tried: 1, helped: 1, skip: 0 });
  assert.deepEqual((await list(OTHER)).counts, { tried: 0, helped: 0, skip: 0 });
});

test('누르기: 없는 도구와 이상한 모양을 거절하고, 하루 60번까지입니다', async () => {
  for (const slug of ['none--none', 'x', '..--..', 'acme--%2e%2e']) assert.equal((await react('tried', true, 'a'.repeat(32), {}, slug)).status, 404, slug);
  for (const [what, on, device] of [['like', true, 'a'.repeat(32)], ['tried', 'yes', 'a'.repeat(32)], ['tried', true, 'a'.repeat(31)], ['tried', true, `${'a'.repeat(31)} `], ['tried', true, null]]) {
    assert.equal((await react(what, on, device)).status, 400);
  }
  for (let i = 0; i < LIMITS.react; i++) assert.equal((await react('tried', i % 2 === 0)).status, 200);
  assert.equal((await react('tried', true)).status, 429);
  assert.equal((await react('tried', true, 'a'.repeat(32), { ip: '203.0.113.8' })).status, 200, '다른 접속은 따로 셉니다');
  nowMs += DAY_MS;
  assert.equal((await react('tried', true)).status, 200, '다음 날에는 다시 됩니다');
});

test('누르기: 기기 값을 그대로 두지 않고, 도구마다 다른 값으로 바꿔 둡니다', async () => {
  const device = 'Device_0123456789-abcdefghijklmn';
  await react('tried', true, device);
  await react('tried', true, device, {}, OTHER);
  const saved = await rows('SELECT slug, voter, day FROM reactions');
  assert.equal(saved.length, 2);
  assert.notEqual(saved[0].voter, saved[1].voter);
  assert.ok(saved.every((r) => /^[0-9a-f]{32}$/.test(r.voter) && r.day === '2026-12-27'));
});

// ---------- 글 남기기 ----------

test('글: 보내면 기다리고, 운영자가 올린 뒤에만 보입니다', async () => {
  const r = await post();
  assert.equal(r.status, 201);
  assert.equal(r.json.status, 'waiting');
  assert.match(r.json.id, /^[2-9a-hjkmnp-tv-z]{16}$/);
  assert.match(r.json.deleteKey, /^[2-9A-HJKMNP-TV-Z]{16}$/);
  assert.deepEqual((await list()).items, []);
  assert.equal((await call('GET', '/api/v1/summary')).json.waiting, 1);
  assert.equal((await decide(r.json.id, 'shown')).json.status, 'shown');
  assert.deepEqual((await list()).items, [{ id: r.json.id, kind: 'howto', nick: '총무 3년차', body: BODY, byOperator: false, reply: '', command: false, at: START / 1000 }]);
  assert.deepEqual((await call('GET', '/api/v1/summary')).json, { ok: true, at: START / 1000, waiting: 0, tools: { [SLUG]: { tried: 0, helped: 0, skip: 0, voices: 1 } } });
});

test('글: 순서는 쓰는 법이 먼저, 그다음 새 글이고 50개까지입니다', async () => {
  const ids = {};
  for (const [name, kind] of [['a', 'tried'], ['b', 'howto'], ['c', 'ask'], ['d', 'howto'], ['e', 'skip']]) {
    nowMs += 1000;
    ids[(await shown({ kind })).id] = name;
  }
  assert.equal((await list()).items.map((i) => ids[i.id]).join(''), 'dbeca');
  for (let i = 0; i < 55; i++) {
    await env.DB.prepare("INSERT INTO voices (id, slug, kind, body, status, key_hash, created_at) VALUES (?1, ?2, 'tried', '글', 'shown', 'x', 1)").bind(`x${i}`, SLUG).run();
  }
  assert.equal((await list()).items.length, 50);
});

test('글: 태그 모양의 글은 고치지 않고 글자 그대로 JSON 으로만 나갑니다', async () => {
  const evil = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  await shown({ body: evil, nick: '<b>굵게</b>' });
  const r = await call('GET', `/api/v1/tools/${SLUG}/voices`);
  assert.equal(r.json.items[0].body, evil);
  assert.equal(r.json.items[0].nick, '<b>굵게</b>');
  assert.match(r.headers.get('Content-Type'), /^application\/json/);
});

test('글: 숨은 칸을 채운 프로그램에게는 성공처럼 답하고 저장하지 않습니다', async () => {
  const r = await post({ website: 'https://spam.example', agree: false, body: '' });
  assert.equal(r.status, 201);
  assert.equal(r.json.status, 'waiting');
  assert.ok(r.json.id && r.json.deleteKey);
  assert.equal((await rows('SELECT COUNT(*) AS n FROM voices'))[0].n, 0);
  assert.equal((await rows('SELECT COUNT(*) AS n FROM gate'))[0].n, 0);
  assert.deepEqual(asked, []);
});

test('글: 약속 표시, 글 규칙, 사람 확인 순서로 봅니다', async () => {
  for (const agree of [false, undefined, 'true', 1]) assert.deepEqual([(await post({ agree, body: '짧음' })).status, (await post({ agree })).json.code], [422, 'agree']);
  for (const [over, code] of [[{ kind: 'x' }, 'kind'], [{ body: '짧음' }, 'short'], [{ body: '가'.repeat(501) }, 'long'], [{ body: '주소는 https://example.com 입니다' }, 'url'], [{ body: '전화는 010-1234-5678 입니다' }, 'contact'], [{ nick: '운영자' }, 'nick'], [{ body: '온라인 카지노 추천합니다 정말' }, 'word']]) {
    const r = await post({ ...over, human: 'bad' });
    assert.deepEqual([r.status, r.json.code], [422, code]);
  }
  assert.deepEqual(asked, [], '글 규칙에 걸리면 사람 확인의 증표를 쓰지 않습니다');
  const r = await post({ human: 'bad' });
  assert.deepEqual([r.status, r.json.code], [403, 'human']);
  assert.equal((await rows('SELECT COUNT(*) AS n FROM voices'))[0].n, 0);
  assert.equal((await rows('SELECT COUNT(*) AS n FROM gate'))[0].n, 0, '거절한 글은 하루 한도에 넣지 않습니다');
  assert.equal((await post({}, {}, 'none--none')).status, 404);
});

test('글: 한 접속에서 하루 5개, 사이트 전체에서 하루 50개까지입니다', async () => {
  for (let i = 0; i < LIMITS.voice; i++) assert.equal((await post()).status, 201);
  const more = await post();
  assert.equal(more.status, 429);
  assert.match(more.json.message, /하루에 5개까지/);
  let n = LIMITS.voice;
  for (let i = 0; n < LIMITS.site; i++) for (let k = 0; k < LIMITS.voice && n < LIMITS.site; k++, n++) assert.equal((await post({}, { ip: `198.51.100.${i}` })).status, 201);
  const full = await post({}, { ip: '192.0.2.1' });
  assert.equal(full.status, 429);
  assert.match(full.json.message, /오늘은 의견이 많이/);
  assert.equal((await rows('SELECT COUNT(*) AS n FROM voices'))[0].n, LIMITS.site);
  // 하루는 한국 날짜로 바뀝니다(한국 자정 = UTC 15시).
  nowMs = Date.parse('2026-12-27T14:59:59Z');
  assert.equal((await post({}, { ip: '192.0.2.1' })).status, 429);
  nowMs = Date.parse('2026-12-27T15:00:00Z');
  assert.equal((await post()).status, 201);
});

test('글: 주의 표시(명령, 회사 자료)는 운영자에게만 자세히 보입니다', async () => {
  const r = await shown({ body: '검은 창에 npx some-tool 을 치고 우리 회사 문서를 넣었습니다' });
  const q = (await admin('GET', 'queue')).json.items.find((i) => i.id === r.id);
  assert.deepEqual(q.flags, ['command', 'private']);
  const item = (await list()).items[0];
  assert.equal(item.command, true);
  assert.ok(!('flags' in item) && !('why' in item) && !('key_hash' in item));
});

// ---------- 사람 확인과 비밀값 ----------

test('비밀값이 없으면 글쓰기가 저절로 닫히고, 누르기는 됩니다', async () => {
  delete env.verifyHuman;
  for (const secret of [undefined, '', '  ', 5]) {
    env.TURNSTILE_SECRET = secret;
    assert.deepEqual((await list()).open, { react: true, write: false, show: true });
    const r = await post();
    assert.deepEqual([r.status, r.json.code], [503, 'closed']);
  }
  assert.equal((await react('tried', true)).status, 200);
  env.TURNSTILE_SECRET = 'secret-value';
  assert.equal((await list()).open.write, true);
  // 설정 값으로는 확인을 건너뛰게 만들 수 없습니다(함수일 때만 씁니다).
  env.verifyHuman = 'true';
  env.TURNSTILE_SECRET = '';
  assert.equal((await post()).status, 503);
});

test('사람 확인: 성공·사이트 이름·하는 일 세 가지가 모두 맞아야 하고, 접속 주소는 보내지 않습니다', async () => {
  delete env.verifyHuman;
  env.TURNSTILE_SECRET = 'secret-value';
  const sent = [];
  let answer;
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), body: JSON.parse(init.body) });
    if (answer instanceof Error) throw answer;
    return new Response(JSON.stringify(answer));
  };
  const good = { success: true, hostname: 'site.example', action: HUMAN_ACTION };
  for (const bad of [{ ...good, success: false }, { ...good, hostname: 'evil.example' }, { ...good, action: 'login' }, { success: true }, null, new Error('답이 없음')]) {
    answer = bad;
    assert.equal((await post({ human: 'token-1' })).status, 403, JSON.stringify(bad));
  }
  for (const human of ['', undefined, 5, 'x'.repeat(2049)]) {
    const before = sent.length;
    answer = good;
    assert.equal((await post({ human })).status, 403);
    assert.equal(sent.length, before, '증표가 없으면 물어보지도 않습니다');
  }
  answer = good;
  assert.equal((await post({ human: 'token-2' })).status, 201);
  assert.deepEqual(sent.at(-1), { url: HUMAN_CHECK_URL, body: { secret: 'secret-value', response: 'token-2' } });
});

// ---------- 스위치 ----------

test('스위치 세 개: 글 보이기, 누르기, 글 받기를 따로 끕니다', async () => {
  await shown();
  await react('tried', true);
  assert.equal((await admin('POST', 'switch', { k: 'write', v: 'off' })).status, 200);
  assert.equal((await post()).status, 503);
  assert.equal((await list()).items.length, 1);
  await admin('POST', 'switch', { k: 'react', v: 'off' });
  assert.equal((await react('tried', false)).status, 503);
  await admin('POST', 'switch', { k: 'show', v: 'off' });
  const off = await list();
  assert.deepEqual([off.items, off.open], [[], { react: false, write: false, show: false }]);
  assert.deepEqual((await call('GET', '/api/v1/summary')).json.tools[SLUG], { tried: 1, helped: 0, skip: 0, voices: 0 });
  for (const body of [{ k: 'purged_on', v: 'on' }, { k: 'show', v: 'maybe' }, {}]) assert.equal((await admin('POST', 'switch', body)).status, 400);
  for (const k of ['write', 'react', 'show']) await admin('POST', 'switch', { k, v: 'on' });
  assert.equal((await list()).items.length, 1);
});

// ---------- 지우기 번호 ----------

test('지우기 번호: 바꾼 값만 저장하고, 소문자와 붙임표를 섞어도 받습니다', async () => {
  const r = await shown();
  const [saved] = await rows('SELECT * FROM voices WHERE id = ?1', r.id);
  assert.equal(saved.key_hash, await sha256(`${r.id}|${r.deleteKey}`));
  assert.ok(!JSON.stringify(saved).includes(r.deleteKey));
  const del = (deleteKey, id = r.id, opt) => call('POST', `/api/v1/voices/${id}/delete`, { deleteKey }, opt);
  assert.equal((await del('짧은번호')).status, 400);
  const wrong = await del(randomCode());
  assert.deepEqual([wrong.status, wrong.json.code], [403, 'wrong-key']);
  assert.equal((await list()).items.length, 1);
  assert.equal((await del(r.deleteKey, 'nope')).status, 404);
  const typed = ` ${r.deleteKey.toLowerCase().match(/.{4}/g).join('-')} `;
  assert.equal((await del(typed)).status, 200);
  assert.deepEqual((await list()).items, []);
  assert.equal((await rows('SELECT COUNT(*) AS n FROM voices'))[0].n, 0, '자리만 남기지 않고 지웁니다');
  assert.equal((await del(typed)).status, 404);
  const [log] = await rows("SELECT * FROM mod_log WHERE act = 'erase'");
  assert.equal(log.voice_id, r.id);
  assert.ok(!JSON.stringify(log).includes(BODY), '처리 기록에 글 내용은 없습니다');
});

test('지우기: 글 받기를 꺼 두어도 되고, 하루 20번까지만 시도합니다', async () => {
  const r = await shown();
  await admin('POST', 'switch', { k: 'write', v: 'off' });
  const del = (deleteKey, ip) => call('POST', `/api/v1/voices/${r.id}/delete`, { deleteKey }, { ip });
  for (let i = 0; i < LIMITS.erase; i++) assert.equal((await del(randomCode())).status, 403);
  assert.equal((await del(r.deleteKey)).status, 429);
  assert.equal((await del(r.deleteKey, '203.0.113.9')).status, 200);
});

test('내 글 상태: 번호가 맞는 글만 알려 주고, 10개까지입니다', async () => {
  const a = (await post()).json;
  const b = (await post()).json;
  await decide(b.id, 'rejected', '확인하기 어려운 명령');
  const mine = (items) => call('POST', '/api/v1/voices/mine', { items });
  const r = await mine([{ id: a.id, deleteKey: a.deleteKey }, { id: b.id, deleteKey: b.deleteKey }, { id: a.id, deleteKey: b.deleteKey }, { id: 'nope', deleteKey: a.deleteKey }, null]);
  assert.deepEqual(r.json.items, [
    { id: a.id, status: 'waiting', why: '' },
    { id: b.id, status: 'rejected', why: '확인하기 어려운 명령' },
    { id: a.id, status: 'gone', why: '' },
    { id: 'nope', status: 'gone', why: '' },
    { id: '', status: 'gone', why: '' },
  ]);
  assert.equal((await mine(Array(11).fill({}))).status, 400);
  assert.equal((await mine('x')).status, 400);
});

// ---------- 신고 ----------

test('신고: 서로 다른 접속 3곳이면 저절로 가리고, 다시 올리면 0부터 셉니다', async () => {
  const r = await shown();
  assert.equal((await report(r.id, '198.51.100.1')).json.held, false);
  assert.equal((await report(r.id, '198.51.100.1')).json.held, false, '같은 접속은 하루 한 번만 셉니다');
  assert.equal((await report(r.id, '198.51.100.2', 'private')).json.held, false);
  assert.equal((await list()).items[0].held, undefined);
  assert.equal((await report(r.id, '198.51.100.3')).json.held, true);
  assert.deepEqual((await list()).items, [{ id: r.id, held: true, at: START / 1000 }], '가린 자리에는 내용과 별명이 없습니다');
  assert.equal((await call('GET', '/api/v1/summary')).json.tools[SLUG], undefined);
  const q = (await admin('GET', 'queue')).json.items[0];
  assert.deepEqual([q.status, q.reports, q.holdUntil], ['held', { ad: 2, private: 1 }, START / 1000 + 30 * 86400]);
  assert.equal((await report(r.id, '198.51.100.4')).status, 404);

  assert.equal((await decide(r.id, 'shown')).status, 200);
  assert.equal((await list()).items[0].body, BODY);
  await report(r.id, '198.51.100.4');
  await report(r.id, '198.51.100.5');
  assert.equal((await list()).items[0].body, BODY, '되돌린 뒤에는 0부터 셉니다');
  assert.deepEqual((await rows('SELECT act FROM mod_log ORDER BY id')).map((x) => x.act), ['show', 'auto-hold', 'restore']);
});

test('신고: 까닭이 이상하거나 기다리는 글이면 받지 않고, 하루 10번까지입니다', async () => {
  const waiting = (await post()).json;
  assert.equal((await report(waiting.id, '198.51.100.1')).status, 404, '아직 보이지 않는 글');
  const r = await shown();
  assert.equal((await report(r.id, '198.51.100.1', 'hate')).status, 400);
  for (let i = 0; i < LIMITS.report; i++) assert.equal((await report(r.id, '198.51.100.9')).status, 200);
  assert.equal((await report(r.id, '198.51.100.9')).status, 429);
});

// ---------- 기간이 지난 것 지우기 ----------

test('기간: 기다리는 글·올리지 않은 글 14일, 가린 글 30일, 올린 글 3년 뒤에 지웁니다', async () => {
  const ids = {};
  for (const name of ['waiting', 'rejected', 'held', 'shown']) ids[name] = (await post({}, { ip: `203.0.113.${name.length}` })).json.id;
  for (const name of ['rejected', 'held', 'shown']) await decide(ids[name], name);
  await react('tried', true);
  const left = async () => (await rows('SELECT id FROM voices')).map((r) => Object.keys(ids).find((k) => ids[k] === r.id)).sort().join(' ');
  const visit = async (days) => {
    nowMs = START + days * DAY_MS;
    return (await call('GET', '/api/v1/summary')).json;
  };
  await visit(13);
  assert.equal(await left(), 'held rejected shown waiting');
  await visit(15);
  assert.equal(await left(), 'held shown');
  await visit(29);
  assert.equal(await left(), 'held shown');
  await visit(31);
  assert.equal(await left(), 'shown');
  assert.equal((await visit(1094)).tools[SLUG].voices, 1);
  const last = await visit(1097);
  assert.equal(await left(), '');
  assert.deepEqual(last.tools[SLUG], { tried: 1, helped: 0, skip: 0, voices: 0 }, '숫자도 함께 맞춥니다. 누르기는 남습니다');
  assert.deepEqual((await rows("SELECT DISTINCT act FROM mod_log")).map((r) => r.act), ['expire'], '180일이 지난 처리 기록도 지웁니다');
});

test('기간: 하루에 한 번만 치우고, 하루 한도용 값과 소금은 날이 바뀌면 지웁니다(길어도 이틀)', async () => {
  nowMs = Date.parse('2026-12-26T15:00:01Z'); // 한국 시간으로 막 0시를 넘긴 때. 가장 오래 남는 경우입니다.
  await post();
  await call('GET', '/api/v1/summary');
  await env.DB.prepare("INSERT INTO gate (day, act, tag, n) VALUES ('2026-01-01', 'voice', 'x', 1)").run();
  await call('GET', '/api/v1/summary');
  assert.equal((await rows("SELECT COUNT(*) AS n FROM gate WHERE day = '2026-01-01'"))[0].n, 1, '그날 두 번째부터는 치우지 않습니다');
  assert.equal((await rows('SELECT COUNT(*) AS n FROM salts'))[0].n, 1, '그날 것은 하루 한도를 세느라 둡니다');
  nowMs = Date.parse('2026-12-27T20:41:00Z'); // 다음 날 새벽의 자동 실행
  await call('GET', '/api/v1/summary');
  assert.equal((await rows('SELECT COUNT(*) AS n FROM gate'))[0].n, 0, '이틀을 넘겨 두지 않습니다');
  assert.equal((await rows('SELECT COUNT(*) AS n FROM salts'))[0].n, 0);
  await post();
  nowMs += DAY_MS;
  await admin('GET', 'queue');
  assert.equal((await rows('SELECT COUNT(*) AS n FROM gate'))[0].n, 0, '검수실을 열어도 치웁니다');
  // 매일 자동 실행이 멈춰 있어도, 그날 처음 누가 무언가를 남기면 치웁니다.
  await env.DB.prepare("INSERT INTO gate (day, act, tag, n) VALUES ('2026-01-01', 'voice', 'x', 1)").run();
  nowMs += DAY_MS;
  await react('tried', true);
  assert.deepEqual((await rows('SELECT DISTINCT day FROM gate')).map((r) => r.day), ['2026-12-30']);
});

test('기간: 자정에 걸친 요청도 멈추지 않습니다', async () => {
  // 첫 시각은 23시 59분, 그 뒤로는 다음 날입니다. 소금을 만들자마자 치워지는 경우입니다.
  const night = Date.parse('2026-12-27T14:59:59.999Z');
  let first = true;
  env.now = () => (first ? ((first = false), night) : night + 5);
  assert.equal((await react('tried', true)).status, 200);
  assert.equal((await list()).counts.tried, 1);
});

// ---------- 접속 주소 ----------

test('접속 주소 원문은 저장소 어디에도 없고, 날마다 다른 값이 됩니다', async () => {
  const ip = '203.0.113.77';
  const v6 = '2001:db8:1234:5678:9abc:def0:1234:5678';
  const r = await shown({}, { ip });
  await post({}, { ip: v6 });
  await react('tried', true, 'a'.repeat(32), { ip });
  await report(r.id, ip);
  await call('POST', `/api/v1/voices/${r.id}/delete`, { deleteKey: randomCode() }, { ip });
  const tag1 = (await rows("SELECT tag FROM gate WHERE act = 'voice' AND day = '2026-12-27' ORDER BY n"))[0].tag;
  nowMs += DAY_MS;
  await post({}, { ip });
  const dump = [];
  for (const { name } of await rows("SELECT name FROM sqlite_master WHERE type = 'table'")) dump.push(name, JSON.stringify(await rows(`SELECT * FROM ${name}`)));
  const text = dump.join('\n');
  for (const bad of [ip, v6, '203.0.113', '2001:db8', '9abc', 'Mozilla']) assert.ok(!text.includes(bad), bad);
  const days = await rows("SELECT day, tag FROM gate WHERE act = 'voice'");
  assert.ok(days.every((d) => /^[0-9a-f]{32}$/.test(d.tag)));
  assert.ok(!days.some((d) => d.day === '2026-12-28' && d.tag === tag1), '날이 바뀌면 같은 접속도 다른 값');
});

test('접속 주소 단위: IPv6 는 앞 64비트만 보고, IPv4 를 감싼 것은 IPv4 로 봅니다', () => {
  assert.equal(ipUnit('203.0.113.7'), '203.0.113.7');
  assert.equal(ipUnit('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(ipUnit('2001:db8:1:2:3:4:5:6'), ipUnit('2001:0DB8:0001:0002:ffff::1'));
  assert.notEqual(ipUnit('2001:db8:1:2::1'), ipUnit('2001:db8:1:3::1'));
  assert.equal(ipUnit('2001:db8::1'), '2001:db8:0:0');
  assert.equal(ipUnit('::1'), '0:0:0:0');
  assert.equal(ipUnit(null), 'unknown');
});

// ---------- 운영자 주소 ----------

test('운영자 주소: 열쇠가 없거나 틀리거나 브라우저에서 온 요청이면 없는 주소(404)입니다', async () => {
  const id = (await post()).json.id;
  const tries = [
    ['GET', 'queue'],
    ['GET', 'export'],
    ['POST', `voices/${id}/decide`, { to: 'shown' }],
    ['POST', `voices/${id}/reply`, { text: '답' }],
    ['POST', 'voices', { slug: SLUG, kind: 'howto', body: '글' }],
    ['POST', 'switch', { k: 'show', v: 'off' }],
  ];
  const none = (await call('GET', '/api/none')).text;
  for (const [method, url, body] of tries) {
    for (const headers of [{ Authorization: null }, { Authorization: 'Bearer ' }, { Authorization: `Bearer ${'x'.repeat(43)}` }, { Authorization: ADMIN_KEY }, { Origin: SITE }]) {
      const r = await admin(method, url, body, { headers });
      assert.equal(r.status, 404, `${method} ${url} ${JSON.stringify(headers)}`);
      assert.equal(r.text, none, '없는 주소와 똑같이 답합니다');
    }
  }
  for (const key of [undefined, '', 'short', 'k'.repeat(31)]) {
    env.ADMIN_KEY = key;
    assert.equal((await admin('GET', 'queue', null, { headers: { Authorization: `Bearer ${key}` } })).status, 404, `서버의 열쇠가 ${key}`);
  }
  env.ADMIN_KEY = ADMIN_KEY;
  assert.equal((await admin('GET', 'queue')).json.items[0].status, 'waiting');
  assert.equal((await admin('GET', 'nope')).status, 404);
});

test('정하기: 올리기·올리지 않기·가리기·지우기, 가린 기간은 늘어나지 않습니다', async () => {
  const r = (await post()).json;
  assert.equal((await decide(r.id, 'publish')).status, 400);
  assert.equal((await decide('2'.repeat(16), 'shown')).status, 404);
  await decide(r.id, 'held', '확인 중');
  assert.deepEqual((await list()).items, [], '한 번도 올린 적이 없는 글은 가렸다는 표시도 남기지 않습니다');
  await decide(r.id, 'shown');
  await decide(r.id, 'held', '권리 침해 요청');
  assert.deepEqual((await list()).items, [{ id: r.id, held: true, at: START / 1000 }]);
  nowMs += 5 * DAY_MS;
  await decide(r.id, 'held', '권리 침해 요청');
  const [row] = await rows('SELECT hold_until, decided_at FROM voices');
  assert.deepEqual(row, { hold_until: START / 1000 + 30 * 86400, decided_at: START / 1000 });
  await decide(r.id, 'rejected', '관계없는 글');
  assert.deepEqual((await list()).items, []);
  await decide(r.id, 'shown');
  assert.equal((await list()).items.length, 1);
  assert.equal((await decide(r.id, 'erase', '삭제 요청')).json.status, 'gone');
  assert.equal((await rows('SELECT COUNT(*) AS n FROM voices'))[0].n, 0);
  assert.deepEqual((await rows('SELECT act, why FROM mod_log ORDER BY id')).map((x) => `${x.act}:${x.why}`), ['hold:확인 중', 'restore:', 'hold:권리 침해 요청', 'hold:권리 침해 요청', 'reject:관계없는 글', 'show:', 'erase:삭제 요청']);
});

test('목록: 신고가 있는 글은 최근 200개 밖이어도 운영자에게 보입니다', async () => {
  const add = (id, at) =>
    env.DB.prepare("INSERT INTO voices (id, slug, kind, body, status, key_hash, created_at, cleared_at) VALUES (?1, ?2, 'tried', '글', 'shown', 'x', ?3, ?3)").bind(id, SLUG, at);
  const now = START / 1000;
  const code = (i) => 'a'.repeat(14) + '23456789abcdefghjkmnp'[Math.floor(i / 20)] + '23456789abcdefghjkmnp'[i % 20];
  await env.DB.batch(Array.from({ length: 205 }, (_, i) => add(code(i), now - 100 - i)));
  const [reported, old] = [code(204), code(203)];
  assert.equal((await report(reported, '198.51.100.1')).status, 200);
  const { items } = (await admin('GET', 'queue')).json;
  assert.equal(items.length, 201, '한 글이 두 번 나오지 않습니다');
  assert.deepEqual(items.find((i) => i.id === reported).reports, { ad: 1 });
  assert.ok(!items.some((i) => i.id === old), '신고가 없는 오래된 글은 빠집니다');
});

test('답글과 운영자 글: 답글이 함께 보이고, 운영자 글에는 표시가 붙습니다', async () => {
  const r = await shown({ kind: 'ask' });
  assert.equal((await admin('POST', `voices/${r.id}/reply`, { text: ' 알아 둘 점에 적었습니다.\u200B ' })).status, 200);
  assert.equal((await list()).items[0].reply, '알아 둘 점에 적었습니다.');
  assert.equal((await admin('POST', `voices/${r.id}/reply`, { text: '가'.repeat(501) })).status, 422);
  assert.equal((await admin('POST', `voices/${r.id}/reply`, {})).status, 422);
  assert.equal((await admin('POST', 'voices/nope/reply', { text: '답' })).status, 404);
  const mine = await admin('POST', 'voices', { slug: SLUG, kind: 'howto', body: '직접 해 봤습니다.' });
  assert.equal(mine.status, 201);
  const first = (await list()).items[0];
  assert.deepEqual([first.id, first.byOperator, first.body], [mine.json.id, true, '직접 해 봤습니다.']);
  assert.equal((await admin('POST', 'voices', { slug: 'none--none', kind: 'howto', body: '글' })).status, 404);
  assert.equal((await admin('POST', 'voices', { slug: SLUG, kind: 'x', body: '글' })).status, 422);
  assert.equal((await admin('POST', 'voices', { slug: SLUG, kind: 'ask', body: ' ' })).status, 422);
});

test('사본: 지우기 번호의 바꾼 값과 신고한 곳의 값은 들어 있지 않습니다', async () => {
  const r = await shown();
  await report(r.id, '198.51.100.1');
  const [{ key_hash }] = await rows('SELECT key_hash FROM voices');
  const [{ tag }] = await rows('SELECT tag FROM reports');
  const out = await admin('GET', 'export');
  assert.equal(out.json.voices[0].body, BODY);
  assert.equal(out.json.tallies[0].voices, 1);
  assert.equal(out.json.log[0].act, 'show');
  assert.ok(!out.text.includes(key_hash) && !out.text.includes(tag));
});

// ---------- 그 밖 ----------

test('무작위 번호: 헷갈리는 글자가 없고, 번호 모양이 아니면 빈 글을 돌려줍니다', () => {
  const seen = new Set();
  for (let i = 0; i < 300; i++) seen.add(randomCode());
  assert.equal(seen.size, 300);
  assert.ok(![...seen].join('').match(/[01ILOU]/));
  assert.equal(new Set([...seen].join('')).size, 30, '서른 글자가 모두 나옵니다');
  assert.equal(normalizeKey('abcd-efgh-jkmn-pqrs'), 'ABCDEFGHJKMNPQRS');
  for (const bad of ['', null, 5, 'abcd', 'abcd-efgh-jkmn-pqr0', 'a'.repeat(100)]) assert.equal(normalizeKey(bad), '');
});

test('Cloudflare 에서 도는 파일은 node: 부품과 바깥 꾸러미를 부르지 않습니다', () => {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const code = fs.readFileSync(file, 'utf8');
    for (const m of code.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      assert.match(m[1], /^\.\.?\//, `${path.basename(file)}: ${m[1]}`);
      walk(path.resolve(path.dirname(file), m[1]));
    }
    assert.ok(!/\b(?:process|Buffer|require|__dirname)\b\s*[.(]/.test(code), `${path.basename(file)}: Node 에만 있는 것을 씁니다`);
  };
  walk(path.join(HERE, 'index.mjs'));
  assert.deepEqual([...seen].map((f) => path.basename(f)).sort(), ['index.mjs', 'kst.mjs', 'slug.mjs', 'voices.mjs', 'words.mjs']);
});

test('저장소 흉내: D1 에서 안 되는 것은 여기서도 안 되고, 묶음은 하나가 틀리면 모두 되돌립니다', async () => {
  await assert.rejects(env.DB.prepare('BEGIN').run(), /batch/);
  assert.throws(() => env.DB.prepare('SELECT ?1').bind(undefined), /넣을 수 없는 값/);
  assert.throws(() => env.DB.prepare('SELECT ?1').bind(...Array(101).fill(1)), /100개/);
  const add = (k) => env.DB.prepare("INSERT INTO settings (k, v) VALUES (?1, 'x')").bind(k);
  await assert.rejects(env.DB.batch([add('new'), add('show')]));
  assert.equal((await rows("SELECT COUNT(*) AS n FROM settings WHERE k = 'new'"))[0].n, 0);
});
