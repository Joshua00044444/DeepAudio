/**
 * Context Window — 电台模式上下文拼装（v3.8.0）
 *
 * 集成所有数据源，生成最终传给 DeepSeek 的完整 prompt：
 *   电台会话状态 + 候选池（liked 抽样 + 每日推荐）+ 最近对话 + 反馈排除 + 环境 + 用户资料
 * ★ v3.8.0: 不再使用品味蒸馏画像（taste_profile），改为电台式会话直接出歌单。
 */

import logger from '../layer2-local-brain/logger.js';
import { assemble } from '../layer2-local-brain/context.js';
import { getDB } from '../layer2-local-brain/state.js';
import { buildRadioContext } from '../layer2-local-brain/radio-session.js';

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
  const ctxStart = Date.now();
  logger.debug('buildContextWindow: assembling radio context...');

  // ★ v3.8.0: 先取 UID，候选/喜欢/对话/每日推荐全部按 UID 隔离
  let uid = null;
  try {
    const { getCurrentUID } = await import('../layer2-local-brain/player.js');
    uid = getCurrentUID();
  } catch { /* ignore */ }

  // 最近红心歌曲 + 最近对话 + 电台候选池（按 UID 隔离）
  let recentPlays = [];
  let recentMessages = [];
  let lastLikedSong = null;
  let radioContext = null;
  try {
    const db = getDB();
    if (uid) {
      // 最近红心歌曲（平台内喜欢）
      recentPlays = db.prepare(
        `SELECT artist, title FROM local_likes WHERE uid = ? ORDER BY liked_at DESC LIMIT 20`
      ).all(uid);
      recentMessages = db.prepare(
        `SELECT role, content FROM messages WHERE uid = ? ORDER BY created_at DESC LIMIT 12`
      ).all(uid);

      const lastLike = db.prepare(
        `SELECT title, artist FROM local_likes WHERE uid = ? ORDER BY liked_at DESC LIMIT 1`
      ).get(uid);
      if (lastLike) {
        lastLikedSong = `${lastLike.artist} - ${lastLike.title}`;
      }

      // ★ v3.8.0: 电台上下文（候选池 + 会话状态 + 反馈排除），替代蒸馏画像
      // ★ v3.11.1: 透传 scene/explore — 场景注入 prompt、探索度调整候选池构成
      radioContext = overrides.radio || buildRadioContext(uid, {
        batchSize: overrides.batchSize,
        scene: overrides.scene,
        explore: overrides.explore,
      });
    }
  } catch { /* DB not ready yet */ }

  // 环境注入
  const env = {
    now: Date.now(),
  };

  // 天气：★ v3.8.3 仅用内存缓存/后台刷新，不阻塞 LLM 请求
  if (!overrides.env?.weather) {
    try {
      const { getCurrentWeather } = await import('../layer1-external/voice/weather.js');
      env.weather = await getCurrentWeather('auto', { wait: false });
    } catch { /* ignore */ }
  }

  const sessionContext = {
    last_liked: lastLikedSong,
  };

  const baseState = {
    recent_plays: recentPlays,
    recent_messages: recentMessages,
    session_context: sessionContext,
    radio: radioContext,
  };

  const slots = {
    ...overrides,
    env: { ...env, ...overrides.env },
    state: { ...baseState, ...(overrides.state || {}) },
    trace: {
      trace_id: overrides.trace?.trace_id || generateTraceId(),
      source: overrides.trace?.source || 'gui',
    },
  };

  const messages = assemble(slots);
  logger.debug(`buildContextWindow: built in ${Date.now() - ctxStart}ms`);
  return messages;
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
