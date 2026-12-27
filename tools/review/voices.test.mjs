// 검수실의 의견 부품(voices.mjs)과 서버 갈래(/api/voices…) 시험. 임시 폴더와 가짜 인터넷만 씁니다. 진짜 클립보드도 건드리지 않습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createReviewServer } from './server.mjs';
import { createVoiceDesk, defaultKeyFile, isInside } from './voices.mjs';
import { openPreviewD1 } from '../lib/d1-preview.mjs';
import { FIXED_NOW, httpRequest } from './testkit.mjs';

const TOKEN = 'voices-test-token';
const ID = 'a'.repeat(16);
const SITE = { url: 'https://site.example', voices: { enabled: true, turnstileSiteKey: '' } };

function setup(t, over = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-desk-'));
  const s = { dir, copied: [], calls: [], opened: [], keyFile: path.join(dir, 'app', 'voice-admin.json'), dbFile: path.join(dir, 'v.sqlite'), site: SITE, answer: null };
  // 열어 둔 파일이 있으면 Windows 에서는 폴더를 지울 수 없어, 닫고 나서 지웁니다.
  t.after(() => {
    for (const db of s.opened) db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  s.desk = createVoiceDesk({
    site: () => s.site,
    dbFile: s.dbFile,
    keyFile: s.keyFile,
    keepOut: [path.join(dir, 'repo')],
    copy: async (text) => (s.copied.push(text), true),
    fetchImpl: async (url, init) => {
      s.calls.push([url, init]);
      if (s.answer instanceof Error) throw s.answer;
      return s.answer;
    },
    now: FIXED_NOW,
    ...over,
  });
  return s;
}
const reply = (data, status = 200) => new Response(typeof data === 'string' ? data : JSON.stringify(data), { status });

test('열쇠: 저장소와 OneDrive 밖에만 적고, 값은 돌려주지 않습니다', async (t) => {
  const s = setup(t);
  assert.equal((await s.desk.useKey({ act: 'copy' })).code, 'no-key');
  const made = await s.desk.useKey({ act: 'make' });
  assert.equal(made.ok, true);
  const saved = JSON.parse(fs.readFileSync(s.keyFile, 'utf8'));
  assert.match(saved.key, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(s.copied, [saved.key]);
  assert.ok(!JSON.stringify(made).includes(saved.key));
  assert.deepEqual(made.key, { made: true, madeAtHuman: '12월 27일 (일) 오전 10:00' });
  // 이미 있으면 그냥 덮지 않습니다.
  assert.equal((await s.desk.useKey({ act: 'make' })).code, 'conflict');
  assert.equal(JSON.parse(fs.readFileSync(s.keyFile, 'utf8')).key, saved.key);
  await s.desk.useKey({ act: 'make', replace: true });
  assert.notEqual(JSON.parse(fs.readFileSync(s.keyFile, 'utf8')).key, saved.key);
  assert.equal((await s.desk.useKey({ act: 'show' })).code, 'bad-input');

  for (const keyFile of ['', path.join(s.dir, 'repo', 'x', 'voice-admin.json')]) {
    const bad = setup(t, { keyFile, keepOut: [path.join(s.dir, 'repo')] });
    assert.equal((await bad.desk.useKey({ act: 'make' })).code, 'bad-place');
    assert.deepEqual(bad.copied, []);
  }
  const noClip = setup(t, { copy: async () => false });
  const r = await noClip.desk.useKey({ act: 'make' });
  assert.deepEqual([r.ok, r.copied], [true, false]);
  assert.match(r.message, /복사하지 못했습니다/);
});

test('열쇠 자리: LOCALAPPDATA 아래이고, 폴더 안인지 바르게 봅니다', () => {
  assert.equal(defaultKeyFile({}), '');
  assert.equal(defaultKeyFile({ LOCALAPPDATA: os.tmpdir() }), path.join(os.tmpdir(), 'trending-ko', 'voice-admin.json'));
  const base = path.join(os.tmpdir(), 'site');
  assert.equal(isInside(path.join(base, 'a.json'), [base]), true);
  assert.equal(isInside(path.join(base, '..a.json'), [base]), true);
  assert.equal(isInside(path.join(`${base}-2`, 'a.json'), [base]), false);
  assert.equal(isInside(path.join(os.tmpdir(), 'a.json'), [base, undefined, '']), false);
  if (process.platform === 'win32') assert.equal(isInside(path.join(base.toUpperCase(), 'a.json'), [base]), true);
});

test('공개 사이트: 열쇠는 우리 사이트로만 가고, 다른 주소로 따라가지 않습니다', async (t) => {
  const s = setup(t);
  assert.equal((await s.desk.list('public')).code, 'no-key');
  assert.equal(s.calls.length, 0);
  await s.desk.useKey({ act: 'make' });
  s.answer = reply({ ok: true, at: 1, switches: { show: true, react: true, write: false }, canWrite: true, items: [] });
  const r = await s.desk.list('public');
  assert.equal(r.ok, true);
  const [url, init] = s.calls[0];
  assert.equal(url, 'https://site.example/api/admin/queue');
  assert.equal(init.headers.Authorization, `Bearer ${s.copied[0]}`);
  assert.equal(init.redirect, 'error');
  assert.ok(!('Origin' in init.headers));
  assert.ok(!JSON.stringify(r).includes(s.copied[0]));

  s.answer = reply({ ok: true, status: 'shown' });
  await s.desk.decide({ where: 'public', id: ID, to: 'shown', why: 3 });
  assert.equal(s.calls[1][0], `https://site.example/api/admin/voices/${ID}/decide`);
  assert.deepEqual(JSON.parse(s.calls[1][1].body), { to: 'shown', why: '' });

  // 글 번호로 다른 주소를 만들 수 없습니다.
  for (const id of ['../switch', 'A'.repeat(16), '', null, `${'a'.repeat(16)}/x`]) assert.equal((await s.desk.decide({ where: 'public', id, to: 'erase' })).code, 'bad-input');
  assert.equal(s.calls.length, 2);

  for (const url of ['http://localhost:4321', 'http://site.example', '']) {
    s.site = { url };
    assert.equal((await s.desk.list('public')).code, 'no-site', url);
  }
  assert.equal(s.calls.length, 2, '열쇠를 보내지 않았습니다');
});

test('공개 사이트: 무엇이 잘못됐는지 사람이 알 수 있게 알립니다', async (t) => {
  const s = setup(t);
  await s.desk.useKey({ act: 'make' });
  const code = async (answer) => ((s.answer = answer), (await s.desk.list('public')).code);
  assert.equal(await code(new Error('끊김')), 'offline');
  assert.equal(await code(reply('<!doctype html>', 404)), 'not-deployed');
  assert.equal(await code(reply({ ok: false, code: 'not-found' }, 404)), 'wrong-key');
  assert.equal(await code(reply({ ok: false, code: 'not-ready', message: '아직' }, 503)), 'not-ready');
  assert.equal(await code(reply({ ok: true })), 'bad-response');
});

test('이 PC 미리보기: 인터넷에 나가지 않고, 정해야 할 글을 앞에 놓습니다', async (t) => {
  const s = setup(t);
  const DB = openPreviewD1(s.dbFile);
  s.opened.push(DB);
  const now = FIXED_NOW().getTime() / 1000;
  const add = (c, status, at) =>
    DB.prepare('INSERT INTO voices (id, slug, kind, body, status, key_hash, created_at, hold_until) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)')
      .bind(c.repeat(16), 'a--one', 'ask', `글 ${c}`, status, 'hash-value', at, status === 'held' ? now + 86400 : null)
      .run();
  await add('b', 'shown', now - 10);
  await add('c', 'waiting', now - 20);
  await add('d', 'waiting', now - 30);
  await add('e', 'rejected', now - 40);
  await add('f', 'held', now - 50);
  await add('g', 'shown', now - 60);
  await DB.prepare("INSERT INTO reports (voice_id, tag, why, created_at) VALUES (?1, 'x', 'ad', 1)").bind('g'.repeat(16)).run();
  const r = await s.desk.list('local');
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(r.items.map((i) => i.id[0]), ['f', 'd', 'c', 'e', 'g', 'b']);
  assert.equal(r.waiting, 2);
  assert.equal(r.items[1].goneAtHuman, '1월 10일 (일) 오전 9:59');
  assert.equal(r.items[1].page, 'http://localhost:4321/tool/a--one/#voices');
  assert.ok(!JSON.stringify(r).includes('hash-value'));
  assert.equal(s.calls.length, 0);
  assert.equal((await s.desk.list('elsewhere')).code, 'bad-input');
  // 오래전에 올린 글을 내리면 두는 기간이 이미 지나 있습니다. 지난 날짜를 적지 않고 따로 알립니다.
  assert.equal(r.items.some((i) => i.overdue), false);
  assert.equal((await s.desk.decide({ where: 'local', id: 'h'.repeat(16), to: 'held' })).code, 'gone');
  await add('h', 'shown', now - 20 * 86400);
  for (const to of ['held', 'rejected']) assert.equal((await s.desk.decide({ where: 'local', id: 'h'.repeat(16), to })).ok, true);
  const old = (await s.desk.list('local')).items.find((i) => i.id[0] === 'h');
  assert.deepEqual([old.status, old.goneAtHuman, old.overdue], ['rejected', '', true]);
  assert.equal((await s.desk.decide({ where: 'local', id: 'c'.repeat(16), to: 'nope' })).ok, false);
});

test('이 PC 미리보기: 의견 파일이 깨져 있으면 무엇을 지울지 알려 주고, 그 파일을 붙잡고 있지 않습니다', async (t) => {
  const s = setup(t);
  fs.writeFileSync(s.dbFile, '저장 파일이 아닙니다. '.repeat(300));
  const r = await s.desk.list('local');
  assert.equal(r.code, 'broken-file');
  assert.match(r.message, /v\.sqlite/);
  fs.rmSync(s.dbFile); // 열린 채로 남아 있으면 Windows 에서는 여기서 멈춥니다.
  assert.equal((await s.desk.list('local')).ok, true, '지우면 처음부터 다시 시작합니다');
});

test('검수실 서버: 의견 주소도 확인 값과 Origin 이 맞아야 받습니다', async (t) => {
  const s = setup(t);
  const review = createReviewServer({ actions: {}, token: TOKEN, preview: { status: () => ({}), request: () => {} }, voices: s.desk });
  const { port } = await review.listen(0);
  t.after(() => review.close());
  const get = (headers) => httpRequest(port, { url: '/api/voices?where=local', headers });
  assert.equal((await get({})).status, 403);
  assert.equal((await get({ 'X-Review-Token': TOKEN, Origin: 'https://evil.example' })).status, 403);
  const ok = await get({ 'X-Review-Token': TOKEN });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json.items, []);

  const good = { 'X-Review-Token': TOKEN, Origin: `http://localhost:${port}`, 'Content-Type': 'application/json' };
  const post = (what, body, headers) => httpRequest(port, { method: 'POST', url: `/api/voices/${what}`, body, headers: { ...good, ...headers } });
  for (const headers of [{ 'X-Review-Token': 'x' }, { Origin: undefined }, { Origin: 'https://evil.example' }]) assert.equal((await post('key', { act: 'make' }, headers)).status, 403);
  assert.ok(!fs.existsSync(s.keyFile));
  assert.equal((await post('switch', { where: 'local', k: 'write', v: 'off' })).status, 200);
  assert.equal((await get({ 'X-Review-Token': TOKEN })).json.switches.write, false);
  assert.equal((await post('decide', { where: 'local', id: ID, to: 'shown' })).json.code, 'gone');
  const key = await post('key', { act: 'make' });
  assert.equal(key.json.ok, true);
  assert.ok(!key.text.includes(s.copied[0]), '열쇠 값은 화면으로 가지 않습니다');
  assert.equal((await post('key', { act: 'make' })).status, 409);
});
