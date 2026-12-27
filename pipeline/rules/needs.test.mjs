// 열쇠(API 키)와 다른 서비스 계정이 "꼭 필요한지, 일부 기능에만 필요한지" 가리는 시험입니다.
// 남의 설명서는 저장소에 올리지 않으므로, 실제 저장소 15개에서 본 모양을 지어낸 글로 다시 만들어 씁니다.

import test from 'node:test';
import assert from 'node:assert/strict';

import { detectAccountNeed, detectApiKeyNeed } from './needs.mjs';
import { fence } from './test-helpers.mjs';

const key = (t) => detectApiKeyNeed(t).level;
const account = (t) => detectAccountNeed(t).level;

// ---- 실제 저장소에서 본 모양 ----

const REAL_SHAPES = [
  {
    title: '이어 붙이기는 모두 Optional 제목 아래에 있음(글쓰기 스킬 묶음)',
    readme: [
      '# Post Skills',
      '> It is the only thing we ask. No signup, no email.',
      '## Optional: read posts with DataHub',
      'Without a DataHub token they fall back to asking you to paste the text.',
      'Setup: drop `DATAHUB_TOKEN=...` into your `.env`. Sign in with OAuth on first use.',
      '## Optional: auto-post with PostHub',
      '### Two ways to connect, pick either',
      '**Step 1.** Sign up at https://app.example.com/signup (free)',
      '',
      '**Step 4.** Get your API key: click **Settings**, then **Create Key**.',
      fence('', 'POSTHUB_API_KEY=sk_paste_your_key_here'),
      '## Troubleshooting',
      '| "PostHub API key not provided" | Your `.env` file is missing. |',
    ],
    key: 'optional',
    account: 'optional',
  },
  {
    title: '열쇠가 개발·유지보수 설명에만 나옴(디자인 스킬)',
    readme: [
      '# Design Skill',
      '## Install',
      fence('bash', 'npx design-skill init'),
      '## Contributing',
      '### Catalog refresh',
      'Configure `FONTS_API_KEY` as a GitHub Actions secret, then run and download the artifact:',
      '## Automated Releases',
      'The release workflow uses the default `GITHUB_TOKEN` and the repository `NPM_TOKEN` secret.',
    ],
    key: 'none',
    account: 'none',
  },
  {
    title: '열쇠가 없으면 다른 방식으로 쓰라고 안내함(코드 검토 도구)',
    readme: [
      '# Review Tool',
      '### Quick Start',
      '| | Native mode | Delegation mode |',
      '|---|---|---|',
      '| Choose it when | You have a model endpoint | You have no separate API key, or want to use your existing agent subscription |',
      '',
      'The interactive UI guides you through provider selection, API key entry, and model configuration.',
    ],
    key: 'either',
    account: 'none',
  },
  {
    title: '열쇠 또는 로그인 가운데 하나(브라우저 기록 도구)',
    readme: [
      '# Capture Tool',
      '## Usage',
      "The agent reads nothing else of your home folder but the tools it needs, doesn't see your API keys, and writes only in its folder.",
      '- The agent signs in with `MODEL_API_KEY` or your existing CLI login.',
      '- Sites you sign in to stay signed in for the next capture.',
      '## Development',
      'Build: `./scripts/build.sh`. Requires Python 3.11+ and an API key for agent mode.',
    ],
    key: 'either',
    account: 'none',
  },
  {
    title: '열쇠가 없으면 이미 로그인한 도구를 씀(그림 스킬)',
    readme: [
      '# Sprite Skill',
      '### 1. Install',
      'Optional: configure an API key ([Setting API keys](#keys)). Without one, the agent uses your signed-in Codex or Grok CLI.',
      '### Setting API keys',
      fence('json', '{\n  "OPENAI_API_KEY": "sk-...",\n  "XAI_API_KEY": "xai-..."\n}'),
      '## Requirements',
      '| For | Needs |',
      '|---|---|',
      '| Image generation (one of) | An API key for OpenAI or fal.ai ([Setting API keys](#keys)), or your own signed-in Codex CLI |',
    ],
    key: 'either',
    account: 'optional',
  },
  {
    title: '구독 로그인으로도 되고, 후원사 소개에 가입 안내가 있음(소식 모음 도구)',
    readme: [
      '# Brief',
      '## Quick Start',
      '### CLI in 3 Steps',
      'Eligible subscribers can choose `chat-login` via [Sign in with ChatGPT](docs/login.md) without an OpenAI API key.',
      '<details>',
      '<summary><strong>Manual Configuration</strong></summary>',
      '',
      fence('bash', 'cp .env.example .env    # Add your API keys'),
      '</details>',
      '',
      '## Supported By',
      '| Sponsor | Thanks! [Sign up through this link](https://ads.example.com/ref) and get your API key. |',
    ],
    key: 'either',
    account: 'optional',
  },
  {
    title: '설정 화면에서 로그인과 열쇠를 다룬다고만 말함(웹 화면 도구)',
    readme: ['# Agent Web', '## Features', '- **Configuration**: manage provider login and API keys without leaving the page.'],
    key: 'either',
    account: 'none',
  },
  {
    title: '여러 인증 방법 가운데 하나로 열쇠를 듦(자동화 부품)',
    readme: ['# Bot Action', 'It supports multiple authentication methods including the direct model API (API key or workload identity federation) and three clouds.'],
    key: 'either',
    account: 'none',
  },
  {
    title: '시작 순서 안에 열쇠 입력이 있음. 가입은 직접 띄워 쓰는 길도 있음(관찰 도구)',
    readme: [
      '# Trace Platform',
      '## Get started',
      '**1. Get your keys.** [Create a free Cloud account](https://app.example.com/register), or run it on your machine with Docker:',
      '',
      'Open **Keys**, select **Add API Key**, and copy the API key before you close the dialog.',
      fence('bash', 'pip install trace-sdk\nexport TRACE_API_KEY="<your API key>"'),
      '### Telemetry',
      'No traces, prompts or API keys, ever.',
    ],
    key: 'required',
    account: 'optional',
  },
  {
    title: '열쇠도 계정도 말하지 않음(계산 부품, 화면 부품)',
    readme: ['# Solver', '## Install', fence('bash', 'pip install solver'), 'Emits output as tokens arrive. The project has no official token or coin.'],
    key: 'none',
    account: 'none',
  },
];

for (const s of REAL_SHAPES) {
  test(`실제에서 본 모양: ${s.title}`, () => {
    const text = s.readme.join('\n');
    assert.equal(key(text), s.key, '열쇠');
    assert.equal(account(text), s.account, '계정');
  });
}

// ---- 열쇠 ----

test('열쇠: 설명서가 필요하다고 분명히 말하면 필수입니다', () => {
  for (const t of [
    'You need an API key from the provider.',
    'An OpenAI API key is required.',
    'You must set `OPENAI_API_KEY` before the first run.',
    '## Prerequisites\n\n- Node.js 22\n- An OpenAI API key',
    '## Authentication\n\nThis tool requires a personal access token.',
    'Without an API key, the app will not start.',
    'Set your API key. Without it, the app does not work.',
    '## 준비물\n\n- API 키',
    '## Configuration\n\n| Variable | Required | Meaning |\n|---|---|---|\n| `OPENAI_API_KEY` | Yes | Model access |',
  ]) {
    assert.equal(key(t), 'required', t);
  }
});

test('열쇠: 설치·실행 순서 안에 열쇠를 넣는 단계가 있으면 필수입니다', () => {
  for (const t of [
    `## Quick start\n${fence('bash', 'npm install\nexport OPENAI_API_KEY=sk-...\nnpm start')}`,
    `## Installation\n${fence('json', '{ "command": "npx", "env": { "MAPS_API_KEY": "your-key" } }')}`,
    `## Usage\n${fence('bash', 'notes --api-key YOUR_KEY input.txt')}`,
    '## Setup\n\n1. Install the app.\n2. Log in to the console and create an API key or copy an existing one.\n3. Paste your API key in the settings.',
    '<h2>Getting Started</h2>\n\nAdd `OPENAI_API_KEY` to your `.env` file.',
  ]) {
    assert.equal(key(t), 'required', t);
  }
});

test('열쇠: 선택 사항이거나, 다른 길이 있거나, 애매하면 일부 기능용입니다', () => {
  for (const t of [
    'API key (optional)',
    'If you want translations, add your API key.',
    '## Quick start\n\nSet `OPENAI_API_KEY`, or run a local model with Ollama.',
    'Set your API key. Without it, the app falls back to demo data.',
    'No API key needed for search, but set GEMINI_API_KEY for images.',
    'You need an API key for the voice feature.',
    'Bring your own key (BYOK).',
    'Never commit your API key. You must keep it out of the repository.',
    '## Configuration\n\nThe tool reads `OPENAI_API_KEY` from the environment.',
    '## FAQ\n\nDo I need an API key?',
    '## Configuration\n\n| Variable | Required |\n|---|---|\n| `OPENAI_API_KEY` | No |',
    `## Quick start\n\nOptional, for private repositories:\n${fence('bash', 'export GITHUB_TOKEN=...')}`,
    `## Quick start\n${fence('bash', 'npx notes\n# Optional: higher limits\nexport GITHUB_TOKEN=...')}`,
  ]) {
    assert.equal(key(t), 'optional', t);
  }
});

test('열쇠: AI 서비스의 로그인·구독으로도 되면 "둘 중 하나"입니다', () => {
  for (const t of [
    '## Quick start\n\nSign in with ChatGPT or set `OPENAI_API_KEY`.',
    '## Usage\n\nSet `OPENAI_API_KEY`, or use your existing Claude subscription.',
    'Set your API key. Without one, the agent uses your signed-in Codex.',
    '## Setup\n\n- An Anthropic API key or a Claude login',
    'Set `GEMINI_API_KEY`.\n\nOr run it through your own Antigravity sign-in: no API key needed.',
  ]) {
    assert.deepEqual(detectApiKeyNeed(t), { level: 'either', clear: false }, t);
  }
});

test('열쇠: AI 서비스가 아니거나, 선택이거나, 기능 하나에만 쓰는 로그인은 "둘 중 하나"로 보지 않습니다', () => {
  for (const [t, want] of [
    ['## Quick start\n\nSet `OPENAI_API_KEY`, or run a local model with Ollama.', 'optional'],
    ['Set MAPS_API_KEY or log in to the map site.', 'optional'],
    ['Optional: set `OPENAI_API_KEY` or sign in with ChatGPT to get summaries.', 'optional'],
    ['Set `OPENAI_API_KEY` or sign in with ChatGPT for the voice feature.', 'optional'],
    ['## Optional: pictures\n\nSet `OPENAI_API_KEY` or use your ChatGPT subscription.', 'optional'],
    ['Runs on your own Codex sign-in, never on an API key.', 'none'],
  ]) {
    assert.equal(key(t), want, t);
  }
});

test('열쇠: 관리하는 사람용 설명에만 나오는 열쇠는 세지 않고, 쓰는 사람용 설명에도 있으면 셉니다', () => {
  for (const head of ['## Contributing', '## Development', '## Maintainers', '## Automated Releases', '## Publishing', '## 개발에 참여하기']) {
    const t = `${head}\n\nYou must set \`NPM_TOKEN\` before a release.`;
    assert.deepEqual(detectApiKeyNeed(t), { level: 'none', clear: true }, head);
    assert.equal(key(`## Setup\n\nSet \`OPENAI_API_KEY\`.\n\n${t}`), 'required', head);
  }
  assert.equal(key('## Advanced\n\nSet `GITHUB_TOKEN` for higher limits.'), 'optional');
});

test('열쇠: 한 문장에 필수와 선택이 함께 있으면 가까운 말을 따릅니다', () => {
  assert.equal(key('Set MAPS_API_KEY (required) and VOICE_API_KEY (optional).'), 'required');
  assert.equal(key('Node 22 is required and MAPS_API_KEY (optional) adds maps.'), 'optional');
});

test('열쇠: 필요 없다는 말뿐이면 없는 것으로 봅니다', () => {
  for (const t of ['No API key required.', 'Works without an OpenAI API key.', 'Runs on your own sign-in, never on an API key.', 'API 키 없이 씁니다.', '', null]) {
    assert.deepEqual(detectApiKeyNeed(t), { level: 'none', clear: true }, String(t));
  }
});

test('열쇠: 기능 하나가 열쇠 없이 된다는 말이 필수인 열쇠를 가리지 않습니다', () => {
  const t = `## Features\n\n- Web search with DuckDuckGo (no API key required)\n\n## Quick start\n${fence('bash', 'export OPENAI_API_KEY=sk-...\nresearch run')}`;
  assert.equal(key(t), 'required');
});

test('열쇠: 후원사 소개 속 말은 세지 않습니다', () => {
  assert.equal(key('## Sponsors\n\nYou need an API key from our sponsor.'), 'none');
  assert.equal(account('## Sponsors\n\nSign up with this link.'), 'none');
});

test('열쇠: 선택이라고 분명히 적혔을 때만 clear 가 true 입니다(바로 쓰기 후보 판정에 씀)', () => {
  assert.deepEqual(detectApiKeyNeed('Optional: add an API key for translation.'), { level: 'optional', clear: true });
  assert.deepEqual(detectApiKeyNeed('## Features\n\n- Manage API keys on one page.'), { level: 'optional', clear: false });
  assert.deepEqual(detectApiKeyNeed('Set OPENAI_API_KEY, or run a local model with Ollama.'), { level: 'optional', clear: false });
});

// ---- 다른 서비스 계정 ----

test('계정: 필요하다고 말하거나 시작 순서에 가입이 있으면 필수입니다', () => {
  for (const t of [
    'Sign up with your email first.',
    'It requires a Slack account.',
    '## Getting started\n\n1. Create an account on the website.\n2. Open the board.',
    '## Prerequisites\n\n- Create a GitHub account',
  ]) {
    assert.equal(account(t), 'required', t);
  }
});

test('계정: 선택이거나, 다른 길이 있거나, 스치는 말이면 일부 기능용입니다', () => {
  for (const t of [
    'Optionally, sign in with Google to sync.',
    '## Quick start\n\nCreate a free account, or self-host it with Docker.',
    '## Features\n\n- Sign in with Google or email',
    '## Features\n\n- OAuth support',
    'No sign-up needed to read. Sign in to Notion to export pages.',
  ]) {
    assert.equal(account(t), 'optional', t);
  }
});

test('계정: Claude 로그인, 필요 없다는 말, 주소 속 글자는 세지 않습니다', () => {
  for (const t of [
    'Log in to Claude before you start.',
    'No signup, no email.',
    'Works without an account.',
    'You do not need to create an account.',
    '[Docs](https://example.com/sign-up) explain more.',
    'Set a password to sign in with; the default is empty.',
    'The installer asks you to create an admin account.',
    '',
    null,
  ]) {
    assert.equal(account(t), 'none', String(t));
  }
});

test('계정: skipAi 를 주면 AI 서비스의 로그인만 빼고 봅니다', () => {
  assert.equal(detectAccountNeed('## Setup\n\nSign in with ChatGPT.', { skipAi: true }).level, 'none');
  assert.equal(detectAccountNeed('## Setup\n\nSign in with ChatGPT.').level, 'required');
  assert.equal(detectAccountNeed('## Setup\n\nSign up for DataHub.', { skipAi: true }).level, 'required');
});

test('아주 길고 이상한 글도 금방 끝납니다', () => {
  const pieces = ['API key or ', 'api key or login ', 'no no no api key ', '<h1 key', '</<h1>key', '| key ', '[key](', 'A_API_KEY ', 'create a free x account or ', '# key\n', '```\napi_key=1\n'];
  const started = Date.now();
  for (const p of pieces) {
    const junk = p.repeat(Math.ceil(400000 / p.length));
    detectApiKeyNeed(junk);
    detectAccountNeed(junk);
  }
  assert.ok(Date.now() - started < 5000);
});
