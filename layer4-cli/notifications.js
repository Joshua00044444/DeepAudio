/**
 * 调度事件终端推送 — notifications.js
 *
 * 后台事件异步推送到 CLI 终端顶部，不打断用户输入。
 *
 * 对应需求：CLI-008
 */

import chalk from 'chalk';

// ---------------------------------------------------------------------------

/**
 * 向 CLI 推送一条通知
 */
export function push({ type, text, songs, title }) {
  process.stdout.write('\x1b[s'); // 保存光标

  process.stdout.write('\n');
  if (title) {
    const header = `┌─[${title}]`.padEnd(54, '─');
    process.stdout.write(chalk.bgCyan.black(` ${header}\n`));
  }

  switch (type) {
    case 'say':
      process.stdout.write(`  ${chalk.yellow('🎤')} ${text}\n`);
      break;
    case 'play':
      if (songs) {
        for (const s of songs) {
          process.stdout.write(`  ${chalk.white('▶')} ${s.artist} - ${s.title}\n`);
        }
      }
      break;
    case 'info':
      process.stdout.write(`  ${chalk.blue('ℹ')} ${text}\n`);
      break;
    case 'error':
      process.stdout.write(`  ${chalk.red('✖')} ${text}\n`);
      break;
  }

  if (title) {
    process.stdout.write(`  ${chalk.gray('─'.repeat(50))}\n`);
  }
  process.stdout.write('\n');

  process.stdout.write('\x1b[u'); // 恢复光标
  process.stdout.write('DeepAudio> ');
}

/**
 * 推送调度事件
 */
export function pushSchedulerEvent(action, data = {}) {
  switch (action) {
    case 'morning_plan':
      push({
        type: 'say',
        title: '☀ 早安规划',
        text: data.say || `早上好！今天是 ${new Date().toLocaleDateString('zh-CN')}`,
      });
      break;

    case 'morning_brief':
      push({
        type: 'say',
        title: '🌅 早间播报',
        text: data.say || '早上好！',
      });
      if (data.weather) {
        push({ type: 'info', text: `天气: ${data.weather}` });
      }
      break;

    case 'mood_check':
      push({
        type: 'info',
        title: '🎭 情绪检查',
        text: data.say || '检测到你可能想换换风格～',
      });
      break;

    case 'alarm':
      push({
        type: 'say',
        title: '⏰ 提醒',
        text: data.message || '时间到了！',
      });
      break;

    default:
      push({ type: 'info', text: `${action}: ${JSON.stringify(data)}` });
  }
}
