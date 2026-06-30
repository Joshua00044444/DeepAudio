/**
 * CLI 状态 Banner — 终端常驻「正在播放」栏
 *
 * 纯终端内刷新，不刷屏不弹窗。
 * 对应需求：CLI-004
 */

import chalk from 'chalk';
import { getStatus, onStateChange } from '../layer2-local-brain/player.js';

let _timer = null;
let _lastStatus = null;
let _visible = false;

// ---------------------------------------------------------------------------
// Public
// ---------------------------------------------------------------------------

export function startBannerLoop() {
  onStateChange((status) => {
    _lastStatus = status;
    if (status.state !== 'idle') {
      _visible = true;
      renderBanner();
    } else {
      _visible = false;
      clearBanner();
    }
  });

  // 每秒刷新进度条
  _timer = setInterval(() => {
    _lastStatus = getStatus();
    if (_lastStatus.state !== 'idle') {
      _visible = true;
      renderBanner();
    }
  }, 1000);
}

export function stopBannerLoop() {
  if (_timer) { clearInterval(_timer); _timer = null; }
  clearBanner();
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function renderBanner() {
  const s = _lastStatus;
  if (!s || !s.current) return;

  const icon = { playing: '♪', paused: '⏸', fetching: '↓' }[s.state] || '♪';
  const title = chalk.bold.white(s.current.title);
  const artist = chalk.cyan(s.current.artist);
  const album = s.current.album ? chalk.gray(` · ${s.current.album.slice(0, 20)}`) : '';

  // 进度条
  const duration = s.current.duration_ms || 240000;
  const progress = Math.min(s.position_ms / duration, 1);
  const barW = 30;
  const filled = Math.round(progress * barW);
  const bar = chalk.green('█'.repeat(filled)) + chalk.gray('░'.repeat(barW - filled));
  const posStr = formatTime(s.position_ms);
  const durStr = s.current.duration_ms ? formatTime(duration) : '?:??';
  const pct = `${Math.round(progress * 100)}%`;

  // 队列计数
  const queueTag = s.queue_length > 0 ? chalk.gray(` 📋${s.queue_length}首待播`) : '';

  const lines = [
    `  ${icon}  ${title}`,
    `  ${artist}${album}`,
    `  ${bar}  ${posStr}/${durStr}  ${pct}${queueTag}`,
  ];

  // ANSI: 保存光标 → 跳到第1行 → 清屏 → 打印 → 恢复光标
  const output = '\x1b[s\x1b[1;1H\x1b[0J' + lines.join('\n') + '\x1b[u';
  process.stdout.write(output);
}

function clearBanner() {
  if (_visible) {
    process.stdout.write('\x1b[s\x1b[1;1H\x1b[0J\x1b[u');
    _visible = false;
  }
}

function formatTime(ms) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
