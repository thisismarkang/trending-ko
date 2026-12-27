// 찾기(/search/). 위쪽 띠의 검색창이 여기로 옵니다(/search/#q=낱말).
// - 모든 줄을 미리 실어 두고 app.js 가 이 기기 안에서 맞는 것만 남깁니다. 낱말은 주소의 # 뒤에 적으므로 서버로 가지 않습니다.
// - 스크립트가 꺼져 있으면 폼이 /search/?q=낱말 로 가서 모든 도구가 그대로 보입니다(이때는 낱말이 주소에 붙어 서버로 갑니다).
// - 검색에는 열지 않습니다(noindex).
import { page } from '../lib/layout.mjs';
import { html, toolRow, searchWords, easeNote, emptyState, num } from '../components/index.mjs';
import { LIST_STYLES } from './collection.mjs';
import { expandedStat } from './topics.mjs';

/** 눌러 볼 낱말 후보. 지금 실린 도구에서 하나라도 나오는 것만, 최대 네 개 보여 줍니다. */
const WORDS = ['PDF', '뉴스', '디자인', '엑셀', '번역', '회의록', '보고서', '그래프'];
const MAX_WORDS = 4;

/** 오늘 뜬 것을 순서대로 먼저, 그다음 설명이 있는 것, 나머지 */
function searchable(ctx) {
  const at = (t) => (t.today ? t.today.rank : t.hasText ? 1000 : 2000);
  return [...ctx.tools.values()].filter((t) => !t.isGone).sort((a, b) => at(a) - at(b) || a.fullName.localeCompare(b.fullName));
}

export function pages(ctx) {
  const tools = searchable(ctx);
  const texts = tools.map((t) => searchWords(t, { ctx }));
  const words = WORDS.filter((w) => texts.some((s) => s.includes(w.toLowerCase()))).slice(0, MAX_WORDS);
  const main = html`<div class="page-head">
<h1 class="page-title"><span data-search-title>모든 도구</span> <span class="count" data-search-count>${num(tools.length)}</span></h1>
<p class="note" data-search-hint>위 검색창에 낱말을 적어 보세요. 찾는 일은 이 기기 안에서 합니다.</p>
${words.length ? html`<p class="chips" data-js-show hidden>${words.map((w) => html`<button type="button" class="chip" data-search-word="${w}">${w}</button>`)}</p>\n` : ''}<p class="notice" data-search-note hidden></p>
<p class="sr-only" role="status" data-search-say></p>
</div>
<section class="section" data-search-list aria-label="찾은 도구">
<ul class="list">${tools.map((t) => toolRow(t, { ctx, rank: false, search: true, stat: expandedStat(t) }))}</ul>
${emptyState(html`적으신 낱말이 들어 있는 도구가 아직 없습니다. 한 낱말로 줄여 보시거나 <a href="/#today-all">오늘 목록</a>을 보세요. 아직 설명을 쓰지 않은 도구는 영어 이름으로만 찾아집니다.`, { attrs: 'data-search-empty hidden' })}
</section>
${easeNote({ ctx, withGuideLink: true })}`;
  return [
    {
      path: '/search/',
      html: page({ ctx, title: '찾기', description: '이 사이트에 실린 도구를 하려는 일로 찾습니다.', path: '/search/', indexable: false, width: 'list', styles: LIST_STYLES, main }),
      indexable: false,
      lastmod: ctx.todayDate || ctx.generatedAt.slice(0, 10),
    },
  ];
}
