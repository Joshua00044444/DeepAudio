/**
 * 意图路由器 — Router.js
 *
 * 解析用户输入，判断指令类型并分流：
 *   - ncm: 前缀 → 直通网易云操作
 *   - 快捷命令 → 直接操作 Player / 系统
 *   - 自然语言 → 走 LLM 决策
 *
 * 对应需求：LOC-001
 */

import logger from './logger.js';

// ---------------------------------------------------------------------------
// Command types
// ---------------------------------------------------------------------------

/**
 * @typedef {'shortcut'|'ncm'|'nl'} RouteType
 *
 * @typedef {Object} RoutedCommand
 * @property {RouteType} type
 * @property {string} [action] - 快捷命令名
 * @property {string} [payload] - 命令参数
 */

// ---------------------------------------------------------------------------
// Shortcut command registry
// ---------------------------------------------------------------------------

const SHORTCUTS = [
  'play', 'skip', 'like', 'dislike', 'pause', 'resume',
  'status', 'taste', 'history', 'config', 'help', 'exit', 'quit', 'q',
];

const SHORTCUT_PREFIX = new Set(SHORTCUTS);

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

/**
 * 路由用户输入到对应类型
 * @param {string} input - 原始用户输入
 * @returns {RoutedCommand}
 */
export function route(input) {
  const trimmed = input.trim();
  if (!trimmed) {
    return { type: 'shortcut', action: '_empty' };
  }

  // 1) ncm: 命令直通
  if (trimmed.startsWith('ncm:')) {
    const parts = trimmed.slice(4).trim().split(/\s+/);
    return {
      type: 'ncm',
      action: parts[0],
      payload: parts.slice(1).join(' '),
    };
  }

  // 2) 快捷命令 (exact match on first word)
  const firstWord = trimmed.split(/\s+/)[0].toLowerCase();
  if (SHORTCUT_PREFIX.has(firstWord)) {
    return {
      type: 'shortcut',
      action: firstWord,
      payload: trimmed.slice(firstWord.length).trim(),
    };
  }

  // 3) 自然语言
  return {
    type: 'nl',
    payload: trimmed,
  };
}

/**
 * 检查输入是否为快捷命令
 */
export function isShortcut(input) {
  const firstWord = input.trim().split(/\s+/)[0].toLowerCase();
  return SHORTCUT_PREFIX.has(firstWord);
}

/**
 * 列出所有支持的快捷命令
 */
export function listShortcuts() {
  return [...SHORTCUTS];
}
