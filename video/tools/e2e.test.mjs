// 영상 도구를 처음부터 끝까지 한 번 돌려 보는 시험.
// ffmpeg 로 만든 가짜 녹화(testsrc)와 가짜 음성(sine)을 임시 폴더(os.tmpdir 아래)에 두고,
// 읽을 글 내보내기 → 자막 → 합치기 → 세로 영상 → 썸네일을 돌린 뒤 결과 파일을 ffprobe 로 확인합니다.
// ffmpeg 가 없는 PC에서는 건너뜁니다. 인터넷과 실제 video/raw, video/out 은 쓰지 않습니다.
// 돌리는 법: node --test "video/tools/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { hasFfmpeg, meanVolume, probe } from './lib/ff.mjs';
import { main as exportNarration } from './export-narration.mjs';
import { main as assemble } from './assemble.mjs';
import { main as cutShort } from './cut-short.mjs';
import { main as thumbnail } from './thumbnail.mjs';

const skip = hasFfmpeg() ? false : 'ffmpeg 가 없어 건너뜁니다';
const FPS = 15;

function ff(args) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', ...args], { windowsHide: true, encoding: 'utf8' });
  assert.equal(r.status, 0, `시험 자료를 만들지 못했습니다: ${r.stderr}`);
}

function capture() {
  const lines = [];
  return { lines, io: { out: (s) => lines.push(String(s)), err: (s) => lines.push(String(s)) } };
}

function project() {
  return {
    title: '끝까지 돌려 보는 시험',
    size: { width: 320, height: 180 },
    short: { width: 180, height: 320, maxSeconds: 60, segments: ['02', '03'], title: '주소 한 줄로\n도우미 더하기' },
    fps: FPS,
    voice: { mode: 'tts' },
    pace: { before: 0.3, after: 0.5 },
    notice: { unofficial: '비공식 개인 채널입니다', aiVoice: '해설은 AI 음성입니다', seconds: 2 },
    thumbnail: { label: '검은 창 없이 따라 하기', lines: ['주소 한 줄로', '도우미 더하기'], footer: '비공식 개인 채널' },
    segments: [
      { id: '01', title: '여는 말', chapter: '시작', card: { title: '주소 한 줄로 도우미 더하기', lines: ['준비물: 유료 요금제 (100% 는 아님)'] }, narration: '오늘은 주소 한 줄로 도우미를 더해 봅니다.' },
      { id: '02', title: '짧은 녹화', chapter: '설치', clip: { file: 'rec.mp4', start: 0.5, end: 2.5 }, narration: '녹화가 음성보다 짧으면 마지막 화면을 멈춰 둡니다.', masks: [{ x: 0, y: 0, w: 60, h: 20, color: '#FFFFFF' }] },
      { id: '03', title: '긴 녹화', clip: { file: 'rec.mp4', start: 0, end: 4, speed: 2 }, narration: '길면 자릅니다.', captions: ["따옴표 ' 와 쉼표, 쌍점: 도 그대로"] },
      { id: '04', title: '그림', chapter: '마무리', still: 'stills/end.png', seconds: 1.2 },
    ],
  };
}

/** 임시 폴더에 프로젝트와 가짜 녹화·그림을 만듭니다. voices 에 적은 구간만 가짜 음성을 둡니다. */
function setup(t, { voices = {}, withClip = true, withStill = true, edit = (p) => p } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'video-e2e-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, '시험 프로젝트'); // 한글과 빈칸이 든 경로에서도 돌아야 합니다.
  const raw = path.join(dir, 'raw');
  const out = path.join(dir, 'out');
  fs.mkdirSync(path.join(dir, 'stills'), { recursive: true });
  fs.mkdirSync(raw, { recursive: true });
  fs.mkdirSync(path.join(out, 'narration'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(edit(project()), null, 2), 'utf8');
  // 가짜 녹화: 화면 크기와 그림 수가 영상과 다른 파일(640x480, 1초에 25장)로 맞추기도 함께 시험합니다.
  if (withClip) ff(['-f', 'lavfi', '-i', 'testsrc=s=640x480:r=25:d=4', '-f', 'lavfi', '-i', 'sine=f=200:d=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path.join(raw, 'rec.mp4')]);
  if (withStill) ff(['-f', 'lavfi', '-i', 'testsrc2=s=400x300:d=1', '-frames:v', '1', '-update', '1', path.join(dir, 'stills', 'end.png')]);
  for (const [name, seconds] of Object.entries(voices)) {
    // 가짜 음성: 음성 합성이 흔히 내는 24kHz 한 줄(모노) 소리로 만듭니다.
    ff(['-f', 'lavfi', '-i', `sine=f=440:d=${seconds}`, '-ar', '24000', '-ac', '1', path.join(out, 'narration', name)]);
  }
  return { dir, raw, out };
}

function frames(seconds) {
  return Math.ceil(seconds * FPS - 1e-6) / FPS;
}

test('처음부터 끝까지: 가짜 녹화와 가짜 음성으로 가로 영상, 세로 영상, 썸네일을 만듭니다', { skip }, async (t) => {
  const p = setup(t, { voices: { '01.wav': 2, '02.wav': 3, '03.m4a': 1.5 } });

  const ex = capture();
  assert.equal((await exportNarration([p.dir], ex.io)).ok, true, ex.lines.join('\n'));
  assert.ok(fs.existsSync(path.join(p.out, 'narration', '01.txt')));
  assert.ok(fs.existsSync(path.join(p.out, 'narration', '전체.txt')));

  const as = capture();
  const made = await assemble([p.dir], as.io);
  assert.equal(made.ok, true, as.lines.join('\n'));

  const file = path.join(p.out, '시험 프로젝트.mp4');
  const info = await probe(file);
  assert.ok(info, '결과 파일을 읽을 수 있어야 합니다');
  assert.equal(info.width, 320);
  assert.equal(info.height, 180);
  assert.equal(info.videoCodec, 'h264');
  assert.equal(info.audioCodec, 'aac');
  assert.ok(Math.abs(info.fps - FPS) < 0.01, `1초에 ${FPS}장이어야 합니다: ${info.fps}`);
  // 길이 = 구간마다 (앞 쉼 0.3 + 음성 + 뒤 쉼 0.5), 말 없는 그림은 1.2초. m4a 는 길이가 조금 다를 수 있어 여유를 둡니다.
  const expected = frames(0.3 + 2 + 0.5) + frames(0.3 + 3 + 0.5) + frames(0.3 + 1.5 + 0.5) + frames(1.2);
  assert.ok(Math.abs(info.duration - expected) < 0.25, `길이 ${info.duration}초, 기대 ${expected}초`);
  const volume = await meanVolume(file);
  assert.ok(volume !== null && volume > -40, `소리가 들어 있어야 합니다(평균 음량 ${volume} dB)`);

  // 같이 나오는 파일들
  const srt = fs.readFileSync(path.join(p.out, 'subtitles.srt'), 'utf8');
  assert.match(srt, /오늘은 주소 한 줄로 도우미를 더해 봅니다\./);
  assert.match(srt, /따옴표 ' 와 쉼표, 쌍점: 도 그대로/);
  assert.ok(fs.existsSync(path.join(p.out, 'subtitles.ass')));
  assert.equal(fs.readFileSync(path.join(p.out, 'chapters.txt'), 'utf8'), '0:00 시작\n0:02 설치\n0:08 마무리\n');
  const timeline = JSON.parse(fs.readFileSync(path.join(p.out, 'work', 'timeline.json'), 'utf8'));
  assert.deepEqual(timeline.segments.map((s) => s.id), ['01', '02', '03', '04']);
  assert.ok(timeline.segments.slice(0, 3).every((s) => s.voiceSource === 'audio'));
  const notes = as.lines.join('\n');
  assert.match(notes, /구간 02 \(짧은 녹화\).*마지막 화면을 .*초 멈춰 둡니다/);

  // 화면이 실제로 그려졌는지: 글자 화면(남색)과 녹화 화면(여러 색)은 평균 색이 달라야 합니다.
  const sample = (at) => {
    const r = spawnSync('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { windowsHide: true });
    assert.equal(r.status, 0);
    return [...r.stdout.subarray(0, 3)];
  };
  const card = sample(1);
  const clip = sample(4);
  assert.ok(card[2] > card[0] + 40, `글자 화면은 남색 바탕이어야 합니다: ${card}`);
  assert.ok(Math.abs(card[0] - clip[0]) + Math.abs(card[1] - clip[1]) + Math.abs(card[2] - clip[2]) > 30, `녹화 화면이 들어가야 합니다: ${card} / ${clip}`);

  // 세로 영상: 02, 03 구간을 골라 180x320 으로
  const cs = capture();
  const short = await cutShort([p.dir], cs.io);
  assert.equal(short.ok, true, cs.lines.join('\n'));
  const shortInfo = await probe(path.join(p.out, '시험 프로젝트.short.mp4'));
  assert.equal(shortInfo.width, 180);
  assert.equal(shortInfo.height, 320);
  assert.equal(shortInfo.videoCodec, 'h264');
  assert.equal(shortInfo.audioCodec, 'aac');
  const shortExpected = timeline.segments[1].duration + timeline.segments[2].duration;
  assert.ok(Math.abs(shortInfo.duration - shortExpected) < 0.2, `세로 영상 길이 ${shortInfo.duration}초, 기대 ${shortExpected}초`);
  const shortVolume = await meanVolume(path.join(p.out, '시험 프로젝트.short.mp4'));
  assert.ok(shortVolume !== null && shortVolume > -40);

  // 세로 영상: 최대 길이를 넘으면 멈추고, --trim 이면 그 길이에서 자릅니다.
  const edited = project();
  edited.short.maxSeconds = 3;
  fs.writeFileSync(path.join(p.dir, 'project.json'), JSON.stringify(edited), 'utf8');
  const over = capture();
  const refused = await cutShort([p.dir, '--name=short-2'], over.io);
  assert.equal(refused.ok, false);
  assert.match(refused.summary, /3초를 넘습니다/);
  assert.match(refused.summary, /--trim/);
  assert.equal(fs.existsSync(path.join(p.out, '시험 프로젝트.short-2.mp4')), false);
  const trimmed = await cutShort([p.dir, '--name=short-2', '--trim'], capture().io);
  assert.equal(trimmed.ok, true, trimmed.summary);
  const trimmedInfo = await probe(path.join(p.out, '시험 프로젝트.short-2.mp4'));
  assert.ok(Math.abs(trimmedInfo.duration - 3) < 0.2, `자른 길이 ${trimmedInfo.duration}초`);

  // 썸네일: 1280x720 PNG
  const th = capture();
  const thumb = await thumbnail([p.dir], th.io);
  assert.equal(thumb.ok, true, th.lines.join('\n'));
  const thumbInfo = await probe(path.join(p.out, 'thumbnail.png'));
  assert.equal(thumbInfo.width, 1280);
  assert.equal(thumbInfo.height, 720);
  assert.equal(thumbInfo.videoCodec, 'png');
  // 바탕 그림을 깔아도 같은 크기로 나옵니다.
  const withImage = await thumbnail([p.dir, `--image=${path.join(p.dir, 'stills', 'end.png')}`, '--name=thumbnail-2', '--lines=한 줄만'], capture().io);
  assert.equal(withImage.ok, true, withImage.summary);
  const imageInfo = await probe(path.join(p.out, 'thumbnail-2.png'));
  assert.equal(imageInfo.width, 1280);
  assert.equal(imageInfo.height, 720);
});

test('준비가 덜 됐으면 무엇이 빠졌는지 알려 주고 멈춥니다(파일을 만들지 않음)', { skip }, async (t) => {
  const p = setup(t, { voices: { '01.wav': 1 }, withClip: false });
  const c = capture();
  const r = await assemble([p.dir], c.io);
  assert.equal(r.ok, false);
  assert.match(r.summary, /준비가 덜 된 곳이 4군데/);
  assert.match(r.summary, /구간 02 \(짧은 녹화\): 녹화 파일이 없습니다/);
  assert.match(r.summary, /구간 02 \(짧은 녹화\): 음성 파일이 없습니다.*02\.wav/);
  assert.match(r.summary, /구간 03 \(긴 녹화\): 녹화 파일이 없습니다/);
  assert.match(r.summary, /--draft/);
  assert.ok(!r.summary.includes('구간 01'), '준비된 구간은 말하지 않습니다');
  assert.deepEqual(fs.readdirSync(p.out), ['narration'], '결과 폴더에 아무것도 만들지 않습니다');

  // --check 는 만들지 않고 상태만 알려 줍니다.
  const k = capture();
  const checked = await assemble([p.dir, '--check'], k.io);
  assert.equal(checked.ok, true);
  assert.match(checked.summary, /준비가 덜 된 곳이 4군데/);
  assert.ok(k.lines.some((l) => /^구간 01 \(여는 말\): 준비됨/.test(l)));
  assert.ok(k.lines.some((l) => /^구간 02 \(짧은 녹화\): 덜 됨/.test(l)));
  assert.deepEqual(fs.readdirSync(p.out), ['narration']);
});

test('채우지 않은 자리("[확인 필요: …]")가 남아 있으면 최종 영상을 만들지 않습니다', { skip }, async (t) => {
  const p = setup(t, {
    voices: { '01.wav': 1, '02.wav': 1, '03.wav': 1 },
    edit: (proj) => {
      proj.segments[1].captions = ['왼쪽에서 [확인 필요: 메뉴 이름]을 누릅니다'];
      return proj;
    },
  });
  const r = await assemble([p.dir], capture().io);
  assert.equal(r.ok, false);
  assert.match(r.summary, /구간 02 \(짧은 녹화\): 아직 채우지 않은 자리가 있습니다 → \[확인 필요: 메뉴 이름\]/);
  assert.equal(fs.existsSync(path.join(p.out, '시험 프로젝트.mp4')), false);
});

test('--draft: 녹화도 음성도 없어도 색 화면과 무음으로 미리보기를 만듭니다', { skip }, async (t) => {
  const p = setup(t, { withClip: false, withStill: false });
  const c = capture();
  const r = await assemble([p.dir, '--draft'], c.io);
  assert.equal(r.ok, true, c.lines.join('\n'));
  const file = path.join(p.out, '시험 프로젝트.draft.mp4');
  const info = await probe(file);
  assert.equal(info.width, 320);
  assert.equal(info.height, 180);
  assert.equal(info.videoCodec, 'h264');
  assert.equal(info.audioCodec, 'aac', '무음이어도 소리 줄은 들어 있습니다');
  const timeline = JSON.parse(fs.readFileSync(path.join(p.out, 'work-draft', 'timeline.json'), 'utf8'));
  assert.equal(timeline.draft, true);
  assert.ok(timeline.segments.slice(0, 3).every((s) => s.voiceSource === 'estimate'), '음성이 없으면 글자 수로 어림합니다');
  assert.ok(Math.abs(timeline.segments[2].duration - frames(0.3 + 6 / 5.5 + 0.45 + 0.5)) < 1e-6, '"길면 자릅니다." 는 여섯 글자 + 문장 끝 쉼');
  assert.ok(Math.abs(info.duration - timeline.total) < 0.2, `길이 ${info.duration}초, 시간표 ${timeline.total}초`);
  const volume = await meanVolume(file);
  assert.ok(volume === null || volume < -80, `미리보기는 무음이어야 합니다(평균 음량 ${volume} dB)`);
  assert.equal(fs.existsSync(path.join(p.out, '시험 프로젝트.mp4')), false, '미리보기는 최종 파일 이름을 쓰지 않습니다');
  assert.ok(fs.existsSync(path.join(p.out, 'chapters.draft.txt')));
  const all = c.lines.join('\n');
  assert.match(all, /미리보기입니다\. 올리는 파일이 아닙니다/);
  assert.match(all, /구간 04 \(그림\): 그림 파일이 없습니다/);

  // 미리보기 조각으로 세로 미리보기도 만들 수 있습니다. 최종 조각이 없으면 최종 세로 영상은 만들지 않습니다.
  const noFinal = await cutShort([p.dir], capture().io);
  assert.equal(noFinal.ok, false);
  assert.match(noFinal.summary, /긴 영상을 먼저 만들어 주세요/);
  const draftShort = await cutShort([p.dir, '--draft'], capture().io);
  assert.equal(draftShort.ok, true, draftShort.summary);
  const shortInfo = await probe(path.join(p.out, '시험 프로젝트.short.draft.mp4'));
  assert.equal(shortInfo.width, 180);
  assert.equal(shortInfo.height, 320);
});
