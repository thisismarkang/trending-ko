// 하루 한 번 도는 순서: 수집(collect) → 순위 계산(rank). 각 단계를 자식 프로세스로 차례로 돌리고
// data/runs/<날짜>.json 에 계약 2.6 모양으로 기록합니다.
//
// 쓰는 법:  node pipeline/daily.mjs [수집 옵션 그대로: --date= --from-file= --force --max-api= --no-history --expand --offline]
//
// - --offline 을 주면 인터넷에 나가지 않고 받아 둔 것만으로 사실을 다시 만든 뒤(판정 규칙을 고쳤을 때) 순위를 다시 계산합니다.
//   이때 수집 단계는 'collect-offline' 이라는 이름으로 기록해, 그날 실제 수집('collect')의 기록을 덮어쓰지 않습니다.
// - 수집이 실패하면 순위 계산을 돌리지 않고 1로 끝냅니다(어제 사이트가 그대로 남도록).
// - pipeline/rank/run.mjs 가 아직 없으면 그 단계는 "없음"으로 기록하고 넘어갑니다.
// - GitHub 열쇠 값은 자식에게 환경 변수로만 넘어가고, 화면이나 기록에는 찍지 않습니다.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT, DIR } from './lib/paths.mjs';
import { kstDate, kstIso } from './lib/kst.mjs';
import { readJson, exists } from './lib/io.mjs';
import { writeJsonAtomic, isMain, isDateString } from './collect/util.mjs';

const STEP_TIMEOUT_MS = 30 * 60 * 1000; // 한 단계가 30분 넘게 멈춰 있으면 끊습니다.
const TAIL_CHARS = 4000;

function tail(text, n = TAIL_CHARS) {
  return text.length > n ? text.slice(-n) : text;
}

function lastLine(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1].slice(0, 500) : '';
}

/**
 * 단계 하나를 자식 프로세스로 돌립니다.
 * 자식이 TRENDING_KO_STEP_RESULT 로 받은 파일에 { ok, summary, apiCalls, error }를 남기면 그것을 쓰고,
 * 남기지 않으면 종료 코드와 마지막 출력 줄로 대신합니다.
 */
function runChild(step, { echo, timeoutMs }) {
  return new Promise((resolve) => {
    const resultFile = path.join(os.tmpdir(), `trending-ko-step-${process.pid}-${crypto.randomBytes(4).toString('hex')}.json`);
    let out = '';
    let err = '';
    let settled = false;
    let timer = null;
    const finish = (code, spawnError = '') => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let result = null;
      try {
        result = readJson(resultFile, null);
      } catch {
        result = null;
      }
      try {
        fs.unlinkSync(resultFile);
      } catch {
        // 결과 파일이 없으면 지울 것도 없습니다.
      }
      const ok = code === 0 && result?.ok !== false;
      const summary = (typeof result?.summary === 'string' && result.summary) || lastLine(out) || (ok ? '끝났습니다.' : '실패했습니다.');
      const error = ok ? '' : (typeof result?.error === 'string' && result.error) || spawnError || lastLine(err) || `종료 코드 ${code}`;
      resolve({ ok, summary, apiCalls: Number.isInteger(result?.apiCalls) ? result.apiCalls : 0, error: String(error).slice(0, 500) });
    };

    let child;
    try {
      child = spawn(process.execPath, [step.script, ...(step.args ?? [])], {
        cwd: ROOT,
        env: { ...process.env, TRENDING_KO_STEP_RESULT: resultFile },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (e) {
      finish(1, `프로그램을 시작하지 못했습니다: ${e?.code || e?.message || e}`);
      return;
    }
    timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // 이미 끝났으면 끊을 것이 없습니다.
      }
      finish(1, `${Math.round(timeoutMs / 60000)}분이 지나도 끝나지 않아 끊었습니다.`);
    }, timeoutMs);
    timer.unref?.();

    child.stdout.on('data', (b) => {
      out = tail(out + b.toString('utf8'));
      if (echo) process.stdout.write(b);
    });
    child.stderr.on('data', (b) => {
      err = tail(err + b.toString('utf8'));
      if (echo) process.stderr.write(b);
    });
    child.on('error', (e) => finish(1, `프로그램을 시작하지 못했습니다: ${e?.code || e?.message || e}`));
    child.on('close', (code) => finish(code ?? 1));
  });
}

/** 같은 날 기록이 이미 있으면 같은 이름의 단계만 바꿔 넣고, 다른 프로그램이 적은 단계는 그대로 둡니다. */
function mergeSteps(existing, mine) {
  const steps = Array.isArray(existing?.steps) ? existing.steps.filter((s) => s && typeof s.name === 'string') : [];
  for (const step of mine) {
    const i = steps.findIndex((s) => s.name === step.name);
    if (i >= 0) steps[i] = step;
    else steps.push(step);
  }
  return steps;
}

/**
 * 기본 단계 목록: 수집 → 순위.
 * 수집에는 받은 옵션을 그대로 넘기고(--offline 포함), 순위에는 날짜만 넘깁니다.
 * 두 단계가 같은 날짜로 돌도록 날짜를 분명히 넘깁니다(자정을 넘겨도 어긋나지 않게).
 */
export function defaultSteps(argv, date) {
  // --from-file 의 상대 경로는 지금 폴더 기준으로 풀어서 넘깁니다(자식은 저장소 폴더에서 돌기 때문).
  const passed = argv.map((a) => (a.startsWith('--from-file=') && a.length > 12 ? `--from-file=${path.resolve(a.slice(12))}` : a));
  const collectArgs = argv.some((a) => a.startsWith('--date=')) ? passed : [...passed, `--date=${date}`];
  const offline = argv.includes('--offline');
  return [
    { name: offline ? 'collect-offline' : 'collect', script: path.join(ROOT, 'pipeline', 'collect', 'run.mjs'), args: collectArgs, optional: false },
    { name: 'rank', script: path.join(ROOT, 'pipeline', 'rank', 'run.mjs'), args: [`--date=${date}`], optional: true },
  ];
}

/**
 * { ok, summary }를 돌려줍니다.
 * deps는 시험용입니다: { dirs, now, steps: [{ name, script, args, optional }], echo, log, timeoutMs }
 */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? ((line) => console.log(line));
  const dirs = { ...DIR, ...(deps.dirs ?? {}) };
  const echo = deps.echo ?? true;

  const dateArg = argv.find((a) => a.startsWith('--date='));
  const date = dateArg ? dateArg.slice('--date='.length) : kstDate(now());
  if (!isDateString(date)) {
    const summary = `--date 는 YYYY-MM-DD 모양이어야 합니다: ${date}`;
    log(summary);
    return { ok: false, summary };
  }
  const steps = deps.steps ?? defaultSteps(argv, date);

  const file = path.join(dirs.runs, `${date}.json`);
  let existing = null;
  try {
    existing = readJson(file, null);
  } catch {
    existing = null; // 깨진 기록은 새로 씁니다.
  }
  const done = [];
  const save = () => writeJsonAtomic(file, { date, steps: mergeSteps(existing, done) });

  let ok = true;
  for (const step of steps) {
    const startedAt = kstIso(now());
    if (!exists(step.script)) {
      const missingOk = step.optional === true;
      done.push({
        name: step.name,
        startedAt,
        endedAt: kstIso(now()),
        ok: missingOk,
        summary: '없음',
        apiCalls: 0,
        error: missingOk ? '' : `이 단계의 프로그램 파일이 없습니다: ${path.relative(ROOT, step.script)}`,
      });
      save();
      log(`[${step.name}] 없음 — 이 단계의 프로그램이 아직 없어 넘어갑니다.`);
      if (!missingOk) {
        ok = false;
        break;
      }
      continue;
    }

    log(`[${step.name}] 시작합니다.`);
    const r = await runChild(step, { echo, timeoutMs: deps.timeoutMs ?? STEP_TIMEOUT_MS });
    done.push({ name: step.name, startedAt, endedAt: kstIso(now()), ok: r.ok, summary: r.summary, apiCalls: r.apiCalls, error: r.error });
    save();
    log(`[${step.name}] ${r.ok ? '끝났습니다' : '실패했습니다'}: ${r.ok ? r.summary : r.error}`);
    if (!r.ok) {
      ok = false;
      break; // 앞 단계가 실패하면 뒤 단계는 돌리지 않습니다.
    }
  }

  const failed = done.find((s) => !s.ok);
  const summary = ok
    ? `오늘 실행을 마쳤습니다(${done.map((s) => `${s.name}: ${s.summary === '없음' ? '없음' : '성공'}`).join(', ')}).`
    : `오늘 실행이 ${failed?.name ?? ''} 단계에서 실패했습니다. 뒤 단계는 돌리지 않았습니다.`;
  log(summary);
  return { ok, summary, date, steps: done };
}

if (isMain(import.meta.url)) {
  const result = await main();
  process.exitCode = result.ok ? 0 : 1;
}
