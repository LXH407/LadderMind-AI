# 大赛提交材料清单 · LadderMind AI

> 本文件是提交材料的**唯一入口**，与 `docs/design.md`、`docs/demo-content.md`、`docs/compiler-and-instruction-set.md`、`docs/vm-shadow-report.md` 保持同一口径。
> 能力表述分三档：**已实现（可演示）** / **接口与模拟** / **明确不支持**。凡未实现的能力不作可用性承诺。

## 1. 基本信息

| 项 | 内容 |
| --- | --- |
| 项目名称 | LadderMind AI（中文：梯形图智能工作台） |
| 赛道 | **学习科研** |
| 一句话定位 | 一个浏览器标签页里的 PLC 梯形图智能工作台：写梯形图 / ST、编译成 IR 后在 VM 上跑真实扫描周期、让 AI 读懂并改写程序，再用手机接管现场。 |
| 一句话主张 | **一块屏幕写逻辑，一部手机到现场——让 PLC 学习第一次像在玩，而不是在背。** |
| 技术形态 | 纯前端单页应用，零后端、零数据库、零登录，`dist/` 静态托管 |
| 运行时依赖 | 仅 4 个：`react`、`react-dom`、`mqtt`（远程同步）、`qrcode`（配对二维码） |
| 当前版本 | `0.1.0`。阶段 1–7 完成；在此基础上已落地 **IR + 编译器 + VM**、**多 POU / 功能块**、**ST 前端**、**数组 / UDT**、**FBD / IL 视图**、**功能块库**、**工程视图**、**网关适配器链路** |
| 代码仓库 | https://github.com/LXH407/LadderMind-AI （公开） |
| 公开访问链接 | **https://lxh407.github.io/LadderMind-AI/** （GitHub Pages，`main` 推送自动部署；首页 gzip 187KB） |
| 演示视频 | [仓库内 MP4](video/laddermind-demo-3min.mp4) ｜ **https://lxh407.github.io/LadderMind-AI/video/laddermind-demo-3min.mp4** （184s / 1440×900 / 30fps / 7.8MB；关键帧与断言日志见 `docs/video/`） |

## 2. 一句话主张展开（评委 15 秒版）

PLC 教学长期停在「看教材、抄梯形图、猜运行结果」：教材上的梯形图不会动，学生的错误逻辑没有成本，真实 PLC 又太贵、太危险。LadderMind AI 把梯形图 / ST 编辑、真实的编译流水线（IR + 编译器 + VM）、AI Copilot 与手机远程操作放进同一个浏览器标签页——不用装软件、不用 API Key、不用连真实设备，就能写完就编译、编译就跑、跑错立刻看见、看不懂就追问，最后把操作端交给手机模拟现场。

## 3. 3 分钟演示脚本（与 `docs/video/laddermind-demo-3min.mp4` 逐段对应）

| 时间 | 展示内容 | 关键动作 | 一句关键话术 |
| --- | --- | --- | --- |
| 0:00–0:20 | 四窗口全貌 + 顶栏 | 梯形图 / 仿真 / Copilot / 变量表同屏；顶栏「模拟 PLC」；离线徽标 | 「纯前端、无后端、无 Key 也能跑：四个窗口共享同一份工程状态。」 |
| 0:20–0:50 | 电机正反转互锁 | 运行 → 按 I0.0 → Q0.0 得电、电机动画；暂停 → 单步一个完整扫描；变量表高亮 Q0.0 | 「同一扫描内读输入、逐梯级求值、刷新输出——点一下 I0.0，Q0.0 立刻吸合。」 |
| 0:50–1:20 | 错误示例 + 规则 + Diff | 载入错误示例 → 3 条 error 标红 → 定位 → 一键修复 → Diff 预览 → 应用 → 复检 0 error | 「它先指出双线圈和缺互锁，再把改动摆成 Diff；我不点应用，它绝不改我的程序。」 |
| 1:20–1:50 | 工程视图 | 打开「工程」→ 指令表 **62 行**（电机模板）→ 交叉引用 Q0.0 的读 / 写 → 内存映射各区占用 | 「这不是画出来的表，是 `compileProject()` 编译出来的指令表，和 VM 执行的是同一份产物。」 |
| 1:50–2:15 | ST 与多 POU | 载入多实例模板 → 选 `FB_MotorRev` → 转为 ST 体（Diff 确认）→ 改一行 → 保存编译 0 error → 两个实例 Q0.0 / Q0.2 独立 | 「梯形图和 ST 编译到同一套 IR；同一个 FB 的两个实例，状态彼此隔离。」 |
| 2:15–2:40 | PID 闭环 | 载入恒温箱模板 → 运行 → I0.2 切自动 → PV 从 25℃ 上升、MV 回落 | 「PID 不是画个曲线：采样、限幅、抗饱和都在 VM 里逐扫描执行。」 |
| 2:40–3:00 | 手机远程 | 生成配对码 → 手机连接 → 置位 I0.0 → 电脑端来源列「手机远程」→ 手机急停 → 两端横幅 | 「操作端交给手机：扫码、置位，电脑立刻亮；急停一按，两端同时断开并留存审计。」 |

> 盲盒 / 教练三问与 PID 为二选一：视频正文演示 PID（画面更清楚），盲盒与教练追问以字幕带过，截图见第 6 节。
>
> 录制的每一步都有轮询断言（Q0.0=1、Diff 弹窗可见、指令表 62 行、ST 编译 0 error、PID PV 上升、来源列、急停横幅），失败重试 ≤3 次并写日志。最终 86 条断言：81 PASS / 5 RETRY / 0 FAIL；断言日志 [video/assertions.json](video/assertions.json)，7 张关键帧在 [video/keyframes/](video/keyframes/)，交付副本在 `/workspace/submission-video-v3/`。

## 4. 能力矩阵（三档）

### 4.1 已实现（可演示）

| 领域 | 能力 | 入口 / 证据 |
| --- | --- | --- |
| 编辑 | 四窗口桌面工作台；64 梯级 × 24 元件；28 类元件（触点 / 线圈 / SET / RESET / 定时器 / 计数器 / 比较 / 运算 / 移位 / 转换 / PID / FB 调用 / 互锁） | 左窗口；`docs/screenshots/desktop-running.png`、`capacity-64-rungs.png` |
| 执行 | **IR + 编译器 + VM**：默认编译后执行，旧解释引擎保留为 `useVm:false` 回退与影子对拍基线 | `src/ir/`、`src/compiler/`、`src/engine/vm/`；[vm-shadow-report.md](vm-shadow-report.md) |
| 多 POU | PROGRAM / FUNCTION_BLOCK / FUNCTION；变量作用域；`CALL` / `RET`；实例区 `MAIN.motorA.revDelay`；`VAR_TEMP` 每扫描清零 | POU 栏 + 局部变量页签；`fb-two-instances.png`、`pou-local-variables.png` |
| ST 前端 | 赋值、IF/ELSIF、CASE、FOR、WHILE、RETURN/EXIT、FB 调用、FUNCTION 返回值；ST 体与 LD 体编译到**同一指令集**，VM 不新增路径 | `src/st/`；`st-editor.png`、`st-diagnostics.png`；`node scripts/st-equivalence.mjs` 31 扫描 0 差异 |
| 类型系统 | 项目级 `TYPE`（UDT）、一维 `ARRAY[lo..hi]`、字段布局与 16B 对齐、`INDEX_ADDR` / `LOAD_IDX` / `STORE_IDX`；常量越界 E6026、运行期钳制 R3001 | `recipe-template.png`、`udt-field-tree.png`、`array-oob-diagnostic.png` |
| 指令集 | TON / TOF / TP / TONR、CTU / CTD / CTUD、比较、四则 / MOD / NEG / ABS / CONV / 移位 / 循环移位、PID | `v2-*` 截图；[compiler-and-instruction-set.md](compiler-and-instruction-set.md) |
| 语言视图 | **LD 可编辑**、**ST 可编辑**、**FBD 可编辑（有限：自动布局 + 改 FB 引脚 / 删块 / 定位）**、**IL 只读**（与指令表逐行对应，可复制 / 导出 `.il`）；**SFC 未实现**（页签禁用并写明） | 编辑区页签；`fbd-motor.png`、`il-view.png` |
| 工程视图 | 指令表（电机模板 **62 行**）、交叉引用（Q0.0 读 / 写、跨 POU）、内存映射（各区容量 / 已用 / 实例槽 / 临时槽 / 字节）、版本快照比较（本地最多 10 个） | 顶栏「工程」；`engineering-listing.png`、`engineering-xref.png`、`engineering-memory.png`、`engineering-versions.png` |
| 功能块库 | 自定义 FB + UDT 打包 JSON（名称 / 版本 / 依赖 / 指纹）；导出 / 导入 / 冲突三选（覆盖 / 另存新版本 / 取消）/ 删除；E8001 / E8002 / W8001–W8003 | 顶栏「库」；`library-list.png`、`library-conflict.png` |
| 规则引擎 | 16 条确定性规则，扫描**所有 POU 的 LD 体与 ST 体**；每条可定位；可修复项统一产出 Diff | Copilot「逻辑检查」；[rules-report.md](rules-report.md) |
| AI | 演示模式（离线）/ OpenAI 兼容 / 规则引擎三个 Provider；四类结构化卡片；任何写入先 Diff 再应用；无 Key 不弹错 | Copilot；`copilot-demo-mode.png`、`copilot-diff-preview.png` |
| 教学闭环 | 故障盲盒（seed 可复现）+ 确定性判定 + 复盘报告；反向苏格拉底导师 + 知识盲区卡 | `blindbox-running.png`、`blindbox-debrief.png`、`tutor-dialog.png` |
| 手机远程 | 同一份工程数据；MQTT over WebSocket / 同浏览器 BroadcastChannel / 本地演示三通道；配对码 + 二维码；首次控制需电脑允许；急停双记录 | `pairing-desktop.png`、`mobile-remote-connected.png`、`estop-audit.png` |
| 地址与迁移 | 内部规范 X/Y + 显示 I/Q 可切换；输入 `X0` 归一化 `I0.0`；项目 JSON v3 与 localStorage 迁移链 | `address-iec-iq.png`、[compat-report.md](compat-report.md) |
| 质量基线 | `npm run build` 0 error；`npm run qa` 47 项 0 FAIL；首屏 JS gzip 187KB（门禁 <200KB） | §7 开发记录；[deployment.md](deployment.md) |

### 4.2 接口与模拟（可运行，但不等于真实产线）

| 能力 | 已做到什么 | 边界 |
| --- | --- | --- |
| PLC 适配器 | 模拟 PLC（Mock）全功能；顶栏三态；连接失败自动回退并显示原因 | 真实适配器只到「网关适配器契约」这一层 |
| 网关链路 | `tools/gateway-stub/`（零依赖 HTTP + WebSocket + 断线开关）+ `node scripts/gateway-e2e.mjs`，无头浏览器断言连接 / 读输入 / 写输出 / 断线回退 / 重启重连 / WS 通道切换，21 条全过 | **验证的是网关适配器契约，不是厂商协议**；不做 Modbus 帧编解码、不下载梯形图、不读 PLC 内部程序 |
| Web Serial | 适配器接口与设置页参数齐备 | 浏览器不支持时明确显示「Web Serial（不支持）」，不伪装成功 |
| AI Provider | OpenAI 兼容端点可填自备 Key，Key 仅存本地 | 无服务端代理；无 Key / 断网时降级演示模式 |
| 被控对象 | 电机、传送带、交通灯、一阶热模型（恒温箱） | 教学用轻量模型，不是真实热力学 / 机械动力学 |
| 远程传输 | 公网 MQTT over WebSocket + 本地兜底通道 | 公共 Broker 可用性不受本项目保证；不提供账号体系与云端存档 |

### 4.3 明确不支持

| 项 | 说明 |
| --- | --- |
| **SFC（顺序功能图）** | 未实现。页签置灰并标注「SFC 未实现，不做占位图」 |
| **厂商协议** | 不支持西门子 / 三菱 / 欧姆龙等厂商协议，不做协议逆向 |
| **Modbus 帧编解码 / 真实 PLC 读写** | 不实现；网关层只到适配器契约 |
| **FBD 自由布线** | FBD 是 LD 模型的自动布局 + 有限编辑，不是自由画布 |
| **IL 编辑** | IL 只读，编辑请用 LD 或 ST |
| **后端 / 数据库 / 登录 / 云同步** | 纯前端，数据只在浏览器本地（JSON 导入导出作为交换） |
| **真实硬件安全认证** | 教学演示用途，不得直接用于生产安全回路 |
| **阶段 8 扫描磁带** | 规划中，本期不实现、不在演示中承诺 |

### 4.4 语言支持一览

| 语言 | 视图能力 | 编译 | 说明 |
| --- | --- | --- | --- |
| LD（梯形图） | **可编辑** | 编译到 IR | 运行中锁定结构编辑 |
| ST（结构化文本） | **可编辑** | 编译到 IR | 语法 / 语义诊断带行列号与错误行高亮；LD→ST 转换需 Diff 确认 |
| FBD（功能块图） | **可编辑（有限）** | 由 LD 模型布局 | 可改 FB 引脚、删块、点击定位回 LD；自由布线未实现 |
| IL（指令表语言） | **只读** | 与指令表同源 | 可复制 / 导出 `.il`，不参与编辑 |
| SFC（顺序功能图） | **未实现** | — | 页签禁用 |

## 5. 技术方案要点

| 维度 | 方案 |
| --- | --- |
| 前端栈 | Vite 5 + React 18 + TypeScript 5（`strict`），原生 CSS + CSS 变量令牌，无 UI 库 |
| 状态管理 | 自研 `createStore`（~60 行）+ `useSyncExternalStore`，切片 project / sim / ui / ai / remote / log / engineering，选择器粒度控制重渲染 |
| 编译流水线 | `LadderProject` + `Pou[]` → 语义与类型检查 → IR（三地址指令 + 基本块 + 符号表）→ 指令表 / 交叉引用 / 内存映射 / 指纹。编译器是**唯一编译入口**，VM 与工程视图读同一份产物 |
| 执行 | 离散扫描周期：读输入 → 逐 POU 执行（CALL/RET、实例区、`VAR_TEMP` 帧）→ 写输出 → 更新定时器 / PID；默认 VM 执行，旧解释器保留为回退与对拍基线 |
| 语言前端 | LD 行式模型（串并联树）；ST 手写词法 / 语法 / 语义 → 降为 IR；FBD 由 LD 自动布局；IL 由指令表映射。四种视图共享同一项目模型 |
| 类型系统 | 项目级 `TYPE`、`ARRAY[lo..hi]`、UDT 字段布局与对齐；数组下标常量编译期校验、运行期钳制 |
| 规则引擎 | 16 条确定性规则，注册表式接入、纯函数、单条异常隔离；覆盖所有 POU；结果统一产出 `AIDiff` |
| 数据模型 | `LadderProject`（schemaVersion + pous + types + variables + libraries）为唯一真相；localStorage 带版本号与迁移链；JSON 信封 v3 可导入导出 |
| 部署 | 纯静态 `dist/`：GitHub Pages（Actions 自动构建、base 自适应子路径）、Nginx、Vercel 三处兼容 |
| 质量基线 | 全局 / 面板级错误边界、操作审计、离线可用、键盘可达性、首屏 gzip < 200KB、`npm run qa` 阻断 / 严重 0 |

## 6. 截图清单

完整分类索引见 **[screenshots/README.md](screenshots/README.md)**（按主题分组，每张一句说明）。这里只列各类入口：

| 分类（共 93 张） | 数量 | 代表截图 | 对应演示段落 |
| --- | --- | --- | --- |
| 工作台、布局与地址 | 10 | `desktop-1366x768.png`、`desktop-running.png`、`capacity-64-rungs.png` | 0:00–0:50 |
| 规则、AI 与教学闭环 | 6 | `copilot-diff-preview.png`、`blindbox-running.png`、`blindbox-debrief.png` | 0:50–1:20、2:15–2:40 |
| 编译器与工程视图 | 6 | `engineering-listing.png`、`engineering-xref.png`、`engineering-memory.png`、`engineering-versions.png` | 1:20–1:50 |
| 多 POU 与功能块 | 7 | `pou-list.png`、`fb-two-instances.png`、`fb-single-step-trace.png` | 1:50–2:15 |
| ST 语言前端 | 8 | `st-editor.png`、`st-diagnostics.png`、`st-equivalence.png` | 1:50–2:15 |
| 数组与 UDT | 8 | `recipe-template.png`、`udt-field-tree.png`、`array-oob-diagnostic.png` | 能力矩阵 |
| 语言视图 FBD / IL 与库 | 7 | `fbd-motor.png`、`fbd-multi-instance.png`、`il-view.png`、`library-conflict.png` | 1:20–2:15 |
| 指令集 v1：计数器 / 比较 / 运算 | 12 | `v1-box-counting-running.png`、`v1-counter-inspector.png` | 能力矩阵 |
| 指令集 v2：定时器 / 数学 / PID | 16 | `v2-tof-waveform.png`、`v2-pid-convergence.png`、`v2-pid-output-limit.png` | 2:15–2:40 |
| 手机端与远程 | 7 | `mobile-remote-connected.png`、`pairing-desktop.png`、`estop-audit.png` | 2:40–3:00 |
| 网关适配器链路 | 6 | `gateway-settings-connected.png`、`gateway-fallback.png`、`gateway-reconnect.png` | 能力边界 |

> 所有截图均由脚本在当前版本实测生成（`node scripts/shots-*.mjs`、`node scripts/gateway-e2e.mjs`），不是设计稿。

## 7. 开发过程记录表

> 每阶段结束时填写：Session ID 用于证明过程可追溯，验收结论写明「通过 / 有条件通过 / 未通过」并附一句依据。

| 阶段 | 范围 | TRAE Session ID | 验收结论 | 完成日期 |
| --- | --- | --- | --- | --- |
| 阶段 0 | 架构设计文档（`docs/design.md`） | `6b256a1ce54caebf1b1b98dd` | 已验收（四区数据流 / 引擎 / 远程 / 适配器接口锁定） | 2026-12-19 |
| 阶段 1 | 骨架、四窗口、五 Tab、变量表、持久化 | `6b256a74aa9dbb2a45b8b46f` | 已验收（QA-F1/F3/F4 + 七断点布局全绿） | 2026-12-19 |
| 阶段 2 | 行式编辑器、扫描引擎、变量联动、动画 | `6b256e2a95e826f5f558c7e7` | 已验收（QA-F2/F5/F7 扫描与联动通过） | 2026-12-19 |
| 阶段 3 | AI Copilot、快捷指令、卡片、Diff、规则引擎 | `6b256fdafc2f6b4116d72d33` | 已验收（诊断卡定位 + Diff 一键修复走通） | 2026-12-19 |
| 阶段 4 | 配对码、MQTT 同步、远程控制、急停与审计 | `6b256fe3e9726952470bf2cc` | 已验收（双标签页配对、手机远程写 X0、急停审计通过） | 2026-12-19 |
| 阶段 5 | 适配器扩展、导入导出、部署与演示脚本 | `6b25765ab59f574a2f6b33d5` | 已验收（顶栏三态 + 回退标记 + 导入导出通过） | 2026-12-19 |
| 阶段 6 | 故障盲盒 + AI 排障教练 | `6b257662ceca3dcabd090396` | 已验收（seed 20261219 三轮追问 + 根因提交 + 复盘导出） | 2026-12-19 |
| 阶段 7 | 反向苏格拉底导师 | `6b2573e5e54caebf1b1b9a03` | 已验收（对话流 + 盲区卡在 Copilot「教 AI」内可用） | 2026-12-19 |
| 规则引擎线 | 16 条静态规则、定位高亮、一键修复 | `6b256e3e929f6c055b5ce2ce` | 已验收（错误示例规则灯标红 → 定位 → Diff 修复） | 2026-12-19 |
| 演示内容包 | 示例场景、演示剧本、盲盒候选故障 | `6b256d77b59f574a2f6b3336` | 已验收（十二个模板 + 演示脚本可复现） | 2026-12-19 |
| 创意线 | 创新点探索与取舍（盲盒 / 反向导师） | `6b257019e575f51915b96699` | 已验收（两项创新点均落地为可用功能） | 2026-12-19 |
| QA 验收线 | 自动验收脚本、七断点、可访问性 | `6b256f743383739c332040ab` | 已验收（`npm run qa` 阻断 / 严重 0，脚本见 `scripts/qa/run-qa.mjs`） | 2026-12-19 |
| 地址 / 容量改造 | I/Q/M 地址体系、64 梯级容量、示例扩容、迁移与兼容 | `6b2566591c2e864da26db07f` | 已验收（`npm run qa` 全 PASS；rules/compat 断言通过；线上重部署） | 2026-12-19 |
| 材料收口 + 视频 v3 | 能力矩阵、截图索引、3 分钟演示视频重录与 Pages 在线播放 | `6b2566591c2e864da26db07f` | 已验收（`build` 0 error、`qa` 0 FAIL、视频参数与关键帧自检通过） | 2026-12-19 |

## 8. 仍需人工补充的材料项

| # | 材料 | 说明 | 阻塞方 |
| --- | --- | --- | --- |
| 1 | ~~真实仓库地址与线上访问链接~~ | **已完成**：https://github.com/LXH407/LadderMind-AI ｜ https://lxh407.github.io/LadderMind-AI/ | — |
| 2 | ~~各阶段 Session ID 与验收结论~~ | **已完成**：见第 7 节 | — |
| 3 | ~~阶段 2–7 的功能截图~~ | **已完成**：见第 6 节与 [screenshots/README.md](screenshots/README.md) | — |
| 4 | ~~3 分钟演示录屏~~ | **已完成**：[docs/video/laddermind-demo-3min.mp4](video/laddermind-demo-3min.mp4)，Pages 在线播放 | — |
| 5 | 团队成员信息 / 指导教师 / 联系方式 | 大赛表单要求，仓库内不存放个人隐私信息 | 需要用户提供 |
| 6 | 封面图与项目海报（可选） | 用于展示页首图 | 需要设计产出 |
