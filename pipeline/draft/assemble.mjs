// 단계별 답을 계약 2.5 모양의 초안 한 편으로 모읍니다.
// 운영자 칸(operatorNote, review)은 AI 답과 상관없이 항상 처음 상태로 둡니다.
import { oneLine } from './text.mjs';
import { INITIAL_REVIEW } from './validate.mjs';

function str(v) {
  return typeof v === 'string' ? v : '';
}

/** 화면의 이름표("지금 하는 방식", "이 도구를 쓸 때") 뒤에 이어지게 다듬습니다. before는 "지금은"으로 시작하고, after에서는 "이걸 쓰면"을 뗍니다. */
export function normalizeExample(ex) {
  const taskId = str(ex?.taskId).trim();
  let before = oneLine(ex?.before);
  let after = oneLine(ex?.after);
  const hurdle = oneLine(ex?.hurdle);
  if (before === '' || after === '') return { taskId: '', before: '', after: '', hurdle: '' };
  if (!before.startsWith('지금은')) before = `지금은 ${before}`;
  after = after.replace(/^(?:이걸|이것을|이 도구를)\s*쓰면[,\s]*/, '');
  if (after === '') return { taskId: '', before: '', after: '', hurdle: '' };
  return { taskId, before, after, hurdle };
}

/**
 * 초안 조립.
 *   tasks: 근거 인용이 확인된 일감 [{ id, quote }]
 *   explain: explain 단계의 답(스키마 확인을 마친 것)
 *   translation: 조립된 번역 칸 또는 null
 */
export function assembleDraft({ slug, fullName, tasks, explain, translation = null, model, provider, generatedAt }) {
  const e = explain || {};
  const howto =
    e.howto && typeof e.howto === 'object'
      ? {
          minutes: e.howto.minutes,
          device: str(e.howto.device).toLowerCase(),
          steps: (Array.isArray(e.howto.steps) ? e.howto.steps : []).map((s) => ({ text: oneLine(s?.text), find: oneLine(s?.find), copy: str(s?.copy).trim() })),
          done: oneLine(e.howto.done),
          troubles: (Array.isArray(e.howto.troubles) ? e.howto.troubles : []).map(oneLine).filter(Boolean),
          remove: oneLine(e.howto.remove),
        }
      : null;
  return {
    slug,
    fullName,
    koName: oneLine(e.koName),
    headline: oneLine(e.headline),
    what: oneLine(e.what),
    example: normalizeExample(e.example),
    tasks: tasks.map((t) => ({ id: t.id, quote: t.quote })),
    overview: { what: oneLine(e.overview?.what), who: oneLine(e.overview?.who), prep: oneLine(e.overview?.prep) },
    useCases: (Array.isArray(e.useCases) ? e.useCases : []).map((u) => ({ taskId: str(u?.taskId).trim(), text: oneLine(u?.text) })).filter((u) => u.text !== ''),
    cautions: (Array.isArray(e.cautions) ? e.cautions : []).map(oneLine).filter(Boolean),
    howto,
    translation,
    operatorNote: '',
    ai: { model, generatedAt, provider },
    review: INITIAL_REVIEW(),
  };
}
