# DeepAudio — 个人 AI 电台

> "DeepAudio 懂你的耳朵 · 你的网易云数据就是它的教材"

由 **DeepSeek V4 Pro** 大模型驱动、对接**用户个人网易云音乐账号**的 CLI 终端电台。

## 快速开始

```bash
git clone <repo>
cd deepaudio
npm install
cp config/secrets.example.json config/secrets.json
# 编辑 secrets.json 填入 DEEPSEEK_API_KEY
npm start
```

## 项目结构

```
deepaudio/
├── docs/                  # 需求与开发文档
├── config/                # 配置文件 & secrets
├── layer1-external/       # 第一层：外部上下文
│   ├── ncm/               #   网易云账号对接
│   ├── distiller/         #   品味蒸馏引擎
│   ├── user/              #   用户手动资料
│   ├── brain/             #   DeepSeek API 封装
│   ├── music/             #   网易云音乐 API
│   └── voice/             #   TTS / 飞书 / 天气 / UPnP
├── layer2-local-brain/    # 第二层：本地大脑
├── layer3-context/        # 第三层：Context Window
├── layer4-cli/            # 第四层：CLI 终端控制台
├── cache/tts/             # TTS 音频缓存
├── logs/                  # 运行日志
└── bin/                   # CLI 入口
```

## 技术栈

- **Runtime**: Node.js ≥ 20
- **CLI**: readline + chalk + boxen + inquirer
- **AI**: DeepSeek V4 Pro API (OpenAI 兼容)
- **DB**: SQLite (better-sqlite3, WAL 模式)
- **Music**: NeteaseCloudMusicApi
- **TTS**: Fish Audio
- **Logging**: pino

## 许可证

MIT
