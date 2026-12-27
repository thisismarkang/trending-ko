#!/usr/bin/env node
// 승인 요청(PR) 맞추기: 초안 하나마다 승인 요청 하나가 열려 있게 하고, 필요 없어진 요청은 닫습니다.
//
//   node pipeline/ops/prs.mjs [--notes=<파일>] [--max-new=<n>] [--max-open=<n>]
//   환경 변수: GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_REPOSITORY_OWNER (GitHub 자동 실행이 넣어 줍니다)
//
// 하는 일(순서대로)
//   1) --notes 로 받은 안내 댓글을 답니다(settle.mjs 가 남긴 것: "승인 처리했습니다", "되돌렸습니다" 등).
//   2) 열려 있는 승인 요청 가운데 필요 없어진 것을 닫습니다.
//        사이트에서 빼 달라는 요청을 받음(config/blocked.json 의 all) / 이미 승인됨(content/tools) / 버린 글(content/rejected)
//        / 초안이 없어짐 / 요청을 연 뒤 초안이 바뀜 / 같은 초안의 요청이 둘
//      요청을 연 뒤에 번역만 채워진 것은 닫지 않고, 같은 요청의 글을 그 자리에서 고칩니다(알림이 두 번 가지 않게).
//   3) 승인 요청이 없는 초안(content/drafts)마다 요청을 엽니다. 차례는 쉬운 도구와 업무 도구가 먼저입니다(proposalOrder).
//        가지 draft/<slug> 를 main 끝에서 만들고, 그 가지에서 초안을 content/tools/<slug>.json 으로 옮기고 review.status 를 approved 로 바꿉니다.
//        저장소 주인을 담당자로 지정합니다(휴대폰 GitHub 앱에 알림이 가게 하려는 것입니다).
//
// 지키는 것
//   - 이 저장소 안의 draft/ 가지에서 github-actions[bot] 이 연 요청만 다룹니다. 다른 사람이 연 요청은 건드리지 않습니다
//     (합쳐진 뒤 settle.mjs 가 그 글을 되돌렸을 때, 되돌렸다는 안내 댓글만 답니다).
//   - 이 프로그램은 파일을 고치지 않습니다. 읽기만 하고, 바꾸는 일은 모두 GitHub 호출로 합니다.
//   - 초안 파일은 이미 main 에 올라가 있어야 합니다(자동 실행에서 커밋·올리기 뒤에 이 프로그램을 돌립니다).
import path from 'node:path';
import { DIR } from '../lib/paths.mjs';
import { listJsonNames, readText } from '../lib/io.mjs';
import { loadConfig, latestSnapshot } from '../lib/store.mjs';
import { isValidSlug, isValidFullName, toSlug } from '../lib/slug.mjs';
import { loadBlocked } from '../draft/select.mjs';
import { createRest, actionsContext, RestError } from './rest.mjs';
import { branchFor, slugFromBranch, fingerprint, approvedVersion, buildPrTitle, buildPrBody, parsePrBody } from './pr-body.mjs';
import { isMain, isPlainObject, readJsonSafe, parseOptions, oneLine, isIsoTime } from './util.mjs';

export const BOT_LOGIN = 'github-actions[bot]';
export const BASE_BRANCH = 'main';
const DEFAULT_MAX_NEW = 10; // 한 번에 새로 여는 요청 수
const DEFAULT_MAX_OPEN = 20; // 열려 있을 수 있는 요청 수(알림이 쏟아지지 않게)
const WAIT_DAYS = 7; // 이보다 오래 기다린 초안은 한 단계 앞으로 당깁니다(뒤로만 밀리지 않게)

/** 우리 봇이 이 저장소의 draft/<slug> 가지에서 main 으로 연 승인 요청인지. 맞으면 slug, 아니면 null. */
export function botDraftSlug(pr, repo) {
  if (!isPlainObject(pr) || !isPlainObject(pr.user) || !isPlainObject(pr.head) || !isPlainObject(pr.base)) return null;
  if (pr.user.login !== BOT_LOGIN || pr.user.type !== 'Bot') return null;
  const headRepo = pr.head.repo?.full_name;
  if (typeof headRepo !== 'string' || headRepo.toLowerCase() !== String(repo).toLowerCase()) return null; // 복사본(fork)에서 온 요청은 다루지 않습니다.
  if (pr.base.ref !== BASE_BRANCH) return null;
  return slugFromBranch(pr.head.ref);
}

/**
 * 승인 요청 목록을 받아 우리 봇의 것만 고릅니다.
 *   withClosed: 닫힌 것(최근에 바뀐 순으로 200개까지)도 함께 받습니다.
 * 돌려주는 값: { open: [{ slug, pr }], closed: [{ slug, pr }], closedAll: 닫힌 요청 전부(남이 연 것도 포함) }
 */
export async function listDraftPrs(rest, { withClosed = false } = {}) {
  const pick = (list) => list.map((pr) => ({ slug: botDraftSlug(pr, rest.repo), pr })).filter((x) => x.slug);
  const open = pick(await rest.listPulls({ state: 'open', base: BASE_BRANCH, sort: 'created', direction: 'desc' }, { maxPages: 3 }));
  const closedAll = withClosed ? await rest.listPulls({ state: 'closed', base: BASE_BRANCH, sort: 'updated', direction: 'desc' }, { maxPages: 2 }) : [];
  return { open, closed: pick(closedAll), closedAll };
}

/** 폴더에서 이름이 slug 모양인 JSON 파일의 이름들 */
export function slugsIn(dir) {
  return listJsonNames(dir).filter(isValidSlug);
}

/** 초안 파일을 읽어 승인 요청을 열 수 있는 모양인지 봅니다. 아니면 null. */
export function readDraft(dirs, slug) {
  const d = readJsonSafe(path.join(dirs.drafts, `${slug}.json`));
  if (!isPlainObject(d) || d.slug !== slug || !isValidFullName(d.fullName) || toSlug(d.fullName) !== slug) return null;
  if (!isPlainObject(d.review) || d.review.status !== 'draft') return null;
  return d;
}

function todayItem(snapshot, slug) {
  const it = (snapshot?.items || []).find((x) => x && x.slug === slug);
  return it ? { rank: it.rank, starsToday: it.starsToday } : null;
}

const CLOSE_NOTE = {
  blocked: '사이트에서 빼 달라는 요청을 받은 저장소입니다(config/blocked.json). 이 요청은 닫습니다.',
  approved: '이 글은 이미 승인되어 공개 목록에 있습니다(PC 검수실에서 승인하셨거나 다른 요청으로 합쳐졌습니다). 이 요청은 닫습니다.',
  rejected: '이 글은 버린 글로 적혀 있습니다. 이 요청은 닫습니다.',
  missing: '이 요청이 가리키는 초안이 더 이상 없습니다. 이 요청은 닫습니다.',
  changed: '요청을 연 뒤에 초안이 바뀌었습니다. 이 요청은 닫고, 고친 글로 새 요청을 엽니다.',
  duplicate: '같은 초안의 승인 요청이 하나 더 있어 이 요청은 닫습니다.',
};

/**
 * 요청을 여는 차례. 하루에 여는 수가 정해져 있어, 이 사이트를 쓰는 분들께 바로 도움이 되는 것부터 보여 드리려는 것입니다.
 *   1) 쉬운 도구(개발자용·확인 중이 아님)이면서 업무 도구(업무 표시가 있거나 업무 주제로 더함) → 2) 둘 중 하나 → 3) 나머지
 *   같은 단계에서는 새로 쓴 것부터입니다(Trending 은 때가 지나면 관심이 줄기 때문입니다).
 *   어느 것도 빼지 않습니다. 개발자용 도구도 차례가 오면 똑같이 엽니다.
 *   waiting: [{ slug, draft, repo }]
 */
export function proposalOrder(waiting, now = new Date()) {
  const at = (w) => (typeof w.draft.ai?.generatedAt === 'string' ? w.draft.ai.generatedAt : '');
  const group = (w) => {
    const level = w.repo?.ease?.level;
    const easy = typeof level === 'string' && level !== 'dev' && level !== 'unknown';
    const work = (Array.isArray(w.draft.tasks) && w.draft.tasks.length > 0) || isPlainObject(w.repo?.expand);
    const late = isIsoTime(at(w)) && now.getTime() - Date.parse(at(w)) > WAIT_DAYS * 86400000;
    return Math.max(0, 2 - (easy ? 1 : 0) - (work ? 1 : 0) - (late ? 1 : 0));
  };
  return waiting
    .map((w) => ({ w, g: group(w) }))
    .sort((a, b) => a.g - b.g || at(b.w).localeCompare(at(a.w)) || a.w.slug.localeCompare(b.w.slug))
    .map((x) => x.w);
}

/**
 * 승인 요청을 지금 파일 상태에 맞춥니다.
 *   dirs: { drafts, tools, rejected, repos, config } 가 든 경로 묶음, rest: createRest() 결과, owner: 저장소 주인 이름
 *   notes: 먼저 달 안내 댓글 [{ number, body }], blocked: 빼 달라는 요청을 받은 저장소(loadBlocked 결과)
 * 돌려주는 값: { ok, summary, opened: [{ slug, number }], updated: 번역을 채워 고친 [{ slug, number }], closed: [{ slug, number, why }], commented, errors }
 */
export async function syncPrs({
  dirs = DIR,
  rest,
  owner,
  config = null,
  snapshot = undefined,
  notes = [],
  blocked = loadBlocked(dirs),
  maxNew = DEFAULT_MAX_NEW,
  maxOpen = DEFAULT_MAX_OPEN,
  now = () => new Date(),
  log = (line) => console.log(line),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  const errors = [];
  const opened = [];
  const updated = [];
  const closed = [];
  let commented = 0;
  const fail = (what, e) => {
    const message = `${what}: ${oneLine(String(e?.message ?? e), 240)}`;
    errors.push(message);
    log(message);
  };

  // ---- 1) 안내 댓글 ----
  for (const n of Array.isArray(notes) ? notes : []) {
    if (!isPlainObject(n) || !Number.isInteger(n.number) || typeof n.body !== 'string' || !n.body.trim()) continue;
    try {
      await rest.addComment(n.number, n.body);
      commented++;
    } catch (e) {
      fail(`${n.number}번 요청에 안내 댓글을 달지 못했습니다`, e);
    }
  }

  // ---- 2) 필요 없어진 요청 닫기 ----
  const drafts = new Set(slugsIn(dirs.drafts));
  const tools = new Set(slugsIn(dirs.tools));
  const rejected = new Set(slugsIn(dirs.rejected));
  const { open } = await listDraftPrs(rest);
  const kept = new Map(); // slug -> 열려 있는 요청 번호
  const refill = []; // 번역만 채워져 글을 고칠 요청

  const close = async (slug, pr, why) => {
    try {
      await rest.addComment(pr.number, CLOSE_NOTE[why]);
      await rest.updatePull(pr.number, { state: 'closed' });
      closed.push({ slug, number: pr.number, why });
      log(`닫음 ${slug} (${pr.number}번): ${CLOSE_NOTE[why]}`);
      return true;
    } catch (e) {
      fail(`${slug} 요청(${pr.number}번)을 닫지 못했습니다`, e);
      return false;
    }
  };

  // 목록은 새로 연 순서입니다. 같은 초안의 요청이 여럿이면 가장 새것만 남깁니다.
  for (const { slug, pr } of open) {
    let why = '';
    if (blocked.get(slug) === 'all') why = 'blocked';
    else if (tools.has(slug)) why = 'approved';
    else if (rejected.has(slug)) why = 'rejected';
    else if (!drafts.has(slug)) why = 'missing';
    else if (kept.has(slug)) why = 'duplicate';
    else {
      const draft = readDraft(dirs, slug);
      const shown = parsePrBody(pr.body);
      if (!draft) why = 'changed';
      else if (shown.sha256 !== fingerprint(draft)) {
        if (draft.translation !== null && shown.sha256 === fingerprint({ ...draft, translation: null })) refill.push({ slug, pr, draft, ticked: Object.values(shown.boxes).some(Boolean) });
        else why = 'changed';
      }
    }
    if (!why) {
      kept.set(slug, pr.number);
      continue;
    }
    const done = await close(slug, pr, why);
    if (!done) {
      kept.set(slug, pr.number); // 닫지 못했으면 새 요청을 겹쳐 열지 않습니다.
    } else if (why !== 'duplicate' && why !== 'changed') {
      // 다시 쓸 일이 없는 가지는 지웁니다(바뀐 초안의 가지는 아래에서 새 커밋으로 옮깁니다).
      try {
        await rest.deleteBranch(branchFor(slug));
      } catch (e) {
        fail(`${slug} 가지를 지우지 못했습니다`, e);
      }
    }
  }

  // ---- 3) 요청이 없는 초안에 요청 열기 ----
  const waiting = [];
  for (const slug of drafts) {
    if (kept.has(slug) || tools.has(slug) || rejected.has(slug) || blocked.get(slug) === 'all') continue;
    const draft = readDraft(dirs, slug);
    if (!draft) {
      log(`건너뜀 ${slug}: 초안 파일을 읽을 수 없거나 모양이 맞지 않습니다.`);
      continue;
    }
    waiting.push({ slug, draft, repo: readJsonSafe(path.join(dirs.repos, `${slug}.json`)) });
  }

  const room = Math.max(0, Math.min(maxNew, maxOpen - kept.size));
  const todo = proposalOrder(waiting, now()).slice(0, room);
  const held = waiting.length - todo.length;

  if (todo.length || refill.length) {
    const cfg = config || loadConfig();
    const snap = snapshot !== undefined ? snapshot : latestSnapshot();
    let baseSha = null;
    let baseTree = null;
    try {
      baseSha = await rest.getBranchSha(BASE_BRANCH);
      if (!baseSha) throw new Error(`${BASE_BRANCH} 가지를 찾지 못했습니다.`);
      baseTree = (await rest.getCommit(baseSha))?.tree?.sha;
      if (typeof baseTree !== 'string' || !baseTree) throw new Error(`${BASE_BRANCH} 가지의 파일 묶음을 읽지 못했습니다.`);
    } catch (e) {
      fail('승인 요청을 만들 준비를 하지 못했습니다', e);
    }

    const bodyOf = (slug, draft) => {
      const repoFacts = readJsonSafe(path.join(dirs.repos, `${slug}.json`));
      return buildPrBody({ draft, repo: isPlainObject(repoFacts) ? repoFacts : null, config: cfg, today: todayItem(snap, slug) });
    };
    /** 가지 draft/<slug> 를 main 끝에서 다시 만들고, 초안을 승인된 자리로 옮긴 커밋 하나를 올립니다. */
    const putBranch = async (slug, draft) => {
      const tree = await rest.createTree({
        baseTree,
        entries: [
          { path: `content/drafts/${slug}.json`, mode: '100644', type: 'blob', sha: null },
          { path: `content/tools/${slug}.json`, mode: '100644', type: 'blob', content: `${JSON.stringify(approvedVersion(draft), null, 2)}\n` },
        ],
      });
      // 커밋 글에는 slug 만 넣습니다(바깥 글이 들어가면 사람을 부르거나 다른 글에 연결될 수 있습니다).
      const commit = await rest.createCommit({ message: `글 승인 요청: ${slug}`, tree: tree.sha, parents: [baseSha] });
      await rest.setBranch(branchFor(slug), commit.sha);
    };

    // ---- 번역이 채워진 요청 고치기 ----
    // 도중에 멈춰 글과 본문이 어긋나면, 그때 합쳐도 지문이 맞지 않아 settle.mjs 가 초안으로 되돌립니다. 다음 실행이 다시 고칩니다.
    for (const { slug, pr, draft, ticked } of baseTree ? refill : []) {
      try {
        const body = bodyOf(slug, draft);
        await putBranch(slug, draft);
        await rest.updatePull(pr.number, { title: buildPrTitle(draft), body });
        updated.push({ slug, number: pr.number });
        log(`번역을 채워 고침 ${slug} (${pr.number}번)`);
        if (ticked) {
          await rest.addComment(pr.number, '설명서 번역이 채워져 이 요청의 글을 고쳤습니다. 다른 글은 그대로입니다. 확인 상자의 표시가 지워졌으니, 본문을 다시 보시고 표시해 주세요.');
          commented++;
        }
      } catch (e) {
        fail(`${slug} 요청(${pr.number}번)에 번역을 채우지 못했습니다`, e);
      }
      await sleep(1000);
    }

    // ---- 새 요청 열기 ----
    for (const { slug, draft } of baseTree ? todo : []) {
      const branch = branchFor(slug);
      try {
        const body = bodyOf(slug, draft);
        await putBranch(slug, draft);
        const pr = await rest.createPull({ title: buildPrTitle(draft), head: branch, base: BASE_BRANCH, body });
        opened.push({ slug, number: pr.number });
        log(`엶 ${slug} (${pr.number}번)`);
        try {
          await rest.addAssignees(pr.number, [owner]);
        } catch (e) {
          fail(`${slug} 요청(${pr.number}번)에 담당자를 지정하지 못했습니다`, e);
        }
      } catch (e) {
        fail(`${slug} 승인 요청을 열지 못했습니다`, e);
        if (e instanceof RestError && (e.status === 403 || e.status === 401)) {
          log('저장소 설정에서 "Allow GitHub Actions to create and approve pull requests"가 켜져 있는지 확인해 주세요(docs/처음설정.md).');
          break; // 권한 문제는 다음 것도 똑같이 실패합니다.
        }
      }
      await sleep(1000); // 글을 너무 빠르게 만들면 GitHub가 잠시 막습니다.
    }
  }

  const parts = [`승인 요청 ${opened.length}개 엶`, `${closed.length}개 닫음`];
  if (updated.length) parts.push(`${updated.length}개는 번역을 채워 고침`);
  if (commented) parts.push(`안내 댓글 ${commented}개`);
  if (held > 0) parts.push(`${held}개는 열려 있는 요청이 많아 다음으로 미룸`);
  if (errors.length) parts.push(`문제 ${errors.length}건`);
  const summary = `${parts.join(', ')}. (열려 있는 요청 ${kept.size + opened.length}개)`;
  return { ok: errors.length === 0, summary, opened, updated, closed, commented, held, errors };
}

/** 실행 입구. deps는 시험용입니다: { env, dirs, rest, config, snapshot, log, sleep } */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log ?? ((line) => console.log(line));
  const { values, errors } = parseOptions(argv, { notes: 'string', 'max-new': 'int', 'max-open': 'int' });
  if (errors.length) {
    for (const e of errors) log(e);
    return { ok: false, summary: errors.join(' ') };
  }
  try {
    const ctx = actionsContext(deps.env ?? process.env);
    const rest = deps.rest ?? createRest({ token: ctx.token, repo: ctx.repo });
    let notes = [];
    if (values.notes) {
      const raw = readText(path.resolve(values.notes), null);
      if (raw !== null) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) notes = parsed;
        } catch {
          log('안내 댓글 파일을 읽지 못해 댓글은 달지 않습니다.');
        }
      }
    }
    const result = await syncPrs({
      dirs: deps.dirs ?? DIR,
      rest,
      owner: ctx.owner,
      config: deps.config ?? null,
      snapshot: deps.snapshot,
      notes,
      ...(values['max-new'] !== undefined ? { maxNew: values['max-new'] } : {}),
      ...(values['max-open'] !== undefined ? { maxOpen: values['max-open'] } : {}),
      log,
      ...(deps.sleep ? { sleep: deps.sleep } : {}),
    });
    log(`승인 요청 맞추기를 ${result.ok ? '마쳤습니다' : '마쳤지만 문제가 있었습니다'}. ${result.summary}`);
    return result;
  } catch (e) {
    const summary = `승인 요청 맞추기에 실패했습니다: ${oneLine(String(e?.message ?? e), 300)}`;
    log(summary);
    return { ok: false, summary };
  }
}

if (isMain(import.meta.url)) {
  const result = await main();
  process.exitCode = result.ok ? 0 : 1;
}
