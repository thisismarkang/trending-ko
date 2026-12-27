// 자리표시자 시험: 가리기 → 번역 → 되돌리기 왕복, 빠짐·늘어남·바뀜 잡기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  maskMarkdown, restore, placeholderIds, splitSections, chunkSections, checkTranslatedSection,
  assembleTranslation, maskedValueCounts, compareValueCounts,
} from './placeholders.mjs';
import { visibleReadme } from './text.mjs';
import { findAddresses } from './addresses.mjs';
import { FIXTURES } from './testkit.mjs';

const README = visibleReadme(fs.readFileSync(path.join(FIXTURES, 'normal', 'readme.md'), 'utf8'));
const ko = (text) => text.replace(/[A-Za-z]{2,}/g, '한글');

test('가렸다가 그대로 되돌리면 원문과 똑같습니다', () => {
  const { masked, map } = maskMarkdown(README);
  assert.equal(restore(masked, map), README);
});

test('가린 글에는 코드·주소·그림·HTML 꼬리표가 남지 않습니다', () => {
  const { masked, map } = maskMarkdown(README);
  assert.ok(!masked.includes('```'));
  assert.ok(!masked.includes('`'));
  assert.ok(!masked.includes('http'));
  assert.ok(!/<[a-zA-Z/]/.test(masked));
  assert.ok(!masked.includes('!['));
  assert.deepEqual(findAddresses(masked), []);
  const kinds = new Set(Object.keys(map).map((k) => k[0]));
  for (const k of ['C', 'I', 'G', 'H', 'U']) assert.ok(kinds.has(k), `${k} 종류가 있어야 합니다`);
  assert.equal(map.C1, '```sh\nnpx meeting-buddy install\n```');
});

test('자리표시자는 하나씩만 쓰입니다', () => {
  const ids = placeholderIds(maskMarkdown(README).masked);
  assert.equal(new Set(ids).size, ids.length);
});

test('들여쓴 코드(네 칸)도 가립니다', () => {
  const md = 'Intro text here.\n\n    pip install foo\n    foo run\n\nAfter text.\n';
  const { masked, map } = maskMarkdown(md);
  assert.ok(!masked.includes('pip install'));
  assert.equal(map.C1, '    pip install foo\n    foo run');
  assert.equal(restore(masked, map), md);
});

test('구역을 이어 붙이면 가린 글과 같고, 번역 왕복 뒤 코드·주소가 그대로입니다', () => {
  const { masked, map } = maskMarkdown(README);
  const sections = splitSections(masked);
  assert.equal(sections.map((s) => s.text).join(''), masked);
  assert.ok(sections.length >= 5);
  const answers = new Map(sections.map((s) => [s.id, { id: s.id, ko: ko(s.text), state: 'translated' }]));
  const out = assembleTranslation({ sections, answers, map });
  assert.deepEqual(out.failed, []);
  assert.ok(out.markdown.includes('```sh\nnpx meeting-buddy install\n```'));
  assert.ok(out.markdown.includes('](https://github.com/acme/meeting-buddy/releases)'));
  assert.ok(out.markdown.includes('`meeting-buddy.zip`'));
  assert.ok(out.markdown.includes('한글'));
  assert.ok(!out.markdown.includes('⟦'));
  assert.deepEqual(compareValueCounts(maskedValueCounts(README), maskedValueCounts(out.markdown)), { same: true });
});

test('자리표시자가 빠지면 그 구역 번역을 버립니다', () => {
  const src = '## Install\n\nRun ⟦I1⟧ then:\n\n⟦C1⟧\n';
  assert.equal(checkTranslatedSection(src, '## 설치\n\n⟦I1⟧ 을 실행한 뒤:\n\n⟦C1⟧\n').ok, true);
  assert.equal(checkTranslatedSection(src, '## 설치\n\n실행한 뒤:\n\n⟦C1⟧\n').ok, false);
});

test('자리표시자가 늘거나(같은 것을 두 번), 없는 번호가 생기면 버립니다', () => {
  const src = 'See ⟦U1⟧ for details about this tool.';
  assert.equal(checkTranslatedSection(src, '자세한 내용은 ⟦U1⟧ 와 ⟦U1⟧ 를 보세요.').ok, false);
  assert.equal(checkTranslatedSection(src, '자세한 내용은 ⟦U1⟧ 와 ⟦U99⟧ 를 보세요.').ok, false);
});

test('자리표시자가 다른 것으로 바뀌면 버립니다', () => {
  const src = 'Run ⟦C1⟧ and open ⟦U2⟧.';
  assert.equal(checkTranslatedSection(src, '⟦C2⟧ 를 실행하고 ⟦U2⟧ 를 엽니다.').ok, false);
  assert.equal(checkTranslatedSection(src, '⟦U1⟧ 를 실행하고 ⟦U2⟧ 를 엽니다.').ok, false);
});

test('번역문에 새 주소·새 코드·새 HTML·새 링크가 생기면 버립니다', () => {
  const src = 'Download the tool and open it on your computer today.';
  const base = '도구를 내려받아 컴퓨터에서 엽니다.';
  assert.equal(checkTranslatedSection(src, base).ok, true);
  for (const bad of [
    `${base} https://evil.example/x`,
    `${base} evil.example.com`,
    `${base} \`run-this\``,
    `${base}\n\n~~~\nrun-this\n~~~`,
    `${base} <a href="x">여기</a>`,
    `${base} [여기](docs/x.md)`,
    `${base} ![그림](x.png)`,
    `${base}\n\n    run-this --now`,
    `${base} ⟦X1⟧`,
  ]) {
    assert.equal(checkTranslatedSection(src, bad).ok, false, bad);
  }
});

test('코드 구역 자리표시자를 문장 안에 넣으면 버립니다', () => {
  const src = 'Run this:\n\n⟦C1⟧\n';
  assert.equal(checkTranslatedSection(src, '다음을 실행합니다: ⟦C1⟧\n').ok, false);
});

test('번역 길이가 터무니없으면 버립니다', () => {
  const src = 'This is a fairly long English paragraph that explains what the tool does and how a person would use it day to day.';
  assert.equal(checkTranslatedSection(src, '짧음').ok, false);
  assert.equal(checkTranslatedSection(src, '가'.repeat(800)).ok, false);
});

test('버린 구역은 원문 그대로 두고, 나머지는 번역합니다', () => {
  const md = '# Title one\n\nFirst paragraph with enough words to translate properly here.\n\n## Second\n\nSecond paragraph, see https://a.example/x for more words and details.\n\n## Third\n\nThird paragraph with several more words to translate as well, long enough to keep the ratio low.\n\n## Fourth\n\nFourth paragraph with even more words so that one failed section stays under the limit.\n';
  const { masked, map } = maskMarkdown(md);
  const sections = splitSections(masked);
  const answers = new Map(sections.map((s) => [s.id, { id: s.id, ko: ko(s.text), state: 'translated' }]));
  const second = sections.find((s) => s.text.includes('Second'));
  answers.set(second.id, { id: second.id, ko: ko(second.text).replace(/⟦U\d+⟧/, 'https://evil.example/y'), state: 'translated' });
  const out = assembleTranslation({ sections, answers, map });
  assert.equal(out.failed.length, 1);
  assert.ok(out.markdown.includes('Second paragraph, see https://a.example/x'), '버린 구역은 원문 그대로');
  assert.ok(!out.markdown.includes('evil.example'));
  assert.ok(out.markdown.includes('# 한글 한글'));
});

test('번역할 글의 30%를 넘게 버리면 번역 전체를 버립니다', () => {
  const md = '# A\n\nShort intro words.\n\n## B\n\nA much longer section with a link https://a.example/x and many many words to make it dominate the document length overall.\n';
  const { masked, map } = maskMarkdown(md);
  const sections = splitSections(masked);
  const answers = new Map(sections.map((s) => [s.id, { id: s.id, ko: ko(s.text) + ' ⟦U99⟧', state: 'translated' }]));
  const out = assembleTranslation({ sections, answers, map });
  assert.equal(out.markdown, null);
});

test('답이 없는 구역은 실패로 치고, unchanged 는 원문 그대로 둡니다', () => {
  const md = '# One\n\nAlpha beta gamma delta words.\n\n## Two\n\n이미 한국어인 구역입니다. 그대로 둡니다.\n';
  const { masked, map } = maskMarkdown(md);
  const sections = splitSections(masked);
  const answers = new Map([[sections[1].id, { id: sections[1].id, ko: '', state: 'unchanged' }]]);
  const out = assembleTranslation({ sections, answers, map, maxFailRatio: 1 });
  assert.equal(out.failed.length, 1);
  assert.ok(out.markdown.includes('이미 한국어인 구역입니다.'));
});

test('긴 글은 요청 묶음으로 나뉩니다', () => {
  const md = Array.from({ length: 12 }, (_, i) => `## Section ${i}\n\n${'word '.repeat(400)}\n`).join('\n');
  const sections = splitSections(maskMarkdown(md).masked);
  const chunks = chunkSections(sections, { maxChars: 8000 });
  assert.ok(chunks.length >= 3);
  for (const c of chunks) assert.ok(c.reduce((s, x) => s + x.text.length, 0) <= 8000 || c.length === 1);
  assert.equal(chunks.flat().length, sections.filter((s) => s.translatable).length);
});

test('가린 값 세기: 코드가 바뀌거나 주소가 늘면 어긋남을 알려 줍니다', () => {
  const a = maskedValueCounts(README);
  const changed = README.replace('npx meeting-buddy install', 'npx meeting-buddy-pro install');
  assert.equal(compareValueCounts(a, maskedValueCounts(changed)).same, false);
  const added = README + '\nhttps://evil.example/new\n';
  const cmp = compareValueCounts(a, maskedValueCounts(added));
  assert.equal(cmp.same, false);
  assert.equal(cmp.kind, 'U');
});
