#!/usr/bin/env node
// 의견 숫자 모아 넣기: 사이트의 /api/v1/summary 를 한 번 읽어 data/voices/summary.json 에 숫자만 적습니다.
//
//   node pipeline/voices/pull.mjs
//
//   - 도구마다 센 숫자(써 봤어요, 도움 됐어요, 필요 없어요, 의견 수)와 기다리는 의견의 개수만 가져옵니다. 글과 별명은 가져오지 않습니다(저장소가 공개라서).
//   - 누구나 볼 수 있는 숫자라 열쇠가 필요 없습니다.
//   - 그날 처음 읽으면 사이트가 기간이 지난 글을 함께 지웁니다(worker/voices.mjs 의 purge). 그래서 숫자가 필요 없는 날에도 한 번은 부릅니다.
//   - 실패하면 어제 파일을 그대로 두고 실패(1)로 끝냅니다. 자동 실행에서는 continue-on-error 로 불러 그날 기록과 배포를 멈추지 않게 합니다.
//   - config/site.json 의 voices.enabled 가 꺼져 있거나 사이트 주소가 아직 이 PC 주소면 아무것도 하지 않습니다.
import path from 'node:path';
import { DIR } from '../lib/paths.mjs';
import { readJson } from '../lib/io.mjs';
import { kstIso } from '../lib/kst.mjs';
import { isValidSlug } from '../lib/slug.mjs';
import { isMain, isPlainObject, oneLine, writeJsonAtomic } from '../ops/util.mjs';

const TIMEOUT_MS = 15000;
const MAX_BYTES = 2 * 1024 * 1024;
const KEYS = ['tried', 'helped', 'skip', 'voices'];
const isCount = (n) => Number.isInteger(n) && n >= 0;

/** 공개 사이트의 주소(https 이고 이 PC가 아닌 것). 아니면 '' */
export function publicOrigin(url) {
  try {
    const u = new URL(String(url ?? '').trim());
    if (u.protocol !== 'https:' || u.username || u.password) return '';
    return /^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$|\.localhost$/i.test(u.hostname) ? '' : u.origin;
  } catch {
    return '';
  }
}

/** 사이트가 준 답에서 숫자만 골라냅니다. 모양이 다르면 오류입니다. */
export function countsFrom(data) {
  if (!isPlainObject(data) || data.ok !== true || !isPlainObject(data.tools) || !isCount(data.waiting)) throw new Error('답의 모양이 다릅니다.');
  const tools = {};
  for (const slug of Object.keys(data.tools).sort()) {
    const c = data.tools[slug];
    if (!isValidSlug(slug) || !isPlainObject(c) || !KEYS.every((k) => isCount(c[k]))) throw new Error('도구 이름이나 숫자가 맞지 않는 줄이 있습니다.');
    if (KEYS.some((k) => c[k] > 0)) tools[slug] = Object.fromEntries(KEYS.map((k) => [k, c[k]]));
  }
  return { waiting: data.waiting, tools };
}

async function readSummary(origin, fetchImpl) {
  const res = await fetchImpl(`${origin}/api/v1/summary`, { headers: { Accept: 'application/json' }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status !== 200) throw new Error(`사이트가 ${res.status} 번으로 답했습니다.`);
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error('답이 너무 깁니다.');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('답을 읽을 수 없습니다.');
  }
}

/** 실행 입구. deps 는 시험용입니다: { dirs, fetch, now, log } */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log ?? ((line) => console.log(line));
  const dirs = deps.dirs ?? DIR;
  const end = (ok, summary, more = {}) => {
    log(summary);
    return { ok, summary, ...more };
  };
  if (argv.length) return end(false, `모르는 옵션입니다: ${String(argv[0]).slice(0, 40)}`);
  let site;
  try {
    site = readJson(path.join(dirs.config, 'site.json'), null);
  } catch {
    return end(false, 'config/site.json 을 읽지 못했습니다.');
  }
  if (site?.voices?.enabled !== true) return end(true, '의견 기능이 꺼져 있어 숫자를 모으지 않았습니다.', { skipped: true });
  const origin = publicOrigin(site.url);
  if (!origin) return end(true, '사이트 주소가 아직 공개 주소가 아니라 의견 숫자를 모으지 않았습니다.', { skipped: true });
  try {
    const counts = countsFrom(await readSummary(origin, deps.fetch ?? fetch));
    writeJsonAtomic(path.join(dirs.data, 'voices', 'summary.json'), { updatedAt: kstIso(deps.now ?? new Date()), ...counts });
    return end(true, `의견 숫자를 모았습니다: 도구 ${Object.keys(counts.tools).length}개, 기다리는 의견 ${counts.waiting}건`, { waiting: counts.waiting });
  } catch (e) {
    return end(false, `의견 숫자를 모으지 못해 어제 것을 그대로 둡니다: ${oneLine(String(e?.message ?? e), 160)}`);
  }
}

if (isMain(import.meta.url)) {
  const result = await main();
  process.exitCode = result.ok ? 0 : 1;
}
