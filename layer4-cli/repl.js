/**
 * CLI REPL 主循环 — repl.js
 *
 * 基于 Node.js readline，提供交互式终端控制台。
 * 支持自然语言输入 → LLM 决策 → 播放 完整链路。
 *
 * 对应需求：CLI-001, CLI-002, CLI-003
 */

import { createInterface } from 'node:readline';
import { stdin, stdout } from 'node:process';
import chalk from 'chalk';
import logger from '../layer2-local-brain/logger.js';
import { route } from '../layer2-local-brain/router.js';
import { handleCommand } from './commands.js';
import { startBannerLoop, stopBannerLoop } from './banner.js';
import { printSay, printPlay, printReason } from './display.js';

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let _rl = null;
let _running = false;

// ---------------------------------------------------------------------------
// Public
// ---------------------------------------------------------------------------

export function startREPL() {
  if (_running) return;
  _running = true;

  _rl = createInterface({
    input: stdin,
    output: stdout,
    prompt: chalk.cyan('DeepAudio> '),
    terminal: true,
    historySize: 1000,
  });

  startBannerLoop();
  printWelcome();
  _rl.prompt();

  _rl.on('line', async (line) => {
    await handleLine(line.trim());
    if (_running) _rl.prompt();
  });

  _rl.on('SIGINT', () => {
    console.log(chalk.gray('\n按 Ctrl+D 或输入 exit 退出'));
  });

  _rl.on('close', () => {
    stopBannerLoop();
    console.log(chalk.gray('\n再见！电台已关闭。'));
    _running = false;
  });
}

export function stopREPL() {
  _running = false;
  if (_rl) { _rl.close(); _rl = null; }
}

// ---------------------------------------------------------------------------
// Line handler
// ---------------------------------------------------------------------------

async function handleLine(input) {
  if (!input) return;

  try {
    const cmd = route(input);

    switch (cmd.type) {
      case 'shortcut': {
        if (['exit', 'quit', 'q'].includes(cmd.action)) {
          stopBannerLoop();
          console.log(chalk.gray('再见！'));
          stopREPL();
          process.exit(0);
        }
        await handleCommand(cmd.action, cmd.payload);
        break;
      }

      case 'ncm': {
        await handleCommand('ncm:' + cmd.action, cmd.payload);
        break;
      }

      case 'nl': {
        await handleNaturalLanguage(cmd.payload);
        break;
      }

      default:
        break;
    }
  } catch (err) {
    logger.error('repl: error handling input', { error: err.message });
    console.log(chalk.red(`  错误: ${err.message}`));
  }
}

// ---------------------------------------------------------------------------
// Natural Language → LLM → Play
// ---------------------------------------------------------------------------

async function handleNaturalLanguage(userInput) {
  const ora = (await import('ora')).default;
  const spinner = ora({
    text: chalk.gray('正在理解你的意图...'),
    spinner: 'dots',
  }).start();

  try {
    // ★ v3.1: 使用统一 NL 处理模块（三层降级）
    const { handleNaturalLanguage: processNL } = await import('../layer2-local-brain/nl-handler.js');

    const result = await processNL(userInput, {
      onSay: (say) => {
        spinner.stop();
        printSay(say);
        // 异步 TTS
        speakAsync(say);
      },
      onTracks: (tracks, decision) => {
        // 展示推荐理由
        if (decision?.reason) {
          printReason(decision.reason);
        }
        // 展示模式
        const modeTag = result.mode === 'llm'
          ? chalk.gray(`  [AI 推荐 · ${result.latency_ms}ms]`)
          : result.mode === 'rules'
            ? chalk.gray(`  [规则模式 · ${result.latency_ms}ms]`)
            : chalk.gray(`  [搜索模式 · ${result.latency_ms}ms]`);
        console.log(modeTag);

        // 展示歌曲
        if (tracks.length > 0) {
          printPlay(tracks.slice(0, 1));
        }
      },
      onError: (err) => {
        spinner.fail(chalk.red(`处理失败: ${err.message}`));
      },
    });

    // 如果 onSay 没触发（无 LLM 决策），手动关闭 spinner
    if (!result.decision?.say) {
      spinner.stop();
    }

    // 降级：什么都没搜到时走直接搜索
    if (!result.success || result.tracks.length === 0) {
      spinner.stop();
      console.log(chalk.gray('  🔍 降级为直接搜索...'));
      const { search } = await import('../layer1-external/music/netease.js');
      const results = await search(userInput, 3);
      if (results.length > 0) {
        const { play } = await import('../layer2-local-brain/player.js');
        await play(results.map(r => ({
          song_id: r.song_id, title: r.title, artist: r.artist,
          duration_ms: r.duration_ms, source: 'user_command',
        })));
      } else {
        console.log(chalk.yellow(`  ⚠ 未找到 "${userInput}" 相关歌曲`));
      }
    }
  } catch (err) {
    spinner.fail(chalk.red(`处理失败: ${err.message}`));
    logger.error('handleNL: failed', { error: err.message });
    console.log(chalk.red('  搜索服务暂时不可用'));
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function printWelcome() {
  console.log('');
  console.log(`  ${chalk.bold.cyan('🎵  DeepAudio')}  ${chalk.gray('v1.0')}`);
  console.log(`  ${chalk.dim('个人 AI 电台 · 你的网易云数据就是我的教材')}`);
  console.log('');
  // 检查登录状态
  checkLoginAndGuide();
  console.log(`  ${chalk.white('play <歌名/艺人>')}  ${chalk.gray('搜索并播放（无需登录）')}`);
  console.log(`  ${chalk.dim('直接输入自然语言让 AI 推荐（登录后效果更好）')}`);
  console.log(`  ${chalk.white('help')}              ${chalk.gray('全部命令')}`);
  console.log('');
}

async function checkLoginAndGuide() {
  try {
    const { checkCookie } = await import('../layer1-external/ncm/account.js');
    const loggedIn = await checkCookie();
    if (!loggedIn) {
      console.log(`  ${chalk.yellow('⚠ 未登录网易云')} — ${chalk.cyan('输入 ncm:login 扫码登录')} 获取个性化推荐`);
      console.log(`  ${chalk.gray('  未登录也能 play <歌名> 直接搜索播放')}`);
      console.log('');
    }
  } catch { /* silent */ }
}

/**
 * 异步 TTS 播报（不阻塞后续流程）
 */
async function speakAsync(text) {
  try {
    const { speak } = await import('../layer2-local-brain/tts.js');
    const { playTTS } = await import('../layer2-local-brain/player.js');
    const path = await speak(text);
    if (path) {
      await playTTS(path);
    }
  } catch {
    // TTS 失败不影响主流程
  }
}
