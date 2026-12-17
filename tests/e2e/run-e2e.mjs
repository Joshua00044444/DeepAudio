/**
 * DeepAudio 可重复 E2E 浏览器回归脚本
 *
 * 运行：npm run test:e2e
 * 前置：已登录过的本地 state.db（测试结束会自动恢复备份）
 * 说明：自动启动本地服务、备份/恢复 state.db、使用系统 Chrome/Edge（puppeteer-core）
 *       执行真实页面点击测试并保存截图证据到 tests/e2e/artifacts/
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const PORT = 21370;
const BASE = `http://localhost:${PORT}`;
const DB_PATH = path.join(ROOT, 'layer2-local-brain/state.db');
const ARTIFACTS = path.join(__dirname, 'artifacts');
let SHOT_DIR = ARTIFACTS;

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('未找到 Chrome/Edge，可通过 CHROME_PATH 环境变量指定浏览器路径');
}

async function waitForServer(timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await fetch(`${BASE}/api/status`);
      if (r.ok) return;
    } catch { /* retry */ }
    await sleep(300);
  }
  throw new Error('服务启动超时');
}

async function waitForSyncDone(since = 0, timeoutMs = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const s = await (await fetch(`${BASE}/api/sync/status`)).json();
      if (s.status === 'done' && !s.isSyncing && Number(s.lastSyncAt || 0) >= since) return s;
      if (s.status === 'error') throw new Error(`启动同步失败: ${s.errorMessage || 'unknown'}`);
    } catch (e) {
      if (String(e.message).includes('启动同步失败')) throw e;
    }
    await sleep(500);
  }
  throw new Error('等待启动自动同步超时');
}

/** 生成静音 WAV（16kHz 16-bit mono） */
function makeSilentWav(filePath, seconds = 2, sampleRate = 16000) {
  const numSamples = Math.floor(seconds * sampleRate);
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + dataSize, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24); buf.writeUInt32LE(sampleRate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(dataSize, 40);
  fs.writeFileSync(filePath, buf);
}

/** 从 WAV buffer 计算时长（毫秒），无法解析时返回 2000 */
function wavDurationMs(buf) {
  try {
    if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF') return 2000;
    let off = 12;
    let byteRate = 0;
    while (off + 8 <= buf.length) {
      const id = buf.toString('ascii', off, off + 4);
      const size = buf.readUInt32LE(off + 4);
      if (id === 'fmt ') byteRate = buf.readUInt32LE(off + 8 + 8);
      if (id === 'data') {
        // 部分流式 WAV 的 data size 为 0xFFFFFFFF 占位符，用实际剩余字节数计算时长
        const actualSize = (size === 0xFFFFFFFF || size > buf.length - (off + 8)) ? buf.length - (off + 8) : size;
        return Math.round((actualSize / (byteRate || 32000)) * 1000);
      }
      off += 8 + size + (size % 2);
    }
  } catch { /* ignore */ }
  return 2000;
}

const results = [];
async function runCase(id, name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ id, name, pass: true, ms: Date.now() - t0, detail: detail ?? '' });
    console.log(`  ✓ ${id} ${name}${detail ? ' — ' + detail : ''}`);
  } catch (e) {
    results.push({ id, name, pass: false, ms: Date.now() - t0, detail: e.message });
    console.log(`  ✗ ${id} ${name} — ${e.message}`);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function launchBrowser({ chrome, args = [] } = {}) {
  return puppeteer.launch({
    executablePath: chrome,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required', '--window-size=1280,900', ...args],
  });
}

async function openPage(browser, { grantMic = false } = {}) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  if (grantMic && browser.defaultBrowserContext()?.overridePermissions) {
    await browser.defaultBrowserContext().overridePermissions(BASE, ['microphone']);
  }
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()} @ ${m.location()?.url || ''}`); });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  // 等初始化 /api/user/info 完成并进入主界面（避免在登录遮罩仍覆盖时点击底栏）
  await page.waitForFunction(() => !document.querySelector('#app').classList.contains('hidden') && document.querySelector('#chat-messages')?.innerText.includes('欢迎回来'), { timeout: 15000 }).catch(async () => {
    await page.waitForFunction(() => !document.querySelector('#app').classList.contains('hidden'), { timeout: 5000 }).catch(() => {});
  });
  await sleep(300);
  return { page, errors };
}

async function shot(page, name) {
  const file = path.join(SHOT_DIR, name);
  await page.screenshot({ path: file });
  return file;
}

async function sendText(page, text) {
  await page.evaluate((t) => {
    const input = document.querySelector('#user-input');
    input.value = t;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#btn-send').click();
  }, text);
}

async function waitPage(page, fn, timeout = 15000, desc = 'condition', arg = undefined) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try {
      if (await page.evaluate(fn, arg)) return true;
    } catch { /* retry */ }
    await sleep(200);
  }
  throw new Error(`等待超时: ${desc}`);
}

const chatText = (page) => page.evaluate(() => document.querySelector('#chat-messages')?.innerText || '');

async function waitTtsIdle(page, timeout = 20000) {
  await waitPage(page, () => typeof _ttsPending !== 'undefined' && _ttsPending === false && _ttsAudio === null && _ttsResumeMusic === false && _ttsPrevVolume === null, timeout, 'TTS idle');
  await sleep(200);
}

// ---------------------------------------------------------------------------
// 主流程（真实点击）
// ---------------------------------------------------------------------------
async function runMainFlow(browser, artifacts) {
  const { page, errors } = await openPage(browser);
  const downloadDir = path.join(artifacts, 'downloads');
  fs.mkdirSync(downloadDir, { recursive: true });

  // E2E-01 启动恢复 + 同步状态兜底展示（页面晚于启动同步连接）
  await runCase('E2E-01', '启动恢复会话并展示同步状态（连接时序兜底）', async () => {
    await waitPage(page, () => document.querySelector('#chat-messages')?.innerText.includes('欢迎回来'), 8000, '欢迎语');
    const state = await page.evaluate(() => ({
      overlayHidden: document.querySelector('#login-overlay').classList.contains('hidden'),
      appHidden: document.querySelector('#app').classList.contains('hidden'),
      chat: document.querySelector('#chat-messages').innerText,
      exportDisplay: getComputedStyle(document.querySelector('#btn-export')).display,
    }));
    assert(state.overlayHidden && !state.appHidden, '应用未自动登录进入');
    assert(state.chat.includes('3,279'), '欢迎语缺少缓存数量');
    assert(state.chat.includes('网易云数据已同步') || state.chat.includes('正在同步网易云最新数据'), '缺少初始化同步状态展示');
    assert(state.exportDisplay !== 'none', '导出按钮未显示');
    await shot(page, '01-startup-sync.png');
    return '会话恢复 + 缓存 3,279 + 初始化同步状态可见';
  });

  // E2E-02 手动同步单条/无蒸馏
  await runCase('E2E-02', '手动同步只展示一次完成消息且无蒸馏文案', async () => {
    const before = await chatText(page);
    const beforeCount = (before.match(/同步完成: 新增/g) || []).length;
    await page.click('#btn-sync');
    await waitPage(page, (b) => ((document.querySelector('#chat-messages').innerText.match(/同步完成: 新增/g) || []).length) > (b || 0), 20000, '同步完成', beforeCount);
    await sleep(500);
    const after = await chatText(page);
    const afterCount = (after.match(/同步完成: 新增/g) || []).length;
    assert(afterCount - beforeCount === 1, `同步完成消息应只新增 1 条，实际 ${afterCount - beforeCount}`);
    assert(!after.includes('蒸馏'), '仍出现蒸馏文案');
    return '新增 1 条同步完成，无蒸馏';
  });

  // E2E-03 开关
  await runCase('E2E-03', '电台连播/TTS 开关可点击并持久化', async () => {
    const r = await page.evaluate(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const radio = document.querySelector('#btn-radio-continue');
      const tts = document.querySelector('#btn-tts-toggle');
      const r0 = localStorage.getItem('da_radio_continue');
      radio.click(); await sleep(100); const r1 = localStorage.getItem('da_radio_continue');
      radio.click(); await sleep(100); const r2 = localStorage.getItem('da_radio_continue');
      const t0 = localStorage.getItem('da_tts_enabled');
      tts.click(); await sleep(100); const t1 = localStorage.getItem('da_tts_enabled');
      tts.click(); await sleep(100); const t2 = localStorage.getItem('da_tts_enabled');
      return { r0, r1, r2, t0, t1, t2 };
    });
    assert(r.r1 !== r.r0 && r.r1 === '0', '连播开关关闭未持久化');
    assert(r.r2 === r.r0 || r.r2 === '1', '连播开关恢复失败');
    assert(r.t1 === '0' && r.t2 !== '0', 'TTS 开关切换失败');
    return `radio ${r.r0}→${r.r1}→${r.r2}, tts ${r.t0}→${r.t1}→${r.t2}`;
  });

  let tracks = [];
  // E2E-04 AI 推荐
  await runCase('E2E-04', 'AI 推荐返回 3 张完整卡片（来源/理由/赏析/♡/▶/播放全部/提示）', async () => {
    await page.click('#user-input');
    await page.type('#user-input', '来点适合下雨天放松的歌');
    await page.click('#btn-send');
    await waitPage(page, () => document.querySelectorAll('.appreciation-card').length >= 3, 30000, '推荐卡片');
    await waitTtsIdle(page, 25000);
    tracks = await page.evaluate(() => [...document.querySelectorAll('.appreciation-card')].map(c => ({
      title: c.querySelector('.appreciation-title')?.textContent.trim(),
      songTitle: c.querySelector('.appreciation-title')?.textContent.split('—').pop().trim(),
      source: c.querySelector('.appreciation-source')?.textContent.trim(),
      hasReason: !!c.querySelector('.appreciation-reason'),
      hasIntro: !!c.querySelector('.appreciation-text'),
      hasLike: !!c.querySelector('.appreciation-like-btn'),
      hasPlay: !!c.querySelector('.appreciation-play-btn'),
    })));
    assert(tracks.length === 3, `应有 3 张卡片，实际 ${tracks.length}`);
    assert(tracks.every(t => t.source && t.hasReason && t.hasIntro && t.hasLike && t.hasPlay), '卡片字段不完整');
    const extra = await page.evaluate(() => ({
      reason: !!document.querySelector('.reason-bubble'),
      playAll: !!document.querySelector('.play-all-rec-btn'),
      hint: document.querySelector('#chat-messages').innerText.includes('播放第 1 首'),
    }));
    assert(extra.reason && extra.playAll && extra.hint, '缺少推荐理由/播放全部/语音提示');
    await shot(page, '02-recommendation.png');
    return `3 首: ${tracks.map(t => t.source).join('/')}`;
  });

  // E2E-05 卡片 ♡
  await runCase('E2E-05', '推荐卡片 ♡ 喜欢/取消喜欢', async () => {
    await page.click('.appreciation-like-btn');
    await waitPage(page, () => document.querySelector('.appreciation-like-btn')?.textContent.trim() === '♥', 5000, '点赞状态');
    await page.click('.appreciation-like-btn');
    await waitPage(page, () => document.querySelector('.appreciation-like-btn')?.textContent.trim() === '♡', 5000, '取消喜欢');
    assert((await chatText(page)).includes('已取消喜欢'), '缺少取消喜欢提示');
    return '♥↔♡ 切换 + 消息提示正常';
  });

  // E2E-06 单曲播放去重
  await runCase('E2E-06', '卡片单曲 ▶ 播放且歌曲消息只出现 1 次', async () => {
    const before = await page.evaluate(() => document.querySelectorAll('.msg.song').length);
    await page.click('.appreciation-play-btn');
    await waitPage(page, (t) => document.querySelector('#track-title').textContent.includes(t), 15000, 'Now Playing', tracks[0].songTitle);
    await waitPage(page, (b) => document.querySelectorAll('.msg.song').length === (b || 0) + 1, 10000, '歌曲消息 +1', before);
    await waitPage(page, () => typeof audioPlayer !== 'undefined' && !audioPlayer.paused, 10000, '音频播放');
    const now = await page.evaluate(() => document.querySelector('#track-title').textContent.trim());
    assert(now.includes(tracks[0].songTitle), `Now Playing 不匹配: ${now} vs ${tracks[0].songTitle}`);
    await shot(page, '03-playing.png');
    return `播放 ${now}，歌曲消息仅 +1`;
  });

  // E2E-07 文字点播指令
  await runCase('E2E-07', '点播/暂停/继续/下一首/越界提示', async () => {
    const second = tracks[1].songTitle;
    const beforeLines = await page.evaluate(() => document.querySelectorAll('.msg.song').length);
    await sendText(page, '播放第二首');
    await waitPage(page, (t) => document.querySelector('#track-title').textContent.includes(t), 12000, '播放第二首', second);
    await waitPage(page, (b) => document.querySelectorAll('.msg.song').length === (b || 0) + 1, 10000, '第二首消息 +1', beforeLines);
    await waitPage(page, () => !audioPlayer.paused, 8000, '播放中');
    await sendText(page, '暂停');
    await waitPage(page, () => audioPlayer.paused === true, 5000, '暂停');
    await sendText(page, '继续');
    await waitPage(page, () => audioPlayer.paused === false, 5000, '继续');
    const beforeSkip = await page.evaluate(() => document.querySelector('#track-title').textContent);
    await sendText(page, '下一首');
    await waitPage(page, (b) => document.querySelector('#track-title').textContent !== b, 5000, '下一首', beforeSkip);
    await sendText(page, '播放第九首');
    await waitPage(page, () => document.querySelector('#chat-messages').innerText.includes('当前推荐只有 3 首，没有第 9 首'), 4000, '越界提示');
    return '播放第二首/暂停/继续/下一首/越界提示均通过';
  });

  // E2E-08 播放全部 + 队列面板
  await runCase('E2E-08', '播放全部入队 + 队列面板展示', async () => {
    await page.click('.play-all-rec-btn');
    await waitPage(page, () => document.querySelector('#chat-messages').innerText.includes('已加入播放队列'), 20000, '播放全部入队');
    await waitPage(page, () => Number(document.querySelector('#queue-badge').textContent) >= 1, 8000, '队列数量');
    await page.click('#queue-badge');
    await waitPage(page, () => !document.querySelector('#queue-panel').classList.contains('hidden'), 3000, '队列面板');
    await waitPage(page, () => document.querySelectorAll('#queue-panel-list .queue-item').length >= 1, 5000, '队列项');
    const items = await page.evaluate(() => document.querySelectorAll('#queue-panel-list .queue-item').length);
    const badge = await page.evaluate(() => document.querySelector('#queue-badge').textContent);
    await shot(page, '04-queue-panel.png');
    await page.click('#queue-panel-close');
    return `队列 badge=${badge}, 面板项=${items}`;
  });

  // E2E-09 TTS ducking
  await runCase('E2E-09', 'TTS 播报使用音量 ducking，播报后音乐不暂停且音量恢复', async () => {
    await waitPage(page, () => !audioPlayer.paused, 8000, '音乐播放中');
    await waitTtsIdle(page, 15000);
    const r = await page.evaluate(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const v0 = audioPlayer.volume;
      speakReply('这是一条测试语音播报');
      let ttsSeen = false;
      const t0 = Date.now();
      while (Date.now() - t0 < 8000) {
        if (typeof _ttsAudio !== 'undefined' && _ttsAudio) { ttsSeen = true; break; }
        await sleep(100);
      }
      await sleep(500);
      const during = { paused: audioPlayer.paused, vol: audioPlayer.volume, tts: !!_ttsAudio };
      const t1 = Date.now();
      while (Date.now() - t1 < 15000) {
        if (!_ttsAudio && !_ttsResumeMusic && _ttsPrevVolume === null) break;
        await sleep(150);
      }
      await sleep(300);
      const after = { paused: audioPlayer.paused, vol: audioPlayer.volume, resume: _ttsResumeMusic };
      return { v0, ttsSeen, during, after };
    });
    assert(r.ttsSeen, 'TTS 未启动');
    assert(r.during.tts && !r.during.paused && r.during.vol <= 0.16, `TTS 播报期间音乐应继续播放且降音: ${JSON.stringify(r.during)}`);
    assert(!r.after.paused && Math.abs(r.after.vol - r.v0) < 0.02, `播报后音乐应继续且恢复音量: ${JSON.stringify(r.after)}`);
    return `v0=${r.v0.toFixed(2)} during=${r.during.vol.toFixed(2)} after=${r.after.vol.toFixed(2)}`;
  });

  // E2E-10 换一批
  await runCase('E2E-10', '“换一批”生成新一批推荐并自动播放', async () => {
    const beforeCards = await page.evaluate(() => document.querySelectorAll('.appreciation-card').length);
    await sendText(page, '换一批');
    await waitPage(page, (b) => document.querySelectorAll('.appreciation-card').length > (b || 0), 30000, '新一批卡片', beforeCards);
    await waitTtsIdle(page, 25000);
    await waitPage(page, () => !audioPlayer.paused, 8000, '新一批播放');
    const afterCards = await page.evaluate(() => document.querySelectorAll('.appreciation-card').length);
    assert(afterCards > beforeCards, '换一批未增加卡片');
    return `卡片 ${beforeCards} → ${afterCards}`;
  });

  // E2E-11 今日推荐
  await runCase('E2E-11', '歌曲库“今日推荐”面板展示歌曲与歌单', async () => {
    await page.click('.tab-btn[data-tab="songs"]');
    await page.select('#song-filter', 'daily');
    await waitPage(page, () => document.querySelectorAll('#songs-list .list-item').length > 2, 8000, '今日推荐列表');
    const r = await page.evaluate(() => ({
      count: document.querySelector('#songs-count').textContent,
      items: document.querySelectorAll('#songs-list .list-item').length,
      first: document.querySelector('#songs-list .list-item .list-item-title')?.textContent,
    }));
    assert(r.count.includes('今日推荐') && r.first === '今日网易云推荐歌单', `今日推荐面板异常: ${JSON.stringify(r)}`);
    await shot(page, '05-daily.png');
    return `${r.count}，${r.items} 项`;
  });

  // E2E-12 搜索
  await runCase('E2E-12', '搜索“周杰伦”并点击结果播放', async () => {
    await page.click('#search-input');
    await page.type('#search-input', '周杰伦');
    await waitPage(page, () => document.querySelectorAll('#search-results .sr-item').length > 0, 8000, '搜索结果');
    const first = await page.evaluate(() => document.querySelector('#search-results .sr-title').textContent);
    await page.click('#search-results .sr-action-btn');
    await waitPage(page, (t) => document.querySelector('#track-title').textContent.includes(t), 12000, '搜索播放', first);
    await waitPage(page, () => !document.querySelector('#search-results').classList.contains('show'), 4000, '搜索关闭');
    await waitPage(page, () => !audioPlayer.paused, 8000, '搜索播放中');
    assert((await chatText(page)).includes(`- ${first}`), '缺少搜索歌曲播放消息');
    return `首条《${first}》播放成功`;
  });

  // E2E-13 音量/进度
  await runCase('E2E-13', '音量滑块持久化 + 进度条点击 seek', async () => {
    const r = await page.evaluate(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const vol = document.querySelector('#volume-slider');
      vol.value = '35';
      vol.dispatchEvent(new Event('input', { bubbles: true }));
      const volOk = Math.abs(audioPlayer.volume - 0.35) < 0.01 && localStorage.getItem('da_volume') === '0.35';
      const bar = document.querySelector('#progress-bar-bg');
      const rect = bar.getBoundingClientRect();
      bar.dispatchEvent(new MouseEvent('click', { clientX: rect.left + rect.width * 0.4, clientY: rect.top + 5, bubbles: true }));
      await sleep(300);
      const seekOk = audioPlayer.duration > 0 && Math.abs(audioPlayer.currentTime / audioPlayer.duration - 0.4) < 0.15;
      return { volOk, seekOk, volume: audioPlayer.volume, ratio: audioPlayer.duration ? audioPlayer.currentTime / audioPlayer.duration : 0 };
    });
    assert(r.volOk && r.seekOk && Math.abs(r.volume - 0.35) < 0.01, `音量/进度异常: ${JSON.stringify(r)}`);
    return `volume=${r.volume}, seek≈${(r.ratio * 100).toFixed(0)}%`;
  });

  // E2E-14 备份导出 + 导入文件选择器
  await runCase('E2E-14', '备份导出下载 + 通过文件选择器导入', async () => {
    const client = await page.createCDPSession();
    await client.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir }).catch(async () => {
      await client.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir });
    });
    await page.click('#btn-export');
    const t0 = Date.now();
    let downloadFile = null;
    while (Date.now() - t0 < 10000) {
      const files = fs.readdirSync(downloadDir).filter(f => f.endsWith('.json') && !f.endsWith('.crdownload'));
      if (files.length) { downloadFile = path.join(downloadDir, files[0]); break; }
      await sleep(200);
    }
    assert(downloadFile, '未下载到备份 JSON 文件');
    const json = JSON.parse(fs.readFileSync(downloadFile, 'utf8'));
    assert(json.tables && Array.isArray(json.tables.ncm_songs), '备份 JSON 结构异常');

    const [chooser] = await Promise.all([
      page.waitForFileChooser({ timeout: 5000 }),
      page.click('#btn-import'),
    ]);
    await chooser.accept([downloadFile]);
    await waitPage(page, () => document.querySelector('#chat-messages').innerText.includes('备份导入完成'), 15000, '备份导入完成');
    await shot(page, '06-backup-import.png');
    return `下载 ${path.basename(downloadFile)} 并导入成功 (${json.tables.ncm_songs.length} 首)`;
  });

  // E2E-15 自动续播
  await runCase('E2E-15', '队列播完触发自动续播生成下一批', async () => {
    // 当前队列可能为空（搜索单曲播放后）：模拟 ended 事件
    const before = await page.evaluate(() => ({
      cards: document.querySelectorAll('.appreciation-card').length,
      hadNext: (currentStatus.queue_length || 0) > 0,
    }));
    if (before.hadNext) {
      // 清空队列后测试：切到单曲并播放
      await sendText(page, '播放第一首');
      await sleep(4000);
    }
    await waitTtsIdle(page, 12000);
    const cardsBefore = await page.evaluate(() => document.querySelectorAll('.appreciation-card').length);
    await page.evaluate(() => audioPlayer.dispatchEvent(new Event('ended')));
    await waitPage(page, () => document.querySelector('#chat-messages').innerText.includes('电台自动续播下一批'), 5000, '续播提示');
    await waitPage(page, (b) => document.querySelectorAll('.appreciation-card').length > (b || 0), 30000, '续播卡片', cardsBefore);
    await waitTtsIdle(page, 25000);
    await waitPage(page, () => !audioPlayer.paused, 10000, '续播播放');
    const cardsAfter = await page.evaluate(() => document.querySelectorAll('.appreciation-card').length);
    return `卡片 ${cardsBefore} → ${cardsAfter}`;
  });

  // E2E-16 刷新恢复当前播放
  await runCase('E2E-16', '播放中刷新页面恢复音频源并同步为 paused，点击可继续播放', async () => {
    const beforeTitle = await page.evaluate(() => document.querySelector('#track-title').textContent.trim());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitPage(page, () => document.querySelector('#chat-messages')?.innerText.includes('欢迎回来'), 10000, '刷新后登录');
    await waitPage(page, () => typeof audioPlayer !== 'undefined' && !!audioPlayer.src, 8000, '恢复音频源');
    const restored = await page.evaluate(async () => {
      await new Promise(r => setTimeout(r, 300));
      const st = await (await fetch('/api/status')).json();
      return {
        title: document.querySelector('#track-title').textContent.trim(),
        src: !!audioPlayer.src,
        paused: audioPlayer.paused,
        state: currentStatus.state,
        serverState: st.state,
        playIcon: document.querySelector('#btn-play').innerHTML.includes('M8 5v14'),
      };
    });
    assert(restored.title.includes(beforeTitle) || beforeTitle.includes(restored.title) || restored.title !== 'DeepAudio', `刷新后歌曲未恢复: ${restored.title}`);
    assert(restored.src && restored.paused && restored.state === 'paused' && restored.serverState === 'paused' && restored.playIcon, `恢复状态异常: ${JSON.stringify(restored)}`);
    await page.click('#btn-play');
    await waitPage(page, () => !audioPlayer.paused, 8000, '点击继续播放');
    await shot(page, '07-refresh-restore.png');
    return `恢复《${restored.title}》为 paused，点击后继续播放`;
  });

  // E2E-17 数据一致性
  await runCase('E2E-17', '接口数据口径一致', async () => {
    const r = await page.evaluate(async () => {
      const [taste, songs, sync, daily] = await Promise.all([
        fetch('/api/taste').then(r => r.json()),
        fetch('/api/songs?limit=1').then(r => r.json()),
        fetch('/api/sync/status').then(r => r.json()),
        fetch('/api/daily').then(r => r.json()),
      ]);
      return { taste: taste.total_songs, songs: songs.counts?.total, syncLiked: sync.likedCount, status: sync.status, dailySongs: daily.pool?.songs?.length };
    });
    assert(r.taste === r.songs && r.songs === r.syncLiked && r.status === 'done', `口径不一致: ${JSON.stringify(r)}`);
    return `taste=${r.taste} songs=${r.songs} sync=${r.syncLiked} daily=${r.dailySongs}`;
  });

  // E2E-18 控制台无错误
  await runCase('E2E-18', '主流程浏览器控制台无未捕获错误', async () => {
    const relevant = errors.filter(e => !/favicon|Failed to load resource.*fonts/i.test(e));
    assert(relevant.length === 0, `控制台错误: ${relevant.slice(0, 3).join(' | ')}`);
    return '0 pageerror / console.error';
  });

  await page.close();
}

// ---------------------------------------------------------------------------
// 语音 ASR E2E（fake microphone + 真实 DeepSeek ASR）
// ---------------------------------------------------------------------------
async function runVoiceFlow(browser, { silent = true, speechWav = null, artifacts, chrome }) {
  let micBrowser = browser;
  if (speechWav) {
    // 静音/语音需要 fake audio capture 文件，必须使用新的浏览器实例
    micBrowser = await launchBrowser({
      chrome,
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        `--use-file-for-fake-audio-capture=${speechWav}`,
        '--mute-audio',
      ],
    });
  }
  const { page, errors } = await openPage(micBrowser, { grantMic: true });
  try {
    if (silent) {
      await runCase('E2E-19', '静音麦克风 ASR 点击：可录音停止并优雅提示无内容', async () => {
        await page.click('#btn-voice');
        await waitPage(page, () => typeof _voiceState !== 'undefined' && _voiceState === 'recording', 5000, '开始录音');
        await sleep(1800);
        await page.click('#btn-voice');
        await waitPage(page, () => typeof _voiceState !== 'undefined' && _voiceState === 'idle', 20000, '识别结束');
        const chat = await chatText(page);
        assert(chat.includes('没有识别到内容') || chat.includes('语音识别失败'), `静音 ASR 未给出友好提示: ${chat.slice(-160)}`);
        const relevant = errors.filter(e => !/favicon/i.test(e));
        assert(relevant.length === 0, `静音语音流程出现 JS 错误: ${relevant.slice(0, 2).join(' | ')}`);
        await shot(page, '08-voice-silent.png');
        return '静音录音 → 优雅提示无内容，无 JS 错误';
      });
    } else {
      await runCase('E2E-20', '真实语音 ASR 点击（fake mic 播放语音文件）→ 识别并执行播放指令', async () => {
        await page.click('#btn-voice');
        await waitPage(page, () => typeof _voiceState !== 'undefined' && _voiceState === 'recording', 5000, '开始录音');
        const dur = wavDurationMs(fs.readFileSync(speechWav));
        const recordMs = Math.max(800, Math.min(3500, dur - 120));
        await sleep(recordMs);
        await page.click('#btn-voice');
        await waitPage(page, () => typeof _voiceState !== 'undefined' && _voiceState === 'idle', 25000, 'ASR 识别结束');
        await waitPage(page, () => document.querySelector('#chat-messages').innerText.includes('🎤 识别结果：'), 8000, '识别结果展示').catch(() => {});
        const chat = await chatText(page);
        assert(chat.includes('🎤 识别结果：'), `未展示识别结果: ${chat.slice(-200)}`);
        await waitPage(page, () => document.querySelector('#chat-messages').innerText.includes('正在播放你的收藏'), 8000, '点播收藏执行').catch(async () => {
          const c = await chatText(page);
          throw new Error(`点播收藏未执行; 识别尾部: ${c.slice(-260)}`);
        });
        await sleep(1500);
        const relevant = errors.filter(e => !/favicon/i.test(e));
        assert(relevant.length === 0, `语音识别流程出现 JS 错误: ${relevant.slice(0, 2).join(' | ')}`);
        await shot(page, '09-voice-asr.png');
        return 'ASR 识别成功并执行“播放收藏”';
      });
    }
  } finally {
    await page.close();
    if (micBrowser !== browser) await micBrowser.close();
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  let server = null;
  let browser = null;
  let backupPath = null;
  let tmpDir = null;
  let exitCode = 0;
  const startedAt = Date.now();

  try {
    // 端口占用检查
    try {
      const r = await fetch(`${BASE}/api/status`);
      if (r.ok) throw new Error('端口 21370 已被占用，请先关闭正在运行的 DeepAudio 服务后再运行 E2E');
    } catch (e) {
      if (String(e.message).includes('已被占用')) throw e;
    }

    const chrome = findChrome();
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'deepaudio-e2e-'));
    backupPath = path.join(tmpDir, 'state.db.backup');
    if (fs.existsSync(DB_PATH)) await fsp.copyFile(DB_PATH, backupPath);

    // 准备 artifacts 目录（保留最新一次截图）
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const artifacts = path.join(ARTIFACTS, stamp);
    fs.mkdirSync(artifacts, { recursive: true });
    SHOT_DIR = artifacts;

    // 准备静音 WAV
    const silenceWav = path.join(tmpDir, 'silence.wav');
    makeSilentWav(silenceWav, 2);

    console.log(`\n▶ DeepAudio E2E 启动服务与浏览器...`);
    console.log(`  artifacts: ${artifacts}`);
    server = spawn(process.execPath, [path.join(ROOT, 'electron/main.js')], {
      cwd: ROOT,
      env: { ...process.env, DEEPSEEK_NO_OPEN: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let serverLog = '';
    server.stdout.on('data', d => serverLog += d.toString());
    server.stderr.on('data', d => serverLog += d.toString());

    const serverStartedAt = Date.now();
    await waitForServer();
    console.log('  等待启动自动同步完成（验证页面晚连接时的同步状态展示）...');
    await waitForSyncDone(serverStartedAt);

    browser = await launchBrowser({ chrome, args: ['--mute-audio'] });
    await runMainFlow(browser, artifacts);

    // 生成语音 WAV（DeepSeek TTS 返回 WAV；失败则跳过语音识别用例并标记失败）
    let speechWav = null;
    try {
      const r = await fetch(`${BASE}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '播放收藏' }),
      });
      if (r.ok) {
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 100 && buf.toString('ascii', 0, 4) === 'RIFF') {
          speechWav = path.join(tmpDir, 'speech.wav');
          fs.writeFileSync(speechWav, buf);
        }
      }
    } catch { /* ignore */ }

    // 静音 ASR：fake mic + 静音 WAV
    const silentBrowser = await launchBrowser({
      chrome,
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        `--use-file-for-fake-audio-capture=${silenceWav}`,
        '--mute-audio',
      ],
    });
    await runVoiceFlow(silentBrowser, { silent: true, artifacts, chrome });
    await silentBrowser.close();

    if (speechWav) {
      console.log('  已生成语音测试文件 speech.wav，开始真实麦克风 ASR 点击测试...');
      await runVoiceFlow(browser, { silent: false, speechWav, artifacts, chrome });
    } else {
      await runCase('E2E-20', '真实语音 ASR 点击（fake mic 播放语音文件）→ 识别并执行播放指令', async () => {
        throw new Error('无法生成语音测试 WAV（/api/tts 失败），跳过真实语音识别验证');
      });
    }
  } catch (e) {
    exitCode = 1;
    console.error(`\n✗ E2E 执行异常: ${e.message}`);
    if (e.stack) console.error(e.stack);
  } finally {
    try { if (browser) await browser.close(); } catch { /* ignore */ }
    try {
      if (server && !server.killed) {
        server.kill();
        await sleep(800);
      }
    } catch { /* ignore */ }
    try {
      if (backupPath && fs.existsSync(backupPath)) await fsp.copyFile(backupPath, DB_PATH);
      if (tmpDir) await fsp.rm(tmpDir, { recursive: true, force: true });
    } catch { /* ignore */ }

    const failed = results.filter(r => !r.pass);
    console.log(`\n========== E2E 结果 (${((Date.now() - startedAt) / 1000).toFixed(1)}s) ==========`);
    console.log(`通过 ${results.length - failed.length} / ${results.length}`);
    if (failed.length) {
      console.log('失败用例:');
      for (const f of failed) console.log(`  - ${f.id} ${f.name}: ${f.detail}`);
      exitCode = 1;
    }
    console.log(`本地 state.db 已恢复备份；截图保存在 ${ARTIFACTS}`);
  }
  process.exit(exitCode);
}

main();
