// 부품(build/components)과 겉틀(build/lib/layout.mjs), 꾸밈(build/assets/base.css) 시험.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSiteData } from './lib/data.mjs';
import { page, canIndex, assetUrl, PREVIEW_NOTICE } from './lib/layout.mjs';
import {
  html,
  easeBadge,
  easeNote,
  toolCard,
  toolRow,
  shareButtons,
  shareText,
  shareImageSvg,
  sectionTitle,
  emptyState,
  exampleBlock,
  tagList,
  copyButton,
  adSlot,
  rankMove,
  signed,
  compactNum,
  humanDate,
  humanDateTime,
  dotDate,
  ageText,
  wrapText,
} from './components/index.mjs';
import { prereqTags, streakText } from './components/index.mjs';
import { FIXTURE_ROOT, testConfig } from './fixtures/helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NOW = new Date('2026-12-27T01:00:00Z');
const load = (opt = {}) => loadSiteData({ root: FIXTURE_ROOT, config: testConfig(opt.site), drafts: !!opt.drafts, now: NOW, base: opt.base || '' });

test('쉬운 정도 딱지: 글자와 모양이 있고, 모르는 값은 "확인 중"', () => {
  const ctx = load();
  const ready = String(easeBadge('ready', { ctx }));
  assert.match(ready, /class="badge-ease badge-ease--ready"/);
  assert.match(ready, /바로 쓸 수 있어요/);
  assert.match(ready, /<svg class="badge-ease__shape" aria-hidden="true"/);
  assert.match(String(easeBadge('prep', { ctx, short: true })), /준비물 있음/);
  const odd = String(easeBadge('"><script>', { ctx }));
  assert.match(odd, /badge-ease--unknown/);
  assert.match(odd, /확인 중/);
  assert.ok(!odd.includes('<script>'));
  // 다섯 단계의 모양이 서로 다릅니다(색만으로 구분하지 않습니다).
  const shapes = ['ready', 'prep', 'paste', 'dev', 'unknown'].map((id) => String(easeBadge(id, { ctx })).match(/<svg[\s\S]*?<\/svg>/)[0]);
  assert.equal(new Set(shapes).size, 5);
  assert.equal(String(easeNote({ ctx })), '<p class="note ease-note">쉬운 정도일 뿐, 안전 표시가 아닙니다.</p>');
  assert.equal(String(easeNote({ ctx, withGuideLink: true })), '<p class="note ease-note">쉬운 정도일 뿐, 안전 표시가 아닙니다. <a href="/guide/ease-levels/">딱지 뜻 보기</a></p>');
});

test('도구 카드: 승인된 글이 있으면 일곱 가지가 모두 나옵니다', () => {
  const ctx = load();
  const out = String(toolCard(ctx.tools.get('acme--sheet-helper'), { ctx }));
  assert.match(out, /data-item data-slug="acme--sheet-helper" data-ease="ready" data-jobs="office data" data-free="1"/);
  assert.match(out, /바로 쓸 수 있어요/); // 1 딱지
  assert.match(out, /<h3 class="tool-card__title">엑셀 표 정리 도우미<\/h3>/); // 2 한국어 이름
  assert.match(out, /<p class="tool-card__orig">Acme\/sheet-helper<\/p>/); // 2 작은 원래 이름
  assert.match(out, /뒤죽박죽인 표를 올리면/); // 3 무엇을 해 주나
  assert.match(out, /<p class="example__line"><b>지금 하는 방식:<\/b> 거래처마다 다른 양식의 표를 손으로 맞춥니다<\/p><p class="example__line"><b>이 도구를 쓸 때:<\/b> 표를 올리면/); // 3 예시
  assert.match(out, /<b>걸림돌:<\/b> 큰 파일은 나눠서 올려야 합니다/);
  assert.ok(out.includes(`<li class="tag">${ctx.config.prereqById['claude-account'].label}</li>`)); // 4 준비물(글자는 설정의 것 그대로)
  assert.match(out, /오늘 개발자 관심\(별\) \+1,280 · 3일째 뜨는 중/); // 5
  assert.match(out, /href="\/tool\/acme--sheet-helper\/#checks"><span><b>쓰기 전에 확인<\/b> · 확인할 점 1가지/); // 6
  assert.match(out, /운영자가 읽고 승인함 · 2026\.12\.27 · 직접 해 봄/); // 7 검토 상태
  assert.match(out, /class="btn btn-primary" href="\/tool\/acme--sheet-helper\/" aria-label="엑셀 표 정리 도우미 자세히 보기">자세히 보기/);
  assert.match(out, /<summary class="btn btn-line">공유<\/summary>/);
  assert.ok(!out.includes('검수 전 초안'));
});

test('도구 카드: 승인된 글이 없으면 사실만 보여 주고 "설명을 준비하고 있습니다"', () => {
  const ctx = load();
  const out = String(toolCard(ctx.tools.get('devcorp--core-lib'), { ctx }));
  assert.match(out, /설명을 준비하고 있습니다\./);
  assert.match(out, /<h3 class="tool-card__title">DevCorp\/core-lib<\/h3>/);
  assert.match(out, /개발자용/);
  assert.match(out, /코드를 직접 써야 함/);
  assert.match(out, /설명 검토 전입니다/);
  assert.ok(!out.includes('<script>alert'), '원문 설명 속 태그는 글자로만 나와야 합니다');
  assert.match(out, /&lt;script&gt;alert\(&quot;xss-core&quot;\)&lt;\/script&gt;/);
  // 저장소 사실이 아직 없는 것
  const ghost = String(toolCard(ctx.tools.get('ghost--no-facts'), { ctx }));
  assert.match(ghost, /사실을 모으는 중입니다/);
  assert.ok(!ghost.includes('<img src=x'));
  assert.match(ghost, /&lt;img src=x onerror=/);
});

test('도구 카드: 승인된 글도 글자로만 넣습니다', () => {
  const ctx = load();
  const out = String(toolCard(ctx.tools.get('acme--post-writer'), { ctx }));
  assert.ok(!out.includes('<img src=x'));
  assert.match(out, /홍보 글 초안 도우미 &lt;img src=x onerror=alert\(&quot;xss-koname&quot;\)&gt;/);
  assert.match(out, /확인할 점 2가지/);
  assert.ok(!out.includes('not-a-real-prereq'));
});

test('도구 카드: 미리보기에서 초안은 "검수 전 초안" 표시와 함께', () => {
  const ctx = load({ drafts: true });
  const out = String(toolCard(ctx.tools.get('newbie--draft-tool'), { ctx }));
  assert.match(out, /class="card tool-card is-draft"/);
  assert.match(out, /<span class="tag tag-draft">검수 전 초안<\/span>/);
  assert.match(out, /초안표식ZZZ/);
  // 초안 표시는 카드 위 딱지 한 번이면 됩니다(같은 안내를 되풀이하지 않습니다).
  assert.equal(out.match(/검수 전 초안/g).length, 1);
});

test('도구 카드: 직무를 주면 그 직무에 맞는 예시를 먼저 보여 줍니다', () => {
  const ctx = load();
  const tool = ctx.tools.get('acme--sheet-helper');
  // 기본 예시(엑셀·표 정리)는 '자영업' 직무가 아니고, 쓰임새 가운데 '반복 업무 자동화'가 자영업에 맞습니다.
  const solo = String(toolCard(tool, { ctx, jobId: 'solo' }));
  assert.match(solo, /<p class="example__job">자영업·1인 사업<\/p><p class="example__line">매주 받는 표를 같은 순서로 정리하는 일을 맡길 수 있습니다\.<\/p><p class="example__hurdle"><b>걸림돌:<\/b> 큰 파일은 나눠서 올려야 합니다<\/p>/, '직무 예시로 바꿔도 걸림돌은 남습니다');
  const data = String(toolCard(tool, { ctx, jobId: 'data' }));
  assert.match(data, /<p class="example__job">엑셀·데이터<\/p><p class="example__line"><b>지금 하는 방식:<\/b>/);
});

test('준비물 딱지: 어디에서 하는지를 맨 앞에 붙이고, 아직 해 보지 않은 것은 그렇게 적습니다', () => {
  const ctx = load();
  const labels = (tool, opt) => [...String(prereqTags(tool, { ctx, ...opt })).matchAll(/<(?:li|a) class="tag(?: tag--link)?"[^>]*>([^<]*)</g)].map((m) => m[1]);
  const L = (id) => ctx.config.prereqById[id].label;
  const howto = (device) => ({ howto: { device, steps: [{ text: '한 단계' }] } });
  const base = { ease: 'prep', prerequisites: ['terminal', 'install-program'], repo: { ease: { candidateReady: false }, signals: {}, status: {} }, content: null };
  assert.deepEqual(labels(base), [L('terminal'), L('install-program')], '따라 하기가 없으면 어디에서 하는지 적지 않습니다');
  assert.deepEqual(labels({ ...base, content: howto('pc') }), ['PC 필요', L('terminal'), L('install-program')]);
  assert.deepEqual(labels({ ...base, content: howto('any') })[0], '휴대폰으로도 됨');
  assert.deepEqual(labels({ ...base, content: howto('mobile') })[0], '휴대폰으로도 됨');
  // 단계가 비었거나, 따라 하기를 감춘 저장소면 붙이지 않습니다.
  assert.deepEqual(labels({ ...base, content: { howto: { device: 'pc', steps: [] } } })[0], L('terminal'));
  assert.deepEqual(labels({ ...base, content: howto('pc'), repo: { ...base.repo, status: { installGuideHidden: true } } })[0], L('terminal'));

  // 준비물이 하나도 없는 후보
  const candidate = { ease: 'prep', prerequisites: [], content: null, repo: { ease: { candidateReady: true }, signals: { webDemoUrl: 'https://demo.example/' }, status: {} } };
  assert.deepEqual(labels(candidate), ['설치 없이 웹에서 열림 · 운영자가 아직 해 보지 않음']);
  assert.deepEqual(labels({ ...candidate, repo: { ...candidate.repo, signals: { webDemoUrl: 'javascript:alert(1)' } } }), ['운영자가 아직 해 보지 않음']);
  assert.deepEqual(labels({ ...candidate, ease: 'ready' }), [], '운영자가 확인한 뒤에는 적지 않습니다');
  assert.deepEqual(labels({ ...candidate, repo: { ...candidate.repo, ease: { candidateReady: false } } }), []);

  // 상세 화면: 풀이가 있는 딱지만 눌러 볼 수 있습니다.
  const linked = String(prereqTags({ ...base, prerequisites: ['claude-paid', 'api-key', 'ai-access', 'terminal', 'install-program'] }, { ctx, links: true, label: '' }));
  assert.deepEqual([...linked.matchAll(/href="([^"]+)"/g)].map((m) => m[1]), ['/guide/claude-skill/', '/guide/api-key/', '/guide/api-key/', '/guide/terminal/']);
  assert.ok(!String(prereqTags(base, { ctx })).includes('href='), '카드의 딱지는 누르는 것이 아닙니다');
});

test('며칠째인지: 기록을 시작한 날에 본 것은 "처음"이라고 적지 않습니다', () => {
  const tool = (over) => ({ today: { rank: 1 }, trending: { firstSeen: '2026-12-27', streak: 1, ...over } });
  const at = (dates) => ({ dates, todayDate: '2026-12-27' });
  assert.equal(streakText(tool(), { ctx: at(['2026-12-27']) }), '');
  assert.equal(streakText(tool(), { ctx: at(['2026-12-26', '2026-12-27']) }), '이 사이트 목록에 처음 나옴');
  const known = { ...tool(), repo: { expand: { topic: 'pdf', addedAt: '2026-12-20' } } };
  assert.equal(streakText(known, { ctx: at(['2026-12-26', '2026-12-27']) }), '', '업무 주제로 먼저 실렸던 도구는 처음이 아닙니다');
  assert.equal(streakText(tool({ firstSeen: '2026-12-26' }), { ctx: at(['2026-12-26', '2026-12-27']) }), '');
  assert.equal(streakText(tool({ streak: 3 }), { ctx: at(['2026-12-27']) }), '3일째 뜨는 중');
  assert.equal(streakText({ today: null, trending: null }, { ctx: at([]) }), '');
});

test('도구 한 줄: 한국어 한 줄이 있으면 그것, 없으면 원문 설명', () => {
  const ctx = load();
  const ko = String(toolRow(ctx.tools.get('acme--sheet-helper'), { ctx }));
  assert.match(ko, /^<li class="row tool-row" data-item data-slug="acme--sheet-helper"/);
  assert.match(ko, /<span class="tool-row__rank">1<\/span>/);
  assert.match(ko, /<span class="tool-row__thumb"><svg class="art [^>]*aria-hidden="true"/, '작은 그림은 읽어 주지 않습니다');
  // 말머리는 첫 일감(엑셀·표 정리)이 주로 쓰이는 직무입니다. 직무 목록에서 앞에 있다고 '사무'가 되지 않습니다.
  assert.match(ko, /<span class="tool-row__cat">\[엑셀\]<\/span> <span class="tool-row__name">엑셀 표 정리 도우미<\/span><\/span> <span class="tool-row__orig">Acme\/sheet-helper<\/span>/);
  const headed = String(toolRow({ ...ctx.tools.get('acme--sheet-helper'), headline: '거래처마다 다른 표를 <한 양식>으로 맞춥니다' }, { ctx }));
  assert.match(headed, /<span class="tool-row__name">거래처마다 다른 표를 &lt;한 양식&gt;으로 맞춥니다<\/span>/, '쓰임새 제목이 있으면 그것');
  assert.match(ko, /<span class="tool-row__stat"><span class="tool-row__stat-label">오늘 별 <\/span>\+1,280<\/span>/, '숫자에는 무엇을 센 것인지 적습니다');
  // 쉬운 정도 딱지: 눈에는 짧은 이름, 화면을 읽어 주는 프로그램에는 풀어 쓴 이름
  assert.match(ko, /<span class="ease-tag ease-tag--ready"><span aria-hidden="true">바로 됨<\/span><span class="sr-only">바로 쓸 수 있어요<\/span><\/span>/);
  assert.ok(!ko.includes('tool-row__voices'), '의견이 없으면 개수를 적지 않습니다');
  assert.ok(!ko.includes('Spreadsheet cleanup skills'));
  const orig = String(toolRow(ctx.tools.get('devcorp--core-lib'), { ctx }));
  assert.match(orig, /<span class="tool-row__name">DevCorp\/core-lib<\/span><\/span> <span class="tool-row__orig orig-text">A low-level parsing library\. &lt;script&gt;/);
  assert.ok(!orig.includes('<script>'));
  // 순위와 오른쪽 숫자를 바꿔 넣을 수 있습니다.
  const custom = String(toolRow(ctx.tools.get('oldie--yesterday-only'), { ctx, rank: 7, stat: '이번 주 +300' }));
  assert.match(custom, /<span class="tool-row__rank">7<\/span>/);
  assert.match(custom, /이번 주 \+300/);
  const noRank = String(toolRow(ctx.tools.get('acme--sheet-helper'), { ctx, rank: false }));
  assert.ok(!noRank.includes('tool-row__rank'));
  // 의견이 있으면 개수를 적습니다. 제목 글(잘릴 수 있는 칸) 밖에 두어 늘 보입니다.
  const talked = String(toolRow({ ...ctx.tools.get('acme--sheet-helper'), voices: { voices: 3 } }, { ctx }));
  assert.match(talked, /<span class="tool-row__marks"><span class="tool-row__voices"><span aria-hidden="true">\[3\]<\/span><span class="sr-only">의견 3개<\/span><\/span>/);
  const apart = String(toolRow(ctx.tools.get('acme--sheet-helper'), { ctx, job: '<b>주제</b>', item: false }));
  assert.ok(!apart.includes('data-item') && !apart.includes('data-slug'), '거르기와 개수 세기에 들어가지 않습니다');
  assert.match(apart, /<span class="tool-row__cat">\[&lt;b&gt;주제&lt;\/b&gt;\]<\/span>/);
});

test('공유 단추: 링크 복사, 소개 문구 복사, 공유창, 그림 저장', () => {
  const ctx = load({ base: 'https://example.test' });
  const tool = ctx.tools.get('acme--sheet-helper');
  const out = String(shareButtons(tool, { ctx }));
  assert.match(out, /data-share-url="https:\/\/example\.test\/tool\/acme--sheet-helper\/"/);
  for (const action of ['native', 'copy-link', 'copy-text', 'save-image']) assert.match(out, new RegExp(`data-share-action="${action}"`));
  assert.match(out, /href="\/share\/acme--sheet-helper\.svg" download="acme--sheet-helper\.svg"/);
  assert.equal(
    shareText(tool, { ctx }),
    '엑셀 표 정리 도우미 (Acme/sheet-helper)\n뒤죽박죽인 표를 올리면 열 이름과 빈칸을 정리해 줍니다.\nhttps://example.test/tool/acme--sheet-helper/',
  );
  assert.equal(shareText(ctx.tools.get('devcorp--core-lib'), { ctx }), 'DevCorp/core-lib\n오늘 개발자 관심(별) +210\nhttps://example.test/tool/devcorp--core-lib/');
  // 바깥 글이 속성 밖으로 새지 않습니다.
  const risky = String(shareButtons(ctx.tools.get('acme--post-writer'), { ctx }));
  assert.ok(!risky.includes('<img src=x'));
});

test('공유용 그림: 바깥 글은 글자 처리하고, 바깥 파일을 부르지 않습니다', () => {
  const ctx = load({ base: 'https://example.test' });
  const svg = shareImageSvg(ctx.tools.get('acme--post-writer'), { ctx });
  assert.match(svg, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="1200" height="630"/);
  assert.ok(!svg.includes('<img'));
  assert.ok(!/<script|<image|<foreignObject|href=/.test(svg));
  assert.match(svg, /example\.test/);
  assert.match(svg, /준비물이 있어요/);
  const plain = shareImageSvg(ctx.tools.get('ghost--no-facts'), { ctx });
  assert.match(plain, /ghost\/no-facts/);
  assert.match(plain, /설명을 준비하고 있습니다/);
});

test('글 줄 나누기', () => {
  assert.deepEqual(wrapText('짧은 글', 10, 2), ['짧은 글']);
  assert.deepEqual(wrapText('가나다라 마바사아 자차카타', 5, 3), ['가나다라', '마바사아', '자차카타']);
  const cut = wrapText('가나다라 마바사아 자차카타 파하', 5, 2);
  assert.equal(cut.length, 2);
  assert.ok(cut[1].endsWith('…'));
  assert.deepEqual(wrapText('가나다라마바사아자차', 4, 5), ['가나다라', '마바사아', '자차']);
  assert.deepEqual(wrapText('', 5, 2), []);
});

test('작은 부품들', () => {
  assert.equal(String(sectionTitle('오늘 뜬 전체', { count: 15, sub: '설명', id: 'x' })), '<div class="section-head"><h2 class="section-title" id="x">오늘 뜬 전체 <span class="count">15</span></h2><p class="section-sub">설명</p></div>');
  assert.equal(String(sectionTitle('<b>', { level: 3 })), '<div class="section-head"><h3 class="section-title">&lt;b&gt;</h3></div>');
  assert.equal(String(emptyState('없습니다 <x>')), '<p class="empty">없습니다 &lt;x&gt;</p>');
  assert.equal(String(emptyState(html`<a href="/rank/">순위</a>`, { attrs: 'data-list-empty hidden' })), '<p class="empty" data-list-empty hidden><a href="/rank/">순위</a></p>');
  assert.equal(String(tagList([])), '');
  assert.match(String(tagList(['유료 요금제', '<i>'], { label: '준비물' })), /<li class="tags__label">준비물<\/li><li class="tag">유료 요금제<\/li><li class="tag">&lt;i&gt;<\/li>/);
  assert.equal(String(tagList([{ label: '열쇠 <b>', href: '/guide/api-key/' }, { label: '그냥', href: '' }])), '<ul class="tags"><li><a class="tag tag--link" href="/guide/api-key/">열쇠 &lt;b&gt;</a></li><li class="tag">그냥</li></ul>');
  assert.equal(String(exampleBlock(null)), '');
  // 글에 "지금은", "이걸 쓰면"이 이미 들어 있어도 두 번 나오지 않습니다.
  const ex = String(exampleBlock({ before: '지금은 손으로 씁니다', after: '이걸 쓰면 초안을 받습니다', hurdle: '' }));
  assert.equal(ex, '<div class="example"><p class="example__line"><b>지금 하는 방식:</b> 손으로 씁니다</p><p class="example__line"><b>이 도구를 쓸 때:</b> 초안을 받습니다</p></div>');
  assert.equal(String(exampleBlock({ text: '한 문장 예시', hurdle: '영어만 됩니다' }, { jobLabel: '교육' })), '<div class="example"><p class="example__job">교육</p><p class="example__line">한 문장 예시</p><p class="example__hurdle"><b>걸림돌:</b> 영어만 됩니다</p></div>');
  assert.equal(String(exampleBlock({ before: ' ', after: '', text: '', hurdle: '걸림돌만' })), '');
  assert.ok(!ex.includes('걸림돌'));
  assert.match(String(copyButton('a"b', { label: '주소 복사' })), /data-copy="a&quot;b" hidden data-js-show>주소 복사<\/button>/);
});

test('순위 변동 표시', () => {
  assert.match(String(rankMove({ move: 'new', moveBy: 0, streakDays: 1 })), /새로 뜸/);
  assert.match(String(rankMove({ move: 'up', moveBy: 2, streakDays: 4 })), /▲ 2<\/span><span class="sr-only">2칸 오름/);
  assert.match(String(rankMove({ move: 'down', moveBy: 1, streakDays: 1 })), /▼ 1<\/span><span class="sr-only">1칸 내림/);
  assert.match(String(rankMove({ move: 'same', moveBy: 0, streakDays: 5 })), /5일 연속/);
  assert.equal(String(rankMove({ move: 'same', moveBy: 0, streakDays: 1 })), '');
  assert.equal(String(rankMove(null)), '');
});

test('날짜·숫자 도우미', () => {
  assert.equal(signed(1280), '+1,280');
  assert.equal(signed(-12), '-12');
  assert.equal(signed(0), '0');
  assert.equal(signed(null), '');
  assert.equal(compactNum(950), '950');
  assert.equal(compactNum(6900), '6.9천');
  assert.equal(compactNum(7284), '7.2천');
  assert.equal(compactNum(10000), '1만');
  assert.equal(compactNum(173012), '17.3만');
  assert.equal(compactNum(null), '');
  assert.equal(humanDate('2026-12-27'), '12월 27일');
  assert.equal(humanDate('2026-12-26T16:00:00Z'), '12월 27일'); // 한국 시간으로 바꿔서
  assert.equal(humanDate('이상한 값'), '');
  assert.equal(humanDateTime('2026-12-27T05:41:12+09:00'), '12월 27일 (일) 오전 5:41');
  assert.equal(humanDateTime(''), '');
  assert.equal(dotDate('2026-12-27T07:30:00+09:00'), '2026.12.27');
  assert.equal(ageText(12), '12일');
  assert.equal(ageText(75), '약 2개월');
  assert.equal(ageText(800), '약 2년');
});

test('광고 자리: 광고가 꺼져 있으면 아무것도 만들지 않습니다', () => {
  assert.equal(String(adSlot('detail-bottom', { ctx: load(), indexable: true })), '');
  const on = { launched: true, ads: { enabled: true, publisherId: 'pub-1234567890123456' } };
  assert.match(String(adSlot('detail-bottom', { ctx: load({ site: on }), indexable: true })), /class="ad-slot" data-ad-position="detail-bottom"/);
  assert.equal(String(adSlot('detail-bottom', { ctx: load({ site: on }), indexable: false })), '', '승인된 글이 없는 화면에는 광고 자리가 없습니다');
  assert.equal(String(adSlot('detail-bottom', { ctx: load({ site: on, drafts: true }), indexable: true })), '', '미리보기에는 광고 자리가 없습니다');
  assert.equal(String(adSlot('detail-bottom', { ctx: load({ site: { ...on, launched: false } }), indexable: true })), '', '출시 전에는 광고 자리가 없습니다');
});

test('겉틀: 기본 뼈대, 메뉴, 하단 탭 4개, 바닥글 고지', () => {
  const ctx = load({ base: 'https://example.test' });
  const out = page({ ctx, title: '순위', description: '설명 <b>', path: '/rank/', activeTab: 'rank', main: html`<p id="body-mark">본문</p>` });
  assert.match(out, /^<!doctype html>\n<html lang="ko">/);
  assert.match(out, /<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">/);
  assert.match(out, /<title>순위 · 모두의도구<\/title>/);
  assert.match(out, /<meta name="description" content="설명 &lt;b&gt;">/);
  assert.match(out, /<link rel="canonical" href="https:\/\/example\.test\/rank\/">/);
  assert.match(out, /<meta property="og:title" content="순위 · 모두의도구">/);
  assert.match(out, /<meta property="og:url" content="https:\/\/example\.test\/rank\/">/);
  assert.match(out, /<a class="logo" href="\/">모두의도구<\/a>\n<span class="tag-mini">비공식<\/span>/);
  for (const label of ['오늘', '쉬운 것만', '순위', '처음이세요', '판정 규칙', '소개', '문의']) assert.ok(out.includes(`>${label}</a>`), `메뉴에 ${label}`);
  const tabbar = out.match(/<nav class="tabbar"[\s\S]*?<\/nav>/)[0];
  assert.equal((tabbar.match(/<a /g) || []).length, 4);
  assert.match(tabbar, /<a href="\/rank\/" aria-current="page">순위<\/a>/);
  assert.match(tabbar, /<a href="\/">오늘<\/a><a href="\/easy\/">쉬운 것만<\/a>/);
  const footer = out.match(/<footer[\s\S]*?<\/footer>/)[0];
  assert.match(footer, /비공식 개인 사이트입니다/);
  assert.match(footer, /도구가 좋다거나 써도 괜찮다고 판단하지 않습니다\. 도구마다 있는 '쓰기 전에 확인'을 읽어 주세요\./);
  assert.ok(!footer.includes('안전 표시가 아닙니다'), '딱지 옆의 문구를 바닥글에서 되풀이하지 않습니다');
  for (const label of ['소개', '검수 원칙', '개인정보처리방침', '문의', '삭제 요청']) assert.ok(footer.includes(`>${label}</a>`), `바닥글에 ${label}`);
  assert.ok(!footer.includes('광고'));
  assert.match(out, /<p id="body-mark">본문<\/p>/);
  assert.match(out, /<script src="\/assets\/app\.js" defer><\/script>/);
  assert.ok(!out.includes(PREVIEW_NOTICE));
  assert.ok(!out.includes('가칭'));
  // 상단 바 아래 띠는 본문보다 앞에 들어갑니다.
  const banded = page({ ctx, title: 'a', path: '/a/', main: html`<p id="m">본문</p>`, banner: html`<p class="top-band"><a href="/">오늘 목록 보기</a></p>` });
  assert.ok(banded.indexOf('</header>') < banded.indexOf('class="top-band"') && banded.indexOf('class="top-band"') < banded.indexOf('<main'));
  // 홈처럼 제목을 비우면 사이트 이름과 한 줄 소개
  assert.match(page({ ctx, path: '/', main: '' }), /<title>모두의도구 — 오늘 뜬 도구, 내 일에 쓸 수 있을까\?<\/title>/);
});

test('겉틀: 출시 전이거나 indexable 이 아니면 noindex', () => {
  const closed = load({ site: { launched: false } });
  assert.match(page({ ctx: closed, title: 'a', path: '/a/', indexable: true, main: '' }), /<meta name="robots" content="noindex">/);
  assert.equal(canIndex(true, closed), false);
  const open = load({ site: { launched: true } });
  assert.match(page({ ctx: open, title: 'a', path: '/a/', indexable: false, main: '' }), /<meta name="robots" content="noindex">/);
  assert.match(page({ ctx: open, title: 'a', path: '/a/', main: '' }), /<meta name="robots" content="noindex">/, 'indexable 을 안 주면 닫힌 화면');
  assert.ok(!page({ ctx: open, title: 'a', path: '/a/', indexable: true, main: '' }).includes('noindex'));
  assert.equal(canIndex(true, open), true);
  assert.equal(canIndex('yes', open), false);
});

test('겉틀: 미리보기에는 맨 위 띠와 "가칭"이 붙고, 항상 noindex', () => {
  const ctx = load({ drafts: true, site: { launched: true, nameIsProvisional: true } });
  const out = page({ ctx, title: 'a', path: '/a/', indexable: true, main: '' });
  assert.ok(out.includes(`<p class="preview-band" role="note">${PREVIEW_NOTICE}</p>`));
  assert.equal(PREVIEW_NOTICE, '미리보기: 검수 전 초안이 섞여 있습니다. 공개 사이트에는 보이지 않습니다.');
  assert.ok(out.indexOf('preview-band') < out.indexOf('site-header'), '띠는 상단 바보다 위');
  assert.match(out, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(out, /<span class="tag-mini tag-mini--soft">가칭<\/span>/);
  const named = load({ drafts: true, site: { nameIsProvisional: false } });
  assert.ok(!page({ ctx: named, title: 'a', path: '/a/', main: '' }).includes('가칭'));
});

test('겉틀: 바깥 스크립트·꾸밈 파일과 이상한 주소를 받지 않습니다', () => {
  const ctx = load();
  assert.throws(() => page({ ctx, path: '/a/', main: '', scripts: ['https://evil.example/x.js'] }), /우리 파일만/);
  assert.throws(() => page({ ctx, path: '/a/', main: '', styles: ['/assets/../x.css'] }), /우리 파일만/);
  assert.throws(() => page({ ctx, path: 'a/', main: '' }), /화면 주소/);
  assert.throws(() => page({ ctx, path: '/a/../b/', main: '' }), /화면 주소/);
  const out = page({ ctx, path: '/a/', main: '', scripts: ['/assets/detail.js'], styles: ['/assets/detail.css'] });
  assert.match(out, /<link rel="stylesheet" href="\/assets\/detail\.css">/);
  assert.match(out, /<script src="\/assets\/detail\.js" defer><\/script>/);
  ctx.assetVersion = 'abc12345';
  assert.equal(assetUrl('/assets/base.css', ctx), '/assets/base.css?v=abc12345');
});

// ---- 꾸밈 파일 ----

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('꾸밈: 계약의 색만 쓰고(초록·빨강 없음), 글자 대비는 4.5:1 이상', () => {
  const css = fs.readFileSync(path.join(HERE, 'assets', 'base.css'), 'utf8');
  const vars = Object.fromEntries([...css.matchAll(/--([a-z-]+):\s*(#[0-9A-Fa-f]{6})\b/g)].map((m) => [m[1], m[2].toUpperCase()]));
  assert.equal(vars.bg, '#F3F5F8');
  assert.equal(vars.card, '#FFFFFF');
  assert.equal(vars.ink, '#151A22');
  assert.equal(vars['ink-soft'], '#48515F');
  assert.equal(vars.accent, '#2A3EB8');
  assert.equal(vars['accent-soft'], '#DDE2F8');
  assert.equal(vars['accent-deep'], '#1C2A86');
  // 파일 안의 색은 모두 위에서 정한 것(과 흰색)뿐입니다.
  const allowed = new Set([...Object.values(vars), '#FFFFFF']);
  for (const m of css.matchAll(/#[0-9A-Fa-f]{6}\b|#[0-9A-Fa-f]{3}\b/g)) assert.ok(allowed.has(m[0].toUpperCase()), `정해 두지 않은 색: ${m[0]}`);
  assert.ok(!/\b(green|red|lime|crimson|tomato|orange|yellow)\b/i.test(css.replace(/\/\*[\s\S]*?\*\//g, '')));
  // 글자색과 바탕색 짝
  const pairs = [
    ['ink', 'bg'], ['ink', 'card'], ['ink-soft', 'bg'], ['ink-soft', 'card'], ['ink-soft', 'fill-soft'],
    ['accent', 'card'], ['accent', 'bg'], ['accent-deep', 'accent-soft'], ['accent-deep', 'card'], ['accent-deep', 'bg'],
  ];
  for (const [fg, bg] of pairs) assert.ok(contrast(vars[fg], vars[bg]) >= 4.5, `${fg} / ${bg} 대비 ${contrast(vars[fg], vars[bg]).toFixed(2)}`);
  assert.ok(contrast('#FFFFFF', vars.accent) >= 4.5);
  assert.ok(contrast('#FFFFFF', vars.ink) >= 4.5);
});

test('꾸밈: 휴대폰 기준 규칙들이 들어 있습니다', () => {
  const css = fs.readFileSync(path.join(HERE, 'assets', 'base.css'), 'utf8');
  assert.match(css, /font-size: 16px/);
  assert.match(css, /--tap: 44px/);
  assert.match(css, /--wrap: 720px/);
  assert.match(css, /padding-bottom: calc\(var\(--tabbar-h\) \+ env\(safe-area-inset-bottom, 0px\)\)/);
  assert.match(css, /:focus-visible \{ outline: 3px solid var\(--accent\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.ok(!/prefers-color-scheme/.test(css), '다크 모드는 만들지 않습니다');
  assert.ok(!/@import|url\(/.test(css), '바깥 글꼴·그림을 부르지 않습니다');
  assert.match(css, /-apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', Pretendard, 'Malgun Gothic', 'Noto Sans KR', sans-serif/);
});
