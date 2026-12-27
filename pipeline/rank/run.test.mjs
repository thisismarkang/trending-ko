// 순위 실행 파일(run.mjs) 시험. 임시 폴더만 쓰고 실제 data/ 는 건드리지 않습니다.
// 돌리는 법: node --test "pipeline/rank/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { main, runRank } from './run.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATE = '2026-12-27';
const NOW = new Date('2026-12-27T01:00:00Z'); // 한국 시간 12월 27일 오전 10시

/** 임시 자료 폴더를 만들고, 시험이 끝나면 지웁니다. */
function tempDirs(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trending-ko-rank-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = {
    root,
    config: path.join(root, 'config'),
    snapshots: path.join(root, 'data', 'snapshots'),
    repos: path.join(root, 'data', 'repos'),
    stars: path.join(root, 'data', 'stars'),
    rankings: path.join(root, 'data', 'rankings'),
  };
  return dir;
}

function put(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

/** 저장소 둘(aa--one, bb--two)이 있는 작은 자료를 임시 폴더에 넣습니다. */
function seed(dir, date = DATE) {
  put(path.join(dir.snapshots, `${date}.json`), {
    date,
    collectedAt: `${date}T05:41:12+09:00`,
    source: 'https://github.com/trending',
    items: [
      { rank: 1, slug: 'bb--two', fullName: 'bb/two', description: '', language: '', starsTotal: 900, forks: 1, starsToday: 80 },
      { rank: 2, slug: 'aa--one', fullName: 'aa/one', description: '', language: '', starsTotal: 500, forks: 1, starsToday: 12 },
    ],
  });
  const weekAgo = new Date(Date.parse(`${date}T00:00:00Z`) - 7 * 86400000).toISOString().slice(0, 10);
  put(path.join(dir.repos, 'aa--one.json'), { slug: 'aa--one', fullName: 'aa/one', createdAt: '2020-01-01T00:00:00Z', starsTotal: 500, trending: { streak: 2 } });
  put(path.join(dir.repos, 'bb--two.json'), { slug: 'bb--two', fullName: 'bb/two', createdAt: '2020-01-01T00:00:00Z', starsTotal: 900, trending: { streak: 1 } });
  put(path.join(dir.stars, 'aa--one.json'), { slug: 'aa--one', daily: { [weekAgo]: 300, [date]: 500 }, history: { source: 'none' } });
  put(path.join(dir.stars, 'bb--two.json'), { slug: 'bb--two', daily: { [weekAgo]: 850, [date]: 900 }, history: { source: 'none' } });
}

const quiet = (dir) => {
  const lines = { out: [], err: [] };
  return { deps: { dir, now: NOW, out: (s) => lines.out.push(s), err: (s) => lines.err.push(s) }, lines };
};

test('실행: latest.json 과 날짜별 사본을 같은 내용으로 씁니다', async (t) => {
  const dir = tempDirs(t);
  seed(dir);
  const { deps, lines } = quiet(dir);
  const result = await main([`--date=${DATE}`], deps);
  assert.equal(result.ok, true);
  assert.match(result.summary, /2026-12-27 순위: 오늘 2개, 이번 주 2개/);
  assert.match(result.summary, /추적 저장소 2개/);
  assert.equal(lines.err.length, 0);
  assert.match(lines.out[0], /순위 계산을 마쳤습니다/);

  const latestText = fs.readFileSync(path.join(dir.rankings, 'latest.json'), 'utf8');
  const datedText = fs.readFileSync(path.join(dir.rankings, `${DATE}.json`), 'utf8');
  assert.equal(latestText, datedText);
  assert.ok(latestText.endsWith('}\n'));
  // 임시 파일이 남지 않습니다
  assert.deepEqual(fs.readdirSync(dir.rankings).sort(), [`${DATE}.json`, 'latest.json']);

  const r = JSON.parse(latestText);
  assert.equal(r.date, DATE);
  assert.equal(r.generatedAt, '2026-12-27T10:00:00+09:00');
  assert.equal(r.trackedCount, 2);
  assert.deepEqual(r.periods.today.items.map((i) => [i.slug, i.gain, i.streakDays]), [['bb--two', 80, 1], ['aa--one', 12, 2]]);
  assert.deepEqual(r.periods.week.items.map((i) => [i.slug, i.gain]), [['aa--one', 200], ['bb--two', 50]]);
  assert.equal(r.periods.week.coverage, 'full');
  // 전날 파일이 없으므로 변동은 표시하지 않습니다
  assert.deepEqual(r.periods.week.items.map((i) => [i.prevRank, i.move]), [[null, 'same'], [null, 'same']]);
});

test('실행: 전날 순위 파일이 있으면 변동과 연속 일수를 이어 갑니다', async (t) => {
  const dir = tempDirs(t);
  seed(dir);
  put(path.join(dir.rankings, '2026-12-26.json'), {
    date: '2026-12-26', generatedAt: 'x', trackedCount: 2,
    periods: { week: { label: '이번 주', from: '2026-12-19', to: '2026-12-26', basis: 'star-gain', coverage: 'full', note: '', items: [
      { rank: 1, slug: 'bb--two', gain: 70, prevRank: null, move: 'same', moveBy: 0, streakDays: 3 },
    ] } },
  });
  const { deps } = quiet(dir);
  assert.equal((await main([`--date=${DATE}`], deps)).ok, true);
  const week = read(path.join(dir.rankings, 'latest.json')).periods.week;
  assert.deepEqual(week.items, [
    { rank: 1, slug: 'aa--one', gain: 200, prevRank: null, move: 'new', moveBy: 0, streakDays: 1 },
    { rank: 2, slug: 'bb--two', gain: 50, prevRank: 1, move: 'down', moveBy: 1, streakDays: 4 },
  ]);
});

test('실행: 스냅샷이 없으면 한국어 오류와 ok false, 아무 파일도 쓰지 않습니다', async (t) => {
  const dir = tempDirs(t);
  seed(dir);
  const { deps, lines } = quiet(dir);
  const result = await main(['--date=2026-12-25'], deps);
  assert.equal(result.ok, false);
  assert.match(result.summary, /2026-12-25 스냅샷이 없습니다/);
  assert.match(lines.err[0], /스냅샷이 없습니다/);
  assert.equal(fs.existsSync(dir.rankings), false);
});

test('실행: 날짜를 주지 않으면 오늘(한국 날짜)로 계산합니다', async (t) => {
  const dir = tempDirs(t);
  seed(dir);
  const { deps } = quiet(dir);
  const result = await main([], deps); // NOW 는 한국 시간 12월 27일
  assert.equal(result.ok, true);
  assert.equal(read(path.join(dir.rankings, 'latest.json')).date, DATE);
  // UTC 로는 아직 12월 26일인 시각에도 한국 날짜를 씁니다
  const early = await main([], { ...deps, now: new Date('2026-12-26T20:41:00Z') });
  assert.equal(early.ok, true);
});

test('실행: 틀린 날짜는 오류, 모르는 옵션(수집용 옵션)은 그냥 지나칩니다', async (t) => {
  const dir = tempDirs(t);
  seed(dir);
  const { deps } = quiet(dir);
  const bad = await main(['--date=2026-02-30'], deps);
  assert.equal(bad.ok, false);
  assert.match(bad.summary, /날짜는/);
  const ok = await main(['--force', '--max-api=10', '--no-history', `--date=${DATE}`, '--from-file=x.html'], deps);
  assert.equal(ok.ok, true);
});

test('실행: 깨진 스냅샷이면 실패하고 이미 있던 순위 파일은 그대로 둡니다', async (t) => {
  const dir = tempDirs(t);
  seed(dir);
  const { deps } = quiet(dir);
  assert.equal((await main([`--date=${DATE}`], deps)).ok, true);
  const before = fs.readFileSync(path.join(dir.rankings, 'latest.json'), 'utf8');
  put(path.join(dir.snapshots, `${DATE}.json`), '{ "date": "2026-12-27", "items": [');
  const result = await main([`--date=${DATE}`], deps);
  assert.equal(result.ok, false);
  assert.match(result.summary, /깨져/);
  assert.equal(fs.readFileSync(path.join(dir.rankings, 'latest.json'), 'utf8'), before);
});

test('실행: 깨진 저장소 파일 하나는 건너뛰고 나머지로 계산합니다', async (t) => {
  const dir = tempDirs(t);
  seed(dir);
  put(path.join(dir.repos, 'cc--broken.json'), '{ not json');
  put(path.join(dir.repos, 'Not A Slug.json'), { slug: 'x' });
  const { deps, lines } = quiet(dir);
  const result = await main([`--date=${DATE}`], deps);
  assert.equal(result.ok, true);
  assert.equal(read(path.join(dir.rankings, 'latest.json')).trackedCount, 2);
  assert.ok(lines.out.some((s) => /cc--broken\.json/.test(s)));
});

test('실행: 기록이 모자라 빠진 추적 저장소가 있으면 그 기간을 "일부 자료"로 적습니다', async (t) => {
  const dir = tempDirs(t);
  seed(dir);
  // 오늘 처음 더한 저장소: 별 기록이 오늘 하루치뿐이라 7일 순위를 계산할 수 없습니다.
  put(path.join(dir.repos, 'cc--new.json'), { slug: 'cc--new', fullName: 'cc/new', createdAt: '2020-01-01T00:00:00Z', starsTotal: 70 });
  put(path.join(dir.stars, 'cc--new.json'), { slug: 'cc--new', daily: { [DATE]: 70 }, history: { source: 'none' } });
  const { deps } = quiet(dir);
  const result = await main([`--date=${DATE}`], deps);
  assert.equal(result.ok, true);
  assert.match(result.summary, /이번 주 2개\(일부 자료\)/);
  assert.match(result.summary, /추적 저장소 3개/);
  const week = read(path.join(dir.rankings, 'latest.json')).periods.week;
  assert.equal(week.coverage, 'partial');
  assert.equal(week.note, '추적하는 3개 중 1개는 기록이 모자라 빠졌습니다.');
  assert.deepEqual(week.items.map((i) => i.slug), ['aa--one', 'bb--two']);
});

test('실행: 지난 날짜를 다시 계산해도 더 새로운 latest.json 은 덮어쓰지 않습니다', async (t) => {
  const dir = tempDirs(t);
  seed(dir, DATE);
  seed(dir, '2026-12-20');
  const { deps, lines } = quiet(dir);
  assert.equal((await main([`--date=${DATE}`], deps)).ok, true);
  assert.equal((await main(['--date=2026-12-20'], deps)).ok, true);
  assert.equal(read(path.join(dir.rankings, 'latest.json')).date, DATE);
  assert.equal(read(path.join(dir.rankings, '2026-12-20.json')).date, '2026-12-20');
  assert.ok(lines.out.some((s) => /latest\.json 은 더 새로운 날짜/.test(s)));
});

test('실행: 남기는 개수는 50개, 화면용 개수(rankTop)가 더 크면 그만큼', (t) => {
  const dir = tempDirs(t);
  seed(dir);
  for (let i = 1; i <= 58; i++) {
    const slug = `own--r${String(i).padStart(2, '0')}`;
    put(path.join(dir.repos, `${slug}.json`), { slug, createdAt: '2020-01-01T00:00:00Z', starsTotal: 100 });
    put(path.join(dir.stars, `${slug}.json`), { slug, daily: { '2026-12-20': 100 - i, [DATE]: 100 }, history: { source: 'none' } });
  }
  assert.equal(runRank({ date: DATE, dir, now: NOW }).rankings.periods.week.items.length, 50);
  put(path.join(dir.config, 'site.json'), { limits: { rankTop: 55 } });
  assert.equal(runRank({ date: DATE, dir, now: NOW }).rankings.periods.week.items.length, 55);
});

// ---------- 검은 창에서 직접 실행 (종료 코드) ----------
// 실제 data/ 를 건드리지 않도록, 필요한 파일만 임시 폴더에 복사해 그 복사본을 실행합니다.

function copyProgram(root) {
  const lib = path.join(root, 'pipeline', 'lib');
  const rank = path.join(root, 'pipeline', 'rank');
  fs.mkdirSync(lib, { recursive: true });
  fs.mkdirSync(rank, { recursive: true });
  for (const f of ['paths.mjs', 'kst.mjs', 'io.mjs', 'slug.mjs']) fs.copyFileSync(path.join(HERE, '..', 'lib', f), path.join(lib, f));
  for (const f of ['compute.mjs', 'run.mjs']) fs.copyFileSync(path.join(HERE, f), path.join(rank, f));
  return path.join(rank, 'run.mjs');
}

test('직접 실행: 성공하면 종료 코드 0, 스냅샷이 없으면 한국어 오류와 종료 코드 1', (t) => {
  const dir = tempDirs(t);
  seed(dir);
  const script = copyProgram(dir.root);

  const ok = spawnSync(process.execPath, [script, `--date=${DATE}`], { encoding: 'utf8', cwd: dir.root });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /순위 계산을 마쳤습니다/);
  assert.equal(read(path.join(dir.rankings, 'latest.json')).date, DATE);
  assert.equal(read(path.join(dir.rankings, `${DATE}.json`)).periods.week.items.length, 2);

  const before = fs.readFileSync(path.join(dir.rankings, 'latest.json'), 'utf8');
  const fail = spawnSync(process.execPath, [script, '--date=2026-12-24'], { encoding: 'utf8', cwd: dir.root });
  assert.equal(fail.status, 1);
  assert.match(fail.stderr, /2026-12-24 스냅샷이 없습니다/);
  assert.equal(fs.readFileSync(path.join(dir.rankings, 'latest.json'), 'utf8'), before);
  assert.equal(fs.existsSync(path.join(dir.rankings, '2026-12-24.json')), false);
});

test('직접 실행이 아닐 때: 다른 파일이 import 해도 main 이 저절로 돌지 않습니다', (t) => {
  const dir = tempDirs(t);
  seed(dir);
  const script = copyProgram(dir.root);
  const code = `const m = await import(${JSON.stringify(pathToFileURL(script).href)}); console.log(typeof m.main);`;
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', cwd: dir.root });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout.trim(), 'function');
  assert.equal(fs.existsSync(dir.rankings), false);
});
