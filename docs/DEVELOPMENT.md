# DeepAudio 个人 AI 电台 — 开发文档

> 版本: v3.1  
> 日期: 2026-07-01  
> 文档状态: **已更新（v3.1 功能增强）**  
> 对应需求文档: `REQUIREMENTS.md`

---

## 0. v3.1 更新摘要（2026-07-01）

本次更新完成 **数据存储、播放器、LLM 推荐、语音调度、UI 重构** 五大模块增强，同时借鉴 Mineradio 架构进行核心能力迁移：

| 改动项 | 说明 |
|--------|------|
| ★ 智能同步缓存 | 新增 `sync-manager.js`，24h缓存优先 + 增量策略，启动自动同步 |
| ★ 5级音质降级 | 借鉴 Mineradio：jymaster→hires→lossless→exhigh→standard |
| ★ 音频代理端点 | `/api/audio?url=` 解决 CORS/Referer，支持 HTTP Range |
| ★ Web Audio API | gainNode 淡入淡出（460ms/420ms），音频代理URL |
| ★ 统一 NL 处理 | `nl-handler.js` 三层降级：精确ID→模糊搜索→偏好推荐 |
| ★ edge-tts 引擎 | 替换 Google TTS，中文高质量且国内可用 |
| ★ wttr.in 天气 | 真实天气 API 替换硬编码stub |
| ★ UI 完全重构 | 全宽 Tab 分区布局：TopBar→PlayerBar→TabNav→TabContent→InputBar |
| ★ 歌曲库分页 | 移除200首硬限制，100首/页 + "加载更多" 按钮 |
| ★ 历史记录面板 | `plays` 表持久化 → `/api/history` → GUI 历史Tab |
| ★ 流派映射修复 | 修复 DB 缓存永不命中的 Promise 问题，限流并发3+800ms延迟 |
| ★ 播放器修复 | PowerShell 脚本语法修复，增加 stderr 错误捕获 |
| 新增文件 | `sync-manager.js`、`nl-handler.js`、`docs/MINERADIO-ANALYSIS.md`、`docs/BUGFIX-PLAN.md` |
| 借鉴 Mineradio | 音频代理模式、5级音质降级、gainNode淡入淡出、mapSongRecord规范化 |

---

## 1. v3.0 更新摘要（2026-06-30）

本次更新完成 **Mineradio 网易云接入方案迁移**，核心改动：

| 改动项 | 说明 |
|--------|------|
| ★ Puppeteer 自动登录 | 使用系统浏览器打开网易云官方登录页，自动读取Cookie，规避API风控 |
| ★ anonymous_token 自动刷新 | 启动时自动检测并刷新anonymous_token，修复"设备环境异常" |
| ★ 用户头像与昵称展示 | 登录成功后完整显示用户头像图片和昵称 |
| ★ 前端界面重构 | 现代极简深色音乐播放器风格 + LED点阵时钟 |
| ★ 新增4个登录API端点 | `/api/login/web/start`、`/status`、`/cancel`、`/check` |
| 新增依赖 | `puppeteer-core ^25.2.1`（使用系统浏览器，不下载Chromium） |
| 新增文件 | `layer1-external/ncm/web-login.js`（Puppeteer登录服务） |

详细登录方案见 `docs/LOGIN-GUIDE.md`。

---

## 1. 系统架构设计

### 1.1 整体分层（已实现）

```
┌──────────────────────────────────────────────────────────────┐
│ 第四层 用户界面（双模式 ✅ 已实现）                           │
│                                                              │
│  [桌面 GUI]                    [CLI 终端]                     │
│  Express + SSE + 浏览器窗口    readline + chalk + ANSI        │
│  · 现代极简深色主题            · DeepAudio> REPL              │
│  · LED点阵时钟                 · ncm:login 交互式登录         │
│  · Puppeteer自动登录 ★         · Puppeteer网页登录 ★         │
│  · 实时进度条 + 控制按钮       · 状态 Banner + 进度条         │
│  · 用户头像+昵称展示           · 自然语言 / 快捷命令          │
│  npm start                     npm run start:cli              │
└──────────────────────────────────────────────────────────────┘
                          ▲ REST API / SSE / 函数调用
┌──────────────────────────────────────────────────────────────┐
│ 第三层 Context Window (6 槽自动组装)                          │
│   buildContextWindow() 注入: taste + env + state + user files │
│   → DeepSeek API → parseDecision(Zod) → {say, play, reason}  │
└──────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────┐
│ 第二层 本地大脑                                               │
│   Router · Context · DeepSeek · Scheduler · TTS · Player     │
│   Distiller · state.db (sql.js WASM)                          │
└──────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────┐
│ 第一层 外部上下文                                             │
│   NCM Account · Web Login (Puppeteer) · Brain · Music · Voice│
└──────────────────────────────────────────────────────────────┘
```

### 1.2 两种模式的数据流

**桌面 GUI 模式** (`npm start`)：
```
浏览器 GUI                          Node.js Server
  │                                     │
  │ POST /api/login/web/start           │ startWebLogin()
  │────────────────────────────────────→│ → puppeteer.launch()
  │                                     │ → 打开 music.163.com/#/login
  │ GET /api/login/web/status (轮询)    │ → 检测 MUSIC_U cookie
  │────────────────────────────────────→│ → 关闭浏览器 + 保存Cookie
  │←──── login-done (SSE) ─────────────│ 推送用户信息
  │                                     │
  │ POST /api/nl {text:"来点Lo-Fi"}     │
  │────────────────────────────────────→│ callLLM()
  │                                     │ → DeepSeek API
  │                                     │ → song_url_v1()
  │                                     │ → player.play()
  │←──── SSE: player-state ────────────│ (每秒推送)
  │ {state,current,progress}            │
  │                                     │
  │ 实时进度条自动走 · 控制按钮可用      │
```

**CLI 终端模式** (`npm run start:cli`)：
```
DeepAudio> ncm:login
  → inquirer 交互选择登录方式
  → ★ 网页自动登录 → startWebLogin() → puppeteer.launch()
  → 用户在官方页面扫码/密码 → 检测 MUSIC_U → 自动关闭浏览器
  → saveCookie() → 获取用户信息 → 提示输入 ncm:sync

DeepAudio> 来点Lo-Fi
  → Router → handleNaturalLanguage()
  → callLLM() → printSay() + speakAsync()
  → getBestUrl() → player.play()
  → Banner 顶部刷新（ANSI进度条█░）

DeepAudio> play 周杰伦
  → search() → 搜索结果列表 → play()
  → Banner 进度条每秒刷新

DeepAudio> taste
  → getTasteProfile() → 流派/艺人/时段/聚类 → ANSI表格输出
```

### 1.3 部署形态
- **单进程**本地服务，双模式切换
- `npm start` → 启动 HTTP 服务 (port 21370) + 自动打开浏览器
- `npm run start:cli` → 纯终端 REPL 模式
- 两种模式共享同一套底层代码（layer1/layer2/layer3）

### 1.4 当前目录结构

```
deepaudio/
├── docs/                              # 需求与开发文档
│   ├── REQUIREMENTS.md                # v3.0
│   ├── DEVELOPMENT.md                 # v3.0 (本文件)
│   └── LOGIN-GUIDE.md                 # v3.0 登录指南
├── config/
│   ├── secrets.json                   # DeepSeek API Key
│   └── secrets.example.json
├── electron/                          # ★ 桌面 GUI
│   ├── main.js                        #   HTTP 服务 + REST API + SSE + Web Login
│   ├── preload.js                     #   Electron 预留
│   └── renderer/                      #   前端界面
│       ├── index.html                 #     主界面 HTML（现代极简深色主题）
│       ├── renderer.js                #     fetch + SSE + Puppeteer登录交互
│       └── style.css                  #     现代极简深色 + LED时钟样式
├── layer1-external/                   # 第一层：外部上下文
│   ├── ncm/
│   │   ├── loader.js                  #   CJS→ESM 桥接
│   │   ├── account.js                 #   三种登录 + QR轮询(802状态)
│   │   ├── cookie-store.js            #   Cookie 持久化
│   │   ├── user-data.js               #   数据拉取+分页
│   │   └── web-login.js               #   ★ v3.0 Puppeteer自动登录服务
│   ├── distiller/
│   │   ├── engine.js                  #   8步统计聚合
│   │   ├── genre-map.js               #   三级流派查询
│   │   ├── genre-mapping.json         #   550+ 艺人映射
│   │   ├── taste-profile.json         #   蒸馏输出
│   │   └── test-distill.mjs           #   验证脚本
│   ├── user/
│   │   ├── routines.md
│   │   ├── playlists.json
│   │   └── mood-rules.md
│   ├── brain/
│   │   └── client.js                  #   DeepSeek API + 重试
│   ├── music/
│   │   └── netease.js                 #   搜索/直链/歌词
│   └── voice/
│       ├── tts.js                     #   Google TTS + SAPI
│       ├── feishu.js                  #   飞书 Bot (预留)
│       ├── weather.js                 #   天气
│       └── upnp.js                    #   UPnP (预留)
├── layer2-local-brain/                # 第二层：本地大脑
│   ├── router.js                      #   意图分流
│   ├── context.js                     #   6槽拼装
│   ├── deepseek.js                    #   LLM 调用+降级
│   ├── scheduler.js                   #   Cron 4 job
│   ├── tts.js                         #   TTS 缓存+播放
│   ├── player.js                      #   后台播放+队列
│   ├── state.js                       #   SQLite (sql.js)
│   └── logger.js                      #   Pino 日志
├── layer3-context/                    # 第三层
│   ├── window.js                      #   buildContextWindow()
│   ├── parser.js                      #   Zod Decision
│   └── prompts/persona.md             #   DJ 角色
├── layer4-cli/                        # 第四层 CLI（★ 双模式之一）
│   ├── repl.js                        #   readline REPL + 自然语言
│   ├── commands.js                    #   快捷命令 + ★ Puppeteer网页登录
│   ├── banner.js                      #   ANSI进度条+状态栏
│   ├── display.js                     #   美化输出(DJ播报/播放/画像)
│   ├── notifications.js               #   调度推送(ANSI无侵入)
│   └── test-nl.mjs                    #   NL验证
├── bin/deepaudio.js                   # CLI 入口
├── package.json                       # start → node electron/main.js
└── README.md
```

---

## 2. 技术栈（实际）

| 层 | 技术 | 说明 |
| --- | --- | --- |
| 桌面 GUI 后端 | Node.js http + SSE | 零依赖 HTTP 服务，端口 21370 |
| 桌面 GUI 前端 | Vanilla HTML/CSS/JS | 现代极简深色主题 + LED时钟，fetch + EventSource |
| CLI 终端 | Node.js readline + chalk + ANSI | 256 色，Banner 顶部常驻 |
| 运行时 | Node.js 22 LTS | ESM 模块 |
| 数据库 | sql.js (WASM) | 零原生依赖，兼容 better-sqlite3 API |
| LLM | DeepSeek V4 Pro (OpenAI SDK) | JSON Mode，3 次退避重试 |
| 音乐源 | NeteaseCloudMusicApi v4.32 | CJS→ESM 桥接 |
| ★ 网页登录 | puppeteer-core v25.2 | 使用系统Chrome/Edge，自动读取Cookie |
| 音频播放 | PowerShell MediaPlayer / afplay / ffplay | 系统内置，后台静默 |
| TTS | Google Translate TTS + Windows SAPI | 免费双引擎降级 |
| 调度 | node-cron | 4 个定时任务 |
| 校验 | zod | Decision JSON 解析+容错 |
| 日志 | pino + pino-pretty | 敏感字段 redact |

---

## 3. 桌面 GUI API 设计

### 3.1 服务端（electron/main.js）

| 端点 | 方法 | 说明 |
| --- | --- | --- |
| `/` | GET | 主界面 HTML |
| **`/api/login/web/start`** | **POST** | **★ 启动Puppeteer自动登录会话** |
| **`/api/login/web/status`** | **GET** | **★ 轮询登录状态（前端每2秒调用）** |
| **`/api/login/web/cancel`** | **POST** | **★ 取消登录，关闭浏览器** |
| **`/api/login/web/check`** | **GET** | **★ 检查系统浏览器和puppeteer-core可用性** |
| `/api/login-web-cookie` | POST | Cookie导入登录（备用方案） |
| `/api/login-qr` | POST | 生成二维码 → 后台轮询（降级方案） |
| `/api/login-phone` | POST | 手机号+密码登录（降级方案） |
| `/api/check-login` | GET | 检查登录状态 |
| `/api/logout` | POST | 退出登录 |
| `/api/sync` | POST | 同步数据+触发蒸馏 |
| `/api/sync/liked` | POST | 单独同步收藏歌曲 |
| `/api/sync/playlists` | POST | 单独同步歌单 |
| `/api/sync/history` | POST | 单独同步历史 |
| `/api/nl` | POST | 自然语言 → LLM → 播放 |
| `/api/player` | POST | 播放控制 (play/skip/pause/like) |
| `/api/status` | GET | 播放器状态 |
| `/api/search?q=` | GET | 搜索歌曲 |
| `/api/song/detail` | GET | 歌曲详情 |
| `/api/song/lyrics` | GET | 歌词 |
| `/api/song/similar` | GET | 相似歌曲推荐 |
| `/api/taste` | GET | 蒸馏画像 |
| `/api/weather` | GET | 天气信息 |
| **`/api/health`** | **GET** | **★ 健康检查 + 诊断信息** |
| `/api/events` | GET | **SSE 流** — 实时推送 player-state / login-done / taste-profile / qr-scanned |

### 3.2 SSE 事件

| 事件 | 方向 | 数据 |
| --- | --- | --- |
| `player-state` | Server→Client | `{state, current, queue_length, position_ms}` (每秒) |
| `login-done` | Server→Client | `{success, nickname, userId, avatarUrl, method}` |
| `qr-scanned` | Server→Client | `{status, message}` — 二维码已扫码待确认 |
| `taste-profile` | Server→Client | 完整蒸馏画像 JSON |

---

## 4. 数据库表结构

采用 **SQLite (sql.js WASM)**，9 张表 + DBWrapper 兼容层。

| 表 | 说明 |
| --- | --- |
| `messages` | 对话流水 |
| `plays` | 播放历史（参与蒸馏） |
| `ncm_songs` | 网易云歌曲本地镜像 |
| `ncm_playlist_sync` | 歌单同步记录 |
| `taste_profile` | 蒸馏画像（单行） |
| `plan` | 调度计划 |
| `prefs` | 用户偏好（含 ncm.cookie） |
| `tts_cache` | TTS 缓存索引 |
| `genre_cache` | 流派查询缓存 |

---

## 5. 核心模块

### 5.1 蒸馏引擎

```
distill(db):
  → SELECT COUNT FROM ncm_songs
  → GROUP BY artist → 流派映射 (静态1.0→缓存0.9→API0.7)
  → 归一化 → genre_distribution
  → top 50 → top_artists
  → FROM plays GROUP BY hour → hourly_preference
  → 流派+时段聚类 → mood_clusters
  → skip_rate + novelty_preference
  → 写 taste_profile 表 + taste-profile.json
```

### 5.2 ★ Puppeteer 自动登录服务 (v3.0 新增)

```
layer1-external/ncm/web-login.js:
  findBrowserPath()        → 探测系统 Chrome/Edge 路径
  startWebLogin()          → 启动 Puppeteer 打开官方登录页
  startCookiePolling()     → 每1.5秒检测 MUSIC_U Cookie
  getLoginStatus()         → 查询登录状态
  cancelWebLogin()         → 取消登录，关闭浏览器
  cleanupSession()         → 清理浏览器进程
```

**登录流程**：
```
用户点击登录 → POST /api/login/web/start
  → puppeteer.launch({ headless: false })  ← 有界面浏览器
  → page.goto('https://music.163.com/#/login')
  → setInterval 检测 cookies 中的 MUSIC_U
  → 检测到 → 登录成功 → 关闭浏览器 → 返回Cookie
  → 前端轮询 GET /api/login/web/status
  → 后端验证Cookie + 获取用户信息（昵称、头像）
  → 保存Cookie → SSE推送 login-done
  → 前端更新头像+昵称 → 切换主界面 → 触发数据同步
```

### 5.3 音频播放降级链

```
Windows: PowerShell System.Windows.Media.MediaPlayer (后台静默)
macOS:   afplay
Linux:   ffplay -nodisp
```

### 5.4 TTS 降级链

```
1. Google Translate TTS (HTTP GET, 免费)
2. Windows SAPI via temp .ps1 (离线兜底)
3. 全部失败 → 静默，不阻断播放
```

### 5.5 调度任务

| Job | Cron | 行为 |
| --- | --- | --- |
| morning_plan | 0 7 * * * | 终端推送早安规划 |
| morning_brief | 0 9 * * * | TTS 早间播报 + 搜应景歌曲入队 |
| mood_check | 0 * * * * | 检测连续跳过 ≥3 首 → 切换舒缓风格 |
| alarm | 手动 | TTS 播报提醒 |

### 5.6 anonymous_token 自动刷新 (v3.0 新增)

```
启动时 initBackend():
  → 检查 tmpdir/anonymous_token 文件
  → 如果不存在或长度 < 50
  → 调用 register_anonimous() 获取真实token
  → 写入文件
  → 修复"设备环境异常"问题
```

---

## 6. 安全

- `secrets.json` 存 API Key，pino redact 不落日志
- 蒸馏后只传统计摘要，**绝不传原始歌曲列表**
- 网易云 cookie 加密存 `state.db` → `prefs` 表
- 密码明文仅传输时使用，不持久化
- Puppeteer 使用独立进程，登录后自动关闭清理
- 浏览器使用系统已安装的Chrome/Edge，不下载额外浏览器

---

## 7. 部署

```bash
npm install
# 编辑 config/secrets.json 填入 DEEPSEEK_API_KEY

# 桌面 GUI 模式（推荐）
npm start                # → 自动打开浏览器窗口

# CLI 终端模式
npm run start:cli        # → DeepAudio> REPL
```

**系统要求**：
- Node.js >= 20
- Chrome 或 Edge 浏览器（用于Puppeteer自动登录）
- Windows / macOS / Linux 均可

---

## 8. 测试

| 测试 | 脚本 | 结果 |
| --- | --- | --- |
| 蒸馏引擎 | `node layer1-external/distiller/test-distill.mjs` | ✅ 342首 673ms |
| NL 管道 | `node layer4-cli/test-nl.mjs` | ✅ 3/3 LLM 调用通过 |
| TTS | 直接 synthesize() 调用 | ✅ 46326 bytes |
| 桌面 GUI | `npm start` → curl localhost:21370 | ✅ HTTP + SSE 正常 |
| CLI REPL | `npm run start:cli` → DeepAudio> | ✅ readline + chalk + ANSI |
| CLI Banner | Banner 进度条█░ + 状态刷新 | ✅ ANSI cursor save/restore |
| CLI Commands | play/skip/like/taste/help 等 | ✅ 15+命令全部实现 |
| CLI Login | ncm:login → inquirer → Puppeteer | ✅ 4种登录方式（★网页优先） |
| QR码生成 | NeteaseCloudMusicApi login_qr_* | ✅ 真实API连接正常 |
| 手机登录 | login_cellphone 接口 | ✅ code=502（密码错误=接口正常） |
| **Puppeteer登录** | GUI + CLI 双模式支持 | ✅ Chrome自动打开官方页面 |
| **Cookie验证** | user_account 接口 | ✅ code=200 验证通过 |

---

## 9. 版本历史

| 版本 | 日期 | 主要变更 |
|------|------|---------|
| v2.2 | 2026-06-30 | GA版本：四层架构、蒸馏引擎、双模式界面 |
| v3.0 | 2026-06-30 | Mineradio方案迁移：Puppeteer自动登录、头像昵称展示、anonymous_token修复、前端重构 |
| v3.0.1 | 2026-07-01 | CLI Puppeteer网页登录支持、DEVELOPMENT.md审计校正（双模式确认已实现） |
| **v3.1** | **2026-07-01** | **智能缓存同步、5级音质降级、音频代理、Web Audio淡入淡出、统一NL三层降级、edge-tts语音、真实天气、UI全宽Tab重构、歌曲分页加载、历史记录面板、流派映射DB修复、PlayShell修复** |
