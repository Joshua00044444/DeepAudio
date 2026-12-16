# DeepAudio CLI 界面开发与迭代计划

> ⚠️ **归档说明（v3.7.0，2026-12-16）**：CLI 版本开发已暂停，`bin/`、`layer4-cli/`、CLI 专用 router 及相关依赖已删除，本文档仅保留作历史参考。

> 版本: v1.0  
> 日期: 2026-07-03  
> 文档状态: **已归档（规划中）**  
> 对应需求文档: `REQUIREMENTS.md`  
> 对应开发文档: `DEVELOPMENT.md`

---

## 0. 文档目的

基于 GUI 界面（`electron/renderer/renderer.js`）已有功能与架构，全面评估 CLI 界面（`layer4-cli/`）开发状态，识别功能缺口，制定后续开发计划，确保 CLI 与 GUI 功能完整性和用户体验一致。

---

## 1. 现状评估

### 1.1 CLI 已实现功能

| 命令 | 功能 | 对应 GUI 特性 |
|------|------|--------------|
| `play <关键词>` | 搜索并播放第 1 条结果 | GUI 搜索栏 |
| `skip` | 跳过当前歌曲 | GUI 下一首按钮 |
| `like` | 标记喜欢（feedback(1)，单向） | GUI 红心按钮（toggle） |
| `dislike` | 不喜欢并跳过 | GUI 不喜欢按钮 |
| `pause` / `resume` | 暂停 / 继续 | GUI 播放/暂停按钮 |
| `status` | 播放器状态 | GUI Now Playing |
| `taste [detail]` | 蒸馏画像 | GUI SSE 蒸馏提示 |
| `history [N]` | 播放记录 | GUI 历史 Tab（v3.3 已移除） |
| `ncm:login` | 网易云登录（4 种方式） | GUI Puppeteer 网页登录 |
| `ncm:sync` | 智能同步 + 蒸馏 | GUI 同步按钮 |
| `ncm:search <关键词>` | 搜索 15 条含 song_id | GUI 搜索下拉 |
| `ncm:play <song_id>` | 按 ID 播放 | GUI 搜索结果点击 |
| NL 自然语言 | LLM 三层降级 + TTS | GUI 聊天面板 + NL API |

### 1.2 CLI 独有优势（GUI 未实现）

| 特性 | 说明 |
|------|------|
| TTS 语音播报 | `speakAsync()` 异步播报 DJ 解说 |
| 详细品味画像 | 流派 / Top 艺人 / 时段 / 情感聚类 / 跳过率 / 新歌偏好 |
| inquirer 交互式登录 | 4 种方式菜单选择 |
| ora spinner 动画 | NL 处理中加载反馈 |

---

## 2. 功能缺口识别

### 2.1 严重缺口（P0 — 数据安全 / 核心功能）

| # | 缺口 | 影响 | 根因 |
|---|------|------|------|
| 1 | **UID 隔离完全缺失** | 多用户数据混淆，`_currentUID` 始终 null | 启动和登录不调用 `setCurrentUID()` / `setSyncUID()` / `claimLegacyData()` |
| 2 | **toggle_like 缺失** | 无法取消喜欢，红心状态不可逆 | 只有 `like`（feedback(1)），无 toggle 逻辑 |
| 3 | **歌曲列表浏览缺失** | 无法查看已同步歌曲库 | 无 `getCachedSongs()` 调用，无分页 |

### 2.2 重要缺口（P1 — 功能对齐）

| # | 缺口 | 影响 | 根因 |
|---|------|------|------|
| 4 | **"全部歌曲" vs "我喜爱的" 区分缺失** | 无法区分网易云 vs 平台内数据 | 无 source 过滤，无 local_likes 展示 |
| 5 | **退出登录 / 清除缓存缺失** | 无法管理登录态 | 无 logout / clear-cache 命令 |
| 6 | **增量同步展示不完整** | 看不到新增/移除数量 | ncm:sync 输出未提取 detail.added/removed |
| 7 | **从缓存加载队列缺失** | 无法一键加载缓存到队列 | 无 load-ncm 等效命令 |
| 8 | **登录态恢复不完整** | 启动不设置 UID | initNCM() 检查 cookie 但不提取 userId |

### 2.3 体验缺口（P2 — 用户体验）

| # | 缺口 | 影响 |
|---|------|------|
| 9 | 搜索历史缺失 | 无持久化搜索记录 |
| 10 | isLiked 状态不显示 | 不知道当前歌曲是否已喜欢 |
| 11 | 队列内容查看 | 只显示长度，不显示歌曲列表 |
| 12 | 搜索结果选择播放 | play 自动播放第 1 条，无法选择 |

---

## 3. 开发计划

### 阶段一：P0 核心修复

#### 3.1.1 UID 隔离适配

**目标**：CLI 启动和登录时正确设置 UID，所有 DB 操作按 UID 隔离。

**修改文件**：`bin/deepaudio.js`、`layer4-cli/commands.js`

**实施步骤**：

1. `bin/deepaudio.js` 启动时恢复 UID：
   - `initNCM()` 检查 cookie 有效性后，调 `loadUserInfo()` 获取 userId
   - 调 `player.setCurrentUID(userId)`
   - 调 `claimLegacyData(userId)` 认领遗留数据
   - 调 `setSyncUID(userId)`

2. `commands.js` `cmdNcmLogin` 登录成功后设置 UID：
   - 获取 userInfo 后调 `player.setCurrentUID(userInfo.userId)`
   - 调 `claimLegacyData(userInfo.userId)`
   - 调 `setSyncUID(userInfo.userId)`

3. 新增 `logout` 命令时清除 UID：
   - 调 `player.setCurrentUID(null)`
   - 调 `setSyncUID(null)`

**验收标准**：CLI 启动后 `_currentUID` 非 null；同步数据带正确 uid；like 写入 local_likes 带正确 uid；多用户切换不串扰。

---

#### 3.1.2 toggle_like 命令

**目标**：支持切换喜欢状态，可取消，显示当前状态。

**修改文件**：`layer4-cli/commands.js`、`layer4-cli/banner.js`

**实施步骤**：

1. `like` 命令改为 toggle 语义：
   - 调 `player.toggleLike()` 替代 `player.feedback(1)`
   - 根据返回 `{ liked: boolean }` 显示"已添加到喜爱"或"已取消喜爱"
   - 未播放时提示"没有正在播放的歌曲"

2. `status` 命令增加 isLiked 显示：
   - 读取 `getStatus().isLiked`
   - 输出 `❤ 已喜欢` 或 `♡ 未喜欢`

3. Banner 栏显示红心状态：
   - `banner.js` 刷新时读取 `getStatus().isLiked`
   - 歌曲标题前显示 `❤` 或 `♡`

**验收标准**：`like` 可切换喜欢/取消喜欢；`status` 显示红心状态；Banner 实时反映红心。

---

#### 3.1.3 歌曲列表浏览命令

**目标**：支持浏览已同步歌曲库，区分"全部歌曲"与"我喜爱的"。

**修改文件**：`layer4-cli/commands.js`、`layer4-cli/display.js`

**实施步骤**：

1. 新增 `songs [页码]` 命令 — 浏览全部歌曲（网易云）：
   - 调 `getCachedSongs({ limit: 20, offset: (page-1)*20, uid })`
   - 每页 20 首，显示序号 / 标题 / 艺人 / 来源标签
   - 显示 "第 X 页 / 共 Y 页 (Z 首)"
   - 提示 "输入 songs 2 查看下一页"

2. 新增 `likes [页码]` 命令 — 浏览我喜爱的（平台内）：
   - 调 `player.getLocalLikes(limit)`
   - 显示格式同 songs，来源标签显示 `❤`

3. 新增 `play <序号>` 从列表播放：
   - 记录上次 `songs` / `likes` 命令的结果列表
   - `play 3` 播放列表中第 3 首（调 `playFromCache`）

**验收标准**：`songs` 显示网易云全部歌曲分页列表；`likes` 显示平台内喜爱列表；`play <序号>` 从列表播放。

---

### 阶段二：P1 功能对齐

#### 3.2.1 退出登录 / 清除缓存

**修改文件**：`layer4-cli/commands.js`

**实施步骤**：

1. 新增 `logout` 命令：
   - 调 `clearCookie()` + `clearUserInfo()`
   - 调 `player.setCurrentUID(null)` + `setSyncUID(null)`
   - 提示"已退出登录，本地缓存已保留"

2. 新增 `clear-cache` 命令：
   - 确认提示"确定清除全部本地数据？"
   - 删除 ncm_songs / local_likes / plays / messages / taste_profile / genre_cache
   - 调 `clearCookie()` + `clearUserInfo()`
   - 调 `player.setCurrentUID(null)` + `setSyncUID(null)`
   - 提示"本地缓存已全部清除"

---

#### 3.2.2 增量同步展示修复

**修改文件**：`layer4-cli/commands.js`

**实施步骤**：

1. 修改 `cmdNcmSync` 输出逻辑：
   - 提取 `result.detail.added` / `result.detail.removed`
   - 输出格式改为：`✅ 同步完成: 新增 X 首 / 移除 Y 首 / 共 Z 首`
   - 缓存命中时输出：`📦 缓存可用: Z 首 (X 分钟前同步)`

---

#### 3.2.3 从缓存加载队列

**修改文件**：`layer4-cli/commands.js`

**实施步骤**：

1. 新增 `random` 命令：
   - 调 `player.loadNCMToQueue({ limit: 50, shuffle: true })`
   - 输出"✅ 已加载 X 首随机歌曲到队列"
   - 如果当前空闲，自动开始播放

---

#### 3.2.4 登录态恢复完整化

**修改文件**：`bin/deepaudio.js`

**实施步骤**：

1. `initNCM()` 返回值增加 userId 字段
2. 启动时如果 cookie 有效，调 `loadUserInfo()` 获取 userId
3. 调 `player.setCurrentUID(userId)` + `claimLegacyData(userId)` + `setSyncUID(userId)`
4. 启动 Banner 显示用户昵称

---

### 阶段三：P2 体验增强

#### 3.3.1 搜索历史

**修改文件**：`layer4-cli/commands.js`、`layer4-cli/repl.js`

**实施步骤**：

1. 搜索历史存储到 `prefs` 表（key=`cli.search_history`，JSON 数组，最多 10 条）
2. 新增 `recent` 命令 — 显示最近搜索记录
3. `play <关键词>` 和 `ncm:search` 执行后记录到历史
4. `recent` 显示列表，输入序号可重搜

---

#### 3.3.2 搜索结果选择播放

**修改文件**：`layer4-cli/commands.js`

**实施步骤**：

1. `play <关键词>` 改为展示结果列表（不自动播放第 1 条）
2. 显示 8 条结果，每条含序号 / 标题 / 艺人
3. 提示"输入 play 1-8 选择播放，或直接输入下一条搜索"
4. 保留原 `ncm:play <song_id>` 按 ID 播放

---

#### 3.3.3 队列查看

**修改文件**：`layer4-cli/commands.js`

**实施步骤**：

1. 新增 `queue` 命令：
   - 调 `player.getQueue()`
   - 显示当前播放歌曲 + 队列中所有歌曲
   - 格式：`▶ [当前] 标题 - 艺人` / `  [1] 标题 - 艺人`

---

## 4. 新增命令一览

| 命令 | 阶段 | 说明 | 对应 GUI 功能 |
|------|------|------|--------------|
| `like`（改） | P0 | toggle 语义，可取消喜欢 | 红心按钮 toggle |
| `songs [页码]` | P0 | 浏览全部歌曲（网易云） | 歌曲库 Tab + 分页 |
| `likes [页码]` | P0 | 浏览我喜爱的（平台内） | song-filter=local_likes |
| `play <序号>` | P0 | 从上次列表结果播放 | 列表点击播放 |
| `logout` | P1 | 退出登录 | 退出登录按钮 |
| `clear-cache` | P1 | 清除本地缓存 | 清除缓存按钮 |
| `random` | P1 | 随机加载缓存到队列 | 随机播放按钮 |
| `recent` | P2 | 搜索历史 | 搜索历史 chips |
| `queue` | P2 | 查看播放队列 | 队列 badge |

---

## 5. 修改文件清单

| 文件 | 改动内容 | 阶段 |
|------|---------|------|
| `bin/deepaudio.js` | 启动时恢复 UID + claimLegacyData + setSyncUID | P0 |
| `layer4-cli/commands.js` | toggle_like / songs / likes / logout / clear-cache / random / recent / queue / play<序号> / 同步展示修复 / 搜索结果选择 | P0-P2 |
| `layer4-cli/banner.js` | Banner 显示 isLiked 红心状态 | P0 |
| `layer4-cli/display.js` | 歌曲列表格式化输出 | P0 |
| `layer4-cli/repl.js` | 搜索历史记录逻辑 | P2 |

---

## 6. 验收标准

### 阶段一验收（P0）

- [ ] CLI 启动后 `getCurrentUID()` 返回有效 userId
- [ ] `ncm:sync` 同步数据带正确 uid
- [ ] `like` 命令可切换喜欢/取消喜欢
- [ ] `status` 显示当前歌曲红心状态
- [ ] Banner 栏实时显示红心标记
- [ ] `songs` 命令分页显示网易云全部歌曲
- [ ] `likes` 命令显示平台内喜爱列表
- [ ] `play <序号>` 可从列表结果播放

### 阶段二验收（P1）

- [ ] `logout` 命令清除登录态 + UID
- [ ] `clear-cache` 命令删除全部本地数据
- [ ] `ncm:sync` 输出显示"新增 X / 移除 Y / 共 Z"
- [ ] `random` 命令加载 50 首随机歌曲到队列
- [ ] 启动时自动恢复 UID + 显示用户昵称

### 阶段三验收（P2）

- [ ] `recent` 命令显示最近 10 条搜索记录
- [ ] `play <关键词>` 展示结果列表，支持序号选择
- [ ] `queue` 命令显示当前播放 + 队列内容

---

## 7. 不纳入计划的功能

以下 GUI 功能因 CLI 形态限制不纳入对齐计划：

| GUI 功能 | 不纳入原因 |
|---------|-----------|
| HTML5 Audio 淡入淡出 | CLI 用系统播放器，无 Web Audio API |
| 搜索结果封面图展示 | 终端无法显示图片 |
| SSE 实时推送 | CLI 直接调函数，无需 SSE |
| Tab 面板切换 | CLI 用命令切换，无 Tab UI |
| 搜索防抖（200ms） | CLI 无实时输入，无防抖需求 |