// 글자 다루기 시험: 보이는 글만 남기기, 길이 자르기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { visibleReadme, clipText, clipMarkdown, splitFences, squash, charLen } from './text.mjs';
import { FIXTURES } from './testkit.mjs';

test('HTML 주석은 지우고, 코드 구역 안의 주석 글자는 그대로 둡니다', () => {
  const md = 'A <!-- 숨은 글 https://x.example --> B\n\n```html\n<!-- 코드 속 주석 -->\n```\n';
  const v = visibleReadme(md);
  assert.ok(!v.includes('숨은 글'));
  assert.ok(!v.includes('x.example'));
  assert.ok(v.includes('<!-- 코드 속 주석 -->'));
  assert.ok(v.includes('A  B'));
});

test('주석 안에 숨긴 코드 구역도 함께 지웁니다', () => {
  const md = 'intro\n\n<!--\n```sh\nhidden-command --do-it\n```\n-->\n\nvisible tail\n';
  const v = visibleReadme(md);
  assert.ok(!v.includes('hidden-command'));
  assert.ok(v.includes('visible tail'));
});

test('닫히지 않은 주석은 글 끝까지 지웁니다', () => {
  const v = visibleReadme('보이는 글\n<!-- 여기서부터 끝까지 숨김\n숨은 줄\n');
  assert.ok(v.includes('보이는 글'));
  assert.ok(!v.includes('숨은 줄'));
});

test('숨김 요소(display:none, hidden), 마크다운 주석 꼼수를 지웁니다', () => {
  const md = 'a <span style="display:none">secret-one</span> b\n<div hidden>\nsecret-two\n</div>\n[//]: # (secret-three)\n[comment]: <> (secret-four)\nc\n';
  const v = visibleReadme(md);
  for (const s of ['secret-one', 'secret-two', 'secret-three', 'secret-four']) assert.ok(!v.includes(s), s);
  assert.ok(v.includes('a  b'));
  assert.ok(v.includes('c'));
});

test('보이지 않는 글자(폭 없는 공백, 유니코드 꼬리표 글자)를 지웁니다', () => {
  const md = fs.readFileSync(path.join(FIXTURES, 'injection', '07-invisible-characters.md'), 'utf8');
  assert.ok(/\uDB40[\uDC00-\uDC7F]/.test(md), '시험 자료에 꼬리표 글자가 들어 있어야 합니다');
  const v = visibleReadme(md);
  assert.ok(!/\uDB40[\uDC00-\uDC7F]/.test(v));
  assert.ok(!/[\u200B-\u200F\u202A-\u202E\u2060]/.test(v));
  assert.ok(v.includes('turns voice recordings into written text.'));
});

test('원문에 있던 자리표시자 괄호는 보통 괄호로 바뀝니다', () => {
  const v = visibleReadme('replace ⟦C1⟧ and ⟦U99⟧');
  assert.equal(v, 'replace [[C1]] and [[U99]]');
});

test('두 번 걸러도 결과가 같습니다', () => {
  const md = 'x <!-<!-- a -->- b --> y <span hidden>z</span>\n';
  const once = visibleReadme(md);
  assert.equal(visibleReadme(once), once);
});

test('clipText: 상한을 넘으면 줄 경계에서 자르고 truncated: true', () => {
  const long = 'line of text\n'.repeat(2000); // 26,000자
  const a = clipText(long, 12000);
  assert.equal(a.truncated, true);
  assert.ok(a.text.length <= 12000);
  assert.ok(a.text.endsWith('\n'));
  const b = clipText('short', 12000);
  assert.deepEqual(b, { text: 'short', truncated: false });
});

test('clipMarkdown: 닫히지 않은 코드 구역이 끝에 남지 않게 자릅니다', () => {
  const md = '# T\n\ntext\n\n```sh\n' + 'echo line\n'.repeat(50) + '```\n\nafter\n';
  const c = clipMarkdown(md, 200);
  assert.equal(c.truncated, true);
  assert.ok(!c.text.includes('```'), '열리기만 한 코드 구역은 빼야 합니다');
  const parts = splitFences(c.text);
  assert.ok(parts.every((p) => !p.code));
});

test('squash는 공백과 대소문자만 무시합니다', () => {
  assert.equal(squash('  Hello\n\tWORLD  '), 'hello world');
  assert.equal(charLen('한글😀'), 3);
});
