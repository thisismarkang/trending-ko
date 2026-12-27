// 영상 도구 시험(계산과 파일 쓰기). ffmpeg 를 쓰지 않고, 임시 폴더(os.tmpdir 아래)만 씁니다.
// 돌리는 법: node --test "video/tools/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clock, humanSeconds, parseArgs } from './lib/cli.mjs';
import { findPlaceholders, resolveProject, validateProject, VIDEO_ROOT } from './lib/project.mjs';
import { buildCues, clipPlaySeconds, computeTimeline, displayWidth, estimateSpeechSeconds, pauseSeconds, speechUnits, splitForScreen, splitSentences, wrapLines } from './lib/timing.mjs';
import { lineWidthFor, subtitleStyle, toAss, toSrt } from './lib/subtitles.mjs';
import { filterPath } from './lib/ff.mjs';
import { shortLayout } from './lib/render.mjs';
import { fitLines } from './thumbnail.mjs';
import { main as exportNarration } from './export-narration.mjs';
import { main as buildSubtitles } from './build-subtitles.mjs';
import { main as assemble } from './assemble.mjs';

/** 가장 작은 올바른 프로젝트. 시험마다 필요한 칸만 바꿔 씁니다. */
function baseProject(extra = {}) {
  return {
    title: '시험 영상',
    voice: { mode: 'tts' },
    notice: { unofficial: '비공식 개인 채널입니다', aiVoice: '해설은 AI 음성입니다' },
    segments: [
      { id: '01', title: '여는 말', card: { title: '제목', lines: ['한 줄'] }, narration: '오늘은 주소 한 줄로 도우미를 더해 봅니다. 준비물은 유료 요금제입니다.' },
      { id: '02', title: '녹화', clip: { file: '02.mp4', start: 1, end: 5 }, narration: '화면 왼쪽에서 메뉴를 누릅니다.' },
      { id: '03', title: '말 없는 녹화', clip: { file: '03.mp4', start: 0, end: 6, speed: 2 } },
      { id: '04', title: '그림', still: 'stills/a.png', seconds: 2.5 },
    ],
    ...extra,
  };
}

/** 임시 폴더에 프로젝트를 만들고, 시험이 끝나면 지웁니다. */
function tempProject(t, project) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'video-tools-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'demo');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(project, null, 2), 'utf8');
  return { root, dir, out: path.join(dir, 'out'), narration: path.join(dir, 'out', 'narration') };
}

function capture() {
  const lines = [];
  return { lines, io: { out: (s) => lines.push(String(s)), err: (s) => lines.push(String(s)) } };
}

// ---------- 옵션과 표시 ----------

test('옵션 읽기: --draft 는 true, --out=폴더 는 글자, 나머지는 차례대로', () => {
  assert.deepEqual(parseArgs(['001', '--draft', '--out=C:/x', '--segments=02,03']), { _: ['001'], draft: true, out: 'C:/x', segments: '02,03' });
});

test('시간 표시: 사람이 읽는 길이와 챕터용 시각', () => {
  assert.equal(humanSeconds(59.4), '59초');
  assert.equal(humanSeconds(372), '6분 12초');
  assert.equal(humanSeconds(120), '2분');
  assert.equal(clock(0), '0:00');
  assert.equal(clock(75.9), '1:15');
  assert.equal(clock(3723), '1:02:03');
});

// ---------- project.json 확인 ----------

test('프로젝트 확인: 빠진 값은 기본값으로(가로 1920x1080, 세로 1080x1920, 30장, 60초)', () => {
  const p = validateProject(baseProject());
  assert.deepEqual(p.size, { width: 1920, height: 1080 });
  assert.equal(p.short.width, 1080);
  assert.equal(p.short.height, 1920);
  assert.equal(p.short.maxSeconds, 60);
  assert.equal(p.fps, 30);
  assert.equal(p.voice.mode, 'tts');
  assert.deepEqual(p.segments.map((s) => s.kind), ['card', 'clip', 'clip', 'still']);
  assert.deepEqual(p.segments.map((s) => s.index), [1, 2, 3, 4]);
  assert.equal(p.segments[1].clip.speed, 1);
  assert.equal(p.segments[2].captions, null);
});

test('프로젝트 확인: 고칠 곳을 모두 모아 한국어로 알려 줍니다', () => {
  const bad = baseProject({
    title: ' ',
    voice: { mode: 'robot' },
    notice: { unofficial: '' },
    segments: [
      { id: '01', card: { title: '가' }, clip: { file: 'a.mp4' } },
      { id: '01', still: 'a.png' },
      { id: '한글', card: { title: '가' } },
      { id: '04', clip: { file: '../밖.mp4', start: 3, end: 2 } },
      { id: '05', clip: { file: 'C:/Users/x/a.mp4' } },
      { id: '06', card: {} },
    ],
  });
  assert.throws(
    () => validateProject(bad),
    (e) => {
      for (const word of ['title', 'voice.mode', 'notice.unofficial', '꼭 하나만', '두 번', 'id 는', 'clip.file', 'clip.end', 'card 에']) {
        assert.ok(e.message.includes(word), `오류 글에 "${word}" 가 있어야 합니다:\n${e.message}`);
      }
      return true;
    },
  );
});

test('프로젝트 확인: 음성 합성이면 "AI 음성" 고지가 꼭 있어야 하고, 직접 녹음이면 없어도 됩니다', () => {
  assert.throws(() => validateProject(baseProject({ notice: { unofficial: '비공식' } })), /aiVoice/);
  const own = validateProject(baseProject({ voice: { mode: 'own' }, notice: { unofficial: '비공식' } }));
  assert.equal(own.voice.mode, 'own');
});

test('프로젝트 확인: 세로 영상에 쓸 구간은 실제로 있는 구간이어야 합니다', () => {
  assert.throws(() => validateProject(baseProject({ short: { segments: ['09'] } })), /"09"/);
  const p = validateProject(baseProject({ short: { segments: ['02'], title: '첫 줄\n둘째 줄', crop: { aspect: '4:3', focusX: 0.25 } } }));
  assert.deepEqual(p.short.title, ['첫 줄', '둘째 줄']);
  assert.ok(Math.abs(p.short.crop.aspect - 4 / 3) < 1e-9);
});

test('채우지 않은 자리 표시를 찾습니다', () => {
  assert.deepEqual(findPlaceholders('왼쪽에서 [확인 필요: 메뉴 이름]을 누르고 [직접 채울 곳: 써 본 느낌] 을 말합니다. [그냥 대괄호]'), ['[확인 필요: 메뉴 이름]', '[직접 채울 곳: 써 본 느낌]']);
  assert.deepEqual(findPlaceholders('다 채운 글'), []);
});

test('프로젝트 찾기: 없는 이름이면 한국어로 알려 줍니다', async () => {
  assert.throws(() => resolveProject('없는-프로젝트-xyz'), /찾지 못했습니다/);
  assert.throws(() => resolveProject(''), /어느 프로젝트/);
  const c = capture();
  const r = await assemble(['없는-프로젝트-xyz'], c.io);
  assert.equal(r.ok, false);
  assert.match(r.summary, /영상 합치기에 실패했습니다/);
});

test('프로젝트 찾기: video/projects 안의 프로젝트는 녹화를 video/raw, 결과를 video/out 에 둡니다', (t) => {
  const tmp = tempProject(t, baseProject());
  const outside = resolveProject(tmp.dir);
  assert.equal(outside.name, 'demo');
  assert.equal(outside.rawDir, path.join(tmp.dir, 'raw'));
  assert.equal(outside.outDir, path.join(tmp.dir, 'out'));
  // 가짜 video 폴더를 만들어 같은 규칙을 확인합니다(실제 폴더는 건드리지 않습니다).
  const root = path.join(tmp.root, 'video');
  fs.mkdirSync(path.join(root, 'projects', 'p1'), { recursive: true });
  fs.writeFileSync(path.join(root, 'projects', 'p1', 'project.json'), '{}', 'utf8');
  const inside = resolveProject('p1', { root });
  assert.equal(inside.rawDir, path.join(root, 'raw', 'p1'));
  assert.equal(inside.outDir, path.join(root, 'out', 'p1'));
  assert.equal(inside.narrationDir, path.join(root, 'out', 'p1', 'narration'));
  assert.equal(path.basename(VIDEO_ROOT), 'video');
});

// ---------- 길이 어림과 시간표 ----------

test('읽는 길이 어림: 한글 1, 숫자 1, 영어는 글자당 0.4, 쉼표와 문장 끝에서 쉽니다', () => {
  assert.equal(speechUnits('가나다'), 3);
  assert.equal(speechUnits('12개'), 3);
  assert.ok(Math.abs(speechUnits('Claude') - 2.4) < 1e-9);
  assert.equal(speechUnits('!?., '), 0);
  assert.ok(Math.abs(pauseSeconds('하나, 둘. 셋!') - (0.25 + 0.45 * 2)) < 1e-9);
  assert.equal(pauseSeconds('별 7,322개'), 0, '숫자 속 쉼표는 쉬는 곳이 아닙니다');
  assert.equal(estimateSpeechSeconds(''), 0);
  const eleven = estimateSpeechSeconds('가나다라마바사아자차카', 5.5);
  assert.ok(Math.abs(eleven - 2) < 1e-9);
  assert.ok(estimateSpeechSeconds('가나다라마바사아자차카.', 5.5) > eleven);
});

test('시간표: 음성 길이가 있으면 그것을, 없으면 어림을 쓰고, 구간이 차례로 이어집니다', () => {
  const p = validateProject(baseProject({ fps: 30, pace: { before: 0.3, after: 0.5 } }));
  const tl = computeTimeline(p, { audioSeconds: { '01': 4 }, clipSeconds: { '03': 3 } });
  const [a, b, c, d] = tl.segments;
  assert.equal(a.voiceSource, 'audio');
  assert.ok(Math.abs(a.duration - 4.8) < 1e-6);
  assert.ok(Math.abs(a.voiceStart - 0.3) < 1e-9 && Math.abs(a.voiceEnd - 4.3) < 1e-9);
  assert.equal(b.voiceSource, 'estimate');
  assert.ok(Math.abs(b.start - a.end) < 1e-9);
  const guessed = estimateSpeechSeconds(p.segments[1].narration, 5.5);
  assert.ok(b.duration >= 0.3 + guessed + 0.5 && b.duration < 0.3 + guessed + 0.5 + 1 / 30 + 1e-6, '어림 길이를 그림 한 장 단위로 올림합니다');
  assert.equal(c.voiceSource, 'none');
  assert.ok(Math.abs(c.duration - 3) < 1e-6, '말 없는 녹화는 녹화 조각 길이만큼');
  assert.ok(Math.abs(d.duration - 2.5) < 1e-6, '말 없는 그림은 seconds 만큼');
  assert.ok(Math.abs(tl.total - d.end) < 1e-9);
  for (const s of tl.segments) assert.ok(Math.abs(s.duration * 30 - Math.round(s.duration * 30)) < 1e-6, '길이는 그림 한 장의 배수');
});

test('시간표: hold 는 해설 뒤에 화면을 더 보여 줍니다', () => {
  const plain = computeTimeline(validateProject(baseProject()), { audioSeconds: { '02': 2 } }).segments[1].duration;
  const raw = baseProject();
  raw.segments[1].hold = 3;
  const held = computeTimeline(validateProject(raw), { audioSeconds: { '02': 2 } }).segments[1].duration;
  assert.ok(Math.abs(held - plain - 3) < 1e-6);
});

test('녹화 조각 길이: 시작·끝·빠르기로 계산하고, 끝이 없으면 파일 길이를 씁니다', () => {
  assert.equal(clipPlaySeconds({ start: 1, end: 5, speed: 1 }, 10), 4);
  assert.equal(clipPlaySeconds({ start: 0, end: 6, speed: 2 }, null), 3);
  assert.equal(clipPlaySeconds({ start: 2, end: null, speed: 1 }, 10), 8);
  assert.equal(clipPlaySeconds({ start: 2, end: 30, speed: 1 }, 10), 8, '끝 초가 파일보다 뒤면 파일 끝까지만');
  assert.equal(clipPlaySeconds({ start: 2, end: null, speed: 1 }, null), null);
});

// ---------- 자막 나누기 ----------

test('문장 나누기: 마침표 뒤 빈칸에서만 나눕니다(주소와 소수점은 그대로)', () => {
  assert.deepEqual(splitSentences('claude.ai 에 들어갑니다. 값은 3.5 입니다! 끝?'), ['claude.ai 에 들어갑니다.', '값은 3.5 입니다!', '끝?']);
});

test('줄 나누기: 어느 줄도 정한 너비를 넘지 않고, 낱말 순서가 그대로입니다', () => {
  const text = '저장소 주소 한 줄을 붙여 넣으면 링크드인 글쓰기를 돕는 스킬 묶음이 Claude 에 더해집니다';
  for (const max of [10, 16, 24]) {
    const lines = wrapLines(text, max);
    for (const l of lines) assert.ok(displayWidth(l) <= max + 1e-9, `너비 ${max} 를 넘는 줄: ${l}`);
    assert.equal(lines.join(' '), text);
  }
  const url = wrapLines('https://github.com/sergebulaev/linkedin-skills', 12);
  assert.ok(url.length > 1, '빈칸 없는 긴 주소도 끊습니다');
  assert.equal(url.join(''), 'https://github.com/sergebulaev/linkedin-skills');
});

test('자막 덩어리: 한 번에 두 줄까지만 뜨고, 글이 빠지지 않습니다', () => {
  const entry = '이 묶음에는 글을 쓰는 스킬, 댓글을 쓰는 스킬, 초안을 점검하는 스킬처럼 모두 열두 개가 들어 있고, 올리기 전에 항상 초안을 먼저 보여 준다고 설명서에 적혀 있습니다.';
  for (const max of [12, 18, 24]) {
    const chunks = splitForScreen([entry], { maxLineWidth: max, maxLines: 2 });
    assert.ok(chunks.length >= 2);
    for (const c of chunks) {
      const lines = c.text.split('\n');
      assert.ok(lines.length <= 2, `두 줄을 넘습니다: ${c.text}`);
      for (const l of lines) assert.ok(displayWidth(l) <= max + 1e-9);
      assert.ok(c.units >= 1);
    }
    assert.equal(chunks.map((c) => c.text.replace(/\n/g, ' ')).join(' '), entry);
  }
});

test('자막 시간: 해설이 나오는 동안에만 뜨고, 겹치지 않고, 순서대로 이어집니다', () => {
  const p = validateProject(baseProject());
  const tl = computeTimeline(p, { audioSeconds: { '01': 6, '02': 3 }, clipSeconds: { '03': 3 } });
  const cues = buildCues(p, tl, { maxLineWidth: 24, maxLines: 2 });
  const first = cues.filter((c) => c.segmentId === '01');
  assert.equal(first.length, 2, '읽을 글의 두 문장이 자막 두 개가 됩니다');
  assert.ok(Math.abs(first[0].start - 0.3) < 1e-9);
  assert.ok(first[1].end <= tl.segments[0].end + 1e-9);
  assert.ok(first[1].end >= tl.segments[0].voiceEnd - 1e-9);
  for (let i = 1; i < cues.length; i++) assert.ok(cues[i].start >= cues[i - 1].end - 1e-9, '겹치지 않습니다');
  for (const c of cues) assert.ok(c.end - c.start >= 0.5, `너무 짧은 자막: ${c.text}`);
  assert.equal(cues.filter((c) => c.segmentId === '03').length, 0, '읽을 글도 자막도 없는 구간에는 자막이 없습니다');
});

test('자막 글: captions 를 적으면 그 글을 쓰고, 빈 목록이면 자막을 넣지 않습니다', () => {
  const raw = baseProject();
  raw.segments[0].captions = ['claude.ai 에서 해 봅니다'];
  raw.segments[1].captions = [];
  raw.segments[2].captions = ['(결과가 나올 때까지 2배로 돌립니다)'];
  const p = validateProject(raw);
  const tl = computeTimeline(p, { audioSeconds: { '01': 6, '02': 3 }, clipSeconds: { '03': 3 } });
  const cues = buildCues(p, tl);
  assert.deepEqual(cues.map((c) => c.segmentId), ['01', '03']);
  assert.equal(cues[0].text, 'claude.ai 에서 해 봅니다');
  const silent = tl.segments[2];
  assert.ok(cues[1].start >= silent.start && cues[1].end <= silent.end, '말 없는 구간의 자막은 그 구간 안에 뜹니다');
});

test('SRT: 번호, 시간 줄, 글 순서이고 시간이 겹치지 않습니다', () => {
  const srt = toSrt([
    { start: 0.3, end: 2.5, text: '첫 줄\n둘째 줄' },
    { start: 2.4, end: 3661.25, text: '화살표 --> 는 바꿉니다' },
    { start: 3662, end: 3663, text: '   ' },
  ]);
  assert.equal(srt, '1\n00:00:00,300 --> 00:00:02,500\n첫 줄\n둘째 줄\n\n2\n00:00:02,500 --> 01:01:01,250\n화살표 → 는 바꿉니다\n');
});

test('ASS: 화면 크기와 맑은 고딕이 들어가고, 특별한 글자는 그대로 보이게 바꿉니다', () => {
  const style = subtitleStyle({ width: 1920, height: 1080 });
  assert.equal(style.fontSize, 56);
  assert.equal(lineWidthFor(style), 24);
  const ass = toAss([{ start: 1, end: 2.5, text: '중괄호 {\\b1} 와 역슬래시\n둘째 줄' }], style);
  assert.match(ass, /PlayResX: 1920\nPlayResY: 1080/);
  assert.match(ass, /Style: Default,Malgun Gothic,56,/);
  assert.match(ass, /Dialogue: 0,0:00:01\.00,0:00:02\.50,Default,,0,0,0,,중괄호 ｛＼b1｝ 와 역슬래시\\N둘째 줄/);
  const portrait = subtitleStyle({ width: 1080, height: 1920, top: 1470, fontSize: 63 });
  assert.equal(portrait.alignment, 8);
  assert.equal(portrait.marginV, 1470);
  assert.equal(lineWidthFor(portrait), 18);
});

// ---------- 그리기 계산 ----------

test('필터에 넣는 경로: 역슬래시와 드라이브 글자의 쌍점을 피합니다', () => {
  assert.equal(filterPath('C:\\Windows\\Fonts\\malgun.ttf'), "'C\\:/Windows/Fonts/malgun.ttf'");
  assert.equal(filterPath('t-01-0.txt'), "'t-01-0.txt'");
});

test('세로 화면 배치: 가운데를 잘라 넣고 위아래에 여백이 남습니다', () => {
  const lay = shortLayout(validateProject(baseProject()));
  assert.deepEqual(lay.crop, { w: 1080, h: 1080, x: 420, y: 0 });
  assert.equal(lay.view.w, 1080);
  assert.equal(lay.view.h, 1080);
  assert.ok(lay.view.top > 200 && lay.view.top + lay.view.h < 1920 - 300, '위에는 제목, 아래에는 자막 자리가 남습니다');
  assert.ok(lay.subtitleTop > lay.view.top + lay.view.h);
  const left = shortLayout(validateProject(baseProject({ short: { crop: { aspect: '4:3', focusX: 0 } } })));
  assert.deepEqual(left.crop, { w: 1440, h: 1080, x: 0, y: 0 });
  assert.equal(left.view.h, 810);
});

test('썸네일 글자 크기: 긴 줄은 줄이고, 너무 길면 줄을 나눕니다', () => {
  const short = fitLines(['주소 한 줄로', '도우미 더하기']);
  assert.equal(short.lines.length, 2);
  assert.ok(short.size >= 100 && short.size <= 150);
  const long = fitLines(['저장소 주소 한 줄로 링크드인 글쓰기 도우미를 더해 써 보기']);
  assert.ok(long.lines.length >= 2 && long.lines.length <= 4);
  for (const l of long.lines) assert.ok(displayWidth(l) * long.size * 1.1 <= 1090 + 1, '가로를 넘지 않습니다');
});

// ---------- 읽을 글 내보내기, 자막 만들기(파일) ----------

test('읽을 글 내보내기: 구간마다 한 파일과 전체 한 파일을 씁니다', async (t) => {
  const tmp = tempProject(t, baseProject());
  const c = capture();
  const r = await exportNarration([tmp.dir], c.io);
  assert.equal(r.ok, true, c.lines.join('\n'));
  assert.deepEqual(fs.readdirSync(tmp.narration).sort(), ['01.txt', '02.txt', '전체.txt']);
  assert.equal(fs.readFileSync(path.join(tmp.narration, '02.txt'), 'utf8'), '화면 왼쪽에서 메뉴를 누릅니다.\n');
  const whole = fs.readFileSync(path.join(tmp.narration, '전체.txt'), 'utf8');
  assert.match(whole, /\[01\] 여는 말\n오늘은 주소 한 줄로/);
  assert.match(whole, /\[02\] 녹화\n화면 왼쪽에서/);
  assert.ok(c.lines.some((l) => l.includes('아직 음성이 없는 구간: 01, 02')));
});

test('읽을 글 내보내기: 글이 바뀌었는데 예전 음성이 남아 있으면 다시 만들라고 알려 줍니다', async (t) => {
  const raw = baseProject();
  const tmp = tempProject(t, raw);
  await exportNarration([tmp.dir], capture().io);
  fs.writeFileSync(path.join(tmp.narration, '02.wav'), 'x'); // 음성이 있는 것처럼
  raw.segments[1].narration = '화면 오른쪽에서 [확인 필요: 메뉴 이름]을 누릅니다.';
  fs.writeFileSync(path.join(tmp.dir, 'project.json'), JSON.stringify(raw), 'utf8');
  fs.writeFileSync(path.join(tmp.narration, '09.txt'), '예전 글\n', 'utf8');
  const c = capture();
  const r = await exportNarration([tmp.dir], c.io);
  assert.equal(r.ok, true);
  const all = c.lines.join('\n');
  assert.match(all, /글이 바뀐 구간이 있습니다.*02/);
  assert.match(all, /남아 있습니다.*09\.txt/);
  assert.match(all, /아직 채우지 않은 자리가 1곳/);
  assert.match(all, /\[확인 필요: 메뉴 이름\]/);
  assert.ok(fs.existsSync(path.join(tmp.narration, '09.txt')), '남은 파일을 마음대로 지우지 않습니다');
});

test('자막 만들기: 음성이 없어도 글자 수 어림으로 SRT 와 ASS 를 씁니다', async (t) => {
  const tmp = tempProject(t, baseProject({ size: { width: 640, height: 360 } }));
  const c = capture();
  const r = await buildSubtitles([tmp.dir], c.io);
  assert.equal(r.ok, true, c.lines.join('\n'));
  const srt = fs.readFileSync(path.join(tmp.out, 'subtitles.srt'), 'utf8');
  const ass = fs.readFileSync(path.join(tmp.out, 'subtitles.ass'), 'utf8');
  assert.match(srt, /^1\n00:00:00,300 --> /);
  assert.match(srt, /화면 왼쪽에서 메뉴를 누릅니다\./);
  assert.match(ass, /PlayResX: 640\nPlayResY: 360/);
  assert.equal((ass.match(/^Dialogue:/gm) ?? []).length, (srt.match(/ --> /g) ?? []).length);
  assert.ok(c.lines.some((l) => l.includes('글자 수로 어림한 구간 2개')));
});

test('project.json 이 깨져 있으면 한국어로 알려 주고 실패로 끝냅니다', async (t) => {
  const tmp = tempProject(t, baseProject());
  fs.writeFileSync(path.join(tmp.dir, 'project.json'), '{ "title": ', 'utf8');
  const c = capture();
  const r = await exportNarration([tmp.dir], c.io);
  assert.equal(r.ok, false);
  assert.match(r.summary, /모양이 깨져 있습니다/);
});
