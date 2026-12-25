# DeepAudio — 个人 AI 电台

> "DeepAudio 懂你的耳朵 · 你的网易云数据就是它的教材"

由 **DeepSeek（deepseek-flash / V4.1-Flash-1214）** 大模型驱动的个人 AI 电台。对接你的网易云音乐账号，以**电台式对话 + 真实候选池（收藏抽样 + 网易云每日推荐）**直接编排歌单，用自然语言或语音对话即可获得个性化推荐歌单。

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

- **文字对话**：底部输入框输入自然语言；可选择本次推荐数量（3 / 6 / 9 首）、**场景/心情模板**（自由台 / 通勤台 / 深夜台 / 雨天台 / 燃动台 / 专注台）与**探索度**（0 只听熟悉 → 100 大胆探索新音乐），选择会被记住并影响候选池构成与推荐风格
- **v2 电台台面（v3.12.0 界面大改版 / v3.13.0 阳光聆听室主题 / v3.14.0 五台真实场景 + 切台性能优化）**：左侧触感模拟 Hi-Fi 电台机箱（显示舱 / ON AIR 三态 / 调谐刻度旋钮 / 机械开关 / 场景预设 / 播放控制 / 歌词屏）+ 右侧节目手记，两者始终同时展示；顶栏频道按钮悬停/点击切换场景电台；顶栏最左「切换面板」按钮（或 `Ctrl+Alt+B`）可收起/展开左栏，让手记占满整行；启动先播电台开机动画；五台各有真实场景——通勤台「晨光车窗」（Light Rays + 光尘 + 漂移 bokeh + 光带，车速三档联动音量/音调）、雨天台「真实雨窗」（raindrop-fx 雨滴 + 模糊封面/bokeh + 雨量三档 + 雨声/微闪电）、深夜台「真实星空」（Galaxy + 215° 流星 + 弯月 + 夜虫）、燃动台「霓虹脉冲现场」（舞台灯束 + 火星 + 20–150Hz 低频节拍联动，遵循 ≤2Hz/±30% 安全约束，能量三档）、专注台「深流自习室」（Aurora 极光 + 稀疏浮尘 + 6s 呼吸光晕 + 氛围两档，3s 慢切歌）；封面主色实时联动玻璃面板/进度条；歌曲库可切「封面墙」；进度条黑胶手柄带惯性拖动。
- **歌词屏「词幕」**：真实 LRC 歌词同步，三种呈现（流式卡拉OK走带 / 台阶居中三行 / 族群短语旗群）；单键词幕支持菜单、滚轮、键盘循环切换并记忆；支持点击/拖拽歌词 seek
- **播放控制增强**：进度条点击与拖动 seek、上一首、单曲循环、随机播放（当前曲属于推荐批次时在批次内随机）、静音模式（同步 TTS/朗读与音量旋钮）
- **语音对话**：点击 🎤 开始说话，再次点击结束 → DeepSeek ASR 识别并自动发送 → AI 回答自动通过 DeepSeek TTS 朗读（🔊 可开关）
- **推荐卡片**：每首带推荐理由、赏析与来源标签（收藏 / 每日推荐 / 探索）；支持 ♡ 直接喜欢、单曲 ▶ 与「▶ 播放全部」，优先用真实 `song_id` 直连播放，失败回退搜索/同名版本替代
- **电台自动续播**：📻 开关默认开启，队列播完自动延续氛围生成下一批并追加播放；支持语音「播放第 N 首 / 播放全部 / 暂停 / 下一首 / 换一批 / 播放类似的 / 播放常听的」
- **GUI 播放体验**：音量滑块、进度条点击跳转、播放队列面板、今日推荐标签、顶栏数据备份导出/导入（JSON，不含 Cookie）、📊 电台统计面板（推荐历史/喜爱/反馈/Top 艺人/每日推荐新鲜度）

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
│   电台会话 + 候选池 → DeepSeek 流式 API → Zod │
│   ★ say 字段增量解码，首句播报 <1.5s 上屏       │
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
│   网易云登录/同步/每日推荐 · 单飞同步服务        │
│   DeepSeek API(对话/ASR/TTS) · 天气 · 音乐搜索  │
└──────────────────────────────────────────────┘
```

---

## 核心特性

### 🎵 AI 推荐 + 即时展示
- **流式输出（v3.11.0）**：DeepSeek `stream:true` + say 字段增量解码，DJ 播报首句 **<1.5s** 上屏，推荐卡片随后补齐；流式失败自动回退整包模式，再降级规则模式
- 自然语言输入 → 返回 3 / 6 / 9 首推荐（DJ 播报 + 推荐理由 + 歌曲赏析 + 来源标签）
- **展示与播放分离**：推荐结果通过 SSE 实时推送前端，不等待播放地址解析
- **电台式推荐（v3.8.0）**：弃用品味蒸馏画像，改为「电台会话状态 + 真实候选池」；LLM 作为 DJ 根据多轮对话、收藏候选抽样、每日推荐、最近跳过/不喜欢反馈，直接编排歌单并标注来源（收藏 / 每日推荐 / 探索）
- **网易云每日推荐接入**：同步时缓存当日推荐歌曲/歌单，作为真实候选注入上下文
- **语音对话**：DeepSeek ASR 语音输入 + DeepSeek TTS 朗读回答（含浏览器语音合成兜底）；TTS 播报压低音乐音量（ducking），不暂停播放

### 📻 电台会话（替代品味蒸馏）
- 新增 `radio_sessions` 表：记录电台风格、已推荐历史与上一批歌曲，用于跨轮延续与去重
- 候选池：`ncm_songs(liked)` 随机抽样 + `daily_songs` 每日推荐 + `local_likes` 近期红心
- 反馈回避：`feedback_events` 中最近 skip/dislike 的歌曲不再推荐
- 运行时不再运行 `distill`，`taste-profile` 已退役（`/api/taste` 仅返回即时 SQL 统计）

### 🔐 多方式登录
- **Puppeteer 官方网页登录**（推荐，规避 API 风控）
- Cookie 导入 / 手机号密码 / 二维码扫码（降级方案）

### 📦 智能数据同步（v3.8.0 重构）
- **启动自动同步**：系统打开时恢复缓存账号 UID/Cookie，自动执行增量差异同步，无需重新登录
- **单飞同步服务**：并发触发（启动/登录/手动按钮）复用同一个 Promise，SSE 推送 `sync-start / sync-done / sync-error`，前端只显示一次结果
- 增量同步仅拉新增 + 删除已移除；同步不再触发蒸馏
- "全部歌曲"（网易云 `liked`）与"我喜爱的"（平台内 `local_likes`）数据物理隔离，历史非 `liked` 来源迁移时自动清理
- `ncm_sync_state` 按 uid 隔离；sql.js 原子写盘（tmp + rename）+ 退出/定时 flush

### 🎨 桌面 GUI（v3.12.0 电台台面 × 节目手记）
- **视觉语言**：暖陶瓷 / 亚麻 / 拉丝铝 / 石板显示舱 / 信号橙 / 琥珀 / 森林绿；自托管 Space Grotesk / Inter / JetBrains Mono 字体（离线可用）
- **电台机箱**：曲目优先显示舱、ON AIR 三态（STANDBY / ON AIR / TUNING）、五旋钮带量程、机械自锁开关（TTS / 连播 / 静音）、场景预设键、机箱队列条
- **节目手记**：对话流 / 推荐卡片 / 歌曲库 / 实时搜索；场景电台收进顶栏频道按钮（悬停展开浮层）；顶栏控件统一胶囊规格
- **歌词屏**：替换旧示波器/VU 表，真实 LRC 同步 + 流式/台阶/族群三渲染器 + 单键「词幕」契约（注册表可扩展）
- **播放**：HTML5 Audio + Web Audio 淡入淡出 / 静音 gain / TTS ducking；进度拖动 seek、上一首、单曲循环、随机播放
- **响应式**：≥1020px 双栏并排，≤1020px 上下堆叠；导航跳转只滚动定位，不隐藏任何一栏
- SSE 实时推送：播放状态、流式 DJ 播报、推荐卡片、同步与登录状态

### 🔒 安全（v3.10.5 加固）
- 服务仅绑定 `127.0.0.1:21370`，不暴露局域网
- `/api/audio` 音频代理仅转发网易云 CDN 白名单域名（防开放代理 SSRF）
- Cookie 仅存本机 `state.db`，**不随备份导出**；数据按登录用户 UID 隔离
- PowerShell 参数转义 / 渲染层 HTML+属性统一转义 / SQL 全参数化（均有单测守卫）

---

## 技术栈

| 层 | 技术 |
| --- | --- |
| 运行时 | Node.js ≥ 20（ESM 模块） |
| LLM / 语音 | DeepSeek（对话 deepseek-flash，ASR `/v1/tools/asr`，TTS `/v1/tools/tts`） |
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
├── docs/                      # 文档（索引 docs/README.md）
│   ├── product/               #   需求（REQUIREMENTS.md）与迭代规约（UPDATE-LOOP.md）
│   ├── development/           #   开发文档（DEVELOPMENT.md）与登录指南（LOGIN-GUIDE.md）
│   ├── design/                #   界面调研与台面评审记录
│   ├── handoffs/              #   交接文档（当前：HANDOFF-2026-12-25-v3.14.0.md）
│   └── archive/               #   历史方案/分析/旧交接
├── config/
│   ├── secrets.json           # DeepSeek API Key（gitignore，不进仓库）
│   └── secrets.example.json
├── electron/                  # 桌面 GUI
│   ├── main.js                # Node HTTP 服务（仅绑定 127.0.0.1）+ REST API + SSE + 字体/静态路由
│   ├── audio-proxy.js         # ★ 音频代理（域名白名单防 SSRF，纯逻辑可单测）
│   └── renderer/
│       ├── index.html         # 电台台面 + 节目手记（v3.12.0）
│       ├── console-ui.js      # ★ 台面状态机 / 场景频道 / 静音 / 队列条 / 歌词渲染 /「词幕」
│       ├── lyric-engine.js   # ★ 歌词纯逻辑（parseLyric/getLyricState/splitPhrases，ESM+window.LyricEngine）
│       ├── playback-intent.js # ★ 播放意图解析（纯逻辑，可单测）
│       ├── renderer.js        # 前端逻辑（fetch + SSE + HTML5 Audio + 流式播报气泡 + 语音对话）
│       ├── style.css          # v2 视觉体系 + 歌词三渲染器 + 响应式
│       └── fonts/             # 自托管 woff2 字体（Space Grotesk / Inter / JetBrains Mono）
├── tests/                     # vitest 单元测试（16 文件/97 用例）+ tests/e2e 可重复浏览器回归脚本（full/v3/scenes）
├── layer1-external/           # 第一层：外部上下文
│   ├── ncm/                   # 网易云账号对接（登录/同步/单飞同步服务/每日推荐/cookie）
│   ├── brain/                 # DeepSeek API 封装（对话 chatStream 流式/整包 / ASR / TTS）
│   ├── music/                 # 网易云音乐 API（搜索/直链/5级音质降级/相似歌曲）
│   └── voice/                 # TTS / 天气
├── layer2-local-brain/        # 第二层：本地大脑
│   ├── nl-handler.js          # 自然语言处理（展示优先 + 对话落库 + 电台记录）
│   ├── radio-session.js       # ★ 电台会话状态 + 候选池构建（v3.8.0）
│   ├── radio-stats.js         # ★ 电台历史统计（即时 SQL，纯只读，v3.11.2）
│   ├── radio-continue.js      # ★ 自动续播请求编排（v3.10.3）
│   ├── backup.js              # ★ 跨设备备份导出/导入（事务化，v3.10.3）
│   ├── deepseek.js            # LLM 调用中枢（流式优先→整包→规则三级链，v3.11.0）
│   ├── player.js              # 播放控制 + 队列 + 反馈事件
│   ├── scheduler.js           # Cron 调度
│   ├── state.js               # SQLite 建表 + Schema 迁移 + 原子落盘
│   ├── context.js             # 电台上下文拼装（候选池/电台状态/最近对话/本地时间）
│   └── logger.js              # pino 日志
├── layer3-context/            # 第三层：Context Window
│   ├── window.js              # buildContextWindow() 按 UID 注入电台上下文
│   ├── say-extractor.js       # ★ 流式 say 字段增量解码器（状态机，可单测，v3.11.0）
│   ├── scene-presets.js       # ★ 场景/心情模板 + 探索度档位（纯逻辑，可单测，v3.11.1）
│   ├── parser.js              # 可变数量 Zod 校验 + 兜底
│   └── prompts/persona.md     # 电台 DJ 角色（可热更新）
```

---

## 数据库表结构

| 表 | 说明 |
| --- | --- |
| `ncm_songs` | 网易云歌曲本地镜像（仅保留 `source='liked'`，PK: `song_id + source + uid`） |
| `local_likes` | 平台内喜欢列表（PK: `song_id + uid`，与网易云物理隔离） |
| `radio_sessions` | ★ 电台会话状态（uid 主键：风格/已推荐历史/最近批次） |
| `messages` | 对话记录（按 uid 隔离，多轮上下文） |
| `feedback_events` | 反馈事件（skip/dislike/like，用于 mood_check 与推荐回避） |
| `daily_songs` | 网易云每日推荐歌曲缓存（按 uid + 日刷新） |
| `daily_playlists` | 网易云每日推荐歌单缓存（按 uid） |
| `ncm_sync_state` | 同步状态（**按 uid 主键**：时间戳 + 计数 + 状态） |
| `tts_cache` | TTS 音频缓存索引 |
| `plan` | 调度计划 |
| `prefs` | 用户偏好（含 Cookie / 音量等） |

---

## 测试

```bash
npm run test:run         # 单元测试（vitest，16 文件 / 97 用例）
npm run test:e2e         # 可重复浏览器 E2E（20 用例，自动启停服务/备份恢复 state.db/真实点击/截图）
npm run test:e2e:v3      # v3 专项 E2E（16 用例，假登录+种子数据，无需真实账号与 API Key）
npm run test:e2e:scenes  # 五台场景/切台性能/降级/封面墙/开机动画专项 E2E（8 用例，假登录+种子数据）
```

> ✅ v3.12.4 已补齐歌词纯逻辑/天气单测与词幕/播放控制/频道浮层/面板收起/顶栏六档/登录过渡 E2E；v3.13.0 新增启动开机动画与阳光聆听室主题/场景皮肤/唱片墙；v3.14.0 整合发布补齐五台真实场景 + 切台性能优化，并新增常驻 `scenes` E2E（8 用例：环境音门控、五台/HUD/清理、切台顺滑度与快速切换、封面联动与封面墙、reduced-motion/无 WebGL、开机动画阶段、零错误），单测 97 用例。仍缺歌词 DOM 渲染/拖拽 seek、真实 ended 切歌、真实扫码登录、CSS 截图基线与真机 60fps 实测。

E2E 说明见 `tests/e2e/run-e2e.mjs`，截图证据输出到 `tests/e2e/artifacts/`（已 gitignore）。

### CI（GitHub Actions）

工作流：`.github/workflows/ci.yml`

- **push / pull_request**：自动运行 `npm ci` + `npm run test:run`（97 个单测用例）。
- **可选 E2E**：手动触发 `workflow_dispatch` 并勾选 `run_e2e=true`，需在仓库 Secrets 配置：
  - `DEEPSEEK_SECRETS_JSON`：`config/secrets.json` 的完整 JSON 内容（DeepSeek API Key / Base URL / Model）
  - `E2E_STATE_DB_B64`：本机已登录 `layer2-local-brain/state.db` 的 base64（⚠️ 含网易云 Cookie 明文，仅用于自动登录与同步；请仅在私有仓库配置）
  - 工作流会自动安装 Chrome、运行 `npm run test:e2e`，并上传 `tests/e2e/artifacts/**/*.png` 截图（不上传备份 JSON/state.db）。
- **真实麦克风人工冒烟**（无头 CI 无法覆盖物理麦克风/系统权限弹窗）：在桌面浏览器打开应用，允许麦克风权限，点击 🎤 说“播放收藏/播放第一首”，确认出现 `🎤 识别结果：…` 并执行对应播放操作。

---

## 版本

当前版本：**v3.14.0 电台场景皮肤系统加入并优化**（2026-12-25，整合发布）

- **v3.14.0 整合发布（电台场景皮肤系统加入并优化）**：按用户指定，将 Murmur 真实场景与五台场景统一交付 — 通勤台「晨光车窗」/ 雨天台「真实雨窗」/ 深夜台「真实星空」/ 燃动台「霓虹脉冲现场」/ 专注台「深流自习室」；本轮切台性能优化：背景合成 ≤560px、WebGL 延迟初始化、空闲预热模块脚本、Galaxy 0.6×+预置星色、Aurora 0.45×、粒子精灵缓存、大面板去除逐帧 backdrop 模糊、通勤 bokeh 移入 shader、雨窗 0.85× + 首帧淡入；修复 raindrop-fx 二次实例黑屏（雨窗唯一常驻实例复用，二次切回 14ms）；新增 `scenes` 常驻 E2E 8 用例与守卫（单测 16 文件/97、v3 E2E 16/16、scenes E2E 8/8、full E2E 20/20）。截图 `docs/screenshots/v3140-*.png`，设计见 `docs/design/SCENE-PERF-TESTS-v3.14.md`，交接见 `docs/handoffs/HANDOFF-2026-12-25-v3.14.0.md`
- **v3.15.0（内部阶段，已并入 v3.14.0 整合发布）** 五台场景补齐（通勤台 / 燃动台 / 专注台）：通勤台 88.1「晨光车窗」（Light Rays 暖金光束 + 光尘 + 漂移 bokeh + 光带，车速三档联动音量/音调）；燃动台 101.7「霓虹脉冲现场」（舞台灯束 + 火星 + 20–150Hz 低频 Analyser 节拍脉冲，attack 80ms/release 400ms、≤2Hz/±30%，能量三档，场地底噪 0.06）；专注台 105.8「深流自习室」（Aurora 青绿极光 + 稀疏浮尘 + 6s 呼吸光晕可关 + 氛围两档 + 3s 慢切歌，底噪 0.04）；五台共用 SceneRenderer 单实例渲染与统一降级，**无新增 npm 依赖**。三张场景截图 + 五宫格对比 `docs/screenshots/v315-five-scenes-comparison.png`，设计详见 `docs/design/MURMUR-SCENES-v3.15.md`
- **v3.14.0（内部阶段，已并入 v3.14.0 整合发布）** Murmur 真实场景系统：雨天台升级「真实雨窗」（`raindrop-fx` WebGL2 雨滴 + 专辑封面模糊远景/bokeh + 雨量三档滑杆 + 本地雨声 + 随机微闪电）；深夜台升级「真实星空」（React Bits Galaxy shader 的 vanilla WebGL2 移植 + 每 8–15s 一颗 215° 流星 + 弯月呼吸光晕 + 本地夜虫/微风）；`SceneRenderer` 统一 1.7s 双层过渡、懒加载/销毁、DPR≤1.5、hidden 暂停、FPS 自动降密、reduced-motion / 无 WebGL 降级；`/api/cover` 封面代理 + canvas 取色联动面板/进度条；对比截图 `docs/screenshots/v314-scene-comparison.png`，设计详见 `docs/design/MURMUR-SCENES-v3.14.md`。新增依赖 `raindrop-fx@^1.0.8`
- **v3.13.0** 开机动画 + 阳光唱片聆听室主题：启动黑屏灯丝线 → 显示窗点亮 → 88→108 扫频 → LOCKING → ON AIR → 按登录态退场（已登录进台面 / 未登录进登录机壳）；晴天天空蓝/苔藓绿/黑胶实体融入陶瓷台面与登录页；雨天台/深夜台切换 Murmur 蓝调玻璃皮肤；歌曲库新增「封面墙」（`#btn-songs-view`，列表仍为默认）；进度条黑胶手柄 + 松手惯性（Vinyl Scrub）；鼠标环境顶光（Spotlight）。截图见 `docs/screenshots/v313-*.png` 与 `boot-*.png`，调研见 `docs/design/MOTIONSITES-EXPLORATION.md`
- **v3.12.4** 测试补课 + 小问题修复：拆出 `lyric-engine.js` 并补歌词/天气单测（16 文件/93 用例）；v3 E2E 扩至 16 用例（词幕/播放控制/频道/面板/顶栏六档/登录过渡）；修复 `isWeatherUsable(null)`、TTS 浏览器合成看门狗、歌词 rAF 空转
- **v3.12.3** 登录界面重做 + 入场动画：登录页改为电台开机双栏机壳（去 emoji、三步引导、状态 LED、机械 START 键）；登录成功后 `TUNING → ON AIR → 停顿一拍 → 机壳淡出 → 台面/手记滑入`，含演示视频 `docs/screenshots/login-enter-transition.mp4`
- **v3.12.2** 天气定位修复 + 顶栏响应式修复：多源 IP 定位 + Open-Meteo 天气（不再出现「本地 未知 22°C」）；1021–1366px 窄桌面顶栏自动紧凑单行/两行，不再重叠截断
- **v3.12.1** 面板收起/展开：主栏顶栏新增 ZCode 式「切换面板」按钮（侧栏图标 + 悬浮提示 `Ctrl+Alt+B`），收起左侧电台台面后节目手记占满整行；支持快捷键与状态记忆
- **v3.12.0** 电台界面大改版：v2「触感模拟 Hi-Fi 电台台面 × 节目手记」、歌词屏与单键「词幕」（流式/台阶/族群）、静音、上一首/单曲循环/随机播放、进度拖动、场景频道浮层、顶栏胶囊统一（⚠️ 新界面自动化测试待补）
- **v3.11.4** 体验补课：讲解长度三档（短/标/详）、流式 TTS 句子队列、playNow 播放中确认流
- **v3.11.3** 讲解增强 + 歌名点播：提问/闲聊时 AI 完整讲解流式上屏；消息里提到歌名自动点播
- **v3.11.2** 电台统计面板：顶栏 📊 查看推荐历史/喜爱/反馈/Top 艺人/每日推荐新鲜度（纯即时 SQL）
- **v3.11.1** 场景/心情模板（自由/通勤/深夜/雨天/燃动/专注）+ 探索度 0/30/60/100（候选池构成 + 推荐风格）
- **v3.11.0** 流式输出：DJ 播报首句 <1.5s 上屏，流式失败自动回退整包模式
- **v3.10.5** 安全加固：回环绑定、音频代理白名单（SSRF）、注入转义、备份事务化、死代码清理

详见 [`docs/development/DEVELOPMENT.md`](docs/development/DEVELOPMENT.md) 完整版本演进史，以及 [`docs/handoffs/HANDOFF-2026-12-25-v3.14.0.md`](docs/handoffs/HANDOFF-2026-12-25-v3.14.0.md) 最新交接与任务池；文档总索引见 [`docs/README.md`](docs/README.md)。

---

## 系统要求

- Node.js ≥ 20（推荐 22+）
- Chrome 或 Edge 浏览器（Puppeteer 自动登录用）
- Windows / macOS / Linux

## 许可证

MIT
