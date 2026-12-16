/**
 * 网易云每日推荐接入 — Daily Recommend
 *
 * 拉取「每日推荐歌曲」(recommend_songs) 与「每日推荐歌单」(recommend_resource)，
 * 按 uid 缓存到 daily_songs / daily_playlists 表，供 Context Window 作为真实候选参考。
 * 与 ncm_songs(source='liked') 完全隔离。
 */

import logger from '../../layer2-local-brain/logger.js';
import { getCookie } from './account.js';
import { recommend_songs, recommend_resource } from './loader.js';
import { getDB, saveToDisk } from '../../layer2-local-brain/state.js';

function formatErr(e) {
  if (!e) return 'unknown error';
  if (e.message) return e.message;
  if (e.body) return e.body.message || e.body.msg || `code=${e.body.code ?? e.status ?? 'unknown'}`;
  if (e.status) return `status=${e.status}`;
  return String(e);
}

/**
 * 拉取并刷新当前用户的每日推荐（歌曲 + 歌单）。失败时不抛错，返回统计。
 * @param {string} uid
 * @returns {Promise<{songs: number, playlists: number, refreshed: boolean, error?: string}>}
 */
export async function refreshDailyRecommendations(uid) {
  if (!uid) return { songs: 0, playlists: 0, refreshed: false, error: 'missing uid' };

  const cookie = await getCookie();
  if (!cookie) return { songs: 0, playlists: 0, refreshed: false, error: 'not logged in' };

  const db = getDB();
  const now = Date.now();
  let songsCount = 0;
  let playlistsCount = 0;
  const errors = [];

  // 1) 每日推荐歌曲
  try {
    const res = await recommend_songs({ cookie });
    const body = res?.body || {};
    if (body.code !== 200 && body.code !== undefined) {
      throw new Error(`recommend_songs code=${body.code} ${body.message || ''}`);
    }
    const rawSongs = body.data?.dailySongs || body.recommend || body.dailySongs || [];
    const songs = rawSongs.map(s => ({
      song_id: String(s.id || s.song_id || ''),
      title: s.name || s.title || '',
      artist: (s.ar ? s.ar.map(a => a.name).join('/') : (s.artists ? s.artists.map(a => a.name).join('/') : (s.artist || ''))),
      album: s.al?.name || s.album?.name || s.album || '',
      reason: s.reason || s.recommendReason || s.recommend_reason || '',
    })).filter(s => s.song_id);

    if (songs.length > 0) {
      db.prepare('DELETE FROM daily_songs WHERE uid = ?').run(uid);
      const stmt = db.prepare(
        `INSERT OR REPLACE INTO daily_songs (song_id, title, artist, album, reason, fetched_at, uid)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const s of songs) {
        stmt.run(s.song_id, s.title, s.artist, s.album, s.reason, now, uid);
      }
      songsCount = songs.length;
      logger.info(`daily-recommend: ✓ cached ${songsCount} daily songs for uid=${uid}`);
    }
  } catch (e) {
    errors.push(`songs: ${formatErr(e)}`);
    logger.warn('daily-recommend: fetch songs failed', { error: formatErr(e) });
  }

  // 2) 每日推荐歌单
  try {
    const res = await recommend_resource({ cookie });
    const body = res?.body || {};
    if (body.code !== 200 && body.code !== undefined) {
      throw new Error(`recommend_resource code=${body.code} ${body.message || ''}`);
    }
    const rawPlaylists = body.recommend || body.data?.recommend || [];
    const playlists = rawPlaylists.map(p => ({
      playlist_id: String(p.id || p.playlist_id || ''),
      name: p.name || p.title || '',
      cover: p.picUrl || p.coverImgUrl || '',
      track_count: p.trackCount || p.songCount || 0,
    })).filter(p => p.playlist_id);

    if (playlists.length > 0) {
      db.prepare('DELETE FROM daily_playlists WHERE uid = ?').run(uid);
      const stmt = db.prepare(
        `INSERT OR REPLACE INTO daily_playlists (playlist_id, name, cover, track_count, fetched_at, uid)
         VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (const p of playlists) {
        stmt.run(p.playlist_id, p.name, p.cover, p.track_count, now, uid);
      }
      playlistsCount = playlists.length;
      logger.info(`daily-recommend: ✓ cached ${playlistsCount} daily playlists for uid=${uid}`);
    }
  } catch (e) {
    errors.push(`playlists: ${formatErr(e)}`);
    logger.warn('daily-recommend: fetch playlists failed', { error: formatErr(e) });
  }

  if (songsCount > 0 || playlistsCount > 0) {
    try { saveToDisk(); } catch { /* ignore */ }
  }

  return {
    songs: songsCount,
    playlists: playlistsCount,
    refreshed: songsCount > 0 || playlistsCount > 0,
    error: errors.length ? errors.join('; ') : undefined,
  };
}

/**
 * 读取缓存中的每日推荐（同步，供 Context Window 使用）
 * @param {string} uid
 * @returns {{songs: Array, playlists: Array, fetchedAt: number}|null}
 */
export function getDailyPool(uid) {
  if (!uid) return null;
  try {
    const db = getDB();
    const songs = db.prepare(
      `SELECT song_id, title, artist, album, reason, fetched_at
       FROM daily_songs WHERE uid = ? ORDER BY rowid LIMIT 40`
    ).all(uid);
    const playlists = db.prepare(
      `SELECT playlist_id, name, cover, track_count, fetched_at
       FROM daily_playlists WHERE uid = ? ORDER BY rowid LIMIT 20`
    ).all(uid);
    if (songs.length === 0 && playlists.length === 0) return null;
    const fetchedAt = Math.max(
      songs[0]?.fetched_at || 0,
      playlists[0]?.fetched_at || 0
    );
    return { songs, playlists, fetchedAt };
  } catch (e) {
    logger.debug('getDailyPool: read failed', { error: e.message });
    return null;
  }
}

/**
 * 每日推荐缓存是否新鲜（24 小时内）
 */
export function isDailyFresh(uid) {
  const pool = getDailyPool(uid);
  if (!pool) return false;
  return Date.now() - pool.fetchedAt < 24 * 60 * 60 * 1000;
}
