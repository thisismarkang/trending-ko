// 의견 숫자 모아 넣기(pipeline/voices/pull.mjs) 시험. 임시 폴더와 가짜 답만 쓰고, 인터넷에 나가지 않습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main, publicOrigin } from './pull.mjs';
import { handleApi } from '../../worker/voices.mjs';
import { openPreviewD1 } from '../../tools/lib/d1-preview.mjs';

const NOW = new Date('2026-12-27T00:00:00Z');

function setup(t, { site = { url: 'https://site.example', voices: { enabled: true, turnstileSiteKey: '' } }, old = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'voices-pull-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dirs = { config: path.join(root, 'config'), data: path.join(root, 'data') };
  fs.mkdirSync(dirs.config, { recursive: true });
  fs.writeFileSync(path.join(dirs.config, 'site.json'), typeof site === 'string' ? site : JSON.stringify(site));
  const file = path.join(dirs.data, 'voices', 'summary.json');
  if (old) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, old);
  }
  const calls = [];
  const lines = [];
  const run = (answer, argv = []) =>
    main(argv, {
      dirs,
      now: NOW,
      log: (l) => lines.push(l),
      fetch: async (url, init) => {
        calls.push([url, init]);
        if (answer instanceof Error) throw answer;
        return answer instanceof Response ? answer : new Response(JSON.stringify(answer));
      },
    });
  return { file, calls, lines, run, read: () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null) };
}
const GOOD = { ok: true, at: 1, waiting: 2, tools: { 'b--two': { tried: 0, helped: 0, skip: 1, voices: 0 }, 'a--one': { tried: 12, helped: 5, skip: 1, voices: 3, extra: '글' }, 'c--zero': { tried: 0, helped: 0, skip: 0, voices: 0 } } };

test('숫자만 이름 순서로 적고, 0뿐인 도구는 뺍니다', async (t) => {
  const s = setup(t);
  const r = await s.run(GOOD);
  assert.equal(r.ok, true);
  assert.match(r.summary, /도구 2개, 기다리는 의견 2건/);
  assert.deepEqual(JSON.parse(s.read()), {
    updatedAt: '2026-12-27T09:00:00+09:00',
    waiting: 2,
    tools: { 'a--one': { tried: 12, helped: 5, skip: 1, voices: 3 }, 'b--two': { tried: 0, helped: 0, skip: 1, voices: 0 } },
  });
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0][0], 'https://site.example/api/v1/summary');
  assert.equal(s.calls[0][1].redirect, 'error', '다른 사이트로 넘어가지 않습니다');
  assert.ok(!('Authorization' in s.calls[0][1].headers), '열쇠를 보내지 않습니다');
});

test('실패하면 어제 파일을 한 글자도 바꾸지 않습니다', async (t) => {
  const old = '{"updatedAt":"어제","tools":{}}';
  const s = setup(t, { old });
  const bad = [
    new Error('끊김'),
    new Response('점검 중', { status: 503 }),
    new Response('<html>', { status: 200 }),
    { ok: false },
    { ...GOOD, waiting: '2' },
    { ...GOOD, tools: [] },
    { ...GOOD, tools: { '../x': GOOD.tools['a--one'] } },
    { ...GOOD, tools: { 'a--one': { ...GOOD.tools['a--one'], tried: -1 } } },
    { ...GOOD, tools: { 'a--one': { ...GOOD.tools['a--one'], voices: '<b>' } } },
  ];
  for (const answer of bad) {
    const r = await s.run(answer);
    assert.equal(r.ok, false);
    assert.match(r.summary, /어제 것을 그대로 둡니다/);
    assert.equal(s.read(), old);
  }
});

test('꺼져 있거나 아직 공개 주소가 아니면 아무것도 하지 않습니다', async (t) => {
  for (const site of [
    { url: 'https://site.example', voices: { enabled: false } },
    { url: 'https://site.example' },
    { url: 'https://site.example', voices: { enabled: 'true' } },
    { url: 'http://localhost:4321', voices: { enabled: true } },
    { url: '', voices: { enabled: true } },
  ]) {
    const s = setup(t, { site });
    const r = await s.run(GOOD);
    assert.deepEqual([r.ok, r.skipped], [true, true]);
    assert.equal(s.calls.length, 0);
    assert.equal(s.read(), null);
  }
  const broken = setup(t, { site: '{' });
  assert.equal((await broken.run(GOOD)).ok, false);
  assert.equal((await setup(t).run(GOOD, ['--nope'])).ok, false);
});

test('공개 주소만 받습니다', () => {
  assert.equal(publicOrigin('https://site.example/'), 'https://site.example');
  for (const bad of ['http://site.example', 'https://localhost', 'https://127.0.0.1', 'https://a:b@site.example', 'javascript:alert(1)', '', null]) assert.equal(publicOrigin(bad), '', String(bad));
});

test('사이트에서 도는 코드의 답을 그대로 읽습니다', async (t) => {
  const DB = openPreviewD1(':memory:');
  t.after(() => DB.close());
  const env = { DB, ASSETS: { fetch: async () => new Response('', { status: 200 }) }, now: () => NOW.getTime() };
  await handleApi(new Request('https://site.example/api/v1/tools/a--one/react', { method: 'POST', headers: { Origin: 'https://site.example', 'Content-Type': 'application/json' }, body: JSON.stringify({ what: 'tried', on: true, device: 'a'.repeat(32) }) }), env);
  const s = setup(t);
  const r = await s.run(await handleApi(new Request('https://site.example/api/v1/summary'), env));
  assert.equal(r.ok, true, r.summary);
  assert.deepEqual(JSON.parse(s.read()).tools, { 'a--one': { tried: 1, helped: 0, skip: 0, voices: 0 } });
});
