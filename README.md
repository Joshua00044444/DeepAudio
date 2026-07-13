# DeepAudio — 个人 AI 电台

> "DeepAudio 懂你的耳朵 · 你的网易云数据就是它的教材"

由 **DeepSeek V4 Pro** 大模型驱动的个人 AI 电台。对接你的网易云音乐账号，从收藏数据中蒸馏品味画像，用自然语言对话即可获得个性化歌曲推荐。

---

## 快速开始

```bash
git clone https://github.com/Joshua00044444/DeepAudio.git
cd deepaudio
npm install
cp config/secrets.example.json config/secrets.json
# 编辑 secrets.json 填入 DEEPSEEK_API_KEY
npm start
```

浏览器会自动打开 `http://localhost:21370`，登录网易云后即可使用。

---

## 两种使用模式

| 模式 | 命令 | 说明 |
|------|------|------|
| **桌面 GUI** | `npm start` | 浏览器独立窗口，深色主题，SSE 实时推送 |
| **CLI 终端** | `npm run start:cli` | 纯键盘操作，SSH 远程可用 |

### GUI 对话示例

```
你：来点下雨听的 emo 歌曲、适合深夜的

DeepAudio：深夜的雨天来点情绪流淌的音乐吧～ 为你挑选了三首适合此刻氛围的歌。

💡 推荐理由
├ 根据你收藏中大量出现的 emo/后摇流派，结合深夜时段偏好和雨天氛围

🎵 Radiohead — No Surprises          🎵 张悬 — 宝贝                  🎵 Sigur Rós — Hoppípolla
💡 你常听的 Radiohead 是 emo 先驱    💡 你收藏的 20 首张悬中有这首     💡 后摇是你的 top3 流派
📝 这首收录于《OK Computer》...       📝 张悬温暖嗓音搭配简单木吉他...   📝 冰岛后摇名团代表作...
```

---

## 架构（四层设计）

```
用户输入 "来点 Lo-Fi"
        │
        ▼
┌──────────────────────────────────────────────┐
│ layer4-cli / electron         用户界面        │
│   GUI: Express + SSE + HTML5 Audio            │
│   CLI: readline + chalk + ANSI                │
└──────────────────┬───────────────────────────┘
                   │
                   ▼
┌──────────────────────────────────────────────┐
│ layer3-context               Context Window  │
│   6 槽拼装 → DeepSeek API → Zod 解析          │
│   ★ 强制 3 首补齐                              │
└──────────────────┬───────────────────────────┘
                   │
                   ▼
┌──────────────────────────────────────────────┐
│ layer2-local-brain           本地大脑         │
│   Router · NL Handler · DeepSeek · Player     │
│   Scheduler · TTS · state.db (SQLite 10 表)    │
└──────────────────┬───────────────────────────┘
                   │
                   ▼
┌──────────────────────────────────────────────┐
│ layer1-external              外部上下文       │
│   网易云登录/同步 · 品味蒸馏 · DeepSeek API    │
│   音乐搜索 · TTS · 天气                        │
└──────────────────────────────────────────────┘
```

---

## 核心特性

### 🎵 AI 推荐 + 即时展示
- 自然语言输入 → DeepSeek 实时返回 3 首推荐（DJ 播报 + 推荐理由 + 歌曲赏析）
- **展示与播放分离**：推荐结果通过 SSE 1-2 秒即时推送前端，不等待网络解析
- DeepSeek 不可用时自动降级为静态规则模式（基于本地蒸馏画像）

### 📊 品味蒸馏引擎
- 从网易云收藏数据中提取 8 维画像（流派分布、Top 艺人、时段偏好、情感聚类、探索倾向）
- 隐私保护：只传统计摘要给 LLM，**绝不传输原始歌曲列表**

### 🔐 多方式登录
- **Puppeteer 官方网页登录**（推荐，规避 API 风控）
- Cookie 导入 / 手机号密码 / 二维码扫码（降级方案）

### 📦 智能数据同步
- 首次全量拉取 → 后续增量差异同步（仅新增 + 删除已移除）
- 24 小时内直接使用本地缓存
- "全部歌曲"（网易云）与"我喜爱的"（平台内）数据物理隔离

### 🎨 桌面 GUI
- 深色 Spotify 风格主题、LED 时钟
- Tab 标签页（聊天 / 歌曲库）、实时搜索
- SSE 实时推送：播放状态每秒 + DJ 播报 + 推荐卡片 + 登录状态
- Web Audio API 淡入淡出

---

## 技术栈

| 层 | 技术 |
| --- | --- |
| 运行时 | Node.js ≥ 20（ESM 模块） |
| LLM | DeepSeek V4 Pro（OpenAI SDK，3 次退避重试，30s 超时） |
| 数据库 | SQLite（sql.js WASM，零原生编译依赖，10 张表） |
| 音乐源 | NeteaseCloudMusicApi v4.32 |
| 播放 | Windows: PowerShell MediaPlayer / macOS: afplay / Linux: ffplay |
| TTS | edge-tts（中文优先）+ Google TTS + Windows SAPI |
| 桌面 GUI | Node.js http + SSE（端口 21370）+ HTML5 Audio + 浏览器窗口 |
| CLI | readline + chalk（256 色）+ ANSI Banner |
| 调度 | node-cron（4 个定时任务） |
| 校验 | zod（JSON 解析 + 容错） |
| 日志 | pino + pino-pretty（敏感字段 redact） |
| 网页登录 | puppeteer-core（使用系统 Chrome/Edge，不下载浏览器） |
| 天气 | wttr.in（免费，无需 API Key） |

---

## 项目结构

```
deepaudio/
├── docs/                      # 需求与开发文档
│   ├── REQUIREMENTS.md        # 需求文档（v3.5）
│   ├── DEVELOPMENT.md         # 开发文档（v3.5，含完整版本演进史）
│   └── ...
├── config/
│   ├── secrets.json           # DeepSeek API Key
│   └── secrets.example.json
├── electron/                  # 桌面 GUI
│   ├── main.js                # HTTP 服务 + REST API + SSE
│   └── renderer/
│       ├── index.html         # 主界面
│       ├── renderer.js        # 前端逻辑（fetch + SSE + HTML5 Audio）
│       └── style.css          # 深色主题样式
├── layer1-external/           # 第一层：外部上下文
│   ├── ncm/                   # 网易云账号对接（登录/同步/cookie管理）
│   ├── distiller/             # 品味蒸馏引擎（8步统计聚合）
│   ├── brain/                 # DeepSeek API 封装（重试/超时）
│   ├── music/                 # 网易云音乐 API（搜索/直链/5级音质降级）
│   └── voice/                 # TTS / 天气
├── layer2-local-brain/        # 第二层：本地大脑
│   ├── nl-handler.js          # 自然语言处理（★ v3.4: 80行，展示优先）
│   ├── deepseek.js            # LLM 调用中枢（★ v3.5: 静态fallback）
│   ├── player.js              # 播放控制 + 队列
│   ├── scheduler.js           # Cron 4 任务
│   ├── state.js               # SQLite 10 表 + Schema 迁移
│   ├── context.js             # 6 槽拼装引擎
│   └── logger.js              # pino 日志
├── layer3-context/            # 第三层：Context Window
│   ├── window.js              # buildContextWindow() 自动注入
│   ├── parser.js              # ★ v3.5: song_id兼容 + 强制3首补齐
│   └── prompts/persona.md     # DJ 角色（可热更新）
├── layer4-cli/                # 第四层：CLI 终端
│   ├── repl.js                # readline REPL + 自然语言
│   ├── commands.js            # 快捷命令
│   └── banner.js              # ANSI 进度条 + 状态栏
└── bin/deepaudio.js           # CLI 入口
```

---

## 数据库表结构（10 张表）

| 表 | 说明 |
| --- | --- |
| `ncm_songs` | 网易云歌曲本地镜像（PK: `song_id + source + uid`） |
| `local_likes` | *平台内喜欢列表（PK: `song_id + uid`，与网易云物理隔离） |
| `taste_profile` | 蒸馏画像（单行，JSON 字段） |
| `genre_cache` | 艺人→流派映射缓存 |
| `messages` | 对话记录（按 uid 隔离） |
| `plays` | 播放历史（v3.3 起废弃写入） |
| `ncm_sync_state` | 同步状态（时间戳 + 计数） |
| `tts_cache` | TTS 音频缓存索引 |
| `plan` | 调度计划 |
| `prefs` | 用户偏好（含 Cookie / 音量等） |

---

## 版本

当前版本：**v3.5.1**（2026-07-13）

详见 [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) 完整版本演进史。

---

## 系统要求

- Node.js ≥ 20（推荐 22+）
- Chrome 或 Edge 浏览器（Puppeteer 自动登录用）
- Windows / macOS / Linux

## 许可证

MIT
