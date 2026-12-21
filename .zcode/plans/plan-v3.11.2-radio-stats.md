# v3.11.2 电台历史统计可视化 — 实现计划

## 问题（REQUIREMENTS §0.3）

用户看不到电台积累了什么：推荐过多少首、喜欢/跳过多少、曲库构成、每日推荐新鲜度——这些都在 DB 里但没有出口。旧 `/api/taste` 只剩 4 个零散计数且标 deprecated。

**验收（§0.3）**：面板展示真实计数且与 DB 口径一致；无蒸馏代码回归。

## 方案

统计逻辑抽纯模块 `radio-stats.js`（单测口径一致），`/api/radio/stats` 薄端点暴露；前端顶栏加 📊 按钮弹出统计面板（复用 queue-panel 的定位/样式模式，与队列面板互斥显示）。**全部即时 SQL/JSON 解析，零蒸馏**（守卫测试断言无蒸馏引用）。

## 修改文件

| # | 文件 | 改动 |
|---|------|------|
| 1 | `layer2-local-brain/radio-stats.js`（**新增**） | `getRadioStats(db, uid)`：`cachedSongs`（ncm_songs liked 计数）、`recommended`（played_json 去重计数 / lastBatch / style / scene+label / explore / updatedAt）、`likes`（local_likes 计数 + 最近 5 条）、`feedback`（skip/dislike/like 计数，排除 track_end/mood_adjust）、`topArtists`（ncm_songs liked GROUP BY artist LIMIT 10）、`daily`（歌曲/歌单计数 + 24h 新鲜度） |
| 2 | `electron/main.js` | `GET /api/radio/stats`：未登录 401，否则返回 `{ success, stats }` |
| 3 | `electron/renderer/index.html` | 顶栏 `#btn-stats` 📊（登录可见）；`#stats-panel` 面板骨架（仿 queue-panel） |
| 4 | `electron/renderer/style.css` | `.stats-panel` 定位/样式（复用变量），`.stats-row/.stats-grid/.stats-chip` 等内容样式 |
| 5 | `electron/renderer/renderer.js` | `setLoggedIn/setLoggedOut` 控制 📊 显隐；`refreshStatsPanel()` fetch+渲染；按钮切换（与队列面板互斥）；`sync-done` 时面板可见则刷新 |
| 6 | `tests/radio-stats.test.js`（**新增**） | 仿 radio-session 测试模式：seed DB 后断言各计数与 SQL 直查口径一致、topArtists 排序、daily 新鲜度、空 uid → null |
| 7 | `tests/cleanup-guards.test.js` | 新增守卫：radio-stats.js 不含 taste_profile/genre_cache/distill 蒸馏引用（验收"无蒸馏回归"） |

## 不做的事

- 不做图表库/Canvas（面板用数字 + chips 即可，符合现有轻量风格）
- 不恢复任何蒸馏表/后台任务；`/api/taste` 保留原样（deprecated 兼容）
- E2E 用例扩充交由 CI 手动触发（面板渲染逻辑简单，单测覆盖统计口径）

## 验证清单（④ VERIFY）

1. `npm run test:run` 全绿（67 + 新增 ~5）
2. `node --check` 全部改动文件
3. 启动冒烟：登录态下 `/api/radio/stats` 返回与 SQL 直查一致的计数
4. 文档回填：REQUIREMENTS §0.3 标完成 + 头部；DEVELOPMENT 1.1 详述 + 总览行；UPDATE-LOOP #16 + 排期更新；README 版本/特性
