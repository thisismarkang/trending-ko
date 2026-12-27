#!/usr/bin/env node
// 알림: 자동 실행(GitHub Actions)의 맨 끝 작업이 부릅니다.
//
//   node pipeline/ops/report.mjs --kind=daily|drafts|publish [--ping]
//   환경 변수
//     RESULTS            앞 작업들의 결과(자동 실행의 `toJSON(needs)` 그대로). 예: {"collect":{"result":"success","outputs":{}}}
//     GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_REPOSITORY_OWNER, GITHUB_SERVER_URL, GITHUB_RUN_ID
//     HEALTHCHECK_URL    생존 신호 주소(선택). --ping 을 준 실행에서, 성공했을 때만 한 번 부릅니다.
//
// 실패했을 때: 종류마다 정해진 제목의 알림 글(이슈)을 하나 만들고 저장소 주인을 담당자로 지정합니다.
//   같은 제목의 알림 글이 이미 열려 있으면 새로 만들지 않고 거기에 댓글을 답니다(주인을 불러 휴대폰 알림이 가게 합니다).
// 성공했을 때: 열려 있던 알림 글이 있으면 "다시 성공했습니다"라고 적고 닫습니다. 그리고 생존 신호를 보냅니다.
//   생존 신호는 GitHub 밖에서 "오늘 돌았다"를 확인하는 장치입니다. 자동 실행이 아예 돌지 않으면 알림 글도 만들어지지 않기 때문입니다.
//
// 지키는 것
//   - 알림 글은 우리 봇(github-actions[bot])이 만든 것만 찾습니다. 다른 사람이 같은 제목으로 글을 써도 거기에 댓글을 달지 않습니다.
//   - 생존 신호 주소는 비밀값입니다. 화면이나 기록에 찍지 않습니다. https 주소만 부릅니다.
import { kstHuman } from '../lib/kst.mjs';
import { createRest, actionsContext } from './rest.mjs';
import { isMain, isPlainObject, parseOptions, oneLine } from './util.mjs';

const BOT_LOGIN = 'github-actions[bot]';

/** 종류마다: 알림 글 제목, 사람이 읽는 이름, 작업 이름의 한국어 */
export const KINDS = {
  daily: {
    title: '[자동 알림] 매일 수집이 실패했습니다',
    name: '매일 수집',
    jobs: { collect: '수집과 순위 계산', deploy: '시험·검사·배포', watch: '공개한 저장소 감시' },
    help: '사이트는 마지막으로 성공한 날의 모습 그대로 남아 있습니다.',
  },
  drafts: {
    title: '[자동 알림] AI 초안 만들기가 실패했습니다',
    name: 'AI 초안과 승인 요청',
    jobs: { write: 'AI 초안 쓰기', propose: '초안 검사와 승인 요청 열기' },
    help: '오늘 새 승인 요청이 오지 않을 수 있습니다. 이미 공개된 글에는 영향이 없습니다.',
  },
  publish: {
    title: '[자동 알림] 변경 반영(배포)이 실패했습니다',
    name: '변경 반영',
    jobs: { settle: '검수 결과 반영', deploy: '시험·검사·배포', prs: '승인 요청 열기·닫기' },
    help: '방금 올린 변경이나 승인이 아직 사이트에 반영되지 않았을 수 있습니다.',
  },
};

// 까닭이 거의 정해져 있는 실패에 덧붙이는 한 줄
const PR_HINT = '승인 요청을 열지 못했다면 먼저 저장소 설정(Settings → Actions → General)의 "Allow GitHub Actions to create and approve pull requests"에 표시가 있는지 봅니다. 켠 뒤 Actions 탭에서 이 실행을 다시 돌립니다.';
const HINTS = { prs: PR_HINT, propose: PR_HINT };
// 작업은 성공으로 끝났지만 안쪽 단계가 실패했을 때, 그 작업이 내보내는 값의 이름(값은 'failure')
const SOFT_STEPS = ['watch', 'prs'];

/**
 * 앞 작업들의 결과를 읽어 성공·실패를 가립니다.
 * 돌려주는 값: { state: 'failed' | 'ok' | 'neutral', failed: [작업 이름] }
 *   failed: 실패한 작업이 하나라도 있음(작업이 내보낸 값 가운데 watch 나 prs 가 failure 인 것도 포함)
 *   neutral: 실패는 없지만 취소된 작업이 있어 성공이라고 할 수 없음(배포만 취소된 것은 더 새 배포가 대신하므로 성공으로 칩니다)
 */
export function judge(results) {
  const failed = [];
  let cancelled = false;
  let succeeded = 0;
  for (const [job, r] of Object.entries(isPlainObject(results) ? results : {})) {
    const result = isPlainObject(r) ? r.result : '';
    if (result === 'failure') failed.push(job);
    else if (result === 'success') succeeded++;
    else if (result === 'cancelled' && job !== 'deploy') cancelled = true;
    const outputs = isPlainObject(r) && isPlainObject(r.outputs) ? r.outputs : {};
    for (const step of SOFT_STEPS) if (outputs[step] === 'failure') failed.push(step);
  }
  if (failed.length) return { state: 'failed', failed };
  if (cancelled || succeeded === 0) return { state: 'neutral', failed };
  return { state: 'ok', failed };
}

function runUrl(env) {
  const server = String(env.GITHUB_SERVER_URL ?? 'https://github.com').replace(/\/+$/, '');
  const repo = String(env.GITHUB_REPOSITORY ?? '');
  const id = String(env.GITHUB_RUN_ID ?? '');
  return /^https:\/\/[A-Za-z0-9.-]+$/.test(server) && /^\d+$/.test(id) ? `${server}/${repo}/actions/runs/${id}` : '';
}

/** 우리 봇이 만든, 제목이 똑같은 열린 알림 글을 찾습니다. 없으면 null. */
export async function findOpenAlert(rest, title) {
  const issues = await rest.listIssues({ state: 'open', sort: 'created', direction: 'desc' }, { maxPages: 3 });
  return (
    issues.find(
      (i) => isPlainObject(i) && !i.pull_request && i.title === title && isPlainObject(i.user) && i.user.login === BOT_LOGIN && i.user.type === 'Bot',
    ) || null
  );
}

/**
 * 생존 신호를 한 번 보냅니다. 돌려주는 값: 'sent' | 'skipped' | 'failed'
 * 주소가 없으면 건너뜁니다. 주소 값은 어디에도 찍지 않습니다.
 */
export async function ping(url, { fetchImpl = fetch, timeoutMs = 10000, retries = 2, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const raw = typeof url === 'string' ? url.trim() : '';
  if (!raw) return 'skipped';
  let target;
  try {
    target = new URL(raw);
  } catch {
    return 'failed';
  }
  if (target.protocol !== 'https:') return 'failed';
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchImpl(target.href, { method: 'GET', signal: AbortSignal.timeout(timeoutMs) });
      if (res.status >= 200 && res.status < 300) return 'sent';
    } catch {
      // 아래에서 잠깐 쉬고 다시 해 봅니다.
    }
    if (attempt < retries) await sleep(2000 * (attempt + 1));
  }
  return 'failed';
}

/**
 * 돌려주는 값: { ok, summary, state, action }
 *   action: 'created' | 'commented' | 'closed' | 'none'
 */
export async function report({ kind, results, rest, owner, env = {}, now = () => new Date(), doPing = false, fetchImpl = fetch, sleep, log = () => {} }) {
  const k = KINDS[kind];
  if (!k) throw new Error(`--kind 는 ${Object.keys(KINDS).join(', ')} 가운데 하나여야 합니다.`);
  const { state, failed } = judge(results);
  const when = kstHuman(now().toISOString());
  const link = runUrl(env);

  if (state === 'failed') {
    const jobs = [...new Set(failed)];
    const names = jobs.map((j) => k.jobs[j] || j);
    const hints = [...new Set(jobs.map((j) => HINTS[j]).filter(Boolean))];
    const lines = [
      `${when} 실행에서 실패했습니다.`,
      '',
      `- 실패한 작업: ${names.join(', ')}`,
      link ? `- 실행 기록: ${link}` : '- 실행 기록: 저장소의 Actions 탭에서 가장 최근 실행을 봅니다.',
      `- ${k.help}`,
      ...hints.map((h) => `- ${h}`),
      '- 어떻게 하면 되는지는 docs/운영안내서.md 의 "고장 났을 때"에 있습니다.',
      '',
      '다음 실행이 성공하면 이 글은 자동으로 닫힙니다.',
    ];
    const existing = await findOpenAlert(rest, k.title);
    if (existing) {
      // 주인을 불러(@) 휴대폰 알림이 가게 합니다. 주인 이름은 GitHub가 준 값을 모양 검사한 것입니다.
      await rest.addComment(existing.number, [`@${owner} 또 실패했습니다.`, '', ...lines].join('\n'));
      log(`알림 글(${existing.number}번)에 댓글을 달았습니다.`);
      return { ok: true, state, action: 'commented', summary: `${k.name} 실패를 알림 글 ${existing.number}번에 댓글로 알렸습니다.` };
    }
    const made = await rest.createIssue({ title: k.title, body: lines.join('\n'), assignees: [owner] });
    log(`알림 글(${made?.number}번)을 만들었습니다.`);
    return { ok: true, state, action: 'created', summary: `${k.name} 실패를 알림 글 ${made?.number}번으로 알렸습니다.` };
  }

  if (state === 'neutral') {
    return { ok: true, state, action: 'none', summary: `${k.name}: 취소됐거나 실행된 작업이 없어 알리지 않습니다.` };
  }

  // 성공: 열려 있던 알림 글을 닫고, 생존 신호를 보냅니다.
  let action = 'none';
  const existing = await findOpenAlert(rest, k.title);
  if (existing) {
    await rest.addComment(existing.number, `${when} 실행이 다시 성공했습니다. 이 글을 닫습니다.${link ? `\n\n실행 기록: ${link}` : ''}`);
    await rest.updateIssue(existing.number, { state: 'closed', state_reason: 'completed' });
    action = 'closed';
    log(`다시 성공해서 알림 글(${existing.number}번)을 닫았습니다.`);
  }
  let pingNote = '';
  if (doPing) {
    const sent = await ping(env.HEALTHCHECK_URL, { fetchImpl, ...(sleep ? { sleep } : {}) });
    pingNote = sent === 'sent' ? ' 생존 신호를 보냈습니다.' : sent === 'skipped' ? ' 생존 신호 주소가 없어 보내지 않았습니다.' : ' 생존 신호를 보내지 못했습니다(주소가 https 로 시작하는지, 서비스가 살아 있는지 확인해 주세요).';
  }
  return { ok: true, state, action, summary: `${k.name} 성공.${action === 'closed' ? ' 열려 있던 알림 글을 닫았습니다.' : ''}${pingNote}` };
}

/** 실행 입구. deps는 시험용입니다: { env, rest, fetchImpl, now, log, sleep } */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log ?? ((line) => console.log(line));
  const env = deps.env ?? process.env;
  const { values, errors } = parseOptions(argv, { kind: 'string', ping: 'flag' });
  if (!values.kind && !errors.length) errors.push('--kind=daily|drafts|publish 를 적어 주세요.');
  if (errors.length) {
    for (const e of errors) log(e);
    return { ok: false, summary: errors.join(' ') };
  }
  try {
    let results;
    try {
      results = JSON.parse(String(env.RESULTS ?? ''));
    } catch {
      throw new Error('환경 변수 RESULTS 를 읽지 못했습니다(자동 실행의 toJSON(needs) 값이어야 합니다).');
    }
    const ctx = actionsContext(env);
    const rest = deps.rest ?? createRest({ token: ctx.token, repo: ctx.repo, ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}) });
    const result = await report({
      kind: values.kind,
      results,
      rest,
      owner: ctx.owner,
      env,
      now: deps.now ?? (() => new Date()),
      doPing: values.ping === true,
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      ...(deps.sleep ? { sleep: deps.sleep } : {}),
      log,
    });
    log(result.summary);
    return result;
  } catch (e) {
    const summary = `알림을 보내지 못했습니다: ${oneLine(String(e?.message ?? e), 300)}`;
    log(summary);
    return { ok: false, summary };
  }
}

if (isMain(import.meta.url)) {
  const result = await main();
  process.exitCode = result.ok ? 0 : 1;
}
