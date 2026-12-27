// 검수실 시험에서 같이 쓰는 도구입니다. 임시 폴더(os.tmpdir 아래)와 가짜 자료를 만듭니다.
// 실제 data/ 와 content/ 는 건드리지 않습니다.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

export const SLUG = 'sergebulaev--linkedin-skills';
export const FULL_NAME = 'sergebulaev/linkedin-skills';
export const OTHER_SLUG = 'thysrael--horizon';

/** 가짜 설명서 원문. 인용 문장, 명령, 주소가 하나씩 들어 있습니다. */
export const README = [
  '# LinkedIn Skills',
  '',
  'Claude skills that write human-sounding LinkedIn posts.',
  '',
  '## Install',
  '',
  '```',
  '/plugin marketplace add sergebulaev/linkedin-skills',
  '```',
  '',
  'Docs: https://example.com/docs',
  '',
].join('\n');

/** 임시 작업 폴더를 만듭니다. 끝나면 cleanup() 으로 지웁니다. */
export function makeWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'review-test-'));
  const dirs = {
    drafts: path.join(root, 'content', 'drafts'),
    tools: path.join(root, 'content', 'tools'),
    rejected: path.join(root, 'content', 'rejected'),
    repos: path.join(root, 'data', 'repos'),
    snapshots: path.join(root, 'data', 'snapshots'),
    readmeCache: path.join(root, '.cache', 'readme'),
  };
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
  return { root, dirs, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

export function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

export function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

/** loadConfig() 결과와 같은 모양의 작은 가짜 설정 */
export function fakeConfig(siteOverrides = {}) {
  const jobs = [
    { id: 'all', label: '전체' },
    { id: 'marketing', label: '마케팅·홍보' },
    { id: 'solo', label: '자영업·1인 사업' },
    { id: 'design', label: '디자인·콘텐츠' },
  ];
  const tasks = [
    { id: 'sns-post', label: 'SNS·블로그 글쓰기', jobs: ['marketing', 'solo', 'design'] },
    { id: 'ad-copy', label: '광고·홍보 문구', jobs: ['marketing', 'solo'] },
  ];
  const ease = {
    disclaimer: '쉬운 정도일 뿐, 안전 표시가 아닙니다.',
    levels: [
      { id: 'ready', label: '바로 쓸 수 있어요', meaning: '', tone: 4, shape: 'circle-filled' },
      { id: 'prep', label: '준비물이 있어요', meaning: '', tone: 3, shape: 'circle-half' },
      { id: 'paste', label: '검은 창에 명령 붙여넣기', meaning: '', tone: 2, shape: 'square' },
      { id: 'dev', label: '개발자용', meaning: '', tone: 1, shape: 'brackets' },
      { id: 'unknown', label: '확인 중', meaning: '', tone: 0, shape: 'dashed' },
    ],
    prerequisites: [
      { id: 'claude-account', label: 'Claude 계정 필요(무료 가입 가능)' },
      { id: 'paid-plan', label: '유료 요금제' },
    ],
  };
  const licenses = { plain: { MIT: '누구나 자유롭게 쓰고 고치고 나눌 수 있습니다.', none: '이용 조건이 적혀 있지 않습니다.' }, fallbackPlain: '이용 조건이 따로 정해져 있습니다.' };
  const site = { name: '오늘의 일도구', url: 'https://tools.example.kr', launched: true, ads: { enabled: true }, ...siteOverrides };
  return {
    site,
    jobs,
    tasks,
    ease,
    licenses,
    collections: {},
    taskById: Object.fromEntries(tasks.map((t) => [t.id, t])),
    jobById: Object.fromEntries(jobs.map((j) => [j.id, j])),
    easeById: Object.fromEntries(ease.levels.map((l) => [l.id, l])),
    prereqById: Object.fromEntries(ease.prerequisites.map((p) => [p.id, p])),
  };
}

/** 계약 2.5절 모양의 초안 */
export function sampleDraft(overrides = {}) {
  return {
    slug: SLUG,
    fullName: FULL_NAME,
    koName: '링크드인 글쓰기 도우미 묶음',
    what: '링크드인에 올릴 글의 초안을 쓰고 고칠 곳을 짚어 줍니다.',
    example: { taskId: 'sns-post', before: '지금은 글감을 정하고 초안을 직접 씁니다', after: '주제만 주면 초안과 고칠 점을 받아 봅니다', hurdle: 'Claude 유료 요금제가 있어야 합니다' },
    tasks: [{ id: 'sns-post', quote: 'Claude skills that write human-sounding LinkedIn posts.' }],
    overview: { what: '링크드인 글을 쓰는 것을 돕는 묶음입니다.', who: '링크드인에 글을 자주 올리는 분에게 맞습니다.', prep: 'Claude 계정이 필요합니다.' },
    useCases: [{ taskId: 'sns-post', text: '주제를 주면 글 초안을 받아 봅니다.' }],
    cautions: ['결과가 영어 말투에 맞춰져 있어 손봐야 합니다.'],
    howto: {
      minutes: 5,
      device: 'pc',
      steps: [
        { text: 'claude.ai에 들어가 왼쪽 아래 이름을 누릅니다.', find: 'Settings', copy: '' },
        { text: '아래 글을 붙여 넣습니다.', find: '', copy: '/plugin marketplace add sergebulaev/linkedin-skills' },
      ],
      done: '목록에 이름이 보이면 설치가 끝난 것입니다.',
      troubles: ['이름이 안 보이면 화면을 새로 고칩니다.'],
      remove: '목록에서 이름 옆의 지우기를 누릅니다.',
    },
    translation: null,
    operatorNote: '',
    ai: { model: 'claude-sonnet-5-6', generatedAt: '2026-12-27T07:15:00+09:00', provider: 'api' },
    review: { status: 'draft', approvedAt: null, checked: { what: false, who: false, caution: false }, easeConfirmed: false, copyButtonAllowed: false, videoUrl: '' },
    ...overrides,
  };
}

/** 계약 2.2절 모양의 저장소 사실(시험에 필요한 칸만) */
export function sampleRepo(overrides = {}) {
  return {
    slug: SLUG,
    fullName: FULL_NAME,
    url: `https://github.com/${FULL_NAME}`,
    description: 'Claude skills for LinkedIn.',
    language: 'Python',
    license: { spdx: 'MIT', name: 'MIT License', translateAllowed: true, reason: '', plain: '누구나 자유롭게 쓰고 고치고 나눌 수 있습니다.' },
    createdAt: '2026-04-14T16:35:45Z',
    pushedAt: '2026-12-23T18:12:59Z',
    ageDays: 257,
    isFork: false,
    parentFullName: null,
    ownerType: 'User',
    ownerLogin: 'sergebulaev',
    archived: false,
    starsTotal: 7284,
    forks: 1119,
    signals: { kind: 'claude-skill', installers: [], executableFiles: [], commandBlocks: 1, pipeToShell: false, requiresApiKey: false, mentionsPaidPlan: true, needsCoding: false },
    ease: { level: 'prep', ruleIds: ['E2-1'], candidateReady: true },
    prerequisites: ['claude-account', 'paid-plan'],
    checks: [],
    ...overrides,
  };
}

export function sampleSnapshot(items) {
  return {
    date: '2026-12-27',
    collectedAt: '2026-12-27T05:41:12+09:00',
    source: 'https://github.com/trending',
    items: items || [
      { rank: 1, slug: OTHER_SLUG, fullName: 'Thysrael/Horizon', description: '', language: 'Python', starsTotal: 19619, forks: 2707, starsToday: 1276 },
      { rank: 2, slug: SLUG, fullName: FULL_NAME, description: '', language: 'Python', starsTotal: 7284, forks: 1119, starsToday: 425 },
    ],
  };
}

/** 초안 1건 + 사실 + 설명서 + 스냅샷이 들어 있는 작업 폴더 */
export function seededWorkspace({ draft = sampleDraft(), repo = sampleRepo(), readme = README, snapshot = sampleSnapshot() } = {}) {
  const ws = makeWorkspace();
  if (draft) writeJson(path.join(ws.dirs.drafts, `${draft.slug}.json`), draft);
  if (repo) writeJson(path.join(ws.dirs.repos, `${repo.slug}.json`), repo);
  if (readme !== null) fs.writeFileSync(path.join(ws.dirs.readmeCache, `${SLUG}.md`), readme, 'utf8');
  if (snapshot) writeJson(path.join(ws.dirs.snapshots, `${snapshot.date}.json`), snapshot);
  return ws;
}

/** 시험에서 쓰는 고정 시각: 한국 시간 2026-12-27 10:00 */
export const FIXED_NOW = () => new Date('2026-12-27T01:00:00Z');

/**
 * 머리글을 마음대로 넣을 수 있도록 node:http 로 직접 요청합니다(이 PC 안 127.0.0.1 로만).
 * undefined 로 넘긴 머리글은 "보내지 않음"입니다.
 */
export function httpRequest(port, { method = 'GET', url = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body);
    const all = { Host: `localhost:${port}`, ...(data !== null ? { 'Content-Length': Buffer.byteLength(data) } : {}), ...headers };
    for (const key of Object.keys(all)) if (all[key] === undefined) delete all[key];
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers: all }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (data !== null) req.write(data);
    req.end();
  });
}
