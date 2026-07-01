/**
 * Cron 调度引擎 — Scheduler.js
 *
 * 定时任务：07:00 规划 / 09:00 早间播报 / 每小时情绪检查 / 闹钟
 *
 * 对应需求：LOC-004
 */

import cron from 'node-cron';
import logger from './logger.js';
import { getDB } from './state.js';

/** @type {Map<number, cron.ScheduledTask>} */
const _jobs = new Map();
let _started = false;

// ---------------------------------------------------------------------------

export function startScheduler() {
  if (_started) return;
  logger.info('startScheduler: loading plans...');
  const db = getDB();
  const plans = db.prepare('SELECT id, cron, action, payload FROM plan WHERE enabled = 1').all();
  for (const p of plans) addJob(p.id, p.cron, p.action, JSON.parse(p.payload || '{}'));
  _started = true;
  logger.info(`startScheduler: ${plans.length} jobs`);
}

export function stopScheduler() {
  for (const [, t] of _jobs) t.stop();
  _jobs.clear(); _started = false;
}

export function addJob(id, cronExpr, action, payload = {}) {
  if (!cron.validate(cronExpr)) return;
  if (_jobs.has(id)) removeJob(id);
  _jobs.set(id, cron.schedule(cronExpr, () => fireJob(id, action, payload), { timezone: 'Asia/Shanghai' }));
}

export function removeJob(id) {
  const t = _jobs.get(id); if (t) { t.stop(); _jobs.delete(id); }
}

export function getActiveJobs() {
  return getDB().prepare('SELECT id, cron, action FROM plan WHERE enabled = 1 ORDER BY id').all();
}

// ---------------------------------------------------------------------------

async function fireJob(planId, action, payload) {
  const now = Date.now();
  logger.info(`scheduler: #${planId} ${action} triggered`);
  try { getDB().prepare('UPDATE plan SET last_run = ? WHERE id = ?').run(now, planId); } catch {}

  switch (action) {
    case 'morning_plan':  await handleMorningPlan(payload); break;
    case 'morning_brief': await handleMorningBrief(payload); break;
    case 'mood_check':    await handleMoodCheck(payload); break;
    case 'alarm':        await handleAlarm(payload); break;
  }
}

// ---------------------------------------------------------------------------
// v3.1: SSE 广播（供 GUI 前端接收调度事件）
// ---------------------------------------------------------------------------

function broadcastSchedulerEvent(type, data) {
  try {
    if (typeof globalThis._broadcastSSE === 'function') {
      globalThis._broadcastSSE('scheduler-event', { type, ...data, timestamp: Date.now() });
    }
  } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

async function handleMorningPlan(_payload) {
  logger.info('morning_plan: generating daily plan...');
  try {
    const { pushSchedulerEvent } = await import('../layer4-cli/notifications.js');
    pushSchedulerEvent('morning_plan', {
      say: `早上好！今天是 ${new Date().toLocaleDateString('zh-CN')}，开始新的一天吧～`,
    });
    // ★ v3.1: SSE 广播
    broadcastSchedulerEvent('morning_plan', {
      say: `早上好！今天是 ${new Date().toLocaleDateString('zh-CN')}，开始新的一天吧～`,
    });
  } catch (e) { logger.error('morning_plan failed', { error: e.message }); }
}

async function handleMorningBrief(_payload) {
  logger.info('morning_brief: broadcasting...');
  try {
    // 获取天气
    let weatherText = '';
    try {
      const { getCurrentWeather } = await import('../layer1-external/voice/weather.js');
      const w = await getCurrentWeather();
      weatherText = `${w.city} ${w.weather} ${w.temperature}°C`;
    } catch {}

    const today = new Date().toLocaleDateString('zh-CN', { month:'long', day:'numeric', weekday:'long' });
    const speakText = `早上好！今天是${today}${weatherText ? '，' + weatherText : ''}。来首应景的音乐吧～`;

    // TTS 播报
    try {
      const { speak } = await import('./tts.js');
      const { playTTS } = await import('./player.js');
      const path = await speak(speakText);
      if (path) await playTTS(path);
    } catch (e) { logger.warn('morning_brief: TTS failed', { error: e.message }); }

    // 搜索应景歌曲并入队
    try {
      const { search } = await import('../layer1-external/music/netease.js');
      const { enqueue } = await import('./player.js');
      const results = await search('早上 活力', 3);
      if (results.length > 0) {
        enqueue(results.map(r => ({
          song_id: r.song_id, title: r.title, artist: r.artist,
          duration_ms: r.duration_ms, source: 'scheduler',
        })));
      }
    } catch (e) { logger.warn('morning_brief: search failed', { error: e.message }); }

    // 推送 CLI 通知
    const { pushSchedulerEvent } = await import('../layer4-cli/notifications.js');
    pushSchedulerEvent('morning_brief', { say: speakText, weather: weatherText });
    // ★ v3.1: SSE 广播
    broadcastSchedulerEvent('morning_brief', { say: speakText, weather: weatherText });
  } catch (e) { logger.error('morning_brief failed', { error: e.message }); }
}

async function handleMoodCheck(_payload) {
  try {
    const db = getDB();
    const recent = db.prepare(
      `SELECT skip_reason FROM plays ORDER BY started_at DESC LIMIT 5`
    ).all();

    const skips = recent.filter(r => r.skip_reason === 'manual').length;
    if (skips >= 3) {
      logger.info('mood_check: detected 3+ skips — adjusting...');
      const { skip } = await import('./player.js');
      await skip('mood_adjust');

      const { search } = await import('../layer1-external/music/netease.js');
      const results = await search('舒缓 放松', 3);
      if (results.length > 0) {
        const { enqueue } = await import('./player.js');
        enqueue(results.map(r => ({
          song_id: r.song_id, title: r.title, artist: r.artist,
          duration_ms: r.duration_ms, source: 'scheduler',
        })));
      }

      const { pushSchedulerEvent } = await import('../layer4-cli/notifications.js');
      pushSchedulerEvent('mood_check', {
        say: '检测到你连续跳过了几首，切换舒缓风格试试～',
      });
    }
  } catch (e) { /* silent */ }
}

async function handleAlarm(payload) {
  const message = payload?.message || '时间到了！';
  logger.info(`alarm: "${message}"`);
  try {
    const { speak } = await import('./tts.js');
    const { playTTS } = await import('./player.js');
    const path = await speak(message);
    if (path) await playTTS(path);

    const { pushSchedulerEvent } = await import('../layer4-cli/notifications.js');
    pushSchedulerEvent('alarm', { message });
  } catch (e) { logger.error('alarm failed', { error: e.message }); }
}
