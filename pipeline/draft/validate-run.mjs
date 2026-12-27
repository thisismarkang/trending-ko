#!/usr/bin/env node
// 초안·승인 글 검사(계약 5절).
//   node pipeline/draft/validate-run.mjs [--slug=a,b] [--all] [--strict]
//   옵션이 없으면 초안(content/drafts)만, --all 이면 승인된 글(content/tools)까지 봅니다.
// 파일을 고치지 않고 알려만 줍니다. 문제가 있으면 종료 코드 1.
//   - 초안: 6절 검사에 걸리는 것이 하나라도 있으면 실패입니다. 다만 저장소가 이용 조건을 없애거나 바꿔서 생긴 문제는 "확인 필요"로만 알립니다.
//     초안은 공개 화면에 나오지 않고, 화면 생성기가 이용 조건이 없는 저장소의 따라 하기와 번역문을 따로 막습니다.
//     고치기 전에는 검수실에서 저장·승인되지 않습니다.
//   - 승인된 글: 모양·글자 수·금지어·검수 칸 문제는 실패입니다. 설명서 원문 대조 문제(인용·주소·명령·번역)는
//     승인 뒤에 설명서가 바뀌었을 수 있어 "확인 필요"로만 알립니다(--strict 를 주면 실패로 칩니다).
//     승인 뒤에 저장소가 이용 조건을 없앤 경우도 같습니다(남의 저장소 하나가 바뀌었다고 사이트 전체의 배포를 멈추지 않게).
//   - 번역문이 있는데 짝이 되는 이용 조건 원문(data/licenses)이 없으면 초안이든 승인된 글이든 실패입니다(계약 2.7).
//     수집은 번역문이 남아 있는 저장소의 원문을 지우지 않으므로, 남의 저장소가 바뀌어서 생기는 일은 아닙니다.
//   - --all: 승인한 뒤에 버린 글(content/tools 와 content/rejected 에 함께 있고 버린 시각이 더 늦은 것)이 있으면 실패입니다.
import path from 'node:path';
import { DIR } from '../lib/paths.mjs';
import { readText, listJsonNames } from '../lib/io.mjs';
import { loadConfig } from '../lib/store.mjs';
import { isValidSlug } from '../lib/slug.mjs';
import { isDirectRun } from './text.mjs';
import { safeReadJson } from './jobs.mjs';
import { validateDraft } from './validate.mjs';
import { loadLicenseDoc, licenseDocProblem, hasTranslation } from './license-doc.mjs';

// 남의 저장소가 이용 조건을 바꿔서 생기는 문제(validate.mjs 의 rule)
const LICENSE_RULE = 'license';
const SOURCE_RULES = new Set(['task', 'address', 'command', 'translation', 'source', LICENSE_RULE]);

export function parseArgs(argv) {
  const o = { slugs: null, all: false, strict: false, errors: [] };
  for (const a of argv) {
    if (a === '--all') o.all = true;
    else if (a === '--strict') o.strict = true;
    else if (a.startsWith('--slug=')) o.slugs = a.slice(7).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    else o.errors.push(`모르는 옵션입니다: ${a.slice(0, 40)}`);
  }
  return o;
}

/**
 * 글 하나를 검사해 실패와 확인 필요를 나눕니다.
 * 돌려주는 값: { slug, kind: 'draft' | 'approved', failures, warnings }
 */
export function checkOne({ slug, kind, content, readme, repo, config, strict = false }) {
  const r = validateDraft(content, { readme, config, repo, mode: kind });
  const failures = [];
  const warnings = [];
  for (const p of r.problems) {
    const soft = p.action === 'skipped' || (!strict && (p.rule === LICENSE_RULE || (kind === 'approved' && SOURCE_RULES.has(p.rule))));
    (soft ? warnings : failures).push(p);
  }
  return { slug, kind, failures, warnings };
}

/**
 * 승인된 글이 버린 글에도 있는지 봅니다. 버린 시각이 승인한 시각보다 늦으면 실패로 돌려줍니다.
 * 검수실은 한쪽으로만 옮기지만, 휴대폰과 PC에서 따로 정하면 두 곳에 함께 남을 수 있습니다.
 */
export function rejectedConflict({ approved, rejected }) {
  if (!rejected) return null;
  const at = Date.parse(rejected.rejectedAt);
  if (!Number.isFinite(at)) return { soft: true, message: '버린 기록(content/rejected)에도 있는데 버린 시각을 읽을 수 없습니다. 어느 쪽이 맞는지 정하고 다른 쪽 파일을 지워 주세요.' };
  if (at <= Date.parse(approved?.review?.approvedAt)) return null;
  return { soft: false, message: `승인한 뒤에 버린 글입니다(버린 시각 ${String(rejected.rejectedAt).slice(0, 25)}). 공개를 그만두려면 content/tools 의 파일을, 계속 공개하려면 content/rejected 의 파일을 지워 주세요.` };
}

export async function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log || ((s) => console.log(s));
  const dirs = deps.dirs || DIR;
  const opts = parseArgs(argv);
  if (opts.errors.length) {
    for (const e of opts.errors) log(e);
    return { ok: false, summary: opts.errors.join(' '), results: [] };
  }
  const results = [];
  try {
    const config = deps.config || loadConfig();
    const jobs = [];
    const want = (slug) => !opts.slugs || opts.slugs.includes(slug);
    for (const slug of listJsonNames(dirs.drafts)) if (want(slug)) jobs.push({ slug, kind: 'draft', file: path.join(dirs.drafts, `${slug}.json`) });
    if (opts.all || opts.slugs) {
      for (const slug of listJsonNames(dirs.tools)) if (want(slug)) jobs.push({ slug, kind: 'approved', file: path.join(dirs.tools, `${slug}.json`) });
    }
    for (const s of opts.slugs || []) {
      if (!jobs.some((j) => j.slug === s)) results.push({ slug: s, kind: 'missing', failures: [{ field: '', rule: 'shape', message: '초안도 승인된 글도 없습니다.', action: 'rejected' }], warnings: [] });
    }
    for (const j of jobs) {
      if (!isValidSlug(j.slug)) {
        results.push({ slug: j.slug.slice(0, 80), kind: j.kind, failures: [{ field: 'slug', rule: 'shape', message: '파일 이름이 slug 형식이 아닙니다.', action: 'rejected' }], warnings: [] });
        continue;
      }
      const content = safeReadJson(j.file);
      if (!content) {
        results.push({ slug: j.slug, kind: j.kind, failures: [{ field: '', rule: 'shape', message: 'JSON으로 읽지 못했습니다.', action: 'rejected' }], warnings: [] });
        continue;
      }
      const readme = readText(path.join(dirs.readmeCache, `${j.slug}.md`), null);
      const repo = safeReadJson(path.join(dirs.repos, `${j.slug}.json`));
      const r = checkOne({ slug: j.slug, kind: j.kind, content, readme, repo, config, strict: opts.strict });
      if (content.slug !== j.slug) r.failures.push({ field: 'slug', rule: 'shape', message: '파일 이름과 글 안의 slug가 다릅니다.', action: 'rejected' });
      const pair = hasTranslation(content) ? licenseDocProblem(loadLicenseDoc(dirs, j.slug), { slug: j.slug }) : '';
      if (pair) r.failures.push({ field: 'translation', rule: 'license-doc', message: `번역문은 있는데 ${pair} 번역문을 비우거나 수집을 다시 돌려 주세요.`, action: 'rejected' });
      if (opts.all && j.kind === 'approved' && dirs.rejected) {
        const c = rejectedConflict({ approved: content, rejected: safeReadJson(path.join(dirs.rejected, `${j.slug}.json`)) });
        if (c) (c.soft ? r.warnings : r.failures).push({ field: 'review.approvedAt', rule: 'rejected', message: c.message, action: c.soft ? 'skipped' : 'rejected' });
      }
      results.push(r);
    }
  } catch (e) {
    const summary = `검사 실패: ${String(e?.message || e).slice(0, 300)}`;
    log(summary);
    return { ok: false, summary, results };
  }

  const label = { draft: '초안', approved: '승인된 글', missing: '없음' };
  for (const r of results) {
    if (!r.failures.length && !r.warnings.length) continue;
    log(`${r.failures.length ? '문제' : '확인 필요'} ${r.slug} (${label[r.kind]})`);
    for (const p of r.failures) log(`  - [${p.rule}] ${p.field || '전체'}: ${p.message}`);
    for (const p of r.warnings) log(`  - (확인 필요) [${p.rule}] ${p.field || '전체'}: ${p.message}`);
  }
  const bad = results.filter((r) => r.failures.length).length;
  const warn = results.filter((r) => !r.failures.length && r.warnings.length).length;
  const summary = `글 ${results.length}개 검사: 통과 ${results.length - bad}개${warn ? `(그중 확인 필요 ${warn}개)` : ''}, 문제 ${bad}개`;
  log(summary);
  return { ok: bad === 0, summary, results };
}

if (isDirectRun(import.meta.url)) {
  main().then(
    (r) => process.exit(r.ok ? 0 : 1),
    (e) => {
      console.error(`검사 실패: ${String(e?.message || e).slice(0, 300)}`);
      process.exit(1);
    },
  );
}
