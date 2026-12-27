// 상세 화면(build/pages/tool.mjs), 설명서 번역문 화면(build/pages/readme.mjs)과 그 꾸밈·스크립트(build/assets/tool.css, tool.js) 시험.
// 가짜 자료(build/fixtures/site)를 임시 폴더(os.tmpdir 아래)에 복사해 조금씩 바꿔 가며 확인합니다.
// 실제 data/, content/, dist/ 는 건드리지 않고, 인터넷도 쓰지 않습니다.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse, HTMLElement } from 'node-html-parser';
import { loadSiteData } from '../lib/data.mjs';
import { build } from '../build.mjs';
import { testConfig, makeTmp, removeTmp, readTree, copyFixture } from '../fixtures/helpers.mjs';
import { pages, youtubeId } from './tool.mjs';
import { pages as readmePages, renderReadme, README_NOTICE } from './readme.mjs';
import { stripTracking } from '../../pipeline/draft/clean-source.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.join(HERE, '..', 'assets');
const NOW = new Date('2026-12-27T01:00:00Z');
const DRAFT_MARK = '초안표식ZZZ';
const SLUG = 'oldie--yesterday-only';
const VIDEO_ID = 'dQw4w9WgXcQ';
const tmps = [];
after(() => tmps.forEach(removeTmp));

// 설명서 번역문에 나쁜 것을 일부러 섞은 본보기
const EVIL_MD = `# 회의록 도우미 <script>alert("xss-readme")</script>

설치는 [설치 문서](https://example.com/docs?a=1&b=2)를 봅니다. [나쁜 링크](javascript:alert('xss-link')) [상대 링크](docs/guide.md) [두 빗금 링크](//evil.example/x)

![화면 그림](https://example.com/shot.png) <img src="x" onerror="alert('xss-img')" alt="날것 그림">

<iframe src="https://evil.example/frame"></iframe>
<style>body { display: none }</style>
<a href="https://ok.example/" onclick="alert('xss-click')" target="_blank">날것 링크</a>
<div onmouseover="alert('xss-over')" style="position:fixed">겉 글자</div>
<svg><script>alert("xss-svg")</script></svg>

## 쓰는 법

| 이름 | 값 |
|---|:-:|
| 가 | 1 |

\`\`\`bash
npm install yesterday-only
\`\`\`

> 인용한 글

1. 첫째
2. **둘째**
`;

function fullContent(over = {}) {
  return {
    slug: SLUG,
    fullName: 'Oldie/yesterday-only',
    koName: '회의록 정리 도우미',
    what: '녹음한 회의 글을 올리면 회의록으로 정리해 줍니다.',
    example: {
      taskId: 'meeting-notes',
      before: '지금은 녹음을 다시 들으며 손으로 받아 적습니다',
      after: '녹음 글을 올리면 결정한 일과 할 일을 나눠 받습니다',
      hurdle: 'PC에 프로그램을 설치해야 합니다',
    },
    tasks: [
      { id: 'meeting-notes', quote: 'Turn recordings into notes.' },
      { id: 'spreadsheet', quote: 'Export to sheets.' },
    ],
    overview: {
      what: '녹음 글에서 결정한 일과 할 일을 나눠 적어 주는 스킬입니다.',
      who: '회의가 잦은 팀의 총무 담당자에게 맞습니다.',
      prep: 'PC와 설치 프로그램이 필요합니다.',
    },
    useCases: [{ taskId: 'doc-summary', text: '긴 회의 글을 한 쪽으로 줄여 나눕니다.' }],
    cautions: ['회사 회의 내용을 올리기 전에 사내 규정을 확인하세요.'],
    howto: {
      minutes: 5,
      device: 'pc',
      steps: [
        { text: 'claude.ai에 들어가 왼쪽 아래 이름을 누릅니다.', find: 'Settings', copy: '' },
        { text: '아래 주소를 붙여 넣습니다.', find: 'Add marketplace', copy: 'Oldie/yesterday-only' },
        { text: '검은 창에 아래 명령을 붙여 넣습니다.', find: '', copy: 'npx yesterday-only install <b>"x"</b>' },
      ],
      done: '목록에 이름이 보이면 됩니다.',
      troubles: ['회사 계정은 관리자가 막았을 수 있습니다.', '설정에서 기능이 꺼져 있으면 켭니다.', '메뉴 이름이 다르면 그사이 바뀐 것입니다.'],
      remove: '목록에서 항목을 열고 Remove를 누릅니다.',
    },
    translation: { mode: 'full', markdown: EVIL_MD, sourceSha256: 'x', truncated: false, translatedAt: '2026-12-26T22:00:00+09:00' },
    operatorNote: '직접 써 보니 한국어 회의도 잘 정리했습니다.\n다만 사람 이름은 자주 틀렸습니다.',
    ai: { model: 'fixture', generatedAt: '2026-12-26T21:00:00+09:00', provider: 'file' },
    review: {
      status: 'approved',
      approvedAt: '2026-12-26T23:10:00+09:00',
      checked: { what: true, who: true, caution: true },
      easeConfirmed: false,
      copyButtonAllowed: true,
      videoUrl: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
    },
    ...over,
  };
}

/** 가짜 자료를 임시 폴더에 복사하고, 파일을 더하거나(write) 고치거나(patch) 지웁니다(remove). */
function makeRoot({ write = {}, patch = {}, remove = [] } = {}) {
  const root = copyFixture();
  tmps.push(root);
  for (const [rel, obj] of Object.entries(write)) {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(obj, null, 2));
  }
  for (const [rel, fn] of Object.entries(patch)) {
    const file = path.join(root, rel);
    const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
    fn(obj);
    fs.writeFileSync(file, JSON.stringify(obj, null, 2));
  }
  for (const rel of remove) fs.rmSync(path.join(root, rel), { force: true });
  return root;
}

const REPO = `data/repos/${SLUG}.json`;
const TOOL = `content/tools/${SLUG}.json`;
const LICENSE = `data/licenses/${SLUG}.json`;

/** 이용 조건 원문(계약 2.7). 바깥 글이므로 태그 모양을 일부러 섞습니다. */
function licenseDoc(over = {}) {
  return {
    slug: SLUG,
    spdx: 'MIT',
    url: 'https://github.com/Oldie/yesterday-only/blob/main/LICENSE',
    copyright: ['Copyright (c) 2026 Oldie <b>Person</b>'],
    text: 'MIT License\n\nCopyright (c) 2026 Oldie\n\nPermission is hereby granted <script>alert("xss-license")</script> 전문 끝',
    notice: '',
    fetchedAt: '2026-12-26T05:42:10+09:00',
    ...over,
  };
}

/** 승인된 글 한 편(따라 하기·번역·이용 조건 원문·영상·운영자 한마디까지 다 있는 것)을 더한 자료. license 가 null 이면 이용 조건 원문을 두지 않습니다. */
function fullRoot({ content = {}, review = {}, patchRepo = null, license = {}, extra = {} } = {}) {
  const c = fullContent(content);
  c.review = { ...c.review, ...review };
  return makeRoot({ write: { [TOOL]: c, ...(license ? { [LICENSE]: licenseDoc(license) } : {}), ...(extra.write || {}) }, patch: { ...(patchRepo ? { [REPO]: patchRepo } : {}), ...(extra.patch || {}) }, remove: extra.remove || [] });
}

// 의견 구역의 시험은 build/voices.test.mjs 에 있습니다. 여기서는 꺼 둔 모양을 봅니다(실제 설정에서 켜도 이 시험이 흔들리지 않게).
const VOICES_OFF = { enabled: false, turnstileSiteKey: '' };

function render(root, { site = {}, drafts = false, base = '' } = {}) {
  const ctx = loadSiteData({ root, config: testConfig({ voices: VOICES_OFF, ...site }), drafts, now: NOW, base });
  const out = new Map();
  for (const p of pages(ctx)) out.set(p.path.split('/')[2], p);
  const readmes = new Map(readmePages(ctx).map((p) => [p.path.split('/')[2], p]));
  return { ctx, out, readmes, html: (slug) => out.get(slug).html, readme: (slug) => readmes.get(slug)?.html ?? '' };
}

const mainOf = (text) => text.match(/<main[\s\S]*<\/main>/)[0];
const headOf = (text) => text.match(/<div class="page-head tool-head">[\s\S]*?(?=<section)/)[0];
const usesOf = (text) => text.match(/<section class="section" aria-labelledby="uses-title">[\s\S]*?<\/section>/)?.[0] || '';
const sectionOf = (text, id) => text.match(new RegExp(`<section class="section" id="${id}"[\\s\\S]*?</section>`))?.[0] || '';
const proseOf = (text) => text.match(/<div class="prose">([\s\S]*?)<\/div><\/div>/)?.[1] || '';
const hasNoindex = (text) => /<meta name="robots" content="noindex/.test(text);

/** 어느 화면에서나 지켜야 하는 것: 스크립트·꾸밈은 우리 파일만, 바깥 그림·틀 없음 */
function assertSafe(text, name = '화면') {
  for (const m of text.matchAll(/<script\b([^>]*)>/g)) assert.match(m[1], /\ssrc="\/assets\/[^"]+"/, `${name}: 스크립트는 /assets/ 의 우리 파일만 씁니다`);
  for (const m of text.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)) assert.match(m[0], /href="\/assets\//, `${name}: 꾸밈 파일은 /assets/ 의 우리 파일만 씁니다`);
  assert.ok(!/\s(?:src|srcset)="(?:https?:)?\/\//.test(text), `${name}: 바깥 그림·스크립트를 부르면 안 됩니다`);
  // 폼은 위쪽 띠의 검색창(우리 /search/ 화면으로 감) 하나만 됩니다.
  assert.ok(!/<(?:img|iframe|object|embed|form|style)\b/i.test(text.replace('<form class="site-search" action="/search/" method="get" role="search">', '')), `${name}: 그림·틀·폼·style 태그가 있으면 안 됩니다`);
  for (const el of parse(text).querySelectorAll('*')) {
    for (const [key, value] of Object.entries(el.attributes)) {
      assert.ok(!/^on/i.test(key), `${name}: 이벤트 속성(${key})이 있으면 안 됩니다`);
      if (['href', 'src', 'action', 'formaction', 'data'].includes(key.toLowerCase())) assert.ok(!/^\s*(?:javascript|vbscript|data):/i.test(value), `${name}: ${key} 에 실행되는 주소가 있으면 안 됩니다`);
      assert.notEqual(key.toLowerCase(), 'style', `${name}: style 속성을 쓰지 않습니다`);
    }
  }
  assert.ok(!/javascript:/i.test(text), `${name}: javascript: 주소가 있으면 안 됩니다`);
  assert.ok(!text.includes('ad-slot') && !text.includes('adsbygoogle'), `${name}: 광고 자리가 있으면 안 됩니다`);
}

/** 뼈대 확인: 큰 제목 하나, id 겹침 없음, 이름표·이 화면 안 링크가 가리키는 곳이 있음, 태그 여닫는 수 */
function assertStructure(text, name = '화면') {
  const doc = parse(text);
  assert.equal(doc.querySelectorAll('h1').length, 1, `${name}: 큰 제목(h1)은 하나`);
  const ids = doc.querySelectorAll('[id]').map((el) => el.getAttribute('id'));
  assert.equal(new Set(ids).size, ids.length, `${name}: 같은 id 가 두 번 나오면 안 됩니다`);
  for (const el of doc.querySelectorAll('[aria-labelledby]')) assert.ok(ids.includes(el.getAttribute('aria-labelledby')), `${name}: 이름표 ${el.getAttribute('aria-labelledby')} 가 없습니다`);
  for (const a of doc.querySelectorAll('a')) {
    const href = a.getAttribute('href');
    assert.ok(href, `${name}: 링크에는 주소가 있어야 합니다`);
    if (href.startsWith('#')) assert.ok(ids.includes(href.slice(1)), `${name}: ${href} 가 가리키는 곳이 없습니다`);
    else if (href.startsWith('/')) assert.match(href, /^\/(?!\/)/);
    else {
      assert.match(href, /^https:\/\//, `${name}: 바깥 링크는 https 주소여야 합니다: ${href}`);
      assert.ok((a.getAttribute('rel') || '').includes('noopener'), `${name}: 바깥 링크에는 rel="noopener" 가 있어야 합니다`);
    }
  }
  for (const b of doc.querySelectorAll('button').filter((el) => !el.closest('.site-search'))) assert.equal(b.getAttribute('type'), 'button');
  for (const tag of ['section', 'div', 'dl', 'dt', 'dd', 'ul', 'ol', 'li', 'p', 'a', 'span', 'details', 'summary', 'h2', 'h3', 'button', 'code', 'table', 'pre']) {
    const open = (text.match(new RegExp(`<${tag}[\\s>]`, 'g')) || []).length;
    const close = (text.match(new RegExp(`</${tag}>`, 'g')) || []).length;
    assert.equal(open, close, `${name}: <${tag}> 여닫는 수가 다릅니다`);
  }
}

// ---------- 화면 순서와 뼈대 ----------

test('추적 중인 모든 저장소마다 한 장씩 만들고, 주소는 /tool/<slug>/ 입니다', () => {
  const { ctx, out } = render(makeRoot());
  assert.deepEqual([...out.keys()].sort(), [...ctx.tools.keys()].sort());
  assert.equal(out.size, 6);
  for (const [slug, p] of out) {
    assert.equal(p.path, `/tool/${slug}/`);
    assert.match(p.html, new RegExp(`<link rel="canonical" href="http://localhost:4321/tool/${slug}/">`));
    assert.match(p.html, /<link rel="stylesheet" href="\/assets\/tool\.css">/);
    assertSafe(p.html, slug);
    assertStructure(p.html, slug);
  }
});

test('승인된 글이 있는 화면: 설계서 3.6의 순서대로 들어 있습니다', () => {
  const { html } = render(fullRoot());
  const text = html(SLUG);
  const order = [
    '<header class="site-header">',
    '<p class="top-band"><a href="/"><span>오늘 뜬 공개 도구를 쉬운 말로 풀어 드리는 곳입니다</span><b>오늘 목록 보기</b></a></p>',
    '<main id="main"',
    'class="badge-ease badge-ease--prep"',
    '쉬운 정도일 뿐, 안전 표시가 아닙니다. <a href="/guide/ease-levels/">딱지 뜻 보기</a>',
    '<h1 class="page-title">회의록 정리 도우미</h1>',
    '<span class="orig-text">Oldie/yesterday-only</span><span class="tag-mini">비공식 안내</span>',
    '<p class="tool-head__what">녹음한 회의 글을 올리면 회의록으로 정리해 줍니다.</p>',
    '<p class="tool-head__where">PC에서 합니다 · 준비물이 다 있을 때 약 5분</p>',
    '<a class="btn btn-primary" href="#howto">따라 하기로 내려가기</a>',
    '>GitHub 원문 보기(대부분 영어)</a>',
    '만든 사람이나 GitHub가 쓴 글이 아니라',
    '한눈에 보기',
    '<dt>무엇인가요</dt><dd>녹음 글에서 결정한 일과 할 일을 나눠 적어 주는 스킬입니다.</dd>',
    '<dt>누구에게 맞나요</dt><dd>회의가 잦은 팀의 총무 담당자에게 맞습니다.</dd>',
    '<dt>준비물</dt><dd>PC와 설치 프로그램이 필요합니다.',
    'PC에 프로그램 설치',
    '이걸로 이런 일을 합니다',
    '사무·문서, 기획, 인사·총무 — 회의록 정리',
    '<b>지금 하는 방식:</b> 녹음을 다시 들으며 손으로 받아 적습니다',
    '<b>이 도구를 쓸 때:</b> 녹음 글을 올리면 결정한 일과 할 일을 나눠 받습니다',
    '긴 회의 글을 한 쪽으로 줄여 나눕니다.',
    '알아 둘 점',
    '운영자 한마디',
    '직접 써 보니 한국어 회의도 잘 정리했습니다.',
    '<section class="section" id="checks"',
    '쓰기 전에 확인',
    '라이선스(이용 조건)',
    '원본인지 복사본인지',
    '만든 지 · 마지막 수정',
    '실행되는 파일',
    '마지막 확인',
    '따라 하기',
    'PC에서 하세요 · 준비물이 다 있을 때 약 5분',
    'PC로 링크 보내기',
    '화면이 한국어로 나오면 같은 뜻의 한국어 글자를 찾으세요.',
    '<b>1.</b> claude.ai에 들어가 왼쪽 아래 이름을 누릅니다.',
    '화면에서 찾을 글자 <b>Settings</b>',
    '<b>3.</b> 검은 창에 아래 명령을 붙여 넣습니다.',
    '<b>여기까지 되면 설치 끝입니다.</b> 목록에 이름이 보이면 됩니다.',
    '안 될 때 3가지',
    '지우는 법',
    '영상으로 보기',
    '영상 보기',
    '설명서 한국어로 읽기',
    '만든 사람의 설명서를 AI가 한국어로 옮긴 글이 따로 있습니다.',
    `<a class="btn btn-primary btn-block" href="/tool/${SLUG}/readme/">설명서 번역 보기</a>`,
    '같은 일에 쓰는 다른 도구',
    '엑셀 표 정리 도우미',
    '<a class="btn btn-line" href="/contact/">틀린 곳 알려주기</a>',
    '<a class="btn btn-line" href="/contact/#takedown">삭제 요청</a>',
    '</main>',
    '<footer class="site-footer">',
  ];
  let at = -1;
  for (const mark of order) {
    const next = text.indexOf(mark, at + 1);
    assert.ok(next > at, `"${mark}" 가 순서대로 나와야 합니다`);
    at = next;
  }
  assert.match(text, /<title>회의록 정리 도우미 \(Oldie\/yesterday-only\) · /);
  assert.match(text, /<meta name="description" content="녹음한 회의 글을 올리면 회의록으로 정리해 줍니다\.">/);
  // 하단 탭은 어느 것도 켜지지 않습니다.
  assert.ok(!/<nav class="tabbar"[\s\S]*aria-current/.test(text));
  // 딱지가 나오는 구역마다 "쉬운 정도일 뿐…" 이 한 번씩 있습니다(맨 위, 다른 도구 목록).
  assert.equal((text.match(/쉬운 정도일 뿐, 안전 표시가 아닙니다/g) || []).length, 2);
  // 걸림돌은 카드에만 적습니다. 이 화면에는 준비물과 알아 둘 점이 따로 있습니다.
  assert.ok(!mainOf(text).includes('걸림돌') && !text.includes('PC에 프로그램을 설치해야 합니다'));
  assertSafe(text);
  assertStructure(text);
});

test('한눈에 보기·예시·운영자 한마디는 있는 것만 나옵니다', () => {
  const root = fullRoot({ content: { operatorNote: '   ', useCases: [], cautions: [], overview: { what: '', who: '', prep: '' }, howto: null, translation: null } });
  const text = render(root).html(SLUG);
  assert.ok(!text.includes('운영자 한마디'));
  assert.ok(!text.includes('알아 둘 점'));
  assert.ok(!text.includes('누구에게 맞나요'));
  assert.ok(!text.includes('<dt>무엇인가요</dt>'), '한눈에 보기의 첫 줄이 비면 만들지 않습니다. 한 줄 설명은 이름 아래에 이미 있습니다');
  assert.match(headOf(text), /<p class="tool-head__what">녹음한 회의 글을 올리면 회의록으로 정리해 줍니다\.<\/p>/);
  assert.match(text, /<dt>준비물<\/dt><dd><div class="tool-prep__tags">/, '준비물 글이 없으면 딱지만');
  // 따라 하기가 없으면 말없이 빼지 않고 그렇게 적습니다.
  assert.match(sectionOf(text, 'howto'), /<p class="empty">따라 하기는 아직 없습니다\. 쓰는 방법은 원문 설명서에 있습니다\.<\/p>/);
  assert.ok(!headOf(text).includes('href="#howto"') && !headOf(text).includes('tool-head__where'));
  assertStructure(text);
  // 한눈에 보기의 첫 줄이 이름 아래의 한 줄 설명과 같으면 되풀이하지 않습니다.
  const same = render(fullRoot({ content: { overview: { ...fullContent().overview, what: fullContent().what } } })).html(SLUG);
  assert.equal(mainOf(same).split(`>${fullContent().what}<`).length - 1, 1);
});

test('이걸로 이런 일을 합니다: 예시가 없으면 "알아 둘 점"이 구역 제목이 되고, 같은 일감의 제목은 되풀이하지 않습니다', () => {
  const none = { example: null, useCases: [] };
  const only = usesOf(render(fullRoot({ content: { ...none, operatorNote: '' } })).html(SLUG));
  assert.match(only, /<h2 class="section-title" id="uses-title">알아 둘 점<\/h2>/);
  assert.ok(!only.includes('이런 일을 합니다') && !only.includes('<h3>'), '안쪽 작은 제목은 뺍니다');
  assert.match(only, /<li>회사 회의 내용을 올리기 전에 사내 규정을 확인하세요\.<\/li>/);
  const withNote = usesOf(render(fullRoot({ content: none })).html(SLUG));
  assert.match(withNote, /id="uses-title">알아 둘 점<\/h2>[\s\S]*<h3>운영자 한마디<\/h3>/);
  const noteOnly = usesOf(render(fullRoot({ content: { ...none, cautions: [] } })).html(SLUG));
  assert.match(noteOnly, /id="uses-title">운영자 한마디<\/h2>/);
  assert.ok(!noteOnly.includes('<h3>'));

  const useCases = [{ taskId: 'meeting-notes', text: '주간 회의를 정리합니다.' }, { taskId: 'doc-summary', text: '긴 글을 줄입니다.' }, { taskId: 'doc-summary', text: '보고서를 줄입니다.' }];
  const box = usesOf(render(fullRoot({ content: { useCases } })).html(SLUG));
  assert.deepEqual([...box.matchAll(/<p class="example__job">([^<]+)<\/p>/g)].map((m) => m[1]), [
    '사무·문서, 기획, 인사·총무 — 회의록 정리',
    '예를 들면',
    '사무·문서, 취업 준비·공부, 기획 — 긴 문서 요약',
    '예를 들면',
  ]);
});

test('맨 위: 무엇을 하는 도구인지와 이 화면 안의 첫 단추가 바깥 링크보다 먼저 나옵니다', () => {
  const head = headOf(render(fullRoot()).html(SLUG));
  const at = (mark) => {
    const i = head.indexOf(mark);
    assert.ok(i >= 0, mark);
    return i;
  };
  assert.ok(at('</h1>') < at('tool-head__what') && at('tool-head__what') < at('href="#howto"') && at('href="#howto"') < at('GitHub 원문 보기(대부분 영어)'));
  assert.ok(at('GitHub 원문 보기') < at('만든 사람이나 GitHub가 쓴 글이 아니라') && at('GitHub 원문 보기') < at('이런 일에:'));
  // 설명이 영어가 아닌 저장소에는 "영어"라고 적지 않습니다.
  const zh = headOf(render(fullRoot({ patchRepo: (r) => void (r.description = '视频博物馆') })).html(SLUG));
  assert.match(zh, />GitHub 원문 보기<\/a>/);
  // 감춘 따라 하기로는 데려가지 않습니다.
  const hidden = headOf(render(fullRoot({ patchRepo: (r) => void (r.status = { ...r.status, installGuideHidden: true }) })).html(SLUG));
  assert.ok(!hidden.includes('#howto') && !hidden.includes('PC에서 합니다'));
  const any = headOf(render(fullRoot({ content: { howto: { ...fullContent().howto, device: 'any', minutes: 0 } } })).html(SLUG));
  assert.match(any, /<p class="tool-head__where">PC나 휴대폰에서 합니다<\/p>/, '시간 값이 이상하면 적지 않습니다');
});

test('한눈에 보기의 준비물 딱지: 맨 앞에 어디에서 하는지가 있고, 풀이가 있는 딱지는 눌러 볼 수 있습니다', () => {
  const text = render(fullRoot({ patchRepo: (r) => void (r.prerequisites = ['claude-paid', 'api-key', 'terminal', 'install-program']) })).html(SLUG);
  const tags = parse(text).querySelector('.tool-prep__tags');
  assert.equal(tags.querySelector('.tag').text, 'PC 필요');
  assert.deepEqual(tags.querySelectorAll('a').map((a) => a.getAttribute('href')), ['/guide/claude-skill/', '/guide/api-key/', '/guide/terminal/']);
  assert.match(fs.readFileSync(path.join(ASSETS, 'base.css'), 'utf8'), /\.tag--link \{ min-height: var\(--tap\);/, '누르는 딱지는 높이 44px 이상');
});

test('따라 하기가 없을 때: 만든 사람이 알린 웹 화면이 있으면 주의할 점과 함께 단추를 둡니다', () => {
  const DEMO = 'https://demo.example/try/';
  const demo = (over = {}, content = {}) => ({ content: { howto: null, ...content }, patchRepo: (r) => { r.signals.webDemoUrl = DEMO; Object.assign(r, typeof over === 'function' ? over(r) : over); } });
  const text = render(fullRoot(demo())).html(SLUG);
  const box = sectionOf(text, 'howto');
  assert.match(box, /따라 하기는 아직 없습니다\. 만든 사람이 알린 웹 화면이 있어, 설치 없이 열어 볼 수 있습니다\. 운영자가 써 본 것은 아닙니다\./);
  assert.match(box, /회사 문서나 개인 정보는 올리지 마세요\./);
  assert.match(box, /<a class="btn btn-primary btn-block" href="https:\/\/demo\.example\/try\/" target="_blank" rel="noopener noreferrer">웹 화면 열기\(영어일 수 있음\)<\/a>/);
  assert.match(headOf(text), /<a class="btn btn-primary" href="#howto">웹 화면 안내로 내려가기<\/a>/);
  assertSafe(text);
  assertStructure(text);

  const cases = [
    ['https 가 아닌 주소', demo((r) => ({ signals: { ...r.signals, webDemoUrl: 'http://demo.example/try/' } }))],
    ['실행되는 주소', demo((r) => ({ signals: { ...r.signals, webDemoUrl: 'javascript:alert(1)' } }))],
    ['달라진 점이 있어 감춘 저장소', demo((r) => ({ status: { ...r.status, installGuideHidden: true } }))],
    ['이용 조건이 없는 저장소', demo({ license: { spdx: null, name: '', translateAllowed: false, reason: '', plain: '' } })],
    ['사라진 저장소', demo((r) => ({ status: { ...r.status, exists: false } }))],
    ['개발자용', demo({ ease: { level: 'dev', ruleIds: ['E4-1'], candidateReady: false } })],
  ];
  for (const [name, opt] of cases) {
    const out = render(fullRoot(opt)).html(SLUG);
    assert.ok(!out.includes('demo.example') && !out.includes('javascript:'), `${name}: 웹 화면으로 보내지 않습니다`);
    assert.ok(!headOf(out).includes('#howto'), name);
    assertStructure(out, name);
  }
  assert.equal(sectionOf(render(fullRoot(cases[4][1])).html(SLUG), 'howto'), '', '사라진 저장소와 개발자용은 맨 위 안내가 대신합니다');
  assert.equal(sectionOf(render(fullRoot(cases[5][1])).html(SLUG), 'howto'), '');
  // 따라 하기가 있으면 웹 화면 단추를 따로 두지 않습니다.
  assert.ok(!render(fullRoot(demo({}, { howto: fullContent().howto }))).html(SLUG).includes('demo.example'));
});

test('글의 칸이 비었거나 모양이 달라도 화면을 만들다 멈추지 않습니다', () => {
  const OK = { status: 'approved', approvedAt: '2026-12-26T23:10:00+09:00', checked: { what: true, who: true, caution: true } };
  const odd = [
    { slug: SLUG, fullName: 'Oldie/yesterday-only', review: { ...OK } },
    { slug: SLUG, fullName: 'Oldie/yesterday-only', koName: 7, what: null, example: 'x', tasks: 'x', overview: 'x', useCases: 'x', cautions: 'x', howto: 'x', translation: 'x', operatorNote: 3, review: { ...OK, videoUrl: 5, copyButtonAllowed: 'x' } },
    { ...fullContent(), howto: { steps: [null, 3, { text: '' }, { text: '한 단계', find: 5, copy: 7 }], minutes: 'x', device: 9, troubles: 'x', remove: null, done: 1 }, useCases: [null, { text: 5 }], cautions: [null, 3, ' '], translation: { mode: 'full', markdown: 5 }, example: { before: 'a' } },
  ];
  for (const content of odd) {
    for (const patchRepo of [null, (r) => void ((r.license = 'x'), (r.signals = 'x'), (r.status = 'x'), (r.checks = 'x'), (r.createdAt = 5), (r.prerequisites = 'x'))]) {
      const root = makeRoot({ write: { [TOOL]: content }, patch: patchRepo ? { [REPO]: patchRepo } : {} });
      const { out } = render(root, { site: { launched: true } });
      const p = out.get(SLUG);
      assert.equal(p.indexable, true);
      assert.match(p.html, /<section class="section" id="checks"/);
      assert.ok(!p.html.includes('undefined') && !p.html.includes('[object') && !p.html.includes('NaN'), '값이 없는 칸이 글자로 새면 안 됩니다');
      assertSafe(p.html);
      assertStructure(p.html);
    }
  }
});

// ---------- 설명서 번역문 화면(/tool/<slug>/readme/) ----------

test('번역문 화면: <script>, javascript: 링크, onerror 속성, iframe 을 넣어도 걸러집니다', () => {
  const text = render(fullRoot()).readme(SLUG);
  const box = sectionOf(text, 'readme-text');
  assert.ok(box, '번역문 구역이 있어야 합니다');
  const prose = proseOf(text);
  assert.ok(prose.length > 100, '번역문 본문이 있어야 합니다');
  for (const bad of ['<script', 'xss-readme', 'xss-svg', 'javascript:', 'xss-link', 'onerror', 'xss-img', 'onclick', 'xss-click', 'onmouseover', 'style=', 'position:fixed', '<iframe', '<style', 'display: none', '<img', '<svg', 'evil.example', 'shot.png', 'target=']) {
    assert.ok(!prose.includes(bad), `번역문에 "${bad}" 가 남아 있습니다`);
  }
  // 남는 것: 제목(두 단계 내림), 문단, 목록, 표, 코드, 강조, 인용, http(s) 링크
  assert.match(box, /<h3>회의록 도우미 <\/h3>/);
  assert.match(box, /<h4>쓰는 법<\/h4>/);
  assert.match(box, /<a href="https:\/\/example\.com\/docs\?a=1&amp;b=2" rel="nofollow noopener">설치 문서<\/a>/);
  assert.match(box, /<a href="https:\/\/ok\.example\/" rel="nofollow noopener">날것 링크<\/a>/);
  assert.match(box, /나쁜 링크 상대 링크 두 빗금 링크/, '막은 링크는 글자만 남깁니다');
  assert.match(box, /\[그림: 화면 그림\]/);
  assert.match(box, /\[그림: 날것 그림\]/);
  assert.match(box, /<table>[\s\S]*<th align="center">값<\/th>[\s\S]*<\/table>/);
  assert.match(box, /<pre><code>npm install yesterday-only\n<\/code><\/pre>/);
  assert.match(box, /<blockquote>\s*<p>인용한 글<\/p>\s*<\/blockquote>/);
  assert.match(box, /<ol>\s*<li>첫째<\/li>\s*<li><strong>둘째<\/strong><\/li>\s*<\/ol>/);
  assert.match(box, /겉 글자/);
  // 화면 전체로 봐도 큰 제목은 하나뿐이고, 스크립트는 우리 파일뿐입니다.
  assertSafe(text);
  assertStructure(text);
});

test('번역문 화면: 언제나 noindex 이고, 표시 문장·저작권 줄·이용 조건 전문·원문 링크가 있습니다', () => {
  const { readmes, readme } = render(fullRoot({ license: { notice: 'NOTICE 첫 줄 <i>x</i>' } }), { site: { launched: true }, base: 'https://example.test' });
  const p = readmes.get(SLUG);
  assert.equal(p.path, `/tool/${SLUG}/readme/`);
  assert.equal(p.indexable, false, '승인된 글이고 출시 뒤여도 검색에 열지 않습니다');
  const text = readme(SLUG);
  assert.ok(hasNoindex(text));
  // 계약 2.7의 문장 그대로
  assert.equal(
    README_NOTICE,
    '만든 사람의 설명서를 AI가 한국어로 옮겨 바꾼 글입니다. 운영자가 한 문장씩 맞춰 보지는 않았습니다. 원문과 다르면 원문이 맞습니다. 이 번역문에도 원문과 같은 이용 조건이 적용됩니다. 만든 사람이 이 번역을 인정하거나 후원한 것이 아닙니다.',
  );
  const about = sectionOf(text, 'readme-about');
  assert.ok(about.includes(`<p>${README_NOTICE}</p>`));
  assert.match(about, /이 사이트의 판단이 아닙니다/);
  assert.match(about, /<p class="note readme-meta">만든 사람 Oldie · 이용 조건 MIT · 옮긴 날 2026\.12\.26<\/p>/);
  // 저작권 줄은 접지 않은 곳에도 보입니다.
  assert.ok(about.indexOf('Copyright (c) 2026 Oldie &lt;b&gt;Person&lt;/b&gt;') < about.indexOf('<details class="license-doc">'));
  const license = about.match(/<details class="license-doc">[\s\S]*?<\/details>/)[0];
  assert.match(license, /<summary class="btn btn-line btn-block">원문의 저작권과 이용 조건<\/summary>/);
  assert.match(license, /<li class="orig-text">Copyright \(c\) 2026 Oldie &lt;b&gt;Person&lt;\/b&gt;<\/li>/);
  assert.match(license, /<h3>이용 조건 전문 \(MIT\)<\/h3>\s*<pre class="license-doc__text">MIT License\n\nCopyright \(c\) 2026 Oldie\n\nPermission is hereby granted &lt;script&gt;alert\(&quot;xss-license&quot;\)&lt;\/script&gt; 전문 끝<\/pre>/);
  assert.match(license, /알림 글\(NOTICE\) 전문<\/h3>\s*<pre class="license-doc__text">NOTICE 첫 줄 &lt;i&gt;x&lt;\/i&gt;<\/pre>/);
  assert.match(license, /<a href="https:\/\/github\.com\/Oldie\/yesterday-only\/blob\/main\/LICENSE" target="_blank" rel="noopener noreferrer">/);
  assert.match(about, /href="https:\/\/github\.com\/Oldie\/yesterday-only#readme"[^>]*>원문 설명서 보기<\/a>/);
  assert.match(text, /<a class="btn btn-primary" href="\/tool\/oldie--yesterday-only\/">도구 화면으로 돌아가기<\/a>/);
  for (const gone of ['운영자가 확인함', '검수 전', '읽고 고침', '후원사 소개는', '앞부분만', '옮기지 못했습니다', 'data-share', 'data-copy']) assert.ok(!text.includes(gone), gone);
  assertSafe(text);
  assertStructure(text);

  // NOTICE 가 없으면 그 자리를 만들지 않고, 원문 주소가 GitHub 주소가 아니면 저장소 주소를 씁니다.
  const plain = render(fullRoot({ license: { url: 'https://evil.example/LICENSE' } })).readme(SLUG);
  assert.ok(!plain.includes('알림 글(NOTICE)') && !plain.includes('evil.example'));
  assert.match(plain, /이용 조건 원문 주소: <a href="https:\/\/github\.com\/Oldie\/yesterday-only"/);
});

test('번역문 화면: 옮기지 않은 것(후원사 소개, 길어서 못 옮긴 구역)을 밝힙니다', () => {
  const tr = (over) => ({ content: { translation: { mode: 'full', markdown: '# 제목\n\n본문', truncated: true, translatedAt: 'x', ...over } } });
  const cut = sectionOf(render(fullRoot(tr({}))).readme(SLUG), 'readme-about');
  assert.match(cut, /설명서가 길어 앞부분만 옮겼습니다/);
  assert.ok(!cut.includes('옮긴 날'), '옮긴 날을 못 읽으면 적지 않습니다');
  assert.ok(!cut.includes('후원사 소개는'));

  const many = ['Benchmarks <img src=x onerror=alert(1)>', '  ', 7, '가'.repeat(300), ...Array.from({ length: 30 }, (_, i) => `Section ${i}`)];
  const text = render(fullRoot(tr({ sponsorsRemoved: true, omittedSections: many }))).readme(SLUG);
  const listed = sectionOf(text, 'readme-about');
  assert.match(listed, /<p>후원사 소개는 옮기지 않았습니다\. 원문에서 보실 수 있습니다\.<\/p>/);
  assert.match(listed, /설명서가 길어 아래 구역은 옮기지 못했습니다/);
  assert.match(listed, /<li class="orig-text">Benchmarks &lt;img src=x onerror=alert\(1\)&gt;<\/li>/, '구역 제목은 글자로만');
  assert.equal((listed.match(/<div class="readme-omitted">[\s\S]*?<\/div>/)[0].match(/<li/g) || []).length, 20);
  assert.ok(listed.includes(`${'가'.repeat(120)}…`) && !listed.includes('가'.repeat(121)));
  assert.ok(!listed.includes('앞부분만'));
  assertSafe(text);
  assertStructure(text);
  // 모양이 다른 값은 없는 것으로 봅니다.
  const odd = sectionOf(render(fullRoot(tr({ truncated: false, sponsorsRemoved: 'yes', omittedSections: 'x' }))).readme(SLUG), 'readme-about');
  for (const gone of ['후원사 소개는', '옮기지 못했습니다', '앞부분만']) assert.ok(!odd.includes(gone), gone);
});

test('번역문 화면: 이용 조건 원문을 갖추지 못하면 만들지 않고, 상세 화면에는 원문 링크만 둡니다', () => {
  const cases = [
    ['파일이 없음', { license: null }, /이용 조건 원문/],
    ['전문이 빔', { license: { text: '  \n' } }, /이용 조건 원문/],
    ['저작권 줄이 빔(MIT)', { license: { copyright: [' '] } }, /저작권 줄/],
    ['저작권 줄이 빔(BSD)', { license: { spdx: 'BSD-3-Clause', copyright: [] }, patchRepo: (r) => void (r.license.spdx = 'BSD-3-Clause') }, /저작권 줄/],
    ['이용 조건 이름이 다름', { license: { spdx: 'Apache-2.0' } }, /이용 조건과 다릅니다/],
    ['다른 저장소의 파일', { license: { slug: 'other--repo' } }, /이용 조건 원문/],
    ['번역문을 화면용으로 바꾸지 못함', { content: { translation: { mode: 'full', markdown: '<script>alert(1)</script>', truncated: false, translatedAt: 'x' } } }, /화면용으로 바꾸지 못했습니다/],
  ];
  for (const [name, opt, why] of cases) {
    const { ctx, readmes, html } = render(fullRoot(opt));
    assert.equal(readmes.size, 0, name);
    const box = sectionOf(html(SLUG), 'readme-ko');
    assert.match(box, /지금은 설명서 번역이 없습니다/, name);
    assert.match(box, /href="https:\/\/github\.com\/Oldie\/yesterday-only#readme"[^>]*>원문 설명서 보기<\/a>/, name);
    assert.ok(!html(SLUG).includes('/readme/'), `${name}: 없는 화면으로 가는 링크가 있으면 안 됩니다`);
    const warned = ctx.warnings.filter((w) => w.startsWith(SLUG) && w.includes('번역문'));
    assert.equal(warned.length, 1, name);
    assert.match(warned[0], why, name);
  }
  // 저작권 줄을 따로 적지 않는 이용 조건(Apache-2.0 등)은 전문만 있으면 싣습니다.
  const apache = render(fullRoot({ license: { spdx: 'Apache-2.0', copyright: [] }, patchRepo: (r) => void (r.license.spdx = 'Apache-2.0') }));
  assert.match(apache.readme(SLUG), /이용 조건 Apache-2\.0/);
  assert.ok(!apache.readme(SLUG).includes('저작권 표시</h3>'));
  assertStructure(apache.readme(SLUG));
});

test('상세 화면: 번역문을 싣지 않고 짧은 설명과 단추만 둡니다', () => {
  const { ctx, html } = render(fullRoot());
  const text = html(SLUG);
  const box = sectionOf(text, 'readme-ko');
  assert.match(box, /<p>만든 사람의 설명서를 AI가 한국어로 옮긴 글이 따로 있습니다\. 운영자가 한 문장씩 맞춰 보지는 않았습니다\.<\/p>\s*<a class="btn btn-primary btn-block" href="\/tool\/oldie--yesterday-only\/readme\/">설명서 번역 보기<\/a>/);
  assert.ok(!text.includes('class="prose"') && !text.includes('인용한 글') && !text.includes('Permission is hereby'), '번역문과 이용 조건 전문은 상세 화면에 없습니다');
  assert.ok(!text.includes('운영자가 확인함'));
  assert.ok(!ctx.warnings.some((w) => w.includes('번역문')));
});

test('stripTracking: 추적·추천인 꼬리표만 떼고 나머지는 그대로 둡니다', () => {
  for (const [from, to] of [
    ['https://a.example/x?utm_source=gh&utm_medium=readme', 'https://a.example/x'],
    ['https://a.example/x?id=3&utm_source=gh&b=%20y#top', 'https://a.example/x?id=3&b=%20y#top'],
    ['https://a.example/?ref=owner', 'https://a.example/'],
    ['https://a.example/?REF=owner&ytag=1&aff=2&gclid=3', 'https://a.example/'],
    ['https://a.example/?reference=1&refresh=2&affinity=3', 'https://a.example/?reference=1&refresh=2&affinity=3'],
    ['https://github.com/a/b/contents?ref=main&utm_source=x', 'https://github.com/a/b/contents?ref=main'],
    ['https://github.com.evil.example/?ref=x', 'https://github.com.evil.example/'],
    ['https://a.example/x#a?utm_source=1', 'https://a.example/x#a?utm_source=1'],
    ['https://a.example/x', 'https://a.example/x'],
  ]) assert.equal(stripTracking(from), to);
  assert.equal(renderReadme('[가입](https://a.example/join?utm_source=x&plan=1&ref=me)'), '<p><a href="https://a.example/join?plan=1" rel="nofollow noopener">가입</a></p>');
});

test('renderReadme: 허용한 태그와 속성만 남깁니다', () => {
  const allowed = /^<\/?(?:h[3-6]|p|br|hr|ul|ol|li|blockquote|pre|code|em|strong|del|a|table|thead|tbody|tr|th|td)\b/;
  const cases = [
    EVIL_MD,
    '<scr<script>ipt>alert(1)</scr</script>ipt>',
    '<a href="&#106;avascript:alert(1)">a</a> <a href="JaVaScRiPt:alert(1)">b</a> <a href="vbscript:x">c</a> <a href="data:text/html,<script>alert(1)</script>">d</a>',
    '[a](data:text/html;base64,PHNjcmlwdD4=) [b](mailto:a@b.c) [c](ftp://x.example/f) [d](/tool/x/) [e](#top)',
    '<img src=x onerror=alert(1)><image src=x onerror=alert(1)><video src=x onerror=alert(1)></video><audio onloadstart=alert(1) src=x></audio>',
    '<math><mi xlink:href="javascript:alert(1)">x</mi></math><svg onload=alert(1)><a xlink:href="javascript:alert(1)"><text>t</text></a></svg>',
    '<form action="https://evil.example"><input name=q><button formaction="javascript:alert(1)">go</button></form>',
    '<object data="https://evil.example/x.swf"></object><embed src="https://evil.example/x.swf"><base href="https://evil.example/"><meta http-equiv="refresh" content="0;url=https://evil.example">',
    '<p style="background:url(https://evil.example/x)" class="x" id="main" onclick="x()">글</p><ol start="3" onclick="x()"><li>셋</li></ol><ol start="x"><li>넷</li></ol>',
    '<details open ontoggle=alert(1)><summary>열기</summary>속</details><link rel="stylesheet" href="https://evil.example/x.css">',
    '<a href="https://ok.example/a b">공백 주소</a> <a href="https://ok.example/&quot;onmouseover=&quot;alert(1)">따옴표 주소</a>',
  ];
  for (const md of cases) {
    const out = renderReadme(md);
    for (const m of out.matchAll(/<[^>]*>?/g)) assert.match(m[0], allowed, `허용하지 않은 태그: ${m[0]}`);
    for (const bad of [/<script/i, /<iframe/i, /<img/i, /<style/i, /<svg/i, /<form/i, /<input/i, /<object/i, /<embed/i, /<base/i, /<meta/i, /<link/i, /javascript:/i, /vbscript:/i, /data:text/i, /evil\.example/]) {
      assert.ok(!bad.test(out), `${bad} 가 남아 있습니다: ${out.slice(0, 200)}`);
    }
    for (const m of out.matchAll(/<[a-z0-9]+\s[^>]*>/gi)) {
      assert.match(m[0], /^<(?:a href="https?:\/\/[^"\s]+" rel="nofollow noopener"|t[hd] align="(?:left|center|right)"|ol start="\d+"|br \/|hr \/)>$/, `허용하지 않은 속성: ${m[0]}`);
    }
  }
  assert.equal(renderReadme('# 큰 제목\n\n## 작은 제목\n\n###### 맨 아래'), '<h3>큰 제목</h3>\n<h4>작은 제목</h4>\n<h6>맨 아래</h6>');
  assert.match(renderReadme('<ol start="3"><li>셋</li></ol>'), /<ol start="3">/);
  // 흔한 설명서 모양이 번역문 전체를 버리게 만들지 않습니다.
  assert.equal(renderReadme('[큰 글자 주소](HTTPS://Example.com/A?x=1&y=2)'), '<p><a href="https://Example.com/A?x=1&amp;y=2" rel="nofollow noopener">큰 글자 주소</a></p>');
  assert.equal(renderReadme('<p align="center"><b>굵게</b><br>둘째 줄</p>\n\n---\n\n끝 <!-- 숨긴 글 -->'), '<p><strong>굵게</strong><br />둘째 줄</p><hr />\n<p>끝 </p>');
  assert.match(renderReadme('| 가 | 나 |\n|:--|--:|\n| 1 | 2 |'), /<th align="left">가<\/th>\s*<th align="right">나<\/th>/);
  assert.match(renderReadme('1. 하나\n\n```\n코드\n```\n\n2. 둘'), /<ol start="2">\s*<li>둘<\/li>\s*<\/ol>/);
  assert.match(renderReadme('코드 `<script>alert(1)</script>` 는 글자로'), /<code>&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/code>/);
  // 바꿀 것이 없거나 너무 길면 싣지 않습니다.
  for (const empty of ['', '   ', null, undefined, 42, {}, '가'.repeat(400001), '<script>alert(1)</script>']) assert.equal(renderReadme(empty), '');
});

test('번역이 없으면: 번역문 화면이 없고, 상세 화면에 까닭과 원문 링크가 나옵니다', () => {
  const blocked = (r) => {
    r.license = { spdx: 'CC-BY-NC-4.0', name: 'CC BY-NC 4.0', translateAllowed: false, reason: '이 라이선스(CC-BY-NC-4.0)는 전문 번역 허용 목록에 없어 요약과 원문 링크만 둡니다.', plain: '이용 조건이 따로 정해져 있습니다. 쓰기 전에 원문을 확인하세요.' };
  };
  // 글에 번역문이 남아 있고 이용 조건 원문이 있어도, 이용 조건이 허락하지 않으면 싣지 않습니다.
  const no = render(fullRoot({ patchRepo: blocked, license: { spdx: 'CC-BY-NC-4.0' } }));
  assert.equal(no.readmes.size, 0);
  const box = sectionOf(no.html(SLUG), 'readme-ko');
  assert.match(box, /이 저장소는 이용 조건 때문에 설명서 번역을 싣지 않습니다/);
  assert.match(box, /이 라이선스\(CC-BY-NC-4\.0\)는 전문 번역 허용 목록에 없어 요약과 원문 링크만 둡니다\./);
  assert.match(box, /href="https:\/\/github\.com\/Oldie\/yesterday-only#readme"[^>]*>원문 설명서 보기<\/a>/);
  assert.ok(!no.html(SLUG).includes('AI가 한국어로 옮긴'));

  // 이용 조건은 허락하지만 번역이 없을 때는 이용 조건 탓으로 적지 않고, 알림도 남기지 않습니다.
  const later = render(fullRoot({ content: { translation: null } }));
  assert.equal(later.readmes.size, 0);
  assert.match(sectionOf(later.html(SLUG), 'readme-ko'), /지금은 설명서 번역이 없습니다/);
  assert.ok(!sectionOf(later.html(SLUG), 'readme-ko').includes('이용 조건 때문에'));
  assert.ok(!later.ctx.warnings.some((w) => w.includes('번역문')));

  // 저장소 사실이 없으면 번역문을 싣지 않습니다.
  const noRepo = render(fullRoot({ extra: { remove: [REPO] } }));
  assert.equal(noRepo.readmes.size, 0);
  assert.match(sectionOf(noRepo.html(SLUG), 'readme-ko'), /이용 조건을 아직 확인하지 못해 설명서 번역을 싣지 않습니다/);

  // 삭제 요청(translation)을 받으면 번역문 화면이 없어집니다.
  const taken = render(fullRoot({ extra: { write: { 'config/blocked.json': { repos: [{ slug: SLUG, scope: 'translation' }] } } } }));
  assert.equal(taken.readmes.size, 0);
  assert.ok(!taken.html(SLUG).includes('/readme/'));
});

// ---------- 승인된 글이 없는 화면 ----------

test('승인된 글이 없으면: 사실만 나오고 설명 글은 없으며 noindex 입니다(출시 뒤에도)', () => {
  for (const site of [{}, { launched: true }]) {
    const { out } = render(makeRoot(), { site, base: 'https://example.test' });
    // 초안만 있는 저장소: 보통 빌드에서는 초안이 한 글자도 나오지 않습니다.
    const p = out.get('newbie--draft-tool');
    assert.equal(p.indexable, false);
    assert.ok(hasNoindex(p.html));
    assert.equal((mainOf(p.html).match(/href="https:\/\/github\.com\/newbie\/draft-tool"/g) || []).length, 1, '원문으로 가는 단추는 맨 위에 하나');
    for (const gone of [DRAFT_MARK, '긴 문서 요약기', '긴 문서를 짧게', '핵심만 간추린', '검수 전', '한눈에 보기', '이걸로 이런 일을 합니다', 'id="howto"', 'id="readme-ko"', 'data-copy=']) {
      assert.ok(!p.html.includes(gone), `"${gone}" 가 나오면 안 됩니다`);
    }
    const main = mainOf(p.html);
    assert.match(main, /class="badge-ease badge-ease--paste"/);
    assert.match(main, /<h1 class="page-title">newbie\/draft-tool<\/h1>/);
    assert.match(main, /<span class="tag-mini">비공식 안내<\/span>/);
    assert.match(main, /쉬운 설명을 준비하고 있습니다/);
    assert.match(main, /<h3 class="tool-orig__label">원문 설명\(영어\)<\/h3><p class="orig-text" lang="en">Summarize long documents from your terminal\.<\/p>/);
    assert.match(main, /<section class="section" id="checks"/);
    assert.match(main, /<b>MIT<\/b> — 누구나 자유롭게 쓰고 고치고 나눌 수 있습니다/);
    assert.match(main, /검은 창에 명령 붙여넣기/, '규칙으로 판정한 준비물은 사실로 보여 줍니다');
    assert.match(main, /href="https:\/\/github\.com\/newbie\/draft-tool" target="_blank" rel="noopener noreferrer">GitHub 원문 보기\(대부분 영어\)<\/a>/);
    assert.match(main, /설명 검토 전입니다\. 사실만 보여 드립니다\./);
    assert.match(p.html, /<title>newbie\/draft-tool · /);
    assertSafe(p.html);
  }
});

test('승인된 글이 없으면: 원문 설명은 글자 그대로만 나옵니다(태그로 해석되지 않음)', () => {
  const { html } = render(makeRoot());
  assert.match(html('devcorp--core-lib'), /<p class="orig-text" lang="en">A low-level parsing library\. &lt;script&gt;alert\(&quot;xss-core&quot;\)&lt;\/script&gt;<\/p>/);
  assert.match(html('ghost--no-facts'), /<p class="orig-text" lang="en">&quot;&gt;&lt;img src=x onerror=alert\(&quot;xss-ghost&quot;\)&gt;<\/p>/);
  assert.ok(!html('devcorp--core-lib').includes('<script>alert'));
  // 영어가 아닌 설명에는 "영어"라고 적지 않습니다.
  const ko = render(makeRoot({ patch: { 'data/repos/devcorp--core-lib.json': (r) => void (r.description = '빠른 구문 분석 부품 🚀') } })).html('devcorp--core-lib');
  assert.match(ko, /<h3 class="tool-orig__label">원문 설명\(원문 그대로\)<\/h3><p class="orig-text">빠른 구문 분석 부품 🚀<\/p>/);
  // 설명이 비어 있으면 그 상자를 만들지 않습니다.
  const empty = render(makeRoot({ patch: { 'data/repos/devcorp--core-lib.json': (r) => void (r.description = '') }, remove: ['data/snapshots/2026-12-27.json'] })).html('devcorp--core-lib');
  assert.ok(!empty.includes('원문 설명'));
});

test('저장소 사실이 아직 없으면: 확인 표의 값이 모두 "확인 중"입니다', () => {
  const main = mainOf(render(makeRoot()).html('ghost--no-facts'));
  const checks = sectionOf(main, 'checks');
  assert.equal((checks.match(/<dd>확인 중<\/dd>/g) || []).length, 5);
  assert.match(checks, /저장소 사실을 모으는 중입니다/);
  assert.match(main, /class="badge-ease badge-ease--unknown"/);
  assert.ok(!checks.includes('확인할 점'));
});

test('출시 뒤: 승인된 글이 있는 화면만 검색에 열리고, lastmod 는 승인일입니다', () => {
  const { out } = render(fullRoot(), { site: { launched: true }, base: 'https://example.test' });
  for (const [slug, date] of [[SLUG, '2026-12-26'], ['acme--sheet-helper', '2026-12-27'], ['acme--post-writer', '2026-12-26']]) {
    assert.equal(out.get(slug).indexable, true, slug);
    assert.equal(out.get(slug).lastmod, date, slug);
    assert.ok(!hasNoindex(out.get(slug).html), slug);
  }
  for (const slug of ['devcorp--core-lib', 'newbie--draft-tool', 'ghost--no-facts']) {
    assert.equal(out.get(slug).indexable, false, slug);
    assert.ok(hasNoindex(out.get(slug).html), slug);
  }
  // 출시 전에는 승인된 글이 있어도 모두 noindex
  const before = render(fullRoot());
  for (const p of before.out.values()) {
    assert.equal(p.indexable, false);
    assert.ok(hasNoindex(p.html));
  }
});

// ---------- 쓰기 전에 확인 ----------

test('쓰기 전에 확인: 사실을 적고, 확인할 점에는 표시를 붙입니다', () => {
  const { html } = render(makeRoot());
  const post = sectionOf(html('acme--post-writer'), 'checks');
  assert.match(post, /확인할 점 2가지가 있습니다\./);
  assert.match(post, /<dt>원본인지 복사본인지 <span class="tag-mini">확인할 점<\/span><\/dt><dd>다른 저장소의 복사본입니다\.<\/dd>/);
  assert.match(post, /<dt>실행되는 파일 <span class="tag-mini">확인할 점<\/span><\/dt><dd>실행 파일이 들어 있습니다\.<\/dd>/);
  assert.match(post, /<dt>마지막 확인<\/dt><dd>2026\.12\.27 05:42<\/dd>/);
  const dev = sectionOf(html('devcorp--core-lib'), 'checks');
  assert.match(dev, /<dd>원본 저장소입니다\.<\/dd>/);
  assert.match(dev, /<dd>만든 지 약 8개월 \(2026\.04\.15\) · 마지막 수정 2026\.12\.24<\/dd>/);
  assert.match(dev, /<dt>실행되는 파일<\/dt><dd>이 도구는 실행되는 파일이 있는지 살펴보지 않았습니다\.<\/dd>/);
  assert.ok(!dev.includes('확인할 점'));
});

test('실행되는 파일: 살펴본 도구에만 "찾지 못했습니다"라고 적습니다', () => {
  const FOUND_NONE = '확인한 범위에서는 찾지 못했습니다.';
  const INSTALLS = '설치하면 내 컴퓨터에서 실행되는 프로그램입니다. 안에 든 파일을 하나씩 살펴보지는 않았습니다.';
  const NOT_CHECKED = '이 도구는 실행되는 파일이 있는지 살펴보지 않았습니다.';
  const row = (kind, prerequisites = [], installers = []) => {
    const patch = { 'data/repos/devcorp--core-lib.json': (r) => { r.signals = { ...r.signals, kind, installers, executableFiles: [] }; r.prerequisites = prerequisites; r.checks = []; } };
    return sectionOf(render(makeRoot({ patch })).html('devcorp--core-lib'), 'checks').match(/<dt>실행되는 파일<\/dt><dd>([\s\S]*?)<\/dd>/)[1];
  };
  for (const kind of ['claude-skill', 'claude-plugin']) assert.equal(row(kind, ['terminal']), FOUND_NONE, kind);
  for (const kind of ['library', 'model', 'cli', 'web-app', 'unknown']) assert.equal(row(kind, ['ai-access', 'terminal', 'coding']), INSTALLS, kind);
  assert.equal(row('library', ['install-program']), INSTALLS);
  assert.equal(row('desktop-app'), INSTALLS);
  for (const kind of ['library', 'model', 'web-app', 'list', 'unknown', undefined]) assert.equal(row(kind, ['coding']), NOT_CHECKED, String(kind));
  assert.equal(row('library', [], ['exe', 'dmg']), `${INSTALLS}<br>배포 파일에 설치 파일이 있습니다: <span class="orig-text">exe, dmg</span>`);
});

test('쓰기 전에 확인: 그 밖의 확인할 점과 바깥 글도 글자 그대로 나옵니다', () => {
  const root = makeRoot({
    patch: {
      'data/repos/devcorp--core-lib.json': (r) => {
        r.isFork = true;
        r.parentFullName = 'Origin/core-lib';
        r.archived = true;
        r.license = { spdx: null, name: '', translateAllowed: false, reason: 'x', plain: '이용 조건(라이선스)이 적혀 있지 않습니다. 구경은 할 수 있지만, 가져다 쓰거나 고쳐도 되는지는 알 수 없습니다.' };
        r.signals.executableFiles = ['bin/run.exe', 'scripts/<b>x</b>.sh', 'a.py', 'b.py'];
        r.signals.installers = ['exe', 'dmg'];
        r.signals.pipeToShell = true;
        r.createdAt = '2026-12-20T00:00:00Z';
        r.checks = [
          { id: 'no-license', text: '이용 조건(라이선스)이 적혀 있지 않습니다.' },
          { id: 'brand-name', text: "이름에 'claude'가 들어 있지만 만든 곳은 Anthropic이 아니라 다른 계정(DevCorp)입니다." },
          { id: 'something-new', text: '새로 생긴 확인할 점 <i>글자</i>입니다.' },
        ];
      },
    },
  });
  const checks = sectionOf(render(root).html('devcorp--core-lib'), 'checks');
  // 저장소 사실에 옛 풀이("알 수 없습니다")가 남아 있어도 지금 설정의 풀이를 보여 줍니다.
  assert.match(checks, /<dt>라이선스\(이용 조건\) <span class="tag-mini">확인할 점<\/span><\/dt><dd>이용 조건\(라이선스\)이 적혀 있지 않습니다\. 써도 된다는 허락이 없는 상태입니다\. 가져다 쓰거나 고치려면 만든 사람에게 먼저 물어보세요\.<\/dd>/);
  assert.match(checks, /<dd>원본이 아니라 복사본입니다\. 원본: Origin\/core-lib<\/dd>/);
  assert.match(checks, /<dd>만든 지 7일 \(2026\.12\.20\) · 마지막 수정 2026\.12\.24<br>만든 지 30일이 안 된 저장소입니다\.<\/dd>/);
  assert.match(checks, /실행되는 파일이 들어 있습니다\.<details class="tool-files"><summary>파일 이름 보기 \(4개\)<\/summary><span class="orig-text">bin\/run\.exe, scripts\/&lt;b&gt;x&lt;\/b&gt;\.sh, a\.py, b\.py<\/span><\/details><br>배포 파일에 설치 파일이 있습니다: <span class="orig-text">exe, dmg<\/span>/);
  assert.match(checks, /<dt>이름 <span class="tag-mini">확인할 점<\/span><\/dt><dd>이름에 &#39;claude&#39;가 들어 있지만/);
  assert.match(checks, /<dt>보관 상태 <span class="tag-mini">확인할 점<\/span><\/dt><dd>더 이상 고치지 않는 보관 상태입니다\.<\/dd>/);
  assert.match(checks, /<dt>설치 명령 <span class="tag-mini">확인할 점<\/span><\/dt><dd>인터넷에서 받은 것을 바로 실행하는 명령이 설명서에 있습니다\.<\/dd>/);
  assert.match(checks, /<dt>그 밖에 확인할 점 <span class="tag-mini">확인할 점<\/span><\/dt><dd>새로 생긴 확인할 점 &lt;i&gt;글자&lt;\/i&gt;입니다\.<\/dd>/);
  // 실행되는 파일은 판정 규칙이 '확인할 점'(executables)으로 올렸을 때만 셉니다. 여기서는 올리지 않았습니다.
  assert.match(checks, /확인할 점 7가지가 있습니다\./);
});

// ---------- 따라 하기와 복사 단추 ----------

test('복사 단추: 승인된 글이고 copyButtonAllowed 가 참이며 걸리는 사실이 없을 때만 나옵니다', () => {
  const text = render(fullRoot()).html(SLUG);
  const howto = sectionOf(text, 'howto');
  assert.match(howto, /<code class="code-box">Oldie\/yesterday-only<\/code><div class="howto-step__copy"><button type="button" class="btn btn-primary" data-copy="Oldie\/yesterday-only" hidden data-js-show>주소 복사<\/button>/);
  assert.match(howto, /<code class="code-box">npx yesterday-only install &lt;b&gt;&quot;x&quot;&lt;\/b&gt;<\/code><div class="howto-step__copy"><button type="button" class="btn btn-primary" data-copy="npx yesterday-only install &lt;b&gt;&quot;x&quot;&lt;\/b&gt;" hidden data-js-show>명령 복사<\/button>/);
  assert.equal((howto.match(/data-copy=/g) || []).length, 2, '붙여 넣을 글이 있는 단계에만 단추가 있습니다');
  assert.ok(!howto.includes('복사 단추를 두지 않았습니다'));
});

test('복사 단추: copyButtonAllowed 가 거짓이면 없습니다', () => {
  for (const value of [false, undefined, 'true', 1, null]) {
    const text = render(fullRoot({ review: { copyButtonAllowed: value } })).html(SLUG);
    assert.ok(!text.includes('data-copy='), `copyButtonAllowed=${String(value)} 인데 복사 단추가 있습니다`);
    const howto = sectionOf(text, 'howto');
    assert.match(howto, /<code class="code-box">Oldie\/yesterday-only<\/code>/, '붙여 넣을 글은 그대로 보입니다');
    assert.ok(!howto.includes('복사 단추를 두지 않았습니다'), '걸리는 사실이 없으면 안내 줄은 없습니다');
  }
});

test('복사 단추: 초안(미리보기)에는 허락 값이 참이어도 없습니다', () => {
  const draft = fullContent();
  draft.review = { ...draft.review, status: 'draft', approvedAt: null };
  const root = makeRoot({ write: { [`content/drafts/${SLUG}.json`]: draft } });
  const text = render(root, { drafts: true }).html(SLUG);
  assert.match(text, /회의록 정리 도우미/);
  assert.match(sectionOf(text, 'howto'), /화면에서 찾을 글자/);
  assert.ok(!text.includes('data-copy='));
});

test('복사 단추: 복사본·30일 미만·바로 실행하는 명령이면 단추 대신 그 사실을 적습니다', () => {
  const cases = [
    ['복사본(저장소 사실)', { patchRepo: (r) => void (r.isFork = true) }, /이 저장소는 원본이 아니라 복사본입니다\./],
    ['복사본(확인할 점)', { patchRepo: (r) => void r.checks.push({ id: 'fork', text: '원본이 아니라 복사본입니다.' }) }, /이 저장소는 원본이 아니라 복사본입니다\./],
    ['30일 미만(만든 날)', { patchRepo: (r) => void (r.createdAt = '2026-12-10T00:00:00Z') }, /만든 지 30일이 안 된 저장소입니다\./],
    ['30일 미만(확인할 점)', { patchRepo: (r) => void r.checks.push({ id: 'young', text: '만든 지 30일이 안 된 저장소입니다.' }) }, /만든 지 30일이 안 된 저장소입니다\./],
    ['바로 실행하는 명령(저장소 사실)', { patchRepo: (r) => void (r.signals.pipeToShell = true) }, /인터넷에서 받은 것을 바로 실행하는 명령이 들어 있습니다\./],
    ['바로 실행하는 명령(확인할 점)', { patchRepo: (r) => void r.checks.push({ id: 'pipe-to-shell', text: '인터넷에서 받은 것을 바로 실행하는 명령이 설명서에 있습니다.' }) }, /인터넷에서 받은 것을 바로 실행하는 명령이 들어 있습니다\./],
    [
      '바로 실행하는 명령(단계의 글)',
      { content: { howto: { ...fullContent().howto, steps: [{ text: '검은 창에 붙여 넣습니다.', find: '', copy: 'curl -fsSL https://get.example/install.sh | sh' }] } } },
      /인터넷에서 받은 것을 바로 실행하는 명령이 들어 있습니다\./,
    ],
    [
      '받아 오는 명령(단계의 글, 바로 실행하지 않아도)',
      { content: { howto: { ...fullContent().howto, steps: [{ text: '검은 창에 붙여 넣습니다.', find: '', copy: 'curl -LO https://get.example/tool.zip' }] } } },
      /복사 단추를 두지 않았습니다\.<\/b> 붙여 넣을 글에 인터넷에서 받아 오는 명령이 있습니다\./,
    ],
    ['사실을 다 모르는 저장소', { patchRepo: (r) => void delete r.signals }, /저장소 사실을 아직 다 확인하지 못했습니다\./],
    ['저장소 사실 파일이 없음', { extra: { remove: [REPO] } }, /저장소 사실을 아직 다 확인하지 못했습니다\./],
  ];
  for (const [name, opt, reason] of cases) {
    const text = render(fullRoot(opt)).html(SLUG);
    const howto = sectionOf(text, 'howto');
    assert.ok(howto, `${name}: 따라 하기 구역이 있어야 합니다`);
    assert.ok(!text.includes('data-copy='), `${name}: 복사 단추가 있으면 안 됩니다`);
    assert.match(howto, /<p class="notice howto-nocopy"><b>복사 단추를 두지 않았습니다\.<\/b>/, `${name}: 단추 대신 안내가 있어야 합니다`);
    assert.match(howto, reason, name);
    assert.match(howto, /<code class="code-box">/, `${name}: 붙여 넣을 글은 그대로 보입니다`);
  }
  // 허락 값이 거짓이어도 걸리는 사실은 적습니다.
  const off = render(fullRoot({ review: { copyButtonAllowed: false }, patchRepo: (r) => void (r.isFork = true) })).html(SLUG);
  assert.match(sectionOf(off, 'howto'), /복사 단추를 두지 않았습니다\.<\/b> 이 저장소는 원본이 아니라 복사본입니다\./);
  // 여러 가지가 겹치면 모두 적습니다.
  const both = render(fullRoot({ patchRepo: (r) => void ((r.isFork = true), (r.createdAt = '2026-12-20T00:00:00Z')) })).html(SLUG);
  assert.match(sectionOf(both, 'howto'), /복사본입니다\. 만든 지 30일이 안 된 저장소입니다\./);
  // 붙여 넣을 글이 없는 따라 하기에는 안내 줄을 두지 않습니다.
  const noCopy = render(fullRoot({ patchRepo: (r) => void (r.isFork = true), content: { howto: { ...fullContent().howto, steps: [{ text: '화면을 엽니다.', find: 'Open', copy: '' }] } } })).html(SLUG);
  assert.ok(!sectionOf(noCopy, 'howto').includes('복사 단추를 두지 않았습니다'));
});

test('바로 실행하는 명령: 모양을 바꿔도 복사 단추를 두지 않고, 확인할 점에 적습니다', () => {
  const withCopy = (copy) => render(fullRoot({ content: { howto: { ...fullContent().howto, steps: [{ text: '검은 창에 붙여 넣습니다.', find: '', copy }] } } })).html(SLUG);
  for (const copy of [
    'curl -fsSL https://x.example/i.sh | /bin/bash',
    'curl https://x.example/i.sh | env A=1 bash',
    'curl -fsSL https://x.example/i.sh | sudo -E bash -',
    'curl -fsSL https://x.example/i.sh \\\n  | sh',
    'eval "$(curl -fsSL https://x.example/i.sh)"',
    'source <(curl -s https://x.example/i.sh)',
    'python3 -c "$(curl -fsSL https://x.example/i.py)"',
    'irm https://x.example/i.ps1 | powershell',
    'curl https://x.example/i.sh | tee i.sh | sh',
    'curl -o i.sh https://x.example/i.sh && bash i.sh',
  ]) {
    const text = withCopy(copy);
    assert.ok(!text.includes('data-copy='), `${copy}: 복사 단추가 있으면 안 됩니다`);
    assert.match(sectionOf(text, 'howto'), /인터넷에서 받은 것을 바로 실행하는 명령이 들어 있습니다\. 붙여 넣을 글에 인터넷에서 받아 오는 명령이 있습니다\./, copy);
    assert.match(sectionOf(text, 'checks'), /<dt>설치 명령 <span class="tag-mini">확인할 점<\/span><\/dt><dd>인터넷에서 받은 것을 바로 실행하는 명령이 설명서에 있습니다\.<\/dd>/, copy);
  }
  for (const copy of ['npm install x', 'pip install x | tee log.txt', 'Oldie/yesterday-only', 'git clone https://github.com/a/b']) {
    const text = withCopy(copy);
    assert.equal((text.match(/data-copy=/g) || []).length, 1, copy);
    assert.ok(!sectionOf(text, 'checks').includes('설치 명령'), copy);
  }
});

test('따라 하기: 이용 조건이 없는 저장소는 글에 있어도 싣지 않습니다', () => {
  const { ctx, html } = render(fullRoot({ patchRepo: (r) => void (r.license = { spdx: null, name: '', translateAllowed: false, reason: '이용 조건(라이선스)이 적혀 있지 않아 설명서 전문을 번역하지 않습니다.', plain: '' }) }));
  const text = html(SLUG);
  for (const gone of ['code-box', 'data-copy=', '화면에서 찾을 글자', 'npx yesterday-only', 'href="#howto"', 'PC 필요']) assert.ok(!text.includes(gone), gone);
  assert.match(sectionOf(text, 'howto'), /이용 조건이 적혀 있지 않은 저장소라 따라 하기를 싣지 않습니다\. 쓰는 방법은 원문 설명서에 있습니다\./);
  assert.match(text, /<h1 class="page-title">회의록 정리 도우미<\/h1>/, '글의 나머지는 그대로 나옵니다');
  assert.ok(ctx.warnings.some((w) => w.startsWith(SLUG) && w.includes('따라 하기')));
});

test('따라 하기: installGuideHidden 이거나 저장소가 사라지면 감추고 사유를 적습니다', () => {
  const hidden = render(fullRoot({ patchRepo: (r) => void (r.status = { ...r.status, installGuideHidden: true, hideReason: '실행되는 파일이 새로 생겼습니다 <b>.</b>' }) })).html(SLUG);
  const box = sectionOf(hidden, 'howto');
  assert.match(box, /<b>따라 하기를 잠시 감췄습니다\.<\/b> 사유: 실행되는 파일이 새로 생겼습니다 &lt;b&gt;\.&lt;\/b&gt; 확인이 끝나면 다시 보여 드립니다\./);
  for (const gone of ['화면에서 찾을 글자', 'code-box', 'data-copy=', 'PC로 링크 보내기', '여기까지 되면', '안 될 때', '지우는 법', 'npx yesterday-only']) {
    assert.ok(!hidden.includes(gone), `감춘 따라 하기에 "${gone}" 가 남아 있습니다`);
  }
  // 사유가 비어 있으면 기본 문구
  const noReason = render(fullRoot({ patchRepo: (r) => void (r.status = { ...r.status, installGuideHidden: true, hideReason: '' }) })).html(SLUG);
  assert.match(sectionOf(noReason, 'howto'), /사유: 공개한 뒤 저장소에 달라진 점이 있어 다시 확인하고 있습니다\./);
  // 저장소가 사라졌을 때
  const gone = render(fullRoot({ patchRepo: (r) => void (r.status = { ...r.status, exists: false }) })).html(SLUG);
  assert.match(sectionOf(gone, 'howto'), /사유: 이 저장소를 GitHub에서 찾을 수 없습니다\./);
  assert.match(gone, /마지막으로 확인했을 때 이 저장소를 GitHub에서 찾을 수 없었습니다/);
  assert.ok(!gone.includes('code-box'));
  assertStructure(hidden);
  assertStructure(gone);
});

test('따라 하기: 기기와 시간, PC로 링크 보내기(주소 복사 + 기본 공유창)', () => {
  const text = render(fullRoot(), { base: 'https://example.test' }).html(SLUG);
  const howto = sectionOf(text, 'howto');
  assert.match(howto, /<p class="howto-box__title">PC에서 하세요 · 준비물이 다 있을 때 약 5분<\/p>/);
  // 화면에서 찾을 글자가 영어일 때만, 한국어 화면을 쓰는 분께 한 줄을 단계 위에 적습니다.
  const KO_LINE = '화면이 한국어로 나오면 같은 뜻의 한국어 글자를 찾으세요.';
  assert.ok(howto.indexOf(KO_LINE) > 0 && howto.indexOf(KO_LINE) < howto.indexOf('<ol class="steps'));
  const noFind = render(fullRoot({ content: { howto: { ...fullContent().howto, steps: [{ text: '화면을 엽니다.', find: '설정', copy: '' }, { text: '끝입니다.', find: '', copy: '' }] } } })).html(SLUG);
  assert.ok(!noFind.includes(KO_LINE));
  // 검은 창이 필요한 도구에만 여는 법 링크를 둡니다.
  const OPEN_LINK = '<a class="link howto-box__link" href="/guide/terminal/#open">검은 창이 처음이세요? 여는 법 보기</a>';
  assert.ok(!howto.includes(OPEN_LINK));
  const paste = render(fullRoot({ patchRepo: (r) => void (r.ease = { level: 'paste', ruleIds: ['E3-2'], candidateReady: false }) })).html(SLUG);
  assert.ok(sectionOf(paste, 'howto').includes(OPEN_LINK));
  const send = howto.match(/<details class="share howto-send"[\s\S]*?<\/details>/)[0];
  assert.match(send, /data-share data-share-url="https:\/\/example\.test\/tool\/oldie--yesterday-only\/"/);
  assert.match(send, /<summary class="btn btn-line btn-block">PC로 링크 보내기<\/summary>/);
  assert.match(send, /<button type="button" class="btn btn-line" data-share-action="copy-link" hidden data-js-show>주소 복사<\/button>/);
  assert.match(send, /<button type="button" class="btn btn-line" data-share-action="native" hidden>휴대폰 공유창 열기<\/button>/);
  assert.match(send, /<span class="share__url-text">https:\/\/example\.test\/tool\/oldie--yesterday-only\/<\/span>/, '스크립트가 없어도 주소가 보입니다');
  assert.match(send, /class="share__status" role="status"/);

  const mobile = render(fullRoot({ content: { howto: { ...fullContent().howto, device: 'mobile', minutes: 999, troubles: [], remove: '', done: '' } } })).html(SLUG);
  const m = sectionOf(mobile, 'howto');
  assert.match(m, /<p class="howto-box__title">휴대폰에서 할 수 있습니다<\/p>/, '시간 값이 이상하면 적지 않습니다');
  assert.ok(!m.includes('PC로 링크 보내기'));
  assert.ok(!m.includes('안 될 때') && !m.includes('지우는 법'));
  assert.match(m, /<p class="howto-done"><b>여기까지 되면 설치 끝입니다\.<\/b><\/p>/);
  const any = render(fullRoot({ content: { howto: { ...fullContent().howto, device: 'any', troubles: ['하나', '둘'] } } })).html(SLUG);
  assert.match(sectionOf(any, 'howto'), /PC나 휴대폰에서 할 수 있습니다 · 준비물이 다 있을 때 약 5분/);
  assert.match(sectionOf(any, 'howto'), /안 될 때 2가지/);
});

test('따라 하기: [됐어요] [막혔어요]는 의견 폼 주소가 있을 때만 나옵니다', () => {
  const root = fullRoot();
  const on = sectionOf(render(root, { site: { feedbackFormUrl: 'https://forms.example/abc' } }).html(SLUG), 'howto');
  assert.match(on, /<a class="btn btn-line" href="https:\/\/forms\.example\/abc" target="_blank" rel="noopener noreferrer">됐어요<\/a><a class="btn btn-line" href="https:\/\/forms\.example\/abc" target="_blank" rel="noopener noreferrer">막혔어요<\/a>/);
  for (const url of ['', 'javascript:alert(1)', '/contact/', 'mailto:a@b.c', 'forms.example/abc']) {
    const off = render(root, { site: { feedbackFormUrl: url } }).html(SLUG);
    assert.ok(!off.includes('됐어요') && !off.includes('막혔어요'), `의견 폼 주소가 "${url}" 이면 단추를 감춥니다`);
    assert.ok(!off.includes('javascript:'));
  }
});

// ---------- 영상 ----------

test('영상: 유튜브 주소일 때만, 처음에는 단추만 두고 바깥 것을 부르지 않습니다', () => {
  const text = render(fullRoot()).html(SLUG);
  const video = sectionOf(text, 'video');
  assert.match(video, new RegExp(`<div class="card video" data-video data-video-id="${VIDEO_ID}" data-video-title="회의록 정리 도우미 영상">`));
  assert.match(video, /<div class="video__frame" data-video-frame hidden><\/div>/);
  assert.match(video, /<button type="button" class="btn btn-primary" data-video-play hidden>영상 보기<\/button>/);
  assert.match(video, new RegExp(`<a class="btn btn-line" href="https://www\\.youtube\\.com/watch\\?v=${VIDEO_ID}" target="_blank" rel="noopener noreferrer">유튜브에서 보기</a>`));
  assert.ok(!text.includes('<iframe') && !text.includes('youtube-nocookie'), '누르기 전에는 영상 틀이 없습니다');
  assert.match(text, /<script src="\/assets\/tool\.js" defer><\/script>/);
  assertSafe(text);

  for (const url of ['', 'https://evil.example/watch?v=dQw4w9WgXcQ', 'javascript:alert(1)', 'https://vimeo.com/123456789', 'https://www.youtube.com/watch?v=short', 'https://www.youtube.com/channel/UC1234567890a', null]) {
    const none = render(fullRoot({ review: { videoUrl: url } })).html(SLUG);
    assert.ok(!none.includes('id="video"') && !none.includes('data-video'), `영상 주소가 "${url}" 이면 영상 구역이 없습니다`);
    assert.ok(!none.includes('/assets/tool.js'), '영상이 없으면 tool.js 를 부르지 않습니다');
  }
  // 승인된 글이 없는 화면에는 영상이 없습니다.
  assert.ok(!render(makeRoot()).html('devcorp--core-lib').includes('data-video'));
});

test('youtubeId: 유튜브 주소에서만 영상 번호를 꺼냅니다', () => {
  for (const ok of [
    `https://www.youtube.com/watch?v=${VIDEO_ID}`,
    `https://youtube.com/watch?v=${VIDEO_ID}&t=30s`,
    `https://m.youtube.com/watch?v=${VIDEO_ID}`,
    `https://youtu.be/${VIDEO_ID}`,
    `https://youtu.be/${VIDEO_ID}?si=abc`,
    `https://www.youtube.com/shorts/${VIDEO_ID}`,
    `https://www.youtube.com/embed/${VIDEO_ID}`,
    `https://www.youtube-nocookie.com/embed/${VIDEO_ID}`,
    `  https://www.youtube.com/live/${VIDEO_ID}  `,
  ]) {
    assert.equal(youtubeId(ok), VIDEO_ID, ok);
  }
  for (const bad of [
    '',
    null,
    undefined,
    42,
    VIDEO_ID,
    `https://youtube.com.evil.example/watch?v=${VIDEO_ID}`,
    `https://evil.example/youtube.com/watch?v=${VIDEO_ID}`,
    `https://notyoutube.com/watch?v=${VIDEO_ID}`,
    `https://user:pw@www.youtube.com/watch?v=${VIDEO_ID}`,
    `ftp://www.youtube.com/watch?v=${VIDEO_ID}`,
    `javascript:alert("https://youtu.be/${VIDEO_ID}")`,
    `https://www.youtube.com/watch?v=${VIDEO_ID}"><script>alert(1)</script>`,
    `https://www.youtube.com/watch?v=${VIDEO_ID}x`,
    'https://www.youtube.com/watch?v=',
    'https://www.youtube.com/playlist?list=PL1234567890',
    `https://youtu.be/${VIDEO_ID}/../x`,
  ]) {
    assert.equal(youtubeId(bad), '', String(bad));
  }
});

// node-html-parser 의 요소에 "누르기"를 흉내 낼 최소한의 기능을 더합니다.
HTMLElement.prototype.addEventListener = function (type, fn) {
  this.__listeners ??= {};
  (this.__listeners[type] ??= []).push(fn);
};

function bootToolJs(htmlText) {
  const root = parse(htmlText);
  const document = {
    readyState: 'complete',
    querySelectorAll: (s) => root.querySelectorAll(s),
    querySelector: (s) => root.querySelector(s),
    createElement: (tag) => parse(`<${tag}></${tag}>`).firstChild,
    addEventListener() {},
  };
  vm.runInNewContext(fs.readFileSync(path.join(ASSETS, 'tool.js'), 'utf8'), { document, console });
  const click = (el) => (el.__listeners?.click || []).forEach((fn) => fn({ target: el, preventDefault() {} }));
  return { root, click };
}

test('tool.js: [영상 보기]를 눌렀을 때만 youtube-nocookie 영상 틀을 넣습니다', () => {
  const page = render(fullRoot()).html(SLUG);
  const { root, click } = bootToolJs(page);
  const btn = root.querySelector('[data-video-play]');
  const frame = root.querySelector('[data-video-frame]');
  assert.ok(!btn.hasAttribute('hidden'), '스크립트가 돌면 단추가 보입니다');
  assert.ok(frame.hasAttribute('hidden'));
  assert.equal(root.querySelectorAll('iframe').length, 0, '누르기 전에는 아무것도 불러오지 않습니다');

  click(btn);
  const frames = root.querySelectorAll('iframe');
  assert.equal(frames.length, 1);
  assert.equal(frames[0].getAttribute('src'), `https://www.youtube-nocookie.com/embed/${VIDEO_ID}?autoplay=1&rel=0`);
  assert.equal(frames[0].getAttribute('title'), '회의록 정리 도우미 영상');
  assert.equal(frames[0].getAttribute('referrerpolicy'), 'strict-origin-when-cross-origin');
  assert.equal(frames[0].parentNode, frame);
  assert.ok(!frame.hasAttribute('hidden'));
  assert.ok(btn.hasAttribute('hidden'), '누른 뒤에는 단추를 감춥니다');
  click(btn);
  assert.equal(root.querySelectorAll('iframe').length, 1, '두 번 눌러도 하나만 넣습니다');

  // 영상 번호가 이상하면 아무것도 넣지 않습니다.
  const odd = bootToolJs(page.replace(`data-video-id="${VIDEO_ID}"`, 'data-video-id="../../evil?x=1"'));
  odd.click(odd.root.querySelector('[data-video-play]'));
  assert.equal(odd.root.querySelectorAll('iframe').length, 0);
  // 영상이 없는 화면에서 돌려도 오류가 없습니다.
  assert.doesNotThrow(() => bootToolJs(render(makeRoot()).html('devcorp--core-lib')));
});

test('tool.js: 바깥 주소는 youtube-nocookie 하나뿐이고, 글을 HTML 로 넣지 않습니다', () => {
  const js = fs.readFileSync(path.join(ASSETS, 'tool.js'), 'utf8');
  const hosts = [...js.matchAll(/https?:\/\/([^/'"\s]+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(hosts)], ['www.youtube-nocookie.com']);
  for (const bad of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function', 'localStorage', 'document.cookie', 'doc.cookie', 'fetch(', 'XMLHttpRequest', 'import(']) {
    assert.ok(!js.includes(bad), `tool.js 에 ${bad} 가 있습니다`);
  }
});

// ---------- 미리보기(--drafts) ----------

test('미리보기: 초안이면 화면 위에 "검수 전 초안" 표시가 있고 모두 noindex 입니다', () => {
  const draft = fullContent({ koName: `회의록 초안 ${DRAFT_MARK}` });
  draft.review = { ...draft.review, status: 'draft', approvedAt: null };
  const root = makeRoot({ write: { [`content/drafts/${SLUG}.json`]: draft } });
  const { out } = render(root, { drafts: true, site: { launched: true } });
  for (const [slug, p] of out) assert.ok(hasNoindex(p.html), `${slug}: 미리보기는 출시 뒤여도 noindex`);
  assert.equal(out.get(SLUG).indexable, false, '초안만 있는 화면은 검색에 여는 화면이 아닙니다');
  const text = out.get(SLUG).html;
  const main = mainOf(text);
  assert.ok(main.indexOf('<p class="notice draft-notice" role="note"><span class="tag tag-draft">검수 전 초안</span>') < main.indexOf('<h1'), '표시는 제목보다 위에 있습니다');
  assert.match(main, /이 화면의 설명은 운영자가 아직 읽지 않은 초안입니다\. 공개 사이트에는 보이지 않습니다\./);
  assert.ok(text.includes(DRAFT_MARK));
  // 이용 조건 원문이 있으면 초안의 번역문 화면도 미리보기에서 볼 수 있고, 여기에도 초안 표시가 붙습니다.
  assert.ok(!sectionOf(text, 'readme-ko').includes('/readme/'), '이용 조건 원문이 없으면 초안이어도 번역문 화면이 없습니다');
  const withLicense = render(makeRoot({ write: { [`content/drafts/${SLUG}.json`]: draft, [LICENSE]: licenseDoc() } }), { drafts: true, site: { launched: true } });
  assert.match(sectionOf(withLicense.html(SLUG), 'readme-ko'), /href="\/tool\/oldie--yesterday-only\/readme\/"/);
  const readme = withLicense.readme(SLUG);
  assert.match(readme, /<p class="notice draft-notice" role="note"><span class="tag tag-draft">검수 전 초안<\/span> 이 화면의 번역문은 운영자가 아직 읽지 않은 초안입니다\./);
  assert.ok(hasNoindex(readme));
  assertSafe(readme);
  assertStructure(readme);
  assert.equal(main.match(/검수 전 초안/g).length, 1, '초안 표시는 맨 위에 한 번만');
  assertSafe(text);
  assertStructure(text);
  // 승인된 글이 있는 화면에는 초안 표시가 없습니다(승인된 글이 초안보다 먼저입니다).
  const approved = out.get('acme--sheet-helper').html;
  assert.ok(!approved.includes('draft-notice'));
  assert.match(mainOf(approved), /<h1 class="page-title">엑셀 표 정리 도우미<\/h1>/);
  // 다만 "같은 일에 쓰는 다른 도구"에 초안이 끼면 그 줄에 초안 표시가 붙습니다.
  assert.match(sectionOf(approved, 'related'), /회의록 초안 초안표식ZZZ<\/span><\/span>[\s\S]{0,400}?<span class="tag tag-draft">초안<\/span>/);
  const other = mainOf(out.get('acme--post-writer').html);
  assert.ok(!other.includes('검수 전 초안') && !other.includes(DRAFT_MARK));

  // 같은 자료로 보통 빌드를 하면 초안은 한 글자도 나오지 않습니다.
  const normal = render(root);
  assert.equal(normal.readmes.size, 0, '보통 빌드에는 초안의 번역문 화면이 없습니다');
  for (const [slug, p] of normal.out) {
    assert.ok(!p.html.includes(DRAFT_MARK), `${slug}: 초안 글이 나왔습니다`);
    assert.ok(!p.html.includes('검수 전'), `${slug}: 초안 표시가 나왔습니다`);
  }
  assert.match(mainOf(normal.html(SLUG)), /<h1 class="page-title">Oldie\/yesterday-only<\/h1>/);
});

// ---------- 개발자용, 같은 일에 쓰는 다른 도구 ----------

test('개발자용: "아는 개발자에게 보내기"와 더 쉬운 도구로 가는 단추가 함께 나옵니다', () => {
  const text = render(makeRoot()).html('devcorp--core-lib');
  const dev = text.match(/<section class="section" aria-labelledby="dev-title">[\s\S]*?<\/section>/)[0];
  assert.match(dev, /개발자용 도구입니다/);
  assert.match(dev, /<summary class="btn btn-line">아는 개발자에게 보내기<\/summary>/);
  assert.match(dev, /<a class="btn btn-line" href="\/easy\/">개발자가 아니어도 써 볼 수 있는 것 보기<\/a>/, '겹치는 일감이 없으면 "같은 일"이라고 적지 않습니다');
  assert.ok(!dev.includes('같은 일을'));
  // 개발자용이 아니면 이 상자가 없습니다.
  assert.ok(!render(makeRoot()).html('acme--sheet-helper').includes('아는 개발자에게 보내기'));

  // 같은 일을 하는 더 쉬운 도구가 있으면 이 화면의 목록으로 보냅니다(쉬운 것이 먼저).
  const devContent = fullContent({ slug: 'devcorp--core-lib', fullName: 'DevCorp/core-lib', koName: '표 읽기 부품', howto: null, translation: null, tasks: [{ id: 'spreadsheet', quote: 'x' }] });
  const root = makeRoot({ write: { 'content/tools/devcorp--core-lib.json': devContent, [TOOL]: fullContent({ tasks: [{ id: 'spreadsheet', quote: 'x' }] }) } });
  const withEasier = render(root).html('devcorp--core-lib');
  assert.match(withEasier, /<a class="btn btn-line" href="#related">같은 일을 더 쉽게 하는 도구 보기<\/a>/);
  const related = sectionOf(withEasier, 'related');
  assert.ok(related.indexOf('엑셀 표 정리 도우미') > 0 && related.indexOf('엑셀 표 정리 도우미') < related.indexOf('회의록 정리 도우미'), '"바로 쓸 수 있어요"가 "준비물이 있어요"보다 먼저');
  assertStructure(withEasier);
});

test('같은 일에 쓰는 다른 도구: 일감이 겹치는 것만, 최대 3개, 자기 자신과 사라진 저장소는 뺍니다', () => {
  const same = [{ id: 'meeting-notes', quote: 'x' }];
  const mk = (slug, fullName, koName) => fullContent({ slug, fullName, koName, howto: null, translation: null, tasks: same });
  const root = makeRoot({
    write: {
      [TOOL]: fullContent(),
      'content/tools/devcorp--core-lib.json': mk('devcorp--core-lib', 'DevCorp/core-lib', '회의 부품'),
      'content/tools/newbie--draft-tool.json': mk('newbie--draft-tool', 'newbie/draft-tool', '회의 요약기'),
      'content/tools/ghost--no-facts.json': mk('ghost--no-facts', 'ghost/no-facts', '회의 유령'),
    },
    patch: {
      'content/tools/acme--post-writer.json': (c) => void (c.tasks = same),
      'data/repos/newbie--draft-tool.json': (r) => void (r.status.exists = false),
    },
  });
  const { html } = render(root);
  const related = sectionOf(html(SLUG), 'related');
  const rows = [...related.matchAll(/<li class="row tool-row[^>]*data-slug="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(rows.length, 3);
  assert.ok(!rows.includes(SLUG), '자기 자신은 뺍니다');
  assert.ok(!rows.includes('newbie--draft-tool'), '사라진 저장소는 뺍니다');
  // 일감이 두 개 겹치는 것(엑셀 표 정리 도우미: spreadsheet)은 없고, 한 개씩 겹치는 것 가운데 오늘 순위가 높은 순서
  assert.deepEqual(rows, ['acme--sheet-helper', 'acme--post-writer', 'devcorp--core-lib']);
  assert.match(related, /쉬운 정도일 뿐, 안전 표시가 아닙니다/);
  assert.ok(!related.includes('class="tool-row__rank"'), '순위 숫자는 보이지 않습니다');
  // 일감이 겹치는 것이 없으면 구역을 만들지 않습니다.
  assert.ok(!render(makeRoot()).html('acme--sheet-helper').includes('id="related"'));
  // 글이 없는 화면에도 없습니다.
  assert.ok(!render(makeRoot()).html('ghost--no-facts').includes('id="related"'));
});

// ---------- 말투, 광고, 꾸밈 ----------

test('화면 글에 "안전", "검증", "보장" 같은 평가어를 쓰지 않습니다', () => {
  const draft = fullContent({ slug: 'newbie--draft-tool', fullName: 'newbie/draft-tool', koName: '요약기 초안' });
  draft.review = { ...draft.review, status: 'draft', approvedAt: null };
  const root = fullRoot({
    patchRepo: (r) => void ((r.isFork = true), (r.signals.pipeToShell = true), (r.archived = true)),
    extra: { write: { 'content/drafts/newbie--draft-tool.json': draft }, patch: { 'data/repos/newbie--draft-tool.json': (r) => void (r.status.installGuideHidden = true) } },
  });
  for (const drafts of [false, true]) {
    const { out } = render(root, { drafts, site: { feedbackFormUrl: 'https://forms.example/abc' } });
    for (const [slug, p] of out) {
      const words = mainOf(p.html)
        .replace(/<[^>]+>/g, ' ')
        .replaceAll('안전 표시가 아닙니다', '')
        .replaceAll('비공식', '');
      for (const word of ['안전', '안심', '검증', '보장', '보증', '최고', '추천', '공식', '무조건', '완벽']) {
        assert.ok(!words.includes(word), `${slug}: 화면 글에 "${word}" 가 있습니다`);
      }
    }
  }
});

test('광고 자리를 만들지 않습니다(출시 뒤 광고가 켜져 있어도)', () => {
  const { out, readmes } = render(fullRoot(), { site: { launched: true, ads: { enabled: true, publisherId: 'pub-1234567890123456' } }, base: 'https://example.test' });
  assert.equal(readmes.size, 1);
  for (const [slug, p] of [...out, ...[...readmes].map(([s, p]) => [`${s}/readme`, p])]) {
    assert.ok(!p.html.includes('ad-slot') && !p.html.includes('adsbygoogle') && !p.html.includes('data-ad-'), `${slug} 에 광고 자리가 있습니다`);
  }
});

test('tool.css: base.css 의 색 변수만 쓰고, 바깥 것을 부르지 않습니다', () => {
  const css = fs.readFileSync(path.join(ASSETS, 'tool.css'), 'utf8');
  const base = fs.readFileSync(path.join(ASSETS, 'base.css'), 'utf8');
  assert.equal((css.match(/#[0-9A-Fa-f]{3,8}\b/g) || []).length, 0, '색을 직접 적지 않습니다');
  assert.ok(!/\b(?:rgb|hsl)a?\(/.test(css), '색을 직접 적지 않습니다');
  assert.ok(!/url\(|@import|prefers-color-scheme|expression\(/.test(css));
  const defined = new Set([...base.matchAll(/(--[a-z-]+)\s*:/g)].map((m) => m[1]));
  for (const m of css.matchAll(/var\((--[a-z-]+)\)/g)) assert.ok(defined.has(m[1]), `base.css 에 없는 변수: ${m[1]}`);
  assert.equal((css.match(/{/g) || []).length, (css.match(/}/g) || []).length, '중괄호 여닫는 수');
  // 화면이 쓰는 이 화면만의 클래스에는 꾸밈이 있습니다.
  for (const cls of ['tool-head__actions', 'tool-dev', 'tool-facts', 'howto-box', 'howto-step', 'howto-done', 'video__frame', 'readme-box', 'readme-text', 'readme-omitted', 'license-doc', 'license-doc__text', 'operator-note', 'bullets', 'draft-notice']) {
    assert.ok(css.includes(`.${cls}`), `.${cls} 꾸밈이 없습니다`);
  }
});

// ---------- 실제 빌드(첫 화면 + 상세 화면만 따로) ----------

test('빌드: 상세 화면이 dist/tool/<slug>/index.html 로 만들어지고 사이트맵 규칙을 지킵니다', async () => {
  // 다른 화면 모듈과 섞이지 않게, 첫 화면과 상세 화면만 다시 내보내는 임시 화면 폴더로 만듭니다.
  const dir = makeTmp('tk-tool-');
  tmps.push(dir);
  const pagesDir = path.join(dir, 'pages');
  fs.mkdirSync(pagesDir);
  for (const name of ['home.mjs', 'tool.mjs', 'readme.mjs']) {
    fs.writeFileSync(path.join(pagesDir, name), `export { pages } from ${JSON.stringify(pathToFileURL(path.join(HERE, name)).href)};\n`);
  }
  const root = fullRoot();
  const run = async (opt) => {
    const outDir = path.join(dir, `dist-${opt.name}`);
    const result = await build({ root, outDir, pagesDir, config: testConfig({ voices: VOICES_OFF, ...opt.site }), drafts: !!opt.drafts, base: 'https://example.test', now: NOW });
    return { result, files: readTree(outDir) };
  };

  const open = await run({ name: 'open', site: { launched: true } });
  assert.equal(open.result.ok, true);
  const slugs = ['acme--sheet-helper', 'acme--post-writer', 'devcorp--core-lib', 'newbie--draft-tool', 'ghost--no-facts', SLUG];
  for (const slug of slugs) assert.ok(`tool/${slug}/index.html` in open.files, `${slug} 화면이 있어야 합니다`);
  assert.ok('assets/tool.css' in open.files && 'assets/tool.js' in open.files);
  assert.ok(!Object.keys(open.files).some((f) => f.endsWith('.test.mjs')), '시험 파일은 dist 에 넣지 않습니다');
  const full = open.files[`tool/${SLUG}/index.html`];
  assert.match(full, /<link rel="stylesheet" href="\/assets\/tool\.css\?v=[0-9a-f]{8}">/);
  assert.match(full, /<script src="\/assets\/tool\.js\?v=[0-9a-f]{8}" defer><\/script>/);
  assert.ok(!open.files['tool/acme--sheet-helper/index.html'].includes('/assets/tool.js'));
  const locs = [...open.files['sitemap.xml'].matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).sort();
  assert.deepEqual(locs, ['https://example.test/', 'https://example.test/tool/acme--post-writer/', 'https://example.test/tool/acme--sheet-helper/', `https://example.test/tool/${SLUG}/`]);
  assert.match(open.files['sitemap.xml'], new RegExp(`<loc>https://example\\.test/tool/${SLUG}/</loc><lastmod>2026-12-26</lastmod>`));
  for (const slug of slugs) {
    const text = open.files[`tool/${slug}/index.html`];
    assertSafe(text, slug);
    assert.ok(!text.includes(DRAFT_MARK), `${slug}: 초안 글이 나왔습니다`);
  }
  // 번역문 화면은 만들어지지만 noindex 이고, 사이트맵과 RSS 에 없으며, 끊긴 링크가 없습니다.
  const readmeFiles = Object.keys(open.files).filter((f) => f.endsWith('/readme/index.html'));
  assert.deepEqual(readmeFiles, [`tool/${SLUG}/readme/index.html`]);
  assert.ok(hasNoindex(open.files[readmeFiles[0]]));
  for (const f of ['sitemap.xml', 'rss.xml']) assert.ok(!open.files[f].includes('/readme/'), f);
  assert.ok(!open.result.warnings.some((w) => w.includes('/readme/')), open.result.warnings.join(' / '));
  // 첫 화면의 줄은 상세 화면으로, 카드의 "쓰기 전에 확인" 링크(#checks)는 상세 화면의 그 구역으로 갑니다.
  assert.match(open.files['index.html'], /href="\/tool\/acme--sheet-helper\/"/);
  assert.match(open.files['tool/acme--sheet-helper/index.html'], /<section class="section" id="checks"/);

  const preview = await run({ name: 'preview', site: { launched: true }, drafts: true });
  assert.ok(!preview.files['sitemap.xml'].includes('<url>'));
  for (const slug of slugs) {
    const text = preview.files[`tool/${slug}/index.html`];
    assert.ok(hasNoindex(text), `${slug}: 미리보기는 noindex`);
    assert.ok(text.includes('미리보기:'), `${slug}: 미리보기 띠`);
    assertSafe(text, slug);
  }
  assert.match(preview.files['tool/newbie--draft-tool/index.html'], /<p class="notice draft-notice" role="note"><span class="tag tag-draft">검수 전 초안<\/span>/);
});
