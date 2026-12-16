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

        // 流式转发
        if (up.body && up.body.getReader) {
          const reader = up.body.getReader();
          try {
            while (true) {
              const chunk = await reader.read();
              if (chunk.done) break;
              res.write(chunk.value);
            }
          } catch (streamErr) {
            logger.debug(`Audio proxy: stream interrupted: ${streamErr.message}`);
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

          // ★ v3.2: 设置 player UID + 认领遗留数据
          const player = await import('../layer2-local-brain/player.js');
          const { claimLegacyData } = await import('../layer2-local-brain/state.js');
          player.setCurrentUID(userInfo.userId);
          if (userInfo.userId) claimLegacyData(userInfo.userId);
          const { setSyncUID } = await import('../layer1-external/ncm/sync-manager.js');
          setSyncUID(userInfo.userId);
          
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
        const { saveCookie } = await import('../layer1-external/ncm/cookie-store.js');
        const { user_account } = await import('../layer1-external/ncm/loader.js');
        
        let cookie = (body.cookie || '').trim();
        
        if (!cookie) {
          return json(res, { success: false, error: 'Cookie不能为空' }, 400);
        }
        
        // 清理Cookie格式
        cookie = cookie.replace(/\s+/g, ' ').replace(/\r?\n/g, '').trim();
        
        // 检查必要字段
        if (!cookie.includes('MUSIC_U')) {
          return json(res, { 
            success: false, 
            error: 'Cookie中缺少MUSIC_U字段，请确保已在官方页面完成登录' 
          }, 400);
        }
        
        logger.info('API: Web login - validating cookie with NCM server...');
        
        // 验证Cookie是否有效
        const accountRes = await user_account({ cookie });
        const code = accountRes?.body?.code;
        
        if (code !== 200) {
          return json(res, { 
            success: false, 
            error: `Cookie无效或已过期 (code=${code})，请重新登录` 
          }, 401);
        }
        
        // Cookie有效，保存到本地
        const cookieStore = await import('../layer1-external/ncm/cookie-store.js');
        await cookieStore.saveCookie(cookie);

        const account = accountRes.body.account || {};
        const profile = accountRes.body.profile || {};

        const userInfo = {
          userId: String(account.id || profile.userId || ''),
          nickname: profile.nickname || '网易云用户',
          avatarUrl: profile.avatarUrl || '',
        };
        // ★ 持久化用户信息
        await cookieStore.saveUserInfo(userInfo);

        // ★ v3.2: 设置 player UID + 认领遗留数据
        const player = await import('../layer2-local-brain/player.js');
        const { claimLegacyData } = await import('../layer2-local-brain/state.js');
        player.setCurrentUID(userInfo.userId);
        if (userInfo.userId) claimLegacyData(userInfo.userId);
        const { setSyncUID } = await import('../layer1-external/ncm/sync-manager.js');
        setSyncUID(userInfo.userId);

        logger.info(`API: ✓ Web login success — ${userInfo.nickname} (UID:${userInfo.userId})`);

        broadcastSSE('login-done', {
          success: true,
          nickname: userInfo.nickname,
          userId: userInfo.userId,
          avatarUrl: userInfo.avatarUrl,
          method: 'web'
        });
        
        return json(res, { 
          success: true, 
          ...userInfo,
        });
        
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
        if (uid) {
          const player = await import('../layer2-local-brain/player.js');
          const { claimLegacyData } = await import('../layer2-local-brain/state.js');
          player.setCurrentUID(uid);
          claimLegacyData(uid);
          const { setSyncUID } = await import('../layer1-external/ncm/sync-manager.js');
          setSyncUID(uid);
        }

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
        // ★ v3.2: 清除 player UID + sync UID（数据隔离）
        const player = await import('../layer2-local-brain/player.js');
        player.setCurrentUID(null);
        const { setSyncUID } = await import('../layer1-external/ncm/sync-manager.js');
        setSyncUID(null);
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
        db.prepare('DELETE FROM ncm_playlist_sync').run();
        db.prepare('DELETE FROM taste_profile').run();
        db.prepare('DELETE FROM genre_cache').run();
        db.prepare('DELETE FROM plays').run();
        db.prepare("DELETE FROM messages").run();
        db.prepare('DELETE FROM local_likes').run();
        db.prepare('DELETE FROM daily_songs').run();
        db.prepare('DELETE FROM daily_playlists').run();
        db.prepare('DELETE FROM feedback_events').run();
        db.prepare('DELETE FROM radio_sessions').run();
        // 清除登录凭证和用户信息
        await clearCookie();
        await clearUserInfo();
        // ★ v3.2: 清除 player UID + sync UID
        const player = await import('../layer2-local-brain/player.js');
        player.setCurrentUID(null);
        const { setSyncUID } = await import('../layer1-external/ncm/sync-manager.js');
        setSyncUID(null);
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
        const { saveCookie } = await import('../layer1-external/ncm/cookie-store.js');
        const { user_account } = await import('../layer1-external/ncm/loader.js');
        
        let cookie = (body.cookie || '').trim();
        
        if (!cookie) {
          return json(res, { success: false, error: 'Cookie不能为空' }, 400);
        }
        
        // 清理Cookie格式（去除换行、多余空格）
        cookie = cookie.replace(/\s+/g, ' ').replace(/\r?\n/g, '').trim();
        
        // 检查是否包含必要字段
        if (!cookie.includes('MUSIC_U')) {
          return json(res, { 
            success: false, 
            error: 'Cookie中缺少MUSIC_U字段，请确保你已登录网易云后再复制Cookie' 
          }, 400);
        }
        
        logger.info('API: Cookie login - validating with NCM server...');
        
        // 验证Cookie是否有效
        const accountRes = await user_account({ cookie });
        const code = accountRes?.body?.code;
        
        if (code !== 200) {
          return json(res, { 
            success: false, 
            error: `Cookie无效或已过期 (code=${code})，请重新登录网易云后复制新的Cookie` 
          }, 401);
        }
        
        // Cookie有效，保存到本地
        await saveCookie(cookie);

        const account = accountRes.body.account || {};
        const profile = accountRes.body.profile || {};

        const userInfo = {
          userId: String(account.id || profile.userId || ''),
          nickname: profile.nickname || '网易云用户',
          avatarUrl: profile.avatarUrl || '',
        };

        // ★ v3.2: 设置 player UID + 认领遗留数据
        const player = await import('../layer2-local-brain/player.js');
        const { claimLegacyData } = await import('../layer2-local-brain/state.js');
        player.setCurrentUID(userInfo.userId);
        if (userInfo.userId) claimLegacyData(userInfo.userId);
        const { setSyncUID } = await import('../layer1-external/ncm/sync-manager.js');
        setSyncUID(userInfo.userId);

        logger.info(`API: ✓ Cookie login success — ${userInfo.nickname} (UID:${userInfo.userId})`);

        broadcastSSE('login-done', {
          success: true,
          nickname: userInfo.nickname,
          userId: userInfo.userId,
          avatarUrl: userInfo.avatarUrl,
          method: 'cookie'
        });
        
        return json(res, { 
          success: true, 
          ...userInfo,
        });
        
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
      const page = Math.max(1, parseInt(url.searchParams.get('page') || '1'));
      const limit = Math.min(parseInt(url.searchParams.get('limit') || '100'), 500);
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
          onSay: (say) => {
            broadcastSSE('nl-say', { say, timestamp: Date.now() });
          },
          onTracks: (tracks, decision, mode) => {
            // ★ 实时推送 LLM 推荐（DJ 播报已在 nl-say 推送，此处推送理由+赏析卡片）
            broadcastSSE('nl-decision', {
              reason: decision?.reason || '',
              tracks: tracks.map(mapTrackDto),
              mode: mode || 'llm',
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
          },
          mode: result.mode,
          latency_ms: result.latency_ms,
          tracks_count: playCount,
          error: result.error,
        });
      } catch (e) {
        logger.error('API: NL failed', { error: e.message, stack: e.stack });
        return json(res, { success: false, error: e.message, stack: e.stack }, 500);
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

    // ★ v3.8.4: 电台自动续播 — 延续当前电台氛围生成下一批推荐
    if (path === '/api/radio/next' && req.method === 'POST') {
      try {
        const player = await import('../layer2-local-brain/player.js');
        const uid = player.getCurrentUID();
        if (!uid) return json(res, { success: false, error: 'not_logged_in' }, 401);
        const count = Math.max(1, Math.min(10, parseInt(body.count) || 3));
        const prompt = body.prompt || '请延续当前电台氛围，继续推荐下一批歌曲，避免与上一批重复';
        const { handleNaturalLanguage } = await import('../layer2-local-brain/nl-handler.js');
        const result = await handleNaturalLanguage(prompt, {
          count,
          source: 'radio',
          onSay: (say) => broadcastSSE('nl-say', { say, auto: true, timestamp: Date.now() }),
          onTracks: (tracks, decision, mode) => broadcastSSE('nl-decision', {
            reason: decision?.reason || '',
            tracks: tracks.map(mapTrackDto),
            mode: mode || 'llm',
            auto: true,
          }),
        });
        return json(res, {
          success: result.success,
          decision: {
            say: result.decision?.say || '',
            reason: result.decision?.reason || '',
            play: (result.decision?.play || []).map(mapTrackDto),
          },
          mode: result.mode,
          latency_ms: result.latency_ms,
          error: result.error,
        });
      } catch (e) {
        logger.error('API: radio next failed', { error: e.message });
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
      const limit = Math.min(parseInt(url.searchParams.get('limit') || '500'), 1000);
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
      const limit = Math.min(parseInt(url.searchParams.get('limit') || '15'), 30);
      const { search } = await import('../layer1-external/music/netease.js');
      return json(res, await search(q || '', limit));
    }

    // ★ v3.10.0: 相似歌曲（种子电台）
    if (path === '/api/similar') {
      const songId = url.searchParams.get('song_id');
      const limit = Math.min(parseInt(url.searchParams.get('limit') || '5'), 10);
      if (!songId) return json(res, { success: false, error: 'missing song_id' }, 400);
      try {
        const { getSimilarSongs } = await import('../layer1-external/music/netease.js');
        const songs = await getSimilarSongs(songId);
        return json(res, (songs || []).slice(0, limit));
      } catch (e) {
        return json(res, { success: false, error: e.message }, 500);
      }
    }

    // ★ v3.10.0: 跨设备备份导出 / 导入（仅当前登录用户的数据，不含 Cookie）
    if (path === '/api/backup/export') {
      try {
        const player = await import('../layer2-local-brain/player.js');
        const uid = player.getCurrentUID();
        if (!uid) return json(res, { success: false, error: 'not_logged_in' }, 401);
        const { getDB } = await import('../layer2-local-brain/state.js');
        const db = getDB();
        const tables = {
          ncm_songs: db.prepare("SELECT song_id,title,artist,album,source,added_at FROM ncm_songs WHERE source='liked' AND uid=?").all(uid),
          local_likes: db.prepare('SELECT song_id,title,artist,album,liked_at FROM local_likes WHERE uid=?').all(uid),
          radio_sessions: db.prepare('SELECT style,queue_json,played_json,last_batch_json,batch_size,updated_at FROM radio_sessions WHERE uid=?').all(uid),
          messages: db.prepare('SELECT trace_id,role,content,source,created_at FROM messages WHERE uid=?').all(uid),
          feedback_events: db.prepare('SELECT song_id,title,artist,action,reason,created_at FROM feedback_events WHERE uid=?').all(uid),
          daily_songs: db.prepare('SELECT song_id,title,artist,album,reason,fetched_at FROM daily_songs WHERE uid=?').all(uid),
          daily_playlists: db.prepare('SELECT playlist_id,name,cover,track_count,fetched_at FROM daily_playlists WHERE uid=?').all(uid),
          ncm_sync_state: db.prepare('SELECT last_sync_at,sync_type,liked_count,status,error_message,updated_at FROM ncm_sync_state WHERE uid=?').all(uid),
        };
        return json(res, {
          success: true,
          version: '3.10.0',
          exportedAt: Date.now(),
          uid,
          tables,
        });
      } catch (e) {
        return json(res, { success: false, error: e.message }, 500);
      }
    }

    if (path === '/api/backup/import' && req.method === 'POST') {
      try {
        const player = await import('../layer2-local-brain/player.js');
        const uid = player.getCurrentUID();
        if (!uid) return json(res, { success: false, error: 'not_logged_in' }, 401);
        const tables = body?.tables;
        if (!tables || typeof tables !== 'object') return json(res, { success: false, error: 'invalid backup' }, 400);
        const { getDB, saveToDisk } = await import('../layer2-local-brain/state.js');
        const db = getDB();
        const counts = {};
        const safe = (arr) => (Array.isArray(arr) ? arr : []);
        const tx = (name, deleteSql, insertSql, fieldFn, rows) => {
          db.prepare(deleteSql).run(uid);
          const stmt = db.prepare(insertSql);
          let n = 0;
          for (const raw of safe(rows)) {
            try { const f = fieldFn(raw || {}); if (f) { stmt.run(...f); n++; } } catch { /* skip bad row */ }
          }
          counts[name] = n;
        };

        tx('ncm_songs', 'DELETE FROM ncm_songs WHERE uid = ?',
          `INSERT OR REPLACE INTO ncm_songs (song_id,title,artist,album,source,added_at,uid) VALUES (?,?,?,?,?,?,?)`,
          r => r.song_id ? [String(r.song_id), String(r.title || ''), String(r.artist || ''), String(r.album || ''), 'liked', Number(r.added_at) || Date.now(), uid] : null,
          tables.ncm_songs);
        tx('local_likes', 'DELETE FROM local_likes WHERE uid = ?',
          `INSERT OR REPLACE INTO local_likes (song_id,title,artist,album,liked_at,uid) VALUES (?,?,?,?,?,?)`,
          r => r.song_id ? [String(r.song_id), String(r.title || ''), String(r.artist || ''), String(r.album || ''), Number(r.liked_at) || Date.now(), uid] : null,
          tables.local_likes);
        tx('radio_sessions', 'DELETE FROM radio_sessions WHERE uid = ?',
          `INSERT OR REPLACE INTO radio_sessions (uid,style,queue_json,played_json,last_batch_json,batch_size,updated_at) VALUES (?,?,?,?,?,?,?)`,
          r => [uid, String(r.style || ''), String(r.queue_json || '[]'), String(r.played_json || '[]'), String(r.last_batch_json || '[]'), Number(r.batch_size) || 3, Number(r.updated_at) || Date.now()],
          tables.radio_sessions);
        tx('messages', 'DELETE FROM messages WHERE uid = ?',
          `INSERT INTO messages (trace_id,role,content,source,created_at,uid) VALUES (?,?,?,?,?,?)`,
          r => r.content ? [String(r.trace_id || ''), String(r.role || 'user'), String(r.content), String(r.source || 'import'), Number(r.created_at) || Date.now(), uid] : null,
          tables.messages);
        tx('feedback_events', 'DELETE FROM feedback_events WHERE uid = ?',
          `INSERT INTO feedback_events (uid,song_id,title,artist,action,reason,created_at) VALUES (?,?,?,?,?,?,?)`,
          r => r.action ? [uid, String(r.song_id || ''), String(r.title || ''), String(r.artist || ''), String(r.action), r.reason ?? null, Number(r.created_at) || Date.now()] : null,
          tables.feedback_events);
        tx('daily_songs', 'DELETE FROM daily_songs WHERE uid = ?',
          `INSERT OR REPLACE INTO daily_songs (song_id,title,artist,album,reason,fetched_at,uid) VALUES (?,?,?,?,?,?,?)`,
          r => r.song_id ? [String(r.song_id), String(r.title || ''), String(r.artist || ''), String(r.album || ''), String(r.reason || ''), Number(r.fetched_at) || Date.now(), uid] : null,
          tables.daily_songs);
        tx('daily_playlists', 'DELETE FROM daily_playlists WHERE uid = ?',
          `INSERT OR REPLACE INTO daily_playlists (playlist_id,name,cover,track_count,fetched_at,uid) VALUES (?,?,?,?,?,?)`,
          r => r.playlist_id ? [String(r.playlist_id), String(r.name || ''), String(r.cover || ''), Number(r.track_count) || 0, Number(r.fetched_at) || Date.now(), uid] : null,
          tables.daily_playlists);
        tx('ncm_sync_state', 'DELETE FROM ncm_sync_state WHERE uid = ?',
          `INSERT OR REPLACE INTO ncm_sync_state (uid,last_sync_at,sync_type,liked_count,status,error_message,updated_at) VALUES (?,?,?,?,?,?,?)`,
          r => [uid, Number(r.last_sync_at) || Date.now(), String(r.sync_type || 'import'), Number(r.liked_count) || 0, String(r.status || 'done'), r.error_message ?? null, Number(r.updated_at) || Date.now()],
          tables.ncm_sync_state);
        saveToDisk();
        logger.info('API: backup imported', counts);
        // 导入后推送一次收藏数（不改动前端结构）
        const total = counts.ncm_songs || 0;
        return json(res, { success: true, imported: counts, totalSongs: total });
      } catch (e) {
        logger.error('API: backup import failed', { error: e.message });
        return json(res, { success: false, error: e.message }, 500);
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

// Push player state every second
setInterval(() => {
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
  if (url.pathname === '/renderer.js') return serveFile(res, 'renderer.js', 'application/javascript');

  res.writeHead(404); res.end('Not found');
});

// ---------------------------------------------------------------------------
// ★ v3.1: 音频代理辅助函数 (来自 Mineradio 迁移)
// ---------------------------------------------------------------------------

const PROXY_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function audioProxyHeadersFor(audioUrl, range) {
  const headers = {
    'User-Agent': PROXY_UA,
    'Referer': 'https://music.163.com/',
  };
  try {
    const host = new URL(audioUrl).hostname.toLowerCase();
    if (host.includes('qq.com') || host.includes('qpic.cn')) {
      headers.Referer = 'https://y.qq.com/';
    }
  } catch (e) { /* ignore invalid URL */ }
  if (range) headers.Range = range;
  return headers;
}

function audioContentTypeForUrl(audioUrl, upstreamType) {
  let pathname = '';
  try { pathname = new URL(audioUrl).pathname.toLowerCase(); } catch (e) {}
  if (/\.flac$/.test(pathname)) return 'audio/flac';
  if (/\.mp3$/.test(pathname))  return 'audio/mpeg';
  if (/\.(m4a|mp4)$/.test(pathname)) return 'audio/mp4';
  if (/\.ogg$/.test(pathname)) return 'audio/ogg';
  if (/\.wav$/.test(pathname)) return 'audio/wav';
  return upstreamType || 'audio/mpeg';
}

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
    const { setCurrentUID } = await import('../layer2-local-brain/player.js');
    setCurrentUID(uid);
    const { claimLegacyData } = await import('../layer2-local-brain/state.js');
    claimLegacyData(uid);
    const { setSyncUID } = await import('../layer1-external/ncm/sync-manager.js');
    setSyncUID(uid);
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

  server.listen(PORT, () => {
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
