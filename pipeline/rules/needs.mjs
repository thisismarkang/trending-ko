// 설명서가 열쇠(API 키)와 다른 서비스 계정을 "꼭 있어야 한다"고 말하는지, "있으면 더 되는 것"으로 말하는지 가립니다.
// 글자 찾기만 하는 순수 함수입니다. 설명서는 믿을 수 없는 글이라, 모양만 보고 지시로 받아들이지 않습니다.
//
// 그 말이 나오기만 해도 필수로 적으면, 열쇠 없이도 쓸 수 있는 것을 방문자가 포기하게 됩니다. 그래서 이렇게 나눕니다.
// - required: 설명서가 필요하다고 분명히 말하거나(required, you need, must …, 준비물 목록),
//             설치·실행 순서 안에 열쇠를 넣거나 가입하는 단계가 있을 때. 열쇠 없이 되는 길이 적혀 있으면 아닙니다.
// - either:   (열쇠만) AI 서비스를 쓰는 도구인데 열쇠 말고 로그인·구독으로도 된다고 적혀 있을 때.
//             둘 중 하나는 꼭 있어야 하므로, "일부 기능에만 필요"라고 적으면 사실과 달라집니다.
// - optional: 선택 사항이라고 적었거나, 다른 길이 있거나, 애매할 때.
// - none:     그런 말이 없거나 "필요 없다"는 말뿐일 때. 이 도구를 만들고 관리하는 사람용 설명에만 나오는 열쇠도 세지 않습니다.

const MAX_LINE_CHARS = 4000;

// ---- 어느 제목 아래의 글인가 ----

// 설치·실행 순서와 준비물 목록
const MAIN_HEAD =
  /\b(?:quick[- ]?start(?:ed)?|getting started|get started|start here|install(?:ation|ing)?|set ?-?up|usage|how to (?:use|run)|using|run(?:ning)?|first run|steps?)\b|시작|설치|사용법|快速开始|安装/i;
const PREREQ_HEAD = /\b(?:prerequisites?|requirements?|what you(?:['’]ll| will)? need|before you (?:start|begin))\b|준비물|필요한 것/i;
// 선택 사항이라고 제목에 적은 곳
const OPTIONAL_HEAD = /\boptional(?:ly)?\b|선택 사항/i;
// 쓰는 사람의 주된 길이 아닌 곳: 고급 설정, 문제 해결, 새 소식, 개발·유지보수
const SIDE_HEAD =
  /\b(?:advanced|alternatives?|extras?|troubleshoot\w*|faq|what['’]?s new|new in|changelog|roadmap|develop(?:ment|ing|ers?)?|contribut\w*|maintain\w*|maintenance|releas(?:e|es|ing)|publishing|ci(?:\/cd)?|github actions?|tests?|testing|benchmarks?|architecture|internals?|telemetry|privacy)\b|개발|기여|문제 해결/i;
// 이 도구를 만들고 관리하는 사람만 보는 곳. 여기에만 나오는 열쇠는 쓰는 사람의 준비물이 아닙니다.
const MAINTAINER_HEAD = /\b(?:develop(?:ment|ing)|contribut\w*|maintain\w*|releas(?:es|ing)|release process|publishing)\b|개발하기|개발에 참여|기여/i;
// 도구와 상관없는 곳: 후원사 소개, 감사 인사
const SKIP_HEAD = /\b(?:sponsors?|sponsored|sponsorship|supported by|supporters?|backers?|partners?|acknowledge?ments?|credits|star history)\b|후원/i;

// ---- 문장 속 낱말 ----

const KEY_NAME = String.raw`[A-Z][A-Z0-9]{1,30}(?:_[A-Z0-9]{1,30}){0,3}_(?:API_?KEY|ACCESS_TOKEN|AUTH_TOKEN|SECRET_KEY|TOKEN)`;
const KEY_ENV = new RegExp(String.raw`\b${KEY_NAME}\b`);
const KEY_WORDS = /\bapi[ _-]?keys?\b|\b(?:access|bearer|personal access|auth) tokens?\b|\bBYOK\b|\bbring your own key\b|API\s*키|액세스\s*토큰/i;

const NEED_WORDS = /\b(?:requires?|required|needs?|needed|must|mandatory|necessary|have to)\b|필요(?!\s*없|하면|할 때|한 경우)|필수|넣어야|있어야/gi;
const NEED_NEGATED = /(?:\b(?:not|no|never|without|nothing)|n['’]t)\s+(?:\w+\s+)?$/i;
const OPTIONAL_WORDS =
  /\boptional(?:ly)?\b|\bif you(?:['’]d| would)? (?:want|wish|need|prefer|like|plan|use|configured?|have one)\b|\bif (?:needed|required|necessary)\b|\balternatively\b|\binstead\b|\bnot (?:required|needed|necessary)\b|선택 사항|원하면|원하시면|필요하면|필요할 때|필요한 경우/gi;
const OPTIONAL_STATED = /\boptional(?:ly)?\b|선택 사항/i;
// 기능 하나에만 쓴다는 말
const FEATURE_ONLY = /\b(?:for|to (?:use|enable|access|unlock))\b[^.]{0,60}\b(?:features?|modes?|integrations?|extras?|add-?ons?)\b/i;
// 열쇠를 남에게 보이지 않는다는 말(필요하다는 말이 아닙니다)
const KEEP_SECRET = /\b(?:never|not|n['’]t)\s+(?:share|commit|expose|publish|push|post|print|log|store|see|read|send|collect|upload|leak)\b/i;
// "그것 없이는 아예 안 된다"는 말
const WILL_NOT_WORK =
  /\b(?:(?:won|doesn|don|can)['’]?t|will not|does not|do not|cannot|can not|refuses? to)\s+(?:work|start|run|function|launch|operate|be used)\b|\bwill fail\b|\bfails? to (?:start|run|work)\b|작동하지 않|쓸 수 없/i;

// 로그인·구독·내 PC 안의 모델처럼 열쇠를 대신하는 길
const OTHER_WAY = String.raw`(?:log[- ]?ins?|sign[- ]?ins?|signed[- ]in|subscriptions?|oauth|local models?|ollama|connectors?)`;
const GAP = String.raw`(?:[^.]|\.(?=\S)){0,80}`;
const ANY_KEY = String.raw`(?:api[ _-]?keys?|_key|tokens?)`;
const KEY_OR_OTHER = new RegExp(
  String.raw`${ANY_KEY}\b${GAP}\bor\b${GAP}\b${OTHER_WAY}\b|\b${OTHER_WAY}\b${GAP}\bor\b${GAP}${ANY_KEY}\b`,
  'i',
);
// AI 서비스의 로그인·구독이 열쇠를 대신한다는 말. 내 PC 안의 모델(Ollama 등)은 로그인이 아니므로 넣지 않습니다.
const LOGIN_WAY = String.raw`(?:log[- ]?ins?|logged[- ]in|sign(?:s|ed)?[- ]ins?|subscriptions?|subscribers?|oauth)`;
const AI_WORDS = /(?<![A-Za-z])(?:claude|anthropic|openai|chatgpt|gpt|codex|gemini|antigravity|grok|xai|copilot|cursor|opencode|llms?|ai|agents?|models?|providers?)(?![A-Za-z])|모델/i;
const KEY_OR_LOGIN = new RegExp(
  [
    String.raw`${ANY_KEY}\b${GAP}\bor\b${GAP}\b${LOGIN_WAY}\b`, // 열쇠 또는 로그인
    String.raw`\b${LOGIN_WAY}\b${GAP}\bor\b${GAP}${ANY_KEY}\b`,
    String.raw`\b${LOGIN_WAY}\b${GAP}\b(?:without|no|never|not|instead of|rather than)\b[^.]{0,30}${ANY_KEY}\b`, // 로그인으로, 열쇠 없이
    String.raw`\b(?:without|no)\b[^.]{0,24}${ANY_KEY}\b${GAP}\b${LOGIN_WAY}\b`,
    String.raw`\blog-?ins? (?:and|&|\/) ${ANY_KEY}\b`, // 설정 화면에서 로그인과 열쇠를 함께 다룸
    String.raw`\bauth(?:entication)? (?:methods?|options?)\b${GAP}${ANY_KEY}\b`, // 여러 인증 방법 가운데 하나가 열쇠
  ].join('|'),
  'i',
);
const INSTEAD_OF_KEY = /\b(?:instead of|rather than)\s+(?:an?\s+|your\s+|the\s+)?(?:api[ _-]?keys?|tokens?)\b/i;

// "열쇠가 필요 없다"는 말. 가운데에 서비스 이름이 하나 낄 수 있습니다(예: without an OpenAI API key).
const NO_KEY =
  /\b(?:no need (?:for|to (?:set|get|have|use|create|add))|no|without(?: (?:needing|requiring|having|using|setting))?|zero|doesn['’]?t (?:need|require)|does not (?:need|require)|don['’]?t (?:need|require)|do not (?:need|require)|not (?:need|require)|never(?: (?:on|needs?|requires?|uses?))?)\s+(?:(?:an?|any|your|own|separate|extra|additional|external)\s+){0,3}(?:([\w.-]{2,20})\s+)?api[ _-]?keys?\b(?:\s+(?:is\s+|are\s+)?(?:required|needed|necessary))?/gi;
const KEY_NOT_NEEDED = /\bapi[ _-]?keys?\s+(?:(?:is|are)\s+)?(?:not\s+|n['’]t\s+)(?:required|needed|necessary)\b/gi;
const NO_KEY_KO = /API\s*키(?:가|는|도)?\s*(?:필요\s*없|없이|없어도|불필요)/g;
const NO_KEY_OWNER = /^(?:[A-Z].*|llm|model|provider|cloud|paid|real)$/;

// 열쇠를 넣으라고 시키는 말. 문장 첫머리나 쉼표·and·then·to 뒤에 올 때만 봅니다.
const LEAD = String.raw`^[\s\W\d]*(?:(?:step\s*\d*|first|next|then|now|please)[\s\W\d]*){0,3}`;
const KEY_ACTION = new RegExp(
  String.raw`(?:${LEAD}|[,;:(]\s*|\b(?:and|then|to|please|first|should)\s+)(?:set|export|add|put|enter|paste|provide|insert|configure|get|obtain|create|generate|grab|copy|supply|specify|fill in)\b[^,;:]{0,80}$`,
  'i',
);
// 코드 구역에서 열쇠를 넣는 모양: 이름=값, "이름": 값, --api-key 값, "# add your API keys"
const KEY_IN_CODE = new RegExp(
  String.raw`(?:\b${KEY_NAME}\b|\bapi[_-]?key\b)["']?\s*[:=]|--api[-_]?key\b|(?:#|\/\/).{0,60}\b(?:add|set|put|enter|fill|paste|your)\b.{0,60}\bapi[ _-]?keys?\b`,
  'i',
);

const NOT_A_SERVICE = String.raw`(?!(?:admin|administrator|service|user|test|local|system|storage|guest|root|demo)\s)`;
// 'sites you sign in to stay signed in' 처럼 뒤에 서비스가 오지 않는 말은 빼고 봅니다.
const A_SERVICE = String.raw`(?!(?:stay|be|keep|get|see|use|view|start|begin|continue|access|manage|it|this|them)\b)[A-Za-z]`;
const ACCOUNT_WORDS = new RegExp(
  [
    String.raw`\bsign(?:ing)?[- ]?ups?\b`,
    String.raw`\bcreat(?:e|ing) (?:an? |your )?(?:free )?(?:${NOT_A_SERVICE}[\w.-]{2,30} )?account\b`,
    String.raw`\blog(?:ging)? ?in(?:to| to| with)\s+${A_SERVICE}`,
    String.raw`\bsign(?:ing)? in (?:to|with)\s+${A_SERVICE}`,
    String.raw`\b(?:requires?|needs?) (?:an? |your )?(?:free )?${NOT_A_SERVICE}[\w.-]{2,30} account\b`,
    String.raw`\boauth\b`,
    '회원\\s*가입',
  ].join('|'),
  'i',
);
// 이미 로그인해 둔 다른 서비스의 도구를 쓴다는 말(예: your signed-in Codex)
const SIGNED_IN_TOOL = /\b[Ss]igned[- ]in (?:to )?[A-Z][\w-]+/;
const AI_SERVICES = /(?<![A-Za-z])(?:openai|chatgpt|codex|gemini|antigravity|grok|xai|copilot|cursor|opencode)(?![A-Za-z])/i;
const NO_ACCOUNT =
  /\b(?:no|zero|without(?: (?:an?|any))?|no need (?:to|for)(?: (?:an?|any))?|(?:doesn['’]?t|does not|don['’]?t|do not) (?:need|require)(?: to)?(?: (?:an?|any))?)\s+(?:sign(?:ing)?[- ]?ups?|registration|accounts?|log(?:ging)?[- ]?in|creat(?:e|ing) an account)\b(?:\s+(?:(?:is|are)\s+)?(?:required|needed|necessary))?/gi;
// 가입·로그인을 시키는 말이 올 자리: 문장 첫머리나 and·then 뒤
const ACTION_PLACE = new RegExp(String.raw`(?:${LEAD}|\b(?:and|then|should)\s+)$`, 'i');
const ACCOUNT_OR_OTHER = /\bor\b[^.]{0,60}\b(?:run|self-?host\w*|locally|docker|install|skip|without|your own)\b|\b(?:api[ _-]?keys?|self-?host\w*|locally)\b[^.]{0,80}\bor\b/i;

const RELEVANT = /key|token|byok|sign|log|account|oauth|without|키|토큰|계정|가입/i;

// ---- 설명서를 제목·문단·문장으로 나누기 ----

/** 그림·주소·꼬리표를 걷어 낸 보통 글 */
function plain(line) {
  return line
    .slice(0, MAX_LINE_CHARS)
    .replace(/\]\([^)\n]{0,600}\)/g, '] ')
    .replace(/<[^<>]{0,600}>/g, ' ')
    .replace(/https?:\/\/[^\s<>()\[\]"'`]{1,500}/g, ' ')
    .replace(/[*`]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

const splitSentences = (text) => text.split(/(?<=[.!?。])\s+/).filter(Boolean);
const splitCells = (row) => row.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim());

/**
 * 설명서를 앞에서부터 한 번 훑어, 열쇠나 계정 이야기가 있을 법한 문단·표 줄·코드 줄만 자리 정보와 함께 돌려줍니다.
 * @returns {{ sentences: string[], code: boolean, near: string, needCell: string, main: boolean, intro: boolean, prereq: boolean, optional: boolean, side: boolean, maintainer: boolean }[]}
 *   near: 코드 줄이면 바로 앞의 안내 글과 주석, needCell: 표에 '필수' 칸이 있으면 그 줄의 값
 */
export function readUnits(text) {
  const units = [];
  let heads = []; // { level, title }
  let details = '';
  let seenTitle = false;
  let fence = null;
  let para = [];
  let lastProse = '';
  let lastComment = '';
  let prevRow = '';
  let needColumn = -1;

  const place = () => {
    const chain = [...heads.map((h) => h.title), details].filter(Boolean).join(' > ');
    if (SKIP_HEAD.test(chain)) return null;
    return {
      main: MAIN_HEAD.test(chain),
      intro: chain === '',
      prereq: PREREQ_HEAD.test(chain),
      optional: OPTIONAL_HEAD.test(chain),
      side: SIDE_HEAD.test(chain),
      maintainer: MAINTAINER_HEAD.test(chain),
    };
  };
  const push = (body, extra = {}) => {
    if (!RELEVANT.test(body)) return;
    const where = place();
    if (where) units.push({ sentences: extra.code ? [body] : splitSentences(body), code: false, near: '', needCell: '', ...extra, ...where });
  };
  const flush = () => {
    if (!para.length) return;
    const body = plain(para.join(' '));
    para = [];
    if (!body) return;
    lastProse = body;
    push(body);
  };

  for (const raw of String(text || '').split('\n')) {
    const line = raw.slice(0, MAX_LINE_CHARS);
    const mark = /^\s*(?:>\s*)*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (mark && mark[1][0] === fence.ch && mark[1].length >= fence.len && !mark[2].trim()) {
        fence = null;
        continue;
      }
      const body = line.trim();
      if (!body) lastComment = '';
      else {
        push(body, { code: true, near: `${lastProse.slice(-300)} ${lastComment}` });
        if (/^(?:#|\/\/|REM\s)/.test(body)) lastComment = body;
      }
      continue;
    }
    if (mark && !mark[2].includes('`')) {
      flush();
      fence = { ch: mark[1][0], len: mark[1].length };
      lastComment = '';
      continue;
    }

    const md = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line);
    const tag = md || !line.includes('</') ? null : /<h([1-6])\b[^>]{0,300}>(.{0,600}?)<\/h\1>/i.exec(line);
    if (md || tag) {
      flush();
      const level = md ? md[1].length : Number(tag[1]);
      const title = plain((md ? md[2] : tag[2]).replace(/#+\s*$/, ''));
      heads = heads.filter((h) => h.level < level);
      details = '';
      lastProse = '';
      // 맨 처음의 큰 제목은 저장소 이름이라 자리 정보로 쓰지 않습니다.
      if (level > 1 || seenTitle) heads.push({ level, title });
      if (level === 1) seenTitle = true;
      continue;
    }
    if (/<\/details>/i.test(line)) details = '';
    const summary = line.includes('</') && /<summary\b[^>]{0,300}>(.{0,600}?)<\/summary>/i.exec(line);
    if (summary) {
      flush();
      details = plain(summary[1]);
      continue;
    }

    if (/^\s*\|/.test(line)) {
      flush();
      if (/^[\s|:-]+$/.test(line)) needColumn = splitCells(prevRow).findIndex((c) => /\brequired\b|필수/i.test(c));
      else push(plain(line), { needCell: needColumn >= 0 ? plain(splitCells(line)[needColumn] || '') : '' });
      prevRow = line;
      continue;
    }
    prevRow = '';
    needColumn = -1;

    if (!line.trim()) {
      flush();
      continue;
    }
    // 목록의 한 줄은 문단 하나로 봅니다(이어지는 들여쓴 줄은 같은 문단).
    if (/^\s*(?:>\s*)*(?:[-*+]|\d{1,3}[.)])\s/.test(line)) flush();
    para.push(line.replace(/^\s*(?:>\s*)+/, ''));
  }
  flush();
  return units;
}

// ---- 필수인가, 선택인가 ----

/** 글의 start~end 자리에서 가장 가까운 짝까지 몇 글자 떨어졌는지. 짝이 없으면 무한대. */
function distanceTo(sentence, re, start, end, skip = () => false) {
  let best = Infinity;
  for (const m of sentence.matchAll(re)) {
    if (skip(sentence.slice(Math.max(0, m.index - 30), m.index))) continue;
    best = Math.min(best, Math.max(m.index - end, start - (m.index + m[0].length), 0));
  }
  return best;
}

/**
 * 낱말 하나가 나온 자리를 보고 'required' | 'stated-optional' | 'unclear' 로 가립니다.
 * 한 문장에 "필수"와 "선택"이 함께 있으면(예: A (required), B (optional)) 낱말에 더 가까운 쪽을 따릅니다.
 */
function judgeMention(unit, sentence, mention, isAction) {
  if (unit.optional) return 'stated-optional';
  const start = mention.index;
  const end = start + mention[0].length;
  const optional = distanceTo(sentence, OPTIONAL_WORDS, start, end);
  const need = distanceTo(sentence, NEED_WORDS, start, end, (before) => NEED_NEGATED.test(before));
  if (/^(?:no|optional|false|아니\S*|선택\S*|❌|✗|-|–|—)$/i.test(unit.needCell)) return 'stated-optional';
  if (optional < Infinity && optional <= need) return 'stated-optional';
  if (unit.code && unit.near.search(OPTIONAL_WORDS) >= 0) return 'stated-optional';
  if (unit.side) return 'unclear';
  if (/^(?:yes|required|true|예|필수|✅|✓|✔️?)$/i.test(unit.needCell)) return 'required';
  if (FEATURE_ONLY.test(sentence) || KEEP_SECRET.test(sentence)) return 'unclear';
  if (need <= 120 || unit.prereq) return 'required';
  if ((unit.main || unit.intro) && isAction) return 'required';
  return 'unclear';
}

/** 모은 판단을 한 값으로 합칩니다. 다른 길이 적혀 있거나 애매하면 선택으로 둡니다. */
function summarize(verdicts, otherWay, loginWay = false) {
  if (!verdicts.length) return { level: 'none', clear: true };
  if (loginWay) return { level: 'either', clear: false };
  if (!otherWay && verdicts.includes('required')) return { level: 'required', clear: true };
  return { level: 'optional', clear: verdicts.every((v) => v === 'stated-optional') };
}

/**
 * 열쇠(API 키)가 필요한지 봅니다.
 * @param {string|object[]} input 설명서 글자, 또는 readUnits 의 결과
 * @returns {{ level: 'none'|'optional'|'either'|'required', clear: boolean }}
 *   either 는 AI 서비스의 열쇠나 로그인·구독 가운데 하나가 있어야 한다는 뜻입니다.
 *   clear 는 설명서가 스스로 분명하게 말했을 때만 true 입니다(선택이라고 적었거나, 필수라고 적었거나, 아예 말이 없거나).
 */
export function detectApiKeyNeed(input) {
  const units = Array.isArray(input) ? input : readUnits(input);
  const verdicts = [];
  let otherWay = false; // 열쇠 없이 쓰는 길이 적혀 있는가
  let loginWay = false; // 그 길이 AI 서비스의 로그인·구독인가

  for (const unit of units) {
    // "열쇠 없이 된다"는 말은 주된 안내에 있을 때만 다른 길로 칩니다.
    // 기능 목록의 "○○ 검색(열쇠 필요 없음)" 같은 말이 필수인 열쇠를 가리지 않게 하려는 것입니다.
    const mainPlace = unit.main || unit.intro || unit.prereq;
    if (unit.maintainer) continue;
    let keySeen = false;
    for (const original of unit.sentences) {
      if (!unit.code && !unit.optional && saysKeyOrLogin(original, keySeen)) loginWay = true;
      let freed = false;
      const drop = () => {
        freed = true;
        return ' ';
      };
      const sentence = original
        .replace(NO_KEY, (m, owner) => (owner && !NO_KEY_OWNER.test(owner) ? m : drop()))
        .replace(KEY_NOT_NEEDED, drop)
        .replace(NO_KEY_KO, drop);
      const broken = WILL_NOT_WORK.test(original);
      if (freed && broken) {
        // "열쇠 없이는 작동하지 않는다"
        verdicts.push(unit.optional || unit.side ? 'unclear' : 'required');
        keySeen = true;
        continue;
      }
      if (freed && mainPlace) otherWay = true;
      if (INSTEAD_OF_KEY.test(sentence)) otherWay = true;
      // 앞 문장의 열쇠를 받아 "그것이 없으면 이렇게 된다"고 이어 말하는 문장
      if (keySeen && /^without (?:one|it|them|a key|a token)\b/i.test(sentence)) {
        if (broken) verdicts.push(unit.optional || unit.side ? 'unclear' : 'required');
        else otherWay = true;
        continue;
      }

      const m = KEY_ENV.exec(sentence) || KEY_WORDS.exec(sentence);
      if (!m) continue;
      keySeen = true;
      if (!unit.code && KEY_OR_OTHER.test(sentence)) {
        otherWay = true;
        verdicts.push('unclear');
        continue;
      }
      const isAction = unit.code ? KEY_IN_CODE.test(sentence) : KEY_ACTION.test(sentence.slice(0, m.index));
      verdicts.push(judgeMention(unit, sentence, m, isAction));
    }
  }
  return summarize(verdicts, otherWay, loginWay);
}

/**
 * AI 서비스의 로그인·구독이 열쇠를 대신한다고 말하는 문장인지 봅니다.
 * 선택 사항이거나 기능 하나에만 쓴다는 문장은 세지 않습니다. keySeen 은 같은 문단의 앞 문장에 열쇠가 나왔는지입니다.
 */
function saysKeyOrLogin(sentence, keySeen) {
  if (!AI_WORDS.test(sentence)) return false;
  // "열쇠를 넣습니다. 없으면 로그인해 둔 ○○을 씁니다."
  if (keySeen && /^without (?:one|it|them|a key|a token)\b/i.test(sentence)) return new RegExp(String.raw`\b${LOGIN_WAY}\b`, 'i').test(sentence) && !WILL_NOT_WORK.test(sentence);
  if (sentence.search(OPTIONAL_STATED) >= 0 || FEATURE_ONLY.test(sentence)) return false;
  return KEY_OR_LOGIN.test(sentence);
}

/** 열쇠(API 키)가 꼭 있어야 하는지만 봅니다(signals.requiresApiKey). */
export const detectRequiresApiKey = (text) => detectApiKeyNeed(text).level === 'required';

/**
 * Claude가 아닌 다른 서비스의 가입·로그인이 필요한지 봅니다. 주소 안의 글자(…/sign-up)는 보지 않습니다.
 * @param {string|object[]} input 설명서 글자, 또는 readUnits 의 결과
 * @param {{ skipAi?: boolean }} [options] skipAi: AI 서비스의 로그인은 세지 않습니다('AI 서비스의 열쇠나 로그인' 준비물이 이미 말하므로).
 * @returns {{ level: 'none'|'optional'|'required', clear: boolean }}
 */
export function detectAccountNeed(input, { skipAi = false } = {}) {
  const units = Array.isArray(input) ? input : readUnits(input);
  const verdicts = [];
  let otherWay = false;

  for (const unit of units) {
    if (unit.code) continue;
    for (const original of unit.sentences) {
      const sentence = original.replace(NO_ACCOUNT, () => {
        if (unit.main || unit.intro || unit.prereq) otherWay = true;
        return ' ';
      });
      const m = ACCOUNT_WORDS.exec(sentence) || SIGNED_IN_TOOL.exec(sentence);
      if (!m) continue;
      const around = sentence.slice(Math.max(0, m.index - 60), m.index + m[0].length + 60);
      if (/claude|anthropic/i.test(around) || (skipAi && AI_SERVICES.test(around))) continue;
      if (ACCOUNT_OR_OTHER.test(sentence)) {
        otherWay = true;
        verdicts.push('unclear');
        continue;
      }
      const isAction = /^(?:sign|creat|log)/i.test(m[0]) && ACTION_PLACE.test(sentence.slice(0, m.index));
      verdicts.push(judgeMention(unit, sentence, m, isAction));
    }
  }
  return summarize(verdicts, otherWay);
}
