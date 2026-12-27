-- 의견 남기기의 표. 진짜 저장소(D1)와 이 PC 미리보기가 같은 파일을 씁니다.
-- 시각은 모두 초 단위 숫자(UTC)이고, 날짜(day)는 한국 날짜(2026-12-27 꼴)입니다.
-- 이 파일을 한 번 적용한 뒤에는 고치지 않습니다. 바꿀 것이 생기면 0002 로 시작하는 새 파일을 더합니다.

-- 짧은 글
-- status: waiting(기다림) shown(보임) held(임시로 가림) rejected(올리지 않음)
-- flags: 운영자에게 보이는 주의 표시(command, private, person)
-- cleared_at: 운영자가 읽고 올린 시각. 한 번도 올리지 않은 글은 비어 있습니다.
CREATE TABLE voices (
  id          TEXT PRIMARY KEY,
  slug        TEXT NOT NULL CHECK (length(slug) BETWEEN 4 AND 142),
  kind        TEXT NOT NULL CHECK (kind IN ('howto', 'tried', 'skip', 'ask')),
  nick        TEXT NOT NULL DEFAULT '' CHECK (length(nick) <= 12),
  body        TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 500),
  status      TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'shown', 'held', 'rejected')),
  flags       TEXT NOT NULL DEFAULT '',
  why         TEXT NOT NULL DEFAULT '',
  by_operator INTEGER NOT NULL DEFAULT 0 CHECK (by_operator IN (0, 1)),
  reply       TEXT NOT NULL DEFAULT '' CHECK (length(reply) <= 500),
  key_hash    TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  decided_at  INTEGER,
  hold_until  INTEGER,
  cleared_at  INTEGER
) STRICT;
CREATE INDEX voices_by_tool ON voices (slug, status, created_at);
CREATE INDEX voices_by_status ON voices (status, created_at);

-- 누르기. voter 는 도구 이름과 기기 무작위 값을 섞어 바꾼 값입니다. 도구가 다르면 값도 달라 서로 이을 수 없습니다.
CREATE TABLE reactions (
  slug  TEXT NOT NULL,
  what  TEXT NOT NULL CHECK (what IN ('tried', 'helped', 'skip')),
  voter TEXT NOT NULL,
  day   TEXT NOT NULL,
  PRIMARY KEY (slug, what, voter)
) STRICT, WITHOUT ROWID;

-- 도구마다 센 숫자. 화면과 목록은 이것만 읽습니다.
CREATE TABLE tallies (
  slug       TEXT PRIMARY KEY,
  tried      INTEGER NOT NULL DEFAULT 0,
  helped     INTEGER NOT NULL DEFAULT 0,
  skip       INTEGER NOT NULL DEFAULT 0,
  voices     INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

-- 신고. 같은 접속에서는 하루 한 번만 셉니다.
CREATE TABLE reports (
  voice_id   TEXT NOT NULL REFERENCES voices (id) ON DELETE CASCADE,
  tag        TEXT NOT NULL,
  why        TEXT NOT NULL CHECK (why IN ('ad', 'abuse', 'private', 'wrong', 'etc')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (voice_id, tag)
) STRICT, WITHOUT ROWID;

-- 하루 한도 세기. tag 는 그날의 소금과 접속 주소를 섞어 바꾼 값의 앞 32자입니다. 날이 바뀌면 지난 줄은 지웁니다.
CREATE TABLE gate (
  day TEXT NOT NULL,
  act TEXT NOT NULL,
  tag TEXT NOT NULL,
  n   INTEGER NOT NULL,
  PRIMARY KEY (day, act, tag)
) STRICT, WITHOUT ROWID;

-- 날마다 새로 만드는 무작위 값(소금). 지우면 tag 를 접속 주소로 되돌릴 수 없습니다.
CREATE TABLE salts (
  day  TEXT PRIMARY KEY,
  salt TEXT NOT NULL
) STRICT, WITHOUT ROWID;

-- 처리 기록. 글 내용은 적지 않습니다. 180일 뒤 지웁니다.
CREATE TABLE mod_log (
  id       INTEGER PRIMARY KEY,
  at       INTEGER NOT NULL,
  voice_id TEXT NOT NULL,
  slug     TEXT NOT NULL,
  act      TEXT NOT NULL CHECK (act IN ('show', 'reject', 'hold', 'restore', 'erase', 'auto-hold', 'expire')),
  why      TEXT NOT NULL DEFAULT ''
) STRICT;

-- 바로 켜고 끄는 스위치와, 오래된 것을 마지막으로 치운 날
CREATE TABLE settings (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
) STRICT, WITHOUT ROWID;
INSERT INTO settings (k, v) VALUES ('show', 'on'), ('react', 'on'), ('write', 'on'), ('purged_on', '');
