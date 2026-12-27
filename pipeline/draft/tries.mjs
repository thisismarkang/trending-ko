// 시도 기록(data/tries.json, 계약 2.10).
// 돈을 내고 만든 초안이나 번역이 검사에서 버려졌거나 쓸 수 없는 답이 왔을 때, 같은 일을 날마다 되풀이하지 않으려고 적습니다.
// .cache 는 GitHub 자동 실행에서 매번 사라지므로 data/ 에 둡니다. 설명서 원문이나 AI 답은 적지 않고, 지문과 횟수만 적습니다.
import path from 'node:path';
import { kstDate, kstIso } from '../lib/kst.mjs';
import { isValidSlug } from '../lib/slug.mjs';
import { writeJsonAtomic } from './text.mjs';
import { safeReadJson } from './jobs.mjs';

// same: 같은 설명서·같은 지시문으로 해 보는 횟수, total: 설명서가 바뀌어도 모두 합쳐 해 보는 횟수
export const TRY_LIMITS = { draft: { same: 1, total: 3 }, translation: { same: 2, total: 4 } };
const KEEP_DAYS = 90; // 이보다 오래된 기록은 지웁니다(그 뒤에는 다시 해 볼 수 있습니다).
const MAX_SLUGS = 3000;
const KEY_RE = /^[0-9a-f]{64}$/;
const TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

export function triesPath(dirs) {
  return dirs.tries ?? path.join(path.dirname(dirs.runs), 'tries.json');
}

/** 정해진 모양의 값만 남깁니다(다른 작업에서 넘어온 파일도 이것으로 거릅니다). */
export function cleanTries(raw, { now = new Date() } = {}) {
  const slugs = {};
  const src = raw && typeof raw === 'object' && raw.slugs && typeof raw.slugs === 'object' && !Array.isArray(raw.slugs) ? raw.slugs : {};
  const count = (v) => (Number.isInteger(v) && v > 0 ? Math.min(v, 1000) : 0);
  for (const [slug, kinds] of Object.entries(src).slice(0, MAX_SLUGS)) {
    if (!isValidSlug(slug) || !kinds || typeof kinds !== 'object') continue;
    const kept = {};
    for (const kind of Object.keys(TRY_LIMITS)) {
      const t = kinds[kind];
      if (!t || typeof t !== 'object' || !KEY_RE.test(t.inputKey) || !TIME_RE.test(t.at) || !count(t.count)) continue;
      if (now.getTime() - Date.parse(t.at) > KEEP_DAYS * 86400000) continue;
      kept[kind] = { inputKey: t.inputKey, count: count(t.count), total: Math.max(count(t.total), count(t.count)), at: t.at };
    }
    if (Object.keys(kept).length) slugs[slug] = kept;
  }
  return { updatedAt: TIME_RE.test(raw?.updatedAt) ? raw.updatedAt : '', slugs };
}

/**
 * 시도 기록을 엽니다. 바뀔 때마다 바로 씁니다(중간에 멈춰도 쓴 돈의 기록이 남게).
 *   record: false 면 읽기만 합니다(답을 파일로 받는 방식은 돈이 들지 않아 적지 않습니다).
 */
export function openTries(dirs, { now = () => new Date(), record = true } = {}) {
  const file = triesPath(dirs);
  const data = cleanTries(safeReadJson(file), { now: now() });
  const save = () => {
    if (!record) return;
    data.updatedAt = kstIso(now());
    writeJsonAtomic(file, data);
  };
  return {
    /** 이미 충분히 해 봐서 더 하지 않을 것인지 */
    triedOut(slug, kind, inputKey) {
      const t = data.slugs[slug]?.[kind];
      const max = TRY_LIMITS[kind];
      return Boolean(t) && ((t.inputKey === inputKey && t.count >= max.same) || t.total >= max.total);
    },
    /** 그날(한국 날짜) 해 본 기록이 있는 저장소들 */
    triedOn: (date, kind) => Object.keys(data.slugs).filter((slug) => data.slugs[slug][kind] && kstDate(new Date(data.slugs[slug][kind].at)) === date),
    /** 한 번 해 봤다고 적습니다. */
    note(slug, kind, inputKey) {
      if (!isValidSlug(slug)) return;
      const t = data.slugs[slug]?.[kind];
      data.slugs[slug] = { ...data.slugs[slug], [kind]: { inputKey, count: t?.inputKey === inputKey ? t.count + 1 : 1, total: (t?.total ?? 0) + 1, at: kstIso(now()) } };
      save();
    },
    /** 잘 끝났으면 기록을 지웁니다. */
    clear(slug, kind) {
      if (!data.slugs[slug]?.[kind]) return;
      delete data.slugs[slug][kind];
      if (!Object.keys(data.slugs[slug]).length) delete data.slugs[slug];
      save();
    },
  };
}
