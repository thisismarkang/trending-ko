// 열쇠(API 키) 없이 쓰는 방식입니다. 운영 초기에 사람이 돌리는 Claude가 답 파일을 채웁니다.
//   1) 요청을 .cache/draft-jobs/<slug>/<단계>.request.json (system, user, schema)으로 씁니다.
//   2) 같은 폴더에 <단계>.response.json 이 있으면 그것을 답으로 읽습니다.
//   3) 답이 없으면 "답을 기다리는 요청" 목록에 올립니다. 답을 채운 뒤 다시 돌리면 이어서 조립합니다.
// 답 파일도 API 답과 똑같이 스키마 확인과 6절 검사를 거칩니다(답을 쓴 쪽이 설명서 속 지시에 넘어갔을 수 있기 때문입니다).
import { defaultJobsDir, writeRequest, readResponse, safeReadJson } from './jobs.mjs';

export function createFileProvider({ jobsDir = defaultJobsDir(), now = () => new Date() } = {}) {
  const pending = [];
  const invalid = [];

  /**
   * 돌려주는 값:
   *   { status: 'ok', data, model, provider: 'file' }
   *   { status: 'pending' }               — 답 파일이 아직 없음
   *   { status: 'invalid', message }      — 답 파일을 읽을 수 없음(고쳐서 다시 돌리면 됩니다)
   */
  async function complete(req, { slug }) {
    const { paths } = writeRequest(jobsDir, slug, req, { now });
    const r = readResponse(paths);
    if (!r.found) {
      pending.push({ slug, stage: req.stage, request: paths.request, response: paths.response });
      return { status: 'pending' };
    }
    if (r.error) {
      invalid.push({ slug, stage: req.stage, response: paths.response, message: r.error });
      return { status: 'invalid', message: r.error };
    }
    const meta = safeReadJson(paths.meta);
    const model = typeof meta?.model === 'string' && /^[\w.:-]{1,60}$/.test(meta.model) ? meta.model : 'manual';
    return { status: 'ok', data: r.data, model, provider: 'file' };
  }

  /** 사람이 읽는 "답을 기다리는 요청" 목록 */
  function pendingReport() {
    const lines = [];
    if (pending.length) {
      lines.push(`답을 기다리는 요청 ${pending.length}개:`);
      for (const p of pending) lines.push(`  - ${p.slug} / ${p.stage}\n      요청: ${p.request}\n      답을 쓸 곳: ${p.response}`);
      lines.push('요청 파일의 system 과 user 를 읽고 schema 모양의 JSON을 답 파일로 저장한 뒤, 같은 명령을 다시 실행하세요.');
    }
    if (invalid.length) {
      lines.push(`읽을 수 없는 답 파일 ${invalid.length}개:`);
      for (const p of invalid) lines.push(`  - ${p.slug} / ${p.stage}: ${p.message}\n      파일: ${p.response}`);
    }
    return lines.join('\n');
  }

  return { name: 'file', complete, pending, invalid, pendingReport };
}
