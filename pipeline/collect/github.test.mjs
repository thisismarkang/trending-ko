// pipeline/lib/github.mjs 시험. 가짜 fetch 만 씁니다. 인터넷에 나가지 않습니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeTmp } from './tmpdir.mjs';
import { createGithub, RateLimitError, BudgetError, OfflineError, GithubHttpError, GithubNetworkError, nextLink } from '../lib/github.mjs';

function tmpDir() {
  return makeTmp('trending-ko-gh-');
}

/** 정해 둔 답을 차례로 주는 가짜 fetch. 받은 요청을 calls 에 적어 둡니다. */
function fakeFetch(answers) {
  const calls = [];
  const queue = [...answers];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), headers: { ...(init.headers ?? {}) }, method: init.method, body: init.body });
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (next instanceof Error) throw next;
    const a = typeof next === 'function' ? next(String(url), init) : next;
    const body = a.status === 304 || a.body === undefined ? null : typeof a.body === 'string' ? a.body : JSON.stringify(a.body);
    return new Response(body, { status: a.status, headers: a.headers ?? {} });
  };
  return { fetchImpl, calls };
}

/** 시계를 손으로 돌릴 수 있게 합니다. */
function clock(start = '2026-12-27T01:00:00Z') {
  let t = Date.parse(start);
  return { now: () => new Date(t), addHours: (h) => (t += h * 3600000) };
}

const TOKEN = 'ghp_SECRET_TEST_VALUE_1234567890';

test('머리글: User-Agent, Accept, API 판, 열쇠가 있을 때만 Authorization', async () => {
  const withKey = fakeFetch([{ status: 200, body: { ok: 1 } }]);
  const a = createGithub({ token: TOKEN, cacheDir: tmpDir(), fetchImpl: withKey.fetchImpl, userAgent: 'ua-test' });
  await a.get('/repos/a/b');
  assert.equal(withKey.calls[0].url, 'https://api.github.com/repos/a/b');
  assert.equal(withKey.calls[0].headers['User-Agent'], 'ua-test');
  assert.equal(withKey.calls[0].headers.Accept, 'application/vnd.github+json');
  assert.equal(withKey.calls[0].headers['X-GitHub-Api-Version'], '2022-11-28');
  assert.equal(withKey.calls[0].headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(a.hasToken, true);

  const noKey = fakeFetch([{ status: 200, body: { ok: 1 } }]);
  const b = createGithub({ token: '', cacheDir: tmpDir(), fetchImpl: noKey.fetchImpl });
  await b.get('/repos/a/b');
  assert.equal('Authorization' in noKey.calls[0].headers, false);
  assert.equal(noKey.calls[0].headers['User-Agent'], 'trending-ko-collector');
  assert.equal(b.hasToken, false);
});

test('받아 두기: ttl 안이면 인터넷에 나가지 않습니다', async () => {
  const cacheDir = tmpDir();
  const c = clock();
  const f = fakeFetch([{ status: 200, body: { id: 7 }, headers: { etag: 'W/"abc"', 'x-ratelimit-remaining': '57', 'x-ratelimit-reset': '1798337011' } }]);
  const gh = createGithub({ token: '', cacheDir, fetchImpl: f.fetchImpl, now: c.now });

  const first = await gh.get('/repos/a/b');
  assert.deepEqual([first.status, first.data, first.fromCache], [200, { id: 7 }, false]);
  assert.equal(gh.calls, 1);
  assert.equal(gh.remaining, 57);
  assert.equal(gh.resetAt.getTime(), 1798337011000);

  c.addHours(19);
  const second = await gh.get('/repos/a/b');
  assert.deepEqual([second.status, second.data, second.fromCache], [200, { id: 7 }, true]);
  assert.equal(gh.calls, 1);
  assert.equal(f.calls.length, 1);

  // 새로 만든 객체(다음 실행)도 디스크에 받아 둔 것을 씁니다.
  const gh2 = createGithub({ token: '', cacheDir, fetchImpl: f.fetchImpl, now: c.now });
  const third = await gh2.get('https://api.github.com/repos/a/b');
  assert.equal(third.fromCache, true);
  assert.equal(gh2.calls, 0);
  assert.equal(f.calls.length, 1);

  // 받아 둔 파일 모양: 주소와 accept 를 sha256 한 이름, { savedAt, status, etag, link, data }
  const files = fs.readdirSync(cacheDir);
  assert.equal(files.length, 1);
  assert.match(files[0], /^[0-9a-f]{64}\.json$/);
  const entry = JSON.parse(fs.readFileSync(path.join(cacheDir, files[0]), 'utf8'));
  assert.deepEqual(Object.keys(entry).sort(), ['data', 'etag', 'link', 'savedAt', 'status']);
  assert.equal(entry.etag, 'W/"abc"');
});

test('accept 가 다르면 따로 받아 둡니다', async () => {
  const cacheDir = tmpDir();
  const f = fakeFetch([{ status: 200, body: { v: 1 } }]);
  const gh = createGithub({ token: '', cacheDir, fetchImpl: f.fetchImpl });
  await gh.get('/repos/a/b');
  await gh.get('/repos/a/b', { accept: 'application/vnd.github.star+json' });
  assert.equal(gh.calls, 2);
  assert.equal(f.calls[1].headers.Accept, 'application/vnd.github.star+json');
  assert.equal(fs.readdirSync(cacheDir).length, 2);
});

test('ttl 이 지났고 etag 가 있으면 If-None-Match 로 묻고, 304 면 savedAt 만 갱신합니다', async () => {
  const cacheDir = tmpDir();
  const c = clock();
  const f = fakeFetch([{ status: 200, body: { id: 7 }, headers: { etag: 'W/"abc"' } }, { status: 304 }]);
  const gh = createGithub({ token: '', cacheDir, fetchImpl: f.fetchImpl, now: c.now });
  await gh.get('/repos/a/b');
  const file = path.join(cacheDir, fs.readdirSync(cacheDir)[0]);
  const before = JSON.parse(fs.readFileSync(file, 'utf8'));

  c.addHours(21);
  const again = await gh.get('/repos/a/b');
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0].headers['If-None-Match'], undefined);
  assert.equal(f.calls[1].headers['If-None-Match'], 'W/"abc"');
  assert.deepEqual([again.status, again.data, again.fromCache], [200, { id: 7 }, true]);
  assert.equal(gh.calls, 2);

  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.notEqual(after.savedAt, before.savedAt);
  assert.deepEqual(after.data, before.data);
  assert.equal(after.etag, 'W/"abc"');

  // 갱신됐으니 바로 다시 부르면 인터넷에 나가지 않습니다.
  await gh.get('/repos/a/b');
  assert.equal(f.calls.length, 2);
});

test('404 도 받아 둡니다(data 는 null)', async () => {
  const f = fakeFetch([{ status: 404, body: { message: 'Not Found' } }]);
  const gh = createGithub({ token: '', cacheDir: tmpDir(), fetchImpl: f.fetchImpl });
  const a = await gh.get('/repos/gone/repo');
  const b = await gh.get('/repos/gone/repo');
  assert.deepEqual([a.status, a.data, a.fromCache], [404, null, false]);
  assert.deepEqual([b.status, b.data, b.fromCache], [404, null, true]);
  assert.equal(f.calls.length, 1);
});

test('202(계산 중) 같은 답은 받아 두지 않습니다', async () => {
  const f = fakeFetch([{ status: 202, body: {} }]);
  const gh = createGithub({ token: '', cacheDir: tmpDir(), fetchImpl: f.fetchImpl });
  const a = await gh.get('/repos/a/b/stargazers/history');
  await gh.get('/repos/a/b/stargazers/history');
  assert.equal(a.status, 202);
  assert.equal(f.calls.length, 2);
});

test('403 에 남은 호출 0이면 RateLimitError(resetAt 포함), 그 뒤로는 인터넷에 나가지 않습니다', async () => {
  const c = clock('2026-12-27T01:00:00Z');
  const reset = Math.floor(Date.parse('2026-12-27T02:00:00Z') / 1000);
  const f = fakeFetch([
    { status: 403, body: { message: 'API rate limit exceeded' }, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) } },
    { status: 200, body: { ok: true }, headers: { 'x-ratelimit-remaining': '59' } },
  ]);
  const gh = createGithub({ token: '', cacheDir: tmpDir(), fetchImpl: f.fetchImpl, now: c.now });

  await assert.rejects(
    () => gh.get('/repos/a/b'),
    (e) => e instanceof RateLimitError && e.resetAt instanceof Date && e.resetAt.getTime() === reset * 1000 && /한도/.test(e.message),
  );
  assert.equal(gh.remaining, 0);
  assert.equal(f.calls.length, 1);

  await assert.rejects(() => gh.get('/repos/c/d'), RateLimitError);
  assert.equal(f.calls.length, 1, '한도가 0인 동안은 인터넷에 나가지 않아야 합니다');
  assert.equal(gh.calls, 1);

  // 한도가 다시 찬 뒤에는 부릅니다.
  c.addHours(1.1);
  const ok = await gh.get('/repos/c/d');
  assert.equal(ok.status, 200);
  assert.equal(gh.remaining, 59);
});

test('성공한 답에서 남은 호출이 0이 되면 다음 호출은 나가지 않고 RateLimitError', async () => {
  const c = clock();
  const reset = Math.floor(c.now().getTime() / 1000) + 1800;
  const f = fakeFetch([{ status: 200, body: { ok: 1 }, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) } }]);
  const gh = createGithub({ token: '', cacheDir: tmpDir(), fetchImpl: f.fetchImpl, now: c.now });
  await gh.get('/repos/a/b');
  await assert.rejects(() => gh.get('/repos/c/d'), RateLimitError);
  assert.equal(f.calls.length, 1);
  // 받아 둔 것은 한도와 상관없이 쓸 수 있습니다.
  assert.equal((await gh.get('/repos/a/b')).fromCache, true);
});

test('429 와 retry-after 도 RateLimitError 이고, 그동안은 다시 부르지 않습니다', async () => {
  const c = clock();
  const f = fakeFetch([{ status: 429, body: {}, headers: { 'retry-after': '120' } }]);
  const gh = createGithub({ token: '', cacheDir: tmpDir(), fetchImpl: f.fetchImpl, now: c.now });
  await assert.rejects(
    () => gh.get('/repos/a/b'),
    (e) => e instanceof RateLimitError && e.resetAt.getTime() === c.now().getTime() + 120000,
  );
  await assert.rejects(() => gh.get('/repos/a/c'), RateLimitError);
  assert.equal(f.calls.length, 1);
});

test('staleOk: 한도 때문에 못 부를 때 기한 지난 받아 둔 것을 돌려줍니다', async () => {
  const c = clock();
  const reset = Math.floor(c.now().getTime() / 1000) + 30 * 3600;
  const f = fakeFetch([
    { status: 200, body: { old: true }, headers: { etag: '"e1"' } },
    { status: 403, body: {}, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) } },
  ]);
  const gh = createGithub({ token: '', cacheDir: tmpDir(), fetchImpl: f.fetchImpl, now: c.now });
  await gh.get('/repos/a/b');
  c.addHours(25);
  const stale = await gh.get('/repos/a/b', { staleOk: true });
  assert.deepEqual([stale.data, stale.fromCache, stale.stale], [{ old: true }, true, true]);
  await assert.rejects(() => gh.get('/repos/a/b'), RateLimitError); // staleOk 가 없으면 던집니다
  await assert.rejects(() => gh.get('/repos/x/y', { staleOk: true }), RateLimitError); // 받아 둔 것이 없으면 던집니다
});

test('5xx 는 2번까지 다시 시도합니다', async () => {
  const ok = fakeFetch([{ status: 502, body: 'bad' }, { status: 503, body: 'bad' }, { status: 200, body: { fine: true } }]);
  const gh = createGithub({ token: '', cacheDir: tmpDir(), fetchImpl: ok.fetchImpl, retryDelayMs: 0 });
  const res = await gh.get('/repos/a/b');
  assert.deepEqual(res.data, { fine: true });
  assert.equal(ok.calls.length, 3);
  assert.equal(gh.calls, 3);

  const bad = fakeFetch([{ status: 500, body: 'bad' }]);
  const gh2 = createGithub({ token: '', cacheDir: tmpDir(), fetchImpl: bad.fetchImpl, retryDelayMs: 0 });
  await assert.rejects(
    () => gh2.get('/repos/a/b'),
    (e) => e instanceof GithubHttpError && e.status === 500,
  );
  assert.equal(bad.calls.length, 3);
});

test('연결 실패도 2번까지 다시 해 보고 GithubNetworkError 를 던집니다', async () => {
  const f = fakeFetch([Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })]);
  const gh = createGithub({ token: TOKEN, cacheDir: tmpDir(), fetchImpl: f.fetchImpl, retryDelayMs: 0 });
  await assert.rejects(
    () => gh.get('/repos/a/b'),
    (e) => e instanceof GithubNetworkError && /ECONNRESET/.test(e.message) && !e.message.includes(TOKEN),
  );
  assert.equal(f.calls.length, 3);
});

test('--max-api 상한에 닿으면 BudgetError(RateLimitError 의 한 종류)', async () => {
  const f = fakeFetch([{ status: 200, body: { ok: 1 } }]);
  const gh = createGithub({ token: '', cacheDir: tmpDir(), fetchImpl: f.fetchImpl, maxCalls: 2 });
  await gh.get('/repos/a/1');
  await gh.get('/repos/a/2');
  await assert.rejects(
    () => gh.get('/repos/a/3'),
    (e) => e instanceof BudgetError && e instanceof RateLimitError,
  );
  assert.equal(f.calls.length, 2);
  assert.equal((await gh.get('/repos/a/1')).fromCache, true); // 받아 둔 것은 상한과 무관
});

test('401 과 그 밖의 오류는 GithubHttpError, 열쇠 값은 오류 글에 없습니다', async () => {
  const f = fakeFetch([{ status: 401, body: { message: 'Bad credentials' } }]);
  const gh = createGithub({ token: TOKEN, cacheDir: tmpDir(), fetchImpl: f.fetchImpl });
  await assert.rejects(
    () => gh.get('/repos/a/b'),
    (e) => e instanceof GithubHttpError && e.status === 401 && /열쇠/.test(e.message) && !e.message.includes(TOKEN),
  );
  const g = fakeFetch([{ status: 451, body: { message: 'Repository access blocked' } }]);
  const gh2 = createGithub({ token: TOKEN, cacheDir: tmpDir(), fetchImpl: g.fetchImpl });
  await assert.rejects(
    () => gh2.get('/repos/a/b'),
    (e) => e instanceof GithubHttpError && e.status === 451 && !(e instanceof RateLimitError) && !e.message.includes(TOKEN),
  );
});

test('열쇠 값은 받아 둔 파일에도 남지 않습니다', async () => {
  const cacheDir = tmpDir();
  const f = fakeFetch([{ status: 200, body: { ok: 1 }, headers: { etag: '"x"' } }]);
  const gh = createGithub({ token: TOKEN, cacheDir, fetchImpl: f.fetchImpl });
  await gh.get('/repos/a/b');
  await gh.getRaw('a/b', 'main', 'README.md');
  for (const name of fs.readdirSync(cacheDir)) {
    assert.equal(fs.readFileSync(path.join(cacheDir, name), 'utf8').includes(TOKEN), false);
  }
  assert.equal(JSON.stringify(gh).includes(TOKEN), false);
});

test('api.github.com 이 아닌 주소는 부르지 않습니다(열쇠가 새지 않게)', async () => {
  const f = fakeFetch([{ status: 200, body: {} }]);
  const gh = createGithub({ token: TOKEN, cacheDir: tmpDir(), fetchImpl: f.fetchImpl });
  await assert.rejects(() => gh.get('https://example.com/repos/a/b'), /api\.github\.com 이 아닌/);
  await assert.rejects(() => gh.get('repos/a/b'), /'\/'로 시작/);
  assert.equal(f.calls.length, 0);
});

test('getRaw: raw 주소로 받고, 열쇠를 보내지 않고, API 호출 수에 넣지 않습니다', async () => {
  const cacheDir = tmpDir();
  const f = fakeFetch([{ status: 200, body: '# 설명서\n내용', headers: { etag: '"r1"' } }]);
  const gh = createGithub({ token: TOKEN, cacheDir, fetchImpl: f.fetchImpl });
  const text = await gh.getRaw('Owner/Repo', 'main', '.claude-plugin/plugin.json');
  assert.equal(text, '# 설명서\n내용');
  assert.equal(f.calls[0].url, 'https://raw.githubusercontent.com/Owner/Repo/main/.claude-plugin/plugin.json');
  assert.equal('Authorization' in f.calls[0].headers, false);
  assert.equal(gh.calls, 0);
  assert.equal(gh.rawCalls, 1);
  // 받아 둔 것을 다시 씁니다.
  assert.equal(await gh.getRaw('Owner/Repo', 'main', '.claude-plugin/plugin.json'), '# 설명서\n내용');
  assert.equal(f.calls.length, 1);
});

test('getRaw: 404 는 null 이고 이것도 받아 둡니다. ttl 이 지나면 etag 로 다시 묻습니다', async () => {
  const c = clock();
  const f = fakeFetch([{ status: 404, body: '404: Not Found' }, { status: 200, body: 'hello', headers: { etag: '"r2"' } }, { status: 304 }]);
  const gh = createGithub({ token: '', cacheDir: tmpDir(), fetchImpl: f.fetchImpl, now: c.now });
  assert.equal(await gh.getRaw('a/b', 'main', 'SKILL.md'), null);
  assert.equal(await gh.getRaw('a/b', 'main', 'SKILL.md'), null);
  assert.equal(f.calls.length, 1);
  c.addHours(21);
  assert.equal(await gh.getRaw('a/b', 'main', 'SKILL.md'), 'hello');
  c.addHours(21);
  assert.equal(await gh.getRaw('a/b', 'main', 'SKILL.md'), 'hello');
  assert.equal(f.calls[2].headers['If-None-Match'], '"r2"');
  assert.equal(f.calls.length, 3);
  assert.equal(gh.calls, 0);
});

test('getRaw: 이상한 이름과 경로는 요청하지 않습니다', async () => {
  const f = fakeFetch([{ status: 200, body: 'x' }]);
  const gh = createGithub({ token: '', cacheDir: tmpDir(), fetchImpl: f.fetchImpl });
  await assert.rejects(() => gh.getRaw('not a repo', 'main', 'README.md'), /저장소 이름 형식/);
  await assert.rejects(() => gh.getRaw('a/b', 'main', '../secret'), /파일 경로 형식/);
  await assert.rejects(() => gh.getRaw('a/b', '', 'README.md'), /가지 이름 형식/);
  assert.equal(f.calls.length, 0);
});

test('getAllPages: Link 의 rel="next" 를 따라가 이어 붙입니다', async () => {
  const f = fakeFetch([
    { status: 200, body: [1, 2], headers: { link: '<https://api.github.com/repositories/1/stargazers/history?page=2>; rel="next", <https://api.github.com/repositories/1/stargazers/history?page=3>; rel="last"' } },
    { status: 200, body: [3], headers: { link: '<https://api.github.com/repositories/1/stargazers/history?page=3>; rel="next"' } },
    { status: 200, body: [4] },
  ]);
  const gh = createGithub({ token: '', cacheDir: tmpDir(), fetchImpl: f.fetchImpl });
  assert.deepEqual(await gh.getAllPages('/repos/a/b/stargazers/history', { maxPages: 2 }), [1, 2, 3]);
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1].url, 'https://api.github.com/repositories/1/stargazers/history?page=2');
  // 받아 둔 Link 로도 다음 쪽을 찾습니다.
  assert.deepEqual(await gh.getAllPages('/repos/a/b/stargazers/history', { maxPages: 3 }), [1, 2, 3, 4]);
  assert.equal(f.calls.length, 3);
  assert.equal(nextLink('<https://api.github.com/x?page=2>; rel="last"'), null);
  assert.equal(nextLink(undefined), null);
});

test('graphql: 열쇠가 없으면 부르지 않고, 있으면 POST 로 부릅니다', async () => {
  const f = fakeFetch([{ status: 200, body: { data: { r0: { stargazerCount: 5 } } } }]);
  const none = createGithub({ token: '', cacheDir: tmpDir(), fetchImpl: f.fetchImpl });
  await assert.rejects(() => none.graphql('query { viewer { login } }'), /열쇠/);
  assert.equal(f.calls.length, 0);

  const gh = createGithub({ token: TOKEN, cacheDir: tmpDir(), fetchImpl: f.fetchImpl });
  const res = await gh.graphql('query { r0: repository(owner: "a", name: "b") { stargazerCount } }');
  assert.deepEqual(res.data, { r0: { stargazerCount: 5 } });
  assert.equal(f.calls[0].url, 'https://api.github.com/graphql');
  assert.equal(f.calls[0].method, 'POST');
  assert.equal(f.calls[0].headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(gh.calls, 1);
});

// ---------- 오프라인 ----------

test('offline: 인터넷에 나가지 않고 받아 둔 것만 돌려줍니다(기한이 지났으면 stale=true), 없으면 OfflineError', async () => {
  const cacheDir = tmpDir();
  const c = clock();
  const f = fakeFetch([{ status: 200, body: { id: 7 }, headers: { etag: '"e"' } }, { status: 404, body: {} }]);
  const online = createGithub({ token: TOKEN, cacheDir, fetchImpl: f.fetchImpl, now: c.now });
  await online.get('/repos/a/b');
  await online.get('/repos/gone/repo');
  assert.equal(online.offline, false);
  assert.equal(f.calls.length, 2);

  const off = createGithub({ token: TOKEN, cacheDir, fetchImpl: f.fetchImpl, now: c.now, offline: true });
  assert.equal(off.offline, true);
  const fresh = await off.get('/repos/a/b');
  assert.deepEqual([fresh.status, fresh.data, fresh.fromCache, fresh.stale], [200, { id: 7 }, true, false]);
  assert.equal(typeof fresh.savedAt, 'string');

  // 기한(20시간)이 한참 지나도 받아 둔 것을 그대로 돌려줍니다. "바뀌었나요?"도 묻지 않습니다.
  c.addHours(24 * 30);
  const old = await off.get('/repos/a/b');
  assert.deepEqual([old.data, old.fromCache, old.stale], [{ id: 7 }, true, true]);
  const gone = await off.get('/repos/gone/repo', { staleOk: true });
  assert.deepEqual([gone.status, gone.data, gone.stale], [404, null, true]);

  // 받아 둔 것이 없으면 OfflineError (RateLimitError 의 한 종류라 "지금은 못 받음"으로 같이 잡힙니다)
  await assert.rejects(
    () => off.get('/repos/never/seen', { staleOk: true }),
    (e) => e instanceof OfflineError && e instanceof RateLimitError && e.resetAt === null && /--offline/.test(e.message) && /\/repos\/never\/seen/.test(e.message) && !e.message.includes(TOKEN),
  );
  await assert.rejects(() => off.getAllPages('/repos/never/seen/stargazers/history'), OfflineError);
  await assert.rejects(() => off.graphql('query { viewer { login } }'), OfflineError);

  assert.equal(f.calls.length, 2, '오프라인에서는 인터넷에 한 번도 나가지 않아야 합니다');
  assert.equal(off.calls, 0);
  assert.equal(off.rawCalls, 0);
});

test('offline: getRaw 도 받아 둔 것만 씁니다(없는 파일로 받아 둔 것은 null, 받아 둔 적이 없으면 OfflineError)', async () => {
  const cacheDir = tmpDir();
  const c = clock();
  const f = fakeFetch([{ status: 200, body: '# 설명서', headers: { etag: '"r"' } }, { status: 404, body: '404: Not Found' }]);
  const online = createGithub({ token: '', cacheDir, fetchImpl: f.fetchImpl, now: c.now });
  await online.getRaw('a/b', 'main', 'README.md');
  await online.getRaw('a/b', 'main', 'SKILL.md');

  c.addHours(100);
  const off = createGithub({ token: '', cacheDir, fetchImpl: f.fetchImpl, now: c.now, offline: true });
  assert.equal(await off.getRaw('a/b', 'main', 'README.md'), '# 설명서');
  assert.equal(await off.getRaw('a/b', 'main', 'SKILL.md'), null);
  await assert.rejects(() => off.getRaw('a/b', 'main', 'LICENSE'), OfflineError);
  assert.equal(f.calls.length, 2);
  assert.equal(off.rawCalls, 0);
});

// ---------- 줄여서 받아 두기 ----------

const firstTwo = (data) => ({ items: data.items.slice(0, 2), total: data.items.length });

test('reduce: 줄인 것만 받아 두고, 돌려주는 data 도 줄인 것입니다', async () => {
  const cacheDir = tmpDir();
  const c = clock();
  const f = fakeFetch([{ status: 200, body: { items: [1, 2, 3, 4, 5], junk: 'x'.repeat(5000) }, headers: { etag: '"big"' } }, { status: 304 }]);
  const gh = createGithub({ token: '', cacheDir, fetchImpl: f.fetchImpl, now: c.now });

  const first = await gh.get('/repos/a/b/git/trees/main?recursive=1', { reduce: firstTwo, reduceTag: 'two-v1' });
  assert.deepEqual([first.data, first.fromCache], [{ items: [1, 2], total: 5 }, false]);
  const file = path.join(cacheDir, fs.readdirSync(cacheDir)[0]);
  const entry = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(Object.keys(entry).sort(), ['data', 'etag', 'link', 'reduced', 'savedAt', 'status']);
  assert.equal(entry.reduced, 'two-v1');
  assert.deepEqual(entry.data, { items: [1, 2], total: 5 });
  assert.ok(fs.statSync(file).size < 300);

  // 받아 둔 것에서 읽을 때 한 번 더 줄이지 않습니다(이미 줄인 것).
  const again = await gh.get('/repos/a/b/git/trees/main?recursive=1', { reduce: firstTwo, reduceTag: 'two-v1' });
  assert.deepEqual([again.data, again.fromCache], [{ items: [1, 2], total: 5 }, true]);
  assert.equal(f.calls.length, 1);

  // 기한이 지나면 etag 로 묻고, 안 바뀌었으면(304) 줄여 둔 것을 그대로 씁니다.
  c.addHours(21);
  const kept = await gh.get('/repos/a/b/git/trees/main?recursive=1', { reduce: firstTwo, reduceTag: 'two-v1' });
  assert.equal(f.calls[1].headers['If-None-Match'], '"big"');
  assert.deepEqual(kept.data, { items: [1, 2], total: 5 });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).reduced, 'two-v1');
});

test('reduce: 예전에 통째로 받아 둔 파일은 읽을 때 줄여서 다시 쓰고, 받은 시각과 etag 는 그대로 둡니다', async () => {
  const cacheDir = tmpDir();
  const c = clock();
  const f = fakeFetch([{ status: 200, body: { items: [1, 2, 3, 4, 5] }, headers: { etag: '"full"' } }]);
  const gh = createGithub({ token: '', cacheDir, fetchImpl: f.fetchImpl, now: c.now });
  await gh.get('/repos/a/b'); // reduce 없이: 통째로 받아 둠(예전 모양)
  const file = path.join(cacheDir, fs.readdirSync(cacheDir)[0]);
  const before = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal('reduced' in before, false);

  c.addHours(1);
  const res = await gh.get('/repos/a/b', { reduce: firstTwo, reduceTag: 'two-v1' });
  assert.deepEqual([res.data, res.fromCache, res.savedAt], [{ items: [1, 2], total: 5 }, true, before.savedAt]);
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(after, { ...before, data: { items: [1, 2], total: 5 }, reduced: 'two-v1' });
  assert.equal(f.calls.length, 1);
  // 404 로 받아 둔 것(data 없음)은 줄일 것이 없어 그대로입니다.
  const g = fakeFetch([{ status: 404, body: {} }]);
  const gh2 = createGithub({ token: '', cacheDir: tmpDir(), fetchImpl: g.fetchImpl, now: c.now });
  const none = await gh2.get('/repos/x/y', { reduce: firstTwo });
  assert.deepEqual([none.status, none.data], [404, null]);
  assert.deepEqual((await gh2.get('/repos/x/y', { reduce: firstTwo })).fromCache, true);
});

test('reduce: 줄이는 방법(reduceTag)이 바뀌면 받아 둔 것을 믿지 않고 통째로 다시 받습니다', async () => {
  const cacheDir = tmpDir();
  const c = clock();
  const f = fakeFetch([{ status: 200, body: { items: [1, 2, 3, 4, 5] }, headers: { etag: '"same"' } }]);
  const gh = createGithub({ token: '', cacheDir, fetchImpl: f.fetchImpl, now: c.now });
  await gh.get('/repos/a/b', { reduce: firstTwo, reduceTag: 'two-v1' });

  const firstThree = (data) => ({ items: data.items.slice(0, 3), total: data.items.length });
  const res = await gh.get('/repos/a/b', { reduce: firstThree, reduceTag: 'three-v1' });
  assert.equal(f.calls.length, 2, '기한 안이어도 다시 받아야 합니다');
  assert.equal(f.calls[1].headers['If-None-Match'], undefined, '"안 바뀌었나요?"로 묻지 않고 통째로 받습니다');
  assert.deepEqual(res.data, { items: [1, 2, 3], total: 5 });
  const entry = JSON.parse(fs.readFileSync(path.join(cacheDir, fs.readdirSync(cacheDir)[0]), 'utf8'));
  assert.equal(entry.reduced, 'three-v1');

  // 한도 때문에 다시 받을 수 없으면 예전 방법으로 줄인 것이라도 돌려줍니다(staleOk).
  const cacheDir2 = tmpDir();
  const reset = Math.floor(c.now().getTime() / 1000) + 3600;
  const g = fakeFetch([{ status: 200, body: { items: [1, 2, 3, 4, 5] }, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) } }]);
  const gh2 = createGithub({ token: '', cacheDir: cacheDir2, fetchImpl: g.fetchImpl, now: c.now });
  await gh2.get('/repos/a/b', { reduce: firstTwo, reduceTag: 'two-v1' });
  const stale = await gh2.get('/repos/a/b', { reduce: firstThree, reduceTag: 'three-v1', staleOk: true });
  assert.deepEqual([stale.data, stale.stale], [{ items: [1, 2], total: 5 }, true]);
  await assert.rejects(() => gh2.get('/repos/a/b', { reduce: firstThree, reduceTag: 'three-v1' }), RateLimitError);
  // 오프라인에서도 예전 방법으로 줄인 것을 돌려주되 stale 로 표시합니다.
  const off = createGithub({ token: '', cacheDir: cacheDir2, fetchImpl: g.fetchImpl, now: c.now, offline: true });
  const offRes = await off.get('/repos/a/b', { reduce: firstThree, reduceTag: 'three-v1' });
  assert.deepEqual([offRes.data, offRes.stale], [{ items: [1, 2], total: 5 }, true]);
  assert.equal(g.calls.length, 1);
});

test('reduce: 줄이는 함수가 실패하면 줄이지 않고 원래 응답을 그대로 받아 둡니다', async () => {
  const cacheDir = tmpDir();
  const f = fakeFetch([{ status: 200, body: { other: true } }]);
  const gh = createGithub({ token: '', cacheDir, fetchImpl: f.fetchImpl });
  const res = await gh.get('/repos/a/b', { reduce: firstTwo }); // items 가 없어 함수가 오류를 냅니다
  assert.deepEqual(res.data, { other: true });
  const entry = JSON.parse(fs.readFileSync(path.join(cacheDir, fs.readdirSync(cacheDir)[0]), 'utf8'));
  assert.equal('reduced' in entry, false);
  assert.deepEqual(entry.data, { other: true });
  assert.deepEqual((await gh.get('/repos/a/b', { reduce: firstTwo })).data, { other: true });
  assert.equal(f.calls.length, 1);
});
