// 여러 화면이 같이 쓰는 작은 부품들.
// 모든 값은 html`...` 로 넣으므로 바깥에서 온 글도 글자 그대로만 나옵니다.
import { html, raw, isRaw, safeUrl } from '../lib/html.mjs';
import { currentCtx } from '../lib/data.mjs';

/** 오른쪽 화살표(›) 그림 */
export const chevron = raw(
  '<svg class="chev" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>',
);

/**
 * 구역 제목.
 * sectionTitle('오늘 뜬 전체', { count: 15, sub: '개발자용 포함', id: 'all-title' })
 * - count: 제목 옆 숫자(없으면 안 나옴)
 * - sub: 제목 아래 작은 설명(글자 또는 html`...`)
 * - level: 제목 단계(2 또는 3)
 */
export function sectionTitle(title, { sub = '', count = null, id = '', level = 2 } = {}) {
  const tag = level === 3 ? 'h3' : 'h2';
  const idAttr = id ? html` id="${id}"` : '';
  const countHtml = count === null || count === undefined ? '' : html` <span class="count">${count}</span>`;
  return html`<div class="section-head"><${raw(tag)} class="section-title"${idAttr}>${title}${countHtml}</${raw(tag)}>${
    sub ? html`<p class="section-sub">${sub}</p>` : ''
  }</div>`;
}

/**
 * 빈 상태 상자(점선 테두리).
 * emptyState('오늘은 이 일에 딱 맞는 도구가 없습니다.')
 * emptyState(html`…<a href="/rank/">순위 보기</a>`, { attrs: 'data-list-empty hidden' })
 * - attrs: 태그에 더 붙일 속성(우리 코드가 쓴 글자만 넣습니다. 바깥 글 금지)
 */
export function emptyState(body, { attrs = '' } = {}) {
  return html`<p class="empty"${attrs ? raw(' ' + attrs) : ''}>${body}</p>`;
}

/**
 * 작은 딱지 묶음.
 * tagList(['유료 요금제', '열쇠 발급(API 키)'], { label: '준비물' })
 * - 딱지 하나를 { label, href } 로 주면 눌러 볼 수 있는 딱지가 됩니다(href 는 우리 화면 주소만).
 */
export function tagList(labels, { label = '' } = {}) {
  const list = (labels || []).filter(Boolean);
  if (!list.length) return '';
  return html`<ul class="tags"${label ? html` aria-label="${label}"` : ''}>${
    label ? html`<li class="tags__label">${label}</li>` : ''
  }${list.map((t) => (t.href ? html`<li><a class="tag tag--link" href="${t.href}">${t.label}</a></li>` : html`<li class="tag">${t.label ?? t}</li>`))}</ul>`;
}

/** 글에 실린 "따라 하기". 단계가 하나도 없으면 null. device 는 'pc' | 'mobile' | 'any'(모르면 PC로 봅니다) */
export function howtoOf(tool) {
  const h = tool?.content?.howto;
  if (!h || typeof h !== 'object') return null;
  const steps = (Array.isArray(h.steps) ? h.steps : []).filter((s) => typeof s?.text === 'string' && s.text.trim());
  if (!steps.length) return null;
  const device = String(h.device ?? '').trim().toLowerCase();
  return { ...h, steps, device: device === 'mobile' || device === 'any' ? device : 'pc' };
}

/** 저장소가 사라졌거나 공개한 뒤 달라져서, 쓰는 길을 감춰야 하는지 */
export function isGuideHidden(tool) {
  return tool.isGone === true || tool.repo?.status?.installGuideHidden === true;
}

/** 만든 사람이 알린 웹 화면 주소. https 주소만 씁니다. 없으면 '' */
export function webDemoUrl(tool) {
  const url = safeUrl(tool.repo?.signals?.webDemoUrl);
  return /^https:\/\//i.test(url) ? url : '';
}

/** 준비물 딱지를 눌렀을 때 가는 안내 글 */
const PREREQ_GUIDE = {
  'claude-account': '/guide/claude-skill/',
  'claude-paid': '/guide/claude-skill/',
  'claude-code': '/guide/claude-skill/#claude-code',
  'api-key': '/guide/api-key/',
  'api-key-optional': '/guide/api-key/',
  'ai-access': '/guide/api-key/',
  terminal: '/guide/terminal/',
};

/**
 * 준비물 딱지: tool.prerequisites(id 목록)를 쉬운 말 딱지로.
 * - 맨 앞에는 따라 하기를 어디에서 하는지('PC 필요', '휴대폰으로도 됨')를 붙입니다.
 * - 준비물이 하나도 없는 후보("바로 쓸 수 있어요" 확인 전)는 빈자리로 두지 않고, 아직 해 보지 않았다는 사실을 적습니다.
 * - links: true 면 풀이가 있는 딱지를 눌러 볼 수 있습니다(상세 화면). label: 앞에 붙일 이름
 */
export function prereqTags(tool, { ctx = currentCtx(), links = false, label = '준비물' } = {}) {
  const ids = (tool.prerequisites || []).filter((id) => ctx.config.prereqById[id]?.label);
  const tags = ids.map((id) => ({ label: ctx.config.prereqById[id].label, href: links ? PREREQ_GUIDE[id] || '' : '' }));
  if (!ids.length && tool.ease === 'prep' && tool.repo?.ease?.candidateReady === true) {
    tags.push({ label: [webDemoUrl(tool) ? '설치 없이 웹에서 열림' : '', '운영자가 아직 해 보지 않음'].filter(Boolean).join(' · ') });
  }
  const howto = isGuideHidden(tool) ? null : howtoOf(tool);
  if (howto) tags.unshift({ label: howto.device === 'pc' ? 'PC 필요' : '휴대폰으로도 됨' });
  return tagList(tags, { label });
}

function stripLead(text, lead) {
  const s = String(text ?? '').trim();
  return s.startsWith(lead) ? s.slice(lead.length).trim() : s;
}

/**
 * 직무 예시. "지금 하는 방식"과 "이 도구를 쓸 때"를 한 줄씩 나눠 적습니다.
 * exampleBlock({ before, after, hurdle })  — 글의 example 칸을 그대로 넘깁니다.
 * exampleBlock({ text, hurdle })           — 한 문장짜리 예시(useCases)일 때
 * - jobLabel: 앞에 붙일 직무 이름(없으면 안 나옴)
 */
export function exampleBlock(example, { jobLabel = '' } = {}) {
  if (!example) return '';
  // 이름표가 따로 있으므로 글 앞의 "지금은", "이걸 쓰면"은 뗍니다.
  const before = stripLead(example.before, '지금은');
  const after = stripLead(example.after, '이걸 쓰면');
  const plain = String(example.text ?? '').trim();
  if (!before && !after && !plain) return '';
  const line = (name, value) => (value ? html`<p class="example__line"><b>${name}:</b> ${value}</p>` : '');
  return html`<div class="example">${jobLabel ? html`<p class="example__job">${jobLabel}</p>` : ''}${
    plain ? html`<p class="example__line">${plain}</p>` : ''
  }${line('지금 하는 방식', before)}${line('이 도구를 쓸 때', after)}${
    example.hurdle ? html`<p class="example__hurdle"><b>걸림돌:</b> ${example.hurdle}</p>` : ''
  }</div>`;
}

/**
 * 복사 단추. 누르면 text 를 복사하고 잠깐 "복사했습니다"로 바뀝니다(app.js).
 * copyButton('sergebulaev/linkedin-skills', { label: '주소 복사' })
 */
export function copyButton(text, { label = '복사', className = 'btn btn-line' } = {}) {
  return html`<button type="button" class="${className}" data-copy="${text}" hidden data-js-show>${label}</button>`;
}

/**
 * 광고 자리. 광고가 꺼져 있거나(ads.enabled=false), 출시 전이거나, 미리보기이거나,
 * 승인된 글이 없는 화면이면 아무것도 만들지 않습니다. 첫 화면에는 부르지 않습니다.
 * adSlot('detail-bottom', { indexable: tool.indexable })
 */
export function adSlot(position, { ctx = currentCtx(), indexable = false } = {}) {
  const site = ctx.config.site;
  if (!site.ads?.enabled || !site.launched || ctx.mode.drafts || !indexable) return '';
  if (!/^[a-z0-9-]{1,40}$/.test(String(position))) return '';
  return html`<aside class="ad-slot" data-ad-position="${position}" aria-label="광고"><span class="ad-slot__label">광고</span></aside>`;
}

/** 글자나 html`...` 결과를 그대로 넣을 수 있게 맞춥니다(글자는 글자 처리, html`...`은 그대로). */
export function asHtml(v) {
  if (v === null || v === undefined || v === false) return '';
  return isRaw(v) ? v : html`${v}`;
}
