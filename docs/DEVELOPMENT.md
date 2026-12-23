# DeepAudio 个人 AI 电台 — 开发文档

> 版本: v3.11.3  
> 日期: 2026-12-21  
> 文档状态: **已更新（v3.11.3 讲解增强 + 歌名点播识别）**  
> 对应需求文档: `REQUIREMENTS.md`

---

## 0. 版本演进总览

| 版本 | 日期 | 版本类型 | 主要变更 |
|------|------|---------|---------|
| v1.0 | 2026-06-28 | MVP 初始版本 | 单层架构原型：DeepSeek API + NeteaseCloudMusicApi + CLI readline |
| v2.0 | 2026-06-29 | 架构升级 | 四层架构重构 + sql.js 持久化 + Context Window 6槽 + Router 三路分流 + cron 调度 |
| v2.2 | 2026-06-30 | GA 正式版 | 四层架构、蒸馏引擎、双模式界面（CLI + 桌面 GUI） |
| v3.0 | 2026-06-30 | 功能增强 | Mineradio方案迁移：Puppeteer自动登录、头像昵称展示、anonymous_token修复、前端重构 |
| v3.0.1 | 2026-07-01 | 修补 | CLI Puppeteer网页登录支持、文档审计校正 |
| v3.1 | 2026-07-03（白天） | 功能增强 | 智能缓存同步、5级音质降级、音频代理、Web Audio淡入淡出、统一NL三层降级、edge-tts、真实天气、UI全宽Tab重构、分页加载 |
| v3.2 | 2026-07-03（晚） | Bug修复+架构 | 全模块UID数据隔离：三表加uid列、复合主键迁移、登录态拦截、游客数据保护、6个数据串扰Bug修复 |
| v3.3 | 2026-07-03（晚） | 重构 | 数据源隔离与同步重构：local_likes平台内喜欢表、移除历史/歌单模块、增量差异同步、全部歌曲仅网易云 |
| v3.4 | 2026-07-12 | 重构 | 展示与播放分离：移除网络歌曲解析(400行→80行)、DeepSeek API优化(去healthCheck+静态fallback)、SSE展示优先 |
| v3.5 | 2026-07-12 | 修复+增强 | LLM推荐链路全面修复：song_id类型兼容、强制3首补齐、maxTokens 2048→4096、nl-say事件监听、卡片渲染修复、TDZ死区修复 |
| v3.5.1 | 2026-07-13 | 功能增强 | 推荐卡片加播放按钮：每首 LLM 推荐歌曲支持一键搜索播放 |
| **v3.6.0** | **2026-12-16** | **Bug修复** | **流派补齐链路修复：genre-map 动态 import 顺序（TDZ）+ loader 补导出 artist_detail + genre-map 最小单测（6 用例）** |
| **v3.6.1** | **2026-12-16** | **Bug修复** | **音质降级链与二维码登录修复：loader 补导出 song_url + netease 补导入 song_url + account fullCookie 改 let + 降级链单测** |
| **v3.6.2** | **2026-12-16** | **功能新增** | **GUI 语音对话：DeepSeek ASR 语音输入 + DeepSeek TTS 回答播报（含浏览器兜底）+ 修复本地 TTS 链** |
| **v3.7.0** | **2026-12-16** | **重构+功能新增** | **移除 CLI 代码与依赖；画像/messages 按 UID 隔离；每日网易云推荐接入；推荐数量 3/6/9 可变；卡片播放全部 + song_id 优先播放；反馈事件表** |
| **v3.8.0** | **2026-12-16** | **重构** | **去蒸馏改电台式推荐（电台会话+真实候选池直出歌单）；同步服务单飞 + 启动恢复会话自动增量同步；sync_state 按 UID；清理历史来源；sql.js 原子写盘与退出/周期 flush** |
| **v3.8.3** | **2026-12-16** | **性能优化** | **加速 AI 推荐响应：天气改为内存缓存+后台刷新（不再阻塞 8s）；精简候选/对话上下文与输出长度指令；实测 NL 延迟 16.7s → 4.2s** |
| **v3.8.4** | **2026-12-16** | **功能新增** | **电台核心闭环：卡片♡直接喜欢、反馈驱动候选加权、电台自动续播（enqueue_list + /api/radio/next）、语音「换一批/播放常听的」** |
| **v3.8.5** | **2026-12-16** | **修复+增强** | **Cookie 离线校验策略（72h 容忍 + online 标记）；今日推荐面板（歌曲库“今日推荐”标签）** |
| **v3.9.0** | **2026-12-16** | **功能增强** | **GUI：音量滑块、进度条点击跳转、播放队列面板、Aurora 登录背景动效** |
| **v3.10.0** | **2026-12-16** | **功能新增** | **种子电台相似歌曲（/api/similar + 语音“播放类似的”）、灰歌替代版本兜底、跨设备备份导出/导入（/api/backup/export·import）** |
| **v3.10.1** | **2026-12-16** | **Bug修复** | **浏览器回归发现：TTS 播报结束后背景音乐未恢复（异步 play 被自动播放策略拒绝）；改为播报时压低音量 ducking，不再暂停音频流** |
| **v3.10.2** | **2026-12-16** | **Bug修复** | **浏览器回归发现：刷新页面后服务端状态仍 playing 但 audioPlayer 无音源、按钮显示暂停；初始化从 `/api/player/queue` 恢复当前歌曲直链并同步为 paused** |
| **v3.10.3** | **2026-12-17** | **测试+清理** | **补齐 5 组单测（29 用例）+ 可重复 E2E 脚本（20 用例含静音/语音 ASR、备份文件选择器）；删除 distiller/死代码/历史表；同步状态兜底展示；修正 REQUIREMENTS 与路线图排期** |
| **v3.10.4** | **2026-12-17** | **Bug修复** | **E2E 回归发现：语音“下一首”映射为后端不支持的 action、切歌/暂停延迟定时器竞态覆盖新指令；修复 intent action=skip + 统一 _pauseTimer 清理** |
| **v3.10.5** | **2026-12-18** | **安全加固** | **Code Review 修复：服务回环绑定 + /api/audio 域名白名单（SSRF）；PowerShell 转义顺序注入；HTML/属性统一转义；备份导入事务化；mood_check 反馈自喂环；LLM 本地时间；plays 表退役 + preload/死代码清理（净删 ~270 行）** |
| **v3.11.0** | **2026-12-18** | **性能优化** | **流式输出：`chatStream`(stream:true) + say 字段增量解码器（`layer3-context/say-extractor.js`）；callLLM 流式优先/整包兜底；nl-say 增 stream/final 标志；前端流式气泡 + TTS 仅 final 触发；首句播报 <1.5s** |
| **v3.11.1** | **2026-12-21** | **功能增强** | **场景/心情模板（通勤/深夜/雨天/运动/学习，`scene-presets.js`）+ 探索度 0/30/60/100（候选池配额 + prompt 指令）；radio_sessions 加 scene/explore 列（自动迁移+备份同步）；输入栏下拉 + 三发送路径透传** |
| **v3.11.2** | **2026-12-21** | **功能增强** | **电台历史统计可视化：`radio-stats.js` 即时 SQL 统计（曲库/推荐历史/喜爱/反馈/Top艺人/每日推荐新鲜度）+ `/api/radio/stats` + 顶栏 📊 面板；无蒸馏守卫** |
| **v3.11.3** | **2026-12-22** | **体验增强** | **讲解增强：persona say 按输入类型分级（提问/闲聊完整讲解 200~400 字流式上屏）；歌名点播识别：playNow 字段 + 前端自动点播（搜索兜底）；JSON 截断修复安全网（say 流式提取 + 平衡括号抢救）；maxTokens 3072→8192** |

---

## 1. 版本演进详述

### 1.1 v3.11.3 — 讲解增强 + 歌名点播识别（2026-12-22）

**版本类型**：体验增强

**背景**（真机反馈）：电台式回答太简短——persona 曾硬性要求 say「1-2 句不超过 100 字」，问「葡萄成熟时讲的是什么故事」只得到一两句；且消息里提到具体歌名时只会推荐同类歌，不会把这首歌播出来。

| 改动项 | 说明 |
|--------|------|
| ★ say 长度分级 | persona 决策规则重写：提问/闲聊/求讲解 → 完整讲解（4~10 句、200~400 字，讲透故事与背景）；明确点歌/换一批 → 1~3 句衔接。say 流式逐句上屏，长回答正好发挥 v3.11.0 流式价值 |
| ★ 歌名点播识别 | persona 新增可选字段 `playNow`：用户消息提到具体歌曲名且语境是想听/讨论时给出（候选池真实 id 优先；无则 song_id 留空 + 准确 title/artist）。parser DecisionSchema 增加 playNow（含 Zod 失败分支容错归一化）；main.js/radio-continue.js 决策映射携带；renderer 收到 nl-decision 的 playNow 自动 `playOneTrack` 点播（搜索兜底）+ 聊天提示 |
| ★ JSON 截断修复安全网 | 真机发现：长讲解使输出变长，max_tokens 截断导致 JSON 整体解析失败 → 已生成内容全丢。新增 `repairTruncated`：say 用流式解码器提取（未闭合字符串也能拿到），play/playNow 定位键后按平衡花括号扫描已闭合对象，截断对象用字段级正则抢救；修复失败才走纯兜底 |
| ★ maxTokens + 超时 | count≤3 场景 3072→8192（DeepSeek 输出上限档，按实际生成计费）；配套放宽流式超时 120s→240s、整包 30s→120s（默认会掐断长生成）；chat/chatStream 记录 finish_reason 观测截断 |

**验证**：

- `npm run test:run` → 15 文件 / **81 用例全部通过**（parser playNow 三态 4 + 截断修复 3 + persona 守卫 1）
- `node --check` 全部改动文件；D:\DeepAudio 真机验证 ✓：「葡萄成熟时讲什么故事」→ playNow 自动点播（陈奕迅·葡萄成熟时，搜索兜底）+ say 265 字完整讲解 + 相关推荐 3 首（26s 流式上屏）

---

### 1.2 v3.11.2 — 电台历史统计可视化（2026-12-21）

**版本类型**：功能增强

**背景**：按 REQUIREMENTS §0.3 排期，为电台积累的数据提供出口——推荐过多少、喜爱/跳过多少、曲库构成、每日推荐新鲜度。全部即时 SQL 统计，零蒸馏。

| 改动项 | 说明 |
|--------|------|
| ★ 统计模块 | 新增 `layer2-local-brain/radio-stats.js`：`getRadioStats(db, uid)` 聚合 曲库规模 / 推荐历史（played 去重计数 + 最近批次 + 风格/场景/探索度）/ 喜爱（计数+最近 5）/ 反馈计数（排除 track_end·mood_adjust，v3.10.5 口径）/ Top 艺人（liked GROUP BY，LIMIT 10）/ 每日推荐新鲜度（24h）。全只读 SELECT，无缓存表无后台任务 |
| ★ 端点 | `GET /api/radio/stats`：未登录 401，返回 `{ success, stats }`；`/api/taste` 保留 deprecated 兼容 |
| ★ 顶栏面板 | 顶栏新增 📊（登录可见）；`#stats-panel` 复用 queue-panel 容器样式（与队列面板互斥显示），展示 电台积累三格 / 反馈信号 / Top 艺人 chips / 最近喜爱 / 每日推荐新鲜度 / 最近电台风格·场景·探索度 / 上一批推荐；`sync-done` 时面板可见即刷新 |
| ★ 无蒸馏守卫 | cleanup-guards 新增断言：radio-stats.js 不含 taste_profile/genre_cache/distill 引用，且无 INSERT/UPDATE/DELETE（纯只读）——验收「无蒸馏代码回归」可执行化 |

**验证**：

- `npm run test:run` → 14 文件 / **72 用例全部通过**（新增 radio-stats 口径一致 4 用例：计数与 SQL 直查一致、跨用户隔离、Top 艺人排序、空数据安全默认；+ 蒸馏守卫 1）
- `node --check` 全部改动文件；启动冒烟：`/api/radio/stats` 未登录 401 拦截正确、面板 markup 已上线
- `npm run test:e2e:v3` → **9/9 通过**（v3.11.0/1/2 专项 E2E，假登录+种子，见 UPDATE-LOOP #17；含面板遮挡徽标、TTS 501 重复请求两处缺陷修复）
- 真机验收：登录 + 同步后打开 📊 面板核对计数与歌曲库一致，待用户侧确认

---

### 1.3 v3.11.1 — 场景/心情模板 + 探索度控制（2026-12-21）

**版本类型**：功能增强

**背景**：推荐此前只有「数量」一个可控维度；按 REQUIREMENTS §0.3 排期，为输入栏增加场景/心情模板与探索度控制，并把参数沿全链路透传、持久化。

| 改动项 | 说明 |
|--------|------|
| ★ 场景模板 | 新增 `layer3-context/scene-presets.js`（纯逻辑可单测）：default/通勤/深夜/雨天/运动/学习 六档，场景指令注入 Context Window（default=自定义，无注入） |
| ★ 探索度 | 档位 0/30/60/100：0=全部从候选池选；30=七成候选池；60=各半；100=大胆探索（候选池仅作锚点，source 标「探索」）。越界值就近吸附档位、非法值回退 30（`Number(null)===0` 边界有单测） |
| ★ 候选池构成 | `buildRadioContext` 按 `explorePoolLimits` 调整 liked/daily 抽样配额（0→24/24，30→20/20，60→14/18，100→8/15），配额差异随推荐结果可见（来源标签 收藏/每日推荐/探索） |
| ★ Schema | `radio_sessions` 加 `scene TEXT` / `explore INTEGER`；`migrateRadioSessionSceneExplore()` PRAGMA 检查 + ALTER TABLE 旧库自动升级（冒烟验证）；备份导出/导入同步含新列，旧备份安全映射 |
| ★ 链路透传 | `/api/nl` 与 `/api/radio/next` body.scene/explore → nl-handler → callLLM → buildContextWindow → buildRadioContext；`recordRadioTurn` 持久化（未传保留上次值） |
| ★ 前端 | 输入栏新增 🎵场景 与 0-100探索度 下拉（复用 `.rec-count-select` 圆角样式），localStorage 记忆（`da_scene`/`da_explore`）；三个发送路径（手动发送 / 语音换一批 / 电台自动续播）均携带 |

**验证**：

- `npm run test:run` → 13 文件 / **67 用例全部通过**（新增 scene-presets 6 + radio-session 探索度配额与会话持久化 2 + backup scene/explore 往返 + nl-handler 透传 1）
- `node --check` 全部改动文件；启动冒烟：旧 state.db 自动加列日志确认、带 scene/explore 的 `/api/nl` 走 rules 兜底无异常
- 有 key 环境真机验收：切换场景/探索度观察来源标签构成变化，待用户侧确认

---

### 1.4 v3.10.5 + v3.11.0 — 安全加固 + 流式输出（2026-12-18）

**版本类型**：安全加固 + 性能优化

**v3.10.5 安全加固（Code Review 全库审查后修复）**：

| 改动项 | 说明 |
|--------|------|
| ★ 回环绑定 | `server.listen(PORT, '127.0.0.1')` — 原绑定全部网卡，LAN 内任意设备可调用无鉴权 API（清缓存/烧配额/导出数据） |
| ★ 音频代理白名单 | 新增 `electron/audio-proxy.js`（纯逻辑可单测）：`/api/audio` 仅转发 `*.music.126.net`，防开放代理 SSRF；客户端中断时取消上游读取 |
| ★ PowerShell 注入 | `player.js` spawnWindows 转义顺序修复（反引号必须最先），抽 `escapePowerShellString()` 并附注入样例单测 |
| ★ XSS 转义 | renderer `esc()` 补引号转义（属性上下文安全）、`addChat` info 分支转义、封面 `src` 转义 |
| ★ 备份导入事务化 | `importBackup` BEGIN/COMMIT/ROLLBACK 包裹；只处理备份中出现的表（部分备份不再清空缺失表）；空/无法识别备份 no-op |
| ★ mood_check 反馈环 | `skip('mood_adjust')` 不再写入 feedback_events（写侧）；mood_check/radio-session 查询排除 `mood_adjust`（读侧清洗历史数据） |
| ★ LLM 本地时间 | context.js env 槽 `toISOString()`（UTC，时区错位 8h）改为本地时间含星期 |
| ★ 退役与清理 | plays 表（v3.3 起零读写）从 SCHEMA/索引/claimLegacyData 移除，旧库启动 DROP，守卫测试+README 同步；删除 preload.js（唯一 electron 依赖的死代码）及 healthCheck/loginByEmail/getSongUrl/getLyric 等 13 个无引用导出 |
| ★ main.js 去重 | `applyLoginSession()` 收敛 5 处 UID 设置块；`loginWithCookie()` 合并两个 80 行级重复 Cookie 登录端点；`intParam()` 修复 limit/page NaN；SSE 广播无客户端时跳过；/api/nl 不回传堆栈 |

**v3.11.0 流式输出**：

| 改动项 | 说明 |
|--------|------|
| ★ 传输层 | `client.js` 新增 `chatStream(messages, opts, onRawDelta)`：OpenAI SDK `stream:true` for-await 聚合，请求级超时放宽 120s（默认 30s 会截断长生成）；重试/兜底由上层编排 |
| ★ 增量解码器 | 新增 `layer3-context/say-extractor.js`：状态机定位顶层 `"say"` 键（字符串内部 say 字样不误触发、误匹配后自愈），解码 `\n \"` `\uXXXX`（代理对安全截断），任意 chunk 切分结果一致；只在新内容到达时输出累计文本（闭合后不重复吐全文） |
| ★ callLLM 流式优先 | `onSay` 存在时走 stream 路径：partial 以 `(累计文本, {stream:true, final:false})` 推送 → `parseDecision` → `(完整 say, {stream:true, final:true})` 收尾；流式抛错回退整包 `chat()`（自带 3 次重试）→ rules 兜底不变；返回值增加 `sayEmitted` |
| ★ SSE 协议 | `nl-say` payload 增 `stream/final` 标志（main.js `/api/nl`、`/api/radio/next` 透传；radio-continue.js 二参透传，向后兼容） |
| ★ 前端 | `addChat` 返回 `.msg-text`；`_streamSayTextEl` 气泡复用增量更新（textContent 天然转义）；final/整包时定稿并触发一次 `speakReply`（TTS 不逐 delta 朗读） |

**验证**：

- `npm run test:run` → 12 文件 / **58 用例全部通过**（新增 say-extractor 11 用例 + deepseek 流式契约 6 用例）
- `node --check` 全部改动文件通过；启动冒烟 `/api/status` 正常、无 key 环境 `/api/nl` 走 rules 兜底链路无异常
- 流式回退链单测覆盖：未出字即挂→整包不重复推送；中途挂（已出 partial）→整包补发 final 修正
- 真机验收（有 API key 环境）：首句播报 <1.5s、卡片/播放不回归待用户侧确认

---

### 1.5 v3.10.3–v3.10.4 — 测试体系补齐 + 清理 + E2E 发现缺陷修复（2026-12-17）

**版本类型**：测试 + 重构清理 + Bug修复

| 改动项 | 说明 |
|--------|------|
| ★ 单元测试补齐 | 新增 `tests/radio-session.test.js`（候选加权/反馈排除/会话持久化 5 用例）、`tests/backup.test.js`（导出/导入/坏行/UID 重映射 3 用例）、`tests/similar-and-radio-continue.test.js`（similar 3 + 自动续播 3 用例）、`tests/playback-intent.test.js`（数字解析/指令/自动续播条件 6 用例）；删除已退役 genre-map 测试 |
| ★ 可重复 E2E 脚本 | 新增 `tests/e2e/run-e2e.mjs`（`npm run test:e2e`）：自动检查/启动本地服务、备份并恢复 `state.db`、使用系统 Chrome/Edge（puppeteer-core）执行真实点击回归 20 用例，截图输出到 `tests/e2e/artifacts/`；包含静音 fake-mic ASR、真实语音 WAV（DeepSeek TTS 生成，修复流式 WAV data size=0xFFFFFFFF 时长解析）ASR 点击、备份导出下载 + `filechooser` 导入 UI 自动化 |
| ★ 死代码清理 | 删除 `layer1-external/distiller/` 离线参考目录及 `tests/genre-map.test.js`；删除 `user-data.js` 中 `fetchPlaylists` / `fetchHistory` / `recordPlaylistSync` |
| ★ 历史表清理 | `state.js` 移除 `taste_profile` / `genre_cache` / `ncm_playlist_sync` 建表与迁移代码，启动时 `dropRetiredTables()` DROP 历史表并清除数据；`claimLegacyData`、clear-cache 同步移除引用；导出 `SCHEMA`/`DBWrapper` 供单测复用 |
| ★ 模块抽离 | 新增 `layer2-local-brain/backup.js`、`radio-continue.js`、`layer1-external/music/similar.js`、`electron/renderer/playback-intent.js`（UMD，renderer 与单测共用）；`main.js` 端点改为调用模块 |
| ★ 同步状态兜底 | `/api/user/info` 返回 `syncStatus/lastSyncAt/isSyncing`；前端初始化在页面晚于启动同步连接时展示“✅ 网易云数据已同步”或“⏳ 正在同步…”并避免与 SSE `sync-start` 重复 |
| ★ E2E 发现缺陷 1 | 语音/文字“下一首/切歌/换一首”被重构为 action='next'，后端仅支持 'skip' → 改为返回 `{type:'control',action:'skip'}` |
| ★ E2E 发现缺陷 2 | `play-command pause`/切歌使用未清理的 400ms `setTimeout`，快速 pause→resume 或切歌时旧定时器会把新播放暂停；新增 `clearPauseTimer()` + `schedulePauseAfterFade()` 在所有 play/resume/切歌前取消旧定时器 |
| ★ 文档修正 | `REQUIREMENTS.md` 清理“蒸馏摘要/双界面/隐私只传统计摘要/CLI”等旧描述（历史版本行显式标注退役/移除），重写价值主张与功能模块状态，补充 §0.3 排期：v3.11.0 流式输出（12-20）、v3.11.1 场景模板+探索度（12-23）、v3.11.2 电台历史统计可视化（12-25）、v4.0.0 QQ 备选音源/云同步（01-15） |

**验证**：

- `npx vitest run` → 8 文件 / **33 用例全部通过**
- `npm run test:e2e` → **20/20 通过**（约 70~110s，服务自动停止、`state.db` 自动恢复；截图见 `tests/e2e/artifacts/<timestamp>/`）
- 覆盖：启动恢复 + 同步状态兜底、手动同步单条无蒸馏、开关持久化、AI 推荐卡片、卡片♡、单曲播放去重、文字点播/暂停/继续/下一首/越界、播放全部+队列面板、TTS ducking、换一批、今日推荐、搜索、音量/seek、备份导出下载+文件选择器导入、自动续播、刷新恢复、数据一致性、控制台 0 error、静音 ASR、真实语音 ASR 点击识别“播放收藏”并执行
- 清理后无残留 `distiller/taste_profile/genre_cache/ncm_playlist_sync` 运行引用；旧 `state.db` 启动自动 DROP 历史表

---

### 1.6 v3.10.1–v3.10.2 — 浏览器自动化回归测试发现的问题修复（2026-12-16）

**版本类型**：Bug 修复

**背景**：按自动化测试循环要求，启动本地服务并使用内置浏览器对全部已完成模块执行 3 轮点击回归测试，覆盖登录会话恢复、自动同步、AI 推荐、卡片喜欢/播放、语音点播指令、自动续播、换一批、今日推荐、搜索、队列面板、音量/进度、备份导出、数据一致性等。

| 问题 | 根因 | 修复 |
|------|------|------|
| TTS 播报结束后背景音乐停在暂停状态（服务端状态 playing，页面音频 paused） | `speakReply()` 播报前调用 `audioPlayer.pause()`，播报结束在异步回调中 `audioPlayer.play()` 被浏览器自动播放策略拒绝（无用户手势），`_ttsResumeMusic` 被清空后无法重试 | ★ v3.10.1：改为音量 ducking（播报时 `duckMusicForTts()` 将音乐音量压到 ≤0.15，播报结束 `finishTts()` 恢复原音量），不再暂停/恢复音频流 |
| 播放中刷新页面后 UI 显示播放中（暂停图标），但 `audioPlayer.src` 为空、无声音；点击按钮无法正常恢复 | 后端 player 状态保存在内存中为 playing；前端刷新后丢失 `play-command` 推送的音频 URL，SSE `player-state` 又每秒覆盖 UI 为 playing | ★ v3.10.2：页面初始化 `restorePlayerFromQueue()` 从 `/api/player/queue` 取回当前歌曲 `url` 设置到 `audioPlayer.src`，并将服务端状态同步为 paused；用户点击播放按钮即可恢复 |
| 测试脚本断言备注 | 队列面板首次打开异步拉取 `/api/player/queue`，需等待渲染完成 | 非产品缺陷；回归脚本等待 DOM 渲染后断言通过 |

**验证**：修复后重新打开页面执行 Round 3 完整回归，TTS ducking（播报中 paused=false/vol=0.15，结束 paused=false/vol=0.4）、刷新恢复当前歌曲并点击播放恢复、AI 推荐、卡片♡/▶、语音/文字点播、暂停/继续/下一首、全部播放、自动续播、换一批、今日推荐、搜索、队列面板、音量/进度、备份导出、数据一致性（3279=3279）全部通过；浏览器控制台 0 error / 0 warn。

---

### 1.7 v3.8.4–v3.10.0 — 电台闭环 / GUI 增强 / 种子电台 / 备份与控制（2026-12-16）

**版本类型**：功能增强 + Bug修复

**核心目标**：完成 Loop #6–#9：补齐电台核心体验闭环（喜欢反馈、自动续播、语音控台），增强 GUI 播放体验，加入更多推荐方式与灰歌兜底，并支持跨设备备份迁移。

| 改动项 | 版本 | 说明 |
|--------|------|------|
| ★ 卡片直接喜欢 ♡ | v3.8.4 | `player.toggleLocalLike(track)` + `POST /api/likes/toggle`；推荐卡片新增 ♡ 按钮，写入/移除 `local_likes` 并记录 `feedback_events(like)`，不播放也能收藏 |
| ★ 反馈驱动调权 | v3.8.4 | `radio-session.js` 新增 `getPreferenceSignals()`：`local_likes`/最近 like 艺人加分，最近 skip/dislike 一次降权、连续 ≥2 次且未被喜欢过则从收藏候选中排除；`getLikedSample()` 按分数稳定排序（同分保持随机） |
| ★ 电台自动续播 | v3.8.4 | 新增 `POST /api/radio/next`（延续当前氛围生成下一批）；`/api/player` 新增 `enqueue_list`（解析后追加队列不打断当前播放；空闲则自动开播）；前端输入栏新增 📻 连播开关（localStorage 持久化，默认开），曲目 `ended` 且队列为空时自动调用续播并追加播放 |
| ★ 语音指令增强 | v3.8.4 | 新增“换一批 / 来点别的 / 来点新的”（生成新一批并自动播放）、“播放常听的 / 播放收藏 / 随机播放”（`/api/player/load-ncm`） |
| ★ P0-8 Cookie 离线策略 | v3.8.5 | `cookie-store.verifyCookie()` 记录 `ncm.cookie_check`；网络错误时用缓存有效性，离线超过 72h 强制重新验证；`/api/user/info` 返回 `online` 与 `offlineHours`；`/api/check-login` 同步适配 |
| ★ 今日推荐面板 | v3.8.5 | 歌曲库筛选新增「📻 今日推荐」：`loadDailySongs()` 读取 `/api/daily` 展示今日推荐歌曲与网易云推荐歌单名称，点击即播 |
| ★ GUI 播放体验 | v3.9.0 | 音量滑块（`audioPlayer.volume` + localStorage）、进度条点击 seek、播放队列面板（点击 `#queue-badge` 展开当前/待播列表）、Aurora 登录背景渐变动效 |
| ★ 种子电台 | v3.10.0 | 新增 `GET /api/similar?song_id=&limit=`（基于 `simi_song`）；语音「播放类似的 / 来点相似的」以当前播放/最近推荐歌曲为种子获取相似歌曲并播放（无种子时回退 LLM 换一批） |
| ★ 灰歌替代兜底 | v3.10.0 | `/api/player` `play` 在原曲无直链时自动搜索同名版本并尝试其他 song_id，提升不可播歌曲覆盖率 |
| ★ 跨设备备份 | v3.10.0 | 新增 `GET /api/backup/export` 与 `POST /api/backup/import`（按当前 uid 导出/恢复 `ncm_songs/local_likes/radio_sessions/messages/feedback_events/daily_*/ncm_sync_state`，不含 Cookie）；顶栏新增 ⬇ 导出 / ⬆ 导入按钮 |
| 修改文件 | `electron/main.js`、`electron/renderer/{index.html,renderer.js,style.css}`、`layer1-external/ncm/cookie-store.js`、`layer2-local-brain/{player.js,radio-session.js}` | |

**验证**：

- `npx vitest run` → 4 files / 15 tests passed；`node --check` 全部通过
- 本地服务实测（`DEEPSEEK_NO_OPEN=1 npm start`）：
  - `/api/user/info` 返回 `online=true, cachedCount=3279`；`POST /api/likes/toggle` 切换 `true → false` 正常
  - `GET /api/similar?song_id=65540&limit=3` 返回 3 首相似歌曲（如 方大同《为你写的歌》）
  - `GET /api/backup/export` 返回全部表统计（`ncm_songs:3279, daily_songs:32, daily_playlists:19, radio_sessions:1 ...`）
  - `POST /api/radio/next {count:2}` 3.2s 返回 2 首带来源标签的续播推荐（收藏池）
- 验证后已恢复本地 `state.db` 备份

---

### 1.8 v3.8.0 — 去蒸馏电台式推荐 + 同步机制重构（2026-12-16）

**版本类型**：重构

**核心目标**：推荐系统不再使用品味蒸馏画像，改为「电台会话 + 真实候选池 → LLM 直接编排歌单」；同时解决启动不自动同步、同步重复触发、每次同步重复蒸馏、数据口径不一致与 sql.js 未落盘等数据同步问题。

| 改动项 | 说明 |
|--------|------|
| ★ 去蒸馏（推荐链路） | `window.js`/`context.js` 不再调用 `getTasteProfile`/`profileToContextText`；`deepseek.js` 去除画像依赖；`persona.md` 重写为电台主播规则（候选优先/真实 song_id/source/去重/反馈回避）；`engine.js` 退役（仅保留离线参考），删除仓库遗留 `taste-profile.json` 并加入 `.gitignore`；`/api/taste` 改为即时 SQL 只读统计 |
| ★ 电台会话与候选池 | 新增 `layer2-local-brain/radio-session.js` + `radio_sessions` 表（uid 主键：style/queue/played/last_batch/batch_size）：`buildRadioContext()` 汇总收藏 liked 随机抽样（真实 song_id）+ 每日推荐 + 最近反馈排除 + 已推荐历史；`recordRadioTurn()` 在每轮 NL 后记录已推荐歌曲与电台风格；`parser.js` 增加可选 `style` 字段 |
| ★ Context 重构 | Context 用户槽新增：电台当前状态（风格/已推荐数量/上一批）、最近被跳过/不喜欢歌曲、收藏候选池（带 `[id:xxx]`）、每日推荐候选；保留最近对话/最近红心/环境/用户资料；system 槽仅含 persona |
| ★ 启动恢复会话 + 自动同步 | `main.js` 新增 `restoreSession()`：启动时加载 Cookie + 缓存用户信息 → 设置 currentUID/syncUID/claimLegacyData（即使 Cookie 失效也保留 UID 与缓存）；`boot()` 在 1.5s 后自动触发 `syncNow(uid,{trigger:'startup'})`；`/api/user/info` 返回 cachedCount/lastSyncAt/isSyncing 且不再因 Cookie 校验失败清空 UID；`globalThis._broadcastSSE` 正式注册（scheduler 事件同步恢复） |
| ★ 单飞同步服务 | 新增 `layer1-external/ncm/sync-service.js`：`syncNow()` 按 uid 单飞（并发的启动/登录/手动触发复用同一 Promise），广播 SSE `sync-start` / `sync-done` / `sync-error`；`/api/sync` 与 `/api/sync/smart` 统一走该服务；`syncAll()` 移除蒸馏调用，liked 拉取失败直接抛错（保留旧缓存），每日推荐失败不影响主同步 |
| ★ 同步状态与数据口径 | `ncm_sync_state` 迁移为按 uid 主键（`migrateSyncState`）；初始化时 `cleanupLegacySources()` 清理历史 `playlist:*`/`history` 非 liked 行（本地实测清理 2991 行），所有数量统一为 `liked + uid` 口径；`sync-manager` 的查询/缓存校验/更新全部按 uid 并显式落盘 |
| ★ 落盘可靠性 | `saveToDisk()` 改为原子写（`state.db.tmp` + rename，失败回退直接写）；`writeSongsToDB`/删除远端已移除/`saveCookie`/`clearCookie`/`saveUserInfo`/`clearUserInfo`/`updateSyncState`/clear-cache 后均显式落盘；GUI 主进程增加 SIGINT/SIGTERM `closeDB()`、exit flush 与 60s 定时 flush 兜底 |
| ★ 前端去重与提示 | 删除 `taste-profile` SSE 监听与“🔬 蒸馏完成”消息；新增 `sync-start`/`sync-done`/`sync-error` SSE 监听统一展示一次同步结果；移除网页登录轮询成功后重复的 `syncData()`（统一由 `login-done` 触发一次）；`syncData()` 增加请求期锁且不再自行 addChat 重复消息；初始化欢迎语显示本地缓存数量 |
| 修改文件 | `electron/main.js`、`electron/renderer/renderer.js`、`layer1-external/ncm/{sync-service.js,sync-manager.js,user-data.js,cookie-store.js}`、`layer2-local-brain/{state.js,radio-session.js,deepseek.js,context.js,nl-handler.js}`、`layer3-context/{window.js,parser.js,prompts/persona.md}`、`tests/sync-service.test.js`、`.gitignore`、删除 `layer1-external/distiller/taste-profile.json` |

**验证**：

- `npx vitest run` → 4 files / 15 tests passed（新增 sync-service 单飞/事件/错误 3 用例）
- 本地服务实测（`DEEPSEEK_NO_OPEN=1 npm start`）：
  - 启动日志：`restored cached session — uid=1526854496` → 1.5s 后 `本地缓存 3,279 首 — 启动自动增量同步...` → `fetchLikedSongs: diff — 0 new, 0 removed, 3279 unchanged` → 每日推荐 32 首/19 歌单 → `syncNow: ✓ done (trigger=startup)`，全程无蒸馏日志
  - 迁移：`migrateSyncState` 重建成功；`cleanupLegacySources` 清理 2991 行历史非 liked 来源
  - 接口：`/api/user/info` 返回 `cachedCount=3279, hasCachedSession=true, isSyncing=false`；`/api/taste` 返回 `total_songs=3279` 与 `/api/songs` 口径一致；`/api/sync/status` 为 `status=done, likedCount=3279`
  - 电台推荐：`POST /api/nl {text:"来点适合深夜放松的歌", count:3}` 返回 3 首（候选来自收藏池+每日推荐），`radio_sessions` 写入 `style=夜色慢板` 与已推荐 song_id 列表；`messages` 落库
- 测试完成已恢复原 `state.db` 备份（下次启动自动迁移/清理）

---

### 1.9 v3.7.0 — GUI-only 清理 + 推荐系统升级 + 数据正确性修复（2026-12-16）

**版本类型**：重构 + 功能新增

**核心目标**：按产品决策暂停并删除 CLI 版本；修复画像/messages/mood_check 的数据正确性缺陷；接入网易云每日推荐作为真实候选；支持一次推荐 3/6/9 首并增强卡片播放体验。

| 改动项 | 说明 |
|--------|------|
| ★ 删除 CLI | 删除 `bin/`、`layer4-cli/`、仅 CLI 使用的 `layer2-local-brain/router.js`；`scheduler.js` 移除对 `layer4-cli/notifications.js` 的引用（仅保留 SSE 推送）；`package.json` 移除 `bin`、`start:cli` 及 CLI 依赖（chalk/boxen/inquirer/ora/express/electron） |
| ★ P0-5 画像 UID 隔离 | `taste_profile` 表迁移为 `uid` 主键 + `skip_rate/novelty_preference` 列；`saveProfile(profile, db, uid)` 按 UID 写入（仅无 UID 时写兼容文件）；`getTasteProfile(uid)` 按 UID 读取；`claimLegacyData` 认领旧画像；`window.js`/`deepseek.js`/`main.js` 全部传入当前 UID |
| ★ P0-10 对话落库 | `nl-handler.js` 将每轮 user/assistant 消息写入 `messages`（带 uid、trace_id、source）；`context.js` 将最近对话内容按时间正序注入 prompt（不再只显示条数） |
| ★ P0-11 反馈事件 | 新增 `feedback_events` 表；`player.js` 在 skip/like/dislike/toggleLike 时记录事件；`scheduler.js` 的 `mood_check` 改读反馈事件（不再读已废弃的 `plays` 表） |
| ★ 每日网易云推荐 | 新增 `layer1-external/ncm/daily-recommend.js`：调用 `recommend_songs` + `recommend_resource`，按 uid 缓存到 `daily_songs`/`daily_playlists` 表；`syncAll` 同步后自动刷新；新增 `GET/POST /api/daily`；`window.js` 读取缓存注入 Context（含真实 `[id:xxx]` 候选）；`persona.md` 规定画像 60~70% + 每日推荐 30~40%，每首带 `source` 标签（画像/每日推荐/探索） |
| ★ 可变推荐数量 | `/api/nl` 支持 `count`（1~10，前端 3/6/9 下拉选择）；`deepseek.js` 将数量提示追加给 LLM 并按数量调整 `maxTokens`（3 首 4096 / 超过 3 首 8192）；`parser.js` 取消硬编码 `min(3)`，按 `Math.min(3,count)` 兜底补齐并兼容 `source` 字段；GUI 输入栏新增数量选择器 |
| ★ 播放增强 | `playRecommendation` 优先用合法数字 `song_id` 走 `/api/player` 直连，失败才回退 `/api/search`；新增「▶ 播放全部」按钮与 `/api/player` `play_list` 动作（批量解析直链/搜索兜底入队）；卡片显示来源标签；修复多批卡片播放按钮串号问题 |
| 修改文件 | `electron/main.js`、`electron/renderer/{index.html,renderer.js,style.css}`、`layer1-external/{brain/speech.js,distiller/engine.js,ncm/{daily-recommend.js,loader.js,user-data.js},voice/tts.js}`、`layer2-local-brain/{state.js,scheduler.js,player.js,nl-handler.js,deepseek.js,context.js,tts.js}`、`layer3-context/{window.js,parser.js,prompts/persona.md}`、`tests/parser.test.js` |

**验证**：

- `npx vitest run` → 3 files / 12 tests passed（含新增 parser 可变数量 4 用例）
- `node --check` 全部修改模块通过
- 本地服务实测（`DEEPSEEK_NO_OPEN=1 npm start`）：
  - 旧 `taste_profile` 表自动迁移为 uid PK 表，原画像由登录用户认领（uid=1526854496, total=5873）
  - `POST /api/nl {text, count:6}` → 返回 6 首带 `source` 的推荐（LLM 模式，17s）；user/assistant 消息成功写入 `messages`
  - `POST /api/daily` → 缓存 30 首每日推荐歌曲（`daily_songs`），歌单接口偶发 301 错误已做容错不影响主流程
- `config/secrets.json` 已配置 DeepSeek Key（未入库）

---

### 1.10 v3.6.2 — GUI 语音对话：DeepSeek ASR + TTS（2026-12-16）

**版本类型**：功能新增

**核心目标**：实现“语音输入 → 大模型对话 → 语音朗读回答”的完整语音对话链路。语音识别走 DeepSeek ASR（`POST /v1/tools/asr`），回答播报走 DeepSeek TTS（`POST /v1/tools/tts`），API Key 复用本地 `config/secrets.json`，不暴露到前端。

| 改动项 | 说明 |
|--------|------|
| ★ 新增 `layer1-external/brain/speech.js` | `recognizeSpeech()`（multipart `file`，16-bit PCM WAV / Ogg Opus，≤8MiB / ≤120s）与 `synthesizeSpeech()`（JSON `text/voice_id/format=wav`，返回 WAV Buffer）；`brain/client.js` 导出 `getSecrets()` |
| ★ 后端 API | `electron/main.js` 新增 `POST /api/asr`（原始 WAV 二进制 body）与 `POST /api/tts`（返回 `audio/wav`）；请求体收集改为 Buffer，支持 `audio/*` 原始体，请求体上限 12 MiB |
| ★ 前端语音输入 | `index.html` 输入栏新增 🎤 按钮；`renderer.js` 用 `getUserMedia` + `ScriptProcessor` 采集 PCM → 编码 16-bit 单声道 WAV → `POST /api/asr` → 自动填入并发送；再次点击结束，最长 60s 自动结束，识别中禁用按钮 |
| ★ 前端语音播报 | 输入栏新增 🔊 开关（localStorage 持久化，默认开）；SSE `nl-say` 自动调用 `speakReply()` → `POST /api/tts` 播放 WAV；播报时暂停背景音乐、结束恢复；DeepSeek TTS 失败自动降级浏览器 `speechSynthesis` |
| ★ 本地 TTS 链修复 | `layer1-external/voice/tts.js` 改为 DeepSeek TTS 首选，修复 edge-tts v1.0.1 导入错误（`edge-tts/out/index.js` 导出 `tts()` 而非 `EdgeTTS`）；`layer2-local-brain/tts.js` 缓存扩展名改 `.wav`，CLI 朗读同步可用 |
| ★ 可测试性 | `electron/main.js` 支持 `DEEPSEEK_NO_OPEN=1` 跳过自动打开浏览器 |
| 修改文件 | 新增 `layer1-external/brain/speech.js`；修改 `brain/client.js`、`electron/main.js`、`electron/renderer/{index.html,renderer.js,style.css}`、`layer1-external/voice/tts.js`、`layer2-local-brain/tts.js`、`.gitignore` |

**验证**：

- `node --check` 检查 `main.js` / `renderer.js` / `speech.js` / `client.js` 全部通过
- 启动本地服务实测：`POST /api/tts` 返回 `200 audio/wav`（RIFF 头）；把该音频 `POST /api/asr` 返回 `{"success":true,"text":"你好，这是Depodio语音对话测试。","duration_ms":3120}`
- `config/secrets.json` 已写入 `DEEPSEEK_API_KEY`（已被 `.gitignore` 忽略，未入库）

---

### 1.11 v3.6.1 — 音质降级链与二维码登录修复（2026-12-16）

**版本类型**：Bug 修复（UPDATE-LOOP #2）

**核心目标**：修复 `song_url_v1` 失败时降级到 `song_url` 必然抛 ReferenceError 导致音质降级链断裂的问题，以及二维码登录 `credential` 兜底路径对 `const` 重赋值必然抛错的问题。

| 改动项 | 说明 |
|--------|------|
| ★ P0-3 降级链修复 | `loader.js` 补导出 `song_url`；`netease.js` 顶部 import 补 `song_url`，`song_url_v1` 抛错时可真正降级到 `song_url({ br })` |
| ★ P0-4 const 重赋值 | `account.js` 二维码登录 `fullCookie` 由 `const` 改为 `let`，`cookie` 为空时可用 `credential` 兜底 |
| ★ 单测 | 新增 `tests/netease-url.test.js`：v1 抛错时降级 song_url 成功返回可播地址、无效 songId 直接返回 `invalid_id` |
| ★ 测试配置 | 新增 `vitest.config.js`（`fileParallelism: false`），规避 Windows 并行 worker 写临时缓存偶发 EPERM |
| 修改文件 | `layer1-external/ncm/loader.js`、`layer1-external/music/netease.js`、`layer1-external/ncm/account.js`、新增 `tests/netease-url.test.js`、`vitest.config.js` |

**验证**：`npx vitest run` → 2 files / 8 tests passed。

---

### 1.12 v3.6.0 — 流派补齐链路修复（2026-12-16）

**版本类型**：Bug 修复 + 测试补齐（UPDATE-LOOP #1）

**核心目标**：修复品味蒸馏的第三级兜底链路（静态表 → DB 缓存 → NetEase API 查艺人标签）中两个导致 API 兜底永远失效的缺陷，让未命中静态表的艺人也能正确归类流派，提升画像与 LLM 推荐理由的具体性。

| 改动项 | 说明 |
|--------|------|
| ★ P0-1 TDZ 修复 | `genre-map.js` `lookupViaAPI` 中 `getCookie()` 在原实现里先调用、后动态 import，触发 `Cannot access 'getCookie' before initialization` 并被 catch 吞掉；改为函数开头先 import 再调用 |
| ★ P0-2 补导出 | `loader.js` 补导出 `artist_detail`，修复 `genre-map.js` 调用 `artist_detail` 时必然 TypeError 的问题 |
| ★ 最小单测 | 新增 `tests/genre-map.test.js`：静态映射命中、大小写不敏感、空艺人、API 兜底（mock `getCookie`/`search`/`artist_detail`）、无 cookie 降级、艺人名不匹配，共 6 用例全绿 |
| 修改文件 | `layer1-external/distiller/genre-map.js`、`layer1-external/ncm/loader.js`、新增 `tests/genre-map.test.js` |

**验证**：

- `npx vitest run` → 1 file / 6 tests passed
- `node layer1-external/distiller/test-distill.mjs` → 蒸馏通过（215 首 / 10 流派；本地 `state.db`/`taste-profile.json` 已于运行前备份并在运行后恢复）
- `import { artist_detail } from './layer1-external/ncm/loader.js'` → `function`

---

### 1.13 v3.3 — 数据源隔离与同步重构（2026-07-03 晚）

**版本类型**：重构

**核心目标**：实现网易云外部数据与平台内部数据的绝对隔离，移除历史/歌单模块，重构同步为增量差异。

| 改动项 | 说明 |
|--------|------|
| ★ 新增 `local_likes` 表 | 平台内喜欢列表，PK: `(song_id, uid)`，与网易云 `ncm_songs` 完全隔离 |
| ★ "全部歌曲"仅网易云 | `getCachedSongs` 仅返回 `ncm_songs` 中 `source='liked'` 的歌曲 |
| ★ "我喜爱的"仅平台内 | 红心按钮写入 `local_likes` 表，不触碰 `ncm_songs` |
| ★ 移除历史模块 | 删除 History Tab/面板/`loadHistory`/`/api/history`/`recordPlay`/`recordEndPlay`/`getHistory` |
| ★ 移除歌单功能 | `syncAll` 不再调 `fetchPlaylists`，下拉框移除歌单选项 |
| ★ 增量差异同步 | `fetchLikedSongs` 重写：云端ID vs 本地ID对比 → 仅拉新增详情 + 删除云端已移除的本地记录 |
| ★ AI 上下文改源 | `window.js` 从 `plays` 表改为 `local_likes` 表读取用户喜好 |
| 修改文件 | `state.js`、`player.js`、`sync-manager.js`、`user-data.js`、`main.js`、`renderer.js`、`index.html`、`window.js`（共8个） |

**数据流架构**：

```
┌─────────────────────────────────────────────────────────┐
│ "全部歌曲"列表（网易云外部数据）                          │
│   ncm_songs 表 (source='liked')                         │
│   ← 同步按钮：增量差异拉取（仅新增 + 删除已移除）          │
│   ← getCachedSongs() / /api/songs                       │
├─────────────────────────────────────────────────────────┤
│ "我喜爱的"列表（平台内部数据）                            │
│   local_likes 表 (PK: song_id+uid)                     │
│   ← 红心按钮：toggleLike() 写入/删除                     │
│   ← getLocalLikes() / /api/local-likes                  │
│   ← 严格隔离：不触碰 ncm_songs                           │
└─────────────────────────────────────────────────────────┘
```

**增量差异同步流程**：

```
点击"同步数据" → smartSync(force:true, uid)
  │
  ├─ fetchLikedSongs(uid)
  │    ├─ 1. likelist API → 获取云端全量 liked song ID 列表
  │    ├─ 2. SELECT song_id FROM ncm_songs WHERE source='liked' AND uid=? → 本地已有 ID
  │    ├─ 3. diff: newIds = 云端有但本地没有 / removedIds = 本地有但云端没有
  │    ├─ 4. 仅对 newIds 调 song_detail 批量拉取详情 → INSERT OR REPLACE
  │    └─ 5. 对 removedIds 执行 DELETE FROM ncm_songs
  │
  ├─ distill(db) → 触发蒸馏引擎
  └─ 继续原有业务流程（loadSongs 刷新列表）
```

---

### 1.14 v3.4 — 展示与播放分离（2026-07-12）

**版本类型**：重构

**核心目标**：解决网易云 API 超时导致 LLM 推荐结果全部无法展示的核心问题。将"推荐展示"与"歌曲播放"彻底分离，LLM 返回结果通过 SSE 实时推送前端，不再等待网络解析。

**背景**：`resolvePlayableTracks` 对每首歌串行执行最多 43 次网易云 API 调用（5 种音质 × 2 接口 × 3 层降级 × 3 首歌），遇到网络波动时全部超时 → 用户看不到任何推荐。

| 改动项 | 说明 |
|--------|------|
| ★ `nl-handler.js` 极简化 | 从 ~400 行精简到 ~80 行（-80%），删除 `resolvePlayableTracks`/`preferenceSearch`/`directSearch` 等 5 个函数 |
| ★ 展示优先 | LLM 返回 → 立即 SSE 推送 DJ 播报 + 推荐理由 + 赏析卡片，1-2 秒必成功 |
| ★ DeepSeek API 优化 | 移除 `healthCheck` 预检（每次浪费 1 token + 500ms），直接调用 `brainChat`（内置 3 次重试） |
| ★ 静态 fallback | `fallbackRules` 重写为纯本地模式，从蒸馏画像提取 top 艺人/流派生成推荐，零网络依赖 |
| ★ `maxTokens` 翻倍 | 默认 2048 → 4096，确保 3 首歌完整 intro 不被截断 |
| ★ `persona.md` 规范 | "严格 JSON" → "严格 json object"，满足 DeepSeek JSON mode 要求 |
| 修改文件 | `nl-handler.js`、`deepseek.js`、`brain/client.js`、`main.js`、`renderer.js`、`repl.js`、`persona.md`（共 7 个） |

**数据流（修复后）**：

```
用户输入 → callLLM (无 healthCheck) → buildContextWindow → brainChat (3次重试)
  → parseDecision → SSE nl-say → 前端 DJ 问候 ✅
  → parseDecision → SSE nl-decision → 前端推荐理由 + 赏析卡片 ✅
  → API 响应 → 状态确认 ✅
  （全程不触及网易云 API）
```

---

### 1.15 v3.5 — LLM 推荐链路全面修复（2026-07-12）

**版本类型**：Bug 修复 + 功能增强

**核心目标**：修复推荐歌曲仅返回 1 首、卡片不渲染、TDZ 死区等 6 项核心 Bug。

| 改动项 | 说明 |
|--------|------|
| ★ `parser.js` 完整重写 | `song_id` 兼容 `z.union([z.string(), z.number()])`；新增 `ensureMinSongs()` 强制 ≥3 首；兜底文案独立化 |
| ★ TDZ 死区修复 | `repl.js` `onTracks` 回调访问未初始化的 `result` 变量 → 改为回调参数 `(tracks, decision, mode, latency)` |
| ★ 卡片渲染修复 | `showAppreciationCards` 移除 `if (!hasReason && !hasIntro) return` 严格过滤；`nl-say` SSE 事件新增前端监听 |
| ★ `repl.js` 适配 | 移除 `result.tracks` 引用和网易云搜索 fallback |
| ★ HTTP 容错 | `handleAPI` Promise rejection 加 `.catch()` 防止 unhandled rejection |
| 修改文件 | `parser.js`、`repl.js`、`nl-handler.js`、`main.js`、`renderer.js`（共 5 个） |

**修复的 6 项 Bug**：

| Bug | 描述 | 修复方式 |
|-----|------|----------|
| Bug7 | `Cannot access 'result' before initialization` | `onTracks` 回调改用传入参数 |
| Bug8 | DJ 播报从不显示 | 新增 `nl-say` SSE 监听器 |
| Bug9 | 推荐卡片不渲染 | 移除严格 `hasReason && hasIntro` 过滤 |
| Bug10 | 仅返回 1 首歌曲 | `maxTokens 4096` + `ensureMinSongs()` 补齐 |
| Bug11 | `song_id` 数字被拒收 | Zod schema 兼容 number/string |
| Bug12 | DeepSeek JSON mode 不稳定 | prompt 加入小写 "json object" 关键词 |

---

### 1.16 v3.5.1 — 推荐卡片播放按钮（2026-07-13）

**版本类型**：功能增强

**核心目标**：LLM 推荐 3 首歌后，卡片只有歌名/理由/赏析却没有播放按钮，推荐到播放的链路断裂。每张推荐卡片右侧新增 ▶ 播放按钮，点击后搜索 "艺人 歌名" 并立即播放。

**背景**：v3.4 实现了展示与播放分离，LLM 推荐结果通过 SSE 1-2 秒即时推送。但 `showAppreciationCards()` 丢弃了 `song_id`，卡片仅为纯文本，用户看完推荐后还需手动复制歌名去搜索框搜索——体验断裂。

| 改动项 | 说明 |
|--------|------|
| ★ 推荐卡片播放按钮 | `showAppreciationCards()` 每张卡片 header 右侧新增 `▶` 按钮（`.appreciation-play-btn`） |
| ★ 搜索即播放 | `playRecommendation(index)` → `GET /api/search?q=艺人+歌名` → 取第一条结果 → `POST /api/player` |
| ★ 三态按钮反馈 | ⏳ 搜索中（disabled 防双击）→ ✓ 成功（绿色高亮）→ ✗ 未找到 → 1.5s 后恢复 ▶ |
| ★ 静默失败提示 | 搜索无结果时聊天区追加 `⚠ 未找到：艺人 - 歌名`，不弹窗打断 |
| ★ 全局状态缓存 | `_recommendationTracks` 在 SSE `nl-decision` 事件中缓存，供按钮回调使用 |
| 修改文件 | `renderer.js`（+35行）、`style.css`（+13行） — 零后端改动 |

**数据流**：

```
LLM 推荐 3 首歌 → SSE nl-decision → 卡片即时渲染（1-2s）
                                  └→ 每张卡片右侧 ▶ 按钮

用户点击 #2 的 ▶
  → ⏳（disabled）
  → GET /api/search?q=艺人+歌名
  → ✓ → POST /api/player { action:'play', payload: results[0] }
        → 聊天区 "▶ 艺人 - 歌名" → Now Playing 栏更新
  → ✗ → 聊天区 "⚠ 未找到：艺人 - 歌名"
  → 1.5s 后 ▶ 恢复
```

---

### 1.17 v3.2 — 全模块 UID 数据隔离（2026-07-03 晚）

**版本类型**：Bug修复 + 架构增强

**核心目标**：修复游客/多账号场景下数据串扰的 6 个核心 Bug，实现全模块按 UID 隔离存储。

| 改动项 | 说明 |
|--------|------|
| ★ 三表加 `uid` 列 | `plays`/`messages`/`ncm_songs` 新增 `uid` 字段，按用户隔离 |
| ★ `ncm_songs` 复合主键 | 从 `(song_id, source)` 升级为 `(song_id, source, uid)` 三字段 |
| ★ Schema 迁移 | `migrateUidColumns()` 自动为旧库添加 uid 列 + 重建 ncm_songs 表 |
| ★ 遗留数据认领 | `claimLegacyData(uid)` 首次登录时将 uid=NULL 的旧数据归属当前用户 |
| ★ player UID 上下文 | `setCurrentUID()`/`getCurrentUID()`，所有 DB 操作按 UID 过滤 |
| ★ 后端登录态拦截 | `/api/history`、`/api/songs`、`/api/songs/count`、`/api/sync`、`/api/sync/smart` 5 个接口加 UID 校验 |
| ★ 游客数据保护 | `recordPlay` 检查 UID，游客模式不写 plays 表 |
| ★ 前端守卫修复 | `loadSongs` 守卫逻辑修正（原判断反了），skip-login 清空展示层 |
| ★ AI 上下文隔离 | `window.js` 查询 `plays`/`messages` 按 UID 过滤 |
| 修改文件 | `state.js`、`player.js`、`sync-manager.js`、`user-data.js`、`main.js`、`renderer.js`、`window.js`（共7个） |

**修复的 6 个 Bug**：

| Bug | 描述 | 修复方式 |
|-----|------|----------|
| Bug1 | 游客模式历史页面展示上一用户播放记录 | 后端拦截 + UID 过滤 + 前端守卫 |
| Bug2 | 游客播放歌曲写入上一用户 plays 表 | `recordPlay` 检查 UID |
| Bug3 | 游客看到上一用户聊天会话 | 前端清空 + `window.js` 按 UID 过滤 |
| Bug4 | 游客看到上一用户歌曲库 | 前端守卫修复 + 后端拦截 |
| Bug5 | 全模块无 UID 数据隔离 | 三表加 uid 列 + 所有读写按 UID 过滤 |
| Bug6 | 无全局登录态数据读取拦截 | 5 个接口统一前置校验 |

---

### 1.18 v3.1 — 功能增强（2026-07-03 白天）

**版本类型**：功能增强

**核心目标**：完成数据存储、播放器、LLM 推荐、语音调度、UI 重构五大模块增强，借鉴 Mineradio 架构进行核心能力迁移。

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
| ★ 历史记录面板 | `plays` 表持久化 → `/api/history` → GUI 历史Tab（注：v3.3已移除） |
| ★ 流派映射修复 | 修复 DB 缓存永不命中的 Promise 问题，限流并发3+800ms延迟 |
| ★ 播放器修复 | PowerShell 脚本语法修复，增加 stderr 错误捕获 |
| 新增文件 | `sync-manager.js`、`nl-handler.js`、`docs/MINERADIO-ANALYSIS.md`、`docs/BUGFIX-PLAN.md` |
| 借鉴 Mineradio | 音频代理模式、5级音质降级、gainNode淡入淡出、mapSongRecord规范化 |

---

### 1.19 v3.0 — Mineradio 方案迁移（2026-06-30）

**版本类型**：功能增强

**核心目标**：迁移 Mineradio 网易云接入方案，引入 Puppeteer 自动登录规避 API 风控。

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

**v3.0.1 修补**（2026-07-01）：CLI Puppeteer 网页登录支持、文档审计校正（双模式确认已实现）。

---

### 1.20 v2.2 — GA 正式版（2026-06-30）

**版本类型**：GA（General Availability，正式发布版）

**核心目标**：在 v2.0 架构基础上补齐核心能力，达到正式发布标准。

| 特性 | 说明 |
|------|------|
| ★ 四层架构 | 完整实现 layer1~layer4 全部分层，模块边界清晰 |
| ★ 蒸馏引擎 | 8 步统计聚合：ncm_songs → 流派映射（550+ 艺人静态 + API 三级查询）→ 归一化 → top_artists → 时段偏好 → 心情聚类 → skip_rate → taste_profile |
| ★ 双模式界面 | CLI 终端（readline + chalk + ANSI Banner）+ 桌面 GUI（Express + SSE + 浏览器窗口） |
| 品味蒸馏 | 从"收藏了什么、什么时段听什么、跳过了什么"中提取品味特征，自动注入 LLM 上下文 |
| CLI REPL | `DeepAudio>` 交互式终端，15+ 快捷命令（play/skip/like/taste/ncm:login 等） |
| 桌面 GUI | Express HTTP 服务（port 21370）+ SSE 实时推送 + 浏览器窗口，零 Electron 依赖 |
| NL 自然语言 | 用户输入 → Router 分流 → DeepSeek LLM → Decision(Zod) → 播放 + DJ 播报 |
| 播放队列 | 混合来源队列，失败自动跳过 + 同风格替代推荐 |
| 调度系统 | 4 个 cron job：早安规划 / 早间播报 / 心情检测 / 闹钟提醒 |
| 蒸馏验证 | `test-distill.mjs` 342 首 673ms 通过 |
| NL 验证 | `test-nl.mjs` 3/3 LLM 调用通过 |

**与 v2.0 的递进关系**：v2.0 建立了架构骨架，v2.2 在此基础上补齐了**蒸馏引擎**（个性化核心）和**双模式界面**（用户体验核心），达到正式发布标准。

**GA 里程碑意义**：全部 P0+P1 需求实现，四层架构稳定运行，蒸馏引擎 + 双模式界面标志着项目从原型进入正式产品阶段。

---

### 1.21 v2.0 — 架构升级（2026-06-29）

**版本类型**：架构升级（Alpha）

**核心目标**：将 v1.0 单层原型重构为可维护的四层架构，引入数据持久化与上下文管理。

| 特性 | 说明 |
|------|------|
| ★ 四层架构 | `layer1-external`（外部上下文）/ `layer2-local-brain`（本地大脑）/ `layer3-context`（上下文窗口）/ `layer4-cli`（用户界面） |
| ★ sql.js 持久化 | SQLite WASM 引擎，零原生编译依赖，8 张表（messages/plays/ncm_songs/plan/prefs/tts_cache/genre_cache/taste_profile） |
| ★ Context Window 6 槽 | `buildContextWindow()` 自动注入 taste + env + state + user files + trace + source |
| ★ Router 三路分流 | 精确命令 → NL 自然语言 → 降级搜索，统一入口 |
| ★ DeepSeek.js | OpenAI SDK 封装，3 次退避重试（1s/4s/16s），JSON Mode + Zod 校验 |
| ★ Cron 调度 | node-cron 4 个定时任务（morning_plan / morning_brief / mood_check / alarm） |
| ★ 网易云登录 | 手机号 + 二维码扫码双模式，Cookie 持久化到 prefs 表 |
| ★ 数据拉取 | `user-data.js` 分页拉取喜欢/歌单/历史，`INSERT OR REPLACE` 幂等写入 |
| TTS 语音 | Google Translate TTS + Windows SAPI 双引擎降级 |
| 日志 | pino + pino-pretty，敏感字段 redact |

**与 v1.0 的递进关系**：从"能用"升级为"可维护"，建立了项目后续所有版本的四层架构基础。

---

### 1.22 v1.0 — MVP 初始版本（2026-06-28）

**版本类型**：MVP（最小可行产品）

**核心目标**：验证 DeepSeek LLM + 网易云音乐 API 的端到端可行性。

| 特性 | 说明 |
|------|------|
| 单层架构 | 所有逻辑集中在单一入口文件，未做分层隔离 |
| DeepSeek API 对接 | HTTP POST 调用，JSON Mode 返回播放决策 |
| NeteaseCloudMusicApi 集成 | 搜索歌曲 + 获取播放直链（song/url/v1） |
| CLI readline 交互 | 终端 `DeepAudio>` 提示符，支持自然语言输入 |
| 基础播放 | 系统播放器（PowerShell MediaPlayer / ffplay）后台播放 |
| 配置 | `secrets.json` 存储 API Key，硬编码网易云匿名访问 |

**局限性**：无数据持久化、无用户登录、无品味画像、无调度系统、重启丢失所有状态。

---

## 2. 系统架构设计

### 2.1 整体分层（已实现）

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

### 2.2 两种模式的数据流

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

### 2.3 部署形态
- **单进程**本地服务，双模式切换
- `npm start` → 启动 HTTP 服务 (port 21370) + 自动打开浏览器
- `npm run start:cli` → 纯终端 REPL 模式
- 两种模式共享同一套底层代码（layer1/layer2/layer3）

### 2.4 当前目录结构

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
│   ├── player.js                      #   后台播放+队列+★v3.3: local_likes喜欢逻辑
│   ├── state.js                       #   SQLite (sql.js) 10张表 ★v3.2: uid隔离 ★v3.3: local_likes表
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

## 3. 技术栈（实际）

| 层 | 技术 | 说明 |
| --- | --- | --- |
| 桌面 GUI 后端 | Node.js http + SSE | 零依赖 HTTP 服务，端口 21370 |
| 桌面 GUI 前端 | Vanilla HTML/CSS/JS | 现代极简深色主题 + LED时钟，fetch + EventSource |
| CLI 终端 | Node.js readline + chalk + ANSI | 256 色，Banner 顶部常驻 |
| 运行时 | Node.js 22 LTS (v22.20.0) | ESM 模块 |
| 数据库 | sql.js (WASM) | 零原生依赖，兼容 better-sqlite3 API |
| LLM | DeepSeek deepseek-flash / V4.1-Flash-1214（OpenAI SDK） | JSON Mode，3 次退避重试，流式/整包双路径 |
| 音乐源 | NeteaseCloudMusicApi v4.32 | CJS→ESM 桥接 |
| ★ 网页登录 | puppeteer-core v25.2 | 使用系统Chrome/Edge，自动读取Cookie |
| 音频播放 | PowerShell MediaPlayer / afplay / ffplay | 系统内置，后台静默 |
| TTS | edge-tts (v3.1+) + Google TTS + Windows SAPI | 三引擎降级，edge-tts 中文优先 |
| 调度 | node-cron | 4 个定时任务 |
| 校验 | zod | Decision JSON 解析+容错 |
| 日志 | pino + pino-pretty | 敏感字段 redact |

---

## 4. 桌面 GUI API 设计

### 4.1 服务端（electron/main.js）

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
| `/api/sync` | POST | 同步数据+触发蒸馏（★v3.2: 需登录，带uid） |
| `/api/sync/smart` | POST | ★v3.1: 智能同步（24h缓存优先，★v3.2: 需登录带uid） |
| `/api/sync/status` | GET | ★v3.1: 同步状态查询 |
| `/api/songs` | GET | ★v3.3: 歌曲列表（source空=网易云全部 / source=local_likes=平台内喜爱） |
| `/api/songs/count` | GET | ★v3.1: 各分类数量（★v3.3: 含 local_likes 计数） |
| `/api/local-likes` | GET | ★v3.3新增: 平台内喜欢列表 |
| `/api/nl` | POST | 自然语言 → LLM → 播放 |
| `/api/player` | POST | 播放控制 (play/skip/pause/like/dislike/toggle_like) |
| `/api/player/queue` | GET | ★v3.1: 播放队列 |
| `/api/player/load-ncm` | POST | ★v3.3: 从网易云缓存加载到队列（仅liked） |
| `/api/status` | GET | 播放器状态 |
| `/api/search?q=` | GET | 搜索歌曲 |
| `/api/song/detail` | GET | 歌曲详情（预留） |
| `/api/song/lyrics` | GET | 歌词（预留） |
| `/api/song/similar` | GET | 相似歌曲推荐（预留） |
| `/api/taste` | GET | 蒸馏画像 |
| `/api/weather` | GET | 天气信息 |
| `/api/events` | GET | **SSE 流** — 实时推送 player-state / login-done / taste-profile / qr-scanned |

### 4.2 SSE 事件

| 事件 | 方向 | 数据 |
| --- | --- | --- |
| `player-state` | Server→Client | `{state, current, queue_length, position_ms, isLiked}` (每秒，★v3.1: 含isLiked) |
| `play-command` | Server→Client | ★v3.1: `{action:'play'/'pause'/'resume', url, track}` — HTML5 Audio 播放指令 |
| `login-done` | Server→Client | `{success, nickname, userId, avatarUrl, method}` |
| `qr-scanned` | Server→Client | `{status, message}` — 二维码已扫码待确认 |
| `taste-profile` | Server→Client | 完整蒸馏画像 JSON |
| `scheduler-event` | Server→Client | ★v3.1: 调度事件推送（morning_brief等） |
| `nl-decision` | Server→Client | ★v3.1: NL推荐理由+模式 |
| `nl-say` | Server→Client | ★v3.1: DJ播报文本 |

---

## 5. 数据库表结构

采用 **SQLite (sql.js WASM)**，11 张表 + DBWrapper 兼容层（v3.10.5 起 `plays` 表退役：v3.3 起零读写，SCHEMA 移除，旧库由启动时 `dropRetiredTables()` 自动 DROP，`cleanup-guards` 守卫测试防复活；更早的 `taste_profile` / `genre_cache` / `ncm_playlist_sync` 已随 v3.10.3 同机制清理）。

| 表 | 说明 |
| --- | --- |
| `messages` | 对话流水（含 `uid` 列，按用户隔离，多轮上下文来源） |
| `ncm_songs` | 网易云歌曲本地镜像（PK=`(song_id,source,uid)`；仅 `source='liked'`，非 liked 历史来源启动时清理） |
| `local_likes` | 平台内喜欢列表（PK=`(song_id,uid)`，与网易云物理隔离） |
| `radio_sessions` | ★v3.8.0: 电台会话状态（uid 主键：风格/已推荐历史/最近批次，供去重与延续） |
| `feedback_events` | ★v3.7.0: 反馈事件（skip/dislike/like，用于 mood_check 与推荐回避；track_end/mood_adjust 不计入用户信号） |
| `daily_songs` | 网易云每日推荐歌曲缓存（按 uid + 日刷新） |
| `daily_playlists` | 网易云每日推荐歌单缓存（按 uid） |
| `ncm_sync_state` | 同步状态（v3.8.0 起按 uid 主键：时间戳/计数/状态/错误信息） |
| `tts_cache` | TTS 缓存索引 |
| `plan` | 调度计划 |
| `prefs` | 用户偏好（含 `ncm.cookie` / `ncm.user` / `ncm.cookie_check`） |

### v3.3 `local_likes` 表结构

```sql
CREATE TABLE local_likes (
  song_id   TEXT    NOT NULL,
  title     TEXT    NOT NULL,
  artist    TEXT    NOT NULL,
  album     TEXT,
  liked_at  INTEGER NOT NULL,
  uid       TEXT    NOT NULL,
  PRIMARY KEY (song_id, uid)
);
CREATE INDEX idx_local_likes_uid ON local_likes(uid);
CREATE INDEX idx_local_likes_time ON local_likes(liked_at DESC);
```

---

## 6. 核心模块

### 6.1 ★ 电台推荐链路（NL → LLM 流式，v3.11.0）

> 蒸馏引擎已于 v3.8.0 退役（distiller/ 目录与 taste_profile/genre_cache 表已删除），推荐改为「电台会话 + 真实候选池」直接由 LLM 编排。

```
handleNaturalLanguage(text, { count, onSay })
  → callLLM({ userInput, count, onSay })
      → buildContextWindow()   电台会话 + 候选池(liked抽样/每日推荐) + 最近对话 + 反馈排除 + 天气
      → 三级链路：
        1) chatStream(stream:true, 120s 超时)          ← 流式优先
           say-extractor 状态机增量解码 "say" 字段
           → onSay(累计文本, {stream:true, final:false})   首句 <1.5s 上屏
        2) parseDecision(raw) → Zod 校验 + 占位补齐
           → onSay(完整 say, {stream:true, final:true})    收尾修正
           → nl-decision 推送卡片（理由/赏析/来源标签）
        3) 流式失败 → 整包 chat()（3 次重试+指数退避）→ 再失败 → fallbackRules（本地候选池）
      → persistConversation()  对话按 uid 落库 messages
      → recordRadioTurn()      已推荐历史/风格写 radio_sessions（供下轮去重与延续）
```

关键文件：`layer2-local-brain/deepseek.js`（调用中枢）、`layer3-context/say-extractor.js`（增量解码器，纯逻辑可单测）、`layer3-context/window.js`（上下文拼装）、`layer3-context/parser.js`（Zod 解析）。

### 6.2 ★ Puppeteer 自动登录服务 (v3.0 新增)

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

### 6.3 音频播放降级链

```
Windows: PowerShell System.Windows.Media.MediaPlayer (后台静默)
macOS:   afplay
Linux:   ffplay -nodisp
```

### 6.4 TTS 降级链

```
1. DeepSeek TTS (v3.10+, 与 GUI 语音对话共用引擎，WAV)
2. edge-tts (中文高质量，国内可用)
3. Google Translate TTS (HTTP GET, 免费)
4. Windows SAPI via temp .ps1 (离线兜底)
5. 全部失败 → 静默，不阻断播放
合成结果按 hash 缓存到 cache/tts/（layer2-local-brain/tts.js）
```

### 6.5 调度任务

| Job | Cron | 行为 |
| --- | --- | --- |
| morning_plan | 0 7 * * * | SSE 推送早安规划（CLI 已移除，仅 GUI 聊天区展示） |
| morning_brief | 0 9 * * * | TTS 早间播报 + 搜应景歌曲入队 |
| mood_check | 0 * * * * | 检测连续跳过 ≥3 首（排除 track_end/mood_adjust，v3.10.5 修复反馈自喂环）→ 切换舒缓风格 |
| alarm | 手动 | TTS 播报提醒 |

### 6.6 anonymous_token 自动刷新 (v3.0 新增)

```
启动时 initBackend():
  → 检查 tmpdir/anonymous_token 文件
  → 如果不存在或长度 < 50
  → 调用 register_anonimous() 获取真实token
  → 写入文件
  → 修复"设备环境异常"问题
```

---

## 7. 安全

**网络暴露面（★ v3.10.5 加固）**

- 服务仅绑定 `127.0.0.1:21370`，不暴露局域网 — API 无鉴权，含清缓存/备份导出等敏感端点
- `/api/audio` 音频代理仅转发 `*.music.126.net` 白名单域名（`electron/audio-proxy.js`，防开放代理 SSRF），客户端中断时取消上游读取
- `/api/nl` 失败响应不回传堆栈（只留日志）；请求体上限 12 MiB，ASR 音频 ≤ 8 MiB

**凭证与数据**

- `config/secrets.json` 存 DeepSeek API Key（已 gitignore），pino redact 敏感字段
- 网易云 Cookie（MUSIC_U）**明文**存本机 `state.db` → `prefs` 表（个人本地应用可接受；不随备份导出——`/api/backup/export` 明确不含 Cookie）
- 手机/邮箱密码仅在登录请求传输时使用，不持久化
- 登录用户数据（歌曲/喜欢/对话/电台会话/同步状态）全部按 uid 隔离；游客模式拦截所有数据读取
- 平台内喜欢（`local_likes`）与网易云数据（`ncm_songs`）物理隔离
- 退出登录保留缓存、清除凭证与用户信息；"清除缓存"独立端点删除全部本地数据
- CI 可选 E2E 的 `E2E_STATE_DB_B64` secret 含完整已登录 state.db（含 Cookie 明文），仅在私有仓库配置

**注入与转义**

- PowerShell 转义以反引号优先（`escapePowerShellString`，防 URL 闭合字符串注入命令；顺序有单测守卫）
- 渲染层统一转义：`esc()` 覆盖元素与属性上下文（含引号），`addChat` 全分支转义，流式气泡用 `textContent` 更新
- SQL 全部参数化（DBWrapper 同步 API），无字符串拼接查询
- Puppeteer 使用系统已安装 Chrome/Edge 独立进程打开网易云官方页面，登录后自动关闭清理

---

## 8. 部署

```bash
npm install
# 编辑 config/secrets.json 填入 DEEPSEEK_API_KEY

# 桌面 GUI 模式（推荐）
npm start                # → 自动打开浏览器窗口

# CLI 终端模式
npm run start:cli        # → DeepAudio> REPL
```

**系统要求**：
- Node.js >= 22 LTS（推荐 v22.20.0+）
- Chrome 或 Edge 浏览器（用于Puppeteer自动登录）
- Windows / macOS / Linux 均可

---

## 9. 测试

### 9.1 单元测试（vitest，`npm run test:run`）

**12 文件 / 58 用例全部通过**（Windows 串行执行，`fileParallelism: false` 规避 EPERM）：

| 测试文件 | 用例 | 覆盖 |
| --- | --- | --- |
| `say-extractor.test.js` | 11 | ★v3.11.0: 流式 say 增量解码（任意切分一致/转义/代理对/误触发自愈/去重） |
| `deepseek-stream.test.js` | 6 | ★v3.11.0: 流式成功/未出字挂/中途挂回退整包/nl-handler sayEmitted 契约 |
| `radio-session.test.js` | 5 | 候选加权/反馈排除/会话持久化 |
| `backup.test.js` | 5 | 导出隔离/UID 重映射/坏行/部分备份不清库/空备份 no-op |
| `playback-intent.test.js` | 6 | 数字解析/指令映射/自动续播条件 |
| `similar-and-radio-continue.test.js` | 6 | similar 截断/异常 + 自动续播参数与回调 |
| `sync-service.test.js` | 3 | 单飞同步复用/失败广播 |
| `cleanup-guards.test.js` | 4 | 死代码不复活/退役表不回归/文档校正守卫 |
| `audio-proxy.test.js` | 3 | ★v3.10.5: 音频代理白名单（SSRF 防护）/Content-Type/头构造 |
| `netease-url.test.js` | 2 | 音质降级链 |
| `parser.test.js` | 4 | Zod 解析/数量补齐/容错 |
| `ps-escape.test.js` | 3 | ★v3.10.5: PowerShell 转义顺序（注入样例守卫） |

### 9.2 E2E 浏览器回归（`npm run test:e2e`）

`tests/e2e/run-e2e.mjs`：自动启停本地服务、备份并恢复 `state.db`、系统 Chrome/Edge 真实点击 **20 用例**（含静音 fake-mic ASR、真实语音 WAV ASR、备份文件选择器导入、同步状态兜底），截图输出 `tests/e2e/artifacts/`。

### 9.3 CI（GitHub Actions）

push/PR 自动跑单测；`workflow_dispatch` 可选 E2E（需 `DEEPSEEK_SECRETS_JSON` + `E2E_STATE_DB_B64` secrets）。

### 9.4 真机人工冒烟

无 key 环境验证三级兜底链路（流式→整包→rules）；有 key 环境验证首句播报 <1.5s、语音对话、播放回归。
| ★ v3.4 DeepSeek 优化 | 无 healthCheck + 静态 fallback | ✅ 零 token 浪费，降级不超时 |
| ★ v3.5 强制 3 首补齐 | `ensureMinSongs()` 不满足时自动补齐 | ✅ 前端始终渲染 3 张卡片 |
| ★ v3.5 song_id 兼容 | number/string 自动转 + Zod 容错 | ✅ 含数字 ID 的 LLM 响应不再拒收 |
| ★ v3.5 nl-say 修复 | 新增 SSE 监听器 | ✅ DJ 播报正确显示在聊天区 |
| ★ v3.5 TDZ 死区 | `repl.js` 回调改用传入参数 | ✅ `Cannot access 'result' before initialization` 已修复 |
