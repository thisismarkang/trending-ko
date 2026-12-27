// 업무 주제로 찾은 도구(/topics/)와 첫 화면의 그 구역 시험. 가짜 자료를 임시 폴더에 복사해서 씁니다.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'node-html-parser';
import { build } from '../build.mjs';
import { loadSiteData, expandedRows, isExpanded, trackedCount } from '../lib/data.mjs';
import { testConfig, makeTmp, removeTmp, copyFixture, readTree } from '../fixtures/helpers.mjs';
import { pages as topicPages, topicGroups } from './topics.mjs';
import { pages as homePages } from './home.mjs';
import { pages as easyPages } from './easy.mjs';
import { pages as toolPages } from './tool.mjs';

const NOW = new Date('2026-12-27T01:00:00Z');
const tmps = [];
after(() => tmps.forEach(removeTmp));

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const writeJson = (f, o) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, typeof o === 'string' ? o : JSON.stringify(o));
};
const load = (root, { site, drafts = false } = {}) => loadSiteData({ root, config: testConfig(site), drafts, now: NOW });
const html = (list, p) => list.find((x) => x.path === p)?.html;

/** 넓혀 더한 저장소 n개를 넣은 임시 자료. topics: 차례로 붙일 주제 */
function rootWith(rows, { latest } = {}) {
  const root = copyFixture();
  tmps.push(root);
  const repoBase = readJson(path.join(root, 'data', 'repos', 'acme--post-writer.json'));
  const toolBase = readJson(path.join(root, 'content', 'tools', 'acme--post-writer.json'));
  const items = [];
  for (const r of rows) {
    const slug = `wide--${r.id}`;
    const expand = { topic: r.topic, label: r.label, addedAt: '2026-12-27' };
    items.push({ slug, ...expand });
    writeJson(path.join(root, 'data', 'repos', `${slug}.json`), {
      ...repoBase, slug, fullName: `wide/${r.id}`, url: `https://github.com/wide/${r.id}`, starsTotal: 32000, expand,
      trending: { firstSeen: null, lastSeen: null, daysSeen: 0, streak: 0 }, ...(r.gone ? { status: { exists: false } } : {}),
    });
    if (r.text !== false) writeJson(path.join(root, 'content', 'tools', `${slug}.json`), { ...toolBase, slug, fullName: `wide/${r.id}`, koName: `도구 ${r.id}` });
  }
  writeJson(path.join(root, 'data', 'expand', 'latest.json'), latest ?? { date: '2026-12-27', items });
  return root;
}

const PDF = { topic: 'pdf', label: 'PDF 편집·전자서명' };
const HWP = { topic: 'hwp', label: '한글(HWP) 문서' };

test('첫 넓히기 전(파일 없음): 화면도, 첫 화면의 구역과 링크도 없습니다', () => {
  const root = copyFixture();
  tmps.push(root);
  const ctx = load(root);
  assert.deepEqual(ctx.expand, []);
  assert.deepEqual(ctx.warnings.filter((w) => w.includes('expand')), []);
  assert.deepEqual(topicPages(ctx), []);
  assert.ok(!html(homePages(ctx), '/').includes('/topics/'));
});

test('주제별로 묶고, 글이 없거나 사라진 저장소는 뺍니다', () => {
  const root = rootWith([{ id: 'a', ...PDF }, { id: 'b', ...HWP }, { id: 'c', ...PDF }, { id: 'no-text', ...PDF, text: false }, { id: 'gone', ...PDF, gone: true }]);
  const ctx = load(root);
  assert.deepEqual(expandedRows(ctx).map((r) => r.slug), ['wide--a', 'wide--b', 'wide--c']);
  assert.deepEqual(topicGroups(ctx).map((g) => [g.topic, g.rows.length]), [['hwp', 1], ['pdf', 2]], '설정에 적힌 주제 순서');
  const doc = parse(html(topicPages(ctx), '/topics/'));
  assert.equal(doc.querySelectorAll('h1').length, 1);
  assert.deepEqual(doc.querySelectorAll('.topic-nav a').map((a) => [a.getAttribute('href'), a.text]), [['#topic-hwp', '한글(HWP) 문서 1'], ['#topic-pdf', 'PDF 편집·전자서명 2']]);
  for (const a of doc.querySelectorAll('.topic-nav a')) assert.ok(doc.querySelector(a.getAttribute('href')), '가리키는 구역이 있습니다');
  assert.deepEqual(doc.querySelectorAll('#topic-pdf .tool-row__name').map((e) => e.text), ['도구 a', '도구 c']);
  assert.equal(doc.querySelector('.tool-row__stat').text, '전체 별 3.2만');
  assert.equal(doc.querySelector('.tool-row__rank'), null, '순위를 적지 않습니다');
  assert.match(doc.querySelector('main').text, /순위가 아니고, 좋다거나 안전하다는 뜻도 아닙니다/);
});

test('첫 화면: 새로 더한 것 6개까지 주제 이름과 함께 보이고, 오늘 목록의 거르기와 섞이지 않습니다', () => {
  const root = rootWith(Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, ...(i % 2 ? HWP : PDF) })));
  const home = html(homePages(load(root)), '/');
  const doc = parse(home);
  const rows = doc.querySelectorAll('.topics .tool-row');
  assert.deepEqual(rows.map((r) => r.querySelector('.tool-row__name').text), ['도구 t0', '도구 t1', '도구 t2', '도구 t3', '도구 t4', '도구 t5']);
  assert.equal(rows[0].querySelector('.tool-row__cat').text, '[PDF 편집·전자서명]');
  assert.ok(rows.every((r) => !r.hasAttribute('data-item')));
  assert.equal(doc.querySelectorAll('#today-all [data-item]').length, 5);
  assert.equal(doc.querySelector('.topics .row-more').getAttribute('href'), '/topics/');
  assert.ok(home.indexOf('class="topics"') < home.indexOf('오늘은 여기까지입니다'));
});

test('오늘 Trending 에 오른 것은 첫 화면에서 두 번 나오지 않습니다', () => {
  const root = rootWith([], { latest: { date: '2026-12-27', items: [{ slug: 'acme--sheet-helper', ...PDF, addedAt: '2026-12-20' }] } });
  const ctx = load(root);
  assert.equal(expandedRows(ctx).length, 1);
  assert.ok(!html(homePages(ctx), '/').includes('class="topics"'));
  assert.match(html(topicPages(ctx), '/topics/'), /오늘 별 <\/span>\+1,280/);
});

test('깨진 파일과 이상한 줄은 알리고 빼며, 사이트는 만들어집니다', () => {
  const broken = load(rootWith([], { latest: '{ 깨짐' }));
  assert.deepEqual(broken.expand, []);
  assert.ok(broken.warnings.some((w) => w.includes('data/expand/latest.json')));
  const odd = load(rootWith([{ id: 'a', ...PDF }], { latest: { date: '2026-12-27', items: [null, { slug: '../x', ...PDF }, { slug: 'wide--a', topic: '"><b', label: 'x' }, { slug: 'wide--a', topic: 'pdf', label: '<img src=x onerror=alert(1)>', addedAt: '2026-12-27' }, { slug: 'wide--a', ...PDF }] } }));
  assert.equal(odd.expand.length, 1, '같은 저장소는 한 번만');
  assert.equal(odd.warnings.filter((w) => w.includes('모양이 맞지 않는')).length, 3);
  for (const text of [html(homePages(odd), '/'), html(topicPages(odd), '/topics/')]) {
    assert.ok(text.includes('&lt;img src=x onerror=alert(1)&gt;') && !text.includes('<img src=x'));
  }
});

test('넓혀 더한 도구인지 가리고, 다른 화면에도 사실대로 적습니다', () => {
  const root = rootWith([{ id: 'a', ...PDF }]);
  const ctx = load(root);
  const a = ctx.tools.get('wide--a');
  assert.equal(isExpanded(a), true);
  assert.equal(isExpanded(ctx.tools.get('acme--sheet-helper')), false);
  assert.equal(isExpanded({ ...a, trending: { daysSeen: 1 } }), false, 'Trending 에 오른 뒤에는 Trending 도구로 다룹니다');
  assert.equal(trackedCount({ ...ctx, rankings: null }), trackedCount({ ...load(rootWith([])), rankings: null }), '순위의 견준 수에는 넣지 않습니다');
  assert.match(html(toolPages(ctx), '/tool/wide--a/'), /Trending이 아니라 업무 주제로 찾은 도구입니다: PDF 편집·전자서명/);
  assert.ok(!html(toolPages(ctx), '/tool/acme--sheet-helper/').includes('업무 주제로 찾은'));
  const easyTitle = (c) => /id="easy-tracked-title"[^>]*>([^<]*)/.exec(html(easyPages(c), '/easy/'))?.[1].trim();
  assert.equal(easyTitle(ctx), '업무 주제로 찾은 것', '넓힌 것뿐이면 전에 뜬 것이라고 적지 않습니다');
  const old = ctx.tools.get('acme--sheet-helper');
  const mixed = { ...ctx, tools: new Map([...ctx.tools, ['acme--old', { ...old, slug: 'acme--old', today: null }]]) };
  assert.equal(easyTitle(mixed), '전에 뜬 것과 업무 주제로 찾은 것');
});

test('검색에는 출시 뒤, 승인된 글이 5개 이상일 때만 엽니다', () => {
  const five = Array.from({ length: 5 }, (_, i) => ({ id: `t${i}`, ...PDF }));
  const open = (rows, opt) => topicPages(load(rootWith(rows), opt))[0].indexable;
  assert.equal(open(five, { site: { launched: true } }), true);
  assert.equal(open(five.slice(0, 4), { site: { launched: true } }), false);
  assert.equal(open(five, { site: { launched: false } }), false);
});

test('빌드: 끊긴 링크가 없고, 바닥글의 의견 약속 링크는 그 화면이 있을 때만 나옵니다', async () => {
  const root = rootWith([{ id: 'a', ...PDF }, { id: 'b', ...HWP }]);
  const run = async (opt) => {
    const outDir = path.join(makeTmp(), 'dist');
    tmps.push(path.dirname(outDir));
    const result = await build({ root, outDir, now: NOW, base: 'https://example.test', config: testConfig(opt.site), drafts: !!opt.drafts });
    return { result, files: readTree(outDir) };
  };
  const off = await run({ site: { launched: true, voices: { enabled: false, turnstileSiteKey: '' } } });
  assert.ok('topics/index.html' in off.files);
  assert.ok(!off.result.warnings.some((w) => w.includes('/topics/') || w.includes('/voices-policy/')), off.result.warnings.join(' / '));
  assert.ok(!Object.values(off.files).some((t) => t.includes('href="/voices-policy/"')));
  for (const opt of [{ site: { launched: true, voices: { enabled: true, turnstileSiteKey: '' } } }, { drafts: true }]) {
    const on = await run(opt);
    assert.ok('voices-policy/index.html' in on.files);
    assert.match(on.files['index.html'], /<li><a href="\/voices-policy\/">의견 남기기 약속<\/a><\/li><li><a href="\/privacy\/">/);
  }
});
