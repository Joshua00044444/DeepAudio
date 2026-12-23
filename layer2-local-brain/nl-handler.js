/**
 * 自然语言处理统一模块 — NL Handler
 *
 * ★ v3.5: 移除网络歌曲解析（resolvePlayableTracks / preferenceSearch / directSearch）
 *   LLM 返回推荐后直接展示，不再尝试获取网易云播放链接。
 */

import logger from './logger.js';

/**
 * @typedef {import('../layer3-context/parser.js').Decision} Decision
 *
 * @typedef {Object} NLResult
 * @property {boolean} success
 * @property {Decision} decision
 * @property {'llm'|'rules'} mode
 * @property {number} latency_ms
 * @property {string} [error]
 */

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/**
 * 处理自然语言输入 → LLM 决策 → 立即展示
 *
 * @param {string} userInput - 用户自然语言输入
 * @param {Object} [options]
 * @param {Function} [options.onSay] - DJ 播报回调（SSE 实时推送）
 * @param {Function} [options.onTracks] - 歌曲推荐回调（SSE 实时推送赏析卡片）
 * @param {Function} [options.onError] - 错误回调
 * @returns {Promise<NLResult>}
 */
export async function handleNaturalLanguage(userInput, options = {}) {
  const start = Date.now();
  const count = Number(options.count) || 3;

  try {
    // ═══ 1) LLM 决策（★ v3.11.0: 透传 onSay，流式路径在 callLLM 内增量推送）
    //    ★ v3.11.1: 透传 scene/explore — 场景模板与探索度控制 ═══
    const { callLLM } = await import('./deepseek.js');
    const { decision, mode, latency_ms: llmLatency, uid, sayEmitted } = await callLLM({
      userInput,
      count,
      scene: options.scene,
      explore: options.explore,
      sayLen: options.sayLen,
      onSay: options.onSay,
    });

    // ═══ 1.5) 持久化对话（★ v3.7.0: messages 按 uid 落库，供多轮上下文使用） ═══
    await persistConversation(userInput, decision, uid || options.uid, options.source || 'gui');

    // ═══ 1.6) ★ v3.8.0: 记录电台会话（已推荐历史 + 氛围风格，供下一轮去重/延续）
    //    ★ v3.11.1: 同时持久化 scene/explore ═══
    try {
      const { recordRadioTurn } = await import('./radio-session.js');
      recordRadioTurn(uid || options.uid, {
        decision,
        tracks: decision.play,
        scene: options.scene,
        explore: options.explore,
      });
    } catch { /* ignore */ }

    logger.info(`nl-handler: LLM decision ready (${llmLatency}ms)`, {
      sayLen: decision.say?.length,
      playCount: decision.play?.length,
      requestedCount: count,
      reason: decision.reason?.slice(0, 60),
    });

    const decisionMode = mode === 'llm' ? 'llm' : 'rules';

    // ═══ 2) DJ 播报（★ v3.11.0: 流式路径已推过 say，仅非流式/兜底补推整包） ═══
    if (decision.say && options.onSay && !sayEmitted) {
      options.onSay(decision.say);
    }

    // ═══ 3) 推送 LLM 推荐歌曲（含 reason/intro 赏析） ═══
    if (options.onTracks && decision.play?.length > 0) {
      options.onTracks(decision.play, decision, decisionMode, llmLatency);
    }

    // ═══ 4) 返回 ═══
    return {
      success: true,
      decision,
      mode: decisionMode,
      latency_ms: Date.now() - start,
    };
  } catch (err) {
    logger.error('nl-handler: LLM call failed', { error: err.message, stack: err.stack });

    if (options.onError) options.onError(err);
    return {
      success: false,
      decision: { say: '', play: [], reason: '', segue: 'cross' },
      mode: 'llm',
      latency_ms: Date.now() - start,
      error: err.message,
    };
  }
}

/**
 * ★ v3.7.0: 写入 messages 表（user + assistant），按 uid 隔离
 */
async function persistConversation(userInput, decision, uid, source = 'gui') {
  if (!uid) return;
  try {
    const { getDB, saveToDisk } = await import('./state.js');
    const db = getDB();
    const now = Date.now();
    const traceId = decision?.trace_id || '';
    const playSummary = (decision?.play || [])
      .map(p => `${p.artist || ''}-${p.title || ''}`.trim())
      .filter(Boolean)
      .join(' / ');
    const assistantContent = [
      decision?.say || '',
      decision?.reason ? `理由: ${decision.reason}` : '',
      playSummary ? `推荐: ${playSummary}` : '',
    ].filter(Boolean).join('\n');

    const stmt = db.prepare(
      `INSERT INTO messages (trace_id, role, content, source, created_at, uid)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    stmt.run(traceId, 'user', userInput, source, now, uid);
    stmt.run(traceId, 'assistant', assistantContent, source, now + 1, uid);
    saveToDisk();
  } catch (e) {
    logger.warn('nl-handler: persist messages failed', { error: e.message });
  }
}
