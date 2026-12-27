// 배포 전 확인(ready.mjs) 시험. 임시 폴더만 씁니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { missingForLaunch, main, checkContacts, EMAIL_RE, REPO_URL_RE } from './ready.mjs';
import { makeTmp } from './testkit.mjs';

const GOOD = { url: 'https://tools.example.com', contactEmail: '', repoUrl: 'https://github.com/example-owner/trending-ko' };

test('주소가 진짜 주소이고 연락할 길이 하나라도 있으면 올립니다', () => {
  assert.deepEqual(missingForLaunch(GOOD), []);
  assert.deepEqual(missingForLaunch({ ...GOOD, repoUrl: '', contactEmail: 'help@example.com' }), []);
});

test('주소가 내 컴퓨터 주소이거나 비었거나 https 가 아니면 올리지 않습니다', () => {
  for (const url of ['http://localhost:4321', 'https://localhost', 'http://127.0.0.1:4321/', 'http://[::1]:4321', 'http://192.168.0.5', '', '   ', undefined, 7, 'tools.example.com', 'http://tools.example.com']) {
    const m = missingForLaunch({ ...GOOD, url });
    assert.equal(m.length, 1, String(url));
    assert.match(m[0], /^url: /);
  }
});

test('메일과 저장소 주소가 둘 다 비면 올리지 않습니다', () => {
  for (const empty of ['', ' ', undefined, null]) assert.match(missingForLaunch({ ...GOOD, contactEmail: empty, repoUrl: empty })[0], /^contactEmail 또는 repoUrl: /);
  assert.equal(missingForLaunch({}).length, 2);
  assert.equal(missingForLaunch(null).length, 2);
});

test('연락처는 모양까지 봅니다: 문의 화면에 나올 수 없는 값이면 올리지 않고, 바르게 적는 법을 알립니다', () => {
  for (const repoUrl of ['github.com/example-owner/trending-ko', 'https://github.com/example-owner', 'https://github.com/아이디/trending-ko', 'http://github.com/a/b', 'https://github.com/a/b/issues']) {
    const m = missingForLaunch({ ...GOOD, repoUrl });
    assert.equal(m.length, 1, repoUrl);
    assert.match(m[0], /^repoUrl: .*https:\/\/github\.com\/계정이름\/저장소이름/);
  }
  for (const contactEmail of ['메일 주소', 'help@', 'help.example.com', 'a b@example.com']) {
    const m = missingForLaunch({ ...GOOD, repoUrl: '', contactEmail });
    assert.equal(m.length, 1, contactEmail);
    assert.match(m[0], /^contactEmail: .*help@example\.com 처럼/);
  }
  assert.equal(missingForLaunch({ ...GOOD, repoUrl: 'github.com/a/b', contactEmail: '없음' }).length, 2);
  for (const repoUrl of ['https://github.com/a/b/', 'https://github.com/a/b.git', ' https://github.com/a/b ']) assert.deepEqual(missingForLaunch({ ...GOOD, repoUrl }), []);
  // 하나가 맞으면 막지 않습니다
  assert.deepEqual(missingForLaunch({ ...GOOD, contactEmail: '없음' }), []);
  assert.equal(checkContacts({ ...GOOD, contactEmail: '없음' }).wrong.length, 1);
});

test('연락처 규칙은 문의 화면(build/pages/static.mjs)의 규칙과 같습니다', (t) => {
  const page = fs.readFileSync(new URL('../../build/pages/static.mjs', import.meta.url), 'utf8');
  const theirs = ['EMAIL_RE', 'REPO_URL_RE'].map((name) => new RegExp(`const ${name} = (/.+/[a-z]*);`).exec(page)?.[1]);
  if (theirs.includes(undefined)) return t.skip('문의 화면이 규칙을 다른 곳에 두었습니다');
  assert.deepEqual(theirs, [String(EMAIL_RE), String(REPO_URL_RE)]);
});

function setup(site) {
  const { root, dirs } = makeTmp();
  fs.mkdirSync(dirs.config, { recursive: true });
  if (site !== undefined) fs.writeFileSync(path.join(dirs.config, 'site.json'), typeof site === 'string' ? site : JSON.stringify(site), 'utf8');
  const output = path.join(root, 'output.txt');
  const lines = [];
  const run = (env = {}) => main([], { dirs, env: { GITHUB_OUTPUT: output, ...env }, log: (l) => lines.push(l) });
  return { output, lines, run };
}

test('실행: 다음 단계가 읽을 값을 적고, 모자라도 성공으로 끝냅니다', async () => {
  const yes = setup(GOOD);
  assert.deepEqual([(await yes.run()).ok, fs.readFileSync(yes.output, 'utf8')], [true, 'ready=true\n']);

  const no = setup({ url: 'http://localhost:4321', contactEmail: '', repoUrl: '' });
  const r = await no.run({ GITHUB_ACTIONS: 'true' });
  assert.deepEqual([r.ok, r.ready, fs.readFileSync(no.output, 'utf8')], [true, false, 'ready=false\n']);
  assert.equal(no.lines.length, 3);
  assert.ok(no.lines.every((l) => l.startsWith('::warning::') && !l.includes('\n')));
  assert.match(no.lines[0], /config\/site\.json 에서 2가지를 채워 주세요/);
});

test('실행: 연락처 하나만 틀렸으면 올리되 알립니다', async () => {
  const s = setup({ ...GOOD, contactEmail: '없음' });
  assert.equal((await s.run()).ready, true);
  assert.equal(s.lines.length, 2);
  assert.match(s.lines[1], /^확인 필요: contactEmail: /);
});

test('실행: 설정을 읽을 수 없으면 실패하고, 올려도 된다고 적지 않습니다', async () => {
  for (const bad of [undefined, '{ 깨짐', '[]']) {
    const s = setup(bad);
    assert.equal((await s.run()).ok, false);
    assert.equal(fs.existsSync(s.output), false);
  }
});
