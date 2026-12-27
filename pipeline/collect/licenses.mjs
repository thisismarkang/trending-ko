// 이용 조건 원문(계약 2.7, data/licenses/<slug>.json)을 만듭니다.
// 번역문은 원저작물을 바꾼 글이라, 만든 사람의 저작권 표시와 이용 조건 전문을 함께 실어야 합니다.
// 번역이 허락된 저장소(license.translateAllowed)만 적습니다. 이 파일이 없으면 사이트가 번역문을 싣지 않습니다.
// 이미 만든 번역문(content/drafts, content/tools)이 남아 있으면, 저장소가 이용 조건을 없애도 파일을 지우지 않습니다.
// 그 번역문은 예전 이용 조건으로 받은 글을 옮긴 것이라, 그때의 저작권 표시와 전문이 계속 함께 있어야 합니다.
//
//   fetchLicenseExtras  LICENSE 를 다른 이름(COPYING 등)으로 둔 곳과 NOTICE 를 받습니다. raw 로 받아 API 한도를 쓰지 않습니다.
//   planLicenseFile     쓸지, 지울지, 그대로 둘지를 정합니다(인터넷도 파일도 쓰지 않는 계산).
import { repoUrl } from '../lib/slug.mjs';
import { RateLimitError, GithubHttpError } from '../lib/github.mjs';
import { str } from './util.mjs';
import { needsCopyrightLine } from '../draft/license-doc.mjs';

const LICENSE_NAME = /^(?:LICEN[SC]E|COPYING)(?:\.(?:md|txt))?$/i;
const NOTICE_NAME = /^NOTICE(?:\.(?:md|txt))?$/i;
export const NOTICE_FILES = ['NOTICE', 'NOTICE.md', 'NOTICE.txt'];
const MAX_TEXT = 300_000; // 이보다 긴 것은 이용 조건 글로 보지 않습니다(GPL-3.0 전문이 3만 5천 자쯤입니다).
const MAX_TOP_FILES = 200; // pickNotablePaths 가 고르는 맨 위 파일 수의 상한. 여기에 닿으면 빠진 이름이 있을 수 있습니다.
const MAX_COPYRIGHT = 30;

// 서식 안의 예시 칸: [yyyy], <year>, {name of author}, [name of copyright owner]
const TEMPLATE_SLOT = /[[<{]\s*(?:yyyy|yy|year|years|date|name|full\s?name|author|owner|copyright|company|organi[sz]ation|your)\b[^\]>}@]*[\]>}]|\bCopyright\s+(?:\(c\)\s+)?(?:yyyy|year|19xx|20xx)\b/i;
// 이용 조건 글 자체의 저작권 줄(이 저장소의 저작권이 아닙니다)
const LICENSE_AUTHOR = /Free Software Foundation|\bfsf\.org\b|Creative Commons Corporation/i;
// 저작권 줄이 아니라 문장인 것: "Copyright License.", "copyright owner or entity …", "COPYRIGHT HOLDERS BE LIABLE"
const NOT_A_LINE = /^copyright\s+(?:(?:and|or|in|of|to|is|on|by|for|the above)\b|owners?\b|holders?\b|notices?\b|licen[sc]es?\b|laws?\b|statements?\b|interests?\b|acts?\b|treat(?:y|ies)\b|disclaimers?\b)/i;
// Apache-2.0 전문이 끝난 자리와, 그 뒤에 덧붙은 다른 이용 조건의 시작
const APACHE_END = /END OF TERMS AND CONDITIONS/;
const OTHER_LICENSE = /^[ \t#*]*(?:(?:The\s+)?(?:MIT|ISC|BSD|zlib)\b[^\n]*Licen[sc]e|Copyright\b[^\n]*\n(?:[ \t#*]*Copyright\b[^\n]*\n)*\s*(?:Permission is hereby granted|Redistribution and use in source)|Permission is hereby granted|Redistribution and use in source)/im;
const MARK = String.raw`(?:\(c\)|©|&copy;|ⓒ)`;

/**
 * Apache-2.0 전문 뒤에 함께 든 부품의 이용 조건(MIT, BSD 등)이 붙어 있으면 그 앞까지만 돌려줍니다.
 * 부품을 만든 사람이 이 저장소의 저작권자처럼 적히지 않게 하려는 것입니다. 전문(text 칸)은 자르지 않습니다.
 */
function ownPart(text) {
  const end = /^\s*Apache License\b/i.test(text) ? APACHE_END.exec(text) : null;
  if (!end) return text;
  const from = end.index + end[0].length;
  const other = OTHER_LICENSE.exec(text.slice(from));
  return other ? text.slice(0, from + other.index) : text;
}

/**
 * LICENSE 글에서 저작권 줄만 뽑습니다. 예: "Copyright (c) 2026 홍길동"
 * 서식의 예시 줄과 이용 조건 글 자체의 저작권 줄은 치지 않습니다. 겹치는 줄은 한 번만 적습니다.
 */
export function copyrightLines(text) {
  const out = [];
  for (const raw of ownPart(String(text ?? '')).split(/\r?\n/)) {
    const line = raw
      .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, ' ')
      .replace(/^[\s#*>/;|_-]+|[\s*|_]+$/g, '')
      .replace(/\s+/g, ' ');
    if (line.length < 6 || line.length > 300 || TEMPLATE_SLOT.test(line) || LICENSE_AUTHOR.test(line)) continue;
    const word = /^(?:portions\s+(?:are\s+)?)?copyright\b/i.test(line);
    const marked = new RegExp(`^(?:portions\\s+(?:are\\s+)?)?(?:copyright\\s*:?\\s*)?${MARK}\\s*\\S`, 'i').test(line);
    if (!word && !(marked && /\b(?:19|20)\d{2}\b/.test(line))) continue;
    if (!marked) {
      // © 표시가 없으면 연도가 있거나, 뒤에 이름(대문자·한글 등으로 시작하는 말)이 올 때만 저작권 줄로 봅니다.
      if (NOT_A_LINE.test(line)) continue;
      const holder = line.replace(/^(?:portions\s+(?:are\s+)?)?copyright\s*:?\s+(?:by\s+)?(?:the\s+)?/i, '');
      if (!/\b(?:19|20)\d{2}\b/.test(line) && !/^[\p{Lu}\p{Lo}]/u.test(holder)) continue;
    }
    if (!out.includes(line)) out.push(line);
    if (out.length >= MAX_COPYRIGHT) break;
  }
  return out;
}

/** 전체 파일 목록에서 맨 위 파일 이름만. 목록이 없거나 잘렸으면 null(무엇이 있는지 모름). */
function topFiles(treeResult) {
  if (!treeResult || !Array.isArray(treeResult.paths) || treeResult.truncated) return null;
  const top = treeResult.paths.filter((p) => typeof p === 'string' && !p.includes('/'));
  return top.length >= MAX_TOP_FILES ? null : top;
}

/**
 * NOTICE 와, 이름이 조금 다른 LICENSE 를 받아 inputs 에 채웁니다.
 *   inputs.licenseText, inputs.licensePath  앞에서 못 찾았을 때만 채웁니다.
 *   inputs.notice = { state, text }  state: 'none'(없음) | 'ok'(받음) | 'unknown'(있는지 모르거나 있는데 못 받음)
 * 전체 파일 목록(treeResult)이 있으면 거기 있는 이름만 받고, 없으면 흔한 이름을 찔러 봅니다.
 * 못 받은 것은 이 저장소의 이용 조건 파일을 새로 쓰지 않게 할 뿐, 수집을 멈추지 않습니다.
 */
export async function fetchLicenseExtras({ inputs, treeResult = null, gh }) {
  if (!inputs?.api || inputs.exists === false || inputs.rawError) return;
  const branch = str(inputs.api.default_branch) || 'HEAD';
  const top = topFiles(treeResult);
  /** 돌려주는 값: { text, name } 또는 null(없음). 못 받으면 undefined. */
  const first = async (names) => {
    let missed = false;
    for (const name of names) {
      try {
        const text = await gh.getRaw(inputs.fullName, branch, name);
        if (typeof text === 'string') return { text, name };
        if (top) missed = true; // 목록에는 있는데 받아 보니 없습니다.
      } catch (e) {
        if (!(e instanceof RateLimitError) && !(e instanceof GithubHttpError)) throw e;
        missed = true;
      }
    }
    return missed ? undefined : null;
  };
  if (!inputs.licenseText && top) {
    const found = await first(top.filter((p) => LICENSE_NAME.test(p)));
    if (found) {
      inputs.licenseText = found.text;
      inputs.licensePath = found.name;
    }
  }
  const notice = await first(top ? top.filter((p) => NOTICE_NAME.test(p)).sort() : NOTICE_FILES);
  inputs.notice = notice ? { state: 'ok', text: notice.text } : { state: notice === null ? 'none' : 'unknown', text: '' };
}

const FIELDS = ['slug', 'spdx', 'url', 'copyright', 'text', 'notice'];

/**
 * 이용 조건 파일을 어떻게 할지 정합니다.
 *   facts: 이번에 만든 사실, inputs: 받은 자료, prev: 이미 있는 이용 조건 파일(없으면 null), fetchedAt: 받은 시각
 *   translated: 그 저장소의 번역문이 content/ 에 남아 있는지
 * 돌려주는 값: { action: 'write' | 'remove' | 'keep', data?, reason }
 *   write  새로 쓰거나 바뀐 것을 씀        remove  이제 번역이 허락되지 않아 지움
 *   keep   그대로 둠. reason 이 'missing' 이면 전문이나 NOTICE 를 못 받아 새로 쓰지 못한 것,
 *          'translated' 면 번역문이 남아 있어 예전 이용 조건을 지우거나 덮어쓰지 않은 것
 */
export function planLicenseFile({ facts, inputs, prev = null, fetchedAt, translated = false }) {
  if (!inputs?.api || inputs.exists === false || inputs.rawError) return { action: 'keep', reason: 'not-judged' };
  if (facts.license?.translateAllowed !== true) {
    if (prev && translated) return { action: 'keep', reason: 'translated' };
    return prev ? { action: 'remove', reason: 'not-allowed' } : { action: 'keep', reason: 'not-allowed' };
  }
  const text = str(inputs.licenseText);
  const notice = inputs.notice ?? { state: 'unknown', text: '' };
  // NOTICE 가 있는데 못 받았으면 "없음"이라고 적지 않습니다. 파일이 없으면 번역문이 실리지 않을 뿐입니다.
  if (text.trim() === '' || text.length > MAX_TEXT || notice.state === 'unknown' || notice.text.length > MAX_TEXT) return { action: 'keep', reason: 'missing' };
  const file = [str(inputs.api.default_branch) || 'HEAD', inputs.licensePath || 'LICENSE'].flatMap((p) => p.split('/')).map(encodeURIComponent).join('/');
  const data = { slug: facts.slug, spdx: facts.license.spdx, url: `${repoUrl(facts.fullName)}/blob/${file}`, copyright: copyrightLines(text), text, notice: notice.text, fetchedAt };
  // 새로 받은 글에서 저작권 줄이 사라졌으면, 번역문이 남아 있는 동안에는 저작권 줄이 있는 예전 것을 둡니다.
  if (translated && prev && needsCopyrightLine(data.spdx) && !data.copyright.length && prev.copyright?.length) return { action: 'keep', reason: 'translated' };
  // 내용이 그대로면 처음 받은 시각을 남깁니다(날마다 시각만 바뀐 기록이 쌓이지 않게).
  if (prev && FIELDS.every((k) => JSON.stringify(prev[k]) === JSON.stringify(data[k]))) return { action: 'keep', reason: 'same' };
  return { action: 'write', data, reason: prev ? 'changed' : 'new' };
}
