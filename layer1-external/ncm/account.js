/**
 * 网易云账号登录模块
 *
 * 支持三种登录方式：
 *   1. 手机号 + 密码（login_cellphone）
 *   2. 邮箱 + 密码（login）
 *   3. 二维码扫码（login_qr_key → create → 轮询 check）
 *
 * 对应需求：NCM-001
 */

import logger from '../../layer2-local-brain/logger.js';
import {
  login_cellphone,
  login,
  login_qr_key,
  login_qr_create,
  login_qr_check,
  login_status,
} from './loader.js';
import {
  loadCookie,
  saveCookie,
  isCookieValid,
  clearCookie,
} from './cookie-store.js';

// ---------------------------------------------------------------------------
// Types (JSDoc)
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} LoginResult
 * @property {string} userId - 网易云用户 ID
 * @property {string} nickname - 用户昵称
 * @property {string} cookie - 完整 cookie 字符串（含 MUSIC_U）
 * @property {string} [avatarUrl] - 头像 URL
 */

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/**
 * 解析网易云 API 登录响应
 */
function parseLoginResponse(res) {
  const { body } = res;
  if (!body) throw new Error('Empty response body');

  // code 200 = 成功；502 = 密码错误；501 = 账号不存在
  if (body.code === 502) throw new Error('密码错误');
  if (body.code === 501) throw new Error('账号不存在');
  if (body.code === 503) throw new Error('需要验证码，请在手机端登录后再试');
  if (body.code !== 200) {
    throw new Error(body.message || `登录失败 (code=${body.code})`);
  }

  const cookie = body.cookie || '';
  if (!cookie) throw new Error('登录响应缺少 cookie');

  return {
    userId: String(body.account?.id || body.profile?.userId || ''),
    nickname: body.profile?.nickname || '',
    avatarUrl: body.profile?.avatarUrl || '',
    cookie,
  };
}

// ---------------------------------------------------------------------------
// 登录方式 1：手机号 + 密码
// ---------------------------------------------------------------------------

/**
 * 手机号 + 密码登录
 *
 * @param {string} phone - 手机号
 * @param {string} password - 密码（明文，仅传输时使用）
 * @param {string} [countrycode='86'] - 国家区号
 * @returns {Promise<LoginResult>}
 */
export async function loginByPhone(phone, password, countrycode = '86') {
  logger.info('loginByPhone: attempting...');

  // 可选：检查 MD5 密码（若用户传入的是 md5）
  // 网易云 API 同时支持明文和 md5
  const isMd5 = password.length === 32 && /^[a-f0-9]{32}$/i.test(password);

  const res = await login_cellphone({
    phone,
    password,
    countrycode,
    md5_password: isMd5 ? password : undefined,
  });

  const result = parseLoginResponse(res);

  // 持久化 cookie
  await saveCookie(result.cookie);

  logger.info('loginByPhone: success', { userId: result.userId, nickname: result.nickname });
  return result;
}

// ---------------------------------------------------------------------------
// 登录方式 2：邮箱 + 密码
// ---------------------------------------------------------------------------

/**
 * 邮箱 + 密码登录
 *
 * @param {string} email - 邮箱地址
 * @param {string} password - 密码
 * @returns {Promise<LoginResult>}
 */
export async function loginByEmail(email, password) {
  logger.info('loginByEmail: attempting...');

  const isMd5 = password.length === 32 && /^[a-f0-9]{32}$/i.test(password);

  const res = await login({
    email,
    password,
    md5_password: isMd5 ? password : undefined,
  });

  const result = parseLoginResponse(res);

  // 持久化 cookie
  await saveCookie(result.cookie);

  logger.info('loginByEmail: success', { userId: result.userId, nickname: result.nickname });
  return result;
}

// ---------------------------------------------------------------------------
// 登录方式 3：二维码扫码
// ---------------------------------------------------------------------------

/**
 * 二维码扫码登录
 *
 * 返回二维码 key、base64 图片，以及一个等待扫码的 Promise。
 * CLI 端展示二维码后 await waitForScan() 即可。
 *
 * @returns {Promise<{qrKey: string, qrImgBase64: string, waitForScan: () => Promise<LoginResult>}>}
 */
export async function loginByQR() {
  logger.info('loginByQR: generating QR code...');

  // 1) 获取 unikey
  const keyRes = await login_qr_key({});
  const unikey = keyRes?.body?.data?.unikey;
  if (!unikey) throw new Error('获取二维码 key 失败');

  // 2) 生成二维码 (base64)
  const createRes = await login_qr_create({ key: unikey, qrimg: true });
  const qrImgBase64 = createRes?.body?.data?.qrimg || '';
  if (!qrImgBase64) throw new Error('生成二维码图片失败');

  logger.info('loginByQR: QR code generated, waiting for scan...');

  // 3) 轮询检查扫码（2s 一次，最长 180s / 90 次）
  const waitForScan = () => {
    return new Promise((resolve, reject) => {
      let attempts = 0;
      const maxAttempts = 90;  // 90次 × 2秒 = 3分钟

      const poll = async () => {
        try {
          const checkRes = await login_qr_check({ key: unikey });
          const { code, message, cookie } = checkRes?.body || {};

          logger.debug(`loginByQR: poll #${attempts+1} — code=${code}`);

          // code 800 = 二维码过期
          if (code === 800) {
            clearInterval(timer);
            reject(new Error('QR_EXPIRED'));
            return;
          }

          // code 801 = 等待扫码（二维码未被扫描）
          if (code === 801) {
            // 继续等待，这是正常状态
            attempts++;
            if (attempts >= maxAttempts) {
              clearInterval(timer);
              reject(new Error('TIMEOUT'));
            }
            return;
          }

          // ★★★ 关键修复: code 802 = 已扫描未确认 ★★★
          if (code === 802) {
            // 推送事件给前端："已扫码，请确认"
            if (typeof globalThis._onQRScanned === 'function') {
              globalThis._onQRScanned({ 
                status: 'scanned',
                message: '已扫码！请在手机上点击"确认登录"'
              });
            }
            
            logger.info('loginByQR: ✗ QR scanned, waiting for user confirmation on mobile app');
            
            // 继续轮询（不增加attempt计数，因为这不是失败）
            return;
          }

          // code 803 = 登录成功
          if (code === 803) {
            clearInterval(timer);
            const fullCookie = typeof cookie === 'string' ? cookie : '';
            
            if (!fullCookie) {
              // 部分情况 cookie 在 credential 字段
              const credential = checkRes?.body?.credential;
              fullCookie = credential || '';
              logger.info('loginByQR: scan success, using fallback credential');
            }

            logger.info('loginByQR: ✓ Scan confirmed! Processing login...');

            // 用 login_status 获取完整用户信息
            try {
              const statusRes = await login_status({ cookie: fullCookie });
              const profile = statusRes?.body?.data;
              const result = {
                userId: String(profile?.userId || profile?.account?.id || ''),
                nickname: profile?.nickname || '',
                avatarUrl: profile?.avatarUrl || '',
                cookie: fullCookie,
              };
              await saveCookie(fullCookie);
              
              logger.info(`loginByQR: ✓ Login success — ${result.nickname} (UID:${result.userId})`);
              
              resolve(result);
            } catch (statusError) {
              // 降级：仅返回 cookie（至少能保持登录态）
              logger.warn(`loginByQR: Could not fetch user details: ${statusError.message}`);
              
              const result = {
                userId: '',
                nickname: 'User',
                avatarUrl: '',
                cookie: fullCookie,
              };
              await saveCookie(fullCookie);
              resolve(result);
            }
            return;
          }

          // 其他未知状态码
          logger.warn(`loginByQR: Unknown QR status code=${code}, message=${message}`);
          attempts++;
          
        } catch (err) {
          logger.error('loginByQR: poll error', { error: err.message, attempt: attempts+1 });
          
          // 网络错误也计入尝试次数，避免无限重试
          attempts++;
          
          if (attempts >= maxAttempts) {
            clearInterval(timer);
            reject(new Error(`POLL_ERROR: ${err.message}`));
          }
        }
      };

      const timer = setInterval(poll, 2000);  // 改为2秒一次（更及时响应）
      poll(); // 立即首次检查
    });
  };

  return { qrKey: unikey, qrImgBase64, waitForScan };
}

// ---------------------------------------------------------------------------
// Cookie 状态管理
// ---------------------------------------------------------------------------

/**
 * 检查本地 cookie 是否有效
 * @returns {Promise<boolean>}
 */
export async function checkCookie() {
  const cookie = await loadCookie();
  if (!cookie) return false;
  return isCookieValid(cookie);
}

/**
 * 初始化网易云模块——检查并恢复登录状态
 * @returns {Promise<{loggedIn: boolean, userId?: string, nickname?: string}>}
 */
export async function initNCM() {
  logger.info('initNCM: checking login state...');

  const cookie = await loadCookie();

  if (!cookie) {
    logger.info('initNCM: no saved cookie — need login');
    return { loggedIn: false };
  }

  const valid = await isCookieValid(cookie);
  if (!valid) {
    logger.info('initNCM: saved cookie expired — need re-login');
    await clearCookie();
    return { loggedIn: false };
  }

  logger.info('initNCM: logged in');
  return { loggedIn: true };
}

/**
 * 获取当前 cookie（供其他模块使用）
 * @returns {Promise<string|null>}
 */
export async function getCookie() {
  return loadCookie();
}
