// 번역하기 전에 설명서에서 후원사 구역을 빼고, 링크의 추적·추천인 꼬리표를 뗍니다(계약 2.7).
// 같은 함수를 새 초안(번역 요청을 만들 때), 검사(원문과 번역문을 견줄 때), 이미 만든 번역 다듬기(clean-translation.mjs)가 함께 씁니다.
//
//   sponsorRanges(글)      후원사 구역의 자리. 제목으로 찾습니다(아래 SPONSOR_TITLE).
//   promoPlan(글)          제목 없이 섞인 후원·홍보 문단. 후원받는 곳(PayPal, Patreon 등)으로 가는 링크와,
//                          "우리의 새 스킬을 보세요", "다른 프로젝트"로 시작하는 짧은 소개 문단을 찾습니다
//   removeSponsors(글)     위 두 가지를 뺀 글
//   cleanLinks(글)         링크의 꼬리표를 뗀 글. 코드 구역과 `짧은 코드`는 건드리지 않습니다
//   suspectReferrals(글)   추천인 주소일 수 있지만 뗄 수 없는 주소(/ref/이름, /invite/번호). 사람이 봅니다
//   translationSource(글)  번역할 원문: 후원·홍보 빼기 → 길면 구역 끝에서 자르기 → 꼬리표 떼기
//   removeMatchingSections(원문, 번역문)  원문의 후원사 구역에 해당하는 번역문 구역을 뺌
//   removeMatchingPromos(원문, 번역문)    원문의 후원·홍보 문단에 해당하는 번역문 문단을 뺌
//   removeMatchingSponsors(원문, 번역문)  위 두 가지를 차례로
//
// 후원받는 곳으로 가는 링크도, 정해 둔 첫머리도 없는 홍보 문장은 찾지 못합니다. 그런 글의 링크는 꼬리표만 뗍니다.
import { splitFences } from './text.mjs';
import { findHeadings, clipSections } from './sections.mjs';
import { maskMarkdown, restore } from './placeholders.mjs';

// 후원사·후원 구역의 제목. 기능 이름(SponsorBlock, "Google Ads 만들기")에 속지 않게 낱말 경계와 자리를 봅니다.
const SPONSOR_TITLE = new RegExp(
  [
    String.raw`\b(?:sponsors?|sponsored|sponsorships?|sponsoring|backers?|patrons|advertisers?)\b`,
    String.raw`^\W*(?:proudly |kindly |generously )?supported by(?: (?:our|these|the)\b.*)?\W*$`,
    String.raw`^\W*(?:(?:our|project|become an?|the) )*(?:supporters?|partners?|donors?|affiliates?)\W*$`,
    String.raw`^\W*(?:donate|donations?|donating|buy (?:me|us) an? (?:coffee|beer)|advertisements?|affiliate links?|special offers?)\b`,
    '후원|스폰서|협찬',
    '赞助|贊助|支持者|捐赠|捐贈|打赏|^\\W*(?:广告|廣告|推广)\\W*$',
    'スポンサー|支援者|寄付',
  ].join('|'),
  'iu',
);
const MAX_SPONSOR_TITLE = 60;

/** 후원사 구역의 제목인지 */
export function isSponsorTitle(title) {
  const t = String(title ?? '').trim();
  return t !== '' && [...t].length <= MAX_SPONSOR_TITLE && SPONSOR_TITLE.test(t);
}

/** <details> 안의 구역이 끝나는 자리(짝이 되는 </details> 뒤). 짝이 없으면 -1. */
function detailsEnd(md, from) {
  let depth = 0;
  const re = /<(\/?)details\b[^<>]*>/gi;
  re.lastIndex = from;
  for (let m = re.exec(md); m; m = re.exec(md)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return m.index + m[0].length;
    if (depth < 0) return m.index; // 여는 꼬리표가 앞에 있던 경우: 닫는 꼬리표 바로 앞까지
  }
  return -1;
}

/**
 * 후원사 구역의 자리를 찾습니다. 제목부터, 같은 크기나 더 큰 다음 제목 바로 앞까지입니다.
 * 글의 첫 큰 제목(저장소 이름)은 구역으로 보지 않습니다. 구역이 글의 절반을 넘으면 바로 다음 제목까지만 봅니다.
 * 돌려주는 값: [{ start, end, title, index }]  — index 는 findHeadings(…, { summary: true }) 에서 몇 번째 제목인지
 */
export function sponsorRanges(md) {
  const s = String(md);
  const heads = findHeadings(s, { summary: true });
  const out = [];
  heads.forEach((h, index) => {
    if (!isSponsorTitle(h.title) || (index === 0 && h.level === 1)) return;
    if (out.length && h.start < out.at(-1).end) return; // 이미 뺀 구역 안의 작은 제목
    let end;
    if (h.level === 7) {
      end = detailsEnd(s, h.start);
      if (end < 0) end = heads[index + 1]?.start ?? s.length;
    } else {
      end = heads.slice(index + 1).find((x) => x.level <= h.level)?.start ?? s.length;
      if (end - h.start > s.length / 2) end = heads[index + 1]?.start ?? s.length;
    }
    out.push({ start: h.start, end, title: h.title, index });
  });
  return out;
}

function cut(md, ranges) {
  let out = '';
  let pos = 0;
  for (const r of ranges) {
    out += md.slice(pos, r.start);
    pos = r.end;
  }
  return out + md.slice(pos);
}

/** 후원사 구역과 후원·홍보 문단을 뺍니다. 돌려주는 값: { text, titles: 뺀 구역의 제목들, promos: 뺀 문단·링크의 수 } */
export function removeSponsors(md) {
  const s = String(md);
  const ranges = sponsorRanges(s);
  const text = cut(s, ranges);
  const plan = promoPlan(text);
  return { text: applyPromoPlan(text, plan), titles: ranges.map((r) => r.title), promos: plan.count };
}

// ───────────────────────── 제목 없는 후원·홍보 문단 ─────────────────────────

// 후원금을 받는 곳. 이리로 가는 링크는 도구를 설명하는 글이 아닙니다.
const DONATE_HOST = String.raw`(?:www\.)?(?:paypal\.me|paypal\.com\/(?:donate|paypalme|ncp\/payment|cgi-bin\/webscr)|buymeacoffee\.com|buymeacoff\.ee|ko-fi\.com|patreon\.com|opencollective\.com|liberapay\.com|afdian\.(?:net|com|tv)|donate\.stripe\.com|github\.com\/sponsors)`;
const DONATE_RE = new RegExp(String.raw`(?<![A-Za-z0-9.-])${DONATE_HOST}(?=\/?[?]|\/[A-Za-z0-9_@%.-])`, 'i');
// 글자 없이 나란히 놓인 링크·배지 하나: <a …>…</a>, [![배지](…)](…), [글](…)
const LINK_RE = /<a\b[^<>]*>[\s\S]*?<\/a\s*>|\[!\[[^\]\n]*\]\([^()\n]*\)\]\([^()\n]*\)|(?<!!)\[[^\[\]\n]*\]\([^()\n]*\)/gi;
const TAG_RE = /<\/?([A-Za-z][A-Za-z0-9-]*)\b[^<>]*?(\/?)>/g;
const VOID_TAGS = new Set(['area', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const ITEM_RE = /^[ \t]*(?:>[ \t]?)*[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]/m;
const ROW_RE = /^[ \t]*(?:>[ \t]?)*[ \t]*\|/;
const REF_DEF_LINE = /^[ \t]{0,3}\[[^\]\n]+\]:[ \t]*\S.*$/gm;
const BOX_TAG = /<(?:p|div|table|td|th|ul|ol|li|section|center|details|h[1-6])\b/gi;
const RULE_RE = /^[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|<hr\b[^<>]*>)[ \t]*$/i;

// 만든 사람의 다른 제품을 알리는 문단의 첫머리. 그 줄 전체가 이 말일 때만 봅니다("Other tools you need: ffmpeg" 같은 설명에 속지 않게).
const PROMO_LEAD = new RegExp(
  [
    String.raw`^\W*(?:also\W+)?(?:check\s+out|try|see|explore|discover|introducing|meet)\s+(?:our|my)\s+(?:brand\s+)?(?:new(?:est)?|other|latest|sister)\s+(?:[\w-]+\s+){0,2}[\w-]+\W*$`,
    String.raw`^\W*(?:(?:our|my|more|see)\s+){0,2}other\s+(?:projects|products|apps|skills)(?:\s+(?:by|from)\s+(?:us|me|the\s+(?:author|team)|our\s+team))?\W*$`,
  ].join('|'),
  'iu',
);
const MAX_PROMO_BLOCKS = 12; // 가로줄 사이의 홍보가 이보다 길면 첫 문단만 뺍니다.

/**
 * 글을 빈 줄로 나눈 문단들. 코드 구역은 한 덩이이고, 제목은 따로 한 문단입니다. 다음 문단 앞의 빈 줄까지 그 문단에 넣습니다.
 * 돌려주는 값: [{ start, end, text, code, heading }]  — text 는 끝의 빈 줄을 뺀 글
 */
function blocksOf(md) {
  const s = String(md);
  const starts = new Map(); // 자리 -> 'code' | 'heading' | ''
  let base = 0;
  for (const part of splitFences(s)) {
    if (part.code) starts.set(base, 'code');
    else for (const m of part.text.matchAll(/(?<=^(?:[ \t]*\n)?|\n[ \t]*\n)(?![ \t]*(?:\n|$))/g)) starts.set(base + m.index, '');
    base += part.text.length;
  }
  for (const h of findHeadings(s)) {
    starts.set(h.start, 'heading');
    const line = s.indexOf('\n', h.end);
    if (line >= 0 && !starts.has(line + 1) && /^[ \t]*\S/.test(s.slice(line + 1, line + 200))) starts.set(line + 1, '');
  }
  const list = [...starts].sort((a, b) => a[0] - b[0]);
  return list.map(([start, kind], i) => {
    const end = list[i + 1]?.[0] ?? s.length;
    return { start, end, text: s.slice(start, end).trimEnd(), code: kind === 'code', heading: kind === 'heading' };
  });
}

/** 꼬리표와 기호를 걷어 낸 보통 글 */
const bare = (text) => text.replace(/!\[[^\]\n]*\]\([^()\n]*\)/g, ' ').replace(/<[^<>]*>/g, ' ').replace(/&[a-z]+;|&#\d+;/gi, ' ');
const hasWords = (text) => /\p{L}{2,}/u.test(bare(text));
/** 눈에 보이는 것(글자, 그림, 링크)이 남아 있는지 */
const isEmpty = (text) => !/<(?:img|picture|video|svg|iframe|a)\b|!\[|\]\(/i.test(text) && !/[\p{L}\p{N}]/u.test(bare(text));

/** HTML 꼬리표가 그 문단 안에서 짝이 맞는지. 맞지 않는 문단을 통째로 빼면 뒤의 모양이 무너집니다. */
function isBalanced(text) {
  const open = [];
  for (const m of text.matchAll(TAG_RE)) {
    const name = m[1].toLowerCase();
    if (VOID_TAGS.has(name) || m[2]) continue;
    if (!m[0].startsWith('</')) open.push(name);
    else if (open.pop() !== name) return false;
  }
  return open.length === 0;
}

/** 문단에서 후원받는 곳으로 가는 링크(배지)만 뺍니다. 곁에 있던 구분 기호와, 비게 된 줄도 함께 뺍니다. */
function cutDonateLinks(text) {
  let out = '';
  let pos = 0;
  for (const m of text.matchAll(LINK_RE)) {
    if (!DONATE_RE.test(m[0])) continue;
    let from = m.index;
    let to = from + m[0].length;
    const before = /[ \t]*[·|•][ \t]*$/.exec(text.slice(pos, from));
    const after = /^[ \t]*[·|•][ \t]*/.exec(text.slice(to));
    if (before) from -= before[0].length;
    else if (after) to += after[0].length;
    const lineStart = text.lastIndexOf('\n', from - 1) + 1;
    const lineEnd = text.indexOf('\n', to);
    if (lineStart >= pos && lineEnd >= 0 && text.slice(lineStart, from).trim() === '' && text.slice(to, lineEnd).trim() === '') {
      from = lineStart;
      to = lineEnd + 1;
    }
    out += text.slice(pos, from);
    pos = to;
  }
  return out + text.slice(pos);
}

const maskCode = (text) => text.replace(/`+[^`\n]*`+/g, ' ');
const isDonate = (text) => DONATE_RE.test(maskCode(text));

/** 목록·표에서 후원받는 곳으로 가는 줄(이어지는 줄 포함)만 뺍니다. 남은 항목이 없으면 ''. */
function cutDonateItems(text) {
  const items = [];
  for (const line of text.split(/(?<=\n)/)) {
    if (!items.length || ITEM_RE.test(line) || ROW_RE.test(line)) items.push(line);
    else items[items.length - 1] += line;
  }
  const left = items.filter((x) => !isDonate(x)).join('').trimEnd();
  // 표는 머리와 구분 줄만, 목록은 앞의 안내 글만 남으면 전체를 뺍니다.
  return ROW_RE.test(text) ? (left.split('\n').length <= 2 ? '' : left) : ITEM_RE.test(left) ? left : '';
}

/** 문단 하나에서 후원 부탁을 뺀 글. 뺄 것이 없으면 그대로, 문단 전체를 빼야 하면 ''. 어느 나라 말로 옮겼든 같은 곳을 뺍니다. */
function withoutDonation(text) {
  // "[이름]: 주소" 줄은 다른 곳에서 이름으로 부르므로 건드리지 않습니다.
  if (!isDonate(text.replace(REF_DEF_LINE, ''))) return text;
  if (ITEM_RE.test(text) || ROW_RE.test(text)) return cutDonateItems(text);
  // 머리말 전체를 한 상자에 넣은 것처럼 여러 덩이가 든 HTML 은 링크만 뺍니다(소개 글까지 빠지지 않게).
  const oneBox = (text.match(BOX_TAG) || []).length <= 1;
  if (oneBox && hasWords(text.replace(LINK_RE, ' ')) && isBalanced(text)) return '';
  const left = cutDonateLinks(text);
  return isEmpty(left) && isBalanced(left) ? '' : left;
}

/**
 * 뺄 후원·홍보 문단을 고릅니다.
 *   1) 후원받는 곳으로 가는 링크: 글과 함께 있으면 문단째, 배지만 나란히 있으면 그 배지만, 목록·표에서는 그 줄만.
 *   2) 만든 사람의 다른 제품 소개: 첫 줄이 PROMO_LEAD 이고 링크가 있는 문단. 앞뒤가 가로줄(---)이면 그 사이를 함께 뺍니다.
 * 코드와 제목은 건드리지 않습니다. 돌려주는 값: { total: 문단 수, drop: Set(빼는 문단 번호), edit: Set(링크만 빼는 문단 번호), count }
 */
export function promoPlan(md) {
  const blocks = blocksOf(md);
  const drop = new Set();
  const edit = new Set();
  const isRule = (b) => b !== undefined && !b.code && RULE_RE.test(b.text);
  blocks.forEach((b, i) => {
    if (b.code || b.heading || drop.has(i)) return;
    const left = withoutDonation(b.text);
    if (left === '') drop.add(i);
    else if (left !== b.text) edit.add(i);
    const lead = b.text.split(/\n|<br\s*\/?>/i).map((x) => bare(x).trim()).find((x) => x !== '') ?? '';
    if (!PROMO_LEAD.test(lead) || !/<a\b|\]\(|https?:\/\//i.test(b.text) || !isBalanced(b.text)) return;
    let last = i;
    if (isRule(blocks[i - 1])) {
      const next = blocks.findIndex((x, k) => k > i && (x.heading || x.code || isRule(x)));
      // 가로줄로 끝나면 그 줄까지 뺍니다(가로줄이 두 번 이어지지 않게).
      if (next > 0 && next - i <= MAX_PROMO_BLOCKS && isRule(blocks[next]) && isBalanced(blocks.slice(i, next).map((x) => x.text).join('\n'))) last = next;
    }
    for (let k = i; k <= last; k++) {
      drop.add(k);
      edit.delete(k);
    }
  });
  return { total: blocks.length, drop, edit, count: drop.size + edit.size };
}

/** 고른 문단을 뺍니다. */
function applyPromoPlan(md, plan) {
  if (!plan.count) return md;
  const blocks = blocksOf(md);
  let out = md.slice(0, blocks[0]?.start ?? 0);
  blocks.forEach((b, i) => {
    if (plan.drop.has(i)) return;
    const whole = md.slice(b.start, b.end);
    out += plan.edit.has(i) ? withoutDonation(b.text) + whole.slice(b.text.length) : whole;
  });
  return out;
}

/**
 * 원문의 후원·홍보 문단에 해당하는 문단을 번역문에서 뺍니다(예전에 만든 번역 다듬기용).
 * 번역은 문단의 차례를 그대로 두므로 몇 번째 문단인지로 짝을 찾습니다. 문단 수가 다르면 null(자동으로 뺄 수 없음).
 * 돌려주는 값: { text, count: 뺀 문단·링크의 수 }
 */
export function removeMatchingPromos(source, translated) {
  const plan = promoPlan(source);
  if (!plan.count) return { text: String(translated), count: 0 };
  if (blocksOf(translated).length !== plan.total) return null;
  return { text: applyPromoPlan(String(translated), plan), count: plan.count };
}

// ───────────────────────── 링크의 꼬리표 ─────────────────────────

// 누가 보냈는지 적는 꼬리표. 주소가 가리키는 곳을 바꾸지 않는 것만 넣습니다.
const TRACKING = new Set(
  ('ref refer referer referrer referral referral_code referralcode ref_src ref_url ref_id refid ref_code refcode ref_cta ref_loc ref_page rf ytag ' +
    'aff affid aff_id aff_code affiliate affiliate_id affcode via fbclid gclid gbraid wbraid msclkid dclid yclid twclid ttclid igsh igshid mc_cid mc_eid ' +
    'spm _hsenc _hsmi vero_id mkt_tok coupon coupon_code promo promo_code promocode invite_code invitecode inviter').split(' '),
);
// 이름은 흔해서 값까지 봅니다: ?from=readme-en, ?source=github-readme
const README_TAG = /^(?:from|source|src)=(?:github[-_.]?)?readme(?:[-_.][A-Za-z0-9_.-]*)?$/i;
const isTracking = (part) => {
  const name = part.split('=')[0];
  return /^utm_/i.test(name) || TRACKING.has(name.toLowerCase()) || README_TAG.test(part);
};
// GitHub 같은 곳의 ref 는 가지 이름이라 뗄 수 없습니다.
const REF_IS_BRANCH = /(?:^|\.)(?:github\.com|githubusercontent\.com|gitlab\.com|bitbucket\.org|gitea\.com|codeberg\.org|gitee\.com)$/i;

const HOST = String.raw`(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}`;
const QUERY_RE = new RegExp(String.raw`(${HOST})((?::\d+)?(?:\/[^\s"'<>?#\[\]]*)?)\?([^\s"'<>()\[\]#]*)`, 'g');
// 추천인 주소: https://곳/ref/번호. 번호에 숫자가 있을 때만(설명서의 /ref/config 같은 쪽은 그대로).
const REF_PATH_RE = new RegExp(String.raw`(\/\/${HOST}(?::\d+)?)\/(?:ref|refer|referral|aff|affiliate)\/(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{4,}(?=\/?(?:$|[\s"'<>()\[\]?#]))`, 'gi');

/** 글 한 덩이 속 주소에서 꼬리표를 뗍니다(주소의 나머지는 한 글자도 바꾸지 않습니다). */
export function stripTracking(text) {
  return String(text)
    .replace(QUERY_RE, (all, host, rest, query) => {
      const parts = query.split(/(&amp;|&)/); // [값, 구분, 값, 구분, 값 …]
      const kept = [];
      let dropped = false;
      for (let i = 0; i < parts.length; i += 2) {
        const name = parts[i].split('=')[0];
        if (isTracking(parts[i]) && !(name.toLowerCase() === 'ref' && REF_IS_BRANCH.test(host))) dropped = true;
        else kept.push({ sep: parts[i - 1] ?? '', value: parts[i] });
      }
      if (!dropped) return all;
      const left = kept.map((k, i) => (i === 0 ? '' : k.sep || '&') + k.value).join('');
      return `${host}${rest}${left ? `?${left}` : ''}`;
    })
    .replace(REF_PATH_RE, '$1');
}

/**
 * 마크다운의 링크·그림·HTML 꼬리표·글 속 주소에서 꼬리표를 뗍니다.
 * 코드는 그대로 둡니다. 따라 치는 명령은 원문과 한 글자도 다르면 안 되기 때문입니다.
 */
export function cleanLinks(md) {
  const { masked, map } = maskMarkdown(md);
  const next = Object.fromEntries(Object.entries(map).map(([id, v]) => [id, 'GHU'.includes(id[0]) ? stripTracking(v) : v]));
  return restore(masked, next);
}

// 추천인 주소일 수 있지만 자동으로 떼면 안 되는 모양: /ref/이름(설명서의 쪽일 수도 있음), /invite/번호(모임 초대일 수도 있음)
const SUSPECT_RE = new RegExp(String.raw`(?:https?:)?\/\/(${HOST})(?::\d+)?(?:\/[^\s"'<>()\[\]?#]*)?\/(?:ref|refer|referral|aff|affiliate|invite|invitation)\/[A-Za-z0-9_-]+(?=\/?(?:$|[\s"'<>()\[\]?#,]|\.(?:\s|$)))`, 'gi');
// 대화방 초대는 추천인 주소가 아닙니다.
const CHAT_HOST = /(?:^|\.)(?:discord\.com|discordapp\.com|discord\.gg|slack\.com|t\.me|telegram\.me|matrix\.to|gitter\.im)$/i;

/** 추천인 주소일 수 있어 사람이 봐야 하는 주소들(코드 안의 것은 뺍니다). 최대 10개. */
export function suspectReferrals(md) {
  const { map } = maskMarkdown(md);
  const out = new Set();
  for (const [id, v] of Object.entries(map)) {
    if (!'GHU'.includes(id[0])) continue;
    for (const m of v.matchAll(SUSPECT_RE)) if (!REF_IS_BRANCH.test(m[1]) && !CHAT_HOST.test(m[1])) out.add(m[0]);
  }
  return [...out].slice(0, 10);
}

/**
 * 번역할 원문을 만듭니다(보이는 글만 남긴 설명서를 넣습니다).
 * 돌려주는 값: { text, truncated, omittedSections, omittedTitles, sponsorsRemoved }
 *   앞의 네 칸은 clipSections 와 같고, sponsorsRemoved 는 후원사 구역이나 후원·홍보 문단을 하나라도 뺐는지입니다.
 */
export function translationSource(visible, max) {
  const { text, titles, promos } = removeSponsors(visible);
  const clip = clipSections(text, max);
  return { ...clip, text: cleanLinks(clip.text), sponsorsRemoved: titles.length + promos > 0 };
}

/**
 * 원문의 후원사 구역에 해당하는 구역을 번역문에서 뺍니다(예전에 만든 번역 다듬기용).
 * 번역은 제목의 차례와 크기를 그대로 두므로, 원문에서 몇 번째 제목인지로 짝을 찾습니다.
 *   source: 번역할 때 쓴 원문(후원사 구역이 든 것), translated: 번역문
 * 돌려주는 값: { text, removed: 뺀 구역의 제목들 }. 제목의 짝이 맞지 않으면 null(자동으로 뺄 수 없음).
 */
export function removeMatchingSections(source, translated) {
  const ko = String(translated);
  const ranges = sponsorRanges(source);
  if (!ranges.length) return { text: ko, removed: [] };
  const a = findHeadings(source, { summary: true });
  const b = findHeadings(ko, { summary: true });
  if (a.length !== b.length || a.some((h, i) => h.level !== b[i].level)) return null;
  const at = (pos) => {
    const next = a.findIndex((h) => h.start >= pos);
    return next < 0 ? ko.length : b[next].start;
  };
  const koRanges = ranges.map((r) => {
    const h = b[r.index];
    const end = a[r.index].level === 7 ? detailsEnd(ko, h.start) : at(r.end);
    return { start: h.start, end: end < 0 ? at(r.end) : end, title: h.title };
  });
  return { text: cut(ko, koRanges), removed: koRanges.map((r) => r.title) };
}

/** 번역문에서 후원사 구역과 후원·홍보 문단을 함께 뺍니다. 짝을 찾지 못하면 null. 돌려주는 값: { text, removed: 뺀 구역의 제목들, promos: 뺀 문단·링크의 수 } */
export function removeMatchingSponsors(source, translated) {
  const sections = removeMatchingSections(source, translated);
  if (!sections) return null;
  const promos = removeMatchingPromos(cut(String(source), sponsorRanges(source)), sections.text);
  return promos && { text: promos.text, removed: sections.removed, promos: promos.count };
}

/** 코드 밖에 추적·추천인 꼬리표가 남아 있는지 봅니다. */
export function hasTracking(md) {
  return cleanLinks(md) !== String(md);
}
