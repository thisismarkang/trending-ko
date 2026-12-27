// 긴 설명서(README)를 제목 기준으로 나누고, 글자 수 상한 안에서 고르거나 자르는 함수입니다.
//   pickReadme   — 분류·설명 단계용. 앞부분 + 뒤쪽의 중요한 구역(설치, 준비물, 비용, 한계, 개인정보 등). 자른 자리에는 "(중간 생략)".
//   clipSections — 번역 단계용. 앞에서부터 구역 끝에 맞춰 자르고, 번역하지 않은 구역의 제목을 함께 돌려줍니다.
// 같은 글을 넣으면 늘 같은 결과가 나옵니다(받아 둔 답을 다시 쓰고, 검사 때 똑같이 다시 자르기 위함입니다).
import { splitFences, clipMarkdown, oneLine } from './text.mjs';

export const OMITTED_MARK = '(중간 생략)';
/** translation.omittedSections 의 최대 개수와 제목 하나의 최대 글자 수 */
export const MAX_OMITTED = 20;
export const MAX_TITLE = 80;
/** 구역 가운데서 잘렸을 때 그 구역 제목 뒤에 붙이는 말 */
const PARTIAL_SUFFIX = ' (뒷부분)';

// 뒤쪽에 있어도 꼭 보여 줄 구역의 제목. FIRST 는 자리가 모자랄 때 끝까지 남깁니다.
const FIRST_RE =
  /\b(?:(?:un)?install(?:ation|ing|er)?|set ?up|setting up|self-?host(?:ed|ing)?|quick ?-?starts?|(?:getting|get) started|(?:system )?requirements?|prerequisites?|pricing|prices?|costs?|billing|premium|paid|free tier|spend(?:ing)?|limits?|limitations?|caveats?|known issues|privacy|telemetry|analytics|api keys?)\b|설치|빠른 시작|시작하기|준비물|요구 ?사항|요금|가격|비용|제한|한계|개인 ?정보|安装|安裝|快速开始|快速開始|快速上手|环境要求|環境需求|系统要求|前置条件|价格|費用|费用|限制|隐私|隱私|インストール|クイックスタート|必要|料金|制限|プライバシー/i;
const SECOND_RE =
  /\b(?:usage|how to use|data|security|licen[sc]e|licen[sc]ing|faqs?|frequently asked questions|troubleshooting|disclaimers?)\b|사용법|사용 방법|보안|라이선스|자주 묻는|문제 해결|데이터|使用方法|使用说明|使用說明|常见问题|常見問題|故障排除|数据|安全|许可|授權|使い方|ライセンス|よくある質問/i;

/** 제목의 중요도: 3(설치·준비물·비용·한계·개인정보) | 2(쓰는 법·데이터·보안·라이선스·자주 묻는 질문) | 0 */
export function titleScore(title) {
  const t = String(title);
  return FIRST_RE.test(t) ? 3 : SECOND_RE.test(t) ? 2 : 0;
}

/** 제목 글자에서 마크다운·HTML 기호를 뗀 보통 글 */
export function cleanTitle(raw) {
  const t = String(raw)
    .replace(/!\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])/g, ' ')
    .replace(/\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])/g, '$1')
    .replace(/<\/?[A-Za-z][^<>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/[`*⟦⟧\u0000-\u001f]/g, (c) => (c === '\n' || c === '\t' ? ' ' : ''))
    .replace(/(^|\s)_+(\S.*?\S|\S)_+(?=\s|$)/g, '$1$2');
  return [...oneLine(t)].slice(0, MAX_TITLE).join('').trim();
}

/**
 * 제목을 찾습니다(코드 구역 안의 # 줄은 제목이 아닙니다).
 * # 제목, 밑줄(=== ---) 제목, <h1>~<h6>. summary: true 면 <summary>도 제목으로 봅니다(level 7).
 * 돌려주는 값: [{ start, end, level, title }]  — start 는 제목 줄의 처음, end 는 제목이 끝난 곳
 */
export function findHeadings(md, { summary = false } = {}) {
  const found = [];
  let base = 0;
  const scan = (text, re, make) => {
    for (const m of text.matchAll(re)) found.push({ start: base + m.index, end: base + m.index + m[0].length, ...make(m) });
  };
  for (const part of splitFences(md)) {
    if (!part.code) {
      const t = part.text;
      scan(t, /^ {0,3}(#{1,6})(?:[ \t]+([^\n]*))?$/gm, (m) => ({ level: m[1].length, title: cleanTitle((m[2] || '').replace(/[ \t]+#+[ \t]*$/, '')) }));
      scan(t, /(?<=^|\n[ \t]*\n)(?![ \t]*(?:[-*+>|#<=]|\d+[.)])) {0,3}(\S[^\n]*)\n {0,3}(=+|-{2,})[ \t]*(?=\n|$)/g, (m) => ({ level: m[2][0] === '=' ? 1 : 2, title: cleanTitle(m[1]) }));
      scan(t, /^[ \t]*(?:<(?!h[1-6]\b)[A-Za-z][^<>]*>[ \t]*)*<h([1-6])\b[^<>]*>([\s\S]{0,2000}?)<\/h\1\s*>/gim, (m) => ({ level: Number(m[1]), title: cleanTitle(m[2]) }));
      if (summary) scan(t, /^[ \t]*(?:<details\b[^<>]*>\s*)?<summary\b[^<>]*>([\s\S]{0,2000}?)<\/summary\s*>/gim, (m) => ({ level: 7, title: cleanTitle(m[1]) }));
    }
    base += part.text.length;
  }
  found.sort((a, b) => a.start - b.start);
  // 한 제목이 두 가지 모양으로 잡히면 앞의 것만 둡니다.
  return found.filter((h, i) => i === 0 || h.start >= found[i - 1].end);
}

/** 코드 구역의 자리 [{ start, end }] */
function fenceRanges(md) {
  const out = [];
  let base = 0;
  for (const p of splitFences(md)) {
    if (p.code) out.push({ start: base, end: base + p.text.length });
    base += p.text.length;
  }
  return out;
}

// ───────────────────────── 분류·설명 단계: 앞부분 + 중요한 구역 ─────────────────────────

const GAP = `\n\n${OMITTED_MARK}\n\n`;
const HEAD_SHARE = 0.5; // 앞부분에 먼저 떼어 두는 몫. 남는 자리는 다시 앞부분에 줍니다.
const MIN_PIECE = 300; // 중요한 구역 하나에 이만큼도 줄 수 없으면 덜 중요한 구역부터 뺍니다.

/**
 * 상한을 넘는 설명서에서 앞부분과 뒤쪽의 중요한 구역을 골라 원래 차례대로 잇습니다.
 * 고른 조각은 원문 그대로이고, 자른 자리에는 "(중간 생략)"을 넣습니다. 결과는 표시까지 더해 max 를 넘지 않습니다.
 * 돌려주는 값: { text, truncated }
 */
export function pickReadme(md, max) {
  const s = String(md);
  if (s.length <= max) return { text: s, truncated: false };
  const fences = fenceRanges(s);

  // from 부터 to 를 넘지 않는 자를 자리. 줄 끝에 맞추고, 되도록 코드 구역 가운데서 자르지 않습니다.
  const cutAt = (from, to) => {
    if (to >= s.length) return s.length;
    if (to <= from) return from;
    let pos = to;
    const half = from + (to - from) * 0.5;
    const nl = s.lastIndexOf('\n', to - 1) + 1;
    if (nl > half) pos = nl;
    const f = fences.find((r) => pos > r.start && pos < r.end);
    if (f && f.start > half) pos = f.start;
    if (/[\uD800-\uDBFF]/.test(s[pos - 1])) pos -= 1;
    return pos;
  };

  // 구역마다 중요도를 매깁니다. 중요한 제목 아래의 작은 제목은 1점(글 전체의 첫 제목은 물려주지 않습니다).
  const heads = findHeadings(s, { summary: true });
  const parents = [];
  const sections = heads.map((h, i) => {
    while (parents.length && parents[parents.length - 1].level >= h.level) parents.pop();
    const own = titleScore(h.title);
    const score = own || (parents.some((p) => p.important) ? 1 : 0);
    parents.push({ level: h.level, important: own > 0 && i > 0 });
    return { start: h.start, end: heads[i + 1]?.start ?? s.length, score };
  });

  let headEnd = cutAt(0, Math.floor(max * HEAD_SHARE));
  let picks = sections
    .filter((x) => x.score > 0 && x.end > headEnd)
    .map((x) => ({ ...x, start: Math.max(x.start, headEnd) }))
    .filter((x) => s.slice(x.start, x.end).trim() !== '');

  const room = () => max - headEnd - GAP.length * (picks.length + 1);
  const least = () => picks.reduce((n, x) => n + Math.min(x.end - x.start, MIN_PIECE), 0);
  while (picks.length && least() > room()) {
    const low = Math.min(...picks.map((x) => x.score));
    picks.splice(picks.findLastIndex((x) => x.score === low), 1);
  }
  // 짧은 구역은 통째로 넣고, 긴 구역끼리는 남은 자리를 똑같이 나눕니다.
  let left = room();
  [...picks]
    .sort((a, b) => a.end - a.start - (b.end - b.start) || a.start - b.start)
    .forEach((x, i, all) => {
      x.stop = cutAt(x.start, x.start + Math.min(x.end - x.start, Math.floor(left / (all.length - i))));
      left -= x.stop - x.start;
    });

  const render = () => {
    const spans = [];
    for (const x of [{ start: 0, stop: headEnd }, ...picks]) {
      const last = spans[spans.length - 1];
      // 이어지거나 사이에 빈 줄뿐이면 한 조각으로 합칩니다.
      if (last && (x.start <= last.stop || s.slice(last.stop, x.start).trim() === '')) last.stop = Math.max(last.stop, x.stop);
      else spans.push({ start: x.start, stop: x.stop });
    }
    let text = spans.map((x) => s.slice(x.start, x.stop).trimEnd()).join(GAP);
    if (s.slice(spans[spans.length - 1].stop).trim() !== '') text += `\n\n${OMITTED_MARK}`;
    return { text, firstStop: spans[0].stop };
  };

  // 남은 자리는 앞부분을 늘리는 데 씁니다.
  let out = render();
  for (let i = 0; i < 50; i++) {
    const spare = max - out.text.length - GAP.length;
    if (spare < 100) break;
    const from = Math.max(headEnd, out.firstStop);
    const next = cutAt(from, from + spare);
    if (next <= from) break;
    const before = headEnd;
    headEnd = next;
    const again = render();
    if (again.text.length > max) {
      headEnd = before;
      break;
    }
    out = again;
  }
  return { text: out.text, truncated: true };
}

// ───────────────────────── 번역 단계: 구역 끝에서 자르기 ─────────────────────────

/** 제목 아래에 볼 것(글·그림·코드)이 있는지. 빈 줄, 가로줄, 꼬리표만 있으면 없는 것으로 봅니다. */
function hasBody(text) {
  if (/<(?:img|video|audio|picture|svg|iframe)\b/i.test(text)) return true;
  return text.replace(/<\/?[A-Za-z][^<>]*>/g, '').replace(/^[ \t]*(?:-[ \t]*){3,}$|^[ \t]*(?:\*[ \t]*){3,}$|^[ \t]*(?:_[ \t]*){3,}$/gm, '').trim() !== '';
}

const TABLE_LINE_RE = /^[ \t]*(?:>[ \t]?)*[ \t]*\|.*\|[ \t]*$/;
const TABLE_RULE_RE = /^[ \t]*(?:>[ \t]?)*[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

/** 글 끝에 줄 없는 표 머리가 남아 있으면 그 표가 시작하는 자리를, 아니면 -1 을 돌려줍니다. */
function danglingTable(text) {
  const body = text.trimEnd();
  const lines = body.split('\n');
  const n = lines.length;
  const at = (i) => lines.slice(0, i).reduce((sum, l) => sum + l.length + 1, 0);
  const isRule = (l) => l !== undefined && l.includes('|') && TABLE_RULE_RE.test(l);
  if (n >= 2 && isRule(lines[n - 1]) && lines[n - 2].includes('|')) return at(n - 2); // 머리 + 구분 줄만 남음
  if (TABLE_LINE_RE.test(lines[n - 1]) && !(n >= 2 && lines[n - 2].includes('|'))) return at(n - 1); // 머리 줄만 남음
  return -1;
}

/** 상한 바로 앞의 문단 끝(빈 줄). 구역 하나가 너무 길어 제목에 맞출 수 없을 때 씁니다. */
function paragraphCut(s, max) {
  const clip = clipMarkdown(s, max).text;
  const fences = fenceRanges(clip);
  for (let i = clip.lastIndexOf('\n\n'); i > max * 0.5; i = clip.lastIndexOf('\n\n', i - 1)) {
    if (!fences.some((r) => i + 2 > r.start && i + 2 < r.end)) return i + 2;
  }
  return clip.length;
}

/**
 * 번역 원문을 자릅니다. 상한 안에서 마지막으로 끝난 구역까지만 남깁니다.
 * 그러면 상한의 절반도 쓰지 못할 때만(구역 하나가 아주 길 때) 그 구역의 문단 끝에서 자릅니다.
 * 끝에 본문 없는 제목이나 줄 없는 표 머리가 남으면 그것도 뺍니다.
 * 돌려주는 값: { text, truncated, omittedSections, omittedTitles }
 *   omittedSections: 번역하지 않는 구역의 제목(최대 20개. 넘치면 큰 제목부터 고릅니다). 가운데서 잘린 구역은 "제목 (뒷부분)".
 *   omittedTitles: 개수를 줄이지 않은 전체 목록(검사용)
 */
export function clipSections(md, max) {
  const s = String(md);
  if (s.length <= max) return { text: s, truncated: false, omittedSections: [], omittedTitles: [] };
  const heads = findHeadings(s);
  let cut = heads.findLast((h) => h.start <= max)?.start ?? 0;
  if (cut <= max * 0.5) cut = Math.max(cut, paragraphCut(s, max));

  for (let k = heads.findLastIndex((h) => h.start < cut); ; ) {
    if (k >= 0 && !hasBody(s.slice(Math.min(heads[k].end, cut), cut))) {
      if (k === 0 && s.slice(0, heads[0].start).trim() === '') break; // 제목 하나뿐이면 둡니다
      cut = heads[k--].start;
      continue;
    }
    const to = danglingTable(s.slice(0, cut));
    if (to < 0 || s.slice(0, to).trim() === '') break;
    cut = to;
  }

  const omitted = heads.filter((h) => h.start >= cut).map((h) => ({ ...h }));
  const cutHead = heads.findLast((h) => h.start < cut);
  const nextStart = omitted[0]?.start ?? s.length;
  if (cutHead?.title && s.slice(cut, nextStart).trim() !== '') omitted.unshift({ ...cutHead, title: cutHead.title + PARTIAL_SUFFIX });
  const seen = new Set(['']);
  const named = omitted.filter((h) => !seen.has(h.title) && seen.add(h.title));
  const few = named.length <= MAX_OMITTED ? named : [...named].sort((a, b) => a.level - b.level || a.start - b.start).slice(0, MAX_OMITTED).sort((a, b) => a.start - b.start);
  return { text: s.slice(0, cut), truncated: true, omittedSections: few.map((h) => h.title), omittedTitles: named.map((h) => h.title) };
}
