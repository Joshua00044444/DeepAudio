# 场景切台性能优化与自动化测试 — v3.14.0 整合发布（2026-12-25）

> 关联：[`MURMUR-SCENES-v3.14.md`](./MURMUR-SCENES-v3.14.md)（雨窗/星空设计）· [`MURMUR-SCENES-v3.15.md`](./MURMUR-SCENES-v3.15.md)（通勤/燃动/专注设计）· 最新交接 [`HANDOFF-2026-12-25-v3.14.0.md`](../handoffs/HANDOFF-2026-12-25-v3.14.0.md)
>
> 版本说明：按用户指定，本次收尾提交统一标记为 **v3.14.0 电台场景皮肤系统加入并优化**（整合此前分阶段提交的 Murmur 雨窗/星空与五台场景增量，并加入本轮切台性能优化与常驻自动化浏览器测试）。

## 1. 问题与定位

用户实测「切换不同电台很卡」。用 Puppeteer 记录切台前后 `longtask`、rAF 帧间隔与场景就绪时间，定位到 5 类根因：

1. **背景合成在切台瞬间同步阻塞**：每个场景 `composeBackground()` 在 1280×~800 的 2D canvas 上做 30–40px 高斯模糊 + bokeh/噪点，主线程耗时高。
2. **WebGL/着色器初始化与切台同一帧**：`mod.create()` 内同步 `getContext → compile/link → 首帧 draw`；高 DPI 下雨窗 canvas 达 2160×1350。
3. **场景着色器/Canvas 过重**：深夜台 Galaxy 6 层 × 3×3 采样且每星点做 HSV 转换；专注台 Aurora 全分辨率每像素 9 次 snoise；通勤台 `mix-blend-mode: screen` 全屏混合；三台 2D 粒子逐帧创建 `createRadialGradient`。
4. **全屏 `backdrop-filter` 叠在运动中的 WebGL 上**：大面板 20px（通勤）/5px（暗色）逐帧重模糊整屏，中低端显卡帧率被拖垮；通勤台 bokeh 用 200% 宽 CSS 渐变层做 `translateX` 动画（fixed 覆盖层时软件合成下几秒内仅个位数 rAF）。
5. **雨窗二次进入黑屏（隐藏 Bug）**：`raindrop-fx` / `@sardinefish/zogra-renderer` 存在模块级全局 GL 资源；销毁旧 RaindropFX 后再次 `new RaindropFX`，第二个实例的 GL 对象不属于新上下文，画面黑屏并刷 `INVALID_OPERATION`。原「切走 1.88s 销毁 WebGL」策略导致用户第二次切回雨天台必然黑屏。

优化前（无头 SwiftShader）切台采样：commute ready 747ms / ltMax 689ms；midnight ready 3792ms / ltMax 3340ms；workout ready 5739ms / ltMax 3989ms；study ready 4229ms / ltMax 3817ms；rainy 15s 内未 ready，单次长任务 19.7s。

## 2. 优化措施

| 模块 | 改动 |
| --- | --- |
| 背景合成 | 四个 canvas 背景（雨/通勤/燃动/专注）合成分辨率从 1280px 降到 **≤560px 宽**（模糊半径按比例缩到 10–16px，屏幕放大后等效观感接近）；Rain 噪点 1400→450。CPU 2D 模糊耗时约降为 1/5。 |
| 延迟 WebGL 初始化 | `SceneRenderer.scheduleSync` 去掉 30ms 人为延迟，`setTimeout(0)` 立即触发；各场景 `create()` 先挂载根节点 + 静态背景（低分辨率合成），下一帧 rAF+setTimeout 再创建 WebGL/编译着色器。切台瞬间 UI、HUD 与 1.7s CSS 交叉淡入立即开始。 |
| 空闲预加载 | 首次场景皮肤激活后 900ms 经 `requestIdleCallback` 预热 5 个场景模块 JS 与 `/vendor/raindrop-fx.js`（只加载脚本，不创建 GL 上下文）。 |
| 雨窗（rainy） | ① 内部渲染固定 `CSS × 0.85` 后放大（≤ DPR 1.25 上限，高 DPI 不再放大渲染负担）；② 首帧前保持静态模糊封面，等 raindrop-fx 至少绘制 3 帧后再 0.9s 淡入 GL 画布，消除慢 GPU 黑屏空窗；③ **唯一常驻单例**：`SceneRenderer` 对 rainy 切走只暂停 rAF 并隐藏（CSS visibility），不清 DOM/不销毁上下文；raindrop-fx 资源只在首次加载，之后由自建 rAF 调用 `fx.update({dt:.03,total})` 驱动（不再重复 `start()/loadAssets()`）；④ `setVisual` 在 paused 时只记录最新封面，恢复时统一 crossfade；⑤ reduced-motion 切换保留同一实例隐藏/恢复，不再重建。 |
| 深夜台（midnight） | Galaxy 内部固定 `CSS × 0.6`；默认 3 层、`density 1.05`、`starSize 2.7`；新增 `PALETTE` 编译路径，用 4 色预置冷白/暖白星色数组 `STAR_COLORS` 替代每星点每层的 hash + HSV 转换；延迟到首帧后创建 Galaxy；初始 canvas 在插入 DOM 前完成尺寸设置。 |
| 通勤台（commute） | 背景 ≤560px；光束 WebGL 内部 `CSS × 0.75`；延迟初始化；bokeh 漂移从 200% 宽 CSS 渐变全屏动画移入光束 fragment shader（4 个缓慢左移暖光斑 `uBokeh`，速度跟随车速档位）；CSS bokeh 仅在 reduced/no-WebGL fallback 中静止展示；移除 `.commute-rays-overlay` 的 `mix-blend-mode: screen`（正常 alpha 合成，仍保持暖金光束）；光尘改为 64×64 预渲染精灵 `drawImage` + DOM 前预尺寸 canvas。 |
| 燃动台（workout） | 背景 ≤560px；灯束 WebGL 内部 `CSS × 0.75`；延迟初始化；火星改为 3 张预渲染精灵缓存（按颜色）替代逐帧 `createRadialGradient`；embers canvas 上限 1.0× CSS；DOM 前预尺寸。 |
| 专注台（study） | 背景 ≤560px；Aurora 内部固定约 `CSS 宽度 × 0.45`（最大 680px，高度按比例）后放大；浮尘改用 64×64 预渲染精灵；延迟初始化；DOM 前预尺寸。 |
| CSS / 合成 | 五台**大面板** `.console/.main` 全部移除 `backdrop-filter`（远景本身已重度模糊；通勤台的 bokeh/光束/浮尘均在面板之上）；小玻璃件（`.scene-hud` / `.callin-box` / 浮层等）保留 `blur(20px)`；`.scene-layer` 增加 `contain: paint`；通勤台浅色玻璃背景 alpha 调至 0.64、暗色面板 0.54–0.62 保证文字可读性。 |
| 雨窗单例回归保护 | 新增 scenes E2E 断言：切走雨窗后实例保留并隐藏（`visibility: hidden`），再次切回恢复耗时 <600ms，且连续两帧截图存在差异以验证动画确实恢复（不是停在最后一帧）。 |

## 3. 优化后实测

环境：Windows 无头 Chrome，默认 ANGLE/D3D11，**NVIDIA GeForce GT 610**（2012 年入门独显，比多数现代核显更慢）。

| 场景 | 切台准备（挂载+静态背景） | 切换窗口最大长任务 | 最大帧间隔 | 切台尾段 rAF | 备注 |
| --- | --- | --- | --- | --- | --- |
| commute | 9–106ms | 0–81ms | 17–83ms | 60 | perf=ok |
| rainy（首次） | 8–52ms | 0–84ms | 50–117ms | 21–41 | 首帧淡入后稳定；再次切回 **14ms** 复用常驻实例 |
| midnight | 9–24ms | 70–320ms | 150–217ms | 18–19 | 首次 2.6s 后自动 lite1/lite2 提升；时间线采样 27→44→74fps |
| workout | 9–10ms | 209–260ms | 150–183ms | 60 | 火焰精灵化后稳定 |
| study | 8–12ms | 0ms | 33–34ms | 57–58 | Aurora 0.45× 后轻量 |

说明：无头 rAF 统计在 GPU 空闲时可达 200+fps（未受 vsync 约束），表中的 18–60 为切台窗口尾段帧数；rainy 首次状态为首帧淡入后稳定值。优化后所有切台准备 <100ms、单次长任务 ≤320ms、无 ≥1s 卡顿；快速连续切台（150ms×10 次）后只有最终场景激活/渲染，雨窗单例保持隐藏复用，通勤/燃动/专注/深夜的 DOM 与 WebGL 上下文均按时释放。

## 4. 常驻自动化测试（新增 `--mode=scenes`）

`npm run test:e2e:scenes`（`tests/e2e/run-e2e.mjs --mode=scenes`，假登录 + 种子 DB，无需真实账号/API Key），共 8 用例：

| 用例 | 覆盖 |
| --- | --- |
| S-01 | 环境音 5 个 WAV 路由 200；首次手势前 `interacted=false` 且雨声目标 0、paused；点击后雨声 0.17 淡入；切通勤交叉淡出+目标 0.11/rate 1.0；疾驰 0.14/1.08；静音全部目标 0；取消静音恢复。 |
| S-02 | 五台依次切换：根节点/静态背景准备耗时、预期 WebGL 模式（webgl/gl/galaxy）、仅 1 层激活/1 个 `scene-live-*`、HUD 显隐（深夜台无 HUD）、canvas 内部尺寸上限（雨 ≤DPR 约束 1088 宽、星空 ≤900、背景 ≤700）；旧场景清理（非雨窗清空 DOM/overlay；雨窗隐藏保留单例）；**再次切回雨窗即时恢复 + 两帧截图差异验证动画继续**；5 张截图。 |
| S-03 | 雨量/车速/能量/氛围四组 HUD 滑杆联动 state、标签、HUD data-level、场景节点属性、环境音目标/rate、localStorage；呼吸光晕开关/按钮/光晕 class；刷新后全部参数与标签恢复。 |
| S-04 | 预热后稳定态切台性能：准备 <1s、模式正确、最大帧间隔 ≤900ms、最大长任务 ≤1500ms、尾段 fps ≥8；10 次 150ms 快速连续切台后仅最终 study 激活、雨窗单例隐藏保留、其余实例/层清空、overlay 无残留。 |
| S-05 | 封面 fallback 色场取色联动：按四台规则独立计算期望强调色并与 `--scene-accent-rgb` 逐通道比对（专注降饱和 70%、通勤暖移、深夜冷调降饱和）；封面墙 10 张封面与列表切换、`wall-mode` grid、`da_songs_view` 持久化、刷新保持与切回。 |
| S-06 | `prefers-reduced-motion`：五台全部 fallback、0 次 WebGL `getContext` 调用、各台降级 DOM/样式正确、HUD 仍可操作；无 WebGL（拦截 `getContext` 返回 null）：五台 fallback、样式/交互可用、0 控制台错误。 |
| S-07 | 开机动画阶段捕获：POWER ON → SIGNAL SCAN → LOCKING → ON AIR、`boot-onair` 类、退场后 `#boot-overlay.hidden` 与主界面显示。 |
| S-08 | scenes 流程所有页面 0 pageerror / console.error（忽略网络资源类失败）。 |

守卫测试 `tests/cleanup-guards.test.js` 新增性能优化与 scenes E2E 契约断言（低分辨率常量、延迟初始化、精灵缓存、bokeh shader、PERSISTENT_KEYS、`fx.update` 驱动、大面板无 backdrop-filter、小 HUD 保留 20px、rainy revisit 等）。

最终验证（2026-12-25）：单测 **97/97**（16 文件）；`test:e2e:v3` **16/16**；`test:e2e:scenes` **8/8**；`test:e2e` **20/20**。

## 5. 已知偏差与取舍

1. **雨天台 WebGL 上下文常驻**：为规避 `raindrop-fx/zogra-renderer` 全局上下文导致二次实例黑屏，同时获得二次切台 0 初始化成本，rainy 切走后暂停并隐藏但保留单个上下文/DOM；其余四台仍按 1.88s 销毁。内存代价集中在首次启用雨窗后（单实例 6 张渲染目标），不再随切换次数增长。
2. **大面板 `backdrop-filter`**：五台大面板均改为无 backdrop 模糊（原需求 20px）；仅小玻璃件保留 20px。视觉上依靠已模糊远景 + 半透明染色 + 内发光描边维持玻璃感；这是切台/稳态流畅度的关键取舍。
3. **通勤台 bokeh 与混合**：漂移 bokeh 改由光束 shader 绘制；`.commute-rays-overlay` 不再使用 `mix-blend-mode: screen`；CSS 渐变 bokeh 仅在降级模式静态出现。
4. **内部渲染分辨率**：rain 0.85×CSS、Galaxy 0.6×CSS（3 层+预置调色板）、光环/光束 0.75×、Aurora 0.45×宽、背景合成 ≤560px；均为柔光/模糊画面，放大后观感保持一致但 GPU 成本大幅下降。
5. **GT 610 下深夜台**：初始约 20fps、2.6s 后自动降密提升；仍建议在真实显卡上确认 60fps 目标与降密触发观感（可继续降低 `GALAXY_SCALE` 或默认层数）。
6. **测试阈值**：S-04 阈值为当前无头 GT 610 环境留出余量的保守值（准备 1s / 长任务 1.5s / 帧间隔 900ms / fps 8），主要防止回退到旧版秒级卡顿或 bokeh 全屏动画级掉帧；不是性能基准线。

## 6. 产物

- 截图（最新优化后）：`docs/screenshots/v3140-{commute,rainy,midnight,workout,study,cover-wall,nogl-fallback}.png`、五宫格 `v3140-five-scenes-comparison.png`。
- E2E 代码：`tests/e2e/run-e2e.mjs`（`S-01`–`S-08`）；命令 `npm run test:e2e:scenes`。
- 代码：`electron/renderer/scene-renderer.js`、`scenes/{rain,midnight,commute,workout,study}-scene.js`、`scenes/galaxy-shader.js`、`scenes.css`、`tests/cleanup-guards.test.js`。
