/**
 * CLI 快捷命令分发 — commands.js
 *
 * 处理所有快捷命令（skip/pause/status/taste/history/config 等）。
 *
 * 对应需求：CLI-003, CLI-006, CLI-007
 */

import chalk from 'chalk';
import logger from '../layer2-local-brain/logger.js';
import { getHistory } from '../layer2-local-brain/player.js';
import { getTasteProfile, profileToContextText } from '../layer1-external/distiller/engine.js';
import { printSay, printPlay, printStatus as displayStatus, printTaste } from './display.js';

// ---------------------------------------------------------------------------
// Command handler table
// ---------------------------------------------------------------------------

/**
 * @typedef {(payload: string) => Promise<void>} CommandHandler
 */

/** @type {Record<string, CommandHandler>} */
const COMMANDS = {
  play:    cmdPlay,
  skip:    cmdSkip,
  like:    cmdLike,
  dislike: cmdDislike,
  pause:   cmdPause,
  resume:  cmdResume,
  status:  cmdStatus,
  taste:   cmdTaste,
  history: cmdHistory,
  config:  cmdConfig,
  help:    cmdHelp,

  // ncm: 子命令
  'ncm:login':  cmdNcmLogin,
  'ncm:sync':   cmdNcmSync,
  'ncm:search': cmdNcmSearch,
  'ncm:play':   cmdNcmPlay,
};

// ---------------------------------------------------------------------------
// Public dispatcher
// ---------------------------------------------------------------------------

/**
 * 执行快捷命令
 * @param {string} action - 命令名
 * @param {string} payload - 命令参数
 */
export async function handleCommand(action, payload) {
  const handler = COMMANDS[action];
  if (handler) {
    await handler(payload);
  } else {
    console.log(chalk.yellow(`  未知命令: ${action}，输入 help 查看可用命令`));
  }
}

// ---------------------------------------------------------------------------
// Command implementations
// ---------------------------------------------------------------------------

async function cmdPlay(payload) {
  if (!payload) {
    console.log(chalk.yellow('  用法: play <歌曲名/艺人/风格>'));
    return;
  }

  console.log(chalk.gray(`  🔍 搜索: "${payload}"...`));

  const { search } = await import('../layer1-external/music/netease.js');
  const results = await search(payload, 8);

  if (results.length === 0) {
    console.log(chalk.yellow(`  ⚠ 未找到 "${payload}" 相关歌曲`));
    return;
  }

  // 展示搜索结果
  console.log('');
  console.log(chalk.bold(`  🔍 "${payload}" 搜索结果:`));
  for (let i = 0; i < Math.min(results.length, 8); i++) {
    const r = results[i];
    const dur = r.duration_ms ? ` ${formatDuration(r.duration_ms)}` : '';
    console.log(chalk.gray(`  ${i + 1}. `) + `${r.artist} - ${chalk.white(r.title)}` + chalk.gray(dur));
  }
  console.log('');

  // 只有 1 个结果直接播，多个默认播第 1 首
  const pick = results[0];
  console.log(chalk.gray(`  ▶ 正在播放: ${pick.artist} - ${pick.title}`));
  console.log(chalk.gray(`    提示: 输入 skip 跳过，like/dislike 标记`));

  const { play } = await import('../layer2-local-brain/player.js');

  // 将所有搜索结果加入队列
  play(results.map(r => ({
    song_id: r.song_id,
    title: r.title,
    artist: r.artist,
    album: r.album,
    duration_ms: r.duration_ms,
    source: 'user_command',
  })));
}

async function cmdSkip(_payload) {
  const { skip } = await import('../layer2-local-brain/player.js');
  skip('manual');
  console.log(chalk.gray('  ⏭ 已跳过'));
}

async function cmdLike(_payload) {
  const { feedback } = await import('../layer2-local-brain/player.js');
  await feedback(1);
  console.log(chalk.red('  ❤ 已标记喜欢'));
}

async function cmdDislike(_payload) {
  const { feedback } = await import('../layer2-local-brain/player.js');
  await feedback(-1);
  console.log(chalk.gray('  ✗ 已跳过（不喜欢）'));
}

async function cmdPause(_payload) {
  const { pause } = await import('../layer2-local-brain/player.js');
  pause();
  console.log(chalk.gray('  ⏸ 已暂停（注：由系统播放器播放，暂停仅记录状态）'));
}

async function cmdResume(_payload) {
  const { resume } = await import('../layer2-local-brain/player.js');
  resume();
  console.log(chalk.gray('  ▶ 继续播放'));
}

async function cmdStatus(_payload) {
  const { getStatus: getPlayerStatus } = await import('../layer2-local-brain/player.js');
  const s = getPlayerStatus();
  displayStatus(s);
}

async function cmdTaste(payload) {
  const profile = getTasteProfile();

  if (payload === 'detail' || payload === 'full') {
    console.log(chalk.bold('\n📊 完整蒸馏画像:'));
    console.log(JSON.stringify(profile, null, 2));
    return;
  }

  if (profile.total_songs === 0) {
    console.log(chalk.yellow('\n  ⚠ 暂无蒸馏数据。请先执行 ncm:sync 同步网易云数据。'));
    return;
  }

  printTaste(profile);
}

async function cmdHistory(payload) {
  const limit = parseInt(payload, 10) || 10;
  const history = getHistory(limit);

  if (history.length === 0) {
    console.log(chalk.gray('  暂无播放记录'));
    return;
  }

  console.log(chalk.bold(`\n📜 最近 ${history.length} 首播放:`));
  for (const r of history) {
    const time = new Date(r.started_at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    const skipMarker = r.skip_reason ? chalk.red(' ⏭') : '';
    const likeMarker = r.user_liked === 1 ? chalk.red(' ❤') : '';
    console.log(`  ${chalk.gray(time)}  ${r.artist} - ${r.title}${skipMarker}${likeMarker}`);
  }
  console.log('');
}

async function cmdConfig(_payload) {
  console.log(chalk.bold('\n⚙ 配置向导:'));
  console.log(chalk.gray('  编辑 config/secrets.json 修改 API Key'));
  console.log(chalk.gray('  编辑 layer1-external/user/routines.md 修改作息'));
  console.log(chalk.gray('  编辑 layer1-external/user/mood-rules.md 修改心情规则'));
  console.log('');
  console.log(chalk.gray('  交互式配置将在后续版本中通过 inquirer 实现'));
}

async function cmdHelp(_payload) {
  console.log('');
  console.log(chalk.bold.cyan('  DeepAudio 命令列表'));
  console.log('');
  console.log(`  ${chalk.white('play <输入>')}   播放指定歌曲/艺人/风格`);
  console.log(`  ${chalk.white('skip')}          跳过当前歌曲`);
  console.log(`  ${chalk.white('like')}          标记喜欢`);
  console.log(`  ${chalk.white('dislike')}       标记不喜欢并跳过`);
  console.log(`  ${chalk.white('pause/resume')}  暂停/继续`);
  console.log(`  ${chalk.white('status')}        查看当前状态`);
  console.log(`  ${chalk.white('taste')}         查看蒸馏画像`);
  console.log(`  ${chalk.white('history [N]')}   最近播放记录`);
  console.log(`  ${chalk.white('config')}        查看配置指引`);
  console.log(`  ${chalk.white('help')}          显示此帮助`);
  console.log(`  ${chalk.white('exit / q')}      退出`);
  console.log('');
  console.log(`  ${chalk.gray('ncm:login')}      重新登录网易云`);
  console.log(`  ${chalk.gray('ncm:sync')}       手动触发数据同步+蒸馏`);
  console.log(`  ${chalk.gray('ncm:search <词>')} 搜索歌曲（显示ID）`);
  console.log(`  ${chalk.gray('ncm:play <id>')}  按ID直接播放`);
  console.log('');
  console.log(chalk.gray('  直接输入自然语言也可以（例如: "来点适合下雨天写的代码的 Lo-Fi"）'));
  console.log('');
}

async function cmdNcmLogin(_payload) {
  const { default: inquirer } = await import('inquirer');

  console.log(chalk.bold('\n🔐 网易云登录:'));
  console.log('');

  const { method } = await inquirer.prompt([{
    type: 'list',
    name: 'method',
    message: '请选择登录方式:',
    choices: [
      { name: '手机号 + 密码', value: 'phone' },
      { name: '邮箱 + 密码',   value: 'email' },
      { name: '二维码扫码',    value: 'qr' },
    ],
  }]);

  try {
    const { loginByPhone, loginByEmail, loginByQR } = await import('../layer1-external/ncm/account.js');

    if (method === 'phone') {
      const answers = await inquirer.prompt([
        { type: 'input', name: 'phone', message: '手机号:', validate: v => /^\d{11}$/.test(v) ? true : '请输入11位手机号' },
        { type: 'password', name: 'password', message: '密码:', mask: '*', validate: v => v.length > 0 ? true : '密码不能为空' },
      ]);
      console.log(chalk.gray('\n  正在登录...'));
      const result = await loginByPhone(answers.phone, answers.password);
      console.log(chalk.green(`\n✅ 登录成功！欢迎 ${result.nickname} (ID: ${result.userId})`));
      console.log(chalk.gray('  提示: 输入 ncm:sync 同步你的数据'));
    } else if (method === 'email') {
      const answers = await inquirer.prompt([
        { type: 'input', name: 'email', message: '邮箱:', validate: v => v.includes('@') ? true : '请输入有效邮箱' },
        { type: 'password', name: 'password', message: '密码:', mask: '*', validate: v => v.length > 0 ? true : '密码不能为空' },
      ]);
      console.log(chalk.gray('\n  正在登录...'));
      const result = await loginByEmail(answers.email, answers.password);
      console.log(chalk.green(`\n✅ 登录成功！欢迎 ${result.nickname} (ID: ${result.userId})`));
      console.log(chalk.gray('  提示: 输入 ncm:sync 同步你的数据'));
    } else if (method === 'qr') {
      const { waitForScan } = await loginByQR();
      console.log(chalk.cyan('\n📱 请打开网易云音乐 App 扫描二维码'));
      console.log(chalk.gray('  (二维码图片在浏览器中显示，如未自动打开请查看终端输出)'));
      console.log(chalk.gray('  等待扫码中...'));
      try {
        const result = await waitForScan();
        console.log(chalk.green(`\n✅ 扫码成功！欢迎 ${result.nickname || '用户'} (ID: ${result.userId || '未知'})`));
        console.log(chalk.gray('  提示: 输入 ncm:sync 同步你的数据'));
      } catch (e) {
        console.log(chalk.red(`\n❌ 扫码失败: ${e.message}`));
      }
    }
  } catch (e) {
    console.log(chalk.red(`\n❌ 登录失败: ${e.message}`));
    logger.error('cmdNcmLogin: failed', { error: e.message });
  }
}

async function cmdNcmSync(_payload) {
  const spinner = (await import('ora')).default;
  const spin = spinner('正在同步网易云数据...').start();

  try {
    const { syncAll } = await import('../layer1-external/ncm/user-data.js');
    const result = await syncAll();

    spin.succeed(chalk.green('数据同步完成！'));
    console.log('');
    console.log(chalk.bold('📊 同步结果:'));
    console.log(`  ❤ 收藏歌曲: ${chalk.cyan(result.liked.toLocaleString())} 首`);
    console.log(`  📋 歌单:     ${chalk.cyan(result.playlist_count)} 个 (${result.playlist_songs.toLocaleString()} 首)`);
    console.log(`  🕐 听歌历史: ${chalk.cyan(result.history.toLocaleString())} 首`);
    console.log('');
    console.log(chalk.gray('  💡 输入 taste 查看蒸馏画像'));
  } catch (e) {
    spin.fail(chalk.red(`同步失败: ${e.message}`));
    logger.error('cmdNcmSync: failed', { error: e.message });

    if (e.message.includes('Not logged in') || e.message.includes('cookie')) {
      console.log(chalk.yellow('  请先执行 ncm:login 登录网易云账号'));
    }
  }
}

async function cmdNcmSearch(payload) {
  if (!payload) {
    console.log(chalk.yellow('  用法: ncm:search <关键词>'));
    return;
  }

  console.log(chalk.gray(`  🔍 网易云搜索: "${payload}"...`));

  const { search } = await import('../layer1-external/music/netease.js');
  const results = await search(payload, 15);

  if (results.length === 0) {
    console.log(chalk.yellow(`  ⚠ 未找到 "${payload}"`));
    return;
  }

  console.log(chalk.bold(`\n  🔍 网易云搜索结果 (${results.length} 条):`));
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const dur = r.duration_ms ? ` ${formatDuration(r.duration_ms)}` : '';
    const alias = r.alias ? chalk.gray(` (${r.alias})`) : '';
    console.log(
      chalk.gray(`  ${String(i + 1).padStart(2)}. `) +
      chalk.white(r.title) + alias +
      chalk.gray(`  — ${r.artist}`) +
      chalk.gray(dur) +
      chalk.gray(`  [id:${r.song_id}]`)
    );
  }
  console.log('');
  console.log(chalk.gray('  使用 ncm:play <song_id> 播放指定歌曲'));
}

async function cmdNcmPlay(payload) {
  if (!payload) {
    console.log(chalk.yellow('  用法: ncm:play <song_id>'));
    return;
  }

  const songId = payload.trim();

  console.log(chalk.gray(`  🔍 获取歌曲详情 (id: ${songId})...`));

  const { getSongDetail, getBestUrl } = await import('../layer1-external/music/netease.js');
  const details = await getSongDetail([songId]);

  if (!details || details.length === 0) {
    console.log(chalk.yellow(`  ⚠ 未找到歌曲 id=${songId}`));
    return;
  }

  const s = details[0];
  const track = {
    song_id: String(s.id),
    title: s.name || '',
    artist: (s.ar || []).map(a => a.name).join('/'),
    album: s.al?.name || '',
    duration_ms: s.dt || 0,
    source: 'user_command',
  };

  console.log(chalk.gray(`  ▶ 正在获取播放直链...`));
  const urlResult = await getBestUrl(track.song_id);

  if (!urlResult || !urlResult.url) {
    console.log(chalk.red(`  ✖ 无法获取播放直链（可能无版权或需会员）`));
    return;
  }

  track.url = urlResult.url;

  console.log(chalk.white(`\n  ▶ ${track.artist} - ${track.title}`));
  console.log(chalk.gray(`     音质: ${urlResult.br / 1000}kbps | ID: ${track.song_id}`));

  const { play } = await import('../layer2-local-brain/player.js');
  play(track);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatDuration(ms) {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, '0')}`;
}
