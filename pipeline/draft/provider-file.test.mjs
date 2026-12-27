// 파일 방식 시험: 요청을 파일로 쓰고, 답 파일이 생기면 읽습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../lib/store.mjs';
import { createFileProvider } from './provider-file.mjs';
import { buildClassifyRequest } from './prompts.mjs';
import { requestHash, stagePaths, jobDir } from './jobs.mjs';
import { makeTmp, readJson, writeJson } from './testkit.mjs';

const config = loadConfig();
const req = (readme = '# Tool\n\nSummarizes documents for office workers.\n') => buildClassifyRequest({ fullName: 'acme/tool', description: '', readme, config });

test('요청 파일을 쓰고, 답이 없으면 "답을 기다리는 요청"으로 올립니다', async () => {
  const tmp = makeTmp();
  try {
    const p = createFileProvider({ jobsDir: tmp.jobsDir });
    const r = await p.complete(req(), { slug: 'acme--tool' });
    assert.deepEqual(r, { status: 'pending' });
    const file = path.join(tmp.jobsDir, 'acme--tool', 'classify.request.json');
    const saved = readJson(file);
    assert.equal(saved.slug, 'acme--tool');
    assert.equal(saved.stage, 'classify');
    assert.equal(saved.system, req().system);
    assert.equal(saved.user, req().user);
    assert.deepEqual(saved.schema, req().schema);
    assert.equal(saved.hash, requestHash(req()));
    assert.match(saved.howToAnswer, /classify\.response\.json/);
    assert.equal(p.pending.length, 1);
    assert.equal(p.pending[0].response, path.join(tmp.jobsDir, 'acme--tool', 'classify.response.json'));
    const report = p.pendingReport();
    assert.match(report, /답을 기다리는 요청 1개/);
    assert.ok(report.includes('classify.response.json'));
  } finally {
    tmp.cleanup();
  }
});

test('답 파일을 채운 뒤 다시 돌리면 그 답을 읽습니다(왕복)', async () => {
  const tmp = makeTmp();
  try {
    const first = createFileProvider({ jobsDir: tmp.jobsDir });
    await first.complete(req(), { slug: 'acme--tool' });
    const answer = { tasks: [{ quote: 'Summarizes documents for office workers.', id: 'doc-summary' }] };
    writeJson(first.pending[0].response, answer);
    const second = createFileProvider({ jobsDir: tmp.jobsDir });
    const r = await second.complete(req(), { slug: 'acme--tool' });
    assert.deepEqual(r, { status: 'ok', data: answer, model: 'manual', provider: 'file' });
    assert.equal(second.pending.length, 0);
    assert.equal(second.pendingReport(), '');
  } finally {
    tmp.cleanup();
  }
});

test('요청 내용이 바뀌면(설명서가 바뀌면) 옛 답은 지우고 다시 기다립니다', async () => {
  const tmp = makeTmp();
  try {
    const p = createFileProvider({ jobsDir: tmp.jobsDir });
    await p.complete(req(), { slug: 'acme--tool' });
    const paths = stagePaths(tmp.jobsDir, 'acme--tool', 'classify');
    writeJson(paths.response, { tasks: [] });
    const r = await p.complete(req('# Tool\n\nNow it translates documents instead.\n'), { slug: 'acme--tool' });
    assert.equal(r.status, 'pending');
    assert.equal(fs.existsSync(paths.response), false);
    assert.notEqual(readJson(paths.request).hash, requestHash(req()));
  } finally {
    tmp.cleanup();
  }
});

test('답 파일이 JSON이 아니거나 객체가 아니면 알려 주고 멈춥니다', async () => {
  const tmp = makeTmp();
  try {
    const p = createFileProvider({ jobsDir: tmp.jobsDir });
    await p.complete(req(), { slug: 'acme--tool' });
    const paths = stagePaths(tmp.jobsDir, 'acme--tool', 'classify');
    fs.writeFileSync(paths.response, '{ "tasks": [ ', 'utf8');
    let r = await p.complete(req(), { slug: 'acme--tool' });
    assert.equal(r.status, 'invalid');
    fs.writeFileSync(paths.response, '["not", "an", "object"]', 'utf8');
    r = await p.complete(req(), { slug: 'acme--tool' });
    assert.equal(r.status, 'invalid');
    assert.match(p.pendingReport(), /읽을 수 없는 답 파일 2개/);
  } finally {
    tmp.cleanup();
  }
});

test('slug 나 단계 이름으로 폴더 밖을 가리킬 수 없습니다', async () => {
  const tmp = makeTmp();
  try {
    const p = createFileProvider({ jobsDir: tmp.jobsDir });
    await assert.rejects(p.complete(req(), { slug: '../outside' }));
    await assert.rejects(p.complete(req(), { slug: 'a--b/../../c' }));
    await assert.rejects(p.complete({ ...req(), stage: '../x' }, { slug: 'acme--tool' }));
    assert.throws(() => jobDir(tmp.jobsDir, 'UPPER--Case'));
    assert.equal(fs.existsSync(tmp.jobsDir), false, '아무것도 쓰지 않아야 합니다');
  } finally {
    tmp.cleanup();
  }
});
