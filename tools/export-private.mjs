#!/usr/bin/env node
// 만들어 둔 미리보기(dist/)를 "어디에 두어도 열리는" 모양으로 바꿔 .cache/private-export/ 에 씁니다.
//
//   node build/build.mjs --drafts && node tools/export-private.mjs
//
// 보통 사이트의 주소는 모두 '/'로 시작해서 사이트 맨 위에 두어야만 열립니다.
// 여기서는 '/tool/x/' 를 '../../tool/x/index.html' 같은 상대 주소로 바꿔, 비공개 페이지처럼 하위 경로에 올려도 링크가 이어지게 합니다.
// 공개 배포에는 쓰지 않습니다. 운영자가 휴대폰에서 미리 써 보는 용도입니다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIR } from '../pipeline/lib/paths.mjs';
import { loadConfig } from '../pipeline/lib/store.mjs';

const SKIP = new Set(['robots.txt', 'sitemap.xml', 'rss.xml', 'assets/voices.js', 'assets/voices.css']);
const VOICES_NOTE = '<p class="notice" role="note">의견 남기기는 PC의 미리보기에서만 눌러 보실 수 있습니다. 이 페이지에는 남긴 글을 저장할 곳이 없습니다.</p>';
const SEARCH_NOTE = '오늘 GitHub Trending에 오른 공개 도구를 비개발자도 알 수 있는 한국어로 풀어 주는 사이트의 미리보기입니다. 직무를 골라 도구를 보고, 쉬운 정도와 준비물, 따라 하기, 기간별 순위를 봅니다.';

/** 사이트 안 주소('/tool/x/#a')를, from('tool/y/index.html') 화면에서 본 상대 주소로 바꿉니다. 바깥 주소는 그대로 둡니다. */
export function relativize(url, from, base = '') {
  let u = String(url);
  if (base && (u === base || u.startsWith(`${base}/`))) u = u.slice(base.length) || '/';
  if (!u.startsWith('/') || u.startsWith('//')) return url;
  const m = /^([^?#]*)(.*)$/.exec(u);
  let file = m[1].slice(1);
  if (file === '' || file.endsWith('/')) file += 'index.html';
  const rel = path.posix.relative(path.posix.dirname(from), file) || path.posix.basename(file);
  return rel + m[2];
}

/** 의견 구역은 글을 받아 줄 서버가 있어야 움직입니다. 여기서는 제목과 안내 한 줄만 남기고, 스크립트와 꾸밈 파일도 뺍니다. */
export function dropVoices(text) {
  return text
    .replace(/(<section class="section voices"[^>]*>[\s\S]*?<\/h2>(?:\s*<\/div>)?)[\s\S]*?<\/section>/, (_all, head) => `${head}\n${VOICES_NOTE}\n</section>`)
    .replace(/<script[^>]+voices\.js[^>]*><\/script>\s*/g, '')
    .replace(/<link[^>]+voices\.css[^>]*>\s*/g, '');
}

/** 화면 한 장의 href·src·action 을 상대 주소로 바꾸고, 필요 없는 줄(rss, canonical, 공유용 meta)을 뺍니다. */
export function rewriteHtml(text, from, base = '') {
  return text
    .replace(/<link[^>]+(?:rel="canonical"|application\/rss\+xml)[^>]*>\s*/g, '')
    .replace(/<meta property="og:url"[^>]*>\s*/g, '')
    .replace(/\b(href|src|action)="([^"]*)"/g, (all, attr, url) => `${attr}="${relativize(url, from, base)}"`);
}

function walk(dir, prefix = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`]);
}

export function exportPrivate({ from = DIR.dist, to = path.join(DIR.cache, 'private-export'), base = loadConfig().site.url } = {}) {
  if (!fs.existsSync(path.join(from, 'index.html'))) throw new Error('dist 가 없습니다. 먼저 node build/build.mjs --drafts 를 돌려 주세요.');
  fs.rmSync(to, { recursive: true, force: true });
  const files = walk(from).filter((f) => !SKIP.has(f));
  const cleanBase = String(base || '').replace(/\/+$/, '');
  for (const f of files) {
    const out = path.join(to, f);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    if (f.endsWith('.html')) {
      let text = rewriteHtml(dropVoices(fs.readFileSync(path.join(from, f), 'utf8')), f, cleanBase);
      // 공유 단추에 남은 내 컴퓨터 주소(localhost)는 다른 기기에서 열리지 않으므로, 주소가 아직 없다는 것이 보이게 바꿉니다.
      if (/^http:\/\/(localhost|127\.0\.0\.1)/.test(cleanBase)) text = text.replaceAll(cleanBase, 'https://사이트-주소-미정');
      if (f === 'index.html') text = text.replace('</title>', `</title>\n<meta name="claude:search" content="${SEARCH_NOTE}">`);
      fs.writeFileSync(out, text, 'utf8');
    }
    else fs.copyFileSync(path.join(from, f), out);
  }
  return { to, files };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const { to, files } = exportPrivate();
    console.log(`비공개 미리보기 파일 ${files.length}개를 만들었습니다: ${to}`);
  } catch (e) {
    console.error(`내보내지 못했습니다: ${e.message}`);
    process.exitCode = 1;
  }
}
