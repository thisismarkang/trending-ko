// 첫 화면(/). 많이 쓰는 커뮤니티의 목록 화면처럼, 오늘 목록이 바로 보이게 합니다(설계서 3.2).
//  짧은 소개 → 거르기 두 줄(쉬운 정도, 직무) → 맨 위 고정 줄 → 오늘 뜬 전체 → 업무 주제로 찾은 도구 → 오늘은 여기까지
//  PC(너비 1000px 이상)에서는 오른쪽 단에, 휴대폰에서는 목록 아래에: 처음 오셨나요, 기간별 순위, 상황별 모음
// 첫 화면에는 광고 자리를 만들지 않습니다.
import { html, safeUrl } from '../lib/html.mjs';
import { page } from '../lib/layout.mjs';
import { EASE_IDS, easeCounts, collectionTools, approvedJobCounts, easyFirst, trackedCount, expandedRows } from '../lib/data.mjs';
import { toolRow, sectionTitle, emptyState, easeNote, easeTag, rankMove, humanDate, humanDateTime, num, chevron } from '../components/index.mjs';
import { FREE_SWITCH_LABEL, hasFreeChoice } from './collection.mjs';
import { expandedStat } from './topics.mjs';
import { addDays, kstHumanDate } from '../../pipeline/lib/kst.mjs';

/** 출시한 뒤에는 승인된 도구가 이만큼 있는 직무 칩만 내보냅니다(설계서 3.5). */
const MIN_APPROVED_PER_JOB = 5;
const SUMMARY_PERIODS = ['week', 'month', 'quarter', 'half', 'year'];
const PERIOD_LABEL = { week: '이번 주', month: '이번 달', quarter: '분기', half: '반기', year: '올해' };
const SUMMARY_ROWS = 10;
/** '업무 주제로 찾은 도구'에서 먼저 보여 줄 수 */
const TOPIC_ROWS = 6;
/** 목록 맨 위에 한 번 더 보여 주는 줄의 수 */
const PINNED = 3;
/** 제목 앞 딱지의 짧은 뜻. 자세한 풀이는 /guide/ease-levels/ 에 있습니다. */
const EASE_HINT = {
  ready: '돈 내지 않고 바로 씁니다',
  prep: '가입·요금제·설치 같은 준비가 있거나, 운영자가 아직 해 보지 않았습니다',
  paste: '명령을 붙여 넣는 창을 씁니다',
  dev: '코드를 쓰는 분을 위한 것입니다',
};

export function pages(ctx) {
  return [
    {
      path: '/',
      html: renderHome(ctx),
      indexable: homeIndexable(ctx),
      lastmod: ctx.todayDate || ctx.generatedAt.slice(0, 10),
    },
  ];
}

/**
 * 맨 위에 먼저 보여 줄 것: 글이 있는 것만(보통 빌드에서는 승인된 글, 미리보기에서는 초안도).
 * 개발자용과 확인 중은 "내 일에 쓸 만한 것"이 아니므로 빼고, 쉬운 것부터 보여 줍니다. 뺀 것은 아래 '오늘 뜬 전체'에 그대로 있습니다.
 */
function cardTools(ctx) {
  return easyFirst(ctx.todayTools.filter((t) => t.hasText && t.ease !== 'dev' && t.ease !== 'unknown'));
}

/** 운영자가 고른 것 가운데 지금 보여 줄 수 있는 것(최대 3개) */
function pickRows(ctx) {
  return (ctx.picks?.items || [])
    .map((p) => ({ tool: ctx.tools.get(p.slug), reason: p.reason }))
    .filter((r) => r.tool && !r.tool.isGone)
    .slice(0, 3);
}

/** 첫 화면은 승인된 글이 하나라도 실려 있을 때만 검색에 엽니다(출시 전에는 layout 이 다시 막습니다). */
function homeIndexable(ctx) {
  const shown = [...cardTools(ctx), ...pickRows(ctx).map((r) => r.tool)];
  return ctx.config.site.launched === true && shown.some((t) => t.isApproved);
}

function renderHome(ctx) {
  const main = ctx.today
    ? html`<div data-seen-scope="${ctx.todayDate}">
${hero(ctx)}
${newSinceBand()}
<div class="two-col">
<div class="two-col__main">
${board(ctx)}
${topics(ctx)}${endMark(ctx)}
</div>
<aside class="two-col__side" aria-label="안내와 순위">
${guide(ctx)}
${rankSummary(ctx)}
${collections(ctx)}
${feedback(ctx)}
</aside>
</div>
</div>`
    : html`${hero(ctx)}
${emptyState('아직 첫 목록을 모으지 못했습니다. 하루 한 번 아침에 새 목록을 올립니다.')}
${guide(ctx)}
${feedback(ctx)}`;

  return page({ ctx, title: '', description: ctx.config.site.description, path: '/', indexable: homeIndexable(ctx), activeTab: 'today', width: 'wide', main });
}

// ---- 짧은 소개 ----
function hero(ctx) {
  const site = ctx.config.site;
  const start = html`<a class="link" href="/guide/">처음이세요?</a>`;
  if (!ctx.today) return html`<section class="hero"><h1>${site.tagline}</h1><p class="lead">${site.description} ${start}</p></section>`;
  const isStale = ctx.todayDate < ctx.generatedAt.slice(0, 10);
  return html`<section class="hero">
<h1>${site.tagline}</h1>
<p class="lead">전 세계 개발자가 공개한 프로그램과 AI 도구를 매일 모아 쉬운 말로 풀어 둡니다. ${start}</p>
${isStale ? html`<p class="note">오늘 목록을 아직 받지 못해 가장 최근 목록을 보여 드립니다.</p>\n` : ''}</section>`;
}

// 두 번째 방문부터 app.js 가 보이게 합니다.
function newSinceBand() {
  return html`<p class="band band-wrap" data-new-since hidden><a href="#today-all"><span>지난번에 보신 뒤 새로 올라온 것 <b data-new-count>0</b>개</span>${chevron}</a></p>`;
}

// ---- 오늘 목록: 거르기 두 줄, 맨 위 고정 줄, 오늘 뜬 전체 ----
/** 쉬운 정도 탭. 스크립트가 꺼져 있으면 누를 때 목록으로 갈 뿐이고, 개수는 그대로 보입니다. */
function easeTabs(ctx) {
  const counts = easeCounts(ctx.todayTools);
  const total = ctx.todayTools.length;
  if (total > 0 && counts.unknown === total) return html`<p class="notice">쉬운 정도는 아직 정하지 못했습니다. 저장소를 읽는 대로 딱지를 붙입니다.</p>`;
  // 오늘 하나도 없는 종류는 탭을 만들지 않습니다.
  const tabs = EASE_IDS.filter((id) => ctx.config.easeById[id] && counts[id] > 0).map((id) => {
    const { tag, short } = ctx.config.easeById[id];
    return html`<a class="tab" href="#today-all" data-ease-filter="${id}"><span>${tag || short}</span> <b>${num(counts[id])}</b></a>`;
  });
  return html`<div class="tabs" role="group" aria-label="쉬운 정도로 걸러 보기"><a class="tab" href="#today-all" data-ease-filter=""><span>전체</span> <b>${num(total)}</b></a>${tabs}</div>`;
}

/** 고를 수 있는 직무('전체' 포함). 고를 것이 없으면 빈 배열 */
function chipJobs(ctx) {
  const counts = approvedJobCounts(ctx);
  const jobs = ctx.config.jobs.filter((j) => j.id === 'all' || !ctx.config.site.launched || (counts[j.id] || 0) >= MIN_APPROVED_PER_JOB);
  return jobs.length > 1 ? jobs : [];
}

/** 직무 줄. 스크립트가 있으면 이 목록을 거르고, 없으면 직무별 화면으로 갑니다. */
function jobTabs(ctx) {
  const jobs = chipJobs(ctx);
  if (!jobs.length) return '';
  return html`<div class="tabs tabs--jobs" role="group" aria-label="직무로 걸러 보기(두 가지까지)"><span class="tabs__label" aria-hidden="true">직무(2개까지)</span>${jobs.map(
    (j) => html`<a class="tab" href="${j.id === 'all' ? '#today-all' : `/job/${j.id}/`}" data-job-chip="${j.id}">${j.label}</a>`,
  )}</div>`;
}

/** 고른 일에 맞는 것이 없을 때 "예: ○○"로 권할 직무: 오늘 글이 있는 것 가운데 차례가 가장 앞선 것(보통 사무·문서). 없으면 null */
function suggestedJob(ctx, tools) {
  return chipJobs(ctx).find((j) => j.id !== 'all' && tools.some((t) => t.jobs.includes(j.id))) || null;
}

/** 목록 맨 위에 한 번 더 보여 주는 줄: 운영자가 고른 것, 없으면 쉬운 것부터 세 개. 거르는 동안에는 app.js 가 감춥니다. */
function pinned(ctx) {
  const chosen = pickRows(ctx);
  const rows = chosen.length ? chosen : cardTools(ctx).slice(0, PINNED).map((tool) => ({ tool, reason: '' }));
  if (!rows.length) return '';
  const when = chosen.length ? humanDate(ctx.picks.updatedAt) : '';
  return html`<div class="board__pinned" data-pinned>
<h3 class="board__cap">${chosen.length ? html`운영자가 직접 고른 것${when ? ` · ${when}` : ''}` : '준비할 것이 적은 것부터'}</h3>
<ul class="list">${rows.map(({ tool, reason }) => toolRow(tool, { ctx, rank: '먼저', note: reason, item: false }))}</ul>
<h3 class="board__cap">오늘 뜬 순서</h3>
</div>`;
}

function board(ctx) {
  const list = ctx.todayTools;
  const readable = cardTools(ctx);
  const collected = humanDateTime(ctx.today.collectedAt) || kstHumanDate(ctx.todayDate);
  // 켜도 달라질 것이 없는 스위치는 두지 않습니다. 해당하는 것이 하나도 없으면 그 사실을 적습니다.
  const freeSwitch = hasFreeChoice(list) ? html`<label class="switch" hidden data-js-show><input type="checkbox" data-free-switch> ${FREE_SWITCH_LABEL}</label>` : '';
  const similar = suggestedJob(ctx, readable);
  return html`<section class="board" id="today-all" data-list data-list-filters="ease jobs free" aria-labelledby="all-title">
<div class="board__head"><h2 class="section-title" id="all-title"><span data-job-title data-template="오늘 뜬 것 가운데 {jobs}">오늘 뜬 도구</span> <span class="count" data-list-count>${num(list.length)}</span></h2><p class="note">${collected}에 모음</p>${freeSwitch}</div>
${easeTabs(ctx)}
${jobTabs(ctx)}
<p class="sr-only" role="status">지금 보이는 도구 <span data-list-count>${num(list.length)}</span>개</p>
<div class="board__body">
<div class="board__cols" aria-hidden="true"><span>순위</span><span>구분</span><span>제목</span><span>직무</span><span>오늘 별</span></div>
${pinned(ctx)}
<ol class="list">${list.map((t) => toolRow(t, { ctx }))}</ol>
${emptyState(
    chipJobs(ctx).length
      ? html`오늘은 고르신 조건에 맞는 도구가 없습니다. 비슷한 일을 하나 더 골라 보시거나${similar ? html`<span data-job-example="${similar.id}">(예: ${similar.label})</span>` : ''}, '전체'를 눌러 보세요. 개발자용은 직무가 정해져 있지 않아 직무를 고르면 빠집니다.`
      : "오늘은 고르신 조건에 맞는 도구가 없습니다. '전체'를 눌러 보세요.",
    { attrs: 'data-list-empty hidden' },
  )}${
    // 스위치 때문에 비었을 때만 보입니다(app.js).
    freeSwitch ? html`\n${emptyState('고르신 조건에는 돈 내지 않고 되는 것이 오늘 없습니다. 스위치를 끄면 모두 보입니다.', { attrs: 'data-list-empty="free" hidden' })}` : ''
  }
</div>
${readable.some((t) => t.isFree) ? '' : html`<p class="note">돈을 내지 않고 바로 쓸 수 있다고 확인한 도구는 오늘 없습니다.</p>\n`}${easeNote({ ctx, withGuideLink: true })}
<p class="note">별은 개발자가 누르는 관심 표시입니다. 순서는 GitHub Trending 화면에 나온 그대로입니다.</p>
</section>`;
}

// ---- 업무 주제로 찾은 도구: Trending 밖에서 더한 것. 새로 더한 것부터 ----
function topics(ctx) {
  // 오늘 Trending 에도 오른 것은 바로 위 목록에 이미 있으므로 여기서는 뺍니다.
  const rows = expandedRows(ctx).filter((r) => !r.tool.today);
  if (!rows.length) return '';
  return html`<section class="topics" aria-labelledby="topics-title">
${sectionTitle('업무 주제로 찾은 도구', { id: 'topics-title', sub: 'Trending에는 업무용이 드물어, 문서·엑셀·회의록 같은 주제로 따로 찾은 것입니다. 순위가 아닙니다.' })}
<ul class="list">${rows.slice(0, TOPIC_ROWS).map(({ tool, label }) => toolRow(tool, { ctx, rank: false, job: label, stat: expandedStat(tool), item: false }))}<li class="row"><a class="row-more" href="/topics/">주제별로 모두 보기</a></li></ul>
</section>
`;
}

// ---- 상황별 모음 ----
function collections(ctx) {
  const tiles = (ctx.config.collections?.collections || [])
    .filter((c) => /^[a-z0-9-]{1,40}$/.test(String(c?.id)))
    .map((c) => ({ c, n: collectionTools(ctx, c).length }))
    .filter((x) => x.n > 0);
  // 직무별 화면으로 가는 길. 설명이 있는 도구(미리보기에서는 초안 포함)가 하나라도 있는 직무만 보여 줍니다.
  const jobs = ctx.config.jobs
    .filter((j) => j.id !== 'all')
    .map((j) => ({ j, n: [...ctx.tools.values()].filter((t) => t.hasText && !t.isGone && (t.jobs || []).includes(j.id)).length }))
    .filter((x) => x.n > 0);
  if (!tiles.length && !jobs.length) return '';
  return html`<section class="side-box" aria-labelledby="col-title">
${sectionTitle('상황별 모음', { id: 'col-title' })}
${tiles.length ? html`<div class="tiles">${tiles.map(({ c, n }) => html`<a class="tile" href="/collection/${c.id}/">${c.label}<small>${num(n)}개</small></a>`)}</div>` : ''}
${jobs.length ? html`<h3 class="section-sub">직무별로 모아 보기</h3>
<div class="chips">${jobs.map(({ j, n }) => html`<a class="chip" href="/job/${j.id}/">${j.label} ${num(n)}</a>`)}</div>` : ''}
</section>`;
}

// ---- 기간별 순위 요약 ----
function rankSummary(ctx) {
  const periods = ctx.rankings?.periods || {};
  const periodId = SUMMARY_PERIODS.find((id) => {
    const p = periods[id];
    return p && p.coverage !== 'none' && Array.isArray(p.items) && p.items.some((it) => ctx.tools.has(it.slug));
  });
  const head = sectionTitle('기간별 순위', {
    id: 'rank-title',
    sub: `이 사이트가 지켜보는 도구 ${num(trackedCount(ctx))}개끼리만 견주었습니다. GitHub 전체 순위가 아니고, 좋다는 뜻도 아닙니다.`,
  });
  if (!periodId) {
    return html`<section class="side-box" aria-labelledby="rank-title">
${head}
${emptyState(html`기록이 쌓이는 중입니다. 며칠 치 기록이 모이면 이번 주 순위부터 보여 드립니다. <a href="/rank/">오늘 순위 보기</a>`)}
</section>`;
  }
  const period = periods[periodId];
  const rows = period.items.filter((it) => ctx.tools.has(it.slug)).slice(0, SUMMARY_ROWS);
  return html`<section class="side-box" aria-labelledby="rank-title">
${head}
<div class="seg">${SUMMARY_PERIODS.map((id) => html`<a href="/rank/${id}/">${PERIOD_LABEL[id]}</a>`)}</div>
<p class="note"><b>${PERIOD_LABEL[periodId]} 순위</b>${period.coverage === 'partial' && period.note ? html` · ${period.note}` : ''}</p>
<ol class="list list--short">${rows.map((it) => {
    const tool = ctx.tools.get(it.slug);
    return html`<li class="row"><a href="${tool.path}"><span class="rank-row__rank">${it.rank}</span><span class="rank-row__name">${tool.name}</span>${rankMove(it)}</a></li>`;
  })}<li class="row"><a class="row-more" href="/rank/${periodId}/">순위 전체 보기</a></li></ol>
</section>`;
}

// ---- 오늘은 여기까지입니다 ----
function endMark(ctx) {
  const prev = ctx.prevDate;
  const label = prev && prev === addDays(ctx.todayDate, -1) ? '어제 것 보기' : prev ? `${kstHumanDate(prev)} 것 보기` : '';
  return html`<section class="end-mark">
<p>오늘은 여기까지입니다.<br>내일 아침에 새 목록이 올라옵니다.</p>
${prev ? html`<a class="btn btn-line" href="/day/${prev}/">${label}</a>` : ''}
</section>`;
}

// ---- 처음 오신 분께: PC 에서는 오른쪽 맨 위, 휴대폰에서는 목록 아래 ----
function guide(ctx) {
  const video = safeUrl(ctx.config.site.youtubeChannelUrl);
  return html`<section class="side-box" aria-labelledby="guide-title">
${sectionTitle('처음 오셨나요?', { id: 'guide-title' })}
<dl class="faq">
<div><dt>이 도구들은 어디서 왔나요?</dt><dd>GitHub(깃허브)에서 왔습니다. 개발자들이 만든 프로그램과 자료를 올려 두고 나누는 웹사이트입니다. 이 사이트는 그곳의 '요즘 뜨는 것(Trending)' 화면을 봅니다.${expandedRows(ctx).length ? ' 문서·엑셀·회의록 같은 업무 주제로 따로 찾은 것도 더합니다.' : ''}</dd></div>
<div><dt>제목 앞 딱지는 무슨 뜻인가요?</dt><dd>${EASE_IDS.filter((id) => EASE_HINT[id] && ctx.config.easeById[id]).map((id) => html`<span class="faq__tag">${easeTag(id, { ctx })} ${EASE_HINT[id]}</span>`)}</dd></div>
<div><dt>쓰기 전에 무엇을 보나요?</dt><dd>누가 만들었는지, 만든 지 얼마나 됐는지, 이용 조건이 무엇인지를 도구마다 적어 둡니다. 회사 PC에서는 사내 규정을 먼저 확인하세요.</dd></div>
</dl>
${video !== '#' ? html`<div class="btn-row"><a class="btn btn-line" href="${video}" target="_blank" rel="noopener noreferrer">직접 해 본 영상 보기</a></div>\n` : ''}</section>`;
}

function feedback(ctx) {
  const url = safeUrl(ctx.config.site.feedbackFormUrl);
  if (url === '#' || !ctx.config.site.feedbackFormUrl) return '';
  return html`<section class="section" aria-labelledby="fb-title">
${sectionTitle('의견 보내기', { id: 'fb-title', sub: '틀린 곳이나 써 본 이야기를 알려 주시면 고치는 데 씁니다.' })}
<div class="btn-row"><a class="btn btn-line" href="${url}" target="_blank" rel="noopener noreferrer">틀린 곳 알려주기</a><a class="btn btn-line" href="${url}" target="_blank" rel="noopener noreferrer">써 본 후기 보내기</a></div>
</section>`;
}
