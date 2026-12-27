// evaluate 전체 시험입니다. 실제 본보기(저장된 GitHub 응답)와 계약의 모양, 순수 함수인지를 봅니다.
// 인터넷은 쓰지 않습니다. 설명서 원문은 저장된 것이 없어서, 설명서 글은 시험용으로 지어낸 것입니다.

import test from 'node:test';
import assert from 'node:assert/strict';

import * as rules from './index.mjs';
import { evaluate, RULES, effectiveEase } from './index.mjs';
import { realConfig as config, fixtureApi, fakeApi, fence, deepFreeze, FILLER, NOW } from './test-helpers.mjs';

// 실제 본보기 저장소(sergebulaev/linkedin-skills)에 맞춰 지어낸 설명서와 파일 목록
const LINKEDIN_README = [
  '# LinkedIn Skills',
  '',
  'Twelve skills for Claude Code and Codex. They help you write posts and comments that sound like a person,',
  'look at how your feed is doing, and keep a steady publishing rhythm. Each skill is a folder with a SKILL.md file.',
  '',
  '## Install',
  '',
  '### Claude Code',
  fence('', '/plugin marketplace add sergebulaev/linkedin-skills\n/plugin install linkedin-skills'),
  '### Manual',
  fence('bash', 'git clone https://github.com/sergebulaev/linkedin-skills ~/.claude/skills/linkedin-skills'),
  '### claude.ai',
  '',
  'Zip one skill folder and upload it in Settings > Capabilities > Skills.',
  '',
  'No API key required.',
].join('\n');
const LINKEDIN_TREE = [
  'README.md',
  'LICENSE',
  '.claude-plugin/marketplace.json',
  'skills/linkedin-post/SKILL.md',
  'skills/linkedin-comment/SKILL.md',
  'skills/linkedin-post/scripts/score.py',
];

test('실제 본보기(linkedin-skills): 스킬로 보고 준비물 단계로 판정합니다. Claude 유료 요금제가 필요하므로 후보는 아닙니다', () => {
  const api = fixtureApi();
  const r = evaluate({ api, readme: LINKEDIN_README, tree: LINKEDIN_TREE, releases: [], config, now: NOW });

  assert.deepEqual(r.signals, {
    kind: 'claude-skill',
    hasSkillMd: true,
    hasPluginManifest: true,
    webDemoUrl: '',
    installers: [],
    executableFiles: ['skills/linkedin-post/scripts/score.py'],
    commandBlocks: 2,
    pipeToShell: false,
    requiresApiKey: false,
    mentionsPaidPlan: false,
    needsCoding: false,
  });
  assert.deepEqual(r.ease, { level: 'prep', ruleIds: ['E2-1'], candidateReady: false });
  assert.deepEqual(r.prerequisites, ['claude-paid']);
  assert.deepEqual(r.checks, [
    { id: 'executables', text: '이 스킬에는 스크립트(실행되는 파일) 1개가 들어 있어, 쓰는 동안 Claude가 그 파일을 실행할 수 있습니다.' },
  ]);
  assert.deepEqual(r.license, {
    spdx: 'MIT',
    name: 'MIT License',
    translateAllowed: true,
    reason: '',
    plain: config.licenses.plain.MIT,
  });

  // 화면에 붙는 단계: 후보가 아니므로 운영자 확인이 있어도 ready 가 되지 않습니다.
  assert.equal(effectiveEase(r, null), 'prep');
  assert.equal(effectiveEase(r, { review: { status: 'approved', easeConfirmed: false } }), 'prep');
  assert.equal(effectiveEase(r, { review: { status: 'approved', easeConfirmed: true } }), 'prep');
});

test('실제 본보기: 설명서도 파일 목록도 못 받았으면 확인 중이고, 라이선스 사실은 그대로 나옵니다', () => {
  const r = evaluate({ api: fixtureApi(), config, now: NOW });
  assert.equal(r.signals.kind, 'claude-skill', '주제어(claude-skills, agent-skills, skill-md)로 종류는 압니다');
  assert.equal(r.signals.hasSkillMd, false);
  assert.deepEqual(r.ease, { level: 'unknown', ruleIds: ['E5-1'], candidateReady: false });
  assert.deepEqual(r.prerequisites, ['claude-paid']);
  assert.deepEqual(r.checks, []);
  assert.equal(r.license.spdx, 'MIT');
  assert.equal(r.license.translateAllowed, true);
});

// 파일 목록을 다 받지 못한 경우(맨 위의 정해진 파일만 확인된 경우)입니다. 스킬이 하위 폴더에 있으면 SKILL.md 는 목록에 없습니다.
const ROOT_ONLY_TREE = ['.claude-plugin/marketplace.json', 'LICENSE'];

test('실제 본보기: SKILL.md 를 확인하지 못해도 설명서가 claude.ai 에 올리는 방법을 안내하면 준비물 단계입니다', () => {
  const r = evaluate({ api: fixtureApi(), readme: LINKEDIN_README, tree: ROOT_ONLY_TREE, config, now: NOW });
  assert.equal(r.signals.kind, 'claude-skill');
  assert.equal(r.signals.hasSkillMd, false, '확인하지 못한 파일을 있다고 적지 않습니다');
  assert.deepEqual(r.ease, { level: 'prep', ruleIds: ['E2-1'], candidateReady: false });
  assert.deepEqual(r.prerequisites, ['claude-paid']);
});

test('실제 본보기: 올리는 방법 안내가 없고 설치가 명령뿐이면 더 어려운 쪽(검은 창)으로 적습니다', () => {
  const noUploadGuide = LINKEDIN_README.split('### claude.ai')[0];
  // SKILL.md 를 확인하지 못했을 때도, 확인했을 때도 같습니다.
  for (const tree of [ROOT_ONLY_TREE, LINKEDIN_TREE]) {
    const r = evaluate({ api: fixtureApi(), readme: noUploadGuide, tree, config, now: NOW });
    assert.equal(r.signals.kind, 'claude-skill');
    assert.deepEqual(r.ease, { level: 'paste', ruleIds: ['E3-2'], candidateReady: false });
    assert.deepEqual(r.prerequisites, ['claude-paid', 'claude-code', 'terminal']);
  }
});

test('돌려주는 값의 모양은 계약 4절과 같습니다', () => {
  const r = evaluate({ api: fakeApi(), readme: FILLER, config, now: NOW });
  assert.deepEqual(Object.keys(r).sort(), ['checks', 'ease', 'license', 'prerequisites', 'signals']);
  assert.deepEqual(Object.keys(r.ease).sort(), ['candidateReady', 'level', 'ruleIds']);
  assert.ok(Array.isArray(r.prerequisites));
  assert.ok(Array.isArray(r.checks));
  // JSON 으로 그대로 저장할 수 있어야 합니다.
  assert.deepEqual(JSON.parse(JSON.stringify(r)), r);
});

test('내보내는 이름: evaluate, RULES, effectiveEase', () => {
  assert.equal(typeof rules.evaluate, 'function');
  assert.equal(typeof rules.effectiveEase, 'function');
  assert.ok(Array.isArray(rules.RULES) && rules.RULES.length > 0);
  for (const x of RULES) {
    assert.equal(typeof x.id, 'string');
    assert.equal(typeof x.level, 'string');
    assert.equal(typeof x.text, 'string');
  }
});

test('evaluate 는 받은 자료를 고치지 않고, 같은 입력에 같은 결과를 냅니다', () => {
  const input = deepFreeze({
    api: fixtureApi(),
    readme: LINKEDIN_README,
    licenseText: 'MIT License\n\nCopyright (c) 2026',
    tree: [...LINKEDIN_TREE],
    releases: ['notes.exe'],
    config: structuredClone(config),
    now: NOW,
  });
  const first = evaluate(input);
  const second = evaluate(input);
  assert.deepEqual(first, second);
  // 결과를 고쳐도 다음 결과에 영향이 없어야 합니다.
  first.signals.installers.push('zzz');
  first.checks.push({ id: 'x', text: 'x' });
  assert.deepEqual(evaluate(input), second);
});

test('evaluate 는 파일과 인터넷을 쓰지 않습니다(규칙 코드에 그런 부품이 없습니다)', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const name of ['index.mjs', 'readme.mjs', 'signals.mjs', 'needs.mjs', 'ease.mjs', 'checks.mjs', 'license.mjs', 'brands.mjs']) {
    const src = fs.readFileSync(path.join(here, name), 'utf8');
    assert.doesNotMatch(src, /node:fs|node:http|node:https|node:net|node:child_process|\bfetch\s*\(|process\.env|store\.mjs|io\.mjs/, name);
  }
});

test('자료가 비었거나 모양이 이상해도 멈추지 않고 조심스러운 쪽으로 판정합니다', () => {
  const inputs = [
    undefined,
    {},
    { api: null, config },
    { api: {}, readme: null, licenseText: null, tree: null, releases: null, config },
    { api: { name: 42, topics: 'claude-skills', owner: 'x', license: 'MIT', fork: 'yes' }, readme: 123, tree: [null, 5, {}], releases: [null], config },
    { api: fakeApi(), readme: FILLER, tree: 'SKILL.md', config: null },
  ];
  for (const input of inputs) {
    const r = evaluate(input);
    assert.notEqual(r.ease.level, 'ready');
    assert.equal(r.ease.candidateReady, false);
    assert.equal(r.license.translateAllowed, false);
    assert.ok(RULES.some((x) => x.id === r.ease.ruleIds[0]));
  }
});

test('now 를 넣지 않으면 지금 시각으로 계산합니다', () => {
  const fresh = fakeApi({ created_at: new Date(Date.now() - 3 * 86400000).toISOString() });
  const r = evaluate({ api: fresh, readme: FILLER, config });
  assert.ok(r.checks.some((c) => c.id === 'young'));
  const old = evaluate({ api: fakeApi({ created_at: '2020-01-01T00:00:00Z' }), readme: FILLER, config });
  assert.ok(!old.checks.some((c) => c.id === 'young'));
});
