# DeepAudio 更新迭代 Loop — v3.6 起的开发循环规约

> 版本: v1.9（基于 v3.5.1 代码审查；迭代记录已更新至 v3.14.0 整合发布 / Loop #28，2026-12-25）
> 日期: 2026-12-25
> 性质: 迭代开发循环规约 + 优先级 Backlog
> 前置: `REQUIREMENTS.md`（需求）、`DEVELOPMENT.md`（版本演进史）；最新状态见 §7 迭代记录 #28

---

## 0. 现状快照（v3.5.1 代码审查结论）

v3.5.1 已实现：四层架构稳定运行、展示与播放分离（v3.4）、LLM 推荐链路修复 + 强制 3 首（v3.5）、推荐卡片播放按钮（v3.5.1）、UID 数据隔离（v3.2）、数据源隔离 + 增量同步（v3.3）。

本次审查同时发现一批**真实存在但文档未记录的缺陷**（详见 §3 Backlog P0），以及**三份已写好但完全未实施的计划**（CLI-DEVELOPMENT-PLAN、REACT-BITS、REQUIREMENTS §0.3 未来规划）。

---

## 1. 迭代 Loop 流程（每个迭代固定 6 步）

```
      ┌────────────────────────────────────────────────┐
      │                                                │
      ▼                                                │
 ① SELECT ──→ ② PLAN ──→ ③ IMPLEMENT ──→ ④ VERIFY ──→ ⑤ COMMIT ──→ ⑥ RETRO
 从 Backlog    写 mini-plan   按 plan 改代码     跑验证清单      git 提交      更新三文档
 取最高优先级  (改哪些文件)   (小步提交)        (见 §4)        (中文说明)    + 回填 Backlog
      │                                                │
      └────────────── 进入下一个迭代 ◄─────────────────┘
```

| 步骤 | 做什么 | 产出 |
|------|--------|------|
| ① SELECT | 从 §3 Backlog 按 P0→P3 取最高优先级且未完成的一项 | 本迭代主题（一个迭代只做一个主题） |
| ② PLAN | 列出要改的文件、函数、验收标准（参考 `.zcode/plans/` 既有 mini-plan 格式） | mini-plan（≤1 屏） |
| ③ IMPLEMENT | 按 plan 实施；发现新 Bug 时记入 Backlog 而不是顺手修（防扩散） | 代码改动 |
| ④ VERIFY | 跑 §4 验证清单中与本主题相关的项，全绿才进 ⑤ | 验证记录 |
| ⑤ COMMIT | `git commit`，消息格式：`vX.Y.Z 主题一句话 — 修复/新增 N 项` | 提交 |
| ⑥ RETRO | 更新 `DEVELOPMENT.md`（版本演进详述）+ `REQUIREMENTS.md`（需求状态）+ 本文档 Backlog 打勾 | 三文档同步 |

**Loop 中止条件**：Backlog 全部完成，或连续 2 个迭代无 P0/P1 可做。

**Loop 节奏约定**：P0 修复类迭代宜小（半天内）；P2/P3 功能类迭代宜完整（1~3 天）。

---

## 2. 版本号约定（避免 REQUIREMENTS §0.3 的编号冲突）

REQUIREMENTS §0.3 旧规划中的 "v3.4/v3.5 未来项" 编号已被实际发布占用。自本文档起：

- **v3.6.x** = P0 缺陷修复 + 推荐链路深化
- **v3.7** = CLI-DEVELOPMENT-PLAN 落地
- **v3.8** = GUI 增强（音量滑块、画像可视化、REACT-BITS 动效）
- **v3.9** = 增量蒸馏
- **v4.0** = 灰歌解锁（UnblockNeteaseMusic 备选音源）、跨设备同步

---

## 3. Backlog（按优先级）

### P0 — 代码审查发现的真实缺陷（v3.6 首批，每个都可独立验证）

| # | 缺陷 | 位置 | 修复方式 | 验收 |
|---|------|------|----------|------|
| ✅ P0-1 | **流派 API 兜底永远失效（TDZ）**：`lookupViaAPI` 第 105 行调用 `getCookie()`，但该函数第 113 行才在同一个 try 块内动态 import → ReferenceError 被 catch 吞掉，所有未命中静态表/缓存的艺人都落到 `['其他']` | `layer1-external/distiller/genre-map.js:105-113` | 把 `getCookie` 的 import 提到函数开头（或提到模块顶部） | 用一个不在 genre-mapping.json 里的艺人跑 `test-distill.mjs`，日志不再出现 "API lookup failed: Cannot access 'getCookie'" |
| ✅ P0-2 | **`artist_detail` 未导出**：即使修好 P0-1，第 131 行调用也必抛 TypeError（loader.js 只按分组导出了部分 API） | `genre-map.js:131`、`ncm/loader.js` | 在 loader.js 补导出 `artist_detail` | 同上，genre_cache 表能写入 confidence=0.7 的记录 |
| ✅ P0-3 | **音质降级链断链**：`song_url_v1` 抛错时的降级分支引用了未导入的 `song_url` → ReferenceError，该档位直接记失败，降级链名存实亡 | `layer1-external/music/netease.js:136` | 在顶部 import 中补 `song_url`（loader 已有该 API） | 构造 v1 失败场景（断网/无效 cookie）确认走 `song_url` 分支 |
| ✅ P0-4 | **const 重赋值**：`const fullCookie` 在 cookie 为空时被重新赋值，credential 兜底路径必抛 "Assignment to constant variable" | `layer1-external/ncm/account.js:213-218` | `const` → `let` | 代码审查 + 构造空 cookie 场景 |
| ✅ P0-5 | **taste_profile 多用户互相覆盖**：`saveProfile` 固定写 `id=1` 单行 + 单一 `taste-profile.json` 文件，与 v3.2 UID 隔离设计矛盾（多账号切换后画像是上一个人的） | `layer1-external/distiller/engine.js:414` | taste_profile 表加 uid 列（或 PK 改 id+uid），读写按 uid；`getTasteProfile(uid)` 带 uid 读取，fallback 到文件 | 登录账号 A 同步→登出→登录 B 同步→A 画像不被覆盖 |
| ✅ P0-6 | **默认模型名疑似无效**：`deepseek-v4-pro` 非 DeepSeek 官方公开命名（官方为 deepseek-chat/reasoner），若 secrets.json 未覆盖 MODEL 会 400，导致一直走静态 fallback | `layer1-external/brain/client.js:20` | 启动时探测：首次 400/模型不存在则 warn 并提示配置；默认值改为官方命名 | 未配置 MODEL 时 LLM 模式可用（`/api/nl` 返回 mode='llm'） |
| ✅ P0-7 | **TTS 音色参数未生效**：`synthesize(text, voice)` 的 voice 声明了但没传给 `synthesizeEdge` | `layer1-external/voice/tts.js:158-160` | 透传 voice 参数 | 指定不同 voice 合成，文件字节数有差异 |
| ✅ P0-8 | **cookie 校验网络错误误判有效** |：`isCookieValid` 网络异常时保守返回 true，可能长期携带失效 cookie | `layer1-external/ncm/cookie-store.js:125` | 网络错误返回 true 可以保留（离线可用），但需加"已离线 N 小时未验证"标记，超 72h 强制重验 | 断网启动 → 恢复网络 → 自动重新校验 |
| ✅ P0-9 | **vitest 配了但没有测试**
| ✅ P0-10 | **`messages` 表从未写入**：全项目只有建表语句，无 INSERT，`window.js` 读到的对话历史永远为空，多轮上下文未生效（2026-12-16 审查新发现） | `layer2-local-brain/` | 对话结束后写入 user/assistant 消息（带 uid、trace_id） | 连续两轮对话后 `messages` 有记录且 `window.js` 能读出 |
| ✅ P0-11 | **`mood_check` 读取已废弃 `plays` 表**：v3.3 起 plays 不再写入，连续跳歌检测永远不触发（2026-12-16 审查新发现） | `layer2-local-brain/scheduler.js:136` | 改用可用的信号源或在下轮迭代中降级为 no-op 并记录 | 调度日志不再依赖空表 |

### P1 — 推荐链路体验深化（延续 v3.5.1，v3.6 后半）

| # | 项目 | 说明 | 验收 |
|---|------|------|------|
| ✅ P1-1 | 推荐播放优先用 song_id | 卡片 ▶ 按钮目前一律走"搜索艺人+歌名取第一条"，LLM 返回的 song_id 直接被弃用。改为：song_id 为纯数字 → 先 `getBestUrl(song_id)` 直连；失败再走搜索兜底 | 有合法 song_id 的推荐 1 次请求即播放；编造 ID 自动回退搜索 |
| ✅ P1-2 | "三首连播"按钮（已扩展为「播放全部」`play_list` 支持 3/6/9 首） | nl-decision 卡片区新增 "▶ 全部播放"，把 3 首推荐依次入队（复用 P1-1 的解析逻辑） | 点击后队列长度=3，第一首自动播放 |
| ✅ P1-3 | DJ 播报 TTS（GUI） | v3.6.2 已实现：SSE `nl-say` 自动调用 DeepSeek TTS 播报，另新增 DeepSeek ASR 语音输入（见 DEVELOPMENT §1.1） | 已通过 `/api/tts` + `/api/asr` 实测 |
| ✅ P1-4 | 推荐→喜欢闭环（v3.8.4 已实现卡片 ♡ 直接喜欢/取消，写 local_likes + feedback_events） | Now Playing 红心 + 卡片 ♡ 均可收藏 | 卡片 ♡ 后 "我喜爱的" 列表可见 |

### P2 — CLI-DEVELOPMENT-PLAN 全量落地（v3.7）

> **❌ 已取消（v3.7.0，2026-12-16）**：按产品决策暂停 CLI 版本开发，已删除 `bin/`、`layer4-cli/`、CLI 专用 router 及 CLI 依赖（chalk/boxen/inquirer/ora），`docs/CLI-DEVELOPMENT-PLAN.md` 仅作历史归档。

### P2+ — 新增推荐系统能力（v3.7.0 已完成）

| # | 项目 | 说明 | 验收 |
|---|------|------|------|
| ✅ R-1 | 每日网易云推荐接入 | `daily_songs`/`daily_playlists` 缓存 + 注入 Context（真实 song_id 候选）+ 卡片来源标签 + `/api/daily` | 同步后缓存每日推荐并在 NL 上下文中出现 |
| ✅ R-2 | 可变推荐数量 | `/api/nl` `count` 1~10；GUI 3/6/9 选择器；parser/prompt/token 适配 | count=6 返回 6 首 |
| ✅ R-3 | 推荐播放增强 | 单曲 song_id 直连优先；「播放全部」`play_list` 批量入队 | 卡片 ▶ 与播放全部可用 |
| ✅ R-4 | 去蒸馏改电台式推荐（v3.8.0） | `radio-session.js` + `radio_sessions` 表；Context 注入电台状态/收藏候选抽样/每日推荐/反馈排除；persona 改写电台 DJ 规则；`/api/taste` 降级为 SQL 统计 | NL 无蒸馏可用，推荐带真实 song_id 与来源标签，radio_sessions 更新 |
| ✅ R-5 | 同步机制重构（v3.8.0） | 启动 restoreSession + 自动增量同步；单飞 `sync-service` + SSE sync 事件；`ncm_sync_state` 按 uid；清理历史非 liked 来源；原子落盘 + 退出/周期 flush；前端去重 | 重启无需登录自动同步，重复触发只执行一次，同步不再蒸馏 |

### P3 — 后续规划（v3.8+）

| # | 项目 | 备注 |
|---|------|------|
| ✅ P3-1 | GUI 音量滑块 + 播放队列 + 今日推荐面板（v3.9.0/3.8.5 已交付；画像可视化改为电台历史统计，后续可选） | 已完成音量滑块、进度条 seek、队列面板、Aurora 背景、今日推荐标签 |
| ⏳ P3-2 | REACT-BITS 动效（Aurora 登录背景 v3.9.0 已实现；其余原生动效后续按需移植） | 其余模块可后续增量添加 |
| ❌ P3-3 | 增量蒸馏 | v3.8.0 已弃用蒸馏链路（RAD-001），本项作废 |
| ⏳ P3-4 | 灰歌解锁（v3.10.0 已实现网易云同名版本替代兜底；QQ 音乐外部音源仍为远期） | 外部备选音源需额外服务 |
| ✅ P3-5 | 死代码清理（v3.10.3 已删除 distiller 目录、user-data fetchPlaylists/fetchHistory、taste_profile/genre_cache/ncm_playlist_sync 表与历史数据） | 已完成 |
| ✅ P3-6 | 反馈驱动推荐调权（v3.8.4 已实现：like/收藏加权、skip/dislike 降权与排除 + 卡片 ♡） | 已验证候选按反馈信号排序 |
| ✅ P3-7 | 推荐自动连播（v3.8.4 已实现：队列播完自动 /api/radio/next + enqueue_list；📻 开关） | 电台模式可连续播放 |

---

## 4. VERIFY 验证清单（按主题选用）

| 类别 | 命令/操作 | 预期 |
|------|-----------|------|
| 单测 | `npm run test:run` | 16 文件 / 97 用例全绿（lyric-engine / weather 单测 + v3.13.0/v3.14.0/v3.15.0 文档与场景守卫 + 性能优化/scenes E2E 守卫；歌词 DOM 渲染/真实切歌/真实登录仍未覆盖） |
| E2E | `npm run test:e2e` | 20 个用例全绿（自动启停服务、真实点击、截图、ASR fake mic；跑前确保 21370 空闲） |
| E2E v3 | `npm run test:e2e:v3` | 16 个用例全绿（假登录 + 种子数据；含词幕/播放控制/频道/面板/顶栏/登录过渡/场景 dataset；自动等待开机遮罩结束） |
| E2E scenes | `npm run test:e2e:scenes` | 8 个用例全绿（假登录 + 种子数据；五台场景皮肤/环境音门控/HUD 持久化/切台顺滑度与快速切换/封面联动与封面墙/reduced-motion 与无 WebGL 降级/开机动画阶段/零错误） |
| GUI 冒烟 | `npm start` → `curl localhost:21370/api/status` | HTTP 200 + JSON |
| 登录/同步 | GUI 登录 → 同步 → `/api/songs?limit=5` | 返回歌曲且 uid 隔离 |
| 推荐链路 | GUI 输入"来点 Lo-Fi" | 1-3s 出 DJ 播报 + 3 张卡片；▶ 可播放 |
| 界面走查（v3.12.0 起） | 词幕菜单/滚轮/键盘、三歌词模式、拖动 seek、上一首/循环/随机、静音、频道浮层、顶栏 1440–1020 多档宽度、面板收起/快捷键/刷新记忆/跳转展开、登录界面 busy/ok/error 状态与入场过渡（TUNING→ON AIR→停顿 300ms→退场→主界面） | 交互与布局符合设计记录；0 重叠 0 溢出；过渡时间线 hold≈734/exit≈1021/end≈1704ms；控制台无 pageerror |
| 开机/主题走查（v3.13.0） | 启动黑屏灯丝线→扫频→ON AIR→已登录进台面/未登录进登录页、reduced-motion；雨天台/深夜台切换场景皮肤；歌曲库列表/封面墙切换与刷新记忆；进度条拖动松手惯性；登录页与空状态黑胶意象 | 开机序列与退场按登录态正确；场景皮肤切换不破布局；封面墙 1440 下 6 列、默认列表；拖动无回跳；控制台 0 pageerror |
| 真实场景走查（v3.14.0） | 切雨天台：雨滴物理/模糊封面+bokeh/雨量三档/雨声首击后播放/静音/hidden/切歌 2s 过渡；切深夜台：Galaxy 星空/流星 8–15s/弯月/夜虫音量；切默认场景销毁并释放 WebGL；reduced-motion 与禁用 WebGL 降级 | 场景仅手动切换；首次手势前无音频；HUD 三档/持久化/音量联动；切走 2s 后 layer 为空；降级无报错；真机 60fps（低帧率自动 liteN） |
| 五台场景走查（v3.14.0 整合） | 通勤台：光束/光尘/漂移 bokeh/光带/车速三档（音量+音调）；燃动台：灯束/火星/音画节拍脉冲（≤±30% 亮度）/暂停回落/能量三档；专注台：Aurora/浮尘/呼吸光晕开关/氛围两档/3s 切歌；雨窗/星空；五台互切只有一个场景渲染、非雨窗切走 overlay 清空、雨窗单例隐藏复用且二进不黑屏；reduced-motion/无 WebGL 降级 | 三台 HUD 三/两档与持久化正确；燃动脉冲 alpha ≤0.39、无全屏频闪；切台准备 <1s/长任务受控；雨窗二次进入 <600ms 且动画继续；降级静态且不报错；控制台 0 pageerror；`npm run test:e2e:scenes` 8/8 |
| 天气 | `curl localhost:21370/api/weather` | 返回真实城市/天气/温度（如 `江苏 南京 晴 7°C`）；失败时 `available:false` 不伪造温度 |
| 播放 | GUI ▶ / ⏮ / 循环 / 随机 | 正常出声、可 skip/pause/previous/replay |
| 回归守卫 | 游客模式（跳过登录）切账号 | 数据不串扰；文档/死代码/密钥守卫通过 |

---

## 5. 文档同步规约（RETRO 步骤）

每个迭代完成时同步三处（延续项目传统）：

1. `docs/development/DEVELOPMENT.md` — 版本演进表加一行 + 详述加一节（改动表 + 数据流图）
2. `docs/product/REQUIREMENTS.md` — §0.1/§0.2 状态打勾，§0.3 移除已完成项
3. `docs/product/UPDATE-LOOP.md`（本文档）— Backlog 项标记 ✅ 或补充新发现项

---

## 6. 首轮迭代（Loop #1）建议

**主题：v3.6.0 — 蒸馏流派链路修复（P0-1 + P0-2 + P0-9 部分）**

- 改动：`genre-map.js`（import 顺序）、`loader.js`（补导出 artist_detail）、新增 `tests/genre-map.test.js` 最小用例
- 理由：P0-1/2 是"画像质量"的根因——当前所有非常见艺人的流派都是"其他"，直接拉低 LLM 推荐理由的具体性；改动面最小、验证手段现成（test-distill.mjs）
- 完成 → ⑥ RETRO → Loop #2 取 P0-3（song_url 降级链）→ Loop #3 取 P0-5（画像 UID 隔离）→ 以此类推直到 P0 清空

---

## 7. 迭代记录

| Loop | 版本 | 主题 | 完成项 | 验证 |
|------|------|------|--------|------|
| #1 | v3.6.0 | 流派补齐链路修复 | P0-1、P0-2、P0-9（genre-map 单测） | `npx vitest run` 6 passed；`test-distill.mjs` 通过 |
| #2 | v3.6.1 | 音质降级链与二维码登录修复 | P0-3、P0-4、P0-9（netease 单测 + vitest 串行配置） | `npx vitest run` 8 passed |
| #3 | v3.6.2 | GUI 语音对话（DeepSeek ASR + TTS） | 语音输入 🎤 + 回答语音播报 🔊 + 本地 TTS 链修复 | `/api/tts` 返回 `audio/wav`；`/api/asr` 识别文本；`node --check` 通过 |
| #4 | v3.7.0 | CLI 移除 + 推荐系统升级 + 数据正确性 | CLI 代码/依赖删除；P0-5/P0-6/P0-9/P0-10/P0-11；每日推荐 R-1；可变数量 R-2；播放全部/song_id 优先 R-3 | `npx vitest run` 12 passed；本地服务 NL count=6 返回 6 首；`daily_songs` 30 首；`messages` 落库 |
| #5 | v3.8.0 | 去蒸馏电台式推荐 + 同步机制重构 | R-4 电台会话+候选池替代蒸馏画像；R-5 启动恢复会话自动同步、单飞同步服务、sync_state 按 uid、历史来源清理、原子落盘、前端去重 | `npx vitest run` 15 passed；启动日志自动同步成功（3279 首、无蒸馏）；NL 电台模式返回候选歌曲并写入 radio_sessions |
| #5.1 | v3.8.3 | AI 推荐加速 | 天气缓存+后台刷新不阻塞；候选/对话上下文与 persona 输出长度精简；启动预热天气 | 实测 `/api/nl` 端到端 4.17s（优化前约 16.7s，其中天气阻塞 8s），`buildContextWindow` 8ms |
| #6 | v3.8.4 | 电台核心闭环 | 卡片♡直接喜欢、反馈加权候选、电台自动续播、语音换一批/播放喜欢 | 冒烟测试 `/api/likes/toggle`、`/api/radio/next` 通过 |
| #7 | v3.8.5 | Cookie 离线策略 + 今日推荐面板 | P0-8 verifyCookie 72h/online；歌曲库今日推荐标签 | `/api/user/info online=true`；`/api/daily` 面板数据可用 |
| #8 | v3.9.0 | GUI 增强 | 音量滑块、进度条 seek、播放队列面板、Aurora 登录背景 | 语法检查 + 测试通过 |
| #9 | v3.10.0 | 种子电台/灰歌兜底/备份 | `/api/similar` 相似歌曲、play 替代版本兜底、`/api/backup/export·import` + 顶栏按钮 | 冒烟测试 `/api/similar` 3 首、`/api/backup/export` 全表统计通过；vitest 15 passed |
| #10 | v3.10.1–v3.10.2 | 自动化浏览器回归测试 | 3 轮网页点击回归；修复 TTS 播报后音乐暂停（改 ducking）、刷新页面音频源丢失（restorePlayerFromQueue） | 修复后 Round 3 全回归通过；控制台 0 error/warn；截图证据见测试报告 |
| #11 | v3.10.3 | 测试体系 + 死代码清理 + 文档校正 | 单测补齐（29 用例）；可重复 E2E（20 用例，含静音/语音 ASR 点击、备份文件选择器、同步状态兜底）；删除 distiller/死代码/历史表；修正 REQUIREMENTS 旧描述并排期 | `npm run test:run` 33 passed；`npm run test:e2e` 20/20 通过；E2E 发现并修复语音“下一首”action 映射与暂停定时器竞态 |
| #12 | v3.10.4 | E2E 回归缺陷修复 | 语音“下一首”intent 映射为 action=skip；`clearPauseTimer()` 统一清理 400ms 延迟定时器，避免旧定时器竞态覆盖新播放/恢复指令 | E2E 全回归通过（随 #11 一并验证） |
| #13 | v3.10.5 | 安全加固（Code Review 修复） | 回环绑定 127.0.0.1；`/api/audio` 域名白名单（SSRF）+ 客户端中断取消上游读取；PowerShell 转义顺序（`escapePowerShellString`）；HTML/属性统一转义；备份导入事务化 + 部分备份不清库；mood_check 反馈自喂环（写侧不记 + 读侧排除 mood_adjust）；LLM 本地时间；plays 表退役 DROP + 守卫；preload.js 与 13 个死导出清理；`applyLoginSession`/`loginWithCookie` 去重；`intParam` NaN 防护；SSE 按需广播；nl 错误不回堆栈 | `npm run test:run` 41 passed；冒烟：仅 127.0.0.1 监听、内网 IP 403、白名单域名放行、非法 limit 正常 JSON |
| #14 | v3.11.0 | 流式输出 | `chatStream`（stream:true，请求级超时 120s）；`layer3-context/say-extractor.js` 增量解码器（任意切分一致/转义/代理对/字符串内 say 误触发自愈/闭合后去重）；callLLM 流式优先→整包兜底→rules 三级链，返回 `sayEmitted`；`nl-say` 增 stream/final 标志（向后兼容）；前端流式气泡复用 + TTS 仅 final 触发 | `npm run test:run` 58 passed（新增 say-extractor 11 + 流式契约 6）；node --check 全过；启动冒烟兜底链路正常；真机首句 <1.5s 待有 key 环境确认 |
| #15 | v3.11.1 | 场景/心情模板 + 探索度控制 | 新增 `scene-presets.js`（6 场景 + 0/30/60/100 档位 + 归一化回退 + 配额/指令映射）；radio_sessions 加 scene/explore 列（自动迁移+备份同步）；buildRadioContext 按探索度调候选池配额；context.js 注入场景/探索度指令；`/api/nl`·`/api/radio/next` 全链路透传并持久化；输入栏两下拉（localStorage 记忆）+ 三发送路径携带 | `npm run test:run` 67 passed（新增 scene-presets 6 + 探索度配额/持久化/备份列/透传 4）；node --check 全过；冒烟：旧库自动加列 + 带 scene/explore 的 `/api/nl` 兜底正常 |
| #16 | v3.11.2 | 电台历史统计可视化 | 新增 `radio-stats.js` 纯模块（曲库/推荐历史/喜爱/反馈计数/Top艺人/每日推荐新鲜度，全只读即时 SQL）；`/api/radio/stats` 端点（未登录 401）；顶栏 📊 统计面板（与队列面板互斥，sync-done 联动刷新）；cleanup-guards 增「无蒸馏引用 + 无写入语句」守卫 | `npm run test:run` 72 passed（新增 radio-stats 口径一致 4 + 蒸馏守卫 1）；node --check 全过；冒烟 401 拦截与面板上线确认 |
| #17 | v3.11.0–v3.11.2 | E2E v3 专项套件 + 缺陷修复 | 新增 `run-e2e.mjs --mode=v3`（假登录通道 DEEPAUDIO_E2E_FAKE_LOGIN + 确定性种子数据，9 用例：会话恢复/统计口径与互斥/下拉持久化/NL 兜底单播报/透传落库/越界回退/流式气泡/sync 联动/控制台零错误）；发现并修复：① 面板硬编码 top 遮挡队列徽标（改为动态对齐 tab-nav 下沿 + 队列徽标点击互斥补齐）② 无 Key 环境 TTS 每次播报发必败请求（/api/tts 返回 501 + 前端会话内记住改浏览器合成） | `npm run test:e2e:v3` 9/9 通过；`npm run test:run` 72 passed 回归全绿 |
| #18 | v3.11.3 | 讲解增强 + 歌名点播识别 | persona say 按输入类型分级（提问/闲聊完整讲解 200~400 字流式上屏，点歌 1~3 句衔接）；新增 playNow 字段（用户提到具体歌名自动点播：候选池优先 → 搜索兜底）；parser playNow 三态 + JSON 截断修复安全网（say 流式提取 + 平衡括号抢救 play/playNow，截断不丢已生成内容）；maxTokens 3072→4096；真机发现长讲解致 JSON 截断全丢 → 安全网兜住 | `npm run test:run` 81 passed（parser playNow 4 + 截断修复 3 + persona 守卫 1）；node --check 全过；D:\DeepAudio 真机验证 ✓：提问「葡萄成熟时讲什么故事」→ playNow 自动点播（陈奕迅·葡萄成熟时，搜索兜底）+ say 265 字完整讲解 + 相关推荐 3 首（26s 流式上屏） |
| #19 | v3.11.4 | 体验补课 | sayLen 三档（brief/standard/detailed）全链路透传 + localStorage 记忆；流式 TTS 句子队列 worker 串行朗读 + `/api/tts` 501 会话记忆（`_ttsServerUnavailable`）+ ducking；playNow 播放中确认流（确认条可点击 / 语音「确认切换」2 分钟 TTL） | 单测 81 passed；v3 E2E 9/9、full E2E 20/20 回归通过 |
| #20 | v3.12.0 | 电台界面大改版（electro/renderer） | 文档分类整理 + 开发者文档补齐；落地 v2「触感模拟 Hi-Fi 电台台面 × 节目手记」：双栏始终同时展示、ON AIR 三态、旋钮/机械开关/静音、场景频道浮层、顶栏胶囊统一；示波器→LRC 歌词屏（流式/台阶/族群共享引擎、单键「词幕」契约、点击/拖拽 seek、credit/间奏/reduced-motion）；进度拖动、上一首、单曲循环、随机播放（推荐批次优先）；后端 `GET /api/lyric` + `getLyric` 缓存、`player.previous/replay` | `npm run test:run` 81/81、`test:e2e:v3` 9/9、`test:e2e` 20/20；手动 Puppeteer 走查通过；**新增界面/歌词引擎自动化测试未补齐（列入 v3.12.x）** |
| #21 | v3.12.1 | 左侧台面收起/展开（ZCode 式切换面板） | 顶栏 `#btn-toggle-console`（侧栏图标 + 悬浮提示 `切换面板 Ctrl+Alt+B`）；点击/`Ctrl+Alt+B` 切换 `#app.console-collapsed`；`da_console_collapsed` 持久化；收起时手记占满整行、关闭菜单、450ms hover guard 防误触频道浮层；`jumpToSection('console')` 先展开再定位；同步 `aria-expanded`/`aria-label` | 手动 Puppeteer：1440/1280/1100/1020 无溢出；展开→收起→刷新保持→快捷键展开→跳转展开全通过；控制台 0 error；`test:run` 81/81、`test:e2e:v3` 9/9、`test:e2e` 20/20 回归通过 |
| #22 | v3.12.2 | 天气定位修复 + 顶栏响应式修复 | `weather.js` 改用 `fetch`：ip-api（中文省市+经纬度）+ myip.ipip.net（省市）+ ipwho.is 兜底；Open-Meteo 当前天气（WMO 码转中文）；wttr.in 最后兜底；失败返回 `available:false`/`temperature:null` 不再伪造 22°C；新增 `weatherCodeToZh`/`isWeatherUsable`；`scheduler.js`/`context.js` 仅输出可用天气。`style.css` 新增顶栏响应式：≥1440 单行（搜索 160）/1340–1439 紧凑单行/≤1339 两行（不隐藏入口）/收起态 1021–1439 单行 | `/api/weather` 实测 `江苏 南京 晴 7°C`；顶栏 1440/1439/1366/1340/1339/1280/1260/1200/1150/1101/1100/1060/1024/1020 扫描全部 0 重叠/0 溢出，收起态 1280/1200/1100/1024 单行无重叠；`test:run` 81/81、`test:e2e:v3` 9/9、`test:e2e` 20/20 全绿 |
| #23 | v3.12.3 | 登录界面重做 + 登录成功入场动画 | `#login-overlay` 重做为双栏电台机壳：左侧格栅 + 橙色 Logo + 石板显示窗（READY/FM 88.0/TUNE IN/刻度指针），右侧三步引导 + 状态条 LED（idle/busy/ok/error）+ 机械 START 键 + 文字跳过链接；去 emoji、保留原 ids/轮询/取消流程；`runLoginEnterTransition()` 统一轮询成功/SSE `login-done`（防重入）：TUNING 扫频/扫描线 → ON AIR（LED 绿）→ 静止停顿 300ms → 机壳放大模糊淡出 + 台面/手记分层滑入；reduced-motion 压缩；CDP screencast + ffmpeg 产出演示视频 | 模拟登录状态流转与过渡时间线（hold≈734ms / exit≈1021ms / end≈1704ms）通过；`node --check renderer.js`；演示视频 1440×900 / 30fps / 6.5s（`docs/screenshots/login-enter-transition.mp4`）；`test:run` 81/81、`test:e2e:v3` 9/9、`test:e2e` 20/20（首次 18/20 为已知 TTS idle 偶发超时，重跑 20/20）；新增自动化测试待补 |
| #24 | v3.12.4 | 测试补课 + 已知小问题修复 | 拆出 `electron/renderer/lyric-engine.js`（ESM + 浏览器全局，main.js 路由）并新增 7 用例单测；新增 weather 5 用例单测（mock fetch）；v3 E2E 扩至 16 用例（词幕/V3-11 循环随机静音/V3-12 频道浮层/V3-13 面板收起/V3-14 顶栏 1440–1024 六档/V3-15 登录过渡 mock/V3-16 错误检查）；修复 `isWeatherUsable(null)`（Number(null)=0 误判）、`speakWithBrowser` 看门狗（修复 TTS idle 卡死根因）、`lyricFrame` 隐藏/暂停跳过 | 单测 `npm run test:run` 16 文件/93 用例全绿；`test:e2e:v3` 16/16；`test:e2e` 20/20 首跑通过；`node --check` 通过；剩余缺口：歌词 DOM 拖拽/真实切歌/真实扫码/CSS 截图基线 |
| #25 | v3.13.0 | 启动开机动画 + 阳光唱片聆听室主题 | 新增 `boot.js` + `#boot-overlay`（`/boot.js` 路由）：黑屏灯丝线→显示窗点亮→SIGNAL SCAN 88→108→LOCKING→ON AIR（分段遥测刻度）→按登录态退场（已登录进台面/未登录进登录机壳），5s 兜底 + reduced-motion；主题层（Quietpress × Vinyl）：天空蓝/苔藓绿/黑胶 token、登录页逆光太阳+黑胶+苔藓、`#console-vinyl` 旋转唱盘、空状态黑胶、鼠标环境顶光 `--sun-x/--sun-y`；`syncSceneUI()` 写 `body.dataset.scene`，rainy/midnight Murmur 蓝调玻璃皮肤；`#btn-songs-view` 列表/Spindle 封面墙（确定性 CSS 封面 + `da_songs_view`）；Vinyl Scrub 黑胶进度手柄 + 190ms 惯性；MotionSites 调研文档 | 单测 94/94（新增 v3.13.0 文档/启动守卫）、`test:e2e:v3` 16/16（V3-12 增 `body.dataset.scene` 断言）、`test:e2e` 20/20；E2E 增 `waitAppBootDone`；截图 `v313-*.png` / `boot-*.png`，视频 `boot-sequence-preview.mp4`；`node --check` 通过；剩余缺口：开机动画/封面墙/皮肤/惯性未入自动断言 |
| #26 | v3.14.0 | Murmur 真实雨窗 / 星空场景系统 | 新增 `scene-renderer.js` + `#scene-stage`：手动切换触发的双层 1.7s 交叉过渡、模块动态 import 懒加载、切走 1.88s 销毁并 `WEBGL_lose_context` 释放、加载竞态保护、DPR≤1.5、hidden 暂停、FPS<45 自动降密（liteN）、reduced-motion/无 WebGL 降级；`scenes/rain-scene.js`：`raindrop-fx@^1.0.8` WebGL2 雨滴 + 封面模糊远景（blur≥30px/brightness .58/压暗/主色 soft-light/bokeh）+ 三档雨量 `#rain-intensity`（`da_rain_intensity`）+ 20–40s 微闪电 + `.glass-bead`；`scenes/midnight-scene.js` + `galaxy-shader.js`：React Bits Galaxy shader vanilla WebGL2 移植（安静参数 + 鼠标斥力）+ 流星 8–15s/215°（`meteor-overlay`）+ 弯月 8s 呼吸 + 地平线雾光；环境音 `audio/{rain,night}-loop.wav`（12s 合成循环，首击前不播、1.7s crossfade、雨量/静音/hidden 联动）；`/api/cover?song_id=` 代理缓存 + canvas 取色 `--scene-accent*`（深夜降饱和）+ 切歌 2s 分步重载背景（单 RaindropFX 实例规避 zogra 全局上下文花屏）；`scenes.css` 冷调玻璃面板/雨量 HUD；文档 `MURMUR-SCENES-v3.14.md` | 单测 95/95（新增 v3.14.0 场景守卫）；`test:e2e:v3` 16/16、`test:e2e` 20/20；独立 Puppeteer 检查：真实播放→封面→切歌、DPR2 canvas 2160×1350、雨量/静音/隐藏/快速切、销毁清空、reduced-motion 与 `--disable-webgl` 降级、流星可见；截图 `v314-scene-comparison.png` 等；剩余缺口：场景未入常驻 E2E、闪电节奏/真机 60fps 待实机确认、大面板 blur 2/5px 偏差 |
| #27 | v3.15.0 | 五台场景补齐（通勤/燃动/专注） | `scenes/commute-scene.js`：Light Rays vanilla WebGL2（右上暖金、34s 轻摆、overlay 在 UI 之上）+ 光束遮罩光尘 78 + 暖滤镜封面远景 + 8 组 CSS bokeh 右→左漂移 + 光带 15–30s/360ms/≤.24 + `#commute-speed` 三档（漂移 34/22/14s、光带频率、ambient 0.08/0.11/0.14 与 rate .92/1/1.08）+ 晨间浅玻璃 `rgba(235,242,248,.6)+blur(20px)`；`scenes/workout-scene.js`：红/橙舞台灯束 WebGL2 + 火星 overlay ≤96 + AnalyserNode 20–150Hz（attack 80ms/release 400ms + 速率限幅 ≤2Hz/±30%）驱动灯束/描边/火星 + 暂停回落 + `#workout-energy` 三档 + 碳黑玻璃 + ambient .06；`scenes/study-scene.js`：Aurora vanilla WebGL2（snoise 3 层、顶部 1/3、speed<.3）+ 浮尘 ≤22（无 hover）+ blur40/saturate.3 深青远景（切歌 3s）+ 6s 呼吸光晕（可选关）+ `#study-atmosphere` 两档 + 深青玻璃 + ambient .04；`scene-renderer.js` 五台 SCENE_KEYS/三 HUD/`getParams+setParam`/五路 ambient/封面主色调制/deactivate 即时暂停单实例渲染；`renderer.js` 暴露 `window.DeepAudioAudio`；`console-ui.js` 频率 88.1/101.7；三台环境音 loop；文档 `MURMUR-SCENES-v3.15.md` | 单测 96/96（新增 v3.15.0 守卫）；v3 E2E 16/16、full E2E 20/20；独立 Puppeteer：三台 WebGL/模式、单实例与清理、车速/能量/氛围/呼吸光晕持久化、燃动脉冲 alpha ≤0.372（上限 .39）、ambient .06/.04、reduced-motion/`--disable-webgl` 三台降级、0 pageerror；三张截图 + 五宫格 `v315-five-scenes-comparison.png`；**无新增 npm 依赖**；剩余缺口：常驻 E2E、真机 60fps/节拍/极光/光带观感 |
| #28 | v3.14.0（整合发布） | 电台场景皮肤系统加入并优化（切台性能 + 雨窗单例修复 + scenes E2E） | 背景合成 ≤560px（雨/通勤/燃动/专注）；各场景 WebGL 延迟到首帧后初始化 + 空闲预加载模块/raindrop 脚本；雨窗 CSS 0.85× + 首帧 3 帧后 0.9s 淡入；Galaxy 0.6× + PALETTE 4 色预置星色；Aurora 0.45×；光束 0.75×；三台 2D 粒子改预渲染精灵缓存；五台大面板移除 backdrop-filter（小 HUD 保留 20px）；通勤 bokeh 移入光束 shader、移除 screen 混合；修复 raindrop-fx/zogra 二次实例黑屏 → `PERSISTENT_KEYS=['rainy']` 唯一常驻实例 + 自建 rAF 调 `fx.update()`（切走暂停隐藏、切回 14ms 恢复动画）；新增 `runSceneFlow` S-01~S-08 常驻 scenes E2E（环境音门控、五台/HUD/内部分辨率/清理/雨窗二进不黑屏、HUD 持久化、切台顺滑度与 10 次快速切台、封面取色与封面墙、reduced-motion 0 次 GL/无 WebGL、开机动画四阶段、零错误）；新增性能/测试守卫 | 单测 **16 文件/97 用例**全绿；`test:e2e:v3` **16/16**；`test:e2e:scenes` **8/8**；`test:e2e` **20/20**；GT 610 无头实测切台准备 8–106ms、切换窗口长任务 ≤320ms、最大帧间隔 ≤217ms、雨窗二次进入 14ms；截图 `docs/screenshots/v3140-*.png`；文档 `SCENE-PERF-TESTS-v3.14.md` 与交接 `HANDOFF-2026-12-25-v3.14.0.md` |

**下一迭代排期**（对应 REQUIREMENTS §0.3）：

- **v3.12.x 补课**：✅ 已完成主体（v3.12.4：歌词/天气单测、词幕/播放/频道/面板/顶栏/登录过渡 E2E）；剩余可补：歌词 DOM 渲染/拖拽 seek、真实 ended 切歌路径、真实扫码登录、CSS 截图基线。
- **v3.13.0**：✅ 启动开机动画 + 阳光聆听室主题 / Murmur 场景皮肤 / Spindle 封面墙 / Vinyl Scrub / Spotlight 环境光已落地；剩余可补：开机动画/封面墙/皮肤/惯性的自动化断言与截图基线。
- **v3.14.0**：✅ Murmur 真实场景系统（雨窗/星空/流星/环境音/封面联动/降级）已落地；剩余可补：场景常驻 E2E、闪电节奏与真机 60fps 实测。
- **v3.15.0**：✅ 五台场景补齐（通勤台晨光车窗 / 燃动台霓虹脉冲现场 / 专注台深流自习室）；无新增 npm 依赖；剩余可补：五台场景常驻 E2E、真机节拍/极光/光带观感确认。
- **后续任务池**（用户 2026-12-24 指定）：~~启动动画~~（v3.13.0 已完成）→ **悬浮窗小界面（建议下一任务）** → ~~网易云登录界面改版~~（v3.12.3 已完成主体）→ 移动端适配（详见 `docs/handoffs/HANDOFF-2026-12-25-v3.14.0.md` §5）。
- ~~**v4.0.0（2027-01-15）**：QQ 音乐等外部备选音源 Provider + 跨设备云同步~~（❌ 2026-12-24 用户决定取消，后续任务待定）

> 工程保障：已新增 `.github/workflows/ci.yml`（push/PR 自动跑单测；`workflow_dispatch` 可选 E2E，需配置 `DEEPSEEK_SECRETS_JSON` 与 `E2E_STATE_DB_B64` secrets，并上传 E2E 截图）。
