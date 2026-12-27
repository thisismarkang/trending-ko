// 썸네일(1280x720 PNG)을 만듭니다. 남색 바탕에 큰 글자 2~3줄, 위에 작은 딱지, 아래에 채널 이름.
// 쓰는 법: node video/tools/thumbnail.mjs <프로젝트 이름> [--lines="첫 줄|둘째 줄"] [--label=딱지 글] [--footer=아래 글] [--image=바탕 그림] [--name=thumbnail-2]
//   글은 project.json 의 thumbnail(label, lines, footer)에서 읽고, 옵션을 주면 옵션이 먼저입니다.
//   --image 를 주면 그 그림(예: 녹화 화면에서 뽑은 한 장)을 바탕에 어둡게 깔고 그 위에 글자를 씁니다.
// 결과: video/out/<이름>/thumbnail.png
//
// 그리는 방법: ffmpeg 의 drawbox(네모)와 drawtext(글자)로 직접 그립니다.
//   2026-12-27 에 이 PC의 ffmpeg 9.1 로 SVG 그림을 PNG 로 바꿔 보았으나 되지 않았습니다
//   ("Decoding requested, but no decoder found for: svg" — SVG 를 읽는 부품이 빠진 빌드입니다).
// 다른 회사의 로고는 넣지 않습니다. 글자만 씁니다.
import fs from 'node:fs';
import path from 'node:path';
import { runTool, startIfDirect, VideoError } from './lib/cli.mjs';
import { loadProject, resolveProject, shortPath } from './lib/project.mjs';
import { drawText, ffColor, ffmpeg, koreanFont, probe, requireFfmpeg } from './lib/ff.mjs';
import { displayWidth, wrapLines } from './lib/timing.mjs';
import { COLOR } from './lib/render.mjs';

const LABEL = '썸네일 만들기';
const W = 1280;
const H = 720;
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,30}$/;
/** drawtext 로 그릴 때 한글 한 글자의 너비는 글자 크기의 1.1배쯤입니다(맑은 고딕 굵게, 실제로 재 본 값). */
const DRAW_UNIT = 1.1;

/** 큰 글자의 크기를 정합니다. 가장 긴 줄이 가로에 들어가고, 모든 줄이 세로에 들어가게 합니다. */
export function fitLines(lines, { maxWidth = 1090, maxHeight = 400, maxSize = 150 } = {}) {
  const size = (ls) => {
    const widest = Math.max(...ls.map((l) => displayWidth(l)), 1);
    return Math.floor(Math.min(maxSize, maxWidth / (widest * DRAW_UNIT), maxHeight / (ls.length * 1.25)));
  };
  let ls = lines;
  let s = size(ls);
  if (s < 64) {
    // 한 줄이 너무 길면 12자쯤에서 줄을 나눠 글자를 키웁니다(네 줄까지만).
    ls = lines.flatMap((l) => wrapLines(l, 12)).slice(0, 4);
    s = size(ls);
  }
  return { lines: ls, size: Math.max(s, 28) };
}

async function work(args, { out }) {
  const paths = resolveProject(args._[0], { raw: args.raw, out: args.out });
  const project = loadProject(paths);
  requireFfmpeg();
  koreanFont();

  const label = typeof args.label === 'string' ? args.label.trim() : project.thumbnail.label;
  const footer = typeof args.footer === 'string' ? args.footer.trim() : project.thumbnail.footer;
  const given = typeof args.lines === 'string' ? args.lines.split('|').map((s) => s.trim()).filter(Boolean) : project.thumbnail.lines;
  const rawLines = given.length > 0 ? given : [project.title];
  const name = typeof args.name === 'string' ? args.name : 'thumbnail';
  if (!NAME_PATTERN.test(name)) throw new VideoError('--name 은 영어·숫자·-·_ 만 쓴 짧은 이름이어야 합니다(예: thumbnail-2).');

  let image = null;
  if (typeof args.image === 'string') {
    image = path.resolve(args.image);
    if (!fs.existsSync(image)) throw new VideoError(`바탕 그림을 찾지 못했습니다: ${args.image}`);
  }

  const workDir = path.join(paths.outDir, 'work-thumbnail');
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });
  let n = 0;
  const textFile = (text) => {
    const file = `th-${n++}.txt`;
    fs.writeFileSync(path.join(workDir, file), text, 'utf8');
    return file;
  };

  const filters = [];
  // 바탕 그림이 있으면 화면을 꽉 채우게 맞춘 뒤 짙은 남색을 덮어 글자가 읽히게 합니다.
  if (image) filters.push(`scale=${W}:${H}:force_original_aspect_ratio=increase`, `crop=${W}:${H}`, `drawbox=x=0:y=0:w=${W}:h=${H}:color=${ffColor(COLOR.margin, 0.74)}:t=fill`);
  filters.push(`drawbox=x=0:y=0:w=18:h=${H}:color=${ffColor(COLOR.accent)}:t=fill`);

  const left = 84;
  let top = 64;
  if (label) {
    const size = 38;
    filters.push(drawText({ textFile: textFile(label), bold: true, size, color: COLOR.card, x: left + 14, y: top + 14, box: { color: COLOR.accent, alpha: 1, pad: 14 } }));
    top += size + 28 + 36;
  }
  const bottom = footer ? H - 96 : H - 56;
  const fit = fitLines(rawLines, { maxHeight: bottom - top - 16 });
  const block = fit.lines.length * fit.size * 1.25;
  let y = top + Math.max(0, (bottom - top - block) / 2);
  for (const l of fit.lines) {
    filters.push(drawText({ textFile: textFile(l), bold: true, size: fit.size, color: COLOR.white, x: left, y: Math.round(y) }));
    y += fit.size * 1.25;
  }
  if (footer) filters.push(drawText({ textFile: textFile(footer), size: 32, color: COLOR.accent, x: left, y: H - 78 }));

  fs.writeFileSync(path.join(workDir, 'fc.txt'), `[0:v]${filters.join(',')}[v]\n`, 'utf8');
  const outFile = path.join(paths.outDir, `${name}.png`);
  const input = image ? ['-i', image] : ['-f', 'lavfi', '-i', `color=c=${ffColor(COLOR.card)}:s=${W}x${H}:d=1`];
  await ffmpeg([...input, '-/filter_complex', 'fc.txt', '-map', '[v]', '-frames:v', '1', '-update', '1', outFile], { cwd: workDir, what: '썸네일 그리기' });
  fs.rmSync(workDir, { recursive: true, force: true });

  const info = await probe(outFile);
  if (info?.width !== W || info?.height !== H) throw new VideoError(`만든 썸네일의 크기가 ${W}x${H} 가 아닙니다: ${shortPath(outFile)}`);
  const summary = `썸네일을 만들었습니다(${W}x${H}). 글: ${fit.lines.join(' / ')}. 파일: ${shortPath(outFile)}`;
  out(summary);
  return summary;
}

/** 돌려주는 값: { ok, summary } */
export async function main(argv = process.argv.slice(2), io = {}) {
  return runTool(LABEL, work, argv, io);
}

startIfDirect(import.meta, main, LABEL);
