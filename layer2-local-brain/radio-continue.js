/**
 * 电台自动续播请求编排（★ v3.10.3 从 main.js 抽离便于单测）
 */

export const DEFAULT_CONTINUE_PROMPT = '请延续当前电台氛围，继续推荐下一批歌曲，避免与上一批重复';

export function mapTrackDto(t) {
  return {
    song_id: t?.song_id || '',
    title: t?.title || '',
    artist: t?.artist || '',
    reason: t?.reason || '',
    intro: t?.intro || '',
    source: t?.source || '',
  };
}

/**
 * 调用 NL 管道生成下一批推荐，并通过回调推送 SSE
 * @param {Object} params
 * @param {Object} [params.body]
 * @param {Function} params.handleNaturalLanguage
 * @param {Function} [params.onSay]
 * @param {Function} [params.onTracks]
 */
export async function requestRadioNext({ body = {}, handleNaturalLanguage, onSay, onTracks }) {
  const count = Math.max(1, Math.min(10, parseInt(body?.count) || 3));
  const prompt = body?.prompt || DEFAULT_CONTINUE_PROMPT;

  const result = await handleNaturalLanguage(prompt, {
    count,
    source: 'radio',
    scene: body?.scene,      // ★ v3.11.1: 场景模板透传（非法值在 scene-presets 归一化回退）
    explore: body?.explore,  // ★ v3.11.1: 探索度透传（0/30/60/100，越界就近吸附）
    sayLen: body?.sayLen,    // ★ v3.11.4: 讲解长度透传（brief/standard/detailed）
    // ★ v3.11.0: 透传 (say, meta) 二参，流式标志由 main.js 塞进 SSE payload
    onSay: (say, meta) => { if (onSay) onSay(say, meta); },
    onTracks: (tracks, decision, mode) => {
      if (onTracks) onTracks((tracks || []).map(mapTrackDto), decision, mode);
    },
  });

  return {
    success: result.success,
    decision: {
      say: result.decision?.say || '',
      reason: result.decision?.reason || '',
      play: (result.decision?.play || []).map(mapTrackDto),
      playNow: result.decision?.playNow ? mapTrackDto(result.decision.playNow) : null, // ★ v3.11.3
    },
    mode: result.mode,
    latency_ms: result.latency_ms,
    error: result.error,
  };
}
