// 조사 맞추기 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lastSound, fitParticle, fixParticles, NONE, RIEUL, BATCHIM } from './particles.mjs';
import { maskMarkdown, splitSections, assembleTranslation, maskedValueCounts, compareValueCounts } from './placeholders.mjs';

test('끝소리: 한글은 받침으로, 영어와 숫자는 흔한 읽기로 정합니다', () => {
  const cases = {
    [NONE]: ['메뉴', 'README.md', 'main.py', 'API', 'Claude Code', 'docker', 'GitHub', 'YouTube', '--help', 'scripts/', 'config.js', 'OPENAI_API_KEY', '22', 'v2', 'GPT-4', 'https://claude.ai/', '<file-size>', 'run --force'],
    [RIEUL]: ['파일', 'URL', 'npm install', 'index.html', 'config.yaml', 'module', 'OCR', '1', '8'],
    [BATCHIM]: ['설정', 'npm', 'package.json', 'git', 'pip install foo --token', 'HF_TOKEN', 'app.zip', 'plugin', 'run()', '<skill-name>', '`setup`', '3', '8080', 'https://x.com'],
  };
  for (const [sound, list] of Object.entries(cases)) for (const v of list) assert.equal(lastSound(v), sound, v);
});

test('읽는 법이 확실하지 않으면 null', () => {
  for (const v of ['', '*', '--name=', 'f(x)', 'café', 'sha256', 'v3', '--output-dir', 'apify_api_...', '100%', 'a?b=']) assert.equal(lastSound(v), null, v);
});

test('조사 고르기: ㄹ 받침 뒤에는 "로"를 쓰고, 모르면 그대로 둡니다', () => {
  assert.equal(fitParticle('으로', RIEUL), '로');
  assert.equal(fitParticle('로', BATCHIM), '으로');
  assert.equal(fitParticle('를', RIEUL), '을');
  assert.equal(fitParticle('와는', BATCHIM), '과는');
  assert.equal(fitParticle('으로부터', NONE), '로부터');
  assert.equal(fitParticle('을(를)', NONE), '를');
  assert.equal(fitParticle('(으)로', BATCHIM), '으로');
  for (const p of ['을', '를', '을(를)', '으로']) assert.equal(fitParticle(p, null), p);
});

test('자리표시자 바로 뒤의 조사만 고칩니다', () => {
  const map = { I1: '`npm`', I2: '`README.md`', I3: '`index.html`', I4: '`f(x)`', U1: 'https://x.com/a', H1: '<b>', H2: '</b>' };
  const cases = [
    ['⟦I1⟧를 켭니다', '⟦I1⟧을 켭니다'],
    ['⟦I2⟧은 글입니다', '⟦I2⟧는 글입니다'],
    ['⟦I3⟧으로 엽니다.', '⟦I3⟧로 엽니다.'],
    ['**⟦I1⟧**와 "⟦I2⟧"이', '**⟦I1⟧**과 "⟦I2⟧"가'],
    ['⟦H1⟧⟦I1⟧⟦H2⟧가 있습니다', '⟦H1⟧⟦I1⟧⟦H2⟧이 있습니다'],
    ['[⟦I1⟧](⟦U1⟧)를', '[⟦I1⟧](⟦U1⟧)을'],
    ['⟦I2⟧을(를) 엽니다', '⟦I2⟧를 엽니다'],
    // 그대로 두는 것
    ['⟦I4⟧을 부릅니다', '⟦I4⟧을 부릅니다'],
    ['⟦I4⟧을(를) 부릅니다', '⟦I4⟧을(를) 부릅니다'],
    ['[설정 안내](⟦U1⟧)를 봅니다', '[설정 안내](⟦U1⟧)를 봅니다'],
    ['설정 파일(⟦I2⟧)을 엽니다', '설정 파일(⟦I2⟧)을 엽니다'],
    ['⟦I1⟧ 이 파일', '⟦I1⟧ 이 파일'],
    ['⟦I2⟧이라는 파일, ⟦I2⟧이름', '⟦I2⟧이라는 파일, ⟦I2⟧이름'],
    ['사과은 그대로', '사과은 그대로'],
    ['⟦I9⟧를', '⟦I9⟧를'],
  ];
  for (const [before, after] of cases) assert.equal(fixParticles(before, map), after, before);
});

test('번역 조립: 조사는 맞추고, 코드·주소 안의 글은 글자 하나 바뀌지 않습니다', () => {
  const md = '# Guide\n\nRun `npm` and `echo 를` and open https://x.com now.\n\n```sh\necho "npm를 README은"\n```\n';
  const { masked, map } = maskMarkdown(md);
  const sections = splitSections(masked);
  const ko = '# 안내\n\n⟦I1⟧를 켜고 ⟦I2⟧을 켠 뒤 ⟦U1⟧를 엽니다.\n\n⟦C1⟧';
  const out = assembleTranslation({ sections, answers: new Map([['s1', { id: 's1', ko, state: 'translated' }]]), map });
  assert.deepEqual(out.failed, []);
  assert.equal(out.markdown, '# 안내\n\n`npm`을 켜고 `echo 를`을 켠 뒤 <https://x.com>을 엽니다.\n\n```sh\necho "npm를 README은"\n```\n');
  assert.equal(compareValueCounts(maskedValueCounts(md), maskedValueCounts(out.markdown)).same, true);
});
