// AI 초안 검사(계약 6절). 초안은 아래 일곱 가지를 모두 통과해야 content/drafts/ 에 쓰입니다.
//   1. 모양과 글자 수      2. 일감(사전에 있는 id, 근거 인용이 설명서에 실제로 있음)
//   3. 새 주소 없음        4. 새 명령 없음(copy 칸·번역문의 코드는 설명서에 그대로 있음. 문장 속 명령도 잡습니다)
//   5. 금지어 없음         6. 번역(허용 라이선스만, 자리표시자로 가렸다가 되돌린 것만, 후원·홍보와 링크의 추적 꼬리표를 뺀 것만)
//   7. operatorNote 는 빈 글자, review.status 는 draft
// 어긴 칸을 비울 수 있으면 비우고(예: 근거 없는 일감은 뺌), 꼭 있어야 하는 칸(koName, what, overview.what)이면 초안 전체를 버립니다.
// "설명서 원문"은 사람 눈에 보이는 글만 뜻합니다(HTML 주석·숨김 요소·보이지 않는 글자는 뺌). 숨은 글에만 있는 주소·명령은 원문에 없는 것으로 봅니다.
import { marked } from 'marked';
import { isValidSlug, isValidFullName, toSlug } from '../lib/slug.mjs';
import { visibleReadme, squash, squashWs, charLen, sha256, clipMarkdown } from './text.mjs';
import { MAX_OMITTED, MAX_TITLE, clipSections } from './sections.mjs';
import { translationSource, removeSponsors, cleanLinks, hasTracking, suspectReferrals } from './clean-source.mjs';
import { indexAddresses, badAddresses, findAddresses, isFixedAllowed, isFileLike } from './addresses.mjs';
import { newCommands } from './commands.mjs';
import { findForbidden } from './forbidden.mjs';
import { maskedValueCounts, compareValueCounts } from './placeholders.mjs';
import { LIMITS, hasLicense } from './prompts.mjs';

export const MAX = { koName: 30, headline: 36, what: 90, sentence: 160, find: 60, copy: 400, quote: 300, quoteMin: 8, markdown: 200000, steps: 12, troubles: 3, cautions: 5, useCases: 8, tasks: 6 };

const EMPTY_EXAMPLE = () => ({ taskId: '', before: '', after: '', hurdle: '' });
export const INITIAL_REVIEW = () => ({ status: 'draft', approvedAt: null, checked: { what: false, who: false, caution: false }, easeConfirmed: false, copyButtonAllowed: false, videoUrl: '' });
const TOP_KEYS = ['slug', 'fullName', 'koName', 'headline', 'what', 'example', 'tasks', 'overview', 'useCases', 'cautions', 'howto', 'translation', 'operatorNote', 'ai', 'review'];

/** 2026-12-27T05:42:10+09:00 모양의 진짜 시각인지 */
function isTime(v) {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(Date.parse(v));
}

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** 설명서 원문을 대조하기 좋게 준비합니다. */
export function makeSource(readmeRaw) {
  const visible = visibleReadme(readmeRaw);
  return { raw: String(readmeRaw), sha256: sha256(String(readmeRaw)), visible, squashed: squash(visible), squashedWs: squashWs(visible), index: indexAddresses(visible) };
}

/**
 * 일감 목록 검사(2번). 사전에 없는 id, 설명서에 없는 인용은 뺍니다.
 * 돌려주는 값: { tasks, problems }
 */
export function checkTasks(list, source, config, field = 'tasks') {
  const problems = [];
  const tasks = [];
  const seen = new Set();
  if (!Array.isArray(list)) {
    problems.push({ field, rule: 'shape', message: '일감 목록이 배열이 아닙니다.', action: 'emptied' });
    return { tasks, problems };
  }
  const canon = new Map(config.tasks.map((t) => [t.id.toLowerCase(), t.id]));
  list.forEach((t, i) => {
    const at = `${field}[${i}]`;
    const drop = (rule, message) => problems.push({ field: at, rule, message, action: 'removed' });
    if (!isObj(t) || typeof t.id !== 'string' || typeof t.quote !== 'string') return drop('shape', '일감 항목의 모양이 맞지 않습니다.');
    const id = canon.get(t.id.trim().toLowerCase());
    if (!id) return drop('task', `일감 사전에 없는 id입니다: ${t.id.slice(0, 40)}`);
    if (seen.has(id)) return drop('task', `같은 일감이 두 번 나왔습니다: ${id}`);
    const quote = t.quote.trim();
    if (charLen(quote) > MAX.quote) return drop('length', `인용이 ${MAX.quote}자를 넘습니다.`);
    const q = squash(quote);
    if (q.length < MAX.quoteMin) return drop('task', '인용이 너무 짧아 근거가 되지 않습니다.');
    if (/[⟦⟧]/.test(quote)) return drop('task', '인용에 자리표시자 글자가 들어 있습니다.');
    if (source && !source.squashed.includes(q)) return drop('task', `인용이 설명서 원문에 없습니다: "${quote.slice(0, 60)}"`);
    if (tasks.length >= MAX.tasks) return drop('task', `일감은 ${MAX.tasks}개까지만 둡니다.`);
    seen.add(id);
    tasks.push({ id, quote });
  });
  return { tasks, problems };
}

/** 설명 문장 한 칸의 위반 목록 */
function proseViolations(text, max, source, fullName) {
  if (typeof text !== 'string') return [{ rule: 'shape', message: '글자가 아닙니다.' }];
  const v = [];
  if (charLen(text) > max) v.push({ rule: 'length', message: `${max}자를 넘습니다(${charLen(text)}자).` });
  if (/[⟦⟧]/.test(text)) v.push({ rule: 'translation', message: '자리표시자 글자가 남아 있습니다.' });
  if (/<\/?[a-zA-Z!][^>]*>/.test(text) || /\]\(|!\[/.test(text) || /[\u0000-\u0008\u000b-\u001f]/.test(text)) {
    v.push({ rule: 'shape', message: 'HTML 꼬리표·링크 문법·제어 글자가 들어 있습니다.' });
  }
  const f = findForbidden(text);
  if (f.length) v.push({ rule: 'forbidden', message: `금지어가 있습니다: ${f.map((x) => x.match).join(', ')}` });
  if (source) {
    const bad = badAddresses(text, { index: source.index, fullName, where: 'prose' });
    if (bad.length) v.push({ rule: 'address', message: `문장에 쓸 수 없는 주소가 있습니다: ${bad.slice(0, 3).join(', ').slice(0, 160)}` });
    const cmds = newCommands(text, source.squashed);
    if (cmds.length) v.push({ rule: 'command', message: `설명서에 없는 명령이 문장에 있습니다: ${cmds.slice(0, 2).join(' / ').slice(0, 160)}` });
  } else {
    // 설명서가 없을 때는 파일 이름일 수 있는 것과 내 컴퓨터 주소만 넘어가고, 나머지 주소는 그대로 막습니다.
    const bad = findAddresses(text).filter((a) => !isFileLike(a) && !['localhost', 'ip'].includes(a.kind) && !isFixedAllowed(a, fullName));
    if (bad.length) v.push({ rule: 'address', message: `문장에 쓸 수 없는 주소가 있습니다: ${bad.slice(0, 3).map((a) => a.raw).join(', ').slice(0, 160)}` });
  }
  return v;
}

function codeBlocksOf(markdown) {
  const blocks = [];
  try {
    marked.walkTokens(marked.lexer(markdown), (t) => {
      if (t.type === 'code' && typeof t.text === 'string') blocks.push(t.text);
    });
  } catch {
    return null;
  }
  return blocks;
}

/**
 * 초안 하나를 검사합니다.
 *   draft: 계약 2.5 모양의 글
 *   readme: 설명서 원문 글자(.cache/readme/<slug>.md 내용). 없으면 원문 대조를 건너뛰고 그 사실을 problems에 남깁니다.
 *   config: loadConfig() 결과, repo: data/repos/<slug>.json (없으면 null)
 *   mode: 'new'(지금 만든 초안. 가장 엄격) | 'draft'(저장된 초안) | 'approved'(승인된 글)
 * 돌려주는 값: { ok, draft, problems: [{ field, rule, message, action }] }
 *   ok가 false면 초안 전체를 버립니다(draft는 null). ok가 true면 draft는 어긴 칸을 비운 사본입니다.
 *   action: 'emptied'(칸을 비움) | 'removed'(항목을 뺌) | 'rejected'(전체 버림) | 'skipped'(확인하지 못하고 넘어감)
 */
export function validateDraft(draft, { readme = null, config, repo = null, mode = 'new' } = {}) {
  const problems = [];
  let fatal = false;
  const add = (field, rule, message, action) => problems.push({ field, rule, message, action });
  const reject = (field, rule, message) => {
    add(field, rule, message, 'rejected');
    fatal = true;
  };
  const done = (d) => (fatal ? { ok: false, draft: null, problems } : { ok: true, draft: d, problems });

  if (!isObj(draft)) {
    reject('', 'shape', '초안이 JSON 객체가 아닙니다.');
    return done(null);
  }
  const d = structuredClone(draft);
  const source = typeof readme === 'string' && readme.trim() !== '' ? makeSource(readme) : null;
  if (!source) {
    if (mode === 'new') {
      reject('', 'source', '설명서 원문이 없어 대조할 수 없습니다.');
      return done(null);
    }
    add('', 'source', '설명서 원문이 없어 인용·주소·명령 대조를 건너뛰었습니다.', 'skipped');
  }

  // ── 1. 모양 ──
  if (!isValidSlug(d.slug) || !isValidFullName(d.fullName) || toSlug(d.fullName) !== d.slug) {
    reject('slug', 'shape', 'slug와 fullName이 올바르지 않거나 서로 맞지 않습니다.');
    return done(null);
  }
  const fullName = d.fullName;
  if (mode === 'new') {
    for (const k of Object.keys(d)) {
      if (!TOP_KEYS.includes(k)) {
        add(k, 'shape', '약속에 없는 칸이어서 뺐습니다.', 'removed');
        delete d[k];
      }
    }
  }

  // 꼭 있어야 하는 칸
  for (const [key, max] of [['koName', MAX.koName], ['what', MAX.what]]) {
    if (typeof d[key] !== 'string' || d[key].trim() === '') {
      reject(key, 'shape', '비어 있습니다.');
      continue;
    }
    d[key] = d[key].trim();
    for (const v of proseViolations(d[key], max, source, fullName)) reject(key, v.rule, v.message);
  }

  // 목록 제목(선택 칸): 어기면 비웁니다. 비면 화면은 koName 을 씁니다.
  if (d.headline !== undefined) {
    const v = typeof d.headline === 'string' ? d.headline.trim() : null;
    const bad = v === null ? [{ rule: 'shape', message: '글자가 아닙니다.' }] : v ? proseViolations(v, MAX.headline, source, fullName) : [];
    for (const b of bad) add('headline', b.rule, `${b.message} 목록 제목을 비웠습니다.`, 'emptied');
    d.headline = bad.length ? '' : v;
  }

  // ── 2. 일감 ──
  const checked = checkTasks(d.tasks, source, config);
  problems.push(...checked.problems);
  d.tasks = checked.tasks;
  const taskIds = new Set(d.tasks.map((t) => t.id));

  // 직무 예시: 한 칸이라도 어기면 예시 전체를 비웁니다("지금 하는 방식"과 "이 도구를 쓸 때"는 한쪽만 남으면 뜻이 없습니다).
  if (!isObj(d.example)) {
    add('example', 'shape', '직무 예시의 모양이 맞지 않아 비웠습니다.', 'emptied');
    d.example = EMPTY_EXAMPLE();
  } else {
    const ex = d.example;
    const filled = ['before', 'after', 'hurdle'].some((k) => typeof ex[k] === 'string' && ex[k].trim() !== '') || (typeof ex.taskId === 'string' && ex.taskId !== '');
    if (filled) {
      const bad = [];
      for (const k of ['taskId', 'before', 'after', 'hurdle']) if (typeof ex[k] !== 'string') bad.push({ k, rule: 'shape', message: '글자가 아닙니다.' });
      if (!bad.length) {
        if (!taskIds.has(ex.taskId)) bad.push({ k: 'taskId', rule: 'task', message: `근거가 확인된 일감이 아닙니다: ${ex.taskId.slice(0, 40) || '(빈 값)'}` });
        if (ex.before.trim() === '' || ex.after.trim() === '') bad.push({ k: 'before', rule: 'shape', message: 'before와 after가 모두 있어야 합니다.' });
        for (const k of ['before', 'after', 'hurdle']) for (const v of proseViolations(ex[k], MAX.sentence, source, fullName)) bad.push({ k, ...v });
      }
      if (bad.length) {
        for (const b of bad) add(`example.${b.k}`, b.rule, b.message, 'emptied');
        d.example = EMPTY_EXAMPLE();
      } else {
        d.example = { taskId: ex.taskId, before: ex.before.trim(), after: ex.after.trim(), hurdle: ex.hurdle.trim() };
      }
    } else {
      d.example = EMPTY_EXAMPLE();
    }
  }

  // 한눈에 보기
  if (!isObj(d.overview)) {
    reject('overview', 'shape', '한눈에 보기가 없습니다.');
  } else {
    for (const k of ['what', 'who', 'prep']) {
      const vs = proseViolations(d.overview[k], MAX.sentence, source, fullName);
      if (vs.length) {
        for (const v of vs) add(`overview.${k}`, v.rule, v.message, 'emptied');
        d.overview[k] = '';
      } else {
        d.overview[k] = d.overview[k].trim();
      }
    }
    d.overview = { what: d.overview.what, who: d.overview.who, prep: d.overview.prep };
    if (d.overview.what === '') reject('overview.what', 'shape', '"무엇인가요"가 비어 초안을 쓸 수 없습니다.');
  }

  // 직무별 쓰임
  if (!Array.isArray(d.useCases)) {
    add('useCases', 'shape', '배열이 아니어서 비웠습니다.', 'emptied');
    d.useCases = [];
  }
  d.useCases = d.useCases.filter((u, i) => {
    const at = `useCases[${i}]`;
    if (!isObj(u) || typeof u.taskId !== 'string' || typeof u.text !== 'string' || u.text.trim() === '') {
      add(at, 'shape', '항목의 모양이 맞지 않습니다.', 'removed');
      return false;
    }
    if (!taskIds.has(u.taskId)) {
      add(at, 'task', `근거가 확인된 일감이 아닙니다: ${u.taskId.slice(0, 40)}`, 'removed');
      return false;
    }
    const vs = proseViolations(u.text, MAX.sentence, source, fullName);
    for (const v of vs) add(`${at}.text`, v.rule, v.message, 'removed');
    return vs.length === 0;
  }).map((u) => ({ taskId: u.taskId, text: u.text.trim() }));
  if (d.useCases.length > MAX.useCases) {
    add('useCases', 'shape', `${MAX.useCases}개까지만 둡니다.`, 'removed');
    d.useCases = d.useCases.slice(0, MAX.useCases);
  }

  // 주의할 점
  if (!Array.isArray(d.cautions)) {
    add('cautions', 'shape', '배열이 아니어서 비웠습니다.', 'emptied');
    d.cautions = [];
  }
  d.cautions = d.cautions.filter((c, i) => {
    if (typeof c !== 'string' || c.trim() === '') {
      add(`cautions[${i}]`, 'shape', '빈 항목입니다.', 'removed');
      return false;
    }
    const vs = proseViolations(c, MAX.sentence, source, fullName);
    for (const v of vs) add(`cautions[${i}]`, v.rule, v.message, 'removed');
    return vs.length === 0;
  }).map((c) => c.trim());
  if (d.cautions.length > MAX.cautions) {
    add('cautions', 'shape', `${MAX.cautions}개까지만 둡니다.`, 'removed');
    d.cautions = d.cautions.slice(0, MAX.cautions);
  }

  // ── 따라 하기(3·4번이 가장 중요한 곳) ──
  d.howto = checkHowto(d.howto, { source, fullName, add });
  // 이용 조건이 없는 저장소는 써도 된다는 허락이 적혀 있지 않은 것이라, 설치 방법을 안내하지 않습니다.
  if (d.howto !== null && !hasLicense(repo)) {
    if (!repo && mode !== 'new') add('howto', 'license', '저장소 사실(data/repos)이 없어 이용 조건이 있는지 확인하지 못했습니다.', 'skipped');
    else {
      add('howto', 'license', '이용 조건(라이선스)이 없는 저장소라 따라 하기를 두지 않습니다. 따라 하기 전체를 비웠습니다.', 'emptied');
      d.howto = null;
    }
  }

  // ── 6. 번역 ──
  d.translation = checkTranslation(d.translation, { source, fullName, repo, mode, add });

  // ── 7. 운영자 칸 ──
  if (typeof d.operatorNote !== 'string') {
    add('operatorNote', 'operator', '글자가 아니어서 비웠습니다.', 'emptied');
    d.operatorNote = '';
  }
  if (mode === 'new' && d.operatorNote !== '') {
    add('operatorNote', 'operator', '운영자 한마디는 AI가 쓰지 않습니다. 비웠습니다.', 'emptied');
    d.operatorNote = '';
  }
  if (mode === 'new') {
    if (JSON.stringify(d.review) !== JSON.stringify(INITIAL_REVIEW())) {
      add('review', 'operator', '검수 칸은 처음 상태(draft)여야 합니다. 처음 상태로 되돌렸습니다.', 'emptied');
      d.review = INITIAL_REVIEW();
    }
    if (!isObj(d.ai) || typeof d.ai.model !== 'string' || typeof d.ai.generatedAt !== 'string' || !['api', 'file'].includes(d.ai.provider)) {
      reject('ai', 'shape', 'ai 칸(model, generatedAt, provider)이 올바르지 않습니다.');
    }
  } else if (!isObj(d.review)) {
    reject('review', 'operator', '검수 칸이 없습니다.');
  } else if (mode === 'draft' && (d.review.status !== 'draft' || d.review.approvedAt !== null)) {
    reject('review.status', 'operator', '초안 폴더의 글은 review.status가 draft이고 approvedAt이 null이어야 합니다.');
  } else if (mode === 'approved') {
    if (d.review.status !== 'approved' || !isTime(d.review.approvedAt)) reject('review.status', 'operator', '승인된 글은 review.status가 approved이고 approvedAt이 올바른 시각이어야 합니다.');
    const unchecked = Object.entries({ what: '무엇인지', who: '누구에게 맞는지', caution: '주의할 점' }).filter(([k]) => d.review.checked?.[k] !== true).map(([, label]) => label);
    if (unchecked.length) reject('review.checked', 'operator', `승인된 글은 확인 세 칸이 모두 표시되어 있어야 합니다. 빠진 것: ${unchecked.join(', ')}`);
  }

  return done(d);
}

function checkHowto(howto, { source, fullName, add }) {
  if (howto === null || howto === undefined) return null;
  const kill = (field, rule, message) => {
    add(field, rule, `${message} 따라 하기 전체를 비웠습니다.`, 'emptied');
    return null;
  };
  if (!isObj(howto)) return kill('howto', 'shape', '모양이 맞지 않습니다.');
  const h = howto;
  if (!Number.isInteger(h.minutes) || h.minutes < 1 || h.minutes > 240) return kill('howto.minutes', 'shape', '걸리는 시간(분)이 1~240 사이의 정수가 아닙니다.');
  const device = typeof h.device === 'string' ? h.device.toLowerCase() : '';
  if (!['pc', 'mobile', 'any'].includes(device)) return kill('howto.device', 'shape', '기기 값이 pc, mobile, any 중 하나가 아닙니다.');
  if (!Array.isArray(h.steps) || h.steps.length === 0 || h.steps.length > MAX.steps) return kill('howto.steps', 'shape', `단계는 1~${MAX.steps}개여야 합니다.`);
  const steps = [];
  for (let i = 0; i < h.steps.length; i++) {
    const s = h.steps[i];
    const at = `howto.steps[${i}]`;
    if (!isObj(s) || typeof s.text !== 'string' || s.text.trim() === '' || typeof s.find !== 'string' || typeof s.copy !== 'string') return kill(at, 'shape', '단계의 모양이 맞지 않습니다.');
    for (const v of proseViolations(s.text, MAX.sentence, source, fullName)) return kill(`${at}.text`, v.rule, v.message);
    for (const v of proseViolations(s.find, MAX.find, source, fullName)) return kill(`${at}.find`, v.rule, v.message);
    const copy = s.copy.trim();
    if (copy !== '') {
      if (charLen(copy) > MAX.copy) return kill(`${at}.copy`, 'length', `${MAX.copy}자를 넘습니다.`);
      if (/[⟦⟧]/.test(copy) || /[\u0000-\u0008\u000b-\u001f]/.test(copy.replace(/[\n\r\t]/g, ''))) return kill(`${at}.copy`, 'command', '붙여 넣을 글에 쓸 수 없는 글자가 있습니다.');
      // 4번: 붙여 넣을 글은 설명서 원문에 그대로(공백만 무시, 대소문자까지 같게) 있어야 합니다.
      if (source && !source.squashedWs.includes(squashWs(copy))) return kill(`${at}.copy`, 'command', `붙여 넣을 글이 설명서 원문에 없습니다: "${copy.slice(0, 80)}"`);
      if (!source) add(`${at}.copy`, 'source', '설명서가 없어 붙여 넣을 글을 대조하지 못했습니다.', 'skipped');
    }
    steps.push({ text: s.text.trim(), find: s.find.trim(), copy });
  }
  const out = { minutes: h.minutes, device, steps, done: '', troubles: [], remove: '' };
  for (const k of ['done', 'remove']) {
    const vs = proseViolations(h[k], MAX.sentence, source, fullName);
    if (vs.length) for (const v of vs) add(`howto.${k}`, v.rule, v.message, 'emptied');
    else out[k] = h[k].trim();
  }
  if (Array.isArray(h.troubles)) {
    h.troubles.forEach((t, i) => {
      if (typeof t !== 'string' || t.trim() === '') return;
      const vs = proseViolations(t, MAX.sentence, source, fullName);
      if (vs.length) for (const v of vs) add(`howto.troubles[${i}]`, v.rule, v.message, 'removed');
      else if (out.troubles.length < MAX.troubles) out.troubles.push(t.trim());
    });
  } else {
    add('howto.troubles', 'shape', '배열이 아니어서 비웠습니다.', 'emptied');
  }
  return out;
}

/**
 * 번역 칸만 검사합니다(묶음으로 뒤늦게 받은 번역을 초안에 채울 때 씁니다. 다른 칸은 건드리지 않습니다).
 * 돌려주는 값: { translation, problems }  — 통과하지 못하면 translation은 null
 */
export function validateTranslation(translation, { readme, repo, fullName }) {
  const problems = [];
  const add = (field, rule, message, action) => problems.push({ field, rule, message, action });
  if (typeof readme !== 'string' || readme.trim() === '') {
    add('translation', 'source', '설명서 원문이 없어 번역을 대조할 수 없습니다.', 'emptied');
    return { translation: null, problems };
  }
  return { translation: checkTranslation(translation, { source: makeSource(readme), fullName, repo, mode: 'new', add }), problems };
}

/** omittedSections(번역하지 않은 구역의 제목, 선택 칸)의 모양이 맞는지. titles를 주면 모두 그 안에 있어야 합니다. */
function omittedOk(tr, titles = null) {
  const list = tr.omittedSections;
  if (!Array.isArray(list) || list.length > MAX_OMITTED || (list.length > 0 && tr.truncated !== true)) return false;
  return list.every((t) => typeof t === 'string' && t.trim() !== '' && charLen(t) <= MAX_TITLE + 10 && !/[⟦⟧\u0000-\u001f]/.test(t) && (titles === null || titles.includes(t)));
}

function checkTranslation(tr, { source, fullName, repo, mode, add }) {
  if (tr === null || tr === undefined) return null;
  const kill = (rule, message) => {
    add('translation', rule, `${message} 번역을 버렸습니다.`, 'emptied');
    return null;
  };
  // 허용 라이선스가 아니면 번역은 null
  if (repo?.license?.translateAllowed !== true) {
    if (!repo && mode !== 'new') {
      add('translation', 'translation', '저장소 사실(data/repos)이 없어 번역 허용 여부를 확인하지 못했습니다.', 'skipped');
    } else {
      return kill('license', '전문 번역이 허용된 라이선스가 아닙니다.'); // 저장소 쪽이 바뀌어 생길 수 있는 문제라 규칙 이름을 따로 둡니다(validate-run.mjs)
    }
  }
  if (!isObj(tr) || tr.mode !== 'full' || typeof tr.markdown !== 'string' || tr.markdown.trim() === '' || typeof tr.truncated !== 'boolean' || typeof tr.sourceSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(tr.sourceSha256) || typeof tr.translatedAt !== 'string') {
    return kill('shape', '번역 칸의 모양이 맞지 않습니다.');
  }
  if (tr.markdown.length > MAX.markdown) return kill('length', '번역문이 너무 깁니다.');
  if (/[⟦⟧]/.test(tr.markdown)) return kill('translation', '되돌리지 못한 자리표시자가 남아 있습니다.');
  // 번역하지 않은 구역의 제목은 선택 칸입니다. 어긋나면 이 칸만 빼고 번역은 살립니다.
  const dropOmitted = () => {
    add('translation.omittedSections', 'shape', '번역하지 않은 구역의 제목 목록이 원문과 맞지 않아 뺐습니다.', 'removed');
    const { omittedSections, ...rest } = tr;
    tr = rest;
  };
  if ('omittedSections' in tr && !omittedOk(tr)) dropOmitted();
  const markSponsors = (removed) => {
    add('translation.sponsorsRemoved', 'translation', '후원사 구역을 뺐다는 표시가 원문과 맞지 않아 고쳤습니다.', 'emptied');
    const { sponsorsRemoved, ...rest } = tr;
    tr = removed ? { ...rest, sponsorsRemoved: true } : rest;
  };
  if ('sponsorsRemoved' in tr && tr.sponsorsRemoved !== true) markSponsors(false);
  if (hasTracking(tr.markdown)) return kill('translation', '번역문의 링크에 추적·추천인 꼬리표가 남아 있습니다.');
  const suspects = suspectReferrals(tr.markdown);
  if (suspects.length) add('translation', 'referral', `번역문에 추천인 주소일 수 있는 링크가 있어 사람이 봐야 합니다: ${suspects.slice(0, 3).join(', ').slice(0, 200)}`, 'skipped');
  if (!source) return tr;
  if (tr.sourceSha256 !== source.sha256) {
    if (mode === 'new') return kill('translation', '번역의 원문 지문이 지금 설명서와 다릅니다.');
    add('translation', 'source', '번역한 뒤 설명서가 바뀌어 원문 대조를 건너뛰었습니다.', 'skipped');
    return tr;
  }
  // 번역문을 다시 가려서 센 코드·주소·그림이 원문을 가려서 센 것과 똑같아야 합니다(빠짐·늘어남·바뀜 없음).
  // 원문은 번역할 때와 똑같이 후원사 구역, 후원·홍보 문단, 링크의 꼬리표를 뺀 것입니다. 그런 글이 번역문에 남아 있으면 여기서 걸립니다.
  const clip = translationSource(source.visible, LIMITS.translateChars);
  if (clip.truncated !== tr.truncated) return kill('translation', 'truncated 값이 원문 길이와 맞지 않습니다.');
  const got = maskedValueCounts(tr.markdown);
  let cmp = compareValueCounts(maskedValueCounts(clip.text), got);
  if (!cmp.same && clip.truncated && mode !== 'new') {
    // 예전에 만든 글은 자른 자리가 다를 수 있습니다: 글자 수로만 자른 것, 자른 다음에 후원·홍보를 뺀 것. 어느 쪽이든 후원·홍보는 빠져 있어야 합니다.
    const max = LIMITS.translateChars;
    const olds = [
      () => clipMarkdown(removeSponsors(source.visible).text, max).text,
      () => removeSponsors(clipSections(source.visible, max).text).text,
      () => removeSponsors(clipMarkdown(source.visible, max).text).text,
    ];
    const same = olds.some((text) => compareValueCounts(maskedValueCounts(cleanLinks(text())), got).same);
    if (same) cmp = { same: true };
  }
  if (!cmp.same) {
    const kind = { C: '코드 구역', I: '한 줄 코드', G: '그림·배지', H: 'HTML 꼬리표', U: '주소' }[cmp.kind] || '자리표시자';
    return kill('translation', `번역문의 ${kind}가 원문과 다릅니다(원문 ${cmp.source}개, 번역문 ${cmp.translated}개): "${cmp.value.slice(0, 60)}"`);
  }
  if (clip.sponsorsRemoved !== (tr.sponsorsRemoved === true)) markSponsors(clip.sponsorsRemoved);
  if ('omittedSections' in tr && !omittedOk(tr, clip.omittedTitles)) dropOmitted();
  // 4번: 번역문의 코드 구역(들여쓴 코드 포함)은 설명서 원문에 그대로 있어야 합니다.
  const blocks = codeBlocksOf(tr.markdown);
  if (blocks === null) return kill('translation', '번역문을 마크다운으로 읽지 못했습니다.');
  for (const b of blocks) {
    if (!source.squashedWs.includes(squashWs(b))) return kill('command', `번역문에 설명서에 없는 코드가 있습니다: "${b.slice(0, 60)}"`);
  }
  // 3번: 번역문의 주소는 모두 설명서에 있어야 합니다.
  const bad = badAddresses(tr.markdown, { index: indexAddresses(cleanLinks(source.visible)), fullName, where: 'source' });
  if (bad.length) return kill('address', `번역문에 설명서에 없는 주소가 있습니다: ${bad.slice(0, 3).join(', ').slice(0, 160)}`);
  return tr;
}
