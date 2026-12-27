// 영상 프로젝트(project.json)를 읽고, 모양을 확인하고, 파일 위치를 정합니다.
// 프로젝트 폴더: video/projects/<이름>/project.json
// 녹화 원본:    video/raw/<이름>/        (저장소에 올리지 않음)
// 결과물:       video/out/<이름>/        (저장소에 올리지 않음. 읽을 글·음성·자막·영상이 여기 모입니다)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VideoError } from './cli.mjs';

/** video/ 폴더 */
export const VIDEO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** 음성 파일로 받아 주는 확장자(앞에 있는 것부터 찾습니다) */
export const AUDIO_EXTS = ['wav', 'mp3', 'm4a', 'flac', 'ogg', 'opus', 'aac', 'wma'];

/** 아직 채우지 않은 자리 표시. 이 표시가 남아 있으면 최종 영상을 만들지 않습니다. */
const PLACEHOLDER = /\[(?:확인 필요|직접 채울 곳)[^\]]*\]/g;

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,30}$/;
const COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

export const DEFAULTS = {
  size: { width: 1920, height: 1080 },
  short: { width: 1080, height: 1920, maxSeconds: 60 },
  fps: 30,
  charsPerSecond: 5.5,
  pace: { before: 0.3, after: 0.5 },
  loudness: -16,
  noticeSeconds: 8,
  silentSeconds: 4,
};

/** 글 안에 남아 있는 "[확인 필요: …]", "[직접 채울 곳: …]" 표시를 찾습니다. */
export function findPlaceholders(text) {
  return String(text ?? '').match(PLACEHOLDER) ?? [];
}

/**
 * 프로젝트 이름이나 폴더를 받아 관련 폴더를 정합니다.
 * raw·out 을 따로 주면 그 폴더를 씁니다(시험용, 또는 다른 드라이브에 녹화를 둘 때).
 */
export function resolveProject(arg, { raw, out, root = VIDEO_ROOT } = {}) {
  if (!arg || typeof arg !== 'string') {
    throw new VideoError('어느 프로젝트인지 적어 주세요. 예: node video/tools/assemble.mjs 001-linkedin-skills');
  }
  const asDir = path.resolve(arg);
  const inProjects = path.join(root, 'projects', arg);
  let dir = null;
  if (fs.existsSync(path.join(asDir, 'project.json'))) dir = asDir;
  else if (fs.existsSync(path.join(inProjects, 'project.json'))) dir = inProjects;
  if (!dir) {
    throw new VideoError(`프로젝트를 찾지 못했습니다: ${arg} (video/projects/${arg}/project.json 이 있어야 합니다)`);
  }
  const name = path.basename(dir);
  const insideRoot = path.resolve(dir, '..') === path.join(root, 'projects');
  const rawDir = raw ? path.resolve(raw) : insideRoot ? path.join(root, 'raw', name) : path.join(dir, 'raw');
  const outDir = out ? path.resolve(out) : insideRoot ? path.join(root, 'out', name) : path.join(dir, 'out');
  return {
    name,
    dir,
    file: path.join(dir, 'project.json'),
    rawDir,
    outDir,
    narrationDir: path.join(outDir, 'narration'),
  };
}

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function num(v, fallback) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** "1:1", "4:3" 같은 글자나 숫자를 가로÷세로 값으로 */
function parseAspect(v) {
  if (typeof v === 'number' && v > 0) return v;
  const m = /^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/.exec(String(v ?? ''));
  if (!m || Number(m[2]) === 0) return null;
  return Number(m[1]) / Number(m[2]);
}

function isSafeRelative(p) {
  if (typeof p !== 'string' || p.trim() === '') return false;
  if (path.isAbsolute(p) || /^[A-Za-z]:/.test(p)) return false;
  return !p.split(/[\\/]+/).includes('..');
}

function checkSize(v, fallback, label, problems) {
  const size = { width: num(v?.width, fallback.width), height: num(v?.height, fallback.height) };
  for (const k of ['width', 'height']) {
    if (!Number.isInteger(size[k]) || size[k] < 64 || size[k] > 4096 || size[k] % 2 !== 0) {
      problems.push(`${label}의 ${k === 'width' ? '가로' : '세로'} 크기는 64~4096 사이의 짝수여야 합니다.`);
    }
  }
  return size;
}

function stringList(v) {
  if (typeof v === 'string') return v.split('\n').map((s) => s.trim()).filter(Boolean);
  if (Array.isArray(v)) return v.filter((s) => typeof s === 'string').map((s) => s.trim()).filter(Boolean);
  return [];
}

/**
 * project.json 의 모양을 확인하고 빠진 값을 기본값으로 채웁니다.
 * 잘못된 곳이 있으면 모두 모아 한 번에 알려 줍니다(VideoError).
 */
export function validateProject(raw) {
  const problems = [];
  if (!isObject(raw)) throw new VideoError('project.json 은 { } 로 감싼 모양이어야 합니다.');

  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (!title) problems.push('title(제목)이 비어 있습니다.');

  const size = checkSize(raw.size, DEFAULTS.size, 'size(가로 영상)', problems);
  const shortSize = checkSize(raw.short, DEFAULTS.short, 'short(세로 영상)', problems);
  const fps = num(raw.fps, DEFAULTS.fps);
  if (!Number.isInteger(fps) || fps < 10 || fps > 60) problems.push('fps(1초에 그림 몇 장)는 10~60 사이의 정수여야 합니다.');

  const voiceMode = raw.voice?.mode ?? 'tts';
  if (voiceMode !== 'tts' && voiceMode !== 'own') {
    problems.push('voice.mode(음성 방식)는 "tts"(음성 합성) 또는 "own"(직접 녹음)이어야 합니다.');
  }
  const charsPerSecond = num(raw.voice?.charsPerSecond, DEFAULTS.charsPerSecond);
  if (charsPerSecond < 2 || charsPerSecond > 12) problems.push('voice.charsPerSecond(1초에 읽는 글자 수)는 2~12 사이여야 합니다.');

  const pace = {
    before: num(raw.pace?.before, DEFAULTS.pace.before),
    after: num(raw.pace?.after, DEFAULTS.pace.after),
  };
  if (pace.before < 0 || pace.before > 5 || pace.after < 0 || pace.after > 5) problems.push('pace.before, pace.after(해설 앞뒤 쉬는 초)는 0~5 사이여야 합니다.');

  const loudness = num(raw.audio?.loudness, DEFAULTS.loudness);
  if (loudness < -30 || loudness > -8) problems.push('audio.loudness(목표 음량)는 -30~-8 사이여야 합니다.');

  const notice = {
    unofficial: typeof raw.notice?.unofficial === 'string' ? raw.notice.unofficial.trim() : '',
    aiVoice: typeof raw.notice?.aiVoice === 'string' ? raw.notice.aiVoice.trim() : '',
    seconds: num(raw.notice?.seconds, DEFAULTS.noticeSeconds),
    badge: raw.notice?.badge !== false,
    badgeText: typeof raw.notice?.badgeText === 'string' ? raw.notice.badgeText.trim() : '',
  };
  if (!notice.unofficial) problems.push('notice.unofficial("비공식" 고지 글)이 비어 있습니다. 영상 안에 꼭 들어가야 합니다.');
  if (voiceMode === 'tts' && !notice.aiVoice) problems.push('voice.mode 가 "tts" 이면 notice.aiVoice("AI 음성" 고지 글)를 적어야 합니다.');
  if (notice.seconds < 0 || notice.seconds > 60) problems.push('notice.seconds(처음에 고지를 보여 주는 초)는 0~60 사이여야 합니다.');

  const segmentsIn = Array.isArray(raw.segments) ? raw.segments : [];
  if (segmentsIn.length === 0) problems.push('segments(구간 목록)가 비어 있습니다.');
  const seen = new Set();
  const segments = segmentsIn.map((s, i) => {
    const where = `구간 ${i + 1}번째`;
    if (!isObject(s)) {
      problems.push(`${where}: { } 로 감싼 모양이어야 합니다.`);
      return null;
    }
    const id = typeof s.id === 'string' ? s.id : '';
    if (!ID_PATTERN.test(id)) problems.push(`${where}: id 는 영어·숫자·-·_ 만 쓴 짧은 이름이어야 합니다(예: "01"). 지금 값: ${JSON.stringify(s.id ?? null).slice(0, 40)}`);
    else if (seen.has(id.toLowerCase())) problems.push(`${where}: id "${id}" 가 두 번 나옵니다.`);
    seen.add(id.toLowerCase());
    const tag = ID_PATTERN.test(id) ? `구간 ${id}` : where;

    const kinds = ['clip', 'still', 'card'].filter((k) => s[k] !== undefined && s[k] !== null);
    if (kinds.length !== 1) problems.push(`${tag}: clip(녹화), still(그림), card(글자 화면) 가운데 꼭 하나만 적어야 합니다.`);
    const kind = kinds[0] ?? 'card';

    let clip = null;
    let still = null;
    let card = null;
    if (kind === 'clip') {
      const c = isObject(s.clip) ? s.clip : {};
      clip = { file: c.file, start: num(c.start, 0), end: c.end === undefined || c.end === null ? null : c.end, speed: num(c.speed, 1) };
      if (!isSafeRelative(clip.file)) problems.push(`${tag}: clip.file 은 녹화 폴더 안의 파일 이름이어야 합니다(예: "07.mp4"). 드라이브 글자나 ".." 는 쓸 수 없습니다.`);
      if (clip.start < 0) problems.push(`${tag}: clip.start(시작 초)는 0 이상이어야 합니다.`);
      if (clip.end !== null && (typeof clip.end !== 'number' || !(clip.end > clip.start))) problems.push(`${tag}: clip.end(끝 초)는 시작 초보다 커야 합니다.`);
      if (!(clip.speed >= 0.25 && clip.speed <= 8)) problems.push(`${tag}: clip.speed(빠르기)는 0.25~8 사이여야 합니다.`);
    } else if (kind === 'still') {
      still = s.still;
      if (!isSafeRelative(still)) problems.push(`${tag}: still 은 프로젝트 폴더나 녹화 폴더 안의 그림 파일 이름이어야 합니다(예: "stills/01.png").`);
    } else {
      const c = isObject(s.card) ? s.card : {};
      card = { title: typeof c.title === 'string' ? c.title.trim() : '', lines: stringList(c.lines) };
      if (kinds.length === 1 && !card.title && card.lines.length === 0) problems.push(`${tag}: card 에 title 이나 lines 가운데 하나는 있어야 합니다.`);
    }

    const narration = typeof s.narration === 'string' ? s.narration.replace(/\s+/g, ' ').trim() : '';
    if (s.narration !== undefined && typeof s.narration !== 'string') problems.push(`${tag}: narration(읽을 글)은 글자여야 합니다.`);
    let captions = null;
    if (s.captions !== undefined && s.captions !== null) {
      if (!Array.isArray(s.captions) || s.captions.some((c) => typeof c !== 'string')) problems.push(`${tag}: captions(자막)는 ["첫 줄", "둘째 줄"] 처럼 글자 목록이어야 합니다.`);
      else captions = s.captions.map((c) => c.replace(/\s+/g, ' ').trim()).filter(Boolean);
    }

    const hold = num(s.hold, 0);
    if (hold < 0 || hold > 600) problems.push(`${tag}: hold(해설 뒤에 화면을 더 보여 줄 초)는 0~600 사이여야 합니다.`);
    const seconds = s.seconds === undefined || s.seconds === null ? null : s.seconds;
    if (seconds !== null && !(typeof seconds === 'number' && seconds > 0 && seconds <= 600)) problems.push(`${tag}: seconds(보여 줄 초)는 0보다 크고 600 이하여야 합니다.`);

    const masks = [];
    if (s.masks !== undefined && s.masks !== null) {
      if (!Array.isArray(s.masks)) problems.push(`${tag}: masks(가릴 곳)는 목록이어야 합니다.`);
      else {
        for (const m of s.masks) {
          const ok = isObject(m) && ['x', 'y', 'w', 'h'].every((k) => Number.isInteger(m[k]) && m[k] >= 0) && m.w > 0 && m.h > 0;
          const color = m?.color ?? '#151A22';
          if (!ok || !COLOR_PATTERN.test(color)) problems.push(`${tag}: masks 의 한 칸은 { "x": 0, "y": 0, "w": 300, "h": 200, "color": "#FFFFFF" } 모양이어야 합니다(화면 점 단위의 정수).`);
          else masks.push({ x: m.x, y: m.y, w: m.w, h: m.h, color });
        }
      }
    }

    return {
      id,
      index: i + 1,
      title: typeof s.title === 'string' ? s.title.trim() : '',
      chapter: typeof s.chapter === 'string' ? s.chapter.trim() : '',
      kind,
      clip,
      still,
      card,
      narration,
      captions,
      note: typeof s.note === 'string' ? s.note.trim() : '',
      hold,
      seconds,
      masks,
    };
  });

  const ids = new Set(segments.filter(Boolean).map((s) => s.id));
  const shortSegments = Array.isArray(raw.short?.segments) ? raw.short.segments.filter((x) => typeof x === 'string') : [];
  for (const id of shortSegments) if (!ids.has(id)) problems.push(`short.segments 에 적힌 "${id}" 구간이 segments 에 없습니다.`);
  const aspect = raw.short?.crop?.aspect === undefined ? 1 : parseAspect(raw.short.crop.aspect);
  if (!aspect || aspect < 0.5 || aspect > 16 / 9 + 0.001) problems.push('short.crop.aspect(세로 영상에 넣을 화면의 가로:세로)는 "1:1", "4:3", "16:9" 같은 모양이어야 합니다.');
  const focusX = num(raw.short?.crop?.focusX, 0.5);
  if (focusX < 0 || focusX > 1) problems.push('short.crop.focusX(가로로 어디를 볼지)는 0(왼쪽)~1(오른쪽) 사이여야 합니다.');
  const maxSeconds = num(raw.short?.maxSeconds, DEFAULTS.short.maxSeconds);
  if (maxSeconds <= 0 || maxSeconds > 180) problems.push('short.maxSeconds(세로 영상 최대 길이)는 0보다 크고 180 이하여야 합니다.');

  if (problems.length > 0) {
    throw new VideoError(`project.json 에 고칠 곳이 ${problems.length}군데 있습니다.\n- ${problems.join('\n- ')}`);
  }

  return {
    title,
    size,
    fps,
    voice: { mode: voiceMode, charsPerSecond },
    pace,
    audio: { loudness },
    notice,
    short: {
      width: shortSize.width,
      height: shortSize.height,
      maxSeconds,
      segments: shortSegments,
      title: stringList(raw.short?.title),
      crop: { aspect, focusX },
    },
    thumbnail: {
      label: typeof raw.thumbnail?.label === 'string' ? raw.thumbnail.label.trim() : '',
      lines: stringList(raw.thumbnail?.lines),
      footer: typeof raw.thumbnail?.footer === 'string' ? raw.thumbnail.footer.trim() : '',
    },
    segments,
  };
}

/** project.json 을 읽어 확인된 프로젝트를 돌려줍니다. */
export function loadProject(paths) {
  let text;
  try {
    text = fs.readFileSync(paths.file, 'utf8');
  } catch {
    throw new VideoError(`project.json 을 읽지 못했습니다: ${paths.file}`);
  }
  let raw;
  try {
    raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch (e) {
    throw new VideoError(`project.json 의 모양이 깨져 있습니다(쉼표나 따옴표를 확인해 주세요): ${e.message}`);
  }
  return validateProject(raw);
}

/** 구간의 음성 파일을 찾습니다(narration/<id>.wav 등). 없으면 null. */
export function findNarrationAudio(paths, id) {
  for (const ext of AUDIO_EXTS) {
    const p = path.join(paths.narrationDir, `${id}.${ext}`);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/** 구간의 녹화 파일 위치(있든 없든) */
export function clipPath(paths, seg) {
  return path.join(paths.rawDir, seg.clip.file);
}

/** 구간의 그림 파일을 찾습니다. 프로젝트 폴더를 먼저 보고, 없으면 녹화 폴더를 봅니다. 없으면 null. */
export function findStill(paths, seg) {
  for (const base of [paths.dir, paths.rawDir]) {
    const p = path.join(base, seg.still);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/** 화면에 보여 줄 구간 이름: "구간 05 (설치 화면 열기)" */
export function segLabel(seg) {
  return seg.title ? `구간 ${seg.id} (${seg.title})` : `구간 ${seg.id}`;
}

/** 프로젝트 폴더 기준의 짧은 경로(출력용). 저장소 밖 경로는 그대로 둡니다. */
export function shortPath(p) {
  const rel = path.relative(path.resolve(VIDEO_ROOT, '..'), p);
  return rel.startsWith('..') || path.isAbsolute(rel) ? p : rel.split(path.sep).join('/');
}
