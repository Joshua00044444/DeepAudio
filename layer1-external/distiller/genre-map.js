/**
 * 流派映射引擎 — Genre Map
 *
 * 三级查询链路：
 *   1) 静态映射表 (confidence=1.0)
 *   2) DB 缓存 (confidence=0.9)
 *   3) NetEase API 查艺人标签 (confidence=0.7)
 *   4) 全部 miss → ['其他'] (confidence=0.0)
 */

import logger from '../../layer2-local-brain/logger.js';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Static mapping
// ---------------------------------------------------------------------------

/** @type {Record<string, string[]>} */
let _staticMap = null;

function loadStaticMap() {
  if (_staticMap) return _staticMap;
  try {
    const path = join(__dirname, 'genre-mapping.json');
    const raw = readFileSync(path, 'utf-8');
    const data = JSON.parse(raw);
    // 去除 _description 等元数据字段
    delete data._description;
    _staticMap = data;
    logger.debug(`genre-map: loaded ${Object.keys(_staticMap).length} static mappings`);
    return _staticMap;
  } catch (e) {
    logger.error('genre-map: failed to load static mapping', { error: e.message });
    _staticMap = {};
    return _staticMap;
  }
}

// ---------------------------------------------------------------------------
// Genre cache (state.db genre_cache table)
// ---------------------------------------------------------------------------

// 延迟加载 state.js (修复: 必须 await)
let _getDBCache = null;
async function _getDBModule() {
  if (!_getDBCache) {
    _getDBCache = import('../../layer2-local-brain/state.js');
  }
  return _getDBCache;  // 返回 Promise<Module>
}

/**
 * 从 DB 缓存中查找
 * @param {string} artist
 * @returns {{genres: string[], confidence: number}|null}
 */
async function lookupCache(artist) {
  try {
    const stateModule = await _getDBModule();
    const db = stateModule.getDB();
    const row = db.prepare('SELECT genres, confidence FROM genre_cache WHERE artist = ?').get(artist);
    if (row) {
      return {
        genres: JSON.parse(row.genres),
        confidence: row.confidence || 0.9,
      };
    }
  } catch (e) { /* DB not ready */ }
  return null;
}

/**
 * 写入 DB 缓存
 * @param {string} artist
 * @param {string[]} genres
 * @param {number} confidence
 */
async function writeCache(artist, genres, confidence) {
  try {
    const stateModule = await _getDBModule();
    const db = stateModule.getDB();
    db.prepare(
      `INSERT OR REPLACE INTO genre_cache (artist, genres, confidence, updated_at)
       VALUES (?, ?, ?, ?)`
    ).run(artist, JSON.stringify(genres), confidence, Date.now());
  } catch (e) { /* DB not ready */ }
}

// ---------------------------------------------------------------------------
// NetEase API fallback
// ---------------------------------------------------------------------------

/**
 * 通过 NetEase API 查询艺人信息获取标签
 * v3.1 fix: 使用 artist_detail 接口代替 search，更准确
 * @param {string} artist
 * @returns {Promise<{genres: string[], confidence: number}>}
 */
async function lookupViaAPI(artist) {
  try {
    // 必须先 import 再调用，避免 TDZ（Cannot access 'getCookie' before initialization）
    const { getCookie } = await import('../ncm/account.js');
    const { search, artist_detail } = await import('../ncm/loader.js');

    const cookie = await getCookie();
    if (!cookie) {
      logger.debug(`genre-map: no cookie, skip API lookup for "${artist}"`);
      return { genres: ['其他'], confidence: 0 };
    }

    // 方案1: 先搜索艺人获取 ID
    const res = await search({ keywords: artist, type: 100, limit: 1, cookie });
    const artists = res?.body?.result?.artists;
    if (!artists || artists.length === 0) {
      return { genres: ['其他'], confidence: 0 };
    }

    const best = artists[0];
    const nameMatch = best.name?.toLowerCase() === artist.toLowerCase();

    if (!nameMatch) {
      return { genres: ['其他'], confidence: 0.3 };
    }

    // 方案2: 查艺人详情获取更丰富的标签
    let genres = [];
    try {
      const detailRes = await artist_detail({ id: best.id, cookie });
      const detail = detailRes?.body?.data?.artist || detailRes?.body?.artist || {};
      
      // 从多个字段提取流派
      const briefDesc = detail.briefDesc || best.briefDesc || '';
      const alias = (detail.alias || []).join(' ');
      const identities = (detail.identities || detail.identity || []).join(' ');
      
      genres = extractGenresFromDesc(briefDesc + ' ' + alias + ' ' + identities);
    } catch (detailErr) {
      // 降级：仅用搜索结果的 briefDesc
      const briefDesc = best.briefDesc || '';
      genres = extractGenresFromDesc(briefDesc);
    }

    const confidence = genres.length > 0 ? 0.7 : 0.0;
    if (genres.length === 0) genres.push('其他');

    // 写入缓存
    if (confidence > 0) {
      await writeCache(artist, genres, confidence);
    }

    return { genres, confidence };
  } catch (e) {
    logger.warn(`genre-map: API lookup failed for "${artist}"`, { error: e.message });
    return { genres: ['其他'], confidence: 0 };
  }
}

/**
 * 从艺人简介文本中提取流派关键词
 */
function extractGenresFromDesc(desc) {
  if (!desc) return [];

  const genreKeywords = {
    '流行': ['流行', 'pop', 'POP'],
    '摇滚': ['摇滚', 'rock', 'Rock', '乐队'],
    '民谣': ['民谣', 'folk', 'Folk'],
    '说唱': ['说唱', 'rap', 'Rap', 'Hip-Hop', 'hip hop', '嘻哈'],
    'R&B': ['R&B', 'r&b', 'rnb', 'Rnb', '节奏布鲁斯'],
    '电子': ['电子', 'electronic', 'Electronic', 'EDM', '电音', 'DJ'],
    '爵士': ['爵士', 'jazz', 'Jazz'],
    '古典': ['古典', 'classical', 'Classical', '交响'],
    '金属': ['金属', 'metal', 'Metal'],
    '朋克': ['朋克', 'punk', 'Punk'],
    '蓝调': ['蓝调', '布鲁斯', 'blues', 'Blues'],
    '放克': ['放克', 'funk', 'Funk'],
    '灵魂': ['灵魂', 'soul', 'Soul'],
    '舞曲': ['舞曲', 'dance', 'Dance'],
    '独立': ['独立', 'indie', 'Indie', '另类'],
    '古风': ['古风', '国风', '中国风'],
    '世界音乐': ['世界音乐', 'world', 'World'],
    '雷鬼': ['雷鬼', 'reggae', 'Reggae'],
    '新世纪': ['新世纪', 'new age', 'New Age'],
    '轻音乐': ['轻音乐', 'easy listening'],
    'OST': ['OST', '原声', 'soundtrack', '配乐'],
    '纯音乐': ['纯音乐', 'instrumental'],
  };

  const found = [];
  for (const [genre, keywords] of Object.entries(genreKeywords)) {
    if (keywords.some(kw => desc.includes(kw))) {
      found.push(genre);
    }
  }
  return found;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * 查询艺人的流派标签
 * @param {string} artist - 艺人名称
 * @returns {Promise<{genres: string[], confidence: number}>}
 */
export async function getArtistGenres(artist) {
  if (!artist || artist.trim() === '') {
    return { genres: ['其他'], confidence: 0 };
  }

  const name = artist.trim();

  // Level 1: 静态映射
  const staticMap = loadStaticMap();
  if (staticMap[name]) {
    return { genres: staticMap[name], confidence: 1.0 };
  }

  // 尝试大小写不敏感匹配
  const lowerName = name.toLowerCase();
  for (const [key, val] of Object.entries(staticMap)) {
    if (key.toLowerCase() === lowerName) {
      return { genres: val, confidence: 1.0 };
    }
  }

  // Level 2: DB 缓存
  const cached = await lookupCache(name);
  if (cached) {
    logger.debug(`genre-map: cache hit for "${name}" → [${cached.genres}]`);
    return cached;
  }

  // Level 3: NetEase API
  logger.debug(`genre-map: querying API for "${name}"`);
  const apiResult = await lookupViaAPI(name);

  // 缓存非零结果
  if (apiResult.confidence > 0) {
    await writeCache(name, apiResult.genres, apiResult.confidence);
  }

  return apiResult;
}

/**
 * 批量查询（并发控制 + 限流延迟，避免 405 错误）
 * v3.1 fix: 减少并发数、增加批次间延迟
 * @param {string[]} artists
 * @returns {Promise<Map<string, {genres: string[], confidence: number}>>}
 */
export async function getArtistsGenresBatch(artists) {
  const results = new Map();
  const unique = [...new Set(artists.filter(Boolean))];

  // 先检查静态映射和缓存（不需要 API 调用）
  const needAPI = [];
  for (const artist of unique) {
    const staticMap = loadStaticMap();
    const lowerName = artist.toLowerCase();
    let found = false;

    if (staticMap[artist]) {
      results.set(artist, { genres: staticMap[artist], confidence: 1.0 });
      found = true;
    } else {
      for (const [key, val] of Object.entries(staticMap)) {
        if (key.toLowerCase() === lowerName) {
          results.set(artist, { genres: val, confidence: 1.0 });
          found = true;
          break;
        }
      }
    }

    if (!found) {
      const cached = await lookupCache(artist);
      if (cached) {
        results.set(artist, cached);
        found = true;
      }
    }

    if (!found) {
      needAPI.push(artist);
    }
  }

  logger.info(`genre-map: ${unique.length} artists → ${results.size} from cache, ${needAPI.length} need API`);

  // ★ v3.1 fix: 小批次 + 批次间延迟，避免 405 限流
  const batchSize = 3;   // 每批最多 3 个
  const batchDelay = 100; // 批次间延迟 100ms（API失败很快，无需长延迟）

  for (let i = 0; i < needAPI.length; i += batchSize) {
    const batch = needAPI.slice(i, i + batchSize);

    // 批次内逐个查询（串行，避免同时打太多请求）
    for (const artist of batch) {
      try {
        const res = await getArtistGenres(artist);
        results.set(artist, res);
      } catch (e) {
        results.set(artist, { genres: ['其他'], confidence: 0 });
      }
    }

    // 批次间延迟
    if (i + batchSize < needAPI.length) {
      await sleep(batchDelay);
      logger.debug(`genre-map: batch ${Math.floor(i / batchSize) + 1}/${Math.ceil(needAPI.length / batchSize)} done, ${needAPI.length - i - batchSize} remaining`);
    }
  }

  return results;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * 清除 DB 缓存（用于强制刷新）
 */
export async function clearCache() {
  try {
    const stateModule = await _getDBModule();
    const db = stateModule.getDB();
    db.prepare('DELETE FROM genre_cache').run();
    logger.info('genre-map: cache cleared');
  } catch (e) { /* ignore */ }
}
