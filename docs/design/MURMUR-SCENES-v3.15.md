# Murmur 五台场景系统 — v3.15.0（新增通勤台 / 燃动台 / 专注台）

> 对应代码：`electron/renderer/scenes/{commute,workout,study}-scene.js`、`scene-renderer.js`、`scenes.css`、`audio/{commute,workout,study}-loop.wav`
> 前序文档：[`MURMUR-SCENES-v3.14.md`](./MURMUR-SCENES-v3.14.md)（雨天台 / 深夜台）
> 对比图：`docs/screenshots/v315-five-scenes-comparison.png`、`v315-commute.png`、`v315-workout.png`、`v315-study.png`

## 1. 总体架构（与 v3.14 共用）

- 五个场景共用 **`SceneRenderer`** 与 **`#scene-stage`** 五层容器（rainy / midnight / commute / workout / study），三层结构不变：远景层（封面虚化 + 主色调制）→ 粒子/物理层（WebGL/Canvas）→ UI 玻璃面板层（`scenes.css`）。
- 仍由 `body[data-scene]`（`console-ui.js syncSceneUI`，现有电台切换控件）手动触发，无任何时间自动切换。
- **1.7s 交叉过渡**：切走场景立即 `setPaused(true)` 停止其 rAF/WebGL/Analyser 读取（保留最后一帧），CSS `.scene-layer` opacity 1.7s 淡出，下一层 1.7s 淡入；1.88s 后销毁模块并释放上下文 → **同一时刻只有一个场景在渲染**。
- 环境音由 `SceneRenderer` 统一管理，首次用户手势前不播放，场景切换 1.7s crossfade；`document.hidden` 暂停全部渲染与音频。
- 新增 `getParams()` / `setParam(name, value)` 模块契约；新增 HUD 三个：`#scene-hud-commute` / `#scene-hud-workout` / `#scene-hud-study`（data-hud 属性控制显隐）。

## 2. 通勤台 88.1 — 晨光车窗

| 项 | 实现 |
| --- | --- |
| Light Rays | `scenes/commute-scene.js` 内 vanilla WebGL2 片元着色器（React Bits Light Rays 思路：右上角光源 `origin=(0.94,-0.08)`、锥形光束、haze 噪声）；暖金 `#ffd9a0` 系、强度 1.06、角度 34s 周期缓慢摆动 ±0.075rad；`commute-rays-overlay`（fixed, z-index 85, `mix-blend-mode: screen`）位于 UI 之上，保证 `blur(20px)` 晨间玻璃下光束仍清晰 |
| 光尘 | 2D canvas overlay（z-index 86）：78 颗暖白粒子（速度 0.14 归一化，远低于 0.2 上限），按光束锥形遮罩只在光束区域内可见；无鼠标交互 |
| 远景 | 当前封面 cover-fit + `blur≥30px brightness(1.1) saturate(1.28) sepia(.38) hue-rotate(-14deg)`（晨光暖滤镜）+ 暖金罩染 + 右上角日光；bokeh 层（CSS radial-gradient，8 组光斑）`translateX(0→-50%)` 匀速从右向左漂移；切歌 2s DOM 双层渐变 |
| 光带 | 每 15–30s 一条（慢行 25–30s / 巡航 18–23s / 疾驰 15–17.5s），`.commute-sweep` CSS 动画 360ms、峰值 opacity 0.24 |
| 车速三档 | `#commute-speed`（慢行/巡航/疾驰，`da_commute_speed`）：bokeh 漂移 34s/22s/14s、光带频率、环境音量 0.08/0.11/0.14、环境音 playbackRate 0.92/1.0/1.08（`preservesPitch=false`，真正改变音调） |
| 玻璃面板 | 五台唯一亮色：`rgba(235,242,248,.6)` + `backdrop-filter: blur(20px) saturate(1.15)` + 暖金 1px 内发光描边；覆盖默认浅色主题并加深次级文字（`#555047`）保证 AA |
| 环境音 | `audio/commute-loop.wav`（12s 合成：清晨街道空气 + 电车低频行进 + 轻轨接缝 + 远鸟鸣） |
| 降级 | reduced-motion / 无 WebGL：隐藏 WebGL 光束/光尘，显示 `.commute-fallback-rays`（静态暖光渐变 + CSS 光束）与 CSS bokeh/光带；`root.is-fallback` + `layer.dataset.fallback` |

## 3. 燃动台 101.7 — 霓虹脉冲现场

| 项 | 实现 |
| --- | --- |
| 舞台灯束 | `scenes/workout-scene.js` vanilla WebGL2 片元着色器（Background Beams 风格）：顶部灯架向下的红/橙光束扇，带缓慢摆动与烟雾调制；`uSpeed/uPulse/uDensity/uOpacity` 驱动 |
| 火星余烬 | 2D canvas overlay（z-index 86）：底部生成、橙红/暖橙、1.2–3.1 CSS px、上升渐隐；`spawnRate = 17/s × energy × (0.55+0.9×env)`，上限 96（降级 72/48）；使用真实帧间隔，低帧率下密度不缩水 |
| 音频联动 | `window.DeepAudioAudio`（renderer.js 暴露 `getContext/getTap/isPlaying`）；场景自建 `AnalyserNode`（fftSize 2048, smoothing .55）接到 `muteGainNode`；取 20–150Hz 频段均值归一化；**attack 80ms / release 400ms** + **斜率限幅 2.2/s**（满幅变化 ≥0.45s ≈ ≤1.1Hz，严格低于 2Hz 上限）；暂停/无播放时目标 0，回落基线；切走/销毁时 `tap.disconnect(analyser)` 释放 |
| 安全约束 | 灯束亮度 `1 + 0.3 × env × depth`（最大 +30%）；面板描边/内发光 `--scene-pulse-alpha` 基线 0.30 → 最大 0.39（+30%），由 `--scene-pulse`（0..1）驱动；无全屏频闪；`prefers-reduced-motion` 完全关闭节拍脉冲（静态光束 + 恒定辉光） |
| 能量三档 | `#workout-energy`（热身/燃动/全开，`da_workout_energy`）：光束速度 0.6/1/1.5、火星密度 0.55/1/1.4、脉冲深度 0.5/0.8/1.0 |
| 远景 | 封面 `blur 30px + brightness .52` 压暗 + 封面主色（HSL s clamp .62–.9，l .48–.58）两团大 radial-gradient 霓虹雾光（screen）；切歌 2s 双层渐变 |
| 玻璃面板 | 碳黑 `rgba(16,10,10,.6)` + `blur(2px)`，余烬红 1px 内发光随 `--scene-pulse` 呼吸，文字沿用冷白深色主题 |
| 环境音 | `audio/workout-loop.wav`（12s 合成：场地低频空气/人声底噪），音量 0.06（低于雨天台中雨 0.17 的 50%）；无额外音乐 loop |
| 降级 | reduced-motion / 无 WebGL：隐藏灯束/火星，`.workout-fallback-beams`（静态红橙光束图）+ 恒定面板辉光（`--scene-pulse=0`），不创建 AnalyserNode |

## 4. 专注台 105.8 — 深流自习室

| 项 | 实现 |
| --- | --- |
| Aurora | `scenes/study-scene.js` vanilla WebGL2 移植（React Bits Aurora 的 snoise 波带结构）：青绿 stops `#0e3b34 / #14555a / #1f7a68` 系（略提亮以穿过深色玻璃），3 层叠加，`uAmp` 0.55/1.0，`uSpeed` 0.16/0.24（<0.3），顶部 1/3 柔和淡出；无鼠标交互 |
| 浮尘 | 2D canvas（≤22 颗，近乎静默 9 颗），冷白低透明度、极慢漂移、无 hover 互动 |
| 远景 | 封面 `blur 40px + brightness .5 + saturate .3` + 深青渐变 `#06110F→#0A1A18` + 主色降饱和 70% 极淡 soft-light 叠加；**切歌 3s 缓慢渐变** |
| 呼吸光晕 | `.study-edge-halo`（fixed z-index 87）边缘径向冷绿光晕，`studyHalo 6s linear`（0→66.7% 渐亮至 0.12 = 4s，66.7%→100% 渐暗至 0.02 = 2s）；可在 HUD `#study-breath-toggle` 关闭（`da_study_breath=false` → `.is-off`） |
| 氛围两档 | `#study-atmosphere`（近乎静默/标准，`da_study_atm`）：极光 amplitude 0.55/1.0、opacity 0.62/0.82、浮尘 9/22 颗 |
| 玻璃面板 | 深青 `rgba(8,20,18,.6)` + `blur(3px)` + 冷绿微光描边，文字 AA；进度条/强调色使用降饱和主色 |
| 环境音 | `audio/study-loop.wav`（12s 合成：棕噪音 + 极轻远处咖啡馆底噪），音量 0.04（五台最低） |
| 降级 | reduced-motion / 无 WebGL：隐藏 Aurora 与浮尘，`.study-aurora-fallback` 静态青绿渐变 + 深青背景，呼吸光晕强制 `.is-off` |

## 5. 封面联动（三台）

- 沿用 v3.14 的 `/api/cover?song_id=` + 48×48 canvas 分桶取色（`SceneRenderer`）。
- `applyPaletteToCss` 按场景调制 `--scene-accent*`：
  - **通勤台**：色相向暖金 36° 偏移 22%，s .45–.72、l .60–.72 → 暖滤镜/描边/进度条；
  - **燃动台**：保留主色色相，仅 clamp 饱和度（.62–.90）与亮度（.48–.60）→ 霓虹雾光/强调色（面板描边固定余烬红，不随封面色相）；
  - **专注台**：主色饱和度 ×0.3（降饱和 70%），仅作极淡色调叠加/描边。
- 通勤/燃动 2s、专注 3s 背景过渡（DOM 双层 opacity 渐变）。

## 6. 性能与降级（统一标准）

- DPR 上限 1.5（所有新场景 WebGL/2D canvas）。
- `document.hidden`：`SceneRenderer` 暂停当前场景（rAF 停止、Analyser 读取停止/连接释放、音频暂停）与全部环境音；可见恢复。
- 低帧率降密：2.6s 窗口 FPS < 45 → `layer.dataset.perf=liteN`（最多 2 档）；通勤降低光尘数量与光束密度/强度；燃动降低灯束密度与火星上限；专注降低浮尘数量/极光强度。
- 懒加载：三个模块仅切台时 `import()`；切走 1.88s 后销毁：取消 rAF/timer、断开 Analyser、`WEBGL_lose_context`、移除 body overlay（dust/ember/halo/rays）与 DOM。
- 降级：`prefers-reduced-motion` 或 WebGL 不可用 → 见各节；手动切换逻辑保留；`layer.dataset.fallback` 记录 `reduced` / `webgl`。

## 7. 新增依赖与实现取舍

- **新增 npm 依赖：无**。`raindrop-fx@^1.0.8`（+ `@sardinefish/zogra-renderer`）沿用自 v3.14。
- React Bits Light Rays / Particles / Aurora、Aceternity Background Beams 均为 React/Tailwind 组件，本项目 renderer 无构建链；按既有做法用 **vanilla WebGL2/Canvas 实现其视觉效果与参数语义**（Light Rays 投射+光尘、Aurora snoise 波带、舞台灯束、粒子），未引入 React/Tailwind/shadcn/OGL。
- 新增本地音频 loop 3 个（Node 合成 12s 无缝 WAV，22.05kHz mono 16-bit）。
- 提示：V3.15 将 `console-ui.js` 中通勤台/燃动台频率标签同步为用户指定值 **88.1 / 101.7 MHz**（原 89.4 / 101.6）。

## 8. 验证记录（2026-12-25）

- 单测 16 文件 / 96 用例（新增 v3.15.0 场景守卫）；`test:e2e:v3` 16/16；`test:e2e` 20/20。
- 独立 Puppeteer 检查（临时脚本，headless Chromium + SwiftShader）：
  - 真实 `/api/player` → SSE → `setTrack`：通勤/燃动/专注均进入 WebGL 模式，只有一个场景实例存活，切走 2.4s 后五层 DOM 清空、overlay 移除；
  - 通勤：车速 2 → 漂移 14s / 文案“疾驰” / ambient 0.14 & rate 1.08；
  - 燃动：`--scene-pulse-alpha` 采样最大值 0.372 ≤ 0.39（+30% 上限）；能量 2 → “全开”；ambient 0.06（< 50% × 0.17）；
  - 专注：ambient 0.04；氛围 0 → “近乎静默”；呼吸光晕按钮 → `.is-off` / aria-pressed=false / 持久化；
  - reduced-motion：三台均 `fallback=reduced` + `is-fallback`，专注光晕 `.is-off`；`--disable-webgl`：三台均 `is-fallback`，专注光晕关闭；0 pageerror；
  - 截图（使用匹配封面歌曲）：通勤 Yellow（暖金）、燃动 Stronger（紫红主色 → 霓虹雾光 + 红橙灯束）、专注 Nuvole Bianche（冷蓝封面降饱和）。
- **待实机确认**：真机 GPU 60fps、节拍脉冲的主观观感、专注台极光亮度是否足够“看得到但注意不到”、通勤光带 15–30s 节奏。

## 9. 涉及文件

- 新增：`electron/renderer/scenes/commute-scene.js`、`workout-scene.js`、`study-scene.js`；`electron/renderer/audio/{commute,workout,study}-loop.wav`；本文档；截图 `v315-*.png`、`v315-five-scenes-comparison.png`
- 修改：`electron/renderer/scene-renderer.js`（五场景编排、HUD、环境音、封面调色、单实例暂停）、`electron/renderer/scenes.css`（三台皮肤 + HUD + overlay + 暗色选择器扩展到 workout/study）、`electron/renderer/index.html`（三层 stage + 三个 HUD）、`electron/renderer/renderer.js`（`window.DeepAudioAudio` 音频图引用）、`electron/renderer/console-ui.js`（频率 88.1 / 101.7）、`electron/main.js`（场景/音频路由）、`tests/cleanup-guards.test.js`、文档同步。

---

## 附：v3.14.0 整合发布性能修订（2026-12-25）

> 以下实现细节已在整合发布中更新，优先于上文早期像素尺寸/模糊描述；完整实测与取舍见 [`SCENE-PERF-TESTS-v3.14.md`](./SCENE-PERF-TESTS-v3.14.md)。

- **背景合成**：所有 canvas 背景统一按视口约 0.4 倍宽合成（上限 560px），模糊半径按比例缩小（屏幕放大后等效观感不变）；不再每次切台做 1280px 全尺寸 2D 高斯模糊。
- **WebGL 延迟初始化**：先显示静态背景，下一帧再创建 WebGL/编译着色器；首次场景激活后空闲预热模块脚本与 raindrop bundle（不创建 GL）。
- **内部分辨率**：雨窗 `CSS×0.85`（DPR 上限 1.25）并等首帧绘制 3 帧后 0.9s 淡入；Galaxy `CSS×0.6` + 3 层 + 4 色预置星色 `PALETTE`；Aurora 约 `CSS×0.45`（max 680px）；通勤光束与燃动灯束 `0.75×`；2D 粒子改用预渲染精灵（光尘/火星/浮尘）。
- **雨窗常驻单例**：`raindrop-fx/zogra-renderer` 全局 GL 资源导致销毁后二次创建黑屏 → `PERSISTENT_KEYS=["rainy"]`，切走只暂停并隐藏，保留唯一实例/上下文；资源只加载一次，由自建 rAF 调 `fx.update()` 驱动；其余四台仍按 1.88s 销毁。**后续不要给雨窗加回销毁重建**。
- **合成 / 玻璃**：五台大面板均移除 `backdrop-filter`（小 HUD/callin-box/浮层保持 20px）；通勤台 bokeh 漂移移入光束 shader（`uBokeh`），移除 rays overlay 的 `mix-blend-mode: screen`，CSS bokeh 仅降级时静态展示。
- **验证**：常驻 `scenes` E2E 8 用例（`npm run test:e2e:scenes`）覆盖五台切换、雨窗二次进入、HUD、性能、封面联动/封面墙、reduced-motion/无 WebGL、开机动画；实测见 `SCENE-PERF-TESTS-v3.14.md` §3。
