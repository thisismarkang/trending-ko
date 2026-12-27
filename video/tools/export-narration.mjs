// 구간별 읽을 글을 파일로 내보냅니다. 음성을 만들 때(음성 합성이든 직접 녹음이든) 이 파일을 봅니다.
// 쓰는 법: node video/tools/export-narration.mjs <프로젝트 이름> [--out=결과 폴더]
// 결과:   video/out/<이름>/narration/<구간 id>.txt  (구간마다 하나)
//         video/out/<이름>/narration/전체.txt        (전체를 한 파일에. 구간 번호 줄이 끼어 있습니다)
// 음성은 같은 폴더에 같은 이름으로 둡니다: 01.txt 를 읽은 소리 → 01.wav (mp3, m4a 도 됩니다)
import fs from 'node:fs';
import path from 'node:path';
import { humanSeconds, runTool, startIfDirect } from './lib/cli.mjs';
import { findNarrationAudio, findPlaceholders, loadProject, resolveProject, segLabel, shortPath } from './lib/project.mjs';
import { estimateSpeechSeconds } from './lib/timing.mjs';

const LABEL = '읽을 글 내보내기';
const ALL_FILE = '전체.txt';

function readIfExists(p) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}

async function work(args, { out }) {
  const paths = resolveProject(args._[0], { raw: args.raw, out: args.out });
  const project = loadProject(paths);
  fs.mkdirSync(paths.narrationDir, { recursive: true });

  const spoken = project.segments.filter((s) => s.narration);
  const changed = [];
  const waiting = [];
  let seconds = 0;
  const whole = [
    `# ${project.title} — 읽을 글 전체`,
    '# "[01] …" 처럼 대괄호로 시작하는 줄은 구간 번호입니다. 읽지 않습니다.',
    `# 음성 파일은 이 폴더에 구간 번호와 같은 이름으로 둡니다(예: ${spoken[0]?.id ?? '01'}.wav).`,
    '',
  ];
  for (const seg of spoken) {
    const file = path.join(paths.narrationDir, `${seg.id}.txt`);
    const text = `${seg.narration}\n`;
    const before = readIfExists(file);
    const audio = findNarrationAudio(paths, seg.id);
    // 글이 바뀌었는데 예전 음성이 남아 있으면 영상과 소리가 어긋납니다. 다시 만들라고 알려 줍니다.
    if (audio && before !== null && before !== text) changed.push(seg.id);
    if (!audio) waiting.push(seg.id);
    fs.writeFileSync(file, text, 'utf8');
    seconds += estimateSpeechSeconds(seg.narration, project.voice.charsPerSecond);
    whole.push(`[${seg.id}] ${seg.title || '(이름 없음)'}`, seg.narration, '');
  }
  fs.writeFileSync(path.join(paths.narrationDir, ALL_FILE), whole.join('\n'), 'utf8');

  // 지금 구간 목록에 없는 예전 글 파일이 남아 있으면 헷갈리므로 알려만 줍니다(지우지는 않습니다).
  const ids = new Set(spoken.map((s) => `${s.id}.txt`));
  const leftovers = fs.readdirSync(paths.narrationDir).filter((f) => f.endsWith('.txt') && f !== ALL_FILE && !ids.has(f));

  const marks = [...new Set(spoken.flatMap((s) => findPlaceholders(s.narration).map((m) => `${segLabel(s)}: ${m}`)))];

  const summary = `읽을 글 ${spoken.length}개를 내보냈습니다(읽는 시간 어림 ${humanSeconds(seconds)}). 위치: ${shortPath(paths.narrationDir)}`;
  out(summary);
  out(project.voice.mode === 'own' ? '음성 방식: 직접 녹음. 구간마다 따로 녹음해 같은 이름으로 저장해 주세요.' : '음성 방식: 음성 합성. 구간마다 글을 붙여 넣어 만든 소리를 같은 이름으로 저장해 주세요.');
  if (waiting.length > 0) out(`아직 음성이 없는 구간: ${waiting.join(', ')}`);
  if (changed.length > 0) out(`주의: 글이 바뀐 구간이 있습니다. 음성을 다시 만들어 주세요 → ${changed.join(', ')}`);
  if (leftovers.length > 0) out(`참고: 지금 구간 목록에 없는 글 파일이 남아 있습니다 → ${leftovers.join(', ')}`);
  if (marks.length > 0) {
    out(`주의: 아직 채우지 않은 자리가 ${marks.length}곳 있습니다. 채운 뒤에 음성을 만들어 주세요.`);
    for (const m of marks) out(`- ${m}`);
  }
  return summary;
}

/** 돌려주는 값: { ok, summary } */
export async function main(argv = process.argv.slice(2), io = {}) {
  return runTool(LABEL, work, argv, io);
}

startIfDirect(import.meta, main, LABEL);
