# Mineradio 项目深度分析 & DeepAudio 迁移方案

> 版本: v1.0  
> 日期: 2026-07-01  
> 分析对象: `Mineradio-main/Mineradio-main` (v1.1.1)  
> 迁移目标: DeepAudio v3.1  

---

## 1. Mineradio 架构总览

### 1.1 技术栈

| 维度 | Mineradio | DeepAudio (现状) |
|------|-----------|-----------------|
| 运行时 | Electron + Node.js 内嵌 HTTP Server | Node.js (ESM) + Express 或纯 http |
| 前端 | 单体 SPA (26,879行 index.html) | HTML/CSS/JS 模块化 (renderer.js ~800行) |
| 音乐API | NeteaseCloudMusicApi v4.32 + QQ音乐直连 | NeteaseCloudMusicApi v4.32 |
| 登录 | QR扫码 + Electron Web Login + 手动Cookie | Puppeteer + QR + 手机/邮箱 |
| 播放器 | HTML5 Audio + Web Audio API | PowerShell/ffplay + HTML5 Audio(新增) |
| 数据存储 | `localStorage` + `.cookie` 文件 | SQLite (sql.js WASM) |
| 音频代理 | `/api/audio?url=` (Range + CORS) | **无** ❌ |
| Cookie | 明文文件 `./.cookie` | SQLite `prefs` 表 ✅ |
| 状态管理 | 全局 `var` 变量 | 模块化 `export`/`import` ✅ |

### 1.2 核心流程

```
用户登录 → 持久化 Cookie(.cookie文件或SQLite)
         → API调用({cookie: userCookie})
         → 歌曲搜索/歌单/收藏/推荐
         → handleSongUrl(5级音质降级)
         → /api/audio 代理(绕过CORS+Referer限制)
         → HTML5 Audio 播放 + Web Audio API 可视化
```

---

## 2. 本地化存储机制对比

### 2.1 Mineradio 方案

```
Cookie:  ./.cookie (明文, 单行 cookie 字符串)
         重定向到 %APPDATA%/Mineradio/.cookie  (通过 COOKIE_FILE 环境变量)

Beatmap: D:\MineradioCache\beatmaps\<song-label>-<sha1>.json
         (离线节拍分析缓存, 每个文件包含 {v, key, savedAt, meta, map})

用户偏好: localStorage (浏览器端)
         mineradio-diy-player-mode-v1
         mineradio-lyric-layout-v1
         mineradio-playback-quality-v1
         mineradio-listen-stats-v1
         ... (共 15+ 个 key)

Electron 分区: persist:mineradio-netease-login (Chromium session)
```

**增量更新**: **不存在**。每次都是全量拉取，无本地音乐数据库，无同步时间戳。

### 2.2 DeepAudio 方案（已实现 ✅）

```
Cookie:  state.db → prefs 表 (key='ncm.cookie')
歌曲镜像: state.db → ncm_songs 表 (song_id PRIMARY KEY, INSERT OR REPLACE 幂等)
同步状态: state.db → ncm_sync_state 表 (v3.1 新增)
         · last_sync_at 时间戳 → 智能判断缓存有效期 (24h)
         · liked_count / playlist_count / history_count → 快速统计
TTS缓存:  state.db → tts_cache 表 + cache/tts/<hash>.mp3 文件
偏好:    state.db → prefs 表 (volume, voice, brain.provider 等)
```

**DeepAudio 存储方案优于 Mineradio**: 
- SQLite 结构化存储 > localStorage + 明文文件
- `ncm_sync_state` 支持增量同步判断
- `INSERT OR REPLACE` 幂等写入

---

## 3. 网易云音乐数据接入对比

### 3.1 用户数据拉取

| 数据 | Mineradio API | DeepAudio 现状 |
|------|--------------|---------------|
| 用户信息 | `user_account({cookie})` | ✅ `user_account({cookie})` |
| 用户歌单 | `user_playlist({uid, cookie})` | ✅ 同样 |
| 歌单全量歌曲 | `playlist_track_all({id, cookie, limit, offset})` | ✅ v3.1 已迁移 |
| 喜欢歌曲 | `likelist({uid, cookie})` + `song_detail({ids})` | ✅ 同样 |
| 听歌历史 | `user_record({uid, type, cookie})` | ✅ 同样 |
| 每日推荐 | `recommend_songs({cookie})` | ❌ 未实现 |
| 私人FM | `personalized({cookie})` | ❌ 未实现 |

### 3.2 歌曲URL获取 (★ 关键差异)

**Mineradio 5级降级链**:
```javascript
NETEASE_QUALITY_CANDIDATES = [
  { level: 'jymaster', br: 1999000, label: '超清母带', svip: true },
  { level: 'hires',    br: 1999000, label: '高清臻音' },
  { level: 'lossless', br: 1411000, label: '无损' },
  { level: 'exhigh',   br: 999000,  label: '极高' },
  { level: 'standard', br: 128000,  label: '标准' },
];
// 优先 song_url_v1({level}), 降级 song_url({br})
// 检测 freeTrialInfo → 标记为试听片段
// 返回: {url, trial, playable, level, quality, br, restriction}
```

**DeepAudio 现状** (需要增强):
```javascript
// 仅3级，无试听检测，无品质标签
for (const br of ['standard', 'higher', 'lossless']) {
  const result = await getSongUrl(songId, br);
  if (result?.url) return result;
}
```

### 3.3 音频代理 (★ DeepAudio缺失)

Mineradio 的 `/api/audio?url=<encoded>` 端点解决了关键问题:

1. **CORS 绕过**: 网易云音频URL有严格的跨域限制，前端 HTML5 Audio 无法直接加载
2. **Referer 伪装**: 添加 `Referer: https://music.163.com/` 绕过防盗链
3. **Range 请求支持**: 支持 HTTP Range 实现 seek/进度跳转
4. **Content-Type 修正**: 根据文件扩展名正确设置 MIME 类型

```javascript
// Mineradio 音频代理实现
if (pn === '/api/audio') {
  const audioUrl = url.searchParams.get('url');
  const range = req.headers.range || '';
  const hdr = audioProxyHeadersFor(audioUrl, range);
  const up = await fetch(audioUrl, { headers: hdr });
  res.writeHead(up.status, {
    'Content-Type': audioContentTypeForUrl(audioUrl, ...),
    'Access-Control-Allow-Origin': '*',
    'Accept-Ranges': 'bytes',
  });
  // 流式转发
  const reader = up.body.getReader();
  while (true) { const c = await reader.read(); if (c.done) break; res.write(c.value); }
  res.end();
}
```

---

## 4. 播放器核心功能对比

### 4.1 Mineradio 播放器架构

```
HTML5 <audio> 元素
  ↓ crossOrigin='anonymous'
Web Audio API 管线:
  AudioContext.createMediaElementSource(audio)
    ├→ analyser (FFT=2048, smoothing=0.58) → 频谱可视化数据
    ├→ beatAnalyser (FFT=2048, smoothing=0.10) → 节拍检测数据
    └→ gainNode → AudioContext.destination  (音量控制/淡入淡出)
```

**淡入淡出实现**:
```javascript
// 淡入: 460ms, 从 0 → 1
// 淡出: 420ms, 从 1 → 0
function fadeIn() {
  const start = performance.now();
  function step() {
    const elapsed = performance.now() - start;
    const progress = Math.min(elapsed / 460, 1);
    gainNode.gain.value = progress;
    if (progress < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}
```

### 4.2 DeepAudio 播放器架构 (v3.1 现状)

```
前端: HTML5 Audio (v3.1 新增)
后端: PowerShell MediaPlayer / ffplay (降级)
SSE: player-state 每秒推送 → 前端同步进度
播放指令: SSE play-command → 前端 audio.src = url
```

**缺失能力**:
- ❌ 无 Web Audio API 管线 (频谱/节拍/音量控制)
- ❌ 无淡入淡出
- ❌ 无音频代理 (直接加载网易云URL可能CORS失败)

---

## 5. 迁移方案

### 5.1 音频代理端点 (P0 - 解决播放核心问题)

**迁移内容**: Mineradio `server.js` 的 `/api/audio` + `audioProxyHeadersFor` + `audioContentTypeForUrl`

**实现位置**: `electron/main.js` (新增路由)

**预期效果**: HTML5 Audio 可直接播放，无需担心 CORS/Referer 限制

### 5.2 多音质URL解析增强 (P0)

**迁移内容**: Mineradio 的 `NETEASE_QUALITY_CANDIDATES` + `handleSongUrl` 5级降级

**实现位置**: `layer1-external/music/netease.js` (替换 `getBestUrl`)

**预期效果**: 
- 优先获取高音质 (母带→臻音→无损→极高→标准)
- 检测 trial (免费试听片段)
- 返回详细的播放限制信息

### 5.3 HTML5 Audio Web Audio API 增强 (P1)

**迁移内容**: Mineradio 的 `gainNode` 淡入淡出

**实现位置**: `electron/renderer/renderer.js` (增强 audioPlayer)

### 5.4 歌曲记录规范化 (P1)

**迁移内容**: Mineradio 的 `mapSongRecord` 函数

**实现位置**: `layer1-external/music/netease.js` (新增 `normalizeSongRecord`)

---

## 6. 实施步骤

| 步骤 | 内容 | 文件 | 预计耗时 |
|------|------|------|---------|
| 1 | 音频代理端点 | `electron/main.js` | 30min |
| 2 | 5级音质URL解析 | `layer1-external/music/netease.js` | 30min |
| 3 | Web Audio API淡入淡出 | `electron/renderer/renderer.js` | 20min |
| 4 | 歌曲规范化 | `layer1-external/music/netease.js` | 10min |
| 5 | 端到端验证 | 整体测试 | 10min |

---

> 📋 本文件同步至 `docs/MINERADIO-ANALYSIS.md`
