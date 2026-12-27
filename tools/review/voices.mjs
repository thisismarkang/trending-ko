// 검수실의 "의견" 탭이 쓰는 서버 쪽 부품입니다. 검수실 서버(server.mjs)만 부릅니다.
//
// 두 곳의 의견을 같은 방법으로 다룹니다.
//   local   이 PC 미리보기(.cache/voices-preview.sqlite). 사이트에서 도는 코드(worker/voices.mjs)를 여기서 바로 부릅니다.
//   public  공개 사이트. config/site.json 의 url 아래 /api/admin/… 으로 보냅니다. 관리 열쇠가 있어야 합니다.
//
// 관리 열쇠
//   - 무작위 32바이트입니다. 이 PC의 %LOCALAPPDATA%\trending-ko\voice-admin.json 에만 적습니다(저장소와 OneDrive 밖).
//   - 값은 검수실 화면으로 보내지 않습니다. 복사도 이 서버가 Windows 의 clip.exe 로 합니다.
//   - 이 열쇠로는 의견만 다룰 수 있습니다. Cloudflare 계정이나 GitHub 에는 닿지 못합니다.
import crypto from 'node:crypto';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DIR, ROOT } from '../../pipeline/lib/paths.mjs';
import { kstHuman, kstIso } from '../../pipeline/lib/kst.mjs';
import { publicOrigin } from '../../pipeline/voices/pull.mjs';
import { writeJsonAtomic, readJsonSafe } from '../../pipeline/ops/util.mjs';
import { handleApi, KEEP_DAYS } from '../../worker/voices.mjs';
import { PREVIEW_DB_FILE, previewVoiceEnv } from '../lib/d1-preview.mjs';

const PREVIEW_ORIGIN = 'http://localhost:4321'; // tools/preview.mjs 의 기본 주소(계약 5절)
const TIMEOUT_MS = 15000;
const MAX_ANSWER = 8 * 1024 * 1024;
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;
const ID_RE = /^[a-z0-9]{16}$/;
const DAY = 86400;
const STATUS_ORDER = ['held', 'waiting', 'rejected', 'shown'];

const bad = (code, message) => ({ ok: false, code, message });
const reported = (item) => (Object.keys(item.reports || {}).length ? 1 : 0); // 신고가 있는 글을 앞에

/** 관리 열쇠를 적는 자리. LOCALAPPDATA 가 없으면 '' */
export function defaultKeyFile(env = process.env) {
  return env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'trending-ko', 'voice-admin.json') : '';
}

/** file 이 folders 가운데 하나의 안에 있는지. 저장소나 OneDrive 안에 열쇠를 두지 않으려고 봅니다. */
export function isInside(file, folders) {
  const norm = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  return folders.filter(Boolean).some((f) => {
    const rel = path.relative(norm(f), norm(file));
    return rel === '' || (rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel));
  });
}

/** 글을 Windows 클립보드에 넣습니다. 성공하면 true. 값은 명령줄이 아니라 표준 입력으로 넘깁니다(명령줄은 다른 프로그램이 볼 수 있습니다). */
function copyWithClip(text) {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'clip.exe');
    const child = spawn(exe, [], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, timeout: 5000 });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
    child.stdin.on('error', () => {});
    child.stdin.end(text, 'ascii');
  });
}

/**
 * 의견 책상을 만듭니다. 모두 시험에서 바꿔 끼울 수 있습니다.
 *   site(): config/site.json 의 내용   dbFile: 미리보기 의견 파일   keyFile: 관리 열쇠 파일
 *   keepOut: 열쇠를 두면 안 되는 폴더들   copy(글): 클립보드에 넣기   fetchImpl: 공개 사이트에 보내기
 */
export function createVoiceDesk({
  site = () => readJsonSafe(path.join(DIR.config, 'site.json')),
  dbFile = PREVIEW_DB_FILE,
  keyFile = defaultKeyFile(),
  keepOut = [ROOT, process.env.OneDrive, process.env.OneDriveConsumer, process.env.OneDriveCommercial],
  copy = copyWithClip,
  fetchImpl = fetch,
  now = () => new Date(),
} = {}) {
  const localKey = crypto.randomBytes(32).toString('base64url'); // 이 PC 미리보기를 부를 때만 쓰고, 어디에도 적지 않습니다.

  function readKey() {
    const saved = keyFile ? readJsonSafe(keyFile) : null;
    return typeof saved?.key === 'string' && KEY_RE.test(saved.key) ? { key: saved.key, madeAt: typeof saved.madeAt === 'string' ? saved.madeAt : '' } : null;
  }

  /** 화면에 보내도 되는 것만: 있는지와 만든 때 */
  function keyInfo() {
    const k = readKey();
    return { made: !!k, madeAtHuman: k?.madeAt ? kstHuman(k.madeAt) : '' };
  }

  async function askLocal(method, apiPath, body) {
    // 부를 때마다 열고 닫습니다. 미리보기 서버도 같은 파일을 쓰고, 파일을 지워 처음부터 다시 해 볼 수도 있습니다.
    let env;
    try {
      env = { ...previewVoiceEnv({ file: dbFile, hasPage: () => false, adminKey: localKey }), now: () => now().getTime() };
    } catch {
      return bad('broken-file', `이 PC 미리보기의 의견 파일을 열지 못했습니다(.cache 폴더의 ${path.basename(dbFile)}). 연습용 파일이라, 그 파일을 지우고 다시 열면 처음부터 시작합니다. 공개 사이트의 의견과는 관계없습니다.`);
    }
    try {
      const headers = { Authorization: `Bearer ${localKey}`, ...(body ? { 'Content-Type': 'application/json' } : {}) };
      const res = await handleApi(new Request(`${PREVIEW_ORIGIN}${apiPath}`, { method, headers, body: body && JSON.stringify(body) }), env);
      return await res.json();
    } finally {
      env.DB.close();
    }
  }

  async function askPublic(method, apiPath, body) {
    const origin = publicOrigin(site()?.url);
    if (!origin) return bad('no-site', '공개 사이트 주소가 아직 없습니다. 사이트를 연 뒤에 쓸 수 있습니다(config/site.json 의 url).');
    const saved = readKey();
    if (!saved) return bad('no-key', '관리 열쇠가 아직 없습니다. 아래의 [관리 열쇠 만들기]를 누르고, 복사된 값을 Cloudflare 의 비밀값 ADMIN_KEY 에 붙여 넣어 주세요.');
    let res;
    let text;
    try {
      res = await fetchImpl(`${origin}${apiPath}`, {
        method,
        headers: { Accept: 'application/json', Authorization: `Bearer ${saved.key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body && JSON.stringify(body),
        redirect: 'error', // 열쇠가 다른 주소로 따라가지 않게 합니다.
        cache: 'no-store',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      text = await res.text();
    } catch {
      return bad('offline', '공개 사이트에 닿지 못했습니다. 인터넷 연결을 보고 잠시 뒤 다시 눌러 주세요.');
    }
    let data = null;
    try {
      data = text.length <= MAX_ANSWER ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (data === null || typeof data !== 'object' || typeof data.ok !== 'boolean') return bad('not-deployed', '사이트에 의견 기능이 아직 올라가 있지 않습니다. docs/처음설정.md 의 "나중에: 의견 기능 켜기"를 봐 주세요.');
    if (!data.ok && data.code === 'not-found') return bad('wrong-key', '사이트가 관리 열쇠를 받아들이지 않습니다. [열쇠 다시 복사]를 눌러 Cloudflare 의 비밀값 ADMIN_KEY 에 붙여 넣고, 1분쯤 뒤 다시 열어 주세요.');
    return data;
  }

  const ask = (where, ...rest) => (where === 'public' ? askPublic(...rest) : askLocal(...rest));
  const okWhere = (where) => where === 'local' || where === 'public';
  const badWhere = () => bad('bad-input', '이 PC 미리보기인지 공개 사이트인지 알 수 없습니다.');

  const human = (seconds) => kstHuman(new Date(seconds * 1000).toISOString());

  /** 화면에 그릴 모양: 정해야 할 것(가린 글, 읽을 글)이 앞에 옵니다. */
  function forScreen(item, base) {
    const gone = { waiting: item.at + KEEP_DAYS.waiting * DAY, rejected: item.at + KEEP_DAYS.waiting * DAY, held: item.holdUntil, shown: null }[item.status] ?? null;
    // 오래전에 올린 글을 내리면 두는 기간(쓴 날부터 14일)이 이미 지나 있을 수 있습니다. 지난 날짜를 적지 않게 따로 알립니다.
    const overdue = !!gone && gone * 1000 <= now().getTime();
    return { ...item, atHuman: human(item.at), goneAtHuman: gone && !overdue ? human(gone) : '', overdue, page: `${base}/tool/${item.slug}/#voices` };
  }

  async function list(where) {
    if (!okWhere(where)) return badWhere();
    const siteNow = site();
    const base = where === 'public' ? publicOrigin(siteNow?.url) : PREVIEW_ORIGIN;
    const shared = { where, base, enabled: siteNow?.voices?.enabled === true, key: keyInfo() };
    const r = await ask(where, 'GET', '/api/admin/queue');
    if (!r.ok || !Array.isArray(r.items)) return { ...shared, ok: false, code: r.code || 'bad-response', message: r.message || '의견을 불러오지 못했습니다.' };
    const items = r.items
      .map((i) => forScreen(i, base))
      .sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || reported(b) - reported(a) || (a.status === 'shown' || a.status === 'rejected' ? b.at - a.at : a.at - b.at));
    return { ...shared, ok: true, items, waiting: items.filter((i) => i.status === 'waiting').length, switches: r.switches, canWrite: r.canWrite === true };
  }

  async function onOne(body, action, payload) {
    if (!okWhere(body.where)) return badWhere();
    if (typeof body.id !== 'string' || !ID_RE.test(body.id)) return bad('bad-input', '글 번호가 올바르지 않습니다.');
    return ask(body.where, 'POST', `/api/admin/voices/${body.id}/${action}`, payload);
  }

  const decide = (body) => onOne(body, 'decide', { to: body.to, why: typeof body.why === 'string' ? body.why : '' });
  const reply = (body) => onOne(body, 'reply', { text: body.text });
  const setSwitch = async (body) => (okWhere(body.where) ? ask(body.where, 'POST', '/api/admin/switch', { k: body.k, v: body.v }) : badWhere());

  /** act: 'make'(새로 만들고 복사) 또는 'copy'(있는 것을 다시 복사). 열쇠 값은 돌려주지 않습니다. */
  async function useKey(body) {
    if (body.act !== 'make' && body.act !== 'copy') return bad('bad-input', '무엇을 할지 알 수 없습니다.');
    if (!keyFile || isInside(keyFile, keepOut)) return bad('bad-place', '관리 열쇠를 둘 곳을 찾지 못했습니다. 저장소나 OneDrive 안에는 두지 않습니다.');
    let saved = readKey();
    if (body.act === 'copy' && !saved) return bad('no-key', '아직 만든 열쇠가 없습니다. [관리 열쇠 만들기]를 눌러 주세요.');
    if (body.act === 'make') {
      if (saved && body.replace !== true) return bad('conflict', '이미 만든 열쇠가 있습니다. 새로 만들면 Cloudflare 에 다시 넣을 때까지 공개 사이트의 의견을 다룰 수 없습니다.');
      saved = { key: crypto.randomBytes(32).toString('base64url'), madeAt: kstIso(now()) };
      try {
        writeJsonAtomic(keyFile, saved);
      } catch {
        return bad('bad-place', '관리 열쇠를 이 PC에 적지 못했습니다. 디스크에 빈 곳이 있는지 확인해 주세요.');
      }
    }
    const copied = await copy(saved.key).catch(() => false);
    const done = body.act === 'make' ? '관리 열쇠를 만들어' : '관리 열쇠를';
    return {
      ok: true,
      copied: copied === true,
      key: keyInfo(),
      message:
        copied === true
          ? `${done} 복사했습니다. Cloudflare 의 비밀값 ADMIN_KEY 에 붙여 넣어 주세요. 대화창이나 문서에는 붙여 넣지 마세요.`
          : `${body.act === 'make' ? '관리 열쇠는 만들었지만 ' : ''}복사하지 못했습니다. [열쇠 다시 복사]를 눌러 주세요.`,
    };
  }

  return { list, decide, reply, setSwitch, useKey };
}
