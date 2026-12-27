// 사이트 생성기. build/pages/*.mjs 를 모두 불러 dist/ 를 만듭니다.
//   node build/build.mjs            보통 빌드(승인된 글만)
//   node build/build.mjs --drafts   미리보기 빌드(초안도 "검수 전 초안" 표시로 보여 줌. 모든 화면 noindex)
//   node build/build.mjs --base=https://example.com   사이트 주소를 바꿔서 만들기
// 실패하면 dist 는 그대로 둡니다: 임시 폴더에 다 만든 뒤 마지막에 한 번에 바꿔 넣습니다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ROOT } from '../pipeline/lib/paths.mjs';
import { loadSiteData } from './lib/data.mjs';
import { page } from './lib/layout.mjs';
import { html, esc } from './lib/html.mjs';
import { shareImageSvg } from './components/share.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PAGE_PATH_RE = /^\/(?:[A-Za-z0-9._-]+\/)*(?:[A-Za-z0-9._-]+)?$/;
const FILE_EXT_RE = /\.(html|xml|txt|svg|json)$/;
const NOINDEX_RE = /<meta\s+name="robots"\s+content="[^"]*noindex/i;
const PUBLISHER_RE = /^pub-\d{10,20}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 사람이 읽을 한국어 설명이 담긴 빌드 오류 */
export class BuildError extends Error {}

function rel(file) {
  const r = path.relative(ROOT, file);
  return (r.startsWith('..') ? path.basename(file) : r).replace(/\\/g, '/');
}

/** 화면 주소 -> dist 안의 파일 경로. '/' -> index.html, '/a/b/' -> a/b/index.html, '/404.html' -> 404.html */
export function fileForPath(pagePath) {
  if (typeof pagePath !== 'string' || !PAGE_PATH_RE.test(pagePath) || pagePath.split('/').some((seg) => seg === '.' || seg === '..')) {
    throw new Error(`화면 주소 형식이 아닙니다: ${String(pagePath).slice(0, 80)}`);
  }
  const p = pagePath.slice(1);
  if (p === '' || p.endsWith('/')) return `${p}index.html`;
  if (FILE_EXT_RE.test(p)) return p;
  return `${p}/index.html`;
}

function isHtmlFile(file) {
  return file.endsWith('.html');
}

function xmlText(v) {
  // XML 에 넣을 수 없는 제어 문자를 빼고 글자 처리합니다.
  return esc(String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''));
}

function listFiles(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...listFiles(full, base));
    else if (ent.isFile()) out.push(path.relative(base, full).replace(/\\/g, '/'));
  }
  return out.sort();
}

function assetVersionOf(assetsDir) {
  const hash = crypto.createHash('sha1');
  for (const f of listFiles(assetsDir)) {
    hash.update(f);
    hash.update(fs.readFileSync(path.join(assetsDir, f)));
  }
  return hash.digest('hex').slice(0, 8);
}

function writeOut(tmp, file, text) {
  const full = path.join(tmp, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text, 'utf8');
}

/** build/pages 의 모듈을 모두 불러 화면 목록을 모읍니다. 오류가 나면 어느 모듈인지 알립니다. */
async function collectPages(ctx, pagesDir) {
  const files = fs.existsSync(pagesDir)
    ? fs.readdirSync(pagesDir).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs')).sort()
    : [];
  const pages = [];
  const owner = new Map();
  for (const f of files) {
    const full = path.join(pagesDir, f);
    try {
      const mod = await import(pathToFileURL(full).href);
      if (typeof mod.pages !== 'function') throw new Error('pages(ctx) 함수를 내보내지 않습니다.');
      const list = await mod.pages(ctx);
      if (!Array.isArray(list)) throw new Error('pages(ctx) 가 배열을 돌려주지 않았습니다.');
      for (const p of list) {
        const file = fileForPath(p?.path);
        const body = p.html === null || p.html === undefined ? '' : String(p.html);
        if (!body) throw new Error(`${p.path} 화면의 내용(html)이 비어 있습니다.`);
        if (owner.has(file)) throw new Error(`${p.path} 화면을 ${owner.get(file)} 도 만들고 있습니다. 한 주소는 한 모듈만 만듭니다.`);
        owner.set(file, f);
        pages.push({ path: p.path, file, html: body, indexable: p.indexable === true, lastmod: DATE_RE.test(p.lastmod) ? p.lastmod : '', module: f });
      }
    } catch (e) {
      throw new BuildError(`화면 모듈 ${rel(full)} 에서 오류가 났습니다: ${e?.message || e}`, { cause: e });
    }
  }
  return pages;
}

function notFoundPage(ctx) {
  return page({
    ctx,
    title: '화면을 찾을 수 없습니다',
    path: '/404.html',
    indexable: false,
    main: html`<div class="page-head"><h1 class="page-title">화면을 찾을 수 없습니다</h1><p class="lead">주소가 바뀌었거나 없어진 화면입니다. 위 검색창에서 찾아 보셔도 됩니다.</p><p><a class="btn btn-primary" href="/">오늘 목록 보기</a></p></div>`,
  });
}

function sitemapXml(ctx, openPages) {
  const urls = openPages.map(
    (p) => `<url><loc>${xmlText(ctx.base + p.path)}</loc>${p.lastmod ? `<lastmod>${p.lastmod}</lastmod>` : ''}</url>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}${urls.length ? '\n' : ''}</urlset>\n`;
}

function robotsTxt(ctx, open) {
  // 출시 전이거나 미리보기 빌드이면 사이트 전체를 검색에서 막습니다.
  return open ? `User-agent: *\nAllow: /\n\nSitemap: ${ctx.base}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n';
}

function rssXml(ctx) {
  const site = ctx.config.site;
  const items = [...ctx.tools.values()]
    .filter((t) => t.isApproved && !t.isGone)
    .sort((a, b) => String(b.content.review?.approvedAt || '').localeCompare(String(a.content.review?.approvedAt || '')))
    .slice(0, 30)
    .map((t) => {
      const url = ctx.base + t.path;
      const when = Date.parse(t.content.review?.approvedAt || '');
      return `<item><title>${xmlText(t.content.koName || t.fullName)}</title><link>${xmlText(url)}</link><guid isPermaLink="true">${xmlText(url)}</guid>${
        Number.isNaN(when) ? '' : `<pubDate>${new Date(when).toUTCString()}</pubDate>`
      }<description>${xmlText(t.content.what || '')}</description></item>`;
    });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel>\n<title>${xmlText(site.name)}</title><link>${xmlText(ctx.base + '/')}</link><description>${xmlText(
    site.description,
  )}</description><language>ko</language>\n${items.join('\n')}${items.length ? '\n' : ''}</channel></rss>\n`;
}

/** 사이트 안 링크(href="/…") 가운데 만들어지지 않은 곳을 찾습니다(알림용). */
function missingLinks(pages, produced) {
  const missing = new Set();
  for (const p of pages) {
    if (!isHtmlFile(p.file)) continue;
    for (const m of p.html.matchAll(/\shref="(\/[^"#?]*)/g)) {
      const target = m[1];
      if (target.startsWith('//') || produced.has(target.slice(1))) continue;
      let file;
      try {
        file = fileForPath(target);
      } catch {
        missing.add(target);
        continue;
      }
      if (!produced.has(file)) missing.add(target);
    }
  }
  return [...missing].sort();
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function withRetry(fn, times = 5) {
  for (let i = 0; ; i++) {
    try {
      return fn();
    } catch (e) {
      if (i >= times - 1 || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(e.code)) throw e;
      sleep(120 * (i + 1));
    }
  }
}

function rmDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
}

/** 다 만든 임시 폴더를 dist 자리에 바꿔 넣습니다. */
function swapInto(tmp, outDir) {
  const old = `${tmp}-old`;
  fs.mkdirSync(path.dirname(outDir), { recursive: true });
  if (!fs.existsSync(outDir)) {
    withRetry(() => fs.renameSync(tmp, outDir));
    return;
  }
  let moved = false;
  try {
    withRetry(() => fs.renameSync(outDir, old));
    moved = true;
  } catch {
    moved = false;
  }
  if (moved) {
    try {
      withRetry(() => fs.renameSync(tmp, outDir));
    } catch (e) {
      try {
        fs.renameSync(old, outDir); // 되돌려 놓기
      } catch {
        /* 그사이 다른 빌드가 dist 를 채웠으면 그대로 둡니다 */
      }
      throw e;
    }
    rmDir(old);
    return;
  }
  // 다른 프로그램이 dist 폴더를 잡고 있어 폴더째 바꾸지 못할 때: 안의 내용만 바꿉니다.
  for (const name of fs.readdirSync(outDir)) rmDir(path.join(outDir, name));
  fs.cpSync(tmp, outDir, { recursive: true });
  rmDir(tmp);
}

function tmpParentFor(outDir) {
  // 이름 바꾸기가 되도록 dist 와 같은 디스크에 둡니다. 저장소 안이면 .cache(저장소에 올리지 않는 곳)를 씁니다.
  const inRoot = !path.relative(ROOT, outDir).startsWith('..') && !path.isAbsolute(path.relative(ROOT, outDir));
  return inRoot ? path.join(ROOT, '.cache') : path.dirname(outDir);
}

function cleanStale(parent) {
  if (!fs.existsSync(parent)) return;
  for (const name of fs.readdirSync(parent)) {
    if (!/^dist-build-\d+-\d+(-old)?$/.test(name)) continue;
    const full = path.join(parent, name);
    try {
      if (Date.now() - fs.statSync(full).mtimeMs > 10 * 60 * 1000) rmDir(full);
    } catch {
      /* 못 지워도 빌드는 계속합니다 */
    }
  }
}

/**
 * 사이트를 만듭니다.
 * @param {object} opt
 * @param {boolean} opt.drafts   미리보기 빌드
 * @param {string}  opt.base     사이트 주소(기본은 config.site.url)
 * @param {string}  opt.root     data/ 와 content/ 가 있는 폴더(시험용)
 * @param {string}  opt.outDir   만들 곳(기본 dist/)
 * @param {string}  opt.pagesDir 화면 모듈 폴더(기본 build/pages)
 * @param {object}  opt.config   설정(시험용)
 * @returns {Promise<{ ok: true, summary: string, pages: number, indexable: number, outDir: string, warnings: string[] }>}
 */
export async function build({
  drafts = false,
  base = '',
  root = ROOT,
  outDir = path.join(ROOT, 'dist'),
  pagesDir = path.join(HERE, 'pages'),
  assetsDir = path.join(HERE, 'assets'),
  publicDir = path.join(ROOT, 'public'),
  config,
  now = new Date(),
} = {}) {
  let ctx;
  try {
    ctx = loadSiteData({ drafts, root, base, now, ...(config ? { config } : {}) });
  } catch (e) {
    throw new BuildError(`자료를 읽다가 오류가 났습니다: ${e?.message || e}`, { cause: e });
  }
  ctx.assetVersion = assetVersionOf(assetsDir);
  const site = ctx.config.site;
  const siteOpen = site.launched === true && !ctx.mode.drafts;

  const tmpParent = tmpParentFor(outDir);
  fs.mkdirSync(tmpParent, { recursive: true });
  cleanStale(tmpParent);
  const tmp = path.join(tmpParent, `dist-build-${process.pid}-${Date.now()}`);
  rmDir(tmp);
  fs.mkdirSync(tmp, { recursive: true });

  try {
    // 1) 화면 모으기
    const pages = await collectPages(ctx, pagesDir);
    if (!pages.some((p) => p.path === '/')) throw new BuildError('첫 화면(/)을 만드는 화면 모듈이 없습니다.');
    if (!pages.some((p) => p.file === '404.html')) {
      pages.push({ path: '/404.html', file: '404.html', html: notFoundPage(ctx), indexable: false, lastmod: '', module: 'build.mjs' });
    }

    // 2) 검색 규칙 확인: 검색에 열지 않는 화면에는 반드시 noindex 가 있어야 합니다.
    for (const p of pages) {
      if (!isHtmlFile(p.file)) continue;
      const hasNoindex = NOINDEX_RE.test(p.html);
      p.open = siteOpen && p.indexable && !hasNoindex;
      if (!p.open && !hasNoindex) {
        throw new BuildError(
          `화면 모듈 build/pages/${p.module} 의 ${p.path} 화면에 검색 차단 표시(noindex)가 없습니다. layout 의 page() 로 만들고 indexable 값을 맞춰 주세요.`,
        );
      }
    }
    const openPages = pages.filter((p) => p.open && p.file !== '404.html');

    // 3) 파일 쓰기: public -> 꾸밈 파일 -> 화면 순서(뒤의 것이 앞의 것을 덮습니다)
    if (fs.existsSync(publicDir)) fs.cpSync(publicDir, tmp, { recursive: true });
    fs.cpSync(assetsDir, path.join(tmp, 'assets'), { recursive: true, filter: (src) => !src.endsWith('.test.mjs') });
    for (const p of pages) writeOut(tmp, p.file, p.html);

    // 4) 공유용 그림, 사이트맵, robots, RSS, (광고가 켜졌을 때만) ads.txt
    for (const tool of ctx.tools.values()) writeOut(tmp, `share/${tool.slug}.svg`, shareImageSvg(tool, { ctx }));
    writeOut(tmp, 'sitemap.xml', sitemapXml(ctx, openPages));
    writeOut(tmp, 'robots.txt', robotsTxt(ctx, siteOpen));
    writeOut(tmp, 'rss.xml', rssXml(ctx));
    const warnings = [...ctx.warnings];
    if (site.launched === true && /^https?:\/\/(localhost|127\.0\.0\.1)([:/]|$)/i.test(ctx.base)) {
      warnings.push(`출시(launched)로 되어 있는데 사이트 주소가 아직 이 PC 주소(${ctx.base})입니다. config/site.json 의 url 을 실제 주소로 바꾸거나 --base=<주소> 를 붙여 주세요.`);
    }
    if (site.ads?.enabled === true) {
      if (PUBLISHER_RE.test(String(site.ads.publisherId || ''))) {
        writeOut(tmp, 'ads.txt', `google.com, ${site.ads.publisherId}, DIRECT, f08c47fec0942fa0\n`);
      } else {
        warnings.push('광고가 켜져 있지만 게시자 번호(ads.publisherId)가 "pub-숫자" 모양이 아니라 ads.txt 를 만들지 않았습니다.');
      }
    }

    // 5) 아직 없는 화면으로 가는 링크 알림
    const produced = new Set(listFiles(tmp));
    const missing = missingLinks(pages, produced);
    if (missing.length) {
      warnings.push(`아직 만들어지지 않은 화면으로 가는 링크가 ${missing.length}곳 있습니다: ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? ' …' : ''}`);
    }

    // 6) 바꿔 넣기
    swapInto(tmp, outDir);

    const screens = pages.filter((p) => isHtmlFile(p.file)).length;
    const summary = `화면 ${screens}개를 만들었습니다(검색에 여는 화면 ${openPages.length}개).${ctx.mode.drafts ? ' 미리보기 빌드입니다.' : ''}`;
    return { ok: true, summary, pages: screens, indexable: openPages.length, outDir, warnings };
  } catch (e) {
    rmDir(tmp);
    if (e instanceof BuildError) throw e;
    throw new BuildError(`사이트를 만들다가 오류가 났습니다: ${e?.message || e}`, { cause: e });
  }
}

/** 명령줄에서 부르는 곳. { ok, summary } 를 돌려줍니다(종료 코드는 맨 아래에서 정합니다). */
export async function main(argv = process.argv.slice(2)) {
  const opt = { drafts: false, base: '' };
  for (const a of argv) {
    if (a === '--drafts') opt.drafts = true;
    else if (a.startsWith('--base=')) opt.base = a.slice('--base='.length);
    else {
      const summary = `모르는 옵션입니다: ${a} (쓸 수 있는 옵션: --drafts, --base=<주소>)`;
      console.error(summary);
      return { ok: false, summary };
    }
  }
  try {
    const result = await build(opt);
    console.log(result.summary);
    for (const w of result.warnings) console.log(`참고: ${w}`);
    return { ok: true, summary: result.summary };
  } catch (e) {
    const summary = e instanceof BuildError ? e.message : `사이트를 만들다가 오류가 났습니다: ${e?.message || e}`;
    console.error(summary);
    console.error('dist 폴더는 바꾸지 않았습니다.');
    return { ok: false, summary };
  }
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
