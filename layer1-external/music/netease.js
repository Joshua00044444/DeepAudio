/**
 * 网易云音乐 API 封装
 *
 * 基于 NeteaseCloudMusicApi，提供搜索/直链/歌词/推荐等核心接口。
 * 需要用户已登录（有有效 cookie）才能获取高音质直链。
 *
 * 对应需求：MUS-001, MUS-005
 */

import logger from '../../layer2-local-brain/logger.js';
import { getCookie } from '../ncm/account.js';
import {
  cloudsearch,
  song_url_v1,
  song_detail,
  lyric,
  simi_song,
} from '../ncm/loader.js';

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

/**
 * 搜索歌曲（使用 cloudsearch 接口，结果更丰富）
 *
 * @param {string} keyword - 搜索关键词
 * @param {number} [limit=10] - 返回条数
 * @returns {Promise<Array<{
 *   song_id: string, title: string, artist: string, album: string,
 *   duration_ms: number, alias?: string
 * }>>}
 */
export async function search(keyword, limit = 10) {
  logger.info(`search: "${keyword}" (limit=${limit})`);

  try {
    const cookie = await getCookie();

    const res = await cloudsearch({
      keywords: keyword,
      type: 1,         // 1 = 单曲
      limit,
      offset: 0,
      cookie: cookie || undefined,
    });

    const body = res?.body;
    if (!body || body.code !== 200) {
      logger.warn(`search: API returned code=${body?.code}`, { message: body?.message });
      return [];
    }

    const songs = body.result?.songs || [];

    const results = songs.map(s => ({
      song_id: String(s.id),
      title: s.name || '',
      artist: (s.ar || []).map(a => a.name).join('/'),
      album: s.al?.name || '',
      duration_ms: (s.dt || 0),
      alias: s.alia?.[0] || undefined,
    }));

    logger.info(`search: found ${results.length} results for "${keyword}"`);
    return results;
  } catch (e) {
    logger.error('search: failed', { error: e.message });
    return [];
  }
}

// ---------------------------------------------------------------------------
// Song URL (直链)
// ---------------------------------------------------------------------------

/**
 * 获取歌曲可播放直链 (mp3 URL)
 *
 * 音质等级：
 *   standard = 320kbps (默认)
 *   higher   = 无损 (需会员 cookie)
 *   lossless = Hi-Res (需会员)
 *
 * @param {string} songId - 网易云歌曲 ID
 * @param {'standard'|'higher'|'lossless'} [br='standard'] - 音质
 * @returns {Promise<{url: string, br: number, type: string}|null>}
 */
	export async function getSongUrl(songId, br = 'standard') {
  logger.debug(`getSongUrl: id=${songId} br=${br}`);

  const brMap = { standard: 320000, higher: 999000, lossless: 999000 };
  const brValue = brMap[br] || 320000;

  // 检查 songId 是否像真实网易云 ID（纯数字）
  if (!/^\d+$/.test(String(songId))) {
    logger.warn(`getSongUrl: "${songId}" 不是有效网易云ID（LLM幻觉？）→ 跳过`);
    return null;
  }

  try {
    const cookie = await getCookie();

    const res = await song_url_v1({
      id: songId,
      br: brValue,
      cookie: cookie || undefined,
    });

    const body = res?.body;
    if (!body || body.code !== 200) {
      logger.warn(`getSongUrl: API code=${body?.code} for ${songId}`);
      return null;
    }

    const data = body.data?.[0];
    if (!data || !data.url) {
      logger.warn(`getSongUrl: no URL for ${songId} (可能无版权或需会员)`);
      return null;
    }

    // 免费歌曲可能返回低音质，检查并降级
    if (data.freeTrialInfo) {
      logger.info(`getSongUrl: ${songId} is trial-only (付费歌曲)`);
    }

    return {
      url: data.url,
      br: data.br || 0,
      type: data.type || 'mp3',
    };
  } catch (e) {
    logger.error('getSongUrl: failed', { songId, error: e.message });
    return null;
  }
}

/**
 * 尝试获取多种音质的直链（降级策略）
 * @param {string} songId
 * @returns {Promise<{url: string, br: number, type: string}|null>}
 */
export async function getBestUrl(songId) {
  // 依次尝试不同音质
  for (const br of ['standard', 'higher', 'lossless']) {
    const result = await getSongUrl(songId, br);
    if (result && result.url) {
      logger.info(`getBestUrl: ${songId} → ${br} (${result.br / 1000}kbps)`);
      return result;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Song detail & lyric
// ---------------------------------------------------------------------------

/**
 * 批量获取歌曲详情
 * @param {string[]} songIds
 * @returns {Promise<Array>}
 */
export async function getSongDetail(songIds) {
  if (!songIds.length) return [];
  try {
    const cookie = await getCookie();
    const ids = songIds.join(',');
    const res = await song_detail({ ids, cookie: cookie || undefined });
    return res?.body?.songs || [];
  } catch (e) {
    logger.error('getSongDetail: failed', { error: e.message });
    return [];
  }
}

/**
 * 获取歌词
 * @param {string} songId
 * @returns {Promise<{lyric: string, tlyric?: string}|null>}
 */
export async function getLyric(songId) {
  try {
    const res = await lyric({ id: songId });
    const body = res?.body;
    if (!body || body.code !== 200) return null;
    return {
      lyric: body.lrc?.lyric || '',
      tlyric: body.tlyric?.lyric || undefined,
    };
  } catch (e) {
    logger.error('getLyric: failed', { songId, error: e.message });
    return null;
  }
}

// ---------------------------------------------------------------------------
// Similar songs (失败替代)
// ---------------------------------------------------------------------------

/**
 * 获取相似歌曲（用于失败时找替代）
 * @param {string} songId
 * @returns {Promise<Array<{song_id: string, title: string, artist: string}>>}
 */
export async function getSimilarSongs(songId) {
  try {
    const cookie = await getCookie();
    const res = await simi_song({ id: songId, cookie: cookie || undefined });
    const songs = res?.body?.songs || [];
    return songs.map(s => ({
      song_id: String(s.id),
      title: s.name || '',
      artist: (s.artists || s.ar || []).map(a => a.name).join('/'),
    }));
  } catch (e) {
    logger.error('getSimilarSongs: failed', { songId, error: e.message });
    return [];
  }
}
