// 시험에서 함께 쓰는 도우미입니다. 시험 파일이 아닙니다(이름이 test- 로 시작하거나 .test.mjs 로 끝나지 않게 둡니다).
// 실제 data/ 와 content/ 를 건드리지 않도록 임시 폴더(os.tmpdir 아래)만 씁니다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toSlug } from '../lib/slug.mjs';
import { sha256 } from './text.mjs';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURES = path.join(HERE, 'fixtures');

/** 임시 작업 폴더를 만들고 DIR 과 같은 이름의 경로 묶음을 돌려줍니다. */
export function makeTmp() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'draft-test-'));
  const dirs = {
    config: path.join(root, 'config'),
    data: path.join(root, 'data'),
    snapshots: path.join(root, 'data', 'snapshots'),
    repos: path.join(root, 'data', 'repos'),
    licenses: path.join(root, 'data', 'licenses'),
    runs: path.join(root, 'data', 'runs'),
    content: path.join(root, 'content'),
    drafts: path.join(root, 'content', 'drafts'),
    tools: path.join(root, 'content', 'tools'),
    rejected: path.join(root, 'content', 'rejected'),
    cache: path.join(root, '.cache'),
    readmeCache: path.join(root, '.cache', 'readme'),
  };
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
  return { root, dirs, jobsDir: path.join(dirs.cache, 'draft-jobs'), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

export function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

export function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

/** 번역문의 짝이 되는 이용 조건 원문(계약 2.7) */
export function licenseDoc(fullName, extra = {}) {
  return { slug: toSlug(fullName), spdx: 'MIT', url: `https://github.com/${fullName}/blob/main/LICENSE`, copyright: ['Copyright (c) 2026 Acme'], text: 'MIT License\n\nCopyright (c) 2026 Acme\n', notice: '', fetchedAt: '2026-12-27T05:42:10+09:00', ...extra };
}

/** 가짜 저장소 하나를 임시 폴더에 차립니다(설명서, 저장소 사실, 번역이 허락되면 이용 조건 원문). 스냅샷 항목을 돌려줍니다. */
export function seedRepo(tmp, { fullName, readme, translateAllowed = true, level = 'prep', starsToday = 100, rank = 1, description = '', withFacts = true }) {
  const slug = toSlug(fullName);
  fs.writeFileSync(path.join(tmp.dirs.readmeCache, `${slug}.md`), readme, 'utf8');
  if (withFacts && translateAllowed) writeJson(path.join(tmp.dirs.licenses, `${slug}.json`), licenseDoc(fullName));
  if (withFacts) {
    writeJson(path.join(tmp.dirs.repos, `${slug}.json`), {
      slug,
      fullName,
      url: `https://github.com/${fullName}`,
      description,
      license: translateAllowed
        ? { spdx: 'MIT', name: 'MIT License', translateAllowed: true, reason: '', plain: '누구나 자유롭게 쓰고 고치고 나눌 수 있습니다.' }
        : { spdx: null, name: '', translateAllowed: false, reason: '이용 조건이 적혀 있지 않습니다.', plain: '' },
      readme: { found: true, path: 'README.md', bytes: Buffer.byteLength(readme), sha256: sha256(readme) },
      ease: { level, ruleIds: [], candidateReady: false },
      prerequisites: ['claude-account'],
      checks: [],
    });
  }
  return { rank, slug, fullName, description, language: '', starsTotal: 1000, forks: 10, starsToday };
}

export function snapshotOf(items) {
  return { date: '2026-12-27', collectedAt: '2026-12-27T05:41:12+09:00', source: 'https://github.com/trending', items };
}

/** 번역 요청(user 글)에서 구역을 꺼냅니다. [{ id, text }] */
export function sectionsOf(req) {
  const out = [];
  const re = /^\[\[구역 (s\d+) [0-9a-f]+\]\]\n([\s\S]*?)(?=\n\n\[\[구역 s\d+ [0-9a-f]+\]\]\n|\n<<<자료 끝 )/gm;
  let m;
  while ((m = re.exec(req.user)) !== null) out.push({ id: m[1], text: m[2] });
  return out;
}

/**
 * 가짜 번역기: 영어 낱말을 "한글"로 바꿉니다. 자리표시자와 마크다운 모양은 그대로 둡니다.
 * tamper(구역글, id)를 주면 그 결과를 답으로 씁니다(지시에 넘어간 모델 흉내).
 */
export function fakeTranslate(req, { tamper = null } = {}) {
  return {
    sections: sectionsOf(req).map((s) => {
      const honest = s.text.replace(/[A-Za-z]{2,}/g, '한글');
      return { id: s.id, ko: tamper ? tamper(honest, s.id, s.text) : honest, state: 'translated' };
    }),
  };
}

/**
 * 가짜 방식. answers(stage, req)가 돌려준 값을 그 단계의 답으로 씁니다.
 * 답이 undefined면 "답 기다림"으로 칩니다. 부른 요청은 calls에 쌓입니다.
 */
export function fakeProvider({ name = 'api', answers }) {
  const calls = [];
  return {
    name,
    calls,
    async complete(req, { slug }) {
      calls.push({ slug, stage: req.stage, req });
      const data = answers(req.stage, req, slug);
      if (data === undefined) return { status: 'pending' };
      return { status: 'ok', data: structuredClone(data), model: name === 'api' ? req.model : 'manual', provider: name };
    },
  };
}

/** 가짜 fetch 응답 하나 */
export function jsonResponse(status, body, headers = {}) {
  const h = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (k) => (h.has(String(k).toLowerCase()) ? h.get(String(k).toLowerCase()) : null) },
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

/** Messages API의 성공 응답 모양 */
export function messageOf(data, { model = 'claude-sonnet-5-6', stop = 'end_turn', usage = { input_tokens: 1000, output_tokens: 500 } } = {}) {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model,
    content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data) }],
    stop_reason: stop,
    stop_sequence: null,
    usage,
  };
}
