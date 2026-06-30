// DeepAudio Desktop Renderer — Modern Minimal Dark Theme
// UI Logic (fetch + SSE) with Clock Display

const API = 'http://localhost:21370';
const $ = (s) => document.querySelector(s);

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let isLoggedIn = false;
let currentStatus = { state: 'idle', current: null, queue_length: 0, position_ms: 0 };

// ---------------------------------------------------------------------------
// Clock Update Functionality
// ---------------------------------------------------------------------------
function updateClock() {
  const now = new Date();
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  
  const clockEl = $('#led-clock');
  const digits = clockEl.querySelectorAll('.digit');
  digits[0].textContent = hours[0];
  digits[1].textContent = hours[1];
  digits[2].textContent = minutes[0];
  digits[3].textContent = minutes[1];
  
  // Update date display
  const dateDisplay = $('#date-display');
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  dateDisplay.textContent = `${days[now.getDay()]} / ${now.getDate()} ${months[now.getMonth()]}, ${now.getFullYear()}`;
}

// Initialize and update clock every second
updateClock();
setInterval(updateClock, 1000);

// ---------------------------------------------------------------------------
// SSE — real-time player state + events
// ---------------------------------------------------------------------------
const sse = new EventSource(`${API}/api/events`);

sse.addEventListener('player-state', (e) => {
  currentStatus = JSON.parse(e.data);
  updateNowPlaying(currentStatus);
});

sse.addEventListener('login-done', (e) => {
  const { success, nickname, error } = JSON.parse(e.data);
  if (success) {
    $('#qr-status').textContent = '✓ 登录成功';
    $('#qr-status').style.color = '#1db954';
    
    // 显示成功动画
    $('#qr-container').innerHTML = `
      <div class="qr-success">
        <div class="success-icon">✓</div>
        <div>登录成功</div>
      </div>
    `;
    
    isLoggedIn = true;
    $('#user-info').textContent = nickname || '用户';
    $('#user-avatar').textContent = (nickname || 'U')[0].toUpperCase();
    $('#login-overlay').classList.add('hidden');
    $('#app').classList.remove('hidden');
    
    setTimeout(() => syncData(), 800);
  } else {
    let errorText = error || '登录失败';
    
    // 友好化错误提示
    if (error === 'QR_EXPIRED') {
      errorText = '二维码已过期，请重新生成';
      $('#qr-container').innerHTML = `
        <div class="qr-error">
          <div class="error-icon">⏰</div>
          <div>二维码已过期</div>
          <div class="error-detail">请点击按钮刷新</div>
        </div>
      `;
    } else if (error === 'TIMEOUT') {
      errorText = '等待超时，请重试';
      $('#qr-container').innerHTML = `
        <div class="qr-error">
          <div class="error-icon">⌛</div>
          <div>操作超时</div>
          <div class="error-detail">请稍后重试</div>
        </div>
      `;
    }
    
    $('#qr-status').textContent = `✗ ${errorText}`;
    $('#qr-status').style.color = '#ff4444';
  }
});

// ★ 新增：监听"已扫码，待确认"状态
sse.addEventListener('qr-scanned', (e) => {
  const { status, message } = JSON.parse(e.data);
  
  console.log('📱 QR scanned event:', message);
  
  // 更新状态文字（橙色警告）
  $('#qr-status').textContent = '📱 ' + message;
  $('#qr-status').style.color = '#ff9800'; // 橙色
  
  // 可选：给二维码添加半透明遮罩效果
  const qrImg = $('#qr-container img');
  if (qrImg) {
    qrImg.style.opacity = '0.6';
    qrImg.style.filter = 'brightness(0.8)';
  }
  
  // 添加提示覆盖层
  const overlay = document.createElement('div');
  overlay.className = 'scan-confirmed-overlay';
  overlay.innerHTML = `
    <div class="scan-confirmed-text">✓ 已扫描</div>
    <div class="scan-confirmed-hint">请在手机App上确认登录</div>
  `;
  $('#qr-container').appendChild(overlay);
});

sse.addEventListener('taste-profile', (e) => {
  const profile = JSON.parse(e.data);
  addChat('info', `🔬 蒸馏完成: ${profile.total_songs?.toLocaleString()} 首`);
});

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------
async function api(path, data) {
  const opts = data ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  } : {};
  
  const res = await fetch(`${API}${path}`, opts);
  return res.json();
}

// ---------------------------------------------------------------------------
// Now Playing UI
// ---------------------------------------------------------------------------
function updateNowPlaying(status) {
  if (!status.current) {
    const stateText = status.state === 'idle' ? '等待播放' : status.state;
    $('#track-title').textContent = 'DeepAudio';
    $('#track-artist').textContent = stateText === 'idle' ? '准备就绪' : stateText;
    $('#progress-fill').style.width = '0%';
    $('#progress-time').textContent = `--:-- / --:--`;
    $('#queue-badge').textContent = `${status.queue_length} TRACKS`;
    
    // Reset play button to play icon
    const playBtn = $('#btn-play');
    playBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
    playBtn.classList.remove('paused');
    
    return;
  }
  
  const c = status.current;
  $('#track-title').textContent = c.title || '未知';
  $('#track-artist').textContent = c.artist || '未知艺术家';
  
  // Update progress bar
  const dur = c.duration_ms || 240000;
  const pct = Math.min(status.position_ms / dur * 100, 100);
  $('#progress-fill').style.width = pct + '%';
  
  // Update time display
  $('#progress-time').textContent = `${fmtTime(status.position_ms)} ${c.duration_ms ? '/ ' + fmtTime(dur) : ''}`;
  $('#queue-badge').textContent = `${status.queue_length} TRACKS`;
  
  // Update play/pause button icon
  const playBtn = $('#btn-play');
  if (status.state === 'playing') {
    playBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>';
    playBtn.classList.remove('paused');
  } else {
    playBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
    playBtn.classList.add('paused');
  }
}

// ---------------------------------------------------------------------------
// Chat Messages
// ---------------------------------------------------------------------------
function addChat(type, text) {
  const container = $('#chat-messages');
  const msg = document.createElement('div');
  msg.className = `msg ${type}`;
  
  let content = '';
  
  switch (type) {
    case 'dj':
      content = `
        <div class="msg-bubble">
          <div class="msg-sender">DeepAudio</div>
          <div class="msg-text">${escapeHtml(text)}</div>
        </div>
      `;
      break;
      
    case 'user':
      content = `
        <div class="msg-bubble">
          <div class="msg-text">${escapeHtml(text)}</div>
        </div>
      `;
      break;
      
    case 'song':
      content = `
        <div class="msg-bubble">
          <div class="msg-text">▶ ${escapeHtml(text)}</div>
        </div>
      `;
      break;
      
    case 'info':
      content = `
        <div class="msg-bubble">
          <div class="msg-text">${text}</div>
        </div>
      `;
      break;
  }
  
  msg.innerHTML = content;
  container.appendChild(msg);
  
  // Auto-scroll to bottom
  container.scrollTop = container.scrollHeight;
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// ---------------------------------------------------------------------------
// Login Handlers — Puppeteer 自动登录方案
// ---------------------------------------------------------------------------

/**
 * 网易云音乐官方网页自动登录
 *
 * 工作原理（参考 Mineradio 的 Electron BrowserWindow 方案）：
 * 1. 调用后端 /api/login/web/start 启动 Puppeteer 打开网易云官方登录页
 * 2. 后端定时轮询检测 MUSIC_U Cookie 出现
 * 3. 前端定时轮询 /api/login/web/status 获取登录状态
 * 4. 登录成功后自动关闭浏览器，同步会话到 DeepAudio
 */
let loginSessionId = null;
let loginPollTimer = null;

$('#btn-open-web-login').addEventListener('click', async () => {
  const statusEl = $('#web-login-status');
  const btn = $('#btn-open-web-login');
  const progressEl = $('#web-login-progress');
  const progressText = $('#web-login-progress-text');
  const cancelBtn = $('#btn-cancel-web-login');
  
  btn.disabled = true;
  btn.textContent = '⏳ 正在启动...';
  statusEl.textContent = '';
  statusEl.style.color = '';
  
  try {
    // 调用后端启动登录会话
    const r = await api('/api/login/web/start', {});
    
    if (!r.success) {
      throw new Error(r.error || '启动登录失败');
    }
    
    loginSessionId = r.sessionId;
    
    // 显示等待状态
    btn.textContent = '⏳ 等待登录...';
    btn.classList.add('hidden');
    progressEl.classList.remove('hidden');
    cancelBtn.classList.remove('hidden');
    statusEl.textContent = '🌐 浏览器已打开，请在官方页面完成登录';
    statusEl.style.color = '#1db954';
    
    // 启动状态轮询
    startLoginStatusPolling();
    
  } catch (err) {
    console.error('Web login start error:', err);
    
    // 友好化错误提示
    let errMsg = err.message || '启动登录失败';
    if (errMsg.includes('puppeteer-core') || errMsg.includes('未安装')) {
      errMsg = '系统缺少必要组件，请运行 npm install puppeteer-core';
    } else if (errMsg.includes('未找到系统浏览器') || errMsg.includes('浏览器')) {
      errMsg = '未找到 Chrome 或 Edge 浏览器，请先安装';
    }
    
    statusEl.textContent = '✗ ' + errMsg;
    statusEl.style.color = '#ff4444';
    btn.disabled = false;
    btn.textContent = '🔐 打开网易云音乐登录';
  }
});

/**
 * 轮询登录状态
 */
function startLoginStatusPolling() {
  if (loginPollTimer) clearInterval(loginPollTimer);
  
  const statusEl = $('#web-login-status');
  const progressText = $('#web-login-progress-text');
  
  let dotCount = 0;
  
  loginPollTimer = setInterval(async () => {
    if (!loginSessionId) {
      clearInterval(loginPollTimer);
      loginPollTimer = null;
      return;
    }
    
    try {
      const r = await api(`/api/login/web/status?sessionId=${encodeURIComponent(loginSessionId)}`);
      
      // 更新等待动画
      dotCount = (dotCount + 1) % 4;
      const dots = '.'.repeat(dotCount);
      
      if (r.status === 'success') {
        // 登录成功！
        clearInterval(loginPollTimer);
        loginPollTimer = null;
        
        statusEl.textContent = `✓ 登录成功！欢迎 ${r.nickname || '用户'}`;
        statusEl.style.color = '#1db954';
        
        // 更新用户信息
        isLoggedIn = true;
        updateUserProfile(r.nickname, r.avatarUrl);
        
        // 切换到主界面
        setTimeout(() => {
          $('#login-overlay').classList.add('hidden');
          $('#app').classList.remove('hidden');
          
          // 重置登录按钮
          $('#btn-open-web-login').disabled = false;
          $('#btn-open-web-login').textContent = '🔐 打开网易云音乐登录';
          $('#btn-open-web-login').classList.remove('hidden');
          $('#web-login-progress').classList.add('hidden');
          $('#btn-cancel-web-login').classList.add('hidden');
          
          // 触发数据同步
          addChat('dj', `欢迎回来，${r.nickname || '用户'}！正在同步你的网易云数据...`);
          syncData();
        }, 1000);
        
        loginSessionId = null;
        
      } else if (r.status === 'cancelled') {
        clearInterval(loginPollTimer);
        loginPollTimer = null;
        
        statusEl.textContent = '✗ 登录已取消';
        statusEl.style.color = '#ff4444';
        resetLoginButton();
        loginSessionId = null;
        
      } else if (r.status === 'timeout') {
        clearInterval(loginPollTimer);
        loginPollTimer = null;
        
        statusEl.textContent = '⏰ 登录超时，请重试';
        statusEl.style.color = '#ff4444';
        resetLoginButton();
        loginSessionId = null;
        
      } else if (r.status === 'error') {
        clearInterval(loginPollTimer);
        loginPollTimer = null;
        
        statusEl.textContent = '✗ ' + (r.error || '登录出错');
        statusEl.style.color = '#ff4444';
        resetLoginButton();
        loginSessionId = null;
        
      } else {
        // 继续等待
        progressText.textContent = `等待登录完成${dots}`;
      }
      
    } catch (err) {
      console.error('Login status poll error:', err);
      // 网络错误不中断轮询
    }
  }, 2000); // 每2秒轮询一次
}

/**
 * 重置登录按钮状态
 */
function resetLoginButton() {
  const btn = $('#btn-open-web-login');
  btn.disabled = false;
  btn.textContent = '🔐 打开网易云音乐登录';
  btn.classList.remove('hidden');
  $('#web-login-progress').classList.add('hidden');
  $('#btn-cancel-web-login').classList.add('hidden');
}

/**
 * 取消登录
 */
$('#btn-cancel-web-login').addEventListener('click', async () => {
  if (!loginSessionId) return;
  
  try {
    await api('/api/login/web/cancel', { sessionId: loginSessionId });
  } catch (e) {
    // 忽略错误
  }
  
  if (loginPollTimer) {
    clearInterval(loginPollTimer);
    loginPollTimer = null;
  }
  
  $('#web-login-status').textContent = '✗ 登录已取消';
  $('#web-login-status').style.color = '#ff4444';
  resetLoginButton();
  loginSessionId = null;
});

/**
 * 更新用户头像和昵称显示
 */
function updateUserProfile(nickname, avatarUrl) {
  const avatarEl = $('#user-avatar');
  const nameEl = $('#user-info');
  
  if (nickname) {
    nameEl.textContent = nickname;
    avatarEl.textContent = nickname[0].toUpperCase();
  }
  
  if (avatarUrl) {
    // 创建头像图片
    const img = document.createElement('img');
    img.src = avatarUrl;
    img.alt = nickname || '用户';
    img.onerror = () => {
      // 头像加载失败，使用首字母
      avatarEl.innerHTML = (nickname || 'U')[0].toUpperCase();
    };
    img.onload = () => {
      avatarEl.innerHTML = '';
      avatarEl.appendChild(img);
    };
    avatarEl.innerHTML = (nickname || 'U')[0].toUpperCase(); // 先显示首字母，图片加载完后替换
  }
}

$('#btn-skip-login').addEventListener('click', () => {
  $('#login-overlay').classList.add('hidden');
  $('#app').classList.remove('hidden');
  addChat('info', '未登录 — 可搜索播放，但无个性化推荐');
});

$('#btn-login').addEventListener('click', () => {
  $('#login-overlay').classList.remove('hidden');
  $('#app').classList.add('hidden');
  // 重置状态
  $('#web-login-status').textContent = '';
  $('#btn-open-web-login').disabled = false;
  $('#btn-open-web-login').textContent = '🔐 打开网易云音乐登录';
  $('#btn-open-web-login').classList.remove('hidden');
  $('#web-login-progress').classList.add('hidden');
  $('#btn-cancel-web-login').classList.add('hidden');
});

// ---------------------------------------------------------------------------
// Player Controls
// ---------------------------------------------------------------------------
$('#btn-play').addEventListener('click', async () => {
  const st = currentStatus.state;
  if (st === 'playing') {
    await api('/api/player', { action: 'pause' });
  } else if (st === 'paused') {
    await api('/api/player', { action: 'resume' });
  }
});

$('#btn-next').addEventListener('click', async () => {
  await api('/api/player', { action: 'skip' });
  addChat('info', '已跳过当前歌曲');
});

$('#btn-like').addEventListener('click', async () => {
  await api('/api/player', { action: 'like' });
  const likeBtn = $('#btn-like');
  likeBtn.classList.add('like-active');
  likeBtn.textContent = '♥';
  addChat('info', '已添加到喜欢');
  setTimeout(() => {
    likeBtn.classList.remove('like-active');
    likeBtn.textContent = '♡';
  }, 1500);
});

$('#btn-dislike').addEventListener('click', async () => {
  await api('/api/player', { action: 'dislike' });
  const dislikeBtn = $('#btn-dislike');
  dislikeBtn.classList.add('dislike-active');
  addChat('info', '不喜欢 · 已跳过');
  setTimeout(() => {
    dislikeBtn.classList.remove('dislike-active');
  }, 1500);
});

$('#btn-sync').addEventListener('click', syncData);

async function syncData() {
  if (!isLoggedIn) {
    addChat('info', '请先登录网易云音乐');
    return;
  }
  
  addChat('info', '正在同步数据...');
  
  try {
    const r = await api('/api/sync', {});
    if (r.success) {
      addChat('dj', `同步完成！收藏 ${r.liked?.toLocaleString()} 首歌曲，${r.playlist_count} 个歌单`);
    } else {
      addChat('info', `同步失败：${r.error}`);
    }
  } catch (err) {
    addChat('info', '网络错误，无法同步数据');
  }
}

// ---------------------------------------------------------------------------
// Send Command
// ---------------------------------------------------------------------------
async function handleSend() {
  const input = $('#user-input').value.trim();
  if (!input) return;
  
  // Clear input
  $('#user-input').value = '';
  
  // Add user message
  addChat('user', input);
  
  // Determine if this is a search command or natural language request
  const isSearchCommand = input.startsWith('play ') || input.startsWith('播放 ') || input.length < 20;
  
  if (isSearchCommand) {
    const query = input.replace(/^(play|播放)\s+/i, '').trim();
    addChat(`搜索："${query}"...`);
    
    try {
      const results = await api(`/api/search?q=${encodeURIComponent(query)}`);
      
      if (results.length > 0) {
        // Add first song as playing notification
        addChat('song', `${results[0].artist} - ${results[0].title}`);
        
        // Play the first song immediately
        await api('/api/player', { action: 'play', payload: results[0] });
        
        // Queue remaining songs (up to 5)
        for (let i = 1; i < Math.min(results.length, 5); i++) {
          await api('/api/player', { action: 'play', payload: results[i] });
        }
      } else {
        addChat('info', '未找到匹配的歌曲');
      }
    } catch (err) {
      addChat('info', '搜索失败，请重试');
    }
  } else {
    // Natural language processing via AI
    addChat('info', 'AI 正在理解你的需求...');
    
    try {
      const r = await api('/api/nl', { text: input });
      
      if (r.success) {
        const decision = r.decision;
        
        if (decision.say) {
          addChat('dj', decision.say);
        }
        
        if (decision.reason) {
          addChat('info', `💡 ${decision.reason}`);
        }
        
        if (decision.play && decision.play.length > 0) {
          addChat('song', `${decision.play[0].artist || ''} - ${decision.play[0].title || ''}`);
        }
        
        // Show mode info
        const modeLabel = r.mode === 'llm' ? 'AI推荐' : '规则模式';
        addChat('info', `[${modeLabel} · ${r.latency_ms}ms]`);
      } else {
        addChat('info', `处理失败：${r.error}`);
      }
    } catch (err) {
      addChat('info', '连接失败，请检查网络');
    }
  }
}

$('#btn-send').addEventListener('click', handleSend);
$('#user-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') handleSend();
});

// ---------------------------------------------------------------------------
// Initialization
// ---------------------------------------------------------------------------
(async () => {
  try {
    const { loggedIn } = await api('/api/check-login');
    
    if (loggedIn) {
      isLoggedIn = true;
      $('#login-overlay').classList.add('hidden');
      $('#app').classList.remove('hidden');
      
      // Try to get user info from status endpoint
      try {
        const statusRes = await api('/api/status');
        if (statusRes.user && statusRes.user.nickname) {
          $('#user-info').textContent = statusRes.user.nickname;
          $('#user-avatar').textContent = statusRes.user.nickname[0].toUpperCase();
        }
      } catch (e) {
        // Status endpoint might not be available yet
      }
      
      addChat('info', '系统就绪 — 输入歌名或自然语言开始体验');
    } else {
      $('#app').classList.add('hidden');
      $('#login-overlay').classList.remove('hidden');
    }
  } catch (err) {
    console.error('初始化失败:', err);
    $('#app').classList.add('hidden');
    $('#login-overlay').classList.remove('hidden');
    addChat('info', '无法连接到后端服务');
  }
})();

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------
function fmtTime(ms) {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
