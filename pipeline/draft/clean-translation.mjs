#!/usr/bin/env node
// 이미 만든 초안의 번역문에서 후원사 구역과 후원·홍보 문단을 빼고, 링크의 추적·추천인 꼬리표를 뗍니다(계약 2.7).
//   node pipeline/draft/clean-translation.mjs --all          번역이 있는 초안 모두
//   node pipeline/draft/clean-translation.mjs --slug=a,b     이 초안만
// 새 초안은 번역을 부탁하기 전에 같은 함수(clean-source.mjs)로 다듬으므로 이 도구가 필요 없습니다.
// 다듬은 글이 검사(validate.mjs)를 통과할 때만 씁니다. 통과하지 못하면 파일을 그대로 두고 1로 끝냅니다. AI를 부르지 않습니다.
import path from 'node:path';
import { DIR } from '../lib/paths.mjs';
import { readText, listJsonNames } from '../lib/io.mjs';
import { loadConfig } from '../lib/store.mjs';
import { writeJsonAtomic, isDirectRun, visibleReadme, clipMarkdown, sha256 } from './text.mjs';
import { clipSections } from './sections.mjs';
import { safeReadJson } from './jobs.mjs';
import { cleanLinks, removeMatchingSponsors, removeSponsors, translationSource } from './clean-source.mjs';
import { maskMarkdown, restore, wrapBareUrls, maskedValueCounts, compareValueCounts } from './placeholders.mjs';
import { LIMITS } from './prompts.mjs';
import { validateDraft } from './validate.mjs';

/**
 * 번역 칸 하나를 다듬습니다.
 * 돌려주는 값: { translation, removed: 뺀 구역의 제목들, promos: 뺀 후원·홍보 문단의 수, error }  — error 가 있으면 translation 은 null
 */
export function cleanTranslation(translation, readme) {
  if (sha256(readme) !== translation.sourceSha256) return { translation: null, removed: [], promos: 0, error: '번역한 뒤 설명서가 바뀌어 구역을 맞춰 볼 수 없습니다.' };
  const visible = visibleReadme(readme);
  // 번역할 때 쓴 원문. 긴 글은 구역 끝에서 자른 것과, 예전처럼 글자 수로만 자른 것을 차례로 맞춰 봅니다.
  const sources = [clipSections(visible, LIMITS.translateChars).text, clipMarkdown(visible, LIMITS.translateChars).text];
  const asIs = { text: translation.markdown, removed: [], promos: 0 };
  // 이미 뺀 글이면(원문에서 후원·홍보를 뺀 것과 주소·코드가 같으면) 다시 찾지 않습니다.
  const clean = [translationSource(visible, LIMITS.translateChars).text, ...sources.map((s) => removeSponsors(s).text)];
  const have = maskedValueCounts(cleanLinks(translation.markdown));
  const done = clean.some((s) => compareValueCounts(maskedValueCounts(cleanLinks(s)), have).same);
  const cut = done ? asIs : (sources.reduce((found, s) => found ?? removeMatchingSponsors(s, translation.markdown), null) ?? (translation.sponsorsRemoved === true ? asIs : null));
  if (!cut) return { translation: null, removed: [], promos: 0, error: '번역문의 제목이나 문단이 원문과 짝이 맞지 않아 후원사 구역과 후원·홍보 문단을 찾지 못했습니다.' };
  const { mode, sourceSha256, truncated, translatedAt, sponsorsRemoved, markdown, ...rest } = translation;
  const marked = sponsorsRemoved === true || cut.removed.length + cut.promos > 0;
  // 꼬리표를 뗀 주소 바로 뒤에 한글이 붙어 있으면 링크가 깨지므로 <…> 로 감쌉니다.
  const { masked, map } = maskMarkdown(cleanLinks(cut.text));
  return { translation: { mode, markdown: restore(wrapBareUrls(masked, map), map), sourceSha256, truncated, translatedAt, ...(marked ? { sponsorsRemoved: true } : {}), ...rest }, removed: cut.removed, promos: cut.promos, error: '' };
}

/** 실행 입구. deps는 시험용입니다: { dirs, config, log } */
export async function main(argv = process.argv.slice(2), deps = {}) {
  const log = deps.log || ((s) => console.log(s));
  const dirs = deps.dirs || DIR;
  const all = argv.includes('--all');
  const slugs = argv.filter((a) => a.startsWith('--slug=')).flatMap((a) => a.slice(7).split(',')).map((s) => s.trim().toLowerCase()).filter(Boolean);
  const unknown = argv.filter((a) => a !== '--all' && !a.startsWith('--slug='));
  if (unknown.length || all === slugs.length > 0) {
    const summary = unknown.length ? `모르는 옵션입니다: ${unknown[0].slice(0, 40)}` : '--all 이나 --slug=<이름> 가운데 하나를 적어 주세요.';
    log(summary);
    return { ok: false, summary, changed: [], failed: [] };
  }
  const config = deps.config || loadConfig();
  const changed = [];
  const failed = [];
  let same = 0;
  const names = listJsonNames(dirs.drafts);
  for (const s of slugs.filter((x) => !names.includes(x))) {
    failed.push(s.slice(0, 80));
    log(`못 함 ${s.slice(0, 80)}: 초안이 없습니다.`);
  }
  for (const slug of names.filter((n) => all || slugs.includes(n))) {
    const file = path.join(dirs.drafts, `${slug}.json`);
    const draft = safeReadJson(file);
    if (typeof draft?.translation?.markdown !== 'string') continue;
    const readme = readText(path.join(dirs.readmeCache, `${slug}.md`), null);
    const r = readme === null ? { translation: null, removed: [], promos: 0, error: '받아 둔 설명서가 없습니다(.cache/readme).' } : cleanTranslation(draft.translation, readme);
    let error = r.error;
    if (!error) {
      if (JSON.stringify(r.translation) === JSON.stringify(draft.translation)) {
        same++;
        continue;
      }
      const check = validateDraft({ ...draft, translation: r.translation }, { readme, config, repo: safeReadJson(path.join(dirs.repos, `${slug}.json`)), mode: 'draft' });
      error = check.problems.filter((p) => p.field.startsWith('translation') && p.action !== 'skipped').map((p) => p.message)[0] ?? '';
    }
    if (error) {
      failed.push(slug);
      log(`못 함 ${slug}: ${error}`);
      continue;
    }
    writeJsonAtomic(file, { ...draft, translation: r.translation });
    changed.push(slug);
    const what = [r.removed.length ? `뺀 구역: ${r.removed.join(', ')}` : '', r.promos ? `뺀 후원·홍보 문단 ${r.promos}곳` : ''].filter(Boolean);
    log(`다듬음 ${slug}: ${draft.translation.markdown.length}자에서 ${r.translation.markdown.length}자로${what.length ? ` (${what.join(', ')})` : ' (링크의 꼬리표만 뗌)'}`);
  }
  const summary = `번역문 다듬기: 고침 ${changed.length}개, 그대로 ${same}개${failed.length ? `, 못 함 ${failed.length}개` : ''}`;
  log(summary);
  return { ok: failed.length === 0, summary, changed, failed };
}

if (isDirectRun(import.meta.url)) {
  main().then(
    (r) => process.exit(r.ok ? 0 : 1),
    (e) => {
      console.error(`번역문 다듬기 실패: ${String(e?.message || e).slice(0, 300)}`);
      process.exit(1);
    },
  );
}
