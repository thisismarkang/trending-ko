// 순위(/rank/ 와 /rank/<기간>/). 설계서 3.7.
// - 기간 탭 6개(오늘 · 이번 주 · 이번 달 · 분기 · 반기 · 올해)는 저마다 주소가 있는 링크입니다(스크립트 없이도 됩니다).
// - /rank/ 는 이번 주를 보여 주고, 이번 주를 아직 계산하지 못했으면 오늘을 보여 줍니다.
// - 순위 파일(data/rankings/latest.json)이 없어도 죽지 않습니다. 오늘 순위는 오늘 스냅샷으로 대신 만듭니다.
// - 변동(새로 뜸, ▲, ▼, n일 연속)은 전날 순위와 견줄 수 있을 때만 표시합니다.
// - 출시했고 승인된 글이 5개 이상 실린 화면만 검색에 엽니다. 광고 자리는 만들지 않습니다.
import { page } from '../lib/layout.mjs';
import { trackedCount } from '../lib/data.mjs';
import { addDays, diffDays } from '../../pipeline/lib/kst.mjs';
import { html, easeNote, emptyState, rankMove, toolRow, signed, humanDate, num } from '../components/index.mjs';
import { MIN_APPROVED, COLLAPSE_AFTER, LIST_STYLES, isDate, longDate } from './collection.mjs';

/** 기간 탭(계약 2.4절의 id, 이름, 최근 며칠인지). 이 순서대로 보여 줍니다. */
export const PERIODS = [
  { id: 'today', label: '오늘', days: 0 },
  { id: 'week', label: '이번 주', days: 7 },
  { id: 'month', label: '이번 달', days: 30 },
  { id: 'quarter', label: '분기', days: 90 },
  { id: 'half', label: '반기', days: 180 },
  { id: 'year', label: '올해', days: 365 },
];

const FIXED_NOTE = '순위는 관심이 몰린 정도입니다. 좋다거나 안전하다는 뜻이 아닙니다.';
const NONE_NOTE = '아직 기록이 모자라 계산하지 못했습니다. 기록이 쌓이면 채워집니다.';

export function pages(ctx) {
  const periods = Object.fromEntries(PERIODS.map((def) => [def.id, periodOf(ctx, def)]));
  // /rank/ 는 이번 주. 이번 주를 계산하지 못했으면 오늘.
  const fellBack = periods.week.coverage === 'none';
  const first = fellBack ? periods.today : periods.week;
  const lastmod = isDate(ctx.rankings?.date) ? ctx.rankings.date : ctx.todayDate || ctx.generatedAt.slice(0, 10);

  const out = [renderRank(ctx, first, { path: '/rank/', title: '순위', fellBack, lastmod })];
  for (const def of PERIODS) {
    out.push(renderRank(ctx, periods[def.id], { path: `/rank/${def.id}/`, title: `${def.label} 순위`, fellBack: false, lastmod }));
  }
  return out;
}

/** 오늘 순위가 순위 파일에 없을 때: 오늘 스냅샷의 순서와 "오늘 늘어난 수"로 대신 만듭니다(변동은 알 수 없음). */
function todayFromSnapshot(ctx, def) {
  const items = ctx.todayTools.map((t, i) => ({
    rank: typeof t.today?.rank === 'number' ? t.today.rank : i + 1,
    slug: t.slug,
    gain: t.today?.starsToday ?? null,
    prevRank: null,
    move: 'same',
    moveBy: 0,
    streakDays: 1,
  }));
  return { ...def, from: ctx.todayDate, to: ctx.todayDate, basis: 'trending', coverage: items.length ? 'full' : 'none', note: '', items };
}

/**
 * 한 기간의 자료를 화면에 쓰기 좋게 다듬습니다.
 * 돌려주는 값: { id, label, from, to, basis, coverage, note, rows: [{ item, tool, rank }] }
 */
export function periodOf(ctx, def) {
  const raw = ctx.rankings?.periods?.[def.id];
  let p = raw && typeof raw === 'object' && Array.isArray(raw.items) ? raw : null;
  if (!p && def.id === 'today' && ctx.today) p = todayFromSnapshot(ctx, def);
  // 순위 파일에 기간 날짜가 없으면 기준 날짜에서 거꾸로 세어 채웁니다(계약 2.4절: 최근 7·30·90·180·365일).
  const base = isDate(ctx.rankings?.date) ? ctx.rankings.date : ctx.todayDate;
  const fallbackRange = isDate(base) ? { from: addDays(base, -def.days), to: base } : { from: '', to: '' };
  if (!p) return { ...def, ...fallbackRange, basis: def.id === 'today' ? 'trending' : 'star-gain', coverage: 'none', note: '', rows: [] };

  // 오늘은 하루(from = to), 그 밖의 기간은 from 이 to 보다 앞서야 날짜로 칩니다.
  const hasRange = isDate(p.from) && isDate(p.to) && (def.id === 'today' ? p.from <= p.to : p.from < p.to);
  const coverage = ['full', 'partial', 'none'].includes(p.coverage) ? p.coverage : p.items.length ? 'full' : 'none';
  const limit = Number(ctx.config.site.limits?.rankTop) > 0 ? Math.floor(Number(ctx.config.site.limits.rankTop)) : 20;
  const seen = new Set();
  const rows = [];
  if (coverage !== 'none') {
    p.items.forEach((item, i) => {
      const tool = item && typeof item.slug === 'string' ? ctx.tools.get(item.slug) : null;
      if (!tool || seen.has(tool.slug)) return; // 모르는 저장소와 겹친 줄은 건너뜁니다.
      seen.add(tool.slug);
      rows.push({ item, tool, rank: Number.isInteger(item.rank) && item.rank > 0 ? item.rank : i + 1 });
    });
  }
  return {
    ...def,
    ...(hasRange ? { from: p.from, to: p.to } : fallbackRange),
    basis: p.basis === 'trending' ? 'trending' : 'star-gain',
    coverage,
    note: typeof p.note === 'string' ? p.note.trim() : '',
    rows: rows.slice(0, limit),
  };
}

/** 전날 순위와 견줄 수 있는 줄인지. 전날 기록이 없으면 prevRank 가 비어 있고 move 가 'same' 으로 옵니다(계약 2.4절). */
export function canCompare(item) {
  return !!item && (item.move === 'new' || (Number.isInteger(item.prevRank) && item.prevRank > 0));
}

/**
 * 제목 아래에 늘 보이는 기간 한 줄. "이번 달"이 1일부터인지 최근 30일인지 헷갈리지 않게 날짜를 적습니다.
 * 예: "최근 30일 동안 늘어난 별을 세었습니다(11월 27일~12월 27일)." 날짜를 모르면 ''
 */
function rangeLine(period) {
  const { from, to } = period;
  if (!from || !to) return '';
  if (from === to && period.coverage === 'none') return `${humanDate(to)} 하루 순위입니다.`;
  if (from === to) return `${humanDate(to)} 하루 동안 늘어난 별을 함께 적었습니다. 순서는 GitHub Trending 화면 그대로입니다.`;
  // 해가 바뀌는 기간에는 연도까지 적습니다.
  const show = from.slice(0, 4) === to.slice(0, 4) ? humanDate : longDate;
  return `최근 ${num(diffDays(from, to))}일 동안 늘어난 별을 ${period.coverage === 'none' ? '세는 순위입니다' : '세었습니다'}(${show(from)}~${show(to)}).`;
}

function rankRow({ item, tool, rank }, period, ctx) {
  const gain = typeof item.gain === 'number' && Number.isFinite(item.gain) ? html`<span class="tool-row__period">${period.label} </span>별 ${signed(item.gain)}` : '';
  return toolRow(tool, { ctx, rank, stat: gain, move: canCompare(item) ? rankMove(item) : '', className: 'rank-item' });
}

function renderRank(ctx, period, { path, title, fellBack, lastmod }) {
  const { rows } = period;
  const approved = rows.filter((r) => r.tool.isApproved).length;
  // 출시했고 승인된 글이 5개 이상 실렸을 때만 검색에 엽니다(출시 전과 미리보기는 layout 이 다시 막습니다).
  const indexable = ctx.config.site.launched === true && approved >= MIN_APPROVED;
  const range = rangeLine(period);
  const isTrending = period.basis === 'trending';
  const anyMove = rows.some((r) => String(canCompare(r.item) ? rankMove(r.item) : '') !== '');
  const collapse = rows.length > COLLAPSE_AFTER;

  const tabs = html`<nav class="section" aria-label="기간 고르기">
<div class="seg seg--3">${PERIODS.map(
    (def) => html`<a href="/rank/${def.id}/"${def.id === period.id ? html` aria-current="page"` : ''}>${def.label}</a>`,
  )}</div>
</nav>`;

  // 목록이 첫 화면에 바로 보이도록, 늘 보이는 것은 한 줄로 줄이고 자세한 설명은 접어 둡니다.
  // 일부 기록으로 계산했다는 알림(partial)만은 접지 않습니다. 방문자가 순위를 잘못 읽을 수 있기 때문입니다.
  const metaLines = [
    fellBack ? html`<p class="note">이번 주 순위는 기록이 더 쌓이면 보여 드립니다. 지금은 오늘 순위입니다.</p>` : '',
    period.coverage === 'partial' && period.note ? html`<p class="notice rank-note">${period.note}</p>` : '',
    html`<details class="rank-how"><summary>저장소 ${num(trackedCount(ctx))}개를 견준 순위입니다 <span class="rank-how__more">어떻게 매기나요?</span></summary>
<p class="note">집계 대상: 이 사이트가 추적한 저장소 ${num(trackedCount(ctx))}개 · 기준: 기간 안에 늘어난 별 수</p>
<p class="note">별은 GitHub에서 개발자가 눌러 두는 관심 표시(개발자 관심)입니다. GitHub 전체 순위가 아닙니다.</p>${period.coverage === 'full' && period.note ? html`
<p class="note rank-note">${period.note}</p>` : ''}</details>`,
  ].filter((line) => String(line) !== '');
  const meta = html`<div class="stack rank-meta">${metaLines}</div>`;

  let body;
  if (period.coverage === 'none') {
    body = emptyState(
      period.id !== 'today' && ctx.today ? html`${NONE_NOTE} <a href="/rank/today/">오늘 순위 보기</a>` : NONE_NOTE,
    );
  } else if (!rows.length) {
    body = emptyState('이 기간에는 순위에 오른 저장소가 없습니다.');
  } else {
    body = html`<ol class="list rank-list">${rows.map((r) => rankRow(r, period, ctx))}</ol>
${collapse ? html`<button type="button" class="btn btn-text btn-block" data-list-more hidden>외 <span data-list-more-count>0</span>개 더 보기</button>` : ''}
<p class="note">${
      anyMove
        ? "'새로 뜸'은 전날 순위에 없던 것, ▲·▼ 옆 숫자는 전날보다 오르내린 칸 수, 'n일 연속'은 순위에 이어서 든 날 수입니다."
        : '전날 순위 기록이 없어 오르내림은 표시하지 않았습니다.'
    }</p>
${easeNote({ ctx })}`;
  }

  const main = html`<div class="page-head">
<h1 class="page-title">${period.label} 순위</h1>
${range ? html`<p class="lead rank-range">${range}</p>\n` : ''}<p class="notice">${FIXED_NOTE}</p>
</div>
${tabs}
<section class="section" id="rank-list"${collapse ? html` data-list data-limit="${COLLAPSE_AFTER}"` : ''} aria-labelledby="rank-list-title">
<h2 class="sr-only" id="rank-list-title">${period.label} 순위 목록</h2>
${meta}
${body}
</section>`;

  return {
    path,
    html: page({
      ctx,
      title,
      description: isTrending
        ? `오늘 GitHub Trending 화면에 나온 순서와 오늘 하루 늘어난 개발자 관심(별) 수입니다. ${FIXED_NOTE}`
        : `${period.label} 순위. 이 사이트가 추적한 저장소 가운데 기간 안에 개발자 관심(별)이 많이 늘어난 순서입니다. ${FIXED_NOTE}`,
      path,
      indexable,
      activeTab: 'rank',
      width: 'list',
      styles: LIST_STYLES,
      main,
    }),
    indexable,
    lastmod,
  };
}
