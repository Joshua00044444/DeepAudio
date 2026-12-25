# MotionSites 探索记录 — v3.13.0 启动特效与界面风格候选

> ✅ **状态（2026-12-25）**：本文推荐方案已落地为 v3.13.0——启动动画取 CRT + Uplink Loader 机制；界面采用 Quietpress（Audio Showcase）× Vinyl 的「阳光唱片聆听室」主方向；Murmur 作为雨天/深夜场景皮肤；Spindle 封面墙（`#btn-songs-view`）；DawnUI Vinyl Scrub 进度条惯性；React Bits Spotlight 式鼠标环境顶光。v3.14.0 进一步把 Murmur 场景皮肤升级为真实雨窗（raindrop-fx）与真实星空（Galaxy shader vanilla 移植 + 流星），见 [`MURMUR-SCENES-v3.14.md`](./MURMUR-SCENES-v3.14.md)；v3.15.0 为通勤台/燃动台/专注台补齐晨光车窗（Light Rays + 光尘）、霓虹脉冲现场（舞台灯束 + 火星 + 节拍联动）、深流自习室（Aurora + 浮尘），见 [`MURMUR-SCENES-v3.15.md`](./MURMUR-SCENES-v3.15.md)。落地说明见 [`handoffs/HANDOFF-2026-12-25-v3.14.0.md`](../handoffs/HANDOFF-2026-12-25-v3.14.0.md)、[`SCENE-PERF-TESTS-v3.14.md`](./SCENE-PERF-TESTS-v3.14.md) 与 [`UI-CONSOLE-REVIEW-v2.md`](./UI-CONSOLE-REVIEW-v2.md)「v3.13.0 / v3.14.0 / v3.15.0 增量」。

> 日期：2026-12-25
> 来源：[MotionSites](https://motionsites.org/)（Website / App / Sections / Motion / Loader 目录）
> 目的：为 DeepAudio 的启动开机动效找可借鉴的网站案例，并筛选比当前 v2 电台台面更适合 / 更有潜力的界面风格方向。

---

## 1. 启动 / Loader 类案例筛选

| 案例 | 链接 | 特点 | 对 DeepAudio 的适配判断 |
| --- | --- | --- | --- |
| **CRT** | [motionsites.org/prompts/crt](https://motionsites.org/prompts/crt) | WebGL 弧面 CRT，四块屏幕（Matrix 终端 / 胶片倒计时 / 蓝色信号故障 / 8-bit 标题） | ✅ 借「黑屏显像管点亮 / 扫描线」的物理感；❌ 不借绿色终端字与故障 glitch，太赛博，不符合暖陶瓷电台 |
| **Uplink Loader** | [motionsites.org/prompts/uplink-loader](https://motionsites.org/prompts/uplink-loader) | Canvas 2D 安全连接 loader：分段进度刻度、遥测数字、扫描线、角标、噪点 | ✅ 借「分段遥测刻度 + 阶段步进 + 角标/噪点」；❌ 不借霓虹绿与科幻 HUD 配色，改成琥珀/信号橙模拟仪表 |
| **Aurora Onboard** | [motionsites.org/prompts/aurora-onboard](https://motionsites.org/prompts/aurora-onboard) | 左右分栏注册 / 登录，紫色极光玻璃质感 | ⚠️ 只参考「左右分栏」结构；冷紫玻璃与我们的暖陶瓷冲突（v3.12.3 登录页已采用更合适的电台机壳双栏） |
| **UNIT/0 ASCII Robot Eye Loader** | [motionsites.org/prompts/unit0-ascii-robot-eye-studio-hero](https://motionsites.org/prompts/unit0-ascii-robot-eye-studio-hero) | 全屏字符画机器人眼睛 loader → 像素崩解 → 杂志封面 | ⚠️ 有创意但太强视觉风格；ASCII/像素崩解与模拟 Hi-Fi 语言不搭，不采用 |
| **DawnUI · Vinyl Scrub** | [motionsites.org/prompts/dawnui-vinyl-scrub](https://motionsites.org/prompts/dawnui-vinyl-scrub) | 唱盘带惯性/摩擦启停，可拖拽搓碟、甩动切歌 | ✅ 交互可借：后续把进度条/唱盘拖动做成带摩擦与惯性的模拟手感；不是启动特效 |

### 已落地到 v3.13.0 启动动画的「二次适配」

没有直接复制任何一个案例的配色，而是借机制后按 DeepAudio 的暖陶瓷 / 石板显示窗 / 琥珀 VFD 语言重写：

- 来自 **CRT**：黑屏 → 一条暖琥珀灯丝线从中心展开 → 显示窗点亮 → 陶瓷机壳被屏幕光打亮；去掉绿色终端与故障撕裂。
- 来自 **Uplink Loader**：底部进度条改为**分段遥测刻度**（暖琥珀），保留阶段状态文字、扫描线、颗粒噪点与机壳螺丝/角标；去掉霓虹绿、科幻 HUD 边框与遥测噪声数字。
- 原有保留：`SIGNAL SCAN` 88→108 指针扫频 → `LOCKING` 回落 88.0 → `ON AIR` 停顿 → 按登录态退场（未登录落到登录机壳 / 已登录进入台面）。

预览：
- 视频 `docs/screenshots/boot-sequence-preview.mp4`
- 关键帧 `boot-0-black-line.png`、`boot-1-scan.png`、`boot-2-onair.png`、`boot-3-app.png`、`boot-4-login.png`、`boot-5-mobile760.png`

---

## 2. 界面风格候选（比当前 v2 更有潜力 / 可融合）

> 当前 v2：暖陶瓷 / 亚麻 / 拉丝铝 / 石板 / 信号橙 / 琥珀 / 森林绿 + 触感模拟电台台面 × 节目手记。结构已经成立，不建议整站推翻成 3D / 深色玻璃；更适合做「主题升级」或「场景皮肤」。

| 案例 | 链接 | 视觉 DNA | 适合怎么用 |
| --- | --- | --- | --- |
| **Audio Showcase（Quietpress）** | [motionsites.org/prompts/audio-showcase](https://motionsites.org/prompts/audio-showcase) | 晴空蓝 + 苔藓绿 + 黑胶唱片；漂浮花瓣；深色玻璃播放器卡；背景视频/入场动效 | ★ 首选融合方向：把「电台台面」往「阳光下的唱片聆听室」推——保留陶瓷设备骨架，加入蓝色天空 / 苔藓绿 / 黑胶实体感与播放器玻璃卡，让整体更有音乐性、少一点仪器说明书感 |
| **Vinyl** | [motionsites.org/prompts/vinyl](https://motionsites.org/prompts/vinyl) | 浅蓝天空 + 复古衬线大标题 + 苔藓石上的木质黑胶唱机；极简导航 | ★ 与 Audio Showcase 同一路线：适合登录页 / 空状态 / 欢迎页 / 关于页的「聆听空间」氛围；大字衬线 + 实体唱机是比当前更情绪化的表达 |
| **Kairo Studio** | [motionsites.org/prompts/kairo-studio](https://motionsites.org/prompts/kairo-studio) | 白瓷质感 + 钴蓝水彩 + 金色缝线 + 巨大斜体衬线字 + 鼠标 WebGL 轨迹显影 | 备选高端方向：更艺术、更文化品牌；可借「白瓷 + 钴蓝 + 金」配色升级机壳/登录页，但大面积 WebGL 显影不适合高频操作界面 |
| **Murmur** | [motionsites.org/prompts/murmur-rainy-window-daily-podcast-hero](https://motionsites.org/prompts/murmur-rainy-window-daily-podcast-hero) | 蓝调时刻雨窗 + 城市散景 + 衬线 wordmark + 海军蓝玻璃单集卡 + 波形播放键 | ★ 不替换主界面，最适合做「雨天台 / 深夜台」场景皮肤：切台时背景从浅色陶瓷过渡到雨夜蓝调，播放卡切为玻璃材质 |
| **Spindle** | [motionsites.org/prompts/spindle-album-wall-reflection-music-hero](https://motionsites.org/prompts/spindle-album-wall-reflection-music-hero) | 3D 唱片墙、黑亮地面反射、封面色彩辉光、A-Z 索引与 now-playing scrubber | 适合「歌曲库 / 推荐批次」展示形态：一轮推荐 3–9 首做成封面墙或横向唱片架；整站采用过重，不适合日常快速操作 |
| **DawnUI · THIRTY-THREE** | [motionsites.org/prompts/dawnui-thirty-three](https://motionsites.org/prompts/dawnui-thirty-three) | 黑 + 红唱片厂牌界面、黑胶唱盘惯性、巨大压缩字、反白按钮 | 可借「黑胶实体 + 强编辑感海报字」做深夜/燃动主题；全黑红太硬，不适合当前暖陶瓷主界面 |
| **DawnUI · Vinyl Scrub** | [motionsites.org/prompts/dawnui-vinyl-scrub](https://motionsites.org/prompts/dawnui-vinyl-scrub) | 唱盘启动/刹车有摩擦惯性；拖拽搓碟、甩动切歌 | ★ 交互升级：把当前进度条/卡座唱盘拖动做成惯性 + 摩擦，和电台旋钮/机械键的物理手感一致 |
| **Monolith Hero** | [motionsites.org/prompts/monolith-hero](https://motionsites.org/prompts/monolith-hero) | 切角发丝线框、六章节侧栏、底部音频/滚动 dock | 可借「章节侧栏 + 发丝描边」用于节目手记的长文分层/章节导航；视觉偏地产奢华，不整体采用 |

### 我的推荐

**不建议整站换成深色玻璃 / WebGL，也不建议推翻当前电台台面。** 当前 v2 的「暖陶瓷设备 + 节目手记」辨识度是资产；MotionSites 里真正能让它更「像音乐产品」的是 **Audio Showcase（Quietpress）+ Vinyl** 这一组：

1. **主视觉**：把「阳光下的黑胶聆听室」引入登录页 / 欢迎空状态 / 关于弹层：浅天空蓝 + 苔藓绿 + 温润木质唱机，衬线大标题配当前 Space Grotesk/等宽体。
2. **颜色呼应**：保留暖陶瓷与琥珀信号灯，新增低饱和天蓝 / 苔藓绿作为「音乐/自然」辅助色，替代大面积单调米色。
3. **场景皮肤**：**Murmur** 的雨夜玻璃卡用于雨天台/深夜台，切台时做背景与播放卡过渡（和现有场景电台联动）。
4. **交互手作感**：借 **DawnUI Vinyl Scrub** 的惯性/摩擦手法升级进度条与唱盘拖动；歌曲库/推荐批次可借 **Spindle** 做封面墙视图。
5. **克制**：不使用 neon 绿 / 故障 glitch / 全站 WebGL 显影；保持机械键、旋钮、可读性和现有 E2E 选择器不变。

> 落地记录（2026-12-25）：以上 1–5 已按克制原则迁移到 `electron/renderer/`（v3.13.0），未整站改深色玻璃/WebGL，保留全部既有布局、DOM ids 与 E2E 选择器；效果截图见 `docs/screenshots/v313-*.png`。`ui-mockup/` 未再追加单独对比稿。
