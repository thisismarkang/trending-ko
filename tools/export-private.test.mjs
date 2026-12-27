import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { relativize, rewriteHtml, dropVoices, exportPrivate } from './export-private.mjs';

test('사이트 안 주소를 상대 주소로 바꿉니다', () => {
  assert.equal(relativize('/', 'index.html'), 'index.html');
  assert.equal(relativize('/', 'tool/a--b/index.html'), '../../index.html');
  assert.equal(relativize('/tool/a--b/', 'index.html'), 'tool/a--b/index.html');
  assert.equal(relativize('/rank/week/#top', 'rank/index.html'), 'week/index.html#top');
  assert.equal(relativize('/assets/base.css', 'tool/a--b/index.html'), '../../assets/base.css');
  assert.equal(relativize('http://localhost:4321/tool/a--b/', 'index.html', 'http://localhost:4321'), 'tool/a--b/index.html');
});

test('바깥 주소와 화면 안 주소는 그대로 둡니다', () => {
  for (const u of ['https://github.com/a/b', '//evil.example', '#guide', 'mailto:a@b.c', 'https://localhost:43210/x']) assert.equal(relativize(u, 'index.html', 'http://localhost:4321'), u);
});

test('화면에서 남는 "/" 주소가 없고, canonical 은 뺍니다', () => {
  const out = rewriteHtml('<link rel="canonical" href="http://localhost:4321/"><a href="/easy/">쉬운 것</a><script src="/assets/app.js"></script>', 'index.html', 'http://localhost:4321');
  assert.ok(!/canonical/.test(out));
  assert.ok(!/(href|src)="\//.test(out));
  assert.match(out, /href="easy\/index\.html"/);
});

test('의견 구역은 안내 한 줄로 바꾸고, 스크립트와 꾸밈 파일을 뺍니다', () => {
  const out = dropVoices('<link rel="stylesheet" href="/assets/voices.css?v=1"><section class="section voices" id="voices"><h2>이야기</h2><button>글 남기기</button></section><section id="b"><h2>다음</h2></section><script src="/assets/voices.js?v=1" defer></script>');
  assert.ok(!/글 남기기|voices\.(js|css)/.test(out));
  assert.match(out, /<h2>이야기<\/h2>\n<p class="notice" role="note">의견 남기기는 PC의 미리보기에서만/);
  assert.match(out, /<section id="b"><h2>다음<\/h2><\/section>/);
});

test('내보낸 폴더의 모든 상대 링크가 실제 파일을 가리킵니다', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'export-'));
  try {
    const from = path.join(tmp, 'dist');
    fs.mkdirSync(path.join(from, 'easy'), { recursive: true });
    fs.writeFileSync(path.join(from, 'index.html'), '<a href="/easy/">x</a>');
    fs.writeFileSync(path.join(from, 'easy', 'index.html'), '<a href="/">x</a>');
    fs.writeFileSync(path.join(from, 'robots.txt'), 'x');
    const { to, files } = exportPrivate({ from, to: path.join(tmp, 'out'), base: 'http://localhost:4321' });
    assert.deepEqual(files.sort(), ['easy/index.html', 'index.html']);
    for (const f of files) {
      for (const m of fs.readFileSync(path.join(to, f), 'utf8').matchAll(/href="([^"#]+)"/g)) assert.ok(fs.existsSync(path.join(to, path.dirname(f), m[1])), m[1]);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
