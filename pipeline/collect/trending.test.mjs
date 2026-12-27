// Trending 화면 읽기 시험. 저장해 둔 화면(pipeline/fixtures)만 씁니다. 인터넷에 나가지 않습니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DIR } from '../lib/paths.mjs';
import { readText } from '../lib/io.mjs';
import { isValidSlug } from '../lib/slug.mjs';
import { parseTrending, fetchTrending, assertTrendingUrl, toCount, TRENDING_URL } from './trending.mjs';

const html = readText(path.join(DIR.fixtures, 'trending-2026-12-27.html'));

test('저장된 화면에서 15개를 읽고 첫 항목과 숫자가 맞습니다', () => {
  const items = parseTrending(html);
  assert.equal(items.length, 15);
  assert.deepEqual(items[0], {
    rank: 1,
    slug: 'thysrael--horizon',
    fullName: 'Thysrael/Horizon',
    description: '📡 Your own AI-powered news radar. Generates daily briefings in English & Chinese. | 用 AI 构建你专属的新闻雷达',
    language: 'Python',
    starsTotal: 19619,
    forks: 2707,
    starsToday: 1276,
  });
  assert.deepEqual(
    items.map((it) => it.rank),
    Array.from({ length: 15 }, (_, i) => i + 1),
  );
  assert.ok(items.every((it) => isValidSlug(it.slug)));
});

test('다른 줄의 숫자와 이름도 맞습니다', () => {
  const items = parseTrending(html);
  const by = Object.fromEntries(items.map((it) => [it.slug, it]));
  assert.deepEqual(
    [by['nextlevelbuilder--ui-ux-pro-max-skill'].starsTotal, by['nextlevelbuilder--ui-ux-pro-max-skill'].forks, by['nextlevelbuilder--ui-ux-pro-max-skill'].starsToday],
    [173012, 17954, 1299],
  );
  assert.deepEqual(
    [by['sergebulaev--linkedin-skills'].rank, by['sergebulaev--linkedin-skills'].starsTotal, by['sergebulaev--linkedin-skills'].forks, by['sergebulaev--linkedin-skills'].starsToday],
    [11, 7284, 1119, 71],
  );
  assert.equal(items[14].fullName, 'agegr/pi-web');
  assert.equal(items[14].language, 'TypeScript');
  assert.equal(by['opendatalab--mineru'].fullName, 'opendatalab/MinerU'); // 대소문자는 원래대로
});

test('설명이 없는 줄은 빈 글자로 둡니다', () => {
  const items = parseTrending(html);
  assert.equal(items[5].fullName, 'anthropics/claude-code-action');
  assert.equal(items[5].description, '');
  assert.equal(items[5].starsToday, 253);
});

test('저장된 화면에는 시험에 쓰는 목록 줄만 있습니다(사람 목록·추적 표시·그림을 되살리지 않게)', () => {
  assert.ok(html.length < 20_000, `${html.length}자`);
  assert.doesNotMatch(html, /<svg|<img|<script|data-hydro|avatars\.|user_id|Built by/i);
});

test('숫자 읽기: 쉼표, k, 못 읽는 글자', () => {
  assert.equal(toCount(' 19,619 '), 19619);
  assert.equal(toCount('1.2k'), 1200);
  assert.equal(toCount('많음'), null);
  assert.equal(toCount(undefined), null);
});

test('5줄 미만이면 한국어 오류를 던집니다', () => {
  const row = (name) => `<article class="Box-row"><h2><a href="/${name}">x</a></h2></article>`;
  const few = `<html><body>${['a/b', 'c/d', 'e/f'].map(row).join('')}</body></html>`;
  assert.throws(() => parseTrending(few), /3줄밖에 읽지 못했습니다/);
  assert.throws(() => parseTrending(''), /비어 있습니다/);
  assert.throws(() => parseTrending('<html><body>로그인하세요</body></html>'), /0줄밖에/);
});

test('이름을 못 읽으면 한국어 오류를 던집니다', () => {
  const row = (href) => `<article class="Box-row"><h2><a href="${href}">x</a></h2></article>`;
  const bad = `<html><body>${['/a/b', '/c/d', '/e/f', '/g/h', '/not-a-repo', '/i/j'].map(row).join('')}</body></html>`;
  assert.throws(() => parseTrending(bad), /5번째 줄에서 저장소 이름을 읽지 못했습니다/);
});

test('숫자를 못 읽으면 null, 언어가 없으면 빈 글자', () => {
  const row = (name) => `<article class="Box-row"><h2><a href="/${name}">x</a></h2><p> 설명  한 줄 </p></article>`;
  const items = parseTrending(`<html><body>${['a/b', 'c/d', 'e/f', 'g/h', 'i/j'].map(row).join('')}</body></html>`);
  assert.equal(items.length, 5);
  assert.deepEqual(items[0], { rank: 1, slug: 'a--b', fullName: 'a/b', description: '설명 한 줄', language: '', starsTotal: null, forks: null, starsToday: null });
});

test('fetchTrending 은 정확히 https://github.com/trending 만 한 번 요청합니다', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    return new Response(html, { status: 200 });
  };
  const { items } = await fetchTrending({ fetchImpl, userAgent: 'test-agent' });
  assert.equal(items.length, 15);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, 'https://github.com/trending');
  assert.equal(seen[0].url, TRENDING_URL);
  assert.equal(seen[0].init.headers['User-Agent'], 'test-agent');
  assert.equal(seen[0].init.redirect, 'manual');
});

test("주소에 '?'가 있으면 요청하지 않고 던집니다", async () => {
  let called = 0;
  const fetchImpl = async () => {
    called++;
    return new Response(html, { status: 200 });
  };
  await assert.rejects(() => fetchTrending({ fetchImpl, url: 'https://github.com/trending?since=weekly' }), /물음표/);
  await assert.rejects(() => fetchTrending({ fetchImpl, url: 'https://github.com/trending/python' }), /하나만 요청/);
  assert.throws(() => assertTrendingUrl('https://github.com/trending?spoken_language_code=ko'), /물음표/);
  assert.equal(called, 0);
});

test('GitHub가 200이 아닌 답을 주면 한국어 오류로 실패합니다', async () => {
  await assert.rejects(() => fetchTrending({ fetchImpl: async () => new Response('', { status: 429 }) }), /429번으로 답함/);
  await assert.rejects(
    () =>
      fetchTrending({
        fetchImpl: async () => {
          throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
        },
      }),
    /연결 실패: ENOTFOUND/,
  );
});
