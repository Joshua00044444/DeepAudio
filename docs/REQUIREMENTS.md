# DeepAudio 个人 AI 电台 — 需求文档

> 版本: v3.1  
> 日期: 2026-07-01  
> 文档状态: **已更新**  
> 对应开发文档: `DEVELOPMENT.md`

---

## 0. v3.1 更新摘要（2026-07-01）

| 需求ID | 内容 | 状态 |
|--------|------|------|
| NCM-011 | 智能缓存同步（24h缓存优先+增量策略，启动自动同步） | ✅ |
| NCM-012 | 5级音质URL降级（jymaster→hires→lossless→exhigh→standard+试听检测） | ✅ |
| NCM-013 | 音频代理端点 `/api/audio`（CORS绕过+Range支持+Referer伪装） | ✅ |
| MUS-006 | Web Audio API 淡入淡出（gainNode 460ms/420ms） | ✅ |
| BRN-006 | 统一NL三层降级（精确ID→模糊搜索→偏好推荐） | ✅ |
| VOC-007 | edge-tts 中文TTS引擎（替换Google TTS） | ✅ |
| VOC-008 | wttr.in 真实天气API（替换硬编码stub） | ✅ |
| DST-009 | UI全宽Tab分区重构（TopBar+PlayerBar+TabNav+TabContent+InputBar） | ✅ |
| DST-010 | 歌曲库分页加载（100首/页 + 加载更多按钮，移除200限制） | ✅ |
| DST-011 | 历史记录面板（plays表持久化 → GUI历史Tab + 重播按钮） | ✅ |
| DST-012 | 流派映射DB缓存修复（Promise未await导致缓存永不命中） | ✅ |
| DST-013 | PowerShell播放器语法修复（try前缺少分号） | ✅ |

---

## 1. v3.0 更新摘要（2026-06-30）

本次更新完成 **Mineradio 网易云接入方案迁移**，核心新增需求：

| 需求ID | 内容 | 状态 |
|--------|------|------|
| NCM-009 | Puppeteer 自动登录（规避API风控） | ✅ 已实现 |
| NCM-010 | anonymous_token 自动刷新 | ✅ 已实现 |
| DST-005 | 用户头像图片完整展示 | ✅ 已实现 |
| DST-006 | 用户昵称完整显示 | ✅ 已实现 |
| DST-007 | 现代极简深色UI主题 + LED时钟 | ✅ 已实现 |
| DST-008 | 登录状态实时反馈（加载动画） | ✅ 已实现 |

---

## 1. 项目概述

### 1.1 项目名称
**DeepAudio** —— 个人 AI 电台系统（Personal AI Radio via DeepSeek）

### 1.2 项目定位
一个由 **DeepSeek V4 Pro 大模型 API** 驱动、对接**用户个人网易云音乐账号**的电台。支持两种模式：

| 模式 | 启动命令 | 界面 | 说明 |
|---|---|---|---|
| **桌面 GUI** | `npm start` | 浏览器独立窗口 | 现代极简深色主题，LED时钟，Puppeteer自动登录，头像昵称展示 |
| **CLI 终端** | `npm run start:cli` | 终端 readline | 纯键盘操作，ANSI Banner，SSH 远程可用 |

### 1.3 项目愿景
> "DeepAudio 懂你的耳朵 · 你的网易云数据就是它的教材"

### 1.4 核心价值主张

| 维度 | 价值 |
| --- | --- |
| 私有 | 听歌数据不出本机，DeepSeek API 只接收蒸馏后的摘要 |
| 真实 | 基于你的事实数据推荐，不是统计推断 |
| 双界面 | 桌面 GUI + CLI 终端，自由切换 |
| 蒸馏 | 从"收藏了什么、什么时段听什么、跳过了什么"中提取品味特征 |
| 轻量 | 无需 Electron 100MB 下载，浏览器即桌面 |
| 自主 | 你的 Key、你的账号、你的数据、你的电台 |
| ★ 无风控 | Puppeteer 使用官方页面登录，规避API风控 |

---

## 2. 功能需求完成状态

> 状态：✅ = 已实现 / ⬜ = 待实现（P1+）

### 2.1 模块零：网易云账号对接与数据蒸馏（NCM-ACCT）

| ID | 需求 | 优先级 | 状态 | 备注 |
| --- | --- | --- | --- | --- |
| NCM-001 | 三种登录方式（手机/邮箱/二维码） | P0 | ✅ | CLI 用 inquirer 交互，GUI 直接在二维码弹窗扫码 |
| NCM-002 | 拉取「我喜欢的音乐」完整列表 | P0 | ✅ | 分页拉取 + song_detail 批量查元信息 |
| NCM-003 | 拉取用户全部自建歌单 | P0 | ✅ | 自动过滤收藏的歌单，只拉自建 |
| NCM-004 | 拉取最近 1 年听歌历史 | P1 | ✅ | 按周数据去重 |
| NCM-005 | **品味蒸馏引擎** | P0 | ✅ | 550+ 艺人静态流派映射 + NetEase API 三级查询 |
| NCM-006 | 蒸馏结果自动注入 Context Window | P0 | ✅ | 每次 LLM 调用自动拼入 |
| NCM-007 | 增量更新 | P1 | ⬜ | 当前为全量重算 |
| NCM-008 | cookie 过期提示重登 | P0 | ✅ | 不影响规则模式运行 |
| **NCM-009** | **★ Puppeteer 自动登录（规避风控）** | **P0** | **✅** | **v3.0新增：使用系统Chrome/Edge打开官方页面，自动读取Cookie** |
| **NCM-010** | **★ anonymous_token 自动刷新** | **P0** | **✅** | **v3.0新增：启动时自动检测并刷新，修复"设备环境异常"** |

### 2.2 模块一：用户口味画像（USER）

| ID | 需求 | 优先级 | 状态 |
| --- | --- | --- | --- |
| USR-001 | 蒸馏结果自动生成 `taste-profile.json` | P0 | ✅ |
| USR-002 | 手动编辑 `routines.md` | P0 | ✅ |
| USR-003 | `playlists.json` 本地歌单 | P0 | ✅ |
| USR-004 | `mood-rules.md` 心情规则 | P1 | ✅ |
| USR-005 | 资料变更后自动重载 | P0 | ✅ |

### 2.3 模块二：Brain（DeepSeek 智能大脑）

| ID | 需求 | 优先级 | 状态 |
| --- | --- | --- | --- |
| BRN-001 | HTTP POST 调用 DeepSeek API | P0 | ✅ |
| BRN-002 | 3 次自动重试（1s/4s/16s 退避） | P1 | ✅ |
| BRN-003 | API Key 仅存 secrets.json | P0 | ✅ |
| BRN-004 | JSON Mode + Zod 校验 | P0 | ✅ |
| BRN-005 | API 不可用时降级规则模式（搜索 NetEase） | P0 | ✅ |

### 2.4 模块三：MUSIC（音乐引擎）

| ID | 需求 | 优先级 | 状态 |
| --- | --- | --- | --- |
| MUS-001 | 集成 NeteaseCloudMusicApi | P0 | ✅ |
| MUS-002 | 播放队列混合来源 | P0 | ✅ |
| MUS-003 | 失败歌曲自动跳过 + 同风格替代 | P0 | ✅ |
| MUS-004 | 播放历史持久化 | P1 | ✅ |
| MUS-005 | 直链获取与本地播放 | P0 | ✅ |

### 2.5 模块四：VOICE I/O（语音输入输出）

| ID | 需求 | 优先级 | 状态 |
| --- | --- | --- | --- |
| VOC-001 | TTS 语音播报 | P0 | ✅ Google TTS + Windows SAPI 双引擎 |
| VOC-002 | TTS 本地缓存 | P0 | ✅ sha1 哈希缓存 |
| VOC-003 | 飞书 Bot | P1 | ⬜ 预留框架 |
| VOC-004 | 实时天气 | P0 | ✅ stub 返回默认数据 |
| VOC-005 | UPnP 投送 | P1 | ⬜ 预留框架 |
| VOC-006 | 闹钟/日程提醒 | P0 | ✅ scheduler alarm job |

### 2.6 模块五：本地大脑（第二层）

| ID | 需求 | 优先级 | 状态 |
| --- | --- | --- | --- |
| LOC-001 | Router.js 三路分流 | P0 | ✅ |
| LOC-002 | Context.js 6 槽拼装 | P0 | ✅ |
| LOC-003 | DeepSeek.js API 调用 | P0 | ✅ |
| LOC-004 | Scheduler.js cron 调度 | P0 | ✅ 4 个 job 全部实现 |
| LOC-005 | TTS.js 合成+缓存 | P0 | ✅ |
| LOC-006 | state.db 持久化 | P0 | ✅ sql.js WASM |

### 2.7 模块六：Context Window（第三层）

| ID | 需求 | 优先级 | 状态 |
| --- | --- | --- | --- |
| CTX-001~007 | 6 槽拼装 | P0 | ✅ buildContextWindow() 自动注入 |
| CTX-008 | parseDecision (Zod) | P0 | ✅ |
| CTX-009 | TTS 并行不阻塞 | P1 | ✅ speakAsync() |

### 2.8 模块七：CLI 终端 / 桌面 GUI（第四层）

| ID | 需求 | 优先级 | 状态 |
| --- | --- | --- | --- |
| CLI-001 | REPL 终端 `DeepAudio>` | P0 | ✅ CLI 模式 |
| CLI-002 | 自然语言直接输入 | P0 | ✅ CLI + GUI 双模式 |
| CLI-003 | 快捷命令 | P0 | ✅ |
| CLI-004 | 状态 Banner | P0 | ✅ CLI: ANSI 顶部栏 / GUI: 实时进度条 |
| CLI-005 | 对话历史 | P1 | ✅ GUI 对话气泡 |
| CLI-006 | `taste` 命令 | P0 | ✅ |
| CLI-007 | 交互式配置 | P1 | ✅ CLI: inquirer / GUI: 登录弹窗 |
| CLI-008 | 调度事件推送 | P0 | ✅ CLI: ANSI escape / GUI: SSE 实时推送 |
| DST-001 | **桌面 GUI 模式** | P0 | ✅ Express + SSE + 浏览器窗口 |
| DST-002 | 扫码登录（二维码） | P0 | ✅ GUI 弹窗展示二维码（降级方案） |
| DST-003 | 实时进度条 | P0 | ✅ SSE 每秒推送 |
| DST-004 | 播放控制按钮 | P0 | ✅ 喜欢/暂停/跳过/不喜欢 |
| **DST-005** | **★ 用户头像图片完整展示** | **P0** | **✅** | **v3.0新增：登录后显示真实头像** |
| **DST-006** | **★ 用户昵称完整显示** | **P0** | **✅** | **v3.0新增：导航栏显示昵称** |
| **DST-007** | **★ 现代极简深色UI主题** | **P1** | **✅** | **v3.0新增：LED点阵时钟+Spotify风格** |
| **DST-008** | **★ 登录状态实时反馈** | **P1** | **✅** | **v3.0新增：加载动画+进度指示器** |

---

## 3. 验收里程碑

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| M0 | 网易云账号登录 + 数据拉取 | ✅ |
| M1 | 品味蒸馏引擎 | ✅ |
| M2 | CLI REPL + play 搜索播放 | ✅ |
| M3 | DeepSeek 端到端 LLM 推荐 | ✅ |
| M4 | 调度 + TTS 语音播报 | ✅ |
| M5 | 桌面 GUI 模式 | ✅ |
| GA | 全部 P0+P1 | ✅ |
| **M6** | **★ Mineradio方案迁移（Puppeteer登录）** | **✅** |

---

## 4. 技术决策偏离记录

| 原设计 | 实际选择 | 原因 |
| --- | --- | --- |
| better-sqlite3 | sql.js (WASM) | Windows 无 C++ 编译工具 |
| Fish Audio TTS | Google TTS + Windows SAPI | 免费、无需 API Key |
| ffplay / mpv 播放 | PowerShell MediaPlayer (Win) / afplay (Mac) | 系统内置，零安装 |
| Electron 桌面应用 | Express + SSE + 浏览器窗口 | Electron 二进制 100MB 下载被墙 |
| 浏览器弹窗播放 | 系统后台引擎静默 | 纯 CLI/GUI 体验 |
| API 二维码扫码登录 | Puppeteer 官方网页登录 | API扫码被风控，提示"设备环境异常" |
| Electron BrowserWindow | puppeteer-core + 系统浏览器 | DeepAudio保持Express轻量架构，不引入Electron |

---

## 5. 后续路线图

| 版本 | 内容 | 状态 |
|------|------|------|
| **v3.1** | **智能缓存同步、5级音质降级、音频代理、Web Audio淡入淡出、统一NL处理、edge-tts语音、真实天气、UI全宽Tab重构、分页加载、历史面板** | **✅ 已完成 (2026-07-01)** |
| v3.2 | QQ音乐备选音源（UnblockNeteaseMusic灰歌解锁） | ⬜ |
| v3.3 | 播客/DJ电台支持（dj_hot/dj_program接口） | ⬜ |
| v3.4 | 桌面 GUI 增强（音量滑块、口味画像可视化） | ⬜ |
| v3.5 | 歌单管理（创建歌单、添加/删除歌曲） | ⬜ |
| v3.6 | 增量蒸馏（避免全量重算） | ⬜ |
| v4.0 | 跨设备同步 + 蒸馏模型升级（增量学习） | ⬜ |
