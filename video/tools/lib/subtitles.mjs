// 자막 파일 글자 만들기: SRT(유튜브에 올리는 자막)와 ASS(영상 화면에 입히는 자막).
// 여기 있는 함수는 파일을 쓰지 않습니다. 글자만 만들어 돌려줍니다.

function toMs(seconds) {
  return Math.max(0, Math.round(seconds * 1000));
}

/** 시간이 겹치거나 뒤집히지 않게 다듬습니다(밀리초 단위). */
function normalize(cues) {
  const out = [];
  let prevEnd = 0;
  for (const c of cues) {
    const text = String(c.text ?? '').trim();
    if (!text) continue;
    let start = Math.max(toMs(c.start), prevEnd);
    let end = Math.max(toMs(c.end), start + 100);
    out.push({ start, end, text });
    prevEnd = end;
  }
  return out;
}

function srtTime(ms) {
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  const two = (n) => String(n).padStart(2, '0');
  return `${two(h)}:${two(m)}:${two(s)},${String(r).padStart(3, '0')}`;
}

/** SRT 글자를 만듭니다. 유튜브 스튜디오의 자막 올리기에 그대로 씁니다. */
export function toSrt(cues) {
  const blocks = normalize(cues).map((c, i) => {
    // 빈 줄은 자막 한 칸의 끝으로 읽히므로 없앱니다. "-->" 는 시간 줄로 오해받지 않게 바꿉니다.
    const text = c.text
      .split('\n')
      .map((l) => l.trim().replace(/-->/g, '→'))
      .filter(Boolean)
      .join('\n');
    return `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${text}\n`;
  });
  return blocks.join('\n');
}

function assTime(ms) {
  const cs = Math.round(ms / 10);
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const r = cs % 100;
  const two = (n) => String(n).padStart(2, '0');
  return `${h}:${two(m)}:${two(s)}.${two(r)}`;
}

/** ASS 에서 특별한 뜻을 가진 글자({ } \)를 비슷한 전각 글자로 바꿔 글자 그대로 보이게 합니다. */
function assText(text) {
  return String(text)
    .replace(/\\/g, '＼')
    .replace(/\{/g, '｛')
    .replace(/\}/g, '｝')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\\N');
}

/** "#RRGGBB" 와 투명도(0 불투명 ~ 255 투명)를 ASS 색 글자(&HAABBGGRR)로 */
function assColor(hex, alpha = 0) {
  const r = hex.slice(1, 3);
  const g = hex.slice(3, 5);
  const b = hex.slice(5, 7);
  return `&H${alpha.toString(16).padStart(2, '0')}${b}${g}${r}`.toUpperCase();
}

/**
 * 화면 크기에 맞는 자막 꾸밈을 정합니다.
 * - 가로 영상: 화면 아래 가운데.
 * - 세로 영상(top 을 줌): 화면 위에서 top 점 내려온 곳부터 아래로.
 */
export function subtitleStyle({ width, height, fontName = 'Malgun Gothic', top = null, fontSize = null }) {
  const size = fontSize ?? Math.round(height * 0.052);
  return {
    width,
    height,
    fontName,
    fontSize: size,
    alignment: top === null ? 2 : 8, // 2 아래 가운데, 8 위 가운데
    marginV: top === null ? Math.round(height * 0.06) : top,
    marginH: Math.round(width * 0.06),
    padding: Math.round(size * 0.28),
  };
}

/**
 * 자막 한 줄에 들어갈 글자 수(한글 기준)를 정합니다.
 * 화면에 입힌 ASS 글자는 한 글자가 글자 크기의 0.8배쯤을 차지합니다(맑은 고딕, 실제로 재 본 값).
 * 읽기 편하도록 넓은 화면에서도 24자를 넘기지 않습니다.
 */
export function lineWidthFor(style) {
  return Math.max(6, Math.min(24, Math.floor((style.width * 0.86) / (style.fontSize * 0.8))));
}

/**
 * ASS 글자를 만듭니다. ffmpeg 의 ass 필터가 이 파일을 읽어 영상에 자막을 입힙니다.
 * 흰 글자 + 얇은 어두운 테두리 + 반투명 남색 바탕 상자(밝은 화면 위에서도 읽히게).
 */
export function toAss(cues, style) {
  const s = style;
  const head = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${s.width}`,
    `PlayResY: ${s.height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    // BorderStyle 4: 자막 전체에 바탕 상자 하나(BackColour), Shadow 값이 상자 안쪽 여백이 됩니다.
    `Style: Default,${s.fontName},${s.fontSize},${assColor('#FFFFFF')},${assColor('#FFFFFF')},${assColor('#151A22')},${assColor('#151A22', 0x38)},-1,0,0,0,100,100,0,0,4,${Math.max(1, Math.round(s.fontSize / 28))},${s.padding},${s.alignment},${s.marginH},${s.marginH},${s.marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  const lines = normalize(cues).map((c) => `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Default,,0,0,0,,${assText(c.text)}`);
  return [...head, ...lines, ''].join('\n');
}
