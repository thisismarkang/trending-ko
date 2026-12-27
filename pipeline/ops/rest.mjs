// GitHub REST API 가운데 "쓰는 일"(승인 요청·알림 글·가지 만들기)을 맡는 작은 호출기입니다.
// 읽기 전용 수집은 pipeline/lib/github.mjs(createGithub)가 맡고, 여기서는 받아 두기(캐시) 없이 그때그때 부릅니다.
// - api.github.com 만 부릅니다. 열쇠(GITHUB_TOKEN) 값은 화면·기록·오류 글 어디에도 넣지 않습니다.
// - fetchImpl 을 바꿔 넣을 수 있어, 시험에서는 가짜 fetch 로 인터넷 없이 돌립니다.
//
// 아래 주소와 칸 이름은 2026-12-27에 공식 문서(docs.github.com/en/rest)에서 확인했습니다.
//   승인 요청:   GET·POST /repos/{owner}/{repo}/pulls, GET·PATCH /repos/{owner}/{repo}/pulls/{번호}, GET …/pulls/{번호}/files
//   알림 글:     GET·POST /repos/{owner}/{repo}/issues, GET·PATCH /repos/{owner}/{repo}/issues/{번호}
//   댓글·담당자: POST /repos/{owner}/{repo}/issues/{번호}/comments, POST …/issues/{번호}/assignees
//   가지:        GET /git/ref/heads/{가지}, POST /git/refs, PATCH·DELETE /git/refs/heads/{가지}
//   글의 출처:   GET /commits?path={파일}, GET /commits/{커밋}/pulls (그 커밋을 main 에 들여온 승인 요청)
//   커밋 만들기: GET·POST /git/commits, POST /git/trees (sha 를 null 로 주면 그 파일을 지웁니다)
import { isValidFullName } from '../lib/slug.mjs';

const API_ROOT = 'https://api.github.com';
const API_VERSION = '2022-11-28'; // 문서 기준 2028-03-10까지 지원됩니다.

/** GitHub가 오류 번호로 답했을 때. status 에 번호가 있습니다(연결 실패는 0). */
export class RestError extends Error {
  constructor(message, { status = 0, method = '', path = '' } = {}) {
    super(message);
    this.name = 'RestError';
    this.status = status;
    this.method = method;
    this.path = path;
  }
}

function sleepMs(ms) {
  return ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
}

/** 오류 글에 넣을 GitHub의 설명(짧게). 열쇠나 머리글은 넣지 않습니다. */
function detailOf(data) {
  if (!data || typeof data !== 'object') return '';
  const parts = [];
  if (typeof data.message === 'string') parts.push(data.message);
  const first = Array.isArray(data.errors) ? data.errors[0] : null;
  if (typeof first === 'string') parts.push(first);
  else if (first && typeof first.message === 'string') parts.push(first.message);
  const text = parts.join(' / ').replace(/\s+/g, ' ').trim();
  return text ? ` — ${text.slice(0, 200)}` : '';
}

/**
 * 호출기를 만듭니다.
 *   token: GITHUB_TOKEN (없으면 인증 없이 부르며, 쓰는 일은 거절됩니다)
 *   repo: 'owner/name' (GITHUB_REPOSITORY)
 *   fetchImpl: 시험에서는 가짜 fetch
 */
export function createRest({
  token = process.env.GITHUB_TOKEN,
  repo = process.env.GITHUB_REPOSITORY,
  fetchImpl = fetch,
  userAgent = 'trending-ko-ops',
  timeoutMs = 30000,
  retryDelayMs = 1000,
} = {}) {
  if (!isValidFullName(repo)) throw new Error('저장소 이름(GITHUB_REPOSITORY)이 owner/name 모양이 아닙니다.');
  const authToken = typeof token === 'string' ? token.trim() : '';
  const base = `/repos/${repo}`;
  let calls = 0;

  function headers(hasBody) {
    const h = { 'User-Agent': userAgent, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': API_VERSION };
    if (authToken) h.Authorization = `Bearer ${authToken}`;
    if (hasBody) h['Content-Type'] = 'application/json';
    return h;
  }

  /**
   * 한 번 부릅니다. 2xx 는 { status, data } 로 돌려주고, allow 에 적힌 번호(예: 404)도 그대로 돌려줍니다.
   * 그 밖의 번호는 RestError. 읽기(GET)만 5xx·연결 실패 때 2번까지 다시 해 봅니다(쓰기는 두 번 실행될 수 있어 다시 하지 않습니다).
   */
  async function request(method, path, { query = null, body = undefined, allow = [] } = {}) {
    if (typeof path !== 'string' || !path.startsWith('/')) throw new Error(`GitHub 경로는 '/'로 시작해야 합니다: ${String(path).slice(0, 80)}`);
    const url = new URL(API_ROOT + path);
    if (url.origin !== API_ROOT) throw new Error('api.github.com 이 아닌 주소는 부르지 않습니다.');
    for (const [k, v] of Object.entries(query || {})) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
    const shown = `${method} ${url.pathname}`.slice(0, 160);
    const tries = method === 'GET' ? 3 : 1;
    let lastError = null;
    for (let attempt = 0; attempt < tries; attempt++) {
      calls++;
      let res;
      let text = '';
      try {
        const init = { method, headers: headers(body !== undefined) };
        if (body !== undefined) init.body = JSON.stringify(body);
        if (timeoutMs > 0) init.signal = AbortSignal.timeout(timeoutMs);
        res = await fetchImpl(url.href, init);
        text = await res.text();
      } catch (e) {
        const why = e?.cause?.code || e?.code || e?.name || '알 수 없는 오류';
        lastError = new RestError(`GitHub에 연결하지 못했습니다(${shown}): ${why}`, { status: 0, method, path });
        if (attempt < tries - 1) await sleepMs(retryDelayMs * (attempt + 1));
        continue;
      }
      let data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = null;
        }
      }
      if (res.status >= 500 && attempt < tries - 1) {
        lastError = new RestError(`GitHub가 ${res.status}번 오류로 답했습니다(${shown}).`, { status: res.status, method, path });
        await sleepMs(retryDelayMs * (attempt + 1));
        continue;
      }
      if ((res.status >= 200 && res.status < 300) || allow.includes(res.status)) return { status: res.status, data };
      const limited = res.status === 429 || (res.status === 403 && /rate limit/i.test(text.slice(0, 500)));
      const what = limited ? 'GitHub 호출 한도에 걸렸습니다' : res.status === 401 ? 'GitHub 열쇠(GITHUB_TOKEN)가 거절됐습니다' : `GitHub가 ${res.status}번으로 답했습니다`;
      throw new RestError(`${what}(${shown})${detailOf(data)}`, { status: res.status, method, path });
    }
    throw lastError;
  }

  /** 여러 쪽을 이어 붙입니다(한 쪽 100개). 100개보다 적게 오면 마지막 쪽입니다. */
  async function paged(path, query = {}, { maxPages = 3 } = {}) {
    const out = [];
    for (let page = 1; page <= maxPages; page++) {
      const { data } = await request('GET', path, { query: { ...query, per_page: 100, page } });
      const list = Array.isArray(data) ? data : [];
      out.push(...list);
      if (list.length < 100) break;
    }
    return out;
  }

  const num = (n) => {
    if (!Number.isInteger(n) || n <= 0) throw new Error(`번호가 올바르지 않습니다: ${String(n).slice(0, 20)}`);
    return n;
  };
  /** 가지 이름을 주소에 넣을 모양으로(빗금은 그대로 두고 조각마다 글자 처리) */
  const refPath = (ref) => {
    const segs = String(ref).split('/');
    if (segs.some((s) => s === '' || s === '.' || s === '..')) throw new Error(`가지 이름이 올바르지 않습니다: ${String(ref).slice(0, 80)}`);
    return segs.map(encodeURIComponent).join('/');
  };

  return {
    repo,
    request,
    paged,
    get calls() {
      return calls;
    },
    get hasToken() {
      return authToken !== '';
    },

    // ---- 승인 요청(PR) ----
    listPulls: (query = {}, opts = {}) => paged(`${base}/pulls`, query, opts),
    getPull: async (number) => (await request('GET', `${base}/pulls/${num(number)}`)).data,
    createPull: async ({ title, head, base: baseBranch, body }) => (await request('POST', `${base}/pulls`, { body: { title, head, base: baseBranch, body } })).data,
    /** 승인 요청이 바꾼 파일들. GitHub는 3000개까지만 알려 줍니다. */
    listPullFiles: (number) => paged(`${base}/pulls/${num(number)}/files`, {}, { maxPages: 30 }),
    updatePull: async (number, patch) => (await request('PATCH', `${base}/pulls/${num(number)}`, { body: patch })).data,

    // ---- 알림 글(이슈)과 댓글 ----
    listIssues: (query = {}, opts = {}) => paged(`${base}/issues`, query, opts),
    getIssue: async (number) => (await request('GET', `${base}/issues/${num(number)}`)).data,
    createIssue: async ({ title, body, assignees = [] }) => (await request('POST', `${base}/issues`, { body: { title, body, assignees } })).data,
    updateIssue: async (number, patch) => (await request('PATCH', `${base}/issues/${num(number)}`, { body: patch })).data,
    addComment: async (number, body) => (await request('POST', `${base}/issues/${num(number)}/comments`, { body: { body } })).data,
    addAssignees: async (number, assignees) => (await request('POST', `${base}/issues/${num(number)}/assignees`, { body: { assignees } })).data,

    // ---- 가지와 커밋 ----
    /** 가지 끝의 커밋 번호(sha). 가지가 없으면 null. */
    getBranchSha: async (branch) => {
      const r = await request('GET', `${base}/git/ref/heads/${refPath(branch)}`, { allow: [404] });
      const sha = r.status === 404 ? null : r.data?.object?.sha;
      return typeof sha === 'string' && sha ? sha : null;
    },
    /** main 에서 그 파일을 마지막으로 바꾼 커밋 번호. 없으면 null. */
    lastCommitOf: async (file, branch = 'main') => {
      const { data } = await request('GET', `${base}/commits`, { query: { sha: branch, path: file, per_page: 1 } });
      const sha = Array.isArray(data) ? data[0]?.sha : null;
      return typeof sha === 'string' && sha ? sha : null;
    },
    /** 그 커밋을 들여온 승인 요청들. main 에 바로 올린 커밋이면 빈 배열. */
    listCommitPulls: (sha) => paged(`${base}/commits/${encodeURIComponent(sha)}/pulls`, {}, { maxPages: 1 }),
    getCommit: async (sha) => (await request('GET', `${base}/git/commits/${encodeURIComponent(sha)}`)).data,
    createTree: async ({ baseTree, entries }) => (await request('POST', `${base}/git/trees`, { body: { base_tree: baseTree, tree: entries } })).data,
    createCommit: async ({ message, tree, parents }) => (await request('POST', `${base}/git/commits`, { body: { message, tree, parents } })).data,
    /** 가지를 만듭니다. 이미 있으면 그 가지를 새 커밋으로 옮깁니다(우리 봇이 만든 draft/ 가지에만 씁니다). */
    setBranch: async (branch, sha) => {
      const made = await request('POST', `${base}/git/refs`, { body: { ref: `refs/heads/${branch}`, sha }, allow: [409, 422] });
      if (made.status === 201) return 'created';
      await request('PATCH', `${base}/git/refs/heads/${refPath(branch)}`, { body: { sha, force: true } });
      return 'moved';
    },
    /** 가지를 지웁니다. 이미 없으면 false. */
    deleteBranch: async (branch) => {
      const r = await request('DELETE', `${base}/git/refs/heads/${refPath(branch)}`, { allow: [404, 422] });
      return r.status === 204;
    },
  };
}

/**
 * 자동 실행(GitHub Actions) 환경 변수에서 저장소와 주인을 읽습니다.
 * 돌려주는 값: { repo, owner, token }. 모양이 이상하면 한국어 설명과 함께 예외를 던집니다.
 */
export function actionsContext(env = process.env) {
  const repo = String(env.GITHUB_REPOSITORY ?? '').trim();
  if (!isValidFullName(repo)) throw new Error('환경 변수 GITHUB_REPOSITORY 가 없습니다. 이 프로그램은 GitHub 자동 실행 안에서 돌립니다.');
  const owner = String(env.GITHUB_REPOSITORY_OWNER ?? '').trim() || repo.split('/')[0];
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner)) throw new Error('저장소 주인 이름(GITHUB_REPOSITORY_OWNER)이 올바르지 않습니다.');
  const token = String(env.GITHUB_TOKEN ?? '').trim();
  if (!token) throw new Error('환경 변수 GITHUB_TOKEN 이 없습니다.');
  return { repo, owner, token };
}
