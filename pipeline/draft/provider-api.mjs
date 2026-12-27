// Claude API(Messages API)를 fetch로 직접 부르는 방식입니다. SDK 꾸러미를 쓰지 않습니다.
// - 도구(tools)는 절대 넣지 않습니다(계약 0절 2번). 설명서 속 숨은 지시가 무엇도 실행하지 못하게 하기 위함입니다.
// - 답은 구조화 출력(output_config.format, JSON 스키마)으로 받습니다.
// - 429·5xx는 조금 기다렸다가 다시 부릅니다(최대 3번).
// - 응답의 usage로 토큰을 세어 data/runs/api-usage-<YYYY-MM>.json 에 더하고,
//   이번 달 추정 금액이 상한(기본 30달러, 환경변수 API_MONTHLY_CAP_USD)에 닿으면 더 부르지 않습니다.
// - 급하지 않은 일(번역)은 Batch API로 보낼 수 있습니다: createBatch(만들기) → fetchBatch(받아 오기).
//   묶음은 보낼 때 어림값을 pendingBatches 에 잡아 두고, 결과를 받으면 그 달의 estimatedUsd 에 실제 값을 한 번만 적습니다.
//   달이 바뀌어도 이어지도록 지난달 기록의 pendingBatches 도 함께 봅니다. 포기한 묶음은 어림값을 쓴 것으로 셉니다(loseBatch).
//
// 아래 값은 2026-12-27에 공식 문서에서 확인했습니다.
//   주소·머리글: https://platform.claude.com/docs/en/api/messages/create (anthropic-version: 2026-10-21)
//   구조화 출력: https://platform.claude.com/docs/en/build-with-claude/structured-outputs
//   묶음 처리:   https://platform.claude.com/docs/en/build-with-claude/batch-processing
//   가격:        https://platform.claude.com/docs/en/about-claude/pricing
//   오류·재시도: https://platform.claude.com/docs/en/api/errors
import path from 'node:path';
import { DIR } from '../lib/paths.mjs';
import { kstDate, kstIso } from '../lib/kst.mjs';
import { exists } from '../lib/io.mjs';
import { writeJsonAtomic } from './text.mjs';
import { writeRequest, readResponse, writeResponse, safeReadJson } from './jobs.mjs';

export const API_BASE = 'https://api.anthropic.com';
export const API_VERSION = '2026-10-21';
export const DEFAULT_CAP_USD = 30;

/**
 * 모델별 가격표(100만 토큰당 미국 달러). 공식 가격 문서의 "Model pricing" 표 값입니다.
 * Haiku 5.5는 요청 한 번의 입력(캐시 포함)이 10만 토큰을 넘으면 더 비싼 값을 씁니다.
 * Batch API는 모든 항목이 절반입니다.
 */
export const PRICES = {
  'claude-haiku-5-5': {
    input: 0.1, cacheWrite5m: 0.125, cacheWrite1h: 0.2, cacheRead: 0.01, output: 0.5,
    long: { overTokens: 100000, input: 0.5, cacheWrite5m: 0.625, cacheWrite1h: 1, cacheRead: 0.05, output: 2.5 },
  },
  'claude-sonnet-5-6': { input: 2, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.1, output: 10 },
};
export const BATCH_DISCOUNT = 0.5;

export class ApiError extends Error {
  constructor(message, { status = 0, type = '', code = '', stopReason = '', fatal = false, requestId = '' } = {}) {
    super(message);
    this.name = 'ApiError';
    Object.assign(this, { status, type, code, stopReason, fatal, requestId });
  }
}

/** 이번 달 상한에 닿아 더 부르지 않을 때 */
export class CapExceededError extends Error {
  constructor(message, { spentUsd = 0, capUsd = 0 } = {}) {
    super(message);
    this.name = 'CapExceededError';
    this.spentUsd = spentUsd;
    this.capUsd = capUsd;
  }
}

function n(v) {
  return Number.isFinite(v) ? v : 0;
}

/** usage 하나의 추정 금액(달러) */
export function costUsd(model, usage, { batch = false } = {}) {
  const p = PRICES[model];
  if (!p) throw new Error(`가격표에 없는 모델입니다: ${String(model).slice(0, 60)}`);
  const input = n(usage?.input_tokens);
  const cacheWrite = n(usage?.cache_creation_input_tokens);
  const cacheRead = n(usage?.cache_read_input_tokens);
  const output = n(usage?.output_tokens);
  const write1h = Math.min(cacheWrite, n(usage?.cache_creation?.ephemeral_1h_input_tokens));
  const write5m = cacheWrite - write1h;
  const r = p.long && input + cacheWrite + cacheRead > p.long.overTokens ? p.long : p;
  const usd = (input * r.input + write5m * r.cacheWrite5m + write1h * r.cacheWrite1h + cacheRead * r.cacheRead + output * r.output) / 1e6;
  return batch ? usd * BATCH_DISCOUNT : usd;
}

/**
 * 부르기 전에 "많아야 이만큼" 어림합니다. 글자 수의 1.5배를 입력 토큰의 넉넉한 윗값으로 보고,
 * 출력은 max_tokens를 다 쓴다고 봅니다. 상한을 넘기지 않으려는 보수적인 값입니다.
 */
export function projectMaxUsd(req, { batch = false } = {}) {
  const p = PRICES[req.model];
  if (!p) throw new Error(`가격표에 없는 모델입니다: ${String(req.model).slice(0, 60)}`);
  const chars = req.system.length + req.user.length + JSON.stringify(req.schema).length;
  const inTokens = Math.ceil(chars * 1.5) + 500;
  const r = p.long && inTokens > p.long.overTokens ? p.long : p;
  const usd = (inTokens * Math.max(r.input, r.cacheWrite5m) + req.maxTokens * r.output) / 1e6;
  return batch ? usd * BATCH_DISCOUNT : usd;
}

/** 월 상한(달러). 환경변수 API_MONTHLY_CAP_USD가 숫자면 그 값, 아니면 30달러. */
export function monthlyCapUsd(env = process.env) {
  const raw = String(env.API_MONTHLY_CAP_USD ?? '').trim();
  const v = Number(raw);
  return raw !== '' && Number.isFinite(v) && v >= 0 ? v : DEFAULT_CAP_USD;
}

export function usagePath(runsDir, month) {
  return path.join(runsDir, `api-usage-${month}.json`);
}

/** 사용량 기록을 읽습니다. 파일이 있는데 읽을 수 없으면 0달러로 치지 않고 멈춥니다(0으로 치면 월 상한이 처음부터 다시 셉니다). */
export function readUsage(runsDir, month) {
  const file = usagePath(runsDir, month);
  const u = safeReadJson(file);
  if (exists(file) && !(Number.isFinite(u?.estimatedUsd) && u.estimatedUsd >= 0)) {
    throw new ApiError(`AI 사용량 기록(data/runs/${path.basename(file)})을 읽을 수 없어, 얼마를 썼는지 모른 채로는 부르지 않습니다. 이 파일을 고친 뒤 다시 실행하세요.`, { fatal: true });
  }
  return {
    month,
    estimatedUsd: n(u?.estimatedUsd),
    calls: n(u?.calls),
    byModel: u?.byModel && typeof u.byModel === 'object' ? u.byModel : {},
    pendingBatches: u?.pendingBatches && typeof u.pendingBatches === 'object' ? u.pendingBatches : {},
    settledBatches: u?.settledBatches && typeof u.settledBatches === 'object' ? u.settledBatches : {},
    updatedAt: u?.updatedAt || '',
  };
}

function round6(v) {
  return Math.round(v * 1e6) / 1e6;
}

/** 앞달 이름. '2027-01' → '2026-12' */
export function prevMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/**
 * 이번 달에 쓴 것 + 아직 결과를 안 받은 묶음의 어림값.
 *   last: 지난달 기록. 지난달에 보내 아직 못 받은 묶음은 결과를 받는 이번 달에 돈이 적히므로 이번 달 몫으로 셉니다.
 * 이미 끝난 묶음(settledBatches)은 어느 달 기록에 남아 있어도 세지 않습니다.
 */
export function committedUsd(usage, last = null) {
  const settled = { ...last?.settledBatches, ...usage.settledBatches };
  const pending = { ...last?.pendingBatches, ...usage.pendingBatches };
  return usage.estimatedUsd + Object.entries(pending).reduce((s, [id, b]) => s + (Object.hasOwn(settled, id) ? 0 : n(b?.projectedUsd)), 0);
}

/** 보낸 뒤 연결이 끊긴 것이 아니라, 아예 닿지 못한 것이 분명한 오류들 */
const NEVER_SENT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

/**
 * API 방식 만들기.
 *   apiKey: 열쇠(API 키). 기본은 환경변수 ANTHROPIC_API_KEY. 화면이나 기록에 찍지 않습니다.
 *   fetchImpl: 시험에서는 가짜 fetch를 넣습니다.
 *   jobsDir: 주면 요청·답을 .cache/draft-jobs/<slug>/ 에 남기고, 같은 요청의 답이 있으면 다시 부르지 않습니다.
 */
export function createApiProvider({
  apiKey = process.env.ANTHROPIC_API_KEY,
  fetchImpl = fetch,
  runsDir = DIR.runs,
  jobsDir = null,
  capUsd = monthlyCapUsd(),
  maxRetries = 3,
  timeoutMs = 600000,
  now = () => new Date(),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  const state = { calls: 0, spentUsd: 0 };
  const month = () => kstDate(now()).slice(0, 7);

  function headers(withBody) {
    const h = { 'x-api-key': apiKey, 'anthropic-version': API_VERSION };
    if (withBody) h['content-type'] = 'application/json';
    return h;
  }

  /** Messages API 요청 본문. tools는 넣지 않습니다. */
  function bodyOf(req) {
    if (!PRICES[req.model]) throw new Error(`가격표에 없는 모델입니다: ${String(req.model).slice(0, 60)}`);
    return {
      model: req.model,
      max_tokens: req.maxTokens,
      // 지시문은 저장소가 달라도 같으므로 캐시 표시를 붙입니다(짧으면 캐시되지 않고 그냥 지나갑니다).
      system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: req.user }],
      output_config: { effort: req.effort, format: { type: 'json_schema', schema: req.schema } },
    };
  }

  /** 사용량 기록(u)에 답 하나를 더합니다. 파일은 쓰지 않습니다. */
  function addUsage(u, model, usage, { batch = false } = {}) {
    const priced = PRICES[model] ? model : 'claude-sonnet-5-6'; // 모르는 이름이면 비싼 쪽으로 셉니다
    const usd = costUsd(priced, usage, { batch });
    const m = u.byModel[model] || { calls: 0, inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 0, estimatedUsd: 0 };
    m.calls += 1;
    m.inputTokens += n(usage?.input_tokens);
    m.cacheWriteTokens += n(usage?.cache_creation_input_tokens);
    m.cacheReadTokens += n(usage?.cache_read_input_tokens);
    m.outputTokens += n(usage?.output_tokens);
    m.estimatedUsd = round6(m.estimatedUsd + usd);
    u.byModel[model] = m;
    u.calls += 1;
    u.estimatedUsd = round6(u.estimatedUsd + usd);
    return usd;
  }

  function record(model, usage) {
    const u = readUsage(runsDir, month());
    const usd = addUsage(u, model, usage);
    saveUsage(u);
    state.spentUsd += usd;
    return usd;
  }

  function saveUsage(u) {
    writeJsonAtomic(usagePath(runsDir, u.month), { ...u, capUsd, updatedAt: kstIso(now()) });
  }

  /** 이번 달에 쓴 것과 잡아 둔 것을 합친 금액 */
  function committed() {
    return committedUsd(readUsage(runsDir, month()), readUsage(runsDir, prevMonth(month())));
  }

  /** 묶음 하나를 "끝남"으로 적습니다. 끝났다는 기록을 이번 달에 먼저 써서, 도중에 멈춰도 두 번 세지 않습니다. */
  function settle(batchId, u) {
    delete u.pendingBatches[batchId];
    u.settledBatches[batchId] = kstIso(now());
    saveUsage(u);
    const last = readUsage(runsDir, prevMonth(month()));
    if (Object.hasOwn(last.pendingBatches, batchId)) {
      delete last.pendingBatches[batchId];
      saveUsage(last);
    }
  }

  function isSettled(batchId) {
    return [month(), prevMonth(month())].some((m) => Object.hasOwn(readUsage(runsDir, m).settledBatches, batchId));
  }

  function assertBudget(projectedUsd) {
    const spent = committed();
    if (spent >= capUsd || spent + projectedUsd > capUsd) {
      throw new CapExceededError(
        `이번 달 AI 사용 추정 금액이 상한에 닿아 더 부르지 않습니다(쓴 금액 약 ${spent.toFixed(2)}달러, 상한 ${capUsd}달러).`,
        { spentUsd: spent, capUsd },
      );
    }
  }

  /** 보냈을지도 모르는데 답을 못 받은 요청. 얼마가 들었는지 알 수 없으므로 어림값을 쓴 것으로 셉니다. */
  function countUnknown(projectedUsd) {
    const u = readUsage(runsDir, month());
    u.estimatedUsd = round6(u.estimatedUsd + projectedUsd);
    saveUsage(u);
    state.spentUsd += projectedUsd;
  }

  function waitMs(res, attempt) {
    const ra = Number(res?.headers?.get?.('retry-after'));
    if (Number.isFinite(ra) && ra >= 0) return Math.min(60000, Math.max(500, ra * 1000));
    return Math.min(8000, 500 * 2 ** attempt) + Math.floor(Math.random() * 250);
  }

  async function readJsonBody(res) {
    try {
      return await res.json();
    } catch {
      return null;
    }
  }

  /**
   * 한 번 부르고, 429·5xx·연결 실패면 기다렸다가 다시(최대 maxRetries번). 응답(Response)을 돌려줍니다.
   *   once: 두 번 보내면 안 되는 요청(묶음 만들기). 이미 갔을지도 모르는 연결 실패는 다시 보내지 않습니다(오류의 maybeSent 가 true).
   *   onLost: 이미 갔을지도 모르는 연결 실패마다 부르는 함수. 다시 보내기 전에 부르므로, 여기서 오류를 내면 다시 보내지 않습니다.
   */
  async function send(method, url, body, { once = false, onLost = null } = {}) {
    if (!apiKey) throw new ApiError('열쇠(API 키)가 없습니다. 환경변수 ANTHROPIC_API_KEY를 넣거나 --provider=file 로 실행하세요.', { fatal: true });
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        const init = { method, headers: headers(body !== undefined) };
        if (body !== undefined) init.body = JSON.stringify(body);
        if (timeoutMs > 0 && typeof AbortSignal?.timeout === 'function') init.signal = AbortSignal.timeout(timeoutMs);
        res = await fetchImpl(url, init);
      } catch (e) {
        const lost = !NEVER_SENT.has(e?.cause?.code || e?.code);
        const maybeSent = once && lost;
        const again = attempt < maxRetries && !maybeSent;
        if (lost) onLost?.(again);
        if (again) {
          await sleep(waitMs(null, attempt));
          continue;
        }
        const err = new ApiError(`Claude API에 연결하지 못했습니다(${e?.name || '오류'}).`);
        err.maybeSent = maybeSent;
        throw err;
      }
      state.calls += 1;
      if (res.status >= 200 && res.status < 300) return res;
      const err = await readJsonBody(res);
      const type = String(err?.error?.type || '');
      const code = String(err?.error?.details?.error_code || '');
      const requestId = String(err?.request_id || '');
      const flag = res.headers?.get?.('x-should-retry');
      const transient = res.status === 429 || res.status >= 500;
      const retryable = code !== 'enforced_spend_limit_reached' && (flag === 'true' || (flag !== 'false' && transient));
      if (retryable && attempt < maxRetries) {
        await sleep(waitMs(res, attempt));
        continue;
      }
      const fatal = [401, 402, 403].includes(res.status) || code === 'enforced_spend_limit_reached';
      const what =
        res.status === 401 ? '열쇠(API 키)가 맞지 않습니다.'
        : res.status === 402 ? '결제 정보에 문제가 있습니다.'
        : res.status === 403 ? '이 열쇠로는 쓸 수 없는 기능입니다.'
        : code === 'enforced_spend_limit_reached' ? 'Anthropic 쪽 월 지출 한도에 닿았습니다.'
        : res.status === 429 ? '요청이 너무 잦아 거절됐습니다.'
        : res.status >= 500 ? 'Claude API가 잠시 응답하지 못합니다.'
        : '요청이 거절됐습니다.';
      const detail = String(err?.error?.message || '').slice(0, 200);
      throw new ApiError(`${what} (상태 ${res.status}${type ? `, ${type}` : ''}${detail ? `: ${detail}` : ''})`, { status: res.status, type, code, fatal, requestId });
    }
  }

  /** 응답 메시지에서 JSON 답을 꺼냅니다. 끝까지 쓴 답(end_turn)만 받습니다. */
  function parseMessage(msg) {
    const reason = msg?.stop_reason;
    if (reason !== 'end_turn') {
      const why =
        reason === 'max_tokens' ? '답이 길이 한도에서 끊겼습니다.'
        : reason === 'refusal' ? `모델이 답하기를 거절했습니다${msg?.stop_details?.category ? `(${String(msg.stop_details.category).slice(0, 40)})` : ''}.`
        : reason === 'schema_enforcement_failed' ? '답이 약속한 모양과 맞지 않았습니다.'
        : `답이 끝까지 오지 않았습니다(${String(reason).slice(0, 40)}).`;
      throw new ApiError(why, { stopReason: String(reason) });
    }
    const texts = (Array.isArray(msg.content) ? msg.content : []).filter((b) => b?.type === 'text' && typeof b.text === 'string');
    if (!texts.length) throw new ApiError('답에 글이 없습니다.', { stopReason: 'empty' });
    try {
      const data = JSON.parse(texts[texts.length - 1].text);
      if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Error('not object');
      return data;
    } catch {
      throw new ApiError('답을 JSON으로 읽지 못했습니다.', { stopReason: 'bad_json' });
    }
  }

  /**
   * 요청 하나를 바로 보내고 답을 받습니다.
   * 돌려주는 값: { status: 'ok', data, model, provider: 'api', cached }
   */
  async function complete(req, { slug = null } = {}) {
    let paths = null;
    let hash = null;
    if (jobsDir && slug) {
      ({ paths, hash } = writeRequest(jobsDir, slug, req, { now }));
      const meta = safeReadJson(paths.meta);
      const saved = readResponse(paths);
      if (saved.found && !saved.error && meta?.hash === hash) {
        return { status: 'ok', data: saved.data, model: meta.model || req.model, provider: meta.provider || 'api', cached: true };
      }
    }
    const body = bodyOf(req);
    const worst = projectMaxUsd(req);
    // 시간이 다 됐거나 도중에 끊긴 요청도 요금이 붙을 수 있습니다. 어림값을 쓴 것으로 세고, 상한 안일 때만 다시 보냅니다.
    const onLost = (again) => {
      countUnknown(worst);
      if (again) assertBudget(worst);
    };
    for (let attempt = 0; ; attempt++) {
      assertBudget(worst);
      const res = await send('POST', `${API_BASE}/v1/messages`, body, { onLost });
      const msg = await readJsonBody(res);
      if (!msg || typeof msg !== 'object') {
        countUnknown(worst);
        throw new ApiError('응답을 읽지 못했습니다.');
      }
      record(req.model, msg.usage); // 200으로 온 답은 끊기거나 거절돼도 요금이 붙으므로 먼저 셉니다
      // 모양이 안 맞았다는 답은 버리고 다시 보내면 될 수 있습니다(문서 안내). 한 번만 더 해 봅니다.
      if (msg.stop_reason === 'schema_enforcement_failed' && attempt < 1) continue;
      const data = parseMessage(msg);
      const model = typeof msg.model === 'string' && msg.model ? msg.model : req.model;
      if (paths) writeResponse(paths, data, { hash, provider: 'api', model, at: kstIso(now()), usage: msg.usage || null });
      return { status: 'ok', data, model, provider: 'api', cached: false };
    }
  }

  /**
   * 묶음 만들기(1단계). items: [{ customId, request }]
   * customId는 영문·숫자·-·_ 1~64자여야 합니다(문서의 규칙).
   * 돌려주는 값: { batchId, status, requestCount }
   */
  async function createBatch(items) {
    if (!Array.isArray(items) || items.length === 0) throw new Error('묶음에 넣을 요청이 없습니다.');
    const seen = new Set();
    for (const it of items) {
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(it.customId)) throw new Error(`customId 형식이 아닙니다: ${String(it.customId).slice(0, 80)}`);
      if (seen.has(it.customId)) throw new Error(`customId가 겹칩니다: ${it.customId}`);
      seen.add(it.customId);
    }
    const projectedUsd = items.reduce((s, it) => s + projectMaxUsd(it.request, { batch: true }), 0);
    assertBudget(projectedUsd);
    // 보냈는지 알 수 없거나 번호를 읽지 못한 묶음은 결과를 받을 길이 없습니다. 그래도 요금이 붙을 수 있어 어림값을 쓴 것으로 셉니다.
    // 두 경우 모두 오류의 maybeSent 가 true 입니다. 부른 쪽은 이것도 한 번 해 본 것으로 적어, 같은 일을 날마다 되풀이하지 않습니다.
    let res;
    try {
      res = await send('POST', `${API_BASE}/v1/messages/batches`, { requests: items.map((it) => ({ custom_id: it.customId, params: bodyOf(it.request) })) }, { once: true });
    } catch (e) {
      if (e?.maybeSent) countUnknown(projectedUsd);
      throw e;
    }
    const json = await readJsonBody(res);
    const batchId = String(json?.id || '');
    if (!/^msgbatch_[A-Za-z0-9_-]{1,120}$/.test(batchId)) {
      countUnknown(projectedUsd);
      throw Object.assign(new ApiError('묶음 번호를 받지 못했습니다.'), { maybeSent: true });
    }
    const u = readUsage(runsDir, month());
    u.pendingBatches[batchId] = { projectedUsd: round6(projectedUsd), requests: items.length, createdAt: kstIso(now()) };
    saveUsage(u);
    return { batchId, status: String(json.processing_status || ''), requestCount: items.length };
  }

  /**
   * 묶음 결과 받아 오기(2단계).
   *   models: Map(customId -> 모델 이름). 응답에 모델 이름이 없을 때 금액 계산에 씁니다.
   * 아직 끝나지 않았으면 { status: 'in_progress' | 'canceling', counts }.
   * 끝났으면 { status: 'ended', counts, results: Map(customId -> { status: 'ok', data, model } | { status: 'error', message }) }.
   * 결과는 순서가 섞여 올 수 있어 customId로 맞춥니다.
   */
  async function fetchBatch(batchId, { models = new Map() } = {}) {
    if (!/^msgbatch_[A-Za-z0-9_-]{1,120}$/.test(String(batchId))) throw new Error('묶음 번호 형식이 아닙니다.');
    const res = await send('GET', `${API_BASE}/v1/messages/batches/${batchId}`);
    const info = await readJsonBody(res);
    const status = String(info?.processing_status || '');
    const counts = info?.request_counts || {};
    if (status !== 'ended') return { status: status || 'in_progress', counts };

    // 결과 주소는 응답의 results_url 대신 문서에 적힌 주소를 직접 만듭니다(열쇠를 다른 곳에 보내지 않기 위함).
    const rr = await send('GET', `${API_BASE}/v1/messages/batches/${batchId}/results`);
    const text = await rr.text();
    const already = isSettled(batchId);
    const u = readUsage(runsDir, month());
    let usd = 0;
    const results = new Map();
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      const id = String(row?.custom_id || '');
      const result = row?.result || {};
      if (result.type !== 'succeeded') {
        const why = result.type === 'errored' ? `오류: ${String(result?.error?.error?.message || result?.error?.error?.type || '').slice(0, 160)}` : result.type === 'expired' ? '24시간 안에 처리되지 않아 만료됐습니다.' : result.type === 'canceled' ? '취소됐습니다.' : '결과를 알 수 없습니다.';
        results.set(id, { status: 'error', message: why });
        continue;
      }
      const msg = result.message || {};
      const model = PRICES[msg.model] ? msg.model : models.get(id) || String(msg.model || '');
      if (!already) usd += addUsage(u, model, msg.usage, { batch: true });
      try {
        results.set(id, { status: 'ok', data: parseMessage(msg), model, provider: 'api' });
      } catch (e) {
        results.set(id, { status: 'error', message: e.message });
      }
    }
    // 금액과 "끝남" 표시를 한 번에 씁니다. 따로 쓰면 도중에 멈췄을 때 다음 실행이 같은 금액을 또 셉니다.
    settle(batchId, u);
    state.spentUsd += usd;
    return { status: 'ended', counts, results };
  }

  /**
   * 결과를 받을 수 없는 묶음을 포기합니다. 얼마가 들었는지 알 수 없으므로 잡아 둔 어림값을 쓴 것으로 셉니다.
   * 돌려주는 값: 쓴 것으로 센 금액(달러). 이미 끝난 묶음이면 0.
   */
  function loseBatch(batchId) {
    if (isSettled(batchId)) return 0;
    const u = readUsage(runsDir, month());
    const kept = u.pendingBatches[batchId] ?? readUsage(runsDir, prevMonth(month())).pendingBatches[batchId];
    const usd = n(kept?.projectedUsd);
    u.estimatedUsd = round6(u.estimatedUsd + usd);
    settle(batchId, u);
    state.spentUsd += usd;
    return usd;
  }

  return {
    name: 'api',
    complete,
    createBatch,
    fetchBatch,
    loseBatch,
    bodyOf,
    /** 상한까지 남은 금액(달러) */
    budgetLeft: () => Math.max(0, capUsd - committed()),
    /**
     * 이번 달 쓴 돈이 날짜에 견줘 빠른지. 상한을 날수로 나눈 몫보다 이틀치 넘게 앞서면 true 입니다.
     * 급하지 않은 일(넓힌 저장소의 초안)을 미뤄, 월말까지 Trending 몫을 남기는 데 씁니다.
     */
    aheadOfPace() {
      const [y, m, d] = kstDate(now()).split('-').map(Number);
      const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
      return committed() >= capUsd * Math.min(1, (d + 2) / days);
    },
    get calls() {
      return state.calls;
    },
    get spentUsd() {
      return state.spentUsd;
    },
  };
}
