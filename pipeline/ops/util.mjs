// 운영 프로그램(pipeline/ops)이 같이 쓰는 작은 도구 모음입니다.
// 공용 폴더(pipeline/lib)와 다른 담당의 폴더를 고치지 않으려고, 필요한 것만 여기에 따로 둡니다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ensureDir, readJson } from '../lib/io.mjs';

/** 글자의 sha256 값(16진수) */
export function sha256(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

export function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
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

/** 없거나 깨진 파일은 null 로 칩니다(깨진 파일 하나 때문에 전체가 멈추지 않게). */
export function readJsonSafe(p) {
  try {
    return readJson(p, null);
  } catch {
    return null;
  }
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

/** 기록에 넣을 한 줄 글: 줄바꿈·제어 글자를 빼고 길이를 자릅니다. 글자가 아니면 ''. */
export function oneLine(v, max = 300) {
  if (typeof v !== 'string') return '';
  const t = v
    .replace(/[\u0000-\u001F\u007F-\u009F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = [...t];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : t;
}

/**
 * 명령 옵션을 읽습니다. spec: { 이름: 'flag' | 'string' | 'int' }
 * 모르는 옵션은 오타일 수 있어 오류로 알립니다.
 * 돌려주는 값: { values, errors }
 */
export function parseOptions(argv, spec) {
  const values = {};
  const errors = [];
  for (const a of argv) {
    if (!a.startsWith('--')) {
      errors.push(`모르는 옵션입니다: ${String(a).slice(0, 40)}`);
      continue;
    }
    const eq = a.indexOf('=');
    const name = eq < 0 ? a.slice(2) : a.slice(2, eq);
    const raw = eq < 0 ? null : a.slice(eq + 1);
    const kind = Object.hasOwn(spec, name) ? spec[name] : null;
    if (!kind) {
      errors.push(`모르는 옵션입니다: ${String(a).slice(0, 40)}`);
    } else if (kind === 'flag') {
      if (raw !== null) errors.push(`--${name} 에는 값을 붙이지 않습니다.`);
      else values[name] = true;
    } else if (raw === null || raw === '') {
      errors.push(`--${name}= 뒤에 값을 적어 주세요.`);
    } else if (kind === 'int') {
      const n = Number(raw);
      if (Number.isInteger(n) && n >= 0) values[name] = n;
      else errors.push(`--${name} 에는 0 이상의 정수를 적습니다.`);
    } else {
      values[name] = raw;
    }
  }
  return { values, errors };
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

/** ISO 시각 글자인지(기록에 그대로 넣어도 되는 모양인지) */
export function isIsoTime(v) {
  return typeof v === 'string' && ISO_RE.test(v) && Number.isFinite(Date.parse(v));
}

/**
 * 실행 기록(data/runs/<날짜>.json, 계약 2.6)에 단계 하나를 적습니다.
 * 같은 이름의 단계가 이미 있으면 바꿔 넣고, 다른 프로그램이 적은 단계는 그대로 둡니다.
 */
export function recordRunStep(runsDir, date, step) {
  const file = path.join(runsDir, `${date}.json`);
  const cur = readJsonSafe(file);
  const steps = isPlainObject(cur) && Array.isArray(cur.steps) ? cur.steps.filter((s) => isPlainObject(s) && typeof s.name === 'string') : [];
  const clean = {
    name: String(step.name),
    startedAt: isIsoTime(step.startedAt) ? step.startedAt : '',
    endedAt: isIsoTime(step.endedAt) ? step.endedAt : '',
    ok: step.ok === true,
    summary: oneLine(step.summary ?? '', 500),
    apiCalls: Number.isInteger(step.apiCalls) && step.apiCalls >= 0 ? step.apiCalls : 0,
    error: oneLine(step.error ?? '', 500),
  };
  const i = steps.findIndex((s) => s.name === clean.name);
  if (i >= 0) steps[i] = clean;
  else steps.push(clean);
  writeJsonAtomic(file, { date, steps });
  return clean;
}
