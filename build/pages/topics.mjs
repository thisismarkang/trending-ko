// 업무 주제로 찾은 도구(/topics/). Trending 은 개발자들의 화면이라 업무용이 드물어, 주제를 정해 따로 찾은 것입니다(계약 2.9절).
// - data/expand/latest.json 에 있고 글이 있는 것만 싣습니다(보통 빌드에서는 승인된 글만, 미리보기에서는 초안도).
// - 실을 것이 하나도 없으면 화면을 만들지 않습니다. 첫 화면의 링크도 그때는 나오지 않습니다.
// - 승인된 글이 5개 이상일 때만 검색에 엽니다. 광고 자리는 만들지 않습니다.
import { page } from '../lib/layout.mjs';
import { expandedRows } from '../lib/data.mjs';
import { html, toolRow, easeNote, compactNum, num } from '../components/index.mjs';
import { LIST_STYLES, MIN_APPROVED, approvedCount, listLastmod } from './collection.mjs';

/** 줄 오른쪽에 적는 숫자. 오늘 Trending 에도 있으면 다른 목록처럼 오늘 별을 적습니다. */
export function expandedStat(tool) {
  if (tool.today) return undefined;
  return typeof tool.starsTotal === 'number' ? `전체 별 ${compactNum(tool.starsTotal)}` : '';
}

/** 주제별로 묶습니다. 주제의 순서는 설정(config/topics.json)의 순서, 설정에서 빠진 주제는 맨 뒤 */
export function topicGroups(ctx) {
  const order = ctx.config.topics?.topics || [];
  const groups = new Map();
  for (const row of expandedRows(ctx)) {
    if (!groups.has(row.topic)) groups.set(row.topic, { topic: row.topic, label: row.label, rows: [] });
    groups.get(row.topic).rows.push(row);
  }
  const at = (g) => (order.includes(g.topic) ? order.indexOf(g.topic) : order.length);
  return [...groups.values()].sort((a, b) => at(a) - at(b));
}

export function pages(ctx) {
  const groups = topicGroups(ctx);
  if (!groups.length) return [];
  const tools = groups.flatMap((g) => g.rows.map((r) => r.tool));
  const indexable = ctx.config.site.launched === true && approvedCount(tools) >= MIN_APPROVED;
  const main = html`<div class="page-head">
<h1 class="page-title">업무 주제로 찾은 도구</h1>
<p class="lead">Trending은 개발자들이 보는 화면이라 업무용이 드뭅니다. 그래서 문서·엑셀·회의록 같은 주제를 정해 따로 찾았습니다.</p>
<p class="note">미리 살펴 골라 둔 것부터 더하고, 그다음에는 별이 많은 것부터 프로그램이 찾습니다. 설명은 운영자가 읽고 승인한 것만 싣습니다. 순위가 아니고, 좋다거나 안전하다는 뜻도 아닙니다.</p>
</div>
${groups.length > 1 ? html`<nav class="topic-nav" aria-label="주제 고르기"><ul class="chips">${groups.map((g) => html`<li><a class="chip" href="#topic-${g.topic}">${g.label} ${num(g.rows.length)}</a></li>`)}</ul></nav>\n` : ''}${groups.map(
    (g) => html`<section class="section" id="topic-${g.topic}" aria-labelledby="topic-${g.topic}-title">
<h2 class="section-title" id="topic-${g.topic}-title">${g.label} <span class="count">${num(g.rows.length)}</span></h2>
<ul class="list">${g.rows.map(({ tool }) => toolRow(tool, { ctx, rank: false, stat: expandedStat(tool) }))}</ul>
</section>
`,
  )}${easeNote({ ctx, withGuideLink: true })}
<p class="list-actions"><a class="btn btn-line" href="/#today-all">오늘 뜬 도구 보기</a></p>`;
  return [
    {
      path: '/topics/',
      html: page({
        ctx,
        title: '업무 주제로 찾은 도구',
        description: '한글 문서, PDF, 엑셀, 회의록, 번역처럼 업무 주제를 정해 찾은 공개 도구를 쉬운 한국어로 풀어 드립니다.',
        path: '/topics/',
        indexable,
        width: 'list',
        styles: LIST_STYLES,
        main,
      }),
      indexable,
      lastmod: listLastmod(tools, ctx),
    },
  ];
}
