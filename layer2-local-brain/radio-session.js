/**
 * 电台会话与候选池 — Radio Session（v3.8.0）
 *
 * 替代蒸馏画像：推荐不再使用静态统计画像，而是基于
 *   1) 电台会话状态（风格、最近已推荐/已播放歌曲，用于去重）
 *   2) 真实候选池（收藏 liked 随机抽样 + 网易云每日推荐）
 *   3) 最近反馈排除（dislike / skip）
 *   4) 最近对话（在 window.js 中注入）
 * 让 LLM 以电台 DJ 方式直接编排歌单。
 */

import logger from './logger.js';
import { getDB, saveToDisk } from './state.js';
import { normalizeScene, normalizeExplore, explorePoolLimits } from '../layer3-context/scene-presets.js';

const DEFAULT_BATCH_SIZE = 3;

function safeParseArray(raw) {
  if (!raw) return [];
  try {
    const val = JSON.parse(raw);
    return Array.isArray(val) ? val : [];
  } catch {
    return [];
  }
}

/**
 * 读取电台会话
 * ★ v3.11.1: SELECT * 兼容旧库（无 scene/explore 列时字段缺省）
 */
export function getRadioSession(uid) {
  const empty = { uid, style: '', queue: [], played: [], lastBatch: [], batchSize: DEFAULT_BATCH_SIZE, scene: '', explore: null, updatedAt: 0 };
  if (!uid) return empty;
  try {
    const db = getDB();
    const row = db.prepare(`SELECT * FROM radio_sessions WHERE uid = ?`).get(uid);
    if (!row) return empty;
    return {
      uid,
      style: row.style || '',
      queue: safeParseArray(row.queue_json),
      played: safeParseArray(row.played_json),
      lastBatch: safeParseArray(row.last_batch_json),
      batchSize: row.batch_size || DEFAULT_BATCH_SIZE,
      scene: row.scene || '',
      explore: Number.isFinite(Number(row.explore)) && row.explore !== null && row.explore !== undefined && row.explore !== '' ? Number(row.explore) : null,
      updatedAt: row.updated_at || 0,
    };
  } catch (e) {
    logger.debug('radio-session: read failed', { error: e.message });
    return empty;
  }
}

/**
 * ★ v3.8.4: 反馈驱动偏好信号（收藏喜欢艺人 + 最近 like 加权；最近 skip/dislike 降权）
 */
function getPreferenceSignals(uid) {
  const likedArtists = new Map();
  const skippedArtists = new Map();
  try {
    const db = getDB();
    for (const row of db.prepare(
      `SELECT artist, COUNT(*) as cnt FROM local_likes
       WHERE uid = ? AND artist IS NOT NULL AND artist != '' GROUP BY artist`
    ).all(uid)) {
      likedArtists.set(row.artist, (likedArtists.get(row.artist) || 0) + row.cnt);
    }
    for (const row of db.prepare(
      `SELECT artist FROM feedback_events
       WHERE uid = ? AND action = 'like' ORDER BY created_at DESC LIMIT 30`
    ).all(uid)) {
      if (row.artist) likedArtists.set(row.artist, (likedArtists.get(row.artist) || 0) + 1);
    }
    for (const row of db.prepare(
      `SELECT artist FROM feedback_events
       WHERE uid = ? AND action IN ('skip', 'dislike')
         AND COALESCE(reason, '') NOT IN ('track_end', 'mood_adjust')
       ORDER BY created_at DESC LIMIT 60`
    ).all(uid)) {
      if (row.artist) skippedArtists.set(row.artist, (skippedArtists.get(row.artist) || 0) + 1);
    }
  } catch { /* DB not ready */ }
  return { likedArtists, skippedArtists };
}

/**
 * 收藏歌曲随机抽样候选（真实 song_id）
 * ★ v3.8.4: 按反馈信号加权排序：喜欢过的艺人优先，连续被跳过的艺人降权/排除
 */
export function getLikedSample(uid, { limit = 40, excludeIds = [], signals = null } = {}) {
  if (!uid) return [];
  try {
    const db = getDB();
    const fetchLimit = Math.min(300, limit + excludeIds.length + 60);
    const rows = db.prepare(
      `SELECT song_id, title, artist, album
       FROM ncm_songs
       WHERE source = 'liked' AND uid = ?
       ORDER BY RANDOM() LIMIT ?`
    ).all(uid, fetchLimit);
    const excluded = new Set(excludeIds.map(String));
    const sig = signals || getPreferenceSignals(uid);

    const scored = [];
    for (const r of rows) {
      if (!r.song_id || excluded.has(String(r.song_id))) continue;
      const artist = r.artist || '';
      const skipped = sig.skippedArtists.get(artist) || 0;
      const liked = sig.likedArtists.has(artist) ? 1 : 0;
      // 连续跳过 >=2 次且未被喜欢过 → 直接排除
      if (skipped >= 2 && !liked) continue;
      let score = 0;
      if (liked) score += 2;
      if (skipped === 1) score -= 1;
      scored.push({ row: r, score });
    }
    // 稳定排序：分数高的优先，同分保持 SQL 随机顺序
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map(item => item.row);
  } catch (e) {
    logger.debug('radio-session: liked sample failed', { error: e.message });
    return [];
  }
}

/**
 * 每日推荐候选（直接从本地缓存表读取）
 */
export function getDailyCandidates(uid, limit = 30) {
  if (!uid) return { songs: [], playlists: [] };
  try {
    const db = getDB();
    const songs = db.prepare(
      `SELECT song_id, title, artist, album, reason, fetched_at
       FROM daily_songs WHERE uid = ? ORDER BY rowid LIMIT ?`
    ).all(uid, limit);
    const playlists = db.prepare(
      `SELECT playlist_id, name, cover, track_count, fetched_at
       FROM daily_playlists WHERE uid = ? ORDER BY rowid LIMIT 10`
    ).all(uid);
    return { songs, playlists };
  } catch (e) {
    logger.debug('radio-session: daily candidates failed', { error: e.message });
    return { songs: [], playlists: [] };
  }
}

/**
 * 最近反馈排除（dislike / skip，用于避免重复推荐用户刚跳过的歌）
 */
export function getFeedbackExclusions(uid, limit = 20) {
  if (!uid) return [];
  try {
    const db = getDB();
    const rows = db.prepare(
      `SELECT song_id, title, artist, action, reason, created_at
       FROM feedback_events
       WHERE uid = ? AND action IN ('dislike', 'skip')
         AND COALESCE(reason, '') NOT IN ('track_end', 'mood_adjust')
       ORDER BY created_at DESC LIMIT ?`
    ).all(uid, limit);
    const seen = new Set();
    const out = [];
    for (const r of rows) {
      const key = String(r.song_id || `${r.artist}-${r.title}`);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        song_id: r.song_id || '',
        title: r.title || '',
        artist: r.artist || '',
        action: r.action,
      });
    }
    return out;
  } catch (e) {
    return [];
  }
}

/**
 * 构建电台上下文（供 Context Window 注入）
 * ★ v3.11.1: scene/explore — 场景注入 prompt，探索度调整候选池构成（liked/daily 配额）
 * @param {string} uid
 * @param {{ batchSize?: number, scene?: string, explore?: number }} [opts]
 */
export function buildRadioContext(uid, { batchSize = DEFAULT_BATCH_SIZE, scene, explore } = {}) {
  if (!uid) return null;
  const normScene = normalizeScene(scene);
  const normExplore = normalizeExplore(explore);
  const session = getRadioSession(uid);
  const exclusions = getFeedbackExclusions(uid, 12);
  const excludeIds = new Set(session.played.slice(-120).map(String));
  for (const e of exclusions) {
    if (e.song_id) excludeIds.add(String(e.song_id));
  }
  const limits = explorePoolLimits(normExplore);
  const daily = getDailyCandidates(uid, limits.daily);
  const signals = getPreferenceSignals(uid);
  const likedSample = getLikedSample(uid, { limit: limits.liked, excludeIds: [...excludeIds], signals });

  return {
    session: {
      style: session.style || '',
      batchSize: session.updatedAt ? (session.batchSize || batchSize) : batchSize,
      playedCount: session.played.length,
      lastBatch: session.lastBatch || [],
      scene: normScene,
      explore: normExplore,
      lastScene: session.scene || '',
    },
    likedSample,
    daily,
    exclusions,
    batchSize,
    scene: normScene,
    explore: normExplore,
  };
}

/**
 * 记录一轮电台推荐（更新已推荐歌曲历史 + 风格 + 最近批次 + 场景/探索度）
 * ★ v3.11.1: 持久化 scene/explore（本次请求参数；未传时保留会话已有值）
 * @param {string} uid
 * @param {{ decision?: Object, tracks?: Array, scene?: string, explore?: number }} payload
 */
export function recordRadioTurn(uid, { decision, tracks, scene, explore } = {}) {
  if (!uid) return;
  try {
    const session = getRadioSession(uid);
    const list = Array.isArray(tracks) ? tracks : (decision?.play || []);
    const newIds = list.map(t => String(t.song_id || '').trim()).filter(Boolean);
    const played = [...session.played.filter(id => !newIds.includes(id)), ...newIds].slice(-200);
    const lastBatch = list.slice(0, 12).map(t => ({
      song_id: String(t.song_id || ''),
      title: t.title || '',
      artist: t.artist || '',
      source: t.source || '',
    }));

    // scene/explore：本次传了就更新，没传保留上次（undefined → 保留；null 视为未传）
    const nextScene = scene !== undefined && scene !== null ? normalizeScene(scene) : (session.scene || '');
    const nextExplore = explore !== undefined && explore !== null
      ? normalizeExplore(explore)
      : (session.explore !== null && session.explore !== undefined ? session.explore : null);

    const db = getDB();
    db.prepare(
      `INSERT OR REPLACE INTO radio_sessions
        (uid, style, queue_json, played_json, last_batch_json, batch_size, scene, explore, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      uid,
      decision?.style || session.style || '',
      JSON.stringify(session.queue || []),
      JSON.stringify(played),
      JSON.stringify(lastBatch),
      list.length || session.batchSize || DEFAULT_BATCH_SIZE,
      nextScene || null,
      nextExplore,
      Date.now()
    );
    saveToDisk();
  } catch (e) {
    logger.warn('radio-session: record turn failed', { error: e.message });
  }
}
