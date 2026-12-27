// 운영 프로그램 시험에서 함께 쓰는 도우미입니다. 시험 파일이 아닙니다(이름이 .test.mjs 로 끝나지 않게 둡니다).
// - 실제 data/ 와 content/ 를 건드리지 않도록 임시 폴더(os.tmpdir 아래)만 씁니다.
// - GitHub는 부르지 않습니다. fakeGithub() 이 기억 속의 가짜 GitHub 노릇을 하는 fetch 를 만들어 줍니다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const REPO = 'example-owner/trending-ko';
export const OWNER = 'example-owner';
export const BOT = { login: 'github-actions[bot]', type: 'Bot' };

const made = [];
process.on('exit', () => {
  for (const dir of made) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // 못 지워도 시험 결과와는 무관합니다.
    }
  }
});

/** 임시 작업 폴더를 만들고 DIR 과 같은 이름의 경로 묶음을 돌려줍니다. 시험 프로세스가 끝날 때 스스로 지웁니다. */
export function makeTmp(prefix = 'ops-test-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(root);
  const dirs = {
    config: path.join(root, 'config'),
    data: path.join(root, 'data'),
    snapshots: path.join(root, 'data', 'snapshots'),
    repos: path.join(root, 'data', 'repos'),
    runs: path.join(root, 'data', 'runs'),
    content: path.join(root, 'content'),
    drafts: path.join(root, 'content', 'drafts'),
    tools: path.join(root, 'content', 'tools'),
    rejected: path.join(root, 'content', 'rejected'),
    cache: path.join(root, '.cache'),
    readmeCache: path.join(root, '.cache', 'readme'),
    githubCache: path.join(root, '.cache', 'github'),
  };
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
  return { root, dirs };
}

export function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

export function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

/** 계약 2.5 모양의 초안 하나. over 로 칸을 바꿔 넣습니다. */
export function sampleDraft(fullName = 'acme/meeting-buddy', over = {}) {
  const slug = fullName.replace('/', '--').toLowerCase();
  return {
    slug,
    fullName,
    koName: '회의록 정리 도우미',
    headline: '녹취 글을 넣으면 회의록이 나옵니다',
    what: '회의 녹취 글을 넣으면 한 장짜리 회의록과 할 일 목록으로 정리해 줍니다.',
    example: { taskId: 'meeting-notes', before: '지금은 녹취 글을 다시 읽으며 회의록을 직접 씁니다', after: '녹취 글만 올려 요약과 할 일 목록을 받아 봅니다', hurdle: 'Claude 계정이 있어야 합니다' },
    tasks: [{ id: 'meeting-notes', quote: 'turns raw meeting transcripts into clean meeting notes with action items' }],
    overview: { what: 'Claude에 올려 쓰는 회의록 정리 도구입니다.', who: '회의가 잦아 회의록 쓰는 시간이 아까운 분께 맞습니다.', prep: 'Claude 계정이 필요합니다.' },
    useCases: [{ taskId: 'meeting-notes', text: '회의가 끝나면 녹취 글을 올려 요약과 할 일 목록을 받습니다.' }],
    cautions: ['지금은 영어와 한국어에서만 동작합니다.'],
    howto: {
      minutes: 5,
      device: 'pc',
      steps: [{ text: '설정 화면을 엽니다.', find: 'Settings', copy: 'npx meeting-buddy install' }],
      done: '목록에 이름이 보이면 설치가 끝난 것입니다.',
      troubles: ['올리기가 실패하면 파일 크기를 확인합니다.'],
      remove: '설정 화면에서 지웁니다.',
    },
    translation: null,
    operatorNote: '',
    ai: { model: 'claude-sonnet-5-6', generatedAt: '2026-12-27T07:10:00+09:00', provider: 'api' },
    review: { status: 'draft', approvedAt: null, checked: { what: false, who: false, caution: false }, easeConfirmed: false, copyButtonAllowed: false, videoUrl: '' },
    ...over,
  };
}

/** 계약 2.2 모양의 저장소 사실 하나(시험에 필요한 칸만). */
export function sampleRepo(fullName = 'acme/meeting-buddy', over = {}) {
  const slug = fullName.replace('/', '--').toLowerCase();
  return {
    slug,
    fullName,
    url: `https://github.com/${fullName}`,
    description: '',
    license: { spdx: 'MIT', name: 'MIT License', translateAllowed: true, reason: '', plain: '누구나 자유롭게 쓰고 고치고 나눌 수 있습니다.' },
    isFork: false,
    ownerLogin: fullName.split('/')[0],
    repoId: 1001,
    defaultBranch: 'main',
    readme: { found: true, path: 'README.md', bytes: 0, sha256: '', fetchedAt: '2026-12-27T05:42:10+09:00' },
    ease: { level: 'prep', ruleIds: ['E2-1'], candidateReady: true },
    prerequisites: ['claude-account'],
    checks: [],
    status: { exists: true, lastCheckedAt: '2026-12-20T05:42:10+09:00', installGuideHidden: false, hideReason: '' },
    updatedAt: '2026-12-20T05:42:10+09:00',
    ...over,
  };
}

function response(status, body) {
  const text = body === undefined || body === null ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: () => null },
    text: async () => text,
    json: async () => (text ? JSON.parse(text) : null),
  };
}

/**
 * 기억 속의 가짜 GitHub. `fetch` 대신 넣을 함수(fetchImpl)와, 안을 들여다볼 store 를 돌려줍니다.
 *   store.pulls / store.issues: 승인 요청과 알림 글(같은 번호 줄을 씁니다)
 *   store.branches: Map(가지 이름 -> 커밋 번호), store.mainFiles: main 에 있는 파일 경로(Set)
 *   store.prFiles: Map(요청 번호 -> 바꾼 파일 경로 배열), store.lastCommits: Map(파일 경로 -> 마지막 커밋 번호), store.commitPulls: Map(커밋 번호 -> 요청 번호)
 *   store.requests: 받은 요청 기록 [{ method, path, query, body, auth }]
 *   store.fail: (요청) => 응답 번호 | null  — 일부러 실패시킬 때
 *   store.allowPrCreate: false 로 두면 승인 요청 만들기를 403 으로 거절합니다(저장소 설정이 꺼져 있는 경우 흉내).
 */
export function fakeGithub({ repo = REPO } = {}) {
  const store = {
    repo,
    nextNumber: 1,
    nextSha: 1,
    pulls: [],
    issues: [],
    comments: [],
    branches: new Map([['main', 'sha-main-0']]),
    commits: new Map([['sha-main-0', { sha: 'sha-main-0', tree: { sha: 'tree-main-0' } }]]),
    trees: new Map(),
    mainFiles: new Set(),
    prFiles: new Map(),
    lastCommits: new Map(),
    commitPulls: new Map(),
    requests: [],
    fail: null,
    allowPrCreate: true,
  };
  const base = `/repos/${repo}`;
  const sha = (prefix) => `${prefix}-${store.nextSha++}`;

  async function fetchImpl(url, init = {}) {
    const u = new URL(url);
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    const query = Object.fromEntries(u.searchParams.entries());
    const p = decodeURIComponent(u.pathname);
    const req = { method, path: p, query, body, auth: init.headers?.Authorization || '', host: u.host };
    store.requests.push(req);
    if (u.host !== 'api.github.com') return response(599, { message: 'wrong host' });
    const forced = store.fail ? store.fail(req) : null;
    if (forced) return response(forced, { message: `forced ${forced}` });
    if (!p.startsWith(base)) return response(404, { message: 'Not Found' });
    const rest = p.slice(base.length);
    let m;

    // ---- 승인 요청 ----
    if (rest === '/pulls' && method === 'GET') {
      let list = store.pulls.filter((x) => (query.state === 'all' ? true : x.state === (query.state || 'open')));
      if (query.base) list = list.filter((x) => x.base.ref === query.base);
      const key = query.sort === 'updated' ? 'updated_at' : 'number';
      list = [...list].sort((a, b) => (key === 'number' ? a.number - b.number : String(a[key]).localeCompare(String(b[key]))));
      if (query.direction === 'desc') list.reverse();
      const per = Number(query.per_page || 30);
      const page = Number(query.page || 1);
      return response(200, list.slice((page - 1) * per, page * per));
    }
    if (rest === '/pulls' && method === 'POST') {
      if (!store.allowPrCreate) return response(403, { message: 'GitHub Actions is not permitted to create or approve pull requests.' });
      if (!store.branches.has(body.head)) return response(422, { message: 'Validation Failed', errors: [{ message: 'head branch does not exist' }] });
      if (store.pulls.some((x) => x.state === 'open' && x.head.ref === body.head)) return response(422, { message: 'Validation Failed', errors: [{ message: 'A pull request already exists' }] });
      const number = store.nextNumber++;
      const pr = {
        number,
        title: body.title,
        body: body.body,
        state: 'open',
        user: { ...BOT },
        head: { ref: body.head, sha: store.branches.get(body.head), repo: { full_name: repo } },
        base: { ref: body.base },
        merged: false,
        merged_at: null,
        merged_by: null,
        closed_at: null,
        closed_by: null,
        assignees: [],
        updated_at: new Date(Date.UTC(2026, 11, 27, 0, 0, number)).toISOString(),
      };
      store.pulls.push(pr);
      return response(201, pr);
    }
    if ((m = /^\/pulls\/(\d+)$/.exec(rest))) {
      const pr = store.pulls.find((x) => x.number === Number(m[1]));
      if (!pr) return response(404, { message: 'Not Found' });
      if (method === 'GET') return response(200, pr);
      if (method === 'PATCH') {
        if (body.state === 'closed' && pr.state === 'open') {
          pr.state = 'closed';
          pr.closed_at = '2026-12-27T00:30:00Z';
          pr.closed_by = { ...BOT };
        }
        if (typeof body.body === 'string') pr.body = body.body;
        if (typeof body.title === 'string') pr.title = body.title;
        return response(200, pr);
      }
    }
    if ((m = /^\/pulls\/(\d+)\/files$/.exec(rest)) && method === 'GET') {
      const files = (store.prFiles.get(Number(m[1])) || []).map((filename) => ({ filename, status: 'modified' }));
      const page = Number(query.page || 1);
      return response(200, files.slice((page - 1) * 100, page * 100));
    }
    if (rest === '/commits' && method === 'GET') {
      const last = store.lastCommits.get(query.path);
      return response(200, last ? [{ sha: last }] : []);
    }
    if ((m = /^\/commits\/([^/]+)\/pulls$/.exec(rest)) && method === 'GET') {
      return response(200, store.pulls.filter((x) => x.number === store.commitPulls.get(m[1])));
    }

    // ---- 알림 글 ----
    if (rest === '/issues' && method === 'GET') {
      const all = [...store.issues, ...store.pulls.map((x) => ({ ...x, pull_request: {} }))];
      const list = all.filter((x) => x.state === (query.state || 'open')).sort((a, b) => b.number - a.number);
      const per = Number(query.per_page || 30);
      const page = Number(query.page || 1);
      return response(200, list.slice((page - 1) * per, page * per));
    }
    if (rest === '/issues' && method === 'POST') {
      const issue = { number: store.nextNumber++, title: body.title, body: body.body, state: 'open', user: { ...BOT }, assignees: (body.assignees || []).map((login) => ({ login })) };
      store.issues.push(issue);
      return response(201, issue);
    }
    if ((m = /^\/issues\/(\d+)$/.exec(rest))) {
      const n = Number(m[1]);
      const item = store.issues.find((x) => x.number === n) || store.pulls.find((x) => x.number === n);
      if (!item) return response(404, { message: 'Not Found' });
      if (method === 'GET') return response(200, item);
      if (method === 'PATCH') {
        if (body.state) item.state = body.state;
        return response(200, item);
      }
    }
    if ((m = /^\/issues\/(\d+)\/comments$/.exec(rest)) && method === 'POST') {
      const n = Number(m[1]);
      if (![...store.issues, ...store.pulls].some((x) => x.number === n)) return response(404, { message: 'Not Found' });
      const c = { number: n, body: body.body };
      store.comments.push(c);
      return response(201, c);
    }
    if ((m = /^\/issues\/(\d+)\/assignees$/.exec(rest)) && method === 'POST') {
      const n = Number(m[1]);
      const item = store.issues.find((x) => x.number === n) || store.pulls.find((x) => x.number === n);
      if (!item) return response(404, { message: 'Not Found' });
      item.assignees = [...(item.assignees || []), ...body.assignees.map((login) => ({ login }))];
      return response(201, item);
    }

    // ---- 가지와 커밋 ----
    if ((m = /^\/git\/ref\/heads\/(.+)$/.exec(rest)) && method === 'GET') {
      return store.branches.has(m[1]) ? response(200, { ref: `refs/heads/${m[1]}`, object: { sha: store.branches.get(m[1]) } }) : response(404, { message: 'Not Found' });
    }
    if ((m = /^\/git\/commits\/(.+)$/.exec(rest)) && method === 'GET') {
      return store.commits.has(m[1]) ? response(200, store.commits.get(m[1])) : response(404, { message: 'Not Found' });
    }
    if (rest === '/git/trees' && method === 'POST') {
      for (const e of body.tree) {
        if (e.sha === null && !store.mainFiles.has(e.path)) return response(422, { message: 'GitRPC::BadObjectState' });
      }
      const id = sha('tree');
      store.trees.set(id, { base_tree: body.base_tree, tree: body.tree });
      return response(201, { sha: id });
    }
    if (rest === '/git/commits' && method === 'POST') {
      const id = sha('commit');
      store.commits.set(id, { sha: id, message: body.message, tree: { sha: body.tree }, parents: body.parents });
      return response(201, store.commits.get(id));
    }
    if (rest === '/git/refs' && method === 'POST') {
      const name = String(body.ref).replace(/^refs\/heads\//, '');
      if (store.branches.has(name)) return response(422, { message: 'Reference already exists' });
      store.branches.set(name, body.sha);
      return response(201, { ref: body.ref, object: { sha: body.sha } });
    }
    if ((m = /^\/git\/refs\/heads\/(.+)$/.exec(rest))) {
      if (method === 'PATCH') {
        if (!store.branches.has(m[1])) return response(422, { message: 'Reference does not exist' });
        store.branches.set(m[1], body.sha);
        return response(200, { object: { sha: body.sha } });
      }
      if (method === 'DELETE') {
        if (!store.branches.has(m[1])) return response(422, { message: 'Reference does not exist' });
        store.branches.delete(m[1]);
        return response(204, null);
      }
    }
    return response(404, { message: `no route: ${method} ${rest}` });
  }

  /** 주인이 승인 요청을 합친 것처럼 꾸밉니다. body 를 주면 본문(상자 표시)도 바꿉니다. */
  function merge(number, { by = OWNER, at = '2026-12-27T00:10:00Z', body } = {}) {
    const pr = store.pulls.find((x) => x.number === number);
    pr.state = 'closed';
    pr.merged = true;
    pr.merged_at = at;
    pr.merged_by = { login: by };
    pr.closed_at = at;
    pr.closed_by = { login: by };
    pr.updated_at = at;
    if (typeof body === 'string') pr.body = body;
    return pr;
  }

  /** 바깥 사람이 연 승인 요청을 주인이 합쳐, 그 파일들이 main 에 들어온 것처럼 꾸밉니다. */
  function mergeForeign(files, { login = 'mallory', at = '2026-12-27T00:15:00Z' } = {}) {
    const number = store.nextNumber++;
    store.pulls.push({ number, title: '[검수] 도구', body: '', state: 'open', user: { login, type: 'User' }, head: { ref: 'patch-1', repo: { full_name: `${login}/trending-ko` } }, base: { ref: 'main' }, updated_at: at });
    store.prFiles.set(number, files);
    for (const f of files) store.lastCommits.set(f, `sha-foreign-${number}`);
    store.commitPulls.set(`sha-foreign-${number}`, number);
    return merge(number, { at });
  }

  /** 누군가 승인 요청을 합치지 않고 닫은 것처럼 꾸밉니다. */
  function closeBy(number, { by = OWNER, at = '2026-12-27T00:20:00Z' } = {}) {
    const pr = store.pulls.find((x) => x.number === number);
    pr.state = 'closed';
    pr.closed_at = at;
    pr.closed_by = { login: by };
    pr.updated_at = at;
    return pr;
  }

  return { store, fetchImpl, merge, mergeForeign, closeBy };
}

/** 본문의 확인 상자에 표시합니다. ids: ['what', 'who', …] */
export function tick(body, ids) {
  let out = body;
  for (const id of ids) out = out.replace(new RegExp(`- \\[ \\] (.*<!-- box:${id} -->)`), '- [x] $1');
  return out;
}
