# v3.11.1 场景/心情模板 + 探索度控制 — 实现计划

## 问题（REQUIREMENTS §0.3）

推荐只有「数量」一个可控维度：用户无法声明场景/心情（通勤/深夜/雨天/运动/学习），也无法控制推荐的保守/激进程度（只想听熟悉的 vs 大胆探索新音乐）。LLM 只能靠输入文字碰运气。

**验收（§0.3）**：模板与探索度改变候选构成与推荐结果；参数越界安全回退；单测 + E2E 覆盖。

## 方案

纯模块 `scene-presets.js` 承载场景表与探索度档位（可单测）；探索度映射到候选池构成（liked/daily 抽样配额），场景/探索度以指令注入 prompt；参数沿 `/api/nl` → `handleNaturalLanguage` → `callLLM` → `buildContextWindow` → `buildRadioContext` 全链路透传并持久化到 `radio_sessions`（新列 `scene`/`explore`，迁移 + 备份同步）。前端输入栏加两个下拉，localStorage 记忆，三个发送路径（手动 /api/nl、语音换一批、电台自动续播）都携带。

## 修改文件

| # | 文件 | 改动 |
|---|------|------|
| 1 | `layer3-context/scene-presets.js`（**新增**） | `SCENES`（default/commute/midnight/rainy/workout/study，含中文 label + prompt）、`EXPLORE_LEVELS=[0,30,60,100]`、`normalizeScene`（非法→default）、`normalizeExplore`（非法→30，合法值就近吸附到档位）、`explorePoolLimits(e)`（liked/daily 抽样配额：0→24/24，30→20/20，60→14/18，100→8/15）、`exploreInstruction(e)`（LLM 指令文案） |
| 2 | `layer2-local-brain/state.js` | `radio_sessions` SCHEMA 加 `scene TEXT, explore INTEGER`；`migrateRadioSessionSceneExplore()` PRAGMA 检查 + ALTER TABLE（旧库升级） |
| 3 | `layer2-local-brain/radio-session.js` | `buildRadioContext(uid, {batchSize, scene, explore})`：normalize 后按 `explorePoolLimits` 调整 likedSample/daily 配额，context 带 `scene/explore/lastScene`；`getRadioSession` 改 `SELECT *` 读新列（容错旧库）；`recordRadioTurn` 持久化 scene/explore |
| 4 | `layer2-local-brain/backup.js` | radio_sessions 导出/导入含 scene/explore 列（旧备份无该字段安全映射 ''/null） |
| 5 | `layer2-local-brain/context.js` | `buildUserSlot` 注入「本次场景/心情」+「探索度指令」（`SCENES`/`exploreInstruction`）；电台状态行带上次场景 |
| 6 | `layer2-local-brain/deepseek.js` | `callLLM({..., scene, explore})` → `buildContextWindow({ scene, explore })` |
| 7 | `layer2-local-brain/nl-handler.js` | 透传 `options.scene/explore` 给 callLLM 与 `recordRadioTurn` |
| 8 | `electron/main.js` | `/api/nl` 与 `/api/radio/next` 透传 body.scene/body.explore |
| 9 | `layer2-local-brain/radio-continue.js` | requestRadioNext 透传 body.scene/explore |
| 10 | `electron/renderer/index.html` | 输入栏 `#scene-select`（6 场景）+ `#explore-select`（0/30/60/100），样式复用 `.rec-count-select` |
| 11 | `electron/renderer/renderer.js` | `currentSceneExplore()` 读下拉（localStorage 记忆 da_scene/da_explore）；三个发送路径（handleSend / requestBatchFromIntent / maybeAutoContinueRadio）携带参数；初始化恢复选择 |
| 12 | `tests/scene-presets.test.js`（**新增**） | normalizeScene 越界回退 / normalizeExplore 吸附与默认 / 配额映射边界 |
| 13 | `tests/radio-session.test.js` | 测试 SCHEMA 加新列；新增探索度配额差异用例 + scene/explore 持久化用例 |
| 14 | `tests/backup.test.js` | radio_sessions 含 scene/explore 的导出/导入断言 |

## 不做的事

- 不做自定义模板输入框（REQUIREMENTS 的「自定义」= default 档 + 自由文字输入，本就支持）
- 不动流式链路 / 播放链路 / 蒸馏（无回归面）
- E2E：`run-e2e.mjs` 本机跑需 Chrome + 登录态，交由用户侧/CI 手动触发（单元测试覆盖参数解析与配额逻辑）

## 验证清单（④ VERIFY）

1. `npm run test:run` 全绿（58 + 新增 ~10）
2. `node --check` 全部改动文件
3. 启动冒烟：无 key 环境 `/api/nl` 带 scene/explore 走 rules 兜底不报错；旧 state.db 启动迁移自动加列
4. 文档回填：REQUIREMENTS §0.3 标完成 + 头部；DEVELOPMENT 1.1 详述 + 总览行；UPDATE-LOOP #15 + 排期更新
