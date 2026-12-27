// 쉬운 정도 딱지. 한 가지 색(남색)의 진하기 + 모양 + 글자로만 구분합니다.
// 초록·빨강, 별점, 점 개수는 쓰지 않습니다("안전"이나 "평점"으로 읽히기 때문입니다).
import { html, raw } from '../lib/html.mjs';
import { currentCtx, EASE_IDS } from '../lib/data.mjs';

// config/ease.json 의 shape 이름 -> 12x12 그림. 색은 글자색(currentColor)을 따릅니다.
const SHAPES = {
  'circle-filled': '<circle cx="6" cy="6" r="5" fill="currentColor"/>',
  'circle-half':
    '<circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M6 1.5a4.5 4.5 0 0 0 0 9z" fill="currentColor"/>',
  square: '<rect x="1.5" y="1.5" width="9" height="9" rx="1.5" fill="currentColor"/>',
  brackets:
    '<path d="M4.5 2 1.5 6l3 4M7.5 2l3 4-3 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  dashed: '<circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.2 2"/>',
};

function levelOf(levelId, ctx) {
  const id = EASE_IDS.includes(levelId) ? levelId : 'unknown';
  return ctx.config.easeById[id] || { id: 'unknown', label: '확인 중', short: '확인 중', shape: 'dashed' };
}

/** 딱지 속 모양 그림만 */
export function easeShape(levelId, { ctx = currentCtx() } = {}) {
  const level = levelOf(levelId, ctx);
  return raw(
    `<svg class="badge-ease__shape" aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">${SHAPES[level.shape] || SHAPES.dashed}</svg>`,
  );
}

/**
 * 쉬운 정도 딱지.
 * easeBadge('prep')                  -> "준비물이 있어요"
 * easeBadge('prep', { short: true }) -> "준비물 있음" (한 줄 목록용 짧은 글자)
 */
export function easeBadge(levelId, { ctx = currentCtx(), short = false } = {}) {
  const level = levelOf(levelId, ctx);
  const id = EASE_IDS.includes(level.id) ? level.id : 'unknown';
  return html`<span class="badge-ease badge-ease--${id}">${easeShape(id, { ctx })}<span>${short ? level.short : level.label}</span></span>`;
}

/**
 * 목록과 베스트 그림 위에 두는 짧은 딱지(다섯 자 안쪽). 화면을 읽어 주는 프로그램에는 전체 뜻을 읽어 줍니다.
 * easeTag('paste') -> "검은 창"
 */
export function easeTag(levelId, { ctx = currentCtx() } = {}) {
  const level = levelOf(levelId, ctx);
  const id = EASE_IDS.includes(level.id) ? level.id : 'unknown';
  return html`<span class="ease-tag ease-tag--${id}"><span aria-hidden="true">${level.tag || level.short}</span><span class="sr-only">${level.label}</span></span>`;
}

/** 딱지 뜻을 쉽게 풀어 쓴 안내 글로 가는 링크. 번호가 붙은 판정 규칙(/rules/)은 처음 온 분께 어려워 여기로 보냅니다. */
export const easeGuideLink = raw('<a href="/guide/ease-levels/">딱지 뜻 보기</a>');

/** "쉬운 정도일 뿐, 안전 표시가 아닙니다." 한 줄. 딱지가 나오는 구역마다 한 번씩 둡니다. withGuideLink 면 뒤에 "딱지 뜻 보기" 링크 */
export function easeNote({ ctx = currentCtx(), withGuideLink = false } = {}) {
  const text = ctx.config.ease.disclaimer || '쉬운 정도일 뿐, 안전 표시가 아닙니다.';
  return html`<p class="note ease-note">${text}${withGuideLink ? html` ${easeGuideLink}` : ''}</p>`;
}
