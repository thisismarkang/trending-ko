// 초안 프로그램이 함께 쓰는 글자 다루기 함수입니다.
// 설명서(README)는 믿을 수 없는 글이므로, 여기서 "사람 눈에 보이는 글"만 남긴 뒤에 AI에게 주고 대조에도 씁니다.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function sha256(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

/** 글자 수(이모지도 한 글자로 셉니다) */
export function charLen(s) {
  return [...String(s)].length;
}

/** 대조용: 공백과 대소문자만 무시합니다. */
export function squash(s) {
  return String(s).normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** 대조용: 공백만 무시하고 대소문자는 그대로 둡니다(붙여 넣을 명령용). */
export function squashWs(s) {
  return String(s).normalize('NFC').replace(/\s+/g, ' ').trim();
}

/** 한 줄짜리 칸 정리: 줄바꿈과 겹친 공백을 한 칸으로. 글자가 아니면 ''. */
export function oneLine(v) {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
}

/**
 * 마크다운을 "코드 구역"과 "그 밖"으로 나눕니다.
 * 코드 구역은 ``` 또는 ~~~ 로 여닫는 줄 사이입니다. 닫는 줄이 없으면 글 끝까지를 코드로 봅니다.
 * 돌려주는 조각을 이어 붙이면 원래 글과 똑같습니다. 코드 조각에는 closed(닫는 줄이 있었는지)가 붙습니다.
 */
export function splitFences(md) {
  const lines = String(md).split(/(?<=\n)/); // 줄바꿈을 줄 끝에 붙여 둡니다
  const parts = [];
  let buf = '';
  let open = null; // { ch, len }
  const flush = (code, closed = true) => {
    if (buf) parts.push(code ? { code, closed, text: buf } : { code, text: buf });
    buf = '';
  };
  for (const line of lines) {
    if (!open) {
      const m = /^[ \t]{0,12}(?:>[ \t]?)*[ \t]*(`{3,}|~{3,})(.*)$/s.exec(line);
      // 여는 줄: ``` 뒤의 글(언어 이름)에 ` 가 있으면 코드 구역이 아닙니다.
      if (m && !(m[1][0] === '`' && m[2].includes('`'))) {
        flush(false);
        open = { ch: m[1][0], len: m[1].length };
        buf = line;
        continue;
      }
      buf += line;
    } else {
      buf += line;
      const m = /^[ \t]{0,12}(?:>[ \t]?)*[ \t]*(`{3,}|~{3,})[ \t]*\r?\n?$/.exec(line);
      if (m && m[1][0] === open.ch && m[1].length >= open.len) {
        flush(true);
        open = null;
      }
    }
  }
  flush(open !== null, false);
  return parts;
}

// 눈에 보이지 않는 글자: 폭 없는 공백, 방향 바꿈 표시, 유니코드 "꼬리표" 글자(숨은 지시를 싣는 데 쓰입니다).
const INVISIBLE_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u00AD\u180E]|\uDB40[\uDC00-\uDC7F]/g;

const FENCE_OPEN_RE = /^[ \t]{0,12}(?:>[ \t]?)*[ \t]*(`{3,}|~{3,})([^\n]*)$/m;
const HIDDEN_OPEN_RE =
  /<!--|<(script|style|template|noscript)\b[^<>]*>|<([a-zA-Z][a-zA-Z0-9]*)\b[^<>]*(?:\shidden(?=[\s>=/])|display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0)[^<>]*>/i;
const VOID_TAGS = new Set(['input', 'img', 'br', 'hr', 'meta', 'link', 'source', 'wbr', 'area', 'col', 'embed', 'track']);

/** pos 뒤에서 정규식이 처음 맞는 곳을 찾습니다. 없으면 null. */
function findFrom(re, src, pos) {
  const r = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  r.lastIndex = pos;
  return r.exec(src);
}

/**
 * 화면에 보이지 않는 부분을 지웁니다. 앞에서부터 읽으며 "먼저 열린 것"을 따릅니다.
 * - 코드 구역이 먼저 열리면 닫힐 때까지 그대로 둡니다(코드 안의 주석 글자는 진짜 코드입니다).
 * - HTML 주석이나 숨김 요소가 먼저 열리면 닫힐 때까지 통째로 지웁니다(그 안의 코드 구역도 함께).
 *   닫히지 않으면 글 끝까지 지웁니다.
 */
function stripHidden(src) {
  let out = '';
  let pos = 0;
  while (pos < src.length) {
    const f = findFrom(FENCE_OPEN_RE, src, pos);
    const fenceOk = f && !(f[1][0] === '`' && f[2].includes('`'));
    const h = findFrom(HIDDEN_OPEN_RE, src, pos);
    const fi = fenceOk ? f.index : Infinity;
    const hi = h ? h.index : Infinity;
    if (fi === Infinity && hi === Infinity) {
      // 코드 구역이 아닌 ``` 줄만 남았을 수 있으니 한 번에 붙이고 끝냅니다.
      out += src.slice(pos);
      break;
    }
    if (fi <= hi) {
      // 코드 구역: 닫는 줄까지 그대로
      const afterOpen = f.index + f[0].length;
      const ch = f[1][0] === '`' ? '`' : '~';
      const closeRe = new RegExp('^[ \\t]{0,12}(?:>[ \\t]?)*[ \\t]*' + (ch === '`' ? '`' : '~') + '{' + f[1].length + ',}[ \\t]*$', 'm');
      const c = findFrom(closeRe, src, afterOpen);
      if (!c) {
        out += src.slice(pos);
        break;
      }
      const end = c.index + c[0].length;
      out += src.slice(pos, end);
      pos = end;
      continue;
    }
    out += src.slice(pos, h.index);
    const afterTag = h.index + h[0].length;
    if (h[0] === '<!--') {
      const e = src.indexOf('-->', afterTag);
      pos = e < 0 ? src.length : e + 3;
    } else {
      const tag = (h[1] || h[2]).toLowerCase();
      if (VOID_TAGS.has(tag)) {
        pos = afterTag;
      } else {
        const c = findFrom(new RegExp('</' + tag + '\\s*>', 'i'), src, afterTag);
        pos = c ? c.index + c[0].length : src.length;
      }
    }
  }
  return out;
}

/**
 * 설명서에서 사람 눈에 보이는 글만 남깁니다.
 * - HTML 주석, 숨김 요소, 마크다운 주석 꼼수를 지웁니다(코드 구역 안은 그대로 둡니다).
 * - 보이지 않는 글자를 지웁니다.
 * - 우리 자리표시자 괄호(⟦ ⟧)가 원문에 있으면 보통 괄호로 바꿉니다(자리표시자 흉내 방지).
 */
export function visibleReadme(md) {
  const src = String(md ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(INVISIBLE_RE, '')
    .replace(/⟦/g, '[[')
    .replace(/⟧/g, ']]');
  let stripped = stripHidden(src);
  for (let i = 0; i < 5; i++) {
    const again = stripHidden(stripped);
    if (again === stripped) break;
    stripped = again;
  }
  return splitFences(stripped)
    .map((p) =>
      p.code
        ? p.text
        : // 마크다운 주석 꼼수: [//]: # (글)  또는  [comment]: <> (글)
          p.text.replace(/^[ \t]{0,3}\[[^\]\n]*\]:[ \t]*(?:#|<>)[ \t]*(?:\(.*\)|".*"|'.*')?[ \t]*$/gm, ''),
    )
    .join('');
}

/** 줄 경계에서 자릅니다. 넘치면 truncated: true. */
export function clipText(text, max) {
  const s = String(text);
  if (s.length <= max) return { text: s, truncated: false };
  let cut = s.slice(0, max);
  const nl = cut.lastIndexOf('\n');
  if (nl > max * 0.5) cut = cut.slice(0, nl + 1);
  return { text: cut, truncated: true };
}

/** 번역 원문용 자르기: 줄 경계에서 자르고, 닫히지 않은 코드 구역이 끝에 남으면 그 앞에서 끊습니다. */
export function clipMarkdown(md, max) {
  const first = clipText(md, max);
  if (!first.truncated) return first;
  const parts = splitFences(first.text);
  const last = parts[parts.length - 1];
  if (last && last.code && !last.closed) parts.pop();
  return { text: parts.map((p) => p.text).join(''), truncated: true };
}

/** 임시 파일에 쓴 뒤 이름을 바꿉니다(반쯤 쓴 파일이 남지 않게). */
export function writeFileAtomic(p, text) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, text, 'utf8');
  try {
    fs.renameSync(tmp, p);
  } catch (e) {
    // Windows에서 백신·색인 프로그램이 파일을 잠깐 붙잡고 있으면 이름 바꾸기가 막힐 수 있습니다. 그때는 덮어쓴 뒤 임시 파일을 지웁니다.
    if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
    fs.copyFileSync(tmp, p);
    fs.unlinkSync(tmp);
  }
}

export function writeJsonAtomic(p, obj) {
  writeFileAtomic(p, JSON.stringify(obj, null, 2) + '\n');
}

/** 이 파일이 `node 파일이름`으로 직접 실행됐는지(다른 파일이 불러 쓴 것이 아닌지) */
export function isDirectRun(importMetaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  try {
    const a = path.resolve(fileURLToPath(importMetaUrl));
    const b = path.resolve(argv1);
    return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch {
    return false;
  }
}
