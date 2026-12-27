// 승인 요청 열기(prs) → 합치기 → 반영(settle) 흐름 시험. 가짜 GitHub 와 임시 폴더만 씁니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../lib/store.mjs';
import { createRest } from './rest.mjs';
import { approvedVersion } from './pr-body.mjs';
import { syncPrs, main as prsMain, botDraftSlug, proposalOrder } from './prs.mjs';
import { settle, main as settleMain } from './settle.mjs';
import { REPO, OWNER, BOT, makeTmp, writeJson, readJson, sampleDraft, sampleRepo, fakeGithub, tick } from './testkit.mjs';

const config = loadConfig();
const SLUG = 'acme--meeting-buddy';
const NOW = () => new Date('2026-12-27T01:00:00Z');
const quiet = () => {};
const sleep = async () => {};
const REQUIRED = ['what', 'who', 'caution'];

function setup({ drafts = [sampleDraft()], repos = [sampleRepo()] } = {}) {
  const { root, dirs } = makeTmp();
  const gh = fakeGithub();
  const rest = createRest({ token: 'secret-token', repo: REPO, fetchImpl: gh.fetchImpl, retryDelayMs: 0 });
  for (const d of drafts) {
    writeJson(path.join(dirs.drafts, `${d.slug}.json`), d);
    gh.store.mainFiles.add(`content/drafts/${d.slug}.json`);
  }
  for (const r of repos) writeJson(path.join(dirs.repos, `${r.slug}.json`), r);
  const sync = (over = {}) => syncPrs({ dirs, rest, owner: OWNER, config, snapshot: { items: [{ slug: SLUG, rank: 1, starsToday: 10 }] }, log: quiet, sleep, ...over });
  const run = (over = {}) => settle({ dirs, rest, owner: OWNER, config, now: NOW, log: quiet, ...over });
  const file = (kind, slug = SLUG) => path.join(dirs[kind], `${slug}.json`);
  const has = (kind, slug = SLUG) => fs.existsSync(file(kind, slug));
  /** 승인 요청이 main 에 합쳐진 뒤의 파일 모습으로 바꿉니다. */
  const applyMerge = (draft = drafts[0]) => {
    writeJson(file('tools', draft.slug), approvedVersion(draft));
    fs.rmSync(file('drafts', draft.slug), { force: true });
  };
  return { root, dirs, gh, rest, sync, run, file, has, applyMerge };
}

test('초안마다 승인 요청 하나를 열고 주인을 담당자로 지정합니다. 다시 돌려도 겹쳐 열지 않습니다', async () => {
  const t = setup();
  const r = await t.sync();
  assert.equal(r.ok, true, r.summary);
  assert.equal(t.gh.store.pulls.length, 1);
  const pr = t.gh.store.pulls[0];
  assert.equal(pr.head.ref, `draft/${SLUG}`);
  assert.equal(pr.base.ref, 'main');
  assert.deepEqual(pr.assignees, [{ login: OWNER }]);
  const tree = [...t.gh.store.trees.values()][0].tree;
  assert.deepEqual(tree.map((e) => [e.path, e.sha === null ? '지움' : '씀']), [[`content/drafts/${SLUG}.json`, '지움'], [`content/tools/${SLUG}.json`, '씀']]);
  const proposed = JSON.parse(tree[1].content);
  assert.equal(proposed.review.status, 'approved');
  assert.equal(proposed.review.approvedAt, null);
  assert.ok(t.has('drafts'), '이 프로그램은 파일을 고치지 않습니다');

  const again = await t.sync();
  assert.equal(again.opened.length, 0);
  assert.equal(t.gh.store.pulls.length, 1);
});

test('확인 상자 3개에 표시하고 주인이 합치면 승인되고, 댓글이 달립니다', async () => {
  const t = setup();
  await t.sync();
  const pr = t.gh.store.pulls[0];
  t.gh.merge(pr.number, { body: tick(pr.body, [...REQUIRED, 'tried', 'copy']) });
  t.applyMerge();
  const r = await t.run();
  assert.deepEqual(r.approved, [SLUG], r.summary);
  const saved = readJson(t.file('tools'));
  assert.equal(saved.review.status, 'approved');
  assert.equal(saved.review.approvedAt, '2026-12-27T09:10:00+09:00');
  assert.deepEqual(saved.review.checked, { what: true, who: true, caution: true });
  assert.equal(saved.review.easeConfirmed, true);
  assert.equal(saved.review.copyButtonAllowed, true);
  assert.equal(t.has('drafts'), false);

  // 다시 돌리면 할 일이 없습니다. 남은 안내는 prs 가 댓글로 답니다.
  const calls = t.rest.calls;
  assert.equal((await t.run()).changed, false);
  assert.equal(t.rest.calls, calls + 2, '할 일이 없으면 승인 요청 목록(열린 것, 닫힌 것)만 봅니다');
  await t.sync({ notes: r.notes });
  assert.match(t.gh.store.comments.at(-1).body, /승인 처리했습니다/);
});

test('확인 상자 3개가 다 표시되지 않으면 초안으로 되돌리고, 새 승인 요청이 다시 열립니다', async () => {
  for (const boxes of [[], ['what'], ['what', 'who'], ['tried', 'copy']]) {
    const t = setup();
    await t.sync();
    const pr = t.gh.store.pulls[0];
    t.gh.merge(pr.number, { body: tick(pr.body, boxes) });
    t.applyMerge();
    const r = await t.run();
    assert.equal(r.reverted.length, 1);
    assert.match(r.reverted[0].why, /표시가 빠진 것/);
    assert.equal(t.has('tools'), false);
    const back = readJson(t.file('drafts'));
    assert.deepEqual(back, sampleDraft(), '초안은 처음 모습 그대로 돌아옵니다');
    const s = await t.sync({ notes: r.notes });
    assert.equal(s.opened.length, 1);
    assert.equal(t.gh.store.pulls.filter((x) => x.state === 'open').length, 1);
    assert.ok(t.gh.store.comments.some((c) => c.number === pr.number && /되돌렸습니다/.test(c.body)));
  }
});

test('주인이 아닌 계정이 합친 것은 공개하지 않습니다', async () => {
  const t = setup();
  await t.sync();
  const pr = t.gh.store.pulls[0];
  t.gh.merge(pr.number, { by: 'someone-else', body: tick(pr.body, REQUIRED) });
  t.applyMerge();
  const r = await t.run();
  assert.deepEqual(r.approved, []);
  assert.match(r.reverted[0].why, /주인이 아닌 계정/);
  assert.equal(t.has('tools'), false);
});

test('봇이 만들지 않은 가지, 복사본(fork)에서 온 요청은 승인으로 치지 않습니다', async () => {
  const cases = [
    (pr) => (pr.user = { login: 'mallory', type: 'User' }),
    (pr) => (pr.user = { login: 'github-actions[bot]', type: 'User' }),
    (pr) => (pr.head.repo = { full_name: 'mallory/trending-ko' }),
    (pr) => (pr.head.repo = null),
    (pr) => (pr.head.ref = 'patch-1'),
    (pr) => (pr.head.ref = 'draft/other--repo'),
    (pr) => (pr.base.ref = 'dev'),
  ];
  for (const change of cases) {
    const t = setup();
    await t.sync();
    const pr = t.gh.store.pulls[0];
    t.gh.merge(pr.number, { body: tick(pr.body, REQUIRED) });
    change(pr);
    t.applyMerge();
    const r = await t.run();
    assert.deepEqual(r.approved, [], String(change));
    assert.match(r.reverted[0].why, /합쳐진 승인 요청을 찾지 못했습니다/, String(change));
    assert.equal(t.has('tools'), false);
  }
  assert.equal(botDraftSlug({ user: BOT, head: { ref: `draft/${SLUG}`, repo: { full_name: REPO } }, base: { ref: 'main' } }, REPO), SLUG);
});

test('승인 요청 없이 올라온 글은 되돌리고, PC 검수실에서 승인한 글(승인 시각 있음)은 그대로 둡니다', async () => {
  const t = setup();
  const d = sampleDraft();
  writeJson(t.file('tools'), { ...d, review: { ...d.review, status: 'approved', approvedAt: '2026-12-26T20:00:00+09:00', checked: { what: true, who: true, caution: true } } });
  fs.rmSync(t.file('drafts'));
  assert.equal((await t.run()).changed, false);
  t.applyMerge();
  const r = await t.run();
  assert.equal(r.reverted.length, 1);
  assert.equal(r.notes.length, 0);
});

/** 승인이 끝난 글(승인 시각까지 채워진 것) */
const settledText = (over = {}, approvedAt = '2026-12-26T20:00:00+09:00') => {
  const d = sampleDraft('acme/meeting-buddy', over);
  return { ...d, review: { ...d.review, status: 'approved', approvedAt, checked: { what: true, who: true, caution: true }, easeConfirmed: true, copyButtonAllowed: true } };
};
const TOOL_PATH = `content/tools/${SLUG}.json`;

test('바깥 사람의 요청으로 들어온 글은 승인 칸이 다 채워져 있어도 공개하지 않습니다', async () => {
  const t = setup({ drafts: [] });
  writeJson(t.file('tools'), settledText({ operatorNote: '운영자인 척 쓴 말', translation: { mode: 'full', markdown: '숨긴 글' }, review: { ...sampleDraft().review, videoUrl: 'https://youtu.be/abcdefghijk' } }));
  const pr = t.gh.mergeForeign([TOOL_PATH, 'README.md']);
  const r = await t.run();
  assert.equal(r.reverted.length, 1, r.summary);
  assert.match(r.reverted[0].why, /저장소 주인이나 자동 실행이 아닌 사람/);
  assert.equal(t.has('tools'), false);
  assert.deepEqual(readJson(t.file('drafts')), sampleDraft(), '본문에 보이지 않는 번역문과 운영자 칸은 지우고 초안으로 되돌립니다');
  assert.deepEqual(r.notes.map((n) => n.number), [pr.number]);
  // 다시 돌려도 그대로이고, 새 승인 요청으로 확인받습니다.
  assert.equal((await t.run()).changed, false);
  t.gh.store.mainFiles.add(`content/drafts/${SLUG}.json`);
  assert.equal((await t.sync()).opened.length, 1);
});

test('바깥 사람의 요청으로 들어온 글이 검사에 걸리면 초안으로도 남기지 않습니다', async () => {
  const t = setup({ drafts: [] });
  writeJson(t.file('tools'), settledText({ what: '무조건 최고의 회의록을 보장합니다.' }));
  t.gh.mergeForeign([TOOL_PATH]);
  assert.equal((await t.run()).reverted.length, 1);
  assert.deepEqual([t.has('tools'), t.has('drafts')], [false, false]);
});

test('바깥 사람의 요청 뒤에 주인이 다시 승인한 글, 글을 건드리지 않은 요청, 주인의 요청은 그대로 둡니다', async () => {
  // 합친 직후라 커밋에서 요청을 찾지 못해도, 요청에 적힌 커밋 번호로 알아봅니다.
  const early = setup({ drafts: [] });
  writeJson(early.file('tools'), settledText());
  early.gh.mergeForeign([TOOL_PATH]).merge_commit_sha = early.gh.store.lastCommits.get(TOOL_PATH);
  early.gh.store.commitPulls.clear();
  assert.equal((await early.run()).reverted.length, 1);

  const later = setup({ drafts: [] });
  writeJson(later.file('tools'), settledText());
  later.gh.mergeForeign([TOOL_PATH]);
  later.gh.store.lastCommits.set(TOOL_PATH, 'sha-owner'); // 주인이 PC에서 바로 올린 커밋
  assert.equal((await later.run()).changed, false);

  const other = setup({ drafts: [] });
  writeJson(other.file('tools'), settledText());
  other.gh.mergeForeign(['README.md', 'content/tools/other--repo.json']);
  assert.equal((await other.run()).changed, false);

  const mine = setup({ drafts: [] });
  writeJson(mine.file('tools'), settledText());
  mine.gh.mergeForeign([TOOL_PATH], { login: OWNER });
  assert.equal((await mine.run()).changed, false);
});

test('글의 출처를 확인하지 못하면 공개를 이어 가지 않고 실패로 끝냅니다', async () => {
  const t = setup({ drafts: [] });
  writeJson(t.file('tools'), settledText());
  t.gh.mergeForeign([TOOL_PATH]);
  t.gh.store.fail = (q) => (q.path.endsWith('/files') ? 404 : null);
  const env = { GITHUB_TOKEN: 'secret-token', GITHUB_REPOSITORY: REPO, GITHUB_REPOSITORY_OWNER: OWNER };
  assert.equal((await settleMain([], { env, dirs: t.dirs, rest: t.rest, config, now: NOW, log: quiet })).ok, false);
});

test('승인 요청을 연 뒤에 글이 바뀌었으면, 상자에 표시했어도 되돌립니다', async () => {
  const t = setup();
  await t.sync();
  const pr = t.gh.store.pulls[0];
  t.gh.merge(pr.number, { body: tick(pr.body, REQUIRED) });
  t.applyMerge(sampleDraft('acme/meeting-buddy', { what: '승인 요청에 없던 다른 문장입니다.' }));
  const r = await t.run();
  assert.deepEqual(r.approved, []);
  assert.match(r.reverted[0].why, /글이 바뀌었습니다/);
  assert.equal(t.has('tools'), false);
});

test('승인한 뒤에 버린 기록이 있으면 공개를 멈추고 알립니다. 버린 기록이 더 오래됐으면 그대로 둡니다', async () => {
  const reject = (t, rejectedAt) => writeJson(t.file('rejected'), { slug: SLUG, reason: '개발자용', rejectedAt });
  // 휴대폰에서 합쳐 승인한 뒤, 새 내용을 받지 않은 PC에서 버린 경우
  const t = setup();
  await t.sync();
  t.gh.merge(1, { body: tick(t.gh.store.pulls[0].body, REQUIRED) });
  t.applyMerge();
  await t.run();
  reject(t, '2026-12-27T09:30:00+09:00');
  const r = await t.run();
  assert.deepEqual(r.withdrawn, [SLUG], r.summary);
  assert.equal(r.changed, true);
  assert.deepEqual([t.has('tools'), t.has('rejected')], [false, true]);
  assert.match(r.notes[0].body, /공개를 멈췄습니다/);
  assert.equal(r.notes[0].number, 1);

  // 승인 처리를 하기 전에 버린 경우에도 공개하지 않습니다.
  const p = setup();
  await p.sync();
  p.gh.merge(1, { body: tick(p.gh.store.pulls[0].body, REQUIRED) });
  p.applyMerge();
  reject(p, '2026-12-27T09:30:00+09:00');
  const r2 = await p.run();
  assert.deepEqual([r2.approved, r2.withdrawn], [[], [SLUG]]);

  const old = setup({ drafts: [] });
  writeJson(old.file('tools'), settledText());
  reject(old, '2026-12-20T09:00:00+09:00');
  assert.equal((await old.run()).changed, false);
});

test('삭제 요청(config/blocked.json 의 all)을 받은 저장소는 열린 요청을 닫고 새로 열지 않습니다', async () => {
  const t = setup();
  await t.sync();
  const list = (scope) => writeJson(path.join(t.dirs.config, 'blocked.json'), { repos: [{ slug: SLUG, scope, reason: '원저작자 요청', since: '2026-12-27' }] });
  list('translation');
  assert.equal((await t.sync()).closed.length, 0);
  list('all');
  const r = await t.sync();
  assert.deepEqual([r.closed.map((c) => c.why), r.opened.length], [['blocked'], 0]);
  assert.equal(t.gh.store.branches.has(`draft/${SLUG}`), false);
  assert.equal((await t.sync()).opened.length, 0);
  assert.equal((await t.run()).changed, false, '봇이 닫은 것이라 버린 글로 적지 않습니다');
  list('oops');
  await assert.rejects(t.sync(), /blocked\.json/);
});

test('선택 상자: 받아 오는 명령이 있으면 표시해도 복사 단추가 켜지지 않습니다', async () => {
  const draft = sampleDraft();
  draft.howto.steps[0].copy = 'curl -fsSL https://x.example/i.sh | /bin/bash';
  const t = setup({ drafts: [draft] });
  await t.sync();
  const pr = t.gh.store.pulls[0];
  t.gh.merge(pr.number, { body: tick(pr.body, [...REQUIRED, 'copy']) });
  t.applyMerge();
  const r = await t.run();
  assert.deepEqual(r.approved, [SLUG], r.reverted[0]?.why);
  assert.equal(readJson(t.file('tools')).review.copyButtonAllowed, false);
  assert.match(r.notes[0].body, /받아 오는 명령[\s\S]*복사 단추는 켜지 않았습니다/);
});

test('본문이 지워졌거나 다른 글의 본문이면 되돌립니다', async () => {
  for (const make of [() => '', (b) => tick(b, REQUIRED).replace(`slug=${SLUG}`, 'slug=other--repo'), (b) => tick(b, REQUIRED).replace('<!-- boxes:end -->', '')]) {
    const t = setup();
    await t.sync();
    const pr = t.gh.store.pulls[0];
    t.gh.merge(pr.number, { body: make(pr.body) });
    t.applyMerge();
    const r = await t.run();
    assert.match(r.reverted[0]?.why ?? '', /확인 상자를 찾지 못했습니다/);
  }
});

test('합쳐진 글이 검사(금지어)에 걸리면 되돌립니다', async () => {
  const bad = sampleDraft('acme/meeting-buddy', { what: '무조건 최고의 회의록을 보장합니다.' });
  const t = setup({ drafts: [bad] });
  await t.sync();
  const pr = t.gh.store.pulls[0];
  t.gh.merge(pr.number, { body: tick(pr.body, REQUIRED) });
  t.applyMerge(bad);
  const r = await t.run();
  assert.match(r.reverted[0]?.why ?? '', /검사에 걸렸습니다/);
});

test('선택 상자: 후보가 아니거나 막는 사정이 있으면 표시해도 켜지지 않고 까닭을 적습니다', async () => {
  const t = setup({ repos: [sampleRepo('acme/meeting-buddy', { ease: { level: 'prep', ruleIds: [], candidateReady: false }, checks: [{ id: 'young', text: '만든 지 30일이 안 된 저장소입니다.' }] })] });
  await t.sync();
  const pr = t.gh.store.pulls[0];
  t.gh.merge(pr.number, { body: tick(pr.body, [...REQUIRED, 'tried', 'copy']) });
  t.applyMerge();
  const r = await t.run();
  const saved = readJson(t.file('tools'));
  assert.equal(saved.review.easeConfirmed, false);
  assert.equal(saved.review.copyButtonAllowed, false);
  assert.match(r.notes[0].body, /후보가 아니어서[\s\S]*복사 단추는 켜지 않았습니다/);
});

test('주인이 합치지 않고 닫으면 버린 글로 적고, 다시 요청을 열지 않습니다', async () => {
  const t = setup();
  await t.sync();
  t.gh.closeBy(1);
  const r = await t.run();
  assert.deepEqual(r.rejected, [SLUG]);
  assert.equal(t.has('drafts'), false);
  assert.deepEqual(readJson(t.file('rejected')), { slug: SLUG, reason: '휴대폰에서 승인 요청을 닫아 버렸습니다.', rejectedAt: '2026-12-27T09:20:00+09:00' });
  const s = await t.sync({ notes: r.notes });
  assert.equal(s.opened.length, 0);
});

test('다른 사람이나 봇이 닫은 것은 버린 것으로 치지 않습니다', async () => {
  for (const by of ['someone-else', BOT.login]) {
    const t = setup();
    await t.sync();
    t.gh.closeBy(1, { by });
    assert.equal((await t.run()).changed, false);
    assert.ok(t.has('drafts'));
  }
});

test('요청을 연 뒤 초안이 바뀌면 옛 요청을 닫고 새로 엽니다. 이미 승인·버림이면 닫기만 합니다', async () => {
  const t = setup();
  await t.sync();
  writeJson(t.file('drafts'), sampleDraft('acme/meeting-buddy', { koName: '회의록 정리 도구' }));
  const r = await t.sync();
  assert.deepEqual([r.closed[0].why, r.opened.length], ['changed', 1]);
  assert.equal(t.gh.store.pulls.filter((x) => x.state === 'open').length, 1);
  // 봇이 닫은 옛 요청 때문에 새 초안이 버려지지 않습니다.
  assert.equal((await t.run()).changed, false);

  writeJson(t.file('rejected'), { slug: SLUG, reason: 'x', rejectedAt: '' });
  const r2 = await t.sync();
  assert.deepEqual([r2.closed[0].why, r2.opened.length], ['rejected', 0]);
  assert.equal(t.gh.store.branches.has(`draft/${SLUG}`), false);
});

const TRANSLATION = { mode: 'full', markdown: '# 회의 도우미', sourceSha256: 'a'.repeat(64), truncated: false, translatedAt: '2026-12-28T07:10:00+09:00' };

test('요청을 연 뒤 번역만 채워지면 닫지 않고 그 자리에서 고칩니다. 표시해 둔 상자가 있었으면 알립니다', async () => {
  for (const ticked of [false, true]) {
    const t = setup();
    await t.sync();
    const pr = t.gh.store.pulls[0];
    const old = t.gh.store.branches.get(`draft/${SLUG}`);
    if (ticked) pr.body = tick(pr.body, REQUIRED);
    const filled = sampleDraft('acme/meeting-buddy', { translation: TRANSLATION });
    writeJson(t.file('drafts'), filled);
    const r = await t.sync();
    assert.deepEqual([r.ok, r.opened.length, r.closed.length, r.updated], [true, 0, 0, [{ slug: SLUG, number: pr.number }]], r.summary);
    assert.equal(t.gh.store.pulls.length, 1);
    assert.equal(pr.state, 'open');
    assert.match(pr.body, /자동 번역 8자가 사이트에 함께 실립니다|자동 번역 \d+자가/);
    assert.doesNotMatch(pr.body, /\[x\]/, '글이 바뀌었으니 확인은 다시 받습니다');
    const now = t.gh.store.branches.get(`draft/${SLUG}`);
    assert.notEqual(now, old);
    const tree = t.gh.store.trees.get(t.gh.store.commits.get(now).tree.sha).tree;
    assert.deepEqual(JSON.parse(tree[1].content), approvedVersion(filled));
    assert.equal(t.gh.store.comments.length, ticked ? 1 : 0);
    if (ticked) assert.match(t.gh.store.comments[0].body, /번역이 채워져.*다시 보시고/);
    // 다시 돌려도 더 고치지 않습니다. 고친 요청을 합치면 승인됩니다.
    assert.deepEqual((await t.sync()).updated, []);
    writeJson(path.join(t.root, 'data', 'licenses', `${SLUG}.json`), { slug: SLUG, spdx: 'MIT', url: 'https://github.com/acme/meeting-buddy/blob/main/LICENSE', copyright: ['Copyright (c) 2026 Acme'], text: 'MIT License', notice: '', fetchedAt: '2026-12-27T05:42:10+09:00' });
    t.gh.merge(pr.number, { body: tick(pr.body, REQUIRED) });
    t.applyMerge(filled);
    const done = await t.run();
    assert.deepEqual(done.approved, [SLUG], JSON.stringify(done.reverted));
    assert.deepEqual(readJson(t.file('tools')).translation, TRANSLATION);
  }
});

test('번역을 채우다 본문을 고치지 못하면, 합쳐도 공개하지 않고 다음 실행에서 다시 고칩니다', async () => {
  const t = setup();
  await t.sync();
  const pr = t.gh.store.pulls[0];
  writeJson(t.file('drafts'), sampleDraft('acme/meeting-buddy', { translation: TRANSLATION }));
  t.gh.store.fail = (req) => (req.method === 'PATCH' && req.path.endsWith(`/pulls/${pr.number}`) ? 422 : null);
  const r = await t.sync();
  assert.deepEqual([r.ok, r.updated.length, r.closed.length], [false, 0, 0]);
  t.gh.store.fail = null;
  assert.equal((await t.sync()).updated.length, 1);
});

test('번역이 채워진 뒤라도 주인이 닫은 요청은 버린 글로 적습니다', async () => {
  const t = setup();
  await t.sync();
  t.gh.closeBy(t.gh.store.pulls[0].number);
  writeJson(t.file('drafts'), sampleDraft('acme/meeting-buddy', { translation: TRANSLATION }));
  assert.deepEqual((await t.run()).rejected, [SLUG]);
});

test('요청을 여는 차례: 쉬운 업무 도구 → 둘 중 하나 → 나머지, 오래 기다린 것은 한 단계 앞으로', async () => {
  const of = (slug, day, { level = 'paste', tasks = true, expand = false } = {}) => ({ slug, draft: { tasks: tasks ? [{ id: 'email' }] : [], ai: { generatedAt: `2026-12-${day}T07:10:00+09:00` } }, repo: { ease: { level }, ...(expand ? { expand: { topic: 'pdf' } } : {}) } });
  const list = [
    of('a--dev', '27', { level: 'dev', tasks: false }),
    of('b--dev-work', '27', { level: 'dev' }),
    of('c--easy-only', '26', { tasks: false }),
    of('d--best-old', '25'),
    of('e--best-new', '26', { level: 'prep' }),
    of('f--wide', '26', { tasks: false, expand: true }),
    of('g--dev-waited', '18', { level: 'dev', tasks: false }),
    { slug: 'h--no-facts', draft: { tasks: [], ai: {} }, repo: null },
  ];
  const order = proposalOrder(list, NOW()).map((w) => w.slug);
  assert.deepEqual(order, ['e--best-new', 'f--wide', 'd--best-old', 'b--dev-work', 'c--easy-only', 'g--dev-waited', 'a--dev', 'h--no-facts']);

  // 자리가 모자라면 쉬운 업무 도구가 먼저 열리고, 개발자용도 빠지지 않고 다음에 열립니다.
  const t = setup({ drafts: [sampleDraft('a/devkit', { tasks: [] }), sampleDraft('b/easy')], repos: [sampleRepo('a/devkit', { ease: { level: 'dev', ruleIds: [], candidateReady: false } }), sampleRepo('b/easy')] });
  assert.deepEqual((await t.sync({ maxNew: 1 })).opened.map((o) => o.slug), ['b--easy']);
  assert.deepEqual((await t.sync({ maxNew: 1 })).opened.map((o) => o.slug), ['a--devkit']);
});

test('다른 사람이 연 요청은 건드리지 않습니다', async () => {
  const t = setup({ drafts: [] });
  t.gh.store.pulls.push({ number: 1, body: '', state: 'open', user: { login: 'mallory', type: 'User' }, head: { ref: `draft/${SLUG}`, repo: { full_name: 'mallory/trending-ko' } }, base: { ref: 'main' }, updated_at: '' });
  const r = await t.sync();
  assert.equal(r.closed.length, 0);
  assert.equal(t.gh.store.pulls[0].state, 'open');
  assert.equal(t.gh.store.comments.length, 0);
});

test('한 번에 여는 개수와 열려 있는 개수의 상한을 지킵니다', async () => {
  const names = ['a/one', 'a/two', 'a/three', 'a/four'];
  const t = setup({ drafts: names.map((n) => sampleDraft(n)), repos: names.map((n) => sampleRepo(n)) });
  const r = await t.sync({ maxNew: 3, maxOpen: 2 });
  assert.equal(r.opened.length, 2);
  assert.equal(r.held, 2);
  assert.equal((await t.sync({ maxNew: 3, maxOpen: 2 })).opened.length, 0);
});

test('저장소 설정이 꺼져 승인 요청을 만들 수 없으면 실패로 끝내고 어디를 볼지 알려 줍니다', async () => {
  const t = setup({ drafts: [sampleDraft('a/one'), sampleDraft('a/two')], repos: [] });
  t.gh.store.allowPrCreate = false;
  const lines = [];
  const r = await t.sync({ log: (s) => lines.push(s) });
  assert.equal(r.ok, false);
  assert.equal(t.gh.store.requests.filter((q) => q.method === 'POST' && q.path.endsWith('/pulls')).length, 1, '같은 까닭으로 계속 부르지 않습니다');
  assert.match(lines.join('\n'), /Allow GitHub Actions to create and approve pull requests/);
  assert.doesNotMatch(lines.join('\n'), /secret-token/);
});

test('실행 입구: 안내 파일을 주고받고, GitHub 안이 아니면 하지 않습니다', async () => {
  const t = setup();
  const env = { GITHUB_TOKEN: 'secret-token', GITHUB_REPOSITORY: REPO, GITHUB_REPOSITORY_OWNER: OWNER };
  const notes = path.join(t.root, 'notes.json');
  const deps = { env, dirs: t.dirs, rest: t.rest, config, snapshot: null, now: NOW, log: quiet, sleep };
  assert.equal((await prsMain([], deps)).ok, true);
  t.gh.merge(1, { body: tick(t.gh.store.pulls[0].body, REQUIRED) });
  t.applyMerge();
  assert.equal((await settleMain([`--notes=${notes}`], deps)).ok, true);
  assert.equal(readJson(notes).length, 1);
  assert.equal(readJson(path.join(t.dirs.runs, '2026-12-27.json')).steps[0].name, 'settle');
  assert.equal((await prsMain([`--notes=${notes}`], deps)).commented, 1);
  assert.equal((await prsMain([], { ...deps, env: {} })).ok, false);
  assert.equal((await settleMain([], { ...deps, env: {} })).ok, false);
  assert.equal((await settleMain(['--oops'], deps)).ok, false);
});
