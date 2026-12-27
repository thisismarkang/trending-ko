// 검수실 서버 시험. 이 PC 안(127.0.0.1)에서만 요청을 주고받고, 임시 폴더만 씁니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createActions } from './actions.mjs';
import { createReviewServer, createPreviewBuilder, main } from './server.mjs';
import { SLUG, fakeConfig, sampleDraft, seededWorkspace, readJson, writeJson, FIXED_NOW, httpRequest as request } from './testkit.mjs';

const TOKEN = 'test-token-0123456789abcdef';
const ALL_CHECKED = { what: true, who: true, caution: true };

/** 미리보기 일꾼의 가짜: 몇 번 불렸는지만 셉니다. */
function fakePreview() {
  const p = { calls: 0, request: () => ((p.calls += 1), p.status()), status: () => ({ state: 'ok', message: '가짜 미리보기', startedAt: null, finishedAt: null, pending: false }), idle: async () => p.status() };
  return p;
}

async function start(t, options = {}) {
  const ws = seededWorkspace(options);
  const actions = createActions({ dirs: ws.dirs, config: fakeConfig(), now: FIXED_NOW, validator: null, forbidden: null });
  const preview = options.preview || fakePreview();
  const review = createReviewServer({ actions, token: TOKEN, preview });
  const { port } = await review.listen(0);
  t.after(async () => {
    await review.close();
    ws.cleanup();
  });
  return { ws, review, port, preview };
}

/** 검수실 화면이 보내는 것과 같은 올바른 POST */
function post(port, url, body, overrides = {}) {
  return request(port, { method: 'POST', url, body, headers: { 'Content-Type': 'application/json', Origin: `http://localhost:${port}`, 'X-Review-Token': TOKEN, ...overrides } });
}

const draftFile = (ws) => path.join(ws.dirs.drafts, `${SLUG}.json`);
const toolFile = (ws) => path.join(ws.dirs.tools, `${SLUG}.json`);

// ───────────────────────── 화면 ─────────────────────────

test('서버는 127.0.0.1 에만 열리고, 화면에 무작위 값을 심어 내려 준다', async (t) => {
  const { review, port } = await start(t);
  assert.equal(review.server.address().address, '127.0.0.1');

  const page = await request(port, { url: '/' });
  assert.equal(page.status, 200);
  assert.match(page.headers['content-type'], /text\/html/);
  assert.ok(page.text.includes(`<meta name="review-token" content="${TOKEN}">`));
  assert.ok(!page.text.includes('{{TOKEN}}'));
  // 바깥 글꼴·바깥 스크립트를 부르지 않습니다.
  assert.ok(!/(src|href)="https?:\/\//.test(page.text));
  assert.match(page.headers['content-security-policy'], /script-src 'self'/);
  assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.equal(page.headers['x-frame-options'], 'DENY');
  assert.equal(page.headers['cache-control'], 'no-store');
  assert.equal(page.headers['access-control-allow-origin'], undefined);

  const css = await request(port, { url: '/review.css' });
  assert.equal(css.status, 200);
  assert.match(css.headers['content-type'], /text\/css/);
  const js = await request(port, { url: '/review.js' });
  assert.equal(js.status, 200);
  assert.match(js.headers['content-type'], /javascript/);
});

test('무작위 값을 따로 주지 않으면 서버마다 다른 값을 만든다', () => {
  const a = createReviewServer({ actions: {}, preview: fakePreview() });
  const b = createReviewServer({ actions: {}, preview: fakePreview() });
  assert.match(a.token, /^[0-9a-f]{64}$/);
  assert.notEqual(a.token, b.token);
});

test('표에 없는 파일과 폴더 밖 경로는 내려 주지 않는다', async (t) => {
  const { port } = await start(t);
  for (const url of ['/actions.mjs', '/server.mjs', '/../package.json', '/..%2f..%2fpackage.json', '/%2e%2e/%2e%2e/package.json', '/review.js/../actions.mjs', '/favicon.ico']) {
    const r = await request(port, { url });
    assert.equal(r.status, 404, url);
    assert.ok(!r.text.includes('trending-ko'), url);
  }
});

test('Host 가 localhost 가 아니면 화면도 내려 주지 않는다(DNS 바꿔치기 막기)', async (t) => {
  const { port } = await start(t);
  for (const host of ['evil.example.com', `evil.example.com:${port}`, 'localhost:1', `localhost.evil.example:${port}`, `LOCALHOST.evil:${port}`]) {
    const page = await request(port, { url: '/', headers: { Host: host } });
    assert.equal(page.status, 403, host);
    assert.ok(!page.text.includes(TOKEN), host);
    const api = await request(port, { url: '/api/state', headers: { Host: host, 'X-Review-Token': TOKEN } });
    assert.equal(api.status, 403, host);
  }
  const ok = await request(port, { url: '/', headers: { Host: `127.0.0.1:${port}` } });
  assert.equal(ok.status, 200);

  // Host 머리글이 아예 없는 요청(HTTP/1.0)도 받지 않습니다. node:http 는 Host 를 꼭 붙이므로 날것의 연결로 보냅니다.
  const raw = await new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write('GET / HTTP/1.0\r\n\r\n'));
    let text = '';
    socket.on('data', (c) => (text += c.toString('utf8')));
    socket.on('end', () => resolve(text));
    socket.on('error', reject);
  });
  assert.match(raw, /^HTTP\/1\.[01] 403 /);
  assert.ok(!raw.includes(TOKEN));
});

// ───────────────────────── 읽는 요청 ─────────────────────────

test('GET /api/state: 무작위 값이 있어야 목록을 준다', async (t) => {
  const { port } = await start(t);
  const none = await request(port, { url: '/api/state' });
  assert.equal(none.status, 403);
  assert.equal(none.json.ok, false);
  const wrong = await request(port, { url: '/api/state', headers: { 'X-Review-Token': 'wrong' } });
  assert.equal(wrong.status, 403);

  const ok = await request(port, { url: '/api/state', headers: { 'X-Review-Token': TOKEN } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.summary.drafts, 1);
  assert.equal(ok.json.drafts[0].slug, SLUG);
  assert.equal(ok.json.site.name, '오늘의 일도구');
  assert.deepEqual(ok.json.approved, []);
});

test('GET /api/detail: slug 를 isValidSlug 로 검사한다', async (t) => {
  const { port } = await start(t);
  const headers = { 'X-Review-Token': TOKEN };
  for (const slug of ['../../package', 'UPPER--Case', 'no-separator', '', 'a--b%2F..%2Fc']) {
    const r = await request(port, { url: `/api/detail?slug=${slug}`, headers });
    assert.equal(r.status, 400, slug);
    assert.equal(r.json.code, 'bad-slug', slug);
  }
  const missing = await request(port, { url: '/api/detail?slug=nobody--nothing', headers });
  assert.equal(missing.status, 404);
  const ok = await request(port, { url: `/api/detail?slug=${SLUG}`, headers });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.content.slug, SLUG);
  assert.equal(ok.json.readme.found, true);
  assert.equal(ok.json.previewUrl, `http://localhost:4321/tool/${SLUG}/`);
});

test('GET /api/share: 고지 스위치에 따라 첫 줄이 달라진다', async (t) => {
  const { port } = await start(t);
  await post(port, '/api/approve', { slug: SLUG, checked: ALL_CHECKED });
  const headers = { 'X-Review-Token': TOKEN };
  const on = await request(port, { url: '/api/share?disclose=1', headers });
  assert.equal(on.json.text.split('\n')[0], '제가 만든 사이트이고 광고가 붙어 있습니다.');
  const off = await request(port, { url: '/api/share?disclose=0', headers });
  assert.ok(!off.json.text.includes('제가 만든 사이트'));
  assert.equal(off.json.count, 1);
});

// ───────────────────────── 바꾸는 요청 막기 ─────────────────────────

test('무작위 값이 없는 POST 는 받지 않는다', async (t) => {
  const { ws, port, preview } = await start(t);
  const before = fs.readFileSync(draftFile(ws), 'utf8');
  const calls = [
    ['/api/approve', { slug: SLUG, checked: ALL_CHECKED }],
    ['/api/reject', { slug: SLUG, reason: '사유' }],
    ['/api/save', { slug: SLUG, changes: { koName: '바뀐 이름' } }],
    ['/api/unapprove', { slug: SLUG }],
    ['/api/preview/rebuild', {}],
  ];
  for (const [url, body] of calls) {
    const none = await post(port, url, body, { 'X-Review-Token': undefined });
    assert.equal(none.status, 403, url);
    assert.equal(none.json.ok, false, url);
    const wrong = await post(port, url, body, { 'X-Review-Token': `${TOKEN}x` });
    assert.equal(wrong.status, 403, url);
    const empty = await post(port, url, body, { 'X-Review-Token': '' });
    assert.equal(empty.status, 403, url);
  }
  assert.equal(fs.readFileSync(draftFile(ws), 'utf8'), before);
  assert.equal(fs.existsSync(toolFile(ws)), false);
  assert.deepEqual(fs.readdirSync(ws.dirs.rejected), []);
  assert.equal(preview.calls, 0);
});

test('Origin 이 다른 POST 는 무작위 값이 맞아도 받지 않는다', async (t) => {
  const { ws, port, preview } = await start(t);
  const body = { slug: SLUG, checked: ALL_CHECKED };
  for (const origin of ['https://evil.example.com', 'http://evil.example.com', `http://localhost:${port + 1}`, `https://localhost:${port}`, `http://localhost.evil.example:${port}`, 'null']) {
    const r = await post(port, '/api/approve', body, { Origin: origin });
    assert.equal(r.status, 403, origin);
    assert.equal(r.json.ok, false, origin);
  }
  // Origin 이 아예 없는 POST 도 받지 않습니다.
  const noOrigin = await post(port, '/api/approve', body, { Origin: undefined });
  assert.equal(noOrigin.status, 403);
  // 브라우저가 "다른 사이트에서 왔다"고 알려 준 요청도 받지 않습니다.
  const crossSite = await post(port, '/api/approve', body, { 'Sec-Fetch-Site': 'cross-site' });
  assert.equal(crossSite.status, 403);
  // 다른 사이트에서 온 읽기 요청도 받지 않습니다.
  const crossGet = await request(port, { url: '/api/state', headers: { 'X-Review-Token': TOKEN, Origin: 'https://evil.example.com' } });
  assert.equal(crossGet.status, 403);

  assert.ok(fs.existsSync(draftFile(ws)));
  assert.equal(fs.existsSync(toolFile(ws)), false);
  assert.equal(preview.calls, 0);

  // 127.0.0.1 로 연 화면에서 온 요청은 받습니다.
  const ok = await post(port, '/api/approve', body, { Origin: `http://127.0.0.1:${port}`, Host: `127.0.0.1:${port}` });
  assert.equal(ok.status, 200);
});

test('미리 묻는 요청(OPTIONS)에는 허락 머리글을 주지 않는다', async (t) => {
  const { port } = await start(t);
  const r = await request(port, { method: 'OPTIONS', url: '/api/approve', headers: { Origin: 'https://evil.example.com', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-review-token, content-type' } });
  assert.equal(r.status, 405);
  assert.equal(r.headers['access-control-allow-origin'], undefined);
  assert.equal(r.headers['access-control-allow-headers'], undefined);
});

test('JSON 이 아닌 POST, 깨진 본문, 너무 큰 본문은 받지 않는다', async (t) => {
  const { ws, port } = await start(t);
  const form = await post(port, '/api/approve', `slug=${SLUG}`, { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.equal(form.status, 415);
  const plain = await post(port, '/api/approve', JSON.stringify({ slug: SLUG, checked: ALL_CHECKED }), { 'Content-Type': 'text/plain' });
  assert.equal(plain.status, 415);
  const broken = await post(port, '/api/approve', '{ 깨진 글');
  assert.equal(broken.status, 400);
  const array = await post(port, '/api/approve', '[]');
  assert.equal(array.status, 400);
  const big = await post(port, '/api/save', { slug: SLUG, changes: { operatorNote: '가'.repeat(600000) } });
  assert.equal(big.status, 413);
  assert.ok(fs.existsSync(draftFile(ws)));
  assert.equal(fs.existsSync(toolFile(ws)), false);
});

test('잘못된 slug 로 온 POST 는 받지 않는다', async (t) => {
  const { ws, port, preview } = await start(t);
  for (const slug of ['../../package', '..\\..\\x', 'UPPER--Case', 'a--b/../../c', '', null, 42, { a: 1 }, undefined]) {
    for (const [url, extra] of [['/api/approve', { checked: ALL_CHECKED }], ['/api/reject', { reason: '사유' }], ['/api/save', { changes: { koName: '이름' } }], ['/api/unapprove', {}]]) {
      const r = await post(port, url, { slug, ...extra });
      assert.equal(r.status, 400, `${url} ${JSON.stringify(slug)}`);
      assert.equal(r.json.code, 'bad-slug');
    }
  }
  assert.deepEqual(fs.readdirSync(ws.root).sort(), ['.cache', 'content', 'data']);
  assert.equal(preview.calls, 0);
});

// ───────────────────────── 바꾸는 요청 ─────────────────────────

test('POST /api/approve: 세 가지 확인이 다 안 되면 422, 다 되면 승인하고 미리보기를 새로 만든다', async (t) => {
  const { ws, port, preview } = await start(t);
  const partial = await post(port, '/api/approve', { slug: SLUG, checked: { what: true, who: true, caution: false } });
  assert.equal(partial.status, 422);
  assert.equal(partial.json.code, 'not-checked');
  assert.equal(preview.calls, 0);
  assert.ok(fs.existsSync(draftFile(ws)));

  const ok = await post(port, '/api/approve', { slug: SLUG, checked: ALL_CHECKED, easeConfirmed: true, copyButtonAllowed: false });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.ok, true);
  assert.equal(ok.json.preview.state, 'ok');
  assert.equal(preview.calls, 1);
  assert.equal(fs.existsSync(draftFile(ws)), false);
  const approved = readJson(toolFile(ws));
  assert.equal(approved.review.status, 'approved');
  assert.equal(approved.review.approvedAt, '2026-12-27T10:00:00+09:00');
  assert.equal(approved.review.easeConfirmed, true);

  const again = await post(port, '/api/approve', { slug: SLUG, checked: ALL_CHECKED });
  assert.equal(again.status, 404);
});

test('POST /api/approve: 고친 내용이 함께 오면 먼저 저장하고, 저장이 안 되면 승인도 하지 않는다', async (t) => {
  const { ws, port, preview } = await start(t);
  const bad = await post(port, '/api/approve', { slug: SLUG, checked: ALL_CHECKED, changes: { what: '이 도구는 안전합니다.' } });
  assert.equal(bad.status, 422);
  assert.equal(bad.json.problems[0].field, 'what');
  assert.equal(fs.existsSync(toolFile(ws)), false);
  assert.equal(preview.calls, 0);

  // 세 가지 확인이 빠진 요청은 고친 내용도 저장하지 않습니다.
  const unchecked = await post(port, '/api/approve', { slug: SLUG, checked: { what: true, who: false, caution: true }, changes: { koName: '저장되면 안 되는 이름' } });
  assert.equal(unchecked.status, 422);
  assert.equal(unchecked.json.code, 'not-checked');
  assert.equal(readJson(draftFile(ws)).koName, sampleDraft().koName);

  const ok = await post(port, '/api/approve', { slug: SLUG, checked: ALL_CHECKED, changes: { koName: '고친 이름', operatorNote: '직접 써 봤습니다.' } });
  assert.equal(ok.status, 200);
  const approved = readJson(toolFile(ws));
  assert.equal(approved.koName, '고친 이름');
  assert.equal(approved.operatorNote, '직접 써 봤습니다.');
});

test('POST /api/save, /api/reject, /api/unapprove 가 파일을 바꾼다', async (t) => {
  const { ws, port, preview } = await start(t);
  const saved = await post(port, '/api/save', { slug: SLUG, changes: { koName: '새 이름' } });
  assert.equal(saved.status, 200);
  assert.equal(readJson(draftFile(ws)).koName, '새 이름');
  assert.equal(preview.calls, 0); // 저장만으로는 미리보기를 다시 만들지 않습니다.

  const noReason = await post(port, '/api/reject', { slug: SLUG, reason: '  ' });
  assert.equal(noReason.status, 400);
  const rejected = await post(port, '/api/reject', { slug: SLUG, reason: '개발자용' });
  assert.equal(rejected.status, 200);
  assert.equal(fs.existsSync(draftFile(ws)), false);
  assert.deepEqual(readJson(path.join(ws.dirs.rejected, `${SLUG}.json`)), { slug: SLUG, reason: '개발자용', rejectedAt: '2026-12-27T10:00:00+09:00' });
  assert.equal(preview.calls, 1);

  writeJson(toolFile(ws), sampleDraft({ review: { status: 'approved', approvedAt: '2026-12-27T09:00:00+09:00', checked: ALL_CHECKED, easeConfirmed: true, copyButtonAllowed: true, videoUrl: '' } }));
  const undone = await post(port, '/api/unapprove', { slug: SLUG });
  assert.equal(undone.status, 200);
  assert.equal(fs.existsSync(toolFile(ws)), false);
  assert.equal(readJson(draftFile(ws)).review.status, 'draft');
  assert.equal(preview.calls, 2);
});

// ───────────────────────── 미리보기 다시 만들기 ─────────────────────────

function tempScript(t, code) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-build-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'build.mjs');
  if (code !== null) fs.writeFileSync(file, code, 'utf8');
  return { dir, file };
}

test('미리보기: build 가 없으면 "없다"고만 알리고 끝난다', async (t) => {
  const { dir, file } = tempScript(t, null);
  const builder = createPreviewBuilder({ root: dir, script: file });
  assert.equal(builder.status().state, 'idle');
  builder.request();
  const s = await builder.idle();
  assert.equal(s.state, 'missing');
  assert.match(s.message, /아직 없습니다/);
});

test('미리보기: build 가 성공하면 ok, 실패하면 failed 와 마지막 출력을 알려 준다', async (t) => {
  const good = tempScript(t, "import fs from 'node:fs';\nfs.writeFileSync(new URL('./args.json', import.meta.url), JSON.stringify(process.argv.slice(2)));\n");
  const okBuilder = createPreviewBuilder({ root: good.dir, script: good.file });
  assert.equal(okBuilder.request().state, 'running');
  const ok = await okBuilder.idle();
  assert.equal(ok.state, 'ok');
  assert.deepEqual(readJson(path.join(good.dir, 'args.json')), ['--drafts']); // --drafts 로 돌립니다.

  const bad = tempScript(t, "console.error('화면을 만들다 멈췄습니다');\nprocess.exit(1);\n");
  const badBuilder = createPreviewBuilder({ root: bad.dir, script: bad.file });
  badBuilder.request();
  const failed = await badBuilder.idle();
  assert.equal(failed.state, 'failed');
  assert.match(failed.message, /화면을 만들다 멈췄습니다/);
});

test('미리보기: 도는 중에 또 요청이 오면 끝난 뒤 한 번만 더 돌린다', async (t) => {
  const s = tempScript(t, "import fs from 'node:fs';\nfs.appendFileSync(new URL('./runs.txt', import.meta.url), 'x');\n");
  const builder = createPreviewBuilder({ root: s.dir, script: s.file });
  builder.request();
  builder.request();
  builder.request();
  const done = await builder.idle();
  assert.equal(done.state, 'ok');
  assert.equal(fs.readFileSync(path.join(s.dir, 'runs.txt'), 'utf8'), 'xx');
});

test('미리보기가 실패해도 승인은 그대로 끝난다', async (t) => {
  const bad = tempScript(t, 'process.exit(1);\n');
  const preview = createPreviewBuilder({ root: bad.dir, script: bad.file });
  const { ws, port } = await start(t, { preview });
  const r = await post(port, '/api/approve', { slug: SLUG, checked: ALL_CHECKED });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.ok(fs.existsSync(toolFile(ws)));
  const s = await preview.idle();
  assert.equal(s.state, 'failed');
  const status = await request(port, { url: '/api/preview', headers: { 'X-Review-Token': TOKEN } });
  assert.equal(status.json.preview.state, 'failed');
});

// ───────────────────────── 직접 실행 ─────────────────────────

test('main: 포트 번호가 이상하면 열지 않는다', async (t) => {
  const original = console.error;
  console.error = () => {};
  t.after(() => (console.error = original));
  for (const arg of ['--port=abc', '--port=0', '--port=70000', '--port=']) {
    const r = await main([arg]);
    assert.equal(r.ok, false, arg);
  }
});
