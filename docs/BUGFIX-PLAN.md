# DeepAudio v3.1 问题修复与功能增强实施方案

> 版本: v1.0  
> 日期: 2026-07-01  
> 基于: DeepAudio v3.0 代码审计 + 用户实际交互反馈  
> 目标: 修复 6 项核心问题，实现从数据拉取→蒸馏→推荐→播放→语音的完整闭环

---

## 目录

1. [问题总览](#1-问题总览)
2. [问题一：网易云数据未本地缓存，重复登录需重新拉取](#2-问题一)
3. [问题二：蒸馏显示 0 首歌曲，需传输用户歌曲数据列表](#3-问题二)
4. [问题三：播放器无法使用，未导入网易云播放数据](#4-问题三)
5. [问题四：LLM 推荐的音乐无法播放](#5-问题四)
6. [问题五：DeepSeek 端到端 LLM 推荐未真正实现](#6-问题五)
7. [问题六：语音调度与播放未实现](#7-问题六)
8. [整体架构优化：本地存储与播放器联动设计](#8-整体架构优化)
9. [推荐算法与交互匹配优化策略](#9-推荐算法与交互匹配优化策略)
10. [开发排期与里程碑](#10-开发排期与里程碑)

---

## 1. 问题总览

| # | 问题描述 | 严重级别 | 影响范围 | 根因分类 |
|---|---------|---------|---------|---------|
| 1 | 每次重新登录需重新拉取网易云数据 | **P0 高** | 用户体验 | 缺少本地缓存与增量同步机制 |
| 2 | 蒸馏展示 0 首歌曲，用户看不到自己的歌曲数据 | **P0 高** | 核心功能 | 数据拉取链路断裂 + 前端未渲染歌曲列表 |
| 3 | 播放器无法使用，未导入网易云播放数据 | **P0 高** | 核心功能 | 播放器实现缺陷 + 缺少本地音频缓存 |
| 4 | LLM 推荐歌曲无法实际播放 | **P0 高** | 核心功能 | 歌曲 ID 虚实映射缺失 + URL 获取容错不足 |
| 5 | DeepSeek LLM 推荐未实现真正的"为何推荐" | **P1 中** | 智能化程度 | LLM 调用链路不完整 + 上下文拼装不充分 |
| 6 | 语音调度与播放未实现 | **P1 中** | 功能完整性 | TTS 方案不健壮 + 调度逻辑过于简单 |

---

## 2. 问题一：网易云数据未本地缓存

### 2.1 现象描述

用户每次扫码登录后，都需要手动执行 `ncm:sync` 才能拉取数据。关闭应用再打开后，之前的同步数据虽然写入了 `ncm_songs` 表，但启动时不会自动判断是否需要增量同步，也不会展示已有的本地缓存数据。

### 2.2 排查思路与根因定位

**代码追踪路径**：

```
bin/deepaudio.js → initNCM() → checkCookie()
                                  ↓ (仅检查 cookie 是否有效)
                             返回 { loggedIn: true }
                                  ↓
                             启动 REPL，不自动触发 syncAll()
```

```
layer1-external/ncm/user-data.js → syncAll()
  ├─ fetchLikedSongs()   → likelist API (无本地缓存检查)
  ├─ fetchPlaylists()    → user_playlist + playlist_detail API
  └─ fetchHistory()      → user_record API
      ↓
  全部 API 请求完成后 → writeSongsToDB() (INSERT OR REPLACE)
      ↓
  无增量判断逻辑，每次全量拉取
```

**根因**：

1. **启动时不会自动同步**：`bin/deepaudio.js` 中 `initNCM()` 成功后只记录日志，不触发 `syncAll()`。同样，桌面 GUI 的 `electron/main.js` 中 `initBackend()` 也没有触发自动同步。

2. **无增量同步机制**：`user-data.js` 的 `syncAll()` 每次都是全量 API 请求，没有检查本地 `ncm_songs` 表中已有数据的时间戳或数量，无法实现"有缓存就用缓存，没有就拉取"。

3. **前端无缓存状态感知**：GUI 的 `renderer.js` 在登录成功后调用 `syncData()`，但该函数总是发起全量同步请求，不检查后端是否已有缓存数据。

### 2.3 修复方案

#### 2.3.1 新增：本地缓存优先 + 增量同步机制

**新建文件** `layer1-external/ncm/sync-manager.js`：

```javascript
/**
 * 网易云数据同步管理器
 * 
 * 核心逻辑：
 * 1. 首次同步 → 全量拉取
 * 2. 后续启动 → 检查本地缓存时间戳
 *    - 24h 内同步过 → 直接使用缓存
 *    - 超过 24h → 增量拉取（仅拉新增/变化的）
 * 3. 提供 getCachedSongs() 直接读取本地 ncm_songs 表
 */

// 伪代码结构：
export async function smartSync(options = {}) {
  const { force = false } = options;
  
  // Step 1: 检查上次同步时间
  const lastSync = getLastSyncTime();
  const cacheAge = Date.now() - lastSync;
  
  // Step 2: 24h 内有缓存 → 直接返回缓存数据
  if (!force && cacheAge < 24 * 60 * 60 * 1000) {
    const cached = getCachedSongs();
    if (cached.length > 0) {
      return { fromCache: true, songs: cached, ... };
    }
  }
  
  // Step 3: 超过 24h → 增量拉取
  if (!force && cacheAge >= 24 * 60 * 60 * 1000) {
    // 仅拉取最近变化的歌单和新增历史
    return await incrementalSync();
  }
  
  // Step 4: 强制/首次 → 全量拉取
  return await fullSync();
}

export function getCachedSongs(filters = {}) {
  const db = getDB();
  let sql = 'SELECT * FROM ncm_songs WHERE 1=1';
  if (filters.source) sql += ` AND source = '${filters.source}'`;
  if (filters.limit) sql += ` LIMIT ${filters.limit}`;
  return db.prepare(sql).all();
}
```

#### 2.3.2 改造启动流程：登录成功后自动触发智能同步

**修改文件** `bin/deepaudio.js`（CLI 入口）：

```diff
- logger.info(`NCM: logged in as ${status.nickname || 'user'}`);
+ logger.info(`NCM: logged in as ${status.nickname || 'user'}`);
+ // 自动触发智能同步（有缓存就用缓存）
+ try {
+   const { smartSync } = await import('../layer1-external/ncm/sync-manager.js');
+   const syncResult = await smartSync({ force: false });
+   logger.info(`Auto sync: ${syncResult.fromCache ? 'from cache' : 'fresh'} — ${syncResult.totalSongs} songs`);
+ } catch (e) {
+   logger.warn('Auto sync skipped', { error: e.message });
+ }
```

**修改文件** `electron/main.js`（桌面 GUI 入口）：

```diff
  async function initBackend() {
    // ... existing code ...
+   
+   // 自动触发智能同步
+   try {
+     const cookie = await loadCookie();
+     if (cookie) {
+       const { smartSync } = await import('../layer1-external/ncm/sync-manager.js');
+       const result = await smartSync({ force: false });
+       logger.info(`Auto sync: ${result.fromCache ? 'from cache' : 'fresh'} — ${result.totalSongs} songs`);
+     }
+   } catch (e) {
+     logger.warn('Auto sync skipped', { error: e.message });
+   }
  }
```

#### 2.3.3 新增 API：`GET /api/cached-songs`（前端读取缓存歌曲列表）

**修改文件** `electron/main.js`：

```javascript
// 新增端点：获取本地缓存的歌曲列表（不触发 API 请求）
if (path === '/api/cached-songs') {
  const { getCachedSongs } = await import('../layer1-external/ncm/sync-manager.js');
  const limit = parseInt(url.searchParams.get('limit') || '500');
  const source = url.searchParams.get('source') || '';
  return json(res, { success: true, songs: getCachedSongs({ limit, source }) });
}
```

#### 2.3.4 前端缓存状态展示

**修改文件** `electron/renderer/renderer.js`：

```javascript
// 登录成功后，先检查是否有缓存数据
async function checkCachedData() {
  try {
    const r = await api('/api/cached-songs?limit=1');
    if (r.success && r.songs.length > 0) {
      addChat('info', `📦 本地缓存可用 (${r.songs.length}+ 首)`);
      return true;
    }
    return false;
  } catch { return false; }
}
```

---

## 3. 问题二：蒸馏显示 0 首歌曲

### 3.1 现象描述

GUI 界面上蒸馏画像显示 `total_songs: 0`，用户看不到自己的歌曲数据列表。

### 3.2 排查思路与根因定位

**代码追踪路径**：

```
前端 syncData() → POST /api/sync → syncAll()
  ├─ fetchLikedSongs()   → 失败/返回空? (cookie 问题? 接口问题?)
  ├─ fetchPlaylists()    → 失败/返回空?
  └─ fetchHistory()      → 失败/返回空?
      ↓
  distill(db) → SELECT COUNT(*) FROM ncm_songs → 0
      ↓
  taste-profile.json → total_songs: 0
```

**根因分析**：

1. **`fetchLikedSongs()` 依赖 `getCurrentUserId()`**：该函数尝试多种方式获取 UID，但最终可能返回空字符串，导致 `likelist({ uid: '' })` 调用失败。

2. **`fetchPlaylists()` 过滤条件过于严格**：`!p.subscribed && p.userId === parseInt(uid)` —— 当 UID 获取失败时，`parseInt('')` 返回 `NaN`，导致所有歌单被过滤掉。

3. **歌单歌曲拉取不完整**：使用 `playlist_detail` 接口获取歌单歌曲，但该接口可能有分页限制（默认返回前 1000 首），大型歌单会丢失数据。Mineradio 文档推荐使用 `playlist/track/all` 接口。

4. **前端无歌曲列表展示**：蒸馏画像只展示统计摘要，前端从未渲染实际的歌曲数据列表，用户看不到自己有哪些歌。

### 3.3 修复方案

#### 3.3.1 修复 UID 获取逻辑

**修改文件** `layer1-external/ncm/user-data.js`：

```diff
  async function getCurrentUserId(cookie) {
-   // 尝试从 cookie 中解析 MUSIC_U
-   const match = cookie.match(/MUSIC_U\s*=\s*([^;]+)/);
-   if (match) { /* MUSIC_U 不是 UID，需调接口 */ }
-   
-   try {
-     const { user_account } = await import('./loader.js');
-     const res = await user_account({ cookie });
-     if (res?.body?.code === 200 && res?.body?.account?.id) {
-       return String(res.body.account.id);
-     }
-   } catch { /* fall through */ }
-   
-   // 最后兜底：用 profile 接口
-   try {
-     const { user_detail } = await import('./loader.js');
-     const res = await user_detail({ uid: '', cookie });
-   } catch { /* ignore */ }
-   
-   logger.warn('getCurrentUserId: unable to determine UID, using empty string');
-   return '';
+   // 方案1：调用 /user/account 获取完整账号信息（最可靠）
+   try {
+     const { user_account } = await import('./loader.js');
+     const res = await user_account({ cookie });
+     if (res?.body?.code === 200) {
+       const id = res.body.account?.id || res.body.profile?.userId;
+       if (id) {
+         logger.debug(`getCurrentUserId: resolved UID=${id} via user_account`);
+         return String(id);
+       }
+     }
+   } catch (e) {
+     logger.warn('getCurrentUserId: user_account failed', { error: e.message });
+   }
+   
+   // 方案2：调用 /login/status 获取（需要有效 cookie）
+   try {
+     const { login_status } = await import('./loader.js');
+     const res = await login_status({ cookie });
+     if (res?.body?.code === 200 && res.body.data?.account?.id) {
+       const id = res.body.data.account.id;
+       logger.debug(`getCurrentUserId: resolved UID=${id} via login_status`);
+       return String(id);
+     }
+   } catch (e) {
+     logger.warn('getCurrentUserId: login_status failed', { error: e.message });
+   }
+   
+   throw new Error('Cannot determine user ID — please re-login');
  }
```

#### 3.3.2 改用 `playlist/track/all` 拉取歌单全量歌曲

**修改文件** `layer1-external/ncm/user-data.js` → `fetchPlaylists()`：

```diff
- // 3) 逐个拉取歌单详细曲目
- for (const pl of myPlaylists) {
-   const plDetail = await playlist_detail({ id: pl.id, cookie });
-   const tracks = (plDetail?.body?.playlist?.tracks || [])...

+ // 3) 使用 playlist/track/all 接口拉取全量曲目（支持分页）
+ const { playlist_track_all } = await import('./loader.js');
+ for (const pl of myPlaylists) {
+   // 分页拉取全部歌曲（每页 500 首）
+   let allTracks = [];
+   let offset = 0;
+   const pageSize = 500;
+   while (true) {
+     const trackRes = await playlist_track_all({
+       id: pl.id,
+       cookie,
+       limit: pageSize,
+       offset,
+     });
+     const page = trackRes?.body?.songs || [];
+     allTracks.push(...page);
+     if (page.length < pageSize) break;
+     offset += pageSize;
+   }
+   // ... map to SongRecord
+ }
```

**同时在 `loader.js` 中新增导出**：

```diff
  export const {
    // 歌单
    playlist_detail,
    playlist_create,
    playlist_tracks,
+   playlist_track_all,   // ★ 新增
    // ...
  } = api;
```

#### 3.3.3 新增：歌曲列表 API + 前端渲染

**修改文件** `electron/main.js`：

```javascript
// ★ 新增：获取用户歌曲数据列表（支持分页/筛选/排序）
if (path === '/api/songs') {
  const source = url.searchParams.get('source') || '';    // liked/history/playlist:xxx
  const page = parseInt(url.searchParams.get('page') || '1');
  const limit = parseInt(url.searchParams.get('limit') || '50');
  const offset = (page - 1) * limit;
  
  let sql = 'SELECT * FROM ncm_songs';
  const params = [];
  if (source) {
    if (source === 'liked') {
      sql += " WHERE source = 'liked'";
    } else if (source === 'history') {
      sql += " WHERE source = 'history'";
    } else if (source.startsWith('playlist:')) {
      sql += ' WHERE source = ?';
      params.push(source);
    }
  }
  sql += ' ORDER BY added_at DESC LIMIT ? OFFSET ?';
  params.push(limit, offset);
  
  const db = getDB();
  const songs = db.prepare(sql).all(...params);
  const total = db.prepare('SELECT COUNT(*) as cnt FROM ncm_songs' + (source ? ' WHERE source = ?' : '')).get(...(source ? [source] : []) );
  
  return json(res, { 
    success: true, 
    songs,
    pagination: { page, limit, total: total?.cnt || 0, totalPages: Math.ceil((total?.cnt || 0) / limit) }
  });
}
```

**修改文件** `electron/renderer/renderer.js` + `index.html`：

新增歌曲列表面板（在 Chat Section 下方），展示用户的歌曲数据：

```html
<!-- 歌曲列表区域 -->
<section class="songs-section" id="songs-section">
  <div class="songs-header">
    <span class="songs-title">📋 我的歌曲库</span>
    <select id="song-filter">
      <option value="">全部</option>
      <option value="liked">❤ 喜欢</option>
      <option value="history">🕐 听歌历史</option>
    </select>
  </div>
  <div class="songs-list" id="songs-list"></div>
</section>
```

#### 3.3.4 修复蒸馏前自动触发同步

**修改文件** `layer1-external/ncm/user-data.js` → `syncAll()`：

```diff
  export async function syncAll() {
+   // 确保 cookie 有效
+   const cookie = await getCookie();
+   if (!cookie) throw new Error('Not logged in');
    
    // ... existing sync logic ...
    
    // ★ 蒸馏前先验证 ncm_songs 表有数据
+   const songCount = db.prepare('SELECT COUNT(*) as cnt FROM ncm_songs').get();
+   if (songCount.cnt === 0) {
+     logger.warn('syncAll: no songs synced, skipping distillation');
+     return result;
+   }
    
    // 触发蒸馏
    const { distill } = await import('../distiller/engine.js');
    await distill(db);
  }
```

---

## 4. 问题三：播放器无法使用

### 4.1 现象描述

点击播放后没有声音输出，播放器状态显示异常。同时用户的网易云播放数据没有导入到本地。

### 4.2 排查思路与根因定位

**代码追踪路径**：

```
player.play(tracks)
  → _queue = tracks
  → advanceQueue()
    → getBestUrl(song_id) → song_url_v1 API
      → 返回 { url, br, type } 或 null
    → spawnPlayer(url)
      → Windows: spawnWindows(url) → PowerShell MediaPlayer
```

**根因分析**：

1. **PowerShell MediaPlayer 兼容性问题**：
   - `System.Windows.Media.MediaPlayer` 在某些 Windows 版本上可能不可用或行为不同
   - PowerShell 脚本中的 URL 可能包含特殊字符导致脚本执行失败
   - `windowsHide: true` + `stdio: 'ignore'` 导致所有错误信息被丢弃，无法排查

2. **音频 URL 时效性问题**：
   - 网易云返回的音频 URL 通常有签名和时效性（几分钟到几十分钟不等）
   - 获取 URL 后如果未立即播放，链接可能已失效
   - `song_url_v1` 返回的 URL 格式可能是带签名的临时链接

3. **播放状态跟踪不准确**：
   - PowerShell 进程退出检测依赖 `proc.on('close')`，但实际播放可能在进程退出前就结束了
   - 无法获取真实的播放进度

4. **网易云播放数据未导入**：
   - 播放数据仅记录用户通过 DeepAudio 播放的歌曲到 `plays` 表
   - 没有从网易云拉取用户的历史播放记录并注入播放队列

### 4.3 修复方案

#### 4.3.1 播放器重构：多引擎降级 + 错误日志

**修改文件** `layer2-local-brain/player.js`：

```javascript
/**
 * 播放器引擎优先级：
 * 1. HTML5 Audio (桌面 GUI 前端播放) — 推荐 ★
 * 2. PowerShell MediaPlayer (Windows 后台)
 * 3. ffplay (跨平台)
 */

// ★ 新增：通过 SSE 推送播放指令给前端
function playViaGUI(url, track) {
  broadcastSSE('play-command', {
    action: 'play',
    url: url,
    track: { song_id: track.song_id, title: track.title, artist: track.artist }
  });
  // 前端收到后使用 HTML5 Audio 播放
}

// 改造 spawnPlayer：增加详细错误日志
function spawnPlayer(url) {
  logger.info(`spawnPlayer: attempting to play`, { url_preview: url.slice(0, 80) });
  
  if (platform() === 'win32') {
    return spawnWindowsWithLogging(url);
  }
  // ... other platforms
}

function spawnWindowsWithLogging(url) {
  // 转义 URL 中的特殊字符
  const escapedUrl = url.replace(/"/g, '`"').replace(/\$/g, '`$');
  
  const psScript = `
    $errorActionPreference = 'Stop'
    try {
      Add-Type -AssemblyName presentationCore
      $Player = New-Object System.Windows.Media.MediaPlayer
      $Player.Open("${escapedUrl}")
      $Player.Play()
      # 等待播放结束或超时（最长 10 分钟）
      $timeout = 600
      $elapsed = 0
      while ($elapsed -lt $timeout -and $Player.Position.TotalSeconds -lt $Player.NaturalDuration.TimeSpan.TotalSeconds) {
        Start-Sleep -Milliseconds 500
        $elapsed += 0.5
      }
      $Player.Close()
    } catch {
      Write-Error "PLAYER_ERROR: $_"
      exit 1
    }
  `;
  
  const proc = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
    stdio: ['ignore', 'pipe', 'pipe'],  // ★ 改为 pipe 以捕获错误
    windowsHide: true,
  });
  
  proc.stderr.on('data', (data) => {
    logger.error(`Player stderr: ${data.toString()}`);
  });
  
  return proc;
}
```

#### 4.3.2 前端 HTML5 Audio 播放器（GUI 模式主方案）

**修改文件** `electron/renderer/renderer.js`：

```javascript
// ★ 新增：HTML5 Audio 播放器（GUI 模式主要播放方案）
let audioPlayer = new Audio();
audioPlayer.preload = 'auto';

// 监听 SSE 播放指令
sse.addEventListener('play-command', (e) => {
  const { action, url, track } = JSON.parse(e.data);
  if (action === 'play' && url) {
    audioPlayer.src = url;
    audioPlayer.play().then(() => {
      addChat('song', `▶ ${track.artist} - ${track.title}`);
    }).catch(err => {
      console.error('Audio playback failed:', err);
      addChat('info', '⚠ 播放失败，尝试备用引擎...');
      // 通知后端使用备用播放器
      api('/api/player', { action: 'play-fallback', payload: track });
    });
  }
});

// 同步播放进度到后端
audioPlayer.addEventListener('timeupdate', () => {
  if (audioPlayer.duration) {
    currentStatus.position_ms = audioPlayer.currentTime * 1000;
    currentStatus.current.duration_ms = audioPlayer.duration * 1000;
  }
});

audioPlayer.addEventListener('ended', () => {
  api('/api/player', { action: 'skip', payload: { reason: 'track_end' } });
});
```

#### 4.3.3 导入网易云播放数据

**新建：网易云播放历史导入到播放队列**

**修改文件** `layer1-external/ncm/user-data.js` or `layer2-local-brain/player.js`：

```javascript
/**
 * 从本地缓存中加载网易云歌曲到播放队列
 * 按用户偏好排序（喜欢 > 歌单 > 历史）
 */
export function loadNCMToQueue(options = {}) {
  const db = getDB();
  const { limit = 100, sources = ['liked', 'history'] } = options;
  
  let songs = [];
  for (const source of sources) {
    const rows = db.prepare(
      `SELECT song_id, title, artist, album, source FROM ncm_songs 
       WHERE source = ? OR source LIKE ?
       ORDER BY added_at DESC LIMIT ?`
    ).all(source, source === 'liked' ? 'liked' : `playlist:%`, limit);
    songs.push(...rows);
  }
  
  // 去重并转换为 Track 格式
  const seen = new Set();
  const tracks = [];
  for (const s of songs) {
    if (seen.has(s.song_id)) continue;
    seen.add(s.song_id);
    tracks.push({
      song_id: s.song_id,
      title: s.title,
      artist: s.artist,
      album: s.album,
      source: s.source,
    });
  }
  
  // 打乱顺序，增加随机性
  shuffleArray(tracks);
  return tracks.slice(0, limit);
}

function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}
```

---

## 5. 问题四：LLM 推荐的音乐无法播放

### 5.1 现象描述

用户与 DeepAudio 对话后，AI 推荐了歌曲，但点击或自动播放时没有声音。

### 5.2 排查思路与根因定位

**代码追踪路径**：

```
GUI: POST /api/nl {text: "来点Lo-Fi"}
  → callLLM({userInput})
    → DeepSeek 返回 {say, play: [{song_id, title, artist}]}
  → for each s in decision.play:
      getBestUrl(s.song_id) → song_url_v1 API
        → 如果 song_id 是 LLM 幻觉生成的假 ID → 返回 null
        → 如果是真 ID 但无版权 → 返回 null
      → 都失败时：search(q, 1) 按歌名+艺人搜索
        → 如果搜索也失败 → 无歌曲可播
```

**根因分析**：

1. **LLM 幻觉 ID 问题**：DeepSeek 可能编造不存在的 `song_id`。当前代码已有 `isSongIdValid()` 检查（`netease.js` line 96-99），但只检查纯数字格式，不验证 ID 是否真实存在。

2. **URL 获取失败链路不健壮**：
   - `getBestUrl()` 尝试三种音质，但都失败后返回 null
   - 搜索降级 (`search(q, 1)`) 只取第一个结果，可能不是用户想要的那首
   - GUI 端 NL 处理（`electron/main.js` line 552-581）与 CLI 端（`repl.js`）逻辑重复且不一致

3. **播放指令传递断裂**：后端的 `player.play()` 通过系统进程播放，但前端 GUI 无法感知播放状态变化，也无法在自己的 Audio 上下文中播放。

### 5.3 修复方案

#### 5.3.1 LLM 推荐歌曲的虚实映射三层降级策略

**修改文件** `layer2-local-brain/deepseek.js`：

```javascript
/**
 * LLM 推荐 → 真实可播放歌曲的映射层
 * 
 * 三层降级策略：
 * 1. 精确匹配：song_id 真实有效 → 直接获取 URL
 * 2. 模糊搜索：song_id 无效 → 用 title + artist 搜索网易云
 * 3. 偏好推荐：搜索也失败 → 基于蒸馏画像搜索相似歌曲
 */
async function resolvePlayableTracks(llmPlayList, tasteProfile) {
  const tracks = [];
  const { getBestUrl, search } = await import('../layer1-external/music/netease.js');
  const { getSongDetail } = await import('../layer1-external/music/netease.js');
  
  for (const s of llmPlayList) {
    let resolved = null;
    
    // Layer 1: 精确 ID 匹配
    if (isRealSongId(s.song_id)) {
      const urlResult = await getBestUrl(s.song_id);
      if (urlResult?.url) {
        // 获取真实歌曲信息（覆盖 LLM 可能的错误）
        const details = await getSongDetail([s.song_id]);
        if (details.length > 0) {
          resolved = {
            song_id: s.song_id,
            title: details[0].name || s.title,
            artist: (details[0].ar || []).map(a => a.name).join('/'),
            url: urlResult.url,
            source: 'llm_recommend',
            match_method: 'exact_id',
          };
        }
      }
    }
    
    // Layer 2: 模糊搜索（歌名 + 艺人）
    if (!resolved) {
      const query = [s.title, s.artist].filter(Boolean).join(' ');
      if (query.trim()) {
        const results = await search(query, 3);
        if (results.length > 0) {
          // 找到最佳匹配（歌名相似度最高）
          const best = findBestMatch(results, s.title);
          const urlResult = await getBestUrl(best.song_id);
          if (urlResult?.url) {
            resolved = {
              ...best,
              url: urlResult.url,
              source: 'llm_recommend',
              match_method: 'fuzzy_search',
            };
          }
        }
      }
    }
    
    // Layer 3: 偏好推荐（基于蒸馏画像）
    if (!resolved) {
      const topArtist = tasteProfile?.top_artists?.[0]?.name;
      const query = topArtist || getGenreKeyword(tasteProfile);
      const results = await search(query, 3);
      for (const r of results) {
        const urlResult = await getBestUrl(r.song_id);
        if (urlResult?.url) {
          resolved = {
            ...r,
            url: urlResult.url,
            source: 'llm_fallback',
            match_method: 'preference',
          };
          break;
        }
      }
    }
    
    if (resolved) tracks.push(resolved);
    else logger.warn(`resolvePlayableTracks: could not resolve "${s.title}"`);
  }
  
  return tracks;
}

// ★ 验证 song_id 是否为真实网易云 ID（8-12 位纯数字）
function isRealSongId(id) {
  return /^\d{6,15}$/.test(String(id));
}

// ★ 简单歌名相似度匹配
function findBestMatch(results, targetTitle) {
  if (!targetTitle || results.length === 1) return results[0];
  const target = targetTitle.toLowerCase();
  let best = results[0];
  let bestScore = 0;
  for (const r of results) {
    const title = (r.title || '').toLowerCase();
    // 包含匹配优先
    if (title.includes(target) || target.includes(title)) {
      return r;
    }
    // 字符重叠度
    const overlap = [...target].filter(c => title.includes(c)).length / Math.max(target.length, 1);
    if (overlap > bestScore) {
      bestScore = overlap;
      best = r;
    }
  }
  return best;
}
```

#### 5.3.2 统一 NL 播放逻辑（消除 CLI/GUI 重复代码）

**新建文件** `layer2-local-brain/nl-handler.js`：

```javascript
/**
 * 自然语言处理统一模块
 * 消除 CLI (repl.js) 和 GUI (main.js) 中的重复逻辑
 */
export async function handleNaturalLanguage(userInput, options = {}) {
  const { onDecision, onTracks, onError } = options;
  
  // 1) LLM 决策
  const { callLLM } = await import('./deepseek.js');
  const { decision, mode, latency_ms } = await callLLM({ userInput });
  
  onDecision?.({ decision, mode, latency_ms });
  
  // 2) 歌曲虚实映射
  if (decision.play?.length > 0) {
    const { getTasteProfile } = await import('../layer1-external/distiller/engine.js');
    const profile = getTasteProfile();
    const tracks = await resolvePlayableTracks(decision.play, profile);
    
    if (tracks.length > 0) {
      onTracks?.(tracks);
      const { play } = await import('./player.js');
      await play(tracks);
      return { success: true, decision, tracks, mode, latency_ms };
    }
  }
  
  // 3) 无歌曲时用偏好搜索
  // ...
}
```

然后 **修改 `electron/main.js`** 和 **`layer4-cli/repl.js`** 都调用此统一模块。

#### 5.3.3 前端实时播放反馈

**修改文件** `electron/renderer/renderer.js`：

在 NL 请求后展示每个推荐歌曲的解析状态：

```javascript
// NL 播放状态实时反馈
function addTrackResolveStatus(track, status) {
  const icon = status === 'playing' ? '▶' : status === 'resolving' ? '⏳' : '⚠';
  addChat('info', `${icon} ${track.artist} - ${track.title} [${track.match_method || 'direct'}]`);
}
```

---

## 6. 问题五：DeepSeek LLM 推荐未实现真正的"为何推荐"

### 6.1 现象描述

AI 推荐的歌曲缺少推荐理由，或者理由过于笼统（如"基于你的口味"），没有结合用户的实际数据给出个性化解释。

### 6.2 排查思路与根因定位

**代码追踪路径**：

```
context.js → assemble(slots)
  → buildSystemSlot({ tasteProfile })  → persona.md + 蒸馏摘要
  → buildUserSlot(slots)               → 环境 + 状态
  → [{ role: 'system', content }]      → 发送给 DeepSeek

persona.md 要求:
  "每次回复必须包含 reason（选择这些歌曲的理由，简短说明）"
```

**根因分析**：

1. **Context Window 信息不充分**：
   - `profileToContextText()` 只输出统计摘要（流派百分比、Top 艺人、时段偏好）
   - LLM 看不到用户实际听过的歌曲名，无法做出"因为你昨晚听了 XXX，所以推荐 YYY"这样的关联推荐
   - 缺少当前播放上下文（前一首是什么，用户刚才做了什么操作）

2. **Persona 指令不够具体**：
   - `persona.md` 只说"包含 reason"，没有要求结合具体数据解释
   - 没有告诉 LLM 如何利用 Context Window 中的数据做出可解释的推荐

3. **推荐理由没有被用户看到**：
   - 虽然 `printReason()` 和 `addChat('info', reason)` 存在，但在 GUI 中的展示不够突出
   - 推荐理由淹没在系统消息中

### 6.3 修复方案

#### 6.3.1 增强 Context Window：注入最近播放歌曲列表

**修改文件** `layer2-local-brain/context.js`：

```diff
  function buildUserSlot(slots) {
    // ... existing code ...
    
    // ★ 新增：注入最近播放的具体歌曲名（不是统计摘要）
    if (slots.state?.recent_plays?.length > 0) {
+     const recentTrackNames = slots.state.recent_plays
+       .slice(-20)
+       .map((p, i) => `${i+1}. ${p.artist} - ${p.title}${p.skip_reason ? ' [用户跳过]' : ''}`)
+       .join('\n');
+     lines.push(`## 用户最近播放记录（按时间倒序）\n${recentTrackNames}`);
    }
    
    // ★ 新增：用户实时行为上下文
+   if (slots.session_context) {
+     lines.push(`## 会话上下文
+ - 用户连续跳过次数：${slots.session_context.consecutive_skips || 0}
+ - 用户最近点赞歌曲：${slots.session_context.last_liked || '无'}
+ - 当前时间：${new Date(slots.env.now).toLocaleTimeString('zh-CN')}
+ - 当前天气：${slots.env.weather ? `${slots.env.weather.weather} ${slots.env.weather.temperature}°C` : '未知'}
+ `);
+   }
  }
```

#### 6.3.2 增强 Persona 推荐理由要求

**修改文件** `layer3-context/prompts/persona.md`：

```diff
  ## 你的决策规则
  - 每次回复必须包含 `say`（DJ 播报文本，1-2 句，不超过 100 字）
  - 每次回复必须包含 `play`（推荐歌曲列表，1-3 首）
- - 每次回复必须包含 `reason`（选择这些歌曲的理由，简短说明）
+ - 每次回复必须包含 `reason`（推荐理由，**必须结合用户的具体数据**）
  - 可选字段 `segue`: "cut"/"fade"/"cross"
+ 
+ ## 推荐理由规范（重要！）
+ 你必须基于上下文中的用户数据生成个性化的推荐理由，而非泛泛而谈。
+ 
+ **好的理由示例：**
+ - "你昨天循环了3遍《晴天》，所以给你接一首周杰伦的《七里香》"
+ - "最近你常在深夜听 Lo-Fi，这首《Night Study》适合现在的22:00"
+ - "你收藏列表里有很多陈奕迅，试试这首他冷门但同样动人的《不如不见》"
+ - "检测到你连续跳过了3首快歌，换一首万晓利的民谣放松一下"
+ - "北京今天下着雨，这首歌的钢琴前奏很适合雨天的氛围"
+ 
+ **禁止的笼统理由：**
+ - "基于你的口味推荐"（太笼统！）
+ - "根据你的偏好"（毫无信息量！）
+ - "为你推荐"（等于没说！）
```

#### 6.3.3 前端突出展示推荐理由

**修改文件** `electron/renderer/renderer.js` 和 `style.css`：

```javascript
// ★ 推荐理由卡片，高亮展示
function showRecommendationReason(decision, mode) {
  const container = $('#chat-messages');
  
  // DJ 播报
  if (decision.say) {
    addChat('dj', decision.say);
  }
  
  // ★ 推荐理由（突出展示）
  if (decision.reason) {
    const reasonEl = document.createElement('div');
    reasonEl.className = 'msg reason-card';
    reasonEl.innerHTML = `
      <div class="reason-bubble">
        <div class="reason-header">
          <span class="reason-icon">💡</span>
          <span class="reason-label">推荐理由</span>
          <span class="reason-mode">${mode === 'llm' ? '🤖 AI 推荐' : '📋 规则模式'}</span>
        </div>
        <div class="reason-text">${escapeHtml(decision.reason)}</div>
      </div>
    `;
    container.appendChild(reasonEl);
  }
  
  // 推荐歌曲
  if (decision.play?.length > 0) {
    for (const s of decision.play) {
      addChat('song', `▶ ${s.artist || ''} - ${s.title || ''}`);
    }
  }
}
```

#### 6.3.4 增强 LLM Context：注入相关歌曲的推荐理由生成指引

**修改文件** `layer3-context/window.js` → `buildContextWindow()`：

```javascript
// ★ 为每首待推荐的歌曲附加上下文，便于 LLM 生成理由
export function enhanceSlotsWithRecommendationContext(slots, candidateSongs) {
  return {
    ...slots,
    recommendation_context: {
      candidate_songs: candidateSongs.map(s => ({
        song_id: s.song_id,
        title: s.title,
        artist: s.artist,
        // 该歌曲与用户数据的关联
        relation_to_user: {
          same_artist_as_liked: checkIfArtistInLiked(s.artist),
          similar_to_recent: checkIfSimilarToRecent(s),
          matches_time_mood: checkTimeMoodMatch(s),
        }
      }))
    }
  };
}
```

---

## 7. 问题六：语音调度与播放未实现

### 7.1 现象描述

定时播报（早间计划、早间播报）、闹钟提醒等语音功能没有实际工作。没有语音交互能力。

### 7.2 排查思路与根因定位

**代码追踪路径**：

```
scheduler.js → fireJob()
  morning_plan (7:00)  → pushSchedulerEvent('morning_plan', {say: "..."})
  morning_brief (9:00) → TTS + 天气 + 搜索歌曲
  mood_check  (每时)   → 检测连续跳过 ≥3
  alarm       (手动)   → TTS 播报

TTS 链路:
  layer2-local-brain/tts.js → speak(text)
    → synthesizeGoogle(text) → Google Translate TTS
      → 可能被墙/超时
    → synthesizeSAPI(text) → Windows SAPI
      → 只有英文
```

**根因分析**：

1. **Google TTS 在中国大陆不可用**：Google Translate TTS 服务器 `translate.google.com` 在中国大陆被墙，请求会超时。

2. **Windows SAPI 只有英文**：中文 TTS 无法使用 SAPI 降级方案。

3. **调度器输出不可见**：
   - `morning_plan` 只调用 `pushSchedulerEvent()`（CLI 通知），桌面 GUI 没有对应的 SSE 事件处理
   - CLI 通知机制（`notifications.js`）可能也未正确实现

4. **天气 API 是 stub**：`weather.js` 返回硬编码的 "北京 晴 25°C"，没有接入真实 API。

5. **调度器与播放器无联动**：
   - `morning_brief` 尝试搜索歌曲并入队，但没有验证播放器是否正常
   - 没有专门的"调度播放队列"

### 7.3 修复方案

#### 7.3.1 TTS 引擎替换：edge-tts（免费中文 TTS）

**修改文件** `layer1-external/voice/tts.js`：

```javascript
/**
 * TTS 引擎优先级（重构）：
 * 1. edge-tts（免费中文，Microsoft Edge 在线 TTS，国内可用）★ 推荐
 * 2. Google Translate TTS（备用）
 * 3. Windows SAPI（英文兜底）
 */

import { EdgeTTS } from 'edge-tts';  // ★ 已在 package.json 依赖中！

async function synthesizeEdge(text, voice = 'zh-CN-XiaoxiaoNeural') {
  const tts = new EdgeTTS();
  const mp3Buffer = await tts.synthesize(text, voice);
  return Buffer.from(mp3Buffer);
}

export async function synthesize(text, voice = 'default') {
  if (!text?.trim()) throw new Error('Empty TTS text');
  
  // ★ 1) edge-tts (首选，中文质量高)
  try {
    logger.debug('TTS: edge-tts...');
    const buf = await synthesizeEdge(text);
    logger.debug(`TTS: edge-tts OK (${buf.length} bytes)`);
    return buf;
  } catch (e) {
    logger.warn('TTS: edge-tts failed', { error: e.message });
  }
  
  // 2) Google TTS (备用)
  try {
    logger.debug('TTS: Google...');
    const buf = await synthesizeGoogle(text);
    if (buf?.length > 500) return buf;
  } catch (e) {
    logger.warn('TTS: Google failed', { error: e.message });
  }
  
  // 3) Windows SAPI (英文兜底)
  if (platform() === 'win32') {
    try {
      const buf = await synthesizeSAPI(text);
      if (buf?.length > 500) return buf;
    } catch (e) {
      logger.warn('TTS: SAPI failed', { error: e.message });
    }
  }
  
  throw new Error('All TTS engines failed');
}
```

> **注意**：`edge-tts` 已经在 `package.json` 的 dependencies 中（`"edge-tts": "^1.0.1"`），但原代码没有使用它。这是一个免费、中文质量高、国内可用的 TTS 方案。

#### 7.3.2 天气 API 接入

**修改文件** `layer1-external/voice/weather.js`：

```javascript
/**
 * 天气获取 — 使用 wttr.in（免费，无需 API Key）
 * 
 * 备选：和风天气 API（需注册免费 Key）
 */

export async function getCurrentWeather(city = 'auto') {
  try {
    // wttr.in 免费天气 API
    const response = await fetch(
      `https://wttr.in/${encodeURIComponent(city)}?format=j1`,
      { timeout: 5000 }
    );
    const data = await response.json();
    const current = data.current_condition?.[0];
    const location = data.nearest_area?.[0];
    
    return {
      city: location?.areaName?.[0]?.value || city,
      weather: current?.weatherDesc?.[0]?.value || '未知',
      temperature: parseInt(current?.temp_C || '20'),
      humidity: parseInt(current?.humidity || '50'),
      windSpeed: parseInt(current?.windspeedKmph || '10'),
      feelsLike: parseInt(current?.FeelsLikeC || current?.temp_C || '20'),
    };
  } catch (e) {
    logger.warn('getCurrentWeather: API failed, using fallback', { error: e.message });
    return {
      city: '本地',
      weather: '未知',
      temperature: 22,
      humidity: 50,
      windSpeed: 10,
      feelsLike: 22,
    };
  }
}
```

#### 7.3.3 调度器 GUI 集成（SSE + 前端通知）

**修改文件** `layer2-local-brain/scheduler.js` → 各 handler：

```javascript
async function handleMorningBrief(_payload) {
  // ... existing code ...
  
  // ★ 通过 SSE 推送给 GUI
  broadcastEvent('scheduler-event', {
    type: 'morning_brief',
    say: speakText,
    weather: weatherText,
    timestamp: Date.now(),
  });
}

async function handleMoodCheck(_payload) {
  // ... existing code ...
  
  // ★ 检测到连续跳过时，推送"情绪调整"事件
  broadcastEvent('scheduler-event', {
    type: 'mood_adjust',
    say: '检测到你连续跳过了几首，切换舒缓风格试试～',
    action: 'switch_mood',
    timestamp: Date.now(),
  });
}
```

**需要在 `scheduler.js` 中添加全局事件推送**：

```javascript
// SSE 广播函数（通过 global 避免循环依赖）
function broadcastEvent(event, data) {
  try {
    if (typeof globalThis._broadcastSSE === 'function') {
      globalThis._broadcastSSE(event, data);
    }
  } catch { /* ignore */ }
}
```

**在 `electron/main.js` 中注册**：

```javascript
globalThis._broadcastSSE = broadcastSSE;
```

#### 7.3.4 前端调度事件展示

**修改文件** `electron/renderer/renderer.js`：

```javascript
// ★ 新增 SSE 事件监听：调度事件
sse.addEventListener('scheduler-event', (e) => {
  const event = JSON.parse(e.data);
  
  switch (event.type) {
    case 'morning_brief':
      // 早间播报卡片
      showMorningBrief(event);
      break;
    case 'mood_adjust':
      // 情绪调整通知
      addChat('dj', event.say);
      break;
    case 'alarm':
      // 闹钟提醒
      showAlarmNotification(event);
      break;
  }
});

function showMorningBrief(event) {
  const container = $('#chat-messages');
  const el = document.createElement('div');
  el.className = 'msg morning-brief';
  el.innerHTML = `
    <div class="brief-card">
      <div class="brief-header">🌅 早间播报</div>
      <div class="brief-weather">${event.weather || ''}</div>
      <div class="brief-say">${escapeHtml(event.say)}</div>
    </div>
  `;
  container.appendChild(el);
}
```

#### 7.3.5 语音播放的前端音频触发

**修改文件** `electron/renderer/renderer.js`：

```javascript
// ★ 监听 TTS 播放指令
sse.addEventListener('tts-play', (e) => {
  const { text, url } = JSON.parse(e.data);
  if (url) {
    const ttsAudio = new Audio(url);
    ttsAudio.play().catch(err => {
      console.error('TTS playback failed:', err);
    });
  }
});
```

---

## 8. 整体架构优化：本地存储与播放器联动设计

### 8.1 数据存储层重构

```
┌─────────────────────────────────────────────────┐
│                  state.db (SQLite)                │
│                                                   │
│  ┌───────────┐  ┌────────────┐  ┌─────────────┐ │
│  │ ncm_songs │  │   plays    │  │ taste_profile│ │
│  │  (本地镜像)│  │ (播放历史)  │  │  (蒸馏画像)  │ │
│  │           │  │            │  │              │ │
│  │ song_id ★ │  │ song_id ───┼──┤ genre_dist   │ │
│  │ title     │  │ started_at │  │ top_artists  │ │
│  │ artist    │  │ ended_at   │  │ hourly_pref  │ │
│  │ source    │  │ skip_reason│  │ mood_cluster │ │
│  │ added_at  │  │ user_liked │  │ updated_at   │ │
│  └───────────┘  └────────────┘  └─────────────┘ │
│                                                   │
│  ┌───────────┐  ┌────────────┐  ┌─────────────┐ │
│  │  prefs    │  │ tts_cache  │  │ genre_cache  │ │
│  │           │  │            │  │              │ │
│  │ ncm.cookie│  │ hash→mp3   │  │ artist→genre │ │
│  │ volume    │  │ hit_count  │  │ confidence   │ │
│  │ voice     │  │            │  │              │ │
│  └───────────┘  └────────────┘  └─────────────┘ │
│                                                   │
│  ┌─────────────────────────────────────────────┐ │
│  │ ★ 新增: ncm_sync_state                      │ │
│  │   last_sync_at  INTEGER                     │ │
│  │   sync_type     TEXT (full/incremental)      │ │
│  │   liked_count   INTEGER                     │ │
│  │   playlist_count INTEGER                    │ │
│  │   history_count INTEGER                     │ │
│  │   status        TEXT (idle/syncing/done/err) │ │
│  └─────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────┘
```

### 8.2 播放器与存储的联动架构

```
用户操作 (GUI/CLI)
       │
       ▼
┌──────────────────────────────────────────────────────┐
│                 Unified Player Controller              │
│                                                       │
│  ┌─────────┐   ┌──────────┐   ┌───────────────────┐ │
│  │ 本地队列 │ ← │ LLM 推荐  │ ← │ NCM 歌曲库        │ │
│  │ (queue) │   │ (映射)    │   │ (ncm_songs表)     │ │
│  └────┬────┘   └──────────┘   └───────────────────┘ │
│       │                                               │
│       ▼                                               │
│  ┌──────────────────────────────────────────────┐    │
│  │              Play Engine Selector             │    │
│  │                                               │    │
│  │  1. HTML5 Audio (GUI 前端) ←── SSE 指令      │    │
│  │  2. PowerShell MediaPlayer (Windows 后台)     │    │
│  │  3. ffplay (Linux/macOS 后台)                │    │
│  └────────────────────┬─────────────────────────┘    │
│                       │                               │
│                       ▼                               │
│  ┌──────────────────────────────────────────────┐    │
│  │              Play State Tracker               │    │
│  │                                               │    │
│  │  state: idle|playing|paused|fetching          │    │
│  │  position_ms, duration_ms                     │    │
│  │  current_track, queue_length                  │    │
│  │  → SSE broadcast every 1s                     │    │
│  │  → writes to plays table on end/skip          │    │
│  └──────────────────────────────────────────────┘    │
└──────────────────────────────────────────────────────┘
```

### 8.3 新增 API 端点一览

| 端点 | 方法 | 说明 | 新增/修改 |
|------|------|------|----------|
| `/api/songs` | GET | 获取本地歌曲列表（分页/筛选） | **新增** |
| `/api/songs/count` | GET | 各分类歌曲数量统计 | **新增** |
| `/api/sync/status` | GET | 同步状态查询（进度/时间） | **新增** |
| `/api/sync/smart` | POST | 智能同步（有缓存就不拉） | **新增** |
| `/api/player/queue` | GET | 获取当前播放队列 | **新增** |
| `/api/player/load-ncm` | POST | 从缓存加载网易云歌曲到队列 | **新增** |
| `/api/nl` | POST | NL 处理（增强：返回解析状态） | 修改 |
| `/api/scheduler/status` | GET | 调度器状态 | **新增** |
| `/api/tts/speak` | POST | 手动触发 TTS 播报 | **新增** |

---

## 9. 推荐算法与交互匹配优化策略

### 9.1 三层推荐策略

```
用户输入 "来点适合写代码的 Lo-Fi"
         │
         ▼
┌─────────────────────────────────────┐
│  Layer 1: LLM 智能推荐 (DeepSeek)    │
│  ─────────────────────────────────  │
│  输入: Context Window (6槽)          │
│  输出: {say, play[], reason}         │
│                                      │
│  优势: 理解自然语言，个性化推荐        │
│  条件: API 可用 + 用户已蒸馏          │
└──────────────┬──────────────────────┘
               │ 失败/降级
               ▼
┌─────────────────────────────────────┐
│  Layer 2: 规则推荐 (基于蒸馏数据)     │
│  ─────────────────────────────────  │
│  · 从用户输入提取关键词               │
│  · 结合时段偏好查找 mood_cluster      │
│  · 从 top_artists 匹配相关歌曲        │
│  · 搜索网易云获取实际歌曲              │
│                                      │
│  优势: 快速，不依赖 API               │
│  条件: 用户已蒸馏 (有数据)             │
└──────────────┬──────────────────────┘
               │ 失败/降级
               ▼
┌─────────────────────────────────────┐
│  Layer 3: 通用推荐 (热歌/氛围)        │
│  ─────────────────────────────────  │
│  · 关键词直接搜索网易云               │
│  · 按播放量排序取 top 10              │
│  · 随机打乱后返回                     │
│                                      │
│  优势: 总是可用                       │
│  条件: 网易云 API 可用                │
└─────────────────────────────────────┘
```

### 9.2 推荐理由生成策略

| 数据来源 | 理由模板 | 示例 |
|---------|---------|------|
| 最近播放 + 同艺人 | "你刚听了 `{recent_track}`，这首同艺人的 `{track}` 也很适合" | "你刚听了《晴天》，这首周杰伦的《七里香》也很适合" |
| 时段偏好匹配 | "现在 {time}:00，根据你的习惯推荐 `{mood}` 风格" | "现在 22:00，根据你的习惯推荐 chill 风格" |
| 天气上下文 | "{city}今天{weather}，这首{track}的氛围很应景" | "北京今天下雨，这首歌的钢琴前奏很适合雨天的氛围" |
| 收藏关联 | "你收藏列表里有很多 {artist}，试试这首" | "你收藏列表里有很多陈奕迅，试试这首冷门好歌" |
| 跳过反馈 | "检测到你跳过了几首 {mood} 的歌，换一种风格" | "检测到你跳过了几首快歌，换一首民谣放松一下" |
| 新歌探索 | "你最近对新歌接受度高，这首新上榜单曲试试" | "你最近对新歌接受度很高，这首本周新上榜的单曲试试" |

### 9.3 交互匹配优化

- **用户跳过 ×3** → 自动切换情绪聚类中的下一个 mood → 降低当前 mood 权重
- **用户点赞** → 提升同艺人 + 同流派权重 → 加入更多类似歌曲
- **用户不操作（听完）** → 继续保持当前风格 → 轻微增加同流派比例
- **用户手动搜索** → 将搜索词加入临时偏好 → 影响后续 3-5 首推荐

---

## 10. 开发排期与里程碑

### 10.1 里程碑总览

| 里程碑 | 目标 | 预计时间 | 输出 |
|--------|------|---------|------|
| **M0** | 数据缓存与增量同步 | Day 1-2 | 本地缓存机制 + 自动同步 |
| **M1** | 播放器修复与联动 | Day 3-4 | HTML5 Audio + 多引擎降级 |
| **M2** | LLM 推荐链路修复 | Day 5-7 | 虚实映射 + 推荐理由增强 |
| **M3** | 语音调度实现 | Day 8-9 | edge-tts + 天气 + 调度 |
| **M4** | 前端 UI 优化 | Day 10-11 | 歌曲列表 + 推荐理由卡片 |
| **M5** | 集成测试 + 发布 | Day 12-14 | 端到端测试 + v3.1 发布 |

### 10.2 详细排期表

#### M0: 数据缓存与增量同步（Day 1-2）

| 日期 | 任务 | 涉及文件 | 预计耗时 |
|------|------|---------|---------|
| Day 1 上午 | 新增 `sync-manager.js`：智能同步+缓存读取 | `layer1-external/ncm/sync-manager.js` (新) | 3h |
| Day 1 上午 | 修复 `getCurrentUserId()`：多重 UID 获取 | `user-data.js` | 1h |
| Day 1 下午 | `syncAll()` 增加缓存判断 + 错误恢复 | `user-data.js` | 2h |
| Day 1 下午 | 改用 `playlist/track/all` 拉取歌单全量 | `user-data.js` + `loader.js` | 2h |
| Day 2 上午 | CLI 启动时自动触发智能同步 | `bin/deepaudio.js` | 1h |
| Day 2 上午 | GUI 启动时自动触发智能同步 | `electron/main.js` | 1h |
| Day 2 下午 | 新增 `/api/songs` + `/api/sync/status` + `/api/sync/smart` | `electron/main.js` | 3h |
| Day 2 下午 | 新增 `ncm_sync_state` 表 | `state.js` | 1h |

**验收标准**：
- ✅ 首次登录自动全量同步
- ✅ 24h 内重新打开不重复拉取 API
- ✅ `/api/songs` 返回本地缓存歌曲列表
- ✅ 蒸馏不再显示 0 首

#### M1: 播放器修复与联动（Day 3-4）

| 日期 | 任务 | 涉及文件 | 预计耗时 |
|------|------|---------|---------|
| Day 3 上午 | 前端 HTML5 Audio 播放器 | `renderer.js` + `index.html` | 3h |
| Day 3 下午 | SSE 播放指令（play-command 事件） | `electron/main.js` | 2h |
| Day 3 下午 | 后端播放器增加错误日志 | `player.js` | 1h |
| Day 4 上午 | 网易云数据加载到播放队列 | `player.js` (新增 loadNCMToQueue) | 2h |
| Day 4 下午 | `/api/player/queue` + `/api/player/load-ncm` | `electron/main.js` | 2h |
| Day 4 下午 | 前端播放控制联动测试 | `renderer.js` | 2h |

**验收标准**：
- ✅ GUI 中可以听到音乐
- ✅ 播放进度条实时更新
- ✅ 从网易云缓存加载的歌曲可播放
- ✅ 播放/暂停/跳过/喜欢功能正常

#### M2: LLM 推荐链路修复（Day 5-7）

| 日期 | 任务 | 涉及文件 | 预计耗时 |
|------|------|---------|---------|
| Day 5 上午 | 新增 `resolvePlayableTracks()` 三层降级 | `deepseek.js` 或新文件 | 3h |
| Day 5 下午 | 新增 `nl-handler.js` 统一 NL 处理 | `layer2-local-brain/nl-handler.js` (新) | 2h |
| Day 5 下午 | CLI/GUI 统一调用 nl-handler | `repl.js` + `main.js` | 1h |
| Day 6 上午 | 增强 Context Window（注入最近播放+会话上下文） | `context.js` + `window.js` | 3h |
| Day 6 下午 | 增强 Persona 推荐理由要求 | `persona.md` | 1h |
| Day 6 下午 | 前端推荐理由卡片展示 | `renderer.js` + `style.css` | 2h |
| Day 7 上午 | 推荐理由生成策略实现（模板+数据填充） | `deepseek.js` | 3h |
| Day 7 下午 | 端到端 LLM 推荐测试 | 整体 | 2h |

**验收标准**：
- ✅ LLM 推荐包含个性化推荐理由（非泛泛而谈）
- ✅ 推荐歌曲能实际播放
- ✅ LLM 幻觉 ID 自动降级为搜索
- ✅ 无可用歌曲时有偏好推荐兜底

#### M3: 语音调度实现（Day 8-9）

| 日期 | 任务 | 涉及文件 | 预计耗时 |
|------|------|---------|---------|
| Day 8 上午 | TTS 引擎替换为 edge-tts | `voice/tts.js` | 2h |
| Day 8 下午 | 天气 API 接入 wttr.in | `voice/weather.js` | 2h |
| Day 8 下午 | 调度器增加 SSE 事件推送 | `scheduler.js` | 2h |
| Day 9 上午 | 前端调度事件展示（早间播报卡片等） | `renderer.js` + `style.css` | 3h |
| Day 9 下午 | TTS 播放前端触发 | `renderer.js` | 1h |
| Day 9 下午 | 调度器+语音端到端测试 | 整体 | 1h |

**验收标准**：
- ✅ edge-tts 可以正常合成中文语音
- ✅ 天气显示真实数据
- ✅ 早间播报在 GUI 中有视觉+语音反馈
- ✅ 情绪检测自动推送通知

#### M4: 前端 UI 优化（Day 10-11）

| 日期 | 任务 | 涉及文件 | 预计耗时 |
|------|------|---------|---------|
| Day 10 | 歌曲列表页面（含筛选/分页） | `renderer.js` + `index.html` + `style.css` | 6h |
| Day 11 上午 | 推荐理由卡片 + 播放状态动画 | `renderer.js` + `style.css` | 3h |
| Day 11 下午 | 用户头像+昵称展示完善 | `renderer.js` | 2h |
| Day 11 下午 | 响应式布局 + 加载状态优化 | `style.css` | 2h |

**验收标准**：
- ✅ 主界面展示歌曲库列表
- ✅ 推荐理由卡片醒目展示
- ✅ 播放时视觉反馈清晰

#### M5: 集成测试 + 发布（Day 12-14）

| 日期 | 任务 | 涉及文件 | 预计耗时 |
|------|------|---------|---------|
| Day 12 | CLI 模式全功能回归测试 | CLI 全链路 | 4h |
| Day 12 | GUI 模式全功能回归测试 | GUI 全链路 | 4h |
| Day 13 | 错误场景测试（断网/API不可用/未登录） | 全模块 | 4h |
| Day 13 | Bug 修复 + 代码清理 | 全模块 | 4h |
| Day 14 | 文档更新 + v3.1 发布 | 文档 | 4h |

**验收标准**：
- ✅ 6 项问题全部修复
- ✅ CLI + GUI 双模式均可用
- ✅ 数据→蒸馏→推荐→播放→语音 完整闭环
- ✅ 离线场景有合理降级

---

## 附录：关键代码改动清单

| 文件 | 改动类型 | 说明 |
|------|---------|------|
| `layer1-external/ncm/sync-manager.js` | **新建** | 智能同步管理器 |
| `layer1-external/ncm/user-data.js` | 修改 | UID 修复 + playlist/track/all + 缓存检查 |
| `layer1-external/ncm/loader.js` | 修改 | 新增 playlist_track_all 导出 |
| `layer2-local-brain/nl-handler.js` | **新建** | 统一 NL 处理模块 |
| `layer2-local-brain/deepseek.js` | 修改 | 三层降级 + 推荐理由增强 |
| `layer2-local-brain/player.js` | 修改 | 错误日志 + loadNCMToQueue + SSE 广播 |
| `layer2-local-brain/scheduler.js` | 修改 | SSE 事件推送 |
| `layer2-local-brain/context.js` | 修改 | Context Window 增强 |
| `layer3-context/window.js` | 修改 | 推荐上下文注入 |
| `layer3-context/prompts/persona.md` | 修改 | 推荐理由规范 |
| `layer1-external/voice/tts.js` | 修改 | edge-tts 引擎 |
| `layer1-external/voice/weather.js` | 修改 | wttr.in API |
| `electron/main.js` | 修改 | 新增 API + 自动同步 + SSE 事件 |
| `electron/renderer/index.html` | 修改 | 歌曲列表 + 推荐理由卡片 |
| `electron/renderer/renderer.js` | 修改 | Audio 播放器 + SSE 事件处理 |
| `electron/renderer/style.css` | 修改 | 新增组件样式 |
| `bin/deepaudio.js` | 修改 | 启动自动同步 |
| `layer2-local-brain/state.js` | 修改 | 新增 ncm_sync_state 表 |

---

> 📅 **预计交付日期**: 2026-07-15 (14 个工作日)  
> 🎯 **目标版本**: DeepAudio v3.1  
> 📋 **跟踪**: 本文件同步至 `docs/BUGFIX-PLAN.md`
