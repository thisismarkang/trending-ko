// 안내·정책 화면(static.mjs, guide.mjs, rules.mjs)과 그 글(content/pages, content/guides) 시험.
// 임시 폴더(os.tmpdir 아래)에 가짜 글을 만들어 확인합니다. 실제 content/ 는 읽기만 하고, data/ 와 dist/ 는 건드리지 않습니다.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'node-html-parser';
import { loadSiteData } from '../lib/data.mjs';
import { MENU, FOOTER_LINKS, TABS } from '../lib/layout.mjs';
import { build } from '../build.mjs';
import { testConfig, makeTmp, removeTmp, readTree, pagesFixture } from '../fixtures/helpers.mjs';
import {
  parseFrontMatter,
  readDoc,
  isConfirmed,
  renderMarkdown,
  renderBody,
  pages as staticPages,
  STATIC_PAGES,
  VOICES_PAGE,
  pickVoiceLines,
  STATUS_DRAFT,
  STATUS_CONFIRMED,
} from './static.mjs';
import { pages as guidePages, loadGuides } from './guide.mjs';
import { pages as rulesPages, loadRules, PREREQ_MEANING } from './rules.mjs';
import { KEEP_DAYS, AUTO_HOLD_REPORTS } from '../../worker/voices.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE_ROOT = path.resolve(HERE, '..', '..');
const NOW = new Date('2026-12-27T01:00:00Z');
const tmps = [];
after(() => tmps.forEach(removeTmp));

/** { '상대/경로': '내용' } 으로 임시 자료 폴더를 만듭니다. */
function makeRoot(files = {}) {
  const root = makeTmp('tk-static-');
  tmps.push(root);
  for (const [rel, text] of Object.entries(files)) {
    const dest = path.join(root, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, text);
  }
  return root;
}

/** 시험이 실제 설정(출시 여부, 운영자 이름, 연락처)에 기대지 않게 기본값을 정해 둡니다. */
const BASE_SITE = { launched: false, operatorName: '', contactEmail: '', feedbackFormUrl: '', repoUrl: '', voices: { enabled: false, turnstileSiteKey: '' } };
const VOICES_ON = { voices: { enabled: true, turnstileSiteKey: '' } };

function ctxFor(root, { site, drafts = false } = {}) {
  return loadSiteData({ root, config: testConfig({ ...BASE_SITE, ...site }), drafts, now: NOW });
}

/** 머리말이 붙은 글 한 편 */
function doc(body, { title = '시험 글', description = '시험용 설명입니다.', updated = '2026-12-27', status = STATUS_DRAFT, extra = '' } = {}) {
  return `---\ntitle: ${title}\ndescription: ${description}\nupdated: ${updated}\nstatus: ${status}\n${extra}---\n\n${body}\n`;
}

const hasNoindex = (text) => /<meta name="robots" content="noindex/.test(text);
const byPath = (list, p) => list.find((x) => x.path === p);
const visibleText = (htmlText) => {
  const main = htmlText.slice(htmlText.indexOf('<main'), htmlText.indexOf('</main>'));
  return main.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
};

/** 실제 글(content/pages, content/guides)만 복사한 임시 자료 폴더 */
function realContentRoot() {
  const files = {};
  for (const kind of ['pages', 'guides']) {
    const dir = path.join(SITE_ROOT, 'content', kind);
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith('.md')) files[`content/${kind}/${f}`] = fs.readFileSync(path.join(dir, f), 'utf8');
    }
  }
  return makeRoot(files);
}

// ---------- 머리말 읽기 ----------

test('머리말: title, description, updated, status 를 읽고 본문과 나눕니다', () => {
  const { meta, body } = parseFrontMatter(doc('첫 줄입니다.\n\n## 둘째 제목', { title: '소개', status: STATUS_CONFIRMED }));
  assert.deepEqual(meta, { title: '소개', description: '시험용 설명입니다.', updated: '2026-12-27', status: 'confirmed' });
  assert.equal(body, '첫 줄입니다.\n\n## 둘째 제목');
});

test('머리말: 줄바꿈 종류, 맨 앞 표식(BOM), 따옴표, 메모 줄, 값 속의 쌍점', () => {
  const text = '\ufeff---\r\ntitle: "여기는: 무엇을 하는 곳인가요"\r\n# 화면에 나오지 않는 메모\r\nnote: 법률 검토를 받은 글이 아닙니다.\r\nstatus:   draft-for-operator  \r\n\r\norder: 3\r\n---\r\n본문\r\n';
  const { meta, body } = parseFrontMatter(text);
  assert.equal(meta.title, '여기는: 무엇을 하는 곳인가요');
  assert.equal(meta.note, '법률 검토를 받은 글이 아닙니다.');
  assert.equal(meta.status, 'draft-for-operator');
  assert.equal(meta.order, '3');
  assert.equal(body, '본문');
  assert.ok(!Object.keys(meta).some((k) => k.startsWith('#')));
});

test('머리말: 없거나 닫히지 않았으면 글 전체가 본문이고, 확인된 글로 치지 않습니다', () => {
  const plain = parseFrontMatter('그냥 글입니다.\n\nstatus: confirmed');
  assert.deepEqual(plain.meta, {});
  assert.equal(plain.body, '그냥 글입니다.\n\nstatus: confirmed');
  assert.equal(isConfirmed(plain), false);

  const open = parseFrontMatter('---\ntitle: 닫는 줄이 없음\nstatus: confirmed\n\n본문');
  assert.deepEqual(open.meta, {});
  assert.equal(isConfirmed(open), false);

  assert.deepEqual(parseFrontMatter(null), { meta: {}, body: '' });
  assert.equal(isConfirmed(null), false);
  assert.equal(isConfirmed({ meta: { status: 'Confirmed' } }), false, '글자가 정확히 confirmed 일 때만');
  assert.equal(isConfirmed({ meta: { status: 'confirmed' } }), true);
});

test('글 파일이 없으면 null 을 돌려줍니다', () => {
  const root = makeRoot({ 'content/pages/about.md': doc('본문') });
  assert.equal(readDoc(path.join(root, 'content', 'pages', 'none.md')), null);
  assert.equal(readDoc(path.join(root, 'content', 'pages', 'about.md')).meta.title, '시험 글');
});

// ---------- 마크다운 -> 화면 ----------

test('마크다운: 스크립트·그림·이상한 주소는 빠지고, 바깥 링크에는 rel 이 붙습니다', () => {
  const out = String(
    renderMarkdown(
      [
        '글 <script>alert("x")</script> 입니다. <img src=x onerror=alert(1)> <iframe src="https://example.com"></iframe>',
        '',
        '[안쪽](/rules/) [이름표](#fix) [바깥](https://example.com/a) [나쁜 것](javascript:alert(1)) [두 줄 빗금](//evil.example/x)',
        '',
        '<a href="/about/" onclick="alert(1)" style="color:red">소개</a>',
      ].join('\n'),
    ),
  );
  assert.ok(!/<script|<img|<iframe|onerror|onclick|style=|javascript:/i.test(out), out);
  assert.match(out, /<a href="\/rules\/">안쪽<\/a>/);
  assert.match(out, /<a href="#fix">이름표<\/a>/);
  assert.match(out, /<a href="https:\/\/example\.com\/a" target="_blank" rel="noopener noreferrer">바깥<\/a>/);
  assert.match(out, /<a href="\/about\/">소개<\/a>/);
  assert.ok(out.includes('나쁜 것') && out.includes('두 줄 빗금'), '주소가 빠져도 글자는 남습니다');
  assert.ok(!out.includes('evil.example'));
});

test('마크다운: 제목 단계를 맞추고, {#이름} 으로 id 를 붙입니다', () => {
  const md = '# 가\n\n## 나 {#takedown}\n\n### 다\n\n## 라 {#takedown}\n\n## 마 {#main}\n\n## 바 {#Bad Id}';
  const out = String(renderMarkdown(md));
  assert.match(out, /<h2>가<\/h2>/, '본문의 큰 제목도 h2 로(h1 은 화면 제목 하나뿐)');
  assert.match(out, /<h2 id="takedown">나<\/h2>/);
  assert.match(out, /<h3>다<\/h3>/);
  assert.match(out, /<h2>라<\/h2>/, '같은 id 는 한 번만');
  assert.match(out, /<h2>마<\/h2>/, '겉틀이 쓰는 id 는 붙이지 않습니다');
  assert.equal((out.match(/id="/g) || []).length, 1);
  assert.ok(!out.includes('{#takedown}') && !out.includes('{#main}'));

  const shifted = String(renderMarkdown(md, { shift: 1, ids: false }));
  assert.match(shifted, /<h3>가<\/h3>/);
  assert.match(shifted, /<h3>나<\/h3>/);
  assert.match(shifted, /<h4>다<\/h4>/);
  assert.ok(!shifted.includes('id="'), '묶음 화면에서는 id 를 붙이지 않습니다');
  assert.ok(!shifted.includes('<h1') && !shifted.includes('<h2'));
});

test('본문의 {{이름}} 자리에 설정에서 만든 상자가 들어갑니다', () => {
  const ctx = ctxFor(makeRoot());
  const out = renderBody('앞 글\n\n{{ease-levels}}\n\n가운데\n\n{{licenses}}\n\n```\n{{operator}}\n```\n\n{{nope}}\n\n뒤 글', { ctx, source: '시험.md' }).join('');
  for (const level of ctx.config.ease.levels) {
    assert.ok(out.includes(level.label), `${level.label} 딱지`);
    assert.ok(out.includes(level.meaning), 'config/ease.json 의 뜻 그대로');
  }
  assert.match(out, /쉬운 정도일 뿐, 안전 표시가 아닙니다/);
  assert.ok(out.includes(ctx.config.licenses.plain.MIT), 'config/licenses.json 의 풀이 그대로');
  assert.ok(out.includes(ctx.config.licenses.plain.none));
  assert.ok(out.includes(ctx.config.licenses.fallbackPlain));
  assert.match(out, /<dt>MIT · BSD-2-Clause<\/dt>/, '풀이가 같은 것은 한 줄로 묶습니다');
  assert.ok(out.indexOf('앞 글') < out.indexOf('ease-explain') && out.indexOf('ease-explain') < out.indexOf('가운데'));
  assert.match(out, /<code>\{\{operator\}\}\n?<\/code>/, '코드 구역 안의 줄은 건드리지 않습니다');
  assert.ok(!out.includes('운영자 표시 준비 중'));
  assert.ok(!out.includes('{{nope}}'));
  assert.ok(ctx.warnings.some((w) => w.includes('{{nope}}') && w.includes('시험.md')));
});

// ---------- 소개·정책 화면 ----------

test('주소: 겉틀의 메뉴·바닥글 링크가 가리키는 화면을 모두 만듭니다', async () => {
  const ctx = ctxFor(realContentRoot());
  const made = new Set([...staticPages(ctx), ...guidePages(ctx), ...(await rulesPages(ctx))].map((p) => p.path));
  assert.deepEqual(STATIC_PAGES.map((p) => p.path), ['/about/', '/review-policy/', '/privacy/', '/contact/']);
  const others = new Set(TABS.map((t) => t.path).filter((p) => p !== '/guide/')); // 다른 화면 모듈이 만드는 곳
  for (const link of [...MENU, ...FOOTER_LINKS]) {
    const p = link.path.split('#')[0];
    if (others.has(p)) continue;
    assert.ok(made.has(p), `${link.label}(${link.path}) 화면이 있어야 합니다`);
  }
  assert.ok(FOOTER_LINKS.some((l) => l.path === '/contact/#takedown'));
  assert.match(byPath(staticPages(ctx), '/contact/').html, /\sid="takedown"/);
});

test('status 에 따라: 확인 전이면 noindex, confirmed 이고 출시 뒤일 때만 검색에 엽니다', () => {
  const cases = [
    { status: STATUS_DRAFT, launched: true, drafts: false, indexable: false, open: false },
    { status: STATUS_CONFIRMED, launched: true, drafts: false, indexable: true, open: true },
    { status: STATUS_CONFIRMED, launched: false, drafts: false, indexable: true, open: false },
    { status: STATUS_CONFIRMED, launched: true, drafts: true, indexable: true, open: false },
    { status: 'Confirmed', launched: true, drafts: false, indexable: false, open: false },
    { status: '', launched: true, drafts: false, indexable: false, open: false },
  ];
  for (const c of cases) {
    const root = makeRoot({ 'content/pages/about.md': doc('소개 본문입니다.', { title: '소개', status: c.status }) });
    const ctx = ctxFor(root, { site: { launched: c.launched }, drafts: c.drafts });
    const about = byPath(staticPages(ctx), '/about/');
    const label = JSON.stringify(c);
    assert.equal(about.indexable, c.indexable, label);
    assert.equal(hasNoindex(about.html), !c.open, label);
    assert.equal(about.lastmod, '2026-12-27');
    assert.match(about.html, /<h1 class="page-title">소개<\/h1>/);
    assert.match(about.html, /소개 본문입니다\./);
    if (c.status === STATUS_CONFIRMED) {
      assert.match(about.html, /운영자가 확인한 글/);
      assert.ok(!about.html.includes('운영자 확인 전 초안'));
    } else {
      assert.match(about.html, /<span class="tag tag-draft">운영자 확인 전 초안<\/span>/);
    }
  }
});

test('글 파일이 없으면: "준비하고 있습니다" 화면을 noindex 로 만들고 알립니다', () => {
  const ctx = ctxFor(makeRoot(), { site: { launched: true } });
  const list = staticPages(ctx);
  assert.equal(list.length, 4);
  for (const p of list) {
    assert.equal(p.indexable, false);
    assert.ok(hasNoindex(p.html), `${p.path} 는 noindex`);
    assert.match(p.html, /이 글을 준비하고 있습니다\./);
    assert.equal(p.lastmod, '');
  }
  assert.match(byPath(list, '/privacy/').html, /운영자 표시 준비 중/);
  assert.match(byPath(list, '/contact/').html, /연락처 준비 중/);
  assert.match(byPath(list, '/contact/').html, /\sid="takedown"/);
  assert.ok(ctx.warnings.some((w) => w.includes('content/pages/about.md')));
});

test('문의 화면: 연락처가 비어 있으면 "연락처 준비 중", 있으면 메일 주소와 의견 폼', () => {
  const root = makeRoot({ 'content/pages/contact.md': doc('## 연락하는 곳\n\n{{contact}}\n\n## 삭제 요청 {#takedown}\n\n요청하는 길') });

  const empty = byPath(staticPages(ctxFor(root)), '/contact/').html;
  assert.match(empty, /<p class="empty">연락처 준비 중입니다\./);
  assert.ok(!empty.includes('mailto:'));

  const filled = byPath(
    staticPages(ctxFor(root, { site: { contactEmail: 'hello@example.com', feedbackFormUrl: 'https://forms.example/abc' } })),
    '/contact/',
  ).html;
  assert.ok(!filled.includes('연락처 준비 중'));
  assert.match(filled, /<a href="mailto:hello@example\.com">hello@example\.com<\/a>/);
  assert.match(filled, /<a href="https:\/\/forms\.example\/abc" target="_blank" rel="noopener noreferrer">의견 폼 열기<\/a>/);

  // 이상한 값은 연락처로 치지 않습니다.
  const odd = byPath(
    staticPages(ctxFor(root, { site: { contactEmail: '"><script>alert(1)</script>@x.com', feedbackFormUrl: 'javascript:alert(1)' } })),
    '/contact/',
  ).html;
  assert.match(odd, /연락처 준비 중/);
  assert.ok(!odd.includes('<script>alert') && !odd.includes('javascript:'));
});

test('문의 화면: 저장소 주소가 있으면 이슈(Issues)를 안내하고, 이메일이 있으면 둘 다 보여 줍니다', () => {
  const root = makeRoot({
    'content/pages/contact.md': doc('## 연락하는 곳\n\n{{contact}}\n\n## 삭제 요청 {#takedown}\n\n요청하는 길'),
    'content/pages/privacy.md': doc('## 운영자\n\n{{operator}}'),
  });
  const link = '<a href="https://github.com/owner/trending-ko/issues" target="_blank" rel="noopener noreferrer">저장소의 이슈(Issues)에 남기기</a>';
  for (const repoUrl of ['https://github.com/owner/trending-ko', 'https://github.com/owner/trending-ko/', ' https://github.com/owner/trending-ko.git ']) {
    const list = staticPages(ctxFor(root, { site: { repoUrl } }));
    const contact = byPath(list, '/contact/').html;
    assert.ok(contact.includes(link), repoUrl);
    assert.match(contact, /누구나 볼 수 있는 곳이니 연락처 같은 개인 정보는 적지 마세요/);
    assert.ok(!contact.includes('연락처 준비 중'));
    assert.ok(byPath(list, '/privacy/').html.includes(link), '개인정보 글의 운영자 상자에도 같은 길을 적습니다');
  }
  // 의견 폼이 있으면 둘 다 보여 줍니다.
  const both = byPath(staticPages(ctxFor(root, { site: { repoUrl: 'https://github.com/owner/trending-ko', feedbackFormUrl: 'https://forms.example/abc' } })), '/contact/').html;
  assert.ok(both.includes(link) && both.includes('의견 폼 열기'));
  // 이메일과 이슈를 함께 보여 줍니다. 이메일이 먼저입니다.
  const mail = byPath(staticPages(ctxFor(root, { site: { repoUrl: 'https://github.com/owner/trending-ko', contactEmail: 'op@example.com' } })), '/contact/').html;
  assert.ok(mail.includes(link) && mail.indexOf('mailto:op@example.com') < mail.indexOf('/issues') && mail.includes('mailto:op@example.com'));
  // 운영자 이름의 {name} 자리에는 사이트 이름이 들어갑니다.
  const op = byPath(staticPages(ctxFor(root, { site: { name: '모두의 <도구>', operatorName: '{name} 운영자' } })), '/privacy/').html;
  assert.ok(op.includes('<dd>모두의 &lt;도구&gt; 운영자</dd>'));
  // GitHub 저장소 주소가 아니면 링크를 만들지 않습니다.
  for (const repoUrl of ['', 'javascript:alert(1)', 'https://evil.example/owner/repo', 'https://github.com/owner', 'https://github.com/owner/repo/tree/main', 'http://github.com/a/b', 'https://github.com/"><script>/x', 5, null]) {
    const odd = byPath(staticPages(ctxFor(root, { site: { repoUrl } })), '/contact/').html;
    assert.ok(!odd.includes('/issues'), String(repoUrl));
    assert.match(odd, /연락처 준비 중/);
  }
});

test('문의 화면: 삭제 요청 이름표(id="takedown")가 꼭 하나 있습니다', () => {
  const withAnchor = makeRoot({ 'content/pages/contact.md': doc('## 문의\n\n글\n\n## 삭제 요청 {#takedown}\n\n글') });
  const ctxA = ctxFor(withAnchor);
  const a = byPath(staticPages(ctxA), '/contact/').html;
  assert.match(a, /<h2 id="takedown">삭제 요청<\/h2>/);
  assert.equal((a.match(/\sid="takedown"/g) || []).length, 1);
  assert.ok(!ctxA.warnings.some((w) => w.includes('takedown')));

  // 글에서 이름표를 지워도 바닥글의 "삭제 요청" 링크가 갈 곳은 남습니다.
  const without = makeRoot({ 'content/pages/contact.md': doc('## 문의\n\n글\n\n## 삭제 요청\n\n글') });
  const ctxB = ctxFor(without);
  const b = byPath(staticPages(ctxB), '/contact/').html;
  assert.match(b, /<div class="prose doc-body" id="takedown">/);
  assert.equal((b.match(/\sid="takedown"/g) || []).length, 1);
  assert.ok(ctxB.warnings.some((w) => w.includes('content/pages/contact.md') && w.includes('takedown')));
});

test('개인정보처리방침: 운영자 표시가 비어 있으면 "운영자 표시 준비 중", 머리말의 메모는 화면에 없습니다', () => {
  const root = makeRoot({
    'content/pages/privacy.md': doc('## 운영자\n\n{{operator}}', {
      title: '개인정보처리방침',
      extra: '# 화면에 나오지 않는 줄\nnote: 법률 검토를 받은 글이 아닙니다(메모표식QQQ).\n',
    }),
  });
  const empty = byPath(staticPages(ctxFor(root)), '/privacy/').html;
  assert.match(empty, /<dt>운영자<\/dt><dd>운영자 표시 준비 중<\/dd>/);
  assert.match(empty, /<dt>연락처<\/dt><dd>연락처 준비 중<\/dd>/);
  assert.ok(!empty.includes('메모표식QQQ') && !empty.includes('화면에 나오지 않는 줄'));

  const filled = byPath(
    staticPages(ctxFor(root, { site: { operatorName: '홍길동 <b>', contactEmail: 'op@example.com' } })),
    '/privacy/',
  ).html;
  assert.match(filled, /<dt>운영자<\/dt><dd>홍길동 &lt;b&gt;<\/dd>/);
  assert.match(filled, /<a href="mailto:op@example\.com">op@example\.com<\/a>/);
  assert.ok(!filled.includes('준비 중'));
});

// ---------- 판정 규칙 ----------

test('판정 규칙: RULES 가 없으면 "규칙을 준비하고 있습니다"이고 검색에 열지 않습니다', async () => {
  const root = makeRoot({ 'content/pages/rules.md': doc('머리 글입니다.', { title: '판정 규칙', status: STATUS_CONFIRMED }) });
  for (const rules of [null, undefined, [], 'RULES', [{ id: '', text: '' }, null, { id: 'E1-1' }]]) {
    const ctx = ctxFor(root, { site: { launched: true } });
    const [p] = await rulesPages(ctx, { rules });
    assert.equal(p.path, '/rules/');
    assert.match(p.html, /<p class="empty">규칙을 준비하고 있습니다\.<\/p>/);
    assert.equal(p.indexable, false);
    assert.ok(hasNoindex(p.html));
    assert.ok(ctx.warnings.some((w) => w.includes('RULES')));
    // 규칙이 없어도 나머지 안내는 나옵니다.
    assert.match(p.html, /쉬운 정도 다섯 단계/);
    assert.match(p.html, /준비물 딱지의 뜻/);
    assert.match(p.html, /href="\/contact\/">틀린 판정 알려 주기<\/a>/);
  }
});

test('판정 규칙: 받은 규칙을 번호와 함께 그대로 보여 줍니다', async () => {
  const root = makeRoot({ 'content/pages/rules.md': doc('머리 글입니다.', { title: '판정 규칙', status: STATUS_CONFIRMED }) });
  const rules = [
    { id: 'E2-1', level: 'prep', text: '준비물 규칙 <b>글자 그대로</b>' },
    { id: 'E1-1', level: 'ready', text: '후보 규칙' },
    { id: 'E9-9', level: '모르는 단계', text: '단계를 모르는 규칙' },
    { id: 'bad id!', level: 'dev', text: '번호 모양이 아닌 것은 뺍니다' },
    { id: 'E4-1', level: 'dev', text: '   ' },
  ];
  const checks = [{ id: 'young', text: '만든 지 30일이 안 됐을 때 적습니다.' }, { id: 'x' }];
  const ctx = ctxFor(root, { site: { launched: true } });
  const [p] = await rulesPages(ctx, { rules, checks });
  assert.ok(!p.html.includes('규칙을 준비하고 있습니다'));
  assert.match(p.html, /규칙 <span class="count">3<\/span>/);
  assert.match(p.html, /<li class="row rule" id="rule-E2-1"><span class="rule__id">E2-1<\/span><span class="rule__text">준비물 규칙 &lt;b&gt;글자 그대로&lt;\/b&gt;<\/span><\/li>/);
  assert.ok(p.html.indexOf('rule-E1-1') < p.html.indexOf('rule-E2-1'), '단계 순서(바로 쓸 수 있어요 -> 준비물)대로');
  assert.match(p.html, /그 밖의 규칙[\s\S]*rule-E9-9/);
  assert.ok(!p.html.includes('번호 모양이 아닌 것') && !p.html.includes('rule-E4-1'));
  assert.match(p.html, /만든 지 30일이 안 됐을 때 적습니다\./);
  // 준비물 딱지 일곱 가지와 '바로 쓸 수 있어요' 안내, 틀린 판정을 알리는 길
  for (const pre of ctx.config.ease.prerequisites) assert.ok(p.html.includes(`<span class="tag">${pre.label}</span>`), pre.label);
  assert.match(p.html, /운영자가 직접 올려 보거나 열어 본 뒤에만 이 딱지가 붙습니다/);
  assert.match(p.html, /쉬운 정도일 뿐, 안전 표시가 아닙니다/);
  assert.match(p.html, /머리 글입니다\./);
  // 운영자가 확인했고 규칙이 실려 있으면 검색에 엽니다.
  assert.equal(p.indexable, true);
  assert.ok(!hasNoindex(p.html));

  // 확인 전이면 noindex
  const draftRoot = makeRoot({ 'content/pages/rules.md': doc('머리 글', { status: STATUS_DRAFT }) });
  const [d] = await rulesPages(ctxFor(draftRoot, { site: { launched: true } }), { rules });
  assert.equal(d.indexable, false);
  assert.ok(hasNoindex(d.html));
  // 머리 글 파일이 없어도 화면은 나오고 noindex
  const [n] = await rulesPages(ctxFor(makeRoot(), { site: { launched: true } }), { rules });
  assert.match(n.html, /<h1 class="page-title">판정 규칙<\/h1>/);
  assert.ok(hasNoindex(n.html));
});

test('판정 규칙: 준비물 딱지마다 뜻이 있고, 규칙이 붙이는 딱지를 설명서가 요구한다고 적지 않습니다', async () => {
  const ctx = ctxFor(makeRoot());
  const ids = ctx.config.ease.prerequisites.map((p) => p.id);
  assert.deepEqual(ids.filter((id) => !Object.hasOwn(PREREQ_MEANING, id)), [], 'build/pages/rules.mjs 의 PREREQ_MEANING 에 뜻을 더해 주세요');
  for (const id of ['claude-paid', 'api-key-optional', 'other-account-optional', 'ai-access']) assert.ok(PREREQ_MEANING[id].length > 20, id);
  assert.match(PREREQ_MEANING['claude-paid'], /설명서에 적혀 있지 않아도 붙이고/);
  assert.match(PREREQ_MEANING['claude-paid'], /2026년 12월 27일/);
  assert.match(PREREQ_MEANING['ai-access'], /열쇠\(API 키\)를 넣거나 계정으로 로그인/);
  // 'ai-access' 처럼 새로 더한 딱지와, 아직 뜻을 적지 않은 딱지도 화면에 나옵니다.
  ctx.config.ease.prerequisites = [{ id: 'ai-access', label: 'AI 서비스의 열쇠나 로그인 중 하나 필요' }, { id: 'claude-paid', label: 'Claude 유료 요금제 필요' }, { id: 'constructor', label: '새 딱지' }];
  const [p] = await rulesPages(ctx);
  assert.ok(p.html.includes(`<span class="tag">AI 서비스의 열쇠나 로그인 중 하나 필요</span></dt><dd>${PREREQ_MEANING['ai-access']}</dd>`));
  assert.ok(p.html.includes(PREREQ_MEANING['claude-paid']));
  assert.match(p.html, /<span class="tag">새 딱지<\/span><\/dt><dd>판정 규칙에 따라 붙인 준비물입니다\./);
  assert.ok(!p.html.includes('설명서가 이것을 요구합니다'));
  assert.ok(!p.html.includes('설명서에 적힌 것을 보고 붙입니다'));
});

test('판정 규칙: 실제 규칙 모듈이 있으면 그 RULES 를 하나도 빼지 않고 싣습니다', async (t) => {
  let mod;
  try {
    mod = await import('../../pipeline/rules/index.mjs');
  } catch {
    t.skip('pipeline/rules/index.mjs 를 불러오지 못했습니다');
    return;
  }
  if (!Array.isArray(mod.RULES) || !mod.RULES.length) {
    t.skip('RULES 가 비어 있습니다');
    return;
  }
  const loaded = await loadRules();
  assert.equal(loaded.rules.length, mod.RULES.length);
  const [p] = await rulesPages(ctxFor(makeRoot()));
  const text = parse(p.html)
    .querySelectorAll('.rule__text')
    .map((el) => el.text);
  for (const r of mod.RULES) {
    assert.ok(p.html.includes(`id="rule-${r.id}"`), `${r.id} 가 있어야 합니다`);
    assert.ok(text.includes(r.text), `${r.id} 의 글이 그대로 있어야 합니다`);
  }
});

// ---------- 처음이세요? 안내 ----------

test('안내: 글을 순서대로 묶고, 글마다 화면을 만들고, 이름이 이상한 파일은 건너뜁니다', () => {
  const root = makeRoot({
    'content/guides/bbb.md': doc('둘째 글 본문\n\n## 작은 제목', { title: '둘째 글', extra: 'order: 2\n' }),
    'content/guides/aaa.md': doc('순서가 없는 글 본문', { title: '순서 없는 글' }),
    'content/guides/zzz.md': doc('첫째 글 본문\n\n{{ease-levels}}', { title: '첫째 글', extra: 'order: 1\n' }),
    'content/guides/Bad Name.md': doc('건너뛸 글', { title: '이름이 이상한 글' }),
    'content/guides/empty.md': doc('', { title: '본문이 없는 글' }),
    'content/guides/note.txt': '글이 아닌 파일',
  });
  const ctx = ctxFor(root);
  assert.deepEqual(loadGuides(ctx).map((g) => g.name), ['zzz', 'bbb', 'aaa']);
  assert.ok(ctx.warnings.some((w) => w.includes('content/guides')));

  const list = guidePages(ctx);
  assert.deepEqual(list.map((p) => p.path), ['/guide/', '/guide/zzz/', '/guide/bbb/', '/guide/aaa/']);

  const hub = list[0].html;
  assert.match(hub, /<h1 class="page-title">처음이세요\?<\/h1>/);
  assert.match(hub, /<a href="\/guide\/" aria-current="page">처음이세요<\/a>/);
  assert.ok(hub.indexOf('첫째 글') < hub.indexOf('둘째 글') && hub.indexOf('둘째 글') < hub.indexOf('순서 없는 글'));
  assert.equal((hub.match(/<details class="guide-item"/g) || []).length, 3);
  assert.match(hub, /<details class="guide-item" id="g-zzz" open>/, '첫 글은 펼쳐 둡니다');
  assert.match(hub, /<h2 class="guide-item__title">둘째 글<\/h2>/);
  assert.match(hub, /<h3>작은 제목<\/h3>/, '묶음 화면에서는 글 속 제목을 한 단계 낮춥니다');
  assert.match(hub, /class="ease-explain"/);
  assert.match(hub, /<a href="\/guide\/bbb\/">이 글만 따로 보기<\/a>/);
  assert.ok(!hub.includes('이름이 이상한 글') && !hub.includes('본문이 없는 글'));

  const second = byPath(list, '/guide/bbb/').html;
  assert.match(second, /<h1 class="page-title">둘째 글<\/h1>/);
  assert.match(second, /<h2>작은 제목<\/h2>/);
  assert.match(second, /2 \/ 3/);
  assert.match(second, /href="\/guide\/aaa\/"[\s\S]*?<small>다음 글<\/small>순서 없는 글/);
  assert.match(second, /href="\/guide\/zzz\/"[\s\S]*?<small>이전 글<\/small>첫째 글/);
  assert.match(second, /<a class="row-more" href="\/guide\/">안내 전체 보기<\/a>/);
});

test('안내: 맨 위에 짧은 순서가 있고, 권하는 글의 번호는 실제 차례와 같습니다', () => {
  const html = byPath(guidePages(ctxFor(realContentRoot())), '/guide/').html;
  const start = html.match(/<section class="section" aria-labelledby="guide-start-title">[\s\S]*?<\/section>/)[0];
  assert.match(start, /이렇게 보시면 됩니다/);
  assert.equal((start.match(/<li>/g) || []).length, 3);
  assert.ok(html.indexOf('guide-start-title') < html.indexOf('class="guide-list"'));
  const titles = parse(html).querySelectorAll('.guide-item').map((el) => el.getAttribute('id'));
  assert.match(start, new RegExp(`<a href="/guide/ease-levels/">${titles.indexOf('g-ease-levels') + 1}번\\(쉬운 정도\\)</a>과 <a href="/guide/before-you-use/">${titles.indexOf('g-before-you-use') + 1}번\\(쓰기 전에 확인\\)</a>만`));
  // 그 글이 없으면 없는 번호를 권하지 않습니다.
  const few = byPath(guidePages(ctxFor(makeRoot({ 'content/guides/github.md': doc('안내 본문', { title: '깃허브' }) }))), '/guide/').html;
  assert.match(few, /이렇게 보시면 됩니다/);
  assert.ok(!few.includes('시간이 없으면'));
});

test('안내: 글마다 status 를 따르고, 묶음 화면은 모든 글이 확인됐을 때만 검색에 엽니다', () => {
  const mixed = makeRoot({
    'content/guides/one.md': doc('본문', { title: '하나', status: STATUS_CONFIRMED, extra: 'order: 1\n' }),
    'content/guides/two.md': doc('본문', { title: '둘', status: STATUS_DRAFT, extra: 'order: 2\n' }),
  });
  const a = guidePages(ctxFor(mixed, { site: { launched: true } }));
  assert.equal(byPath(a, '/guide/one/').indexable, true);
  assert.ok(!hasNoindex(byPath(a, '/guide/one/').html));
  assert.equal(byPath(a, '/guide/two/').indexable, false);
  assert.ok(hasNoindex(byPath(a, '/guide/two/').html));
  assert.equal(byPath(a, '/guide/').indexable, false, '확인 전 글이 하나라도 실려 있으면 묶음 화면은 noindex');
  assert.ok(hasNoindex(byPath(a, '/guide/').html));

  const allOk = makeRoot({
    'content/guides/one.md': doc('본문', { title: '하나', status: STATUS_CONFIRMED }),
    'content/guides/two.md': doc('본문', { title: '둘', status: STATUS_CONFIRMED, updated: '2026-12-30' }),
  });
  const b = guidePages(ctxFor(allOk, { site: { launched: true } }));
  assert.equal(byPath(b, '/guide/').indexable, true);
  assert.ok(!hasNoindex(byPath(b, '/guide/').html));
  assert.equal(byPath(b, '/guide/').lastmod, '2026-12-30');
  // 출시 전과 미리보기에서는 확인된 글도 noindex
  for (const opt of [{ site: { launched: false } }, { site: { launched: true }, drafts: true }]) {
    for (const p of guidePages(ctxFor(allOk, opt))) assert.ok(hasNoindex(p.html), `${p.path} 는 noindex`);
  }
});

test('안내: 글이 하나도 없어도 화면은 만들어지고 noindex 입니다', () => {
  const list = guidePages(ctxFor(makeRoot(), { site: { launched: true } }));
  assert.equal(list.length, 1);
  assert.match(list[0].html, /안내 글을 준비하고 있습니다\./);
  assert.equal(list[0].indexable, false);
  assert.ok(hasNoindex(list[0].html));
});

// ---------- 실제 글(content/pages, content/guides) ----------

const GUIDE_NAMES = ['what-is-this', 'github', 'trending', 'ease-levels', 'terminal', 'api-key', 'claude-skill', 'before-you-use', 'license'];

function realDocs() {
  const out = [];
  for (const kind of ['pages', 'guides']) {
    const dir = path.join(SITE_ROOT, 'content', kind);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.md')).sort()) {
      out.push({ kind, name: f.slice(0, -3), rel: `content/${kind}/${f}`, ...readDoc(path.join(dir, f)) });
    }
  }
  return out;
}

/** 본문에서 마크다운 기호와 자리 표시를 뺀 글자 수(공백 포함) */
function plainLength(body) {
  return body
    .replace(/^\{\{.*\}\}$/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\{#[a-z-]+\}/g, '')
    .replace(/[#*`]/g, '')
    .replace(/^\s*(?:-|\d+\.)\s/gm, '')
    .replace(/\s+/g, ' ')
    .trim().length;
}

test('실제 글: 머리말(title, description, updated, status)이 모두 있습니다', () => {
  const docs = realDocs();
  const names = (kind) => docs.filter((d) => d.kind === kind).map((d) => d.name);
  for (const name of ['about', 'contact', 'privacy', 'review-policy', 'rules']) assert.ok(names('pages').includes(name), `content/pages/${name}.md`);
  for (const name of GUIDE_NAMES) assert.ok(names('guides').includes(name), `content/guides/${name}.md`);
  for (const name of names('guides')) assert.match(name, /^[a-z0-9][a-z0-9-]*$/, `content/guides/${name}.md: 파일 이름이 곧 주소입니다`);
  for (const d of docs) {
    assert.ok(d.meta.title, `${d.rel}: title`);
    assert.ok(d.meta.description, `${d.rel}: description`);
    assert.match(d.meta.updated, /^\d{4}-\d{2}-\d{2}$/, `${d.rel}: updated`);
    assert.ok([STATUS_DRAFT, STATUS_CONFIRMED].includes(d.meta.status), `${d.rel}: status 는 ${STATUS_DRAFT} 또는 ${STATUS_CONFIRMED}`);
    assert.ok(d.body.length > 50, `${d.rel}: 본문`);
    assert.ok(!/^#\s/m.test(d.body), `${d.rel}: 본문에는 큰 제목(#)을 쓰지 않습니다(화면 제목은 title)`);
  }
  // 개인정보처리방침에는 법률 검토를 받지 않았다는 메모가 머리말에 있습니다(화면에는 나오지 않음).
  assert.match(docs.find((d) => d.name === 'privacy').meta.note, /법률 검토를 받은 글이 아닙니다/);
});

test('실제 글: 안내 글은 순서가 정해져 있고, 너무 짧거나 길지 않습니다', () => {
  const ctx = ctxFor(realContentRoot());
  const guides = loadGuides(ctx);
  assert.ok(guides.length >= GUIDE_NAMES.length);
  for (const g of guides) {
    assert.ok(Number.isFinite(g.order), `${g.name}: 머리말에 order(순서 숫자)가 있어야 합니다`);
    // 처음 쓸 때의 기준은 400~900자입니다. 운영자가 고쳐 쓸 여유를 두고 넉넉하게 봅니다.
    const n = plainLength(g.doc.body);
    assert.ok(n >= 300 && n <= 1500, `${g.name}: ${n}자`);
  }
  assert.equal(guides[0].name, 'what-is-this', '첫 글은 "여기는 무엇을 하는 곳인가요"');
});

test('실제 글: 쓰지 않기로 한 말이 없고, 낱말 규칙을 지킵니다', async () => {
  let findForbidden;
  try {
    ({ findForbidden } = await import('../../pipeline/draft/forbidden.mjs'));
  } catch {
    const words = [/안전|안심/, /보장|보증/, /(?<!비)공식/, /무조건/, /최고|완벽/, /검증\s*된|검증됨/];
    findForbidden = (text) => words.filter((w) => w.test(text)).map((w) => ({ match: w.exec(text)[0] }));
  }
  for (const d of realDocs()) {
    // 고정 문구 "안전 표시가 아닙니다"만 예외입니다.
    const text = `${d.meta.title}\n${d.meta.description}\n${d.body}`.replaceAll('안전 표시가 아닙니다', '');
    const hits = findForbidden(text);
    assert.deepEqual(hits.map((h) => h.match), [], `${d.rel}: 쓰지 않기로 한 말`);
    // 낱말 규칙: 터미널은 "검은 창", API 키는 "열쇠(API 키)", star 는 "개발자 관심(별)", README 는 "설명서", fork 는 "복사본"
    const loose = text
      .replaceAll('검은 창(터미널)', '')
      .replaceAll("'터미널'", '')
      .replaceAll('터미널(terminal)', '')
      .replaceAll('열쇠(API 키)', '')
      .replaceAll('열쇠 발급(API 키)', '')
      .replaceAll('README(리드미)', '')
      .replaceAll('fork(포크)', '')
      .replaceAll('star(스타)', '')
      .replaceAll('repository(리포지토리)', '');
    for (const word of ['터미널', 'API 키', 'README', '리드미', '포크', '스타 ', '리포지토리', '레포']) {
      assert.ok(!loose.includes(word), `${d.rel}: "${word}" 는 쉬운 말로 바꿔 씁니다`);
    }
    assert.ok(!/(해요|이에요|예요|하죠|네요)[.!?]?\s*$/m.test(d.body), `${d.rel}: 합니다체로 씁니다`);
  }
});

/** 글에 적어도 되는 바깥 주소(사이트를 실어 주는 회사의 개인정보 방침) */
const OUTSIDE_LINKS = ['https://www.cloudflare.com/privacypolicy/'];

test('실제 글: 글 속 링크는 사이트 안의 있는 화면과 정해 둔 바깥 주소만 가리킵니다', async () => {
  const ctx = ctxFor(realContentRoot(), { site: VOICES_ON }); // 의견 기능을 켰을 때만 나오는 글의 링크까지 봅니다
  const made = [...staticPages(ctx), ...guidePages(ctx), ...(await rulesPages(ctx))];
  const known = new Set([...made.map((p) => p.path), ...TABS.map((t) => t.path)]);
  for (const d of realDocs()) {
    for (const m of d.body.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (OUTSIDE_LINKS.includes(m[1])) continue;
      const [target, anchor] = m[1].split('#');
      assert.ok(known.has(target), `${d.rel}: ${m[1]} 화면이 없습니다`);
      if (anchor) assert.ok(byPath(made, target).html.includes(` id="${anchor}"`), `${d.rel}: ${m[1]} 이름표가 없습니다`);
    }
  }
});

test('실제 글: 사실과 다른 말을 적지 않습니다(검토에서 나온 것)', () => {
  const docs = Object.fromEntries(realDocs().map((d) => [d.rel.replace(/^.*\//, '').replace(/\.md$/, ''), `${d.meta.description}\n${d.body}`]));
  for (const [name, text] of Object.entries(docs)) {
    assert.ok(!/읽고 고친|읽고 고침|읽고 고쳐/.test(text), `${name}: 고쳤는지는 알 수 없으므로 "읽고 승인함"이라고 적습니다`);
    assert.ok(!text.includes('개인 정보를 서버에 저장하지 않습니다'), `${name}: 접속 기록이 남을 수 있습니다`);
  }
  assert.ok(!docs['what-is-this'].includes('직접 해 본 것에는 그렇게 적습니다'));
  // 개인정보 글: 모으지 않는 것, 접속 기록을 남기는 회사, 메일의 보관 기간과 지우는 길
  assert.match(docs.privacy, /^회원 가입이 없고, 운영자가 방문하신 분의 이름이나 연락처를 모으지 않습니다\. 다만 사이트를 실어 주는 회사가 접속 기록을 남길 수 있습니다\./);
  for (const re of [/Cloudflare/, /접속한 주소\(IP\)/, /두는 기간/, /지워 달라는 요청/]) assert.match(docs.privacy, re);
  // 번역문을 어떻게 싣는지
  for (const re of [/검색에 나오지 않게/, /이용 조건 전문을 함께 싣습니다/, /후원사 소개는 옮기지 않습니다/, /운영자가 읽고 승인함/]) assert.match(docs['review-policy'], re);
});

test('의견 기능에 따라 달라지는 글: 켰을 때만, 껐을 때만 나오는 줄을 고릅니다', () => {
  const body = '- 하나\n{{voices-off}}\n- 끔\n{{end}}\n{{voices-on}}\n- 켬\n{{ end }}\n- 끝\n```\n{{voices-on}}\n```';
  assert.equal(pickVoiceLines(body, true), '- 하나\n- 켬\n- 끝\n```\n{{voices-on}}\n```');
  assert.equal(pickVoiceLines(body, false), '- 하나\n- 끔\n- 끝\n```\n{{voices-on}}\n```');
  for (const wrong of ['{{voices-on}}\n글', '{{end}}', '{{voices-on}}\n{{voices-off}}\n{{end}}']) {
    let n = 0;
    pickVoiceLines(wrong, true, { onProblem: () => n++ });
    assert.equal(n, 1, wrong);
  }
});

test('실제 글: 의견 기능을 끄면 의견 이야기가 나오지 않고, 켜면 사실대로 바뀝니다', () => {
  const root = realContentRoot();
  const text = (list, p) => visibleText(byPath(list, p).html);
  const off = ctxFor(root);
  const offPages = staticPages(off);
  assert.deepEqual(offPages.map((p) => p.path), STATIC_PAGES.map((p) => p.path));
  for (const p of offPages) {
    for (const gone of ['voices-policy', '써 보신 분들의', 'Turnstile', '지우기 번호', '의견 남기기 약속']) assert.ok(!p.html.includes(gone), `${p.path}: ${gone}`);
  }
  assert.match(text(offPages, '/privacy/'), /이 사이트 안에 글을 남기는 기능이 없습니다/);
  assert.match(text(offPages, '/privacy/'), /의견은 구글 설문으로 받습니다/);
  assert.deepEqual(off.warnings.filter((w) => w.includes('짝이 맞지')), []);

  const on = ctxFor(root, { site: VOICES_ON });
  const onPages = staticPages(on);
  const policy = byPath(onPages, VOICES_PAGE.path);
  assert.equal(policy.indexable, false, '운영자가 확인하기 전에는 검색에 열지 않습니다');
  assert.ok(!onPages.some((p) => p.html.includes('의견 기능을 켰을 때의 글입니다')), '공개 화면에는 미리보기 글이 없습니다');
  const privacy = text(onPages, '/privacy/');
  for (const wrong of ['글을 남기는 기능이 없습니다', '의견은 구글 설문으로 받습니다']) assert.ok(!privacy.includes(wrong), wrong);
  for (const re of [/별명과 글만 받습니다/, /접속한 주소는 요청을 처리하는 동안에만 쓰고 저장하지 않습니다/, /Turnstile/, /나라 밖에 있을 수 있습니다/, /길어도 7일/, /만 14세/]) assert.match(privacy, re);
  for (const p of onPages) assert.match(p.html, p.path === '/voices-policy/' ? /<h2 id="report">/ : /<a href="\/voices-policy\/">/);

  // 미리보기: 켰을 때의 글을 보여 주되, 공개 사이트에서는 아직 나오지 않는다고 적습니다.
  const preview = staticPages(ctxFor(root, { drafts: true }));
  assert.equal(preview.length, 5);
  for (const p of preview) assert.match(p.html, /<b>의견 기능을 켰을 때의 글입니다\.<\/b>/, p.path);
});

test('실제 글: 두는 기간이 프로그램과 같습니다', () => {
  const docs = Object.fromEntries(realDocs().map((d) => [d.name, d.body]));
  for (const name of ['voices-policy', 'privacy']) {
    const has = (re) => assert.match(docs[name], re, name);
    has(new RegExp(`쓴 날부터 ${KEEP_DAYS.waiting}일`));
    has(new RegExp(`가린 글(?:은|:) 길어도 ${KEEP_DAYS.held}일`));
    has(new RegExp(`길어도 ${KEEP_DAYS.shown / 365}년`));
    has(new RegExp(`${KEEP_DAYS.log}일`));
    has(/처리한 기록.*글 번호, 어느 도구인지, 무엇을 했는지.*글의 내용은 적지 않습니다/); // mod_log 표의 칸(voice_id, slug, act, why, at)
  }
  assert.equal(AUTO_HOLD_REPORTS, 3);
  assert.match(docs['voices-policy'], /서로 다른 곳에서 세 번 신고/);
});

test('실제 글: 처음 온 분이 막혔던 곳을 풀어 둡니다(검은 창 여는 법, 스킬에 드는 돈, Claude Code)', () => {
  const made = guidePages(ctxFor(realContentRoot()));
  const terminal = byPath(made, '/guide/terminal/').html;
  assert.match(terminal, /<h2 id="open">여는 법<\/h2>/, '따라 하기의 링크(#open)가 가리키는 곳');
  for (const word of ['PowerShell', '돋보기', 'Ctrl+V', 'Command+V', 'Enter', '창을 닫습니다']) assert.ok(terminal.includes(word), word);
  const skill = byPath(made, '/guide/claude-skill/').html;
  assert.match(skill, /<h2 id="claude-code">/, '준비물 딱지의 링크(#claude-code)가 가리키는 곳');
  assert.match(skill, /유료 요금제에서 코드 실행을 켜야 합니다\(2026년 12월 27일 Claude의 안내에서 확인\)\. 무료 계정으로는 올릴 수 없습니다\./);
  assert.ok(!skill.includes('이 글에는 적지 않습니다'), '판정 규칙 화면과 어긋나지 않게');
});

test('설정: 이용 조건 한 줄 풀이가 나눌 때 지킬 것을 빠뜨리지 않습니다', () => {
  const { plain } = testConfig().licenses;
  for (const id of ['MIT', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'GPL-2.0', 'GPL-3.0', 'AGPL-3.0', 'LGPL-3.0']) {
    assert.match(plain[id], /저작권 표시/, id);
    assert.match(plain[id], /이용 조건 글/, id);
  }
  assert.match(plain['BSD-3-Clause'], /홍보에 쓰면 안 됩니다/);
  assert.match(plain['Apache-2.0'], /고쳤으면 고쳤다고 밝혀야/);
  assert.match(plain['Apache-2.0'], /NOTICE/);
  for (const id of ['CC-BY-4.0', 'CC-BY-SA-4.0']) assert.match(plain[id], /이용 조건 링크, 고쳤는지를 밝히면/, id);
  for (const id of ['GPL-3.0', 'AGPL-3.0', 'CC-BY-SA-4.0']) assert.match(plain[id], /같은 조건으로 나눠야/, id);
  assert.match(plain.none, /허락이 없는 상태/);
  assert.ok(!plain.none.includes('알 수 없습니다'));
});

test('실제 글: 화면마다 뼈대가 맞습니다(제목 하나, id 겹침 없음, 링크·이름표가 가리키는 곳이 있음)', async () => {
  for (const opt of [{}, { drafts: true }, { site: VOICES_ON }, { site: { launched: true, contactEmail: 'op@example.com', feedbackFormUrl: 'https://forms.example/x', operatorName: '운영자' } }]) {
    const ctx = ctxFor(realContentRoot(), opt);
    const made = [...staticPages(ctx), ...guidePages(ctx), ...(await rulesPages(ctx))];
    const withVoices = opt.drafts || opt.site === VOICES_ON;
    assert.equal(made.length, 4 + (withVoices ? 1 : 0) + 1 + loadGuides(ctx).length + 1);
    assert.equal(!!byPath(made, '/voices-policy/'), !!withVoices);
    const siteOpen = ctx.config.site.launched === true && !ctx.mode.drafts;
    for (const p of made) {
      const where = `${p.path}${opt.drafts ? ' (미리보기)' : ''}`;
      const tree = parse(p.html);
      assert.equal(tree.querySelectorAll('h1').length, 1, `${where}: h1 은 하나`);
      const ids = tree.querySelectorAll('[id]').map((el) => el.getAttribute('id'));
      assert.equal(new Set(ids).size, ids.length, `${where}: 같은 id 가 두 번 나오면 안 됩니다`);
      for (const el of tree.querySelectorAll('[aria-labelledby]')) {
        assert.ok(ids.includes(el.getAttribute('aria-labelledby')), `${where}: 이름표 ${el.getAttribute('aria-labelledby')}`);
      }
      for (const a of tree.querySelectorAll('main a')) {
        const href = a.getAttribute('href');
        assert.ok(href, `${where}: 링크에는 주소가 있어야 합니다`);
        if (href.startsWith('#')) assert.ok(ids.includes(href.slice(1)), `${where}: ${href} 가 가리키는 곳`);
        else if (/^https?:/.test(href)) assert.equal(a.getAttribute('rel'), 'noopener noreferrer', `${where}: 바깥 링크 ${href}`);
        else assert.match(href, /^(\/(?!\/)|mailto:)/, `${where}: ${href}`);
      }
      assert.equal(tree.querySelectorAll('img, iframe, object, embed, form:not(.site-search)').length, 0, `${where}: 바깥 그림·틀·폼 없음`);
      for (const s of tree.querySelectorAll('script')) assert.match(s.getAttribute('src') || '', /^\/assets\//, `${where}: 스크립트는 우리 파일만`);
      assert.ok(!p.html.includes('ad-slot'), `${where}: 광고 자리 없음`);
      assert.ok(!/\{\{[a-z-]+\}\}/.test(visibleText(p.html)), `${where}: 자리 표시가 글자로 남으면 안 됩니다`);
      assert.match(p.html, /<link rel="stylesheet" href="\/assets\/prose\.css">/);
      for (const tag of ['section', 'article', 'div', 'ul', 'ol', 'li', 'p', 'a', 'span', 'details', 'summary', 'nav', 'h2', 'h3', 'dl', 'dt', 'dd']) {
        const opened = (p.html.match(new RegExp(`<${tag}[\\s>]`, 'g')) || []).length;
        const closed = (p.html.match(new RegExp(`</${tag}>`, 'g')) || []).length;
        assert.equal(opened, closed, `${where}: <${tag}> 여닫는 수`);
      }
      // 운영자가 확인한 글(indexable)이고 출시 뒤 보통 빌드일 때만 검색에 열립니다.
      assert.equal(hasNoindex(p.html), !(p.indexable && siteOpen), `${where}: noindex`);
      if (p.path !== '/guide/' && p.path !== '/rules/') {
        assert.equal(p.html.includes('<span class="tag tag-draft">운영자 확인 전 초안</span>'), !p.indexable, `${where}: 확인 전 표시`);
      }
    }
    // 쉬운 정도와 이용 조건은 설정의 글 그대로
    const ease = byPath(made, '/guide/ease-levels/').html;
    for (const level of ctx.config.ease.levels) assert.ok(ease.includes(level.meaning), `쉬운 정도 뜻: ${level.id}`);
    assert.match(ease, /쉬운 정도일 뿐, 안전 표시가 아닙니다/);
    assert.ok(byPath(made, '/guide/license/').html.includes(ctx.config.licenses.plain['Apache-2.0']));
    assert.match(byPath(made, '/contact/').html, /<h2 id="takedown">/);
    if (opt.site?.contactEmail) {
      assert.match(byPath(made, '/privacy/').html, /<dd>운영자<\/dd>/);
      assert.ok(!byPath(made, '/contact/').html.includes('연락처 준비 중'));
    } else {
      assert.match(byPath(made, '/privacy/').html, /운영자 표시 준비 중/);
      assert.match(byPath(made, '/contact/').html, /연락처 준비 중/);
    }
  }
});

// ---------- 빌드 전체에 끼워 넣었을 때 ----------

/** 첫 화면 + 이 세 모듈만 있는 임시 화면 폴더(다른 사람의 화면 모듈과 섞이지 않게) */
function pagesDirOfMine() {
  const dir = makeTmp('tk-pages-');
  tmps.push(dir);
  const link = (file) => `export { pages } from ${JSON.stringify(pathToFileURL(file).href)};\n`;
  fs.writeFileSync(path.join(dir, 'home.mjs'), link(path.join(pagesFixture('pages-home'), 'home.mjs')));
  for (const name of ['static', 'guide', 'rules']) fs.writeFileSync(path.join(dir, `${name}.mjs`), link(path.join(HERE, `${name}.mjs`)));
  return dir;
}

test('빌드: 출시 전에는 모두 noindex 이고, 겉틀의 링크가 끊기지 않습니다', async () => {
  const out = makeTmp('tk-out-');
  tmps.push(out);
  const result = await build({ root: realContentRoot(), outDir: path.join(out, 'dist'), pagesDir: pagesDirOfMine(), config: testConfig(BASE_SITE), now: NOW });
  const files = readTree(path.join(out, 'dist'));
  for (const name of ['about', 'review-policy', 'privacy', 'contact', 'rules', 'guide', ...GUIDE_NAMES.map((n) => `guide/${n}`)]) {
    assert.ok(`${name}/index.html` in files, `${name}/index.html 이 있어야 합니다`);
    assert.ok(hasNoindex(files[`${name}/index.html`]), `${name} 은 noindex`);
  }
  assert.ok('assets/prose.css' in files);
  assert.ok(!Object.keys(files).some((f) => f.endsWith('.test.mjs')));
  assert.ok(!files['sitemap.xml'].includes('<url>'));
  const missing = result.warnings.find((w) => w.includes('아직 만들어지지 않은 화면')) || '';
  for (const p of ['/about/', '/review-policy/', '/privacy/', '/contact/', '/rules/', '/guide/']) {
    assert.ok(!missing.includes(p), `${p} 로 가는 링크가 끊겼습니다`);
  }
});

test('빌드: 출시 뒤에는 운영자가 확인한 글만 사이트맵에 들어갑니다', async () => {
  const root = makeRoot({
    'content/pages/about.md': doc('소개 본문', { title: '소개', status: STATUS_CONFIRMED, updated: '2026-12-20' }),
    'content/pages/privacy.md': doc('방침 본문', { title: '개인정보처리방침', status: STATUS_DRAFT }),
    'content/guides/github.md': doc('안내 본문', { title: '깃허브', status: STATUS_CONFIRMED }),
    'content/guides/terminal.md': doc('안내 본문', { title: '검은 창', status: STATUS_DRAFT }),
  });
  const out = makeTmp('tk-out-');
  tmps.push(out);
  await build({
    root,
    outDir: path.join(out, 'dist'),
    pagesDir: pagesDirOfMine(),
    config: testConfig({ ...BASE_SITE, launched: true }),
    base: 'https://example.test',
    now: NOW,
  });
  const files = readTree(path.join(out, 'dist'));
  const locs = [...files['sitemap.xml'].matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).sort();
  assert.deepEqual(locs, ['https://example.test/about/', 'https://example.test/guide/github/']);
  assert.match(files['sitemap.xml'], /<loc>https:\/\/example\.test\/about\/<\/loc><lastmod>2026-12-20<\/lastmod>/);
  assert.ok(!hasNoindex(files['about/index.html']));
  assert.ok(!hasNoindex(files['guide/github/index.html']));
  for (const name of ['privacy', 'contact', 'review-policy', 'rules', 'guide', 'guide/terminal']) {
    assert.ok(hasNoindex(files[`${name}/index.html`]), `${name} 은 noindex`);
  }
});
