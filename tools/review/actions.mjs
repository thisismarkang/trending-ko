// 검수실의 파일 작업 함수 모음입니다.
// 운영자가 AI 초안을 읽고, 고치고, 승인하거나 버릴 때 실제로 파일을 옮기는 일을 여기서 합니다.
//
// 쓰는 법
//   import { createActions } from './actions.mjs';
//   const actions = createActions();                    // 실제 폴더(content/, data/, .cache/)를 씁니다.
//   const actions = createActions({ dirs, config });    // 시험에서는 임시 폴더와 가짜 설정을 넣습니다.
//   await actions.listDrafts();
//
// 약속
//   - 모든 함수는 await 해서 씁니다.
//   - 받아들일 수 없는 요청(잘못된 slug, 확인 상자 빠짐, 검사 통과 못 함)은 예외를 던지지 않고
//     { ok: false, code, message, problems } 를 돌려줍니다. 화면은 message 와 problems 를 그대로 보여 줍니다.
//   - 파일은 임시 파일에 다 쓴 뒤 이름을 바꿉니다. 반쯤 쓴 파일이 남지 않습니다.
//   - 설명서(README)와 초안 속 글은 자료일 뿐입니다. 여기서는 글자로만 다루고, 지시로 받아들이지 않습니다.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, DIR } from '../../pipeline/lib/paths.mjs';
import { kstIso, kstDate, kstHuman, kstHumanDate } from '../../pipeline/lib/kst.mjs';
import { readJson, readText, listJsonNames, ensureDir, removeFile } from '../../pipeline/lib/io.mjs';
import { isValidSlug, isValidFullName, repoUrl, toolPath } from '../../pipeline/lib/slug.mjs';
import { loadConfig } from '../../pipeline/lib/store.mjs';
import { copyNeedsManual } from '../../pipeline/ops/download-command.mjs';

/**
 * 글자 수·개수 상한. koName·what·sentence 는 계약 6절 값이고,
 * find·copy·useCases·cautions·steps·troubles·minutesMax 는 초안 검사 프로그램(pipeline/draft/validate.mjs 의 MAX)과 같은 값입니다.
 * operatorNote·reason·videoUrl·readmeChars 는 검수실이 정한 값입니다.
 */
export const LIMITS = Object.freeze({
  koName: 30,
  headline: 36,
  what: 90,
  sentence: 160,
  find: 60,
  copy: 400,
  operatorNote: 300,
  reason: 160,
  videoUrl: 300,
  useCases: 8,
  cautions: 5,
  steps: 12,
  troubles: 3,
  minutesMax: 240,
  readmeChars: 400000,
});

/** 공유 묶음 첫 줄에 넣는 고지 문장입니다. */
export const DISCLOSE_LINE = '제가 만든 사이트이고 광고가 붙어 있습니다.';

/** pipeline/draft/forbidden.mjs 가 없을 때 쓰는 금지어(계약 6절 5번). '공식'은 '비공식'을 빼고 봅니다. */
const FALLBACK_FORBIDDEN = [
  { word: '안전합니다', re: /안전합니다/ },
  { word: '검증된', re: /검증된/ },
  { word: '검증됨', re: /검증됨/ },
  { word: '보장', re: /보장/ },
  { word: '공식', re: /(?<!비)공식/ },
  { word: '무조건', re: /무조건/ },
  { word: '최고의', re: /최고의/ },
];

const EDITABLE_KEYS = ['koName', 'headline', 'what', 'example', 'overview', 'useCases', 'cautions', 'howto', 'operatorNote', 'review'];
const EXAMPLE_KEYS = ['taskId', 'before', 'after', 'hurdle'];
const EXAMPLE_TEXT_KEYS = ['before', 'after', 'hurdle'];
const OVERVIEW_KEYS = ['what', 'who', 'prep'];
const HOWTO_KEYS = ['minutes', 'steps', 'done', 'troubles', 'remove'];
const STEP_KEYS = ['text', 'find', 'copy'];

const BLOCKING_CHECK_IDS = ['fork', 'young', 'pipe-to-shell'];

// ───────────────────────── 작은 도구들 ─────────────────────────

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function clone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

/** 한 줄 글로 다듬습니다(줄바꿈·제어 문자는 빈칸으로, 앞뒤 빈칸 없앰). */
function oneLine(v) {
  return String(v)
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 붙여 넣을 글(명령·주소)은 안쪽 빈칸을 그대로 둡니다. 줄바꿈만 통일하고 앞뒤 빈칸을 없앱니다. */
function copyText(v) {
  return String(v)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim();
}

/** 대조용: 공백 차이만 무시합니다(대소문자는 그대로). 초안 검사 프로그램의 squashWs 와 같은 방식입니다. */
function squashWs(s) {
  return String(s).normalize('NFC').replace(/\s+/g, ' ').trim();
}

function charCount(s) {
  return [...String(s ?? '')].length;
}

function refuse(code, message, extra = {}) {
  return { ok: false, code, message, ...extra };
}

function badSlug() {
  return refuse('bad-slug', '저장소 이름(slug) 형식이 올바르지 않습니다.');
}

/** 임시 파일에 쓰고 이름을 바꿉니다. 중간에 실패해도 원래 파일은 그대로입니다. */
function writeJsonAtomic(p, obj) {
  ensureDir(path.dirname(p));
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  try {
    fs.renameSync(tmp, p);
  } catch (e) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // 임시 파일을 못 지워도 원래 파일에는 영향이 없습니다.
    }
    throw e;
  }
}

/** JSON 파일을 읽습니다. 없으면 { missing: true }, 깨졌으면 { broken: true }. */
function readJsonSafe(p) {
  if (!fs.existsSync(p)) return { missing: true };
  try {
    const v = readJson(p, null);
    if (!isPlainObject(v)) return { broken: true, reason: '파일 내용이 글 모양이 아닙니다.' };
    return { value: v };
  } catch (e) {
    return { broken: true, reason: '파일을 읽을 수 없습니다(내용이 깨졌습니다).' };
  }
}

function humanTime(iso) {
  if (typeof iso !== 'string' || !iso) return '';
  const t = Date.parse(iso);
  return Number.isNaN(t) ? '' : kstHuman(iso);
}

// ───────────────────────── 금지어 ─────────────────────────

function toMatcher(entry) {
  if (typeof entry === 'string' && entry) return { word: entry, re: new RegExp(entry.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) };
  if (entry instanceof RegExp) return { word: entry.source, re: new RegExp(entry.source, entry.flags.replace(/[gy]/g, '')) };
  if (isPlainObject(entry)) {
    const re = [entry.re, entry.pattern, entry.regex].find((r) => r instanceof RegExp);
    const word = [entry.word, entry.text, entry.label, entry.id].find((w) => typeof w === 'string' && w);
    if (re) return { word: word || re.source, re: new RegExp(re.source, re.flags.replace(/[gy]/g, '')) };
    if (word) return toMatcher(word);
  }
  return null;
}

/** 금지어 찾는 함수를 만듭니다. list 가 없으면 계약에 적힌 기본 목록을 씁니다. */
function makeForbiddenFinder(source) {
  if (typeof source === 'function') {
    return (text) => {
      try {
        const r = source(text);
        // pipeline/draft/forbidden.mjs 의 findForbidden 은 [{ id, label, match, why }] 를 돌려줍니다.
        if (Array.isArray(r)) return r.map((x) => (typeof x === 'string' ? x : [x?.match, x?.word, x?.label, x?.text, x?.id].find((v) => typeof v === 'string' && v) || '')).filter(Boolean);
        if (typeof r === 'string' && r) return [r];
        if (r === true) return ['금지어'];
      } catch {
        // 바깥 함수가 실패하면 기본 목록으로 넘어갑니다.
      }
      return FALLBACK_FORBIDDEN.filter((m) => m.re.test(text)).map((m) => m.word);
    };
  }
  const list = Array.isArray(source) ? source.map(toMatcher).filter(Boolean) : [];
  const matchers = list.length ? list : FALLBACK_FORBIDDEN;
  return (text) => matchers.filter((m) => m.re.test(text)).map((m) => m.word);
}

/** pipeline/draft/forbidden.mjs 가 있으면 그 목록을 가져옵니다(없거나 모양을 모르면 null). */
async function loadForbiddenModule(root) {
  const p = path.join(root, 'pipeline', 'draft', 'forbidden.mjs');
  if (!fs.existsSync(p)) return null;
  try {
    const mod = await import(pathToFileURL(p).href);
    const fn = [mod.findForbidden, mod.forbiddenIn, mod.checkForbidden].find((f) => typeof f === 'function');
    if (fn) return fn;
    const list = [mod.FORBIDDEN, mod.FORBIDDEN_WORDS, mod.FORBIDDEN_PATTERNS, mod.forbidden, mod.WORDS, mod.default].find((v) => Array.isArray(v) && v.length);
    return list || null;
  } catch {
    return null;
  }
}

// ───────────────────────── 주소(URL·도메인) 찾기 ─────────────────────────

const URL_RE = /https?:\/\/[^\s<>"'`\u0080-\uffff]+/gi;
// 파일 이름(SKILL.md, run.py 같은 것)을 주소로 잘못 보지 않도록, 흔한 주소 끝말만 봅니다.
const DOMAIN_RE =
  /(?<![\w@/.-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|net|org|io|ai|dev|app|co|kr|me|xyz|gg|tv|info|biz|site|online|tech|cloud|page|link|ly|to|us|uk|jp|cn|de|fr)(?![\w-])(?:\/[^\s<>"'`\u0080-\uffff]*)?/gi;

function stripTrail(u) {
  return u.replace(/[.,;:!?)\]}>'"]+$/g, '');
}

/** 글 속의 주소를 모두 찾아 돌려줍니다(중복 없이). */
export function findAddresses(text) {
  const s = String(text ?? '');
  const out = new Set();
  const rest = s.replace(URL_RE, (m) => {
    const u = stripTrail(m);
    if (u.length > 'https://'.length) out.add(u);
    return ' ';
  });
  for (const m of rest.matchAll(DOMAIN_RE)) out.add(stripTrail(m[0]));
  return [...out];
}

function addressKey(u) {
  return u
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/+$/, '');
}

/** 계약 6절 3번: https://claude.ai 와 https://github.com/<fullName> 은 언제나 허용합니다. */
function isAlwaysAllowedAddress(u, fullName) {
  const key = addressKey(u);
  if (key === 'claude.ai' || key.startsWith('claude.ai/')) return true;
  if (typeof fullName === 'string' && fullName) {
    const base = `github.com/${fullName.toLowerCase()}`;
    if (key === base || key.startsWith(base + '/')) return true;
  }
  return false;
}

function isHttpUrl(u) {
  if (typeof u !== 'string' || /\s/.test(u)) return false;
  try {
    const parsed = new URL(u);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.hostname.includes('.') && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

// ───────────────────────── 검사할 글 칸 모으기 ─────────────────────────

/** 방문자에게 보이는 글 칸을 모두 [{ path, label, value, limit }] 로 폅니다. */
function textFields(draft) {
  const out = [];
  const add = (p, label, value, limit) => out.push({ path: p, label, value, limit });
  add('koName', '한국어 이름', draft.koName, LIMITS.koName);
  add('headline', '목록에 나오는 제목', draft.headline, LIMITS.headline);
  add('what', '무엇을 해 주는지 한 문장', draft.what, LIMITS.what);
  if (isPlainObject(draft.example)) {
    add('example.before', '직무 예시의 "지금 하는 방식"', draft.example.before, LIMITS.sentence);
    add('example.after', '직무 예시의 "이 도구를 쓸 때"', draft.example.after, LIMITS.sentence);
    add('example.hurdle', '걸림돌 한 가지', draft.example.hurdle, LIMITS.sentence);
  }
  if (isPlainObject(draft.overview)) {
    add('overview.what', '한눈에 보기: 무엇인가요', draft.overview.what, LIMITS.sentence);
    add('overview.who', '한눈에 보기: 누구에게 맞나요', draft.overview.who, LIMITS.sentence);
    add('overview.prep', '한눈에 보기: 준비물', draft.overview.prep, LIMITS.sentence);
  }
  (Array.isArray(draft.useCases) ? draft.useCases : []).forEach((u, i) => add(`useCases[${i}].text`, `직무 예시 ${i + 1}`, u?.text, LIMITS.sentence));
  (Array.isArray(draft.cautions) ? draft.cautions : []).forEach((c, i) => add(`cautions[${i}]`, `주의할 점 ${i + 1}`, c, LIMITS.sentence));
  if (isPlainObject(draft.howto)) {
    (Array.isArray(draft.howto.steps) ? draft.howto.steps : []).forEach((s, i) => {
      add(`howto.steps[${i}].text`, `따라 하기 ${i + 1}단계`, s?.text, LIMITS.sentence);
      add(`howto.steps[${i}].find`, `따라 하기 ${i + 1}단계의 "화면에서 찾을 글자"`, s?.find, LIMITS.find);
    });
    add('howto.done', '설치가 끝났는지 아는 법', draft.howto.done, LIMITS.sentence);
    (Array.isArray(draft.howto.troubles) ? draft.howto.troubles : []).forEach((t, i) => add(`howto.troubles[${i}]`, `안 될 때 ${i + 1}`, t, LIMITS.sentence));
    add('howto.remove', '지우는 법', draft.howto.remove, LIMITS.sentence);
  }
  add('operatorNote', '운영자 한마디', draft.operatorNote, LIMITS.operatorNote);
  return out;
}

function stepCopies(draft) {
  if (!isPlainObject(draft?.howto) || !Array.isArray(draft.howto.steps)) return [];
  return draft.howto.steps.map((s) => (typeof s?.copy === 'string' ? copyText(s.copy) : ''));
}

function allVisibleText(draft) {
  if (!isPlainObject(draft)) return '';
  return [...textFields(draft).map((f) => (typeof f.value === 'string' ? f.value : '')), ...stepCopies(draft)].join('\n');
}

// ───────────────────────── 검수실 자체 검사 ─────────────────────────

/**
 * 검수실 자체 검사. slug, 글자 수, 금지어, 주소, 붙여 넣을 글을 봅니다.
 *   original: 고치기 전의 초안(저장할 때만 넣음). 이 PC에 설명서가 없을 때 "새로 생긴 주소·명령"을 가려내는 기준이 됩니다.
 *   readme: 설명서 원문 글자(이 PC에 없으면 null)
 * 돌려주는 값: [{ field, message }]
 */
export function checkDraft(draft, { slug, original = null, readme = null, config, findForbidden = makeForbiddenFinder(null) } = {}) {
  const problems = [];
  const add = (field, message) => problems.push({ field, message });

  if (!isPlainObject(draft)) return [{ field: '', message: '초안 파일의 모양이 올바르지 않습니다.' }];
  if (!isValidSlug(draft.slug) || (slug !== undefined && draft.slug !== slug)) add('slug', '파일 이름과 글 안의 저장소 이름(slug)이 서로 다릅니다.');
  if (typeof draft.fullName !== 'string' || !isValidFullName(draft.fullName)) add('fullName', '저장소 원래 이름의 형식이 올바르지 않습니다.');

  // 1) 글자 수와 형식
  for (const f of textFields(draft)) {
    if (f.value === undefined || f.value === null) continue;
    if (typeof f.value !== 'string') {
      add(f.path, `${f.label}: 글자가 아닌 값이 들어 있습니다.`);
      continue;
    }
    const n = charCount(f.value);
    if (n > f.limit) add(f.path, `${f.label}: ${n}자입니다. ${f.limit}자 안으로 줄여 주세요.`);
  }
  if (typeof draft.koName !== 'string' || !draft.koName.trim()) add('koName', '한국어 이름이 비어 있습니다.');
  if (typeof draft.what !== 'string' || !draft.what.trim()) add('what', '무엇을 해 주는지 한 문장이 비어 있습니다.');
  if (isPlainObject(draft.overview) && (typeof draft.overview.what !== 'string' || !draft.overview.what.trim())) add('overview.what', '한눈에 보기의 "무엇인가요"가 비어 있습니다.');
  if (isPlainObject(draft.example)) {
    const ex = draft.example;
    const has = (k) => typeof ex[k] === 'string' && ex[k].trim() !== '';
    if (has('before') !== has('after')) add(has('before') ? 'example.after' : 'example.before', '직무 예시는 "지금 하는 방식"과 "이 도구를 쓸 때"를 둘 다 적거나 둘 다 비워 주세요.');
    if ((has('before') || has('after') || has('hurdle')) && !has('taskId')) add('example.taskId', '직무 예시가 어느 일감의 예시인지 골라 주세요.');
  }

  // 2) 금지어
  for (const f of textFields(draft)) {
    if (typeof f.value !== 'string' || !f.value) continue;
    const hits = [...new Set(findForbidden(f.value))];
    if (hits.length) add(f.path, `${f.label}: 쓰지 않기로 한 말이 있습니다(${hits.join(', ')}). 사실만 적어 주세요.`);
  }

  // 3) 새 주소 없음
  const readmeText = typeof readme === 'string' ? readme.toLowerCase() : null;
  const originalText = isPlainObject(original) ? allVisibleText(original).toLowerCase() : null;
  const addressSource = readmeText ?? originalText; // 설명서가 있으면 설명서만, 없으면 고치기 전 글을 기준으로 봅니다.
  if (addressSource !== null) {
    for (const f of textFields(draft)) {
      if (typeof f.value !== 'string' || !f.value) continue;
      for (const u of findAddresses(f.value)) {
        if (isAlwaysAllowedAddress(u, draft.fullName)) continue;
        if (addressSource.includes(addressKey(u))) continue;
        const where = readmeText !== null ? '설명서 원문에 없는' : '고치기 전 글에 없던';
        add(f.path, `${f.label}: ${where} 주소가 있습니다(${u}). 주소를 빼 주세요.`);
      }
    }
  }

  // 4) 붙여 넣을 글(copy)은 설명서 원문에 그대로 있어야 합니다.
  const steps = isPlainObject(draft.howto) && Array.isArray(draft.howto.steps) ? draft.howto.steps : [];
  const readmeSquashed = typeof readme === 'string' ? squashWs(readme) : null;
  const originalCopies = isPlainObject(original) ? new Set(stepCopies(original).map(squashWs)) : null;
  steps.forEach((s, i) => {
    const field = `howto.steps[${i}].copy`;
    const label = `따라 하기 ${i + 1}단계의 "붙여 넣을 글"`;
    if (s?.copy === undefined || s?.copy === null || s?.copy === '') return;
    if (typeof s.copy !== 'string') return add(field, `${label}: 글자가 아닌 값이 들어 있습니다.`);
    if (charCount(s.copy) > LIMITS.copy) return add(field, `${label}: 너무 깁니다. ${LIMITS.copy}자 안으로 줄여 주세요.`);
    const c = squashWs(s.copy);
    if (!c) return;
    if (readmeSquashed !== null) {
      // 공백 차이만 무시하고, 글자는 대소문자까지 원문과 같아야 합니다.
      if (!readmeSquashed.includes(c)) add(field, `${label}: 설명서 원문에 그대로 있는 글이 아닙니다. 원문에서 복사해 넣거나 칸을 비워 주세요.`);
    } else if (originalCopies !== null) {
      if (!originalCopies.has(c)) add(field, `${label}: 이 PC에 설명서 원문이 없어 새 글을 확인할 수 없습니다. 처음 값 그대로 두거나 칸을 비워 주세요.`);
    }
  });

  // 5) 따라 하기 모양
  if (draft.howto !== null && draft.howto !== undefined) {
    if (!isPlainObject(draft.howto)) add('howto', '따라 하기의 모양이 올바르지 않습니다.');
    else {
      if (!Array.isArray(draft.howto.steps) || draft.howto.steps.length === 0) add('howto.steps', '따라 하기에는 단계가 하나 이상 있어야 합니다. 통째로 빼려면 "따라 하기 빼기"를 눌러 주세요.');
      else if (draft.howto.steps.length > LIMITS.steps) add('howto.steps', `따라 하기 단계가 너무 많습니다. ${LIMITS.steps}단계 안으로 줄여 주세요.`);
      steps.forEach((s, i) => {
        if (!isPlainObject(s) || typeof s.text !== 'string' || !s.text.trim()) add(`howto.steps[${i}].text`, `따라 하기 ${i + 1}단계: 설명 글이 비어 있습니다.`);
      });
      const m = draft.howto.minutes;
      if (!Number.isInteger(m) || m < 1 || m > LIMITS.minutesMax) add('howto.minutes', `걸리는 시간(분)은 1에서 ${LIMITS.minutesMax} 사이의 숫자로 적어 주세요.`);
    }
  }

  // 6) 일감 id 는 사전에 있는 것만
  const taskById = config?.taskById || {};
  if (isPlainObject(draft.example) && draft.example.taskId && !taskById[draft.example.taskId]) add('example.taskId', '직무 예시의 일감이 일감 사전에 없습니다.');
  (Array.isArray(draft.useCases) ? draft.useCases : []).forEach((u, i) => {
    if (!isPlainObject(u) || typeof u.taskId !== 'string' || !taskById[u.taskId]) add(`useCases[${i}].taskId`, `직무 예시 ${i + 1}: 일감이 일감 사전에 없습니다.`);
  });
  if (Array.isArray(draft.useCases) && draft.useCases.length > LIMITS.useCases) add('useCases', `직무 예시가 너무 많습니다. ${LIMITS.useCases}개 안으로 줄여 주세요.`);
  if (Array.isArray(draft.cautions) && draft.cautions.length > LIMITS.cautions) add('cautions', `주의할 점이 너무 많습니다. ${LIMITS.cautions}개 안으로 줄여 주세요.`);

  // 7) 영상 주소 형식
  const v = draft.review?.videoUrl;
  if (v !== undefined && v !== null && v !== '') {
    if (typeof v !== 'string' || charCount(v) > LIMITS.videoUrl || !isHttpUrl(v) || !v.startsWith('https://')) {
      add('review.videoUrl', '영상 주소: https:// 로 시작하는 주소를 통째로 붙여 넣어 주세요.');
    }
  }

  return problems;
}

// ───────────────────────── 운영자가 고친 글을 초안에 얹기 ─────────────────────────

/**
 * 고칠 수 있는 칸만 골라 초안에 얹습니다. 그 밖의 칸(slug, tasks, translation, ai, review.status 등)은 건드리지 않습니다.
 * 돌려주는 값: { next, problems }
 */
export function applyChanges(draft, changes, config) {
  const problems = [];
  const add = (field, message) => problems.push({ field, message });
  const next = clone(draft);
  if (!isPlainObject(changes)) return { next, problems: [{ field: '', message: '고친 내용의 모양이 올바르지 않습니다.' }] };

  for (const key of Object.keys(changes)) {
    if (!EDITABLE_KEYS.includes(key)) add(key, `검수실에서 고칠 수 없는 칸입니다: ${key.slice(0, 40)}`);
  }

  const str = (field, v, normalize = oneLine) => {
    if (typeof v !== 'string') {
      add(field, '글자가 아닌 값이 들어왔습니다.');
      return null;
    }
    return normalize(v);
  };
  const onlyKeys = (field, obj, allowed) => {
    for (const k of Object.keys(obj)) if (!allowed.includes(k)) add(`${field}.${k.slice(0, 40)}`, `검수실에서 고칠 수 없는 칸입니다: ${field}.${k.slice(0, 40)}`);
  };

  for (const key of ['koName', 'headline', 'what', 'operatorNote']) {
    if (key in changes) {
      const v = str(key, changes[key]);
      if (v !== null) next[key] = v;
    }
  }

  const draftTaskIds = new Set((Array.isArray(draft.tasks) ? draft.tasks.map((t) => t?.id) : []).filter((id) => typeof id === 'string' && id));

  for (const [key, allowed, textKeys] of [['example', EXAMPLE_KEYS, EXAMPLE_TEXT_KEYS], ['overview', OVERVIEW_KEYS, OVERVIEW_KEYS]]) {
    if (!(key in changes)) continue;
    if (!isPlainObject(changes[key])) {
      add(key, '모양이 올바르지 않습니다.');
      continue;
    }
    onlyKeys(key, changes[key], allowed);
    const base = isPlainObject(next[key]) ? next[key] : {};
    for (const k of textKeys) {
      if (k in changes[key]) {
        const v = str(`${key}.${k}`, changes[key][k]);
        if (v !== null) base[k] = v;
      }
    }
    next[key] = base;
  }
  if ('example' in changes && isPlainObject(changes.example) && isPlainObject(next.example)) {
    const ex = next.example;
    if ('taskId' in changes.example) {
      const id = changes.example.taskId;
      // 예시의 일감은 이 초안이 근거와 함께 가진 일감 중에서만 고를 수 있습니다.
      if (typeof id !== 'string' || (id !== '' && id !== draft.example?.taskId && !draftTaskIds.has(id))) add('example.taskId', '직무 예시: 이 초안에 없는 일감입니다.');
      else ex.taskId = id;
    }
    for (const k of EXAMPLE_KEYS) if (typeof ex[k] !== 'string') ex[k] = '';
    // 세 칸을 다 비우면 예시를 통째로 뺀 것으로 봅니다.
    if (!ex.before && !ex.after && !ex.hurdle) ex.taskId = '';
    next.example = { taskId: ex.taskId, before: ex.before, after: ex.after, hurdle: ex.hurdle };
  }

  if ('useCases' in changes) {
    if (!Array.isArray(changes.useCases)) add('useCases', '직무 예시의 모양이 올바르지 않습니다.');
    else {
      // 일감은 이 초안이 이미 가진 것 중에서만 고를 수 있습니다.
      const allowedTasks = new Set([...draftTaskIds, ...(Array.isArray(draft.useCases) ? draft.useCases.map((u) => u?.taskId) : []), draft.example?.taskId].filter((id) => typeof id === 'string' && id));
      const list = [];
      changes.useCases.forEach((u, i) => {
        if (!isPlainObject(u) || typeof u.taskId !== 'string' || typeof u.text !== 'string') return add(`useCases[${i}]`, `직무 예시 ${i + 1}: 모양이 올바르지 않습니다.`);
        const text = oneLine(u.text);
        if (!text) return; // 빈 칸은 뺀 것으로 봅니다.
        if (!allowedTasks.has(u.taskId) || !config?.taskById?.[u.taskId]) return add(`useCases[${i}].taskId`, `직무 예시 ${i + 1}: 이 초안에 없는 일감입니다.`);
        list.push({ taskId: u.taskId, text });
      });
      next.useCases = list;
    }
  }

  if ('cautions' in changes) {
    if (!Array.isArray(changes.cautions)) add('cautions', '주의할 점의 모양이 올바르지 않습니다.');
    else {
      const list = [];
      changes.cautions.forEach((c, i) => {
        const v = str(`cautions[${i}]`, c);
        if (v) list.push(v);
      });
      next.cautions = list;
    }
  }

  if ('howto' in changes) {
    const h = changes.howto;
    if (h === null) next.howto = null;
    else if (!isPlainObject(h)) add('howto', '따라 하기의 모양이 올바르지 않습니다.');
    else {
      onlyKeys('howto', h, HOWTO_KEYS);
      const base = isPlainObject(next.howto) ? next.howto : { minutes: 5, device: 'pc', steps: [], done: '', troubles: [], remove: '' };
      if ('minutes' in h) {
        if (Number.isInteger(h.minutes)) base.minutes = h.minutes;
        else add('howto.minutes', '걸리는 시간(분)은 숫자로 적어 주세요.');
      }
      if ('steps' in h) {
        if (!Array.isArray(h.steps)) add('howto.steps', '따라 하기 단계의 모양이 올바르지 않습니다.');
        else {
          const steps = [];
          h.steps.forEach((s, i) => {
            if (!isPlainObject(s)) return add(`howto.steps[${i}]`, `따라 하기 ${i + 1}단계: 모양이 올바르지 않습니다.`);
            onlyKeys(`howto.steps[${i}]`, s, STEP_KEYS);
            const text = str(`howto.steps[${i}].text`, s.text ?? '');
            const find = str(`howto.steps[${i}].find`, s.find ?? '');
            const copy = str(`howto.steps[${i}].copy`, s.copy ?? '', copyText);
            if (text === null || find === null || copy === null) return;
            if (!text && !find && !copy) return; // 세 칸이 다 비면 뺀 것으로 봅니다.
            steps.push({ text, find, copy });
          });
          base.steps = steps;
        }
      }
      for (const k of ['done', 'remove']) {
        if (k in h) {
          const v = str(`howto.${k}`, h[k]);
          if (v !== null) base[k] = v;
        }
      }
      if ('troubles' in h) {
        if (!Array.isArray(h.troubles)) add('howto.troubles', '"안 될 때"의 모양이 올바르지 않습니다.');
        else {
          const list = [];
          h.troubles.forEach((t, i) => {
            const v = str(`howto.troubles[${i}]`, t);
            if (v) list.push(v);
          });
          if (list.length > LIMITS.troubles) add('howto.troubles', `"안 될 때"는 ${LIMITS.troubles}개 안으로 줄여 주세요.`);
          base.troubles = list;
        }
      }
      next.howto = base;
    }
  }

  if ('review' in changes) {
    if (!isPlainObject(changes.review)) add('review', '모양이 올바르지 않습니다.');
    else {
      onlyKeys('review', changes.review, ['videoUrl']);
      if ('videoUrl' in changes.review) {
        const v = str('review.videoUrl', changes.review.videoUrl);
        if (v !== null) next.review = { ...(isPlainObject(next.review) ? next.review : {}), videoUrl: v };
      }
    }
  }

  return { next, problems };
}

// ───────────────────────── 초안 검사 프로그램(pipeline/draft/validate.mjs) 잇기 ─────────────────────────

// 검수실에서 고칠 수 없는 칸. 여기서 문제가 나오면 버리고 다시 초안을 만들어야 합니다.
const UNFIXABLE_RE = /^(tasks|translation|slug|fullName|ai|review\.status)(\b|\[|\.|$)/;
const UNFIXABLE_HINT = '검수실에서 고칠 수 없는 칸입니다. 이 초안을 버리고 초안 프로그램을 다시 돌려 주세요.';

/** 칸 이름(예: howto.steps[1].copy)을 화면에서 쓰는 이름으로 바꿉니다. 모르는 칸이면 ''. */
function fieldLabel(draft, field) {
  const hit = isPlainObject(draft) ? textFields(draft).find((f) => f.path === field) : null;
  if (hit) return hit.label;
  let m;
  if ((m = /^howto\.steps\[(\d+)\]\.copy$/.exec(field))) return `따라 하기 ${Number(m[1]) + 1}단계의 "붙여 넣을 글"`;
  if ((m = /^howto\.steps\[(\d+)\]/.exec(field))) return `따라 하기 ${Number(m[1]) + 1}단계`;
  if ((m = /^tasks\[(\d+)\]/.exec(field))) return `일감 ${Number(m[1]) + 1}`;
  if ((m = /^useCases\[(\d+)\]/.exec(field))) return `직무 예시 ${Number(m[1]) + 1}`;
  const fixed = {
    tasks: '일감',
    translation: '번역문',
    howto: '따라 하기',
    'howto.steps': '따라 하기 단계',
    'howto.minutes': '걸리는 시간(분)',
    'howto.device': '따라 하기의 기기',
    'howto.troubles': '안 될 때',
    example: '직무 예시',
    'example.taskId': '직무 예시의 일감',
    overview: '한눈에 보기',
    useCases: '직무 예시',
    cautions: '주의할 점',
    slug: '저장소 이름',
    review: '검수 칸',
    'review.status': '검수 상태',
    ai: 'AI 정보',
  };
  return fixed[field] || '';
}

/**
 * 검사 함수가 돌려준 것을 { problems: [{ field, message }], notes: [글] } 로 맞춥니다. 알 수 없는 모양이면 null.
 * 받아들이는 모양: 문제 배열, 또는 { problems, notes }.
 */
function readValidatorResult(r) {
  const toProblem = (p) => {
    if (typeof p === 'string' && p) return { field: '', message: p };
    if (isPlainObject(p) && typeof p.message === 'string' && p.message) return { field: typeof p.field === 'string' ? p.field : '', message: p.message };
    return null;
  };
  if (Array.isArray(r)) return { problems: r.map(toProblem).filter(Boolean), notes: [] };
  if (isPlainObject(r) && Array.isArray(r.problems)) {
    return { problems: r.problems.map(toProblem).filter(Boolean), notes: Array.isArray(r.notes) ? r.notes.filter((n) => typeof n === 'string' && n) : [] };
  }
  return null;
}

/**
 * pipeline/draft/validate.mjs 가 있으면 그 검사(validateDraft)를 부르는 함수를 만듭니다. 없으면 null.
 *   validateDraft(draft, { readme, config, repo, mode }) -> { ok, draft, problems: [{ field, rule, message, action }] }
 * 검수실은 이미 저장된 초안을 다루므로 mode 는 'draft' 입니다(운영자 한마디가 차 있어도 됩니다).
 * 초안 프로그램은 어긴 칸을 비우고 넘어가지만, 검수실은 운영자가 쓴 글을 몰래 비우지 않습니다.
 * 그래서 "비웠습니다/뺐습니다/버렸습니다"로 끝난 것을 모두 "고쳐야 할 점"으로 보여 주고 저장을 멈춥니다.
 * action 이 'skipped'(확인하지 못하고 넘어감)인 것은 알림으로만 보여 줍니다.
 */
async function loadPipelineValidator(root) {
  const p = path.join(root, 'pipeline', 'draft', 'validate.mjs');
  if (!fs.existsSync(p)) return null;
  let validateDraft;
  try {
    ({ validateDraft } = await import(pathToFileURL(p).href));
  } catch {
    return null;
  }
  if (typeof validateDraft !== 'function') return null;
  return async ({ draft, readme, repo, config }) => {
    const r = await validateDraft(draft, { readme, config, repo, mode: 'draft' });
    if (!isPlainObject(r) || !Array.isArray(r.problems)) return null;
    const problems = [];
    const notes = [];
    for (const item of r.problems) {
      if (!isPlainObject(item) || typeof item.message !== 'string' || !item.message) continue;
      if (item.action === 'skipped') {
        notes.push(item.message);
        continue;
      }
      // 초안 프로그램 쪽 말투("…비웠습니다")는 검수실에서는 맞지 않아 뗍니다. 검수실은 비우지 않고 멈춥니다.
      const message = item.message.replace(/\s*(따라 하기 전체를 비웠습니다|번역을 버렸습니다)\.\s*$/, '');
      problems.push({ field: typeof item.field === 'string' ? item.field : '', message });
    }
    if (r.ok === false && !problems.length) problems.push({ field: '', message: '초안 검사를 통과하지 못했습니다.' });
    return { problems, notes };
  };
}

// ───────────────────────── 본체 ─────────────────────────

/**
 * 검수실 작업 함수를 만듭니다.
 *   dirs: { drafts, tools, rejected, repos, snapshots, readmeCache } — 안 넣은 것은 실제 폴더를 씁니다.
 *   config: loadConfig() 결과와 같은 모양. 안 넣으면 config/ 를 읽습니다.
 *   now: 지금 시각을 돌려주는 함수(시험용).
 *   validator: 초안 검사 함수. undefined 면 pipeline/draft/validate.mjs 를 찾아 쓰고, null 이면 자체 검사만 합니다.
 *              직접 넣을 때의 모양: async ({ draft, readme, repo, config }) -> 문제 배열 또는 { problems: [{ field, message }], notes: [글] }
 *   forbidden: 금지어 목록이나 찾는 함수. undefined 면 pipeline/draft/forbidden.mjs 를 찾아 쓰고, 없으면 기본 목록을 씁니다.
 */
export function createActions({ dirs = {}, config = null, now = () => new Date(), validator = undefined, forbidden = undefined, root = ROOT } = {}) {
  const D = {
    drafts: dirs.drafts || DIR.drafts,
    tools: dirs.tools || DIR.tools,
    rejected: dirs.rejected || DIR.rejected,
    repos: dirs.repos || DIR.repos,
    snapshots: dirs.snapshots || DIR.snapshots,
    readmeCache: dirs.readmeCache || DIR.readmeCache,
  };
  const cfg = () => (config ||= loadConfig());

  let validatorPromise = null;
  const getValidator = () => (validatorPromise ||= validator === undefined ? loadPipelineValidator(root) : Promise.resolve(validator));
  let forbiddenPromise = null;
  const getForbiddenFinder = () =>
    (forbiddenPromise ||= (forbidden === undefined ? loadForbiddenModule(root) : Promise.resolve(forbidden)).then((src) => makeForbiddenFinder(src)));

  const draftPath = (slug) => path.join(D.drafts, `${slug}.json`);
  const toolFile = (slug) => path.join(D.tools, `${slug}.json`);
  const rejectedPath = (slug) => path.join(D.rejected, `${slug}.json`);

  function latestSnapshot() {
    const dates = listJsonNames(D.snapshots).filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n));
    if (!dates.length) return null;
    const r = readJsonSafe(path.join(D.snapshots, `${dates[dates.length - 1]}.json`));
    return r.value && Array.isArray(r.value.items) ? r.value : null;
  }

  function todayMap(snapshot) {
    const map = new Map();
    for (const it of snapshot?.items || []) {
      if (isPlainObject(it) && isValidSlug(it.slug)) map.set(it.slug, { rank: it.rank ?? null, starsToday: it.starsToday ?? null, starsTotal: it.starsTotal ?? null });
    }
    return map;
  }

  function loadRepo(slug) {
    return readJsonSafe(path.join(D.repos, `${slug}.json`)).value || null;
  }

  function loadReadme(slug) {
    return readText(path.join(D.readmeCache, `${slug}.md`), null);
  }

  function taskLabels(content) {
    const { taskById } = cfg();
    return (Array.isArray(content?.tasks) ? content.tasks : [])
      .filter((t) => isPlainObject(t) && typeof t.id === 'string')
      .map((t) => ({ id: t.id, label: taskById[t.id]?.label || t.id, quote: typeof t.quote === 'string' ? t.quote : '' }));
  }

  function jobLabels(taskIds) {
    const { taskById, jobs } = cfg();
    const set = new Set();
    for (const id of taskIds) for (const j of taskById[id]?.jobs || []) set.add(j);
    return jobs.filter((j) => set.has(j.id)).map((j) => j.label);
  }

  function easeInfo(repo) {
    const { easeById } = cfg();
    const id = typeof repo?.ease?.level === 'string' && easeById[repo.ease.level] ? repo.ease.level : 'unknown';
    const level = easeById[id] || { id, label: '확인 중', meaning: '', tone: 0, shape: 'dashed' };
    return {
      id,
      label: level.label,
      meaning: level.meaning || '',
      tone: level.tone ?? 0,
      shape: level.shape || 'dashed',
      ruleIds: Array.isArray(repo?.ease?.ruleIds) ? repo.ease.ruleIds.filter((r) => typeof r === 'string') : [],
      candidateReady: repo?.ease?.candidateReady === true,
    };
  }

  function prerequisiteLabels(repo) {
    const { prereqById } = cfg();
    return (Array.isArray(repo?.prerequisites) ? repo.prerequisites : [])
      .filter((id) => typeof id === 'string')
      .map((id) => ({ id, label: prereqById[id]?.label || id }));
  }

  function checkList(repo) {
    return (Array.isArray(repo?.checks) ? repo.checks : [])
      .filter((c) => isPlainObject(c) && typeof c.text === 'string')
      .map((c) => ({ id: String(c.id ?? ''), text: c.text }));
  }

  /**
   * 복사 단추를 둘 수 없는 사정(복사본, 30일 미만, 받은 것을 바로 실행하는 명령)이 있으면 그 글을 돌려줍니다.
   * 붙여 넣을 글에 받아 오는 명령(curl 등)이 있으면 모양과 관계없이 두지 않습니다. 휴대폰 승인(pipeline/ops/pr-body.mjs)과 같은 규칙입니다.
   */
  function copyButtonBlockers(repo, content) {
    const out = checkList(repo).filter((c) => BLOCKING_CHECK_IDS.includes(c.id));
    if (!out.length && copyNeedsManual(content)) out.push({ id: 'download-command', text: '붙여 넣을 글에 인터넷에서 받아 오는 명령(curl, wget, irm, iwr 등)이 있습니다.' });
    return out;
  }

  function listRow(slug, content, repo, today) {
    const tasks = taskLabels(content);
    return {
      slug,
      broken: false,
      fullName: typeof content.fullName === 'string' ? content.fullName : '',
      koName: typeof content.koName === 'string' ? content.koName : '',
      what: typeof content.what === 'string' ? content.what : '',
      rank: today?.rank ?? null,
      starsToday: today?.starsToday ?? null,
      ease: easeInfo(repo),
      tasks: tasks.map(({ id, label }) => ({ id, label })),
      prerequisites: prerequisiteLabels(repo),
      checks: checkList(repo),
      repoMissing: !repo,
      hasHowto: isPlainObject(content.howto),
      hasTranslation: isPlainObject(content.translation) && typeof content.translation.markdown === 'string' && content.translation.markdown !== '',
      generatedAt: typeof content.ai?.generatedAt === 'string' ? content.ai.generatedAt : null,
      generatedAtHuman: humanTime(content.ai?.generatedAt),
    };
  }

  function byRankThen(key) {
    return (a, b) => {
      const ra = a.rank ?? Infinity;
      const rb = b.rank ?? Infinity;
      if (ra !== rb) return ra - rb;
      return String(b[key] || '').localeCompare(String(a[key] || '')) || a.slug.localeCompare(b.slug);
    };
  }

  /** 초안 목록. 오늘 순위순(오늘 목록에 없는 것은 뒤로). */
  async function listDrafts() {
    const today = todayMap(latestSnapshot());
    const rows = [];
    for (const name of listJsonNames(D.drafts)) {
      if (!isValidSlug(name)) continue; // 이름이 이상한 파일은 건드리지 않습니다.
      const r = readJsonSafe(draftPath(name));
      if (r.missing) continue;
      if (r.broken) {
        rows.push({ slug: name, broken: true, problem: r.reason, fullName: '', koName: '', what: '', rank: today.get(name)?.rank ?? null, starsToday: null, ease: easeInfo(null), tasks: [], prerequisites: [], checks: [], repoMissing: true, hasHowto: false, hasTranslation: false, generatedAt: null, generatedAtHuman: '' });
        continue;
      }
      rows.push(listRow(name, r.value, loadRepo(name), today.get(name)));
    }
    return rows.sort(byRankThen('generatedAt'));
  }

  /** 승인된 글 목록. 최근에 승인한 것부터. */
  async function listApproved() {
    const today = todayMap(latestSnapshot());
    const rows = [];
    for (const name of listJsonNames(D.tools)) {
      if (!isValidSlug(name)) continue;
      const r = readJsonSafe(toolFile(name));
      if (!r.value) continue;
      const c = r.value;
      rows.push({
        ...listRow(name, c, loadRepo(name), today.get(name)),
        approvedAt: typeof c.review?.approvedAt === 'string' ? c.review.approvedAt : null,
        approvedAtHuman: humanTime(c.review?.approvedAt),
        easeConfirmed: c.review?.easeConfirmed === true,
        copyButtonAllowed: c.review?.copyButtonAllowed === true,
        operatorNote: typeof c.operatorNote === 'string' ? c.operatorNote : '',
        repoUrl: isValidFullName(c.fullName) ? repoUrl(c.fullName) : '',
        path: toolPath(name),
        hasDraftToo: fs.existsSync(draftPath(name)),
      });
    }
    return rows.sort((a, b) => String(b.approvedAt || '').localeCompare(String(a.approvedAt || '')) || a.slug.localeCompare(b.slug));
  }

  /** 화면 위쪽에 보여 줄 숫자: 오늘 볼 초안 N건 · 승인됨 M건. */
  async function summary() {
    const snapshot = latestSnapshot();
    const todayDate = kstDate(now());
    const drafts = listJsonNames(D.drafts).filter(isValidSlug).length;
    let approved = 0;
    let approvedToday = 0;
    for (const name of listJsonNames(D.tools)) {
      if (!isValidSlug(name)) continue;
      approved += 1;
      const at = readJsonSafe(toolFile(name)).value?.review?.approvedAt;
      if (typeof at === 'string' && at.slice(0, 10) === todayDate) approvedToday += 1;
    }
    return {
      drafts,
      approved,
      approvedToday,
      today: todayDate,
      snapshotDate: snapshot?.date || null,
      snapshotDateHuman: /^\d{4}-\d{2}-\d{2}$/.test(snapshot?.date || '') ? kstHumanDate(snapshot.date) : '',
      snapshotCount: snapshot?.items?.length || 0,
    };
  }

  /**
   * 초안 한 건을 검사합니다.
   *   - 초안 검사 프로그램(pipeline/draft/validate.mjs)이 있으면 그 검사를 앞세웁니다.
   *   - 검수실 자체 검사는 언제나 돌리고, 초안 검사 프로그램이 짚지 않은 칸의 문제만 보탭니다
   *     (운영자 한마디·영상 주소처럼 운영자만 쓰는 칸은 자체 검사가 봅니다).
   * 돌려주는 값: { problems: [{ field, message }], notes: [알림 글], checkedBy }
   */
  async function runChecks(slug, draft, { original = null } = {}) {
    const readme = loadReadme(slug);
    const repo = loadRepo(slug);
    const findForbidden = await getForbiddenFinder();
    const own = checkDraft(draft, { slug, original, readme, config: cfg(), findForbidden });
    const notes = [];
    const external = await getValidator();
    if (typeof external !== 'function') return { problems: own, notes, checkedBy: '검수실 자체 검사', readmeFound: readme !== null };

    let result = null;
    try {
      result = readValidatorResult(await external({ draft: clone(draft), readme, repo, config: cfg() }));
    } catch {
      result = null;
    }
    if (result === null) {
      notes.push('초안 검사 프로그램을 돌리지 못해 검수실 자체 검사만 했습니다.');
      return { problems: own, notes, checkedBy: '검수실 자체 검사', readmeFound: readme !== null };
    }
    const problems = result.problems.map((p) => {
      const label = fieldLabel(draft, p.field);
      const hint = UNFIXABLE_RE.test(p.field) ? ` (${UNFIXABLE_HINT})` : '';
      return { field: p.field, message: `${label ? `${label}: ` : ''}${p.message}${hint}` };
    });
    const flagged = new Set(result.problems.map((p) => p.field));
    for (const p of own) if (!flagged.has(p.field)) problems.push(p);
    notes.push(...result.notes);
    return { problems, notes, checkedBy: '초안 검사 프로그램 + 검수실 자체 검사', readmeFound: readme !== null };
  }

  /** 초안(또는 승인된 글) 한 건의 자세한 내용. kind: 'draft' | 'approved' */
  async function getDetail(slug, { kind = 'draft' } = {}) {
    if (!isValidSlug(slug)) return badSlug();
    const file = kind === 'approved' ? toolFile(slug) : draftPath(slug);
    const r = readJsonSafe(file);
    if (r.missing) return refuse('not-found', kind === 'approved' ? '승인된 글을 찾지 못했습니다.' : '초안을 찾지 못했습니다. 이미 승인했거나 버린 것일 수 있습니다.');
    if (r.broken) return refuse('invalid', `이 파일은 열 수 없습니다. ${r.reason} 버리기만 할 수 있습니다.`, { broken: true });
    const content = r.value;
    const repo = loadRepo(slug);
    const snapshot = latestSnapshot();
    const today = todayMap(snapshot).get(slug) || null;
    const readme = loadReadme(slug);
    const tasks = taskLabels(content);
    const { ease, licenses, easeById } = cfg();
    const spdx = typeof repo?.license?.spdx === 'string' ? repo.license.spdx : null;
    const checked = kind === 'draft' ? await runChecks(slug, content) : { problems: [], notes: [], checkedBy: '', readmeFound: readme !== null };
    return {
      ok: true,
      kind,
      slug,
      content,
      repo,
      repoUrl: isValidFullName(content.fullName) ? repoUrl(content.fullName) : '',
      toolPath: toolPath(slug),
      today,
      snapshotDate: snapshot?.date || null,
      labels: {
        ease: easeInfo(repo),
        ready: easeById?.ready ? { id: 'ready', label: easeById.ready.label, tone: easeById.ready.tone ?? 4, shape: easeById.ready.shape || 'circle-filled' } : { id: 'ready', label: '바로 쓸 수 있어요', tone: 4, shape: 'circle-filled' },
        disclaimer: ease?.disclaimer || '쉬운 정도일 뿐, 안전 표시가 아닙니다.',
        tasks,
        jobs: jobLabels(tasks.map((t) => t.id)),
        prerequisites: prerequisiteLabels(repo),
        checks: checkList(repo),
        licensePlain: repo ? (typeof repo.license?.plain === 'string' && repo.license.plain) || licenses?.plain?.[spdx ?? 'none'] || licenses?.fallbackPlain || '' : '',
        copyButtonBlockers: copyButtonBlockers(repo, content),
      },
      readme: readme === null ? { found: false, text: '', truncated: false, chars: 0 } : { found: true, text: readme.slice(0, LIMITS.readmeChars), truncated: readme.length > LIMITS.readmeChars, chars: readme.length },
      problems: checked.problems,
      notes: checked.notes,
      checkedBy: checked.checkedBy,
      generatedAtHuman: humanTime(content.ai?.generatedAt),
      approvedAtHuman: humanTime(content.review?.approvedAt),
      limits: LIMITS,
    };
  }

  /** 운영자가 고친 글을 초안에 저장합니다. 검사에서 문제가 나오면 저장하지 않고 문제 목록을 돌려줍니다. */
  async function saveDraft(slug, changes) {
    if (!isValidSlug(slug)) return badSlug();
    const r = readJsonSafe(draftPath(slug));
    if (r.missing) return refuse('not-found', '초안을 찾지 못했습니다. 이미 승인했거나 버린 것일 수 있습니다.');
    if (r.broken) return refuse('invalid', `이 초안은 고칠 수 없습니다. ${r.reason}`);
    const original = r.value;
    const { next, problems: shapeProblems } = applyChanges(original, changes, cfg());
    if (shapeProblems.length) return refuse('invalid', '저장하지 않았습니다. 아래 문제를 먼저 고쳐 주세요.', { problems: shapeProblems });
    // 초안은 계속 초안입니다. 승인 표시는 approve() 만 바꿉니다.
    next.review = { ...(isPlainObject(next.review) ? next.review : {}), status: 'draft', approvedAt: null };
    const { problems, notes, checkedBy } = await runChecks(slug, next, { original });
    if (problems.length) return refuse('invalid', '저장하지 않았습니다. 아래 문제를 먼저 고쳐 주세요.', { problems, notes, checkedBy });
    writeJsonAtomic(draftPath(slug), next);
    return { ok: true, slug, content: next, notes, checkedBy, savedAt: kstIso(now()) };
  }

  /**
   * 승인합니다. 세 가지 확인(무엇인지 / 누구에게 맞는지 / 주의할 점)이 모두 true 일 때만 됩니다.
   * 승인된 글은 content/tools/<slug>.json 으로 옮기고 초안은 지웁니다.
   */
  async function approve(slug, options) {
    const { checked = {}, easeConfirmed = false, copyButtonAllowed = false } = isPlainObject(options) ? options : {};
    if (!isValidSlug(slug)) return badSlug();
    const r = readJsonSafe(draftPath(slug));
    if (r.missing) return refuse('not-found', '초안을 찾지 못했습니다. 이미 승인했거나 버린 것일 수 있습니다.');
    if (r.broken) return refuse('invalid', `이 초안은 승인할 수 없습니다. ${r.reason}`);
    const c = isPlainObject(checked) ? checked : {};
    const missing = [];
    if (c.what !== true) missing.push('무엇인지');
    if (c.who !== true) missing.push('누구에게 맞는지');
    if (c.caution !== true) missing.push('주의할 점');
    if (missing.length) return refuse('not-checked', `세 가지 확인에 모두 표시해야 승인됩니다. 빠진 것: ${missing.join(', ')}`, { missing });

    const draft = r.value;
    const { problems, checkedBy } = await runChecks(slug, draft);
    if (problems.length) return refuse('invalid', '승인하지 않았습니다. 아래 문제를 먼저 고쳐 주세요.', { problems, checkedBy });

    const repo = loadRepo(slug);
    const notes = [];
    // "바로 쓸 수 있어요"는 프로그램이 후보로 고른 것을 운영자가 직접 써 봤을 때만 붙습니다.
    const ease = easeConfirmed === true && repo?.ease?.candidateReady === true;
    if (easeConfirmed === true && !ease) notes.push('이 저장소는 "바로 쓸 수 있어요" 후보가 아니어서 그 표시는 붙이지 않았습니다.');
    const blockers = copyButtonBlockers(repo, draft);
    const copyOk = copyButtonAllowed === true && blockers.length === 0;
    if (copyButtonAllowed === true && !copyOk) notes.push(`${blockers.map((b) => b.text).join(' ')} 그래서 명령 복사 단추는 켜지 않았습니다.`);

    const approved = clone(draft);
    approved.review = {
      ...(isPlainObject(draft.review) ? draft.review : {}),
      status: 'approved',
      approvedAt: kstIso(now()),
      checked: { what: true, who: true, caution: true },
      easeConfirmed: ease,
      copyButtonAllowed: copyOk,
      videoUrl: typeof draft.review?.videoUrl === 'string' ? draft.review.videoUrl : '',
    };

    const target = toolFile(slug);
    const previous = readText(target, null);
    writeJsonAtomic(target, approved);
    try {
      removeFile(draftPath(slug));
    } catch (e) {
      // 초안을 못 지우면 승인도 없던 일로 돌립니다(반쯤 된 상태를 남기지 않음).
      if (previous === null) removeFile(target);
      else fs.writeFileSync(target, previous, 'utf8');
      throw e;
    }
    try {
      removeFile(rejectedPath(slug)); // 예전에 버린 기록이 있으면 지웁니다.
    } catch {
      // 버린 기록을 못 지워도 승인은 끝난 것입니다.
    }
    return { ok: true, slug, content: approved, notes };
  }

  /** 초안을 버립니다. content/rejected/<slug>.json 에 사유를 남기고 초안은 지웁니다. */
  async function reject(slug, reason) {
    if (!isValidSlug(slug)) return badSlug();
    if (!fs.existsSync(draftPath(slug))) return refuse('not-found', '초안을 찾지 못했습니다. 이미 승인했거나 버린 것일 수 있습니다.');
    const text = typeof reason === 'string' ? oneLine(reason) : '';
    if (!text) return refuse('bad-input', '버리는 사유를 한 줄 적어 주세요.');
    if (charCount(text) > LIMITS.reason) return refuse('bad-input', `사유는 ${LIMITS.reason}자 안으로 적어 주세요.`);
    const record = { slug, reason: text, rejectedAt: kstIso(now()) };
    const target = rejectedPath(slug);
    const previous = readText(target, null);
    writeJsonAtomic(target, record);
    try {
      removeFile(draftPath(slug));
    } catch (e) {
      if (previous === null) removeFile(target);
      else fs.writeFileSync(target, previous, 'utf8');
      throw e;
    }
    return { ok: true, ...record };
  }

  /** 승인된 글을 다시 초안으로 되돌립니다. 확인 표시는 모두 지워지고, 다시 승인해야 공개됩니다. */
  async function unapprove(slug) {
    if (!isValidSlug(slug)) return badSlug();
    const r = readJsonSafe(toolFile(slug));
    if (r.missing) return refuse('not-found', '승인된 글을 찾지 못했습니다.');
    if (r.broken) return refuse('invalid', `이 글은 되돌릴 수 없습니다. ${r.reason}`);
    if (fs.existsSync(draftPath(slug))) return refuse('conflict', '같은 저장소의 새 초안이 이미 있습니다. 그 초안을 먼저 승인하거나 버려 주세요.');
    const draft = clone(r.value);
    draft.review = {
      ...(isPlainObject(draft.review) ? draft.review : {}),
      status: 'draft',
      approvedAt: null,
      checked: { what: false, who: false, caution: false },
      easeConfirmed: false,
      copyButtonAllowed: false,
      videoUrl: typeof draft.review?.videoUrl === 'string' ? draft.review.videoUrl : '',
    };
    writeJsonAtomic(draftPath(slug), draft);
    try {
      removeFile(toolFile(slug));
    } catch (e) {
      removeFile(draftPath(slug));
      throw e;
    }
    return { ok: true, slug, content: draft };
  }

  /**
   * 오늘 목록을 커뮤니티에 붙여 넣을 글로 만듭니다. 승인된 글만 들어갑니다(한국어 이름, 한 문장, 주소).
   * disclose 가 참이면 첫 줄에 고지 문장을 넣습니다. 게시는 하지 않습니다. 운영자가 복사해 직접 붙입니다.
   */
  async function shareBundle(options) {
    const disclose = isPlainObject(options) && options.disclose === true;
    const { site } = cfg();
    const snapshot = latestSnapshot();
    const warnings = [];
    const base = typeof site?.url === 'string' ? site.url.trim().replace(/\/+$/, '') : '';
    if (!/^https?:\/\//i.test(base)) warnings.push('사이트 주소가 정해지지 않았습니다. config/site.json 의 url 을 채워 주세요.');
    else if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(base)) warnings.push('사이트 주소가 아직 이 PC 주소(localhost)입니다. 다른 사람은 이 주소를 열 수 없습니다. 공개 주소가 정해지면 config/site.json 의 url 을 바꿔 주세요.');
    if (site?.launched !== true) warnings.push('아직 출시 전으로 설정되어 있습니다(config/site.json 의 launched 가 false).');
    if (disclose && site?.ads?.enabled !== true) warnings.push('지금은 광고가 꺼져 있습니다. 고지 문장은 그대로 넣었으니, 올리기 전에 맞는 말인지 확인해 주세요.');
    if (!snapshot) return { ok: true, text: '', count: 0, total: 0, date: null, disclose: !!disclose, items: [], warnings, message: '오늘 목록(스냅샷)이 아직 없습니다.' };

    const items = [];
    for (const it of snapshot.items) {
      if (!isPlainObject(it) || !isValidSlug(it.slug)) continue;
      const c = readJsonSafe(toolFile(it.slug)).value;
      if (!c || c.review?.status !== 'approved') continue;
      const koName = typeof c.koName === 'string' ? oneLine(c.koName) : '';
      const what = typeof c.what === 'string' ? oneLine(c.what) : '';
      if (!koName || !what) continue;
      items.push({ slug: it.slug, rank: it.rank ?? null, koName, what, url: `${base}${toolPath(it.slug)}` });
    }

    const dateHuman = /^\d{4}-\d{2}-\d{2}$/.test(snapshot.date || '') ? kstHumanDate(snapshot.date) : '';
    if (!items.length) {
      return { ok: true, text: '', count: 0, total: snapshot.items.length, date: snapshot.date || null, disclose: !!disclose, items, warnings, message: '오늘 목록에 승인된 글이 아직 없습니다. 초안을 승인하면 여기에 글이 만들어집니다.' };
    }

    const lines = [];
    if (disclose) lines.push(DISCLOSE_LINE, '');
    const siteName = typeof site?.name === 'string' && site.name ? site.name : '';
    lines.push(`${dateHuman ? `${dateHuman} ` : ''}전 세계 개발자가 오늘 주목한 공개 도구 가운데, 쉬운 말로 풀어 둔 ${items.length}가지입니다.`, '');
    items.forEach((it, i) => {
      lines.push(`${i + 1}. ${it.koName}`, it.what, it.url, '');
    });
    lines.push(`오늘 목록 전체${siteName ? ` (${siteName})` : ''}: ${base}/`);
    return { ok: true, text: lines.join('\n'), count: items.length, total: snapshot.items.length, date: snapshot.date || null, disclose: !!disclose, items, warnings, message: '' };
  }

  /** 화면에 보여 줄 사이트 정보(이름, 주소, 출시 여부, 광고 여부). */
  function siteInfo() {
    const { site } = cfg();
    return {
      name: typeof site?.name === 'string' ? site.name : '',
      url: typeof site?.url === 'string' ? site.url : '',
      launched: site?.launched === true,
      adsEnabled: site?.ads?.enabled === true,
    };
  }

  return { listDrafts, listApproved, summary, getDetail, saveDraft, approve, reject, unapprove, shareBundle, siteInfo, dirs: D };
}

// 실제 폴더를 쓰는 기본 함수들입니다. (시험에서는 createActions 에 임시 폴더를 넣어 씁니다.)
let _default = null;
const real = () => (_default ||= createActions());
export const listDrafts = () => real().listDrafts();
export const listApproved = () => real().listApproved();
export const summary = () => real().summary();
export const getDetail = (slug, opts) => real().getDetail(slug, opts);
export const saveDraft = (slug, changes) => real().saveDraft(slug, changes);
export const approve = (slug, opts) => real().approve(slug, opts);
export const reject = (slug, reason) => real().reject(slug, reason);
export const unapprove = (slug) => real().unapprove(slug);
export const shareBundle = (opts) => real().shareBundle(opts);
