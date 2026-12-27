// 수집 실행(run.mjs) 전체 흐름 시험.
// 가짜 fetch 와 임시 폴더만 씁니다. 인터넷에 나가지 않고, 실제 data/ 와 .cache/ 를 건드리지 않습니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { makeTmp } from './tmpdir.mjs';
import { DIR } from '../lib/paths.mjs';
import { readJson, readText, writeJson, listJsonNames } from '../lib/io.mjs';
import { main, parseOptions } from './run.mjs';

const FIXTURE_HTML = path.join(DIR.fixtures, 'trending-2026-12-27.html');
const API = readJson(path.join(DIR.fixtures, 'api-repo-linkedin-skills.json'));
const WEEKS = readJson(path.join(DIR.fixtures, 'api-star-history-linkedin-skills.json'));
const OLDER_WEEKS = [{ week: WEEKS[WEEKS.length - 1].week - 7 * 86400, total: 9, days: [1, 2, 0, 3, 1, 1, 1] }];
const NOW = new Date('2026-12-27T01:00:00Z'); // 한국 시간 2026-12-27 10:00
const DATE = '2026-12-27';
const RESET = Math.floor(Date.parse('2026-12-27T02:00:00Z') / 1000);
const TOKEN = 'ghp_SECRET_RUN_TEST_0987654321';
const LINKEDIN = 'sergebulaev--linkedin-skills';

function tmpDirs() {
  const root = makeTmp('trending-ko-run-');
  return {
    root,
    snapshots: path.join(root, 'data', 'snapshots'),
    repos: path.join(root, 'data', 'repos'),
    stars: path.join(root, 'data', 'stars'),
    runs: path.join(root, 'data', 'runs'),
    cache: path.join(root, '.cache'),
    readmeCache: path.join(root, '.cache', 'readme'),
    githubCache: path.join(root, '.cache', 'github'),
    config: path.join(root, 'config'),
  };
}

function hashId(text) {
  let h = 7;
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) % 1000000007;
  return h;
}

/** 가짜 전체 파일 목록. 폴더(tree)와 판정에 쓰지 않는 파일도 섞어 둡니다. */
function fakeTree(repo) {
  const blob = (p) => ({ path: p, mode: '100644', type: 'blob', sha: 'x', url: 'https://api.github.com/x' });
  const list = [blob('README.md'), { path: 'docs', mode: '040000', type: 'tree', sha: 'x' }, blob('docs/guide.md'), blob('src/index.js')];
  if (repo === 'linkedin-skills') list.push(blob('skills/post/SKILL.md'), blob('scripts/run.py'), blob('tools/setup.sh'));
  return list;
}

/**
 * 가짜 인터넷. GitHub API, raw 파일, Trending 화면을 흉내 냅니다.
 *  - remaining: 숫자를 주면 API 호출마다 1씩 줄고, 0이 되면 403(한도 초과)을 줍니다.
 *  - gone: 404 로 답할 저장소 이름들
 *  - search: 검색 API 가 돌려줄 저장소 정보 배열
 *  - noTree: 전체 파일 목록을 404 로 답할 저장소 이름들
 *  - truncated: 전체 파일 목록을 "잘렸음"으로 답할 저장소 이름들
 *  - notice: { '이름(소문자)': NOTICE 글 }
 */
function fakeNet({ remaining = null, gone = [], search = [], noTree = [], truncated = [], notice = {} } = {}) {
  const log = [];
  let left = remaining;
  const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url));
    log.push({ url: String(url), host: u.host, path: u.pathname + u.search, headers: { ...(init.headers ?? {}) }, method: init.method ?? 'GET', body: init.body });

    if (u.host === 'github.com') {
      if (u.pathname === '/trending' && !u.search) return new Response(readText(FIXTURE_HTML), { status: 200 });
      throw new Error(`시험에서 예상하지 못한 주소: ${url}`);
    }

    if (u.host === 'raw.githubusercontent.com') {
      const [, owner, repo, , ...rest] = u.pathname.split('/');
      const file = rest.join('/');
      if (file === 'README.md') return new Response(`# ${owner}/${repo}\n\n설명서 본문\n`, { status: 200, headers: { etag: '"readme"' } });
      if (file === 'NOTICE' && notice[`${owner}/${repo}`.toLowerCase()]) return new Response(notice[`${owner}/${repo}`.toLowerCase()], { status: 200 });
      if (file === 'LICENSE') return new Response('MIT License', { status: 200 });
      if (file === 'SKILL.md' && repo === 'linkedin-skills') return new Response('---\nname: linkedin\n---\n', { status: 200 });
      return new Response('404: Not Found', { status: 404 });
    }

    if (u.host === 'api.github.com') {
      const headers = {};
      if (left !== null) {
        if (left <= 0) return json({ message: 'API rate limit exceeded' }, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(RESET) });
        left--;
        headers['x-ratelimit-remaining'] = String(left);
        headers['x-ratelimit-reset'] = String(RESET);
      }
      if (u.pathname === '/graphql') {
        const aliases = [...String(init.body).matchAll(/(r\d+): repository\(owner: \\"([^"\\]+)\\", name: \\"([^"\\]+)\\"\)/g)];
        const data = {};
        for (const [, alias, owner, name] of aliases) data[alias] = gone.includes(`${owner}/${name}`) ? null : { stargazerCount: 4321, forkCount: 12 };
        return json({ data }, 200, headers);
      }
      if (u.pathname === '/search/repositories') return json({ total_count: search.length, items: search }, 200, headers);
      let m = u.pathname.match(/^\/repos\/([^/]+)\/([^/]+)$/);
      if (m) {
        const fullName = `${m[1]}/${m[2]}`;
        if (gone.includes(fullName)) return json({ message: 'Not Found' }, 404, headers);
        return json({ ...API, id: hashId(fullName), name: m[2], full_name: fullName, owner: { ...API.owner, login: m[1] } }, 200, { ...headers, etag: '"repo"' });
      }
      m = u.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/stargazers\/history$/);
      if (m) {
        if (u.searchParams.get('page') === '2') return json(OLDER_WEEKS, 200, headers);
        return json(WEEKS, 200, { ...headers, link: `<https://api.github.com/repositories/1/stargazers/history?page=2>; rel="next"` });
      }
      if (/^\/repos\/[^/]+\/[^/]+\/releases\/latest$/.test(u.pathname)) {
        if (u.pathname.includes('/linkedin-skills/')) return json({ tag_name: 'v1', assets: [{ name: 'skills.zip' }] }, 200, headers);
        return json({ message: 'Not Found' }, 404, headers);
      }
      m = u.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/git\/trees\/[^/]+$/);
      if (m && u.search === '?recursive=1') {
        const fullName = `${m[1]}/${m[2]}`;
        if (noTree.includes(fullName)) return json({ message: 'Not Found' }, 404, headers);
        return json({ sha: 'abc', url: 'https://api.github.com/x', tree: [...fakeTree(m[2]), ...(notice[fullName.toLowerCase()] ? [{ path: 'NOTICE', type: 'blob' }] : [])], truncated: truncated.includes(fullName) }, 200, { ...headers, etag: '"tree"' });
      }
    }
    throw new Error(`시험에서 예상하지 못한 주소: ${url}`);
  };
  const api = () => log.filter((l) => l.host === 'api.github.com');
  return { fetchImpl, log, api };
}

const isRepoPath = (p) => /^\/repos\/[^/]+\/[^/]+$/.test(p);
const isTreePath = (p) => /^\/repos\/[^/]+\/[^/]+\/git\/trees\/main\?recursive=1$/.test(p);

/** 가짜 판정 함수. nested 에는 판정에 넘어온 하위 폴더 경로를 그대로 담아, 전체 파일 목록이 넘어왔는지 볼 수 있게 합니다. */
function fakeEvaluate(input) {
  return {
    signals: { kind: input.tree.includes('SKILL.md') ? 'claude-skill' : 'unknown', hasSkillMd: input.tree.includes('SKILL.md'), hasPluginManifest: false, webDemoUrl: '', installers: [], executableFiles: [], commandBlocks: 0, pipeToShell: false, requiresApiKey: false, mentionsPaidPlan: false, needsCoding: false, releaseCount: input.releases.length, nested: input.tree.filter((p) => p.includes('/')) },
    ease: { level: 'paste', ruleIds: ['T-1'], candidateReady: false },
    prerequisites: [],
    checks: [],
    license: { spdx: 'MIT', name: 'MIT License', translateAllowed: true, reason: '', plain: '' },
  };
}

function deps(dirs, net, extra = {}) {
  const lines = [];
  return {
    lines,
    opts: { dirs, fetchImpl: net.fetchImpl, token: '', evaluate: fakeEvaluate, config: {}, now: () => NOW, log: (l) => lines.push(l), logError: (l) => lines.push(l), retryDelayMs: 0, ...extra },
  };
}

test('옵션 읽기', () => {
  assert.deepEqual(parseOptions([]), { date: null, fromFile: null, force: false, maxApi: 200, noHistory: false, expand: false, offline: false });
  assert.deepEqual(parseOptions(['--date=2026-12-27', '--from-file=a.html', '--force', '--max-api=30', '--no-history', '--expand', '--offline']), {
    date: '2026-12-27',
    fromFile: 'a.html',
    force: true,
    maxApi: 30,
    noHistory: true,
    expand: true,
    offline: true,
  });
  assert.equal(parseOptions(['--offline']).offline, true);
  assert.throws(() => parseOptions(['--date=2026-13-40']), /YYYY-MM-DD/);
  assert.throws(() => parseOptions(['--max-api=많이']), /정수/);
  assert.throws(() => parseOptions(['--forse']), /모르는 옵션/);
  // --force 는 "Trending을 다시 받으라"는 뜻이라, 저장된 화면 없이 --offline 과 함께 쓸 수 없습니다.
  assert.throws(() => parseOptions(['--offline', '--force']), /--offline 에서는 Trending 화면을 새로 받지 않으므로/);
});

test('저장된 화면으로 전체 수집: 스냅샷·사실·별 기록을 쓰고, API 를 정해진 순서로 부릅니다', async () => {
  const dirs = tmpDirs();
  const net = fakeNet();
  const d = deps(dirs, net);
  const result = await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`], d.opts);

  assert.equal(result.ok, true, result.summary);
  assert.match(result.summary, /^15개 수집\(저장된 화면에서 읽음\)/);
  assert.equal(result.limited, false);
  assert.doesNotMatch(result.summary, /한도 때문에/);

  // Trending 화면은 요청하지 않았습니다(저장된 화면을 씀).
  assert.equal(net.log.filter((l) => l.host === 'github.com').length, 0);

  // 스냅샷(계약 2.1)
  const snap = readJson(path.join(dirs.snapshots, `${DATE}.json`));
  assert.equal(snap.date, DATE);
  assert.equal(snap.source, 'https://github.com/trending');
  assert.match(snap.collectedAt, /^2026-12-27T\d\d:\d\d:\d\d\+09:00$/);
  assert.equal(snap.items.length, 15);
  assert.equal(snap.items[0].fullName, 'Thysrael/Horizon');

  // 저장소 사실과 별 기록이 15개씩
  assert.equal(listJsonNames(dirs.repos).length, 15);
  assert.equal(listJsonNames(dirs.stars).length, 15);
  assert.deepEqual(listJsonNames(dirs.repos), snap.items.map((it) => it.slug).sort());

  // API 예산 순서: 저장소 정보 15 → 별 이력 1쪽 15 → 전체 파일 목록 15 → 배포 파일 15 → 별 이력 2쪽 15
  const api = net.api().map((l) => l.path);
  assert.equal(api.length, 75);
  assert.equal(result.apiCalls, 75);
  assert.ok(api.slice(0, 15).every(isRepoPath));
  assert.ok(api.slice(15, 30).every((p) => p.endsWith('/stargazers/history')));
  assert.ok(api.slice(30, 45).every(isTreePath));
  assert.ok(api.slice(45, 60).every((p) => p.endsWith('/releases/latest')));
  assert.ok(api.slice(60, 75).every((p) => p.endsWith('/stargazers/history?page=2')));
  assert.equal(api[0], '/repos/Thysrael/Horizon');
  assert.equal(api[30], '/repos/Thysrael/Horizon/git/trees/main?recursive=1');
  assert.match(result.summary, /저장소 정보 15개, 개발자 관심\(별\) 이력 15개\(이미 있음 0개\), 전체 파일 목록 15개, 배포 파일 15개를 채웠습니다/);
  assert.equal(result.counts.treeOk, 15);
  assert.equal(result.counts.treeTruncated, 0);
  assert.doesNotMatch(result.summary, /잘라서/);
  // 열쇠가 없으니 Authorization 을 보내지 않습니다.
  assert.ok(net.log.every((l) => !('Authorization' in l.headers)));

  // 사실 한 건
  const facts = readJson(path.join(dirs.repos, `${LINKEDIN}.json`));
  assert.equal(facts.fullName, 'sergebulaev/linkedin-skills');
  assert.equal(facts.starsTotal, 7284);
  assert.equal(facts.readme.found, true);
  assert.equal(facts.readme.path, 'README.md');
  assert.equal(facts.signals.kind, 'claude-skill');
  assert.equal(facts.signals.releaseCount, 1); // 배포 파일 이름이 판정에 넘어갔는지
  // 전체 파일 목록에서 고른 하위 폴더 경로가 판정에 넘어갔습니다(폴더와 판정에 쓰지 않는 파일은 빠짐).
  assert.deepEqual(facts.signals.nested, ['skills/post/SKILL.md', 'tools/setup.sh', 'scripts/run.py']);
  assert.deepEqual(readJson(path.join(dirs.repos, 'thysrael--horizon.json')).signals.nested, []);
  // 받아 둔 전체 파일 목록에는 고른 경로만 남습니다(통째로 쌓이지 않음).
  const cached = fs.readdirSync(dirs.githubCache).map((f) => fs.readFileSync(path.join(dirs.githubCache, f), 'utf8'));
  assert.equal(cached.filter((t) => t.includes('"reduced":"tree-v1"')).length, 15);
  assert.ok(cached.some((t) => t.includes('skills/post/SKILL.md')));
  assert.ok(cached.every((t) => !t.includes('docs/guide.md') && !t.includes('src/index.js')));
  assert.equal(facts.ease.level, 'paste');
  assert.deepEqual(facts.trending, { firstSeen: DATE, lastSeen: DATE, daysSeen: 1, streak: 1 });
  assert.deepEqual(facts.status, { exists: true, lastCheckedAt: '2026-12-27T10:00:00+09:00', installGuideHidden: false, hideReason: '' });
  assert.equal(facts.updatedAt, '2026-12-27T10:00:00+09:00');

  // 설명서 원문은 .cache/readme 에만
  assert.equal(readText(path.join(dirs.readmeCache, `${LINKEDIN}.md`)), '# sergebulaev/linkedin-skills\n\n설명서 본문\n');
  assert.equal(facts.readme.sha256, crypto.createHash('sha256').update(readText(path.join(dirs.readmeCache, `${LINKEDIN}.md`)), 'utf8').digest('hex'));
  assert.equal(fs.readdirSync(dirs.readmeCache).length, 15);

  // 별 기록(계약 2.3)
  const stars = readJson(path.join(dirs.stars, `${LINKEDIN}.json`));
  assert.equal(stars.slug, LINKEDIN);
  assert.deepEqual(stars.daily, { [DATE]: 7284 });
  assert.equal(stars.history.source, 'api');
  assert.equal(stars.history.complete, true);
  assert.equal(stars.history.pages, 2);
  assert.equal(stars.history.gains['2026-12-26'], 425);
  assert.equal(stars.history.gains['2026-12-20'], 11);
  assert.equal(Object.keys(stars.history.gains).length, 217);

  // 임시 파일이 남지 않았습니다.
  for (const dir of [dirs.snapshots, dirs.repos, dirs.stars]) assert.ok(fs.readdirSync(dir).every((f) => f.endsWith('.json')));
  assert.equal(d.lines.length, 1);
  assert.match(d.lines[0], /^수집을 마쳤습니다\. 15개 수집/);
});

test('같은 날 다시 돌리면 Trending 을 다시 받지 않고, 받아 둔 것만 써서 API 를 부르지 않습니다', async () => {
  const dirs = tmpDirs();
  const first = fakeNet();
  await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`], deps(dirs, first).opts);
  const before = readJson(path.join(dirs.repos, `${LINKEDIN}.json`));

  const second = fakeNet();
  const result = await main([], deps(dirs, second).opts);
  assert.equal(result.ok, true, result.summary);
  assert.match(result.summary, /스냅샷이 이미 있어 Trending을 다시 받지 않음/);
  assert.equal(second.log.length, 0, '인터넷에 한 번도 나가지 않아야 합니다');
  assert.equal(result.apiCalls, 0);
  assert.match(result.summary, /개발자 관심\(별\) 이력 0개\(이미 있음 15개\)/);

  const after = readJson(path.join(dirs.repos, `${LINKEDIN}.json`));
  assert.deepEqual(after, before); // 같은 날 다시 돌려도 daysSeen 이 늘지 않습니다
});

test('스냅샷이 없고 오늘 날짜면 Trending 을 정확히 한 번만 받습니다', async () => {
  const dirs = tmpDirs();
  const net = fakeNet();
  const result = await main(['--no-history'], deps(dirs, net).opts);
  assert.equal(result.ok, true, result.summary);
  assert.match(result.summary, /Trending 새로 받음/);
  const trending = net.log.filter((l) => l.host === 'github.com');
  assert.equal(trending.length, 1);
  assert.equal(trending[0].url, 'https://github.com/trending');
  assert.equal(result.date, DATE);
  // --no-history: 저장소 정보 15 + 전체 파일 목록 15 + 배포 파일 15 뿐
  assert.equal(result.apiCalls, 45);
  assert.ok(net.api().every((l) => !l.path.includes('stargazers/history')));
  assert.deepEqual(readJson(path.join(dirs.stars, `${LINKEDIN}.json`)).history, { source: 'none', fetchedAt: null, complete: false, gains: {} });
  assert.equal(readJson(path.join(dirs.snapshots, `${DATE}.json`)).collectedAt, '2026-12-27T10:00:00+09:00');

  // --force 면 스냅샷이 있어도 다시 받습니다(이때만).
  const again = fakeNet();
  await main(['--no-history', '--force'], deps(dirs, again).opts);
  assert.equal(again.log.filter((l) => l.host === 'github.com').length, 1);
});

test('--max-api 에 닿으면 멈추고 한 데까지 저장한 뒤 성공(0)으로 끝냅니다. 다음 실행은 빠진 것만 채웁니다', async () => {
  const dirs = tmpDirs();
  const net1 = fakeNet();
  const r1 = await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`, '--max-api=20'], deps(dirs, net1).opts);
  assert.equal(r1.ok, true, r1.summary);
  assert.equal(r1.apiCalls, 20);
  assert.equal(net1.api().length, 20);
  assert.equal(r1.limited, true);
  assert.match(r1.summary, /한도 때문에 15개를 못 채웠습니다\(저장소 정보 0, 별 이력 10, 전체 파일 목록 15, 배포 파일 15, 별 이력 2쪽 5\)/);
  assert.match(r1.summary, /호출 상한\(--max-api\)에 닿았습니다/);
  assert.match(r1.summary, /다음 실행에서 빠진 것만 이어서 채웁니다/);
  // 한 데까지는 저장했습니다.
  assert.equal(listJsonNames(dirs.repos).length, 15);
  assert.equal(listJsonNames(dirs.stars).length, 15);
  const withHistory = () => listJsonNames(dirs.stars).filter((s) => readJson(path.join(dirs.stars, `${s}.json`)).history.source === 'api').length;
  assert.equal(withHistory(), 5);
  // 전체 파일 목록을 못 받은 저장소도 찔러 본 파일만으로 판정은 됩니다.
  assert.deepEqual(readJson(path.join(dirs.repos, `${LINKEDIN}.json`)).signals.nested, []);
  assert.equal(readJson(path.join(dirs.repos, `${LINKEDIN}.json`)).signals.kind, 'claude-skill');

  // 두 번째 실행: 저장소 정보 15개는 받아 둔 것을 쓰고(0회), 빠진 별 이력 10개 + 전체 파일 목록 10개
  const net2 = fakeNet();
  const r2 = await main([`--date=${DATE}`, '--max-api=20'], deps(dirs, net2).opts);
  assert.equal(r2.ok, true, r2.summary);
  assert.equal(r2.apiCalls, 20);
  const paths = net2.api().map((l) => l.path);
  assert.equal(paths.filter(isRepoPath).length, 0);
  assert.equal(paths.filter((p) => p.endsWith('/stargazers/history')).length, 10);
  assert.equal(paths.filter(isTreePath).length, 10);
  assert.equal(paths.filter((p) => p.endsWith('/releases/latest')).length, 0);
  assert.equal(withHistory(), 15);
  assert.match(r2.summary, /한도 때문에 15개를 못 채웠습니다\(저장소 정보 0, 별 이력 0, 전체 파일 목록 5, 배포 파일 15, 별 이력 2쪽 15\)/);

  // 세 번째 실행: 남은 전체 파일 목록 5개 + 배포 파일 15개 + 별 이력 2쪽 15개 = 35
  const net3 = fakeNet();
  const r3 = await main([`--date=${DATE}`, '--max-api=40'], deps(dirs, net3).opts);
  assert.equal(r3.apiCalls, 35);
  assert.equal(r3.limited, false);
  assert.doesNotMatch(r3.summary, /한도 때문에/);
  assert.equal(readJson(path.join(dirs.stars, `${LINKEDIN}.json`)).history.complete, true);
  assert.deepEqual(readJson(path.join(dirs.repos, `${LINKEDIN}.json`)).signals.nested, ['skills/post/SKILL.md', 'tools/setup.sh', 'scripts/run.py']);
});

test('GitHub 한도(남은 호출 0)를 만나도 한 데까지 저장하고 성공으로 끝냅니다', async () => {
  const dirs = tmpDirs();
  const net = fakeNet({ remaining: 18 });
  const result = await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`], deps(dirs, net).opts);
  assert.equal(result.ok, true, result.summary);
  // 18번 쓰고 남은 호출이 0이 되면 더는 인터넷에 나가지 않습니다.
  assert.equal(net.api().length, 18);
  assert.equal(result.apiCalls, 18);
  assert.match(result.summary, /저장소 정보 15개, 개발자 관심\(별\) 이력 3개/);
  assert.match(result.summary, /한도 때문에 15개를 못 채웠습니다\(저장소 정보 0, 별 이력 12, 전체 파일 목록 15, 배포 파일 15, 별 이력 2쪽 3\)/);
  assert.match(result.summary, /GitHub 한도는 12월 27일 \(일\) 오전 11:00에 다시 찹니다/);
  assert.match(result.summary, /API 호출 18번\(남은 호출 0\)/);
  assert.equal(listJsonNames(dirs.repos).length, 15);
  // 배포 파일을 못 받은 저장소도 판정은 됩니다(빈 목록으로).
  assert.equal(readJson(path.join(dirs.repos, `${LINKEDIN}.json`)).signals.releaseCount, 0);
});

test('한도가 처음부터 0이면 Trending 숫자만으로 "확인 중" 사실을 만들고 별 수는 적습니다', async () => {
  const dirs = tmpDirs();
  const net = fakeNet({ remaining: 0 });
  const result = await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`], deps(dirs, net).opts);
  assert.equal(result.ok, true, result.summary);
  assert.match(result.summary, /한도 때문에 15개를 못 채웠습니다\(저장소 정보 15,/);
  const facts = readJson(path.join(dirs.repos, `${LINKEDIN}.json`));
  assert.equal(facts.ease.level, 'unknown');
  assert.equal(facts.starsTotal, 7284);
  assert.equal(facts.status.lastCheckedAt, null);
  assert.deepEqual(facts.trending, { firstSeen: DATE, lastSeen: DATE, daysSeen: 1, streak: 1 });
  assert.deepEqual(readJson(path.join(dirs.stars, `${LINKEDIN}.json`)).daily, { [DATE]: 7284 });
});

test('어제 스냅샷에도 있던 저장소는 streak 이 2가 됩니다', async () => {
  const dirs = tmpDirs();
  writeJson(path.join(dirs.snapshots, '2026-12-26.json'), {
    date: '2026-12-26',
    collectedAt: '2026-12-26T05:40:00+09:00',
    source: 'https://github.com/trending',
    items: [{ rank: 1, slug: LINKEDIN, fullName: 'sergebulaev/linkedin-skills', description: '', language: 'Python', starsTotal: 7213, forks: 1100, starsToday: 60 }],
  });
  writeJson(path.join(dirs.snapshots, '2026-12-24.json'), { date: '2026-12-24', collectedAt: 'x', source: 'x', items: [{ rank: 1, slug: 'thysrael--horizon', fullName: 'Thysrael/Horizon' }] });
  const result = await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`, '--no-history'], deps(dirs, fakeNet()).opts);
  assert.equal(result.ok, true, result.summary);
  assert.deepEqual(readJson(path.join(dirs.repos, `${LINKEDIN}.json`)).trending, { firstSeen: '2026-12-26', lastSeen: DATE, daysSeen: 2, streak: 2 });
  // 하루 건너뛴 저장소는 streak 이 1부터 다시
  assert.deepEqual(readJson(path.join(dirs.repos, 'thysrael--horizon.json')).trending, { firstSeen: '2026-12-24', lastSeen: DATE, daysSeen: 2, streak: 1 });
  assert.deepEqual(readJson(path.join(dirs.repos, 'agegr--pi-web.json')).trending, { firstSeen: DATE, lastSeen: DATE, daysSeen: 1, streak: 1 });
});

test('사라진 저장소(404)는 exists=false 로 적고 나머지는 그대로 진행합니다', async () => {
  const dirs = tmpDirs();
  const net = fakeNet({ gone: ['agegr/pi-web'] });
  const result = await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`, '--no-history'], deps(dirs, net).opts);
  assert.equal(result.ok, true, result.summary);
  assert.match(result.summary, /찾을 수 없는 저장소 1개/);
  const facts = readJson(path.join(dirs.repos, 'agegr--pi-web.json'));
  assert.equal(facts.status.exists, false);
  assert.equal(facts.status.installGuideHidden, true);
  assert.equal(facts.starsTotal, 9304); // Trending 화면의 숫자는 남깁니다
  assert.equal(readJson(path.join(dirs.repos, `${LINKEDIN}.json`)).status.exists, true);
  // 없는 저장소의 전체 파일 목록과 배포 파일은 묻지 않습니다.
  assert.equal(net.api().filter((l) => l.path.startsWith('/repos/agegr/pi-web/')).length, 0);
  assert.match(result.summary, /전체 파일 목록 14개, 배포 파일 14개/);
});

test('전체 파일 목록: 못 찾은 저장소(404)는 찔러 본 파일만으로 판정하고, 잘려서 온 목록은 요약에 적습니다', async () => {
  const dirs = tmpDirs();
  const net = fakeNet({ noTree: ['sergebulaev/linkedin-skills'], truncated: ['Thysrael/Horizon', 'agegr/pi-web'] });
  const result = await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`, '--no-history'], deps(dirs, net).opts);
  assert.equal(result.ok, true, result.summary);
  assert.equal(result.limited, false);
  // 404 는 "한도 때문에 못 채움"이 아니고, 오류도 아닙니다.
  assert.match(result.summary, /전체 파일 목록 14개, 배포 파일 15개를 채웠습니다/);
  assert.doesNotMatch(result.summary, /한도 때문에|오류가 난/);
  const facts = readJson(path.join(dirs.repos, `${LINKEDIN}.json`));
  assert.deepEqual(facts.signals.nested, []);
  assert.equal(facts.signals.kind, 'claude-skill'); // 맨 위 SKILL.md 는 찔러 봐서 압니다
  // 잘린 목록도 받은 데까지는 쓰고, 몇 개인지 요약에 남깁니다.
  assert.equal(result.counts.treeTruncated, 2);
  assert.match(result.summary, /GitHub가 전체 파일 목록을 잘라서 준 저장소 2개\(받은 데까지만 봤습니다\)/);
  // 404 도 받아 두므로 같은 날 다시 돌리면 다시 묻지 않습니다.
  const again = fakeNet({ noTree: ['sergebulaev/linkedin-skills'] });
  await main([`--date=${DATE}`, '--no-history'], deps(dirs, again).opts);
  assert.equal(again.log.length, 0);
});

test('Trending 화면을 못 읽으면 실패(ok=false)하고 아무 파일도 쓰지 않습니다', async () => {
  const dirs = tmpDirs();
  const broken = path.join(dirs.root, 'broken.html');
  fs.mkdirSync(dirs.root, { recursive: true });
  fs.writeFileSync(broken, '<html><body><h1>Sign in</h1></body></html>', 'utf8');
  const net = fakeNet();
  const d = deps(dirs, net);
  const result = await main([`--date=${DATE}`, `--from-file=${broken}`], d.opts);
  assert.equal(result.ok, false);
  assert.match(result.summary, /수집에 실패했습니다: Trending 화면에서 저장소를 0줄밖에/);
  assert.equal(fs.existsSync(dirs.snapshots), false);
  assert.equal(fs.existsSync(dirs.repos), false);
  assert.equal(net.log.length, 0);
});

test('지난 날짜인데 스냅샷도 저장된 화면도 없으면 실패합니다(지금 화면을 지난 날짜로 적지 않음)', async () => {
  const dirs = tmpDirs();
  const net = fakeNet();
  const result = await main(['--date=2026-12-20'], deps(dirs, net).opts);
  assert.equal(result.ok, false);
  assert.match(result.summary, /지난 날짜의 Trending은 다시 받을 수 없으니/);
  assert.equal(net.log.length, 0);

  const bad = await main(['--nope'], deps(dirs, net).opts);
  assert.equal(bad.ok, false);
  assert.match(bad.summary, /모르는 옵션/);
});

test('판정이 한 저장소에서만 실패하면 그 저장소만 건너뛰고, 모두 실패하면 실행이 실패합니다', async () => {
  const dirs = tmpDirs();
  const one = (input) => {
    if (input.api.full_name === 'agegr/pi-web') throw new Error('규칙 오류');
    return fakeEvaluate(input);
  };
  const r1 = await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`, '--no-history'], deps(dirs, fakeNet(), { evaluate: one }).opts);
  assert.equal(r1.ok, true, r1.summary);
  assert.match(r1.summary, /오류가 난 저장소 1개\(agegr--pi-web\)/);
  assert.equal(readJson(path.join(dirs.repos, 'agegr--pi-web.json')).ease.level, 'unknown');
  // 사실에 반영되지 않은 설명서는 .cache/readme 에 쓰지 않습니다(사실의 sha256 과 어긋나지 않게).
  assert.equal(fs.existsSync(path.join(dirs.readmeCache, 'agegr--pi-web.md')), false);
  assert.equal(fs.existsSync(path.join(dirs.readmeCache, `${LINKEDIN}.md`)), true);
  assert.equal(readJson(path.join(dirs.repos, `${LINKEDIN}.json`)).ease.level, 'paste');

  const dirs2 = tmpDirs();
  const all = () => {
    throw new Error('규칙이 통째로 고장');
  };
  const r2 = await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`, '--no-history'], deps(dirs2, fakeNet(), { evaluate: all }).opts);
  assert.equal(r2.ok, false);
  assert.match(r2.summary, /모든 저장소에서 판정이 실패했습니다: 규칙이 통째로 고장/);
  assert.equal(fs.existsSync(dirs2.repos), false, '실패하면 사실 파일을 쓰지 않습니다');
  assert.equal(fs.existsSync(dirs2.stars), false);
  assert.equal(fs.existsSync(dirs2.readmeCache), false);
});

test('열쇠가 없으면 묶음 조회를 건너뛰고 그 사실을 요약에 적습니다', async () => {
  const dirs = tmpDirs();
  writeJson(path.join(dirs.repos, 'old--tool.json'), { slug: 'old--tool', fullName: 'old/tool', status: { exists: true } });
  const net = fakeNet();
  const result = await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`, '--no-history'], deps(dirs, net).opts);
  assert.equal(result.ok, true, result.summary);
  assert.match(result.summary, /열쇠\(GITHUB_TOKEN\)가 없어 오늘 목록에 없는 저장소 1개의 별 수 묶음 조회를 건너뛰었습니다/);
  assert.equal(net.api().filter((l) => l.path === '/graphql').length, 0);
  assert.equal(fs.existsSync(path.join(dirs.stars, 'old--tool.json')), false);
});

test('열쇠가 있으면 오늘 목록에 없는 저장소의 별 수를 묶음으로 적고, 열쇠 값은 어디에도 찍지 않습니다', async () => {
  const dirs = tmpDirs();
  writeJson(path.join(dirs.repos, 'old--tool.json'), { slug: 'old--tool', fullName: 'old/Tool', status: { exists: true } });
  writeJson(path.join(dirs.repos, 'gone--tool.json'), { slug: 'gone--tool', fullName: 'gone/tool', status: { exists: false } });
  writeJson(path.join(dirs.stars, 'old--tool.json'), { slug: 'old--tool', daily: { '2026-12-26': 4300 }, history: { source: 'none', fetchedAt: null, complete: false, gains: {} } });
  const net = fakeNet();
  const d = deps(dirs, net, { token: TOKEN });
  const result = await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`, '--no-history'], d.opts);
  assert.equal(result.ok, true, result.summary);
  assert.match(result.summary, /묶음 조회로 1개의 별 수를 적었습니다/);

  const gql = net.api().filter((l) => l.path === '/graphql');
  assert.equal(gql.length, 1);
  assert.equal(gql[0].method, 'POST');
  assert.match(gql[0].body, /r0: repository\(owner: \\"old\\", name: \\"Tool\\"\)/);
  assert.doesNotMatch(gql[0].body, /gone/); // 사라진 저장소는 묻지 않습니다
  assert.doesNotMatch(gql[0].body, /linkedin-skills/); // 오늘 목록에 있는 저장소는 묻지 않습니다
  assert.equal(net.api()[net.api().length - 1].path, '/graphql'); // 묶음 조회는 맨 마지막
  assert.deepEqual(readJson(path.join(dirs.stars, 'old--tool.json')).daily, { '2026-12-26': 4300, [DATE]: 4321 });

  // API 에는 열쇠를 보내고, raw 에는 보내지 않습니다.
  assert.ok(net.api().every((l) => l.headers.Authorization === `Bearer ${TOKEN}`));
  assert.ok(net.log.filter((l) => l.host === 'raw.githubusercontent.com').every((l) => !('Authorization' in l.headers)));

  // 열쇠 값은 출력, 요약, 어떤 파일에도 없습니다.
  assert.equal(d.lines.join('\n').includes(TOKEN), false);
  assert.equal(JSON.stringify(result).includes(TOKEN), false);
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  for (const file of walk(dirs.root)) assert.equal(fs.readFileSync(file, 'utf8').includes(TOKEN), false, file);
});

test('후보 넓히기는 기본이 꺼짐이고, --expand 와 열쇠가 둘 다 있을 때만 하루 최대 10개를 더합니다', async () => {
  const search = Array.from({ length: 14 }, (_, i) => ({ ...API, id: 5000 + i, name: `cand-${i}`, full_name: `topicowner/cand-${i}`, owner: { ...API.owner, login: 'topicowner' }, stargazers_count: 9000 - i }));
  search.push({ ...API, id: 1, name: 'linkedin-skills', full_name: 'sergebulaev/linkedin-skills' }); // 오늘 목록에 이미 있음
  const topics = (dirs) => writeJson(path.join(dirs.config, 'topics.json'), { perDay: 10, perTopic: 20, minStars: 500, topics: ['claude-skills', 'Bad Topic!'] });

  // 옵션이 없으면 검색하지 않습니다(열쇠가 있어도).
  const dirsOff = tmpDirs();
  topics(dirsOff);
  const off = fakeNet({ search });
  const rOff = await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`, '--no-history'], deps(dirsOff, off, { token: TOKEN }).opts);
  assert.equal(rOff.ok, true, rOff.summary);
  assert.equal(off.api().filter((l) => l.path.startsWith('/search/')).length, 0);
  assert.equal(listJsonNames(dirsOff.repos).length, 15);

  // 옵션만 있고 열쇠가 없으면 건너뛰고 요약에 적습니다.
  const dirsNoKey = tmpDirs();
  topics(dirsNoKey);
  const noKey = fakeNet({ search });
  const rNoKey = await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`, '--no-history', '--expand'], deps(dirsNoKey, noKey).opts);
  assert.match(rNoKey.summary, /열쇠\(GITHUB_TOKEN\)가 없어 후보 넓히기를 건너뛰었습니다/);
  assert.equal(noKey.api().filter((l) => l.path.startsWith('/search/')).length, 0);

  // 둘 다 있으면 10개까지만 더합니다.
  const dirs = tmpDirs();
  topics(dirs);
  const on = fakeNet({ search });
  const r = await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`, '--no-history', '--expand'], deps(dirs, on, { token: TOKEN }).opts);
  assert.equal(r.ok, true, r.summary);
  assert.match(r.summary, /후보 넓히기로 10개를 더했습니다/);
  const searches = on.api().filter((l) => l.path.startsWith('/search/repositories'));
  assert.equal(searches.length, 1); // 형식이 이상한 주제어는 버립니다
  assert.match(decodeURIComponent(searches[0].path), /q=topic:claude-skills stars:>=500 archived:false&sort=stars&order=desc&per_page=20/);
  assert.equal(listJsonNames(dirs.repos).length, 25);
  const cand = readJson(path.join(dirs.repos, 'topicowner--cand-0.json'));
  assert.deepEqual(cand.trending, { firstSeen: null, lastSeen: null, daysSeen: 0, streak: 0 });
  assert.equal(cand.readme.found, true);
  assert.equal(cand.repoId, 5000);
  assert.deepEqual(readJson(path.join(dirs.stars, 'topicowner--cand-0.json')).daily, { [DATE]: 9000 });
  assert.equal(fs.existsSync(path.join(dirs.repos, 'topicowner--cand-10.json')), false);
  // 후보의 저장소 정보는 검색 결과를 그대로 써서 따로 부르지 않습니다.
  assert.equal(on.api().filter((l) => l.path === '/repos/topicowner/cand-0').length, 0);

  // 같은 날 다시 돌려도 더 늘지 않습니다.
  const again = fakeNet({ search });
  const r2 = await main([`--date=${DATE}`, '--no-history', '--expand'], deps(dirs, again, { token: TOKEN }).opts);
  assert.match(r2.summary, /오늘은 후보를 이미 10개 더해서 더 넓히지 않았습니다/);
  assert.equal(listJsonNames(dirs.repos).length, 25);
});

// ---------- --offline (받아 둔 것만으로 다시 판정) ----------

/** 판정 규칙을 고친 것처럼, 쉬운 정도만 다르게 주는 가짜 판정 함수 */
function fakeEvaluateV2(input) {
  return { ...fakeEvaluate(input), ease: { level: 'dev', ruleIds: ['T-2'], candidateReady: false } };
}

/** 한 번이라도 불리면 기록이 남는 가짜 인터넷(오프라인에서는 기록이 비어 있어야 합니다). */
function noNet() {
  const log = [];
  const fetchImpl = async (url) => {
    log.push(String(url));
    throw new Error(`오프라인인데 인터넷에 나가려 했습니다: ${url}`);
  };
  return { fetchImpl, log, api: () => log };
}

test('--offline: 인터넷에 나가지 않고, 기한이 지난 받아 둔 것만으로 다시 판정합니다', async () => {
  const dirs = tmpDirs();
  await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`], deps(dirs, fakeNet()).opts);
  const before = readJson(path.join(dirs.repos, `${LINKEDIN}.json`));
  const starsBefore = readText(path.join(dirs.stars, `${LINKEDIN}.json`));
  assert.equal(before.ease.level, 'paste');

  // 나흘 뒤: 받아 둔 것의 기한(20시간, 72시간)이 모두 지났습니다. 판정 규칙만 바뀌었습니다.
  const LATER = new Date('2026-12-31T03:00:00Z');
  const off = noNet();
  const d = deps(dirs, off, { evaluate: fakeEvaluateV2, now: () => LATER });
  const result = await main([`--date=${DATE}`, '--offline'], d.opts);

  assert.equal(result.ok, true, result.summary);
  assert.equal(off.log.length, 0, '인터넷에 한 번도 나가지 않아야 합니다');
  assert.equal(result.apiCalls, 0);
  assert.equal(result.offline, true);
  assert.equal(result.limited, false);
  assert.match(result.summary, /^15개를 받아 둔 것만으로 다시 만들었습니다\(2026-12-27 스냅샷이 이미 있어 Trending을 다시 받지 않음, --offline 이라 인터넷에 나가지 않음\)/);
  assert.match(result.summary, /저장소 정보 15개, 전체 파일 목록 15개, 배포 파일 15개를 받아 둔 것에서 읽어 다시 판정했습니다/);
  assert.match(result.summary, /개발자 관심\(별\) 이력은 그대로 두었습니다/);
  assert.doesNotMatch(result.summary, /한도 때문에|받아 둔 것이 없어|추적 저장소/);
  assert.match(result.summary, /API 호출 0번\.$/);
  assert.equal(d.lines.length, 1);
  assert.match(d.lines[0], /^다시 판정을 마쳤습니다\. 15개를/);

  // 판정만 새 규칙으로 바뀌고, 나머지는 한 글자도 바뀌지 않습니다(받은 시각을 지금으로 바꾸지 않음).
  const after = readJson(path.join(dirs.repos, `${LINKEDIN}.json`));
  assert.deepEqual(after.ease, { level: 'dev', ruleIds: ['T-2'], candidateReady: false });
  assert.deepEqual({ ...after, ease: before.ease }, before);
  assert.equal(after.updatedAt, '2026-12-27T10:00:00+09:00');
  assert.equal(after.readme.fetchedAt, '2026-12-27T10:00:00+09:00');
  assert.equal(after.status.lastCheckedAt, '2026-12-27T10:00:00+09:00');
  // 전체 파일 목록과 배포 파일도 받아 둔 것에서 읽어 판정에 넘겼습니다.
  assert.deepEqual(after.signals.nested, ['skills/post/SKILL.md', 'tools/setup.sh', 'scripts/run.py']);
  assert.equal(after.signals.releaseCount, 1);
  // 별 기록(이력 포함)은 그대로입니다.
  assert.equal(readText(path.join(dirs.stars, `${LINKEDIN}.json`)), starsBefore);
  for (const slug of listJsonNames(dirs.repos)) assert.equal(readJson(path.join(dirs.repos, `${slug}.json`)).ease.level, 'dev', slug);
});

test('--offline: 받아 둔 것이 없는 저장소는 이전 값을 그대로 두고, 없는 목록은 빈 것으로 판정합니다', async () => {
  const dirs = tmpDirs();
  // 상한 10: 앞의 10개만 저장소 정보·설명서를 받았고, 전체 파일 목록과 배포 파일은 아무것도 못 받았습니다.
  const r1 = await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`, '--max-api=10', '--no-history'], deps(dirs, fakeNet()).opts);
  assert.equal(r1.ok, true, r1.summary);
  const read = (slug) => readJson(path.join(dirs.repos, `${slug}.json`));
  const before = { got: read('thysrael--horizon'), none: read(LINKEDIN) };
  assert.equal(before.got.ease.level, 'paste');
  assert.equal(before.none.ease.level, 'unknown'); // 11번째라 저장소 정보를 못 받았습니다

  const off = noNet();
  const result = await main([`--date=${DATE}`, '--offline'], deps(dirs, off, { evaluate: fakeEvaluateV2, now: () => new Date('2026-12-27T05:00:00Z') }).opts);
  assert.equal(result.ok, true, result.summary);
  assert.equal(off.log.length, 0);
  assert.equal(result.limited, false);
  assert.match(result.summary, /저장소 정보 10개, 전체 파일 목록 0개, 배포 파일 0개를 받아 둔 것에서 읽어 다시 판정했습니다/);
  assert.match(result.summary, /저장소 정보나 설명서를 받아 둔 것이 없어 이전 값을 그대로 둔 저장소 5개/);
  assert.match(result.summary, /받아 둔 것이 없어 빈 목록으로 판정한 것: 전체 파일 목록 10개, 배포 파일 10개/);
  assert.doesNotMatch(result.summary, /한도 때문에|다시 찹니다|호출 상한/);

  // 받아 둔 것이 있는 저장소는 새 규칙으로 다시 판정
  assert.equal(read('thysrael--horizon').ease.level, 'dev');
  assert.deepEqual({ ...read('thysrael--horizon'), ease: before.got.ease }, before.got);
  // 받아 둔 것이 없는 저장소는 이전 사실 그대로
  assert.deepEqual(read(LINKEDIN), before.none);

  // 받아 둔 것을 모두 지워도 실패하지 않고, 이전 사실을 그대로 둡니다.
  fs.rmSync(dirs.githubCache, { recursive: true, force: true });
  const kept = read('thysrael--horizon');
  const r3 = await main([`--date=${DATE}`, '--offline'], deps(dirs, off, { evaluate: fakeEvaluate }).opts);
  assert.equal(r3.ok, true, r3.summary);
  assert.match(r3.summary, /이전 값을 그대로 둔 저장소 15개/);
  assert.deepEqual(read('thysrael--horizon'), kept);
  assert.equal(off.log.length, 0);
});

test('--offline: 스냅샷이 없으면 Trending 을 받지 않고 실패합니다(가장 최근 스냅샷 날짜를 알려 줌)', async () => {
  const dirs = tmpDirs();
  const off = noNet();
  const none = await main(['--offline'], deps(dirs, off).opts);
  assert.equal(none.ok, false);
  assert.match(none.summary, /2026-12-27 스냅샷이 없습니다\. --offline 에서는 Trending 화면을 새로 받지 않습니다\. 먼저 --offline 없이 수집을 한 번 돌려 주세요/);

  writeJson(path.join(dirs.snapshots, '2026-12-25.json'), { date: '2026-12-25', collectedAt: 'x', source: 'x', items: [{ rank: 1, slug: 'thysrael--horizon', fullName: 'Thysrael/Horizon' }] });
  const hint = await main(['--offline'], deps(dirs, off).opts);
  assert.equal(hint.ok, false);
  assert.match(hint.summary, /가장 최근 스냅샷은 2026-12-25 입니다\. --date=2026-12-25 를 붙여 다시 돌려 주세요/);

  const forced = await main(['--offline', '--force', '--date=2026-12-25'], deps(dirs, off).opts);
  assert.equal(forced.ok, false);
  assert.match(forced.summary, /--force 를 함께 쓸 수 없습니다/);

  assert.equal(off.log.length, 0);
  assert.equal(fs.existsSync(dirs.repos), false);
  assert.equal(fs.existsSync(dirs.stars), false);
});

test('--offline: 그날 목록에 없는 추적 저장소도 받아 둔 것이 있으면 다시 판정하고, 별 기록·묶음 조회·후보 넓히기는 건드리지 않습니다', async () => {
  const dirs = tmpDirs();
  await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`], deps(dirs, fakeNet()).opts);

  // 다음 날: Trending 에는 두 개만 남았습니다(나머지 13개는 추적만 하는 저장소가 됨).
  const NEXT = '2026-12-28';
  const NOW2 = new Date('2026-12-28T01:00:00Z');
  const snap1 = readJson(path.join(dirs.snapshots, `${DATE}.json`));
  writeJson(path.join(dirs.snapshots, `${NEXT}.json`), {
    date: NEXT,
    collectedAt: '2026-12-28T09:00:00+09:00',
    source: snap1.source,
    items: snap1.items.slice(0, 2).map((it) => ({ ...it, starsTotal: it.starsTotal + 100 })),
  });
  // 받아 둔 것이 전혀 없는 추적 저장소와, 사라진 저장소
  writeJson(path.join(dirs.repos, 'old--tool.json'), { slug: 'old--tool', fullName: 'old/tool', ease: { level: 'paste', ruleIds: ['T-1'], candidateReady: false }, status: { exists: true } });
  writeJson(path.join(dirs.repos, 'gone--tool.json'), { slug: 'gone--tool', fullName: 'gone/tool', ease: { level: 'paste', ruleIds: ['T-1'], candidateReady: false }, status: { exists: false } });
  const text = (dir, slug) => readText(path.join(dir, `${slug}.json`));
  const before = readJson(path.join(dirs.repos, `${LINKEDIN}.json`)); // 11번째라 다음 날 목록에는 없습니다
  const keep = { stars: text(dirs.stars, LINKEDIN), old: text(dirs.repos, 'old--tool'), gone: text(dirs.repos, 'gone--tool') };

  const off = noNet();
  const result = await main([`--date=${NEXT}`, '--offline', '--expand'], deps(dirs, off, { evaluate: fakeEvaluateV2, now: () => NOW2, token: TOKEN }).opts);
  assert.equal(result.ok, true, result.summary);
  assert.equal(off.log.length, 0, '열쇠가 있어도 묶음 조회·검색을 부르지 않아야 합니다');
  assert.match(result.summary, /^2개를 받아 둔 것만으로 다시 만들었습니다/);
  assert.match(result.summary, /그날 목록에 없는 추적 저장소 14개 가운데 13개도 다시 판정했습니다\(받아 둔 것이 모자라 그대로 둔 것 1개\)/);
  assert.match(result.summary, /오프라인이라 후보 넓히기는 하지 않았습니다/);
  assert.deepEqual([result.counts.items, result.counts.extras, result.counts.extrasJudged, result.counts.batch, result.counts.expanded], [2, 14, 13, 0, 0]);
  assert.equal(result.summary.includes(TOKEN), false);

  // 목록에 없는 추적 저장소: 판정만 바뀌고(만든 지 며칠은 그날 기준으로 다시 셈), 별 수와 받은 시각은 그대로
  const after = readJson(path.join(dirs.repos, `${LINKEDIN}.json`));
  assert.equal(after.ease.level, 'dev');
  assert.equal(after.ageDays, before.ageDays + 1);
  assert.deepEqual({ ...after, ease: before.ease, ageDays: before.ageDays }, before);
  assert.equal(text(dirs.stars, LINKEDIN), keep.stars);
  // 받아 둔 것이 없는 저장소와 사라진 저장소의 파일은 건드리지 않습니다.
  assert.equal(text(dirs.repos, 'old--tool'), keep.old);
  assert.equal(text(dirs.repos, 'gone--tool'), keep.gone);
  assert.equal(fs.existsSync(path.join(dirs.stars, 'old--tool.json')), false);

  // 그날 목록에 있는 저장소: 스냅샷의 숫자와 연속 일수를 반영합니다.
  const top = readJson(path.join(dirs.repos, 'thysrael--horizon.json'));
  assert.equal(top.ease.level, 'dev');
  assert.equal(top.starsTotal, snap1.items[0].starsTotal + 100);
  assert.deepEqual(top.trending, { firstSeen: DATE, lastSeen: NEXT, daysSeen: 2, streak: 2 });
  assert.equal(top.updatedAt, '2026-12-27T10:00:00+09:00');
  assert.deepEqual(readJson(path.join(dirs.stars, 'thysrael--horizon.json')).daily, { [DATE]: snap1.items[0].starsTotal, [NEXT]: snap1.items[0].starsTotal + 100 });
});

// ---------- 이용 조건 원문 (data/licenses, 계약 2.7) ----------

const LICENSE_CONFIG = { licenses: { translateAllowed: ['MIT'] } };
const licenseDir = (dirs) => path.join(dirs.root, 'data', 'licenses');

test('이용 조건 원문: 번역이 허락된 저장소만 적고, --offline 은 받아 둔 것으로 똑같이 만듭니다', async () => {
  const dirs = tmpDirs();
  // linkedin-skills 만 번역이 허락되지 않습니다.
  const evaluate = (input) => {
    const r = fakeEvaluate(input);
    return input.api.name === 'linkedin-skills' ? { ...r, license: { ...r.license, translateAllowed: false, reason: '시험' } } : r;
  };
  const net = fakeNet();
  const r = await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`, '--no-history'], deps(dirs, net, { evaluate, config: LICENSE_CONFIG }).opts);
  assert.equal(r.ok, true, r.summary);
  assert.equal(r.counts.licenses, 14);
  assert.match(r.summary, /이용 조건 원문 14개를 새로 적었습니다\(그대로 0개\)/);
  assert.equal(listJsonNames(licenseDir(dirs)).length, 14);
  assert.ok(!listJsonNames(licenseDir(dirs)).includes(LINKEDIN));
  // 전체 파일 목록에 NOTICE 가 없으므로 찔러 보지 않습니다.
  assert.equal(net.log.filter((l) => /NOTICE/.test(l.path)).length, 0);
  const file = path.join(licenseDir(dirs), 'thysrael--horizon.json');
  const first = readText(file);
  assert.deepEqual(JSON.parse(first), { slug: 'thysrael--horizon', spdx: 'MIT', url: 'https://github.com/Thysrael/Horizon/blob/main/LICENSE', copyright: [], text: 'MIT License', notice: '', fetchedAt: '2026-12-27T10:00:00+09:00' });

  // 지운 뒤 오프라인으로 다시 만들어도 같습니다. 그대로인 것은 시각도 바꾸지 않습니다.
  fs.rmSync(licenseDir(dirs), { recursive: true });
  const off = noNet();
  const offline = () => main([`--date=${DATE}`, '--offline'], deps(dirs, off, { evaluate, config: LICENSE_CONFIG, now: () => new Date('2026-12-31T03:00:00Z') }).opts);
  assert.match((await offline()).summary, /이용 조건 원문 14개를 새로 적었습니다/);
  assert.equal(readText(file), first);
  assert.match((await offline()).summary, /이용 조건 원문 0개를 새로 적었습니다\(그대로 14개\)/);
  assert.equal(off.log.length, 0);

  // 이제 아무 저장소도 허락되지 않으면 지웁니다. 다만 번역문이 초안이나 승인된 글에 남아 있는 저장소의 것은 둡니다.
  const content = { drafts: path.join(dirs.root, 'content', 'drafts'), tools: path.join(dirs.root, 'content', 'tools') };
  const left = [[content.drafts, 'thysrael--horizon'], [content.tools, 'google--or-tools']];
  for (const [d, slug] of left) writeJson(path.join(d, `${slug}.json`), { slug, translation: { mode: 'full', markdown: '# 번역한 글' } });
  writeJson(path.join(content.drafts, 'meta--astryx.json'), { slug: 'meta--astryx', translation: null });
  const none = (input) => ({ ...fakeEvaluate(input), license: { spdx: null, name: '', translateAllowed: false, reason: '시험', plain: '' } });
  const rejudge = () => main([`--date=${DATE}`, '--offline'], deps({ ...dirs, ...content }, off, { evaluate: none, config: LICENSE_CONFIG }).opts);
  const kept = await rejudge();
  assert.match(kept.summary, /번역 대상이 아니게 되어 지움 12개/);
  assert.match(kept.summary, /번역문이 남아 있어 이용 조건 원문을 그대로 둔 저장소 2개/);
  assert.deepEqual(listJsonNames(licenseDir(dirs)).sort(), ['google--or-tools', 'thysrael--horizon']);
  assert.equal(readText(file), first, '저작권 표시와 전문이 그대로입니다');
  for (const [d, slug] of left) fs.unlinkSync(path.join(d, `${slug}.json`));
  assert.match((await rejudge()).summary, /번역 대상이 아니게 되어 지움 2개/);
  assert.deepEqual(listJsonNames(licenseDir(dirs)), []);
});

test('이용 조건 원문: NOTICE 가 있으면 함께 적고, 있는데 받아 둔 것이 없으면 적지 않고 알립니다', async () => {
  const dirs = tmpDirs();
  const net = fakeNet({ notice: { 'thysrael/horizon': 'Horizon 알림 전문' } });
  const opts = { config: LICENSE_CONFIG };
  assert.equal((await main([`--date=${DATE}`, `--from-file=${FIXTURE_HTML}`, '--no-history'], deps(dirs, net, opts).opts)).ok, true);
  const file = path.join(licenseDir(dirs), 'thysrael--horizon.json');
  assert.equal(readJson(file).notice, 'Horizon 알림 전문');

  // 받아 둔 것 가운데 NOTICE 만 없는 상태
  for (const f of fs.readdirSync(dirs.githubCache)) if (readText(path.join(dirs.githubCache, f)).includes('Horizon 알림 전문')) fs.unlinkSync(path.join(dirs.githubCache, f));
  fs.unlinkSync(file);
  const off = noNet();
  const r = await main([`--date=${DATE}`, '--offline'], deps(dirs, off, opts).opts);
  assert.equal(r.ok, true, r.summary);
  assert.equal(r.counts.licensesMissing, 1);
  assert.match(r.summary, /적지 못한 저장소 1개\(thysrael--horizon\)\. 번역문은 싣지 않습니다/);
  assert.equal(fs.existsSync(file), false);
  assert.equal(off.log.length, 0);
});
