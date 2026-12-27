// 묶음 조회와 후보 넓히기의 작은 부품 시험. 가짜 gh 만 씁니다. 인터넷에 나가지 않습니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeTmp } from './tmpdir.mjs';
import { writeJson } from '../lib/io.mjs';
import { RateLimitError, BudgetError } from '../lib/github.mjs';
import { buildBatchQuery, fetchStarCounts, runBatch, BATCH_SIZE } from './batch.mjs';
import { readTopicsConfig, searchPath, findCandidates } from './expand.mjs';

function tmpDir() {
  return makeTmp('trending-ko-batch-');
}

/** 조회문에서 별칭과 이름을 읽어 정해진 별 수를 돌려주는 가짜 gh */
function fakeGh({ hasToken = true, missing = [], failAt = Infinity, error = new RateLimitError('한도') } = {}) {
  const queries = [];
  return {
    queries,
    hasToken,
    async graphql(query) {
      queries.push(query);
      if (queries.length >= failAt) throw error;
      const data = {};
      for (const [, alias, owner, name] of query.matchAll(/(r\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\)/g)) {
        data[alias] = missing.includes(`${owner}/${name}`) ? null : { stargazerCount: owner.length * 100 + name.length, forkCount: 3 };
      }
      return { data, errors: [] };
    },
  };
}

test('묶음 조회문: 저장소마다 별칭(r0, r1 …)을 붙입니다', () => {
  const q = buildBatchQuery(['Thysrael/Horizon', 'google/or-tools']);
  assert.match(q, /r0: repository\(owner: "Thysrael", name: "Horizon"\) \{ stargazerCount forkCount \}/);
  assert.match(q, /r1: repository\(owner: "google", name: "or-tools"\) \{ stargazerCount forkCount \}/);
  assert.equal((q.match(/repository\(/g) ?? []).length, 2);
  // 형식이 이상한 이름은 조회문에 넣지 않습니다(조회문을 망가뜨리는 글자 차단).
  assert.throws(() => buildBatchQuery(['a/b") { id } evil: repository(owner: "x']), /저장소 이름 형식/);
});

test('50개씩 나눠 묻고, 없는 저장소는 따로 셉니다', async () => {
  const names = Array.from({ length: 120 }, (_, i) => `owner${i}/repo${i}`);
  const gh = fakeGh({ missing: ['owner7/repo7'] });
  const { counts, notFound, limited } = await fetchStarCounts({ fullNames: names, gh });
  assert.equal(BATCH_SIZE, 50);
  assert.equal(gh.queries.length, 3);
  assert.equal((gh.queries[0].match(/repository\(/g) ?? []).length, 50);
  assert.equal((gh.queries[2].match(/repository\(/g) ?? []).length, 20);
  assert.equal(counts.size, 119);
  assert.deepEqual(counts.get('owner0/repo0'), { starsTotal: 605, forks: 3 });
  assert.deepEqual(notFound, ['owner7/repo7']);
  assert.equal(limited, false);
});

test('한도를 만나면 받은 데까지만 돌려줍니다', async () => {
  const names = Array.from({ length: 120 }, (_, i) => `owner${i}/repo${i}`);
  for (const error of [new RateLimitError('한도'), new BudgetError('상한')]) {
    const gh = fakeGh({ failAt: 2, error });
    const { counts, limited } = await fetchStarCounts({ fullNames: names, gh });
    assert.equal(counts.size, 50);
    assert.equal(limited, true);
  }
  await assert.rejects(() => fetchStarCounts({ fullNames: names, gh: fakeGh({ failAt: 1, error: new Error('다른 오류') }) }), /다른 오류/);
});

test('runBatch: 오늘 목록에 없고 아직 있는 저장소만 묻습니다. 열쇠가 없으면 건너뜁니다', async () => {
  const reposDir = tmpDir();
  writeJson(path.join(reposDir, 'a--one.json'), { slug: 'a--one', fullName: 'A/One', status: { exists: true } });
  writeJson(path.join(reposDir, 'b--two.json'), { slug: 'b--two', fullName: 'b/two', status: { exists: true } });
  writeJson(path.join(reposDir, 'c--gone.json'), { slug: 'c--gone', fullName: 'c/gone', status: { exists: false } });
  writeJson(path.join(reposDir, 'd--today.json'), { slug: 'd--today', fullName: 'd/today', status: { exists: true } });
  writeJson(path.join(reposDir, 'e--bad.json'), { slug: 'e--bad', fullName: 'not a name' });

  const gh = fakeGh({ missing: ['b/two'] });
  const res = await runBatch({ gh, reposDir, todaySlugs: new Set(['d--today']) });
  assert.equal(gh.queries.length, 1);
  assert.equal((gh.queries[0].match(/repository\(/g) ?? []).length, 2);
  assert.deepEqual(res.updates, [{ slug: 'a--one', starsTotal: 103 }]);
  assert.equal(res.notFound, 1);
  assert.equal(res.skipped, false);
  assert.match(res.note, /묶음 조회로 1개의 별 수를 적었습니다\. 찾지 못한 저장소 1개\./);

  const noKey = fakeGh({ hasToken: false });
  const skipped = await runBatch({ gh: noKey, reposDir, todaySlugs: new Set(['d--today']) });
  assert.equal(skipped.skipped, true);
  assert.deepEqual(skipped.updates, []);
  assert.equal(noKey.queries.length, 0);
  assert.match(skipped.note, /열쇠\(GITHUB_TOKEN\)가 없어 오늘 목록에 없는 저장소 2개의 별 수 묶음 조회를 건너뛰었습니다/);

  // 물어볼 저장소가 없으면 요약에 적을 것도 없습니다.
  const empty = await runBatch({ gh: fakeGh(), reposDir: tmpDir(), todaySlugs: new Set() });
  assert.deepEqual([empty.skipped, empty.note, empty.updates.length], [true, '', 0]);
});

test('주제어 설정: 이상한 값은 버리고 하루 10개를 넘기지 않습니다', () => {
  const dir = tmpDir();
  writeJson(path.join(dir, 'topics.json'), { perDay: 500, perTopic: 0, minStars: -5, topics: ['mcp-server', 'UPPER', 'a b', 42, 'ai-tools'] });
  const filters = { pushedWithinDays: null, requireLicense: false, maxPerTopicPerDay: null, excludeWords: [], excludeRepos: [] };
  const rule = (label) => ({ label, jobs: [], minStars: 1000 });
  assert.deepEqual(readTopicsConfig(dir), { perDay: 10, perTopic: 20, minStars: 1000, topics: ['mcp-server', 'ai-tools'], filters, topicRules: { 'mcp-server': rule('mcp-server'), 'ai-tools': rule('ai-tools') }, seedRepos: {} });
  assert.deepEqual(readTopicsConfig(tmpDir()), { perDay: 10, perTopic: 20, minStars: 1000, topics: [], filters, topicRules: {}, seedRepos: {} });
  assert.equal(
    searchPath('mcp-server', { minStars: 1000, perTopic: 20 }),
    '/search/repositories?q=topic%3Amcp-server%20stars%3A%3E%3D1000%20archived%3Afalse&sort=stars&order=desc&per_page=20',
  );
});

test('후보 넓히기: 꺼져 있거나 열쇠가 없으면 아무것도 부르지 않습니다', async () => {
  const calls = [];
  const gh = (hasToken) => ({
    hasToken,
    async get(p) {
      calls.push(p);
      return { status: 200, data: { items: [] }, headers: {} };
    },
  });
  const topicsConfig = { perDay: 10, perTopic: 20, minStars: 1000, topics: ['mcp-server'] };
  const base = { topicsConfig, reposDir: tmpDir(), todaySlugs: new Set(), alreadyAdded: [], date: '2026-12-27' };

  const off = await findCandidates({ ...base, gh: gh(true), enabled: false });
  assert.deepEqual([off.skipped, off.note, off.candidates.length], [true, '', 0]);
  const noKey = await findCandidates({ ...base, gh: gh(false), enabled: true });
  assert.equal(noKey.skipped, true);
  assert.match(noKey.note, /열쇠/);
  assert.equal(calls.length, 0);

  const on = await findCandidates({ ...base, gh: gh(true), enabled: true });
  assert.equal(on.skipped, false);
  assert.equal(calls.length, 1);
});

test('후보 넓히기: 이미 추적 중이거나 복사본·보관된 저장소는 빼고, 한도를 만나면 멈춥니다', async () => {
  const reposDir = tmpDir();
  writeJson(path.join(reposDir, 'x--tracked.json'), { slug: 'x--tracked' });
  const items = [
    { full_name: 'x/tracked' },
    { full_name: 'x/forked', fork: true },
    { full_name: 'x/archived', archived: true },
    { full_name: 'x/private', private: true },
    { full_name: 'bad name' },
    { full_name: 'x/today' },
    { full_name: 'x/New-One', stargazers_count: 10 },
    { full_name: 'x/new-one' }, // 대소문자만 다른 같은 저장소
    { full_name: 'x/second' },
  ];
  let n = 0;
  const gh = {
    hasToken: true,
    async get() {
      n++;
      if (n === 2) throw new RateLimitError('한도');
      return { status: 200, data: { items }, headers: {} };
    },
  };
  const res = await findCandidates({
    gh,
    enabled: true,
    topicsConfig: { perDay: 10, perTopic: 20, minStars: 1000, topics: ['a', 'b', 'c'] },
    reposDir,
    todaySlugs: new Set(['x--today']),
    alreadyAdded: [],
    date: '2026-12-27',
  });
  assert.deepEqual(res.candidates.map((c) => c.slug), ['x--new-one', 'x--second']);
  assert.equal(res.candidates[0].fullName, 'x/New-One');
  assert.equal(res.limited, true);
  assert.equal(n, 2);
  assert.match(res.note, /후보 넓히기로 2개를 더했습니다\. 한도 때문에 일부 주제는 찾지 못했습니다\./);
});
