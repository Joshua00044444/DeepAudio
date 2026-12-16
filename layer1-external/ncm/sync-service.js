/**
 * 同步服务 — 单飞（single-flight）+ 显式落盘 + SSE 进度/结果通知
 *
 * ★ v3.8.0: 统一入口 syncNow(uid, { trigger })
 *   - 同一 uid 并发触发复用同一个 Promise（避免登录回调/启动/手动点击重复同步）
 *   - 只做增量数据同步 + 每日推荐刷新，不再蒸馏
 *   - 通过 globalThis._broadcastSSE 推送 sync-start / sync-done / sync-error
 */

import logger from '../../layer2-local-brain/logger.js';
import { syncAll } from './user-data.js';
import { updateSyncState, getCachedSongCounts } from './sync-manager.js';

/** @type {Map<string, Promise<any>>} */
const inflight = new Map();

function broadcast(event, data) {
  try {
    if (typeof globalThis._broadcastSSE === 'function') {
      globalThis._broadcastSSE(event, { ...data, timestamp: Date.now() });
    }
  } catch { /* ignore */ }
}

export function isSyncing(uid) {
  if (uid) return inflight.has(String(uid));
  return inflight.size > 0;
}

/**
 * 触发同步（单飞）
 * @param {string} uid
 * @param {{ trigger?: 'startup'|'manual'|'login' }} [options]
 */
export async function syncNow(uid, { trigger = 'manual' } = {}) {
  if (!uid) throw new Error('not_logged_in');
  const key = String(uid);

  if (inflight.has(key)) {
    logger.info(`syncNow: reuse inflight sync for uid=${key} (trigger=${trigger})`);
    return inflight.get(key);
  }

  const promise = runSync(key, trigger);
  inflight.set(key, promise);
  try {
    return await promise;
  } finally {
    if (inflight.get(key) === promise) inflight.delete(key);
  }
}

async function runSync(uid, trigger) {
  broadcast('sync-start', { uid, trigger });
  updateSyncState(uid, { status: 'syncing', syncType: trigger });

  try {
    const result = await syncAll({ uid });

    updateSyncState(uid, {
      status: 'done',
      syncType: trigger,
      likedCount: result.liked,
    });

    const counts = getCachedSongCounts({ uid });
    logger.info(`syncNow: ✓ done (trigger=${trigger}) added=${result.added} removed=${result.removed} total=${result.liked}`);

    broadcast('sync-done', {
      trigger,
      added: result.added || 0,
      removed: result.removed || 0,
      total: result.liked || 0,
      dailySongs: result.dailySongs || 0,
      dailyPlaylists: result.dailyPlaylists || 0,
    });

    return {
      success: true,
      fromCache: false,
      trigger,
      totalSongs: result.liked || 0,
      counts,
      lastSyncAt: Date.now(),
      detail: result,
    };
  } catch (e) {
    logger.error(`syncNow: ✗ failed (trigger=${trigger})`, { error: e.message });
    updateSyncState(uid, { status: 'error', errorMessage: e.message, syncType: trigger });
    broadcast('sync-error', { trigger, error: e.message });
    throw e;
  }
}
