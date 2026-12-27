// 자막 파일을 만듭니다: SRT(유튜브에 올리는 자막)와 ASS(영상 화면에 입히는 자막).
// 쓰는 법: node video/tools/build-subtitles.mjs <프로젝트 이름> [--out=결과 폴더] [--raw=녹화 폴더]
// 결과:   video/out/<이름>/subtitles.srt, video/out/<이름>/subtitles.ass
// 구간 길이는 음성 파일이 있으면 그 길이(ffprobe)에 맞추고, 없으면 글자 수로 어림합니다.
import fs from 'node:fs';
import path from 'node:path';
import { humanSeconds, runTool, startIfDirect } from './lib/cli.mjs';
import { loadProject, resolveProject, shortPath } from './lib/project.mjs';
import { buildCues } from './lib/timing.mjs';
import { lineWidthFor, subtitleStyle, toAss, toSrt } from './lib/subtitles.mjs';
import { gatherStatus, timelineFromStatus } from './lib/render.mjs';
import { koreanFont } from './lib/ff.mjs';

const LABEL = '자막 만들기';

/** 글꼴 이름. 맑은 고딕 파일이 없는 PC에서도 자막 파일은 만들 수 있게, 못 찾으면 이름만 씁니다. */
function fontName() {
  try {
    return koreanFont().name;
  } catch {
    return 'Malgun Gothic';
  }
}

/**
 * 가로 영상용 자막을 만들어 결과 폴더에 씁니다.
 * 돌려주는 값: { cues, srtFile, assFile, assText }
 */
export function writeSubtitles(project, paths, timeline) {
  const style = subtitleStyle({ width: project.size.width, height: project.size.height, fontName: fontName() });
  const cues = buildCues(project, timeline, { maxLineWidth: lineWidthFor(style), maxLines: 2 });
  const assText = toAss(cues, style);
  const srtFile = path.join(paths.outDir, 'subtitles.srt');
  const assFile = path.join(paths.outDir, 'subtitles.ass');
  fs.mkdirSync(paths.outDir, { recursive: true });
  fs.writeFileSync(srtFile, toSrt(cues), 'utf8');
  fs.writeFileSync(assFile, assText, 'utf8');
  return { cues, srtFile, assFile, assText };
}

async function work(args, { out }) {
  const paths = resolveProject(args._[0], { raw: args.raw, out: args.out });
  const project = loadProject(paths);
  const status = await gatherStatus(project, paths);
  const timeline = timelineFromStatus(project, status);
  const { cues, srtFile } = writeSubtitles(project, paths, timeline);

  const measured = timeline.segments.filter((t) => t.voiceSource === 'audio').length;
  const guessed = timeline.segments.filter((t) => t.voiceSource === 'estimate').length;
  const summary = `자막 ${cues.length}줄을 만들었습니다(전체 길이 ${humanSeconds(timeline.total)}). 위치: ${shortPath(path.dirname(srtFile))} 의 subtitles.srt, subtitles.ass`;
  out(summary);
  out(`길이 기준: 음성 파일에 맞춘 구간 ${measured}개, 글자 수로 어림한 구간 ${guessed}개.`);
  if (guessed > 0) out('참고: 어림한 구간은 음성 파일을 넣은 뒤 다시 만들어야 시간이 맞습니다.');
  return summary;
}

/** 돌려주는 값: { ok, summary } */
export async function main(argv = process.argv.slice(2), io = {}) {
  return runTool(LABEL, work, argv, io);
}

startIfDirect(import.meta, main, LABEL);
