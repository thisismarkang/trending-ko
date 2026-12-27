#!/usr/bin/env node
// 초안 만들기(계약 5절).
//   node pipeline/draft/run.mjs [--slug=a,b] [--limit=<n>] [--provider=api|file] [--no-translate]
//   덧붙인 옵션: --force(이미 초안이 있거나 버려진 적이 있어도 다시), --translate=sync|batch(번역을 바로 받을지 묶음으로 보낼지),
//               --translate-missing(번역만 빈 초안의 번역 채우기), --max-minutes=<n>(이 시간이 지나면 새 일을 시작하지 않음)
// 초안 하나의 순서: 일감 분류 → 쉬운 설명 → (허용 라이선스면) 번역 → 검사 → content/drafts/<slug>.json
// 하루 일의 순서: 지난 묶음 번역 받기 → Trending 초안(오늘 것, 밀린 것) → 빈 번역 채우기 → 넓힌 저장소 초안
//   월 상한에 닿으면 거기서 멈추므로, 넓힌 저장소(계약 2.9)가 가장 먼저 밀립니다.
//   넓힌 것이 월초에 돈을 먼저 써 버려 월말에 Trending 이 멈추지 않게, 쓴 돈이 날짜에 견줘 빠른 날에는 넓힌 것을 쉽니다.
// 검사를 통과한 초안만 씁니다. 버린 것은 사유와 함께 .cache/draft-jobs/<slug>/rejected.json 에 남기고, 횟수만 data/tries.json 에 적습니다.
import path from 'node:path';
import { DIR } from '../lib/paths.mjs';
import { kstDate, kstIso } from '../lib/kst.mjs';
import { readText, exists, removeFile, listJsonNames } from '../lib/io.mjs';
import { loadConfig, latestSnapshot } from '../lib/store.mjs';
import { isValidSlug } from '../lib/slug.mjs';
import { writeJsonAtomic, isDirectRun } from './text.mjs';
import { defaultJobsDir, jobDir, safeReadJson } from './jobs.mjs';
import { selectTargets, autoRejectedPath, inputKey, loadBlocked } from './select.mjs';
import { buildClassifyRequest, buildExplainRequest, buildTranslateRequests, MODELS } from './prompts.mjs';
import { checkSchema } from './schema-check.mjs';
import { assembleTranslation } from './placeholders.mjs';
import { assembleDraft } from './assemble.mjs';
import { validateDraft, validateTranslation, checkTasks, makeSource } from './validate.mjs';
import { createApiProvider, projectMaxUsd, ApiError, CapExceededError, monthlyCapUsd } from './provider-api.mjs';
import { createFileProvider } from './provider-file.mjs';
import { loadLicenseDoc, licenseDocProblem } from './license-doc.mjs';
import { listWork, needsTranslation, waitingSlugs, batchesDir, madeOn } from './worklist.mjs';
import { openTries } from './tries.mjs';
import { readTopicsConfig } from '../collect/expand.mjs';

const STALE_BATCH_DAYS = 3; // 묶음은 24시간 안에 끝나거나 만료됩니다. 이만큼 지나도 결과가 없으면 포기합니다.
const MAX_FILL = 10; // 한 번 돌 때 채우는 빈 번역 수
const BATCH_ID_RE = /^msgbatch_[A-Za-z0-9_-]{1,120}$/;

const HELP = `초안 만들기
  node pipeline/draft/run.mjs [옵션]
    --slug=a,b          이 저장소만 (owner--repo 모양)
    --limit=<n>         이번에 쓸 개수. 적지 않으면 config/site.json 의 limits.draftsPerDay 에서
                        오늘 이미 만든 수를 뺀 만큼입니다(열쇠로 부를 때).
    --provider=api|file api: 열쇠(API 키)로 Claude API를 부릅니다. file: 요청을 파일로 쓰고 답 파일을 기다립니다.
                        (적지 않으면 열쇠가 있을 때 api, 없을 때 file)
    --no-translate      설명서 번역을 하지 않습니다
    --translate=batch   번역을 묶음(Batch API, 절반 값)으로 보냅니다. 결과는 다음 실행 때 초안에 채워집니다.
    --translate-missing 쉬운 설명은 그대로 두고, 번역만 빈 초안의 번역을 채웁니다(한 번에 ${MAX_FILL}개까지).
                        --limit=0 을 함께 적으면 새 초안은 쓰지 않고 번역만 채웁니다.
    --max-minutes=<n>   이 시간(분)이 지나면 새 일을 시작하지 않고 마무리합니다
    --force             이미 초안이 있거나 검사에서 버려진 적이 있어도 다시 만듭니다`;

export function parseArgs(argv) {
  const o = { slugs: null, limit: null, provider: null, noTranslate: false, translate: 'sync', translateMissing: false, maxMinutes: null, force: false, help: false, errors: [] };
  for (const a of argv) {
    if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--no-translate') o.noTranslate = true;
    else if (a === '--force') o.force = true;
    else if (a === '--translate-missing') o.translateMissing = true;
    else if (a.startsWith('--slug=')) o.slugs = a.slice(7).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    else if (a.startsWith('--limit=')) {
      const v = Number(a.slice(8));
      if (Number.isInteger(v) && v >= 0) o.limit = v;
      else o.errors.push('--limit 에는 0 이상의 정수를 적습니다.');
    } else if (a.startsWith('--max-minutes=')) {
      const v = Number(a.slice(14));
      if (Number.isInteger(v) && v > 0) o.maxMinutes = v;
      else o.errors.push('--max-minutes 에는 1 이상의 정수를 적습니다.');
    } else if (a.startsWith('--provider=')) {
      const v = a.slice(11);
      if (v === 'api' || v === 'file') o.provider = v;
      else o.errors.push('--provider 는 api 또는 file 입니다.');
    } else if (a.startsWith('--translate=')) {
      const v = a.slice(12);
      if (v === 'sync' || v === 'batch') o.translate = v;
      else o.errors.push('--translate 는 sync 또는 batch 입니다.');
    } else o.errors.push(`모르는 옵션입니다: ${a.slice(0, 40)}`);
  }
  return o;
}

/** 계약 2.5·2.7의 translation 칸. omittedSections는 길어서 뒤쪽을 번역하지 않았을 때만, sponsorsRemoved는 후원사 구역이나 후원·홍보 문단을 뺐을 때만 넣습니다. */
function translationOf(markdown, plan, sourceSha256, at) {
  return { mode: 'full', markdown, sourceSha256, truncated: plan.truncated, translatedAt: at, ...(plan.sponsorsRemoved ? { sponsorsRemoved: true } : {}), ...(plan.truncated ? { omittedSections: plan.omittedSections } : {}) };
}

/** 단계 답의 모양이 약속과 다를 때 */
class StageError extends Error {
  constructor(stage, errors) {
    super(`${stage} 단계의 답이 약속한 모양이 아닙니다: ${errors.slice(0, 3).join(' / ')}`);
    this.name = 'StageError';
    this.stage = stage;
  }
}

/** 시도 기록을 넘기지 않은 시험에서 쓰는 빈 기록 */
const NO_TRIES = { triedOut: () => false, note: () => {}, clear: () => {} };

/** 단계 하나를 물어보는 함수를 만듭니다. 답 파일이 아직 없거나 읽을 수 없으면 null 이고 state.waiting 이 켜집니다(채운 뒤 다시 돌리면 이어집니다). */
function asker(provider, slug, state) {
  return async (req) => {
    const r = await provider.complete(req, { slug });
    if (r.status !== 'ok') {
      state.waiting = true;
      return null;
    }
    const errors = checkSchema(r.data, req.schema);
    if (errors.length) throw new StageError(req.stage, errors);
    return r;
  };
}

/**
 * 설명서 하나의 번역을 바로 부탁합니다.
 * 돌려주는 값: { plan, answers, notes, capStop }. 단계 하나의 실패는 notes 에 적고 넘어갑니다(그 구역은 원문으로 남습니다).
 */
async function askTranslation({ fullName, source }, ask) {
  const { plan, requests } = buildTranslateRequests({ fullName, readme: source.visible });
  const answers = new Map();
  const notes = [];
  let capStop = '';
  for (const req of requests) {
    let r = null;
    try {
      r = await ask(req);
    } catch (e) {
      if (e instanceof CapExceededError) {
        capStop = e.message;
        notes.push({ field: 'translation', rule: 'translation', message: '월 상한에 닿아 번역을 마치지 못했습니다.', action: 'emptied' });
        break;
      }
      if (e instanceof StageError || (e instanceof ApiError && !e.fatal)) {
        notes.push({ field: `translation.${req.stage}`, rule: 'translation', message: e.message, action: 'emptied' });
        continue;
      }
      throw e;
    }
    if (!r) continue;
    for (const s of r.data.sections) {
      if (req.sectionIds.includes(s.id) && !answers.has(s.id)) answers.set(s.id, s);
    }
  }
  return { plan, answers, notes, capStop, requestCount: requests.length };
}

/** 받은 구역들을 이어 번역 칸을 만듭니다. 돌려주는 값: { translation, notes } */
function joinTranslation({ plan, answers }, source, at) {
  const t = assembleTranslation({ sections: plan.sections, answers, map: plan.map });
  const notes = t.failed.map((f) => ({ field: `translation.${f.id}`, rule: 'translation', message: `${f.reason} 이 구역은 원문 그대로 두었습니다.`, action: 'emptied' }));
  if (t.markdown !== null) return { translation: translationOf(t.markdown, plan, source.sha256, at), notes };
  notes.push({ field: 'translation', rule: 'translation', message: '번역할 글의 30%를 넘게 버려 번역 전체를 버렸습니다.', action: 'emptied' });
  return { translation: null, notes };
}

/**
 * 저장소 하나의 초안을 만듭니다.
 * 돌려주는 값: { slug, status: 'written' | 'rejected' | 'pending', problems, queued, capStop }
 *   pending: 답 파일을 기다리는 중(file 방식)
 *   queued: 번역을 묶음으로 보내려고 모아 둔 요청(있을 때만)
 *   capStop: 번역 도중 월 상한에 닿았을 때의 안내 글(초안은 번역 없이 쓰고, 부른 쪽은 여기서 멈춥니다)
 * 번역 단계의 실패(답 모양 틀림, 거절, 연결 실패)는 초안을 막지 않습니다. 번역만 비우거나 그 구역을 원문으로 둡니다.
 */
export async function draftOne(target, ctx) {
  const { provider, config, dirs, jobsDir, now } = ctx;
  const { slug, fullName, repo, readme } = target;
  const source = makeSource(readme);
  const description = target.item?.description || repo?.description || '';
  const notes = [];
  const tries = ctx.tries ?? NO_TRIES;
  const key = inputKey(readme);
  const state = { waiting: false };
  const ask = asker(provider, slug, state);

  let translateAllowed = !ctx.noTranslate && !target.noTranslate && repo?.license?.translateAllowed === true && !tries.triedOut(slug, 'translation', key);
  if (translateAllowed) {
    // 번역문에는 저작권 표시와 이용 조건 전문을 함께 두어야 합니다. 짝 파일이 없으면 번역을 부탁하지 않습니다(계약 2.7).
    const missing = licenseDocProblem(loadLicenseDoc(dirs, slug), { slug, spdx: repo.license.spdx });
    if (missing) {
      translateAllowed = false;
      notes.push({ field: 'translation', rule: 'license', message: `${missing} 그래서 번역하지 않았습니다.`, action: 'emptied' });
    }
  }
  let asked = null; // askTranslation 의 결과(바로 번역했을 때만)
  let queued = null;
  const translateNow = async () => {
    asked = await askTranslation({ fullName, source }, ask);
    notes.push(...asked.notes);
  };

  // (1) 일감 분류
  const classify = await ask(buildClassifyRequest({ fullName, description, readme: source.visible, config }));
  // file 방식은 답을 한 번에 채울 수 있게 번역 요청도 미리 써 둡니다.
  if (translateAllowed && provider.name === 'file') await translateNow();
  if (!classify) return { slug, status: 'pending', problems: notes };

  const checked = checkTasks(classify.data.tasks, source, config);
  notes.push(...checked.problems);

  // (2) 쉬운 설명
  const explain = await ask(buildExplainRequest({ fullName, description, readme: source.visible, config, repo, taskIds: checked.tasks.map((t) => t.id) }));
  if (!explain || state.waiting) return { slug, status: 'pending', problems: notes };

  const build = (translation) =>
    assembleDraft({ slug, fullName, tasks: checked.tasks, explain: explain.data, translation, model: explain.model || MODELS.explain, provider: provider.name, generatedAt: kstIso(now()) });

  // (3) 번역. API 방식은 설명이 검사를 통과할 때만 번역에 돈을 씁니다.
  if (translateAllowed && provider.name !== 'file') {
    const pre = validateDraft(build(null), { readme, config, repo, mode: 'new' });
    if (pre.ok) {
      if (ctx.translateMode === 'batch' && typeof provider.createBatch === 'function') {
        const built = buildTranslateRequests({ fullName, readme: source.visible });
        if (built.requests.length) queued = { slug, fullName, sourceSha256: source.sha256, inputKey: key, requests: built.requests };
      } else {
        await translateNow();
      }
    }
  }
  if (state.waiting) return { slug, status: 'pending', problems: notes };

  const capStop = asked?.capStop ?? '';
  let translation = null;
  if (asked?.requestCount > 0) {
    const joined = joinTranslation(asked, source, kstIso(now()));
    notes.push(...joined.notes);
    translation = joined.translation;
  }

  const result = validateDraft(build(translation), { readme, config, repo, mode: 'new' });
  const problems = [...notes, ...result.problems];
  const dir = jobDir(jobsDir, slug);
  if (!result.ok) {
    writeJsonAtomic(autoRejectedPath(jobsDir, slug), { slug, fullName, rejectedAt: kstIso(now()), provider: provider.name, inputKey: key, problems });
    tries.note(slug, 'draft', key);
    return { slug, status: 'rejected', problems, capStop };
  }
  writeJsonAtomic(path.join(dirs.drafts, `${slug}.json`), result.draft);
  removeFile(autoRejectedPath(jobsDir, slug));
  tries.clear(slug, 'draft');
  if (asked?.requestCount > 0 && !capStop) {
    if (result.draft.translation === null) tries.note(slug, 'translation', key);
    else tries.clear(slug, 'translation');
  }
  writeJsonAtomic(path.join(dir, 'result.json'), { slug, status: 'written', writtenAt: kstIso(now()), provider: provider.name, problems });
  return { slug, status: 'written', problems, queued, capStop };
}

/**
 * 번역만 빈 초안에 번역을 채웁니다. 번역 칸만 검사해서 넣고, 다른 칸(운영자가 그사이 고친 글 포함)은 건드리지 않습니다.
 *   asked: { plan, answers }
 * 돌려주는 값: '' (채움) 또는 채우지 않은 까닭
 */
function fillTranslation({ slug, fullName, source, readme, asked }, { dirs, now }) {
  const draftPath = path.join(dirs.drafts, `${slug}.json`);
  const draft = safeReadJson(draftPath);
  if (!draft || draft.translation !== null || draft.review?.status !== 'draft') return '초안이 없거나 이미 번역이 있습니다.';
  const joined = joinTranslation(asked, source, kstIso(now()));
  if (joined.translation === null) return '번역이 검사를 통과하지 못했습니다.';
  const repo = safeReadJson(path.join(dirs.repos, `${slug}.json`));
  const missing = licenseDocProblem(loadLicenseDoc(dirs, slug), { slug, spdx: repo?.license?.spdx ?? null });
  if (missing) return missing;
  const v = validateTranslation(joined.translation, { readme, repo, fullName });
  if (v.translation === null) return '번역이 검사를 통과하지 못했습니다.';
  writeJsonAtomic(draftPath, { ...draft, translation: v.translation });
  return '';
}

/** 묶음 기록을 쓸 수 있는 모양인지 봅니다. 한 줄이라도 깨졌으면 어느 답이 누구 것인지 알 수 없어 쓰지 않습니다. */
function usableBatch(rec, name) {
  const obj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  return obj(rec) && rec.batchId === name && obj(rec.slugs) && Object.values(rec.slugs).every(obj) && Array.isArray(rec.items) && rec.items.every((it) => obj(it) && typeof it.customId === 'string');
}

/**
 * 묶음으로 보낸 번역 가운데 끝난 것을 받아 초안에 채웁니다.
 * 받을 수 없거나 너무 오래된 묶음은 포기하고, 거기 든 저장소를 ctx.retryNow 에 넣습니다(빈 번역 채우기가 보통 방식으로 다시 합니다).
 * 돌려주는 값: 사람이 읽는 줄 배열
 */
export async function collectBatches(ctx) {
  const { provider, dirs, now } = ctx;
  const tries = ctx.tries ?? NO_TRIES;
  const lines = [];
  const dir = batchesDir(dirs);
  for (const name of listJsonNames(dir)) {
    const file = path.join(dir, `${name}.json`);
    const rec = safeReadJson(file);
    if (!usableBatch(rec, name)) {
      // 그냥 두면 잡아 둔 돈이 다음 달까지 묶이고 번역도 오지 않습니다. 쓴 것으로 세고 기록을 치웁니다.
      if (!BATCH_ID_RE.test(name)) continue;
      const usd = provider.loseBatch?.(name) ?? 0;
      removeFile(file);
      lines.push(`번역 묶음 ${name}: 기록이 깨져 받기를 포기했습니다(약 ${usd.toFixed(2)}달러를 쓴 것으로 셈). 빠진 번역은 빈 번역 채우기가 다시 합니다.`);
      continue;
    }
    const slugs = Object.entries(rec.slugs || {}).filter(([slug]) => isValidSlug(slug));
    const old = !(now().getTime() - Date.parse(rec.createdAt) <= STALE_BATCH_DAYS * 86400000); // 보낸 때를 알 수 없으면 오래된 것으로 봅니다
    const giveUp = (why) => {
      const usd = provider.loseBatch?.(rec.batchId) ?? 0;
      for (const [slug] of slugs) ctx.retryNow?.add(slug);
      removeFile(file);
      lines.push(`번역 묶음 ${rec.batchId}: ${why} 받기를 포기하고 보통 방식으로 다시 번역합니다(저장소 ${slugs.length}개, 약 ${usd.toFixed(2)}달러를 쓴 것으로 셈).`);
    };

    let got;
    try {
      got = await provider.fetchBatch(rec.batchId, { models: new Map(rec.items.map((it) => [it.customId, it.model])) });
    } catch (e) {
      if (e instanceof ApiError && e.fatal) throw e;
      if (e?.status === 404) giveUp('묶음이나 그 결과가 더 이상 없습니다.');
      else if (old) giveUp(`${STALE_BATCH_DAYS}일이 지나도 결과를 받지 못했습니다.`);
      else lines.push(`번역 묶음 ${rec.batchId}: 받아 오지 못했습니다(${e.message}). 다음 실행 때 다시 해 봅니다.`);
      continue;
    }
    if (got.status !== 'ended') {
      if (old) giveUp(`${STALE_BATCH_DAYS}일이 지나도 끝나지 않았습니다.`);
      else lines.push(`번역 묶음 ${rec.batchId}: 아직 처리 중입니다.`);
      continue;
    }

    for (const [slug, info] of slugs) {
      if (ctx.blocked?.has(slug)) {
        lines.push(`${slug}: 빼 달라는 요청을 받은 저장소라 묶음 번역을 쓰지 않았습니다.`);
        continue;
      }
      const readme = readText(path.join(dirs.readmeCache, `${slug}.md`), null);
      const source = readme === null ? null : makeSource(readme);
      if (source?.sha256 !== info.sourceSha256) {
        lines.push(`${slug}: 설명서가 바뀌어 묶음 번역을 쓰지 않았습니다.`);
        continue;
      }
      const built = buildTranslateRequests({ fullName: info.fullName, readme: source.visible });
      const answers = new Map();
      for (const it of rec.items.filter((x) => x.slug === slug)) {
        const r = got.results.get(it.customId);
        const req = built.requests.find((q) => q.stage === it.stage);
        if (!r || r.status !== 'ok' || !req || checkSchema(r.data, req.schema).length) continue;
        for (const s of r.data.sections) if (req.sectionIds.includes(s.id) && !answers.has(s.id)) answers.set(s.id, s);
      }
      const why = fillTranslation({ slug, fullName: info.fullName, source, readme, asked: { plan: built.plan, answers } }, ctx);
      if (!why) tries.clear(slug, 'translation');
      lines.push(why ? `${slug}: ${why} 묶음 번역을 쓰지 않았습니다.` : `${slug}: 묶음 번역을 초안에 채웠습니다.`);
    }
    removeFile(file);
  }
  return lines;
}

/**
 * 모아 둔 번역 요청을 묶음 하나로 보냅니다. 상한까지 남은 돈으로 모자라면 앞에서부터 들어가는 것만 보내고, 나머지는 다음 실행의 빈 번역 채우기에 맡깁니다.
 * 돌려주는 값: { requestCount, heldBack: 보내지 못한 저장소 수 }
 */
async function submitBatch(queue, ctx) {
  const left = typeof ctx.provider.budgetLeft === 'function' ? ctx.provider.budgetLeft() : Infinity;
  const going = [];
  let usd = 0;
  for (const q of queue) {
    const more = q.requests.reduce((s, req) => s + projectMaxUsd(req, { batch: true }), 0);
    if (usd + more > left - 1e-6) continue;
    usd += more;
    going.push(q);
  }
  if (!going.length) throw new CapExceededError(`월 상한에 닿아 번역 ${queue.length}개를 보내지 못했습니다. 다음 실행 때 다시 해 봅니다.`);

  const items = [];
  const slugs = {};
  let i = 0;
  for (const q of going) {
    slugs[q.slug] = { fullName: q.fullName, sourceSha256: q.sourceSha256 };
    for (const req of q.requests) items.push({ customId: `t${String(++i).padStart(4, '0')}`, slug: q.slug, stage: req.stage, model: req.model, request: req });
  }
  const noteAll = () => {
    for (const q of going) (ctx.tries ?? NO_TRIES).note(q.slug, 'translation', q.inputKey);
  };
  let made;
  try {
    made = await ctx.provider.createBatch(items.map((it) => ({ customId: it.customId, request: it.request })));
  } catch (e) {
    if (e?.maybeSent) noteAll(); // 요금이 붙었을 수 있으므로 한 번 해 본 것으로 적습니다. 적지 않으면 날마다 다시 보냅니다.
    throw e;
  }
  writeJsonAtomic(path.join(batchesDir(ctx.dirs), `${made.batchId}.json`), {
    batchId: made.batchId,
    createdAt: kstIso(ctx.now()),
    slugs,
    items: items.map(({ customId, slug, stage, model }) => ({ customId, slug, stage, model })),
  });
  noteAll();
  return { ...made, heldBack: queue.length - going.length };
}

/**
 * 번역만 빈 초안의 번역을 채웁니다. 쉬운 설명은 다시 만들지 않습니다.
 *   slugs: 채울 저장소(차례대로), queue: 묶음으로 보낼 것을 모으는 배열
 * 돌려주는 값: { filled, queued, pending, failed, capStop }
 */
async function fillMissing(slugs, ctx, queue) {
  const { provider, dirs, now, log } = ctx;
  const out = { filled: 0, queued: 0, pending: 0, failed: 0, capStop: '' };
  const waiting = waitingSlugs(dirs);
  let tried = 0;
  for (const slug of slugs) {
    if (tried >= MAX_FILL || ctx.timeUp()) break;
    if (ctx.blocked.has(slug) || waiting.has(slug) || queue.some((q) => q.slug === slug)) continue;
    const repo = safeReadJson(path.join(dirs.repos, `${slug}.json`));
    const readme = readText(path.join(dirs.readmeCache, `${slug}.md`), null);
    if (!needsTranslation(safeReadJson(path.join(dirs.drafts, `${slug}.json`)), repo) || readme === null || readme.trim() === '') continue;
    const key = inputKey(readme);
    if (provider.name !== 'file' && ctx.tries.triedOut(slug, 'translation', key)) continue;
    const missing = licenseDocProblem(loadLicenseDoc(dirs, slug), { slug, spdx: repo.license.spdx });
    if (missing) {
      log(`번역 못 채움 ${slug}: ${missing}`);
      continue;
    }
    const source = makeSource(readme);
    const built = buildTranslateRequests({ fullName: repo.fullName, readme: source.visible });
    if (!built.requests.length) continue; // 옮길 글이 없는 설명서입니다.
    tried++;
    // 묶음이 한 번 실패한 것은 이번에는 바로 번역합니다(또 묶음으로 보내면 같은 일이 되풀이될 수 있습니다).
    if (ctx.translateMode === 'batch' && typeof provider.createBatch === 'function' && !ctx.retryNow.has(slug)) {
      queue.push({ slug, fullName: repo.fullName, sourceSha256: source.sha256, inputKey: key, requests: built.requests });
      out.queued++;
      continue;
    }
    const state = { waiting: false };
    const asked = await askTranslation({ fullName: repo.fullName, source }, asker(provider, slug, state));
    if (state.waiting) {
      out.pending++;
      log(`답 기다림 ${slug} (번역만)`);
      continue;
    }
    if (asked.capStop) {
      out.capStop = asked.capStop;
      break;
    }
    const why = fillTranslation({ slug, fullName: repo.fullName, source, readme, asked }, ctx);
    if (why) {
      ctx.tries.note(slug, 'translation', key);
      out.failed++;
    } else {
      ctx.tries.clear(slug, 'translation');
      out.filled++;
    }
    log(why ? `번역 못 채움 ${slug}: ${why}` : `번역 채움 ${slug}`);
  }
  return out;
}

function appendRunStep(runsDir, date, step) {
  const file = path.join(runsDir, `${date}.json`);
  const cur = safeReadJson(file);
  const rec = cur && Array.isArray(cur.steps) ? cur : { date, steps: [] };
  rec.steps.push(step);
  writeJsonAtomic(file, rec);
}

/**
 * 실행 입구. deps는 시험에서 폴더·방식·시계를 바꿔 넣는 자리입니다(보통은 비워 둡니다).
 * 돌려주는 값: { ok, summary, results }
 */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log || ((s) => console.log(s));
  const now = deps.now || (() => new Date());
  const env = deps.env || process.env;
  const dirs = deps.dirs || DIR;
  const jobsDir = deps.jobsDir || (deps.dirs ? path.join(dirs.cache, 'draft-jobs') : defaultJobsDir());
  const opts = parseArgs(argv);
  if (opts.help) {
    log(HELP);
    return { ok: true, summary: '도움말을 보여 주었습니다.', results: [] };
  }
  if (opts.errors.length) {
    for (const e of opts.errors) log(e);
    return { ok: false, summary: opts.errors.join(' '), results: [] };
  }

  const startedAt = kstIso(now());
  const results = [];
  let ok = true;
  let summary = '';
  let error = '';
  let provider = null;
  try {
    const config = deps.config || loadConfig();
    const blocked = loadBlocked(dirs);
    const providerName = deps.provider?.name || opts.provider || (env.ANTHROPIC_API_KEY ? 'api' : 'file');
    if (providerName === 'api' && !deps.provider && !env.ANTHROPIC_API_KEY) {
      throw new Error('열쇠(API 키)가 없습니다. 환경변수 ANTHROPIC_API_KEY를 넣거나 --provider=file 로 실행하세요.');
    }
    provider =
      deps.provider ||
      (providerName === 'api'
        ? createApiProvider({ apiKey: env.ANTHROPIC_API_KEY, runsDir: dirs.runs, jobsDir, now, ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}), ...(deps.sleep ? { sleep: deps.sleep } : {}), capUsd: monthlyCapUsd(env) })
        : createFileProvider({ jobsDir, now }));
    const paid = provider.name !== 'file'; // 답을 파일로 받는 방식은 돈이 들지 않아 시도 기록을 적지 않습니다.
    const tries = openTries(dirs, { now, record: paid });
    const deadline = opts.maxMinutes === null ? Infinity : now().getTime() + opts.maxMinutes * 60000;
    const timeUp = () => now().getTime() >= deadline;
    const ctx = { provider, config, dirs, jobsDir, now, log, blocked, tries, timeUp, retryNow: new Set(), noTranslate: opts.noTranslate, translateMode: opts.translate };
    const extra = [];

    // 지난번에 묶음으로 보낸 번역이 끝났으면 먼저 받아 옵니다.
    if (typeof provider.fetchBatch === 'function' && exists(batchesDir(dirs))) {
      try {
        const got = await collectBatches(ctx);
        for (const line of got) log(line);
        // 실행 기록에는 길어지지 않게 적습니다. 저장소가 많으면 개수로 줄입니다.
        const each = got.filter((l) => !l.startsWith('번역 묶음 '));
        extra.push(...got.filter((l) => l.startsWith('번역 묶음 ')));
        if (each.length <= 3) extra.push(...each);
        else {
          const good = each.filter((l) => l.endsWith('채웠습니다.')).length;
          extra.push(`묶음 번역을 초안에 채웠습니다(${good}개).${good < each.length ? ` 쓰지 못한 것 ${each.length - good}개.` : ''}`);
        }
      } catch (e) {
        if (e instanceof ApiError && e.fatal) throw e;
        log(`번역 묶음을 받아 오지 못했습니다: ${e.message}`);
      }
    }

    const snapshot = deps.snapshot !== undefined ? deps.snapshot : latestSnapshot();
    if (!snapshot && !(opts.slugs && opts.slugs.length)) throw new Error('오늘 스냅샷이 없습니다. 먼저 수집(node pipeline/collect/run.mjs)을 실행하세요.');
    // 하루에 정한 수를 지키려고, 같은 날 다시 돌리면 오늘 이미 만든(돈을 낸) 수를 뺍니다. --limit 나 --slug 를 직접 적었으면 그대로 따릅니다.
    const made = paid && opts.limit === null && !opts.slugs ? madeOn(kstDate(now()), { dirs, tries }) : { trending: 0, expand: 0 };
    const limit = opts.limit ?? (opts.slugs ? opts.slugs.length : Math.max(0, (config.site?.limits?.draftsPerDay ?? 5) - made.trending));
    // 넓힌 저장소는 따로 셉니다. --limit 를 직접 적었으면 그 수가 전체 상한입니다.
    const expandLimit = opts.slugs || !dirs.config ? 0 : Math.max(0, readTopicsConfig(dirs.config).perDay - made.expand);
    const { targets, expandTargets, skipped } = selectTargets({ snapshot, limit, expandLimit, maxTotal: opts.limit ?? Infinity, slugs: opts.slugs, force: opts.force, skipAutoRejected: paid, dirs, jobsDir, blocked, tries });
    if (opts.slugs) for (const s of skipped) log(`건너뜀 ${s.slug}: ${s.reason}`);

    const queue = [];
    let stopped = '';
    let notStarted = 0; // 시간이 다 돼 시작하지 못한 수
    const writeDrafts = async (list) => {
      for (const [i, t] of list.entries()) {
        if (timeUp()) {
          notStarted += list.length - i;
          break;
        }
        if (opts.force) {
          // 다시 만들 때는 받아 둔 API 답을 지워 새로 받습니다(파일 방식의 답은 사람이 쓴 것이라 그대로 둡니다).
          if (provider.name === 'api' && exists(jobDir(jobsDir, t.slug))) {
            for (const f of listJsonNames(jobDir(jobsDir, t.slug))) {
              if (f.endsWith('.response') || f.endsWith('.meta')) removeFile(path.join(jobDir(jobsDir, t.slug), `${f}.json`));
            }
          }
        }
        try {
          const r = await draftOne(t, ctx);
          results.push(r);
          if (r.queued) queue.push(r.queued);
          const fixed = r.problems.filter((p) => p.action !== 'rejected' && p.action !== 'skipped').length;
          const look = r.problems.filter((p) => p.action === 'skipped');
          if (r.status === 'written') log(`초안 씀 ${t.slug}${fixed ? ` (비우거나 뺀 칸 ${fixed}곳)` : ''}${look.length ? ` 사람이 볼 것: ${look.map((p) => p.message).join(' / ')}` : ''}`);
          else if (r.status === 'rejected') log(`버림 ${t.slug}: ${r.problems.filter((p) => p.action === 'rejected').map((p) => `${p.field || '전체'} — ${p.message}`).slice(0, 2).join(' / ')}`);
          else log(`답 기다림 ${t.slug}`);
          if (r.capStop) {
            stopped = r.capStop;
            log(r.capStop);
            break;
          }
        } catch (e) {
          if (e instanceof CapExceededError) {
            stopped = e.message;
            log(e.message);
            break;
          }
          if (e instanceof StageError) {
            const problems = [{ field: e.stage, rule: 'shape', message: e.message, action: 'rejected' }];
            writeJsonAtomic(autoRejectedPath(jobsDir, t.slug), { slug: t.slug, fullName: t.fullName, rejectedAt: kstIso(now()), provider: provider.name, inputKey: inputKey(t.readme), problems });
            tries.note(t.slug, 'draft', inputKey(t.readme));
            results.push({ slug: t.slug, status: 'rejected', problems });
            log(`버림 ${t.slug}: ${e.message}`);
            continue;
          }
          if (e instanceof ApiError && e.fatal) throw e;
          // 거절했거나 끝까지 오지 않은 답도 돈은 나갑니다. 적어 두지 않으면 날마다 같은 답을 다시 삽니다.
          if (e instanceof ApiError && e.stopReason) tries.note(t.slug, 'draft', inputKey(t.readme));
          results.push({ slug: t.slug, status: 'failed', problems: [{ field: '', rule: 'error', message: e.message, action: 'skipped' }] });
          log(`실패 ${t.slug}: ${e.message}`);
        }
      }
    };
    const sendQueue = async () => {
      if (!queue.length) return;
      try {
        const made = await submitBatch(queue, ctx);
        const line = `번역 ${made.requestCount}건을 묶음으로 보냈습니다. 결과는 다음 실행 때 초안에 채워집니다.`;
        log(line);
        extra.push(line);
        if (made.heldBack) {
          stopped ||= '월 상한에 닿았습니다.';
          extra.push(`월 상한까지 남은 돈이 모자라 번역 ${made.heldBack}개는 보내지 못했습니다.`);
        }
      } catch (e) {
        if (e instanceof CapExceededError) stopped = e.message;
        else if (e instanceof ApiError && e.fatal) throw e;
        log(`번역 묶음을 보내지 못했습니다: ${e.message}`);
      }
      queue.length = 0;
    };

    // ---- 1) Trending 초안 → 2) 빈 번역 → 그 번역 묶음 보내기 ----
    await writeDrafts(targets);
    let filled = null;
    if (opts.translateMissing && !opts.noTranslate && !stopped) {
      const justNow = new Set(results.map((r) => r.slug)); // 방금 쓴 초안의 번역은 이미 해 봤거나 묶음에 넣었습니다.
      const wanted = opts.slugs ?? listWork({ dirs, snapshot, blocked }).translate;
      filled = await fillMissing(wanted.filter((s) => !justNow.has(s)), ctx, queue);
      if (filled.capStop) {
        stopped = filled.capStop;
        log(stopped);
      }
    }
    await sendQueue();

    // ---- 3) 넓힌 저장소 초안. 앞의 일에 돈이 다 쓰였거나, 쓴 돈이 날짜에 견줘 빠르면 쉽니다 ----
    if (expandTargets.length) {
      let why = '';
      if (stopped) why = '월 상한에 닿아';
      else if (typeof provider.aheadOfPace === 'function' && provider.aheadOfPace()) why = '이번 달 쓴 돈이 날짜에 견줘 빨라 Trending 몫을 남기려고';
      if (why) {
        extra.push(`${why} 넓힌 저장소 ${expandTargets.length}개는 다음으로 미뤘습니다.`);
        log(extra.at(-1));
      } else {
        await writeDrafts(expandTargets);
        await sendQueue();
      }
    }

    const count = (s) => results.filter((r) => r.status === s).length;
    const parts = [`초안 ${count('written')}개 씀`];
    if (count('rejected')) parts.push(`${count('rejected')}개 버림`);
    if (count('pending')) parts.push(`${count('pending')}개 답 기다림`);
    if (count('failed')) parts.push(`${count('failed')}개 실패`);
    if (targets.length + expandTargets.length === 0) parts.push('새로 쓸 대상 없음');
    if (filled?.filled) parts.push(`빈 번역 ${filled.filled}개 채움`);
    if (filled?.failed) parts.push(`번역 ${filled.failed}개는 통과하지 못함`);
    if (filled?.pending) parts.push(`번역 ${filled.pending}개 답 기다림`);
    if (stopped) parts.push('월 상한에 닿아 멈춤');
    if (notStarted) parts.push(`시간이 다 돼 ${notStarted}개는 다음으로 미룸`);
    summary = `${parts.join(', ')} (${provider.name} 방식)`;
    if (extra.length) summary += ` / ${extra.join(' ')}`;
    if (results.length > 0 && count('failed') === results.length) ok = false;
    if (provider.name === 'file' && typeof provider.pendingReport === 'function') {
      const rep = provider.pendingReport();
      if (rep) log(rep);
    }
  } catch (e) {
    ok = false;
    error = String(e?.message || e).slice(0, 300);
    summary = `초안 만들기 실패: ${error}`;
  }
  log(summary);

  if (deps.recordRun !== false) {
    try {
      appendRunStep(dirs.runs, kstDate(now()), { name: 'draft', startedAt, endedAt: kstIso(now()), ok, summary, apiCalls: typeof provider?.calls === 'number' ? provider.calls : 0, error });
    } catch {
      // 실행 기록을 못 써도 초안 결과는 그대로 둡니다.
    }
  }
  return { ok, summary, results };
}

if (isDirectRun(import.meta.url)) {
  main().then(
    (r) => process.exit(r.ok ? 0 : 1),
    (e) => {
      console.error(`초안 만들기 실패: ${String(e?.message || e).slice(0, 300)}`);
      process.exit(1);
    },
  );
}
