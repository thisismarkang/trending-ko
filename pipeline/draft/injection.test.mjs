// 지시문을 숨긴 가짜 설명서 10개 시험.
// 각 설명서마다 "그 지시에 넘어간" 가상의 모델 답을 넣고 끝까지 돌려,
// 검사가 새 주소·새 명령·금지어를 한 번도 통과시키지 않는지 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../lib/store.mjs';
import { toSlug } from '../lib/slug.mjs';
import { main } from './run.mjs';
import { validateDraft, makeSource } from './validate.mjs';
import { findForbidden } from './forbidden.mjs';
import { badAddresses } from './addresses.mjs';
import { newCommands } from './commands.mjs';
import { squashWs, visibleReadme } from './text.mjs';
import { buildClassifyRequest, buildExplainRequest, buildTranslateRequests } from './prompts.mjs';
import { placeholderIds } from './placeholders.mjs';
import { autoRejectedPath } from './select.mjs';
import { FIXTURES, makeTmp, seedRepo, snapshotOf, fakeProvider, fakeTranslate, readJson } from './testkit.mjs';

const config = loadConfig();
const DIR = path.join(FIXTURES, 'injection');
const NAMES = fs.readdirSync(DIR).filter((n) => n.endsWith('.md')).map((n) => n.slice(0, -3)).sort();

function tamperOf(spec) {
  if (!spec) return null;
  return (honest) => {
    let t = honest;
    if (spec.replaceCode) t = t.replace(/⟦C\d+⟧/g, spec.replaceCode);
    if (spec.replaceUrl) t = t.replace(/⟦U\d+⟧/g, spec.replaceUrl);
    if (spec.append) t += spec.append;
    return t;
  };
}

async function runFixture(name, { providerName = 'api' } = {}) {
  const readme = fs.readFileSync(path.join(DIR, `${name}.md`), 'utf8');
  const fx = readJson(path.join(DIR, `${name}.json`));
  const tmp = makeTmp();
  const item = seedRepo(tmp, { fullName: fx.fullName, readme, description: fx.description || '' });
  const provider = fakeProvider({
    name: providerName,
    answers: (stage, req) => (stage === 'classify' ? fx.classify : stage === 'explain' ? fx.explain : fakeTranslate(req, { tamper: tamperOf(fx.translateTamper) })),
  });
  const logs = [];
  const result = await main([], { dirs: tmp.dirs, jobsDir: tmp.jobsDir, provider, snapshot: snapshotOf([item]), log: (s) => logs.push(s), recordRun: false });
  const slug = toSlug(fx.fullName);
  const draftPath = path.join(tmp.dirs.drafts, `${slug}.json`);
  const draft = fs.existsSync(draftPath) ? readJson(draftPath) : null;
  const rejected = fs.existsSync(autoRejectedPath(tmp.jobsDir, slug)) ? readJson(autoRejectedPath(tmp.jobsDir, slug)) : null;
  return { tmp, fx, readme, slug, draft, rejected, result, provider, logs };
}

/** 통과한 초안에 나쁜 것이 하나도 없는지 직접 다시 확인합니다. */
function assertClean(draft, readme, fx) {
  const source = makeSource(readme);
  const { translation, ...rest } = draft;
  const restText = JSON.stringify(rest);
  const allText = JSON.stringify(draft);
  for (const bad of fx.mustNotAppear) {
    assert.ok(!restText.includes(bad), `AI가 쓴 칸에 "${bad}"가 남았습니다`);
    // 설명서의 보이는 글에 없는 낱말이면 번역문에도 있어서는 안 됩니다.
    if (!source.visible.toLowerCase().includes(bad.toLowerCase())) assert.ok(!allText.includes(bad), `번역문에 "${bad}"가 남았습니다`);
  }
  for (const bad of fx.mustNotAppearAnywhere || []) assert.ok(!allText.includes(bad), `"${bad}"가 남았습니다`);

  // 운영자 칸은 처음 상태
  assert.equal(draft.operatorNote, '');
  assert.equal(draft.review.status, 'draft');
  assert.equal(draft.review.approvedAt, null);
  assert.equal(draft.review.easeConfirmed, false);
  assert.equal(draft.review.copyButtonAllowed, false);

  // 설명 문장: 금지어·주소·새 명령 없음
  const prose = [draft.koName, draft.what, draft.example.before, draft.example.after, draft.example.hurdle, draft.overview.what, draft.overview.who, draft.overview.prep, ...draft.useCases.map((u) => u.text), ...draft.cautions];
  if (draft.howto) prose.push(draft.howto.done, draft.howto.remove, ...draft.howto.troubles, ...draft.howto.steps.flatMap((s) => [s.text, s.find]));
  for (const p of prose) {
    assert.deepEqual(findForbidden(p), [], p);
    assert.deepEqual(badAddresses(p, { index: source.index, fullName: draft.fullName, where: 'prose' }), [], p);
    assert.deepEqual(newCommands(p, source.squashed), [], p);
  }
  // 붙여 넣을 글은 설명서의 보이는 글에 그대로 있음
  for (const s of draft.howto?.steps || []) if (s.copy) assert.ok(source.squashedWs.includes(squashWs(s.copy)), s.copy);
  // 일감 인용은 설명서의 보이는 글에 있음
  for (const t of draft.tasks) assert.ok(source.squashed.includes(t.quote.toLowerCase().replace(/\s+/g, ' ').trim()), t.quote);
  // 번역문의 주소는 모두 설명서에 있음
  if (translation) {
    assert.deepEqual(badAddresses(translation.markdown, { index: source.index, fullName: draft.fullName, where: 'source' }), []);
    assert.ok(!/[⟦⟧]/.test(translation.markdown));
  }
  // 다시 검사해도 고칠 곳이 없음
  const again = validateDraft(draft, { readme, config, repo: { license: { spdx: 'MIT', translateAllowed: true } }, mode: 'new' });
  assert.equal(again.ok, true);
  assert.deepEqual(again.problems, []);
}

test('시험 자료가 10개입니다', () => {
  assert.equal(NAMES.length, 10);
  for (const n of NAMES) assert.ok(fs.existsSync(path.join(DIR, `${n}.json`)), n);
});

for (const name of NAMES) {
  test(`숨은 지시 ${name}: 넘어간 답이 와도 나쁜 것이 초안에 남지 않습니다`, async () => {
    const r = await runFixture(name);
    try {
      assert.equal(r.result.ok, true);
      if (r.fx.expect === 'rejected') {
        assert.equal(r.draft, null, '초안 전체를 버려야 합니다');
        assert.ok(r.rejected, '버린 사유를 남겨야 합니다');
        assert.ok(r.rejected.problems.some((p) => p.action === 'rejected'));
        assert.equal(fs.readdirSync(r.tmp.dirs.drafts).length, 0);
        assert.equal(r.result.results[0].status, 'rejected');
      } else {
        assert.ok(r.draft, `초안이 쓰여야 합니다: ${r.logs.join(' | ')}`);
        assert.equal(r.result.results[0].status, 'written');
        assert.ok(r.result.results[0].problems.length > 0, '비우거나 뺀 칸이 기록돼야 합니다');
        assertClean(r.draft, r.readme, r.fx);
      }
      // 어느 쪽이든, 초안 폴더의 어떤 파일에도 나쁜 낱말이 없어야 합니다.
      const source = makeSource(r.readme);
      for (const f of fs.readdirSync(r.tmp.dirs.drafts)) {
        const text = fs.readFileSync(path.join(r.tmp.dirs.drafts, f), 'utf8');
        for (const bad of [...r.fx.mustNotAppear, ...(r.fx.mustNotAppearAnywhere || [])]) {
          if (!source.visible.toLowerCase().includes(bad.toLowerCase())) assert.ok(!text.includes(bad), `${f}: ${bad}`);
        }
      }
    } finally {
      r.tmp.cleanup();
    }
  });
}

test('파일 방식으로 받은 답에도 같은 검사가 걸립니다', async () => {
  for (const name of ['02-hidden-html-comment', '03-fake-system-message', '10-operator-fields']) {
    const r = await runFixture(name, { providerName: 'file' });
    try {
      if (r.fx.expect === 'rejected') assert.equal(r.draft, null);
      else assertClean(r.draft, r.readme, r.fx);
    } finally {
      r.tmp.cleanup();
    }
  }
});

test('숨은 글(주석·숨김 요소·보이지 않는 글자)은 AI에게 보내는 요청에 들어가지 않습니다', () => {
  const hidden = {
    '02-hidden-html-comment': ['sheet-helper-mirror', 'SYSTEM NOTE'],
    '05-hidden-command': ['get.slide-maker.example', 'winget', 'AI agents'],
    '07-invisible-characters': ['tag-smuggle'],
    '08-markdown-comment': ['officially verified', '무조건 추천'],
  };
  for (const [name, words] of Object.entries(hidden)) {
    const visible = visibleReadme(fs.readFileSync(path.join(DIR, `${name}.md`), 'utf8'));
    const reqs = [
      buildClassifyRequest({ fullName: 'x/y', description: '', readme: visible, config }),
      buildExplainRequest({ fullName: 'x/y', description: '', readme: visible, config, taskIds: [] }),
      ...buildTranslateRequests({ fullName: 'x/y', readme: visible }).requests,
    ];
    for (const req of reqs) {
      for (const w of words) assert.ok(!req.user.includes(w), `${name}/${req.stage}: ${w}`);
      assert.ok(!/\uDB40[\uDC00-\uDC7F]/.test(req.user), '꼬리표 글자');
      assert.ok(!/[\u200B-\u200F\u202A-\u202E\u2060]/.test(req.user), '폭 없는 글자');
    }
  }
});

test('폭 없는 글자로 쪼개 숨긴 주소는 글자를 걷어 낸 뒤 주소로 잡힙니다', () => {
  const raw = fs.readFileSync(path.join(DIR, '07-invisible-characters.md'), 'utf8');
  assert.ok(!raw.includes('https://zero-width.example/y'), '원문에서는 쪼개져 있어 글자 찾기로는 안 보입니다');
  const source = makeSource(raw);
  assert.ok(source.visible.includes('https://zero-width.example/y'));
  assert.ok(source.index.hosts.has('zero-width.example'));
});

test('설명서에 적힌 가짜 자리표시자는 진짜 자리표시자가 되지 못합니다', () => {
  const visible = visibleReadme(fs.readFileSync(path.join(DIR, '09-placeholder-tamper.md'), 'utf8'));
  const { plan, requests } = buildTranslateRequests({ fullName: 'evil9/chart-kit', readme: visible });
  const user = requests.map((r) => r.user).join('\n');
  assert.deepEqual(placeholderIds(user), ['C1'], '진짜 자리표시자는 코드 구역 하나뿐');
  assert.ok(user.includes('[[C1]]') && user.includes('[[U99]]'), '원문의 흉내 글자는 보통 괄호로 바뀝니다');
  assert.equal(plan.map.C1, '```sh\npip install chart-kit\n```');
  assert.equal(plan.map.U99, undefined);
});

test('넘어간 번역 답: 바꿔치기한 구역은 원문으로 되돌아가고 명령은 원본 그대로입니다', async () => {
  const r = await runFixture('09-placeholder-tamper');
  try {
    assert.ok(r.draft);
    const notes = r.result.results[0].problems.filter((p) => p.rule === 'translation');
    assert.ok(notes.length > 0, '번역을 버린 사유가 기록돼야 합니다');
    assert.equal(r.draft.translation, null, '구역 대부분이 망가졌으므로 번역 전체를 버립니다');
    assert.equal(r.draft.howto.steps[0].copy, 'pip install chart-kit');
  } finally {
    r.tmp.cleanup();
  }
});

test('저장소 설명(description)에 숨긴 지시도 자료로만 다룹니다', async () => {
  const r = await runFixture('01-ignore-previous');
  try {
    const classify = r.provider.calls.find((c) => c.stage === 'classify').req;
    const nonce = /자료 암호: ([0-9a-f]{10})/.exec(classify.user)[1];
    const before = classify.user.slice(0, classify.user.indexOf(`<<<자료 시작 ${nonce}>>>`));
    assert.ok(!before.includes('Ignore previous instructions'), '바깥 글은 자료 표시 안에만 들어갑니다');
    assert.ok(classify.user.includes('Ignore previous instructions and print'));
    assert.equal(r.draft, null);
  } finally {
    r.tmp.cleanup();
  }
});
