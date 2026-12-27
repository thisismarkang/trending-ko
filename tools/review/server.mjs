// 검수실 서버입니다. 이 PC에서만 열립니다.
//   실행: node tools/review/server.mjs  ->  http://localhost:4322
//   옵션: --port=4323 (다른 번호로 열기)
//
// 지키는 것
//   - 127.0.0.1 에만 엽니다. 다른 기기에서는 접속할 수 없습니다.
//   - 다른 웹사이트가 이 주소로 몰래 요청을 보내는 것을 막습니다.
//       1) 시작할 때 무작위 값을 만들어 화면에 심습니다. /api/ 요청은 그 값이 머리글(X-Review-Token)에 있어야 받습니다.
//       2) Host 가 localhost(또는 127.0.0.1)가 아니면 받지 않습니다.
//       3) 바꾸는 요청(POST)은 Origin 이 이 검수실 주소일 때만 받습니다.
//   - slug 는 isValidSlug 를 통과한 것만 파일 이름에 씁니다.
//   - 승인·버리기·되돌리기 뒤에는 `node build/build.mjs --drafts` 를 따로 돌려 미리보기를 새로 만듭니다.
//     build 가 없거나 실패해도 승인·버리기는 그대로 끝나고, 화면에 알리기만 합니다.
//   - 의견(/api/voices…)은 voices.mjs 가 맡습니다. 공개 사이트의 관리 열쇠는 이 서버만 읽고, 화면에는 있는지만 알려 줍니다.

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ROOT } from '../../pipeline/lib/paths.mjs';
import { kstIso, kstHuman } from '../../pipeline/lib/kst.mjs';
import { isValidSlug, toolPath } from '../../pipeline/lib/slug.mjs';
import { createActions } from './actions.mjs';
import { createVoiceDesk } from './voices.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PORT = 4322;
const PREVIEW_BASE = 'http://localhost:4321'; // tools/preview.mjs 의 기본 주소(계약 5절)
const MAX_BODY_BYTES = 1024 * 1024;

// 내려 줄 수 있는 파일은 이 표에 적힌 것뿐입니다(요청 주소로 파일 경로를 만들지 않습니다).
const STATIC_FILES = {
  '/review.css': { file: 'review.css', type: 'text/css; charset=utf-8' },
  '/review.js': { file: 'review.js', type: 'text/javascript; charset=utf-8' },
};

const HTTP_STATUS = { 'bad-slug': 400, 'bad-input': 400, 'not-found': 404, conflict: 409, 'not-checked': 422, invalid: 422 };

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

// ───────────────────────── 미리보기 다시 만들기 ─────────────────────────

/**
 * `node build/build.mjs --drafts` 를 자식 프로세스로 돌리는 일꾼입니다.
 * 한 번에 하나만 돌리고, 도는 중에 또 요청이 오면 끝난 뒤 한 번 더 돌립니다.
 *   request() -> 지금 상태, status() -> 지금 상태, idle() -> 다 끝날 때까지 기다리는 약속(시험용)
 * 상태: { state: 'idle' | 'running' | 'ok' | 'failed' | 'missing', message, startedAt, finishedAt }
 */
export function createPreviewBuilder({ root = ROOT, script = path.join(root, 'build', 'build.mjs'), args = ['--drafts'], timeoutMs = 180000, spawnImpl = spawn, now = () => new Date() } = {}) {
  let current = { state: 'idle', message: '아직 미리보기를 새로 만들지 않았습니다.', startedAt: null, finishedAt: null };
  let running = false;
  let pending = false;
  let waiters = [];

  const status = () => ({ ...current, pending });

  function settle(next) {
    current = { ...current, ...next, finishedAt: kstIso(now()) };
    running = false;
    if (pending) {
      pending = false;
      start();
      return;
    }
    const list = waiters;
    waiters = [];
    for (const w of list) w(status());
  }

  function start() {
    const startedAt = kstIso(now());
    if (!fs.existsSync(script)) {
      current = { state: 'missing', message: '미리보기를 만드는 프로그램(build/build.mjs)이 아직 없습니다. 승인·버리기는 그대로 처리됐습니다.', startedAt, finishedAt: null };
      settle({});
      return;
    }
    running = true;
    current = { state: 'running', message: '미리보기를 새로 만드는 중입니다.', startedAt, finishedAt: null };
    let tail = '';
    let done = false;
    let timedOut = false;
    let child;
    const finish = (next) => {
      if (done) return;
      done = true;
      settle(next);
    };
    try {
      child = spawnImpl(process.execPath, [script, ...args], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      finish({ state: 'failed', message: '미리보기 프로그램을 시작하지 못했습니다. 승인·버리기는 그대로 처리됐습니다.' });
      return;
    }
    const onData = (d) => {
      tail = (tail + d.toString('utf8')).slice(-600);
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill();
      } catch {
        // 이미 끝난 프로그램이면 그냥 둡니다.
      }
    }, timeoutMs);
    timer.unref?.();
    child.on('error', () => {
      clearTimeout(timer);
      finish({ state: 'failed', message: '미리보기 프로그램을 시작하지 못했습니다. 승인·버리기는 그대로 처리됐습니다.' });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) return finish({ state: 'failed', message: '미리보기를 만드는 데 너무 오래 걸려 멈췄습니다. 승인·버리기는 그대로 처리됐습니다.' });
      if (code === 0) return finish({ state: 'ok', message: '미리보기를 새로 만들었습니다.' });
      const detail = tail.trim().split('\n').slice(-4).join('\n');
      finish({ state: 'failed', message: `미리보기를 새로 만들지 못했습니다. 승인·버리기는 그대로 처리됐습니다.${detail ? `\n${detail}` : ''}` });
    });
  }

  function request() {
    if (running) pending = true;
    else start();
    return status();
  }

  function idle() {
    if (!running) return Promise.resolve(status());
    return new Promise((resolve) => waiters.push(resolve));
  }

  return { request, status, idle };
}

// ───────────────────────── 서버 ─────────────────────────

function send(res, status, headers, body) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers, 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function sendJson(res, status, obj) {
  send(res, status, { 'Content-Type': 'application/json; charset=utf-8' }, JSON.stringify(obj));
}

function sendText(res, status, text) {
  send(res, status, { 'Content-Type': 'text/plain; charset=utf-8' }, text);
}

function sendResult(res, result) {
  if (result && result.ok === false) return sendJson(res, HTTP_STATUS[result.code] || 400, result);
  return sendJson(res, 200, result);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) tooBig = true; // 너무 크면 버리면서 끝까지 읽기만 합니다.
      else chunks.push(c);
    });
    req.on('end', () => (tooBig ? reject(Object.assign(new Error('too big'), { code: 'TOO_BIG' })) : resolve(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', reject);
  });
}

function sameToken(given, token) {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(token, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * 검수실 서버를 만듭니다(아직 열지는 않음).
 *   actions: createActions() 결과. 시험에서는 임시 폴더로 만든 것을 넣습니다.
 *   token: 화면에 심는 무작위 값. 안 넣으면 새로 만듭니다.
 *   preview: createPreviewBuilder() 결과. 시험에서는 가짜를 넣습니다.
 *   voices: createVoiceDesk() 결과. 시험에서는 임시 파일과 가짜 인터넷으로 만든 것을 넣습니다.
 * 돌려주는 값: { server, token, listen(port) -> { port, url }, close() }
 */
export function createReviewServer({ actions = createActions(), token = crypto.randomBytes(32).toString('hex'), preview = createPreviewBuilder(), voices = createVoiceDesk(), staticDir = HERE } = {}) {
  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      console.error(`[검수실] 처리하다 문제가 생겼습니다: ${e?.message || e}`);
      if (!res.headersSent) sendJson(res, 500, { ok: false, code: 'error', message: '처리하지 못했습니다. 검은 창에 찍힌 내용을 확인해 주세요.' });
      else res.end();
    });
  });

  function previewStatus() {
    const s = preview.status();
    return { ...s, finishedAtHuman: s.finishedAt ? kstHuman(s.finishedAt) : '' };
  }

  async function handle(req, res) {
    const port = server.address()?.port;
    const hosts = [`localhost:${port}`, `127.0.0.1:${port}`];
    const origins = hosts.map((h) => `http://${h}`);

    // 1) Host 확인: 다른 이름으로 이 PC를 가리키게 만든 주소(DNS 바꿔치기)를 막습니다.
    const host = String(req.headers.host || '').toLowerCase();
    if (!hosts.includes(host)) return sendText(res, 403, `이 주소로는 검수실을 열 수 없습니다. http://localhost:${port} 로 열어 주세요.`);

    let url;
    try {
      url = new URL(req.url, `http://${host}`);
    } catch {
      return sendText(res, 400, '주소를 읽을 수 없습니다.');
    }
    const p = url.pathname;

    // 2) 화면 파일(HTML 한 장, CSS, JS)
    if (!p.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, '이 주소는 보기만 할 수 있습니다.');
      if (p === '/' || p === '/index.html') {
        const page = fs.readFileSync(path.join(staticDir, 'index.html'), 'utf8').replaceAll('{{TOKEN}}', token);
        return send(res, 200, { 'Content-Type': 'text/html; charset=utf-8' }, req.method === 'HEAD' ? '' : page);
      }
      const entry = Object.hasOwn(STATIC_FILES, p) ? STATIC_FILES[p] : null;
      if (entry) return send(res, 200, { 'Content-Type': entry.type }, req.method === 'HEAD' ? '' : fs.readFileSync(path.join(staticDir, entry.file), 'utf8'));
      return sendText(res, 404, '없는 주소입니다.');
    }

    // 3) /api/ 요청: 어디서 온 요청인지와 무작위 값을 확인합니다.
    if (req.method !== 'GET' && req.method !== 'POST') return sendJson(res, 405, { ok: false, code: 'method', message: '받지 않는 요청 방식입니다.' });
    const origin = req.headers.origin;
    const fromElsewhere = { ok: false, code: 'forbidden', message: '다른 웹사이트에서 온 요청은 받지 않습니다.' };
    if (origin !== undefined && !origins.includes(String(origin).toLowerCase())) return sendJson(res, 403, fromElsewhere);
    const fetchSite = req.headers['sec-fetch-site'];
    if (fetchSite !== undefined && fetchSite !== 'same-origin') return sendJson(res, 403, fromElsewhere);
    if (!sameToken(req.headers['x-review-token'], token)) {
      return sendJson(res, 403, { ok: false, code: 'forbidden', message: '확인 값이 맞지 않습니다. 화면을 새로 고쳐 주세요(F5).' });
    }

    if (req.method === 'GET') {
      if (p === '/api/state') {
        const [summary, drafts, approved] = await Promise.all([actions.summary(), actions.listDrafts(), actions.listApproved()]);
        return sendJson(res, 200, { ok: true, summary, drafts, approved, site: actions.siteInfo(), preview: previewStatus(), previewBase: PREVIEW_BASE });
      }
      if (p === '/api/detail') {
        const slug = url.searchParams.get('slug');
        if (!isValidSlug(slug)) return sendJson(res, 400, { ok: false, code: 'bad-slug', message: '저장소 이름(slug) 형식이 올바르지 않습니다.' });
        const kind = url.searchParams.get('kind') === 'approved' ? 'approved' : 'draft';
        const detail = await actions.getDetail(slug, { kind });
        if (detail.ok) detail.previewUrl = `${PREVIEW_BASE}${toolPath(slug)}`;
        return sendResult(res, detail);
      }
      if (p === '/api/share') return sendResult(res, await actions.shareBundle({ disclose: url.searchParams.get('disclose') === '1' }));
      if (p === '/api/voices') return sendResult(res, await voices.list(url.searchParams.get('where')));
      if (p === '/api/preview') return sendJson(res, 200, { ok: true, preview: previewStatus() });
      return sendJson(res, 404, { ok: false, code: 'not-found', message: '없는 주소입니다.' });
    }

    // 4) 바꾸는 요청(POST): Origin 이 반드시 있어야 하고, 본문은 JSON 이어야 합니다.
    if (origin === undefined) return sendJson(res, 403, fromElsewhere);
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) {
      return sendJson(res, 415, { ok: false, code: 'bad-input', message: '보낸 내용의 형식이 올바르지 않습니다.' });
    }
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch (e) {
      const tooBig = e?.code === 'TOO_BIG';
      return sendJson(res, tooBig ? 413 : 400, { ok: false, code: 'bad-input', message: tooBig ? '보낸 내용이 너무 큽니다.' : '보낸 내용을 읽을 수 없습니다.' });
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { ok: false, code: 'bad-input', message: '보낸 내용을 읽을 수 없습니다.' });

    if (p === '/api/preview/rebuild') {
      preview.request();
      return sendJson(res, 200, { ok: true, preview: previewStatus() });
    }

    if (p === '/api/voices/decide') return sendResult(res, await voices.decide(body));
    if (p === '/api/voices/reply') return sendResult(res, await voices.reply(body));
    if (p === '/api/voices/switch') return sendResult(res, await voices.setSwitch(body));
    if (p === '/api/voices/key') return sendResult(res, await voices.useKey(body));

    const slug = body.slug;
    if (!isValidSlug(slug)) return sendJson(res, 400, { ok: false, code: 'bad-slug', message: '저장소 이름(slug) 형식이 올바르지 않습니다.' });

    if (p === '/api/save') return sendResult(res, await actions.saveDraft(slug, body.changes));

    if (p === '/api/approve') {
      // 화면에서 고친 내용이 함께 오면 먼저 저장하고, 저장이 되면 승인합니다.
      // 세 가지 확인이 빠진 요청은 저장도 하지 않습니다(아래 approve 가 거절합니다).
      const c = body.checked;
      const allChecked = c !== null && typeof c === 'object' && !Array.isArray(c) && c.what === true && c.who === true && c.caution === true;
      if (allChecked && body.changes !== undefined && body.changes !== null) {
        const saved = await actions.saveDraft(slug, body.changes);
        if (!saved.ok) return sendResult(res, saved);
      }
      const result = await actions.approve(slug, { checked: body.checked, easeConfirmed: body.easeConfirmed === true, copyButtonAllowed: body.copyButtonAllowed === true });
      if (result.ok) preview.request();
      return sendResult(res, result.ok ? { ...result, preview: previewStatus() } : result);
    }

    if (p === '/api/reject') {
      const result = await actions.reject(slug, body.reason);
      if (result.ok) preview.request();
      return sendResult(res, result.ok ? { ...result, preview: previewStatus() } : result);
    }

    if (p === '/api/unapprove') {
      const result = await actions.unapprove(slug);
      if (result.ok) preview.request();
      return sendResult(res, result.ok ? { ...result, preview: previewStatus() } : result);
    }

    return sendJson(res, 404, { ok: false, code: 'not-found', message: '없는 주소입니다.' });
  }

  /** 127.0.0.1 에만 엽니다. port 가 0 이면 빈 번호를 골라 엽니다(시험용). */
  function listen(port = DEFAULT_PORT) {
    return new Promise((resolve, reject) => {
      const onError = (e) => reject(e);
      server.once('error', onError);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', onError);
        const actual = server.address().port;
        resolve({ port: actual, url: `http://localhost:${actual}` });
      });
    });
  }

  function close() {
    return new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
  }

  return { server, token, preview, listen, close };
}

// ───────────────────────── 직접 실행 ─────────────────────────

function parsePort(argv) {
  const arg = argv.find((a) => a.startsWith('--port='));
  if (!arg) return DEFAULT_PORT;
  const n = Number(arg.slice('--port='.length));
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

export async function main(argv = process.argv.slice(2)) {
  const port = parsePort(argv);
  if (port === null) {
    console.error('포트 번호(--port=)는 1에서 65535 사이의 숫자로 적어 주세요. 예: --port=4323');
    return { ok: false, summary: '포트 번호가 올바르지 않습니다.' };
  }
  const review = createReviewServer();
  try {
    const { url } = await review.listen(port);
    console.log(`검수실을 열었습니다: ${url}`);
    console.log('이 PC에서만 열립니다. 끄려면 이 검은 창에서 Ctrl+C 를 누르세요.');
    return { ok: true, summary: `검수실을 ${url} 에 열었습니다.`, review };
  } catch (e) {
    if (e?.code === 'EADDRINUSE') {
      console.error(`${port}번 포트(이 PC 안의 접속 번호)가 이미 쓰이고 있습니다. 검수실이 이미 켜져 있는지 확인해 주세요. 다른 번호로 열려면: node tools/review/server.mjs --port=${port + 1}`);
    } else {
      console.error(`검수실을 열지 못했습니다: ${e?.message || e}`);
    }
    return { ok: false, summary: '검수실을 열지 못했습니다.' };
  }
}

// 이 파일을 직접 실행했을 때만 서버를 엽니다(다른 파일이 import 해도 열리지 않습니다).
const invoked = process.argv[1] ? path.resolve(process.argv[1]).toLowerCase() : '';
if (invoked && invoked === fileURLToPath(import.meta.url).toLowerCase()) {
  main().then((r) => {
    if (!r.ok) process.exitCode = 1;
  });
}
