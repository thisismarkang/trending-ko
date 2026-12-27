#!/usr/bin/env node
// 초안 받아들이기: AI 작업이 넘긴 꾸러미(작업 산출물)를 다시 검사해서 content/drafts/ 에 넣습니다.
//
//   node pipeline/ops/intake.mjs --from=<꾸러미를 푼 폴더> [--records-only]
//     --records-only: 초안은 보지 않고 기록(사용량·묶음 번호·시도·실행 기록)만 옮깁니다.
//       이미 쓴 돈의 기록은 뒤의 단계가 실패해도 남아야 하므로, 자동 실행은 이것부터 해서 먼저 올립니다. 두 번 해도 결과는 같습니다.
//
// 왜 따로 있나: AI 열쇠를 가진 작업에는 저장소에 쓸 권한이 없고, 쓸 권한을 가진 이 작업에는 AI 열쇠가 없습니다.
// 그래서 이 작업은 넘겨받은 꾸러미를 믿지 않고, 정해진 것만 꺼내 처음부터 다시 검사합니다.
//
// 꾸러미에서 꺼내는 것(이 밖의 파일은 보지 않습니다)
//   content/drafts/<slug>.json   새 초안. 아래를 모두 지켜야 받아들입니다.
//       - 파일 이름이 slug 모양이고, 그 저장소의 사실(data/repos)이 main 에 있음
//       - 이미 있는 초안·승인된 글·버린 글이 아님(이미 있는 것은 절대 덮어쓰지 않습니다)
//       - 사이트에서 빼 달라는 요청을 받은 저장소(config/blocked.json 의 all)가 아님. translation 이면 번역문만 빼고 받습니다
//       - 설명서 원문(.cache/readme)이 있고, 가장 엄격한 검사(계약 6절, mode: new)를 고칠 곳 없이 통과함
//       - 번역문은 짝이 되는 이용 조건 원문(data/licenses)이 main 에 갖춰져 있을 때만 받고, 없으면 번역문만 뺍니다(계약 2.7)
//       - 한 번에 받아들이는 개수 상한을 넘지 않음(하루에 만드는 수: config/site.json 의 draftsPerDay + config/topics.json 의 perDay)
//     이미 있는 초안은 덮어쓰지 않습니다. 다만 번역이 비어 있고 꾸러미 쪽에 번역이 있으면, 번역 칸만 같은 검사를 거쳐 채웁니다(묶음 번역은 하루 늦게 옵니다).
//   data/batches/<묶음 번호>.json        묶음으로 보낸 번역의 기록(계약 2.10). 정해진 칸만 다시 적습니다. 끝난 묶음의 기록은 지웁니다.
//   data/tries.json                      시도 기록(계약 2.10). 정해진 칸만 다시 적습니다.
//   data/runs/api-usage-<YYYY-MM>.json   지난달과 이번 달 AI 사용량. 숫자만 다시 적고, 줄어드는 방향으로는 바꾸지 않습니다.
//   data/runs/<YYYY-MM-DD>.json          그날 실행 기록에서 'draft' 단계 한 줄만 옮겨 적습니다.
import fs from 'node:fs';
import path from 'node:path';
import { DIR } from '../lib/paths.mjs';
import { kstIso, kstDate } from '../lib/kst.mjs';
import { exists, listJsonNames, readText, removeFile } from '../lib/io.mjs';
import { loadConfig } from '../lib/store.mjs';
import { isValidSlug, isValidFullName, toSlug } from '../lib/slug.mjs';
import { validateDraft, validateTranslation } from '../draft/validate.mjs';
import { loadBlocked } from '../draft/select.mjs';
import { needsTranslation } from '../draft/worklist.mjs';
import { cleanTries } from '../draft/tries.mjs';
import { readTopicsConfig } from '../collect/expand.mjs';
import { loadLicenseDoc, licenseDocProblem, hasTranslation } from '../draft/license-doc.mjs';
import { isMain, isPlainObject, readJsonSafe, writeJsonAtomic, parseOptions, oneLine, recordRunStep, isIsoTime } from './util.mjs';

const MIN_MAX_DRAFTS = 10; // 한 번에 받아들이는 새 초안 수의 가장 작은 값(설정에서 셈한 수가 이보다 작을 때)
const MAX_DRAFT_BYTES = 2 * 1024 * 1024; // 초안 파일 하나의 크기 상한(번역문 포함)
const MONTH_RE = /^\d{4}-\d{2}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MODEL_RE = /^[A-Za-z0-9._:-]{1,80}$/;
const BATCH_RE = /^msgbatch_[A-Za-z0-9_-]{1,120}$/;
const CUSTOM_ID_RE = /^t\d{1,6}$/;
const STAGE_RE = /^translate-\d{1,3}$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const MAX_BATCHES = 50; // 기다리는 묶음의 기록 수(3일이 지나면 포기하므로 이보다 많을 일이 없습니다)

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;
}

/** 폴더 안의 파일만 읽습니다(바로가기·폴더가 섞여 있으면 건너뜁니다). 너무 크면 null. */
function readSmallFile(file, maxBytes) {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > maxBytes) return null;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function parseJsonText(text) {
  if (typeof text !== 'string') return null;
  try {
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return null;
  }
}

/** 사용량 기록을 숫자와 정해진 모양의 이름만 남겨 다시 만듭니다. 모양이 아니면 null. */
export function cleanUsage(raw, month) {
  if (!isPlainObject(raw) || raw.month !== month || !MONTH_RE.test(month)) return null;
  const byModel = {};
  for (const [name, m] of Object.entries(isPlainObject(raw.byModel) ? raw.byModel : {}).slice(0, 20)) {
    if (!MODEL_RE.test(name) || !isPlainObject(m)) continue;
    byModel[name] = {
      calls: num(m.calls),
      inputTokens: num(m.inputTokens),
      cacheWriteTokens: num(m.cacheWriteTokens),
      cacheReadTokens: num(m.cacheReadTokens),
      outputTokens: num(m.outputTokens),
      estimatedUsd: num(m.estimatedUsd),
    };
  }
  const pendingBatches = {};
  for (const [id, b] of Object.entries(isPlainObject(raw.pendingBatches) ? raw.pendingBatches : {}).slice(0, 200)) {
    if (!BATCH_RE.test(id) || !isPlainObject(b)) continue;
    pendingBatches[id] = { projectedUsd: num(b.projectedUsd), requests: num(b.requests), createdAt: isIsoTime(b.createdAt) ? b.createdAt : '' };
  }
  const settledBatches = {};
  for (const [id, at] of Object.entries(isPlainObject(raw.settledBatches) ? raw.settledBatches : {}).slice(0, 2000)) {
    if (BATCH_RE.test(id)) settledBatches[id] = isIsoTime(at) ? at : '';
  }
  const out = { month, estimatedUsd: num(raw.estimatedUsd), calls: num(raw.calls), byModel, pendingBatches, settledBatches };
  if (typeof raw.capUsd === 'number' && Number.isFinite(raw.capUsd) && raw.capUsd >= 0) out.capUsd = raw.capUsd;
  out.updatedAt = isIsoTime(raw.updatedAt) ? raw.updatedAt : '';
  return out;
}

/**
 * 꾸러미의 사용량 기록을 main 쪽 기록에 반영합니다. 쓴 금액·호출 수가 줄어드는 기록은 받지 않습니다
 * (월 상한이 뒤로 물러나지 않게 하려는 것입니다).
 * 잡아 둔 묶음(pendingBatches)은 양쪽을 합친 다음, 어느 달에든 끝났다고 적힌 것(settledBatches)만 뺍니다.
 * 그래서 끝났다는 기록 없이 사라지는 묶음이 없고, 달을 넘겨 끝난 묶음이 두 번 세어지지도 않습니다.
 * 돌려주는 값: 반영한 달 이름 배열
 */
export function intakeUsage({ fromRuns, runsDir }) {
  const done = [];
  if (!exists(fromRuns)) return done;
  const names = listJsonNames(fromRuns).filter((n) => n.startsWith('api-usage-') && MONTH_RE.test(n.slice(10)));
  const months = [];
  for (const name of names.slice(-2)) {
    const month = name.slice(10);
    const incoming = cleanUsage(parseJsonText(readSmallFile(path.join(fromRuns, `${name}.json`), 512 * 1024)), month);
    if (!incoming) continue;
    const target = path.join(runsDir, `${name}.json`);
    const current = cleanUsage(readJsonSafe(target), month);
    if (current && (incoming.estimatedUsd < current.estimatedUsd || incoming.calls < current.calls)) continue;
    months.push({ month, target, incoming, current });
  }
  const settled = Object.assign({}, ...months.flatMap((m) => [m.current?.settledBatches, m.incoming.settledBatches]));
  for (const { month, target, incoming, current } of months) {
    const pendingBatches = Object.fromEntries(Object.entries({ ...current?.pendingBatches, ...incoming.pendingBatches }).filter(([id]) => !Object.hasOwn(settled, id)));
    const next = { ...incoming, pendingBatches, settledBatches: { ...current?.settledBatches, ...incoming.settledBatches } };
    const same = (a, b) => JSON.stringify({ ...a, updatedAt: '' }) === JSON.stringify({ ...b, updatedAt: '' });
    if (current && same(next, current)) continue; // 달라진 것이 없습니다.
    writeJsonAtomic(target, next);
    done.push(month);
  }
  return done;
}

/** 묶음 기록을 정해진 모양의 칸만 남겨 다시 만듭니다. 모양이 아니면 null. */
export function cleanBatch(raw, batchId) {
  if (!isPlainObject(raw) || raw.batchId !== batchId || !BATCH_RE.test(batchId) || !isIsoTime(raw.createdAt)) return null;
  const slugs = {};
  for (const [slug, info] of Object.entries(isPlainObject(raw.slugs) ? raw.slugs : {})) {
    if (!isValidSlug(slug) || !isPlainObject(info) || !isValidFullName(info.fullName) || toSlug(info.fullName) !== slug || typeof info.sourceSha256 !== 'string' || !SHA_RE.test(info.sourceSha256)) return null;
    slugs[slug] = { fullName: info.fullName, sourceSha256: info.sourceSha256 };
  }
  const items = [];
  for (const it of Array.isArray(raw.items) ? raw.items : []) {
    if (!isPlainObject(it) || !CUSTOM_ID_RE.test(it.customId) || !Object.hasOwn(slugs, it.slug) || !STAGE_RE.test(it.stage) || !MODEL_RE.test(it.model)) return null;
    items.push({ customId: it.customId, slug: it.slug, stage: it.stage, model: it.model });
  }
  return items.length ? { batchId, createdAt: raw.createdAt, slugs, items } : null;
}

/**
 * 묶음 기록을 옮겨 적습니다. 다음 실행이 이 기록으로 번역을 받아 옵니다.
 * 끝난 묶음(사용량 기록의 settledBatches)의 기록은 main 에서 지웁니다.
 * 돌려주는 값: { added: 새로 적은 수, removed: 지운 수 }
 */
export function intakeBatches({ from, dirs, log = () => {} }) {
  const settled = new Set();
  for (const name of listJsonNames(dirs.runs).filter((n) => n.startsWith('api-usage-')).slice(-2)) {
    for (const id of Object.keys(cleanUsage(readJsonSafe(path.join(dirs.runs, `${name}.json`)), name.slice(10))?.settledBatches ?? {})) settled.add(id);
  }
  const dir = path.join(path.dirname(dirs.runs), 'batches');
  const fromDir = path.join(from, 'data', 'batches');
  let added = 0;
  let removed = 0;
  for (const id of listJsonNames(dir)) {
    if (!settled.has(id)) continue;
    removeFile(path.join(dir, `${id}.json`));
    removed++;
  }
  for (const id of (exists(fromDir) ? listJsonNames(fromDir) : []).slice(0, MAX_BATCHES)) {
    const target = path.join(dir, `${id}.json`);
    if (settled.has(id) || (BATCH_RE.test(id) && exists(target))) continue;
    const rec = cleanBatch(parseJsonText(readSmallFile(path.join(fromDir, `${id}.json`), 512 * 1024)), id);
    if (!rec) {
      log(`묶음 기록을 받지 않음 ${oneLine(id, 80)}: 모양이 맞지 않습니다.`);
      continue;
    }
    writeJsonAtomic(target, rec);
    added++;
  }
  return { added, removed };
}

/** 시도 기록을 옮겨 적습니다. 돌려주는 값: 달라졌는지 */
export function intakeTries({ from, dirs, now = new Date() }) {
  const raw = parseJsonText(readSmallFile(path.join(from, 'data', 'tries.json'), 2 * 1024 * 1024));
  if (!isPlainObject(raw)) return false;
  const target = path.join(path.dirname(dirs.runs), 'tries.json');
  const next = cleanTries(raw, { now });
  if (JSON.stringify(cleanTries(readJsonSafe(target), { now }).slugs) === JSON.stringify(next.slugs)) return false;
  writeJsonAtomic(target, next);
  return true;
}

/** 꾸러미의 실행 기록에서 'draft' 단계만 옮겨 적습니다. 돌려주는 값: 옮긴 날짜 배열 */
export function intakeDraftStep({ fromRuns, runsDir }) {
  const done = [];
  if (!exists(fromRuns)) return done;
  for (const date of listJsonNames(fromRuns).filter((n) => DATE_RE.test(n)).slice(-2)) {
    const rec = parseJsonText(readSmallFile(path.join(fromRuns, `${date}.json`), 512 * 1024));
    const steps = isPlainObject(rec) && Array.isArray(rec.steps) ? rec.steps : [];
    const step = steps.filter((s) => isPlainObject(s) && s.name === 'draft').pop();
    if (!step) continue;
    const current = readJsonSafe(path.join(runsDir, `${date}.json`));
    const had = (isPlainObject(current) && Array.isArray(current.steps) ? current.steps : []).find((s) => isPlainObject(s) && s.name === 'draft');
    if (had && had.startedAt === step.startedAt && had.endedAt === step.endedAt) continue; // 이미 옮겨 적은 기록입니다.
    recordRunStep(runsDir, date, { name: 'draft', startedAt: step.startedAt, endedAt: step.endedAt, ok: step.ok === true, summary: step.summary, apiCalls: step.apiCalls, error: step.error });
    done.push(date);
  }
  return done;
}

/** 한 번에 받아들이는 새 초안 수: 하루에 만드는 수(오늘 것과 밀린 것 + 넓힌 것)만큼 */
export function maxDraftsOf(config, dirs) {
  const daily = Number(config?.site?.limits?.draftsPerDay) || 0;
  const wide = dirs.config ? readTopicsConfig(dirs.config).perDay : 0;
  return Math.max(MIN_MAX_DRAFTS, daily + wide);
}

/**
 * 이미 있는 초안의 빈 번역 칸을 꾸러미의 번역으로 채울 수 있는지 봅니다. 다른 칸은 보지 않고, 바꾸지도 않습니다.
 * 돌려주는 값: { translation } 또는 { reason: 채우지 않은 까닭('' 이면 채울 일이 없음) }
 */
function translationFor({ slug, mine, theirs, dirs, blocked }) {
  const repo = readJsonSafe(path.join(dirs.repos, `${slug}.json`));
  if (!isPlainObject(mine) || !needsTranslation(mine, repo) || !isPlainObject(theirs) || !hasTranslation(theirs)) return { reason: '' };
  if (blocked.has(slug)) return { reason: '사이트에서 빼 달라는 요청을 받은 저장소입니다(config/blocked.json).' };
  if (!isValidFullName(repo.fullName) || toSlug(repo.fullName) !== slug || mine.fullName !== repo.fullName || theirs.fullName !== repo.fullName) return { reason: '저장소 이름이 맞지 않습니다.' };
  const missing = licenseDocProblem(loadLicenseDoc(dirs, slug), { slug, spdx: repo.license?.spdx ?? null });
  if (missing) return { reason: missing };
  const readme = readText(path.join(dirs.readmeCache, `${slug}.md`), null);
  let v;
  try {
    v = validateTranslation(theirs.translation, { readme, repo, fullName: repo.fullName });
  } catch (e) {
    return { reason: `검사 중 오류가 났습니다: ${oneLine(String(e?.message ?? e), 160)}` };
  }
  const hard = v.problems.filter((p) => p.action !== 'skipped');
  const odd = Object.keys(theirs.translation).filter((k) => !TRANSLATION_KEYS.includes(k));
  if (v.translation === null || hard.length || odd.length || JSON.stringify(v.translation) !== JSON.stringify(theirs.translation)) return { reason: '번역이 검사를 통과하지 못했습니다.' };
  return { translation: v.translation };
}
const TRANSLATION_KEYS = ['mode', 'markdown', 'sourceSha256', 'truncated', 'translatedAt', 'omittedSections', 'sponsorsRemoved'];

/**
 * 꾸러미의 초안을 검사해 받아들입니다.
 * 돌려주는 값: { accepted: [slug], filled: 번역만 채운 [slug], refused: [{ slug, reason }], kept: 이미 있어 그대로 둔 수 }
 */
export function intakeDrafts({ fromDrafts, dirs, config, blocked = loadBlocked(dirs), maxDrafts = maxDraftsOf(config, dirs), log = () => {} }) {
  const accepted = [];
  const filled = [];
  const refused = [];
  let kept = 0;
  if (!exists(fromDrafts)) return { accepted, filled, refused, kept };
  const refuse = (slug, reason) => {
    refused.push({ slug, reason });
    log(`받지 않음 ${slug}: ${reason}`);
  };
  for (const name of listJsonNames(fromDrafts)) {
    const shown = oneLine(name, 80);
    if (!isValidSlug(name)) {
      refuse(shown, '파일 이름이 slug 모양이 아닙니다.');
      continue;
    }
    const slug = name;
    // 이미 있는 것은 건드리지 않습니다(운영자가 고쳤을 수 있습니다). 꾸러미에는 예전 초안도 그대로 들어 있어 흔한 경우입니다.
    // 번역이 비어 있을 때만, 그 칸 하나를 채웁니다.
    const minePath = path.join(dirs.drafts, `${slug}.json`);
    if (exists(minePath)) {
      const mine = readJsonSafe(minePath);
      const got = mine?.translation === null ? translationFor({ slug, mine, theirs: parseJsonText(readSmallFile(path.join(fromDrafts, `${slug}.json`), MAX_DRAFT_BYTES)), dirs, blocked }) : { reason: '' };
      if (got.translation) {
        writeJsonAtomic(minePath, { ...mine, translation: got.translation });
        filled.push(slug);
        log(`번역을 채움 ${slug}`);
      } else {
        kept++;
        if (got.reason) log(`번역을 채우지 않음 ${slug}: ${got.reason}`);
      }
      continue;
    }
    if (exists(path.join(dirs.tools, `${slug}.json`))) {
      refuse(slug, '이미 승인된 글이 있습니다.');
      continue;
    }
    if (exists(path.join(dirs.rejected, `${slug}.json`))) {
      refuse(slug, '운영자가 버린 기록이 있습니다.');
      continue;
    }
    if (blocked.get(slug) === 'all') {
      refuse(slug, '사이트에서 빼 달라는 요청을 받은 저장소입니다(config/blocked.json).');
      continue;
    }
    if (accepted.length >= maxDrafts) {
      refuse(slug, `한 번에 받아들이는 개수(${maxDrafts}개)를 넘었습니다.`);
      continue;
    }
    const draft = parseJsonText(readSmallFile(path.join(fromDrafts, `${slug}.json`), MAX_DRAFT_BYTES));
    if (!isPlainObject(draft)) {
      refuse(slug, '파일을 읽을 수 없거나 너무 큽니다.');
      continue;
    }
    const repo = readJsonSafe(path.join(dirs.repos, `${slug}.json`));
    if (!isPlainObject(repo) || !isValidFullName(repo.fullName) || toSlug(repo.fullName) !== slug || draft.fullName !== repo.fullName) {
      refuse(slug, '저장소 사실(data/repos)이 없거나 이름이 맞지 않습니다.');
      continue;
    }
    const readme = readText(path.join(dirs.readmeCache, `${slug}.md`), null);
    if (readme === null || readme.trim() === '') {
      refuse(slug, '설명서 원문을 확인하지 못했습니다(수집 뒤에 설명서가 바뀌었을 수 있습니다). 내일 다시 만들어집니다.');
      continue;
    }
    let result;
    try {
      result = validateDraft(draft, { readme, config, repo, mode: 'new' });
    } catch (e) {
      refuse(slug, `검사 중 오류가 났습니다: ${oneLine(String(e?.message ?? e), 160)}`);
      continue;
    }
    const hard = result.problems.filter((p) => p.action !== 'skipped');
    if (!result.ok || hard.length || JSON.stringify(result.draft) !== JSON.stringify(draft)) {
      const why = hard.slice(0, 3).map((p) => `${p.field || '전체'}: ${oneLine(p.message, 120)}`);
      refuse(slug, `검사를 통과하지 못했습니다${why.length ? `(${why.join(' / ')})` : ''}.`);
      continue;
    }
    // 번역문을 내려 달라는 요청을 받은 저장소와, 함께 둘 이용 조건 원문이 없는 저장소는 번역문을 빼고 받습니다.
    let noTranslation = '';
    if (hasTranslation(result.draft)) {
      noTranslation = blocked.get(slug) === 'translation' ? '번역문을 내려 달라는 요청을 받은 저장소입니다.' : licenseDocProblem(loadLicenseDoc(dirs, slug), { slug, spdx: repo.license?.spdx ?? null });
    }
    writeJsonAtomic(path.join(dirs.drafts, `${slug}.json`), noTranslation ? { ...result.draft, translation: null } : result.draft);
    accepted.push(slug);
    log(`받아들임 ${slug}${noTranslation ? ` (번역문은 뺌: ${noTranslation})` : ''}`);
  }
  return { accepted, filled, refused, kept };
}

/** 실행 입구. deps는 시험용입니다: { dirs, config, now, log } */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log ?? ((line) => console.log(line));
  const now = deps.now ?? (() => new Date());
  const dirs = deps.dirs ?? DIR;
  const { values, errors } = parseOptions(argv, { from: 'string', max: 'int', 'records-only': 'flag' });
  if (!values.from && !errors.length) errors.push('--from=<꾸러미를 푼 폴더> 를 적어 주세요.');
  if (errors.length) {
    for (const e of errors) log(e);
    return { ok: false, summary: errors.join(' ') };
  }
  const startedAt = kstIso(now());
  try {
    const from = path.resolve(values.from);
    if (!exists(from)) {
      const summary = '넘겨받은 꾸러미가 없습니다. 새 초안이 없는 날입니다.';
      log(summary);
      return { ok: true, summary, accepted: [], filled: [], refused: [] };
    }
    const config = deps.config ?? loadConfig();
    const fromRuns = path.join(from, 'data', 'runs');
    const recordsOnly = values['records-only'] === true;
    const { accepted, filled, refused, kept } = recordsOnly ? { accepted: [], filled: [], refused: [], kept: 0 } : intakeDrafts({
      fromDrafts: path.join(from, 'content', 'drafts'),
      dirs,
      config,
      ...(values.max !== undefined ? { maxDrafts: values.max } : {}),
      log,
    });
    const usage = intakeUsage({ fromRuns, runsDir: dirs.runs });
    const steps = intakeDraftStep({ fromRuns, runsDir: dirs.runs });
    const batches = intakeBatches({ from, dirs, log }); // 끝난 묶음을 알아야 하므로 사용량 기록을 옮긴 뒤에 합니다.
    const tries = intakeTries({ from, dirs, now: now() });
    const parts = recordsOnly ? ['기록만 옮김'] : [`새 초안 ${accepted.length}개 받아들임`];
    if (filled.length) parts.push(`번역 ${filled.length}개 채움`);
    if (refused.length) parts.push(`${refused.length}개 받지 않음`);
    if (kept) parts.push(`이미 있던 초안 ${kept}개는 그대로 둠`);
    if (usage.length) parts.push('AI 사용량 기록 반영');
    if (steps.length) parts.push('초안 실행 기록 반영');
    if (batches.added) parts.push(`번역 묶음 ${batches.added}개를 기다림`);
    if (tries) parts.push('시도 기록 반영');
    const summary = `${parts.join(', ')}.`;
    if (accepted.length || filled.length || refused.length) {
      recordRunStep(dirs.runs, kstDate(now()), { name: 'intake', startedAt, endedAt: kstIso(now()), ok: true, summary, apiCalls: 0, error: '' });
    }
    log(`초안 받아들이기를 마쳤습니다. ${summary}`);
    return { ok: true, summary, accepted, filled, refused };
  } catch (e) {
    const summary = `초안 받아들이기에 실패했습니다: ${oneLine(String(e?.message ?? e), 300)}`;
    log(summary);
    return { ok: false, summary, accepted: [], filled: [], refused: [] };
  }
}

if (isMain(import.meta.url)) {
  const result = await main();
  process.exitCode = result.ok ? 0 : 1;
}
