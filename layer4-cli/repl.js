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
    // 1) 调用 DeepSeek LLM 获取决策
    const { callLLM } = await import('../layer2-local-brain/deepseek.js');
    const { decision, mode, latency_ms } = await callLLM({ userInput });

    spinner.stop();

    // 2) 展示 DJ 播报 + TTS 语音
    if (decision.say) {
      printSay(decision.say);
      // 异步 TTS 播报（不阻塞后续音乐加载）
      speakAsync(decision.say);
    } else {
      console.log('');
    }

    // 3) 展示推荐理由
    if (decision.reason) {
      printReason(decision.reason);
    }

    // 4) 展示模式标签
    const modeTag = mode === 'rules'
      ? chalk.gray(`  [规则模式 · ${latency_ms}ms]`)
      : chalk.gray(`  [AI 推荐 · ${latency_ms}ms]`);
    console.log(modeTag);

    // 5) 解析歌曲 URL 并播放
    if (decision.play && decision.play.length > 0) {
      console.log(chalk.gray(`  ▶ 正在准备 ${decision.play.length} 首歌曲...`));

      const { getBestUrl } = await import('../layer1-external/music/netease.js');
      const tracks = [];

      for (const s of decision.play) {
        if (!s.song_id) continue;

        const urlResult = await getBestUrl(s.song_id);
        if (urlResult && urlResult.url) {
          tracks.push({
            song_id: s.song_id,
            title: s.title || '',
            artist: s.artist || '',
            url: urlResult.url,
            duration_ms: 240000,
            source: mode === 'llm' ? 'llm_recommend' : 'rules_fallback',
          });
        } else {
          logger.warn(`handleNL: no URL for ${s.song_id} (${s.title})`);
        }
      }

      if (tracks.length > 0) {
        const { play } = await import('../layer2-local-brain/player.js');
        printPlay(tracks.slice(0, 1));
        await play(tracks);
      } else {
        // 所有ID都是假ID（未登录时LLM幻觉）→ 用歌名+艺人搜真实歌曲
        console.log(chalk.gray('  🔍 正在搜索真实歌曲...'));
        const { search } = await import('../layer1-external/music/netease.js');
        const { play } = await import('../layer2-local-brain/player.js');

        for (const s of decision.play) {
          const q = s.artist ? `${s.artist} ${s.title || ''}` : (s.title || '');
          if (!q.trim()) continue;
          const results = await search(q, 2);
          if (results.length > 0) {
            printPlay([results[0]]);
            await play(results.map(r => ({
              song_id: r.song_id, title: r.title, artist: r.artist,
              duration_ms: r.duration_ms, source: 'user_command',
            })));
            break; // 搜到第一首就播
          }
        }
      }
    } else {
      // 没有歌曲推荐 — 基于蒸馏偏好搜索
      console.log(chalk.gray('  🔍 基于你的口味偏好搜索中...'));
      try {
        const { getTasteProfile } = await import('../layer1-external/distiller/engine.js');
        const profile = getTasteProfile();
        const topArtist = profile.top_artists?.[0];
        const query = topArtist ? topArtist.name : userInput;

        const { search } = await import('../layer1-external/music/netease.js');
        const results = await search(query, 3);
        if (results.length > 0) {
          const { play } = await import('../layer2-local-brain/player.js');
          await play(results.map(r => ({
            song_id: r.song_id, title: r.title, artist: r.artist,
            duration_ms: r.duration_ms, source: 'user_command',
          })));
        }
      } catch (fallbackErr) {
        logger.error('handleNL: fallback search failed', { error: fallbackErr.message });
      }
    }
  } catch (err) {
    spinner.fail(chalk.red(`处理失败: ${err.message}`));
    logger.error('handleNL: failed', { error: err.message });

    // 降级：直接搜索
    console.log(chalk.gray('  🔍 降级为直接搜索...'));
    try {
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
    } catch {
      console.log(chalk.red('  搜索服务暂时不可用'));
    }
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
