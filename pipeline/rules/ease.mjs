// 쉬운 정도 규칙입니다. RULES 는 사이트의 "판정 규칙" 화면에 그대로 실립니다.
// 규칙 번호의 앞자리는 단계입니다: E1 바로 쓸 수 있어요(후보), E2 준비물이 있어요, E3 검은 창에 명령 붙여넣기, E4 개발자용, E5 확인 중.
// 프로그램은 '바로 쓸 수 있어요'(ready)를 직접 붙이지 않습니다. 후보 표시(candidateReady)만 켜고,
// 운영자가 직접 해 본 뒤 승인한 글에 easeConfirmed 가 true 일 때만 effectiveEase 가 ready 를 돌려줍니다.
// 애매하면 더 어려운 단계나 '확인 중' 쪽으로 기웁니다.
//
// 2026-12-27 에 고친 점(실제 저장소 15개로 다듬음):
// - claude.ai 에 직접 올리는 스킬은 유료 요금제(Pro, Max, Ultra, Team, Enterprise)에서 코드 실행을 켰을 때만 됩니다
//   (공식 문서 "Agent Skills" 개요, 2026-12-27 확인). 그래서 Claude 스킬·플러그인은 후보로 올리지 않고,
//   준비물에 'claude-paid'를 붙입니다.
// - 후보는 "설치 없이 웹에서 바로 열리는 일반 도구"(E1-2)에만 켭니다. 목록·강의 같은 읽을거리도 후보가 아닙니다.
// - 그래서 E1-1(스킬 후보)과 E1-3(읽을거리 후보)은 없앴습니다. 이미 저장된 자료에 이 번호가 남아 있을 수 있어
//   번호를 다른 뜻으로 다시 쓰지 않습니다.
// - 열쇠(API 키)와 다른 서비스 계정은 '꼭 필요함'과 '일부 기능에만 필요함'을 나눕니다(needs.mjs). 설명서에 그 말이
//   나오기만 해도 필수로 적으면, 열쇠 없이도 되는 것을 방문자가 포기하기 때문입니다. 애매하면 '일부 기능' 쪽으로 적습니다.
// - AI 서비스의 열쇠 말고 로그인·구독으로도 되지만 둘 중 하나는 꼭 있어야 하는 도구에는 'ai-access'를 붙입니다.
//   이런 도구에 '일부 기능은 열쇠 필요'라고 적으면, 아무것도 없이 쓸 수 있는 것처럼 읽히기 때문입니다.
// - Claude Code(검은 창에서 쓰는 Claude) 안에서 설치하거나 쓰는 도구에는 'claude-code'를 붙입니다. Claude 유료 요금제만 있으면
//   되는 줄 알고 들어왔다가 1단계에서 막히기 때문입니다. claude.ai 화면만으로 되는 길이 있으면 붙이지 않습니다.
// - 관리하는 사람용 설명에만 나오는 열쇠와, 기능 하나에만 필요한 다른 서비스의 유료 요금제는 준비물에 적지 않습니다.

export const LEVEL_IDS = ['ready', 'prep', 'paste', 'dev', 'unknown'];

/** 규칙 묶음 이름(화면에서 나눠 보여 줄 때 씁니다). */
export const RULE_GROUPS = [
  { id: 'claude', label: 'Claude 스킬·플러그인' },
  { id: 'general', label: '일반 도구' },
  { id: 'common', label: '공통' },
];

const rule = (id, level, group, text) => Object.freeze({ id, level, group, text });

export const RULES = Object.freeze([
  rule(
    'E1-2',
    'ready',
    'general',
    "일반 도구(웹에서 바로 열림): 설치 없이 웹 주소에서 바로 열리고, 설명서가 열쇠(API 키)나 유료 요금제를 요구하지 않으면 '바로 쓸 수 있어요' 후보로 적어 둡니다. 열쇠를 말하더라도 선택 사항이라고 분명히 적혀 있으면 후보로 둡니다. 운영자가 직접 열어 핵심 기능을 써 본 뒤에만 '바로 쓸 수 있어요'가 붙고, 그 전에는 '준비물이 있어요'로 보입니다. Claude 스킬·플러그인과 목록·강의 같은 읽을거리는 후보로 올리지 않습니다.",
  ),
  rule(
    'E2-1',
    'prep',
    'claude',
    "Claude 스킬·플러그인: 설명서가 Claude 앱(claude.ai나 데스크톱 앱) 화면에서 파일을 올리거나 추가해 쓰는 방법을 안내하면 '준비물이 있어요'입니다. 저장소에서 SKILL.md 파일을 확인했고 설명서에 검은 창 명령이 하나도 없을 때도 같습니다. 검은 창은 필요 없지만 Claude 유료 요금제(Pro, Max, Ultra, Team, Enterprise)에서 코드 실행을 켜야 하므로, 준비물에 Claude 유료 요금제를 적고 '바로 쓸 수 있어요' 후보로는 올리지 않습니다.",
  ),
  rule(
    'E2-2',
    'prep',
    'general',
    "일반 도구(웹에서 바로 열림): 설치 없이 웹 주소에서 열리지만 설명서가 열쇠(API 키)나 유료 요금제를 요구하면 '준비물이 있어요'입니다. 설명서에 열쇠 이야기가 있는데 꼭 필요한지 분명하지 않을 때도 후보로 올리지 않고 이 규칙을 따릅니다.",
  ),
  rule(
    'E2-3',
    'prep',
    'general',
    "일반 도구(설치 파일): 내려받아 설치하는 파일(.exe, .msi, .dmg, .pkg, .AppImage, .deb)이 배포 파일이나 설명서 링크에 있고, 명령으로 쓰는 도구나 개발 부품이 아니면 '준비물이 있어요'입니다. PC에 프로그램을 설치해야 합니다.",
  ),
  rule(
    'E3-1',
    'paste',
    'claude',
    "Claude 스킬·플러그인: Claude Code 안에서 '/plugin marketplace add' 같은 명령으로 설치하는 플러그인이고, Claude 앱 화면에서 추가하는 방법이 설명서에 없으면 '검은 창에 명령 붙여넣기'입니다. Claude Code도 검은 창에서 쓰는 도구이기 때문입니다. 준비물에 Claude Code 설치도 적습니다.",
  ),
  rule(
    'E3-2',
    'paste',
    'claude',
    "Claude 스킬·플러그인: 스킬이지만 설명서의 설치 방법이 검은 창 명령(npx, git clone, pip·npm 설치, 설치 스크립트 등)이고 Claude 앱 화면에서 올리는 방법 안내가 없으면 '검은 창에 명령 붙여넣기'입니다. 저장소에 SKILL.md 파일이 있어도 같습니다. 그 명령이 Claude Code 안에서 쓰는 '/plugin' 명령이거나 Claude Code의 스킬 폴더에 파일을 넣는 것이면, 준비물에 Claude Code 설치도 적습니다.",
  ),
  rule(
    'E3-3',
    'paste',
    'general',
    "일반 도구(명령어): MCP 서버(AI 앱에 기능을 이어 붙이는 연결 프로그램)는 명령이나 설정 글을 붙여 넣어 등록해야 하므로 '검은 창에 명령 붙여넣기'입니다.",
  ),
  rule(
    'E3-4',
    'paste',
    'general',
    "일반 도구(명령어): 명령으로 쓰는 도구이거나, 설명서의 설치·실행 방법이 검은 창 명령(npm, pip, brew, docker, git clone 등)이고 코드를 직접 쓰지는 않으면 '검은 창에 명령 붙여넣기'입니다. 구경용 주소(데모)가 있어도 설명서가 설치 없이 쓸 수 있다고 말하지 않고 설치 명령만 안내하면 이 규칙을 따릅니다.",
  ),
  rule(
    'E4-1',
    'dev',
    'general',
    "일반 도구(개발 부품): 다른 프로그램에 넣어 쓰는 부품(라이브러리, 프레임워크, SDK 같은 개발용 묶음)이거나 코드 검사·배포 자동화 같은 개발 작업용 도구이면 '개발자용'입니다. 개발자용 꾸러미로만 나눠 주거나 원본 코드를 직접 엮어 만들어야(빌드) 하는 것도 같습니다. 에이전트용 SKILL.md 파일을 곁들였더라도 저장소의 주된 내용이 부품이나 개발 도구이면 이 규칙을 따릅니다.",
  ),
  rule(
    'E4-2',
    'dev',
    'general',
    "일반 도구(개발 부품): AI 모델 자체이거나 모델을 학습시키고 돌리는 코드이면 '개발자용'입니다.",
  ),
  rule(
    'E4-3',
    'dev',
    'common',
    "공통: 설명서의 사용법이 코드 예시(import, require 같은 줄이 든 코드)여서 코드를 직접 써야 쓸 수 있으면 '개발자용'입니다. 다만 설명서가 설치 없이 웹에서 쓰는 길이나 Claude 앱 화면에서 추가하는 길을 직접 안내하면 그 길을 먼저 봅니다.",
  ),
  rule(
    'E5-1',
    'unknown',
    'common',
    "공통: 설명서가 없거나 너무 짧아 판단할 정보가 모자라면 '확인 중'입니다.",
  ),
  rule(
    'E5-2',
    'unknown',
    'general',
    "일반 도구(읽을거리): 목록·강의·책 같은 읽을거리는 설치 단계가 없어 쉬운 정도를 자동으로 정하지 않고 '확인 중'으로 둡니다. '바로 쓸 수 있어요' 후보로도 올리지 않습니다.",
  ),
  rule(
    'E5-3',
    'unknown',
    'common',
    "공통: 신호가 엇갈리거나 어떤 종류인지 알 수 없으면 '확인 중'입니다. 예: 스킬인데 사용법이 코드 예시일 때, 설치 파일이 있는데 코드를 써야 할 때, 웹에서 열리는데 코드를 써야 할 때, 종류를 알 수 없고 명령도 없을 때. 애매하면 더 어려운 단계로 적습니다.",
  ),
]);

const result = (level, ruleIds, candidateReady = false) => ({ level, ruleIds, candidateReady });

/**
 * 신호를 보고 쉬운 정도를 정합니다. level 에 'ready' 를 넣는 일은 없습니다.
 * 후보(candidateReady)는 "설치 없이 웹에서 바로 열리고 열쇠·유료 요금제 요구가 없는 일반 도구"(E1-2)에만 켭니다.
 * @param {object} s  signals (계약 2.2절)
 * 선택인 열쇠는 단계를 더 어렵게 만들지 않습니다. 다만 선택인지 분명하지 않으면 후보로는 올리지 않습니다.
 * @param {{ readmeTooShort: boolean, setupRequired: boolean, appInstall: boolean, apiKeyUnclear: boolean }} hints
 * @returns {{ level: string, ruleIds: string[], candidateReady: boolean }}
 */
export function decideEase(s, hints) {
  if (hints.readmeTooShort) return result('unknown', ['E5-1']);

  // "열쇠 없이, 유료 결제 없이"
  const noKeyNoPay = !s.requiresApiKey && !hints.apiKeyUnclear && !s.mentionsPaidPlan;
  // 설명서에 검은 창 명령이 있는가
  const hasCommands = hints.setupRequired || s.commandBlocks > 0 || s.pipeToShell;

  switch (s.kind) {
    case 'claude-skill': {
      // 설명서가 Claude 앱 화면에서 올리거나 추가하는 길을 직접 안내하면 그 길이 가장 쉬운 길입니다.
      if (hints.appInstall) return result('prep', ['E2-1']);
      if (s.needsCoding) return result('unknown', ['E5-3']);
      if (hasCommands) return result('paste', ['E3-2']);
      // 명령이 하나도 없고 SKILL.md 를 확인했으면 파일 올리기로 쓰는 스킬로 봅니다.
      if (s.hasSkillMd) return result('prep', ['E2-1']);
      // 플러그인 파일만 있고 설명이 없으면 Claude Code 로 설치하는 것으로 봅니다(더 어려운 쪽).
      if (s.hasPluginManifest) return result('paste', ['E3-2']);
      return result('unknown', ['E5-3']);
    }
    case 'claude-plugin': {
      if (hints.appInstall) return result('prep', ['E2-1']);
      return s.needsCoding ? result('dev', ['E4-3']) : result('paste', ['E3-1']);
    }
    case 'mcp-server':
      return s.needsCoding ? result('dev', ['E4-3']) : result('paste', ['E3-3']);
    case 'desktop-app':
      return s.needsCoding ? result('unknown', ['E5-3']) : result('prep', ['E2-3']);
    case 'web-app': {
      if (s.needsCoding) return result('unknown', ['E5-3']);
      return noKeyNoPay ? result('prep', ['E1-2'], true) : result('prep', ['E2-2']);
    }
    case 'cli':
      return s.needsCoding ? result('dev', ['E4-3']) : result('paste', ['E3-4']);
    case 'library':
      return result('dev', ['E4-1']);
    case 'model':
      return result('dev', ['E4-2']);
    case 'list':
    case 'course':
      return s.needsCoding ? result('dev', ['E4-3']) : result('unknown', ['E5-2']);
    default: {
      if (s.needsCoding) return result('dev', ['E4-3']);
      if (s.commandBlocks > 0) return result('paste', ['E3-4']);
      return result('unknown', ['E5-3']);
    }
  }
}

const DEFAULT_PREREQ_ORDER = [
  'claude-account', 'claude-paid', 'claude-code', 'paid-plan', 'api-key', 'ai-access', 'api-key-optional', 'install-program', 'terminal',
  'other-account', 'other-account-optional', 'coding',
];

/**
 * 준비물 id 목록을 만듭니다. config/ease.json 에 있는 id 만, 그 순서대로 돌려줍니다.
 * - claude-paid: Claude 스킬·플러그인(유료 요금제에서 코드 실행을 켜야 함), 또는 설명서가 Claude 유료 요금제를 요구할 때
 * - claude-code: 설치·사용이 Claude Code 안의 명령(/plugin …)이거나, 스킬을 Claude Code 폴더에 넣어 쓰거나, 설명서가 Claude Code 가 필요하다고 할 때.
 *   Claude 앱 화면만으로 되는 길이나 설치 없이 웹에서 되는 길(prep)이 가장 쉬운 길이면 붙이지 않음
 * - claude-account: 무료 Claude 계정으로도 되는 것(글을 복사해 Claude 대화창에 붙여 넣어 쓰는 글 묶음)에만
 * - paid-plan: Claude가 아닌 다른 서비스의 유료 요금제를 도구 전체에 요구할 때(기능 하나에만 필요하면 붙이지 않음)
 * - api-key / other-account: 설명서가 꼭 필요하다고 하거나, 설치·실행 순서 안에 열쇠 입력·가입이 있을 때
 * - ai-access: AI 서비스의 열쇠나 로그인·구독 가운데 하나가 꼭 있어야 할 때(api-key 와도 api-key-optional 과도 함께 붙지 않음)
 * - api-key-optional / other-account-optional: 선택 사항이거나, 다른 길이 있거나, 꼭 필요한지 애매할 때(필수와 함께 붙지 않음)
 */
export function buildPrerequisites(s, hints, ease, config) {
  // 설정에 준비물 목록이 있으면 그 id 만 씁니다(빈 목록이면 아무것도 내지 않습니다). 설정이 아예 없을 때만 기본 순서를 씁니다.
  const fromConfig = Array.isArray(config?.ease?.prerequisites) ? config.ease.prerequisites.map((p) => p?.id).filter((id) => typeof id === 'string') : null;
  const order = fromConfig ?? DEFAULT_PREREQ_ORDER;

  const isClaudeExtension = s.kind === 'claude-skill' || s.kind === 'claude-plugin';
  const needsClaudePaid = isClaudeExtension || hints.claudePaid === true;

  const want = new Set();
  if (needsClaudePaid) want.add('claude-paid');
  else if (hints.claudeChatUse) want.add('claude-account');
  if (hints.claudeCode && ease.level !== 'prep') want.add('claude-code');
  if (hints.otherPaid) want.add('paid-plan');
  if (s.requiresApiKey) want.add('api-key');
  else if (hints.aiAccess) want.add('ai-access');
  else if (hints.apiKeyOptional) want.add('api-key-optional');
  if (s.kind === 'desktop-app') want.add('install-program');
  if (ease.level === 'paste' || (ease.level === 'dev' && s.commandBlocks > 0)) want.add('terminal');
  if (hints.otherAccount) want.add('other-account');
  else if (hints.otherAccountOptional) want.add('other-account-optional');
  if (ease.level === 'dev') want.add('coding');

  return order.filter((id) => want.has(id));
}

/**
 * 화면에 실제로 붙일 쉬운 정도를 돌려줍니다.
 * 후보 표시(repo.ease.candidateReady)와 승인된 글의 운영자 확인(review.easeConfirmed)이 둘 다 true 일 때만 'ready' 입니다.
 * 저장된 level 이 'ready' 여도 운영자 확인이 없으면 'prep' 으로 내립니다. 모르는 값이면 'unknown' 입니다.
 */
export function effectiveEase(repo, approvedContent) {
  const ease = repo?.ease;
  if (ease?.candidateReady === true && approvedContent?.review?.easeConfirmed === true) return 'ready';
  const level = ease?.level;
  if (level === 'ready') return 'prep';
  return LEVEL_IDS.includes(level) ? level : 'unknown';
}
