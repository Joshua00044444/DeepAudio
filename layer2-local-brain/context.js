/**
 * Context 6 槽拼装引擎 — Context.js
 *
 * 将分散的数据源按 6 槽结构组装为 DeepSeek API messages。
 *
 * 对应需求：LOC-002, CTX-001~CTX-007
 */

import logger from './logger.js';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENES, exploreInstruction, normalizeScene, normalizeExplore } from '../layer3-context/scene-presets.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Types (JSDoc)
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} EnvSlot
 * @property {Object} [weather]
 * @property {Array} [calendar]
 * @property {number} now
 */

/**
 * @typedef {Object} StateSlot
 * @property {Array} recent_plays
 * @property {Array} recent_messages
 */

/**
 * @typedef {Object} ToolSlot
 * @property {string} name
 * @property {*} result
 */

/**
 * @typedef {Object} TraceSlot
 * @property {string} trace_id
 * @property {'cli'|'scheduler'|'feishu'} source
 */

/**
 * @typedef {Object} ContextSlots
 * @property {string} [routines]
 * @property {Array} [playlists]
 * @property {Array} [mood_rules]
 * @property {EnvSlot} [env]
 * @property {StateSlot} [state]
 * @property {ToolSlot[]} [tools]
 * @property {TraceSlot} [trace]
 */

// ---------------------------------------------------------------------------
// Persona loader
// ---------------------------------------------------------------------------

function loadPersona() {
  const paths = [
    join(__dirname, '..', 'layer3-context', 'prompts', 'persona.md'),
    join(__dirname, '..', '..', 'layer3-context', 'prompts', 'persona.md'),
  ];
  for (const p of paths) {
    if (existsSync(p)) return readFileSync(p, 'utf-8');
  }
  return 'You are DeepAudio DJ, a personal AI radio host. Respond in JSON with say, play[], reason.';
}

// ---------------------------------------------------------------------------
// User files loader
// ---------------------------------------------------------------------------

function loadUserFiles() {
  const read = (filename) => {
    const paths = [
      join(__dirname, '..', 'layer1-external', 'user', filename),
      join(__dirname, '..', '..', 'layer1-external', 'user', filename),
    ];
    for (const p of paths) {
      if (existsSync(p)) return readFileSync(p, 'utf-8');
    }
    return '';
  };

  let playlists = [];
  const plPaths = [
    join(__dirname, '..', 'layer1-external', 'user', 'playlists.json'),
    join(__dirname, '..', '..', 'layer1-external', 'user', 'playlists.json'),
  ];
  for (const p of plPaths) {
    if (existsSync(p)) {
      try { playlists = JSON.parse(readFileSync(p, 'utf-8')).playlists || []; } catch {}
      break;
    }
  }

  return { routines: read('routines.md'), playlists, mood_rules: read('mood-rules.md') };
}

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

function buildSystemSlot() {
  // ★ v3.8.0: system 槽仅包含电台 DJ 人格提示词（不再注入蒸馏画像）
  return loadPersona();
}

function buildUserSlot(slots) {
  const parts = [];

  // 自动注入用户文件（如果未显式提供）
  const userFiles = slots.routines ? {} : loadUserFiles();
  const routines = slots.routines || userFiles.routines || '';
  const moodRules = slots.mood_rules || userFiles.mood_rules || '';

  if (routines) parts.push(`## 用户作息\n${routines}`);
  if (moodRules) parts.push(`## 心情/场景规则\n${moodRules}`);

  // 环境
  if (slots.env) {
    // ★ v3.10.5: 注入本地时间（原 toISOString 输出 UTC，对中国用户时区错位 8 小时，
    // 会误导 LLM 的时段化推荐；fallbackRules/session_context 均为本地时间，此处保持一致）
    const nowText = new Date(slots.env.now).toLocaleString('zh-CN', { hour12: false, weekday: 'long' });
    const lines = [`- 当前时间: ${nowText}`];
    if (slots.env.weather) {
      const w = slots.env.weather;
      if (w.available !== false && w.city && w.weather && Number.isFinite(Number(w.temperature))) {
        lines.push(`- 天气: ${w.city} ${w.weather} ${w.temperature}°C`);
      }
    }
    if (slots.env.calendar?.length > 0) lines.push(`- 日程: ${slots.env.calendar.length} 项`);
    parts.push(`## 当前环境\n${lines.join('\n')}`);
  }

  // 状态
  if (slots.state) {
    const lines = [];
    // ★ v3.3: 注入用户最近喜爱的歌曲（来自 local_likes，帮助 LLM 个性化推荐）
    if (slots.state.recent_plays?.length > 0) {
      const recentTrackNames = slots.state.recent_plays
        .slice(-8)
        .map((p, i) => `${i + 1}. ${p.artist} - ${p.title}`)
        .join('\n');
      lines.push(`## 用户最近喜爱的歌曲\n${recentTrackNames}`);
    }
    if (slots.state.recent_messages?.length > 0) {
      // ★ v3.7.0: 注入最近的对话内容（时间正序），真正形成多轮上下文
      const history = slots.state.recent_messages
        .slice()
        .reverse()
        .slice(-6)
        .map(m => `${m.role === 'user' ? '用户' : 'DJ'}：${String(m.content || '').replace(/\s+/g, ' ').slice(0, 140)}`)
        .join('\n');
      lines.push(`## 最近对话\n${history}`);
    }
    // ★ v3.8.0: 电台会话状态（风格 / 已推荐历史去重）
    if (slots.state.radio?.session) {
      const s = slots.state.radio.session;
      const radioLines = [];
      if (s.style) radioLines.push(`- 当前电台风格/氛围：${s.style}`);
      if (s.playedCount > 0) radioLines.push(`- 电台已推荐过 ${s.playedCount} 首歌曲（请避免重复推荐同一首，除非用户明确要求）`);
      if (Array.isArray(s.lastBatch) && s.lastBatch.length > 0) {
        radioLines.push(`- 上一批推荐：${s.lastBatch.map(t => `${t.artist || ''} - ${t.title || ''}`.trim()).filter(Boolean).join(' / ')}`);
      }
      // ★ v3.11.1: 上次场景（供延续/对比参考）
      if (s.lastScene) radioLines.push(`- 上一批场景：${s.lastScene}`);
      if (radioLines.length > 0) lines.push(`## 电台当前状态\n${radioLines.join('\n')}`);
    }

    // ★ v3.11.1: 场景/心情模板 + 探索度指令
    if (slots.state.radio?.session?.scene && slots.state.radio.session.scene !== 'default') {
      const sc = SCENES[normalizeScene(slots.state.radio.session.scene)];
      if (sc && sc.prompt) lines.push(`## 场景/心情：${sc.label}\n${sc.prompt}`);
    }
    if (slots.state.radio?.session && Number.isFinite(Number(slots.state.radio.session.explore))) {
      const e = normalizeExplore(slots.state.radio.session.explore);
      const instr = exploreInstruction(e);
      if (instr) lines.push(`## 探索度：${e}/100\n${instr}`);
    }

    // ★ v3.8.0: 反馈排除（用户刚跳过/不喜欢的歌曲，避免再推）
    if (slots.state.radio?.exclusions?.length > 0) {
      const ex = slots.state.radio.exclusions
        .slice(0, 8)
        .map(e => `- ${e.artist || ''} - ${e.title || ''}`.trim())
        .filter(Boolean)
        .join('\n');
      if (ex) lines.push(`## 最近被跳过/不喜欢的歌曲（请避免推荐）\n${ex}`);
    }

    // ★ v3.8.0: 收藏候选池（真实 song_id，替代蒸馏画像）
    if (slots.state.radio?.likedSample?.length > 0) {
      const likedLines = slots.state.radio.likedSample
        .slice(0, 18)
        .map((s, i) => `${i + 1}. [id:${s.song_id}] ${s.artist} - ${s.title}`)
        .join('\n');
      lines.push(`## 收藏候选池（从用户「我喜欢的音乐」抽样，均为真实歌曲，可直接选用）\n${likedLines}`);
    }

    // ★ v3.8.0: 网易云每日推荐候选（真实 song_id）
    if (slots.state.radio?.daily?.songs?.length > 0) {
      const daily = slots.state.radio.daily;
      const songLines = daily.songs
        .slice(0, 15)
        .map((s, i) => `${i + 1}. [id:${s.song_id}] ${s.artist} - ${s.title}`)
        .join('\n');
      let block = `## 网易云每日推荐（今日真实候选歌曲，可选用并直接引用其中的 song_id）\n${songLines}`;
      if (daily.playlists?.length > 0) {
        block += `\n今日网易云推荐歌单：${daily.playlists.slice(0, 8).map(p => p.name).join('、')}`;
      }
      lines.push(block);
    }
    // ★ v3.3: 会话上下文（从 local_likes 推导，不依赖废弃的 plays 表）
    if (slots.state.session_context) {
      const ctx = slots.state.session_context;
      const ctxLines = [
        `- 当前时间：${new Date(slots.env?.now || Date.now()).toLocaleTimeString('zh-CN')}`,
      ];
      if (ctx.last_liked) ctxLines.push(`- 用户最近点赞：${ctx.last_liked}`);
      if (slots.env?.weather) {
        const w = slots.env.weather;
        if (w.available !== false && w.city && w.weather && Number.isFinite(Number(w.temperature))) {
          ctxLines.push(`- 天气：${w.city} ${w.weather} ${w.temperature}°C`);
        }
      }
      lines.push(`## 会话上下文\n${ctxLines.join('\n')}`);
    }
    if (lines.length > 0) parts.push(lines.join('\n'));
  }

  // 工具结果
  if (slots.tools?.length > 0) {
    parts.push(`## 工具结果\n${slots.tools.map(t => `- ${t.name}: ${JSON.stringify(t.result).slice(0, 300)}`).join('\n')}`);
  }

  return parts.join('\n\n');
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/**
 * 6 槽拼装 → DeepSeek Chat messages
 * @param {ContextSlots} slots
 * @returns {Array<{role: string, content: string}>}
 */
export function assemble(slots = {}) {
  logger.debug('assemble: building context window...');

  const systemContent = buildSystemSlot();
  const userContent = buildUserSlot(slots);

  const traceTag = slots.trace
    ? `\n\n<!-- trace_id: ${slots.trace.trace_id} | source: ${slots.trace.source} -->`
    : '';

  return [
    { role: 'system', content: systemContent },
    { role: 'user', content: userContent + traceTag },
  ];
}

/**
 * 获取用户手动资料
 */
export function getUserFiles() {
  return loadUserFiles();
}
