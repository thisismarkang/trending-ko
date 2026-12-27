// 받아 둔 실제 입력(.cache/rule-inputs)에 판정 규칙을 돌려 저장소마다 한 줄씩 보여 줍니다.
// 규칙을 고친 뒤 "실제 저장소에서 어떻게 나오는지"를 눈으로 확인하는 용도입니다.
// 읽기만 합니다. data/ 나 content/ 에 쓰지 않고, 인터넷도 쓰지 않습니다.
//
// 쓰는 법:  node pipeline/rules/report.mjs            한 줄씩 보기
//           node pipeline/rules/report.mjs --json     JSON 으로 보기
//           node pipeline/rules/report.mjs --slug=a,b 고른 저장소만 보기

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { evaluate } from './index.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

/** 실제 입력이 놓이는 곳(저장소에 올리지 않는 폴더) */
export const RULE_INPUT_DIR = path.join(ROOT, '.cache', 'rule-inputs');
const README_DIR = path.join(ROOT, '.cache', 'readme');

const SLUG_RE = /^[a-z0-9][a-z0-9-]*--[a-z0-9._-]+$/;

const readJsonFile = (p) => {
  const t = fs.readFileSync(p, 'utf8');
  return JSON.parse(t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);
};

/** 판정에 쓰는 설정 두 가지(쉬운 정도, 라이선스)만 읽습니다. */
export function loadRuleConfig() {
  return {
    ease: readJsonFile(path.join(ROOT, 'config', 'ease.json')),
    licenses: readJsonFile(path.join(ROOT, 'config', 'licenses.json')),
  };
}

/** 받아 둔 실제 입력의 slug 목록(가나다순). 폴더가 없으면 빈 목록. */
export function listRuleInputSlugs(dir = RULE_INPUT_DIR) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -5))
    .filter((slug) => SLUG_RE.test(slug))
    .sort();
}

/**
 * 실제 입력 한 개를 evaluate 에 넣을 모양으로 읽습니다. 없으면 null.
 * 설명서 원문은 .cache/readme/<slug>.md 에서 읽습니다(입력 파일에 적힌 경로는 쓰지 않고 slug 로만 찾습니다).
 */
export function loadRuleInput(slug, { dir = RULE_INPUT_DIR, readmeDir = README_DIR } = {}) {
  if (!SLUG_RE.test(String(slug))) return null;
  const file = path.join(dir, `${slug}.json`);
  if (!fs.existsSync(file)) return null;
  const raw = readJsonFile(file);
  const readmeFile = path.join(readmeDir, `${slug}.md`);
  const readme = fs.existsSync(readmeFile) ? fs.readFileSync(readmeFile, 'utf8') : '';
  return {
    slug,
    fullName: typeof raw.fullName === 'string' ? raw.fullName : '',
    api: raw.api && typeof raw.api === 'object' ? raw.api : {},
    readme,
    licenseText: typeof raw.licenseText === 'string' ? raw.licenseText : '',
    tree: Array.isArray(raw.tree) ? raw.tree : [],
    releases: Array.isArray(raw.releases) ? raw.releases : [],
  };
}

/**
 * 실제 입력 전부(또는 고른 것)에 evaluate 를 돌립니다.
 * @returns {{ slug: string, kind: string, level: string, candidateReady: boolean, ruleIds: string[], prerequisites: string[], checkIds: string[], translateAllowed: boolean, result: object }[]}
 */
export function evaluateRuleInputs({ slugs, config = loadRuleConfig(), now, dir = RULE_INPUT_DIR, readmeDir = README_DIR } = {}) {
  const wanted = Array.isArray(slugs) && slugs.length ? slugs : listRuleInputSlugs(dir);
  const rows = [];
  for (const slug of wanted) {
    const input = loadRuleInput(slug, { dir, readmeDir });
    if (!input) continue;
    const result = evaluate({
      api: input.api,
      readme: input.readme,
      licenseText: input.licenseText,
      tree: input.tree,
      releases: input.releases,
      config,
      now,
    });
    rows.push({
      slug,
      kind: result.signals.kind,
      level: result.ease.level,
      candidateReady: result.ease.candidateReady,
      ruleIds: result.ease.ruleIds,
      prerequisites: result.prerequisites,
      checkIds: result.checks.map((c) => c.id),
      translateAllowed: result.license.translateAllowed,
      result,
    });
  }
  return rows;
}

const orDash = (list) => (list.length ? list.join(',') : '-');

/** 저장소 한 개를 한 줄로 적습니다. */
export function formatRow(row) {
  return [
    row.slug,
    `종류=${row.kind}`,
    `쉬운정도=${row.level}`,
    `후보=${row.candidateReady ? '예' : '아니오'}`,
    `규칙=${orDash(row.ruleIds)}`,
    `준비물=${orDash(row.prerequisites)}`,
    `확인할점=${orDash(row.checkIds)}`,
    `번역=${row.translateAllowed ? '가능' : '불가'}`,
  ].join(' | ');
}

/**
 * @param {string[]} [argv]
 * @param {{ dir?: string, readmeDir?: string, print?: (line: string) => void }} [opt] 시험에서만 넣습니다(임시 폴더, 출력 가로채기).
 * @returns {Promise<{ ok: boolean, summary: string }>}
 */
export async function main(argv = process.argv.slice(2), { dir = RULE_INPUT_DIR, readmeDir = README_DIR, print = console.log } = {}) {
  const asJson = argv.includes('--json');
  const slugArg = argv.find((a) => a.startsWith('--slug='));
  const slugs = slugArg ? slugArg.slice('--slug='.length).split(',').map((s) => s.trim()).filter(Boolean) : undefined;

  if (!fs.existsSync(dir)) {
    print('받아 둔 실제 입력(.cache/rule-inputs)이 없어 보여 줄 것이 없습니다.');
    return { ok: true, summary: '실제 입력 없음' };
  }
  const rows = evaluateRuleInputs({ slugs, dir, readmeDir });
  if (asJson) {
    print(JSON.stringify(rows.map(({ result, ...rest }) => ({ ...rest, signals: result.signals, checks: result.checks, license: result.license })), null, 2));
  } else {
    for (const row of rows) print(formatRow(row));
    print(`모두 ${rows.length}개를 판정했습니다.`);
  }
  return { ok: true, summary: `${rows.length}개 판정` };
}

// 직접 실행했을 때만 돌립니다(다른 파일이 불러 써도 실행되지 않게).
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then(
    (r) => process.exit(r.ok ? 0 : 1),
    (e) => {
      console.error(`판정 보고를 만들지 못했습니다: ${e?.message || e}`);
      process.exit(1);
    },
  );
}
