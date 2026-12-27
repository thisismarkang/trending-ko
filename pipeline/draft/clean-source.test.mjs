// 후원사 구역 빼기와 링크 꼬리표 떼기 시험. 광고 글은 모두 지어낸 것입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../lib/store.mjs';
import { isSponsorTitle, sponsorRanges, removeSponsors, stripTracking, cleanLinks, hasTracking, translationSource, removeMatchingSections, removeMatchingPromos, promoPlan, suspectReferrals } from './clean-source.mjs';
import { validateTranslation } from './validate.mjs';
import { buildTranslateRequests, LIMITS } from './prompts.mjs';
import { main as cleanMain, cleanTranslation } from './clean-translation.mjs';
import { wrapBareUrls, maskMarkdown, assembleTranslation, splitSections } from './placeholders.mjs';
import { sha256 } from './text.mjs';
import { makeTmp, seedRepo, writeJson, readJson, FIXTURES } from './testkit.mjs';

test('후원사 구역의 제목을 알아봅니다', () => {
  for (const t of ['Sponsors', '💖 Our Sponsors', 'Gold Sponsors', 'Sponsorship', 'Sponsors & Backers', 'Backers', 'Supported By', 'Supported by our friends', 'Partners', 'Our Supporters', 'Donate', 'Buy me a coffee', 'Affiliate links', 'Become a sponsor', '후원', '후원사', '赞助商', '贊助', '特别赞助', '捐赠', '广告', 'スポンサー']) {
    assert.equal(isSponsorTitle(t), true, t);
  }
  for (const t of ['', 'Install', 'SponsorBlock 설정', 'Supported platforms', 'Models supported by the tool', 'Partner API', 'Contributing', 'Acknowledgements', 'Google Ads 문구 만들기', '광고 문구 만들기', 'Support', 'Community', 'x'.repeat(50) + ' sponsors and more']) {
    assert.equal(isSponsorTitle(t), false, t);
  }
});

const DOC = `# Tool

소개 글

## Install

\`\`\`bash
# Sponsors
npm install tool
\`\`\`

## Sponsors

| 로고 | 글 |
|---|---|
| A | 30% 할인 |

### Gold

더 많은 광고

## Usage

쓰는 법
`;

test('구역은 같은 크기나 더 큰 다음 제목 앞까지입니다. 코드 안의 # 줄은 제목이 아닙니다', () => {
  const r = removeSponsors(DOC);
  assert.deepEqual(r.titles, ['Sponsors']);
  assert.doesNotMatch(r.text, /할인|Gold|광고/);
  assert.match(r.text, /# Sponsors\nnpm install tool/);
  assert.match(r.text, /```\n\n## Usage\n\n쓰는 법\n$/);
  // 끝에 있는 구역, HTML 제목, 밑줄 제목
  assert.equal(removeSponsors('# A\n\n글\n\n## Backers\n\n광고').text, '# A\n\n글\n\n');
  assert.equal(removeSponsors('# A\n\n글입니다. 글입니다.\n\n<h3 align="center">Sponsors</h3>\n\n광고\n\n<h2>B</h2>\n').text, '# A\n\n글입니다. 글입니다.\n\n<h2>B</h2>\n');
  assert.equal(removeSponsors('Tool\n===\n\n글입니다. 글입니다.\n\nSponsors\n---\n\n광고\n\nUse\n---\n\n끝').text, 'Tool\n===\n\n글입니다. 글입니다.\n\nUse\n---\n\n끝');
});

test('접는 상자의 후원사 구역은 상자만 뺍니다', () => {
  const md = '# A\n\n글입니다.\n\n<details>\n<summary>Sponsors</summary>\n\n광고\n\n<details><summary>더</summary>속</details>\n\n</details>\n\n남길 글\n';
  assert.equal(removeSponsors(md).text, '# A\n\n글입니다.\n\n\n\n남길 글\n');
});

test('저장소 이름이 후원과 관련된 도구여도 글 전체를 빼지 않습니다', () => {
  assert.deepEqual(sponsorRanges('# Sponsor Manager\n\n후원사 목록을 관리합니다.\n\n## Install\n\n설치'), []);
  // 큰 제목 아래에 글 대부분이 들어 있으면 바로 다음 제목까지만 뺍니다
  const r = removeSponsors('# A\n\n글\n\n# Sponsors\n\n광고\n\n## Install\n\n아주 긴 설치 설명입니다. 아주 긴 설치 설명입니다.\n');
  assert.equal(r.text, '# A\n\n글\n\n## Install\n\n아주 긴 설치 설명입니다. 아주 긴 설치 설명입니다.\n');
});

test('꼬리표: 추적·추천인 것만 떼고 주소의 나머지는 그대로 둡니다', () => {
  for (const [from, to] of [
    ['https://a.example.com/?utm_source=github&utm_medium=readme', 'https://a.example.com/'],
    ['https://a.example.com?utm_source=x', 'https://a.example.com'],
    ['https://a.example.com/p?id=3&utm_source=x&lang=ko#top', 'https://a.example.com/p?id=3&lang=ko#top'],
    ['https://a.example.com/p?utm_source=x&amp;id=3&amp;utm_medium=y', 'https://a.example.com/p?id=3'],
    ['https://a.example.com/p?a=1&amp;utm_source=x&amp;b=2', 'https://a.example.com/p?a=1&amp;b=2'],
    ['https://a.example.com/signup?ref=tool', 'https://a.example.com/signup'],
    ['https://www.example.cn/?ytag=GPU_YY', 'https://www.example.cn/'],
    ['https://a.example.cc/ref/2135f66b60761eb2', 'https://a.example.cc'],
    ['https://a.example.com/?from=readme-en', 'https://a.example.com/'],
    ['https://a.example.com/p?id=3&source=github-readme', 'https://a.example.com/p?id=3'],
    ['(https://a.example.com/?ref=x) (https://b.example.com/?q=1)', '(https://a.example.com/) (https://b.example.com/?q=1)'],
  ]) {
    assert.equal(stripTracking(from), to, from);
  }
  for (const same of [
    'https://github.com/a/b/blob/main/x?ref=dev', 'https://api.github.com/repos/a/b/contents?ref=dev', 'https://raw.githubusercontent.com/a/b?ref=v1',
    'https://docs.example.com/ref/config', 'https://docs.example.com/ref/config-v2.html', 'https://discord.com/invite/abc123', 'https://img.example.com/x.svg?style=flat&logo=a',
    'https://a.example.com/?from=2026-01-01&to=2026-02-01', 'https://a.example.com/?source=github', 'https://a.example.com/?from=readmeter.csv', 'https://a.example.com/invite/ABC123',
    'https://mcp.example.com?actors=a/b,c/d', '문장입니다? ref=아님', '',
  ]) {
    assert.equal(stripTracking(same), same, same);
  }
});

test('뗄 수 없는 추천인 모양의 주소는 사람이 볼 것으로 알립니다', () => {
  const md = '[a](https://a.example.com/ref/horizon) [b](https://b.example.com/invite/ABC123) <a href="https://c.example.com/x/referral/kim">c</a> https://a.example.com/ref/horizon.\n\n`https://code.example.com/ref/x1`\n';
  assert.deepEqual(suspectReferrals(md).sort(), ['https://a.example.com/ref/horizon', 'https://b.example.com/invite/ABC123', 'https://c.example.com/x/referral/kim']);
  assert.equal(cleanLinks(md), md, '알리기만 하고 떼지 않습니다');
  // 대화방 초대, 가지 이름, 보통 쪽은 알리지 않습니다
  assert.deepEqual(suspectReferrals('https://discord.com/invite/abc https://github.com/a/b/ref/x https://docs.example.com/ref/config-v2.html https://a.example.com/reference/x'), []);
  // 초안 검사에서는 "확인하지 못하고 넘어감"으로 알려, 검수실과 validate-run 에 보입니다
  const readme = '# Tool\n\nHello world, [join](https://b.example.com/invite/ABC123) today.\n';
  const tr = { mode: 'full', markdown: readme.replace('Hello world', '안녕하세요'), sourceSha256: sha256(readme), truncated: false, translatedAt: '2026-12-27T07:00:00+09:00' };
  const r = validateTranslation(tr, { readme, repo: { license: { spdx: 'MIT', translateAllowed: true } }, fullName: 'a/b' });
  assert.notEqual(r.translation, null);
  assert.deepEqual(r.problems.map((p) => [p.rule, p.action]), [['referral', 'skipped']]);
  assert.match(r.problems[0].message, /b\.example\.com\/invite\/ABC123/);
});

// ───── 제목 없는 후원·홍보 문단 ─────

const PROMO = `# Tool

<p align="center">
  <a href="https://www.example.com/pkg"><img src="https://img.example.com/v.svg" alt="version"></a>
  <a href="https://paypal.me/kim"><img src="https://img.example.com/pay.svg" alt="PayPal"></a>
</p>

What it does.

<p align="center">
  <b>If you find this useful, consider supporting the project:</b><br><br>
  <a href="https://paypal.me/kim"><img src="https://img.example.com/pay2.svg" alt="Donate"></a>
</p>

<p align="center">
  <i>Other projects</i><br>
  <a href="https://one.example.com">One</a> | <a href="https://two.example.com">Two</a>
</p>

---

<p align="center">
  <span>Check Out Our New Skill:</span>
  <br/>
  <a href="https://three.example.com"><img src="https://three.example.com/a.svg" alt="Three"></a>
</p>

<p align="center"><b>Turn an idea into a scene.</b></p>

---

## Install

Do this.
`;

test('제목 없는 후원 부탁, 다른 제품 소개, 새 스킬 소개를 뺍니다. 나란한 배지는 후원 배지만 뺍니다', () => {
  const r = removeSponsors(PROMO);
  assert.equal(r.text, `# Tool

<p align="center">
  <a href="https://www.example.com/pkg"><img src="https://img.example.com/v.svg" alt="version"></a>
</p>

What it does.

---

## Install

Do this.
`);
  assert.ok(r.promos > 0);
  assert.equal(translationSource(PROMO, 40000).sponsorsRemoved, true);
  assert.equal(removeSponsors(r.text).text, r.text, '다시 해도 그대로입니다');
});

test('후원받는 곳으로 가는 링크: 문단은 통째로, 목록과 표는 그 줄만, 나란한 링크는 그 링크만 뺍니다', () => {
  const only = (md) => removeSponsors(`첫 글입니다.\n\n${md}\n\n끝 글입니다.\n`).text.replace(/^첫 글입니다\.\n\n/, '').replace(/(?:\n\n)?끝 글입니다\.\n$/, '');
  for (const host of ['paypal.me/kim', 'www.paypal.com/donate/?hosted_button_id=X', 'www.buymeacoffee.com/kim', 'ko-fi.com/kim', 'www.patreon.com/kim', 'opencollective.com/tool', 'github.com/sponsors/kim', 'liberapay.com/kim']) {
    assert.equal(only(`If you like it, [support me](https://${host}).`), '', host);
  }
  assert.equal(only('- [Docs](https://docs.example.com)\n- [Ko-fi](https://ko-fi.com/kim)\n  thanks!\n- [Chat](https://chat.example.com)'), '- [Docs](https://docs.example.com)\n- [Chat](https://chat.example.com)');
  assert.equal(only('Support us:\n- [Ko-fi](https://ko-fi.com/kim)\n- [Patreon](https://patreon.com/kim)'), '');
  assert.equal(only('| Link | Note |\n|---|---|\n| [Docs](https://docs.example.com) | a |\n| [Ko-fi](https://ko-fi.com/kim) | b |'), '| Link | Note |\n|---|---|\n| [Docs](https://docs.example.com) | a |');
  assert.equal(only('[![a](https://i.example.com/a.svg)](https://a.example.com) · [![b](https://i.example.com/b.svg)](https://ko-fi.com/kim)'), '[![a](https://i.example.com/a.svg)](https://a.example.com)');
  assert.equal(only('[![b](https://i.example.com/b.svg)](https://ko-fi.com/kim)'), '');
});

test('도구 설명과 코드는 건드리지 않습니다', () => {
  for (const md of [
    '# A\n\nDownload posts with `curl https://www.patreon.com/kim` now.\n',
    '# A\n\n```bash\nopen https://ko-fi.com/kim\n```\n',
    '# A\n\nSupports paypal.me links and the Patreon API.\n',
    '# A\n\nOther tools you need: [ffmpeg](https://ffmpeg.example.com).\n',
    '# A\n\nTry our new parser mode by setting a flag. See [docs](https://docs.example.com).\n',
    '# A\n\n[![x][kofi]][k]\n\n[k]: https://ko-fi.com/kim\n[docs]: https://docs.example.com\n',
    '# A\n\nOther projects\n\n글입니다.\n', // 링크가 없는 줄
  ]) assert.equal(removeSponsors(md).text, md, md);
  // 머리말 전체를 한 상자에 담은 경우: 소개 글은 남기고 후원 링크만 뺍니다
  const box = '<div align="center">\n<p>What it does</p>\n<p><a href="https://ko-fi.com/kim">Ko-fi</a></p>\n</div>\n\n글\n';
  assert.match(removeSponsors(box).text, /What it does/);
  assert.doesNotMatch(removeSponsors(box).text, /ko-fi/);
  // 꼬리표의 짝이 맞지 않는 문단은 통째로 빼지 않습니다
  const open = '<div align="center">\nSupport: <a href="https://ko-fi.com/kim">Ko-fi</a>\n\n글\n\n</div>\n';
  assert.match(removeSponsors(open).text, /^<div align="center">/);
});

test('이미 만든 번역: 몇 번째 문단인지로 짝을 찾아 같은 곳을 뺍니다', () => {
  const ko = PROMO.replace('What it does.', '하는 일입니다.').replace('If you find this useful, consider supporting the project:', '쓸모 있다면 후원을 고려해 주십시오:').replace('Other projects', '다른 프로젝트').replace('Check Out Our New Skill:', '새 스킬을 확인해 보십시오:').replace('Turn an idea into a scene.', '아이디어를 장면으로.').replace('## Install', '## 설치').replace('Do this.', '이렇게 합니다.');
  const r = removeMatchingPromos(PROMO, ko);
  assert.equal(r.count, promoPlan(PROMO).count);
  assert.doesNotMatch(r.text, /paypal|후원|다른 프로젝트|새 스킬|장면|three\.example/);
  assert.match(r.text, /하는 일입니다\.\n\n---\n\n## 설치\n\n이렇게 합니다\.\n$/);
  assert.equal(removeMatchingPromos(PROMO, ko.replace('하는 일입니다.\n\n', '하는 일입니다.\n')), null, '문단 수가 다르면 자동으로 빼지 않습니다');
  assert.deepEqual(removeMatchingPromos('# A\n\n글', '# 가\n\n글'), { text: '# 가\n\n글', count: 0 });
  // 다듬은 번역은 검사를 통과하고, 다듬지 않은 번역은 걸립니다
  const tr = (markdown, extra = {}) => ({ mode: 'full', markdown, sourceSha256: sha256(PROMO), truncated: false, translatedAt: '2026-12-27T07:00:00+09:00', ...extra });
  const check = (t) => validateTranslation(t, { readme: PROMO, repo: { license: { spdx: 'MIT', translateAllowed: true } }, fullName: 'a/b' });
  assert.equal(check(tr(ko)).translation, null);
  const cleaned = cleanTranslation(tr(ko), PROMO);
  assert.equal(cleaned.error, '');
  assert.ok(cleaned.promos > 0);
  assert.deepEqual([check(cleaned.translation).problems, cleaned.translation.sponsorsRemoved], [[], true]);
  assert.deepEqual(cleanTranslation(cleaned.translation, PROMO).translation, cleaned.translation, '다시 다듬어도 그대로입니다');
});

test('이상하게 긴 글에서도 후원·홍보 찾기가 금방 끝납니다', () => {
  const t = Date.now();
  removeSponsors(`# A\n\n${'<a href="x">'.repeat(4000)}\n\n${'- [a](b) · '.repeat(4000)}\n\n${'\n \n'.repeat(20000)}\n${'other '.repeat(5000)}projects`);
  assert.ok(Date.now() - t < 8000);
});

test('링크·그림·HTML·글 속 주소의 꼬리표를 떼고, 코드는 한 글자도 바꾸지 않습니다', () => {
  const t = '?utm_source=github';
  const md = [
    `[글](https://a.example.com/x${t} "제목") ![그림](https://a.example.com/i.png${t})`,
    `[![배지](https://a.example.com/b.svg)](https://a.example.com/y${t}&z=1)`,
    `<a href="https://a.example.com/z${t}&amp;w=1" target="_blank">글</a> https://a.example.com/w${t}.`,
    `\`curl https://a.example.com/c${t}\``,
    '```bash',
    `curl https://a.example.com/d${t}`,
    '```',
    `[참조]: https://a.example.com/r${t}`,
  ].join('\n');
  const out = cleanLinks(md);
  assert.equal(out, [
    '[글](https://a.example.com/x "제목") ![그림](https://a.example.com/i.png)',
    '[![배지](https://a.example.com/b.svg)](https://a.example.com/y?z=1)',
    '<a href="https://a.example.com/z?w=1" target="_blank">글</a> https://a.example.com/w.',
    `\`curl https://a.example.com/c${t}\``,
    '```bash',
    `curl https://a.example.com/d${t}`,
    '```',
    '[참조]: https://a.example.com/r',
  ].join('\n'));
  assert.equal(hasTracking(md), true);
  assert.equal(hasTracking(out), false);
  assert.equal(cleanLinks(out), out);
});

test('새 초안: 번역 요청에 후원사 구역과 꼬리표가 들어가지 않습니다', () => {
  const readme = `${DOC}\n[안내](https://a.example.com/?utm_source=github)\n`;
  const { plan, requests } = buildTranslateRequests({ fullName: 'a/b', readme });
  assert.equal(plan.sponsorsRemoved, true);
  const sent = requests.map((r) => r.user).join('\n');
  assert.doesNotMatch(sent, /할인|광고|Gold/);
  assert.match(sent, /쓰는 법/);
  assert.doesNotMatch(JSON.stringify(plan.map), /utm_/);
  assert.equal(buildTranslateRequests({ fullName: 'a/b', readme: '# A\n\nhello world' }).plan.sponsorsRemoved, false);
  // 긴 글: 뺀 구역은 "길어서 옮기지 못한 구역"에도 적지 않습니다
  const long = `# A\n\n## B\n\n${'글입니다. '.repeat(30)}\n\n## Sponsors\n\n광고\n\n## C\n\n${'글입니다. '.repeat(30)}`;
  const src = translationSource(long, 220);
  assert.equal(src.truncated, true);
  assert.ok(!src.omittedTitles.some(isSponsorTitle));
});

test('이미 만든 번역: 원문의 몇 번째 제목인지로 짝을 찾아 뺍니다', () => {
  const ko = DOC.replace('# Tool', '# 도구').replace('## Install', '## 설치').replace('## Sponsors', '## 도와주신 곳').replace('### Gold', '### 금').replace('## Usage', '## 쓰는 법');
  const r = removeMatchingSections(DOC, ko);
  assert.deepEqual(r.removed, ['도와주신 곳']);
  assert.doesNotMatch(r.text, /할인|금|광고/);
  assert.match(r.text, /## 쓰는 법\n\n쓰는 법\n$/);
  // 제목의 수나 크기가 다르면 자동으로 빼지 않습니다
  assert.equal(removeMatchingSections(DOC, ko.replace('### 금', '금')), null);
  assert.equal(removeMatchingSections(DOC, ko.replace('### 금', '## 금')), null);
  assert.deepEqual(removeMatchingSections('# A\n\n글', '# 가\n\n글'), { text: '# 가\n\n글', removed: [] });
});

test('주소 바로 뒤에 한글이 붙으면 <…> 로 감싸 링크가 깨지지 않게 합니다', () => {
  const wrap = (md) => {
    const { masked, map } = maskMarkdown(md);
    return wrapBareUrls(masked, map).replace(/⟦(\w+)⟧/g, (all, id) => map[id]);
  };
  assert.equal(wrap('https://a.example.com/signup에서 가입합니다'), '<https://a.example.com/signup>에서 가입합니다');
  for (const same of ['https://a.example.com/signup 에서', '[글](https://a.example.com/x)에서', '<https://a.example.com/x>에서', 'example.com에서', '`npm i`를']) assert.equal(wrap(same), same);
  const { masked, map } = maskMarkdown('Sign up at https://a.example.com/signup now');
  const sections = splitSections(masked);
  const t = assembleTranslation({ sections, map, answers: new Map([['s1', { ko: '⟦U1⟧에서 가입합니다', state: 'translated' }]]) });
  assert.equal(t.markdown, '<https://a.example.com/signup>에서 가입합니다');
});

test('clean-translation: 검사를 통과할 때만 쓰고, 다시 돌리면 그대로입니다', async () => {
  const tmp = makeTmp();
  try {
    const config = loadConfig();
    const base = readJson(path.join(FIXTURES, 'normal', 'answers.json'));
    const normal = fs.readFileSync(path.join(FIXTURES, 'normal', 'readme.md'), 'utf8');
    const readme = `${normal.trimEnd()}\n\n## Sponsors\n\n[Cheap](https://ads.example.com/?ref=x) 30% off\n\n## More\n\nSee https://docs.example.com/faq?utm_source=readme for more.\n`;
    seedRepo(tmp, { fullName: 'acme/meeting-buddy', readme });
    const slug = 'acme--meeting-buddy';
    const file = path.join(tmp.dirs.drafts, `${slug}.json`);
    const draft = (markdown, extra = {}) => ({
      slug, fullName: 'acme/meeting-buddy', koName: base.explain.koName, what: base.explain.what, example: { taskId: '', before: '', after: '', hurdle: '' }, tasks: [],
      overview: base.explain.overview, useCases: [], cautions: [], howto: null,
      translation: { mode: 'full', markdown, sourceSha256: sha256(readme), truncated: false, translatedAt: '2026-12-27T07:00:00+09:00', ...extra },
      operatorNote: '운영자가 쓴 말', ai: { model: 'm', generatedAt: '2026-12-27T07:00:00+09:00', provider: 'file' },
      review: { status: 'draft', approvedAt: null, checked: { what: true, who: false, caution: false }, easeConfirmed: false, copyButtonAllowed: false, videoUrl: '' },
    });
    const ko = readme.replace('## Sponsors', '## 후원').replace('30% off', '30% 할인').replace('for more.', '에서 더 봅니다.');
    writeJson(file, draft(ko));
    const run = (...argv) => cleanMain(argv, { dirs: tmp.dirs, config, log: () => {} });
    const r = await run('--all');
    assert.deepEqual([r.ok, r.changed], [true, [slug]], r.summary);
    const after = readJson(file);
    assert.equal(after.translation.sponsorsRemoved, true);
    assert.doesNotMatch(after.translation.markdown, /후원|할인|utm_|ads\.example/);
    assert.deepEqual({ ...after, translation: null }, { ...draft(''), translation: null }, '번역 칸만 바뀌어야 합니다');
    const bytes = fs.readFileSync(file, 'utf8');
    assert.deepEqual((await run('--slug=' + slug)).changed, []);
    assert.equal(fs.readFileSync(file, 'utf8'), bytes);

    // 제목이 어긋난 번역, 설명서가 바뀐 번역은 건드리지 않고 실패로 끝냅니다
    for (const bad of [draft(ko.replace('## 후원', '후원')), draft(ko, { sourceSha256: '0'.repeat(64) })]) {
      writeJson(file, bad);
      const no = await run('--all');
      assert.deepEqual([no.ok, no.failed], [false, [slug]]);
      assert.deepEqual(readJson(file), bad);
    }
    for (const argv of [[], ['--all', '--slug=a--b'], ['--what'], ['--slug=none--here']]) assert.equal((await run(...argv)).ok, false, argv.join(' '));
  } finally {
    tmp.cleanup();
  }
});

test('cleanTranslation: 이미 다듬은 번역은 그대로 돌려줍니다', () => {
  const tr = { mode: 'full', markdown: '# 가\n\n글\n', sourceSha256: sha256('# A\n\n글\n\n## Sponsors\n\n광고\n'), truncated: false, translatedAt: 'x', sponsorsRemoved: true };
  assert.deepEqual(cleanTranslation(tr, '# A\n\n글\n\n## Sponsors\n\n광고\n'), { translation: tr, removed: [], promos: 0, error: '' });
  assert.ok(LIMITS.translateChars > 1000);
});
