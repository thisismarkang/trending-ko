// 쉬운 것만(/easy/). 쉬운 정도가 "바로 쓸 수 있어요"와 "준비물이 있어요"인 것만 보여 줍니다.
// - 오늘 뜬 것을 먼저, 그다음에 전에 뜬 것 가운데 글이 있는 것(보통 빌드에서는 승인된 글만)을 보여 줍니다.
// - 맨 위에 지금 나온 딱지의 뜻과 "쉬운 정도일 뿐, 안전 표시가 아닙니다"를 둡니다.
// - 걸러 본 화면이므로 항상 검색에 열지 않습니다(noindex). 광고 자리도 만들지 않습니다.
import { page } from '../lib/layout.mjs';
import { sortTools, isExpanded } from '../lib/data.mjs';
import { html, easeBadge, easeNote, sectionTitle, emptyState, humanDateTime, humanDate } from '../components/index.mjs';
import { LIST_STYLES, hasFreeChoice, freeSwitch, toolSection, todayButton } from './collection.mjs';

/** 이 화면에 나오는 단계(이 순서대로 보여 줍니다) */
const EASY = ['ready', 'prep'];

export function pages(ctx) {
  return [
    {
      path: '/easy/',
      html: renderEasy(ctx),
      indexable: false,
      lastmod: ctx.todayDate || ctx.generatedAt.slice(0, 10),
    },
  ];
}

const isEasy = (t) => EASY.includes(t.ease) && !t.isGone;

/** "바로 쓸 수 있어요"를 앞에, "준비물이 있어요"를 뒤에(같은 단계 안에서는 원래 순서 그대로) */
function byEase(list) {
  return EASY.flatMap((id) => list.filter((t) => t.ease === id));
}

/** 이 화면에 실을 것: { today: 오늘 뜬 것, tracked: 전에 뜬 것 가운데 글이 있는 것 } */
export function easyLists(ctx) {
  const seen = new Set();
  const today = [];
  for (const t of ctx.todayTools) {
    if (seen.has(t.slug)) continue;
    seen.add(t.slug);
    if (isEasy(t)) today.push(t);
  }
  const tracked = sortTools([...ctx.tools.values()].filter((t) => isEasy(t) && t.hasText && !seen.has(t.slug)));
  return { today: byEase(today), tracked: byEase(tracked) };
}

/** 이 화면에 지금 나온 딱지의 뜻. 하나도 없으면 두 단계를 모두 적습니다. */
function levels(ctx, tools) {
  const present = EASY.filter((id) => tools.some((t) => t.ease === id));
  const rows = (present.length ? present : EASY).map((id) => ctx.config.easeById[id]).filter(Boolean);
  return html`<section class="section" aria-labelledby="easy-levels-title">
${sectionTitle('여기에 나오는 딱지', { id: 'easy-levels-title' })}
<dl class="kv level-list">${rows.map(
    (level) =>
      html`<div><dt>${easeBadge(level.id, { ctx })}</dt><dd>${level.meaning}${level.requiresOperatorCheck ? ' 운영자가 직접 해 본 것에만 붙입니다.' : ''}</dd></div>`,
  )}</dl>
${easeNote({ ctx, withGuideLink: true })}
</section>`;
}

function renderEasy(ctx) {
  const { today, tracked } = easyLists(ctx);
  const total = today.length + tracked.length;
  // 스위치는 화면에 하나만 두고, 두 목록이 같이 따릅니다.
  const free = hasFreeChoice([...today, ...tracked]);
  const collected = ctx.today ? humanDateTime(ctx.today.collectedAt) || humanDate(ctx.todayDate) : '';

  const lists =
    total === 0
      ? html`<section class="section">
${emptyState(
          ctx.today
            ? '지금은 검은 창 없이 쓸 수 있는 것이 없습니다. 맞는 것이 올라오면 여기에 모입니다.'
            : '아직 첫 목록을 모으지 못했습니다. 하루 한 번 아침에 새 목록을 올립니다.',
        )}
${todayButton()}
</section>`
      : html`${
          today.length
            ? toolSection(today, {
                ctx,
                id: 'easy-today',
                title: '오늘 뜬 것 중에서',
                sub: collected ? `${collected}에 모은 목록에서 골랐습니다.` : '',
                free,
              })
            : html`<section class="section" aria-labelledby="easy-today-title">
${sectionTitle('오늘 뜬 것 중에서', { id: 'easy-today-title' })}
${emptyState('오늘 뜬 것 중에는 검은 창 없이 쓸 수 있는 것이 없습니다. 아래의 다른 도구를 살펴보세요.')}
</section>`
        }
${
  tracked.length
    ? toolSection(tracked, { ctx, id: 'easy-tracked', title: tracked.every(isExpanded) ? '업무 주제로 찾은 것' : tracked.some(isExpanded) ? '전에 뜬 것과 업무 주제로 찾은 것' : '전에 뜬 것 중에서', sub: '운영자가 읽고 승인한 설명이 있는 것만 싣습니다.', free })
    : ''
}
<p class="list-actions"><a class="btn btn-line" href="/#today-all">개발자용까지 오늘 전체 보기</a></p>`;

  const main = html`<div class="page-head">
<h1 class="page-title">쉬운 것만</h1>
<p class="lead">검은 창(글자로 명령을 넣는 프로그램)을 쓰지 않아도 되는 것만 골랐습니다. 돈을 내야 하는 것도 섞여 있으니 준비물을 먼저 보세요.</p>
</div>
${levels(ctx, [...today, ...tracked])}
${freeSwitch([...today, ...tracked])}
${lists}`;

  return page({
    ctx,
    title: '쉬운 것만',
    description: '검은 창 없이 쓸 수 있는 공개 도구만 골라 쉬운 한국어로 풀어 드립니다. 돈을 내야 하는 것도 있어 준비물을 함께 적습니다.',
    path: '/easy/',
    indexable: false,
    activeTab: 'easy',
    styles: LIST_STYLES,
    main,
  });
}
