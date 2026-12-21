# E2E v3 套件 — v3.11.0/v3.11.1/v3.11.2 浏览器回归（QA 任务）

## 背景

现有 `run-e2e.mjs` full 套件（20 用例）依赖：已登录网易云的真实 `state.db` + 可用的 DeepSeek key。本开发机两者皆无，无法直接回归三个新版本。full 套件保持不动（CI/真机仍用），新增 **`--mode=v3` 专用套件**：假登录 + 种子数据，零外部依赖。

## 方案

- **假登录通道**：`cookie-store.verifyCookie` 在 `DEEPAUDIO_E2E_FAKE_LOGIN=1` 时跳过在线校验直接视为有效（仅测试环境变量生效，生产行为不变）；启动自动同步会失败但不影响 UI 断言（消息为 info 级）
- **种子数据**：服务启动前以 state.js `initDB()` 种入 prefs（假 cookie/user/校验记录）+ 10 首 liked 歌（3 艺人）+ 2 喜欢 + 4 反馈（含 track_end/mood_adjust 各 1）+ radio_sessions（played 5 首/批次 2/scene=midnight/explore=60）+ 每日推荐 3 歌 1 单
- **用例**（`runV3Flow`，V3-01～V3-09）：
  - V3-01 启动恢复假登录会话（欢迎语 + 缓存计数 + 📊 可见）
  - V3-02 v3.11.2 统计面板：数值与种子 DB 口径一致 + 与队列面板互斥
  - V3-03 v3.11.1 场景/探索度下拉：存在、localStorage 记忆、刷新恢复
  - V3-04 v3.11.0 NL 兜底链路：DJ 播报**仅 +1 条**（无重复）+ 卡片结构完整
  - V3-05 v3.11.1 透传落库：NL 后 `/api/radio/stats` 的 scene/explore 与下拉一致
  - V3-06 v3.11.1 越界回退：API 直发 scene=hack/explore=999 → stats 回 default/100
  - V3-07 v3.11.0 流式气泡：`upsertStreamSay` 累计复用同一气泡 + `nl-say` final 定稿并清流式态
  - V3-08 v3.11.2 sync-done 联动：面板打开时同步完成事件触发刷新（广播事件模拟）
  - V3-09 控制台 0 error
- **改动文件**：`cookie-store.js`（E2E 通道）、`renderer.js`（队列徽标点击关闭统计面板——互斥补齐）、`run-e2e.mjs`（mode 分支 + 种子 + V3 套件）、`package.json`（`test:e2e:v3`）

## 验证

1. `npm run test:e2e:v3` 全绿（含发现的缺陷修复后重跑）
2. `npm run test:run` 单测回归 72 全绿
3. full 套件不在本机条件内，交由真机/CI（说明留档）
