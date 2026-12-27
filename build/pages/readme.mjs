// 설명서 번역문 화면(/tool/<slug>/readme/). 계약 2.7.
// - 번역문은 남의 글을 바꾼 것이라, 원문의 저작권 표시와 이용 조건 전문을 같은 화면에 함께 싣습니다.
// - 언제나 noindex 이고 사이트맵에 넣지 않습니다. 광고 금지: 이 화면에는 어떤 자리도 만들지 않습니다.
// - 이용 조건 원문(data/licenses/<slug>.json)이 없거나 비었으면 화면을 만들지 않습니다. 상세 화면(tool.mjs)도 같은 판단(readmeState)을 씁니다.
// - 번역문, 저작권 줄, 이용 조건 글, 구역 제목은 모두 바깥 글입니다. 번역문은 허용한 태그만 남기고, 나머지는 글자로만 넣습니다.
import { Marked } from 'marked';
import sanitizeHtml from 'sanitize-html';
import { page } from '../lib/layout.mjs';
import { html, raw, sectionTitle, dotDate, TOOL_BANNER, draftNotice } from '../components/index.mjs';
import { stripTracking } from '../../pipeline/draft/clean-source.mjs'; // 번역할 때 쓰는 것과 같은 함수. 남은 추적·추천인 꼬리표를 화면에서 한 번 더 뗍니다.

/** 번역문 화면에 꼭 적는 문장(계약 2.7) */
export const README_NOTICE =
  '만든 사람의 설명서를 AI가 한국어로 옮겨 바꾼 글입니다. 운영자가 한 문장씩 맞춰 보지는 않았습니다. 원문과 다르면 원문이 맞습니다. 이 번역문에도 원문과 같은 이용 조건이 적용됩니다. 만든 사람이 이 번역을 인정하거나 후원한 것이 아닙니다.';

const README_MAX_CHARS = 400000;
const OMITTED_MAX = 20;
const TITLE_MAX = 120;
const LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const HTTP_RE = /^https?:\/\/[^\s<>"']+$/i;
const GITHUB_RE = /^https:\/\/github\.com\/[^\s<>"']+$/;
/** 저작권 줄을 그대로 남기라는 이용 조건. 이 줄을 얻지 못했으면 번역문을 싣지 않습니다. */
const NEEDS_COPYRIGHT_RE = /^(?:MIT|BSD)(?:-|$)/i;

const text = (v) => (typeof v === 'string' ? v.trim() : '');

/** 번역문 화면의 주소 */
export function readmePath(tool) {
  return `${tool.path}readme/`;
}

export function pages(ctx) {
  return [...ctx.tools.values()]
    .filter((tool) => readmeState(tool).show)
    .map((tool) => ({ path: readmePath(tool), html: renderReadmePage(tool, ctx), indexable: false, lastmod: '' }));
}

// ---------- 실어도 되는지 ----------

const states = new WeakMap();

/**
 * 번역문을 실어도 되는지 봅니다. 상세 화면과 번역문 화면이 같은 답을 쓰도록 도구마다 한 번만 판단합니다.
 * @returns {{ show: boolean, body: string, why: string, problem: string }}
 *   body: 화면에 넣을 HTML(실을 때만)
 *   why: 싣지 않는 까닭의 갈래 — 'unknown'(저장소 사실 없음) | 'license'(이용 조건이 허락하지 않음) | 'none'(번역이 없거나 갖추지 못함)
 *   problem: 번역은 있는데 갖추지 못한 것이 있어 싣지 못할 때 운영자에게 알릴 말
 */
export function readmeState(tool) {
  if (!states.has(tool)) states.set(tool, judge(tool));
  return states.get(tool);
}

function judge(tool) {
  const no = (why, problem = '') => ({ show: false, body: '', why, problem });
  const lic = tool.repo?.license && typeof tool.repo.license === 'object' ? tool.repo.license : null;
  if (!lic) return no('unknown');
  if (lic.translateAllowed !== true) return no('license');
  const tr = tool.content?.translation;
  if (tr?.mode !== 'full' || !text(tr.markdown)) return no('none');
  const doc = tool.licenseDoc;
  if (!doc) return no('none', `이용 조건 원문(data/licenses/${tool.slug}.json)이 없거나 비어 있습니다`);
  if (doc.spdx !== lic.spdx) return no('none', `이용 조건 원문(data/licenses/${tool.slug}.json)의 이름이 저장소 사실의 이용 조건과 다릅니다`);
  if (NEEDS_COPYRIGHT_RE.test(doc.spdx) && !doc.copyright.length) return no('none', `이용 조건 원문(data/licenses/${tool.slug}.json)에 저작권 줄이 없습니다`);
  const body = renderReadme(tr.markdown);
  if (!body) return no('none', '번역문을 화면용으로 바꾸지 못했습니다');
  return { show: true, body, why: '', problem: '' };
}

// ---------- 화면 ----------

/** 옮기지 못한 구역: 제목 목록이 있으면 목록으로, 없으면 앞부분만 옮겼다는 말만 */
function omittedBlock(tr) {
  const titles = (Array.isArray(tr.omittedSections) ? tr.omittedSections : []).map(text).filter(Boolean).slice(0, OMITTED_MAX);
  if (titles.length) {
    return html`<div class="readme-omitted"><p>설명서가 길어 아래 구역은 옮기지 못했습니다. 원문에서 봐 주세요.</p><ul class="bullets">${titles.map(
      (t) => html`<li class="orig-text">${t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX)}…` : t}</li>`,
    )}</ul></div>`;
  }
  return tr.truncated === true ? html`<p>설명서가 길어 앞부분만 옮겼습니다. 나머지는 원문에서 봐 주세요.</p>` : '';
}

/** 접는 상자 "원문의 저작권과 이용 조건": 저작권 줄, 이용 조건 전문, NOTICE, 원문 주소 */
function licenseBlock(tool) {
  const doc = tool.licenseDoc;
  const url = GITHUB_RE.test(doc.url) ? doc.url : tool.url;
  return html`<details class="license-doc">
<summary class="btn btn-line btn-block">원문의 저작권과 이용 조건</summary>
<div class="license-doc__body">
${doc.copyright.length ? html`<h3>저작권 표시</h3>\n<ul class="license-doc__copyright">${doc.copyright.map((line) => html`<li class="orig-text">${line}</li>`)}</ul>\n` : ''}<h3>이용 조건 전문 (${doc.spdx})</h3>
<pre class="license-doc__text">${doc.text}</pre>
${doc.notice ? html`<h3>알림 글(NOTICE) 전문</h3>\n<pre class="license-doc__text">${doc.notice}</pre>\n` : ''}<p>이용 조건 원문 주소: <a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a></p>
</div>
</details>`;
}

function renderReadmePage(tool, ctx) {
  const tr = tool.content.translation;
  const doc = tool.licenseDoc;
  const author = LOGIN_RE.test(String(tool.repo.ownerLogin ?? '')) ? tool.repo.ownerLogin : tool.fullName.split('/')[0];
  const translatedAt = dotDate(tr.translatedAt);
  const meta = [`만든 사람 ${author}`, `이용 조건 ${doc.spdx}`, translatedAt ? `옮긴 날 ${translatedAt}` : ''].filter(Boolean);
  const original = html`<a class="btn btn-line btn-block" href="${tool.url}#readme" target="_blank" rel="noopener noreferrer">원문 설명서 보기</a>`;

  const main = html`${draftNotice(tool, '번역문')}
<div class="page-head tool-head">
<h1 class="page-title">${tool.name} 설명서</h1>
<p class="tool-head__orig"><span class="orig-text">${tool.fullName}</span><span class="tag-mini">비공식 번역</span></p>
</div>
<section class="section" id="readme-about" aria-labelledby="readme-about-title">
${sectionTitle('읽기 전에', { id: 'readme-about-title' })}
<div class="card readme-box">
<p>${README_NOTICE}</p>
<p>아래에 적힌 주장은 만든 사람의 말이며, 이 사이트의 판단이 아닙니다.</p>
<p class="note readme-meta">${meta.join(' · ')}</p>
${doc.copyright.length ? html`<p class="note readme-meta orig-text">${doc.copyright.map((line, i) => html`${i ? raw('<br>') : ''}${line}`)}</p>\n` : ''}${
    tr.sponsorsRemoved === true ? html`<p>후원사 소개는 옮기지 않았습니다. 원문에서 보실 수 있습니다.</p>\n` : ''
  }${omittedBlock(tr)}
${licenseBlock(tool)}
${original}
</div>
</section>
<section class="section" id="readme-text" aria-labelledby="readme-text-title">
${sectionTitle('한국어로 옮긴 설명서', { id: 'readme-text-title' })}
<div class="card readme-text"><div class="prose">${raw(readmeState(tool).body)}</div></div>
</section>
<section class="section">
<div class="btn-row"><a class="btn btn-primary" href="${tool.path}">도구 화면으로 돌아가기</a><a class="btn btn-line" href="/contact/#takedown">삭제 요청</a></div>
</section>`;

  return page({
    ctx,
    title: tool.name === tool.fullName ? `${tool.fullName} 설명서 한국어 번역` : `${tool.name} 설명서 한국어 번역 (${tool.fullName})`,
    description: `${tool.fullName} 설명서를 AI가 한국어로 옮긴 글입니다. 원문과 다르면 원문이 맞습니다.`,
    path: readmePath(tool),
    indexable: false, // 언제나 검색에 열지 않습니다(계약 2.7).
    activeTab: '',
    banner: TOOL_BANNER,
    main,
    styles: ['/assets/tool.css'],
  });
}

// ---------- 번역문(마크다운) 거르기 ----------

const markdown = new Marked({ gfm: true, breaks: false });

const README_TAGS = ['h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'em', 'strong', 'del', 'a', 'table', 'thead', 'tbody', 'tr', 'th', 'td'];
const ALIGN = [{ name: 'align', values: ['left', 'center', 'right'] }];

const SANITIZE_OPTIONS = {
  allowedTags: README_TAGS,
  allowedAttributes: { a: ['href', 'rel'], th: ALIGN, td: ALIGN, ol: ['start'] },
  allowedSchemes: ['http', 'https'],
  allowedSchemesByTag: {},
  allowedSchemesAppliedToAttributes: ['href'],
  allowProtocolRelative: false,
  // 아래 태그는 태그와 함께 안의 글자까지 버립니다.
  nonTextTags: ['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'svg', 'math', 'template', 'title', 'head', 'textarea', 'select', 'option', 'button', 'form', 'noscript', 'noembed', 'noframes', 'xmp', 'plaintext', 'audio', 'video', 'canvas', 'map'],
  transformTags: {
    // 화면의 큰 제목(h1)은 하나뿐이어야 하므로 설명서 제목은 두 단계씩 내립니다.
    h1: 'h3',
    h2: 'h4',
    h3: 'h5',
    h4: 'h6',
    h5: 'h6',
    b: 'strong',
    i: 'em',
    s: 'del',
    strike: 'del',
    // 그림은 싣지 않고 대체 글자만 남깁니다(바깥 그림을 부르지 않습니다).
    img: (tagName, attribs) => ({ tagName: 'span', attribs: {}, text: text(attribs.alt) ? `[그림: ${text(attribs.alt)}] ` : '' }),
    // 링크는 http/https 전체 주소만 남깁니다. 그 밖(javascript:, 상대 주소 등)은 글자만 남깁니다.
    a: (tagName, attribs) => {
      const href = text(attribs.href).replace(/^https?(?=:)/i, (scheme) => scheme.toLowerCase());
      return HTTP_RE.test(href) ? { tagName: 'a', attribs: { href: stripTracking(href), rel: 'nofollow noopener' } } : { tagName: 'span', attribs: {} };
    },
    ol: (tagName, attribs) => ({ tagName: 'ol', attribs: /^\d{1,6}$/.test(String(attribs.start ?? '')) ? { start: attribs.start } : {} }),
  },
};

// 거른 뒤 한 번 더 확인: 남은 태그가 모두 아래 모양이어야 합니다. 하나라도 다르면 번역문을 통째로 싣지 않습니다.
const CLEAN_TAG_RE = new RegExp(
  `^(?:</(?:${README_TAGS.join('|')})>|<(?:${README_TAGS.filter((t) => t !== 'a').join('|')})(?: align="(?:left|center|right)"| start="\\d{1,6}")?(?: /)?>|<a href="https?://[^"\\s<>]+" rel="nofollow noopener">)$`,
);

function isCleanHtml(s) {
  for (const m of s.matchAll(/<[^>]*>?/g)) if (!CLEAN_TAG_RE.test(m[0])) return false;
  return true;
}

/**
 * 번역문 마크다운을 화면에 넣을 HTML 로 바꿉니다.
 * 허용: 제목, 문단, 목록, 표, 코드, 강조, 링크(http/https + rel="nofollow noopener"), 인용.
 * 그림은 대체 글자로 바꾸고, 스크립트·스타일·iframe·이벤트 속성은 없앱니다.
 * 바꾸지 못했거나 확인을 통과하지 못하면 '' 를 돌려줍니다.
 */
export function renderReadme(md) {
  if (typeof md !== 'string' || !md.trim() || md.length > README_MAX_CHARS) return '';
  try {
    const clean = sanitizeHtml(markdown.parse(md, { async: false }), SANITIZE_OPTIONS).trim();
    return clean && isCleanHtml(clean) ? clean : '';
  } catch {
    return '';
  }
}
