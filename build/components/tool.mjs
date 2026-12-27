// 도구 카드(큰 것)와 도구 줄(한 줄짜리).
// 카드에는 설계서 3.3의 일곱 가지만 넣습니다:
//   1 쉬운 정도 딱지 / 2 한국어 이름과 작은 원래 이름 / 3 두 문장(무엇을 해 주나, 직무 예시와 걸림돌)
//   4 준비물 딱지 / 5 오늘 개발자 관심(별)과 며칠째 / 6 쓰기 전에 확인 / 7 검토 상태와 [자세히 보기] [공유]
// 승인된 글이 없으면 이름·숫자·규칙 판정 같은 사실만 보여 주고, 설명 자리는 "설명을 준비하고 있습니다"로 둡니다.
import { html, raw } from '../lib/html.mjs';
import { currentCtx } from '../lib/data.mjs';
import { easeBadge, easeTag } from './ease.mjs';
import { chevron, exampleBlock, prereqTags } from './common.mjs';
import { signed, compactNum, dotDate, num } from './format.mjs';
import { shareButtons } from './share.mjs';
import { toolArt } from './art.mjs';

/** 걸러 보기에 쓰는 속성들(app.js 가 읽습니다). 카드와 줄이 같은 속성을 씁니다. */
export function itemAttrs(tool) {
  return html` data-item data-slug="${tool.slug}" data-ease="${tool.ease}" data-jobs="${tool.jobs.join(' ')}"${
    tool.isFree ? raw(' data-free="1"') : ''
  }`;
}

/**
 * "3일째 뜨는 중" / "이 사이트 목록에 처음 나옴" / ''
 * 이 사이트가 기록을 시작한 날에 본 것은 전부터 떠 있었는지 알 수 없으므로 아무것도 적지 않습니다.
 */
export function streakText(tool, { ctx = currentCtx() } = {}) {
  const tr = tool.trending;
  if (!tr) return '';
  if (typeof tr.streak === 'number' && tr.streak >= 2) return `${num(tr.streak)}일째 뜨는 중`;
  // 업무 주제로 먼저 실렸던 도구는 이 사이트에 이미 있었습니다.
  if (tool.repo?.expand) return '';
  const firstRecord = [...(ctx.dates || [])].sort()[0];
  if (tool.today && tr.firstSeen && tr.firstSeen === ctx.todayDate && tr.firstSeen !== firstRecord) return '이 사이트 목록에 처음 나옴';
  return '';
}

/** "오늘 개발자 관심(별) +1,280 · 3일째 뜨는 중" 같은 사실 한 줄 */
export function statsLine(tool, { ctx = currentCtx() } = {}) {
  const parts = [];
  if (tool.today && typeof tool.today.starsToday === 'number') parts.push(`오늘 개발자 관심(별) ${signed(tool.today.starsToday)}`);
  else if (typeof tool.starsTotal === 'number') parts.push(`개발자 관심(별) ${compactNum(tool.starsTotal)}`);
  else if (tool.today) parts.push('오늘 뜬 저장소');
  const streak = streakText(tool, { ctx });
  if (streak) parts.push(streak);
  return parts.join(' · ');
}

/** 도구 화면 맨 위의 얇은 띠(카카오톡 링크로 바로 들어온 분을 위한 것). 상세 화면과 번역문 화면이 같이 씁니다. */
export const TOOL_BANNER = html`<p class="top-band"><a href="/"><span>오늘 뜬 공개 도구를 쉬운 말로 풀어 드리는 곳입니다</span><b>오늘 목록 보기</b></a></p>`;

/** 미리보기(--drafts)에서만: 이 화면의 글이 아직 초안이라는 표시 */
export function draftNotice(tool, what = '설명') {
  if (!tool.isDraft) return '';
  return html`<p class="notice draft-notice" role="note"><span class="tag tag-draft">검수 전 초안</span> 이 화면의 ${what}은 운영자가 아직 읽지 않은 초안입니다. 공개 사이트에는 보이지 않습니다.</p>`;
}

/** 설명 검토 상태 한 줄. 운영자가 고쳤는지는 알 수 없으므로 "고침"이라고 적지 않습니다. */
export function reviewStatus(tool) {
  if (tool.isApproved) {
    const when = dotDate(tool.content?.review?.approvedAt);
    return `운영자가 읽고 승인함${when ? ` · ${when}` : ''}${tool.content?.review?.easeConfirmed === true ? ' · 직접 해 봄' : ''}`;
  }
  if (tool.isDraft) return '검수 전 초안입니다. 공개 사이트에는 보이지 않습니다.';
  return '설명 검토 전입니다. 사실만 보여 드립니다.';
}

/** 직무에 맞는 예시를 고릅니다. 고른 직무에 맞는 것이 없으면 글의 기본 예시. */
function pickExample(tool, jobId, ctx) {
  const c = tool.content;
  if (!c) return '';
  const cfg = ctx.config;
  const jobsOfTask = (taskId) => cfg.taskById[taskId]?.jobs || [];
  const jobLabel = jobId && jobId !== 'all' ? cfg.jobById[jobId]?.label || '' : '';
  if (jobLabel && c.example && !jobsOfTask(c.example.taskId).includes(jobId)) {
    const uc = (Array.isArray(c.useCases) ? c.useCases : []).find((u) => u?.text && jobsOfTask(u.taskId).includes(jobId));
    if (uc) return exampleBlock({ text: uc.text, hurdle: c.example.hurdle }, { jobLabel });
  }
  return exampleBlock(c.example, { jobLabel: jobLabel && jobsOfTask(c.example?.taskId).includes(jobId) ? jobLabel : '' });
}

/** "쓰기 전에 확인 › 확인할 점 N가지" 줄. 상세 화면의 id="checks" 구역으로 갑니다. */
function checksLink(tool) {
  const n = tool.checks.length;
  const tail = !tool.repo ? '사실을 모으는 중입니다' : n > 0 ? `확인할 점 ${num(n)}가지` : '라이선스와 만든 날 보기';
  return html`<a class="tool-card__checks" href="${tool.path}#checks"><span><b>쓰기 전에 확인</b> · ${tail}</span>${chevron}</a>`;
}

/**
 * 도구 카드.
 * toolCard(tool, { ctx, jobId })
 * - jobId: 직무 화면에서 그 직무에 맞는 예시를 먼저 보여 줄 때 넘깁니다(없으면 글의 기본 예시).
 * - headingLevel: 카드 제목 단계(기본 3)
 * - share: false 로 주면 [공유]를 뺍니다.
 */
export function toolCard(tool, { ctx = currentCtx(), jobId = '', headingLevel = 3, share = true } = {}) {
  const cfg = ctx.config;
  const c = tool.content;
  const h = raw(headingLevel === 2 ? 'h2' : 'h3');
  const jobLabels = tool.jobs.map((id) => cfg.jobById[id]?.label).filter(Boolean);
  const stats = statsLine(tool, { ctx });

  // 제목은 링크로 만들지 않습니다(한 줄짜리 글자는 누르기에 너무 낮습니다). 누르는 곳은 아래 [자세히 보기]입니다.
  // 목록과 같은 제목(쓰임새 한 줄)을 쓰고, 이름은 그 아래에 작게 적습니다.
  const names = [c?.koName, tool.fullName].filter((x) => x && x !== tool.headline).join(' · ');
  const title = html`<${h} class="tool-card__title">${tool.headline}</${h}>${names ? html`<p class="tool-card__orig">${names}</p>` : ''}`;

  const body = c
    ? html`${c.what ? html`<p class="tool-card__what">${c.what}</p>` : ''}${pickExample(tool, jobId, ctx)}`
    : html`<p class="tool-card__pending">${tool.isNameOnly ? '소개 글을 싣지 않고 이름과 숫자만 적습니다.' : '설명을 준비하고 있습니다.'}</p>${
        tool.description ? html`<p class="tool-card__origdesc"><b>원문 소개</b> <span class="orig-text">${tool.description}</span></p>` : ''
      }`;

  return html`<article class="card tool-card${tool.isDraft ? ' is-draft' : ''}"${itemAttrs(tool)}>
<div class="tool-card__top">${easeBadge(tool.ease, { ctx })}${tool.isDraft ? html`<span class="tag tag-draft">검수 전 초안</span>` : ''}${
    jobLabels.length ? html`<span class="tool-card__jobs">${jobLabels.slice(0, 3).join(' · ')}${jobLabels.length > 3 ? ` 외 ${jobLabels.length - 3}` : ''}</span>` : ''
  }</div>
<div class="tool-card__head">${title}</div>
${body}
${prereqTags(tool, { ctx })}
${stats ? html`<p class="tool-card__stats">${stats}</p>` : ''}
${checksLink(tool)}
${tool.isDraft ? '' : html`<p class="tool-card__status">${reviewStatus(tool)}</p>
`}<div class="tool-card__actions"><a class="btn btn-primary" href="${tool.path}" aria-label="${tool.name} 자세히 보기">자세히 보기</a>${share ? shareButtons(tool, { ctx }) : ''}</div>
</article>`;
}

/** 목록에서 제목 뒤에 붙이는 의견 수 "[3]". 의견이 없으면 아무것도 적지 않습니다. */
function voiceCount(tool) {
  const n = tool.voices?.voices;
  if (!Number.isInteger(n) || n < 1) return '';
  return html`<span class="tool-row__voices"><span aria-hidden="true">[${num(n)}]</span><span class="sr-only">의견 ${num(n)}개</span></span>`;
}

/** 제목 앞 말머리의 글자. 첫 일감이 주로 쓰이는 직무의 짧은 이름, 직무가 없는 개발자용은 '개발'. 그 밖에는 빈 글자 */
export function rowCategory(tool, { ctx = currentCtx() } = {}) {
  const { taskById, jobById } = ctx.config;
  const main = (tool.taskIds || []).map((id) => taskById[id]?.jobs?.[0]).find((id) => jobById[id]);
  const job = jobById[main || tool.jobs[0]];
  if (job) return job.short || job.label;
  return tool.ease === 'dev' ? '개발' : '';
}

/**
 * 도구 한 줄(목록용). <ul class="list"> 또는 <ol class="list"> 안에 넣습니다.
 * 커뮤니티 게시판처럼 순위 | 작은 그림 | [말머리] 제목 [의견 수] 원래 이름 | 쉬운 정도 | 숫자 순서로 한 줄에 놓입니다.
 * 휴대폰에서는 제목(세 줄까지) 아래에 쉬운 정도, 숫자, 의견 수가 옵니다. 의견 수와 초안 표시는 제목 글과 따로 두어, 제목이 길어 잘려도 늘 보입니다.
 * 제목은 쓰임새 한 줄(headline). 없으면 한국어 이름, 그것도 없으면 원래 이름과 원문 설명.
 * toolRow(tool, { ctx, rank, stat })
 * - rank: 앞에 보일 순위. 안 주면 오늘 순위, 그것도 없으면 안 나옴. false 를 주면 숨김.
 * - stat: 오른쪽 숫자 글자(글자 또는 html`...`). 안 주면 "오늘 별 +1,280".
 * - job: 말머리에 다른 글자(예: 업무 주제)를 적을 때. 안 주면 rowCategory
 * - move: 순위 변동 표시(rankMove 의 결과)
 * - item: false 면 걸러 보기와 개수 세기에서 빼는 줄(위쪽 목록에 이미 있거나 거르기와 상관없는 것)
 * - search: true 면 찾기 화면에서 쓸 낱말들을 붙입니다.
 * - className: 줄에 더 붙일 이름
 */
export function toolRow(tool, { ctx = currentCtx(), rank, stat, job, move = '', item = true, search = false, className = '' } = {}) {
  const c = tool.content;
  const shownRank = rank === false ? null : (rank ?? tool.today?.rank ?? null);
  const statText =
    stat !== undefined ? stat : tool.today && typeof tool.today.starsToday === 'number' ? html`<span class="tool-row__stat-label">오늘 별 </span>${signed(tool.today.starsToday)}` : '';
  const cat = job ?? rowCategory(tool, { ctx });
  const voices = voiceCount(tool);
  const marks = String(voices) || tool.isDraft ? html`<span class="tool-row__marks">${voices}${tool.isDraft ? html`<span class="tag tag-draft">초안</span>` : ''}</span>` : '';
  return html`<li class="row tool-row${tool.isDraft ? ' is-draft' : ''}${className ? ` ${className}` : ''}"${item ? itemAttrs(tool) : ''}${
    search ? html` data-search="${searchWords(tool, { ctx })}"` : ''
  }><a class="tool-row__link" href="${tool.path}">${shownRank !== null ? html`<span class="tool-row__rank">${shownRank}</span>` : ''}<span class="tool-row__thumb">${toolArt(tool)}</span><span class="tool-row__title"><span class="tool-row__head">${
    cat ? html`<span class="tool-row__cat">[${cat}]</span> ` : ''
  }<span class="tool-row__name">${tool.headline}</span></span>${
    c?.koName ? html` <span class="tool-row__orig">${tool.fullName}</span>` : tool.description ? html` <span class="tool-row__orig orig-text">${tool.description}</span>` : ''
  }</span> <span class="tool-row__meta">${easeTag(tool.ease, { ctx })}${String(statText) ? html` <span class="tool-row__stat">${statText}</span>` : ''}${String(marks) ? html` ${marks}` : ''}${
    String(move) ? html` <span class="tool-row__move">${move}</span>` : ''
  }</span></a></li>`;
}

/** 적힌 말이 달라도 같은 것을 찾게 하려고 더하는 말. 왼쪽이 글에 있으면 오른쪽도 찾을 수 있습니다. */
const ALSO = [
  [/claude/, '클로드'],
  [/github/, '깃허브'],
  [/웹사이트|웹 화면/, '홈페이지'],
  [/엑셀/, 'excel 스프레드시트'],
  [/발표 자료|슬라이드/, 'ppt 피피티 파워포인트'],
];

/** 찾기 화면에서 견줄 낱말들(소문자). 이름, 쓰임새, 하는 일, 직무와 일감 */
export function searchWords(tool, { ctx = currentCtx() } = {}) {
  const c = tool.content;
  const text = [tool.fullName, tool.headline, c?.koName, c?.what, ...tool.jobs.map((id) => ctx.config.jobById[id]?.label), ...tool.taskIds.map((id) => ctx.config.taskById[id]?.label), tool.description]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return [text, ...ALSO.filter(([re]) => re.test(text)).map(([, more]) => more)].join(' ');
}

/**
 * 큰 그림 한 칸('오늘의 베스트'). 그림 위에 쉬운 정도, 그림 아래 쓰임새 제목(네 줄까지)과 말머리·숫자.
 * bestTile(tool, { ctx, reason }) - reason: 운영자가 고른 것이면 그 까닭(숫자 대신 끝까지 적습니다). 고른 것이 아니면 null
 */
export function bestTile(tool, { ctx = currentCtx(), reason = null } = {}) {
  const cat = rowCategory(tool, { ctx });
  const star = tool.today && typeof tool.today.starsToday === 'number' ? `오늘 별 ${signed(tool.today.starsToday)}` : '';
  const meta = reason !== null ? reason || '운영자가 고름' : html`${cat}${cat && star ? ' · ' : ''}${star ? html`<span class="best__star">${star}</span>` : ''}`;
  return html`<li class="best__item"><a href="${tool.path}"><span class="best__art">${toolArt(tool)}${easeTag(tool.ease, { ctx })}</span><span class="best__title">${tool.headline}</span><span class="best__meta">${tool.isDraft ? html`<span class="tag tag-draft">초안</span> ` : ''}${meta}</span></a></li>`;
}

/**
 * 순위 변동 표시: "새로 뜸" / "▲ 2" / "▼ 1" / "5일 연속" / ''
 * item 은 data/rankings 의 한 줄({ move, moveBy, streakDays, prevRank }).
 */
export function rankMove(item) {
  if (!item) return '';
  if (item.move === 'new') return html`<span class="move move--new">새로 뜸</span>`;
  if (item.move === 'up' && item.moveBy > 0)
    return html`<span class="move move--up"><span aria-hidden="true">▲ ${item.moveBy}</span><span class="sr-only">${item.moveBy}칸 오름</span></span>`;
  if (item.move === 'down' && item.moveBy > 0)
    return html`<span class="move move--down"><span aria-hidden="true">▼ ${item.moveBy}</span><span class="sr-only">${item.moveBy}칸 내림</span></span>`;
  if (typeof item.streakDays === 'number' && item.streakDays >= 2) return html`<span class="move">${item.streakDays}일 연속</span>`;
  return '';
}
