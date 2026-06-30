/**
 * LLM 输出解析器 — Parser.js
 *
 * 解析 DeepSeek 返回的 JSON，使用 zod 校验结构。
 * 容错处理未知字段。
 *
 * 对应需求：CTX-008
 */

import logger from '../layer2-local-brain/logger.js';
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Zod schemas
// ---------------------------------------------------------------------------

const SongSchema = z.object({
  song_id: z.string(),
  title: z.string().optional(),
  artist: z.string().optional(),
}).passthrough();

const DecisionSchema = z.object({
  say: z.string().default(''),
  play: z.array(SongSchema).default([]),
  reason: z.string().default(''),
  segue: z.enum(['cut', 'fade', 'cross']).optional().default('cross'),
}).passthrough();

/**
 * @typedef {Object} Decision
 * @property {string} say
 * @property {Array<{song_id: string, title?: string, artist?: string}>} play
 * @property {string} reason
 * @property {'cut'|'fade'|'cross'} segue
 * @property {string} [trace_id]
 */

// ---------------------------------------------------------------------------
// Public
// ---------------------------------------------------------------------------

/**
 * 解析 DeepSeek API 响应中的 content 字符串
 *
 * @param {string} raw - choices[0].message.content
 * @param {string} [traceId] - 可选的 trace_id 注入
 * @returns {Decision}
 */
export function parseDecision(raw, traceId) {
  try {
    const json = typeof raw === 'string' ? JSON.parse(raw) : raw;

    const result = DecisionSchema.safeParse(json);

    if (result.success) {
      logger.debug('parseDecision: valid', {
        sayLen: result.data.say.length,
        playCount: result.data.play.length,
      });
      return { ...result.data, trace_id: traceId };
    }

    // Zod 校验失败 → 容错
    logger.warn('parseDecision: validation warning', {
      issues: result.error.issues?.map(i => `${i.path.join('.')}: ${i.message}`),
    });

    const fallback = { ...json };
    if (!Array.isArray(fallback.play)) {
      fallback.play = fallback.play ? [fallback.play] : [];
    }
    if (!fallback.say) fallback.say = '';
    if (!fallback.reason) fallback.reason = '';

    return {
      say: String(fallback.say),
      play: fallback.play.map(s => ({
        song_id: String(s.song_id || s.id || ''),
        title: s.title,
        artist: s.artist,
      })),
      reason: String(fallback.reason),
      segue: fallback.segue || 'cross',
      trace_id: traceId,
    };
  } catch (e) {
    logger.error('parseDecision: JSON parse error', {
      error: e.message,
      raw: String(raw).slice(0, 200),
    });

    return {
      say: '信号有点不稳定，给你来点你常听的～',
      play: [],
      reason: '解析失败，按默认规则播放',
      segue: 'cross',
      trace_id: traceId,
    };
  }
}
