// "처음이세요?" 안내(/guide/)와 안내 글 하나씩(/guide/<이름>/).
// 글은 content/guides/<이름>.md 에 있습니다. 파일 이름이 곧 주소이므로 영문 소문자·숫자·'-' 만 씁니다.
// 머리말: title, description, updated, status, order(작은 수가 먼저. 없으면 맨 뒤에 이름순).
// - /guide/ 는 모든 글을 한 화면에 묶어 보여 줍니다(누르면 펼쳐지는 모양. 스크립트 없이 됩니다).
// - 검색 규칙: 글마다 status 가 confirmed 일 때만 indexable. 묶음 화면은 실린 글이 모두 확인됐을 때만 indexable.
import fs from 'node:fs';
import path from 'node:path';
import { page } from '../lib/layout.mjs';
import { html, raw, sectionTitle, emptyState, chevron } from '../components/index.mjs';
import { PROSE_CSS, contentDir, readDoc, isConfirmed, updatedOf, renderBody, metaLine, linkRow, warn } from './static.mjs';

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;
const HUB_TITLE = '처음이세요?';
const HUB_DESCRIPTION = 'GitHub(깃허브)를 한 번도 써 보지 않은 분을 위한 안내입니다. 낯선 낱말과 딱지 읽는 법을 쉬운 말로 풀었습니다.';

/** content/guides 의 글을 순서대로 읽습니다. */
export function loadGuides(ctx) {
  const dir = contentDir(ctx, 'guides');
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.md'));
  } catch (e) {
    if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e;
  }
  const guides = [];
  for (const file of files.sort()) {
    const name = file.slice(0, -3);
    if (!NAME_RE.test(name)) {
      warn(ctx, `content/guides 에 이름이 주소로 쓸 수 없는 글이 있어 건너뜁니다(영문 소문자·숫자·'-' 만 됩니다).`);
      continue;
    }
    const doc = readDoc(path.join(dir, file));
    if (!doc || !doc.body) continue;
    const order = Number(doc.meta.order);
    guides.push({
      name,
      path: `/guide/${name}/`,
      doc,
      title: doc.meta.title || name,
      description: doc.meta.description || '',
      order: doc.meta.order !== undefined && doc.meta.order !== '' && Number.isFinite(order) ? order : Infinity,
      confirmed: isConfirmed(doc),
    });
  }
  guides.sort((a, b) => (a.order === b.order ? a.name.localeCompare(b.name) : a.order - b.order));
  return guides;
}

/** 묶음 화면: 글마다 누르면 펼쳐지는 상자 하나 */
function hubItem(ctx, g, i) {
  const body = renderBody(g.doc.body, { ctx, shift: 1, ids: false, source: `content/guides/${g.name}.md` });
  return html`<details class="guide-item" id="g-${g.name}"${i === 0 ? raw(' open') : ''}>
<summary><span class="guide-item__num" aria-hidden="true">${i + 1}</span><h2 class="guide-item__title">${g.title}</h2>${
    g.description ? html`<span class="guide-item__desc">${g.description}</span>` : ''
  }${chevron}</summary>
<div class="guide-item__body">
${metaLine(g.doc)}
<div class="prose doc-body">
${body}
</div>
<p class="note"><a href="${g.path}">이 글만 따로 보기</a></p>
</div>
</details>`;
}

/** 맨 위의 짧은 순서와, 시간이 없는 분께 권하는 글(번호는 실제 차례에서 셉니다) */
function hubStart(guides) {
  const pick = (name, label) => {
    const i = guides.findIndex((g) => g.name === name);
    return i < 0 ? null : html`<a href="${guides[i].path}">${i + 1}번(${label})</a>`;
  };
  const level = pick('ease-levels', '쉬운 정도');
  const check = pick('before-you-use', '쓰기 전에 확인');
  return html`<section class="section" aria-labelledby="guide-start-title">
${sectionTitle('이렇게 보시면 됩니다', { id: 'guide-start-title' })}
<ol class="steps">
<li><b>1.</b> <a class="link" href="/">오늘</a> 화면에서 내가 하는 일을 고릅니다.</li>
<li><b>2.</b> 목록에서 제목 앞 딱지를 보고, 마음에 드는 제목을 누릅니다.</li>
<li><b>3.</b> 도구 화면에서 준비물과 '쓰기 전에 확인'을 읽은 뒤 따라 합니다. 준비물이 부담스러우면 넘기셔도 됩니다.</li>
</ol>
${level && check ? html`<p class="note">시간이 없으면 아래에서 ${level}과 ${check}만 읽으셔도 됩니다.</p>\n` : ''}</section>`;
}

function renderHub(ctx, guides) {
  const indexable = guides.length > 0 && guides.every((g) => g.confirmed);
  const list = guides.length
    ? html`<div class="guide-list">${guides.map((g, i) => hubItem(ctx, g, i))}</div>`
    : emptyState('안내 글을 준비하고 있습니다.');
  const main = html`<div class="page-head">
<h1 class="page-title">${HUB_TITLE}</h1>
<p class="lead">GitHub(깃허브)를 한 번도 써 보지 않은 분을 위한 안내입니다.</p>
</div>
${hubStart(guides)}
<section class="section" aria-labelledby="guide-list-title">
${sectionTitle('낱말과 딱지 풀이', { id: 'guide-list-title', sub: '궁금한 것을 누르면 펼쳐집니다.' })}
${list}
</section>
<section class="section" aria-labelledby="guide-next-title">
${sectionTitle('다 읽으셨다면', { id: 'guide-next-title' })}
<div class="btn-row"><a class="btn btn-primary" href="/">오늘 목록 보기</a><a class="btn btn-line" href="/rules/">판정 규칙 보기</a></div>
<p class="note">틀린 곳이나 더 궁금한 것은 <a href="/contact/">문의</a>로 알려 주세요.</p>
</section>`;
  const updated = guides.map((g) => updatedOf(g.doc)).filter(Boolean).sort().pop() || '';
  return {
    path: '/guide/',
    html: page({ ctx, title: HUB_TITLE, description: HUB_DESCRIPTION, path: '/guide/', indexable, activeTab: 'guide', main, styles: [PROSE_CSS] }),
    indexable,
    lastmod: updated,
  };
}

function renderGuide(ctx, guides, i) {
  const g = guides[i];
  const prev = guides[i - 1];
  const next = guides[i + 1];
  const indexable = g.confirmed;
  const body = renderBody(g.doc.body, { ctx, source: `content/guides/${g.name}.md` });
  const main = html`<article class="doc">
<div class="page-head">
<p class="note"><a href="/guide/">${HUB_TITLE}</a> · ${i + 1} / ${guides.length}</p>
<h1 class="page-title">${g.title}</h1>
${g.description ? html`<p class="lead">${g.description}</p>` : ''}
${metaLine(g.doc)}
</div>
<div class="prose doc-body">
${body}
</div>
</article>
<nav class="section doc-links" aria-labelledby="guide-more-title">
<h2 class="section-title" id="guide-more-title">이어서 읽기</h2>
<ul class="list">${next ? linkRow(next.path, next.title, '다음 글') : ''}${prev ? linkRow(prev.path, prev.title, '이전 글') : ''}<li class="row"><a class="row-more" href="/guide/">안내 전체 보기</a></li></ul>
</nav>`;
  return {
    path: g.path,
    html: page({ ctx, title: g.title, description: g.description, path: g.path, indexable, activeTab: 'guide', main, styles: [PROSE_CSS] }),
    indexable,
    lastmod: updatedOf(g.doc),
  };
}

export function pages(ctx) {
  const guides = loadGuides(ctx);
  return [renderHub(ctx, guides), ...guides.map((g, i) => renderGuide(ctx, guides, i))];
}
