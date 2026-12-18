# LadderMind AI

> 一个浏览器标签页里的 PLC 梯形图智能工作台：写梯形图、跑真实扫描周期的仿真、让 AI 读懂并改写程序，再用手机接管现场。

LadderMind AI 是**纯前端单页应用**，无后端、无数据库、无登录。桌面端是四窗口工作台（梯形图编辑 / PLC 实时仿真 / AI Copilot / 变量表），手机端是同一个应用的移动布局（五 Tab，可编程 + 可远程操作）。两端共用同一份 `LadderProject` 数据模型与同一套 store。

- 在线体验：**https://lxh407.github.io/LadderMind-AI/** （GitHub Pages，推 main 自动部署）
- 代码仓库：**https://github.com/LXH407/LadderMind-AI**
- 大赛赛道：**学习科研**
- 设计文档：[docs/design.md](docs/design.md)
- 大赛提交材料：[docs/submission.md](docs/submission.md)

---

## 一、当前进度（如实标注）

项目按 7 个阶段推进，本仓库从**阶段 1–2 的项目骨架与仿真/规则引擎**起步，当前快照已覆盖到阶段 4，阶段 6–7 为已设计未实现。

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| 阶段 1 | 项目骨架、白色主题、桌面四窗口、手机五 Tab、示例模板、变量表、localStorage 持久化 | **已完成** |
| 阶段 2 | 行式梯形图编辑器、MockPLCAdapter、离散扫描周期引擎、变量联动、被控对象动画、运行控制 | **已完成**：梯形图可编辑（元件库、检查器、上限校验），扫描引擎驱动四区联动 |
| 阶段 3 | AI Copilot、快捷指令、演示模式、四类结构化卡片、Diff 预览与应用、7 条规则 | **已完成**：演示 / OpenAI 兼容 / 规则引擎三个 Provider，任何写入项目的改动都先走 Diff 预览 |
| 阶段 4 | 配对码 + 二维码、MQTT over WebSocket 同步、手机远程控制、急停与操作审计日志 | **已完成**：MQTT / 同浏览器 BroadcastChannel / 本地演示三种传输，急停双记录审计 |
| 阶段 5 | 适配器扩展、项目导入导出、部署与演示脚本 | **部分完成**：`MockPLCAdapter` 可用，项目 JSON 导入导出可用；Web Serial 与 Modbus 网关仅为占位（只保证选项存在与失败回退）；Service Worker 离线缓存未做 |
| 阶段 6 | 故障盲盒 + AI 排障教练 | 规划中，设计已完成：[docs/feature-fault-blind-box.md](docs/feature-fault-blind-box.md) |
| 阶段 7 | 反向苏格拉底导师（AI 扮演学不懂的同学，让学习者讲给 AI 听） | 规划中，设计已完成：[docs/feature-reverse-socratic-tutor.md](docs/feature-reverse-socratic-tutor.md) |

> 说明：标注「规划中」的功能**没有**在本仓库实现，README 与提交材料中不作可用性承诺；标注「部分完成」的项以上述边界为准。

## 二、核心功能（按设计目标）

### 1. 桌面四窗口工作台（≥1366px）

| 区域 | 职责 | 现状 |
| --- | --- | --- |
| 左窗口 · 梯形图编辑 | 行式梯级模型：触点 / 线圈 / SET / RESET / TON / 互锁，并联分支 | 可编辑：新建/删除/上下移动梯级、元件库插入、检查器改地址与注释；运行中锁定结构编辑 |
| 右上窗口 · PLC 实时仿真 | 运行 / 暂停 / 单步 / 复位 / 急停，X 输入点动、Y 输出指示、TON 进度、速度档位 | 与扫描引擎实时联动，含电机 / 传送带 / 交通灯被控对象动画 |
| 右下窗口 · AI Copilot | 对话式解释、诊断、改写梯形图，结果以卡片 + Diff 呈现 | 6 个快捷指令、4 类卡片、Diff 预览与应用、撤销、Provider 设置（可填自备 Key） |
| 底部通栏 · 变量表 | 地址 / 名称 / 类型 / 当前值 / 来源 / 强制状态 / 远程操作状态，搜索与区筛选 | 已完成：实时值、闪烁高亮、强制/释放、来源与远程操作状态 |

900–1365px 为紧凑布局（右侧分区切换），<900px 进入移动端五 Tab 布局。

### 2. 手机远程端

手机浏览器直接打开同一个地址即可进入移动布局：梯形图 Tab 可编辑（与桌面共用同一份项目数据），远程控制页提供连接状态、配对码、变量监控、运行控制与操作日志。手机作为远程端时通过 MQTT over WebSocket 连接，公共 Broker 不可用时可降级为同浏览器 BroadcastChannel 演示通道或本地演示模式；急停权限高于读写权限，任何一端触发都会同步到另一端并写入审计。

### 3. AI Copilot

对话式入口，支持四类结构化输出：代码卡（ST 代码）、诊断卡（问题原因与排查顺序）、预测卡（修改后的运行结果）、仿真解释卡（为什么 Y0 不亮）。三个 Provider 可选：**演示模式**（内置脚本，无需 Key）、**OpenAI 兼容**（自备 Key 与 endpoint，Key 只存本地）、**规则引擎**（把 7 条确定性规则的结果转成诊断卡）。所有会写入项目的 AI 结果必须先渲染 Diff、用户点「应用」才落库，应用后可单步撤销；无 Key / 请求失败 / 断网时自动降级为演示模式并显示「演示模式」徽标，不弹错误打断演示。

### 4. 规则引擎

7 条确定性规则，纯函数、可单测、结果可一键修复（修复同样产出 Diff）：

| 规则 | 检出问题 |
| --- | --- |
| `double-coil` | 同一输出线圈在多个梯级被重复驱动 |
| `missing-interlock` | 正反转回路缺少互锁触点 |
| `undefined-address` | 元件引用了变量表中不存在的地址 |
| `duplicate-address` | 变量表中地址重复定义 |
| `timer-not-reset` | TON 定时器的完成位/复位条件缺失 |
| `type-mismatch` | 元件与变量类型不匹配 |
| `dead-logic` | 恒不成立或被孤立的死逻辑 |

规则以注册表方式接入（`registerRule`），新增规则不需要改动主流程；单条规则抛异常不影响其它规则。

## 三、技术栈与零后端架构

| 项 | 选型 |
| --- | --- |
| 构建 | Vite 5 + TypeScript 5（`strict`） |
| 视图 | React 18 |
| 运行时依赖 | 仅 4 个：`react`、`react-dom`、`mqtt`（远程同步）、`qrcode`（配对二维码），其余全部自研 |
| 样式 | 原生 CSS + CSS 变量令牌，白色主题，无 UI 组件库 / 无 Tailwind / 无 CSS-in-JS |
| 状态 | 自研 ~60 行 `createStore` + `useSyncExternalStore` 选择器订阅 |
| 持久化 | localStorage（带版本号与迁移链）+ 项目 JSON 导入导出 |
| 仿真 | 纯 JS 离散扫描周期引擎（读输入 → 执行梯级 → 写输出 → 更新定时器） |
| 部署 | 纯静态 `dist/`，无服务端代码 |

分层与依赖方向：`types` → `utils` / `constants` → `engine` / `rules` / `ai` / `remote` / `adapters` / `templates` → `store` → `features`。逻辑层不 import 视图层与 store，输入输出都是普通对象，便于单测与替换。

「零后端」的代价与补偿：AI Key 可选（无 Key 走演示 Provider）；远程同步不需要自建服务器（MQTT over WebSocket + 本地 BroadcastChannel 兜底）；数据只存在浏览器本地（导入导出 JSON 作为交换格式）。

## 四、目录结构

```
LadderMind-AI/
├─ docs/                     # 设计文档与大赛材料
│  ├─ design.md              # 阶段 0 架构设计（唯一实现依据）
│  ├─ demo-content.md        # 演示内容包：对话剧本、诊断用例、3 分钟脚本
│  ├─ feature-fault-blind-box.md        # 阶段 6 设计：故障盲盒 + AI 排障教练
│  ├─ feature-reverse-socratic-tutor.md # 阶段 7 设计：反向苏格拉底导师
│  ├─ submission.md          # 大赛提交材料清单
│  └─ screenshots/           # 提交用截图
├─ public/                   # 静态资源（favicon）
├─ scripts/                  # 规则自检与 QA 脚本
├─ src/
│  ├─ adapters/              # PLCAdapter 接口、注册表、MockPLCAdapter（Web Serial / Modbus 为占位）
│  ├─ ai/                    # Provider 注册表（演示 / OpenAI 兼容 / 规则引擎）、上下文构建、Diff 生成与应用
│  ├─ components/            # 通用组件（common）、布局（layout）、Diff 预览（diff）、远程配对与二维码（remote）
│  ├─ constants/             # 地址、上限、主题令牌常量
│  ├─ engine/                # 扫描周期引擎：scanCycle / evaluate / timers / memory / plantModels
│  ├─ features/              # 功能面板：ladder / simulation / copilot / variables / remote / project
│  ├─ hooks/                 # useMediaQuery / useSimLoop
│  ├─ remote/                # 远程协议、传输注册表（MQTT / BroadcastChannel / 本地演示）、配对会话
│  ├─ rules/                 # 7 条确定性规则 + 注册表 + 修复器 + 自检用例
│  ├─ store/                 # createStore / 状态切片（project·sim·ui·ai·remote·log）/ persistence / selectors / actions
│  ├─ styles/                # tokens / reset / base / components / layout
│  ├─ templates/             # 4 个内置示例项目
│  ├─ types/                 # 全量类型契约
│  └─ utils/                 # 地址、id、时间、格式化、存储等纯工具
├─ .github/workflows/deploy-pages.yml   # GitHub Pages 自动部署
├─ index.html
├─ vite.config.ts            # base 自动适配 GitHub Pages 子路径
└─ vercel.json               # Vercel 静态部署配置
```

## 五、本地运行与构建

需要 Node.js 18+（推荐 20）。

```bash
npm install        # 安装依赖
npm run dev        # 开发服务器，默认 http://localhost:5173
npm run build      # 类型检查 + 生产构建，产物在 dist/
npm run preview    # 本地预览构建产物
npm run typecheck  # 仅类型检查（tsc --noEmit）
npm run rules:check # 规则引擎自检用例
npm run qa          # 无头浏览器端到端自检（需本机 Chromium）
```

首次打开会加载默认示例《电机正反转互锁》（4 梯级 / 9 变量），数据写入 localStorage；之后启动读取本地项目。

## 六、部署说明

### 1. GitHub Pages（推荐，已配置自动部署）

仓库内置 [.github/workflows/deploy-pages.yml](.github/workflows/deploy-pages.yml)：推送到 `main` 或在 Actions 页手动 `workflow_dispatch`，即自动 `npm ci` → `npm run build` → 上传并部署 `dist/`。

- 仓库 Settings → Pages → Source 选择 **GitHub Actions**（首次需手动确认一次）。
- `vite.config.ts` 会在 Actions 环境中读取 `GITHUB_REPOSITORY`，自动把 base 设置为 `/<repo>/`，因此 `https://<user>.github.io/LadderMind-AI/` 这类子路径下资源可正常加载；本地与 Vercel 默认使用根路径 `/`。
- 如需固定子路径，可显式传入 `VITE_BASE=/LadderMind-AI/ npm run build`。

### 2. 自有服务器（Nginx 静态托管，可选）

`dist/` 是纯静态产物，直接指向该目录即可（构建时不要设置 `VITE_BASE`，使用根路径）：

```nginx
server {
  listen 80;
  server_name laddermind.example.com;
  root /var/www/laddermind-ai/dist;
  index index.html;

  location / {
    try_files $uri $uri/ /index.html;
  }

  location ~* \.(js|css|svg|png|woff2)$ {
    expires 30d;
    add_header Cache-Control "public, immutable";
  }
}
```

### 3. Vercel

仓库已带 [vercel.json](vercel.json)：`buildCommand: npm run build`、`outputDirectory: dist`，并带 SPA rewrite 与两个安全响应头，无需额外配置。导入仓库后直接部署即可（Framework 会被识别为 Vite）。

## 七、示例场景

`src/templates/` 内置 4 个模板，覆盖演示与教学所需的正常/异常对照：

| 模板 | 用途 |
| --- | --- |
| 电机正反转互锁（默认） | 4 梯级 / 9 变量：X0 正转、X2 停止、`Y0`/`Y1` 互锁、T0 → Y2 的 TON 链；3 分钟演示主场景 |
| 传送带延时停止 | 启保停 + 延时停止，练习 TON 与保持回路 |
| 交通灯 | 定时器链与顺序控制 |
| 错误示例：缺少互锁 / 双线圈 | 故意埋入双线圈与缺互锁，用于演示规则检出、Diff 预览与一键修复 |

配合 `docs/demo-content.md` 的三组对话剧本（转 ST 并检查互锁 / 为什么 Y0 不亮 / 生成传送带延时停止）使用。

## 八、截图

| 截图 | 场景 |
| --- | --- |
| [desktop-1366x768.png](docs/screenshots/desktop-1366x768.png) | 桌面四窗口：左梯形图、右上仿真、右下 Copilot、底部变量表（1366×768） |
| [compact-1200x800.png](docs/screenshots/compact-1200x800.png) | 紧凑布局：900–1365px 下右侧分区切换（1200×800） |
| [mobile-remote-390x844.png](docs/screenshots/mobile-remote-390x844.png) | 手机远程端：连接状态、配对码、控制按钮与操作日志（390×844） |
| [mobile-variables-390x844.png](docs/screenshots/mobile-variables-390x844.png) | 手机变量监控：变量表在移动端滚动与状态标签（390×844） |

## 九、文档索引

| 文档 | 内容 |
| --- | --- |
| [docs/design.md](docs/design.md) | 阶段 0 架构设计：技术约束、数据模型、四窗口与五 Tab、编辑器、扫描引擎、AI、远程、规则、性能预算、阶段计划与验收点 |
| [docs/demo-content.md](docs/demo-content.md) | 演示内容包：3 组 AI 对话剧本、错误示例诊断、规则用例表、手机远程旁白、3 分钟评委脚本 |
| [docs/feature-fault-blind-box.md](docs/feature-fault-blind-box.md) | 阶段 6：故障注入盲盒 + AI 排障教练（5 拍训练闭环、评分、复盘报告） |
| [docs/feature-reverse-socratic-tutor.md](docs/feature-reverse-socratic-tutor.md) | 阶段 7：反向苏格拉底导师（AI 扮演学不懂的同学、知识点标签、盲区卡片） |
| [docs/submission.md](docs/submission.md) | 大赛提交材料清单：赛道、主张、演示脚本、创新点、技术要点、截图、开发过程记录表 |
