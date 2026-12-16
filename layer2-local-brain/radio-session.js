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
 */
export function getRadioSession(uid) {
  const empty = { uid, style: '', queue: [], played: [], lastBatch: [], batchSize: DEFAULT_BATCH_SIZE, updatedAt: 0 };
  if (!uid) return empty;
  try {
    const db = getDB();
    const row = db.prepare(
      `SELECT style, queue_json, played_json, last_batch_json, batch_size, updated_at
       FROM radio_sessions WHERE uid = ?`
    ).get(uid);
    if (!row) return empty;
    return {
      uid,
      style: row.style || '',
      queue: safeParseArray(row.queue_json),
      played: safeParseArray(row.played_json),
      lastBatch: safeParseArray(row.last_batch_json),
      batchSize: row.batch_size || DEFAULT_BATCH_SIZE,
      updatedAt: row.updated_at || 0,
    };
  } catch (e) {
    logger.debug('radio-session: read failed', { error: e.message });
    return empty;
  }
}

/**
 * 收藏歌曲随机抽样候选（真实 song_id）
 */
export function getLikedSample(uid, { limit = 40, excludeIds = [] } = {}) {
  if (!uid) return [];
  try {
    const db = getDB();
    const fetchLimit = Math.min(200, limit + excludeIds.length + 10);
    const rows = db.prepare(
      `SELECT song_id, title, artist, album
       FROM ncm_songs
       WHERE source = 'liked' AND uid = ?
       ORDER BY RANDOM() LIMIT ?`
    ).all(uid, fetchLimit);
    const excluded = new Set(excludeIds.map(String));
    return rows
      .filter(r => r.song_id && !excluded.has(String(r.song_id)))
      .slice(0, limit);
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
       WHERE uid = ? AND action IN ('dislike', 'skip') AND COALESCE(reason, '') != 'track_end'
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
 * @param {string} uid
 * @param {{ batchSize?: number }} [opts]
 */
export function buildRadioContext(uid, { batchSize = DEFAULT_BATCH_SIZE } = {}) {
  if (!uid) return null;
  const session = getRadioSession(uid);
  const exclusions = getFeedbackExclusions(uid, 20);
  const excludeIds = new Set(session.played.slice(-120).map(String));
  for (const e of exclusions) {
    if (e.song_id) excludeIds.add(String(e.song_id));
  }
  const daily = getDailyCandidates(uid, 30);
  const likedSample = getLikedSample(uid, { limit: 40, excludeIds: [...excludeIds] });

  return {
    session: {
      style: session.style || '',
      batchSize: session.batchSize || batchSize,
      playedCount: session.played.length,
      lastBatch: session.lastBatch || [],
    },
    likedSample,
    daily,
    exclusions,
    batchSize,
  };
}

/**
 * 记录一轮电台推荐（更新已推荐歌曲历史 + 风格 + 最近批次）
 * @param {string} uid
 * @param {{ decision?: Object, tracks?: Array }} payload
 */
export function recordRadioTurn(uid, { decision, tracks } = {}) {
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

    const db = getDB();
    db.prepare(
      `INSERT OR REPLACE INTO radio_sessions
        (uid, style, queue_json, played_json, last_batch_json, batch_size, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      uid,
      decision?.style || session.style || '',
      JSON.stringify(session.queue || []),
      JSON.stringify(played),
      JSON.stringify(lastBatch),
      list.length || session.batchSize || DEFAULT_BATCH_SIZE,
      Date.now()
    );
    saveToDisk();
  } catch (e) {
    logger.warn('radio-session: record turn failed', { error: e.message });
  }
}
