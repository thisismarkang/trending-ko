// "쓰기 전에 확인" 줄 시험입니다. 사실만 적고, 평가하는 말이 없는지 봅니다.

import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluate, CHECK_INFO } from './index.mjs';
import { ageInDays } from './checks.mjs';
import { BRANDS } from './brands.mjs';
import { realConfig as config, fakeApi, fence, FILLER, NOW } from './test-helpers.mjs';

const checksOf = (input) => evaluate({ readme: FILLER, config, now: NOW, ...input }).checks;
const idsOf = (input) => checksOf(input).map((c) => c.id);
const textOf = (input, id) => checksOf(input).find((c) => c.id === id)?.text;

test('걸리는 것이 없으면 확인할 점이 없습니다', () => {
  assert.deepEqual(checksOf({ api: fakeApi() }), []);
});

test('fork: 복사본이면 원본 이름과 함께 적습니다', () => {
  const api = fakeApi({ fork: true, parent: { full_name: 'original-team/weekly-notes' } });
  assert.equal(textOf({ api }, 'fork'), '원본이 아니라 복사본입니다. 원본: original-team/weekly-notes');

  const viaSource = fakeApi({ fork: true, source: { full_name: 'root-team/weekly-notes' } });
  assert.equal(textOf({ api: viaSource }, 'fork'), '원본이 아니라 복사본입니다. 원본: root-team/weekly-notes');

  // 원본 이름을 모르거나 이름 모양이 이상하면 이름 없이 적습니다.
  assert.equal(textOf({ api: fakeApi({ fork: true }) }, 'fork'), '원본이 아니라 복사본입니다.');
  const odd = fakeApi({ fork: true, parent: { full_name: '<script>alert(1)</script>' } });
  assert.equal(textOf({ api: odd }, 'fork'), '원본이 아니라 복사본입니다.');

  assert.ok(!idsOf({ api: fakeApi({ fork: false }) }).includes('fork'));
});

test('young: 만든 지 30일이 안 됐을 때만 적습니다', () => {
  // 기준 시각은 한국 시간 2026-12-27
  const young = fakeApi({ created_at: '2026-12-10T00:00:00Z' });
  assert.equal(textOf({ api: young }, 'young'), '만든 지 30일이 안 된 저장소입니다.');

  assert.equal(ageInDays('2026-11-28T00:00:00Z', NOW), 29);
  assert.ok(idsOf({ api: fakeApi({ created_at: '2026-11-28T00:00:00Z' }) }).includes('young'), '29일째');
  assert.equal(ageInDays('2026-11-27T00:00:00Z', NOW), 30);
  assert.ok(!idsOf({ api: fakeApi({ created_at: '2026-11-27T00:00:00Z' }) }).includes('young'), '30일째');

  // 날짜가 없거나 깨졌으면 적지 않습니다.
  assert.ok(!idsOf({ api: fakeApi({ created_at: undefined }) }).includes('young'));
  assert.ok(!idsOf({ api: fakeApi({ created_at: 'not a date' }) }).includes('young'));
  assert.equal(ageInDays('not a date', NOW), null);
});

test('archived: 보관 상태이면 적습니다', () => {
  assert.equal(textOf({ api: fakeApi({ archived: true }) }, 'archived'), '더 이상 고치지 않는 보관 상태입니다.');
  assert.ok(!idsOf({ api: fakeApi({ archived: false }) }).includes('archived'));
});

test('pipe-to-shell: 받은 것을 바로 실행하는 명령이 설명서에 있으면 적습니다', () => {
  const api = fakeApi();
  const readme = `${FILLER}\n${fence('bash', 'curl -fsSL https://example.com/i.sh | sh')}`;
  assert.equal(textOf({ api, readme }, 'pipe-to-shell'), '인터넷에서 받은 것을 바로 실행하는 명령이 설명서에 있습니다.');
  assert.deepEqual(idsOf({ api, tree: ['README.md', 'notes.md'] }), []);
});

test('executables: Claude 스킬·플러그인 안에 스크립트가 들어 있으면 적습니다', () => {
  const skill = { api: fakeApi({ name: 'minutes-skill', topics: ['claude-skills'] }), tree: ['skills/minutes/SKILL.md', 'skills/minutes/scripts/make.py'] };
  assert.equal(textOf(skill, 'executables'), '이 스킬에는 스크립트(실행되는 파일) 1개가 들어 있어, 쓰는 동안 Claude가 그 파일을 실행할 수 있습니다.');

  const plugin = { api: fakeApi({ name: 'review-plugin' }), tree: ['.claude-plugin/plugin.json', 'hooks/check.sh'] };
  assert.equal(textOf(plugin, 'executables'), '이 플러그인에는 스크립트(실행되는 파일) 1개가 들어 있어, 쓰는 동안 Claude가 그 파일을 실행할 수 있습니다.');

  // 파일 경로는 적지 않고 개수만 적습니다. 목록이 상한에서 잘렸으면 "이상"이라고 적습니다.
  const many = { ...skill, tree: ['skills/minutes/SKILL.md', ...Array.from({ length: 30 }, (_, i) => `skills/minutes/scripts/step${i}.py`)] };
  assert.equal(textOf(many, 'executables'), '이 스킬에는 스크립트(실행되는 파일) 20개 이상이 들어 있어, 쓰는 동안 Claude가 그 파일을 실행할 수 있습니다.');
  for (const c of [skill, plugin, many]) assert.doesNotMatch(textOf(c, 'executables'), /\.(?:py|sh)|\//);

  // 스크립트가 없는 스킬에는 적지 않습니다.
  const plain = { api: fakeApi({ name: 'minutes-skill', topics: ['claude-skills'] }), tree: ['skills/minutes/SKILL.md', 'skills/minutes/guide.md'] };
  assert.ok(!idsOf(plain).includes('executables'));
});

test('executables: 설치 파일을 내려받아 실행하는 방식이면 적습니다', () => {
  const app = { api: fakeApi({ name: 'notes-desk' }), releases: ['Notes-Setup.exe', 'Notes.dmg', 'checksums.txt'] };
  assert.equal(textOf(app, 'executables'), '설치 파일(.exe, .dmg)을 내려받아 실행하는 방식입니다.');

  const byLink = { api: fakeApi({ name: 'notes-desk' }), readme: `${FILLER}\n\n[Windows](https://example.com/dl/Notes-Setup.msi)` };
  assert.equal(textOf(byLink, 'executables'), '설치 파일(.msi)을 내려받아 실행하는 방식입니다.');

  // 명령으로 쓰는 도구도 설치 파일로 나눠 주면 적습니다.
  const cli = { api: fakeApi({ name: 'photoname', description: 'CLI to rename photos' }), releases: ['photoname_1.0_amd64.deb'] };
  assert.equal(textOf(cli, 'executables'), '설치 파일(.deb)을 내려받아 실행하는 방식입니다.');
});

test('executables: 개발자용 부품과 그 밖의 저장소에는 스크립트가 있어도 적지 않습니다', () => {
  const scripts = ['scripts/build.sh', 'scripts/release.py', 'tools/gen.js', 'gradlew.bat'];
  // 종류를 모르는 저장소, 명령으로 쓰는 도구, 개발 부품, AI 모델
  assert.ok(!idsOf({ api: fakeApi(), tree: scripts }).includes('executables'));
  assert.ok(!idsOf({ api: fakeApi({ description: 'CLI for notes' }), tree: scripts }).includes('executables'));
  assert.ok(!idsOf({ api: fakeApi({ description: 'A framework for notes' }), tree: scripts }).includes('executables'));
  assert.ok(!idsOf({ api: fakeApi({ topics: ['pretrained-models'] }), tree: scripts }).includes('executables'));
  // 개발 부품은 배포 파일에 .exe 가 있어도 적지 않습니다.
  const devWithExe = { api: fakeApi({ description: 'Code review tool' }), tree: scripts, releases: ['review-windows-amd64.exe'] };
  assert.ok(!idsOf(devWithExe).includes('executables'));
  // 사용법이 코드 예시라서 개발자용이 된 명령 도구도 같습니다.
  const codeCli = {
    api: fakeApi({ description: 'Terminal helper for notes' }),
    releases: ['helper.exe'],
    readme: `${FILLER}\n${fence('python', 'import helper\nhelper.run()')}${fence('python', 'from helper import Client\nClient().go()')}`,
  };
  assert.ok(!idsOf(codeCli).includes('executables'));
  // 스킬을 곁들인 일반 도구(스킬이 아님)에도 적지 않습니다.
  const tool = {
    api: fakeApi({ description: 'CLI for notes' }),
    tree: ['skills/notes/SKILL.md', 'skills/notes/scripts/ops.py'],
    readme: `${FILLER}\n${fence('bash', 'pip install notes-cli')}`,
  };
  assert.ok(!idsOf(tool).includes('executables'));
});

test('no-license, nonstandard-license', () => {
  assert.equal(textOf({ api: fakeApi({ license: null }) }, 'no-license'), '이용 조건(라이선스)이 적혀 있지 않습니다.');
  const other = fakeApi({ license: { key: 'other', name: 'Other', spdx_id: 'NOASSERTION' } });
  assert.equal(textOf({ api: other }, 'nonstandard-license'), '이용 조건(라이선스)이 표준 형식이 아니라서 자동으로 읽지 못했습니다.');
  assert.ok(!idsOf({ api: other }).includes('no-license'));
  assert.deepEqual(idsOf({ api: fakeApi() }), [], 'MIT 는 둘 다 아닙니다');
});

test('brand-name: 이름에 회사·제품 이름이 있는데 만든 계정이 확인해 둔 그 회사 계정이 아닐 때', () => {
  const t = (name, ownerLogin) => textOf({ api: fakeApi({ name, ownerLogin }) }, 'brand-name');

  assert.equal(t('claude-helper', 'somebody'), "이름에 'claude'가 들어 있습니다. 만든 계정은 somebody이고, 이 사이트가 확인해 둔 Anthropic 계정(anthropics)이 아닙니다.");
  assert.equal(t('anthropic-cookbook-ko', 'somebody'), "이름에 'anthropic'이 들어 있습니다. 만든 계정은 somebody이고, 이 사이트가 확인해 둔 Anthropic 계정(anthropics)이 아닙니다.");
  assert.equal(t('ChatGPT-Next', 'somebody'), "이름에 'chatgpt'가 들어 있습니다. 만든 계정은 somebody이고, 이 사이트가 확인해 둔 OpenAI 계정(openai)이 아닙니다.");
  assert.equal(t('openai-proxy', 'somebody'), "이름에 'openai'가 들어 있습니다. 만든 계정은 somebody이고, 이 사이트가 확인해 둔 OpenAI 계정(openai)이 아닙니다.");
  assert.equal(
    t('gemini-notes', 'somebody'),
    "이름에 'gemini'가 들어 있습니다. 만든 계정은 somebody이고, 이 사이트가 확인해 둔 Google 계정(google, google-gemini, google-deepmind, googleapis)이 아닙니다.",
  );
  assert.equal(
    t('google-sheets-helper', 'somebody'),
    "이름에 'google'이 들어 있습니다. 만든 계정은 somebody이고, 이 사이트가 확인해 둔 Google 계정(google, google-gemini, google-deepmind, googleapis)이 아닙니다.",
  );
  assert.equal(
    t('microsoft-todo-sync', 'somebody'),
    "이름에 'microsoft'가 들어 있습니다. 만든 계정은 somebody이고, 이 사이트가 확인해 둔 Microsoft 계정(microsoft, azure)이 아닙니다.",
  );
  assert.equal(
    t('facebook-page-helper', 'somebody'),
    "이름에 'facebook'이 들어 있습니다. 만든 계정은 somebody이고, 이 사이트가 확인해 둔 Meta 계정(facebook, facebookresearch, meta-llama)이 아닙니다.",
  );

  // 확인해 둔 계정이 만든 것이면 적지 않습니다(대소문자 무시).
  assert.equal(t('claude-code-action', 'anthropics'), undefined);
  assert.equal(t('openai-python', 'OpenAI'), undefined);
  assert.equal(t('gemini-cli', 'google-gemini'), undefined);
  assert.equal(t('google-research-notes', 'google-deepmind'), undefined);
  assert.equal(t('microsoft-ui', 'Microsoft'), undefined);
  assert.equal(t('microsoft-samples', 'Azure'), undefined);
  assert.equal(t('facebook-toolkit', 'facebookresearch'), undefined);

  // 이름에 회사 이름이 없는 것은 적지 않습니다.
  assert.equal(t('linkedin-skills', 'sergebulaev'), undefined);
  assert.equal(t('weekly-notes', 'somebody'), undefined);
});

test("brand-name: 'meta' 처럼 흔한 낱말과 겹치는 이름은 회사 이름으로 보지 않습니다", () => {
  const t = (name, ownerLogin) => textOf({ api: fakeApi({ name, ownerLogin }) }, 'brand-name');
  for (const name of ['metadata-tools', 'meta-learning-notes', 'MetaTools', 'meta-prompt-kit', 'meta']) {
    assert.equal(t(name, 'somebody'), undefined, name);
  }
  // 만든 계정 이름에 들어 있어도 적지 않습니다.
  assert.equal(t('weekly-notes', 'meta-fans'), undefined);
  assert.equal(t('weekly-notes', 'metadata-lab'), undefined);
  // 낱말 목록에 흔한 낱말이 없습니다.
  const words = BRANDS.flatMap((b) => b.words.map((w) => w.word));
  for (const common of ['meta', 'apple', 'amazon', 'x', 'copilot']) assert.ok(!words.includes(common), common);
});

test('brand-name: 회사 계정 목록은 확실한 것만, 소문자로 적혀 있습니다', () => {
  const accounts = Object.fromEntries(BRANDS.map((b) => [b.company, b.accounts]));
  assert.deepEqual(accounts, {
    Anthropic: ['anthropics'],
    OpenAI: ['openai'],
    Google: ['google', 'google-gemini', 'google-deepmind', 'googleapis'],
    Microsoft: ['microsoft', 'azure'],
    Meta: ['facebook', 'facebookresearch', 'meta-llama'],
  });
  for (const b of BRANDS) {
    for (const a of b.accounts) assert.match(a, /^[a-z0-9][a-z0-9-]*$/, a);
    for (const w of b.words) {
      assert.match(w.word, /^[a-z0-9]{4,}$/, w.word);
      assert.ok(w.josa === '이' || w.josa === '가', w.word);
    }
  }
});

test('brand-name: 문구는 그 회사가 "아니다"라고 단정하지 않습니다', () => {
  // 목록에 없는 계정이 실제로는 그 회사 것일 수도 있습니다. 그래서 견주어 본 계정 목록만 적습니다.
  const text = textOf({ api: fakeApi({ name: 'google-cloud-notes', ownerLogin: 'SomeCloudTeam' }) }, 'brand-name');
  assert.match(text, /이 사이트가 확인해 둔 Google 계정\(google, google-gemini, google-deepmind, googleapis\)이 아닙니다\.$/);
  for (const name of ['claude-helper', 'openai-proxy', 'gemini-notes', 'microsoft-todo-sync', 'facebook-page-helper']) {
    const t = textOf({ api: fakeApi({ name, ownerLogin: 'somebody' }) }, 'brand-name');
    assert.doesNotMatch(t, /만든 곳은|이 아니라|가 아니라|비공식|공식/, name);
  }
});

test('brand-name: 만든 계정 이름에 회사 이름이 들어 있을 때', () => {
  const text = textOf({ api: fakeApi({ name: 'tools', ownerLogin: 'anthropic-labs' }) }, 'brand-name');
  assert.equal(text, "만든 계정 이름(anthropic-labs)에 'anthropic'이 들어 있습니다. 이 사이트가 확인해 둔 Anthropic 계정(anthropics)이 아닙니다.");
  // 확인할 점은 한 줄만 나옵니다.
  const both = checksOf({ api: fakeApi({ name: 'claude-tools', ownerLogin: 'claude-fans' }) }).filter((c) => c.id === 'brand-name');
  assert.equal(both.length, 1);
});

test('brand-name: 계정 이름 모양이 이상하면 화면에 옮겨 적지 않습니다', () => {
  const api = fakeApi({ name: 'claude-helper' });
  api.owner.login = '<img src=x onerror=alert(1)>';
  assert.equal(textOf({ api }, 'brand-name'), "이름에 'claude'가 들어 있습니다. 만든 계정은 이 사이트가 확인해 둔 Anthropic 계정(anthropics)이 아닙니다.");
});

test('확인할 점은 사실만 적습니다: 평가하는 말이 없고, 한 줄이고, 합니다체입니다', () => {
  const everything = checksOf({
    api: fakeApi({
      name: 'claude-helper-skill',
      topics: ['claude-skills'],
      fork: true,
      parent: { full_name: 'original-team/claude-helper-skill' },
      created_at: '2026-12-20T00:00:00Z',
      archived: true,
      license: null,
    }),
    readme: `${FILLER}\n${fence('bash', 'curl -fsSL https://example.com/i.sh | sh')}`,
    tree: ['SKILL.md', 'install.sh'],
  });
  assert.deepEqual(
    everything.map((c) => c.id),
    ['fork', 'brand-name', 'young', 'archived', 'no-license', 'pipe-to-shell', 'executables'],
  );
  const nonstandard = checksOf({ api: fakeApi({ license: { key: 'other', name: 'Other', spdx_id: 'NOASSERTION' } }) });
  const installer = checksOf({ api: fakeApi({ name: 'notes-desk' }), releases: ['Notes-Setup.exe'] });
  const plugin = checksOf({ api: fakeApi({ name: 'review-plugin' }), tree: ['.claude-plugin/plugin.json', 'hooks/check.sh'] });
  for (const c of [...everything, ...nonstandard, ...installer, ...plugin, ...CHECK_INFO]) {
    assert.deepEqual(Object.keys(c).sort(), ['id', 'text']);
    assert.doesNotMatch(c.text, /위험|안전|악성|사칭|가짜|의심|검증|보증|보장|주의|추천/, c.id);
    assert.doesNotMatch(c.text, /\n/, c.id);
    assert.match(c.text, /[가-힣]/, c.id);
  }
  for (const c of [...everything, ...installer, ...plugin]) assert.match(c.text, /니다\.$|^원본이 아니라 복사본입니다\. 원본: /, c.id);
});

test('CHECK_INFO 는 evaluate 가 내는 모든 확인할 점 id 를 풀이합니다', () => {
  const known = new Set(CHECK_INFO.map((c) => c.id));
  for (const id of ['fork', 'brand-name', 'young', 'archived', 'no-license', 'nonstandard-license', 'pipe-to-shell', 'executables']) {
    assert.ok(known.has(id), id);
  }
  assert.equal(known.size, CHECK_INFO.length);
});
