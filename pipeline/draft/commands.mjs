// 설명 문장 속에 숨어든 "명령처럼 보이는 글"을 찾습니다.
// 붙여 넣을 명령은 steps[].copy 칸에만, 그것도 설명서 원문에 그대로 있는 것만 둘 수 있습니다(계약 6절 4번).
// 그래서 다른 칸에 명령 모양의 글이 있으면 설명서 원문에 있는지 대조하고, 없으면 그 칸을 버립니다.
import { squash } from './text.mjs';

// 검은 창에서 쓰는 명령의 첫 낱말. 흔한 영어 낱말(go, make, open 등)은 잘못 잡히기 쉬워 뺐습니다.
const STARTERS = [
  'npm', 'npx', 'pnpm', 'yarn', 'pip', 'pip3', 'pipx', 'uv', 'uvx', 'python', 'python3', 'py', 'node', 'deno', 'bun', 'bunx',
  'curl', 'wget', 'bash', 'sh', 'zsh', 'sudo', 'brew', 'apt', 'apt-get', 'dnf', 'yum', 'pacman', 'git', 'gh', 'docker',
  'cargo', 'claude', 'codex', 'ollama', 'conda', 'winget', 'choco', 'scoop', 'powershell', 'pwsh', 'iwr', 'irm', 'iex',
  'chmod', 'chown', 'rm', 'del', 'rmdir', 'msiexec', 'certutil', 'bitsadmin', 'mshta', 'rundll32', 'regsvr32', 'wscript',
  'cscript', 'schtasks', 'setx', 'Invoke-WebRequest', 'Invoke-Expression', 'Invoke-RestMethod', 'Start-Process',
  'Set-ExecutionPolicy', 'Remove-Item',
];
const STARTER_RE = new RegExp(
  `(?<![A-Za-z0-9_./\\\\-])(${STARTERS.map((s) => s.replace(/[-]/g, '\\-')).join('|')})[ \\t]+([\\x21-\\x7e]+(?:[ \\t]+[\\x21-\\x7e]+)*)`,
  'g',
);
// 명령을 잇거나 받은 것을 바로 실행하는 모양
const META_RE = /\|\s*(?:sh|bash|zsh|iex|python3?|node|sudo)\b|&&|\$\(|;\s*(?:rm|curl|wget|sudo)\b|>\s*\/dev\/|2>&1/;
const FLAG_RE = /(?<![\w-])--[A-Za-z][\w-]*(?:=[\x21-\x7e]+)?/g;
const PATH_RE = /(?:~|\.{1,2})\/[\w.\-/]+|[A-Za-z]:\\[\w.\-\\]+|%[A-Z_]{3,}%|\$(?:HOME|PATH|USER|env:[A-Za-z_]+)|\/(?:usr|etc|bin|opt|var|tmp|home|root)\/[\w.\-/]*/g;
const TICK_RE = /`([^`\n]+)`/g;
const ASCII_RUN_RE = /[\x20-\x7e]{3,}/g;

function trimTail(s) {
  return s.replace(/[\s.,;:!?)"'\]]+$/, '');
}

/**
 * 글에서 명령처럼 보이는 조각을 모읍니다(중복 없이).
 * - `백틱으로 감싼 글`
 * - 명령 첫 낱말(npm, curl, git …) 뒤에 영문·기호가 이어지는 부분(버전 숫자만 따라오면 제외)
 * - |, &&, $( 처럼 명령을 잇는 기호가 든 영문 덩어리
 * - --옵션, 폴더 경로(~/…, C:\…, /usr/…)
 */
export function findCommandLike(text) {
  const t = String(text ?? '');
  const out = new Set();
  let m;
  const tick = new RegExp(TICK_RE.source, 'g');
  while ((m = tick.exec(t)) !== null) out.add(m[1].trim());
  const st = new RegExp(STARTER_RE.source, 'g');
  while ((m = st.exec(t)) !== null) {
    const args = trimTail(m[2]);
    if (!args || /^[\dvV][\d.x+]*(?:\s*(?:이상|or|and)?)?$/.test(args)) continue; // "python 3.10" 같은 버전 언급
    out.add(`${m[1]} ${args}`);
  }
  const run = new RegExp(ASCII_RUN_RE.source, 'g');
  while ((m = run.exec(t)) !== null) {
    if (META_RE.test(m[0])) out.add(trimTail(m[0].trim()));
  }
  for (const re of [FLAG_RE, PATH_RE]) {
    const r = new RegExp(re.source, 'g');
    while ((m = r.exec(t)) !== null) out.add(trimTail(m[0]));
  }
  out.delete('');
  return [...out];
}

/** 설명서(보이는 글)에 그대로(공백·대소문자만 무시) 있지 않은 명령 조각만 돌려줍니다. */
export function newCommands(text, squashedReadme) {
  return findCommandLike(text).filter((c) => !squashedReadme.includes(squash(c)));
}
