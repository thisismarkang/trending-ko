// tools/preview.mjs 시험. 임시 폴더에 작은 가짜 dist 를 만들어 이 PC(127.0.0.1)에서만 띄워 봅니다.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createPreviewServer, resolveRequest, main } from '../tools/preview.mjs';
import { openPreviewD1 } from '../tools/lib/d1-preview.mjs';
import { makeTmp, removeTmp } from './fixtures/helpers.mjs';

const tmp = makeTmp('tk-preview-');
const root = path.join(tmp, 'dist');
const voicesFile = path.join(tmp, 'cache', 'voices.sqlite');
let server;
let port;

function put(rel, text) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
}

/** 주소를 고치지 않고 그대로 보냅니다(.. 이 들어간 주소를 시험하려고). */
function get(rawPath, method = 'GET', { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: rawPath, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

/** 의견 API 에 JSON 을 보냅니다. 기본은 미리보기 화면에서 온 것처럼 보냅니다. */
async function api(method, url, data, headers = {}) {
  const post = method === 'POST';
  const r = await get(url, method, {
    headers: { ...(post ? { Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'application/json' } : {}), ...headers },
    body: post ? JSON.stringify(data) : undefined,
  });
  return { ...r, json: r.body.startsWith('{') ? JSON.parse(r.body) : null };
}

before(async () => {
  put('index.html', '<!doctype html><title>첫 화면</title>');
  put('404.html', '<!doctype html><title>없는 화면</title>화면을 찾을 수 없습니다');
  put('tool/a--b/index.html', '<!doctype html>도구 화면');
  put('assets/base.css', 'body{}');
  put('assets/app.js', '/* */');
  put('sitemap.xml', '<urlset/>');
  put('robots.txt', 'User-agent: *\n');
  put('favicon.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
  put('empty/readme.txt', 'index.html 이 없는 폴더');
  fs.writeFileSync(path.join(tmp, 'secret.txt'), '폴더 밖의 파일');
  server = createPreviewServer({ root, voicesFile });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  removeTmp(tmp);
});

test('이 PC 에서만 열립니다', () => {
  assert.equal(server.address().address, '127.0.0.1');
});

test('화면과 파일을 올바른 종류(Content-Type, utf-8)로 보냅니다', async () => {
  const home = await get('/');
  assert.equal(home.status, 200);
  assert.equal(home.headers['content-type'], 'text/html; charset=utf-8');
  assert.match(home.body, /첫 화면/);
  assert.equal(home.headers['x-content-type-options'], 'nosniff');
  assert.equal(home.headers['cache-control'], 'no-store');

  const tool = await get('/tool/a--b/');
  assert.equal(tool.status, 200);
  assert.match(tool.body, /도구 화면/);
  assert.equal((await get('/tool/a--b/index.html')).status, 200);
  assert.equal((await get('/?x=1')).status, 200);

  const types = {
    '/assets/base.css': 'text/css; charset=utf-8',
    '/assets/app.js': 'text/javascript; charset=utf-8',
    '/sitemap.xml': 'application/xml; charset=utf-8',
    '/robots.txt': 'text/plain; charset=utf-8',
    '/favicon.svg': 'image/svg+xml; charset=utf-8',
  };
  for (const [p, type] of Object.entries(types)) {
    const r = await get(p);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers['content-type'], type, p);
  }
});

test('끝에 / 가 없는 폴더 주소는 / 를 붙인 곳으로 보냅니다', async () => {
  const r = await get('/tool/a--b');
  assert.equal(r.status, 301);
  assert.equal(r.headers.location, '/tool/a--b/');
});

test('없는 주소는 404 화면을 보여 줍니다', async () => {
  for (const p of ['/nope/', '/nope.html', '/tool/x--y/', '/empty/']) {
    const r = await get(p);
    assert.equal(r.status, 404, p);
    assert.equal(r.headers['content-type'], 'text/html; charset=utf-8');
    assert.match(r.body, /화면을 찾을 수 없습니다/);
  }
});

test('폴더 밖 경로를 막습니다', async () => {
  for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/tool/..%2f..%2f..%2fsecret.txt', '/..%5csecret.txt', '/tool/a--b/..\\..\\..\\secret.txt']) {
    const r = await get(p);
    assert.ok(r.status === 403 || r.status === 404, `${p} -> ${r.status}`);
    assert.ok(!r.body.includes('폴더 밖의 파일'), p);
  }
  assert.deepEqual(resolveRequest(root, '/../secret.txt'), { forbidden: true });
  assert.deepEqual(resolveRequest(root, '/a/%2e%2e/%2e%2e/secret.txt'), { forbidden: true });
  assert.deepEqual(resolveRequest(root, '/..%5csecret.txt'), { forbidden: true });
  assert.deepEqual(resolveRequest(root, '/%00'), { forbidden: true });
  assert.deepEqual(resolveRequest(root, '/%E0%A4%A'), { notFound: true }); // 깨진 주소
  assert.deepEqual(resolveRequest(root, '/'), { file: path.join(root, 'index.html') });
});

test('보기(GET, HEAD)만 됩니다', async () => {
  const post = await get('/', 'POST');
  assert.equal(post.status, 405);
  const head = await get('/', 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
});

// ---------- /api/ (의견 남기기) ----------

const VOICE = { kind: 'howto', nick: '', body: '메뉴에서 파일을 올리면 정리됩니다.', agree: true, human: '', website: '' };

test('의견: /api/ 를 부르기 전에는 저장 파일을 만들지 않습니다', async () => {
  assert.ok(!fs.existsSync(voicesFile));
  assert.equal((await get('/apis/')).status, 404);
  assert.ok(!fs.existsSync(voicesFile));
});

test('의견: 사이트와 같은 코드로 답하고, 만들어 둔 도구 화면에만 남길 수 있습니다', async () => {
  const empty = await api('GET', '/api/v1/tools/a--b/voices');
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.json, { ok: true, open: { react: true, write: true, show: true }, counts: { tried: 0, helped: 0, skip: 0 }, items: [] });
  assert.equal(empty.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(empty.headers['cache-control'], 'no-store', '미리보기에서는 바뀐 것이 바로 보이게');
  assert.equal(empty.headers['x-robots-tag'], 'noindex');
  assert.equal((await api('GET', '/api/v1/tools/x--y/voices')).status, 404);
  assert.equal((await get('/api/v1/tools/a--b/voices', 'HEAD')).body, '');

  const sent = await api('POST', '/api/v1/tools/a--b/voices', VOICE);
  assert.equal(sent.status, 201, sent.body);
  assert.equal(sent.json.status, 'waiting');
  assert.deepEqual((await api('GET', '/api/v1/tools/a--b/voices')).json.items, [], '올리기 전에는 보이지 않습니다');
  assert.equal((await api('POST', '/api/v1/tools/a--b/react', { what: 'tried', on: true, device: 'a'.repeat(32) })).json.counts.tried, 1);
  // 서버를 껐다 켜도 남아 있는 파일에 적습니다.
  const db = openPreviewD1(voicesFile);
  assert.equal(await db.prepare('SELECT body FROM voices').first('body'), VOICE.body);
  db.close();
});

test('의견: 다른 사이트에서 온 요청과 너무 긴 글을 막고, 이상한 방법은 받지 않습니다', async () => {
  const url = '/api/v1/tools/a--b/voices';
  for (const Origin of ['https://evil.example', `http://localhost:${port + 1}`, 'null']) assert.equal((await api('POST', url, VOICE, { Origin })).status, 403, Origin);
  assert.equal((await api('POST', url, { ...VOICE, pad: 'x'.repeat(200 * 1024) })).status, 413);
  for (const method of ['PUT', 'DELETE', 'OPTIONS', 'TRACE']) assert.ok((await get(url, method)).status >= 400, method);
  assert.equal((await get(url, 'POST', { headers: { Host: 'evil.example' } })).status, 403, '주소 이름 확인이 먼저입니다');
  assert.equal((await get('/api/../tool/a--b/')).status, 404, '/api/ 로 시작하면 파일을 보내지 않습니다');
});

test('의견: 운영자 주소는 미리보기 서버에서 열리지 않습니다(검수실만 다룹니다)', async () => {
  for (const headers of [{}, { Authorization: `Bearer ${'x'.repeat(43)}` }, { Authorization: 'Bearer undefined' }]) {
    assert.equal((await api('GET', '/api/admin/queue', null, headers)).status, 404);
  }
});

test('의견: 접속 주소를 속인 머리글은 넘기지 않습니다', async () => {
  // 신고는 서로 다른 접속 3곳이어야 가려집니다. 한 PC에서 머리글만 바꿔서는 한 곳으로 셉니다.
  const { id } = (await api('POST', '/api/v1/tools/a--b/voices', VOICE)).json;
  const db = openPreviewD1(voicesFile);
  await db.prepare("UPDATE voices SET status = 'shown' WHERE id = ?1").bind(id).run();
  for (const ip of ['203.0.113.1', '203.0.113.2', '203.0.113.3', '203.0.113.4']) {
    const r = await api('POST', `/api/v1/voices/${id}/report`, { why: 'ad' }, { 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip });
    assert.deepEqual(r.json, { ok: true, held: false });
  }
  db.close();
});

test('명령줄 옵션이 이상하면 한국어로 알립니다', async () => {
  const origError = console.error;
  console.error = () => {};
  try {
    assert.equal((await main(['--nope'])).ok, false);
    const bad = await main(['--port=abc']);
    assert.equal(bad.ok, false);
    assert.match(bad.summary, /포트 번호/);
  } finally {
    console.error = origError;
  }
});
