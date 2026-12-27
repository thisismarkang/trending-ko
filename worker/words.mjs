// 의견 글을 받기 전에 보는 규칙. 사이트(Cloudflare)와 이 PC 미리보기가 같은 파일을 씁니다. node: 부품을 부르지 않습니다.
// 완벽하게 거르려는 것이 아닙니다. 마지막에는 운영자가 읽고 올립니다.
//   거절하는 것: 인터넷 주소, 연락처, 번호, 채팅방으로 부르는 글, 운영자·회사를 흉내 낸 별명, 금지어
//   표시만 하는 것: 명령처럼 보임(command), 회사 자료처럼 보임(private), 사람 이름처럼 보임(person)

export const KINDS = ['howto', 'tried', 'skip', 'ask'];
export const NICK_MAX = 12;
export const BODY_MIN = 10;
export const BODY_MAX = 500;
export const REPLY_MAX = 500;

// 글 방향을 바꾸거나 눈에 보이지 않는 글자. 금지어를 피하거나 글을 다르게 보이게 하는 데 쓰입니다.
// 맨 뒤의 두 묶음(U+E0000대)은 글 속에 다른 글을 숨기는 데 쓰입니다. 읽는 운영자에게는 안 보이는데 복사하면 AI에게는 전해집니다.
const HIDDEN_CHARS = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0E\uFEFF\uFFA0\uFFF9-\uFFFB\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;
const CONTROL_CHARS = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029]/g;

/** 글자 수. 그림 글자 하나도 한 글자로 셉니다(저장소의 length 와 같은 방식). */
export const lengthOf = (s) => [...s].length;

/** 여러 줄 글을 다듬습니다. 보이지 않는 글자를 빼고, 빈 줄은 하나만 남깁니다. */
export function cleanText(v) {
  if (typeof v !== 'string') return '';
  return v
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(HIDDEN_CHARS, '')
    .replace(/\t/g, ' ')
    .replace(CONTROL_CHARS, '')
    .replace(/[ \u00A0\u3000]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 한 줄 글(별명, 까닭)을 다듬습니다. */
export const cleanLine = (v) => cleanText(v).replace(/\s+/g, ' ').trim();

// ---------- 인터넷 주소 ----------

const SCHEME = /\b(?:https?|hxxps?|ftp)\s*:\s*\/|(?:^|[^a-z0-9])www\s*\./i;
const TLDS = 'com|net|org|kr|jp|cn|ru|tw|hk|vn|io|ai|me|ly|gl|gg|to|cc|tv|co|us|uk|in|info|biz|shop|store|site|online|website|xyz|top|club|vip|live|fun|icu|link|page|pages|blog|app|dev|cloud|today|world|click|space|tech|work|pro|asia|mobi|win|bet|chat|life|one|news|red|run|cafe|email|center|zone|ws|la|im|be|de|fr|eu';
// 영문·숫자 뒤에 점이 오고 주소 끝자리가 붙은 것. README.md, Node.js, app.py 같은 파일·도구 이름은 끝자리가 달라 걸리지 않습니다.
const DOMAIN = new RegExp(`(?<![a-z0-9@])((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+(?:${TLDS}))(?![a-z0-9-])`, 'gi');
const HANGUL_DOMAIN = /[가-힣a-z0-9-]{1,30}\.(?:한국|닷컴|닷넷)(?![가-힣])/i;
const SPELLED_DOMAIN = /[a-z0-9-]{2,30}\s*(?:\(|\[)?\s*(?:점|닷|dot)\s*(?:\)|\])?\s*(?:com|net|kr|io|me)(?![a-z0-9])/i;
// 끝자리가 주소처럼 생겼지만 도구 이름인 것
const NOT_DOMAIN = new Set(['socket.io', 'draw.io', 'asp.net', 'vb.net', 'ml.net', 'paint.net', 'ado.net']);

function hasUrl(s) {
  if (SCHEME.test(s) || HANGUL_DOMAIN.test(s) || SPELLED_DOMAIN.test(s)) return true;
  for (const m of s.matchAll(DOMAIN)) if (!NOT_DOMAIN.has(m[1].toLowerCase())) return true;
  return false;
}

// ---------- 연락처와 번호 ----------

const EMAIL = /[a-z0-9._%+-]{1,64}\s*(?:@|\(at\)|\[at\])\s*[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/i;
const PHONES = [
  /(?<!\d)(?:\+?82[\s.-]?)?0?1[016789][\s.-]?\d{3,4}[\s.-]?\d{4}(?!\d)/, // 휴대폰
  /(?<!\d)0(?:2|[3-6]\d|70|80|50\d?)[\s.)-]{1,2}\d{3,4}[\s.-]\d{4}(?!\d)/, // 지역 번호
  /(?<!\d)(?:15(?:22|33|44|66|77|88|99)|16(?:00|44|61|66|70|88|99)|18(?:00|11|33|55|77|99))[\s-]\d{4}(?!\d)/, // 대표 번호
];
const RESIDENT = /(?<!\d)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\s?-?\s?[1-8]\d{6}(?!\d)/;
const CARD = /(?<!\d)(?:\d{4}[\s-]){3}\d{4}(?!\d)/;
const DASHED_NUMBER = /(?<!\d)\d{2,6}-\d{2,6}-\d{2,8}(?:-\d{1,6})?(?!\d)/g;
const BANK = /(?:계좌|은행|뱅크|농협|입금|송금)[^\d\n]{0,12}\d(?:[\s-]?\d){8,}/;
const ISO_DATE = /^(?:19|20)\d{2}-\d{1,2}-\d{1,2}(?!\d)/;

function hasNumber(s) {
  if (RESIDENT.test(s) || CARD.test(s) || BANK.test(s)) return true;
  // 계좌 모양: 붙임표로 이은 숫자가 모두 10자리 이상(날짜 2026-12-27 은 걸리지 않습니다)
  for (const m of s.matchAll(DASHED_NUMBER)) if (!ISO_DATE.test(m[0]) && m[0].replace(/\D/g, '').length >= 10) return true;
  return false;
}

// ---------- 채팅방으로 부르는 글 ----------
// "텔레그램 봇을 만드는 도구"처럼 이름만 나온 글은 막지 않습니다.
const CALL = '(?:오세요|연락|문의|들어오|입장|참여|상담|주세요|추가|검색|환영|아이디|id\\b|[:@])';
const CHAT_INVITES = [
  new RegExp(`오픈\\s*(?:채팅|카톡|톡)[^.\\n]{0,12}${CALL}`, 'i'),
  new RegExp(`(?:텔레그램|텔레|텔그|telegram)\\s*(?:방|채널)?\\s*(?:으로|로|에)?\\s*${CALL}`, 'i'),
  new RegExp(`(?:카톡|카카오톡|라인|위챗|디스코드|디코)\\s*(?:방|서버)?\\s*(?:으로|로)?\\s*(?:연락|문의|상담|추가|아이디|id\\b|[:@])`, 'i'),
  /open\s*\.?\s*kakao|\bt\s*\.\s*me\b/i,
];

// ---------- 별명 ----------
const FAKE_NICKS = [
  '운영자', '운영팀', '운영진', '관리자', '관리인', '사이트주인', '주인장', '고객센터', '공식', '개발팀', '제작자', '만든사람', '원작자',
  'admin', 'operator', 'moderator', 'webmaster', 'official', 'support',
  'anthropic', '앤트로픽', '앤스로픽', 'claude', '클로드', 'openai', '오픈ai', 'chatgpt', '챗gpt', '챗지피티', 'google', '구글', 'github', '깃허브', '깃헙',
  'microsoft', '마이크로소프트', 'naver', '네이버', 'kakao', '카카오', 'cloudflare',
];

// ---------- 금지어 ----------
// 두 글자짜리는 엉뚱한 낱말에 걸리기 쉽습니다("글씨 발표", "질병 신고"). 그래서 띄어 쓰지 않은 한 덩어리 안에서만 봅니다.
const WORDS_IN_ONE = [
  '씨발', '씨팔', '씨빨', '시발놈', '시발년', '시발새', '개새끼', '개색기', '새끼야', '병신아', '병신같', '병신새', '지랄하', '지랄마', '좆같', '좆까', '니애미', '니미럴', '느금마',
  '미친년', '미친놈', '걸레년', '창녀', '한남충', '김치녀', '맘충', '짱깨', '쪽바리', '틀딱충', '섹스', '야동사이트', '조건만남', '물뽕',
];
// 세 글자가 넘는 말은 띄어쓰기와 기호를 지운 글에서도 봅니다("카 지 노").
const WORDS_LOOSE = [
  '카지노', '바카라', '토토사이트', '사설토토', '스포츠토토', '먹튀검증', '온라인슬롯', '파워볼게임', '파워볼사이트', '홀덤사이트',
  '필로폰', '대마초판매', '비아그라', '시알리스', '졸피뎀', '출장안마', '출장마사지', '성인용품', '음란영상', '몰카영상',
  '작업대출', '급전대출', '통장매입', '통장대여', '주식리딩방', '코인리딩방', '고수익알바',
  'pornhub', 'motherfucker', 'fuckyou',
];

const squeeze = (s) => s.toLowerCase().replace(/[^\p{L}]/gu, '');

/** 한 글자씩 띄어 쓴 것("ㅇ ㅇ ㅇ")은 붙여서 한 덩어리로 봅니다. */
function chunks(s) {
  const out = [];
  let run = '';
  for (const part of s.split(/\s+/)) {
    const w = squeeze(part);
    if (!w) continue;
    out.push(w);
    if (lengthOf(w) === 1) run += w;
    else {
      if (run.length > 1) out.push(run);
      run = '';
    }
  }
  if (run.length > 1) out.push(run);
  return out;
}

function hasBadWord(s) {
  const all = squeeze(s);
  if (WORDS_LOOSE.some((w) => all.includes(w))) return true;
  const parts = chunks(s);
  return WORDS_IN_ONE.some((w) => parts.some((p) => p.includes(w)));
}

// ---------- 표시만 하는 것 ----------
const COMMAND = /(?:^|[\s`'"(>$])(?:curl|wget|npx|npm|pnpm|yarn|pip3?|pipx|uvx?|brew|sudo|git\s+clone|irm|iwr|iex|invoke-webrequest|powershell|bash|sh|zsh|chmod|docker|winget|choco|scoop|apt(?:-get)?|cargo|node|python3?|rm\s+-\w+|del\s+\/\w)\s+\S|\|\s*(?:sh|bash|iex)\b|\$\(|&&/im;
const PRIVATE = /사내\s|사내망|대외비|기밀|우리\s*회사|저희\s*회사|거래처|고객\s*(?:명단|정보|목록)|사번|내부\s*(?:자료|문서)|급여|연봉/;
const PERSON = /[가-힣]{2,4}\s*(?:대리|과장|차장|부장|팀장|이사|대표|사원|주임|교수|선생)(?:님|이|가|은|는|께|한테|에게|\s|$)|[가-힣]{3}\s?씨(?:가|는|도|의|에게|한테|\s|$)/;

export function flagsOf(body) {
  const s = body.normalize('NFKC');
  return [COMMAND.test(s) ? 'command' : '', PRIVATE.test(s) ? 'private' : '', PERSON.test(s) ? 'person' : ''].filter(Boolean);
}

// ---------- 한 번에 보기 ----------

const MESSAGE = {
  url: '인터넷 주소는 받지 않습니다. 주소 대신 사이트나 메뉴 이름으로 적어 주세요.',
  contact: '연락처나 번호로 보이는 글자가 있습니다. 전화번호, 메일, 계좌 같은 번호를 빼고 다시 보내 주세요.',
  invite: '채팅방이나 메신저로 부르는 글은 받지 않습니다.',
  word: '쓸 수 없는 말이 들어 있습니다. 다른 말로 고쳐 주세요.',
  nick: '운영자나 회사로 보이는 별명은 쓸 수 없습니다. 다른 별명을 적거나 비워 두세요.',
};
const problem = (code, message = MESSAGE[code]) => ({ ok: false, code, message });

/**
 * 방문자가 보낸 말머리·별명·글을 봅니다.
 * 돌려주는 값: { ok: true, kind, nick, body, flags } 또는 { ok: false, code, message }
 */
export function checkVoice(input) {
  const kind = input?.kind;
  if (!KINDS.includes(kind)) return problem('kind', '말머리를 하나 골라 주세요.');
  const nick = cleanLine(input.nick ?? '');
  const body = cleanText(input.body ?? '');
  if (lengthOf(nick) > NICK_MAX) return problem('nick', `별명은 ${NICK_MAX}자까지입니다.`);
  const length = lengthOf(body);
  if (length < BODY_MIN) return problem('short', `글은 ${BODY_MIN}자 이상 적어 주세요.`);
  if (length > BODY_MAX) return problem('long', `글은 ${BODY_MAX}자까지입니다. 지금 ${length}자입니다.`);

  // 전각 글자(ｗｗｗ)나 동그라미 숫자로 바꿔 쓴 것도 같은 글자로 봅니다.
  const plainNick = nick.normalize('NFKC');
  const plainBody = body.normalize('NFKC');
  const squeezedNick = plainNick.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (FAKE_NICKS.some((w) => squeezedNick.includes(w))) return problem('nick');
  for (const s of [plainNick, plainBody]) {
    if (EMAIL.test(s)) return problem('contact');
    if (hasUrl(s)) return problem('url');
    if (PHONES.some((re) => re.test(s)) || hasNumber(s)) return problem('contact');
    if (CHAT_INVITES.some((re) => re.test(s))) return problem('invite');
    if (hasBadWord(s)) return problem('word');
  }
  return { ok: true, kind, nick, body, flags: flagsOf(body) };
}
