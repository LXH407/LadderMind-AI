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

项目按 8 个阶段推进，**阶段 1–7 已全部完成并整体联调通过**（`npm run qa` 阻断 / 严重项 0），阶段 8「扫描磁带」为规划中。

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| 阶段 1 | 项目骨架、白色主题、桌面四窗口、手机五 Tab、示例模板、变量表、localStorage 持久化 | **已完成** |
| 阶段 2 | 行式梯形图编辑器、MockPLCAdapter、离散扫描周期引擎、变量联动、被控对象动画、运行控制 | **已完成**：梯形图可编辑（元件库、检查器、上限校验），扫描引擎驱动四区联动 |
| 阶段 3 | AI Copilot、快捷指令、演示模式、四类结构化卡片、Diff 预览与应用、7 条规则 | **已完成**：演示 / OpenAI 兼容 / 规则引擎三个 Provider，任何写入项目的改动都先走 Diff 预览 |
| 阶段 4 | 配对码 + 二维码、MQTT over WebSocket 同步、手机远程控制、急停与操作审计日志 | **已完成**：MQTT / 同浏览器 BroadcastChannel / 本地演示三种传输，急停双记录审计 |
| 阶段 5 | 适配器扩展、项目导入导出、设置页、部署与演示脚本 | **已完成**：模拟 PLC 可用；Modbus 网关与 Web Serial 为真实连接实现，连接失败自动回退模拟 PLC，顶栏显示三态与「已回退」原因；Service Worker 离线缓存未做（断网仍可整站演示，见第六节） |
| 阶段 6 | 故障盲盒 + AI 排障教练 | **已完成**：seed 可复现的故障注入、规则式教练三轮追问、根因判定与复盘导出（设计见 [docs/feature-fault-blind-box.md](docs/feature-fault-blind-box.md)） |
| 阶段 7 | 反向苏格拉底导师（AI 扮演学不懂的同学，让学习者讲给 AI 听） | **已完成**：Copilot「教 AI」模式内的角色对话、知识点盲区卡与盲区档案（设计见 [docs/feature-reverse-socratic-tutor.md](docs/feature-reverse-socratic-tutor.md)） |
| 执行层（本轮） | IR 编译前端 + VM 执行层：双执行路径、影子对拍、引擎实验开关 | **已完成**：默认走编译产物 + VM，旧解释引擎保留为 `useVm:false` 回退与对拍基线；四模板 / 单步 / 复位 / 急停 / 盲盒 / 远程路径实测通过（见 [docs/vm-shadow-report.md](docs/vm-shadow-report.md)） |
| 阶段 8 | 扫描磁带（示波器式扫描回放：按扫描号回看 I/Q/M/T 波形与梯级导通） | 规划中（本期不实现，不在演示中承诺） |

> 说明：标注「规划中」的功能**没有**在本仓库实现，README 与提交材料中不作可用性承诺。

## 二、核心功能（按设计目标）

### 1. 桌面四窗口工作台（≥1366px）

| 区域 | 职责 | 现状 |
| --- | --- | --- |
| 左窗口 · 梯形图编辑 | 行式梯级模型：触点 / 线圈 / SET / RESET / TON / 互锁，并联分支 | 可编辑：最多 64 梯级、单梯级 24 元件；新增 / 插入 / 复制 / 删除 / 上下移动 / 清空，自动滚动定位；运行中锁定结构编辑 |
| 右上窗口 · PLC 实时仿真 | 运行 / 暂停 / 单步 / 复位 / 急停，I 输入点动、Q 输出指示、TON 进度、速度档位 | 与扫描引擎实时联动，含电机 / 传送带 / 交通灯被控对象动画 |
| 右下窗口 · AI Copilot | 对话式解释、诊断、改写梯形图，结果以卡片 + Diff 呈现 | 6 个快捷指令、4 类卡片、Diff 预览与应用、撤销、Provider 设置（可填自备 Key） |
| 底部通栏 · 变量表 | 地址 / 名称 / 类型 / 当前值 / 来源 / 强制状态 / 远程操作状态，搜索与区筛选 | 已完成：实时值、闪烁高亮、强制/释放、来源与远程操作状态 |

900–1365px 为紧凑布局（右侧分区切换），<900px 进入移动端五 Tab 布局（梯形图 / 仿真 / Copilot / 变量表 / 远程控制 + 设置）。

### 2. 手机远程端

手机浏览器直接打开同一个地址即可进入移动布局：梯形图 Tab 可编辑（与桌面共用同一份项目数据），远程控制页提供连接状态、配对码、变量监控、运行控制与操作日志。手机作为远程端时通过 MQTT over WebSocket 连接，公共 Broker 不可用时可降级为同浏览器 BroadcastChannel 演示通道或本地演示模式；急停权限高于读写权限，任何一端触发都会同步到另一端并写入审计。

手机端强制输入走显式 `sim/setInput`（带 `origin = mobile-remote`），电脑端变量表来源列同步显示「手机远程」；电脑端 Copilot 产出的结构化诊断（级别 / 梯级 / 地址 / 建议）也会同步到手机端「AI 诊断提醒」。

### 3. AI Copilot

对话式入口，支持四类结构化输出：代码卡（ST 代码）、诊断卡（问题原因与排查顺序）、预测卡（修改后的运行结果）、仿真解释卡（为什么 Y0 不亮）。三个 Provider 可选：**演示模式**（内置脚本，无需 Key）、**OpenAI 兼容**（自备 Key 与 endpoint，Key 只存本地）、**规则引擎**（把 7 条确定性规则的结果转成诊断卡）。所有会写入项目的 AI 结果必须先渲染 Diff、用户点「应用」才落库，应用后可单步撤销；无 Key / 请求失败 / 断网时自动降级为演示模式并显示「演示模式」徽标，不弹错误打断演示。

Copilot 面板有三个模式：**问 AI**（对话 + 卡片 + Diff）、**教 AI**（反向苏格拉底导师）、**盲盒教练**（故障盲盒的排障追问，与仿真区浮动抽屉复用同一套教练卡）。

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

### 5. 故障盲盒 + AI 排障教练（阶段 6）

点仿真区「故障盲盒」按 seed（如 `20261219`）注入一处可复现故障（双线圈篡改 / 互锁短接 / 传感器抖动 / 定时器复位缺失），学习者只能看现象、不能看答案：规则式教练会引用当时扫描的 `I/Q/M/T` 实测值反问三轮（L1→L2 提示逐级给方向），学习者提交根因后由确定性判定给出「正确 / 部分正确 / 错误 + 缺少哪几个维度」，最后生成可导出的复盘报告（评分、时间线、观测记录）。判定不依赖模型，断网也能完整跑完。

### 6. 反向苏格拉底导师（阶段 7）

Copilot 的「教 AI」模式：AI 扮演一个学不懂的同学，让学习者把梯形图讲给它听。对话中会追问概念、暴露理解盲区，并把盲区沉淀成知识点卡片（L1 级提示），可在盲区档案里回看；这条链路同样不写项目、不产生 Diff，与「问 AI」的产物互不污染。

### 7. 适配器、设置与自动验收（阶段 5 / QA 线）

- **适配器三态**：顶栏实时显示「模拟 PLC / 真实 PLC 网关（未连接）/ Web Serial（不支持）」，真实适配器连接失败会自动回退模拟 PLC，并显示警告色「已回退」小字（悬浮看原因）。安全默认是**启动一律先连模拟 PLC**，真实网关需在设置页二次确认后才连。
- **设置页**：仿真面板「连接设置」、桌面右侧浮动页签、移动端 TabBar「设置」三个入口都打开同一个弹窗（适配器模式 / 网关与串口参数 / 连接测试 / 最近错误 / 项目导入导出）。
- **自动验收**：`npm run qa` 会跑构建 + 类型检查、七种宽度（1440/1366/1200/900/899/768/414/375）的横向溢出与遮挡、触摸目标、文本重叠与截断、可访问性、示例场景切换、运行/暂停/单步/复位、I/Q 地址切换与 X0→I0.0 归一化、64 梯级容量、并联支路渲染、手机长梯级编辑、旧 JSON 导入、非法导入等 38 项检查，阻断 / 严重项非 0 时退出码为 1；`npm run rules:check` 与 `npm run compat:check` 分别验证规则等价性与旧数据迁移。

### 8. 地址约定、容量与旧数据迁移（本轮改造）

**地址约定**：项目内部只保存一套**规范地址**（X/Y/M/T/C + 十进制序号），显示层按顶栏开关在两种习惯之间切换，默认 I/Q/M：

| 区域 | 内部规范（存储 / 远程消息） | 默认显示（IEC） | 兼容输入 | 容量 |
| --- | --- | --- | --- | --- |
| 输入 | `X0` … `X17` | `I0.0` … `I2.1` | `I0.0`、`I0`、`X0` | 18 点 |
| 输出 | `Y0` … `Y17` | `Q0.0` … `Q2.1` | `Q0.0`、`Q0`、`Y0` | 18 点 |
| 中间变量 | `M0` … `M31` | `M0.0` … `M3.7` | `M0.0`、`M0`、`M0` | 32 点 |
| 定时器 | `T0` … `T15` | `T0` … `T15` | `T0` | 16 点 |
| 计数器 | `C0` … `C15` | `C0` … `C15` | `C0` | 16 点 |

- **位号规则**：`I/Q/M` 采用「字节.位」，规范序号 = 字节 × 8 + 位号（`I0.2` ↔ `X2`、`I1.0` ↔ `X8`）；省略位号按 `.0` 处理（`I0` = `I0.0`）。位号只能是 0–7。
- **双向映射**：`X0 ↔ I0.0`、`Y0 ↔ Q0.0`、`M0 ↔ M0.0`、`T0 ↔ T0`；输入框同时接受两套写法，失焦 / 回车即归一化并提示将被保存的规范地址；非法地址给出中文错误（如「I/Q/M 的位号只能是 0–7」）。
- **显示一致性**：变量表、梯级元件标签、仿真 I/O、定时器、诊断卡、Diff 预览、审计日志、手机远程端与 AI 回复都走同一个格式化函数；地址开关只影响显示，不改工程数据，设置保存在 `localStorage: laddermind:address-convention:v1`。
- **ST / AI 文本**：代码卡与 ST 生成统一输出 `I/Q/M/T`；AI 返回的旧 X/Y 文本仍可解析，Diff 应用时归一化后落库。
- **规则等价**：双线圈、未定义地址、重复地址、类型不匹配、缺互锁等规则在 X/Y 与 I/Q 写法下判定结果一致，由 `npm run rules:check` 断言证明。

**容量与性能**：可编辑上限为 **64 梯级 × 24 元件（单梯级 12 个并联组）**，支持多组并联与「并联中再串联」（如 `(I0.0 · I0.1) ∥ I0.2`），嵌套并联不支持并在检查器给出明确提示。实测 64 梯级 × 16 元件：

| 指标 | 实测（30 次采样） | 预算 |
| --- | --- | --- |
| 单次扫描引擎（VM 路径：读输入 → 执行 IR → 写输出 → 定时器） | avg **0.371ms** / p95 **0.679ms** / max **0.843ms**（旧解释引擎 avg 0.20ms 量级，仅作对拍基线） | < 8ms |
| 规则全量检查（300ms 防抖） | avg **0.93ms** / p95 **1.35ms** / max **1.41ms** | < 20ms |
| 首屏 JS（gzip） | 约 140KB | < 260KB |

梯级列表使用 `content-visibility: auto` + 逐梯级 memo（只在本梯级仿真切片变化时重渲染），64 梯级滚动不卡；编辑期规则计数在 **300ms 防抖** 后计算（实测全量 < 1ms），Copilot 内仍可按需生成诊断卡，不阻塞输入。

**JSON 迁移**：文件信封升级为 **v3**（新增 `metadata.addressConvention: "iec"` 与 `project.meta.addressConvention`），v1 扁平文件 / v2 封装文件导入时自动迁移；地址一律落成规范 X/Y/M/T/C，I/Q 写法文件导入也会归一化。迁移说明与断言结果见 [docs/compat-report.md](docs/compat-report.md)。

### 9. 执行引擎：IR 编译 + VM（本轮接入）

编辑器里的梯形图先编译成**类型化三地址 IR**，再由 `src/engine/vm.ts` 逐条执行；旧解释引擎保留为对拍与回退路径，不是死代码。

| 项 | 实现 |
| --- | --- |
| 编译前端 | `src/compiler/**`：语义/类型检查（②③）→ 内存布局与实例槽（④）→ LD 降级（⑤）→ 指令表与指纹发射（⑧）；不 import React / store / DOM，可在 Node 直接跑 |
| 执行层 | `src/engine/vm.ts`：预解析指令（标签目标表、实例槽地址表），扫描期只做数值读写，不解析地址字符串 |
| 双路径 | `scanOnce(project, prev, { useVm })`：默认 `vm`；`useVm: false` 走旧的 `evaluate.ts`（对拍 / 回退） |
| 编译缓存 | 按**项目引用**缓存：一个项目版本只编译一次，扫描期零编译；项目一改（新对象）下一扫描自动重编译 |
| 回退保护 | 编译有 error 或 VM 运行期抛异常时**不执行编译产物**，自动回退旧引擎并保留仿真；同类错误只提示一次（3s 冷却），不白屏 |
| 实验开关 | 设置页折叠区「实验特性 · 执行引擎」，持久化 `localStorage: laddermind:engine:v1`（默认 `vm`），切换后提示「已切换执行引擎，建议复位仿真」 |
| 诊断挂点 | 浏览器控制台可读 `__laddermindEngine()`：引擎模式、编译指纹、编译耗时、指令数、回退错误、VM/旧引擎扫描次数 |

**内存可见性契约**（`docs/compiler-and-instruction-set.md` §4.2 的运行时落点）：

| 区 | 扫描内读 | 扫描内写 | 何时可见 |
| --- | --- | --- | --- |
| I 输入 | 扫描头锁存的输入映像 | 禁止（编译期 E3010） | 全扫描一致 |
| Q 输出 | **上一扫描末**提交的映像 | 本扫描写映像 | 扫描末整体提交 |
| M 中间位 | 单映像（本扫描当前值） | 立即生效 | 下一条指令即可见 |
| T 定时器 | 实例槽字段 | `TON` 更新实例 | 指令执行后立即可见，跨扫描保持 |

- **M 区语义修正**：旧引擎把 M 也做了双缓冲（同一扫描内"先写 M、后读 M"读到旧值），本轮按工业惯例改为单映像；这是有意的语义修正，逐条判定见对拍报告。
- **定时器实例化**：状态按编译期分配的实例槽存放，同一 `T` 地址被两个 `TON` 绑定时编译报 **E2007**，运行期不会互相覆盖。

**影子对拍与实测**（`node scripts/shadow-compare.mjs`，不进 `package.json`）：

| 项 | 结果 |
| --- | --- |
| 模板随机对拍 | 4 个模板 × 220 扫描（固定种子）；VM 与「旧引擎 + M 单映像」参照**零偏差** |
| 与旧引擎的差异 | 仅 conveyor（Y=99 / rungStates=99 / elementStates=198）与 traffic-light（Y=1 / rungStates=1 / elementStates=2），全部归类为 M 单映像修正 |
| 行为对拍 | 单步 / 复位 / 暂停继续 / 急停锁存在两条路径上完全一致；急停不被 RUN/STEP/RESET 解除 |
| VM 单次扫描（64 梯级 × 16 元件，2240 条 IR） | avg **0.225ms** / p95 **0.347ms** / max **0.494ms**（预算 ≤ 8ms） |
| 可复现性 | 同一模板两次编译指纹一致，两次 100 扫描终态一致 |

完整差异清单与每条判定见 [docs/vm-shadow-report.md](docs/vm-shadow-report.md)。**能力边界**：本阶段只执行已产出的位逻辑 / 定时器 / 控制流指令，计数器、比较、算术与字区在 P2 实现。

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
npm run rules:check # 规则引擎自检 + 64×16 扫描性能采样
npm run compat:check # 旧 JSON 兼容性断言（v1/v2/v3 迁移）
npm run qa          # 无头浏览器端到端自检（需本机 Chromium）
```

首次打开会加载默认示例《电机正反转互锁》（10 梯级 / 14 变量），数据写入 localStorage；之后启动读取本地项目。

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

| 模板 | 规模 | 用途 |
| --- | --- | --- |
| 电机正反转互锁（默认） | 10 梯级 / 14 变量 | 正反转互锁 + 启动自锁并联支路 + 停止 / 热继电器常闭 + TON 延时指示；3 分钟演示主场景 |
| 传送带延时停止 | 11 梯级 / 13 变量 | 启动 SET 锁存、停止 TON 延时 5s、物料检测、故障锁存与人工复位 |
| 交通灯循环 | 13 梯级 / 14 变量 | 红 8s → 绿 6s → 黄 2s 定时器链、相位标志 M、行人请求锁存 |
| 错误示例：缺少互锁 / 双线圈 | 4 梯级 / 5 变量 | 故意埋入双线圈与缺互锁，用于演示规则检出、Diff 预览与一键修复 |

模板地址同样按 I/Q/M 显示（默认 `I0.0`、`Q0.0`、`M0.0`、`T0`），切换到 X/Y 后显示 `X0`、`Y0`、`M0`、`T0`。

配合 `docs/demo-content.md` 的三组对话剧本（转 ST 并检查互锁 / 为什么 Y0 不亮 / 生成传送带延时停止）使用。

## 八、截图

> 全部截图来自本仓库当前版本的实际运行界面（阶段 2–7 完成后统一补拍）。

| 截图 | 场景 |
| --- | --- |
| [desktop-1366x768.png](docs/screenshots/desktop-1366x768.png) | 桌面四窗口全貌（1366×768） |
| [address-iec-iq.png](docs/screenshots/address-iec-iq.png) | 默认地址约定：变量表 / 元件 / 仿真统一显示 I/Q/M，顶栏开关为 `地址 I/Q` |
| [address-legacy-xy.png](docs/screenshots/address-legacy-xy.png) | 切换到 X/Y 约定：同一份工程显示 `X0` / `Y0`，数据不变 |
| [address-input-normalized.png](docs/screenshots/address-input-normalized.png) | 输入框输入 `X1` 自动归一化为 `I0.1`，元件标签同步 |
| [capacity-64-rungs.png](docs/screenshots/capacity-64-rungs.png) | 64 梯级上限与 16 元件长梯级（运行 / 暂停 / 删除均可用） |
| [parallel-branches.png](docs/screenshots/parallel-branches.png) | 并联支路渲染：R1 为 `I0.0 ∥ Q0.0` 自锁 |
| [desktop-running.png](docs/screenshots/desktop-running.png) | 运行中的四区联动：扫描头高亮、导电梯级、得电线圈 |
| [compact-1200x800.png](docs/screenshots/compact-1200x800.png) | 紧凑布局：900–1365px 下右侧分区切换 |
| [mobile-ladder-edit.png](docs/screenshots/mobile-ladder-edit.png) | 手机端梯形图编辑（与桌面共用同一份项目数据） |
| [mobile-remote-390x844.png](docs/screenshots/mobile-remote-390x844.png) | 手机远程端：连接状态、配对码入口、控制按钮与操作日志 |
| [mobile-long-rung.png](docs/screenshots/mobile-long-rung.png) | 手机端 16 元件长梯级：梯级内部横向滚动，页面无横向溢出 |
| [mobile-remote-connected.png](docs/screenshots/mobile-remote-connected.png) | 手机端完成配对后的远程 HMI（变量监控 + 运行控制 + 急停） |
| [mobile-variables-390x844.png](docs/screenshots/mobile-variables-390x844.png) | 手机变量监控：变量表滚动与状态标签 |
| [copilot-demo-mode.png](docs/screenshots/copilot-demo-mode.png) | Copilot 演示模式：无需 Key 的结构化卡片输出 |
| [copilot-diff-preview.png](docs/screenshots/copilot-diff-preview.png) | Diff 预览：梯级级 before/after + 逐条勾选 + 一键应用 |
| [pairing-desktop.png](docs/screenshots/pairing-desktop.png) | 电脑端配对弹窗：6 位配对码 + 二维码 + 连接日志 |
| [estop-audit.png](docs/screenshots/estop-audit.png) | 急停触发后的两端横幅与审计记录 |
| [settings-plc-mode.png](docs/screenshots/settings-plc-mode.png) | 设置页：适配器三态、网关 / 串口参数、连接测试 |
| [import-export.png](docs/screenshots/import-export.png) | 项目 JSON 导入导出与校验提示 |
| [blindbox-running.png](docs/screenshots/blindbox-running.png) | 故障盲盒训练中：静默状态条、教练追问、根因表单 |
| [blindbox-debrief.png](docs/screenshots/blindbox-debrief.png) | 排障复盘报告：四维评分 + 时间线 + 导出 |
| [tutor-dialog.png](docs/screenshots/tutor-dialog.png) | 反向导师对话：AI 扮演学不懂的同学追问 |
| [tutor-blindspot-card.png](docs/screenshots/tutor-blindspot-card.png) | 导师生成的盲区卡片与档案 |

## 九、文档索引

| 文档 | 内容 |
| --- | --- |
| [docs/design.md](docs/design.md) | 阶段 0 架构设计：技术约束、数据模型、四窗口与五 Tab、编辑器、扫描引擎、AI、远程、规则、性能预算、阶段计划与验收点 |
| [docs/demo-content.md](docs/demo-content.md) | 演示内容包：3 组 AI 对话剧本、错误示例诊断、规则用例表、手机远程旁白、3 分钟评委脚本 |
| [docs/feature-fault-blind-box.md](docs/feature-fault-blind-box.md) | 阶段 6：故障注入盲盒 + AI 排障教练（5 拍训练闭环、评分、复盘报告） |
| [docs/feature-reverse-socratic-tutor.md](docs/feature-reverse-socratic-tutor.md) | 阶段 7：反向苏格拉底导师（AI 扮演学不懂的同学、知识点标签、盲区卡片） |
| [docs/submission.md](docs/submission.md) | 大赛提交材料清单：赛道、主张、演示脚本、创新点、技术要点、截图、开发过程记录表 |
| [docs/compat-report.md](docs/compat-report.md) | 旧数据兼容性报告：v1/v2 → v3 迁移、I/Q ↔ X/Y 映射断言 |
| [docs/rules-report.md](docs/rules-report.md) | 规则自检与性能报告：7 条规则断言、地址等价性、64×16 扫描实测 |
| [docs/compiler-and-instruction-set.md](docs/compiler-and-instruction-set.md) | IR / 指令集 / 扫描确定性契约设计，附 P1 实现进度 |
| [docs/vm-shadow-report.md](docs/vm-shadow-report.md) | VM 影子对拍报告：场景、扫描数、差异数、每条差异的判定与依据、性能 |
