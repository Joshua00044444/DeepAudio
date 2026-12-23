# v3.11.3 讲解增强 + 歌名点播识别 — 实现计划

## 问题（真机反馈）

1. 电台式回答太简短：persona.md 硬性要求 say「1-2 句，不超过 100 字」，用户问「葡萄成熟时讲的是什么故事」只得到一两句——讲解类对话应说透，且流式机制已就绪，长回答正好发挥流式价值
2. 歌名点播识别缺失：消息里提到具体歌名（葡萄成熟时）时，AI 只推荐同类的歌，不会把这首歌播出来

## 方案

- **persona.md**：say 长度按输入类型分级——提问/闲聊/求讲解 → 完整讲解（4~10 句，200~400 字，讲透为止）；明确点歌/换一批 → 1~3 句衔接（保留电台感）。新增 `playNow` 字段：用户提到具体歌名并有意听它时给出（优先候选池真实 id；没有则 song_id 留空 + 准确 title/artist，前端搜索兜底）
- **deepseek.js**：countHint 注入 say 长度分级要求；count≤3 的 maxTokens 3072→4096（容纳长讲解）
- **parser.js**：DecisionSchema 增加 `playNow`（SongSchema nullable），Zod 失败分支兜底归一化，返回值携带
- **main.js / radio-continue.js**：`/api/nl` 与 `/api/radio/next` 的 decision 映射携带 playNow；nl-decision SSE 同步携带
- **renderer.js**：nl-decision 收到 playNow（有 song_id 或 title）→ 自动点播（playOneTrack，搜索兜底）+ 聊天提示「▶ 为你点播」
- **守卫**：cleanup-guards 断言 persona 不再含「不超过 100 字」且包含 playNow 说明
- **测试**：parser playNow 三态（正常/缺失→null/容错分支）；deepseek-stream mock 不受影响（无 playNow → null）

## 验证

1. 单测全绿（73+新增）；node --check
2. 重启 D:\DeepAudio 服务（当前运行的是旧代码），真机发「你觉得葡萄成熟时这首歌讲的是什么样的故事」：流式长讲解 + 自动点播葡萄成熟时 + 关联推荐
