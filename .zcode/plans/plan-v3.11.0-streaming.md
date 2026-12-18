# v3.11.0 流式输出 — 实现计划

## 问题

NL 链路是整包模式：`brainChat` 等完整 JSON 返回后才一次性推 `nl-say`（DJ 播报）+ `nl-decision`（卡片）。DeepSeek 生成 3~9 首推荐 + 赏析通常 10~30s，用户在聊天区只看到「AI 正在理解...」干等，首句播报要 20s+ 才可见。

**目标（REQUIREMENTS §0.3 验收）**：首句 DJ 播报 <1.5s 可见；解析/流式失败自动回退整包模式；既有卡片/播放链路不回归。

## 方案

**流式优先 + 双重兜底**：`callLLM` 增加流式路径（`stream:true`），传输层（client.js）只做增量转发；say 字段的**增量解码**抽成纯模块（状态机，处理任意 chunk 切分/转义/代理对），单测覆盖。流式失败 → 回退现有整包 `chat()`（自带 3 次重试）→ 再失败走 rules 兜底（现状不变）。

事件协议（向后兼容）：`nl-say` payload 增加 `stream/final` 标志。
- 流式中：`{ say: <累计文本>, stream: true, final: false }`（多次）
- 收尾：`{ say: <完整文本>, stream: true, final: true }`（一次，修正与最终 JSON 一致）
- 非流式/兜底：payload 不带标志，前端行为与现状完全一致
- TTS 只在 `final`/整包时触发（避免逐 delta 朗读）

## 修改文件

| # | 文件 | 改动 |
|---|------|------|
| 1 | `layer3-context/say-extractor.js`（**新增**） | `createSayStreamParser()`：状态机 seek(`"say"` 键，跳过其他字符串内部)→colon→open→collect(转义/`\uXXXX`/UTF-16 代理对安全截断)；`push(delta)→累计文本|null`，`end()→最终文本` |
| 2 | `layer1-external/brain/client.js` | 新增 `chatStream(messages, opts, onRawDelta)`：OpenAI SDK `stream:true` for-await 聚合原始 delta，返回完整 raw；`{ timeout: 120_000 }` 防长生成被 30s 客户端超时截断 |
| 3 | `layer2-local-brain/deepseek.js` | `callLLM({...,onSay})`：流式优先（extractor 解码→`onSay(partial,{stream,final:false})`）→ `parseDecision` → `onSay(say,{stream,final:true})`；返回值增加 `sayEmitted`；流式抛错→落回整包 `chat()`（partialEmitted 时补发 final 修正）；rules 兜底不带标志 |
| 4 | `layer2-local-brain/nl-handler.js` | 透传 `options.onSay` 给 callLLM；`!sayEmitted` 才推整包 say（防重复气泡） |
| 5 | `electron/main.js` | `/api/nl`、`/api/radio/next` 的 `onSay(say, meta)` 回调把 `stream/final` 塞进 SSE payload |
| 6 | `layer2-local-brain/radio-continue.js` | `onSay(say, meta)` 透传（第二参数，向后兼容） |
| 7 | `electron/renderer/renderer.js` | `addChat` 返回 `.msg-text` 元素；新增 `_streamSayTextEl` 气泡复用：stream→upsert 累计文本（textContent 天然转义）；final/整包→定稿 + `speakReply` 仅在此触发；断线/清屏用 `isConnected` 守卫 |
| 8 | `tests/say-extractor.test.js`（**新增**） | 整包/逐字符切分/随机切分结果一致；转义(`\n \"` 中文`\uXXXX`)；emoji 代理对无半截输出；字符串内部出现 `say` 字样不误触发；无 say 键→空 |
| 9 | `tests/deepseek-stream.test.js`（**新增**） | vi.mock client/weather：① 流式成功（deltas+final+决策）② 流式未出字即挂→整包兜底 ③ 流式中途挂（已出 partial）→整包修正 + final ④ nl-handler 契约：sayEmitted 时不重复 onSay |

## 不做的事

- 不改 `parseDecision`（整包解析复用）；不改播放/卡片链路；不改 radio_sessions 落库；不引依赖。

## 验证清单（④ VERIFY）

1. `npm run test:run` 全绿（原 41 + 新增 ~13）
2. `node --check` 全部改动文件
3. 启动冒烟：服务可起、`/api/status` 正常（无 API key 环境走 rules 兜底，前端行为与现状一致即回归通过）
4. 真机（用户侧）：有 key 环境输入「来点 emo」观察首句 <1.5s、卡片正常、语音播报一次

## 回填（⑥ RETRO）

`DEVELOPMENT.md` 增加 v3.11.0 详述；`REQUIREMENTS.md` §0.3 v3.11.0 标记已完成；`UPDATE-LOOP.md` 迭代记录 #N。
