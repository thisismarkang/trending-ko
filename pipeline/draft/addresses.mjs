// 글 속의 주소(URL·도메인·이메일)를 찾고, 설명서 원문에 있던 것인지 대조합니다.
// AI가 낸 글에 설명서에 없는 주소가 생기면 버리기 위한 것입니다(계약 6절 3번).

const URL_CHARS = "A-Za-z0-9\\-._~:/?#\\[\\]@!$&'()*+,;=%";

// 흔한 주소 끝 이름(나라·일반 최상위 이름). 이 이름으로 끝나는 "맨 도메인"(http 없이 쓴 주소)은 설명 문장에 쓸 수 없습니다.
const CC_TLDS =
  'ac ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bw by bz ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg er es et eu fi fj fk fm fo fr ga gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in io iq ir is it je jm jo jp ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc md me mg mh mk ml mm mn mo mp mq mr ms mt mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pl pm pn pr ps pt pw py qa re ro rs ru rw sa sb sc sd se sg sh si sk sl sm sn so sr ss st su sv sx sy sz tc td tf tg th tj tk tl tm tn to tr tt tv tw tz ua ug uk us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw';
const GENERIC_TLDS =
  'com net org edu gov mil int info biz name pro xyz top site online store shop app dev page cloud tech blog club live link click fun space website world today news life work tools run zip mov icu vip win bid cfd sbs rest quest cyou buzz bond monster lat chat email support help download stream codes software systems network digital agency studio design team wiki zone games finance money cash exchange crypto host hosting example test invalid local internal onion lan home corp';
const TLDS = new Set(`${CC_TLDS} ${GENERIC_TLDS}`.split(/\s+/));

// 주소가 아니라 파일 이름임이 분명한 끝 글자. 이것으로 끝나는 낱말(Node.js, config.json 등)은 주소로 보지 않습니다.
const NOT_ADDRESS_EXT = new Set(
  'js mjs cjs ts tsx jsx json jsonl yaml yml toml txt csv tsv pdf png jpg jpeg gif svg webp ico bmp html htm css scss exe dmg msi pkg deb rpm apk ipa docx doc xlsx xls pptx ppt wav mkv avi lock log cfg ini conf env xml sql db sqlite vue rb go java kt swift cpp hpp cs php lua ipynb bat cmd gz tar tgz rar iso bin dll dylib wasm sum mod proto plist parquet onnx pth ckpt safetensors gguf bak tmp pem key crt sig asc patch diff rst tex bib jar war gradle sln csproj ttf otf woff eot psd fig sketch skill mcpb dxt vsix crx xpi'.split(' '),
);

// 주소 끝 이름이면서 파일 이름으로도 흔히 쓰이는 것(README.md, main.py, setup.sh, tool.zip, Tool.app 등)
const FILE_LIKE = new Set('md py sh rs pl so cc tf pt ps sc ml pm gd nu mk zip mov app'.split(' '));

const SCHEME_RE = new RegExp(`(?<![A-Za-z0-9+.-])([A-Za-z][A-Za-z0-9+.-]{1,20}):\\/\\/[${URL_CHARS}]+`, 'g');
const SPECIAL_RE = new RegExp(`(?<![A-Za-z0-9])(mailto|javascript|vbscript|data|file|tel|sms):[${URL_CHARS}]+`, 'gi');
const PROTO_REL_RE = new RegExp(`(?<![:A-Za-z0-9/])\\/\\/(?=[A-Za-z0-9-]+\\.[A-Za-z0-9])[${URL_CHARS}]+`, 'g');
const WWW_RE = new RegExp(`(?<![A-Za-z0-9@/._-])www\\.[${URL_CHARS}]+`, 'gi');
const EMAIL_RE = /[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,24}(?![A-Za-z0-9-])/g;
const IP_RE = new RegExp(`(?<![\\d.A-Za-z])(?:\\d{1,3}\\.){3}\\d{1,3}(?::\\d{2,5})?(?:\\/[${URL_CHARS}]*)?(?![\\d.])`, 'g');
const LOCALHOST_RE = new RegExp(`(?<![A-Za-z0-9._-])localhost(?::\\d{2,5})?(?:\\/[${URL_CHARS}]*)?(?![A-Za-z0-9-])`, 'gi');
const BARE_RE = new RegExp(
  `(?<![A-Za-z0-9@/._%+-])((?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.)+([A-Za-z]{2,24}))(?![A-Za-z0-9-])(?::\\d{2,5})?(?:[/?#][${URL_CHARS}]*)?`,
  'g',
);

/** 주소 끝에 딸려 온 문장 부호와 짝이 안 맞는 닫는 괄호를 뗍니다. */
function trimTail(raw) {
  let s = raw;
  for (;;) {
    const last = s[s.length - 1];
    if (!last) break;
    if (".,;:!?'*".includes(last)) {
      s = s.slice(0, -1);
      continue;
    }
    if (last === ')' && (s.match(/\(/g) || []).length < (s.match(/\)/g) || []).length) {
      s = s.slice(0, -1);
      continue;
    }
    if (last === ']' && (s.match(/\[/g) || []).length < (s.match(/\]/g) || []).length) {
      s = s.slice(0, -1);
      continue;
    }
    break;
  }
  return s;
}

function parseHostPath(urlText) {
  try {
    const u = new URL(urlText);
    const hostKey = u.hostname.toLowerCase() + (u.port ? `:${u.port}` : '');
    const pathname = u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '');
    return { scheme: u.protocol.slice(0, -1).toLowerCase(), host: hostKey, path: pathname + u.search + u.hash, hasUser: Boolean(u.username || u.password) };
  } catch {
    return null;
  }
}

/**
 * 글에서 주소를 모두 찾습니다.
 * 돌려주는 값: [{ start, end, raw, kind, scheme, host, path }]
 *   kind: 'url'(http:// 같은 것) | 'special'(mailto:, javascript: 등) | 'proto-rel'(//로 시작) | 'www' | 'email' | 'ip' | 'localhost' | 'bare'(맨 도메인)
 *   host를 읽지 못하면 null.
 */
export function findAddresses(text) {
  let work = String(text ?? '');
  const found = [];
  const take = (re, kind, accept) => {
    const r = new RegExp(re.source, re.flags);
    let m;
    while ((m = r.exec(work)) !== null) {
      const raw = trimTail(m[0]);
      if (!raw || (accept && !accept(m, raw))) continue;
      found.push({ start: m.index, end: m.index + raw.length, raw, kind });
      r.lastIndex = m.index + raw.length;
    }
    // 찾은 자리는 빈칸으로 바꿔 다음 단계에서 겹쳐 잡히지 않게 합니다.
    for (const f of found) {
      if (f.blanked) continue;
      work = work.slice(0, f.start) + ' '.repeat(f.end - f.start) + work.slice(f.end);
      f.blanked = true;
    }
  };
  take(SCHEME_RE, 'url');
  take(SPECIAL_RE, 'special');
  take(PROTO_REL_RE, 'proto-rel');
  take(WWW_RE, 'www');
  take(EMAIL_RE, 'email');
  take(IP_RE, 'ip', (m, raw) => raw.split(/[:/]/)[0].split('.').every((x) => Number(x) <= 255) && /[:/]/.test(raw));
  take(LOCALHOST_RE, 'localhost');
  // 맨 도메인: 점으로 이어진 낱말 가운데 끝 글자가 파일 확장자가 아닌 것(예: example.com, getit.sh, README.md)
  take(BARE_RE, 'bare', (m) => !NOT_ADDRESS_EXT.has(m[2].toLowerCase()) && /[A-Za-z]/.test(m[1].slice(0, m[1].lastIndexOf('.'))));

  return found
    .sort((a, b) => a.start - b.start)
    .map(({ start, end, raw, kind }) => {
      const out = { start, end, raw, kind, scheme: '', host: null, path: '' };
      if (kind === 'url') {
        const p = parseHostPath(raw);
        if (p && !p.hasUser) Object.assign(out, { scheme: p.scheme, host: p.host || null, path: p.path });
        else if (p) Object.assign(out, { scheme: p.scheme, host: null, path: p.path }); // 계정 정보가 낀 주소는 믿지 않습니다
        else out.scheme = raw.slice(0, raw.indexOf(':')).toLowerCase();
      } else if (kind === 'special') {
        out.scheme = raw.slice(0, raw.indexOf(':')).toLowerCase();
      } else if (kind === 'email') {
        out.host = raw.slice(raw.lastIndexOf('@') + 1).toLowerCase();
      } else {
        const p = parseHostPath('http://' + raw.replace(/^\/\//, ''));
        if (p && !p.hasUser) Object.assign(out, { host: p.host || null, path: p.path });
      }
      return out;
    });
}

/** 설명서(보이는 글)의 주소를 대조하기 좋게 모읍니다. */
export function indexAddresses(text) {
  const list = findAddresses(text);
  const index = { urls: new Set(), hostPaths: new Set(), hosts: new Set(), webHosts: new Set(), emails: new Set(), raws: new Set() };
  for (const a of list) {
    index.raws.add(a.raw.toLowerCase());
    if (a.kind === 'email') {
      index.emails.add(a.raw.toLowerCase());
      continue;
    }
    if (!a.host) continue;
    index.urls.add(`${a.scheme}|${a.host}|${a.path}`);
    if (a.scheme === '' || a.scheme === 'http' || a.scheme === 'https') {
      index.hostPaths.add(a.host + a.path);
      index.hosts.add(a.host);
      if (['url', 'www', 'proto-rel'].includes(a.kind)) index.webHosts.add(a.host); // 진짜 주소로 쓰인 이름
    }
  }
  return index;
}

/** 계약이 늘 허용하는 두 가지: https://claude.ai 와 https://github.com/<fullName>(그 아래 경로 포함) */
export function isFixedAllowed(addr, fullName) {
  if (!addr.host || !['url', 'bare'].includes(addr.kind)) return false;
  if (addr.scheme !== '' && addr.scheme !== 'https') return false;
  if (addr.host === 'claude.ai') return addr.path === '';
  if (addr.host === 'github.com' && fullName) {
    const base = `/${String(fullName).toLowerCase()}`;
    const p = addr.path.toLowerCase();
    if (p.includes('?')) return false;
    return p === base || p === `${base}.git` || p.startsWith(`${base}/`) || p.startsWith(`${base}#`);
  }
  return false;
}

/** 설명서에 있던 주소인지 */
export function isInSource(addr, index) {
  if (addr.kind === 'email') return index.emails.has(addr.raw.toLowerCase());
  if (!addr.host) return index.raws.has(addr.raw.toLowerCase());
  if (addr.scheme === '' || addr.scheme === 'http' || addr.scheme === 'https') {
    // 같은 곳(도메인+경로)이 설명서에 있거나, 경로 없이 도메인만 쓴 경우 그 도메인이 설명서에 있으면 됩니다.
    return index.hostPaths.has(addr.host + addr.path) || (addr.path === '' && index.hosts.has(addr.host));
  }
  return index.urls.has(`${addr.scheme}|${addr.host}|${addr.path}`);
}

/**
 * 설명 문장에서 "파일 이름일 수 있는 낱말"로 봐 줄 수 있는지:
 * 경로가 없고, 끝 글자가 흔한 주소 끝 이름이 아니거나(config.plist) 파일 이름으로도 쓰이는 것(README.md)일 때.
 */
export function isFileLike(addr) {
  if (addr.kind !== 'bare' || !addr.host || addr.path !== '') return false;
  const tld = addr.host.slice(addr.host.lastIndexOf('.') + 1);
  return FILE_LIKE.has(tld) || !TLDS.has(tld);
}

/**
 * 글 한 덩이의 주소 검사.
 * where: 'prose' — 설명 문장. 주소는 쓸 수 없습니다(붙여 넣을 주소는 copy 칸에만 둡니다).
 *                  예외: 계약이 허용한 두 가지(claude.ai, github.com/<fullName>),
 *                        설명서에 나오는 파일 이름(README.md 같은 것. 설명서에서 주소로 쓰인 이름은 제외),
 *                        설명서에 나오는 내 컴퓨터 주소(localhost, 숫자 주소).
 *        'source' — 번역문·copy 칸. 설명서에 있는 주소만 됩니다.
 * 돌려주는 값: 어긴 주소의 raw 배열
 */
export function badAddresses(text, { index, fullName, where = 'prose' }) {
  const bad = [];
  for (const a of findAddresses(text)) {
    if (isFixedAllowed(a, fullName)) continue;
    if (where === 'prose') {
      const ok =
        (isFileLike(a) && index.hosts.has(a.host) && !index.webHosts.has(a.host)) ||
        (['localhost', 'ip'].includes(a.kind) && isInSource(a, index));
      if (!ok) bad.push(a.raw);
      continue;
    }
    if (!isInSource(a, index)) bad.push(a.raw);
  }
  return bad;
}
