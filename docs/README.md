# DeepAudio 文档索引

> 当前版本：**v3.14.0 电台场景皮肤系统加入并优化**（2026-12-25 整合发布）
> 文档根目录已按「产品 / 开发 / 设计 / 交接 / 归档」分类。新文档请放入对应目录并在本索引登记。

## 目录结构

```
docs/
├── README.md                 # 本索引
├── product/                  # 产品需求与迭代规约
│   ├── REQUIREMENTS.md       # 需求文档（功能状态、版本演进、路线图）
│   └── UPDATE-LOOP.md        # 迭代开发 Loop 规约 + Backlog + 迭代记录
├── development/              # 开发文档与操作指南
│   ├── DEVELOPMENT.md        # 开发文档（架构、API、模块、测试、版本详述）
│   └── LOGIN-GUIDE.md        # 网易云登录指南（Puppeteer / Cookie / 二维码）
├── design/                   # 界面设计调研与评审
│   ├── UI-REDESIGN-RESEARCH.md   # 界面风格调研（历史选型背景）
│   ├── UI-CONSOLE-REVIEW-v2.md   # v2 台面评审落地记录 + v2.2~v3.13 增量
│   ├── MOTIONSITES-EXPLORATION.md # MotionSites 启动特效与界面风格调研（v3.13.0）
│   ├── MURMUR-SCENES-v3.14.md    # Murmur 真实雨窗/星空场景系统设计、参数、依赖与降级（v3.14.0 初版）
│   ├── MURMUR-SCENES-v3.15.md    # 五台场景补齐：晨光车窗/霓虹脉冲现场/深流自习室设计、联动与降级（内部增量）
│   └── SCENE-PERF-TESTS-v3.14.md # 切台性能优化、雨窗单例修复、scenes E2E 8 用例与实测记录（整合发布）
├── mobile/                   # 移动端改造规划
│   └── ANDROID-PLAN.md       # 安卓移动端改造全面考量（决策点/网络/音频/Capacitor/合规/路线图，规划稿）
├── handoffs/                 # 交接文档（按日期/版本）
│   └── HANDOFF-2026-12-25-v3.14.0.md  # 最新交接（v3.14.0 整合发布）
├── screenshots/              # 登录 / 过渡 / 开机动画 / v3.13 主题截图与视频
│   ├── login-overlay-v3.12.3*.png / login-enter-*.png / login-enter-transition.mp4
│   ├── boot-0-black-line.png ~ boot-5-mobile760.png / boot-sequence-preview.mp4
│   ├── v313-*.png            # 聆听室 / 登录页 / 雨天深夜皮肤 / 唱片墙
│   ├── v314-*.png            # 真实雨窗 / 星空流星 / 双场景对比 / 降级截图
│   ├── v315-*.png            # 晨光车窗 / 霓虹脉冲现场 / 深流自习室 / 五宫格对比（内部阶段）
│   └── v3140-*.png           # 优化后五台场景 / 五宫格对比 / 封面墙 / 无 WebGL 降级截图
└── archive/                  # 历史方案/分析/旧交接（只读参考）
    ├── BUGFIX-PLAN.md
    ├── CLI-DEVELOPMENT-PLAN.md
    ├── HANDOFF-UI-REDESIGN-v2.md
    ├── HANDOFF-2026-12-24-v3.15.0.md
    ├── MINERADIO-ANALYSIS.md
    ├── Mineradio网易云登录、个人数据拉取与播放全流程开发文档（适配个人音乐电台智能助手）.md
    └── REACT-BITS-INTEGRATION.md
```

## 按用途查找

| 我想了解 / 要做什么 | 先看 |
| --- | --- |
| 当前版本做到哪了、下一步做什么 | [`handoffs/HANDOFF-2026-12-25-v3.14.0.md`](./handoffs/HANDOFF-2026-12-25-v3.14.0.md) |
| 版本演进史、架构、API、模块、测试 | [`development/DEVELOPMENT.md`](./development/DEVELOPMENT.md) |
| 产品需求与路线图 | [`product/REQUIREMENTS.md`](./product/REQUIREMENTS.md) |
| 每个迭代的规约与验证清单 | [`product/UPDATE-LOOP.md`](./product/UPDATE-LOOP.md) |
| 本轮电台界面改版细节（P0/P1/P2、歌词引擎） | [`design/UI-CONSOLE-REVIEW-v2.md`](./design/UI-CONSOLE-REVIEW-v2.md) |
| 界面风格选型背景 | [`design/UI-REDESIGN-RESEARCH.md`](./design/UI-REDESIGN-RESEARCH.md) |
| MotionSites 调研与 v3.13 主题来源 | [`design/MOTIONSITES-EXPLORATION.md`](./design/MOTIONSITES-EXPLORATION.md) |
| Murmur 真实场景（v3.14）架构、参数、依赖、降级与偏差 | [`design/MURMUR-SCENES-v3.14.md`](./design/MURMUR-SCENES-v3.14.md) |
| 五台场景（v3.15）通勤/燃动/专注设计、音频联动与安全约束 | [`design/MURMUR-SCENES-v3.15.md`](./design/MURMUR-SCENES-v3.15.md) |
| 切台性能优化、雨窗单例修复、scenes E2E 用例与实测结果 | [`design/SCENE-PERF-TESTS-v3.14.md`](./design/SCENE-PERF-TESTS-v3.14.md) |
| 安卓移动端改造怎么规划、要考虑什么 | [`mobile/ANDROID-PLAN.md`](./mobile/ANDROID-PLAN.md) |
| 登录流程与故障排查 | [`development/LOGIN-GUIDE.md`](./development/LOGIN-GUIDE.md) |
| 历史方案（已归档，不代表现状） | [`archive/`](./archive/) |

## 维护约定

1. 新版本完成后同步三份核心文档：`DEVELOPMENT.md`（演进表 + 详述）、`REQUIREMENTS.md`（状态/路线图）、`UPDATE-LOOP.md`（迭代记录）。
2. 交接文档放在 `handoffs/`，命名 `HANDOFF-YYYY-MM-DD-vX.Y.Z.md`；旧的交接移至 `archive/`，不要直接覆盖历史。
3. 归档文档只作参考，不再更新；需要引用时写清楚「已归档」。
4. 代码/测试引用的文档路径需同步更新（当前仅 `tests/cleanup-guards.test.js` 读取 `docs/product/REQUIREMENTS.md`）。
