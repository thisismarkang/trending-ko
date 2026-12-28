// build/build.mjs 와 첫 화면(build/pages/home.mjs) 시험.
// 가짜 자료(build/fixtures/site)로 임시 폴더(os.tmpdir 아래)에 사이트를 만들어 확인합니다.
// 실제 data/, content/, dist/ 는 건드리지 않습니다.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'node-html-parser';
import { build, BuildError, fileForPath, main } from './build.mjs';
import { FIXTURE_ROOT, pagesFixture, testConfig, makeTmp, removeTmp, readTree, copyFixture } from './fixtures/helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE_ROOT = path.resolve(HERE, '..');
const NOW = new Date('2026-12-27T01:00:00Z');
const DRAFT_MARK = '초안표식ZZZ';
const tmps = [];
after(() => tmps.forEach(removeTmp));

function newOut() {
  const dir = makeTmp();
  tmps.push(dir);
  return path.join(dir, 'dist');
}

async function buildFixture(opt = {}) {
  const outDir = opt.outDir || newOut();
  const result = await build({
    root: opt.root || FIXTURE_ROOT,
    outDir,
    pagesDir: opt.pagesDir || pagesFixture('pages-home'),
    config: testConfig(opt.site),
    drafts: !!opt.drafts,
    base: opt.base || '',
    now: NOW,
  });
  return { result, outDir, files: readTree(outDir) };
}

const htmlFiles = (files) => Object.entries(files).filter(([name]) => name.endsWith('.html'));
const hasNoindex = (text) => /<meta name="robots" content="noindex/.test(text);

/** 어느 빌드에서나 지켜야 하는 것: 바깥 글은 글자로만, 바깥 스크립트·그림 없음 */
function assertSafeOutput(files) {
  for (const [name, text] of Object.entries(files)) {
    if (!/\.(html|svg|xml)$/.test(name)) continue;
    assert.ok(!text.includes('<script>alert'), `${name}: 바깥 글의 <script> 가 태그로 들어갔습니다`);
    assert.ok(!/<img[^>]*onerror/i.test(text), `${name}: 바깥 글의 <img> 가 태그로 들어갔습니다`);
  }
  for (const [name, text] of htmlFiles(files)) {
    for (const m of text.matchAll(/<script\b([^>]*)>/g)) {
      assert.match(m[1], /\ssrc="\/assets\/[^"]+"/, `${name}: 스크립트는 /assets/ 의 우리 파일만 씁니다`);
    }
    assert.ok(!/\s(?:src|srcset)="(?:https?:)?\/\//.test(text), `${name}: 바깥 그림·스크립트를 부르면 안 됩니다`);
    for (const m of text.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)) {
      assert.match(m[0], /href="\/assets\//, `${name}: 꾸밈 파일은 /assets/ 의 우리 파일만 씁니다`);
    }
  }
}

test('주소를 파일 경로로 바꿉니다', () => {
  assert.equal(fileForPath('/'), 'index.html');
  assert.equal(fileForPath('/tool/a--b/'), 'tool/a--b/index.html');
  assert.equal(fileForPath('/rank'), 'rank/index.html');
  assert.equal(fileForPath('/404.html'), '404.html');
  assert.equal(fileForPath('/feed.xml'), 'feed.xml');
  assert.equal(fileForPath('/note.txt'), 'note.txt');
  for (const bad of ['', 'a/', '/../x/', '/a/./b/', '/a b/', '/a\\b/', '//evil.example/', null]) {
    assert.throws(() => fileForPath(bad), /화면 주소/);
  }
});

test('보통 빌드(출시 전): 화면이 만들어지고, 모두 noindex 이고, 사이트맵이 비어 있습니다', async () => {
  const { result, files } = await buildFixture();
  assert.equal(result.ok, true);
  assert.equal(result.summary, '화면 2개를 만들었습니다(검색에 여는 화면 0개).');
  for (const name of ['index.html', '404.html', 'assets/base.css', 'assets/app.js', 'favicon.svg', 'sitemap.xml', 'robots.txt', 'rss.xml']) {
    assert.ok(name in files, `${name} 이 있어야 합니다`);
  }
  assert.ok(htmlFiles(files).length >= 2);
  for (const [name, text] of htmlFiles(files)) assert.ok(hasNoindex(text), `${name} 은 noindex 여야 합니다`);
  assert.ok(!files['sitemap.xml'].includes('<url>'));
  assert.equal(files['robots.txt'], 'User-agent: *\nDisallow: /\n');
  assertSafeOutput(files);
});

test('보통 빌드: 초안 글이 한 글자도 나오지 않습니다', async () => {
  const { files } = await buildFixture();
  for (const [name, text] of Object.entries(files)) {
    assert.ok(!text.includes(DRAFT_MARK), `${name} 에 초안 글이 있습니다`);
    assert.ok(!text.includes('newbie--draft-tool') || !text.includes('긴 문서 요약기'), `${name} 에 초안 이름이 있습니다`);
  }
  for (const [name, text] of htmlFiles(files)) {
    assert.ok(!text.includes('검수 전 초안'), `${name} 에 초안 표시가 있습니다`);
    assert.ok(!text.includes('미리보기:'), `${name} 에 미리보기 띠가 있습니다`);
    assert.ok(!text.includes('가칭'), `${name} 에 "가칭"이 있습니다`);
  }
});

test('보통 빌드: 바깥 글에 넣은 태그는 글자로만 나옵니다', async () => {
  const { files } = await buildFixture();
  const home = files['index.html'];
  assert.match(home, /&lt;script&gt;alert\(&quot;xss-core&quot;\)&lt;\/script&gt;/);
  assert.match(home, /&quot;&gt;&lt;img src=x onerror=alert\(&quot;xss-ghost&quot;\)&gt;/);
  assert.match(home, /홍보 글 초안 도우미 &lt;img src=x onerror=alert\(&quot;xss-koname&quot;\)&gt;/);
  assert.match(home, /&lt;i&gt;이유&lt;\/i&gt;에 태그가 있어도 글자로만 나옵니다\./);
  assert.match(files['share/acme--post-writer.svg'], /&lt;img src=x/);
  assert.match(files['rss.xml'], /<title>홍보 글 초안 도우미 &lt;img src=x onerror=alert\(&quot;xss-koname&quot;\)&gt;<\/title>/);
  assertSafeOutput(files);
});

test('첫 화면: 설계서 3.2의 순서대로 들어 있습니다', async () => {
  const { files } = await buildFixture();
  const home = files['index.html'];
  const order = [
    '<header class="site-header">',
    '<form class="site-search" action="/search/" method="get" role="search">',
    '<nav class="site-nav" aria-label="위쪽 메뉴">',
    '<h1 class="sr-only">오늘 뜬 도구, 내 일에 쓸 수 있을까?</h1>',
    '오늘의 베스트</h2>',
    '운영자가 직접 고른 것(12월 27일) 먼저, 나머지는 쉬운 설명이 있는 도구 가운데 오늘 별이 많은 순(개발자용·확인 중 제외). 좋다는 뜻은 아닙니다.',
    '<ul class="best__list">',
    '<section class="board" id="today-all"',
    '오늘 뜬 도구</span> <span class="count" data-list-count>5</span>',
    '12월 27일 (일) 오전 5:41에 모음',
    'aria-label="직무로 걸러 보기(두 가지까지)"',
    'aria-label="쉬운 정도로 걸러 보기"',
    '돈 내지 않고 되는 것만',
    '<span>순위</span><span>제목</span><span>쉬운 정도</span><span>오늘 별</span>',
    '<p class="board__notice"><a href="/guide/">',
    '<ol class="list"><li class="row tool-row" data-item',
    '쉬운 정도일 뿐, 안전 표시가 아닙니다',
    '오늘은 여기까지입니다.',
    '어제 것 보기',
    '<aside class="two-col__side"',
    '기간별 순위',
    '상황별 모음',
    '직무별로 모아 보기',
    '<footer class="site-footer">',
    '<nav class="tabbar"',
  ];
  let at = -1;
  for (const mark of order) {
    const next = home.indexOf(mark, at + 1);
    assert.ok(next > at, `"${mark}" 가 순서대로 나와야 합니다`);
    at = next;
  }
  assert.match(home, /<a href="\/" aria-current="page">오늘<\/a>/);
  // 쉬운 정도 탭: 전체와 다섯 단계, 개수
  const ease = home.match(/<div class="ease-pick"[^>]*>[\s\S]*?<\/div>/)[0];
  const jobs = home.match(/<div class="tabs tabs--jobs"[^>]*>[\s\S]*?<\/div>/)[0];
  assert.ok(ease.includes('data-ease-filter=""><span>전체</span> <b>5</b>'));
  for (const id of ['ready', 'prep', 'paste', 'dev', 'unknown']) {
    assert.ok(ease.includes(`data-ease-filter="${id}"><span>${testConfig().easeById[id].tag}</span> <b>1</b>`), `${id}: 이름과 개수`);
  }
  assert.match(home, /쉬운 정도일 뿐, 안전 표시가 아닙니다\. <a href="\/guide\/ease-levels\/">딱지 뜻 보기<\/a>/);
  assert.ok(!home.includes('판정 규칙 보기'), '처음 온 분을 번호가 붙은 규칙 글로 보내지 않습니다');
  // 직무 11개(전체 포함). 스크립트가 없어도 직무별 화면으로 갈 수 있습니다.
  assert.equal((jobs.match(/data-job-chip="/g) || []).length, 11);
  assert.ok(jobs.includes('href="/job/office/" data-job-chip="office"'));
  // 첫 화면은 카드 없이 줄만: 오늘 뜬 전체 5줄(거르기와 개수 세기에 들어가는 것)
  assert.ok(!home.includes('<article class="card tool-card'));
  assert.equal((home.match(/<li class="row tool-row" data-item /g) || []).length, 5);
  assert.match(home, /<a class="btn btn-line" href="\/day\/2026-12-26\/">어제 것 보기<\/a>/);
  // 오늘의 베스트: 운영자가 고른 것 먼저(고른 까닭과 함께). 없는 저장소는 건너뛰고, 거르기와 섞지 않습니다.
  const best = home.match(/<ul class="best__list">[\s\S]*?<\/ul>/)[0];
  const tiles4 = (best.match(/<li class="best__item">/g) || []).length;
  assert.ok(tiles4 >= 2 && tiles4 <= 4);
  assert.equal((best.match(/<svg class="art /g) || []).length, tiles4, '칸마다 그림이 있습니다');
  assert.match(best, /표를 올리기만 하면 되어 처음 써 보기에 쉽습니다\./, '고른 까닭을 적습니다');
  assert.ok(!best.includes('nobody--nothing') && !best.includes('data-item'));
  assert.ok(!home.includes('추천'), '순위나 고른 것을 추천이라고 부르지 않습니다');
  // 상황별 모음: 항목이 없는 모음(회의록·문서 정리)은 감춤
  const tiles = home.match(/<div class="tiles">[\s\S]*?<\/div>/)[0];
  assert.match(tiles, /href="\/collection\/no-terminal\/">검은 창 없이 쓰는 것<small>3개<\/small>/);
  assert.ok(!tiles.includes('meeting-docs'));
  // 순위 요약: 이번 주(일부 기록) 위에서부터, 모르는 저장소는 건너뜀
  const rank = home.match(/<section class="side-box" aria-labelledby="rank-title">[\s\S]*?<\/section>/)[0];
  assert.match(rank, /이 사이트가 지켜보는 도구 6개끼리만 견주었습니다\. GitHub 전체 순위가 아니고, 좋다는 뜻도 아닙니다\./);
  assert.match(rank, /<b>이번 주 순위<\/b> · 12월 26일부터의 기록으로 계산했습니다/);
  assert.equal((rank.match(/class="rank-row__rank"/g) || []).length, 3);
  assert.match(rank, /href="\/rank\/week\/">순위 전체 보기/);
  // 의견 보내기: 주소가 비어 있으면 감춤
  assert.ok(!home.includes('의견 보내기'));
  // 화면 글에 쓰지 않기로 한 말
  const text = home.replace(/<[^>]+>/g, ' ').replaceAll('안전 표시가 아닙니다', '');
  for (const word of ['안전', '검증', '최고', '보장']) assert.ok(!text.includes(word), `화면 글에 "${word}" 가 있습니다`);
});

test('첫 화면: 뼈대 확인(제목 하나, id 겹침 없음, 이름표가 가리키는 곳이 있음, 단추·링크 모양)', async () => {
  for (const opt of [{}, { drafts: true }]) {
    const { files } = await buildFixture(opt);
    const text = files['index.html'];
    const doc = parse(text);
    assert.equal(doc.querySelector('html').getAttribute('lang'), 'ko');
    assert.equal(doc.querySelectorAll('h1').length, 1);
    const ids = doc.querySelectorAll('[id]').map((el) => el.getAttribute('id'));
    assert.equal(new Set(ids).size, ids.length, '같은 id 가 두 번 나오면 안 됩니다');
    for (const el of doc.querySelectorAll('[aria-labelledby]')) assert.ok(ids.includes(el.getAttribute('aria-labelledby')), `이름표 ${el.getAttribute('aria-labelledby')} 가 없습니다`);
    for (const a of doc.querySelectorAll('a')) {
      const href = a.getAttribute('href');
      assert.ok(href, '링크에는 주소가 있어야 합니다');
      if (href.startsWith('#')) assert.ok(ids.includes(href.slice(1)), `${href} 가 가리키는 곳이 없습니다`);
      else assert.match(href, /^\/(?!\/)/, `사이트 안 주소여야 합니다: ${href}`);
    }
    for (const b of doc.querySelectorAll('button').filter((el) => !el.closest('.site-search'))) assert.equal(b.getAttribute('type'), 'button');
    assert.equal(doc.querySelectorAll('img, iframe, object, embed').length, 0);
    // 폼은 우리 찾기 화면으로 가는 검색창 하나뿐입니다.
    assert.deepEqual(doc.querySelectorAll('form').map((el) => [el.getAttribute('action'), el.getAttribute('method')]), [['/search/', 'get']]);
    // 여는 태그와 닫는 태그의 수가 맞는지(반쯤 닫힌 태그가 없는지)
    for (const tag of ['section', 'article', 'div', 'ul', 'ol', 'li', 'p', 'a', 'span', 'details', 'nav', 'h2', 'h3', 'button', 'label']) {
      const open = (text.match(new RegExp(`<${tag}[\\s>]`, 'g')) || []).length;
      const close = (text.match(new RegExp(`</${tag}>`, 'g')) || []).length;
      assert.equal(open, close, `<${tag}> 여닫는 수가 다릅니다`);
    }
  }
});

test('첫 화면: 광고 자리가 없습니다(광고가 켜져 있어도)', async () => {
  const off = await buildFixture();
  for (const [name, text] of htmlFiles(off.files)) assert.ok(!text.includes('ad-slot') && !text.includes('adsbygoogle'), `${name} 에 광고 자리가 있습니다`);
  assert.ok(!('ads.txt' in off.files), '광고가 꺼져 있으면 ads.txt 를 만들지 않습니다');
  assert.ok(!off.files['index.html'].includes('광고가 실립니다'));

  const on = await buildFixture({ site: { launched: true, ads: { enabled: true, publisherId: 'pub-1234567890123456' } } });
  assert.ok(!on.files['index.html'].includes('ad-slot'), '첫 화면에는 광고 자리를 만들지 않습니다');
  assert.equal(on.files['ads.txt'], 'google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0\n');
  assert.match(on.files['index.html'], /이 사이트에는 광고가 실립니다\./);
  assertSafeOutput(on.files);

  const bad = await buildFixture({ site: { launched: true, ads: { enabled: true, publisherId: 'ca-pub-1' } } });
  assert.ok(!('ads.txt' in bad.files));
  assert.ok(bad.result.warnings.some((w) => w.includes('ads.txt')));
});

test('출시 뒤: 승인된 글이 있는 화면만 검색에 열립니다', async () => {
  const { result, files } = await buildFixture({ site: { launched: true }, base: 'https://example.test/', pagesDir: pagesFixture('pages-extra') });
  assert.equal(result.indexable, 3); // 첫 화면 + 승인된 도구 2개
  const locs = [...files['sitemap.xml'].matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).sort();
  assert.deepEqual(locs, ['https://example.test/', 'https://example.test/tool/acme--post-writer/', 'https://example.test/tool/acme--sheet-helper/']);
  assert.match(files['sitemap.xml'], /<loc>https:\/\/example\.test\/tool\/acme--sheet-helper\/<\/loc><lastmod>2026-12-27<\/lastmod>/);
  assert.equal(files['robots.txt'], 'User-agent: *\nAllow: /\n\nSitemap: https://example.test/sitemap.xml\n');
  assert.ok(!hasNoindex(files['index.html']));
  assert.ok(!hasNoindex(files['tool/acme--sheet-helper/index.html']));
  assert.ok(!hasNoindex(files['tool/acme--post-writer/index.html']));
  for (const slug of ['devcorp--core-lib', 'newbie--draft-tool', 'ghost--no-facts', 'oldie--yesterday-only']) {
    assert.ok(hasNoindex(files[`tool/${slug}/index.html`]), `${slug} 는 승인된 글이 없으므로 noindex`);
  }
  assert.ok(hasNoindex(files['404.html']));
  assert.match(files['index.html'], /<link rel="canonical" href="https:\/\/example\.test\/">/);
  assert.equal(files['note.txt'], 'plain text');
  // 광고가 꺼져 있으면 부품을 불러도 광고 자리가 생기지 않습니다.
  for (const [name, text] of htmlFiles(files)) assert.ok(!text.includes('ad-slot'), `${name} 에 광고 자리가 있습니다`);
  // RSS 는 승인된 글만, 최신순
  const rss = files['rss.xml'];
  assert.equal((rss.match(/<item>/g) || []).length, 2);
  assert.ok(rss.indexOf('acme--sheet-helper') < rss.indexOf('acme--post-writer'));
  assertSafeOutput(files);
});

test('출시했는데 사이트 주소가 아직 이 PC 주소이면 알려 줍니다', async () => {
  const local = await buildFixture({ site: { launched: true } });
  assert.ok(local.result.warnings.some((w) => w.includes('이 PC 주소')));
  const real = await buildFixture({ site: { launched: true }, base: 'https://example.test' });
  assert.ok(!real.result.warnings.some((w) => w.includes('이 PC 주소')));
  const before = await buildFixture();
  assert.ok(!before.result.warnings.some((w) => w.includes('이 PC 주소')));
});

test('출시 뒤 광고가 켜지면: 승인된 화면에만 광고 자리가 생깁니다', async () => {
  const { files } = await buildFixture({
    site: { launched: true, ads: { enabled: true, publisherId: 'pub-1234567890123456' } },
    pagesDir: pagesFixture('pages-extra'),
  });
  assert.match(files['tool/acme--sheet-helper/index.html'], /class="ad-slot"/);
  assert.ok(!files['tool/devcorp--core-lib/index.html'].includes('ad-slot'));
  assert.ok(!files['index.html'].includes('ad-slot'));
});

test('출시 뒤에도 승인된 글이 하나도 없으면 첫 화면은 noindex', async () => {
  const root = copyFixture((rel) => rel.startsWith('data/'));
  tmps.push(root);
  const { result, files } = await buildFixture({ root, site: { launched: true } });
  assert.equal(result.indexable, 0);
  assert.ok(hasNoindex(files['index.html']));
  assert.ok(!files['sitemap.xml'].includes('<url>'));
});

test('미리보기 빌드: 띠와 초안 표시가 있고, 출시 뒤여도 모두 noindex', async () => {
  const { result, files } = await buildFixture({ drafts: true, site: { launched: true, nameIsProvisional: true } });
  assert.equal(result.summary, '화면 2개를 만들었습니다(검색에 여는 화면 0개). 미리보기 빌드입니다.');
  const home = files['index.html'];
  assert.match(home, /미리보기: 검수 전 초안이 섞여 있습니다\. 공개 사이트에는 보이지 않습니다/);
  assert.ok(home.includes(DRAFT_MARK));
  assert.match(home, /초안표식ZZZ<\/span><\/span>[\s\S]{0,600}?<span class="tool-row__marks"><span class="tag tag-draft">초안<\/span><\/span>/, '줄마다 초안 표시(제목이 길어도 잘리지 않는 자리)');
  assert.equal((home.match(/<li class="row tool-row is-draft" data-item /g) || []).length, 1);
  assert.match(home, /<span class="tag-mini tag-mini--soft">가칭<\/span>/);
  for (const [name, text] of htmlFiles(files)) {
    assert.ok(hasNoindex(text), `${name} 은 noindex 여야 합니다`);
    assert.ok(text.includes('미리보기:'), `${name} 에 미리보기 띠가 있어야 합니다`);
  }
  assert.ok(!files['sitemap.xml'].includes('<url>'));
  assert.equal(files['robots.txt'], 'User-agent: *\nDisallow: /\n');
  assertSafeOutput(files);
});

test('data/repos 가 비어 있어도 빌드가 되고, 사실만으로 첫 화면이 나옵니다', async () => {
  const root = copyFixture((rel) => rel === 'data/snapshots/2026-12-27.json');
  tmps.push(root);
  const { result, files } = await buildFixture({ root });
  assert.equal(result.ok, true);
  const home = files['index.html'];
  assert.match(home, /<p class="notice">쉬운 정도는 아직 정하지 못했습니다\./);
  assert.ok(!home.includes('data-ease-filter'), '모두 "확인 중"이면 쉬운 정도 탭을 만들지 않습니다');
  assert.equal((home.match(/class="ease-tag ease-tag--unknown"/g) || []).length, 5, '줄마다 "확인 중" 딱지');
  assert.match(home, /기록이 쌓이는 중입니다/);
  assert.equal((home.match(/<li class="row tool-row/g) || []).length, 5);
  assert.match(home, /<span class="tool-row__name">Acme\/sheet-helper<\/span>/);
  assert.ok(!home.includes('best__list'), '글이 있는 것이 없으면 베스트를 만들지 않습니다');
  assert.match(files['404.html'], /<div class="page-head"><h1 class="page-title">화면을 찾을 수 없습니다<\/h1>/);
  assert.ok(!home.includes('상황별 모음'), '항목이 없으면 모음 구역을 감춥니다');
  assert.ok(!home.includes('어제 것 보기'), '어제 기록이 없으면 단추를 감춥니다');
  assert.ok(!home.includes('<article class="card tool-card'));
  assertSafeOutput(files);
});

test('자료가 하나도 없어도 빌드가 됩니다', async () => {
  const root = makeTmp('tk-root-');
  tmps.push(root);
  const { result, files } = await buildFixture({ root });
  assert.equal(result.ok, true);
  assert.match(files['index.html'], /아직 첫 목록을 모으지 못했습니다/);
});

test('어제가 아닌 지난 기록은 날짜로 적고, 오늘 것이 아니면 알립니다', async () => {
  const root = copyFixture((rel) => rel.startsWith('data/snapshots/'));
  tmps.push(root);
  fs.renameSync(path.join(root, 'data', 'snapshots', '2026-12-26.json'), path.join(root, 'data', 'snapshots', '2026-12-20.json'));
  const outDir = newOut();
  await build({ root, outDir, pagesDir: pagesFixture('pages-home'), config: testConfig(), now: new Date('2026-12-28T03:00:00Z') });
  const home = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
  assert.match(home, /href="\/day\/2026-12-20\/">12월 20일 것 보기/);
  assert.match(home, /오늘 목록을 아직 받지 못해 가장 최근 목록을 보여 드립니다/);
});

test('의견 보내기와 영상 링크는 주소가 있을 때만 나옵니다', async () => {
  const { files } = await buildFixture({ site: { feedbackFormUrl: 'https://forms.example/abc', youtubeChannelUrl: 'javascript:alert(1)' } });
  const home = files['index.html'];
  assert.match(home, /의견 보내기/);
  assert.match(home, /<a class="btn btn-line" href="https:\/\/forms\.example\/abc" target="_blank" rel="noopener noreferrer">틀린 곳 알려주기<\/a>/);
  assert.ok(!home.includes('javascript:'), '이상한 주소는 링크로 만들지 않습니다');
  assert.ok(!home.includes('직접 해 본 영상 보기'));
});

test('출시 뒤에는 승인된 도구가 5개 미만인 직무 칩을 내보내지 않습니다', async () => {
  const { files } = await buildFixture({ site: { launched: true } });
  const home = files['index.html'];
  assert.equal((home.match(/data-job-chip="/g) || []).length, 0);
  assert.ok(!home.includes('직무로 걸러 보기'));
  assert.match(home, /돈 내지 않고 되는 것만/);
});

test('첫 화면: 돈 내지 않고 되는 것이 하나도 없으면 스위치 대신 그 사실을 적고, 0개인 칸은 만들지 않습니다', async () => {
  // "바로 쓸 수 있어요"를 운영자가 확인하지 않은 상태로 바꿉니다.
  const root = copyFixture();
  tmps.push(root);
  const file = path.join(root, 'content', 'tools', 'acme--sheet-helper.json');
  const c = JSON.parse(fs.readFileSync(file, 'utf8'));
  c.review.easeConfirmed = false;
  fs.writeFileSync(file, JSON.stringify(c));
  const NONE = '돈을 내지 않고 바로 쓸 수 있다고 확인한 도구는 오늘 없습니다.';

  const { files } = await buildFixture({ root });
  const home = files['index.html'];
  assert.ok(!home.includes('data-free-switch') && !home.includes('data-list-empty="free"'));
  assert.ok(home.includes(`<p class="note">${NONE}</p>`));
  const counts = home.match(/<div class="ease-pick"[^>]*>[\s\S]*?<\/div>/)[0];
  assert.ok(!counts.includes('data-ease-filter="ready"') && !counts.includes('<b>0</b>'));
  assert.match(counts, /data-ease-filter="prep"[\s\S]*?<b>2<\/b>/);
  // 미리보기가 아닌 가짜 자료에는 해당하는 것이 있으므로 이 문장이 없습니다.
  assert.ok(!(await buildFixture()).files['index.html'].includes(NONE));
  // 출시 뒤 직무 줄이 없는 날에도 이 문장은 스크립트 없이 보입니다.
  const open = (await buildFixture({ root, site: { launched: true } })).files['index.html'];
  assert.ok(open.includes(`<p class="note">${NONE}</p>`));
});

test('첫 화면: 같은 뜻의 단추와 문구를 두 번 두지 않습니다', async () => {
  const main = (await buildFixture()).files['index.html'].match(/<main[\s\S]*<\/main>/)[0];
  assert.equal((main.match(/href="\/guide\/"/g) || []).length, 1, '안내로 가는 링크는 목록 맨 위에 한 번');
  assert.equal((main.match(/쉬운 정도일 뿐, 안전 표시가 아닙니다/g) || []).length, 1, '목록 바로 아래에 한 번');
  assert.match(main, /별은 개발자가 누르는 관심 표시입니다\. 순서는 GitHub Trending 화면에 나온 그대로입니다\./);
});

test('화면 모듈 하나가 오류를 내면: 어느 모듈인지 알리고, 있던 dist 는 그대로 둡니다', async () => {
  const outDir = newOut();
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'index.html'), '어제 만든 화면');
  await assert.rejects(
    build({ root: FIXTURE_ROOT, outDir, pagesDir: pagesFixture('pages-broken'), config: testConfig(), now: NOW }),
    (e) => {
      assert.ok(e instanceof BuildError);
      assert.match(e.message, /화면 모듈 build\/fixtures\/pages-broken\/zz-broken\.mjs 에서 오류가 났습니다: 일부러 낸 오류/);
      return true;
    },
  );
  assert.deepEqual(readTree(outDir), { 'index.html': '어제 만든 화면' });
  assert.deepEqual(fs.readdirSync(path.dirname(outDir)), ['dist'], '반쯤 만든 임시 폴더가 남으면 안 됩니다');
});

test('검색 차단 표시가 빠진 화면이 있으면 빌드를 멈춥니다', async () => {
  const outDir = newOut();
  await assert.rejects(
    build({ root: FIXTURE_ROOT, outDir, pagesDir: pagesFixture('pages-no-noindex'), config: testConfig(), now: NOW }),
    /검색 차단 표시\(noindex\)가 없습니다/,
  );
  assert.ok(!fs.existsSync(outDir));
});

test('한 주소를 두 모듈이 만들면 빌드를 멈춥니다', async () => {
  await assert.rejects(
    build({ root: FIXTURE_ROOT, outDir: newOut(), pagesDir: pagesFixture('pages-dup'), config: testConfig(), now: NOW }),
    /한 주소는 한 모듈만 만듭니다/,
  );
});

test('다시 만들면 dist 를 비우고 새로 채웁니다', async () => {
  const outDir = newOut();
  fs.mkdirSync(path.join(outDir, 'old'), { recursive: true });
  fs.writeFileSync(path.join(outDir, 'old', 'stale.html'), '지난 파일');
  const { files } = await buildFixture({ outDir });
  assert.ok(!('old/stale.html' in files));
  assert.ok('index.html' in files);
  assert.deepEqual(fs.readdirSync(path.dirname(outDir)), ['dist']);
});

test('꾸밈·스크립트 주소에 판 번호가 붙습니다', async () => {
  const { files } = await buildFixture();
  assert.match(files['index.html'], /<link rel="stylesheet" href="\/assets\/base\.css\?v=[0-9a-f]{8}">/);
  assert.match(files['index.html'], /<script src="\/assets\/app\.js\?v=[0-9a-f]{8}" defer><\/script>/);
});

test('아직 없는 화면으로 가는 링크를 알려 줍니다', async () => {
  const { result } = await buildFixture();
  const w = result.warnings.find((x) => x.includes('아직 만들어지지 않은 화면'));
  assert.ok(w);
  assert.ok(!w.includes('/assets/') && !w.includes('/favicon.svg') && !w.includes('/rss.xml') && !w.includes('/share/'));
});

test('명령줄: 모르는 옵션이면 한국어로 알리고 종료 코드 1', () => {
  const r = spawnSync(process.execPath, ['build/build.mjs', '--nope'], { cwd: SITE_ROOT, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /모르는 옵션입니다: --nope/);
});

test('명령줄: 빌드가 실패하면 종료 코드 1 이고, 있던 dist 는 그대로입니다', () => {
  const index = path.join(SITE_ROOT, 'dist', 'index.html');
  const before = fs.existsSync(index) ? fs.statSync(index).mtimeMs : null;
  // 사이트 주소가 틀리면 자료를 읽는 단계에서 멈춥니다(아무 파일도 쓰기 전).
  const r = spawnSync(process.execPath, ['build/build.mjs', '--base=주소아님'], { cwd: SITE_ROOT, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /사이트 주소가 올바르지 않습니다/);
  assert.match(r.stderr, /dist 폴더는 바꾸지 않았습니다/);
  assert.equal(fs.existsSync(index) ? fs.statSync(index).mtimeMs : null, before);
});

test('main 은 { ok, summary } 를 돌려줍니다', async () => {
  const origError = console.error;
  console.error = () => {};
  try {
    const r = await main(['--nope']);
    assert.equal(r.ok, false);
    assert.match(r.summary, /모르는 옵션/);
  } finally {
    console.error = origError;
  }
});

// ---- 사이트 전체(실제 build/pages 의 모든 화면 모듈)에 대한 확인 ----
// 다른 화면 모듈이 더해지면 그 화면들도 같은 규칙을 지키는지 여기서 함께 봅니다.

test('모든 화면 모듈: 출시 전 보통 빌드에서 모두 noindex, 초안 글 없음, 광고 자리 없음', async () => {
  const { files } = await buildFixture({ pagesDir: path.join(HERE, 'pages') });
  for (const [name, text] of htmlFiles(files)) {
    assert.ok(hasNoindex(text), `${name} 은 noindex 여야 합니다`);
    assert.ok(!text.includes('ad-slot') && !text.includes('adsbygoogle'), `${name} 에 광고 자리가 있습니다`);
    assert.ok(!text.includes('미리보기:'), `${name} 에 미리보기 띠가 있습니다`);
  }
  for (const [name, text] of Object.entries(files)) assert.ok(!text.includes(DRAFT_MARK), `${name} 에 초안 글이 있습니다`);
  assert.ok(!files['sitemap.xml'].includes('<url>'));
  assert.ok(!('ads.txt' in files));
  assertSafeOutput(files);
});

test('모든 화면 모듈: 출시 뒤에는 승인된 글이 없는 도구 화면이 사이트맵에 없습니다', async () => {
  const { files } = await buildFixture({ pagesDir: path.join(HERE, 'pages'), site: { launched: true }, base: 'https://example.test' });
  const locs = [...files['sitemap.xml'].matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  for (const slug of ['devcorp--core-lib', 'newbie--draft-tool', 'ghost--no-facts', 'oldie--yesterday-only']) {
    assert.ok(!locs.some((l) => l.includes(`/tool/${slug}/`)), `${slug} 는 사이트맵에 없어야 합니다`);
    const file = files[`tool/${slug}/index.html`];
    if (file) assert.ok(hasNoindex(file), `${slug} 화면은 noindex 여야 합니다`);
  }
  assert.ok(!locs.some((l) => /\/day\//.test(l)), '날짜별 기록은 사이트맵에 넣지 않습니다');
  for (const [name, text] of Object.entries(files)) assert.ok(!text.includes(DRAFT_MARK), `${name} 에 초안 글이 있습니다`);
  assertSafeOutput(files);
});

test('모든 화면 모듈: 미리보기 빌드는 출시 뒤여도 모두 noindex', async () => {
  const { files } = await buildFixture({ pagesDir: path.join(HERE, 'pages'), drafts: true, site: { launched: true } });
  for (const [name, text] of htmlFiles(files)) assert.ok(hasNoindex(text), `${name} 은 noindex 여야 합니다`);
  assert.ok(!files['sitemap.xml'].includes('<url>'));
  assertSafeOutput(files);
});
