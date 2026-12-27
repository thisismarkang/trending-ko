// 라이선스 관문 시험입니다. 전문 번역을 허용하는 경계를 봅니다.

import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluate } from './index.mjs';
import { realConfig as config, fakeApi, FILLER, NOW } from './test-helpers.mjs';

const lic = (spdx_id, name = spdx_id) => ({ key: String(spdx_id).toLowerCase(), name, spdx_id });
const licenseOf = (input) => evaluate({ readme: FILLER, config, now: NOW, ...input }).license;

test('license 의 칸 이름은 계약 2.2절과 같습니다', () => {
  const l = licenseOf({ api: fakeApi() });
  assert.deepEqual(Object.keys(l).sort(), ['name', 'plain', 'reason', 'spdx', 'translateAllowed']);
});

test('허용 목록에 글자 그대로 있는 값만 번역을 허용합니다', () => {
  for (const spdx of config.licenses.translateAllowed) {
    const l = licenseOf({ api: fakeApi({ license: lic(spdx) }) });
    assert.equal(l.spdx, spdx);
    assert.equal(l.translateAllowed, true, spdx);
    assert.equal(l.reason, '', spdx);
    assert.equal(l.plain, config.licenses.plain[spdx], spdx);
  }
  const mit = licenseOf({ api: fakeApi() });
  assert.equal(mit.name, 'MIT License');
});

test('대소문자가 다른 값은 허용하지 않습니다', () => {
  for (const spdx of ['mit', 'Mit', 'apache-2.0', 'APACHE-2.0', 'gpl-3.0', 'MIT ', ' MIT']) {
    const l = licenseOf({ api: fakeApi({ license: lic(spdx) }) });
    assert.equal(l.spdx, spdx, '받은 값을 그대로 적습니다');
    assert.equal(l.translateAllowed, false, JSON.stringify(spdx));
    assert.notEqual(l.reason, '');
    assert.equal(l.plain, config.licenses.fallbackPlain);
  }
});

test('NOASSERTION: 번역하지 않고, 풀이는 설정의 것을 씁니다', () => {
  const l = licenseOf({ api: fakeApi({ license: { key: 'other', name: 'Other', spdx_id: 'NOASSERTION' } }) });
  assert.equal(l.spdx, 'NOASSERTION');
  assert.equal(l.name, 'Other');
  assert.equal(l.translateAllowed, false);
  assert.equal(l.reason, '이용 조건이 표준 형식이 아니라서 설명서 전문을 번역하지 않습니다.');
  assert.equal(l.plain, config.licenses.plain.NOASSERTION);
});

test('AGPL 등 목록 밖의 라이선스는 번역하지 않습니다', () => {
  const agpl = licenseOf({ api: fakeApi({ license: lic('AGPL-3.0', 'GNU Affero General Public License v3.0') }) });
  assert.equal(agpl.translateAllowed, false);
  assert.equal(agpl.reason, '이 라이선스(AGPL-3.0)는 전문 번역 허용 목록에 없어 요약과 원문 링크만 둡니다.');
  assert.equal(agpl.plain, config.licenses.plain['AGPL-3.0']);

  for (const spdx of ['LGPL-3.0', 'MPL-2.0', 'CC0-1.0', 'Unlicense']) {
    const l = licenseOf({ api: fakeApi({ license: lic(spdx) }) });
    assert.equal(l.translateAllowed, false, spdx);
    assert.equal(l.plain, config.licenses.plain[spdx], spdx);
  }
  // 설정에 풀이가 없는 라이선스는 기본 풀이를 씁니다.
  for (const spdx of ['CC-BY-NC-4.0', 'GPL-3.0-only', 'BSL-1.0']) {
    const l = licenseOf({ api: fakeApi({ license: lic(spdx) }) });
    assert.equal(l.translateAllowed, false, spdx);
    assert.equal(l.plain, config.licenses.fallbackPlain, spdx);
  }
});

test('라이선스가 없으면 spdx 는 null 이고 번역하지 않습니다', () => {
  for (const license of [null, undefined]) {
    const l = licenseOf({ api: fakeApi({ license }) });
    assert.equal(l.spdx, null);
    assert.equal(l.name, '');
    assert.equal(l.translateAllowed, false);
    assert.equal(l.reason, '이용 조건(라이선스)이 적혀 있지 않아 설명서 전문을 번역하지 않습니다.');
    assert.equal(l.plain, config.licenses.plain.none);
  }
  // 라이선스 칸은 있는데 값이 비어 있으면 "표준 형식이 아님"으로 봅니다.
  const blank = licenseOf({ api: fakeApi({ license: { key: 'other', name: 'Other', spdx_id: null } }) });
  assert.equal(blank.spdx, null);
  assert.equal(blank.translateAllowed, false);
  assert.equal(blank.plain, config.licenses.plain.NOASSERTION);
});

test("설명서에 'CC BY-NC' 같은 막는 표기가 있으면 MIT 여도 번역하지 않습니다", () => {
  const cases = [
    ['Docs are licensed under CC BY-NC 4.0.', 'CC BY-NC'],
    ['docs: cc by-nc-sa 4.0', 'CC BY-NC'],
    ['Images are CC-BY-ND.', 'CC-BY-ND'],
    ['For NonCommercial use only.', 'NonCommercial'],
    ['Free for non-commercial use.', 'Non-Commercial'],
    ['Free for non commercial use.', 'NonCommercial'],
    ['Licensed as Attribution-NoDerivatives.', 'NoDerivatives'],
    ['© 2026 Somebody. All rights reserved.', 'All rights reserved'],
    ['ALL RIGHTS\nRESERVED', 'All rights reserved'],
    ['비영리 목적으로만 쓸 수 있습니다.', '비영리'],
    ['내용 변경 금지', '변경 금지'],
  ];
  for (const [line, marker] of cases) {
    const l = licenseOf({ api: fakeApi(), readme: `${FILLER}\n\n${line}` });
    assert.equal(l.spdx, 'MIT');
    assert.equal(l.translateAllowed, false, line);
    assert.equal(l.reason, `설명서에 '${marker}' 표기가 있어 설명서 전문을 번역하지 않습니다.`, line);
  }
  // 코드 구역 안에 있어도 막습니다.
  const inCode = licenseOf({ api: fakeApi(), readme: `${FILLER}\n\n\`\`\`\nLicense: CC-BY-NC\n\`\`\`` });
  assert.equal(inCode.translateAllowed, false);
});

test("LICENSE 글의 'All rights reserved' 는 정상 문구로 보고, 비영리·변경 금지 표기는 막습니다", () => {
  const bsd = lic('BSD-3-Clause', 'BSD 3-Clause "New" or "Revised" License');
  const bsdText = 'BSD 3-Clause License\n\nCopyright (c) 2026, Somebody\nAll rights reserved.\n\nRedistribution and use in source and binary forms, with or without modification, are permitted...';
  assert.equal(licenseOf({ api: fakeApi({ license: bsd }), licenseText: bsdText }).translateAllowed, true);
  assert.equal(licenseOf({ api: fakeApi(), licenseText: 'MIT License\n\nCopyright (c) 2026 Somebody. All rights reserved.' }).translateAllowed, true);

  for (const [text, marker] of [
    ['MIT License\n\nAdditional terms: Attribution-NonCommercial only.', 'NonCommercial'],
    ['MIT License\n\nThis work may be used for non-commercial purposes only.', 'Non-Commercial'],
    ['Apache License 2.0\n\nNoDerivatives clause applies to the docs.', 'NoDerivatives'],
    ['MIT License\n\nDocs: CC BY-NC-SA 4.0', 'CC BY-NC'],
    ['MIT License\n\n비영리 목적에 한합니다.', '비영리'],
  ]) {
    const l = licenseOf({ api: fakeApi(), licenseText: text });
    assert.equal(l.translateAllowed, false, text);
    assert.equal(l.reason, `라이선스 글에 '${marker}' 표기가 있어 설명서 전문을 번역하지 않습니다.`, text);
  }
});

test('GPL 표준 본문에 원래 있는 noncommercial 문장은 막는 표기로 치지 않습니다', () => {
  const gpl3 = 'GNU GENERAL PUBLIC LICENSE Version 3\n...This alternative is allowed only occasionally and noncommercially, and only if you received the object code with such an offer...';
  assert.equal(licenseOf({ api: fakeApi({ license: lic('GPL-3.0') }), licenseText: gpl3 }).translateAllowed, true);
  const gpl2 = 'GNU GENERAL PUBLIC LICENSE Version 2\n...(This alternative is allowed only for noncommercial distribution and only if you received the program...)';
  assert.equal(licenseOf({ api: fakeApi({ license: lic('GPL-2.0') }), licenseText: gpl2 }).translateAllowed, true);
  // 그 밖의 noncommercial 은 그대로 막습니다.
  const extra = `${gpl3}\n\nExtra term: noncommercial use only.`;
  assert.equal(licenseOf({ api: fakeApi({ license: lic('GPL-3.0') }), licenseText: extra }).translateAllowed, false);
});

test('목록(awesome)과 강의 종류는 MIT 여도 번역하지 않습니다', () => {
  const list = evaluate({ api: fakeApi({ name: 'awesome-office-tools' }), readme: FILLER, config, now: NOW });
  assert.equal(list.signals.kind, 'list');
  assert.equal(list.license.spdx, 'MIT');
  assert.equal(list.license.translateAllowed, false);
  assert.equal(list.license.reason, '목록·강의·책 종류의 저장소라서 요약과 원문 링크만 둡니다.');
  assert.equal(list.license.plain, config.licenses.plain.MIT);

  const course = evaluate({ api: fakeApi({ name: 'spreadsheet-course' }), readme: FILLER, config, now: NOW });
  assert.equal(course.signals.kind, 'course');
  assert.equal(course.license.translateAllowed, false);

  // 설명서가 없어 '확인 중'이어도 종류가 목록이면 번역하지 않습니다.
  const noReadme = evaluate({ api: fakeApi({ name: 'awesome-office-tools' }), readme: '', config, now: NOW });
  assert.equal(noReadme.license.translateAllowed, false);
});

test('설정이 없거나 허용 목록이 비어 있으면 아무것도 번역하지 않습니다', () => {
  const api = fakeApi();
  for (const cfg of [undefined, {}, { licenses: {} }, { licenses: { translateAllowed: [] } }, { licenses: { translateAllowed: 'MIT' } }]) {
    const r = evaluate({ api, readme: FILLER, config: cfg, now: NOW });
    assert.equal(r.license.translateAllowed, false);
    assert.equal(typeof r.license.reason, 'string');
    assert.notEqual(r.license.reason, '');
    assert.equal(typeof r.license.plain, 'string');
  }
});

test('이상한 라이선스 값이 와도 풀이 표의 엉뚱한 칸을 읽지 않습니다', () => {
  for (const spdx of ['__proto__', 'constructor', 'toString', 'none']) {
    const l = licenseOf({ api: fakeApi({ license: lic(spdx) }) });
    assert.equal(l.translateAllowed, false, spdx);
    assert.equal(typeof l.plain, 'string', spdx);
  }
  const proto = licenseOf({ api: fakeApi({ license: lic('__proto__') }) });
  assert.equal(proto.plain, config.licenses.fallbackPlain);
  // 화면에 옮겨 적기 곤란한 값은 이유 글에 넣지 않습니다.
  const odd = licenseOf({ api: fakeApi({ license: lic('<b>MIT</b>') }) });
  assert.equal(odd.reason, '이 라이선스는 전문 번역 허용 목록에 없어 요약과 원문 링크만 둡니다.');
});
