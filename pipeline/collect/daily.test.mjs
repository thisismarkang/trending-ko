// pipeline/daily.mjs 시험. 임시 폴더에 만든 가짜 단계 프로그램을 자식 프로세스로 돌립니다.
// 실제 수집·순위 프로그램은 돌리지 않고, 인터넷에 나가지 않고, 실제 data/runs 를 건드리지 않습니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeTmp } from './tmpdir.mjs';
import { ROOT } from '../lib/paths.mjs';
import { readJson, writeJson } from '../lib/io.mjs';
import { main, defaultSteps } from '../daily.mjs';

const NOW = new Date('2026-12-27T01:00:00Z'); // 한국 시간 2026-12-27 10:00

function setup() {
  const root = makeTmp('trending-ko-daily-');
  const script = (name, body) => {
    const p = path.join(root, name);
    fs.writeFileSync(p, body, 'utf8');
    return p;
  };
  return {
    root,
    runs: path.join(root, 'runs'),
    marker: path.join(root, 'rank-ran.txt'),
    // 수집 흉내: 받은 옵션을 파일에 남기고, daily 가 준 결과 파일에 요약과 API 호출 수를 적습니다.
    collectOk: script(
      'collect-ok.mjs',
      `import fs from 'node:fs';
fs.writeFileSync(${JSON.stringify(path.join(root, 'collect-args.json'))}, JSON.stringify(process.argv.slice(2)));
console.log('수집을 마쳤습니다. 15개 수집');
fs.writeFileSync(process.env.TRENDING_KO_STEP_RESULT, JSON.stringify({ ok: true, summary: '15개 수집', apiCalls: 31, error: '' }));
`,
    ),
    collectFail: script(
      'collect-fail.mjs',
      `import fs from 'node:fs';
console.error('수집에 실패했습니다: Trending 화면에서 저장소를 0줄밖에 읽지 못했습니다');
fs.writeFileSync(process.env.TRENDING_KO_STEP_RESULT, JSON.stringify({ ok: false, summary: '수집에 실패했습니다: 화면 구조가 바뀜', apiCalls: 2, error: '화면 구조가 바뀜' }));
process.exitCode = 1;
`,
    ),
    // 순위 흉내: 결과 파일을 쓰지 않는 프로그램(다른 작업자가 만든 것처럼). 마지막 출력 줄이 요약이 됩니다.
    rankOk: script(
      'rank-ok.mjs',
      `import fs from 'node:fs';
fs.writeFileSync(${JSON.stringify(path.join(root, 'rank-ran.txt'))}, process.argv.slice(2).join(' '));
console.log('순위 계산을 시작합니다');
console.log('순위 6개 기간을 계산했습니다');
`,
    ),
    rankCrash: script('rank-crash.mjs', `console.error('첫 줄');\nconsole.error('순위 계산 중 오류가 났습니다');\nprocess.exit(3);\n`),
  };
}

function run(t, steps, argv = []) {
  const lines = [];
  return main(argv, { dirs: { runs: t.runs }, now: () => NOW, steps, echo: false, log: (l) => lines.push(l) }).then((result) => ({ result, lines }));
}

test('collect → rank 를 차례로 돌리고 계약 2.6 모양으로 기록합니다', async () => {
  const t = setup();
  const { result, lines } = await run(t, [
    { name: 'collect', script: t.collectOk, args: ['--date=2026-12-27', '--max-api=50'] },
    { name: 'rank', script: t.rankOk, args: ['--date=2026-12-27'], optional: true },
  ]);
  assert.equal(result.ok, true, result.summary);

  const record = readJson(path.join(t.runs, '2026-12-27.json'));
  assert.equal(record.date, '2026-12-27');
  assert.deepEqual(record.steps.map((s) => s.name), ['collect', 'rank']);
  assert.deepEqual(Object.keys(record.steps[0]), ['name', 'startedAt', 'endedAt', 'ok', 'summary', 'apiCalls', 'error']);
  assert.deepEqual(record.steps[0], { name: 'collect', startedAt: '2026-12-27T10:00:00+09:00', endedAt: '2026-12-27T10:00:00+09:00', ok: true, summary: '15개 수집', apiCalls: 31, error: '' });
  // 결과 파일을 쓰지 않는 단계는 마지막 출력 줄이 요약이 됩니다.
  assert.deepEqual(record.steps[1], { name: 'rank', startedAt: '2026-12-27T10:00:00+09:00', endedAt: '2026-12-27T10:00:00+09:00', ok: true, summary: '순위 6개 기간을 계산했습니다', apiCalls: 0, error: '' });

  // 옵션이 자식에게 그대로 넘어갔습니다.
  assert.deepEqual(readJson(path.join(t.root, 'collect-args.json')), ['--date=2026-12-27', '--max-api=50']);
  assert.equal(fs.readFileSync(t.marker, 'utf8'), '--date=2026-12-27');
  assert.ok(lines.some((l) => l.includes('[collect] 끝났습니다: 15개 수집')));
  assert.ok(fs.readdirSync(t.runs).every((f) => f.endsWith('.json')));
});

test('collect 가 실패하면 rank 를 돌리지 않고 실패(1)로 끝냅니다', async () => {
  const t = setup();
  const { result } = await run(t, [
    { name: 'collect', script: t.collectFail, args: [] },
    { name: 'rank', script: t.rankOk, args: [], optional: true },
  ]);
  assert.equal(result.ok, false);
  assert.match(result.summary, /collect 단계에서 실패했습니다/);
  assert.equal(fs.existsSync(t.marker), false, 'rank 는 돌지 않아야 합니다');

  const record = readJson(path.join(t.runs, '2026-12-27.json'));
  assert.equal(record.steps.length, 1);
  assert.deepEqual(record.steps[0], { name: 'collect', startedAt: '2026-12-27T10:00:00+09:00', endedAt: '2026-12-27T10:00:00+09:00', ok: false, summary: '수집에 실패했습니다: 화면 구조가 바뀜', apiCalls: 2, error: '화면 구조가 바뀜' });
});

test('rank 프로그램이 없으면 "없음"으로 기록하고 넘어갑니다', async () => {
  const t = setup();
  const { result, lines } = await run(t, [
    { name: 'collect', script: t.collectOk, args: [] },
    { name: 'rank', script: path.join(t.root, 'no-such', 'run.mjs'), args: [], optional: true },
  ]);
  assert.equal(result.ok, true, result.summary);
  const record = readJson(path.join(t.runs, '2026-12-27.json'));
  assert.deepEqual(record.steps[1], { name: 'rank', startedAt: '2026-12-27T10:00:00+09:00', endedAt: '2026-12-27T10:00:00+09:00', ok: true, summary: '없음', apiCalls: 0, error: '' });
  assert.ok(lines.some((l) => l.includes('[rank] 없음')));
  assert.match(result.summary, /rank: 없음/);
});

test('꼭 있어야 하는 단계의 프로그램이 없으면 실패합니다', async () => {
  const t = setup();
  const { result } = await run(t, [
    { name: 'collect', script: path.join(t.root, 'missing.mjs'), args: [] },
    { name: 'rank', script: t.rankOk, args: [], optional: true },
  ]);
  assert.equal(result.ok, false);
  assert.equal(fs.existsSync(t.marker), false);
  const record = readJson(path.join(t.runs, '2026-12-27.json'));
  assert.equal(record.steps[0].ok, false);
  assert.match(record.steps[0].error, /프로그램 파일이 없습니다/);
});

test('결과 파일 없이 죽은 단계는 종료 코드와 마지막 오류 줄로 기록합니다', async () => {
  const t = setup();
  const { result } = await run(t, [
    { name: 'collect', script: t.collectOk, args: [] },
    { name: 'rank', script: t.rankCrash, args: [], optional: true },
  ]);
  assert.equal(result.ok, false);
  const record = readJson(path.join(t.runs, '2026-12-27.json'));
  assert.equal(record.steps[0].ok, true);
  assert.equal(record.steps[1].ok, false);
  assert.equal(record.steps[1].error, '순위 계산 중 오류가 났습니다');
});

test('--date 를 주면 그 날짜 파일에 적고, 같은 날 다른 프로그램이 적은 단계는 지우지 않습니다', async () => {
  const t = setup();
  writeJson(path.join(t.runs, '2026-12-20.json'), {
    date: '2026-12-20',
    steps: [
      { name: 'collect', startedAt: 'old', endedAt: 'old', ok: false, summary: '예전 실패', apiCalls: 0, error: 'x' },
      { name: 'draft', startedAt: 'd', endedAt: 'd', ok: true, summary: '초안 2개', apiCalls: 0, error: '' },
    ],
  });
  const { result } = await run(
    t,
    [
      { name: 'collect', script: t.collectOk, args: ['--date=2026-12-20'] },
      { name: 'rank', script: t.rankOk, args: ['--date=2026-12-20'], optional: true },
    ],
    ['--date=2026-12-20'],
  );
  assert.equal(result.ok, true, result.summary);
  assert.equal(result.date, '2026-12-20');
  const record = readJson(path.join(t.runs, '2026-12-20.json'));
  assert.deepEqual(record.steps.map((s) => [s.name, s.summary]), [
    ['collect', '15개 수집'],
    ['draft', '초안 2개'],
    ['rank', '순위 6개 기간을 계산했습니다'],
  ]);
  assert.equal(fs.existsSync(path.join(t.runs, '2026-12-27.json')), false);

  const bad = await run(t, [], ['--date=어제']);
  assert.equal(bad.result.ok, false);
  assert.match(bad.result.summary, /YYYY-MM-DD/);
});

test('실제 수집 프로그램을 자식으로 돌려도 결과가 기록됩니다(모르는 옵션이라 인터넷에 나가기 전에 실패)', async () => {
  // 기본 단계(collect = pipeline/collect/run.mjs)를 그대로 씁니다. '--nope' 는 옵션 읽기에서 바로 실패하므로
  // 인터넷에도, 실제 data/ 에도 닿지 않습니다. 직접 실행 구역(종료 코드, 결과 파일)이 맞게 도는지만 봅니다.
  const t = setup();
  const lines = [];
  const result = await main(['--nope'], { dirs: { runs: t.runs }, now: () => NOW, echo: false, log: (l) => lines.push(l) });
  assert.equal(result.ok, false);
  const record = readJson(path.join(t.runs, '2026-12-27.json'));
  assert.deepEqual(record.steps.map((s) => s.name), ['collect']); // rank 는 돌지 않음
  assert.equal(record.steps[0].ok, false);
  assert.equal(record.steps[0].summary, '수집에 실패했습니다: 모르는 옵션입니다: --nope');
  assert.equal(record.steps[0].error, '모르는 옵션입니다: --nope');
  assert.equal(record.steps[0].apiCalls, 0);
});

test('직접 실행: 날짜 형식이 틀리면 아무것도 하지 않고 종료 코드 1', () => {
  const daily = path.join(ROOT, 'pipeline', 'daily.mjs');
  const r = spawnSync(process.execPath, [daily, '--date=어제'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /YYYY-MM-DD/);

  const collect = path.join(ROOT, 'pipeline', 'collect', 'run.mjs');
  const c = spawnSync(process.execPath, [collect, '--max-api=-1'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(c.status, 1);
  assert.match(c.stderr, /수집에 실패했습니다: --max-api 는 0 이상의 정수여야 합니다/);
});

test('기본 단계: 수집에는 받은 옵션을 그대로(--offline 포함), 순위에는 날짜만 넘깁니다', () => {
  const collectScript = path.join(ROOT, 'pipeline', 'collect', 'run.mjs');
  const rankScript = path.join(ROOT, 'pipeline', 'rank', 'run.mjs');

  const plain = defaultSteps(['--max-api=50', '--no-history'], '2026-12-27');
  assert.deepEqual(plain, [
    { name: 'collect', script: collectScript, args: ['--max-api=50', '--no-history', '--date=2026-12-27'], optional: false },
    { name: 'rank', script: rankScript, args: ['--date=2026-12-27'], optional: true },
  ]);

  // --offline: 수집 프로그램에 그대로 넘기고, 그날 실제 수집 기록을 덮어쓰지 않게 단계 이름을 따로 둡니다.
  const offline = defaultSteps(['--offline', '--date=2026-12-27'], '2026-12-27');
  assert.deepEqual(offline[0], { name: 'collect-offline', script: collectScript, args: ['--offline', '--date=2026-12-27'], optional: false });
  assert.deepEqual(offline[1], { name: 'rank', script: rankScript, args: ['--date=2026-12-27'], optional: true });

  // --from-file 의 상대 경로는 지금 폴더 기준의 전체 경로로 풀어서 넘깁니다.
  const fromFile = defaultSteps(['--from-file=saved.html'], '2026-12-27');
  assert.deepEqual(fromFile[0].args, [`--from-file=${path.resolve('saved.html')}`, '--date=2026-12-27']);
});

test('--offline 으로 돌리면 collect-offline 으로 기록하고, 그날의 실제 수집(collect) 기록은 남깁니다', async () => {
  const t = setup();
  writeJson(path.join(t.runs, '2026-12-27.json'), {
    date: '2026-12-27',
    steps: [
      { name: 'collect', startedAt: 'a', endedAt: 'b', ok: true, summary: '15개 수집. API 호출 58번', apiCalls: 58, error: '' },
      { name: 'rank', startedAt: 'a', endedAt: 'b', ok: true, summary: '예전 순위', apiCalls: 0, error: '' },
    ],
  });
  // 단계 이름과 옵션은 실제 것(defaultSteps)을 쓰고, 프로그램만 가짜로 바꿔 끼웁니다(실제 data/ 를 건드리지 않게).
  const steps = defaultSteps(['--offline'], '2026-12-27').map((s) => ({ ...s, script: s.name === 'rank' ? t.rankOk : t.collectOk }));
  const { result } = await run(t, steps, ['--offline']);
  assert.equal(result.ok, true, result.summary);
  assert.match(result.summary, /collect-offline: 성공, rank: 성공/);
  assert.deepEqual(readJson(path.join(t.root, 'collect-args.json')), ['--offline', '--date=2026-12-27']);
  assert.equal(fs.readFileSync(t.marker, 'utf8'), '--date=2026-12-27');

  const record = readJson(path.join(t.runs, '2026-12-27.json'));
  assert.deepEqual(record.steps.map((s) => [s.name, s.summary, s.apiCalls]), [
    ['collect', '15개 수집. API 호출 58번', 58], // 그날 실제 수집 기록은 그대로
    ['rank', '순위 6개 기간을 계산했습니다', 0], // 순위는 다시 계산한 것으로 바뀜
    ['collect-offline', '15개 수집', 31],
  ]);
});

test('실제 수집 프로그램에 --offline 을 넘기면 인터넷에 나가지 않고 끝납니다(스냅샷이 없는 날짜라 바로 실패)', async () => {
  // 기본 단계(실제 pipeline/collect/run.mjs)를 그대로 씁니다. 스냅샷이 있을 수 없는 날짜를 주므로
  // 옵션 읽기 → 스냅샷 확인에서 실패하고, 인터넷에도 실제 data/ 에도 닿지 않습니다.
  const t = setup();
  const lines = [];
  const result = await main(['--offline', '--date=1999-01-01'], { dirs: { runs: t.runs }, now: () => NOW, echo: false, log: (l) => lines.push(l) });
  assert.equal(result.ok, false);
  const record = readJson(path.join(t.runs, '1999-01-01.json'));
  assert.deepEqual(record.steps.map((s) => s.name), ['collect-offline']); // rank 는 돌지 않음
  assert.equal(record.steps[0].ok, false);
  assert.match(record.steps[0].error, /1999-01-01 스냅샷이 없습니다\. --offline 에서는 Trending 화면을 새로 받지 않습니다/);
  assert.equal(record.steps[0].apiCalls, 0);
});
