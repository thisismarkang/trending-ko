// 길이 계산: 읽는 데 걸리는 시간 어림, 구간별 시작·끝, 자막을 화면에 맞게 나누기.
// 여기 있는 함수는 파일도 ffmpeg 도 쓰지 않습니다(계산만 합니다).
import { DEFAULTS } from './project.mjs';

/** 소리 내어 읽을 때의 "음절 수" 어림. 한글 1, 숫자 1, 영어는 글자당 0.4 */
export function speechUnits(text) {
  let units = 0;
  for (const ch of String(text ?? '')) {
    const c = ch.codePointAt(0);
    if (c >= 0xac00 && c <= 0xd7a3) units += 1;
    else if (c >= 0x30 && c <= 0x39) units += 1;
    else if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)) units += 0.4;
    else if (c >= 0x3040 && c <= 0x9fff) units += 1;
  }
  return units;
}

/** 쉼표와 문장 끝에서 쉬는 시간 어림(초). 숫자 속 쉼표(7,322)는 세지 않습니다. */
export function pauseSeconds(text) {
  const t = String(text ?? '').replace(/(\d)[,.](?=\d)/g, '$1');
  const commas = (t.match(/[,，、:;]/g) ?? []).length;
  const ends = (t.match(/[.!?。…]+(?=\s|$)/g) ?? []).length;
  return commas * 0.25 + ends * 0.45;
}

/** 글을 읽는 데 걸릴 시간 어림(초). 음성 파일이 아직 없을 때만 씁니다. */
export function estimateSpeechSeconds(text, charsPerSecond = DEFAULTS.charsPerSecond) {
  const units = speechUnits(text);
  if (units === 0) return 0;
  return units / charsPerSecond + pauseSeconds(text);
}

function roundUpToFrame(seconds, fps) {
  return Math.ceil(seconds * fps - 1e-6) / fps;
}

/**
 * 구간별 시작·끝을 정합니다.
 * - 읽을 글이 있는 구간: 앞 쉼 + 음성 길이 + 뒤 쉼 + hold. 음성 파일 길이(audioSeconds[id])가 있으면 그것을, 없으면 글자 수로 어림합니다.
 * - 읽을 글이 없는 구간: 녹화는 녹화 조각 길이(clipSeconds[id]), 그림·글자 화면은 seconds(기본 4초).
 * 돌려주는 값: { total, segments: [{ id, index, start, end, duration, voiceStart, voiceEnd, voiceSeconds, voiceSource }] }
 *   voiceSource: 'audio'(음성 파일 길이) | 'estimate'(글자 수 어림) | 'none'(읽을 글 없음)
 */
export function computeTimeline(project, { audioSeconds = {}, clipSeconds = {} } = {}) {
  const fps = project.fps;
  const { before, after } = project.pace;
  let cursor = 0;
  const segments = project.segments.map((seg) => {
    let voiceSeconds = 0;
    let voiceSource = 'none';
    let duration;
    if (seg.narration) {
      const measured = audioSeconds[seg.id];
      if (typeof measured === 'number' && measured > 0) {
        voiceSeconds = measured;
        voiceSource = 'audio';
      } else {
        voiceSeconds = estimateSpeechSeconds(seg.narration, project.voice.charsPerSecond);
        voiceSource = 'estimate';
      }
      duration = before + voiceSeconds + after + seg.hold;
    } else if (seg.kind === 'clip') {
      const clip = clipSeconds[seg.id];
      duration = (typeof clip === 'number' && clip > 0 ? clip : (seg.seconds ?? DEFAULTS.silentSeconds)) + seg.hold;
    } else {
      duration = (seg.seconds ?? DEFAULTS.silentSeconds) + seg.hold;
    }
    duration = roundUpToFrame(Math.max(duration, 1), fps);
    const start = cursor;
    const end = start + duration;
    cursor = end;
    return {
      id: seg.id,
      index: seg.index,
      start,
      end,
      duration,
      voiceStart: voiceSource === 'none' ? start : start + before,
      voiceEnd: voiceSource === 'none' ? end : start + before + voiceSeconds,
      voiceSeconds,
      voiceSource,
    };
  });
  return { total: cursor, segments };
}

/** 녹화 조각이 화면에 나오는 길이(초). 끝 초가 없으면 파일 길이를 씁니다. 모르면 null. */
export function clipPlaySeconds(clip, fileSeconds) {
  const end = clip.end ?? (typeof fileSeconds === 'number' ? fileSeconds : null);
  if (end === null) return null;
  const capped = typeof fileSeconds === 'number' ? Math.min(end, fileSeconds) : end;
  const len = capped - clip.start;
  return len > 0 ? len / clip.speed : null;
}

// ---------- 자막 나누기 ----------

/** 화면에서 차지하는 너비 어림. 한글 한 글자를 1로 봅니다. */
export function displayWidth(text) {
  let w = 0;
  for (const ch of String(text ?? '')) {
    const c = ch.codePointAt(0);
    // 한글·한자·가나·전각 글자는 네모 한 칸을 다 씁니다.
    const wide =
      (c >= 0x1100 && c <= 0x11ff) ||
      (c >= 0x2e80 && c <= 0xa4cf) ||
      (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xff00 && c <= 0xff60);
    if (ch === ' ') w += 0.3;
    else if (wide) w += 1;
    else if ((c >= 0x41 && c <= 0x5a) || c === 0x6d || c === 0x77) w += 0.7; // 대문자와 m, w
    else if (c >= 0x21 && c <= 0x2f) w += 0.35; // 문장 부호
    else w += 0.55;
  }
  return w;
}

/** 너무 긴 낱말(주소 등)을 너비에 맞게 글자 단위로 끊습니다. */
function hardBreak(word, maxWidth) {
  const parts = [];
  let cur = '';
  for (const ch of word) {
    if (cur && displayWidth(cur + ch) > maxWidth) {
      parts.push(cur);
      cur = ch;
    } else {
      cur += ch;
    }
  }
  if (cur) parts.push(cur);
  return parts;
}

/** 낱말을 차례로 담다가 limit 너비를 넘으면 다음 조각으로 넘깁니다. */
function fillWords(words, limit) {
  const out = [];
  let cur = [];
  for (const w of words) {
    const next = [...cur, w].join(' ');
    if (cur.length > 0 && displayWidth(next) > limit) {
      out.push(cur.join(' '));
      cur = [w];
    } else {
      cur.push(w);
    }
  }
  if (cur.length > 0) out.push(cur.join(' '));
  return out;
}

/**
 * 낱말 목록을 여러 조각으로 나눕니다. 한 조각의 너비가 maxWidth 를 넘지 않게 합니다.
 * balance 가 true 면 조각 길이를 비슷하게 맞추고(자막용), false 면 한 조각을 꽉 채운 뒤 넘깁니다(글자 화면용).
 */
function packWords(words, maxWidth, balance = true) {
  if (!balance) return fillWords(words, maxWidth);
  const total = displayWidth(words.join(' '));
  const pieces = Math.max(1, Math.ceil(total / maxWidth));
  const even = fillWords(words, Math.min(maxWidth, (total / pieces) * 1.12));
  // 고르게 나누다 넘친 조각이 있으면 꽉 채우는 방식으로 다시 나눕니다.
  return even.some((p) => displayWidth(p) > maxWidth) ? fillWords(words, maxWidth) : even;
}

function toWords(text, maxWidth) {
  return String(text ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((w) => (displayWidth(w) > maxWidth ? hardBreak(w, maxWidth) : [w]));
}

/** 글을 문장 단위로 나눕니다(마침표·물음표·느낌표 뒤에 빈칸이 올 때). */
export function splitSentences(text) {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?。…])\s+/)
    .filter(Boolean);
}

/**
 * 한 줄 너비(maxLineWidth)에 맞춰 줄을 나눕니다. 돌려주는 값: 줄 목록
 * balance: true(기본)면 줄 길이를 비슷하게, false 면 한 줄을 꽉 채운 뒤 다음 줄로 넘깁니다.
 */
export function wrapLines(text, maxLineWidth, { balance = true } = {}) {
  const words = toWords(text, maxLineWidth);
  if (words.length === 0) return [];
  return packWords(words, maxLineWidth, balance);
}

/**
 * 자막 글을 "한 번에 화면에 뜨는 덩어리"로 나눕니다. 한 덩어리는 maxLines 줄을 넘지 않습니다.
 * 돌려주는 값: [{ text: '첫 줄\n둘째 줄', units }]  (units 는 읽는 길이 어림 — 시간 나누기에 씁니다)
 */
export function splitForScreen(entries, { maxLineWidth = 24, maxLines = 2 } = {}) {
  const chunks = [];
  for (const entry of entries) {
    const words = toWords(entry, maxLineWidth);
    if (words.length === 0) continue;
    // 조금 여유를 두고(0.92) 나눠야 줄 바꿈 뒤에도 줄 수를 넘지 않습니다.
    const pieces = packWords(words, maxLineWidth * maxLines * 0.92);
    for (const piece of pieces) {
      let lines = wrapLines(piece, maxLineWidth);
      while (lines.length > maxLines) {
        // 드물게 넘치면 넘친 줄을 다음 덩어리로 넘깁니다.
        chunks.push({ text: lines.slice(0, maxLines).join('\n'), units: Math.max(speechUnits(lines.slice(0, maxLines).join(' ')), 1) });
        lines = lines.slice(maxLines);
      }
      chunks.push({ text: lines.join('\n'), units: Math.max(speechUnits(piece), 1) });
    }
  }
  return chunks;
}

/**
 * 자막 시간표를 만듭니다. 구간의 해설이 나오는 동안(voiceStart~voiceEnd) 자막 덩어리를 읽는 길이에 비례해 나눠 놓습니다.
 * captions 가 없으면 읽을 글을 문장 단위로 나눠 자막으로 씁니다. captions 가 빈 목록이면 그 구간은 자막이 없습니다.
 * 돌려주는 값: [{ start, end, text, segmentId }]  (초 단위, 전체 영상 기준)
 */
export function buildCues(project, timeline, { maxLineWidth = 24, maxLines = 2, minSeconds = 1.0 } = {}) {
  const cues = [];
  const byId = new Map(timeline.segments.map((t) => [t.id, t]));
  for (const seg of project.segments) {
    const t = byId.get(seg.id);
    if (!t) continue;
    const entries = seg.captions ?? splitSentences(seg.narration);
    const chunks = splitForScreen(entries, { maxLineWidth, maxLines });
    if (chunks.length === 0) continue;
    // 해설이 있으면 해설 구간에, 없으면 구간 전체에(앞뒤 0.2초 여유) 자막을 둡니다.
    const from = t.voiceSource === 'none' ? t.start + Math.min(0.2, t.duration / 4) : t.voiceStart;
    const to = t.voiceSource === 'none' ? t.end - Math.min(0.2, t.duration / 4) : Math.min(t.end, t.voiceEnd + 0.25);
    const span = Math.max(to - from, 0.1);
    // 너무 짧게 스치는 자막이 없도록 최소 길이를 먼저 주고, 남는 시간을 읽는 길이에 비례해 나눕니다.
    const floor = Math.min(minSeconds, span / chunks.length);
    const spare = span - floor * chunks.length;
    const totalUnits = chunks.reduce((n, c) => n + c.units, 0);
    let cursor = from;
    chunks.forEach((c, i) => {
      const len = floor + spare * (c.units / totalUnits);
      const end = i === chunks.length - 1 ? to : cursor + len;
      cues.push({ start: cursor, end, text: c.text, segmentId: seg.id });
      cursor = end;
    });
  }
  return cues;
}
