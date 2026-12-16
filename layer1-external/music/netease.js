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
  song_url,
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
      cover: s.al?.picUrl || '',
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
// Song URL (直链) — v3.1: 借鉴 Mineradio 5级音质降级
// ---------------------------------------------------------------------------

/**
 * ★ v3.1: 音质候选列表 (借鉴 Mineradio NETEASE_QUALITY_CANDIDATES)
 * 从高到低依次尝试，svip 标记表示需要 SVIP 会员
 */
const QUALITY_CANDIDATES = [
  { level: 'jymaster', br: 1999000, label: '超清母带', svip: true },
  { level: 'hires',    br: 1999000, label: '高清臻音' },
  { level: 'lossless', br: 1411000, label: '无损' },
  { level: 'exhigh',   br: 999000,  label: '极高' },
  { level: 'standard', br: 128000,  label: '标准' },
];

/**
 * ★ v3.1: 增强版歌曲URL获取 (借鉴 Mineradio handleSongUrl)
 *
 * 5级音质降级：jymaster → hires → lossless → exhigh → standard
 * - 优先使用 song_url_v1 ({ level })
 * - 降级使用 song_url ({ br })
 * - 检测 freeTrialInfo (试听片段)
 * - 返回详细的播放权限信息
 *
 * @param {string} songId - 网易云歌曲 ID
 * @param {'jymaster'|'hires'|'lossless'|'exhigh'|'standard'} [quality='hires'] - 期望音质
 * @returns {Promise<{
 *   url: string|null, trial: boolean, playable: boolean,
 *   level: string, quality: string, br: number, type: string,
 *   restriction?: {category: string, message: string},
 *   requestedQuality: string
 * }>}
 */
export async function getSongUrlEnhanced(songId, quality = 'hires') {
  logger.debug(`getSongUrlEnhanced: id=${songId} quality=${quality}`);

  // 验证 songId
  if (!/^\d+$/.test(String(songId))) {
    logger.warn(`getSongUrlEnhanced: "${songId}" 不是有效网易云ID`);
    return { url: null, trial: false, playable: false, level: '', quality: '', br: 0, type: '',
      restriction: { category: 'invalid_id', message: '无效的歌曲ID' }, requestedQuality: quality };
  }

  // 从指定品质开始的降级链
  const startIdx = QUALITY_CANDIDATES.findIndex(q => q.level === quality);
  const candidates = startIdx >= 0 ? QUALITY_CANDIDATES.slice(startIdx) : QUALITY_CANDIDATES;

  let trialFallback = null;
  let lastData = null;

  try {
    const cookie = await getCookie();

    for (const q of candidates) {
      try {
        let result;
        // 优先使用 v1 接口 (支持 level 字段)
        try {
          result = await song_url_v1({ id: songId, level: q.level, cookie: cookie || undefined });
        } catch (e) {
          // v1 失败降级到 song_url (使用 br 比特率)
          result = await song_url({ id: songId, br: q.br, cookie: cookie || undefined });
        }

        const d = result?.body?.data?.[0];
        if (d) lastData = d;
        const url = d?.url;
        const freeTrial = d?.freeTrialInfo;

        logger.debug(`getSongUrlEnhanced: ${q.label}(${q.level}) → ${url ? 'OK' : 'no url'}${freeTrial ? ' [TRIAL]' : ''}`);

        // 完整可播放
        if (url && !freeTrial) {
          return {
            url, trial: false, playable: true,
            level: q.level, quality: q.label, br: d.br || q.br, type: d.type || 'mp3',
            requestedQuality: quality,
          };
        }

        // 试听片段 (仅记录，继续尝试更高音质)
        if (url && freeTrial && !trialFallback) {
          trialFallback = {
            url, trial: true, playable: true,
            level: q.level, quality: q.label, br: d.br || q.br, type: d.type || 'mp3',
            requestedQuality: quality,
            trialInfo: freeTrial,
          };
        }
      } catch (err) {
        logger.debug(`getSongUrlEnhanced: ${q.label} failed: ${err.message}`);
      }
    }

    // 返回试听版本
    if (trialFallback) return trialFallback;

    // 全部失败
    const restriction = classifyPlaybackRestriction(lastData);
    return {
      url: null, trial: false, playable: false,
      level: '', quality: '', br: 0, type: '',
      restriction,
      lastCode: lastData?.code,
      fee: lastData?.fee,
      requestedQuality: quality,
    };
  } catch (e) {
    logger.error('getSongUrlEnhanced: failed', { songId, error: e.message });
    return { url: null, trial: false, playable: false, level: '', quality: '', br: 0, type: '',
      restriction: { category: 'network_error', message: e.message }, requestedQuality: quality };
  }
}

/**
 * ★ v3.1: 播放限制分类 (借鉴 Mineradio classifyNeteasePlaybackRestriction)
 */
function classifyPlaybackRestriction(data) {
  if (!data) return { category: 'unknown', message: '无法获取播放信息' };

  const code = data.code;
  const fee = data.fee;

  // code -110: 需要登录
  if (code === -110) return { category: 'login_required', message: '需要登录网易云账号' };
  // 付费歌曲
  if (fee === 1 || fee === 4) return { category: 'vip_required', message: 'VIP会员专享歌曲' };
  if (fee === 8) return { category: 'paid_required', message: '付费数字专辑歌曲' };
  // 无版权
  if (!data.url && code !== 200) {
    return { category: 'copyright_unavailable', message: '版权限制，暂不可播放', code };
  }

  return { category: 'url_unavailable', message: '暂无可播放音源', code };
}

/**
 * 简化版：兼容旧接口 getBestUrl
 * @param {string} songId
 * @returns {Promise<{url: string, br: number, type: string}|null>}
 */
export async function getBestUrl(songId) {
  const result = await getSongUrlEnhanced(songId, 'hires');
  if (result.playable && result.url) {
    logger.info(`getBestUrl: ${songId} → ${result.quality} (${result.br / 1000}kbps)${result.trial ? ' [TRIAL]' : ''}`);
    return { url: result.url, br: result.br, type: result.type };
  }
  return null;
}

/**
 * 获取歌曲可播放直链 (保留旧接口兼容)
 * @deprecated 使用 getSongUrlEnhanced 或 getBestUrl
 */
export async function getSongUrl(songId, br = 'standard') {
  logger.debug(`getSongUrl(deprecated): id=${songId} br=${br}`);
  return getBestUrl(songId);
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

// ---------------------------------------------------------------------------
// ★ v3.1: 歌曲记录规范化 (借鉴 Mineradio mapSongRecord)
// ---------------------------------------------------------------------------

/**
 * 将网易云 API 返回的原始歌曲数据规范化为统一格式
 * @param {Object} raw - 原始 song 对象 (来自 cloudsearch / song_detail / playlist_track_all)
 * @returns {{
 *   song_id: string, title: string, artist: string, artists: Array<{id: number, name: string}>,
 *   album: string, cover: string, duration_ms: number, alias: string
 * }}
 */
export function normalizeSongRecord(raw) {
  raw = raw || {};

  const artists = mapArtists(raw.ar || raw.artists);
  const album = raw.al || raw.album || {};

  return {
    song_id: String(raw.id || ''),
    title: raw.name || raw.title || '',
    artist: artists.map(a => a.name).join(' / '),
    artists,
    artistId: artists[0]?.id,
    album: album.name || '',
    cover: album.picUrl || album.coverUrl || album.pic_url || '',
    duration_ms: raw.dt || raw.duration || 0,
    alias: raw.alia?.[0] || raw.alias?.[0] || undefined,
  };
}

/**
 * 规范化艺人数组
 */
function mapArtists(raw) {
  return (raw || [])
    .map(a => ({ id: a?.id, name: (a?.name) || '' }))
    .filter(a => a.name);
}

/**
 * 批量规范化歌曲记录
 */
export function normalizeSongRecords(rawSongs) {
  return (rawSongs || []).map(normalizeSongRecord).filter(s => s.song_id && s.title);
}

/**
 * 为歌曲 URL 生成本地音频代理地址
 * @param {string} neteaseUrl - 网易云原始音频 URL
 * @returns {string} 代理 URL
 */
export function audioProxyUrl(neteaseUrl) {
  if (!neteaseUrl) return '';
  return `/api/audio?url=${encodeURIComponent(neteaseUrl)}`;
}
