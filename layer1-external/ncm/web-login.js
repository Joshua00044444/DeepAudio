/**
 * 网易云音乐官方网页自动登录服务
 *
 * 核心原理（参考 Mineradio 的 Electron BrowserWindow 方案）：
 * 使用 puppeteer-core 启动系统已安装的 Chrome/Edge 浏览器，
 * 打开网易云官方登录页面，用户扫码/密码登录后，
 * 自动读取 Cookie 并返回，完全规避 API 风控。
 *
 * 适配 DeepAudio 的 Express 架构（无 Electron 依赖）。
 *
 * 对应 Mineradio 模块：desktop/main.js → openNeteaseMusicLoginWindow()
 */

import logger from '../../layer2-local-brain/logger.js';
import { existsSync } from 'node:fs';
import { platform } from 'node:os';

// ---------------------------------------------------------------------------
// 状态管理
// ---------------------------------------------------------------------------

/** @type {Map<string, {browser: any, page: any, status: string, cookie: string|null, error: string|null, userInfo: any|null}>} */
const loginSessions = new Map();

let sessionCounter = 0;

// ---------------------------------------------------------------------------
// 浏览器路径探测
// ---------------------------------------------------------------------------

/**
 * 探测系统已安装的 Chrome/Edge 浏览器路径
 * @returns {string|null}
 */
function findBrowserPath() {
  const os = platform();
  
  if (os === 'win32') {
    // Windows 常见浏览器路径
    const candidates = [
      // Chrome
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      process.env.LOCALAPPDATA + '\\Google\\Chrome\\Application\\chrome.exe',
      // Edge
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      // Brave
      'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
    ];
    
    for (const p of candidates) {
      if (p && existsSync(p)) {
        logger.info(`web-login: Found browser at ${p}`);
        return p;
      }
    }
  } else if (os === 'darwin') {
    // macOS
    const macCandidates = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    ];
    for (const p of macCandidates) {
      if (existsSync(p)) return p;
    }
  } else {
    // Linux
    const linuxCandidates = [
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
    ];
    for (const p of linuxCandidates) {
      if (existsSync(p)) return p;
    }
  }
  
  return null;
}

// ---------------------------------------------------------------------------
// 核心登录流程
// ---------------------------------------------------------------------------

const NETEASE_LOGIN_URL = 'https://music.163.com/#/login';
const POLL_INTERVAL = 1500; // 1.5秒轮询一次
const MAX_LOGIN_TIME = 180000; // 最长等待3分钟

/**
 * 启动网易云官方登录会话
 *
 * @returns {Promise<{sessionId: string}>}
 */
export async function startWebLogin() {
  // 检查是否已有活跃会话
  for (const [id, session] of loginSessions) {
    if (session.status === 'waiting' || session.status === 'starting') {
      logger.info(`web-login: Reusing existing session ${id}`);
      return { sessionId: id };
    }
  }

  // 动态导入 puppeteer-core（避免未安装时启动崩溃）
  let puppeteer;
  try {
    puppeteer = await import('puppeteer-core');
  } catch (importErr) {
    logger.error('web-login: puppeteer-core not installed', { error: importErr.message });
    throw new Error('puppeteer-core 未安装，请运行 npm install puppeteer-core');
  }

  const browserPath = findBrowserPath();
  if (!browserPath) {
    throw new Error('未找到系统浏览器，请安装 Chrome 或 Edge');
  }

  const sessionId = `login_${Date.now()}_${++sessionCounter}`;
  
  const session = {
    browser: null,
    page: null,
    status: 'starting',
    cookie: null,
    error: null,
    userInfo: null,
    startedAt: Date.now(),
  };
  
  loginSessions.set(sessionId, session);

  // 异步启动浏览器（不阻塞响应）
  try {
    logger.info(`web-login: Launching browser for session ${sessionId}`);
    
    session.browser = await puppeteer.default.launch({
      executablePath: browserPath,
      headless: false, // 有界面，用户需要看到二维码
      args: [
        '--window-size=960,780',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-blink-features=AutomationControlled', // 隐藏自动化特征
        '--disable-extensions',
      ],
      defaultViewport: null, // 使用窗口大小
      ignoreDefaultArgs: ['--enable-automation'],
    });

    session.page = await session.browser.newPage();
    
    // 设置 User-Agent（模拟正常浏览器）
    await session.page.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    );

    session.status = 'loading';
    logger.info(`web-login: Navigating to ${NETEASE_LOGIN_URL}`);
    
    await session.page.goto(NETEASE_LOGIN_URL, { 
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });

    // 自动点击"登录"按钮（网易云页面可能需要手动触发）
    try {
      await session.page.evaluate(() => {
        setTimeout(() => {
          const docs = [document];
          document.querySelectorAll('iframe').forEach((frame) => {
            try { if (frame.contentDocument) docs.push(frame.contentDocument); } catch (_) {}
          });
          for (const doc of docs) {
            const nodes = Array.from(doc.querySelectorAll('a, button, span, div'));
            const loginNode = nodes.find((node) => {
              const text = (node.textContent || '').trim();
              if (!/登录|立即登录/.test(text)) return false;
              const rect = node.getBoundingClientRect();
              return rect.width > 0 && rect.height > 0;
            });
            if (loginNode) { loginNode.click(); return true; }
          }
          return false;
        }, 900);
      });
    } catch (clickErr) {
      logger.debug('web-login: auto-click login button failed (non-critical)', { error: clickErr.message });
    }

    session.status = 'waiting';
    logger.info(`web-login: Session ${sessionId} ready, waiting for user login...`);

    // 启动 Cookie 轮询
    startCookiePolling(sessionId);

  } catch (launchErr) {
    session.status = 'error';
    session.error = launchErr.message;
    logger.error(`web-login: Failed to launch browser`, { error: launchErr.message });
    throw launchErr;
  }

  return { sessionId };
}

/**
 * 轮询检测 Cookie（检测 MUSIC_U 出现即登录成功）
 */
function startCookiePolling(sessionId) {
  const session = loginSessions.get(sessionId);
  if (!session || !session.page) return;

  const poll = async () => {
    try {
      // 超时检查
      if (Date.now() - session.startedAt > MAX_LOGIN_TIME) {
        session.status = 'timeout';
        session.error = '登录超时（3分钟），请重试';
        logger.warn(`web-login: Session ${sessionId} timed out`);
        await cleanupSession(sessionId);
        return;
      }

      // 会话已结束（用户取消或已成功）
      if (session.status !== 'waiting') {
        return;
      }

      // 读取当前页面的所有 Cookie
      const cookies = await session.page.cookies();
      
      // 过滤网易云域名的 Cookie
      const ncmCookies = cookies.filter(c => {
        const domain = (c.domain || '').replace(/^\./, '').toLowerCase();
        return domain === '163.com' || domain.endsWith('.163.com') ||
               domain === 'music.163.com' || domain.endsWith('.music.163.com');
      });

      // 检查是否包含 MUSIC_U（登录成功的标志）
      const musicUCookie = ncmCookies.find(c => c.name === 'MUSIC_U');
      
      if (musicUCookie && musicUCookie.value) {
        // 登录成功！
        logger.info(`web-login: Session ${sessionId} — MUSIC_U detected, login successful!`);
        
        // 构建 Cookie 字符串
        const cookieStr = ncmCookies
          .filter(c => c.name && c.value)
          .map(c => `${c.name}=${c.value}`)
          .join('; ');

        session.cookie = cookieStr;
        session.status = 'success';
        
        // 尝试获取用户信息
        try {
          const userInfo = await session.page.evaluate(async () => {
            // 从页面提取用户信息
            const avatarEl = document.querySelector('.j-flag.avatar img, .head img, .ava img, img[src*="music.126.net"]');
            const nameEl = document.querySelector('.name, .nick, .j-flag.name, .itm-1 a');
            return {
              avatarUrl: avatarEl?.src || '',
              nickname: nameEl?.textContent?.trim() || '',
            };
          });
          session.userInfo = userInfo;
        } catch (e) {
          logger.debug('web-login: Could not extract user info from page', { error: e.message });
        }

        // 关闭浏览器
        await cleanupSession(sessionId);
        return;
      }

      // 继续轮询
      setTimeout(poll, POLL_INTERVAL);

    } catch (pollErr) {
      logger.debug(`web-login: Poll error for session ${sessionId}`, { error: pollErr.message });
      // 浏览器可能被用户手动关闭
      if (pollErr.message.includes('Target closed') || pollErr.message.includes('Session closed')) {
        session.status = 'cancelled';
        session.error = '浏览器已关闭';
        await cleanupSession(sessionId);
        return;
      }
      // 其他错误继续轮询
      setTimeout(poll, POLL_INTERVAL);
    }
  };

  setTimeout(poll, POLL_INTERVAL);
}

/**
 * 清理会话（关闭浏览器）
 */
async function cleanupSession(sessionId) {
  const session = loginSessions.get(sessionId);
  if (!session) return;

  try {
    if (session.browser && session.browser.connected) {
      await session.browser.close();
    }
  } catch (e) {
    logger.debug(`web-login: Browser close error for ${sessionId}`, { error: e.message });
  }

  session.browser = null;
  session.page = null;
  
  // 保留会话数据10分钟供查询，之后自动清除
  setTimeout(() => {
    loginSessions.delete(sessionId);
  }, 600000);
}

/**
 * 查询登录状态
 *
 * @param {string} sessionId
 * @returns {Object}
 */
export function getLoginStatus(sessionId) {
  const session = loginSessions.get(sessionId);
  if (!session) {
    return { status: 'not_found', error: '会话不存在' };
  }

  return {
    status: session.status,
    cookie: session.cookie,
    error: session.error,
    userInfo: session.userInfo,
    elapsed: Date.now() - session.startedAt,
  };
}

/**
 * 取消登录会话
 *
 * @param {string} sessionId
 */
export async function cancelWebLogin(sessionId) {
  const session = loginSessions.get(sessionId);
  if (!session) return;

  session.status = 'cancelled';
  session.error = '用户取消登录';
  
  await cleanupSession(sessionId);
  logger.info(`web-login: Session ${sessionId} cancelled by user`);
}

/**
 * 检查是否有活跃的登录会话
 */
export function hasActiveSession() {
  for (const session of loginSessions.values()) {
    if (session.status === 'waiting' || session.status === 'starting' || session.status === 'loading') {
      return true;
    }
  }
  return false;
}
