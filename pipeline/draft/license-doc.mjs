// 번역문의 짝이 되는 이용 조건 원문(data/licenses/<slug>.json, 계약 2.7)이 갖춰졌는지 봅니다.
// 번역문은 원저작물을 바꾼 글이라 저작권 표시와 이용 조건 전문을 함께 두어야 합니다.
// 화면(build/pages/readme.mjs)은 짝이 없으면 번역문을 싣지 않습니다. 여기서는 번역문이 저장소(content/)에도 짝 없이 남지 않게,
// 번역을 만들기 전(run.mjs), 초안을 받을 때(ops/intake.mjs), 검사할 때(validate-run.mjs) 같은 기준으로 봅니다.
import path from 'node:path';
import { safeReadJson } from './jobs.mjs';

/** 저작권 줄을 그대로 남기라는 이용 조건인지(MIT, BSD) */
export const needsCopyrightLine = (spdx) => /^(?:MIT|BSD)(?:-|$)/i.test(String(spdx ?? ''));

/** 이용 조건 원문 폴더. 시험처럼 폴더를 따로 넘기지 않았으면 저장소 사실(data/repos) 옆의 licenses 입니다. */
export function licensesDir(dirs) {
  return dirs.licenses ?? path.join(path.dirname(dirs.repos), 'licenses');
}

export function loadLicenseDoc(dirs, slug) {
  return safeReadJson(path.join(licensesDir(dirs), `${slug}.json`));
}

/**
 * 짝 파일의 모자란 점을 한국어로 돌려줍니다. 갖춰졌으면 ''.
 *   doc: 파일 내용(없으면 null), spdx: 지금 저장소의 이용 조건(주면 이름이 같은지도 봅니다)
 */
export function licenseDocProblem(doc, { slug, spdx = null }) {
  const file = `이용 조건 원문(data/licenses/${slug}.json)`;
  if (doc === null || typeof doc !== 'object' || doc.slug !== slug || typeof doc.text !== 'string' || doc.text.trim() === '') return `${file}이 없거나 비어 있습니다.`;
  if (needsCopyrightLine(doc.spdx) && !(Array.isArray(doc.copyright) && doc.copyright.some((c) => typeof c === 'string' && c.trim() !== ''))) return `${file}에 저작권 줄이 없습니다.`;
  if (spdx && doc.spdx !== spdx) return `${file}의 이용 조건(${String(doc.spdx).slice(0, 40)})이 지금 저장소의 것(${String(spdx).slice(0, 40)})과 다릅니다.`;
  return '';
}

/** 번역문이 든 글인지 */
export const hasTranslation = (content) => typeof content?.translation?.markdown === 'string' && content.translation.markdown.trim() !== '';
