// 설명서(README) 글을 코드 구역·링크·보통 글로 나누고, 검은 창 명령을 찾는 함수들입니다.
// 설명서는 바깥에서 온 믿을 수 없는 글입니다. 여기서는 글자 모양만 찾습니다.
// 설명서 안의 문장을 지시로 받아들이지 않고, 인터넷이나 파일도 쓰지 않습니다.

import { runsDownloaded } from '../ops/download-command.mjs';

/** 너무 긴 설명서는 앞부분만 봅니다(느려지지 않게). */
export const MAX_README_CHARS = 400_000;

/** 검은 창 명령을 적을 때 쓰는 코드 구역 꼬리표 */
export const SHELL_LANGS = new Set([
  'bash', 'sh', 'shell', 'zsh', 'fish', 'console', 'terminal', 'shellsession', 'shell-session', 'sh-session',
  'bash-session', 'powershell', 'ps1', 'pwsh', 'cmd', 'bat', 'batch', 'dos', 'command', 'cli',
]);

/** 코드를 직접 쓰는 언어의 꼬리표 */
export const CODE_LANGS = new Set([
  'python', 'py', 'python3', 'ipython', 'javascript', 'js', 'jsx', 'mjs', 'node', 'typescript', 'ts', 'tsx',
  'go', 'golang', 'rust', 'rs', 'java', 'kotlin', 'kt', 'swift', 'c', 'cpp', 'c++', 'cc', 'csharp', 'cs', 'c#',
  'php', 'ruby', 'rb', 'scala', 'dart', 'elixir', 'lua', 'r', 'julia', 'zig',
]);

/** 명령이 아닌 글(설정, 자료, 그림 등)의 꼬리표. 이런 구역은 명령 구역으로 세지 않습니다. */
const DATA_LANGS = new Set([
  'json', 'jsonc', 'json5', 'yaml', 'yml', 'toml', 'ini', 'xml', 'html', 'css', 'scss', 'less', 'sql', 'graphql',
  'diff', 'patch', 'md', 'markdown', 'mdx', 'mermaid', 'dockerfile', 'docker', 'makefile', 'make', 'nginx', 'env',
  'dotenv', 'properties', 'hcl', 'terraform', 'tf', 'proto', 'protobuf', 'vue', 'svelte', 'astro', 'tex', 'latex',
  'csv', 'http', 'log', 'output',
]);

function normalizeLang(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/^[{.\s]+/, '')
    .replace(/[^a-z0-9+#-].*$/, '');
}

function decodeEntities(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function stripTags(s) {
  return s.replace(/<[^>]{0,500}>/g, '');
}

/** 보통 글에서 <pre>…</pre> 구역을 떼어 blocks 에 넣고, 남은 글을 돌려줍니다. */
function takePreBlocks(prose, blocks) {
  const lower = prose.toLowerCase();
  const kept = [];
  let pos = 0;
  let from = 0;
  while (pos < prose.length) {
    const start = lower.indexOf('<pre', from);
    if (start === -1) break;
    // <prefix> 같은 다른 꼬리표는 건너뜁니다.
    if (!/[\s>]/.test(lower[start + 4] || '')) {
      from = start + 4;
      continue;
    }
    const tagEnd = lower.indexOf('>', start);
    const end = tagEnd === -1 ? -1 : lower.indexOf('</pre>', tagEnd);
    if (end === -1) break;
    kept.push(prose.slice(pos, start));
    blocks.push({ lang: '', body: decodeEntities(stripTags(prose.slice(tagEnd + 1, end))) });
    pos = end + '</pre>'.length;
    from = pos;
  }
  kept.push(prose.slice(pos));
  return kept.join('\n');
}

/**
 * 설명서를 나눕니다.
 * @returns {{ text: string, prose: string, blocks: {lang: string, body: string}[], inlineCodes: string[], links: {text: string, url: string, image: boolean}[], urls: string[] }}
 */
export function parseReadme(readme) {
  const text = (typeof readme === 'string' ? readme : '').slice(0, MAX_README_CHARS).replace(/\r\n?/g, '\n');
  const blocks = [];
  const proseLines = [];
  let open = null;

  for (const line of text.split('\n')) {
    if (open) {
      const close = /^\s*(?:>\s*)*(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1][0] === open.ch && close[1].length >= open.len) {
        blocks.push({ lang: open.lang, body: open.body.join('\n') });
        open = null;
      } else {
        open.body.push(line);
      }
      continue;
    }
    // 한 줄 안에서 열고 닫는 ```명령``` 모양
    const oneLine = /^\s*(`{3,})([^`]+)\1\s*$/.exec(line);
    if (oneLine) {
      blocks.push({ lang: '', body: oneLine[2].trim() });
      continue;
    }
    const start = /^\s*(?:>\s*)*(`{3,}|~{3,})\s*([^\s`]*)/.exec(line);
    if (start) {
      open = { ch: start[1][0], len: start[1].length, lang: normalizeLang(start[2]), body: [] };
      continue;
    }
    proseLines.push(line);
  }
  if (open) blocks.push({ lang: open.lang, body: open.body.join('\n') });

  let prose = proseLines.join('\n');

  // <pre> 구역도 코드 구역으로 봅니다. (글이 길어도 느려지지 않게 앞에서부터 한 번만 훑습니다.)
  prose = takePreBlocks(prose, blocks);

  const inlineCodes = [];
  for (const m of prose.matchAll(/`([^`\n]{2,300})`/g)) inlineCodes.push(m[1].trim());

  const links = [];
  const seen = new Set();
  const addLink = (linkText, url, image = false) => {
    const u = String(url || '').trim();
    if (!u) return;
    const key = `${image ? '!' : ''}${linkText}\u0000${u}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ text: String(linkText || '').trim(), url: u, image });
  };

  // [![그림 설명](그림 주소)](가는 주소)
  for (const m of prose.matchAll(/\[!\[([^\]]{0,200})\]\([^)\s]{0,500}(?:\s+"[^"]{0,200}")?\)\]\(\s*<?([^)\s>]{1,500})>?[^)]{0,200}\)/g)) {
    addLink(m[1], m[2]);
  }
  // [글자](주소), ![그림](주소)
  for (const m of prose.matchAll(/(!?)\[([^\]\[]{0,300})\]\(\s*<?([^)\s>]{1,500})>?(?:\s+["'][^)]{0,200})?\)/g)) {
    addLink(m[2], m[3], m[1] === '!');
  }
  // <a href="주소">글자</a>
  // (여는 꼬리표를 먼저 찾고 그 안에서 href 를 찾습니다. 이상하게 긴 글에서도 느려지지 않게 하려는 것입니다.)
  for (const m of prose.matchAll(/<a\s[^>]{0,600}>/gi)) {
    const href = /\bhref\s*=\s*["']([^"']{1,500})["']/i.exec(m[0]);
    if (!href) continue;
    const from = m.index + m[0].length;
    const window = prose.slice(from, from + 304);
    const end = window.toLowerCase().indexOf('</a>');
    if (end === -1) continue;
    const inner = window.slice(0, end);
    const alt = /\balt\s*=\s*["']([^"']{0,200})["']/i.exec(inner);
    addLink(alt ? alt[1] : stripTags(inner), decodeEntities(href[1]));
  }
  // [글자][이름] 과 [이름]: 주소
  const refs = new Map();
  for (const m of prose.matchAll(/^\s{0,3}\[([^\]]{1,100})\]:\s*<?(\S{1,500}?)>?(?:\s.*)?$/gm)) refs.set(m[1].toLowerCase(), m[2]);
  if (refs.size) {
    for (const m of prose.matchAll(/\[([^\]\[]{1,300})\]\[([^\]]{0,100})\]/g)) {
      const url = refs.get((m[2] || m[1]).toLowerCase());
      if (url) addLink(m[1], url);
    }
  }

  // 보통 글에 그대로 적힌 주소(코드 구역과 `짧은 코드` 안의 주소는 명령의 일부라서 뺍니다)
  const urls = [];
  const urlSeen = new Set();
  for (const m of prose.replace(/`[^`\n]*`/g, ' ').matchAll(/https?:\/\/[^\s<>()\[\]"'`]{1,500}/g)) {
    const u = m[0].replace(/[.,;:!?]+$/, '');
    if (!urlSeen.has(u)) {
      urlSeen.add(u);
      urls.push(u);
    }
  }

  return { text, prose, blocks, inlineCodes, links, urls };
}

// ---- 검은 창 명령 찾기 ----

// 꼬리표 없는 구역에서도 "명령"이라고 볼 수 있는 첫 낱말들입니다(뒤에 다른 낱말이 따라와야 합니다).
const COMMAND_START = new RegExp(
  '^(?:' +
    [
      'npm', 'npx', 'pnpm', 'pnpx', 'yarn', 'bunx?', 'deno', 'pip3?', 'pipx', 'uvx?', 'poetry', 'pdm', 'conda', 'mamba',
      'curl', 'wget', 'brew', 'apt', 'apt-get', 'dnf', 'yum', 'pacman', 'winget', 'scoop', 'choco',
      'docker', 'docker-compose', 'podman', 'kubectl', 'helm', 'cargo', 'rustup', 'git', 'gh', 'chmod', 'mkdir',
      'irm', 'iwr', 'iex', 'Invoke-WebRequest', 'Invoke-RestMethod', 'Invoke-Expression',
      'ollama', 'unzip', 'dotnet', 'composer', 'gem', 'nvm',
      'cd', 'cp', 'mv', 'ln', 'source', 'export', 'bash', 'sh', 'zsh', 'pwsh', 'powershell', 'tar', 'java',
    ].join('|') +
    ')\\s+\\S',
  'i',
);

// 보통 문장의 첫 낱말로도 흔한 것들은 뒤 모양까지 봅니다.
const COMMAND_SPECIFIC = [
  /^python3?\s+(?:-m\s+\S|-c\s|\S+\.py\b)/i,
  /^py\s+-m\s+\S/i,
  /^node\s+\S+/i,
  /^go\s+(?:install|run|get|build|mod|test)\b/i,
  /^make(?:\s+[\w.-]+)?$/i,
  /^yarn$/i,
  /^claude(?:$|\s+(?:-{1,2}\w|mcp\b|plugins?\b|update\b|doctor\b|install\b|config\b|["']))/i,
  /^(?:codex|gemini|opencode)(?:$|\s+(?:-{1,2}\w|mcp\b|install\b|["']))/i,
  /^\/plugin\s+\S/i,
  /^set\s+\w+=/i,
  /^\.{1,2}\/[\w.-]+/,
];

/** 줄 앞의 입력 표시($, >, PS> 등)를 떼어 냅니다. */
function stripPrompt(line) {
  const t = line.trim();
  const dollar = /^\$\s+(.*)$/.exec(t);
  if (dollar) return { cmd: dollar[1].trim(), dollarPrompt: true };
  const other = /^(?:>|%|❯|➜|PS(?:\s[^>]{0,80})?>|[A-Za-z]:\\[^>]{0,80}>)\s+(.*)$/.exec(t);
  if (other) return { cmd: other[1].trim(), dollarPrompt: false };
  return { cmd: t, dollarPrompt: false };
}

function stripSudo(cmd) {
  return cmd.replace(/^sudo\s+(?:-\w+\s+)*/i, '');
}

/** 이미 알려진 명령 모양으로 시작하는 줄인지 봅니다. */
export function isKnownCommand(cmd) {
  const c = stripSudo(cmd);
  return COMMAND_START.test(c) || COMMAND_SPECIFIC.some((re) => re.test(c));
}

/** 줄 끝의 \ 로 이어진 명령을 한 줄로 붙입니다. */
function joinContinuations(body) {
  return body.replace(/[\\`^]\n\s*/g, ' ');
}

/**
 * 검은 창 명령이 든 코드 구역을 셉니다.
 * - 꼬리표가 bash, sh, powershell 같은 구역: 주석이 아닌 줄이 하나라도 있으면 명령 구역입니다.
 * - 꼬리표가 없거나 모르는 구역: '$ '로 시작하거나 알려진 명령(npm, pip, git clone 등)으로 시작하는 줄이 있어야 합니다.
 * - 문장 속 `짧은 코드`도 알려진 명령으로 시작하면 한 구역으로 셉니다(같은 명령은 한 번만).
 * @returns {{ count: number, lines: string[] }} lines 는 입력 표시와 sudo 를 뗀 명령 줄들
 */
export function commandRegions(parsed) {
  let count = 0;
  const lines = [];
  const seen = new Set();

  for (const block of parsed.blocks) {
    if (CODE_LANGS.has(block.lang) || DATA_LANGS.has(block.lang)) continue;
    const shell = SHELL_LANGS.has(block.lang);
    let found = false;
    for (const raw of joinContinuations(block.body).split('\n')) {
      const t = raw.trim();
      if (!t || t.startsWith('#') || t.startsWith('//') || /^(?:REM|::)\s/i.test(t)) continue;
      const { cmd, dollarPrompt } = stripPrompt(t);
      if (!cmd) continue;
      if (shell || dollarPrompt || isKnownCommand(cmd)) {
        found = true;
        const clean = stripSudo(cmd);
        lines.push(clean);
        seen.add(clean);
      }
    }
    if (found) count += 1;
  }

  for (const code of parsed.inlineCodes) {
    const { cmd, dollarPrompt } = stripPrompt(code);
    if (!cmd || !/\s/.test(cmd)) continue;
    if (!(isKnownCommand(cmd) || (dollarPrompt && /^[\w./-]+\s+\S/.test(cmd)))) continue;
    const clean = stripSudo(cmd);
    if (seen.has(clean)) continue;
    seen.add(clean);
    lines.push(clean);
    count += 1;
  }

  return { count, lines };
}

// ---- 받은 것을 바로 실행하는 명령 ----

/**
 * 'curl … | sh', 'irm … | iex' 처럼 인터넷에서 받은 것을 바로 실행하는 명령이 있는지 봅니다.
 * 승인 요청·검수실·사이트와 같은 판정이 나오도록 한 함수(pipeline/ops/download-command.mjs)를 같이 씁니다.
 */
export function hasPipeToShell(text) {
  return runsDownloaded(text);
}

/** 주소가 http(s) 주소 모양이면 URL 객체를, 아니면 null 을 돌려줍니다. */
export function parseHttpUrl(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!/^https?:\/\//i.test(v) || v.length > 500) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null;
  } catch {
    return null;
  }
}
