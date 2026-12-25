/**
 * DeepAudio Lyric Engine — 纯逻辑（无 DOM 依赖，可单测）
 *
 * 浏览器里由 index.html 以 <script type="module"> 加载，并挂到 window.LyricEngine；
 * Node / vitest 直接 import 使用。console-ui.js 只负责 DOM 渲染与交互。
 */

export const LYRIC_CREDIT_RE = /^(作词|作曲|编曲|制作人?|监制|出品|发行|录音|混音|母带|木?吉他|贝斯|鼓|弦乐|和声|配唱|人声|OP|SP)\s*[:：]/i;

export function splitPhrases(text) {
  const parts = String(text).match(/[^，。！？；、,.!?;…]+[，。！？；、,.!?;…]*/g);
  return (parts && parts.length ? parts : [text]).map(s => s.trim()).filter(Boolean);
}

/**
 * 解析 LRC：行级时间戳 / 多时间戳 / 去重 / credit 行 / 短语与时间分配
 * @param {string} raw
 * @returns {{lines: Array, phrases: Array, singingTotal: number}}
 */
export function parseLyric(raw) {
  const text = String(raw || '').replace(/\r/g, '');
  if (!text) return { lines: [], phrases: [], singingTotal: 0 };
  const rawLines = text.split('\n');
  const timed = [];

  for (const rawLine of rawLines) {
    const tags = [...rawLine.matchAll(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)];
    const content = rawLine.replace(/\[[^\]]*\]/g, '').trim();
    if (!tags.length || !content) continue;
    if (/^\/\//.test(content)) continue;
    for (const m of tags) {
      const min = parseInt(m[1], 10) || 0;
      const sec = parseInt(m[2], 10) || 0;
      const fracRaw = m[3] || '';
      const frac = fracRaw ? parseInt(fracRaw, 10) / Math.pow(10, fracRaw.length) : 0;
      timed.push({ t: min * 60 + sec + frac, text: content });
    }
  }
  timed.sort((a, b) => a.t - b.t);
  const lines = [];
  for (const item of timed) {
    const prev = lines[lines.length - 1];
    if (prev && Math.abs(prev.t - item.t) < 0.001 && prev.text === item.text) continue;
    lines.push({ ...item });
  }

  let singingCount = 0;
  const phrases = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const next = lines[i + 1];
    const gap = next && next.t > line.t + 0.05 ? next.t - line.t : 0;
    line.credit = LYRIC_CREDIT_RE.test(line.text);
    line.chars = Array.from(line.text);
    line.charCount = line.chars.length;
    const est = Math.max(2.0, Math.min(8, line.charCount * 0.32 + 0.8));
    // 普通行用完整句间时长做逐字填色；只有超长空档（>12s）才提前收束进入间奏
    const useDur = gap > 0 ? (gap > 12 ? Math.min(gap, est) : gap) : est;
    line.start = line.t;
    line.end = line.t + Math.max(0.35, useDur);
    line.singingIndex = line.credit ? -1 : singingCount++;
    line.phrases = [];

    const parts = splitPhrases(line.text);
    const total = Math.max(1, line.charCount);
    const range = Math.max(0.35, line.end - line.start);
    let acc = 0;
    for (const part of parts) {
      const plen = Math.max(1, Array.from(part).length);
      const pStart = line.start + (acc / total) * range;
      acc += plen;
      const pEnd = line.start + (acc / total) * range;
      const phrase = {
        t: pStart,
        end: Math.max(pStart + 0.1, pEnd),
        text: part,
        lineIndex: i,
        credit: line.credit,
      };
      line.phrases.push(phrase);
      phrases.push(phrase);
    }
  }
  phrases.sort((a, b) => a.t - b.t);
  return { lines, phrases, singingTotal: singingCount };
}

/**
 * 根据播放时间 ct 得到当前歌词状态（singing / credit / interlude）
 * @param {{lines?: Array, phrases?: Array, singingTotal?: number}|null} data
 * @param {number} ct
 */
export function getLyricState(data, ct) {
  const lines = data?.lines || [];
  if (!lines.length) return null;
  const t = Number.isFinite(ct) ? ct : 0;
  let idx = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].t <= t + 0.08) idx = i;
    else break;
  }
  const line = lines[idx];
  const next = lines[idx + 1] || null;
  let phase = line.credit ? 'credit' : 'singing';
  if (t < line.t - 0.12) phase = 'interlude';
  else if (t > line.end + 0.35 && (!next || next.t - t > 0.5)) phase = 'interlude';
  const range = Math.max(0.3, line.end - line.start);
  const progress = line.credit ? 0 : Math.max(0, Math.min(1, (t - line.start) / range));

  const phrases = data.phrases || [];
  let pIdx = 0;
  for (let i = 0; i < phrases.length; i++) {
    if (phrases[i].t <= t + 0.08) pIdx = i;
    else break;
  }
  const phrase = phrases[pIdx] || null;
  const phraseProgress = phrase
    ? Math.max(0, Math.min(1, (t - phrase.t) / Math.max(0.2, phrase.end - phrase.t)))
    : 0;

  return {
    index: idx,
    line,
    prevLine: lines[idx - 1] || null,
    nextLine: next,
    phase,
    progress,
    singingIndex: line.credit ? -1 : line.singingIndex,
    singingTotal: data.singingTotal || 0,
    phrases,
    phraseIndex: pIdx,
    phrase,
    phraseProgress,
  };
}

if (typeof window !== 'undefined') {
  window.LyricEngine = { parseLyric, getLyricState, splitPhrases, LYRIC_CREDIT_RE };
}
