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
import { createSayStreamParser } from './say-extractor.js';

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
  // ★ v3.11.3: playNow — 用户消息中提到的具体歌曲（自动点播），可缺省
  playNow: SongSchema.nullish().default(null),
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
    // ★ v3.11.3: 截断修复安全网 — 长讲解/长 JSON 被 max_tokens 截断时不整体丢弃：
    //   say 用流式解码器提取，play/playNow 用平衡花括号扫描提取已闭合对象
    const repaired = repairTruncated(typeof raw === 'string' ? raw : '');
    if (repaired) {
      logger.warn('parseDecision: JSON truncated — repaired partial decision', {
        sayLen: repaired.say.length,
        playCount: repaired.play.length,
        hasPlayNow: !!repaired.playNow,
      });
      const withPlay = ensureMinSongs(repaired.play, minSongs);
      return {
        say: repaired.say || '信号有点不稳定，给你来点你常听的～',
        play: withPlay,
        playNow: repaired.playNow,
        reason: '（回答被截断，以上为已生成的部分）',
        style: '',
        segue: 'cross',
        trace_id: traceId,
      };
    }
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
  let playNow = null;

  if (result.success) {
    play = result.data.play;
    say = result.data.say;
    reason = result.data.reason;
    style = result.data.style || '';
    segue = result.data.segue || 'cross';
    playNow = result.data.playNow || null;
    logger.debug('parseDecision: Zod valid', { sayLen: say.length, playCount: play.length, hasPlayNow: !!playNow });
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
    playNow = json.playNow && typeof json.playNow === 'object' ? normalizeSongItem(json.playNow) : null;
  }

  // ── Step 3: 按数量策略补齐（count=3 时保证至少 3 首；count>3 时至少 3 首、不强行凑满） ──
  play = ensureMinSongs(play, minSongs);

  if (play.length < (Array.isArray(json.play) ? json.play.length : 0)) {
    logger.info(`parseDecision: padded play from ${json.play?.length || 0} → ${play.length} songs (desired=${desired})`);
  }

  return {
    say: say || '为你挑选了几首歌，希望你喜欢～',
    play,
    playNow,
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
 * ★ v3.11.3: 截断 JSON 修复 — 从被 max_tokens 截断的原始文本中抢救已生成的部分
 *   - say：say-extractor 状态机提取（字符串未闭合也能拿到已解码部分）
 *   - play / playNow：定位键位置后按平衡花括号扫描提取「已完整闭合」的对象
 * 返回 { say, play, playNow } 或 null（完全无可抢救内容）
 */
function repairTruncated(raw) {
  if (!raw) return null;
  try {
    // say：流式解码器对截断文本同样有效
    const p = createSayStreamParser();
    const say = p.push(raw) || p.end() || '';

    // 在指定起始下标之后扫描平衡 {...} 对象，逐个 JSON.parse
    const scanObjects = (text, from) => {
      const out = [];
      let depth = 0, start = -1, inStr = false, esc = false;
      for (let i = from; i < text.length; i++) {
        const ch = text[i];
        if (inStr) {
          if (esc) esc = false;
          else if (ch === '\\') esc = true;
          else if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') { inStr = true; continue; }
        if (ch === '{') { if (depth === 0) start = i; depth++; }
        else if (ch === '}') {
          depth--;
          if (depth === 0 && start >= 0) {
            try { out.push(JSON.parse(text.slice(start, i + 1))); } catch { /* 跳过坏块 */ }
            start = -1;
          }
        }
      }
      return out;
    };

    const keyIndex = (key, from = 0) => {
      const m = raw.indexOf(`"${key}"`, from);
      return m === -1 ? -1 : m;
    };

    // play 数组中的歌曲（保留有 title 的）
    let play = [];
    const playKey = keyIndex('play');
    if (playKey !== -1) {
      const objs = scanObjects(raw, playKey).filter(o => o && (o.title || o.name));
      play = objs.map(o => normalizeSongItem(o)).filter(s => s.title);
    }

    // playNow：取最后一个出现的 playNow 键后的第一个对象；
    // 对象被截断（无闭合括号）时用字段级正则抢救已生成的字段
    let playNow = null;
    let from = 0;
    for (;;) {
      const idx = keyIndex('playNow', from);
      if (idx === -1) break;
      const objStart = raw.indexOf('{', idx);
      if (objStart !== -1) {
        const objs = scanObjects(raw, objStart);
        if (objs.length > 0 && (objs[0].title || objs[0].name)) {
          playNow = normalizeSongItem(objs[0]);
        } else {
          const partial = raw.slice(objStart);
          const field = (keys) => {
            for (const k of keys) {
              const m = partial.match(new RegExp(`"${k}"\\s*:\\s*"([^"]*)"`, 'i'));
              if (m) return m[1];
            }
            return '';
          };
          const o = { song_id: field(['song_id', 'id']), title: field(['title', 'name']), artist: field(['artist']) };
          if (o.title) playNow = normalizeSongItem(o);
        }
      }
      from = idx + 7;
      if (playNow) break;
    }

    if (!say && play.length === 0 && !playNow) return null;
    return { say, play, playNow };
  } catch (e) {
    logger.debug('repairTruncated: failed', { error: e.message });
    return null;
  }
}

/**
 * 完全无法解析时返回纯兜底
 */
function fallbackEmpty(reason, traceId, count = 3) {
  return {
    say: '信号有点不稳定，给你来点你常听的～',
    play: ensureMinSongs([], Math.min(3, count)),
    playNow: null,
    reason,
    style: '',
    segue: 'cross',
    trace_id: traceId,
  };
}
