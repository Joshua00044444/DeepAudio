/**
 * TTS 合成 + 本地缓存 — TTS.js
 *
 * 调用 Fish Audio API 合成语音，并缓存到 cache/tts/<hash>.mp3。
 *
 * 对应需求：LOC-005, VOC-002
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import logger from './logger.js';
import { getDB } from './state.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = join(__dirname, '..', 'cache', 'tts');

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * 合成语音并返回本地 mp3 路径（优先命中缓存）
 *
 * @param {string} text - 要合成的文本
 * @param {string} [voice='default'] - 音色 ID
 * @returns {Promise<string>} - 本地 mp3 文件路径
 */
export async function speak(text, voice = 'default') {
  if (!text || text.trim().length === 0) {
    return '';
  }

  const hash = computeHash(text, voice);
  const cachePath = getCachePath(hash);

  // 命中缓存
  if (existsSync(cachePath)) {
    logger.debug(`speak: cache hit ${hash.slice(0, 8)}`);
    recordCacheHit(hash);
    return cachePath;
  }

  // 调用 API 合成
  logger.info(`speak: synthesizing "${text.slice(0, 50)}${text.length > 50 ? '...' : ''}"`);
  try {
    const { synthesize } = await import('../layer1-external/voice/tts.js');
    const audioBuffer = await synthesize(text, voice);

    // 写入缓存
    ensureCacheDir();
    writeFileSync(cachePath, audioBuffer);

    // 记录到 state.db
    recordCacheWrite(hash, text, voice, cachePath);

    logger.debug(`speak: saved to ${hash.slice(0, 8)}.mp3`);
    return cachePath;
  } catch (err) {
    logger.error('speak: synthesis failed', { error: err.message });
    return '';
  }
}

/**
 * 获取文本的缓存路径（不触发合成）
 * @param {string} text
 * @param {string} [voice='default']
 * @returns {string}
 */
export function getCachePathByText(text, voice = 'default') {
  const hash = computeHash(text, voice);
  return getCachePath(hash);
}

/**
 * 检查缓存是否存在
 * @param {string} text
 * @param {string} [voice='default']
 * @returns {boolean}
 */
export function hasCache(text, voice = 'default') {
  const hash = computeHash(text, voice);
  return existsSync(getCachePath(hash));
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function computeHash(text, voice) {
  return createHash('sha1').update(text + '\0' + voice).digest('hex');
}

function getCachePath(hash) {
  // ★ v3.6.2: DeepSeek TTS 返回 WAV，缓存扩展名改为 .wav（旧 .mp3 缓存自然失效）
  return join(CACHE_DIR, `${hash}.wav`);
}

function ensureCacheDir() {
  if (!existsSync(CACHE_DIR)) {
    mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function recordCacheHit(hash) {
  try {
    const db = getDB();
    db.prepare(`UPDATE tts_cache SET hit_count = hit_count + 1 WHERE hash = ?`).run(hash);
  } catch { /* 静默 */ }
}

function recordCacheWrite(hash, text, voice, path) {
  try {
    const db = getDB();
    db.prepare(
      `INSERT OR REPLACE INTO tts_cache (hash, text, voice, path, created_at) VALUES (?, ?, ?, ?, ?)`
    ).run(hash, text, voice, path, Date.now());
  } catch { /* 静默 */ }
}
