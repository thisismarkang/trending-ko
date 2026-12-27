// 영상 만들기의 몸통: 구간마다 준비물이 있는지 살피고, 구간 조각을 만들고, 이어 붙여 한 파일로 냅니다.
// 순서: (1) 구간마다 "깨끗한 조각"(자막·고지 없는 화면 + 해설 소리)을 work 폴더에 만듭니다.
//       (2) 조각을 이어 붙이면서 자막과 고지를 입혀 최종 파일을 냅니다.
// 세로 60초 영상은 (1)의 조각을 다시 써서 만듭니다(cut-short.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { VideoError } from './cli.mjs';
import { clipPath, findNarrationAudio, findPlaceholders, findStill, segLabel, shortPath } from './project.mjs';
import { clipPlaySeconds, computeTimeline, displayWidth, wrapLines } from './timing.mjs';
import { drawText, ffColor, ffmpeg, hasFfmpeg, loudnormFilter, measureLoudness, probe } from './ff.mjs';

/** 화면 여백 색(짙은 남색), 글자 화면 바탕(진한 강조색), 옅은 강조색 — 사이트와 같은 남색 한 계열만 씁니다. */
export const COLOR = { margin: '#151A22', card: '#1C2A86', accent: '#DDE2F8', white: '#FFFFFF' };

/** drawtext 로 그릴 때 한글 한 글자가 차지하는 너비는 글자 크기의 1.1배쯤입니다(맑은 고딕 굵게, 실제로 재 본 값). */
const DRAW_UNIT = 1.1;

function even(n) {
  return Math.max(2, Math.round(n / 2) * 2);
}

function writeFile(p, text) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text, 'utf8');
}

/**
 * 구간마다 준비물(녹화, 그림, 음성)이 있는지 살핍니다.
 * 돌려주는 값: [{ id, seg, clipFile, clipInfo, stillFile, audioFile, audioSeconds, missing: [한국어 설명], placeholders: [남은 자리 표시] }]
 */
export async function gatherStatus(project, paths) {
  const canProbe = hasFfmpeg();
  const items = [];
  for (const seg of project.segments) {
    const item = { id: seg.id, seg, clipFile: null, clipInfo: null, stillFile: null, audioFile: null, audioSeconds: null, missing: [], placeholders: [] };
    if (seg.kind === 'clip') {
      const p = clipPath(paths, seg);
      if (!fs.existsSync(p)) {
        item.missing.push(`녹화 파일이 없습니다 → ${shortPath(p)}`);
      } else if (canProbe) {
        const info = await probe(p);
        if (!info?.hasVideo || !info.duration) item.missing.push(`녹화 파일을 읽지 못했습니다(영상 파일이 맞는지 확인해 주세요) → ${shortPath(p)}`);
        else if (seg.clip.start >= info.duration) item.missing.push(`녹화 파일 길이(${info.duration.toFixed(1)}초)보다 시작 초(${seg.clip.start})가 뒤에 있습니다 → ${shortPath(p)}`);
        else {
          item.clipFile = p;
          item.clipInfo = info;
        }
      } else {
        item.clipFile = p;
      }
    } else if (seg.kind === 'still') {
      const p = findStill(paths, seg);
      if (p) item.stillFile = p;
      else item.missing.push(`그림 파일이 없습니다 → ${shortPath(path.join(paths.dir, seg.still))}`);
    }
    if (seg.narration) {
      const a = findNarrationAudio(paths, seg.id);
      if (!a) {
        item.missing.push(`음성 파일이 없습니다 → ${shortPath(path.join(paths.narrationDir, `${seg.id}.wav`))} (mp3, m4a 도 됩니다)`);
      } else if (canProbe) {
        const info = await probe(a);
        if (!info?.hasAudio || !(info.duration > 0)) item.missing.push(`음성 파일을 읽지 못했습니다(소리 파일이 맞는지 확인해 주세요) → ${shortPath(a)}`);
        else {
          item.audioFile = a;
          item.audioSeconds = info.duration;
        }
      } else {
        item.audioFile = a;
      }
    }
    const texts = [seg.narration, ...(seg.captions ?? []), seg.card?.title ?? '', ...(seg.card?.lines ?? [])];
    item.placeholders = [...new Set(texts.flatMap((t) => findPlaceholders(t)))];
    items.push(item);
  }
  return items;
}

/** 살펴본 결과로 구간별 시작·끝을 정합니다. 녹화가 아직 없어도 적어 둔 시작·끝 초가 있으면 그 길이를 씁니다. */
export function timelineFromStatus(project, status) {
  const audioSeconds = {};
  const clipSeconds = {};
  for (const it of status) {
    if (it.audioSeconds) audioSeconds[it.id] = it.audioSeconds;
    if (it.seg.kind === 'clip') {
      const len = clipPlaySeconds(it.seg.clip, it.clipInfo?.duration ?? null);
      if (len) clipSeconds[it.id] = len;
    }
  }
  return computeTimeline(project, { audioSeconds, clipSeconds });
}

/** 빠진 것과 남은 자리 표시를 사람이 읽을 줄 목록으로 */
export function describeProblems(status) {
  const lines = [];
  for (const it of status) {
    for (const m of it.missing) lines.push(`${segLabel(it.seg)}: ${m}`);
    if (it.placeholders.length > 0) lines.push(`${segLabel(it.seg)}: 아직 채우지 않은 자리가 있습니다 → ${it.placeholders.join(', ')}`);
  }
  return lines;
}

/** 녹화 조각과 해설 길이가 많이 다를 때 알려 줄 말 */
export function fitNotes(project, status, timeline) {
  const notes = [];
  const byId = new Map(timeline.segments.map((t) => [t.id, t]));
  for (const it of status) {
    if (it.seg.kind !== 'clip' || !it.clipInfo) continue;
    const t = byId.get(it.id);
    const play = clipPlaySeconds(it.seg.clip, it.clipInfo.duration);
    if (!t || !play) continue;
    const diff = play - t.duration;
    if (diff > 0.5) notes.push(`${segLabel(it.seg)}: 녹화 조각(${play.toFixed(1)}초)이 구간(${t.duration.toFixed(1)}초)보다 길어 뒤 ${diff.toFixed(1)}초를 자릅니다. 다 보여 주려면 hold 를 늘려 주세요.`);
    else if (diff < -0.5) notes.push(`${segLabel(it.seg)}: 녹화 조각(${play.toFixed(1)}초)이 구간(${t.duration.toFixed(1)}초)보다 짧아 마지막 화면을 ${(-diff).toFixed(1)}초 멈춰 둡니다.`);
    if (it.seg.clip.end !== null && it.seg.clip.end > it.clipInfo.duration + 0.05) notes.push(`${segLabel(it.seg)}: 끝 초(${it.seg.clip.end})가 녹화 파일 길이(${it.clipInfo.duration.toFixed(1)}초)보다 뒤라서 파일 끝까지만 씁니다.`);
  }
  return notes;
}

/**
 * 글자 화면(card)을 그리는 필터들을 만듭니다. 제목은 굵게 크게, 나머지 줄은 보통 굵기로 그 아래에 둡니다.
 * 글이 화면을 넘치면 전체를 조금씩 줄입니다. 글은 작업 폴더에 파일로 써 둡니다.
 */
export function cardFilters({ width: W, height: H, title, lines, workDir, key }) {
  const left = Math.round(W * 0.08);
  const usable = W * 0.84;
  let layout = null;
  for (let scale = 1; scale > 0.45; scale *= 0.9) {
    const titleSize = Math.round(H * 0.085 * scale);
    const bodySize = Math.round(H * 0.048 * scale);
    const titleLines = title ? wrapLines(title, usable / (titleSize * DRAW_UNIT)) : [];
    const bodyLines = lines.flatMap((l) => wrapLines(l, usable / (bodySize * DRAW_UNIT)));
    const height = titleLines.length * titleSize * 1.35 + (titleLines.length && bodyLines.length ? H * 0.05 : 0) + bodyLines.length * bodySize * 1.6;
    layout = { titleSize, bodySize, titleLines, bodyLines, height };
    if (height <= H * 0.76) break;
  }
  const filters = [`drawbox=x=0:y=0:w=${Math.max(4, Math.round(W * 0.0125))}:h=${H}:color=${ffColor(COLOR.accent)}:t=fill`];
  let y = Math.max(H * 0.1, (H - layout.height) / 2);
  let n = 0;
  const put = (text, size, bold, color) => {
    const file = `t-${key}-${n++}.txt`;
    writeFile(path.join(workDir, file), text);
    filters.push(drawText({ textFile: file, bold, size, color, x: left, y: Math.round(y) }));
  };
  for (const l of layout.titleLines) {
    put(l, layout.titleSize, true, COLOR.white);
    y += layout.titleSize * 1.35;
  }
  if (layout.titleLines.length && layout.bodyLines.length) y += H * 0.05;
  for (const l of layout.bodyLines) {
    put(l, layout.bodySize, false, COLOR.accent);
    y += layout.bodySize * 1.6;
  }
  return filters;
}

/**
 * 구간 하나의 "깨끗한 조각"을 만듭니다(자막·고지 없음).
 * - 녹화: 시작~끝을 잘라 화면 크기에 맞추고, 구간보다 짧으면 마지막 화면을 멈춰 늘리고 길면 자릅니다.
 * - 그림: 구간 길이만큼 보여 줍니다.
 * - 글자 화면, 또는 미리보기에서 빠진 것: 색 화면에 글자를 그립니다.
 * - 소리: 해설 음성을 음량을 맞춰 얹습니다. 음성이 없으면(미리보기) 무음입니다.
 * 돌려주는 값: 만들어진 파일 경로
 */
export async function renderSegment({ project, item, timing, workDir, draft }) {
  const seg = item.seg;
  const { width: W, height: H } = project.size;
  const fps = project.fps;
  const D = Number(timing.duration.toFixed(4));
  const key = seg.id;
  const outFile = path.join(workDir, `seg-${key}.mkv`);
  const fit = `scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=${ffColor(COLOR.margin)},setsar=1`;

  const inputs = [];
  let video;
  if (seg.kind === 'clip' && item.clipFile) {
    const fileSeconds = item.clipInfo?.duration ?? null;
    const end = seg.clip.end === null ? fileSeconds : fileSeconds === null ? seg.clip.end : Math.min(seg.clip.end, fileSeconds);
    inputs.push('-ss', String(seg.clip.start));
    if (end !== null) inputs.push('-t', String(Number((end - seg.clip.start).toFixed(4))));
    inputs.push('-i', item.clipFile);
    video = `[0:v]setpts=(PTS-STARTPTS)/${seg.clip.speed},fps=${fps},${fit},tpad=stop_mode=clone:stop_duration=${D},trim=duration=${D},setpts=PTS-STARTPTS`;
  } else if (seg.kind === 'still' && item.stillFile) {
    inputs.push('-loop', '1', '-framerate', String(fps), '-i', item.stillFile);
    video = `[0:v]${fit},trim=duration=${D},setpts=PTS-STARTPTS`;
  } else {
    // 글자 화면이거나, 미리보기에서 녹화·그림이 아직 없는 구간입니다.
    let title;
    let lines;
    if (seg.kind === 'card') {
      title = seg.card.title;
      lines = seg.card.lines;
    } else {
      title = `${segLabel(seg)}`;
      lines = [`(미리보기) 아직 없는 것: ${seg.kind === 'clip' ? `녹화 ${seg.clip.file}` : `그림 ${seg.still}`}`];
      if (seg.note) lines.push(`녹화할 때 할 일: ${seg.note}`);
    }
    inputs.push('-f', 'lavfi', '-i', `color=c=${ffColor(seg.kind === 'card' ? COLOR.card : COLOR.margin)}:s=${W}x${H}:r=${fps}:d=${D}`);
    video = `[0:v]${cardFilters({ width: W, height: H, title, lines, workDir, key }).join(',')}`;
  }
  for (const m of seg.masks) {
    video += `,drawbox=x=${m.x}:y=${m.y}:w=${m.w}:h=${m.h}:color=${ffColor(m.color)}:t=fill`;
  }
  video += ',format=yuv420p[v]';

  let audio;
  if (item.audioFile) {
    inputs.push('-i', item.audioFile);
    const measured = await measureLoudness(item.audioFile, project.audio.loudness);
    const norm = loudnormFilter(project.audio.loudness, measured);
    const delay = Math.round(project.pace.before * 1000);
    audio = `[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo${norm ? `,${norm},aresample=48000` : ''},adelay=${delay}:all=1,apad=whole_dur=${D},atrim=duration=${D}[a]`;
  } else {
    inputs.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
    audio = `[1:a]atrim=duration=${D}[a]`;
  }

  const script = `fc-${key}.txt`;
  writeFile(path.join(workDir, script), `${video};${audio}\n`);
  await ffmpeg(
    [
      ...inputs,
      '-/filter_complex', script,
      '-map', '[v]', '-map', '[a]',
      '-t', String(D),
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', draft ? '30' : '14', '-pix_fmt', 'yuv420p',
      '-r', String(fps), '-g', String(fps),
      '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2',
      outFile,
    ],
    { cwd: workDir, what: `${segLabel(seg)} 조각 만들기` },
  );
  return outFile;
}

/** 이어 붙일 조각 목록 파일을 씁니다(작업 폴더 안의 이름만 적습니다). */
function writeConcatList(workDir, name, ids) {
  for (const id of ids) {
    if (!fs.existsSync(path.join(workDir, `seg-${id}.mkv`))) {
      throw new VideoError(`구간 ${id} 의 조각 파일이 없습니다. 먼저 assemble.mjs 로 영상을 한 번 만들어 주세요.`);
    }
  }
  writeFile(path.join(workDir, name), ids.map((id) => `file 'seg-${id}.mkv'`).join('\n') + '\n');
}

/** 고지에 쓸 짧은 글(화면 구석에 계속 떠 있는 표시) */
export function badgeText(project) {
  if (project.notice.badgeText) return project.notice.badgeText;
  return project.voice.mode === 'tts' ? '비공식 · AI 음성' : '비공식';
}

function encodeArgs({ fps, draft }) {
  return [
    '-c:v', 'libx264', '-preset', draft ? 'ultrafast' : 'medium', '-crf', draft ? '30' : '20', '-pix_fmt', 'yuv420p',
    '-r', String(fps), '-g', String(fps * 2),
    '-c:a', 'aac', '-b:a', draft ? '96k' : '192k', '-ar', '48000', '-ac', '2',
    '-movflags', '+faststart',
  ];
}

/**
 * 가로 영상의 마지막 단계: 조각을 이어 붙이고 자막(ASS)과 고지를 입혀 mp4(H.264 + AAC)로 냅니다.
 * - 처음 notice.seconds 초 동안: 왼쪽 위에 "비공식" 글과 (음성 합성이면) "AI 음성" 글.
 * - 그 뒤로 끝까지: 오른쪽 위에 작은 표시(notice.badge 가 false 면 없음).
 * - 미리보기(draft)에는 "미리보기" 글을 위 가운데에 계속 띄웁니다.
 */
export async function finishLong({ project, timeline, workDir, assText, outFile, draft }) {
  const { width: W, height: H } = project.size;
  writeConcatList(workDir, 'list-long.txt', timeline.segments.map((t) => t.id));
  writeFile(path.join(workDir, 'subs-long.ass'), assText);

  const filters = ['ass=subs-long.ass'];
  const S = project.notice.seconds;
  const noteSize = Math.round(H * 0.03);
  const startLines = [project.notice.unofficial, project.voice.mode === 'tts' ? project.notice.aiVoice : ''].filter(Boolean);
  if (S > 0) {
    startLines.forEach((text, i) => {
      const file = `n-long-${i}.txt`;
      writeFile(path.join(workDir, file), text);
      filters.push(
        drawText({ textFile: file, size: noteSize, x: Math.round(W * 0.03), y: Math.round(H * 0.05 + i * noteSize * 2.1), box: { color: COLOR.margin, alpha: 0.8 }, enable: `lt(t,${S})` }),
      );
    });
  }
  if (project.notice.badge) {
    writeFile(path.join(workDir, 'n-long-badge.txt'), badgeText(project));
    const size = Math.round(H * 0.024);
    filters.push(
      drawText({ textFile: 'n-long-badge.txt', size, x: `w-text_w-${Math.round(W * 0.02)}`, y: Math.round(H * 0.028), box: { color: COLOR.margin, alpha: 0.55 }, enable: S > 0 ? `gte(t,${S})` : null }),
    );
  }
  if (draft) {
    writeFile(path.join(workDir, 'n-long-draft.txt'), '미리보기 (올리는 파일이 아닙니다)');
    filters.push(drawText({ textFile: 'n-long-draft.txt', size: noteSize, x: '(w-text_w)/2', y: Math.round(H * 0.012), box: { color: COLOR.card, alpha: 0.85 } }));
  }
  writeFile(path.join(workDir, 'fc-long.txt'), `[0:v]${filters.join(',')}[v]\n`);

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  await ffmpeg(
    ['-f', 'concat', '-safe', '0', '-i', 'list-long.txt', '-/filter_complex', 'fc-long.txt', '-map', '[v]', '-map', '0:a', '-t', String(Number(timeline.total.toFixed(4))), ...encodeArgs({ fps: project.fps, draft }), outFile],
    { cwd: workDir, what: '이어 붙이기' },
  );
  return outFile;
}

/**
 * 세로 영상의 화면 배치를 정합니다.
 * 가로 화면의 가운데(focusX 로 좌우 조정)를 잘라 세로 화면 가운데쯤에 놓고, 위 여백에는 제목을, 아래 여백에는 자막을 둡니다.
 */
export function shortLayout(project) {
  const { width: W, height: H } = project.size;
  const { width: SW, height: SH, crop } = project.short;
  let cw = even(H * crop.aspect);
  let ch = H;
  if (cw > W) {
    cw = W;
    ch = even(W / crop.aspect);
  }
  const cx = Math.min(W - cw, Math.max(0, Math.round(((W - cw) * crop.focusX) / 2) * 2));
  const cy = Math.round((H - ch) / 4) * 2;
  const vw = SW;
  const vh = Math.min(SH, even((SW * ch) / cw));
  const top = Math.round(((SH - vh) * 0.42) / 2) * 2;
  return {
    crop: { w: cw, h: ch, x: cx, y: cy },
    view: { w: vw, h: vh, top },
    subtitleTop: top + vh + Math.round(SH * 0.02),
    fontSize: Math.round(SW * 0.058),
  };
}

/**
 * 세로 영상의 마지막 단계: 고른 조각을 이어 붙이고, 가운데를 잘라 세로 화면에 놓고, 제목·자막·고지를 입힙니다.
 */
export async function finishShort({ project, ids, total, workDir, assText, outFile, draft }) {
  const { width: SW, height: SH } = project.short;
  const lay = shortLayout(project);
  writeConcatList(workDir, 'list-short.txt', ids);
  writeFile(path.join(workDir, 'subs-short.ass'), assText);

  const filters = [
    `crop=${lay.crop.w}:${lay.crop.h}:${lay.crop.x}:${lay.crop.y}`,
    `scale=${lay.view.w}:${lay.view.h}:flags=lanczos`,
    `pad=${SW}:${SH}:0:${lay.view.top}:color=${ffColor(COLOR.margin)}`,
    'setsar=1',
    'ass=subs-short.ass',
  ];

  // 위 여백의 제목: 한 줄씩 가운데에 그립니다. 줄이 길면 글자를 줄입니다.
  const titleLines = (project.short.title.length > 0 ? project.short.title : [project.title]).flatMap((l) => wrapLines(l, 13)).slice(0, 3);
  const widest = Math.max(...titleLines.map((l) => displayWidth(l)), 1);
  const noteSize = Math.round(SW * 0.032);
  const areaTop = SH * 0.03 + noteSize * 2.2;
  const areaHeight = Math.max(lay.view.top - areaTop - SH * 0.01, 40);
  const titleSize = Math.max(16, Math.floor(Math.min(SW * 0.075, (SW * 0.88) / (widest * DRAW_UNIT), areaHeight / (titleLines.length * 1.3))));
  const blockHeight = titleLines.length * titleSize * 1.3;
  let y = areaTop + Math.max(0, (areaHeight - blockHeight) / 2);
  titleLines.forEach((text, i) => {
    const file = `n-short-title-${i}.txt`;
    writeFile(path.join(workDir, file), text);
    filters.push(drawText({ textFile: file, bold: true, size: titleSize, x: '(w-text_w)/2', y: Math.round(y) }));
    y += titleSize * 1.3;
  });

  // 맨 위의 고지: 세로 영상에서는 처음부터 끝까지 떠 있습니다.
  const noteText = [project.notice.unofficial, project.voice.mode === 'tts' ? project.notice.aiVoice : ''].filter(Boolean).join(' · ');
  const noteFit = Math.max(12, Math.floor(Math.min(noteSize, (SW * 0.92) / (displayWidth(noteText) * DRAW_UNIT))));
  writeFile(path.join(workDir, 'n-short-note.txt'), noteText);
  filters.push(drawText({ textFile: 'n-short-note.txt', size: noteFit, color: COLOR.accent, x: '(w-text_w)/2', y: Math.round(SH * 0.03) }));
  if (draft) {
    writeFile(path.join(workDir, 'n-short-draft.txt'), '미리보기 (올리는 파일이 아닙니다)');
    filters.push(drawText({ textFile: 'n-short-draft.txt', size: noteSize, x: '(w-text_w)/2', y: Math.round(lay.view.top + SH * 0.01), box: { color: COLOR.card, alpha: 0.85 } }));
  }
  writeFile(path.join(workDir, 'fc-short.txt'), `[0:v]${filters.join(',')}[v]\n`);

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  await ffmpeg(
    ['-f', 'concat', '-safe', '0', '-i', 'list-short.txt', '-/filter_complex', 'fc-short.txt', '-map', '[v]', '-map', '0:a', '-t', String(Number(total.toFixed(4))), ...encodeArgs({ fps: project.fps, draft }), outFile],
    { cwd: workDir, what: '세로 영상 만들기' },
  );
  return outFile;
}
