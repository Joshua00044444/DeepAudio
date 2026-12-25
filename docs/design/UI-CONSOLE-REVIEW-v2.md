# v2 电台台面评审落地记录（P0 / P1）

> 日期: 2026-12-24
> 范围: `electron/renderer/` 真实界面（v2「触感模拟 Hi-Fi 电台台面 × 节目手记」）
> 状态: P0 与 P1 已全部落地并通过回归；v2.2~v3.0 增量已随 **v3.12.0** 发布；v3.12.4 已补界面自动化回归；v3.13.0 已落地启动开机动画与「阳光唱片聆听室」主题；v3.14.0 升级真实雨窗/星空；v3.15.0 补齐通勤台/燃动台/专注台三套真实场景（见 [`MURMUR-SCENES-v3.15.md`](./MURMUR-SCENES-v3.15.md)）；v3.14.0 整合发布完成切台性能优化与 scenes E2E（见 [`SCENE-PERF-TESTS-v3.14.md`](./SCENE-PERF-TESTS-v3.14.md)）；P2 与加分项留待后续迭代
> 交接文档: [`../handoffs/HANDOFF-2026-12-25-v3.14.0.md`](../handoffs/HANDOFF-2026-12-25-v3.14.0.md)

## 背景

v2 真实界面迁移后，收到一轮实机评审，按 P0（硬伤）/ P1（信息层级与硬件隐喻）/ P2（个性化）分优先级。
本轮先完成 **P0 全部 + P1 全部**；P2 与加分项不混入本轮，避免影响稳定性和测试。

## 已完成

### P0 · 一致性与状态

| 编号 | 问题 | 落地内容 |
| --- | --- | --- |
| P0-1 | 台名不统一（刻度写“学习”，卡片写“专注台”） | 移除 `STATIONS` 中两套称呼；统一为 `通勤台 / 雨天台 / 深夜台 / 燃动台 / 专注台`，刻度标记、频道卡片、预设键 tooltip、参数摘要、换台提示、`#scene-select` 选项文案全部同源；`default` 统一显示 `自由台`。后端 `scene-presets.js` 的统计 `sceneLabel` 保持不变以兼容既有测试。 |
| P0-2 | ON AIR 灯只有亮/灭两态且待机不明确 | 改为三态严格区分：待机（灰点 + `STANDBY`）、播放（绿常亮 + `ON AIR`）、LLM 编排中（琥珀呼吸 + `TUNING`）。`renderer.js` 在 `/api/nl`、`/api/radio/next`、换一批等调用点设置 `setThinking`，SSE `nl-say`/`nl-decision` 辅助收口；待机时屏幕左上显示 `READY`。 |
| P0-3 | 窄屏两台面/手记之间缺少导航入口 | 按用户反馈**取消互斥视图切换**：`.console` 与 `.main` 在任意宽度下始终同时展示（≤1020px 纵向堆叠）；主区 header 与 console footer 保留非互斥的「电台 / 手记」定位跳转按钮（仅 `scrollIntoView` + 高亮，不隐藏任何一栏）。 |

### P1 · 信息层级与硬件隐喻

| 编号 | 问题 | 落地内容 |
| --- | --- | --- |
| P1-4 | 显示舱主角是频率，不是正在播放的曲目 | 显示舱改为曲目优先：`#track-title` 21px 主视觉大字 + 艺人/总时长次级行；频率缩为右上角 `FM 105.8 MHz` 小字与站名 chip；待机时标题降低对比度（`is-standby`），保留底部 DJ 播报行。 |
| P1-5 | 示波器待机态是空网格，播放曲线跳动凌乱 | 按用户反馈**移除示波器曲线，替换为歌词屏**（详见 v2.2 增量）。 |
| P1-6 | 扁平 web toggle 破坏硬件隐喻；静音与音量语义重复 | 三个开关重做为带 LED 的机械自锁按键（按下位移 2px、阴影收紧、LED 点亮）；静音时音量旋钮指针归零、数值显示“静音”，解除静音弹回原音量，并同步作用到 Web Audio `muteGainNode` 与 TTS 音频。 |
| P1-7 | 旋钮缺量程 | 每个旋钮下方补范围小字：调谐 `88–108`、音量 `0–100`、探索 `0–100`、讲解 `短 · 标 · 详`、数量 `3–9 首`（按真实可选档位 3/6/9，不写不支持的 1–10）。 |

### v2.2 增量（2026-12-24 用户反馈）

1. **移除互斥视图**：不再出现「手记 / 电台」二选一；两者始终同时展示。header 的「电台 / 手记」与 console 底部的「手记 ↓」只做滚动定位与高亮，不隐藏内容。
2. **歌词屏替换示波器**：
   - 后端：`layer1-external/music/netease.js` 新增 `getLyric(songId)`（带 120 首内存缓存、LRC/翻译字段、纯音乐标记）；`electron/main.js` 新增 `GET /api/lyric?song_id=...`。
   - 前端：`console-ui.js` 解析 LRC（多时间戳/空行分族/重复行去重），按 `audioPlayer.currentTime` 同步当前句；支持 **流式**（上/当前/下一句 + 当前句逐字打字机 + 当前句可 2 行）、**台阶**（逐级缩进 + 刻度线）、**族群**（按段落分组的歌词 chip 簇 + 当前句高亮）三种样式；v2.3 起由左侧三个样式按钮直接切换（不再点歌词屏循环），记忆到 `localStorage.da_lyric_mode`。
   - 状态兜底：未播放 `♪ 点播一首歌，歌词会在这里流动`、加载中 `正在获取歌词…`、纯音乐 `纯音乐 · 请欣赏`、无歌词 `暂无歌词 · 此刻交给旋律`、失败 `歌词加载失败 · 先听旋律`；当前歌曲切换时自动重新抓取并缓存。
   - 显示舱底部（v2.3 修订）：原双 VU 表（图中那一块）替换为 `流式 / 台阶 / 族群` 三个机械按钮（54×21px，当前项琥珀高亮，`aria-pressed` 同步）；歌词区占满整行，宽度 1440 下 ~265px、1280 下 ~243px；字号放大为流式当前句 15px / 台阶当前句 14px / 族群当前句 12.5px；模式按钮点击直接切换并记忆 `da_lyric_mode`。VU 表 SVG 与 AnalyserNode 采样代码已全部移除。

### v2.4 增量（2026-12-24 用户反馈）

1. **歌词模式切换卡顿修复**：切换样式不再触发当前句重新打字/入场动画，立即完整显示当前歌词（切换实测 <10ms），仅在歌曲自然推进到下一句时保留流式逐字效果；移除了切换时的 toast 干扰。
2. **进度条可拖动**：
   - `#progress-bar-bg` 增加 pointerdown/move/up 拖动 seek（兼容原 click 跳转与 E2E），带 `scrubbing` 抓取态与可见圆形手柄；
   - 进度 UI 改为优先使用本地 `audioPlayer.currentTime`（timeupdate + updateNowPlaying），避免 SSE 每秒回写旧服务端位置造成拖动后回跳。
3. **新增随机播放 / 单曲循环机械键**（transport 右侧 `#btn-shuffle` / `#btn-loop`，带 LED 与 `aria-pressed`，本地持久化）：
   - **单曲循环**：`ended` 时本地 `currentTime=0` 立即重播（无网络重载延迟），同时调用新增的 `POST /api/player {action:'replay'}` 让后端重置计时；与随机互斥。
   - **随机播放**：若当前歌曲属于最近推荐批次（匹配 `_recommendationTracks`），下一次/播完时从该推荐批次中随机选曲；否则从当前播放队列随机；与单曲循环互斥。

### v2.5 增量（2026-12-24 用户反馈）

- **场景电台卡片区整体收起**：移除主区 `CHANNELS · 场景电台` 五张卡片行，聊天区高度 1440 下由 ~591px 增至 ~695px（+104px）。
- 改为顶栏紧凑按钮 `#btn-channel-menu`（LED + 当前频率 + 台名 + ▾）：鼠标悬停立即展开 2 列频道卡浮层；点击/触屏点击也可切换；点击某个频道后切台并收起；`Esc` 或点击外部关闭；与调谐旋钮、预设键、`#scene-select`、显示舱、`da_scene` 保持全同步。
- 精简顶栏标题区（隐藏 PROGRAM LOG / 日期小字），保证 1100–1920 宽度下频道按钮与搜索/时钟/用户/工具按钮不重叠、无横向溢出。

### v3.0 增量（2026-12-24 歌词模式重构 + 单键词幕 + 顶栏统一）

1. **单键「词幕」整合契约**：
   - 名称：**词幕**（替代三个平铺按钮），按钮显示 `词幕 + 当前模式 + ▾`（如 `词幕 流式 ▾`），位于歌词舱左侧。
   - 行为契约：**单击**打开/关闭 fixed 词幕样式菜单（来自 `LYRIC_MODES` + `LYRIC_MODE_META` 注册表，新增模式只需追加注册项与渲染分支即可自动出现在菜单/滚轮/键盘里）；**滚轮**在按钮上前后循环切换；**Enter/Space** 开关菜单，**↑/↓/←/→** 循环切换，**Esc** 关闭；菜单项支持鼠标/键盘（↑↓ + Enter）；点击外部/页面滚动关闭；选择后立即切换并持久化 `da_lyric_mode`。
   - 菜单用 `position: fixed` 计算定位（避免被显示舱 `overflow:hidden` 裁切），当前项带橙色 LED 与对勾。
2. **共享歌词引擎**：
   - `parseLyric` 输出 `lines`（start/end/credit/singingIndex）+ `phrases`（按标点/气口切分并分配比例时间）；`singingTotal` 仅统计非 credit 行；`getLyricState(ct)` 统一输出 `singing / credit / interlude` 状态、行进度与短语进度；rAF ~30fps 驱动 `--p`（Karaoke 填色）、`--glow`、走带 transform。
   - 注：网易云 LRC 仅提供行级时间戳，逐字填色按「本行起点 → 下一行时间」按字符比例插值，行内平滑；若需要严格 <80ms 逐字对齐，后续可接 YRC/逐字时间源。
   - 共享交互：流式支持点击字 seek + 横向拖拽 scrub；台阶点击行 seek；族群点击任意旗 seek；均走同一个 `seekLyricTo` 总线并同步进度条。
3. **流式 LyricFlow**：已唱字 `#FFB649` + bloom 余辉，未唱字 35% 暗琥珀；信号橙 `#E84E1B` 垂直播放头固定在舱内 40% 宽处（顶端微光）；整行 `translate3d` 右→左走带（速度=行时长）；左/右缘上一句/下一句残影渐隐；左上角 JetBrains Mono 磁带计数器（`07/43`，credit 不计数）；credit 行显示暗斜体小字；间奏显示 `· 间奏 ·`；`prefers-reduced-motion` 时取消走带、静态居中、保留填色。
4. **台阶 LyricStack**：居中三行层级（上句 40% 暗、当前句 100% 亮大一号逐字填色、下句 40% 暗）；删除 `-` 列表前缀，当前句左侧为信号橙小三角播放头（随 `charProgress` 微脉冲）；换行时 220ms `cubic-bezier(0.22,1,0.36,1)` 垂直入场；hover 提亮 60% + 点击 seek；credit 暗斜体；间奏降暗居中；上下缘渐隐遮罩；reduced-motion 无滚动。
5. **族群 LyricCluster**：重构为「短语旗群」而非筛选 chips：按标点/气口切短语旗，**只有当前旗有描边+辉光+逐字填色**；past 22% 左塌缩、upcoming 55%、later 30%，无边框无按钮感；credit 旗无边框暗斜体；两行换行流 + 轻微传送带左移；新当前旗 `scale .9→1` 弹入；hover 提亮 60%、点击旗 seek；reduced-motion 静态旗群。
6. **顶栏格式统一**：`对话/歌曲库` tabs、`电台/手记` 跳转、频道按钮、搜索框统一为同高胶囊（≥1280 为 30px，≤1280 为 28px，`999px` 圆角、同一渐变/边框/阴影/字号），修复“有大有小不美观”。

### v3.12.1 增量（2026-12-24 左侧台面收起/展开）

- **ZCode 式切换面板**：主栏顶栏最左 `#btn-toggle-console`（侧栏分割图标，30px / ≤1280 28px，与顶栏胶囊统一），悬浮/聚焦显示深色 tooltip `切换面板` + 键帽 `Ctrl+Alt+B`。
- **收起/展开**：单击或 `Ctrl+Alt+B` 切换 `#app.console-collapsed`；`.console` 隐藏、`.main` 占满整行（1440 下 980 → 1400px）；按钮收起态信号橙高亮，`aria-expanded`/`aria-label` 同步；`localStorage.da_console_collapsed` 记忆（刷新保持）。
- **联动与防误触**：收起时关闭频道浮层与词幕菜单；布局左移时静止鼠标可能被动落到频道按钮，加入 450ms hover guard 防误弹；点击「电台」跳转若左栏折叠会先展开再定位；≤1020px 堆叠布局下同样可收起/恢复。

### v3.12.2 增量（2026-12-24 顶栏响应式修复）

- 修复 1021–1366px 桌面宽度下 `.head-tools` 向左溢出、搜索框压频道按钮、用户胶囊被压扁的问题。
- 断点：≥1440 单行（搜索 160px）；1340–1439 紧凑单行（28px 胶囊 / 22px 工具按钮 / 搜索 140px）；≤1339 两行（第一行导航/频道，第二行搜索自适应+时钟+用户+工具，不隐藏任何入口）；左台面收起时 1021–1439 保持单行。
- 扫描宽度 1440/1439/1366/1340/1339/1280/1260/1200/1150/1101/1100/1060/1024/1020 均 0 重叠、0 溢出；收起态 1280/1200/1100/1024 单行无重叠。

### v3.12.3 增量（2026-12-25 登录界面重做 + 入场动画）

- **登录界面**：`#login-overlay` 改为「电台开机 / 连接网易云」双栏机壳（格栅 + 橙色声波 Logo + 石板显示窗 / 三步引导 + 状态 LED + 机械 START 键 + 文字跳过链接），全部去除 emoji；保留原登录 ids 与网页登录流程；≤820px 单列、≤480px 紧凑。
- **入场过渡**：登录成功（轮询 / SSE 共用防重入）→ 显示窗 `TUNING`（指针 32%→78%→66%、扫描线、亮度脉冲）→ 380ms `ON AIR`（LED 绿）→ 720ms 后静止停顿 300ms → 1020ms 机壳放大模糊淡出 + 主界面台面/手记分层滑入 → 1640ms 收尾；reduced-motion 压缩。
- **产出**：`docs/screenshots/login-enter-transition.mp4`（1440×900 / 30fps / 6.5s）与登录/过渡关键帧。

### v3.12.4 增量（2026-12-25 测试补课 + 小问题修复）

- 歌词纯逻辑拆出 `electron/renderer/lyric-engine.js` 并补 7 用例单测；weather 补 5 用例单测；v3 E2E 增至 16 用例。
- 修复 `isWeatherUsable(null)`、TTS 浏览器合成看门狗、歌词 rAF 后台/暂停空转。

### v3.13.0 增量（2026-12-25 启动开机动画 + 阳光唱片聆听室主题）

- **启动开机动画**：`boot.js` + `#boot-overlay`（`/boot.js`）——黑屏灯丝线展开 → 显示窗/机壳点亮 → `SIGNAL SCAN` 88→108 → `LOCKING` 88.0 → `ON AIR`（暖琥珀分段遥测刻度）→ 按登录态退场（已登录进台面 `app-enter` / 未登录进登录机壳 `bootLoginIn`）；接口慢停在 ON AIR，5s 兜底，reduced-motion 压缩。参考 MotionSites CRT + Uplink Loader，见 [`MOTIONSITES-EXPLORATION.md`](./MOTIONSITES-EXPLORATION.md)。
- **阳光聆听室主题（Quietpress × Vinyl）**：新增 `--sky/--moss/--wood/--vinyl`；`body` 天空-阳光-苔藓渐变 + 鼠标 `--sun-x/--sun-y` 环境顶光（React Bits Spotlight 思路）；登录页 `.login-scene` 逆光太阳 + 大黑胶 + 苔藓；台面 `#console-vinyl` 播放旋转；空状态黑胶静置意象。
- **Murmur 场景皮肤**：`syncSceneUI()` 写 `body.dataset.scene`；`rainy` 蓝调雨窗/雨丝/冷调玻璃面板/海军蓝显示窗；`midnight` 深夜星空/冷调面板；其他场景保持聆听室。
- **Spindle 唱片墙**：`#btn-songs-view` 列表/封面墙切换（默认列表、`da_songs_view` 记忆）；`.song-cover` 为 FNV 哈希确定性 CSS 封面（调色板 + 高光 + 黑胶标 + 首字）；墙模式响应式网格（1440 下 6 列）。
- **Vinyl Scrub**：进度手柄黑胶化 + 播放旋转；拖动松手按末速 190ms 惯性滑行（`coasting`，±0.18 限制），保留点击 seek 与防回跳。
- **验证**：单测 16 文件/94 用例（含 v3.13.0 守卫）；v3 E2E 16/16（V3-12 增加 `body.dataset.scene` 断言、`waitAppBootDone` 适配开机遮罩）；full E2E 20/20；截图 `docs/screenshots/v313-*.png`、`boot-*.png`、`boot-sequence-preview.mp4`。

### v3.14.0 增量（2026-12-25 Murmur 真实场景系统）

- **场景架构**：`scene-renderer.js` 管理 `#scene-stage` 双层（1.7s 交叉过渡）、模块懒加载/销毁、WebGL 上下文释放、DPR≤1.5、`document.hidden` 暂停、FPS<45 自动降密、加载竞态保护；仅手动切换雨天台/深夜台触发。
- **雨天台**：`scenes/rain-scene.js` + `raindrop-fx@1.0.8` WebGL2 雨滴；远景 = 封面（`/api/cover?song_id=`）放大 + blur 30px+ + 压暗 + 主色叠加 + bokeh；雨量三档滑杆 `#rain-intensity`（细雨/中雨/大雨，`da_rain_intensity`）联动雨滴参数与 `/audio/rain-loop.wav` 音量；20–40s 微闪电；`.glass-bead` 面板水珠；降级为静态封面 canvas + CSS 雨丝。
- **深夜台**：`scenes/midnight-scene.js` + `scenes/galaxy-shader.js`（React Bits Galaxy shader vanilla WebGL2 移植，安静深夜参数 + 鼠标轻斥力）；每 8–15s 一颗 215° 流星（`body > .meteor-overlay` 在玻璃之上）；弯月 8s 呼吸光晕 + 地平线雾光 + `/audio/night-loop.wav`（较中雨低 30%）；降级为 CSS 星点 + 闪烁。
- **封面联动**：canvas 取色 → `--scene-accent*` 用于面板描边、进度条、雨窗色调（深夜降饱和）；切歌 2s 分步重载背景（单 RaindropFX 实例，避免 zogra 全局上下文花屏）。
- **玻璃面板**：`scenes.css` 冷调玻璃/内发光描边/深色磨砂卡片与浅色文字；HUD/输入框/浮层 `blur(20px) saturate(1.2)`；大面板因全屏覆盖改用 `blur(2px)`/`blur(5px)` 以便物理层可见（偏差与理由见设计文档 §6）。
- **验证**：单测 16 文件/95 用例；v3 E2E 16/16；full E2E 20/20；独立 Puppeteer 场景检查（真实播放→封面→切歌、DPR、雨量/静音/隐藏、快速切、销毁、reduced-motion/无 WebGL 降级、流星）；截图 `docs/screenshots/v314-scene-comparison.png`、`v314-rainy-window.png`、`v314-midnight-galaxy.png`、`v314-*-fallback.png`。

### v3.15.0 增量（2026-12-25 五台场景补齐：通勤 / 燃动 / 专注）

- **通勤台 88.1 晨光车窗**：Light Rays 暖金右上光束（vanilla WebGL2，34s 轻摆，UI 之上透明覆盖层）+ 78 颗光束遮罩光尘 + 暖光滤镜封面远景 + 8 组右→左漂移 bokeh + 光带（15–30s/360ms/峰值 0.24）；车速三档（慢行/巡航/疾驰）联动漂移速度、光带频率、环境音音量+音调；晨间浅玻璃 `rgba(235,242,248,.6)+blur(20px)` + 暖金内发光 + 次级文字加深。
- **燃动台 101.7 霓虹脉冲现场**：红/橙舞台灯束 WebGL2 + 火星 overlay（≤96）+ 封面主色霓虹雾光；`AnalyserNode` 20–150Hz 低频 → attack 80ms/release 400ms + 速率限幅（≤2Hz、亮度/描边 ≤±30%）→ 灯束/描边/火星；暂停回落；能量三档；碳黑玻璃 + 余烬红描边；环境音 0.06。
- **专注台 105.8 深流自习室**：Aurora 青绿极光（vanilla WebGL2，上部 1/3，speed<0.3）+ ≤22 颗无互动浮尘；封面 `blur40/saturate .3` 深青远景（切歌 3s）；6s 边缘呼吸光晕（4s 亮/2s 暗，峰值 0.12，HUD 可关）；氛围两档；深青玻璃；环境音 0.04（五台最低）。
- **共用**：五台共用 `SceneRenderer` 单实例渲染（切走即时暂停 + 1.7s 淡出 + 1.88s 销毁）、五路环境音 crossfade、封面主色调制、统一 DPR≤1.5/hidden/自动降密/降级；`window.DeepAudioAudio`；频率同步 88.1/101.7；无新增 npm 依赖。
- **验证**：单测 16 文件/96 用例；v3 E2E 16/16；full E2E 20/20；独立 Puppeteer 三台检查通过；截图 `docs/screenshots/v315-{commute,workout,study}.png` 与五宫格 `v315-five-scenes-comparison.png`。

## 验证

- `npm run test:run`: 97 / 97 通过（16 文件，含 v3.13.0 启动守卫 + 场景守卫 + 性能/scenes E2E 守卫）；`test:e2e:scenes` 8/8 通过
- `npm run test:e2e:v3`: 16 / 16 通过
- `npm run test:e2e`: 20 / 20 通过
- 手动验证：ON AIR 三态、换台/旋钮/静音联动、歌词三样式与真实 LRC 同步、词幕菜单/滚轮/键盘切换耗时 ms 级、流式逐字填色+固定40%播放头+走带、台阶三行居中/三角播放头/点击 seek、族群当前旗唯一描边+点击 seek、credit/间奏状态、进度拖动至 70% 且不回调、单曲循环立即重播、随机播放命中推荐批次歌曲、`/api/lyric` 返回、频道按钮悬停浮层与切换同步、1440/1280/1100 顶栏同高无重叠、800px 下双栏同时展示且定位跳转可用、无横向溢出与控制台错误；v3.13.0：开机黑屏→扫频→ON AIR→已登录/未登录退场、reduced-motion、雨天/深夜皮肤、封面墙切换与 100 项/6 列、进度惯性、登录页/空状态黑胶场景截图走查均无 pageerror；v3.14.0：真实雨窗/星空、雨量三档与雨声、首击前静音、静音/hidden/切歌过渡、降级与流星截图走查无 pageerror。

## 后续待办（P2 / 加分项，未在本轮实现）

- **P2-8 个性化台**：用已有 `radio_sessions.style` / 最近推荐 `reason` 做动态副标题；长按预设键自定义台（需要新交互与持久化）。
- **P2-9 夜间主题**：v3.13.0 已为深夜台/雨天台增加 Murmur 场景皮肤，v3.14.0 升级为真实雨窗 / Galaxy 星空（见设计文档 `MURMUR-SCENES-v3.14.md`），但仍是手动场景联动而非全局深色机箱 token / 自动日切换；如需全局夜间模式可继续。
- **加分项**：UP NEXT 展示推荐理由（需队列携带 `reason`）；收藏/跳过升级机械反馈键（现有 `#btn-like` / `#btn-dislike` 已有反馈 API，可改外观）。

## 涉及文件

- `electron/renderer/index.html`：台面显示舱重构、视图切换入口、旋钮量程、场景选项文案统一、开机遮罩、登录场景、`#console-vinyl`、`#btn-songs-view`
- `electron/renderer/boot.js`（v3.13.0）：启动开机动画（黑屏灯丝线/扫频/ON AIR/按登录态退场）
- `electron/renderer/scene-renderer.js` + `scenes/*.js` + `scenes.css` + `audio/*.wav`（v3.14.0/v3.15.0）：Murmur 五台真实场景系统（雨窗/星空/晨光车窗/霓虹脉冲现场/深流自习室/环境音/降级）
- `docs/design/MURMUR-SCENES-v3.14.md`、`MURMUR-SCENES-v3.15.md`：五台场景设计、参数、依赖与偏差
- `electron/renderer/style.css`：三态 ON AIR、机械开关、视图切换、曲目主角排版、范围标识；v3.13.0 聆听室主题/Murmur 场景皮肤/Spindle 封面墙/Vinyl Scrub
- `electron/renderer/console-ui.js`：三态状态机、非互斥定位跳转、静音/音量联动、歌词引擎（LRC 解析/三样式/同步/缓存）、场景 dataset、环境顶光、唱盘旋转
- `electron/renderer/renderer.js`：LLM 编排中状态钩子、开关状态类、静音 TTS 支持、登录过渡、boot 接入、封面墙、进度惯性
- `electron/main.js`：静态路由（console-ui/boot/字体）+ `GET /api/lyric`
- `layer1-external/music/netease.js`：`getLyric()` 歌词获取与缓存
- `docs/design/MOTIONSITES-EXPLORATION.md`：v3.13.0 启动特效与界面风格调研
- `docs/archive/HANDOFF-UI-REDESIGN-v2.md`：更新当前状态说明

---

## v3.14.0 整合发布性能优化（2026-12-25）

场景系统整合发布（五台场景 + 切台性能优化 + 常驻 `scenes` E2E）已完成：背景合成 ≤560px、各场景 WebGL 延迟初始化、空闲预热脚本、Galaxy/Aurora/光束低分辨率重写与粒子精灵缓存、五台大面板去 backdrop 模糊、通勤 bokeh 移入 shader；并修复 raindrop-fx 二次实例黑屏（雨窗唯一常驻实例复用）。详见 [`SCENE-PERF-TESTS-v3.14.md`](./SCENE-PERF-TESTS-v3.14.md) 与 [`HANDOFF-2026-12-25-v3.14.0.md`](../handoffs/HANDOFF-2026-12-25-v3.14.0.md)。
