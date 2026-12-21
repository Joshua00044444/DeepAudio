/**
 * 电台历史统计（★ v3.11.2）— 纯即时 SQL 统计，不恢复蒸馏
 *
 * 从 local state.db 聚合当前用户的电台数据画像出口：
 *   曲库规模 / 推荐历史 / 喜爱 / 反馈计数 / Top 艺人 / 每日推荐新鲜度
 *
 * 设计约束：
 * - 只读：全部 SELECT，无任何写入
 * - 即时：每次调用现查现算，无缓存表/后台任务（区别于已退役的蒸馏链路）
 * - 容错：单块查询失败不拖垮整体（局部返回零值）
 */

import logger from './logger.js';
import { SCENES, normalizeScene, normalizeExplore } from '../layer3-context/scene-presets.js';

const DAILY_FRESH_MS = 24 * 60 * 60 * 1000;

function safeParseArray(raw) {
  if (!raw) return [];
  try {
    const val = JSON.parse(raw);
    return Array.isArray(val) ? val : [];
  } catch {
    return [];
  }
}

function count(db, sql, uid) {
  try {
    return db.prepare(sql).get(uid)?.cnt || 0;
  } catch (e) {
    logger.debug(`radio-stats: count failed (${sql.slice(0, 60)}...)`, { error: e.message });
    return 0;
  }
}

export function getRadioStats(db, uid) {
  if (!uid) return null;

  // ── 曲库规模（网易云 liked 镜像） ──
  const cachedSongs = count(db, "SELECT COUNT(*) as cnt FROM ncm_songs WHERE source = 'liked' AND uid = ?", uid);

  // ── 推荐历史（radio_sessions：played_json 去重计数 + 最近批次/风格/场景） ──
  let recommended = {
    playedCount: 0,
    lastBatch: [],
    style: '',
    scene: 'default',
    sceneLabel: SCENES.default.label,
    explore: null,
    updatedAt: 0,
  };
  try {
    const row = db.prepare('SELECT * FROM radio_sessions WHERE uid = ?').get(uid);
    if (row) {
      const played = safeParseArray(row.played_json);
      const sceneKey = normalizeScene(row.scene);
      recommended = {
        playedCount: new Set(played.map(String)).size,
        lastBatch: safeParseArray(row.last_batch_json).slice(0, 12),
        style: row.style || '',
        scene: sceneKey,
        sceneLabel: (SCENES[sceneKey] || SCENES.default).label,
        explore: Number.isFinite(Number(row.explore)) && row.explore !== null && row.explore !== '' ? normalizeExplore(row.explore) : null,
        updatedAt: row.updated_at || 0,
      };
    }
  } catch (e) {
    logger.debug('radio-stats: recommended failed', { error: e.message });
  }

  // ── 喜爱（local_likes） ──
  const likes = { total: 0, recent: [] };
  try {
    likes.total = count(db, 'SELECT COUNT(*) as cnt FROM local_likes WHERE uid = ?', uid);
    likes.recent = db.prepare(
      'SELECT song_id, title, artist, liked_at FROM local_likes WHERE uid = ? ORDER BY liked_at DESC LIMIT 5'
    ).all(uid);
  } catch (e) {
    logger.debug('radio-stats: likes failed', { error: e.message });
  }

  // ── 反馈计数（排除 track_end / mood_adjust —— 系统行为不算用户信号，v3.10.5 口径） ──
  const feedback = { skip: 0, dislike: 0, like: 0, total: 0 };
  try {
    const rows = db.prepare(
      `SELECT action, COUNT(*) as cnt FROM feedback_events
       WHERE uid = ? AND COALESCE(reason, '') NOT IN ('track_end', 'mood_adjust')
       GROUP BY action`
    ).all(uid);
    for (const r of rows) {
      if (r.action === 'skip') feedback.skip = r.cnt;
      else if (r.action === 'dislike') feedback.dislike = r.cnt;
      else if (r.action === 'like') feedback.like = r.cnt;
    }
    feedback.total = feedback.skip + feedback.dislike + feedback.like;
  } catch (e) {
    logger.debug('radio-stats: feedback failed', { error: e.message });
  }

  // ── Top 艺人（收藏曲库构成） ──
  let topArtists = [];
  try {
    topArtists = db.prepare(
      `SELECT artist as name, COUNT(*) as count FROM ncm_songs
       WHERE source = 'liked' AND uid = ? AND artist IS NOT NULL AND artist != ''
       GROUP BY artist ORDER BY count DESC LIMIT 10`
    ).all(uid);
  } catch (e) {
    logger.debug('radio-stats: topArtists failed', { error: e.message });
  }

  // ── 每日推荐缓存（计数 + 24h 新鲜度） ──
  const daily = { songs: 0, playlists: 0, fetchedAt: 0, fresh: false };
  try {
    daily.songs = count(db, 'SELECT COUNT(*) as cnt FROM daily_songs WHERE uid = ?', uid);
    daily.playlists = count(db, 'SELECT COUNT(*) as cnt FROM daily_playlists WHERE uid = ?', uid);
    const fetchedAt = db.prepare(
      'SELECT MAX(fetched_at) as at FROM (SELECT fetched_at FROM daily_songs WHERE uid = ? UNION ALL SELECT fetched_at FROM daily_playlists WHERE uid = ?)'
    ).get(uid, uid)?.at || 0;
    daily.fetchedAt = fetchedAt;
    daily.fresh = fetchedAt > 0 && (Date.now() - fetchedAt) < DAILY_FRESH_MS;
  } catch (e) {
    logger.debug('radio-stats: daily failed', { error: e.message });
  }

  return {
    uid,
    cachedSongs,
    recommended,
    likes,
    feedback,
    topArtists,
    daily,
    generatedAt: Date.now(),
  };
}
