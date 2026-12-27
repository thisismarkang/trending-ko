// 초안 만들기 전체 흐름 시험(run.mjs, validate-run.mjs). 임시 폴더와 가짜 방식·가짜 fetch만 씁니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { main, parseArgs, collectBatches } from './run.mjs';
import { main as validateMain } from './validate-run.mjs';
import { usagePath, readUsage } from './provider-api.mjs';
import { autoRejectedPath } from './select.mjs';
import { DIR } from '../lib/paths.mjs';
import { listJsonNames } from '../lib/io.mjs';
import { hasTranslation, licenseDocProblem, loadLicenseDoc } from './license-doc.mjs';
import { FIXTURES, makeTmp, seedRepo, licenseDoc, snapshotOf, fakeProvider, fakeTranslate, readJson, writeJson, jsonResponse, messageOf } from './testkit.mjs';

const README = fs.readFileSync(path.join(FIXTURES, 'normal', 'readme.md'), 'utf8');
const ANSWERS = readJson(path.join(FIXTURES, 'normal', 'answers.json'));
const SLUG = 'acme--meeting-buddy';
const honest = (stage, req) => (stage === 'classify' ? ANSWERS.classify : stage === 'explain' ? ANSWERS.explain : fakeTranslate(req));
const NOW = () => new Date('2026-12-27T01:00:00Z');

function setup(opts = {}) {
  const tmp = makeTmp();
  const item = seedRepo(tmp, { fullName: 'acme/meeting-buddy', readme: README, ...opts });
  const logs = [];
  const deps = { dirs: tmp.dirs, jobsDir: tmp.jobsDir, snapshot: snapshotOf([item]), log: (s) => logs.push(s), now: NOW };
  return { tmp, deps, logs, draftPath: path.join(tmp.dirs.drafts, `${SLUG}.json`) };
}

test('옵션 읽기', () => {
  assert.deepEqual(parseArgs(['--slug=A--b, c--d', '--limit=3', '--provider=file', '--no-translate']), { slugs: ['a--b', 'c--d'], limit: 3, provider: 'file', noTranslate: true, translate: 'sync', translateMissing: false, maxMinutes: null, force: false, help: false, errors: [] });
  assert.equal(parseArgs(['--limit=abc']).errors.length, 1);
  const more = parseArgs(['--translate-missing', '--max-minutes=90']);
  assert.deepEqual([more.translateMissing, more.maxMinutes, more.errors.length], [true, 90, 0]);
  assert.equal(parseArgs(['--max-minutes=0']).errors.length, 1);
  assert.equal(parseArgs(['--provider=openai']).errors.length, 1);
  assert.equal(parseArgs(['--unknown']).errors.length, 1);
  assert.equal(parseArgs(['--translate=batch', '--force']).translate, 'batch');
});

test('정상 답: 검사를 통과한 초안을 계약 2.5 모양으로 content/drafts 에 씁니다', async () => {
  const { tmp, deps, draftPath } = setup();
  try {
    const provider = fakeProvider({ name: 'api', answers: honest });
    const r = await main([], { ...deps, provider });
    assert.equal(r.ok, true);
    assert.match(r.summary, /초안 1개 씀/);
    const d = readJson(draftPath);
    assert.deepEqual(Object.keys(d), ['slug', 'fullName', 'koName', 'headline', 'what', 'example', 'tasks', 'overview', 'useCases', 'cautions', 'howto', 'translation', 'operatorNote', 'ai', 'review']);
    assert.equal(d.slug, SLUG);
    assert.equal(d.fullName, 'acme/meeting-buddy');
    assert.equal(d.koName, '회의록 정리 도우미');
    assert.deepEqual(d.example, { taskId: 'meeting-notes', before: '지금은 녹취 글을 다시 읽으며 회의록을 직접 씁니다', after: '녹취 글만 올려 요약과 할 일 목록을 받아 봅니다', hurdle: 'Claude 계정이 있어야 합니다' });
    assert.deepEqual(d.tasks.map((t) => t.id), ['meeting-notes', 'email']);
    assert.equal(d.howto.steps.length, 3);
    assert.equal(d.translation.mode, 'full');
    assert.equal(d.translation.truncated, false);
    assert.match(d.translation.sourceSha256, /^[0-9a-f]{64}$/);
    assert.ok(d.translation.markdown.includes('```sh\nnpx meeting-buddy install\n```'));
    assert.equal(d.operatorNote, '');
    assert.deepEqual(d.ai, { model: 'claude-sonnet-5-6', generatedAt: '2026-12-27T10:00:00+09:00', provider: 'api' });
    assert.deepEqual(d.review, { status: 'draft', approvedAt: null, checked: { what: false, who: false, caution: false }, easeConfirmed: false, copyButtonAllowed: false, videoUrl: '' });
    assert.deepEqual(provider.calls.map((c) => c.stage), ['classify', 'explain', 'translate-1']);
    // 실행 기록(계약 2.6)에 한 걸음 더합니다
    const run = readJson(path.join(tmp.dirs.runs, '2026-12-27.json'));
    assert.equal(run.date, '2026-12-27');
    assert.equal(run.steps.length, 1);
    assert.equal(run.steps[0].name, 'draft');
    assert.equal(run.steps[0].ok, true);
    assert.match(run.steps[0].summary, /초안 1개 씀/);
    // 다시 돌리면 이미 초안이 있으므로 새로 쓰지 않습니다
    const again = await main([], { ...deps, provider });
    assert.match(again.summary, /새로 쓸 대상 없음/);
    assert.equal(provider.calls.length, 3);
  } finally {
    tmp.cleanup();
  }
});

test('허용되지 않은 라이선스: 번역을 요청하지 않고 translation 은 null', async () => {
  const { tmp, deps, draftPath } = setup({ translateAllowed: false });
  try {
    const provider = fakeProvider({ name: 'api', answers: honest });
    await main([], { ...deps, provider });
    const d = readJson(draftPath);
    assert.equal(d.translation, null);
    assert.equal(d.koName, '회의록 정리 도우미');
    assert.deepEqual(provider.calls.map((c) => c.stage), ['classify', 'explain']);
  } finally {
    tmp.cleanup();
  }
});

test('이용 조건 원문(data/licenses)이 갖춰지지 않았으면 번역을 부탁하지 않습니다', async () => {
  const bad = [null, licenseDoc('acme/meeting-buddy', { text: ' ' }), licenseDoc('acme/meeting-buddy', { copyright: [] }), licenseDoc('acme/meeting-buddy', { spdx: 'Apache-2.0' }), licenseDoc('acme/other')];
  for (const doc of bad) {
    const { tmp, deps, draftPath } = setup();
    try {
      const file = path.join(tmp.dirs.licenses, `${SLUG}.json`);
      if (doc) writeJson(file, doc);
      else fs.rmSync(file);
      const provider = fakeProvider({ name: 'api', answers: honest });
      const r = await main([], { ...deps, provider });
      assert.equal(readJson(draftPath).translation, null);
      assert.deepEqual(provider.calls.map((c) => c.stage), ['classify', 'explain'], '번역에 돈을 쓰지 않습니다');
      assert.ok(r.results[0].problems.some((p) => p.field === 'translation' && p.rule === 'license' && /번역하지 않았습니다/.test(p.message)));
      assert.equal((await validateMain([], { dirs: tmp.dirs, log: () => {} })).ok, true);
    } finally {
      tmp.cleanup();
    }
  }
  // Apache-2.0 은 저작권 줄이 없어도 됩니다(원문 LICENSE 에 이름을 적지 않는 곳이 많습니다)
  assert.equal(licenseDocProblem(licenseDoc('a/b', { spdx: 'Apache-2.0', copyright: [] }), { slug: 'a--b', spdx: 'Apache-2.0' }), '');
});

test('실제 자료: 번역이 있는 글마다 짝이 되는 이용 조건 원문이 있습니다', () => {
  for (const dir of [DIR.drafts, DIR.tools]) {
    for (const slug of listJsonNames(dir)) {
      if (!hasTranslation(readJson(path.join(dir, `${slug}.json`)))) continue;
      assert.equal(licenseDocProblem(loadLicenseDoc(DIR, slug), { slug }), '', slug);
    }
  }
});

test('저장소 사실이 없으면 번역하지 않습니다', async () => {
  const { tmp, deps, draftPath } = setup({ withFacts: false });
  try {
    const provider = fakeProvider({ name: 'api', answers: honest });
    await main([], { ...deps, provider });
    assert.equal(readJson(draftPath).translation, null);
    assert.equal(provider.calls.some((c) => c.stage.startsWith('translate')), false);
  } finally {
    tmp.cleanup();
  }
});

test('config/blocked.json: all 이면 AI를 부르지 않고, translation 이면 번역만 하지 않습니다', async () => {
  const { tmp, deps, logs, draftPath } = setup();
  try {
    const file = path.join(tmp.dirs.config, 'blocked.json');
    const provider = fakeProvider({ name: 'api', answers: honest });
    writeJson(file, { repos: [{ slug: SLUG, scope: 'all', reason: '원저작자 요청', since: '2026-12-27' }] });
    let r = await main([`--slug=${SLUG}`, '--force'], { ...deps, provider });
    assert.equal(r.ok, true);
    assert.equal(provider.calls.length, 0);
    assert.equal(fs.existsSync(draftPath), false);
    assert.ok(logs.some((l) => /건너뜀 acme--meeting-buddy: .*blocked\.json/.test(l)));

    writeJson(file, { repos: [{ slug: SLUG, scope: 'translation', reason: '', since: '2026-12-27' }] });
    await main([], { ...deps, provider });
    assert.equal(readJson(draftPath).translation, null);
    assert.deepEqual(provider.calls.map((c) => c.stage), ['classify', 'explain']);

    // 요청을 받기 전에 묶음으로 보낸 번역도 채우지 않습니다
    writeJson(path.join(tmp.dirs.data, 'batches', 'b1.json'), { batchId: 'b1', slugs: { [SLUG]: { fullName: 'acme/meeting-buddy', sourceSha256: 'x' } }, items: [] });
    const lines = await collectBatches({ provider: { fetchBatch: async () => ({ status: 'ended', results: new Map() }) }, dirs: tmp.dirs, now: NOW, blocked: new Map([[SLUG, 'translation']]) });
    assert.match(lines[0], /빼 달라는 요청/);
    assert.equal(readJson(draftPath).translation, null);

    // 목록을 읽을 수 없으면 초안을 만들지 않고 실패로 끝냅니다
    fs.writeFileSync(file, '{ 깨진 파일');
    r = await main(['--force'], { ...deps, provider });
    assert.equal(r.ok, false);
    assert.match(r.summary, /blocked\.json/);
    assert.equal(provider.calls.length, 2);
  } finally {
    tmp.cleanup();
  }
});

test('긴 설명서: 번역하지 않은 구역의 제목이 초안에 남고, 저장된 초안도 검사를 통과합니다', async () => {
  const chapters = Array.from({ length: 30 }, (_, i) => `## Chapter ${i}\n\n${'Plain words about work.\n\n'.repeat(80)}`).join('');
  const { tmp, deps, draftPath } = setup({ readme: `${README}\n\n${chapters}## Pricing\n\nThere is no spending cap.\n` });
  try {
    const provider = fakeProvider({ name: 'api', answers: honest });
    await main([], { ...deps, provider });
    const { translation } = readJson(draftPath);
    assert.equal(translation.truncated, true);
    assert.ok(translation.omittedSections.includes('Pricing') && translation.omittedSections.length <= 20);
    assert.ok(provider.calls.find((c) => c.stage === 'explain').req.user.includes('There is no spending cap.'));
    const v = await validateMain([], { dirs: tmp.dirs, log: () => {} });
    assert.equal(v.ok, true, JSON.stringify(v.results));
  } finally {
    tmp.cleanup();
  }
});

test('--no-translate: 번역 단계를 건너뜁니다', async () => {
  const { tmp, deps, draftPath } = setup();
  try {
    const provider = fakeProvider({ name: 'api', answers: honest });
    await main(['--no-translate'], { ...deps, provider });
    assert.equal(readJson(draftPath).translation, null);
    assert.deepEqual(provider.calls.map((c) => c.stage), ['classify', 'explain']);
  } finally {
    tmp.cleanup();
  }
});

test('설명이 검사에서 버려지면 번역에 돈을 쓰지 않고, 사유를 rejected.json 에 남깁니다', async () => {
  const { tmp, deps, draftPath } = setup();
  try {
    const provider = fakeProvider({ name: 'api', answers: (stage, req) => (stage === 'explain' ? { ...ANSWERS.explain, what: '회의록을 정리해 주는 검증된 공식 도구입니다.' } : honest(stage, req)) });
    const r = await main([], { ...deps, provider });
    assert.equal(r.ok, true);
    assert.match(r.summary, /1개 버림/);
    assert.equal(fs.existsSync(draftPath), false);
    assert.deepEqual(provider.calls.map((c) => c.stage), ['classify', 'explain']);
    const rej = readJson(autoRejectedPath(tmp.jobsDir, SLUG));
    assert.equal(rej.slug, SLUG);
    assert.ok(rej.problems.some((p) => p.field === 'what' && p.rule === 'forbidden' && p.action === 'rejected'));
    // 같은 설명서로는 다시 시도하지 않습니다(돈을 다시 쓰지 않음). --force 를 주면 다시 합니다.
    await main([], { ...deps, provider });
    assert.equal(provider.calls.length, 2);
    const good = fakeProvider({ name: 'api', answers: honest });
    await main(['--force'], { ...deps, provider: good });
    assert.equal(fs.existsSync(draftPath), true);
    assert.equal(fs.existsSync(autoRejectedPath(tmp.jobsDir, SLUG)), false, '성공하면 버린 기록을 지웁니다');
  } finally {
    tmp.cleanup();
  }
});

test('파일 방식 왕복: 요청을 쓰고 멈춘 뒤, 답 파일을 채우면 이어서 조립합니다', async () => {
  const { tmp, deps, logs, draftPath } = setup();
  try {
    const jobs = path.join(tmp.jobsDir, SLUG);
    // 1회차: 분류와 번역 요청을 쓰고 기다립니다(열쇠가 없으면 파일 방식이 기본)
    let r = await main([], { ...deps, env: {} });
    assert.equal(r.ok, true);
    assert.match(r.summary, /1개 답 기다림 \(file 방식\)/);
    assert.deepEqual(fs.readdirSync(jobs).sort(), ['classify.request.json', 'translate-1.request.json']);
    assert.ok(logs.some((l) => l.includes('답을 기다리는 요청 2개')));
    assert.equal(fs.existsSync(draftPath), false);
    const classifyReq = readJson(path.join(jobs, 'classify.request.json'));
    assert.ok(classifyReq.system && classifyReq.user && classifyReq.schema);

    // 답을 채웁니다(사람이 돌리는 Claude가 하는 일)
    writeJson(path.join(jobs, 'classify.response.json'), ANSWERS.classify);
    writeJson(path.join(jobs, 'translate-1.response.json'), fakeTranslate(readJson(path.join(jobs, 'translate-1.request.json'))));

    // 2회차: 설명 요청을 쓰고 기다립니다
    r = await main([], { ...deps, env: {} });
    assert.match(r.summary, /1개 답 기다림/);
    assert.ok(fs.existsSync(path.join(jobs, 'explain.request.json')));
    assert.ok(readJson(path.join(jobs, 'explain.request.json')).user.includes('- meeting-notes: 회의록 정리'));
    assert.equal(fs.existsSync(draftPath), false);
    writeJson(path.join(jobs, 'explain.response.json'), ANSWERS.explain);

    // 3회차: 조립
    r = await main([], { ...deps, env: {} });
    assert.match(r.summary, /초안 1개 씀 \(file 방식\)/);
    const d = readJson(draftPath);
    assert.deepEqual(d.ai, { model: 'manual', generatedAt: '2026-12-27T10:00:00+09:00', provider: 'file' });
    assert.equal(d.review.status, 'draft');
    assert.equal(d.operatorNote, '');
    assert.equal(d.translation.mode, 'full');
    assert.ok(d.translation.markdown.includes('npx meeting-buddy install'));
    // 파일 방식에서는 API 사용 기록이 생기지 않습니다
    assert.equal(fs.existsSync(usagePath(tmp.dirs.runs, '2026-12')), false);
  } finally {
    tmp.cleanup();
  }
});

test('파일 방식: 답의 모양이 틀리면 버리고, 답을 고쳐 다시 돌리면 됩니다', async () => {
  const { tmp, deps, draftPath } = setup({ translateAllowed: false });
  try {
    const jobs = path.join(tmp.jobsDir, SLUG);
    await main([], { ...deps, env: {} });
    writeJson(path.join(jobs, 'classify.response.json'), { tasks: 'none' });
    let r = await main([], { ...deps, env: {} });
    assert.match(r.summary, /1개 버림/);
    assert.equal(fs.existsSync(draftPath), false);
    writeJson(path.join(jobs, 'classify.response.json'), ANSWERS.classify);
    await main([], { ...deps, env: {} });
    writeJson(path.join(jobs, 'explain.response.json'), ANSWERS.explain);
    r = await main([], { ...deps, env: {} });
    assert.match(r.summary, /초안 1개 씀/);
    assert.equal(readJson(draftPath).translation, null);
  } finally {
    tmp.cleanup();
  }
});

test('API 방식(가짜 fetch): tools 없이 부르고, 월 상한에 닿으면 할 수 있는 데까지 저장한 뒤 멈춥니다', async () => {
  const tmp = makeTmp();
  try {
    const items = ['meeting-buddy', 'second-tool', 'third-tool'].map((name, i) =>
      seedRepo(tmp, { fullName: `acme/${name}`, readme: README.replaceAll('meeting-buddy', name), starsToday: 500 - i * 100, rank: i + 1 }),
    );
    const bodies = [];
    // 한 번에 드는 값(어림): 분류 0달러쯤, 설명 0.12달러, 번역 0.162달러
    const usageOf = { classify: { input_tokens: 2000, output_tokens: 300 }, explain: { input_tokens: 5000, output_tokens: 11000 }, translate: { input_tokens: 6000, output_tokens: 15000 } };
    const fetchImpl = async (url, init) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      const stage = body.model === 'claude-haiku-5-5' ? 'classify' : body.output_config.format.schema.properties.sections ? 'translate' : 'explain';
      const name = /저장소: acme\/([a-z-]+)/.exec(body.messages[0].content)[1];
      const swap = (o) => JSON.parse(JSON.stringify(o).replaceAll('meeting-buddy', name));
      const data = stage === 'classify' ? ANSWERS.classify : stage === 'explain' ? swap(ANSWERS.explain) : fakeTranslate({ user: body.messages[0].content });
      return jsonResponse(200, messageOf(data, { model: body.model, usage: usageOf[stage] }));
    };
    const logs = [];
    const r = await main([], {
      dirs: tmp.dirs, jobsDir: tmp.jobsDir, snapshot: snapshotOf(items), log: (s) => logs.push(s), now: NOW, fetchImpl, sleep: async () => {},
      env: { ANTHROPIC_API_KEY: 'sk-test-FAKE', API_MONTHLY_CAP_USD: '0.5' },
    });
    assert.equal(r.ok, true, '상한에 닿아 일부만 해도 성공으로 끝냅니다');
    assert.match(r.summary, /초안 2개 씀/);
    assert.match(r.summary, /월 상한에 닿아 멈춤/);
    const first = readJson(path.join(tmp.dirs.drafts, 'acme--meeting-buddy.json'));
    const second = readJson(path.join(tmp.dirs.drafts, 'acme--second-tool.json'));
    assert.equal(first.translation.mode, 'full');
    assert.equal(second.translation, null, '번역 도중 상한에 닿으면 번역 없이 초안을 남깁니다');
    assert.equal(second.koName, '회의록 정리 도우미');
    assert.equal(fs.existsSync(path.join(tmp.dirs.drafts, 'acme--third-tool.json')), false, '상한에 닿은 뒤에는 다음 저장소를 시작하지 않습니다');
    assert.deepEqual(bodies.map((b) => (b.model === 'claude-haiku-5-5' ? 'c' : b.output_config.format.schema.properties.sections ? 't' : 'e')).join(''), 'cetce');
    for (const body of bodies) {
      assert.equal('tools' in body, false);
      assert.equal(body.output_config.format.type, 'json_schema');
    }
    const u = readUsage(tmp.dirs.runs, '2026-12');
    assert.equal(u.calls, bodies.length);
    assert.ok(u.estimatedUsd <= 0.5, `상한을 넘지 않습니다: ${u.estimatedUsd}`);
    assert.ok(u.estimatedUsd > 0.4);
    assert.ok(logs.some((l) => /상한에 닿아 더 부르지 않습니다/.test(l)));
    assert.ok(!logs.join('\n').includes('sk-test-FAKE'), '열쇠를 찍지 않습니다');
    const run = readJson(path.join(tmp.dirs.runs, '2026-12-27.json'));
    assert.equal(run.steps[0].apiCalls, bodies.length);
    assert.match(run.steps[0].summary, /월 상한/);
  } finally {
    tmp.cleanup();
  }
});

test('번역 단계만 실패하면(거절·오류) 번역 없이 초안을 씁니다', async () => {
  const { tmp, deps, draftPath } = setup();
  try {
    const fetchImpl = async (url, init) => {
      const body = JSON.parse(init.body);
      if (body.model === 'claude-haiku-5-5') return jsonResponse(200, messageOf(ANSWERS.classify, { model: body.model }));
      if (!body.output_config.format.schema.properties.sections) return jsonResponse(200, messageOf(ANSWERS.explain, { model: body.model }));
      return jsonResponse(200, { ...messageOf('', { model: body.model, stop: 'refusal' }), stop_details: { type: 'refusal', category: 'cyber', explanation: null } });
    };
    const r = await main([], { ...deps, fetchImpl, sleep: async () => {}, env: { ANTHROPIC_API_KEY: 'sk-test-FAKE' } });
    assert.match(r.summary, /초안 1개 씀/);
    const d = readJson(draftPath);
    assert.equal(d.translation, null);
    assert.ok(r.results[0].problems.some((p) => p.field === 'translation.translate-1' && /거절/.test(p.message)));
  } finally {
    tmp.cleanup();
  }
});

test('API 방식인데 열쇠가 없으면 실패로 끝납니다', async () => {
  const { tmp, deps } = setup();
  try {
    const r = await main(['--provider=api'], { ...deps, env: {} });
    assert.equal(r.ok, false);
    assert.match(r.summary, /열쇠\(API 키\)가 없습니다/);
    assert.equal(readJson(path.join(tmp.dirs.runs, '2026-12-27.json')).steps[0].ok, false);
  } finally {
    tmp.cleanup();
  }
});

test('열쇠가 틀리면(401) 다른 저장소를 더 부르지 않고 실패로 끝납니다', async () => {
  const tmp = makeTmp();
  try {
    const items = [seedRepo(tmp, { fullName: 'acme/meeting-buddy', readme: README }), seedRepo(tmp, { fullName: 'acme/second-tool', readme: README, rank: 2 })];
    let calls = 0;
    const fetchImpl = async () => {
      calls++;
      return jsonResponse(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
    };
    const r = await main([], { dirs: tmp.dirs, jobsDir: tmp.jobsDir, snapshot: snapshotOf(items), log: () => {}, now: NOW, fetchImpl, env: { ANTHROPIC_API_KEY: 'sk-wrong' } });
    assert.equal(r.ok, false);
    assert.equal(calls, 1);
    assert.ok(!r.summary.includes('sk-wrong'));
  } finally {
    tmp.cleanup();
  }
});

test('스냅샷이 없으면 실패, 잘못된 옵션도 실패', async () => {
  const { tmp, deps } = setup();
  try {
    assert.equal((await main([], { ...deps, snapshot: null, provider: fakeProvider({ answers: honest }) })).ok, false);
    assert.equal((await main(['--limit=-1'], deps)).ok, false);
  } finally {
    tmp.cleanup();
  }
});

/** 기다리는 묶음 기록을 다른 폴더로 베낍니다(끝난 묶음은 지워지므로). */
function copyBatches(tmp) {
  const to = path.join(tmp.root, 'batches-copy');
  fs.cpSync(path.join(tmp.dirs.data, 'batches'), to, { recursive: true });
  return to;
}

test('번역을 묶음(Batch)으로: 초안을 먼저 쓰고, 다음 실행 때 번역을 채웁니다', async () => {
  const { tmp, deps, draftPath } = setup();
  try {
    let batchItems = null;
    let ended = false;
    const fetchImpl = async (url, init) => {
      if (url.endsWith('/v1/messages')) {
        const body = JSON.parse(init.body);
        const data = body.model === 'claude-haiku-5-5' ? ANSWERS.classify : ANSWERS.explain;
        return jsonResponse(200, messageOf(data, { model: body.model }));
      }
      if (url.endsWith('/v1/messages/batches') && init.method === 'POST') {
        batchItems = JSON.parse(init.body).requests;
        return jsonResponse(200, { id: 'msgbatch_01Test', processing_status: 'in_progress', request_counts: { processing: batchItems.length } });
      }
      if (url.endsWith('/v1/messages/batches/msgbatch_01Test')) {
        return jsonResponse(200, { id: 'msgbatch_01Test', processing_status: ended ? 'ended' : 'in_progress', request_counts: {} });
      }
      if (url.endsWith('/v1/messages/batches/msgbatch_01Test/results')) {
        const lines = batchItems.map((it) => JSON.stringify({ custom_id: it.custom_id, result: { type: 'succeeded', message: messageOf(fakeTranslate({ user: it.params.messages[0].content })) } }));
        return jsonResponse(200, lines.reverse().join('\n'));
      }
      throw new Error(`예상하지 못한 주소: ${url}`);
    };
    const env = { ANTHROPIC_API_KEY: 'sk-test-FAKE' };
    let r = await main(['--translate=batch'], { ...deps, fetchImpl, env });
    assert.match(r.summary, /초안 1개 씀/);
    assert.match(r.summary, /묶음으로 보냈습니다/);
    assert.equal(readJson(draftPath).translation, null);
    assert.equal(batchItems.length, 1);
    assert.equal('tools' in batchItems[0].params, false);
    assert.match(batchItems[0].custom_id, /^[a-zA-Z0-9_-]{1,64}$/);
    assert.ok(readUsage(tmp.dirs.runs, '2026-12').pendingBatches.msgbatch_01Test);

    // 아직 처리 중
    r = await main([], { ...deps, fetchImpl, env });
    assert.match(r.summary, /아직 처리 중/);
    assert.equal(readJson(draftPath).translation, null);

    // 끝남: 번역을 초안에 채웁니다(운영자가 그사이 쓴 한마디는 그대로 둡니다)
    const edited = readJson(draftPath);
    edited.operatorNote = '써 보니 5분이면 됩니다.';
    writeJson(draftPath, edited);
    ended = true;
    // 그사이 이용 조건 원문이 없어졌으면 채우지 않습니다
    const lic = path.join(tmp.dirs.licenses, `${SLUG}.json`);
    const doc = readJson(lic);
    fs.rmSync(lic);
    const noPair = await collectBatches({ provider: { fetchBatch: async () => ({ status: 'ended', results: new Map(batchItems.map((it) => [it.custom_id, { status: 'ok', data: fakeTranslate({ user: it.params.messages[0].content }) }])) }) }, dirs: { ...tmp.dirs, batches: copyBatches(tmp) }, now: NOW });
    assert.match(noPair[0], /이용 조건 원문.*묶음 번역을 쓰지 않았습니다/);
    assert.equal(readJson(draftPath).translation, null);
    writeJson(lic, doc);
    r = await main([], { ...deps, fetchImpl, env });
    assert.match(r.summary, /묶음 번역을 초안에 채웠습니다/);
    const d = readJson(draftPath);
    assert.equal(d.translation.mode, 'full');
    assert.equal('omittedSections' in d.translation, false, '자르지 않았으면 이 칸을 두지 않습니다');
    assert.ok(d.translation.markdown.includes('```sh\nnpx meeting-buddy install\n```'));
    assert.equal(d.operatorNote, '써 보니 5분이면 됩니다.');
    assert.equal(d.review.status, 'draft');
    assert.deepEqual(readUsage(tmp.dirs.runs, '2026-12').pendingBatches, {});
    assert.equal(fs.readdirSync(path.join(tmp.dirs.data, 'batches')).length, 0);
  } finally {
    tmp.cleanup();
  }
});

test('validate-run: 쓰인 초안은 통과하고, 손댄 초안은 문제로 알립니다', async () => {
  const { tmp, deps, draftPath } = setup();
  try {
    await main([], { ...deps, provider: fakeProvider({ name: 'api', answers: honest }) });
    const logs = [];
    let r = await validateMain([], { dirs: tmp.dirs, log: (s) => logs.push(s) });
    assert.equal(r.ok, true);
    assert.match(r.summary, /글 1개 검사: 통과 1개, 문제 0개/);

    const d = readJson(draftPath);
    d.cautions.push('공식 도구라서 안전합니다. https://evil.example/x');
    d.howto.steps[2].copy = 'npx meeting-buddy-pro install';
    writeJson(draftPath, d);
    r = await validateMain([], { dirs: tmp.dirs, log: (s) => logs.push(s) });
    assert.equal(r.ok, false);
    assert.match(r.summary, /문제 1개/);
    const rules = r.results[0].failures.map((p) => p.rule);
    assert.ok(rules.includes('forbidden') && rules.includes('address') && rules.includes('command'));
    assert.deepEqual(readJson(draftPath), d, '검사는 파일을 고치지 않습니다');
    assert.ok(logs.some((l) => l.includes('[forbidden]')));
  } finally {
    tmp.cleanup();
  }
});

test('validate-run --all: 저장소가 이용 조건을 없애거나 바꿔도 초안 때문에 배포가 멈추지 않습니다', async () => {
  const { tmp, deps, draftPath } = setup();
  try {
    await main([], { ...deps, provider: fakeProvider({ name: 'api', answers: honest }) });
    const draft = readJson(draftPath);
    assert.ok(draft.howto && draft.translation);
    const repoFile = path.join(tmp.dirs.repos, `${SLUG}.json`);
    const repo = readJson(repoFile);
    for (const [license, fields] of [
      [{ ...repo.license, spdx: null, translateAllowed: false }, ['howto', 'translation']],
      [{ ...repo.license, translateAllowed: false, reason: '설명서에 비영리 표기가 있습니다.' }, ['translation']],
    ]) {
      writeJson(repoFile, { ...repo, license });
      const logs = [];
      const r = await validateMain(['--all'], { dirs: tmp.dirs, log: (l) => logs.push(l) });
      assert.equal(r.ok, true, r.summary);
      assert.deepEqual(r.results[0].warnings.map((p) => p.field), fields);
      assert.match(logs.join('\n'), /확인 필요 acme--meeting-buddy \(초안\)/);
      assert.equal((await validateMain(['--all', '--strict'], { dirs: tmp.dirs, log: () => {} })).ok, false);
    }
    // 저장소가 바뀐 것이 아니라 글이 틀린 것은 초안에서도 실패입니다
    writeJson(repoFile, repo);
    writeJson(draftPath, { ...draft, translation: { ...draft.translation, markdown: `${draft.translation.markdown}\nhttps://evil.example.com/x\n` } });
    assert.equal((await validateMain(['--all'], { dirs: tmp.dirs, log: () => {} })).ok, false);
    // 번역문은 있는데 짝이 되는 이용 조건 원문이 없으면 실패입니다
    writeJson(draftPath, draft);
    fs.rmSync(path.join(tmp.dirs.licenses, `${SLUG}.json`));
    const r = await validateMain(['--all'], { dirs: tmp.dirs, log: () => {} });
    assert.equal(r.ok, false);
    assert.deepEqual(r.results[0].failures.map((p) => p.rule), ['license-doc']);
    writeJson(draftPath, { ...draft, translation: null });
    assert.equal((await validateMain(['--all'], { dirs: tmp.dirs, log: () => {} })).ok, true);
  } finally {
    tmp.cleanup();
  }
});

test('validate-run --all: 승인된 글도 봅니다(원문 대조 문제는 확인 필요로만, 금지어는 실패)', async () => {
  const { tmp, deps, draftPath } = setup();
  try {
    await main([], { ...deps, provider: fakeProvider({ name: 'api', answers: honest }) });
    const approved = readJson(draftPath);
    approved.review.status = 'approved';
    approved.review.approvedAt = '2026-12-27T11:00:00+09:00';
    approved.review.checked = { what: true, who: true, caution: true };
    approved.operatorNote = '직접 올려 보니 잘 됩니다.';
    writeJson(path.join(tmp.dirs.tools, `${SLUG}.json`), approved);
    fs.rmSync(draftPath);
    let r = await validateMain(['--all'], { dirs: tmp.dirs, log: () => {} });
    assert.equal(r.ok, true);
    assert.equal(r.results[0].kind, 'approved');

    // 버린 기록이 함께 있을 때: 버린 시각이 더 늦으면 실패, 더 이르면 통과, 읽을 수 없으면 알리기만 합니다
    const rejectedPath = path.join(tmp.dirs.rejected, `${SLUG}.json`);
    const lines = [];
    for (const [rejectedAt, ok] of [['2026-12-27T11:00:01+09:00', false], ['2026-12-27T02:00:01Z', false], ['2026-12-27T10:59:59+09:00', true], ['언젠가', true]]) {
      writeJson(rejectedPath, { slug: SLUG, reason: '시험', rejectedAt });
      r = await validateMain(['--all'], { dirs: tmp.dirs, log: (l) => lines.push(l) });
      assert.equal(r.ok, ok, rejectedAt);
    }
    assert.equal(r.results[0].warnings.length, 1);
    assert.match(lines.join('\n'), /승인한 뒤에 버린 글입니다\(버린 시각 2026-12-27T11:00:01\+09:00\)/);
    fs.rmSync(rejectedPath);

    // 확인 세 칸 가운데 하나라도 비었으면 실패
    writeJson(path.join(tmp.dirs.tools, `${SLUG}.json`), { ...approved, review: { ...approved.review, checked: { what: true, who: true, caution: false } } });
    assert.equal((await validateMain(['--all'], { dirs: tmp.dirs, log: () => {} })).ok, false);
    writeJson(path.join(tmp.dirs.tools, `${SLUG}.json`), approved);

    // 승인 뒤 설명서가 바뀌어 인용이 사라진 경우: 확인 필요로만 알립니다
    fs.writeFileSync(path.join(tmp.dirs.readmeCache, `${SLUG}.md`), README.replace('Drafts a follow-up email to attendees.', 'Sends reminders.'), 'utf8');
    r = await validateMain(['--all'], { dirs: tmp.dirs, log: () => {} });
    assert.equal(r.ok, true);
    assert.ok(r.results[0].warnings.length > 0);
    assert.equal((await validateMain(['--all', '--strict'], { dirs: tmp.dirs, log: () => {} })).ok, false);

    // 승인한 뒤에 저장소가 이용 조건을 없앤 경우: 배포를 멈추지 않고 확인 필요로 알립니다
    const repoFile = path.join(tmp.dirs.repos, `${SLUG}.json`);
    const repo = readJson(repoFile);
    writeJson(repoFile, { ...repo, license: { ...repo.license, spdx: null, translateAllowed: false } });
    r = await validateMain(['--all'], { dirs: tmp.dirs, log: () => {} });
    assert.equal(r.ok, true);
    assert.ok(r.results[0].warnings.some((p) => p.rule === 'license' && p.field === 'howto'));
    writeJson(repoFile, repo);

    // 금지어는 승인된 글에서도 실패입니다
    approved.what = '회의록을 정리해 주는 검증된 도구입니다.';
    writeJson(path.join(tmp.dirs.tools, `${SLUG}.json`), approved);
    assert.equal((await validateMain(['--all'], { dirs: tmp.dirs, log: () => {} })).ok, false);
    // 옵션 없이 돌리면 초안만 보므로 승인된 글은 보지 않습니다
    assert.equal((await validateMain([], { dirs: tmp.dirs, log: () => {} })).results.length, 0);
    assert.equal((await validateMain(['--slug=nope--none'], { dirs: tmp.dirs, log: () => {} })).ok, false);
  } finally {
    tmp.cleanup();
  }
});
