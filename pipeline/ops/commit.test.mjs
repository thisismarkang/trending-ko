// 올리기 시험: 진짜 git 은 부르지 않고, 부를 명령의 순서와 멈추는 조건만 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main, commitAndPush } from './commit.mjs';

const NOW = () => new Date('2026-12-27T01:00:00Z');
const ok = { code: 0, out: '', err: '' };

/** 가짜 git. answer(명령 이름, 인자, 몇 번째 부름) 이 돌려준 값을 씁니다(없으면 성공). */
function fakeGit(answer = () => null) {
  const calls = [];
  const count = {};
  const git = (args) => {
    const name = args.find((a) => ['ls-files', 'add', 'diff', 'commit', 'push', 'fetch', 'rebase'].includes(a));
    calls.push(args.join(' '));
    count[name] = (count[name] ?? 0) + 1;
    return answer(name, args, count[name]) ?? (name === 'diff' ? { ...ok, code: 1 } : ok);
  };
  return { git, calls, names: () => calls.map((c) => c.replace(/-c \S+ /g, '').split(' ')[0]) };
}
const opts = (g, over = {}) => ({ message: '매일 기록', paths: ['data'], git: g.git, hasPath: () => true, now: NOW, sleep: async () => {}, ...over });

test('바뀐 것이 없으면 커밋하지 않습니다', async () => {
  const g = fakeGit((name) => (name === 'diff' ? ok : null));
  const r = await commitAndPush(opts(g));
  assert.deepEqual([r.ok, r.committed], [true, false]);
  assert.deepEqual(g.names(), ['add', 'diff']);
});

test('바뀐 것이 있으면 봇 이름으로 커밋하고 main 에 올립니다. 덮어쓰기(--force)는 하지 않습니다', async () => {
  const g = fakeGit();
  const r = await commitAndPush(opts(g));
  assert.equal(r.committed, true);
  assert.deepEqual(g.names(), ['add', 'diff', 'commit', 'push']);
  assert.match(g.calls[2], /user\.name=github-actions\[bot\].* commit -m 매일 기록 \(2026-12-27\)$/);
  assert.equal(g.calls[3], 'push origin HEAD:refs/heads/main');
  assert.ok(!g.calls.some((c) => /force|\+HEAD/.test(c)));
});

test('다른 커밋이 먼저 들어가 거절되면 새로 받아 얹은 뒤 다시 올립니다', async () => {
  const g = fakeGit((name, _a, n) => (name === 'push' && n < 3 ? { code: 1, out: '', err: 'rejected (fetch first)' } : null));
  const r = await commitAndPush(opts(g));
  assert.equal(r.tries, 3);
  assert.deepEqual(g.names().slice(3), ['push', 'fetch', 'rebase', 'push', 'fetch', 'rebase', 'push']);
});

test('저절로 합칠 수 없으면 되돌려 놓고 실패로 끝냅니다', async () => {
  const g = fakeGit((name, args) => {
    if (name === 'push') return { code: 1, out: '', err: 'rejected' };
    return name === 'rebase' && !args.includes('--abort') ? { code: 1, out: 'CONFLICT', err: '' } : null;
  });
  await assert.rejects(commitAndPush(opts(g)), /저절로 합칠 수 없습니다/);
  assert.equal(g.calls.at(-1), 'rebase --abort');
  assert.equal(g.names().filter((n) => n === 'push').length, 1);
});

test('계속 거절되면 5번에서 그만둡니다', async () => {
  const g = fakeGit((name) => (name === 'push' ? { code: 1, out: '', err: 'rejected' } : null));
  await assert.rejects(commitAndPush(opts(g)), /5번 해 봤지만/);
  assert.equal(g.names().filter((n) => n === 'push').length, 5);
});

test('정해진 폴더만 올립니다. 비워진 폴더는 지운 것까지 담고, 있어 본 적 없는 폴더는 건너뜁니다', async () => {
  for (const paths of [['.github'], ['pipeline'], ['.'], ['data', '../x'], ['content'], []]) await assert.rejects(commitAndPush(opts(fakeGit(), { paths })), /올릴 수 있는 폴더가 아닙니다/);
  const g = fakeGit((name, args) => (name === 'ls-files' ? { ...ok, out: args.at(-1) === 'content/drafts' ? 'content/drafts/a--b.json\n' : '' } : null));
  await commitAndPush(opts(g, { paths: ['data', 'content/drafts', 'content/rejected'], hasPath: (p) => p === 'data' }));
  assert.ok(g.calls.includes('add -A -- data content/drafts'));
});

test('자동 실행 밖에서는 움직이지 않습니다', async () => {
  const g = fakeGit();
  const lines = [];
  const deps = { git: g.git, hasPath: () => true, now: NOW, log: (s) => lines.push(s) };
  assert.equal((await main(['--message=x', '--paths=data'], { ...deps, env: {} })).ok, false);
  assert.equal(g.calls.length, 0);
  assert.equal((await main(['--message=x', '--paths=data'], { ...deps, env: { GITHUB_ACTIONS: 'true' } })).ok, true);
  assert.equal((await main(['--message=x'], { ...deps, env: { GITHUB_ACTIONS: 'true' } })).ok, false);
});
