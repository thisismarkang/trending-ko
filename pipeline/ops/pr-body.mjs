// 승인 요청(PR)의 제목과 본문을 만들고, 합쳐진 뒤에는 본문의 확인 상자를 읽습니다.
//
// 본문에 들어가는 글의 대부분은 바깥에서 온 것입니다(AI가 설명서를 읽고 쓴 문장, 설명서에서 그대로 옮긴 명령).
// 그래서 그 글이 GitHub 화면에서 "글자"로만 보이게 만듭니다(inertText):
//   - 마크다운·HTML 문법이 되지 않게 모든 문장부호 앞에 역빗금을 붙입니다(가짜 확인 상자·링크·그림을 만들 수 없음).
//   - @이름(다른 사람을 부름), #번호(다른 글에 연결됨), 주소(누르면 열리는 링크)가 되지 않게
//     보이지 않는 틈(U+200B)을 끼워 넣습니다. 바깥 글에 들어 있던 보이지 않는 글자는 먼저 모두 뺍니다.
//   - 줄바꿈을 없애 한 줄로 만듭니다(줄 맨 앞에서만 통하는 문법을 쓸 수 없음).
// 명령처럼 그대로 보여야 하는 글은 코드 표시(백틱) 안에 넣습니다(inertCode). 코드 표시 안에서는 위 문법이 모두 통하지 않습니다.
//
// 사이트에 나오는 글 칸은 모두 이 본문에 나와야 합니다. 주인이 휴대폰에서 읽은 적 없는 글이 승인되지 않게 하려는 것입니다.
// 번역문만 길어서 싣지 못합니다. 대신 싣지 않았다는 사실, 글자 수, 바깥 링크의 도메인을 적습니다(pr-body.test.mjs 가 빠진 칸을 찾습니다).
import { Marked } from 'marked';
import { parse } from 'node-html-parser';
import { isValidSlug, isValidFullName, toSlug, repoUrl } from '../lib/slug.mjs';
import { sha256, isPlainObject } from './util.mjs';
import { copyNeedsManual, runsDownloaded, stepCopies } from './download-command.mjs';

export const BRANCH_PREFIX = 'draft/';
const ZWSP = '\u200B';
const HEAD_RE = /<!--\s*draft-pr:v1\s+slug=([a-z0-9._-]{1,150})\s+sha256=([0-9a-f]{64})\s*-->/;
const BOXES_START = '<!-- boxes:start -->';
const BOXES_END = '<!-- boxes:end -->';

/** 확인 상자. 앞의 셋은 꼭 표시해야 하고, 뒤의 둘은 선택입니다. */
export const BOXES = [
  { id: 'what', required: true, label: '무엇인지 맞습니다' },
  { id: 'who', required: true, label: '누구에게 맞는지 맞습니다' },
  { id: 'caution', required: true, label: '주의할 점이 맞습니다' },
  { id: 'tried', required: false, label: '직접 올려 써 봤습니다' },
  { id: 'copy', required: false, label: '명령 복사 단추 허용' },
];

/** 명령 복사 단추를 둘 수 없는 사정(검수실 tools/review/actions.mjs 의 BLOCKING_CHECK_IDS 와 같은 값) */
export const COPY_BLOCKING_CHECK_IDS = ['fork', 'young', 'pipe-to-shell'];
/** 붙여 넣을 글에 받아 오는 명령이 있을 때의 까닭(명령의 모양은 따지지 않습니다. download-command.mjs) */
const COPY_MANUAL_NOTE = '붙여 넣을 글에 인터넷에서 받아 오는 명령(curl, wget, irm, iwr 등)이 있습니다.';

/** 명령 복사 단추를 둘 수 없는 까닭을 한 문장으로 돌려줍니다. 둘 수 있으면 ''. repo 가 없으면 확인할 수 없어 두지 않습니다. */
export function copyBlockReason(draft, repo) {
  if (!isPlainObject(repo)) return '저장소 사실이 없어 확인할 수 없습니다.';
  const checks = Array.isArray(repo.checks) ? repo.checks : [];
  if (checks.some((c) => COPY_BLOCKING_CHECK_IDS.includes(String(c?.id)))) return '복사본이거나, 만든 지 30일이 안 됐거나, 받은 것을 바로 실행하는 명령이 있습니다.';
  return copyNeedsManual(draft) ? COPY_MANUAL_NOTE : '';
}

export function branchFor(slug) {
  if (!isValidSlug(slug)) throw new Error(`slug 형식이 아닙니다: ${String(slug).slice(0, 80)}`);
  return `${BRANCH_PREFIX}${slug}`;
}

/** 'draft/<slug>' 가지 이름에서 slug 를 꺼냅니다. 모양이 다르면 null. */
export function slugFromBranch(ref) {
  if (typeof ref !== 'string' || !ref.startsWith(BRANCH_PREFIX)) return null;
  const slug = ref.slice(BRANCH_PREFIX.length);
  return isValidSlug(slug) ? slug : null;
}

/** 초안 내용의 지문. 본문에 적어 두었다가 "요청을 연 뒤에 초안이 바뀌었는지" 가릴 때 씁니다. */
export function fingerprint(draft) {
  return sha256(JSON.stringify(draft));
}

/** 승인 요청이 제안하는 글: 초안과 같고 review.status 만 approved 입니다(나머지 칸은 합쳐진 뒤 settle.mjs 가 채웁니다). */
export function approvedVersion(draft) {
  const next = structuredClone(draft);
  next.review = { ...(isPlainObject(next.review) ? next.review : {}), status: 'approved' };
  return next;
}

// 보이지 않는 글자, 글 방향을 바꾸는 글자, 제어 글자, 개인용 영역 글자
const INVISIBLE_RE = /[\u0000-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\uE000-\uF8FF]|[\u{E0000}-\u{E0FFF}]|[\u{F0000}-\u{10FFFF}]/gu;
const PUNCT_RE = /[!-/:-@[-`{-~]/g; // ASCII 문장부호 전부

/** 줄바꿈·겹친 공백을 한 칸으로, 보이지 않는 글자는 빼고, 길면 자릅니다. 글자가 아니면 ''. */
function flatten(value, max) {
  if (typeof value !== 'string') return '';
  const t = value.normalize('NFC').replace(/\s+/g, ' ').replace(INVISIBLE_RE, '').replace(/ {2,}/g, ' ').trim();
  const chars = [...t];
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : t;
}

/** 사람 부르기(@), 글 연결(#, GH-번호), 주소 자동 링크가 되지 않게 보이지 않는 틈을 끼웁니다. */
function breakAutolinks(t) {
  return t
    .replace(/@/g, `@${ZWSP}`)
    .replace(/#/g, `#${ZWSP}`)
    .replace(/:\/\//g, `:${ZWSP}//`)
    .replace(/www\./gi, (m) => `${m.slice(0, 3)}${ZWSP}.`)
    .replace(/GH-(?=\d)/gi, (m) => `${m.slice(0, 2)}${ZWSP}-`);
}

/**
 * 바깥에서 온 글을 본문에 넣을 수 있는 한 줄 글로 바꿉니다.
 * 화면에는 원래 글자 그대로 보이지만, 마크다운·HTML·사람 부르기·글 연결·링크로는 읽히지 않습니다.
 */
export function inertText(value, max = 300) {
  return breakAutolinks(flatten(value, max)).replace(PUNCT_RE, (c) => `\\${c}`);
}

/** 제목용: 제목은 마크다운이 아니므로 역빗금 없이 한 줄로 만들고 틈만 끼웁니다. */
export function inertTitle(value, max = 60) {
  return breakAutolinks(flatten(value, max));
}

/** 명령처럼 글자 그대로 보여야 하는 글을 코드 표시 안에 넣습니다. 비어 있으면 ''. */
export function inertCode(value, max = 400) {
  const t = flatten(value, max);
  if (!t) return '';
  let longest = 0;
  for (const run of t.match(/`+/g) || []) longest = Math.max(longest, run.length);
  const fence = '`'.repeat(longest + 1);
  return `${fence} ${t} ${fence}`;
}

function text(v) {
  return typeof v === 'string' ? v.trim() : '';
}

const markdown = new Marked({ gfm: true, breaks: false });

/**
 * 번역문을 화면으로 바꿨을 때 눌러지는 바깥 링크(http·https)를 도메인별로 셉니다. 많은 것부터 돌려줍니다.
 * 돌려주는 값: [{ host, count }]
 */
export function linkHosts(md) {
  const counts = new Map();
  if (typeof md !== 'string' || !md.trim()) return [];
  for (const a of parse(markdown.parse(md, { async: false })).querySelectorAll('a')) {
    let url;
    try {
      url = new URL(String(a.getAttribute('href') ?? '').trim());
    } catch {
      continue; // 상대 주소는 사이트에서 글자로만 남습니다.
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
    counts.set(url.host, (counts.get(url.host) ?? 0) + 1);
  }
  return [...counts].map(([host, count]) => ({ host, count })).sort((a, b) => b.count - a.count || a.host.localeCompare(b.host));
}

const MAX_HOSTS = 40; // 본문에 적는 도메인 수. 넘으면 몇 개가 더 있는지 적습니다.

function bullet(label, value) {
  const t = inertText(value);
  return `- ${label}: ${t || '(비어 있음)'}`;
}

/** 승인 요청 제목. 한국어 이름은 AI가 쓴 글이라 제목에서도 한 줄 글로만 넣습니다. */
export function buildPrTitle(draft) {
  const name = inertTitle(draft?.koName, 40) || '(이름 없음)';
  const full = isValidFullName(draft?.fullName) ? draft.fullName : '';
  return `[검수] ${name}${full ? ` (${full})` : ''}`;
}

/**
 * 승인 요청 본문을 만듭니다. 휴대폰에서 위에서 아래로 읽고, 맨 아래 상자에 표시한 뒤 합치기를 누르는 순서입니다.
 *   draft: 계약 2.5 모양의 초안, repo: data/repos/<slug>.json (없으면 null), config: loadConfig() 결과
 *   today: 오늘 스냅샷의 항목 { rank, starsToday } (없으면 null)
 */
export function buildPrBody({ draft, repo = null, config = null, today = null }) {
  if (!isPlainObject(draft) || !isValidSlug(draft.slug) || !isValidFullName(draft.fullName) || toSlug(draft.fullName) !== draft.slug) {
    throw new Error('초안의 slug와 fullName이 올바르지 않습니다.');
  }
  const L = [];
  const add = (...lines) => L.push(...lines);
  const ex = isPlainObject(draft.example) ? draft.example : {};
  const ov = isPlainObject(draft.overview) ? draft.overview : {};

  add(`<!-- draft-pr:v1 slug=${draft.slug} sha256=${fingerprint(draft)} -->`);
  add(`## ${inertText(draft.koName, 60) || '(이름 없음)'}`, '');
  // 원본 링크는 형식 검사를 통과한 저장소 이름으로 우리가 직접 만든 주소입니다.
  add(`원본 저장소: [${inertText(draft.fullName, 150)}](${repoUrl(draft.fullName)})`);
  if (today && Number.isInteger(today.rank)) {
    const gain = Number.isFinite(today.starsToday) ? `, 오늘 개발자 관심(별) +${Math.max(0, Math.round(today.starsToday)).toLocaleString('en-US')}` : '';
    add(`오늘 Trending ${today.rank}위${gain}`);
  }
  add('', 'AI가 쓴 초안입니다. 아래 글이 사실과 맞는지 읽어 보시고, 맨 아래 확인 상자 3개에 표시한 뒤 합치기(Merge)를 누르면 사이트에 공개됩니다.', '');

  // 목록과 '오늘의 베스트'에 나오는 문구입니다. 비면 화면은 한국어 이름을 제목으로 씁니다.
  add('### 목록에 나오는 제목', inertText(draft.headline) || '(비어 있음. 한국어 이름이 대신 나옵니다)', '');

  add('### 한 문장', inertText(draft.what) || '(비어 있음)', '');

  add('### 예시');
  if (text(ex.before) || text(ex.after)) {
    add(bullet('지금 하는 방식', ex.before), bullet('이 도구를 쓸 때', ex.after));
    if (text(ex.hurdle)) add(bullet('걸림돌', ex.hurdle));
  } else {
    add('(예시가 없습니다)');
  }
  add('');

  add('### 한눈에 보기', bullet('무엇인가요', ov.what), bullet('누구에게 맞나요', ov.who), bullet('준비물', ov.prep));
  const labels = (Array.isArray(draft.tasks) ? draft.tasks : []).map((t) => t?.id).filter((id) => typeof id === 'string' && id).slice(0, 10).map((id) => inertText(config?.taskById?.[id]?.label || id, 40));
  add(`- 일감: ${labels.join(', ') || '(없음)'}`, '');

  add('### 주의할 점');
  const cautions = (Array.isArray(draft.cautions) ? draft.cautions : []).filter((c) => text(c)).slice(0, 8);
  if (cautions.length) for (const c of cautions) add(`- ${inertText(c)}`);
  else add('(적힌 것이 없습니다)');
  add('');

  add('### 준비물');
  const prereqs = (Array.isArray(repo?.prerequisites) ? repo.prerequisites : []).filter((id) => typeof id === 'string').slice(0, 10);
  if (prereqs.length) for (const id of prereqs) add(`- ${inertText(config?.prereqById?.[id]?.label || id, 80)}`);
  else add(repo ? '(프로그램이 찾은 준비물이 없습니다)' : '(저장소 사실이 없어 알 수 없습니다)');
  add('');

  add('### 확인할 점');
  const checks = (Array.isArray(repo?.checks) ? repo.checks : []).filter((c) => isPlainObject(c) && text(c.text)).slice(0, 10);
  const runs = stepCopies(draft).some(runsDownloaded) && !checks.some((c) => c.id === 'pipe-to-shell');
  if (runs) add('- 아래 "따라 하기"에 인터넷에서 받은 것을 바로 실행하는 명령이 들어 있습니다.');
  if (checks.length) for (const c of checks) add(`- ${inertText(c.text)}`);
  else if (!runs) add(repo ? '(프로그램이 찾은 것이 없습니다)' : '(저장소 사실이 없어 알 수 없습니다)');
  if (repo) {
    const level = config?.easeById?.[repo.ease?.level];
    add(`- 쉬운 정도(프로그램 판정): ${inertText(level?.label || '확인 중', 40)} — 쉬운 정도일 뿐, 안전 표시가 아닙니다.`);
    const spdx = text(repo.license?.spdx);
    add(`- 라이선스: ${spdx ? inertText(spdx, 40) : '적혀 있지 않음'}${text(repo.license?.plain) ? ` — ${inertText(repo.license.plain, 160)}` : ''}`);
    if (repo.status?.installGuideHidden === true) add(`- 설치 안내를 감춘 상태입니다: ${inertText(repo.status.hideReason, 160) || '사유가 적혀 있지 않습니다'}`);
  }
  add('');

  const uses = (Array.isArray(draft.useCases) ? draft.useCases : []).filter((u) => isPlainObject(u) && text(u.text)).slice(0, 8);
  if (uses.length) {
    add('### 직무별 쓰임');
    for (const u of uses) add(`- ${inertText(config?.taskById?.[u.taskId]?.label || u.taskId, 40)}: ${inertText(u.text)}`);
    add('');
  }

  add('### 따라 하기');
  const howto = isPlainObject(draft.howto) ? draft.howto : null;
  const steps = (Array.isArray(howto?.steps) ? howto.steps : []).filter((s) => isPlainObject(s)).slice(0, 12);
  if (howto && steps.length) {
    const device = { pc: 'PC에서', mobile: '휴대폰에서', any: '어느 기기에서나' }[howto.device] || '';
    add(`${device ? `${device} ` : ''}${Number.isInteger(howto.minutes) ? `약 ${howto.minutes}분, ` : ''}${steps.length}단계입니다.`);
    steps.forEach((s, i) => {
      add(`${i + 1}. ${inertText(s.text) || '(비어 있음)'}`);
      if (text(s.find)) add(`   - 화면에서 찾을 글자: ${inertCode(s.find, 80)}`);
      if (text(s.copy)) add(`   - 붙여 넣을 글: ${inertCode(s.copy, 400)}`);
    });
    if (text(howto.done)) add(bullet('끝났는지 확인', howto.done));
    for (const t of (Array.isArray(howto.troubles) ? howto.troubles : []).filter((x) => text(x)).slice(0, 8)) add(bullet('안 될 때', t));
    if (text(howto.remove)) add(bullet('지우는 법', howto.remove));
  } else {
    add('(따라 하기가 없습니다)');
  }
  add('');

  // AI 초안에는 비어 있고, 운영자가 PC 검수실에서 적었을 때만 나옵니다.
  if (text(draft.operatorNote)) add('### 운영자 한마디', inertText(draft.operatorNote, 400), '');
  if (text(draft.review?.videoUrl)) add('### 영상 주소', inertCode(draft.review.videoUrl, 400), '');

  add('### 설명서 번역');
  const tr = isPlainObject(draft.translation) && text(draft.translation.markdown) ? draft.translation : null;
  if (tr) {
    const hosts = linkHosts(tr.markdown);
    const total = hosts.reduce((n, h) => n + h.count, 0);
    add(`자동 번역 ${[...tr.markdown].length.toLocaleString('en-US')}자가 사이트에 함께 실립니다. 길어서 이 본문에는 싣지 않았습니다. 읽어 보시려면 PC 검수실의 "번역문 미리보기"를 봅니다.`);
    add(total ? `- 번역문 안의 바깥 링크: ${total}개, 도메인 ${hosts.length}곳` : '- 번역문 안의 바깥 링크: 없음');
    for (const h of hosts.slice(0, MAX_HOSTS)) add(`  - ${inertCode(h.host, 120)} ${h.count}개`);
    if (hosts.length > MAX_HOSTS) add(`  - 그 밖에 ${hosts.length - MAX_HOSTS}곳이 더 있습니다. PC 검수실에서 확인해 주세요.`);
  } else if (repo?.license?.translateAllowed === true) {
    // 번역은 반값인 묶음으로 보내 하루쯤 늦게 옵니다(계약 2.10).
    add('아직 없음. 번역이 오면(보통 다음 날) 이 요청에 채워지고, 그때 확인 상자의 표시는 지워집니다. 그 전에 합치면 번역 없이 공개됩니다.');
  } else {
    add('없음(요약만 싣습니다)');
  }
  add('');

  add('---', '### 확인 상자', BOXES_START, '세 가지에 모두 표시해야 공개됩니다.');
  for (const b of BOXES.filter((x) => x.required)) add(`- [ ] ${b.label} <!-- box:${b.id} -->`);
  add('', '선택입니다. 해당할 때만 표시합니다.');
  const tried = BOXES.find((b) => b.id === 'tried');
  const copy = BOXES.find((b) => b.id === 'copy');
  add(`- [ ] ${tried.label} <!-- box:tried -->`);
  if (repo?.ease?.candidateReady !== true) add('  - 이 저장소는 "바로 쓸 수 있어요" 후보가 아니어서, 표시해도 그 딱지는 붙지 않습니다.');
  add(`- [ ] ${copy.label} <!-- box:copy -->`);
  const noCopy = copyBlockReason(draft, repo);
  if (noCopy) add(`  - ${noCopy} 표시해도 단추는 켜지지 않습니다.`);
  add(BOXES_END, '');
  add('- 버리려면: 합치지 말고 닫기(Close pull request)를 누릅니다. 다음 자동 실행 때 버린 글로 적어 둡니다.');
  add('- 글을 고치려면: PC 검수실에서 고쳐서 올립니다. 이 요청은 자동으로 닫히고 고친 글로 새 요청이 열립니다.');
  return `${L.join('\n')}\n`;
}

/**
 * 본문에서 표시와 확인 상자를 읽습니다.
 * 돌려주는 값: { slug, sha256, hasBoxes, boxes: { what, who, caution, tried, copy } }
 *   slug·sha256: 본문 맨 앞 표시에서 읽은 값(없으면 null)
 *   상자는 마지막 "상자 구역"에서만 읽습니다. 구역 뒤에는 바깥 글이 오지 않으므로 바깥 글이 상자를 흉내 낼 수 없습니다.
 */
export function parsePrBody(body) {
  const src = typeof body === 'string' ? body.replace(/\r\n?/g, '\n') : '';
  const head = HEAD_RE.exec(src);
  const boxes = Object.fromEntries(BOXES.map((b) => [b.id, false]));
  const start = src.lastIndexOf(BOXES_START);
  const end = start >= 0 ? src.indexOf(BOXES_END, start) : -1;
  const hasBoxes = start >= 0 && end > start;
  if (hasBoxes) {
    for (const line of src.slice(start + BOXES_START.length, end).split('\n')) {
      const m = /^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(line);
      if (!m) continue;
      const mark = /<!--\s*box:([a-z]+)\s*-->/.exec(m[2]);
      const byLabel = BOXES.find((b) => m[2].trim().startsWith(b.label));
      const id = mark ? mark[1] : byLabel?.id;
      if (id && Object.hasOwn(boxes, id)) boxes[id] = m[1] !== ' ';
    }
  }
  return { slug: head && isValidSlug(head[1]) ? head[1] : null, sha256: head ? head[2] : null, hasBoxes, boxes };
}
