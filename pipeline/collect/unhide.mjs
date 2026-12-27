// 숨긴 설치 안내("따라 하기")를 다시 보이게 합니다.
//
// 쓰는 법:  node pipeline/collect/unhide.mjs <slug>
//   예:     node pipeline/collect/unhide.mjs sergebulaev--linkedin-skills
//           (sergebulaev/linkedin-skills 처럼 저장소 이름으로 적어도 됩니다)
//
// 언제 쓰나요
//   수집은 저장소의 주인·번호·이름이 바뀌었거나, 한동안 사라졌다가 다시 나타나면 설치 안내를 숨깁니다
//   (status.installGuideHidden = true). 한 번 숨긴 것은 수집이 스스로 풀지 않습니다.
//   운영자가 GitHub 원본을 직접 다시 확인한 뒤, 문제가 없을 때만 이 명령으로 풉니다.
//
// 하는 일 (data/repos/<slug>.json 한 파일만 고칩니다. 인터넷에 나가지 않습니다)
//   1) status.installGuideHidden 을 끄고 사유(hideReason)를 지웁니다.
//   2) 기준을 지금 값으로 다시 잡습니다. 다음 수집은 이 기준과 견줘 "바뀌었는지"를 봅니다.
//      - 주인(ownerLogin)과 번호(repoId): 사실 파일에 적힌 지금 값(가장 최근 수집에서 받은 값)이 그대로 기준입니다.
//      - 이름: 저장소가 다른 이름으로 옮겨졌다면(status.movedTo) 그 이름을 status.acceptedFullName 에 적어,
//        같은 이름 때문에 다음 수집이 다시 숨기지 않게 합니다. 또 다른 이름으로 옮겨지면 다시 숨겨집니다.
//   3) updatedAt 은 건드리지 않습니다(이 값은 "별 수 등을 언제 받았는지"로 쓰이기 때문입니다).
//
// 풀 수 없는 경우: 지금 찾을 수 없는 저장소(status.exists = false). 사이트에는 다음 빌드부터 반영됩니다.
import path from 'node:path';
import { DIR } from '../lib/paths.mjs';
import { readJson } from '../lib/io.mjs';
import { isValidSlug, isValidFullName, toSlug } from '../lib/slug.mjs';
import { writeJsonAtomic, isMain, str } from './util.mjs';

/** 받은 글자를 slug 로 바꿉니다. 'Owner/Repo' 모양이면 slug 로 고치고, 쓸 수 없는 모양이면 null. */
export function toSlugArg(arg) {
  const v = str(arg).trim();
  if (isValidFullName(v)) return toSlug(v);
  const lower = v.toLowerCase();
  return isValidSlug(lower) ? lower : null;
}

/**
 * 사실 한 건의 숨김을 풉니다(파일을 쓰지 않는 순수 계산).
 * 돌려주는 값: { changed, facts, reason, baseline } 또는 { changed: false, why: 'gone' | 'not-hidden' }
 *   reason   = 풀기 전에 적혀 있던 숨긴 사유
 *   baseline = 다시 잡은 기준 { ownerLogin, repoId, fullName }
 */
export function unhideFacts(facts) {
  const status = facts?.status && typeof facts.status === 'object' ? facts.status : {};
  if (status.exists === false) return { changed: false, why: 'gone' };
  if (status.installGuideHidden !== true) return { changed: false, why: 'not-hidden' };

  const next = structuredClone(facts);
  next.status = { ...status, installGuideHidden: false, hideReason: '' };
  // 옮겨 간 이름이 있으면 그 이름을 받아들인 것으로 적습니다(없으면 따라가던 이름 그대로가 기준입니다).
  const moved = isValidFullName(status.movedTo) ? status.movedTo : '';
  if (moved) next.status.acceptedFullName = moved;
  return {
    changed: true,
    facts: next,
    reason: str(status.hideReason),
    baseline: { ownerLogin: str(facts.ownerLogin), repoId: Number.isFinite(facts.repoId) ? facts.repoId : null, fullName: moved || str(next.status.acceptedFullName) || str(facts.fullName) },
  };
}

/**
 * { ok, summary }를 돌려줍니다. 성공 0, 실패 1.
 * deps는 시험용입니다: { dirs, log, logError }
 */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log ?? ((line) => console.log(line));
  const logError = deps.logError ?? ((line) => console.error(line));
  const dirs = { ...DIR, ...(deps.dirs ?? {}) };
  const fail = (message) => {
    const summary = `설치 안내를 풀지 못했습니다: ${message}`;
    logError(summary);
    return { ok: false, summary };
  };

  const names = argv.filter((a) => !a.startsWith('--'));
  const unknown = argv.filter((a) => a.startsWith('--'));
  if (unknown.length) return fail(`모르는 옵션입니다: ${unknown[0]}`);
  if (names.length !== 1) return fail('저장소 하나의 slug 를 적어 주세요. 예: node pipeline/collect/unhide.mjs sergebulaev--linkedin-skills');
  const slug = toSlugArg(names[0]);
  if (!slug) return fail(`slug 모양이 아닙니다: ${names[0].slice(0, 80)} (예: sergebulaev--linkedin-skills)`);

  const file = path.join(dirs.repos, `${slug}.json`);
  let facts;
  try {
    facts = readJson(file, null);
  } catch {
    return fail(`${slug} 의 사실 파일이 깨져 있어 읽지 못했습니다.`);
  }
  if (!facts || typeof facts !== 'object' || Array.isArray(facts)) return fail(`${slug} 은(는) 추적 중인 저장소가 아닙니다(data/repos 에 파일이 없습니다).`);

  const r = unhideFacts(facts);
  if (!r.changed && r.why === 'gone') {
    return fail(`${slug} 은(는) 지금 찾을 수 없는 저장소라 풀 수 없습니다. 저장소가 다시 보이면 수집을 한 번 돌린 뒤 다시 해 주세요.`);
  }
  if (!r.changed) {
    const summary = `${slug} 의 설치 안내는 숨겨져 있지 않습니다. 바꾼 것이 없습니다.`;
    log(summary);
    return { ok: true, summary, changed: false };
  }

  writeJsonAtomic(file, r.facts);
  const b = r.baseline;
  let summary = `${slug} 의 설치 안내를 다시 보이게 했습니다.`;
  if (r.reason) summary += ` 풀기 전 사유: ${r.reason.slice(0, 300)}`;
  summary += ` 다시 잡은 기준 — 주인: ${b.ownerLogin || '모름'}, 저장소 번호: ${b.repoId ?? '모름'}, 이름: ${b.fullName || '모름'}.`;
  summary += ' 사이트에는 다음 빌드부터 반영됩니다.';
  log(summary);
  return { ok: true, summary, changed: true };
}

if (isMain(import.meta.url)) {
  const result = await main();
  process.exitCode = result.ok ? 0 : 1;
}
