// 상황별 모음(/collection/<id>/). config/collections.json 의 조건(쉬운 정도 또는 일감)에 맞는 도구를 프로그램이 모읍니다.
// - 소개글(intro)은 운영자가 쓴 것만 싣습니다. 없으면 그 자리를 비워 둡니다(AI 가 지어내지 않습니다).
// - 승인된 항목이 minApproved 개 이상이고 소개글이 있을 때만 검색에 엽니다.
// - 목록 화면에는 광고 자리를 만들지 않습니다.
// 다른 목록 화면(순위, 쉬운 것만, 날짜별 기록, 직무별)이 같이 쓰는 도우미도 이 파일에서 내보냅니다.
import { page } from '../lib/layout.mjs';
import { collectionTools } from '../lib/data.mjs';
import { html, toolCard, toolRow, easeNote, emptyState, num, compactNum } from '../components/index.mjs';

// ---------- 목록 화면이 같이 쓰는 도우미 ----------

/** 순위·직무 화면을 검색에 열려면 승인된 글이 이만큼 실려 있어야 합니다(설계서 3.5, 3.8). */
export const MIN_APPROVED = 5;

/** 목록을 처음에 몇 개까지 펼쳐 둘지(스크립트가 없으면 모두 펼쳐져 보입니다). */
export const COLLAPSE_AFTER = 10;

/** 목록 화면이 같이 쓰는 꾸밈 파일 */
export const LIST_STYLES = ['/assets/lists.css'];

const ID_RE = /^[a-z0-9-]{1,40}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 주소에 넣어도 되는 id 인지(영문 소문자·숫자·- 만) */
export function isSafeId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

/** 'YYYY-MM-DD' 모양인지 */
export function isDate(v) {
  return typeof v === 'string' && DATE_RE.test(v);
}

/** '2026-12-27' -> '2026년 12월 27일'. 날짜 모양이 아니면 '' */
export function longDate(date) {
  if (!isDate(date)) return '';
  const [y, m, d] = date.split('-').map(Number);
  return `${y}년 ${m}월 ${d}일`;
}

/** 목록에서 승인된 글이 있는 도구의 수 */
export function approvedCount(tools) {
  return tools.filter((t) => t.isApproved).length;
}

/** 목록 화면의 마지막 고친 날: 실린 승인 글 가운데 가장 최근 날짜. 없으면 오늘 목록 날짜. */
export function listLastmod(tools, ctx) {
  const dates = tools
    .filter((t) => t.isApproved && isDate(t.lastmod))
    .map((t) => t.lastmod)
    .sort();
  return dates.length ? dates[dates.length - 1] : ctx.todayDate || ctx.generatedAt.slice(0, 10);
}

/** 스위치 글자(첫 화면과 목록 화면이 같이 씁니다) */
export const FREE_SWITCH_LABEL = '돈 내지 않고 되는 것만';

/** "돈 내지 않고 되는 것만"으로 걸러 볼 거리가 있는지(모두 해당하거나 하나도 없으면 false) */
export function hasFreeChoice(tools) {
  const free = tools.filter((t) => t.isFree).length;
  return free > 0 && free < tools.length;
}

/**
 * "돈 내지 않고 되는 것만" 스위치(스크립트가 있을 때만 보입니다).
 * 켜도 달라질 것이 없는 목록에서는 만들지 않습니다.
 */
export function freeSwitch(tools) {
  if (!hasFreeChoice(tools)) return '';
  return html`<p class="list-switch" hidden data-js-show><label class="switch"><input type="checkbox" data-free-switch> ${FREE_SWITCH_LABEL}</label></p>`;
}

/** 오늘 뜨지 않은 도구의 줄 오른쪽 숫자: 전체 개발자 관심(별) */
function totalStat(tool) {
  return typeof tool.starsTotal === 'number' ? `개발자 관심(별) ${compactNum(tool.starsTotal)}` : '';
}

/**
 * 도구 목록 한 구역. 글이 있는 것은 카드로, 글이 없는 것은 사실만 한 줄씩 보여 줍니다.
 * toolSection(tools, { ctx, id: 'job-list', title: '쓸 만한 것', sub: '…', jobId: 'marketing' })
 * - id: 구역 id(영문). 제목 id 는 '<id>-title' 이 됩니다.
 * - jobId: 카드에서 그 직무의 예시를 먼저 보여 줄 때
 * - free: 이 화면에 "돈 내지 않고 되는 것만" 스위치가 있으면 true(그 스위치로 걸러 봅니다)
 * - limit: 처음에 펼쳐 둘 개수(0 이면 접지 않음)
 */
export function toolSection(tools, { ctx, id, title, sub = '', jobId = '', free = false, limit = COLLAPSE_AFTER } = {}) {
  const withText = tools.filter((t) => t.hasText);
  const factsOnly = tools.filter((t) => !t.hasText);
  const collapse = limit > 0 && tools.length > limit;
  // app.js 가 읽는 속성: 걸러 보거나 접을 때만 붙입니다.
  const listAttrs = free || collapse ? html` data-list${free ? html` data-list-filters="free"` : ''}${collapse ? html` data-limit="${limit}"` : ''}` : '';
  return html`<section class="section" id="${id}"${listAttrs} aria-labelledby="${id}-title">
<div class="section-head"><h2 class="section-title" id="${id}-title">${title} <span class="count" data-list-count>${num(tools.length)}</span></h2>${
    sub ? html`<p class="section-sub">${sub}</p>` : ''
  }</div>
${withText.length ? html`<div class="cards">${withText.map((t) => toolCard(t, { ctx, jobId }))}</div>` : ''}
${
  factsOnly.length
    ? html`<div class="list-group"><h3 class="list-group__title">설명을 준비하고 있는 것 · 사실만 보여 드립니다</h3><ul class="list">${factsOnly.map((t) =>
        toolRow(t, { ctx, rank: false, stat: t.today ? undefined : totalStat(t) }),
      )}</ul></div>`
    : ''
}
${free ? emptyState('돈 내지 않고 되는 것이 여기에는 없습니다. 위의 스위치를 끄면 모두 보입니다.', { attrs: 'data-list-empty hidden' }) : ''}
${collapse ? html`<button type="button" class="btn btn-text btn-block" data-list-more hidden>외 <span data-list-more-count>0</span>개 더 보기</button>` : ''}
${easeNote({ ctx })}
</section>`;
}

/** 빈 화면 아래에 두는 [오늘 전체 보기] 단추 */
export function todayButton(label = '오늘 전체 보기') {
  return html`<p class="list-actions"><a class="btn btn-primary" href="/#today-all">${label}</a></p>`;
}

// ---------- 모음 화면 ----------

/** 설정에 있는 모음 가운데 주소로 쓸 수 있는 것(같은 id 는 처음 것만) */
function validCollections(ctx) {
  const seen = new Set();
  const out = [];
  for (const c of ctx.config.collections?.collections || []) {
    if (!c || !isSafeId(c.id) || typeof c.label !== 'string' || !c.label.trim() || seen.has(c.id)) continue;
    seen.add(c.id);
    out.push(c);
  }
  return out;
}

function minApproved(ctx) {
  const n = ctx.config.collections?.minApproved;
  return Number.isInteger(n) && n > 0 ? n : MIN_APPROVED;
}

/** 운영자가 쓴 소개글. 없으면 '' */
function introOf(c) {
  return typeof c.intro === 'string' ? c.intro.trim() : '';
}

/** 이 모음이 무엇을 기준으로 모였는지(설정에서 기계적으로 만든 한 줄. 소개글이 아닙니다) */
function criteria(ctx, c) {
  const m = c.match || {};
  const parts = [];
  if (Array.isArray(m.ease)) {
    const labels = m.ease.map((id) => ctx.config.easeById[id]?.label).filter(Boolean);
    if (labels.length) parts.push(`쉬운 정도가 ${labels.map((l) => `'${l}'`).join(' 또는 ')}인 것`);
  }
  if (Array.isArray(m.tasks)) {
    const labels = m.tasks.map((id) => ctx.config.taskById[id]?.label).filter(Boolean);
    if (labels.length) parts.push(`이런 일에 쓰는 것(${labels.join(', ')})`);
  }
  return parts.join(' 가운데 ');
}

export function pages(ctx) {
  const all = validCollections(ctx).map((c) => ({ c, tools: collectionTools(ctx, c) }));
  return all.map((entry) => renderCollection(ctx, entry, all));
}

function renderCollection(ctx, { c, tools }, all) {
  const path = `/collection/${c.id}/`;
  const intro = introOf(c);
  const approved = approvedCount(tools);
  // 승인된 항목이 충분하고 운영자가 쓴 소개글이 있을 때만 검색에 엽니다(출시 전과 미리보기는 layout 이 다시 막습니다).
  const indexable = ctx.config.site.launched === true && approved >= minApproved(ctx) && intro !== '';
  const rule = criteria(ctx, c);
  const free = hasFreeChoice(tools);
  const others = all.filter((x) => x.c.id !== c.id && x.tools.length > 0);

  const main = html`<div class="page-head">
<h1 class="page-title">${c.label}</h1>
${intro ? intro.split(/\n\s*\n/).map((para) => html`<p class="lead collection-intro">${para.trim()}</p>`) : ''}
${rule ? html`<p class="note">모은 기준: ${rule}. 조건에 맞는 것을 프로그램이 모읍니다.</p>` : ''}
</div>
${freeSwitch(tools)}
${
  tools.length
    ? toolSection(tools, { ctx, id: 'collection-list', title: '여기에 모인 것', sub: '운영자가 읽고 승인한 설명이 있는 것을 먼저 보여 드립니다.', free })
    : html`<section class="section">${emptyState('아직 이 모음에 맞는 도구가 없습니다. 맞는 것이 올라오면 여기에 모입니다.')}${todayButton()}</section>`
}
${
  others.length
    ? html`<nav class="section" aria-labelledby="other-collections-title">
<div class="section-head"><h2 class="section-title" id="other-collections-title">다른 모음</h2></div>
<div class="tiles">${others.map((x) => html`<a class="tile" href="/collection/${x.c.id}/">${x.c.label}<small>${num(x.tools.length)}개</small></a>`)}</div>
</nav>`
    : ''
}`;

  return {
    path,
    html: page({
      ctx,
      title: c.label,
      description: intro ? intro.replace(/\s+/g, ' ').slice(0, 150) : `${c.label}: 조건에 맞는 도구 ${num(tools.length)}개를 모았습니다.`,
      path,
      indexable,
      activeTab: '',
      styles: LIST_STYLES,
      main,
    }),
    indexable,
    lastmod: listLastmod(tools, ctx),
  };
}
