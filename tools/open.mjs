// 두 번 눌러 여는 파일(*.bat)이 부르는 프로그램입니다. 한글 안내와 순서는 모두 여기에 있습니다.
//   node tools/open.mjs review    검수실
//   node tools/open.mjs preview   미리보기 (먼저 사이트를 새로 만듭니다)
//   node tools/open.mjs collect   오늘 자료 받기
// .bat 안에 한글을 넣으면 검은 창이 다음 줄을 잘못 읽을 때가 있어, .bat 에는 영문만 둡니다.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ROOT } from '../pipeline/lib/paths.mjs';

export const TASKS = {
  review: {
    title: '검수실 - 닫으면 꺼집니다',
    port: 4322,
    before: '',
    serve: 'tools/review/server.mjs',
    intro: [
      '잠시 뒤 브라우저에 검수실이 열립니다. 이 PC에서만 열립니다.',
      '저장소를 GitHub에 올린 뒤라면, 시작하기 전에 GitHub Desktop에서 Fetch origin, Pull origin을 먼저 누릅니다.',
      '끝난 뒤에는 Commit과 Push를 눌러야 사이트에 반영됩니다.',
    ],
  },
  preview: {
    title: '미리보기 - 닫으면 꺼집니다',
    port: 4321,
    before: 'build/build.mjs --drafts',
    serve: 'tools/preview.mjs',
    intro: ['사이트를 만들고 있습니다. 잠시만 기다려 주세요.', '검수 전 초안도 "검수 전" 표시와 함께 보입니다. 이 PC에서만 열립니다.'],
  },
  collect: {
    title: '오늘 자료 받기',
    port: 0,
    before: 'pipeline/daily.mjs',
    serve: '',
    intro: [
      '오늘의 GitHub Trending을 한 번 읽어 기록합니다. 몇 분 걸릴 수 있습니다. 오늘 것이 이미 있으면 다시 받지 않습니다.',
      'GitHub 자동 실행을 켠 뒤에는 쓰지 않습니다. 매일 새벽에 같은 일을 자동으로 합니다.',
    ],
  },
};

const browse = (url) => spawn('cmd.exe', ['/d', '/c', 'start', '""', url], { windowsHide: true, stdio: 'ignore', windowsVerbatimArguments: true });

async function isUp(port) {
  try {
    await fetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(1500) });
    return true;
  } catch {
    return false;
  }
}

export async function main(argv = process.argv.slice(2), { log = console.log, open = browse, run = (args) => spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' }).status, up = isUp, serve } = {}) {
  const task = Object.hasOwn(TASKS, argv[0] ?? '') ? TASKS[argv[0]] : null;
  if (!task) {
    log(`쓰는 법: node tools/open.mjs ${Object.keys(TASKS).join(' | ')}`);
    return 1;
  }
  process.title = task.title;
  if (!fs.existsSync(path.join(ROOT, 'node_modules'))) {
    log('필요한 꾸러미가 아직 없습니다. Claude에게 "site 폴더에서 npm ci 를 해 줘"라고 말씀해 주세요.');
    return 1;
  }
  const url = `http://localhost:${task.port}`;
  if (task.port && (await up(task.port))) {
    log('이미 켜져 있어 화면만 엽니다.');
    open(url);
    return 0;
  }
  for (const line of task.intro) log(line);
  log('');
  if (task.before && run(task.before.split(' ')) !== 0) {
    log('');
    log('마치지 못했습니다. 있던 자료는 그대로입니다. 위에 나온 글을 복사해 Claude에게 보여 주세요.');
    return 1;
  }
  if (!task.serve) {
    log('');
    log('끝났습니다. 위에 결과가 나와 있습니다.');
    return 0;
  }
  const start = serve ?? ((file) => new Promise((resolve) => spawn(process.execPath, [file], { cwd: ROOT, stdio: 'inherit' }).on('close', (code) => resolve(code ?? 1)).on('error', () => resolve(1))));
  const ended = start(task.serve);
  for (let i = 0; i < 40; i += 1) {
    if (await up(task.port)) {
      open(url);
      break;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return ended;
}

const invoked = process.argv[1] ? path.resolve(process.argv[1]).toLowerCase() : '';
if (invoked === fileURLToPath(import.meta.url).toLowerCase()) process.exitCode = await main();
