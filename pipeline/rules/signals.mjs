// 저장소 사실과 설명서 글자에서 "신호"를 뽑습니다(계약 2.2절의 signals).
// 글자 찾기만 하는 순수 함수입니다. 인터넷도 파일도 쓰지 않습니다.
// 저장소 이름·설명·주제어·설명서는 모두 믿을 수 없는 글이라, 모양만 보고 지시로 받아들이지 않습니다.
// 규칙은 일반적인 신호로만 씁니다. 특정 저장소 이름을 여기에 적지 않습니다.

import { detectAccountNeed, detectApiKeyNeed, readUnits } from './needs.mjs';
import { CODE_LANGS, SHELL_LANGS, commandRegions, hasPipeToShell, parseHttpUrl } from './readme.mjs';

/** 설명서가 이 글자 수보다 짧으면 "정보가 모자람"으로 봅니다. */
export const MIN_README_CHARS = 200;

/** 실행되는 파일은 이 개수까지만 적습니다. */
export const MAX_EXECUTABLE_FILES = 20;

const INSTALLER_EXTS = ['exe', 'msi', 'dmg', 'pkg', 'appimage', 'deb'];
const INSTALLER_RE = /\.(exe|msi|dmg|pkg|appimage|deb)$/i;

const EXEC_BINARY = new Set(['exe', 'msi', 'dmg', 'pkg', 'appimage', 'deb', 'rpm', 'apk', 'jar', 'dll', 'so', 'dylib', 'bin']);
const EXEC_SHELL = new Set(['sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1', 'bat', 'cmd', 'command', 'vbs']);
const EXEC_SCRIPT = new Set(['py', 'pyw', 'js', 'mjs', 'cjs', 'ts', 'rb', 'pl', 'php', 'lua']);

const SKILL_TOPICS = new Set([
  'claude-skills', 'agent-skills', 'skill-md', 'claude-skill', 'agent-skill', 'claude-code-skills', 'claude-code-skill',
]);
const PLUGIN_TOPICS = new Set(['claude-plugin', 'claude-plugins', 'claude-code-plugin', 'claude-code-plugins']);
const MCP_TOPICS = new Set(['mcp-server', 'mcp-servers', 'model-context-protocol-server', 'model-context-protocol-servers']);
const LIST_TOPICS = new Set(['awesome', 'awesome-list', 'awesome-lists', 'curated-list', 'lists']);
const COURSE_TOPICS = new Set([
  'course', 'courses', 'tutorial', 'tutorials', 'book', 'books', 'ebook', 'textbook', 'curriculum', 'bootcamp', 'mooc',
  'lecture-notes', 'learning-resources', 'roadmap', 'interview', 'interview-questions', 'cheatsheet', 'cookbook',
]);
const CLI_TOPICS = new Set(['cli', 'cli-tool', 'cli-app', 'command-line', 'command-line-tool', 'terminal', 'tui']);
const PART_TOPICS = new Set([
  'sdk', 'library', 'framework', 'api-client', 'api-wrapper', 'python-library', 'npm-package', 'react-components',
  'component-library', 'ui-components', 'design-system', 'boilerplate', 'starter-kit', 'orm',
]);
const DEVTOOL_TOPICS = new Set([
  'devtools', 'developer-tools', 'compiler', 'linter', 'github-action', 'github-actions', 'vscode-extension',
  'neovim-plugin', 'vim-plugin', 'eslint-plugin', 'vite-plugin', 'webpack-plugin', 'kubernetes', 'devops', 'llmops',
  'code-review', 'ci-cd',
]);
const MODEL_TOPICS = new Set([
  'pretrained-models', 'foundation-model', 'foundation-models', 'language-model', 'large-language-models',
  'diffusion-models', 'model-weights',
]);

// 저장소 한 줄 설명에 나오면 "다른 프로그램에 넣어 쓰는 부품"으로 보는 말
const PART_WORDS =
  /\b(?:sdk|framework|librar(?:y|ies)|bindings?|boilerplate|starter[- ]kit|scaffold(?:ing)?|middleware|orm|api (?:client|wrapper)|typed api|design system|ui components?|component library|react components?|open standard|specification)\b/i;

// 저장소 한 줄 설명에 나오면 "개발 작업용 도구"로 보는 말
const DEVTOOL_WORDS =
  /\b(?:compiler|transpiler|interpreter|linter|formatter|debugger|bundler|rest api|graphql|grpc|kubernetes|k8s|devops|ci\/cd|code review|code generation|coding agents?|coding assistants?|vs ?code|neovim|developer tools?|dev ?tools?|for developers|llm (?:apps?|applications?)|ai agent applications?|agent(?:ic)? framework|runtime|query engine|parser|kernel|firmware|microservices?|reverse engineer)\b/i;

const MODEL_WORDS =
  /\b(?:pre-?trained|foundation|language|diffusion|speech|vision|embedding|multimodal|tts|asr)\s+models?\b|\bmodel weights\b|\bcheckpoints?\b|\b(?:inference|training) code\b|\bofficial (?:pytorch |code )?implementation\b/i;
const WEIGHTS_WORDS = /huggingface\.co\/|\bmodel weights\b|\bcheckpoints?\b|\bpre-?trained\b|\bsafetensors\b|\bgguf\b/i;

const CLI_WORDS_EXACT = /\bCLI\b|\bTUI\b/;
const CLI_WORDS_ANY_CASE = /\bcommand[- ]line\b|\bterminal\b/i;

const LIST_NAME = /(?:^|[-_.])awesome(?:[-_.]|$)/i;
const LIST_WORDS = /\bcurated (?:list|collection)\b|\bawesome list\b|\blist of awesome\b/i;

const COURSE_NAME =
  /(?:^|[-_.])(?:courses?|tutorials?|book|ebook|handbook|roadmap|bootcamp|lessons?|curriculum|101|interview|cheatsheets?|cookbook)(?:[-_.]|$)|for-beginners|from-scratch/i;
const COURSE_WORDS =
  /\b(?:courses?|curriculum|lessons|textbook|e-?book|book|handbook|roadmap|bootcamp|lecture notes|study guide|interview questions|cheat ?sheets?|tutorials)\b|\b\d+\s+(?:lessons|days|weeks)\b|教程|课程|面试|강의|교재/i;

// 링크 글자에 나오면 "웹에서 열어 볼 수 있는 주소"로 보는 말
const DEMO_LINK_WORDS =
  /\b(?:live\s+|online\s+)?demo\b|\bplayground\b|\btry\s+it\b|\btry\s+(?:online|now)\b|\bweb\s?app\b|\bopen\s+in\s+(?:your\s+)?browser\b|\blaunch\s+app\b|\bonline\s+version\b|데모|체험/i;
const DEMO_LINK_SKIP = /video|gif|screenshot|youtube|colab|notebook|영상/i;
// 설명서 본문에 이 말이 있어야 홈페이지 주소를 "웹에서 열리는 주소"로 봅니다.
const DEMO_PHRASES =
  /\blive demo\b|\bonline demo\b|\bplayground\b|\btry it (?:online|now|out|in your browser)\b|\bhosted version\b|\bweb version\b|\bno install(?:ation)?\b|\bin your browser\b|데모|설치 없이/i;
const NOT_DEMO_HOSTS =
  /(?:^|\.)(?:github\.com|githubusercontent\.com|youtube\.com|youtu\.be|vimeo\.com|loom\.com|bilibili\.com|npmjs\.com|pypi\.org|crates\.io|pkg\.go\.dev|docs\.rs|readthedocs\.io|gitbook\.io|discord\.gg|discord\.com|twitter\.com|x\.com|t\.me|linkedin\.com|medium\.com|arxiv\.org|colab\.research\.google\.com|shields\.io|badgen\.net|opencollective\.com|patreon\.com|ko-fi\.com|buymeacoffee\.com|asciinema\.org|imgur\.com|giphy\.com|streamable\.com|drive\.google\.com|dropbox\.com|reddit\.com|ycombinator\.com|producthunt\.com)$/i;
const MEDIA_EXT = /\.(?:gif|png|jpe?g|webp|svg|mp4|mov|webm|pdf|zip)$/i;

// 설명서가 "설치 없이 웹에서 쓸 수 있다"고 직접 말하는 모양.
// '데모' 링크만으로는 모자랍니다. 데모는 결과물을 구경만 시켜 주는 주소일 때가 많기 때문입니다.
// 'open http://localhost:3000 in your browser' 처럼 내 PC에 띄운 화면을 여는 말은 넣지 않습니다.
const WEB_USE_STATED = new RegExp(
  [
    String.raw`\btry\s+(?:it\s+|[\w.-]{1,30}\s+)?online\b`,
    String.raw`\b(?:try|use)\s+(?:it\s+|[\w.-]{1,30}\s+)?(?:right\s+|directly\s+|straight\s+)?in\s+(?:your|the)\s+(?:web\s+)?browser\b`,
    String.raw`\b(?:in\s+(?:your|the)\s+(?:web\s+)?browser|online|on\s+the\s+web)\b[^.\n]{0,80}\b(?:without\s+(?:any\s+)?install(?:ing|ation)|no\s+install(?:ation)?|nothing\s+to\s+install)\b`,
    String.raw`\b(?:without\s+(?:any\s+)?install(?:ing|ation)|no\s+install(?:ation)?(?:\s+(?:is\s+)?(?:required|needed))?|nothing\s+to\s+install)\b[^.\n]{0,80}\b(?:in\s+(?:your|the)\s+(?:web\s+)?browser|online|on\s+the\s+web)\b`,
    String.raw`\b(?:hosted|online|web)\s+version\b`,
    '설치\\s*없이',
    '브라우저에서\\s*바로',
  ].join('|'),
  'i',
);

// 코드를 직접 쓰는 예시에 나오는 줄 모양(import, require, #include 등)
const IMPORT_LINE =
  /^[ \t]*(?:from[ \t]+[\w.]+[ \t]+import[ \t]+\S|import[ \t]+[\w.{*"'@]|(?:const|let|var)[ \t]+[\w{} \t,:$]{1,120}=[ \t]*(?:await[ \t]+)?(?:require|import)\(|#include[ \t]*[<"]|use[ \t]+[\w:]{1,200}(?:::|;)|using[ \t]+[\w.]{1,200};|package[ \t]+main\b|require[ \t]+['"]|<\?php)/m;

// 내 프로젝트에 부품을 더하는 명령
const PKG_ADD = [
  /^(?:pip3?|poetry|pdm)\s+(?:install|add)\b/i,
  /^uv\s+(?:pip\s+install|add)\b/i,
  /^(?:npm|pnpm|bun)\s+(?:install|i|add)\s+(?!-g\b|--global\b)[^-\s]/i,
  /^yarn\s+add\b/i,
  /^cargo\s+add\b/i,
  /^go\s+get\b/i,
  /^composer\s+require\b/i,
  /^gem\s+install\b/i,
  /^dotnet\s+add\b/i,
];

// 따로 깔아야 하는 것이 있음을 보여 주는 명령(프로그램 설치)
const SETUP_COMMANDS = [
  /^(?:pip3?|pipx|poetry|pdm|conda|mamba)\s+(?:install|add|sync|create)\b/i,
  /^python3?\s+-m\s+pip\s+install\b/i,
  /^uv\s+(?:pip\s+install|sync|add|tool\s+install)\b/i,
  /^(?:npm|pnpm|bun)\s+(?:install|i|ci|add)\b/i,
  /^yarn(?:$|\s+(?:install|add|global)\b)/i,
  /^(?:brew|apt|apt-get|dnf|yum|winget|scoop|choco|cargo|go)\s+install\b/i,
  /^pacman\s+-S/i,
  /^docker(?:-compose)?\s+\S/i,
  /^make(?:$|\s)/i,
  /^(?:bash|sh|zsh|pwsh|powershell)\s+(?:-\w+\s+)*\S*(?:install|setup)\S*/i,
  /^\.{1,2}\/\S*(?:install|setup)\S*/i,
  /^python3?\s+\S*(?:install|setup)\S*\.py\b/i,
];
// npx 로 받아 실행하는 것 가운데 스킬 파일을 옮겨 놓기만 하는 도구는 프로그램 설치로 치지 않습니다.
const RUNNER_COMMAND = /^(?:npx|pnpx|bunx|uvx)\s+\S/i;

// 명령으로 받아 쓰는 프로그램임을 보여 주는 명령
// (docker 로 띄우는 것은 웹 서비스일 때가 많아 여기에 넣지 않습니다. 종류는 '모름'으로 두고 단계만 검은 창으로 적습니다.)
const CLI_RUN_COMMANDS = [
  /^(?:npx|pnpx|bunx|uvx|pipx)\s+\S/i,
  /^(?:npm|pnpm|bun)\s+(?:install|i|add)\s+(?:-g|--global)\b/i,
  /^yarn\s+global\s+add\b/i,
  /^(?:cargo|go)\s+install\b/i,
  /^brew\s+install\s+(?!--cask\b)\S/i,
  /^uv\s+(?:tool\s+install|run)\s+\S/i,
];

// 개발자용 꾸러미 저장소 주소(이런 곳에 올라 있으면 다른 프로그램에 넣어 쓰는 부품입니다).
// PyPI·npm 은 명령으로 쓰는 도구도 올라오므로 넣지 않습니다.
const DEV_PACKAGE_HOSTS =
  /(?:^|\.)(?:nuget\.org|mvnrepository\.com|search\.maven\.org|central\.sonatype\.com|javadoc\.io|jitpack\.io|pkg\.go\.dev|docs\.rs|pub\.dev|hex\.pm|packagist\.org|cocoapods\.org)$/i;
// 배포 파일 가운데 개발자용 꾸러미 형식
const DEV_PACKAGE_ASSET = /\.(?:nupkg|snupkg|aar|gem|crate)$|-(?:sources|javadoc)\.jar$/i;
// 설명서가 "원본 코드를 직접 엮어 만들라(빌드)"고 안내하는 모양
const BUILD_FROM_SOURCE = /\bbuild(?:ing|s)?\s+(?:\S+\s+)?from\s+source\b/i;
const BUILD_SYSTEM_WORDS = /\b(?:cmake|bazel|gradle|maven|meson|ninja|autotools|msbuild|visual studio|xcode)\b/i;

const str = (v) => (typeof v === 'string' ? v : '');

function cleanPath(p) {
  return str(p).replace(/\\/g, '/').replace(/^\.?\/+/, '').trim();
}

function extOf(name) {
  const base = name.split('/').pop() || '';
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i + 1).toLowerCase() : '';
}

const dirOf = (p) => p.split('/').slice(0, -1).join('/');

// ---- 유료 요금제 ----
// 요금제 이름이나 '구독'이라는 낱말이 나온다고 켜지 않습니다. 같은 문장 안에 "필요하다"는 말이 있을 때만 켭니다.
// (뉴스레터 구독, 요금제 소개, "구독 로그인이 아니라 …" 같은 문장에 속지 않기 위해서입니다.)

const NAMED_PLAN =
  /\b[Cc]laude(?:\.ai)?\s+(?:Pro|Max|Ultra|Team|Enterprise)\b|\bChatGPT\s+(?:Plus|Pro|Team|Enterprise)\b|\b(?:Copilot|Cursor|Gemini)\s+(?:Pro|Business|Advanced|Ultra)\b/g;
// 'the team plans to …' 같은 보통 문장에 속지 않게, Pro·Max·Team 은 첫 글자가 대문자일 때만 요금제 이름으로 봅니다.
const QUALIFIED_PLAN =
  /\b(?:[Pp]aid|[Pp]remium|Pro|Max|Team|[Ee]nterprise)\s+(?:[A-Za-z]{2,20}\s+)?(?:[Pp]lans?|[Tt]iers?|[Ss]ubscriptions?|[Aa]ccounts?)\b/g;
const BARE_SUBSCRIPTION = /\bsubscriptions?\b/gi;
const KOREAN_PAID = /유료\s*(?:요금제|플랜|구독)|구독이?\s*필요/g;
const PAID_NEED =
  /\b(?:requires?|required|needs?|needed|must have|only (?:available|works?|supported)|available (?:on|for|to|with|in)|works? (?:on|with)|included (?:in|with))\b/i;
const PAID_NEGATION = /\b(?:no|not|never|without)\b|n['’]t\b/i;
const NOT_A_PLAN_BEFORE = /\b(?:rss|feeds?|newsletter|email|e-mail|mailing|topic|event|webhook|channel|podcast|youtube|push)\s+$/i;
const MAX_PLAN_MENTIONS = 300;
const SENTENCE_END = /[.!?\n|]/;

/** 낱말이 든 문장(앞뒤 220자 안에서 마침표·줄바꿈·표 칸 구분까지)을 잘라 옵니다. */
function sentenceAround(text, start, end) {
  let from = Math.max(0, start - 220);
  for (let i = start - 1; i >= from; i -= 1) {
    if (SENTENCE_END.test(text[i])) {
      from = i + 1;
      break;
    }
  }
  let to = Math.min(text.length, end + 220);
  for (let i = end; i < to; i += 1) {
    if (SENTENCE_END.test(text[i])) {
      to = i;
      break;
    }
  }
  return { sentence: text.slice(from, to), before: text.slice(from, start) };
}

// "이 도구를 쓰려면"처럼 도구 전체를 가리키는 임자말. 이 밖의 이름이 "필요하다"의 임자이면 그 기능에만 필요한 것으로 봅니다.
const WHOLE_TOOL =
  /^(?:you|it|this|that|they|we|i|which|there|users?|everyone|(?:the |this |your |our |an? )*(?:app|tool|project|skills?|plugin|server|action|extension|program|software|bot|package|library|repo(?:sitory)?|service|setup|install(?:ation)?|account)s?|(?:running|using|installing) .*)$/i;
const PART_WORDS_PAID = /\b(?:features?|modes?|integrations?|extras?|add-?ons?)\b|기능/i;

/**
 * 유료 요금제가 기능 하나에만 필요하다는 문장인지 봅니다. 예: "Smart Search needs an Enterprise plan".
 * 임자말이 없거나(“Requires …”) 도구 전체를 가리키면 아닙니다. toolName 은 저장소 이름입니다.
 */
function isPartOnly(sentence, before, toolName) {
  if (PART_WORDS_PAID.test(sentence)) return true;
  const clause = before.split(/[,;:()]|\b(?:and|but|while|so|because|if|when)\b/i).pop() ?? '';
  const m = /^(.*?)\s*\b(?:(?:is|are|also|still|only|currently|now|will|does|do)\s+)*(?:needs?|requires?|available|works?|supported|included|must have)\b/i.exec(clause);
  const subject = (m ? m[1] : '').replace(/^[\s\W\d]+/, '').trim();
  if (!subject || WHOLE_TOOL.test(subject)) return false;
  const squash = (v) => String(v || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const tool = squash(toolName);
  return !(tool.length >= 3 && (squash(subject).includes(tool) || tool.includes(squash(subject))));
}

/**
 * 유료 요금제가 필요하다는 말을 찾아, Claude 요금제인지 다른 서비스 요금제인지 나눠 돌려줍니다.
 * otherWhole 은 다른 서비스의 요금제가 기능 하나가 아니라 도구 전체에 필요할 때만 true 입니다(준비물에는 이때만 적습니다).
 * @returns {{ claude: boolean, other: boolean, otherWhole: boolean }}
 */
export function detectPaidPlans(text, { toolName = '' } = {}) {
  const t = String(text || '')
    .replace(/\b(?:no|without)\s+(?:(?:an?|any|paid|monthly)\s+){0,2}(?:subscriptions?|paid plans?)\b(?:\s+(?:is\s+)?(?:required|needed))?/gi, ' ')
    .replace(/\b(?:subscriptions?|paid plans?)\s+(?:is|are)\s+(?:not|n['’]t)\s+(?:required|needed)\b/gi, ' ');
  const found = { claude: false, other: false, otherWhole: false };
  const mark = (sentence, before) => {
    if (/claude|anthropic/i.test(sentence)) found.claude = true;
    else {
      found.other = true;
      if (!isPartOnly(sentence, before, toolName)) found.otherWhole = true;
    }
  };

  const scan = (re, { bare = false, needsNeedWord = true } = {}) => {
    let seen = 0;
    for (const m of t.matchAll(re)) {
      seen += 1;
      if (seen > MAX_PLAN_MENTIONS || (found.claude && found.otherWhole)) break;
      const { sentence, before } = sentenceAround(t, m.index, m.index + m[0].length);
      if (!needsNeedWord) {
        mark(sentence, '');
        continue;
      }
      if (PAID_NEGATION.test(before.slice(-60))) continue;
      if (bare) {
        // '구독' 한 낱말은 바로 곁(앞뒤 60자)에 "필요하다"는 말이 있을 때만 봅니다.
        if (NOT_A_PLAN_BEFORE.test(before)) continue;
        const near = t.slice(Math.max(0, m.index - 60), m.index + m[0].length + 60);
        if (!PAID_NEED.test(near) || !PAID_NEED.test(sentence)) continue;
      } else if (!PAID_NEED.test(sentence)) {
        continue;
      }
      mark(sentence, before);
    }
  };

  scan(NAMED_PLAN);
  scan(QUALIFIED_PLAN);
  scan(BARE_SUBSCRIPTION, { bare: true });
  scan(KOREAN_PAID, { needsNeedWord: false });
  return found;
}

/** 유료 요금제가 필요하다고 말하는지 봅니다(어느 서비스든). "구독이 필요 없다"는 말은 먼저 지웁니다. */
export function detectMentionsPaidPlan(text) {
  const found = detectPaidPlans(text);
  return found.claude || found.other;
}

/** 배포 파일 이름과 설명서 속 주소에서 설치 파일 종류를 찾습니다. */
function detectInstallers(assets, parsed) {
  const found = new Set();
  for (const a of assets) {
    const m = INSTALLER_RE.exec(a.trim());
    if (m) found.add(m[1].toLowerCase());
  }
  const candidates = [...parsed.urls, ...parsed.links.filter((l) => !l.image).map((l) => l.url)];
  for (const c of candidates) {
    const u = parseHttpUrl(c);
    const pathname = u ? u.pathname : c.split(/[?#]/)[0];
    const m = INSTALLER_RE.exec(pathname);
    if (m) found.add(m[1].toLowerCase());
  }
  return INSTALLER_EXTS.filter((e) => found.has(e));
}

/**
 * 저장소 파일 목록에서 실행되는 파일(프로그램, 스크립트)을 모두 찾아 정해진 순서로 돌려줍니다.
 * 순서: 프로그램 → 셸 스크립트 → 그 밖의 스크립트. 같은 종류 안에서는 숨김 폴더(.으로 시작)의 것을 뒤에 두고 이름순입니다.
 */
function findRunnableFiles(paths) {
  const rank = (p) => {
    if (/\.d\.ts$/i.test(p)) return -1;
    const e = extOf(p);
    if (EXEC_BINARY.has(e)) return 0;
    if (EXEC_SHELL.has(e)) return 1;
    if (EXEC_SCRIPT.has(e)) return 2;
    return -1;
  };
  const hidden = (p) => (p.split('/').slice(0, -1).some((seg) => seg.startsWith('.')) ? 1 : 0);
  return [...new Set(paths)]
    .map((p) => ({ p, r: rank(p), h: hidden(p) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.h - b.h || (a.p < b.p ? -1 : a.p > b.p ? 1 : 0))
    .map((x) => x.p);
}

/**
 * "쓰는 사람이 실행하게 되는 파일"만 고릅니다. 소프트웨어 저장소에 스크립트가 있는 것은 당연하므로 전부 적지 않습니다.
 * - Claude 스킬·플러그인: 스킬 폴더(SKILL.md 가 있는 폴더)나 플러그인 폴더 안의 스크립트·프로그램.
 *   쓰는 동안 Claude가 이 파일을 실행할 수 있기 때문입니다.
 * - 개발 부품·AI 모델: 적지 않습니다.
 * - 그 밖: 저장소에 들어 있는 설치 파일(.exe, .msi, .dmg 등)만 적습니다.
 */
function pickExecutableFiles({ kind, paths, skillMdPaths, pluginRootDirs }) {
  const all = findRunnableFiles(paths);
  if (kind === 'claude-skill' || kind === 'claude-plugin') {
    const skillDirs = skillMdPaths.map(dirOf);
    const inside = (dirs) => all.filter((p) => dirs.some((d) => d === '' || p.startsWith(`${d}/`)));
    // 스킬 폴더 안의 것을 먼저 봅니다. 없으면 저장소 맨 위가 스킬·플러그인인 경우까지 넓혀 봅니다.
    let found = inside(skillDirs.filter((d) => d !== ''));
    if (!found.length) found = inside([...skillDirs, ...pluginRootDirs]);
    return found.slice(0, MAX_EXECUTABLE_FILES);
  }
  if (kind === 'library' || kind === 'model') return [];
  return all.filter((p) => INSTALLER_RE.test(p)).slice(0, MAX_EXECUTABLE_FILES);
}

function isDemoUrl(value) {
  const u = parseHttpUrl(value);
  if (!u) return null;
  if (NOT_DEMO_HOSTS.test(u.hostname) || /^docs?\./i.test(u.hostname)) return null;
  // Hugging Face 는 바로 써 볼 수 있는 화면(spaces)만 봅니다. 모델·자료 소개 쪽은 아닙니다.
  if (/(?:^|\.)huggingface\.co$/i.test(u.hostname) && !/^\/spaces\//i.test(u.pathname)) return null;
  if (MEDIA_EXT.test(u.pathname) || INSTALLER_RE.test(u.pathname)) return null;
  return u;
}

/** 웹에서 열리는 주소를 찾습니다. 없으면 ''. */
function detectWebDemoUrl(parsed, homepage, description) {
  for (const link of parsed.links) {
    if (link.image) continue;
    if (!DEMO_LINK_WORDS.test(link.text) || DEMO_LINK_SKIP.test(link.text)) continue;
    if (isDemoUrl(link.url)) return link.url.trim();
  }
  if (isDemoUrl(homepage) && (DEMO_PHRASES.test(parsed.prose) || DEMO_PHRASES.test(description))) return homepage.trim();
  return '';
}

/** 설명서가 개발자용 꾸러미 저장소(NuGet, Maven 등)를 가리키는지 봅니다. */
function linksToDevPackages(parsed) {
  const candidates = [...parsed.urls, ...parsed.links.map((l) => l.url)];
  for (const c of candidates) {
    const u = parseHttpUrl(c);
    if (u && DEV_PACKAGE_HOSTS.test(u.hostname)) return true;
  }
  return false;
}

/** 이름을 '-', '_', '.' 과 대소문자 경계로 자른 소문자 조각들 */
export function nameTokens(name) {
  return str(name)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((t) => t.toLowerCase());
}

/**
 * 신호를 뽑습니다.
 * @returns {{ signals: object, hints: object }} signals 는 계약 2.2절 모양 그대로, hints 는 판정에만 쓰는 속사정입니다.
 */
export function detectSignals({ api, parsed, tree, releases }) {
  const a = api && typeof api === 'object' ? api : {};
  const name = str(a.name) || str(a.full_name).split('/').pop() || '';
  const description = str(a.description).slice(0, 2000);
  const topics = Array.isArray(a.topics) ? a.topics.map((t) => str(t).toLowerCase()).filter(Boolean) : [];
  const homepage = str(a.homepage);
  // 파일 목록과 배포 파일은 글자 배열이 약속이지만, { path } · { name } 모양으로 와도 읽습니다.
  const paths = (Array.isArray(tree) ? tree : []).map((p) => cleanPath(p && typeof p === 'object' ? p.path : p)).filter(Boolean);
  const assets = (Array.isArray(releases) ? releases : []).map((r) => (r && typeof r === 'object' ? str(r.name) : str(r))).filter(Boolean);
  const hasTopic = (set) => topics.some((t) => set.has(t));
  const tokens = nameTokens(name);

  // --- 파일에서 보이는 것 ---
  const skillMdPaths = paths.filter((p) => /(?:^|\/)SKILL\.md$/i.test(p));
  const hasSkillMd = skillMdPaths.length > 0;
  const inDotDir = (p) => p.split('/').slice(0, -1).some((seg) => seg.startsWith('.'));
  const openSkillMdPaths = skillMdPaths.filter((p) => !inDotDir(p));
  // 스킬 파일이 눈에 띄는 자리에 있는가: 맨 위에 있거나, 맨 위 skills/ 폴더 아래에 있거나, (점 폴더 밖에) 여러 개 있을 때
  const skillFilesProminent =
    skillMdPaths.some((p) => !p.includes('/')) || skillMdPaths.some((p) => /^skills\//i.test(p)) || openSkillMdPaths.length >= 2;
  const pluginPaths = paths.filter((p) => /(?:^|\/)\.claude-plugin\/[^/]+$/.test(p));
  const hasPluginManifest = pluginPaths.length > 0;
  const pluginRootDirs = pluginPaths.filter((p) => /(?:^|\/)\.claude-plugin\/plugin\.json$/i.test(p)).map((p) => dirOf(dirOf(p)));
  const hasActionFile = paths.some((p) => /^action\.ya?ml$/i.test(p));
  const installers = detectInstallers(assets, parsed);

  // --- 설명서에서 보이는 것 ---
  const { count: commandBlocks, lines: commandLines } = commandRegions(parsed);
  const pipeToShell = hasPipeToShell(parsed.text);
  // 열쇠와 다른 서비스 계정은 '꼭 있어야 하는가, 일부 기능에만 쓰는가'까지 가립니다(needs.mjs).
  const units = readUnits(parsed.text);
  const apiKeyNeed = detectApiKeyNeed(units);
  const accountNeed = detectAccountNeed(units, { skipAi: apiKeyNeed.level === 'either' });
  const requiresApiKey = apiKeyNeed.level === 'required';
  const paid = detectPaidPlans(parsed.text, { toolName: name });
  const mentionsPaidPlan = paid.claude || paid.other;
  const webDemoUrl = detectWebDemoUrl(parsed, homepage, description);
  const webUseStated = WEB_USE_STATED.test(parsed.prose);
  const readmeTooShort = parsed.text.trim().length < MIN_README_CHARS;
  const appInstall = mentionsClaudeAppInstall(parsed.prose);

  let importBlocks = 0;
  for (const b of parsed.blocks) {
    if (SHELL_LANGS.has(b.lang)) continue;
    if ((CODE_LANGS.has(b.lang) || b.lang === '') && IMPORT_LINE.test(b.body)) importBlocks += 1;
  }
  const isSkillRunner = (l) => RUNNER_COMMAND.test(l) && /skill/i.test(l);
  const pkgAdd = commandLines.some((l) => PKG_ADD.some((re) => re.test(l)));
  const cliRun = commandLines.some((l) => !isSkillRunner(l) && CLI_RUN_COMMANDS.some((re) => re.test(l)));
  // 프로그램을 따로 깔아야 하는가(스킬 파일을 옮겨 놓기만 하는 명령은 세지 않습니다)
  const setupRequired =
    pipeToShell || commandLines.some((l) => SETUP_COMMANDS.some((re) => re.test(l)) || (RUNNER_COMMAND.test(l) && !isSkillRunner(l)));

  // --- 이름·설명·주제어에서 보이는 것 ---
  const partWords = PART_WORDS.test(description) || hasTopic(PART_TOPICS);
  const devToolWords = DEVTOOL_WORDS.test(description) || /\bIDE\b/.test(description) || hasTopic(DEVTOOL_TOPICS) || hasActionFile;
  const devWords = partWords || devToolWords;
  const cliWords = CLI_WORDS_EXACT.test(description) || CLI_WORDS_ANY_CASE.test(description) || hasTopic(CLI_TOPICS);

  // 설명서가 코드 없이 쓰는 길(설치 없이 웹에서, 또는 Claude 앱 화면에서 추가)을 직접 안내하는가
  const noCodeRoute = (webDemoUrl !== '' && webUseStated) || appInstall;
  // 코드를 직접 써야 쓸 수 있음: import 가 든 코드 예시가 두 구역 이상이거나,
  // 한 구역이라도 부품이라는 말이나 "내 프로젝트에 더하기" 명령과 함께 있을 때.
  // 다만 코드 없이 쓰는 길을 설명서가 직접 안내하면(부품이라는 말이 없을 때) 코드 예시는 곁가지로 봅니다.
  const codeExamples = importBlocks >= 2 || (importBlocks >= 1 && (devWords || pkgAdd));
  const needsCoding = codeExamples && (devWords || !noCodeRoute);

  const skillTopics = hasTopic(SKILL_TOPICS);
  const pluginReadme =
    /\/plugin\s+(?:marketplace\s+add|install)\b/i.test(parsed.text) || /\bclaude(?:\s+code)?\s+plugins?\b/i.test(parsed.text);
  const pluginIdentity = hasTopic(PLUGIN_TOPICS) || /plugin/i.test(name) || /\bplugins?\b/i.test(description);
  const mcpIdentity =
    tokens.includes('mcp') ||
    hasTopic(MCP_TOPICS) ||
    /\bmcp\b[^.]{0,40}\bservers?\b|\bservers?\b[^.]{0,40}\bmcp\b|\bmodel context protocol\b/i.test(description);
  const isList = LIST_NAME.test(name) || hasTopic(LIST_TOPICS) || LIST_WORDS.test(description);
  const toolEvidence = hasSkillMd || hasPluginManifest || installers.length > 0 || skillTopics;
  const isCourse = !toolEvidence && (COURSE_NAME.test(name) || hasTopic(COURSE_TOPICS) || COURSE_WORDS.test(description));
  const isModel = hasTopic(MODEL_TOPICS) || (MODEL_WORDS.test(description) && WEIGHTS_WORDS.test(parsed.text));

  // --- 스킬인가 ---
  // SKILL.md 가 어딘가에 하나 있다는 것만으로는 스킬로 보지 않습니다. 요즘은 일반 도구도 에이전트용 SKILL.md 를 곁들입니다.
  // 저장소의 주된 내용이 스킬일 때만 스킬입니다.
  //  (1) 이름·설명이 스스로를 스킬이라고 소개할 때(부품이라는 말이 없을 때)
  //  (2) 주제어가 스킬이고, 설명이 개발 부품·개발 도구가 아닐 때
  //  (3) 스킬 파일이 눈에 띄는 자리에 있거나 설명서가 스킬 설치를 안내하고,
  //      설명서에 프로그램을 따로 까는 명령이 없으며(주된 사용법이 스킬 설치), 다른 종류라는 뚜렷한 신호가 없을 때
  const aiContext = /\b(?:claude|agents?|ai|llm|codex|cursor|copilot|gemini)\b/i.test(`${description} ${topics.join(' ')}`);
  const skillInName = tokens.includes('skill') || tokens.includes('skills');
  const skillByName = skillInName && (aiContext || hasSkillMd || hasPluginManifest || skillTopics);
  const skillByDescription =
    /\b(?:claude|agent|ai|codex|llm)\s+(?:code\s+)?skills?\b/i.test(description) ||
    (/\bskills?\b/i.test(description) && (skillFilesProminent || skillTopics));
  const skillReadme =
    mentionsSkillInstall(parsed.text) || commandLines.some(isSkillRunner) || (appInstall && /\bskills?\b/i.test(parsed.prose));
  // 다른 종류라는 뚜렷한 신호: 개발 부품·개발 도구, 명령으로 쓰는 도구, MCP 서버, AI 모델, 설치 파일, 설치 없이 웹에서 쓰는 도구
  const otherKind = devWords || cliWords || mcpIdentity || isModel || installers.length > 0 || (webDemoUrl !== '' && webUseStated);
  // 저장소 맨 위에 SKILL.md 가 있으면 저장소 자체가 스킬 폴더입니다(딸린 것을 까는 명령이 있어도 스킬입니다).
  const rootSkillMd = skillMdPaths.some((p) => !p.includes('/'));
  const isSkill =
    ((skillByName || skillByDescription) && !partWords) ||
    (skillTopics && !devWords) ||
    (rootSkillMd && !otherKind) ||
    ((skillFilesProminent || skillReadme) && !otherKind && !setupRequired);

  // --- 플러그인인가 --- (스킬과 같은 생각: 주된 내용이 플러그인일 때만)
  const pluginEvidence = hasPluginManifest || pluginReadme;
  const isPlugin = pluginEvidence && (pluginIdentity || (!otherKind && !setupRequired));

  // 개발자용 꾸러미로 나눠 주거나, 원본 코드를 직접 엮어 만들라고 안내하는 저장소
  const devPackaging = assets.some((n) => DEV_PACKAGE_ASSET.test(n.trim())) || linksToDevPackages(parsed);
  const buildFromSource = BUILD_FROM_SOURCE.test(parsed.prose) && BUILD_SYSTEM_WORDS.test(parsed.prose);

  // --- 종류 정하기 (위에서부터 먼저 맞는 것) ---
  // 애매하면 더 어려운 쪽으로 기웁니다.
  let kind = 'unknown';
  if (isList) kind = 'list';
  else if (isCourse) kind = 'course';
  else if (isSkill) kind = 'claude-skill';
  else if (isPlugin) kind = 'claude-plugin';
  else if (mcpIdentity && !partWords) kind = 'mcp-server';
  else if (isModel) kind = 'model';
  else if (devWords) kind = 'library';
  else if (installers.length > 0) kind = cliWords || cliRun ? 'cli' : 'desktop-app';
  else if (cliWords) kind = 'cli';
  // 웹에서 여는 도구: 주소가 있고, 설명서가 "설치 없이 쓸 수 있다"고 직접 말하거나 검은 창 명령이 하나도 없을 때.
  // 데모 주소는 있는데 설치 명령만 안내하는 저장소는 직접 설치해 돌리는 프로그램으로 봅니다.
  else if (webDemoUrl && (webUseStated || commandBlocks === 0)) kind = 'web-app';
  else if (needsCoding) kind = 'library';
  else if (cliRun) kind = 'cli';
  else if (devPackaging || buildFromSource) kind = 'library';

  const executableFiles = pickExecutableFiles({ kind, paths, skillMdPaths, pluginRootDirs });

  return {
    signals: {
      kind,
      hasSkillMd,
      hasPluginManifest,
      webDemoUrl,
      installers,
      executableFiles,
      commandBlocks,
      pipeToShell,
      requiresApiKey,
      mentionsPaidPlan,
      needsCoding,
    },
    hints: {
      readmeTooShort,
      setupRequired,
      appInstall,
      webUseStated,
      claudePaid: paid.claude,
      claudeCode: needsClaudeCode({ commandLines, prose: parsed.prose, isExtension: kind === 'claude-skill' || kind === 'claude-plugin' }),
      otherPaid: paid.otherWhole,
      claudeChatUse: mentionsClaudeChatUse(parsed.prose),
      apiKeyOptional: apiKeyNeed.level === 'optional',
      aiAccess: apiKeyNeed.level === 'either',
      apiKeyUnclear: !apiKeyNeed.clear,
      otherAccount: accountNeed.level === 'required',
      otherAccountOptional: accountNeed.level === 'optional',
    },
  };
}

// ---- Claude Code 가 있어야 하는가 ----

// Claude Code 안에서 치는 /plugin 명령과, 검은 창에서 claude 프로그램을 부르는 명령
const CLAUDE_CODE_PLUGIN = /^(?:\/plugin\s+(?:marketplace\s+add|install)\b|claude\s+plugins?\s+(?:marketplace\s+add|install|add)\b)/i;
// 스킬 파일을 Claude Code 의 폴더(~/.claude/skills)에 넣는 명령
const CLAUDE_CODE_FOLDER = /(?:^|[\s"'=/\\~])\.claude[/\\]skills\b/;
const COPIES_FILES = /^(?:git\s+clone|cp|mv|ln|mkdir|curl|wget|unzip|tar|rsync|robocopy|xcopy|copy|Copy-Item|New-Item|gh\s+skill\s+install)\b/i;
const NEEDS_CLAUDE_CODE = [
  /\b(?:requires?|needs?|must have|prerequisites?|make sure (?:that )?you have|depends on)\b(?:[^.\n]|\.(?=\S)){0,60}\bClaude\s+Code\b(?!\s+(?:actions?|sdk|plugins?|skills?))/i,
  /\bClaude\s+Code\b[^.\n,;]{0,30}\b(?:is|must be)\s+(?:required|installed|needed)\b/i,
  /Claude\s*Code[가이는은]?\s*(?:꼭\s*)?(?:필요|설치되어 있어야|깔려 있어야)/,
];
// 다른 프로그램으로도 된다는 말: "Claude Code or Codex", "Claude Code, Codex, Cursor …"
const PREREQ_TITLE = /\b(?:prerequisites?|requirements?|what you(?:['’]ll| will)? need|before you (?:start|begin))\b|준비물|필요한 것/i;
const OTHER_AGENT = /\b(?:codex|cursor|opencode|openclaw|gemini|antigravity|copilot|windsurf|grok|any (?:other )?(?:coding )?agent)\b|\boptional(?:ly)?\b|\bnot (?:required|needed)\b|\b(?:doesn|don|isn)['’]?t\b|필요\s*없|선택 사항/i;

/**
 * 설치하거나 쓰려면 Claude Code(검은 창에서 쓰는 Claude)가 있어야 하는지 봅니다.
 * 스킬·플러그인은 설치 명령으로, 그 밖의 도구는 설명서가 필요하다고 직접 말할 때만 봅니다.
 * (개발 도구가 곁들인 플러그인의 /plugin 명령은 그 도구의 준비물이 아닙니다.)
 */
function needsClaudeCode({ commandLines, prose, isExtension }) {
  if (isExtension && commandLines.some((l) => CLAUDE_CODE_PLUGIN.test(l) || (COPIES_FILES.test(l) && CLAUDE_CODE_FOLDER.test(l)))) return true;
  let inPrereq = false; // 준비물 목록 안인가
  return prose.split('\n').some((line) => {
    const head = /^\s{0,3}#{1,6}\s+(.*)$/.exec(line);
    if (head) inPrereq = PREREQ_TITLE.test(head[1]);
    if (head || line.length > 4000 || !/claude\s*code/i.test(line)) return false;
    const plain = line.replace(/\]\([^)\n]{0,600}\)/g, ']').replace(/<[^<>]{0,600}>/g, ' ').replace(/[*`[\]]/g, '');
    if (inPrereq && /^\s*(?:[-+]|\d{1,3}[.)])?\s*Claude\s+Code\b/i.test(plain) && !OTHER_AGENT.test(plain)) return true;
    return plain.split(/(?<=[.!?。])\s+/).some((s) => NEEDS_CLAUDE_CODE.some((re) => re.test(s)) && !OTHER_AGENT.test(s));
  });
}

// ---- Claude 앱 화면에서 추가하는 방법 안내 ----

// 어디에서: claude.ai(웹), Claude 데스크톱 앱, 또는 앱의 설정 화면 경로. (claude.ai/code 는 Claude Code 소개 주소라서 뺍니다.)
const APP_PLACE =
  /claude\.ai(?!\/code)|\bclaude (?:desktop|app|web)\b|\bclaude for (?:desktop|web|mac|windows)\b|settings\s*(?:>|→|->|›|\/)\s*(?:capabilities|features)|customize\s*(?:>|→|->|›|\/)\s*(?:skills|plugins)/i;
// 무엇을: 파일 올리기, 묶음(zip), 화면의 단추·칸 이름을 눌러 추가하기
// ('customize' 는 "입맛대로 고친다"는 보통 낱말이기도 해서, 굵은 글씨의 단추 이름이거나 "누른다"는 말 뒤에 올 때만 봅니다.)
const APP_ACTION =
  /\bupload\w*|\bzip\b|\badd (?:a |the )?marketplace\b|\badd from a repository\b|\*\*customize\*\*|\b(?:click|open|select|choose|go to)\s+\*{0,2}customize\b|(?:settings|customize)\s*(?:>|→|->|›|\/)\s*(?:capabilities|features|skills|plugins)|\bplugins\*{0,2} tab\b|\bskills\*{0,2} (?:tab|panel|page)\b|올리|업로드/i;
const APP_NEGATION =
  /\bnot\b|n['’]t\b|\bcannot\b|\bunsupported\b|\bonly (?:works?|supported|available|runs?) (?:in|with|on|inside) claude code\b|안 됩니다|되지 않|지원하지 않/i;
const APP_WINDOW_LINES = 6;

/**
 * 설명서가 Claude 앱(claude.ai 웹이나 데스크톱 앱) 화면에서 스킬·플러그인을 올리거나 추가하는 방법을 안내하는지 봅니다.
 * 검은 창 없이 쓰는 길이 설명서에 직접 적혀 있는지를 보는 것입니다.
 * 앱을 말한 줄과 그 아래 몇 줄(다음 제목 전까지)을 함께 보고, "안 된다"는 말이 같이 있으면 안내로 치지 않습니다(더 어려운 쪽).
 * @param {string} prose 설명서에서 코드 구역을 뺀 보통 글
 */
export function mentionsClaudeAppInstall(prose) {
  if (typeof prose !== 'string') return false;
  if (!APP_PLACE.test(prose)) return false;
  const lines = prose.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    if (!APP_PLACE.test(lines[i])) continue;
    const picked = [lines[i]];
    for (let j = i + 1; j < lines.length && picked.length <= APP_WINDOW_LINES; j += 1) {
      const line = lines[j];
      if (/^\s{0,3}#{1,6}\s/.test(line)) break;
      if (line.trim()) picked.push(line);
    }
    const around = picked.join(' ').slice(0, 2000);
    if (APP_ACTION.test(around) && !APP_NEGATION.test(around)) return true;
  }
  return false;
}

/** 설명서가 SKILL.md 를 설치 대상으로 말하는지 봅니다. */
function mentionsSkillInstall(text) {
  if (/(?:~\/|\/)?\.claude\/skills\b/.test(text)) return true;
  if (!text.includes('SKILL.md')) return false;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].includes('SKILL.md')) continue;
    const around = `${lines[i - 1] || ''} ${lines[i]} ${lines[i + 1] || ''}`;
    if (/\b(?:install|upload|copy|add|place|put|drop|download|import|zip)\w*|설치|올리|복사/i.test(around)) return true;
  }
  return false;
}

/**
 * 설명서가 "글을 복사해 Claude 대화창에 붙여 넣어 쓴다"고 안내하는지 봅니다.
 * 이런 글 묶음은 무료 Claude 계정으로도 쓸 수 있습니다. (Claude Code 에 붙여 넣는 것은 세지 않습니다.)
 */
function mentionsClaudeChatUse(prose) {
  return (
    /\bpaste\b[^.\n]{0,100}\b(?:into|in|to)\s+(?:(?:a|the|your|any)\s+)?(?:new\s+)?claude(?:\.ai)?(?!\.ai)(?!\s*code)\b/i.test(prose) ||
    /Claude[^.\n]{0,20}대화창[^.\n]{0,40}붙여/.test(prose)
  );
}
