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

    // 2) 追加用户本轮输入 + 推荐数量/输出长度要求（控制输出长度以加速响应）
    const desired = normalizeCount(count);
    const lenHint = desired > 3
      ? '每首 intro 精简到 40~70 字，reason 20~50 字'
      : '每首 intro 控制在 80~120 字，reason 20~50 字';
    const countHint = `\n\n[本次要求：play 数组请返回 ${desired} 首歌曲；${lenHint}；整体 reason 40~100 字]`;
    messages.push({ role: 'user', content: userInput + countHint });

    // 3) 调用 DeepSeek（chat 内部已有 3 次重试 + 指数退避）
    logger.debug('callLLM: sending to DeepSeek...');
    const response = await brainChat(messages, {
      jsonMode: true,
      temperature: 0.7,
      maxTokens: desired > 3 ? 6144 : 3072,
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
    return await fallbackRules(userInput, start, uid, count);
  }
}

export function normalizeCount(count) {
  const n = Number(count);
  if (!Number.isFinite(n)) return 3;
  return Math.max(1, Math.min(10, Math.round(n)));
}

// ---------------------------------------------------------------------------
// Static rules fallback（DeepSeek 不可用时，仅从本地候选池选取，不依赖蒸馏/网络）
// ---------------------------------------------------------------------------

async function fallbackRules(userInput, start, uid = null, count = 3) {
  const desired = normalizeCount(count);
  const hour = new Date().getHours();
  const timeDesc = hour < 6 ? '深夜' : hour < 9 ? '清晨' : hour < 12 ? '上午'
    : hour < 14 ? '午后' : hour < 18 ? '下午' : hour < 22 ? '晚间' : '深夜';

  // 候选池：每日推荐 + 收藏抽样（排除最近反馈/已推荐）
  let candidates = [];
  try {
    if (uid) {
      const { buildRadioContext } = await import('./radio-session.js');
      const ctx = buildRadioContext(uid, { batchSize: desired });
      const excluded = new Set([
        ...(ctx.exclusions || []).map(e => String(e.song_id || '')),
        ...(ctx.session?.lastBatch || []).map(t => String(t.song_id || '')),
      ]);
      const seen = new Set();
      const pool = [
        ...(ctx.daily?.songs || []).map(s => ({ ...s, source: '每日推荐' })),
        ...(ctx.likedSample || []).map(s => ({ ...s, source: '收藏' })),
      ];
      for (const s of pool) {
        const id = String(s.song_id || '');
        if (!id || seen.has(id) || excluded.has(id)) continue;
        seen.add(id);
        candidates.push({ song_id: id, title: s.title || '', artist: s.artist || '', source: s.source });
      }
    }
  } catch (e) {
    logger.warn('fallbackRules: candidates unavailable', { error: e.message });
  }

  const minCount = Math.min(3, desired);
  const play = candidates.slice(0, Math.max(minCount, desired)).map(s => ({
    song_id: s.song_id,
    title: s.title || '未知歌曲',
    artist: s.artist || '未知艺人',
    reason: `${timeDesc}时段，从你的${s.source === '每日推荐' ? '今日网易云每日推荐' : '收藏曲池'}里先为你放这首`,
    intro: `《${s.title || '未知歌曲'}》来自你的${s.source === '每日推荐' ? '今日网易云每日推荐候选' : '网易云收藏候选'}。当前 AI 核心服务暂时繁忙，先用本地候选池为你播放，稍后会恢复更懂你的电台推荐。`,
    source: s.source || '收藏',
  }));

  // 候选不足时补齐占位（与 parser 兜底保持一致）
  const placeholders = [
    { song_id: '', title: '为你推荐', artist: 'DeepAudio', reason: '更多精彩推荐即将到来', intro: '当前 AI 服务繁忙且本地候选不足，请稍后再试或切换推荐数量。', source: '探索' },
    { song_id: '', title: '发现好音乐', artist: 'AI 精选', reason: '探索更多风格', intro: 'DeepAudio 正在通过电台模式为你发现新的音乐。', source: '探索' },
    { song_id: '', title: '你的专属电台', artist: 'DeepAudio', reason: '全天候陪伴', intro: 'DeepAudio 是你随身的 AI 电台 DJ，随时可以点歌或聊聊今天的心情。', source: '探索' },
  ];
  for (let i = play.length; i < minCount; i++) play.push(placeholders[i] || placeholders[placeholders.length - 1]);

  const decision = {
    say: `${timeDesc}好～ 当前 AI 服务暂时繁忙，先从你的候选曲池里为你放 ${play.length} 首`,
    play: play.slice(0, desired > 3 ? desired : Math.max(play.length, minCount)),
    reason: `规则降级模式：DeepSeek 暂时不可用，${timeDesc}时段从本地候选池（每日推荐/收藏抽样）中为你选取 ${play.length} 首`,
    style: `${timeDesc}电台`,
    segue: 'cross',
    trace_id: generateTraceId(),
  };

  const latency = Date.now() - start;
  logger.info(`fallbackRules: ✓ static rules from local pool (${latency}ms, count=${decision.play.length})`);
  return { decision, mode: 'rules', latency_ms: latency, uid };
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
