/**
 * 跨设备备份导出 / 导入（★ v3.10.3 从 main.js 抽离便于单测）
 * 仅处理当前登录用户的数据，不包含 Cookie。
 */

const TABLES = [
  {
    name: 'ncm_songs',
    select: "SELECT song_id,title,artist,album,source,added_at FROM ncm_songs WHERE source='liked' AND uid=?",
    deleteSql: 'DELETE FROM ncm_songs WHERE uid = ?',
    insertSql: 'INSERT OR REPLACE INTO ncm_songs (song_id,title,artist,album,source,added_at,uid) VALUES (?,?,?,?,?,?,?)',
    map: (r, uid) => r.song_id ? [String(r.song_id), String(r.title || ''), String(r.artist || ''), String(r.album || ''), 'liked', Number(r.added_at) || Date.now(), uid] : null,
  },
  {
    name: 'local_likes',
    select: 'SELECT song_id,title,artist,album,liked_at FROM local_likes WHERE uid=?',
    deleteSql: 'DELETE FROM local_likes WHERE uid = ?',
    insertSql: 'INSERT OR REPLACE INTO local_likes (song_id,title,artist,album,liked_at,uid) VALUES (?,?,?,?,?,?)',
    map: (r, uid) => r.song_id ? [String(r.song_id), String(r.title || ''), String(r.artist || ''), String(r.album || ''), Number(r.liked_at) || Date.now(), uid] : null,
  },
  {
    name: 'radio_sessions',
    // ★ v3.11.1: 含 scene/explore 列；旧版本备份无该字段 → map 安全回退 ''/null
    select: 'SELECT style,queue_json,played_json,last_batch_json,batch_size,scene,explore,updated_at FROM radio_sessions WHERE uid=?',
    deleteSql: 'DELETE FROM radio_sessions WHERE uid = ?',
    insertSql: 'INSERT OR REPLACE INTO radio_sessions (uid,style,queue_json,played_json,last_batch_json,batch_size,scene,explore,updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
    map: (r, uid) => [
      uid,
      String(r.style || ''),
      String(r.queue_json || '[]'),
      String(r.played_json || '[]'),
      String(r.last_batch_json || '[]'),
      Number(r.batch_size) || 3,
      r.scene === undefined || r.scene === null ? null : String(r.scene),
      r.explore === undefined || r.explore === null || r.explore === '' ? null : Number(r.explore),
      Number(r.updated_at) || Date.now(),
    ],
  },
  {
    name: 'messages',
    select: 'SELECT trace_id,role,content,source,created_at FROM messages WHERE uid=?',
    deleteSql: 'DELETE FROM messages WHERE uid = ?',
    insertSql: 'INSERT INTO messages (trace_id,role,content,source,created_at,uid) VALUES (?,?,?,?,?,?)',
    map: (r, uid) => r.content ? [String(r.trace_id || ''), String(r.role || 'user'), String(r.content), String(r.source || 'import'), Number(r.created_at) || Date.now(), uid] : null,
  },
  {
    name: 'feedback_events',
    select: 'SELECT song_id,title,artist,action,reason,created_at FROM feedback_events WHERE uid=?',
    deleteSql: 'DELETE FROM feedback_events WHERE uid = ?',
    insertSql: 'INSERT INTO feedback_events (uid,song_id,title,artist,action,reason,created_at) VALUES (?,?,?,?,?,?,?)',
    map: (r, uid) => r.action ? [uid, String(r.song_id || ''), String(r.title || ''), String(r.artist || ''), String(r.action), r.reason ?? null, Number(r.created_at) || Date.now()] : null,
  },
  {
    name: 'daily_songs',
    select: 'SELECT song_id,title,artist,album,reason,fetched_at FROM daily_songs WHERE uid=?',
    deleteSql: 'DELETE FROM daily_songs WHERE uid = ?',
    insertSql: 'INSERT OR REPLACE INTO daily_songs (song_id,title,artist,album,reason,fetched_at,uid) VALUES (?,?,?,?,?,?,?)',
    map: (r, uid) => r.song_id ? [String(r.song_id), String(r.title || ''), String(r.artist || ''), String(r.album || ''), String(r.reason || ''), Number(r.fetched_at) || Date.now(), uid] : null,
  },
  {
    name: 'daily_playlists',
    select: 'SELECT playlist_id,name,cover,track_count,fetched_at FROM daily_playlists WHERE uid=?',
    deleteSql: 'DELETE FROM daily_playlists WHERE uid = ?',
    insertSql: 'INSERT OR REPLACE INTO daily_playlists (playlist_id,name,cover,track_count,fetched_at,uid) VALUES (?,?,?,?,?,?)',
    map: (r, uid) => r.playlist_id ? [String(r.playlist_id), String(r.name || ''), String(r.cover || ''), Number(r.track_count) || 0, Number(r.fetched_at) || Date.now(), uid] : null,
  },
  {
    name: 'ncm_sync_state',
    select: 'SELECT last_sync_at,sync_type,liked_count,status,error_message,updated_at FROM ncm_sync_state WHERE uid=?',
    deleteSql: 'DELETE FROM ncm_sync_state WHERE uid = ?',
    insertSql: 'INSERT OR REPLACE INTO ncm_sync_state (uid,last_sync_at,sync_type,liked_count,status,error_message,updated_at) VALUES (?,?,?,?,?,?,?)',
    map: (r, uid) => [uid, Number(r.last_sync_at) || Date.now(), String(r.sync_type || 'import'), Number(r.liked_count) || 0, String(r.status || 'done'), r.error_message ?? null, Number(r.updated_at) || Date.now()],
  },
];

/**
 * 导出当前用户数据（不含 Cookie）
 * @param {import('sql.js').Database} db - DBWrapper 或兼容对象
 * @param {string} uid
 */
export function exportBackup(db, uid) {
  const tables = {};
  for (const t of TABLES) {
    tables[t.name] = db.prepare(t.select).all(uid);
  }
  return {
    success: true,
    version: '3.10.3',
    exportedAt: Date.now(),
    uid,
    tables,
  };
}

/**
 * 导入备份数据（仅覆盖当前用户的数据）
 *
 * ★ v3.10.5:
 * - 事务包裹：任一表写入失败整体回滚，避免半删状态被周期落盘持久化
 * - 只处理备份中真实出现的表：部分备份（缺少某表）不再清空本地对应表
 * - 空/无法识别的备份对象直接 no-op（不清库）
 * @param {*} db
 * @param {string} uid
 * @param {Object} tables
 * @returns {{ imported: Record<string, number>, totalSongs: number }}
 */
export function importBackup(db, uid, tables) {
  if (!uid) throw new Error('not_logged_in');
  if (!tables || typeof tables !== 'object') throw new Error('invalid backup');

  const imported = {};
  for (const t of TABLES) imported[t.name] = 0;

  // 仅导入备份中存在的表（值为数组的键）
  const present = TABLES.filter(t => Array.isArray(tables[t.name]));
  if (present.length === 0) return { imported, totalSongs: 0 };

  db.exec('BEGIN');
  try {
    for (const t of present) {
      db.prepare(t.deleteSql).run(uid);
      const stmt = db.prepare(t.insertSql);
      let n = 0;
      for (const raw of tables[t.name]) {
        try {
          const fields = t.map(raw || {}, uid);
          if (fields) { stmt.run(...fields); n++; }
        } catch { /* skip malformed row */ }
      }
      imported[t.name] = n;
    }
    db.exec('COMMIT');
  } catch (e) {
    // 回滚内存库，避免残缺状态被后续 saveToDisk 持久化
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  return { imported, totalSongs: imported.ncm_songs || 0 };
}
