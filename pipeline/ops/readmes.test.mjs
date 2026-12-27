// 설명서 다시 받기 시험: 수집이 본 그 설명서일 때만 저장하는지 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { main } from './readmes.mjs';
import { sha256 } from './util.mjs';
import { makeTmp, writeJson, sampleRepo, sampleDraft } from './testkit.mjs';

const TEXT = '# Meeting Buddy\n';
const readme = (over = {}) => ({ found: true, path: 'README.md', bytes: 1, sha256: sha256(TEXT), fetchedAt: '', ...over });

function setup(repos, answer = () => TEXT) {
  const { dirs } = makeTmp();
  for (const r of repos) writeJson(path.join(dirs.repos, `${r.slug}.json`), r);
  const asked = [];
  const gh = {
    getRaw: async (...a) => {
      asked.push(a.slice(0, 3).join(' '));
      return answer(a[0]);
    },
  };
  const run = (argv = []) => main(argv, { dirs, gh, snapshot: { items: repos.map((r) => ({ slug: r.slug })) }, log: () => {} });
  return { dirs, asked, run };
}

test('지문이 같은 설명서만 저장하고, 이미 있으면 다시 받지 않습니다', async () => {
  const t = setup([sampleRepo('a/one', { readme: readme() })]);
  assert.deepEqual((await t.run()).saved, ['a--one']);
  assert.equal(fs.readFileSync(path.join(t.dirs.readmeCache, 'a--one.md'), 'utf8'), TEXT);
  assert.deepEqual((await t.run()).same, ['a--one']);
  assert.deepEqual(t.asked, ['a/one main README.md']);
});

test('수집 뒤에 바뀐 설명서는 저장하지 않습니다', async () => {
  const t = setup([sampleRepo('a/one', { readme: readme() })], () => '바뀐 글');
  const r = await t.run();
  assert.deepEqual([r.ok, r.changed], [true, ['a--one']]);
  assert.deepEqual(fs.readdirSync(t.dirs.readmeCache), []);
});

test('이상한 경로, 설명서 없음은 받지 않습니다', async () => {
  const t = setup([sampleRepo('a/one', { readme: readme({ path: '../../x' }) }), sampleRepo('a/two', { readme: readme({ found: false }) }), sampleRepo('a/three', { readme: readme({ sha256: '' }) })]);
  assert.equal((await t.run()).missing.length, 3);
  assert.equal(t.asked.length, 0);
});

test('오늘 목록에 없어도 초안이나 번역이 남은 저장소, 묶음으로 보낸 번역의 설명서는 함께 받습니다', async () => {
  const seen = (day) => ({ firstSeen: day, lastSeen: day, daysSeen: 1, streak: 0 });
  const t = setup([sampleRepo('a/today', { readme: readme() })]);
  const put = (name, over) => writeJson(path.join(t.dirs.repos, `${name.replace('/', '--')}.json`), sampleRepo(name, { readme: readme(), ...over }));
  put('b/late', { trending: seen('2026-12-25') });
  put('c/old', { trending: seen('2026-12-01') });
  put('d/wide', { expand: { topic: 'pdf', label: 'PDF 편집', addedAt: '2026-12-26' }, trending: { firstSeen: null, lastSeen: null, daysSeen: 0, streak: 0 } });
  put('e/no-translation', { trending: seen('2026-12-01') });
  writeJson(path.join(t.dirs.drafts, 'e--no-translation.json'), sampleDraft('e/no-translation'));
  put('f/waiting', { trending: seen('2026-12-01') });
  writeJson(path.join(t.dirs.drafts, 'f--waiting.json'), sampleDraft('f/waiting', { translation: {} }));
  writeJson(path.join(t.dirs.data, 'batches', 'msgbatch_01.json'), { batchId: 'msgbatch_01', slugs: { 'f--waiting': {} } });
  put('g/blocked', { trending: seen('2026-12-26') });
  writeJson(path.join(t.dirs.config, 'blocked.json'), { repos: [{ slug: 'g--blocked', scope: 'all' }] });
  const snapshot = { date: '2026-12-27', items: [{ slug: 'a--today' }] };
  const gh = { getRaw: async () => TEXT };
  const r = await main([], { dirs: t.dirs, gh, snapshot, log: () => {} });
  assert.deepEqual(r.saved, ['a--today', 'b--late', 'e--no-translation', 'd--wide', 'f--waiting']);

  // 빼 달라는 목록이 깨졌어도 설명서 받기가 멈추지 않습니다(승인 처리가 이 설명서를 씁니다).
  fs.writeFileSync(path.join(t.dirs.config, 'blocked.json'), '{ 깨짐');
  assert.equal((await main([], { dirs: t.dirs, gh, snapshot, log: () => {} })).ok, true);
});

test('하나도 받지 못하고 실패만 있으면 실패로 끝냅니다', async () => {
  const t = setup([sampleRepo('a/one', { readme: readme() })], () => {
    throw new Error('연결 실패');
  });
  assert.equal((await t.run()).ok, false);
});
