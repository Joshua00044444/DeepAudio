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

  // slot 4: 最近喜欢的歌曲（v3.3: 从 local_likes 读取，替代已废弃的 plays 表）
  let recentPlays = [];
  let recentMessages = [];
  try {
    const db = getDB();
    const { getCurrentUID } = await import('../layer2-local-brain/player.js');
    const uid = getCurrentUID();
    if (uid) {
      recentPlays = db.prepare(
        `SELECT artist, title FROM local_likes WHERE uid = ? ORDER BY liked_at DESC LIMIT 50`
      ).all(uid);
      recentMessages = db.prepare(
        `SELECT role, content FROM messages WHERE uid = ? ORDER BY created_at DESC LIMIT 20`
      ).all(uid);
    }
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

  // ★ v3.1: 计算会话上下文（连续跳过、最近点赞等）
  let sessionContext = {};
  try {
    const db = getDB();
    // 最近 10 首的跳过情况
    const recentPlaysAll = db.prepare(
      `SELECT skip_reason, user_liked FROM plays ORDER BY started_at DESC LIMIT 10`
    ).all();
    
    let consecutiveSkips = 0;
    for (const p of recentPlaysAll) {
      if (p.skip_reason === 'manual') {
        consecutiveSkips++;
      } else {
        break;
      }
    }
    
    const lastLiked = recentPlaysAll.find(p => p.user_liked === 1);
    sessionContext = {
      consecutive_skips: consecutiveSkips,
      last_liked: lastLiked ? `${lastLiked.artist} - ${lastLiked.title}` : null,
    };
  } catch { /* ignore */ }

  const slots = {
    taste_profile: tasteProfile,
    env: { ...env, ...overrides.env },
    state: {
      recent_plays: recentPlays,
      recent_messages: recentMessages,
      session_context: sessionContext,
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
