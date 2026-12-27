// "인터넷에서 받아 오는 명령"과 "받은 것을 바로 실행하는 명령"을 찾습니다. 명령을 실행하지 않고 글자만 봅니다.
//
//   usesDownloader(글)  받아 오는 프로그램(curl, wget, irm, iwr 등)이 들어 있는지. 모양은 따지지 않습니다.
//                       명령 복사 단추를 둘지 정할 때 씁니다. 저장소 주인이 명령의 모양을 바꿔 피할 수 없게, 하나라도 있으면 단추를 두지 않습니다.
//   runsDownloaded(글)  받은 것을 바로 실행하는 모양인지. 설명서 전체를 넣어도 됩니다. "확인할 점"처럼 사실을 적을 때 씁니다.
//                       curl … | /bin/bash,  curl … | tee x | sudo -E sh,  eval "$(curl …)",  source <(curl …),
//                       curl -o i.sh … && bash i.sh,  irm … | iex,  iex (irm …) 같은 것을 잡습니다.
//
// 바깥 꾸러미도, 다른 우리 파일도 부르지 않습니다. 어느 폴더에서나 가져다 쓸 수 있습니다.

const DOWNLOADER = '(?:curl|wget|irm|iwr|aria2c|Invoke-RestMethod|Invoke-WebRequest|Start-BitsTransfer|DownloadString|DownloadFile|DownloadData|certutil|bitsadmin)';
const USES_RE = new RegExp(`(?<![A-Za-z0-9])${DOWNLOADER}(?![A-Za-z0-9])`, 'i');
const FETCH_URL_RE = /(?<![\w-])fetch\s+(?:-\S+\s+(?:(?:-|[^-\s]\S*)\s+)?)*https?:/i; // BSD 의 fetch. 낱말 "fetch"만으로는 보지 않습니다.

const INTERPRETER = '(?:(?:ba|z|da|k|c|tc|fi|a)?sh|pwsh|powershell|cmd|python[\\d.]*|node|nodejs|deno|bun|perl[\\d.]*|ruby[\\d.]*|php[\\d.]*|osascript|iex|Invoke-Expression|eval|source)(?:\\.exe)?';
const INTERPRETER_RE = new RegExp(`^${INTERPRETER}$`, 'i');
// 뒤에 진짜 명령이 따라오는 낱말. 건너뛰고 그 뒤를 봅니다.
const WRAPPERS = new Set(['sudo', 'doas', 'env', 'command', 'exec', 'nohup', 'time', 'nice', 'stdbuf', 'xargs', 'busybox', 'then', 'do', '&', '$', '>', '%', '{', '(']);

// 셸·해석기 뒤에 "$(curl …)" 나 "<(curl …)" 가 오는 모양
const SUBSTITUTION_RE = new RegExp(`(?:^|[\\s;&|(/])(?:${INTERPRETER}|\\.)\\s[^|;\\n]{0,300}?(?:\\$\\(|<\\()[^);\\n]{0,200}?(?<![A-Za-z0-9])${DOWNLOADER}(?![A-Za-z0-9])`, 'i');
// PowerShell: iex (irm …), iex ((New-Object …).DownloadString(…)), & ([scriptblock]::Create((irm …)))
const POWERSHELL_RE = new RegExp(`(?<![A-Za-z0-9])(?:iex|Invoke-Expression|scriptblock)(?![A-Za-z0-9])[^\\n]{0,200}?(?<![A-Za-z0-9])${DOWNLOADER}(?![A-Za-z0-9])`, 'i');
const MAX_LINE = 4000; // 이보다 긴 줄은 앞부분만 봅니다(붙여 넣을 글은 400자까지입니다).

/** 줄 이음(\, 그리고 빈칸 뒤의 ` 나 ^ 다음의 줄바꿈)을 풀어 한 줄로 만듭니다. 코드 구역의 ``` 는 줄 이음이 아닙니다. */
function joinLines(text) {
  return String(text).replace(/\r\n?/g, '\n').replace(/(?:\\|(?<=[ \t])[`^])[ \t]*\n[ \t]*/g, ' ');
}

/** 따옴표와 역빗금으로 낱말을 쪼개 놓은 것(c"ur"l, c\url)까지 보려고 같은 줄을 몇 가지로 읽습니다. */
function readings(line) {
  const plain = line.replace(/["']/g, '');
  const out = new Set([plain.replace(/`/g, ' $( ').replace(/\\/g, '/'), plain.replace(/[\\`^]/g, '')]);
  return [...out];
}

function baseName(token) {
  return token.replace(/^[({]+|[)};,]+$/g, '').split('/').pop();
}

/** 이 조각이 셸이나 해석기를 돌리는지. sudo -E, env A=1, /usr/bin/env 같은 앞말은 건너뜁니다. 돌려주는 값: 남은 낱말들 또는 null */
function interpreterArgs(segment) {
  const tokens = segment.trim().split(/\s+/).filter(Boolean).slice(0, 40);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const name = baseName(t);
    if (INTERPRETER_RE.test(name) || (t === '.' && i + 1 < tokens.length)) return tokens.slice(i + 1);
    const skip = WRAPPERS.has(name.toLowerCase()) || WRAPPERS.has(t) || t.startsWith('-') || /^\w+=/.test(t) || (i > 0 && tokens[i - 1].startsWith('-'));
    if (!skip) return null;
  }
  return null;
}

/** 받아 오는 조각이 파일로 남기는 이름들(-o 이름, > 이름, 주소의 마지막 이름) */
function savedNames(segment) {
  const out = new Set();
  for (const m of segment.matchAll(/(?:^|\s)(?:-[A-Za-z]*[oO]|--output(?:-document)?|-OutFile)(?:\s+|=)([^\s;&|]+)|>\s*([^\s;&|>]+)/gi)) out.add(baseName(m[1] ?? m[2]));
  for (const m of segment.matchAll(/https?:\/\/[^\s;|]+/gi)) out.add(baseName(m[0].replace(/[?#].*$/, '')));
  out.delete('');
  out.delete('-');
  return out;
}

function lineRunsDownloaded(line) {
  if (SUBSTITUTION_RE.test(line) || POWERSHELL_RE.test(line)) return true;
  const saved = new Set();
  let piped = false; // 지금 이어진 파이프(|) 앞쪽에 받아 오는 명령이 있었는지
  // 주소 안의 &는 나누는 자리가 아니므로, 홀로 선 &는 앞뒤가 빈칸일 때만 나눕니다.
  const parts = line.split(/(\|\||&&|;|\||\s&\s)/);
  for (let i = 0; i < parts.length; i += 2) {
    const segment = parts[i];
    if (i > 0 && parts[i - 1] !== '|') piped = false;
    const args = saved.size || piped ? interpreterArgs(segment) : null;
    if (piped && args && !/^-m\s+json\.tool\b/.test(args.join(' '))) return true;
    if (saved.size) {
      if (args && args.some((a) => saved.has(baseName(a)))) return true;
      const first = segment.trim().split(/\s+/).find((t) => !WRAPPERS.has(t.toLowerCase()) && !t.startsWith('-')) ?? '';
      if (/^(?:\.{0,2}|~)\//.test(first) && saved.has(baseName(first))) return true;
    }
    // 뒤에 아무것도 없는 이름(표의 칸, 문장 속 낱말)은 명령으로 보지 않습니다.
    const m = USES_RE.exec(segment);
    if ((m && /^(?:\.exe)?(?:\s+\S|\s*\()/.test(segment.slice(m.index + m[0].length))) || FETCH_URL_RE.test(segment)) {
      piped = true;
      for (const n of savedNames(segment)) saved.add(n);
    }
  }
  return false;
}

/** 인터넷에서 받아 오는 프로그램이 들어 있는지 봅니다. */
export function usesDownloader(text) {
  if (typeof text !== 'string' || text === '') return false;
  return readings(joinLines(text)).some((s) => USES_RE.test(s) || FETCH_URL_RE.test(s));
}

/** 인터넷에서 받은 것을 바로 실행하는 명령이 들어 있는지 봅니다. */
export function runsDownloaded(text) {
  if (typeof text !== 'string' || text === '') return false;
  for (const raw of joinLines(text).split('\n')) {
    const line = raw.slice(0, MAX_LINE);
    if (!/[|;&(`$<]/.test(line)) continue;
    const list = readings(line);
    if (!list.some((s) => USES_RE.test(s) || FETCH_URL_RE.test(s))) continue;
    if (list.some(lineRunsDownloaded)) return true;
  }
  return false;
}

/** 초안의 "따라 하기"에서 붙여 넣을 글만 꺼냅니다. */
export function stepCopies(draft) {
  const steps = Array.isArray(draft?.howto?.steps) ? draft.howto.steps : [];
  return steps.map((s) => s?.copy).filter((c) => typeof c === 'string' && c.trim() !== '');
}

/** 붙여 넣을 글에 받아 오는 명령이 있어 명령 복사 단추를 둘 수 없는지 봅니다. */
export function copyNeedsManual(draft) {
  return stepCopies(draft).some((c) => usesDownloader(c) || runsDownloaded(c));
}
