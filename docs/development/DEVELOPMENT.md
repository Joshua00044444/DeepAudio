# DeepAudio 个人 AI 电台 — 开发文档

> 版本: v3.14.0（电台场景皮肤系统加入并优化 · 整合发布）  
> 日期: 2026-12-25  
> 文档状态: **已更新至 v3.14.0 整合发布（电台界面大改版 + 面板收起 + 天气/顶栏修复 + 登录界面与入场动画 + 测试补课 + 启动开机动画 + 阳光唱片聆听室主题 + 五台真实场景系统 + 切台性能优化 + 常驻 scenes E2E）**  
> 对应需求文档: `../product/REQUIREMENTS.md`  
> 交接文档: `../handoffs/HANDOFF-2026-12-25-v3.14.0.md`  
> 文档索引: `../README.md`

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
| **v3.11.4** | **2026-12-24** | **体验补课** | **讲解长度三档（sayLen brief/standard/detailed）+ 流式 TTS 句子队列（501 会话记忆回退）+ playNow 确认流（播放中需确认，2 分钟 TTL）** |
| **v3.12.0** | **2026-12-24** | **界面大改版** | **v2「触感模拟 Hi-Fi 电台台面 × 节目手记」：双栏同时展示、ON AIR 三态、旋钮/机械开关/静音、场景频道浮层、进度拖动、上一首/单曲循环/随机播放；示波器→真实 LRC 歌词屏（流式/台阶/族群 + 单键「词幕」契约）；顶栏胶囊统一；文档分类。测试 81 单测 + 9 v3 E2E + 20 full E2E 回归通过，新增界面自动化测试待补** |
| **v3.12.1** | **2026-12-24** | **布局增强** | **左侧电台台面可收起/展开：顶栏 `#btn-toggle-console`（ZCode 式侧栏图标 + `Ctrl+Alt+B` 悬浮提示）+ 快捷键 + `da_console_collapsed` 持久化；收起后节目手记占满整行；跳转电台先展开；450ms hover guard 防误触频道浮层** |
| **v3.12.2** | **2026-12-24** | **Bug修复** | **天气定位修复：ip-api + myip.ipip.net + Open-Meteo 替换 wttr.in 单源，失败不再伪造 22°C（available:false），早间播报/上下文仅在可用时输出天气；顶栏响应式修复：≥1440 单行、1340–1439 紧凑单行、≤1339 两行（不隐藏入口）、收起态 1021–1439 单行** |
| **v3.12.3** | **2026-12-25** | **界面增强** | **登录界面重做为「电台开机 / 连接网易云」双栏机壳（去 emoji、三步引导、状态 LED 四态、机械 START 键、≤820px 单列）；登录成功入场动画：TUNING → ON AIR → 停顿约 300ms → 机壳放大模糊淡出 → 台面/手记分层滑入；reduced-motion 压缩；产出截图与 1440×900/30fps 演示视频** |
| **v3.12.4** | **2026-12-25** | **测试+修复** | **歌词纯逻辑拆出 `lyric-engine.js` + 单测 7；weather 单测 5（共 16 文件/93 用例）；v3 E2E 扩至 16 用例（词幕/播放控制/频道/面板/顶栏六档/登录过渡）；修复 `isWeatherUsable(null)` 误判、TTS 浏览器合成看门狗（TTS idle 超时根因）、歌词 rAF 隐藏/暂停空转** |
| **v3.13.0** | **2026-12-25** | **体验增强** | **启动开机动画（`boot.js`：黑屏灯丝线 → 显示窗点亮 → SIGNAL SCAN 88→108 → LOCKING → ON AIR → 按登录态退场；分段遥测刻度；reduced-motion）；「阳光唱片聆听室」主题（Quietpress × Vinyl：天空蓝/苔藓绿/黑胶实体/鼠标环境顶光）；Murmur 雨天/深夜 `body[data-scene]` 皮肤；Spindle 歌曲库封面墙（`#btn-songs-view`）；Vinyl Scrub 黑胶进度手柄 + 190ms 惯性** |
| **v3.14.0** | **2026-12-25** | **体验增强** | **Murmur 真实场景系统：雨天台 raindrop-fx WebGL2 雨窗（模糊封面远景 + bokeh + 三档雨量 + 雨声/闪电）与深夜台 Galaxy 星空（shader vanilla 移植 + 215° 流星 + 弯月/夜虫）；SceneRenderer 双层 1.7s 过渡 / 懒加载 / 销毁；`/api/cover` 封面代理 + canvas 取色；DPR≤1.5、hidden 暂停、FPS 自动降密、reduced-motion/无 WebGL 降级；新增依赖 `raindrop-fx@^1.0.8`** |
| **v3.15.0（内部增量）** | **2026-12-25** | **体验增强** | **五台场景补齐：通勤台晨光车窗、燃动台霓虹脉冲现场、专注台深流自习室；SceneRenderer 扩展五台/单实例渲染/封面主色调制/统一降级；无新增 npm 依赖（已并入 v3.14.0 整合发布）** |
| **v3.14.0 整合发布** | **2026-12-25** | **体验增强 + 性能优化 + 测试** | **电台场景皮肤系统加入并优化：整合五台场景；切台性能优化（≤560px 背景合成、延迟 WebGL、空闲预加载、着色器/粒子降载、大面板去 backdrop-filter、通勤 bokeh 入 shader、雨窗首帧淡入）；修复 raindrop-fx 二次实例黑屏（雨窗唯一常驻实例复用）；新增常驻 scenes E2E 8 用例（单测 97、v3 E2E 16、scenes E2E 8、full E2E 20）** |

---

## 1. 版本演进详述

### 1.0 v3.14.0 整合发布 — 电台场景皮肤系统加入并优化（2026-12-25）

**版本类型**：体验整合 + 性能优化 + 自动化测试（按用户指定统一编号；整合此前 v3.14.0 Murmur 与 v3.15.0 五台场景增量）

**背景**：用户实测「切换不同电台很卡」，并要求补齐从 v3.13.0 至今尚未测试的内容、加入自动化浏览器测试、优化并反复验证切台顺滑度。用 Puppeteer 对切台 `longtask`/帧间隔/就绪时间采样，定位并修复 5 类根因：同步大图模糊背景合成、WebGL/着色器首帧阻塞、Galaxy/Aurora 过重、大面板逐帧 backdrop-filter 重模糊与全屏 CSS bokeh 动画、以及 raindrop-fx 全局 GL 资源导致的二次进雨窗黑屏。

| 改动项 | 说明 |
|--------|------|
| ★ 背景与初始化 | 雨/通勤/燃动/专注背景合成分辨率 1280→**≤560px**（模糊半径等比缩小，CPU 2D 模糊耗时为原来 ~1/5）；`SceneRenderer.scheduleSync` 30ms→0；各场景 `create()` 先挂静态背景，下一帧 rAF+setTimeout 再初始化 WebGL；首次场景激活后 900ms 空闲预热 5 个模块 JS 与 `/vendor/raindrop-fx.js`（不建 GL） |
| ★ 雨窗性能与单例 | `rain-scene.js`：GL 内部 `CSS×0.85`（DPR 上限 1.25）；首帧前保留静态封面、至少 3 帧后才 0.9s 淡入 GL；资源只加载一次，由自建 rAF 调 `fx.update({dt:.03,total})` 驱动；`SceneRenderer` `PERSISTENT_KEYS=["rainy"]` 保留唯一常驻实例/上下文（切走暂停+隐藏、切回即时恢复；二次进入 14ms）；reduced 切换也保留同一实例；其余四台仍按 1.88s 销毁 |
| ★ 着色器/Canvas 降载 | Galaxy 内部 `CSS×0.6`、3 层、`density 1.05`、`starSize 2.7` + `PALETTE` 4 色预置星色（去每星点 hash/HSV）；Aurora 宽度约 `CSS×0.45`（max 680px）；通勤光束/燃动灯束内部分辨率 0.75×；三台 2D 粒子（光尘/火星/浮尘）改预渲染精灵缓存；canvas 在插入 DOM 前完成初始尺寸设置 |
| ★ 合成与动画 | 五台大面板 `.console/.main` 全部移除 `backdrop-filter`（小 HUD/callin-box/浮层保留 20px）；通勤 bokeh 漂移移入光束 fragment shader（`uBokeh` 随车速档），移除 rays overlay 的 `mix-blend-mode: screen`；CSS bokeh 仅 fallback 静态展示；`.scene-layer` 加 `contain: paint` |
| ★ 测试 | `tests/e2e/run-e2e.mjs` 新增 `--mode=scenes`（`runSceneFlow`，S-01~S-08）；`package.json` 新增 `npm run test:e2e:scenes`；`tests/cleanup-guards.test.js` 新增性能/场景 E2E 契约守卫（单测 97/97） |
| ★ 验证 | 单测 **16 文件/97**；`test:e2e:v3` **16/16**；`test:e2e:scenes` **8/8**；`test:e2e` **20/20**；GT 610 无头实测：切台准备 8–106ms、切换窗口长任务 ≤320ms、最大帧间隔 ≤217ms、快速切台 10 次清理正确；雨窗二次进入 14ms 不黑屏且动画继续 |
| ★ 文档与产出 | `docs/design/SCENE-PERF-TESTS-v3.14.md`、`docs/handoffs/HANDOFF-2026-12-25-v3.14.0.md`、截图 `docs/screenshots/v3140-{commute,rainy,midnight,workout,study,cover-wall,nogl-fallback}.png` + 五宫格 `v3140-five-scenes-comparison.png`；版本号按用户指定统一为 v3.14.0 |

**偏差与遗留**：雨窗保留单上下文（显存不随切台释放，换取二次进入不黑屏）；五台大面板无 backdrop 模糊（原 20px 需求仅保留于小玻璃件）；通勤 bokeh 改 shader 绘制；GT 610 下深夜台初始约 18–20fps、2.6s 后自动降密提升，真机 60fps/节拍/极光观感仍待确认。详见 [`docs/design/SCENE-PERF-TESTS-v3.14.md`](../design/SCENE-PERF-TESTS-v3.14.md)。

### 1.1 v3.15.0 — 五台场景补齐：通勤台 / 燃动台 / 专注台（2026-12-25，内部增量，已并入 v3.14.0 整合发布）

**版本类型**：体验增强（场景皮肤扩充）

用户要求在已完成的雨天台/深夜台之外，为剩余三个电台各做一套真实场景皮肤，共用 SceneRenderer 与三层架构，切换交叉过渡 1.5–2s、手动切换、环境音 crossfade；各台有独立视觉/滑杆/音频联动/安全与降级要求，并需交付三张截图、五宫格对比图与新增依赖清单。详见 [`docs/design/MURMUR-SCENES-v3.15.md`](../design/MURMUR-SCENES-v3.15.md)。

| 改动项 | 说明 |
|--------|------|
| ★ 五台编排 | `scene-renderer.js` 扩为 `SCENE_KEYS = ['rainy','midnight','commute','workout','study']`：五层 `#scene-stage`、三个新 HUD、`getParams/setParam` 模块契约、五路环境音与串行 crossfade、封面主色按台调制（通勤暖移 36° / 燃动 clamp 色相饱和度亮度 / 专注降饱和 70%）；`deactivate` 立即 `setPaused(true)`（旧场景最后一帧淡出），1.88s 后销毁 → 同一时刻只有一个场景在渲染 |
| ★ 通勤台 | `scenes/commute-scene.js`：Light Rays vanilla WebGL2（右上角光源、暖金 #ffd9a0 系、haze、34s 周期轻摆）放 `body > .commute-rays-overlay`（z85，screen）避免被 20px 玻璃糊掉；光尘 78 颗（2D overlay z86，光束锥形遮罩、无鼠标交互）；封面暖光滤镜远景（blur≥30px/sepia/hue-rotate）+ 暖主色 soft-light + 8 组 CSS bokeh 右→左漂移；`.commute-sweep` 15–30s/360ms/峰值 0.24；`#commute-speed`（慢行/巡航/疾驰，`da_commute_speed`）→ 漂移 34/22/14s、光带频率、ambient 0.08/0.11/0.14 与 rate 0.92/1/1.08（`preservesPitch=false`）；晨间浅玻璃 `rgba(235,242,248,.6)+blur(20px)` + 暖金内发光 + 次级文字加深为 #555047；降级静态暖光渐变 + CSS 光束/光带 |
| ★ 燃动台 | `scenes/workout-scene.js`：红/橙舞台灯束 WebGL2（uSpeed/uPulse/uDensity/uOpacity）；火星 2D overlay（z86，≤96，1.2–3.1px，底部上升渐隐，真实帧间隔生成）；封面主色两团霓虹雾光（HSL s .62–.9/l .48–.58）+ blur30 压暗；`window.DeepAudioAudio`（`renderer.js` 暴露）→ 场景自建 `AnalyserNode`（fft 2048，20–150Hz）→ attack 80ms / release 400ms + 斜率限幅 2.2/s（≤~1.1Hz）→ 灯束脉冲 1.0→1.3、面板描边 `--scene-pulse-alpha` 0.30→0.39（+30%）、火星生成率；暂停目标 0 回落；`#workout-energy`（热身/燃动/全开，`da_workout_energy`）→ 速度 0.6/1/1.5、火星 .55/1/1.4、脉冲 .5/.8/1；碳黑玻璃 `rgba(16,10,10,.6)` + 2px 模糊 + 余烬红描边；ambient 0.06（<雨声中雨 50%）；销毁/暂停 `tap.disconnect(analyser)`；reduced/无 WebGL → 静态光束 + 恒定辉光 |
| ★ 专注台 | `scenes/study-scene.js`：Aurora vanilla WebGL2（snoise 3 层、青绿 stops、仅上部 1/3、uSpeed .16/.24、uAmp .55/1）；浮尘 2D canvas（≤22/近乎静默 9、冷白低透明、无 hover）；封面 `blur 40px + brightness .5 + saturate .3` + 深青渐变 `#06110F→#0A1A18` + 降饱和 70% 主色淡叠；切歌 3s 双层渐变；`.study-edge-halo`（fixed z87）6s 呼吸（0→66.7% 亮至 .12 =4s，→100% 暗至 .02 =2s），`#study-breath-toggle` 可关（`da_study_breath`）；`#study-atmosphere` 两档（近乎静默/标准，`da_study_atm`）；深青玻璃 `rgba(8,20,18,.6)` + 3px 模糊 + 冷绿描边；ambient 0.04（五台最低）；降级静态深青渐变 + 关极光/浮尘/光晕 |
| ★ 其它 | `renderer.js` 新增 `window.DeepAudioAudio = {getContext,getTap,isPlaying}`；`console-ui.js` 通勤/燃动频率标签改 88.1/101.7；`main.js` 新场景脚本与 3 个音频 loop 路由；`audio/{commute,workout,study}-loop.wav`（12s 合成无缝：清晨街道+电车 / 场地空气 / 棕噪+远处咖啡馆）；`scenes.css` 将暗色皮肤选择器扩展到 workout/study，新增三台皮肤/HUD/overlay/fallback/亮色对比度规则；`index.html` 新增三层 stage 与三个 HUD；**无新增 npm 依赖**（React Bits/Aceternity 视觉均 vanilla 重实现） |
| ★ 测试与产出 | `cleanup-guards.test.js` 新增 v3.15.0 守卫（单测 96/96）；v3 E2E 16/16、full E2E 20/20；独立 Puppeteer 检查三台 WebGL、单实例与清理、车速/能量/氛围/呼吸光晕 HUD+持久化、燃动脉冲 α≤0.372（上限 .39）、ambient .06/.04、reduced-motion/`--disable-webgl` 三台降级、0 pageerror；截图 `docs/screenshots/v315-{commute,workout,study}.png` 与五宫格 `v315-five-scenes-comparison.png` |

**遗留**：三台场景未纳入常驻 E2E；真机 GPU 60fps/自动降密、燃动节拍主观观感、专注极光亮度、通勤光带/光尘密度待实机确认。

### 1.2 v3.14.0 — Murmur 真实场景系统（2026-12-25）

**版本类型**：体验增强（场景皮肤升级：渐变色贴图 → 有物理感的真实场景）

用户指出 v3.13.0 的 Murmur 场景「只有蓝调渐变、氛围感不足」，给出详细规格：雨天台做成真实雨窗（raindrop-fx、模糊封面远景、雨量三档、雨声、闪电），深夜台做成真实星空（Galaxy、流星、弯月、夜虫），保留手动切换与冷调玻璃面板。完整设计与参数见 [`docs/design/MURMUR-SCENES-v3.14.md`](../design/MURMUR-SCENES-v3.14.md)。

| 改动项 | 说明 |
|--------|------|
| ★ 场景编排 | 新增 `electron/renderer/scene-renderer.js` + `#scene-stage`；监听 `body[data-scene]` 与 `#app/#login-overlay/#boot-overlay` class，只在主界面可见且场景为 rainy/midnight 时激活；两场景层共享舞台，旧层淡出新层淡入（1.7s CSS opacity），切走 1.88s 后销毁模块并清空 DOM；动态 `import()` 懒加载；竞态（切走又切回）时接管仍激活层的实例、丢弃迟到实例；暴露 `window.SceneRenderer.setTrack/setMuted/setRainLevel/getState` |
| ★ 雨天台 | `scenes/rain-scene.js`：`raindrop-fx@1.0.8`（WebGL2）全屏雨滴；合成远景（`/api/cover` 封面 cover-fit + `blur≥30px brightness(.58) saturate(1.2)` + 压暗 + 主色 soft-light + 城市 bokeh + 暗角；无封面时确定性抽象色场）；雨量三档 `#rain-intensity`（`da_rain_intensity`）调 `spawnInterval/spawnSize/spawnLimit/slipRate/motionInterval/dropletsPerSeconds`；20–40s 随机 140ms 微闪电；`.glass-bead` 面板水珠；降级 = 静态封面 canvas + CSS 雨丝 |
| ★ 深夜台 | `scenes/midnight-scene.js` + `scenes/galaxy-shader.js`：React Bits Galaxy shader 提取为 ESM（保留 MIT + Commons Clause 版权头），原生 WebGL2 渲染循环；安静参数（starSpeed .15 / speed .5 / density 1.15 / layers 6 / starSize 2.8 / glow .25 / twinkle .8 / saturation .12 / mouseRepulsion .6 / rotationSpeed .02 / 无 clickWarp）；每 8–15s 1 颗 215° 流星（200px 尾迹、上半屏、`body > .meteor-overlay` z-index 88 在玻璃之上）；深空渐变 + 地平线雾光 + 8s 呼吸弯月；降级 = CSS 星点 + 闪烁 |
| ★ 封面联动 | `electron/main.js` 新增 `GET /api/cover?song_id=`（`getSongDetail` → `*.music.126.net/*.126.net/*.nos.netease.com` 白名单 → Node fetch → 160 条内存缓存）；`renderer.js updateNowPlaying` → `SceneRenderer.setTrack`；48×48 canvas 分桶取主色（饱和度/中间亮度加权）→ `--scene-accent*`；雨天用于远景色调/面板描边/进度条；深夜 HSL 降饱和（≤.38）后使用；切歌 2s 分步 `fx.setBackground`（同一 RaindropFX 实例，避免 zogra 全局上下文双实例花屏） |
| ★ 环境音 | 生成 `audio/rain-loop.wav`、`audio/night-loop.wav`（12s 无缝循环，22.05kHz mono 16-bit，Node 合成 + 环形交叉淡化）；HTMLAudio loop + 50ms 音量渐变；首次 pointerdown/keydown/touchstart 捕获后才允许播放；场景切换 1.7s crossfade；雨量 0.5s 音量联动（0.10/0.17/0.25）；夜晚 0.12（较中雨低约 30%）；静音 0.4s 淡出暂停；`document.hidden` 暂停/可见恢复 |
| ★ 玻璃面板层 | 新增 `electron/renderer/scenes.css`（在 style.css 之后加载）：冷调玻璃、1px 内发光描边、深色磨砂卡片/气泡/菜单/浮层、浅色文本；HUD 雨量卡（`RAIN · 雨量` + 三档刻度）；小玻璃件（HUD/callin-box/浮层）`backdrop-filter: blur(20px) saturate(1.2)`；**大面板**改为 `blur(2px)`（雨）/`blur(5px)`（夜）以便雨滴/星点可见（偏差记录于设计文档 §6）；body 底层保持聆听室渐变供场景交叉淡入淡出 |
| ★ 性能/生命周期 | DPR 上限 1.5（雨滴/ Galaxy）；`document.hidden` 停 raindrop-fx rAF 与 Galaxy rAF、暂停音频；2.6s 窗口 FPS<45 自动降密（雨滴 `spawnLimit×0.6 / droplets×0.55 / interval×1.5`；Galaxy `density×0.78 / layers-1`，最多 2 档，`layer.dataset.perf=liteN`）；模块 `destroy()` 取消 rAF/监听、删除程序与纹理并 `WEBGL_lose_context`；雨/夜环境音与场景独立销毁 |
| ★ 依赖 | `package.json` 新增 `raindrop-fx@^1.0.8`（传递依赖 `@sardinefish/zogra-renderer@^1.2.0`）；未安装 React/Tailwind/shadcn/color-thief/OGL（Galaxy 为 vanilla 移植、流星为 CSS、取色为 canvas） |
| ★ 测试与产出 | `cleanup-guards.test.js` 新增 v3.14.0 场景守卫（单测 95/95）；v3 E2E 16/16、full E2E 20/20；独立 Puppeteer 检查真实 `/api/player`→SSE→`setTrack`→`/api/cover`→取色、DPR2 canvas 2160×1350、雨量/静音/隐藏/快速切、销毁清空、reduced-motion/`--disable-webgl` 降级、流星；截图 `docs/screenshots/v314-scene-comparison.png`、`v314-rainy-window.png`、`v314-midnight-galaxy.png`、`v314-*-fallback.png` |

**遗留**：场景系统未写入常驻 E2E（仅有守卫 + 临时 Puppeteer 脚本）；闪电节奏未实测；真机 GPU 60fps/自动降密阈值与雨滴密度观感需实机确认；大面板 blur 2px/5px 与原需求 blur(20px) 的偏差已记录。

### 1.3 v3.13.0 — 启动开机动画 + 阳光唱片聆听室主题（2026-12-25）

**版本类型**：体验增强（启动动效 + 视觉主题改造）

背景：v3.12.3 的登录入场动画获得认可后，用户要求补上应用启动开机动画（先看一版，好则直接采用），并探索 MotionSites 后确定主方向——「Quietpress（Audio Showcase）× Vinyl」：保留暖陶瓷电台台面，引入浅天空蓝 / 苔藓绿 / 黑胶实体，把登录页与空状态做成「阳光下的唱片聆听室」，辅以 Murmur 雨天/深夜场景皮肤、DawnUI Vinyl Scrub 唱盘手感、Spindle 歌曲库封面墙，并用 React Bits Spotlight 思路做鼠标环境光。调研记录见 [`docs/design/MOTIONSITES-EXPLORATION.md`](../design/MOTIONSITES-EXPLORATION.md)。

| 改动项 | 说明 |
|--------|------|
| ★ 启动开机动画 | 新增 `electron/renderer/boot.js` + `index.html` 的 `#boot-overlay`（main.js 新增 `/boot.js` 静态路由）：黑屏灯丝线展开 → 显示窗/陶瓷机壳点亮 → `SIGNAL SCAN` 88→108 → `LOCKING` 88.0 → `ON AIR`（底部暖琥珀分段遥测刻度）；`BootScreen.reveal('app'|'login', cb)` 按登录态退场（已登录进主界面 + `app-enter`，未登录显示登录机壳 + `bootLoginIn`）；接口慢则停在 ON AIR，5s 兜底；`prefers-reduced-motion` 压缩为 180ms + 80ms |
| ★ 阳光聆听室主题 | `style.css` 追加主题层：`--sky/--moss/--wood/--vinyl`；`body` 天空-阳光-苔藓渐变；鼠标移动更新 `--sun-x/--sun-y` 环境顶光；登录页 `.login-scene` 逆光太阳 + 大黑胶 + 苔藓；台面品牌区 `#console-vinyl` 旋转小唱盘（`updateOnAirState` 切换 `.spinning`）；空状态黑胶意象 |
| ★ Murmur 场景皮肤 | `syncSceneUI()` 写入 `document.body.dataset.scene = st.key`；`body[data-scene="rainy"]` 蓝调雨窗 + 雨丝 + 冷调玻璃纸页 + 海军蓝显示窗；`body[data-scene="midnight"]` 深夜星空 + 冷调面板；其余场景保持阳光聆听室 |
| ★ Spindle 封面墙 | 歌曲库工具栏新增 `#btn-songs-view`（列表 / 封面墙切换，默认列表兼容旧 E2E；`localStorage.da_songs_view` 记忆）；`loadSongs()` / `loadDailySongs()` 渲染 `.song-cover`（FNV 哈希确定性调色板 + 高光 + 黑胶标 + 首字，无外链图片），墙模式为响应式网格卡片（1440 下 6 列 / 100 项实测） |
| ★ Vinyl Scrub | 进度手柄重做为迷你黑胶（播放时旋转）；拖动记录 `_lastMove` 速度，松手 `|vel|>0.18` 时执行 190ms ease-out 惯性滑行（`coasting`，位移 `vel*0.13` 限制 ±0.18），保留点击 seek 与 `_currentRatio` 防回跳 |
| ★ 测试适配 | `run-e2e.mjs` 新增 `waitAppBootDone` 并在 `openPage`/刷新后等待 boot 隐藏；V3-12 增加 `body.dataset.scene`（rainy/midnight）断言；`cleanup-guards.test.js` 新增 v3.13.0 文档/启动/主题守卫；单测 94/94、v3 E2E 16/16、full E2E 20/20 全绿 |
| 产出 | 截图 `docs/screenshots/v313-*.png`、`boot-*.png`；视频 `boot-sequence-preview.mp4`；调研 `docs/design/MOTIONSITES-EXPLORATION.md` |

**遗留**：开机动画仅手动验证（E2E 只等待其结束）；封面墙切换、场景皮肤视觉、Vinyl Scrub 惯性、开机黑屏序列尚未纳入自动化断言或截图基线；真实鼠标拖动惯性手感待实机确认。

### 1.4 v3.12.4 — 测试补课 + 已知小问题修复（2026-12-25）

**版本类型**：测试补齐 + Bug 修复

背景：v3.12.0–v3.12.3 界面大改版后，新功能缺少自动化覆盖；同时遗留 weather 空值判断、TTS 浏览器合成卡死、歌词 rAF 空转等问题。

| 改动项 | 说明 |
|--------|------|
| ★ 歌词纯逻辑拆分 | 新增 `electron/renderer/lyric-engine.js`（ESM，`parseLyric` / `getLyricState` / `splitPhrases` / `LYRIC_CREDIT_RE`；浏览器挂 `window.LyricEngine`）；`index.html` 以 `<script type="module" src="/lyric-engine.js">` 加载；`electron/main.js` 新增 `/lyric-engine.js` 静态路由；`console-ui.js` 改为薄包装 |
| ★ 单测补课 | 新增 `tests/lyric-engine.test.js`（7 用例）：空输入、时间戳/元数据忽略/多时间戳去重、credit 不计数、普通句间时长 vs >12s 间奏、短语切分/时间分配、singing/credit 相位与行/短语进度、phrase lineIndex 一致性。新增 `tests/weather.test.js`（5 用例，mock fetch）：`weatherCodeToZh`、`isWeatherUsable`、多源定位 + Open-Meteo 成功与缓存、全失败兜底不伪造 22°C、定位成功天气失败兜底 |
| ★ v3 E2E 补课 | `tests/e2e/run-e2e.mjs` v3 套件 9 → 16 用例：V3-10 词幕菜单/三模式/键盘/刷新持久化 + `LyricEngine` 加载；V3-11 单曲循环/随机互斥持久化 + 静音联动 `audioPlayer.muted`；V3-12 频道浮层悬停/切台同步；V3-13 面板收起/`Ctrl+Alt+B`/刷新/跳转展开；V3-14 顶栏 1440–1024 六档 0 重叠/0 溢出；V3-15 登录界面 busy→TUNING→ON AIR hold→入场复位（mock 登录 fetch）；V3-16 新增 UI 流程 0 pageerror |
| ★ 天气修复 | `isWeatherUsable(w)` 显式拒绝 `null/undefined/''` 温度（原 `Number(null)=0` + `Number.isFinite(0)` 误判可用）；`weather.test.js` 覆盖 |
| ★ TTS 修复 | `speakWithBrowser` 增加按文本长度 1.5–15s 看门狗定时器；无头/无语音包环境 speechSynthesis 不触发 `onend` 时也会清理 `_ttsFallbackUtter` / `_ttsResumeMusic` / `_ttsPrevVolume`（修复 full E2E 偶发 `waitTtsIdle` 超时根因）；`stopTts` 同步清 timer |
| ★ 歌词 rAF 优化 | `lyricFrame` 在 `document.hidden` 或音频暂停时直接返回；恢复播放/seek 时立即重算，避免后台/暂停 ~30fps 空转 |
| 验证 | `npm run test:run` **16 文件 / 93 用例**全绿；`npm run test:e2e:v3` **16 / 16**；`npm run test:e2e` **20 / 20**（首跑通过）；`node --check` lyric-engine/renderer/run-e2e 通过 |

**遗留**：歌词三渲染器 DOM 结构/流式点击与拖拽 seek/词幕滚轮未做 DOM 断言；真实 `/api/lyric` 网络缓存与纯音乐/失败兜底未测；ended 实际重播/推荐批次随机切歌/上一首历史栈仍依赖手工或旧 E2E；<1024 堆叠与 CSS 截图基线未覆盖；真实扫码登录未回归；移动端未开始。

### 1.5 v3.12.3 — 登录界面重做 + 登录成功入场动画（2026-12-25）

**版本类型**：界面增强

背景：旧登录卡片与 v2 电台台面风格脱节且含多个 emoji；用户希望登录成功后有一个「开机」式的入场过渡。参考 OpenDesign Showcase 的「单一连续流程 / 形态延续」思路，不引入独立 loading 页，而是让登录机壳自身完成 TUNING → ON AIR 后退场。

| 改动项 | 说明 |
|--------|------|
| ★ 登录界面重做 | `index.html` `#login-overlay` 改为双栏机壳：左侧 `.login-brand`（复用 `.grille` 扬声器格栅 + 橙色声波 Logo + `DEEPAUDIO / R-01` + 石板 `.login-display`：READY 芯片、FM 88.0、TUNE IN 大字、刻度/指针、页脚）；右侧 `.login-panel`（kicker、标题、三步 `01/02/03` 引导、状态条、机械 START 主按钮、文字跳过链接）。全部去 emoji；保留原 ids（`#web-login-panel`、`#btn-open-web-login`、`#web-login-status`、`#web-login-progress`、`#btn-cancel-web-login`、`#btn-skip-login`）与流程 |
| ★ 登录状态态 | 状态条 `.login-status-strip[data-state]`：idle（灰）/ busy（琥珀脉动）/ ok（绿）/ error（红）；主按钮 loading/error/取消文字通过 `.pbtn-label` 更新，不破坏按钮内部图标/键标结构；`setLoginBtnLabel()` / `setLoginStatus()` 统一封装 |
| ★ 入场过渡 | `runLoginEnterTransition()` 由轮询成功与 SSE `login-done` 共用（`loginTransitioning` 防重入）：TUNING（扫频 32%→78%→66%、扫描线、亮度脉冲）→ 380ms ON AIR（LED 变绿、`STANDBY → ON AIR`）→ 720ms 后静止停顿 300ms（`login-hold`）→ 1020ms 机壳放大模糊淡出（`login-exit`）同时 `#app` 解 hidden + `app-enter`（台面左滑、手记右滑）→ 1640ms 清理并 `resetLoginUI()`；`prefers-reduced-motion` 压缩为 100/40/80ms |
| ★ 响应式 | ≤820px 登录机壳改为单列（最大 460px），隐藏显示窗页脚；≤480px 缩小格栅/标题/按钮，隐藏 `START` 键标 |
| ★ 演示产出 | `docs/screenshots/login-overlay-v3.12.3.png`、`login-overlay-v3.12.3-busy.png`、`login-overlay-v3.12.3-760.png`、`login-enter-1-tuning.png`、`login-enter-2-onair.png`、`login-enter-4-app.png`、`login-enter-transition.mp4`（1440×900 / 30fps / 6.5s，CDP screencast 录帧 + ffmpeg h264） |
| 验证 | 模拟登录接口：idle→busy→ok→error 状态切换通过；过渡时间线 hold≈734ms / exit≈1021ms / end≈1704ms；视频录制 0 pageerror；`node --check renderer.js`；`npm run test:run` 81/81、`test:e2e:v3` 9/9、`test:e2e` 20/20（首次 18/20 为已知 TTS idle 偶发超时，重跑通过） |

**遗留**：登录界面重做、状态流转与过渡动画尚无自动化测试/截图基线；登录界面目前只呈现网页登录一条路径（Cookie/手机号/二维码无 UI 入口）；演示视频为 mock 登录回调录制，未实机走完整扫码登录。

### 1.6 v3.12.2 — 天气定位修复 + 顶栏响应式修复（2026-12-24）

**版本类型**：Bug 修复

背景：用户截图发现早间播报出现「本地 未知 22°C」；随后在窄桌面窗口发现顶栏控件重叠截断。

| 改动项 | 说明 |
|--------|------|
| ★ 天气定位链路 | 根因：旧 `weather.js` 仅用 `wttr.in/auto?format=j1`，本机 Node 直连超时/空响应（走代理才通），落入硬编码兜底 `{city:'本地', weather:'未知', temperature:22}`。改用 Node `fetch`（AbortSignal 超时）：`ip-api`（中文省市+经纬度）并联 `myip.ipip.net`（修正为「省 市」），`ipwho.is` 兜底；无经纬度时用 Open-Meteo geocoding |
| ★ 天气数据链路 | `Open-Meteo` 当前天气（`temperature_2m / relative_humidity_2m / apparent_temperature / weather_code / wind_speed_10m`，`timezone=auto`），WMO 天气码转中文（`weatherCodeToZh`）；`wttr.in` 保留为最后兜底；保留 30 分钟天气缓存 + 非阻塞后台刷新，新增 6 小时定位缓存 |
| ★ 去除伪造兜底 | 全部失败返回 `available:false`、`temperature:null`、`weather:'天气暂不可用'`；新增导出 `isWeatherUsable()`；`layer2-local-brain/scheduler.js` 早间播报与 `layer2-local-brain/context.js` 两处上下文注入仅在可用时拼接天气 |
| ★ 顶栏响应式 | 根因：`.head-tools` 允许收缩但搜索/用户/工具按钮总宽超过可用空间，1021–1366px 时工具区向左溢出并与频道按钮/用户胶囊重叠。修复（追加于 `style.css` 末尾）：≥1440 单行（搜索 160px）；1340–1439 紧凑单行（28px 胶囊 / 22px 按钮 / 搜索 140px）；≤1339 两行（第一行导航/频道，第二行搜索自适应+时钟+用户+工具，不隐藏任何入口）；台面收起时 1021–1439 保持单行 |
| 验证 | `/api/weather` 实测 `{"city":"江苏 南京","weather":"晴","temperature":7,"feelsLike":1,"available":true,"source":"open-meteo"}`；顶栏扫描 1440/1439/1366/1340/1339/1280/1260/1200/1150/1101/1100/1060/1024/1020 全部 0 重叠/0 溢出，收起态 1280/1200/1100/1024 单行无重叠；`npm run test:run` 81/81、`test:e2e:v3` 9/9、`test:e2e` 20/20 |

**遗留**：`weatherCodeToZh` / `isWeatherUsable` / 定位与天气失败兜底尚未补单测；顶栏宽度扫描尚未固化为自动化断言。

### 1.7 v3.12.1 — 左侧台面收起/展开（2026-12-24）

**版本类型**：布局增强（小版本）

背景：用户希望 PC 端获得类似 ZCode「切换面板」的宽屏手记布局——左栏电台台面可以收起，让右侧节目手记占满整行，同时保留一键恢复。

| 改动项 | 说明 |
|--------|------|
| ★ 切换面板按钮 | 主栏顶栏 `.head-left` 最左新增 `#btn-toggle-console`（侧栏分割图标，30px / ≤1280 28px，与顶栏胶囊同高同形）；悬浮/聚焦显示深色 tooltip `切换面板` + 键帽 `Ctrl+Alt+B`；收起态按钮转为信号橙高亮 |
| ★ 收起布局 | 切换 `#app.console-collapsed`：`.console { display:none }`，`.app` 单列，`.main` 占满整行（1440 下 980→1400px）；≤1020px 堆叠布局下同样生效 |
| ★ 状态与可访问性 | `aria-controls="console-panel"`、`aria-expanded`、`aria-label` 动态同步；`localStorage.da_console_collapsed`（`1`/`0`）记忆，刷新恢复；默认展开 |
| ★ 交互联动 | 收起时自动关闭频道浮层与词幕菜单；`setChannelMenuOpen` 增加 450ms hover guard，避免布局左移时静止鼠标被动落到频道按钮导致浮层误弹；`jumpToSection('console')` 在收起时先展开再定位；快捷键 `Ctrl+Alt+B`（全局，仅主界面显示时生效） |
| 验证 | 手动 Puppeteer：1440/1280/1100/1020 展开与收起布局无横向溢出、顶栏不重叠；点击/快捷键/刷新持久化/「电台」跳转展开/悬浮提示均通过；控制台 0 error；`npm run test:run` 81/81、`npm run test:e2e:v3` 9/9、`npm run test:e2e` 20/20 回归通过 |

**遗留**：面板收起/悬浮提示尚未加入自动化测试（与 v3.12.0 界面缺口一并列入 v3.12.x）。

### 1.8 v3.12.0 — 电台界面大改版（2026-12-24）

**版本类型**：界面重构 + 功能补齐（测试待补）

背景：用户选定 v2「触感模拟 Hi-Fi 电台台面 × 节目手记」设计（暖陶瓷/亚麻/拉丝铝/石板/信号橙/琥珀/森林绿，自托管 Space Grotesk / Inter / JetBrains Mono），要求替换旧深色 Spotify 风格，并保留全部既有功能、DOM ids、SSE 流式链路与 E2E 选择器。设计评审迭代与用户反馈链记录见 [`docs/design/UI-CONSOLE-REVIEW-v2.md`](../design/UI-CONSOLE-REVIEW-v2.md)。

**结构**：`electron/renderer/index.html` 重构为左 `.console`（电台机箱）+ 右 `.main`（节目手记）；`console-ui.js` 新增台面状态机与歌词引擎；`style.css` 重写视觉体系（~2600+ 行）；`main.js` 增加静态路由与歌词接口；`netease.js` 增加歌词缓存；`player.js` 增加历史栈与 replay。

| 改动项 | 说明 |
|--------|------|
| ★ 双栏非互斥 | `.console` 与 `.main` 任意宽度下始终同时展示；顶栏「电台/手记」与机箱底部「手记 ↓」只做 `scrollIntoView` + 高亮，不隐藏任何一栏；≤1020px 纵向堆叠 |
| ★ 电台机箱显示舱 | 曲目优先（`#track-title` 主视觉 + 艺人/时长/频率小字）；ON AIR 三态（灰点 STANDBY / 绿常亮 ON AIR / 琥珀呼吸 TUNING，RENDERER 在 `/api/nl`、`/api/radio/next` 等调用点设 `setThinking`）；场景与台名统一（自由台/通勤台/深夜台/雨天台/燃动台/专注台） |
| ★ 旋钮与开关 | 调谐/音量/探索/讲解/数量五旋钮带量程小字；TTS/连播/静音三个机械自锁开关（位移 + LED + aria-pressed）；音量/探索/讲解/数量与隐藏原生 select/range 双向同步 |
| ★ 静音 | Web Audio 增加 `muteGainNode`；TTS 与浏览器 `speechSynthesis` 遵守 `ConsoleUI.isMuted()`；静音时音量旋钮指针归零、解除恢复原音量 |
| ★ 场景频道浮层 | 移除主区场景卡片行；顶栏 `#btn-channel-menu`（LED + 频率 + 台名 + ▾）悬停/点击/触屏展开 2 列频道卡浮层；与调谐旋钮、预设键、`#scene-select`、显示舱、`da_scene` 全同步；Esc/外部点击关闭 |
| ★ 歌词屏 | 移除示波器与 VU 表；`GET /api/lyric?song_id=` 调用 `getLyric()`（`layer1-external/music/netease.js`，120 首内存缓存，返回 lrc/tlyric/romalrc/pureMusic）；无歌词/加载中/纯音乐/失败有兜底文案 |
| ★ 共享歌词引擎 | `parseLyric` 解析多时间戳/credit 行/短语（按标点与气口切分并按字符比例分配时间）；`getLyricState(ct)` 输出 singing/credit/interlude、行进度、短语进度；rAF ~30fps 更新 `--p`、`--glow`、走带 transform；LRC 仅行级时间戳，逐字填色为比例插值（严格逐字需后续 YRC） |
| ★ 流式 Flow | 逐字卡拉OK填色（琥珀 + 余辉，未唱 35%）；信号橙播放头固定 40%；整行右→左走带；上一句/下一句残影；JetBrains Mono 磁带计数器（credit 不计数）；`· 间奏 ·`；点击单字 seek + 横向拖拽 scrub |
| ★ 台阶 Stack | 居中三行（上句 40%/当前 100%/下句 40%）；橙色三角播放头微脉冲；220ms 垂直入场；点击行 seek；上下渐隐；credit 暗斜体；间奏降暗 |
| ★ 族群 Cluster | 短语「旗群」；仅当前旗描边 + 辉光 + 逐字填色；past/upcoming/later 分档降权；两行换行轻移 + 新当前旗弹入；点击旗 seek；credit 无边框暗斜体 |
| ★ 单键「词幕」 | 三按钮收为 `#btn-lyric-mode`（词幕 + 当前模式 + ▾）；注册表 `LYRIC_MODES / LYRIC_MODE_META` 单一来源；单击 fixed 菜单（避开显示舱裁切）、滚轮循环、Enter/Space 开关、方向键切换、Esc/外部/滚动/尺寸变化关闭；选择立即生效并持久化 `da_lyric_mode`；新增模式只需注册 + 渲染分支 |
| ★ 播放控制增强 | 进度条点击 + pointer 拖动 scrub（手柄 + 本地时间优先防 SSE 回跳）；上一首 `#btn-prev`（后端 `_history` + `player.previous()`）；单曲循环 `#btn-loop`（本地 currentTime=0 重播 + `/api/player {action:'replay'}` 静默重置计时）；随机 `#btn-shuffle`（当前曲属于最近推荐批次则批次内随机，否则队列随机；与循环互斥；localStorage `da_loop_one/da_shuffle`） |
| ★ 顶栏统一 | tabs / 电台·手记跳转 / 频道按钮 / 搜索框统一为 30px（≤1280 28px）999px 胶囊，同渐变/边框/阴影/字号；隐藏标题 kicker/日期防溢出 |
| ★ 字体与静态资源 | `electron/renderer/fonts/` 自托管三款 woff2；`main.js` 新增 `/console-ui.js` 与 `/fonts/*` 路由 |
| 兼容 | 保留全部 E2E 选择器（`.msg.dj/.user/.song/.info`、`.appreciation-*`、`#track-title`、`#progress-bar-bg`、`#volume-slider`、`#btn-play`、`.tab-btn[data-tab="songs"]`、`#scene-select`、`#explore-select`、`#queue-*`、`#stats-panel`、`#btn-export/import/sync/voice` 等）；隐藏原生控件作为兼容层 |

**验证**：`npm run test:run` 81/81；`npm run test:e2e:v3` 9/9；`npm run test:e2e` 20/20；手动 Puppeteer 走查（1440/1280×800/1100 布局与顶栏胶囊同高、词幕菜单/滚轮/键盘/持久化、三种歌词模式渲染/seek/拖拽、credit/间奏、点击/拖动 seek、无 pageerror）。

**遗留**：新增歌词引擎/界面控件无自动化测试；已知界面不足（歌词逐字插值、移动端未适配、P2 项等；登录界面旧样式已于 v3.12.3 重做）与后续任务池见 [`docs/handoffs/HANDOFF-2026-12-25-v3.14.0.md`](../handoffs/HANDOFF-2026-12-25-v3.14.0.md)。

### 1.9 v3.11.4 — 体验补课（2026-12-24）

**版本类型**：体验增强

| 改动项 | 说明 |
|--------|------|
| ★ 讲解长度三档 | 新增 `sayLen`（brief/standard/detailed）：输入栏下拉（localStorage `da_saylen`）→ 三发送路径 → `/api/nl` / `/api/radio/next` → `callLLM` / persona；非法值回退 standard |
| ★ 流式 TTS | DJ 播报按完整句入队，串行 worker 播放；收尾把剩余尾巴入队并等队列排空后恢复 ducking；`/api/tts` 501 时记录 `_ttsServerUnavailable` 转浏览器 `speechSynthesis`；`stopTts()` 清空队列 |
| ★ playNow 确认流 | 播放中收到 `playNow` 不立即切歌，生成可点击确认条 + 语音提醒；`_pendingPlayNow` 2 分钟 TTL，用户说「确认切换/确定/换歌」或点击确认条才执行；空闲时直接自动点播 |

### 1.10 v3.11.3 — 讲解增强 + 歌名点播识别（2026-12-22）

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

### 1.11 v3.11.2 — 电台历史统计可视化（2026-12-21）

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

### 1.12 v3.11.1 — 场景/心情模板 + 探索度控制（2026-12-21）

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

### 1.13 v3.10.5 + v3.11.0 — 安全加固 + 流式输出（2026-12-18）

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

### 1.14 v3.10.3–v3.10.4 — 测试体系补齐 + 清理 + E2E 发现缺陷修复（2026-12-17）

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

### 1.15 v3.10.1–v3.10.2 — 浏览器自动化回归测试发现的问题修复（2026-12-16）

**版本类型**：Bug 修复

**背景**：按自动化测试循环要求，启动本地服务并使用内置浏览器对全部已完成模块执行 3 轮点击回归测试，覆盖登录会话恢复、自动同步、AI 推荐、卡片喜欢/播放、语音点播指令、自动续播、换一批、今日推荐、搜索、队列面板、音量/进度、备份导出、数据一致性等。

| 问题 | 根因 | 修复 |
|------|------|------|
| TTS 播报结束后背景音乐停在暂停状态（服务端状态 playing，页面音频 paused） | `speakReply()` 播报前调用 `audioPlayer.pause()`，播报结束在异步回调中 `audioPlayer.play()` 被浏览器自动播放策略拒绝（无用户手势），`_ttsResumeMusic` 被清空后无法重试 | ★ v3.10.1：改为音量 ducking（播报时 `duckMusicForTts()` 将音乐音量压到 ≤0.15，播报结束 `finishTts()` 恢复原音量），不再暂停/恢复音频流 |
| 播放中刷新页面后 UI 显示播放中（暂停图标），但 `audioPlayer.src` 为空、无声音；点击按钮无法正常恢复 | 后端 player 状态保存在内存中为 playing；前端刷新后丢失 `play-command` 推送的音频 URL，SSE `player-state` 又每秒覆盖 UI 为 playing | ★ v3.10.2：页面初始化 `restorePlayerFromQueue()` 从 `/api/player/queue` 取回当前歌曲 `url` 设置到 `audioPlayer.src`，并将服务端状态同步为 paused；用户点击播放按钮即可恢复 |
| 测试脚本断言备注 | 队列面板首次打开异步拉取 `/api/player/queue`，需等待渲染完成 | 非产品缺陷；回归脚本等待 DOM 渲染后断言通过 |

**验证**：修复后重新打开页面执行 Round 3 完整回归，TTS ducking（播报中 paused=false/vol=0.15，结束 paused=false/vol=0.4）、刷新恢复当前歌曲并点击播放恢复、AI 推荐、卡片♡/▶、语音/文字点播、暂停/继续/下一首、全部播放、自动续播、换一批、今日推荐、搜索、队列面板、音量/进度、备份导出、数据一致性（3279=3279）全部通过；浏览器控制台 0 error / 0 warn。

---

### 1.16 v3.8.4–v3.10.0 — 电台闭环 / GUI 增强 / 种子电台 / 备份与控制（2026-12-16）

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

### 1.17 v3.8.0 — 去蒸馏电台式推荐 + 同步机制重构（2026-12-16）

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

### 1.18 v3.7.0 — GUI-only 清理 + 推荐系统升级 + 数据正确性修复（2026-12-16）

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

### 1.19 v3.6.2 — GUI 语音对话：DeepSeek ASR + TTS（2026-12-16）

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

### 1.20 v3.6.1 — 音质降级链与二维码登录修复（2026-12-16）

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

### 1.21 v3.6.0 — 流派补齐链路修复（2026-12-16）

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

### 1.22 v3.3 — 数据源隔离与同步重构（2026-07-03 晚）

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

### 1.23 v3.4 — 展示与播放分离（2026-07-12）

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

### 1.24 v3.5 — LLM 推荐链路全面修复（2026-07-12）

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

### 1.25 v3.5.1 — 推荐卡片播放按钮（2026-07-13）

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

### 1.26 v3.2 — 全模块 UID 数据隔离（2026-07-03 晚）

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

### 1.27 v3.1 — 功能增强（2026-07-03 白天）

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

### 1.28 v3.0 — Mineradio 方案迁移（2026-06-30）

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

详细登录方案见 `docs/development/LOGIN-GUIDE.md`。

**v3.0.1 修补**（2026-07-01）：CLI Puppeteer 网页登录支持、文档审计校正（双模式确认已实现）。

---

### 1.29 v2.2 — GA 正式版（2026-06-30）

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

### 1.30 v2.0 — 架构升级（2026-06-29）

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

### 1.31 v1.0 — MVP 初始版本（2026-06-28）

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

### 2.1 整体分层（当前实现）

```
┌──────────────────────────────────────────────────────────────┐
│ 第四层 桌面 GUI（浏览器窗口，唯一界面；CLI 已于 v3.7.0 移除）  │
│   Node.js http + SSE（127.0.0.1:21370）+ 原生 HTML/CSS/JS      │
│   · v2 电台台面 .console + 节目手记 .main（始终同时展示）       │
│   · renderer.js（SSE/播放/TTS/对话）+ console-ui.js（台面/渲染）+ lyric-engine.js（纯逻辑）│
│   · playback-intent.js（语音意图纯逻辑）                        │
│   · 自托管字体 Space Grotesk / Inter / JetBrains Mono          │
└──────────────────────────────────────────────────────────────┘
                          ▲ REST API / SSE / fetch
┌──────────────────────────────────────────────────────────────┐
│ 第三层 Context Window（按 UID 注入电台上下文）                  │
│   buildContextWindow(): 电台会话 + 候选池 + 场景/探索度 +       │
│   最近对话 + 反馈排除 + 天气；streaming 优先；parseDecision Zod │
│   say-extractor（流式 say 增量解码）+ scene-presets             │
└──────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────┐
│ 第二层 本地大脑                                               │
│   nl-handler · deepseek（流式→整包→rules）· radio-session      │
│   radio-stats · radio-continue · player（队列/历史/反馈）      │
│   scheduler · tts · backup · state.db（sql.js WASM，按 UID 隔离）│
└──────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────┐
│ 第一层 外部上下文                                             │
│   ncm（Puppeteer 登录/Cookie/同步/每日推荐/单飞 sync-service） │
│   brain（DeepSeek 对话/ASR/TTS，密钥仅 secrets.json）          │
│   music（搜索/5级音质直链/相似/歌词缓存）· voice（天气/TTS 兜底）│
└──────────────────────────────────────────────────────────────┘
```

### 2.2 桌面 GUI 数据流

```
[登录] POST /api/login/web/start → Puppeteer 打开官方页 → 轮询 /api/login/web/status
       → 检测 MUSIC_U → 保存 Cookie/用户信息 → SSE login-done → 自动增量同步
       → SSE sync-start / sync-done（单飞 sync-service）

[对话] 输入框/语音 → POST /api/nl {text, count, scene, explore, sayLen}
       → callLLM: chatStream(stream:true) → say-extractor 增量解码
       → SSE nl-say {text, stream:true, final:false} 逐句上屏 + 流式 TTS 按句入队
       → parseDecision: SSE nl-say final + nl-decision {tracks, reason, playNow}
       → 流式失败回退整包 chat() → 再失败 fallbackRules（本地候选池）
       → messages / radio_sessions 落库

[播放] 卡片/点播/语音 → POST /api/player {action:'play'|'play_list'|...}
       → 后端解析直链（song_id 优先 / 灰歌同名替代）→ player 队列 + SSE play-command
       → 前端 HTML5 Audio + Web Audio（淡入淡出 + muteGainNode + TTS ducking）
       → SSE player-state 每秒推送（前端进度优先本地 currentTime，避免拖动回跳）
       → 播完：单曲循环（本地重播+replay）/ 随机（推荐批次优先）/ 自动续播 /api/radio/next

[歌词] 切歌 → GET /api/lyric?song_id= → getLyric（120 首缓存）
       → parseLyric / getLyricState → 词幕三渲染器（rAF 驱动 --p / --glow / 走带）

[统计] SSE sync-done → 面板刷新；GET /api/radio/stats 即时只读 SQL
```

### 2.3 部署形态

- **单进程本地服务**：`npm start` 启动 HTTP 服务（默认端口 21370，仅绑定 `127.0.0.1`）并打开系统浏览器。
- 无 CLI 模式（`bin/`、`layer4-cli/` 已于 v3.7.0 删除）；无 Electron 二进制依赖（用 Node http + 浏览器）。
- 后端定时任务（node-cron）与同步在服务进程内运行。

### 2.4 当前目录结构

```
deepaudio/
├── docs/                              # 文档（索引 docs/README.md）
│   ├── product/                       #   REQUIREMENTS.md / UPDATE-LOOP.md
│   ├── development/                   #   DEVELOPMENT.md / LOGIN-GUIDE.md
│   ├── design/                        #   UI-REDESIGN-RESEARCH.md / UI-CONSOLE-REVIEW-v2.md / MOTIONSITES-EXPLORATION.md / MURMUR-SCENES-v3.{14,15}.md
│   ├── handoffs/                      #   HANDOFF-2026-12-25-v3.14.0.md
│   └── archive/                       #   历史方案/分析/旧交接
├── config/
│   ├── secrets.json                   # DeepSeek API Key（gitignore，不进仓库）
│   └── secrets.example.json
├── electron/
│   ├── main.js                        # Node HTTP 服务（127.0.0.1）+ REST API + SSE + 静态/字体路由
│   ├── audio-proxy.js                 # 音频代理（域名白名单防 SSRF，可单测）
│   └── renderer/
│       ├── index.html                 # 电台台面 + 节目手记（v3.12.0）+ 开机遮罩/登录场景（v3.13.0）
│       ├── boot.js                    # ★ v3.13.0 启动开机动画（黑屏灯丝线/扫频/ON AIR/按登录态退场）
│       ├── scene-renderer.js          # ★ v3.14/v3.15 五台场景编排（#scene-stage/1.7s 过渡/懒加载/五路环境音/封面取色/降级）
│       ├── scenes/                    # ★ 场景模块：rain / midnight+galaxy-shader / commute / workout / study
│       ├── scenes.css                 # ★ Murmur 五台真实场景 + 冷调玻璃面板 + 四个 HUD + fallback
│       ├── audio/                     # ★ 五台环境音 loop（rain/night/commute/workout/study，12s 合成）
│       ├── console-ui.js              # ★ 台面状态机 / 场景频道 / 静音 / 队列条 / 歌词渲染 /「词幕」/ 场景 dataset
│       ├── lyric-engine.js            # ★ 歌词纯逻辑（parseLyric/getLyricState/splitPhrases，ESM+window.LyricEngine）
│       ├── playback-intent.js         # 语音播放意图解析（可单测）
│       ├── renderer.js                # 前端逻辑（fetch + SSE + HTML5 Audio + 流式气泡/TTS + 语音）
│       ├── style.css                  # v2 视觉体系 + 歌词三渲染器 + 响应式 + v3.13 聆听室/Murmur/封面墙/唱盘
│       ├── fonts/                     # 自托管 woff2（Space Grotesk / Inter / JetBrains Mono）
│       └── fx/                        # 动效资源（如有）
├── tests/                             # vitest 单测 16 文件/97 用例 + tests/e2e 浏览器回归（full/v3/scenes）
├── layer1-external/
│   ├── ncm/                           # 登录(web-login/account/cookie-store) / 同步(sync-manager/sync-service) / 每日推荐
│   ├── brain/                         # DeepSeek client（流式/整包/密钥）+ speech（ASR/TTS）
│   ├── music/                         # netease（搜索/音质降级/歌词 getLyric）· similar（相似歌曲）
│   ├── voice/                         # tts 兜底 / weather / feishu / upnp
│   └── user/                          # routines / playlists / mood-rules
├── layer2-local-brain/
│   ├── nl-handler.js                  # NL 编排（展示优先 + 对话落库 + 电台记录）
│   ├── radio-session.js               # 电台会话状态 + 候选池构建
│   ├── radio-stats.js                 # 电台历史统计（纯只读即时 SQL）
│   ├── radio-continue.js              # 自动续播请求编排
│   ├── backup.js                      # 跨设备备份导出/导入（事务化）
│   ├── deepseek.js                    # LLM 中枢（流式优先→整包→rules）
│   ├── player.js                      # 播放状态/队列/历史栈/previous/replay/反馈
│   ├── scheduler.js                   # Cron 调度
│   ├── state.js                       # SQLite 建表 + 迁移 + 原子落盘
│   ├── context.js                     # 电台上下文拼装
│   ├── tts.js                         # TTS 缓存/合成
│   └── logger.js                      # pino 日志
├── layer3-context/
│   ├── window.js                      # buildContextWindow() 按 UID 注入
│   ├── say-extractor.js               # 流式 say 增量解码器
│   ├── scene-presets.js               # 场景/探索度档位纯逻辑
│   ├── parser.js                      # 可变数量 Zod 校验 + playNow + 截断修复
│   └── prompts/persona.md             # 电台 DJ 角色（v3.11.4）
├── ui-mockup/                         # 设计原型（radio-console-deepaudio-v2.html 等）与预览脚本
└── package.json                       # version 3.14.0；start → node electron/main.js；依赖 raindrop-fx
```

---

## 3. 技术栈（实际）

| 层 | 技术 | 说明 |
| --- | --- | --- |
| 运行时 | Node.js ≥ 20（ESM） | `package.json` engines；推荐 22 LTS |
| 桌面 GUI 后端 | Node.js http + SSE | 零框架依赖，仅绑定 `127.0.0.1:21370` |
| 桌面 GUI 前端 | Vanilla HTML/CSS/JS | v2 触感电台台面；自托管 woff2；Web Audio API；无构建步骤 |
| 歌词 | 网易云 LRC + 自研解析/插值引擎 | rAF ~30fps；流式/台阶/族群三渲染器；「词幕」注册表 |
| 数据库 | sql.js (WASM) | 零原生依赖；state.db 按 UID 隔离；原子写盘 |
| LLM / 语音 | DeepSeek（deepseek-flash，OpenAI SDK） | JSON Mode；chatStream 流式优先 + 整包回退 + rules 兜底；ASR/TTS |
| 音乐源 | NeteaseCloudMusicApi v4.32 | CJS→ESM 桥接；5 级音质降级；歌词/相似歌曲/每日推荐 |
| 网页登录 | puppeteer-core v25.2 | 使用系统 Chrome/Edge，不下载浏览器 |
| 音频播放 | 浏览器 HTML5 Audio + Web Audio | 前端播放；后端维护队列/状态并 SSE 同步；`/api/audio` 代理白名单 |
| TTS | DeepSeek TTS + edge-tts / Google / Windows SAPI 兜底 | 前端流式句子队列；501 回退浏览器 speechSynthesis |
| 调度 | node-cron | morning_plan / morning_brief / mood_check / alarm |
| 校验 | zod | Decision / parser 校验与容错 |
| 日志 | pino + pino-pretty | 敏感字段 redact |
| 测试 | vitest + puppeteer-core E2E | 16 文件/97 单测；full E2E 20；v3 E2E 16；scenes E2E 8 |
| 天气 | ip-api / myip.ipip.net 定位 + Open-Meteo 天气（wttr.in 最后兜底） | 内存缓存 30 分钟 + 后台刷新；不阻塞 NL 主链路；失败 `available:false` 不伪造温度 |

---

## 4. 桌面 GUI API 设计

### 4.1 服务端（electron/main.js）

| 端点 | 方法 | 说明 |
| --- | --- | --- |
| `/`、`/index.html` | GET | 主界面 HTML（v3.12.0 电台台面 + 节目手记 + v3.13.0 开机遮罩 + v3.14.0 场景舞台/雨量 HUD） |
| `/style.css`、`/scenes.css`、`/renderer.js`、`/console-ui.js`、`/lyric-engine.js`、`/playback-intent.js`、`/boot.js`、`/scene-renderer.js` | GET | 静态资源（`scenes.css` 为 v3.14.0 场景/玻璃皮肤；`lyric-engine.js` 为 ESM 模块） |
| `/scenes/rain-scene.js`、`/scenes/midnight-scene.js`、`/scenes/galaxy-shader.js`、`/scenes/commute-scene.js`、`/scenes/workout-scene.js`、`/scenes/study-scene.js` | GET | v3.14/v3.15 五台场景模块（动态 import 懒加载 ESM） |
| `/audio/rain-loop.wav`、`/audio/night-loop.wav`、`/audio/commute-loop.wav`、`/audio/workout-loop.wav`、`/audio/study-loop.wav` | GET | 五台本地环境音循环（各 12s，`Cache-Control` 1 天） |
| `/vendor/raindrop-fx.js` | GET | v3.14.0 从 `node_modules/raindrop-fx/bundle/index.js` 提供的 UMD bundle（仅雨窗 WebGL 时加载） |
| `/api/cover?song_id=` | GET | v3.14.0 专辑封面同源代理（getSongDetail → 域名白名单 → fetch → 160 条内存缓存；非数字/失败 404） |
| `/fonts/*.woff2` | GET | 自托管字体（Space Grotesk / Inter / JetBrains Mono） |
| `/api/events` | GET | **SSE 流**（见 4.2） |
| `/api/audio` | GET | 音频代理（白名单域名，防 SSRF，支持 Range） |
| `/api/login/web/start` | POST | 启动 Puppeteer 自动登录会话 |
| `/api/login/web/status` | GET | 轮询登录状态 |
| `/api/login/web/cancel` | POST | 取消登录并关闭浏览器 |
| `/api/login/web/check` | GET | 检查系统浏览器与 puppeteer-core 可用性 |
| `/api/login-web-cookie`、`/api/login-cookie` | POST | Cookie 导入登录（备用） |
| `/api/login-qr`、`/api/login-phone` | POST | 二维码 / 手机号密码（降级） |
| `/api/user/info` | GET | 用户信息 + 同步状态/时间/是否同步中 |
| `/api/check-login` | GET | 检查登录态 |
| `/api/logout` | POST | 退出登录（保留缓存、清凭证） |
| `/api/clear-cache` | POST | 清空本地缓存 |
| `/api/sync`、`/api/sync/smart` | POST | 手动同步 / 智能同步（统一走单飞 sync-service） |
| `/api/sync/status` | GET | 同步状态 |
| `/api/songs` | GET | 歌曲列表（全部 / 喜爱 / 分页） |
| `/api/songs/count` | GET | 分类计数 |
| `/api/local-likes` | GET | 平台内喜欢列表 |
| `/api/likes/toggle` | POST | 推荐卡片 ♡ 直接喜欢/取消 |
| `/api/nl` | POST | 自然语言 → 流式/整包 LLM → SSE 推送（透传 count/scene/explore/sayLen） |
| `/api/radio/next` | POST | 电台自动续播生成下一批（透传 scene/explore/sayLen） |
| `/api/radio/stats` | GET | 电台历史统计（纯只读即时 SQL；未登录 401） |
| `/api/player` | POST | 播放控制：`play / play_list / enqueue_list / skip / previous / replay / pause / resume / like / toggle_like / dislike` |
| `/api/player/queue` | GET | 播放队列 |
| `/api/player/load-ncm` | POST | 从网易云缓存加载队列（仅 liked） |
| `/api/status` | GET | 播放器状态 |
| `/api/search?q=` | GET | 搜索歌曲 |
| `/api/similar?song_id=` | GET | 相似歌曲（种子电台） |
| `/api/lyric?song_id=` | GET | 当前歌曲歌词（lrc/tlyric/romalrc/pureMusic；缓存 120 首） |
| `/api/taste` | GET | 即时统计（蒸馏画像已退役） |
| `/api/daily` | GET/POST | 每日推荐缓存查询/刷新 |
| `/api/backup/export`、`/api/backup/import` | GET/POST | 备份导出/导入（不含 Cookie，导入事务化） |
| `/api/weather` | GET | 天气（缓存；多源定位 + Open-Meteo；失败 `available:false`） |
| `/api/asr` | POST | DeepSeek ASR（原始 WAV/音频二进制） |
| `/api/tts` | POST | DeepSeek TTS（WAV；无 Key/不可用返 501 供前端记忆回退） |

> 说明：旧 `/api/song/lyrics` 预留占位由 `/api/lyric` 取代；`/api/song/detail`、`/api/song/similar` 预留占位未启用（相似歌曲走 `/api/similar`）。

### 4.2 SSE 事件

| 事件 | 方向 | 数据 |
| --- | --- | --- |
| `player-state` | Server→Client | `{state, current, queue_length, position_ms, isLiked, ...}`（播放中每秒/状态变化） |
| `play-command` | Server→Client | `{action:'play'/'pause'/'resume', url, track}` — HTML5 Audio 指令 |
| `login-done` | Server→Client | `{success, nickname, userId, avatarUrl, method}`（含失败/退出/清缓存） |
| `qr-scanned` | Server→Client | `{status, message}` — 二维码已扫码待确认 |
| `sync-start` / `sync-done` / `sync-error` | Server→Client | 单飞同步生命周期（前端展示一次结果；统计面板联动刷新） |
| `nl-say` | Server→Client | `{text, stream, final}` — 流式/最终 DJ 播报（前端 upsert 气泡 + TTS） |
| `nl-decision` | Server→Client | `{tracks, reason, mode, scene, explore, playNow, ...}` — 推荐卡片/点播 |
| `scheduler-event` | Server→Client | 调度事件（morning_brief 等） |

---

## 5. 数据库表结构

采用 **SQLite (sql.js WASM)**，11 张表 + DBWrapper 兼容层（v3.10.5 起 `plays` 表退役：v3.3 起零读写，SCHEMA 移除，旧库由启动时 `dropRetiredTables()` 自动 DROP，`cleanup-guards` 守卫测试防复活；更早的 `taste_profile` / `genre_cache` / `ncm_playlist_sync` 已随 v3.10.3 同机制清理）。

| 表 | 说明 |
| --- | --- |
| `messages` | 对话流水（含 `uid` 列，按用户隔离，多轮上下文来源） |
| `ncm_songs` | 网易云歌曲本地镜像（PK=`(song_id,source,uid)`；仅 `source='liked'`，非 liked 历史来源启动时清理） |
| `local_likes` | 平台内喜欢列表（PK=`(song_id,uid)`，与网易云物理隔离） |
| `radio_sessions` | ★v3.8.0: 电台会话状态（uid 主键：风格/已推荐历史/最近批次，供去重与延续）；★v3.11.1: 增加 `scene / explore` 列（自动迁移 + 备份同步） |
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

### 6.1 ★ 电台推荐链路（NL → LLM 流式，v3.11.0；透传场景/探索度/讲解长度 v3.11.1/v3.11.4）

> 蒸馏引擎已于 v3.8.0 退役（distiller/ 目录与 taste_profile/genre_cache 表已删除），推荐改为「电台会话 + 真实候选池」直接由 LLM 编排。

```
handleNaturalLanguage(text, { count, scene, explore, sayLen, onSay })
  → callLLM({ userInput, count, scene, explore, sayLen, onSay })
      → buildContextWindow()   电台会话 + 候选池(liked抽样/每日推荐/探索配额) + 最近对话 + 反馈排除 + 天气
      → 三级链路：
        1) chatStream(stream:true, 超时 240s)          ← 流式优先
           say-extractor 状态机增量解码 "say" 字段
           → onSay(累计文本, {stream:true, final:false})   首句 <1.5s 上屏
        2) parseDecision(raw) → Zod 校验 + 占位补齐 + playNow + 截断修复
           → onSay(完整 say, {stream:true, final:true})    收尾修正
           → nl-decision 推送卡片（理由/赏析/来源标签/playNow）
        3) 流式失败 → 整包 chat()（重试+指数退避）→ 再失败 → fallbackRules（本地候选池）
      → persistConversation()  对话按 uid 落库 messages
      → recordRadioTurn()      已推荐历史/风格/场景/探索度写 radio_sessions（供下轮去重与延续）
      → 前端：流式 TTS 按句入队（v3.11.4）；playNow 空闲直播 / 播放中确认（2 分钟 TTL）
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

### 6.3 音频播放链路（浏览器 HTML5 Audio + Web Audio）

```
前端 audioPlayer（renderer.js）
  ← SSE play-command {action:'play'|'pause'|'resume', url, track}
  ← 音频经 /api/audio 代理（*.music.126.net 白名单，CORS/Range/Referer）
  → Web Audio：source → gainNode（淡入 460ms / 淡出 420ms）→ muteGainNode → destination
  → 进度：timeupdate 更新 UI（优先本地 currentTime）；进度条 pointer 拖动 scrub
  → 播完（ended）：单曲循环 → 本地 currentTime=0 重播 + POST /api/player {action:'replay'}
                  随机 → 推荐批次内随机（当前曲属于最近推荐批次）否则队列随机
                  否则 → 自动续播（/api/radio/next）或下一首
  → 静音：muteGainNode + TTS/浏览器朗读判断（ConsoleUI.isMuted()）

后端 player.js
  → 维护队列/当前曲/状态/计时（startedAt/pausedAt/accumulatedMs）/历史栈 _history（≤50）
  → play/enqueue/skip/previous/replay/feedback/toggleLike；SSE player-state 推送
  → previous()：历史栈回退并播放上一首；replay()：静默重置计时并置 playing（不重发 play-command）
```

### 6.4 TTS 链路

```
前端流式 TTS worker（v3.11.4）
  → 监听 SSE nl-say：stream=true 时按完整句切分入队 → 串行朗读 → final 收尾排空
  → /api/tts（DeepSeek TTS，WAV）；501/不可用时记 _ttsServerUnavailable，本会话改用浏览器 speechSynthesis
  → ducking：播报时压低音乐音量（gainNode），不暂停音频流；结束恢复
  → stopTts()/ttsStreamAbort()：清空队列并停止当前朗读
  → 静音开关开启时跳过朗读

服务端 TTS 兜底链（layer2-local-brain/tts.js / layer1-external/voice/tts.js）
  1. DeepSeek TTS
  2. edge-tts（中文高质量，国内可用）
  3. Google Translate TTS
  4. Windows SAPI via temp .ps1
  5. 全部失败 → 静默，不阻断播放
  合成结果按 hash 缓存到 cache/tts/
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

### 6.7 ★ 电台界面与歌词引擎（v3.12.0，`electron/renderer/console-ui.js`）

| 子模块 | 职责 |
| --- | --- |
| 台面状态机 | `STATIONS`（自由台/通勤台/深夜台/雨天台/燃动台/专注台）统一配置；`syncSceneUI` 同步显示舱、调谐刻度/旋钮、频道卡片、预设键、`#scene-select`、`da_scene`；`tuneStep/setScene`；旋钮 ↔ 隐藏原生控件双向绑定；`setThinking` + `updateOnAirState` 三态 ON AIR |
| 静音 | `toggleMute`：Web Audio `muteGainNode`、`audioPlayer.muted`、TTS/浏览器朗读判断、音量旋钮指针归零、`da_mute` 持久化；`window.ConsoleUI.isMuted()` 供 renderer.js 查询 |
| 导航/浮层 | 非互斥 `jumpToSection`；顶栏频道按钮 `#btn-channel-menu` 悬停/点击/触屏展开浮层，点击外部/Esc 关闭；v3.12.1 `#btn-toggle-console` 收起/展开左栏（`da_console_collapsed`、`Ctrl+Alt+B`、hover guard） |
| 队列条 | 轮询/刷新机箱内 `#console-queue-list`、`#queue-badge`（与主区队列面板同源） |
| 歌词解析 | `parseLyric(raw)`：LRC 行级时间戳/多时间戳/credit 识别/短语切分与时间分配；`getLyricState(ct)`：`singing / credit / interlude`、行内进度、短语进度 |
| 歌词渲染 | `renderLyricsStructure` 分支：`flow`（走带/卡拉OK填色/40%播放头/残影/计数器）、`steps`（居中三行/三角播放头/滚动入场）、`clusters`（短语旗群/当前旗描边）；`updateLyricProgress` 以 ~30fps rAF 更新 CSS 变量与 transform；`prefers-reduced-motion` 降级 |
| 词幕契约 | `LYRIC_MODES` + `LYRIC_MODE_META` 注册表；`#btn-lyric-mode` 单击菜单、滚轮循环、Enter/Space/方向键/Esc；`setLyricMode` 即时切换并写 `da_lyric_mode`；fixed 菜单定位。**新增歌词模式 = 注册项 + 渲染分支** |
| 歌词交互 | `bindLyricInteractions`：流式点击字 seek + 横向拖拽 scrub；台阶点击行 seek；族群点击旗 seek；统一 `seekLyricTo` 总线并同步进度条 |
| 歌词加载 | `loadLyricsForSong(id)` → `GET /api/lyric?song_id=`；`LYRIC_CACHE` 前端缓存；无歌词/加载/纯音乐/失败兜底 |

> 歌词引擎目前与 DOM 状态机同文件、依赖浏览器环境，**尚无独立单测**（v3.12.x 优先补：拆分纯函数或注入 fake DOM）。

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
cp config/secrets.example.json config/secrets.json
# 编辑 config/secrets.json 填入 DEEPSEEK_API_KEY（唯一密钥来源）

npm start                # → 启动 http://127.0.0.1:21370 并打开浏览器
```

**系统要求**：
- Node.js ≥ 20（推荐 22 LTS；`package.json` 已声明 engines）
- Chrome 或 Edge 浏览器（用于 Puppeteer 自动登录）
- Windows / macOS / Linux 均可

**版本**：`package.json` 当前为 `3.15.0`。

---

## 9. 测试

### 9.1 单元测试（vitest，`npm run test:run`）

**16 文件 / 96 用例全部通过**（Windows 串行执行，`fileParallelism: false` 规避 EPERM）：

| 测试文件 | 覆盖 |
| --- | --- |
| `say-extractor.test.js` | 流式 say 增量解码（任意切分一致/转义/代理对/误触发自愈/去重） |
| `lyric-engine.test.js` | ★v3.12.4: LRC 解析/多时间戳去重/credit/间奏/短语分配/singing-credit-interlude 状态机与进度（7 用例） |
| `weather.test.js` | ★v3.12.4: `weatherCodeToZh` / `isWeatherUsable` / 多源定位 + Open-Meteo + 缓存 / 全失败安全兜底（5 用例，mock fetch） |
| `deepseek-stream.test.js` | 流式成功/未出字挂/中途挂回退整包/nl-handler sayEmitted 契约 |
| `scene-presets.test.js` | 场景/探索度档位、归一化回退、配额与指令映射 |
| `radio-stats.test.js` | 统计口径、只读 SQL、与种子数据一致 |
| `radio-session.test.js` | 候选加权/反馈排除/会话持久化 |
| `backup.test.js` | 导出隔离/UID 重映射/坏行/部分备份不清库/空备份 no-op |
| `playback-intent.test.js` | 数字解析/指令映射/自动续播条件 |
| `similar-and-radio-continue.test.js` | similar 截断/异常 + 自动续播参数与回调 |
| `sync-service.test.js` | 单飞同步复用/失败广播 |
| `cleanup-guards.test.js` | 死代码不复活/退役表不回归/文档校正与密钥单一来源守卫；★v3.13.0 boot/主题/封面墙守卫；★v3.14.0 雨窗/星空守卫；★v3.15.0 通勤/燃动/专注守卫（HUD、音频图引用、Analyser/disconnect、preservesPitch、snoise/呼吸光晕、音频 loop 文件） |
| `audio-proxy.test.js` | 音频代理白名单（SSRF 防护）/Content-Type/头构造 |
| `netease-url.test.js` | 音质降级链 |
| `parser.test.js` | Zod 解析/数量补齐/playNow/截断修复/容错 |
| `ps-escape.test.js` | PowerShell 转义顺序（注入样例守卫） |

> ✅ **v3.12.4 已补**：歌词纯逻辑（解析/状态机/短语）7 用例、weather 工具与兜底 5 用例；v3 E2E 新增词幕/循环随机静音/频道浮层/面板收起/顶栏六档/登录过渡/错误检查 7 项。
> ✅ **v3.13.0 适配**：E2E 等待开机遮罩结束（`waitAppBootDone`）；V3-12 增加 `body.dataset.scene`（rainy/midnight）断言；`cleanup-guards.test.js` 增加 v3.13.0 文档/启动守卫；单测 94/94、v3 E2E 16/16、full E2E 20/20。
> ✅ **v3.14.0 适配**：`cleanup-guards.test.js` 新增场景系统守卫（单测 95/95）；v3 E2E 16/16 与 full E2E 20/20 回归通过；真实场景/降级由独立 Puppeteer 检查验证（未写入常驻 E2E）。场景设计/参数见 [`docs/design/MURMUR-SCENES-v3.14.md`](../design/MURMUR-SCENES-v3.14.md)。
> ✅ **v3.15.0 适配**：`cleanup-guards.test.js` 新增三台场景守卫（单测 96/96）；v3 E2E 16/16、full E2E 20/20；通勤/燃动/专注由独立 Puppeteer 检查（WebGL/单实例/HUD/节拍安全/降级）；设计见 [`docs/design/MURMUR-SCENES-v3.15.md`](../design/MURMUR-SCENES-v3.15.md)。
> ✅ **v3.14.0 整合发布适配**：新增 `--mode=scenes`（S-01~S-08：环境音门控、五台皮肤/清理/内部分辨率、HUD 持久化、切台顺滑度与快速切换、封面联动与封面墙、reduced-motion/无 WebGL 降级、开机动画阶段、零错误）；`cleanup-guards` 新增性能/scenes 守卫，单测 **97/97**；v3 E2E 16/16、scenes E2E 8/8、full E2E 20/20；性能优化与雨窗单例修复见 [`docs/design/SCENE-PERF-TESTS-v3.14.md`](../design/SCENE-PERF-TESTS-v3.14.md)。
> ⚠️ **仍缺**：歌词三渲染器 DOM 结构/流式点击与拖拽 seek/词幕滚轮 DOM 断言；真实 `/api/lyric` 网络缓存/纯音乐/失败兜底；ended 实际重播/推荐批次随机切歌/上一首历史栈；<1024 堆叠与 CSS 截图基线；真实扫码登录；Vinyl Scrub 惯性自动化断言；真机 GPU 60fps/节拍/极光/光带观感实测。

### 9.2 E2E 浏览器回归

- **全量**：`npm run test:e2e` → `tests/e2e/run-e2e.mjs`，20 用例；自动启停本地服务、备份并恢复 `state.db`、系统 Chrome/Edge 真实点击（含静音 fake-mic ASR、真实语音 WAV ASR、备份文件选择器导入、同步状态兜底），截图输出 `tests/e2e/artifacts/`。
- **v3 专项**：`npm run test:e2e:v3` → **16 用例**；假登录通道（`DEEPAUDIO_E2E_FAKE_LOGIN`）+ 确定性种子数据，无需真实账号与 API Key；覆盖会话恢复、统计口径、场景/探索度持久化、NL 兜底、SSE 流式气泡、sync 联动、词幕菜单/三模式、循环/随机/静音、频道浮层、面板收起、顶栏 1440–1024 六档、登录过渡（mock）与零控制台错误。
- **scenes 专项（v3.14.0 新增）**：`npm run test:e2e:scenes` → **8 用例**（`--mode=scenes`）；同样假登录 + 种子数据；覆盖环境音首次交互门控/交叉淡入/车速音调/静音、五台场景切换（单实例、旧层清理、内部渲染分辨率、雨窗二次进入不黑屏并恢复动画）、HUD 四组滑杆与呼吸开关持久化/刷新恢复、切台顺滑度（准备 <1s/长任务/帧间隔/尾段 fps）与 10 次快速连续切台、封面 fallback 取色联动与封面墙列表⇄墙/持久化、`prefers-reduced-motion`（0 次 GL 调用）与无 WebGL 降级、开机动画四阶段（POWER ON→SIGNAL SCAN→LOCKING→ON AIR）、全流程零控制台错误。
- 跑 E2E 前需确保 21370 端口空闲（会自行启停服务）。
- v3.12.4 已新增词幕/循环随机静音/频道浮层/面板收起/顶栏六档/登录过渡 E2E；v3.13.0 E2E 已适配开机遮罩并断言场景皮肤 `body.dataset.scene`；v3.14.0 场景系统用独立 Puppeteer 检查（真实播放→封面→切歌、DPR、雨量/静音/隐藏、销毁、reduced-motion/无 WebGL 降级、流星），未写入常驻 E2E；歌词 DOM 渲染与拖拽 seek、真实 ended 切歌、真实扫码登录、封面墙/主题/场景截图基线仍待后续补。

### 9.3 CI（GitHub Actions）

`.github/workflows/ci.yml`：push/PR 自动跑单测；`workflow_dispatch` 可勾选 E2E（需配置 `DEEPSEEK_SECRETS_JSON` 与 `E2E_STATE_DB_B64` secrets；E2E 截图作为 artifact 上传）。

### 9.4 真机人工冒烟

无 key 环境验证三级兜底链路（流式→整包→rules）与 501 TTS 回退；有 key 环境验证首句播报 <1.5s、讲解三档、流式 TTS、语音对话、playNow 确认流、歌词加载与播放回归。v3.12.0–v3.12.4 界面/天气/登录过渡另见交接文档 §3 的手动走查清单与新 E2E 用例。

---

## 10. 已知限制与工程债（v3.14.0 交接）

- **歌词逐字精度**：LRC 仅行级时间戳，逐字填色按字符比例插值；严格对齐需后续接入 YRC/逐字时间源。
- **剩余自动化缺口**：歌词纯逻辑 / 天气 / 词幕菜单 / 播放控制状态 / 频道 / 面板 / 顶栏六档 / 登录过渡已在 v3.12.4 补测；v3.13.0 主题/封面墙/唱盘惯性/开机动画仅手动验证与截图走查；v3.14.0 场景系统由独立 Puppeteer 脚本验证、未入常驻 E2E；仍缺歌词 DOM 渲染与拖拽 seek、真实 ended 切歌、真实扫码登录、CSS 截图基线。
- **v3.13.0 主题边界**：Murmur 皮肤只在雨天台/深夜台切换场景视觉，未提供全局深色机箱主题/自动日夜切换；Spindle 封面为确定性 CSS 生成（不拉取网易云封面图）；封面墙默认关闭以保持列表与旧选择器兼容。
- **v3.14.0 场景边界**：①大面板 `backdrop-filter` 为 2px（雨）/5px（夜）而非需求原文 20px（小玻璃件仍是 20px）——否则全屏雨滴/星点会被抹掉，详见设计文档 §6；②Galaxy 是 React Bits shader 的 vanilla WebGL2 移植（未装 React/Tailwind/shadcn）；③流星 overlay 在 UI 之上以保证可见；④`raindrop-fx`/`zogra-renderer` 为全局单例 WebGL 上下文，禁止同时实例化两个 RaindropFX（切歌过渡采用单实例分步重载背景）；⑤闪电节奏/真机 60fps 与雨滴密度尚待实机确认。
- **v3.15.0 场景边界**：①通勤台按要求保留 20px 大面板，光束/光尘通过 fixed 透明 overlay（z85/86）置于 UI 之上；燃动/专注大面板用 2px/3px 轻模糊让灯束/极光/浮尘可见；②三台均为 React Bits/Aceternity 的 vanilla WebGL2/Canvas 重实现，无新增 npm 依赖；③燃动亮度脉冲经 80ms/400ms + 斜率限幅，α 0.30→0.39（≤+30%）；④专注极光较克制，真机观感待确认；⑤频率标签同步为 88.1/101.7。
- **移动端未适配**：当前仅 ≤1020px 纵向堆叠，无 mini player / bottom sheet / 手势；窄屏（<1100px / 1020 边界）待系统走查。
- **登录界面已重做（v3.12.3）**：仅覆盖当前网页登录路径，Cookie/手机号/二维码无界面入口；登录状态流转与入场过渡无自动化测试/截图基线；演示视频为 mock 登录回调录制。
- **P2 未落地**：动态副标题/自定义台、夜间深色机箱、队列推荐理由、反馈键升级。
- **结构债**：歌词纯逻辑已拆出 `lyric-engine.js`；`console-ui.js` 仍含 UI 状态机 + 三渲染器 + 队列轮询，可继续按渲染器拆分；歌词 rAF 已改为页面隐藏/音频暂停时跳过（v3.12.4）。
- **E2E 偶发**：full 套件偶发 TTS idle 等待超时（v3.12.4 已为浏览器 speechSynthesis 加看门狗修复根因；等待阈值仍保留 60s/120s 观察）。

后续任务池（悬浮窗 / 移动端；登录界面改版已随 v3.12.3 完成主体，启动动画已随 v3.13.0 完成，五台 Murmur 真实场景已随 v3.14.0/v3.15.0 完成）与验收顺序见 [`docs/handoffs/HANDOFF-2026-12-25-v3.14.0.md`](../handoffs/HANDOFF-2026-12-25-v3.14.0.md)。
