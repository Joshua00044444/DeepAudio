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

/**
 * 从 DB 缓存中查找
 * @param {string} artist
 * @returns {{genres: string[], confidence: number}|null}
 */
function lookupCache(artist) {
  try {
    const { getDB } = _getDB();
    const db = getDB();
    const row = db.prepare('SELECT genres, confidence FROM genre_cache WHERE artist = ?').get(artist);
    if (row) {
      return {
        genres: JSON.parse(row.genres),
        confidence: row.confidence || 0.9,
      };
    }
  } catch { /* DB not ready */ }
  return null;
}

/**
 * 写入 DB 缓存
 * @param {string} artist
 * @param {string[]} genres
 * @param {number} confidence
 */
function writeCache(artist, genres, confidence) {
  try {
    const { getDB } = _getDB();
    const db = getDB();
    db.prepare(
      `INSERT OR REPLACE INTO genre_cache (artist, genres, confidence, updated_at)
       VALUES (?, ?, ?, ?)`
    ).run(artist, JSON.stringify(genres), confidence, Date.now());
  } catch { /* DB not ready */ }
}

// 延迟加载 state.js
let _getDBCache = null;
function _getDB() {
  if (!_getDBCache) {
    _getDBCache = import('../../layer2-local-brain/state.js');
  }
  return _getDBCache;
}

// ---------------------------------------------------------------------------
// NetEase API fallback
// ---------------------------------------------------------------------------

/**
 * 通过 NetEase API 查询艺人信息获取标签
 * @param {string} artist
 * @returns {Promise<{genres: string[], confidence: number}>}
 */
async function lookupViaAPI(artist) {
  try {
    // 使用搜索接口找到艺人 ID，再查艺人详情
    const { search } = await import('../ncm/loader.js');
    const { getCookie } = await import('../ncm/account.js');

    const cookie = await getCookie();
    if (!cookie) {
      logger.debug(`genre-map: no cookie, skip API lookup for "${artist}"`);
      return { genres: ['其他'], confidence: 0 };
    }

    const res = await search({ keywords: artist, type: 100, limit: 1, cookie });
    const artists = res?.body?.result?.artists;
    if (!artists || artists.length === 0) {
      return { genres: ['其他'], confidence: 0 };
    }

    // 检查是否精确匹配（名称相似度）
    const best = artists[0];
    const nameMatch = best.name?.toLowerCase() === artist.toLowerCase();

    if (!nameMatch) {
      // 不是精确匹配，可能是同名不同人，保守处理
      return { genres: ['其他'], confidence: 0.3 };
    }

    // 艺人的标签/流派可能在 artist.desc 或需进一步查 artist_detail
    // 部分 API 返回中 artist 有 briefDesc 字段含流派信息
    const briefDesc = best.briefDesc || '';
    const genres = extractGenresFromDesc(briefDesc);

    const confidence = genres.length > 0 ? 0.7 : 0.0;
    if (genres.length === 0) genres.push('其他');

    // 写入缓存
    if (confidence > 0) {
      writeCache(artist, genres, confidence);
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
  const cached = lookupCache(name);
  if (cached) {
    logger.debug(`genre-map: cache hit for "${name}" → [${cached.genres}]`);
    return cached;
  }

  // Level 3: NetEase API
  logger.debug(`genre-map: querying API for "${name}"`);
  const apiResult = await lookupViaAPI(name);

  // 缓存非零结果
  if (apiResult.confidence > 0) {
    writeCache(name, apiResult.genres, apiResult.confidence);
  }

  return apiResult;
}

/**
 * 批量查询（并发控制，最多 10 并发）
 * @param {string[]} artists
 * @returns {Promise<Map<string, {genres: string[], confidence: number}>>}
 */
export async function getArtistsGenresBatch(artists) {
  const results = new Map();
  const unique = [...new Set(artists.filter(Boolean))];

  // 分批并发，每批 10 个
  const batchSize = 10;
  for (let i = 0; i < unique.length; i += batchSize) {
    const batch = unique.slice(i, i + batchSize);
    const promises = batch.map(async (artist) => {
      const res = await getArtistGenres(artist);
      results.set(artist, res);
    });
    await Promise.allSettled(promises);
  }

  return results;
}

/**
 * 清除 DB 缓存（用于强制刷新）
 */
export function clearCache() {
  try {
    const { getDB } = _getDB();
    const db = getDB();
    db.prepare('DELETE FROM genre_cache').run();
    logger.info('genre-map: cache cleared');
  } catch { /* ignore */ }
}
