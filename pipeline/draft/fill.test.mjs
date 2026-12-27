// 밀린 것·빈 번역·넓힌 저장소를 다루는 흐름 시험. 임시 폴더와 가짜 fetch 만 쓰고 인터넷에 나가지 않습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { main } from './run.mjs';
import { usagePath, readUsage, projectMaxUsd } from './provider-api.mjs';
import { buildExplainRequest } from './prompts.mjs';
import { listWork, isExpandOnly, waitingSlugs, batchesDir } from './worklist.mjs';
import { openTries, cleanTries, triesPath, TRY_LIMITS } from './tries.mjs';
import { inputKey, selectTargets } from './select.mjs';
import { FIXTURES, makeTmp, seedRepo, snapshotOf, fakeProvider, fakeTranslate, readJson, writeJson, jsonResponse, messageOf } from './testkit.mjs';

const README = fs.readFileSync(path.join(FIXTURES, 'normal', 'readme.md'), 'utf8');
const ANSWERS = readJson(path.join(FIXTURES, 'normal', 'answers.json'));
const honest = (stage, req) => (stage === 'classify' ? ANSWERS.classify : stage === 'explain' ? ANSWERS.explain : fakeTranslate(req));
const NOW = () => new Date('2026-12-27T01:00:00Z');
const ENV = { ANTHROPIC_API_KEY: 'sk-test-FAKE' };
const MONTH = '2026-12';

/** 저장소 사실에 칸을 덧붙입니다. */
function patchRepo(tmp, slug, extra) {
  const file = path.join(tmp.dirs.repos, `${slug}.json`);
  writeJson(file, { ...readJson(file), ...extra });
}
/** 어제까지 Trending 에 있던 저장소 */
function seedBacklog(tmp, fullName, lastSeen, opts = {}) {
  seedRepo(tmp, { fullName, readme: README, ...opts });
  const slug = fullName.replace('/', '--').toLowerCase();
  patchRepo(tmp, slug, { trending: { firstSeen: lastSeen, lastSeen, daysSeen: 1, streak: 0 }, starsTotal: opts.stars ?? 100 });
  return slug;
}
/** 주제로 넓혀 더한 저장소 */
function seedExpand(tmp, fullName, opts = {}) {
  seedRepo(tmp, { fullName, readme: README, ...opts });
  const slug = fullName.replace('/', '--').toLowerCase();
  patchRepo(tmp, slug, { trending: { firstSeen: null, lastSeen: null, daysSeen: 0, streak: 0 }, expand: { topic: 'pdf', label: 'PDF 편집·전자서명', addedAt: opts.addedAt ?? '2026-12-27' } });
  return slug;
}
const draftOf = (tmp, slug) => readJson(path.join(tmp.dirs.drafts, `${slug}.json`));
const hasDraft = (tmp, slug) => fs.existsSync(path.join(tmp.dirs.drafts, `${slug}.json`));
/** 초안의 번역을 비워 "번역만 빈 초안"으로 만듭니다. */
function emptyTranslation(tmp, slug) {
  const file = path.join(tmp.dirs.drafts, `${slug}.json`);
  const d = { ...readJson(file), translation: null };
  writeJson(file, d);
  return d;
}

/** 가짜 Claude API. usage 를 주면 바로 부르는 답마다 그만큼 쓴 것으로 칩니다. */
function fakeApi({ usage, badTranslation = false } = {}) {
  const api = { calls: [], batches: new Map(), state: new Map(), next: 1 };
  api.fetchImpl = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    if (url.endsWith('/v1/messages')) {
      const user = body.messages[0].content;
      const stage = body.model === 'claude-haiku-5-5' ? 'classify' : body.output_config.format.schema.properties.sections ? 'translate' : 'explain';
      api.calls.push(stage);
      const data = stage === 'translate' && badTranslation ? { sections: [] } : honest(stage, { user });
      return jsonResponse(200, messageOf(data, { model: body.model, ...(usage ? { usage } : {}) }));
    }
    if (init.method === 'POST' && url.endsWith('/v1/messages/batches')) {
      const id = `msgbatch_${api.next++}`;
      api.batches.set(id, body.requests);
      api.state.set(id, 'in_progress');
      return jsonResponse(200, { id, processing_status: 'in_progress', request_counts: {} });
    }
    const m = /\/batches\/(msgbatch_\d+)(\/results)?$/.exec(url);
    if (!m || !api.batches.has(m[1])) return jsonResponse(404, { type: 'error', error: { type: 'not_found_error', message: 'no batch' } });
    if (!m[2]) return jsonResponse(200, { id: m[1], processing_status: api.state.get(m[1]), request_counts: {} });
    return jsonResponse(200, api.batches.get(m[1]).map((it) => JSON.stringify({ custom_id: it.custom_id, result: { type: 'succeeded', message: messageOf(fakeTranslate({ user: it.params.messages[0].content })) } })).join('\n'));
  };
  return api;
}

function setup() {
  const tmp = makeTmp();
  const logs = [];
  const run = (args, { api, snapshot = snapshotOf([]), now = NOW, env = ENV, provider } = {}) =>
    main(args, { dirs: tmp.dirs, jobsDir: tmp.jobsDir, snapshot, log: (l) => logs.push(l), now, env, sleep: async () => {}, ...(api ? { fetchImpl: api.fetchImpl } : {}), ...(provider ? { provider } : {}) });
  return { tmp, logs, run };
}

test('남은 일 세기: 밀린 Trending 은 7일까지, 넓힌 것은 개발자용을 따로 두고, 빈 번역은 허락되는 것만', () => {
  const { tmp } = setup();
  try {
    const item = seedRepo(tmp, { fullName: 'a/today', readme: README });
    seedBacklog(tmp, 'b/yesterday', '2026-12-26');
    seedBacklog(tmp, 'c/week', '2026-12-20');
    seedBacklog(tmp, 'd/old', '2026-12-19');
    const gone = seedBacklog(tmp, 'e/gone', '2026-12-26');
    patchRepo(tmp, gone, { status: { exists: false } });
    seedBacklog(tmp, 'f/blocked', '2026-12-26');
    writeJson(path.join(tmp.dirs.rejected, `${seedBacklog(tmp, 'g/rejected', '2026-12-26')}.json`), { slug: 'g--rejected' });
    seedExpand(tmp, 'h/late', { addedAt: '2026-12-27' });
    seedExpand(tmp, 'i/early', { addedAt: '2026-12-25' });
    seedExpand(tmp, 'j/devtool', { level: 'dev' });
    const draft = { translation: null, review: { status: 'draft' }, ai: { generatedAt: '2026-12-26T07:10:00+09:00' } };
    writeJson(path.join(tmp.dirs.drafts, `${seedBacklog(tmp, 'k/no-translation', '2026-12-26')}.json`), draft);
    writeJson(path.join(tmp.dirs.drafts, `${seedBacklog(tmp, 'l/not-allowed', '2026-12-26', { translateAllowed: false })}.json`), draft);
    writeJson(path.join(tmp.dirs.drafts, `${seedBacklog(tmp, 'm/translated', '2026-12-26')}.json`), { ...draft, translation: {} });
    const w = listWork({ dirs: tmp.dirs, snapshot: snapshotOf([item]), blocked: new Map([['f--blocked', 'all']]) });
    assert.deepEqual(w, { today: ['a--today'], backlog: ['b--yesterday', 'c--week'], translate: ['k--no-translation'], expand: ['i--early', 'h--late'], expandDev: ['j--devtool'] });
    // 넓힌 저장소가 나중에 Trending 에 오르면 그때부터는 Trending 저장소입니다(개발자용이어도 그대로 다룹니다)
    assert.equal(isExpandOnly(readJson(path.join(tmp.dirs.repos, 'j--devtool.json'))), true);
    patchRepo(tmp, 'j--devtool', { trending: { firstSeen: '2026-12-26', lastSeen: '2026-12-26', daysSeen: 1, streak: 0 } });
    const after = listWork({ dirs: tmp.dirs, snapshot: snapshotOf([item]) });
    assert.ok(after.backlog.includes('j--devtool'));
    assert.deepEqual(after.expandDev, []);
  } finally {
    tmp.cleanup();
  }
});

test('대상 고르기: 오늘 것 → 밀린 것 차례로 개수를 세고, 넓힌 것은 따로 셉니다', () => {
  const { tmp } = setup();
  try {
    const items = [seedRepo(tmp, { fullName: 'a/dev', readme: README, level: 'dev' }), seedRepo(tmp, { fullName: 'a/easy', readme: README, rank: 2 })];
    seedBacklog(tmp, 'b/dev', '2026-12-26', { level: 'dev' });
    seedBacklog(tmp, 'b/easy', '2026-12-25');
    for (const n of ['x/one', 'x/two', 'x/three']) seedExpand(tmp, n);
    seedExpand(tmp, 'x/dev', { level: 'dev' });
    const pick = (extra) => selectTargets({ snapshot: snapshotOf(items), dirs: tmp.dirs, jobsDir: tmp.jobsDir, ...extra });
    let r = pick({ limit: 25, expandLimit: 2 });
    assert.deepEqual(r.targets.map((t) => t.slug), ['a--easy', 'a--dev', 'b--easy', 'b--dev'], 'Trending 의 개발자용은 빼지 않습니다');
    assert.deepEqual(r.expandTargets.map((t) => t.slug), ['x--one', 'x--three']);
    assert.match(r.skipped.find((s) => s.slug === 'x--dev').reason, /개발자용/);
    // 넓힌 것이 많아도 Trending 자리를 차지하지 않고, Trending 이 꽉 차도 넓힌 것의 몫은 남습니다
    r = pick({ limit: 3, expandLimit: 1 });
    assert.deepEqual([r.targets.length, r.expandTargets.length], [3, 1]);
    // --limit 를 직접 적으면 둘을 합쳐 그 수를 넘지 않습니다
    r = pick({ limit: 5, expandLimit: 3, maxTotal: 5 });
    assert.deepEqual([r.targets.length, r.expandTargets.length], [4, 1]);
    assert.equal(pick({ limit: 0, expandLimit: 3, maxTotal: 0 }).expandTargets.length, 0);
    // 직접 고르면 개발자용 넓힌 저장소도 됩니다
    assert.deepEqual(pick({ limit: 1, slugs: ['x--dev'] }).targets.map((t) => t.slug), ['x--dev']);
  } finally {
    tmp.cleanup();
  }
});

test('--translate-missing: 쉬운 설명은 다시 만들지 않고 번역만 채웁니다', async () => {
  const { tmp, run } = setup();
  try {
    const slug = seedBacklog(tmp, 'acme/meeting-buddy', '2026-12-26');
    const first = fakeProvider({ name: 'api', answers: honest });
    await run([], { provider: first });
    const before = { ...emptyTranslation(tmp, slug), operatorNote: '운영자가 적은 글' };
    writeJson(path.join(tmp.dirs.drafts, `${slug}.json`), before);

    // 옵션이 없으면 그대로 둡니다
    const idle = fakeProvider({ name: 'api', answers: honest });
    await run([], { provider: idle });
    assert.equal(idle.calls.length, 0);

    const provider = fakeProvider({ name: 'api', answers: honest });
    const r = await run(['--translate-missing', '--limit=0'], { provider });
    assert.equal(r.ok, true);
    assert.deepEqual(provider.calls.map((c) => c.stage), ['translate-1']);
    assert.match(r.summary, /빈 번역 1개 채움/);
    const after = draftOf(tmp, slug);
    assert.equal(after.translation.mode, 'full');
    assert.deepEqual({ ...after, translation: null }, before, '번역 말고는 바뀌지 않습니다');

    // 이용 조건 원문이 없으면 부탁하지 않습니다
    emptyTranslation(tmp, slug);
    fs.rmSync(path.join(tmp.dirs.licenses, `${slug}.json`));
    await run(['--translate-missing', '--limit=0'], { provider });
    assert.equal(provider.calls.length, 1);
  } finally {
    tmp.cleanup();
  }
});

test('--translate-missing: 답을 파일로 받는 방식에서도 번역 요청만 만들고 기다립니다', async () => {
  const { tmp, run } = setup();
  try {
    const slug = seedBacklog(tmp, 'acme/meeting-buddy', '2026-12-26');
    await run([], { provider: fakeProvider({ name: 'api', answers: honest }) });
    emptyTranslation(tmp, slug);
    const r = await run(['--translate-missing', '--limit=0', '--provider=file'], { env: {} });
    assert.equal(r.ok, true);
    assert.match(r.summary, /번역 1개 답 기다림/);
    const files = fs.readdirSync(path.join(tmp.jobsDir, slug)).filter((f) => f.endsWith('.request.json'));
    assert.deepEqual(files, ['translate-1.request.json']);
    assert.equal(fs.existsSync(triesPath(tmp.dirs)), false, '돈이 들지 않는 방식은 시도 기록을 적지 않습니다');
  } finally {
    tmp.cleanup();
  }
});

test('묶음 번역: 작업 폴더(.cache)가 사라져도 data/batches 기록만으로 다음 실행에서 받아 채웁니다', async () => {
  const { tmp, run } = setup();
  try {
    const items = [seedRepo(tmp, { fullName: 'acme/meeting-buddy', readme: README })];
    const old = seedBacklog(tmp, 'acme/second-tool', '2026-12-26');
    const api = fakeApi();
    let r = await run(['--translate=batch', '--translate-missing'], { api, snapshot: snapshotOf(items) });
    assert.match(r.summary, /초안 2개 씀.*번역 2건을 묶음으로 보냈습니다/);
    assert.deepEqual(api.calls.filter((s) => s === 'translate'), [], '바로 부르는 번역은 없습니다');
    const names = fs.readdirSync(batchesDir(tmp.dirs));
    assert.deepEqual(names, ['msgbatch_1.json']);
    assert.equal(path.dirname(batchesDir(tmp.dirs)), tmp.dirs.data);
    // 저장소에 올라가는 기록이므로 원문·번역문·열쇠가 없어야 합니다
    const text = fs.readFileSync(path.join(batchesDir(tmp.dirs), names[0]), 'utf8');
    assert.deepEqual(Object.keys(JSON.parse(text)), ['batchId', 'createdAt', 'slugs', 'items']);
    assert.deepEqual(Object.keys(JSON.parse(text).items[0]), ['customId', 'slug', 'stage', 'model']);
    assert.ok(!text.includes('sk-test') && !/transcript|회의록/.test(text) && text.length < 1500);
    assert.deepEqual([...waitingSlugs(tmp.dirs)].sort(), ['acme--meeting-buddy', old]);

    // GitHub 자동 실행처럼 작업 폴더를 지웁니다. 아직 안 끝났으면 다시 보내지 않고 기다립니다.
    fs.rmSync(tmp.jobsDir, { recursive: true, force: true });
    r = await run(['--translate=batch', '--translate-missing'], { api, snapshot: snapshotOf(items) });
    assert.match(r.summary, /아직 처리 중/);
    assert.equal(api.batches.size, 1);

    api.state.set('msgbatch_1', 'ended');
    r = await run(['--translate=batch', '--translate-missing'], { api, snapshot: snapshotOf(items) });
    assert.equal(draftOf(tmp, old).translation.mode, 'full');
    assert.equal(draftOf(tmp, 'acme--meeting-buddy').translation.mode, 'full');
    assert.equal(api.batches.size, 1, '다 채웠으니 새 묶음은 없습니다');
    assert.deepEqual(fs.readdirSync(batchesDir(tmp.dirs)), []);
    const u = readUsage(tmp.dirs.runs, MONTH);
    assert.deepEqual(u.pendingBatches, {});
    assert.ok(u.settledBatches.msgbatch_1);
    assert.deepEqual(readJson(triesPath(tmp.dirs)).slugs, {});
  } finally {
    tmp.cleanup();
  }
});

test('묶음 번역: 3일이 지나도 안 끝나거나 없어진 묶음은 포기하고, 어림값을 쓴 것으로 세고, 바로 번역합니다', async () => {
  for (const lost of [false, true]) {
    const { tmp, run } = setup();
    try {
      const slug = seedBacklog(tmp, 'acme/meeting-buddy', '2026-12-26');
      const api = fakeApi();
      await run(['--translate=batch', '--translate-missing'], { api });
      const before = readUsage(tmp.dirs.runs, MONTH);
      const held = before.pendingBatches.msgbatch_1.projectedUsd;
      assert.ok(held > 0);
      if (lost) api.batches.clear();
      const now = () => new Date(lost ? '2026-12-28T01:00:00Z' : '2026-12-30T02:00:00Z');
      // 상한이 넉넉하면 같은 실행에서 바로 번역까지 합니다
      const r = await run(['--translate=batch', '--translate-missing', '--limit=0'], { api, now });
      assert.match(r.summary, /포기하고 보통 방식으로 다시 번역합니다/);
      assert.match(r.summary, /빈 번역 1개 채움/);
      assert.equal(draftOf(tmp, slug).translation.mode, 'full');
      assert.deepEqual(fs.readdirSync(batchesDir(tmp.dirs)), []);
      const u = readUsage(tmp.dirs.runs, MONTH);
      assert.deepEqual(u.pendingBatches, {});
      assert.ok(u.estimatedUsd >= before.estimatedUsd + held, '잡아 둔 어림값이 쓴 돈으로 옮겨집니다');
    } finally {
      tmp.cleanup();
    }
  }
});

test('월 상한: Trending 을 먼저 쓰고, 돈이 모자라면 넓힌 것이 뒤로 밀립니다', async () => {
  const { tmp, run } = setup();
  try {
    const items = [seedRepo(tmp, { fullName: 'acme/meeting-buddy', readme: README, translateAllowed: false, level: 'dev' })];
    const wide = seedExpand(tmp, 'aaa/first-by-name', { translateAllowed: false });
    const repo = readJson(path.join(tmp.dirs.repos, 'acme--meeting-buddy.json'));
    const worst = projectMaxUsd(buildExplainRequest({ fullName: repo.fullName, description: '', readme: README, config: (await import('../lib/store.mjs')).loadConfig(), repo, taskIds: [] }));
    const api = fakeApi({ usage: { input_tokens: 5000, output_tokens: 11000 } }); // 설명 하나에 약 0.12달러
    const r = await run([], { api, snapshot: snapshotOf(items), env: { ...ENV, API_MONTHLY_CAP_USD: String(worst + 0.06) } });
    assert.ok(hasDraft(tmp, 'acme--meeting-buddy'), '개발자용이어도 Trending 이 먼저입니다');
    assert.equal(hasDraft(tmp, wide), false);
    assert.match(r.summary, /초안 1개 씀.*월 상한에 닿아 멈춤/);
    assert.equal(r.ok, true);

    // 이미 상한에 닿은 달에는 Trending 에서 멈추고 넓힌 것은 시작하지 않습니다
    writeJson(usagePath(tmp.dirs.runs, MONTH), { month: MONTH, estimatedUsd: 30, calls: 1, byModel: {} });
    fs.rmSync(path.join(tmp.dirs.drafts, 'acme--meeting-buddy.json'));
    fs.rmSync(tmp.jobsDir, { recursive: true, force: true }); // 받아 둔 답을 다시 쓰면 돈이 들지 않아 상한을 볼 수 없습니다
    const none = fakeApi();
    const stopped = await run([], { api: none, snapshot: snapshotOf(items) });
    assert.deepEqual(none.calls, []);
    assert.match(stopped.summary, /월 상한에 닿아 넓힌 저장소 1개는 다음으로 미뤘습니다/);
  } finally {
    tmp.cleanup();
  }
});

test('쓴 돈이 날짜에 견줘 빠르면 넓힌 것만 쉬어 월말의 Trending 몫을 남깁니다', async () => {
  const early = () => new Date('2026-12-05T01:00:00Z');
  for (const [spent, wideWritten] of [[12, false], [3, true]]) {
    const { tmp, run } = setup();
    try {
      const items = [seedRepo(tmp, { fullName: 'acme/meeting-buddy', readme: README, translateAllowed: false })];
      const wide = seedExpand(tmp, 'acme/pdf-helper', { translateAllowed: false });
      writeJson(usagePath(tmp.dirs.runs, MONTH), { month: MONTH, estimatedUsd: spent, calls: 1, byModel: {} });
      const r = await run([], { api: fakeApi(), snapshot: snapshotOf(items), now: early });
      assert.ok(hasDraft(tmp, 'acme--meeting-buddy'));
      assert.equal(hasDraft(tmp, wide), wideWritten);
      assert.equal(/날짜에 견줘 빨라/.test(r.summary), !wideWritten);
    } finally {
      tmp.cleanup();
    }
  }
});

test('월 상한: 남은 돈만큼만 묶음으로 보내고, 못 보낸 번역은 다음 실행에 남습니다', async () => {
  const { tmp, run } = setup();
  try {
    for (const n of ['a/one', 'a/two', 'a/three']) seedBacklog(tmp, n, '2026-12-26');
    await run([], { provider: fakeProvider({ name: 'api', answers: honest }) });
    for (const s of ['a--one', 'a--two', 'a--three']) emptyTranslation(tmp, s);
    const api = fakeApi();
    // 묶음 하나(약 0.08달러)는 들어가고 둘은 안 들어가는 상한
    const r = await run(['--translate=batch', '--translate-missing', '--limit=0'], { api, env: { ...ENV, API_MONTHLY_CAP_USD: '0.13' } });
    assert.equal(api.batches.get('msgbatch_1').length, 1);
    assert.match(r.summary, /번역 2개는 보내지 못했습니다/);
    assert.equal(waitingSlugs(tmp.dirs).size, 1);
    assert.equal(listWork({ dirs: tmp.dirs, snapshot: snapshotOf([]) }).translate.length, 3);
  } finally {
    tmp.cleanup();
  }
});

test('시도 기록: 버려진 초안은 .cache 가 사라져도 날마다 다시 부르지 않습니다. 설명서가 바뀌면 다시 해 봅니다', async () => {
  const { tmp, run } = setup();
  try {
    const items = [seedRepo(tmp, { fullName: 'acme/meeting-buddy', readme: README })];
    const slug = items[0].slug;
    const bad = (stage, req) => (stage === 'explain' ? { ...ANSWERS.explain, koName: '검증된 안전한 도구' } : honest(stage, req));
    const provider = fakeProvider({ name: 'api', answers: bad });
    const again = async (args = []) => {
      fs.rmSync(tmp.jobsDir, { recursive: true, force: true });
      const n = provider.calls.length;
      await run(args, { provider, snapshot: snapshotOf(items) });
      return provider.calls.length - n;
    };
    assert.equal(await again(), 2);
    assert.equal(hasDraft(tmp, slug), false);
    const rec = readJson(triesPath(tmp.dirs)).slugs[slug].draft;
    assert.deepEqual([rec.count, rec.total, rec.inputKey], [1, 1, inputKey(README)]);
    assert.equal(await again(), 0, '같은 설명서로는 다시 하지 않습니다');
    assert.equal(await again(['--force']), 2);
    for (const i of [1, 2]) {
      fs.writeFileSync(path.join(tmp.dirs.readmeCache, `${slug}.md`), `${README}\n바뀜 ${i}\n`, 'utf8');
      assert.equal(await again(), i === 1 ? 2 : 0, `모두 합쳐 ${TRY_LIMITS.draft.total}번까지만 합니다`);
    }
  } finally {
    tmp.cleanup();
  }
});

test('시도 기록: 번역이 자꾸 실패하면 두 번까지만 돈을 씁니다', async () => {
  const { tmp, run } = setup();
  try {
    const slug = seedBacklog(tmp, 'acme/meeting-buddy', '2026-12-26');
    const api = fakeApi({ badTranslation: true });
    for (const want of [1, 2, 2]) {
      fs.rmSync(tmp.jobsDir, { recursive: true, force: true });
      await run(['--translate-missing'], { api });
      assert.equal(api.calls.filter((s) => s === 'translate').length, want);
    }
    assert.equal(draftOf(tmp, slug).translation, null);
  } finally {
    tmp.cleanup();
  }
});

test('시도 기록 거르기: 이상한 값과 오래된 기록은 버립니다', () => {
  const at = '2026-12-26T07:10:00+09:00';
  const key = 'a'.repeat(64);
  const got = cleanTries({ updatedAt: at, extra: 1, slugs: {
    'a--ok': { draft: { inputKey: key, count: 2, total: 1, at, note: '글' }, other: { inputKey: key, count: 1, total: 1, at } },
    '../x': { draft: { inputKey: key, count: 1, total: 1, at } },
    'b--bad': { draft: { inputKey: '글자', count: 1, total: 1, at } },
    'c--old': { draft: { inputKey: key, count: 1, total: 1, at: '2026-09-01T07:10:00+09:00' } },
  } }, { now: NOW() });
  assert.deepEqual(got, { updatedAt: at, slugs: { 'a--ok': { draft: { inputKey: key, count: 2, total: 2, at } } } });
  assert.deepEqual(cleanTries(null), { updatedAt: '', slugs: {} });
  assert.deepEqual(cleanTries({ slugs: [] }).slugs, {});
  const { tmp } = setup();
  try {
    fs.writeFileSync(triesPath(tmp.dirs), '{ 깨짐');
    assert.equal(openTries(tmp.dirs).triedOut('a--ok', 'draft', key), false);
  } finally {
    tmp.cleanup();
  }
});

test('--max-minutes: 시간이 다 되면 새 일을 시작하지 않고, 쓴 것까지 남기고 성공으로 끝냅니다', async () => {
  const { tmp, run } = setup();
  try {
    const items = ['a/one', 'a/two', 'a/three'].map((fullName, i) => seedRepo(tmp, { fullName, readme: README, rank: i + 1 }));
    let t = NOW().getTime();
    const provider = fakeProvider({ name: 'api', answers: (stage, req) => {
      if (stage === 'explain') t += 40 * 60000;
      return honest(stage, req);
    } });
    const r = await run(['--max-minutes=60'], { provider, snapshot: snapshotOf(items), now: () => new Date(t) });
    assert.equal(r.ok, true);
    assert.match(r.summary, /초안 2개 씀.*시간이 다 돼 1개는 다음으로 미룸/);
  } finally {
    tmp.cleanup();
  }
});

test('돈을 낸 뒤 쓸 수 없는 답(거절, 끝까지 오지 않음)이 오면 적어 두고, 날마다 다시 사지 않습니다', async () => {
  for (const stop of ['refusal', 'max_tokens']) {
    const { tmp, run } = setup();
    try {
      const slug = seedBacklog(tmp, 'acme/meeting-buddy', '2026-12-26');
      let calls = 0;
      const api = { fetchImpl: async (url, init) => {
        calls++;
        const body = JSON.parse(init.body);
        return jsonResponse(200, body.model === 'claude-haiku-5-5' ? messageOf(ANSWERS.classify, { model: body.model }) : messageOf('', { model: body.model, stop }));
      } };
      const r = await run([], { api });
      assert.equal(r.results[0].status, 'failed', r.summary);
      assert.equal(calls, 2);
      assert.equal(readJson(triesPath(tmp.dirs)).slugs[slug].draft.count, 1);
      // 다음 날, 작업 폴더가 사라진 뒤
      fs.rmSync(tmp.jobsDir, { recursive: true, force: true });
      await run([], { api, now: () => new Date('2026-12-28T01:00:00Z') });
      assert.equal(calls, 2, stop);
    } finally {
      tmp.cleanup();
    }
  }
});

test('같은 날 두 번 돌려도 하루에 정한 수를 넘지 않습니다. 버려진 것도 세고, 다음 날에는 다시 셉니다', async () => {
  const { tmp } = setup();
  try {
    const config = structuredClone((await import('../lib/store.mjs')).loadConfig());
    config.site.limits.draftsPerDay = 2;
    writeJson(path.join(tmp.dirs.config, 'topics.json'), { perDay: 1, topics: ['pdf'] });
    for (const n of ['a/one', 'a/two', 'a/three', 'a/four']) seedBacklog(tmp, n, '2026-12-26', { translateAllowed: false });
    for (const n of ['x/one', 'x/two', 'x/three']) seedExpand(tmp, n, { translateAllowed: false });
    const logs = [];
    const go = (provider, args = [], now = NOW) => main(args, { dirs: tmp.dirs, jobsDir: tmp.jobsDir, snapshot: snapshotOf([]), config, provider, now, env: ENV, log: (l) => logs.push(l) });
    // 첫 번째: Trending 2개(하나는 검사에서 버려짐) + 넓힌 것 1개
    let bad = true;
    const provider = fakeProvider({ name: 'api', answers: (stage, req) => {
      if (stage === 'explain' && bad) {
        bad = false;
        return { ...ANSWERS.explain, koName: '검증된 안전한 도구' };
      }
      return honest(stage, req);
    } });
    assert.deepEqual((await go(provider)).results.map((r) => r.status), ['rejected', 'written', 'written'], logs.join('\n'));
    const spent = provider.calls.length;
    const again = await go(provider);
    assert.deepEqual([again.ok, again.results, provider.calls.length], [true, [], spent]);
    assert.match(again.summary, /새로 쓸 대상 없음/);
    // 개수를 직접 적으면 그대로 따릅니다
    assert.equal((await go(provider, ['--limit=1'])).results.length, 1);
    // 한국 날짜가 바뀌면 다시 셉니다(12월 27일 23:59 → 28일 00:01)
    assert.equal((await go(provider, [], () => new Date('2026-12-27T14:59:00Z'))).results.length, 0);
    assert.equal((await go(provider, [], () => new Date('2026-12-27T15:01:00Z'))).results.length, 2);
  } finally {
    tmp.cleanup();
  }
});

test('묶음을 보냈는지 알 수 없을 때도 같은 번역은 두 번까지만 보냅니다', async () => {
  const { tmp, run } = setup();
  try {
    seedBacklog(tmp, 'acme/meeting-buddy', '2026-12-26');
    const inner = fakeApi();
    let sent = 0;
    const api = { fetchImpl: async (url, init = {}) => {
      if (init.method === 'POST' && url.endsWith('/batches')) {
        sent++;
        throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
      }
      return inner.fetchImpl(url, init);
    } };
    for (const [i, want] of [1, 2, 2, 2].entries()) {
      await run(['--translate=batch', '--translate-missing'], { api, now: () => new Date(NOW().getTime() + i * 86400000) });
      assert.equal(sent, want, `${i + 1}번째 날`);
    }
  } finally {
    tmp.cleanup();
  }
});

test('묶음 기록이 깨졌으면 잡아 둔 돈을 쓴 것으로 세고, 기록을 치우고, 번역을 다시 합니다', async () => {
  for (const damage of [() => '{ 깨짐', (t) => t.replace('"batchId": "msgbatch_1"', '"batchId": "msgbatch_9"'), (t) => JSON.stringify({ ...JSON.parse(t), items: [null] })]) {
    const { tmp, run } = setup();
    try {
      const slug = seedBacklog(tmp, 'acme/meeting-buddy', '2026-12-26');
      const api = fakeApi();
      await run(['--translate=batch', '--translate-missing'], { api });
      const before = readUsage(tmp.dirs.runs, MONTH);
      const file = path.join(batchesDir(tmp.dirs), 'msgbatch_1.json');
      const text = fs.readFileSync(file, 'utf8');
      fs.writeFileSync(file, damage(text));
      assert.notEqual(fs.readFileSync(file, 'utf8'), text);
      fs.writeFileSync(path.join(batchesDir(tmp.dirs), 'memo.json'), '{}'); // 묶음 기록이 아닌 파일은 건드리지 않습니다
      const r = await run(['--translate=batch', '--translate-missing'], { api, now: () => new Date('2026-12-28T01:00:00Z') });
      assert.match(r.summary, /msgbatch_1: 기록이 깨져 받기를 포기했습니다/);
      assert.deepEqual(fs.readdirSync(batchesDir(tmp.dirs)).sort(), ['memo.json', 'msgbatch_2.json']);
      const u = readUsage(tmp.dirs.runs, MONTH);
      assert.deepEqual(Object.keys(u.pendingBatches), ['msgbatch_2']);
      assert.ok(Math.abs(u.estimatedUsd - before.estimatedUsd - before.pendingBatches.msgbatch_1.projectedUsd) < 1e-5);
      assert.ok(u.settledBatches.msgbatch_1);
      assert.deepEqual([...waitingSlugs(tmp.dirs)], [slug]);
    } finally {
      tmp.cleanup();
    }
  }
});
