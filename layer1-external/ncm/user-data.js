/**
 * 网易云用户数据拉取
 *
 * 拉取收藏/歌单/听歌历史并写入 ncm_songs 表。
 * 支持自动分页，幂等写入（INSERT OR REPLACE）。
 *
 * 对应需求：NCM-002, NCM-003, NCM-004
 */

import logger from '../../layer2-local-brain/logger.js';
import { getCookie } from './account.js';
import {
  likelist,
  user_playlist,
  playlist_detail,
  user_record,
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
 * @property {number} liked - 收藏歌曲数量
 * @property {number} playlist_count - 歌单个数
 * @property {number} playlist_songs - 歌单内歌曲总数（去重后）
 * @property {number} history - 历史歌曲数量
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
 * @param {SongRecord[]} songs
 * @param {string} source - liked / playlist:<name> / history
 * @returns {Promise<number>} 实际写入行数
 */
async function writeSongsToDB(songs, source) {
  if (!songs || songs.length === 0) return 0;

  try {
    const stateModule = await await_getDB();
    const db = stateModule.getDB();
    const stmt = db.prepare(
      `INSERT OR REPLACE INTO ncm_songs (song_id, title, artist, album, source, added_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    );

    const now = Date.now();
    let count = 0;
    for (const s of songs) {
      if (!s.song_id) continue;
      stmt.run(s.song_id, s.title || '', s.artist || '', s.album || '', source, now);
      count++;
    }

    logger.debug(`writeSongsToDB: ${count} songs → source="${source}"`);
    return count;
  } catch (e) {
    logger.error('writeSongsToDB: failed', { error: e.message, source });
    return 0;
  }
}

/**
 * 记录歌单同步时间
 * @param {string} playlistId
 * @param {string} name
 * @param {number} songCount
 */
async function recordPlaylistSync(playlistId, name, songCount) {
  try {
    const stateModule = await await_getDB();
    const db = stateModule.getDB();
    db.prepare(
      `INSERT OR REPLACE INTO ncm_playlist_sync (playlist_id, name, song_count, last_synced_at)
       VALUES (?, ?, ?, ?)`
    ).run(playlistId, name, songCount, Date.now());
  } catch (e) {
    logger.error('recordPlaylistSync: failed', { error: e.message });
  }
}

// ---------------------------------------------------------------------------
// fetchLikedSongs — 「我喜欢的音乐」
// ---------------------------------------------------------------------------

/**
 * 拉取「我喜欢的音乐」完整列表
 * 网易云 likelist 接口返回所有收藏歌曲的 ID 列表，
 * 需要进一步用 song_detail 获取歌曲元信息。
 *
 * @returns {Promise<SongRecord[]>}
 */
export async function fetchLikedSongs() {
  logger.info('fetchLikedSongs: starting...');
  const cookie = await getCookie();
  if (!cookie) throw new Error('Not logged in — cookie required');

  // 获取用户 UID（从 cookie 中解析或调 user_account）
  const uid = await getCurrentUserId(cookie);

  // 拉取所有喜欢的歌曲 ID（likelist 一次返回全量）
  const res = await likelist({ uid, cookie });
  const body = res?.body;

  if (body?.code !== 200) {
    throw new Error(`likelist failed: ${body?.message || `code=${body?.code}`}`);
  }

  const songIds = body.ids || [];

  logger.info(`fetchLikedSongs: got ${songIds.length} track IDs`);

  if (songIds.length === 0) return [];

  // 用 song_detail 批量查元信息（每批最多 1000 首）
  const { song_detail } = await import('./loader.js');
  const tracks = await fetchSongsInBatches(songIds, cookie, song_detail);

  // 写入 DB
  await writeSongsToDB(tracks, 'liked');

  logger.info(`fetchLikedSongs: done — ${tracks.length} songs`);
  return tracks;
}

// ---------------------------------------------------------------------------
// fetchPlaylists — 自建歌单
// ---------------------------------------------------------------------------

/**
 * 拉取用户全部自建歌单及其歌曲
 *
 * @returns {Promise<{playlists: Array<{playlist_id: string, name: string, song_count: number}>, totalSongs: number}>}
 */
export async function fetchPlaylists() {
  logger.info('fetchPlaylists: starting...');
  const cookie = await getCookie();
  if (!cookie) throw new Error('Not logged in — cookie required');

  const uid = await getCurrentUserId(cookie);

  // 1) 获取歌单列表
  const res = await user_playlist({ uid, cookie, limit: 1000, offset: 0 });
  const body = res?.body;

  if (body?.code !== 200) {
    throw new Error(`user_playlist failed: ${body?.message || `code=${body?.code}`}`);
  }

  const allPlaylists = body.playlist || [];

  // 2) 过滤：只拉自己创建的歌单（subscribed = false）
  const myPlaylists = allPlaylists.filter(p => !p.subscribed && p.userId === parseInt(uid));

  logger.info(`fetchPlaylists: ${myPlaylists.length} own playlists (total ${allPlaylists.length} including subscribed)`);

  let totalSongsWritten = 0;
  const results = [];

  // 3) 使用 playlist/track/all 接口拉取全量曲目（支持分页）
  const { playlist_track_all } = await import('./loader.js');

  for (const pl of myPlaylists) {
    try {
      // 分页拉取全部歌曲（每页 500 首，避免遗漏大型歌单）
      let allTracks = [];
      let offset = 0;
      const pageSize = 500;

      while (true) {
        const trackRes = await playlist_track_all({
          id: pl.id,
          cookie,
          limit: pageSize,
          offset,
        });
        const page = trackRes?.body?.songs || [];
        if (page.length === 0) break;
        allTracks.push(...page);
        if (page.length < pageSize) break;
        offset += pageSize;
        logger.debug(`fetchPlaylists: "${pl.name}" page ${Math.ceil(offset / pageSize) + 1} — ${allTracks.length} tracks so far`);
      }

      const tracks = allTracks.map(t => ({
        song_id: String(t.id),
        title: t.name || '',
        artist: (t.ar || []).map(a => a.name).join('/'),
        album: t.al?.name || '',
      }));

      const source = `playlist:${pl.name}`;
      const written = await writeSongsToDB(tracks, source);
      totalSongsWritten += written;

      // 记录同步时间
      await recordPlaylistSync(String(pl.id), pl.name, tracks.length);

      results.push({
        playlist_id: String(pl.id),
        name: pl.name,
        song_count: tracks.length,
      });

      logger.debug(`fetchPlaylists: "${pl.name}" → ${tracks.length} songs`);
    } catch (e) {
      logger.error(`fetchPlaylists: failed for "${pl.name}"`, { error: e.message });
    }
  }

  logger.info(`fetchPlaylists: done — ${results.length} playlists, ${totalSongsWritten} total songs`);
  return { playlists: results, totalSongs: totalSongsWritten };
}

// ---------------------------------------------------------------------------
// fetchHistory — 听歌历史
// ---------------------------------------------------------------------------

/**
 * 拉取最近 N 天的听歌历史
 * 网易云 user_record 接口返回的是某周/某天的数据，
 * 按 type=1 (周数据) 逐周拉取。
 *
 * @param {number} [days=365] - 拉取天数
 * @returns {Promise<SongRecord[]>}
 */
export async function fetchHistory(days = 365) {
  logger.info(`fetchHistory: starting (${days} days)...`);
  const cookie = await getCookie();
  if (!cookie) throw new Error('Not logged in — cookie required');

  const uid = await getCurrentUserId(cookie);

  // user_record type=1 返回 allData 周列表
  const allTracks = [];

  // 策略：type=1 返回最近一周数据，type=0 返回所有数据
  // 先尝试 type=0 获取全部
  try {
    const res = await user_record({ uid, type: 0, cookie });
    const body = res?.body;

    if (body?.code === 200) {
      // allData 或 weekData
      const weeks = body.allData || body.weekData || [];

      for (const week of weeks) {
        const tracks = (week.songs || week.tracks || []).map(t => ({
          song_id: String(t.song?.id || t.id),
          title: t.song?.name || t.name || '',
          artist: (t.song?.ar || t.ar || []).map(a => a.name).join('/'),
          album: t.song?.al?.name || t.al?.name || '',
        }));
        allTracks.push(...tracks);
      }
    } else {
      logger.warn('fetchHistory: type=0 failed, trying weekly fetch');
    }
  } catch (e) {
    logger.warn('fetchHistory: all-time fetch failed', { error: e.message });
  }

  // 去重（按 song_id）
  const seen = new Set();
  const unique = [];
  for (const t of allTracks) {
    if (!seen.has(t.song_id)) {
      seen.add(t.song_id);
      unique.push(t);
    }
  }

  // 写入 DB
  await writeSongsToDB(unique, 'history');

  logger.info(`fetchHistory: done — ${unique.length} unique tracks`);
  return unique;
}

// ---------------------------------------------------------------------------
// Sync orchestration
// ---------------------------------------------------------------------------

/**
 * 全量同步：收藏 + 歌单 + 历史 → ncm_songs 表
 * 完成后触发蒸馏引擎。
 *
 * @returns {Promise<SyncResult>}
 */
export async function syncAll() {
  logger.info('syncAll: ============ starting full sync ============');

  // 确保 cookie 有效
  const cookie = await getCookie();
  if (!cookie) throw new Error('Not logged in — cookie required');

  const result = {
    liked: 0,
    playlist_count: 0,
    playlist_songs: 0,
    history: 0,
  };

  // 1) 收藏
  try {
    const liked = await fetchLikedSongs();
    result.liked = liked.length;
    logger.info(`syncAll: ✓ liked: ${result.liked} songs`);
  } catch (e) {
    logger.error('syncAll: ✗ liked failed', { error: e.message });
    // 不阻断流程，继续同步其他数据
  }

  // 2) 歌单
  try {
    const pl = await fetchPlaylists();
    result.playlist_count = pl.playlists.length;
    result.playlist_songs = pl.totalSongs;
    logger.info(`syncAll: ✓ playlists: ${result.playlist_count} lists / ${result.playlist_songs} songs`);
  } catch (e) {
    logger.error('syncAll: ✗ playlists failed', { error: e.message });
  }

  // 3) 历史
  try {
    const history = await fetchHistory();
    result.history = history.length;
    logger.info(`syncAll: ✓ history: ${result.history} tracks`);
  } catch (e) {
    logger.error('syncAll: ✗ history failed', { error: e.message });
  }

  // 4) 验证 ncm_songs 表有数据后再蒸馏
  const { getDB } = await import('../../layer2-local-brain/state.js');
  const db = getDB();
  const songCount = db.prepare('SELECT COUNT(*) as cnt FROM ncm_songs').get();
  if (!songCount || songCount.cnt === 0) {
    logger.warn('syncAll: no songs synced to ncm_songs — skipping distillation');
    logger.info('syncAll: ============ sync complete (no data) ============');
    return result;
  }

  // 5) 触发蒸馏
  try {
    const { distill } = await import('../distiller/engine.js');
    await distill(db);
    logger.info('syncAll: ✓ distillation complete');
  } catch (e) {
    logger.error('syncAll: ✗ distillation failed', { error: e.message });
  }

  logger.info('syncAll: ============ sync complete ============');
  logger.info(`syncAll: liked=${result.liked} playlists=${result.playlist_count}/${result.playlist_songs} history=${result.history}`);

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
