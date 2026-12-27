// 모든 화면의 겉틀: <head>, 상단 바, 접히는 메뉴, 본문, 바닥글, 하단 고정 탭.
// 검색 차단(noindex) 규칙은 여기서 한 번 더 잠급니다:
//   site.launched 가 false 이거나, 화면이 indexable 이 아니거나, 미리보기(--drafts) 빌드이면 noindex.
import { html, raw, isRaw } from './html.mjs';
import { currentCtx, voicesMode } from './data.mjs';

/** 하단 고정 탭 4개(계약 7절) */
export const TABS = [
  { id: 'today', label: '오늘', path: '/' },
  { id: 'easy', label: '쉬운 것만', path: '/easy/' },
  { id: 'rank', label: '순위', path: '/rank/' },
  { id: 'guide', label: '처음이세요', path: '/guide/' },
];

/** 접히는 메뉴 */
export const MENU = [
  ...TABS,
  { id: 'rules', label: '판정 규칙', path: '/rules/' },
  { id: 'about', label: '소개', path: '/about/' },
  { id: 'contact', label: '문의', path: '/contact/' },
];

/** 바닥글 링크 */
export const FOOTER_LINKS = [
  { label: '소개', path: '/about/' },
  { label: '검수 원칙', path: '/review-policy/' },
  { label: '개인정보처리방침', path: '/privacy/' },
  { label: '문의', path: '/contact/' },
  { label: '삭제 요청', path: '/contact/#takedown' },
];

const VOICES_LINK = { label: '의견 남기기 약속', path: '/voices-policy/' };

export const PREVIEW_NOTICE = '미리보기: 검수 전 초안이 섞여 있습니다. 공개 사이트에는 보이지 않습니다.';

const ASSET_RE = /^\/assets\/[A-Za-z0-9._/-]+$/;
const PATH_RE = /^\/[A-Za-z0-9._\-/]*$/;

function asHtml(v) {
  if (v === null || v === undefined || v === false) return '';
  if (Array.isArray(v)) return v.map(asHtml);
  return isRaw(v) ? v : raw(v);
}

/** 우리 꾸밈·스크립트 파일 주소에 판 번호를 붙입니다(브라우저가 옛 파일을 쓰지 않게). */
export function assetUrl(p, ctx = currentCtx()) {
  if (!ASSET_RE.test(p) || p.includes('..')) throw new Error(`꾸밈·스크립트 파일은 /assets/ 아래의 우리 파일만 쓸 수 있습니다: ${String(p).slice(0, 80)}`);
  return ctx.assetVersion ? `${p}?v=${ctx.assetVersion}` : p;
}

/** 이 화면이 검색에 열리는지(= noindex 를 붙이지 않는지) */
export function canIndex(indexable, ctx = currentCtx()) {
  return indexable === true && ctx.config.site.launched === true && !ctx.mode.drafts;
}

/**
 * 완성된 HTML 문서를 만듭니다.
 * @param {object} p
 * @param {string} p.title        화면 제목(뒤에 사이트 이름이 붙습니다. 홈은 비워 둡니다)
 * @param {string} p.description  검색·공유에 보일 설명(없으면 사이트 설명)
 * @param {string} p.path         이 화면의 주소. '/'로 시작(예: '/tool/a--b/')
 * @param {boolean} p.indexable   검색에 열어도 되는 화면인지(승인된 글이 있는 화면만 true)
 * @param {string} p.activeTab    하단 탭 중 켜진 것: 'today' | 'easy' | 'rank' | 'guide' | ''
 * @param {string} p.width        PC 에서의 너비: '' 긴 글(720px) | 'list' 목록만 있는 화면(920px) | 'wide' 두 단(1160px, 첫 화면)
 * @param {*} p.main              본문. html`...` 결과를 넘깁니다(글자열은 HTML 로 그대로 들어가므로 바깥 글을 직접 이어 붙이지 않습니다)
 * @param {*} p.banner            상단 바 바로 아래에 넣을 얇은 띠(html`...`). 예: 상세 화면의 "오늘 목록 보기" 띠
 * @param {*} p.head              <head> 에 더 넣을 것(html`...`)
 * @param {string[]} p.scripts    더 넣을 스크립트 주소('/assets/…' 만)
 * @param {string[]} p.styles     더 넣을 꾸밈 파일 주소('/assets/…' 만)
 * @param {object} p.ctx          안 주면 가장 최근에 loadSiteData 로 만든 것을 씁니다
 * @returns {string}
 */
export function page({
  title = '',
  description = '',
  path = '/',
  indexable = false,
  activeTab = '',
  width = '',
  main = '',
  banner = '',
  head = '',
  scripts = [],
  styles = [],
  ctx = currentCtx(),
} = {}) {
  if (typeof path !== 'string' || !PATH_RE.test(path) || path.includes('..')) {
    throw new Error(`화면 주소 형식이 아닙니다: ${String(path).slice(0, 80)}`);
  }
  const site = ctx.config.site;
  const drafts = !!ctx.mode.drafts;
  const open = canIndex(indexable, ctx);
  const fullTitle = title && title !== site.name ? `${title} · ${site.name}` : `${site.name} — ${site.tagline}`;
  const desc = description || site.description;
  const canonical = `${ctx.base}${path}`;
  const robots = open ? '' : html`<meta name="robots" content="${drafts ? 'noindex, nofollow' : 'noindex'}">\n`;
  const verify = open
    ? html`${site.verification?.google ? html`<meta name="google-site-verification" content="${site.verification.google}">\n` : ''}${
        site.verification?.naver ? html`<meta name="naver-site-verification" content="${site.verification.naver}">\n` : ''
      }`
    : '';

  const menuItems = MENU.map(
    (m) => html`<li><a href="${m.path}"${m.id === activeTab ? raw(' aria-current="page"') : ''}>${m.label}</a></li>`,
  );
  const tabItems = TABS.map(
    (t) => html`<a href="${t.path}"${t.id === activeTab ? raw(' aria-current="page"') : ''}>${t.label}</a>`,
  );
  // '의견 남기기 약속' 화면은 의견 기능이 보일 때만 있으므로 링크도 그때만 넣습니다.
  const footer = voicesMode(ctx).shown ? FOOTER_LINKS.flatMap((l) => (l.path === '/privacy/' ? [VOICES_LINK, l] : [l])) : FOOTER_LINKS;
  const footLinks = footer.map((l) => html`<li><a href="${l.path}">${l.label}</a></li>`);

  const doc = html`<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${fullTitle}</title>
<meta name="description" content="${desc}">
${robots}${verify}<link rel="canonical" href="${canonical}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${site.name}">
<meta property="og:title" content="${fullTitle}">
<meta property="og:description" content="${desc}">
<meta property="og:url" content="${canonical}">
<meta property="og:locale" content="ko_KR">
<meta name="twitter:card" content="summary">
<meta name="format-detection" content="telephone=no">
<meta name="theme-color" content="#1C2A86">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/rss+xml" title="${site.name} 새 글" href="/rss.xml">
<link rel="stylesheet" href="${assetUrl('/assets/base.css', ctx)}">
${styles.map((s) => html`<link rel="stylesheet" href="${assetUrl(s, ctx)}">\n`)}${asHtml(head)}</head>
<body${drafts ? raw(' class="is-preview"') : ''}>
<a class="skip" href="#main">본문으로 건너뛰기</a>
${drafts ? html`<p class="preview-band" role="note">${PREVIEW_NOTICE}</p>` : ''}
<header class="site-header">
<div class="site-header__in">
<a class="logo" href="/">${site.name}</a>
<span class="tag-mini">비공식</span>${drafts && site.nameIsProvisional ? html`<span class="tag-mini tag-mini--soft">가칭</span>` : ''}
<form class="site-search" action="/search/" method="get" role="search">
<input type="search" name="q" aria-label="낱말로 도구 찾기" placeholder="낱말로 도구 찾기" maxlength="60" autocomplete="off" enterkeyhint="search">
<button type="submit" aria-label="찾기"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg></button>
</form>
<details class="site-menu" data-menu>
<summary><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg><span>메뉴</span></summary>
<nav class="site-menu__panel" aria-label="전체 메뉴"><ul>${menuItems}</ul></nav>
</details>
</div>
<nav class="site-nav" aria-label="위쪽 메뉴"><ul>${menuItems}</ul></nav>
</header>
${asHtml(banner)}<main id="main" class="wrap${width === 'wide' || width === 'list' ? ` wrap--${width}` : ''}" tabindex="-1">
${asHtml(main)}
</main>
<footer class="site-footer">
<div class="wrap">
<p>${site.unofficialNotice}</p>
<p>도구가 좋다거나 써도 괜찮다고 판단하지 않습니다. 도구마다 있는 '쓰기 전에 확인'을 읽어 주세요.</p>
<p>자료 출처: GitHub에 공개된 자료와 Trending 첫 화면(하루 한 번). 설명서 번역은 이용 조건이 허락한 것만 싣습니다.</p>
${site.ads?.enabled && site.launched ? html`<p>이 사이트에는 광고가 실립니다.</p>` : ''}<ul class="site-footer__links">${footLinks}</ul>
</div>
</footer>
<nav class="tabbar" aria-label="주요 메뉴"><div class="tabbar__in">${tabItems}</div></nav>
<script src="${assetUrl('/assets/app.js', ctx)}" defer></script>
${scripts.map((s) => html`<script src="${assetUrl(s, ctx)}" defer></script>\n`)}</body>
</html>
`;
  return doc.toString();
}
