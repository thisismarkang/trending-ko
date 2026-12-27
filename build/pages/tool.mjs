// 상세 화면(/tool/<slug>/). 추적 중인 모든 저장소마다 한 장씩 만듭니다. 설계서 3.6의 순서를 따릅니다.
//  1 맨 위 얇은 띠  2 딱지·한국어 이름·원래 이름·"비공식"·한 줄 설명·첫 단추  3 한눈에 보기  4 이걸로 이런 일을 합니다
//  5 쓰기 전에 확인  6 따라 하기  7 영상  8 설명서 한국어로 읽기  (의견) 써 보신 분들의 이야기  9 같은 일에 쓰는 다른 도구, 바로잡기·삭제 요청
// 의견 구역은 글이 승인되지 않은 도구와 이름만 둔 도구에도 있습니다. 공개 사이트에서는 config/site.json 의 voices.enabled 를 켰을 때만 만듭니다.
// 승인된 글이 없는 저장소는 사실만 보여 줍니다(이 화면은 noindex).
// 바깥에서 온 글(저장소 이름·설명)은 html`...` 로만 넣습니다. 설명서 번역문은 여기에 싣지 않고 /tool/<slug>/readme/(readme.mjs)로 보냅니다.
//
// 광고: 지금은 광고 자리를 만들지 않습니다(ads.enabled 가 꺼져 있음).
// 나중에 넣더라도 아래 "광고 금지" 주석이 붙은 곳에는 두지 않습니다(설계서 3.8).
import { page } from '../lib/layout.mjs';
import { sortTools, voicesMode, isExpanded } from '../lib/data.mjs';
import {
  html,
  raw,
  safeUrl,
  easeBadge,
  easeNote,
  toolRow,
  shareButtons,
  shareText,
  toolUrl,
  sectionTitle,
  prereqTags,
  howtoOf,
  isGuideHidden,
  webDemoUrl,
  exampleBlock,
  copyButton,
  statsLine,
  reviewStatus,
  TOOL_BANNER,
  draftNotice,
  compactNum,
  dotDate,
  ageText,
  toDate,
  num,
} from '../components/index.mjs';
import { kstIso, diffDays, toKstDate } from '../../pipeline/lib/kst.mjs';
import { isValidFullName } from '../../pipeline/lib/slug.mjs';
import { runsDownloaded, copyNeedsManual } from '../../pipeline/ops/download-command.mjs';
import { readmePath, readmeState } from './readme.mjs';

const UNKNOWN = '확인 중';
/** 만든 지 이 날수보다 적으면 복사 단추를 두지 않습니다(판정 규칙의 30일과 같은 값). */
const YOUNG_DAYS = 30;
const RELATED_MAX = 3;
const SPDX_RE = /^[A-Za-z0-9.+-]{1,40}$/;
const HTTP_RE = /^https?:\/\/[^\s<>"']+$/i;

const text = (v) => (typeof v === 'string' ? v.trim() : '');
const strList = (v) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string' && s.trim()) : []);

export function pages(ctx) {
  return [...ctx.tools.values()].map((tool) => ({
    path: tool.path,
    html: renderTool(tool, ctx),
    indexable: tool.indexable === true,
    lastmod: lastmodOf(tool),
  }));
}

/** 사이트맵에 적을 날짜: 승인된 글은 승인일. */
function lastmodOf(tool) {
  return (tool.isApproved && toDate(tool.content?.review?.approvedAt)) || tool.lastmod || '';
}

function renderTool(tool, ctx) {
  const c = tool.content;
  const facts = factsOf(tool, ctx);
  const related = relatedTools(tool, ctx);
  const videoId = c ? youtubeId(c.review?.videoUrl) : '';
  const title = c?.koName ? `${c.koName} (${tool.fullName})` : tool.fullName;
  const description =
    text(c?.what) || text(c?.overview?.what) || `${tool.fullName} 저장소에 대해 확인한 사실입니다. ${tool.isNameOnly ? '소개 글은 싣지 않습니다.' : '쉬운 설명은 준비하고 있습니다.'}`;

  const main = html`${draftNotice(tool)}
${headBlock(tool, ctx)}
${goneNotice(tool)}
${devBox(tool, ctx, related)}
${c ? overviewSection(tool, ctx) : pendingSection(tool, ctx)}
${c ? usesSection(tool, ctx) : ''}
${checksSection(tool, ctx, facts)}
${c ? howtoSection(tool, ctx, facts) : ''}
${videoId ? videoSection(tool, videoId) : ''}
${c ? readmeSection(tool, ctx) : ''}
${voicesSection(tool, ctx)}
${relatedSection(related, ctx)}
${fixSection()}`;

  return page({
    ctx,
    title,
    description,
    path: tool.path,
    indexable: tool.indexable === true,
    activeTab: '',
    banner: TOOL_BANNER,
    main,
    styles: ['/assets/tool.css', ...(voicesMode(ctx).shown ? ['/assets/voices.css'] : [])],
    scripts: [...(videoId ? ['/assets/tool.js'] : []), ...(voicesMode(ctx).shown ? ['/assets/voices.js'] : [])],
  });
}

// ---- 2. 딱지, 한국어 이름, 원래 이름, "비공식" 표시, 한 줄 설명, 첫 단추 ----

/** 따라 하기를 하는 데 걸리는 시간. 준비물을 갖추는 시간은 들어 있지 않으므로 그렇게 적습니다. 값이 이상하면 '' */
function minutesText(howto) {
  const n = howto.minutes;
  return Number.isInteger(n) && n >= 1 && n <= 240 ? `준비물이 다 있을 때 약 ${num(n)}분` : '';
}

/** 웹 화면으로 안내해도 되는지: 따라 하기가 없는 비개발자용 도구이고, 이용 조건이 있고, 저장소에 달라진 점이 없을 때만 그 주소를 돌려줍니다. */
function demoOf(tool) {
  if (!tool.content || howtoOf(tool) || tool.ease === 'dev' || isGuideHidden(tool) || !text(tool.repo?.license?.spdx)) return '';
  return webDemoUrl(tool);
}

/** 라틴 글자가 아닌 글자(한글·한자·가나 등)가 섞인 글인지. 섞여 있으면 "영어"라고 적지 않습니다. */
const notEnglish = (s) => /[^\P{L}\p{Script=Latin}]/u.test(s);

/** 첫 단추: 영어 GitHub 로 나가기 전에, 이 화면의 쓰는 방법으로 먼저 데려갑니다. */
function firstButton(tool) {
  const label = howtoOf(tool) && !isGuideHidden(tool) ? '따라 하기로 내려가기' : demoOf(tool) ? '웹 화면 안내로 내려가기' : '';
  return label ? html`<a class="btn btn-primary" href="#howto">${label}</a>` : '';
}

function headBlock(tool, ctx) {
  const c = tool.content;
  const jobLabels = tool.jobs.map((id) => ctx.config.jobById[id]?.label).filter(Boolean);
  const stats = [
    statsLine(tool, { ctx }),
    tool.today && typeof tool.today.starsToday === 'number' && typeof tool.starsTotal === 'number' ? `전체 ${compactNum(tool.starsTotal)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const tried = tool.isApproved && c?.review?.easeConfirmed === true;
  const what = text(c?.what);
  const howto = isGuideHidden(tool) ? null : howtoOf(tool);
  const where = howto ? { pc: 'PC에서 합니다', mobile: '휴대폰에서 합니다', any: 'PC나 휴대폰에서 합니다' }[howto.device] : '';
  return html`<div class="page-head tool-head">
<div class="tool-head__badges">${easeBadge(tool.ease, { ctx })}</div>
${easeNote({ ctx, withGuideLink: true })}
<h1 class="page-title">${tool.name}</h1>
<p class="tool-head__orig">${c?.koName ? html`<span class="orig-text">${tool.fullName}</span>` : ''}<span class="tag-mini">비공식 안내</span></p>
${tool.headline !== tool.name ? html`<p class="tool-head__headline">${tool.headline}</p>\n` : ''}${what ? html`<p class="tool-head__what">${what}</p>\n` : ''}${howto ? html`<p class="tool-head__where">${[where, minutesText(howto)].filter(Boolean).join(' · ')}</p>\n` : ''}<div class="tool-head__actions">${firstButton(tool)}<a class="btn btn-line" href="${tool.url}" target="_blank" rel="noopener noreferrer">GitHub 원문 보기${notEnglish(text(tool.description)) ? '' : '(대부분 영어)'}</a>${shareButtons(tool, { ctx })}</div>
<p class="note">만든 사람이나 GitHub가 쓴 글이 아니라, 이 사이트가 따로 정리한 안내입니다.</p>
${stats ? html`<p class="tool-head__stats">${stats}</p>` : ''}
${isExpanded(tool) && text(tool.repo.expand.label) ? html`<p class="tool-head__stats">Trending이 아니라 업무 주제로 찾은 도구입니다: ${text(tool.repo.expand.label)}</p>\n` : ''}${jobLabels.length ? html`<p class="tool-head__stats">이런 일에: ${jobLabels.join(', ')}</p>` : ''}
${tool.isDraft ? '' : html`<p class="tool-head__status">${reviewStatus(tool)}${tried ? ' · 직접 해 본 날의 결과이며, 지금은 다를 수 있습니다.' : ''}</p>
`}</div>`;
}

function goneNotice(tool) {
  if (!tool.isGone) return '';
  return html`<p class="notice tool-gone" role="note">마지막으로 확인했을 때 이 저장소를 GitHub에서 찾을 수 없었습니다. 지워졌거나 이름이 바뀌었을 수 있습니다.</p>`;
}

// 개발자용: "아는 개발자에게 보내기"와 더 쉬운 도구로 가는 단추를 함께 둡니다. 겹치는 일감이 없으면 "같은 일"이라고 적지 않습니다.
function devBox(tool, ctx, related) {
  if (tool.ease !== 'dev') return '';
  const hasEasier = related.some((t) => t.ease !== 'dev' && t.ease !== 'unknown');
  return html`<section class="section" aria-labelledby="dev-title">
<div class="callout tool-dev">
<h2 class="tool-dev__title" id="dev-title">개발자용 도구입니다</h2>
<p>${text(tool.easeLevel?.meaning) || '프로그램을 만드는 사람이 부품으로 쓰는 것입니다.'} 혼자 따라 하기는 어렵습니다. 필요해 보이면 아는 개발자에게 이 화면을 보내 보세요.</p>
<div class="tool-dev__actions">${shareButtons(tool, { ctx, label: '아는 개발자에게 보내기' })}<a class="btn btn-line" href="${hasEasier ? '#related' : '/easy/'}">${
    hasEasier ? '같은 일을 더 쉽게 하는 도구 보기' : '개발자가 아니어도 써 볼 수 있는 것 보기'
  }</a></div>
</div>
</section>`;
}

// ---- 3. 한눈에 보기 3줄: 무엇인가요 / 누구에게 맞나요 / 준비물 ----
function overviewSection(tool, ctx) {
  const c = tool.content;
  const o = c.overview && typeof c.overview === 'object' ? c.overview : {};
  const what = text(o.what) === text(c.what) ? '' : text(o.what); // 맨 위의 한 줄 설명과 같으면 되풀이하지 않습니다.
  const who = text(o.who);
  const prep = text(o.prep);
  const tags = prereqTags(tool, { ctx, links: true, label: '' });
  const rows = [
    what ? html`<div><dt>무엇인가요</dt><dd>${what}</dd></div>` : '',
    who ? html`<div><dt>누구에게 맞나요</dt><dd>${who}</dd></div>` : '',
    prep || tags ? html`<div><dt>준비물</dt><dd>${prep}${tags ? html`<div class="tool-prep__tags">${tags}</div>` : ''}</dd></div>` : '',
  ].filter(Boolean);
  if (!rows.length) return '';
  return html`<section class="section" aria-labelledby="overview-title">
${sectionTitle('한눈에 보기', { id: 'overview-title' })}
<dl class="kv">${rows}</dl>
</section>`;
}

// 승인된 글이 없을 때: 사실만. 원문 설명은 고치지 않고 글자 그대로 보여 줍니다.
function pendingSection(tool, ctx) {
  const desc = text(tool.description);
  const isEnglish = desc !== '' && !notEnglish(desc);
  return html`<section class="section" aria-labelledby="pending-title">
${sectionTitle(tool.isNameOnly ? '소개 글을 싣지 않는 저장소입니다' : '쉬운 설명을 준비하고 있습니다', { id: 'pending-title' })}
<p class="empty">${
    tool.isNameOnly
      ? `${isExpanded(tool) ? '업무 주제로 찾았지만' : 'Trending에 올라서'} 이름과 숫자만 적습니다. 이 사이트가 권하는 도구가 아닙니다.`
      : '운영자가 읽고 승인한 설명만 싣습니다. 그때까지는 확인한 사실만 보여 드립니다.'
  }</p>
${
  desc
    ? html`<div class="card tool-orig"><h3 class="tool-orig__label">${isEnglish ? '원문 설명(영어)' : '원문 설명(원문 그대로)'}</h3><p class="orig-text"${
        isEnglish ? raw(' lang="en"') : ''
      }>${desc}</p><p class="note">만든 사람이 GitHub에 적어 둔 글을 고치지 않고 그대로 옮겼습니다.</p></div>`
    : ''
}
${prereqTags(tool, { ctx, links: true })}
</section>`;
}

// ---- 4. 이걸로 이런 일을 합니다: 직무별 예시와 운영자 한마디 ----
function usesSection(tool, ctx) {
  const c = tool.content;
  const cfg = ctx.config;
  // 직무는 일감 사전의 대응표로 기계적으로 정합니다(AI가 고르지 않습니다).
  const labelOf = (taskId) => {
    const task = cfg.taskById[taskId];
    if (!task) return '';
    const jobs = (task.jobs || []).map((id) => cfg.jobById[id]?.label).filter(Boolean);
    return jobs.length ? `${jobs.join(', ')} — ${task.label}` : task.label;
  };
  // 걸림돌은 여기에 적지 않습니다. 이 화면에는 준비물과 알아 둘 점이 따로 있습니다(카드에만 적습니다).
  const first = c.example && typeof c.example === 'object' ? { taskId: c.example.taskId, before: c.example.before, after: c.example.after } : null;
  const examples = [];
  let shown = null; // 바로 앞 예시의 일감. 같으면 작은 제목을 되풀이하지 않습니다.
  for (const ex of [first, ...(Array.isArray(c.useCases) ? c.useCases : []).map((u) => ({ taskId: u?.taskId, text: text(u?.text) }))]) {
    if (!ex) continue;
    const label = labelOf(ex.taskId);
    const block = exampleBlock(ex, { jobLabel: label && label === shown ? '예를 들면' : label });
    if (!block) continue;
    examples.push(block);
    shown = label;
  }
  const cautions = strList(c.cautions);
  const note = text(c.operatorNote); // 운영자가 검수실에서 직접 쓴 글만 들어옵니다(AI는 쓰지 않음).
  if (!examples.length && !cautions.length && !note) return '';
  // 예시가 하나도 없으면 "이런 일을 합니다"라고 하지 않습니다. 남은 것의 이름을 구역 제목으로 올리고 안쪽 제목은 뺍니다.
  const title = examples.length ? '이걸로 이런 일을 합니다' : cautions.length ? '알아 둘 점' : '운영자 한마디';
  const inner = (name) => (name === title ? '' : html`<h3>${name}</h3>`);
  return html`<section class="section" aria-labelledby="uses-title">
${sectionTitle(title, { id: 'uses-title' })}
<div class="card tool-uses">
${examples}
${cautions.length ? html`<div class="tool-cautions">${inner('알아 둘 점')}<ul class="bullets">${cautions.map((t) => html`<li>${t.trim()}</li>`)}</ul></div>` : ''}
${note ? html`<div class="operator-note">${inner('운영자 한마디')}<p>${note}</p></div>` : ''}
</div>
</section>`;
}

// ---- 5. 쓰기 전에 확인 ----

/** 만든 지 며칠(사이트를 만든 날 기준). 알 수 없으면 null */
function ageDaysOf(repo, ctx) {
  if (typeof repo?.createdAt === 'string' && !Number.isNaN(Date.parse(repo.createdAt))) {
    const d = diffDays(toKstDate(repo.createdAt), ctx.generatedAt.slice(0, 10));
    return d >= 0 ? d : null;
  }
  return typeof repo?.ageDays === 'number' && Number.isFinite(repo.ageDays) && repo.ageDays >= 0 ? Math.floor(repo.ageDays) : null;
}

/** 복사 단추와 확인 표가 같이 쓰는 사실 묶음 */
function factsOf(tool, ctx) {
  const repo = tool.repo;
  const has = (id) => tool.checks.some((c) => c.id === id);
  const age = ageDaysOf(repo, ctx);
  const steps = Array.isArray(tool.content?.howto?.steps) ? tool.content.howto.steps : [];
  return {
    age,
    isFork: repo?.isFork === true || has('fork'),
    isYoung: has('young') || (age !== null && age < YOUNG_DAYS),
    hasPipe: repo?.signals?.pipeToShell === true || has('pipe-to-shell') || steps.some((s) => runsDownloaded(s?.copy)),
    // 붙여 넣을 글에 받아 오는 명령(curl, wget 등)이 있으면 모양과 관계없이 복사 단추를 두지 않습니다.
    needsManual: copyNeedsManual(tool.content),
    // 복사 단추는 세 가지를 모두 "아니다"로 확인했을 때만 둡니다. 모르면 두지 않습니다.
    known: !!repo && typeof repo.isFork === 'boolean' && age !== null && typeof repo.signals?.pipeToShell === 'boolean',
  };
}

/** '2026.12.27 05:42'(한국 시간). 못 읽으면 '' */
function dotDateTime(iso) {
  if (typeof iso !== 'string' || Number.isNaN(Date.parse(iso))) return '';
  const k = kstIso(new Date(iso));
  return `${k.slice(0, 10).replace(/-/g, '.')} ${k.slice(11, 16)}`;
}

const OTHER_CHECK_LABEL = { 'brand-name': '이름', 'unofficial-name': '이름', archived: '보관 상태', 'pipe-to-shell': '설치 명령' };
const COVERED_CHECKS = new Set(['fork', 'young', 'executables', 'no-license', 'nonstandard-license']);

/** 이용 조건 한 줄 풀이. 저장소 사실에 적힌 풀이는 모을 때의 것이라, 지금 설정(config/licenses.json)의 글을 먼저 씁니다. */
function licensePlain(lic, ctx) {
  if (!lic) return '';
  const plain = ctx.config.licenses?.plain || {};
  const key = text(lic.spdx) || (text(lic.name) ? 'NOASSERTION' : 'none');
  return (Object.hasOwn(plain, key) ? text(plain[key]) : '') || text(lic.plain);
}

/**
 * 실행되는 파일을 하나도 적지 못했을 때의 글. 판정 규칙(pipeline/rules/signals.mjs)이 파일 이름을 두루 살펴보는 것은
 * Claude 스킬·플러그인뿐입니다. 그 밖의 도구에 "찾지 못했습니다"라고 적으면 실행되는 것이 없다는 뜻으로 읽히므로 사실대로 적습니다.
 */
function noExecText(tool, sig) {
  if (sig.kind === 'claude-skill' || sig.kind === 'claude-plugin') return '확인한 범위에서는 찾지 못했습니다.';
  const installs =
    ['desktop-app', 'cli', 'mcp-server'].includes(sig.kind) ||
    strList(sig.installers).length > 0 ||
    tool.prerequisites.some((id) => ['terminal', 'install-program', 'claude-code'].includes(id));
  return installs
    ? '설치하면 내 컴퓨터에서 실행되는 프로그램입니다. 안에 든 파일을 하나씩 살펴보지는 않았습니다.'
    : '이 도구는 실행되는 파일이 있는지 살펴보지 않았습니다.';
}

/** 확인 표의 줄들: [{ label, value, flag }]. 모르는 값은 "확인 중". 사실만 적고 좋다 나쁘다를 말하지 않습니다. */
function checkRows(tool, ctx, facts) {
  const repo = tool.repo;
  const checkText = (id) => text(tool.checks.find((c) => c.id === id)?.text);
  const rows = [];

  // 라이선스와 한 줄 풀이
  const lic = repo?.license && typeof repo.license === 'object' ? repo.license : null;
  const spdx = lic && typeof lic.spdx === 'string' && SPDX_RE.test(lic.spdx) && lic.spdx !== 'NOASSERTION' ? lic.spdx : '';
  const plain = licensePlain(lic, ctx);
  const licCheck = checkText('no-license') || checkText('nonstandard-license');
  rows.push({
    label: '라이선스(이용 조건)',
    value: spdx ? html`<b>${spdx}</b>${plain ? html` — ${plain}` : ''}` : plain || licCheck || UNKNOWN,
    flag: !!licCheck,
  });

  // 원본인지 복사본인지
  const parent = isValidFullName(repo?.parentFullName) ? repo.parentFullName : '';
  rows.push({
    label: '원본인지 복사본인지',
    value: facts.isFork
      ? checkText('fork') || `원본이 아니라 복사본입니다.${parent ? ` 원본: ${parent}` : ''}`
      : repo?.isFork === false
        ? '원본 저장소입니다.'
        : UNKNOWN,
    flag: facts.isFork,
  });

  // 만든 지 얼마, 마지막 수정
  const made = facts.age !== null ? `만든 지 ${ageText(facts.age)}${dotDate(repo?.createdAt) ? ` (${dotDate(repo.createdAt)})` : ''}` : '';
  const pushed = dotDate(repo?.pushedAt) ? `마지막 수정 ${dotDate(repo.pushedAt)}` : '';
  const when = [made, pushed].filter(Boolean).join(' · ');
  const youngText = facts.isYoung ? checkText('young') || `만든 지 ${YOUNG_DAYS}일이 안 된 저장소입니다.` : '';
  rows.push({
    label: '만든 지 · 마지막 수정',
    value: when ? html`${when}${youngText ? html`<br>${youngText}` : ''}` : youngText || UNKNOWN,
    flag: facts.isYoung,
  });

  // 실행되는 파일 포함 여부
  const sig = repo?.signals && typeof repo.signals === 'object' ? repo.signals : null;
  const files = strList(sig?.executableFiles);
  const installers = strList(sig?.installers);
  const execCheck = checkText('executables');
  let exec = '';
  if (files.length || execCheck) {
    exec = html`${execCheck || '실행되는 파일이 들어 있습니다.'}${files.length ? html`<details class="tool-files"><summary>파일 이름 보기 (${num(files.length)}개)</summary><span class="orig-text">${files.slice(0, 20).join(', ')}${files.length > 20 ? ' …' : ''}</span></details>` : ''}`;
  } else if (sig && Array.isArray(sig.executableFiles)) {
    exec = noExecText(tool, sig);
  }
  if (installers.length) {
    exec = html`${exec ? html`${exec}<br>` : ''}배포 파일에 설치 파일이 있습니다: <span class="orig-text">${installers.slice(0, 5).join(', ')}</span>`;
  }
  rows.push({ label: '실행되는 파일', value: exec || UNKNOWN, flag: !!execCheck });

  // 마지막 확인일
  rows.push({ label: '마지막 확인', value: dotDateTime(repo?.status?.lastCheckedAt) || dotDateTime(repo?.updatedAt) || UNKNOWN, flag: false });

  // 그 밖의 확인할 점
  const rest = [];
  for (const c of tool.checks) {
    if (COVERED_CHECKS.has(c.id)) continue;
    if (OTHER_CHECK_LABEL[c.id]) rows.push({ label: OTHER_CHECK_LABEL[c.id], value: c.text, flag: true });
    else rest.push(c.text);
  }
  const has = (id) => tool.checks.some((c) => c.id === id);
  if (repo?.archived === true && !has('archived')) rows.push({ label: '보관 상태', value: '더 이상 고치지 않는 보관 상태입니다.', flag: true });
  if (facts.hasPipe && !has('pipe-to-shell')) {
    rows.push({ label: '설치 명령', value: '인터넷에서 받은 것을 바로 실행하는 명령이 설명서에 있습니다.', flag: true });
  }
  if (rest.length) {
    rows.push({ label: '그 밖에 확인할 점', value: html`${rest.map((t, i) => html`${i ? raw('<br>') : ''}${t}`)}`, flag: true });
  }
  return rows;
}

function checksSection(tool, ctx, facts) {
  const rows = checkRows(tool, ctx, facts);
  const flagged = rows.filter((r) => r.flag).length;
  const sub = !tool.repo
    ? '저장소 사실을 모으는 중입니다. 모이는 대로 채웁니다.'
    : flagged > 0
      ? `확인할 점 ${num(flagged)}가지가 있습니다.`
      : '';
  // 광고 금지: 쓰기 전에 확인 표의 위·아래·사이
  return html`<section class="section" id="checks" aria-labelledby="checks-title">
${sectionTitle('쓰기 전에 확인', { id: 'checks-title', sub })}
<dl class="kv tool-facts">${rows.map(
    (r) => html`<div><dt>${r.label}${r.flag ? html` <span class="tag-mini">확인할 점</span>` : ''}</dt><dd>${r.value}</dd></div>`,
  )}</dl>
<p class="note">확인한 사실만 적었습니다. 좋다거나 나쁘다는 판단이 아닙니다. 회사 PC나 회사 계정에서는 사내 규정을 먼저 확인하세요.</p>
</section>`;
}

// ---- 6. 따라 하기 ----

/** [PC로 링크 보내기]: 주소 복사 + 휴대폰 기본 공유창. 단추의 동작은 app.js 의 공유 기능이 맡습니다. */
function sendToPc(tool, ctx) {
  const url = toolUrl(tool, { ctx });
  return html`<details class="share howto-send" data-share data-share-url="${url}" data-share-title="${tool.name}" data-share-text="${shareText(tool, { ctx })}">
<summary class="btn btn-line btn-block">PC로 링크 보내기</summary>
<div class="share__panel">
<button type="button" class="btn btn-line" data-share-action="copy-link" hidden data-js-show>주소 복사</button>
<button type="button" class="btn btn-line" data-share-action="native" hidden>휴대폰 공유창 열기</button>
<p class="share__url">주소 <span class="share__url-text">${url}</span></p>
<p class="share__url">이 주소를 카카오톡 '나에게 보내기'나 메일로 보내 두고, PC에서 열어 주세요.</p>
<p class="share__status" role="status" aria-live="polite"></p>
</div>
</details>`;
}

/** [됐어요] [막혔어요]: 의견 구역이 있으면 그 구역으로 갑니다. 없으면 의견 폼 주소가 있을 때만 두고, 둘 다 없으면 통째로 감춥니다. */
function howtoFeedback(ctx) {
  if (voicesMode(ctx).shown) {
    return html`<div class="howto-feedback"><p class="note">따라 해 보셨나요? 알려 주시면 안내를 고치는 데 씁니다.</p><div class="btn-row"><a class="btn btn-line" href="#voices" data-voices-jump="">됐어요</a><a class="btn btn-line" href="#voices" data-voices-jump="ask">막혔어요</a></div></div>`;
  }
  const formUrl = text(ctx.config.site.feedbackFormUrl);
  const url = safeUrl(formUrl);
  if (!formUrl || !HTTP_RE.test(url)) return '';
  return html`<div class="howto-feedback"><p class="note">따라 해 보셨나요? 알려 주시면 안내를 고치는 데 씁니다.</p><div class="btn-row"><a class="btn btn-line" href="${url}" target="_blank" rel="noopener noreferrer">됐어요</a><a class="btn btn-line" href="${url}" target="_blank" rel="noopener noreferrer">막혔어요</a></div></div>`;
}

/** 따라 하기가 없는 도구: 말없이 빼지 않고, 어디에서 쓰는 방법을 볼 수 있는지 적습니다. 개발자용은 맨 위 안내가 대신합니다. */
function noHowtoSection(tool) {
  if (tool.ease === 'dev' || tool.isGone) return '';
  const demo = demoOf(tool);
  const lic = tool.repo?.license;
  const noLicense = !!lic && typeof lic === 'object' && !text(lic.spdx) && !text(lic.name);
  return html`<section class="section" id="howto" aria-labelledby="howto-title">
${sectionTitle('따라 하기', { id: 'howto-title' })}
${
  demo
    ? html`<div class="card howto-none"><p>따라 하기는 아직 없습니다. 만든 사람이 알린 웹 화면이 있어, 설치 없이 열어 볼 수 있습니다. 운영자가 써 본 것은 아닙니다.</p>
<p><b>회사 문서나 개인 정보는 올리지 마세요.</b></p>
<a class="btn btn-primary btn-block" href="${demo}" target="_blank" rel="noopener noreferrer">웹 화면 열기(영어일 수 있음)</a></div>`
    : html`<p class="empty">${noLicense ? '이용 조건이 적혀 있지 않은 저장소라 따라 하기를 싣지 않습니다.' : '따라 하기는 아직 없습니다.'} 쓰는 방법은 원문 설명서에 있습니다.</p>`
}
</section>`;
}

function howtoSection(tool, ctx, facts) {
  const c = tool.content;
  const h = howtoOf(tool);
  if (!h) return noHowtoSection(tool);
  const { steps, device } = h;

  // 공개한 뒤 저장소가 사라지거나 달라지면 따라 하기를 감추고 사유를 적습니다.
  const hideReason = tool.isGone
    ? '이 저장소를 GitHub에서 찾을 수 없습니다.'
    : tool.repo?.status?.installGuideHidden === true
      ? text(tool.repo.status.hideReason) || '공개한 뒤 저장소에 달라진 점이 있어 다시 확인하고 있습니다.'
      : '';
  if (hideReason) {
    return html`<section class="section" id="howto" aria-labelledby="howto-title">
${sectionTitle('따라 하기', { id: 'howto-title' })}
<p class="notice howto-hidden"><b>따라 하기를 잠시 감췄습니다.</b> 사유: ${hideReason} 확인이 끝나면 다시 보여 드립니다.</p>
</section>`;
  }

  // [명령 복사] 단추는 운영자가 읽고 승인한 화면에서, 허락했을 때만 보입니다.
  // 복사본 저장소, 만든 지 30일이 안 된 저장소, 받은 것을 바로 실행하는 명령, 인터넷에서 받아 오는 명령이 있으면 단추 대신 그 사실을 적습니다.
  const hasCopyStep = steps.some((s) => text(s.copy));
  const wanted = tool.isApproved && c.review?.copyButtonAllowed === true;
  const blockers = [
    facts.isFork ? '이 저장소는 원본이 아니라 복사본입니다.' : '',
    facts.isYoung ? `만든 지 ${YOUNG_DAYS}일이 안 된 저장소입니다.` : '',
    facts.hasPipe ? '인터넷에서 받은 것을 바로 실행하는 명령이 들어 있습니다.' : '',
    facts.needsManual ? '붙여 넣을 글에 인터넷에서 받아 오는 명령이 있습니다.' : '',
  ].filter(Boolean);
  if (!blockers.length && wanted && !facts.known) blockers.push('저장소 사실을 아직 다 확인하지 못했습니다.');
  const canCopy = wanted && blockers.length === 0;

  const where = device === 'mobile' ? '휴대폰에서 할 수 있습니다' : device === 'any' ? 'PC나 휴대폰에서 할 수 있습니다' : 'PC에서 하세요';
  const troubles = strList(h.troubles);
  const remove = text(h.remove);
  const done = text(h.done);

  // 광고 금지: 따라 하기 단계 사이, 복사 단추 근처
  return html`<section class="section" id="howto" aria-labelledby="howto-title">
${sectionTitle('따라 하기', { id: 'howto-title', sub: '가장 쉬운 길 하나만 적었습니다.' })}
<div class="callout howto-box">
<p class="howto-box__title">${[where, minutesText(h)].filter(Boolean).join(' · ')}</p>
${tool.ease === 'paste' ? html`<p><a class="link howto-box__link" href="/guide/terminal/#open">검은 창이 처음이세요? 여는 법 보기</a></p>\n` : ''}${
  device === 'mobile'
    ? ''
    : html`<p class="small">휴대폰으로 보고 계시면 이 화면의 주소를 PC로 보내 두세요.</p>
${sendToPc(tool, ctx)}`
}
</div>
${
  hasCopyStep && blockers.length
    ? html`<p class="notice howto-nocopy"><b>복사 단추를 두지 않았습니다.</b> ${blockers.join(' ')} 아래 글자는 원문 설명서와 견주어 본 뒤 직접 옮겨 주세요.</p>`
    : ''
}
${steps.some((s) => /[A-Za-z]/.test(text(s.find))) ? html`<p class="note">화면이 한국어로 나오면 같은 뜻의 한국어 글자를 찾으세요.</p>\n` : ''}<ol class="steps howto-steps">${steps.map((s, i) => {
    const find = text(s.find);
    const copy = text(s.copy);
    const isAddress = /^(?:https?:\/\/\S+|[\w.-]+\/[\w.-]+)$/.test(copy);
    return html`<li class="howto-step"><p class="howto-step__text"><b>${i + 1}.</b> ${text(s.text)}</p>${
      find ? html`<p class="howto-step__find">화면에서 찾을 글자 <b>${find}</b></p>` : ''
    }${copy ? html`<code class="code-box">${copy}</code>` : ''}${
      copy && canCopy ? html`<div class="howto-step__copy">${copyButton(copy, { label: isAddress ? '주소 복사' : '명령 복사', className: 'btn btn-primary' })}</div>` : ''
    }</li>`;
  })}</ol>
<p class="howto-done"><b>여기까지 되면 설치 끝입니다.</b>${done ? html` ${done}` : ''}</p>
${
  troubles.length || remove
    ? html`<div class="card howto-help">${
        troubles.length ? html`<h3>안 될 때 ${num(troubles.length)}가지</h3><ul class="bullets">${troubles.map((t) => html`<li>${t.trim()}</li>`)}</ul>` : ''
      }${remove ? html`<h3>지우는 법</h3><p>${remove}</p>` : ''}</div>`
    : ''
}
${howtoFeedback(ctx)}
</section>`;
}

// ---- 7. 영상(있을 때만) ----

/** 유튜브 주소에서 영상 번호(11자)를 꺼냅니다. 유튜브 주소가 아니면 '' */
export function youtubeId(url) {
  if (typeof url !== 'string' || !url.trim()) return '';
  let u;
  try {
    u = new URL(url.trim());
  } catch {
    return '';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
  if (u.username || u.password || u.port) return '';
  const host = u.hostname.toLowerCase().replace(/^(?:www\.|m\.)/, '');
  let id = '';
  if (host === 'youtu.be') id = u.pathname.split('/')[1] || '';
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v') || '';
    else id = u.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)\/?$/)?.[1] || '';
  }
  return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : '';
}

// 바깥 스크립트 없이, 눌렀을 때만 불러옵니다. 처음에는 단추만 있고, 누르면 tool.js 가 영상 틀을 넣습니다.
function videoSection(tool, videoId) {
  return html`<section class="section" id="video" aria-labelledby="video-title">
${sectionTitle('영상으로 보기', { id: 'video-title' })}
<div class="card video" data-video data-video-id="${videoId}" data-video-title="${tool.name} 영상">
<div class="video__frame" data-video-frame hidden></div>
<div class="btn-row"><button type="button" class="btn btn-primary" data-video-play hidden>영상 보기</button><a class="btn btn-line" href="https://www.youtube.com/watch?v=${videoId}" target="_blank" rel="noopener noreferrer">유튜브에서 보기</a></div>
<p class="note">[영상 보기]를 누르기 전에는 유튜브에서 아무것도 불러오지 않습니다.</p>
</div>
</section>`;
}

// ---- 8. 설명서 한국어로 읽기 ----

// 번역문은 여기에 싣지 않습니다. 실을 수 있으면 짧은 설명과 번역문 화면으로 가는 단추를, 아니면 까닭과 원문 링크를 둡니다.
function readmeSection(tool, ctx) {
  const lic = tool.repo?.license && typeof tool.repo.license === 'object' ? tool.repo.license : null;
  const state = readmeState(tool);
  if (state.problem) ctx.warnings.push(`${tool.slug} 의 번역문을 싣지 않았습니다: ${state.problem}.`);
  const why = {
    unknown: '저장소의 이용 조건을 아직 확인하지 못해 설명서 번역을 싣지 않습니다. 위의 요약과 원문을 봐 주세요.',
    license: '이 저장소는 이용 조건 때문에 설명서 번역을 싣지 않습니다. 위의 요약과 원문을 봐 주세요.',
    none: '지금은 설명서 번역이 없습니다. 위의 요약과 원문을 봐 주세요.',
  }[state.why];
  const reason = state.why === 'license' ? text(lic?.reason) : '';
  return html`<section class="section" id="readme-ko" aria-labelledby="readme-title">
${sectionTitle('설명서 한국어로 읽기', { id: 'readme-title' })}
<div class="card readme-box">
${
  state.show
    ? html`<p>만든 사람의 설명서를 AI가 한국어로 옮긴 글이 따로 있습니다. 운영자가 한 문장씩 맞춰 보지는 않았습니다.</p>
<a class="btn btn-primary btn-block" href="${readmePath(tool)}">설명서 번역 보기</a>`
    : html`<p>${why}</p>
${reason ? html`<p class="note">${reason}</p>\n` : ''}<a class="btn btn-line btn-block" href="${tool.url}#readme" target="_blank" rel="noopener noreferrer">원문 설명서 보기</a>`
}
</div>
</section>`;
}

// ---- 의견: 써 보신 분들의 이야기 ----

const REACTIONS = [
  ['tried', '써 봤어요'],
  ['helped', '도움 됐어요'],
  ['skip', '나한텐 필요 없어요'],
];
/** 말머리: [값, 이름, 글 쓰는 칸의 흐린 안내] */
const VOICE_KINDS = [
  ['howto', '쓰는 법', '어디에서 막혔고 어떻게 풀었는지 적어 주세요.'],
  ['tried', '써 본 이야기', '무엇에 썼고 어땠는지 적어 주세요.'],
  ['skip', '필요 없어요', '이미 쓰는 것이 있나요? 어렵거나 돈이 들어서인가요?'],
  ['ask', '질문', '무엇이 궁금한지, 어디까지 해 보셨는지 적어 주세요.'],
];

/**
 * 의견 구역의 틀. 숫자와 글은 voices.js 가 이 구역이 가까워질 때 불러와 채웁니다(글 내용은 정적 화면에 넣지 않습니다. 넣으면 지운 글이 다음 배포까지 남습니다).
 * 여기에 미리 적는 것은 하루 한 번 모아 둔 숫자뿐이고, 0은 적지 않습니다. 누르기는 사람 수만 세고 비율·점수·순서를 매기지 않습니다.
 */
function voicesSection(tool, ctx) {
  const mode = voicesMode(ctx);
  if (!mode.shown) return '';
  const v = tool.voices;
  const before = [...REACTIONS.map(([id, label]) => (v?.[id] > 0 ? `${label} ${num(v[id])}명` : '')), v?.voices > 0 ? `의견 ${num(v.voices)}개` : ''].filter(Boolean).join(' · ');
  // 광고 금지: 의견 구역 안과 단추 옆
  return html`<section class="section voices" id="voices" aria-labelledby="voices-title" data-voices data-voices-slug="${tool.slug}" data-voices-sitekey="${mode.siteKey}"${ctx.mode.drafts ? raw(' data-voices-preview="1"') : ''}>
${sectionTitle('써 보신 분들의 이야기', { id: 'voices-title' })}
${
  mode.previewOnly
    ? html`<p class="notice" role="note"><b>미리보기에서만 보입니다. 공개 사이트에서는 아직 꺼져 있습니다.</b> 여기에 남긴 것은 이 PC에만 저장됩니다.</p>\n`
    : ''
}<p class="voices__ask" id="voices-ask">이 도구, 어떠셨나요?</p>
${before ? html`<p class="note" data-voices-before>${before}</p>\n` : ''}<div class="voices-react" role="group" aria-labelledby="voices-ask" data-voices-react hidden>${REACTIONS.map(
    ([id, label]) =>
      html`<button type="button" class="voices-react__btn" data-voices-what="${id}" aria-pressed="false"><span>${label}</span><b hidden></b><span class="voices-react__on" hidden>눌렀음</span></button>`,
  )}</div>
<p class="note" data-voices-react-note hidden>누른 분의 수만 셉니다. 좋다거나 믿어도 된다는 뜻이 아닙니다. 다시 누르면 취소됩니다.</p>
<p class="note" data-voices-status role="status" hidden></p>
<p class="note" data-voices-note hidden>방문자가 쓴 글입니다. 운영자가 읽고 올렸지만, 내용이 맞는지 해 본 것은 아닙니다.</p>
<ul class="voices-list" data-voices-list hidden></ul>
<button type="button" class="btn btn-line btn-block" data-voices-more hidden>의견 더 보기</button>
<p class="empty" data-voices-empty>써 보셨다면 어디에서 막혔는지 한 줄만 알려 주세요. 다음 분이 덜 헤맵니다.</p>
<div class="voices-mine" data-voices-mine hidden><h3>이 기기에서 쓴 글</h3><ul class="voices-list" data-voices-mine-list></ul></div>
<button type="button" class="btn btn-primary btn-block" data-voices-open aria-expanded="false" aria-controls="voices-form" hidden>글 남기기</button>
<p class="note" data-voices-closed hidden>지금은 글을 받지 않습니다.</p>
<div class="card voices-form" id="voices-form" role="group" aria-label="글 남기기" data-voices-form hidden>
<fieldset><legend>말머리</legend><div class="voices-kinds">${VOICE_KINDS.map(
    ([id, label, hint], i) =>
      html`<label class="voices-kind"><input type="radio" name="voices-kind" value="${id}" data-voices-kind data-voices-hint="${hint}"${i === 0 ? raw(' checked') : ''}><span>${label}</span></label>`,
  )}</div></fieldset>
<div><label class="voices-form__label" for="voices-nick">별명 <small>비워도 됩니다. 실명이나 연락처는 적지 마세요.</small></label><input type="text" id="voices-nick" maxlength="12" autocomplete="off" data-voices-nick></div>
<div><label class="voices-form__label" for="voices-body">글 <small>10자부터 500자까지. 인터넷 주소는 받지 않습니다.</small></label><textarea id="voices-body" rows="5" placeholder="${VOICE_KINDS[0][2]}" data-voices-body></textarea><p class="voices-form__count" data-voices-length>0 / 500자</p></div>
<div class="voices-form__extra" aria-hidden="true"><label for="voices-website">이 칸은 비워 두세요</label><input type="text" id="voices-website" tabindex="-1" autocomplete="off" data-voices-website></div>
<p class="note">별명과 글만 받습니다. 접속 주소는 저장하지 않고, 스팸을 막는 데 쓰는 하루짜리 암호값만 이틀 안에 지웁니다. 실명, 연락처, 회사 자료는 적지 마세요.</p>
<label class="voices-form__agree"><input type="checkbox" data-voices-agree><span>만 14세 이상이고 <a href="/voices-policy/">의견 남기기 약속</a>을 읽었습니다</span></label>
<div class="voices-form__human" data-voices-human></div>
${ctx.mode.drafts ? html`<p class="note">미리보기에서는 사람 확인을 건너뜁니다.</p>\n` : ''}<p class="voices-form__error" role="alert" data-voices-error hidden></p>
<div class="btn-row"><button type="button" class="btn btn-line" data-voices-cancel>닫기</button><button type="button" class="btn btn-primary" data-voices-send>보내기</button></div>
</div>
<div class="card voices-done" role="status" data-voices-done hidden>
<p><b>잘 받았습니다.</b> 운영자가 읽고 올립니다. 보통 하루 안에 올리지만 늦어질 수 있습니다.</p>
<p class="note">아래는 이 글의 지우기 번호입니다. 다른 기기에서 지울 때 필요합니다.</p>
<p class="voices-done__key" data-voices-key></p>
<button type="button" class="btn btn-line btn-block" data-voices-copy>번호 복사</button>
<p class="note">번호는 이 기기에도 적어 둡니다. 다만 카카오톡 속 브라우저에서는 이 기억이 지워질 수 있으니 번호를 따로 적어 두세요.</p>
</div>
<noscript><p class="note">의견을 보고 남기려면 브라우저의 스크립트가 켜져 있어야 합니다.</p></noscript>
</section>`;
}

// ---- 9. 같은 일에 쓰는 다른 도구, 바로잡기·삭제 요청 ----

/** 일감이 겹치는 다른 도구(최대 3개). 개발자용 화면에서는 더 쉬운 것을 먼저 보여 줍니다. */
function relatedTools(tool, ctx) {
  if (!tool.taskIds.length) return [];
  const mine = new Set(tool.taskIds);
  const scored = [...ctx.tools.values()]
    .filter((t) => t.slug !== tool.slug && !t.isGone && t.hasText)
    .map((t) => ({ t, overlap: t.taskIds.filter((id) => mine.has(id)).length }))
    .filter((x) => x.overlap > 0);
  const order = new Map(sortTools(scored.map((x) => x.t)).map((t, i) => [t.slug, i]));
  const easeRank = { ready: 0, prep: 1, paste: 2, unknown: 3, dev: 4 };
  scored.sort(
    (a, b) =>
      (tool.ease === 'dev' ? (easeRank[a.t.ease] ?? 3) - (easeRank[b.t.ease] ?? 3) : 0) ||
      b.overlap - a.overlap ||
      order.get(a.t.slug) - order.get(b.t.slug),
  );
  return scored.slice(0, RELATED_MAX).map((x) => x.t);
}

function relatedSection(related, ctx) {
  if (!related.length) return '';
  return html`<section class="section" id="related" aria-labelledby="related-title">
${sectionTitle('같은 일에 쓰는 다른 도구', { id: 'related-title' })}
<ul class="list">${related.map((t) => toolRow(t, { ctx, rank: false, stat: '' }))}</ul>
${easeNote({ ctx })}
</section>`;
}

function fixSection() {
  return html`<section class="section" aria-labelledby="fix-title">
${sectionTitle('틀린 곳이 있나요?', { id: 'fix-title', sub: '설명이 틀렸거나, 만든 분이 내려 달라고 하시면 알려 주세요. 확인한 뒤 고치거나 내립니다.' })}
<div class="btn-row"><a class="btn btn-line" href="/contact/">틀린 곳 알려주기</a><a class="btn btn-line" href="/contact/#takedown">삭제 요청</a></div>
</section>`;
}
