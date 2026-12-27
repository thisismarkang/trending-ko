// 긴 영상에서 구간을 골라 세로 60초 영상을 만듭니다(가운데 자르기 + 위 여백에 제목, 아래 여백에 자막).
// 쓰는 법: node video/tools/cut-short.mjs <프로젝트 이름> [--segments=10,11] [--trim] [--draft] [--name=short-2]
//   --segments  쓸 구간 id 를 쉼표로. 없으면 project.json 의 short.segments 를 씁니다.
//   --trim      고른 구간이 최대 길이(기본 60초)를 넘으면 그 길이에서 자릅니다. 없으면 넘는다고 알려 주고 멈춥니다.
//   --draft     미리보기 영상(assemble.mjs --draft)의 조각으로 만듭니다.
// 먼저 assemble.mjs 로 긴 영상을 한 번 만들어야 합니다. 그때 만든 구간 조각을 그대로 다시 씁니다.
// 결과: video/out/<이름>/<이름>.short.mp4
import fs from 'node:fs';
import path from 'node:path';
import { humanSeconds, runTool, startIfDirect, VideoError } from './lib/cli.mjs';
import { loadProject, resolveProject, segLabel, shortPath } from './lib/project.mjs';
import { koreanFont, probe, requireFfmpeg } from './lib/ff.mjs';
import { buildCues } from './lib/timing.mjs';
import { lineWidthFor, subtitleStyle, toAss } from './lib/subtitles.mjs';
import { finishShort, shortLayout } from './lib/render.mjs';
import { workDirFor } from './assemble.mjs';

const LABEL = '세로 영상 만들기';
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,30}$/;

async function work(args, { out }) {
  const draft = args.draft === true;
  const paths = resolveProject(args._[0], { raw: args.raw, out: args.out });
  const project = loadProject(paths);
  requireFfmpeg();
  const font = koreanFont();

  const ids = typeof args.segments === 'string' ? args.segments.split(',').map((s) => s.trim()).filter(Boolean) : project.short.segments;
  if (ids.length === 0) throw new VideoError('어느 구간을 쓸지 적어 주세요. 예: --segments=10,11 (또는 project.json 의 short.segments)');
  const segById = new Map(project.segments.map((s) => [s.id, s]));
  for (const id of ids) if (!segById.has(id)) throw new VideoError(`"${id}" 구간이 project.json 에 없습니다.`);

  const workDir = workDirFor(paths, draft);
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(path.join(workDir, 'timeline.json'), 'utf8'));
  } catch {
    throw new VideoError(`긴 영상을 먼저 만들어 주세요: node video/tools/assemble.mjs ${paths.name}${draft ? ' --draft' : ''}`);
  }
  const savedById = new Map((saved.segments ?? []).map((t) => [t.id, t]));
  for (const id of ids) if (!savedById.has(id)) throw new VideoError(`"${id}" 구간의 조각이 없습니다. project.json 을 고쳤다면 긴 영상을 다시 만들어 주세요.`);

  // 고른 구간만 차례로 이어 붙였을 때의 시간표를 새로 만듭니다.
  let cursor = 0;
  const picked = ids.map((id) => {
    const t = savedById.get(id);
    const shifted = { ...t, start: cursor, end: cursor + t.duration, voiceStart: cursor + (t.voiceStart - t.start), voiceEnd: cursor + (t.voiceEnd - t.start) };
    cursor += t.duration;
    return shifted;
  });
  let total = cursor;
  const max = project.short.maxSeconds;
  if (total > max + 0.05) {
    if (args.trim !== true) {
      const list = picked.map((t) => `- ${segLabel(segById.get(t.id))}: ${t.duration.toFixed(1)}초`).join('\n');
      throw new VideoError(`고른 구간이 모두 ${total.toFixed(1)}초라서 ${max}초를 넘습니다.\n${list}\n구간을 줄이거나, ${max}초에서 자르려면 끝에 --trim 을 붙여 주세요.`);
    }
    total = max;
  }

  const lay = shortLayout(project);
  const style = subtitleStyle({ width: project.short.width, height: project.short.height, fontName: font.name, top: lay.subtitleTop, fontSize: lay.fontSize });
  const cues = buildCues({ ...project, segments: ids.map((id) => segById.get(id)) }, { total, segments: picked }, { maxLineWidth: lineWidthFor(style), maxLines: 2 })
    .filter((c) => c.start < total - 0.2)
    .map((c) => ({ ...c, end: Math.min(c.end, total) }));

  const label = typeof args.name === 'string' ? args.name : 'short';
  if (!NAME_PATTERN.test(label)) throw new VideoError('--name 은 영어·숫자·-·_ 만 쓴 짧은 이름이어야 합니다(예: short-2).');
  const outFile = path.join(paths.outDir, `${paths.name}.${label}${draft ? '.draft' : ''}.mp4`);
  await finishShort({ project, ids, total, workDir, assText: toAss(cues, style), outFile, draft });

  const info = await probe(outFile);
  if (!info?.hasVideo || !info.hasAudio) throw new VideoError(`만든 파일을 확인하지 못했습니다: ${shortPath(outFile)}`);
  const summary = `세로 ${draft ? '미리보기 ' : ''}영상을 만들었습니다. 길이 ${humanSeconds(info.duration)}, 화면 ${info.width}x${info.height}, 구간 ${ids.join(', ')}. 파일: ${shortPath(outFile)}`;
  out(summary);
  if (draft) out('미리보기입니다. 올리는 파일이 아닙니다.');
  return summary;
}

/** 돌려주는 값: { ok, summary } */
export async function main(argv = process.argv.slice(2), io = {}) {
  return runTool(LABEL, work, argv, io);
}

startIfDirect(import.meta, main, LABEL);
