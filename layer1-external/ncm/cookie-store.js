/**
 * Cookie 持久化存储
 *
 * 存储于 state.db → prefs 表 (key = 'ncm.cookie')
 * 验证有效性问题通过调用网易云 /user/account 接口检测
 */

import logger from '../../layer2-local-brain/logger.js';
import { user_account } from './loader.js';

/**
 * 加载网易云 cookie
 * @returns {Promise<string|null>}
 */
export async function loadCookie() {
  try {
    const { getDB } = await import('../../layer2-local-brain/state.js');
    const db = getDB();
    const row = db.prepare('SELECT value FROM prefs WHERE key = ?').get('ncm.cookie');
    if (!row || !row.value) return null;
    // value 是 JSON string，解析取原始 cookie
    const parsed = JSON.parse(row.value);
    return typeof parsed === 'string' ? parsed : parsed.cookie || null;
  } catch (e) {
    logger.error('loadCookie: failed', { error: e.message });
    return null;
  }
}

async function persistDB() {
  try {
    const { saveToDisk } = await import('../../layer2-local-brain/state.js');
    saveToDisk();
  } catch { /* ignore */ }
}

/**
 * 保存网易云 cookie（同时存储 cookie 字符串和上次验证时间）
 * @param {string} cookie - 完整 cookie 字符串
 * @param {{nickname?: string, avatarUrl?: string, userId?: string}} [userInfo] - 用户信息
 * @returns {Promise<void>}
 */
export async function saveCookie(cookie, userInfo) {
  try {
    const { getDB } = await import('../../layer2-local-brain/state.js');
    const db = getDB();
    const value = JSON.stringify({
      cookie,
      saved_at: Date.now(),
    });
    db.prepare(
      `INSERT OR REPLACE INTO prefs (key, value, updated_at) VALUES (?, ?, ?)`
    ).run('ncm.cookie', value, Date.now());

    // ★ 同步缓存用户信息
    if (userInfo && (userInfo.nickname || userInfo.userId)) {
      await saveUserInfo(userInfo);
    }

    await persistDB();
    logger.info('saveCookie: cookie persisted');
  } catch (e) {
    logger.error('saveCookie: failed', { error: e.message });
  }
}

/**
 * ★ v3.1: 缓存用户头像与昵称
 */
export async function saveUserInfo(userInfo) {
  try {
    const { getDB } = await import('../../layer2-local-brain/state.js');
    const db = getDB();
    const value = JSON.stringify({
      nickname: userInfo.nickname || '',
      avatarUrl: userInfo.avatarUrl || '',
      userId: userInfo.userId || '',
      updated_at: Date.now(),
    });
    db.prepare(
      `INSERT OR REPLACE INTO prefs (key, value, updated_at) VALUES (?, ?, ?)`
    ).run('ncm.user', value, Date.now());
    await persistDB();
    logger.info('saveUserInfo: cached', { nickname: userInfo.nickname });
  } catch (e) {
    logger.error('saveUserInfo: failed', { error: e.message });
  }
}

/**
 * ★ v3.1: 读取缓存的用户信息
 * @returns {Promise<{nickname: string, avatarUrl: string, userId: string}|null>}
 */
export async function loadUserInfo() {
  try {
    const { getDB } = await import('../../layer2-local-brain/state.js');
    const db = getDB();
    const row = db.prepare("SELECT value FROM prefs WHERE key = 'ncm.user'").get();
    if (!row || !row.value) return null;
    return JSON.parse(row.value);
  } catch (e) {
    return null;
  }
}

/**
 * 验证 cookie 是否仍然有效（★ v3.8.5: 区分网络错误/过期；离线最多容忍 72h 未验证）
 * @param {string} cookie
 * @returns {Promise<{valid: boolean, online: boolean, lastCheckedAt: number, offlineHours?: number}>}
 */
export async function verifyCookie(cookie) {
  if (!cookie) return { valid: false, online: true, lastCheckedAt: 0 };

  // ★ E2E 测试通道（v3.11.x E2E v3 套件专用）：跳过在线校验，假登录直接有效。
  // 仅在环境变量显式开启时生效（run-e2e.mjs --mode=v3 注入），生产/正常启动不受影响。
  if (process.env.DEEPAUDIO_E2E_FAKE_LOGIN === '1') {
    logger.debug('verifyCookie: E2E fake-login channel active — skipping online check');
    return { valid: true, online: false, lastCheckedAt: Date.now(), e2e: true };
  }

  try {
    const res = await user_account({ cookie });
    const code = res?.body?.code;
    if (code === 200) {
      await recordCookieCheck(true);
      logger.debug('verifyCookie: cookie valid');
      return { valid: true, online: true, lastCheckedAt: Date.now() };
    }
    await recordCookieCheck(false);
    logger.info(`verifyCookie: cookie expired (code=${code})`);
    return { valid: false, online: true, lastCheckedAt: Date.now() };
  } catch (e) {
    logger.warn('verifyCookie: network error, fallback to offline check', { error: e.message });
    const check = await getCookieCheck();
    const baseline = check?.at || await getCookieSavedAt();
    const ageMs = baseline ? Date.now() - baseline : Infinity;
    const OFFLINE_TOLERANCE_MS = 72 * 60 * 60 * 1000;
    if (ageMs > OFFLINE_TOLERANCE_MS) {
      // 超过 72 小时未验证，强制要求重新校验
      logger.warn(`verifyCookie: offline for ${Math.round(ageMs / 3600000)}h — revalidation required`);
      return { valid: false, online: false, lastCheckedAt: baseline || 0, offlineHours: Math.round(ageMs / 3600000) };
    }
    const assumed = check?.ok !== false;
    logger.info(`verifyCookie: offline ${baseline ? Math.round(ageMs / 3600000) + 'h' : 'just now'} — using cached validity (${assumed})`);
    return { valid: assumed, online: false, lastCheckedAt: baseline || 0 };
  }
}

/**
 * 兼容旧调用：仅返回是否有效
 */
export async function isCookieValid(cookie) {
  const r = await verifyCookie(cookie);
  return r.valid;
}

async function recordCookieCheck(ok) {
  try {
    const { getDB, saveToDisk } = await import('../../layer2-local-brain/state.js');
    const db = getDB();
    db.prepare('INSERT OR REPLACE INTO prefs (key, value, updated_at) VALUES (?, ?, ?)')
      .run('ncm.cookie_check', JSON.stringify({ ok: !!ok, at: Date.now() }), Date.now());
    saveToDisk();
  } catch { /* ignore */ }
}

export async function getCookieCheck() {
  try {
    const { getDB } = await import('../../layer2-local-brain/state.js');
    const row = getDB().prepare("SELECT value FROM prefs WHERE key = 'ncm.cookie_check'").get();
    return row?.value ? JSON.parse(row.value) : null;
  } catch {
    return null;
  }
}

async function getCookieSavedAt() {
  try {
    const { getDB } = await import('../../layer2-local-brain/state.js');
    const row = getDB().prepare("SELECT value FROM prefs WHERE key = 'ncm.cookie'").get();
    if (!row?.value) return 0;
    const parsed = JSON.parse(row.value);
    return parsed?.saved_at || 0;
  } catch {
    return 0;
  }
}

/**
 * 清除 cookie 记录
 */
export async function clearCookie() {
  try {
    const { getDB } = await import('../../layer2-local-brain/state.js');
    const db = getDB();
    db.prepare('DELETE FROM prefs WHERE key = ?').run('ncm.cookie');
    await persistDB();
    logger.info('clearCookie: cookie removed');
  } catch (e) {
    logger.error('clearCookie: failed', { error: e.message });
  }
}

/**
 * ★ v3.1: 清除缓存的用户信息
 */
export async function clearUserInfo() {
  try {
    const { getDB } = await import('../../layer2-local-brain/state.js');
    const db = getDB();
    db.prepare("DELETE FROM prefs WHERE key = 'ncm.user'").run();
    await persistDB();
    logger.info('clearUserInfo: user info removed');
  } catch (e) {
    logger.error('clearUserInfo: failed', { error: e.message });
  }
}
