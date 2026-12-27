// 오늘 Trending에 없는 추적 저장소들의 별 수를 묶음으로 받아 옵니다.
// GitHub 열쇠(GITHUB_TOKEN)가 있을 때만 GraphQL로 50개씩 한 번에 묻습니다. 열쇠가 없으면 건너뜁니다.
import path from 'node:path';
import { readJson, listJsonNames } from '../lib/io.mjs';
import { isValidFullName, isValidSlug } from '../lib/slug.mjs';
import { RateLimitError } from '../lib/github.mjs';
import { numOrNull } from './util.mjs';

export const BATCH_SIZE = 50;

/** 저장소 이름들로 별칭(r0, r1 …) 조회문을 만듭니다. 이름은 형식 검사를 통과한 것만 넣습니다. */
export function buildBatchQuery(fullNames) {
  const parts = fullNames.map((fullName, i) => {
    if (!isValidFullName(fullName)) throw new Error(`저장소 이름 형식이 아닙니다: ${String(fullName).slice(0, 80)}`);
    const [owner, name] = fullName.split('/');
    return `r${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { stargazerCount forkCount }`;
  });
  return `query {\n  ${parts.join('\n  ')}\n}`;
}

/**
 * 저장소 이름 목록의 별 수를 받습니다.
 * 돌려주는 값: { counts: Map<fullName, { starsTotal, forks }>, notFound: [fullName], limited: 한도로 멈췄으면 true }
 */
export async function fetchStarCounts({ fullNames, gh, chunkSize = BATCH_SIZE }) {
  const counts = new Map();
  const notFound = [];
  let limited = false;
  for (let i = 0; i < fullNames.length; i += chunkSize) {
    const chunk = fullNames.slice(i, i + chunkSize);
    let res;
    try {
      res = await gh.graphql(buildBatchQuery(chunk));
    } catch (e) {
      if (e instanceof RateLimitError) {
        limited = true;
        break;
      }
      throw e;
    }
    if (!res.data || typeof res.data !== 'object') throw new Error('묶음 조회의 답을 읽지 못했습니다.');
    chunk.forEach((fullName, j) => {
      const node = res.data[`r${j}`];
      const starsTotal = numOrNull(node?.stargazerCount);
      if (starsTotal === null) notFound.push(fullName);
      else counts.set(fullName, { starsTotal, forks: numOrNull(node.forkCount) });
    });
  }
  return { counts, notFound, limited };
}

/**
 * 추적 중인 저장소(data/repos) 가운데 오늘 스냅샷에 없는 것들의 오늘 별 수를 받아 돌려줍니다.
 * 파일은 쓰지 않습니다. 쓰는 일은 run.mjs가 한 번에 합니다.
 * 돌려주는 값: { skipped, note, updates: [{ slug, starsTotal }], notFound, limited }
 */
export async function runBatch({ gh, reposDir, todaySlugs = new Set() }) {
  const targets = [];
  for (const slug of listJsonNames(reposDir)) {
    if (!isValidSlug(slug) || todaySlugs.has(slug)) continue;
    const repo = readJson(path.join(reposDir, `${slug}.json`), null);
    if (!repo || repo.status?.exists === false || !isValidFullName(repo.fullName)) continue;
    targets.push({ slug, fullName: repo.fullName });
  }
  // 대상이 없으면 요약에 적을 것도 없습니다.
  if (!targets.length) return { skipped: true, note: '', updates: [], notFound: 0, limited: false };
  if (!gh.hasToken) {
    return {
      skipped: true,
      note: `GitHub 열쇠(GITHUB_TOKEN)가 없어 오늘 목록에 없는 저장소 ${targets.length}개의 별 수 묶음 조회를 건너뛰었습니다.`,
      updates: [],
      notFound: 0,
      limited: false,
    };
  }

  const { counts, notFound, limited } = await fetchStarCounts({ fullNames: targets.map((t) => t.fullName), gh });
  const updates = targets.filter((t) => counts.has(t.fullName)).map((t) => ({ slug: t.slug, starsTotal: counts.get(t.fullName).starsTotal }));
  let note = `묶음 조회로 ${updates.length}개의 별 수를 적었습니다.`;
  if (notFound.length) note += ` 찾지 못한 저장소 ${notFound.length}개.`;
  if (limited) note += ` 한도 때문에 ${targets.length - updates.length - notFound.length}개는 받지 못했습니다.`;
  return { skipped: false, note, updates, notFound: notFound.length, limited };
}
