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
// Taste profile formatter (imported from distiller if available)
// ---------------------------------------------------------------------------

/** @type {Function|null} */
let _realFormatter = null;

function getTasteFormatter() {
  if (_realFormatter) return _realFormatter;
  try {
    // 同步静态 import 会循环依赖，使用延迟缓存
    _realFormatter = (profile) => {
      const top = (profile.top_artists || []).slice(0, 10).map(a => `${a.name}(x${a.count})`).join(' | ');
      const genres = Object.entries(profile.genre_distribution || {}).sort(([,a],[,b]) => b - a).slice(0, 8)
        .map(([g, p]) => `${g} ${(p * 100).toFixed(0)}%`).join(' | ');
      const hourly = Object.entries(profile.hourly_preference || {}).slice(0, 5)
        .map(([h, moods]) => `${h}:00 ${moods.slice(0, 3).join('/')}`).join(' | ');
      return [
        `=== 用户音乐画像（基于网易云蒸馏数据） ===`,
        `- 收藏歌曲：${(profile.total_songs || 0).toLocaleString()} 首`,
        genres ? `- 流派偏好：${genres}` : '- 流派偏好：暂无数据',
        top ? `- Top 艺人：${top}` : '- Top 艺人：暂无数据',
        hourly ? `- 时段偏好：${hourly}` : '',
        `- 跳过率：${((profile.skip_rate || 0) * 100).toFixed(0)}%`,
        `- 新歌偏好：${((profile.novelty_preference || 0) * 100).toFixed(0)}%`,
      ].filter(Boolean).join('\n');
    };
    return _realFormatter;
  } catch {
    return (p) => `总歌曲: ${p?.total_songs || 0}`;
  }
}

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

function buildSystemSlot({ tasteProfile } = {}) {
  const persona = loadPersona();
  let tasteSummary = '';
  if (tasteProfile && tasteProfile.total_songs > 0) {
    const fmt = getTasteFormatter();
    tasteSummary = '\n\n' + fmt(tasteProfile);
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
    // ★ v3.1: 注入最近播放的具体歌曲名（帮助 LLM 生成个性化推荐理由）
    if (slots.state.recent_plays?.length > 0) {
      const recentTrackNames = slots.state.recent_plays
        .slice(-15)
        .map((p, i) => `${i + 1}. ${p.artist} - ${p.title}${p.skip_reason ? ' [用户跳过]' : ''}`)
        .join('\n');
      lines.push(`## 用户最近播放记录（越靠后越新）\n${recentTrackNames}`);
    }
    if (slots.state.recent_messages?.length > 0) {
      lines.push(`对话历史: ${slots.state.recent_messages.length} 条`);
    }
    // ★ v3.1: 会话上下文
    if (slots.state.session_context) {
      const ctx = slots.state.session_context;
      lines.push(`## 会话上下文
- 用户连续跳过次数：${ctx.consecutive_skips || 0}
- 用户最近点赞：${ctx.last_liked || '无'}
- 当前时间：${new Date(slots.env?.now || Date.now()).toLocaleTimeString('zh-CN')}
${slots.env?.weather ? `- 天气：${slots.env.weather.city} ${slots.env.weather.weather} ${slots.env.weather.temperature}°C` : ''}`);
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
