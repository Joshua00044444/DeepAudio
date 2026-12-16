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
 * 验证 cookie 是否仍然有效
 * 通过调用网易云 /user/account 接口检测
 *
 * @param {string} cookie
 * @returns {Promise<boolean>}
 */
export async function isCookieValid(cookie) {
  if (!cookie) return false;

  try {
    // 调 user_account 接口检测登录态
    // 注意：网易云 cookie 中 MUSIC_U 是关键字段
    const res = await user_account({ cookie });
    const code = res?.body?.code;

    // code 200 表示登录有效
    // code 301 表示需要登录
    if (code === 200) {
      logger.debug('isCookieValid: cookie valid');
      return true;
    }

    logger.info(`isCookieValid: cookie expired (code=${code})`);
    return false;
  } catch (e) {
    logger.error('isCookieValid: check failed', { error: e.message });
    // 网络错误时保守认为有效，避免频繁重新登录
    return true;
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
