#!/usr/bin/env node
// 올리기: 자동 실행(GitHub Actions)이 만든 파일을 main 에 커밋하고 올립니다.
//
//   node pipeline/ops/commit.mjs --message=<커밋 글> --paths=data,content/drafts
//
// 하는 일
//   1) 정해진 폴더에서 바뀐 것만 담습니다. 바뀐 것이 없으면 아무것도 하지 않고 0으로 끝냅니다.
//   2) github-actions[bot] 이름으로 커밋합니다. 커밋 글 뒤에는 한국 날짜가 붙습니다.
//   3) main 에 올립니다. 그 사이 다른 커밋(운영자가 PC에서 올린 것 등)이 먼저 들어가 거절되면,
//      새로 받아 그 위에 다시 얹은 뒤 올립니다. 5번까지 해 봅니다.
//
// 지키는 것
//   - 담을 수 있는 폴더는 아래 ALLOWED_PATHS 뿐입니다. 프로그램 파일이나 자동 실행 설정은 이 길로 올라가지 않습니다.
//   - 억지로 덮어쓰지(--force) 않습니다. 같은 파일을 양쪽에서 고쳐 저절로 합칠 수 없으면 그만두고 1로 끝냅니다.
//     그러면 뒤의 배포도 돌지 않고, 알림(report.mjs)이 갑니다.
//   - 이 PC에서 손으로 돌리지 않습니다. 자동 실행 안(GITHUB_ACTIONS=true)에서만 움직입니다.
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from '../lib/paths.mjs';
import { kstDate } from '../lib/kst.mjs';
import { exists } from '../lib/io.mjs';
import { isMain, parseOptions, oneLine } from './util.mjs';

export const ALLOWED_PATHS = ['data', 'content/drafts', 'content/tools', 'content/rejected'];
const BRANCH = 'main';
const MAX_TRIES = 5;
// 자동 실행 봇의 이름과 주소. actions/checkout 안내에 나온 값입니다.
const BOT_NAME = 'github-actions[bot]';
const BOT_EMAIL = '41898282+github-actions[bot]@users.noreply.github.com';

/** git 을 한 번 부릅니다. 돌려주는 값: { code, out, err } */
function realGit(args) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' } });
  return { code: r.status ?? 1, out: r.stdout ?? '', err: r.stderr || r.error?.message || '' };
}

/**
 * 돌려주는 값: { ok, summary, committed, tries }
 *   git: (인자 배열) => { code, out, err }  — 시험에서는 가짜를 넣습니다.
 */
export async function commitAndPush({ message, paths, git = realGit, hasPath = (p) => exists(path.join(ROOT, p)), now = () => new Date(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {} }) {
  const bad = paths.filter((p) => !ALLOWED_PATHS.includes(p));
  if (!paths.length || bad.length) throw new Error(`올릴 수 있는 폴더가 아닙니다: ${bad.join(', ').slice(0, 120) || '(비어 있음)'}`);
  const run = (args, what) => {
    const r = git(args);
    if (r.code !== 0) throw new Error(`${what}: ${oneLine(r.err || r.out, 240) || `종료 코드 ${r.code}`}`);
    return r.out;
  };

  // 없는 폴더를 넘기면 git 이 오류를 내므로, 지금 있거나 전에 올린 적이 있는 폴더만 담습니다(마지막 파일이 지워진 폴더도 담겨야 합니다).
  const usable = paths.filter((p) => hasPath(p) || run(['ls-files', '--', p], '올라간 파일 목록을 읽지 못했습니다').trim() !== '');
  if (usable.length) run(['add', '-A', '--', ...usable], '바뀐 파일을 담지 못했습니다');
  const staged = git(['diff', '--cached', '--quiet']);
  if (staged.code === 0) return { ok: true, committed: false, tries: 0, summary: '바뀐 것이 없어 올리지 않았습니다.' };
  if (staged.code !== 1) throw new Error(`바뀐 파일을 확인하지 못했습니다: ${oneLine(staged.err, 240)}`);

  const title = `${oneLine(message, 80)} (${kstDate(now())})`;
  run(['-c', `user.name=${BOT_NAME}`, '-c', `user.email=${BOT_EMAIL}`, 'commit', '-m', title], '커밋하지 못했습니다');

  let last = '';
  for (let i = 1; i <= MAX_TRIES; i++) {
    const pushed = git(['push', 'origin', `HEAD:refs/heads/${BRANCH}`]);
    if (pushed.code === 0) return { ok: true, committed: true, tries: i, summary: `올렸습니다: ${title}${i > 1 ? ` (${i}번째에 성공)` : ''}` };
    last = oneLine(pushed.err || pushed.out, 240);
    if (i === MAX_TRIES) break;
    log(`올리기가 거절돼 새로 받아 다시 올립니다(${i}번째): ${last}`);
    await sleep(1500 * i);
    run(['fetch', '--no-tags', 'origin', BRANCH], '새로 받지 못했습니다');
    const rebased = git(['-c', `user.name=${BOT_NAME}`, '-c', `user.email=${BOT_EMAIL}`, 'rebase', 'FETCH_HEAD']);
    if (rebased.code !== 0) {
      git(['rebase', '--abort']);
      throw new Error('같은 파일을 다른 커밋에서도 고쳐 저절로 합칠 수 없습니다. 올리지 않고 그만둡니다. 다음 실행 때 새로 만듭니다.');
    }
  }
  throw new Error(`${MAX_TRIES}번 해 봤지만 올리지 못했습니다: ${last}`);
}

/** 실행 입구. deps는 시험용입니다: { env, git, hasPath, now, sleep, log } */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log ?? ((line) => console.log(line));
  const env = deps.env ?? process.env;
  const { values, errors } = parseOptions(argv, { message: 'string', paths: 'string' });
  if (!errors.length && (!values.message || !values.paths)) errors.push('--message=<커밋 글> 과 --paths=<폴더,폴더> 를 적어 주세요.');
  if (errors.length) {
    for (const e of errors) log(e);
    return { ok: false, summary: errors.join(' ') };
  }
  try {
    if (env.GITHUB_ACTIONS !== 'true') throw new Error('이 프로그램은 GitHub 자동 실행 안에서만 씁니다. PC에서 고친 것은 GitHub Desktop으로 올려 주세요.');
    const result = await commitAndPush({
      message: values.message,
      paths: values.paths.split(',').map((p) => p.trim()).filter(Boolean),
      ...(deps.git ? { git: deps.git } : {}),
      ...(deps.hasPath ? { hasPath: deps.hasPath } : {}),
      ...(deps.now ? { now: deps.now } : {}),
      ...(deps.sleep ? { sleep: deps.sleep } : {}),
      log,
    });
    log(result.summary);
    return result;
  } catch (e) {
    const summary = `올리기에 실패했습니다: ${oneLine(String(e?.message ?? e), 300)}`;
    log(summary);
    return { ok: false, committed: false, summary };
  }
}

if (isMain(import.meta.url)) {
  const result = await main();
  process.exitCode = result.ok ? 0 : 1;
}
