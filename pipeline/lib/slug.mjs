// 저장소 이름 'Owner/Repo' <-> 파일·주소용 이름 'owner--repo'
// GitHub 계정 이름에는 연속된 '-'가 올 수 없어서 첫 번째 '--'가 항상 경계입니다.

const FULLNAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

export function isValidFullName(fullName) {
  return typeof fullName === 'string' && FULLNAME_RE.test(fullName) && !fullName.includes('--/');
}

export function toSlug(fullName) {
  if (!isValidFullName(fullName)) throw new Error(`저장소 이름 형식이 아닙니다: ${String(fullName).slice(0, 80)}`);
  const [owner, repo] = fullName.split('/');
  return `${owner}--${repo}`.toLowerCase();
}

/** slug에서 소문자 owner, repo를 되돌립니다. 대소문자가 살아 있는 원래 이름은 data/repos의 fullName을 쓰세요. */
export function fromSlug(slug) {
  const i = slug.indexOf('--');
  if (i < 1) throw new Error(`slug 형식이 아닙니다: ${String(slug).slice(0, 80)}`);
  return { owner: slug.slice(0, i), repo: slug.slice(i + 2) };
}

export function isValidSlug(slug) {
  return typeof slug === 'string' && /^[a-z0-9][a-z0-9-]{0,38}--[a-z0-9._-]{1,100}$/.test(slug) && !slug.includes('..');
}

export function repoUrl(fullName) {
  return `https://github.com/${fullName}`;
}

export function toolPath(slug) {
  return `/tool/${slug}/`;
}
