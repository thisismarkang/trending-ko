// 대상 고르기 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { selectTargets, autoRejectedPath, inputKey, loadBlocked } from './select.mjs';
import { makeTmp, seedRepo, snapshotOf, writeJson } from './testkit.mjs';

const README = '# T\n\nA small tool for office work.\n';

function setup() {
  const tmp = makeTmp();
  const items = [
    seedRepo(tmp, { fullName: 'a/dev-lib', readme: README, level: 'dev', starsToday: 900, rank: 1 }),
    seedRepo(tmp, { fullName: 'b/easy-small', readme: README, level: 'prep', starsToday: 100, rank: 2 }),
    seedRepo(tmp, { fullName: 'c/easy-big', readme: README, level: 'paste', starsToday: 500, rank: 3 }),
    seedRepo(tmp, { fullName: 'd/unknown', readme: README, level: 'unknown', starsToday: 950, rank: 4 }),
    seedRepo(tmp, { fullName: 'e/no-facts', readme: README, withFacts: false, starsToday: 990, rank: 5 }),
  ];
  return { tmp, snapshot: snapshotOf(items) };
}
const pick = (tmp, snapshot, extra = {}) => selectTargets({ snapshot, limit: 10, dirs: tmp.dirs, jobsDir: tmp.jobsDir, ...extra });

test('쉬운 정도가 dev·unknown 이 아닌 것 먼저, 그다음 오늘 늘어난 별 순', () => {
  const { tmp, snapshot } = setup();
  try {
    const { targets } = pick(tmp, snapshot);
    assert.deepEqual(targets.map((t) => t.slug), ['c--easy-big', 'b--easy-small', 'e--no-facts', 'd--unknown', 'a--dev-lib']);
    assert.equal(targets[0].fullName, 'c/easy-big');
    assert.equal(targets[0].readme, README);
    assert.equal(targets[2].repo, null, '저장소 사실이 없으면 확인 중으로 칩니다');
  } finally {
    tmp.cleanup();
  }
});

test('limit 개수만 고르고 나머지는 미룹니다', () => {
  const { tmp, snapshot } = setup();
  try {
    const { targets, skipped } = pick(tmp, snapshot, { limit: 2 });
    assert.deepEqual(targets.map((t) => t.slug), ['c--easy-big', 'b--easy-small']);
    assert.equal(skipped.filter((s) => /미뤘습니다/.test(s.reason)).length, 3);
    assert.equal(pick(tmp, snapshot, { limit: 0 }).targets.length, 0);
  } finally {
    tmp.cleanup();
  }
});

test('승인된 글·초안·버린 기록이 있거나 설명서가 없으면 건너뜁니다', () => {
  const { tmp, snapshot } = setup();
  try {
    writeJson(path.join(tmp.dirs.tools, 'c--easy-big.json'), { slug: 'c--easy-big' });
    writeJson(path.join(tmp.dirs.drafts, 'b--easy-small.json'), { slug: 'b--easy-small' });
    writeJson(path.join(tmp.dirs.rejected, 'd--unknown.json'), { slug: 'd--unknown', reason: '광고성' });
    snapshot.items.push({ rank: 6, slug: 'f--no-readme', fullName: 'f/no-readme', description: '', language: '', starsTotal: 1, forks: 0, starsToday: 5 });
    const { targets, skipped } = pick(tmp, snapshot);
    assert.deepEqual(targets.map((t) => t.slug), ['e--no-facts', 'a--dev-lib']);
    const why = Object.fromEntries(skipped.map((s) => [s.slug, s.reason]));
    assert.match(why['c--easy-big'], /승인된 글/);
    assert.match(why['b--easy-small'], /이미 초안/);
    assert.match(why['d--unknown'], /버린 기록/);
    assert.match(why['f--no-readme'], /설명서가 없습니다/);
  } finally {
    tmp.cleanup();
  }
});

test('같은 설명서로 프로그램이 이미 버린 것은 건너뛰고, 설명서가 바뀌면 다시 고릅니다', () => {
  const { tmp, snapshot } = setup();
  try {
    writeJson(autoRejectedPath(tmp.jobsDir, 'c--easy-big'), { slug: 'c--easy-big', inputKey: inputKey(README) });
    writeJson(autoRejectedPath(tmp.jobsDir, 'b--easy-small'), { slug: 'b--easy-small', inputKey: inputKey('다른 설명서') });
    let slugs = pick(tmp, snapshot).targets.map((t) => t.slug);
    assert.equal(slugs.includes('c--easy-big'), false);
    assert.equal(slugs.includes('b--easy-small'), true);
    slugs = pick(tmp, snapshot, { skipAutoRejected: false }).targets.map((t) => t.slug);
    assert.equal(slugs.includes('c--easy-big'), true, '파일 방식은 답을 고쳐 다시 돌릴 수 있어야 합니다');
    slugs = pick(tmp, snapshot, { force: true }).targets.map((t) => t.slug);
    assert.equal(slugs.includes('c--easy-big'), true);
  } finally {
    tmp.cleanup();
  }
});

test('--slug 로 지정하면 그것만 보고, --force 여도 승인된 글은 건드리지 않습니다', () => {
  const { tmp, snapshot } = setup();
  try {
    writeJson(path.join(tmp.dirs.drafts, 'b--easy-small.json'), { slug: 'b--easy-small' });
    writeJson(path.join(tmp.dirs.tools, 'c--easy-big.json'), { slug: 'c--easy-big' });
    const a = pick(tmp, snapshot, { slugs: ['b--easy-small', 'a--dev-lib', '../bad', 'z--missing'] });
    assert.deepEqual(a.targets.map((t) => t.slug), ['a--dev-lib']);
    assert.equal(a.skipped.length, 3);
    const b = pick(tmp, snapshot, { slugs: ['b--easy-small', 'c--easy-big'], force: true });
    assert.deepEqual(b.targets.map((t) => t.slug), ['b--easy-small']);
    // 스냅샷에 없어도 저장소 사실이 있으면 고를 수 있습니다
    const c = pick(tmp, snapshotOf([]), { slugs: ['a--dev-lib', 'e--no-facts'] });
    assert.deepEqual(c.targets.map((t) => t.slug), ['a--dev-lib']);
  } finally {
    tmp.cleanup();
  }
});

test('config/blocked.json: all 은 --force 여도 빼고, translation 은 번역만 하지 않습니다', () => {
  const { tmp, snapshot } = setup();
  try {
    assert.equal(loadBlocked(tmp.dirs).size, 0, '파일이 없으면 막는 것도 없습니다');
    assert.ok(pick(tmp, snapshot).targets.every((t) => t.noTranslate === false));
    const file = path.join(tmp.dirs.config, 'blocked.json');
    writeJson(file, { repos: [{ slug: 'c--easy-big', scope: 'all', reason: '원저작자 요청', since: '2026-12-27' }, { slug: 'b--easy-small', scope: 'translation', reason: '', since: '2026-12-27' }] });
    for (const extra of [{}, { force: true }, { slugs: ['c--easy-big', 'b--easy-small'], force: true }]) {
      const { targets, skipped } = pick(tmp, snapshot, extra);
      assert.ok(!targets.some((t) => t.slug === 'c--easy-big'));
      assert.equal(targets.find((t) => t.slug === 'b--easy-small').noTranslate, true);
      assert.match(skipped.find((s) => s.slug === 'c--easy-big').reason, /blocked\.json/);
    }
    // 잘못 적은 파일은 조용히 넘기지 않습니다
    for (const bad of ['{ "repos": [', '{}', '{"repos":[{"slug":"Owner/Repo","scope":"all"}]}', '{"repos":[{"slug":"a--b","scope":"everything"}]}', '{"repos":[null]}']) {
      fs.writeFileSync(file, bad);
      assert.throws(() => pick(tmp, snapshot), /blocked\.json/, bad);
    }
  } finally {
    tmp.cleanup();
  }
});

test('스냅샷이 비어 있으면 대상도 없습니다', () => {
  const tmp = makeTmp();
  try {
    assert.deepEqual(pick(tmp, snapshotOf([])).targets, []);
    assert.deepEqual(pick(tmp, null).targets, []);
  } finally {
    tmp.cleanup();
  }
});
