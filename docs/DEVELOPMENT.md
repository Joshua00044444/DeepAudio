# DeepAudio 个人 AI 电台 — 开发文档

> 版本: v2.2  
> 日期: 2026-06-30  
> 文档状态: **已验收（GA）**  
> 对应需求文档: `REQUIREMENTS.md`

---

## 1. 系统架构设计

### 1.1 整体分层（已实现）

```
┌──────────────────────────────────────────────────────────────┐
│ 第四层 用户界面（双模式）                                     │
│                                                              │
│  [桌面 GUI]                    [CLI 终端]                     │
│  Express + SSE + 浏览器窗口    readline + chalk + ANSI        │
│  · 暗色电台主题               · DeepAudio> REPL              │
│  · 二维码扫码登录弹窗          · ncm:login 交互式登录         │
│  · 实时进度条 + 控制按钮       · 状态 Banner + 进度条         │
│  · 对话气泡 + 输入框           · 自然语言 / 快捷命令          │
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
│   NCM Account · Brain(DeepSeek) · Music(Netease) · Voice I/O │
└──────────────────────────────────────────────────────────────┘
```

### 1.2 两种模式的数据流

**桌面 GUI 模式** (`npm start`)：
```
浏览器 GUI                          Node.js Server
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
DeepAudio> 来点Lo-Fi
  → Router → handleNaturalLanguage()
  → callLLM() → printSay() + speakAsync()
  → getBestUrl() → player.play()
  → Banner 顶部刷新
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
│   ├── REQUIREMENTS.md                # v2.2
│   └── DEVELOPMENT.md                 # v2.2 (本文件)
├── config/
│   ├── secrets.json                   # DeepSeek API Key
│   └── secrets.example.json
├── electron/                          # ★ 桌面 GUI (v2.2 新增)
│   ├── main.js                        #   HTTP 服务 + REST API + SSE
│   ├── preload.js                     #   Electron 预留
│   └── renderer/                      #   前端界面
│       ├── index.html                 #     主界面 HTML
│       ├── renderer.js                #     fetch + SSE 交互
│       └── style.css                  #     暗色电台主题
├── layer1-external/                   # 第一层：外部上下文
│   ├── ncm/
│   │   ├── loader.js                  #   CJS→ESM 桥接
│   │   ├── account.js                 #   三种登录
│   │   ├── cookie-store.js            #   Cookie 持久化
│   │   └── user-data.js               #   数据拉取+分页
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
├── layer4-cli/                        # 第四层 CLI
│   ├── repl.js                        #   readline REPL
│   ├── commands.js                    #   快捷命令
│   ├── banner.js                      #   状态栏
│   ├── display.js                     #   美化输出
│   ├── notifications.js               #   调度推送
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
| 桌面 GUI 前端 | Vanilla HTML/CSS/JS | 暗色电台主题，fetch + EventSource |
| CLI 终端 | Node.js readline + chalk + ANSI | 256 色，Banner 顶部常驻 |
| 运行时 | Node.js 22 LTS | ESM 模块 |
| 数据库 | sql.js (WASM) | 零原生依赖，兼容 better-sqlite3 API |
| LLM | DeepSeek V4 Pro (OpenAI SDK) | JSON Mode，3 次退避重试 |
| 音乐源 | NeteaseCloudMusicApi v4.28 | CJS→ESM 桥接 |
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
| `/api/check-login` | GET | 检查登录状态 |
| `/api/login-qr` | POST | 生成二维码 → 后台轮询 |
| `/api/login-phone` | POST | 手机号+密码登录 |
| `/api/sync` | POST | 同步数据+触发蒸馏 |
| `/api/nl` | POST | 自然语言 → LLM → 播放 |
| `/api/player` | POST | 播放控制 (play/skip/pause/like) |
| `/api/status` | GET | 播放器状态 |
| `/api/search?q=` | GET | 搜索歌曲 |
| `/api/taste` | GET | 蒸馏画像 |
| `/api/events` | GET | **SSE 流** — 实时推送 player-state / login-done / taste-profile |

### 3.2 SSE 事件

| 事件 | 方向 | 数据 |
| --- | --- | --- |
| `player-state` | Server→Client | `{state, current, queue_length, position_ms}` (每秒) |
| `login-done` | Server→Client | `{success, nickname, userId}` |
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

### 5.2 音频播放降级链

```
Windows: PowerShell System.Windows.Media.MediaPlayer (后台静默)
macOS:   afplay
Linux:   ffplay -nodisp
```

### 5.3 TTS 降级链

```
1. Google Translate TTS (HTTP GET, 免费)
2. Windows SAPI via temp .ps1 (离线兜底)
3. 全部失败 → 静默，不阻断播放
```

### 5.4 调度任务

| Job | Cron | 行为 |
| --- | --- | --- |
| morning_plan | 0 7 * * * | 终端推送早安规划 |
| morning_brief | 0 9 * * * | TTS 早间播报 + 搜应景歌曲入队 |
| mood_check | 0 * * * * | 检测连续跳过 ≥3 首 → 切换舒缓风格 |
| alarm | 手动 | TTS 播报提醒 |

---

## 6. 安全

- `secrets.json` 存 API Key，pino redact 不落日志
- 蒸馏后只传统计摘要，**绝不传原始歌曲列表**
- 网易云 cookie 加密存 `state.db` → `prefs` 表
- 密码明文仅传输时使用，不持久化

---

## 7. 部署

```bash
npm install
# 编辑 config/secrets.json 填入 DEEPSEEK_API_KEY

# 桌面 GUI 模式
npm start                # → 自动打开浏览器窗口

# CLI 终端模式
npm run start:cli        # → DeepAudio> REPL
```

---

## 8. 测试

| 测试 | 脚本 | 结果 |
| --- | --- | --- |
| 蒸馏引擎 | `node layer1-external/distiller/test-distill.mjs` | ✅ 342首 673ms |
| NL 管道 | `node layer4-cli/test-nl.mjs` | ✅ 3/3 LLM 调用通过 |
| TTS | 直接 synthesize() 调用 | ✅ 46326 bytes |
| 桌面 GUI | `npm start` → curl localhost:21370 | ✅ HTTP + SSE 正常 |
