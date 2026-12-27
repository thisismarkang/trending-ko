// 시험이 같이 쓰는 도우미. 실제 data/ 와 content/ 는 건드리지 않고, 가짜 자료와 임시 폴더만 씁니다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../../pipeline/lib/store.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** 가짜 사이트 자료(data/, content/)가 있는 폴더 */
export const FIXTURE_ROOT = path.join(HERE, 'site');

/** 시험용 화면 모듈 폴더 */
export function pagesFixture(name) {
  return path.join(HERE, name);
}

/** 실제 설정을 복사해 site 칸만 바꾼 설정 */
export function testConfig(siteOverrides = {}) {
  const config = structuredClone(loadConfig());
  config.site = { ...config.site, ...siteOverrides };
  return config;
}

/** os.tmpdir 아래에 새 임시 폴더를 만듭니다. */
export function makeTmp(prefix = 'tk-build-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function removeTmp(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

/** 폴더 안의 모든 파일을 { '상대/경로': '내용' } 으로 */
export function readTree(dir, base = dir, out = {}) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) readTree(full, base, out);
    else out[path.relative(base, full).replace(/\\/g, '/')] = fs.readFileSync(full, 'utf8');
  }
  return out;
}

/** 가짜 자료 폴더에서 일부만 골라 새 임시 자료 폴더를 만듭니다. keep(상대경로) 가 true 인 파일만 복사합니다. */
export function copyFixture(keep = () => true) {
  const root = makeTmp('tk-root-');
  for (const [rel, text] of Object.entries(readTree(FIXTURE_ROOT))) {
    if (!keep(rel)) continue;
    const dest = path.join(root, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, text);
  }
  return root;
}
