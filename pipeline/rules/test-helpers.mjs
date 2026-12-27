// 시험에서만 쓰는 도우미입니다. 가짜 저장소 자료를 만들고, 설정 파일 두 개만 읽습니다.
// (판정 함수 evaluate 자체는 파일을 읽지 않습니다. 설정은 시험이 읽어서 넣어 줍니다.)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

const readJsonFile = (...parts) => JSON.parse(fs.readFileSync(path.join(ROOT, ...parts), 'utf8'));

/** 실제 config 의 ease.json 과 licenses.json 만 읽은 설정 */
export const realConfig = Object.freeze({
  ease: readJsonFile('config', 'ease.json'),
  licenses: readJsonFile('config', 'licenses.json'),
});

/** 실제 본보기: GitHub '/repos/sergebulaev/linkedin-skills' 응답 */
export const fixtureApi = () => readJsonFile('pipeline', 'fixtures', 'api-repo-linkedin-skills.json');

/** 시험의 기준 시각(한국 시간 2026-12-27 낮) */
export const NOW = '2026-12-27T03:00:00Z';

/** 판정에 걸리는 낱말이 없는, 길이만 채우는 설명 글 */
export const FILLER = [
  'This project helps people turn their weekly notes into tidy summaries.',
  'It reads plain text and writes a short overview for each day of the week.',
  'Everything on this page is ordinary documentation written as an example for readers,',
  'and the sentences here exist only so that the page is long enough to be judged.',
].join(' ');

const MIT = { key: 'mit', name: 'MIT License', spdx_id: 'MIT' };

/** 가짜 GitHub 저장소 응답을 만듭니다. */
export function fakeApi(over = {}) {
  const owner = over.ownerLogin ?? 'somebody';
  const name = over.name ?? 'weekly-notes';
  const { ownerLogin, ...rest } = over;
  return {
    name,
    full_name: `${owner}/${name}`,
    owner: { login: owner, type: 'User' },
    description: 'Turns weekly notes into summaries',
    fork: false,
    created_at: '2025-01-10T00:00:00Z',
    pushed_at: '2026-12-20T00:00:00Z',
    homepage: '',
    language: 'Python',
    archived: false,
    license: MIT,
    topics: [],
    default_branch: 'main',
    ...rest,
  };
}

/** 코드 구역을 만듭니다. */
export const fence = (lang, body) => `\n\`\`\`${lang}\n${body}\n\`\`\`\n`;

/** 값이 바뀌지 않게 속까지 얼립니다. */
export function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}
