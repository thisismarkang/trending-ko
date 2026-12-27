// 주제로 넓히기(계약 2.9) 시험. 가짜 인터넷과 임시 폴더만 씁니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeTmp } from './tmpdir.mjs';
import { DIR } from '../lib/paths.mjs';
import { readJson, writeJson, listJsonNames } from '../lib/io.mjs';
import { isValidFullName, toSlug } from '../lib/slug.mjs';
import { RateLimitError } from '../lib/github.mjs';
import { readTopicsConfig, findCandidates, filterReason, recentlyPassed, buildExpandList } from './expand.mjs';
import { main } from './run.mjs';

const DATE = '2026-12-27';
const NOW = new Date('2026-12-27T01:00:00Z');
const FIXTURE_HTML = path.join(DIR.fixtures, 'trending-2026-12-27.html');
const API = readJson(path.join(DIR.fixtures, 'api-repo-linkedin-skills.json'));

/** GitHub 저장소 정보 한 건 */
const repoInfo = (fullName, extra = {}) => ({ ...API, id: [...fullName].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1000000007, 7), name: fullName.split('/')[1], full_name: fullName, owner: { ...API.owner, login: fullName.split('/')[0] }, pushed_at: '2026-12-20T00:00:00Z', ...extra });

/** 가짜 gh. repos: { 'a/b': 정보 | null(없음) }, search: { 주제: [정보] } */
function fakeGh({ repos = {}, search = {}, failAt = Infinity } = {}) {
  const calls = [];
  return {
    calls,
    hasToken: true,
    async get(p) {
      calls.push(p);
      if (calls.length >= failAt) throw new RateLimitError('한도');
      const m = /^\/repos\/(.+)$/.exec(p);
      if (m) return repos[m[1]] === undefined || repos[m[1]] === null ? { status: 404, data: null } : { status: 200, data: repos[m[1]] };
      const topic = /q=topic:([a-z0-9-]+) /.exec(decodeURIComponent(p))[1];
      return { status: 200, data: { items: search[topic] ?? [] } };
    },
  };
}

const configOf = (extra) => {
  const dir = makeTmp('trending-ko-topics-');
  writeJson(path.join(dir, 'topics.json'), { perDay: 3, perTopic: 20, minStars: 3000, ...extra });
  return readTopicsConfig(dir);
};
const find = (topicsConfig, gh, extra = {}) => findCandidates({ gh, enabled: true, topicsConfig, reposDir: makeTmp('trending-ko-repos-'), date: DATE, ...extra });

test('실제 설정(config/topics.json): 주제마다 표시 이름과 직무가 있고, 먼저 넣을 저장소의 이름이 올바릅니다', () => {
  const raw = readJson(path.join(DIR.config, 'topics.json'));
  const cfg = readTopicsConfig(DIR.config);
  assert.equal(cfg.topics.length, raw.topics.length, '형식이 이상해 버려진 주제가 없어야 합니다');
  assert.equal(cfg.perDay, raw.perDay);
  const site = readJson(path.join(DIR.config, 'site.json'));
  assert.equal(site.limits.draftsPerDay, 25, 'GitHub 하루 목록의 가장 많은 수');
  const jobs = new Set(readJson(path.join(DIR.config, 'jobs.json')).jobs.map((j) => j.id));
  for (const t of cfg.topics) {
    assert.ok(raw.topicRules[t]?.label, `${t} 의 표시 이름`);
    assert.match(cfg.topicRules[t].label, /[가-힣]/, `${t} 의 표시 이름은 한국어로`);
    for (const j of cfg.topicRules[t].jobs) assert.ok(jobs.has(j), `${t} 의 직무 ${j}`);
  }
  const rawSeeds = Object.values(raw.seedRepos).flat();
  assert.ok(rawSeeds.every(isValidFullName));
  assert.equal(Object.values(cfg.seedRepos).flat().length, rawSeeds.length, 'topics 에 없는 주제의 저장소는 쓰이지 않습니다');
  assert.equal(new Set(rawSeeds.map(toSlug)).size, rawSeeds.length, '두 주제에 겹쳐 적은 저장소가 없어야 합니다');
  const excluded = new Set(cfg.filters.excludeRepos.map(toSlug));
  assert.ok(rawSeeds.every((n) => !excluded.has(toSlug(n))));
});

test('먼저 넣을 저장소를 주제마다 돌아가며 쓰고, 다 쓰면 검색합니다', async () => {
  const cfg = configOf({
    topics: ['pdf', 'ocr', 'crm'],
    topicRules: { pdf: { label: 'PDF', jobs: ['general'], minStars: 5000 }, ocr: { label: '글자 뽑기', jobs: [], minStars: 1000 } },
    seedRepos: { pdf: ['a/pdf-one', 'a/pdf-two'], ocr: ['a/ocr-one'], none: ['x/unused'] },
    filters: { maxPerTopicPerDay: 1 },
  });
  // 별이 적고 오래 고치지 않았어도, 사람이 고른 것이면 기준을 따지지 않습니다.
  const repos = { 'a/pdf-one': repoInfo('a/pdf-one', { stargazers_count: 3, pushed_at: '2019-01-01T00:00:00Z', license: null }), 'a/pdf-two': repoInfo('a/pdf-two'), 'a/ocr-one': repoInfo('a/ocr-one') };
  const gh = fakeGh({ repos, search: { crm: [repoInfo('b/crm-top'), repoInfo('b/crm-next')] } });
  const r = await find(cfg, gh);
  // 날짜에 따라 시작 주제가 달라지므로 차례는 보지 않습니다. 한 주제에서 하루 하나씩만 나옵니다.
  assert.deepEqual(r.candidates.map((c) => c.slug).sort(), ['a--ocr-one', 'a--pdf-one', 'b--crm-top']);
  assert.deepEqual(Object.fromEntries(r.candidates.map((c) => [c.topic, c.label])), { pdf: 'PDF', ocr: '글자 뽑기', crm: 'crm' });
  assert.equal(gh.calls.filter((p) => p.startsWith('/repos/')).length, 2);
  assert.equal(gh.calls.filter((p) => p.startsWith('/search/')).length, 1, '꽉 찬 주제는 검색하지 않습니다');
  assert.match(r.note, /후보 넓히기로 3개를 더했습니다\./);

  // 주제별 별 기준이 검색에 들어갑니다. 적지 않은 주제는 공통 값을 씁니다.
  const again = fakeGh();
  await find({ ...cfg, seedRepos: {} }, again);
  const q = again.calls.map((p) => decodeURIComponent(p));
  assert.ok(q.some((p) => p.includes('topic:pdf stars:>=5000 ')) && q.some((p) => p.includes('topic:ocr stars:>=1000 ')) && q.some((p) => p.includes('topic:crm stars:>=3000 ')));

  // 하루 몫은 이미 더한 것과 합쳐 셉니다.
  const some = await find(cfg, fakeGh({ repos }), { alreadyAdded: [{ slug: 'z--one', topic: 'pdf' }, { slug: 'z--two', topic: 'crm' }] });
  assert.deepEqual(some.candidates.map((c) => c.slug), ['a--ocr-one']);
});

test('먼저 넣을 저장소라도 없어졌거나 보관됐거나 이름이 바뀌어 이미 있는 것은 넘깁니다', async () => {
  const cfg = configOf({ perDay: 10, topics: ['pdf'], seedRepos: { pdf: ['a/gone', 'a/old', 'a/fork', 'a/renamed', 'a/moved', 'a/blocked', 'a/excluded', 'a/seen', 'a/good'] }, filters: { excludeRepos: ['A/Excluded'] } });
  const reposDir = makeTmp('trending-ko-repos-');
  writeJson(path.join(reposDir, 'b--new-name.json'), { slug: 'b--new-name' });
  const repos = {
    'a/gone': null, 'a/old': repoInfo('a/old', { archived: true }), 'a/fork': repoInfo('a/fork', { fork: true }),
    'a/renamed': repoInfo('b/New-Name'), 'a/moved': repoInfo('c/moved'), 'a/blocked': repoInfo('a/blocked'), 'a/excluded': repoInfo('a/excluded'), 'a/seen': repoInfo('a/seen'), 'a/good': repoInfo('a/good'),
  };
  const gh = fakeGh({ repos });
  const r = await find(cfg, gh, { reposDir, blocked: new Map([['a--blocked', 'all']]), passed: new Set(['a--seen']) });
  assert.deepEqual(r.candidates.map((c) => [c.slug, c.fullName]), [['c--moved', 'c/moved'], ['a--good', 'a/good']]);
  assert.deepEqual(r.passed.map((p) => p.slug), ['a--gone', 'a--old', 'a--fork', 'a--renamed']);
  for (const n of ['a/blocked', 'a/excluded', 'a/seen']) assert.ok(!gh.calls.includes(`/repos/${n}`), `${n} 은 묻지도 않습니다`);
});

test('검색으로 찾은 것은 이용 조건·최근 고침·빼기로 한 낱말을 모두 봅니다', async () => {
  const cfg = configOf({ perDay: 10, topics: ['chatbot'], filters: { pushedWithinDays: 365, requireLicense: true, excludeWords: ['Trading', 'awesome'], excludeRepos: ['x/no-thanks'] } });
  const items = [
    repoInfo('x/no-license', { license: null }),
    repoInfo('x/odd-license', { license: { key: 'other', spdx_id: 'NOASSERTION' } }),
    repoInfo('x/stale', { pushed_at: '2025-11-01T00:00:00Z' }),
    repoInfo('x/bot', { description: 'Crypto TRADING bot' }),
    repoInfo('x/awesome-list'),
    repoInfo('x/tagged', { topics: ['chatbot', 'algorithmic-trading'] }),
    repoInfo('x/no-thanks'),
    repoInfo('x/fine', { description: null, topics: null }),
  ];
  const r = await find(cfg, fakeGh({ search: { chatbot: items } }));
  assert.deepEqual(r.candidates.map((c) => c.slug), ['x--fine']);
  assert.deepEqual(r.passed, [], '검색에서 거른 것은 적지 않습니다(기준을 바꾸면 바로 다시 봅니다)');
  assert.match(filterReason(items[3], cfg.filters, DATE), /trading/);
  assert.equal(filterReason(repoInfo('x/y', { description: '', topics: [], pushed_at: '2025-12-28T00:00:00Z' }), cfg.filters, DATE), '');
});

test('살펴보고 넘긴 자리는 다음 후보가 채우고, 한도에 닿으면 멈춥니다', async () => {
  const cfg = configOf({ perDay: 2, topics: ['pdf'], seedRepos: { pdf: ['a/dev', 'a/flaky', 'a/one', 'a/two', 'a/three'] } });
  const repos = Object.fromEntries(['dev', 'flaky', 'one', 'two', 'three'].map((n) => [`a/${n}`, repoInfo(`a/${n}`)]));
  const accept = async (c) => (c.slug === 'a--dev' ? { ok: false, reason: '개발자용으로 판정됨' } : c.slug === 'a--flaky' ? { ok: false } : { ok: true });
  const r = await find(cfg, fakeGh({ repos }), { accept });
  assert.deepEqual(r.candidates.map((c) => c.slug), ['a--one', 'a--two']);
  assert.deepEqual(r.passed, [{ slug: 'a--dev', topic: 'pdf', reason: '개발자용으로 판정됨' }], '일시적인 실패는 적지 않습니다');
  assert.match(r.note, /넘긴 것 1개/);
  assert.equal((await find(cfg, fakeGh({ repos }), { accept, maxTries: 3 })).candidates.length, 1);
  const stopped = await find(cfg, fakeGh({ repos }), { accept: async (c) => (c.slug === 'a--flaky' ? { ok: false, stop: true } : { ok: true }) });
  assert.deepEqual([stopped.candidates.length, stopped.limited, stopped.passed.length], [1, true, 0]);
});

test('넘긴 기록은 60일 동안만 보고, 깨진 기록이 있어도 멈추지 않습니다', () => {
  const dir = makeTmp('trending-ko-expand-');
  writeJson(path.join(dir, '2026-12-01.json'), { passed: [{ slug: 'a--recent' }, { slug: '../bad' }, null] });
  writeJson(path.join(dir, '2026-09-01.json'), { passed: [{ slug: 'a--long-ago' }] });
  writeJson(path.join(dir, 'latest.json'), { passed: [{ slug: 'a--latest' }] });
  fs.writeFileSync(path.join(dir, '2026-12-02.json'), '{ 깨짐');
  assert.deepEqual([...recentlyPassed(dir, DATE)], ['a--recent']);
  assert.equal(recentlyPassed(path.join(dir, 'none'), DATE).size, 0);
});

test('넓혀 더한 목록: 저장소 사실에서 다시 만들고, 사라지거나 빼 달라고 한 것은 빠집니다', () => {
  const of = (slug, addedAt, extra = {}) => ({ slug, expand: { topic: 'pdf', label: 'PDF', addedAt }, status: { exists: true }, ...extra });
  const list = buildExpandList([of('a--old', '2026-12-20'), of('b--new', '2026-12-26'), { slug: 'c--trending' }, of('d--gone', '2026-12-26', { status: { exists: false } }), of('e--blocked', '2026-12-26'), null], { date: DATE, blocked: new Map([['e--blocked', 'all']]) });
  assert.deepEqual(list, { date: DATE, items: [{ slug: 'b--new', topic: 'pdf', label: 'PDF', addedAt: '2026-12-26' }, { slug: 'a--old', topic: 'pdf', label: 'PDF', addedAt: '2026-12-20' }] });
});

// ---------- 수집 프로그램 전체 ----------

function setupRun({ repos = {}, search = {}, topics = {} } = {}) {
  const root = makeTmp('trending-ko-expand-run-');
  const d = (...p) => path.join(root, ...p);
  const dirs = { root, snapshots: d('data', 'snapshots'), repos: d('data', 'repos'), stars: d('data', 'stars'), runs: d('data', 'runs'), drafts: d('content', 'drafts'), tools: d('content', 'tools'), rejected: d('content', 'rejected'), cache: d('.cache'), readmeCache: d('.cache', 'readme'), githubCache: d('.cache', 'github'), config: d('config') };
  writeJson(path.join(dirs.config, 'topics.json'), { perDay: 3, topics: ['pdf'], topicRules: { pdf: { label: 'PDF 편집' } }, ...topics });
  const calls = [];
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url));
    calls.push(u.pathname);
    if (u.host === 'raw.githubusercontent.com') {
      const file = u.pathname.split('/').slice(4).join('/');
      if (file === 'README.md' && !u.pathname.includes('/no-readme/')) return new Response(`# ${u.pathname}\n\n설명서 본문\n`);
      return file === 'LICENSE' ? new Response('MIT License') : new Response('404', { status: 404 });
    }
    assert.equal(u.host, 'api.github.com', '정해진 두 곳 말고는 나가지 않습니다');
    if (u.pathname === '/graphql') {
      const data = {};
      for (const [, a] of String(init.body).matchAll(/(r\d+): repository/g)) data[a] = { stargazerCount: 77, forkCount: 1 };
      return json({ data });
    }
    if (u.pathname === '/search/repositories') return json({ items: search[/topic:(\S+)/.exec(u.searchParams.get('q'))[1]] ?? [] });
    const [, , owner, name, kind] = u.pathname.split('/');
    const full = `${owner}/${name}`;
    if (!kind) return repos[full] === null ? json({}, 404) : json(repos[full] ?? repoInfo(full));
    if (kind === 'git') return json({ tree: [{ path: 'README.md', type: 'blob' }], truncated: false });
    if (kind === 'releases') return name === 'with-installer' ? json({ tag_name: 'v1', assets: [{ name: 'Setup.exe' }] }) : json({}, 404);
    if (kind === 'stargazers') return json([]);
    throw new Error(`예상하지 못한 주소: ${url}`);
  };
  // 가짜 판정: 이름에 dev 가 들어가면 개발자용
  const evaluate = (input) => ({
    signals: { kind: 'app', installers: input.releases ?? [] },
    ease: { level: /dev/.test(input.fullName ?? input.repo?.full_name ?? input.api?.full_name ?? '') ? 'dev' : 'paste', ruleIds: ['T-1'], candidateReady: false },
    prerequisites: [], checks: [], license: { spdx: 'MIT', name: 'MIT', translateAllowed: true, reason: '', plain: '' },
  });
  const run = (args = ['--expand'], extra = {}) => {
    calls.length = 0;
    return main(['--no-history', ...args], { dirs, fetchImpl, token: 'fake', evaluate, config: { licenses: { translateAllowed: ['MIT'] } }, now: () => NOW, log: () => {}, logError: () => {}, retryDelayMs: 0, ...extra });
  };
  return { dirs, run, calls };
}

test('전체 흐름: 넓힌 저장소에는 어느 주제로 들어왔는지 남고, 개발자용은 넘기며, 목록 파일이 생깁니다', async () => {
  const seeds = ['a/devkit', 'a/no-readme', 'a/with-installer', 'a/second', 'a/third', 'a/fourth'];
  const { dirs, run, calls } = setupRun({ topics: { seedRepos: { pdf: seeds } } });
  const r = await run([`--from-file=${FIXTURE_HTML}`, '--expand']);
  assert.equal(r.ok, true, r.summary);
  assert.equal(r.counts.expanded, 3);
  assert.match(r.summary, /후보 넓히기로 3개를 더했습니다\. 개발자용이거나 쓸 수 없어 넘긴 것 2개\./);
  const facts = readJson(path.join(dirs.repos, 'a--with-installer.json'));
  assert.deepEqual(facts.expand, { topic: 'pdf', label: 'PDF 편집', addedAt: DATE });
  assert.equal(facts.trending.daysSeen, 0);
  assert.equal(facts.signals.installers.length, 1, '배포 파일까지 보고 판정합니다');
  assert.equal(fs.existsSync(path.join(dirs.repos, 'a--devkit.json')), false);
  assert.ok(fs.existsSync(path.join(path.dirname(dirs.repos), 'licenses', 'a--second.json')), '이용 조건 원문도 남습니다');

  const dir = path.join(dirs.root, 'data', 'expand');
  const day = readJson(path.join(dir, `${DATE}.json`));
  assert.deepEqual(day.added.map((a) => a.slug), ['a--with-installer', 'a--second', 'a--third']);
  assert.deepEqual(day.passed, [{ slug: 'a--devkit', topic: 'pdf', reason: '개발자용으로 판정됨' }, { slug: 'a--no-readme', topic: 'pdf', reason: '설명서가 없음' }]);
  const latest = readJson(path.join(dir, 'latest.json'));
  assert.deepEqual(latest.items.map((i) => i.slug), ['a--second', 'a--third', 'a--with-installer']);
  assert.deepEqual(latest.items[0], { slug: 'a--second', topic: 'pdf', label: 'PDF 편집', addedAt: DATE });
  // Trending 의 15개는 그대로이고, 넓힌 것은 스냅샷에 들어가지 않습니다.
  assert.equal(readJson(path.join(dirs.snapshots, `${DATE}.json`)).items.length, 15);
  assert.equal(listJsonNames(dirs.repos).length, 18);

  // 작업 폴더(.cache)가 사라져도 같은 날에는 더 늘지 않습니다. 넘긴 것도 다시 묻지 않습니다.
  fs.rmSync(dirs.cache, { recursive: true, force: true });
  const again = await run();
  assert.match(again.summary, /오늘은 후보를 이미 3개 더해서/);
  assert.equal(listJsonNames(dirs.repos).length, 18);
  assert.ok(!calls.includes('/repos/a/devkit'));

  // 오늘 기록이 깨졌거나 쓰다 만 날에도 하루 3개를 넘기지 않습니다. 저장소 사실에 적힌 "더한 날"을 함께 봅니다.
  fs.writeFileSync(path.join(dir, `${DATE}.json`), '{ 깨짐');
  const broken = await run();
  assert.equal(broken.ok, true, broken.summary);
  assert.match(broken.summary, /오늘은 후보를 이미 3개 더해서/);
  assert.equal(listJsonNames(dirs.repos).length, 18);
});

test('초안이나 번역이 밀린 저장소의 사실은 하루 10개까지 다시 받고, 주제 칸은 그대로 이어집니다', async () => {
  const { dirs, run, calls } = setupRun();
  const base = (fullName, extra) => ({ slug: toSlug(fullName), fullName, updatedAt: '2026-12-20T05:40:00+09:00', status: { exists: true }, starsTotal: 5, readme: { found: true, sha256: 'old', bytes: 1 }, ease: { level: 'paste', ruleIds: ['T-1'], candidateReady: false }, license: { spdx: 'MIT', translateAllowed: true }, ...extra });
  const put = (r) => writeJson(path.join(dirs.repos, `${r.slug}.json`), r);
  const seen = (day) => ({ trending: { firstSeen: day, lastSeen: day, daysSeen: 1, streak: 0 } });
  for (let i = 0; i < 8; i++) put(base(`t/late-${i}`, seen('2026-12-26')));
  put(base('t/too-old', seen('2026-12-01')));
  put(base('t/approved', seen('2026-12-26')));
  writeJson(path.join(dirs.tools, 't--approved.json'), {});
  for (let i = 0; i < 4; i++) put(base(`w/wide-${i}`, { trending: { firstSeen: null, lastSeen: null, daysSeen: 0, streak: 0 }, expand: { topic: 'pdf', label: 'PDF 편집', addedAt: '2026-12-2' + i } }));

  const r = await run([`--from-file=${FIXTURE_HTML}`]);
  assert.equal(r.ok, true, r.summary);
  assert.equal(r.counts.refreshed, 10);
  assert.match(r.summary, /밀린 저장소 10개의 사실을 다시 받았습니다/);
  const asked = calls.filter((p) => /^\/repos\/[tw]\/[^/]+$/.test(p));
  assert.equal(asked.filter((p) => p.startsWith('/repos/t/')).length, 8, 'Trending 에서 밀린 것이 먼저입니다');
  assert.equal(asked.filter((p) => p.startsWith('/repos/w/')).length, 2);
  const fresh = readJson(path.join(dirs.repos, 't--late-0.json'));
  assert.notEqual(fresh.readme.sha256, 'old');
  const wide = readJson(path.join(dirs.repos, 'w--wide-0.json'));
  assert.notEqual(wide.readme.sha256, 'old');
  assert.deepEqual(wide.expand, { topic: 'pdf', label: 'PDF 편집', addedAt: '2026-12-20' });
  for (const s of ['t--too-old', 't--approved']) assert.equal(readJson(path.join(dirs.repos, `${s}.json`)).readme.sha256, 'old');
  // --expand 를 켜지 않으면 넓힌 목록 파일을 만들지 않습니다.
  assert.equal(fs.existsSync(path.join(dirs.root, 'data', 'expand')), false);
});

test('빼 달라는 목록(config/blocked.json)을 읽지 못하면 넓히지 않고, 오늘 수집은 그대로 합니다', async () => {
  const { dirs, run } = setupRun({ topics: { seedRepos: { pdf: ['a/one'] } } });
  fs.writeFileSync(path.join(dirs.config, 'blocked.json'), '{ 깨짐');
  const r = await run([`--from-file=${FIXTURE_HTML}`, '--expand']);
  assert.equal(r.ok, true, r.summary);
  assert.match(r.summary, /후보 넓히기를 건너뛰었습니다/);
  assert.equal(listJsonNames(dirs.repos).length, 15);
});
