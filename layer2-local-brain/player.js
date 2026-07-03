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
 * 用 PowerShell MediaPlayer 后台播放（Windows — 零 UI）
 * v3.1: URL 转义 + 错误捕获
 */
function spawnWindows(url) {
  // 转义 URL 中的特殊字符（防止 PowerShell 解析错误）
  const escapedUrl = url.replace(/"/g, '`"').replace(/\$/g, '`$').replace(/`/g, '``');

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

  // 记录上一首结束
  if (prev && _startedAt > 0) {
    recordEndPlay(prev, _state === 'idle' ? 'end' : 'segue');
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
    recordPlay(_current);
    notifyListeners();

    // GUI 模式：由前端控制播放生命周期，后端仅追踪状态
    // 不做进程监听，不自动切歌——前端 audio.onended 会回调 /api/player skip
    return;
  }

  // CLI 模式：系统播放器
  _playerProc = spawnPlayer(_current.url);

  logger.info(`▶ ${_current.artist} - ${_current.title} [queue:${_queue.length}]`);

  _playerProc.on('close', (code) => {
    logger.debug(`playerProc exited code=${code}`);
    if (_state === 'playing' && _current) {
      recordEndPlay(_current, 'end');
    }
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

  recordPlay(_current);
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
 * 跳过当前 → 自动下一首
 */
export async function skip(reason = 'manual') {
  if (!_current) return;
  logger.info(`skip: ⏭ ${_current.title} (${reason})`);
  await stopCurrent();
  _state = 'idle';
  advanceQueue();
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
 */
export async function feedback(value) {
  if (!_current) return;
  try {
    const db = getDB();
    // 更新 plays 表
    db.prepare(`UPDATE plays SET user_liked = ? WHERE song_id = ? AND ended_at IS NULL`)
      .run(value, _current.song_id);

    // ★ 同步写入 ncm_songs 表（让"我喜欢"列表可见）
    if (value === 1) {
      db.prepare(
        `INSERT OR REPLACE INTO ncm_songs (song_id, title, artist, album, source, added_at)
         VALUES (?, ?, ?, ?, 'liked', ?)`
      ).run(_current.song_id, _current.title, _current.artist, _current.album || '', Date.now());
      logger.info(`feedback: ❤ added to liked — ${_current.title}`);
    } else if (value === -1) {
      // 不喜欢时从"喜欢"列表中移除
      db.prepare(`DELETE FROM ncm_songs WHERE song_id = ? AND source = 'liked'`).run(_current.song_id);
    }

    saveToDisk();
  } catch (e) {
    logger.error('feedback: db error', { error: e.message });
  }
  if (value === -1) skip('dislike');
}

// ---------------------------------------------------------------------------
// TTS playback — 独立于音乐队列，不记录 plays
// ---------------------------------------------------------------------------

/**
 * 播放 TTS 语音（mp3 本地文件）
 * 不污染音乐队列，不写入 plays 表，播完自动退出。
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

/**
 * 检查是否正在播放 TTS
 */
export function isSpeaking() {
  return !!_ttsSpeaking;
}

let _ttsSpeaking = false;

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
  };
}

export function getHistory(limit = 20) {
  try {
    const db = getDB();
    return db.prepare(`SELECT * FROM plays ORDER BY started_at DESC LIMIT ?`).all(limit);
  } catch {
    return [];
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
 * @param {{ sources?: string[], limit?: number, shuffle?: boolean }} options
 * @returns {Track[]} 实际入队的歌曲列表
 */
export function loadNCMToQueue(options = {}) {
  const { sources = ['liked', 'history'], limit = 100, shuffle = true } = options;

  try {
    const db = getDB();

    let allRows = [];
    for (const source of sources) {
      let sql = 'SELECT song_id, title, artist, album, source FROM ncm_songs';
      if (source === 'liked') {
        sql += " WHERE source = 'liked'";
      } else if (source === 'history') {
        sql += " WHERE source = 'history'";
      } else if (source === 'playlists') {
        sql += " WHERE source LIKE 'playlist:%'";
      }
      sql += ' ORDER BY added_at DESC LIMIT ?';
      const rows = db.prepare(sql).all(limit);
      allRows.push(...rows);
    }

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

function recordPlay(track) {
  try {
    const db = getDB();
    db.prepare(
      `INSERT INTO plays (song_id, title, artist, album, duration_ms, source, started_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(track.song_id, track.title, track.artist, track.album || null,
          track.duration_ms || null, track.source || 'user_command', Date.now());
    saveToDisk();
  } catch { /* ignore */ }
}

function recordEndPlay(track, reason) {
  try {
    const db = getDB();
    db.prepare(
      `UPDATE plays SET ended_at = ?, skip_reason = ? WHERE song_id = ? AND ended_at IS NULL`
    ).run(Date.now(), reason, track.song_id);
    saveToDisk();
  } catch { /* ignore */ }
}
