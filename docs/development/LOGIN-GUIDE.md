# DeepAudio 网易云登录指南 (v3.0 Puppeteer 自动登录)

> 📎 **UI 说明（v3.12.3）**：登录遮罩 `#login-overlay` 已重做为 v2「电台开机 / 连接网易云」双栏机壳，登录成功后增加 `TUNING → ON AIR → 停顿 → 主界面入场` 过渡；登录流程（`/api/login/web/start` → 轮询 → `login-done` SSE）与接口未变。本文档仍以流程/故障排查为主。

## 🎯 登录方案

DeepAudio 使用 **Puppeteer 自动登录** 方案，通过系统浏览器打开网易云官方登录页，登录成功后自动读取 Cookie，完全规避 API 接口的风控限制，**全程零手动操作**。

### 工作原理
```
用户点击登录按钮
       ↓
DeepAudio后端调用 puppeteer-core 启动系统Chrome/Edge
       ↓
浏览器自动打开 music.163.com/#/login（官方登录页）
       ↓
用户在官方页面扫码/密码登录（官方环境，无风控）
       ↓
后端每1.5秒检测 MUSIC_U Cookie 出现 → 登录成功！
       ↓
自动关闭浏览器 + 验证Cookie + 获取用户信息（昵称、头像）
       ↓
保存Cookie到本地数据库 + 自动切换到主界面
       ↓
✅ 登录完成，头像和昵称自动显示，开始使用AI电台
```

### 方案演进历史

| 版本 | 方案 | 问题 |
|------|------|------|
| v1.0 | API 二维码扫码 | ❌ 网易云风控提示"设备环境异常" |
| v2.0 | 浏览器window.open + 手动复制Cookie | ❌ 跨域限制，需手动F12复制粘贴 |
| **v3.0** | **Puppeteer 自动登录（当前）** | ✅ **全自动，零操作，无风控** |

---

## 📋 操作步骤

### 前置条件
- 系统已安装 **Chrome** 或 **Edge** 浏览器（Windows/macOS/Linux 均可）
- 已运行 `npm install`（安装 puppeteer-core 依赖）

### 第1步：启动服务
```bash
npm start
```

### 第2步：点击登录按钮
1. 浏览器访问 `http://localhost:21370`
2. 点击 **「🔐 打开网易云音乐登录」** 按钮
3. 系统会**自动打开 Chrome/Edge 浏览器窗口**，加载网易云官方登录页

### 第3步：在官方页面登录
在自动打开的浏览器窗口中：
- **扫码登录**：用网易云音乐App扫描官方二维码
- **账号密码**：输入手机号/邮箱和密码登录

> 💡 这是网易云官方页面，支持所有官方登录方式，不会被风控

### 第4步：自动同步
登录成功后：
1. 浏览器窗口**自动关闭**
2. DeepAudio界面**自动切换**到主界面
3. 用户头像和昵称**自动显示**
4. 自动开始同步网易云数据（歌单/收藏/历史）

**全程无需任何手动操作！**

---

## ❓ 常见问题

### Q1: 为什么不直接用API扫码登录？

**答案**：网易云对API接口的扫码登录有严格的风控机制，会提示"设备环境异常"。而 Puppeteer 方案打开的是网易云自己的官方页面，完全合法，不会被风控。

### Q2: 需要安装额外的浏览器吗？

**答案**：不需要。DeepAudio 会自动探测系统已安装的 Chrome 或 Edge 浏览器：
- Windows: `C:\Program Files\Google\Chrome\...` 或 `C:\Program Files (x86)\Microsoft\Edge\...`
- macOS: `/Applications/Google Chrome.app/...` 或 `/Applications/Microsoft Edge.app/...`
- Linux: `/usr/bin/google-chrome` 或 `/usr/bin/microsoft-edge`

### Q3: Cookie安全吗？

**答案**：
- ✅ Cookie只存在你本机的SQLite数据库（`state.db` → `prefs`表）
- ✅ 不上传到任何第三方服务器
- ✅ 仅用于访问网易云音乐API
- ✅ 30天后自动过期，需要重新登录

### Q4: Cookie有效期多久？

**答案**：通常30天。如果过期，重复上述步骤重新登录即可。DeepAudio会在启动时自动检测Cookie有效性。

### Q5: 点击登录后提示"未找到系统浏览器"？

**答案**：请安装 Chrome 或 Edge 浏览器：
- Chrome: https://www.google.com/chrome/
- Edge: https://www.microsoft.com/edge

### Q6: 点击登录后提示"puppeteer-core 未安装"？

**答案**：在项目根目录运行：
```bash
npm install puppeteer-core
```

### Q7: 登录窗口打开后一直没反应？

**答案**：
1. 检查浏览器窗口是否被其他窗口遮挡
2. 确认网络能正常访问 `music.163.com`
3. 如果浏览器被手动关闭，DeepAudio会提示"登录已取消"
4. 登录超时时间为3分钟，超时后请重新点击登录

---

## 🔧 故障排查

### 问题：点击登录按钮无反应
**排查步骤**：
1. 按 `F12` 打开开发者工具 → Console 标签
2. 查看是否有红色错误信息
3. 检查后端服务是否正常运行（终端窗口查看日志）

### 问题：浏览器打开但登录后不自动关闭
**排查步骤**：
1. 确认在网易云页面**登录成功**（右上角显示头像）
2. 检查后端终端日志是否有 `MUSIC_U detected` 信息
3. 如果登录方式异常，可能需要等待几秒

### 问题：提示"puppeteer-core 未安装"
**解决**：
```bash
cd d:\DeepAudio
npm install puppeteer-core
```

### 问题：提示"未找到系统浏览器"
**解决**：
- 确认已安装 Chrome 或 Edge
- 如果安装在非默认路径，检查路径是否正确

---

## 📖 技术说明

### 架构设计
```
DeepAudio (Express)
       ↓
layer1-external/ncm/web-login.js
  ├─ findBrowserPath()           ← 探测系统浏览器
  ├─ startWebLogin()             ← 启动Puppeteer
  ├─ startCookiePolling()        ← 轮询检测Cookie
  └─ cleanupSession()            ← 清理浏览器进程
       ↓
electron/main.js API端点
  ├─ POST /api/login/web/start   ← 启动登录
  ├─ GET  /api/login/web/status  ← 查询状态
  ├─ POST /api/login/web/cancel  ← 取消登录
  └─ GET  /api/login/web/check   ← 检查环境
       ↓
前端 renderer.js
  ├─ 点击登录 → 调用 start
  ├─ 每2秒轮询 status
  ├─ 成功 → 更新头像昵称 + 切换主界面
  └─ 失败 → 显示错误 + 重置按钮
```

### 使用的接口
| 接口 | 方法 | 说明 |
|------|------|------|
| `/api/login/web/start` | POST | 启动Puppeteer登录会话 |
| `/api/login/web/status` | GET | 轮询登录状态（前端每2秒调用） |
| `/api/login/web/cancel` | POST | 取消登录，关闭浏览器 |
| `/api/login/web/check` | GET | 检查系统浏览器和依赖是否可用 |
| `/api/login-web-cookie` | POST | 验证Cookie并保存（备用方案） |

### Cookie检测逻辑
```javascript
// 登录成功的标志：检测到 MUSIC_U Cookie
const musicUCookie = cookies.find(c => c.name === 'MUSIC_U');
if (musicUCookie && musicUCookie.value) {
  // 登录成功！
}
```

### 安全保障
- ✅ 浏览器使用独立进程，不影响DeepAudio主服务
- ✅ Cookie加密存储在本地SQLite数据库
- ✅ 浏览器关闭后自动清理进程
- ✅ 登录超时3分钟自动取消
- ✅ 用户可随时手动取消登录

---

## 🔄 备用方案：手动Cookie导入

如果 Puppeteer 方案不可用（如服务器环境无图形界面），可使用手动Cookie导入：

1. 在浏览器中打开 `https://music.163.com` 并登录
2. 按 `F12` → Console → 输入 `document.cookie` → 复制结果
3. 调用API：`POST /api/login-web-cookie`，body: `{"cookie": "粘贴的Cookie"}`

---

## 版本信息
- 文档版本：v3.0
- 适用项目：DeepAudio v3.0+
- 登录方案：Puppeteer 自动登录
- 更新日期：2026-06-30
- 参考项目：Mineradio (Electron BrowserWindow 方案)
