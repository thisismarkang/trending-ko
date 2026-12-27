// 구간을 이어 붙여 영상 한 편(mp4, H.264 + AAC)을 만듭니다.
// 쓰는 법: node video/tools/assemble.mjs <프로젝트 이름> [--draft] [--check] [--out=결과 폴더] [--raw=녹화 폴더]
//   (옵션 없음) 녹화·음성이 모두 있어야 합니다. 빠진 것이 있으면 무엇이 빠졌는지 알려 주고 멈춥니다.
//   --draft     빠진 구간을 색 화면과 무음으로 채워, 길이와 자막만 미리 봅니다. 결과: <이름>.draft.mp4
//   --check     만들지 않고 준비 상태만 알려 줍니다.
// 하는 일: 구간마다 녹화 조각을 자르고(해설보다 짧으면 마지막 화면을 멈춰 늘리고, 길면 자름) 해설 음성을 얹고
//          음량을 고르게 맞춘(loudnorm) 뒤, 이어 붙이면서 자막과 고지 표시("비공식", "AI 음성")를 입힙니다.
// 결과: video/out/<이름>/<이름>.mp4, subtitles.srt, subtitles.ass, chapters.txt
import fs from 'node:fs';
import path from 'node:path';
import { clock, humanSeconds, runTool, startIfDirect, VideoError } from './lib/cli.mjs';
import { loadProject, resolveProject, segLabel, shortPath } from './lib/project.mjs';
import { probe, requireFfmpeg, koreanFont } from './lib/ff.mjs';
import { describeProblems, finishLong, fitNotes, gatherStatus, renderSegment, timelineFromStatus } from './lib/render.mjs';
import { writeSubtitles } from './build-subtitles.mjs';

const LABEL = '영상 합치기';

/** 조각을 두는 작업 폴더. 미리보기와 최종본이 섞이지 않게 따로 둡니다. */
export function workDirFor(paths, draft) {
  return path.join(paths.outDir, draft ? 'work-draft' : 'work');
}

function chapterLines(project, timeline) {
  const byId = new Map(timeline.segments.map((t) => [t.id, t]));
  return project.segments.filter((s) => s.chapter).map((s) => `${clock(byId.get(s.id).start)} ${s.chapter}`);
}

async function work(args, { out }) {
  const draft = args.draft === true;
  const paths = resolveProject(args._[0], { raw: args.raw, out: args.out });
  const project = loadProject(paths);
  if (!args.check) {
    requireFfmpeg();
    koreanFont();
  }

  const status = await gatherStatus(project, paths);
  const problems = describeProblems(status);

  if (args.check) {
    const timeline = timelineFromStatus(project, status);
    for (const it of status) {
      const t = timeline.segments.find((x) => x.id === it.id);
      const state = it.missing.length === 0 && it.placeholders.length === 0 ? '준비됨' : '덜 됨';
      out(`${segLabel(it.seg)}: ${state}, ${t.duration.toFixed(1)}초${t.voiceSource === 'estimate' ? '(어림)' : ''}`);
    }
    for (const p of problems) out(`- ${p}`);
    const summary = problems.length === 0 ? `모든 구간이 준비됐습니다. 예상 길이 ${humanSeconds(timeline.total)}.` : `준비가 덜 된 곳이 ${problems.length}군데 있습니다. 예상 길이 ${humanSeconds(timeline.total)}(어림 포함).`;
    out(summary);
    return summary;
  }

  if (!draft && problems.length > 0) {
    throw new VideoError(
      `준비가 덜 된 곳이 ${problems.length}군데 있습니다.\n- ${problems.join('\n- ')}\n길이와 자막만 미리 보려면 끝에 --draft 를 붙여 주세요.`,
    );
  }

  const timeline = timelineFromStatus(project, status);
  const { assText, cues } = writeSubtitles(project, paths, timeline);

  // 예전 조각이 섞이지 않게 작업 폴더를 비우고 시작합니다.
  const workDir = workDirFor(paths, draft);
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });

  for (const it of status) {
    const timing = timeline.segments.find((t) => t.id === it.id);
    out(`${segLabel(it.seg)} 만드는 중 (${it.seg.index}/${status.length}, ${timing.duration.toFixed(1)}초)`);
    await renderSegment({ project, item: it, timing, workDir, draft });
  }

  const outFile = path.join(paths.outDir, draft ? `${paths.name}.draft.mp4` : `${paths.name}.mp4`);
  out('이어 붙이고 자막과 고지를 입히는 중');
  await finishLong({ project, timeline, workDir, assText, outFile, draft });

  // 세로 영상 도구(cut-short.mjs)가 같은 조각과 시간을 쓰도록 적어 둡니다.
  fs.writeFileSync(path.join(workDir, 'timeline.json'), JSON.stringify({ name: paths.name, draft, size: project.size, fps: project.fps, total: timeline.total, segments: timeline.segments }, null, 2) + '\n', 'utf8');
  const chapters = chapterLines(project, timeline);
  if (chapters.length > 0) {
    fs.writeFileSync(path.join(paths.outDir, draft ? 'chapters.draft.txt' : 'chapters.txt'), chapters.join('\n') + '\n', 'utf8');
  }

  const info = await probe(outFile);
  if (!info?.hasVideo || !info.hasAudio) throw new VideoError(`만든 파일을 확인하지 못했습니다: ${shortPath(outFile)}`);
  const summary = `${draft ? '미리보기 영상' : '영상'}을 만들었습니다. 길이 ${humanSeconds(info.duration)}, 화면 ${info.width}x${info.height}, 구간 ${status.length}개, 자막 ${cues.length}줄. 파일: ${shortPath(outFile)}`;
  out(summary);
  if (draft) {
    const guessed = timeline.segments.filter((t) => t.voiceSource === 'estimate').length;
    out(`미리보기입니다. 올리는 파일이 아닙니다. 음성이 없어 길이를 어림한 구간 ${guessed}개, 아직 빠진 것 ${problems.length}군데.`);
    for (const p of problems) out(`- ${p}`);
  }
  for (const n of fitNotes(project, status, timeline)) out(`참고: ${n}`);
  return summary;
}

/** 돌려주는 값: { ok, summary } */
export async function main(argv = process.argv.slice(2), io = {}) {
  return runTool(LABEL, work, argv, io);
}

startIfDirect(import.meta, main, LABEL);
