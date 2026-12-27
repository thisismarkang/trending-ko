// 긴 설명서에서 구역 고르기·자르기 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findHeadings, titleScore, cleanTitle, pickReadme, clipSections, OMITTED_MARK, MAX_OMITTED } from './sections.mjs';
import { splitFences } from './text.mjs';

const para = (word, n) => `${word} sentence for the reader.\n\n`.repeat(n);
const LONG = [
  '# Big Tool\n\nIntro line.\n\n',
  `## Showcase\n\n${para('Showcase', 900)}`,
  '## Installation\n\n```sh\nnpm install big-tool\n```\n\n### Windows\n\nWindows needs version 22.\n\n',
  `## Internals\n\n${para('Internals', 200)}`,
  '## Pricing\n\nThere is no spending cap.\n\n',
  '## Privacy\n\nPrompts are sent to a server.\n\n',
  `## Contributing\n\n${para('Contributing', 100)}`,
  '## License\n\nMIT\n',
].join('');

test('제목 찾기: # 제목, 밑줄 제목, HTML 제목을 찾고 코드 구역 안의 # 줄은 뺍니다', () => {
  const md = 'Title Line\n===\n\nintro\n\n## A `code` [link](https://x.example) ##\n\n```sh\n# not a heading\n```\n\n<div align="center">\n<h2 align="center">\n  Quick <b>Start</b>\n</h2>\n\nSub title\n---\n\n- item\n---\n\n<details>\n<summary>Privacy</summary>\n\ntext\n';
  assert.deepEqual(findHeadings(md).map((h) => [h.level, h.title]), [[1, 'Title Line'], [2, 'A code link'], [2, 'Quick Start'], [2, 'Sub title']]);
  assert.deepEqual(findHeadings(md, { summary: true }).at(-1).title, 'Privacy');
  for (const h of findHeadings(md)) assert.ok(h.start === 0 || md[h.start - 1] === '\n', h.title);
});

test('중요한 제목을 알아봅니다', () => {
  for (const t of ['Install', '🚀 Quick Start', 'Quickstart', 'Getting Started', 'System Requirements', 'Prerequisites', 'Pricing', 'Cost', 'Rate limits', 'Known Limitations', 'Privacy & Telemetry', '설치 방법', '安装', 'Notes and limits']) assert.equal(titleScore(t), 3, t);
  for (const t of ['Usage', 'Your data', 'Security', 'License', 'FAQ', 'Troubleshooting']) assert.equal(titleScore(t), 2, t);
  for (const t of ['Showcase', 'Contributing', 'Star History', 'Database', 'Unlimited fun', '']) assert.equal(titleScore(t), 0, t);
  assert.equal(cleanTitle('![logo](a.png) **Bold** &amp; <b>x</b> agent_json'), 'Bold & x agent_json');
});

test('상한보다 짧으면 그대로 줍니다', () => {
  assert.deepEqual(pickReadme('# T\n\nshort\n', 100), { text: '# T\n\nshort\n', truncated: false });
});

test('뒤쪽의 설치·비용·개인정보 구역이 들어가고, 자른 자리에 표시가 있으며 상한을 지킵니다', () => {
  for (const max of [3000, 12000, 24000]) {
    const p = pickReadme(LONG, max);
    assert.equal(p.truncated, true);
    assert.ok(p.text.length <= max && p.text.length > max - 400, `${max}: ${p.text.length}`);
    assert.ok(p.text.startsWith('# Big Tool\n\nIntro line.'));
    for (const s of ['npm install big-tool', 'Windows needs version 22.', 'There is no spending cap.', 'Prompts are sent to a server.', '## License\n\nMIT']) assert.ok(p.text.includes(s), `${max}: ${s}`);
    assert.ok(!p.text.includes('## Contributing'));
    const pieces = p.text.split(OMITTED_MARK);
    assert.ok(pieces.length >= 3);
    let from = 0;
    for (const x of pieces) {
      const at = LONG.indexOf(x.trim(), from);
      assert.ok(at >= from, '조각은 원문 그대로이고 원래 차례입니다');
      from = at + x.trim().length;
    }
  }
});

test('중요한 구역 하나가 아주 길어도 다른 중요한 구역을 밀어내지 않습니다', () => {
  const md = `# T\n\n${para('Intro', 400)}## Usage\n\n${para('Usage', 2000)}## Limitations\n\nEnglish only.\n\n## Requirements\n\nNode 22.\n`;
  const p = pickReadme(md, 12000);
  assert.ok(p.text.length <= 12000);
  for (const s of ['Usage sentence', 'English only.', 'Node 22.']) assert.ok(p.text.includes(s), s);
});

test('중요한 구역이 너무 많으면 덜 중요한 것부터 뺍니다', () => {
  const faq = Array.from({ length: 80 }, (_, i) => `## FAQ ${i}\n\n${para('Answer', 20)}`).join('');
  const p = pickReadme(`# T\n\n${para('Intro', 400)}${faq}## Pricing\n\nPay per use.\n`, 12000);
  assert.ok(p.text.length <= 12000);
  assert.ok(p.text.includes('Pay per use.'));
  assert.ok(p.text.includes('## FAQ 0') && !p.text.includes('## FAQ 79'));
});

test('번역 자르기: 구역 끝에 맞추고, 번역하지 않은 구역의 제목을 남깁니다', () => {
  const md = `# T\n\n${para('Intro', 20)}## A\n\n${para('Alpha', 20)}## B\n\n${para('Beta', 20)}## C\n\nGamma\n`;
  const max = md.indexOf('## B') + 200;
  const c = clipSections(md, max);
  assert.equal(c.truncated, true);
  assert.equal(c.text, md.slice(0, md.indexOf('## B')));
  assert.deepEqual(c.omittedSections, ['B', 'C']);
  assert.deepEqual(clipSections(md, md.length), { text: md, truncated: false, omittedSections: [], omittedTitles: [] });
});

test('번역 자르기: 본문 없는 마지막 제목과 줄 없는 표 머리를 남기지 않습니다', () => {
  const head = `# T\n\n${para('Intro', 30)}`;
  const a = `${head}## Usage\n\n### Step 1\n\n${para('Step', 60)}`;
  const c = clipSections(a, a.indexOf('### Step 1') + 30);
  assert.equal(c.text, head);
  assert.deepEqual(c.omittedSections, ['Usage', 'Step 1']);

  // 구역 하나가 아주 길어 문단 끝에서 자르는 경우
  const rows = '| row | value |\n'.repeat(200);
  for (const keep of ['| Name | Value |\n', '| Name | Value |\n| --- | --- |\n']) {
    const b = `${head}| Name | Value |\n| --- | --- |\n${rows}`;
    const d = clipSections(b, head.length + keep.length);
    assert.equal(d.text, head, JSON.stringify(keep));
    assert.deepEqual(d.omittedSections, ['T (뒷부분)']);
  }
  const ok = `${head}| Name | Value |\n| --- | --- |\n| a | b |\n\n## Next\n\n${para('Next', 90)}`;
  assert.ok(clipSections(ok, ok.indexOf('## Next') + 5).text.endsWith('| a | b |\n\n'), '줄이 있는 표는 그대로 둡니다');
});

test('번역 자르기: 구역 하나가 상한보다 길면 문단 끝에서 자르고 "(뒷부분)"으로 알립니다', () => {
  const md = `# T\n\nIntro.\n\n## Guide\n\n${para('Guide', 300)}## End\n\nbye\n`;
  const c = clipSections(md, 4000);
  assert.ok(c.text.length <= 4000 && c.text.length > 3800);
  assert.ok(c.text.endsWith('reader.\n\n'));
  assert.deepEqual(c.omittedSections, ['Guide (뒷부분)', 'End']);
});

test('번역하지 않은 제목은 최대 20개이고, 넘치면 큰 제목부터 고릅니다', () => {
  const tail = Array.from({ length: 12 }, (_, i) => `## Part ${i}\n\ntext\n\n### Small ${i}\n\ntext\n\n`).join('');
  const md = `# T\n\n${para('Intro', 40)}${tail}`;
  const c = clipSections(md, md.indexOf('## Part 0') + 10);
  assert.equal(c.omittedSections.length, MAX_OMITTED);
  assert.equal(c.omittedTitles.length, 24);
  for (let i = 0; i < 12; i++) assert.ok(c.omittedSections.includes(`Part ${i}`));
  assert.deepEqual(c.omittedSections.slice(0, 3), ['Part 0', 'Small 0', 'Part 1']);
});

test('아무렇게나 섞은 글에서도 상한·원문 그대로·코드 구역 닫힘을 지킵니다', () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const blocks = [
    () => `${'#'.repeat(1 + rnd(4))} ${['Install', 'Showcase', 'Limits', 'Usage', 'API', 'Privacy'][rnd(6)]}\n\n`,
    () => `${'word '.repeat(1 + rnd(200))}\n\n`,
    () => `\`\`\`sh\n${'# run it\necho hi\n'.repeat(1 + rnd(40))}\`\`\`\n\n`,
    () => `| a | b |\n|---|---|\n${'| 1 | 2 |\n'.repeat(rnd(30))}\n`,
    () => `<details>\n<summary>Cost</summary>\n\n${'x'.repeat(rnd(900))}\n\n</details>\n\n`,
    () => '이모지😀'.repeat(rnd(300)) + '\n',
  ];
  for (let round = 0; round < 150; round++) {
    const md = Array.from({ length: 5 + rnd(60) }, () => blocks[rnd(blocks.length)]()).join('');
    const max = 500 + rnd(6000);
    const p = pickReadme(md, max);
    assert.ok(p.text.length <= max);
    assert.equal(p.truncated, md.length > max);
    for (const x of p.text.split(OMITTED_MARK)) assert.ok(md.includes(x.trim()));
    const c = clipSections(md, max);
    assert.ok(c.text.length <= max && md.startsWith(c.text));
    assert.ok(splitFences(c.text).every((x) => !x.code || x.closed));
  }
});

test('줄바꿈 없는 아주 긴 글이나 닫히지 않은 꼬리표가 많아도 오래 걸리지 않습니다', () => {
  const t0 = Date.now();
  for (const md of ['x '.repeat(150000), '<h2>'.repeat(20000), '| a '.repeat(50000), '# a\n'.repeat(30000), '- '.repeat(80000) + '\n', '<b> '.repeat(40000), '_ '.repeat(80000)]) {
    assert.ok(pickReadme(md, 12000).text.length <= 12000);
    assert.ok(clipSections(md, 40000).text.length <= 40000);
  }
  assert.ok(Date.now() - t0 < 5000, `${Date.now() - t0}ms`);
});
