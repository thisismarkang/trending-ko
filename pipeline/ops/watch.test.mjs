// 공개한 저장소 감시 시험: 저장소가 사라지거나 주인이 바뀌면 설치 안내를 숨기는지 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { main, nextStatus } from './watch.mjs';
import { approvedVersion } from './pr-body.mjs';
import { makeTmp, writeJson, readJson, sampleDraft, sampleRepo } from './testkit.mjs';

const NOW = () => new Date('2026-12-27T01:00:00Z');
const AT = '2026-12-27T10:00:00+09:00';
const api = (over = {}) => ({ id: 1001, full_name: 'acme/meeting-buddy', owner: { login: 'acme' }, ...over });

/** answers: { 'owner/repo': 응답 본문 | 상태 번호 } */
function setup(names, answers, { headers = {} } = {}) {
  const { dirs } = makeTmp();
  for (const [i, n] of names.entries()) {
    const d = sampleDraft(n);
    writeJson(path.join(dirs.tools, `${d.slug}.json`), approvedVersion(d));
    writeJson(path.join(dirs.repos, `${d.slug}.json`), sampleRepo(n, { status: { exists: true, lastCheckedAt: `2026-12-${10 + i}T05:42:10+09:00`, installGuideHidden: false, hideReason: '' } }));
  }
  const asked = [];
  const fetchImpl = async (url) => {
    const name = new URL(url).pathname.replace('/repos/', '');
    asked.push(name);
    const a = answers[name];
    const status = typeof a === 'number' ? a : 200;
    const text = typeof a === 'number' ? '{"message":"x"}' : JSON.stringify(a);
    return { status, ok: status < 300, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, text: async () => text, json: async () => JSON.parse(text) };
  };
  const lines = [];
  const run = (argv = [], deps = {}) => main(argv, { dirs, fetchImpl, token: 'secret-token', snapshot: null, now: NOW, log: (s) => lines.push(s), retryDelayMs: 0, ...deps });
  const status = (slug) => readJson(path.join(dirs.repos, `${slug}.json`)).status;
  return { dirs, asked, lines, run, status };
}

test('그대로인 저장소는 확인 시각만 새로 적습니다', async () => {
  const t = setup(['acme/meeting-buddy'], { 'acme/meeting-buddy': api() });
  const before = readJson(path.join(t.dirs.repos, 'acme--meeting-buddy.json'));
  const r = await t.run();
  assert.deepEqual([r.ok, r.checked, r.hidden], [true, 1, []]);
  const after = readJson(path.join(t.dirs.repos, 'acme--meeting-buddy.json'));
  assert.deepEqual(after.status, { exists: true, lastCheckedAt: AT, installGuideHidden: false, hideReason: '' });
  assert.deepEqual({ ...after, status: 0 }, { ...before, status: 0 }, 'status 밖의 칸은 건드리지 않습니다');
  assert.equal(readJson(path.join(t.dirs.runs, '2026-12-27.json')).steps[0].name, 'watch');
});

test('사라진 저장소(404)는 설치 안내를 숨깁니다. 다시 나타나도 스스로 풀지 않습니다', async () => {
  const answers = { 'acme/meeting-buddy': 404 };
  const t = setup(['acme/meeting-buddy'], answers);
  const r = await t.run();
  assert.equal(r.hidden.length, 1);
  assert.equal(t.status('acme--meeting-buddy').exists, false);
  assert.equal(t.status('acme--meeting-buddy').installGuideHidden, true);
  const next = nextStatus({ prev: { ...sampleRepo(), status: t.status('acme--meeting-buddy') }, api: api(), checkedAt: AT });
  assert.equal(next.event, 'returned');
  assert.equal(next.status.exists, true);
  assert.equal(next.status.installGuideHidden, true);
  // 계속 없는 날에는 같은 알림을 되풀이하지 않습니다.
  assert.equal(nextStatus({ prev: { status: t.status('acme--meeting-buddy') }, api: null, checkedAt: AT }).event, '');
});

test('주인, 번호, 이름이 바뀌면 숨기고 까닭을 적습니다', () => {
  const check = (over, re) => {
    const { status, event } = nextStatus({ prev: sampleRepo(), api: api(over), checkedAt: AT });
    assert.equal(event, 'changed');
    assert.equal(status.installGuideHidden, true);
    assert.match(status.hideReason, re);
    return status;
  };
  check({ owner: { login: 'newowner' }, full_name: 'newowner/meeting-buddy' }, /주인이 바뀌었습니다\(전: acme, 지금: newowner\)/);
  check({ id: 2002 }, /번호가 바뀌었습니다/);
  assert.equal(check({ full_name: 'acme/renamed' }, /다른 이름\(acme\/renamed\)/).movedTo, 'acme/renamed');
  // 이름에 섞여 온 글은 이름에 쓸 수 있는 글자만 남깁니다.
  assert.doesNotMatch(check({ owner: { login: 'x"><script>' } }, /주인/).hideReason, /[<>"]/);
  // 대소문자만 다른 것은 같은 것으로 봅니다.
  assert.equal(nextStatus({ prev: sampleRepo(), api: api({ owner: { login: 'Acme' }, full_name: 'Acme/Meeting-Buddy' }), checkedAt: AT }).event, '');
});

test('이미 숨긴 것은 그대로 둡니다. 운영자가 받아들인 이름은 다시 숨기지 않습니다', () => {
  const hidden = { exists: true, installGuideHidden: true, hideReason: '예전 사유' };
  assert.deepEqual(nextStatus({ prev: sampleRepo('acme/meeting-buddy', { status: hidden }), api: api(), checkedAt: AT }), { status: { ...hidden, lastCheckedAt: AT }, event: '' });
  const accepted = nextStatus({ prev: sampleRepo('acme/meeting-buddy', { status: { exists: true, installGuideHidden: false, hideReason: '', acceptedFullName: 'acme/renamed' } }), api: api({ full_name: 'acme/renamed' }), checkedAt: AT });
  assert.equal(accepted.status.installGuideHidden, false);
});

test('오늘 목록에 있는 것은 건너뛰고, 오래전에 확인한 것부터 상한만큼 봅니다', async () => {
  const names = ['a/one', 'a/two', 'a/three'];
  const t = setup(names, Object.fromEntries(names.map((n) => [n, { id: 1001, full_name: n, owner: { login: 'a' } }])));
  const r = await t.run(['--max=1'], { snapshot: { items: [{ slug: 'a--one' }] } });
  assert.deepEqual(t.asked, ['a/two']);
  assert.equal(r.left, 1);
});

test('한 곳이 오류로 답하면 그곳만 건너뜁니다. 숨기지 않습니다', async () => {
  const t = setup(['a/one', 'a/two'], { 'a/one': 451, 'a/two': { id: 1001, full_name: 'a/two', owner: { login: 'a' } } });
  const r = await t.run();
  assert.deepEqual([r.ok, r.checked, r.hidden.length], [true, 1, 0]);
  assert.equal(t.status('a--one').installGuideHidden, false);
});

test('호출 한도에 닿으면 멈추고 성공으로, 열쇠가 거절되면 실패로 끝냅니다. 열쇠는 찍지 않습니다', async () => {
  const limited = setup(['a/one'], { 'a/one': 403 }, { headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1798333200' } });
  const r = await limited.run();
  assert.deepEqual([r.ok, r.limited, r.checked], [true, true, 0]);
  const refused = setup(['a/one'], { 'a/one': 401 });
  assert.equal((await refused.run()).ok, false);
  assert.doesNotMatch([...limited.lines, ...refused.lines].join('\n'), /secret-token/);
});

test('승인된 글이 없으면 GitHub를 부르지 않습니다', async () => {
  const t = setup([], {});
  assert.equal((await t.run()).ok, true);
  assert.equal(t.asked.length, 0);
});
