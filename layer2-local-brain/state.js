/**
 * 状态持久化 — SQLite state.db
 *
 * 管理 10 张数据表 + 索引 + Schema 迁移。
 * 使用 sql.js (WebAssembly) — 纯 JS 实现，无需原生编译。
 * 提供兼容 better-sqlite3 的同步 API。
 *
 * v3.2: plays/messages/ncm_songs 三表加 uid 列，按用户隔离
 * v3.3: 新增 local_likes 表（平台内喜欢，与网易云隔离）
 *
 * 对应需求：LOC-006
 */

import initSqlJs from 'sql.js';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import logger from './logger.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DB_PATH = join(__dirname, 'state.db');

// ---------------------------------------------------------------------------
// Database wrapper — provides better-sqlite3-compatible API on top of sql.js
// ---------------------------------------------------------------------------

class DBWrapper {
  /** @param {import('sql.js').Database} sqlDb */
  constructor(sqlDb) {
    this._db = sqlDb;
  }

  /**
   * Execute SQL and return all rows (like better-sqlite3 .all())
   */
  prepare(sql) {
    const self = this;
    return {
      all(...params) {
        try {
          const sanitized = params.map(v => v === undefined ? null : v);
          const stmt = self._db.prepare(sql);
          if (sanitized.length > 0) stmt.bind(sanitized);
          const rows = [];
          while (stmt.step()) {
            rows.push(stmt.getAsObject());
          }
          stmt.free();
          return rows;
        } catch (e) {
          logger.error('DB.prepare.all error', { sql: sql.slice(0, 80), error: e.message });
          throw e;
        }
      },
      get(...params) {
        try {
          const sanitized = params.map(v => v === undefined ? null : v);
          const stmt = self._db.prepare(sql);
          if (sanitized.length > 0) stmt.bind(sanitized);
          let row = null;
          if (stmt.step()) {
            row = stmt.getAsObject();
          }
          stmt.free();
          return row;
        } catch (e) {
          logger.error('DB.prepare.get error', { sql: sql.slice(0, 80), error: e.message });
          throw e;
        }
      },
      run(...params) {
        try {
          // sql.js rejects undefined — sanitize to null
          const sanitized = params.map(v => v === undefined ? null : v);
          self._db.run(sql, sanitized);
          return {
            changes: self._db.getRowsModified(),
            lastInsertRowid: self._db.getRowsModified() > 0
              ? self._db.exec("SELECT last_insert_rowid()")[0]?.values?.[0]?.[0] || 0
              : 0,
          };
        } catch (e) {
          logger.error('DB.prepare.run error', { sql: sql.slice(0, 80), error: e.message });
          throw e;
        }
      },
    };
  }

  exec(sql) {
    try {
      this._db.run(sql);
    } catch (e) {
      logger.error('DB.exec error', { sql: sql.slice(0, 80), error: e.message });
      throw e;
    }
  }

  close() {
    this._db.close();
  }

  export() {
    return this._db.export();
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

/** @type {DBWrapper|null} */
let _db = null;

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

const SCHEMA = `
CREATE TABLE IF NOT EXISTS messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  trace_id    TEXT    NOT NULL,
  role        TEXT    NOT NULL,
  content     TEXT    NOT NULL,
  source      TEXT,
  created_at  INTEGER NOT NULL,
  uid         TEXT
);

CREATE TABLE IF NOT EXISTS plays (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  trace_id    TEXT,
  song_id     TEXT    NOT NULL,
  title       TEXT    NOT NULL,
  artist      TEXT    NOT NULL,
  album       TEXT,
  duration_ms INTEGER,
  source      TEXT,
  started_at  INTEGER NOT NULL,
  ended_at    INTEGER,
  skip_reason TEXT,
  user_liked  INTEGER DEFAULT 0,
  uid         TEXT
);

CREATE TABLE IF NOT EXISTS ncm_songs (
  song_id   TEXT    NOT NULL,
  title     TEXT    NOT NULL,
  artist    TEXT    NOT NULL,
  album     TEXT,
  source    TEXT    NOT NULL,
  added_at  INTEGER NOT NULL,
  uid       TEXT,
  PRIMARY KEY (song_id, source, uid)
);

-- ★ v3.3: 平台内喜欢列表（与网易云数据完全隔离）
CREATE TABLE IF NOT EXISTS local_likes (
  song_id   TEXT    NOT NULL,
  title     TEXT    NOT NULL,
  artist    TEXT    NOT NULL,
  album     TEXT,
  liked_at  INTEGER NOT NULL,
  uid       TEXT    NOT NULL,
  PRIMARY KEY (song_id, uid)
);

CREATE TABLE IF NOT EXISTS ncm_playlist_sync (
  playlist_id    TEXT    PRIMARY KEY,
  name           TEXT    NOT NULL,
  song_count     INTEGER,
  last_synced_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS taste_profile (
  uid                 TEXT PRIMARY KEY,
  genre_distribution  TEXT,
  top_artists         TEXT,
  hourly_preference   TEXT,
  mood_clusters       TEXT,
  total_songs         INTEGER,
  skip_rate           REAL DEFAULT 0,
  novelty_preference  REAL DEFAULT 0.5,
  updated_at          INTEGER NOT NULL
);

-- ★ v3.7.0: 网易云每日推荐缓存（与 liked 数据隔离）
CREATE TABLE IF NOT EXISTS daily_songs (
  song_id    TEXT NOT NULL,
  title      TEXT NOT NULL,
  artist     TEXT NOT NULL,
  album      TEXT,
  reason     TEXT,
  fetched_at INTEGER NOT NULL,
  uid        TEXT NOT NULL,
  PRIMARY KEY (song_id, uid)
);

CREATE TABLE IF NOT EXISTS daily_playlists (
  playlist_id TEXT NOT NULL,
  name        TEXT NOT NULL,
  cover       TEXT,
  track_count INTEGER,
  fetched_at  INTEGER NOT NULL,
  uid         TEXT NOT NULL,
  PRIMARY KEY (playlist_id, uid)
);

-- ★ v3.7.0: 反馈事件（替代已废弃的 plays 表，用于 mood_check 与后续推荐调权）
CREATE TABLE IF NOT EXISTS feedback_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  uid        TEXT,
  song_id    TEXT,
  title      TEXT,
  artist     TEXT,
  action     TEXT NOT NULL,
  reason     TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS plan (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  cron      TEXT    NOT NULL,
  action    TEXT    NOT NULL,
  payload   TEXT,
  enabled   INTEGER NOT NULL DEFAULT 1,
  last_run  INTEGER,
  next_run  INTEGER NOT NULL,
  UNIQUE(cron, action)
);

CREATE TABLE IF NOT EXISTS prefs (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tts_cache (
  hash       TEXT PRIMARY KEY,
  text       TEXT NOT NULL,
  voice      TEXT NOT NULL,
  path       TEXT NOT NULL,
  hit_count  INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS genre_cache (
  artist     TEXT PRIMARY KEY,
  genres     TEXT NOT NULL,
  confidence REAL DEFAULT 0.7,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ncm_sync_state (
  uid           TEXT PRIMARY KEY,
  last_sync_at  INTEGER NOT NULL DEFAULT 0,
  sync_type     TEXT    NOT NULL DEFAULT 'full',
  liked_count   INTEGER DEFAULT 0,
  status        TEXT    NOT NULL DEFAULT 'never',
  error_message TEXT,
  updated_at    INTEGER
);

-- ★ v3.8.0: 电台会话状态（不再依赖蒸馏画像，保存会话风格/已推荐历史用于去重）
CREATE TABLE IF NOT EXISTS radio_sessions (
  uid             TEXT PRIMARY KEY,
  style           TEXT,
  queue_json      TEXT,
  played_json     TEXT,
  last_batch_json TEXT,
  batch_size      INTEGER DEFAULT 3,
  updated_at      INTEGER NOT NULL
);
`;

const INDEXES = `
CREATE INDEX IF NOT EXISTS idx_messages_trace   ON messages(trace_id);
CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_uid     ON messages(uid);
CREATE INDEX IF NOT EXISTS idx_plays_started    ON plays(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_plays_song       ON plays(song_id);
CREATE INDEX IF NOT EXISTS idx_plays_uid        ON plays(uid);
CREATE INDEX IF NOT EXISTS idx_ncm_songs_artist ON ncm_songs(artist);
CREATE INDEX IF NOT EXISTS idx_ncm_songs_source ON ncm_songs(source);
CREATE INDEX IF NOT EXISTS idx_ncm_songs_uid    ON ncm_songs(uid);
CREATE INDEX IF NOT EXISTS idx_local_likes_uid  ON local_likes(uid);
CREATE INDEX IF NOT EXISTS idx_local_likes_time ON local_likes(liked_at DESC);
CREATE INDEX IF NOT EXISTS idx_daily_songs_uid  ON daily_songs(uid);
CREATE INDEX IF NOT EXISTS idx_feedback_uid_time ON feedback_events(uid, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_plan_next        ON plan(next_run);
`;

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * 初始化数据库（异步，需 await）
 * @returns {Promise<DBWrapper>}
 */
export async function initDB() {
  if (_db) return _db;

  const dir = dirname(DB_PATH);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }

  logger.info(`initDB: loading ${DB_PATH}`);

  const SQL = await initSqlJs();

  let sqlDb;
  if (existsSync(DB_PATH)) {
    try {
      const buffer = readFileSync(DB_PATH);
      sqlDb = new SQL.Database(buffer);
      logger.info('initDB: loaded existing database');
    } catch (e) {
      logger.warn('initDB: failed to load, creating new', { error: e.message });
      sqlDb = new SQL.Database();
    }
  } else {
    sqlDb = new SQL.Database();
  }

  _db = new DBWrapper(sqlDb);

  // 建表（CREATE TABLE IF NOT EXISTS 对已存在的表是 no-op）
  _db.exec(SCHEMA);

  // ★ v3.2: 迁移 — 为 plays/messages/ncm_songs 添加 uid 列 + 重建 ncm_songs 三字段主键
  // ★ 必须在 INDEXES 之前执行，否则索引引用 uid 列会报 "no such column: uid"
  migrateUidColumns(_db);
  // ★ v3.7.0: taste_profile 迁移为按 uid 存储（PRIMARY KEY uid）
  migrateTasteProfile(_db);
  // ★ v3.8.0: ncm_sync_state 迁移为按 uid 存储（PRIMARY KEY uid）
  migrateSyncState(_db);
  // ★ v3.8.0: 清理历史遗留的非 liked 来源歌曲（歌单/历史旧数据），统一统计口径
  cleanupLegacySources(_db);

  // 创建索引（此时 uid 列已存在）
  _db.exec(INDEXES);

  // 默认数据
  const now = Date.now();
  for (const [key, value] of [['volume', '0.8'], ['voice', '"default"'], ['brain.provider', '"deepseek"']]) {
    _db.prepare(`INSERT OR IGNORE INTO prefs (key, value, updated_at) VALUES (?, ?, ?)`).run(key, value, now);
  }
  for (const p of [
    { cron: '0 7 * * *', action: 'morning_plan' },
    { cron: '0 9 * * *', action: 'morning_brief' },
    { cron: '0 * * * *', action: 'mood_check' },
  ]) {
    _db.prepare(`INSERT OR IGNORE INTO plan (cron, action, payload, enabled, next_run) VALUES (?, ?, '{}', 1, ?)`).run(p.cron, p.action, now);
  }

  saveToDisk();
  logger.info('initDB: database ready');
  return _db;
}

/**
 * 获取数据库实例
 * @returns {DBWrapper}
 */
export function getDB() {
  if (!_db) throw new Error('Database not initialized — call initDB() first');
  return _db;
}

/**
 * 持久化到磁盘（★ v3.8.0: 原子写入 tmp + rename，避免写一半损坏 state.db）
 */
export function saveToDisk() {
  if (!_db) return;
  try {
    const data = Buffer.from(_db.export());
    const tmpPath = DB_PATH + '.tmp';
    try {
      writeFileSync(tmpPath, data);
      renameSync(tmpPath, DB_PATH);
    } catch (renameErr) {
      // Windows 下若 rename 失败则退回直接覆盖写，并清理临时文件
      try { writeFileSync(DB_PATH, data); } catch { /* ignore */ }
      try { unlinkSync(tmpPath); } catch { /* ignore */ }
    }
  } catch (e) {
    logger.error('saveToDisk: failed', { error: e.message });
  }
}

/**
 * 关闭数据库
 */
export function closeDB() {
  if (_db) {
    saveToDisk();
    _db.close();
    _db = null;
    logger.info('closeDB: database closed');
  }
}

// ---------------------------------------------------------------------------
// ★ v3.2: Schema 迁移 — 为 plays/messages/ncm_songs 添加 uid 列
// ---------------------------------------------------------------------------

/**
 * 为已有数据库的 plays/messages/ncm_songs 表添加 uid 列。
 * 新建库已包含 uid 列（SCHEMA 中定义），此函数仅处理旧库升级。
 * 同时重建 ncm_songs 表以支持 (song_id, source, uid) 三字段复合主键。
 */
function migrateUidColumns(db) {
  try {
    // --- plays 表：添加 uid 列 ---
    const playsCols = db.prepare("PRAGMA table_info('plays')").all();
    if (playsCols.length > 0 && !playsCols.some(c => c.name === 'uid')) {
      db.exec('ALTER TABLE plays ADD COLUMN uid TEXT');
      logger.info('migrateUidColumns: added uid column to plays');
    }

    // --- messages 表：添加 uid 列 ---
    const msgCols = db.prepare("PRAGMA table_info('messages')").all();
    if (msgCols.length > 0 && !msgCols.some(c => c.name === 'uid')) {
      db.exec('ALTER TABLE messages ADD COLUMN uid TEXT');
      logger.info('migrateUidColumns: added uid column to messages');
    }

    // --- ncm_songs 表：重建以支持 (song_id, source, uid) 复合主键 ---
    const songCols = db.prepare("PRAGMA table_info('ncm_songs')").all();
    if (songCols.length === 0) return;

    const hasUid = songCols.some(c => c.name === 'uid');
    const pkCols = songCols.filter(c => c.pk > 0);

    // 如果已有 uid 列且主键已是三字段，无需迁移
    if (hasUid && pkCols.length >= 3) {
      logger.debug('migrateUidColumns: ncm_songs already has uid + 3-col PK');
      return;
    }

    logger.info('migrateUidColumns: rebuilding ncm_songs with (song_id, source, uid) PK...');

    db.exec(`
      CREATE TABLE IF NOT EXISTS ncm_songs_new (
        song_id   TEXT NOT NULL,
        title     TEXT NOT NULL,
        artist    TEXT NOT NULL,
        album     TEXT,
        source    TEXT NOT NULL,
        added_at  INTEGER NOT NULL,
        uid       TEXT,
        PRIMARY KEY (song_id, source, uid)
      )
    `);

    // 复制数据（旧数据 uid 设为 NULL，首次登录时由 claimLegacyData 认领）
    db.exec(`
      INSERT OR REPLACE INTO ncm_songs_new (song_id, title, artist, album, source, added_at, uid)
      SELECT song_id, title, artist, album, source, added_at, ${hasUid ? 'uid' : 'NULL'} FROM ncm_songs
    `);

    db.exec('DROP TABLE ncm_songs');
    db.exec('ALTER TABLE ncm_songs_new RENAME TO ncm_songs');

    db.exec('CREATE INDEX IF NOT EXISTS idx_ncm_songs_artist ON ncm_songs(artist)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_ncm_songs_source ON ncm_songs(source)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_ncm_songs_uid ON ncm_songs(uid)');

    const count = db.prepare('SELECT COUNT(*) as cnt FROM ncm_songs').get();
    logger.info(`migrateUidColumns: ncm_songs rebuilt — ${count?.cnt || 0} rows`);
  } catch (e) {
    logger.error('migrateUidColumns: failed', { error: e.message });
  }
}

/**
 * ★ v3.7.0: taste_profile 按 UID 隔离迁移。
 * 旧表为单行 (id=1) 结构，迁移为 uid 主键表，旧数据归属 uid=''（首次登录由 claimLegacyData 认领）。
 */
function migrateTasteProfile(db) {
  try {
    const cols = db.prepare("PRAGMA table_info('taste_profile')").all();
    if (cols.length === 0) return;
    if (cols.some(c => c.name === 'uid') && !cols.some(c => c.name === 'id')) return;

    const hasNovelty = cols.some(c => c.name === 'novelty_preference');
    const hasSkipRate = cols.some(c => c.name === 'skip_rate');
    logger.info('migrateTasteProfile: rebuilding taste_profile with uid PK...');

    db.exec(`
      CREATE TABLE IF NOT EXISTS taste_profile_new (
        uid                 TEXT PRIMARY KEY,
        genre_distribution  TEXT,
        top_artists         TEXT,
        hourly_preference   TEXT,
        mood_clusters       TEXT,
        total_songs         INTEGER,
        skip_rate           REAL DEFAULT 0,
        novelty_preference  REAL DEFAULT 0.5,
        updated_at          INTEGER NOT NULL
      )
    `);
    db.exec(`
      INSERT OR REPLACE INTO taste_profile_new
        (uid, genre_distribution, top_artists, hourly_preference, mood_clusters, total_songs, skip_rate, novelty_preference, updated_at)
      SELECT '', genre_distribution, top_artists, hourly_preference, mood_clusters, total_songs,
             ${hasSkipRate ? 'COALESCE(skip_rate,0)' : '0'},
             ${hasNovelty ? 'COALESCE(novelty_preference,0.5)' : '0.5'},
             updated_at
      FROM taste_profile
    `);
    db.exec('DROP TABLE taste_profile');
    db.exec('ALTER TABLE taste_profile_new RENAME TO taste_profile');
    logger.info('migrateTasteProfile: done');
  } catch (e) {
    logger.error('migrateTasteProfile: failed', { error: e.message });
  }
}

/**
 * ★ v3.8.0: ncm_sync_state 从全局单行迁移为按 uid 主键。
 */
function migrateSyncState(db) {
  try {
    const cols = db.prepare("PRAGMA table_info('ncm_sync_state')").all();
    if (cols.length === 0) return;
    if (cols.some(c => c.name === 'uid') && !cols.some(c => c.name === 'id')) return;

    logger.info('migrateSyncState: rebuilding ncm_sync_state with uid PK...');
    db.exec(`
      CREATE TABLE IF NOT EXISTS ncm_sync_state_new (
        uid           TEXT PRIMARY KEY,
        last_sync_at  INTEGER NOT NULL DEFAULT 0,
        sync_type     TEXT    NOT NULL DEFAULT 'full',
        liked_count   INTEGER DEFAULT 0,
        status        TEXT    NOT NULL DEFAULT 'never',
        error_message TEXT,
        updated_at    INTEGER
      )
    `);
    db.exec(`
      INSERT OR REPLACE INTO ncm_sync_state_new
        (uid, last_sync_at, sync_type, liked_count, status, error_message, updated_at)
      SELECT '', last_sync_at, sync_type, liked_count, status, error_message, COALESCE(last_sync_at, 0)
      FROM ncm_sync_state
    `);
    db.exec('DROP TABLE ncm_sync_state');
    db.exec('ALTER TABLE ncm_sync_state_new RENAME TO ncm_sync_state');
    logger.info('migrateSyncState: done');
  } catch (e) {
    logger.error('migrateSyncState: failed', { error: e.message });
  }
}

/**
 * ★ v3.8.0: 清理历史遗留数据 — ncm_songs 只保留 source='liked'。
 * 旧版本写入的 playlist:* / history 行会干扰统计口径与排查，迁移时一次性清除。
 */
function cleanupLegacySources(db) {
  try {
    const r = db.prepare("DELETE FROM ncm_songs WHERE source != 'liked'").run();
    if (r.changes > 0) {
      logger.info(`cleanupLegacySources: removed ${r.changes} legacy non-liked song rows`);
    }
  } catch (e) {
    logger.warn('cleanupLegacySources: failed', { error: e.message });
  }
}

/**
 * 认领遗留数据 — 首次登录时将 uid 为 NULL 的数据归属给当前用户。
 * @param {string} uid
 */
export function claimLegacyData(uid) {
  if (!uid) return;
  try {
    const db = getDB();
    const r1 = db.prepare("UPDATE ncm_songs SET uid = ? WHERE uid IS NULL").run(uid);
    const r2 = db.prepare("UPDATE plays SET uid = ? WHERE uid IS NULL").run(uid);
    const r3 = db.prepare("UPDATE messages SET uid = ? WHERE uid IS NULL").run(uid);
    const r4 = db.prepare("UPDATE OR IGNORE taste_profile SET uid = ? WHERE uid = ''").run(uid);
    const r5 = db.prepare("UPDATE OR IGNORE daily_songs SET uid = ? WHERE uid = ''").run(uid);
    const r6 = db.prepare("UPDATE OR IGNORE daily_playlists SET uid = ? WHERE uid = ''").run(uid);
    const r7 = db.prepare("UPDATE OR IGNORE ncm_sync_state SET uid = ? WHERE uid = ''").run(uid);
    const total = (r1.changes || 0) + (r2.changes || 0) + (r3.changes || 0) + (r4.changes || 0) + (r5.changes || 0) + (r6.changes || 0) + (r7.changes || 0);
    if (total > 0) {
      logger.info(`claimLegacyData: claimed ${total} legacy rows for uid=${uid}`);
      saveToDisk();
    }
  } catch (e) {
    logger.error('claimLegacyData: failed', { error: e.message });
  }
}
