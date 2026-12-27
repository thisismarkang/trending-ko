// 소개(/about/), 검수 원칙(/review-policy/), 개인정보처리방침(/privacy/), 문의(/contact/) 화면과,
// 의견 기능을 켰을 때만 만드는 의견 남기기 약속(/voices-policy/) 화면.
// 글은 content/pages/<이름>.md 에 있고, 운영자가 읽고 고칩니다.
//
// 이 파일은 안내 글(guide.mjs)과 판정 규칙(rules.mjs)이 같이 쓰는 도우미도 내보냅니다:
//   parseFrontMatter(글)  -> { meta, body }      맨 위 머리말(--- 로 감싼 "이름: 값" 줄)을 읽습니다.
//   readDoc(파일)         -> { meta, body } | null
//   isConfirmed(doc)      -> 운영자가 확인한 글인지(status: confirmed)
//   renderMarkdown(글)    -> 화면에 넣을 HTML(marked 로 바꾼 뒤 sanitize-html 로 거릅니다)
//   renderBody(글, { ctx }) -> 위와 같되, 한 줄짜리 {{이름}} 자리에 설정에서 만든 상자를 넣습니다.
//
// 검색 규칙: 머리말의 status 가 confirmed 인 글만 indexable 로 넘깁니다.
//   draft-for-operator(운영자 확인 전)이거나 파일이 없으면 noindex 입니다.
//   출시 전(launched=false)과 미리보기(--drafts)는 layout 이 한 번 더 막습니다.
import fs from 'node:fs';
import path from 'node:path';
import { Marked } from 'marked';
import sanitizeHtml from 'sanitize-html';
import { ROOT } from '../../pipeline/lib/paths.mjs';
import { isValidFullName } from '../../pipeline/lib/slug.mjs';
import { page } from '../lib/layout.mjs';
import { voicesMode } from '../lib/data.mjs';
import { html, raw, safeUrl, easeBadge, easeNote, dotDate, chevron } from '../components/index.mjs';

/** 이 화면들이 같이 쓰는 꾸밈 파일 */
export const PROSE_CSS = '/assets/prose.css';

export const STATUS_DRAFT = 'draft-for-operator';
export const STATUS_CONFIRMED = 'confirmed';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const KEY_RE = /^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/;
const ID_RE = /^[a-z][a-z0-9-]{0,39}$/;
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
const REPO_URL_RE = /^https:\/\/github\.com\/([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/;
const BLOCK_RE = /^\{\{\s*([a-z][a-z0-9-]*)\s*\}\}$/;
/** 겉틀(layout)이 이미 쓰는 id. 글 속 제목에 같은 id 를 붙이지 못하게 합니다. */
const RESERVED_IDS = ['main'];

// ---------- 머리말 읽기 ----------

function unquote(v) {
  const s = v.trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) return s.slice(1, -1);
  return s;
}

/**
 * 마크다운 글의 맨 위 머리말을 읽습니다.
 *   ---
 *   title: 소개
 *   status: draft-for-operator
 *   ---
 *   본문…
 * 머리말은 "이름: 값" 한 줄씩입니다. '#' 으로 시작하는 줄은 메모로 보고 건너뜁니다.
 * 머리말이 없거나 닫는 --- 가 없으면 meta 는 빈 값이고 글 전체가 본문입니다.
 */
export function parseFrontMatter(text) {
  let t = String(text ?? '');
  if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
  const lines = t.replace(/\r\n?/g, '\n').split('\n');
  const meta = {};
  if (lines[0]?.trim() !== '---') return { meta, body: lines.join('\n').trim() };
  const end = lines.findIndex((line, i) => i > 0 && line.trim() === '---');
  if (end === -1) return { meta, body: lines.join('\n').trim() };
  for (const line of lines.slice(1, end)) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const m = KEY_RE.exec(s);
    if (m) meta[m[1]] = unquote(m[2]);
  }
  return { meta, body: lines.slice(end + 1).join('\n').trim() };
}

/** 글 파일 하나를 읽습니다. 파일이 없으면 null. */
export function readDoc(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null;
    throw e;
  }
  return parseFrontMatter(text);
}

/** content/pages 또는 content/guides 폴더. 시험에서는 ctx.root 아래를 봅니다. */
export function contentDir(ctx, kind) {
  return path.join(ctx?.root || ROOT, 'content', kind);
}

/** 운영자가 확인한 글인지. status 가 정확히 confirmed 일 때만 true 입니다. */
export function isConfirmed(doc) {
  return doc?.meta?.status === STATUS_CONFIRMED;
}

/** 머리말의 updated 가 날짜 모양이면 그 값, 아니면 '' */
export function updatedOf(doc) {
  const v = doc?.meta?.updated;
  return typeof v === 'string' && DATE_RE.test(v) ? v : '';
}

/** 빌드 알림에 한 줄 더합니다(build.mjs 가 "참고:"로 찍어 줍니다). */
export function warn(ctx, message) {
  if (Array.isArray(ctx?.warnings) && !ctx.warnings.includes(message)) ctx.warnings.push(message);
}

// ---------- 마크다운 -> 화면 ----------

const marked = new Marked({ gfm: true, breaks: false });

const ALLOWED_TAGS = [
  'h2', 'h3', 'h4', 'h5', 'p', 'ul', 'ol', 'li', 'strong', 'em', 'b', 'i', 'del', 'a', 'code', 'pre', 'blockquote', 'br', 'hr',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
];

/**
 * 마크다운을 화면에 넣을 HTML 로 바꿉니다. 우리가 쓴 글이지만 바깥 글과 같은 길(바꾸기 -> 거르기)을 씁니다.
 * - 스크립트·그림·바깥 틀은 모두 빠집니다. 링크는 사이트 안 주소, #이름표, http(s), mailto 만 남습니다.
 * - 바깥으로 나가는 링크는 새 창으로 열고 rel="noopener noreferrer" 를 붙입니다.
 * - 본문의 '#', '##' 제목은 h2 가 됩니다. shift 를 주면 그만큼 낮춥니다(묶음 화면에서 1).
 * - 제목 끝에 {#이름} 을 적으면 그 제목에 id 가 붙습니다. 예: "## 삭제 요청 {#takedown}"
 *   ids 가 false 이면 id 는 붙이지 않고 {#이름} 글자만 지웁니다.
 * @param {string} md
 * @param {{ shift?: number, ids?: boolean, used?: Set<string> }} opt  used 는 이미 쓴 id 모음(겹치면 뒤의 것을 버립니다)
 */
export function renderMarkdown(md, { shift = 0, ids = true, used = new Set() } = {}) {
  const step = Number.isInteger(shift) && shift > 0 ? shift : 0;
  const first = marked.parse(String(md ?? ''), { async: false });
  // 제목 하나씩 보고, 끝에 {#이름} 이 있으면 떼어 내 id 로 옮깁니다(이름 모양이 아니면 떼어 내기만 합니다).
  const withIds = first.replace(/<h([1-6])>([\s\S]*?)<\/h\1>/g, (all, level, inner) => {
    const m = /^([\s\S]*?)\s*\{#([^{}<>]*)\}\s*$/.exec(inner);
    if (!m) return all;
    return ID_RE.test(m[2]) ? `<h${level} id="${m[2]}">${m[1]}</h${level}>` : `<h${level}>${m[1]}</h${level}>`;
  });
  const heading = (tagName, attribs) => {
    const level = Math.min(5, Math.max(2, Number(tagName.slice(1))) + step);
    const out = {};
    const id = attribs.id || '';
    if (ids && ID_RE.test(id) && !used.has(id) && !RESERVED_IDS.includes(id)) {
      used.add(id);
      out.id = id;
    }
    return { tagName: `h${level}`, attribs: out };
  };
  const link = (tagName, attribs) => {
    const href = safeUrl(attribs.href);
    // 받아들일 수 없는 주소는 링크로 만들지 않고 글자만 남깁니다(span 은 허용 목록에 없어 태그가 빠집니다).
    if (href === '#' && String(attribs.href ?? '').trim() !== '#') return { tagName: 'span', attribs: {} };
    if (/^https?:/i.test(href)) return { tagName: 'a', attribs: { href, target: '_blank', rel: 'noopener noreferrer' } };
    return { tagName: 'a', attribs: { href } };
  };
  const clean = sanitizeHtml(withIds, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      a: ['href', 'target', 'rel'],
      h2: ['id'],
      h3: ['id'],
      h4: ['id'],
      h5: ['id'],
      th: ['align'],
      td: ['align'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
    transformTags: { h1: heading, h2: heading, h3: heading, h4: heading, h5: heading, h6: heading, a: link },
  });
  return raw(clean);
}

// ---------- 글 속 {{이름}} 자리에 넣는 상자(설정에서 만듭니다) ----------

function emailOf(site) {
  const v = String(site?.contactEmail ?? '').trim();
  return EMAIL_RE.test(v) ? v : '';
}

function formUrlOf(site) {
  const v = String(site?.feedbackFormUrl ?? '').trim();
  const url = safeUrl(v);
  return /^https?:\/\//i.test(url) ? url : '';
}

/** 저장소의 이슈(Issues) 화면 주소. 설정의 repoUrl 이 GitHub 저장소 주소가 아니면 '' */
function issuesUrlOf(site) {
  const m = REPO_URL_RE.exec(String(site?.repoUrl ?? '').trim());
  return m && isValidFullName(m[1]) ? `https://github.com/${m[1]}/issues` : '';
}

/** 쉬운 정도 다섯 단계: 딱지 + 뜻(config/ease.json 의 글 그대로) */
export function easeLevelsBlock(ctx) {
  const levels = Array.isArray(ctx.config.ease?.levels) ? ctx.config.ease.levels : [];
  if (!levels.length) return '';
  return html`<div class="ease-explain">${levels.map(
    (level) => html`<div class="ease-explain__row">${easeBadge(level.id, { ctx })}<p>${level.meaning}</p>${
      level.requiresOperatorCheck ? html`<p class="small muted">운영자가 직접 해 본 뒤에만 붙입니다.</p>` : ''
    }</div>`,
  )}</div>
${easeNote({ ctx })}`;
}

/** 이용 조건(라이선스) 한 줄 풀이: config/licenses.json 의 글 그대로. 풀이가 같은 것은 한 줄로 묶습니다. */
export function licensesBlock(ctx) {
  const lic = ctx.config.licenses || {};
  const plain = lic.plain && typeof lic.plain === 'object' ? lic.plain : {};
  const groups = new Map(); // 풀이 -> 이름들
  for (const [name, text] of Object.entries(plain)) {
    if (name === 'NOASSERTION' || name === 'none' || typeof text !== 'string' || !text) continue;
    if (!groups.has(text)) groups.set(text, []);
    groups.get(text).push(name);
  }
  const rows = [...groups].map(([text, names]) => ({ label: names.join(' · '), text }));
  if (typeof plain.NOASSERTION === 'string' && plain.NOASSERTION) rows.push({ label: '표준 형식이 아닐 때', text: plain.NOASSERTION });
  if (typeof plain.none === 'string' && plain.none) rows.push({ label: '적혀 있지 않을 때', text: plain.none });
  if (typeof lic.fallbackPlain === 'string' && lic.fallbackPlain) rows.push({ label: '그 밖의 이용 조건', text: lic.fallbackPlain });
  if (!rows.length) return '';
  return html`<dl class="kv">${rows.map((r) => html`<div><dt>${r.label}</dt><dd>${r.text}</dd></div>`)}</dl>`;
}

/** 운영자 표시. 설정이 비어 있으면 "운영자 표시 준비 중", "연락처 준비 중" */
export function operatorBlock(ctx) {
  const site = ctx.config.site;
  const name = String(site.operatorName ?? '').trim().replaceAll('{name}', String(site.name ?? '')); // {name} 자리에는 사이트 이름이 들어갑니다
  const mail = emailOf(site);
  const issues = issuesUrlOf(site);
  return html`<dl class="kv"><div><dt>운영자</dt><dd>${name || '운영자 표시 준비 중'}</dd></div><div><dt>연락처</dt><dd>${
    mail || issues ? html`${mail ? html`<a href="mailto:${mail}">${mail}</a>` : ''}${mail && issues ? html`<br>` : ''}${issues ? issuesLink(issues) : ''}` : '연락처 준비 중'
  }</dd></div></dl>`;
}

/** 이슈는 누구나 볼 수 있으므로 그 사실을 링크 옆에 늘 적습니다. */
function issuesLink(url) {
  return html`<a href="${url}" target="_blank" rel="noopener noreferrer">저장소의 이슈(Issues)에 남기기</a> (GitHub 계정이 필요합니다. 누구나 볼 수 있는 곳이니 연락처 같은 개인 정보는 적지 마세요)`;
}

/** 연락하는 곳. 이메일과 저장소 이슈(Issues)를 있는 대로 함께 보여 줍니다(2026-12-27 운영자 결정). 셋 다 없으면 "연락처 준비 중" */
export function contactBlock(ctx) {
  const site = ctx.config.site;
  const mail = emailOf(site);
  const form = formUrlOf(site);
  const issues = issuesUrlOf(site);
  if (!mail && !form && !issues) {
    return html`<p class="empty">연락처 준비 중입니다. 연락처가 정해지면 이 자리에 적습니다.</p>`;
  }
  return html`<dl class="kv">${mail ? html`<div><dt>이메일</dt><dd><a href="mailto:${mail}">${mail}</a></dd></div>` : ''}${
    issues ? html`<div><dt>공개로 남기기</dt><dd>${issuesLink(issues)}</dd></div>` : ''
  }${
    form
      ? html`<div><dt>의견 폼</dt><dd><a href="${form}" target="_blank" rel="noopener noreferrer">의견 폼 열기</a> (누르면 바깥 설문 서비스로 이동합니다)</dd></div>`
      : ''
  }</dl>`;
}

const BLOCKS = {
  'ease-levels': easeLevelsBlock,
  licenses: licensesBlock,
  operator: operatorBlock,
  contact: contactBlock,
};

const COND_RE = /^\{\{\s*(voices-on|voices-off|end)\s*\}\}$/;

/**
 * 의견 기능을 켰을 때만({{voices-on}}) 또는 껐을 때만({{voices-off}}) 나오는 줄을 고릅니다. {{end}} 에서 끝납니다.
 * 표시는 한 줄에 하나만 적습니다. 목록 가운데에 두어도 목록이 끊기지 않게, 표시 줄은 빈 줄을 남기지 않고 없앱니다.
 * 꺼 둔 기능의 이야기가 공개 화면에 나오지 않게 하려는 것입니다.
 */
export function pickVoiceLines(body, shown, { onProblem = () => {} } = {}) {
  const out = [];
  let inFence = false;
  let open = '';
  for (const line of String(body ?? '').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const mark = inFence ? null : COND_RE.exec(line.trim())?.[1];
    if (mark === 'end' ? !open : mark && open) onProblem();
    if (mark) open = mark === 'end' ? '' : mark;
    else if (!open || (open === 'voices-on') === shown) out.push(line);
  }
  if (open) onProblem();
  return out.join('\n');
}

/** 이 글에 의견 기능에 따라 달라지는 곳이 있는지 */
const hasVoiceLines = (body) => String(body ?? '').split('\n').some((line) => COND_RE.test(line.trim()));

/**
 * 본문을 화면용 HTML 로 바꿉니다. 한 줄에 {{이름}} 만 적은 곳에는 설정에서 만든 상자를 넣습니다.
 *   {{ease-levels}} 쉬운 정도 다섯 단계 / {{licenses}} 이용 조건 풀이 / {{operator}} 운영자 표시 / {{contact}} 연락하는 곳
 * {{voices-on}} … {{end}}, {{voices-off}} … {{end}} 사이의 글은 의견 기능을 켰는지에 따라 넣거나 뺍니다.
 * 모르는 이름은 지우고 빌드 알림에 적습니다. 코드 구역(```) 안의 줄은 건드리지 않습니다.
 */
export function renderBody(body, { ctx, shift = 0, ids = true, used = new Set(), source = '' } = {}) {
  const out = [];
  let buf = [];
  let inFence = false;
  const flush = () => {
    if (buf.join('').trim()) out.push(renderMarkdown(buf.join('\n'), { shift, ids, used }));
    buf = [];
  };
  const picked = pickVoiceLines(body, voicesMode(ctx).shown, {
    onProblem: () => warn(ctx, `${source || '안내 글'} 의 {{voices-on}}, {{voices-off}}, {{end}} 짝이 맞지 않습니다.`),
  });
  for (const line of picked.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const m = inFence ? null : BLOCK_RE.exec(line.trim());
    if (!m) {
      buf.push(line);
      continue;
    }
    flush();
    const make = Object.hasOwn(BLOCKS, m[1]) ? BLOCKS[m[1]] : null;
    if (make) out.push(make(ctx));
    else warn(ctx, `${source || '안내 글'} 에 모르는 자리 표시 {{${m[1]}}} 가 있어 지웠습니다.`);
  }
  flush();
  return out;
}

// ---------- 글 화면의 같은 부분 ----------

/** 제목 아래 한 줄: 확인 여부와 마지막으로 고친 날 */
export function metaLine(doc) {
  if (!doc) return '';
  const when = dotDate(updatedOf(doc));
  if (isConfirmed(doc)) {
    return html`<p class="note doc-meta"><span>운영자가 확인한 글</span>${when ? html`<span>마지막으로 고친 날 ${when}</span>` : ''}</p>`;
  }
  return html`<p class="note doc-meta"><span class="tag tag-draft">운영자 확인 전 초안</span>${
    when ? html`<span>마지막으로 고친 날 ${when}</span>` : ''
  }</p>`;
}

/** 한 줄 전체가 링크인 목록 줄 */
export function linkRow(href, label, small = '') {
  return html`<li class="row"><a href="${href}"><span class="doc-links__label">${small ? html`<small>${small}</small>` : ''}${label}</span>${chevron}</a></li>`;
}

const SEE_ALSO = [
  { path: '/guide/', label: '처음이세요? 안내' },
  { path: '/rules/', label: '판정 규칙' },
  { path: '/about/', label: '소개' },
  { path: '/review-policy/', label: '검수 원칙' },
  { path: '/privacy/', label: '개인정보처리방침' },
  { path: '/contact/', label: '문의·바로잡기·삭제 요청' },
];

/** 화면 아래 "함께 보기" 목록(지금 화면은 뺍니다). more 는 그 화면에만 더할 줄입니다. */
export function seeAlso(currentPath, more = []) {
  return html`<nav class="section doc-links" aria-labelledby="see-also-title">
<h2 class="section-title" id="see-also-title">함께 보기</h2>
<ul class="list">${[...SEE_ALSO, ...more].filter((l) => l.path !== currentPath).map((l) => linkRow(l.path, l.label))}</ul>
</nav>`;
}

// ---------- 소개·정책 화면 ----------

/** 주소는 겉틀(layout)의 메뉴·바닥글 링크와 같아야 합니다. 문의 화면에는 id="takedown" 이 꼭 있어야 합니다. */
export const STATIC_PAGES = [
  { name: 'about', path: '/about/', title: '소개', activeTab: 'about', fallback: '이 글을 준비하고 있습니다.' },
  { name: 'review-policy', path: '/review-policy/', title: '검수 원칙', activeTab: '', fallback: '이 글을 준비하고 있습니다.' },
  { name: 'privacy', path: '/privacy/', title: '개인정보처리방침', activeTab: '', fallback: '이 글을 준비하고 있습니다.\n\n{{operator}}' },
  {
    name: 'contact',
    path: '/contact/',
    title: '문의·바로잡기·삭제 요청',
    activeTab: 'contact',
    anchor: 'takedown',
    fallback: '이 글을 준비하고 있습니다.\n\n{{contact}}',
  },
];

/** 의견 기능이 보일 때만 만드는 화면. 도구 화면의 글 쓰는 칸이 이 주소로 링크합니다. */
export const VOICES_PAGE = { name: 'voices-policy', path: '/voices-policy/', title: '의견 남기기 약속', activeTab: '', fallback: '이 글을 준비하고 있습니다.' };

/** 소개·정책 화면 하나를 만듭니다. doc 이 null 이면 "준비 중" 화면(noindex)입니다. */
export function renderStatic(ctx, def, doc) {
  const meta = doc?.meta || {};
  const title = meta.title || def.title;
  const description = meta.description || '';
  const indexable = isConfirmed(doc);
  const source = `content/pages/${def.name}.md`;
  const used = new Set();
  const body = renderBody(doc ? doc.body : def.fallback, { ctx, used, source });
  // 바닥글의 "삭제 요청" 링크(/contact/#takedown)가 갈 곳이 없어지지 않게, 글에 이름표가 없으면 본문 맨 위에 붙입니다.
  const needsAnchor = !!def.anchor && !used.has(def.anchor);
  if (needsAnchor && doc) warn(ctx, `${source} 에 {#${def.anchor}} 이 붙은 제목이 없어, 이름표를 본문 맨 위에 붙였습니다.`);
  const mode = voicesMode(ctx);
  const main = html`<article class="doc">
${
    mode.previewOnly && (def === VOICES_PAGE || hasVoiceLines(doc?.body))
      ? html`<p class="notice" role="note"><b>의견 기능을 켰을 때의 글입니다.</b> 공개 사이트에서는 아직 꺼져 있어, 의견 기능에 관한 내용이 나오지 않습니다.</p>\n`
      : ''
  }<div class="page-head">
<h1 class="page-title">${title}</h1>
${description ? html`<p class="lead">${description}</p>` : ''}
${metaLine(doc)}
</div>
<div class="prose doc-body"${needsAnchor ? html` id="${def.anchor}"` : ''}>
${body}
</div>
</article>
${seeAlso(def.path, mode.shown ? [{ path: VOICES_PAGE.path, label: VOICES_PAGE.title }] : [])}`;
  return {
    path: def.path,
    html: page({ ctx, title, description, path: def.path, indexable, activeTab: def.activeTab, main, styles: [PROSE_CSS] }),
    indexable,
    lastmod: updatedOf(doc),
  };
}

export function pages(ctx) {
  const dir = contentDir(ctx, 'pages');
  const defs = voicesMode(ctx).shown ? [...STATIC_PAGES, VOICES_PAGE] : STATIC_PAGES;
  return defs.map((def) => {
    const doc = readDoc(path.join(dir, `${def.name}.md`));
    if (!doc) warn(ctx, `content/pages/${def.name}.md 가 없어 ${def.path} 화면을 "준비 중"으로 만들었습니다.`);
    return renderStatic(ctx, def, doc);
  });
}
