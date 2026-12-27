// 기간 순위를 계산해 data/rankings/latest.json 과 data/rankings/<날짜>.json 에 씁니다.
// 쓰는 법: node pipeline/rank/run.mjs [--date=YYYY-MM-DD]
// 인터넷을 쓰지 않습니다. 별 이력은 수집 담당이 data/stars 에 넣어 둔 것만 읽습니다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIR } from '../lib/paths.mjs';
import { kstDate, kstIso, addDays } from '../lib/kst.mjs';
import { readJson, writeText, listJsonNames, removeFile } from '../lib/io.mjs';
import { isValidSlug } from '../lib/slug.mjs';
import { computeRankings, isDateString, DEFAULT_LIMIT, PERIODS } from './compute.mjs';

/** 사람이 읽을 한국어 오류(종료 코드 1로 끝냄) */
class RankError extends Error {}

/** 옵션 읽기. 모르는 옵션은 그냥 지나칩니다(daily.mjs 가 수집용 옵션도 같이 넘기기 때문). */
function parseArgs(argv) {
  let date = null;
  for (const a of argv || []) {
    if (typeof a === 'string' && a.startsWith('--date=')) date = a.slice('--date='.length);
  }
  return { date };
}

/** 임시 파일에 다 쓴 뒤 이름을 바꿉니다. 중간에 실패해도 원래 파일은 그대로 남습니다. */
function writeJsonAtomic(p, obj) {
  const tmp = `${p}.${process.pid}.tmp`;
  try {
    writeText(tmp, JSON.stringify(obj, null, 2) + '\n');
    fs.renameSync(tmp, p);
  } catch (e) {
    removeFile(tmp);
    throw e;
  }
}

/** 깨진 파일 하나 때문에 전체가 멈추지 않도록, 못 읽으면 null 과 함께 경고를 남깁니다. */
function readJsonSafe(p, warnings, what) {
  try {
    return readJson(p, null);
  } catch {
    warnings.push(`${what} 파일을 읽지 못해 건너뜁니다: ${path.basename(p)}`);
    return null;
  }
}

/**
 * 파일을 읽어 순위를 계산하고 씁니다.
 * 돌려주는 값: { rankings, summary, warnings, wroteLatest }
 */
export function runRank({ date, dir = DIR, now = new Date() } = {}) {
  if (!isDateString(date)) throw new RankError(`날짜는 2026-12-27 같은 모양으로 적어 주세요: ${String(date).slice(0, 40)}`);
  const warnings = [];

  // 1. 그날 스냅샷 (없으면 계산하지 않습니다)
  let snapshot;
  try {
    snapshot = readJson(path.join(dir.snapshots, `${date}.json`), null);
  } catch {
    throw new RankError(`${date} 스냅샷 파일이 깨져 있어 읽지 못했습니다.`);
  }
  if (!snapshot) throw new RankError(`${date} 스냅샷이 없습니다. 먼저 수집(node pipeline/collect/run.mjs)을 돌려 주세요.`);
  if (!Array.isArray(snapshot.items)) throw new RankError(`${date} 스냅샷의 모양이 올바르지 않습니다(items 가 없습니다).`);

  // 2. 추적 중인 저장소와 별 기록
  const repos = [];
  const starsBySlug = {};
  for (const name of listJsonNames(dir.repos)) {
    if (!isValidSlug(name)) continue;
    const repo = readJsonSafe(path.join(dir.repos, `${name}.json`), warnings, '저장소 사실');
    if (!repo || typeof repo !== 'object' || Array.isArray(repo)) continue;
    repos.push({ ...repo, slug: name });
    const stars = readJsonSafe(path.join(dir.stars, `${name}.json`), warnings, '별 기록');
    if (stars && typeof stars === 'object') starsBySlug[name] = stars;
  }

  // 3. 전날 순위 (없으면 변동을 표시하지 않습니다)
  const prevRankings = readJsonSafe(path.join(dir.rankings, `${addDays(date, -1)}.json`), warnings, '전날 순위');

  // 4. 남길 개수: 50개. 화면에 쓰는 개수(rankTop)가 더 크면 그만큼
  const site = dir.config ? readJsonSafe(path.join(dir.config, 'site.json'), warnings, '사이트 설정') : null;
  const rankTop = Number.isInteger(site?.limits?.rankTop) ? site.limits.rankTop : 0;
  const limit = Math.max(DEFAULT_LIMIT, rankTop);

  // 5. 계산 (다 계산한 뒤에 씁니다)
  const rankings = computeRankings({ date, snapshot, repos, starsBySlug, prevRankings, limit, generatedAt: kstIso(now) });

  // 6. 쓰기: 날짜별 사본 → latest. 더 새로운 날짜의 latest 가 이미 있으면 덮어쓰지 않습니다.
  writeJsonAtomic(path.join(dir.rankings, `${date}.json`), rankings);
  const latestPath = path.join(dir.rankings, 'latest.json');
  const oldLatest = readJsonSafe(latestPath, [], '최신 순위');
  const wroteLatest = !(oldLatest && isDateString(oldLatest.date) && oldLatest.date > date);
  if (wroteLatest) writeJsonAtomic(latestPath, rankings);
  else warnings.push(`latest.json 은 더 새로운 날짜(${oldLatest.date})의 것이라 그대로 두었습니다.`);

  const parts = PERIODS.map((p) => {
    const period = rankings.periods[p.id];
    const mark = period.coverage === 'partial' ? '(일부 자료)' : period.coverage === 'none' ? '(자료 없음)' : '';
    return `${p.label} ${period.items.length}개${mark}`;
  });
  const summary = `${date} 순위: ${parts.join(', ')} · 추적 저장소 ${rankings.trackedCount}개`;
  return { rankings, summary, warnings, wroteLatest };
}

/**
 * 명령 줄에서 부르는 입구. 돌려주는 값: { ok, summary }
 * 둘째 인자는 시험용입니다(자료 폴더, 시각, 출력 함수를 바꿔 끼움).
 */
export async function main(argv = process.argv.slice(2), { dir = DIR, now = new Date(), out = console.log, err = console.error } = {}) {
  try {
    const args = parseArgs(argv);
    const date = args.date ?? kstDate(now);
    const { summary, warnings } = runRank({ date, dir, now });
    out(`순위 계산을 마쳤습니다. ${summary}`);
    for (const w of warnings) out(`참고: ${w}`);
    return { ok: true, summary };
  } catch (e) {
    const reason = e instanceof RankError ? e.message : `예상하지 못한 문제입니다: ${e?.message ?? e}`;
    const summary = `순위 계산에 실패했습니다. ${reason}`;
    err(summary);
    return { ok: false, summary };
  }
}

/** 이 파일이 직접 실행됐는지(다른 파일이 import 한 것이 아닌지) */
function isDirectRun() {
  if (typeof import.meta.main === 'boolean') return import.meta.main; // Node 24.2 이상
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  main().then(
    (r) => {
      process.exitCode = r.ok ? 0 : 1;
    },
    (e) => {
      console.error(`순위 계산에 실패했습니다. ${e?.message ?? e}`);
      process.exitCode = 1;
    },
  );
}
