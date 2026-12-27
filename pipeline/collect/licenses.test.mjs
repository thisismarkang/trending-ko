// 이용 조건 원문(data/licenses) 만들기 시험. 인터넷에 나가지 않습니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyrightLines, fetchLicenseExtras, planLicenseFile, NOTICE_FILES } from './licenses.mjs';
import { OfflineError, GithubHttpError } from '../lib/github.mjs';

const MIT = `MIT License

Copyright (c) 2026 Kim Example

Permission is hereby granted, free of charge, to any person obtaining a copy

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
`;
const APACHE = `                                 Apache License
                           Version 2.0, January 2004

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.
   2. Grant of Copyright License. Subject to the terms and conditions of
      copyright license to reproduce, prepare Derivative Works of,
   APPENDIX: How to apply the Apache License to your work.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
`;

test('저작권 줄: LICENSE 에서 만든 사람의 줄만 뽑습니다', () => {
  assert.deepEqual(copyrightLines(MIT), ['Copyright (c) 2026 Kim Example']);
  const cases = [
    ['Copyright 2010-2026 Example LLC', 'Copyright 2010-2026 Example LLC'],
    ['© 2026 [Example Team]', '© 2026 [Example Team]'],
    ['(c) 2024 Someone', '(c) 2024 Someone'],
    ['   # Copyright (c) 2024, Lee <author@example.com>. All rights reserved.', 'Copyright (c) 2024, Lee <author@example.com>. All rights reserved.'],
    ['Copyright The Example Authors', 'Copyright The Example Authors'],
    ['Copyright Contributors to the Example project', 'Copyright Contributors to the Example project'],
    ['Portions Copyright (c) 2019 Other Corp', 'Portions Copyright (c) 2019 Other Corp'],
    ['Copyright (c) 2026 홍길동', 'Copyright (c) 2026 홍길동'],
  ];
  for (const [line, want] of cases) assert.deepEqual(copyrightLines(`머리말\n${line}\r\n끝`), [want], line);
  assert.deepEqual(copyrightLines('Copyright (c) 2020 A\nCopyright (c) 2021 B\nCopyright (c) 2020 A'), ['Copyright (c) 2020 A', 'Copyright (c) 2021 B']);
});

test('저작권 줄: 서식의 예시 줄, 이용 조건 글 자체의 줄, 보통 문장은 치지 않습니다', () => {
  assert.deepEqual(copyrightLines(APACHE), []);
  for (const line of [
    'Copyright (c) [year] [fullname]',
    'Copyright (C) <year>  <name of author>',
    'Copyright {yyyy} {name of copyright owner}',
    'Copyright (c) <YEAR> <COPYRIGHT HOLDER>',
    ' Copyright (C) 2007 Free Software Foundation, Inc. <https://fsf.org/>',
    'copyright owner or entity authorized by the owner in 2024',
    'COPYRIGHT HOLDERS BE LIABLE',
    'COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE',
    'Copyright and Similar Rights means copyright and/or similar rights',
    'copyright notice that is included in or attached to the work',
    'copyrighted material',
    '(c) You must retain, in the Source form',
    '',
  ]) {
    assert.deepEqual(copyrightLines(line), [], line);
  }
  assert.deepEqual(copyrightLines(null), []);
});

test('저작권 줄: Apache 전문 뒤에 함께 든 부품의 이용 조건이 붙어 있으면 그 부품을 만든 사람은 치지 않습니다', () => {
  const end = '\n   END OF TERMS AND CONDITIONS\n';
  const own = `${APACHE}${end}\n   Copyright 2026 Example LLC\n`;
  assert.deepEqual(copyrightLines(own), ['Copyright 2026 Example LLC'], '부록에 적은 저작권 줄은 뽑습니다');
  const mit = '\nPermission is hereby granted, free of charge, to any person obtaining a copy\n';
  for (const tail of [
    `\n=====\nMIT License\n\nCopyright (c) 2019 Someone${mit}`,
    `\nThe following files are used under the MIT License:\n\nThe MIT License (MIT)\n\nCopyright (c) 2019 Someone${mit}`,
    `\nCopyright (c) 2019 Someone${mit}`,
    '\nCopyright (c) 2019 Someone\n\nRedistribution and use in source and binary forms\n',
  ]) {
    assert.deepEqual(copyrightLines(`${APACHE}${end}${tail}`), [], tail);
    assert.deepEqual(copyrightLines(`${own}${tail}`), ['Copyright 2026 Example LLC'], tail);
  }
  assert.deepEqual(copyrightLines(`${MIT}\nMIT License\n\nCopyright (c) 2019 Someone${mit}`), ['Copyright (c) 2026 Kim Example', 'Copyright (c) 2019 Someone'], 'Apache 가 아니면 모두 뽑습니다');
});

const API = { default_branch: 'main', license: { spdx_id: 'Apache-2.0' } };
const inputsOf = (extra = {}) => ({ fullName: 'Kim/Tool', exists: true, api: API, rawError: '', licenseText: APACHE, licensePath: 'LICENSE', ...extra });
const treeOf = (...names) => ({ paths: ['README.md', ...names, 'docs/NOTICE'], total: 9, truncated: false });
function fakeGh(files, { missing = null } = {}) {
  const asked = [];
  return {
    asked,
    async getRaw(fullName, branch, name) {
      asked.push(`${fullName}@${branch}:${name}`);
      if (Object.hasOwn(files, name)) return files[name];
      if (missing) throw missing;
      return null;
    },
  };
}

test('NOTICE: 전체 파일 목록에 있으면 그 이름만 받고, 없으면 부르지 않습니다', async () => {
  const has = inputsOf();
  const gh = fakeGh({ 'NOTICE.md': '알림 전문' });
  await fetchLicenseExtras({ inputs: has, treeResult: treeOf('NOTICE.md', 'THIRD_PARTY_NOTICES.md'), gh });
  assert.deepEqual(has.notice, { state: 'ok', text: '알림 전문' });
  assert.deepEqual(gh.asked, ['Kim/Tool@main:NOTICE.md']);

  const none = inputsOf();
  const quiet = fakeGh({});
  await fetchLicenseExtras({ inputs: none, treeResult: treeOf('LICENSE'), gh: quiet });
  assert.deepEqual(none.notice, { state: 'none', text: '' });
  assert.deepEqual(quiet.asked, []);
});

test('NOTICE: 목록이 없거나 잘렸으면 흔한 이름을 찔러 봅니다', async () => {
  for (const treeResult of [null, { ...treeOf('LICENSE'), truncated: true }]) {
    const inputs = inputsOf();
    const gh = fakeGh({ 'NOTICE.txt': 'N' });
    await fetchLicenseExtras({ inputs, treeResult, gh });
    assert.deepEqual(inputs.notice, { state: 'ok', text: 'N' });
    assert.equal(gh.asked.length, NOTICE_FILES.length);
  }
  const inputs = inputsOf();
  await fetchLicenseExtras({ inputs, treeResult: null, gh: fakeGh({}) });
  assert.equal(inputs.notice.state, 'none');
});

test('NOTICE: 있는데 못 받으면 "없음"으로 치지 않고 unknown 입니다. 수집은 멈추지 않습니다', async () => {
  for (const missing of [new OfflineError('받아 둔 것 없음'), new GithubHttpError('500', 500)]) {
    const inputs = inputsOf();
    await fetchLicenseExtras({ inputs, treeResult: treeOf('NOTICE'), gh: fakeGh({}, { missing }) });
    assert.equal(inputs.notice.state, 'unknown');
  }
  await assert.rejects(() => fetchLicenseExtras({ inputs: inputsOf(), treeResult: treeOf('NOTICE'), gh: fakeGh({}, { missing: new Error('버그') }) }), /버그/);
});

test('LICENSE: 앞에서 못 찾았으면 COPYING 같은 이름도 봅니다', async () => {
  const inputs = inputsOf({ licenseText: '', licensePath: '' });
  await fetchLicenseExtras({ inputs, treeResult: treeOf('COPYING'), gh: fakeGh({ COPYING: '전문' }) });
  assert.equal(inputs.licenseText, '전문');
  assert.equal(inputs.licensePath, 'COPYING');
});

const FACTS = { slug: 'kim--tool', fullName: 'Kim/Tool', license: { spdx: 'MIT', translateAllowed: true } };
const T1 = '2026-12-27T05:42:10+09:00';
const T2 = '2026-12-28T05:42:10+09:00';
const plan = (extra = {}) => planLicenseFile({ facts: FACTS, inputs: inputsOf({ licenseText: MIT, notice: { state: 'none', text: '' } }), fetchedAt: T1, ...extra });

test('파일 모양은 계약 2.7 그대로이고, 전문은 고치지 않습니다', () => {
  assert.deepEqual(plan(), {
    action: 'write',
    reason: 'new',
    data: { slug: 'kim--tool', spdx: 'MIT', url: 'https://github.com/Kim/Tool/blob/main/LICENSE', copyright: ['Copyright (c) 2026 Kim Example'], text: MIT, notice: '', fetchedAt: T1 },
  });
  const branch = inputsOf({ licenseText: MIT, licensePath: 'LICENSE.md', notice: { state: 'ok', text: '알림' }, api: { ...API, default_branch: 'release/1 x' } });
  const p = plan({ inputs: branch });
  assert.equal(p.data.url, 'https://github.com/Kim/Tool/blob/release/1%20x/LICENSE.md');
  assert.equal(p.data.notice, '알림');
});

test('내용이 그대로면 처음 받은 시각을 남기고, 바뀌었으면 새로 씁니다', () => {
  const prev = plan().data;
  assert.deepEqual(plan({ prev, fetchedAt: T2 }), { action: 'keep', reason: 'same' });
  const changed = plan({ prev: { ...prev, text: '옛 글' }, fetchedAt: T2 });
  assert.equal(changed.action, 'write');
  assert.equal(changed.data.fetchedAt, T2);
});

test('번역이 허락되지 않으면 만들지 않고, 있던 것은 지웁니다. 판정하지 못한 날은 건드리지 않습니다', () => {
  const facts = { ...FACTS, license: { spdx: null, translateAllowed: false } };
  const prev = plan().data;
  assert.equal(plan({ facts }).action, 'keep');
  assert.equal(plan({ facts, prev }).action, 'remove');
  for (const inputs of [null, inputsOf({ exists: false }), inputsOf({ rawError: '실패' }), { ...inputsOf(), api: null }]) assert.deepEqual(plan({ facts, prev, inputs }), { action: 'keep', reason: 'not-judged' });
});

test('번역문이 남아 있으면 번역이 허락되지 않게 되어도 지우지 않고, 저작권 줄이 사라진 글로 덮어쓰지 않습니다', () => {
  const facts = { ...FACTS, license: { spdx: null, translateAllowed: false } };
  const prev = plan().data;
  assert.deepEqual(plan({ facts, prev, translated: true }), { action: 'keep', reason: 'translated' });
  assert.deepEqual(plan({ facts, translated: true }), { action: 'keep', reason: 'not-allowed' }, '원래 없던 파일은 만들지 않습니다');
  const noLine = inputsOf({ licenseText: MIT.replace('Copyright (c) 2026 Kim Example', ''), notice: { state: 'none', text: '' } });
  assert.deepEqual(plan({ prev, inputs: noLine, translated: true }), { action: 'keep', reason: 'translated' });
  assert.equal(plan({ prev, inputs: noLine }).action, 'write', '번역문이 없으면 지금 글을 그대로 적습니다');
  // 저작권 줄이 있는 새 글이면 번역문이 있어도 새로 적습니다
  assert.equal(plan({ prev: { ...prev, text: '옛 글' }, translated: true }).action, 'write');
});

test('전문이나 NOTICE 를 못 받았으면 쓰지 않습니다(번역문이 실리지 않게)', () => {
  for (const extra of [{ licenseText: '  ' }, { notice: { state: 'unknown', text: '' } }, { notice: undefined }, { licenseText: 'x'.repeat(300001) }]) {
    assert.deepEqual(plan({ inputs: inputsOf({ licenseText: MIT, notice: { state: 'none', text: '' }, ...extra }) }), { action: 'keep', reason: 'missing' });
  }
});
