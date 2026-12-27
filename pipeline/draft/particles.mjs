// 번역문에서 자리표시자(가린 코드·주소) 바로 뒤에 붙은 조사를 실제 낱말의 끝소리에 맞춥니다.
// AI는 ⟦I1⟧ 뒤에 무엇이 올지 모르므로 "`npm`를"처럼 어긋나는 일이 잦습니다.
// 조사만 바꾸고, 코드와 주소는 절대 건드리지 않습니다. 읽는 법이 확실하지 않으면 그대로 둡니다.
//   은/는, 이/가, 을/를, 과/와, 으로/로  (과는·와도, 으로는·로부터 처럼 뒤에 조사가 더 붙은 꼴 포함)

/** 끝소리 종류: 받침 없음 | ㄹ 받침 | 그 밖의 받침. 모르면 null */
export const NONE = 'none';
export const RIEUL = 'rieul';
export const BATCHIM = 'batchim';

const words = (kind, list) => list.split(' ').map((w) => [w, kind]);
// 아래 규칙만으로는 틀리거나 정할 수 없는 흔한 낱말. '?' 는 읽는 법이 갈려 손대지 않는 낱말입니다.
const WORDS = new Map([
  ...words(BATCHIM, 'git commit reddit input output set reset preset dataset subset get widget target budget bot chatbot robot chat format snapshot screenshot ticket socket websocket packet bucket market pocket net dotnet internet template prototype type private'),
  ...words(BATCHIM, 'app webapp whatsapp map sitemap roadmap step zip gzip snap desktop laptop top stop shop photoshop workshop tip chip clip drop crop up web tab lab gitlab job mac doc exec spec deck slack tiktok grok one'),
  ...words(NONE, 'readme me be he check github hub loop pipe scope recipe shape site website suite note vite update create delete write rewrite route remote execute generate complete date state translate validate evaluate paste byte quote activate migrate navigate lite sqlite webp mp4 deepseek root boot edit'),
  ...words(RIEUL, 'pr qr ocr asr kr'),
  ...words('?', 'dir mkdir var tar resume acme anime audit soup coup'),
]);

const LETTER = (ch) => (/[lr]/.test(ch) ? RIEUL : /[mn]/.test(ch) ? BATCHIM : NONE);

/** 영어 낱말(소문자) 하나의 끝소리. 한글로 옮겨 적는 흔한 방식에 따르고, 갈리면 null */
function wordSound(w) {
  if (WORDS.has(w)) return WORDS.get(w) === '?' ? null : WORDS.get(w);
  // 홀소리가 없으면 글자 이름으로 읽습니다(npm → 엔피엠, html → 에이치티엠엘).
  if (!/[aeiouy]/.test(w)) {
    if (w.length > 5) return null;
    return w.length > 1 && w.endsWith('r') ? null : LETTER(w.at(-1));
  }
  if (/[aiouy]$/.test(w)) return NONE;
  if (w.endsWith('e')) {
    if (/[aeiouy]e$/.test(w) || w === 'e') return NONE;
    if (!/[aeiouy].*e$/.test(w)) return null;
    if (w.endsWith('le')) return RIEUL; // file 파일, module 모듈
    if (/[mn]e$/.test(w)) return BATCHIM; // name 네임, line 라인
    if (/[tp]e$/.test(w)) return null; // site 사이트 / template 템플릿처럼 갈림
    return NONE; // code 코드, image 이미지, software 소프트웨어
  }
  if (w.endsWith('l')) return RIEUL;
  if (/[mn]$/.test(w)) return BATCHIM;
  if (w.endsWith('ng')) return /[aeiou]ng$/.test(w) ? BATCHIM : null;
  if (w.endsWith('r')) return w.length <= 3 ? null : NONE; // server 서버. 짧은 것은 약어일 수 있음
  if (/[dfghjqsvwxz]$/.test(w)) return NONE; // cloud 클라우드, config 컨피그, docs 독스, search 서치
  if (w.endsWith('t')) return /[bcdfghklmnprsx]t$/.test(w) ? NONE : null; // script 스크립트. chat·root 는 갈림
  if (w.endsWith('p')) return /[lmrs]p$/.test(w) ? NONE : /up$/.test(w) ? BATCHIM : null; // help 헬프, setup 셋업
  if (w.endsWith('k')) return /[lnrs]k$/.test(w) ? NONE : /(?:[aio]c|oo)k$/.test(w) ? BATCHIM : null; // link 링크, click 클릭, hook 훅
  if (w.endsWith('c')) return /[nr]c$/.test(w) ? NONE : w.endsWith('ic') ? BATCHIM : null; // sync 싱크, public 퍼블릭
  if (w.endsWith('b')) return w.endsWith('db') ? NONE : null; // mongodb 디비
  return null;
}

/** 이어진 영어 글자(대소문자 그대로)의 끝소리 */
function asciiSound(run) {
  const lower = run.toLowerCase();
  if (WORDS.has(lower)) return wordSound(lower);
  const seg = run.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g)?.at(-1) ?? run; // useState → State, OpenAI → AI
  const s = seg.toLowerCase();
  if (WORDS.has(s)) return wordSound(s);
  if (/^[A-Z]+$/.test(seg) && (seg.length <= 3 || !/[AEIOUY]/.test(seg))) {
    // 짧은 대문자는 글자 이름으로 읽습니다(API → 에이피아이, URL → 유알엘).
    return seg.length > 1 && seg.endsWith('R') ? null : LETTER(s.at(-1));
  }
  return wordSound(s);
}

const DIGIT = { 0: BATCHIM, 1: RIEUL, 2: NONE, 3: BATCHIM, 4: NONE, 5: NONE, 6: BATCHIM, 7: RIEUL, 8: RIEUL, 9: NONE };

/**
 * 글(코드·주소 원본 또는 보통 글)을 소리 내어 읽었을 때의 끝소리.
 * 돌려주는 값: 'none' | 'rieul' | 'batchim' | null(확신 없음)
 */
export function lastSound(value) {
  let s = String(value).trim().replace(/^`+|`+$/g, '').trim();
  for (let before = ''; before !== s; ) {
    before = s;
    s = s
      .replace(/(?<=[\p{L}\d])\(\)$/u, '') // run() → run
      .replace(/(?<=[\p{L}\d])["'”’]$/u, '')
      .replace(/([<[{][^<>[\]{}]*[\p{L}\d])[>\]}]$/u, '$1') // <name> → name
      .replace(/(?<=[\p{L}\d])\/$/u, ''); // .claude/ → claude
  }
  const ch = s.at(-1);
  if (!ch) return null;
  if (ch >= '가' && ch <= '힣') {
    const jong = (ch.charCodeAt(0) - 0xac00) % 28;
    return jong === 0 ? NONE : jong === 8 ? RIEUL : BATCHIM;
  }
  if (/\d/.test(ch)) {
    const token = /\S+$/.exec(s)[0];
    if (/^\d[\d.,:]*$/.test(token)) return DIGIT[ch];
    const run = /[A-Za-z]+\d+$/.exec(token)?.[0].toLowerCase();
    if (WORDS.has(run)) return WORDS.get(run);
    // 낱말에 붙은 숫자(v5, h2)는 한국어로도 영어로도 읽습니다. 두 읽기의 받침이 같은 것만 정합니다.
    return /[245]/.test(ch) && !/\d\d$/.test(s) ? NONE : null;
  }
  const run = /[A-Za-z]+$/.exec(s)?.[0];
  if (!run) return null;
  const prev = s.at(-run.length - 1);
  if (prev && /\p{L}/u.test(prev)) return null; // café 처럼 다른 글자가 섞인 낱말
  const sound = asciiSound(run);
  return prev && /\d/.test(prev) && sound !== NONE ? null : sound; // 10m, a1b2c
}

// [받침 있을 때, 없을 때]
const PAIRS = [['은', '는'], ['이', '가'], ['을', '를'], ['과', '와'], ['으로', '로']];
const BOTH = PAIRS.flatMap(([a, b]) => (a === '으로' ? ['으로\\(로\\)', '로\\(으로\\)', '\\(으\\)로'] : [`${a}\\(${b}\\)`, `${b}\\(${a}\\)`]));
const TAIL = '(?:(?:과|와)(?:는|도|의|만)|(?:으로|로)(?:는|도|만|의|서|써|부터))';
const PARTICLE = `(?:${BOTH.join('|')}|${TAIL}|은|는|이|가|을|를|과|와|으로|로)`;
// 자리표시자와 조사 사이에 올 수 있는 것: 닫는 꼬리표, 굵게·기울임 표시, 닫는 따옴표, 링크의 뒷부분
const CLOSERS = '(?:⟦H\\d+⟧|[*_~"\'”’」』>]|\\]\\(⟦U\\d+⟧\\)|\\]\\[[^\\]\\n]*\\])*';
const AFTER_MARK_RE = new RegExp(`⟦([IU]\\d+)⟧(${CLOSERS})(${PARTICLE})(?![가-힣A-Za-z0-9]|\\((?:은|는|이|가|을|를|과|와|으로|로)\\))`, 'g');

/** 조사 하나를 끝소리에 맞는 꼴로 바꿉니다. 끝소리를 모르면(null) 그대로 돌려줍니다. */
export function fitParticle(particle, sound) {
  if (sound === null) return particle;
  const flat = particle.replace(/^\(으\)로/, '로').replace(/\([^)]*\)$/, '');
  for (const [closed, open] of PAIRS) {
    const head = [closed, open].find((p) => flat.startsWith(p));
    if (!head) continue;
    const useOpen = sound === NONE || (closed === '으로' && sound === RIEUL);
    return (useOpen ? open : closed) + flat.slice(head.length);
  }
  return particle;
}

/**
 * 자리표시자를 되돌리기 직전의 번역문에서 조사를 맞춥니다.
 *   masked: 자리표시자가 든 번역문, map: maskMarkdown 의 map
 * 코드와 주소는 아직 자리표시자로 가려져 있으므로 이 함수가 손댈 수 없습니다.
 */
export function fixParticles(masked, map) {
  return String(masked).replace(AFTER_MARK_RE, (all, id, closers, particle) => {
    const value = map[id];
    if (value === undefined) return all;
    return `⟦${id}⟧${closers}${fitParticle(particle, lastSound(value))}`;
  });
}
