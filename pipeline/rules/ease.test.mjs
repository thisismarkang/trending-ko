// 쉬운 정도 규칙 시험입니다. 규칙마다 가짜 저장소를 한 개 이상 넣어 봅니다. 인터넷은 쓰지 않습니다.
// 가짜 저장소 가운데 "실제에서 본 유형"이라고 적은 것은 2026-12-27 에 실제 Trending 15개에서 본 모양을
// 직접 지어낸 짧은 설명서로 다시 만든 것입니다(남의 설명서 문장을 베끼지 않았습니다).

import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluate, RULES, CHECK_INFO, effectiveEase } from './index.mjs';
import { realConfig as config, fakeApi, fence, FILLER, NOW } from './test-helpers.mjs';

const PY_IMPORT_1 = fence('python', 'from weeklynotes import Client\nclient = Client()\nprint(client.run())');
const PY_IMPORT_2 = fence('python', 'import weeklynotes\nweeklynotes.configure(depth=2)');

const NONSTANDARD_LICENSE = { key: 'other', name: 'Other', spdx_id: 'NOASSERTION' };

// 한글로 쓴 짧은 설명서(200자를 넘깁니다). 명령도 설치 안내도 없습니다.
const KOREAN_COLLECTION_README = [
  '# 이상한 영상 박물관',
  '',
  '인터넷에서 한때 널리 퍼졌지만 지금은 찾기 어려운 영상을 모아 두는 곳입니다.',
  '원래 올린 사람의 영상이 아직 남아 있는 것은 넣지 않습니다. 법에 어긋나는 것도 넣지 않습니다.',
  '',
  '[영상 박물관 열기](https://somebody.example.com/museum/)에서 목록을 고르면 바로 볼 수 있습니다.',
  '',
  '파일 이름을 고쳐야 하거나 넣고 싶은 영상이 있으면 알려 주세요. 메일로 보내 주셔도 됩니다.',
  '답이 늦을 수 있습니다. 메일을 자주 보지 않기 때문입니다. 그래도 받은 글은 모두 읽습니다.',
].join('\n');

/**
 * 가짜 저장소 표. want 에 적은 것만 확인합니다.
 * prereq 는 준비물 id 목록(순서까지), kind 는 signals.kind 입니다.
 * checkIds 는 있어야 하는 확인할 점, noCheckIds 는 없어야 하는 확인할 점입니다.
 */
const CASES = [
  // ---- Claude 스킬·플러그인 ----
  {
    title: '스킬: 설명서가 claude.ai 에 올리는 방법을 안내하면 준비물 단계이고, 후보로는 올리지 않음 (E2-1)',
    input: {
      api: fakeApi({ name: 'meeting-notes-skill', topics: ['claude-skills'] }),
      tree: ['SKILL.md', 'README.md'],
      readme: `${FILLER}\n\nZip the folder and add it in the claude.ai settings page.`,
    },
    want: { kind: 'claude-skill', level: 'prep', ruleIds: ['E2-1'], candidateReady: false, prereq: ['claude-paid'] },
  },
  {
    title: '스킬: SKILL.md 가 있고 설명서에 검은 창 명령이 없으면 준비물 단계. Claude 유료 요금제는 claude-paid 로 적음 (E2-1)',
    input: {
      api: fakeApi({ name: 'report-skill', topics: ['agent-skills'] }),
      tree: ['SKILL.md'],
      readme: `${FILLER}\n\nRequires Claude Pro or Max.`,
    },
    want: { kind: 'claude-skill', level: 'prep', ruleIds: ['E2-1'], candidateReady: false, prereq: ['claude-paid'], mentionsPaidPlan: true },
  },
  {
    title: '스킬: 열쇠(API 키)를 요구하면 준비물에 더함 (E2-1)',
    input: {
      api: fakeApi({ name: 'translate-skill', topics: ['skill-md'] }),
      tree: ['SKILL.md'],
      readme: `${FILLER}\n\nPut your DEEPL_API_KEY in the settings field first.`,
    },
    want: { kind: 'claude-skill', level: 'prep', ruleIds: ['E2-1'], candidateReady: false, prereq: ['claude-paid', 'api-key'] },
  },
  {
    title: "스킬: SKILL.md 가 있어도 설명서의 설치 방법이 '/plugin marketplace add' 명령뿐이면 검은 창 단계 (E3-2)",
    input: {
      api: fakeApi({ name: 'office-skills', topics: ['claude-skills'] }),
      tree: ['skills/minutes/SKILL.md', '.claude-plugin/marketplace.json'],
      readme: `${FILLER}\n${fence('', '/plugin marketplace add somebody/office-skills\n/plugin install office-skills')}`,
    },
    want: { kind: 'claude-skill', level: 'paste', ruleIds: ['E3-2'], candidateReady: false, prereq: ['claude-paid', 'claude-code', 'terminal'] },
  },
  {
    title: '스킬: 점으로 시작하는 폴더 안의 SKILL.md 도 이름이 스킬이면 스킬로 봄. 명령이 없으면 준비물 단계 (E2-1)',
    input: {
      api: fakeApi({ name: 'office-skills' }),
      tree: ['.claude/skills/minutes/SKILL.md'],
      readme: FILLER,
    },
    want: { kind: 'claude-skill', level: 'prep', ruleIds: ['E2-1'], candidateReady: false, prereq: ['claude-paid'] },
  },
  {
    title: '스킬: SKILL.md 를 확인하지 못했어도 설명서가 claude.ai 에 올리는 방법을 안내하면 준비물 단계 (E2-1)',
    input: {
      api: fakeApi({ name: 'writing-pack', topics: ['agent-skills'] }),
      tree: ['.claude-plugin/marketplace.json', 'LICENSE'],
      readme: `${FILLER}\n${fence('', '/plugin marketplace add somebody/writing-pack')}\n### claude.ai\n\nZip one skill folder and upload it in Settings > Capabilities.`,
    },
    want: { kind: 'claude-skill', level: 'prep', ruleIds: ['E2-1'], candidateReady: false, prereq: ['claude-paid'], hasSkillMd: false },
  },
  {
    title: '스킬: claude.ai 에 올리기가 안 된다고 적혀 있으면 안내로 치지 않고 검은 창 단계 (E3-2)',
    input: {
      api: fakeApi({ name: 'writing-pack', topics: ['agent-skills'] }),
      tree: ['.claude-plugin/marketplace.json'],
      readme: `${FILLER}\n${fence('', '/plugin marketplace add somebody/writing-pack')}\nUploading the zip to claude.ai is not supported yet.`,
    },
    want: { kind: 'claude-skill', level: 'paste', ruleIds: ['E3-2'], candidateReady: false },
  },
  {
    title: '실제에서 본 유형: 스킬 묶음이고 설명서가 Claude 앱 화면에서 추가하는 길을 안내함. 곁가지 명령과 코드 예시가 있어도 준비물 단계 (E2-1)',
    input: {
      api: fakeApi({ name: 'post-skills', description: 'Claude skills for writing posts', topics: ['claude-skills'] }),
      tree: ['.claude-plugin/plugin.json', 'skills/post-writer/SKILL.md', 'skills/post-writer/scripts/score.py', 'requirements.txt'],
      readme: [
        FILLER,
        '## Install',
        '### Codex CLI',
        fence('bash', 'codex plugin marketplace add somebody/post-skills'),
        '### claude.ai (web)',
        '',
        '1. Open claude.ai and click **Customize** in the sidebar',
        '2. Open the **Plugins** tab and click **Add**',
        '3. Choose **Add marketplace**, then paste `somebody/post-skills`',
        '',
        '> Skills need a paid Claude plan (Pro, Max, Team or Enterprise) with code execution turned on.',
        '',
        '### Optional: let it publish for you',
        fence('bash', 'pip install requests'),
        '<details><summary>For developers</summary>',
        fence('python', 'from lib import PostClient\nclient = PostClient()'),
        '</details>',
      ].join('\n'),
    },
    want: {
      kind: 'claude-skill', level: 'prep', ruleIds: ['E2-1'], candidateReady: false, prereq: ['claude-paid'],
      needsCoding: false, mentionsPaidPlan: true, checkIds: ['executables'], executableFiles: ['skills/post-writer/scripts/score.py'],
    },
  },
  {
    title: '실제에서 본 유형: 스킬 묶음이고 설치가 명령뿐임 (E3-2). 요금제 낱말이 스쳐도 유료 요금제로 적지 않음',
    input: {
      api: fakeApi({ name: 'pixel-forge', description: 'Agent skills that turn a request into pixel art', topics: ['agent-skills'] }),
      tree: [
        '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json', 'skills/draw/SKILL.md', 'skills/animate/SKILL.md',
        'skills/draw/scripts/render.py', 'requirements.txt',
      ],
      readme: [
        FILLER,
        fence('bash', 'claude plugin marketplace add somebody/pixel-forge\nclaude plugin install pixel-forge@pixel-forge\npython -m pip install pillow'),
        'Without a key the agent uses your own signed-in subscription quota.',
      ].join('\n'),
    },
    want: {
      kind: 'claude-skill', level: 'paste', ruleIds: ['E3-2'], candidateReady: false, prereq: ['claude-paid', 'claude-code', 'terminal'],
      mentionsPaidPlan: false, checkIds: ['executables'],
    },
  },
  {
    title: '실제에서 본 유형: 스킬이고 claude.ai 올리기는 "하지 말라"고 적혀 있음. 설치는 명령 (E3-2)',
    input: {
      api: fakeApi({ name: 'layout-helper-skill', description: 'An AI skill for page layouts' }),
      tree: ['.claude-plugin/plugin.json', '.claude/skills/layout/SKILL.md', '.claude/skills/layout/scripts/search.py', 'scripts/smoke.sh'],
      readme: [
        FILLER,
        fence('', '/plugin marketplace add somebody/layout-helper-skill'),
        fence('bash', 'npm install -g layout-helper-cli\nlayout-helper init'),
        '### Claude.ai\'s "Upload a skill" dialog says the zip has too many files',
        '',
        'Do not upload the whole repository zip. This project does not publish a separate zip for manual upload.',
      ].join('\n'),
    },
    want: {
      kind: 'claude-skill', level: 'paste', ruleIds: ['E3-2'], candidateReady: false, prereq: ['claude-paid', 'claude-code', 'terminal'],
      checkIds: ['executables'], executableFiles: ['.claude/skills/layout/scripts/search.py'],
    },
  },
  {
    title: '플러그인: SKILL.md 없이 플러그인 파일만 있으면 검은 창 단계 (E3-1)',
    input: {
      api: fakeApi({ name: 'review-plugin' }),
      tree: ['.claude-plugin/plugin.json', 'commands/review.md'],
      readme: `${FILLER}\n${fence('', '/plugin marketplace add somebody/review-plugin')}`,
    },
    want: { kind: 'claude-plugin', level: 'paste', ruleIds: ['E3-1'], candidateReady: false, prereq: ['claude-paid', 'claude-code', 'terminal'] },
  },
  {
    title: "플러그인: 파일 목록이 없어도 설명서에 '/plugin marketplace add' 가 있으면 검은 창 단계 (E3-1)",
    input: {
      api: fakeApi({ name: 'helper-pack' }),
      tree: [],
      readme: `${FILLER}\n\nRun \`/plugin marketplace add somebody/helper-pack\` inside Claude Code.`,
    },
    want: { kind: 'claude-plugin', level: 'paste', ruleIds: ['E3-1'], commandBlocks: 1 },
  },
  {
    title: '플러그인: 설명서가 Claude 데스크톱 앱 화면에서 추가하는 길을 안내하면 준비물 단계 (E2-1)',
    input: {
      api: fakeApi({ name: 'review-plugin' }),
      tree: ['.claude-plugin/plugin.json'],
      readme: `${FILLER}\n${fence('', '/plugin marketplace add somebody/review-plugin')}\n### Claude Desktop\n\nOpen Claude Desktop, click **Customize**, open the **Plugins** tab and choose **Add marketplace**.`,
    },
    want: { kind: 'claude-plugin', level: 'prep', ruleIds: ['E2-1'], candidateReady: false, prereq: ['claude-paid'] },
  },
  {
    title: '스킬: 주제어는 스킬인데 SKILL.md 를 확인하지 못하고 명령만 있으면 검은 창 단계 (E3-2)',
    input: {
      api: fakeApi({ name: 'memo-helper', topics: ['agent-skills'] }),
      tree: [],
      readme: `${FILLER}\n${fence('bash', 'git clone https://github.com/somebody/memo-helper ~/.claude/skills/memo-helper')}`,
    },
    want: { kind: 'claude-skill', level: 'paste', ruleIds: ['E3-2'], prereq: ['claude-paid', 'claude-code', 'terminal'] },
  },
  {
    title: '스킬: SKILL.md 가 있어도 pip 설치 명령이 있으면 검은 창 단계 (E3-2)',
    input: {
      api: fakeApi({ name: 'chart-skill', topics: ['claude-skills'] }),
      tree: ['SKILL.md', 'requirements.txt'],
      readme: `${FILLER}\n${fence('bash', 'pip install -r requirements.txt')}`,
    },
    want: { kind: 'claude-skill', level: 'paste', ruleIds: ['E3-2'], candidateReady: false },
  },
  {
    title: '스킬: SKILL.md 가 있어도 받은 것을 바로 실행하는 설치 명령이 있으면 검은 창 단계 (E3-2)',
    input: {
      api: fakeApi({ name: 'deck-skill', topics: ['claude-skills'] }),
      tree: ['SKILL.md'],
      readme: `${FILLER}\n${fence('bash', 'curl -fsSL https://example.com/install.sh | bash')}`,
    },
    want: { kind: 'claude-skill', level: 'paste', ruleIds: ['E3-2'], checkIds: ['pipe-to-shell'] },
  },
  {
    title: '스킬인데 사용법이 코드 예시이면 확인 중 (E5-3)',
    input: {
      api: fakeApi({ name: 'data-skill', topics: ['claude-skills'] }),
      tree: ['SKILL.md'],
      readme: `${FILLER}\n${PY_IMPORT_1}${PY_IMPORT_2}`,
    },
    want: { kind: 'claude-skill', level: 'unknown', ruleIds: ['E5-3'], candidateReady: false },
  },
  {
    title: '주제어만 스킬이고 SKILL.md 도 명령도 없으면 확인 중 (E5-3)',
    input: {
      api: fakeApi({ name: 'idea-pack', topics: ['agent-skills'] }),
      tree: [],
      readme: FILLER,
    },
    want: { kind: 'claude-skill', level: 'unknown', ruleIds: ['E5-3'], prereq: ['claude-paid'] },
  },

  // ---- SKILL.md 를 곁들였지만 스킬이 아닌 것 ----
  {
    title: '실제에서 본 유형: 직접 설치해 돌리는 프로그램이 에이전트용 SKILL.md 와 데모 주소를 곁들임. 스킬도 웹 도구도 아니고 검은 창 단계 (E3-4)',
    input: {
      api: fakeApi({
        name: 'daybrief', description: 'Your own news radar. Makes a daily briefing from your feeds.',
        homepage: 'https://daybrief.example.com', topics: ['news', 'llm'],
      }),
      tree: ['pyproject.toml', 'Dockerfile', 'skills/daybrief/SKILL.md', 'skills/daybrief/scripts/ops.py', 'scripts/run.sh'],
      readme: [
        FILLER,
        '[Live Demo](https://demo.example.com/daybrief/)',
        '## Quick Start',
        '### With an AI assistant',
        fence('bash', 'npx skills add somebody/daybrief --skill daybrief'),
        '### CLI',
        fence('bash', 'git clone https://github.com/somebody/daybrief.git\ncd daybrief\nuv sync\nuv run daybrief'),
        'Eligible subscribers can pick `chat-login` via [Sign in with ChatGPT](docs/login.md) without an OpenAI API key.',
        fence('bash', 'cp .env.example .env   # add your API keys'),
        '| **Email Subscription** | Sends the briefing to subscribers |',
      ].join('\n'),
    },
    want: {
      kind: 'cli', level: 'paste', ruleIds: ['E3-4'], candidateReady: false, prereq: ['ai-access', 'terminal'],
      hasSkillMd: true, mentionsPaidPlan: false, noCheckIds: ['executables'], executableFiles: [],
    },
  },
  {
    title: '실제에서 본 유형: 개발 작업용 도구가 스킬 주제어·SKILL.md·플러그인 파일을 곁들임. 스킬이 아니라 개발자용 (E4-1)',
    input: {
      api: fakeApi({ name: 'diff-review', description: 'AI code review tool with line-level comments', topics: ['agent-skills', 'code-review'] }),
      tree: ['go.mod', '.claude-plugin/marketplace.json', 'skills/diff-review/SKILL.md', 'skills/diff-review/scripts/review.py', 'install.sh'],
      releases: ['diff-review-windows-amd64.exe', 'diff-review-linux-amd64'],
      readme: [
        FILLER,
        fence('bash', 'npx skills add somebody/diff-review'),
        fence('bash', 'npm install -g diff-review\ndiff-review run'),
        'It uses its own provider settings, not your Claude Code Team/Pro subscription login.',
      ].join('\n'),
    },
    want: {
      kind: 'library', level: 'dev', ruleIds: ['E4-1'], candidateReady: false, prereq: ['terminal', 'coding'],
      mentionsPaidPlan: false, installers: ['exe'], noCheckIds: ['executables'], executableFiles: [],
    },
  },
  {
    title: '실제에서 본 유형: 화면 부품 묶음(디자인 시스템)이 플러그인과 SKILL.md 를 곁들임. 개발자용 (E4-1)',
    input: {
      api: fakeApi({ name: 'brick-ui', description: 'An open source design system that is agent ready' }),
      tree: ['package.json', '.claude-plugin/marketplace.json', 'plugins/brick/.claude-plugin/plugin.json', 'plugins/brick/skills/brick/SKILL.md'],
      readme: `${FILLER}\n${fence('bash', 'npm install @brick/core')}`,
    },
    want: { kind: 'library', level: 'dev', ruleIds: ['E4-1'], prereq: ['terminal', 'coding'], noCheckIds: ['executables'] },
  },
  {
    title: '실제에서 본 유형: 문서를 바꿔 주는 도구. 설명서가 "설치 없이 브라우저에서"를 직접 말하면 곁들인 SKILL.md·설치 명령·코드 예시가 있어도 웹 도구 후보 (E1-2)',
    input: {
      api: fakeApi({
        name: 'DocuMill', description: 'Turns PDFs and office documents into Markdown',
        homepage: 'https://documill.example.com', license: NONSTANDARD_LICENSE,
      }),
      tree: ['pyproject.toml', 'skills/documill/SKILL.md', 'scripts/bench.py'],
      readme: [
        FILLER,
        '### Try Online',
        '',
        'Try DocuMill in your browser without installing anything:',
        '',
        '- [Demo on HuggingFace](https://huggingface.co/spaces/somebody/DocuMill)',
        '',
        '### Use with AI agents',
        fence('bash', 'npx skills add somebody/DocuMill --skill documill'),
        '### Install manually',
        fence('bash', 'pip install uv\nuv pip install -U documill\ndocumill parse report.pdf'),
        '### Python SDK',
        fence('python', 'from documill import Client\nclient = Client()\nprint(client.read("paper.pdf"))'),
      ].join('\n'),
    },
    want: {
      kind: 'web-app', level: 'prep', ruleIds: ['E1-2'], candidateReady: true, prereq: [], needsCoding: false, hasSkillMd: true,
      translateAllowed: false, checkIds: ['nonstandard-license'], noCheckIds: ['executables'],
    },
  },

  // ---- 일반 도구: 웹에서 바로 열림 ----
  {
    title: '웹: 바로 열리는 주소가 있고 걸리는 것이 없으면 바로 쓰기 후보 (E1-2)',
    input: {
      api: fakeApi({ name: 'notes-board', homepage: 'https://notes.example.com' }),
      readme: `${FILLER}\n\n[Live demo](https://notes.example.com)`,
    },
    want: { kind: 'web-app', level: 'prep', ruleIds: ['E1-2'], candidateReady: true, prereq: [] },
  },
  {
    title: '웹: 열쇠(API 키)를 요구하면 준비물 단계 (E2-2)',
    input: {
      api: fakeApi({ name: 'notes-board' }),
      readme: `${FILLER}\n\n[Try it online](https://notes.example.com)\n\nYou need an API key from the provider.`,
    },
    want: { kind: 'web-app', level: 'prep', ruleIds: ['E2-2'], candidateReady: false, prereq: ['api-key'] },
  },
  {
    title: '웹: 열쇠가 선택 사항이라고 분명히 적혀 있으면 후보로 두고, 준비물에는 일부 기능용으로 적음 (E1-2)',
    input: {
      api: fakeApi({ name: 'notes-board' }),
      readme: `${FILLER}\n\n[Try it online](https://notes.example.com)\n\nOptional: add your own API key in the settings to translate notes.`,
    },
    want: { kind: 'web-app', level: 'prep', ruleIds: ['E1-2'], candidateReady: true, prereq: ['api-key-optional'] },
  },
  {
    title: '웹: 열쇠 이야기가 있는데 꼭 필요한지 분명하지 않으면 후보로 올리지 않음. 단계는 그대로 준비물 (E2-2)',
    input: {
      api: fakeApi({ name: 'notes-board' }),
      readme: `${FILLER}\n\n[Try it online](https://notes.example.com)\n\n## Features\n\n- Manage API keys and models on one page.`,
    },
    want: { kind: 'web-app', level: 'prep', ruleIds: ['E2-2'], candidateReady: false, prereq: ['api-key-optional'] },
  },
  {
    title: '웹: 다른 서비스의 유료 요금제를 요구하면 준비물 단계이고 paid-plan 을 붙임 (E2-2)',
    input: {
      api: fakeApi({ name: 'notes-board' }),
      readme: `${FILLER}\n\n[Try it online](https://notes.example.com)\n\nYou need ChatGPT Plus.`,
    },
    want: { kind: 'web-app', level: 'prep', ruleIds: ['E2-2'], candidateReady: false, prereq: ['paid-plan'] },
  },
  {
    title: '웹: 스킬이 아닌 도구가 Claude 유료 요금제를 요구하면 claude-paid 를 붙임 (E2-2)',
    input: {
      api: fakeApi({ name: 'notes-board' }),
      readme: `${FILLER}\n\n[Try it online](https://notes.example.com)\n\nRequires Claude Pro.`,
    },
    want: { kind: 'web-app', level: 'prep', ruleIds: ['E2-2'], candidateReady: false, prereq: ['claude-paid'] },
  },
  {
    title: '웹에서 열리는데 사용법이 코드 예시이면 확인 중 (E5-3)',
    input: {
      api: fakeApi({ name: 'notes-board' }),
      readme: `${FILLER}\n\n[Playground](https://play.example.com)\n${PY_IMPORT_1}${PY_IMPORT_2}`,
    },
    want: { kind: 'web-app', level: 'unknown', ruleIds: ['E5-3'], candidateReady: false },
  },
  {
    title: '데모 주소는 있지만 설명서가 설치 명령만 안내하면 웹 도구로 보지 않고 검은 창 단계 (E3-4)',
    input: {
      api: fakeApi({ name: 'team-board', description: 'A shared board for small teams' }),
      readme: `${FILLER}\n\n[Live demo](https://board.example.com)\n${fence('bash', 'docker compose up -d')}\nThen open http://localhost:3000 in your browser.`,
    },
    want: { kind: 'unknown', level: 'paste', ruleIds: ['E3-4'], candidateReady: false, prereq: ['terminal'], webDemoUrl: 'https://board.example.com' },
  },

  // ---- 일반 도구: 설치 파일 ----
  {
    title: '설치 파일: 배포 파일에 .exe 와 .dmg 가 있으면 준비물 단계 (E2-3)',
    input: {
      api: fakeApi({ name: 'notes-desk' }),
      releases: ['Notes-Setup-1.2.0.exe', 'Notes-1.2.0.dmg', 'checksums.txt'],
      readme: FILLER,
    },
    want: {
      kind: 'desktop-app', level: 'prep', ruleIds: ['E2-3'], candidateReady: false, prereq: ['install-program'],
      installers: ['exe', 'dmg'], checkIds: ['executables'],
    },
  },
  {
    title: '설치 파일: 설명서 링크에 .AppImage 가 있어도 준비물 단계 (E2-3)',
    input: {
      api: fakeApi({ name: 'notes-desk' }),
      readme: `${FILLER}\n\n[Linux](https://example.com/dl/Notes-x86_64.AppImage)`,
    },
    want: { kind: 'desktop-app', level: 'prep', ruleIds: ['E2-3'], installers: ['appimage'] },
  },
  {
    title: '설치 파일이 있는데 사용법이 코드 예시이면 확인 중 (E5-3)',
    input: {
      api: fakeApi({ name: 'notes-desk' }),
      releases: ['notes-desk.msi'],
      readme: `${FILLER}\n${PY_IMPORT_1}${PY_IMPORT_2}`,
    },
    want: { kind: 'desktop-app', level: 'unknown', ruleIds: ['E5-3'] },
  },

  // ---- 일반 도구: 명령어 ----
  {
    title: 'MCP 서버는 검은 창 단계 (E3-3)',
    input: {
      api: fakeApi({ name: 'weather-mcp', description: 'MCP server for weather lookups' }),
      readme: `${FILLER}\n${fence('bash', 'npx weather-mcp')}${fence('json', '{ "mcpServers": { "weather": { "command": "npx", "args": ["weather-mcp"] } } }')}`,
    },
    want: { kind: 'mcp-server', level: 'paste', ruleIds: ['E3-3'], prereq: ['terminal'], commandBlocks: 1 },
  },
  {
    title: '명령으로 쓰는 도구는 검은 창 단계 (E3-4)',
    input: {
      api: fakeApi({ name: 'photoname', description: 'A command-line tool to rename photos by date' }),
      readme: `${FILLER}\n${fence('bash', 'brew install photoname\nphotoname ./pictures')}`,
    },
    want: { kind: 'cli', level: 'paste', ruleIds: ['E3-4'], prereq: ['terminal'] },
  },
  {
    title: '종류는 못 정했지만 설명서의 실행 방법이 명령이면 검은 창 단계 (E3-4)',
    input: {
      api: fakeApi({ name: 'photo-shelf', description: 'A photo shelf for families' }),
      readme: `${FILLER}\n${fence('', 'git clone https://github.com/somebody/photo-shelf\ncd photo-shelf\n./start.sh')}`,
    },
    want: { kind: 'unknown', level: 'paste', ruleIds: ['E3-4'], prereq: ['terminal'] },
  },
  {
    title: '설치 파일이 있어도 명령으로 쓰는 도구이면 검은 창 단계 (E3-4)',
    input: {
      api: fakeApi({ name: 'photoname', description: 'CLI to rename photos' }),
      releases: ['photoname_1.0_amd64.deb', 'photoname.exe'],
      readme: `${FILLER}\n${fence('bash', 'photoname ./pictures')}`,
    },
    want: { kind: 'cli', level: 'paste', ruleIds: ['E3-4'] },
  },

  // ---- 일반 도구: 개발 부품 ----
  {
    title: '부품(SDK)은 개발자용 (E4-1)',
    input: {
      api: fakeApi({ name: 'weeklynotes-py', description: 'Python SDK for the Weekly Notes service' }),
      readme: `${FILLER}\n${fence('bash', 'pip install weeklynotes')}${PY_IMPORT_1}`,
    },
    want: { kind: 'library', level: 'dev', ruleIds: ['E4-1'], prereq: ['terminal', 'coding'], needsCoding: true },
  },
  {
    title: '개발 작업용 도구(GitHub 자동화 부품)는 개발자용 (E4-1)',
    input: {
      api: fakeApi({ name: 'notes-check', description: '' }),
      tree: ['action.yml', 'src/index.ts', 'scripts/release.sh'],
      readme: `${FILLER}\n${fence('yaml', 'steps:\n  - uses: somebody/notes-check@v1')}`,
    },
    want: { kind: 'library', level: 'dev', ruleIds: ['E4-1'], prereq: ['coding'], noCheckIds: ['executables'], executableFiles: [] },
  },
  {
    title: 'SKILL.md 가 점 폴더에만 있고 설명이 SDK 이면 스킬이 아니라 부품 (E4-1)',
    input: {
      api: fakeApi({ name: 'fastpay', description: 'A fast SDK for payments' }),
      tree: ['.claude/skills/release/SKILL.md', 'src/index.ts'],
      readme: FILLER,
    },
    want: { kind: 'library', level: 'dev', ruleIds: ['E4-1'], hasSkillMd: true },
  },
  {
    title: '실제에서 본 유형: 설명에 부품이라는 말이 없는 계산 부품. 개발자용 꾸러미로 나눠 주고 직접 엮어 만들라고 안내하면 개발자용 (E4-1)',
    input: {
      api: fakeApi({ name: 'route-tools', description: 'Operations research tools', language: 'C++', topics: ['optimization'] }),
      tree: ['CMakeLists.txt', 'BUILD.bazel', 'LICENSE', 'tools/build.sh'],
      releases: ['RouteTools.1.2.0.nupkg', 'route-tools-1.2.tar.gz'],
      readme: [
        '# Route Tools',
        '',
        '[![NuGet](https://img.shields.io/nuget/v/RouteTools.svg)](https://www.nuget.org/packages/RouteTools)',
        '',
        FILLER,
        '',
        'It is written in C++ and comes with wrappers for Python, C# and Java.',
        '',
        '## Installation',
        '',
        '### Build from source using CMake',
        '',
        'Please read the CMake build instructions in the cmake folder.',
      ].join('\n'),
    },
    want: { kind: 'library', level: 'dev', ruleIds: ['E4-1'], candidateReady: false, prereq: ['coding'], noCheckIds: ['executables'] },
  },
  {
    title: 'AI 모델은 개발자용 (E4-2)',
    input: {
      api: fakeApi({ name: 'tiny-voice', description: 'Official implementation and pretrained models for TinyVoice' }),
      readme: `${FILLER}\n\nWeights: https://huggingface.co/somebody/tiny-voice`,
    },
    want: { kind: 'model', level: 'dev', ruleIds: ['E4-2'], prereq: ['coding'] },
  },
  {
    title: '명령으로 쓰는 도구라도 사용법이 코드 예시이면 개발자용 (E4-3)',
    input: {
      api: fakeApi({ name: 'notegrep', description: 'Terminal helper for notes' }),
      readme: `${FILLER}\n${PY_IMPORT_1}${PY_IMPORT_2}`,
    },
    want: { kind: 'cli', level: 'dev', ruleIds: ['E4-3'], prereq: ['coding'], needsCoding: true },
  },
  {
    title: '강의 자료라도 코드를 직접 써야 하면 개발자용 (E4-3)',
    input: {
      api: fakeApi({ name: 'python-course', description: 'A course for beginners' }),
      readme: `${FILLER}\n${PY_IMPORT_1}${PY_IMPORT_2}`,
    },
    want: { kind: 'course', level: 'dev', ruleIds: ['E4-3'] },
  },

  // ---- 확인 중 ----
  {
    title: '설명서가 없으면 확인 중 (E5-1)',
    input: { api: fakeApi({ name: 'meeting-notes-skill', topics: ['claude-skills'] }), tree: ['SKILL.md'], readme: '' },
    want: { level: 'unknown', ruleIds: ['E5-1'], candidateReady: false },
  },
  {
    title: '설명서가 제목뿐이면 확인 중 (E5-1)',
    input: { api: fakeApi({ name: 'photoname', description: 'CLI to rename photos' }), readme: '# photoname\n\nSoon.' },
    want: { level: 'unknown', ruleIds: ['E5-1'], prereq: [] },
  },
  {
    title: '목록: 읽을거리는 확인 중이고 후보로 올리지 않음 (E5-2)',
    input: {
      api: fakeApi({ name: 'awesome-office-tools', description: 'A curated list of office tools' }),
      readme: `${FILLER}\n\n- [Tool A](https://a.example.com)\n- [Tool B](https://b.example.com)`,
    },
    want: { kind: 'list', level: 'unknown', ruleIds: ['E5-2'], candidateReady: false, prereq: [] },
  },
  {
    title: '강의: 검은 창 명령이 있어도 확인 중 (E5-2)',
    input: {
      api: fakeApi({ name: 'spreadsheet-course', description: 'A course about spreadsheets' }),
      readme: `${FILLER}\n${fence('bash', 'git clone https://github.com/somebody/spreadsheet-course')}`,
    },
    want: { kind: 'course', level: 'unknown', ruleIds: ['E5-2'], candidateReady: false },
  },
  {
    title: '어떤 종류인지 알 수 없고 명령도 없으면 확인 중 (E5-3)',
    input: { api: fakeApi({ name: 'things', description: 'Some things' }), readme: FILLER },
    want: { kind: 'unknown', level: 'unknown', ruleIds: ['E5-3'], prereq: [] },
  },
  {
    title: '실제에서 본 유형: 도구가 아닌 영상 모음. 라이선스가 없고 설치 안내도 없으면 확인 중이고 번역하지 않음 (E5-3)',
    input: {
      api: fakeApi({ name: 'odd-video-museum', description: '이상한 영상을 모아 둡니다.', topics: ['collection', 'video'], license: null, language: 'JavaScript' }),
      tree: ['README.md', 'clip-one.mp4'],
      readme: KOREAN_COLLECTION_README,
    },
    want: {
      kind: 'unknown', level: 'unknown', ruleIds: ['E5-3'], candidateReady: false, prereq: [],
      translateAllowed: false, checkIds: ['no-license'], noCheckIds: ['executables'],
    },
  },
  {
    title: '글 묶음: 복사해 Claude 대화창에 붙여 넣어 쓰는 것은 무료 계정으로도 되므로 claude-account 를 붙임',
    input: {
      api: fakeApi({ name: 'meeting-prompts', description: 'Prompts for meeting notes' }),
      readme: `${FILLER}\n\nCopy a prompt from the prompts folder and paste it into Claude. A free account is enough.`,
    },
    want: { kind: 'unknown', level: 'unknown', ruleIds: ['E5-3'], candidateReady: false, prereq: ['claude-account'] },
  },
];

const results = CASES.map((c) => ({ c, r: evaluate({ ...c.input, config, now: NOW }) }));

for (const { c, r } of results) {
  test(c.title, () => {
    const w = c.want;
    if (w.kind !== undefined) assert.equal(r.signals.kind, w.kind, 'kind');
    if (w.level !== undefined) assert.equal(r.ease.level, w.level, 'level');
    if (w.ruleIds !== undefined) assert.deepEqual(r.ease.ruleIds, w.ruleIds, 'ruleIds');
    if (w.candidateReady !== undefined) assert.equal(r.ease.candidateReady, w.candidateReady, 'candidateReady');
    if (w.prereq !== undefined) assert.deepEqual(r.prerequisites, w.prereq, 'prerequisites');
    if (w.installers !== undefined) assert.deepEqual(r.signals.installers, w.installers, 'installers');
    if (w.executableFiles !== undefined) assert.deepEqual(r.signals.executableFiles, w.executableFiles, 'executableFiles');
    if (w.commandBlocks !== undefined) assert.equal(r.signals.commandBlocks, w.commandBlocks, 'commandBlocks');
    if (w.needsCoding !== undefined) assert.equal(r.signals.needsCoding, w.needsCoding, 'needsCoding');
    if (w.hasSkillMd !== undefined) assert.equal(r.signals.hasSkillMd, w.hasSkillMd, 'hasSkillMd');
    if (w.mentionsPaidPlan !== undefined) assert.equal(r.signals.mentionsPaidPlan, w.mentionsPaidPlan, 'mentionsPaidPlan');
    if (w.webDemoUrl !== undefined) assert.equal(r.signals.webDemoUrl, w.webDemoUrl, 'webDemoUrl');
    if (w.translateAllowed !== undefined) assert.equal(r.license.translateAllowed, w.translateAllowed, 'translateAllowed');
    for (const id of w.checkIds || []) assert.ok(r.checks.some((k) => k.id === id), `checks 에 ${id} 가 있어야 합니다`);
    for (const id of w.noCheckIds || []) assert.ok(!r.checks.some((k) => k.id === id), `checks 에 ${id} 가 없어야 합니다`);
  });
}

test('가짜 저장소는 20개 이상이고, 모든 규칙이 한 번 이상 쓰입니다', () => {
  assert.ok(CASES.length >= 20, `가짜 저장소 ${CASES.length}개`);
  const used = new Set(results.flatMap(({ r }) => r.ease.ruleIds));
  const unused = RULES.map((x) => x.id).filter((id) => !used.has(id));
  assert.deepEqual(unused, [], '한 번도 쓰이지 않은 규칙이 없어야 합니다');
});

test('프로그램은 level 에 ready 를 직접 넣지 않습니다', () => {
  for (const { c, r } of results) {
    assert.notEqual(r.ease.level, 'ready', c.title);
    assert.equal(typeof r.ease.candidateReady, 'boolean', c.title);
  }
});

test('후보는 웹에서 여는 일반 도구에만 켜집니다. Claude 스킬·플러그인과 읽을거리는 후보가 아닙니다', () => {
  let candidates = 0;
  for (const { c, r } of results) {
    if (!r.ease.candidateReady) continue;
    candidates += 1;
    assert.equal(r.signals.kind, 'web-app', c.title);
    assert.deepEqual(r.ease.ruleIds, ['E1-2'], c.title);
    assert.equal(r.signals.requiresApiKey, false, c.title);
    assert.equal(r.signals.mentionsPaidPlan, false, c.title);
  }
  assert.ok(candidates >= 2, '후보인 가짜 저장소가 있어야 합니다');
});

test('Claude 스킬·플러그인에는 claude-paid 가 붙고, claude-account 는 붙지 않습니다', () => {
  let seen = 0;
  for (const { c, r } of results) {
    if (r.signals.kind !== 'claude-skill' && r.signals.kind !== 'claude-plugin') continue;
    seen += 1;
    assert.ok(r.prerequisites.includes('claude-paid'), c.title);
    assert.ok(!r.prerequisites.includes('claude-account'), c.title);
    assert.equal(r.ease.candidateReady, false, c.title);
  }
  assert.ok(seen >= 10);
});

test('evaluate 가 내는 규칙 번호는 모두 RULES 에 있고, 후보일 때만 E1 규칙이 붙습니다', () => {
  const byId = new Map(RULES.map((x) => [x.id, x]));
  for (const { c, r } of results) {
    for (const id of r.ease.ruleIds) assert.ok(byId.has(id), `${c.title}: ${id}`);
    const hasReadyRule = r.ease.ruleIds.some((id) => byId.get(id).level === 'ready');
    assert.equal(hasReadyRule, r.ease.candidateReady, c.title);
    // 후보가 아닌 규칙 가운데 첫 번째의 단계가 level 과 같아야 합니다.
    const base = r.ease.ruleIds.map((id) => byId.get(id)).find((x) => x.level !== 'ready');
    if (base) assert.equal(base.level, r.ease.level, c.title);
  }
});

test('RULES: 번호가 겹치지 않고, 단계가 맞고, 설명이 한국어 합니다체입니다', () => {
  const levels = new Set(config.ease.levels.map((l) => l.id));
  const ids = RULES.map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
  const levelNumber = { ready: 1, prep: 2, paste: 3, dev: 4, unknown: 5 };
  for (const x of RULES) {
    assert.match(x.id, /^E[1-5]-\d+$/);
    assert.ok(levels.has(x.level), `${x.id} 의 단계 ${x.level}`);
    assert.equal(Number(x.id[1]), levelNumber[x.level], `${x.id} 번호 앞자리와 단계`);
    assert.ok(['claude', 'general', 'common'].includes(x.group), `${x.id} 묶음`);
    assert.match(x.text, /[가-힣]/);
    assert.match(x.text, /니다\.$/, `${x.id} 는 합니다체로 끝나야 합니다`);
    assert.doesNotMatch(x.text, /안전|검증|보증|보장|위험|악성|추천/, `${x.id} 에 평가하는 말이 없어야 합니다`);
    assert.doesNotMatch(x.text, /터미널|README|리포지토리|레포/, `${x.id} 낱말 규칙`);
    // 화면에 글자 그대로 실리므로 꼬리표 글자는 쓰지 않습니다.
    assert.doesNotMatch(x.text, /[<>&]/, `${x.id} 에 꼬리표 글자가 없어야 합니다`);
  }
  // Claude 스킬·플러그인용과 일반 도구용(웹 / 설치 파일 / 명령어 / 개발 부품)이 따로 있습니다.
  assert.ok(RULES.some((x) => x.group === 'claude'));
  for (const label of ['웹에서 바로 열림', '설치 파일', '명령어', '개발 부품']) {
    assert.ok(RULES.some((x) => x.group === 'general' && x.text.includes(label)), label);
  }
});

test("RULES: '바로 쓸 수 있어요' 후보 규칙은 웹에서 여는 일반 도구 하나뿐이고, 스킬 규칙은 유료 요금제를 말합니다", () => {
  const ready = RULES.filter((x) => x.level === 'ready');
  assert.deepEqual(ready.map((x) => x.id), ['E1-2']);
  assert.equal(ready[0].group, 'general');
  // 없앤 번호(E1-1 스킬 후보, E1-3 읽을거리 후보)를 다른 뜻으로 다시 쓰지 않습니다.
  assert.ok(!RULES.some((x) => x.id === 'E1-1' || x.id === 'E1-3'));
  const skillPrep = RULES.find((x) => x.id === 'E2-1');
  assert.match(skillPrep.text, /Claude 유료 요금제\(Pro, Max, Ultra, Team, Enterprise\)/);
  assert.match(skillPrep.text, /후보로는 올리지 않습니다/);
});

test('준비물은 config/ease.json 에 있는 id 만, 그 순서대로 나옵니다', () => {
  const order = config.ease.prerequisites.map((p) => p.id);
  assert.ok(order.includes('claude-paid'), "config/ease.json 에 'claude-paid' 가 있어야 합니다");
  for (const { c, r } of results) {
    const idx = r.prerequisites.map((id) => order.indexOf(id));
    assert.ok(idx.every((i) => i >= 0), `${c.title}: ${r.prerequisites}`);
    assert.deepEqual(idx, [...idx].sort((a, b) => a - b), c.title);
    assert.equal(new Set(r.prerequisites).size, r.prerequisites.length, c.title);
  }
});

test('claude-code: Claude Code 안에서 설치하거나 Claude Code 가 있어야 하는 도구에만 붙습니다', () => {
  const has = (input) => evaluate({ config, now: NOW, ...input }).prerequisites.includes('claude-code');
  const skill = (install) => ({ api: fakeApi({ name: 'memo-skill', topics: ['claude-skills'] }), tree: ['skills/memo/SKILL.md'], readme: `${FILLER}\n${install}` });
  for (const install of [
    fence('', '/plugin marketplace add somebody/memo-skill'),
    fence('bash', 'claude plugin install memo@memo-skill'),
    'Run `/plugin install memo@memo-skill`.',
    fence('bash', 'cp -r skills/memo ~/.claude/skills/'),
    `${fence('bash', 'npm install -g memo-cli')}\n\nRequires Claude Code 2.0 or later.`,
    `${fence('bash', 'npm install -g memo-cli')}\n\n## Prerequisites\n\n- Node.js 22\n- **Claude Code** (latest)\n`,
  ]) assert.equal(has(skill(install)), true, install);
  for (const install of [
    fence('bash', 'npx skills add somebody/memo-skill'), // 여러 AI 도구에 두루 쓰는 설치
    `${fence('bash', 'npm install -g memo-cli')}\n\nRequires Claude Code or Codex.`,
    `${fence('bash', 'npm install -g memo-cli')}\n\nClaude Code is not required.`,
    `${fence('bash', 'python3 .claude/skills/memo/run.py')}`, // 설치가 아니라 이미 있는 파일을 부르는 예시
    // claude.ai 화면만으로 되는 길이 있으면 그 길이 가장 쉬운 길입니다
    `${fence('', '/plugin marketplace add somebody/memo-skill')}\n### claude.ai\n\nOpen claude.ai, click **Customize**, open the **Plugins** tab and choose **Add marketplace**.`,
  ]) assert.equal(has(skill(install)), false, install);
  // 스킬·플러그인이 아닌 도구: 필요하다고 말할 때만 붙고, 곁들인 플러그인 명령으로는 붙지 않습니다
  const cli = (text) => ({ api: fakeApi({ name: 'usage-meter', description: 'A command-line usage meter' }), tree: [], readme: `${FILLER}\n${fence('bash', 'npx usage-meter')}\n\n${text}` });
  assert.equal(has(cli('You need Claude Code installed first.')), true);
  assert.equal(has(cli('There is also a plugin: `/plugin install usage-meter`.')), false);
  assert.equal(has(cli('Works great next to Claude Code.')), false);
});

test('claude-code: 이상한 글에서도 금방 끝납니다', () => {
  const t = Date.now();
  evaluate({ api: fakeApi({ name: 'x-skill' }), tree: ['SKILL.md'], readme: `${FILLER}\n${'requires a an the to have '.repeat(20000)}\n${'needs '.repeat(600)}claude code`, config, now: NOW });
  assert.ok(Date.now() - t < 5000);
});

test('설정에 없는 준비물 id 는 내지 않습니다', () => {
  const small = { ...config, ease: { ...config.ease, prerequisites: [{ id: 'terminal', label: '검은 창' }] } };
  const r = evaluate({
    api: fakeApi({ name: 'review-plugin' }),
    tree: ['.claude-plugin/plugin.json'],
    readme: `${FILLER}\n${fence('', '/plugin marketplace add somebody/review-plugin')}`,
    config: small,
    now: NOW,
  });
  assert.deepEqual(r.prerequisites, ['terminal']);

  const none = evaluate({
    api: fakeApi({ name: 'review-plugin' }),
    tree: ['.claude-plugin/plugin.json'],
    readme: `${FILLER}\n${fence('', '/plugin marketplace add somebody/review-plugin')}`,
    config: { ...config, ease: { ...config.ease, prerequisites: [] } },
    now: NOW,
  });
  assert.deepEqual(none.prerequisites, []);

  // 설정이 아예 없을 때는 기본 순서를 씁니다. 여기에도 claude-paid 가 들어 있습니다.
  const noConfig = evaluate({
    api: fakeApi({ name: 'review-plugin' }),
    tree: ['.claude-plugin/plugin.json'],
    readme: `${FILLER}\n${fence('', '/plugin marketplace add somebody/review-plugin')}`,
    config: null,
    now: NOW,
  });
  assert.deepEqual(noConfig.prerequisites, ['claude-paid', 'claude-code', 'terminal']);
});

test('꼭 필요함과 일부 기능용은 함께 붙지 않고, 일부 기능용은 원래 항목 바로 뒤에 있습니다', () => {
  const order = config.ease.prerequisites.map((p) => p.id);
  assert.deepEqual(order.slice(order.indexOf('api-key'), order.indexOf('api-key') + 3), ['api-key', 'ai-access', 'api-key-optional']);
  assert.equal(order.indexOf('other-account-optional'), order.indexOf('other-account') + 1);
  for (const { c, r } of results) {
    assert.ok(r.prerequisites.filter((id) => ['api-key', 'ai-access', 'api-key-optional'].includes(id)).length <= 1, c.title);
    assert.ok(!(r.prerequisites.includes('other-account') && r.prerequisites.includes('other-account-optional')), c.title);
    assert.equal(r.signals.requiresApiKey, r.prerequisites.includes('api-key'), `${c.title}: requiresApiKey 는 필수일 때만 true`);
  }
  // 설정이 없을 때 쓰는 기본 순서도 같습니다.
  const noConfig = evaluate({ api: fakeApi({ name: 'report-skill' }), tree: ['SKILL.md'], readme: `${FILLER}\n\nOptional: add an API key.`, config: null, now: NOW });
  assert.deepEqual(noConfig.prerequisites, ['claude-paid', 'api-key-optional']);
});

test('AI 서비스의 열쇠나 로그인 중 하나가 필요하면 ai-access 를 붙이고, 후보로는 올리지 않습니다', () => {
  const base = { api: fakeApi({ name: 'notes-board' }), now: NOW };
  const readme = `${FILLER}\n\n[Try it online](https://notes.example.com)\n\nSign in with ChatGPT or set \`OPENAI_API_KEY\`.`;
  const r = evaluate({ ...base, readme, config });
  assert.deepEqual(r.prerequisites, ['ai-access']);
  assert.equal(r.signals.requiresApiKey, false);
  assert.equal(r.ease.candidateReady, false);
  assert.deepEqual(evaluate({ ...base, readme, config: null }).prerequisites, ['ai-access']);
  // AI 서비스가 아닌 다른 서비스의 가입은 따로 적습니다.
  assert.deepEqual(evaluate({ ...base, readme: `${readme}\n\nSign up for DataHub first.`, config }).prerequisites, ['ai-access', 'other-account']);
});

test('다른 서비스의 유료 요금제는 도구 전체에 필요할 때만 준비물에 적습니다', () => {
  const prereq = (line, name = 'notes-board') => evaluate({ api: fakeApi({ name }), config, now: NOW, readme: `${FILLER}\n\n[Try it online](https://notes.example.com)\n\n${line}` }).prerequisites;
  for (const line of ['You need ChatGPT Plus.', 'Requires a paid plan on PixelHost.', 'This app requires a Pro subscription.', 'Notes Board needs a paid plan.', '유료 요금제가 필요합니다.']) assert.deepEqual(prereq(line), ['paid-plan'], line);
  for (const line of ['On your own server, Smart Search needs an Enterprise plan.', 'Notes work for free, and Insights AI requires a paid plan.', 'Image export is only available on the Pro plan.', 'You need a paid plan for the voice feature.', '음성 기능은 유료 요금제가 있어야 합니다.']) {
    assert.deepEqual(prereq(line), [], line);
  }
});

test('선택인 열쇠는 쉬운 정도를 더 어려운 단계로 옮기지 않습니다', () => {
  const inputs = [
    { api: fakeApi({ name: 'report-skill', topics: ['agent-skills'] }), tree: ['SKILL.md'], readme: FILLER },
    { api: fakeApi({ name: 'notes-board' }), readme: `${FILLER}\n\n[Try it online](https://notes.example.com)` },
    { api: fakeApi({ name: 'notes-cli', description: 'A command-line notes tool' }), readme: `${FILLER}\n${fence('bash', 'npx notes-cli')}` },
  ];
  for (const input of inputs) {
    const without = evaluate({ ...input, config, now: NOW });
    const withKey = evaluate({ ...input, readme: `${input.readme}\n\nOptional: add an API key for translation.`, config, now: NOW });
    assert.deepEqual(withKey.ease, without.ease);
    assert.ok(withKey.prerequisites.includes('api-key-optional'));
  }
});

test('화면에 실리는 글에서 영어 이름 뒤의 조사는 붙여 씁니다', () => {
  const texts = [...RULES.map((x) => x.text), ...CHECK_INFO.map((x) => x.text), ...results.flatMap(({ r }) => [...r.checks.map((k) => k.text), r.license.reason])];
  for (const t of texts) {
    assert.doesNotMatch(t, /[A-Za-z0-9] (?:가|이|은|는|을|를|의|에|에서|나|와|과|로|으로|도|만)(?=[\s,.]|$)/, t);
  }
});

test('다른 서비스 가입을 말하면 준비물에 other-account 가 붙고, Claude 로그인은 세지 않습니다', () => {
  const base = { api: fakeApi({ name: 'notes-board' }), config, now: NOW };
  const other = evaluate({ ...base, readme: `${FILLER}\n\n[Live demo](https://notes.example.com)\n\nSign up with your email first.` });
  assert.deepEqual(other.prerequisites, ['other-account']);
  assert.equal(other.ease.candidateReady, true, '무료 가입은 후보를 막지 않습니다');
  const claude = evaluate({ ...base, readme: `${FILLER}\n\n[Live demo](https://notes.example.com)\n\nLog in to Claude before you start.` });
  assert.deepEqual(claude.prerequisites, []);
  // 주소 안의 글자(…/sign-up)나 "sign in with;" 처럼 뒤에 서비스 이름이 없는 말은 세지 않습니다.
  const noise = evaluate({
    ...base,
    readme: `${FILLER}\n\n[Live demo](https://notes.example.com)\n\n[Sponsor](https://ads.example.com/sign-up?ref=1) helps this project. Set a password to sign in with; the default is empty.`,
  });
  assert.deepEqual(noise.prerequisites, []);
});

test('Claude Code 에 붙여 넣는 글은 무료 계정용으로 치지 않습니다(claude-account 를 붙이지 않음)', () => {
  const r = evaluate({
    api: fakeApi({ name: 'meeting-prompts', description: 'Prompts for meeting notes' }),
    readme: `${FILLER}\n\nCopy a prompt and paste it into Claude Code.`,
    config,
    now: NOW,
  });
  assert.deepEqual(r.prerequisites, []);
});

// ---- effectiveEase ----

test('effectiveEase: 후보이고 운영자 확인이 있을 때만 ready', () => {
  const candidate = { ease: { level: 'prep', ruleIds: ['E1-2'], candidateReady: true } };
  const plain = { ease: { level: 'prep', ruleIds: ['E2-1'], candidateReady: false } };
  const confirmed = { review: { status: 'approved', easeConfirmed: true } };
  const notConfirmed = { review: { status: 'approved', easeConfirmed: false } };

  assert.equal(effectiveEase(candidate, confirmed), 'ready');
  assert.equal(effectiveEase(candidate, notConfirmed), 'prep');
  assert.equal(effectiveEase(candidate, null), 'prep');
  assert.equal(effectiveEase(candidate, undefined), 'prep');
  assert.equal(effectiveEase(candidate, {}), 'prep');
  assert.equal(effectiveEase(plain, confirmed), 'prep', '후보가 아니면 확인이 있어도 ready 가 아닙니다');
});

test('effectiveEase: 그 밖에는 저장된 단계를 그대로 돌려줍니다', () => {
  for (const level of ['prep', 'paste', 'dev', 'unknown']) {
    assert.equal(effectiveEase({ ease: { level, candidateReady: false } }, null), level);
  }
  // 예전 규칙으로 저장된 자료(확인 중 + 후보)도 그대로 읽습니다.
  const oldListCandidate = { ease: { level: 'unknown', ruleIds: ['E5-2', 'E1-3'], candidateReady: true } };
  assert.equal(effectiveEase(oldListCandidate, null), 'unknown');
  assert.equal(effectiveEase(oldListCandidate, { review: { easeConfirmed: true } }), 'ready');
});

test('effectiveEase: 참이 아닌 값이나 깨진 자료로는 ready 가 되지 않습니다', () => {
  const candidate = { ease: { level: 'prep', candidateReady: true } };
  assert.equal(effectiveEase(candidate, { review: { easeConfirmed: 'true' } }), 'prep');
  assert.equal(effectiveEase(candidate, { review: { easeConfirmed: 1 } }), 'prep');
  assert.equal(effectiveEase({ ease: { level: 'prep', candidateReady: 'yes' } }, { review: { easeConfirmed: true } }), 'prep');
  assert.equal(effectiveEase({ ease: { level: 'ready', candidateReady: false } }, null), 'prep', '저장된 ready 는 확인 없이는 prep 으로 내립니다');
  assert.equal(effectiveEase({ ease: { level: 'super-easy' } }, null), 'unknown');
  assert.equal(effectiveEase({}, null), 'unknown');
  assert.equal(effectiveEase(null, null), 'unknown');
  assert.equal(effectiveEase(undefined, { review: { easeConfirmed: true } }), 'unknown');
});
