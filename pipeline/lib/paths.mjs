// 폴더 위치를 한곳에서 정합니다. 다른 파일은 여기서만 경로를 가져옵니다.
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const DIR = {
  config: path.join(ROOT, 'config'),
  data: path.join(ROOT, 'data'),
  snapshots: path.join(ROOT, 'data', 'snapshots'),
  repos: path.join(ROOT, 'data', 'repos'),
  stars: path.join(ROOT, 'data', 'stars'),
  rankings: path.join(ROOT, 'data', 'rankings'),
  runs: path.join(ROOT, 'data', 'runs'),
  content: path.join(ROOT, 'content'),
  drafts: path.join(ROOT, 'content', 'drafts'),
  tools: path.join(ROOT, 'content', 'tools'),
  rejected: path.join(ROOT, 'content', 'rejected'),
  pages: path.join(ROOT, 'content', 'pages'),
  guides: path.join(ROOT, 'content', 'guides'),
  picks: path.join(ROOT, 'content', 'picks'),
  cache: path.join(ROOT, '.cache'),
  readmeCache: path.join(ROOT, '.cache', 'readme'),
  githubCache: path.join(ROOT, '.cache', 'github'),
  dist: path.join(ROOT, 'dist'),
  fixtures: path.join(ROOT, 'pipeline', 'fixtures'),
};
