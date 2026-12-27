// 수집 프로그램들이 같이 쓰는 작은 도구 모음입니다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ensureDir } from '../lib/io.mjs';

/** 글자의 sha256 값(16진수) */
export function sha256(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

/** 아주 잠깐 멈춥니다(파일 이름 바꾸기를 다시 해 볼 때만 씁니다). */
function pauseSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    // 멈추지 못해도 다시 해 보는 데는 문제가 없습니다.
  }
}

/**
 * 반쯤 쓴 파일이 남지 않게 씁니다. 임시 파일에 다 쓴 다음 이름을 바꿉니다.
 * Windows에서는 다른 프로그램이 파일을 잠깐 잡고 있으면 이름 바꾸기가 막힐 수 있어 몇 번 다시 해 봅니다.
 */
export function writeTextAtomic(p, text) {
  ensureDir(path.dirname(p));
  const tmp = `${p}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmp, text, 'utf8');
  let lastError = null;
  for (let i = 0; i < 6; i++) {
    try {
      fs.renameSync(tmp, p);
      return;
    } catch (e) {
      lastError = e;
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) break;
      pauseSync(40 * (i + 1));
    }
  }
  try {
    fs.unlinkSync(tmp);
  } catch {
    // 임시 파일을 못 지워도 원래 파일은 그대로입니다.
  }
  throw lastError;
}

/** JSON을 2칸 들여쓰기 + 끝 줄바꿈으로, 반쯤 쓴 파일 없이 씁니다. */
export function writeJsonAtomic(p, obj) {
  writeTextAtomic(p, JSON.stringify(obj, null, 2) + '\n');
}

/** 한 번에 limit개씩만 동시에 돌립니다. 결과는 넣은 순서 그대로입니다. */
export async function mapLimit(list, limit, fn) {
  const out = new Array(list.length);
  let next = 0;
  async function worker() {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, list.length)) }, worker));
  return out;
}

/** 이 파일이 `node 파일이름`으로 직접 실행됐는지 봅니다(다른 파일이 import한 경우는 false). */
export function isMain(metaUrl) {
  if (!process.argv[1]) return false;
  const norm = (p) => {
    const r = path.resolve(p);
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  try {
    return norm(fileURLToPath(metaUrl)) === norm(process.argv[1]);
  } catch {
    return false;
  }
}

/** 'YYYY-MM-DD' 모양이고 실제로 있는 날짜인지 */
export function isDateString(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(v + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v;
}

/** 글자가 아니면 빈 글자로 */
export function str(v) {
  return typeof v === 'string' ? v : '';
}

/** 숫자가 아니면 null로 */
export function numOrNull(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}
