// 의견 남기기 API. 주소는 모두 /api/ 로 시작하고 JSON 으로 주고받습니다.
// 사이트(Cloudflare)와 이 PC 미리보기(tools/preview.mjs), 검수실이 같은 코드를 씁니다. 그래서 node: 부품을 부르지 않습니다.
//
// 바깥에서 받는 것(env)
//   DB               저장소(D1). 표는 migrations/ 에 있습니다.
//   ASSETS           만들어 둔 화면(dist/). 도구가 진짜 있는지 볼 때 씁니다.
//   TURNSTILE_SECRET 사람 확인의 비밀값. 없으면 글 받기가 저절로 닫힙니다.
//   ADMIN_KEY        운영자 주소의 열쇠. 없으면 운영자 주소는 모두 "없는 주소"입니다.
//   verifyHuman, now 이 PC 미리보기와 시험에서만 끼우는 함수입니다. Cloudflare 의 설정 값은 글자라서 함수를 넣을 수 없습니다.
//
// 지키는 것
//   - 접속 주소(IP)를 저장하지 않습니다. 하루짜리 소금과 섞어 바꾼 값만, 다음 날 지울 표에 적습니다.
//   - 지우기 번호는 저장하지 않습니다. 바꾼 값(SHA-256)만 둡니다.
//   - 방문자 글은 운영자가 올리기 전에는 어디에도 보이지 않습니다.
import { isValidSlug } from '../pipeline/lib/slug.mjs';
import { kstDate } from '../pipeline/lib/kst.mjs';
import { checkVoice, cleanText, cleanLine, lengthOf, flagsOf, KINDS, NICK_MAX, BODY_MAX, REPLY_MAX } from './words.mjs';

/** 하루 한도(한국 날짜로 셉니다) */
export const LIMITS = { voice: 5, site: 50, react: 60, report: 10, erase: 20 };
/** 두는 기간(날) */
export const KEEP_DAYS = { waiting: 14, held: 30, shown: 3 * 365, log: 180 };
/** 서로 다른 접속 몇 곳에서 신고하면 저절로 가리는지 */
export const AUTO_HOLD_REPORTS = 3;
export const BODY_LIMIT_BYTES = 4096;
/** 사람 확인(Turnstile)에 붙이는 이름. 화면 쪽(build/assets/voices.js)과 같아야 합니다. */
export const HUMAN_ACTION = 'voice';
export const HUMAN_CHECK_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const REACTIONS = ['tried', 'helped', 'skip'];
const REPORT_WHYS = ['ad', 'abuse', 'private', 'wrong', 'etc'];
const SWITCHES = ['show', 'react', 'write'];
const DAY = 86400;
const LIST_MAX = 50;
const MINE_MAX = 10;
// 헷갈리는 0·1·I·L·O·U 를 뺀 글자
const CODE_CHARS = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const KEY_RE = /^[2-9A-HJKMNP-TV-Z]{16}$/;
const ID_RE = /^[2-9a-hjkmnp-tv-z]{16}$/;
const DEVICE_RE = /^[A-Za-z0-9_-]{32}$/;

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const fail = (status, code, message) => {
  throw new ApiError(status, code, message);
};

function json(status, data, { cache = 0, headers = {} } = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cache > 0 ? `public, max-age=${cache}` : 'no-store',
      'X-Robots-Tag': 'noindex',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  });
}

const notFound = () => json(404, { ok: false, code: 'not-found', message: '없는 주소입니다.' });

// ---------- 무작위 값과 바꾼 값 ----------

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));

/** 헷갈리지 않는 글자로 된 무작위 글 */
export function randomCode(n = 16) {
  let out = '';
  while (out.length < n) {
    for (const b of crypto.getRandomValues(new Uint8Array(n * 2))) {
      if (b < 240 && out.length < n) out += CODE_CHARS[b % CODE_CHARS.length]; // 240 이상을 버려 글자마다 나올 가능성을 같게 합니다.
    }
  }
  return out;
}

/** 지우기 번호: 소문자, 붙임표, 빈칸을 섞어 적어도 받습니다. 모양이 아니면 '' */
export function normalizeKey(v) {
  if (typeof v !== 'string' || v.length > 64) return '';
  const key = v.normalize('NFKC').toUpperCase().replace(/[^0-9A-Z]/g, '');
  return KEY_RE.test(key) ? key : '';
}

/** 길이를 드러내지 않게 견줍니다(둘 다 SHA-256 값). */
function sameHash(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** 접속 주소를 세는 단위로 바꿉니다. IPv6 는 한 집이 쓰는 앞 64비트만 봅니다. */
export function ipUnit(ip) {
  const s = String(ip || '').trim().toLowerCase();
  if (!s) return 'unknown';
  const v4 = s.match(/^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4) return v4[1];
  if (!s.includes(':')) return s;
  const [head, tail] = s.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = s.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':');
}

// ---------- 요청 하나를 다루는 데 필요한 것 ----------

function clock(env) {
  const ms = typeof env.now === 'function' ? env.now() : Date.now();
  const day = kstDate(new Date(ms));
  return { now: Math.floor(ms / 1000), day };
}

/** 하루짜리 소금과 접속 주소를 섞은 값(앞 32자). 소금은 날이 바뀌고 처음 치울 때 지웁니다. */
async function visitorTag(req, env, day) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(32)));
  const made = await env.DB.prepare('INSERT OR IGNORE INTO salts (day, salt) VALUES (?1, ?2)').bind(day, salt).run();
  // 그날 처음 무언가를 남길 때도 기간이 지난 것을 치웁니다. 매일 자동 실행이 멈춰도 하루짜리 값이 오래 남지 않습니다.
  if (made.meta?.changes > 0) await purge(env, clock(env)).catch(() => {});
  const row = await env.DB.prepare('SELECT salt FROM salts WHERE day = ?1').bind(day).first();
  // 자정에 걸치면 방금 만든 줄이 치워졌을 수 있습니다. 그때는 만든 값을 그대로 씁니다.
  return (await sha256(`${row?.salt ?? salt}|${ipUnit(req.headers.get('CF-Connecting-IP'))}`)).slice(0, 32);
}

/** 하루 한도에 하나를 더합니다. 이미 다 찼으면 false 이고, 그때는 저장소에 아무것도 쓰지 않습니다. */
async function take(env, day, act, tag, max) {
  const row = await env.DB.prepare(
    'INSERT INTO gate (day, act, tag, n) VALUES (?1, ?2, ?3, 1) ON CONFLICT (day, act, tag) DO UPDATE SET n = n + 1 WHERE n < ?4 RETURNING n',
  )
    .bind(day, act, tag, max)
    .first();
  return !!row;
}
const tooMany = (message) => fail(429, 'too-many', message);

const canAskHuman = (env) => typeof env.verifyHuman === 'function' || (typeof env.TURNSTILE_SECRET === 'string' && env.TURNSTILE_SECRET.trim() !== '');

/** 스위치. 사람 확인을 할 수 없으면 글 받기는 저절로 닫힙니다. */
async function switches(env) {
  const { results } = await env.DB.prepare("SELECT k, v FROM settings WHERE k IN ('show', 'react', 'write')").all();
  const on = Object.fromEntries(SWITCHES.map((k) => [k, results.some((r) => r.k === k && r.v === 'on')]));
  return { ...on, write: on.write && canAskHuman(env) };
}

/** 도구 화면이 진짜 있는지. 따로 목록을 두지 않고, 만들어 둔 화면이 있는지로 봅니다. */
async function toolExists(env, url, slug) {
  if (!isValidSlug(slug)) return false;
  const res = await env.ASSETS.fetch(new Request(new URL(`/tool/${slug}/`, url.origin)));
  return res.status === 200;
}
const needTool = async (env, url, slug) => {
  if (!(await toolExists(env, url, slug))) fail(404, 'no-tool', '이 도구를 찾지 못했습니다.');
};

/** 바꾸는 요청의 몸통. 우리 화면에서 온 JSON 이고 4KB 이하일 때만 받습니다. */
async function readBody(req, url, { needOrigin = true } = {}) {
  if (needOrigin && req.headers.get('Origin') !== url.origin) fail(403, 'origin', '이 사이트의 화면에서만 보낼 수 있습니다.');
  if (!/^application\/json\s*(?:;|$)/i.test(req.headers.get('Content-Type') || '')) fail(415, 'type', '보낸 글의 형식이 다릅니다.');
  if (Number(req.headers.get('Content-Length')) > BODY_LIMIT_BYTES) fail(413, 'too-big', '보낸 글이 너무 깁니다.');
  const parts = [];
  let size = 0;
  if (req.body) {
    const reader = req.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > BODY_LIMIT_BYTES) {
        await reader.cancel().catch(() => {});
        fail(413, 'too-big', '보낸 글이 너무 깁니다.');
      }
      parts.push(value);
    }
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    bytes.set(p, at);
    at += p.byteLength;
  }
  let data;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    data = null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400, 'shape', '보낸 글의 모양이 맞지 않습니다.');
  return data;
}

/** 사람 확인. 확인 서버가 답하지 않으면 받지 않습니다. 접속 주소는 보내지 않습니다. */
async function isHuman(env, token, url) {
  if (typeof env.verifyHuman === 'function') return (await env.verifyHuman(token)) === true;
  if (typeof token !== 'string' || !token || token.length > 2048) return false;
  try {
    const res = await fetch(HUMAN_CHECK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: env.TURNSTILE_SECRET.trim(), response: token }),
      signal: AbortSignal.timeout(5000),
    });
    const data = await res.json();
    return data?.success === true && data.hostname === url.hostname && data.action === HUMAN_ACTION;
  } catch {
    return false;
  }
}

// ---------- 자주 쓰는 문장 ----------

/** 도구 하나의 숫자를 새로 셉니다. */
const recount = (env, slug, now) =>
  env.DB.prepare(
    `INSERT INTO tallies (slug, tried, helped, skip, voices, updated_at)
     SELECT ?1,
       (SELECT COUNT(*) FROM reactions WHERE slug = ?1 AND what = 'tried'),
       (SELECT COUNT(*) FROM reactions WHERE slug = ?1 AND what = 'helped'),
       (SELECT COUNT(*) FROM reactions WHERE slug = ?1 AND what = 'skip'),
       (SELECT COUNT(*) FROM voices WHERE slug = ?1 AND status = 'shown'),
       ?2 WHERE true
     ON CONFLICT (slug) DO UPDATE SET tried = excluded.tried, helped = excluded.helped, skip = excluded.skip, voices = excluded.voices, updated_at = excluded.updated_at`,
  ).bind(slug, now);

const note = (env, { now, id, slug, act, why = '' }) =>
  env.DB.prepare('INSERT INTO mod_log (at, voice_id, slug, act, why) VALUES (?1, ?2, ?3, ?4, ?5)').bind(now, id, slug, act, why);

const countsOf = async (env, slug) => {
  const row = await env.DB.prepare('SELECT tried, helped, skip FROM tallies WHERE slug = ?1').bind(slug).first();
  return { tried: row?.tried ?? 0, helped: row?.helped ?? 0, skip: row?.skip ?? 0 };
};

const findVoice = (env, id) => (ID_RE.test(id) ? env.DB.prepare('SELECT * FROM voices WHERE id = ?1').bind(id).first() : null);

/**
 * 기간이 지난 것을 지웁니다. 하루 한 번만 돕니다(그날 처음 무언가를 남기거나, 숫자를 모아 가거나, 검수실을 열 때). 새 예약 작업을 만들지 않으려고 이렇게 합니다.
 * 지운 것이 있든 없든, 돌았으면 true
 */
export async function purge(env, { now, day }) {
  const last = await env.DB.prepare("SELECT v FROM settings WHERE k = 'purged_on'").first();
  if (last?.v === day) return false;
  const old = `(status IN ('waiting', 'rejected') AND created_at < ?1) OR (status = 'held' AND hold_until < ?2) OR (status = 'shown' AND created_at < ?3)`;
  const times = [now - KEEP_DAYS.waiting * DAY, now, now - KEEP_DAYS.shown * DAY];
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO mod_log (at, voice_id, slug, act, why) SELECT ?2, id, slug, 'expire', status FROM voices WHERE ${old}`).bind(...times),
    env.DB.prepare(`DELETE FROM voices WHERE ${old}`).bind(...times),
    env.DB.prepare("UPDATE tallies SET voices = (SELECT COUNT(*) FROM voices v WHERE v.slug = tallies.slug AND v.status = 'shown') WHERE voices > 0"),
    // 어제 것까지 모두 지웁니다. 하루를 더 두면 이틀을 넘기는 값이 생겨, 개인정보처리방침의 "길어도 이틀"과 어긋납니다.
    env.DB.prepare('DELETE FROM gate WHERE day < ?1').bind(day),
    env.DB.prepare('DELETE FROM salts WHERE day < ?1').bind(day),
    env.DB.prepare('DELETE FROM mod_log WHERE at < ?1').bind(now - KEEP_DAYS.log * DAY),
    env.DB.prepare("INSERT INTO settings (k, v) VALUES ('purged_on', ?1) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(day),
  ]);
  return true;
}

// ---------- 방문자용 ----------

async function listVoices(env, url, slug) {
  await needTool(env, url, slug);
  const open = await switches(env);
  const counts = await countsOf(env, slug);
  let items = [];
  if (open.show) {
    // 가린 글은 한 번이라도 보였던 것만 자리를 남깁니다. 올린 적이 없는 글은 있었다는 것도 알리지 않습니다.
    const { results } = await env.DB.prepare(
      `SELECT id, kind, nick, body, by_operator, reply, flags, status, created_at, decided_at FROM voices
       WHERE slug = ?1 AND (status = 'shown' OR (status = 'held' AND cleared_at IS NOT NULL))
       ORDER BY (status = 'shown' AND kind = 'howto') DESC, created_at DESC, id LIMIT ?2`,
    )
      .bind(slug, LIST_MAX)
      .all();
    items = results.map((r) =>
      r.status === 'held'
        ? { id: r.id, held: true, at: r.decided_at ?? r.created_at }
        : {
            id: r.id,
            kind: r.kind,
            nick: r.nick,
            body: r.body,
            byOperator: r.by_operator === 1,
            reply: r.reply,
            command: r.flags.split(' ').includes('command'),
            at: r.created_at,
          },
    );
  }
  return json(200, { ok: true, open: { react: open.react, write: open.write, show: open.show }, counts, items }, { cache: 60 });
}

async function summary(env) {
  const t = clock(env);
  await purge(env, t);
  const open = await switches(env);
  const waiting = await env.DB.prepare("SELECT COUNT(*) AS n FROM voices WHERE status = 'waiting'").first('n');
  const { results } = await env.DB.prepare('SELECT slug, tried, helped, skip, voices FROM tallies WHERE tried + helped + skip + voices > 0 ORDER BY slug').all();
  const tools = {};
  for (const r of results) tools[r.slug] = { tried: r.tried, helped: r.helped, skip: r.skip, voices: open.show ? r.voices : 0 };
  return json(200, { ok: true, at: t.now, waiting, tools }, { cache: 300 });
}

async function react(req, env, url, slug) {
  const data = await readBody(req, url);
  const { react: open } = await switches(env);
  if (!open) fail(503, 'closed', '지금은 누르기를 잠시 닫아 두었습니다.');
  await needTool(env, url, slug);
  if (!REACTIONS.includes(data.what) || typeof data.on !== 'boolean' || typeof data.device !== 'string' || !DEVICE_RE.test(data.device)) {
    fail(400, 'shape', '보낸 글의 모양이 맞지 않습니다.');
  }
  const { now, day } = clock(env);
  if (!(await take(env, day, 'react', await visitorTag(req, env, day), LIMITS.react))) tooMany('오늘은 많이 누르셨습니다. 내일 다시 눌러 주세요.');
  // 도구마다 다른 값이 되게 바꿔 적습니다. 그래서 한 기기가 어떤 도구들을 눌렀는지 이을 수 없습니다.
  const voter = (await sha256(`${slug}|${data.device}`)).slice(0, 32);
  const list = [];
  if (data.on) {
    // "도움 됐어요"와 "필요 없어요"는 하나만 켭니다.
    const other = { helped: 'skip', skip: 'helped' }[data.what];
    if (other) list.push(env.DB.prepare('DELETE FROM reactions WHERE slug = ?1 AND what = ?2 AND voter = ?3').bind(slug, other, voter));
    list.push(env.DB.prepare('INSERT OR IGNORE INTO reactions (slug, what, voter, day) VALUES (?1, ?2, ?3, ?4)').bind(slug, data.what, voter, day));
  } else {
    list.push(env.DB.prepare('DELETE FROM reactions WHERE slug = ?1 AND what = ?2 AND voter = ?3').bind(slug, data.what, voter));
  }
  await env.DB.batch([...list, recount(env, slug, now)]);
  return json(200, { ok: true, counts: await countsOf(env, slug) });
}

async function addVoice(req, env, url, slug) {
  const data = await readBody(req, url);
  const { write } = await switches(env);
  if (!write) fail(503, 'closed', '지금은 글을 받지 않습니다. 나중에 다시 들러 주세요.');
  await needTool(env, url, slug);
  // 사람 눈에 안 보이는 칸을 채웠으면 프로그램입니다. 성공한 것처럼 답하고 저장하지 않습니다.
  if (data.website !== undefined && data.website !== '') {
    return json(201, { ok: true, id: randomCode().toLowerCase(), status: 'waiting', deleteKey: randomCode() });
  }
  if (data.agree !== true) fail(422, 'agree', '만 14세 이상이고 약속을 읽었다는 칸에 표시해 주세요.');
  const voice = checkVoice(data);
  if (!voice.ok) fail(422, voice.code, voice.message);
  if (!(await isHuman(env, data.human, url))) fail(403, 'human', '사람 확인을 마치지 못했습니다. 화면을 새로 고친 뒤 다시 보내 주세요.');
  const { now, day } = clock(env);
  if (!(await take(env, day, 'voice', await visitorTag(req, env, day), LIMITS.voice))) tooMany(`글은 하루에 ${LIMITS.voice}개까지 받습니다. 내일 다시 남겨 주세요.`);
  if (!(await take(env, day, 'site', 'all', LIMITS.site))) tooMany('오늘은 의견이 많이 들어와 더 받지 못합니다. 내일 다시 남겨 주세요.');
  const id = randomCode().toLowerCase();
  const deleteKey = randomCode();
  await env.DB.prepare('INSERT INTO voices (id, slug, kind, nick, body, flags, key_hash, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)')
    .bind(id, slug, voice.kind, voice.nick, voice.body, voice.flags.join(' '), await sha256(`${id}|${deleteKey}`), now)
    .run();
  return json(201, { ok: true, id, status: 'waiting', deleteKey });
}

/** 지우기 번호가 맞는지 */
const keyMatches = async (row, key) => !!key && sameHash(row.key_hash, await sha256(`${row.id}|${key}`));

/** 내가 쓴 글이 지금 어떤 상태인지. 번호가 틀리거나 지워진 글은 둘 다 gone 으로 답합니다. */
async function mine(req, env, url) {
  const data = await readBody(req, url);
  if (!Array.isArray(data.items) || data.items.length > MINE_MAX) fail(400, 'shape', '보낸 글의 모양이 맞지 않습니다.');
  const items = [];
  for (const it of data.items) {
    const id = typeof it?.id === 'string' ? it.id : '';
    const row = await findVoice(env, id);
    const ok = row && (await keyMatches(row, normalizeKey(it.deleteKey)));
    items.push(ok ? { id, status: row.status, why: row.why } : { id: id.slice(0, 16), status: 'gone', why: '' });
  }
  return json(200, { ok: true, items });
}

async function deleteVoice(req, env, url, id) {
  const data = await readBody(req, url);
  const key = normalizeKey(data.deleteKey);
  if (!key) fail(400, 'key-shape', '지우기 번호는 영문과 숫자 16자입니다. 다시 확인해 주세요.');
  const { now, day } = clock(env);
  if (!(await take(env, day, 'erase', await visitorTag(req, env, day), LIMITS.erase))) tooMany('오늘은 더 시도할 수 없습니다. 내일 다시 하거나 문의에 알려 주세요.');
  const row = await findVoice(env, id);
  if (!row) fail(404, 'gone', '이미 지워졌거나 없는 글입니다.');
  if (!(await keyMatches(row, key))) fail(403, 'wrong-key', '지우기 번호가 맞지 않습니다.');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM voices WHERE id = ?1').bind(id),
    note(env, { now, id, slug: row.slug, act: 'erase', why: '쓴 분이 지움' }),
    recount(env, row.slug, now),
  ]);
  return json(200, { ok: true });
}

async function reportVoice(req, env, url, id) {
  const data = await readBody(req, url);
  if (!REPORT_WHYS.includes(data.why)) fail(400, 'shape', '신고하는 까닭을 하나 골라 주세요.');
  const { now, day } = clock(env);
  const tag = await visitorTag(req, env, day);
  if (!(await take(env, day, 'report', tag, LIMITS.report))) tooMany('오늘은 더 신고할 수 없습니다. 급한 일은 문의에 알려 주세요.');
  const row = await findVoice(env, id);
  if (!row || row.status !== 'shown') fail(404, 'gone', '이미 가렸거나 없는 글입니다.');
  await env.DB.prepare('INSERT OR IGNORE INTO reports (voice_id, tag, why, created_at) VALUES (?1, ?2, ?3, ?4)').bind(id, tag, data.why, now).run();
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE voice_id = ?1').bind(id).first('n');
  const held = n >= AUTO_HOLD_REPORTS;
  if (held) {
    await env.DB.batch([
      env.DB.prepare("UPDATE voices SET status = 'held', why = ?2, decided_at = ?3, hold_until = ?4 WHERE id = ?1 AND status = 'shown'").bind(id, '신고가 모임', now, now + KEEP_DAYS.held * DAY),
      note(env, { now, id, slug: row.slug, act: 'auto-hold', why: '신고가 모임' }),
      recount(env, row.slug, now),
    ]);
  }
  return json(200, { ok: true, held });
}

// ---------- 운영자용(검수실 서버만 부릅니다) ----------

/** 열쇠가 맞는지. 브라우저에서 온 요청(Origin 이 있는 요청)은 열쇠가 맞아도 받지 않습니다. */
async function isAdmin(req, env) {
  if (req.headers.has('Origin')) return false;
  if (typeof env.ADMIN_KEY !== 'string' || env.ADMIN_KEY.trim().length < 32) return false;
  const given = (req.headers.get('Authorization') || '').match(/^Bearer ([\x21-\x7e]{32,200})$/)?.[1] || '';
  return sameHash(await sha256(given), await sha256(env.ADMIN_KEY.trim()));
}

const adminItem = (r, reports) => ({
  id: r.id,
  slug: r.slug,
  kind: r.kind,
  nick: r.nick,
  body: r.body,
  status: r.status,
  flags: r.flags ? r.flags.split(' ') : [],
  why: r.why,
  byOperator: r.by_operator === 1,
  reply: r.reply,
  at: r.created_at,
  decidedAt: r.decided_at,
  holdUntil: r.hold_until,
  wasShown: r.cleared_at !== null,
  reports: reports[r.id] || {},
});

async function queue(env) {
  const t = clock(env);
  await purge(env, t); // 매일 자동 실행이 멈춰 있어도, 검수실을 열면 기간이 지난 글이 지워집니다.
  const { results: rows } = await env.DB.prepare(
    // 올린 글은 최근 200개만 보냅니다. 신고가 있는 글은 오래됐어도 빠뜨리지 않습니다.
    `SELECT * FROM voices WHERE status <> 'shown' OR id IN (SELECT voice_id FROM reports)
     UNION SELECT * FROM (SELECT * FROM voices WHERE status = 'shown' ORDER BY created_at DESC LIMIT 200)`,
  ).all();
  const { results: reportRows } = await env.DB.prepare('SELECT voice_id, why, COUNT(*) AS n FROM reports GROUP BY voice_id, why').all();
  const reports = {};
  for (const r of reportRows) (reports[r.voice_id] ??= {})[r.why] = r.n;
  const { results: saved } = await env.DB.prepare("SELECT k, v FROM settings WHERE k IN ('show', 'react', 'write')").all();
  return json(200, {
    ok: true,
    at: t.now,
    switches: Object.fromEntries(SWITCHES.map((k) => [k, saved.some((r) => r.k === k && r.v === 'on')])),
    canWrite: canAskHuman(env), // false 면 스위치가 켜져 있어도 글을 받지 않습니다(사람 확인의 비밀값이 없음).
    items: rows.map((r) => adminItem(r, reports)),
  });
}

async function decide(req, env, url, id) {
  const { to, why } = await readBody(req, url, { needOrigin: false });
  if (!['shown', 'rejected', 'held', 'erase'].includes(to)) fail(400, 'shape', '무엇을 할지 알 수 없습니다.');
  const row = await findVoice(env, id);
  if (!row) fail(404, 'gone', '이미 지워졌거나 없는 글입니다.');
  const { now } = clock(env);
  const reason = to === 'shown' ? '' : [...cleanLine(why ?? '')].slice(0, 60).join('');
  const act = { shown: row.status === 'held' ? 'restore' : 'show', rejected: 'reject', held: 'hold', erase: 'erase' }[to];
  const change = {
    // 다시 올리면 신고 수는 0부터 셉니다.
    shown: () => [
      env.DB.prepare("UPDATE voices SET status = 'shown', why = '', decided_at = ?2, cleared_at = ?2, hold_until = NULL WHERE id = ?1").bind(id, now),
      env.DB.prepare('DELETE FROM reports WHERE voice_id = ?1').bind(id),
    ],
    rejected: () => [
      env.DB.prepare("UPDATE voices SET status = 'rejected', why = ?3, decided_at = ?2, hold_until = NULL WHERE id = ?1").bind(id, now, reason),
      env.DB.prepare('DELETE FROM reports WHERE voice_id = ?1').bind(id), // 정했으니 신고한 곳의 암호값도 지웁니다.
    ],
    // 이미 가린 글을 또 가려도 30일이 늘어나지 않습니다.
    held: () => [
      env.DB.prepare("UPDATE voices SET why = ?3, decided_at = CASE status WHEN 'held' THEN decided_at ELSE ?2 END, hold_until = CASE status WHEN 'held' THEN hold_until ELSE ?4 END, status = 'held' WHERE id = ?1").bind(
        id,
        now,
        reason,
        now + KEEP_DAYS.held * DAY,
      ),
    ],
    erase: () => [env.DB.prepare('DELETE FROM voices WHERE id = ?1').bind(id)],
  }[to]();
  await env.DB.batch([...change, note(env, { now, id, slug: row.slug, act, why: reason }), recount(env, row.slug, now)]);
  return json(200, { ok: true, status: to === 'erase' ? 'gone' : to });
}

async function reply(req, env, url, id) {
  const { text } = await readBody(req, url, { needOrigin: false });
  const clean = cleanText(text ?? '');
  if (typeof text !== 'string' || lengthOf(clean) > REPLY_MAX) fail(422, 'long', `답글은 ${REPLY_MAX}자까지입니다.`);
  const done = await env.DB.prepare('UPDATE voices SET reply = ?2 WHERE id = ?1 RETURNING id').bind(ID_RE.test(id) ? id : '', clean).first();
  if (!done) fail(404, 'gone', '이미 지워졌거나 없는 글입니다.');
  return json(200, { ok: true });
}

/** 운영자가 직접 남기는 글. "운영자" 표시가 붙고 바로 보입니다. */
async function addOperatorVoice(req, env, url) {
  const data = await readBody(req, url, { needOrigin: false });
  if (!KINDS.includes(data.kind)) fail(422, 'kind', '말머리를 하나 골라 주세요.');
  const nick = cleanLine(data.nick ?? '');
  const body = cleanText(data.body ?? '');
  if (lengthOf(nick) > NICK_MAX) fail(422, 'nick', `별명은 ${NICK_MAX}자까지입니다.`);
  if (!body || lengthOf(body) > BODY_MAX) fail(422, 'long', `글은 1자부터 ${BODY_MAX}자까지입니다.`);
  await needTool(env, url, data.slug);
  const { now } = clock(env);
  const id = randomCode().toLowerCase();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO voices (id, slug, kind, nick, body, status, flags, by_operator, key_hash, created_at, decided_at, cleared_at) VALUES (?1, ?2, ?3, ?4, ?5, 'shown', ?6, 1, ?7, ?8, ?8, ?8)",
    ).bind(id, data.slug, data.kind, nick, body, flagsOf(body).join(' '), await sha256(`${id}|${randomCode()}`), now),
    note(env, { now, id, slug: data.slug, act: 'show', why: '운영자 글' }),
    recount(env, data.slug, now),
  ]);
  return json(201, { ok: true, id, status: 'shown' });
}

async function setSwitch(req, env, url) {
  const { k, v } = await readBody(req, url, { needOrigin: false });
  if (!SWITCHES.includes(k) || !['on', 'off'].includes(v)) fail(400, 'shape', '스위치 이름이나 값이 맞지 않습니다.');
  await env.DB.prepare('INSERT INTO settings (k, v) VALUES (?1, ?2) ON CONFLICT (k) DO UPDATE SET v = excluded.v').bind(k, v).run();
  return json(200, { ok: true });
}

/** 사본. 지우기 번호의 바꾼 값과 신고한 곳의 값은 넣지 않습니다. */
async function exportAll(env) {
  const { results: voices } = await env.DB.prepare('SELECT * FROM voices ORDER BY created_at').all();
  const { results: tallies } = await env.DB.prepare('SELECT * FROM tallies ORDER BY slug').all();
  const { results: log } = await env.DB.prepare('SELECT at, voice_id, slug, act, why FROM mod_log ORDER BY id').all();
  return json(200, { ok: true, at: clock(env).now, voices: voices.map((r) => adminItem(r, {})), tallies, log });
}

async function admin(req, env, url, path) {
  if (!(await isAdmin(req, env))) return notFound();
  const one = path.match(/^\/api\/admin\/voices\/([^/]+)\/(decide|reply)$/);
  if (req.method === 'GET') {
    if (path === '/api/admin/queue') return queue(env);
    if (path === '/api/admin/export') return exportAll(env);
  } else if (req.method === 'POST') {
    if (one) return one[2] === 'decide' ? decide(req, env, url, one[1]) : reply(req, env, url, one[1]);
    if (path === '/api/admin/voices') return addOperatorVoice(req, env, url);
    if (path === '/api/admin/switch') return setSwitch(req, env, url);
  }
  return notFound();
}

// ---------- 나눠 보내기 ----------

const onlyMethod = (req, ...allowed) => {
  if (!allowed.includes(req.method)) fail(405, 'method', '이 주소는 그렇게 부를 수 없습니다.');
};

async function route(req, env, url) {
  const path = url.pathname;
  if (path.startsWith('/api/admin/')) return admin(req, env, url, path);

  const tool = path.match(/^\/api\/v1\/tools\/([^/]+)\/(voices|react)$/);
  if (tool) {
    if (tool[2] === 'react') {
      onlyMethod(req, 'POST');
      return react(req, env, url, tool[1]);
    }
    onlyMethod(req, 'GET', 'HEAD', 'POST');
    return req.method === 'POST' ? addVoice(req, env, url, tool[1]) : listVoices(env, url, tool[1]);
  }
  if (path === '/api/v1/summary') {
    onlyMethod(req, 'GET', 'HEAD');
    return summary(env);
  }
  if (path === '/api/v1/voices/mine') {
    onlyMethod(req, 'POST');
    return mine(req, env, url);
  }
  const one = path.match(/^\/api\/v1\/voices\/([^/]+)\/(delete|report)$/);
  if (one) {
    onlyMethod(req, 'POST');
    return one[2] === 'delete' ? deleteVoice(req, env, url, one[1]) : reportVoice(req, env, url, one[1]);
  }
  return notFound();
}

/** /api/ 요청 하나를 처리합니다. 어떤 일이 있어도 JSON 으로 답하고, 안쪽 사정(오류 글)은 내보내지 않습니다. */
export async function handleApi(req, env) {
  try {
    if (!env.DB || !env.ASSETS) return json(503, { ok: false, code: 'not-ready', message: '의견 기능이 아직 준비되지 않았습니다.' });
    return await route(req, env, new URL(req.url));
  } catch (e) {
    if (e instanceof ApiError) return json(e.status, { ok: false, code: e.code, message: e.message }, e.status === 405 ? { headers: { Allow: 'GET, HEAD, POST' } } : {});
    return json(500, { ok: false, code: 'broken', message: '지금은 의견 기능에 문제가 있습니다. 잠시 뒤 다시 해 주세요.' });
  }
}
