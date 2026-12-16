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
import { profileToContextText } from '../layer1-external/distiller/engine.js';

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
 * @property {Object} [taste_profile]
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

function buildSystemSlot({ tasteProfile } = {}) {
  const persona = loadPersona();
  let tasteSummary = '';
  if (tasteProfile && tasteProfile.total_songs > 0) {
    // ★ v3.3 修复: 直接使用 engine.js 的 profileToContextText，不再使用过时的本地副本
    tasteSummary = '\n\n' + profileToContextText(tasteProfile);
  }
  return persona + tasteSummary;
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
    const lines = [`- 当前时间: ${new Date(slots.env.now).toISOString()}`];
    if (slots.env.weather) {
      const w = slots.env.weather;
      lines.push(`- 天气: ${w.city} ${w.weather} ${w.temperature}°C`);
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
        .slice(-15)
        .map((p, i) => `${i + 1}. ${p.artist} - ${p.title}`)
        .join('\n');
      lines.push(`## 用户最近喜爱的歌曲\n${recentTrackNames}`);
    }
    if (slots.state.recent_messages?.length > 0) {
      // ★ v3.7.0: 注入最近的对话内容（时间正序），真正形成多轮上下文
      const history = slots.state.recent_messages
        .slice()
        .reverse()
        .slice(-10)
        .map(m => `${m.role === 'user' ? '用户' : 'DJ'}：${String(m.content || '').replace(/\s+/g, ' ').slice(0, 180)}`)
        .join('\n');
      lines.push(`## 最近对话\n${history}`);
    }
    // ★ v3.7.0: 注入网易云每日推荐候选（真实 song_id，减少模型编造推荐）
    if (slots.state.daily_recommend?.songs?.length > 0) {
      const daily = slots.state.daily_recommend;
      const songLines = daily.songs
        .slice(0, 25)
        .map((s, i) => `${i + 1}. [id:${s.song_id}] ${s.artist} - ${s.title}`)
        .join('\n');
      let block = `## 网易云每日推荐（今日真实候选歌曲，可用于推荐并直接引用其中的 song_id）\n${songLines}`;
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
      if (slots.env?.weather) ctxLines.push(`- 天气：${slots.env.weather.city} ${slots.env.weather.weather} ${slots.env.weather.temperature}°C`);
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

  const systemContent = buildSystemSlot({ tasteProfile: slots.taste_profile });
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
