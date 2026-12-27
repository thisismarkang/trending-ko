// 두 번 눌러 여는 파일(*.bat) 시험. 실행하지는 않고(브라우저가 열림) 글자와 구조만 봅니다.
// 2026-12-27: .bat 안에 한글이 있으면 실제 검은 창에서 다음 줄이 잘려 읽히는 것을 확인해, 영문만 두기로 했습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../lib/paths.mjs';
import { TASKS, main } from '../../tools/open.mjs';

const FILES = { '미리보기 열기.bat': 'preview', '검수실 열기.bat': 'review', '오늘 자료 받기.bat': 'collect' };

for (const [name, task] of Object.entries(FILES)) {
  test(name, () => {
    const text = fs.readFileSync(path.join(ROOT, name), 'latin1');
    assert.doesNotMatch(text, /[^\x00-\x7f]/, '영문만 있어야 합니다.');
    // GitHub 의 리눅스에서는 줄바꿈이 바뀌어 받아질 수 있어, 실제로 쓰는 Windows 에서만 봅니다.
    if (process.platform === 'win32') assert.doesNotMatch(text, /(^|[^\r])\n/, '줄바꿈은 모두 CRLF 여야 합니다.');
    const lines = text.split(/\r?\n/);
    assert.deepEqual(lines.slice(0, 2), ['@echo off', 'cd /d "%~dp0"']);
    assert.ok(lines.includes(`node tools\\open.mjs ${task}`));
    const labels = lines.filter((l) => l.startsWith(':')).map((l) => l.slice(1));
    for (const [, l] of text.matchAll(/goto (\w+)/g)) assert.ok(labels.includes(l), `없는 자리로 갑니다: ${l}`);
    for (const f of [TASKS[task].before.split(' ')[0], TASKS[task].serve].filter(Boolean)) assert.ok(fs.existsSync(path.join(ROOT, f)), f);
    assert.match(text, /^(?:if errorlevel 1 )?pause/m);
  });
}

test('여는 순서: 켜져 있으면 화면만 열고, 만들기에 실패하면 멈춘다', async () => {
  const opened = [];
  const ran = [];
  const base = { log: () => {}, open: (u) => opened.push(u), run: (a) => (ran.push(a.join(' ')), 0) };
  assert.equal(await main(['review'], { ...base, up: async () => true }), 0);
  assert.deepEqual([opened, ran], [['http://localhost:4322'], []]);
  assert.equal(await main(['preview'], { ...base, up: async () => false, run: () => 1, serve: () => assert.fail('켜면 안 됩니다') }), 1);
  let on = false;
  assert.equal(await main(['preview'], { ...base, up: async () => on, serve: async (f) => { on = true; ran.push(f); return 0; } }), 0);
  assert.deepEqual(ran, ['build/build.mjs --drafts', 'tools/preview.mjs']);
  assert.deepEqual(opened, ['http://localhost:4322', 'http://localhost:4321']);
  assert.equal(await main(['collect'], base), 0);
  assert.equal(await main(['constructor'], base), 1);
});
