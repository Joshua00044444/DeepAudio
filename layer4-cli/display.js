/**
 * CLI 美化输出 — 终端电台风格
 *
 * 对应需求：CLI-005
 */

import chalk from 'chalk';

// ---------------------------------------------------------------------------
// DJ / Music output
// ---------------------------------------------------------------------------

/**
 * DJ 播报文本
 */
export function printSay(text) {
  console.log(`\n  ${chalk.yellow.bold('🎤 DeepAudio')}  ${chalk.white(text)}\n`);
}

/**
 * 播放决策（只显示当前切歌信息）
 */
export function printPlay(songs) {
  for (const s of songs) {
    console.log(`  ${chalk.green('▶')}  ${chalk.white(s.title)}  ${chalk.gray(`— ${s.artist}`)}`);
  }
}

/**
 * 推荐理由
 */
export function printReason(text) {
  console.log(`  ${chalk.gray('💡')}  ${chalk.dim(text)}`);
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

/**
 * 播放器状态
 */
export function printStatus(s) {
  console.log('');
  console.log(chalk.bold('  ⚙ 播放器状态'));
  console.log(`  状态    ${chalk.white(s.state)}`);
  if (s.current) {
    console.log(`  正在播  ${chalk.green(s.current.artist)} - ${chalk.green(s.current.title)}`);
    const pos = formatTime(s.position_ms);
    const dur = s.current.duration_ms ? formatTime(s.current.duration_ms) : '?:??';
    const pct = s.current.duration_ms
      ? ` (${Math.round(s.position_ms / s.current.duration_ms * 100)}%)`
      : '';
    console.log(`  进度    ${pos} / ${dur}${pct}`);
  } else {
    console.log(chalk.gray('  正在播  (无)'));
  }
  console.log(`  队列    ${s.queue_length} 首待播`);
  console.log('');
}

// ---------------------------------------------------------------------------
// Taste profile
// ---------------------------------------------------------------------------

export function printTaste(profile) {
  console.log('');
  console.log(chalk.bold('  🔬 品味蒸馏画像'));
  console.log(`  歌曲总数   ${chalk.cyan(profile.total_songs?.toLocaleString() || 0)}`);

  const genres = Object.entries(profile.genre_distribution || {})
    .sort(([, a], [, b]) => b - a).slice(0, 8);
  if (genres.length > 0) {
    const str = genres.map(([g, p]) => `${g} ${chalk.yellow((p * 100).toFixed(0) + '%')}`).join('  ');
    console.log(`  流派偏好   ${str}`);
  }

  const artists = (profile.top_artists || []).slice(0, 10);
  if (artists.length > 0) {
    const str = artists.map(a => `${a.name} ${chalk.gray(`x${a.count}`)}`).join('  ');
    console.log(`  Top 艺人   ${str}`);
  }

  const hourly = Object.entries(profile.hourly_preference || {}).slice(0, 5);
  if (hourly.length > 0) {
    const str = hourly.map(([h, moods]) => `${h}:00→${moods.slice(0, 3).join('/')}`).join('  ');
    console.log(`  时段偏好   ${chalk.blue(str)}`);
  }

  const clusters = (profile.mood_clusters || []).slice(0, 6);
  if (clusters.length > 0) {
    const str = clusters.map(c => `${c.mood} ${chalk.gray((c.weight * 100).toFixed(0) + '%')}`).join('  ');
    console.log(`  情感聚类   ${chalk.magenta(str)}`);
  }

  console.log(`  跳过率     ${((profile.skip_rate || 0) * 100).toFixed(0)}%`);
  console.log(`  新歌偏好   ${((profile.novelty_preference || 0) * 100).toFixed(0)}%`);
  console.log('');
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export function printError(msg) {
  console.log(chalk.red(`  ✖ ${msg}`));
}

export function printSuccess(msg) {
  console.log(chalk.green(`  ✔ ${msg}`));
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatTime(ms) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
