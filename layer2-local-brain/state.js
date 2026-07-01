/**
 * 状态持久化 — SQLite state.db
 *
 * 管理 8 张数据表 + 索引。
 * 使用 sql.js (WebAssembly) — 纯 JS 实现，无需原生编译。
 * 提供兼容 better-sqlite3 的同步 API。
 *
 * 对应需求：LOC-006
 */

import initSqlJs from 'sql.js';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
  created_at  INTEGER NOT NULL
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
  user_liked  INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS ncm_songs (
  song_id   TEXT    PRIMARY KEY,
  title     TEXT    NOT NULL,
  artist    TEXT    NOT NULL,
  album     TEXT,
  source    TEXT    NOT NULL,
  added_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ncm_playlist_sync (
  playlist_id    TEXT    PRIMARY KEY,
  name           TEXT    NOT NULL,
  song_count     INTEGER,
  last_synced_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS taste_profile (
  id                  INTEGER PRIMARY KEY DEFAULT 1,
  genre_distribution  TEXT,
  top_artists         TEXT,
  hourly_preference   TEXT,
  mood_clusters       TEXT,
  total_songs         INTEGER,
  updated_at          INTEGER NOT NULL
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
  id              INTEGER PRIMARY KEY DEFAULT 1,
  last_sync_at    INTEGER NOT NULL DEFAULT 0,
  sync_type       TEXT    NOT NULL DEFAULT 'full',
  liked_count     INTEGER DEFAULT 0,
  playlist_count  INTEGER DEFAULT 0,
  history_count   INTEGER DEFAULT 0,
  status          TEXT    NOT NULL DEFAULT 'never',
  error_message   TEXT
);
`;

const INDEXES = `
CREATE INDEX IF NOT EXISTS idx_messages_trace   ON messages(trace_id);
CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_plays_started    ON plays(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_plays_song       ON plays(song_id);
CREATE INDEX IF NOT EXISTS idx_ncm_songs_artist ON ncm_songs(artist);
CREATE INDEX IF NOT EXISTS idx_ncm_songs_source ON ncm_songs(source);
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

  // 建表
  _db.exec(SCHEMA);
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
 * 持久化到磁盘
 */
export function saveToDisk() {
  if (!_db) return;
  try {
    const data = _db.export();
    writeFileSync(DB_PATH, Buffer.from(data));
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
