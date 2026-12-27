// 라이선스 관문입니다. 설명서 전문 번역을 해도 되는지와, 라이선스의 쉬운 풀이를 정합니다.
// 번역은 아래 네 가지가 모두 맞을 때만 허용합니다. 하나라도 어긋나면 요약과 원문 링크만 둡니다.
//   1) 라이선스 값(spdx)이 config/licenses.json 의 translateAllowed 에 글자 그대로 있음(대소문자도 같아야 함)
//   2) 저장소 종류가 목록(list)·강의(course)가 아님
//   3) 설명서에 막는 표기(blockMarkers)가 하나도 없음
//   4) LICENSE 글에 비영리·변경 금지 표기가 없음

const SUMMARY_ONLY_KINDS = new Set(['list', 'course']);

// 설정에 적힌 표기 말고도, 띄어쓰기·붙임표가 다른 모양을 함께 잡습니다.
const FAMILY_MARKERS = [
  { label: 'NonCommercial', re: /non[\s-]?commercial/i },
  { label: 'NoDerivatives', re: /no[\s-]?deriv(?:atives|s)\b/i },
  { label: 'CC BY-NC', re: /\bby-nc\b/i },
  { label: 'CC BY-ND', re: /\bby-nd\b/i },
];

// LICENSE 글에서는 막는 표기로 치지 않는 정상 문구입니다.
//  - 'All rights reserved': BSD·MIT 본문의 저작권 줄에 흔히 붙는 말
//  - GPL-3.0 의 'occasionally and noncommercially', GPL-2.0 의 'only for noncommercial distribution':
//    허용 목록에 있는 GPL 표준 본문에 원래 들어 있는 문장
const LICENSE_TEXT_BENIGN = [
  /all\s+rights\s+reserved/gi,
  /occasionally\s+and\s+noncommercially/gi,
  /only\s+for\s+noncommercial\s+distribution/gi,
];

const squash = (s) => String(s || '').replace(/\s+/g, ' ').toLowerCase();

/** 글에서 처음 걸리는 막는 표기를 돌려줍니다. 없으면 ''. */
function findMarker(text, markers) {
  const hay = squash(text);
  if (!hay) return '';
  for (const m of markers) {
    const needle = squash(m);
    if (needle && hay.includes(needle)) return m;
  }
  for (const f of FAMILY_MARKERS) if (f.re.test(hay)) return f.label;
  return '';
}

/**
 * @param {{ api: object, readme: string, licenseText: string, kind: string, config: object }} input
 * @returns {{ license: { spdx: string|null, name: string, translateAllowed: boolean, reason: string, plain: string }, hasLicense: boolean }}
 */
export function judgeLicense({ api, readme, licenseText, kind, config }) {
  const cfg = config?.licenses && typeof config.licenses === 'object' ? config.licenses : {};
  const allowed = Array.isArray(cfg.translateAllowed) ? cfg.translateAllowed.filter((v) => typeof v === 'string') : [];
  const markers = Array.isArray(cfg.blockMarkers) ? cfg.blockMarkers.filter((v) => typeof v === 'string' && v.trim()) : [];
  const plainMap = cfg.plain && typeof cfg.plain === 'object' ? cfg.plain : {};
  const fallbackPlain = typeof cfg.fallbackPlain === 'string' ? cfg.fallbackPlain : '';
  const summaryKinds = new Set([...SUMMARY_ONLY_KINDS, ...(Array.isArray(cfg.summaryOnlyKinds) ? cfg.summaryOnlyKinds : [])]);

  const raw = api?.license && typeof api.license === 'object' ? api.license : null;
  const hasLicense = raw !== null;
  const spdx = raw && typeof raw.spdx_id === 'string' && raw.spdx_id !== '' ? raw.spdx_id : null;
  const name = raw && typeof raw.name === 'string' ? raw.name : '';

  const ownPlain = (key) => (Object.hasOwn(plainMap, key) && typeof plainMap[key] === 'string' ? plainMap[key] : '');
  let plain;
  if (!hasLicense) plain = ownPlain('none') || fallbackPlain;
  else if (spdx === null) plain = ownPlain('NOASSERTION') || fallbackPlain;
  else plain = (spdx === 'none' ? '' : ownPlain(spdx)) || fallbackPlain;

  let reason = '';
  if (!hasLicense) {
    reason = '이용 조건(라이선스)이 적혀 있지 않아 설명서 전문을 번역하지 않습니다.';
  } else if (spdx === null || spdx === 'NOASSERTION') {
    reason = '이용 조건이 표준 형식이 아니라서 설명서 전문을 번역하지 않습니다.';
  } else if (!allowed.includes(spdx)) {
    const shown = /^[A-Za-z0-9.+-]{1,40}$/.test(spdx) ? `(${spdx})` : '';
    reason = `이 라이선스${shown}는 전문 번역 허용 목록에 없어 요약과 원문 링크만 둡니다.`;
  } else if (summaryKinds.has(kind)) {
    reason = '목록·강의·책 종류의 저장소라서 요약과 원문 링크만 둡니다.';
  } else {
    const inReadme = findMarker(readme, markers);
    if (inReadme) {
      reason = `설명서에 '${inReadme}' 표기가 있어 설명서 전문을 번역하지 않습니다.`;
    } else {
      let lt = String(licenseText || '');
      for (const re of LICENSE_TEXT_BENIGN) lt = lt.replace(re, ' ');
      const licenseMarkers = markers.filter((m) => squash(m) !== 'all rights reserved');
      const inLicense = findMarker(lt, licenseMarkers);
      if (inLicense) reason = `라이선스 글에 '${inLicense}' 표기가 있어 설명서 전문을 번역하지 않습니다.`;
    }
  }

  return {
    license: { spdx, name, translateAllowed: reason === '', reason, plain },
    hasLicense,
  };
}
