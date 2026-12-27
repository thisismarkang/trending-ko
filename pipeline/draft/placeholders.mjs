// 번역 전에 코드·주소·그림을 자리표시자로 가리고, 번역 뒤에 원본으로 되돌립니다(계약 6절 6번).
// AI는 자리표시자만 보므로 명령이나 주소를 바꾸거나 새로 넣을 수 없습니다.
//   ⟦C1⟧ 코드 구역   ⟦I1⟧ 한 줄 코드   ⟦G1⟧ 그림·배지   ⟦H1⟧ HTML 꼬리표   ⟦U1⟧ 주소(링크 목적지·도메인·이메일)
// 자리표시자가 하나라도 빠지거나 늘거나 바뀐 구역은 번역을 버리고 원문을 그대로 둡니다.
import { marked } from 'marked';
import { splitFences } from './text.mjs';
import { findAddresses } from './addresses.mjs';
import { fixParticles } from './particles.mjs';

export const PLACEHOLDER_RE = /⟦([CIGHU])(\d+)⟧/g;
const ANY_MARK_RE = /[⟦⟧]/;

const DEST = '(?:<[^<>\\n]*>|(?:[^()\\s]|\\([^()\\s]*\\))+)';
const TITLE = '(?:[ \\t]+(?:"[^"\\n]*"|\'[^\'\\n]*\'|\\([^()\\n]*\\)))?';
const IMG = `!\\[[^\\]\\n]*\\](?:\\([ \\t]*${DEST}?${TITLE}[ \\t]*\\)|\\[[^\\]\\n]*\\])`;
const BADGE_RE = new RegExp(`\\[\\s*${IMG}\\s*\\](?:\\([ \\t]*${DEST}?${TITLE}[ \\t]*\\)|\\[[^\\]\\n]*\\])`, 'g');
const IMG_RE = new RegExp(IMG, 'g');
const MEDIA_RE = /<(picture|svg|video|audio|iframe|object|map)\b[^<>]*>[\s\S]*?<\/\1\s*>/gi;
const IMG_TAG_RE = /<img\b[^<>]*>/gi;
const TAG_RE = /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/g;
const INLINE_CODE_RE = /(?<!`)(`+)(?!`)((?:(?!\n[ \t]*\n)[\s\S])*?[^`])\1(?!`)/g;
const REF_DEF_RE = /^[ \t]{0,3}\[(?!\^)[^\]\n]+\]:[ \t]*\S.*$/gm;
const LINK_DEST_RE = new RegExp(`\\]\\(([ \\t]*${DEST}${TITLE}[ \\t]*)\\)`, 'g');

/** 글 속 자리표시자 이름을 나온 순서대로 */
export function placeholderIds(text) {
  const ids = [];
  const re = new RegExp(PLACEHOLDER_RE.source, 'g');
  let m;
  while ((m = re.exec(String(text))) !== null) ids.push(m[1] + m[2]);
  return ids;
}

/** 자리표시자를 원본으로 되돌립니다. 모르는 이름은 그대로 둡니다(뒤에서 걸러집니다). */
export function restore(text, map) {
  return String(text).replace(new RegExp(PLACEHOLDER_RE.source, 'g'), (all, k, n) => {
    const v = map[k + n];
    return v === undefined ? all : v;
  });
}

/**
 * 글 속 주소 바로 뒤에 한글이 붙으면("https://….com/signup에서") 화면에서 한글까지 주소로 읽혀 링크가 깨집니다.
 * 그런 주소를 <…> 로 감쌉니다. 가린 글(자리표시자가 든 글)에 씁니다.
 */
export function wrapBareUrls(masked, map) {
  return String(masked).replace(/⟦(U\d+)⟧(?=[ㄱ-ㅎㅏ-ㅣ가-힣])/g, (all, id) => (/^https?:\/\/[^\s<>]+$/i.test(map[id] ?? '') ? `<${all}>` : all));
}

/**
 * 마크다운의 코드·주소·그림·HTML 꼬리표를 자리표시자로 바꿉니다.
 * 돌려주는 값: { masked, map }  — map은 { C1: '원본', … }. 원본은 항상 완전히 풀린 글입니다.
 * 자리표시자 번호는 종류마다 1부터, 글에 나온 차례대로 한 번씩만 씁니다.
 */
export function maskMarkdown(md) {
  const map = {};
  const counts = { C: 0, I: 0, G: 0, H: 0, U: 0 };
  const put = (kind, original) => {
    const id = `${kind}${++counts[kind]}`;
    map[id] = restore(original, map); // 안에 다른 자리표시자가 들어 있으면 풀어서 보관
    return `⟦${id}⟧`;
  };

  // 1) 코드 구역(``` … ```). 앞 들여쓰기는 밖에 남겨 목록 안의 모양을 지킵니다.
  let text = splitFences(String(md).replace(/⟦/g, '[[').replace(/⟧/g, ']]'))
    .map((p) => {
      if (!p.code) return p.text;
      const indent = /^[ \t]*(?:>[ \t]?)*[ \t]*/.exec(p.text)[0];
      const body = p.text.slice(indent.length);
      const tail = /\n*$/.exec(body)[0];
      return indent + put('C', body.slice(0, body.length - tail.length)) + tail;
    })
    .join('');

  // 1-2) 들여쓴 코드 구역(네 칸 들여쓰기). 화면을 그리는 것과 같은 해석기(marked)로 찾습니다.
  try {
    const tokens = marked.lexer(text);
    if (tokens.map((t) => t.raw).join('') === text) {
      text = tokens
        .map((t) => {
          if (t.type !== 'code' || t.codeBlockStyle !== 'indented') return t.raw;
          const tail = /\n*$/.exec(t.raw)[0];
          return put('C', t.raw.slice(0, t.raw.length - tail.length)) + tail;
        })
        .join('');
    }
  } catch {
    // 해석하지 못하면 이 단계는 건너뜁니다. 뒤의 검사(번역문의 코드가 원문에 있는지)가 한 번 더 막습니다.
  }

  // 2) 한 줄 코드(`…`)
  text = text.replace(INLINE_CODE_RE, (all) => put('I', all));

  // 3) 그림·배지
  text = text.replace(MEDIA_RE, (all) => put('G', all));
  text = text.replace(IMG_TAG_RE, (all) => put('G', all));
  text = text.replace(BADGE_RE, (all) => put('G', all));
  text = text.replace(IMG_RE, (all) => put('G', all));

  // 4) HTML 꼬리표(<a href=…>, <br>, </p> 등). 꼬리표 사이의 글은 번역 대상으로 남습니다.
  text = text.replace(TAG_RE, (all) => put('H', all));

  // 5) 주소: 참조 정의 줄, 링크 목적지, 글 속 주소·도메인·이메일
  text = text.replace(REF_DEF_RE, (all) => put('U', all));
  text = text.replace(LINK_DEST_RE, (all, dest) => `](${put('U', dest)})`);
  const found = findAddresses(text);
  let out = '';
  let pos = 0;
  for (const a of found) {
    out += text.slice(pos, a.start) + put('U', a.raw);
    pos = a.end;
  }
  text = out + text.slice(pos);

  return { masked: text, map };
}

/** 가린 글에 사람 말(번역할 글)이 남아 있는지 */
export function hasProse(maskedText) {
  const bare = String(maskedText).replace(new RegExp(PLACEHOLDER_RE.source, 'g'), ' ');
  return /\p{L}{2,}/u.test(bare);
}

/**
 * 가린 글을 구역으로 나눕니다. 제목 줄(#)마다 새 구역이고, 너무 긴 구역은 빈 줄에서 더 나눕니다.
 * 구역 글을 차례로 이어 붙이면 원래 가린 글과 똑같습니다.
 * 돌려주는 값: [{ id: 's1', text, translatable }]
 */
export function splitSections(masked, { maxChars = 6000 } = {}) {
  const lines = String(masked).split(/(?<=\n)/);
  const blocks = [];
  let cur = '';
  for (const line of lines) {
    if (/^ {0,3}#{1,6}(?:[ \t]|$)/.test(line) && cur.trim() !== '') {
      blocks.push(cur);
      cur = '';
    }
    cur += line;
  }
  if (cur !== '') blocks.push(cur);

  const pieces = [];
  for (const b of blocks) {
    if (b.length <= maxChars) {
      pieces.push(b);
      continue;
    }
    let acc = '';
    for (const para of b.split(/(?<=\n[ \t]*\n)/)) {
      if (acc !== '' && acc.length + para.length > maxChars) {
        pieces.push(acc);
        acc = '';
      }
      acc += para;
    }
    if (acc !== '') pieces.push(acc);
  }
  return pieces.map((text, i) => ({ id: `s${i + 1}`, text, translatable: hasProse(text) }));
}

/** 번역할 구역을 요청 한 번에 보낼 묶음으로 나눕니다(차례 유지). */
export function chunkSections(sections, { maxChars = 8000 } = {}) {
  const chunks = [];
  let cur = [];
  let size = 0;
  for (const s of sections) {
    if (!s.translatable) continue;
    if (cur.length && size + s.text.length > maxChars) {
      chunks.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(s);
    size += s.text.length;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

function count(text, re) {
  return (String(text).match(re) || []).length;
}

/**
 * 번역된 구역(자리표시자를 되돌리기 전)을 원문 구역과 견줍니다.
 * 통과 조건:
 *  1. 자리표시자가 원문과 똑같이, 하나씩만 있음(빠짐·늘어남·바뀜 없음)
 *  2. 코드 구역 자리표시자(⟦C…⟧)는 한 줄을 혼자 차지함
 *  3. 새 주소, 새 백틱(코드), 새 HTML 꼬리표, 새 링크·그림 문법이 없음
 *  4. 길이가 터무니없이 줄거나 늘지 않음
 * 돌려주는 값: { ok, reason }
 */
export function checkTranslatedSection(sourceMasked, translated) {
  const src = String(sourceMasked);
  const ko = String(translated ?? '');
  const a = placeholderIds(src).sort();
  const b = placeholderIds(ko).sort();
  if (a.length !== b.length || a.some((id, i) => id !== b[i])) {
    return { ok: false, reason: '자리표시자가 빠지거나 늘거나 바뀌었습니다.' };
  }
  // 자리표시자 모양이 아닌 ⟦ ⟧ 가 남아 있으면 흉내 낸 것입니다.
  if (ANY_MARK_RE.test(ko.replace(new RegExp(PLACEHOLDER_RE.source, 'g'), ''))) {
    return { ok: false, reason: '자리표시자 모양이 망가졌습니다.' };
  }
  for (const line of ko.split('\n')) {
    if (/⟦C\d+⟧/.test(line) && !/^[ \t]*(?:>[ \t]?)*[ \t]*⟦C\d+⟧[ \t]*$/.test(line)) {
      return { ok: false, reason: '코드 구역 자리표시자가 문장 안으로 들어갔습니다.' };
    }
  }
  const srcAddr = new Set(findAddresses(src).map((x) => x.raw.toLowerCase()));
  const newAddr = findAddresses(ko).filter((x) => !srcAddr.has(x.raw.toLowerCase()));
  if (newAddr.length) return { ok: false, reason: `새 주소가 생겼습니다: ${newAddr[0].raw.slice(0, 60)}` };
  if (count(ko, /`/g) > count(src, /`/g) || count(ko, /^[ \t]*~{3,}/gm) > count(src, /^[ \t]*~{3,}/gm)) {
    return { ok: false, reason: '새 코드 표시가 생겼습니다.' };
  }
  if (count(ko, TAG_RE) > count(src, TAG_RE) || count(ko, /<!--/g) > count(src, /<!--/g)) {
    return { ok: false, reason: '새 HTML 꼬리표가 생겼습니다.' };
  }
  // 링크 목적지는 자리표시자여야 합니다.
  const rawLinks = (t) => count(t, /\]\((?!⟦U\d+⟧\))/g);
  if (rawLinks(ko) > rawLinks(src) || count(ko, /!\[/g) > count(src, /!\[/g)) {
    return { ok: false, reason: '새 링크나 그림 문법이 생겼습니다.' };
  }
  // 들여쓴 코드 줄(네 칸 이상)이 새로 생기면 안 됩니다.
  const indented = (t) => count(t, /^(?: {4,}|\t)(?![ \t]*(?:[-*+]|\d+[.)])[ \t])\S/gm);
  if (indented(ko) > indented(src)) return { ok: false, reason: '새 들여쓴 코드 줄이 생겼습니다.' };
  const strip = (t) => t.replace(new RegExp(PLACEHOLDER_RE.source, 'g'), '').replace(/\s+/g, '');
  const sl = strip(src).length;
  const kl = strip(ko).length;
  if (sl >= 80 && (kl < sl * 0.15 || kl > sl * 3)) return { ok: false, reason: '번역 길이가 원문과 너무 다릅니다.' };
  if (sl > 0 && kl === 0) return { ok: false, reason: '번역이 비어 있습니다.' };
  return { ok: true, reason: '' };
}

/**
 * 구역별 번역을 모아 한 편의 마크다운으로 되돌립니다.
 *   sections: splitSections 결과, answers: Map(구역 id -> { ko, state }), map: maskMarkdown의 map
 * 자리표시자 바로 뒤의 조사(은/는, 을/를 등)는 되돌릴 낱말의 끝소리에 맞춥니다.
 * 통과하지 못한 구역은 원문을 그대로 둡니다. 번역할 글의 30%를 넘게 버렸으면 번역 전체를 버립니다(markdown: null).
 * 돌려주는 값: { markdown, failed: [{ id, reason }], translatedChars, failedChars }
 */
export function assembleTranslation({ sections, answers, map, maxFailRatio = 0.3 }) {
  const failed = [];
  let total = 0;
  let failedChars = 0;
  let out = '';
  for (const s of sections) {
    if (!s.translatable) {
      out += s.text;
      continue;
    }
    total += s.text.length;
    const ans = answers.get(s.id);
    if (!ans || typeof ans.ko !== 'string') {
      failed.push({ id: s.id, reason: '번역 답이 없습니다.' });
      failedChars += s.text.length;
      out += s.text;
      continue;
    }
    if (String(ans.state).toLowerCase() === 'unchanged') {
      out += s.text; // 옮길 말이 없다고 답한 구역: 원문 그대로
      continue;
    }
    const check = checkTranslatedSection(s.text, ans.ko);
    if (!check.ok) {
      failed.push({ id: s.id, reason: check.reason });
      failedChars += s.text.length;
      out += s.text;
      continue;
    }
    const lead = /^\s*/.exec(s.text)[0];
    const trail = /\s*$/.exec(s.text)[0];
    out += lead + fixParticles(ans.ko.trim(), map) + trail;
  }
  if (total > 0 && failedChars / total > maxFailRatio) {
    return { markdown: null, failed, translatedChars: total - failedChars, failedChars };
  }
  const markdown = restore(wrapBareUrls(out, map), map);
  if (ANY_MARK_RE.test(markdown)) {
    failed.push({ id: '*', reason: '되돌리지 못한 자리표시자가 남았습니다.' });
    return { markdown: null, failed, translatedChars: total - failedChars, failedChars };
  }
  return { markdown, failed, translatedChars: total - failedChars, failedChars };
}

/**
 * 글 속의 코드·주소·그림·꼬리표 원본을 종류와 함께 세어 둡니다(검사용).
 * 번역문을 다시 가려서 센 것과 원문을 가려서 센 것이 똑같아야 "가렸다가 되돌린 번역"입니다.
 * 돌려주는 값: Map('C\u0000원본' -> 개수)
 */
export function maskedValueCounts(md) {
  const { masked, map } = maskMarkdown(md);
  const counts = new Map();
  for (const id of placeholderIds(masked)) {
    const key = `${id[0]}\u0000${String(map[id]).trim()}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

/** 두 셈이 같은지. 다르면 처음 어긋난 원본을 알려 줍니다. */
export function compareValueCounts(source, translated) {
  for (const [k, n] of source) {
    if ((translated.get(k) || 0) !== n) return { same: false, kind: k[0], value: k.slice(2), source: n, translated: translated.get(k) || 0 };
  }
  for (const [k, n] of translated) {
    if (!source.has(k)) return { same: false, kind: k[0], value: k.slice(2), source: 0, translated: n };
  }
  return { same: true };
}
