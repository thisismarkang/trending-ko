// 영상 도구들이 같이 쓰는 작은 도우미: 옵션 읽기, 직접 실행 여부, 사람이 읽을 오류.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 사람이 읽을 한국어 오류입니다. 도구는 이 오류의 글을 그대로 보여 주고 종료 코드 1로 끝냅니다. */
export class VideoError extends Error {}

/**
 * 옵션을 읽습니다. `--draft` 는 true, `--out=폴더` 는 글자, 나머지는 차례대로 `_` 에 넣습니다.
 * 돌려주는 값: { _: ['001-linkedin-skills'], draft: true, out: '…' }
 */
export function parseArgs(argv) {
  const args = { _: [] };
  for (const a of argv || []) {
    if (typeof a !== 'string') continue;
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq === -1) args[a.slice(2)] = true;
      else args[a.slice(2, eq)] = a.slice(eq + 1);
    } else {
      args._.push(a);
    }
  }
  return args;
}

/** 이 파일이 직접 실행됐는지(다른 파일이 import 한 것이 아닌지). `isDirectRun(import.meta)` 로 부릅니다. */
export function isDirectRun(meta) {
  if (typeof meta.main === 'boolean') return meta.main; // Node 24.2 이상
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(fileURLToPath(meta.url)) === fs.realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

/**
 * 도구의 main 을 감싸 { ok, summary } 로 돌려주게 합니다.
 * work(args, io) 는 summary 글자를 돌려주거나 VideoError 를 던집니다.
 */
export async function runTool(label, work, argv, { out = console.log, err = console.error } = {}) {
  try {
    const summary = await work(parseArgs(argv), { out, err });
    return { ok: true, summary };
  } catch (e) {
    const reason = e instanceof VideoError ? e.message : `예상하지 못한 문제입니다: ${e?.stack ?? e}`;
    const summary = `${label}에 실패했습니다. ${reason}`;
    err(summary);
    return { ok: false, summary };
  }
}

/** 직접 실행됐을 때만 main 을 부르고 종료 코드를 정합니다(성공 0, 실패 1). */
export function startIfDirect(meta, main, label) {
  if (!isDirectRun(meta)) return;
  main().then(
    (r) => {
      process.exitCode = r.ok ? 0 : 1;
    },
    (e) => {
      console.error(`${label}에 실패했습니다. ${e?.message ?? e}`);
      process.exitCode = 1;
    },
  );
}

/** 초를 "6분 12초" 처럼 읽기 쉽게 */
export function humanSeconds(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m === 0) return `${r}초`;
  return r === 0 ? `${m}분` : `${m}분 ${r}초`;
}

/** 초를 "0:00" 또는 "1:02:03" 모양으로(유튜브 챕터에 쓰는 모양) */
export function clock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const two = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(r)}` : `${m}:${two(r)}`;
}
