/**
 * DeepSeek 调用层 — LLM 决策中枢
 *
 * 完整链路：buildContextWindow → brain/chat → parseDecision → 返回
 * API 不可用时降级到规则模式（搜索 NetEase 找匹配歌曲）。
 *
 * 对应需求：LOC-003, BRN-001~005
 */

import logger from './logger.js';
import { chat as brainChat, healthCheck } from '../layer1-external/brain/client.js';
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
export async function callLLM({ userInput, contextSlots = {} }) {
  const start = Date.now();

  // 1) 检查 API 可用性
  const available = await healthCheck();
  if (!available) {
    logger.warn('callLLM: DeepSeek API unavailable → rules mode');
    return fallbackToRules(userInput, start);
  }

  try {
    // 2) 构建完整 Context Window（自动注入 taste + env + state + user files）
    const messages = await buildContextWindow(contextSlots);

    // 3) 追加用户本轮输入
    messages.push({ role: 'user', content: userInput });

    // 4) 调用 DeepSeek
    logger.debug('callLLM: sending to DeepSeek...');
    const response = await brainChat(messages, {
      jsonMode: true,
      temperature: 0.7,
      maxTokens: 2048,
    });

    // 5) 解析响应
    const rawContent = response.choices?.[0]?.message?.content || '{}';
    const traceId = contextSlots.trace?.trace_id || generateTraceId();
    const decision = parseDecision(rawContent, traceId);

    const latency = Date.now() - start;
    logger.info(`callLLM: ✓ LLM (${latency}ms)`, {
      sayLen: decision.say?.length,
      playCount: decision.play?.length,
      reason: decision.reason?.slice(0, 40),
    });

    return { decision, mode: 'llm', latency_ms: latency };
  } catch (err) {
    logger.error('callLLM: LLM failed → rules mode', { error: err.message });
    return fallbackToRules(userInput, start);
  }
}

// ---------------------------------------------------------------------------
// Rules mode fallback（降级 — 基于蒸馏数据搜网易云）
// ---------------------------------------------------------------------------

/**
 * 规则模式：不调 LLM，用蒸馏偏好直接搜网易云
 */
async function fallbackToRules(userInput, start) {
  const profile = getTasteProfile();
  const hour = new Date().getHours();

  // 从用户输入提取关键词
  const keywords = extractKeywords(userInput);

  // 当前时段偏好 mood
  const hourlyMoods = profile.hourly_preference || {};
  const currentMoods = hourlyMoods[String(hour)] || [];
  const moodTags = currentMoods.length > 0 ? currentMoods.join('、') : '你喜欢的';

  // 搜索词 = 用户关键词 + top artist
  const topArtist = profile.top_artists?.[0];
  const searchQuery = keywords || (topArtist ? topArtist.name : '流行');

  // 实际搜索网易云
  let songs = [];
  try {
    const { search } = await import('../layer1-external/music/netease.js');
    const results = await search(searchQuery, 5);
    songs = results.map(r => ({
      song_id: r.song_id,
      title: r.title,
      artist: r.artist,
    }));
  } catch (e) {
    logger.warn('fallbackToRules: search failed', { error: e.message });
  }

  const decision = {
    say: `现在是 ${hour}:00，根据你的口味为你推荐${moodTags}风格的歌曲${songs.length > 0 ? '' : '～'}`,
    play: songs,
    reason: `规则模式：时段偏好 ${hour}:00，搜索「${searchQuery}」`,
    segue: 'cross',
    trace_id: generateTraceId(),
  };

  const latency = Date.now() - start;
  logger.info(`fallbackToRules: ✓ rules mode (${latency}ms)`, {
    songs: songs.length,
    query: searchQuery,
  });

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

/**
 * 从自然语言中提取搜索关键词
 */
function extractKeywords(input) {
  if (!input) return '';

  // 去标点 → 取前 3 个有效词
  const cleaned = input.replace(/[，。！？、；：""''（）\s]+/g, ' ').trim();

  // 常见停止词
  const stops = new Set([
    '来点', '想听', '播放', '推荐', '放', '来', '点', '适合', '的', '一首',
    '一个', '一下', '给我', '帮我', '请', '现在', '可以', '能不能', '吧',
    '些', '首', '几', '当前', '现在', '适合', '下雨天', '写代码', '跑步',
    '工作', '学习', '睡觉', '放松', '休息',
  ]);

  const words = cleaned.split(' ').filter(w => w.length > 0 && !stops.has(w));

  if (words.length === 0) return '';

  // 拼接前几个词
  return words.slice(0, 3).join(' ');
}
