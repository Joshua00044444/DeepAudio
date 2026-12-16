/**
 * DeepSeek 调用层 — LLM 决策中枢
 *
 * ★ v3.5: 移除 healthCheck 预检（每次浪费 1 token）；
 *   直接调用 LLM，失败时降级为静态规则模式（不依赖网易云 API）。
 */

import logger from './logger.js';
import { chat as brainChat } from '../layer1-external/brain/client.js';
import { buildContextWindow } from '../layer3-context/window.js';
import { parseDecision } from '../layer3-context/parser.js';
import { getTasteProfile } from '../layer1-external/distiller/engine.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * @typedef {import('../layer3-context/parser.js').Decision} Decision
 *
 * @typedef {Object} LLMCallResult
 * @property {Decision} decision
 * @property {'llm'|'rules'} mode
 * @property {number} latency_ms
 */

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/**
 * 调用 DeepSeek 获取播放决策
 *
 * @param {Object} params
 * @param {string} params.userInput - 用户自然语言输入
 * @param {Object} [params.contextSlots] - 额外注入的 6 槽数据
 * @returns {Promise<LLMCallResult>}
 */
export async function callLLM({ userInput, contextSlots = {}, count = 3 }) {
  const start = Date.now();
  let uid = null;
  try {
    const { getCurrentUID } = await import('./player.js');
    uid = getCurrentUID();
  } catch { /* ignore */ }

  try {
    // 1) 构建完整 Context Window（自动注入 taste + env + state + daily）
    const messages = await buildContextWindow(contextSlots);

    // 2) 追加用户本轮输入 + 推荐数量要求
    const desired = normalizeCount(count);
    const countHint = `\n\n[本次要求：play 数组请返回 ${desired} 首歌曲${desired > 3 ? '；为控制长度，每首 intro 请精简到 60~100 字' : ''}]`;
    messages.push({ role: 'user', content: userInput + countHint });

    // 3) 调用 DeepSeek（chat 内部已有 3 次重试 + 指数退避）
    logger.debug('callLLM: sending to DeepSeek...');
    const response = await brainChat(messages, {
      jsonMode: true,
      temperature: 0.7,
      maxTokens: desired > 3 ? 8192 : 4096,
    });

    // 4) 解析响应
    const rawContent = response.choices?.[0]?.message?.content || '{}';
    const traceId = contextSlots.trace?.trace_id || generateTraceId();
    const decision = parseDecision(rawContent, traceId, desired);

    const latency = Date.now() - start;
    logger.info(`callLLM: ✓ LLM (${latency}ms)`, {
      sayLen: decision.say?.length,
      playCount: decision.play?.length,
      desiredCount: desired,
      reason: decision.reason?.slice(0, 40),
    });

    return { decision, mode: 'llm', latency_ms: latency, uid };
  } catch (err) {
    logger.warn('callLLM: DeepSeek unavailable → static rules mode', { error: err.message });
    return fallbackRules(userInput, start, uid, count);
  }
}

export function normalizeCount(count) {
  const n = Number(count);
  if (!Number.isFinite(n)) return 3;
  return Math.max(1, Math.min(10, Math.round(n)));
}

// ---------------------------------------------------------------------------
// Static rules fallback（DeepSeek 不可用时，不依赖任何外部 API）
// ---------------------------------------------------------------------------

function fallbackRules(userInput, start, uid = null, count = 3) {
  const profile = getTasteProfile(uid);
  const hour = new Date().getHours();
  const timeDesc = hour < 6 ? '深夜' : hour < 9 ? '清晨' : hour < 12 ? '上午'
    : hour < 14 ? '午后' : hour < 18 ? '下午' : hour < 22 ? '晚间' : '深夜';

  // 从蒸馏画像提取 top 艺人/流派信息
  const topArtists = (profile.top_artists || []).slice(0, 3).map(a => a.name);
  const topGenres = Object.entries(profile.genre_distribution || {})
    .sort(([, a], [, b]) => b - a)
    .slice(0, 3)
    .map(([g]) => g);

  const artistText = topArtists.length > 0 ? topArtists.join('、') : '你喜欢的艺人';
  const genreText = topGenres.length > 0 ? topGenres.join('、') : '你喜欢的风格';

  const decision = {
    say: `${timeDesc}好～ 当前 AI 服务暂时繁忙，为你准备了${genreText}方向的推荐`,
    play: [
      {
        song_id: '',
        title: `${topArtists[0] || '推荐'} 风格精选`,
        artist: artistText,
        reason: `根据你的音乐画像，你最近最常听 ${artistText}`,
        intro: `基于你的品味蒸馏数据，${artistText} 是你收藏最多的艺人。${timeDesc}时段你常听 ${genreText} 类音乐。AI 服务恢复后将为你提供更精准的推荐。`,
      },
      {
        song_id: '',
        title: `${genreText} 精选集`,
        artist: 'AI 推荐',
        reason: `${genreText} 在你的流派偏好中占比最高`,
        intro: `你的音乐库中有大量 ${genreText} 作品。在 ${timeDesc} 这个时段，这类音乐通常能带来很好的陪伴感。`,
      },
      {
        song_id: '',
        title: '为你甄选',
        artist: 'DeepAudio',
        reason: `结合你收藏的 ${profile.total_songs || 0} 首歌曲的综合推荐`,
        intro: `DeepAudio 从你的 ${(profile.total_songs || 0).toLocaleString()} 首收藏中提炼出这份推荐。当前 AI 核心服务在重试中，请稍后再试获取完整 AI 赏析。`,
      },
    ],
    reason: `规则降级模式：${timeDesc} ${hour}:00，基于你的 ${profile.total_songs || 0} 首收藏中 top 艺人 ${artistText} 和流派 ${genreText}`,
    segue: 'cross',
    trace_id: generateTraceId(),
  };

  const latency = Date.now() - start;
  logger.info(`fallbackRules: ✓ static rules (${latency}ms)`);
  return { decision, mode: 'rules', latency_ms: latency };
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
