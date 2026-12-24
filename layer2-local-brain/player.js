/**
 * 本地播放控制器 — Player.js
 *
 * 后台静默播放：Windows 用 PowerShell MediaPlayer（无窗口），
 * macOS/Linux 用 ffplay/mpv（audio-only）。全部在 CLI 内交互。
 *
 * 对应需求：MUS-002, MUS-003, MUS-005
 */

import { spawn } from 'node:child_process';
import { platform } from 'node:os';
import logger from './logger.js';
import { getDB, saveToDisk } from './state.js';
import { getBestUrl, getSimilarSongs } from '../layer1-external/music/netease.js';

// ---------------------------------------------------------------------------
// ★ v3.2: 当前登录用户 UID（数据隔离用）
// ---------------------------------------------------------------------------
let _currentUID = null;

/**
 * 设置当前登录用户 UID（登录成功后调用）
 * @param {string|null} uid - 用户 ID，null 表示未登录（游客）
 */
export function setCurrentUID(uid) {
  _currentUID = uid || null;
  logger.info(`player: setCurrentUID → ${uid || '(guest)'}`);
}

/**
 * 获取当前用户 UID
 * @returns {string|null}
 */
export function getCurrentUID() {
  return _currentUID;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} Track
 * @property {string} song_id
 * @property {string} title
 * @property {string} artist
 * @property {string} [album]
 * @property {number} [duration_ms]
 * @property {string} [url]
 * @property {string} [source]
 */

/**
 * @typedef {'idle'|'fetching'|'playing'|'paused'} PlayerState
 */

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/** @type {Track[]} */
let _queue = [];

/** @type {Track|null} */
let _current = null;

/** ★ v2 台面：上一首历史栈（最多保留 50 首） */
let _history = [];

/** @type {PlayerState} */
let _state = 'idle';

let _startedAt = 0;
let _pausedAt = 0;
let _accumulatedMs = 0;

/** @type {import('child_process').ChildProcess|null} */
let _playerProc = null;

/** @type {Function[]} */
let _listeners = [];

// ---------------------------------------------------------------------------
// Platform player spawner — 全部后台静默，不弹窗
// ---------------------------------------------------------------------------

/**
 * PowerShell 字符串转义（★ v3.10.5: 反引号必须最先转义。
 * 若先转义 " / $，插入的转义反引号会被随后的反引号翻倍步骤再次翻倍，
 * 变成「字面反引号 + 未转义引号」，导致字符串被提前闭合，可被注入任意 PowerShell 代码。）
 * @param {string} str
 * @returns {string}
 */
export function escapePowerShellString(str) {
  return String(str)
    .replace(/`/g, '``')
    .replace(/"/g, '`"')
    .replace(/\$/g, '`$');
}

/**
 * 用 PowerShell MediaPlayer 后台播放（Windows — 零 UI）
 * v3.1: URL 转义 + 错误捕获
 */
function spawnWindows(url) {
  // 转义 URL 中的特殊字符（防止 PowerShell 解析错误/注入）
  const escapedUrl = escapePowerShellString(url);

  // PowerShell 脚本：每行用 ; 分隔避免 .replace(/\n/g) 导致语法错误
  const psScript = [
    `$ErrorActionPreference = 'Stop';`,
    `try {`,
    `  Add-Type -AssemblyName presentationCore;`,
    `  $Player = New-Object System.Windows.Media.MediaPlayer;`,
    `  $Player.Open("${escapedUrl}");`,
    `  $Player.Play();`,
    `  $timeout = 600; $elapsed = 0;`,
    `  while ($elapsed -lt $timeout) {`,
    `    Start-Sleep -Milliseconds 500; $elapsed += 0.5;`,
    `    if ($Player.Position.TotalSeconds -ge $Player.NaturalDuration.TimeSpan.TotalSeconds) { break }`,
    `    if ($Player.Position.TotalSeconds -lt 0) { break }`,
    `  }`,
    `  $Player.Close();`,
    `} catch {`,
    `  Write-Error "PLAYER_ERROR: $_";`,
    `  exit 1;`,
    `}`,
  ].join(' ');  // 单行传给 PowerShell -Command

  logger.debug(`spawnWindows: launching PowerShell player`);
  logger.debug(`spawnWindows: URL preview: ${url.slice(0, 100)}...`);

  const proc = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
    detached: false,
    stdio: ['ignore', 'pipe', 'pipe'],  // ★ 捕获 stderr 以记录错误
    windowsHide: true,
  });

  proc.stderr?.on('data', (data) => {
    const msg = data.toString().trim();
    if (msg) logger.error(`Player stderr: ${msg}`);
  });

  proc.stdout?.on('data', (data) => {
    const msg = data.toString().trim();
    if (msg) logger.debug(`Player stdout: ${msg}`);
  });

  return proc;
}

/**
 * ffplay 后台播放（无窗口，audio only）
 */
function spawnFFplay(url) {
  return spawn('ffplay', ['-nodisp', '-autoexit', '-loglevel', 'quiet', url], {
    detached: false,
    stdio: 'ignore',
  });
}

/**
 * macOS afplay 后台播放
 */
function spawnAfplay(url) {
  return spawn('afplay', [url], {
    detached: false,
    stdio: 'ignore',
  });
}

/**
 * 选择最佳播放方式
 */
function spawnPlayer(url) {
  if (platform() === 'win32') {
    return spawnWindows(url);
  }
  if (platform() === 'darwin') {
    return spawnAfplay(url);
  }
  // Linux: try ffplay
  try {
    return spawnFFplay(url);
  } catch {
    // 最后兜底：mpv
    return spawn('mpv', ['--no-video', '--really-quiet', url], {
      detached: false,
      stdio: 'ignore',
    });
  }
}

// ---------------------------------------------------------------------------
// Queue management
// ---------------------------------------------------------------------------

/**
 * 播放歌曲（清空当前队列并播放新列表）
 * @param {Track|Track[]} tracks
 */
export async function play(tracks) {
  const list = Array.isArray(tracks) ? [...tracks] : [tracks];
  if (list.length === 0) {
    logger.warn('play: empty track list');
    return;
  }

  await stopCurrent();
  _queue = list;
  await advanceQueue();
}

/**
 * 追加到队列末尾
 * @param {Track|Track[]} tracks
 */
export function enqueue(tracks) {
  const list = Array.isArray(tracks) ? tracks : [tracks];
  _queue.push(...list);
  logger.debug(`enqueue: +${list.length}, queue=${_queue.length}`);
  notifyListeners();
}

// ---------------------------------------------------------------------------
// Core playback
// ---------------------------------------------------------------------------

async function advanceQueue() {
  const prev = _current;

  // ★ v3.3: 不再记录上一首结束（plays 表已废弃）
  // ★ v2 台面：记录上一首，供 #btn-prev / 上一首使用
  if (prev) {
    _history.push({ ...prev });
    if (_history.length > 50) _history.shift();
  }

  _current = _queue.shift() || null;

  if (!_current) {
    _state = 'idle';
    _startedAt = 0;
    _accumulatedMs = 0;
    logger.info('advanceQueue: queue exhausted');
    notifyListeners();
    return;
  }

  // 自动获取直链
  if (!_current.url) {
    _state = 'fetching';
    notifyListeners();

    const urlResult = await getBestUrl(_current.song_id);
    if (!urlResult || !urlResult.url) {
      logger.warn(`advanceQueue: no URL — ${_current.title}`);
      await findAndQueueAlternative(_current);
      return advanceQueue();
    }
    _current.url = urlResult.url;
    if (!_current.duration_ms) _current.duration_ms = 240000;
  }

  // === 后台静默播放 ===
  _state = 'playing';
  _startedAt = Date.now();
  _accumulatedMs = 0;

  // ★ v3.1: GUI 模式 → SSE 推送给前端 HTML5 Audio（不再启动系统播放器）
  //          CLI 模式 → 系统播放器（PowerShell/ffplay）
  if (_sseBroadcaster) {
    broadcastPlayCommand(_current.url, _current);
    logger.info(`▶ ${_current.artist} - ${_current.title} [queue:${_queue.length}] (GUI)`);
    notifyListeners();

    // GUI 模式：由前端控制播放生命周期，后端仅追踪状态
    // 不做进程监听，不自动切歌——前端 audio.onended 会回调 /api/player skip
    // ★ v3.3: 不再记录播放历史（plays 表已废弃）
    return;
  }

  // CLI 模式：系统播放器
  _playerProc = spawnPlayer(_current.url);

  logger.info(`▶ ${_current.artist} - ${_current.title} [queue:${_queue.length}]`);

  _playerProc.on('close', (code) => {
    logger.debug(`playerProc exited code=${code}`);
    _playerProc = null;
    if (_queue.length > 0 || _state === 'playing') {
      advanceQueue();
    }
  });

  _playerProc.on('error', (err) => {
    logger.error('playerProc error', { error: err.message });
    _playerProc = null;
    advanceQueue();
  });

  notifyListeners();
}

async function stopCurrent() {
  if (_playerProc) {
    try {
      _playerProc.kill('SIGTERM');
      if (platform() === 'win32' && _playerProc.pid) {
        spawn('taskkill', ['/F', '/T', '/PID', String(_playerProc.pid)], { stdio: 'ignore' });
      }
    } catch { /* ignore */ }
    _playerProc = null;
  }
  // GUI 模式：广播暂停指令给前端
  if (!_playerProc && _sseBroadcaster && _state === 'playing') {
    broadcastPauseCommand();
  }
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

/**
 * ★ v2.4 单曲循环：重播当前曲目（GUI 模式重置位置并重新下发 play-command）
 * @returns {Promise<{success:boolean}>}
 */
export async function replay() {
  if (!_current) return { success: false };
  _state = 'playing';
  _startedAt = Date.now();
  _accumulatedMs = 0;
  if (_sseBroadcaster) {
    // 前端已本地重启播放；这里只重置后端计时并通知状态监听，避免重新加载音频造成延迟
    notifyListeners();
  } else {
    await stopCurrent();
    _playerProc = spawnPlayer(_current.url);
  }
  return { success: true };
}

/**
 * ★ v2 台面：上一首（返回历史栈上一首，并把当前歌曲放回队列队首）
 * @returns {Promise<{success:boolean}>}
 */
export async function previous() {
  if (!_history.length) return { success: false };
  const prevTrack = _history.pop();
  if (_current) _queue.unshift(_current);
  await stopCurrent();
  _current = null;
  delete prevTrack.url; // 重新解析直链，避免过期 URL
  _queue.unshift(prevTrack);
  await advanceQueue();
  return { success: true };
}

/**
 * 跳过当前 → 自动下一首
 */
export async function skip(reason = 'manual') {
  if (!_current) return;
  logger.info(`skip: ⏭ ${_current.title} (${reason})`);
  // ★ v3.10.5: mood_adjust 是系统自动切歌而非用户行为，不计入反馈，
  // 否则会自我喂养 mood_check 的「连续跳过」触发条件（每小时误跳一首）
  if (reason !== 'dislike' && reason !== 'mood_adjust') recordFeedback('skip', reason);
  await stopCurrent();
  _state = 'idle';
  advanceQueue();
}

/**
 * ★ v3.7.0: 记录反馈事件（替代废弃的 plays 表，用于 mood_check 与后续推荐调权）
 */
function recordFeedback(action, reason = null) {
  if (!_current) return;
  try {
    const db = getDB();
    db.prepare(
      `INSERT INTO feedback_events (uid, song_id, title, artist, action, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      _currentUID || null,
      _current.song_id || '',
      _current.title || '',
      _current.artist || '',
      action,
      reason,
      Date.now()
    );
    saveToDisk();
  } catch (e) {
    logger.warn('recordFeedback: failed', { error: e.message });
  }
}

/**
 * 暂停：kill 播放进程 / GUI 广播暂停指令，记录位置
 */
export function pause() {
  if (_state !== 'playing' || !_current) return;
  _pausedAt = Date.now();
  _accumulatedMs += _pausedAt - _startedAt;
  if (_sseBroadcaster) {
    broadcastPauseCommand();
  } else {
    stopCurrent();
  }
  _state = 'paused';
  logger.info('pause: ⏸');
  notifyListeners();
}

/**
 * 恢复：重新获取直链并续播 / GUI 广播恢复指令
 */
export async function resume() {
  if (_state !== 'paused' || !_current) return;
  logger.info('resume: ▶');
  if (_sseBroadcaster) {
    broadcastResumeCommand();
  } else {
    _startedAt = Date.now();
    _playerProc = spawnPlayer(_current.url);
  }
  _state = 'playing';
  notifyListeners();
}

/**
 * 标记喜欢/不喜欢
 * ★ v3.3: 喜欢数据写入 local_likes 表（平台内部），与网易云 ncm_songs 完全隔离
 */
export async function feedback(value) {
  if (!_current) return;
  try {
    const db = getDB();

    if (value === 1) {
      db.prepare(
        `INSERT OR REPLACE INTO local_likes (song_id, title, artist, album, liked_at, uid)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(_current.song_id, _current.title, _current.artist, _current.album || '', Date.now(), _currentUID);
      recordFeedback('like', 'feedback');
      logger.info(`feedback: ❤ added to local_likes — ${_current.title}`);
    } else if (value === -1) {
      db.prepare(`DELETE FROM local_likes WHERE song_id = ? AND uid = ?`).run(_current.song_id, _currentUID);
      recordFeedback('dislike', 'dislike');
    }

    saveToDisk();
  } catch (e) {
    logger.error('feedback: db error', { error: e.message });
  }
  if (value === -1) skip('dislike');
}

// ---------------------------------------------------------------------------
// ★ v3.3: Toggle Like — 切换喜欢状态，不跳歌，数据写入 local_likes
// ---------------------------------------------------------------------------

/**
 * 检查当前歌曲是否已喜欢（查 local_likes 表）
 */
export function isCurrentLiked() {
  if (!_current || !_currentUID) return false;
  try {
    const db = getDB();
    const row = db.prepare(
      "SELECT 1 as ok FROM local_likes WHERE song_id = ? AND uid = ?"
    ).get(_current.song_id, _currentUID);
    return !!row;
  } catch { return false; }
}

/**
 * 切换喜欢状态（toggle），写入 local_likes 表
 * @returns {{ liked: boolean }}
 */
export function toggleLike() {
  if (!_current) return { liked: false };
  if (!_currentUID) return { liked: false };
  try {
    const db = getDB();
    const currentlyLiked = isCurrentLiked();

    if (currentlyLiked) {
      // 取消喜欢
      db.prepare(`DELETE FROM local_likes WHERE song_id = ? AND uid = ?`).run(_current.song_id, _currentUID);
      saveToDisk();
      logger.info(`toggleLike: 💔 removed from local_likes — ${_current.title}`);
      return { liked: false };
    } else {
      // 添加喜欢
      db.prepare(
        `INSERT OR REPLACE INTO local_likes (song_id, title, artist, album, liked_at, uid)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(_current.song_id, _current.title, _current.artist, _current.album || '', Date.now(), _currentUID);
      saveToDisk();
      recordFeedback('like', 'toggle_like');
      logger.info(`toggleLike: ❤ added to local_likes — ${_current.title}`);
      return { liked: true };
    }
  } catch (e) {
    logger.error('toggleLike: db error', { error: e.message });
    return { liked: false };
  }
}

/**
 * ★ v3.8.4: 卡片直接喜欢/取消喜欢（不需要先播放）
 * @param {{song_id?: string, title?: string, artist?: string, album?: string}} track
 * @returns {{liked: boolean, error?: string}}
 */
export function toggleLocalLike(track) {
  if (!_currentUID) return { liked: false, error: 'not_logged_in' };
  if (!track) return { liked: false, error: 'missing_track' };
  const songId = String(track.song_id || `${track.artist || ''}-${track.title || ''}`).trim();
  if (!songId) return { liked: false, error: 'missing_song' };
  try {
    const db = getDB();
    const existing = db.prepare(
      'SELECT 1 as ok FROM local_likes WHERE song_id = ? AND uid = ?'
    ).get(songId, _currentUID);

    if (existing) {
      db.prepare('DELETE FROM local_likes WHERE song_id = ? AND uid = ?').run(songId, _currentUID);
      saveToDisk();
      logger.info(`toggleLocalLike: 💔 removed — ${track.title || songId}`);
      return { liked: false };
    }

    db.prepare(
      `INSERT OR REPLACE INTO local_likes (song_id, title, artist, album, liked_at, uid)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(songId, track.title || '', track.artist || '', track.album || '', Date.now(), _currentUID);
    db.prepare(
      `INSERT INTO feedback_events (uid, song_id, title, artist, action, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(_currentUID, songId, track.title || '', track.artist || '', 'like', 'card_like', Date.now());
    saveToDisk();
    logger.info(`toggleLocalLike: ❤ added — ${track.title || songId}`);
    return { liked: true };
  } catch (e) {
    logger.error('toggleLocalLike: db error', { error: e.message });
    return { liked: false, error: e.message };
  }
}

// ---------------------------------------------------------------------------
// TTS playback — 独立于音乐队列，不记录播放历史
// ---------------------------------------------------------------------------

/**
 * 播放 TTS 语音（mp3 本地文件）
 * 不污染音乐队列，播完自动退出。
 *
 * @param {string} filePath - 本地 mp3 文件路径
 * @returns {Promise<void>}
 */
export function playTTS(filePath) {
  return new Promise((resolve) => {
    const proc = spawnPlayer(filePath);
    if (!proc) { resolve(); return; }

    proc.on('close', () => resolve());
    proc.on('error', () => resolve());
    // 最长 30s 超时
    setTimeout(() => {
      try { proc.kill(); } catch {}
      resolve();
    }, 30000);
  });
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export function getStatus() {
  let position = _accumulatedMs;
  if (_state === 'playing' && _startedAt > 0) {
    position += Date.now() - _startedAt;
  }
  return {
    state: _state,
    current: _current,
    queue_length: _queue.length,
    position_ms: position,
    isLiked: isCurrentLiked(),
  };
}

// ★ v3.3: 获取平台内喜欢列表（从 local_likes 表）
export function getLocalLikes(limit = 500) {
  if (!_currentUID) return [];
  try {
    const db = getDB();
    return db.prepare(
      `SELECT song_id, title, artist, album, liked_at FROM local_likes WHERE uid = ? ORDER BY liked_at DESC LIMIT ?`
    ).all(_currentUID, limit);
  } catch {
    return [];
  }
}

// ★ v3.3: 获取平台内喜欢歌曲数量
export function getLocalLikesCount() {
  if (!_currentUID) return 0;
  try {
    const db = getDB();
    const row = db.prepare('SELECT COUNT(*) as cnt FROM local_likes WHERE uid = ?').get(_currentUID);
    return row?.cnt || 0;
  } catch {
    return 0;
  }
}

// ---------------------------------------------------------------------------
// Listeners
// ---------------------------------------------------------------------------

export function onStateChange(fn) {
  _listeners.push(fn);
}

function notifyListeners() {
  const status = getStatus();
  for (const fn of _listeners) {
    try { fn(status); } catch { /* ignore */ }
  }
}

// ---------------------------------------------------------------------------
// v3.1: NCM 缓存加载到播放队列
// ---------------------------------------------------------------------------

/**
 * 从本地 ncm_songs 缓存加载歌曲到播放队列
 * ★ v3.3: 仅从 source='liked' 加载（网易云"我喜欢的音乐"）
 * @param {{ limit?: number, shuffle?: boolean }} options
 * @returns {Track[]} 实际入队的歌曲列表
 */
export function loadNCMToQueue(options = {}) {
  const { limit = 100, shuffle = true } = options;

  if (!_currentUID) {
    logger.warn('loadNCMToQueue: no uid (guest mode), refusing to load');
    return [];
  }

  try {
    const db = getDB();

    // ★ v3.3: 仅从网易云 ncm_songs (source='liked') 加载
    const allRows = db.prepare(
      `SELECT song_id, title, artist, album, source FROM ncm_songs WHERE uid = ? AND source = 'liked' ORDER BY added_at DESC LIMIT ?`
    ).all(_currentUID, limit);

    if (allRows.length === 0) {
      logger.warn('loadNCMToQueue: no songs in cache');
      return [];
    }

    // 去重
    const seen = new Set();
    const unique = [];
    for (const s of allRows) {
      if (seen.has(s.song_id)) continue;
      seen.add(s.song_id);
      unique.push(s);
    }

    // 打乱
    if (shuffle) {
      for (let i = unique.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [unique[i], unique[j]] = [unique[j], unique[i]];
      }
    }

    const tracks = unique.slice(0, limit).map(s => ({
      song_id: s.song_id,
      title: s.title,
      artist: s.artist,
      album: s.album,
      source: s.source,
    }));

    // 入队
    enqueue(tracks);
    logger.info(`loadNCMToQueue: loaded ${tracks.length} tracks from cache`);

    // 如果当前空闲，开始播放
    if (_state === 'idle') {
      advanceQueue();
    }

    return tracks;
  } catch (e) {
    logger.error('loadNCMToQueue: failed', { error: e.message });
    return [];
  }
}

/**
 * 获取当前播放队列快照
 * @returns {{ current: Track|null, queue: Track[], state: PlayerState }}
 */
export function getQueue() {
  return {
    current: _current,
    queue: [..._queue],
    state: _state,
  };
}

/**
 * 通过 SSE 广播播放指令给 GUI 前端（用于 HTML5 Audio 播放）
 */
let _sseBroadcaster = null;

export function setSSEBroadcaster(fn) {
  _sseBroadcaster = fn;
}

function broadcastPlayCommand(url, track) {
  if (_sseBroadcaster) {
    try {
      _sseBroadcaster('play-command', {
        action: 'play',
        url,
        track: {
          song_id: track.song_id,
          title: track.title,
          artist: track.artist,
          album: track.album,
          duration_ms: track.duration_ms,
        },
      });
    } catch { /* ignore */ }
  }
}

export function broadcastPauseCommand() {
  if (_sseBroadcaster) {
    try { _sseBroadcaster('play-command', { action: 'pause' }); } catch {}
  }
}

export function broadcastResumeCommand() {
  if (_sseBroadcaster) {
    try { _sseBroadcaster('play-command', { action: 'resume' }); } catch {}
  }
}

async function findAndQueueAlternative(failed) {
  try {
    const similar = await getSimilarSongs(failed.song_id);
    if (similar.length > 0) {
      _queue.unshift(similar[0]);
    }
  } catch { /* ignore */ }
}
