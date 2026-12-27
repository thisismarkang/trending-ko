// 시험용 임시 폴더를 만듭니다(os.tmpdir 아래). 시험 프로세스가 끝날 때 스스로 지웁니다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const made = [];

export function makeTmp(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(dir);
  return dir;
}

process.on('exit', () => {
  for (const dir of made) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // 못 지워도 시험 결과와는 무관합니다.
    }
  }
});
