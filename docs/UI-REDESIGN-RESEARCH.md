# DeepAudio 电台界面风格调研 — PC 端重构 + 移动端适配预留（v1）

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
