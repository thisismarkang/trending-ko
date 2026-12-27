// 판정 보고(report.mjs) 시험입니다. 임시 폴더에 지어낸 입력을 넣고 돌려 봅니다.
// 실제 .cache 나 data/ 는 건드리지 않고, 인터넷도 쓰지 않습니다.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { main, formatRow, evaluateRuleInputs, listRuleInputSlugs, loadRuleInput, loadRuleConfig } from './report.mjs';
import { fakeApi, fence, FILLER, NOW } from './test-helpers.mjs';

/** 임시 폴더에 입력 묶음(rule-inputs)과 설명서(readme)를 만들어 줍니다. */
function makeInputs(t, items) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-report-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'rule-inputs');
  const readmeDir = path.join(root, 'readme');
  fs.mkdirSync(dir);
  fs.mkdirSync(readmeDir);
  for (const it of items) {
    const { slug, readme, ...rest } = it;
    fs.writeFileSync(path.join(dir, `${slug}.json`), JSON.stringify({ slug, readmePath: `.cache/readme/${slug}.md`, ...rest }), 'utf8');
    if (typeof readme === 'string') fs.writeFileSync(path.join(readmeDir, `${slug}.md`), readme, 'utf8');
  }
  return { root, dir, readmeDir };
}

const SKILL_ITEM = {
  slug: 'somebody--pixel-forge',
  fullName: 'somebody/pixel-forge',
  api: fakeApi({ name: 'pixel-forge', description: 'Agent skills that turn a request into pixel art', topics: ['agent-skills'] }),
  tree: ['.claude-plugin/plugin.json', 'skills/draw/SKILL.md', 'skills/draw/scripts/render.py'],
  releases: [],
  licenseText: 'MIT License',
  readme: `${FILLER}\n${fence('bash', 'claude plugin marketplace add somebody/pixel-forge')}`,
};
const WEB_ITEM = {
  slug: 'somebody--notes-board',
  fullName: 'somebody/notes-board',
  api: fakeApi({ name: 'notes-board', license: null }),
  tree: [],
  releases: [],
  licenseText: '',
  readme: `${FILLER}\n\n[Live demo](https://notes.example.com)`,
};

test('보고: 저장소마다 한 줄씩, 종류·쉬운 정도·후보·규칙·준비물·확인할 점·번역 여부를 적습니다', async (t) => {
  const { dir, readmeDir } = makeInputs(t, [SKILL_ITEM, WEB_ITEM]);
  const rows = evaluateRuleInputs({ dir, readmeDir, config: loadRuleConfig(), now: NOW });
  assert.deepEqual(rows.map((r) => r.slug), ['somebody--notes-board', 'somebody--pixel-forge'], 'slug 순서대로');

  assert.equal(
    formatRow(rows[0]),
    'somebody--notes-board | 종류=web-app | 쉬운정도=prep | 후보=예 | 규칙=E1-2 | 준비물=- | 확인할점=no-license | 번역=불가',
  );
  assert.equal(
    formatRow(rows[1]),
    'somebody--pixel-forge | 종류=claude-skill | 쉬운정도=paste | 후보=아니오 | 규칙=E3-2 | 준비물=claude-paid,claude-code,terminal | 확인할점=executables | 번역=가능',
  );

  const lines = [];
  const done = await main([], { dir, readmeDir, print: (l) => lines.push(l) });
  assert.deepEqual(done, { ok: true, summary: '2개 판정' });
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^somebody--notes-board \| /);
  assert.equal(lines[2], '모두 2개를 판정했습니다.');
});

test('보고: --slug 로 고른 것만, --json 으로는 JSON 을 냅니다', async (t) => {
  const { dir, readmeDir } = makeInputs(t, [SKILL_ITEM, WEB_ITEM]);
  const lines = [];
  await main(['--slug=somebody--pixel-forge', '--json'], { dir, readmeDir, print: (l) => lines.push(l) });
  assert.equal(lines.length, 1);
  const parsed = JSON.parse(lines[0]);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].slug, 'somebody--pixel-forge');
  assert.equal(parsed[0].kind, 'claude-skill');
  assert.deepEqual(parsed[0].checkIds, ['executables']);
  assert.ok(parsed[0].signals && parsed[0].license && Array.isArray(parsed[0].checks));
  assert.equal(parsed[0].result, undefined, '같은 내용을 두 번 싣지 않습니다');
});

test('보고: 입력 폴더가 없으면 알리고 끝냅니다', async () => {
  const missing = path.join(os.tmpdir(), `rules-report-missing-${process.pid}-${Date.now()}`);
  const lines = [];
  const done = await main([], { dir: missing, readmeDir: missing, print: (l) => lines.push(l) });
  assert.equal(done.ok, true);
  assert.equal(done.summary, '실제 입력 없음');
  assert.match(lines[0], /없어 보여 줄 것이 없습니다/);
  assert.deepEqual(listRuleInputSlugs(missing), []);
});

test('보고: 이름이 이상한 파일은 건너뛰고, 설명서가 없으면 빈 글로 판정합니다', (t) => {
  const { dir, readmeDir } = makeInputs(t, [{ ...SKILL_ITEM, readme: undefined }]);
  fs.writeFileSync(path.join(dir, 'Bad Name.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x', 'utf8');
  assert.deepEqual(listRuleInputSlugs(dir), ['somebody--pixel-forge']);

  assert.equal(loadRuleInput('../outside', { dir, readmeDir }), null, '폴더 밖을 가리키는 이름은 읽지 않습니다');
  assert.equal(loadRuleInput('somebody--missing', { dir, readmeDir }), null);

  const input = loadRuleInput('somebody--pixel-forge', { dir, readmeDir });
  assert.equal(input.readme, '');
  const [row] = evaluateRuleInputs({ dir, readmeDir, config: loadRuleConfig(), now: NOW });
  assert.equal(row.level, 'unknown');
  assert.deepEqual(row.ruleIds, ['E5-1']);
});
