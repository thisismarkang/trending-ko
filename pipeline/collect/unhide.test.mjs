// 숨긴 설치 안내 풀기(unhide.mjs) 시험. 임시 폴더만 쓰고, 인터넷과 실제 data/ 를 건드리지 않습니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeTmp } from './tmpdir.mjs';
import { DIR, ROOT } from '../lib/paths.mjs';
import { readJson, readText, writeJson } from '../lib/io.mjs';
import { buildFacts } from './facts.mjs';
import { main, unhideFacts, toSlugArg } from './unhide.mjs';

const API = readJson(path.join(DIR.fixtures, 'api-repo-linkedin-skills.json'));
const FULL = 'sergebulaev/linkedin-skills';
const SLUG = 'sergebulaev--linkedin-skills';
const NOW = new Date('2026-12-26T20:42:10Z');
const README = '# LinkedIn Skills\n';

const evaluate = () => ({
  signals: { kind: 'claude-skill' },
  ease: { level: 'prep', ruleIds: ['E2-1'], candidateReady: true },
  prerequisites: [],
  checks: [],
  license: { spdx: 'MIT', name: 'MIT License', translateAllowed: true, reason: '', plain: '' },
});
const inputsFor = (api) => ({ exists: true, api, apiStale: false, checkedAt: null, readme: { found: true, path: 'README.md', text: README }, tree: [], licenseText: '', rawError: '' });
/** 수집이 하루치 사실을 만드는 것을 흉내 냅니다. */
const collect = (prev, api, date) => buildFacts({ fullName: FULL, prev, inputs: inputsFor(api), evaluate, config: {}, date, now: NOW, seenDates: [date] });
const gone = (prev, date) => buildFacts({ fullName: FULL, prev, inputs: { exists: false, api: null, checkedAt: null }, evaluate, config: {}, date, now: NOW, seenDates: [date] });

function setup(facts) {
  const repos = path.join(makeTmp('trending-ko-unhide-'), 'data', 'repos');
  if (facts) writeJson(path.join(repos, `${SLUG}.json`), facts);
  const lines = { out: [], err: [] };
  return { repos, file: path.join(repos, `${SLUG}.json`), lines, deps: { dirs: { repos }, log: (l) => lines.out.push(l), logError: (l) => lines.err.push(l) } };
}

test('slug 읽기: slug 그대로, 저장소 이름(Owner/Repo)이면 slug 로 바꾸고, 이상한 값은 받지 않습니다', () => {
  assert.equal(toSlugArg(SLUG), SLUG);
  assert.equal(toSlugArg('SergeBulaev/LinkedIn-Skills'), SLUG);
  assert.equal(toSlugArg('  Sergebulaev--Linkedin-Skills '), SLUG);
  assert.equal(toSlugArg('../secret'), null);
  assert.equal(toSlugArg('no-separator'), null);
  assert.equal(toSlugArg(''), null);
  assert.equal(toSlugArg(undefined), null);
});

test('주인이 바뀌어 숨겨진 저장소: 풀면 숨김과 사유가 지워지고, 다음 수집에서 다시 숨겨지지 않습니다', async () => {
  const day1 = collect(null, API, '2026-12-25');
  const day2 = collect(day1, { ...API, owner: { ...API.owner, login: 'new-owner' } }, '2026-12-26');
  assert.equal(day2.status.installGuideHidden, true);
  assert.match(day2.status.hideReason, /주인이 바뀌었습니다/);

  const t = setup(day2);
  const result = await main([SLUG], t.deps);
  assert.equal(result.ok, true, result.summary);
  assert.equal(result.changed, true);
  assert.match(result.summary, /sergebulaev--linkedin-skills 의 설치 안내를 다시 보이게 했습니다/);
  assert.match(result.summary, /풀기 전 사유: 저장소 주인이 바뀌었습니다\(전: sergebulaev, 지금: new-owner\)/);
  assert.match(result.summary, /다시 잡은 기준 — 주인: new-owner, 저장소 번호: 1210670063, 이름: sergebulaev\/linkedin-skills\./);
  assert.match(result.summary, /다음 빌드부터 반영됩니다/);
  assert.deepEqual(t.lines.out, [result.summary]);
  assert.equal(t.lines.err.length, 0);

  const saved = readJson(t.file);
  assert.deepEqual(saved.status, { ...day2.status, installGuideHidden: false, hideReason: '' });
  // status 말고는 아무것도 바뀌지 않습니다(updatedAt 포함). 기준이 되는 주인·번호는 지금 값 그대로입니다.
  assert.deepEqual({ ...saved, status: day2.status }, day2);
  assert.equal(saved.ownerLogin, 'new-owner');
  assert.equal(saved.updatedAt, day2.updatedAt);
  assert.ok(readText(t.file).endsWith('}\n'));
  assert.deepEqual(fs.readdirSync(t.repos), [`${SLUG}.json`]); // 임시 파일이 남지 않습니다

  // 다음 수집: 주인이 그대로면 숨기지 않고, 또 바뀌면 다시 숨깁니다.
  const day3 = collect(saved, { ...API, owner: { ...API.owner, login: 'new-owner' } }, '2026-12-27');
  assert.equal(day3.status.installGuideHidden, false);
  assert.equal(day3.status.hideReason, '');
  const day4 = collect(day3, { ...API, owner: { ...API.owner, login: 'third-owner' } }, '2026-12-28');
  assert.equal(day4.status.installGuideHidden, true);
  assert.match(day4.status.hideReason, /전: new-owner, 지금: third-owner/);
});

test('저장소 번호가 바뀌었거나, 사라졌다가 다시 나타나 숨겨진 저장소도 풀 수 있고 다시 숨겨지지 않습니다', async () => {
  const day1 = collect(null, API, '2026-12-25');
  const recreated = collect(day1, { ...API, id: 999 }, '2026-12-26');
  assert.match(recreated.status.hideReason, /저장소 번호가 바뀌었습니다/);
  const a = unhideFacts(recreated);
  assert.equal(a.changed, true);
  assert.deepEqual(a.baseline, { ownerLogin: 'sergebulaev', repoId: 999, fullName: FULL });
  assert.equal(collect(a.facts, { ...API, id: 999 }, '2026-12-27').status.installGuideHidden, false);
  assert.equal(recreated.status.installGuideHidden, true); // 넘겨준 값은 고치지 않습니다

  const back = collect(gone(day1, '2026-12-26'), API, '2026-12-27');
  assert.match(back.status.hideReason, /다시 나타난 저장소/);
  const b = unhideFacts(back);
  assert.equal(b.changed, true);
  assert.equal(collect(b.facts, API, '2026-12-28').status.installGuideHidden, false);
});

test('다른 이름으로 옮겨진 저장소: 옮겨 간 이름을 받아들인 이름으로 적어, 같은 이름 때문에 다시 숨겨지지 않게 합니다', async () => {
  const day1 = collect(null, API, '2026-12-25');
  // 다른 계정으로 통째로 옮겨지면 주인과 이름이 같이 바뀝니다.
  const movedApi = { ...API, full_name: 'new-owner/linkedin-skills', owner: { ...API.owner, login: 'new-owner' } };
  const day2 = collect(day1, movedApi, '2026-12-26');
  const day3 = collect(day2, movedApi, '2026-12-27');
  assert.equal(day3.status.installGuideHidden, true);
  assert.match(day3.status.hideReason, /다른 이름\(new-owner\/linkedin-skills\)으로 옮겨졌습니다/);
  assert.equal(day3.status.movedTo, 'new-owner/linkedin-skills');

  const t = setup(day3);
  const result = await main([FULL], t.deps); // 저장소 이름으로 적어도 됩니다
  assert.equal(result.ok, true, result.summary);
  assert.match(result.summary, /다시 잡은 기준 — 주인: new-owner, 저장소 번호: 1210670063, 이름: new-owner\/linkedin-skills\./);
  const saved = readJson(t.file);
  assert.deepEqual(saved.status, { ...day3.status, installGuideHidden: false, hideReason: '', acceptedFullName: 'new-owner/linkedin-skills' });
  assert.equal(saved.fullName, FULL); // 따라가던 이름과 파일 이름은 그대로

  // 다음 수집에서도 풀린 채로 있습니다(이 칸이 없으면 이름이 다르다는 이유로 매번 다시 숨겨집니다).
  const day4 = collect(saved, movedApi, '2026-12-28');
  assert.equal(day4.status.installGuideHidden, false);
  assert.equal(day4.status.acceptedFullName, 'new-owner/linkedin-skills');
  // 또 다른 이름으로 옮겨지면 다시 숨깁니다.
  const day5 = collect(day4, { ...movedApi, full_name: 'new-owner/renamed-again' }, '2026-12-29');
  assert.equal(day5.status.installGuideHidden, true);
  assert.match(day5.status.hideReason, /다른 이름\(new-owner\/renamed-again\)/);
});

test('풀 수 없는 경우: 지금 찾을 수 없는 저장소, 추적하지 않는 저장소, 이상한 입력 — 파일을 건드리지 않고 실패합니다', async () => {
  const missing = gone(collect(null, API, '2026-12-25'), '2026-12-26');
  assert.deepEqual(unhideFacts(missing), { changed: false, why: 'gone' });
  const t = setup(missing);
  const before = readText(t.file);
  const r = await main([SLUG], t.deps);
  assert.equal(r.ok, false);
  assert.match(r.summary, /설치 안내를 풀지 못했습니다: sergebulaev--linkedin-skills 은\(는\) 지금 찾을 수 없는 저장소라 풀 수 없습니다/);
  assert.equal(readText(t.file), before);
  assert.deepEqual(t.lines.err, [r.summary]);

  const none = await main(['nobody--nothing'], t.deps);
  assert.equal(none.ok, false);
  assert.match(none.summary, /추적 중인 저장소가 아닙니다/);

  for (const argv of [[], [SLUG, 'other--repo'], ['../../etc/passwd'], ['not a slug']]) {
    const bad = await main(argv, t.deps);
    assert.equal(bad.ok, false, JSON.stringify(argv));
    assert.match(bad.summary, /slug/);
  }
  const opt = await main([SLUG, '--force'], t.deps);
  assert.equal(opt.ok, false);
  assert.match(opt.summary, /모르는 옵션입니다: --force/);

  fs.writeFileSync(t.file, '{ broken', 'utf8');
  const broken = await main([SLUG], t.deps);
  assert.equal(broken.ok, false);
  assert.match(broken.summary, /깨져 있어/);
  assert.equal(readText(t.file), '{ broken');
  assert.deepEqual(fs.readdirSync(t.repos), [`${SLUG}.json`]);
});

test('숨겨져 있지 않으면 아무것도 바꾸지 않고 성공으로 끝냅니다', async () => {
  const day1 = collect(null, API, '2026-12-25');
  assert.deepEqual(unhideFacts(day1), { changed: false, why: 'not-hidden' });
  const t = setup(day1);
  const before = readText(t.file);
  const mtime = fs.statSync(t.file).mtimeMs;
  const r = await main([SLUG], t.deps);
  assert.equal(r.ok, true);
  assert.equal(r.changed, false);
  assert.match(r.summary, /숨겨져 있지 않습니다\. 바꾼 것이 없습니다/);
  assert.equal(readText(t.file), before);
  assert.equal(fs.statSync(t.file).mtimeMs, mtime);
});

test('직접 실행: slug 없이 돌리면 쓰는 법을 알려 주고 종료 코드 1(실제 data/ 는 건드리지 않음)', () => {
  const script = path.join(ROOT, 'pipeline', 'collect', 'unhide.mjs');
  const r = spawnSync(process.execPath, [script], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /설치 안내를 풀지 못했습니다: 저장소 하나의 slug 를 적어 주세요/);
  const bad = spawnSync(process.execPath, [script, 'not a slug'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /slug 모양이 아닙니다/);
});
