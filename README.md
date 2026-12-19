# LadderMind AI

> 一个浏览器标签页里的 PLC 梯形图智能工作台：写梯形图、跑真实扫描周期的仿真、让 AI 读懂并改写程序，再用手机接管现场。

LadderMind AI 是**纯前端单页应用**，无后端、无数据库、无登录。桌面端是四窗口工作台（梯形图编辑 / PLC 实时仿真 / AI Copilot / 变量表），手机端是同一个应用的移动布局（五 Tab，可编程 + 可远程操作）。两端共用同一份 `LadderProject` 数据模型与同一套 store。

- 在线体验：**https://lxh407.github.io/LadderMind-AI/** （GitHub Pages，推 main 自动部署）
- 演示视频：**https://lxh407.github.io/LadderMind-AI/video/laddermind-demo-3min.mp4** ｜ [仓库内 MP4](docs/video/laddermind-demo-3min.mp4)（3 分钟，1440×900 / 30fps，关键帧见 `docs/video/keyframes/`）
- 代码仓库：**https://github.com/LXH407/LadderMind-AI**
- 大赛赛道：**学习科研**
- 设计文档：[docs/design.md](docs/design.md)
- 大赛提交材料：[docs/submission.md](docs/submission.md)
- 截图索引：[docs/screenshots/README.md](docs/screenshots/README.md)

---

## 一、当前进度（如实标注）

项目按 8 个阶段推进，**阶段 1–7 已全部完成并整体联调通过**（`npm run qa` 阻断 / 严重项 0），阶段 8「扫描磁带」为规划中。

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| 阶段 1 | 项目骨架、白色主题、桌面四窗口、手机五 Tab、示例模板、变量表、localStorage 持久化 | **已完成** |
| 阶段 2 | 行式梯形图编辑器、MockPLCAdapter、离散扫描周期引擎、变量联动、被控对象动画、运行控制 | **已完成**：梯形图可编辑（元件库、检查器、上限校验），扫描引擎驱动四区联动 |
| 阶段 3 | AI Copilot、快捷指令、演示模式、四类结构化卡片、Diff 预览与应用、16 条规则 | **已完成**：演示 / OpenAI 兼容 / 规则引擎三个 Provider，任何写入项目的改动都先走 Diff 预览 |
| 阶段 4 | 配对码 + 二维码、MQTT over WebSocket 同步、手机远程控制、急停与操作审计日志 | **已完成**：MQTT / 同浏览器 BroadcastChannel / 本地演示三种传输，急停双记录审计 |
| 阶段 5 | 适配器扩展、项目导入导出、设置页、部署与演示脚本 | **已完成**：模拟 PLC 可用；Modbus 网关与 Web Serial 为真实连接实现，连接失败自动回退模拟 PLC，顶栏显示三态与「已回退」原因；Service Worker 离线缓存未做（断网仍可整站演示，见第六节） |
| 阶段 6 | 故障盲盒 + AI 排障教练 | **已完成**：seed 可复现的故障注入、规则式教练三轮追问、根因判定与复盘导出（设计见 [docs/feature-fault-blind-box.md](docs/feature-fault-blind-box.md)） |
| 阶段 7 | 反向苏格拉底导师（AI 扮演学不懂的同学，让学习者讲给 AI 听） | **已完成**：Copilot「教 AI」模式内的角色对话、知识点盲区卡与盲区档案（设计见 [docs/feature-reverse-socratic-tutor.md](docs/feature-reverse-socratic-tutor.md)） |
| 执行层（本轮） | IR 编译前端 + VM 执行层：双执行路径、影子对拍、引擎实验开关 | **已完成**：默认走编译产物 + VM，旧解释引擎保留为 `useVm:false` 回退与对拍基线；五模板 / 单步 / 复位 / 急停 / 盲盒 / 远程路径实测通过；v1 计数器 / 比较 / 运算 / 字区、v2 定时器族 / 数学转换 / 移位 / PID 已落地（见 [docs/vm-shadow-report.md](docs/vm-shadow-report.md)） |
| 工程视图（本轮） | 编译产物 UI 化：指令表、交叉引用、内存映射；程序版本快照与比较 | **已完成**：入口在顶栏「工程」（手机端底部「工程」），三个只读面板直接读 `compileProject()` 产物；版本快照本地最多 10 个，比较含梯级元件级 before/after 与变量差异，恢复需确认（见第八节） |
| 多 POU / 功能块（v3，本轮） | PROGRAM / FUNCTION_BLOCK / FUNCTION 三类 POU、变量作用域、FB 调用元件、`CALL`/`RET`、实例区与 `VAR_TEMP` 帧 | **已完成（第一阶段）**：默认 `PROGRAM MAIN`，旧项目 / 旧 JSON / localStorage 自动迁移且行为不变；内建 FB（定时器族 / 计数器族 / PID）改为注册到功能块库，与自定义 FB 共用同一套实例化与调用语义；实例区按 `MAIN.motorA.revDelay` 路径分配；FUNCTION 已注册进 POU 模型（ST 体内联求值见下一行） |
| ST 语言前端（v3.x，本轮） | 词法 / 语法 / AST / 语义 / 降为 IR：赋值、IF/ELSIF、CASE、FOR、WHILE、RETURN/EXIT、FB 调用、FUNCTION 返回值 | **已完成**：`src/st/` 与 `lowerLd` 平级，POU 增加 `bodyKind: 'ld' \| 'st'`；ST 体编译到现有指令集，VM 不新增执行路径；`FB_Conveyor` ST 模板与 LD 等价版逐扫描对拍 0 差异；编辑器支持 ST 视图、错误行高亮、LD→ST Diff 确认（见第十二节） |
| 数组与 UDT（v3.x，本轮） | 项目级 `TYPE`、一维 `ARRAY[lo..hi] OF 基本类型 / UDT`、实例区字段布局、`INDEX_ADDR` / `LOAD_IDX` / `STORE_IDX`、变量表展开、配方模板 | **已完成**：类型定义参与编译指纹；数组元素按 16B 字段连续、UDT 字段 16B 对齐；常量下标编译期 `E6026`，运行期下标钳制并给 `R3001`；规则引擎 / 故障盲盒扫描扩展到所有 POU；新增配方模板与 6 张截图（见第十三节） |
| 语言视图 FBD / IL（v5，本轮） | 同一项目模型的第 3 / 第 4 个视图：FBD 自动布局 + 有限编辑；IL 指令表语言化（只读）；SFC 禁用并写明未实现 | **已完成**：FBD 由 `Pou.rungs` 自动布局（串联-并联树，无导线交叉），支持点击定位 LD、平移缩放、改 FB 引脚、删块；IL 与指令表逐行对应、可复制 / 导出 `.il`；SFC 页签禁用（见第十四节） |
| 功能块库（v5，本轮） | 自定义 FB + UDT 打包成 JSON 库（名称 / 版本 / 依赖 / 定义 / 指纹），导出 / 导入 / 安装 / 冲突三选 / 删除 | **已完成**：库内容安装时复制进项目，`project.libraries` 记录来源版本；编译期 E8001 / E8002（定义缺失）与 W8001–W8003（依赖 / 版本 / 指纹漂移）明确诊断（见第十五节） |
| 阶段 8 | 扫描磁带（示波器式扫描回放：按扫描号回看 I/Q/M/T 波形与梯级导通） | 规划中（本期不实现，不在演示中承诺） |

> 说明：标注「规划中」的功能**没有**在本仓库实现，README 与提交材料中不作可用性承诺。

## 二、核心功能（按设计目标）

### 1. 桌面四窗口工作台（≥1366px）

| 区域 | 职责 | 现状 |
| --- | --- | --- |
| 左窗口 · 梯形图编辑 | 行式梯级模型：触点 / 线圈 / SET / RESET / TON·TOF·TP·TONR / 计数器 / 比较 / 运算 / 移位 / PID / 互锁，并联分支 | 可编辑：最多 64 梯级、单梯级 24 元件；新增 / 插入 / 复制 / 删除 / 上下移动 / 清空，自动滚动定位；运行中锁定结构编辑 |
| 右上窗口 · PLC 实时仿真 | 运行 / 暂停 / 单步 / 复位 / 急停，I 输入点动、Q 输出指示、TON 进度、速度档位 | 与扫描引擎实时联动，含电机 / 传送带 / 交通灯被控对象动画 |
| 右下窗口 · AI Copilot | 对话式解释、诊断、改写梯形图，结果以卡片 + Diff 呈现 | 6 个快捷指令、4 类卡片、Diff 预览与应用、撤销、Provider 设置（可填自备 Key） |
| 底部通栏 · 变量表 | 地址 / 名称 / 类型 / 当前值 / 来源 / 强制状态 / 远程操作状态，搜索与区筛选 | 已完成：实时值、闪烁高亮、强制/释放、来源与远程操作状态 |

900–1365px 为紧凑布局（右侧分区切换），<900px 进入移动端五 Tab 布局（梯形图 / 仿真 / Copilot / 变量表 / 远程控制），底部另有「工程」「库」「设置」三个入口，分别打开编译产物面板、功能块库面板与设置。

### 2. 手机远程端

手机浏览器直接打开同一个地址即可进入移动布局：梯形图 Tab 可编辑（与桌面共用同一份项目数据），远程控制页提供连接状态、配对码、变量监控、运行控制与操作日志。手机作为远程端时通过 MQTT over WebSocket 连接，公共 Broker 不可用时可降级为同浏览器 BroadcastChannel 演示通道或本地演示模式；急停权限高于读写权限，任何一端触发都会同步到另一端并写入审计。

手机端强制输入走显式 `sim/setInput`（带 `origin = mobile-remote`），电脑端变量表来源列同步显示「手机远程」；电脑端 Copilot 产出的结构化诊断（级别 / 梯级 / 地址 / 建议）也会同步到手机端「AI 诊断提醒」。

### 3. AI Copilot

对话式入口，支持四类结构化输出：代码卡（ST 代码）、诊断卡（问题原因与排查顺序）、预测卡（修改后的运行结果）、仿真解释卡（为什么 Y0 不亮）。三个 Provider 可选：**演示模式**（内置脚本，无需 Key）、**OpenAI 兼容**（自备 Key 与 endpoint，Key 只存本地）、**规则引擎**（把 16 条确定性规则的结果转成诊断卡）。所有会写入项目的 AI 结果必须先渲染 Diff、用户点「应用」才落库，应用后可单步撤销；无 Key / 请求失败 / 断网时自动降级为演示模式并显示「演示模式」徽标，不弹错误打断演示。

Copilot 面板有三个模式：**问 AI**（对话 + 卡片 + Diff）、**教 AI**（反向苏格拉底导师）、**盲盒教练**（故障盲盒的排障追问，与仿真区浮动抽屉复用同一套教练卡）。

### 4. 规则引擎

16 条确定性规则，纯函数、可单测、结果可一键修复（修复同样产出 Diff）：

| 规则 | 检出问题 |
| --- | --- |
| `double-coil` | 同一输出线圈在多个梯级被重复驱动 |
| `missing-interlock` | 正反转回路缺少互锁触点 |
| `undefined-address` | 元件引用了变量表中不存在的地址 |
| `duplicate-address` | 变量表中地址重复定义 |
| `timer-not-reset` | TON 定时器的完成位/复位条件缺失 |
| `type-mismatch` | 元件与变量类型不匹配 |
| `dead-logic` | 恒不成立或被孤立的死逻辑 |
| `counter-not-reset` | CTU / CTD / CTUD 没有 RESET 路径，计满后无法归零 |
| `compare-type-mismatch` | 比较触点两侧类型族不一致（REAL vs 整数 / BOOL） |
| `word-address-undeclared` | 字地址超出 MW 32 字、IW/QW 8 字容量，或未在变量表声明 |
| `pid-output-mapping` | PID 输出限幅非法 / MV 写到只读 IW / MV 写入后没有任何比较或输出引用 |
| `timer-type-mismatch` | TOF / TP / TONR 完成位在驱动梯级之前被读取、TP 脉宽小于扫描步长、TONR 缺少复位 |
| `array-index-bounds` | 数组常量下标越界（LD 元件 / ST 体，覆盖所有 POU） |
| `udt-field-check` | UDT 字段不存在，或 UDT 变量声明后从未被写入（未初始化） |
| `st-address-declared` | ST 体引用的 X/Y/M/T/C/IW/QW/MW 地址未在变量表声明 |
| `st-unused-variable` | ST POU 的局部变量声明后从未读取 / 写入 |

规则扫描范围为**所有 POU 的梯形图体 + ST 体**（不再只扫 MAIN）。

规则以注册表方式接入（`registerRule`），新增规则不需要改动主流程；单条规则抛异常不影响其它规则。

### 5. 故障盲盒 + AI 排障教练（阶段 6）

点仿真区「故障盲盒」按 seed（如 `20261219`）注入一处可复现故障（双线圈篡改 / 互锁短接 / 传感器抖动 / 定时器复位缺失），学习者只能看现象、不能看答案：规则式教练会引用当时扫描的 `I/Q/M/T` 实测值反问三轮（L1→L2 提示逐级给方向），学习者提交根因后由确定性判定给出「正确 / 部分正确 / 错误 + 缺少哪几个维度」，最后生成可导出的复盘报告（评分、时间线、观测记录）。判定不依赖模型，断网也能完整跑完。

### 6. 反向苏格拉底导师（阶段 7）

Copilot 的「教 AI」模式：AI 扮演一个学不懂的同学，让学习者把梯形图讲给它听。对话中会追问概念、暴露理解盲区，并把盲区沉淀成知识点卡片（L1 级提示），可在盲区档案里回看；这条链路同样不写项目、不产生 Diff，与「问 AI」的产物互不污染。

### 7. 适配器、设置与自动验收（阶段 5 / QA 线）

- **适配器三态**：顶栏实时显示「模拟 PLC / 真实 PLC 网关（未连接）/ Web Serial（不支持）」，真实适配器连接失败会自动回退模拟 PLC，并显示警告色「已回退」小字（悬浮看原因）。安全默认是**启动一律先连模拟 PLC**，真实网关需在设置页二次确认后才连。
- **网关链路已端到端跑通（本轮）**：`tools/gateway-stub/` 提供零依赖本地网关（HTTP + WebSocket + 断线开关），`node scripts/gateway-e2e.mjs` 用无头浏览器断言「连接 → 读输入 → 写输出 → 断线自动回退 → 重启手动重连 → 切 WS 通道」21 条全过；**它验证的是网关适配器契约，不是厂商协议**（详见 [§17](#17-网关适配器链路端到端本轮) 与 [docs/deployment.md §10](docs/deployment.md)）。
- **设置页**：仿真面板「连接设置」、桌面右侧浮动页签、移动端 TabBar「设置」三个入口都打开同一个弹窗（适配器模式 / 网关与串口参数 / 连接测试 / 最近错误 / 项目导入导出）。
- **自动验收**：`npm run qa` 会跑构建 + 类型检查、七种宽度（1440/1366/1200/900/899/768/414/375）的横向溢出与遮挡、触摸目标、文本重叠与截断、可访问性、示例场景切换、运行/暂停/单步/复位、I/Q 地址切换与 X0→I0.0 归一化、64 梯级容量、并联支路渲染、手机长梯级编辑、旧 JSON 导入、非法导入等 47 项检查，阻断 / 严重项非 0 时退出码为 1；`npm run rules:check` 与 `npm run compat:check` 分别验证规则等价性与旧数据迁移。

### 8. 地址约定、容量与旧数据迁移（本轮改造）

**地址约定**：项目内部只保存一套**规范地址**（X/Y/M/T/C + 十进制序号），显示层按顶栏开关在两种习惯之间切换，默认 I/Q/M：

| 区域 | 内部规范（存储 / 远程消息） | 默认显示（IEC） | 兼容输入 | 容量 |
| --- | --- | --- | --- | --- |
| 输入 | `X0` … `X17` | `I0.0` … `I2.1` | `I0.0`、`I0`、`X0` | 18 点 |
| 输出 | `Y0` … `Y17` | `Q0.0` … `Q2.1` | `Q0.0`、`Q0`、`Y0` | 18 点 |
| 中间变量 | `M0` … `M31` | `M0.0` … `M3.7` | `M0.0`、`M0`、`M0` | 32 点 |
| 定时器 | `T0` … `T15` | `T0` … `T15` | `T0` | 16 点 |
| 计数器 | `C0` … `C15` | `C0` … `C15` | `C0`、`C0.Q`、`C0.CV` | 16 点 |
| 输入字 | `IW0` … `IW7` | `IW0` … `IW7` | `IW0` | 8 字（只读） |
| 输出字 | `QW0` … `QW7` | `QW0` … `QW7` | `QW0` | 8 字 |
| 中间字 | `MW0` … `MW31` | `MW0` … `MW31` | `MW0` | 32 字 |
| PID 实例 | `PID0` … `PID7` | `PID0` … `PID7` | `PID0` | 8 实例（每实例 32B） |

- **位号规则**：`I/Q/M` 采用「字节.位」，规范序号 = 字节 × 8 + 位号（`I0.2` ↔ `X2`、`I1.0` ↔ `X8`）；省略位号按 `.0` 处理（`I0` = `I0.0`）。位号只能是 0–7。
- **双向映射**：`X0 ↔ I0.0`、`Y0 ↔ Q0.0`、`M0 ↔ M0.0`、`T0 ↔ T0`；输入框同时接受两套写法，失焦 / 回车即归一化并提示将被保存的规范地址；非法地址给出中文错误（如「I/Q/M 的位号只能是 0–7」）。
- **显示一致性**：变量表、梯级元件标签、仿真 I/O、定时器、诊断卡、Diff 预览、审计日志、手机远程端与 AI 回复都走同一个格式化函数；地址开关只影响显示，不改工程数据，设置保存在 `localStorage: laddermind:address-convention:v1`。
- **ST / AI 文本**：代码卡与 ST 生成统一输出 `I/Q/M/T`；AI 返回的旧 X/Y 文本仍可解析，Diff 应用时归一化后落库。
- **规则等价**：双线圈、未定义地址、重复地址、类型不匹配、缺互锁等规则在 X/Y 与 I/Q 写法下判定结果一致，由 `npm run rules:check` 断言证明。
- **字区（v1 / v2）**：`MW/IW/QW` 是独立字区（不复用位区字节），MW 32 字、IW/QW 各 8 字；`IW` 只读（写入报 E3014），`MW/QW` 可写。`C0.Q` 读完成位、`C0.CV` 读当前值（只读）；字地址只能出现在比较触点 / 运算块 / PID 的 PV·SP·MV 中，直接当触点报 E9002。`PID0–PID7` 是独立的 PID 实例区（每实例 32B）。

**容量与性能**：可编辑上限为 **64 梯级 × 24 元件（单梯级 12 个并联组）**，支持多组并联与「并联中再串联」（如 `(I0.0 · I0.1) ∥ I0.2`），嵌套并联不支持并在检查器给出明确提示。实测 64 梯级 × 12 元件（8 触点 + 比较触点 + 运算块 + 输出，每 4 条再加一个 CTU）+ 2 个 PID 实例：

| 指标 | 实测（200 次采样） | 预算 |
| --- | --- | --- |
| 单次扫描引擎（VM 路径：读输入 → 执行 IR → 写输出 → 定时器 / 计数器 / PID / 字区） | avg **0.224ms** / p95 **0.313ms** / max **0.906ms**（旧解释引擎 avg 0.270ms，仅作对拍基线） | < 8ms |
| 规则全量检查（300ms 防抖） | avg **0.93ms** / p95 **1.35ms** / max **1.41ms** | < 20ms |
| 首屏 JS（gzip） | **187.0KB**（首屏 JS + CSS 合计 **196.6KB**；改造前 258.2KB） | < 200KB（JS） |

梯级列表使用 `content-visibility: auto` + 逐梯级 memo（只在本梯级仿真切片变化时重渲染），64 梯级滚动不卡；编辑期规则计数在 **300ms 防抖** 后计算（实测全量 < 1ms），Copilot 内仍可按需生成诊断卡，不阻塞输入。

**JSON 迁移**：文件信封升级为 **v4**（项目 schema 3：新增 `pous` 多 POU 数组，`metadata.addressConvention: "iec"` 与 `project.meta.addressConvention` 保留），v1 扁平文件 / v2 / v3 封装文件导入时自动迁移；v3 及更早项目迁移后得到一个 `PROGRAM MAIN`，`rungs` 仍是 `pous[0].rungs` 的镜像，行为与迁移前完全一致。地址一律落成规范 X/Y/M/T/C，I/Q 写法文件导入也会归一化。迁移说明与断言结果见 [docs/compat-report.md](docs/compat-report.md)。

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
| T 定时器 | 实例槽字段 | `TON / TOF / TP / TONR` 更新实例 | 指令执行后立即可见，跨扫描保持 |
| C 计数器 | 实例槽字段（CV/Q/边沿电平） | `CTU/CTD/CTUD` 更新实例 | 指令执行后立即可见，跨扫描保持 |
| PID 实例 | 实例槽字段（积分 / 上次误差 / 采样累加） | `PID` 更新实例，MV 写 `QW` / `MW` | 指令执行后立即可见，跨扫描保持 |
| MW 中间字 | 单映像（本扫描当前值） | 立即生效 | 下一条指令即可见 |
| IW / QW 字区 | IW 扫描头锁存、QW 上一扫描末映像 | IW 禁止（E3014）、QW 扫描末提交 | 与 I/Q 位区一致 |

**指令集（v1 + v2 已实现）**：

| 梯形图元件 | 生成的 IR | 语义要点 |
| --- | --- | --- |
| `NO` / `NC` | `LOAD_BIT` / `NOT` | 位触点；`I/Q/M` 与 `T0.Q` / `C0.Q` 实例完成位 |
| `COIL` / `SET` / `RESET` | `STORE_BIT` / `SET_BIT` / `RST_BIT` | Q 扫描末提交、M 单映像 |
| `TON` / `TOF` / `TP` / `TONR` | `TON` / `TOF` / `TP` / `TONR`、`TIMER_Q` / `TIMER_ET` | 实例槽按 `T0–T15` 唯一绑定，重复绑定 E2007；TOF 需先有上升沿，TP 启动拍不累加，TONR 复位优先 / 断电保持 |
| `CTU` / `CTD` / `CTUD` | `CTU` / `CTD` / `CTUD`、`CNT_Q`、`CNT_CV` | 上升沿计数、复位优先、CV 饱和 / 到 0、同址多实例 E2010 |
| `CMP`（`== <> > >= < <=`） | `EQ / NE / GT / GE / LT / LE` | 两侧字地址 / 常数 / `C0.CV`，结果为 BOOL 可串在梯级 |
| `ADD / SUB / MUL / DIV` | `ADD / SUB / MUL / DIV` | `dst := a op b`，母线导通时执行；INT / DINT / REAL 分派，除零 R1001、溢出 R1002 |
| `MOD / NEG / ABS` | `MOD / NEG / ABS` | `MOD` 只接受整数（REAL 报 E3024），除零 R1001；一元运算按目标类型钳制 |
| `CONV` | `CONV` | INT ↔ DINT ↔ REAL，REAL→INT 四舍五入，越界钳制并报 R1006 |
| `SHL / SHR / ROL / ROR` | `SHL / SHR / ROL / ROR` | 16 位字级移位，位数 0–15（E3026），含 REAL 报 E3025 |
| `MOV` | `MOV` | `dst := a`，目标必须是可写字地址 |
| `PID` | `PID` | `PID0–PID7` 独立实例区；Kp/Ki/Kd、采样时间、输出限幅、手动/自动、条件积分抗饱和；同址多实例 E2011 |
| 控制流 | `JMP` / `JMPC` / `LABEL` / `AND` / `OR` | 并联组与母线段求值 |

**诊断码（v1 新增）**：`E2010` 计数器同址多实例、`E3014` 字操作数非法 / 越界 / 只读、`E3016` 计数器预设越界、`E3020` 常量除零、`E3021` 常量溢出、`E3022` 计数器复位输入非法、`W3011` 比较类型不一致、`W3012` 常数比较、`W2010` 字地址未声明；运行期 `R1001` 除零、`R1002` 整数溢出、`R1005` 预设越界。

**诊断码（v2 新增）**：`E2011` PID 同址多实例、`E3017/E3018/E3019` TOF/TP/TONR 预设越界、`E3023` TONR 复位输入非法、`E3024` MOD 含 REAL、`E3025` 移位含 REAL、`E3026` 移位位数非法、`E3027` CONV 目标类型非法、`E3028` PID 参数非法、`E3029` PID MV 不可写 / 自动位非法；警告 `W3013` REAL/INT 混用、`W3014` TONR 无复位、`W3016` REAL→INT 隐式截断、`W3017` CONV 同族无操作；运行期 `R1006` CONV 越界钳制。

- **M 区语义修正**：旧引擎把 M 也做了双缓冲（同一扫描内"先写 M、后读 M"读到旧值），本轮按工业惯例改为单映像；这是有意的语义修正，逐条判定见对拍报告。
- **定时器实例化**：状态按编译期分配的实例槽存放，同一 `T` 地址被两个 `TON` 绑定时编译报 **E2007**，运行期不会互相覆盖。

**影子对拍与实测**（`node scripts/shadow-compare.mjs`，不进 `package.json`）：

| 项 | 结果 |
| --- | --- |
| 模板随机对拍 | 8 个模板 × 220 扫描（固定种子，含 PID / TOF / TP / TONR 微场景）；VM 与「旧引擎 + M 单映像」参照**零偏差** |
| 与旧引擎的差异 | 全部归类为 M 单映像修正及其下游（TOF/TONR 喂入的 M 新旧不同）；逐条判定见报告 §3 |
| 行为对拍 | 单步 / 复位 / 暂停继续 / 急停锁存在两条路径上完全一致；急停不被 RUN/STEP/RESET 解除 |
| VM 单次扫描（64 梯级含计数器 / 比较 / 运算 + 2 PID） | avg **0.224ms** / p95 **0.313ms** / max **0.906ms**（预算 ≤ 8ms） |
| 可复现性 | 同一模板两次编译指纹一致，两次 100 扫描终态一致 |

完整差异清单与每条判定见 [docs/vm-shadow-report.md](docs/vm-shadow-report.md)。**能力边界**：已实现位逻辑、四种定时器、计数器、比较、整数 / 实数算术与转换、移位、MOV、PID、字区与控制流；字级位测试 / 置位、运动控制、通讯与数组 / 结构体仍未实现（见 `docs/compiler-and-instruction-set.md` 的「已实现 / 未实现」表）。

### 10. 工程视图与程序版本比较（本轮）

顶栏左侧「工程」（手机端底部「工程」入口）打开一个**只读**工程面板，四个页签：

| 页签 | 内容 | 数据源 |
| --- | --- | --- |
| 指令表 | 指令地址 / 操作码 / 操作数 / 注释（含区可见性）/ 来源梯级；搜索操作码·地址、按区筛选、点击行跳到对应梯级并高亮、导出 CSV | `compileProject().listing.lines` |
| 交叉引用 | 地址 → 区 / 读 / 写 / 标注 / 引用梯级；只读·只写·未使用过滤；点地址定位变量表，点梯级定位编辑器 | `compileProject().crossRef` |
| 内存映射 | 各区容量与已用、位区 / 字区、T / C 实例槽、临时槽、总字节数，占用条用设计令牌实色（无渐变） | `compileProject().memoryMap` + `stats` |
| 版本比较 | 保存最多 10 个本地快照（时间 + 备注 + 指纹），两个版本或「当前 vs 版本」比较，差异摘要 + 梯级元件级 before/after + 变量差异，导出 JSON，恢复需二次确认 | `src/store/versionStore.ts` + `src/features/engineering/versionDiff.ts` |

- **编译摘要**：面板头部显示编译耗时、指令条数、是否成功、指纹前 8 位，与 `__laddermindCompile()` 只读诊断一致。
- **刷新策略**：面板只在打开时挂载；打开立即读引擎缓存（启动与项目变更已按 300ms 防抖预热），项目继续编辑后 300ms 防抖刷新；不订阅扫描 tick，不随扫描重算。
- **只读边界**：三个面板不写项目；版本快照单独存 `localStorage: laddermind:versions:v1`，不写进项目文件结构；「恢复此版本」只替换梯级 / 变量并复位仿真，必须先确认。
- **实测**：1366×768 打开到渲染完成——默认模板 9–21ms（缓存命中）、64 梯级编辑后立即打开的冷编译 7–20ms（预算 ≤300ms）；运行中打开面板 11–17ms，扫描计数连续递增；移动端 390×844 无横向溢出、面板内可点击元素均 ≥44×44。

### 11. 多 POU 与功能块（v3，本轮）

v2 之前一个项目只有一张梯形图（等于一个程序体），本轮补上最核心的工程化缺口：**项目可以有多个 POU，用户可以把重复逻辑抽成功能块并多实例复用**，编译与执行层都真正按 POU 组织。第一阶段只做「模型 + 编译 + 执行 + 最小可用 UI」，ST 体与库管理留给下一阶段。

**数据模型**

| 概念 | 字段 / 语义 |
| --- | --- |
| POU 类型 | `PROGRAM`（周期执行，可多个，按项目中的顺序依次执行）、`FUNCTION_BLOCK`（有实例数据，可被多次调用）、`FUNCTION`（无状态、可有返回值；**本阶段只建模与校验，不执行**） |
| POU | `Pou { id, name, kind, returnType?, variables, rungs, comment? }`；项目里 `pous: Pou[]`，`pous[0]` 恒为 `PROGRAM MAIN` |
| 变量作用域 | `VAR_GLOBAL`（项目级全局表，带 I/Q/M/T/C/IW/QW/MW 地址）、`VAR_INPUT` / `VAR_OUTPUT` / `VAR_IN_OUT` / `VAR`（静态，跨调用保持）/ `VAR_TEMP`（每次调用重新初始化）；局部变量**纯符号、不占 I/Q/M 地址** |
| 兼容不变量 | `project.rungs` 仍是 `pous[0].rungs` 的**同一数组引用**（`withPous()` 维护），旧消费者（规则 / 故障盲盒 / AI / 旧解释引擎）读到的就是 MAIN，零改动 |
| 调用元件 | 新元件 `CALL`，属性为 `实例名 : FB类型` + 按类型定义的引脚绑定（`TON` 的 `IN/PT/Q/ET`、`FB_MotorRev` 的 `fwd/rev/stop → fwdOut/revOut` 等）；同一个 FB 可以声明多个实例（`motorA`、`motorB`） |
| 内建功能块 | `TON/TOF/TP/TONR/CTU/CTD/CTUD/PID` 注册为**内建 FB 类型**（`src/fblib/`，带引脚表与实例字段数），与自定义 FB 走同一套实例化 / 调用 / 实例区语义，不再是"绑死 T/C/PID 地址"的特例 |

**迁移方案**（`src/project/migrations.ts` + `src/project/pous.ts`）

- 项目 schema `2 → 3`、文件信封 `3 → 4`；迁移函数把旧 `rungs` / `variables` 包成 `PROGRAM MAIN`，写入 `metadata.migratedFrom: 3`，并保证 `pous[0].rungs === project.rungs`。
- localStorage 启动读取、JSON 导入、模板构建、版本快照恢复都走同一条迁移链；旧文件（v1 扁平 / v2 / v3 封装）都能直接导入。
- 对拍验证：8 个模板在新模型下与迁移前终态零差异（见 [docs/vm-shadow-report.md](docs/vm-shadow-report.md) 与 `npm run compat:check`）。

**编译（`compileProject()` 编译全部 POU）**

- 先在 `src/compiler/pouScope.ts` 建**项目布局**：按 POU 顺序给每个 PROGRAM 分配绝对块基址，再沿实例声明递归展开嵌套实例，得到实例路径（`MAIN.motorA`、`MAIN.motorA.revDelay`）与实例区偏移；每实例 1 字段 = 16 字节。
- POU 之间的调用生成 `CALL inst, fb, enable` + `RET`；所有局部操作数都是 `local`（相对当前实例基址）或 `frame`（`VAR_TEMP` 帧）操作数，新增 `LOAD_LOCAL / STORE_LOCAL / SET_LOCAL / RST_LOCAL`。
- 递归调用在**编译期**报错（调用图 DFS 找环），静态调用深度超过 16 也报错；未定义 POU / 未声明实例 / 引脚类型不匹配都有独立诊断码（见下表）。
- 交叉引用带 `pouId / pouName`（工程视图可按 POU 过滤）；内存映射新增 **FB 实例区**分区，每个实例的路径、所属 POU、基址字段、字节偏移与大小都可查；指令表新增 `POU` 列与 POU 过滤。

**执行（`src/engine/vm.ts`）**

- VM 有调用栈与帧栈：每次 `CALL` 压一个帧（`frame.instanceBase` 指向被调实例），`RET` 返回；`VAR_TEMP` 在**每次调用**新建并清零的 `Float64Array` 里，不跨调用保持；`VAR`（静态）落在实例区，跨扫描保持。
- 调用深度上限 16，超深运行期报 `R2001`（编译期能静态判定的报 `E6002`）；未知调用目标报 `R2002`。
- 定时器 / 计数器 / PID 状态：绑 T/C/PID 地址的仍走实例槽（v1/v2 行为不变），声明为局部实例的（如 `revDelay : TON`）按实例字段存状态，多个实例互不影响。
- 单步可跨 POU：进入调用 → 执行 FB 体 → 返回，调用轨迹面板逐步显示「进入 / 返回 哪个 POU 第几梯级」；梯形图区顶部显示当前 POU，暂停态高亮「当前 POU / 梯级」。

**最小可用 UI**

| 入口 | 现在能做什么 |
| --- | --- |
| 梯形图面板顶部 POU 条 | 列出全部 POU（含类型徽标），新建 `＋ 程序` / `＋ 功能块`、重命名、两步确认删除（被调用时禁止删除并提示调用点）、点击切换编辑对象；顶栏同时显示 `POU 当前名` |
| 梯形图 / 局部变量页签 | 梯形图按 POU 切换梯级集合；局部变量页签按 `VAR_INPUT / VAR_OUTPUT / VAR_IN_OUT / VAR / VAR_TEMP` 分组增删改，类型下拉含基本类型、内建 FB 与自定义 FB，实例变量给出 `POU.实例名` 路径提示 |
| 变量表 | 保持 v1/v2 能力，标题标注 `全局 VAR_GLOBAL` |
| 工程视图 | 交叉引用新增 POU 维度（列 + 过滤），指令表新增 POU 列与过滤 |
| 手机端 | 可切换 POU 并查看；POU 条 / 页签 / 顶栏 POU 控件均 ≥44px，无横向溢出 |

**诊断码（v3 新增）**：`E6001` 调用图存在环（递归）、`E6002` 静态调用深度超 16、`E6003` 实例类型嵌套成环、`E6004` POU / 实例名为空、`E6005` 未定义 POU 或 FB 类型、`E6006` 同名 FB 重复定义、`E6008` CALL 缺实例名 / 类型、`E6009` 引用了未声明的实例、`E6010` 实例类型与调用类型不一致、`E6011` 局部变量重名、`E6012` 局部变量名形似地址、`E6013` `VAR_TEMP` 类型非法、`E6014` 引脚类型不匹配、`E6016` 未定义 POU / 把 FB 实例当触点用、`E6019` 本阶段不支持 FUNCTION 调用；警告 `W6002` 写 `VAR_INPUT`；运行期 `R2001` 调用深度超限、`R2002` 调用目标未定义。完整语义见 [docs/compiler-and-instruction-set.md](docs/compiler-and-instruction-set.md) 附录 A.1。

**实测（64 梯级 + 20 个 FB 实例，`node scripts/compiler-check.mjs`）**

| 指标 | 实测 | 预算 |
| --- | --- | --- |
| 编译全部 POU（131 条指令 / 40 个实例，含嵌套实例） | avg **2.96ms** / p95 **4.52ms** | ≤ 50ms |
| 单次扫描（VM，含 20 个实例调用） | avg **0.349ms** / p95 **0.426ms** | ≤ 8ms |
| 64 梯级 × 16 元件编译 | avg **11.55ms** / p95 **25.04ms** | ≤ 50ms |

**能力边界（本阶段明确不做）**：功能块库管理（导入 / 导出 / 版本）、多维数组、全局 UDT 变量、FB 实例数组、`VAR_IN_OUT` 引用传参（当前按值绑定）。数组 / UDT 已在第十三节落地，规则引擎与故障盲盒已扩展到所有 POU。

### 12. ST 语言前端（v3.x，本轮）

目标不是「由梯形图生成一段像 ST 的文本」，而是让 ST 成为**可编写、可编译、可执行**的 POU 体语言：同一份项目里可以同时有梯形图 POU 与 ST POU，两种语言编译到同一套 IR、跑同一个 VM，并可逐扫描对拍。

**数据模型与编译入口**

| 项 | 实现 |
| --- | --- |
| POU 体 | `Pou.bodyKind?: 'ld' \| 'st'`（缺省 `ld`，旧数据行为不变）+ `Pou.stCode?: string`；切换体语言**不删除**另一种体，便于切回与 Diff |
| 新目录 | `src/st/lexer.ts`（词法）、`parser.ts`（语法）、`ast.ts`（AST）、`analyze.ts`（语义 / 类型 / 地址引用）、`lower.ts`（降为 IR），与 `src/compiler/lowerLd.ts` 平级 |
| 编译分派 | `typecheckProject()` 对 ST POU 走 `analyzeStPou()`；`lowerProject()` 对 ST POU 走 `lowerStPou()`，LD 路径完全不变 |
| 执行 | 只复用现有 `LOAD / STORE / 算术 / 比较 / JMP / JMPC / CALL / RET / CONV` 等指令；VM 不新增语义（只为 `CALL` 的目标操作数增加 `slot` 寻址，使全局 T/C 实例调用可用） |
| 确定性 | ST 编译两次指纹相等；ST / LD 等价模板使用同一输入序列逐扫描输出一致 |

**语法子集（明确边界）**

| 类别 | 支持 |
| --- | --- |
| 语句 | 赋值 `目标 := 表达式;`；`IF / ELSIF / ELSE / END_IF`；`CASE`（整数选择器，单值 `1:`、列表 `1,2:`、范围 `1..3:`、`ELSE`）；`FOR i := 常量 TO 常量 [BY 常量] DO ... END_FOR`；`WHILE ... DO ... END_WHILE`；`RETURN;` / `RETURN 表达式;`（仅 FUNCTION）；`EXIT;`（循环内）；空语句 `;` |
| 表达式 | `+ - * / MOD`、比较 `= <> < > <= >=`、`AND OR XOR NOT`、括号与优先级、一元正负号；`TRUE/FALSE`、INT/DINT、REAL、`T#2s` / `TIME#500ms` 时间字面量 |
| 调用 | FB 实例调用 `MyTimer(IN := X0, PT := T#2s, Q := Y0);`；按类型调用 `TON(MyTimer, IN := X0, ...);`；FUNCTION 调用 `MW0 := Add(2, 3);`、`RETURN` 形式、`FB.Func(...)` 命名空间形式（实例前缀仅作限定，不传实例状态） |
| 访问 | 局部变量（`VAR_INPUT/OUTPUT/VAR/VAR_TEMP`）、I/Q/M 位地址、`MW/IW/QW` 字地址、全局 `T/C/PID` 实例及其 `.Q/.ET/.CV` |
| 注释 | `(* ... *)`（可嵌套）与 `//` |
| 类型 | 沿用 INT / DINT / REAL / WORD / BOOL / TIME；数值提升给 `W7001`，收窄 / BOOL / TIME 混用必须显式 `CONV(...)`，否则 `E7005` |

**不支持项（写出来必须报错，不静默忽略）**：数组与下标 `A[0]`、UDT / `STRUCT` / `TYPE`、SFC（`STEP/TRANSITION`）、指针 / `REF`、`JMP/GOTO/LABEL`、`CONTINUE`、字符串、POU 体内部变量声明块（变量请写在 POU 变量表）。这些构造在词法 / 语法阶段直接给 `E7003` 中文诊断。

**循环与运行安全**：`FOR` 的边界与步长必须是编译期整数常量，迭代次数 > 10000 直接 `E7006`，步长 0 给 `E7007`；`WHILE` 每次迭代自增保护计数，超过 10000 次时复用既有 `DIV` 的除零诊断路径触发一次 `R1001` 并强制退出，不会挂死浏览器。`EXIT` 跳到最近一层 `FOR/WHILE` 的结束标签。

**FUNCTION 返回值**：FUNCTION 必须是 ST 体；调用点在 lowering 时**内联**函数体（参数 / 局部变量映射到调用点临时槽，返回值写入临时寄存器），因此不需要新的 VM 调用帧，也不会留下未执行的可执行模块。递归调用给 `E6001`，LD 体函数被 ST 调用给 `E7010`。

**诊断码（ST 新增）**

| 码 | 级别 | 含义 |
| --- | --- | --- |
| `E7001` | error | 词法错误（未知字符 / 时间字面量单位 / 未闭合块注释） |
| `E7002` | error | 语法错误，带 1 起始行号 / 列号与中文提示（缺 `;`、IF 缺 THEN、缺 END_IF、CASE 缺 OF、FOR 缺 DO 等） |
| `E7003` | error | 不支持的构造（多维数组 / SFC / 指针 / 字符串 / 声明块） |
| `E6026` | error | 数组常量下标越界（ST / LD 共用） |
| `E6028` | error | 下标用于非数组 / 运行期下标出现在 LD 元件 / FB 实例数组 |
| `E6029` | error | UDT 字段不存在 / 引用 UDT 整体 |
| `E7004` | error | 赋值目标不可写 / 把 FB 实例当值 / 调用语法不合法 |
| `E7005` | error | 赋值 / 运算 / 比较 / CASE 选择器类型不兼容 |
| `E7006` | error | FOR 超过 10000 次、按类型调用缺实例、函数参数数量不符 |
| `E7007` | error | FOR 边界不是编译期整数常量，或 BY 步长为 0 |
| `E7008` | error | RETURN 用于非 FUNCTION，或 EXIT 不在循环内 |
| `E7009` | error | FUNCTION 没有给返回值赋值 / 缺少返回类型 |
| `E7010` | error | FUNCTION 体不是 ST，无法内联调用 |
| `E7013` | error | FUNCTION 内声明 FB 实例（无状态函数不允许） |
| `W7001` | warning | 隐式数值提升 / TIME 引脚用数值按毫秒 |
| `W7002` | warning | WHILE 带 10000 次运行期上限保护 |
| `W7003` / `W7004` | warning | CASE 重复标签 / 常量表达式超出目标整型范围 |

语义错误沿用现有诊断码：`E6018` 未声明变量 / 地址、`E6014` 引脚类型、`E6016` 未定义引脚 / 实例、`E6010` 实例类型不一致、`E3010/E3014` 写只读区、`E6001` 递归。

**UI（最小可用）**

- 梯形图面板新增「ST」页签：等宽文本域 + 行号 + 错误行 / 警告行高亮；保存后编译并显示诊断列表，点击诊断跳到对应行列（`E7002` 等）。
- LD POU 的 ST 页签显示自动生成的预览；「转为 ST 体」走 **Diff 预览确认**后才写入，取消不覆盖；转换保留原梯级，可随时「切回梯形图」。
- 手机端 390×844：ST 编辑器宽度自适应、页面横向溢出 0，工具栏 / 诊断条目命中区 ≥44px（`scripts/shots-st.mjs` 实测）。

**等价性演示（`node scripts/st-equivalence.mjs`）**

| 扫描 | X0 启动 | X1 停止 | X2 故障 | X3 复位 | ST 输出 Y0Y1Y2 | LD 输出 Y0Y1Y2 | 一致 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | 0 | 0 | 0 | 101 | 101 | YES |
| 3–12 | 0 | 1 | 0 | 0 | 101 | 101 | YES |
| 13 | 0 | 1 | 1 | 0 | 010 | 010 | YES |
| 21 | 0 | 1 | 1 | 1 | 000 | 000 | YES |

31 个扫描（含初始扫描）输出全部一致，0 差异；ST 模板 29 条指令 / LD 模板 27 条指令，说明「输出一致」不是靠同一份 IR 冒充。ST 模板本身是 `FB_Conveyor`（ST 体：TON 调用 + IF 故障锁存 + 布尔自锁），MAIN 用梯形图调用；LD 版 `FB_Conveyor_LD` 使用相同接口与扫描顺序。

**实测（`node scripts/compiler-check.mjs`）**

| 指标 | 实测 | 预算 |
| --- | --- | --- |
| 200 行 ST 编译 | avg **约 8ms** / median **约 6ms** / max 一般 < 20ms | ≤ 20ms |
| 64 梯级 × 16 元件扫描（VM） | avg **0.37ms** / p95 **0.50ms** / max **0.50ms** | ≤ 8ms |
| ST 单测 / 断言 | **93/93 通过**（含 35 条 ST 专项） | 0 FAIL |
| 浏览器 QA | **47 PASS / 0 FAIL / 0 WARN** | 0 FAIL |

**截图**：[ST 编辑器](docs/screenshots/st-editor.png) · [语法错误行高亮 + 中文诊断](docs/screenshots/st-diagnostics.png) · [ST 模板运行](docs/screenshots/st-template-run.png) · [LD→ST Diff 确认](docs/screenshots/ld-to-st-diff.png) · [手机端 ST](docs/screenshots/st-mobile.png) · [ST/LD 等价性对拍输出](docs/screenshots/st-equivalence.png)。

**遗留项**：ST 函数只支持值参数、无 `VAR_IN_OUT` 引用；数组仅支持一维，全局 UDT / FB 实例数组 / 多维数组仍不支持（`E6025` / `E6028` 明确报错）；LD 里 `CALL` 一个 FUNCTION 仍按 `E6019` 提示改在 ST 中调用（ST 侧已解除）。

### 13. 数组与 UDT（v3.x，本轮）

目标：让「配方 / 参数表」这类真实场景能直接写成 `ARRAY[0..3] OF Recipe`，并在变量表、ST、梯形图、规则、内存映射里都按同一套类型信息工作。

**类型系统**

- 项目级 `project.types: UdtDef[]`：`TYPE Recipe : STRUCT temp : INT; time : TIME; END_STRUCT`；字段可为基础类型、一维数组或另一个 UDT。
- 编译期校验：重名 / 空名 `E6020`、递归 `E6021`、未定义类型 `E6022`、数组边界 `E6023`、全局 UDT `E6025`、`VAR_TEMP` 数组 / UDT `E6027`。
- 局部变量声明 `recipes : ARRAY[0..3] OF Recipe`（`type=Recipe, array={0,3}`）；全局变量支持基本类型数组（I/Q/M 位区只允许 BOOL，IW/QW/MW 字区允许 INT/DINT/REAL/TIME/WORD）。

**布局与对齐**

- 实例区沿用 **16 B 字段**粒度：标量 1 字段；数组元素连续，`stride = 元素字段数`；UDT 字段按声明顺序 16 B 对齐，嵌套 UDT 递归展开。
- `ARRAY[0..3] OF Recipe`（`temp/time` 两字段）占 8 字段 = 128 B；字节偏移 = 字段下标 × 16。
- 内存映射 / 交叉引用折叠到变量级：元素数量、元素字节、总字节、字段偏移，不逐元素建符号；`MAIN.recipes[2].temp` 这类路径可直接用于诊断与展示。

**下标与边界策略**

- 常量下标编译期折叠；越界直接 `E6026`（中文提示含声明范围）。
- 运行期下标生成 `INDEX_ADDR` → `LOAD_IDX` / `STORE_IDX`；越界**钳制到最近合法元素**并产生 `R3001` 诊断，继续扫描，不清零输出。
- LD 元件只支持常量下标（`buf[3]`、`recipe.temp`）；变量下标请在 ST 体中使用；多维、FB 实例数组、全局 UDT 都给出明确诊断，不静默忽略。

**ST / UI / 模板**

- ST 支持 `buf[3] := 10;`、`recipe.temp := 80;`、`IF buf[i] > 5 THEN`、`recipes[sel].temp`（运行期下标 + UDT 字段）。
- 局部变量页签内嵌 TYPE 编辑器（增删字段 / 数组上下界 / 类型选择）；变量表数组行可展开元素；局部变量表 UDT 可展开字段树并显示实时字段值（`sim.fbFields`）。
- 新增模板「配方存储与料仓位号（数组 + UDT）」：4 组配方，X0/X1 选择，QW0/QW1 输出温度与时间，附 `buf[3]` 与全局数组 `MW20[0..3]`。

**验证与性能**

- `node scripts/compiler-check.mjs` 新增数组边界、UDT 嵌套、对齐偏移、越界诊断、指纹含类型定义、配方模板 4 组输出断言。
- 实测：100 元素数组 + 10 个 UDT 变量，编译中位数 **< 50ms**、扫描平均 **< 8ms**（本机实测见提交说明）。
- 截图：`docs/screenshots/recipe-template.png`、`variables-array-expanded.png`、`udt-declaration.png`、`st-array-access.png`、`array-oob-diagnostic.png`、`mobile-array-expanded.png`。

**仍不支持**：多维数组、全局 UDT 变量、FB 实例数组、数组 / UDT 作为 `VAR_TEMP`、数组整体赋值、UDT 初始化列表。

### 14. 语言视图：FBD / IL / SFC（v5，本轮）

左窗口「梯形图编辑」的页签扩为 6 个：**梯形图 / ST / FBD / IL / SFC（未实现，禁用）/ 局部变量**。
四个语言视图读写的是同一份项目模型，不是四套模型：

| 语言 | 可编辑 | 落点 | 边界 |
| --- | --- | --- | --- |
| LD | 是 | 全部结构编辑 | 运行中锁结构 |
| ST | 是 | `Pou.bodyKind='st'` + `stCode` | ST 子集，编译为同一 IR |
| FBD | **有限** | 改 FB 引脚绑定、删除单块（带确认） | **自由拉线重连未实现**，画布不提供端口拖拽 |
| IL | **否（只读）** | — | 不做 IL 反向编译，没有输入框 |
| SFC | 否 | — | **未实现，不做占位图**（页签禁用并写明原因） |

**FBD 自动布局**

- 触点 → 取位块（常开 `AND`、常闭 `NOT`、比较 `CMP`），并联组 → 多输入 `OR` 块（支路上下堆叠，支路内串联），
  线圈 / 定时器 / 计数器 / PID / 运算 / 互锁 → 汇点块，FB 调用 → 带引脚名（含 `EN`）的方框。
- 布局按"串联-并联树"递归：串联沿水平母线依次排开，并联在公共 x 分叉后各支路在自己的水平带内展开，
  所以**不会出现导线交叉**；列宽固定（118 / 208px），同级块对齐。
- 统计口径：`元件块数 == LD 元件数`，`块总数 = 元件块 + OR 汇合块`；电机模板 10 梯级 = 29 元件块 + 3 OR = 32 块。
- 交互：点击块高亮并显示来源梯级，「在梯形图中定位」切回 LD 并滚动选中；滚轮以光标为中心缩放（0.2×–2.4×）、
  拖拽平移、`＋ / － / 100% / 适应`；手机端单指拖拽、双指缩放，画布不产生页面横向滚动。
- 性能：57 梯级带元件工程，切到 FBD 到首帧 **23–32ms**，布局计算 **0.4ms**（验收上限 300ms）。

**IL（指令表语言化，只读）**

- 1 条 IR 指令 = 1 行 IL，标签单独一行，因此 IL 行数与「指令表按 POU 过滤后的行数」严格相等（界面显示两个数字，测试逐项断言）。
- 助记符映射：`LOAD_*` → `LD`、`STORE_*` → `OUT`、`SET/RST` → `S/R`、`CALL` → `CAL <fbType>, <instance>`、
  `MOV` → `MOVE`、`EDGE_R/F` → `R_TRIG/F_TRIG`，定时器 / 计数器状态读取补 `.Q` / `.ET` / `.CV`，其余保持 IR 原名。
- 操作数按 IR 的 dst / a / b / c 顺序列出（`t0…` 是编译器临时槽）——**这是三地址 IL 呈现，不是可回编译的栈式 IL**。
- 顶部写明「只读，编辑请用 LD 或 ST」；支持复制与导出 `<项目>-<POU>.il`。

### 15. 功能块库：导出 / 导入 / 版本（v5，本轮）

入口：顶栏「库」（手机端底部「库」）。库 = 一份可读 JSON，装 `FUNCTION_BLOCK`（LD 或 ST 体）+ UDT + 版本 + 指纹 + 依赖。

- **导出**：选库名 / 版本 / 描述与要打包的 FB（UDT 全打包），下载 `my-lib-1.0.0.json` 并写入本地库列表；缺失依赖会提示。
- **导入 / 安装**：解析校验（kind / formatVersion / 名称 / 版本 / 指纹）→ 同名冲突弹窗 **覆盖 / 另存为新版本 / 取消** →
  把 FB / UDT 合并进项目（同名整体替换、保留 POU id）并写一条 `project.libraries` 引用。
- **冲突**：同名不同版本，或同版本不同内容指纹 → 三选；「另存为新版本」把版本 `PATCH + 1`（取较大者再 +1）。
- **版本与来源**：库列表显示版本、来源（项目导出 / 外部导入）、FB / UDT 数量、依赖、指纹与"当前项目已引用"徽标；
  支持导出全部（合集 JSON）、删除未被引用的库；被引用的库要二次确认，且项目内定义不受影响。
- **编译诊断（不静默降级）**：`E8001` / `E8002` 定义缺失（error，阻断），`W8001` 依赖未就绪、`W8002` 版本号非法、
  `W8003` 内容指纹漂移（warning，编译按项目内实际定义）。E7xxx 段已被 ST 占用，库诊断另开 E8xxx 段。
- **诚实边界**：不是包管理器——没有依赖版本约束求解、没有命名空间隔离，同名一律按覆盖处理并由用户确认。

### 16. 首屏体积预算与按需加载（本轮）

**口径**：`npm run qa` 的 QA-B3 只统计 `dist/index.html` 直接引用的 entry JS（按需 chunk 不计入），
这样量的是「打开首页必须下载并执行的那部分代码」，而不是「项目里一共有多少代码」。
改造前实测 **258.2KB gzip**（预算 260KB，只剩 1.8KB 余量），本轮目标 ≤200KB，且**不允许删功能**。

改造前后（`npm run build` 实测，gzip）：

| chunk | 改造前 | 改造后 | 说明 |
| --- | --- | --- | --- |
| `index-*.js`（首屏 entry） | **258.2KB** | **187.0KB** | 含 react / react-dom（首屏硬依赖，不拆） |
| `index-*.css`（首屏样式） | 20.2KB | **9.6KB** | 设置 / 工程 / 远程 / Copilot 样式改为随面板加载 |
| 首屏合计（JS + CSS） | 278.4KB | **196.6KB** | 真正「首屏必须下载」的字节数 |
| `vendor-mqtt-*.js` | 108.2KB | 105.7KB | 远程 MQTT 传输，`import('mqtt')` 按需（`manualChunks` 命名） |
| `vendor-qrcode-*.js` | 9.7KB | 9.4KB | 配对二维码，`import('qrcode')` 按需 |
| `ElementInspector-*.js` | —（在 entry） | 7.5KB | 元件检视器，选中元件才需要 |
| `SettingsOverlay-*.js` | —（在 entry） | 6.6KB | 设置页（网关 / 串口 / 项目 JSON 三张表单） |
| `engineering-*.js` | —（在 entry） | 9.4KB | 工程视图（指令表 / 交叉引用 / 内存映射 / 版本比较） |
| `CopilotPanel-*.js` | —（在 entry） | 7.7KB | AI Copilot 面板 + AI 剧本入口 |
| `blindBoxStore-*.js` | —（在 entry） | 17.0KB | 故障盲盒会话 + 故障注入 / 复盘 / 教练（低频教学功能） |
| `TutorPanel-*.js` | 24.7KB | 24.2KB | 反向苏格拉底导师（原本已按需） |
| `ai-*.js` | 15.3KB | 15.0KB | AI Provider 注册表 / 剧本（原本已按需） |
| `StEditor` / `LocalVariableTable` / `FbdView` / `IlView` / `LibraryDialog` / `RemotePanel` / `RemoteRuntime` / `BlindBox*` | —（多数在 entry） | 1.0–7.5KB 各自独立 | 切页签 / 切语言视图 / 切 Tab 才下载 |

做法与约束：

1. **只拆「首屏不需要的代码」**：四窗口骨架、梯级编辑器、仿真控制条、变量表、顶栏留在 entry；
   检视器、设置、工程视图、库、ST / FBD / IL 视图、Copilot、手机远程、故障盲盒、MQTT、二维码按需加载。
2. **不靠删功能达标**：所有被拆走的模块都仍可用，只是下载时机推迟；`npm run qa` 的 47 条断言（含
   F1 十二个模板切换、E1–E9 工程视图、F9 检视器地址归一化）全过，即证明功能没被删。
3. **加载态不许白屏**：按需模块统一用 `src/components/common/Skeleton.tsx` 的骨架（面板骨架 / 浮层骨架），
   设置页实测 **91–134ms** 出现内容（E2E-01 记录），远小于「300ms 内出现加载态」的要求。
4. **空闲预取**：`src/bootstrap/preload.ts` 在首屏渲染后用 `requestIdleCallback`（回退 1.2s 定时器）
   预取这批 chunk，用户点「设置 / 工程 / 库 / 元件」时通常已经在本机缓存里；预取发生在首屏之后，
   **不改变首屏必须下载的字节数**。
5. **react / react-dom 刻意留在 entry**：拆成 vendor chunk 只是把同样的字节换个文件名，
   并不能让浏览器少下载一个字节，所以没有为了「数字好看」去拆它。

`npm run build` 后统计与 QA-B3 的原始数字见 `docs/screenshots/`（截图）与本次提交说明；
`npm run qa` 会持续把这条预算当门禁（超过 260KB 直接 FAIL，本轮已把目标压到 <200KB）。

### 17. 网关适配器链路端到端（本轮）

**边界先说清楚**：这里验证的是「前端 `ModbusGatewayAdapter` ↔ 网关 HTTP/WS 契约」这条链路，
**不是厂商协议支持**——不解析 Modbus RTU/TCP 帧，也不模拟西门子 / 三菱 / 欧姆龙任何一家 PLC。
真实 PLC 仍需要厂商网关或协议转换器，把它的接口按下面的契约暴露出来。详见
[docs/deployment.md §10](docs/deployment.md)。

**本地 stub**（`tools/gateway-stub/gateway-stub.mjs`，零第三方依赖，只用 Node 内置 `http` + 最小 WS 帧实现）：

```bash
npm run gateway:stub                                  # 127.0.0.1:8080，WS /ws
node tools/gateway-stub/gateway-stub.mjs --port 8090 --ws-path /ws --token <可选>
```

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查（服务名 / 协议 / 地址映射），连接测试据此判定「无响应 / 协议错误」 |
| GET | `/api/inputs` | 读输入 `X0..X17` |
| GET | `/api/coils?start=&count=` | 读统一线圈空间（`start=0` 读 X、`start=100` 回读 Y） |
| POST | `/api/coils` | 写线圈（前端下发输出：`{ start: 100, values }`） |
| POST | `/api/force` | 强制输入（`{ address: "X0", value: true }` 或 `{ start, values }`） |
| GET | `/api/memory` | 调试快照：I/Q/M 三张表 + 最近日志 |
| POST | `/api/admin/offline` | 模拟网关断开（关 WS，新请求 503） |
| POST | `/api/admin/shutdown` | 进程退出（等价网关掉电） |
| WS | `/ws` | 100ms 推送 `{type:'io', inputs, outputs, scanCount, ts}`；可回写 `{type:'io', outputs}` |

地址映射与前端默认配置一致：`X0..X17 ↔ 线圈 0..17`、`Y0..Y17 ↔ 线圈 100..117`、`M0..M31 ↔ 线圈 200..231`。

**前端行为**：

- 连接 = 先健康检查（判定对面是不是这套网关接口）+ 再按传输方式建通道（HTTP 轮询 / WS 推送）；
- 读输入永远返回缓存，网络 IO 在后台，扫描周期不被阻塞；写输出只在输出映像变化时下发，并每 5 个周期回读 Y 区做一致性校验；
- 连续 3 次 I/O 失败（默认 100ms 轮询 / 800ms 超时）→ 置 `error` → `adapterStore` **自动回退模拟 PLC**，
  顶栏显示「已回退」，Toast 与设置页横幅给出原因，**仿真不暂停、不复位**；
- 设置页可填地址与端口（端口单列，与地址同源），连接测试明确区分 **网关无响应 / 请求超时 / HTTP 错误 / 协议错误 / 配置不合法**；
- 网关恢复后可手动「重新连接」（回退状态也会保留回退来源，按钮不会因为当前是模拟 PLC 而禁用）。

**验收**：`node scripts/gateway-e2e.mjs`（21 条断言，全部通过，总耗时 8.2s；耗时为该条断言自身耗时）：

| # | 断言 | 实测 |
| --- | --- | --- |
| 00 | stub 启动（HTTP + WS） | 189ms |
| 01 | 设置页打开（懒加载 + 骨架） | 面板出现 150ms |
| 02 | 设置页可填地址与端口 | 217ms，端口由地址派生为 18999 |
| 03 | 连接测试识别「网关无响应」 | 185ms（探测本身 32ms），`data-test-kind=unreachable` |
| 04 | 连接测试识别「协议错误」（200 但不是网关 JSON） | 470ms，`data-test-kind=protocol` |
| 05 | 连接测试通过（网关可达 + 协议匹配） | 399ms，服务 `laddermind-gateway-stub` / 协议 `modbus-tcp` |
| 06 | 顶栏显示「真实 PLC 网关 · 已连接」 | 360ms |
| 07–08 | stub 强制 X0 → 前端变量表读到 1 | 795ms / 102ms，`I0.0 = 1` |
| 09 | 前端扫描写 Q0.0 → stub 线圈 100 = 1 | 5ms，Y 区 `100000…` |
| 10 | 停掉 stub → 5s 内转「已回退」 | 588ms（其中回退耗时 **410ms**） |
| 11–13 | 原因可见（Toast / 设置页横幅）+ 仿真继续扫描 | 1ms / 1ms / 157ms，扫描 10 → 14 |
| 14–16 | 重启 stub → 手动重连成功 → I/O 继续可用 | 149ms / 15ms / 210ms，`I0.1 = 1` |
| 18–19 | 切到 WebSocket 传输 → 重连成功 → WS 推送读输入 | 575ms / 207ms，stub 日志 `ws:open`，`I0.2 = 1` |
| 20 | 全流程无前端 JS 运行时错误 | 1ms，0 error（断线期网络噪声 4 条按设计排除） |
| 17 | stub 日志与前端状态条同屏截图 | 499ms，`gateway-stub-log-and-status.png` |

原始记录：[`docs/screenshots/gateway-e2e-result.json`](docs/screenshots/gateway-e2e-result.json)；
截图：[设置页连接成功](docs/screenshots/gateway-settings-connected.png) ·
[断线回退](docs/screenshots/gateway-fallback.png) ·
[重连成功](docs/screenshots/gateway-reconnect.png) ·
[stub 日志 + 状态条同屏](docs/screenshots/gateway-stub-log-and-status.png)。

**遗留 / 不做什么**：不做 Modbus 帧编解码、不做厂商协议、不下载梯形图到 PLC、不读 PLC 内部程序；
生产环境 `/api/admin/*` 必须关闭。真实硬件联调需要另配厂商网关，本仓库只保证「网关接口这一层」的契约与回退行为。

## 三、技术栈与零后端架构
| 项 | 选型 |
| --- | --- |
| 构建 | Vite 5 + TypeScript 5（`strict`） |
| 视图 | React 18 |
| 运行时依赖 | 仅 4 个：`react`、`react-dom`、`mqtt`（远程同步）、`qrcode`（配对二维码），其余全部自研 |
| 样式 | 原生 CSS + CSS 变量令牌，白色主题，无 UI 组件库 / 无 Tailwind / 无 CSS-in-JS |
| 状态 | 自研 ~60 行 `createStore` + `useSyncExternalStore` 选择器订阅 |
| 持久化 | localStorage（带版本号与迁移链）+ 项目 JSON 导入导出 |
| 仿真 | 离散扫描周期引擎：编译器产出 IR，VM 逐条执行（旧解释引擎保留为回退与对拍基线） |
| 部署 | 纯静态 `dist/`，无服务端代码 |

分层与依赖方向：`types` → `utils` / `constants` → `engine` / `compiler` / `st` / `rules` / `ai` / `remote` / `adapters` / `templates` → `store` → `features`。逻辑层不 import 视图层与 store，输入输出都是普通对象，便于单测与替换。

「零后端」的代价与补偿：AI Key 可选（无 Key 走演示 Provider）；远程同步不需要自建服务器（MQTT over WebSocket + 本地 BroadcastChannel 兜底）；数据只存在浏览器本地（导入导出 JSON 作为交换格式）。

### 1. 编译流水线（LD / ST → IR → VM）

```
LadderProject（pous[] · types[] · variables[] · libraries[]）
        │  ① 语义 / 类型检查：地址区、类型匹配、数组边界、UDT 字段、库依赖
        ▼
    IR（类型化三地址指令 + 基本块 + 符号表 + 实例槽 / 临时帧）
        │  ② 发射（emit）
        ├──────────► 指令表 listing      → 工程视图「指令表」（电机模板 62 行）
        ├──────────► 交叉引用 crossRef   → 工程视图「交叉引用」
        ├──────────► 内存映射 memoryMap  → 工程视图「内存映射」
        └──────────► 指纹 fingerprint    → 版本比较 / 编译缓存键
        │  ③ 执行
        ▼
   VM（读输入映像 → CALL/RET + 实例区 + VAR_TEMP → 写输出映像 → T/C/PID/字区）
```

- **唯一编译入口**：`compileProject(project)`。工程视图、VM、版本比较读的是同一份产物，不存在「界面一套、执行一套」。
- **LD 与 ST 同构**：LD 行式模型与 ST 源码都降为同一指令集，VM 不新增执行路径；`node scripts/st-equivalence.mjs` 对同一工艺的 LD / ST 两版逐扫描对拍 31 个扫描 0 差异。
- **确定性**：扫描期不做字符串解析、不分配业务对象；同输入同项目 → 同指纹 → 同指令流。
- **失败保护**：编译有 error 或 VM 运行期抛异常时不执行编译产物，自动回退旧解释引擎并保留仿真。

### 2. 模块表

| 模块 | 职责 | 关键入口 |
| --- | --- | --- |
| `src/types/` | 全量类型契约（项目 / POU / 指令 / 仿真 / 远程 / 库） | `types/index.ts` |
| `src/compiler/` | 语义与类型检查、内存布局、LD 降级、指令表 / 交叉引用 / 内存映射 / 指纹 | `compiler/index.ts` → `compileProject()` |
| `src/ir/` | IR 指令定义、操作码、类型引用 | `ir/ops.ts` |
| `src/st/` | ST 词法 / 语法 / AST / 语义 / 降为 IR | `st/lexer.ts`、`st/parser.ts`、`st/lower.ts` |
| `src/engine/` | 扫描周期、VM、定时器 / 计数器 / PID / 字区、被控对象模型 | `engine/scanCycle.ts`、`engine/vm.ts` |
| `src/features/fbd/` | FBD 自动布局、画布、有限编辑 | `fbd/layout.ts`、`fbd/FbdCanvas.tsx` |
| `src/features/il/` | 指令表 → IL 文本映射（只读） | `il/ilMap.ts` |
| `src/features/engineering/` | 指令表 / 交叉引用 / 内存映射 / 版本比较面板 | `engineering/EngineeringDialog.tsx` |
| `src/library/`、`src/fblib/` | 功能块库打包 / 安装 / 冲突 / 指纹；内建 FB 注册 | `library/*`、`fblib/registry.ts` |
| `src/rules/` | 16 条确定性规则 + 注册表 + 修复器 | `rules/registry.ts` |
| `src/ai/` | Provider（演示 / OpenAI 兼容 / 规则）、上下文、Diff、盲盒教练、反向导师 | `ai/registry.ts` |
| `src/remote/` | 配对会话、传输注册表（MQTT / BroadcastChannel / 本地演示）、权限与急停 | `remote/transports.ts` |
| `src/adapters/` | PLCAdapter 接口、Mock、Modbus 网关适配器、Web Serial 占位 | `adapters/registry.ts` |
| `src/store/` | 切片（project / sim / ui / ai / remote / log / engineering）、持久化、版本快照 | `store/index.ts` |

### 3. 能力边界（三档）

| 档位 | 能力 |
| --- | --- |
| **已实现（可演示）** | IR + 编译器 + VM；多 POU / 功能块 / 实例区 / `VAR_TEMP`；ST 前端（IF/CASE/FOR/WHILE、FB 调用、数组 / UDT）；数组与 UDT 类型系统；TON / TOF / TP / TONR、CTU / CTD / CTUD、比较 / 运算 / 移位 / 转换、PID；LD 可编辑、ST 可编辑、FBD 有限编辑、IL 只读；工程视图（指令表 / 交叉引用 / 内存映射 / 版本比较）；功能块库；16 条规则；AI 三 Provider；盲盒 + 教练；手机远程 + 急停审计；网关适配器链路（stub + e2e） |
| **接口与模拟** | 模拟 PLC 全功能；Modbus 网关只到「适配器契约」（`npm run gateway:stub` + `node scripts/gateway-e2e.mjs` 21 条断言），**不是厂商协议**；Web Serial 接口存在但浏览器不支持时明确提示；AI Key 可选、仅存本地；恒温箱为一阶热模型 |
| **明确不支持** | **SFC 未实现**（页签禁用）；**厂商协议 / Modbus 帧编解码 / 下载梯形图 / 读 PLC 程序**；**FBD 自由布线**；**IL 编辑**；后端 / 数据库 / 登录 / 云同步；真实硬件安全认证；阶段 8 扫描磁带 |

完整三档矩阵与语言支持表见 [docs/submission.md §4](docs/submission.md)。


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
│  ├─ engine/                # 扫描周期引擎：scanCycle / evaluate / timers / counters / pid / wordMath / memory / plantModels
│  ├─ features/              # 功能面板：ladder / simulation / copilot / variables / remote / project / settings / engineering
│  ├─ hooks/                 # useMediaQuery / useSimLoop
│  ├─ remote/                # 远程协议、传输注册表（MQTT / BroadcastChannel / 本地演示）、配对会话
│  ├─ rules/                 # 16 条确定性规则 + 注册表 + 修复器 + 自检用例
│  ├─ store/                 # createStore / 状态切片（project·sim·ui·ai·remote·log·engineering）/ persistence / selectors / actions / 版本快照
│  ├─ styles/                # tokens / reset / base / components / layout
│  ├─ templates/             # 8 个内置示例项目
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
npm run compat:check # 旧 JSON 兼容性断言（v1/v2/v3 → v4 迁移）
npm run qa          # 无头浏览器端到端自检（需本机 Chromium）
npm run gateway:stub # 本地网关 stub（零第三方依赖，默认 127.0.0.1:8080）
npm run gateway:e2e  # 网关适配器链路端到端验收（自动起 stub + 静态服务 + 无头 Chrome）
node scripts/compiler-check.mjs # 多 POU / FB 实例编译断言 + 编译与扫描性能采样
node scripts/shadow-compare.mjs # VM 与旧解释引擎影子对拍（模板随机扫描）
node scripts/st-equivalence.mjs # ST / LD 等价性逐扫描对拍（31 扫描 0 差异）
node scripts/shots-pou.mjs     # 多 POU 截图（需先 npx vite preview --port 4177）
node scripts/shots-st.mjs      # ST 截图
node scripts/shots-arrays.mjs  # 数组 / UDT 截图
node scripts/shots-multilang.mjs # FBD / IL / 库截图 + 25 条断言
node scripts/gateway-e2e.mjs   # 网关 6 张截图 + 21 条断言（与网关 e2e 同脚本）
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

`src/templates/` 内置 12 个模板，覆盖演示与教学所需的正常/异常对照：

| 模板 | 规模 | 用途 |
| --- | --- | --- |
| 电机正反转互锁（默认） | 10 梯级 / 14 变量 | 正反转互锁 + 启动自锁并联支路 + 停止 / 热继电器常闭 + TON 延时指示；3 分钟演示主场景 |
| 功能块多实例：电机正反转（v3） | 2 个 POU：MAIN 3 梯级 + FB_MotorRev 4 梯级 / 11 全局变量 + 8 局部变量 | 把正反转互锁抽成 `FB_MotorRev`，MAIN 里 `motorA` / `motorB` 两个实例复用；演示同一 FB 多实例状态隔离、FB 内部 TON 实例（`revDelay`）按实例存状态、`VAR_TEMP` 每次清零 |
| ST 传送带：定时器 + 状态锁存（v3.x） | MAIN 1 梯级 + `FB_Conveyor` ST 体 15 行 / 10 局部变量 | `FB_Conveyor` 用 ST 实现：`stopTimer(IN := stop AND motor, PT := T#2s)` + IF 故障锁存 + 布尔自锁；MAIN 用梯形图调用，可在 ST 页签直接改代码 |
| 配方存储与料仓位号（v3.x，数组 + UDT） | MAIN ST 体 28 行 / 4 局部变量 / 7 全局变量 | `TYPE Recipe` + `ARRAY[0..3] OF Recipe`；X0/X1 选择配方，QW0/QW1 输出温度 / 时间；`buf[3]` 与全局数组 `MW20[0..3]` 演示常量下标；变量表可展开数组、局部变量可展开 UDT 字段树 |
| LD 传送带：ST 等价对照（v3.x） | MAIN 1 梯级 + `FB_Conveyor_LD` 6 梯级 / 10 局部变量 | 与 ST 模板同一接口、同一扫描顺序的梯形图实现；`node scripts/st-equivalence.mjs` 逐扫描对拍 31 个扫描 0 差异 |
| 传送带延时停止 | 11 梯级 / 13 变量 | 启动 SET 锁存、停止 TON 延时 5s、物料检测、故障锁存与人工复位 |
| 交通灯循环 | 13 梯级 / 14 变量 | 红 8s → 绿 6s → 黄 2s 定时器链、相位标志 M、行人请求锁存 |
| 装箱计数与满箱报警 | 12 梯级 / 11 变量 | I0.0 脉冲 → CTU C0 预设 10 → Q0.0 报警 1.5s → 自复位归零；MW0（ADD）累计总件数；`MW0 >= 20` 比较触点 → Q0.1 |
| 皮带延时停止（TOF/TP） | 10 梯级 / 13 变量 | 停止后 TOF T0 让皮带再运行 3s（断电延时）；物料检测上升沿经 TP T1 输出 0.5s 分拣脉冲；故障锁存与人工复位 |
| 恒温箱 PID 调温 | 4 梯级 / 10 变量 | PID0 以 IW0（箱温）为 PV、MW1=60℃ 为 SP、QW0 为 MV，驱动一阶热模型；X2 切换自动/手动，MW2 为手动输出，演示收敛、限幅与无扰切换 |
| 指令实验台（v2 运算 / TONR） | 11 梯级 / 12 变量 | I0.0 使能后 MW0=MOD、MW2=NEG、MW3=ABS、MW4=CONV、MW5=SHL、MW6=ROL；TONR T0 累计 I0.0 接通时间，断开保持、I0.1 复位 |
| 错误示例：缺少互锁 / 双线圈 | 4 梯级 / 5 变量 | 故意埋入双线圈与缺互锁，用于演示规则检出、Diff 预览与一键修复 |

交通灯仍保留 TON 定时器链而不是改用计数器：相位由**持续时间**决定（红 8s / 绿 6s / 黄 2s），计数器更适合由事件（脉冲个数）驱动的场景；强行用计数器分相位会引入额外时钟源与扫描周期耦合，不利于教学时讲清「时间」与「事件」两类工艺量。装箱模板专门演示计数器 / 比较 / 运算路径。

模板地址同样按 I/Q/M 显示（默认 `I0.0`、`Q0.0`、`M0.0`、`T0`），切换到 X/Y 后显示 `X0`、`Y0`、`M0`、`T0`。

配合 `docs/demo-content.md` 的三组对话剧本（转 ST 并检查互锁 / 为什么 Y0 不亮 / 生成传送带延时停止）使用。

## 八、截图与演示视频

> 全量分类索引（93 张，按主题分组、每张一句说明）：**[docs/screenshots/README.md](docs/screenshots/README.md)**。下面按功能线列入口，避免一堆无说明的图片。
>
> 全部截图来自本仓库当前版本的实际运行界面（阶段 2–7 完成后统一补拍；v2 指令集截图 2026-12-19 在 1440×900 与 390×844 视口实测）。v2 浏览器验收的原始记录见 [docs/v2-acceptance-report.json](docs/v2-acceptance-report.json)。
>
> v5（FBD / IL / 库）的 7 张截图与浏览器断言由 `node scripts/shots-multilang.mjs` 生成：先 `npm run build && npx vite preview --port 4177`，再跑脚本，输出 25 条 PASS/FAIL 与 `docs/screenshots/*.png`。
>
> 网关链路的 6 张截图与 21 条断言由 `node scripts/gateway-e2e.mjs` 自动生成（自带 stub + 静态服务 + 无头 Chrome），原始结果见 [docs/screenshots/gateway-e2e-result.json](docs/screenshots/gateway-e2e-result.json)。

### 演示视频（3 分钟）

| 项 | 内容 |
| --- | --- |
| 线上播放 | **https://lxh407.github.io/LadderMind-AI/video/laddermind-demo-3min.mp4**（`video/mp4`，Pages 静态托管） |
| 仓库文件 | [docs/video/laddermind-demo-3min.mp4](docs/video/laddermind-demo-3min.mp4)（与 `public/video/` 同一文件，供 Pages 构建复制到 `dist/video/`） |
| 规格 | 1440×900 · 30fps · H.264（High / yuv420p / faststart）· 3 分 04 秒（184.0s）· 7.8MB |
| 关键帧 | `docs/video/keyframes/01-overview.png` … `07-mobile-estop.png`（7 张） |
| 录制方式 | `/workspace/submission-video-v3/record.mjs`：选择器 + 文本定位、DOM 事件点击（不用裸坐标）、每步轮询断言、失败重试 ≤3 次并写日志 |
| 断言日志 | [docs/video/assertions.json](docs/video/assertions.json)：86 条（81 PASS / 5 RETRY / 0 FAIL），字幕脚本 [.srt](docs/video/laddermind-demo-3min.srt) |

> 视频在 Pages 上通过 `public/video/laddermind-demo-3min.mp4` 进入 `dist/`；`docs/video/` 是给仓库读者直接点开的副本。两处内容一致，Git 按内容哈希去重，不会把仓库体积翻倍。

### 按功能线的截图入口

| 功能线 | 代表截图 |
| --- | --- |
| 工作台与运行 | [desktop-running.png](docs/screenshots/desktop-running.png) · [capacity-64-rungs.png](docs/screenshots/capacity-64-rungs.png) |
| 编译器与工程视图 | [engineering-listing.png](docs/screenshots/engineering-listing.png) · [engineering-xref.png](docs/screenshots/engineering-xref.png) · [engineering-memory.png](docs/screenshots/engineering-memory.png) |
| 多 POU / ST | [pou-list.png](docs/screenshots/pou-list.png) · [fb-two-instances.png](docs/screenshots/fb-two-instances.png) · [st-editor.png](docs/screenshots/st-editor.png) |
| 语言视图 / 库 | [fbd-motor.png](docs/screenshots/fbd-motor.png) · [il-view.png](docs/screenshots/il-view.png) · [library-conflict.png](docs/screenshots/library-conflict.png) |
| 数组 / UDT | [recipe-template.png](docs/screenshots/recipe-template.png) · [udt-field-tree.png](docs/screenshots/udt-field-tree.png) |
| 指令集 / PID | [v2-pid-convergence.png](docs/screenshots/v2-pid-convergence.png) · [v2-tof-waveform.png](docs/screenshots/v2-tof-waveform.png) |
| 手机远程 | [pairing-desktop.png](docs/screenshots/pairing-desktop.png) · [estop-audit.png](docs/screenshots/estop-audit.png) |
| 网关适配器 | [gateway-settings-connected.png](docs/screenshots/gateway-settings-connected.png) · [gateway-fallback.png](docs/screenshots/gateway-fallback.png) |

下面保留全量清单（与索引文件同源，便于在 GitHub 文件树内直接跳转）：

| 截图 | 场景 |
| --- | --- |
| [gateway-settings-connected.png](docs/screenshots/gateway-settings-connected.png) | 设置页填写网关地址 / 端口并连接成功：状态徽标「已连接」、顶栏「真实 PLC 网关 · 已连接」、测试结果区分「无响应 / 协议错误」 |
| [gateway-fallback.png](docs/screenshots/gateway-fallback.png) | 停掉网关后自动回退：顶栏「已回退」、设置页回退横幅写明原因、Toast 提示，仿真继续运行 |
| [gateway-reconnect.png](docs/screenshots/gateway-reconnect.png) | 网关重启后手动「重新连接」成功，I/O 继续可用 |
| [gateway-stub-log-and-status.png](docs/screenshots/gateway-stub-log-and-status.png) | 同屏：左侧前端状态条，右侧 `gateway-stub` 日志（连接 / 读输入 / 写输出 / 断开 / 重启），下方为 19 条断言 |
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
| [v1-box-counting-running.png](docs/screenshots/v1-box-counting-running.png) | 装箱计数模板运行：C0 计到 10、C0.Q 置位、Q0.0 满箱报警 |
| [v1-counter-table-c.png](docs/screenshots/v1-counter-table-c.png) | 变量表「C 计数」筛选：C0（COUNTER，CV=10）与 C0.Q（BOOL，Q=1）实时值 |
| [v1-word-table.png](docs/screenshots/v1-word-table.png) | 变量表「字区」筛选：MW0（DINT）累计 20 件 |
| [v1-counter-inspector.png](docs/screenshots/v1-counter-inspector.png) | 计数器属性面板：预设值 / 复位输入 / 运行时 CV·PV·Q |
| [v1-compare-inspector.png](docs/screenshots/v1-compare-inspector.png) | 比较触点属性面板：`MW0 >= 20` |
| [v1-math-inspector.png](docs/screenshots/v1-math-inspector.png) | 运算块属性面板：`MW0 := MW0 + 10` |
| [v1-st-code-card-detail.png](docs/screenshots/v1-st-code-card-detail.png) | 代码卡 ST：`CTU(C0, CU := I0.0, RESET := M0.1, PV := 10);` |
| [v1-st-code-card-detail-math.png](docs/screenshots/v1-st-code-card-detail-math.png) | 代码卡 ST：`MW0 := MW0 + 10;` 与 `IF NOT C0.Q AND M0.1 THEN` |
| [v1-st-code-card-detail-bottom.png](docs/screenshots/v1-st-code-card-detail-bottom.png) | 代码卡 ST：`IF MW0 >= 20 THEN` 比较触点 |
| [v1-mobile-counter-edit.png](docs/screenshots/v1-mobile-counter-edit.png) | 手机端计数器编辑：预设值 / 地址输入 44px、无横向溢出 |
| [v1-mobile-compare-edit.png](docs/screenshots/v1-mobile-compare-edit.png) | 手机端比较触点编辑 |
| [v1-mobile-math-edit.png](docs/screenshots/v1-mobile-math-edit.png) | 手机端运算块编辑 |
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
| [recipe-template.png](docs/screenshots/recipe-template.png) | 配方模板运行：X0/X1 切换配方，QW0/QW1 输出温度 / 时间 |
| [variables-array-expanded.png](docs/screenshots/variables-array-expanded.png) | 变量表展开全局数组 `MW20[0..3]`，逐元素实时值 |
| [udt-declaration.png](docs/screenshots/udt-declaration.png) | 局部变量页签内的 TYPE（UDT）声明编辑 |
| [udt-field-tree.png](docs/screenshots/udt-field-tree.png) | 局部变量表展开 UDT 数组字段树（`recipes[0].temp / .time`） |
| [st-array-access.png](docs/screenshots/st-array-access.png) | ST 数组访问：`buf[3]`、`recipes[sel].temp` |
| [ld-array-operand.png](docs/screenshots/ld-array-operand.png) | 梯形图元件属性：运算目标 `buf[3]`（常量下标通过校验） |
| [array-oob-diagnostic.png](docs/screenshots/array-oob-diagnostic.png) | 数组越界诊断：`buf[9]` → E6026 中文提示 |
| [mobile-array-expanded.png](docs/screenshots/mobile-array-expanded.png) | 手机端展开数组 / UDT，无横向溢出、控件 44px |
| [engineering-listing.png](docs/screenshots/engineering-listing.png) | 工程视图 · 指令表：地址 / 操作码 / 操作数 / 区可见性注释 / 来源梯级，搜索与区筛选 |
| [engineering-xref.png](docs/screenshots/engineering-xref.png) | 工程视图 · 交叉引用：Q0.0 的读 / 写 / 标注与引用梯级，只读·只写·未使用过滤 |
| [engineering-memory.png](docs/screenshots/engineering-memory.png) | 工程视图 · 内存映射：各区容量 / 已用 / 实例槽 / 临时槽 / 总字节，实色占用条 |
| [engineering-versions.png](docs/screenshots/engineering-versions.png) | 工程视图 · 版本比较：梯级 + 变量差异摘要与元件级 before/after |
| [engineering-mobile.png](docs/screenshots/engineering-mobile.png) | 手机端工程面板（390×844）：全屏、44px 命中区、无横向溢出 |
| [v2-tof-waveform.png](docs/screenshots/v2-tof-waveform.png) | TOF 断电延时波形：停止后输出再保持 3s 才断开 |
| [v2-tof-off-delay.png](docs/screenshots/v2-tof-off-delay.png) | TOF 延时窗口内：T0 剩余时间与 Y0 仍为 true |
| [v2-tp-single-pulse.png](docs/screenshots/v2-tp-single-pulse.png) | TP 单脉冲：输入断开后脉冲仍保持 PT 宽度 |
| [v2-tp-pulse-panel.png](docs/screenshots/v2-tp-pulse-panel.png) | TP 脉冲面板：脉宽与剩余时间 |
| [v2-tonr-hold-reset.png](docs/screenshots/v2-tonr-hold-reset.png) | TONR 断电保持与复位清零 |
| [v2-math-conversions.png](docs/screenshots/v2-math-conversions.png) | MOD / NEG / ABS / CONV / SHL / ROL 可见用例数值 |
| [v2-pid-convergence.png](docs/screenshots/v2-pid-convergence.png) | PID 恒温箱收敛：PV 由 25.4℃ 跟随 SP=60℃ |
| [fbd-motor.png](docs/screenshots/fbd-motor.png) | FBD · 电机正反转模板：触点块 / OR 汇合块 / 线圈汇点块，列对齐、无导线交叉（100% 缩放） |
| [fbd-multi-instance.png](docs/screenshots/fbd-multi-instance.png) | FBD · 多实例模板：FB 调用块显示 `FB_MotorRev · motorA` 与 fwd/rev/stop/fwdOut/revOut 引脚 |
| [il-view.png](docs/screenshots/il-view.png) | IL 视图（只读）：`CAL / MOVE / LD / AND / JMPC / OUT` 与指令表逐行对应，含只读说明 |
| [library-list.png](docs/screenshots/library-list.png) | 功能块库列表：名称 / 版本 / 来源 / FB·UDT 数量 / 指纹 / 引用徽标与操作 |
| [library-conflict.png](docs/screenshots/library-conflict.png) | 库导入冲突对话框：覆盖 / 另存为新版本 / 取消 三个选项与差值说明 |
| [fbd-mobile.png](docs/screenshots/fbd-mobile.png) | 手机端 FBD（390×844）：语言页签可见、画布可缩放、无横向溢出 |
| [fbd-64-rungs.png](docs/screenshots/fbd-64-rungs.png) | 57 梯级工程的 FBD 全览（`适应` 后首帧 23–32ms） |
| [v2-pid-convergence-panel.png](docs/screenshots/v2-pid-convergence-panel.png) | PID 面板：SP / PV / MV 与 P / I / D 分项 |
| [v2-pid-output-limit.png](docs/screenshots/v2-pid-output-limit.png) | PID 输出限幅：outMax=40 时 MV 钳在 40 并标记「限幅」 |
| [v2-pid-manual.png](docs/screenshots/v2-pid-manual.png) | PID 手动模式：MV 固定为手动值 20 |
| [v2-pid-manual-panel.png](docs/screenshots/v2-pid-manual-panel.png) | PID 手动 / 自动状态面板 |
| [v2-pid-inspector.png](docs/screenshots/v2-pid-inspector.png) | PID 属性面板：Kp / Ki / Kd、采样时间、PV / SP / MV |
| [v2-pid-inspector-panel.png](docs/screenshots/v2-pid-inspector-panel.png) | PID 属性面板：输出限幅与自动切换位 |
| [v2-pid-inspector-bottom.png](docs/screenshots/v2-pid-inspector-bottom.png) | PID 属性面板：MV、自动位、手动输出值 |
| [v2-blindbox-address.png](docs/screenshots/v2-blindbox-address.png) | 盲盒地址归一化：I0.0 与 X0 都接受并回显同一规范地址 |
| [v2-mobile-v2-components.png](docs/screenshots/v2-mobile-v2-components.png) | 手机端新元件选择器：28 项、44px 命中区、无横向溢出 |
| [pou-list.png](docs/screenshots/pou-list.png) | POU 列表：MAIN 与 FB_MotorRev 两个 POU、类型徽标、新建 / 重命名 / 删除，顶栏显示当前 POU |
| [fb-editor-call.png](docs/screenshots/fb-editor-call.png) | 功能块编辑：切到 FB_MotorRev，梯级里是 `revDelay : TON` 调用元件 |
| [pou-local-variables.png](docs/screenshots/pou-local-variables.png) | 局部变量表：VAR_INPUT / VAR_OUTPUT / VAR / VAR_TEMP 分组，实例给出 `MAIN.motorA` 路径提示 |
| [fb-two-instances.png](docs/screenshots/fb-two-instances.png) | 两实例状态：按 I0.0 与 I0.3 后 `Q0.0=1 / Q0.2=1`，两实例互不影响 |
| [fb-single-step-trace.png](docs/screenshots/fb-single-step-trace.png) | 单步跨 POU：调用轨迹显示「进入 / 返回 MAIN 与 FB_MotorRev 第 N 梯级」 |
| [xref-cross-pou.png](docs/screenshots/xref-cross-pou.png) | 跨 POU 交叉引用：每条引用标注 POU，可按 POU 过滤 |
| [listing-pou-filter.png](docs/screenshots/listing-pou-filter.png) | 指令表 POU 列与 POU 过滤 |
| [mobile-pou-switch.png](docs/screenshots/mobile-pou-switch.png) | 手机端切换 POU（390×844）：44px 控件、无横向溢出 |
| [st-editor.png](docs/screenshots/st-editor.png) | ST 编辑器：页签切换、行号、等宽文本域、0 error / 0 warning |
| [st-diagnostics.png](docs/screenshots/st-diagnostics.png) | ST 语法错误：第 4 行红色高亮 + 诊断列表「IF 缺少 THEN」与行列号，点击可跳行 |
| [st-template-run.png](docs/screenshots/st-template-run.png) | ST 模板运行：启动 2s 后 `Q0.0=1`、故障后 `Q0.1=1`，代码为零修改的 ST 体 |
| [ld-to-st-diff.png](docs/screenshots/ld-to-st-diff.png) | LD → ST 转换 Diff 预览：+25 / -1 行，确认后才切换体语言 |
| [st-mobile.png](docs/screenshots/st-mobile.png) | 手机端 ST（390×844）：页面横向溢出 0，工具栏 / 诊断命中区 ≥44px |
| [st-equivalence.png](docs/screenshots/st-equivalence.png) | ST / LD 等价性对拍输出：31 个扫描全 YES、200 行 ST 编译耗时、93/93 断言通过 |

## 九、文档索引

| 文档 | 内容 |
| --- | --- |
| [docs/design.md](docs/design.md) | 阶段 0 架构设计：技术约束、数据模型、四窗口与五 Tab、编辑器、扫描引擎、AI、远程、规则、性能预算、阶段计划与验收点 |
| [docs/demo-content.md](docs/demo-content.md) | 演示内容包：3 组 AI 对话剧本、错误示例诊断、规则用例表、手机远程旁白、3 分钟评委脚本 |
| [docs/feature-fault-blind-box.md](docs/feature-fault-blind-box.md) | 阶段 6：故障注入盲盒 + AI 排障教练（5 拍训练闭环、评分、复盘报告） |
| [docs/feature-reverse-socratic-tutor.md](docs/feature-reverse-socratic-tutor.md) | 阶段 7：反向苏格拉底导师（AI 扮演学不懂的同学、知识点标签、盲区卡片） |
| [docs/submission.md](docs/submission.md) | 大赛提交材料清单：赛道、主张、演示脚本、三档能力矩阵、技术要点、截图分类、开发过程记录表 |
| [docs/screenshots/README.md](docs/screenshots/README.md) | 截图分类索引（93 张，按工作台 / 规则 / 编译器 / 多 POU / ST / 数组 / 语言视图 / 指令集 / 手机 / 网关分组） |
| [docs/video/laddermind-demo-3min.mp4](docs/video/laddermind-demo-3min.mp4) | 3 分钟演示视频（1440×900 / 30fps / H.264），关键帧在 `docs/video/keyframes/` |
| [docs/deployment.md](docs/deployment.md) | 部署指南：Nginx / Vercel / GitHub Pages、base 推导、环境变量与 AI Key 风险；§10 为**网关适配器链路验证**（stub 接口、地址映射、e2e、厂商协议边界） |
| [docs/compat-report.md](docs/compat-report.md) | 旧数据兼容性报告：v1/v2 → v3 迁移、I/Q ↔ X/Y 映射断言 |
| [docs/rules-report.md](docs/rules-report.md) | 规则自检与性能报告：16 条规则断言、地址等价性、64×16 扫描实测 |
| [docs/compiler-and-instruction-set.md](docs/compiler-and-instruction-set.md) | IR / 指令集 / 扫描确定性契约设计，附 v1 + v2 指令实现进度、v3 多 POU / 功能块的调用约定、实例区与 `VAR_TEMP` 规则、诊断码（附录 A.1） |
| [docs/vm-shadow-report.md](docs/vm-shadow-report.md) | VM 影子对拍报告：场景、扫描数、差异数、每条差异的判定与依据、性能 |
| [docs/v2-acceptance-report.json](docs/v2-acceptance-report.json) | v2 浏览器验收原始记录：TOF/TP/TONR、数学转换、PID 收敛与限幅、盲盒地址归一化、手机端新元件 |
