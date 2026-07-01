/**
 * 网易云数据同步管理器 — Sync Manager
 *
 * 核心逻辑：
 *   1. 首次同步 → 全量拉取
 *   2. 后续启动 → 检查本地缓存时间戳
 *      - 24h 内同步过 → 直接使用缓存
 *      - 超过 24h → 增量拉取（仅拉新增/变化）
 *   3. 提供 getCachedSongs() 直接读取本地 ncm_songs 表
 *
 * 对应需求：NCM-007 (增量更新), BUGFIX #1
 * 版本：v3.1
 */

import logger from '../../layer2-local-brain/logger.js';
import { getCookie } from './account.js';
import { getDB } from '../../layer2-local-brain/state.js';

// ---------------------------------------------------------------------------
// Sync state management
// ---------------------------------------------------------------------------

/**
 * 获取上次同步时间
 * @returns {number} timestamp or 0
 */
function getLastSyncTime() {
  try {
    const db = getDB();
    const row = db.prepare(
      'SELECT last_sync_at FROM ncm_sync_state WHERE id = 1'
    ).get();
    return row?.last_sync_at || 0;
  } catch {
    return 0;
  }
}

/**
 * 获取同步摘要
 * @returns {{ lastSyncAt: number, likedCount: number, playlistCount: number, historyCount: number, status: string }}
 */
function getSyncSummary() {
  try {
    const db = getDB();
    const row = db.prepare('SELECT * FROM ncm_sync_state WHERE id = 1').get();
    return {
      lastSyncAt: row?.last_sync_at || 0,
      likedCount: row?.liked_count || 0,
      playlistCount: row?.playlist_count || 0,
      historyCount: row?.history_count || 0,
      status: row?.status || 'never',
    };
  } catch {
    return { lastSyncAt: 0, likedCount: 0, playlistCount: 0, historyCount: 0, status: 'never' };
  }
}

/**
 * 更新同步状态
 */
function updateSyncState(data) {
  try {
    const db = getDB();
    db.prepare(`
      INSERT OR REPLACE INTO ncm_sync_state
        (id, last_sync_at, sync_type, liked_count, playlist_count, history_count, status, error_message)
      VALUES (1, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      Date.now(),
      data.syncType || 'full',
      data.likedCount || 0,
      data.playlistCount || 0,
      data.historyCount || 0,
      data.status || 'done',
      data.errorMessage || null
    );
  } catch (e) {
    logger.error('updateSyncState: failed', { error: e.message });
  }
}

// ---------------------------------------------------------------------------
// Cache helpers
// ---------------------------------------------------------------------------

/**
 * 从本地 ncm_songs 表读取缓存歌曲
 * @param {{ source?: string, limit?: number, offset?: number }} filters
 * @returns {Array}
 */
export function getCachedSongs(filters = {}) {
  try {
    const db = getDB();
    let sql = 'SELECT * FROM ncm_songs WHERE 1=1';
    const params = [];

    // ★ 统一使用参数化查询，避免硬编码字符串带来的问题
    if (filters.source) {
      if (filters.source === 'liked') {
        sql += ' AND source = ?';
        params.push('liked');
      } else if (filters.source === 'history') {
        sql += ' AND source = ?';
        params.push('history');
      } else if (filters.source.startsWith('playlist:')) {
        sql += ' AND source = ?';
        params.push(filters.source);
      } else {
        // 其他来源直接参数化匹配
        sql += ' AND source = ?';
        params.push(filters.source);
      }
    }

    sql += ' ORDER BY added_at DESC';

    const limit = filters.limit || 500;
    const offset = filters.offset || 0;
    sql += ' LIMIT ? OFFSET ?';
    params.push(limit, offset);

    logger.debug(`getCachedSongs: source="${filters.source || 'all'}" limit=${limit} offset=${offset} params=${params.length}`);
    return db.prepare(sql).all(...params);
  } catch (e) {
    logger.error('getCachedSongs: failed', { error: e.message, source: filters.source });
    return [];
  }
}

/**
 * 获取各分类歌曲数量
 */
export function getCachedSongCounts() {
  try {
    const db = getDB();
    const total = db.prepare('SELECT COUNT(*) as cnt FROM ncm_songs').get();
    const liked = db.prepare("SELECT COUNT(*) as cnt FROM ncm_songs WHERE source = 'liked'").get();
    const history = db.prepare("SELECT COUNT(*) as cnt FROM ncm_songs WHERE source = 'history'").get();
    const playlists = db.prepare("SELECT COUNT(*) as cnt FROM ncm_songs WHERE source LIKE 'playlist:%'").get();

    return {
      total: total?.cnt || 0,
      liked: liked?.cnt || 0,
      history: history?.cnt || 0,
      playlists: playlists?.cnt || 0,
    };
  } catch (e) {
    return { total: 0, liked: 0, history: 0, playlists: 0 };
  }
}

/**
 * 检查缓存是否可用
 * @param {number} maxAgeMs - 最大缓存有效期（默认 24h）
 * @returns {boolean}
 */
export function isCacheValid(maxAgeMs = 24 * 60 * 60 * 1000) {
  const lastSync = getLastSyncTime();
  if (lastSync === 0) return false;

  const age = Date.now() - lastSync;
  if (age > maxAgeMs) return false;

  // 还要检查 ncm_songs 表是否有数据
  const counts = getCachedSongCounts();
  return counts.total > 0;
}

// ---------------------------------------------------------------------------
// Smart sync
// ---------------------------------------------------------------------------

/**
 * 智能同步：根据缓存状态决定同步策略
 *
 * @param {{ force?: boolean, maxCacheAge?: number }} [options]
 * @returns {Promise<{ fromCache: boolean, totalSongs: number, counts: Object, syncType: string }>}
 */
export async function smartSync(options = {}) {
  const { force = false, maxCacheAge = 24 * 60 * 60 * 1000 } = options;

  logger.info('smartSync: checking cache state...');

  // 检查登录状态
  const cookie = await getCookie();
  if (!cookie) {
    logger.info('smartSync: not logged in, skipping');
    return { fromCache: false, totalSongs: 0, counts: { total: 0, liked: 0, history: 0, playlists: 0 }, syncType: 'skipped' };
  }

  // Step 1: 缓存有效且非强制 → 直接返回缓存
  if (!force && isCacheValid(maxCacheAge)) {
    const counts = getCachedSongCounts();
    const summary = getSyncSummary();
    const age = Date.now() - summary.lastSyncAt;
    const ageStr = age < 3600000
      ? `${Math.round(age / 60000)} 分钟前`
      : `${Math.round(age / 3600000)} 小时前`;

    logger.info(`smartSync: ✓ cache valid (${ageStr}) — ${counts.total} songs`);
    return {
      fromCache: true,
      totalSongs: counts.total,
      counts,
      syncType: 'cache',
      lastSyncAt: summary.lastSyncAt,
      ageStr,
    };
  }

  // Step 2: 需要同步
  const { syncAll } = await import('./user-data.js');
  updateSyncState({ status: 'syncing', syncType: force ? 'force' : 'full' });

  logger.info(`smartSync: starting ${force ? 'force' : 'full'} sync...`);

  try {
    const result = await syncAll();

    // 更新同步状态
    updateSyncState({
      syncType: force ? 'force' : 'full',
      likedCount: result.liked,
      playlistCount: result.playlist_count,
      historyCount: result.history,
      status: 'done',
    });

    const counts = getCachedSongCounts();
    logger.info(`smartSync: ✓ sync complete — ${counts.total} songs total`);

    return {
      fromCache: false,
      totalSongs: counts.total,
      counts,
      syncType: force ? 'force' : 'full',
      lastSyncAt: Date.now(),
      detail: result,
    };
  } catch (e) {
    logger.error('smartSync: sync failed', { error: e.message });

    // 同步失败但可能有旧缓存
    const counts = getCachedSongCounts();
    if (counts.total > 0) {
      updateSyncState({ status: 'error', errorMessage: e.message });
      logger.warn(`smartSync: sync failed but ${counts.total} cached songs available`);
      return {
        fromCache: true,
        totalSongs: counts.total,
        counts,
        syncType: 'stale_cache',
        lastSyncAt: getLastSyncTime(),
        error: e.message,
      };
    }

    updateSyncState({ status: 'error', errorMessage: e.message });
    throw e;
  }
}

/**
 * 获取同步状态（供 API 查询）
 */
export function getSyncStatus() {
  const summary = getSyncSummary();
  const counts = getCachedSongCounts();
  const cacheValid = isCacheValid();

  return {
    ...summary,
    currentCounts: counts,
    cacheValid,
    nextSyncRecommended: !cacheValid,
  };
}
