// 미리보기 서버가 이 PC의 주소로 온 요청만 받는지 봅니다. 화면과 파일을 보내는 시험은 build/preview.test.mjs 에 있습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createPreviewServer } from './preview.mjs';

test('Host 가 localhost 나 127.0.0.1 이 아니면 보여 주지 않습니다', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'preview-host-'));
  fs.writeFileSync(path.join(root, 'index.html'), '검수 전 초안');
  const server = createPreviewServer({ root });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const { port } = server.address();
  const get = (Host) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/', headers: { Host } }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode, body }));
      });
      req.on('error', reject);
      req.end();
    });
  for (const ok of [`localhost:${port}`, `127.0.0.1:${port}`, `LOCALHOST:${port}`]) assert.deepEqual(await get(ok), { status: 200, body: '검수 전 초안' }, ok);
  for (const bad of ['evil.example', `evil.example:${port}`, 'localhost', `localhost:${port + 1}`, `localhost:${port}.evil.example`]) {
    const r = await get(bad);
    assert.equal(r.status, 403, bad);
    assert.doesNotMatch(r.body, /초안/, bad);
  }
});
