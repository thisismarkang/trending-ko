// ffmpeg·ffprobe 를 부르는 도우미. 이 PC에 깔려 있는 ffmpeg(PATH)를 그대로 씁니다.
// 필터 글자는 파일에 써서 넘기고(-/filter_complex), 글자와 자막도 파일로 넘겨 한글·따옴표 문제를 피합니다.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { VideoError } from './cli.mjs';

let ffmpegChecked = null;

/** ffmpeg 와 ffprobe 를 쓸 수 있는지(한 번만 확인) */
export function hasFfmpeg() {
  if (ffmpegChecked === null) {
    const ok = (cmd) => {
      try {
        return spawnSync(cmd, ['-version'], { windowsHide: true, stdio: 'ignore' }).status === 0;
      } catch {
        return false;
      }
    };
    ffmpegChecked = ok('ffmpeg') && ok('ffprobe');
  }
  return ffmpegChecked;
}

export function requireFfmpeg() {
  if (!hasFfmpeg()) {
    throw new VideoError('ffmpeg 를 찾지 못했습니다. 이 PC에 ffmpeg 가 깔려 있고 PATH 에 들어 있는지 확인해 주세요(검은 창에서 "ffmpeg -version").');
  }
}

/** 프로그램을 실행하고 끝날 때까지 기다립니다. 돌려주는 값: { code, stdout, stderr } */
export function run(cmd, args, { cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [];
    const err = [];
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') }));
  });
}

/** ffmpeg 를 실행합니다. 실패하면 ffmpeg 가 남긴 마지막 몇 줄을 붙여 한국어로 알려 줍니다. */
export async function ffmpeg(args, { cwd, what = '영상 처리' } = {}) {
  const r = await run('ffmpeg', ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', ...args], { cwd });
  if (r.code !== 0) {
    const tail = r.stderr.trim().split(/\r?\n/).slice(-6).join('\n');
    throw new VideoError(`${what} 중에 ffmpeg 가 멈췄습니다.\n${tail}`);
  }
  return r;
}

/**
 * 파일 정보를 읽습니다(ffprobe).
 * 돌려주는 값: { duration, hasVideo, hasAudio, width, height, videoCodec, audioCodec, fps } — 못 읽으면 null
 */
export async function probe(file) {
  const r = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  if (r.code !== 0) return null;
  let info;
  try {
    info = JSON.parse(r.stdout);
  } catch {
    return null;
  }
  const streams = info.streams ?? [];
  const v = streams.find((s) => s.codec_type === 'video');
  const a = streams.find((s) => s.codec_type === 'audio');
  const duration = Number(info.format?.duration);
  let fps = null;
  if (v?.avg_frame_rate && /^\d+\/\d+$/.test(v.avg_frame_rate)) {
    const [n, d] = v.avg_frame_rate.split('/').map(Number);
    if (d > 0) fps = n / d;
  }
  return {
    duration: Number.isFinite(duration) ? duration : null,
    hasVideo: Boolean(v),
    hasAudio: Boolean(a),
    width: v?.width ?? null,
    height: v?.height ?? null,
    videoCodec: v?.codec_name ?? null,
    audioCodec: a?.codec_name ?? null,
    fps,
  };
}

/**
 * 음성 파일의 음량을 잽니다(loudnorm 1차 측정).
 * 돌려주는 값: { i, tp, lra, thresh, offset } — 소리가 없거나 못 재면 null
 */
export async function measureLoudness(file, target) {
  const r = await run('ffmpeg', ['-hide_banner', '-nostdin', '-i', file, '-vn', '-af', `loudnorm=I=${target}:TP=-1.5:LRA=11:print_format=json`, '-f', 'null', '-']);
  if (r.code !== 0) return null;
  const m = r.stderr.match(/\{[^{}]*"input_i"[^{}]*\}/s);
  if (!m) return null;
  let j;
  try {
    j = JSON.parse(m[0]);
  } catch {
    return null;
  }
  const v = {
    i: Number(j.input_i),
    tp: Number(j.input_tp),
    lra: Number(j.input_lra),
    thresh: Number(j.input_thresh),
    offset: Number(j.target_offset),
  };
  // 소리가 없으면 "-inf" 가 나옵니다. 그럴 때는 음량을 맞추지 않습니다.
  if (!Object.values(v).every(Number.isFinite) || v.i < -60) return null;
  return v;
}

/** 측정값으로 음량을 고르게 맞추는 필터 글자(loudnorm 2차) */
export function loudnormFilter(target, measured) {
  if (!measured) return null;
  return `loudnorm=I=${target}:TP=-1.5:LRA=11:measured_I=${measured.i}:measured_TP=${measured.tp}:measured_LRA=${measured.lra}:measured_thresh=${measured.thresh}:offset=${measured.offset}:linear=true`;
}

/** 평균 음량(dB)을 잽니다. 소리가 아예 없으면 -91 근처나 null 이 나옵니다. */
export async function meanVolume(file) {
  const r = await run('ffmpeg', ['-hide_banner', '-nostdin', '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-']);
  const m = r.stderr.match(/mean_volume:\s*(-?[\d.]+|-inf)\s*dB/);
  if (!m || m[1] === '-inf') return null;
  return Number(m[1]);
}

/** 필터 안에 넣을 파일 경로: 역슬래시를 슬래시로, 드라이브 글자의 쌍점을 피하게 하고 작은따옴표로 감쌉니다. */
export function filterPath(p) {
  return `'${String(p).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "'\\''")}'`;
}

/** "#RRGGBB" 를 ffmpeg 색 글자(0xRRGGBB)로 */
export function ffColor(hex, alpha = null) {
  const c = `0x${hex.slice(1).toUpperCase()}`;
  return alpha === null ? c : `${c}@${alpha}`;
}

let fontCache = null;

/**
 * 한글 글꼴 파일을 찾습니다. Windows 의 맑은 고딕(보통·굵게)을 씁니다.
 * 돌려주는 값: { name, regular, bold }
 */
export function koreanFont() {
  if (fontCache) return fontCache;
  const winFonts = path.join(process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows', 'Fonts');
  const regular = path.join(winFonts, 'malgun.ttf');
  const bold = path.join(winFonts, 'malgunbd.ttf');
  if (!fs.existsSync(regular)) {
    throw new VideoError(`맑은 고딕 글꼴 파일을 찾지 못했습니다: ${regular}. 이 도구는 Windows 에서 쓰도록 만들었습니다.`);
  }
  fontCache = { name: 'Malgun Gothic', regular, bold: fs.existsSync(bold) ? bold : regular };
  return fontCache;
}

/**
 * 글자 한 줄을 그리는 drawtext 필터 글자를 만듭니다.
 * 글은 작업 폴더의 파일(textFile, 상대 경로)에서 읽고, % 같은 글자가 명령으로 읽히지 않게 expansion=none 을 둡니다.
 */
export function drawText({ textFile, bold = false, size, color = '#FFFFFF', x, y, box = null, enable = null }) {
  const font = koreanFont();
  const parts = [
    `fontfile=${filterPath(bold ? font.bold : font.regular)}`,
    `textfile=${filterPath(textFile)}`,
    'expansion=none',
    `fontsize=${Math.round(size)}`,
    `fontcolor=${ffColor(color)}`,
    `x=${x}`,
    `y=${y}`,
    'y_align=font', // 줄마다 글자 모양이 달라도 줄 높이가 흔들리지 않게 글꼴 기준으로 맞춥니다.
  ];
  if (box) parts.push('box=1', `boxcolor=${ffColor(box.color, box.alpha ?? 0.8)}`, `boxborderw=${Math.round(box.pad ?? size * 0.35)}`);
  if (enable) parts.push(`enable='${enable}'`);
  return `drawtext=${parts.join(':')}`;
}
