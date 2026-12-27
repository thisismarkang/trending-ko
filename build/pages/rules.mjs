// 판정 규칙(/rules/): 쉬운 정도 딱지를 어떻게 붙이는지 번호와 함께 그대로 보여 줍니다.
// - 규칙 글은 pipeline/rules/index.mjs 의 RULES 를 그대로 씁니다(여기서 고쳐 쓰지 않습니다).
//   그 파일이 아직 없거나 불러오지 못하면 "규칙을 준비하고 있습니다"를 보여 줍니다.
// - 머리 글과 검색 여부는 content/pages/rules.md 가 정합니다(status: confirmed 일 때만 indexable).
import path from 'node:path';
import { page } from '../lib/layout.mjs';
import { EASE_IDS } from '../lib/data.mjs';
import { html, easeBadge, easeNote, sectionTitle, emptyState, num } from '../components/index.mjs';
import { PROSE_CSS, contentDir, readDoc, isConfirmed, updatedOf, renderBody, metaLine, seeAlso, warn } from './static.mjs';

const RULE_ID_RE = /^[A-Za-z][A-Za-z0-9-]{0,19}$/;
const TITLE = '판정 규칙';
const DESCRIPTION = '쉬운 정도 딱지와 준비물 딱지를 어떻게 붙이는지, 규칙을 번호와 함께 그대로 적어 둡니다.';

/** 준비물 딱지의 뜻(딱지 글자는 config/ease.json 의 것을 그대로 씁니다). 딱지를 더하면 여기에도 뜻을 적습니다(시험이 확인합니다). */
export const PREREQ_MEANING = {
  'claude-account': 'Claude에 가입해 로그인해야 쓸 수 있습니다. 가입은 무료로 할 수 있습니다. 다만 그 도구에 필요한 기능까지 무료인지는 요금제에 따라 다를 수 있습니다.',
  'claude-paid':
    'Claude의 유료 요금제가 있어야 합니다. Claude에 스킬을 올리려면 유료 요금제에서 코드 실행을 켜야 합니다(2026년 12월 27일 Claude의 안내에서 확인). 그래서 Claude 스킬이나 플러그인이면 설명서에 적혀 있지 않아도 붙이고, 그 밖의 도구는 설명서가 요구할 때 붙입니다. 조건은 바뀔 수 있으니 쓰기 전에 Claude의 안내를 확인하세요.',
  'claude-code':
    'Claude Code(클로드 코드)는 검은 창에서 쓰는 Claude입니다. 채팅 화면과는 따로 설치해야 합니다. 설명서가 Claude Code 안에서 설치하거나 쓰라고 하면 붙입니다. Claude Code를 설치하는 시간은 "따라 하기"의 시간에 들어 있지 않습니다.',
  'paid-plan': 'Claude가 아닌 다른 서비스의 이야기입니다. 설명서가 돈을 내는 요금제를 요구하거나 말하고 있습니다. 어느 요금제인지는 도구 화면의 설명을 보세요.',
  'api-key': '설명서가 열쇠(API 키)를 넣으라고 합니다. 열쇠로 쓰는 것은 대개 쓴 만큼 돈을 냅니다.',
  'api-key-optional':
    '열쇠(API 키)가 없어도 쓸 수 있는 부분이 있지만, 일부 기능에는 열쇠가 필요합니다. 설명서에서 열쇠가 꼭 필요한지 뚜렷하지 않을 때에도 붙입니다.',
  'ai-access':
    '이 도구는 AI 서비스에 일을 맡깁니다. 그 AI 서비스의 열쇠(API 키)를 넣거나 계정으로 로그인하거나, 둘 중 하나는 해야 합니다. 어느 쪽이든 돈이 들 수 있습니다.',
  'install-program': '파일을 내려받아 PC에 설치해야 합니다. 회사 PC라면 회사 규정을 먼저 확인하세요.',
  terminal: '설명서의 명령을 복사해 검은 창(터미널)에 붙여 넣어야 합니다.',
  'other-account': 'Claude가 아닌 다른 서비스에 가입해 있어야 합니다.',
  'other-account-optional':
    '다른 서비스에 가입하지 않아도 쓸 수 있는 부분이 있지만, 일부 기능에는 가입이 필요합니다. 설명서에서 가입이 꼭 필요한지 뚜렷하지 않을 때에도 붙입니다.',
  coding: '코드를 직접 써야 쓸 수 있습니다.',
};
/** 뜻을 아직 적지 않은 딱지에 쓰는 글. 무엇을 보고 붙였는지 단정하지 않습니다. */
const PREREQ_FALLBACK = '판정 규칙에 따라 붙인 준비물입니다. 자세한 것은 도구 화면의 설명과 원문을 보세요.';

function cleanRules(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((r) => r && typeof r.id === 'string' && RULE_ID_RE.test(r.id) && typeof r.text === 'string' && r.text.trim())
    .map((r) => ({ id: r.id, level: EASE_IDS.includes(r.level) ? r.level : '', text: r.text.trim() }));
}

function cleanChecks(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((c) => c && typeof c.text === 'string' && c.text.trim()).map((c) => ({ text: c.text.trim() }));
}

/**
 * 판정 규칙 모듈에서 공개할 글을 읽습니다. 없거나 불러오지 못하면 빈 목록입니다.
 * @returns {Promise<{ rules: { id, level, text }[], checks: { text }[] }>}
 */
export async function loadRules() {
  try {
    const mod = await import('../../pipeline/rules/index.mjs');
    return { rules: cleanRules(mod.RULES), checks: cleanChecks(mod.CHECK_INFO) };
  } catch {
    return { rules: [], checks: [] };
  }
}

// ---- 1. 다섯 단계 ----
function levelsSection(ctx) {
  const levels = Array.isArray(ctx.config.ease?.levels) ? ctx.config.ease.levels : [];
  return html`<section class="section" aria-labelledby="levels-title">
${sectionTitle('쉬운 정도 다섯 단계', { id: 'levels-title', sub: '쓰기 시작하기까지 얼마나 손이 가는지를 나타냅니다.' })}
<div class="ease-explain">${levels.map(
    (level) => html`<div class="ease-explain__row">${easeBadge(level.id, { ctx })}<p>${level.meaning}</p></div>`,
  )}</div>
${easeNote({ ctx })}
</section>`;
}

// ---- 2. '바로 쓸 수 있어요'는 직접 해 본 뒤에만 ----
function readySection(ctx) {
  const ready = ctx.config.easeById?.ready?.label || '바로 쓸 수 있어요';
  const prep = ctx.config.easeById?.prep?.label || '준비물이 있어요';
  const unknown = ctx.config.easeById?.unknown?.label || '확인 중';
  return html`<section class="section" aria-labelledby="ready-title">
${sectionTitle(`'${ready}'는 직접 해 본 뒤에만 붙습니다`, { id: 'ready-title' })}
<div class="callout stack">
<p>프로그램은 '${ready}'를 스스로 붙이지 않습니다. 규칙에 맞는 것을 <b>후보</b>로 적어 둘 뿐입니다.</p>
<p>운영자가 직접 올려 보거나 열어 본 뒤에만 이 딱지가 붙습니다. 그 전에는 '${prep}'나 '${unknown}'으로 보입니다.</p>
</div>
</section>`;
}

// ---- 3. 규칙 목록 ----
function ruleRow(rule) {
  return html`<li class="row rule" id="rule-${rule.id}"><span class="rule__id">${rule.id}</span><span class="rule__text">${rule.text}</span></li>`;
}

function rulesSection(ctx, rules) {
  if (!rules.length) {
    return html`<section class="section" id="rules" aria-labelledby="rules-title">
${sectionTitle('규칙', { id: 'rules-title' })}
${emptyState('규칙을 준비하고 있습니다.')}
</section>`;
  }
  const groups = EASE_IDS.map((id) => ({ id, rules: rules.filter((r) => r.level === id) })).filter((g) => g.rules.length);
  const rest = rules.filter((r) => !r.level);
  return html`<section class="section" id="rules" aria-labelledby="rules-title">
${sectionTitle('규칙', { id: 'rules-title', count: num(rules.length), sub: '프로그램에 들어 있는 규칙 글 그대로입니다. 번호 순서대로 적었습니다.' })}
${groups.map(
  (g) => html`<div class="rule-group">
<h3 class="rule-group__title">${easeBadge(g.id, { ctx })}<span class="rule-group__count">규칙 ${num(g.rules.length)}개</span></h3>
<ul class="list rule-list">${g.rules.map(ruleRow)}</ul>
</div>`,
)}${
    rest.length
      ? html`<div class="rule-group">
<h3 class="rule-group__title">그 밖의 규칙</h3>
<ul class="list rule-list">${rest.map(ruleRow)}</ul>
</div>`
      : ''
  }
</section>`;
}

// ---- 4. 준비물 딱지의 뜻 ----
function prereqSection(ctx) {
  const list = Array.isArray(ctx.config.ease?.prerequisites) ? ctx.config.ease.prerequisites : [];
  if (!list.length) return '';
  return html`<section class="section" aria-labelledby="prereq-title">
${sectionTitle('준비물 딱지의 뜻', { id: 'prereq-title', sub: '쉬운 정도 딱지 아래에 붙는 작은 딱지입니다. 설명서와 저장소의 파일을 보고, 정해 둔 규칙대로 붙입니다.' })}
<dl class="kv">${list.map(
    (p) => html`<div><dt><span class="tag">${p.label}</span></dt><dd>${Object.hasOwn(PREREQ_MEANING, p.id) ? PREREQ_MEANING[p.id] : PREREQ_FALLBACK}</dd></div>`,
  )}</dl>
<p class="note">'PC 필요'와 '휴대폰으로도 됨'은 "따라 하기"를 어디에서 하는지에 따라 붙습니다. 낱말이 낯설면 <a href="/guide/">처음이세요? 안내</a>를 보세요.</p>
</section>`;
}

// ---- 5. "쓰기 전에 확인"에 적는 것 ----
function checksSection(checks) {
  if (!checks.length) return '';
  return html`<section class="section" aria-labelledby="checks-title">
${sectionTitle('"쓰기 전에 확인"에 적는 것', { id: 'checks-title', sub: '아래에 해당하면 도구 화면에 그 사실을 적습니다.' })}
<ul class="list rule-list">${checks.map((c) => html`<li class="row rule"><span class="rule__text">${c.text}</span></li>`)}</ul>
<p class="note">확인할 점이 하나도 적혀 있지 않아도, 써도 괜찮다는 뜻은 아닙니다. 프로그램이 찾지 못한 것이 있을 수 있습니다.</p>
</section>`;
}

// ---- 6. 틀린 판정을 알려 주는 길 ----
function reportSection() {
  return html`<section class="section" aria-labelledby="report-title">
${sectionTitle('틀린 판정을 보셨나요?', { id: 'report-title' })}
<p>규칙은 글자를 찾아 판단하므로 틀릴 수 있습니다. 어느 도구의 어떤 딱지가 틀렸는지 알려 주시면 확인하고 고칩니다. 규칙 번호를 함께 적어 주시면 더 빨리 찾습니다.</p>
<div class="btn-row"><a class="btn btn-primary" href="/contact/">틀린 판정 알려 주기</a></div>
</section>`;
}

/**
 * 판정 규칙 화면을 만듭니다.
 * @param {object} ctx
 * @param {{ rules?: object[] | null, checks?: object[] | null }} [opt]  시험용. 주면 판정 규칙 모듈 대신 이 값을 씁니다(null 이면 "없음").
 */
export async function pages(ctx, opt = {}) {
  const loaded = 'rules' in opt ? { rules: cleanRules(opt.rules), checks: cleanChecks(opt.checks) } : await loadRules();
  if (!loaded.rules.length) warn(ctx, '판정 규칙(pipeline/rules/index.mjs 의 RULES)을 읽지 못해 /rules/ 화면에 "규칙을 준비하고 있습니다"를 보여 줍니다.');

  const doc = readDoc(path.join(contentDir(ctx, 'pages'), 'rules.md'));
  const title = doc?.meta?.title || TITLE;
  const description = doc?.meta?.description || DESCRIPTION;
  // 규칙 글이 실려 있고, 운영자가 이 화면을 확인했을 때만 검색에 엽니다.
  const indexable = isConfirmed(doc) && loaded.rules.length > 0;
  const intro = doc?.body ? renderBody(doc.body, { ctx, source: 'content/pages/rules.md' }) : '';

  const main = html`<div class="page-head">
<h1 class="page-title">${title}</h1>
<p class="lead">${description}</p>
${metaLine(doc)}
</div>
${intro ? html`<div class="prose doc-body doc-intro">\n${intro}\n</div>` : ''}
${levelsSection(ctx)}
${readySection(ctx)}
${rulesSection(ctx, loaded.rules)}
${prereqSection(ctx)}
${checksSection(loaded.checks)}
${reportSection()}
${seeAlso('/rules/')}`;

  return [
    {
      path: '/rules/',
      html: page({ ctx, title, description, path: '/rules/', indexable, activeTab: 'rules', main, styles: [PROSE_CSS] }),
      indexable,
      lastmod: updatedOf(doc),
    },
  ];
}
