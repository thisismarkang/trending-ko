// GitHub Trending 첫 화면을 읽어 오늘의 목록(계약 2.1의 items)으로 바꿉니다.
// 주소는 정확히 https://github.com/trending 하나뿐입니다. 물음표가 붙은 주소는 robots.txt가 막으므로 절대 요청하지 않습니다.
import { parse } from 'node-html-parser';
import { isValidFullName, isValidSlug, toSlug } from '../lib/slug.mjs';

export const TRENDING_URL = 'https://github.com/trending';
const MIN_ROWS = 5;

/** '19,619' -> 19619, '1.2k' -> 1200. 못 읽으면 null. */
export function toCount(text) {
  const t = String(text ?? '').replace(/[\s,]/g, '');
  if (/^\d+$/.test(t)) return Number(t);
  const m = t.match(/^(\d+(?:\.\d+)?)k$/i);
  if (m) return Math.round(Number(m[1]) * 1000);
  return null;
}

function cleanText(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Trending 화면(HTML 글자)에서 저장소 목록을 읽습니다.
 * 5줄 미만이거나 저장소 이름을 못 읽으면 오류를 던집니다. 그날 실행이 실패해야 어제 사이트가 그대로 남기 때문입니다.
 */
export function parseTrending(html) {
  if (typeof html !== 'string' || !html.trim()) throw new Error('Trending 화면이 비어 있습니다.');
  const root = parse(html);
  const rows = root.querySelectorAll('article.Box-row');
  if (rows.length < MIN_ROWS) {
    throw new Error(`Trending 화면에서 저장소를 ${rows.length}줄밖에 읽지 못했습니다(최소 ${MIN_ROWS}줄). 화면 구조가 바뀌었을 수 있습니다.`);
  }

  const items = [];
  const seen = new Set();
  rows.forEach((row, i) => {
    const href = row.querySelector('h2 a')?.getAttribute('href') ?? '';
    const fullName = href.trim().replace(/^\/+/, '').replace(/\/+$/, '');
    if (!isValidFullName(fullName)) {
      throw new Error(`Trending 화면의 ${i + 1}번째 줄에서 저장소 이름을 읽지 못했습니다. 화면 구조가 바뀌었을 수 있습니다.`);
    }
    const slug = toSlug(fullName);
    // 파일 이름으로 쓸 수 없는 이름(아주 드묾)과 같은 저장소가 두 번 나온 줄은 건너뜁니다.
    if (!isValidSlug(slug) || seen.has(slug)) return;
    seen.add(slug);

    const todayMatch = row.text.match(/([\d,.]+k?)\s+stars?\s+today/i);
    items.push({
      rank: items.length + 1,
      slug,
      fullName,
      description: cleanText(row.querySelector('p')?.text),
      language: cleanText(row.querySelector('[itemprop=programmingLanguage]')?.text),
      starsTotal: toCount(row.querySelector('a[href$="/stargazers"]')?.text),
      forks: toCount(row.querySelector('a[href$="/forks"]')?.text),
      starsToday: todayMatch ? toCount(todayMatch[1]) : null,
    });
  });

  if (items.length < MIN_ROWS) {
    throw new Error(`Trending 화면에서 쓸 수 있는 저장소가 ${items.length}개뿐입니다(최소 ${MIN_ROWS}개).`);
  }
  return items;
}

/** 요청해도 되는 주소인지 봅니다. 정확히 TRENDING_URL 이 아니면 던집니다. */
export function assertTrendingUrl(url) {
  if (String(url).includes('?')) throw new Error("물음표('?')가 붙은 Trending 주소는 요청하지 않습니다(robots.txt가 막는 주소입니다).");
  if (url !== TRENDING_URL) throw new Error(`Trending 주소는 ${TRENDING_URL} 하나만 요청합니다.`);
}

/**
 * Trending 화면을 한 번 받아서 읽습니다. 다시 시도하지 않습니다(하루 한 번만 읽는 약속).
 * 돌려주는 값: { html, items }
 */
export async function fetchTrending({ fetchImpl = fetch, userAgent = 'trending-ko-collector', url = TRENDING_URL, timeoutMs = 30000 } = {}) {
  assertTrendingUrl(url);
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'GET',
      headers: { 'User-Agent': userAgent, Accept: 'text/html' },
      redirect: 'manual', // 다른 주소(물음표 붙은 주소 포함)로 넘어가지 않게 합니다.
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const why = e?.cause?.code || e?.code || e?.name || '알 수 없는 오류';
    throw new Error(`Trending 화면을 받지 못했습니다(연결 실패: ${why}).`);
  }
  if (res.status !== 200) throw new Error(`Trending 화면을 받지 못했습니다(GitHub가 ${res.status}번으로 답함).`);
  const html = await res.text();
  return { html, items: parseTrending(html) };
}
