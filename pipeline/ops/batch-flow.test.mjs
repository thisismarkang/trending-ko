// 묶음 번역이 GitHub 자동 실행 사이에 이어지는지 보는 시험.
// 실제처럼 날마다 새 폴더에서 시작합니다: main 받기 → 초안 쓰기(AI 열쇠 있음) → 꾸러미 → 받아들이기(쓰기 권한 있음) → main. 작업 폴더(.cache)는 매번 비어 있습니다.
// 가짜 Claude API 와 임시 폴더만 씁니다. 인터넷에 나가지 않습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../lib/store.mjs';
import { main as draftMain } from '../draft/run.mjs';
import { main as intakeMain } from './intake.mjs';
import { FIXTURES, fakeTranslate, seedRepo, snapshotOf, makeTmp as makeDraftTmp, jsonResponse, messageOf } from '../draft/testkit.mjs';
import { readJson } from './testkit.mjs';

const README = fs.readFileSync(path.join(FIXTURES, 'normal', 'readme.md'), 'utf8');
const ANSWERS = readJson(path.join(FIXTURES, 'normal', 'answers.json'));
const SLUG = 'acme--meeting-buddy';
const MONTHS = ['2026-12', '2027-01'];

/** 묶음을 기억하는 가짜 API. ended 를 true 로 바꾸면 모든 묶음이 끝납니다. */
function fakeApi() {
  const api = { made: 0, asked: [], ended: false, batches: new Map() };
  api.fetchImpl = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    if (url.endsWith('/v1/messages')) {
      const stage = body.model === 'claude-haiku-5-5' ? 'classify' : body.output_config.format.schema.properties.sections ? 'translate' : 'explain';
      api.asked.push(stage);
      return jsonResponse(200, messageOf(stage === 'translate' ? fakeTranslate({ user: body.messages[0].content }) : ANSWERS[stage], { model: body.model }));
    }
    if (init.method === 'POST') {
      const id = `msgbatch_${++api.made}`;
      api.batches.set(id, body.requests);
      return jsonResponse(200, { id, processing_status: 'in_progress', request_counts: {} });
    }
    const [, id, results] = /\/batches\/(msgbatch_\d+)(\/results)?$/.exec(url);
    if (!results) return jsonResponse(200, { id, processing_status: api.ended ? 'ended' : 'in_progress', request_counts: {} });
    return jsonResponse(200, api.batches.get(id).map((it) => JSON.stringify({ custom_id: it.custom_id, result: { type: 'succeeded', message: messageOf(fakeTranslate({ user: it.params.messages[0].content })) } })).join('\n'));
  };
  return api;
}

/** 저장소에 올라가는 폴더만 베낍니다(.cache 는 올라가지 않습니다). 설명서는 날마다 다시 받는 것을 흉내 냅니다. */
function checkout(from) {
  const to = makeDraftTmp();
  for (const part of ['config', 'data', 'content']) fs.cpSync(path.join(from.root, part), path.join(to.root, part), { recursive: true });
  fs.writeFileSync(path.join(to.dirs.readmeCache, `${SLUG}.md`), README, 'utf8');
  return to;
}
/** drafts.yml 의 "꾸러미 싸기"와 같은 것만 담습니다. */
function pack(work) {
  const to = path.join(work.root, 'bundle');
  for (const part of ['content/drafts', 'data/runs', 'data/batches']) if (fs.existsSync(path.join(work.root, part))) fs.cpSync(path.join(work.root, part), path.join(to, part), { recursive: true });
  if (fs.existsSync(path.join(work.root, 'data', 'tries.json'))) fs.copyFileSync(path.join(work.root, 'data', 'tries.json'), path.join(to, 'data', 'tries.json'));
  return to;
}

test('묶음 번역: 날마다 새로 시작하는 자동 실행에서도 다음 날 채워지고, 해를 넘겨도 금액은 한 번만 셉니다', async () => {
  const main = makeDraftTmp();
  const made = [];
  try {
    const snapshot = snapshotOf([seedRepo(main, { fullName: 'acme/meeting-buddy', readme: README })]);
    const api = fakeApi();
    const day = async (iso) => {
      const now = () => new Date(iso);
      const work = checkout(main);
      made.push(work);
      const wrote = await draftMain(['--provider=api', '--translate=batch', '--translate-missing', '--max-minutes=90'], { dirs: work.dirs, jobsDir: work.jobsDir, snapshot, now, env: { ANTHROPIC_API_KEY: 'sk-test-FAKE' }, fetchImpl: api.fetchImpl, sleep: async () => {}, log: () => {} });
      const took = await intakeMain([`--from=${pack(work)}`], { dirs: main.dirs, config: loadConfig(), now, log: () => {} });
      assert.equal(wrote.ok && took.ok, true, `${wrote.summary} / ${took.summary}`);
      return { wrote, took };
    };
    const draft = () => readJson(path.join(main.dirs.drafts, `${SLUG}.json`));
    const usage = (m) => {
      const f = path.join(main.dirs.runs, `api-usage-${m}.json`);
      return fs.existsSync(f) ? readJson(f) : { estimatedUsd: 0, pendingBatches: {}, settledBatches: {} };
    };
    const batchFiles = () => (fs.existsSync(path.join(main.dirs.data, 'batches')) ? fs.readdirSync(path.join(main.dirs.data, 'batches')) : []);

    // 첫날(12월 31일): 초안은 번역 없이 바로 들어오고, 묶음 번호가 main 에 남습니다.
    const first = await day('2026-12-30T22:10:00Z');
    assert.deepEqual(first.took.accepted, [SLUG]);
    assert.equal(draft().translation, null);
    assert.deepEqual(batchFiles(), ['msgbatch_1.json']);
    assert.deepEqual(Object.keys(usage('2026-12').pendingBatches), ['msgbatch_1']);
    const december = usage('2026-12').estimatedUsd;

    // 둘째 날(1월 1일): 아직 안 끝났습니다. 다시 보내지 않고 기다립니다.
    await day('2026-12-31T22:10:00Z');
    assert.deepEqual([api.made, batchFiles().length, draft().translation], [1, 1, null]);

    // 셋째 날: 번역 칸만 채워지고, 기록이 지워지고, 금액은 받은 달에 한 번만 적힙니다.
    const before = draft();
    api.ended = true;
    const third = await day('2027-01-01T22:10:00Z');
    assert.deepEqual([third.took.accepted, third.took.filled], [[], [SLUG]], third.took.summary);
    assert.equal(draft().translation.mode, 'full');
    assert.deepEqual({ ...draft(), translation: null }, before);
    assert.deepEqual(batchFiles(), []);
    assert.deepEqual(MONTHS.map((m) => usage(m).pendingBatches), [{}, {}]);
    assert.ok(usage('2027-01').settledBatches.msgbatch_1);
    assert.equal(usage('2026-12').estimatedUsd, december);
    const january = usage('2027-01').estimatedUsd;
    assert.ok(january > 0);

    // 넷째 날: 할 일이 없습니다. AI 를 부르지 않고 금액도 그대로입니다.
    const calls = api.asked.length;
    await day('2027-01-02T22:10:00Z');
    assert.deepEqual([api.asked.length, api.made, usage('2027-01').estimatedUsd], [calls, 1, january]);
    assert.ok(!api.asked.includes('translate'), '번역은 모두 묶음(반값)으로 했습니다');

    // main 에 남는 기록에는 설명서 원문도 열쇠도 없습니다.
    const texts = [...MONTHS.map((m) => path.join(main.dirs.runs, `api-usage-${m}.json`)), path.join(main.dirs.data, 'tries.json')].filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f, 'utf8')).join('');
    assert.doesNotMatch(texts, /sk-test|transcript/);
  } finally {
    main.cleanup();
    for (const w of made) w.cleanup();
  }
});
