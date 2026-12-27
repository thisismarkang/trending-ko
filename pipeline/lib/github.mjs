// GitHub를 부르는 일을 한곳에서 맡습니다(계약 3.1).
// - 한 번 받은 응답은 디스크(.cache/github/)에 받아 두고, ttl 안이면 인터넷에 나가지 않습니다.
// - ttl이 지났고 etag가 있으면 "바뀌었나요?"(If-None-Match)만 물어, 안 바뀌었으면(304) 받아 둔 것을 그대로 씁니다.
// - 남은 호출 수를 기억해 두었다가 0이면 인터넷에 나가지 않고 RateLimitError를 던집니다.
// - offline: true 로 만들면 인터넷에 전혀 나가지 않고 받아 둔 것만 돌려줍니다(기한이 지났어도). 없으면 OfflineError.
// - get 에 reduce 함수를 주면 큰 응답을 줄인 것만 받아 둡니다(저장소 전체 파일 목록처럼 수 MB 가 되는 응답용).
// - 열쇠(GITHUB_TOKEN) 값은 화면·기록·받아 둔 파일·오류 글 어디에도 넣지 않습니다.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DIR } from './paths.mjs';
import { kstIso, kstHuman } from './kst.mjs';
import { ensureDir } from './io.mjs';
import { isValidFullName } from './slug.mjs';

const API_ROOT = 'https://api.github.com';
const RAW_ROOT = 'https://raw.githubusercontent.com';
const DEFAULT_ACCEPT = 'application/vnd.github+json';
const API_VERSION = '2022-11-28';
const KEPT_HEADERS = ['etag', 'link', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'x-ratelimit-resource', 'retry-after'];

/** 남은 호출이 0일 때. resetAt(Date 또는 null)은 한도가 다시 차는 시각입니다. */
export class RateLimitError extends Error {
  constructor(message, resetAt = null) {
    super(message);
    this.name = 'RateLimitError';
    this.resetAt = resetAt;
  }
}

/** 우리가 정한 상한(--max-api)에 닿았을 때. RateLimitError의 한 종류라 같이 잡힙니다. */
export class BudgetError extends RateLimitError {
  constructor(message) {
    super(message, null);
    this.name = 'BudgetError';
  }
}

/**
 * 오프라인(offline: true)인데 받아 둔 것이 없어 돌려줄 수 없을 때.
 * RateLimitError의 한 종류라, "지금은 받을 수 없음"을 다루는 기존 코드에 같이 잡힙니다.
 */
export class OfflineError extends RateLimitError {
  constructor(message) {
    super(message, null);
    this.name = 'OfflineError';
  }
}

/** GitHub가 오류 번호로 답했을 때(404와 한도 초과는 제외). status에 번호가 있습니다. */
export class GithubHttpError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'GithubHttpError';
    this.status = status;
  }
}

/** 인터넷 연결 자체가 안 될 때 */
export class GithubNetworkError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GithubNetworkError';
  }
}

/** Link 머리글에서 rel="next" 주소를 꺼냅니다. 없으면 null. */
export function nextLink(link) {
  if (typeof link !== 'string') return null;
  for (const part of link.split(',')) {
    const m = part.match(/<([^>]+)>\s*;\s*rel="next"/);
    if (m) return m[1];
  }
  return null;
}

function sleep(ms) {
  return ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
}

/** 오류 글에 넣을 짧은 주소(호스트 뒤쪽만). 머리글이나 열쇠는 절대 넣지 않습니다. */
function shortUrl(url) {
  try {
    const u = new URL(url);
    return (u.pathname + u.search).slice(0, 160);
  } catch {
    return String(url).slice(0, 160);
  }
}

export function createGithub({
  token = process.env.GITHUB_TOKEN,
  cacheDir = DIR.githubCache,
  fetchImpl = fetch,
  userAgent = 'trending-ko-collector',
  now = () => new Date(),
  maxCalls = Infinity, // 이번 실행에서 인터넷으로 나갈 수 있는 API 호출 상한(--max-api)
  retryDelayMs = 1000, // 5xx일 때 다시 해 보기 전 기다리는 시간(시험에서는 0)
  timeoutMs = 30000,
  offline = false, // true면 인터넷에 전혀 나가지 않고 받아 둔 것만 씁니다(--offline)
} = {}) {
  const authToken = typeof token === 'string' ? token.trim() : '';
  const isOffline = offline === true;
  let calls = 0; // 인터넷으로 나간 API 호출 수(다시 시도 포함)
  let rawCalls = 0; // raw.githubusercontent.com 으로 나간 수(API 한도와 무관)
  let remaining = null; // 마지막으로 본 남은 호출 수
  let resetAt = null; // 한도가 다시 차는 시각
  let blockedUntil = null; // 한도 초과 응답을 받은 뒤 이 시각까지는 부르지 않음

  // ---- 받아 두기 ----
  function cacheFile(url, accept) {
    const name = crypto.createHash('sha256').update(`${url}\n${accept}`).digest('hex');
    return path.join(cacheDir, `${name}.json`);
  }

  function readCache(file) {
    try {
      const c = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (c && typeof c === 'object' && typeof c.savedAt === 'string' && typeof c.status === 'number') return c;
    } catch {
      // 없거나 깨진 파일은 없는 것으로 칩니다.
    }
    return null;
  }

  function writeCache(file, entry) {
    ensureDir(cacheDir);
    const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
    fs.writeFileSync(tmp, JSON.stringify(entry), 'utf8');
    try {
      fs.renameSync(tmp, file);
    } catch {
      // 이름 바꾸기가 막히면(Windows에서 가끔) 바로 씁니다. 깨져도 다음에 다시 받으면 됩니다.
      fs.writeFileSync(file, JSON.stringify(entry), 'utf8');
      try {
        fs.unlinkSync(tmp);
      } catch {
        // 임시 파일은 남아도 해가 없습니다.
      }
    }
  }

  function isFresh(entry, ttlHours) {
    const t = Date.parse(entry.savedAt);
    return Number.isFinite(t) && now().getTime() - t < ttlHours * 3600000;
  }

  function fromCache(entry, stale) {
    return {
      status: entry.status,
      data: entry.data ?? null,
      headers: { etag: entry.etag || '', link: entry.link || '' },
      fromCache: true,
      stale,
      savedAt: entry.savedAt,
    };
  }

  function offlineError(url) {
    return new OfflineError(`오프라인(--offline)이라 인터넷에 나가지 않았고, 받아 둔 것도 없습니다(${shortUrl(url)}).`);
  }

  /** 줄이는 함수를 돌립니다. 함수가 실패하면 줄이지 않고 원래 것을 그대로 둡니다({ ok: false }). */
  function applyReduce(reduce, data) {
    try {
      const small = reduce(data);
      return small === undefined ? { ok: false } : { ok: true, data: small };
    } catch {
      return { ok: false };
    }
  }

  // ---- 한도 ----
  function limitMessage(at) {
    return at ? `GitHub 호출 한도를 다 썼습니다. ${kstHuman(at.toISOString())} 이후에 다시 부를 수 있습니다.` : 'GitHub 호출 한도를 다 썼습니다.';
  }

  /** 지금 인터넷으로 나가면 안 되는 이유가 있으면 그 오류를, 없으면 null을 돌려줍니다. */
  function limitBlock() {
    const t = now();
    if (blockedUntil) {
      if (t < blockedUntil) return new RateLimitError(limitMessage(blockedUntil), blockedUntil);
      blockedUntil = null;
    }
    if (remaining === 0) {
      if (!resetAt || t < resetAt) return new RateLimitError(limitMessage(resetAt), resetAt);
      remaining = null; // 한도가 다시 찼을 시각이 지났습니다.
    }
    if (calls >= maxCalls) return new BudgetError(`이번 실행에서 정한 API 호출 상한(${maxCalls}번)에 닿았습니다.`);
    return null;
  }

  /** 응답 머리글에서 남은 호출 수와 다시 차는 시각을 기억합니다(일반 API 한도만). */
  function noteRate(headers) {
    const resource = headers['x-ratelimit-resource'];
    if (resource && resource !== 'core') return;
    if (headers['x-ratelimit-remaining'] !== undefined) {
      const n = Number(headers['x-ratelimit-remaining']);
      if (Number.isFinite(n)) remaining = n;
    }
    if (headers['x-ratelimit-reset'] !== undefined) {
      const s = Number(headers['x-ratelimit-reset']);
      if (Number.isFinite(s) && s > 0) resetAt = new Date(s * 1000);
    }
  }

  function isRateLimited(status, headers, text) {
    if (status === 429) return true;
    if (status !== 403) return false;
    return headers['x-ratelimit-remaining'] === '0' || headers['retry-after'] !== undefined || /rate limit/i.test(text.slice(0, 500));
  }

  /** 한도 초과 응답을 받았을 때: 다시 부를 수 있는 시각을 정해 두고 오류를 만듭니다. */
  function rateError(headers) {
    let at = null;
    const retry = Number(headers['retry-after']);
    const reset = Number(headers['x-ratelimit-reset']);
    if (Number.isFinite(retry) && retry > 0) at = new Date(now().getTime() + retry * 1000);
    else if (Number.isFinite(reset) && reset > 0) at = new Date(reset * 1000);
    blockedUntil = at ?? new Date(now().getTime() + 3600000);
    return new RateLimitError(limitMessage(at), at);
  }

  // ---- 실제 요청 ----
  function pickHeaders(res) {
    const h = {};
    for (const k of KEPT_HEADERS) {
      const v = res.headers?.get?.(k);
      if (v !== null && v !== undefined) h[k] = v;
    }
    return h;
  }

  /** 5xx와 연결 실패는 2번까지 다시 해 봅니다. kind가 'api'면 호출 수를 셉니다. */
  async function send(url, init, kind) {
    // 오프라인이면 여기까지 오지 않아야 합니다. 혹시 와도 인터넷에 나가지 않게 한 번 더 막습니다.
    if (isOffline) throw offlineError(url);
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (kind === 'api') {
        if (attempt > 0 && calls >= maxCalls) break;
        calls++;
      } else {
        rawCalls++;
      }
      let res;
      let text = '';
      try {
        res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
        // 본문을 읽다가 끊기는 것도 연결 실패로 칩니다.
        if (res.status !== 304) text = await res.text();
      } catch (e) {
        const why = e?.cause?.code || e?.code || e?.name || '알 수 없는 오류';
        lastError = new GithubNetworkError(`GitHub에 연결하지 못했습니다(${shortUrl(url)}): ${why}`);
        if (attempt < 2) await sleep(retryDelayMs * (attempt + 1));
        continue;
      }
      if (res.status >= 500 && attempt < 2) {
        lastError = new GithubHttpError(`GitHub가 ${res.status}번 오류로 답했습니다(${shortUrl(url)}).`, res.status);
        await sleep(retryDelayMs * (attempt + 1));
        continue;
      }
      return { status: res.status, headers: pickHeaders(res), text };
    }
    throw lastError;
  }

  function apiUrl(pathOrUrl) {
    const p = String(pathOrUrl);
    let u;
    if (/^https?:\/\//i.test(p)) u = new URL(p);
    else if (p.startsWith('/')) u = new URL(API_ROOT + p);
    else throw new Error(`GitHub 경로는 '/'로 시작해야 합니다: ${p.slice(0, 80)}`);
    // 열쇠가 다른 곳으로 새지 않게 api.github.com 만 부릅니다.
    if (u.origin !== API_ROOT) throw new Error(`api.github.com 이 아닌 주소는 부르지 않습니다: ${u.origin}`);
    return u.href;
  }

  function apiHeaders(accept) {
    const h = { 'User-Agent': userAgent, Accept: accept, 'X-GitHub-Api-Version': API_VERSION };
    if (authToken) h.Authorization = `Bearer ${authToken}`;
    return h;
  }

  function parseJson(text, url) {
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      throw new GithubHttpError(`GitHub 응답을 읽지 못했습니다(${shortUrl(url)}).`, 0);
    }
  }

  function errorDetail(text) {
    try {
      const m = JSON.parse(text)?.message;
      return typeof m === 'string' ? ` — ${m.slice(0, 120)}` : '';
    } catch {
      return '';
    }
  }

  /**
   * '/repos/a/b' 같은 경로나 전체 주소를 받습니다. 200과 404는 받아 둡니다(404는 data=null).
   * staleOk: 한도 때문에 못 부를 때, 기한이 지난 받아 둔 것이라도 있으면 그것을 돌려줍니다(stale: true).
   * reduce: 받은 data 를 작게 줄여 돌려주는 함수. 주면 줄인 것만 받아 두고, 돌려주는 data 도 줄인 것입니다.
   *   - 받아 둔 파일에 reduced: <reduceTag> 표시가 남습니다. 예전에 통째로 받아 둔 파일은 읽을 때 줄여서 다시 씁니다.
   *   - 줄이는 방법을 바꾸면 reduceTag 도 바꿉니다. 표시가 다른 파일은 기한이 지난 것으로 보고 통째로 다시 받습니다
   *     (이미 줄인 것은 다시 줄일 수 없고, "안 바뀌었나요?"(304)로 넘어가면 예전 방법으로 줄인 것이 계속 남기 때문입니다).
   * 오프라인이면 받아 둔 것을 기한과 상관없이 돌려주고(기한이 지났으면 stale: true), 없으면 OfflineError.
   */
  async function get(pathOrUrl, { ttlHours = 20, accept = DEFAULT_ACCEPT, staleOk = false, reduce = null, reduceTag = 'v1' } = {}) {
    const url = apiUrl(pathOrUrl);
    const file = cacheFile(url, accept);
    let cached = readCache(file);
    const reducing = typeof reduce === 'function';
    let outdated = false; // 예전 방법으로 줄여 둔 것인지
    if (cached && reducing && cached.status === 200) {
      if (cached.reduced === undefined) {
        const small = applyReduce(reduce, cached.data);
        if (small.ok) {
          cached = { ...cached, data: small.data, reduced: reduceTag };
          writeCache(file, cached);
        }
      } else if (cached.reduced !== reduceTag) {
        outdated = true;
      }
    }
    if (cached && !outdated && isFresh(cached, ttlHours)) return fromCache(cached, false);
    if (isOffline) {
      if (cached) return fromCache(cached, outdated || !isFresh(cached, ttlHours));
      throw offlineError(url);
    }

    const blocked = limitBlock();
    if (blocked) {
      if (staleOk && cached) return fromCache(cached, true);
      throw blocked;
    }

    const headers = apiHeaders(accept);
    if (cached?.etag && !outdated) headers['If-None-Match'] = cached.etag;
    const r = await send(url, { method: 'GET', headers }, 'api');
    noteRate(r.headers);

    if (r.status === 304 && cached) {
      cached.savedAt = kstIso(now());
      writeCache(file, cached);
      return fromCache(cached, false);
    }
    if (r.status === 200 || r.status === 404) {
      const entry = {
        savedAt: kstIso(now()),
        status: r.status,
        etag: r.headers.etag || '',
        link: r.headers.link || '',
        data: r.status === 200 ? parseJson(r.text, url) : null,
      };
      if (reducing && r.status === 200) {
        const small = applyReduce(reduce, entry.data);
        if (small.ok) {
          entry.data = small.data;
          entry.reduced = reduceTag;
        }
      }
      writeCache(file, entry);
      return { status: entry.status, data: entry.data, headers: r.headers, fromCache: false, stale: false, savedAt: entry.savedAt };
    }
    if (r.status > 200 && r.status < 300) {
      // 202(계산 중) 같은 답은 받아 두지 않습니다. 다음에 다시 물어야 하기 때문입니다.
      let data = null;
      try {
        data = r.text ? JSON.parse(r.text) : null;
      } catch {
        data = null;
      }
      return { status: r.status, data, headers: r.headers, fromCache: false, stale: false, savedAt: kstIso(now()) };
    }
    if (isRateLimited(r.status, r.headers, r.text)) {
      const err = rateError(r.headers);
      if (staleOk && cached) return fromCache(cached, true);
      throw err;
    }
    if (r.status === 401) throw new GithubHttpError('GitHub 열쇠(GITHUB_TOKEN)가 거절됐습니다. 열쇠를 다시 확인해 주세요.', 401);
    throw new GithubHttpError(`GitHub가 ${r.status}번으로 답했습니다(${shortUrl(url)})${errorDetail(r.text)}`, r.status);
  }

  /** 여러 쪽을 이어 붙입니다. Link 머리글의 rel="next"를 따라갑니다. */
  async function getAllPages(pathOrUrl, { maxPages = 3, ttlHours = 20, accept = DEFAULT_ACCEPT } = {}) {
    const out = [];
    let next = pathOrUrl;
    for (let i = 0; i < maxPages && next; i++) {
      const res = await get(next, { ttlHours, accept });
      if (res.status === 404 || res.data === null || res.data === undefined) break;
      if (Array.isArray(res.data)) out.push(...res.data);
      else if (Array.isArray(res.data.items)) out.push(...res.data.items);
      else out.push(res.data);
      next = nextLink(res.headers.link);
    }
    return out;
  }

  function encodeSegments(p, what) {
    const segs = String(p).split('/');
    if (!segs.length || segs.some((s) => s === '' || s === '.' || s === '..')) throw new Error(`${what} 형식이 아닙니다: ${String(p).slice(0, 80)}`);
    return segs.map(encodeURIComponent).join('/');
  }

  /** 저장소 안의 파일 하나를 글자로 받습니다. 없으면 null. API 한도를 쓰지 않고, 열쇠도 보내지 않습니다. */
  async function getRaw(fullName, branch, filePath, { ttlHours = 20 } = {}) {
    if (!isValidFullName(fullName)) throw new Error(`저장소 이름 형식이 아닙니다: ${String(fullName).slice(0, 80)}`);
    const url = `${RAW_ROOT}/${fullName}/${encodeSegments(branch, '가지 이름')}/${encodeSegments(filePath, '파일 경로')}`;
    const file = cacheFile(url, 'raw');
    const cached = readCache(file);
    if (cached && isFresh(cached, ttlHours)) return cached.data ?? null;
    if (isOffline) {
      if (cached) return cached.data ?? null; // 기한이 지났어도 받아 둔 것을 씁니다.
      throw offlineError(url);
    }

    const headers = { 'User-Agent': userAgent };
    if (cached?.etag) headers['If-None-Match'] = cached.etag;
    const r = await send(url, { method: 'GET', headers }, 'raw');

    if (r.status === 304 && cached) {
      cached.savedAt = kstIso(now());
      writeCache(file, cached);
      return cached.data ?? null;
    }
    if (r.status === 200 || r.status === 404) {
      const entry = { savedAt: kstIso(now()), status: r.status, etag: r.headers.etag || '', link: '', data: r.status === 200 ? r.text : null };
      writeCache(file, entry);
      return entry.data;
    }
    throw new GithubHttpError(`파일을 받지 못했습니다(${r.status}번, ${shortUrl(url)}).`, r.status);
  }

  /** GraphQL 묶음 조회. 열쇠가 있어야 하고, 받아 두지 않습니다. */
  async function graphql(query, variables = {}) {
    if (isOffline) throw offlineError(`${API_ROOT}/graphql`);
    if (!authToken) throw new Error('GitHub 열쇠(GITHUB_TOKEN)가 없어 묶음 조회(GraphQL)를 부를 수 없습니다.');
    const blocked = limitBlock();
    if (blocked) throw blocked;
    const url = `${API_ROOT}/graphql`;
    const headers = { ...apiHeaders(DEFAULT_ACCEPT), 'Content-Type': 'application/json' };
    const r = await send(url, { method: 'POST', headers, body: JSON.stringify({ query, variables }) }, 'api');
    if (r.status === 200) {
      const body = parseJson(r.text, url) ?? {};
      return { data: body.data ?? null, errors: Array.isArray(body.errors) ? body.errors : [] };
    }
    if (isRateLimited(r.status, r.headers, r.text)) throw rateError(r.headers);
    if (r.status === 401) throw new GithubHttpError('GitHub 열쇠(GITHUB_TOKEN)가 거절됐습니다. 열쇠를 다시 확인해 주세요.', 401);
    throw new GithubHttpError(`GitHub 묶음 조회가 ${r.status}번으로 답했습니다${errorDetail(r.text)}`, r.status);
  }

  return {
    get,
    getAllPages,
    getRaw,
    graphql,
    /** 이번 실행에서 실제로 인터넷으로 나간 API 호출 수 */
    get calls() {
      return calls;
    },
    /** raw.githubusercontent.com 으로 나간 수(API 한도와 무관) */
    get rawCalls() {
      return rawCalls;
    },
    /** 마지막으로 본 남은 호출 수(모르면 null) */
    get remaining() {
      return remaining;
    },
    /** 한도가 다시 차는 시각(모르면 null) */
    get resetAt() {
      return resetAt;
    },
    /** 열쇠가 있는지(값은 돌려주지 않습니다) */
    get hasToken() {
      return authToken !== '';
    },
    /** 오프라인(받아 둔 것만 씀)으로 만들었는지 */
    get offline() {
      return isOffline;
    },
  };
}
