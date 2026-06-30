/**
 * Context Window — 6 槽完整拼装
 *
 * 整合所有数据源，生成最终传给 DeepSeek 的完整 prompt。
 * 自动注入：taste profile + env(weather/now) + state(recent plays) + user files
 *
 * 对应需求：CTX-001~CTX-007
 */

import logger from '../layer2-local-brain/logger.js';
import { assemble } from '../layer2-local-brain/context.js';
import { getTasteProfile } from '../layer1-external/distiller/engine.js';
import { getDB } from '../layer2-local-brain/state.js';

/**
 * @typedef {import('../layer2-local-brain/context.js').ContextSlots} ContextSlots
 */

// ---------------------------------------------------------------------------
// Public
// ---------------------------------------------------------------------------

/**
 * 构建完整的 Context Window
 *
 * 自动注入：
 *   - slot 2: 蒸馏画像 + 用户手动资料
 *   - slot 3: 当前时间 + 天气（异步获取）
 *   - slot 4: 最近 50 首播放记录 + 最近 20 轮对话
 *   - slot 6: trace_id + source
 *
 * @param {Partial<ContextSlots>} [overrides]
 * @returns {Promise<Array<{role: string, content: string}>>}
 */
export async function buildContextWindow(overrides = {}) {
  logger.debug('buildContextWindow: assembling 6 slots...');

  const tasteProfile = overrides.taste_profile || getTasteProfile();

  // slot 4: 最近播放
  let recentPlays = [];
  let recentMessages = [];
  try {
    const db = getDB();
    recentPlays = db.prepare(
      `SELECT artist, title, skip_reason FROM plays ORDER BY started_at DESC LIMIT 50`
    ).all();
    recentMessages = db.prepare(
      `SELECT role, content FROM messages ORDER BY created_at DESC LIMIT 20`
    ).all();
  } catch { /* DB not ready yet */ }

  // 环境注入
  const env = {
    now: Date.now(),
  };

  // 尝试获取天气（不阻塞）
  if (!overrides.env?.weather) {
    try {
      const { getCurrentWeather } = await import('../layer1-external/voice/weather.js');
      env.weather = await getCurrentWeather();
    } catch { /* ignore */ }
  }

  const slots = {
    taste_profile: tasteProfile,
    env: { ...env, ...overrides.env },
    state: {
      recent_plays: recentPlays,
      recent_messages: recentMessages,
      ...overrides.state,
    },
    ...overrides,
    trace: {
      trace_id: overrides.trace?.trace_id || generateTraceId(),
      source: overrides.trace?.source || 'cli',
    },
  };

  return assemble(slots);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function generateTraceId() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
