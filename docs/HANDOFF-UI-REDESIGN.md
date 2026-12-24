# 交接文档 — 电台界面大更新（未完成，待新对话继续）

> 交接日期: 2026-12-24
> 交接人: ZCode 会话（已完成 v3.11.0~v3.11.4 四个版本 + E2E 套件 + UI 调研与原型）
> **当前状态一句话**: 代码/文档/GitHub 三方同步在 `f772ea1` 之后（最新 `9649d45`），功能层全部完成并真机验证；**唯一未定的大事 = 电台界面风格模板还没拍板**，风格原型已做到第四版（薄荷质感沉浸式），等用户最终确认后进入 style.css 大更新实施。

---

## 1. 电台界面大更新 — 任务现状（本次交接的核心）

### 1.1 调研与原型演进史（用户反馈链，勿重蹈覆辙）

| 阶段 | 产物 | 用户反馈 |
| --- | --- | --- |
| 调研文档 | `docs/UI-REDESIGN-RESEARCH.md`（路线 A 玻璃 / B 复古拟物 / C NOIR / D1 琥珀 CRT / D2 现代像素 cozy / §9.1 去 AI 化手法） | — |
| 原型 0 | `ui-mockup/deck-compare.html`（4 方案甲板对比） | ❌ "都好丑啊，都不选择"（手工 CSS 太糙） |
| 原型 1 | `ui-mockup/pixel-radio.html`（D1 琥珀 CRT 终端：扫描线/磁带/VU） | ⚠️ "效果还可以，但整体风格太复古了" → 用户想要像素风但不要怀旧 CRT |
| 原型 2 | `ui-mockup/pixel-radio-modern.html`（D2 现代像素 cozy：像素夜景横幅+圆角卡片） | ⚠️ "配色蛮不错，但布局与板块化类 AI 化，缺乏时尚与高级感（质感）" |
| 原型 3 | `ui-mockup/pixel-radio-v3.html`（沉浸式非对称双栏） | ✅ **"这一版我看着还满意"** —— 布局方向已确认 |
| 原型 4 | `ui-mockup/pixel-radio-v4.html`（v3 布局 + vibefather 质感语言：薄荷主色/青蓝夜色/暖黄对比） | ⏳ **当前待拍板版本**（用户尚未明确表态） |

### 1.2 v3/v4 布局结构（已确认的方向）

```
┌──────────┬──────────────────────────────┐
│ 左栏 330px│  主区（透明，活在像素夜景场景里）│
│ 玻璃信息柱│  NOW PLAYING（大封面 150px +   │
│ 品牌像素字│  32px 大标题 + 渐变进度 + 控制）│
│ 像素时钟  │  DJ 讲解（无框纱罩 blur 14px）  │
│ 正在播放  │  本批歌单（发丝线行，非卡片）    │
│ 参数列    │  ...内容独立滚动...             │
│ 输入框➤  │▌← 聊天框常驻底部（渐变过渡）    │
└──────────┴──────────────────────────────┘
```

- 去掉「■ 标签 + 圆角卡片」的 AI 味套路：分区靠**留白/发丝线(rgba 255,255,255,.07)/对齐**
- 质感三件套：**噪点颗粒覆层**（SVG feTurbulence, opacity .05, mix-blend overlay）+ **径向渐晕** + **光晕斑**（blur 70px 渐变圆）
- 像素元素收敛为：DEEPAUDIO 像素字 LOGO / 时钟 / 卡片标签（正文用现代无衬线保证可读性）

### 1.3 待用户拍板的决策（新对话第一件事）

1. **配色方向**：v4 薄荷青蓝（当前推荐，暖黄月亮做对比色）还是回到 v3 暮紫？还是用户在 vibefather.ai 上自选模板后再融合？
   - 用户提供了 https://vibefather.ai/ （AI 模板市场，含 67 个 Design Styles hub），要求从中选风格继续优化。注意：该站需代理才能访问；站内搜索/滚动自动化多次超时，建议用户自己浏览后把喜欢的模板链接发回来
2. **细节微调**：月亮/窗灯暖黄保留？噪点强度？城市剪影密度？
3. 拍板后 → 实施路线（见 §3）

---

## 2. 大更新实施方案骨架（风格拍板后执行）

| 阶段 | 内容 | 注意事项 |
| --- | --- | --- |
| 一 Token 落地 | style.css `:root` 新增语义 Token（间距/圆角/玻璃/触控 44px/字阶，见调研文档 §4）+ 全局换肤 | 现有 CSS 变量体系可直接承接 |
| 二 播放甲板 | player-bar 重做：大封面 + 波形律动（Web Audio AnalyserNode）+ 进度 + 控制；Aurora 光晕随场景联动 | **必须保留的行为清单见 §4** |
| 三 对话区/面板 | DJ 气泡玻璃化 + 流式打字机光标 + 📊/队列面板玻璃化 | 流式 upsertStreamSay / playNow 确认流 / 流式 TTS 队列逻辑全部保留（见 §4） |
| 四 移动端 | 断点 768/1024 + mini player + bottom sheet（调研文档 §5 已约定 Token 与形态） | 后置，本阶段不做 |

**E2E 风险提示**：`tests/e2e/run-e2e.mjs`（full 20 用例）与 v3 套件强依赖现有 DOM 选择器（`.appreciation-card` / `#track-title` / `.msg.dj` 等）。大更新改 DOM 后**必须同步更新选择器**，改完先跑 `npm run test:e2e`（真实环境可跑通，20/20 已验证）+ `npm run test:run`（81 用例）。

---

## 3. 必须保留的行为清单（大更新时的"红线"）

- **流式链路**：SSE `nl-say`（stream/final 标志）→ `upsertStreamSay` 气泡复用 → final 定稿；`nl-decision`（tracks/reason/playNow）
- **playNow 确认流**（v3.11.4）：空闲自动点播；正在播放时 → 确认条（可点击）+ 语音提醒 + 用户说「确认切换」执行（`_pendingPlayNow` 2 分钟 TTL）
- **流式 TTS**（v3.11.4）：句子队列 worker 串行朗读、501 记忆（`_ttsServerUnavailable`）、ducking、stopTts 清队列
- **讲解长度三档**：`sayLen` brief/standard/detailed 全链路（下拉 → /api/nl → callLLM countHint）
- **场景/探索度**：下拉 → 全链路透传 → radio_sessions 落库；探索度 100 位置硬约束（"play 前段 source=探索"，比例约束 LLM 服从不足）
- **ON AIR/像素时钟/卡片标签**可用像素字体 `FPixel`（Fusion Pixel 12px woff2 已在 `ui-mockup/`，OFL 许可可商用；生产建议 subset）

---

## 4. 项目现状速览

### 4.1 版本与 Git

- **代码最新提交**: `9649d45`（worktree 与 `D:\DeepAudio` 与 origin/main 三方一致）
- 本会话完成的版本：v3.11.0 流式输出 / v3.11.1 场景+探索度 / v3.11.2 统计面板 / v3.11.3 讲解增强+歌名点播 / v3.11.4 体验补课（流式TTS+三档+playNow确认）/ E2E v3 套件 / 密钥单一来源守卫
- 单测 81 用例；full E2E 20 用例已在真实环境 20/20 跑通（2026-12-23）
- 路线图剩余：**v4.0.0（2027-01-15）QQ 音乐备选音源 Provider + 跨设备云同步**——用户明确表示此任务不做，**相关文档内容已于 2026-12-24 删除/标注取消（REQUIREMENTS §0.3/总览表/UPDATE-LOOP 排期 + 守卫断言同步更新）**

### 4.2 运行环境

- **应用服务**: 从 `D:\DeepAudio` 以 `npm start` 运行中（端口 21370，仅绑定 127.0.0.1），登录态有效（你说过给我纵容HL，UID 1526854496，曲库 3341 首，同步 done）
- **DeepSeek**: `config/secrets.json` 已配真实 Key（deepseek-flash @ api.deepseek.com/v1）；守卫测试强制 Key 只能来自 secrets.json 经 brain/client.js 分发
- **双工作区说明**: `D:\DeepAudio`（主工作区，main 分支）与 `D:\ZcodeStorge\.zcode\worktrees\371b\DeepAudio`（ZCode 会话 worktree，detached HEAD）共用同一仓库；两份 secrets.json 已统一为同一 Key；两份 state.db 相互独立（登录态在 worktree 侧也有效）
- **网络**: GitHub/设计站直连不稳，代理 `http://127.0.0.1:7897` 可用（`git -c http.proxy=... push`）；最后一次推送走代理成功

### 4.3 原型预览方式

```
node ui-mockup/serve.mjs   # http://localhost:21371/pixel-radio-v4.html（等）
```
像素字体 woff2 已在 ui-mockup/ 本地（无需外网）。

---

## 5. 遗留小事项（用户未明确发话，勿擅动）

- 仓库根目录两张微信截图 jpg、`test-qr.mjs`、`verify-doc.cjs`（用户未确认清理）
- ~~`docs/REQUIREMENTS.md` §0.3 中 v4.0.0 排期行待删除~~（✅ 已执行：总览表/§0.3 均标注取消，守卫断言已同步移除）
- git 全局代理配置（可选，用户未拍板）
- E2E full 套件在 v3.11.4 讲解模式下偶发卡片等待超时风险（已把相关等待放宽到 60s/120s，如再超时可继续放宽）

---


---

## 6. 大更新完成后的后续任务池（用户 2026-12-24 指定）

> 以下任务在「电台界面大更新」落地后依次进行（建议顺序即下列顺序）：

### 6.1 启动动画（进入系统时）
- 应用启动 → 先播一段**开机动画**再进入主界面，风格必须与选定模板一致
- 像素风参考方向：「电台开机」序列（信号扫描 → 频率刻度扫过 → ON AIR 亮起 → LOGO 定格）
- 技术要点：`index.html` 入口加全屏 boot 动画层；**先查登录态再决定播完整版还是快速版**（已登录跳过冗长加载）；`initDB`/`restoreSession` 完成后过渡进主界面（避免白屏闪烁）
- 注意：动画期间不应阻塞后端初始化（initDB/同步照常后台跑）

### 6.2 悬浮窗小界面开发
- 桌面悬浮迷你播放器：常驻小窗（封面缩略 + 歌名 + ▶⏭ + 歌词），主窗口最小化时仍可控制
- 技术选型提示：浏览器方案可用 **Document Picture-in-Picture API**（Chrome 116+，独立置顶小窗）或桌面歌词式置顶层；主界面 ↔ 悬浮窗状态需经服务端 SSE 同步
- 移动端对应形态即 §5 的 mini player（同一套状态源）

### 6.3 网易云登录界面改版（现界面丑，按选定风格模板重做）
- 范围：`index.html` 的 `#login-overlay` 登录遮罩 + 登录流程 UI（Puppeteer 网页登录 / Cookie 导入 / 二维码）
- 现状痛点：样式老旧、与主界面风格脱节；Puppeteer 启动浏览器等待无进度反馈
- 改版要求：按大更新选定风格套壳；**保留三条登录路径与流程逻辑不变**（`/api/login/web/start` → 轮询 → login-done SSE）；加启动浏览器 loading 态与失败重试提示
- 流程说明参考：`docs/LOGIN-GUIDE.md`

### 6.4 移动端适配
- 见 §5（断点 + mini player + bottom sheet + 手势），在 6.1~6.3 之后进行

## 7. 新对话开场建议

把本文档喂给新会话后，开场动作：

1. 询问用户风格拍板：**v4 薄荷版是否定稿**（或发 vibefather 模板链接来融合）
2. 拍板后按 §2 阶段一开工（Token → 甲板 → 对话区 → 面板），严格守住 §3 红线
3. 每阶段：改 style.css/index.html/renderer.js → `npm run test:run` + `npm run test:e2e`（同步更新选择器）→ 截图给用户确认 → 提交推送
