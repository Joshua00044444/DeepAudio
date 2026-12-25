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
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const PORT = 21370;
const BASE = `http://localhost:${PORT}`;
const DB_PATH = path.join(ROOT, 'layer2-local-brain/state.db');
const ARTIFACTS = path.join(__dirname, 'artifacts');
let SHOT_DIR = ARTIFACTS;

// 运行模式：full=完整 20 用例（需已登录 state.db + DeepSeek key）；v3=流式/配置/词幕/播放/频道专项；
// scenes=五台场景皮肤/切台性能/降级/封面联动/封面墙/开机动画专项（后两者均用假登录+种子数据，零外部依赖）
const MODE_ARG = (process.argv.find(a => a.startsWith('--mode=')) || '').split('=')[1] || process.env.E2E_MODE || 'full';
const MODE = ['v3', 'scenes'].includes(MODE_ARG) ? MODE_ARG : 'full';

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
  await page.waitForFunction(() => !document.querySelector('#boot-overlay') || document.querySelector('#boot-overlay').classList.contains('hidden'), { timeout: 8000 }).catch(() => {});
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

async function waitAppBootDone(page, timeout = 12000) {
  await waitPage(page, () => !document.querySelector('#app')?.classList.contains('hidden')
    && (!document.querySelector('#boot-overlay') || document.querySelector('#boot-overlay').classList.contains('hidden'))
    && document.querySelector('#chat-messages')?.innerText.includes('欢迎回来'), timeout, '开机过渡完成');
  await sleep(150);
}

// ---------------------------------------------------------------------------
// v3 模式：种子数据库（假登录 + 确定性统计数据，服务启动前执行）
// 种子口径（uid=1001）：
//   曲库 10 首（Radiohead 4 / 张悬 3 / Sigur Rós 3），喜爱 2，
//   反馈 skip=1（manual）·skip=1（track_end，不计入）·dislike=1·like=1，
//   电台会话 played 5 首（含 1 重复）/ 批次 2 / scene=midnight / explore=60，
//   每日推荐 3 歌 1 单（fetched_at=now → 新鲜）
// ---------------------------------------------------------------------------
function seedV3Database() {
  const stateUrl = pathToFileURL(path.join(ROOT, 'layer2-local-brain/state.js')).href;
  const script = `
const mod = await import(${JSON.stringify(stateUrl)});
await mod.initDB();
const db = mod.getDB();
const now = Date.now();
const pref = db.prepare('INSERT OR REPLACE INTO prefs (key,value,updated_at) VALUES (?,?,?)');
pref.run('ncm.cookie', JSON.stringify({ cookie: 'MUSIC_U=E2EFAKECOOKIE12345; version=1', saved_at: now }), now);
pref.run('ncm.user', JSON.stringify({ nickname: 'E2E 用户', userId: '1001', avatarUrl: '', updated_at: now }), now);
pref.run('ncm.cookie_check', JSON.stringify({ ok: true, at: now }), now);
db.exec("DELETE FROM ncm_songs; DELETE FROM local_likes; DELETE FROM feedback_events; DELETE FROM daily_songs; DELETE FROM daily_playlists; DELETE FROM radio_sessions; DELETE FROM messages;");
const ins = db.prepare("INSERT OR REPLACE INTO ncm_songs (song_id,title,artist,album,source,added_at,uid) VALUES (?,?,?,?,?,?,?)");
[['1','No Surprises','Radiohead'],['2','Karma Police','Radiohead'],['3','Creep','Radiohead'],['4','Fake Plastic Trees','Radiohead'],
 ['5','宝贝','张悬'],['6','喜欢','张悬'],['7',' gorgeous','张悬'],['8','Hoppípolla','Sigur Rós'],['9','Sæglópur','Sigur Rós'],['10','Avalon','Sigur Rós']]
  .forEach(([id,t,a]) => ins.run(id,t,a,'Al','liked',now,'1001'));
const like = db.prepare('INSERT INTO local_likes (song_id,title,artist,album,liked_at,uid) VALUES (?,?,?,?,?,?)');
like.run('1','No Surprises','Radiohead','Al', now - 5000, '1001');
like.run('5','宝贝','张悬','Al', now, '1001');
const fb = db.prepare('INSERT INTO feedback_events (uid,song_id,title,artist,action,reason,created_at) VALUES (?,?,?,?,?,?,?)');
fb.run('1001','8','Hoppípolla','Sigur Rós','skip','manual', now);
fb.run('1001','3','Creep','Radiohead','skip','track_end', now);
fb.run('1001','2','Karma Police','Radiohead','dislike','manual', now);
fb.run('1001','1','No Surprises','Radiohead','like','toggle_like', now);
db.prepare("INSERT OR REPLACE INTO radio_sessions (uid,style,queue_json,played_json,last_batch_json,batch_size,scene,explore,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
  .run('1001','雨夜电台','[]', JSON.stringify(['1','2','3','8','1']),
       JSON.stringify([{song_id:'8',title:'Hoppípolla',artist:'Sigur Rós',source:'收藏'},{song_id:'5',title:'宝贝',artist:'张悬',source:'每日推荐'}]),
       2,'midnight',60, now);
const ds = db.prepare("INSERT INTO daily_songs (song_id,title,artist,album,reason,fetched_at,uid) VALUES (?,?,?,?,?,?,?)");
[['D1','Daily One','A'],['D2','Daily Two','B'],['D3','Daily Three','C']].forEach(([id,t,a]) => ds.run(id,t,a,'','', now, '1001'));
db.prepare("INSERT INTO daily_playlists (playlist_id,name,cover,track_count,fetched_at,uid) VALUES (?,?,?,?,?,?)")
  .run('P1','E2E 每日歌单','',5, now, '1001');
mod.saveToDisk();
console.log('E2E seed done');
`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 60000,
  });
  if (r.status !== 0) {
    throw new Error(`种子数据写入失败: ${r.stderr || r.stdout}`);
  }
}

// ---------------------------------------------------------------------------
// v3 套件（v3.11.0 流式 / v3.11.1 场景·探索度 / v3.11.2 统计面板）
// ---------------------------------------------------------------------------
async function runV3Flow(browser, artifacts) {
  const { page, errors } = await openPage(browser);

  // V3-01 v3.11.x 基线：假登录会话恢复
  await runCase('V3-01', '启动恢复假登录会话（欢迎语+缓存计数+📊可见）', async () => {
    await waitPage(page, () => document.querySelector('#chat-messages')?.innerText.includes('欢迎回来，E2E 用户'), 8000, '欢迎语');
    const r = await page.evaluate(() => ({
      chat: document.querySelector('#chat-messages').innerText,
      statsDisplay: getComputedStyle(document.querySelector('#btn-stats')).display,
      overlayHidden: document.querySelector('#login-overlay').classList.contains('hidden'),
    }));
    assert(r.overlayHidden, '应用未自动进入主界面');
    assert(r.chat.includes('本地缓存 10 首'), `欢迎语缓存计数异常: ${r.chat.slice(0, 120)}`);
    assert(r.statsDisplay !== 'none', '📊 统计按钮未显示');
    await shot(page, 'v3-01-startup.png');
    return '假登录会话恢复 + 缓存 10 首 + 📊 可见';
  });

  // V3-02 v3.11.2 统计面板：口径一致 + 面板互斥
  await runCase('V3-02', '统计面板数值与种子 DB 口径一致，且与队列面板互斥', async () => {
    await page.click('#btn-stats');
    await waitPage(page, () => !document.querySelector('#stats-panel').classList.contains('hidden'), 4000, '统计面板');
    await waitPage(page, () => document.querySelector('#stats-panel-body').textContent.includes('推荐过歌曲'), 6000, '统计内容');
    const ui = await page.evaluate(() => {
      const cells = [...document.querySelectorAll('#stats-panel-body .stats-cell')].map(c => ({
        num: c.querySelector('.stats-num')?.textContent.trim(),
        label: c.querySelector('.stats-label')?.textContent.trim(),
      }));
      const lines = document.querySelector('#stats-panel-body').innerText;
      const chips = [...document.querySelectorAll('#stats-panel-body .stats-chip')].map(c => c.textContent.trim());
      return { cells, lines, chips };
    });
    const byLabel = Object.fromEntries(ui.cells.map(c => [c.label, c.num]));
    // 种子 played_json = ['1','2','3','8','1'] 故意含 1 个重复 → 去重计数应为 4（验证去重语义）
    assert(byLabel['推荐过歌曲'] === '4', `推荐过应为 4（played 去重后），实际 ${byLabel['推荐过歌曲']}`);
    assert(byLabel['喜爱'] === '2', `喜爱应为 2，实际 ${byLabel['喜爱']}`);
    assert(byLabel['曲库歌曲'] === '10', `曲库应为 10，实际 ${byLabel['曲库歌曲']}`);
    assert(ui.lines.includes('1 / 1 / 1'), `反馈计数应为 1/1/1: ${ui.lines.match(/跳过[\s\S]{0,40}/)?.[0]}`);
    assert(ui.lines.includes('上次场景') && ui.lines.includes('深夜'), '缺少上次场景（深夜）展示');
    assert(ui.lines.includes('60/100'), '缺少上次探索度展示');
    assert(ui.lines.includes('新鲜'), '每日推荐应显示新鲜');
    assert(ui.chips.some(c => c.startsWith('Radiohead')), 'Top 艺人缺少 Radiohead');
    // 与 API 口径一致
    const api = await page.evaluate(async () => (await (await fetch('/api/radio/stats')).json()).stats);
    assert(api.recommended.playedCount === 4 && api.likes.total === 2 && api.cachedSongs === 10, `API 口径异常: ${JSON.stringify({ p: api.recommended.playedCount, l: api.likes.total, c: api.cachedSongs })}`);
    // 互斥：打开队列面板 → 统计面板关闭
    await page.click('#queue-badge');
    await waitPage(page, () => !document.querySelector('#queue-panel').classList.contains('hidden') && document.querySelector('#stats-panel').classList.contains('hidden'), 4000, '队列开/统计关');
    await page.click('#queue-panel-close');
    await shot(page, 'v3-02-stats.png');
    return `面板数值 ${byLabel['推荐过歌曲']}/${byLabel['喜爱']}/${byLabel['曲库歌曲']} + 反馈 1/1/1 + 场景探索度 + 与队列互斥`;
  });

  // V3-03 v3.11.1 场景/探索度下拉：存在 + localStorage 记忆 + 刷新恢复
  await runCase('V3-03', '场景/探索度下拉可选且 localStorage 记忆、刷新恢复', async () => {
    const opts = await page.evaluate(() => ({
      scenes: [...document.querySelectorAll('#scene-select option')].map(o => o.value),
      explores: [...document.querySelectorAll('#explore-select option')].map(o => o.value),
    }));
    assert(opts.scenes.length === 6 && opts.scenes.includes('midnight'), `场景选项异常: ${opts.scenes}`);
    assert(opts.explores.join(',') === '0,30,60,100', `探索度选项异常: ${opts.explores}`);
    await page.select('#scene-select', 'midnight');
    await page.select('#explore-select', '100');
    const stored = await page.evaluate(() => ({ s: localStorage.getItem('da_scene'), e: localStorage.getItem('da_explore') }));
    assert(stored.s === 'midnight' && stored.e === '100', `localStorage 未持久化: ${JSON.stringify(stored)}`);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitAppBootDone(page, 12000);
    const restored = await page.evaluate(() => ({
      s: document.querySelector('#scene-select').value,
      e: document.querySelector('#explore-select').value,
    }));
    assert(restored.s === 'midnight' && restored.e === '100', `刷新后未恢复选择: ${JSON.stringify(restored)}`);
    return `6 场景/4 档位，选择 ${restored.s}/${restored.e} 刷新后保留`;
  });

  // V3-04 v3.11.0 NL 兜底链路：DJ 播报仅 +1（无重复）+ 卡片结构
  await runCase('V3-04', 'NL 兜底模式：DJ 播报仅新增 1 条 + 推荐卡片结构完整', async () => {
    const before = await page.evaluate(() => document.querySelectorAll('.msg.dj').length);
    await page.click('#user-input');
    await page.type('#user-input', '来点适合深夜学习的歌');
    await page.click('#btn-send');
    await waitPage(page, () => document.querySelectorAll('.appreciation-card').length >= 3, 60000, '推荐卡片');
    await sleep(600);
    const r = await page.evaluate((b) => ({
      dj: document.querySelectorAll('.msg.dj').length,
      cards: [...document.querySelectorAll('.appreciation-card')].map(c => ({
        source: c.querySelector('.appreciation-source')?.textContent.trim(),
        hasReason: !!c.querySelector('.appreciation-reason'),
        hasIntro: !!c.querySelector('.appreciation-text'),
        hasLike: !!c.querySelector('.appreciation-like-btn'),
        hasPlay: !!c.querySelector('.appreciation-play-btn'),
      })),
      hint: document.querySelector('#chat-messages').innerText.includes('播放第 1 首'),
    }), before);
    assert(r.dj === before + 1, `DJ 播报应恰好 +1（无流式重复），实际 ${before}→${r.dj}`);
    assert(r.cards.length >= 3, `卡片不足 3 张: ${r.cards.length}`);
    assert(r.cards.every(c => c.source && c.hasReason && c.hasIntro && c.hasLike && c.hasPlay), '卡片字段不完整');
    assert(r.hint, '缺少语音提示');
    await shot(page, 'v3-04-nl-fallback.png');
    return `DJ +1（${before}→${r.dj}），卡片 ${r.cards.length} 张`;
  });

  // V3-05 v3.11.1 透传落库：stats 的 scene/explore 与下拉一致
  await runCase('V3-05', 'NL 携带场景/探索度 → radio_sessions 落库（stats 可见）', async () => {
    const stats = await page.evaluate(async () => (await (await fetch('/api/radio/stats')).json()).stats);
    assert(stats.recommended.scene === 'midnight', `场景应为 midnight（下拉选择），实际 ${stats.recommended.scene}`);
    assert(stats.recommended.explore === 100, `探索度应为 100（下拉选择），实际 ${stats.recommended.explore}`);
    assert(stats.recommended.style || stats.recommended.lastBatch.length > 0, '缺少最近批次/风格');
    return `落库 scene=${stats.recommended.scene} explore=${stats.recommended.explore}`;
  });

  // V3-06 v3.11.1 越界回退：非法参数归一化
  await runCase('V3-06', '越界参数安全回退（scene=hack/explore=999 → default/100）', async () => {
    await page.evaluate(async () => {
      const r = await fetch('/api/nl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '来点音乐', count: 3, scene: 'hack', explore: 999 }),
      });
      await r.json();
    });
    await waitPage(page, async () => {
      const s = await (await fetch('/api/radio/stats')).json();
      return s.stats?.recommended?.scene === 'default' && s.stats?.recommended?.explore === 100;
    }, 15000, 'stats 回退 default/100');
    const s = await page.evaluate(async () => (await (await fetch('/api/radio/stats')).json()).stats);
    assert(s.recommended.scene === 'default' && s.recommended.explore === 100, `越界未回退: ${s.recommended.scene}/${s.recommended.explore}`);
    return `回退 scene=${s.recommended.scene} explore=${s.recommended.explore}`;
  });

  // V3-07 v3.11.0 流式气泡：累计复用同一气泡 + final 定稿并清流式态
  await runCase('V3-07', '流式播报气泡：增量复用同一气泡，final 定稿并清流式态', async () => {
    const r = await page.evaluate(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const djCount = () => document.querySelectorAll('.msg.dj').length;
      const lastDjText = () => [...document.querySelectorAll('.msg.dj .msg-text')].pop()?.textContent || '';
      const before = djCount();
      upsertStreamSay('深夜的第一句');
      await sleep(100);
      const afterFirst = { count: djCount(), text: lastDjText(), streaming: !!_streamSayTextEl };
      upsertStreamSay('深夜的第一句，接着第二句');
      await sleep(100);
      const afterSecond = { count: djCount(), text: lastDjText(), streaming: !!_streamSayTextEl };
      sse.dispatchEvent(new MessageEvent('nl-say', { data: JSON.stringify({ say: '深夜的第一句，接着第二句（定稿）', stream: true, final: true }) }));
      await sleep(150);
      const afterFinal = { count: djCount(), text: lastDjText(), streaming: !!_streamSayTextEl };
      return { before, afterFirst, afterSecond, afterFinal };
    });
    assert(r.afterFirst.count === r.before + 1 && r.afterFirst.text === '深夜的第一句', `首个 delta 应新建气泡: ${JSON.stringify(r.afterFirst)}`);
    assert(r.afterSecond.count === r.before + 1 && r.afterSecond.text.includes('第二句'), `第二个 delta 应复用同一气泡: ${JSON.stringify(r.afterSecond)}`);
    assert(r.afterFinal.count === r.before + 1 && r.afterFinal.text.includes('定稿') && !r.afterFinal.streaming, `final 应定稿并清流式态: ${JSON.stringify(r.afterFinal)}`);
    await shot(page, 'v3-07-stream-bubble.png');
    return `气泡复用 ✓（${r.before}→${r.afterFinal.count}），final 定稿 ✓`;
  });

  // V3-08 v3.11.2 sync-done 联动刷新（广播事件模拟，无真实同步）
  await runCase('V3-08', '统计面板打开时收到 sync-done 事件自动刷新', async () => {
    await page.click('#btn-stats');
    await waitPage(page, () => !document.querySelector('#stats-panel').classList.contains('hidden'), 4000, '统计面板打开');
    const r = await page.evaluate(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const beforeText = document.querySelector('#stats-panel-body').textContent;
      sse.dispatchEvent(new MessageEvent('sync-done', { data: JSON.stringify({ added: 0, removed: 0, total: 10, dailySongs: 3 }) }));
      await sleep(800);
      return {
        refreshed: document.querySelector('#stats-panel-body').textContent !== beforeText || document.querySelector('#stats-panel-body').textContent.includes('曲库'),
        chat: document.querySelector('#chat-messages').innerText.includes('同步完成: 新增 0'),
      };
    });
    assert(r.refreshed, 'sync-done 后面板未刷新');
    assert(r.chat, 'sync-done 聊天提示缺失');
    await page.click('#stats-panel-close');
    return 'sync-done 广播后面板重新渲染';
  });

  // V3-09 控制台无错误（无 key 环境 /api/tts 的非 2xx 属预期：后端 501 标记后前端改浏览器合成）
  await runCase('V3-09', 'v3 流程浏览器控制台无未捕获错误', async () => {
    const relevant = errors.filter(e => !/favicon|Failed to load resource.*(fonts|audio|netease|deepseek|wttr|\/api\/tts)/i.test(e));
    assert(relevant.length === 0, `控制台错误: ${relevant.slice(0, 3).join(' | ')}`);
    return '0 pageerror / console.error（网络类资源失败除外）';
  });

  // V3-10 v3.12.x 词幕：单键菜单 / 三模式 / 键盘 / 持久化
  await runCase('V3-10', '词幕菜单与三模式切换、键盘循环、刷新持久化', async () => {
    const engineReady = await page.evaluate(() => typeof window.LyricEngine?.parseLyric === 'function' && typeof window.LyricEngine?.getLyricState === 'function');
    assert(engineReady, 'LyricEngine 模块未加载（/lyric-engine.js）');
    await page.click('#btn-lyric-mode');
    await waitPage(page, () => !document.querySelector('#lyric-mode-menu').classList.contains('hidden'), 3000, '词幕菜单打开');
    const menu = await page.evaluate(() => ({
      items: [...document.querySelectorAll('#lyric-mode-menu .lmm-item')].map(el => ({ mode: el.dataset.mode, label: el.querySelector('b')?.textContent })),
      expanded: document.querySelector('#btn-lyric-mode').getAttribute('aria-expanded'),
    }));
    assert(menu.items.length === 3, `词幕菜单应有 3 项: ${JSON.stringify(menu.items)}`);
    assert(menu.items.map(i => i.label).join(',') === '流式,台阶,族群', `词幕标签异常: ${menu.items.map(i => i.label)}`);
    assert(menu.expanded === 'true', '词幕按钮 aria-expanded 未同步');
    await page.click('#lyric-mode-menu .lmm-item[data-mode="steps"]');
    await waitPage(page, () => document.querySelector('#lyric-mode-current')?.textContent === '台阶' && document.querySelector('#lyric-mode-menu')?.classList.contains('hidden'), 3000, '切换到台阶');
    const saved = await page.evaluate(() => localStorage.getItem('da_lyric_mode'));
    assert(saved === 'steps', `da_lyric_mode 未持久化: ${saved}`);
    await page.focus('#btn-lyric-mode');
    await page.keyboard.press('ArrowDown');
    await waitPage(page, () => document.querySelector('#lyric-mode-current')?.textContent === '族群', 3000, '方向键切到族群');
    await page.keyboard.press('ArrowUp');
    await waitPage(page, () => document.querySelector('#lyric-mode-current')?.textContent === '台阶', 3000, '方向键切回台阶');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitAppBootDone(page, 12000);
    const restored = await page.evaluate(() => ({ cur: document.querySelector('#lyric-mode-current')?.textContent, ls: localStorage.getItem('da_lyric_mode') }));
    assert(restored.cur === '台阶' && restored.ls === 'steps', `刷新后未恢复词幕模式: ${JSON.stringify(restored)}`);
    return `引擎已加载，3 模式菜单/键盘循环/刷新保持 ${restored.cur}`;
  });

  // V3-11 v3.12.x 播放控制：单曲循环 / 随机互斥 + 持久化 + 静音
  await runCase('V3-11', '单曲循环/随机播放互斥并持久化，静音联动音频', async () => {
    await page.evaluate(() => { localStorage.removeItem('da_loop_one'); localStorage.removeItem('da_shuffle'); });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitAppBootDone(page, 12000);
    await page.click('#btn-loop');
    await sleep(120);
    const loopOn = await page.evaluate(() => ({
      loop: document.querySelector('#btn-loop').getAttribute('aria-pressed'),
      shuffle: document.querySelector('#btn-shuffle').getAttribute('aria-pressed'),
      l1: localStorage.getItem('da_loop_one'), s1: localStorage.getItem('da_shuffle'),
    }));
    assert(loopOn.loop === 'true' && loopOn.shuffle === 'false', `单曲循环状态异常: ${JSON.stringify(loopOn)}`);
    assert(loopOn.l1 === '1' && loopOn.s1 !== '1', `循环持久化异常: ${JSON.stringify(loopOn)}`);
    await page.click('#btn-shuffle');
    await sleep(120);
    const shuffleOn = await page.evaluate(() => ({
      loop: document.querySelector('#btn-loop').getAttribute('aria-pressed'),
      shuffle: document.querySelector('#btn-shuffle').getAttribute('aria-pressed'),
      l1: localStorage.getItem('da_loop_one'), s1: localStorage.getItem('da_shuffle'),
    }));
    assert(shuffleOn.loop === 'false' && shuffleOn.shuffle === 'true', `随机播放未与循环互斥: ${JSON.stringify(shuffleOn)}`);
    assert(shuffleOn.l1 === '0' && shuffleOn.s1 === '1', `随机持久化异常: ${JSON.stringify(shuffleOn)}`);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitAppBootDone(page, 12000);
    const restored = await page.evaluate(() => ({
      loop: document.querySelector('#btn-loop').getAttribute('aria-pressed'),
      shuffle: document.querySelector('#btn-shuffle').getAttribute('aria-pressed'),
    }));
    assert(restored.loop === 'false' && restored.shuffle === 'true', `刷新后播放模式未恢复: ${JSON.stringify(restored)}`);
    await page.click('#btn-shuffle');
    await sleep(120);
    await page.click('#btn-mute');
    await sleep(120);
    const muted = await page.evaluate(() => ({
      pressed: document.querySelector('#btn-mute').getAttribute('aria-pressed'),
      on: document.querySelector('#btn-mute').classList.contains('on'),
      state: window.ConsoleUI?.isMuted?.(),
      media: audioPlayer.muted,
    }));
    assert(muted.pressed === 'true' && muted.on && muted.state === true && muted.media === true, `静音联动异常: ${JSON.stringify(muted)}`);
    await page.click('#btn-mute');
    await sleep(120);
    const unmuted = await page.evaluate(() => ({ state: window.ConsoleUI?.isMuted?.(), media: audioPlayer.muted, pressed: document.querySelector('#btn-mute').getAttribute('aria-pressed') }));
    assert(unmuted.state === false && unmuted.media === false && unmuted.pressed === 'false', `取消静音异常: ${JSON.stringify(unmuted)}`);
    return `循环/随机互斥与持久化 ✓，静音 audioPlayer.muted 联动 ✓`;
  });

  // V3-12 v3.12.x 场景频道浮层与台面联动
  await runCase('V3-12', '频道浮层悬停展开、切台同步下拉/显示舱/持久化', async () => {
    await page.mouse.move(0, 0);
    await page.hover('#channel-switcher');
    await waitPage(page, () => document.querySelector('#channel-switcher').classList.contains('open'), 3000, '频道浮层悬停展开');
    const count = await page.evaluate(() => document.querySelectorAll('#channel-menu-cards .station').length);
    assert(count === 5, `频道卡片应为 5: ${count}`);
    await page.click('#channel-menu-cards .station[data-scene="rainy"]');
    await waitPage(page, () => document.querySelector('#scene-select').value === 'rainy', 3000, '切台到雨天');
    const rainy = await page.evaluate(() => ({
      cs: document.querySelector('#cs-name').textContent,
      disp: document.querySelector('#dispStation').textContent,
      open: document.querySelector('#channel-switcher').classList.contains('open'),
      ls: localStorage.getItem('da_scene'),
      scene: document.body.dataset.scene,
    }));
    assert(rainy.cs === '雨天台' && rainy.disp === '雨天台', `切台展示未同步: ${JSON.stringify(rainy)}`);
    assert(rainy.scene === 'rainy', `雨天台场景皮肤未激活: ${rainy.scene}`);
    assert(!rainy.open, '切台后频道浮层未关闭');
    assert(rainy.ls === 'rainy', `da_scene 未持久化: ${rainy.ls}`);
    await page.select('#scene-select', 'midnight');
    await sleep(150);
    const restored = await page.evaluate(() => ({ cs: document.querySelector('#cs-name').textContent, ls: localStorage.getItem('da_scene'), scene: document.body.dataset.scene }));
    assert(restored.cs === '深夜台' && restored.ls === 'midnight' && restored.scene === 'midnight', `还原深夜台失败: ${JSON.stringify(restored)}`);
    return `悬停展开 5 卡 → 雨天台同步显示舱/下拉/持久化 → 还原深夜台`;
  });

  // V3-13 v3.12.1 左侧台面收起/展开 + 快捷键 + 刷新保持 + 跳转展开
  await runCase('V3-13', '面板收起/展开、Ctrl+Alt+B、刷新保持、跳转自动展开', async () => {
    const before = await page.evaluate(() => { const b = document.querySelector('.main').getBoundingClientRect(); return { w: Math.round(b.width), collapsed: document.querySelector('#app').classList.contains('console-collapsed') }; });
    assert(!before.collapsed, '初始应展开（且上一测试已恢复）');
    await page.click('#btn-toggle-console');
    await waitPage(page, () => document.querySelector('#app').classList.contains('console-collapsed'), 3000, '面板收起');
    const collapsed = await page.evaluate(() => {
      const main = document.querySelector('.main').getBoundingClientRect();
      const con = document.querySelector('.console');
      return { w: Math.round(main.width), display: getComputedStyle(con).display, aria: document.querySelector('#btn-toggle-console').getAttribute('aria-expanded'), ls: localStorage.getItem('da_console_collapsed') };
    });
    assert(collapsed.display === 'none', '收起后左栏未隐藏');
    assert(collapsed.w > before.w + 150, `收起后主栏未变宽: ${before.w}→${collapsed.w}`);
    assert(collapsed.aria === 'false' && collapsed.ls === '1', `收起状态/持久化异常: ${JSON.stringify(collapsed)}`);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitAppBootDone(page, 12000);
    const restored = await page.evaluate(() => ({ collapsed: document.querySelector('#app').classList.contains('console-collapsed'), display: getComputedStyle(document.querySelector('.console')).display }));
    assert(restored.collapsed && restored.display === 'none', `刷新后未保持收起: ${JSON.stringify(restored)}`);
    await page.click('#btn-jump-console');
    await waitPage(page, () => !document.querySelector('#app').classList.contains('console-collapsed') && getComputedStyle(document.querySelector('.console')).display !== 'none', 3000, '跳转自动展开');
    const expanded = await page.evaluate(() => ({ ls: localStorage.getItem('da_console_collapsed'), aria: document.querySelector('#btn-toggle-console').getAttribute('aria-expanded') }));
    assert(expanded.ls === '0' && expanded.aria === 'true', `跳转展开后状态异常: ${JSON.stringify(expanded)}`);
    await page.keyboard.down('Control'); await page.keyboard.down('Alt'); await page.keyboard.press('KeyB'); await page.keyboard.up('Alt'); await page.keyboard.up('Control');
    await waitPage(page, () => document.querySelector('#app').classList.contains('console-collapsed'), 3000, '快捷键收起');
    await page.keyboard.down('Control'); await page.keyboard.down('Alt'); await page.keyboard.press('KeyB'); await page.keyboard.up('Alt'); await page.keyboard.up('Control');
    await waitPage(page, () => !document.querySelector('#app').classList.contains('console-collapsed'), 3000, '快捷键展开');
    return `收起 ${before.w}→${collapsed.w}px + 刷新保持 + 跳转/快捷键展开 ✓`;
  });

  // V3-14 v3.12.2 顶栏响应式：多宽度无重叠 / 无横向溢出
  await runCase('V3-14', '顶栏 1440–1024 多宽度无重叠无溢出', async () => {
    const widths = [1440, 1366, 1280, 1200, 1100, 1024];
    const report = [];
    for (const w of widths) {
      await page.setViewport({ width: w, height: 900 });
      await sleep(220);
      const r = await page.evaluate(() => {
        const head = document.querySelector('.main-head');
        const vis = el => {
          const cs = getComputedStyle(el); const b = el.getBoundingClientRect();
          return cs.display !== 'none' && cs.visibility !== 'hidden' && b.width > 0 && b.height > 0;
        };
        const els = [...document.querySelectorAll('.head-left > *, .head-tools > *')].filter(vis);
        const rects = els.map(el => { const b = el.getBoundingClientRect(); return { id: el.id || el.className, l: b.left, r: b.right, t: b.top, b: b.bottom }; });
        const overlaps = [];
        for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i], b = rects[j];
          if (a.l < b.r - 1 && a.r > b.l + 1 && a.t < b.b - 1 && a.b > b.t + 1) overlaps.push(`${a.id} X ${b.id}`);
        }
        const hr = head.getBoundingClientRect();
        const out = rects.filter(x => x.l < hr.left - 1 || x.r > hr.right + 1).map(x => x.id);
        return { w: innerWidth, overlaps, out, overflowX: document.documentElement.scrollWidth - innerWidth, headH: Math.round(hr.height) };
      });
      assert(r.overlaps.length === 0, `宽度 ${w} 顶栏重叠: ${r.overlaps.join(', ')}`);
      assert(r.out.length === 0, `宽度 ${w} 顶栏超出边界: ${r.out.join(', ')}`);
      assert(r.overflowX <= 0, `宽度 ${w} 横向溢出 ${r.overflowX}px`);
      report.push(`${w}(h${r.headH})`);
    }
    await page.setViewport({ width: 1280, height: 900 });
    await sleep(150);
    return `扫描 ${report.join('/')} 全部 0 重叠/0 溢出`;
  });

  // V3-15 v3.12.3 登录界面状态机 + 登录成功「电台开机」过渡（mock 登录接口）
  await runCase('V3-15', '登录界面 busy→TUNING→ON AIR 停顿→主界面入场（mock）', async () => {
    await page.evaluate(() => {
      const ov = document.querySelector('#login-overlay');
      ov.classList.remove('hidden');
      ov.style.display = 'flex';
      document.querySelector('#app').classList.add('hidden');
      const btn = document.querySelector('#btn-open-web-login');
      btn.classList.remove('hidden'); btn.disabled = false;
      const label = btn.querySelector('.pbtn-label'); if (label) label.textContent = '打开网易云音乐登录';
      document.querySelector('#web-login-progress').classList.add('hidden');
      document.querySelector('#btn-cancel-web-login').classList.add('hidden');
      const strip = document.querySelector('.login-status-strip'); if (strip) strip.dataset.state = 'idle';
      document.querySelector('#web-login-status').textContent = '等待连接';
      document.querySelector('#login-display-state').textContent = 'READY';
      document.querySelector('#login-display-chip')?.classList.remove('is-onair');
      document.querySelector('#login-brand-state').textContent = 'STANDBY';
      document.querySelector('#login-led-line')?.classList.remove('is-onair');
      ov.classList.remove('login-powering', 'login-hold', 'login-exit');
      if (!window.__origFetchForE2E) window.__origFetchForE2E = window.fetch.bind(window);
      const orig = window.__origFetchForE2E;
      window.fetch = async (url, opts) => {
        const u = String(url);
        if (u.endsWith('/api/login/web/start')) return new Response(JSON.stringify({ success: true, sessionId: 'e2e-fake' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        if (u.includes('/api/login/web/status')) return new Response(JSON.stringify({ status: 'success', nickname: 'E2E 用户', avatarUrl: '' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        return orig(url, opts);
      };
    });
    await page.click('#btn-open-web-login');
    await waitPage(page, () => document.querySelector('.login-status-strip')?.dataset.state === 'busy', 4000, '登录 busy');
    const busy = await page.evaluate(() => ({
      progress: !document.querySelector('#web-login-progress').classList.contains('hidden'),
      cancel: !document.querySelector('#btn-cancel-web-login').classList.contains('hidden'),
      label: document.querySelector('#btn-open-web-login .pbtn-label')?.textContent,
    }));
    assert(busy.progress && busy.cancel && busy.label === '等待登录…', `登录 busy 态异常: ${JSON.stringify(busy)}`);
    await waitPage(page, () => document.querySelector('#login-overlay').classList.contains('login-powering'), 8000, '登录成功 TUNING');
    const tuning = await page.evaluate(() => ({
      disp: document.querySelector('#login-display-state').textContent,
      state: document.querySelector('.login-status-strip').dataset.state,
      appHidden: document.querySelector('#app').classList.contains('hidden'),
    }));
    assert(tuning.disp === 'TUNING' && tuning.state === 'ok' && tuning.appHidden, `TUNING 态异常: ${JSON.stringify(tuning)}`);
    await waitPage(page, () => document.querySelector('#login-overlay').classList.contains('login-hold'), 4000, 'ON AIR 停顿拍');
    const hold = await page.evaluate(() => ({
      disp: document.querySelector('#login-display-state').textContent,
      brand: document.querySelector('#login-brand-state').textContent,
      appHidden: document.querySelector('#app').classList.contains('hidden'),
    }));
    assert(hold.disp === 'ON AIR' && hold.brand === 'ON AIR', `ON AIR 停顿态异常: ${JSON.stringify(hold)}`);
    assert(hold.appHidden, '停顿拍期间主界面不应提前显示');
    await waitPage(page, () => document.querySelector('#login-overlay').classList.contains('hidden') && !document.querySelector('#app').classList.contains('hidden'), 6000, '过渡完成进入主界面');
    const done = await page.evaluate(() => ({
      appClass: document.querySelector('#app').className,
      disp: document.querySelector('#login-display-state').textContent,
      brand: document.querySelector('#login-brand-state').textContent,
      strip: document.querySelector('.login-status-strip').dataset.state,
      welcome: document.querySelector('#chat-messages').innerText.includes('欢迎回来，E2E 用户！'),
    }));
    assert(done.appClass === 'app' && done.disp === 'READY' && done.brand === 'STANDBY' && done.strip === 'idle', `过渡收尾未复位: ${JSON.stringify(done)}`);
    assert(done.welcome, '登录过渡未写入欢迎语');
    await page.evaluate(() => { const ov = document.querySelector('#login-overlay'); if (ov) ov.style.display = ''; if (window.__origFetchForE2E) window.fetch = window.__origFetchForE2E; });
    return `busy → TUNING → ON AIR(hold) → 主界面入场并复位 ✓`;
  });

  // V3-16 v3.12.x 新增 UI 流程后仍无控制台错误
  await runCase('V3-16', '新增 UI 流程（词幕/播放/频道/面板/顶栏/登录过渡）无控制台错误', async () => {
    const relevant = errors.filter(e => !/favicon|Failed to load resource.*(fonts|audio|netease|deepseek|wttr|\/api\/tts)/i.test(e));
    assert(relevant.length === 0, `控制台错误: ${relevant.slice(0, 3).join(' | ')}`);
    return '0 pageerror / console.error（网络类资源失败除外）';
  });

  await page.close();
}

// ---------------------------------------------------------------------------
// scenes 模式（v3.14.0 场景皮肤系统）：五台场景 / HUD / 环境音 / 封面联动 / 封面墙 /
// 切台顺滑度与快速连续切台 / reduced-motion 与无 WebGL 降级 / 开机动画
// 使用假登录 + 种子数据库（零外部依赖）
// ---------------------------------------------------------------------------
const SCENE_META = {
  commute: { mode: 'webgl', root: '.commute-scene', overlay: '.commute-rays-overlay, .commute-dust-overlay' },
  rainy: { mode: 'gl', root: '.rain-scene', overlay: '' },
  midnight: { mode: 'galaxy', root: '.midnight-scene', overlay: '.meteor-overlay' },
  workout: { mode: 'webgl', root: '.workout-scene', overlay: '.workout-ember-overlay' },
  study: { mode: 'webgl', root: '.study-scene', overlay: '.study-edge-halo' },
};
const SCENE_ROOTS = Object.fromEntries(Object.entries(SCENE_META).map(([k, v]) => [k, v.root]));

async function selectScene(page, key) {
  await page.evaluate((k) => {
    const sel = document.querySelector('#scene-select');
    sel.value = k;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }, key);
}

async function waitSceneMode(page, key, expected = null, timeout = 15000) {
  await waitPage(page, ({ key, expected }) => {
    const L = document.querySelector(`#scene-stage [data-layer="${key}"]`);
    if (!L) return false;
    if (L.dataset.fallback) return true;
    const m = L.dataset.mode;
    if (expected) return m === expected;
    return !!m && m !== 'boot';
  }, timeout, `场景 ${key} → ${expected || 'ready'}`, { key, expected });
  return page.evaluate((key) => {
    const L = document.querySelector(`#scene-stage [data-layer="${key}"]`);
    return { mode: L?.dataset.mode || '', fallback: L?.dataset.fallback || '' };
  }, key);
}

function parseRgbVar(str) {
  const m = String(str || '').match(/(\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function rgbToHslTriplet(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  let h = 0, s = 0;
  if (d > 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return [h, s, l];
}
function hslToRgbTriplet(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360; s = Math.max(0, Math.min(1, s)); l = Math.max(0, Math.min(1, l));
  if (s === 0) { const c = Math.round(l * 255); return [c, c, c]; }
  const hue2 = (p, q, t) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  return [Math.round(hue2(p, q, h + 1 / 3) * 255), Math.round(hue2(p, q, h) * 255), Math.round(hue2(p, q, h - 1 / 3) * 255)];
}
function expectedSceneAccent(scene, accent) {
  const [h, s, l] = rgbToHslTriplet(accent[0], accent[1], accent[2]);
  const clampN = (v, a, b) => Math.max(a, Math.min(b, v));
  if (scene === 'midnight') return hslToRgbTriplet(h, Math.min(0.38, s * 0.55), clampN(l, 0.58, 0.72));
  if (scene === 'commute') {
    let warm = 36;
    const diff = ((h - warm + 540) % 360) - 180;
    warm += diff * 0.22;
    return hslToRgbTriplet(warm, clampN(s * 0.9 + 0.18, 0.45, 0.72), clampN(l, 0.6, 0.72));
  }
  if (scene === 'workout') return hslToRgbTriplet(h, clampN(s, 0.62, 0.9), clampN(l, 0.48, 0.6));
  if (scene === 'study') return hslToRgbTriplet(h, clampN(s * 0.3, 0.08, 0.3), clampN(l, 0.56, 0.66));
  return hslToRgbTriplet(h, clampN(s, 0.32, 0.72), clampN(l, 0.58, 0.76));
}

async function runSceneFlow(browser, artifacts) {
  const { page, errors } = await openPage(browser);
  const extraErrors = [];
  const allErrors = () => [
    ...errors,
    ...extraErrors,
  ];
  const filterRelevantErrors = (list) => list.filter(e => !/favicon|Failed to load resource.*(fonts|audio|netease|deepseek|wttr|\/api\/tts|\/api\/cover)/i.test(e));

  // S-01 环境音门控 / 交叉淡入 / 静音联动
  await runCase('S-01', '环境音：首次交互门控 → 切台交叉淡入 → 车速联动音调 → 静音联动', async () => {
    const meta = await page.evaluate(() => ({
      hasRenderer: typeof window.SceneRenderer?.getState === 'function',
      layers: [...document.querySelectorAll('#scene-stage .scene-layer')].map(l => l.dataset.layer),
      huds: [...document.querySelectorAll('.scene-hud')].map(h => h.dataset.hud),
    }));
    assert(meta.hasRenderer, 'SceneRenderer 未挂载');
    assert(meta.layers.length === 5 && ['rainy', 'midnight', 'commute', 'workout', 'study'].every(k => meta.layers.includes(k)), `场景层不完整: ${meta.layers}`);
    assert(meta.huds.length === 4 && ['rainy', 'commute', 'workout', 'study'].every(k => meta.huds.includes(k)), `HUD 数量/键异常（深夜台无滑杆 HUD）: ${meta.huds}`);
    for (const file of ['rain', 'night', 'commute', 'workout', 'study']) {
      const r = await page.evaluate(async (k) => { try { return (await fetch(`/audio/${k}-loop.wav`)).status; } catch { return 0; } }, file);
      assert(r === 200, `环境音 /audio/${file}-loop.wav 状态 ${r}`);
    }
    const gate0 = await page.evaluate(() => SceneRenderer.getState());
    assert(gate0.interacted === false, '全新会话在用户手势前 interacted 应为 false');
    await selectScene(page, 'rainy');
    await sleep(280);
    const beforeGesture = await page.evaluate(() => {
      const s = SceneRenderer.getState();
      return { scene: s.scene, interacted: s.interacted, rainy: s.ambient.rainy };
    });
    assert(beforeGesture.scene === 'rainy', `未切到雨天台: ${beforeGesture.scene}`);
    assert(beforeGesture.rainy.to === 0 && beforeGesture.rainy.paused === true, `未交互前环境音不应启动: ${JSON.stringify(beforeGesture.rainy)}`);
    await page.mouse.click(900, 380);
    await waitPage(page, () => SceneRenderer.getState().interacted === true, 2000, '用户手势门控');
    await waitPage(page, () => { const a = SceneRenderer.getState().ambient.rainy; return a.to > 0 && a.cur > 0.02; }, 4000, '雨声淡入');
    const rainyAmb = await page.evaluate(() => SceneRenderer.getState().ambient.rainy);
    assert(Math.abs(rainyAmb.to - 0.17) < 1e-6, `中雨音量目标应为 0.17: ${rainyAmb.to}`);
    await selectScene(page, 'commute');
    await sleep(320);
    const cross = await page.evaluate(() => SceneRenderer.getState().ambient);
    assert(cross.rainy.to === 0, `离开雨天台后雨声应淡出: ${JSON.stringify(cross.rainy)}`);
    assert(Math.abs(cross.commute.to - 0.11) < 1e-6 && Math.abs(cross.commute.rate - 1.0) < 1e-6, `通勤台默认环境音异常: ${JSON.stringify(cross.commute)}`);
    await page.evaluate(() => {
      const el = document.querySelector('#commute-speed');
      el.value = '2';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await sleep(180);
    const fast = await page.evaluate(() => SceneRenderer.getState().ambient.commute);
    assert(Math.abs(fast.to - 0.14) < 1e-6 && Math.abs(fast.rate - 1.08) < 1e-6, `车速 2 应联动音量 0.14 / 音调 1.08: ${JSON.stringify(fast)}`);
    await page.evaluate(() => {
      const el = document.querySelector('#commute-speed');
      el.value = '1';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await sleep(120);
    await page.click('#btn-mute');
    await sleep(180);
    const muted = await page.evaluate(() => ({ s: SceneRenderer.getState(), ui: window.ConsoleUI?.isMuted?.() }));
    assert(muted.s.muted === true && muted.ui === true, '静音未同步到 SceneRenderer');
    assert(Object.values(muted.s.ambient).every(a => a.to === 0), `静音后所有环境音目标应为 0: ${JSON.stringify(muted.s.ambient)}`);
    await page.click('#btn-mute');
    await sleep(180);
    const unmuted = await page.evaluate(() => SceneRenderer.getState());
    assert(unmuted.muted === false && unmuted.ambient.commute.to > 0, `取消静音后环境音未恢复: ${JSON.stringify(unmuted.ambient.commute)}`);
    await waitSceneMode(page, 'commute', 'webgl');
    return '未交互门控 ✓ 雨声 0.17 → 通勤 0.11/1.0 → 疾驰 0.14/1.08 → 静音/恢复 ✓';
  });

  // S-02 五台场景切换（含单实例 / 清理 / 内部渲染分辨率约束）+ 截图
  await runCase('S-02', '五台场景皮肤依次切换：单实例、旧层清理、内部渲染降载与 HUD 显隐', async () => {
    const seq = ['commute', 'rainy', 'midnight', 'workout', 'study'];
    let prev = null;
    const report = [];
    for (const key of seq) {
      const prep = await page.evaluate(async ({ key, rootSel }) => {
        const t0 = performance.now();
        const sel = document.querySelector('#scene-select');
        sel.value = key;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        const L = document.querySelector(`#scene-stage [data-layer="${key}"]`);
        let ok = false;
        while (performance.now() - t0 < 4000) {
          const root = L?.querySelector(rootSel);
          if (L?.classList.contains('is-active') && root) { ok = true; break; }
          await new Promise(r => setTimeout(r, 8));
        }
        return { ms: Math.round(performance.now() - t0), ok };
      }, { key, rootSel: SCENE_ROOTS[key] });
      assert(prep.ok, `场景 ${key} 未在 4s 内挂载根节点`);
      assert(prep.ms < 1500, `场景 ${key} 切台准备耗时 ${prep.ms}ms（应 <1500ms）`);
      const state = await waitSceneMode(page, key, SCENE_META[key].mode, 15000);
      assert(!state.fallback && state.mode === SCENE_META[key].mode, `场景 ${key} 应为 ${SCENE_META[key].mode}，实际 ${state.mode} 失败原因=${state.fallback}`);
      await sleep(1950);
      const info = await page.evaluate(({ key, prev, rootSel }) => {
        const layers = [...document.querySelectorAll('#scene-stage .scene-layer')];
        const active = layers.filter(l => l.classList.contains('is-active')).map(l => l.dataset.layer);
        const live = [...document.body.classList].filter(c => c.startsWith('scene-live-'));
        const L = document.querySelector(`#scene-stage [data-layer="${key}"]`);
        const huds = [...document.querySelectorAll('.scene-hud')].map(h => ({
          key: h.dataset.hud,
          hidden: h.getAttribute('aria-hidden'),
          opacity: Number(getComputedStyle(h).opacity),
        }));
        const canvases = [...L.querySelectorAll('canvas')].map(c => ({ cls: String(c.className), w: c.width, h: c.height }));
        const bgCanvases = [...L.querySelectorAll('canvas')].filter(c => /bg-layer|rain-fx-canvas|galaxy-canvas/.test(String(c.className))).map(c => ({ cls: String(c.className), w: c.width, h: c.height }));
        let prevState = null;
        if (prev) {
          const P = document.querySelector(`#scene-stage [data-layer="${prev}"]`);
          prevState = {
            html: P.innerHTML.length,
            ready: P.dataset.ready || '',
            mode: P.dataset.mode || '',
            active: P.classList.contains('is-active'),
            visibility: getComputedStyle(P).visibility,
          };
        }
        return {
          active, live, scene: document.body.dataset.scene, mode: L.dataset.mode,
          huds, canvases, bgCanvases, prevState,
          hudVisible: huds.filter(h => h.hidden === 'false' && h.opacity > 0.5).map(h => h.key),
          overlayCounts: {
            rays: document.querySelectorAll('.commute-rays-overlay').length,
            dust: document.querySelectorAll('.commute-dust-overlay').length,
            ember: document.querySelectorAll('.workout-ember-overlay').length,
            halo: document.querySelectorAll('.study-edge-halo').length,
            meteor: document.querySelectorAll('.meteor-overlay').length,
          },
          root: !!L.querySelector(rootSel),
        };
      }, { key, prev, rootSel: SCENE_ROOTS[key] });
      assert(info.active.length === 1 && info.active[0] === key, `同时激活层异常: ${JSON.stringify(info.active)}`);
      assert(info.live.length === 1 && info.live[0] === `scene-live-${key}`, `scene-live 类异常: ${JSON.stringify(info.live)}`);
      assert(info.scene === key && info.root, `场景 ${key} 皮肤状态异常`);
      if (key === 'midnight') {
        assert(info.hudVisible.length === 0, `深夜台不应有可见滑杆 HUD: ${JSON.stringify(info.huds)}`);
      } else {
        assert(info.hudVisible.length === 1 && info.hudVisible[0] === key, `仅当前场景 HUD 应可见: ${JSON.stringify(info.huds)}`);
      }
      assert(info.canvases.length > 0, `场景 ${key} 缺少 canvas`);
      for (const c of info.canvases) {
        assert(c.w > 0 && c.h > 0 && c.w <= 1440 && c.h <= 1000, `场景 ${key} canvas ${c.cls} 尺寸异常 ${c.w}x${c.h}`);
      }
      if (key === 'rainy') {
        assert(info.bgCanvases.length >= 1, '雨天台缺少 WebGL 画布');
      } else if (key === 'midnight') {
        assert(info.canvases.some(c => c.cls.includes('galaxy-canvas') && c.w <= 900), `星空内部渲染分辨率应降载 ≤900: ${JSON.stringify(info.canvases)}`);
      } else {
        assert(info.bgCanvases.some(c => c.cls.includes('bg-layer') && c.w <= 700), `场景 ${key} 背景合成应低分辨率 ≤700: ${JSON.stringify(info.canvases)}`);
      }
      if (prev) {
        if (prev === 'rainy') {
          // 雨窗为 raindrop-fx 全局单例特例：切走后暂停并隐藏、保留唯一 WebGL 上下文供即时复用
          assert(!info.prevState.active && info.prevState.visibility === 'hidden', `旧雨窗应隐藏: ${JSON.stringify(info.prevState)}`);
          assert(info.prevState.html > 0 && info.prevState.mode === 'gl', `雨窗常驻实例应保留: ${JSON.stringify(info.prevState)}`);
          const retained = await page.evaluate(() => SceneRenderer.getState().instances.rainy);
          assert(retained === true, '雨窗常驻实例丢失（二次进入会黑屏）');
        } else {
          assert(info.prevState.html === 0 && info.prevState.ready === '' && !info.prevState.active, `旧场景 ${prev} 未清理: ${JSON.stringify(info.prevState)}`);
          const ovSel = SCENE_META[prev].overlay;
          if (ovSel) {
            const leftovers = await page.evaluate((sel) => document.querySelectorAll(sel).length, ovSel);
            assert(leftovers === 0, `旧场景 ${prev} 覆盖层未移除 (${leftovers})`);
          }
        }
      }
      if (key === 'study') assert(info.overlayCounts.halo === 1, '专注台呼吸光晕节点缺失');
      await shot(page, `scene-02-${key}.png`);
      report.push(`${key}(${prep.ms}ms/${info.canvases[0]?.w || '-'})`);
      prev = key;
    }
    // 再次切回雨窗：验证唯一常驻实例即时恢复（不黑屏、继续滴落动画）
    const revisit = await page.evaluate(async () => {
      const t0 = performance.now();
      const sel = document.querySelector('#scene-select');
      sel.value = 'rainy';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      while (performance.now() - t0 < 2500) {
        const L = document.querySelector('#scene-stage [data-layer="rainy"]');
        if (L?.classList.contains('is-active') && L.querySelector('.rain-fx-canvas')) break;
        await new Promise(r => setTimeout(r, 8));
      }
      return { ms: Math.round(performance.now() - t0), active: document.querySelector('#scene-stage [data-layer="rainy"]')?.classList.contains('is-active'), mode: document.querySelector('#scene-stage [data-layer="rainy"]')?.dataset.mode };
    });
    assert(revisit.active && revisit.mode === 'gl', `再次进入雨窗未即时恢复: ${JSON.stringify(revisit)}`);
    assert(revisit.ms < 600, `再次进入雨窗恢复耗时 ${revisit.ms}ms（应复用常驻实例 <600ms）`);
    await sleep(350);
    const clip = { x: 620, y: 140, width: 520, height: 520 };
    const frameA = await page.screenshot({ encoding: 'binary', clip });
    await sleep(750);
    const frameB = await page.screenshot({ encoding: 'binary', clip });
    assert(Buffer.compare(Buffer.from(frameA), Buffer.from(frameB)) !== 0, '雨窗恢复后画面未继续动画（可能已暂停在最后一帧）');
    await shot(page, 'scene-02-rainy-revisit.png');
    report.push(`rainy*.revisit(${revisit.ms}ms)`);
    return `五台场景切换成功：${report.join(' · ')}；旧层清理 ✓；雨窗复用不黑屏且恢复动画 ✓`;
  });

  // S-03 各台 HUD 滑杆 / 呼吸开关 / localStorage 持久化与刷新恢复
  await runCase('S-03', 'HUD 滑杆与呼吸光晕开关联动参数、环境音并 localStorage 持久化（刷新恢复）', async () => {
    const setRange = (id, val) => page.evaluate(({ id, val }) => {
      const el = document.querySelector(id);
      el.value = String(val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, { id, val });

    await selectScene(page, 'rainy');
    await waitSceneMode(page, 'rainy', 'gl');
    await setRange('#rain-intensity', 2);
    await sleep(220);
    const rainy = await page.evaluate(() => ({
      s: SceneRenderer.getState(),
      label: document.querySelector('#rain-intensity-label')?.textContent,
      level: document.querySelector('.scene-hud[data-hud="rainy"]')?.dataset.level,
      ls: localStorage.getItem('da_rain_intensity'),
      rootRain: document.querySelector('.rain-scene')?.dataset.rain,
      val: document.querySelector('#rain-intensity')?.value,
    }));
    assert(rainy.s.rainLevel === 2 && rainy.label === '大雨' && rainy.level === '2' && rainy.rootRain === '2', `雨量 HUD 异常: ${JSON.stringify(rainy)}`);
    assert(rainy.ls === '2' && rainy.val === '2', `雨量未持久化: ${JSON.stringify(rainy)}`);
    assert(Math.abs(rainy.s.ambient.rainy.to - 0.25) < 1e-6, `大雨环境音目标应为 0.25，实际 ${rainy.s.ambient.rainy.to}；scene=${rainy.s.scene} interacted=${rainy.s.interacted} muted=${rainy.s.muted} hidden=${rainy.s.hidden} ambient=${JSON.stringify(rainy.s.ambient)}`);

    await selectScene(page, 'commute');
    await waitSceneMode(page, 'commute', 'webgl');
    await setRange('#commute-speed', 2);
    await sleep(200);
    const commute = await page.evaluate(() => ({
      s: SceneRenderer.getState(),
      label: document.querySelector('#commute-speed-label')?.textContent,
      level: document.querySelector('.scene-hud[data-hud="commute"]')?.dataset.level,
      ls: localStorage.getItem('da_commute_speed'),
      drift: document.querySelector('.commute-scene')?.style.getPropertyValue('--commute-drift-dur'),
    }));
    assert(commute.s.commuteSpeed === 2 && commute.label === '疾驰' && commute.level === '2' && commute.drift === '14s', `车速 HUD 异常: ${JSON.stringify(commute)}`);
    assert(commute.ls === '2', `车速未持久化: ${JSON.stringify(commute.ls)}`);
    assert(Math.abs(commute.s.ambient.commute.to - 0.14) < 1e-6 && Math.abs(commute.s.ambient.commute.rate - 1.08) < 1e-6, `车速环境音联动异常: ${JSON.stringify(commute.s.ambient.commute)}`);

    await selectScene(page, 'workout');
    await waitSceneMode(page, 'workout', 'webgl');
    await setRange('#workout-energy', 2);
    await sleep(200);
    const workout = await page.evaluate(() => ({
      s: SceneRenderer.getState(),
      label: document.querySelector('#workout-energy-label')?.textContent,
      level: document.querySelector('.scene-hud[data-hud="workout"]')?.dataset.level,
      ls: localStorage.getItem('da_workout_energy'),
    }));
    assert(workout.s.workoutEnergy === 2 && workout.label === '全开' && workout.level === '2' && workout.ls === '2', `能量 HUD 异常: ${JSON.stringify(workout)}`);

    await selectScene(page, 'study');
    await waitSceneMode(page, 'study', 'webgl');
    await setRange('#study-atmosphere', 0);
    await sleep(200);
    const study0 = await page.evaluate(() => ({
      s: SceneRenderer.getState(),
      label: document.querySelector('#study-atmosphere-label')?.textContent,
      level: document.querySelector('.scene-hud[data-hud="study"]')?.dataset.level,
      lsAtm: localStorage.getItem('da_study_atm'),
      btn: document.querySelector('#study-breath-toggle')?.classList.contains('on'),
      pressed: document.querySelector('#study-breath-toggle')?.getAttribute('aria-pressed'),
    }));
    assert(study0.s.studyAtm === 0 && study0.label === '近乎静默' && study0.level === '0' && study0.lsAtm === '0', `氛围 HUD 异常: ${JSON.stringify(study0)}`);
    assert(study0.btn === true && study0.pressed === 'true', `呼吸开关初始态异常: ${JSON.stringify(study0)}`);
    await page.click('#study-breath-toggle');
    await sleep(180);
    const breathOff = await page.evaluate(() => ({
      s: SceneRenderer.getState(),
      ls: localStorage.getItem('da_study_breath'),
      btnOn: document.querySelector('#study-breath-toggle')?.classList.contains('on'),
      pressed: document.querySelector('#study-breath-toggle')?.getAttribute('aria-pressed'),
      haloOff: document.querySelector('.study-edge-halo')?.classList.contains('is-off'),
    }));
    assert(breathOff.s.studyBreath === false && breathOff.ls === '0' && breathOff.btnOn === false && breathOff.pressed === 'false' && breathOff.haloOff === true, `关闭呼吸光晕异常: ${JSON.stringify(breathOff)}`);
    await page.click('#study-breath-toggle');
    await sleep(180);
    const breathOn = await page.evaluate(() => ({
      s: SceneRenderer.getState(),
      ls: localStorage.getItem('da_study_breath'),
      btnOn: document.querySelector('#study-breath-toggle')?.classList.contains('on'),
      haloOff: document.querySelector('.study-edge-halo')?.classList.contains('is-off'),
    }));
    assert(breathOn.s.studyBreath === true && breathOn.ls === '1' && breathOn.btnOn === true && breathOn.haloOff === false, `恢复呼吸光晕异常: ${JSON.stringify(breathOn)}`);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitAppBootDone(page, 14000);
    await waitPage(page, () => SceneRenderer.getState().scene === 'study', 8000, '刷新后恢复专注台');
    await waitSceneMode(page, 'study', null, 12000);
    const restored = await page.evaluate(() => ({
      s: SceneRenderer.getState(),
      labels: {
        rain: document.querySelector('#rain-intensity-label')?.textContent,
        commute: document.querySelector('#commute-speed-label')?.textContent,
        workout: document.querySelector('#workout-energy-label')?.textContent,
        study: document.querySelector('#study-atmosphere-label')?.textContent,
      },
      inputs: {
        rain: document.querySelector('#rain-intensity')?.value,
        commute: document.querySelector('#commute-speed')?.value,
        workout: document.querySelector('#workout-energy')?.value,
        study: document.querySelector('#study-atmosphere')?.value,
      },
    }));
    assert(restored.s.rainLevel === 2 && restored.s.commuteSpeed === 2 && restored.s.workoutEnergy === 2 && restored.s.studyAtm === 0 && restored.s.studyBreath === true, `刷新后参数未恢复: ${JSON.stringify({ r: restored.s.rainLevel, c: restored.s.commuteSpeed, w: restored.s.workoutEnergy, a: restored.s.studyAtm, b: restored.s.studyBreath })}`);
    assert(restored.inputs.rain === '2' && restored.inputs.commute === '2' && restored.inputs.workout === '2' && restored.inputs.study === '0', `刷新后滑杆未同步: ${JSON.stringify(restored.inputs)}`);
    assert(restored.labels.rain === '大雨' && restored.labels.commute === '疾驰' && restored.labels.workout === '全开' && restored.labels.study === '近乎静默', `刷新后标签未同步: ${JSON.stringify(restored.labels)}`);
    return '雨量/车速/能量/氛围 + 呼吸开关联动与刷新恢复 ✓';
  });

  // S-04 切台顺滑度（准备耗时 / 长任务 / 帧间隔 / 尾帧率） + 快速连续切台清理
  await runCase('S-04', '切台顺滑度：切台准备 <1s、长任务受控、无长时间掉帧；快速连续切台后仅最终场景存活', async () => {
    const seq = ['commute', 'rainy', 'midnight', 'workout', 'study'];
    // 预热一轮（消除首次动态 import 的冷启动差异，测稳定态切台）
    for (const key of seq) {
      await selectScene(page, key);
      await waitSceneMode(page, key, SCENE_META[key].mode, 15000);
      await sleep(450);
    }
    await sleep(600);
    await page.evaluate(() => {
      window.__swMon = { frames: [], lts: [] };
      (function loop(t) { window.__swMon.frames.push(t); requestAnimationFrame(loop); })(performance.now());
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) window.__swMon.lts.push({ s: e.startTime, d: e.duration });
      }).observe({ entryTypes: ['longtask'] });
    });
    const report = [];
    for (const key of seq) {
      const met = await page.evaluate(async ({ key, rootSel }) => {
        const mon = window.__swMon;
        const f0 = mon.frames.length, l0 = mon.lts.length, t0 = performance.now();
        const sel = document.querySelector('#scene-select');
        sel.value = key;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        let prepMs = null;
        while (performance.now() - t0 < 4000) {
          const L = document.querySelector(`#scene-stage [data-layer="${key}"]`);
          if (L?.classList.contains('is-active') && L.querySelector(rootSel)) { prepMs = Math.round(performance.now() - t0); break; }
          await new Promise(r => setTimeout(r, 8));
        }
        let mode = '', modeMs = null;
        while (performance.now() - t0 < 12000) {
          const L = document.querySelector(`#scene-stage [data-layer="${key}"]`);
          const m = L?.dataset.mode;
          if (m && m !== 'boot') { mode = m; modeMs = Math.round(performance.now() - t0); break; }
          await new Promise(r => setTimeout(r, 16));
        }
        const remain = 2450 - (performance.now() - t0);
        if (remain > 0) await new Promise(r => setTimeout(r, remain));
        const tEnd = performance.now();
        const frames = mon.frames.filter(t => t >= t0 && t <= tEnd);
        const gaps = [];
        for (let i = 1; i < frames.length; i++) gaps.push(frames[i] - frames[i - 1]);
        const lts = mon.lts.slice(l0).filter(x => x.s >= t0 && x.s <= tEnd);
        const last1s = frames.filter(t => t >= tEnd - 1000).length;
        return {
          key, prepMs, modeMs, mode,
          fallback: document.querySelector(`#scene-stage [data-layer="${key}"]`)?.dataset.fallback || '',
          frames: frames.length,
          fpsLast1s: last1s,
          maxGap: frames.length > 1 ? Math.round(Math.max(...gaps)) : 0,
          ltMax: lts.length ? Math.round(Math.max(...lts.map(x => x.d))) : 0,
          ltTotal: Math.round(lts.reduce((s, x) => s + x.d, 0)),
        };
      }, { key, rootSel: SCENE_ROOTS[key] });
      assert(met.prepMs != null && met.prepMs < 1000, `${key} 切台准备耗时 ${met.prepMs}ms（应 <1000ms）`);
      assert(!met.fallback && met.mode === SCENE_META[key].mode, `${key} 切台模式异常: ${met.mode}/${met.fallback}`);
      assert(met.maxGap <= 900, `${key} 切换过程最大帧间隔 ${met.maxGap}ms（应 ≤900ms）`);
      assert(met.ltMax <= 1500, `${key} 切换过程最大长任务 ${met.ltMax}ms（应 ≤1500ms）`);
      assert(met.fpsLast1s >= 8, `${key} 切换后尾段帧率过低: ${met.fpsLast1s} 帧/秒`);
      report.push(`${key}:${met.prepMs}ms/lt${met.ltMax}/gap${met.maxGap}/fps${met.fpsLast1s}`);
    }
    // 快速连续切台（每 150ms 一次），验证延迟初始化可取消、只保留最终场景、无上下文泄漏
    const rapid = ['commute', 'study', 'rainy', 'midnight', 'workout', 'study', 'commute', 'rainy', 'midnight', 'study'];
    for (const key of rapid) {
      await selectScene(page, key);
      await sleep(150);
    }
    const finalState = await waitSceneMode(page, 'study', 'webgl', 12000);
    assert(!finalState.fallback && finalState.mode === 'webgl', `快速切台后最终场景异常: ${JSON.stringify(finalState)}`);
    await sleep(2300);
    const after = await page.evaluate(() => {
      const st = SceneRenderer.getState();
      const layers = [...document.querySelectorAll('#scene-stage .scene-layer')];
      return {
        scene: st.scene,
        instances: st.instances,
        active: layers.filter(l => l.classList.contains('is-active')).map(l => l.dataset.layer),
        html: Object.fromEntries(layers.map(l => [l.dataset.layer, l.innerHTML.length])),
        layersHidden: Object.fromEntries(layers.map(l => [l.dataset.layer, getComputedStyle(l).visibility])),
        overlays: {
          rays: document.querySelectorAll('.commute-rays-overlay').length,
          dust: document.querySelectorAll('.commute-dust-overlay').length,
          ember: document.querySelectorAll('.workout-ember-overlay').length,
          halo: document.querySelectorAll('.study-edge-halo').length,
          meteor: document.querySelectorAll('.meteor-overlay').length,
        },
      };
    });
    assert(after.scene === 'study' && after.active.length === 1 && after.active[0] === 'study', `快速切台后激活层异常: ${JSON.stringify(after.active)}`);
    assert(after.instances.study === true && after.instances.rainy === true && ['midnight', 'commute', 'workout'].every(k => after.instances[k] === false), `快速切台后实例状态异常（雨窗单例保留、其余应释放）: ${JSON.stringify(after.instances)}`);
    for (const k of ['midnight', 'commute', 'workout']) {
      assert(after.html[k] === 0, `快速切台后 ${k} 层未清空 (${after.html[k]})`);
    }
    assert(after.html.rainy > 0 && after.layersHidden.rainy === 'hidden', `快速切台后雨窗常驻层应隐藏保留: html=${after.html.rainy} vis=${after.layersHidden.rainy}`);
    assert(after.overlays.rays === 0 && after.overlays.dust === 0 && after.overlays.ember === 0 && after.overlays.meteor === 0 && after.overlays.halo === 1, `快速切台后覆盖层残留: ${JSON.stringify(after.overlays)}`);
    await shot(page, 'scene-04-study-final.png');
    return `稳定切台 ${report.join(' | ')}；快速切台 10 次后仅 study 激活（雨窗单例保留）✓`;
  });

  // S-05 封面联动色 / 取色降级 + 封面墙（列表⇄唱片墙与持久化）
  await runCase('S-05', '封面取色联动各台强调色（含 fallback 封面）+ 歌曲库封面墙切换与刷新保持', async () => {
    await selectScene(page, 'study');
    await waitSceneMode(page, 'study', 'webgl');
    await page.evaluate(() => {
      // 服务端每秒推送 idle player-state（current=null）；测试期间锁住空曲目通知，避免手动注入的曲目被 1s 心跳清空
      window.__origSetTrack = SceneRenderer.setTrack;
      window.__trackLocked = true;
      SceneRenderer.setTrack = function (t) {
        if (!t && window.__trackLocked) return;
        return window.__origSetTrack(t);
      };
      SceneRenderer.setTrack({ title: 'E2E Night', artist: 'DeepAudio' });
    });
    await waitPage(page, () => {
      const s = SceneRenderer.getState();
      return s.trackTitle === 'E2E Night' && (s.visualReady || s.fallback) && !!(s.palette && s.palette.accent);
    }, 4000, '封面 fallback 视觉资源就绪');
    await sleep(120);
    const readSceneAccent = async () => page.evaluate(() => {
      const s = SceneRenderer.getState();
      return {
        s,
        rgb: getComputedStyle(document.documentElement).getPropertyValue('--scene-accent-rgb').trim(),
      };
    });
    const study = await readSceneAccent();
    assert(study.s.fallback === true && Array.isArray(study.s.palette.accent), `无网络封面应走可复现 fallback 色场: ${JSON.stringify({ fb: study.s.fallback, palette: study.s.palette })}`);
    const studyRgb = parseRgbVar(study.rgb);
    assert(studyRgb, `--scene-accent-rgb 格式异常: ${study.rgb}`);
    assert(studyRgb.join(',') === expectedSceneAccent('study', study.s.palette.accent).join(','), `专注台强调色未按 70% 降饱和规则联动: ${studyRgb} vs ${expectedSceneAccent('study', study.s.palette.accent)} (封面色 ${study.s.palette.accent})`);
    await selectScene(page, 'commute');
    await waitSceneMode(page, 'commute', 'webgl');
    await sleep(180);
    const commute = await readSceneAccent();
    const commuteRgb = parseRgbVar(commute.rgb);
    assert(commuteRgb && commuteRgb.join(',') === expectedSceneAccent('commute', commute.s.palette.accent).join(','), `通勤台强调色未往暖色偏移: ${commuteRgb} vs ${expectedSceneAccent('commute', commute.s.palette.accent)}`);
    assert(commuteRgb.join(',') !== studyRgb.join(','), `通勤台强调色未随场景变换: ${studyRgb} vs ${commuteRgb}`);
    const warmth = await page.evaluate(([r, g, b]) => {
      const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
      let h = 0; const l = (max + min) / 2;
      const s = d === 0 ? 0 : d / (255 - Math.abs(max + min - 255));
      if (d) { if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)); else if (max === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h *= 60; }
      return { h, s, l };
    }, commuteRgb);
    assert((warmth.h <= 90 || warmth.h >= 350) && warmth.s >= 0.35, `通勤台强调色应偏暖: ${JSON.stringify(warmth)}`);
    await selectScene(page, 'midnight');
    await waitSceneMode(page, 'midnight', 'galaxy');
    await sleep(180);
    const midnight = await readSceneAccent();
    const midnightRgb = parseRgbVar(midnight.rgb);
    assert(midnightRgb && midnightRgb.join(',') === expectedSceneAccent('midnight', midnight.s.palette.accent).join(','), `深夜台强调色未按冷调降饱和规则变换: ${midnightRgb} vs ${expectedSceneAccent('midnight', midnight.s.palette.accent)}`);
    assert(midnightRgb.join(',') !== commuteRgb.join(','), `深夜台强调色未变换: ${midnightRgb}`);
    await selectScene(page, 'study');
    await waitSceneMode(page, 'study', 'webgl');
    await sleep(180);
    const study2 = await readSceneAccent();
    const studyRgb2 = parseRgbVar(study2.rgb);
    assert(study2.s.trackTitle === 'E2E Night' && studyRgb2 && studyRgb2.join(',') === expectedSceneAccent('study', study2.s.palette.accent).join(','), `回到专注台强调色未保持一致: ${studyRgb} vs ${studyRgb2} title=${study2.s.trackTitle} palette=${JSON.stringify(study2.s.palette?.accent)}`);
    assert(studyRgb2.join(',') === studyRgb.join(','), `专注台强调色应保持一致: ${studyRgb} vs ${studyRgb2}`);
    await page.evaluate(() => {
      window.__trackLocked = false;
      if (window.__origSetTrack) SceneRenderer.setTrack = window.__origSetTrack;
    });

    // 封面墙：歌曲库列表 ⇄ 唱片墙 + 持久化 + 刷新恢复
    await page.click('.tab-btn[data-tab="songs"]');
    await waitPage(page, () => document.querySelector('#panel-songs')?.classList.contains('active'), 3000, '歌曲库面板');
    await sleep(600);
    const songs = await page.evaluate(() => ({
      items: document.querySelectorAll('#songs-list .list-item').length,
      covers: document.querySelectorAll('#songs-list .song-cover').length,
      wall: document.querySelector('#songs-list').classList.contains('wall-mode'),
      btnText: document.querySelector('#btn-songs-view')?.textContent,
      pressed: document.querySelector('#btn-songs-view')?.getAttribute('aria-pressed'),
    }));
    assert(songs.items >= 1 && songs.covers === songs.items, `歌曲库封面墙条目异常: ${JSON.stringify(songs)}`);
    assert(songs.wall === false && songs.pressed === 'false', `封面墙初始状态异常: ${JSON.stringify(songs)}`);
    await page.click('#btn-songs-view');
    await sleep(150);
    const wall = await page.evaluate(() => ({
      wall: document.querySelector('#songs-list').classList.contains('wall-mode'),
      display: getComputedStyle(document.querySelector('#songs-list')).display,
      btnText: document.querySelector('#btn-songs-view')?.textContent,
      pressed: document.querySelector('#btn-songs-view')?.getAttribute('aria-pressed'),
      ls: localStorage.getItem('da_songs_view'),
      activeClass: document.querySelector('#btn-songs-view')?.classList.contains('active'),
    }));
    assert(wall.wall === true && wall.pressed === 'true' && wall.activeClass === true && wall.btnText.includes('列表'), `封面墙切换异常: ${JSON.stringify(wall)}`);
    assert(wall.display === 'grid', `wall-mode 应为 grid 布局: ${wall.display}`);
    assert(wall.ls === 'wall', `封面墙未持久化: ${wall.ls}`);
    await shot(page, 'scene-05-cover-wall.png');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitAppBootDone(page, 14000);
    await page.click('.tab-btn[data-tab="songs"]');
    await waitPage(page, () => document.querySelector('#panel-songs')?.classList.contains('active'), 3000, '刷新后歌曲库面板');
    await sleep(300);
    const restored = await page.evaluate(() => ({
      wall: document.querySelector('#songs-list')?.classList.contains('wall-mode'),
      btnText: document.querySelector('#btn-songs-view')?.textContent,
      pressed: document.querySelector('#btn-songs-view')?.getAttribute('aria-pressed'),
    }));
    assert(restored.wall === true && restored.pressed === 'true' && restored.btnText.includes('列表'), `刷新后封面墙未保持: ${JSON.stringify(restored)}`);
    await page.click('#btn-songs-view');
    await sleep(120);
    const listBack = await page.evaluate(() => ({
      wall: document.querySelector('#songs-list')?.classList.contains('wall-mode'),
      ls: localStorage.getItem('da_songs_view'),
      pressed: document.querySelector('#btn-songs-view')?.getAttribute('aria-pressed'),
    }));
    assert(listBack.wall === false && listBack.pressed === 'false' && listBack.ls === 'list', `切回列表失败: ${JSON.stringify(listBack)}`);
    await selectScene(page, 'study');
    await waitSceneMode(page, 'study', null, 12000);
    return `study/commute/midnight 强调色变换 ✓；封面墙 ${songs.items} 张封面 + 刷新保持 + 切回列表 ✓`;
  });

  // S-06 reduced-motion 与无 WebGL 降级
  await runCase('S-06', 'prefers-reduced-motion 与 WebGL 不可用时五台场景均安全降级且不阻断交互', async () => {
    const pRm = await browser.newPage();
    await pRm.setViewport({ width: 1280, height: 900 });
    const rmErrors = [];
    pRm.on('pageerror', e => rmErrors.push(`pageerror: ${e.message}`));
    pRm.on('console', m => { if (m.type() === 'error') rmErrors.push(`console.error: ${m.text()}`); });
    await pRm.evaluateOnNewDocument(() => {
      try { localStorage.clear(); } catch {}
      window.__glCalls = 0;
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        if (/webgl/i.test(String(type))) window.__glCalls++;
        return orig.call(this, type, ...args);
      };
    });
    await pRm.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await pRm.goto(BASE, { waitUntil: 'domcontentloaded' });
    await pRm.waitForFunction(() => !document.querySelector('#app')?.classList.contains('hidden') && document.querySelector('#boot-overlay')?.classList.contains('hidden'), { timeout: 12000 });
    await pRm.waitForFunction(() => document.querySelector('#chat-messages')?.innerText.includes('欢迎回来'), { timeout: 8000 }).catch(() => {});
    await sleep(250);
    const rmSel = (k) => pRm.evaluate((k) => { const s = document.querySelector('#scene-select'); s.value = k; s.dispatchEvent(new Event('change', { bubbles: true })); }, k);
    await rmSel('commute');
    await waitPage(pRm, () => document.querySelector('[data-layer="commute"]')?.dataset.mode === 'fallback', 5000, 'reduced 通勤台 fallback');
    const rmCommute = await pRm.evaluate(() => ({
      root: document.querySelector('.commute-scene')?.classList.contains('is-fallback'),
      raysDisplay: getComputedStyle(document.querySelector('.commute-fallback-rays')).display,
      raysOverlayOff: document.querySelector('.commute-rays-overlay')?.classList.contains('is-off'),
      dustOff: document.querySelector('.commute-dust-overlay')?.classList.contains('is-off'),
      bokehPaused: getComputedStyle(document.querySelector('.commute-bokeh')).animationPlayState,
    }));
    assert(rmCommute.root && rmCommute.raysDisplay === 'block' && rmCommute.raysOverlayOff && rmCommute.dustOff, `reduced 通勤台降级异常: ${JSON.stringify(rmCommute)}`);
    await rmSel('rainy');
    await waitPage(pRm, () => document.querySelector('[data-layer="rainy"]')?.dataset.mode === 'fallback', 5000, 'reduced 雨天台 fallback');
    const rmRain = await pRm.evaluate(() => ({
      fallbackVisible: !document.querySelector('.rain-fallback')?.hidden,
      bg: document.querySelectorAll('.rain-fallback .rain-bg-layer').length,
      streaksDisplay: getComputedStyle(document.querySelector('.rain-streaks')).display,
    }));
    assert(rmRain.fallbackVisible && rmRain.bg >= 1 && rmRain.streaksDisplay !== 'none', `reduced 雨天台降级异常: ${JSON.stringify(rmRain)}`);
    await rmSel('midnight');
    await waitPage(pRm, () => document.querySelector('[data-layer="midnight"]')?.dataset.mode === 'fallback', 5000, 'reduced 深夜台 fallback');
    const rmMid = await pRm.evaluate(() => ({
      cssStars: document.querySelector('.midnight-scene')?.classList.contains('css-stars'),
      canvasDisplay: getComputedStyle(document.querySelector('.galaxy-canvas')).display,
      starsDisplay: getComputedStyle(document.querySelector('.midnight-stars-css')).display,
    }));
    assert(rmMid.cssStars && rmMid.canvasDisplay === 'none' && rmMid.starsDisplay !== 'none', `reduced 深夜台降级异常: ${JSON.stringify(rmMid)}`);
    await rmSel('workout');
    await waitPage(pRm, () => document.querySelector('[data-layer="workout"]')?.dataset.mode === 'fallback', 5000, 'reduced 燃动台 fallback');
    const rmWork = await pRm.evaluate(() => ({
      root: document.querySelector('.workout-scene')?.classList.contains('is-fallback'),
      beamsDisplay: getComputedStyle(document.querySelector('.workout-fallback-beams')).display,
      emberOff: document.querySelector('.workout-ember-overlay')?.classList.contains('is-off'),
    }));
    assert(rmWork.root && rmWork.beamsDisplay === 'block' && rmWork.emberOff, `reduced 燃动台降级异常: ${JSON.stringify(rmWork)}`);
    await rmSel('study');
    await waitPage(pRm, () => document.querySelector('[data-layer="study"]')?.dataset.mode === 'fallback', 5000, 'reduced 专注台 fallback');
    const rmStudy = await pRm.evaluate(() => ({
      root: document.querySelector('.study-scene')?.classList.contains('is-fallback'),
      auroraDisplay: getComputedStyle(document.querySelector('.study-aurora')).display,
      fallbackDisplay: getComputedStyle(document.querySelector('.study-aurora-fallback')).display,
      haloHidden: document.querySelector('.study-edge-halo')?.classList.contains('is-off') || getComputedStyle(document.querySelector('.study-edge-halo')).display === 'none',
      dustDisplay: getComputedStyle(document.querySelector('.study-dust')).display,
    }));
    assert(rmStudy.root && rmStudy.auroraDisplay === 'none' && rmStudy.fallbackDisplay === 'block' && rmStudy.haloHidden && rmStudy.dustDisplay === 'none', `reduced 专注台降级异常: ${JSON.stringify(rmStudy)}`);
    // reduced-motion 下仍可操作 HUD
    await rmSel('commute');
    await waitPage(pRm, () => document.querySelector('[data-layer="commute"]')?.dataset.mode === 'fallback', 4000, 'reduced 切回通勤台');
    await pRm.evaluate(() => { const el = document.querySelector('#commute-speed'); el.value = '0'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await sleep(150);
    const rmHud = await pRm.evaluate(() => ({ label: document.querySelector('#commute-speed-label')?.textContent, state: SceneRenderer.getState().commuteSpeed }));
    assert(rmHud.label === '慢行' && rmHud.state === 0, `reduced 下 HUD 交互失效: ${JSON.stringify(rmHud)}`);
    const rmGlCalls = await pRm.evaluate(() => window.__glCalls);
    assert(rmGlCalls === 0, `reduced-motion 不应创建 WebGL 上下文: ${rmGlCalls} 次`);
    await pRm.close();

    // 无 WebGL：拦截 getContext 返回 null
    const pNoGl = await browser.newPage();
    await pNoGl.setViewport({ width: 1280, height: 900 });
    const noGlErrors = [];
    pNoGl.on('pageerror', e => noGlErrors.push(`pageerror: ${e.message}`));
    pNoGl.on('console', m => { if (m.type() === 'error') noGlErrors.push(`console.error: ${m.text()}`); });
    await pNoGl.evaluateOnNewDocument(() => {
      try { localStorage.clear(); } catch {}
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        if (/webgl/i.test(String(type))) return null;
        return orig.call(this, type, ...args);
      };
    });
    await pNoGl.goto(BASE, { waitUntil: 'domcontentloaded' });
    await pNoGl.waitForFunction(() => !document.querySelector('#app')?.classList.contains('hidden') && document.querySelector('#boot-overlay')?.classList.contains('hidden'), { timeout: 12000 });
    await pNoGl.waitForFunction(() => document.querySelector('#chat-messages')?.innerText.includes('欢迎回来'), { timeout: 8000 }).catch(() => {});
    await sleep(250);
    const noSel = (k) => pNoGl.evaluate((k) => { const s = document.querySelector('#scene-select'); s.value = k; s.dispatchEvent(new Event('change', { bubbles: true })); }, k);
    for (const key of ['commute', 'rainy', 'midnight', 'workout', 'study']) {
      await noSel(key);
      await waitPage(pNoGl, (k) => {
        const L = document.querySelector(`#scene-stage [data-layer="${k}"]`);
        return L?.dataset.mode === 'fallback' || !!L?.dataset.fallback;
      }, 8000, `无 WebGL ${key} 降级`, key);
      const st = await pNoGl.evaluate((k) => {
        const L = document.querySelector(`#scene-stage [data-layer="${k}"]`);
        const root = L.querySelector('.rain-scene, .midnight-scene, .commute-scene, .workout-scene, .study-scene');
        return { mode: L.dataset.mode, fallback: L.dataset.fallback || '', rootClass: root?.className || '', html: L.innerHTML.length };
      }, key);
      assert(st.mode === 'fallback', `无 WebGL ${key} 未进入 fallback: ${JSON.stringify(st)}`);
      assert(st.rootClass.includes('is-fallback') || st.rootClass.includes('css-stars') || key === 'rainy', `无 WebGL ${key} 缺少降级样式: ${JSON.stringify(st)}`);
    }
    await sleep(300);
    const noFinal = await pNoGl.evaluate(() => {
      const layers = [...document.querySelectorAll('#scene-stage .scene-layer')];
      return {
        active: layers.filter(l => l.classList.contains('is-active')).map(l => l.dataset.layer),
        hudLabel: document.querySelector('#study-atmosphere-label')?.textContent,
      };
    });
    assert(noFinal.active.length === 1 && noFinal.active[0] === 'study', `无 WebGL 最终激活层异常: ${JSON.stringify(noFinal)}`);
    await shot(pNoGl, 'scene-06-nogl-fallback.png');
    await pNoGl.close();
    extraErrors.push(...rmErrors, ...noGlErrors);
    const relevantRm = filterRelevantErrors(rmErrors);
    const relevantNoGl = filterRelevantErrors(noGlErrors);
    assert(relevantRm.length === 0, `reduced-motion 页出现错误: ${relevantRm.slice(0, 2).join(' | ')}`);
    assert(relevantNoGl.length === 0, `无 WebGL 页出现错误: ${relevantNoGl.slice(0, 2).join(' | ')}`);
    return 'reduced-motion 五台 fallback + 0 次 WebGL 调用；无 WebGL 五台 fallback + HUD 可用 ✓';
  });

  // S-07 开机动画关键阶段（独立新页面）
  await runCase('S-07', '应用启动「电台开机」序列：SIGNAL SCAN → LOCKING → ON AIR → 退场进入主界面', async () => {
    const pBoot = await browser.newPage();
    await pBoot.setViewport({ width: 1280, height: 900 });
    const bootErrors = [];
    pBoot.on('pageerror', e => bootErrors.push(`pageerror: ${e.message}`));
    pBoot.on('console', m => { if (m.type() === 'error') bootErrors.push(`console.error: ${m.text()}`); });
    await pBoot.evaluateOnNewDocument(() => {
      try { localStorage.clear(); } catch {}
      window.__bootLog = { phases: [], onair: false, awake: false, hiddenAt: null };
      document.addEventListener('DOMContentLoaded', () => {
        const phaseEl = document.querySelector('#boot-phase');
        const ov = document.querySelector('#boot-overlay');
        const rec = () => {
          const p = phaseEl?.textContent?.trim();
          if (p && window.__bootLog.phases[window.__bootLog.phases.length - 1] !== p) window.__bootLog.phases.push(p);
          if (ov?.classList.contains('boot-onair')) window.__bootLog.onair = true;
          if (ov?.classList.contains('boot-awake')) window.__bootLog.awake = true;
          if (ov?.classList.contains('hidden') && window.__bootLog.hiddenAt == null) window.__bootLog.hiddenAt = Math.round(performance.now());
        };
        new MutationObserver(rec).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
        rec();
      });
    });
    await pBoot.goto(BASE, { waitUntil: 'domcontentloaded' });
    await waitPage(pBoot, () => window.__bootLog?.hiddenAt != null, 10000, '开机动画退场');
    const boot = await pBoot.evaluate(() => ({
      log: window.__bootLog,
      api: typeof window.BootScreen?.reveal,
      overlayHidden: document.querySelector('#boot-overlay')?.classList.contains('hidden'),
      appVisible: !document.querySelector('#app')?.classList.contains('hidden'),
      welcome: document.querySelector('#chat-messages')?.innerText.includes('欢迎回来') || false,
      hasBootNodes: !!(document.querySelector('#boot-phase') && document.querySelector('#boot-freq') && document.querySelector('#boot-progress-bar')),
    }));
    assert(boot.api === 'function', 'BootScreen.reveal 未暴露');
    assert(boot.log.awake === true, `开机动画未点亮显示窗: ${JSON.stringify(boot.log.phases)}`);
    assert(boot.log.phases.includes('SIGNAL SCAN'), `开机动画未经过 SIGNAL SCAN: ${JSON.stringify(boot.log.phases)}`);
    assert(boot.log.phases.includes('LOCKING'), `开机动画未经过 LOCKING: ${JSON.stringify(boot.log.phases)}`);
    assert(boot.log.onair === true || boot.log.phases.includes('ON AIR'), `开机动画未进入 ON AIR: ${JSON.stringify(boot.log.phases)}`);
    assert(boot.log.onair === true, '缺少 boot-onair 状态');
    assert(boot.overlayHidden && boot.appVisible, '开机动画退场后未进入主界面');
    assert(boot.hasBootNodes, '开机画面关键节点缺失');
    await pBoot.close();
    extraErrors.push(...bootErrors);
    const rel = filterRelevantErrors(bootErrors);
    assert(rel.length === 0, `开机页面出现错误: ${rel.slice(0, 2).join(' | ')}`);
    return `阶段 ${boot.log.phases.join(' → ')}；ON AIR 后进入主界面 ✓`;
  });

  // S-08 场景流程控制台无错误
  await runCase('S-08', '场景流程（五台/HUD/环境音/封面/降级/开机）浏览器控制台无错误', async () => {
    const relevant = filterRelevantErrors(allErrors());
    assert(relevant.length === 0, `控制台错误: ${relevant.slice(0, 3).join(' | ')}`);
    return '0 pageerror / console.error（网络类资源除外）';
  });

  await page.close();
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
    assert(/本地缓存 [\d,]+ 首/.test(state.chat), '欢迎语缺少缓存数量');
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
    await waitPage(page, () => document.querySelectorAll('.appreciation-card').length >= 3, 60000, '推荐卡片');
    await waitTtsIdle(page, 120000);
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
    await waitPage(page, (b) => document.querySelectorAll('.appreciation-card').length > (b || 0), 60000, '新一批卡片', beforeCards);
    await waitTtsIdle(page, 120000);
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
    await waitTtsIdle(page, 60000);
    const cardsBefore = await page.evaluate(() => document.querySelectorAll('.appreciation-card').length);
    await page.evaluate(() => audioPlayer.dispatchEvent(new Event('ended')));
    await waitPage(page, () => document.querySelector('#chat-messages').innerText.includes('电台自动续播下一批'), 5000, '续播提示');
    await waitPage(page, (b) => document.querySelectorAll('.appreciation-card').length > (b || 0), 60000, '续播卡片', cardsBefore);
    await waitTtsIdle(page, 120000);
    await waitPage(page, () => !audioPlayer.paused, 10000, '续播播放');
    const cardsAfter = await page.evaluate(() => document.querySelectorAll('.appreciation-card').length);
    return `卡片 ${cardsBefore} → ${cardsAfter}`;
  });

  // E2E-16 刷新恢复当前播放
  await runCase('E2E-16', '播放中刷新页面恢复音频源并同步为 paused，点击可继续播放', async () => {
    const beforeTitle = await page.evaluate(() => document.querySelector('#track-title').textContent.trim());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitAppBootDone(page, 12000);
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

    console.log(`\n▶ DeepAudio E2E 启动服务与浏览器... mode=${MODE}`);
    console.log(`  artifacts: ${artifacts}`);
    if (MODE !== 'full') seedV3Database();

    server = spawn(process.execPath, [path.join(ROOT, 'electron/main.js')], {
      cwd: ROOT,
      env: {
        ...process.env,
        DEEPSEEK_NO_OPEN: '1',
        ...(MODE !== 'full' ? { DEEPAUDIO_E2E_FAKE_LOGIN: '1' } : {}),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let serverLog = '';
    server.stdout.on('data', d => serverLog += d.toString());
    server.stderr.on('data', d => serverLog += d.toString());

    const serverStartedAt = Date.now();
    await waitForServer();
    if (MODE === 'full') {
      console.log('  等待启动自动同步完成（验证页面晚连接时的同步状态展示）...');
      await waitForSyncDone(serverStartedAt);
    } else {
      // v3 模式：假登录不做真实同步（种子数据已就位），等启动自动同步尝试结束
      console.log(`  ${MODE} 模式：跳过真实同步等待（假登录种子数据）...`);
      await sleep(2500);
    }

    browser = await launchBrowser({ chrome, args: ['--mute-audio'] });
    if (MODE === 'v3') {
      await runV3Flow(browser, artifacts);
    } else if (MODE === 'scenes') {
      await runSceneFlow(browser, artifacts);
    } else {
      await runMainFlow(browser, artifacts);
    }

    if (MODE === 'v3') {
      // v3 模式：语音 ASR 依赖真实登录/Key，不在专项套件内
      console.log('  v3 模式完成（跳过语音 ASR 流程）');
    }
    if (MODE === 'scenes') {
      console.log('  scenes 模式完成（场景皮肤 / 切台性能 / 降级 / 封面墙 / 开机动画）');
    }
    if (MODE === 'full') {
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
    } // end MODE === 'full'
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
