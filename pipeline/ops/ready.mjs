#!/usr/bin/env node
// 배포 전 확인: 사이트를 열어도 될 만큼 config/site.json 이 채워졌는지 봅니다.
//
//   node pipeline/ops/ready.mjs
//
// 아래 가운데 하나라도 해당하면 Cloudflare 에 올리지 않습니다.
//   - url 이 비었거나, 내 컴퓨터 주소(localhost)이거나, https:// 로 시작하지 않음
//       → 공유 단추와 검색 엔진용 주소가 아무도 열 수 없는 주소가 됩니다.
//   - contactEmail 과 repoUrl 가운데 문의 화면에 나올 수 있는 것이 하나도 없음(둘 다 비었거나, 적었는데 모양이 틀림)
//       → 문의 화면이 "연락처 준비 중"이 되어, 삭제 요청이나 틀린 내용을 알릴 길이 없는 채로 열립니다.
//   하나는 맞고 다른 하나만 모양이 틀렸으면 올리되, 어떻게 적어야 하는지 알립니다.
// 아직 채우지 않은 것은 고장이 아니므로 성공(0)으로 끝내고, 무엇을 채워야 하는지만 알립니다.
// 결과는 자동 실행의 다음 단계가 읽도록 GITHUB_OUTPUT 에 ready=true 또는 ready=false 로 적습니다.
// 설정 파일을 읽을 수 없을 때만 실패(1)합니다.
import fs from 'node:fs';
import path from 'node:path';
import { DIR } from '../lib/paths.mjs';
import { readJson } from '../lib/io.mjs';
import { isValidFullName } from '../lib/slug.mjs';
import { isMain, isPlainObject, oneLine } from './util.mjs';

const text = (v) => (typeof v === 'string' ? v.trim() : '');

// 문의 화면(build/pages/static.mjs)이 연락처를 보여 줄지 정하는 규칙과 같습니다. 한쪽을 고치면 다른 쪽도 고칩니다(ready.test.mjs 가 견줍니다).
export const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
export const REPO_URL_RE = /^https:\/\/github\.com\/([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/;

/** 적어 둔 연락처를 봅니다. 돌려주는 값: { usable: 화면에 나올 연락처가 있는지, wrong: 모양이 틀린 것과 바르게 적는 법 } */
export function checkContacts(site) {
  const email = text(site?.contactEmail);
  const repo = text(site?.repoUrl);
  const m = REPO_URL_RE.exec(repo);
  const emailOk = EMAIL_RE.test(email);
  const repoOk = m !== null && isValidFullName(m[1]);
  const wrong = [];
  if (email !== '' && !emailOk) wrong.push(`contactEmail: 이메일 주소 모양이 아닙니다(지금: ${oneLine(email, 60)}). help@example.com 처럼 적어 주세요.`);
  if (repo !== '' && !repoOk) wrong.push(`repoUrl: 저장소 주소 모양이 아닙니다(지금: ${oneLine(repo, 60)}). https://github.com/계정이름/저장소이름 처럼 https:// 부터 저장소 이름까지 영문 그대로 적어 주세요.`);
  return { usable: emailOk || repoOk, wrong };
}

/** 내 컴퓨터나 집 안에서만 열리는 주소인지 */
function isLocalHost(host) {
  return /^(?:localhost|.+\.localhost|.+\.local|\[?::1\]?|0\.0\.0\.0|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+)$/i.test(host);
}

/** 채워야 할 것을 한국어 문장으로 돌려줍니다. 빈 배열이면 올려도 됩니다. */
export function missingForLaunch(site) {
  const out = [];
  const url = text(site?.url);
  let parsed = null;
  try {
    parsed = new URL(url);
  } catch {
    parsed = null;
  }
  if (url === '') out.push('url: 사이트 주소가 비어 있습니다. https:// 로 시작하는 진짜 주소를 적어 주세요.');
  else if (!parsed) out.push(`url: 주소로 읽을 수 없습니다(${oneLine(url, 60)}). https:// 로 시작하는 진짜 주소를 적어 주세요.`);
  else if (isLocalHost(parsed.hostname)) out.push(`url: 내 컴퓨터에서만 열리는 주소입니다(${oneLine(url, 60)}). https:// 로 시작하는 진짜 주소로 바꿔 주세요.`);
  else if (parsed.protocol !== 'https:') out.push(`url: https:// 로 시작해야 합니다(지금: ${oneLine(url, 60)}).`);
  const contacts = checkContacts(site);
  if (!contacts.usable) {
    if (contacts.wrong.length) out.push(...contacts.wrong);
    else out.push('contactEmail 또는 repoUrl: 둘 다 비어 있어, 삭제 요청이나 틀린 내용을 알릴 길이 없습니다. 하나는 적어 주세요.');
  }
  return out;
}

/** 실행 입구. deps는 시험용입니다: { dirs, env, log } */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log ?? ((line) => console.log(line));
  const env = deps.env ?? process.env;
  const dirs = deps.dirs ?? DIR;
  if (argv.length) {
    const summary = `모르는 옵션입니다: ${String(argv[0]).slice(0, 40)}`;
    log(summary);
    return { ok: false, ready: false, summary };
  }
  let site = null;
  let why = '';
  try {
    site = readJson(path.join(dirs.config, 'site.json'), null);
  } catch (e) {
    why = `: ${oneLine(String(e?.message ?? e), 160)}`;
  }
  if (!isPlainObject(site)) {
    const summary = `config/site.json 을 읽지 못했습니다${why}`;
    log(summary);
    return { ok: false, ready: false, summary };
  }
  const missing = missingForLaunch(site);
  const ready = missing.length === 0;
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `ready=${ready}\n`, 'utf8');
  const summary = ready ? '사이트 설정이 채워져 있어 올려도 됩니다.' : `아직 올리지 않습니다. config/site.json 에서 ${missing.length}가지를 채워 주세요.`;
  // GitHub 자동 실행에서는 실행 화면 위쪽에 노란 알림으로도 보입니다(% 와 줄바꿈은 정해진 모양으로 바꿔 적습니다).
  const show = (line) => log(env.GITHUB_ACTIONS === 'true' && !ready ? `::warning::${line.replaceAll('%', '%25').replace(/[\r\n]+/g, ' ')}` : line);
  show(summary);
  for (const m of missing) show(m);
  // 올릴 수는 있지만 고칠 것이 있을 때: 다른 연락처가 맞아서 막지 않은 틀린 값
  if (ready) for (const w of checkContacts(site).wrong) log(`확인 필요: ${w} 지금은 문의 화면에 나오지 않습니다.`);
  return { ok: true, ready, summary, missing };
}

if (isMain(import.meta.url)) {
  const result = await main();
  process.exitCode = result.ok ? 0 : 1;
}
