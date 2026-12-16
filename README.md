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

## 使用方式

```bash
npm start
```

浏览器会自动打开 `http://localhost:21370`，登录网易云后即可使用。当前仅提供桌面 GUI 模式（CLI 版本已按规划移除）。

- **文字对话**：底部输入框输入自然语言；右下角可选择本次推荐数量（3 / 6 / 9 首）
- **语音对话**：点击 🎤 开始说话，再次点击结束 → DeepSeek ASR 识别并自动发送 → AI 回答自动通过 DeepSeek TTS 朗读（🔊 可开关）
- **推荐卡片**：每首带推荐理由、赏析与来源标签（画像 / 每日推荐 / 探索）；支持单曲 ▶ 与「▶ 播放全部」，优先用真实 `song_id` 直连播放，失败才回退搜索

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
│ electron                      桌面 GUI 界面   │
│   Node http + SSE + HTML5 Audio               │
│   语音输入(DeepSeek ASR) / 语音播报(TTS)       │
└──────────────────┬───────────────────────────┘
                   │
                   ▼
┌──────────────────────────────────────────────┐
│ layer3-context               Context Window  │
│   6 槽 + 每日推荐候选 → DeepSeek API → Zod    │
│   ★ 数量 3/6/9 可变，不编造 song_id            │
└──────────────────┬───────────────────────────┘
                   │
                   ▼
┌──────────────────────────────────────────────┐
│ layer2-local-brain           本地大脑         │
│   NL Handler · DeepSeek · Player · Scheduler  │
│   TTS · state.db (SQLite，按 UID 隔离)         │
└──────────────────┬───────────────────────────┘
                   │
                   ▼
┌──────────────────────────────────────────────┐
│ layer1-external              外部上下文       │
│   网易云登录/同步/每日推荐 · 品味蒸馏           │
│   DeepSeek API(对话/ASR/TTS) · 天气 · 音乐搜索  │
└──────────────────────────────────────────────┘
```

---

## 核心特性

### 🎵 AI 推荐 + 即时展示
- 自然语言输入 → DeepSeek 实时返回 3 / 6 / 9 首推荐（DJ 播报 + 推荐理由 + 歌曲赏析 + 来源标签）
- **展示与播放分离**：推荐结果通过 SSE 1-2 秒即时推送前端，不等待网络解析
- **网易云每日推荐接入**：同步时缓存当日推荐歌曲/歌单，作为真实候选注入上下文（画像 60~70% + 每日推荐 30~40%）
- **语音对话**：DeepSeek ASR 语音输入 + DeepSeek TTS 朗读回答（含浏览器语音合成兜底）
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
| LLM / 语音 | DeepSeek（对话 V4 Pro，ASR `/v1/tools/asr`，TTS `/v1/tools/tts`） |
| 数据库 | SQLite（sql.js WASM，零原生编译依赖，按 UID 隔离） |
| 音乐源 | NeteaseCloudMusicApi v4.32（登录/喜欢/每日推荐/搜索/直链） |
| 播放 | 浏览器 HTML5 Audio + Web Audio 淡入淡出，后端队列 + SSE |
| TTS | DeepSeek TTS 首选 + edge-tts / Google / Windows SAPI 兜底 |
| 桌面 GUI | Node.js http + SSE（端口 21370）+ 浏览器窗口 |
| 调度 | node-cron（morning_plan / morning_brief / mood_check） |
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
│   ├── main.js                # Node HTTP 服务 + REST API + SSE
│   └── renderer/
│       ├── index.html         # 主界面（含语音输入/播报、推荐数量选择）
│       ├── renderer.js        # 前端逻辑（fetch + SSE + HTML5 Audio + 语音对话）
│       └── style.css          # 深色主题样式
├── tests/                     # vitest 单元测试
├── layer1-external/           # 第一层：外部上下文
│   ├── ncm/                   # 网易云账号对接（登录/同步/每日推荐/cookie管理）
│   ├── distiller/             # 品味蒸馏引擎（8步统计聚合）
│   ├── brain/                 # DeepSeek API 封装（对话 / ASR / TTS）
│   ├── music/                 # 网易云音乐 API（搜索/直链/5级音质降级）
│   └── voice/                 # TTS / 天气
├── layer2-local-brain/        # 第二层：本地大脑
│   ├── nl-handler.js          # 自然语言处理（展示优先 + 对话落库）
│   ├── deepseek.js            # LLM 调用中枢（可变数量 + 静态 fallback）
│   ├── player.js              # 播放控制 + 队列 + 反馈事件
│   ├── scheduler.js           # Cron 调度
│   ├── state.js               # SQLite 建表 + Schema 迁移
│   ├── context.js             # 6 槽拼装引擎（含每日推荐/最近对话）
│   └── logger.js              # pino 日志
├── layer3-context/            # 第三层：Context Window
│   ├── window.js              # buildContextWindow() 按 UID 注入
│   ├── parser.js              # 可变数量 Zod 校验 + 兜底
│   └── prompts/persona.md     # DJ 角色（可热更新）
└── docs/                      # 需求与开发文档
```

---

## 数据库表结构（10 张表）

| 表 | 说明 |
| --- | --- |
| `ncm_songs` | 网易云歌曲本地镜像（PK: `song_id + source + uid`） |
| `local_likes` | *平台内喜欢列表（PK: `song_id + uid`，与网易云物理隔离） |
| `taste_profile` | 蒸馏画像（按 uid 主键隔离） |
| `genre_cache` | 艺人→流派映射缓存 |
| `messages` | 对话记录（按 uid 隔离，v3.7.0 起真实落库） |
| `plays` | 播放历史（v3.3 起废弃写入） |
| `feedback_events` | 反馈事件（skip/dislike/like，用于 mood_check） |
| `daily_songs` | 网易云每日推荐歌曲缓存（按 uid + 日刷新） |
| `daily_playlists` | 网易云每日推荐歌单缓存（按 uid） |
| `ncm_sync_state` | 同步状态（时间戳 + 计数） |
| `tts_cache` | TTS 音频缓存索引 |
| `plan` | 调度计划 |
| `prefs` | 用户偏好（含 Cookie / 音量等） |

---

## 版本

当前版本：**v3.7.0**（2026-12-16）

详见 [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) 完整版本演进史。

---

## 系统要求

- Node.js ≥ 20（推荐 22+）
- Chrome 或 Edge 浏览器（Puppeteer 自动登录用）
- Windows / macOS / Linux

## 许可证

MIT
