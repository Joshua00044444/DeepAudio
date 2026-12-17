/**
 * 网易云用户数据拉取
 *
 * ★ v3.3: 仅拉取「我喜欢的音乐」(liked)，增量差异同步。
 * ★ v3.10.3: 已清理废弃的 fetchPlaylists / fetchHistory 死代码。
 * 支持自动分页，幂等写入（INSERT OR REPLACE）。
 *
 * 对应需求：NCM-002, NCM-007
 */

import logger from '../../layer2-local-brain/logger.js';
import { getCookie } from './account.js';
import {
  likelist,
} from './loader.js';

// ---------------------------------------------------------------------------
// Types (JSDoc)
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} SongRecord
 * @property {string} song_id - 网易云歌曲 ID
 * @property {string} title - 歌名
 * @property {string} artist - 艺人名
 * @property {string} [album] - 专辑名
 */

/**
 * @typedef {Object} SyncResult
 * @property {number} liked - 收藏歌曲总数
 * @property {number} added - 本次新增歌曲数
 * @property {number} removed - 本次移除歌曲数
 */

// ---------------------------------------------------------------------------
// DB helpers
// ---------------------------------------------------------------------------

// 延迟加载避免循环依赖
let _getDBCache = null;
function await_getDB() {
  if (!_getDBCache) {
    _getDBCache = import('../../layer2-local-brain/state.js');
  }
  return _getDBCache;  // 返回 Promise<Module>
}

/**
 * 批量写入歌曲到 ncm_songs 表（去重，幂等）
 * ★ v3.3: 仅使用 source='liked'（歌单/历史功能已移除）
 * @param {SongRecord[]} songs
 * @param {string} source - 数据来源（当前仅 'liked'）
 * @param {{ uid?: string }} [opts]
 * @returns {Promise<number>} 实际写入行数
 */
async function writeSongsToDB(songs, source, opts = {}) {
  if (!songs || songs.length === 0) return 0;

  try {
    const stateModule = await await_getDB();
    const db = stateModule.getDB();
    const uid = opts.uid || null;
    const stmt = db.prepare(
      `INSERT OR REPLACE INTO ncm_songs (song_id, title, artist, album, source, added_at, uid)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    const now = Date.now();
    let count = 0;
    for (const s of songs) {
      if (!s.song_id) continue;
      stmt.run(s.song_id, s.title || '', s.artist || '', s.album || '', source, now, uid);
      count++;
    }

    logger.debug(`writeSongsToDB: ${count} songs → source="${source}" uid=${uid || '(null)'}`);
    if (count > 0) stateModule.saveToDisk();
    return count;
  } catch (e) {
    logger.error('writeSongsToDB: failed', { error: e.message, source });
    return 0;
  }
}

// ---------------------------------------------------------------------------
// fetchLikedSongs — 「我喜欢的音乐」
// ---------------------------------------------------------------------------

/**
 * 拉取「我喜欢的音乐」完整列表 — ★ v3.3: 增量差异同步
 *
 * 1. 获取网易云云端全量 liked song ID 列表（轻量 API）
 * 2. 对比本地 ncm_songs 已有 song ID
 * 3. 仅拉取新增歌曲的详情（跳过已存在的）
 * 4. 删除云端已移除但本地仍存在的记录
 *
 * @param {{ uid?: string }} [opts]
 * @returns {Promise<{ added: number, removed: number, total: number }>}
 */
export async function fetchLikedSongs(opts = {}) {
  logger.info('fetchLikedSongs: starting incremental diff sync...');
  const cookie = await getCookie();
  if (!cookie) throw new Error('Not logged in — cookie required');

  const uid = await getCurrentUserId(cookie);
  const effectiveUid = opts.uid || uid;

  // 1) 拉取云端全量 liked song ID 列表
  const res = await likelist({ uid, cookie });
  const body = res?.body;

  if (body?.code !== 200) {
    throw new Error(`likelist failed: ${body?.message || `code=${body?.code}`}`);
  }

  const remoteIds = new Set((body.ids || []).map(String));
  logger.info(`fetchLikedSongs: remote has ${remoteIds.size} liked songs`);

  // 2) 获取本地已有的 liked song ID
  const stateModule = await await_getDB();
  const db = stateModule.getDB();
  const localRows = db.prepare(
    "SELECT song_id FROM ncm_songs WHERE source = 'liked' AND uid = ?"
  ).all(effectiveUid);
  const localIds = new Set(localRows.map(r => r.song_id));

  // 3) 计算差异
  const newIds = [...remoteIds].filter(id => !localIds.has(id));
  const removedIds = [...localIds].filter(id => !remoteIds.has(id));

  logger.info(`fetchLikedSongs: diff — ${newIds.length} new, ${removedIds.length} removed, ${localIds.size - removedIds.length} unchanged`);

  // 4) 拉取新增歌曲详情并写入
  let addedCount = 0;
  if (newIds.length > 0) {
    const { song_detail } = await import('./loader.js');
    const newTracks = await fetchSongsInBatches(newIds, cookie, song_detail);
    addedCount = await writeSongsToDB(newTracks, 'liked', { uid: effectiveUid });
    logger.info(`fetchLikedSongs: added ${addedCount} new songs`);
  }

  // 5) 删除云端已移除的本地记录
  let removedCount = 0;
  if (removedIds.length > 0) {
    const deleteStmt = db.prepare(
      "DELETE FROM ncm_songs WHERE song_id = ? AND source = 'liked' AND uid = ?"
    );
    for (const id of removedIds) {
      deleteStmt.run(id, effectiveUid);
      removedCount++;
    }
    if (removedCount > 0) stateModule.saveToDisk();
    logger.info(`fetchLikedSongs: removed ${removedCount} stale songs`);
  }

  const total = db.prepare(
    "SELECT COUNT(*) as cnt FROM ncm_songs WHERE source = 'liked' AND uid = ?"
  ).get(effectiveUid);

  logger.info(`fetchLikedSongs: done — added=${addedCount} removed=${removedCount} total=${total?.cnt || 0}`);
  return { added: addedCount, removed: removedCount, total: total?.cnt || 0 };
}

/**
 * ★ v3.8.0: 同步网易云数据 — 仅拉取「我喜欢的音乐」（增量差异同步）+ 刷新每日推荐。
 * 不再触发品味蒸馏（推荐链路已改为电台式直出歌单）。
 *
 * @param {{ uid?: string }} [opts]
 * @returns {Promise<{ liked: number, added: number, removed: number, dailySongs: number, dailyPlaylists: number }>}
 */
export async function syncAll(opts = {}) {
  logger.info('syncAll: ============ starting incremental sync ============');

  // 确保 cookie 有效
  const cookie = await getCookie();
  if (!cookie) throw new Error('Not logged in — cookie required');

  const uid = opts.uid || await getCurrentUserId(cookie);

  const result = {
    liked: 0,
    added: 0,
    removed: 0,
    dailySongs: 0,
    dailyPlaylists: 0,
  };

  // 1) 增量同步「我喜欢的音乐」（失败直接抛出，由 sync-service 标记 error 并保留旧缓存）
  const likedResult = await fetchLikedSongs({ uid });
  result.liked = likedResult.total;
  result.added = likedResult.added;
  result.removed = likedResult.removed;
  logger.info(`syncAll: ✓ liked: total=${result.liked} added=${result.added} removed=${result.removed}`);

  // 2) ★ v3.7.0: 刷新网易云每日推荐（歌曲 + 歌单），失败不影响同步
  try {
    const { refreshDailyRecommendations } = await import('./daily-recommend.js');
    const dailyResult = await refreshDailyRecommendations(uid);
    result.dailySongs = dailyResult.songs;
    result.dailyPlaylists = dailyResult.playlists;
  } catch (e) {
    logger.warn('syncAll: daily recommend skipped', { error: e.message });
  }

  logger.info('syncAll: ============ sync complete ============');
  logger.info(`syncAll: liked=${result.liked} added=${result.added} removed=${result.removed} daily=${result.dailySongs}`);
  return result;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * 从 cookie 中获取当前用户 UID
 * 多重降级方案确保获取到有效 UID
 */
async function getCurrentUserId(cookie) {
  // 方案1：调用 /user/account 获取完整账号信息（最可靠）
  try {
    const { user_account } = await import('./loader.js');
    const res = await user_account({ cookie });
    if (res?.body?.code === 200) {
      const id = res.body.account?.id || res.body.profile?.userId;
      if (id) {
        logger.debug(`getCurrentUserId: resolved UID=${id} via user_account`);
        return String(id);
      }
    }
  } catch (e) {
    logger.warn('getCurrentUserId: user_account failed, trying fallback', { error: e.message });
  }

  // 方案2：调用 /login/status 获取（需要有效 cookie）
  try {
    const { login_status } = await import('./loader.js');
    const res = await login_status({ cookie });
    if (res?.body?.code === 200) {
      const id = res.body.data?.account?.id || res.body.data?.profile?.userId;
      if (id) {
        logger.debug(`getCurrentUserId: resolved UID=${id} via login_status`);
        return String(id);
      }
    }
  } catch (e) {
    logger.warn('getCurrentUserId: login_status failed, trying final fallback', { error: e.message });
  }

  // 方案3：解析 cookie 中的 MUSIC_U 并尝试 user_detail
  try {
    const { user_detail } = await import('./loader.js');
    // 尝试用空 uid 调 user_detail（部分情况下返回当前登录用户）
    const res = await user_detail({ uid: '', cookie });
    if (res?.body?.code === 200 && res?.body?.profile?.userId) {
      logger.debug(`getCurrentUserId: resolved UID=${res.body.profile.userId} via user_detail`);
      return String(res.body.profile.userId);
    }
  } catch (e) {
    logger.warn('getCurrentUserId: all methods exhausted', { error: e.message });
  }

  // 兜底：返回空字符串（部分接口可能仍能工作）
  logger.warn('getCurrentUserId: unable to determine UID, using empty string');
  return '';
}

/**
 * 批量查询歌曲详情（避免单次请求过大）
 * @param {number[]} songIds
 * @param {string} cookie
 * @param {Function} songDetailFn - song_detail import
 * @param {number} [batchSize=500]
 * @returns {Promise<SongRecord[]>}
 */
async function fetchSongsInBatches(songIds, cookie, songDetailFn, batchSize = 500) {
  const results = [];

  for (let i = 0; i < songIds.length; i += batchSize) {
    const batch = songIds.slice(i, i + batchSize);
    const ids = batch.join(',');

    try {
      const res = await songDetailFn({ ids, cookie });
      const songs = res?.body?.songs || [];
      for (const s of songs) {
        results.push({
          song_id: String(s.id),
          title: s.name || '',
          artist: (s.ar || []).map(a => a.name).join('/'),
          album: s.al?.name || '',
        });
      }
      logger.debug(`fetchSongsInBatches: ${i + batch.length}/${songIds.length}`);
    } catch (e) {
      logger.error(`fetchSongsInBatches: batch ${i} failed`, { error: e.message });
    }
  }

  return results;
}
