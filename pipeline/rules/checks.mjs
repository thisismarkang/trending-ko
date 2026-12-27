// "쓰기 전에 확인" 줄을 만듭니다. 사실만 한 줄씩 적고, 좋다 나쁘다를 말하지 않습니다.

import { kstDate, toKstDate, diffDays } from '../lib/kst.mjs';
import { BRANDS } from './brands.mjs';
import { MAX_EXECUTABLE_FILES } from './signals.mjs';

/** 만든 지 이 날수보다 적으면 "만든 지 30일이 안 된 저장소"로 적습니다. */
export const YOUNG_DAYS = 30;

/** 확인할 점의 종류와 뜻(판정 규칙 화면에서 풀이로 쓸 수 있습니다). */
export const CHECK_INFO = Object.freeze([
  Object.freeze({ id: 'fork', text: '다른 저장소를 그대로 가져와 만든 복사본일 때 적습니다.' }),
  Object.freeze({ id: 'brand-name', text: '이름에 Claude, OpenAI, Google 같은 회사·제품 이름이 들어 있는데, 만든 계정이 이 사이트가 확인해 둔 그 회사 계정이 아닐 때 적습니다.' }),
  Object.freeze({ id: 'young', text: `저장소를 만든 지 ${YOUNG_DAYS}일이 안 됐을 때 적습니다.` }),
  Object.freeze({ id: 'archived', text: '만든 사람이 더 이상 고치지 않겠다고 보관해 둔 저장소일 때 적습니다.' }),
  Object.freeze({ id: 'no-license', text: '이용 조건(라이선스)이 적혀 있지 않을 때 적습니다.' }),
  Object.freeze({ id: 'nonstandard-license', text: '이용 조건(라이선스)이 표준 형식이 아니라서 자동으로 읽지 못했을 때 적습니다.' }),
  Object.freeze({ id: 'pipe-to-shell', text: "설명서에 'curl … | sh'처럼 인터넷에서 받은 것을 바로 실행하는 명령이 있을 때 적습니다." }),
  Object.freeze({ id: 'executables', text: 'Claude 스킬·플러그인 안에 스크립트(실행되는 파일)가 들어 있을 때, 또는 설치 파일(.exe, .msi, .dmg 등)을 내려받아 실행하는 방식일 때 적습니다. 개발자용 부품에는 적지 않습니다.' }),
]);

const LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const FULLNAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

function toDate(now) {
  if (now instanceof Date) return now;
  if (typeof now === 'string' || typeof now === 'number') {
    const d = new Date(now);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

/** 만든 지 며칠 됐는지(한국 날짜 기준). 알 수 없으면 null. */
export function ageInDays(createdAt, now) {
  if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) return null;
  return diffDays(toKstDate(createdAt), kstDate(toDate(now)));
}

/** 이름에 들어 있는 회사·제품 이름을 찾습니다. 없으면 null. */
function findBrand(name) {
  const lower = String(name || '').toLowerCase();
  for (const brand of BRANDS) {
    for (const w of brand.words) {
      if (lower.includes(w.word)) return { brand, word: w };
    }
  }
  return null;
}

/**
 * 이름에 회사·제품 이름이 들어 있는데 만든 계정이 확인해 둔 그 회사 계정이 아닐 때의 한 줄.
 * "그 회사가 아니다"라고 단정하지 않습니다. 이름에 든 낱말, 만든 계정, 견주어 본 계정 목록만 적습니다.
 */
function brandCheck(api) {
  const login = typeof api?.owner?.login === 'string' ? api.owner.login : '';
  const repoName = typeof api?.name === 'string' ? api.name : '';
  const isKnownAccount = (brand) => brand.accounts.includes(login.toLowerCase());
  const shownLogin = LOGIN_RE.test(login) ? login : '';
  const known = (brand) => `이 사이트가 확인해 둔 ${brand.company} 계정(${brand.accounts.join(', ')})이 아닙니다.`;

  const inRepo = findBrand(repoName);
  if (inRepo && !isKnownAccount(inRepo.brand)) {
    const { brand, word } = inRepo;
    const head = `이름에 '${word.word}'${word.josa} 들어 있습니다.`;
    return {
      id: 'brand-name',
      text: shownLogin ? `${head} 만든 계정은 ${shownLogin}이고, ${known(brand)}` : `${head} 만든 계정은 ${known(brand)}`,
    };
  }

  // 저장소 이름에는 없지만 만든 계정 이름에 회사 이름이 들어 있는 경우
  const inLogin = inRepo ? null : findBrand(login);
  if (inLogin && !isKnownAccount(inLogin.brand) && shownLogin) {
    const { brand, word } = inLogin;
    return {
      id: 'brand-name',
      text: `만든 계정 이름(${shownLogin})에 '${word.word}'${word.josa} 들어 있습니다. ${known(brand)}`,
    };
  }
  return null;
}

/**
 * 실행되는 파일에 대한 한 줄. 소프트웨어 저장소에 스크립트가 있는 것은 당연하므로, 뜻이 있는 경우에만 적습니다.
 *  (가) Claude 스킬·플러그인 안에 스크립트가 들어 있을 때: 쓰는 동안 Claude가 그 파일을 실행할 수 있습니다.
 *      파일 경로는 적지 않고 개수만 적습니다(경로는 화면이 signals.executableFiles 로 따로 보여 줍니다).
 *  (나) 설치 파일(.exe, .msi, .dmg 등)을 내려받아 실행하는 방식일 때.
 * 개발자용 부품(부품·AI 모델, 쉬운 정도가 '개발자용'인 것)에는 적지 않습니다.
 */
function executablesCheck(signals, ease) {
  const kind = signals.kind;
  const files = Array.isArray(signals.executableFiles) ? signals.executableFiles : [];
  const installers = Array.isArray(signals.installers) ? signals.installers : [];

  if ((kind === 'claude-skill' || kind === 'claude-plugin') && files.length > 0) {
    const what = kind === 'claude-plugin' ? '플러그인' : '스킬';
    // 목록은 MAX_EXECUTABLE_FILES 개에서 잘리므로, 꽉 찼으면 "이상"이라고 적습니다.
    const count = `${files.length}개${files.length >= MAX_EXECUTABLE_FILES ? ' 이상' : ''}`;
    const josa = files.length >= MAX_EXECUTABLE_FILES ? '이' : '가';
    return { id: 'executables', text: `이 ${what}에는 스크립트(실행되는 파일) ${count}${josa} 들어 있어, 쓰는 동안 Claude가 그 파일을 실행할 수 있습니다.` };
  }
  const isDevPart = kind === 'library' || kind === 'model' || ease?.level === 'dev';
  if (!isDevPart && installers.length > 0) {
    const shown = installers.filter((e) => /^[a-z0-9]{1,10}$/.test(e)).map((e) => `.${e}`);
    return { id: 'executables', text: `설치 파일${shown.length ? `(${shown.join(', ')})` : ''}을 내려받아 실행하는 방식입니다.` };
  }
  return null;
}

/**
 * 확인할 점을 만듭니다.
 * @param {{ api: object, signals: object, ease?: { level: string }, license: { spdx: string|null }, hasLicense: boolean, now?: Date|string|number }} input
 * @returns {{ id: string, text: string }[]}
 */
export function buildChecks({ api, signals, ease, license, hasLicense, now }) {
  const a = api && typeof api === 'object' ? api : {};
  const checks = [];

  if (a.fork === true) {
    const parent = [a.parent?.full_name, a.source?.full_name].find((v) => typeof v === 'string' && FULLNAME_RE.test(v));
    checks.push({
      id: 'fork',
      text: parent ? `원본이 아니라 복사본입니다. 원본: ${parent}` : '원본이 아니라 복사본입니다.',
    });
  }

  const brand = brandCheck(a);
  if (brand) checks.push(brand);

  const age = ageInDays(a.created_at, now);
  if (age !== null && age >= 0 && age < YOUNG_DAYS) {
    checks.push({ id: 'young', text: `만든 지 ${YOUNG_DAYS}일이 안 된 저장소입니다.` });
  }

  if (a.archived === true) checks.push({ id: 'archived', text: '더 이상 고치지 않는 보관 상태입니다.' });

  if (!hasLicense) {
    checks.push({ id: 'no-license', text: '이용 조건(라이선스)이 적혀 있지 않습니다.' });
  } else if (!license.spdx || license.spdx === 'NOASSERTION') {
    checks.push({ id: 'nonstandard-license', text: '이용 조건(라이선스)이 표준 형식이 아니라서 자동으로 읽지 못했습니다.' });
  }

  if (signals.pipeToShell) {
    checks.push({ id: 'pipe-to-shell', text: '인터넷에서 받은 것을 바로 실행하는 명령이 설명서에 있습니다.' });
  }
  const exec = executablesCheck(signals, ease);
  if (exec) checks.push(exec);

  return checks;
}
