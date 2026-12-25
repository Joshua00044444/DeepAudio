/**
 * DeepAudio Desktop — 本地服务 + 浏览器窗口
 *
 * 启动后端服务 → 打开浏览器 → GUI 电台界面
 * 无需 Electron 100MB 下载，即刻可用。
 */

import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exec } from 'node:child_process';
import { platform } from 'node:os';
import logger from '../layer2-local-brain/logger.js';
import { isAllowedAudioUrl, audioProxyHeadersFor, audioContentTypeForUrl } from './audio-proxy.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = 21370;

// ---------------------------------------------------------------------------
// Backend Init
// ---------------------------------------------------------------------------

async function initBackend() {
  logger.info('Desktop: initializing backend...');
  
  // ★ 修复"设备环境异常"：确保 anonymous_token 存在且有效
  try {
    const { existsSync, readFileSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { createRequire } = await import('node:module');
    
    const tokenPath = join(tmpdir(), 'anonymous_token');
    let needRefresh = true;
    
    if (existsSync(tokenPath)) {
      const content = readFileSync(tokenPath, 'utf-8');
      if (content && content.length > 50) {
        needRefresh = false;
        logger.debug('Desktop: ✓ anonymous_token already exists');
      }
    }
    
    if (needRefresh) {
      logger.info('Desktop: ⚠ anonymous_token missing/invalid, refreshing...');
      const require = createRequire(import.meta.url);
      const NCM = require('NeteaseCloudMusicApi');
      
      if (typeof NCM.register_anonimous === 'function') {
        const result = await NCM.register_anonimous({});
        const cookies = result?.cookie || [];
        
        for (const cookie of cookies) {
          if (cookie.includes('MUSIC_A=')) {
            const match = cookie.match(/MUSIC_A=([^;]+)/);
            if (match && match[1].length > 50) {
              writeFileSync(tokenPath, match[1], 'utf-8');
              logger.info(`Desktop: ✓ anonymous_token refreshed (len=${match[1].length})`);
              break;
            }
          }
        }
      }
    }
  } catch (tokenError) {
    logger.warn(`Desktop: ⚠ Could not refresh anonymous_token: ${tokenError.message}`);
    logger.warn('Desktop:   QR login may show "device environment abnormal"');
  }
  
  const { initDB } = await import('../layer2-local-brain/state.js');
  await initDB();
  const { startScheduler } = await import('../layer2-local-brain/scheduler.js');
  startScheduler();

  logger.info('Desktop: backend ready');
}

// ---------------------------------------------------------------------------
// HTTP Server
// ---------------------------------------------------------------------------

function serveFile(res, path, contentType) {
  const fullPath = join(__dirname, 'renderer', path);
  if (existsSync(fullPath)) {
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(readFileSync(fullPath, 'utf-8'));
  } else {
    res.writeHead(404);
    res.end('Not found');
  }
}

function serveBinaryFile(res, path, contentType) {
  const fullPath = join(__dirname, 'renderer', path);
  if (existsSync(fullPath)) {
    res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=86400' });
    res.end(readFileSync(fullPath));
  } else {
    res.writeHead(404);
    res.end('Not found');
  }
}

// ★ v3.14: 仅从固定 node_modules 相对路径提供浏览器端依赖（如 raindrop-fx UMD bundle）
function serveVendorFile(res, relPath, contentType) {
  const fullPath = join(__dirname, '..', 'node_modules', relPath);
  if (existsSync(fullPath)) {
    res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=86400' });
    res.end(readFileSync(fullPath));
  } else {
    res.writeHead(404);
    res.end('Not found');
  }
}

// ★ v3.14: 专辑封面代理缓存（song_id → 图片字节），供雨天雨窗远景与取色使用
const _coverCache = new Map();
function _validCoverUploadHost(hostname) {
  return /(^|\.)(music\.126\.net|126\.net|nos\.netease\.com)$/i.test(String(hostname || ''));
}

const RENDERER_FONT_ROUTES = {
  '/fonts/inter-latin.woff2': 'inter-latin.woff2',
  '/fonts/jetbrains-mono-latin.woff2': 'jetbrains-mono-latin.woff2',
  '/fonts/space-grotesk-latin.woff2': 'space-grotesk-latin.woff2',
};

function json(res, data, code = 200) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(data));
}

function mapTrackDto(t) {
  return {
    song_id: t?.song_id || '',
    title: t?.title || '',
    artist: t?.artist || '',
    reason: t?.reason || '',
    intro: t?.intro || '',
    source: t?.source || '',
  };
}

/**
 * ★ v3.10.5: 统一应用登录会话（player UID + 认领遗留数据 + sync UID）
 * @param {string|null} userId - null 表示退出/清除（游客）
 */
async function applyLoginSession(userId) {
  const uid = userId || null;
  const player = await import('../layer2-local-brain/player.js');
  player.setCurrentUID(uid);
  if (uid) {
    const { claimLegacyData } = await import('../layer2-local-brain/state.js');
    claimLegacyData(uid);
  }
  const { setSyncUID } = await import('../layer1-external/ncm/sync-manager.js');
  setSyncUID(uid);
}

/**
 * ★ v3.10.5: Cookie 登录共享逻辑（/api/login-web-cookie 与 /api/login-cookie 合并去重）
 * @param {string} rawCookie
 * @param {{ label: string, missingHint: string, method: string }} opts
 * @returns {Promise<{status: number, error?: string, userInfo?: Object}>}
 */
async function loginWithCookie(rawCookie, { label, missingHint, method }) {
  let cookie = (rawCookie || '').trim();
  if (!cookie) return { status: 400, error: 'Cookie不能为空' };

  // 清理Cookie格式（去除换行、多余空格）
  cookie = cookie.replace(/\s+/g, ' ').replace(/\r?\n/g, '').trim();

  if (!cookie.includes('MUSIC_U')) {
    return { status: 400, error: `Cookie中缺少MUSIC_U字段，${missingHint}` };
  }

  logger.info(`API: ${label} login - validating cookie with NCM server...`);
  const { user_account } = await import('../layer1-external/ncm/loader.js');
  const accountRes = await user_account({ cookie });
  const code = accountRes?.body?.code;
  if (code !== 200) {
    return { status: 401, error: `Cookie无效或已过期 (code=${code})，请重新登录` };
  }

  const { saveCookie, saveUserInfo } = await import('../layer1-external/ncm/cookie-store.js');
  await saveCookie(cookie);

  const account = accountRes.body.account || {};
  const profile = accountRes.body.profile || {};
  const userInfo = {
    userId: String(account.id || profile.userId || ''),
    nickname: profile.nickname || '网易云用户',
    avatarUrl: profile.avatarUrl || '',
  };
  // ★ 持久化用户信息
  await saveUserInfo(userInfo);
  await applyLoginSession(userInfo.userId);

  logger.info(`API: ✓ ${label} login success — ${userInfo.nickname} (UID:${userInfo.userId})`);
  broadcastSSE('login-done', {
    success: true,
    nickname: userInfo.nickname,
    userId: userInfo.userId,
    avatarUrl: userInfo.avatarUrl,
    method,
  });
  return { status: 200, userInfo };
}

/**
 * ★ v3.10.5: 解析整型查询参数（NaN 时回退默认值，并夹在 [min, max] 内）
 */
function intParam(url, name, def, min, max) {
  const n = parseInt(url.searchParams.get(name) || '', 10);
  if (!Number.isFinite(n)) return def;
  return Math.max(min, Math.min(max, n));
}

/**
 * ★ v3.8.4: 解析一批推荐歌曲的可播放地址（优先真实 song_id 直连，失败回退搜索）
 */
async function resolvePlayableTracks(inputTracks, maxTracks = 12) {
  const { getBestUrl, search } = await import('../layer1-external/music/netease.js');
  const list = Array.isArray(inputTracks) ? inputTracks.slice(0, maxTracks) : [];
  const playable = [];
  for (const t of list) {
    let song = { song_id: String(t.song_id || ''), title: t.title || '', artist: t.artist || '' };
    let url = null;
    if (/^\d+$/.test(song.song_id)) {
      try {
        const u = await getBestUrl(song.song_id);
        if (u?.url) url = u.url;
      } catch { /* fallback to search */ }
    }
    if (!url) {
      try {
        const q = [t.artist, t.title].filter(Boolean).join(' ');
        if (q) {
          const results = await search(q, 1);
          if (results[0]) {
            song = results[0];
            const u = await getBestUrl(song.song_id);
            if (u?.url) url = u.url;
          }
        }
      } catch { /* skip */ }
    }
    if (url) playable.push({ ...song, url, source: 'recommendation' });
  }
  return playable;
}

async function handleAPI(req, res, body) {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const path = url.pathname;

  try {
    // ═══════════════════════════════════════════════════════════
    // ★ v3.1: 音频代理 (来自 Mineradio 迁移)
    // 解决 HTML5 Audio 的 CORS/Referer 限制，支持 HTTP Range
    // ═══════════════════════════════════════════════════════════
    if (path === '/api/audio') {
      try {
        const audioUrl = url.searchParams.get('url');
        if (!audioUrl) { res.writeHead(400); res.end('Missing url'); return; }

        // ★ v3.10.5: 域名白名单 — 仅转发网易云音频 CDN，防止开放代理（SSRF）
        if (!isAllowedAudioUrl(audioUrl)) {
          logger.warn(`Audio proxy: blocked non-allowlist host for ${audioUrl.slice(0, 80)}`);
          res.writeHead(403); res.end('Forbidden host');
          return;
        }

        const range = req.headers.range || '';
        const proxyHeaders = audioProxyHeadersFor(audioUrl, range);

        // 使用 Node.js 内置 fetch (Node 18+)
        const up = await fetch(audioUrl, { headers: proxyHeaders });
        if (!up.ok && up.status !== 206) {
          logger.warn(`Audio proxy: upstream returned ${up.status} for ${audioUrl.slice(0, 80)}`);
        }

        const outHeaders = {
          'Content-Type': audioContentTypeForUrl(audioUrl, up.headers.get('content-type')),
          'Access-Control-Allow-Origin': '*',
          'Accept-Ranges': 'bytes',
        };
        const cl = up.headers.get('content-length');
        if (cl) outHeaders['Content-Length'] = cl;
        const cr = up.headers.get('content-range');
        if (cr) outHeaders['Content-Range'] = cr;

        res.writeHead(up.status, outHeaders);

        // 流式转发（★ v3.10.5: 客户端中断时取消上游读取，避免空耗带宽）
        if (up.body && up.body.getReader) {
          const reader = up.body.getReader();
          let clientClosed = false;
          const onClose = () => { clientClosed = true; };
          res.on('close', onClose);
          try {
            while (true) {
              const chunk = await reader.read();
              if (chunk.done) break;
              if (clientClosed) { try { await reader.cancel(); } catch { /* ignore */ } break; }
              res.write(chunk.value);
            }
          } catch (streamErr) {
            logger.debug(`Audio proxy: stream interrupted: ${streamErr.message}`);
          } finally {
            res.off('close', onClose);
          }
        }
        res.end();
      } catch (err) {
        logger.error(`Audio proxy error: ${err.message}`);
        if (!res.headersSent) { res.writeHead(502); res.end('Bad Gateway'); }
      }
      return;
    }

    // ═══════════════════════════════════════════════════════════
    //  TTS — 语音对话：DeepSeek 语音合成，返回 WAV 音频
    // ═══════════════════════════════════════════════════════════
    if (path === '/api/tts' && req.method === 'POST') {
      try {
        const text = String(body?.text || '').trim();
        if (!text) return json(res, { success: false, error: '缺少文本' }, 400);

        const voiceId = body?.voiceId === 'tide' ? 'tide' : 'stella';
        const { synthesizeSpeech } = await import('../layer1-external/brain/speech.js');
        const { buffer, contentType } = await synthesizeSpeech(text.slice(0, 2000), voiceId);

        res.writeHead(200, {
          'Content-Type': contentType,
          'Content-Length': buffer.length,
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
        });
        res.end(buffer);
      } catch (err) {
        // ★ 未配置 API Key 属稳定状态：返回 501，前端记住后本页会话内改用浏览器合成，不再重复请求
        if (/未配置 DEEPSEEK_API_KEY/.test(err.message)) {
          return json(res, { success: false, error: err.message }, 501);
        }
        logger.error(`API: TTS failed: ${err.message}`);
        if (!res.headersSent) json(res, { success: false, error: err.message }, 500);
      }
      return;
    }

    // ═══════════════════════════════════════════════════════════
    //  ASR — 语音对话：DeepSeek 语音识别（原始 WAV 音频二进制 body）
    // ═══════════════════════════════════════════════════════════
    if (path === '/api/asr' && req.method === 'POST') {
      try {
        const raw = body?._raw;
        if (!raw || !raw.length) return json(res, { success: false, error: '缺少音频数据' }, 400);
        if (raw.length > 8 * 1024 * 1024) return json(res, { success: false, error: '音频超过 8 MiB 限制' }, 413);

        const { recognizeSpeech } = await import('../layer1-external/brain/speech.js');
        const result = await recognizeSpeech(raw, 'speech.wav', 'audio/wav');
        return json(res, {
          success: true,
          text: result.text,
          duration_ms: result.durationMs,
          request_id: result.requestId,
        });
      } catch (err) {
        logger.error(`API: ASR failed: ${err.message}`);
        return json(res, { success: false, error: err.message }, 500);
      }
    }

    // ═══════════════════════════════════════════════════════════
    //  WEB LOGIN (Puppeteer 自动登录 — 核心方案)
    //  使用系统浏览器打开网易云官方登录页，自动读取Cookie
    //  对应 Mineradio: desktop/main.js → openNeteaseMusicLoginWindow()
    // ═══════════════════════════════════════════════════════════

    // 启动网页登录会话
    if (path === '/api/login/web/start' && req.method === 'POST') {
      try {
        const { startWebLogin } = await import('../layer1-external/ncm/web-login.js');
        logger.info('API: Starting web login session...');
        
        const { sessionId } = await startWebLogin();
        
        logger.info(`API: ✓ Web login session started — ${sessionId}`);
        
        return json(res, { 
          success: true, 
          sessionId,
          message: '登录窗口已打开，请在浏览器中完成登录',
        });
        
      } catch (startErr) {
        logger.error('API: Web login start failed', { error: startErr.message });
        return json(res, { 
          success: false, 
          error: startErr.message || '启动登录失败',
        }, 500);
      }
    }

    // 查询登录状态（前端轮询）
    if (path === '/api/login/web/status') {
      try {
        const { getLoginStatus } = await import('../layer1-external/ncm/web-login.js');
        const sessionId = url.searchParams.get('sessionId');
        
        if (!sessionId) {
          return json(res, { success: false, error: '缺少 sessionId' }, 400);
        }
        
        const status = getLoginStatus(sessionId);
        
        // 如果登录成功，保存Cookie并获取用户信息
        if (status.status === 'success' && status.cookie) {
          const { saveCookie, saveUserInfo } = await import('../layer1-external/ncm/cookie-store.js');
          const { user_account } = await import('../layer1-external/ncm/loader.js');
          
          await saveCookie(status.cookie);
          
          // 验证Cookie并获取完整用户信息
          let userInfo = status.userInfo || {};
          try {
            const accountRes = await user_account({ cookie: status.cookie });
            if (accountRes?.body?.code === 200) {
              const account = accountRes.body.account || {};
              const profile = accountRes.body.profile || {};
              userInfo = {
                userId: String(account.id || profile.userId || ''),
                nickname: profile.nickname || userInfo.nickname || '网易云用户',
                avatarUrl: profile.avatarUrl || userInfo.avatarUrl || '',
              };
              // ★ 持久化用户信息
              await saveUserInfo(userInfo);
              logger.info(`API: ✓ Web login verified — ${userInfo.nickname} (UID:${userInfo.userId})`);
            }
          } catch (verifyErr) {
            logger.warn('API: Cookie verification failed (non-critical)', { error: verifyErr.message });
          }

          // ★ v3.2/v3.10.5: 设置 player UID + 认领遗留数据 + sync UID
          await applyLoginSession(userInfo.userId);
          
          // 推送登录成功事件
          broadcastSSE('login-done', {
            success: true,
            nickname: userInfo.nickname,
            userId: userInfo.userId,
            avatarUrl: userInfo.avatarUrl,
            method: 'web',
          });
          
          return json(res, {
            success: true,
            status: 'success',
            ...userInfo,
          });
        }
        
        // 返回当前状态
        return json(res, {
          success: status.status === 'success',
          status: status.status,
          error: status.error,
          elapsed: status.elapsed,
        });
        
      } catch (statusErr) {
        logger.error('API: Login status check failed', { error: statusErr.message });
        return json(res, { success: false, error: statusErr.message }, 500);
      }
    }

    // 取消登录
    if (path === '/api/login/web/cancel' && req.method === 'POST') {
      try {
        const { cancelWebLogin } = await import('../layer1-external/ncm/web-login.js');
        const sessionId = body.sessionId;
        
        if (sessionId) {
          await cancelWebLogin(sessionId);
        }
        
        return json(res, { success: true, message: '登录已取消' });
      } catch (cancelErr) {
        return json(res, { success: false, error: cancelErr.message }, 500);
      }
    }

    // 检查系统浏览器是否可用
    if (path === '/api/login/web/check') {
      try {
        const { existsSync } = await import('node:fs');
        const { platform } = await import('node:os');
        const os = platform();
        
        let browserPath = null;
        let browserName = '';
        
        if (os === 'win32') {
          const candidates = [
            { path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', name: 'Chrome' },
            { path: 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe', name: 'Chrome' },
            { path: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', name: 'Edge' },
            { path: 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe', name: 'Edge' },
          ];
          for (const c of candidates) {
            if (existsSync(c.path)) { browserPath = c.path; browserName = c.name; break; }
          }
        }
        
        // 检查 puppeteer-core 是否安装
        let puppeteerAvailable = false;
        try {
          await import('puppeteer-core');
          puppeteerAvailable = true;
        } catch (_) {}
        
        return json(res, {
          available: !!(browserPath && puppeteerAvailable),
          browser: browserName,
          browserPath,
          puppeteerCore: puppeteerAvailable,
        });
      } catch (checkErr) {
        return json(res, { available: false, error: checkErr.message });
      }
    }

    // --- 旧版 API 二维码登录（保留作为降级方案） ---
    if (path === '/api/login-qr' && req.method === 'POST') {
      try {
        const { loginByQR } = await import('../layer1-external/ncm/account.js');
        logger.info('API: Generating QR code...');
        
        const { qrKey, qrImgBase64, waitForScan } = await loginByQR();
        
        // 验证数据完整性
        if (!qrImgBase64) {
          throw new Error('二维码图片数据为空');
        }
        
        logger.info(`API: QR generated successfully (key=${qrKey?.slice(0,8)}..., base64 length=${qrImgBase64.length})`);
        
        // ★ 注册全局回调：监听扫码中间状态（code=802）
        globalThis._onQRScanned = (scanData) => {
          logger.info(`API: QR scanned event received — ${scanData.message}`);
          broadcastSSE('qr-scanned', scanData);
        };
        
        // 启动轮询（不阻塞响应）
        waitForScan()
          .then(r => {
            logger.info(`API: QR scan success — user: ${r.nickname}`);
            
            // 清理全局回调
            delete globalThis._onQRScanned;
            
            broadcastSSE('login-done', { 
              success: true, 
              nickname: r.nickname, 
              userId: r.userId,
              avatarUrl: r.avatarUrl 
            });
          })
          .catch(e => {
            logger.error(`API: QR scan failed: ${e.message}`);
            
            // 清理全局回调
            delete globalThis._onQRScanned;
            
            // 区分不同的失败类型
            let errorMsg = e.message;
            if (e.message === 'QR_EXPIRED') {
              errorMsg = '二维码已过期，请重新生成';
            } else if (e.message === 'TIMEOUT') {
              errorMsg = '等待超时（3分钟），请重试';
            } else if (e.message.startsWith('POLL_ERROR')) {
              errorMsg = '网络异常，请检查连接后重试';
            }
            
            broadcastSSE('login-done', { success: false, error: errorMsg });
          });
        
        // 标准化base64数据（确保前端能正确渲染）
        let standardizedBase64 = qrImgBase64;
        
        // 如果已经包含了data URI前缀，提取纯base64部分
        if (standardizedBase64.includes(',')) {
          standardizedBase64 = standardizedBase64.split(',')[1];
          logger.debug('API: Stripped existing data URI prefix from base64');
        }
        
        // 如果不是纯base64字符，记录警告
        if (!/^[A-Za-z0-9+/=]+$/.test(standardizedBase64)) {
          logger.warn('API: QR base64 data may contain non-base64 characters!');
        }
        
        return json(res, { 
          success: true,
          qrKey, 
          qrImgBase64: standardizedBase64,
          expiresIn: 120000  // 二维码有效期120秒
        });
        
      } catch (qrError) {
        logger.error(`API: QR generation failed: ${qrError.message}`, {
          stack: qrError.stack
        });
        return json(res, { 
          success: false, 
          error: qrError.message || '二维码生成失败',
          details: process.env.NODE_ENV === 'development' ? qrError.stack : undefined
        }, 500);
      }
    }

    // ★ 官方网页登录代理（核心方案）
    // 前端会打开一个新窗口加载网易云官方登录页面
    // 用户在官方页面登录后，前端通过postMessage回传Cookie
    // 这个端点接收Cookie并验证保存
    if (path === '/api/login-web-cookie' && req.method === 'POST') {
      try {
        const r = await loginWithCookie(body.cookie, {
          label: 'Web',
          missingHint: '请确保已在官方页面完成登录',
          method: 'web',
        });
        if (r.error) return json(res, { success: false, error: r.error }, r.status);
        return json(res, { success: true, ...r.userInfo });
      } catch (webError) {
        logger.error(`API: Web login failed: ${webError.message}`);
        return json(res, {
          success: false,
          error: `Cookie验证失败: ${webError.message}`
        }, 500);
      }
    }

    if (path === '/api/login-phone' && req.method === 'POST') {
      try {
        const { loginByPhone } = await import('../layer1-external/ncm/account.js');
        logger.info(`API: Phone login attempt for ${body.phone?.slice(0,3)}****${body.phone?.slice(-4)}`);
        
        const result = await loginByPhone(body.phone, body.password);
        
        logger.info(`API: ✓ Phone login success — ${result.nickname} (UID:${result.userId})`);
        
        broadcastSSE('login-done', { 
          success: true, 
          nickname: result.nickname, 
          userId: result.userId,
          avatarUrl: result.avatarUrl,
          method: 'phone'
        });
        
        return json(res, { 
          success: true, 
          nickname: result.nickname, 
          userId: result.userId,
          avatarUrl: result.avatarUrl,
        });
      } catch (phoneError) {
        logger.error(`API: Phone login failed: ${phoneError.message}`);
        
        // 友好化错误提示
        let errMsg = phoneError.message || '登录失败';
        let statusCode = 400;
        
        if (errMsg.includes('密码错误')) {
          statusCode = 401;
        } else if (errMsg.includes('不存在')) {
          statusCode = 404;
        } else if (errMsg.includes('验证码')) {
          statusCode = 423;
        }
        
        return json(res, { 
          success: false, 
          error: errMsg,
          code: statusCode,
        }, statusCode);
      }
    }

    // ★ v3.1: 获取用户信息（登录态 + 头像昵称 + 缓存摘要）
    if (path === '/api/user/info') {
      try {
        const { loadCookie, loadUserInfo, verifyCookie, saveUserInfo } = await import('../layer1-external/ncm/cookie-store.js');
        const cookie = await loadCookie();
        if (!cookie) {
          const player = await import('../layer2-local-brain/player.js');
          player.setCurrentUID(null);
          const { setSyncUID } = await import('../layer1-external/ncm/sync-manager.js');
          setSyncUID(null);
          return json(res, { loggedIn: false, userId: '', nickname: '', avatarUrl: '', cachedCount: 0 });
        }

        // ★ v3.8.0: 先恢复 UID（即便 cookie 校验失败也保留本地缓存可读，不抹掉 UID）
        let userInfo = await loadUserInfo();
        if (!userInfo?.userId) {
          try {
            const { user_account } = await import('../layer1-external/ncm/loader.js');
            const acc = await user_account({ cookie });
            if (acc?.body?.code === 200) {
              userInfo = {
                userId: String(acc.body.account?.id || acc.body.profile?.userId || ''),
                nickname: acc.body.profile?.nickname || '',
                avatarUrl: acc.body.profile?.avatarUrl || '',
              };
              if (userInfo.userId) await saveUserInfo(userInfo);
            }
          } catch { /* ignore */ }
        }
        const uid = userInfo?.userId || '';
        if (uid) await applyLoginSession(uid);

        const checked = await verifyCookie(cookie);
        const valid = checked.valid;
        const { getCachedSongCounts, getSyncStatus } = await import('../layer1-external/ncm/sync-manager.js');
        const { isSyncing } = await import('../layer1-external/ncm/sync-service.js');
        const syncStatus = getSyncStatus(uid);
        const cachedCount = uid ? (getCachedSongCounts({ uid }).total || 0) : 0;

        return json(res, {
          loggedIn: valid,
          online: checked.online,
          offlineHours: checked.offlineHours || 0,
          hasCachedSession: !!uid,
          userId: uid,
          nickname: userInfo?.nickname || '',
          avatarUrl: userInfo?.avatarUrl || '',
          cachedCount,
          lastSyncAt: syncStatus.lastSyncAt || 0,
          syncStatus: syncStatus.status || 'never',
          isSyncing: isSyncing(uid),
        });
      } catch (e) {
        return json(res, { loggedIn: false, nickname: '', avatarUrl: '', userId: '', cachedCount: 0 });
      }
    }

    if (path === '/api/check-login') {
      const { verifyCookie } = await import('../layer1-external/ncm/cookie-store.js');
      const { loadCookie } = await import('../layer1-external/ncm/cookie-store.js');
      const cookie = await loadCookie();
      const checked = await verifyCookie(cookie);
      return json(res, { loggedIn: checked.valid, online: checked.online });
    }

    // ★ v3.1: 退出登录（保留本地缓存数据）
    if (path === '/api/logout' && req.method === 'POST') {
      try {
        const { clearCookie, loadUserInfo } = await import('../layer1-external/ncm/cookie-store.js');
        const userInfo = await loadUserInfo();
        const uid = userInfo?.userId || '';
        // 清除登录凭证 + 用户信息
        await clearCookie();
        await (await import('../layer1-external/ncm/cookie-store.js')).clearUserInfo();
        // ★ v3.2/v3.10.5: 清除 player UID + sync UID（数据隔离）
        await applyLoginSession(null);
        logger.info(`API: logout — uid=${uid}, cache preserved`);
        broadcastSSE('login-done', { success: false, error: 'logout' });
        return json(res, { success: true, message: '已退出登录，本地缓存已保留' });
      } catch (e) {
        return json(res, { success: false, error: e.message }, 500);
      }
    }

    // ★ v3.1: 清除本地全部缓存（独立于退出登录）
    if (path === '/api/clear-cache' && req.method === 'POST') {
      try {
        const { loadUserInfo, clearCookie, clearUserInfo } = await import('../layer1-external/ncm/cookie-store.js');
        const userInfo = await loadUserInfo();
        const uid = userInfo?.userId || '';
        
        const { getDB } = await import('../layer2-local-brain/state.js');
        const db = getDB();
        // 彻底删除所有缓存数据
        db.prepare('DELETE FROM ncm_songs').run();
        db.prepare('DELETE FROM ncm_sync_state').run();
        db.prepare("DELETE FROM messages").run();
        db.prepare('DELETE FROM local_likes').run();
        db.prepare('DELETE FROM daily_songs').run();
        db.prepare('DELETE FROM daily_playlists').run();
        db.prepare('DELETE FROM feedback_events').run();
        db.prepare('DELETE FROM radio_sessions').run();
        // 清除登录凭证和用户信息
        await clearCookie();
        await clearUserInfo();
        // ★ v3.2/v3.10.5: 清除 player UID + sync UID
        await applyLoginSession(null);
        const { saveToDisk } = await import('../layer2-local-brain/state.js');
        saveToDisk();

        logger.info(`API: clear-cache — uid=${uid}, all local data removed`);
        broadcastSSE('login-done', { success: false, error: 'cache_cleared' });
        return json(res, { success: true, message: '本地缓存已全部清除' });
      } catch (e) {
        return json(res, { success: false, error: e.message }, 500);
      }
    }

    // ★ 新增：Cookie导入登录（最可靠的方式）
    if (path === '/api/login-cookie' && req.method === 'POST') {
      try {
        const r = await loginWithCookie(body.cookie, {
          label: 'Cookie',
          missingHint: '请确保你已登录网易云后再复制Cookie',
          method: 'cookie',
        });
        if (r.error) return json(res, { success: false, error: r.error }, r.status);
        return json(res, { success: true, ...r.userInfo });
      } catch (cookieError) {
        logger.error(`API: Cookie login failed: ${cookieError.message}`);
        return json(res, {
          success: false,
          error: `Cookie验证失败: ${cookieError.message}`
        }, 500);
      }
    }

    // --- Sync ---
    // ★ v3.8.0: 统一走单飞同步服务 sync-service（增量数据 + 每日推荐，不再蒸馏）

    if (path === '/api/sync/smart' && req.method === 'POST') {
      try {
        const player = await import('../layer2-local-brain/player.js');
        const uid = player.getCurrentUID();
        if (!uid) {
          return json(res, { success: false, error: 'not_logged_in' });
        }
        const { syncNow } = await import('../layer1-external/ncm/sync-service.js');
        const result = await syncNow(uid, { trigger: 'manual' });
        return json(res, result);
      } catch (e) {
        logger.error('API: smart sync failed', { error: e.message });
        return json(res, { success: false, error: e.message }, 500);
      }
    }

    // ★ v3.1: 获取同步状态
    if (path === '/api/sync/status') {
      try {
        const { getSyncStatus } = await import('../layer1-external/ncm/sync-manager.js');
        const { isSyncing } = await import('../layer1-external/ncm/sync-service.js');
        const player = await import('../layer2-local-brain/player.js');
        const uid = player.getCurrentUID();
        return json(res, { success: true, ...getSyncStatus(uid), isSyncing: isSyncing(uid) });
      } catch (e) {
        return json(res, { success: false, error: e.message }, 500);
      }
    }

    // ★ v3.3: 获取歌曲列表 — "全部歌曲"(ncm_songs) 或 "我喜爱的"(local_likes)
    if (path === '/api/songs') {
      const player = await import('../layer2-local-brain/player.js');
      const uid = player.getCurrentUID();
      if (!uid) {
        return json(res, { success: false, songs: [], counts: { total: 0 }, error: 'not_logged_in' });
      }

      const source = url.searchParams.get('source') || '';
      // ★ v3.10.5: NaN 参数防护（page/limit 非法时回退默认值）
      const page = intParam(url, 'page', 1, 1, 1_000_000);
      const limit = intParam(url, 'limit', 100, 1, 500);
      const offset = (page - 1) * limit;

      // ★ v3.3: source='local_likes' → 平台内喜欢列表；其他 → 网易云全部歌曲
      if (source === 'local_likes') {
        const allLikes = player.getLocalLikes(limit);
        const total = player.getLocalLikesCount();
        return json(res, {
          success: true,
          songs: allLikes.map(s => ({ ...s, source: 'local_likes' })),
          counts: { total },
          pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }
        });
      }

      // 默认：网易云全部歌曲
      const { getCachedSongs, getCachedSongCounts } = await import('../layer1-external/ncm/sync-manager.js');
      const songs = getCachedSongs({ limit, offset, uid });
      const counts = getCachedSongCounts({ uid });
      const total = counts.total;

      return json(res, {
        success: true,
        songs,
        counts,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }
      });
    }

    // ★ v3.3: 获取各分类数量
    if (path === '/api/songs/count') {
      const player = await import('../layer2-local-brain/player.js');
      const uid = player.getCurrentUID();
      if (!uid) {
        return json(res, { success: false, total: 0, local_likes: 0, error: 'not_logged_in' });
      }
      const { getCachedSongCounts } = await import('../layer1-external/ncm/sync-manager.js');
      const ncmCounts = getCachedSongCounts({ uid });
      const localLikesCount = player.getLocalLikesCount();
      return json(res, { success: true, ...ncmCounts, local_likes: localLikesCount });
    }

    if (path === '/api/sync' && req.method === 'POST') {
      // ★ v3.2: 登录态拦截
      const player = await import('../layer2-local-brain/player.js');
      const uid = player.getCurrentUID();
      if (!uid) {
        return json(res, { success: false, error: 'not_logged_in' });
      }
      const { syncNow } = await import('../layer1-external/ncm/sync-service.js');
      const result = await syncNow(uid, { trigger: 'manual' });
      return json(res, result);
    }

    // --- NL Query ---
    if (path === '/api/nl' && req.method === 'POST') {
      try {
        const { handleNaturalLanguage } = await import('../layer2-local-brain/nl-handler.js');

        const result = await handleNaturalLanguage(body.text, {
          count: body.count,
          scene: body.scene,      // ★ v3.11.1: 场景模板 key（非法值在 scene-presets 归一化回退）
          explore: body.explore,  // ★ v3.11.1: 探索度 0/30/60/100
          sayLen: body.sayLen,    // ★ v3.11.4: 讲解长度 brief/standard/detailed
          onSay: (say, meta) => {
            // ★ v3.11.0: 透传流式标志（stream/final），前端据此做增量气泡
            broadcastSSE('nl-say', {
              say,
              stream: !!(meta && meta.stream),
              final: !!(meta && meta.final),
              timestamp: Date.now(),
            });
          },
          onTracks: (tracks, decision, mode) => {
            // ★ 实时推送 LLM 推荐（DJ 播报已在 nl-say 推送，此处推送理由+赏析卡片）
            // ★ v3.11.3: 携带 playNow（用户提到的歌曲 → 前端自动点播）
            broadcastSSE('nl-decision', {
              reason: decision?.reason || '',
              tracks: tracks.map(mapTrackDto),
              mode: mode || 'llm',
              playNow: decision?.playNow ? mapTrackDto(decision.playNow) : null,
            });
          },
        });

        const playCount = result.decision?.play?.length || 0;
        return json(res, {
          success: result.success,
          decision: {
            say: result.decision?.say || '',
            reason: result.decision?.reason || '',
            play: (result.decision?.play || []).map(mapTrackDto),
            playNow: result.decision?.playNow ? mapTrackDto(result.decision.playNow) : null,
          },
          mode: result.mode,
          latency_ms: result.latency_ms,
          tracks_count: playCount,
          error: result.error,
        });
      } catch (e) {
        logger.error('API: NL failed', { error: e.message, stack: e.stack });
        // ★ v3.10.5: 堆栈只留在日志，不回传客户端
        return json(res, { success: false, error: e.message }, 500);
      }
    }

    // --- Player ---

    // ★ v3.3: 从缓存加载网易云歌曲到播放队列（仅 liked）
    if (path === '/api/player/load-ncm' && req.method === 'POST') {
      try {
        const player = await import('../layer2-local-brain/player.js');
        const limit = body.limit || 50;
        const tracks = player.loadNCMToQueue({ limit, shuffle: true });
        return json(res, { success: true, tracksLoaded: tracks.length });
      } catch (e) {
        return json(res, { success: false, error: e.message }, 500);
      }
    }

    // ★ v3.1: 获取播放队列
    if (path === '/api/player/queue') {
      const player = await import('../layer2-local-brain/player.js');
      return json(res, { success: true, ...player.getQueue() });
    }

    if (path === '/api/player' && req.method === 'POST') {
      const player = await import('../layer2-local-brain/player.js');
      const { action, payload } = body;
      switch (action) {
        case 'skip': await player.skip('manual'); break;
        case 'previous': await player.previous(); break;
        case 'replay': await player.replay(); break;
        case 'pause': player.pause(); break;
        case 'resume': await player.resume(); break;
        case 'like':   // ★ v3.3: 'like' 统一走 toggle_like 逻辑
        case 'toggle_like': {
          const result = player.toggleLike();
          return json(res, { ...player.getStatus(), ...result });
        }
        case 'dislike': await player.feedback(-1); break;
        case 'play': {
          if (payload) {
            const { getBestUrl, search } = await import('../layer1-external/music/netease.js');
            let playPayload = { ...payload };
            let u = null;
            if (/^\d+$/.test(String(payload.song_id || ''))) {
              u = await getBestUrl(payload.song_id);
            }
            // ★ v3.10.0: 原曲不可播（灰歌/版权）时自动搜索同名替代版本
            if (!u?.url) {
              const q = [payload.artist, payload.title].filter(Boolean).join(' ');
              if (q) {
                try {
                  const results = await search(q, 3);
                  for (const alt of results) {
                    if (String(alt.song_id) === String(payload.song_id)) continue;
                    const au = await getBestUrl(alt.song_id);
                    if (au?.url) { u = au; playPayload = { ...alt }; break; }
                  }
                } catch { /* ignore */ }
              }
            }
            if (u?.url) await player.play([{ ...playPayload, url: u.url, source: 'user_command' }]);
          }
          break;
        }
        case 'play_list': {
          // ★ v3.7.0/v3.8.4: 批量播放推荐列表（优先真实 song_id 直连，失败回退搜索）
          const playable = await resolvePlayableTracks(payload?.tracks);
          if (playable.length > 0) {
            await player.play(playable);
          }
          const requested = Array.isArray(payload?.tracks) ? Math.min(payload.tracks.length, 12) : 0;
          return json(res, { ...player.getStatus(), resolved: playable.length, requested });
        }
        case 'enqueue_list': {
          // ★ v3.8.4: 电台自动续播 — 追加到队列末尾（不打断当前播放；空闲时自动开始）
          const playable = await resolvePlayableTracks(payload?.tracks);
          if (playable.length > 0) {
            const st = player.getStatus();
            if (st.current && (st.state === 'playing' || st.state === 'paused' || st.state === 'fetching')) {
              player.enqueue(playable);
            } else {
              await player.play(playable);
            }
          }
          const requested = Array.isArray(payload?.tracks) ? Math.min(payload.tracks.length, 12) : 0;
          return json(res, { ...player.getStatus(), resolved: playable.length, requested });
        }
      }
      return json(res, player.getStatus());
    }

    // ★ v3.8.4: 推荐卡片直接喜欢/取消喜欢（不需要播放）
    if (path === '/api/likes/toggle' && req.method === 'POST') {
      try {
        const player = await import('../layer2-local-brain/player.js');
        const r = player.toggleLocalLike(body);
        if (r.error === 'not_logged_in') return json(res, { success: false, error: 'not_logged_in' }, 401);
        return json(res, { success: !r.error, ...r });
      } catch (e) {
        return json(res, { success: false, error: e.message }, 500);
      }
    }

    // ★ v3.8.4/v3.10.3: 电台自动续播 — 延续当前电台氛围生成下一批推荐
    if (path === '/api/radio/next' && req.method === 'POST') {
      try {
        const player = await import('../layer2-local-brain/player.js');
        const uid = player.getCurrentUID();
        if (!uid) return json(res, { success: false, error: 'not_logged_in' }, 401);
        const { requestRadioNext } = await import('../layer2-local-brain/radio-continue.js');
        const { handleNaturalLanguage } = await import('../layer2-local-brain/nl-handler.js');
        const result = await requestRadioNext({
          body,
          handleNaturalLanguage,
          // body.scene / body.explore 由 requestRadioNext 内部透传（★ v3.11.1）
          onSay: (say, meta) => broadcastSSE('nl-say', {
            say,
            auto: true,
            stream: !!(meta && meta.stream),
            final: !!(meta && meta.final),
            timestamp: Date.now(),
          }),
          onTracks: (tracks, decision, mode) => broadcastSSE('nl-decision', {
            reason: decision?.reason || '',
            tracks,
            mode: mode || 'llm',
            auto: true,
          }),
        });
        return json(res, result);
      } catch (e) {
        logger.error('API: radio next failed', { error: e.message });
        return json(res, { success: false, error: e.message }, 500);
      }
    }

    // ★ v3.11.2: 电台历史统计（即时 SQL，不恢复蒸馏）
    if (path === '/api/radio/stats') {
      try {
        const player = await import('../layer2-local-brain/player.js');
        const uid = player.getCurrentUID();
        if (!uid) return json(res, { success: false, error: 'not_logged_in' }, 401);
        const { getDB } = await import('../layer2-local-brain/state.js');
        const { getRadioStats } = await import('../layer2-local-brain/radio-stats.js');
        return json(res, { success: true, stats: getRadioStats(getDB(), uid) });
      } catch (e) {
        logger.error('API: radio stats failed', { error: e.message });
        return json(res, { success: false, error: e.message }, 500);
      }
    }

    // ★ v3.3: 获取平台内喜欢列表（local_likes 表，与网易云隔离）
    if (path === '/api/local-likes') {
      const player = await import('../layer2-local-brain/player.js');
      const uid = player.getCurrentUID();
      if (!uid) {
        return json(res, { success: false, songs: [], count: 0, error: 'not_logged_in' });
      }
      const limit = intParam(url, 'limit', 500, 1, 1000);
      try {
        const songs = player.getLocalLikes(limit);
        const count = player.getLocalLikesCount();
        return json(res, { success: true, songs, count });
      } catch (e) {
        return json(res, { success: false, songs: [], count: 0, error: e.message });
      }
    }

    if (path === '/api/status') {
      const { getStatus } = await import('../layer2-local-brain/player.js');
      return json(res, getStatus());
    }

    if (path === '/api/search') {
      const q = url.searchParams.get('q');
      const limit = intParam(url, 'limit', 15, 1, 30);
      const { search } = await import('../layer1-external/music/netease.js');
      return json(res, await search(q || '', limit));
    }

    // ★ v2.2: 当前歌曲歌词（同步 LRC）
    if (path === '/api/lyric') {
      const songId = url.searchParams.get('song_id') || '';
      try {
        const { getLyric } = await import('../layer1-external/music/netease.js');
        const data = await getLyric(songId);
        return json(res, { success: !!(data.lrc || data.tlyric), ...data });
      } catch (e) {
        return json(res, { success: false, error: e.message, lrc: '', tlyric: '', romalrc: '', pureMusic: false }, 500);
      }
    }

    // ★ v3.14: 专辑封面代理（同源 → 可供前景 canvas 取色，且避免第三方图片 CORS）
    if (path === '/api/cover') {
      const songId = String(url.searchParams.get('song_id') || '').trim();
      if (!/^\d+$/.test(songId)) { res.writeHead(404); res.end(); return; }
      const cached = _coverCache.get(songId);
      if (cached) {
        res.writeHead(200, { 'Content-Type': cached.ct, 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': '*' });
        return res.end(cached.buf);
      }
      try {
        const { getSongDetail } = await import('../layer1-external/music/netease.js');
        const songs = await getSongDetail([songId]);
        const s = songs?.[0] || {};
        const pic = s.al?.picUrl || s.album?.picUrl || '';
        let target = null;
        try { target = new URL(String(pic).replace(/^http:/i, 'https:')); } catch { target = null; }
        if (!target || !_validCoverUploadHost(target.hostname)) { res.writeHead(404); res.end(); return; }
        const candidates = [target.href];
        if (/^http:/i.test(String(pic))) candidates.push(String(pic));
        let upstream = null;
        for (const c of candidates) {
          try {
            const r = await fetch(c, {
              signal: AbortSignal.timeout(8000),
              headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://music.163.com/' },
            });
            if (r.ok) { upstream = r; break; }
          } catch { /* try next */ }
        }
        if (!upstream) { res.writeHead(404); res.end(); return; }
        const ct = upstream.headers.get('content-type') || 'image/jpeg';
        if (!ct.startsWith('image/')) { res.writeHead(404); res.end(); return; }
        const buf = Buffer.from(await upstream.arrayBuffer());
        _coverCache.set(songId, { buf, ct });
        if (_coverCache.size > 160) {
          const firstKey = _coverCache.keys().next().value;
          _coverCache.delete(firstKey);
        }
        res.writeHead(200, { 'Content-Type': ct, 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': '*' });
        return res.end(buf);
      } catch (e) {
        logger.warn('cover: failed', { songId, error: e.message });
        res.writeHead(404); res.end(); return;
      }
    }

    // ★ v3.10.0/v3.10.3: 相似歌曲（种子电台）
    if (path === '/api/similar') {
      const songId = url.searchParams.get('song_id');
      const limit = intParam(url, 'limit', 5, 1, 10);
      if (!songId) return json(res, { success: false, error: 'missing song_id' }, 400);
      try {
        const { getSimilarTracks } = await import('../layer1-external/music/similar.js');
        const songs = await getSimilarTracks(songId, { limit });
        return json(res, songs);
      } catch (e) {
        return json(res, { success: false, error: e.message }, 500);
      }
    }

    // ★ v3.10.0/v3.10.3: 跨设备备份导出 / 导入（仅当前登录用户的数据，不含 Cookie）
    if (path === '/api/backup/export') {
      try {
        const player = await import('../layer2-local-brain/player.js');
        const uid = player.getCurrentUID();
        if (!uid) return json(res, { success: false, error: 'not_logged_in' }, 401);
        const { getDB } = await import('../layer2-local-brain/state.js');
        const { exportBackup } = await import('../layer2-local-brain/backup.js');
        return json(res, exportBackup(getDB(), uid));
      } catch (e) {
        return json(res, { success: false, error: e.message }, 500);
      }
    }

    if (path === '/api/backup/import' && req.method === 'POST') {
      try {
        const player = await import('../layer2-local-brain/player.js');
        const uid = player.getCurrentUID();
        if (!uid) return json(res, { success: false, error: 'not_logged_in' }, 401);
        const { getDB, saveToDisk } = await import('../layer2-local-brain/state.js');
        const { importBackup } = await import('../layer2-local-brain/backup.js');
        const r = importBackup(getDB(), uid, body?.tables);
        saveToDisk();
        logger.info('API: backup imported', r.imported);
        return json(res, { success: true, imported: r.imported, totalSongs: r.totalSongs });
      } catch (e) {
        logger.error('API: backup import failed', { error: e.message });
        const code = e.message === 'invalid backup' ? 400 : 500;
        return json(res, { success: false, error: e.message }, code);
      }
    }

    // ★ v3.8.0: 蒸馏画像已废弃；保留 /api/taste 返回即时 SQL 统计（只读，不跑蒸馏）
    if (path === '/api/taste') {
      try {
        const player = await import('../layer2-local-brain/player.js');
        const uid = player.getCurrentUID();
        if (!uid) return json(res, { deprecated: true, mode: 'radio', total_songs: 0, local_likes: 0, top_artists: [] });
        const { getDB } = await import('../layer2-local-brain/state.js');
        const db = getDB();
        const total = db.prepare("SELECT COUNT(*) as cnt FROM ncm_songs WHERE source = 'liked' AND uid = ?").get(uid)?.cnt || 0;
        const localLikes = db.prepare('SELECT COUNT(*) as cnt FROM local_likes WHERE uid = ?').get(uid)?.cnt || 0;
        const topArtists = db.prepare(
          `SELECT artist, COUNT(*) as cnt FROM ncm_songs
           WHERE source = 'liked' AND uid = ? AND artist IS NOT NULL AND artist != ''
           GROUP BY artist ORDER BY cnt DESC LIMIT 20`
        ).all(uid).map(r => ({ name: r.artist, count: r.cnt }));
        const dailyCount = db.prepare('SELECT COUNT(*) as cnt FROM daily_songs WHERE uid = ?').get(uid)?.cnt || 0;
        return json(res, {
          deprecated: true,
          mode: 'radio',
          total_songs: total,
          local_likes: localLikes,
          daily_songs: dailyCount,
          top_artists: topArtists,
        });
      } catch (e) {
        return json(res, { success: false, error: e.message }, 500);
      }
    }

    // ★ v3.7.0: 每日网易云推荐（缓存读取 / 手动刷新）
    if (path === '/api/daily') {
      const player = await import('../layer2-local-brain/player.js');
      const uid = player.getCurrentUID();
      if (!uid) return json(res, { success: false, error: 'not_logged_in' }, 401);
      const { getDailyPool, refreshDailyRecommendations, isDailyFresh } = await import('../layer1-external/ncm/daily-recommend.js');
      if (req.method === 'POST') {
        const r = await refreshDailyRecommendations(uid);
        return json(res, { success: r.refreshed, ...r, pool: getDailyPool(uid), fresh: isDailyFresh(uid) });
      }
      const pool = getDailyPool(uid);
      return json(res, { success: true, pool, fresh: isDailyFresh(uid) });
    }

    if (path === '/api/weather') {
      const { getCurrentWeather } = await import('../layer1-external/voice/weather.js');
      return json(res, await getCurrentWeather());
    }

    json(res, { error: 'unknown endpoint' }, 404);
  } catch (e) {
    logger.error('API error', { path, error: e.message });
    json(res, { error: e.message }, 500);
  }
}

// ---------------------------------------------------------------------------
// SSE (Server-Sent Events) for real-time push
// ---------------------------------------------------------------------------

const sseClients = new Set();

function broadcastSSE(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of sseClients) c.write(msg);
}

// Push player state every second（★ v3.10.5: 无客户端时跳过，避免空转）
setInterval(() => {
  if (sseClients.size === 0) return;
  import('../layer2-local-brain/player.js').then(p => {
    broadcastSSE('player-state', p.getStatus());
  }).catch(() => {});
}, 1000);

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  // SSE stream
  if (url.pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  // CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST', 'Access-Control-Allow-Headers': 'Content-Type' });
    return res.end();
  }

  // API
  if (url.pathname.startsWith('/api/')) {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', c => {
      size += c.length;
      if (size > 12 * 1024 * 1024) { tooLarge = true; return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (tooLarge) {
        res.writeHead(413, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ success: false, error: '请求体过大' }));
        return;
      }
      const raw = Buffer.concat(chunks);
      let body = {};
      const ct = String(req.headers['content-type'] || '').toLowerCase();
      if (ct.includes('audio/') || ct.includes('application/octet-stream')) {
        body = { _raw: raw };
      } else if (raw.length) {
        try { body = JSON.parse(raw.toString('utf8')); } catch { body = {}; }
      }
      handleAPI(req, res, body).catch(err => {
        logger.error('HTTP: unhandled API error', { error: err.message, stack: err.stack });
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
          res.end(JSON.stringify({ success: false, error: err.message }));
        }
      });
    });
    return;
  }

  // Static files
  if (url.pathname === '/' || url.pathname === '/index.html') return serveFile(res, 'index.html', 'text/html');
  if (url.pathname === '/style.css') return serveFile(res, 'style.css', 'text/css');
  if (url.pathname === '/scenes.css') return serveFile(res, 'scenes.css', 'text/css');
  if (url.pathname === '/renderer.js') return serveFile(res, 'renderer.js', 'application/javascript');
  if (url.pathname === '/console-ui.js') return serveFile(res, 'console-ui.js', 'application/javascript');
  if (url.pathname === '/boot.js') return serveFile(res, 'boot.js', 'application/javascript');
  if (url.pathname === '/lyric-engine.js') return serveFile(res, 'lyric-engine.js', 'application/javascript');
  if (url.pathname === '/playback-intent.js') return serveFile(res, 'playback-intent.js', 'application/javascript');
  // ★ v3.14: 场景渲染器（SceneRenderer + 懒加载雨窗/星空模块/音频/raindrop-fx）
  if (url.pathname === '/scene-renderer.js') return serveFile(res, 'scene-renderer.js', 'application/javascript');
  if (url.pathname === '/scenes/rain-scene.js') return serveFile(res, 'scenes/rain-scene.js', 'application/javascript');
  if (url.pathname === '/scenes/midnight-scene.js') return serveFile(res, 'scenes/midnight-scene.js', 'application/javascript');
  if (url.pathname === '/scenes/galaxy-shader.js') return serveFile(res, 'scenes/galaxy-shader.js', 'application/javascript');
  if (url.pathname === '/scenes/commute-scene.js') return serveFile(res, 'scenes/commute-scene.js', 'application/javascript');
  if (url.pathname === '/scenes/workout-scene.js') return serveFile(res, 'scenes/workout-scene.js', 'application/javascript');
  if (url.pathname === '/scenes/study-scene.js') return serveFile(res, 'scenes/study-scene.js', 'application/javascript');
  if (url.pathname === '/audio/rain-loop.wav') return serveBinaryFile(res, 'audio/rain-loop.wav', 'audio/wav');
  if (url.pathname === '/audio/night-loop.wav') return serveBinaryFile(res, 'audio/night-loop.wav', 'audio/wav');
  if (url.pathname === '/audio/commute-loop.wav') return serveBinaryFile(res, 'audio/commute-loop.wav', 'audio/wav');
  if (url.pathname === '/audio/workout-loop.wav') return serveBinaryFile(res, 'audio/workout-loop.wav', 'audio/wav');
  if (url.pathname === '/audio/study-loop.wav') return serveBinaryFile(res, 'audio/study-loop.wav', 'audio/wav');
  if (url.pathname === '/vendor/raindrop-fx.js') return serveVendorFile(res, 'raindrop-fx/bundle/index.js', 'application/javascript');
  if (RENDERER_FONT_ROUTES[url.pathname]) {
    return serveBinaryFile(res, 'fonts/' + RENDERER_FONT_ROUTES[url.pathname], 'font/woff2');
  }
  if (url.pathname === '/favicon.ico') { res.writeHead(204); res.end(); return; }

  res.writeHead(404); res.end('Not found');
});

// ---------------------------------------------------------------------------
// ★ v3.1: 音频代理辅助函数 — ★ v3.10.5 已抽离至 electron/audio-proxy.js（可单测）
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// ★ v3.8.0: 启动恢复会话（无需重新登录即可识别缓存账号）
// ---------------------------------------------------------------------------

async function restoreSession() {
  try {
    const { loadCookie, loadUserInfo } = await import('../layer1-external/ncm/cookie-store.js');
    const cookie = await loadCookie();
    if (!cookie) {
      logger.info('Desktop: no cached cookie — waiting for login');
      return null;
    }
    const info = await loadUserInfo();
    const uid = info?.userId || '';
    if (!uid) {
      logger.info('Desktop: cached cookie found but user info missing — will resolve on /api/user/info');
      return null;
    }
    await applyLoginSession(uid);
    logger.info(`Desktop: restored cached session — uid=${uid} (${info.nickname || 'user'})`);
    return { uid, nickname: info.nickname || '', avatarUrl: info.avatarUrl || '' };
  } catch (e) {
    logger.warn('Desktop: restore session skipped', { error: e.message });
    return null;
  }
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

async function boot() {
  await initBackend();

  // ★ v3.1: 注册 SSE 广播器，使 player.js / sync-service / scheduler 能推送实时事件
  const { setSSEBroadcaster, getCurrentUID } = await import('../layer2-local-brain/player.js');
  setSSEBroadcaster(broadcastSSE);
  globalThis._broadcastSSE = broadcastSSE;

  // ★ v3.8.0: sql.js 内存库持久化保障（退出 flush + 周期兜底）
  const { closeDB, saveToDisk } = await import('../layer2-local-brain/state.js');
  process.once('SIGINT', () => { try { closeDB(); } catch {} process.exit(0); });
  process.once('SIGTERM', () => { try { closeDB(); } catch {} process.exit(0); });
  process.on('exit', () => { try { saveToDisk(); } catch {} });
  const flushTimer = setInterval(() => { try { saveToDisk(); } catch {} }, 60_000);
  if (flushTimer.unref) flushTimer.unref();

  // Player state listener → SSE
  const { onStateChange } = await import('../layer2-local-brain/player.js');
  onStateChange(() => {}); // SSE polling already handles this

  // ★ v3.8.0: 启动即恢复登录会话（设置 UID / syncUID / 认领遗留数据）
  await restoreSession();

  // ★ v3.8.3: 启动后台预热天气缓存（之后 AI 推荐不再等待天气网络请求）
  import('../layer1-external/voice/weather.js')
    .then(w => w.refreshWeatherInBackground())
    .catch(() => {});

  // ★ v3.10.5: 仅绑定本机回环地址 — API 无鉴权且含破坏性端点，不应暴露到局域网
  server.listen(PORT, '127.0.0.1', () => {
    logger.info(`Desktop: http://localhost:${PORT}`);

    // Open browser
    const url = `http://localhost:${PORT}`;
    const cmd = platform() === 'win32' ? `start "" "${url}"` :
                platform() === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
    if (process.env.DEEPSEEK_NO_OPEN !== '1') exec(cmd);

    console.log(`\n  🎵 DeepAudio Desktop 已启动\n  🌐 ${url}\n`);

    // ★ v3.8.0: 启动后自动增量同步（无需重新登录；单飞锁避免重复）
    setTimeout(async () => {
      try {
        const uid = getCurrentUID();
        if (!uid) return;
        const { getCachedSongCounts } = await import('../layer1-external/ncm/sync-manager.js');
        const counts = getCachedSongCounts({ uid });
        logger.info(`Desktop: 本地缓存 ${counts.total.toLocaleString()} 首 — 启动自动增量同步...`);
        const { syncNow } = await import('../layer1-external/ncm/sync-service.js');
        syncNow(uid, { trigger: 'startup' }).catch((e) => {
          logger.warn('Desktop: startup auto-sync failed (cache preserved)', { error: e.message });
        });
      } catch (e) { /* silent */ }
    }, 1500);
  });
}

boot();
