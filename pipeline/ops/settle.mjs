#!/usr/bin/env node
// 검수 결과 반영: 휴대폰에서 승인 요청(PR)을 합치거나 닫은 결과를 파일에 반영합니다.
//
//   node pipeline/ops/settle.mjs [--notes=<파일>]
//   환경 변수: GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_REPOSITORY_OWNER (GitHub 자동 실행이 넣어 줍니다)
//
// 하는 일
//   (가) 승인 처리 — content/tools/ 에 있지만 승인 시각(review.approvedAt)이 비어 있는 글을 찾습니다.
//        승인 요청을 합치면 글이 이 상태로 main 에 들어옵니다. 그 글의 합쳐진 승인 요청을 찾아 본문의 확인 상자를 읽고,
//        review.checked, easeConfirmed, copyButtonAllowed, approvedAt 을 채웁니다.
//        아래 가운데 하나라도 해당하면 글을 다시 초안(content/drafts)으로 되돌리고, 승인 요청에 이유를 적을 댓글을 남깁니다.
//          - 합쳐진 승인 요청을 찾지 못함(누가 파일을 직접 옮겨 놓은 경우)
//          - 우리 봇이 만든 가지가 아니거나, 저장소 주인이 아닌 계정이 합침
//          - 확인 상자 3개(무엇인지 / 누구에게 맞는지 / 주의할 점)가 다 표시되지 않음
//          - 파일의 글이 승인 요청을 열 때의 글과 다름(본문에 적어 둔 지문과 견줍니다)
//          - 글이 검사(모양·글자 수·금지어)에 걸림
//   (나) 버리기 — 저장소 주인이 승인 요청을 합치지 않고 닫았으면, 그 초안을 버린 글(content/rejected)로 적고 초안을 지웁니다.
//   (다) 남의 요청으로 들어온 글 막기 — 주인도 우리 봇도 아닌 사람이 연 승인 요청이 합쳐지면서 content/tools/ 의 글이 바뀌었으면,
//        승인 시각이 채워져 있어도 공개하지 않습니다. 본문에 다 보여 줄 수 있는 칸만 남겨 초안으로 되돌립니다.
//        막을 수 있는 것은 글뿐입니다. 프로그램 파일을 바꾸는 남의 요청은 합치면 안 됩니다.
//   (라) 버린 뒤에도 남은 글 내리기 — 같은 저장소가 content/tools 와 content/rejected 에 함께 있고 버린 시각이 더 늦으면 공개를 멈춥니다.
//
// 지키는 것
//   - 승인 요청 가지의 코드를 받아 실행하지 않습니다. main 에 이미 들어온 글 파일과 승인 요청의 본문(글자)만 읽습니다.
//   - 본문은 자료일 뿐입니다. 정해진 상자 표시만 읽고, 그 밖의 문장은 따르지 않습니다.
//   - 이 프로그램은 파일만 고칩니다. 커밋·올리기와 댓글 달기는 자동 실행의 다음 단계(prs.mjs)가 합니다.
//     몇 번을 다시 돌려도 결과가 같습니다(이미 처리된 글은 건드리지 않음).
import path from 'node:path';
import { DIR } from '../lib/paths.mjs';
import { kstIso, kstDate } from '../lib/kst.mjs';
import { readText, removeFile } from '../lib/io.mjs';
import { loadConfig } from '../lib/store.mjs';
import { isValidFullName, toSlug } from '../lib/slug.mjs';
import { checkOne } from '../draft/validate-run.mjs';
import { createRest, actionsContext } from './rest.mjs';
import { parsePrBody, fingerprint, copyBlockReason, BOXES } from './pr-body.mjs';
import { listDraftPrs, slugsIn, readDraft, botDraftSlug } from './prs.mjs';
import { isMain, isPlainObject, readJsonSafe, writeJsonAtomic, parseOptions, oneLine, recordRunStep, isIsoTime } from './util.mjs';

const REJECT_REASON = '휴대폰에서 승인 요청을 닫아 버렸습니다.';

function sameLogin(a, b) {
  return typeof a === 'string' && typeof b === 'string' && a !== '' && a.toLowerCase() === b.toLowerCase();
}

/** 승인된 글로서 다 채워졌는지(상태가 approved 이고 승인 시각이 있음) */
function isSettled(content) {
  return isPlainObject(content?.review) && content.review.status === 'approved' && typeof content.review.approvedAt === 'string' && content.review.approvedAt !== '';
}

const MAX_PR_FILES = 3000; // GitHub가 알려 주는 파일 목록의 끝

/**
 * content/tools 의 글 가운데 "주인도 우리 봇도 아닌 사람이 연 승인 요청"으로 들어온 것을 찾습니다.
 * 커밋에 적힌 이름과 날짜는 누구나 꾸밀 수 있어 보지 않습니다. GitHub가 아는 승인 요청의 만든 이만 봅니다.
 * 돌려주는 값: Map<slug, 승인 요청 번호>
 */
async function findForeign({ rest, owner, closedAll, slugs }) {
  const isForeign = (pr) => isPlainObject(pr) && Boolean(pr.merged_at) && !sameLogin(pr.user?.login, owner) && botDraftSlug(pr, rest.repo) === null;
  const touched = new Map();
  for (const pr of closedAll.filter(isForeign)) {
    const files = await rest.listPullFiles(pr.number);
    if (files.length >= MAX_PR_FILES) throw new Error(`바깥 사람이 연 ${pr.number}번 요청이 바꾼 파일이 너무 많아 확인할 수 없습니다. 사람이 직접 봐야 합니다.`);
    for (const f of files) {
      const slug = /^content\/tools\/([^/]+)\.json$/.exec(String(f?.filename ?? ''))?.[1];
      if (slug && slugs.has(slug) && !touched.has(slug)) touched.set(slug, pr);
    }
  }
  // 그 뒤에 주인이나 봇이 다시 고친 글은 괜찮습니다. 파일을 마지막으로 바꾼 커밋이 어디서 왔는지 봅니다.
  const out = new Map();
  for (const [slug, pr] of touched) {
    const sha = await rest.lastCommitOf(`content/tools/${slug}.json`);
    // 합친 직후에는 커밋과 요청의 연결이 아직 안 보일 수 있어, 요청에 적힌 커밋 번호와 먼저 견줍니다.
    const same = !sha || sha === pr.merge_commit_sha || sha === pr.head?.sha;
    const from = same ? pr : (await rest.listCommitPulls(sha)).find(isForeign);
    if (from) out.set(slug, from.number);
  }
  return out;
}

/** 버린 기록(content/rejected)의 시각이 at 보다 늦으면 그 시각을, 아니면 '' 를 돌려줍니다. */
function rejectedAfter(dirs, slug, at) {
  const time = readJsonSafe(path.join(dirs.rejected, `${slug}.json`))?.rejectedAt;
  return isIsoTime(time) && !(Date.parse(time) <= Date.parse(at)) ? time : '';
}

/** 검수 칸을 처음 상태로 되돌린 초안(영상 주소만 남깁니다). 검수실의 "되돌리기"와 같은 모양입니다. */
function asDraft(content) {
  const next = structuredClone(content);
  next.review = {
    ...(isPlainObject(content.review) ? content.review : {}),
    status: 'draft',
    approvedAt: null,
    checked: { what: false, who: false, caution: false },
    easeConfirmed: false,
    copyButtonAllowed: false,
    videoUrl: typeof content.review?.videoUrl === 'string' ? content.review.videoUrl : '',
  };
  return next;
}

/**
 * 돌려주는 값: { ok, summary, changed, approved: [slug], reverted: [{ slug, why }], withdrawn: [slug], rejected: [slug], notes: [{ number, body }], problems: [글] }
 *   notes 는 승인 요청에 달 안내 댓글입니다. 파일을 올린 뒤에 prs.mjs 가 답니다.
 */
export async function settle({ dirs = DIR, rest, owner, config = null, now = () => new Date(), log = (line) => console.log(line) } = {}) {
  const approved = [];
  const reverted = [];
  const withdrawn = [];
  const rejected = [];
  const notes = [];
  const problems = [];

  // ---- 할 일이 있는지 먼저 봅니다(없으면 GitHub를 부르지 않습니다) ----
  let pending = [];
  const settled = [];
  for (const slug of slugsIn(dirs.tools)) {
    const content = readJsonSafe(path.join(dirs.tools, `${slug}.json`));
    if (!isPlainObject(content) || content.slug !== slug || !isValidFullName(content.fullName) || toSlug(content.fullName) !== slug) {
      problems.push(`content/tools/${slug}.json 을 읽을 수 없거나 slug가 맞지 않습니다. 사람이 직접 봐야 합니다.`);
      continue;
    }
    (isSettled(content) ? settled : pending).push({ slug, content });
  }
  const draftSlugs = slugsIn(dirs.drafts);
  if (!pending.length && !settled.length && !draftSlugs.length) {
    for (const p of problems) log(p);
    return { ok: true, summary: problems.length ? `반영할 검수 결과가 없습니다. 사람이 봐야 할 문제 ${problems.length}건.` : '반영할 검수 결과가 없습니다.', changed: false, approved, reverted, withdrawn, rejected, notes, problems };
  }

  const cfg = config || loadConfig();
  const { open, closed, closedAll } = await listDraftPrs(rest, { withClosed: true });
  const lastMerged = (slug) =>
    closed
      .filter((x) => x.slug === slug && typeof x.pr.merged_at === 'string' && x.pr.merged_at)
      .sort((a, b) => String(b.pr.merged_at).localeCompare(String(a.pr.merged_at)))[0]?.pr ?? null;

  const revert = ({ slug, content }, why, pr = null) => {
    writeJsonAtomic(path.join(dirs.drafts, `${slug}.json`), asDraft(content));
    removeFile(path.join(dirs.tools, `${slug}.json`));
    reverted.push({ slug, why });
    log(`되돌림 ${slug}: ${why}`);
    if (pr) notes.push({ number: pr.number, body: `이 글은 공개하지 않고 다시 초안으로 되돌렸습니다.\n\n이유: ${why}\n\n다음 자동 실행 때 새 승인 요청이 열립니다. 그 요청에서 확인 상자에 표시한 뒤 합쳐 주세요.` });
  };

  // ---- (다) 남의 요청으로 들어온 글 막기(승인 처리보다 먼저 합니다) ----
  const foreign = await findForeign({ rest, owner, closedAll, slugs: new Set([...pending, ...settled].map((x) => x.slug)) });
  for (const { slug, content } of [...pending, ...settled]) {
    if (!foreign.has(slug)) continue;
    const number = foreign.get(slug);
    const why = `저장소 주인이나 자동 실행이 아닌 사람이 연 승인 요청(${number}번)으로 들어온 글입니다. 공개하지 않습니다.`;
    // 승인 요청 본문에 보이지 않는 번역문과, 운영자만 쓰는 칸은 지웁니다. 새 승인 요청에는 남은 글이 모두 보입니다.
    const back = { ...asDraft(content), translation: null, operatorNote: '' };
    back.review.videoUrl = '';
    const repo = readJsonSafe(path.join(dirs.repos, `${slug}.json`));
    const check = checkOne({ slug, kind: 'draft', content: back, readme: readText(path.join(dirs.readmeCache, `${slug}.md`), null), repo: isPlainObject(repo) ? repo : null, config: cfg });
    const keep = check.failures.length === 0; // 검사에 걸리는 글을 초안 폴더에 두면 배포 전 검사가 멈춥니다.
    if (keep) writeJsonAtomic(path.join(dirs.drafts, `${slug}.json`), back);
    removeFile(path.join(dirs.tools, `${slug}.json`));
    reverted.push({ slug, why });
    log(`되돌림 ${slug}: ${why}`);
    notes.push({
      number,
      body: `이 요청으로 들어온 글(${slug})은 공개하지 않습니다.\n\n이유: 저장소 주인이나 자동 실행이 아닌 사람이 연 승인 요청입니다.\n\n${keep ? '글은 초안으로 되돌렸고, 다음에 자동 실행이 새 승인 요청을 엽니다.' : '글이 검사에 걸려 지웠습니다.'} 예전에 공개하던 글이 있었다면 저장소의 지난 기록에 남아 있습니다.`,
    });
  }

  // ---- (라) 승인한 뒤에 버린 글은 공개를 멈춥니다 ----
  const withdraw = (slug, time) => {
    removeFile(path.join(dirs.tools, `${slug}.json`));
    withdrawn.push(slug);
    log(`내림 ${slug}: 승인한 뒤에 버린 기록(${time})이 있어 공개를 멈춥니다.`);
    const pr = lastMerged(slug);
    if (pr) notes.push({ number: pr.number, body: '이 글은 승인한 뒤에 버린 기록이 있어 공개를 멈췄습니다(PC 검수실과 휴대폰에서 따로 정하신 경우입니다).\n\n다시 공개하려면 content/rejected 폴더에서 이 저장소의 파일을 지웁니다. 글은 저장소의 지난 기록에 남아 있습니다.' });
  };
  for (const { slug, content } of settled) {
    if (foreign.has(slug)) continue;
    const time = rejectedAfter(dirs, slug, content.review.approvedAt);
    if (time) withdraw(slug, time);
  }
  pending = pending.filter((x) => !foreign.has(x.slug));

  // ---- (가) 승인 처리 ----
  for (const item of pending) {
    const { slug, content } = item;
    const merged = lastMerged(slug);
    if (!merged) {
      revert(item, '합쳐진 승인 요청을 찾지 못했습니다. 승인 요청을 거치지 않고 올라온 글은 공개하지 않습니다.');
      continue;
    }
    // 누가 합쳤는지는 목록에 없어 한 건을 따로 받습니다.
    const pr = await rest.getPull(merged.number);
    if (!isPlainObject(pr) || pr.merged !== true || !isIsoTime(pr.merged_at)) {
      revert(item, '승인 요청이 합쳐진 상태가 아닙니다.', merged);
      continue;
    }
    if (!sameLogin(pr.merged_by?.login, owner)) {
      revert(item, '저장소 주인이 아닌 계정이 합친 승인 요청입니다. 주인이 합친 것만 공개합니다.', pr);
      continue;
    }
    const parsed = parsePrBody(pr.body);
    if (parsed.slug !== slug || !parsed.hasBoxes) {
      revert(item, '승인 요청 본문에서 확인 상자를 찾지 못했습니다(본문이 지워졌거나 바뀌었습니다).', pr);
      continue;
    }
    // 승인 요청이 제안한 글은 초안에서 review.status 만 바꾼 것입니다. 그 칸을 되돌려 지문이 같은지 봅니다.
    const proposed = { ...content, review: { ...(isPlainObject(content.review) ? content.review : {}), status: 'draft' } };
    if (parsed.sha256 !== fingerprint(proposed)) {
      revert(item, '승인 요청을 연 뒤에 글이 바뀌었습니다. 본문에서 확인하신 글과 달라 공개하지 않습니다.', pr);
      continue;
    }
    const missing = BOXES.filter((b) => b.required && parsed.boxes[b.id] !== true).map((b) => b.label);
    if (missing.length) {
      revert(item, `확인 상자 세 개에 모두 표시해야 공개됩니다. 표시가 빠진 것: ${missing.join(', ')}`, pr);
      continue;
    }

    const dropped = rejectedAfter(dirs, slug, pr.merged_at);
    if (dropped) {
      withdraw(slug, dropped);
      continue;
    }

    const repo = readJsonSafe(path.join(dirs.repos, `${slug}.json`));
    const extra = [];
    // "바로 쓸 수 있어요"는 프로그램이 후보로 고른 것을 운영자가 직접 써 봤을 때만 붙습니다(검수실과 같은 규칙).
    const ease = parsed.boxes.tried === true && repo?.ease?.candidateReady === true;
    if (parsed.boxes.tried === true && !ease) extra.push('이 저장소는 "바로 쓸 수 있어요" 후보가 아니어서 그 표시는 붙이지 않았습니다.');
    const noCopy = copyBlockReason(content, repo);
    const copyOk = parsed.boxes.copy === true && noCopy === '';
    if (parsed.boxes.copy === true && !copyOk) extra.push(`${noCopy} 그래서 명령 복사 단추는 켜지 않았습니다.`);

    const next = structuredClone(content);
    next.review = {
      ...(isPlainObject(content.review) ? content.review : {}),
      status: 'approved',
      approvedAt: kstIso(new Date(pr.merged_at)),
      checked: { what: true, who: true, caution: true },
      easeConfirmed: ease,
      copyButtonAllowed: copyOk,
      videoUrl: typeof content.review?.videoUrl === 'string' ? content.review.videoUrl : '',
    };

    // 배포 전 검사(validate-run.mjs --all)와 같은 기준으로 봅니다. 여기서 걸리는 글을 그대로 두면 배포 전체가 멈춥니다.
    const readme = readText(path.join(dirs.readmeCache, `${slug}.md`), null);
    const check = checkOne({ slug, kind: 'approved', content: next, readme, repo: isPlainObject(repo) ? repo : null, config: cfg });
    if (check.failures.length) {
      const list = check.failures.slice(0, 5).map((p) => `${p.field || '전체'}: ${oneLine(p.message, 160)}`);
      revert(item, `글이 검사에 걸렸습니다. ${list.join(' / ')}`, pr);
      continue;
    }

    writeJsonAtomic(path.join(dirs.tools, `${slug}.json`), next);
    try {
      removeFile(path.join(dirs.rejected, `${slug}.json`)); // 예전에 버린 기록이 있으면 지웁니다.
    } catch {
      // 버린 기록을 못 지워도 승인은 끝난 것입니다.
    }
    approved.push(slug);
    log(`승인 처리 ${slug}`);
    notes.push({ number: pr.number, body: ['승인 처리했습니다. 몇 분 뒤 사이트에 보입니다.', ...extra].join('\n\n') });
  }

  // ---- (나) 주인이 닫은 승인 요청은 버린 것으로 적습니다 ----
  const hasOpen = new Set(open.map((x) => x.slug));
  for (const slug of draftSlugs) {
    if (hasOpen.has(slug) || reverted.some((r) => r.slug === slug)) continue;
    const draft = readDraft(dirs, slug);
    if (!draft) continue;
    const newest = closed.filter((x) => x.slug === slug).sort((a, b) => b.pr.number - a.pr.number)[0];
    if (!newest || newest.pr.merged_at) continue;
    // 요청을 닫은 뒤에 초안이 바뀌었으면 새 글로 보고 버리지 않습니다(prs.mjs 가 새 요청을 엽니다).
    // 그 사이 번역만 채워진 것은 같은 글로 봅니다.
    const closedSha = parsePrBody(newest.pr.body).sha256;
    if (closedSha !== fingerprint(draft) && closedSha !== fingerprint({ ...draft, translation: null })) continue;
    const issue = await rest.getIssue(newest.pr.number);
    if (!sameLogin(issue?.closed_by?.login, owner)) continue; // 주인이 닫은 것만 "버림"으로 칩니다.
    const closedAt = isIsoTime(issue.closed_at) ? new Date(issue.closed_at) : now();
    writeJsonAtomic(path.join(dirs.rejected, `${slug}.json`), { slug, reason: REJECT_REASON, rejectedAt: kstIso(closedAt) });
    removeFile(path.join(dirs.drafts, `${slug}.json`));
    rejected.push(slug);
    log(`버림 ${slug}: 승인 요청(${newest.pr.number}번)이 닫혀 있습니다.`);
    notes.push({
      number: newest.pr.number,
      body: '이 요청이 닫혀 있어 초안을 버린 글로 적어 두었습니다. 이 저장소의 초안은 다시 만들지 않습니다.\n\n되살리려면 content/rejected 폴더에서 이 저장소의 파일을 지우면, 다음에 Trending에 나올 때 새 초안이 만들어집니다.',
    });
  }

  for (const p of problems) log(p);
  const changed = approved.length + reverted.length + withdrawn.length + rejected.length > 0;
  const parts = [];
  if (approved.length) parts.push(`승인 처리 ${approved.length}개`);
  if (reverted.length) parts.push(`초안으로 되돌림 ${reverted.length}개`);
  if (withdrawn.length) parts.push(`버린 기록이 있어 내림 ${withdrawn.length}개`);
  if (rejected.length) parts.push(`버림 ${rejected.length}개`);
  if (problems.length) parts.push(`사람이 봐야 할 문제 ${problems.length}건`);
  const summary = parts.length ? `${parts.join(', ')}.` : '반영할 검수 결과가 없습니다.';
  // 읽을 수 없는 글 파일은 여기서 멈추지 않고 알리기만 합니다. 배포 전 검사가 같은 파일에서 멈추고 알림을 보냅니다.
  return { ok: true, summary, changed, approved, reverted, withdrawn, rejected, notes, problems };
}

/** 실행 입구. deps는 시험용입니다: { env, dirs, rest, config, now, log } */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log ?? ((line) => console.log(line));
  const now = deps.now ?? (() => new Date());
  const dirs = deps.dirs ?? DIR;
  const { values, errors } = parseOptions(argv, { notes: 'string' });
  if (errors.length) {
    for (const e of errors) log(e);
    return { ok: false, summary: errors.join(' ') };
  }
  const startedAt = kstIso(now());
  let rest = null;
  try {
    const ctx = actionsContext(deps.env ?? process.env);
    rest = deps.rest ?? createRest({ token: ctx.token, repo: ctx.repo });
    const result = await settle({ dirs, rest, owner: ctx.owner, config: deps.config ?? null, now, log });
    // 안내 댓글은 파일을 올린 뒤에 달아야 하므로, 다음 단계가 읽을 파일에 적어 둡니다.
    if (values.notes) writeJsonAtomic(path.resolve(values.notes), result.notes);
    if (result.changed) {
      recordRunStep(dirs.runs, kstDate(now()), { name: 'settle', startedAt, endedAt: kstIso(now()), ok: result.ok, summary: result.summary, apiCalls: rest.calls ?? 0, error: '' });
    }
    log(`검수 결과 반영을 ${result.ok ? '마쳤습니다' : '마쳤지만 문제가 있었습니다'}. ${result.summary}`);
    return result;
  } catch (e) {
    const summary = `검수 결과 반영에 실패했습니다: ${oneLine(String(e?.message ?? e), 300)}`;
    log(summary);
    return { ok: false, summary, changed: false };
  }
}

if (isMain(import.meta.url)) {
  const result = await main();
  process.exitCode = result.ok ? 0 : 1;
}
