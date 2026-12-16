# DeepAudio 个人 AI 电台 — 需求文档

> 版本: v3.10.0  
> 日期: 2026-12-16  
> 文档状态: **已更新（v3.8.4–v3.10.0 电台闭环 / GUI 增强 / 种子电台 / 备份）**  
> 对应开发文档: `DEVELOPMENT.md`

---

## 0. 版本演进与路线图

### 0.1 总览

| 版本 | 日期 | 版本类型 | 核心内容 | 状态 |
|------|------|---------|---------|------|
| v1.0 | 2026-06-28 | MVP | 单层架构原型：DeepSeek API + NeteaseCloudMusicApi + CLI readline | ✅ |
| v2.0 | 2026-06-29 | 架构升级 | 四层架构重构 + sql.js 持久化 + Context Window 6槽 + Router 三路分流 + cron 调度 | ✅ |
| v2.2 | 2026-06-30 | GA 正式版 | 四层架构、蒸馏引擎、双模式界面（CLI + 桌面 GUI） | ✅ |
| v3.0 | 2026-06-30 | 功能增强 | Mineradio 方案迁移：Puppeteer 自动登录、头像昵称展示、anonymous_token 修复、前端重构 | ✅ |
| v3.0.1 | 2026-07-01 | 修补 | CLI Puppeteer 网页登录支持、文档审计校正 | ✅ |
| v3.1 | 2026-07-03（白天） | 功能增强 | 智能缓存同步、5级音质降级、音频代理、Web Audio 淡入淡出、统一NL三层降级、edge-tts、真实天气、UI全宽Tab重构、分页加载 | ✅ |
| v3.2 | 2026-07-03（晚） | Bug修复+架构 | 全模块 UID 数据隔离：三表加 uid 列、登录态拦截、游客数据保护、6个数据串扰Bug修复 | ✅ |
| v3.3 | 2026-07-03（晚） | 重构 | 数据源隔离与同步重构：local_likes 平台内喜欢表、移除历史/歌单模块、增量差异同步 | ✅ |
| v3.4 | 2026-07-12 | 重构 | 展示与播放分离：移除网络歌曲解析(nl-handler 400→80行)、DeepSeek API优化、SSE展示优先 | ✅ |
| v3.5 | 2026-07-12 | 修复+增强 | LLM推荐链路全面修复：song_id类型兼容、强制3首补齐、maxTokens 2048→4096、nl-say监听、卡片渲染修复、TDZ修复 | ✅ |
| **v3.5.1** | **2026-07-13** | **功能增强** | **推荐卡片加播放按钮：每首 LLM 推荐歌曲支持一键搜索播放，消除推荐→播放体验断裂** | ✅ |
| **v3.6.0** | **2026-12-16** | **Bug修复+测试** | **流派补齐链路修复：genre-map TDZ + loader 补导出 artist_detail + genre-map 最小单测 6 用例** | ✅ |
| **v3.6.1** | **2026-12-16** | **Bug修复+测试** | **音质降级链与二维码登录修复：loader/netease 补 song_url + fullCookie 改 let + 降级链单测** | ✅ |
| **v3.6.2** | **2026-12-16** | **功能新增** | **GUI 语音对话：DeepSeek ASR 语音输入 + DeepSeek TTS 回答播报 + 本地 TTS 链修复** | ✅ |
| **v3.7.0** | **2026-12-16** | **重构+功能新增** | **移除 CLI；画像/对话按 UID 隔离；反馈事件表；每日网易云推荐接入；推荐数量 3/6/9 可变；播放全部 + song_id 优先播放** | ✅ |
| **v3.8.0** | **2026-12-16** | **重构** | **去蒸馏改电台式推荐（电台会话+真实候选池直出歌单）；单飞同步服务 + 启动自动增量同步；sync_state 按 UID；历史来源清理；原子落盘与退出 flush** | ✅ |
| **v3.8.3** | **2026-12-16** | **性能优化** | **AI 推荐加速：天气缓存非阻塞、上下文精简、输出长度收紧，端到端 16.7s → 4.2s** | ✅ |
| **v3.8.4** | **2026-12-16** | **功能新增** | **卡片♡喜欢、反馈加权候选、电台自动续播、语音换一批/播放收藏** | ✅ |
| **v3.8.5** | **2026-12-16** | **修复+增强** | **Cookie 离线校验 72h 策略 + online 标记；今日推荐面板** | ✅ |
| **v3.9.0** | **2026-12-16** | **功能增强** | **GUI 音量滑块、进度条 seek、播放队列面板、Aurora 登录动效** | ✅ |
| **v3.10.0** | **2026-12-16** | **功能新增** | **种子电台相似歌曲、灰歌替代兜底、跨设备备份导出/导入** | ✅ |
| **v3.10.1–v3.10.2** | **2026-12-16** | **Bug修复** | **浏览器回归修复：TTS ducking 不暂停音乐；刷新页面恢复当前歌曲音频源并同步 paused** | ✅ |
| v3.4 | 待定 | 功能增强 | QQ音乐备选音源（UnblockNeteaseMusic 灰歌解锁） | ⬜ |
| v3.5 | 待定 | 功能增强 | 桌面 GUI 增强（音量滑块、口味画像可视化） | ⬜ |
| v3.6 | 待定 | 性能优化 | 增量蒸馏（避免全量重算） | ⬜ |
| v4.0 | 待定 | 架构升级 | 跨设备同步 + 蒸馏模型升级（增量学习） | ⬜ |

---

### 0.2 已发布版本明细

#### v3.8.0 — 去蒸馏电台式推荐 + 同步机制重构（2026-12-16）

**版本类型**：重构

推荐系统取消品味蒸馏，改为电台会话 + 真实候选池由 LLM 直接编排歌单；同步系统支持启动自动增量同步、单飞去重、按 UID 同步状态与可靠落盘。

| 需求ID | 内容 | 状态 |
|--------|------|------|
| RAD-001 | 推荐链路移除蒸馏画像依赖（window/context/deepseek/persona），不再运行 `distill`；`taste-profile.json` 退役 | ✅ |
| RAD-002 | 新增 `radio_sessions` 表与 `radio-session.js`：电台风格/已推荐历史/最近批次；`recordRadioTurn` 每轮更新 | ✅ |
| RAD-003 | Context 注入电台状态、收藏 liked 候选抽样（真实 song_id）、每日推荐候选、最近跳过/不喜欢排除列表 | ✅ |
| RAD-004 | persona 改写为电台主播规则：对话优先、真实候选优先复用 song_id、按 source（收藏/每日推荐/探索）标注、避免重复 | ✅ |
| RAD-005 | `/api/taste` 改为即时 SQL 只读统计（不再返回蒸馏画像）；前端移除“蒸馏完成”提示与 taste-profile SSE 监听 | ✅ |
| SYN-001 | 启动 `restoreSession()` 恢复缓存账号 UID（Cookie 失效也不清 UID）；1.5s 后自动增量同步，无需重新登录 | ✅ |
| SYN-002 | 新增单飞同步服务 `sync-service.js`（并发触发复用同一 Promise），SSE 推送 `sync-start/sync-done/sync-error` | ✅ |
| SYN-003 | `ncm_sync_state` 迁移为 uid 主键；`migrateSyncState` 与 `cleanupLegacySources`（清理非 liked 历史来源） | ✅ |
| SYN-004 | `saveToDisk` 原子写（tmp+rename）+ 关键写路径显式落盘 + 主进程退出/周期 flush | ✅ |
| SYN-005 | 前端修复重复同步（移除登录轮询直调 syncData，统一由 login-done + SSE 展示一次） | ✅ |
| TST-005 | 新增 `tests/sync-service.test.js`（单飞/事件/错误 3 用例），总测试 15 passed | ✅ |

#### v3.7.0 — GUI-only 清理 + 推荐系统升级 + 数据正确性修复（2026-12-16）

**版本类型**：重构 + 功能新增

移除 CLI 版本，修复数据隔离与落库缺陷，并接入每日网易云推荐与可变数量推荐。

| 需求ID | 内容 | 状态 |
|--------|------|------|
| SYS-001 | 删除 CLI 代码（`bin/`、`layer4-cli/`、CLI router）及 CLI 依赖；仅保留 GUI 模式 | ✅ |
| DB-009 | `taste_profile` 迁移为按 uid 主键隔离存储，读写按当前 uid（多账号不互相覆盖） | ✅ |
| DB-010 | 对话 user/assistant 消息写入 `messages` 并注入 LLM 最近对话上下文 | ✅ |
| DB-011 | 新增 `feedback_events` 表记录 skip/like/dislike；`mood_check` 改读反馈事件 | ✅ |
| REC-001 | 同步时拉取网易云每日推荐歌曲/歌单并缓存（`daily_songs`/`daily_playlists`） | ✅ |
| REC-002 | 每日推荐作为真实候选注入 Context Window（带 song_id），LLM 按画像 60~70% + 每日推荐 30~40% 混合推荐 | ✅ |
| REC-003 | 推荐卡片显示来源标签（画像/每日推荐/探索）；新增 `GET/POST /api/daily` | ✅ |
| REC-004 | 推荐数量可配置（1~10，GUI 可选 3/6/9 首），parser/prompt/token 预算适配 | ✅ |
| REC-005 | 卡片单曲优先真实 song_id 直连，失败回退搜索；新增「▶ 播放全部」批量入队 | ✅ |
| TST-004 | 新增 `tests/parser.test.js`（可变数量/source/兜底），全部 12 用例通过 | ✅ |

#### v3.6.2 — GUI 语音对话（2026-12-16）

**版本类型**：功能新增

实现“语音输入 → 大模型对话 → 语音朗读回答”：DeepSeek ASR 识别用户语音，DeepSeek TTS 朗读 LLM 的 DJ 播报。

| 需求ID | 内容 | 状态 |
|--------|------|------|
| VOC-009 | 后端接入 DeepSeek ASR（`POST /v1/tools/asr`）与 TTS（`POST /v1/tools/tts`），API Key 仅存本地 secrets | ✅ |
| VOC-010 | 新增 `/api/asr`（原始 WAV 二进制）与 `/api/tts`（返回 `audio/wav`）端点 | ✅ |
| VOC-011 | GUI 输入栏新增 🎤 语音输入：浏览器录音 → 16-bit PCM WAV → 自动识别并发送（最长 60s） | ✅ |
| VOC-012 | GUI 回答语音播报：SSE `nl-say` 自动朗读 DJ 回答，支持 🔊 开关；失败降级浏览器 `speechSynthesis`；播报时暂停音乐、结束恢复 | ✅ |
| VOC-013 | 修复本地 TTS 链：DeepSeek TTS 首选 + edge-tts 导入修复 + 缓存扩展名 `.wav`（CLI 朗读同步可用） | ✅ |
| TST-003 | `/api/tts` 与 `/api/asr` 本地服务实测通过 | ✅ |

#### v3.6.1 — 音质降级链与二维码登录修复（2026-12-16）

**版本类型**：Bug 修复 + 测试补齐

修复 `song_url_v1` 失败降级 `song_url` 的 ReferenceError 与二维码登录 `fullCookie` 的 const 重赋值问题。

| 需求ID | 内容 | 状态 |
|--------|------|------|
| MUS-007 | `loader.js` 补导出 `song_url`，`netease.js` 补导入，音质降级链恢复可用 | ✅ |
| NCM-014 | 二维码登录 `fullCookie` 改 `let`，credential 兜底路径不再抛错 | ✅ |
| TST-002 | 新增 `tests/netease-url.test.js`（2 用例）+ `vitest.config.js` 串行配置 | ✅ |

#### v3.6.0 — 流派补齐链路修复（2026-12-16）

**版本类型**：Bug 修复 + 测试补齐

修复品味蒸馏 API 兜底链路中两个导致流派查询永远落到“其他”的缺陷，并补充最小单测。

| 需求ID | 内容 | 状态 |
|--------|------|------|
| GEN-001 | 修复 `genre-map.js` `lookupViaAPI` 动态 import 顺序导致的 `getCookie` TDZ（先调用后 import） | ✅ |
| GEN-002 | `ncm/loader.js` 补导出 `artist_detail`，使艺人详情流派查询可执行 | ✅ |
| TST-001 | 新增 `tests/genre-map.test.js`（6 用例：静态映射 / 大小写 / API 兜底 / 无 cookie / 不匹配 / 空输入） | ✅ |

#### v3.3 — 数据源隔离与同步重构（2026-07-03 晚）

**版本类型**：重构

实现网易云外部数据与平台内部数据的绝对隔离，移除历史/歌单模块，重构同步为增量差异。

| 需求ID | 内容 | 状态 |
|--------|------|------|
| ISO-014 | "全部歌曲"列表仅从网易云账户拉取，禁止混入其他数据源 | ✅ |
| ISO-015 | "我喜爱的"列表仅展示平台内点击红心收藏的歌曲，与网易云数据完全隔离 | ✅ |
| ISO-016 | 移除"历史列表"模块及所有底层数据（plays 表写入废弃） | ✅ |
| ISO-017 | 移除"歌单"功能及相关数据（fetchPlaylists 废弃） | ✅ |
| SYN-007 | 同步按钮重构：增量差异同步（仅拉新增 + 删除云端已移除） | ✅ |
| DB-008 | 新增 `local_likes` 表（平台内喜欢，PK: song_id+uid） | ✅ |
| API-014 | 新增 `/api/local-likes` 端点 | ✅ |
| API-015 | 移除 `/api/history` 端点 | ✅ |

#### v3.4 — 展示与播放分离（2026-07-12）

**版本类型**：重构

核心目标：解决网易云 API 超时导致 LLM 推荐结果全部无法展示的问题。

| 需求ID | 内容 | 状态 |
|--------|------|------|
| NL-008 | `nl-handler.js` 极简化：删除 `resolvePlayableTracks`/`preferenceSearch`/`directSearch` (~320行) | ✅ |
| NL-009 | LLM 推荐结果通过 SSE 实时推送前端展示，不再等待网络歌曲解析 | ✅ |
| BRN-007 | 移除 `healthCheck` 预检（每次浪费 1 token + 500ms） | ✅ |
| BRN-008 | `fallbackRules` 纯静态模式：从蒸馏画像生成本地推荐，零网络依赖 | ✅ |
| API-016 | `maxTokens` 默认 2048 → 4096，确保 3 首歌完整 intro | ✅ |
| PRM-001 | `persona.md` 中 "json object" 小写关键词，满足 DeepSeek JSON mode 规范 | ✅ |

#### v3.5 — LLM 推荐链路全面修复（2026-07-12）

**版本类型**：Bug 修复 + 功能增强

核心目标：修复推荐仅返回 1 首、卡片不渲染、TDZ 死区等 6 项核心 Bug。

| 需求ID | 内容 | 状态 |
|--------|------|------|
| PRS-003 | `parser.js` 完整重写：`song_id` 兼容 number/string、`ensureMinSongs()` 强制 ≥3 首补齐 | ✅ |
| PRS-004 | `SongSchema` 类型兼容：`z.union([z.string(), z.number()])` 自动转换 | ✅ |
| BUG-007 | 修复 TDZ 死区 `Cannot access 'result' before initialization` | ✅ |
| BUG-008 | 新增 `nl-say` SSE 前端监听器，DJ 播报正确显示 | ✅ |
| BUG-009 | 修复推荐卡片不渲染：移除严格 `hasReason && hasIntro` 过滤 | ✅ |
| BUG-010 | 修复仅返回 1 首：`maxTokens 4096` + `ensureMinSongs()` 补齐 | ✅ |
| BUG-011 | 修复 `song_id` 数字被 Zod 拒收 | ✅ |
| BUG-012 | 修复 DeepSeek JSON mode 不稳定 | ✅ |
| HTTP-001 | `handleAPI` Promise rejection 加 `.catch()` 防 unhandled rejection | ✅ |
| CLI-009 | `repl.js` 适配新 NLResult 结构（移除 `result.tracks` 引用） | ✅ |

#### v3.5.1 — 推荐卡片播放按钮（2026-07-13）

**版本类型**：功能增强

核心目标：LLM 推荐 3 首歌后，卡片只有歌名/理由/赏析却不能播放，体验断裂。每张推荐卡片新增播放按钮，点击即搜索并播放。

| 需求ID | 内容 | 状态 |
|--------|------|------|
| DST-014 | 推荐卡片新增 ▶ 播放按钮：每首 LLM 推荐歌曲可一键搜索播放 | ✅ |
| DST-015 | 播放按钮三态反馈：⏳ 搜索中 / ✓ 成功 / ✗ 未找到，1.5s 自动恢复 | ✅ |
| DST-016 | 搜索失败静默提示：聊天区追加 "⚠ 未找到：艺人 - 歌名"，不弹窗打断 | ✅ |
| DST-017 | 按钮 disabled 防双击：搜索期间禁用按钮，避免重复请求 | ✅ |
| 修改文件 | `renderer.js`（+35行）、`style.css`（+13行） | |

#### v3.2 — 全模块 UID 数据隔离（2026-07-03 晚）

**版本类型**：Bug修复 + 架构增强

修复游客/多账号场景下数据串扰的 6 个核心 Bug，实现全模块按 UID 隔离存储。

| 需求ID | 内容 | 状态 |
|--------|------|------|
| ISO-008 | `plays`/`messages`/`ncm_songs` 三表新增 `uid` 列，按用户隔离存储 | ✅ |
| ISO-009 | `ncm_songs` 主键升级为 `(song_id, source, uid)` 三字段复合主键 | ✅ |
| ISO-010 | 登录成功时认领遗留数据（`claimLegacyData`），旧数据归属当前用户 | ✅ |
| ISO-011 | 后端 5 个数据接口统一加 `getCurrentUID()` 前置登录态拦截 | ✅ |
| ISO-012 | 游客模式禁止写入 `plays` 表（`recordPlay` 检查 UID） | ✅ |
| ISO-013 | 前端 `loadSongs`/`loadHistory` 守卫逻辑修复 + skip-login 清空展示层 | ✅ |
| API-013 | 登录/登出/清缓存时同步设置/清除 player UID + sync UID | ✅ |

#### v3.1 — 功能增强（2026-07-03 白天）

**版本类型**：功能增强

完成数据存储、播放器、LLM 推荐、语音调度、UI 重构五大模块增强，借鉴 Mineradio 架构进行核心能力迁移。

| 需求ID | 内容 | 状态 |
|--------|------|------|
| NCM-011 | 智能缓存同步（24h缓存优先+增量策略，启动自动同步） | ✅ |
| NCM-012 | 5级音质URL降级（jymaster→hires→lossless→exhigh→standard+试听检测） | ✅ |
| NCM-013 | 音频代理端点 `/api/audio`（CORS绕过+Range支持+Referer伪装） | ✅ |
| MUS-006 | Web Audio API 淡入淡出（gainNode 460ms/420ms） | ✅ |
| BRN-006 | 统一NL三层降级（精确ID→模糊搜索→偏好推荐） | ✅ |
| VOC-007 | edge-tts 中文TTS引擎（替换Google TTS） | ✅ |
| VOC-008 | wttr.in 真实天气API（替换硬编码stub） | ✅ |
| DST-009 | UI全宽Tab分区重构（TopBar+PlayerBar+TabNav+TabContent+InputBar） | ✅ |
| DST-010 | 歌曲库分页加载（100首/页 + 加载更多按钮，移除200限制） | ✅ |
| DST-011 | 历史记录面板（plays表持久化 → GUI历史Tab + 重播按钮） | ✅ ← v3.3已移除 |
| DST-012 | 流派映射DB缓存修复（Promise未await导致缓存永不命中） | ✅ |
| DST-013 | PowerShell播放器语法修复（try前缺少分号） | ✅ |

#### v3.0 — Mineradio 方案迁移（2026-06-30）

**版本类型**：功能增强

迁移 Mineradio 网易云接入方案，引入 Puppeteer 自动登录规避 API 风控。

| 需求ID | 内容 | 状态 |
|--------|------|------|
| NCM-009 | Puppeteer 自动登录（规避API风控） | ✅ |
| NCM-010 | anonymous_token 自动刷新 | ✅ |
| DST-005 | 用户头像图片完整展示 | ✅ |
| DST-006 | 用户昵称完整显示 | ✅ |
| DST-007 | 现代极简深色UI主题 + LED时钟 | ✅ |
| DST-008 | 登录状态实时反馈（加载动画） | ✅ |

#### v2.2 — GA 正式版（2026-06-30）

**版本类型**：GA（General Availability）

在 v2.0 架构基础上补齐蒸馏引擎与双模式界面，达到正式发布标准。全部 P0+P1 需求实现，项目从原型进入正式产品阶段。

#### v2.0 — 架构升级（2026-06-29）

**版本类型**：架构升级（Alpha）

将 v1.0 单层原型重构为可维护的四层架构，引入 sql.js 持久化、Context Window 6槽拼装、Router 三路分流、cron 调度。

#### v1.0 — MVP 初始版本（2026-06-28）

**版本类型**：MVP（最小可行产品）

验证 DeepSeek LLM + 网易云音乐 API 的端到端可行性。单层架构，CLI readline 交互，无数据持久化。

---

### 0.3 未来规划

| 版本 | 核心目标 | 关键特性 | 状态 |
|------|---------|---------|------|
| v3.9 | GUI 增强 | 音量滑块、进度条 seek、播放队列面板、Aurora 登录动效 | ✅ 已交付（v3.9.0） |
| v3.10 | 更多推荐方式 | 种子电台相似歌曲、灰歌替代版本兜底、跨设备备份导出/导入 | ✅ 已交付（v3.10.0） |
| v3.11 | 推荐算法深化 | 相似艺人/场景模板/探索度控制、流式输出先展示 DJ 播报 | ⬜ |
| v4.0 | 架构升级 | 外部备选音源（QQ 音乐）、跨设备自动云同步、插件式推荐源 | ⬜ |
| ~~v3.6~~ | ~~增量蒸馏~~ | v3.8.0 起已弃用蒸馏链路，本项作废 | ❌ |

---

## 1. 项目概述

### 1.1 项目名称
**DeepAudio** —— 个人 AI 电台系统（Personal AI Radio via DeepSeek）

### 1.2 项目定位
一个由 **DeepSeek V4 Pro 大模型 API** 驱动、对接**用户个人网易云音乐账号**的电台。支持两种模式：

| 模式 | 启动命令 | 界面 | 说明 |
|---|---|---|---|
| **桌面 GUI** | `npm start` | 浏览器独立窗口 | 现代极简深色主题，LED时钟，Puppeteer自动登录，头像昵称展示 |
| **CLI 终端** | ~~`npm run start:cli`~~（v3.7.0 已暂停并移除） | — | CLI 代码已删除，仅保留 GUI |

### 1.3 项目愿景
> "DeepAudio 懂你的耳朵 · 你的网易云数据就是它的教材"

### 1.4 核心价值主张

| 维度 | 价值 |
| --- | --- |
| 私有 | 听歌数据不出本机，DeepSeek API 只接收蒸馏后的摘要 |
| 真实 | 基于你的事实数据推荐，不是统计推断 |
| 双界面 | 桌面 GUI + CLI 终端，自由切换 |
| 蒸馏 | 从"收藏了什么、什么时段听什么、跳过了什么"中提取品味特征 |
| 轻量 | 无需 Electron 100MB 下载，浏览器即桌面 |
| 自主 | 你的 Key、你的账号、你的数据、你的电台 |
| ★ 无风控 | Puppeteer 使用官方页面登录，规避API风控 |
| ★ 数据隔离 (v3.2) | 全模块按 UID 隔离，游客/多账号场景数据零串扰 |
| ★ 数据源隔离 (v3.3) | 网易云外部数据与平台内部喜欢数据物理隔离，增量差异同步 |

---

## 2. 功能需求完成状态

> 状态：✅ = 已实现 / ⬜ = 待实现（P1+）

### 2.1 模块零：网易云账号对接与数据蒸馏（NCM-ACCT）

| ID | 需求 | 优先级 | 状态 | 备注 |
| --- | --- | --- | --- | --- |
| NCM-001 | 三种登录方式（手机/邮箱/二维码） | P0 | ✅ | CLI 用 inquirer 交互，GUI 直接在二维码弹窗扫码 |
| NCM-002 | 拉取「我喜欢的音乐」完整列表 | P0 | ✅ | ★v3.3: 增量差异同步（仅拉新增+删除已移除） |
| NCM-003 | 拉取用户全部自建歌单 | P0 | ❌ 已移除 | ★v3.3: 歌单功能已删除 |
| NCM-004 | 拉取最近 1 年听歌历史 | P1 | ❌ 已移除 | ★v3.3: 历史模块已删除 |
| NCM-005 | **品味蒸馏引擎** | P0 | ✅ | 550+ 艺人静态流派映射 + NetEase API 三级查询 |
| NCM-006 | 蒸馏结果自动注入 Context Window | P0 | ✅ | 每次 LLM 调用自动拼入 |
| NCM-007 | 增量更新 | P1 | ✅ | ★v3.3: 增量差异同步已实现 |
| NCM-008 | cookie 过期提示重登 | P0 | ✅ | 不影响规则模式运行 |
| **NCM-009** | **★ Puppeteer 自动登录（规避风控）** | **P0** | **✅** | **v3.0新增：使用系统Chrome/Edge打开官方页面，自动读取Cookie** |
| **NCM-010** | **★ anonymous_token 自动刷新** | **P0** | **✅** | **v3.0新增：启动时自动检测并刷新，修复"设备环境异常"** |
| **NCM-011** | **★ 智能缓存同步** | **P0** | **✅** | **v3.1新增：24h缓存优先+增量策略** |
| **NCM-012** | **★ 5级音质URL降级** | **P0** | **✅** | **v3.1新增：jymaster→hires→lossless→exhigh→standard** |
| **NCM-013** | **★ 音频代理端点** | **P0** | **✅** | **v3.1新增：CORS绕过+Range支持** |

### 2.2 模块一：用户口味画像（USER）

| ID | 需求 | 优先级 | 状态 |
| --- | --- | --- | --- |
| USR-001 | 蒸馏结果自动生成 `taste-profile.json` | P0 | ✅ |
| USR-002 | 手动编辑 `routines.md` | P0 | ✅ |
| USR-003 | `playlists.json` 本地歌单 | P0 | ✅ |
| USR-004 | `mood-rules.md` 心情规则 | P1 | ✅ |
| USR-005 | 资料变更后自动重载 | P0 | ✅ |

### 2.3 模块二：Brain（DeepSeek 智能大脑）

| ID | 需求 | 优先级 | 状态 |
| --- | --- | --- | --- |
| BRN-001 | HTTP POST 调用 DeepSeek API | P0 | ✅ |
| BRN-002 | 3 次自动重试（1s/4s/16s 退避） | P1 | ✅ |
| BRN-003 | API Key 仅存 secrets.json | P0 | ✅ |
| BRN-004 | JSON Mode + Zod 校验 | P0 | ✅ |
| BRN-005 | API 不可用时降级规则模式（搜索 NetEase） | P0 | ✅ |

### 2.4 模块三：MUSIC（音乐引擎）

| ID | 需求 | 优先级 | 状态 |
| --- | --- | --- | --- |
| MUS-001 | 集成 NeteaseCloudMusicApi | P0 | ✅ |
| MUS-002 | 播放队列混合来源 | P0 | ✅ |
| MUS-003 | 失败歌曲自动跳过 + 同风格替代 | P0 | ✅ |
| MUS-004 | 播放历史持久化 | P1 | ❌ 已移除 | ★v3.3: 历史模块已删除，plays 表废弃 |
| MUS-005 | 直链获取与本地播放 | P0 | ✅ |

### 2.5 模块四：VOICE I/O（语音输入输出）

| ID | 需求 | 优先级 | 状态 |
| --- | --- | --- | --- |
| VOC-001 | TTS 语音播报 | P0 | ✅ edge-tts(v3.1) + Google TTS + Windows SAPI 三引擎降级 |
| VOC-002 | TTS 本地缓存 | P0 | ✅ sha1 哈希缓存 |
| VOC-003 | 飞书 Bot | P1 | ⬜ 预留框架 |
| VOC-004 | 实时天气 | P0 | ✅ ★v3.1: wttr.in 真实天气API |
| VOC-005 | UPnP 投送 | P1 | ⬜ 预留框架 |
| VOC-006 | 闹钟/日程提醒 | P0 | ✅ scheduler alarm job |

### 2.6 模块五：本地大脑（第二层）

| ID | 需求 | 优先级 | 状态 |
| --- | --- | --- | --- |
| LOC-001 | Router.js 三路分流 | P0 | ✅ |
| LOC-002 | Context.js 6 槽拼装 | P0 | ✅ |
| LOC-003 | DeepSeek.js API 调用 | P0 | ✅ |
| LOC-004 | Scheduler.js cron 调度 | P0 | ✅ 4 个 job 全部实现 |
| LOC-005 | TTS.js 合成+缓存 | P0 | ✅ |
| LOC-006 | state.db 持久化 | P0 | ✅ sql.js WASM |

### 2.7 模块六：Context Window（第三层）

| ID | 需求 | 优先级 | 状态 |
| --- | --- | --- | --- |
| CTX-001~007 | 6 槽拼装 | P0 | ✅ buildContextWindow() 自动注入 |
| CTX-008 | parseDecision (Zod) | P0 | ✅ |
| CTX-009 | TTS 并行不阻塞 | P1 | ✅ speakAsync() |

### 2.8 模块七：CLI 终端 / 桌面 GUI（第四层）

| ID | 需求 | 优先级 | 状态 |
| --- | --- | --- | --- |
| CLI-001 | REPL 终端 `DeepAudio>` | P0 | ✅ CLI 模式 |
| CLI-002 | 自然语言直接输入 | P0 | ✅ CLI + GUI 双模式 |
| CLI-003 | 快捷命令 | P0 | ✅ |
| CLI-004 | 状态 Banner | P0 | ✅ CLI: ANSI 顶部栏 / GUI: 实时进度条 |
| CLI-005 | 对话历史 | P1 | ✅ GUI 对话气泡 |
| CLI-006 | `taste` 命令 | P0 | ✅ |
| CLI-007 | 交互式配置 | P1 | ✅ CLI: inquirer / GUI: 登录弹窗 |
| CLI-008 | 调度事件推送 | P0 | ✅ CLI: ANSI escape / GUI: SSE 实时推送 |
| DST-001 | **桌面 GUI 模式** | P0 | ✅ Express + SSE + 浏览器窗口 |
| DST-002 | 扫码登录（二维码） | P0 | ✅ GUI 弹窗展示二维码（降级方案） |
| DST-003 | 实时进度条 | P0 | ✅ SSE 每秒推送 |
| DST-004 | 播放控制按钮 | P0 | ✅ 喜欢/暂停/跳过/不喜欢 |
| **DST-005** | **★ 用户头像图片完整展示** | **P0** | **✅** | **v3.0新增：登录后显示真实头像** |
| **DST-006** | **★ 用户昵称完整显示** | **P0** | **✅** | **v3.0新增：导航栏显示昵称** |
| **DST-007** | **★ 现代极简深色UI主题** | **P1** | **✅** | **v3.0新增：LED点阵时钟+Spotify风格** |
| **DST-008** | **★ 登录状态实时反馈** | **P1** | **✅** | **v3.0新增：加载动画+进度指示器** |

---

## 3. 验收里程碑

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| M0 | 网易云账号登录 + 数据拉取 | ✅ |
| M1 | 品味蒸馏引擎 | ✅ |
| M2 | CLI REPL + play 搜索播放 | ✅ |
| M3 | DeepSeek 端到端 LLM 推荐 | ✅ |
| M4 | 调度 + TTS 语音播报 | ✅ |
| M5 | 桌面 GUI 模式 | ✅ |
| GA | 全部 P0+P1 | ✅ |
| **M6** | **★ Mineradio方案迁移（Puppeteer登录）** | **✅** |
| **M7** | **★ v3.1 功能增强（音质降级/音频代理/edge-tts/UI重构）** | **✅** |
| **M8** | **★ v3.2 全模块 UID 数据隔离** | **✅** |
| **M9** | **★ v3.3 数据源隔离与同步重构** | **✅** |
| **M10** | **★ v3.4 展示与播放分离** | **✅** |
| **M11** | **★ v3.5 LLM 推荐链路全面修复** | **✅** |
| **M12** | **★ v3.5.1 推荐卡片播放按钮（推荐→播放一键直达）** | **✅** |
| **M13** | **★ v3.6.0 流派补齐链路修复 + 最小单测** | **✅** |
| **M14** | **★ v3.6.1 音质降级链与二维码登录修复 + 降级链单测** | **✅** |
| **M15** | **★ v3.6.2 GUI 语音对话（DeepSeek ASR 语音输入 + DeepSeek TTS 回答播报）** | **✅** |
| **M16** | **★ v3.7.0 移除 CLI + 每日推荐接入 + 可变数量推荐 + 数据正确性修复** | **✅** |
| **M17** | **★ v3.8.0 去蒸馏电台式推荐 + 启动自动同步 + 单飞同步服务** | **✅** |

---

## 4. 技术决策偏离记录

| 原设计 | 实际选择 | 原因 |
| --- | --- | --- |
| better-sqlite3 | sql.js (WASM) | Windows 无 C++ 编译工具 |
| Fish Audio TTS | edge-tts + Google TTS + Windows SAPI | v3.1: edge-tts 中文高质量且国内可用，三引擎降级 |
| ffplay / mpv 播放 | PowerShell MediaPlayer (Win) / afplay (Mac) | 系统内置，零安装 |
| Electron 桌面应用 | Express + SSE + 浏览器窗口 | Electron 二进制 100MB 下载被墙 |
| 浏览器弹窗播放 | 系统后台引擎静默 | 纯 CLI/GUI 体验 |
| API 二维码扫码登录 | Puppeteer 官方网页登录 | API扫码被风控，提示"设备环境异常" |
| Electron BrowserWindow | puppeteer-core + 系统浏览器 | DeepAudio保持Express轻量架构，不引入Electron |
| ★ 全局共享数据表 | 按 UID 隔离存储 (v3.2) | 游客/多账号场景数据串扰，需物理隔离 |
| ★ 喜欢数据混存 ncm_songs | 独立 local_likes 表 (v3.3) | 网易云外部数据与平台内部数据需绝对隔离 |
| ★ 全量重算同步 | 增量差异同步 (v3.3) | 全量拉取耗时长，仅需新增+删除差异 |
| ★ 播放历史模块 | 移除 (v3.3) | plays 表写入污染账号数据，功能冗余 |
| ★ 歌单功能 | 移除 (v3.3) | 非核心需求，简化数据源 |
| ★ LLM 推荐 → 网络歌曲解析 | 移除 (v3.4) | 网易云 API 频繁超时阻塞展示，改为展示与播放分离 |
| ★ healthCheck 预检 | 移除 (v3.4) | 每次浪费 1 token + 500ms 延迟，brainChat 已有内置重试 |
| ★ rules fallback 调网易云 API | 纯静态本地模式 (v3.4) | 降级不应依赖同样不稳定的外部 API |
| ★ maxTokens 2048 | 4096 (v3.5) | 3 首歌完整 intro (200字×3) 需要更大的输出窗口 |
| ★ song_id 严格 string | number/string 兼容 (v3.5) | LLM 返回的数字 ID 被 Zod 拒收导致解析失败 |
| ★ play 数组长度 | 强制 ≥3 补齐 (v3.5) | LLM 可能因截断返回不足 3 首，确保前端始终有 3 张卡片 |
