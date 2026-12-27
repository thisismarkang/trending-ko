// 자동 실행 파일(.github/workflows/*.yml) 시험. YAML 을 읽는 꾸러미가 없어, 우리가 쓰는 모양만 읽는 작은 읽개를 씁니다.
// 읽개가 모르는 모양을 만나면 멈춥니다. 새 모양을 쓰려면 여기부터 고칩니다. GitHub 의 모든 규칙을 확인하는 것은 아닙니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../lib/paths.mjs';
import { KINDS } from './report.mjs';
import { ALLOWED_PATHS } from './commit.mjs';
import { parseArgs } from '../draft/run.mjs';

const DIR = path.join(ROOT, '.github', 'workflows');
const NAMES = fs.readdirSync(DIR).sort();
const read = (name) => fs.readFileSync(path.join(DIR, name), 'utf8').replace(/\r\n/g, '\n');

// ───────── 작은 YAML 읽개 ─────────

function scalar(raw, where) {
  const v = raw.trim();
  let m;
  if (v === '{}') return {};
  if ((m = /^\[(.*)\]$/.exec(v))) return m[1].split(',').map((x) => scalar(x, where));
  if ((m = /^'((?:[^']|'')*)'$/.exec(v))) return m[1].replaceAll("''", "'");
  if ((m = /^"([^"\\]*)"$/.exec(v))) return m[1];
  // 따옴표 없는 글에 YAML 이 다르게 읽을 수 있는 글자가 있으면 멈춥니다.
  if (v === '' || /^[[\]{}&*!|>'"%@`,?-]/.test(v) || /: | #|:$/.test(v)) throw new Error(`${where}: 따옴표로 감싸야 하는 값입니다: ${v}`);
  if (v === 'true' || v === 'false') return v === 'true';
  return /^\d+$/.test(v) ? Number(v) : v;
}

export function parseYaml(text) {
  const lines = text.split('\n');
  let i = 0;
  const indentOf = (l) => l.length - l.trimStart().length;
  const skip = () => {
    while (i < lines.length && (lines[i].trim() === '' || lines[i].trim().startsWith('#'))) i++;
  };
  const block = (indent) => {
    const out = [];
    while (i < lines.length && (lines[i].trim() === '' || indentOf(lines[i]) > indent)) out.push(lines[i++]);
    const pad = indentOf(out.find((l) => l.trim() !== '') ?? '');
    return out.map((l) => l.slice(pad)).join('\n').trimEnd();
  };
  const node = (indent) => (lines[i].slice(indent).startsWith('- ') ? list(indent) : map(indent));
  function list(indent) {
    const out = [];
    for (skip(); i < lines.length && indentOf(lines[i]) === indent; skip()) {
      if (!lines[i].slice(indent).startsWith('- ')) throw new Error(`${i + 1}번째 줄: 목록 사이에 다른 글이 있습니다.`);
      const rest = lines[i].slice(indent + 2);
      if (/^[A-Za-z_-]+:(\s|$)/.test(rest)) {
        lines[i] = ' '.repeat(indent + 2) + rest;
        out.push(map(indent + 2));
      } else {
        out.push(scalar(rest, `${i + 1}번째 줄`));
        i++;
      }
    }
    return out;
  }
  function map(indent) {
    const out = {};
    for (skip(); i < lines.length && indentOf(lines[i]) === indent && !lines[i].slice(indent).startsWith('- '); skip()) {
      const where = `${i + 1}번째 줄`;
      const m = /^([A-Za-z_][A-Za-z0-9_-]*):(?:\s+(.*))?$/.exec(lines[i].slice(indent));
      if (!m) throw new Error(`${where}: 읽을 수 없는 모양입니다: ${lines[i]}`);
      if (Object.hasOwn(out, m[1])) throw new Error(`${where}: 같은 이름이 두 번 있습니다: ${m[1]}`);
      i++;
      if (m[2] === '|') out[m[1]] = block(indent);
      else if (m[2]) out[m[1]] = scalar(m[2], where);
      else {
        skip();
        out[m[1]] = i < lines.length && indentOf(lines[i]) > indent ? node(indentOf(lines[i])) : null;
      }
    }
    skip();
    if (i < lines.length && indentOf(lines[i]) > indent) throw new Error(`${i + 1}번째 줄: 들여쓰기가 맞지 않습니다: ${lines[i]}`);
    return out;
  }
  skip();
  const out = map(0);
  if (i < lines.length) throw new Error(`${i + 1}번째 줄: 들여쓰기가 맞지 않습니다: ${lines[i]}`);
  return out;
}

const flows = Object.fromEntries(NAMES.map((n) => [n, parseYaml(read(n))]));
const eachJob = function* () {
  for (const [name, wf] of Object.entries(flows)) for (const [id, job] of Object.entries(wf.jobs)) yield { name, id, job, wf, at: `${name} 의 ${id}` };
};
const listOf = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
/** 값 안의 모든 글자를 모읍니다. */
const strings = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
const secretsIn = (v) => new Set(strings(v).flatMap((s) => [...s.matchAll(/secrets\.([A-Za-z_]+)/g)].map((m) => m[1])));

test('읽개: 우리가 쓰는 모양을 읽고, 잘못된 모양에서 멈춥니다', () => {
  assert.deepEqual(parseYaml("a: 1\nb:\n  - x: 'y'\n    z: |\n      한 줄\n        두 줄\n  - w\nc: [m, n]\nd: {}\n"), { a: 1, b: [{ x: 'y', z: '한 줄\n  두 줄' }, 'w'], c: ['m', 'n'], d: {} });
  for (const bad of ['a: 1\na: 2', 'a:\n  b: 1\n   c: 2', 'a:\n    b: 1\n  c: 2', 'a: b: c', 'a: @x', '글']) assert.throws(() => parseYaml(bad), undefined, bad);
});

test('자동 실행 파일은 다섯 개이고, 탭과 줄 끝 빈칸이 없습니다', () => {
  assert.deepEqual(NAMES, ['daily.yml', 'drafts.yml', 'publish.yml', 'settle.yml', 'voices-db.yml']);
  for (const n of NAMES) {
    assert.ok(!read(n).includes('\t'), `${n}: 탭이 있습니다.`);
    assert.doesNotMatch(read(n), /[ ]+\n/, `${n}: 줄 끝에 빈칸이 있습니다.`);
    assert.ok(read(n).endsWith('\n'));
  }
});

test('권한: 맨 위는 비우고, 작업마다 필요한 것만 적습니다', () => {
  const allowed = {
    'daily.yml/collect': { contents: 'write' },
    'daily.yml/deploy': { contents: 'read' },
    'daily.yml/report': { contents: 'read', issues: 'write' },
    'drafts.yml/write': { contents: 'read' },
    'drafts.yml/propose': { contents: 'write', 'pull-requests': 'write', issues: 'read' },
    'drafts.yml/report': { contents: 'read', issues: 'write' },
    'publish.yml/site': { contents: 'read' },
    'settle.yml/settle': { contents: 'write', 'pull-requests': 'write', issues: 'read' },
    'settle.yml/deploy': { contents: 'read' },
    'settle.yml/report': { contents: 'read', issues: 'write' },
    'voices-db.yml/migrate': { contents: 'read' },
  };
  for (const wf of Object.values(flows)) assert.deepEqual(wf.permissions, {});
  const actual = Object.fromEntries([...eachJob()].map(({ name, id, job }) => [`${name}/${id}`, job.permissions]));
  assert.deepEqual(actual, allowed);
});

test('needs 와 outputs, 단계 이름이 실제로 있는 것을 가리킵니다', () => {
  for (const { job, wf, at } of eachJob()) {
    const needs = listOf(job.needs);
    for (const n of needs) assert.ok(wf.jobs[n], `${at}: needs 가 없는 작업을 가리킵니다: ${n}`);
    const ids = listOf(job.steps).map((s) => s.id).filter(Boolean);
    assert.equal(new Set(ids).size, ids.length, `${at}: 단계 이름이 겹칩니다.`);
    for (const s of strings(job)) {
      for (const [, n, out] of s.matchAll(/needs\.([a-z_-]+)\.(?:result|outputs\.([a-z_-]+))/g)) {
        assert.ok(needs.includes(n), `${at}: needs 에 없는 작업의 결과를 씁니다: ${n}`);
        if (out) assert.ok(wf.jobs[n].outputs?.[out], `${at}: ${n} 이 내보내지 않는 값입니다: ${out}`);
      }
      for (const [, id] of s.matchAll(/steps\.([a-z_-]+)\./g)) assert.ok(ids.includes(id), `${at}: 없는 단계입니다: ${id}`);
    }
    // 단계가 GITHUB_OUTPUT 에 적는 값만 씁니다(명령 글에서 바로 적거나, 부른 프로그램이 적습니다).
    const writes = (run, out) => run.includes(`"${out}=`) || [...run.matchAll(/node ([\w./-]+\.mjs)/g)].some(([, f]) => new RegExp(`appendFileSync\\(env\\.GITHUB_OUTPUT, \`${out}=`).test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    for (const s of strings(job)) for (const [, id, out] of s.matchAll(/steps\.([a-z_-]+)\.outputs\.([a-z_-]+)/g)) assert.ok(writes(job.steps.find((x) => x.id === id).run, out), `${at}: ${id} 가 ${out} 을 적지 않습니다.`);
  }
});

test('끝 작업이 앞 작업을 모두 지켜보고, 알림이 아는 이름입니다', () => {
  for (const [name, kind] of [['daily.yml', 'daily'], ['drafts.yml', 'drafts'], ['settle.yml', 'publish']]) {
    const { jobs } = flows[name];
    const others = Object.keys(jobs).filter((j) => j !== 'report');
    assert.deepEqual(listOf(jobs.report.needs).sort(), others.sort(), name);
    assert.match(jobs.report.if, /always\(\)/);
    const step = jobs.report.steps.at(-1);
    assert.match(step.run, new RegExp(`--kind=${kind}(\\s|$)`));
    assert.equal(step.env.RESULTS, '${{ toJSON(needs) }}');
    const known = Object.keys(KINDS[kind].jobs);
    for (const j of others) assert.ok(known.includes(j), `${name}: 알림에 ${j} 의 한국어 이름이 없습니다.`);
    for (const j of others) for (const out of ['watch', 'prs']) if (jobs[j].outputs?.[out]) assert.ok(known.includes(out));
  }
});

test('바깥 값과 비밀값을 명령 글에 바로 끼워 넣지 않습니다', () => {
  for (const { job, at } of eachJob()) for (const s of listOf(job.steps)) if (s.run) assert.ok(!s.run.includes('${{'), `${at}: run 안에 \${{ }} 가 있습니다. env 로 넘깁니다.`);
});

test('명령이 부르는 프로그램 파일이 있고, 올리는 폴더가 정해진 것입니다', () => {
  let seen = 0;
  for (const { job, at } of eachJob()) {
    for (const s of listOf(job.steps)) {
      for (const [, file] of (s.run ?? '').matchAll(/node ([\w./-]+\.mjs)/g)) {
        assert.ok(fs.existsSync(path.join(ROOT, file)), `${at}: 없는 파일입니다: ${file}`);
        seen++;
      }
      for (const [, list] of (s.run ?? '').matchAll(/--paths=(\S+)/g)) for (const p of list.split(',')) assert.ok(ALLOWED_PATHS.includes(p), `${at}: ${p}`);
    }
    if (job.uses) assert.ok(fs.existsSync(path.join(ROOT, job.uses)), `${at}: ${job.uses}`);
  }
  assert.ok(seen >= 12);
});

test('액션은 공식 문서에서 확인한 것만 씁니다', () => {
  const known = ['actions/checkout@v6', 'actions/setup-node@v7', 'actions/upload-artifact@v4', 'actions/download-artifact@v5', 'cloudflare/wrangler-action@953926a2e2182532811c01a25e53647d93bf07c0', './.github/workflows/publish.yml'];
  for (const { job, at } of eachJob()) for (const u of [job.uses, ...listOf(job.steps).map((s) => s.uses)].filter(Boolean)) assert.ok(known.includes(u), `${at}: ${u}`);
});

test('GitHub 밖의 액션은 커밋 번호 40자로 고정하고, 판 이름을 주석으로 적고, wrangler 판을 정해 둡니다', () => {
  let seen = 0;
  for (const { name, job, at } of eachJob()) {
    for (const s of listOf(job.steps).filter((x) => x.uses && !x.uses.startsWith('actions/'))) {
      seen++;
      assert.match(s.uses, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, at);
      const sha = s.uses.split('@')[1];
      assert.match(read(name), new RegExp(`# ${sha.slice(0, 7)}… 는 [\\w-]+ v\\d+\\.\\d+\\.\\d+ `), `${at}: 어느 판인지 주석이 없습니다.`);
      if (s.uses.includes('wrangler-action')) assert.match(String(s.with.wranglerVersion), /^\d+\.\d+\.\d+$/, `${at}: wranglerVersion 이 없습니다.`);
    }
  }
  assert.ok(seen >= 1);
});

test('main 의 코드만 받습니다. 쓰는 작업이 아니면 열쇠를 남기지 않습니다', () => {
  for (const { job, at } of eachJob()) {
    for (const s of listOf(job.steps).filter((x) => x.uses?.startsWith('actions/checkout'))) {
      assert.equal(s.with.ref, 'main', at);
      if (job.permissions.contents !== 'write') assert.equal(s.with['persist-credentials'], false, at);
    }
  }
});

test('바깥 사람의 승인 요청으로는 아무 작업도 돌지 않습니다', () => {
  // pull_request_target 은 GitHub 가 2026-12-02 부터 공개 저장소에서 기본으로 막습니다. 쓰면 그 실행이 오류로 끝납니다.
  for (const [name, wf] of Object.entries(flows)) {
    for (const bad of ['pull_request', 'pull_request_target', 'issue_comment', 'issues', 'workflow_run', 'pull_request_review']) assert.ok(!Object.hasOwn(wf.on, bad), `${name}: ${bad}`);
  }
  const wf = flows['settle.yml'];
  assert.deepEqual(wf.on.push, { branches: ['main'] });
  assert.equal(wf.concurrency.group, 'settle');
  assert.equal(wf.jobs.settle.if, undefined);
  assert.deepEqual(listOf(wf.jobs.deploy.needs), ['settle']);
  assert.match(wf.jobs.report.if, /always\(\)/);
});

test('비밀값은 쓰는 자리에만 있습니다. AI 열쇠를 가진 작업은 저장소에 쓸 수 없습니다', () => {
  const where = {};
  for (const { name, id, job } of eachJob()) for (const s of secretsIn(job)) (where[s] ??= []).push(`${name}/${id}`);
  assert.deepEqual(where, {
    CLOUDFLARE_API_TOKEN: ['daily.yml/deploy', 'publish.yml/site', 'settle.yml/deploy', 'voices-db.yml/migrate'],
    CLOUDFLARE_ACCOUNT_ID: ['daily.yml/deploy', 'publish.yml/site', 'settle.yml/deploy', 'voices-db.yml/migrate'],
    HEALTHCHECK_URL: ['daily.yml/report'],
    ANTHROPIC_API_KEY: ['drafts.yml/write'],
  });
  const withKey = flows['drafts.yml'].jobs.write.steps.filter((s) => secretsIn(s).has('ANTHROPIC_API_KEY'));
  assert.deepEqual(withKey.map((s) => s.id), ['gate', 'draft']);
  assert.deepEqual(Object.keys(withKey[0].env), ['READY'], '첫 단계는 열쇠가 있는지만 봅니다.');
  for (const wf of Object.values(flows)) for (const s of strings(wf)) assert.ok(!/secrets:\s*inherit/.test(s) && s !== 'inherit');
});

test('main 에 올리는 작업은 한 줄로 서고, 배포는 새 것이 옛 것을 대신합니다', () => {
  for (const { job, at } of eachJob()) {
    if (job.permissions.contents === 'write') assert.deepEqual(job.concurrency, { group: 'main-write', queue: 'max' }, at);
  }
  assert.deepEqual(flows['publish.yml'].jobs.site.concurrency, { group: 'site-deploy' });
  for (const [name, wf] of Object.entries(flows)) if (name !== 'publish.yml') assert.ok(wf.concurrency?.group, name);
});

test('앞이 실패하면 올리기와 배포를 하지 않습니다', () => {
  for (const { job, at } of eachJob()) {
    if (!job.uses) assert.ok(job['timeout-minutes'] > 0, `${at}: 시간 제한이 없습니다.`);
    if (job.uses) assert.equal(job.if, undefined, `${at}: 배포는 앞 작업이 성공했을 때만 합니다.`);
    for (const s of listOf(job.steps)) {
      if (/commit\.mjs|wrangler|daily\.mjs|settle\.mjs|intake\.mjs|validate-run|node --test|build\.mjs/.test(`${s.run ?? ''}${s.uses ?? ''}`)) {
        assert.equal(s['continue-on-error'], undefined, at);
        assert.doesNotMatch(s.if ?? '', /always|cancelled|failure/, at);
      }
    }
  }
  const order = (name, id) => flows[name].jobs[id].steps.map((s) => /(daily|watch|settle|intake|commit|prs|validate-run|build|ready)\.mjs|(node --test)|(wrangler)/.exec(`${s.run ?? ''}${s.uses ?? ''}`)).filter(Boolean).map((m) => m[1] ?? m[0]);
  assert.deepEqual(order('daily.yml', 'collect'), ['daily', 'watch', 'commit']);
  assert.deepEqual(order('publish.yml', 'site'), ['node --test', 'validate-run', 'build', 'ready', 'wrangler']);
  assert.deepEqual(order('drafts.yml', 'propose'), ['intake', 'commit', 'settle', 'intake', 'commit', 'prs']);
  // 쓴 돈의 기록은 인터넷에 묻거나 실패할 수 있는 단계보다 먼저 올립니다.
  const runs = flows['drafts.yml'].jobs.propose.steps.map((s) => s.run ?? '');
  const first = runs.findIndex((r) => r.includes('--records-only'));
  assert.ok(first > 0 && /commit\.mjs .*--paths=data$/.test(runs[first + 1]) && first + 1 < runs.findIndex((r) => r.includes('readmes.mjs')));
  assert.equal(runs.filter((r) => r.includes('intake.mjs') && !r.includes('--records-only')).length, 1);
  assert.deepEqual(order('settle.yml', 'settle'), ['settle', 'commit', 'prs']);
});

test('사이트를 열 준비가 안 됐으면 올리지 않습니다', () => {
  const { steps } = flows['publish.yml'].jobs.site;
  const upload = steps.find((s) => s.uses?.includes('wrangler-action'));
  assert.equal(upload.if, "${{ steps.gate.outputs.ready == 'true' && steps.site.outputs.ready == 'true' }}");
  const site = steps.find((s) => s.id === 'site');
  assert.equal(site.run, 'node pipeline/ops/ready.mjs');
  assert.equal(site['continue-on-error'], undefined);
  assert.ok(steps.indexOf(site) < steps.indexOf(upload));
});

test('예약 시각: 매일 05:40, 06:30, 07:10, 한국 시간. 다른 파일에는 예약이 없습니다', () => {
  assert.deepEqual(NAMES.filter((n) => flows[n].on.schedule), ['daily.yml', 'drafts.yml', 'settle.yml']);
  assert.deepEqual(flows['voices-db.yml'].on, { workflow_dispatch: null }, '의견 저장소 준비는 손으로 누를 때만 돕니다');
  assert.deepEqual(flows['daily.yml'].on.schedule, [{ cron: '40 5 * * *', timezone: 'Asia/Seoul' }]);
  assert.deepEqual(flows['settle.yml'].on.schedule, [{ cron: '30 6 * * *', timezone: 'Asia/Seoul' }], '닫아서 버린 것은 이 예약이 받아 적습니다');
  assert.deepEqual(flows['drafts.yml'].on.schedule, [{ cron: '10 7 * * *', timezone: 'Asia/Seoul' }]);
});

test('매일 수집: 업무 주제로 넓히고, 의견 숫자는 올리기 앞에서 모으되 실패해도 멈추지 않습니다', () => {
  const { steps } = flows['daily.yml'].jobs.collect;
  assert.ok(steps.some((s) => s.run === 'node pipeline/daily.mjs --expand'));
  const at = (re) => steps.findIndex((s) => re.test(s.run ?? ''));
  const pull = at(/voices\/pull\.mjs/);
  assert.ok(pull > at(/daily\.mjs/) && pull < at(/commit\.mjs/));
  assert.equal(steps[pull]['continue-on-error'], true);
  assert.equal(steps[pull].env, undefined, '누구나 볼 수 있는 숫자라 열쇠를 넘기지 않습니다');
});

test('AI 초안: 명령의 옵션이 실제로 있고, 시간 제한이 안쪽부터 차례로 걸리며, 다음 실행에 이어 줄 기록을 꾸러미에 넣습니다', () => {
  const job = flows['drafts.yml'].jobs.write;
  const draft = job.steps.find((s) => s.id === 'draft');
  const opts = parseArgs(draft.run.replace('node pipeline/draft/run.mjs', '').trim().split(/\s+/));
  assert.deepEqual(opts.errors, []);
  assert.deepEqual([opts.provider, opts.translate, opts.translateMissing, opts.limit, opts.force], ['api', 'batch', true, null, false], '개수는 설정(draftsPerDay)을 따릅니다');
  assert.ok(opts.maxMinutes < draft['timeout-minutes'] && draft['timeout-minutes'] < job['timeout-minutes']);
  const pack = job.steps.find((s) => s.id === 'pack');
  for (const p of ['content/drafts', 'data/runs', 'data/batches', 'data/tries.json']) assert.ok(pack.run.includes(`"$RUNNER_TEMP/bundle/${p}`), p);
  // 설명서 원문, 요청과 답(.cache)은 넘기지 않습니다. 저장소가 공개라서입니다.
  assert.doesNotMatch(pack.run, /\.cache|readme/);
});

test('Cloudflare 설정: 만들어진 파일만 올리고, 없는 주소는 404 화면을 보여 줍니다', () => {
  const raw = fs.readFileSync(path.join(ROOT, 'wrangler.jsonc'), 'utf8');
  const cfg = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, ''));
  assert.deepEqual(cfg.assets, { directory: './dist/', not_found_handling: '404-page', html_handling: 'auto-trailing-slash' });
  assert.equal(cfg.main, undefined);
  assert.match(cfg.name, /^[a-z0-9-]{1,54}$/);
  assert.match(cfg.compatibility_date, /^\d{4}-\d{2}-\d{2}$/);
});
