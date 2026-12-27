// build/lib/data.mjs 시험. 가짜 자료(build/fixtures/site)와 임시 폴더만 씁니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  easyFirst,
  loadSiteData,
  builtinEffectiveEase,
  collectionTools,
  jobTools,
  easeCounts,
  dayRows,
  approvedJobCounts,
  jobsFor,
  isApprovedContent,
  licenseDocOf,
  voicesMode,
} from './lib/data.mjs';
import { FIXTURE_ROOT, testConfig, makeTmp, removeTmp, copyFixture } from './fixtures/helpers.mjs';

const NOW = new Date('2026-12-27T01:00:00Z'); // 한국 시간 12월 27일 오전 10시

test('보통 빌드: 승인된 글만 글로 치고, 초안은 없는 것으로 칩니다', () => {
  const ctx = loadSiteData({ root: FIXTURE_ROOT, config: testConfig(), now: NOW });
  assert.equal(ctx.mode.drafts, false);
  assert.equal(ctx.todayDate, '2026-12-27');
  assert.equal(ctx.prevDate, '2026-12-26');
  assert.deepEqual(ctx.dates, ['2026-12-26', '2026-12-27']);
  assert.equal(ctx.generatedAt, '2026-12-27T10:00:00+09:00');

  const sheet = ctx.tools.get('acme--sheet-helper');
  assert.equal(sheet.isApproved, true);
  assert.equal(sheet.isDraft, false);
  assert.equal(sheet.hasText, true);
  assert.equal(sheet.content.koName, '엑셀 표 정리 도우미'); // 같은 이름의 초안이 있어도 승인된 글이 이깁니다
  assert.equal(sheet.path, '/tool/acme--sheet-helper/');
  assert.equal(sheet.url, 'https://github.com/Acme/sheet-helper');
  assert.deepEqual(sheet.today, { rank: 1, starsToday: 1280, starsTotal: 9400 });
  assert.deepEqual(sheet.taskIds, ['spreadsheet']); // 사전에 없는 일감은 버립니다
  assert.deepEqual(sheet.jobs, ['office', 'data']); // jobs.json 순서
  assert.deepEqual(sheet.prerequisites, ['claude-account']);
  assert.equal(sheet.checks.length, 1);

  const draftOnly = ctx.tools.get('newbie--draft-tool');
  assert.equal(draftOnly.content, null);
  assert.equal(draftOnly.hasText, false);
  assert.equal(draftOnly.isDraft, false);
  assert.deepEqual(draftOnly.jobs, []);
  assert.ok(!JSON.stringify([...ctx.tools.values()]).includes('초안표식ZZZ'), '보통 빌드의 자료에 초안 글이 섞이면 안 됩니다');
});

test('미리보기 빌드: 승인된 글이 없을 때만 초안을 보여 줍니다', () => {
  const ctx = loadSiteData({ drafts: true, root: FIXTURE_ROOT, config: testConfig(), now: NOW });
  const draftOnly = ctx.tools.get('newbie--draft-tool');
  assert.equal(draftOnly.isDraft, true);
  assert.equal(draftOnly.isApproved, false);
  assert.equal(draftOnly.hasText, true);
  assert.deepEqual(draftOnly.jobs, ['office', 'planning', 'study']);
  const sheet = ctx.tools.get('acme--sheet-helper');
  assert.equal(sheet.isApproved, true);
  assert.equal(sheet.isDraft, false);
  assert.equal(sheet.content.koName, '엑셀 표 정리 도우미');
});

test('쉬운 정도: 후보이고 승인된 글에서 운영자가 확인했을 때만 "바로 쓸 수 있어요"', () => {
  const ctx = loadSiteData({ drafts: true, root: FIXTURE_ROOT, config: testConfig(), now: NOW });
  assert.equal(ctx.tools.get('acme--sheet-helper').ease, 'ready'); // 후보 + 승인 글의 확인
  assert.equal(ctx.tools.get('acme--sheet-helper').isFree, true);
  assert.equal(ctx.tools.get('acme--post-writer').ease, 'prep'); // 후보지만 확인 없음
  assert.equal(ctx.tools.get('devcorp--core-lib').ease, 'dev');
  assert.equal(ctx.tools.get('newbie--draft-tool').ease, 'paste');
  assert.equal(ctx.tools.get('ghost--no-facts').ease, 'unknown'); // 저장소 사실이 없음
  assert.equal(ctx.tools.get('ghost--no-facts').easeLevel.label, '확인 중');
  // 프로그램이 잘못해서 ready 를 직접 붙여 놓아도 화면에는 나가지 않습니다.
  assert.notEqual(ctx.tools.get('oldie--yesterday-only').ease, 'ready');
  // 초안의 easeConfirmed 는 세지 않습니다(승인된 글만 셉니다).
  assert.equal(builtinEffectiveEase({ ease: { level: 'prep', candidateReady: true } }, null), 'prep');
  assert.equal(builtinEffectiveEase({ ease: { level: 'prep', candidateReady: true } }, { review: { easeConfirmed: true } }), 'ready');
  assert.equal(builtinEffectiveEase({ ease: { level: 'paste', candidateReady: false } }, { review: { easeConfirmed: true } }), 'paste');
  assert.equal(builtinEffectiveEase({ ease: { level: 'ready' } }, null), 'prep');
  assert.equal(builtinEffectiveEase({ ease: { level: '이상한값' } }, null), 'unknown');
  assert.equal(builtinEffectiveEase(null, null), 'unknown');
});

test('이름 형식이 맞지 않는 항목은 빼고 알립니다', () => {
  const ctx = loadSiteData({ root: FIXTURE_ROOT, config: testConfig(), now: NOW });
  assert.equal(ctx.todayTools.length, 5);
  assert.deepEqual(
    ctx.todayTools.map((t) => t.slug),
    ['acme--sheet-helper', 'acme--post-writer', 'devcorp--core-lib', 'newbie--draft-tool', 'ghost--no-facts'],
  );
  assert.ok(ctx.warnings.some((w) => w.includes('2026-12-27')));
  for (const slug of ctx.tools.keys()) assert.match(slug, /^[a-z0-9][a-z0-9-]*--[a-z0-9._-]+$/);
});

test('indexable 은 출시했고 승인된 글이 있을 때만 참', () => {
  const before = loadSiteData({ root: FIXTURE_ROOT, config: testConfig({ launched: false }), now: NOW });
  assert.ok([...before.tools.values()].every((t) => t.indexable === false));
  const after = loadSiteData({ root: FIXTURE_ROOT, config: testConfig({ launched: true }), now: NOW });
  const open = [...after.tools.values()].filter((t) => t.indexable).map((t) => t.slug).sort();
  assert.deepEqual(open, ['acme--post-writer', 'acme--sheet-helper']);
});

test('승인 표시가 없는 글은 content/tools 에 있어도 승인된 글로 치지 않습니다', () => {
  const root = copyFixture();
  try {
    const file = path.join(root, 'content', 'tools', 'acme--post-writer.json');
    const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
    obj.review.status = 'draft';
    fs.writeFileSync(file, JSON.stringify(obj));
    const ctx = loadSiteData({ root, config: testConfig({ launched: true }), now: NOW });
    const t = ctx.tools.get('acme--post-writer');
    assert.equal(t.isApproved, false);
    assert.equal(t.hasText, false);
    assert.equal(t.indexable, false);
    assert.ok(ctx.warnings.some((w) => w.includes('acme--post-writer')));
  } finally {
    removeTmp(root);
  }
});

test('승인된 글로 치는 조건: approved, 확인한 세 칸이 모두 true, 올바른 승인 시각', () => {
  const ok = { status: 'approved', approvedAt: '2026-12-27T07:30:00+09:00', checked: { what: true, who: true, caution: true } };
  assert.equal(isApprovedContent({ review: ok }), true);
  assert.equal(isApprovedContent({ review: { ...ok, approvedAt: '2026-12-26T22:30:00.123Z' } }), true);
  const bad = [
    { status: 'draft' },
    { checked: undefined },
    { checked: {} },
    { checked: { what: true, who: true, caution: false } },
    { checked: { what: true, who: true } },
    { checked: { what: 'true', who: 1, caution: true } },
    { approvedAt: null },
    { approvedAt: '' },
    { approvedAt: 'x' },
    { approvedAt: '1' },
    { approvedAt: '2026-12-27' },
    { approvedAt: '2026-12-27T07:30:00' },
    { approvedAt: '2026-13-45T99:99:00+09:00' },
    { approvedAt: 1766788200000 },
  ];
  for (const over of bad) assert.equal(isApprovedContent({ review: { ...ok, ...over } }), false, JSON.stringify(over));
  for (const none of [null, undefined, {}, { review: null }, 'x']) assert.equal(isApprovedContent(none), false);

  // 자료를 읽을 때도 같은 조건을 씁니다. 하나라도 빠지면 글을 싣지 않고 알립니다.
  const root = copyFixture();
  try {
    const file = path.join(root, 'content', 'tools', 'acme--post-writer.json');
    const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
    obj.review.checked.caution = false;
    fs.writeFileSync(file, JSON.stringify(obj));
    const ctx = loadSiteData({ root, config: testConfig({ launched: true }), now: NOW });
    const t = ctx.tools.get('acme--post-writer');
    assert.deepEqual([t.isApproved, t.hasText, t.indexable, t.content], [false, false, false, null]);
    assert.ok(ctx.warnings.some((w) => w.includes('acme--post-writer') && w.includes('승인 시각')));
  } finally {
    removeTmp(root);
  }
});

test('이용 조건 원문(data/licenses)을 tool.licenseDoc 으로 넘기고, 비었거나 이름이 다르면 null', () => {
  const slug = 'acme--post-writer';
  const good = { slug, spdx: 'MIT', url: 'https://github.com/Acme/post-writer/blob/main/LICENSE', copyright: ['  Copyright (c) 2026 Acme ', '', 7], text: 'MIT License\n\nPermission…\n', notice: ' \n', fetchedAt: '2026-12-27T05:42:10+09:00' };
  const { slug: _slug, ...rest } = good;
  assert.deepEqual(licenseDocOf(good, slug), { ...rest, copyright: ['Copyright (c) 2026 Acme'], notice: '' });
  assert.deepEqual(licenseDocOf({ slug, text: 'x' }, slug), { spdx: '', url: '', copyright: [], text: 'x', notice: '', fetchedAt: '' });
  for (const bad of [null, 'x', [], { ...good, text: '' }, { ...good, text: ' \n ' }, { ...good, text: null }, { ...good, slug: 'other--repo' }]) assert.equal(licenseDocOf(bad, slug), null);

  const root = copyFixture();
  try {
    fs.mkdirSync(path.join(root, 'data', 'licenses'), { recursive: true });
    fs.writeFileSync(path.join(root, 'data', 'licenses', `${slug}.json`), JSON.stringify(good));
    const ctx = loadSiteData({ root, config: testConfig(), now: NOW });
    assert.equal(ctx.tools.get(slug).licenseDoc.text, good.text);
    assert.equal(ctx.tools.get('acme--sheet-helper').licenseDoc, null, '파일이 없으면 null');
  } finally {
    removeTmp(root);
  }
});

test('의견 숫자(data/voices/summary.json)를 tool.voices 로 넘기고, 파일이 없으면 null 입니다', (t) => {
  const root = copyFixture();
  t.after(() => removeTmp(root));
  const load = (voices, drafts = false) => loadSiteData({ root, config: testConfig({ voices }), drafts, now: NOW });
  const on = { enabled: true, turnstileSiteKey: '' };
  for (const tool of load(on).tools.values()) assert.equal(tool.voices, null, '파일이 없으면 null');

  const file = path.join(root, 'data', 'voices', 'summary.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const counts = { tried: 12, helped: 5, skip: 1, voices: 3 };
  const save = (data) => fs.writeFileSync(file, JSON.stringify(data));
  save({ at: 1, tools: { 'acme--sheet-helper': { ...counts, more: 'x' }, 'none--none': counts, '../x': counts, 'acme--post-writer': { ...counts, tried: '12' }, 'devcorp--core-lib': null } });
  const ctx = load(on);
  assert.deepEqual(ctx.tools.get('acme--sheet-helper').voices, counts, '네 칸만 넘깁니다');
  assert.equal(ctx.tools.get('acme--post-writer').voices, null);
  assert.equal(ctx.tools.get('newbie--draft-tool').voices, null, '이 도구의 숫자가 없으면 null');
  assert.ok(!ctx.tools.has('none--none'), '숫자만 있다고 도구가 생기지 않습니다');
  assert.equal(ctx.warnings.filter((w) => w.includes('summary.json')).length, 3);

  // 기능을 꺼 두면 모아 둔 숫자가 있어도 넘기지 않습니다. 미리보기에서는 보여 줍니다.
  const off = { enabled: false, turnstileSiteKey: '' };
  assert.equal(load(off).tools.get('acme--sheet-helper').voices, null);
  assert.deepEqual(load(off, true).tools.get('acme--sheet-helper').voices, counts);

  for (const bad of [[], { tools: [] }, { tools: null }, 5]) {
    save(bad);
    const c = load(on);
    assert.equal(c.tools.get('acme--sheet-helper').voices, null);
    assert.ok(c.warnings.some((w) => w.includes('summary.json 의 모양')));
  }
  // 파일이 깨져 있어도 화면은 그대로 만들고, 숫자만 뺍니다.
  fs.writeFileSync(file, '{"tools": {');
  const cut = load(on);
  assert.equal(cut.tools.get('acme--sheet-helper').voices, null);
  assert.ok(cut.warnings.some((w) => w.includes('summary.json 을 읽지 못해')));
});

test('의견 기능의 스위치: 공개 빌드는 켰을 때만, 미리보기는 늘 보입니다', () => {
  const mode = (voices, drafts = false) => voicesMode({ config: { site: { voices } }, mode: { drafts } });
  const key = '0x4AAAAAAA_test-key';
  assert.deepEqual(mode({ enabled: true, turnstileSiteKey: key }), { shown: true, previewOnly: false, siteKey: key });
  assert.deepEqual(mode({ enabled: true, turnstileSiteKey: key }, true), { shown: true, previewOnly: false, siteKey: key });
  assert.deepEqual(mode({ enabled: false, turnstileSiteKey: '' }, true), { shown: true, previewOnly: true, siteKey: '' });
  for (const v of [undefined, null, {}, { enabled: false }, { enabled: 'true' }, { enabled: 1 }]) assert.equal(mode(v).shown, false, JSON.stringify(v));
  for (const k of ['짧음', '"><script>', 5, null]) assert.equal(mode({ enabled: true, turnstileSiteKey: k }).siteKey, '');
});

test('이용 조건이 없는 저장소는 글에 "따라 하기"가 있어도 넘기지 않고 알립니다(초안도 같음)', () => {
  const root = copyFixture();
  try {
    const edit = (rel, fn) => {
      const file = path.join(root, rel);
      const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
      fn(obj);
      fs.writeFileSync(file, JSON.stringify(obj));
    };
    const howto = { minutes: 5, device: 'pc', steps: [{ text: '따라 하기 표식', find: '', copy: '' }], done: '', troubles: [], remove: '' };
    edit('content/tools/acme--post-writer.json', (c) => (c.howto = howto));
    edit('content/tools/acme--sheet-helper.json', (c) => (c.howto = howto));
    edit('content/drafts/newbie--draft-tool.json', (c) => (c.howto = howto));
    edit('data/repos/acme--post-writer.json', (r) => (r.license = { spdx: null, name: '', translateAllowed: false, reason: '', plain: '' }));
    edit('data/repos/acme--sheet-helper.json', (r) => (r.license = { spdx: 'NOASSERTION', name: 'Other', translateAllowed: false, reason: '', plain: '' }));
    edit('data/repos/newbie--draft-tool.json', (r) => delete r.license);
    const ctx = loadSiteData({ drafts: true, root, config: testConfig(), now: NOW });
    assert.equal(ctx.tools.get('acme--post-writer').content.howto, null);
    assert.equal(ctx.tools.get('acme--post-writer').isApproved, true, '글의 나머지는 그대로 싣습니다');
    assert.equal(ctx.tools.get('newbie--draft-tool').content.howto, null);
    assert.ok(ctx.tools.get('acme--sheet-helper').content.howto, '표준 형식이 아니어도 이용 조건이 적혀 있으면 싣습니다');
    for (const slug of ['acme--post-writer', 'newbie--draft-tool']) assert.ok(ctx.warnings.some((w) => w.startsWith(slug) && w.includes('따라 하기')), slug);
  } finally {
    removeTmp(root);
  }
});

test('data/repos 가 비어 있어도(수집 전) 죽지 않고 모두 "확인 중"', () => {
  const root = copyFixture((rel) => rel.startsWith('data/snapshots/'));
  try {
    const ctx = loadSiteData({ root, config: testConfig(), now: NOW });
    assert.equal(ctx.todayTools.length, 5);
    assert.ok(ctx.todayTools.every((t) => t.ease === 'unknown' && t.repo === null && t.hasText === false));
    assert.equal(ctx.rankings, null);
    assert.equal(ctx.picks, null);
    assert.equal(ctx.todayTools[0].fullName, 'Acme/sheet-helper');
    assert.equal(ctx.todayTools[0].description, 'Spreadsheet cleanup skills.');
    assert.deepEqual(easeCounts(ctx.todayTools), { ready: 0, prep: 0, paste: 0, dev: 0, unknown: 5 });
  } finally {
    removeTmp(root);
  }
});

test('자료가 하나도 없어도 죽지 않습니다', () => {
  const root = makeTmp('tk-root-');
  try {
    const ctx = loadSiteData({ root, config: testConfig(), now: NOW });
    assert.equal(ctx.today, null);
    assert.equal(ctx.todayDate, null);
    assert.deepEqual(ctx.todayTools, []);
    assert.equal(ctx.tools.size, 0);
  } finally {
    removeTmp(root);
  }
});

test('깨진 자료 파일은 어느 파일인지 알리며 멈춥니다', () => {
  const root = copyFixture();
  try {
    fs.writeFileSync(path.join(root, 'data', 'repos', 'acme--sheet-helper.json'), '{ 반쯤 쓴 파일');
    assert.throws(() => loadSiteData({ root, config: testConfig(), now: NOW }), /자료 파일을 읽지 못했습니다: data\/repos\/acme--sheet-helper\.json/);
  } finally {
    removeTmp(root);
  }
});

test('모음, 직무, 날짜별 줄, 직무별 개수 도우미', () => {
  const ctx = loadSiteData({ root: FIXTURE_ROOT, config: testConfig(), now: NOW });
  const col = (id) => ctx.config.collections.collections.find((c) => c.id === id);
  assert.deepEqual(collectionTools(ctx, col('free-account')).map((t) => t.slug), ['acme--sheet-helper']);
  assert.deepEqual(collectionTools(ctx, col('excel')).map((t) => t.slug), ['acme--sheet-helper']);
  assert.deepEqual(collectionTools(ctx, col('meeting-docs')), []);
  assert.deepEqual(collectionTools(ctx, { match: {} }), []);
  assert.deepEqual(jobTools(ctx, 'marketing').map((t) => t.slug), ['acme--post-writer']);
  assert.deepEqual(jobTools(ctx, 'all').map((t) => t.slug), ['acme--sheet-helper', 'acme--post-writer']);
  assert.deepEqual(approvedJobCounts(ctx), { office: 1, data: 1, marketing: 1, design: 1, solo: 1 });
  const rows = dayRows(ctx, '2026-12-26');
  assert.deepEqual(rows.map((r) => [r.rank, r.tool.slug, r.starsToday]), [
    [1, 'oldie--yesterday-only', 300],
    [2, 'acme--sheet-helper', 520],
  ]);
  assert.deepEqual(dayRows(ctx, '2020-01-01'), []);
  assert.deepEqual(jobsFor(['sns-post', 'sns-post', '없는일감'], ctx.config), ['marketing', 'design', 'solo']);
});

test('운영자가 고른 것과 순위를 읽습니다', () => {
  const ctx = loadSiteData({ root: FIXTURE_ROOT, config: testConfig(), now: NOW });
  assert.equal(ctx.picks.items.length, 3);
  assert.equal(ctx.picks.items[0].slug, 'acme--sheet-helper');
  assert.equal(ctx.rankings.periods.week.coverage, 'partial');
});

test('사이트 주소: --base 가 설정보다 먼저이고, 끝의 / 는 뗍니다', () => {
  const ctx = loadSiteData({ root: FIXTURE_ROOT, config: testConfig(), base: 'https://example.test/', now: NOW });
  assert.equal(ctx.base, 'https://example.test');
  assert.throws(() => loadSiteData({ root: FIXTURE_ROOT, config: testConfig(), base: 'javascript:alert(1)', now: NOW }), /사이트 주소/);
});

test('쉬운 것 먼저: 바로 → 준비물 → 명령 순서이고, 같은 단계에서는 쓸 일감이 있는 것이 앞입니다', () => {
  const t = (slug, ease, taskIds, starsToday) => ({ slug, ease, taskIds, today: { starsToday } });
  const list = [t('dev', 'dev', [], 9999), t('paste', 'paste', ['email'], 900), t('prep-plain', 'prep', [], 800), t('prep-task', 'prep', ['email'], 10), t('ready', 'ready', [], 1)];
  assert.deepEqual(easyFirst(list).map((x) => x.slug), ['ready', 'prep-task', 'prep-plain', 'paste', 'dev']);
  assert.equal(list[0].slug, 'dev', '받은 목록의 순서는 바꾸지 않습니다');
});

test('삭제 요청(config/blocked.json): all 은 어디에도 안 나오고, translation 은 번역만 내려가며, 잘못 적은 줄은 오류입니다', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'blocked-'));
  try {
    const src = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'site');
    fs.cpSync(src, tmp, { recursive: true });
    const before = loadSiteData({ drafts: true, root: tmp });
    const [gone, keep] = [before.todayTools[0].slug, [...before.tools.values()].find((x) => x.content?.translation && x.slug !== before.todayTools[0].slug)?.slug];
    const write = (repos) => {
      fs.mkdirSync(path.join(tmp, 'config'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'config', 'blocked.json'), JSON.stringify({ repos }));
    };
    write([{ slug: gone, scope: 'all' }, ...(keep ? [{ slug: keep, scope: 'translation' }] : [])]);
    const after = loadSiteData({ drafts: true, root: tmp });
    assert.ok(!after.tools.has(gone));
    assert.ok(!after.todayTools.some((x) => x.slug === gone));
    if (keep) assert.equal(after.tools.get(keep).content.translation, null);
    write([{ slug: gone, scope: 'al' }]);
    assert.throws(() => loadSiteData({ root: tmp }), /blocked\.json/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('운영자가 소개 글을 싣지 않기로 한 저장소(content/rejected)는 이름만 적는 것으로 표시합니다', () => {
  const root = copyFixture();
  try {
    const plain = loadSiteData({ root, config: testConfig() });
    const slug = [...plain.tools.values()].find((t) => !t.hasText).slug;
    assert.equal(plain.tools.get(slug).isNameOnly, false);
    assert.notEqual(plain.tools.get(slug).description, '');
    fs.mkdirSync(path.join(root, 'content', 'rejected'), { recursive: true });
    fs.writeFileSync(path.join(root, 'content', 'rejected', `${slug}.json`), JSON.stringify({ slug, reason: '사유', rejectedAt: '2026-12-27T00:00:00+09:00' }));
    const ctx = loadSiteData({ root, config: testConfig() });
    assert.equal(ctx.tools.get(slug).isNameOnly, true);
    assert.equal(ctx.tools.get(slug).description, '', '만든 사람의 한 줄 소개도 싣지 않습니다');
    assert.equal(ctx.tools.get(slug).starsTotal, plain.tools.get(slug).starsTotal, '숫자는 그대로 둡니다');
    const approved = [...ctx.tools.values()].find((t) => t.isApproved);
    if (approved) assert.equal(approved.isNameOnly, false);
  } finally {
    removeTmp(root);
  }
});
