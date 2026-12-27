// 판정 규칙의 입구입니다(계약 4절).
// evaluate 는 인터넷도 파일도 쓰지 않습니다. 받은 자료의 글자만 보고 쉬운 정도, 준비물, 확인할 점, 라이선스를 정합니다.
// 저장소 이름·설명·설명서는 믿을 수 없는 글이라 모양만 찾고, 그 안의 문장을 지시로 받아들이지 않습니다.

import { parseReadme } from './readme.mjs';
import { detectSignals } from './signals.mjs';
import { decideEase, buildPrerequisites, effectiveEase, RULES, RULE_GROUPS, LEVEL_IDS } from './ease.mjs';
import { buildChecks, CHECK_INFO } from './checks.mjs';
import { judgeLicense } from './license.mjs';

export { RULES, RULE_GROUPS, LEVEL_IDS, CHECK_INFO, effectiveEase };

/**
 * 저장소 한 개를 판정합니다.
 * @param {object} input
 * @param {object} input.api          GitHub '/repos/{owner}/{repo}' 응답
 * @param {string} [input.readme]     설명서 글자(없으면 '')
 * @param {string} [input.licenseText] LICENSE 파일 글자(없으면 '')
 * @param {string[]} [input.tree]     저장소에 있다고 확인된 파일 경로들(맨 위 파일, 어느 폴더에 있든 SKILL.md,
 *                                    .claude-plugin 안의 파일, 실행 파일 확장자, scripts 폴더의 스크립트)
 * @param {string[]} [input.releases] 최신 배포에 붙은 파일 이름들
 * @param {object} input.config       loadConfig() 결과. licenses 와 ease 만 씁니다.
 * @param {Date|string|number} [input.now] "만든 지 30일" 계산의 기준 시각. 시험에서만 넣고, 보통은 비워 두면 지금 시각을 씁니다.
 * @returns {{ signals: object, ease: { level: string, ruleIds: string[], candidateReady: boolean }, prerequisites: string[], checks: { id: string, text: string }[], license: object }}
 *          계약 2.2절의 같은 이름 칸에 그대로 넣는 값입니다.
 */
export function evaluate({ api, readme = '', licenseText = '', tree = [], releases = [], config, now } = {}) {
  const a = api && typeof api === 'object' ? api : {};
  const readmeText = typeof readme === 'string' ? readme : '';
  const parsed = parseReadme(readmeText);

  const { signals, hints } = detectSignals({ api: a, parsed, tree, releases });
  const ease = decideEase(signals, hints);
  const prerequisites = buildPrerequisites(signals, hints, ease, config);
  const { license, hasLicense } = judgeLicense({
    api: a,
    readme: readmeText,
    licenseText: typeof licenseText === 'string' ? licenseText : '',
    kind: signals.kind,
    config,
  });
  const checks = buildChecks({ api: a, signals, ease, license, hasLicense, now });

  return { signals, ease, prerequisites, checks, license };
}
