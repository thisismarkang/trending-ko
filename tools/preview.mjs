// 만들어진 사이트(dist/)를 이 PC 에서만 볼 수 있게 띄우는 작은 서버.
//   node tools/preview.mjs            -> http://localhost:4321
//   node tools/preview.mjs --port=5000
// 이 PC(127.0.0.1)에서만 열립니다. 같은 와이파이의 다른 기기에서는 열리지 않습니다.
// 주소 이름(Host)이 localhost 나 127.0.0.1 이 아니면 보여 주지 않습니다. 다른 사이트가 자기 이름을 이 PC로 돌려놓고
// 검수 전 초안을 읽어 가는 것(DNS 바꿔치기)을 막습니다. 검수실(tools/review/server.mjs)과 같은 규칙입니다.
//
// /api/ 로 시작하는 주소(의견 남기기)는 사이트에서 돌 코드(worker/voices.mjs)를 이 PC에서 그대로 돌려 답합니다.
// 남긴 의견은 .cache/voices-preview.sqlite 에만 들어가고 공개 사이트로 가지 않습니다. /api/ 밖에서는 보기(GET·HEAD)만 됩니다.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIR } from '../pipeline/lib/paths.mjs';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

function typeOf(file) {
  return TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

function statFile(p) {
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
}

/**
 * 요청 주소를 root 안의 파일로 바꿉니다.
 * 돌려주는 값: { file } | { redirect } | { notFound: true } | { forbidden: true }
 */
export function resolveRequest(root, rawUrl) {
  let pathname;
  try {
    pathname = decodeURIComponent(String(rawUrl).split('?')[0].split('#')[0]);
  } catch {
    return { notFound: true };
  }
  if (!pathname.startsWith('/') || pathname.includes('\0') || pathname.includes('\\')) return { forbidden: true };
  // 폴더 밖으로 나가는 경로를 막습니다.
  if (pathname.split('/').some((seg) => seg === '..')) return { forbidden: true };
  const base = path.resolve(root);
  const target = path.resolve(base, '.' + pathname);
  if (target !== base && !target.startsWith(base + path.sep)) return { forbidden: true };

  const st = statFile(target);
  if (st?.isDirectory()) {
    if (!pathname.endsWith('/')) return { redirect: pathname + '/' };
    const index = path.join(target, 'index.html');
    return statFile(index)?.isFile() ? { file: index } : { notFound: true };
  }
  if (st?.isFile()) return { file: target };
  return { notFound: true };
}

/** 요청의 몸통을 읽습니다. 의견 글은 4KB 까지라서, 그보다 훨씬 긴 것은 앞부분만 두고 나머지는 버립니다(판정은 worker 가 합니다). */
async function readLimited(req, max = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    if (size < max) chunks.push(c);
    size += c.length;
  }
  return Buffer.concat(chunks);
}

// 넘기지 않는 머리글: 연결에 관한 것, 그리고 접속 주소를 속이는 데 쓰일 수 있는 것(진짜 사이트에서는 Cloudflare 가 붙입니다)
const SKIP_HEADERS = /^(?:host|connection|keep-alive|transfer-encoding|content-length|expect|upgrade|te|trailer|proxy-.*|x-forwarded-.*|cf-.*)$/;

/** Node 의 요청을 fetch 표준의 Request 로 바꿔 worker 코드에 넘기고, 답을 그대로 돌려줍니다. */
async function answerVoices(req, res, voices) {
  let out;
  try {
    const { handle, env } = await voices.open();
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && !SKIP_HEADERS.test(k)) headers.set(k, v);
    headers.set('CF-Connecting-IP', '127.0.0.1');
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    const body = hasBody ? await readLimited(req) : undefined;
    const answer = await handle(new Request(new URL(req.url, `http://${req.headers.host}`), { method: req.method, headers, body }), env);
    out = { status: answer.status, headers: Object.fromEntries(answer.headers), body: Buffer.from(await answer.arrayBuffer()) };
  } catch (e) {
    console.error(`의견 기능을 돌리지 못했습니다: ${e.message}`);
    out = {
      status: 500,
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ ok: false, code: 'broken', message: '미리보기에서 의견 기능을 돌리지 못했습니다.' }),
    };
  }
  // 미리보기에서는 바뀐 것이 바로 보이도록, 기억해도 된다는 표시를 빼고 send() 의 no-store 를 씁니다.
  const { 'cache-control': _cache, 'x-content-type-options': _sniff, ...headers } = out.headers;
  send(res, out.status, headers, out.body, req.method === 'HEAD');
}

/** 의견 기능에 필요한 것은 /api/ 를 처음 부를 때 엽니다. 부르지 않으면 저장 파일도 만들지 않습니다. */
function voicesFor(root, file) {
  let ready;
  let env;
  return {
    open: () =>
      (ready ??= (async () => {
        const [{ handleApi }, { previewVoiceEnv }] = await Promise.all([import('../worker/voices.mjs'), import('./lib/d1-preview.mjs')]);
        env = previewVoiceEnv({ ...(file ? { file } : {}), hasPage: (p) => !!resolveRequest(root, p).file });
        return { handle: handleApi, env };
      })().catch((e) => {
        ready = undefined; // 다음에 다시 해 봅니다.
        throw e;
      })),
    close: () => env?.DB.close(),
  };
}

function send(res, status, headers, body, headOnly) {
  res.writeHead(status, {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(headOnly ? undefined : body);
}

/**
 * 미리보기 서버를 만듭니다(아직 열지는 않음).
 *   voicesFile: 의견을 두는 파일. 시험에서는 임시 파일을 넘깁니다. 비우면 .cache/voices-preview.sqlite
 */
export function createPreviewServer({ root = DIR.dist, voicesFile = '' } = {}) {
  const voices = voicesFor(root, voicesFile);
  const server = http.createServer((req, res) => {
    const headOnly = req.method === 'HEAD';
    const port = req.socket.localPort;
    if (![`localhost:${port}`, `127.0.0.1:${port}`].includes(String(req.headers.host || '').toLowerCase())) {
      send(res, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, `이 주소로는 미리보기를 열 수 없습니다. http://localhost:${port} 로 열어 주세요.`, headOnly);
      return;
    }
    if ((req.url || '').startsWith('/api/')) {
      answerVoices(req, res, voices);
      return;
    }
    if (req.method !== 'GET' && !headOnly) {
      send(res, 405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' }, '보기만 할 수 있습니다.', false);
      return;
    }
    const r = resolveRequest(root, req.url || '/');
    if (r.redirect) {
      send(res, 301, { Location: r.redirect, 'Content-Type': 'text/plain; charset=utf-8' }, '', headOnly);
      return;
    }
    if (r.file) {
      try {
        send(res, 200, { 'Content-Type': typeOf(r.file) }, fs.readFileSync(r.file), headOnly);
      } catch {
        send(res, 500, { 'Content-Type': 'text/plain; charset=utf-8' }, '파일을 읽지 못했습니다.', headOnly);
      }
      return;
    }
    // 없는 주소(와 막힌 경로)는 404 화면을 보여 줍니다.
    const notFound = path.join(path.resolve(root), '404.html');
    const body = statFile(notFound)?.isFile() ? fs.readFileSync(notFound) : '화면을 찾을 수 없습니다.';
    send(res, r.forbidden ? 403 : 404, { 'Content-Type': 'text/html; charset=utf-8' }, body, headOnly);
  });
  server.on('close', () => voices.close());
  return server;
}

export async function main(argv = process.argv.slice(2)) {
  let port = 4321;
  for (const a of argv) {
    if (a.startsWith('--port=')) port = Number(a.slice('--port='.length));
    else {
      const summary = `모르는 옵션입니다: ${a} (쓸 수 있는 옵션: --port=<번호>)`;
      console.error(summary);
      return { ok: false, summary };
    }
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    const summary = '포트 번호는 1부터 65535 사이의 숫자여야 합니다.';
    console.error(summary);
    return { ok: false, summary };
  }
  if (!fs.existsSync(path.join(DIR.dist, 'index.html'))) {
    const summary = '아직 만들어진 사이트가 없습니다. 먼저 "node build/build.mjs" 를 실행해 주세요.';
    console.error(summary);
    return { ok: false, summary };
  }
  const server = createPreviewServer({ root: DIR.dist });
  return await new Promise((resolve) => {
    server.on('error', (e) => {
      const summary =
        e.code === 'EADDRINUSE'
          ? `${port}번 포트를 다른 프로그램이 쓰고 있습니다. "--port=4400" 처럼 다른 번호로 열어 주세요.`
          : `미리보기 서버를 열지 못했습니다: ${e.message}`;
      console.error(summary);
      resolve({ ok: false, summary });
    });
    server.listen(port, '127.0.0.1', () => {
      const summary = `미리보기를 열었습니다: http://localhost:${port}  (끝내려면 이 창에서 Ctrl+C)`;
      console.log(summary);
      resolve({ ok: true, summary, server });
    });
  });
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  const a = path.resolve(process.argv[1]);
  const b = fileURLToPath(import.meta.url);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

if (isDirectRun()) {
  const result = await main();
  if (!result.ok) process.exitCode = 1;
}
