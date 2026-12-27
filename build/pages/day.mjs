// 날짜별 기록(/day/<YYYY-MM-DD>/). 그날 Trending 스냅샷의 전체 목록을 한 줄씩 보여 줍니다.
// - 기록이 있는 모든 날짜에 화면을 만듭니다(가장 최근 날짜도 만들어, 내일이 되어도 주소가 그대로 살아 있게 합니다).
// - 이름·순서·늘어난 수는 그날 기록이고, 쉬운 정도 딱지와 설명은 지금 기준입니다.
// - 항상 검색에 열지 않습니다(noindex). 사이트맵에도 넣지 않습니다. 광고 자리도 만들지 않습니다.
import { page } from '../lib/layout.mjs';
import { dayRows } from '../lib/data.mjs';
import { html, toolRow, easeNote, sectionTitle, emptyState, humanDate, humanDateTime, signed, num } from '../components/index.mjs';
import { LIST_STYLES, isDate, longDate } from './collection.mjs';

export function pages(ctx) {
  const dates = (ctx.dates || []).filter((d) => isDate(d) && ctx.snapshots?.has(d));
  return dates.map((date, i) => ({
    path: `/day/${date}/`,
    html: renderDay(ctx, date, dates[i - 1] || null, dates[i + 1] || null),
    indexable: false, // 날짜별 기록은 언제나 검색에 열지 않습니다.
    lastmod: date,
  }));
}

function dayNav(prev, next, isLatest) {
  return html`<nav class="btn-row day-nav" aria-label="다른 날짜 기록">
${
  prev
    ? html`<a class="btn btn-line" href="/day/${prev}/" rel="prev">이전 기록 · ${humanDate(prev)}</a>`
    : html`<span class="btn btn-line day-nav__none">이전 기록 없음</span>`
}
${
  next
    ? html`<a class="btn btn-line" href="/day/${next}/" rel="next">다음 기록 · ${humanDate(next)}</a>`
    : isLatest
      ? html`<a class="btn btn-line" href="/">첫 화면으로</a>`
      : html`<span class="btn btn-line day-nav__none">다음 기록 없음</span>`
}
</nav>`;
}

function renderDay(ctx, date, prev, next) {
  const snap = ctx.snapshots.get(date);
  const rows = dayRows(ctx, date);
  const isLatest = date === ctx.todayDate;
  const collected = humanDateTime(snap?.collectedAt);

  const main = html`<div class="page-head">
<h1 class="page-title">${longDate(date)}에 뜬 도구</h1>
<p class="lead">${
    isLatest ? '가장 최근에 모은 목록입니다. ' : '지난 기록입니다. '
  }이날 GitHub Trending 화면에 나온 순서 그대로, 개발자용도 빼지 않고 모두 싣습니다.</p>
<p class="note">${collected ? `${collected}에 모았습니다 · ` : ''}이름과 순서, 늘어난 개발자 관심(별)은 이날 기록이고, 쉬운 정도 딱지와 설명은 지금 기준입니다.</p>
</div>
${dayNav(prev, next, isLatest)}
<section class="section day-list" aria-labelledby="day-list-title">
${sectionTitle('이날 뜬 전체', { id: 'day-list-title', count: num(rows.length) })}
${
  rows.length
    ? html`<ol class="list">${rows.map((r) =>
        toolRow(r.tool, {
          ctx,
          rank: typeof r.rank === 'number' ? r.rank : false,
          stat: typeof r.starsToday === 'number' ? `이날 별 ${signed(r.starsToday)}` : '',
        }),
      )}</ol>
${easeNote({ ctx })}`
    : emptyState('이 날의 기록에는 보여 드릴 저장소가 없습니다.')
}
</section>
${isLatest ? '' : html`<p class="list-actions"><a class="btn btn-primary" href="/">오늘 목록 보기</a></p>`}`;

  return page({
    ctx,
    title: `${longDate(date)}에 뜬 도구`,
    description: `${longDate(date)}에 GitHub Trending 화면에 나온 저장소 ${num(rows.length)}개의 기록입니다.`,
    path: `/day/${date}/`,
    indexable: false,
    activeTab: '',
    width: 'list',
    styles: LIST_STYLES,
    main,
  });
}
