// 저장소 사실 조립 시험. 가짜 gh 와 가짜 evaluate 만 씁니다. 인터넷에 나가지 않습니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { makeTmp } from './tmpdir.mjs';
import { DIR } from '../lib/paths.mjs';
import { readJson } from '../lib/io.mjs';
import { createGithub, RateLimitError, GithubHttpError } from '../lib/github.mjs';
import {
  fetchRepoInputs,
  fetchReleaseNames,
  fetchTreePaths,
  pickNotablePaths,
  reduceTree,
  addTreePaths,
  buildFacts,
  collectFacts,
  trendingFromDates,
  blankFacts,
  fallbackEvaluate,
  README_CANDIDATES,
  PROBE_FILES,
  TREE_REDUCE_TAG,
} from './facts.mjs';

const API = readJson(path.join(DIR.fixtures, 'api-repo-linkedin-skills.json'));
const FULL = 'sergebulaev/linkedin-skills';
const SLUG = 'sergebulaev--linkedin-skills';
const NOW = new Date('2026-12-26T20:42:10Z'); // 한국 시간 2026-12-27 05:42:10
const DATE = '2026-12-27';
const README = '# LinkedIn Skills\n\n설명서 본문입니다.\n';
const ITEM = { rank: 11, slug: SLUG, fullName: FULL, description: 'Trending 설명', language: 'Python', starsTotal: 7290, forks: 1120, starsToday: 71 };
const TREE_PATH = `/repos/${FULL}/git/trees/main?recursive=1`;

function tmpDir() {
  return makeTmp('trending-ko-facts-');
}

/** 가짜 gh. api: 경로 -> { status, data } 또는 Error, raw: '가지/경로' -> 글자 */
function fakeGh({ api = {}, raw = {} } = {}) {
  const log = { get: [], raw: [] };
  return {
    log,
    remaining: 50,
    async get(p, opts) {
      log.get.push({ p, opts });
      const r = api[p];
      if (r instanceof Error) throw r;
      if (!r) return { status: 404, data: null, headers: {}, fromCache: false, savedAt: '2026-12-27T05:42:00+09:00' };
      return { status: r.status ?? 200, data: r.data, headers: {}, fromCache: false, stale: r.stale ?? false, savedAt: r.savedAt ?? '2026-12-27T05:42:00+09:00' };
    },
    async getRaw(fullName, branch, filePath) {
      log.raw.push(`${fullName}@${branch}:${filePath}`);
      const r = raw[filePath];
      if (r instanceof Error) throw r;
      return typeof r === 'string' ? r : null;
    },
  };
}

/** 가짜 판정 함수. 받은 값을 기록하고 정해진 답을 줍니다. */
function fakeEvaluate() {
  const calls = [];
  const fn = (input) => {
    calls.push(input);
    return {
      signals: { kind: 'claude-skill', hasSkillMd: input.tree.includes('SKILL.md'), hasPluginManifest: false, webDemoUrl: '', installers: input.releases.filter((n) => n.endsWith('.exe')).map(() => 'exe'), executableFiles: [], commandBlocks: 3, pipeToShell: false, requiresApiKey: false, mentionsPaidPlan: false, needsCoding: false },
      ease: { level: 'prep', ruleIds: ['E2-1'], candidateReady: true },
      prerequisites: ['claude-account'],
      checks: [],
      license: { spdx: 'MIT', name: 'MIT License', translateAllowed: true, reason: '', plain: '누구나 자유롭게 …' },
    };
  };
  fn.calls = calls;
  return fn;
}

test('받기: API 1회, 설명서는 순서대로 찾아 .cache/readme 에 저장, 있는 파일만 tree 에', async () => {
  const readmeDir = tmpDir();
  const gh = fakeGh({
    api: { [`/repos/${FULL}`]: { data: API } },
    raw: { 'Readme.md': README, 'SKILL.md': '---\nname: x\n---', 'package.json': '{}', 'LICENSE.md': 'MIT License\n\nCopyright (c)' },
  });
  const inputs = await fetchRepoInputs({ fullName: FULL, gh, readmeDir });

  assert.equal(gh.log.get.length, 1);
  assert.equal(gh.log.get[0].p, `/repos/${FULL}`);
  assert.equal(inputs.exists, true);
  assert.equal(inputs.api.id, 1210670063);
  assert.equal(inputs.checkedAt, '2026-12-27T05:42:00+09:00');

  // 설명서: README.md, readme.md, README.MD, Readme.md 순으로 찾다가 네 번째에서 멈춥니다.
  const readmeTries = gh.log.raw.slice(0, 4).map((s) => s.split(':')[1]);
  assert.deepEqual(readmeTries, ['README.md', 'readme.md', 'README.MD', 'Readme.md']);
  assert.ok(gh.log.raw.every((s) => s.startsWith(`${FULL}@main:`)), '기본 가지(main)로 받아야 합니다');
  assert.deepEqual(inputs.readme, { found: true, path: 'Readme.md', text: README });
  assert.equal(fs.readFileSync(path.join(readmeDir, `${SLUG}.md`), 'utf8'), README);

  // 파일 유무: 있는 경로만, LICENSE 는 처음 찾은 것 하나와 그 글자
  assert.deepEqual(inputs.tree, ['SKILL.md', 'package.json', 'LICENSE.md']);
  assert.equal(inputs.licenseText, 'MIT License\n\nCopyright (c)');
  const probed = new Set(gh.log.raw.map((s) => s.split(':')[1]));
  for (const p of PROBE_FILES) assert.ok(probed.has(p), `${p} 를 찔러 봐야 합니다`);
  assert.equal(probed.has('LICENSE.txt'), false, 'LICENSE.md 를 찾았으면 LICENSE.txt 는 찾지 않습니다');
});

test('받기: 설명서가 하나도 없으면 found=false 이고 파일을 만들지 않습니다', async () => {
  const readmeDir = tmpDir();
  const gh = fakeGh({ api: { [`/repos/${FULL}`]: { data: API } } });
  const inputs = await fetchRepoInputs({ fullName: FULL, gh, readmeDir });
  assert.equal(inputs.readme.found, false);
  assert.deepEqual(inputs.tree, []);
  assert.equal(inputs.licenseText, '');
  assert.deepEqual(
    gh.log.raw.slice(0, README_CANDIDATES.length).map((s) => s.split(':')[1]),
    README_CANDIDATES,
  );
  assert.deepEqual(fs.readdirSync(readmeDir), []);
});

test('받기: 어제 찾은 설명서 이름부터 봅니다', async () => {
  const gh = fakeGh({ api: { [`/repos/${FULL}`]: { data: API } }, raw: { 'README.rst': 'rst 설명서' } });
  const inputs = await fetchRepoInputs({ fullName: FULL, gh, readmeDir: tmpDir(), prev: { readme: { found: true, path: 'README.rst' } } });
  assert.equal(gh.log.raw[0].split(':')[1], 'README.rst');
  assert.equal(inputs.readme.path, 'README.rst');
});

test('받기: 404 면 exists=false 이고 설명서·파일은 찾지 않습니다. 한도 오류는 그대로 올라갑니다', async () => {
  const gone = fakeGh({});
  const inputs = await fetchRepoInputs({ fullName: FULL, gh: gone, readmeDir: tmpDir() });
  assert.equal(inputs.exists, false);
  assert.equal(gone.log.raw.length, 0);

  const limited = fakeGh({ api: { [`/repos/${FULL}`]: new RateLimitError('한도') } });
  await assert.rejects(() => fetchRepoInputs({ fullName: FULL, gh: limited, readmeDir: tmpDir() }), RateLimitError);
});

test('조립: 계약 2.2 의 칸을 채우고 가짜 판정 결과를 그대로 넣습니다', async () => {
  const gh = fakeGh({ api: { [`/repos/${FULL}`]: { data: API } }, raw: { 'README.md': README, 'SKILL.md': 'x', LICENSE: 'MIT License' } });
  const inputs = await fetchRepoInputs({ fullName: FULL, gh, readmeDir: tmpDir() });
  const evaluate = fakeEvaluate();
  const config = { marker: 'config' };
  const facts = buildFacts({ fullName: FULL, item: ITEM, inputs, releases: ['setup.exe', 'notes.txt'], evaluate, config, date: DATE, now: NOW, seenDates: ['2026-12-26', '2026-12-27'] });

  // 판정 함수가 받은 값
  assert.equal(evaluate.calls.length, 1);
  assert.equal(evaluate.calls[0].api.full_name, FULL);
  assert.equal(evaluate.calls[0].readme, README);
  assert.equal(evaluate.calls[0].licenseText, 'MIT License');
  assert.deepEqual(evaluate.calls[0].tree, ['SKILL.md', 'LICENSE']);
  assert.deepEqual(evaluate.calls[0].releases, ['setup.exe', 'notes.txt']);
  assert.equal(evaluate.calls[0].config, config);

  assert.deepEqual(facts, {
    slug: SLUG,
    fullName: FULL,
    url: `https://github.com/${FULL}`,
    description: API.description,
    homepage: 'https://cccrafts.ai',
    topics: API.topics,
    language: 'Python',
    license: { spdx: 'MIT', name: 'MIT License', translateAllowed: true, reason: '', plain: '누구나 자유롭게 …' },
    createdAt: '2026-04-14T16:35:45Z',
    pushedAt: '2026-12-23T18:12:59Z',
    ageDays: 256, // 한국 날짜 2026-04-15 부터 2026-12-27 까지
    isFork: false,
    parentFullName: null,
    ownerType: 'User',
    ownerLogin: 'sergebulaev',
    repoId: 1210670063,
    archived: false,
    defaultBranch: 'main',
    starsTotal: 7284,
    forks: 1119,
    readme: { found: true, path: 'README.md', bytes: Buffer.byteLength(README, 'utf8'), sha256: crypto.createHash('sha256').update(README, 'utf8').digest('hex'), fetchedAt: '2026-12-27T05:42:10+09:00' },
    signals: { kind: 'claude-skill', hasSkillMd: true, hasPluginManifest: false, webDemoUrl: '', installers: ['exe'], executableFiles: [], commandBlocks: 3, pipeToShell: false, requiresApiKey: false, mentionsPaidPlan: false, needsCoding: false },
    ease: { level: 'prep', ruleIds: ['E2-1'], candidateReady: true },
    prerequisites: ['claude-account'],
    checks: [],
    trending: { firstSeen: '2026-12-26', lastSeen: '2026-12-27', daysSeen: 2, streak: 2 },
    status: { exists: true, lastCheckedAt: '2026-12-27T05:42:00+09:00', installGuideHidden: false, hideReason: '' },
    updatedAt: '2026-12-27T05:42:10+09:00',
  });
});

test('trending 칸: 어제도 있었으면 streak +1, 하루라도 비면 1부터', () => {
  assert.deepEqual(trendingFromDates(['2026-12-27']), { firstSeen: '2026-12-27', lastSeen: '2026-12-27', daysSeen: 1, streak: 1 });
  assert.deepEqual(trendingFromDates(['2026-12-25', '2026-12-26', '2026-12-27']), { firstSeen: '2026-12-25', lastSeen: '2026-12-27', daysSeen: 3, streak: 3 });
  assert.deepEqual(trendingFromDates(['2026-12-20', '2026-12-21', '2026-12-26', '2026-12-27']), { firstSeen: '2026-12-20', lastSeen: '2026-12-27', daysSeen: 4, streak: 2 });
  assert.deepEqual(trendingFromDates(['2026-12-20', '2026-12-25', '2026-12-27']), { firstSeen: '2026-12-20', lastSeen: '2026-12-27', daysSeen: 3, streak: 1 });
  // 순서가 섞이거나 같은 날이 두 번 와도 같습니다. 달이 바뀌어도 이어집니다.
  assert.deepEqual(trendingFromDates(['2027-01-01', '2026-12-31', '2026-12-31']), { firstSeen: '2026-12-31', lastSeen: '2027-01-01', daysSeen: 2, streak: 2 });
  // 후보 넓히기로 더한 저장소(Trending에 나온 적 없음)
  assert.deepEqual(trendingFromDates([]), { firstSeen: null, lastSeen: null, daysSeen: 0, streak: 0 });
});

test('조립: 404 면 exists=false, 설치 안내 숨김, 이전 사실은 유지', () => {
  const prev = buildFacts({
    fullName: FULL,
    item: ITEM,
    inputs: { exists: true, api: API, apiStale: false, checkedAt: null, readme: { found: true, path: 'README.md', text: README }, tree: [], licenseText: '', rawError: '' },
    evaluate: fakeEvaluate(),
    config: {},
    date: '2026-12-26',
    now: new Date('2026-12-25T20:00:00Z'),
    seenDates: ['2026-12-26'],
  });
  const evaluate = fakeEvaluate();
  const facts = buildFacts({ fullName: FULL, item: ITEM, prev, inputs: { exists: false, api: null, checkedAt: null }, evaluate, config: {}, date: DATE, now: NOW, seenDates: ['2026-12-26', '2026-12-27'] });

  assert.equal(evaluate.calls.length, 0);
  assert.equal(facts.status.exists, false);
  assert.equal(facts.status.installGuideHidden, true);
  assert.match(facts.status.hideReason, /찾을 수 없습니다/);
  assert.equal(facts.status.lastCheckedAt, '2026-12-27T05:42:10+09:00');
  // 이전 사실 유지
  assert.equal(facts.description, prev.description);
  assert.deepEqual(facts.license, prev.license);
  assert.deepEqual(facts.ease, prev.ease);
  assert.deepEqual(facts.readme, prev.readme);
  assert.equal(facts.repoId, 1210670063);
  assert.deepEqual(facts.trending, { firstSeen: '2026-12-26', lastSeen: '2026-12-27', daysSeen: 2, streak: 2 });
  assert.equal(facts.updatedAt, '2026-12-27T05:42:10+09:00');

  // 이전 사실이 없던 저장소가 404 여도 계약의 칸은 모두 있습니다.
  const fresh = buildFacts({ fullName: 'new/repo', item: { description: 'd', language: 'Go', starsTotal: 10, forks: 1 }, inputs: { exists: false, api: null, checkedAt: null }, evaluate, config: {}, date: DATE, now: NOW, seenDates: [DATE] });
  assert.deepEqual(Object.keys(fresh).sort(), Object.keys(prev).sort());
  assert.equal(fresh.ease.level, 'unknown');
  assert.equal(fresh.status.exists, false);
});

function inputsFor(api) {
  return { exists: true, api, apiStale: false, checkedAt: null, readme: { found: true, path: 'README.md', text: README }, tree: [], licenseText: '', rawError: '' };
}

test('조립: 주인이 바뀌면 설치 안내를 숨기고 사유를 적습니다', () => {
  const evaluate = fakeEvaluate();
  const prev = buildFacts({ fullName: FULL, inputs: inputsFor(API), evaluate, config: {}, date: '2026-12-26', now: NOW, seenDates: ['2026-12-26'] });
  assert.equal(prev.status.installGuideHidden, false);

  const moved = { ...API, owner: { ...API.owner, login: 'someone-else' } };
  const facts = buildFacts({ fullName: FULL, prev, inputs: inputsFor(moved), evaluate, config: {}, date: DATE, now: NOW, seenDates: [DATE] });
  assert.equal(facts.status.exists, true);
  assert.equal(facts.status.installGuideHidden, true);
  assert.match(facts.status.hideReason, /주인이 바뀌었습니다\(전: sergebulaev, 지금: someone-else\)/);
  assert.equal(facts.ownerLogin, 'someone-else');

  // 한 번 숨긴 것은 다음 날 주인이 그대로여도 스스로 풀리지 않습니다.
  const nextDay = buildFacts({ fullName: FULL, prev: facts, inputs: inputsFor(moved), evaluate, config: {}, date: '2026-12-28', now: NOW, seenDates: [DATE, '2026-12-28'] });
  assert.equal(nextDay.status.installGuideHidden, true);
  assert.match(nextDay.status.hideReason, /주인이 바뀌었습니다/);
});

test('조립: 저장소 번호(repoId)가 바뀌거나 다른 이름으로 옮겨져도 숨깁니다', () => {
  const evaluate = fakeEvaluate();
  const prev = buildFacts({ fullName: FULL, inputs: inputsFor(API), evaluate, config: {}, date: '2026-12-26', now: NOW, seenDates: ['2026-12-26'] });

  const recreated = buildFacts({ fullName: FULL, prev, inputs: inputsFor({ ...API, id: 999 }), evaluate, config: {}, date: DATE, now: NOW, seenDates: [DATE] });
  assert.equal(recreated.status.installGuideHidden, true);
  assert.match(recreated.status.hideReason, /저장소 번호가 바뀌었습니다/);
  assert.equal(recreated.repoId, 999);

  const renamed = buildFacts({ fullName: FULL, inputs: inputsFor({ ...API, full_name: 'sergebulaev/new-name' }), evaluate, config: {}, date: DATE, now: NOW, seenDates: [DATE] });
  assert.equal(renamed.status.installGuideHidden, true);
  assert.match(renamed.status.hideReason, /다른 이름\(sergebulaev\/new-name\)/);
  assert.equal(renamed.slug, SLUG); // 파일 이름은 처음 이름 그대로

  // 대소문자만 다른 것은 바뀐 것이 아닙니다.
  const sameCase = buildFacts({ fullName: 'SergeBulaev/LinkedIn-Skills', inputs: inputsFor(API), evaluate, config: {}, date: DATE, now: NOW, seenDates: [DATE] });
  assert.equal(sameCase.status.installGuideHidden, false);
});

test('조립: 사라졌던 저장소가 다시 나타나도 설치 안내는 숨긴 채로 둡니다', () => {
  const evaluate = fakeEvaluate();
  const gone = buildFacts({ fullName: FULL, inputs: { exists: false, api: null, checkedAt: null }, evaluate, config: {}, date: '2026-12-26', now: NOW, seenDates: ['2026-12-26'] });
  const back = buildFacts({ fullName: FULL, prev: gone, inputs: inputsFor(API), evaluate, config: {}, date: DATE, now: NOW, seenDates: ['2026-12-26', DATE] });
  assert.equal(back.status.exists, true);
  assert.equal(back.status.installGuideHidden, true);
  assert.match(back.status.hideReason, /다시 나타난 저장소/);
});

test('조립: 저장소 정보를 못 받았으면(한도) 이전 사실에 오늘 Trending 숫자만 반영합니다', () => {
  const evaluate = fakeEvaluate();
  const prev = buildFacts({ fullName: FULL, inputs: inputsFor(API), evaluate, config: {}, date: '2026-12-26', now: NOW, seenDates: ['2026-12-26'] });
  const facts = buildFacts({ fullName: FULL, item: ITEM, prev, inputs: null, evaluate, config: {}, date: DATE, now: NOW, seenDates: ['2026-12-26', DATE] });
  assert.equal(facts.starsTotal, 7290);
  assert.equal(facts.forks, 1120);
  assert.equal(facts.description, 'Trending 설명');
  assert.deepEqual(facts.ease, prev.ease);
  assert.deepEqual(facts.status, prev.status);
  assert.equal(facts.trending.streak, 2);

  // 이전 사실도 없으면 '확인 중'인 빈 사실
  const blank = buildFacts({ fullName: 'new/repo', item: { description: 'd', language: 'Go', starsTotal: 10, forks: 1 }, inputs: null, evaluate, config: {}, date: DATE, now: NOW, seenDates: [DATE] });
  assert.deepEqual(Object.keys(blank), Object.keys(blankFacts('new/repo')));
  assert.equal(blank.ease.level, 'unknown');
  assert.equal(blank.starsTotal, 10);
  assert.equal(blank.status.lastCheckedAt, null);
  assert.equal(blank.license.translateAllowed, false);
});

test('조립: 설명서·파일 확인이 실패했으면 반쪽 자료로 판정하지 않고 이전 판정을 둡니다', async () => {
  const evaluate = fakeEvaluate();
  const prev = buildFacts({ fullName: FULL, inputs: inputsFor(API), evaluate, config: {}, date: '2026-12-26', now: NOW, seenDates: ['2026-12-26'] });
  const gh = fakeGh({ api: { [`/repos/${FULL}`]: { data: { ...API, stargazers_count: 8000 } } }, raw: { 'README.md': README, 'SKILL.md': new GithubHttpError('파일을 받지 못했습니다(429번)', 429) } });
  const inputs = await fetchRepoInputs({ fullName: FULL, gh, readmeDir: tmpDir() });
  assert.match(inputs.rawError, /429/);

  const before = evaluate.calls.length;
  const facts = buildFacts({ fullName: FULL, prev, inputs, evaluate, config: {}, date: DATE, now: NOW, seenDates: [DATE] });
  assert.equal(evaluate.calls.length, before);
  assert.deepEqual(facts.signals, prev.signals);
  assert.deepEqual(facts.readme, prev.readme);
  assert.equal(facts.starsTotal, 8000); // API 로 받은 숫자는 반영
});

test('조립: 판정 결과 모양이 다르면 오류를 던집니다', () => {
  assert.throws(() => buildFacts({ fullName: FULL, inputs: inputsFor(API), evaluate: () => ({ ease: {} }), config: {}, date: DATE, now: NOW, seenDates: [DATE] }), /판정 결과의 모양/);
});

test('배포 파일 이름: 3일 동안 받아 둔 것을 쓰고, 배포가 없으면 빈 목록', async () => {
  const gh = fakeGh({ api: { [`/repos/${FULL}/releases/latest`]: { data: { tag_name: 'v1', assets: [{ name: 'app-setup.exe' }, { name: 'app.dmg' }, { name: 123 }, null] } } } });
  assert.deepEqual(await fetchReleaseNames({ fullName: FULL, gh }), ['app-setup.exe', 'app.dmg']);
  assert.equal(gh.log.get[0].opts.ttlHours, 72);
  assert.deepEqual(await fetchReleaseNames({ fullName: 'no/releases', gh }), []);
});

test('collectFacts: 한 번에 받고 조립합니다. 한도로 배포 파일을 못 받아도 사실은 만듭니다', async () => {
  const gh = fakeGh({
    api: {
      [`/repos/${FULL}`]: { data: API },
      [TREE_PATH]: { data: { tree: [{ path: 'skills/a/SKILL.md', type: 'blob' }], truncated: false } },
      [`/repos/${FULL}/releases/latest`]: new RateLimitError('한도'),
    },
    raw: { 'README.md': README },
  });
  const evaluate = fakeEvaluate();
  const facts = await collectFacts({ fullName: FULL, item: ITEM, gh, evaluate, config: {}, date: DATE, now: NOW, seenDates: [DATE], readmeDir: tmpDir() });
  assert.equal(facts.slug, SLUG);
  assert.deepEqual(evaluate.calls[0].releases, []);
  assert.deepEqual(evaluate.calls[0].tree, ['skills/a/SKILL.md']); // 전체 파일 목록도 판정에 넘깁니다
  assert.equal(facts.ease.level, 'prep');
  assert.deepEqual(gh.log.get.map((g) => g.p), [`/repos/${FULL}`, TREE_PATH, `/repos/${FULL}/releases/latest`]);

  // 한도로 전체 파일 목록을 못 받아도 찔러 본 파일만으로 사실을 만듭니다.
  const limited = fakeGh({ api: { [`/repos/${FULL}`]: { data: API }, [TREE_PATH]: new RateLimitError('한도') }, raw: { 'README.md': README, 'SKILL.md': 'x' } });
  const evaluate2 = fakeEvaluate();
  await collectFacts({ fullName: FULL, gh: limited, evaluate: evaluate2, config: {}, date: DATE, now: NOW, seenDates: [DATE], readmeDir: tmpDir() });
  assert.deepEqual(evaluate2.calls[0].tree, ['SKILL.md']);
});

test('판정 규칙이 아직 없을 때의 대신 함수는 "확인 중"으로 둡니다', () => {
  const r = fallbackEvaluate({ api: API, readme: README, tree: ['SKILL.md'], releases: [] });
  assert.equal(r.ease.level, 'unknown');
  assert.equal(r.ease.candidateReady, false);
  assert.equal(r.signals.hasSkillMd, true);
  assert.equal(r.license.spdx, 'MIT');
  assert.equal(r.license.translateAllowed, false);
});

// ---------- 전체 파일 목록 ----------

test('고르기: 맨 위 파일, 어느 폴더든 SKILL.md, .claude-plugin 안의 파일, 실행되는 파일, scripts 폴더의 스크립트만 남깁니다', () => {
  const picked = pickNotablePaths([
    'README.md',
    'install.sh', // 맨 위 파일은 종류와 상관없이 "맨 위"로 셉니다
    'docs/guide.md',
    'src/index.js',
    'skills/minutes/SKILL.md',
    '.claude/skills/x/skill.md', // 대소문자 무시
    'docs/SKILLS.md', // SKILL.md 가 아님
    '.claude-plugin/plugin.json',
    'plugins/a/.claude-plugin/marketplace.json',
    'plugins/a/.claude-plugin/deep/more.json', // .claude-plugin 바로 아래 파일만
    'bin/tool.EXE',
    'tools/setup.ps1',
    'dist/app.dmg',
    'scripts/run.py',
    'pkg/scripts/build.mjs',
    'scripts/deep/inner.py', // scripts 바로 아래 파일만
    'scripts/notes.md',
  ]);
  // 순서: 맨 위 → SKILL.md → .claude-plugin → 실행되는 파일 → scripts
  assert.deepEqual(picked, [
    'README.md',
    'install.sh',
    'skills/minutes/SKILL.md',
    '.claude/skills/x/skill.md',
    '.claude-plugin/plugin.json',
    'plugins/a/.claude-plugin/marketplace.json',
    'bin/tool.EXE',
    'tools/setup.ps1',
    'dist/app.dmg',
    'scripts/run.py',
    'pkg/scripts/build.mjs',
  ]);
  // 고른 것을 다시 골라도 그대로입니다(줄여서 받아 둔 것을 다시 읽을 때 달라지지 않게).
  assert.deepEqual(pickNotablePaths(picked), picked);
});

test('고르기: 종류마다 상한이 있고(200·100·20·60·40), 너무 긴 경로와 글자가 아닌 것은 뺍니다', () => {
  const many = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
  const paths = [
    ...many(250, (i) => `top-${i}.txt`),
    ...many(130, (i) => `skills/s${i}/SKILL.md`),
    ...many(30, (i) => `p${i}/.claude-plugin/plugin.json`),
    ...many(90, (i) => `bin/run-${i}.sh`),
    ...many(70, (i) => `scripts/job-${i}.py`),
  ];
  const picked = pickNotablePaths(paths);
  const count = (re) => picked.filter((p) => re.test(p)).length;
  assert.equal(count(/^top-/), 200);
  assert.equal(count(/SKILL\.md$/), 100);
  assert.equal(count(/\.claude-plugin\//), 20);
  assert.equal(count(/^bin\//), 60);
  assert.equal(count(/^scripts\//), 40);
  assert.equal(picked.length, 420);
  // 상한은 앞에서부터 채웁니다(뒤의 것이 빠짐).
  assert.ok(picked.includes('top-199.txt'));
  assert.equal(picked.includes('top-200.txt'), false);
  // 한 종류가 넘쳐도 다른 종류의 자리를 빼앗지 않습니다.
  const flooded = pickNotablePaths([...many(5000, (i) => `bin/x-${i}.exe`), 'deep/in/SKILL.md', 'scripts/a.py']);
  assert.equal(flooded.length, 62);
  assert.ok(flooded.includes('deep/in/SKILL.md') && flooded.includes('scripts/a.py'));

  // 300자를 넘는 경로는 뺍니다(300자까지는 둠).
  const long300 = `${'a'.repeat(291)}/SKILL.md`; // 정확히 300자
  const long301 = `${'a'.repeat(292)}/SKILL.md`;
  assert.equal(long300.length, 300);
  assert.deepEqual(pickNotablePaths([long300, long301, `${'b'.repeat(400)}.sh`]), [long300]);
  // 이상한 값이 섞여 있어도 죽지 않습니다.
  assert.deepEqual(pickNotablePaths([null, 5, {}, '', 'SKILL.md', undefined, ['x']]), ['SKILL.md']);
  assert.deepEqual(pickNotablePaths(null), []);
  assert.deepEqual(pickNotablePaths('SKILL.md'), []);
});

test('줄이기: 응답과 같은 모양으로 고른 경로만 남기고, 줄이기 전의 파일 수를 total 에 적습니다', () => {
  const full = {
    sha: 'abc123',
    url: 'https://api.github.com/repos/a/b/git/trees/abc123',
    truncated: false,
    tree: [
      { path: 'README.md', mode: '100644', type: 'blob', sha: '1', size: 10, url: 'u' },
      { path: 'src', mode: '040000', type: 'tree', sha: '2', url: 'u' },
      { path: 'src/index.js', mode: '100644', type: 'blob', sha: '3', size: 10, url: 'u' },
      { path: 'skills/a/SKILL.md', mode: '100644', type: 'blob', sha: '4', size: 10, url: 'u' },
      { path: 'vendor/sub', mode: '160000', type: 'commit', sha: '5' }, // 하위 모듈은 파일이 아님
    ],
  };
  const small = reduceTree(full);
  assert.deepEqual(small, { sha: 'abc123', truncated: false, total: 3, tree: [{ path: 'README.md', type: 'blob' }, { path: 'skills/a/SKILL.md', type: 'blob' }] });
  assert.deepEqual(reduceTree(small).tree, small.tree); // 한 번 더 줄여도 같은 경로
  assert.equal(reduceTree({ ...full, truncated: true }).truncated, true);
  // 모양이 다른 응답은 건드리지 않습니다.
  assert.equal(reduceTree(null), null);
  assert.deepEqual(reduceTree({ message: 'x' }), { message: 'x' });
});

test('전체 파일 목록: API 1회, 72시간 받아 두고, 고른 경로와 전체 수·잘림 여부를 돌려줍니다', async () => {
  const gh = fakeGh({
    api: {
      [TREE_PATH]: {
        data: {
          sha: 's',
          truncated: false,
          tree: [
            { path: 'README.md', type: 'blob' },
            { path: 'docs', type: 'tree' },
            { path: 'docs/guide.md', type: 'blob' },
            { path: 'skills/a/SKILL.md', type: 'blob' },
            { path: 'tools/run.sh', type: 'blob' },
            { path: 5, type: 'blob' },
            null,
          ],
        },
      },
    },
  });
  const t = await fetchTreePaths({ fullName: FULL, branch: 'main', gh });
  assert.deepEqual(t, { paths: ['README.md', 'skills/a/SKILL.md', 'tools/run.sh'], total: 4, truncated: false });
  assert.equal(gh.log.get.length, 1);
  assert.equal(gh.log.get[0].p, TREE_PATH);
  assert.equal(gh.log.get[0].opts.ttlHours, 72);
  assert.equal(gh.log.get[0].opts.staleOk, true);
  assert.equal(gh.log.get[0].opts.reduce, reduceTree);
  assert.equal(gh.log.get[0].opts.reduceTag, TREE_REDUCE_TAG);

  // 가지 이름에 '/' 가 있으면 한 칸으로 넘기고, 가지 이름을 모르면 HEAD 로 묻습니다.
  await fetchTreePaths({ fullName: FULL, branch: 'release/v2', gh });
  await fetchTreePaths({ fullName: FULL, branch: '', gh });
  assert.deepEqual(gh.log.get.slice(1).map((g) => g.p), [`/repos/${FULL}/git/trees/release%2Fv2?recursive=1`, `/repos/${FULL}/git/trees/HEAD?recursive=1`]);
});

test('전체 파일 목록: 못 찾으면(404) null, 잘린 목록은 truncated=true 로 받은 데까지 돌려줍니다', async () => {
  const gone = fakeGh({});
  assert.equal(await fetchTreePaths({ fullName: FULL, branch: 'main', gh: gone }), null);

  const cut = fakeGh({ api: { [TREE_PATH]: { data: { sha: 's', truncated: true, tree: [{ path: 'SKILL.md', type: 'blob' }, { path: 'a/b/install.bat', type: 'blob' }] } } } });
  assert.deepEqual(await fetchTreePaths({ fullName: FULL, branch: 'main', gh: cut }), { paths: ['SKILL.md', 'a/b/install.bat'], total: 2, truncated: true });

  // 줄여서 받아 둔 모양(total 있음)도 똑같이 읽고, 전체 수는 줄이기 전 값을 씁니다.
  const reduced = fakeGh({ api: { [TREE_PATH]: { data: { sha: 's', truncated: true, total: 40325, tree: [{ path: 'SKILL.md', type: 'blob' }] } } } });
  assert.deepEqual(await fetchTreePaths({ fullName: FULL, branch: 'main', gh: reduced }), { paths: ['SKILL.md'], total: 40325, truncated: true });

  // 모양이 다른 답(목록이 없음)은 없는 것으로 칩니다.
  const odd = fakeGh({ api: { [TREE_PATH]: { data: { message: 'weird' } } } });
  assert.equal(await fetchTreePaths({ fullName: FULL, branch: 'main', gh: odd }), null);
  // 빈 목록은 "없음"이 아니라 파일이 0개인 것입니다.
  const empty = fakeGh({ api: { [TREE_PATH]: { data: { sha: 's', truncated: false, tree: [] } } } });
  assert.deepEqual(await fetchTreePaths({ fullName: FULL, branch: 'main', gh: empty }), { paths: [], total: 0, truncated: false });
});

test('전체 파일 목록: 한도 오류는 그대로 올라가고, 빈 저장소(409)는 null, 그 밖의 오류는 그대로 올라갑니다', async () => {
  const limited = fakeGh({ api: { [TREE_PATH]: new RateLimitError('한도') } });
  await assert.rejects(() => fetchTreePaths({ fullName: FULL, branch: 'main', gh: limited }), RateLimitError);

  const emptyRepo = fakeGh({ api: { [TREE_PATH]: new GithubHttpError('GitHub가 409번으로 답했습니다 — Git Repository is empty.', 409) } });
  assert.equal(await fetchTreePaths({ fullName: FULL, branch: 'main', gh: emptyRepo }), null);

  const broken = fakeGh({ api: { [TREE_PATH]: new GithubHttpError('GitHub가 500번 오류로 답했습니다', 500) } });
  await assert.rejects(
    () => fetchTreePaths({ fullName: FULL, branch: 'main', gh: broken }),
    (e) => e instanceof GithubHttpError && e.status === 500,
  );
});

test('전체 파일 목록: 큰 응답을 통째로 받아 두지 않고, 예전에 통째로 받아 둔 파일도 그대로 읽습니다', async () => {
  const cacheDir = tmpDir();
  const url = `https://api.github.com${TREE_PATH}`;
  const cacheFile = path.join(cacheDir, `${crypto.createHash('sha256').update(`${url}\napplication/vnd.github+json`).digest('hex')}.json`);
  const blob = (p) => ({ path: p, mode: '100644', type: 'blob', sha: 'f'.repeat(40), size: 1234, url: `https://api.github.com/repos/${FULL}/git/blobs/${'f'.repeat(40)}` });
  const big = { sha: 'abc', url, truncated: false, tree: [blob('README.md'), blob('skills/a/SKILL.md'), ...Array.from({ length: 3000 }, (_, i) => blob(`src/deep/module-${i}/index.ts`))] };
  const expected = { paths: ['README.md', 'skills/a/SKILL.md'], total: 3002, truncated: false };
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return new Response(JSON.stringify(big), { status: 200, headers: { etag: '"t1"' } });
  };
  const now = () => new Date('2026-12-27T01:00:00Z');

  // 새로 받을 때: 고른 경로만 받아 둡니다.
  const gh = createGithub({ token: '', cacheDir, fetchImpl, now });
  assert.deepEqual(await fetchTreePaths({ fullName: FULL, branch: 'main', gh }), expected);
  assert.equal(calls, 1);
  const saved = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  assert.equal(saved.reduced, TREE_REDUCE_TAG);
  assert.equal(saved.etag, '"t1"');
  assert.deepEqual(saved.data, { sha: 'abc', truncated: false, total: 3002, tree: [{ path: 'README.md', type: 'blob' }, { path: 'skills/a/SKILL.md', type: 'blob' }] });
  assert.ok(fs.statSync(cacheFile).size < 500, '받아 둔 파일이 작아야 합니다');
  assert.ok(JSON.stringify(big).length > 500000);
  // 받아 둔 것을 다시 읽어도 같은 답이고 인터넷에 나가지 않습니다.
  assert.deepEqual(await fetchTreePaths({ fullName: FULL, branch: 'main', gh }), expected);
  assert.equal(calls, 1);

  // 예전 모양: 응답을 통째로 받아 둔 파일(reduced 표시 없음). 그대로 읽히고, 읽을 때 작게 고쳐 씁니다.
  const old = { savedAt: '2026-12-27T09:00:00+09:00', status: 200, etag: '"old"', link: '', data: big };
  fs.writeFileSync(cacheFile, JSON.stringify(old), 'utf8');
  const gh2 = createGithub({ token: '', cacheDir, fetchImpl, now });
  assert.deepEqual(await fetchTreePaths({ fullName: FULL, branch: 'main', gh: gh2 }), expected);
  assert.equal(calls, 1, '받아 둔 것이 기한 안이면 다시 받지 않습니다');
  const shrunk = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  assert.equal(shrunk.reduced, TREE_REDUCE_TAG);
  assert.equal(shrunk.savedAt, old.savedAt); // 받은 시각과 etag 는 그대로
  assert.equal(shrunk.etag, '"old"');
  assert.deepEqual(shrunk.data.tree, saved.data.tree);
  assert.ok(fs.statSync(cacheFile).size < 500);

  // 오프라인에서도 같은 답(기한이 지났어도).
  const later = () => new Date('2027-01-05T01:00:00Z');
  const off = createGithub({ token: '', cacheDir, fetchImpl, now: later, offline: true });
  assert.deepEqual(await fetchTreePaths({ fullName: FULL, branch: 'main', gh: off }), expected);
  assert.equal(calls, 1);
});

test('addTreePaths: 받은 자료의 tree 에 겹치지 않게 더합니다', () => {
  const inputs = { tree: ['SKILL.md', 'LICENSE'] };
  assert.equal(addTreePaths(inputs, { paths: ['README.md', 'SKILL.md', 'a/SKILL.md'], total: 3, truncated: false }), true);
  assert.deepEqual(inputs.tree, ['SKILL.md', 'LICENSE', 'README.md', 'a/SKILL.md']);
  assert.equal(addTreePaths(inputs, null), false);
  assert.equal(addTreePaths(null, { paths: [] }), false);
  assert.deepEqual(inputs.tree, ['SKILL.md', 'LICENSE', 'README.md', 'a/SKILL.md']);
});

// ---------- 오프라인 조립, 옮겨 간 이름 ----------

test('조립(오프라인): 판정만 새로 하고, 받은 시각(updatedAt·readme.fetchedAt)은 지금으로 바꾸지 않습니다', () => {
  const day1 = new Date('2026-12-26T20:42:10Z'); // 한국 시간 12월 27일 05:42:10
  const prev = buildFacts({ fullName: FULL, item: ITEM, inputs: { ...inputsFor(API), checkedAt: '2026-12-27T05:42:00+09:00' }, evaluate: fakeEvaluate(), config: {}, date: DATE, now: day1, seenDates: [DATE] });
  const later = new Date('2026-12-30T03:00:00Z');
  const newRules = () => ({ ...fakeEvaluate()({ tree: [], releases: [] }), ease: { level: 'dev', ruleIds: ['E4-1'], candidateReady: false } });
  // 기한 지난 받아 둔 정보(apiStale)로 다시 조립
  const staleInputs = { ...inputsFor({ ...API, stargazers_count: 7000 }), apiStale: true, checkedAt: '2026-12-27T05:42:00+09:00' };
  const again = buildFacts({ fullName: FULL, item: ITEM, prev, inputs: staleInputs, evaluate: newRules, config: {}, date: DATE, now: later, seenDates: [DATE], offline: true });
  assert.equal(again.ease.level, 'dev');
  assert.deepEqual({ ...again, ease: prev.ease }, prev);
  assert.equal(again.updatedAt, '2026-12-27T05:42:10+09:00');
  assert.equal(again.readme.fetchedAt, '2026-12-27T05:42:10+09:00');
  assert.equal(again.starsTotal, prev.starsTotal); // 같은 날 받은 이전 숫자가 더 새것이라 그대로

  // 오프라인이 아니면(평소 수집) 지금 시각으로 적습니다.
  const online = buildFacts({ fullName: FULL, item: ITEM, prev, inputs: inputsFor(API), evaluate: newRules, config: {}, date: DATE, now: later, seenDates: [DATE] });
  assert.equal(online.updatedAt, '2026-12-30T12:00:00+09:00');
  assert.equal(online.readme.fetchedAt, '2026-12-30T12:00:00+09:00');

  // 설명서 내용이 달라졌으면(받아 둔 것이 더 새것) 받아 둔 시각을 적습니다.
  const changed = { ...staleInputs, readme: { found: true, path: 'README.md', text: `${README}\n추가` } };
  const diff = buildFacts({ fullName: FULL, item: ITEM, prev, inputs: changed, evaluate: newRules, config: {}, date: DATE, now: later, seenDates: [DATE], offline: true });
  assert.equal(diff.readme.fetchedAt, '2026-12-27T05:42:00+09:00');
  assert.notEqual(diff.readme.sha256, prev.readme.sha256);

  // 다른 날 스냅샷으로 다시 만들 때는 그날 Trending 숫자가 더 새것입니다.
  const nextDay = buildFacts({ fullName: FULL, item: { ...ITEM, starsTotal: 7400 }, prev, inputs: staleInputs, evaluate: newRules, config: {}, date: '2026-12-28', now: later, seenDates: [DATE, '2026-12-28'], offline: true });
  assert.equal(nextDay.starsTotal, 7400);
  // 그날 목록에 없는 저장소(item 없음)는 이전 숫자를 둡니다(기한 지난 받아 둔 숫자로 되돌리지 않음).
  const tracked = buildFacts({ fullName: FULL, prev: { ...prev, starsTotal: 7999 }, inputs: staleInputs, evaluate: newRules, config: {}, date: '2026-12-28', now: later, seenDates: [DATE], offline: true });
  assert.equal(tracked.starsTotal, 7999);

  // 받아 둔 것이 없으면(inputs 없음) 이전 사실을 그대로 둡니다. 이전 사실도 없으면 Trending 숫자로 빈 사실을 만듭니다.
  const kept = buildFacts({ fullName: FULL, item: { ...ITEM, starsTotal: 1, description: '다른 설명' }, prev, inputs: null, evaluate: newRules, config: {}, date: DATE, now: later, seenDates: [DATE], offline: true });
  assert.deepEqual(kept, prev);
  const blank = buildFacts({ fullName: 'new/repo', item: { description: 'd', language: 'Go', starsTotal: 10, forks: 1 }, inputs: null, evaluate: newRules, config: {}, date: DATE, now: later, seenDates: [DATE], offline: true });
  assert.equal(blank.starsTotal, 10);
  assert.equal(blank.updatedAt, '2026-12-30T12:00:00+09:00');
});

test('조립: 다른 이름으로 옮겨진 저장소는 지금 이름을 status.movedTo 에 적고, 운영자가 받아들인 이름이면 다시 숨기지 않습니다', () => {
  const evaluate = fakeEvaluate();
  const prev = buildFacts({ fullName: FULL, inputs: inputsFor(API), evaluate, config: {}, date: '2026-12-26', now: NOW, seenDates: ['2026-12-26'] });
  // 옮겨지지 않은 저장소의 status 는 계약 2.2 의 네 칸뿐입니다.
  assert.deepEqual(Object.keys(prev.status), ['exists', 'lastCheckedAt', 'installGuideHidden', 'hideReason']);

  const movedApi = { ...API, full_name: 'sergebulaev/new-name' };
  const moved = buildFacts({ fullName: FULL, prev, inputs: inputsFor(movedApi), evaluate, config: {}, date: DATE, now: NOW, seenDates: [DATE] });
  assert.equal(moved.status.installGuideHidden, true);
  assert.equal(moved.status.movedTo, 'sergebulaev/new-name');
  assert.equal('acceptedFullName' in moved.status, false);

  // 운영자가 확인하고 풀었습니다(unhide.mjs 가 하는 일): 숨김을 끄고, 옮겨 간 이름을 받아들인 이름으로 적음
  const accepted = { ...moved, status: { ...moved.status, installGuideHidden: false, hideReason: '', acceptedFullName: 'sergebulaev/new-name' } };
  const next = buildFacts({ fullName: FULL, prev: accepted, inputs: inputsFor(movedApi), evaluate, config: {}, date: '2026-12-28', now: NOW, seenDates: [DATE, '2026-12-28'] });
  assert.equal(next.status.installGuideHidden, false);
  assert.equal(next.status.hideReason, '');
  assert.equal(next.status.acceptedFullName, 'sergebulaev/new-name'); // 다음 날로 이어 갑니다
  assert.equal(next.status.movedTo, 'sergebulaev/new-name');
  // 대소문자만 다르게 와도 같은 이름입니다.
  const sameCase = buildFacts({ fullName: FULL, prev: accepted, inputs: inputsFor({ ...API, full_name: 'SergeBulaev/New-Name' }), evaluate, config: {}, date: '2026-12-28', now: NOW, seenDates: [DATE] });
  assert.equal(sameCase.status.installGuideHidden, false);

  // 또 다른 이름으로 옮겨지면 다시 숨깁니다.
  const third = buildFacts({ fullName: FULL, prev: next, inputs: inputsFor({ ...API, full_name: 'someone/third-name' }), evaluate, config: {}, date: '2026-12-29', now: NOW, seenDates: [DATE] });
  assert.equal(third.status.installGuideHidden, true);
  assert.match(third.status.hideReason, /다른 이름\(someone\/third-name\)/);
  assert.equal(third.status.movedTo, 'someone/third-name');
  assert.equal(third.status.acceptedFullName, 'sergebulaev/new-name');

  // 이름 모양이 아닌 값은 movedTo 에 적지 않습니다(숨기기는 합니다).
  const odd = buildFacts({ fullName: FULL, prev, inputs: inputsFor({ ...API, full_name: '<script>alert(1)</script>' }), evaluate, config: {}, date: DATE, now: NOW, seenDates: [DATE] });
  assert.equal(odd.status.installGuideHidden, true);
  assert.equal('movedTo' in odd.status, false);

  // 저장소가 사라져도 받아들인 이름은 지우지 않습니다.
  const gone = buildFacts({ fullName: FULL, prev: next, inputs: { exists: false, api: null, checkedAt: null }, evaluate, config: {}, date: '2026-12-29', now: NOW, seenDates: [DATE] });
  assert.equal(gone.status.exists, false);
  assert.equal(gone.status.acceptedFullName, 'sergebulaev/new-name');
  assert.equal('movedTo' in gone.status, false);
});
