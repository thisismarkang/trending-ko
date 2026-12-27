// 알림 시험: 실패 알림 글, 다시 성공했을 때 닫기, 생존 신호(주소를 찍지 않음)를 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main, judge, ping, KINDS } from './report.mjs';
import { REPO, OWNER, fakeGithub } from './testkit.mjs';

const SECRET_URL = 'https://hc.example/ping/very-secret-id';
const job = (result, outputs = {}) => ({ result, outputs });

function setup({ results = { collect: job('success'), deploy: job('success') }, url = SECRET_URL, pingStatus = 200 } = {}) {
  const gh = fakeGithub();
  const lines = [];
  const pings = [];
  const fetchImpl = async (u, init) => {
    if (new URL(u).host === 'api.github.com') return gh.fetchImpl(u, init);
    pings.push({ url: u, init });
    if (pingStatus === 'throw') throw new Error(`연결 실패 ${u}`);
    return { status: pingStatus };
  };
  const env = { GITHUB_TOKEN: 'secret-token', GITHUB_REPOSITORY: REPO, GITHUB_REPOSITORY_OWNER: OWNER, GITHUB_SERVER_URL: 'https://github.com', GITHUB_RUN_ID: '777', HEALTHCHECK_URL: url, RESULTS: JSON.stringify(results) };
  const run = (argv = ['--kind=daily', '--ping'], over = {}) => main(argv, { env: { ...env, ...over }, fetchImpl, now: () => new Date('2026-12-27T01:00:00Z'), log: (s) => lines.push(s), sleep: async () => {} });
  return { gh, lines, pings, run, setResults: (r) => (env.RESULTS = JSON.stringify(r)) };
}

test('실패하면 알림 글을 하나 만들어 주인에게 맡기고, 또 실패하면 댓글을 답니다. 생존 신호는 보내지 않습니다', async () => {
  const t = setup({ results: { collect: job('failure'), deploy: job('skipped') } });
  assert.equal((await t.run()).action, 'created');
  const [issue] = t.gh.store.issues;
  assert.equal(issue.title, KINDS.daily.title);
  assert.deepEqual(issue.assignees, [{ login: OWNER }]);
  assert.match(issue.body, /수집과 순위 계산/);
  assert.match(issue.body, new RegExp(`https://github.com/${REPO}/actions/runs/777`));
  assert.equal((await t.run()).action, 'commented');
  assert.equal(t.gh.store.issues.length, 1);
  assert.match(t.gh.store.comments[0].body, new RegExp(`^@${OWNER} `));
  assert.equal(t.pings.length, 0);

  t.setResults({ collect: job('success'), deploy: job('success') });
  assert.equal((await t.run()).action, 'closed');
  assert.equal(issue.state, 'closed');
  assert.equal(t.pings.length, 1);
});

test('성공하면 생존 신호를 한 번 보내고, 주소와 열쇠는 어디에도 찍지 않습니다', async () => {
  for (const pingStatus of [200, 500, 'throw']) {
    const t = setup({ pingStatus });
    const r = await t.run();
    assert.equal(r.ok, true);
    assert.equal(t.pings[0].url, SECRET_URL);
    assert.equal(t.pings.length, pingStatus === 200 ? 1 : 3);
    const shown = [...t.lines, JSON.stringify(r), JSON.stringify(t.gh.store.comments)].join('\n');
    assert.doesNotMatch(shown, /very-secret-id|hc\.example|secret-token/);
    assert.equal(t.pings[0].init.headers, undefined, '생존 신호에 열쇠를 실어 보내지 않습니다');
  }
});

test('생존 신호: 주소가 없으면 건너뛰고, https 가 아니면 보내지 않고, --ping 이 없으면 보내지 않습니다', async () => {
  let called = 0;
  const fetchImpl = async () => {
    called++;
    return { status: 200 };
  };
  assert.equal(await ping('', { fetchImpl }), 'skipped');
  assert.equal(await ping('http://hc.example/x', { fetchImpl }), 'failed');
  assert.equal(await ping('주소 아님', { fetchImpl }), 'failed');
  assert.equal(called, 0);
  const t = setup();
  await t.run(['--kind=drafts']);
  assert.equal(t.pings.length, 0);
});

test('안쪽 단계(감시, 승인 요청)만 실패해도 알리고, 승인 요청 실패에는 볼 곳을 적습니다', async () => {
  assert.deepEqual(judge({ collect: job('success', { watch: 'failure' }), deploy: job('success') }), { state: 'failed', failed: ['watch'] });
  const t = setup({ results: { settle: job('success', { prs: 'failure' }), deploy: job('success') } });
  await t.run(['--kind=publish']);
  assert.match(t.gh.store.issues[0].body, /승인 요청 열기·닫기/);
  assert.match(t.gh.store.issues[0].body, /Allow GitHub Actions to create and approve pull requests/);
});

test('성공·실패 가리기: 배포만 취소된 것은 성공, 그 밖의 취소와 실행 없음은 알리지 않음', () => {
  assert.equal(judge({ collect: job('success'), deploy: job('cancelled') }).state, 'ok');
  assert.equal(judge({ collect: job('cancelled'), deploy: job('skipped') }).state, 'neutral');
  assert.equal(judge({ settle: job('skipped'), deploy: job('skipped') }).state, 'neutral');
  assert.equal(judge({ write: job('success', { ready: 'false' }), propose: job('skipped') }).state, 'ok');
  assert.equal(judge(null).state, 'neutral');
  assert.equal(judge({ collect: job('cancelled'), deploy: job('failure') }).state, 'failed');
});

test('다른 사람이 같은 제목으로 쓴 글에는 댓글을 달거나 닫지 않습니다', async () => {
  const t = setup({ results: { collect: job('failure') } });
  t.gh.store.issues.push({ number: 50, title: KINDS.daily.title, state: 'open', user: { login: 'mallory', type: 'User' } });
  assert.equal((await t.run()).action, 'created');
  t.setResults({ collect: job('success') });
  await t.run();
  assert.equal(t.gh.store.issues[0].state, 'open');
  assert.ok(!t.gh.store.comments.some((c) => c.number === 50));
});

test('값이 틀리면 실패로 끝냅니다', async () => {
  const t = setup();
  assert.equal((await t.run(['--kind=nothing'])).ok, false);
  assert.equal((await t.run([])).ok, false);
  assert.equal((await t.run(['--kind=daily'], { RESULTS: '깨진 글' })).ok, false);
  assert.equal((await t.run(['--kind=daily'], { GITHUB_TOKEN: '' })).ok, false);
});
