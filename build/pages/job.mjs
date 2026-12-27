// 직무별 화면(/job/<jobId>/). 그 직무에 맞는 도구 가운데 글이 있는 것을 카드로 보여 줍니다.
// - 어느 직무에 맞는지는 일감 사전(config/tasks.json)의 대응표로 기계적으로 정해진 값(tool.jobs)을 그대로 씁니다.
// - 보통 빌드에서는 승인된 글만, 미리보기(--drafts)에서는 초안도 "검수 전 초안" 표시와 함께 나옵니다.
// - 승인된 항목이 5개 미만이면 검색에 열지 않고 "모으는 중" 안내를 덧붙입니다.
// - 5개 이상이어도 운영자가 쓴 소개글(config/jobs.json 의 intro)이 없으면 검색에 열지 않습니다(모음 화면과 같은 규칙).
// - 'all'(전체)은 첫 화면이 맡으므로 만들지 않습니다. 광고 자리도 만들지 않습니다.
import { page } from '../lib/layout.mjs';
import { jobTools, approvedJobCounts } from '../lib/data.mjs';
import { html, emptyState, tagList, num } from '../components/index.mjs';
import { MIN_APPROVED, LIST_STYLES, isSafeId, approvedCount, listLastmod, hasFreeChoice, freeSwitch, toolSection, todayButton } from './collection.mjs';

export function pages(ctx) {
  const jobs = ctx.config.jobs.filter((j) => j && j.id !== 'all' && isSafeId(j.id) && typeof j.label === 'string' && j.label.trim());
  const counts = approvedJobCounts(ctx);
  return jobs.map((job) => renderJob(ctx, job, jobs, counts));
}

/** 이 직무의 일감: 지금 도구가 있는 것은 딱지로, 없는 것은 "아직 없음" 한 줄로(없는 도구를 있는 줄 알지 않게) */
function taskLine(ctx, job, tools) {
  const tasks = ctx.config.tasks.filter((t) => Array.isArray(t.jobs) && t.jobs.includes(job.id));
  const has = (t) => tools.some((tool) => tool.taskIds.includes(t.id));
  const names = (list) => list.map((t) => t.label).join(', ');
  const label = '이런 일에 쓰는 도구를 모읍니다';
  const filled = tasks.filter(has);
  const waiting = tasks.filter((t) => !has(t));
  if (!filled.length) return waiting.length ? html`<p class="note">${label}: ${names(waiting)}</p>` : '';
  return html`${tagList(filled.map((t) => t.label), { label })}${waiting.length ? html`\n<p class="note">아직 없음: ${names(waiting)}</p>` : ''}`;
}

function renderJob(ctx, job, jobs, counts) {
  const path = `/job/${job.id}/`;
  const site = ctx.config.site;
  const tools = jobTools(ctx, job.id);
  const approved = approvedCount(tools);
  const gathering = approved < MIN_APPROVED;
  // 운영자가 설정에 소개글(intro)을 적어 두었을 때만 보여 줍니다. 없으면 비워 둡니다.
  const intro = typeof job.intro === 'string' ? job.intro.trim() : '';
  // 승인된 글이 5개 이상 실렸고 소개글도 있을 때만 검색에 엽니다(출시 전과 미리보기는 layout 이 다시 막습니다).
  const indexable = site.launched === true && !gathering && intro !== '';
  // 출시한 뒤에는 승인된 도구가 5개 이상인 직무만 이웃 링크로 내보냅니다(첫 화면의 칩과 같은 규칙).
  const neighbours = jobs.filter((j) => j.id === job.id || !site.launched || (counts[j.id] || 0) >= MIN_APPROVED);

  const main = html`<div class="page-head">
<h1 class="page-title">${job.label} 일에 쓸 만한 것</h1>
<p class="lead">${gathering ? `맞는 도구를 모으는 중입니다. 운영자가 읽고 승인한 설명만 싣고, 지금까지 ${num(approved)}개입니다.` : '운영자가 읽고 승인한 설명이 있는 도구만 싣습니다.'}</p>
${intro ? html`<p class="lead job-intro">${intro}</p>\n` : ''}${taskLine(ctx, job, tools)}
</div>
${freeSwitch(tools)}
${
  tools.length
    ? toolSection(tools, { ctx, id: 'job-list', title: '지금 실린 도구', jobId: job.id, free: hasFreeChoice(tools) })
    : html`<section class="section">${emptyState('아직 이 일에 맞는 도구가 없습니다. 맞는 것이 올라오면 여기에 모입니다.')}${todayButton()}</section>`
}
${
  neighbours.length > 1
    ? html`<nav class="section" aria-labelledby="other-jobs-title">
<div class="section-head"><h2 class="section-title" id="other-jobs-title">다른 일 보기</h2></div>
<div class="chips">${neighbours.map(
        (j) => html`<a class="chip" href="/job/${j.id}/"${j.id === job.id ? html` aria-current="page"` : ''}>${j.label}</a>`,
      )}</div>
</nav>`
    : ''
}`;

  return {
    path,
    html: page({
      ctx,
      title: `${job.label} 일에 쓸 만한 것`,
      description: `${job.label} 일에 쓸 만한 공개 도구를 쉬운 한국어로 풀어 모았습니다. 운영자가 읽고 승인한 설명만 싣습니다.`,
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
