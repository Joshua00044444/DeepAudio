// DeepAudio Desktop Renderer — v3.3 Tabbed Layout
// Modern tabbed interface with chat/songs panels

const API = 'http://localhost:21370';
const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let isLoggedIn = false;
let currentStatus = { state: 'idle', current: null, queue_length: 0, position_ms: 0 };
let _recommendationTracks = [];  // ★ v3.5: 缓存 LLM 推荐歌曲，供播放按钮使用
// ★ v3.8.4: 电台自动续播（默认开）与并发保护
let _radioContinue = localStorage.getItem('da_radio_continue') !== '0';
// ★ v2.4: 单曲循环 / 随机播放
let _loopOne = localStorage.getItem('da_loop_one') === '1';
let _shuffleMode = localStorage.getItem('da_shuffle') === '1';
let _shufflePool = null;
let _autoContinueLoading = false;
let _syncStartAnnounced = false;

// ---------------------------------------------------------------------------
// ★ v3.6.2: 语音对话 — 麦克风录音 → DeepSeek ASR；DJ 回答 → DeepSeek TTS 播报
// ---------------------------------------------------------------------------
let _ttsEnabled = localStorage.getItem('da_tts_enabled') !== '0';
let _ttsAudio = null;
let _ttsResumeMusic = false;
let _ttsPrevVolume = null;
let _ttsPending = false;
let _ttsFallbackUtter = null;
let _ttsFallbackTimer = null;
let _ttsServerUnavailable = false; // ★ 服务端 TTS 不可用（501 未配置 Key）→ 本页会话内直接浏览器合成

// ★ v3.11.4: 流式 TTS — say 边生成边按句朗读（句子队列 + 串行播放 worker）
let _ttsStreamSpokenUpTo = 0;   // 已入队的累计字符数
let _ttsStreamQueue = [];       // 待朗读句子
let _ttsStreamActive = false;   // 当前处于流式朗读会话
let _ttsWorkerRunning = false;

function splitSentences(text) {
  return String(text).split(/(?<=[。！？；…])/).map(s => s.trim()).filter(Boolean);
}

function ttsStreamStart() {
  _ttsStreamSpokenUpTo = 0;
  _ttsStreamQueue = [];
  _ttsStreamActive = true;
  duckMusicForTts();
}

// 喂入累计 say：把新完成的句子入队（最后一段可能未完句，先不入队）
function ttsStreamFeed(cumulative) {
  if (!_ttsStreamActive || !cumulative) return;
  const pending = String(cumulative).slice(_ttsStreamSpokenUpTo);
  const parts = splitSentences(pending);
  const tail = parts.length ? parts[parts.length - 1] : '';
  const complete = parts.slice(0, -1);
  for (const s of complete) _ttsStreamQueue.push(s);
  _ttsStreamSpokenUpTo = cumulative.length - tail.length;
  __ttsWorker();
}

// 流结束：把剩余尾巴入队并结束会话（worker 排空后恢复音量）
function ttsStreamEnd(cumulative) {
  if (!cumulative) { _ttsStreamActive = false; return; }
  const pending = String(cumulative).slice(_ttsStreamSpokenUpTo).trim();
  if (pending) _ttsStreamQueue.push(pending);
  _ttsStreamActive = false;
  __ttsWorker();
}

function ttsStreamAbort() {
  _ttsStreamQueue = [];
  _ttsStreamActive = false;
}

async function __ttsWorker() {
  if (_ttsWorkerRunning) return;
  _ttsWorkerRunning = true;
  while (_ttsStreamQueue.length) {
    const sentence = _ttsStreamQueue.shift();
    await speakChunk(sentence);
    if (!_ttsEnabled) break;
  }
  _ttsWorkerRunning = false;
  if (!_ttsStreamActive && !_ttsQueueHasPending()) finishTts();
}

function _ttsQueueHasPending() { return _ttsStreamQueue.length > 0; }

// 单句合成+播放（服务端优先，失败回浏览器合成）；不触碰全局 duck 状态（流开始时已压低）
async function speakChunk(text) {
  if (!text.trim()) return;
  try {
    if (!_ttsServerUnavailable) {
      const resp = await fetch(`${API}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (resp.status === 501) _ttsServerUnavailable = true;
      if (resp.ok) {
        const blob = await resp.blob();
        if (blob.size > 100) {
          const url = URL.createObjectURL(blob);
          const audio = new Audio(url);
          if (window.ConsoleUI?.isMuted?.()) audio.muted = true;
          _ttsAudio = audio;
          await audio.play().catch(() => { throw new Error('play rejected'); });
          await new Promise((resolve) => { audio.onended = resolve; audio.onerror = resolve; });
          URL.revokeObjectURL(url);
          if (_ttsAudio === audio) _ttsAudio = null;
          return;
        }
      }
    }
    speakWithBrowser(text);
  } catch {
    _ttsAudio = null;
    speakWithBrowser(text);
  }
}
let _voiceState = 'idle'; // idle | recording | recognizing
let _mediaStream = null;
let _voiceCtx = null;
let _voiceProcessor = null;
let _voiceChunks = [];
let _voiceSampleRate = 48000;
let _voiceTimer = null;

// ---------------------------------------------------------------------------
// ★ v3.1: HTML5 Audio + Web Audio API
// ---------------------------------------------------------------------------
const audioPlayer = new Audio();
audioPlayer.preload = 'auto';
audioPlayer.crossOrigin = 'anonymous';
audioPlayer.volume = 1.0;
let _audioTrackId = null;

let audioCtx = null, gainNode = null, muteGainNode = null, _audioInit = false;
function initAudioCtx() {
  if (_audioInit) return;
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const src = audioCtx.createMediaElementSource(audioPlayer);
    gainNode = audioCtx.createGain(); gainNode.gain.value = 1;
    // ★ v2 台面：独立静音增益级（M 静音 / 台面静音拨杆），不干扰 fadeIn/fadeOut 与 TTS ducking
    muteGainNode = audioCtx.createGain();
    muteGainNode.gain.value = (window.ConsoleUI && window.ConsoleUI.isMuted && window.ConsoleUI.isMuted()) ? 0 : 1;
    src.connect(gainNode); gainNode.connect(muteGainNode); muteGainNode.connect(audioCtx.destination);
    _audioInit = true;
  } catch(e) { console.warn('Web Audio API unavailable'); }
}
function fadeIn(d = 460) {
  if (!gainNode) return;
  gainNode.gain.cancelScheduledValues(audioCtx.currentTime);
  gainNode.gain.setValueAtTime(0, audioCtx.currentTime);
  gainNode.gain.linearRampToValueAtTime(1, audioCtx.currentTime + d/1000);
}
function fadeOut(d = 420) {
  if (!gainNode) return;
  gainNode.gain.cancelScheduledValues(audioCtx.currentTime);
  gainNode.gain.setValueAtTime(gainNode.gain.value, audioCtx.currentTime);
  gainNode.gain.linearRampToValueAtTime(0, audioCtx.currentTime + d/1000);
}
function proxyUrl(u) { return u && !u.includes('/api/audio') ? `/api/audio?url=${encodeURIComponent(u)}` : u || ''; }

// ★ v3.15: 向场景模块暴露当前音频图（燃动台 AnalyserNode 低频频谱联动）
// 只读引用；场景自行创建 AnalyserNode 并在销毁时断开，避免持有额外连接。
window.DeepAudioAudio = {
  getContext: () => audioCtx,
  getTap: () => muteGainNode,
  isPlaying: () => !!(currentStatus && currentStatus.state === 'playing' && !audioPlayer.paused),
};

// ★ v3.10.4: 暂停/切歌的 400ms 延迟定时器统一管理，避免旧定时器覆盖新的播放/恢复指令
let _pauseTimer = null;
function clearPauseTimer() {
  if (_pauseTimer) { clearTimeout(_pauseTimer); _pauseTimer = null; }
}
function schedulePauseAfterFade() {
  clearPauseTimer();
  fadeOut();
  _pauseTimer = setTimeout(() => {
    _pauseTimer = null;
    audioPlayer.pause();
    currentStatus.state = 'paused';
    updateNowPlaying(currentStatus);
  }, 400);
}

audioPlayer.addEventListener('timeupdate', () => {
  if (audioPlayer.duration && currentStatus.current) {
    currentStatus.position_ms = audioPlayer.currentTime * 1000;
    currentStatus.current.duration_ms = audioPlayer.duration * 1000;
    // 用本地音频时间驱动进度 UI，避免 SSE 每秒回写旧位置导致拖动/循环进度回跳
    const dur = currentStatus.current.duration_ms || audioPlayer.duration * 1000 || 240000;
    const pct = Math.min(currentStatus.position_ms / dur * 100, 100);
    const pf = $('#progress-fill'); if (pf) pf.style.width = pct + '%';
    const pt = $('#progress-time'); if (pt) pt.textContent = fmtTime(currentStatus.position_ms);
    window.ConsoleUI?.onNowPlaying?.(currentStatus);
  }
});
function finishTrackEnded() {
  const hadNext = (currentStatus.queue_length || 0) > 0;
  const autoContinue = window.PlaybackIntent?.shouldAutoContinueAfterEnd({ enabled: _radioContinue, hadNext, loggedIn: isLoggedIn });
  currentStatus.state = 'idle';
  api('/api/player', { action: 'skip', payload: { reason: 'track_end' } })
    .catch(() => {})
    .finally(() => { if (autoContinue) maybeAutoContinueRadio(); });
}

audioPlayer.addEventListener('ended', () => {
  if (_loopOne && currentStatus.current) {
    // ★ v2.4 单曲循环：本地立即从头重播（无网络重载延迟），并让后端重置计时
    try {
      audioPlayer.currentTime = 0;
      initAudioCtx();
      const p = audioPlayer.play();
      if (p && p.catch) p.catch(() => {});
    } catch {}
    currentStatus.position_ms = 0;
    currentStatus.state = 'playing';
    if (currentStatus.current && Number.isFinite(audioPlayer.duration) && audioPlayer.duration > 0) {
      currentStatus.current.duration_ms = audioPlayer.duration * 1000;
    }
    updateNowPlaying(currentStatus);
    api('/api/player', { action: 'replay' }).catch(() => {});
    return;
  }
  if (_shuffleMode) {
    playNextByShuffle().then(played => {
      if (!played) finishTrackEnded();
    }).catch(() => finishTrackEnded());
    return;
  }
  finishTrackEnded();
});
audioPlayer.addEventListener('error', () => {
  addChat('info', '⚠ 音频播放失败，跳过...');
  api('/api/player', { action: 'skip', payload: { reason: 'playback_error' } });
});
audioPlayer.addEventListener('play', () => { currentStatus.state = 'playing'; updateNowPlaying(currentStatus); });
audioPlayer.addEventListener('pause', () => { currentStatus.state = 'paused'; updateNowPlaying(currentStatus); });

// ★ v3.9.0: 音量滑块（本地持久化）
const _savedVolume = parseFloat(localStorage.getItem('da_volume'));
if (Number.isFinite(_savedVolume)) audioPlayer.volume = Math.max(0, Math.min(1, _savedVolume));
const volumeSlider = $('#volume-slider');
if (volumeSlider) {
  volumeSlider.value = String(Math.round(audioPlayer.volume * 100));
  volumeSlider.addEventListener('input', () => {
    audioPlayer.volume = Math.max(0, Math.min(1, Number(volumeSlider.value) / 100));
    localStorage.setItem('da_volume', String(audioPlayer.volume));
  });
}

// ★ v3.9.0 / v3.13.0: 进度条点击跳转 + 拖动 seek（Vinyl Scrub：松手后短惯性滑行）
const progressBarBg = $('#progress-bar-bg');
if (progressBarBg) {
  let _scrubbing = false;
  let _suppressClickUntil = 0;
  let _currentRatio = 0;
  let _coastRaf = 0;
  let _lastMove = null;
  const seekRatio = (ratio) => {
    if (!audioPlayer.duration || !Number.isFinite(audioPlayer.duration)) return;
    const r = Math.max(0, Math.min(1, ratio));
    _currentRatio = r;
    audioPlayer.currentTime = r * audioPlayer.duration;
    currentStatus.position_ms = audioPlayer.currentTime * 1000;
    if (currentStatus.current) currentStatus.current.duration_ms = audioPlayer.duration * 1000;
    const pf = $('#progress-fill'); if (pf) pf.style.width = (r * 100) + '%';
    const pt = $('#progress-time'); if (pt) pt.textContent = fmtTime(currentStatus.position_ms);
    window.ConsoleUI?.onNowPlaying?.(currentStatus);
  };
  progressBarBg.addEventListener('click', (e) => {
    if (Date.now() < _suppressClickUntil) return;
    if (!audioPlayer.duration || !Number.isFinite(audioPlayer.duration)) return;
    const rect = progressBarBg.getBoundingClientRect();
    seekRatio((e.clientX - rect.left) / rect.width);
    updateNowPlaying(currentStatus);
  });
  progressBarBg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (!audioPlayer.duration || !Number.isFinite(audioPlayer.duration)) return;
    e.preventDefault();
    if (_coastRaf) { cancelAnimationFrame(_coastRaf); _coastRaf = 0; }
    _scrubbing = true;
    progressBarBg.classList.add('scrubbing');
    try { progressBarBg.setPointerCapture(e.pointerId); } catch {}
    const rect = progressBarBg.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
    _lastMove = { ratio, t: performance.now(), vel: 0 };
    seekRatio(ratio);
  });
  progressBarBg.addEventListener('pointermove', (e) => {
    if (!_scrubbing) return;
    const rect = progressBarBg.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const now = performance.now();
    if (_lastMove) {
      const dt = Math.max(1, now - _lastMove.t);
      const inst = (ratio - _lastMove.ratio) / (dt / 1000);
      _lastMove = { ratio, t: now, vel: _lastMove.vel * 0.65 + inst * 0.35 };
    } else {
      _lastMove = { ratio, t: now, vel: 0 };
    }
    seekRatio(ratio);
  });
  const endScrub = () => {
    if (!_scrubbing) return;
    _scrubbing = false;
    progressBarBg.classList.remove('scrubbing');
    const vel = _lastMove?.vel || 0;
    _lastMove = null;
    // 松手后按拖动速度短距离滑行，模拟唱盘摩擦减速
    if (Math.abs(vel) > 0.18 && audioPlayer.duration && Number.isFinite(audioPlayer.duration)) {
      const start = _currentRatio;
      const delta = Math.max(-0.18, Math.min(0.18, vel * 0.13));
      const t0 = performance.now();
      const dur = 190;
      progressBarBg.classList.add('coasting');
      const step = (now) => {
        const k = Math.min(1, (now - t0) / dur);
        const ease = 1 - Math.pow(1 - k, 3);
        seekRatio(start + delta * ease);
        if (k < 1) _coastRaf = requestAnimationFrame(step);
        else { _coastRaf = 0; progressBarBg.classList.remove('coasting'); }
      };
      _coastRaf = requestAnimationFrame(step);
      _suppressClickUntil = Date.now() + dur + 120;
    } else {
      _suppressClickUntil = Date.now() + 120;
    }
  };
  progressBarBg.addEventListener('pointerup', endScrub);
  progressBarBg.addEventListener('pointercancel', endScrub);
}

// ---------------------------------------------------------------------------
// Clock
// ---------------------------------------------------------------------------
function updateClock() {
  const now = new Date();
  const h = String(now.getHours()).padStart(2, '0');
  const m = String(now.getMinutes()).padStart(2, '0');
  const el = $('#compact-clock');
  if (el) el.textContent = `${h}:${m}`;
}
updateClock(); setInterval(updateClock, 1000);

// ---------------------------------------------------------------------------
// Tab Navigation
// ---------------------------------------------------------------------------
$$('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    $$('.tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    $$('.tab-panel').forEach(p => p.classList.remove('active'));
    const panelId = 'panel-' + btn.dataset.tab;
    const panel = $('#' + panelId);
    if (panel) panel.classList.add('active');
  });
});

// ---------------------------------------------------------------------------
// SSE
// ---------------------------------------------------------------------------
const sse = new EventSource(`${API}/api/events`);

sse.addEventListener('player-state', (e) => {
  currentStatus = JSON.parse(e.data);
  updateNowPlaying(currentStatus);
  $('#queue-badge').textContent = currentStatus.queue_length || 0;
  // ★ 同步红心状态
  updateLikeButton(currentStatus.isLiked);
});

sse.addEventListener('play-command', (e) => {
  const { action, url, track } = JSON.parse(e.data);
  if (action === 'play' && url && track) {
    clearPauseTimer();
    initAudioCtx();
    const isLoopRepeat = _loopOne && currentStatus.current && track && currentStatus.current.song_id && String(currentStatus.current.song_id) === String(track.song_id);
    currentStatus.current = { song_id: track.song_id, title: track.title, artist: track.artist, album: track.album, duration_ms: track.duration_ms || 240000 };
    currentStatus.state = 'playing'; currentStatus.position_ms = 0;
    _audioTrackId = track.song_id;
    updateLikeButton(false);  // ★ 新歌开始播放，重置红心（等 player-state 更新）
    audioPlayer.src = proxyUrl(url);
    // ★ 等待音频就绪后再播放，避免首次加载不足即停止
    const doPlay = () => {
      audioPlayer.play().then(() => { fadeIn(); updateNowPlaying(currentStatus); if (!isLoopRepeat) addChat('song', `▶ ${track.artist || ''} - ${track.title || ''}`); })
        .catch(() => addChat('info', '⚠ 播放失败'));
    };
    if (audioPlayer.readyState >= 4) { doPlay(); }
    else { audioPlayer.addEventListener('canplaythrough', doPlay, { once: true }); }
  } else if (action === 'pause') { schedulePauseAfterFade(); }
  else if (action === 'resume') {
    clearPauseTimer();
    initAudioCtx();
    audioPlayer.play().then(() => { fadeIn(); currentStatus.state = 'playing'; updateNowPlaying(currentStatus); }).catch(() => {});
  }
});

sse.addEventListener('login-done', (e) => {
  const { success, nickname, avatarUrl, error } = JSON.parse(e.data);
  if (success) {
    isLoggedIn = true;
    setLoggedIn(nickname || '用户', avatarUrl);
    // ★ v3.12.3: 登录成功后播「电台开机」过渡动画（与轮询成功共用，内部防重入）
    runLoginEnterTransition(nickname || '用户');
    setTimeout(() => syncData(), 800);
  } else if (error === 'logout' || error === 'cache_cleared') {
    // 后端触发的退出/清除 → 已经在 setLoggedOut 处理
    setLoggedOut(error);
  }
});

// ★ v3.8.0: 同步服务事件（单飞同步，前端只从 SSE 展示一次，避免重复提示）
sse.addEventListener('sync-start', (e) => {
  // ★ v3.10.3: 若初始化阶段已展示“正在同步”，跳过重复入口提示
  if (_syncStartAnnounced) { _syncStartAnnounced = false; return; }
  addChat('info', '正在同步网易云最新数据...');
});

sse.addEventListener('sync-done', (e) => {
  const d = JSON.parse(e.data);
  _syncStartAnnounced = false;
  addChat('dj', `✅ 同步完成: 新增 ${d.added || 0} 首 / 移除 ${d.removed || 0} 首 / 共 ${(d.total || 0).toLocaleString()} 首`);
  if (d.dailySongs) addChat('info', `📻 今日网易云推荐已更新: ${d.dailySongs} 首`);
  setTimeout(() => { loadSongs(); }, 300);
  // ★ v3.11.2: 统计面板可见时随同步刷新
  if (!$('#stats-panel')?.classList.contains('hidden')) refreshStatsPanel();
});

sse.addEventListener('sync-error', (e) => {
  const d = JSON.parse(e.data);
  _syncStartAnnounced = false;
  addChat('info', `⚠ 同步失败: ${d.error || '未知错误'}`);
});

sse.addEventListener('scheduler-event', (e) => {
  const ev = JSON.parse(e.data);
  if ((ev.type === 'morning_brief' || ev.type === 'morning_plan') && ev.say) addChat('dj', ev.say);
});

// ★ v3.11.0: 流式 DJ 播报 — 气泡复用增量更新；TTS 只在完整播报（final/整包）触发一次
let _streamSayTextEl = null;

function upsertStreamSay(text) {
  const c = $('#chat-messages');
  if (!c) return;
  if (_streamSayTextEl && _streamSayTextEl.isConnected) {
    _streamSayTextEl.textContent = text; // textContent 天然转义
  } else {
    _streamSayTextEl = addChat('dj', text);
  }
  c.scrollTop = c.scrollHeight;
}

sse.addEventListener('nl-say', (e) => {
  const { say, stream, final } = JSON.parse(e.data);
  if (!say) return;
  if (stream && !final) {
    upsertStreamSay(say);
    // ★ v3.11.4: 流式 TTS — 完整句子随生成逐句朗读
    if (_ttsEnabled) {
      if (!_ttsStreamActive) ttsStreamStart();
      ttsStreamFeed(say);
    }
    return;
  }
  // final / 非流式整包
  if (_streamSayTextEl && _streamSayTextEl.isConnected) {
    // 流式收尾：用完整 say 修正气泡
    _streamSayTextEl.textContent = say;
    $('#chat-messages').scrollTop = $('#chat-messages').scrollHeight;
  } else {
    addChat('dj', say);
  }
  _streamSayTextEl = null;
  if (stream) {
    // ★ v3.11.4: 流式收尾 — 剩余尾巴入队，朗读由 worker 排空后自动恢复音量
    if (_ttsEnabled) ttsStreamEnd(say); else ttsStreamAbort();
  } else {
    speakReply(say); // 非流式整包保持原行为
  }
});

// ★ v3.11.4: playNow 边界行为 — 正在播放时点播需确认（点击确认条 / 语音「确认切换」）
let _pendingPlayNow = null;
const PENDING_PLAYNOW_TTL = 120000;

function doPendingPlayNow() {
  if (!_pendingPlayNow) return;
  const t = _pendingPlayNow.track;
  _pendingPlayNow = null;
  addChat('info', `▶ 已切换点播：${t.artist || ''} - ${t.title || ''}`.trim());
  playOneTrack(t).catch(() => {});
}

sse.addEventListener('nl-decision', (e) => {
  const { reason, tracks, mode, playNow } = JSON.parse(e.data);
  _recommendationTracks = tracks || [];  // ★ 缓存供播放按钮使用
  if (reason) showReasonCard(reason, mode);
  if (tracks && tracks.length > 0) showAppreciationCards(tracks);
  // ★ v3.11.3/v3.11.4: 歌名点播识别 — 空闲时自动播放；正在播放时走确认流（点确认条或说「确认切换」）
  if (playNow && (String(playNow.song_id || '').trim() || String(playNow.title || '').trim())) {
    const busy = currentStatus.current && (currentStatus.state === 'playing' || currentStatus.state === 'fetching');
    if (busy) {
      _pendingPlayNow = { track: playNow, at: Date.now() };
      const tip = addChat('info', `⏸ 检测到你提到《${playNow.title || ''}》，当前正在播放中。点击此条确认切换，或说「确认切换」`);
      const bubble = tip?.parentElement;
      if (bubble) {
        bubble.style.cursor = 'pointer';
        bubble.addEventListener('click', () => doPendingPlayNow());
      }
      speakWithBrowser('检测到你提到新歌，正在播放中，说确认切换即可换歌');
    } else {
      addChat('info', `▶ 为你点播：${playNow.artist || ''} - ${playNow.title || ''}`.trim());
      playOneTrack(playNow).catch(() => {});
    }
  }
});

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------
async function api(path, data) {
  const opts = data ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {};
  return (await fetch(`${API}${path}`, opts)).json();
}

// ---------------------------------------------------------------------------
// Now Playing
// ---------------------------------------------------------------------------
function updateNowPlaying(s) {
  // ★ v3.14: 场景皮肤跟随当前曲目（雨天雨窗远景封面 / 封面主色 → 玻璃面板与进度条强调色）
  try { window.SceneRenderer?.setTrack?.(s.current || null); } catch {}
  if (!s.current) {
    $('#track-title').textContent = 'DeepAudio';
    $('#track-artist').textContent = s.state === 'idle' ? '准备就绪' : s.state;
    $('#progress-fill').style.width = '0%';
    $('#progress-time').textContent = '--:--';
    updateLikeButton(false);
    const pb = $('#btn-play');
    if (pb) pb.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
    window.ConsoleUI?.onNowPlaying?.(s);
    return;
  }
  const c = s.current;
  $('#track-title').textContent = c.title || '未知';
  $('#track-artist').textContent = c.artist || '';
  const hasLocalPos = audioPlayer.src && Number.isFinite(audioPlayer.duration) && audioPlayer.duration > 0 && (audioPlayer.readyState > 0 || s.state === 'playing');
  const positionMs = hasLocalPos ? audioPlayer.currentTime * 1000 : s.position_ms;
  const dur = c.duration_ms || (Number.isFinite(audioPlayer.duration) && audioPlayer.duration > 0 ? audioPlayer.duration * 1000 : 240000);
  const pct = Math.min(positionMs / dur * 100, 100);
  $('#progress-fill').style.width = pct + '%';
  $('#progress-time').textContent = fmtTime(positionMs);
  const pb = $('#btn-play');
  if (pb) {
    pb.innerHTML = s.state === 'playing'
      ? '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
  }
  window.ConsoleUI?.onNowPlaying?.(s);
}

// ★ v3.1: 红心按钮状态更新
function updateLikeButton(liked) {
  const b = $('#btn-like');
  if (!b) return;
  if (liked) { b.classList.add('like-active'); b.textContent = '♥'; }
  else { b.classList.remove('like-active'); b.textContent = '♡'; }
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------
function addChat(type, text) {
  const c = $('#chat-messages');
  if (!c) return null;
  const el = document.createElement('div');
  el.className = `msg ${type}`;
  const cls = type === 'dj' ? 'msg-bubble' : 'msg-bubble';
  let html = '';
  if (type === 'dj') html = `<div class="${cls}"><div class="msg-sender">DeepAudio</div><div class="msg-text">${esc(text)}</div></div>`;
  else if (type === 'user') html = `<div class="${cls}"><div class="msg-text">${esc(text)}</div></div>`;
  else if (type === 'song') html = `<div class="${cls}"><div class="msg-text">${esc(text)}</div></div>`;
  // ★ v3.10.5: info 分支同样转义 — 内容可能拼接 LLM/网易云返回的曲名/艺人名
  else html = `<div class="${cls}"><div class="msg-text">${esc(text)}</div></div>`;
  el.innerHTML = html;
  c.appendChild(el);
  c.scrollTop = c.scrollHeight;
  // ★ v3.11.0: 返回 .msg-text 元素，供流式播报（nl-say）复用气泡增量更新
  return el.querySelector('.msg-text');
}

function showReasonCard(reason, mode) {
  const c = $('#chat-messages');
  if (!c) return;
  const el = document.createElement('div');
  el.className = 'msg info';
  el.innerHTML = `<div class="reason-bubble"><div class="reason-header"><span>💡 推荐理由</span><span class="reason-mode">${mode==='llm'?'🤖 AI':'📋 规则'}</span></div><div class="reason-text">${esc(reason)}</div></div>`;
  c.appendChild(el);
  c.scrollTop = c.scrollHeight;
}

// ★ v3.4: 歌曲推荐卡片（三部分：歌名 + 推荐理由 + 赏析）
// ★ v3.5: 新增播放按钮 — 点击 ▶ 搜索并播放该推荐歌曲
function showAppreciationCards(tracks) {
  const c = $('#chat-messages');
  if (!c) return;
  const el = document.createElement('div');
  el.className = 'msg info';
  let html = '';
  if (tracks.length > 1) {
    html += `<div class="appreciation-actions"><button class="play-all-rec-btn">▶ 播放全部 (${tracks.length})</button></div>`;
  }
  tracks.forEach((t, i) => {
    const title = t.title || '推荐歌曲';
    const artist = t.artist || '未知艺人';
    const reason = t.reason?.trim();
    const intro = t.intro?.trim();
    const source = t.source?.trim();
    html += `<div class="appreciation-card" data-index="${i}">
      <div class="appreciation-header">
        <span class="appreciation-num">#${i + 1}</span>
        <span class="appreciation-title">🎵 ${esc(artist)} — ${esc(title)}</span>
        ${source ? `<span class="appreciation-source">${esc(source)}</span>` : ''}
        <button class="appreciation-like-btn" data-index="${i}" title="喜欢 / 取消喜欢">♡</button>
        <button class="appreciation-play-btn" data-index="${i}" title="播放此推荐">▶</button>
      </div>
      ${reason ? `<div class="appreciation-reason">💡 ${esc(reason)}</div>` : ''}
      ${intro ? `<div class="appreciation-text">${esc(intro)}</div>` : ''}
    </div>`;
  });
  if (tracks.length > 0) {
    html += `<div class="appreciation-hint">🎤 可语音或文字回复：「播放第 1 首」「播放全部」「下一首」</div>`;
  }
  if (!html) return;
  el.innerHTML = html;
  c.appendChild(el);
  c.scrollTop = c.scrollHeight;

  // ★ 绑定播放按钮事件（按当前消息的 tracks 传参，避免多批推荐串号）
  el.querySelectorAll('.appreciation-play-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = parseInt(btn.dataset.index);
      playRecommendation(idx, tracks, btn);
    });
  });
  // ★ v3.8.4: 卡片直接喜欢 ♡
  el.querySelectorAll('.appreciation-like-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleCardLike(tracks[parseInt(btn.dataset.index)], btn);
    });
  });
  const playAllBtn = el.querySelector('.play-all-rec-btn');
  if (playAllBtn) {
    playAllBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      playAllRecommendations(tracks, playAllBtn);
    });
  }
}

function esc(s) {
  // ★ v3.10.5: 追加引号转义 — textContent→innerHTML 只转义 <>&，
  // 不转义引号会导致属性上下文（如 src="${esc(...)}"）被注入新属性/事件处理器
  const d = document.createElement('div');
  d.textContent = s == null ? '' : String(s);
  return d.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// ★ v3.7.0: 单曲推荐播放 — 优先使用真实 song_id 直连，失败回退搜索
async function playOneTrack(track) {
  const id = String(track?.song_id || '').trim();
  if (/^\d+$/.test(id)) {
    try {
      const r = await api('/api/player', {
        action: 'play',
        payload: { song_id: id, title: track.title || '', artist: track.artist || '' },
      });
      if (r?.current && String(r.current.song_id) === id) {
        return { ok: true, song: { title: r.current.title || track.title, artist: r.current.artist || track.artist } };
      }
    } catch { /* fallback */ }
  }
  const query = [track?.artist, track?.title].filter(Boolean).join(' ');
  if (!query) return { ok: false };
  const results = await api(`/api/search?q=${encodeURIComponent(query)}&limit=3`);
  if (results.length > 0) {
    await api('/api/player', { action: 'play', payload: results[0] });
    return { ok: true, song: results[0] };
  }
  return { ok: false };
}

async function playRecommendation(index, tracks, btnEl) {
  const track = (tracks || _recommendationTracks)[index];
  if (!track) return;

  const btn = btnEl || document.querySelector(`.appreciation-play-btn[data-index="${index}"]`);
  if (!btn || btn.disabled) return;

  // 加载态
  btn.textContent = '⏳';
  btn.disabled = true;

  try {
    const res = await playOneTrack(track);
    if (res.ok) {
      btn.textContent = '✓';
      btn.classList.add('played');
      // 播放记录统一由 SSE play-command 在真正开始播放时写入，避免重复消息
    } else {
      btn.textContent = '✗';
      addChat('info', `⚠ 未找到：${track.artist} - ${track.title}`);
    }
  } catch {
    btn.textContent = '✗';
    addChat('info', `⚠ 播放失败：${track.artist} - ${track.title}`);
  }

  // 1.5s 后恢复按钮
  setTimeout(() => {
    btn.textContent = '▶';
    btn.disabled = false;
    btn.classList.remove('played');
  }, 1500);
}

// ★ v3.8.4: 卡片直接喜欢/取消喜欢（不播放也能收藏到 local_likes）
async function toggleCardLike(track, btn) {
  if (!track || !btn || btn.disabled) return;
  btn.disabled = true;
  try {
    const r = await api('/api/likes/toggle', {
      song_id: track.song_id || '',
      title: track.title || '',
      artist: track.artist || '',
    });
    if (r.success) {
      const liked = !!r.liked;
      btn.textContent = liked ? '♥' : '♡';
      btn.classList.toggle('liked', liked);
      addChat('info', liked
        ? `❤ 已加入「我喜爱的」：${track.artist || ''} - ${track.title || ''}`
        : `💔 已取消喜欢：${track.artist || ''} - ${track.title || ''}`);
    } else if (r.error === 'not_logged_in') {
      addChat('info', '请先登录后再收藏歌曲');
    }
  } catch { /* ignore */ } finally {
    btn.disabled = false;
  }
}

// ★ v3.8.4: 电台自动续播 — 当前队列播完后自动生成下一批并追加播放
async function maybeAutoContinueRadio() {
  const allowed = window.PlaybackIntent?.shouldAutoContinue({ enabled: _radioContinue, loading: _autoContinueLoading, loggedIn: isLoggedIn });
  if (allowed === false) return;
  _autoContinueLoading = true;
  try {
    addChat('info', '📻 电台自动续播下一批...');
    const countSel = $('#rec-count-select');
    const count = countSel ? parseInt(countSel.value) || 3 : 3;
    window.ConsoleUI?.setThinking?.(true);
    // ★ v3.11.1: 携带场景/探索度
    const r = await api('/api/radio/next', { count, ...currentSceneExplore() });
    if (r.success && r.decision?.play?.length) {
      const res = await playTracksQueue(r.decision.play);
      if (!res.resolved) addChat('info', '⚠ 续播歌曲暂时无法解析播放地址');
    } else if (r.error) {
      addChat('info', `⚠ 电台续播失败：${r.error}`);
    }
  } catch {
    addChat('info', '⚠ 电台续播失败');
  } finally {
    _autoContinueLoading = false;
    window.ConsoleUI?.setThinking?.(false);
  }
}

// ★ v3.7.0: 播放全部推荐（后端解析直链/搜索兜底并整批入队）
async function playTracksQueue(tracks) {
  if (!tracks || !tracks.length) return { resolved: 0, requested: 0 };
  const r = await api('/api/player', {
    action: 'play_list',
    payload: { tracks: tracks.map(t => ({ song_id: t.song_id || '', title: t.title || '', artist: t.artist || '' })) },
  });
  return { resolved: r?.resolved || 0, requested: tracks.length };
}

async function playAllRecommendations(tracks, btn) {
  if (!tracks || !tracks.length) return;
  if (btn?.disabled) return;
  if (btn) { btn.disabled = true; btn.textContent = `⏳ 正在解析 ${tracks.length} 首...`; }
  try {
    const r = await playTracksQueue(tracks);
    if (r.resolved > 0) {
      addChat('info', `📋 已加入播放队列：解析成功 ${r.resolved}/${r.requested} 首`);
    } else {
      addChat('info', '⚠ 推荐歌曲暂时无法解析播放地址');
    }
  } catch {
    addChat('info', '⚠ 播放全部失败');
  }
  if (btn) { btn.disabled = false; btn.textContent = `▶ 播放全部 (${tracks.length})`; }
}

// ---------------------------------------------------------------------------
// Songs List (with pagination) — v3.13.0 唱片墙 / 列表双视图 + 确定性封面
// ---------------------------------------------------------------------------
let _songsPage = 1, _songsSource = '';
const SONGS_PAGE_SIZE = 100;
const COVER_PALETTES = [
  ['#4B7E9E', '#B9DCE8', '#F4E7C9'],
  ['#587A4A', '#C8D7A4', '#F5EBD7'],
  ['#9B6A43', '#EAC99F', '#1F2B26'],
  ['#2B4568', '#7CA5CE', '#F5C77E'],
  ['#7A5040', '#E6B48A', '#24352B'],
  ['#3D4B6E', '#A8B8DB', '#F3D4AA'],
  ['#2F6B66', '#A8D5CC', '#F5E3BF'],
];
let _songsView = 'list';
try { if (localStorage.getItem('da_songs_view') === 'wall') _songsView = 'wall'; } catch {}

function songsCoverStyle(s) {
  const raw = `${s?.title || ''}|${s?.artist || ''}|${s?.album || ''}|${s?.song_id || ''}`;
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const a = Math.abs(h);
  const p = COVER_PALETTES[a % COVER_PALETTES.length];
  const angle = 118 + ((a >> 3) % 6) * 24;
  const ring = 22 + ((a >> 7) % 4) * 9;
  return `--cv-a:${p[0]};--cv-b:${p[1]};--cv-c:${p[2]};--cv-angle:${angle}deg;--cv-ring:${ring}%`;
}

function songsCoverMarkup(s) {
  const ch = Array.from(String(s?.title || '♪').trim() || '♪')[0];
  return `<span class="song-cover" style="${songsCoverStyle(s)}" aria-hidden="true"><span class="sc-vinyl"></span><b>${esc(ch)}</b><span class="sc-grain"></span></span>`;
}

function syncSongsViewUI() {
  const list = $('#songs-list');
  const btn = $('#btn-songs-view');
  if (!list || !btn) return;
  const wall = _songsView === 'wall';
  list.classList.toggle('wall-mode', wall);
  btn.textContent = wall ? '☰ 列表' : '▦ 封面墙';
  btn.setAttribute('aria-pressed', String(wall));
  btn.classList.toggle('active', wall);
}

$('#btn-songs-view')?.addEventListener('click', () => {
  _songsView = _songsView === 'wall' ? 'list' : 'wall';
  try { localStorage.setItem('da_songs_view', _songsView); } catch {}
  syncSongsViewUI();
});
syncSongsViewUI();

async function loadSongs(source = '', append = false) {
  // ★ v3.2: 数据拦截 — 未登录禁止加载歌曲库
  if (!isLoggedIn) {
    const el = $('#songs-list');
    if (el && !append) el.innerHTML = '<div class="empty-state">登录后可查看歌曲库</div>';
    return;
  }
  // ★ v3.8.5: 今日网易云推荐面板
  if (source === 'daily') {
    _songsSource = 'daily';
    await loadDailySongs();
    return;
  }
  
  const el = $('#songs-list');
  if (!append) {
    _songsPage = 1;
    _songsSource = source;
    el.innerHTML = '<div class="empty-state">加载中...</div>';
  }

  try {
    const r = await api(`/api/songs?source=${encodeURIComponent(source)}&limit=${SONGS_PAGE_SIZE}&page=${_songsPage}`);
    if (!r.success || !r.songs?.length) {
      if (!append) el.innerHTML = '<div class="empty-state">暂无歌曲，请先同步数据</div>';
      else _songsPage--; // 回退页码
      return;
    }

    if (!append) el.innerHTML = '';

    r.songs.forEach((s, i) => {
      const num = append ? (SONGS_PAGE_SIZE * (_songsPage - 1) + i + 1) : i + 1;
      const item = document.createElement('div');
      item.className = 'list-item';
      item.innerHTML = `${songsCoverMarkup(s)}<span class="list-item-num">${num}</span><div class="list-item-info"><div class="list-item-title">${esc(s.title)}</div><div class="list-item-sub">${esc(s.artist)}</div></div><span class="list-item-tag">${tagSource(s.source)}</span>`;
      item.addEventListener('click', () => playFromCache(s));
      el.appendChild(item);
    });

    // ★ v3.3: 修正总数计算逻辑（兼容 local_likes source）
    const total = r.pagination?.total || r.counts?.total || 0;
    $('#songs-count').textContent = `${Math.min(_songsPage * SONGS_PAGE_SIZE, total)} / ${total.toLocaleString()} 首`;

    // ★ 加载更多按钮
    const existingBtn = el.querySelector('.load-more-btn');
    if (existingBtn) existingBtn.remove();

    if (_songsPage * SONGS_PAGE_SIZE < total) {
      const btn = document.createElement('button');
      btn.className = 'toolbar-btn load-more-btn';
      btn.textContent = `↓ 加载更多 (${total - _songsPage * SONGS_PAGE_SIZE} 首剩余)`;
      btn.style.cssText = 'display:block;width:calc(100% - 40px);margin:10px 20px;padding:10px;';
      btn.addEventListener('click', () => { _songsPage++; loadSongs(_songsSource, true); });
      el.appendChild(btn);
    }
  } catch {
    if (!append) el.innerHTML = '<div class="empty-state">加载失败</div>';
  }
}

// ★ v3.8.5: 今日推荐列表（歌曲 + 网易云推荐歌单名称）
async function loadDailySongs() {
  const el = $('#songs-list');
  const countEl = $('#songs-count');
  el.innerHTML = '<div class="empty-state">加载中...</div>';
  try {
    const r = await api('/api/daily');
    if (!r.success || !r.pool || (!r.pool.songs?.length && !r.pool.playlists?.length)) {
      el.innerHTML = '<div class="empty-state">暂无今日推荐，请先同步数据</div>';
      countEl.textContent = '';
      return;
    }
    el.innerHTML = '';
    if (r.pool.playlists?.length) {
      const pl = document.createElement('div');
      pl.className = 'list-item';
      pl.innerHTML = `${songsCoverMarkup({ title: '今日推荐歌单', artist: '网易云每日推荐' })}<span class="list-item-num">📁</span><div class="list-item-info"><div class="list-item-title">今日网易云推荐歌单</div><div class="list-item-sub">${esc(r.pool.playlists.slice(0, 8).map(p => p.name).join(' / '))}</div></div>`;
      el.appendChild(pl);
    }
    (r.pool.songs || []).forEach((s, i) => {
      const item = document.createElement('div');
      item.className = 'list-item';
      item.innerHTML = `${songsCoverMarkup(s)}<span class="list-item-num">${i + 1}</span><div class="list-item-info"><div class="list-item-title">${esc(s.title)}</div><div class="list-item-sub">${esc(s.artist)}</div></div><span class="list-item-tag">每日推荐</span>`;
      item.addEventListener('click', () => playFromCache(s));
      el.appendChild(item);
    });
    countEl.textContent = `${r.pool.songs?.length || 0} 首今日推荐`;
  } catch {
    el.innerHTML = '<div class="empty-state">加载失败</div>';
  }
}

async function playFromCache(song) {
  await api('/api/player', { action: 'play', payload: { song_id: song.song_id, title: song.title, artist: song.artist, album: song.album } });
}

function tagSource(s) { if (s==='liked') return '🎵'; if (s==='local_likes') return '❤'; return s||''; }

// ---------------------------------------------------------------------------
// Sync
// ---------------------------------------------------------------------------
let _syncRequestRunning = false;

async function syncData() {
  if (!isLoggedIn) { addChat('info', '请先登录'); return; }
  if (_syncRequestRunning) return;
  _syncRequestRunning = true;
  try {
    // ★ v3.8.0: 统一走单飞同步服务；进度/结果仅通过 SSE sync-start/sync-done/sync-error 展示一次
    const r = await api('/api/sync/smart', { force: true });
    if (!r.success) addChat('info', `同步失败: ${r.error || '未知错误'}`);
  } catch {
    addChat('info', '网络错误，同步失败');
  } finally {
    _syncRequestRunning = false;
  }
}

// ---------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------
let loginSessionId = null, loginPollTimer = null;
let loginTransitioning = false;

/**
 * ★ v3.12.3: 登录成功 → 进入主界面「电台开机」过渡
 * TUNING（刻度扫频/扫描线）→ ON AIR → 登录机壳淡出 → 台面与手记分批入场
 * 轮询成功与 SSE login-done 可能先后到达，用 loginTransitioning 防重入。
 */
function runLoginEnterTransition(nickname = '用户') {
  if (loginTransitioning) return;
  const overlay = $('#login-overlay');
  const app = $('#app');
  if (!overlay || !app) return;
  // 已经在主界面（例如误触发）则直接跳过
  if (app.classList.contains('hidden') === false && overlay.classList.contains('hidden')) return;
  loginTransitioning = true;

  const reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const powerMs = reduced ? 100 : 720;
  const onairMs = reduced ? 30 : 380;
  // ★ 节奏：ON AIR 亮起后停顿一拍（约 300ms）再让机壳退场，给「开机确认」留一个停顿
  const holdMs = reduced ? 40 : 300;
  const exitMs = reduced ? 80 : 620;

  setLoginStatus(`登录成功！欢迎 ${nickname}`, 'ok');
  // 进入开机过渡时收起等待态/取消键，避免与成功状态同屏
  $('#web-login-progress')?.classList.add('hidden');
  $('#btn-cancel-web-login')?.classList.add('hidden');
  const displayState = $('#login-display-state');
  const displayChip = $('#login-display-chip');
  const brandState = $('#login-brand-state');
  const ledLine = $('#login-led-line');

  overlay.classList.remove('login-exit');
  overlay.classList.add('login-powering');
  if (displayState) displayState.textContent = 'TUNING';

  setTimeout(() => {
    if (displayState) displayState.textContent = 'ON AIR';
    displayChip?.classList.add('is-onair');
    if (brandState) brandState.textContent = 'ON AIR';
    ledLine?.classList.add('is-onair');
  }, onairMs);

  // 扫频动画收束后进入短暂静止的 ON AIR 停顿拍
  setTimeout(() => {
    overlay.classList.add('login-hold');
  }, powerMs);

  setTimeout(() => {
    addChat('dj', `欢迎回来，${nickname}！`);
    app.classList.remove('hidden');
    app.classList.add('app-enter');
    try { syncPanelsTop(); } catch {}
    overlay.classList.add('login-exit');

    setTimeout(() => {
      overlay.classList.add('hidden');
      overlay.classList.remove('login-powering', 'login-hold', 'login-exit');
      app.classList.remove('app-enter');
      if (displayState) displayState.textContent = 'READY';
      displayChip?.classList.remove('is-onair');
      if (brandState) brandState.textContent = 'STANDBY';
      ledLine?.classList.remove('is-onair');
      resetLoginUI();
      setLoginStatus('等待连接', 'idle');
      loginTransitioning = false;
      try { window.dispatchEvent(new Event('resize')); } catch {}
    }, exitMs + 20);
  }, powerMs + holdMs);
}

function setLoginBtnLabel(text) {
  const btn = $('#btn-open-web-login');
  if (!btn) return;
  const label = btn.querySelector('.pbtn-label');
  if (label) label.textContent = text;
  else btn.textContent = text;
}

function setLoginStatus(text, state = 'idle') {
  const el = $('#web-login-status');
  if (el) el.textContent = text;
  const strip = el?.closest('.login-status-strip');
  if (strip) strip.dataset.state = state;
}

$('#btn-open-web-login').addEventListener('click', async () => {
  const btn = $('#btn-open-web-login');
  btn.disabled = true; setLoginBtnLabel('启动中…');
  try {
    const r = await api('/api/login/web/start', {});
    if (!r.success) throw new Error(r.error);
    loginSessionId = r.sessionId;
    setLoginBtnLabel('等待登录…'); btn.classList.add('hidden');
    $('#web-login-progress').classList.remove('hidden');
    $('#btn-cancel-web-login').classList.remove('hidden');
    setLoginStatus('浏览器已打开，请在官方页面完成登录', 'busy');
    startLoginPoll();
  } catch (err) {
    setLoginStatus('启动失败：' + (err.message || '未知错误'), 'error');
    btn.disabled = false; setLoginBtnLabel('打开网易云音乐登录');
  }
});

function startLoginPoll() {
  if (loginPollTimer) clearInterval(loginPollTimer);
  loginPollTimer = setInterval(async () => {
    if (!loginSessionId) { clearInterval(loginPollTimer); return; }
    try {
      const r = await api(`/api/login/web/status?sessionId=${encodeURIComponent(loginSessionId)}`);
      if (r.status === 'success') {
        clearInterval(loginPollTimer);
        isLoggedIn = true;
        updateUserProfile(r.nickname, r.avatarUrl);
        // ★ v3.12.3: 走统一「电台开机」过渡（SSE login-done 若先到会先启动，此处自动防重入）
        runLoginEnterTransition(r.nickname || '用户');
        // 不再直接 syncData()：由 login-done SSE 统一触发一次，避免重复同步
        loginSessionId = null;
      } else if (['cancelled','timeout','error'].includes(r.status)) {
        clearInterval(loginPollTimer);
        setLoginStatus('登录失败：' + (r.error || r.status), 'error');
        resetLoginUI(); loginSessionId = null;
      }
    } catch {}
  }, 2000);
}

function resetLoginUI() {
  const btn = $('#btn-open-web-login');
  btn.disabled = false; setLoginBtnLabel('打开网易云音乐登录'); btn.classList.remove('hidden');
  $('#web-login-progress').classList.add('hidden');
  $('#btn-cancel-web-login').classList.add('hidden');
}

function updateUserProfile(nickname, avatarUrl) {
  setLoggedIn(nickname || '用户', avatarUrl);
}

$('#btn-cancel-web-login').addEventListener('click', async () => {
  if (loginSessionId) await api('/api/login/web/cancel', { sessionId: loginSessionId });
  if (loginPollTimer) { clearInterval(loginPollTimer); loginPollTimer = null; }
  loginSessionId = null;
  setLoginStatus('已取消登录', 'error');
  resetLoginUI();
});

// ---------------------------------------------------------------------------
// ★ v3.1: 登录态管理 — UI 按钮显隐 + 数据隔离
// ---------------------------------------------------------------------------
function setLoggedIn(nickname, avatarUrl) {
  isLoggedIn = true;
  $('#user-info').textContent = nickname || '用户';
  $('#user-avatar').textContent = (nickname || 'U')[0].toUpperCase();
  $('#user-status').textContent = '在线';
  $('#btn-login').style.display = 'none';
$('#btn-logout').style.display = 'flex';
$('#btn-clear-cache').style.display = 'flex';
$('#btn-export').style.display = 'flex';
$('#btn-import').style.display = 'flex';
$('#btn-stats').style.display = 'flex';
if (avatarUrl) updateUserAvatar(avatarUrl, nickname);
  // 登录后加载数据
  setTimeout(() => { loadSongs(); }, 600);
}

function setLoggedOut(reason) {
  isLoggedIn = false;
  // ★ 清空展示层（内存状态 + 渲染数据源）
  $('#user-info').textContent = '未登录';
  $('#user-avatar').textContent = '?';
  $('#user-status').textContent = reason === 'cache_cleared' ? '缓存已清' : '离线';
  $('#btn-login').style.display = 'flex';
  $('#btn-logout').style.display = 'none';
  $('#btn-clear-cache').style.display = 'none';
  $('#btn-export').style.display = 'none';
  $('#btn-import').style.display = 'none';
  $('#btn-stats').style.display = 'none';
  $('#stats-panel')?.classList.add('hidden');
  $('#songs-list').innerHTML = '<div class="empty-state">请先登录</div>';
  $('#songs-count').textContent = '';
  $('#queue-badge').textContent = '0';
  // ★ v3.2: 清空聊天会话（隔离上一用户对话）
  const chatEl = $('#chat-messages');
  if (chatEl) chatEl.innerHTML = '';
  currentStatus = { state: 'idle', current: null, queue_length: 0, position_ms: 0 };
  updateNowPlaying(currentStatus);
  // 停止播放
  try { audioPlayer.pause(); audioPlayer.src = ''; } catch {}
  _searchResults = []; _searchLastKey = '';
  $('#search-results').classList.remove('show');
}

function updateUserAvatar(avatarUrl, nickname) {
  const img = document.createElement('img');
  img.src = avatarUrl; img.alt = nickname || '';
  img.onerror = () => { $('#user-avatar').textContent = (nickname || 'U')[0].toUpperCase(); };
  img.onload = () => { $('#user-avatar').innerHTML = ''; $('#user-avatar').appendChild(img); };
  $('#user-avatar').innerHTML = ''; $('#user-avatar').appendChild(img);
}

// 退出登录（保留缓存）
async function doLogout() {
  if (!confirm('确定退出登录吗？本地歌曲缓存将保留，下次登录可直接使用。')) return;
  try {
    await api('/api/logout', {});
    setLoggedOut('logout');
    addChat('info', '已退出登录，本地缓存已保留');
  } catch { addChat('info', '退出失败'); }
}

// 清除本地缓存
async function doClearCache() {
  if (!confirm('⚠ 确定清除本地全部缓存数据吗？\n\n此操作将删除：\n· 所有歌曲缓存\n· 平台内喜爱记录\n· 电台会话与每日推荐缓存\n\n下次登录需要重新全量同步。')) return;
  try {
    await api('/api/clear-cache', {});
    setLoggedOut('cache_cleared');
    addChat('info', '本地缓存已全部清除');
  } catch { addChat('info', '清除失败'); }
}

$('#btn-logout').addEventListener('click', doLogout);
$('#btn-clear-cache').addEventListener('click', doClearCache);

// ★ v3.10.0: 跨设备备份导出 / 导入
$('#btn-export').addEventListener('click', async () => {
  try {
    const resp = await fetch(`${API}/api/backup/export`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `deepaudio-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    addChat('info', '✅ 数据备份已导出');
  } catch (e) {
    addChat('info', `⚠ 导出失败：${e.message}`);
  }
});
$('#btn-import').addEventListener('click', () => { $('#import-file').click(); });
$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const r = await api('/api/backup/import', data);
    if (r.success) {
      addChat('dj', `✅ 备份导入完成：歌曲 ${r.imported?.ncm_songs || 0} 首 / 喜爱 ${r.imported?.local_likes || 0} 条 / 电台 ${r.imported?.radio_sessions || 0} 条`);
      loadSongs();
    } else {
      addChat('info', `⚠ 导入失败：${r.error || '未知错误'}`);
    }
  } catch (err) {
    addChat('info', `⚠ 导入失败：${err.message || '无法解析备份文件'}`);
  } finally {
    e.target.value = '';
  }
});

// ★ v3.10.2: 页面刷新/重新打开后从服务端队列恢复当前歌曲直链
// 后端状态若仍为 playing，但新页面 audioPlayer 没有 src，将按钮同步为“可播放”的 paused 状态
async function restorePlayerFromQueue() {
  try {
    const q = await api('/api/player/queue');
    if (!q.current || !q.current.url) return;
    _audioTrackId = q.current.song_id;
    currentStatus = {
      ...currentStatus,
      state: 'paused',
      current: { ...q.current },
      queue_length: (q.queue || []).length,
      position_ms: 0,
    };
    audioPlayer.src = proxyUrl(q.current.url);
    updateNowPlaying(currentStatus);
    if (q.state === 'playing') {
      await api('/api/player', { action: 'pause' });
    }
  } catch { /* ignore */ }
}

// ★ v3.9.0: 播放队列面板
async function refreshQueuePanel() {
  const listEl = $('#queue-panel-list');
  if (!listEl) return;
  try {
    const r = await api('/api/player/queue');
    const items = [];
    if (r.current) items.push({ ...r.current, _current: true });
    for (const t of (r.queue || [])) items.push(t);
    if (!items.length) {
      listEl.innerHTML = '<div class="queue-empty">当前没有播放队列</div>';
      return;
    }
    listEl.innerHTML = items.map((t, i) => `<div class="queue-item ${t._current ? 'current' : ''}"><span>${t._current ? '▶' : (i + 1) + '.'}</span><span class="queue-item-title">${esc(t.artist || '')} - ${esc(t.title || '')}</span></div>`).join('');
  } catch {
    listEl.innerHTML = '<div class="queue-empty">队列加载失败</div>';
  }
}
const queueBadgeEl = $('#queue-badge');
if (queueBadgeEl) {
  queueBadgeEl.addEventListener('click', () => {
    const panel = $('#queue-panel');
    if (!panel) return;
    const hidden = panel.classList.toggle('hidden');
    if (!hidden) {
      // ★ v3.11.2: 与统计面板互斥（打开前重算面板位置）
      $('#stats-panel')?.classList.add('hidden');
      syncPanelsTop();
      refreshQueuePanel();
    }
  });
}
const queueCloseBtn = $('#queue-panel-close');
if (queueCloseBtn) queueCloseBtn.addEventListener('click', () => $('#queue-panel')?.classList.add('hidden'));

// ★ v3.11.2: 电台统计面板 — 与队列面板互斥显示，sync-done 时若可见则刷新
async function refreshStatsPanel() {
  const body = $('#stats-panel-body');
  if (!body) return;
  try {
    const r = await api('/api/radio/stats');
    if (!r.success) { body.innerHTML = '<div class="queue-empty">请先登录后查看统计</div>'; return; }
    const s = r.stats;
    const esc2 = esc;
    const lastBatchHtml = (s.recommended.lastBatch || [])
      .slice(0, 6)
      .map(t => `<span class="stats-chip">${esc2(t.artist || '')} - ${esc2(t.title || '')}</span>`)
      .join('');
    const artistsHtml = (s.topArtists || [])
      .map(a => `<span class="stats-chip">${esc2(a.name)} <b>${a.count}</b></span>`)
      .join('');
    const recentLikesHtml = (s.likes.recent || [])
      .map(t => `<span class="stats-chip">❤ ${esc2(t.artist || '')} - ${esc2(t.title || '')}</span>`)
      .join('');
    const sceneLine = s.recommended.scene !== 'default'
      ? `<div class="stats-line"><span>上次场景</span><span class="val">${esc2(s.recommended.sceneLabel)}</span></div>` : '';
    const exploreLine = Number.isFinite(s.recommended.explore)
      ? `<div class="stats-line"><span>上次探索度</span><span class="val">${s.recommended.explore}/100</span></div>` : '';
    body.innerHTML = `
      <div class="stats-section-title">电台积累</div>
      <div class="stats-grid">
        <div class="stats-cell"><div class="stats-num">${s.recommended.playedCount}</div><div class="stats-label">推荐过歌曲</div></div>
        <div class="stats-cell"><div class="stats-num">${s.likes.total}</div><div class="stats-label">喜爱</div></div>
        <div class="stats-cell"><div class="stats-num">${s.cachedSongs}</div><div class="stats-label">曲库歌曲</div></div>
      </div>
      <div class="stats-section-title">反馈信号</div>
      <div class="stats-line"><span>跳过 / 不喜欢 / 点赞</span><span class="val">${s.feedback.skip} / ${s.feedback.dislike} / ${s.feedback.like}</span></div>
      <div class="stats-section-title">曲库 Top 艺人</div>
      <div class="stats-chips">${artistsHtml || '<span class="queue-empty">同步后可见</span>'}</div>
      ${recentLikesHtml ? `<div class="stats-section-title">最近喜爱</div><div class="stats-chips">${recentLikesHtml}</div>` : ''}
      <div class="stats-section-title">每日推荐</div>
      <div class="stats-line"><span>歌曲 / 歌单</span><span class="val">${s.daily.songs} / ${s.daily.playlists}</span></div>
      <div class="stats-line"><span>缓存状态</span><span class="val ${s.daily.fresh ? 'stats-fresh' : 'stats-stale'}">${s.daily.fetchedAt ? (s.daily.fresh ? '新鲜（24h 内）' : '已过期，同步后刷新') : '尚未同步'}</span></div>
      ${s.recommended.style ? `<div class="stats-section-title">最近电台</div><div class="stats-line"><span>风格</span><span class="val">${esc2(s.recommended.style)}</span></div>` : ''}
      ${sceneLine}${exploreLine}
      ${lastBatchHtml ? `<div class="stats-section-title">上一批推荐</div><div class="stats-chips">${lastBatchHtml}</div>` : ''}
    `;
  } catch {
    body.innerHTML = '<div class="queue-empty">统计加载失败</div>';
  }
}

const statsBtn = $('#btn-stats');
if (statsBtn) {
  statsBtn.addEventListener('click', () => {
    const panel = $('#stats-panel');
    if (!panel) return;
    const hidden = panel.classList.toggle('hidden');
    if (!hidden) {
      // 与队列面板互斥（打开前重算面板位置）
      $('#queue-panel')?.classList.add('hidden');
      syncPanelsTop();
      refreshStatsPanel();
    }
  });
}
const statsCloseBtn = $('#stats-panel-close');
if (statsCloseBtn) statsCloseBtn.addEventListener('click', () => $('#stats-panel')?.classList.add('hidden'));

// ★ v3.11.2: 队列/统计面板动态对齐 Tab 导航（含队列徽标）下沿 —— 面板展开时不覆盖
// 队列徽标/播放控制（真实点击可达的面板互斥），窗口尺寸变化时重算
function syncPanelsTop() {
  const app = $('#app');
  const nav = document.querySelector('#tab-nav');
  // #app 隐藏期间 rect 全为 0，跳过（进入主界面/打开面板前会重算）
  if (!nav || app?.classList.contains('hidden')) return;
  const top = Math.round(nav.getBoundingClientRect().bottom + 8);
  if (top <= 10) return;
  for (const p of [$('#queue-panel'), $('#stats-panel')]) {
    if (p) p.style.top = top + 'px';
  }
}
window.addEventListener('resize', syncPanelsTop);

// ★ 跳过登录（清空展示层 + 保留离线备份 + 启用数据拦截）
$('#btn-skip-login').addEventListener('click', () => {
  isLoggedIn = false;
  $('#login-overlay').classList.add('hidden');
  $('#app').classList.remove('hidden');
  syncPanelsTop();
  $('#user-info').textContent = '游客';
  $('#user-status').textContent = '离线';
  $('#user-avatar').textContent = '?';
  $('#btn-login').style.display = 'flex';
  $('#btn-logout').style.display = 'none';
  $('#btn-clear-cache').style.display = 'none';
  $('#btn-stats').style.display = 'none';
  $('#stats-panel')?.classList.add('hidden');
  // ★ v3.2: 数据隔离 — 清空所有展示层，不加载任何登录用户数据
  $('#songs-list').innerHTML = '<div class="empty-state">登录后可查看歌曲库</div>';
  $('#songs-count').textContent = '';
  $('#queue-badge').textContent = '0';
  // ★ v3.2: 清空聊天会话（避免游客看到上一用户的对话）
  const chatEl = $('#chat-messages');
  if (chatEl) chatEl.innerHTML = '';
  addChat('info', '游客模式 — 可搜索播放，无个性化推荐');
  // ★ v3.2: 重置播放状态
  currentStatus = { state: 'idle', current: null, queue_length: 0, position_ms: 0 };
  updateNowPlaying(currentStatus);
  try { audioPlayer.pause(); audioPlayer.src = ''; } catch {}
});

// 登录按钮（已登录时显示登录页）
$('#btn-login').addEventListener('click', () => {
  const ov = $('#login-overlay');
  $('#app').classList.add('hidden');
  ov.classList.remove('hidden', 'boot-revealed');
  resetLoginUI();
  // 手动打开登录页时给机壳一次入场动画；结束后移除类，避免切回时重播
  ov.classList.remove('login-enter');
  try { void ov.offsetWidth; } catch {}
  ov.classList.add('login-enter');
  const clearEnter = (e) => {
    if (e && e.target !== ov.querySelector('.login-shell')) return;
    ov.classList.remove('login-enter');
    ov.removeEventListener('animationend', clearEnter);
  };
  ov.addEventListener('animationend', clearEnter);
});

// ---------------------------------------------------------------------------
// Player Controls
// ---------------------------------------------------------------------------
$('#btn-play').addEventListener('click', async () => {
  if (currentStatus.state === 'playing') {
    schedulePauseAfterFade();
    await api('/api/player', { action: 'pause' });
  } else if (currentStatus.state === 'paused') {
    clearPauseTimer();
    initAudioCtx(); audioPlayer.play().then(() => { fadeIn(); currentStatus.state = 'playing'; updateNowPlaying(currentStatus); }).catch(() => {});
    await api('/api/player', { action: 'resume' });
  }
});
$('#btn-next').addEventListener('click', async () => {
  if (_shuffleMode) {
    const played = await playNextByShuffle().catch(() => false);
    if (played) return;
  }
  clearPauseTimer(); fadeOut();
  setTimeout(async () => { audioPlayer.pause(); currentStatus.state = 'idle'; await api('/api/player', { action: 'skip' }); }, 400);
});
$('#btn-prev').addEventListener('click', async () => {
  clearPauseTimer(); fadeOut();
  setTimeout(async () => { audioPlayer.pause(); currentStatus.state = 'idle'; await api('/api/player', { action: 'previous' }); }, 400);
});
$('#btn-like').addEventListener('click', async () => {
  const r = await api('/api/player', { action: 'toggle_like' });
  updateLikeButton(r.liked);
  addChat('info', r.liked ? '❤ 已添加到喜爱' : '已取消喜爱');
  // ★ v3.3: 当前在"我喜爱的"过滤时自动刷新列表
  if ($('#song-filter').value === 'local_likes') loadSongs('local_likes');
});
$('#btn-dislike').addEventListener('click', async () => {
  await api('/api/player', { action: 'dislike' });
  const b = $('#btn-dislike'); b.classList.add('dislike-active');
  setTimeout(() => b.classList.remove('dislike-active'), 1200);
});
$('#btn-sync').addEventListener('click', syncData);

// ★ v2.4: 单曲循环 / 随机播放（推荐批次内随机 / 队列内随机）
function sameTrack(a, b) {
  if (!a || !b) return false;
  if (a.song_id && b.song_id) return String(a.song_id) === String(b.song_id);
  return !!(a.title && b.title && a.title === b.title && (!a.artist || !b.artist || a.artist === b.artist));
}
function trackInPool(pool, track) {
  return Array.isArray(pool) && pool.some(t => sameTrack(t, track));
}
async function resolveShufflePool() {
  const cur = currentStatus.current || null;
  const recs = Array.isArray(_recommendationTracks) ? _recommendationTracks.filter(t => t && (t.song_id || t.title)) : [];
  if (recs.length > 1 && trackInPool(recs, cur)) return recs;
  if (_shufflePool && _shufflePool.length > 1 && trackInPool(_shufflePool, cur)) return _shufflePool;
  try {
    const q = await api('/api/player/queue');
    const pool = [];
    if (q.current) pool.push(q.current);
    if (Array.isArray(q.queue)) pool.push(...q.queue);
    if (pool.length > 1) {
      _shufflePool = pool;
      return pool;
    }
  } catch { /* ignore */ }
  return [];
}
async function playNextByShuffle() {
  const pool = await resolveShufflePool();
  if (!pool || !pool.length) return false;
  const cur = currentStatus.current || {};
  let candidates = pool.filter(t => !sameTrack(t, cur));
  if (!candidates.length) candidates = pool;
  const pick = candidates[Math.floor(Math.random() * candidates.length)];
  if (!pick) return false;
  try {
    const res = await playOneTrack(pick);
    return !!(res && res.ok);
  } catch { return false; }
}

const loopBtn = $('#btn-loop');
const shuffleBtn = $('#btn-shuffle');
function syncPlayModeButtons() {
  if (shuffleBtn) {
    shuffleBtn.classList.toggle('active', _shuffleMode);
    shuffleBtn.setAttribute('aria-pressed', String(_shuffleMode));
    shuffleBtn.title = _shuffleMode ? '随机播放：开（点击关闭）' : '随机播放';
  }
  if (loopBtn) {
    loopBtn.classList.toggle('active', _loopOne);
    loopBtn.setAttribute('aria-pressed', String(_loopOne));
    loopBtn.title = _loopOne ? '单曲循环：开（点击关闭）' : '单曲循环';
  }
}
shuffleBtn?.addEventListener('click', () => {
  _shuffleMode = !_shuffleMode;
  if (_shuffleMode && _loopOne) { _loopOne = false; localStorage.setItem('da_loop_one', '0'); }
  localStorage.setItem('da_shuffle', _shuffleMode ? '1' : '0');
  _shufflePool = null;
  syncPlayModeButtons();
  const recCount = Array.isArray(_recommendationTracks) ? _recommendationTracks.length : 0;
  addChat('info', _shuffleMode
    ? (recCount > 1 ? `🔀 已开启随机播放：在推荐 ${recCount} 首中随机选曲` : '🔀 已开启随机播放')
    : '已关闭随机播放');
});
loopBtn?.addEventListener('click', () => {
  _loopOne = !_loopOne;
  if (_loopOne && _shuffleMode) { _shuffleMode = false; localStorage.setItem('da_shuffle', '0'); }
  localStorage.setItem('da_loop_one', _loopOne ? '1' : '0');
  syncPlayModeButtons();
  addChat('info', _loopOne ? '🔁 已开启单曲循环' : '已关闭单曲循环');
});
syncPlayModeButtons();


// Songs panel actions
$('#song-filter').addEventListener('change', function() { loadSongs(this.value); });
$('#btn-load-ncm').addEventListener('click', async () => {
  const r = await api('/api/player/load-ncm', { limit: 50 });
  addChat('info', r.success ? `✅ 加载 ${r.tracksLoaded} 首` : '⚠ 加载失败');
});

// ============================================================
// ★ v3.1: SEARCH (始终可见搜索栏)
// ============================================================
const SEARCH_HISTORY_KEY = 'deepaudio-search-history-v1';
let _searchTimer = null;
let _searchSeq = 0;
let _searchLastKey = '';
let _searchResults = [];

function readHistory() {
  try { return JSON.parse(localStorage.getItem(SEARCH_HISTORY_KEY) || '[]').filter(Boolean).slice(0, 8); }
  catch { return []; }
}
function writeHistory(items) {
  try { localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify((items || []).slice(0, 8))); } catch {}
}
function rememberQuery(q) {
  q = q.trim(); if (!q) return;
  const items = readHistory().filter(i => i.toLowerCase() !== q.toLowerCase());
  items.unshift(q); writeHistory(items);
}

function renderHistory() {
  const el = $('#search-results');
  const items = readHistory();
  if (!items.length) { el.innerHTML = ''; el.classList.remove('show'); return; }
  el.innerHTML = `<div class="search-history">
    <div class="search-history-head"><span>搜索历史</span><button class="search-history-clear" id="btn-clear-history">清空</button></div>
    <div class="search-history-chips">${items.map(q => `<button class="search-chip" data-query="${esc(q)}">${esc(q)}</button>`).join('')}</div>
  </div>`;
  el.classList.add('show');
  el.querySelectorAll('.search-chip').forEach(chip => {
    chip.addEventListener('click', () => { $('#search-input').value = chip.dataset.query; doSearch(chip.dataset.query); });
  });
  const clearBtn = $('#btn-clear-history');
  if (clearBtn) clearBtn.addEventListener('click', () => { writeHistory([]); renderHistory(); });
}

async function doSearch(q) {
  q = String(q || '').trim();
  const el = $('#search-results');
  const seq = ++_searchSeq;
  if (!q) { renderHistory(); return; }
  el.innerHTML = `<div class="search-empty-state">正在搜索 "${esc(q)}"...</div>`;
  el.classList.add('show');
  try {
    const r = await api(`/api/search?q=${encodeURIComponent(q)}`);
    if (seq !== _searchSeq) return;
    if (!r || !r.length) { el.innerHTML = '<div class="search-empty-state">没有找到相关歌曲</div>'; return; }
    _searchResults = r; _searchLastKey = q; rememberQuery(q);
    renderResults(r);
  } catch { el.innerHTML = '<div class="search-empty-state">搜索失败</div>'; }
}

function renderResults(songs) {
  const el = $('#search-results');
  el.innerHTML = songs.map((s, i) => {
    const dur = s.duration_ms ? fmtDuration(s.duration_ms) : '';
    const cover = s.cover
      ? `<img class="sr-cover" src="${esc(s.cover)}" alt="" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'"><div class="sr-cover-placeholder" style="display:none">♪</div>`
      : '<div class="sr-cover-placeholder">♪</div>';
    return `<div class="sr-item" data-index="${i}">${cover}
      <div class="sr-info"><div class="sr-title">${esc(s.title)}</div><div class="sr-meta">${esc(s.artist)}${s.album?' · '+esc(s.album):''}</div></div>
      ${dur?`<span class="sr-duration">${dur}</span>`:''}
      <div class="sr-actions"><button class="sr-action-btn" data-play="${i}" title="播放">▶</button></div></div>`;
  }).join('');
  el.classList.add('show');
  el.querySelectorAll('.sr-item').forEach(item => {
    item.addEventListener('click', (e) => { if (!e.target.closest('.sr-action-btn')) playSearchResult(parseInt(item.dataset.index)); });
  });
  el.querySelectorAll('.sr-action-btn').forEach(btn => {
    btn.addEventListener('click', (e) => { e.stopPropagation(); playSearchResult(parseInt(btn.dataset.play)); });
  });
}

async function playSearchResult(i) {
  const s = _searchResults[i]; if (!s) return;
  await api('/api/player', { action: 'play', payload: { song_id: s.song_id, title: s.title, artist: s.artist, album: s.album } });
  closeSearchResults();
}

function closeSearchResults() {
  $('#search-results').classList.remove('show');
  _searchResults = []; _searchLastKey = ''; _searchSeq++;
}

function fmtDuration(ms) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`;
}

// Search input events
const searchInput = $('#search-input');
const searchClear = $('#btn-search-clear');

searchInput.addEventListener('input', function () {
  const v = this.value;
  searchClear.style.display = v ? 'flex' : 'none';
  clearTimeout(_searchTimer);
  if (!v.trim()) { renderHistory(); return; }
  _searchTimer = setTimeout(() => doSearch(v), 200);
});
searchInput.addEventListener('keydown', function (e) {
  if (e.key === 'Escape') { this.value = ''; searchClear.style.display = 'none'; closeSearchResults(); this.blur(); }
  else if (e.key === 'Enter') { clearTimeout(_searchTimer); doSearch(this.value); }
});
searchInput.addEventListener('focus', function () {
  if (!this.value.trim()) renderHistory();
});
searchClear.addEventListener('click', () => {
  searchInput.value = '';
  searchClear.style.display = 'none';
  closeSearchResults();
  renderHistory();
  searchInput.focus();
});

// Click outside closes results
document.addEventListener('click', function (e) {
  const bar = $('#search-bar');
  const drop = $('#search-results');
  if (bar && drop && !bar.contains(e.target) && !drop.contains(e.target)) {
    closeSearchResults();
  }
});

// ---------------------------------------------------------------------------
// ★ v3.6.2: Voice conversation — STT input + TTS reply
// ---------------------------------------------------------------------------
function setTtsButtonState() {
  const btn = $('#btn-tts-toggle');
  if (!btn) return;
  btn.classList.toggle('on', _ttsEnabled);
  btn.classList.toggle('off', !_ttsEnabled);
  btn.setAttribute('aria-pressed', String(_ttsEnabled));
  btn.title = _ttsEnabled ? '语音播报：开（点击关闭）' : '语音播报：关（点击开启）';
}

// ★ v3.10.1: TTS 播报时压低背景音乐音量（ducking），不再暂停音乐——
// 避免播报结束后异步 resume 被浏览器自动播放策略拒绝，导致音频停在暂停状态。
function duckMusicForTts() {
  if (!audioPlayer.paused && _ttsPrevVolume === null) {
    _ttsPrevVolume = audioPlayer.volume;
    _ttsResumeMusic = true;
    audioPlayer.volume = Math.min(audioPlayer.volume, 0.15);
  }
}

function finishTts() {
  if (_ttsResumeMusic) {
    _ttsResumeMusic = false;
    if (_ttsPrevVolume !== null) {
      audioPlayer.volume = _ttsPrevVolume;
      _ttsPrevVolume = null;
    }
  }
}

function stopTts(resumeMusic = false) {
  if (_ttsAudio) {
    try { _ttsAudio.pause(); } catch {}
    _ttsAudio = null;
  }
  if (_ttsFallbackUtter) {
    try { window.speechSynthesis.cancel(); } catch {}
    _ttsFallbackUtter = null;
  }
  if (_ttsFallbackTimer) { clearTimeout(_ttsFallbackTimer); _ttsFallbackTimer = null; }
  ttsStreamAbort(); // ★ v3.11.4: 清空流式朗读队列
  if (resumeMusic) finishTts();
}

// 浏览器内置语音合成兜底（DeepSeek TTS 不可用时）
function speakWithBrowser(text) {
  if (_ttsFallbackTimer) { clearTimeout(_ttsFallbackTimer); _ttsFallbackTimer = null; }
  if (window.ConsoleUI?.isMuted?.()) { finishTts(); return; }
  if (!('speechSynthesis' in window) || !window.SpeechSynthesisUtterance) {
    finishTts();
    return;
  }
  try {
    window.speechSynthesis.cancel();
    duckMusicForTts();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'zh-CN';
    utter.rate = 1.05;
    const done = () => {
      // 已有新的朗读接管时不要误清新朗读的 duck 状态
      if (_ttsFallbackUtter && _ttsFallbackUtter !== utter) return;
      if (_ttsFallbackTimer) { clearTimeout(_ttsFallbackTimer); _ttsFallbackTimer = null; }
      _ttsFallbackUtter = null;
      finishTts();
    };
    utter.onend = done;
    utter.onerror = done;
    _ttsFallbackUtter = utter;
    // 兜底看门狗：无头/无语音包环境下 speechSynthesis 可能永远不触发 onend，
    // 避免 _ttsResumeMusic / _ttsPrevVolume 永久卡在 ducked 状态
    const watchdogMs = Math.max(1500, Math.min(15000, String(text).length * 180 + 1200));
    _ttsFallbackTimer = setTimeout(done, watchdogMs);
    window.speechSynthesis.speak(utter);
  } catch {
    finishTts();
  }
}

async function speakReply(text) {
  if (!_ttsEnabled || !text || !text.trim()) return;
  stopTts();
  _ttsPending = true;
  try {
    // ★ 服务端 TTS 不可用（未配置 Key，501）→ 本页会话内不再重复请求
    if (_ttsServerUnavailable) { speakWithBrowser(text); return; }
    const resp = await fetch(`${API}/api/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (!_ttsEnabled) return;
    if (resp.status === 501) { _ttsServerUnavailable = true; speakWithBrowser(text); return; }
    if (!resp.ok) { speakWithBrowser(text); return; }
    const blob = await resp.blob();
    if (!blob.size) { speakWithBrowser(text); return; }
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    if (window.ConsoleUI?.isMuted?.()) audio.muted = true;
    _ttsAudio = audio;

    // 播报时压低背景音乐音量，播报结束恢复音量（不暂停音频流）
    duckMusicForTts();

    const cleanup = () => {
      URL.revokeObjectURL(url);
      if (_ttsAudio === audio) _ttsAudio = null;
      finishTts();
    };
    audio.onended = cleanup;
    audio.onerror = cleanup;
    await audio.play().catch(() => { cleanup(); speakWithBrowser(text); });
  } catch (e) {
    console.warn('TTS reply failed, fallback to browser speech:', e);
    speakWithBrowser(text);
  } finally {
    _ttsPending = false;
  }
}

function setVoiceUI(state) {
  const btn = $('#btn-voice');
  const input = $('#user-input');
  const recording = state === 'recording';
  const recognizing = state === 'recognizing';
  if (btn) {
    btn.classList.toggle('listening', recording);
    btn.disabled = recognizing;
    btn.title = recording ? '正在聆听…点击结束并识别' : recognizing ? '正在识别…' : '语音输入（点击说话）';
  }
  if (input) {
    input.placeholder = recording
      ? '正在聆听，请说话…（再次点击结束）'
      : recognizing
        ? '正在识别语音…'
        : '输入歌名、艺人或直接说「来点 Lo-Fi」...';
  }
}

function stopVoiceInput() {
  if (_voiceProcessor) {
    try { _voiceProcessor.disconnect(); } catch {}
    _voiceProcessor = null;
  }
  if (_mediaStream) {
    try { _mediaStream.getTracks().forEach(t => t.stop()); } catch {}
    _mediaStream = null;
  }
  if (_voiceTimer) { clearTimeout(_voiceTimer); _voiceTimer = null; }
}

// Float32 PCM → 16-bit 单声道 WAV（DeepSeek ASR 要求 16-bit PCM WAV）
function encodeWav(chunks, sampleRate) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const buffer = new ArrayBuffer(44 + total * 2);
  const view = new DataView(buffer);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + total * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);            // PCM
  view.setUint16(22, 1, true);            // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, total * 2, true);

  let offset = 44;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++) {
      const s = Math.max(-1, Math.min(1, c[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }
  return buffer;
}

async function startVoiceInput() {
  if (_voiceState === 'recognizing') return;

  if (_voiceState === 'recording') {
    // 再次点击 → 停止录音 → 编码 WAV → DeepSeek ASR
    const ctx = _voiceCtx;
    _voiceCtx = null;
    stopVoiceInput();
    if (ctx) { try { await ctx.close(); } catch {} }
    await transcribeRecordedAudio();
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia || (!window.AudioContext && !window.webkitAudioContext)) {
    addChat('info', '⚠ 当前浏览器不支持麦克风录音，请使用 Chrome / Edge 或直接输入文字');
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    _mediaStream = stream;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    let ctx;
    try { ctx = new AudioCtx({ sampleRate: 16000 }); } catch { ctx = new AudioCtx(); }
    _voiceCtx = ctx;
    _voiceSampleRate = ctx.sampleRate;
    _voiceChunks = [];

    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    _voiceProcessor = processor;
    processor.onaudioprocess = (ev) => {
      if (_voiceState !== 'recording') return;
      _voiceChunks.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
    };
    source.connect(processor);
    processor.connect(ctx.destination);

    _voiceState = 'recording';
    setVoiceUI('recording');
    addChat('info', '🎤 正在聆听…说完后再次点击麦克风结束');

    // 最长 60 秒自动结束
    _voiceTimer = setTimeout(() => { if (_voiceState === 'recording') startVoiceInput(); }, 60_000);
  } catch (e) {
    _voiceState = 'idle';
    setVoiceUI('idle');
    stopVoiceInput();
    const msg = e?.name === 'NotAllowedError' ? '麦克风权限被拒绝' : e?.message || '无法访问麦克风';
    addChat('info', `⚠ 语音输入失败：${msg}`);
  }
}

async function transcribeRecordedAudio() {
  const chunks = _voiceChunks;
  _voiceChunks = [];
  if (!chunks.length) {
    _voiceState = 'idle';
    setVoiceUI('idle');
    addChat('info', '⚠ 没有录到音频，请再试一次');
    return;
  }

  _voiceState = 'recognizing';
  setVoiceUI('recognizing');
  try {
    const wav = encodeWav(chunks, _voiceSampleRate);
    if (wav.byteLength > 8 * 1024 * 1024) {
      addChat('info', '⚠ 录音过长（超过 8 MiB），请说短一些');
      return;
    }
    const resp = await fetch(`${API}/api/asr`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav' },
      body: wav,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.success) {
      addChat('info', `⚠ 语音识别失败：${data.error || resp.status}`);
      return;
    }
    const text = String(data.text || '').trim();
    if (!text) {
      addChat('info', '⚠ 没有识别到内容，请再试一次');
      return;
    }
    $('#user-input').value = text;
    addChat('info', `🎤 识别结果：${text}`);
    await handleSend();
  } catch (e) {
    addChat('info', `⚠ 语音识别失败：${e.message}`);
  } finally {
    _voiceState = 'idle';
    setVoiceUI('idle');
  }
}

const ttsToggleBtn = $('#btn-tts-toggle');
if (ttsToggleBtn) {
  setTtsButtonState();
  ttsToggleBtn.addEventListener('click', () => {
    _ttsEnabled = !_ttsEnabled;
    localStorage.setItem('da_tts_enabled', _ttsEnabled ? '1' : '0');
    setTtsButtonState();
    if (!_ttsEnabled) stopTts(true);
  });
}

// ★ v3.8.4: 电台自动续播开关
function setRadioContinueButtonState() {
  const btn = $('#btn-radio-continue');
  if (!btn) return;
  btn.classList.toggle('on', _radioContinue);
  btn.classList.toggle('off', !_radioContinue);
  btn.setAttribute('aria-pressed', String(_radioContinue));
  btn.title = `电台自动续播：${_radioContinue ? '开' : '关'}（点击切换）`;
}
const radioContinueBtn = $('#btn-radio-continue');
if (radioContinueBtn) {
  setRadioContinueButtonState();
  radioContinueBtn.addEventListener('click', () => {
    _radioContinue = !_radioContinue;
    localStorage.setItem('da_radio_continue', _radioContinue ? '1' : '0');
    setRadioContinueButtonState();
    addChat('info', _radioContinue ? '📻 已开启电台自动续播' : '📻 已关闭电台自动续播');
  });
}

const voiceBtn = $('#btn-voice');
if (voiceBtn) {
  voiceBtn.addEventListener('click', () => {
    startVoiceInput();
  });
}

// ---------------------------------------------------------------------------
// ★ v3.8.2 / v3.10.3: 语音/文字点播指令 — 解析逻辑抽离至 playback-intent.js
// ---------------------------------------------------------------------------
async function searchAndPlaySong(query) {
  const q = String(query || '').trim();
  if (!q) return;
  try {
    const results = await api(`/api/search?q=${encodeURIComponent(q)}`);
    if (results.length > 0) {
      await api('/api/player', { action: 'play', payload: results[0] });
    } else {
      addChat('info', `⚠ 未找到匹配歌曲：${q}`);
    }
  } catch {
    addChat('info', '⚠ 搜索失败');
  }
}

async function handlePlaybackIntent(rawText) {
  const intent = window.PlaybackIntent?.parsePlaybackIntent(rawText);
  if (!intent) return false;

  if (intent.type === 'control') {
    await api('/api/player', { action: intent.action });
    return true;
  }
  if (intent.type === 'play_liked') {
    try {
      addChat('info', '🎵 正在播放你的收藏...');
      await api('/api/player/load-ncm', { limit: 50, shuffle: true });
    } catch { addChat('info', '⚠ 加载收藏失败'); }
    return true;
  }
  if (intent.type === 'new_batch') {
    await requestBatchFromIntent(intent.prompt);
    return true;
  }
  if (intent.type === 'similar') {
    const seedId = String(currentStatus.current?.song_id || _recommendationTracks?.[0]?.song_id || '');
    if (!/^\d+$/.test(seedId)) {
      await requestBatchFromIntent('播放与上一批/当前风格类似的歌曲，避免重复');
      return true;
    }
    addChat('info', '🎙 正在根据当前歌曲寻找相似音乐...');
    try {
      const songs = await api(`/api/similar?song_id=${encodeURIComponent(seedId)}&limit=5`);
      if (Array.isArray(songs) && songs.length) {
        const res = await playTracksQueue(songs.map(s => ({ ...s, source: '探索' })));
        if (!res.resolved) addChat('info', '⚠ 相似歌曲暂时无法解析播放地址');
      } else {
        await requestBatchFromIntent('播放与上一批/当前风格类似的歌曲，避免重复');
      }
    } catch {
      await requestBatchFromIntent('播放与上一批/当前风格类似的歌曲，避免重复');
    }
    return true;
  }
  if (intent.type === 'play_all') {
    const tracks = _recommendationTracks || [];
    if (!tracks.length) {
      addChat('info', '还没有推荐歌曲，先让我推荐几首再让我播放吧～');
      return true;
    }
    await playTracksQueue(tracks).then(r => {
      if (!r.resolved) addChat('info', '⚠ 推荐歌曲暂时无法解析播放地址');
    }).catch(() => addChat('info', '⚠ 播放失败'));
    return true;
  }
  if (intent.type === 'play_indices') {
    const tracks = _recommendationTracks || [];
    if (!tracks.length) {
      addChat('info', '还没有推荐歌曲，先让我推荐几首再让我播放吧～');
      return true;
    }
    const invalid = intent.indices.filter(n => n > tracks.length);
    if (invalid.length) {
      addChat('info', `⚠ 当前推荐只有 ${tracks.length} 首，没有第 ${invalid.join('、')} 首`);
      return true;
    }
    const selected = intent.indices.map(n => tracks[n - 1]).filter(Boolean);
    try {
      const r = await playTracksQueue(selected);
      if (!r.resolved) addChat('info', '⚠ 推荐歌曲暂时无法解析播放地址');
    } catch {
      addChat('info', '⚠ 播放失败');
    }
    return true;
  }
  if (intent.type === 'search_play') {
    await searchAndPlaySong(intent.query);
    return true;
  }
  return false;
}

// ★ v3.8.4: 语音“换一批 / 播放类似的 / 来点别的” → 生成新一批并自动播放
async function requestBatchFromIntent(prompt) {
  const text = prompt || '换一批新的推荐歌曲，避免与上一批重复';
  addChat('info', '🎙 正在为你准备新一批歌单...');
  const countSel = $('#rec-count-select');
  const count = countSel ? parseInt(countSel.value) || 3 : 3;
  try {
    window.ConsoleUI?.setThinking?.(true);
    // ★ v3.11.1: 携带场景/探索度
    const r = await api('/api/nl', { text, count, ...currentSceneExplore() });
    if (r.success && r.decision?.play?.length) {
      const res = await playTracksQueue(r.decision.play);
      if (!res.resolved) addChat('info', '⚠ 新一批推荐暂时无法解析播放地址');
    } else if (r.error) {
      addChat('info', `⚠ 生成失败：${r.error}`);
    }
  } catch {
    addChat('info', '⚠ 生成新一批推荐失败');
  } finally {
    window.ConsoleUI?.setThinking?.(false);
  }
}

// ---------------------------------------------------------------------------
// Send message
// ---------------------------------------------------------------------------

// ★ v3.11.1/v3.11.4: 场景 + 探索度 + 讲解长度 — 输入栏下拉，localStorage 记忆
function currentSceneExplore() {
  const s = $('#scene-select');
  const e = $('#explore-select');
  const l = $('#saylen-select');
  return {
    scene: s ? s.value : 'default',
    explore: e ? parseInt(e.value, 10) || 30 : 30,
    sayLen: l ? l.value : 'standard',
  };
}

(function initSceneExplore() {
  const s = $('#scene-select');
  const e = $('#explore-select');
  const l = $('#saylen-select');
  const savedScene = localStorage.getItem('da_scene');
  const savedExplore = localStorage.getItem('da_explore');
  const savedSayLen = localStorage.getItem('da_saylen');
  if (s && savedScene) s.value = savedScene;
  if (e && savedExplore) e.value = savedExplore;
  if (l && savedSayLen) l.value = savedSayLen;
  s?.addEventListener('change', () => localStorage.setItem('da_scene', s.value));
  e?.addEventListener('change', () => localStorage.setItem('da_explore', e.value));
  l?.addEventListener('change', () => localStorage.setItem('da_saylen', l.value));
})();

async function handleSend() {
  const input = $('#user-input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  addChat('user', text);

  // ★ v3.11.4: playNow 待确认状态 — 用户说「确认切换/确定/换歌」即执行（2 分钟内有效）
  if (_pendingPlayNow && Date.now() - _pendingPlayNow.at < PENDING_PLAYNOW_TTL
      && /确认|确定|切换|换歌|好呀|好的|是的|播放吧/.test(text)) {
    doPendingPlayNow();
    return;
  }
  if (_pendingPlayNow && Date.now() - _pendingPlayNow.at >= PENDING_PLAYNOW_TTL) {
    _pendingPlayNow = null; // 过期作废
  }

  // ★ v3.8.2: 先识别语音/文字点播与播放控制指令（播放第N首/播放全部/暂停/下一首等）
  try {
    if (await handlePlaybackIntent(text)) return;
  } catch { /* 继续走后续正常链路 */ }

  // 快速搜索：仅 play/播放 前缀，或纯歌名/艺人名短查询（无中文描述词）
  const isPlayCmd = /^(play|播放)\s+/i.test(text);
  const isShortQuery = text.length <= 8 && !/[来想适给我帮现下今早晚夜点首些几]/.test(text);
  if (isPlayCmd || isShortQuery) {
    const q = text.replace(/^(play|播放)\s+/i, '').trim();
    try {
      const results = await api(`/api/search?q=${encodeURIComponent(q)}`);
      if (results.length > 0) {
        await api('/api/player', { action: 'play', payload: results[0] });
      } else { addChat('info', '未找到匹配歌曲'); }
    } catch { addChat('info', '搜索失败'); }
    return;
  }

  // NL via AI — SSE 实时推送 DJ 播报 + 推荐理由 + 赏析卡片
  addChat('info', 'AI 正在理解...');
  try {
    window.ConsoleUI?.setThinking?.(true);
    const countSel = $('#rec-count-select');
    const count = countSel ? parseInt(countSel.value) || 3 : 3;
    // ★ v3.11.1: 携带场景/探索度
    const r = await api('/api/nl', { text, count, ...currentSceneExplore() });
    if (r.success && r.decision) {
      const playCount = r.decision.play?.length || 0;
      if (playCount > 0) {
        addChat('info', `💡 AI 推荐 ${playCount} 首 · ${r.mode==='llm'?'🤖 AI':'📋 规则'} · ${r.latency_ms}ms`);
      }
    } else { addChat('info', r.error || '处理失败'); }
  } catch { addChat('info', '连接失败'); }
  finally { window.ConsoleUI?.setThinking?.(false); }
}

$('#btn-send').addEventListener('click', handleSend);
$('#user-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') handleSend(); });

// ---------------------------------------------------------------------------
// Init — v3.1: 恢复登录态 + 未登录禁止数据
// ---------------------------------------------------------------------------
(async () => {
  // ★ v3.13.0: 初始界面显隐统一交给 BootScreen 开机动画收尾；无 BootScreen 时退回旧行为
  const revealWithBoot = (target, after) => {
    if (window.BootScreen && typeof window.BootScreen.reveal === 'function') {
      window.BootScreen.reveal(target, after);
      return true;
    }
    return false;
  };
  try {
    // ★ 先查完整用户信息（含头像昵称缓存 + 缓存歌曲数 + 同步状态）
    const info = await api('/api/user/info');
    if (info.loggedIn) {
      isLoggedIn = true;
      setLoggedIn(info.nickname || '用户', info.avatarUrl);
      const afterReveal = () => { try { syncPanelsTop(); window.dispatchEvent(new Event('resize')); } catch {} };
      if (!revealWithBoot('app', afterReveal)) {
        $('#login-overlay').classList.add('hidden');
        $('#app').classList.remove('hidden');
        afterReveal();
      }
      const cached = info.cachedCount ? `，本地缓存 ${info.cachedCount.toLocaleString()} 首` : '';
      addChat('dj', `欢迎回来，${info.nickname || '用户'}${cached}！`);
      // ★ v3.10.3: 同步状态兜底展示 — 即使页面连接晚于启动同步 SSE，也能看到同步状态
      if (info.isSyncing) {
        _syncStartAnnounced = true;
        addChat('info', '⏳ 正在同步网易云最新数据...');
      } else if (info.lastSyncAt && Date.now() - info.lastSyncAt < 60_000) {
        addChat('info', `✅ 网易云数据已同步：共 ${(info.cachedCount || 0).toLocaleString()} 首`);
      }
      await restorePlayerFromQueue();
    } else {
      if (!revealWithBoot('login')) {
        $('#app').classList.add('hidden');
        $('#login-overlay').classList.remove('hidden');
      }
      resetLoginUI();
    }
  } catch {
    if (!revealWithBoot('login')) {
      $('#app').classList.add('hidden');
      $('#login-overlay').classList.remove('hidden');
    }
  }
})();

// ---------------------------------------------------------------------------
// Utils
// ---------------------------------------------------------------------------
function fmtTime(ms) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`;
}
