/**
 * LLM 输出解析器 — Parser.js
 *
 * ★ v3.5 修复:
 *   - song_id 兼容 number/string 自动转换
 *   - 强制保证 play 数组至少 3 首（不足则补齐占位推荐）
 *   - 增强容错：JSON 截断时尝试提取已解析的部分
 */

import logger from '../layer2-local-brain/logger.js';
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Zod schemas（★ song_id 兼容数字和字符串）
// ---------------------------------------------------------------------------

const SongSchema = z.object({
  song_id: z.union([z.string(), z.number()]).transform(v => String(v)),
  title: z.string().optional().default(''),
  artist: z.string().optional().default(''),
  reason: z.string().optional().default(''),
  intro: z.string().optional().default(''),
  source: z.string().optional().default(''),
}).passthrough();

const DecisionSchema = z.object({
  say: z.string().default(''),
  // ★ v3.7.0: 数量由 count 参数控制（3/6/9...），不再硬编码 min(3)
  play: z.array(SongSchema).default([]),
  reason: z.string().default(''),
  style: z.string().optional().default(''),
  segue: z.enum(['cut', 'fade', 'cross']).optional().default('cross'),
}).passthrough();

// ---------------------------------------------------------------------------
// Public
// ---------------------------------------------------------------------------

/**
 * 解析 DeepSeek API 响应的 content → 标准 Decision
 * ★ 无论 LLM 返回多少首，保证输出至少 3 首
 *
 * @param {string} raw - choices[0].message.content
 * @param {string} [traceId]
 * @returns {Decision}
 */
export function parseDecision(raw, traceId, count = 3) {
  const desired = Number.isFinite(Number(count))
    ? Math.max(1, Math.min(10, Math.round(Number(count))))
    : 3;
  const minSongs = Math.min(3, desired);

  // ── Step 1: 解析 JSON ──
  let json;
  try {
    json = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch (jsonErr) {
    logger.error('parseDecision: JSON parse error', { error: jsonErr.message, raw: String(raw).slice(0, 200) });
    return fallbackEmpty('JSON 解析失败', traceId, desired);
  }

  if (!json || typeof json !== 'object') {
    return fallbackEmpty('响应格式异常', traceId, desired);
  }

  // ── Step 2: Zod 校验 ──
  const result = DecisionSchema.safeParse(json);

  let play = [];
  let say = '';
  let reason = '';
  let style = '';
  let segue = 'cross';

  if (result.success) {
    play = result.data.play;
    say = result.data.say;
    reason = result.data.reason;
    style = result.data.style || '';
    segue = result.data.segue || 'cross';
    logger.debug('parseDecision: Zod valid', { sayLen: say.length, playCount: play.length });
  } else {
    // Zod 失败 → 从原始 JSON 尽可能提取数据
    logger.warn('parseDecision: Zod validation warning', {
      issues: result.error.issues?.map(i => `${i.path.join('.')}: ${i.message}`).slice(0, 5),
    });

    const rawPlay = json.play;
    if (Array.isArray(rawPlay)) {
      play = rawPlay.map(s => normalizeSongItem(s));
    } else if (rawPlay && typeof rawPlay === 'object') {
      play = [normalizeSongItem(rawPlay)];
    }
    say = String(json.say || '');
    reason = String(json.reason || '');
    style = String(json.style || '');
    segue = json.segue || 'cross';
  }

  // ── Step 3: 按数量策略补齐（count=3 时保证至少 3 首；count>3 时至少 3 首、不强行凑满） ──
  play = ensureMinSongs(play, minSongs);

  if (play.length < (Array.isArray(json.play) ? json.play.length : 0)) {
    logger.info(`parseDecision: padded play from ${json.play?.length || 0} → ${play.length} songs (desired=${desired})`);
  }

  return {
    say: say || '为你挑选了几首歌，希望你喜欢～',
    play,
    reason: reason || '基于你的音乐画像推荐',
    style,
    segue,
    trace_id: traceId,
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * 规范化单首歌曲（处理各种 LLM 可能的字段名变体）
 */
function normalizeSongItem(s) {
  if (!s || typeof s !== 'object') return { song_id: '', title: '', artist: '', reason: '', intro: '' };
  return {
    song_id: String(s.song_id || s.id || ''),
    title: s.title || s.name || '',
    artist: s.artist || (s.ar ? (Array.isArray(s.ar) ? s.ar.map(a => a.name).join('/') : '') : ''),
    reason: s.reason || '',
    intro: s.intro || '',
    source: s.source || s.from || '',
  };
}

/**
 * 确保 play 数组至少 minSongs 首，不足则补齐
 */
function ensureMinSongs(play, minSongs = 3) {
  play = play || [];
  if (minSongs <= 0) return play;
  if (play.length >= minSongs) return play;

  const defaults = [
    {
      song_id: '', title: '为你推荐', artist: 'DeepAudio',
      reason: '更多精彩推荐即将到来',
      intro: '基于你的音乐画像，DeepAudio 正在为你准备更多个性化推荐。请稍后再试或换个话题试试。',
      source: '探索',
    },
    {
      song_id: '', title: '发现好音乐', artist: 'AI 精选',
      reason: '探索更多风格',
      intro: '每个人的音乐品味都是独特的。DeepAudio 通过分析你的收藏和偏好，持续为你发现可能喜欢的新音乐。',
      source: '探索',
    },
    {
      song_id: '', title: '你的专属电台', artist: 'DeepAudio',
      reason: '全天候陪伴',
      intro: 'DeepAudio 是你随身的 AI 电台 DJ。无论是清晨的活力、午后的专注，还是深夜的安静，都有适合当下的音乐相伴。',
      source: '探索',
    },
  ];

  const padded = [...play];
  for (let i = play.length; i < minSongs; i++) {
    padded.push(defaults[i] || defaults[defaults.length - 1]);
  }
  return padded;
}

/**
 * 完全无法解析时返回纯兜底
 */
function fallbackEmpty(reason, traceId, count = 3) {
  return {
    say: '信号有点不稳定，给你来点你常听的～',
    play: ensureMinSongs([], Math.min(3, count)),
    reason,
    style: '',
    segue: 'cross',
    trace_id: traceId,
  };
}
