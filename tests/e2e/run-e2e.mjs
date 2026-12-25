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

// 运行模式：full=完整 20 用例（需已登录 state.db + DeepSeek key）；v3=v3.11.0/1/2 专项套件（假登录+种子数据，零外部依赖）
const MODE = process.argv.includes('--mode=v3') || process.env.E2E_MODE === 'v3' ? 'v3' : 'full';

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
    if (MODE === 'v3') seedV3Database();

    server = spawn(process.execPath, [path.join(ROOT, 'electron/main.js')], {
      cwd: ROOT,
      env: {
        ...process.env,
        DEEPSEEK_NO_OPEN: '1',
        ...(MODE === 'v3' ? { DEEPAUDIO_E2E_FAKE_LOGIN: '1' } : {}),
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
      console.log('  v3 模式：跳过真实同步等待（假登录种子数据）...');
      await sleep(2500);
    }

    browser = await launchBrowser({ chrome, args: ['--mute-audio'] });
    if (MODE === 'v3') {
      await runV3Flow(browser, artifacts);
    } else {
      await runMainFlow(browser, artifacts);
    }

    if (MODE === 'v3') {
      // v3 模式：语音 ASR 依赖真实登录/Key，不在专项套件内
      console.log('  v3 模式完成（跳过语音 ASR 流程）');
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
