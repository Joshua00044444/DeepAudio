# Murmur 真实场景系统 — v3.14.0

> 对应代码：`electron/renderer/scene-renderer.js`、`electron/renderer/scenes/`、`electron/renderer/scenes.css`、`electron/renderer/audio/`
> 对应截图：`docs/screenshots/v314-scene-comparison.png`、`v314-rainy-window.png`、`v314-midnight-galaxy.png`、`v314-*-fallback.png`
> 调研来源：[`MOTIONSITES-EXPLORATION.md`](./MOTIONSITES-EXPLORATION.md)

## 1. 定位

把 v3.13.0 的 Murmur「渐变色贴图」皮肤升级为有物理感的真实场景，同时保留：
- 现有的「雨天台 / 深夜台」手动切换逻辑（`#scene-select` / 频道浮层 / 旋钮，连同 `body[data-scene]`）——不加入任何按时间自动切换或「跟随时间」开关。
- 暖陶瓷电台台面与冷调玻璃面板的 UI 骨架；不改任何已有 id / SSE / 播放链路 / E2E 选择器。
- 默认的自由台 / 通勤台 / 燃动台 / 专注台仍保持「阳光唱片聆听室」主题；只有切到雨天台 / 深夜台才激活场景层。

## 2. 三层结构

```
#scene-stage (fixed, z-index 3, 透明舞台)
 ├─ .scene-layer.scene-layer-rainy.is-active    ← 1.7s opacity 交叉过渡
 └─ .scene-layer.scene-layer-midnight.is-active
        │
        ├─ 远景层：虚化封面 + 压暗 + bokeh / 深空渐变 + 地平线雾光 + 弯月
        ├─ 物理层：raindrop-fx WebGL2 雨滴 / Galaxy 星空 WebGL2 + 流星
        └─ UI 玻璃面板层：.console / .main / 浮层（scenes.css）
```

- 场景切换完全由 `SceneRenderer` 监听 `body[data-scene]`、`#app/#login-overlay/#boot-overlay` 的 class 变化驱动；只有登录遮罩结束、主界面可见且场景为 `rainy|midnight` 时才激活。登录页/开机遮罩显示期间不会在背后空跑 WebGL。
- 旧层淡出、新层淡入：`.scene-layer` CSS `opacity 1.7s`，切走后 1.88s 才销毁模块并清空 DOM。
- 场景模块通过动态 `import('/scenes/xxx-scene.js')` 懒加载；`scene-renderer.js` 为经典脚本，暴露 `window.SceneRenderer`。

## 3. 雨天台 — 真实雨窗

| 层 | 实现 |
| --- | --- |
| 环境音 | `/audio/rain-loop.wav`（12s 无缝循环：粉噪 + 雨点颗粒 + 阵风包络），`<audio loop>` + 50ms 音量渐变；三档音量 `0.10 / 0.17 / 0.25` |
| 远景层 | `/api/cover?song_id=`（同源代理，内存缓存 160 首）→ 封面 cover-fit 放大、`blur ≥30px + brightness(.58) + saturate(1.2)` 压暗；叠加封面主色 soft-light、城市 bokeh 光斑（大光晕 + 清晰灯点 + 远处灯点）；暗角。无封面/失败时用确定性抽象色场（不伪造唱片） |
| 物理层 | `raindrop-fx@1.0.8`（WebGL2，挂壁→积聚→滑落→水痕→吞并沿途小水珠） |
| 雨量三档 | `#rain-intensity`（细雨/中雨/大雨，`localStorage.da_rain_intensity`）：`spawnInterval` / `spawnSize` / `spawnLimit` / `slipRate` / `motionInterval` / `dropletsPerSeconds` 联动 + 雨声音量联动（0.5s 渐变） |
| 闪电（可选） | 每 20–40s 随机一次 `.is-lightning`：140ms 全屏微弱泛白 + 背景亮度 +32%，`prefers-reduced-motion` 不触发 |
| 玻璃小水珠 | `.glass-bead` 在 `.console` / `.main` 顶部 10–12s 周期滑落（CSS） |
| 降级 | `prefers-reduced-motion` / WebGL2 不可用：静态模糊封面 canvas（DOM 双层 2s 交叉）+ CSS 雨丝 `.rain-streaks`（三档透明度/速度） |

raindrop-fx 关键参数：`backgroundBlurSteps: 2`、`mist: true`、`mistColor: [0.03,0.05,0.09,0.24]`、`mistTime: 24`、`refractBase: 0.45`、`refractScale: 0.85`、`raindropLightPos: [-0.85,1,2,0]`、`raindropDiffuseLight: [0.52,0.58,0.68]`、`raindropShadowOffset: 0.36`、`raindropSpecularLight: [1,1,1]`、`raindropEraserSize: [0.86,0.99]`。

**切歌背景 2s 过渡**：`raindrop-fx` 依赖的 `zogra-renderer` 使用**全局单例 WebGL 上下文**，不能同时创建两个 RaindropFX 实例（旧实例销毁后新实例纹理会失效，出现白/黑楔形花屏）。因此复用同一实例，每 180ms 把 `oldBg → newBg` 混合画到一张 `blendCanvas` 并 `fx.setBackground(blendCanvas)`，10 步约 2s 完成过渡；雨滴模拟与雾化不中断。

## 4. 深夜台 — 真实星空

- **Galaxy**：把 React Bits `Galaxy` 的 GLSL 着色器（`#version 300 es`）提取到 `scenes/galaxy-shader.js`，并用原生 WebGL2 重写渲染循环（`scenes/midnight-scene.js`，不引入 React/Tailwind/OGL）。保留源文件 MIT + Commons Clause 版权头。
  - 参数（安静深夜）：`starSpeed: 0.15`、`speed: 0.5`、`density: 1.15`、`layers: 6`、`starSize: 2.8`、`glowIntensity: 0.25`、`twinkleIntensity: 0.8`、`saturation: 0.12`、`hueShift: 205`、`rotationSpeed: 0.02`、`mouseRepulsion: true`、`repulsionStrength: 0.6`（鼠标划过星星轻避）；不启用 clickWarp；渲染模式为透明背景的 premultiplied alpha 星点。
- **Meteors**：每 8–15s 随机 1 颗；起点在画面上半部（y 4%–28%，x 34%–84%）；数学 215° 方向（屏幕左下）；尾迹 200px 线性渐隐 + 头部亮点；元素位于 `body > .meteor-overlay`（fixed, z-index 88），在玻璃面板之上保持清晰。
- **远景**：深空渐变 `#050810 → #0A1224`、顶部冷色星云、地平线雾光 `.midnight-horizon`、弯月 `.midnight-moon`（双圆 mask 月牙，8s `moonBreathe` 呼吸光晕，受封面主色染色）。
- **降级**：`prefers-reduced-motion` / WebGL2 不可用：`.midnight-stars-css`（多层 radial-gradient 星点 + 7s 闪烁）替代 Galaxy。
- 环境音：`/audio/night-loop.wav`（12s 无缝循环：低频微风 + 3 组虫鸣脉冲），默认音量 `0.12`（约比中雨 0.17 低 30%）。

## 5. 封面联动与取色

- 后端 `GET /api/cover?song_id=<数字>`：`getSongDetail` 拿 `al.picUrl` → 域名白名单（`*.music.126.net` / `*.126.net` / `*.nos.netease.com`）→ Node fetch 字节 → 内存缓存 → 同源返回（`Cache-Control: public, max-age=86400`）。
- 前端 `SceneRenderer.setTrack()` 由 `renderer.js updateNowPlaying()` 调用（SSE `player-state` / `play-command` 全链路驱动）。
- 取色（canvas，无需 color-thief）：48×48 降采样 → 4bit RGB 分桶、按饱和度/中间亮度加权 → 主色 + 高饱和辅色 → `--scene-accent-rgb/--scene-accent/--scene-accent-soft/--scene-accent-deep`。
  - 雨天台：封面色调叠加进远景 compose；面板描边（`--glass-line`）、进度条填充、激活 tab/频道指示等使用 `--scene-accent-rgb`。
  - 深夜台：HSL 饱和度压到 ≤0.38、亮度抬到 0.58–0.72 后再用于描边/进度条/弯月光晕（低饱和冷调）。
- 失败兜底：封面 404/超时/跨域取色失败时使用确定性抽象色场（FNV 哈希色相），不阻塞场景。

## 6. 玻璃面板（scenes.css）

- 冷调玻璃：`backdrop-filter: saturate(1.2)` + 1px 内发光描边 + 顶部高光；`.channel-pop` / `.lyric-mode-menu` / `.search-results-drop` / `.queue-panel` / `.scene-hud` / `.callin-box` 保持 `blur(20px) saturate(1.2)`。
- **偏差说明（与原始需求）**：大面板 `.console` / `.main` 的 `backdrop-filter` 实际使用 `blur(2px)`（雨天）/ `blur(5px)`（深夜），而非 `blur(20px)`。原因：两块面板覆盖约 95% 视口，20px 会把全屏雨滴与星点全部抹成纯色，场景完全不可见；2px/5px + 深色玻璃底色（雨天 `rgba(9,21,37,.46)`、深夜 `rgba(10,16,32,.55)`）仍保持毛玻璃观感与 ≤AA 可读对比，同时让物理层透出。若后续希望严格 20px，可另做「粒子层浮于面板之上」的独立方案。
- 文本统一改为冷白/浅蓝灰（`--glass-ink` 等），主要文本 `#EAF2FC` / `#F0F6FF` 对深底对比充足；卡片/气泡/菜单均加深色磨砂底。
- 面板内背景仍使用 `body[data-scene]` 保持聆听室底图（避免场景层淡入前瞬间变黑）。

## 7. 环境音与自动播放策略

- 首次 `pointerdown` / `keydown` / `touchstart`（捕获阶段，一次性）前不创建/不播放任何场景音频；之后若当前为 rainy/midnight 才 `play()`。
- 场景切换 1.7s 交叉淡入淡出；雨量滑杆 0.5s 音量渐变；`#btn-mute` 静音时 0.4s 淡出并暂停；切回默认场景 1.7s 淡出暂停。
- `document.hidden`：暂停全部场景 audio、停止 raindrop-fx rAF（`fx.stop()`）、取消 Galaxy rAF；可见时恢复。
- 页面上手动打开登录遮罩（`#app` 隐藏）会停用场景并淡出环境音；登录成功再次激活。

## 8. 性能、降级与生命周期

- DPR 上限 1.5（雨滴 canvas / Galaxy canvas；`glSizeFor` 与 Galaxy `resize` 均 `Math.min(devicePixelRatio, 1.5)`）。
- 低帧率自动降密（2.6s 窗口平均 FPS < 45）：雨天 `spawnLimit×0.6`、`dropletsPerSeconds×0.55`、`spawnInterval×1.5`（最多 2 档，`layer.dataset.perf=liteN`）；Galaxy `density×0.78`、`layers-1`（最多 2 档，`perf=liteN`）。
- 懒加载：`/scenes/rain-scene.js`、`/scenes/midnight-scene.js`、`/vendor/raindrop-fx.js`（仅雨窗 WebGL 时）按需加载。
- 销毁：切走场景 1.88s 后调用模块 `destroy()`：停止 rAF、移除 window/document 监听、释放所有纹理/程序并 `WEBGL_lose_context.loseContext()`、清空 layer DOM；`SceneRenderer` 对模块加载竞态（切走又切回）会丢弃迟到实例。
- 快速切场景（rainy → default → rainy）只保留一个实例；同一场景重复 `setTrack` 不重挂 WebGL。

## 9. 新增依赖

| 包 | 版本 | 用途 |
| --- | --- | --- |
| `raindrop-fx` | `^1.0.8` | 雨天 WebGL2 雨滴玻璃效果（运行时依赖，直接来自 npm） |
| `@sardinefish/zogra-renderer` | `^1.2.0`（传递依赖） | `raindrop-fx` 的 WebGL 渲染器 |

未新增：React / Tailwind / shadcn（本项目为无构建的 vanilla renderer，装入 `@react-bits/Galaxy-TS-TW` 无法直接运行，故改用其 shader 的 vanilla WebGL2 移植）；未引入 color-thief（使用 canvas 取色，需求允许）；流星为原生 CSS 动画实现。

## 10. 验证记录（2026-12-25）

- 单测：16 文件 / **95 用例**全绿（含新增 v3.14.0 场景守卫）。
- `npm run test:e2e:v3`：**16 / 16**；`npm run test:e2e`：**20 / 20**。
- 独立 Puppeteer 场景检查（headless Chromium + SwiftShader，脚本临时运行后清理）：
  - 真实 `/api/player` 播放 → SSE → `updateNowPlaying` → `SceneRenderer.setTrack` 链路可达；封面代理 200；取色随切歌变化。
  - DPR=2 时雨滴 canvas 2160×1350（1.5 上限）；场景切换 1.7s；切走 2.3s 后 layer DOM 为空、实例销毁。
  - 雨量 0/1/2 → HUD 文案/localStorage/ambient 目标音量联动；首次点击前 ambient `to=0`，点击后播放到 0.17；静音淡出暂停；`document.hidden=true` 时雨滴 rAF 停止、ambient 暂停。
  - 快速 rainy→default→rainy 正常恢复；切歌 crossfade 后仅 1 个 canvas；无 pageerror。
  - `prefers-reduced-motion`：rainy `root=fallback/fallback=reduced`，0 canvas；midnight `css-stars` 显示。
  - `--disable-webgl`：rainy `fallback=gl_unavailable`，midnight `fallback=webgl + css-stars`。
  - 流星在 8–15s 内出现；暂停在 820ms 捕获静态截图确认其位于面板之上且清晰。
- **仍待真机确认**：真实 GPU 上全屏 60fps / 自动降密阈值、雨滴观感密度（headless SwiftShader 帧率极低，测试中通过快进模拟生成雨滴）、闪电 20–40s 节奏的实机观感、真机首次点击前的静音状态。

## 11. 涉及文件

- 新增：`electron/renderer/scene-renderer.js`、`electron/renderer/scenes/rain-scene.js`、`electron/renderer/scenes/midnight-scene.js`、`electron/renderer/scenes/galaxy-shader.js`、`electron/renderer/scenes.css`、`electron/renderer/audio/{rain,night}-loop.wav`
- 修改：`electron/renderer/index.html`（scene-stage、scene-hud、scenes.css、scene-renderer.js）、`electron/renderer/renderer.js`（updateNowPlaying → setTrack）、`electron/renderer/console-ui.js`（setMuted → SceneRenderer.setMuted）、`electron/main.js`（/api/cover、静态/场景/音频/vendor 路由）、`package.json`/`package-lock.json`（raindrop-fx）、`tests/cleanup-guards.test.js`
- 文档：本文件、`docs/handoffs/HANDOFF-2026-12-25-v3.14.0.md`、`README.md`、`docs/product/{REQUIREMENTS,UPDATE-LOOP}.md`、`docs/development/DEVELOPMENT.md`、`docs/design/UI-CONSOLE-REVIEW-v2.md`
- 截图：`docs/screenshots/v314-scene-comparison.png`、`v314-rainy-window.png`、`v314-midnight-galaxy.png`、`v314-rainy-fallback.png`、`v314-midnight-fallback.png`

---

## 附：v3.14.0 整合发布性能修订（2026-12-25）

> 以下实现细节已在整合发布中更新，优先于上文早期像素尺寸/模糊描述；完整实测与取舍见 [`SCENE-PERF-TESTS-v3.14.md`](./SCENE-PERF-TESTS-v3.14.md)。

- **背景合成**：所有 canvas 背景统一按视口约 0.4 倍宽合成（上限 560px），模糊半径按比例缩小（屏幕放大后等效观感不变）；不再每次切台做 1280px 全尺寸 2D 高斯模糊。
- **WebGL 延迟初始化**：先显示静态背景，下一帧再创建 WebGL/编译着色器；首次场景激活后空闲预热模块脚本与 raindrop bundle（不创建 GL）。
- **内部分辨率**：雨窗 `CSS×0.85`（DPR 上限 1.25）并等首帧绘制 3 帧后 0.9s 淡入；Galaxy `CSS×0.6` + 3 层 + 4 色预置星色 `PALETTE`；Aurora 约 `CSS×0.45`（max 680px）；通勤光束与燃动灯束 `0.75×`；2D 粒子改用预渲染精灵（光尘/火星/浮尘）。
- **雨窗常驻单例**：`raindrop-fx/zogra-renderer` 全局 GL 资源导致销毁后二次创建黑屏 → `PERSISTENT_KEYS=["rainy"]`，切走只暂停并隐藏，保留唯一实例/上下文；资源只加载一次，由自建 rAF 调 `fx.update()` 驱动；其余四台仍按 1.88s 销毁。**后续不要给雨窗加回销毁重建**。
- **合成 / 玻璃**：五台大面板均移除 `backdrop-filter`（小 HUD/callin-box/浮层保持 20px）；通勤台 bokeh 漂移移入光束 shader（`uBokeh`），移除 rays overlay 的 `mix-blend-mode: screen`，CSS bokeh 仅降级时静态展示。
- **验证**：常驻 `scenes` E2E 8 用例（`npm run test:e2e:scenes`）覆盖五台切换、雨窗二次进入、HUD、性能、封面联动/封面墙、reduced-motion/无 WebGL、开机动画；实测见 `SCENE-PERF-TESTS-v3.14.md` §3。
