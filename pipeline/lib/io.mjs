// 파일 읽고 쓰기. JSON은 항상 2칸 들여쓰기 + 끝 줄바꿈으로 써서 변경 기록이 깔끔하게 남게 합니다.
import fs from 'node:fs';
import path from 'node:path';

export function exists(p) {
  return fs.existsSync(p);
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

export function readText(p, fallback = null) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw e;
  }
}

export function writeText(p, text) {
  ensureDir(path.dirname(p));
  fs.writeFileSync(p, text, 'utf8');
}

export function readJson(p, fallback = null) {
  const t = readText(p, null);
  if (t === null) return fallback;
  return JSON.parse(t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);
}

export function writeJson(p, obj) {
  writeText(p, JSON.stringify(obj, null, 2) + '\n');
}

/** 폴더 안의 *.json 파일 이름(확장자 제외)을 가나다순으로 */
export function listJsonNames(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -5))
    .sort();
}

export function removeFile(p) {
  try {
    fs.unlinkSync(p);
    return true;
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
}
