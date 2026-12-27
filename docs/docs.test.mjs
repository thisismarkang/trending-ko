// 안내 문서와 .gitignore 가 프로그램과 어긋나지 않는지 봅니다. 인터넷을 쓰지 않습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from '../pipeline/lib/paths.mjs';
import { loadBlocked } from '../pipeline/draft/select.mjs';

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const SETUP = 'docs/처음설정.md';
const GUIDE = 'docs/운영안내서.md';
const DOCS = [
  'README.md', 'NOTICE-번역문.md', SETUP, GUIDE, 'video/README.md',
  ...fs.readdirSync(path.join(ROOT, 'video/projects')).flatMap((p) =>
    fs.readdirSync(path.join(ROOT, 'video/projects', p)).filter((f) => f.endsWith('.md')).map((f) => `video/projects/${p}/${f}`)),
];

/** .gitignore 를 읽습니다. 우리가 쓰는 모양(폴더/, 이름, *, **, 맨 앞의 / 와 !)만 다룹니다. 뒤에 적힌 줄이 이깁니다. */
function makeIgnored(text) {
  const rules = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((line) => {
    const allow = line.startsWith('!');
    let p = allow ? line.slice(1) : line;
    const dirOnly = p.endsWith('/');
    if (dirOnly) p = p.slice(0, -1);
    const anchored = p.includes('/');
    if (p.startsWith('/')) p = p.slice(1);
    const re = p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/|\*/g, (m) => (m === '*' ? '[^/]*' : '(?:.*/)?'));
    return { allow, dirOnly, re: new RegExp(`^${anchored ? '' : '(?:.*/)?'}${re}$`) };
  });
  const hit = (rel, isDir) => rules.reduce((on, r) => ((!r.dirOnly || isDir) && r.re.test(rel) ? !r.allow : on), false);
  return (rel) => {
    const parts = rel.split('/');
    return parts.some((_, i) => hit(parts.slice(0, i + 1).join('/'), i < parts.length - 1));
  };
}

test('.gitignore: 열쇠가 들었을 법한 파일과 받아 둔 것은 올라가지 않습니다', () => {
  const ignored = makeIgnored(read('.gitignore'));
  for (const f of ['열쇠.txt', '메모.txt', 'docs/메모.txt', 'public/key.txt', '.env', '.env.local', 'config/.env', '.dev.vars', 'config/cloudflare.key', 'a.pem', 'my-secret.json', 'config/clientSecret.json', 'config/credentials.json', '새 열쇠.md', '.npmrc',
    '.cache/readme/a--b.md', '.cache/github/x.json', 'dist/index.html', 'node_modules/marked/package.json', 'video/raw/001/03.mp4', 'video/out/001/narration/01.txt']) {
    assert.equal(ignored(f), true, `올라가면 안 됩니다: ${f}`);
  }
});

test('.gitignore: 이미 쓰는 파일과, 이름에 secret 이 든 저장소의 기록은 올라갑니다', () => {
  const ignored = makeIgnored(read('.gitignore'));
  for (const f of ['data/repos/owner--secret-tool.json', 'data/licenses/owner--credentials.json', 'content/drafts/a--secretscanner.json', 'content/tools/a--secrets.json']) {
    assert.equal(ignored(f), false, `올라가야 합니다: ${f}`);
  }
  // 받아 둔 것·만들어진 것을 뺀 나머지는 지금 있는 파일이 하나도 걸리지 않아야 합니다.
  // 이 시험이 실패하면: 우리가 쓰는 파일이면 .gitignore 에 "!" 로 시작하는 줄을 더하고, 열쇠가 든 파일이면 이 폴더 밖으로 옮깁니다.
  const skip = new Set(['node_modules', 'dist', '.cache', '.git', '.wrangler', 'video/out', 'video/raw']);
  const walk = (rel) => fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true }).flatMap((e) => {
    const at = rel ? `${rel}/${e.name}` : e.name;
    return skip.has(at) ? [] : e.isDirectory() ? walk(at) : [at];
  });
  const files = walk('').filter((f) => !/(?:^|\/)(?:\.DS_Store|Thumbs\.db)$|\.log$/.test(f));
  assert.ok(files.length > 100);
  assert.deepEqual(files.filter(ignored), [], '.gitignore 에 걸려 올라가지 않는 파일이 있습니다');
});

test('문서 속 링크가 가리키는 파일과, node 로 돌리는 파일이 있습니다', () => {
  const bad = [];
  for (const doc of DOCS) {
    const text = read(doc);
    for (const m of text.matchAll(/\]\((?!https?:|#)([^)\s]+)\)/g)) {
      if (!fs.existsSync(path.join(ROOT, path.dirname(doc), decodeURI(m[1].split('#')[0])))) bad.push(`${doc}: ${m[1]}`);
    }
    for (const m of text.matchAll(/\bnode (?:--test )?((?:build|pipeline|tools|video)\/[A-Za-z0-9_./-]+\.mjs)/g)) {
      if (!fs.existsSync(path.join(ROOT, m[1]))) bad.push(`${doc}: ${m[1]}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('운영안내서의 blocked.json 예시는 프로그램이 읽는 모양입니다', () => {
  const block = [...read(GUIDE).matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]).find((t) => t.includes('"scope"'));
  assert.ok(block, 'blocked.json 예시가 있어야 합니다');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-blocked-'));
  try {
    fs.writeFileSync(path.join(dir, 'blocked.json'), block, 'utf8');
    assert.deepEqual([...loadBlocked({ config: dir })], [['owner--repo', 'all'], ['another--tool', 'translation']]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('처음설정의 순서: 이메일은 첫 올리기보다, 연락처와 열쇠 다루는 법은 Cloudflare 보다 앞입니다', () => {
  const t = read(SETUP);
  const order = [
    'Keep my email addresses private', '아래쪽 `Publish repository`를 누릅니다', 'Collaborators only`**(', '## 4단계. 사이트를 열기 전에 꼭 할 것',
    '| `contactEmail` |', '## 열쇠(비밀값) 다루는 법', '먼저 열쇠를 만든 곳에서 그 열쇠를 지웁니다', '## 5단계. Cloudflare 연결', '### 6-1. 어느 조직에', '### 6-2. 크레딧 채우기',
    '### 6-3. 월 지출 한도 30달러', '### 6-4. 열쇠 만들기', 'Your credit balance is too low',
  ];
  let last = -1;
  for (const s of order) {
    const at = t.indexOf(s, last + 1);
    assert.ok(at > last, `자리가 틀렸거나 없습니다: ${s}`);
    last = at;
  }
  // 자동 실행이 쓰는 비밀값의 이름은 모두 표에 있어야 합니다.
  const used = new Set(fs.readdirSync(path.join(ROOT, '.github/workflows')).flatMap((f) => [...read(`.github/workflows/${f}`).matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1])));
  assert.ok(used.size >= 4);
  for (const name of used) assert.ok(t.includes(`| \`${name}\` |`), `비밀값 표에 없습니다: ${name}`);
});

test('운영자의 개인 대장 이야기는 공개될 문서에 없습니다', () => {
  for (const doc of DOCS) assert.doesNotMatch(read(doc), /구글 시트|작업 대장|docs\.google\.com\/spreadsheets/, doc);
});
