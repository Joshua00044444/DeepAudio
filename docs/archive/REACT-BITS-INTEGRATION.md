# DeepAudio 引入 React Bits 动效设计文档

> 版本: v1.0
> 日期: 2026-07-01
> 适用对象: DeepAudio v3.1 桌面 GUI
> 参考库: [react-bits](https://github.com/DavidHDev/react-bits) (110+ 动画组件, MIT)

---

## 1. 背景与目标

### 1.1 现状

DeepAudio v3.1 桌面 GUI 位于 `electron/renderer/`，由三个文件构成：

| 文件 | 行数 | 作用 |
|------|------|------|
| `index.html` | 143 | DOM 结构（Login Overlay / Top Bar / Player Bar / Tab Nav / Input Bar） |
| `style.css` | 440 | Spotify 风格深色主题，仅 4 个 `@keyframes`（modalUp / fadeIn / spin / msgIn） |
| `renderer.js` | ~800 | 原生 DOM 操作 + HTML5 Audio + Web Audio API（gainNode 淡入淡出） |

**服务端**：`electron/main.js` 启动 Express 在 `http://localhost:21370`，以静态文件方式托管 renderer 三件套，并额外提供 `/api/audio` 代理与 SSE 推送。

**关键约束**：
- 项目无 React 依赖（`package.json` 仅有 express / puppeteer-core / sql.js 等）
- 项目明确决策"用 Express + 浏览器窗口替代 Electron"（见 `REQUIREMENTS.md` §4），追求轻量
- 已有 Web Audio API 管线，可直接对接音频可视化类动效

### 1.2 目标

在**不破坏轻量架构**的前提下，引入 React Bits 风格的动效，提升电台 GUI 的"沉浸感"与"电台质感"，具体达到：

1. 登录页有氛围背景（不再是死板的纯黑）
2. 正在播放区有音频驱动的可视化反馈
3. 关键文字（歌名、DJ 电台名）有"打字机/解密"等有记忆点的入场动画
4. 控件有微交互（磁性吸附、光泽扫过、3D 倾斜）
5. 切歌、推流等事件有过渡动效，避免硬切

### 1.3 非目标

- ❌ 不把整个 renderer 重写为 React（迁移成本与项目"轻量"定位冲突）
- ❌ 不引入构建工具链（Vite/Webpack）—— 保持 `node electron/main.js` 即用
- ❌ 不为动效牺牲首屏速度（所有动效必须可降级 / 可关闭）

---

## 2. React Bits 能力速览

[react-bits](https://github.com/DavidHDev/react-bits) 是 DavidHDev 维护的开源动画组件集合，特点：

- **110+ 组件**，分四大类：Text Animations / Backgrounds / Components / Animations & Effects
- **复制即用**：不是 npm 包，从官网选组件 → 复制源码到项目 → 按需改造
- **多格式输出**：JS / TS / CSS / Tailwind 四种语法可选
- **轻量无运行时依赖**：多数组件仅靠 CSS / requestAnimationFrame / Canvas，不依赖额外动画库

### 2.1 与 DeepAudio 相关的代表性组件

| 类别 | 组件 | DeepAudio 可用场景 |
|------|------|------|
| Text Animations | **DecryptedText** | 登录后用户昵称、DJ 推荐语"解密"入场 |
| Text Animations | **ShinyText** | "DeepAudio" Logo 字样流光 |
| Text Animations | **TypingAnimation** | DJ 消息气泡逐字打出 |
| Text Animations | **SplitText** | 歌曲标题按字符飞入 |
| Backgrounds | **Aurora** | 登录页背景极光流动 |
| Backgrounds | **ParticleField** | 播放页粒子随节拍跳动 |
| Backgrounds | **GridPattern** | 空状态/歌曲库 tab 的科技感底纹 |
| Components | **MagneticButton** | 播放/喜欢/发送按钮磁性吸附 |
| Components | **ShimmerButton** | "打开网易云登录"主按钮微光扫过 |
| Components | **SpotlightCard** | 歌曲列表项鼠标聚焦光斑 |
| Components | **TiltCard / 3DCard** | Now Playing 卡片 3D 倾斜跟随 |
| Effects | **ScrollFloat** | 歌曲列表滚动时元素浮动入场 |

---

## 3. 集成策略对比

React Bits 组件本体是 React/JSX，DeepAudio 是原生 JS。有三种集成路径，需先决策。

### 策略 A：完整引入 React + React Bits（不推荐）

| 维度 | 评估 |
|------|------|
| 改动量 | 引入 react / react-dom / 构建工具链，重写 `renderer.js` 为 React 根组件 |
| 优点 | 可直接 copy-paste 官方组件 |
| 缺点 | 与 `REQUIREMENTS.md §4` "用 Express 替代 Electron"的轻量定位冲突；打包体积 +200KB+；破坏 SSE + Audio 现有管线 |
| 工期 | 2-3 周（含回归测试） |
| 结论 | ❌ 与项目价值观冲突，否决 |

### 策略 B：仅引入 React 局部小岛（折中）

| 维度 | 评估 |
|------|------|
| 改动量 | 在 `index.html` 中通过 `react@18 UMD` + `babel-standalone` 嵌入 React 组件小岛 |
| 优点 | 保留原生骨架，只在动效热点用 React |
| 缺点 | babel-standalone 在线编译性能差；同时维护两套范式（原生 + JSX）心智负担高 |
| 工期 | 1 周 |
| 结论 | ⚠️ 可行但不优雅，作为备选 |

### 策略 C：移植 React Bits 的"动效原理"到原生 CSS/Canvas/JS（推荐）✅

| 维度 | 评估 |
|------|------|
| 改动量 | 新增 `electron/renderer/fx/` 目录存放独立动效模块；CSS 加 keyframes；Canvas 仅在需要时挂载 |
| 优点 | 零依赖、零构建、首屏不增负担；与现有 `renderer.js` 模块化风格一致；可在低端机关闭 |
| 缺点 | 不能直接复制官网代码，需理解原理后用原生重写 |
| 工期 | 3-5 天 |
| 结论 | ✅ **推荐**：与项目"轻量、零安装"定位完全契合 |

**决策**：采用策略 C。下文设计基于此。

---

## 4. 设计方案

### 4.1 目录与加载结构

```
electron/renderer/
├── index.html              # 在关键节点加 class="fx-*" 钩子
├── style.css               # 追加 fx-* 样式与 keyframes
├── renderer.js             # 在事件回调中调用 fx 模块
└── fx/                     # 新增：动效模块（ESM，按需 import）
    ├── index.js            # 统一 init() + 配置开关
    ├── aurora.js           # 登录页极光背景（Canvas）
    ├── particles.js        # 播放页粒子（Canvas，接 analyser）
    ├── decrypted-text.js   # 解密文字（rAF + 字符表）
    ├── typing.js           # 打字机（setInterval）
    ├── shiny-text.js       # 流光文字（纯 CSS）
    ├── magnetic.js         # 磁性按钮（mousemove + transform）
    ├── shimmer-btn.js      # 微光按钮（纯 CSS）
    ├── spotlight.js        # 聚光卡片（mousemove + radial-gradient）
    ├── tilt-card.js        # 3D 倾斜（mousemove + perspective）
    └── scroll-float.js     # 滚动浮入（IntersectionObserver）
```

`renderer.js` 中按需引入：
```js
import { init as initFx } from './fx/index.js';
initFx({ reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches });
```

### 4.2 全局配置与降级

`fx/index.js` 统一管理：

```js
export const FX = {
  enabled: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  level: 2,  // 0=关 / 1=轻 / 2=标准 / 3=激进（粒子全开）
  audio: {   // 接 Web Audio API analyser（由 renderer.js 注入）
    analyser: null,
    fftSize: 256,
  },
};
```

降级规则：
- `prefers-reduced-motion: reduce` → 全关，仅保留透明度过渡
- `level=0`（用户在 prefs 表开关）→ 仅保留 `fadeIn` 这类极简过渡
- Canvas 在标签页隐藏时 `cancelAnimationFrame`，避免后台耗电

### 4.3 各组件设计细则

#### 4.3.1 Aurora 极光背景（登录页）

**对应 React Bits**: `Backgrounds/Aurora`

**实现**（`fx/aurora.js`，Canvas 2D）：
- 3-4 个不同色相的高斯模糊圆斑（`filter: blur(80px)`），缓慢漂移
- 配色用 DeepAudio 既有 accent：`#1db954` / `#0d3d1e` / 暗紫 `#2a1a4a`
- 速度极慢（位移 < 1px/帧），降低 GPU 压力
- 挂载点：`#login-overlay` 内新增 `<canvas id="fx-aurora">`，`position:fixed; z-index:0`，登录成功后淡出销毁

**接入点**: `index.html:12` `<div id="login-overlay">` 内首位插入 canvas；`renderer.js` 登录成功回调中调用 `aurora.stop()`

#### 4.3.2 ParticleField 粒子背景（播放页）

**对应 React Bits**: `Backgrounds/ParticleField`

**实现**（`fx/particles.js`，Canvas + Web Audio API）：
- 60-120 个粒子，随机分布，半径 1-2px，连线距离 < 120px 时画半透明线
- **音频驱动**：从 `FX.audio.analyser` 取频域数据，能量 > 阈值时粒子向外扩散 + 亮度提升
- 无 analyser 时退化为纯随机漂浮（与原版 React Bits 行为一致）
- 挂载点：`#app` 内首位插入 `<canvas id="fx-particles">`，`pointer-events:none`，不阻挡按钮

**接入点**: `renderer.js:initAudioCtx()` 创建 analyser 后注入 `FX.audio.analyser`；切歌/暂停时粒子密度自动调整

#### 4.3.3 DecryptedText 解密文字

**对应 React Bits**: `Text Animations/DecryptedText`

**实现**（`fx/decrypted-text.js`）：
- 字符表：`!<>-_\\/[]{}—=+*^?#________`
- 算法：对目标字符串逐字符"锁定"，每帧未锁定位置随机显示字符表字符；锁定位置显示真实字符
- 速度：每帧锁定 1 字符，每字符间隔 40ms
- 用 `requestAnimationFrame` 驱动，结束后 cancel

**接入点**：
- 用户昵称 `#user-info`（登录后触发一次）
- DJ 推荐开场白 `.msg.dj .msg-text`（首条消息触发）
- 当前歌名 `#track-title`（切歌时触发）

API 设计：
```js
import { decrypt } from './fx/decrypted-text.js';
decrypt(document.getElementById('user-info'), '用户昵称', { speed: 40 });
```

#### 4.3.4 TypingAnimation 打字机

**对应 React Bits**: `Text Animations/TypingAnimation`

**实现**（`fx/typing.js`）：经典逐字追加 + 光标闪烁，用 `setInterval`，可配置速度与延迟。比 DecryptedText 更轻，适合长文本（DJ 推荐理由）。

**接入点**: DJ 消息气泡 `.msg.dj .msg-text`，每条新消息触发；用户消息不触发（避免打断输入节奏）

#### 4.3.5 ShinyText 流光文字

**对应 React Bits**: `Text Animations/ShinyText`

**实现**（`fx/shiny-text.js`，纯 CSS）：
```css
.fx-shiny {
  background: linear-gradient(110deg, var(--text-muted) 40%, #fff 50%, var(--text-muted) 60%);
  background-size: 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  animation: fx-shiny 3s linear infinite;
}
@keyframes fx-shiny { to { background-position: -200% 0; } }
```

**接入点**: 登录页 `.login-title`（"DeepAudio" Logo）

#### 4.3.6 MagneticButton 磁性按钮

**对应 React Bits**: `Components/MagneticButton`

**实现**（`fx/magnetic.js`）：
- 监听按钮 `mousemove`，计算鼠标距按钮中心偏移，按 0.3 系数 `translate` 按钮跟随
- `mouseleave` 时 `transition` 回弹到原位
- 移动端 / 触摸设备自动跳过

**接入点**:
- `.play-btn`（主播放按钮）
- `.send-btn`（发送按钮）
- `.primary-btn`（登录主按钮）

#### 4.3.7 ShimmerButton 微光按钮

**对应 React Bits**: `Components/ShimmerButton`

**实现**（`fx/shimmer-btn.js`，纯 CSS 伪元素扫光）：
- 按钮 `::before` 为斜向白色渐变带，`translateX(-100%)` → `translateX(100%)`，3s 循环
- 鼠标 hover 时加速到 1.2s

**接入点**: `#btn-open-web-login`（登录页主 CTA，引导用户行动）

#### 4.3.8 SpotlightCard 聚光卡片

**对应 React Bits**: `Components/SpotlightCard`

**实现**（`fx/spotlight.js`）：
- 卡片 `mousemove` 时记录鼠标相对坐标，通过 CSS 变量 `--mx` `--my` 设置 `radial-gradient` 聚光中心
- 卡片背景叠加 `radial-gradient(circle at var(--mx) var(--my), rgba(29,185,84,0.15), transparent 40%)`

**接入点**: `.list-item`（歌曲列表项），让长列表浏览有"手电筒"跟随感

#### 4.3.9 TiltCard 3D 倾斜

**对应 React Bits**: `Components/TiltCard` / `3DCard`

**实现**（`fx/tilt-card.js`）：
- `mousemove` 计算归一化坐标 `(-1..1)`，应用 `transform: perspective(800px) rotateX(y*8deg) rotateY(x*8deg)`
- `mouseleave` 平滑回正
- 移动端跳过

**接入点**: `.player-bar` 整体（让 Now Playing 区有轻微 3D 跟随），最大角度 6° 避免眩晕

#### 4.3.10 ScrollFloat 滚动浮入

**对应 React Bits**: `Animations/ScrollFloat`

**实现**（`fx/scroll-float.js`）：
- `IntersectionObserver` 监听 `.list-item` 进入视口
- 进入时添加 `.fx-float-in` class，触发 `translateY(20px) → 0` + `opacity 0→1`，250ms
- 配合 `stagger`：第 N 项延迟 `N * 30ms`（封顶 300ms）

**接入点**: `.scroll-list` 内所有 `.list-item`（歌曲库、历史 tab）

---

## 5. 接入点清单（按文件）

### 5.1 `index.html` 改动

| 位置 | 改动 |
|------|------|
| `#login-overlay` 开头 | 插入 `<canvas id="fx-aurora"></canvas>` |
| `#app` 开头 | 插入 `<canvas id="fx-particles"></canvas>` |
| `.login-title` | 加 class `fx-shiny` |
| `#btn-open-web-login` | 加 class `fx-shimmer` |
| `.play-btn` / `.send-btn` | 加 class `fx-magnetic` |
| `.player-bar` | 加 class `fx-tilt` |
| `.list-item` 模板 | 加 class `fx-spotlight fx-float` |

### 5.2 `renderer.js` 改动

| 函数 | 改动 |
|------|------|
| 顶部 | `import { init as initFx, FX } from './fx/index.js'` |
| `initAudioCtx()` | 创建 analyser 后 `FX.audio.analyser = analyser` |
| 登录成功回调 | `decrypt($('#user-info'), nickname)` + `aurora.stop()` |
| `updateNowPlaying()` | `decrypt($('#track-title'), song.title)` |
| `addChat()` DJ 消息分支 | `typing(bubbleEl, text)` |
| 渲染 `.list-item` 后 | `spotlight.observe(el)` + `floatObserver.observe(el)` |
| 启动末尾 | `initFx({ level: 2 })` |

### 5.3 `style.css` 改动

追加 `/* ===== FX ===== */` 区块，包含所有 keyframes 与 class 钩子样式，便于一键注释关闭。

---

## 6. 性能预算与降级

| 指标 | 预算 | 监控方式 |
|------|------|---------|
| 首屏 LCP | 不增加（Canvas 异步挂载） | DevTools Performance |
| 主线程帧时间 | < 16ms（60fps） | rAF 回调内 `performance.now()` 差值 |
| Canvas 粒子数 | 移动端 30 / 桌面 80 / level=3 时 120 | `FX.level` 控制 |
| 标签页隐藏 | 全部 `cancelAnimationFrame` | `document.visibilitychange` |
| `prefers-reduced-motion` | 全关 | `matchMedia` 检测 |

**用户开关**：在 `state.db → prefs` 表新增 `fx.level`（0-3），通过现有 `prefs` 机制读写，GUI 顶部栏加一个 ✨ 按钮快速切换。

---

## 7. 实施路线图

| 阶段 | 内容 | 文件 | 工期 | 优先级 |
|------|------|------|------|--------|
| P0-1 | 搭 `fx/` 骨架 + 全局配置 + 降级 | `fx/index.js` | 0.5d | P0 |
| P0-2 | Aurora 登录页背景 | `fx/aurora.js` + `index.html` | 0.5d | P0 |
| P0-3 | DecryptedText（昵称/歌名） | `fx/decrypted-text.js` + `renderer.js` | 0.5d | P0 |
| P0-4 | ShinyText + ShimmerButton（纯 CSS） | `style.css` | 0.3d | P0 |
| P1-1 | ParticleField + 音频驱动 | `fx/particles.js` | 1d | P1 |
| P1-2 | MagneticButton + TiltCard | `fx/magnetic.js` `fx/tilt-card.js` | 0.5d | P1 |
| P1-3 | SpotlightCard + ScrollFloat | `fx/spotlight.js` `fx/scroll-float.js` | 0.5d | P1 |
| P2 | TypingAnimation（DJ 消息） | `fx/typing.js` | 0.3d | P2 |
| P3 | prefs 开关 + ✨ 按钮 + 性能调优 | `renderer.js` `main.js` | 0.5d | P2 |
| 验收 | 端到端 + 降级测试 + 性能 Profiling | 全量 | 0.3d | — |

**合计**：约 4-5 个工作日

---

## 8. 风险与对策

| 风险 | 影响 | 对策 |
|------|------|------|
| Canvas 全屏粒子在低端机掉帧 | 卡顿 | `FX.level` 自适应：检测 `deviceMemory < 4` 自动降到 level=1 |
| Web Audio API analyser 与现有 gainNode 管线冲突 | 无声 | analyser 作为独立分支挂在 gainNode 之后，不修改原链路 |
| DecryptedText 在长歌名上耗时过长 | 体验差 | 限制锁定速度，> 20 字符时改为 SplitText 飞入 |
| 移动端 / 触摸设备磁性按钮无意义 | 误触 | `matchMedia('(hover: none)')` 检测后跳过 magnetic/tilt |
| `prefers-reduced-motion` 用户被强制动效 | 无障碍问题 | 全局降级开关，Canvas 不挂载、CSS animation 设 `none` |
| 与未来 Mineradio Web Audio API 迁移冲突 | 回归 | `fx/` 模块全部纯增量，不修改 `renderer.js` 既有 audio 管线代码 |

---

## 9. 验收标准

1. ✅ 登录页有 Aurora 极光流动，登录成功后淡出
2. ✅ 用户昵称、歌名切歌时"解密"入场
3. ✅ "DeepAudio" Logo 持续流光
4. ✅ 登录主按钮有微光扫过 + 磁性吸附
5. ✅ 播放时粒子随音频能量跳动（无 analyser 时退化为漂浮）
6. ✅ 歌曲列表项有聚光跟随 + 滚动浮入
7. ✅ Now Playing 区有轻微 3D 倾斜
8. ✅ 系统开启"减少动态效果"时全部降级为静态
9. ✅ 顶栏 ✨ 按钮可切换 level 0-3
10. ✅ 标签页隐藏后 Canvas 暂停，CPU 占用归零

---

## 10. 后续演进

- **v2**：把高频使用的 fx 模块抽成独立 npm 包 `deepaudio-fx`，复用到 CLI ANSI 动效
- **v3**：与 Mineradio 的 `beatAnalyser` 节拍数据打通，粒子按节拍脉冲
- **v4**：若未来 renderer 整体迁移 React，fx 模块可平滑升级为正式 React Bits 组件（接口已对齐）

---

> 📋 本文档与 `MINERADIO-ANALYSIS.md` 互补：前者解决"音频怎么播"，本文解决"界面怎么动"。
