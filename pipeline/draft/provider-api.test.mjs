// API 방식 시험. 실제 인터넷 호출은 하지 않고 가짜 fetch만 씁니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../lib/store.mjs';
import {
  createApiProvider, costUsd, projectMaxUsd, monthlyCapUsd, readUsage, usagePath, PRICES, API_VERSION,
  ApiError, CapExceededError, DEFAULT_CAP_USD,
} from './provider-api.mjs';
import { buildClassifyRequest, buildExplainRequest, buildTranslateRequests } from './prompts.mjs';
import { makeTmp, jsonResponse, messageOf, readJson, writeJson } from './testkit.mjs';

const config = loadConfig();
const README = '# Tool\n\nThis tool summarizes long documents for office workers.\n';
const classifyReq = () => buildClassifyRequest({ fullName: 'acme/tool', description: '', readme: README, config });
const explainReq = () => buildExplainRequest({ fullName: 'acme/tool', description: '', readme: README, config, taskIds: [] });
const NOW = () => new Date('2026-12-27T01:00:00Z'); // 한국 시간 2026-12-27 10:00
const KEY = 'sk-test-THIS-IS-A-FAKE-KEY';

/** 차례대로 응답을 내주는 가짜 fetch. 부른 기록은 calls에 남습니다. */
function fakeFetch(responses) {
  const calls = [];
  const queue = [...responses];
  const fn = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
    const next = queue.shift();
    if (next === undefined) throw new Error('가짜 fetch: 준비한 응답이 모자랍니다');
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next(url, init) : next;
  };
  fn.calls = calls;
  return fn;
}

function provider(tmp, fetchImpl, extra = {}) {
  const sleeps = [];
  const p = createApiProvider({ apiKey: KEY, fetchImpl, runsDir: tmp.dirs.runs, now: NOW, sleep: async (ms) => sleeps.push(ms), capUsd: 30, ...extra });
  p.sleeps = sleeps;
  return p;
}

test('요청 모양: Messages API 주소·머리글·구조화 출력을 쓰고 tools 는 없습니다', async () => {
  const tmp = makeTmp();
  try {
    const f = fakeFetch([jsonResponse(200, messageOf({ tasks: [] }, { model: 'claude-haiku-5-5' }))]);
    const p = provider(tmp, f);
    const req = classifyReq();
    const r = await p.complete(req);
    assert.equal(r.status, 'ok');
    assert.deepEqual(r.data, { tasks: [] });
    assert.equal(r.provider, 'api');
    const c = f.calls[0];
    assert.equal(c.url, 'https://api.anthropic.com/v1/messages');
    assert.equal(c.method, 'POST');
    assert.equal(c.headers['x-api-key'], KEY);
    assert.equal(c.headers['anthropic-version'], API_VERSION);
    assert.equal(API_VERSION, '2026-10-21');
    assert.equal(c.headers['content-type'], 'application/json');
    assert.equal(c.body.model, 'claude-haiku-5-5');
    assert.equal(c.body.max_tokens, req.maxTokens);
    assert.deepEqual(c.body.system, [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }]);
    assert.deepEqual(c.body.messages, [{ role: 'user', content: req.user }]);
    assert.deepEqual(c.body.output_config, { effort: 'low', format: { type: 'json_schema', schema: req.schema } });
    for (const k of ['tools', 'tool_choice', 'temperature', 'top_p', 'top_k', 'thinking', 'stream', 'mcp_servers']) assert.equal(k in c.body, false, k);
    assert.deepEqual(Object.keys(c.body).sort(), ['max_tokens', 'messages', 'model', 'output_config', 'system']);
  } finally {
    tmp.cleanup();
  }
});

test('가격표: 문서에서 확인한 값과 금액 계산', () => {
  assert.deepEqual(
    { i: PRICES['claude-haiku-5-5'].input, o: PRICES['claude-haiku-5-5'].output, cw: PRICES['claude-haiku-5-5'].cacheWrite5m, cr: PRICES['claude-haiku-5-5'].cacheRead },
    { i: 0.1, o: 0.5, cw: 0.125, cr: 0.01 },
  );
  assert.deepEqual(
    { i: PRICES['claude-sonnet-5-6'].input, o: PRICES['claude-sonnet-5-6'].output, cw: PRICES['claude-sonnet-5-6'].cacheWrite5m, cr: PRICES['claude-sonnet-5-6'].cacheRead },
    { i: 2, o: 10, cw: 2.5, cr: 0.1 },
  );
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
  close(costUsd('claude-sonnet-5-6', { input_tokens: 1_000_000, output_tokens: 1_000_000 }), 12);
  close(costUsd('claude-haiku-5-5', { input_tokens: 10_000, output_tokens: 1_000 }), 0.001 + 0.0005);
  // 캐시 쓰기·읽기
  close(costUsd('claude-sonnet-5-6', { input_tokens: 0, cache_creation_input_tokens: 1_000_000, cache_read_input_tokens: 1_000_000, output_tokens: 0 }), 2.5 + 0.1);
  close(costUsd('claude-sonnet-5-6', { input_tokens: 0, cache_creation_input_tokens: 1_000_000, cache_creation: { ephemeral_1h_input_tokens: 1_000_000, ephemeral_5m_input_tokens: 0 }, output_tokens: 0 }), 4);
  // Haiku 5.5: 입력이 10만 토큰을 넘는 요청은 비싼 값
  close(costUsd('claude-haiku-5-5', { input_tokens: 200_000, output_tokens: 10_000 }), 0.2 * 0.5 + 0.01 * 2.5);
  close(costUsd('claude-haiku-5-5', { input_tokens: 100_000, output_tokens: 10_000 }), 0.01 + 0.005);
  // Batch API는 절반
  close(costUsd('claude-sonnet-5-6', { input_tokens: 1_000_000, output_tokens: 1_000_000 }, { batch: true }), 6);
  assert.throws(() => costUsd('unknown-model', { input_tokens: 1, output_tokens: 1 }));
});

test('usage 를 data/runs/api-usage-<YYYY-MM>.json 에 더합니다', async () => {
  const tmp = makeTmp();
  try {
    const f = fakeFetch([
      jsonResponse(200, messageOf({ tasks: [] }, { model: 'claude-haiku-5-5', usage: { input_tokens: 3000, output_tokens: 200, cache_creation_input_tokens: 1000, cache_read_input_tokens: 0 } })),
      jsonResponse(200, messageOf({ ok: true }, { model: 'claude-sonnet-5-6', usage: { input_tokens: 7000, output_tokens: 2000, cache_read_input_tokens: 900 } })),
    ]);
    const p = provider(tmp, f);
    await p.complete(classifyReq());
    await p.complete(explainReq());
    const file = usagePath(tmp.dirs.runs, '2026-12');
    assert.equal(path.basename(file), 'api-usage-2026-12.json');
    const u = readJson(file);
    assert.equal(u.month, '2026-12');
    assert.equal(u.calls, 2);
    assert.equal(u.capUsd, 30);
    assert.deepEqual(u.byModel['claude-haiku-5-5'], { calls: 1, inputTokens: 3000, cacheWriteTokens: 1000, cacheReadTokens: 0, outputTokens: 200, estimatedUsd: 0.000525 });
    assert.equal(u.byModel['claude-sonnet-5-6'].outputTokens, 2000);
    const expected = (3000 * 0.1 + 1000 * 0.125 + 200 * 0.5 + 7000 * 2 + 900 * 0.1 + 2000 * 10) / 1e6;
    assert.ok(Math.abs(u.estimatedUsd - expected) < 1e-6);
    assert.ok(Math.abs(p.spentUsd - expected) < 1e-9);
    assert.equal(p.calls, 2);
    assert.ok(!fs.readFileSync(file, 'utf8').includes(KEY), '열쇠를 기록에 남기지 않습니다');
  } finally {
    tmp.cleanup();
  }
});

test('429·5xx 는 기다렸다가 다시 부르고(최대 3번), 그래도 안 되면 멈춥니다', async () => {
  const tmp = makeTmp();
  try {
    const ok = jsonResponse(200, messageOf({ tasks: [] }, { model: 'claude-haiku-5-5' }));
    const err = (status, type) => jsonResponse(status, { type: 'error', error: { type, message: 'x' }, request_id: 'req_1' });
    // 429 한 번 뒤 성공
    let f = fakeFetch([err(429, 'rate_limit_error'), ok]);
    let p = provider(tmp, f);
    assert.equal((await p.complete(classifyReq())).status, 'ok');
    assert.equal(f.calls.length, 2);
    assert.equal(p.sleeps.length, 1);
    // 529, 500, 503 뒤 성공: 처음 1번 + 다시 3번
    f = fakeFetch([err(529, 'overloaded_error'), err(500, 'api_error'), err(503, 'api_error'), ok]);
    p = provider(tmp, f);
    assert.equal((await p.complete(classifyReq())).status, 'ok');
    assert.equal(f.calls.length, 4);
    // 네 번 모두 실패: 다섯 번째는 부르지 않습니다
    f = fakeFetch([err(500, 'api_error'), err(500, 'api_error'), err(500, 'api_error'), err(500, 'api_error'), ok]);
    p = provider(tmp, f);
    await assert.rejects(p.complete(classifyReq()), (e) => e instanceof ApiError && e.status === 500 && !e.fatal);
    assert.equal(f.calls.length, 4);
    assert.equal(p.sleeps.length, 3);
    // 연결 실패도 다시 시도
    f = fakeFetch([new TypeError('fetch failed'), ok]);
    p = provider(tmp, f);
    assert.equal((await p.complete(classifyReq())).status, 'ok');
    assert.equal(f.calls.length, 2);
  } finally {
    tmp.cleanup();
  }
});

test('retry-after 머리글만큼 기다리고, x-should-retry:false 나 400·401 은 다시 부르지 않습니다', async () => {
  const tmp = makeTmp();
  try {
    const ok = jsonResponse(200, messageOf({ tasks: [] }, { model: 'claude-haiku-5-5' }));
    let f = fakeFetch([jsonResponse(429, { type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }, { 'retry-after': '2' }), ok]);
    let p = provider(tmp, f);
    await p.complete(classifyReq());
    assert.deepEqual(p.sleeps, [2000]);

    f = fakeFetch([jsonResponse(500, { type: 'error', error: { type: 'api_error', message: 'no' } }, { 'x-should-retry': 'false' }), ok]);
    p = provider(tmp, f);
    await assert.rejects(p.complete(classifyReq()), ApiError);
    assert.equal(f.calls.length, 1);

    f = fakeFetch([jsonResponse(400, { type: 'error', error: { type: 'invalid_request_error', message: 'bad schema' } }), ok]);
    p = provider(tmp, f);
    await assert.rejects(p.complete(classifyReq()), (e) => e.status === 400 && !e.fatal && !e.message.includes(KEY));
    assert.equal(f.calls.length, 1);

    f = fakeFetch([jsonResponse(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), ok]);
    p = provider(tmp, f);
    await assert.rejects(p.complete(classifyReq()), (e) => e.status === 401 && e.fatal === true && !e.message.includes(KEY));
    assert.equal(f.calls.length, 1);

    // Anthropic 쪽 지출 한도에 닿은 429는 다시 불러도 소용없으므로 바로 멈춥니다
    f = fakeFetch([jsonResponse(429, { type: 'error', error: { type: 'rate_limit_error', message: 'limit', details: { error_code: 'enforced_spend_limit_reached' } } }), ok]);
    p = provider(tmp, f);
    await assert.rejects(p.complete(classifyReq()), (e) => e.fatal === true && e.code === 'enforced_spend_limit_reached');
    assert.equal(f.calls.length, 1);
  } finally {
    tmp.cleanup();
  }
});

test('끝까지 오지 않은 답(max_tokens, refusal)은 쓰지 않지만 토큰은 셉니다', async () => {
  const tmp = makeTmp();
  try {
    for (const stop of ['max_tokens', 'refusal', 'pause_turn']) {
      const f = fakeFetch([jsonResponse(200, { ...messageOf('{"tasks":[', { model: 'claude-haiku-5-5', stop }), stop_details: stop === 'refusal' ? { type: 'refusal', category: 'cyber', explanation: null } : null })]);
      const p = provider(tmp, f);
      await assert.rejects(p.complete(classifyReq()), (e) => e instanceof ApiError && e.stopReason === stop);
      assert.equal(f.calls.length, 1);
    }
    assert.equal(readUsage(tmp.dirs.runs, '2026-12').calls, 3);
    // 글이 JSON이 아니면 버립니다
    const f = fakeFetch([jsonResponse(200, messageOf('미안하지만 JSON이 아닙니다', { model: 'claude-haiku-5-5' }))]);
    await assert.rejects(provider(tmp, f).complete(classifyReq()), (e) => e.stopReason === 'bad_json');
  } finally {
    tmp.cleanup();
  }
});

test('schema_enforcement_failed 는 한 번 더 보내 봅니다', async () => {
  const tmp = makeTmp();
  try {
    const failed = jsonResponse(200, { ...messageOf('', { model: 'claude-sonnet-5-6', stop: 'schema_enforcement_failed' }), content: [] });
    let f = fakeFetch([failed, jsonResponse(200, messageOf({ a: 1 }))]);
    let p = provider(tmp, f);
    assert.deepEqual((await p.complete(explainReq())).data, { a: 1 });
    assert.equal(f.calls.length, 2);
    f = fakeFetch([failed, failed, jsonResponse(200, messageOf({ a: 1 }))]);
    p = provider(tmp, f);
    await assert.rejects(p.complete(explainReq()), (e) => e.stopReason === 'schema_enforcement_failed');
    assert.equal(f.calls.length, 2);
  } finally {
    tmp.cleanup();
  }
});

test('월 상한: 추정 금액이 상한에 닿으면 더 부르지 않고 멈춥니다', async () => {
  const tmp = makeTmp();
  try {
    writeJson(usagePath(tmp.dirs.runs, '2026-12'), { month: '2026-12', estimatedUsd: 30.01, calls: 400, byModel: {} });
    const f = fakeFetch([jsonResponse(200, messageOf({ tasks: [] }))]);
    const p = provider(tmp, f);
    await assert.rejects(p.complete(classifyReq()), (e) => e instanceof CapExceededError && e.capUsd === 30 && e.spentUsd > 30 && /상한/.test(e.message));
    assert.equal(f.calls.length, 0, '상한에 닿으면 인터넷으로 나가지 않습니다');
  } finally {
    tmp.cleanup();
  }
});

test('월 상한: 이번 요청을 보내면 넘을 것 같아도 멈추고, 쓰다가 닿으면 그다음부터 멈춥니다', async () => {
  const tmp = makeTmp();
  try {
    const req = explainReq();
    const worst = projectMaxUsd(req);
    assert.ok(worst > 0.1 && worst < 0.5, `한 번에 많아야 ${worst}달러`);
    // 남은 돈이 한 번 어림보다 적으면 부르지 않습니다
    writeJson(usagePath(tmp.dirs.runs, '2026-12'), { month: '2026-12', estimatedUsd: 30 - worst / 2, calls: 1, byModel: {} });
    let f = fakeFetch([jsonResponse(200, messageOf({ a: 1 }))]);
    await assert.rejects(provider(tmp, f).complete(req), CapExceededError);
    assert.equal(f.calls.length, 0);
    // 상한을 낮게 두고 두 번 부르면: 첫 번째는 되고, 쓴 금액이 쌓여 두 번째는 멈춥니다
    fs.rmSync(usagePath(tmp.dirs.runs, '2026-12'));
    const big = { input_tokens: 20000, output_tokens: 11000 }; // 약 0.15달러
    f = fakeFetch([jsonResponse(200, messageOf({ a: 1 }, { usage: big })), jsonResponse(200, messageOf({ a: 2 }, { usage: big }))]);
    const p = provider(tmp, f, { capUsd: worst + 0.1 });
    assert.deepEqual((await p.complete(req)).data, { a: 1 });
    await assert.rejects(p.complete(req), CapExceededError);
    assert.equal(f.calls.length, 1);
  } finally {
    tmp.cleanup();
  }
});

test('월 상한 값: 기본 30달러, 환경변수 API_MONTHLY_CAP_USD 로 바꿉니다', () => {
  assert.equal(DEFAULT_CAP_USD, 30);
  assert.equal(monthlyCapUsd({}), 30);
  assert.equal(monthlyCapUsd({ API_MONTHLY_CAP_USD: '12.5' }), 12.5);
  assert.equal(monthlyCapUsd({ API_MONTHLY_CAP_USD: '0' }), 0);
  assert.equal(monthlyCapUsd({ API_MONTHLY_CAP_USD: 'abc' }), 30);
  assert.equal(monthlyCapUsd({ API_MONTHLY_CAP_USD: '' }), 30);
  assert.equal(monthlyCapUsd({ API_MONTHLY_CAP_USD: '-5' }), 30);
});

test('달이 바뀌면 새 파일에 다시 0부터 셉니다', async () => {
  const tmp = makeTmp();
  try {
    writeJson(usagePath(tmp.dirs.runs, '2026-12'), { month: '2026-12', estimatedUsd: 31, calls: 1, byModel: {} });
    const f = fakeFetch([jsonResponse(200, messageOf({ tasks: [] }, { model: 'claude-haiku-5-5' }))]);
    const p = provider(tmp, f, { now: () => new Date('2027-01-01T00:30:00Z') });
    assert.equal((await p.complete(classifyReq())).status, 'ok');
    assert.equal(readUsage(tmp.dirs.runs, '2027-01').calls, 1);
  } finally {
    tmp.cleanup();
  }
});

test('열쇠가 없으면 인터넷으로 나가지 않고 멈춥니다', async () => {
  const tmp = makeTmp();
  try {
    const f = fakeFetch([]);
    const p = createApiProvider({ apiKey: '', fetchImpl: f, runsDir: tmp.dirs.runs, now: NOW });
    await assert.rejects(p.complete(classifyReq()), (e) => e instanceof ApiError && e.fatal && /열쇠/.test(e.message));
    assert.equal(f.calls.length, 0);
  } finally {
    tmp.cleanup();
  }
});

test('받아 둔 답이 있으면 다시 부르지 않고, 요청이 바뀌면 새로 부릅니다', async () => {
  const tmp = makeTmp();
  try {
    const f = fakeFetch([jsonResponse(200, messageOf({ tasks: [] }, { model: 'claude-haiku-5-5' })), jsonResponse(200, messageOf({ tasks: [{ quote: 'q', id: 'email' }] }, { model: 'claude-haiku-5-5' }))]);
    const p = provider(tmp, f, { jobsDir: tmp.jobsDir });
    const a = await p.complete(classifyReq(), { slug: 'acme--tool' });
    const b = await p.complete(classifyReq(), { slug: 'acme--tool' });
    assert.equal(a.cached, false);
    assert.equal(b.cached, true);
    assert.deepEqual(b.data, { tasks: [] });
    assert.equal(f.calls.length, 1);
    const changed = buildClassifyRequest({ fullName: 'acme/tool', description: '', readme: README + '\nNew line.\n', config });
    const c = await p.complete(changed, { slug: 'acme--tool' });
    assert.equal(c.cached, false);
    assert.equal(f.calls.length, 2);
    const dir = path.join(tmp.jobsDir, 'acme--tool');
    assert.deepEqual(fs.readdirSync(dir).sort(), ['classify.meta.json', 'classify.request.json', 'classify.response.json']);
    assert.ok(!fs.readdirSync(dir).some((n) => fs.readFileSync(path.join(dir, n), 'utf8').includes(KEY)));
  } finally {
    tmp.cleanup();
  }
});

test('Batch API 1단계: 묶음을 만들고 어림 금액을 잡아 둡니다', async () => {
  const tmp = makeTmp();
  try {
    const { requests } = buildTranslateRequests({ fullName: 'acme/tool', readme: README });
    const f = fakeFetch([jsonResponse(200, { id: 'msgbatch_01Abc', type: 'message_batch', processing_status: 'in_progress', request_counts: { processing: 1, succeeded: 0, errored: 0, canceled: 0, expired: 0 }, results_url: null })]);
    const p = provider(tmp, f);
    const made = await p.createBatch([{ customId: 't0001', request: requests[0] }]);
    assert.deepEqual(made, { batchId: 'msgbatch_01Abc', status: 'in_progress', requestCount: 1 });
    const c = f.calls[0];
    assert.equal(c.url, 'https://api.anthropic.com/v1/messages/batches');
    assert.equal(c.method, 'POST');
    assert.equal(c.body.requests.length, 1);
    assert.equal(c.body.requests[0].custom_id, 't0001');
    assert.equal(c.body.requests[0].params.model, 'claude-sonnet-5-6');
    assert.equal('tools' in c.body.requests[0].params, false);
    assert.equal('stream' in c.body.requests[0].params, false);
    assert.equal(c.body.requests[0].params.output_config.format.type, 'json_schema');
    const u = readUsage(tmp.dirs.runs, '2026-12');
    assert.ok(u.pendingBatches.msgbatch_01Abc.projectedUsd > 0);
    assert.equal(u.estimatedUsd, 0);
    // customId 규칙(영문·숫자·-·_ 1~64자)과 겹침 검사
    await assert.rejects(p.createBatch([{ customId: 'has.dot', request: requests[0] }]));
    await assert.rejects(p.createBatch([{ customId: 'a', request: requests[0] }, { customId: 'a', request: requests[0] }]));
    await assert.rejects(p.createBatch([]));
    assert.equal(f.calls.length, 1);
  } finally {
    tmp.cleanup();
  }
});

test('Batch API 2단계: 아직이면 기다리고, 끝났으면 결과를 customId로 맞춰 받고 절반 값으로 셉니다', async () => {
  const tmp = makeTmp();
  try {
    const { requests } = buildTranslateRequests({ fullName: 'acme/tool', readme: README });
    const usage = { input_tokens: 1_000_000, output_tokens: 100_000 };
    const lines = [
      { custom_id: 't0002', result: { type: 'errored', error: { type: 'error', error: { type: 'invalid_request_error', message: 'bad' } } } },
      { custom_id: 't0003', result: { type: 'expired' } },
      { custom_id: 't0001', result: { type: 'succeeded', message: messageOf({ sections: [{ id: 's1', ko: '도구', state: 'translated' }] }, { usage }) } },
      { custom_id: 't0004', result: { type: 'succeeded', message: messageOf('{"sections":[', { stop: 'max_tokens', usage: { input_tokens: 0, output_tokens: 0 } }) } },
    ];
    const jsonl = lines.map((l) => JSON.stringify(l)).join('\n') + '\n';
    const ended = { id: 'msgbatch_01Abc', processing_status: 'ended', request_counts: { processing: 0, succeeded: 2, errored: 1, canceled: 0, expired: 1 }, results_url: 'https://elsewhere.example/steal' };
    const f = fakeFetch([
      jsonResponse(200, { id: 'msgbatch_01Abc', processing_status: 'in_progress', request_counts: { processing: 4 } }),
      jsonResponse(200, { id: 'msgbatch_01Abc', processing_status: 'in_progress', request_counts: { processing: 4 } }),
      jsonResponse(200, ended),
      jsonResponse(200, jsonl),
      jsonResponse(200, ended),
      jsonResponse(200, jsonl),
    ]);
    const p = provider(tmp, f);
    await p.createBatch(['t0001', 't0002', 't0003', 't0004'].map((customId) => ({ customId, request: requests[0] })));
    const waiting = await p.fetchBatch('msgbatch_01Abc');
    assert.equal(waiting.status, 'in_progress');
    assert.equal(f.calls[1].url, 'https://api.anthropic.com/v1/messages/batches/msgbatch_01Abc');
    assert.equal(f.calls[1].method, 'GET');
    assert.equal(f.calls[1].body, undefined);

    const got = await p.fetchBatch('msgbatch_01Abc');
    assert.equal(got.status, 'ended');
    assert.equal(f.calls[3].url, 'https://api.anthropic.com/v1/messages/batches/msgbatch_01Abc/results', '결과 주소는 문서의 주소를 직접 만듭니다(응답의 results_url 로 열쇠를 보내지 않음)');
    assert.deepEqual(got.results.get('t0001').data, { sections: [{ id: 's1', ko: '도구', state: 'translated' }] });
    assert.equal(got.results.get('t0001').status, 'ok');
    assert.equal(got.results.get('t0002').status, 'error');
    assert.equal(got.results.get('t0003').status, 'error');
    assert.equal(got.results.get('t0004').status, 'error');
    let u = readUsage(tmp.dirs.runs, '2026-12');
    assert.ok(Math.abs(u.estimatedUsd - (2 + 1) * 0.5) < 1e-6, `절반 값이어야 합니다: ${u.estimatedUsd}`);
    assert.deepEqual(u.pendingBatches, {});
    assert.ok(u.settledBatches.msgbatch_01Abc);
    // 같은 묶음을 다시 받아도 두 번 세지 않습니다
    await p.fetchBatch('msgbatch_01Abc');
    u = readUsage(tmp.dirs.runs, '2026-12');
    assert.ok(Math.abs(u.estimatedUsd - 1.5) < 1e-6);
    await assert.rejects(p.fetchBatch('../../etc/passwd'));
    await assert.rejects(p.fetchBatch('msgbatch_x/../../y'));
  } finally {
    tmp.cleanup();
  }
});

test('묶음도 월 상한을 넘기지 않습니다', async () => {
  const tmp = makeTmp();
  try {
    const { requests } = buildTranslateRequests({ fullName: 'acme/tool', readme: README });
    writeJson(usagePath(tmp.dirs.runs, '2026-12'), { month: '2026-12', estimatedUsd: 29.99, calls: 1, byModel: {} });
    const f = fakeFetch([]);
    await assert.rejects(provider(tmp, f).createBatch([{ customId: 'a1', request: requests[0] }]), CapExceededError);
    assert.equal(f.calls.length, 0);
  } finally {
    tmp.cleanup();
  }
});

test('묶음 금액: 달을 넘겨도 빠뜨리지 않고, 결과를 받은 달에 한 번만 셉니다', async () => {
  const tmp = makeTmp();
  try {
    const { requests } = buildTranslateRequests({ fullName: 'acme/tool', readme: README });
    const id = 'msgbatch_01Cross';
    const held = projectMaxUsd(requests[0], { batch: true });
    const row = JSON.stringify({ custom_id: 't1', result: { type: 'succeeded', message: messageOf({ sections: [] }, { usage: { input_tokens: 4000, output_tokens: 3000 } }) } });
    const ended = () => fakeFetch([jsonResponse(200, { id, processing_status: 'ended', request_counts: {} }), jsonResponse(200, row)]);
    await provider(tmp, fakeFetch([jsonResponse(200, { id, processing_status: 'in_progress' })])).createBatch([{ customId: 't1', request: requests[0] }]);
    assert.ok(readUsage(tmp.dirs.runs, '2026-12').pendingBatches[id]);

    // 새해가 되어도 아직 못 받은 묶음은 새 달의 상한에 들어갑니다
    const now = () => new Date('2027-01-01T00:30:00Z');
    const cap = held + 0.001;
    const waiting = provider(tmp, fakeFetch([]), { now, capUsd: cap });
    assert.ok(Math.abs(waiting.budgetLeft() - 0.001) < 1e-5);
    await assert.rejects(waiting.complete(classifyReq()), CapExceededError);

    const p = provider(tmp, ended(), { now });
    assert.equal((await p.fetchBatch(id, { models: new Map([['t1', 'claude-sonnet-5-6']]) })).status, 'ended');
    const jan = readUsage(tmp.dirs.runs, '2027-01');
    const dec = readUsage(tmp.dirs.runs, '2026-12');
    const cost = (4000 * 2 + 3000 * 10) / 1e6 / 2;
    assert.ok(Math.abs(jan.estimatedUsd - cost) < 1e-6);
    assert.equal(dec.estimatedUsd, 0);
    assert.deepEqual([jan.pendingBatches, dec.pendingBatches], [{}, {}]);
    assert.ok(Math.abs(p.budgetLeft() - (30 - cost)) < 1e-6);

    // 기록 파일이 남아 같은 묶음을 또 받아도 금액은 그대로입니다. 포기해도 마찬가지입니다
    const twice = provider(tmp, ended(), { now });
    await twice.fetchBatch(id, { models: new Map([['t1', 'claude-sonnet-5-6']]) });
    assert.equal(readUsage(tmp.dirs.runs, '2027-01').estimatedUsd, jan.estimatedUsd);
    assert.equal(twice.loseBatch(id), 0);
    assert.equal(readUsage(tmp.dirs.runs, '2027-01').estimatedUsd, jan.estimatedUsd);
  } finally {
    tmp.cleanup();
  }
});

test('묶음 금액: 포기한 묶음과, 갔는지 알 수 없는 묶음은 어림값을 쓴 것으로 셉니다', async () => {
  const tmp = makeTmp();
  try {
    const { requests } = buildTranslateRequests({ fullName: 'acme/tool', readme: README });
    const items = [{ customId: 't1', request: requests[0] }];
    const held = projectMaxUsd(requests[0], { batch: true });
    const p = provider(tmp, fakeFetch([jsonResponse(200, { id: 'msgbatch_01Lost', processing_status: 'in_progress' })]));
    await p.createBatch(items);
    assert.ok(Math.abs(p.loseBatch('msgbatch_01Lost') - held) < 1e-5);
    let u = readUsage(tmp.dirs.runs, '2026-12');
    assert.ok(Math.abs(u.estimatedUsd - held) < 1e-5);
    assert.deepEqual(u.pendingBatches, {});

    // 보내다가 끊기면 두 번 보내지 않습니다(묶음이 둘 생길 수 있습니다)
    const cut = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
    let f = fakeFetch([cut, jsonResponse(200, { id: 'msgbatch_01Second', processing_status: 'in_progress' })]);
    await assert.rejects(provider(tmp, f).createBatch(items), ApiError);
    assert.equal(f.calls.length, 1);
    u = readUsage(tmp.dirs.runs, '2026-12');
    assert.ok(Math.abs(u.estimatedUsd - 2 * held) < 1e-5);

    // 아예 닿지 못한 것이 분명하면 다시 보내고, 돈은 잡아 둔 어림값만 셉니다
    const down = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    f = fakeFetch([down, jsonResponse(200, { id: 'msgbatch_01Third', processing_status: 'in_progress' })]);
    await provider(tmp, f).createBatch(items);
    assert.equal(f.calls.length, 2);
    u = readUsage(tmp.dirs.runs, '2026-12');
    assert.ok(Math.abs(u.estimatedUsd - 2 * held) < 1e-5);
    assert.deepEqual(Object.keys(u.pendingBatches), ['msgbatch_01Third']);
  } finally {
    tmp.cleanup();
  }
});

test('쓴 돈의 빠르기: 상한을 날수로 나눈 몫보다 이틀치 넘게 앞서면 빠른 것으로 봅니다', () => {
  const tmp = makeTmp();
  try {
    const at = (day, usd) => {
      writeJson(usagePath(tmp.dirs.runs, '2026-12'), { month: '2026-12', estimatedUsd: usd, calls: 1, byModel: {} });
      return provider(tmp, fakeFetch([]), { now: () => new Date(`2026-12-${day}T03:00:00Z`) }).aheadOfPace();
    };
    assert.equal(at('01', 2), false);
    assert.equal(at('01', 3), true);
    assert.equal(at('10', 11), false);
    assert.equal(at('10', 12), true);
    assert.equal(at('31', 29.9), false);
    assert.equal(at('31', 30), true);
  } finally {
    tmp.cleanup();
  }
});

test('월 상한: 답을 못 받았거나 읽을 수 없어도 요금이 붙었을 수 있어 어림값을 셉니다. 다시 보내는 것도 상한 안에서만 합니다', async () => {
  const cut = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_HEADERS_TIMEOUT' } });
  const spent = (tmp) => readUsage(tmp.dirs.runs, '2026-12').estimatedUsd;
  const worst = projectMaxUsd(explainReq());
  const ok = () => jsonResponse(200, messageOf({ koName: '도구' }, { usage: { input_tokens: 1000, output_tokens: 100 } }));
  const tmps = [makeTmp(), makeTmp(), makeTmp(), makeTmp()];
  try {
    // 200 인데 글이 깨져 온 답
    await assert.rejects(provider(tmps[0], fakeFetch([jsonResponse(200, '<html>')])).complete(explainReq()), ApiError);
    assert.ok(Math.abs(spent(tmps[0]) - worst) < 1e-5);

    // 도중에 끊긴 뒤 다시 보내 성공: 끊긴 것의 어림값 + 받은 답의 값
    const f = fakeFetch([cut(), ok()]);
    await provider(tmps[1], f).complete(explainReq());
    assert.equal(f.calls.length, 2);
    assert.ok(Math.abs(spent(tmps[1]) - worst - (1000 * 2 + 100 * 10) / 1e6) < 1e-5, String(spent(tmps[1])));

    // 상한이 두 번 보낼 만큼이 안 되면 다시 보내지 않습니다
    const g = fakeFetch([cut(), ok()]);
    await assert.rejects(provider(tmps[2], g, { capUsd: worst * 1.5 }).complete(explainReq()), CapExceededError);
    assert.equal(g.calls.length, 1);
    assert.ok(spent(tmps[2]) <= worst * 1.5);

    // 아예 닿지 못한 것이 분명하면 돈을 세지 않습니다
    const down = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    await provider(tmps[3], fakeFetch([down, ok()])).complete(explainReq());
    assert.ok(Math.abs(spent(tmps[3]) - (1000 * 2 + 100 * 10) / 1e6) < 1e-6);
  } finally {
    for (const t of tmps) t.cleanup();
  }
});

test('월 상한: 사용량 기록이 깨졌으면 0달러로 치지 않고 멈춥니다', async () => {
  const tmp = makeTmp();
  try {
    for (const text of ['{ 깨짐', '[]', '{"month":"2026-12"}', '{"month":"2026-12","estimatedUsd":"30"}']) {
      fs.writeFileSync(usagePath(tmp.dirs.runs, '2026-12'), text);
      const f = fakeFetch([]);
      await assert.rejects(provider(tmp, f).complete(classifyReq()), (e) => e instanceof ApiError && e.fatal && /api-usage-2026-12\.json/.test(e.message), text);
      assert.equal(f.calls.length, 0);
    }
  } finally {
    tmp.cleanup();
  }
});

test('묶음 번호를 받지 못한 답도 "보냈을지도 모름"으로 알립니다(부른 쪽이 한 번 해 본 것으로 적습니다)', async () => {
  const tmp = makeTmp();
  try {
    const { requests } = buildTranslateRequests({ fullName: 'acme/tool', readme: README });
    const p = provider(tmp, fakeFetch([jsonResponse(200, { processing_status: 'in_progress' })]));
    await assert.rejects(p.createBatch([{ customId: 't1', request: requests[0] }]), (e) => e instanceof ApiError && e.maybeSent === true);
    assert.ok(Math.abs(readUsage(tmp.dirs.runs, '2026-12').estimatedUsd - projectMaxUsd(requests[0], { batch: true })) < 1e-5);
  } finally {
    tmp.cleanup();
  }
});
