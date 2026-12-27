// 공개 저장소에 올라갈 파일에 이 PC의 정보나 사람 이름이 섞이지 않았는지 봅니다.
// 한 번 올리면 나중에 고쳐도 지난 기록에 남으므로, 올리기 전에 이 시험이 막아야 합니다.
//   - Windows 사용자 이름(이 PC에서 돌릴 때만. 이름을 여기 적지 않고 컴퓨터에 물어봅니다)
//   - 드라이브 경로(C:\…, D:/…). 남의 설명서를 옮긴 글(content, data, fixtures)에는 예시 경로가 있을 수 있어 보지 않습니다
//   - 'OO님'처럼 사람을 부르는 말
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from '../lib/paths.mjs';

const TEXT_EXT = new Set(['.mjs', '.js', '.json', '.jsonc', '.md', '.yml', '.yaml', '.html', '.css', '.svg', '.txt', '.bat', '.ps1', '.srt', '.xml', '.webmanifest', '']);
// 예시로 쓴 경로: C:\Windows, C:/x, C:/Users/x 같은 것과 C:\… 처럼 줄인 것
const EXAMPLE_PATH = /^[A-Z]:[\\/]+(?:Windows(?![A-Za-z])|x(?![A-Za-z0-9])|Users[\\/]+x(?![A-Za-z0-9])|…|\.\.\.)/i;
const NOT_NAMES = new Set(['고객님', '선생님', '부모님', '사장님', '운영자님', '사용자님', '방문자님', '개발자님', '주인님']);

/** .gitignore 가 거르는지. 우리가 쓰는 세 가지 모양(폴더/, *.끝, 이름)만 읽습니다. */
function makeIgnore(text) {
  const rules = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  return (rel, isDir) => {
    if (rel === '.git') return true;
    const name = path.posix.basename(rel);
    return rules.some((r) => {
      if (r.endsWith('/')) return isDir && (r.slice(0, -1).includes('/') ? rel === r.slice(0, -1) : name === r.slice(0, -1));
      return new RegExp(`^${r.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`).test(name);
    });
  };
}

function uploaded(root, ignored, rel = '') {
  return fs.readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap((e) => {
    const at = rel ? `${rel}/${e.name}` : e.name;
    if (ignored(at, e.isDirectory())) return [];
    return e.isDirectory() ? uploaded(root, ignored, at) : e.isFile() ? [at] : [];
  });
}

/** 글에서 올리면 안 되는 것을 찾습니다. 돌려주는 값: [{ line, what }] — 찾은 이름 자체는 적지 않습니다. */
export function findPrivate(text, { userName = '', borrowed = false } = {}) {
  const out = [];
  const user = userName.length >= 4 ? userName.toLowerCase() : '';
  text.split('\n').forEach((l, i) => {
    const add = (what) => out.push({ line: i + 1, what });
    if (user && l.toLowerCase().includes(user)) add('Windows 사용자 이름');
    if (borrowed) return;
    for (const m of l.matchAll(/(?<![A-Za-z])[A-Z]:[\\/]+[^\s\\/:*?"'<>|`,)]/g)) if (!EXAMPLE_PATH.test(l.slice(m.index))) add('드라이브 경로');
    for (const m of l.matchAll(/(?<![가-힣])[가-힣]{1,3}님/g)) if (!m[0].endsWith('아님') && !NOT_NAMES.has(m[0])) add('사람 이름');
  });
  return out;
}

test('찾는 법: 경로·사용자 이름·사람 이름을 찾고, 예시는 넘어갑니다', () => {
  const what = (t, o) => findPrivate(t, o).map((x) => x.what);
  assert.deepEqual(what('D:' + '\\작업\\site'), ['드라이브 경로']);
  assert.deepEqual(what('(`D:' + '/작업/site`)'), ['드라이브 경로']);
  assert.deepEqual(what('C:' + '\\\\Users\\\\someone'), ['드라이브 경로']);
  assert.deepEqual(what('길동' + '님이 승인합니다'), ['사람 이름']);
  assert.deepEqual(what('폴더 /home/SomeOne99/x', { userName: 'someone99' }), ['Windows 사용자 이름']);
  assert.deepEqual(what('폴더 D:' + '/a, someone99', { userName: 'someone99', borrowed: true }), ['Windows 사용자 이름']);
  for (const ok of ['https://x.example/a', 'C:\\Windows\\Fonts', 'C:/x', 'C:/Users/x/a.mp4', '~/…, C:\\…', '주소아님', '이것은 아님', '고객님께', 'mode:/x']) assert.deepEqual(what(ok), [], ok);
});

/** 올라갈 파일 가운데 pick 이 고른 것에서 찾은 문제들. 찾은 이름은 적지 않고 자리만 적습니다. */
function problemsIn(pick) {
  // GitHub 의 자동 실행에서는 사용자 이름이 흔한 낱말(runner)이라 보지 않습니다.
  const userName = process.platform === 'win32' && !process.env.CI ? os.userInfo().username : '';
  const files = uploaded(ROOT, makeIgnore(fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8')));
  assert.ok(files.length > 100 && !files.some((f) => f.startsWith('node_modules/') || f.startsWith('.cache/')));
  const bad = [];
  for (const f of files.filter(pick)) {
    if (userName.length >= 4 && f.toLowerCase().includes(userName.toLowerCase())) bad.push(`${f}: 파일 이름에 Windows 사용자 이름`);
    if (!TEXT_EXT.has(path.extname(f).toLowerCase())) continue;
    const borrowed = /^(?:content|data)\/|\/fixtures\//.test(f);
    for (const x of findPrivate(fs.readFileSync(path.join(ROOT, f), 'utf8'), { userName, borrowed })) bad.push(`${f} ${x.line}번째 줄: ${x.what}`);
  }
  return bad;
}

const inDocs = (f) => /^(?:docs|video)\//.test(f);

test('올라갈 파일에 이 PC의 정보와 사람 이름이 없습니다', () => {
  const bad = problemsIn((f) => !inDocs(f));
  assert.deepEqual(bad, [], `올리기 전에 고쳐야 합니다:\n${bad.join('\n')}`);
});

// 사람이 자주 고치는 안내 글은 따로 봅니다(무엇을 고쳐야 하는지 바로 알아보게).
test('docs 와 video 에 이 PC의 정보와 사람 이름이 없습니다', () => {
  const bad = problemsIn(inDocs);
  assert.deepEqual(bad, [], `올리기 전에 고쳐야 합니다:\n${bad.join('\n')}`);
});
