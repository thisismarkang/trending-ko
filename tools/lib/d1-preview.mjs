// 이 PC 미리보기에서 Cloudflare 저장소(D1)를 흉내 냅니다. Node 에 들어 있는 node:sqlite 만 쓰므로 따로 내려받는 것이 없습니다.
// 진짜와 다른 점: 읽고 쓴 줄 수를 세지 않고, 하루 한도와 계산 시간 제한이 없습니다. 그것은 배포한 뒤 Cloudflare 화면에서 봅니다.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DIR, ROOT } from '../../pipeline/lib/paths.mjs';

export const MIGRATIONS_DIR = path.join(ROOT, 'migrations');
/** 미리보기에서 남긴 의견을 두는 곳. 저장소(GitHub)에 올라가지 않는 자리입니다. 지우면 처음부터 다시 시작합니다. */
export const PREVIEW_DB_FILE = path.join(DIR.cache, 'voices-preview.sqlite');

// D1 은 묶음을 batch() 로만 받고, 이 문장들을 직접 쓰면 거절합니다.
const BANNED = /^\s*(?:BEGIN|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE)\b/i;

class Statement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...params) {
    if (params.length > 100) throw new Error('D1: 한 문장에 넣을 수 있는 값은 100개까지입니다.');
    const values = params.map((v) => {
      if (typeof v === 'boolean') return v ? 1 : 0;
      if (v === null || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))) return v;
      throw new Error(`D1: 넣을 수 없는 값입니다(${typeof v}).`);
    });
    return new Statement(this.db, this.sql, values);
  }

  runNow() {
    if (BANNED.test(this.sql)) throw new Error('D1: BEGIN, COMMIT 같은 문장은 쓸 수 없습니다. batch() 를 쓰세요.');
    const changes = () => this.db.prepare('SELECT total_changes() AS n, last_insert_rowid() AS id').get();
    const before = changes().n;
    const results = this.db
      .prepare(this.sql)
      .all(...this.params)
      .map((row) => ({ ...row }));
    const after = changes();
    return { success: true, results, meta: { changes: after.n - before, last_row_id: after.id } };
  }

  async all() {
    return this.runNow();
  }

  async run() {
    return this.runNow();
  }

  async first(column) {
    const row = this.runNow().results[0] ?? null;
    return row && column !== undefined ? row[column] : row;
  }
}

/** 표가 없으면 migrations/ 의 파일을 이름 순서로 적용합니다. 이미 적용한 것은 건너뜁니다. */
function migrate(db, dir) {
  db.exec('CREATE TABLE IF NOT EXISTS d1_migrations (name TEXT PRIMARY KEY)');
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    // 미리보기 서버와 검수실이 같은 때에 열어도 한 번만 적용되게 잠그고 봅니다.
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!db.prepare('SELECT name FROM d1_migrations WHERE name = ?').get(name)) {
        db.exec(fs.readFileSync(path.join(dir, name), 'utf8'));
        db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(name);
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}

/** 파일(또는 ':memory:')을 D1처럼 보이게 엽니다. */
export function openPreviewD1(file = PREVIEW_DB_FILE, { migrations = MIGRATIONS_DIR } = {}) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file, { timeout: 5000 });
  try {
    migrate(db, migrations);
  } catch (e) {
    db.close(); // 열어 둔 채로 멈추면 Windows 에서 그 파일을 지울 수 없습니다.
    throw e;
  }
  return {
    prepare: (sql) => new Statement(db, sql),
    async batch(list) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const out = list.map((s) => s.runNow());
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    close: () => db.close(),
  };
}

/**
 * worker/voices.mjs 에 넘길 env. 진짜 사이트의 env 와 같은 이름을 씁니다.
 *   hasPage(경로): 그 화면이 만들어져 있는지. 사람 확인은 미리보기라서 늘 통과합니다.
 *   adminKey: 검수실이 이 PC 미리보기를 다룰 때만 넘깁니다. 미리보기 서버는 넘기지 않으므로 운영자 주소가 모두 404 입니다.
 */
export function previewVoiceEnv({ file = PREVIEW_DB_FILE, hasPage, adminKey = '' }) {
  return {
    DB: openPreviewD1(file),
    ASSETS: { fetch: async (req) => new Response(null, { status: hasPage(new URL(req.url).pathname) ? 200 : 404 }) },
    verifyHuman: async () => true,
    ...(adminKey ? { ADMIN_KEY: adminKey } : {}),
  };
}
