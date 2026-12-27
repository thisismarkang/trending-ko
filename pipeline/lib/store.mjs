// 자료를 읽는 공용 함수. 사이트 생성기와 수집 프로그램이 같은 함수를 씁니다.
import path from 'node:path';
import { DIR } from './paths.mjs';
import { readJson, listJsonNames } from './io.mjs';

let _config = null;

/** config 폴더의 설정을 한 번에 읽습니다. */
export function loadConfig() {
  if (_config) return _config;
  const site = readJson(path.join(DIR.config, 'site.json'));
  const jobs = readJson(path.join(DIR.config, 'jobs.json')).jobs;
  const tasks = readJson(path.join(DIR.config, 'tasks.json')).tasks;
  const ease = readJson(path.join(DIR.config, 'ease.json'));
  const licenses = readJson(path.join(DIR.config, 'licenses.json'));
  const collections = readJson(path.join(DIR.config, 'collections.json'));
  const topics = readJson(path.join(DIR.config, 'topics.json'), null); // 업무 주제(계약 2.9절). 없어도 사이트는 만들어집니다.
  const taskById = Object.fromEntries(tasks.map((t) => [t.id, t]));
  const jobById = Object.fromEntries(jobs.map((j) => [j.id, j]));
  const easeById = Object.fromEntries(ease.levels.map((l) => [l.id, l]));
  const prereqById = Object.fromEntries(ease.prerequisites.map((p) => [p.id, p]));
  _config = { site, jobs, tasks, ease, licenses, collections, topics, taskById, jobById, easeById, prereqById };
  return _config;
}

/** 일감 id 목록 -> 직무 id 목록 (중복 없이, jobs.json 순서대로) */
export function jobsForTasks(taskIds) {
  const { taskById, jobs } = loadConfig();
  const set = new Set();
  for (const id of taskIds || []) for (const j of taskById[id]?.jobs || []) set.add(j);
  return jobs.map((j) => j.id).filter((id) => set.has(id));
}

export function snapshotDates() {
  return listJsonNames(DIR.snapshots).filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n));
}

export function loadSnapshot(date) {
  return readJson(path.join(DIR.snapshots, `${date}.json`), null);
}

export function latestSnapshot() {
  const dates = snapshotDates();
  return dates.length ? loadSnapshot(dates[dates.length - 1]) : null;
}

export function loadRepo(slug) {
  return readJson(path.join(DIR.repos, `${slug}.json`), null);
}

export function allRepoSlugs() {
  return listJsonNames(DIR.repos);
}

export function loadStars(slug) {
  return readJson(path.join(DIR.stars, `${slug}.json`), null);
}

export function loadRankings() {
  return readJson(path.join(DIR.rankings, 'latest.json'), null);
}

/** 승인된 글(content/tools)과 초안(content/drafts)을 각각 돌려줍니다. 없으면 null. */
export function loadContent(slug) {
  return {
    approved: readJson(path.join(DIR.tools, `${slug}.json`), null),
    draft: readJson(path.join(DIR.drafts, `${slug}.json`), null),
  };
}

export function approvedSlugs() {
  return listJsonNames(DIR.tools);
}

export function draftSlugs() {
  return listJsonNames(DIR.drafts);
}
