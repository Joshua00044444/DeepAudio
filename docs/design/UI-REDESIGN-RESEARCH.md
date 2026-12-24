# DeepAudio 电台界面风格调研 — PC 端重构 + 移动端适配预留（v1）

> 📎 **背景说明**：本文为界面风格选型阶段的调研（v1 方案未直接采用）；最终落地为 v2「触感模拟 Hi-Fi 电台台面 × 节目手记」，详见 [`UI-CONSOLE-REVIEW-v2.md`](./UI-CONSOLE-REVIEW-v2.md)。本文 §5 的移动端适配策略仍作为后续任务参考。

> 日期: 2026-12-23
> 目标: 为下一轮「电台界面大更新」提供风格方向、PC 布局方案与移动端适配预留策略
> 前提: **PC 端优先实施**，移动端适配放在其后——但本档先行约定 Token/断点/组件形态，避免二次返工
> 结论先行: 推荐 **「玻璃拟态基底 + 电台拟物点缀」混搭路线**（路线 A+B），现有 CSS 变量体系可直接承接

---

## 1. 现状盘点（可承接性评估）

当前前端结构（`electron/renderer/`）：

| 区域 | 现状 | 重构评估 |
| --- | --- | --- |
| top-bar | 头像/昵称/时钟/📊📈顶栏按钮 | 保留，视觉升级 |
| search-bar | 常驻搜索条 | 保留 |
| player-bar | 播放控制横排（♡/⏮/▶/⏭/进度/音量） | **重点重做**：升级为「播放甲板」 |
| tab-nav | 对话/歌曲库 + 队列徽标 | 保留 |
| 主区 | 聊天流（DJ 气泡/推荐卡片/推荐理由卡） | 视觉升级（流式打字效果已有） |
| 面板 | 队列面板 / 📊统计面板（互斥浮层） | 玻璃化 |

**有利条件**：style.css 已全量使用 CSS 变量（`--bg-primary/--bg-card/--bg-elevated/--border/--accent/--text-*`），换肤/主题化改造成本低；Aurora 渐变背景已存在（v3.9.0），与玻璃拟态天然契合。

---

## 2. 三条风格路线（调研结论）

### 路线 A · 沉浸玻璃拟态（Glassmorphism + 波形可视化）
- 特征：磨砂分层玻璃面板（backdrop blur）、音频反应式波形——"把音频当作光"从控制台投射出来
- 代表参考：
  - [Kosma — Glassmorphism Music Player（音频当作光 + 波形投射）](https://dribbble.com/shots/27996571-Kosma-Glassmorphism-Music-Player-UI-Design)
  - [Mahr Studio — Glassmorphism Music Player](https://dribbble.com/shots/23195314-Glassmorphism-Music-Player-UI-Design)
  - [Dribbble 暗色播放器仪表盘式布局](https://dribbble.com/shots/27795722-Music-Player-Ui-Design)
- 与 DeepAudio 契合度：**高**——Aurora 背景已在，磨砂面板直接叠出层次；流式 DJ 播报配波形律动效果拔群
- 成本：中（backdrop-filter + 现有变量调整）

### 路线 B · 复古电台拟物（Analog Tuner）
- 特征：FM/AM 频率刻度盘 + 指针滑块、VU 电平表、旋钮、暖色调 + 复古字体
- 代表参考：
  - [Adobe Stock — Radio Dial 刻度盘素材（470+）](https://stock.adobe.com/search?k=%22radio+dial%22)
  - [Sleek.design — Frequency Radio App 模板（含 Tuner 调谐屏）](https://sleek.design/templates/radio-app)
- 与 DeepAudio 契合度：**主题契合度最高**（"AI 电台"人设），适合做**局部点缀**而非整体拟物
- 点缀落点：探索度滑杆 → 调谐刻度条；场景切换 → "转动旋钮换台"；播放中 → VU 电平表动画
- 成本：低-中（纯 CSS/SVG 可实现）

### 路线 C · NOIR 极致暗色奢华
- 特征：纯黑 + 绯红/金色点缀、强对比、衬线标题字
- 代表参考：[NOIR — Luxury Dark Mode UI Kit](https://www.pinterest.com/pin/996280748848175241)、[暗色播放器Pinterest 合集](https://www.pinterest.com/ideas/dark-music-player-interface/928326509040)
- 契合度：中——气质偏"私人会所"，与电台温度感略冲突
- 成本：低（只换 Token），可作为「夜间主题」保留

### ✅ 推荐方案：A 为基底 + B 为点缀
玻璃拟态承载整体层次（面板/气泡/卡片统一磨砂），电台拟物做三处记忆点（调谐刻度条 / VU 电平表 / 波形律动）。既贴合"AI 电台"人设，又保持现代质感，且全部可在现有 CSS 变量体系上渐进实现。

---

## 3. PC 端布局方案

### 3.1 保持垂直主轴（推荐，改造成本低）
现有 `top-bar → search → player-bar → tab-nav → 主区` 的垂直流在桌面端是成立的（类似 Spotify Web 的顶部驱动布局）。重构重点不在重排，而在**区域质感升级**：

1. **播放甲板（player-bar 重做，核心记忆点）**
   - 左：专辑封面（旋转黑胶可选）｜中：歌名/艺人 + **实时波形律动**（Web Audio AnalyserNode 驱动，播放时律动）｜右：控制组
   - 进度条升级：调谐刻度条样式（B 路线点缀），拖动时指针跟随
   - 背景玻璃化 + 播放状态时 Aurora 光晕随曲风变色（场景联动）
2. **DJ 气泡 / 推荐卡片玻璃化**：统一磨砂底 + 1px 高光描边；流式播报配打字机光标动画
3. **📊 统计面板卡片化**：现有 stats-grid 已是卡片结构，玻璃化 + 数字滚动动画
4. **宽屏增强（≥1440px 可选）**：主区升级为双栏（对话流 + 歌曲库并排），隐藏 tab 切换

### 3.2 进阶：三栏仪表盘（备选，成本高）
≥1200px 时左侧 DJ 栏（头像/统计/快捷操作）+ 中间对话流 + 右侧队列/播放。信息密度更高，但需重写布局骨架——**建议作为二期**，一期先做质感升级。

---

## 4. 设计 Token 提案（本次就要落地，为移动端铺路）

在 style.css `:root` 新增语义 Token（现有色彩变量保留）：

```css
:root {
  /* 间距刻度（移动端直接复用） */
  --sp-1: 4px;  --sp-2: 8px;  --sp-3: 12px; --sp-4: 16px;
  --sp-6: 24px; --sp-8: 32px;
  /* 圆角 */
  --r-sm: 8px; --r-md: 14px; --r-lg: 20px; --r-full: 999px;
  /* 玻璃 */
  --glass-bg: rgba(255,255,255,0.06);
  --glass-border: rgba(255,255,255,0.10);
  --glass-blur: 14px;
  /* 触控目标（移动端硬性要求） */
  --tap-min: 44px;
  /* 字阶 */
  --fs-xs: 11px; --fs-sm: 12px; --fs-md: 14px; --fs-lg: 16px; --fs-xl: 20px;
}
```

面板/气泡/卡片统一改用 `--glass-*` + `--r-*`，后续移动端只调值不动结构。

---

## 5. 移动端适配策略（现在约定，后续实施）

| 断点 | 布局形态 |
| --- | --- |
| ≥1024px（PC 主战场） | 现有垂直布局 + 播放甲板（本档实施范围） |
| 768–1023px（平板） | player-bar 常驻底部；主区单列；面板变右侧抽屉 |
| <768px（手机） | 标准 **mini player + bottom sheet** 模式（Spotify/Apple Music 事实标准） |

手机端关键模式（参考 [Material Bottom Sheets](https://designsystem.axa.com/55adce21f/p/7253c7-bottom-sheet) 规范）：

- 顶部收纳：top-bar + search 折叠为单行
- **mini player** 常驻底部（封面缩略 + 歌名 + ▶⏭），上滑展开为**全屏 bottom sheet**（完整控制 + 队列 + 歌词），带 snap 点（peek → 半屏 → 全屏）+ 展开时背景 scrim
- 输入栏停靠 mini player 上方；对话流占满剩余空间
- 触控目标 ≥ 44px（`--tap-min`）；手势：mini player 上滑展开、下滑收起
- 参考：[断点确定方法](https://www.creativebloq.com/responsive-web-design/determining-breakpoints-responsive-design-8122871)、[响应式设计完整指南](https://dev.to/ninarao/responsive-design-full-guide-crafting-seamless-experiences-across-every-device-1mpc)、[桌面→移动布局过渡](https://medium.com/@gnfusion/responsive-design-mastery-elevating-ui-ux-with-strategic-media-queries-and-breakpoints-0e04e687e61d)

---

## 6. 实施路线建议

| 阶段 | 内容 | 量级 |
| --- | --- | --- |
| 一（本次大更新） | Token 落地 + 播放甲板重做（波形/调谐条/玻璃）+ 气泡卡片玻璃化 + 📊面板升级 | 2~3 天 |
| 二 | 宽屏双栏增强 + DJ 气泡打字机光标 + VU 电平表 | 1~2 天 |
| 三 | 移动端适配（断点 + mini player + bottom sheet + 手势） | 2~3 天 |

> 提示：IAB 浏览器已开启 Design Mode（元素挑选 + `:root` CSS 变量实时编辑直写本地文件），选型确认后可先在浏览器里实时调 Token 看效果，再固化进 style.css。

---

## 7. 参考来源汇总

- [Kosma — Glassmorphism Music Player（音频即光）](https://dribbble.com/shots/27996571-Kosma-Glassmorphism-Music-Player-UI-Design)
- [Mahr Studio — Glassmorphism Music Player](https://dribbble.com/shots/23195314-Glassmorphism-Music-Player-UI-Design)
- [Džiugas — Music Player UI（暗色仪表盘布局）](https://dribbble.com/shots/27795722-Music-Player-Ui-Design)
- [NOIR — Luxury Dark Mode UI Kit](https://www.pinterest.com/pin/996280748848175241)
- [暗色播放器 Pinterest 合集](https://www.pinterest.com/ideas/dark-music-player-interface/928326509040)
- [Adobe Stock — Radio Dial 刻度盘](https://stock.adobe.com/search?k=%22radio+dial%22)
- [Sleek.design — Frequency Radio App 模板](https://sleek.design/templates/radio-app)
- [madegooddesigns — 音乐播放器（含设计 Token/HTML）](https://madegooddesigns.com/inspiration/ui/music-player-web-corporate-b234ca967eba)
- [Material/AXA — Bottom Sheet 规范](https://designsystem.axa.com/55adce21f/p/7253c7-bottom-sheet)
- [Creative Bloq — 断点确定方法](https://www.creativebloq.com/responsive-web-design/determining-breakpoints-responsive-design-8122871)
- [dev.to — 响应式设计完整指南](https://dev.to/ninarao/responsive-design-full-guide-crafting-seamless-experiences-across-every-device-1mpc)

---

## 8. 路线 D · 像素电台终端（2026-12-23 增补，用户追加方向）

### 契合度：高
深夜 Lo-Fi 电台 × 复古 CRT 收音机终端，是天然一对；「像素风」自带「电台怀旧」属性，且与此前玻璃系路线完全差异化。

### 中文像素字体的解法（成败关键）
- 字体：**缝合像素字体 Fusion Pixel Font**（TakWolf/fusion-pixel-font，OFL 开源许可，泛 CJK）
- 规格：8px / 10px / 12px 三档，仅支持整数倍放大（12→24→36 保持像素方格不糊）
- 引入：release zip 内含按语言拆分的 woff2（zh_hans/latin/zh_tw/ja/ko），本地内嵌或 subset 后打包；生产可按实际用字 subset 减容
- 注意：浏览器对文字默认抗锯齿，12px 原生尺寸观感最佳；避免非整数倍缩放

### 配色提案（深夜 CRT 琥珀荧光）
```
--bg:      #05070d   （近黑蓝底）
--panel:   #0d1118
--amber:   #ffb000   （琥珀荧光主色，电台灯暖感）
--green:   #3dff88   （ON AIR / 次级指示）
--text:    #f2ead8   （暖白正文）
--line:    #232a36
--red:     #ff4757   （VU 过载）
```

### 实现技法（纯 CSS 可达成）
- CRT 扫描线：fixed 覆盖层 repeating-linear-gradient(0deg, 黑 22% 1px, 透明 1px 3px)
- 暗角：radial-gradient 覆盖层
- 文字荧光：text-shadow 0 0 6px amber
- 像素直角：不用 border-radius；外框 box-shadow 4px 4px 0 硬阴影
- 进度：分段方块（▮▮▮▯）而非连续条
- 波形/VU：像素块阶梯列，播放时随 AnalyserNode 律动
- 打字机光标：▌ blink steps(1)
- 聊天区做成终端日志（> 用户 / DJ< 前缀），DJ 讲解长文本在 12px 像素字下实测可读

### 可视原型
`ui-mockup/pixel-radio.html`（完整 PC 电台控制台：电台头/磁带舱 NOW PLAYING+VU/终端对话/卡带歌单/输入行/状态条），本地预览：

```
node ui-mockup/serve.mjs   # http://localhost:21371
```

原型截图已真机确认：像素中文字形渲染正常、荧光配色成立、讲解长文本可读。

### 已知取舍
- 像素字体长文阅读密度高于常规字体（12px 行高 18px 可读，但信息密集）
- 动效（EQ/VU/打字机）实现成本低于玻璃系（无 backdrop-filter 性能开销）
- 与现有玻璃系完全互斥，切换 = 整套换肤（CSS 变量 + 字体 + 覆盖层）

---

## 9. 路线 D2 · 现代像素 cozy 派（2026-12-24 增补，方向修正）

> 用户反馈：路线 D1（琥珀 CRT 终端）效果可接受但**整体太复古**。方向修正为「像素美学 × 现代排版」。

### 复古 CRT vs 现代像素 的分界（关键认知）

| 维度 | D1 复古 CRT（被否） | D2 现代像素（目标） |
| --- | --- | --- |
| 底色 | 纯黑+琥珀单色荧光 | 暮色渐变场景底，多色 lofi 调色板（暮紫/暖黄/薄荷） |
| 字体 | 全文像素字（终端感） | **像素字只做品牌 LOGO/时钟/卡片标签**；正文现代无衬线保证可读 |
| 质感 | 扫描线+暗角+终端日志 | 圆角卡片（16px）+ 大间距 + 轻投影；无扫描线 |
| 图像 | 磁带/VU 表拟物 | **像素插画场景**（深夜窗景：星空/月亮/城市剪影/窗台猫）——现代像素的灵魂是插画不是终端 |
| 气质 | 旧电脑 | 像素游戏 cozy 感（lofi.co / Google Magenta Lo-Fi Player / 星露谷） |

### 技术要点
- 像素插画场景：纯 CSS 实现（渐变天空 + box-shadow 星点 + 建筑剪影 div + 亮窗 + 像素猫），无需图片资产
- 像素字体仅用于品牌 LOGO / 时钟 / 卡片标签（12px 原生尺寸）；正文 -apple-system/Segoe UI
- 动效：EQ 律动条（CSS keyframes）、ON AIR 闪烁、流式打字机——全部低成本
- 圆角与像素共存：UI chrome 用现代圆角，像素感由插画与字体承载

### 可视原型
：像素夜景横幅（星空/月亮/双层城市剪影/窗台猫/像素 LOGO）+ NOW PLAYING 黑胶纹封面卡 + DJ 讲解卡（现代正文）+ 歌单圆角行（渐变封面/来源标签）+ 输入行。

### 参考来源（新增）
- [lofi.co](https://lofi.co) — 像素插画 + 音乐播放的 cozy 交互（含可点击场景物件）
- [Google Magenta Lo-Fi Player](https://experiments.withgoogle.com/ai/lofi-player) — 虚拟像素房间，点击物件改变音乐
- [lofi.cafe](https://www.lofi.cafe) — "选房间"式电台界面
- [Cozy UI 素材包（奶油/午夜双调色板）](https://www.instagram.com/p/DhPTjP9kd65) 与 [Pixel Modern UI Bundle（458 sprites）](https://indigolay.itch.io/pixel-modern-ui-bundle) — 现代像素 UI 组件参考

### 9.1 质感升级 v3 — 去「AI 化」手法（2026-12-24）

用户反馈 D2 首版「布局与板块化类 AI 化，缺乏时尚与高级感」。根因：**统一圆角卡片纵向堆叠 = 最典型的 AI 生成布局**。v3 的四板斧：

1. **场景全屏化**：像素夜景从「横幅条」改为全屏场景底（星空/月亮/城市剪影沉底/窗台猫/紫罗兰光晕斑），应用整个活在场景里
2. **去卡片框**：消灭「■ 标签 + 圆角框」套路——分区靠留白/发丝线（1px rgba 7%）/对齐；DJ 讲解用「无框纱罩」（backdrop-blur 14px 半透明，只保证可读性不画框）
3. **非对称双栏**：左侧 330px 玻璃信息柱（品牌/像素时钟 30px/Now Playing mini/参数 chips/输入框）+ 右侧沉浸主区，打破单列堆叠
4. **质感细节层**：SVG feTurbulence 噪点颗粒（opacity .05 overlay）+ 径向渐晕 + 30px 大字阶歌名 vs 10px 微标签的字阶对比 + 光晕斑（blur 70px 渐变圆）

原型：`ui-mockup/pixel-radio-v3.html`（1440×900 沉浸式单屏，无滚动设计）。真机截图确认：层次/氛围/辨识度显著优于 v2 堆叠卡片版。
