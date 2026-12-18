# LadderMind AI 阶段 8+ 功能创意线：可倒带的 PLC 与十种候选机制

> 文档版本：v1.0（2026-12-19）
> 文档性质：**只做功能创意与设计，不含实现代码**；本轮不修改任何既有源码与文档。
> 约束基线：纯前端（Vite + React + TS + 原生 CSS）、无后端 / 无数据库 / 无登录、桌面四窗口 + 手机五 Tab、断网可完整演示、演示不需要真实硬件与 API Key。
> 结论先行：**最值得先做 C1「扫描磁带」**；第二名 **C2「时序考古」**；两者共用同一套「扫描帧记录」底座。

## 目录

- 0 阅读指引
- 1 约束与「新机制」的判定标准
- 2 创意池：十个候选（C1–C10）
- 3 筛选：评分矩阵、竞品对照、淘汰理由
- 4 深挖 A：C1 扫描磁带（交互、状态机、落位、数据结构、接口、性能、验收、演示、阶段）
- 5 深挖 B：C2 时序考古（题目、判分、状态机、落位、数据结构、验收、演示、阶段）
- 6 落地建议：先做哪一个、MVP 与完整版边界
- 7 评委问答预案
- 8 阶段排期与文件冲突总结
- 9 附录：评分计算、术语、竞品清单、变更记录
- 10 本轮结论摘要

---

## 0. 阅读指引

### 0.1 本文回答什么

1. 在 LadderMind AI 现有能力之上，能不能长出**市场上此前没有、或没有以这种机制组合出现**的功能？
2. 如果有十个候选，哪一个**在评委三分钟内能被看懂**、且**实现成本可控**？
3. 选定的一到两个概念，具体怎么落到现有架构里：界面放哪、数据长什么样、跟引擎 / 规则 / Copilot / 远程 / 模板注册表怎么接、性能边界在哪、坏了怎么兜底、怎么验收、怎么演示、排在哪个阶段。

### 0.2 与既有文档的关系

| 文档 | 覆盖范围 | 本文关系 |
| --- | --- | --- |
| [design.md](design.md) | 阶段 0 架构、阶段 1–5 设计 | 本文只消费其契约，不修改其决策 |
| [feature-fault-blind-box.md](feature-fault-blind-box.md) | 阶段 6 故障盲盒 + AI 排障教练 | 本文不覆盖；C1 可作为其复盘证据源（可选集成） |
| [feature-reverse-socratic-tutor.md](feature-reverse-socratic-tutor.md) | 阶段 7 反向苏格拉底导师 | 本文不覆盖；C1 的因果链与其知识点标签可互相引用 |
| 本文 | 阶段 8+ 候选池 | 只新增概念与阶段 8 设计，不回改前 7 阶段 |

### 0.3 新颖度的写法约定（重要）

- 本文**不使用**「全球首创」「业界第一」这类无法举证的表述。
- 统一使用可辩护表述：**「未检索到同类机制」**、**「在公开资料范围内未见」**、**「与 X 的差异在于 Y」**。
- 每个概念都列出**已知同类**（TIA Portal / CODESYS / PLCSIM / Factory IO / PLC Fiddle / LogixPro / MCGS / PLCverif 等），并明确「它们已经做到了什么」与「本概念的差异是什么」。
- 竞品判断以公开资料与 2024–2026 版本为参照，**未做穷尽检索**；答辩时应主动说明这一点，而不是把「没搜到」说成「不存在」。

### 0.4 十个概念速览

| 编号 | 名字 | 一句话 | 机制家族 | 综合排名 |
| --- | --- | --- | --- | --- |
| C1 | 扫描磁带（ScanTape） | 把每一个扫描周期录成可倒放、可对比、可追问的「磁带」 | 时间旅行调试 | 1 |
| C2 | 时序考古（Waveform Archaeologist） | 给一段 I/O 波形，让学生反推出能产生它的梯形图 | 逆向题 / 等价判定 | 2 |
| C3 | 反例猎手（Counterexample Hunter） | 用有界状态搜索找出「两个输出真能同时亮」的最短反例 | 形式化 / 存在性证明 | 3 |
| C4 | 假设沙盘（What-if Sandbox） | 在变量表上做非破坏的「假设 X0 常亮」推演并对比分叉 | 反事实仿真 | 6 |
| C5 | 造物台（Plant Forge） | 学生先搭一个传送带 / 机械手，再为它写控制逻辑 | 被控对象建模 | 7 |
| C6 | 图上追问（Ask the Rung） | 直接在梯形图元件上就地提问，答案锚定到帧与拓扑 | 锚定问答 | 8 |
| C7 | 事故剧场（Incident Theater） | 把真实事故案例放成可暂停、可分叉重跑的时间线 | 案例回放 | 4 |
| C8 | 扫描声景（Scan Sonification） | 用节拍与不协和音表达扫描阶段和互锁冲突 | 声音化 | 5 |
| C9 | 同机审查（Shared PLC Studio） | 同学 / 老师同时接入同一台虚拟 PLC 并留下审查批注 | 多人协作 | 10 |
| C10 | 变更考古（Ladder Blame） | 追出「哪一次编辑引入了这条规则问题」 | 语义版本归因 | 9 |

> 排名口径见第 3 章评分矩阵；排名不是「好坏」，而是「本轮先做谁」的排序。

---

## 1. 约束与「新机制」的判定标准

### 1.1 不可违背的硬约束

| 约束 | 对创意的直接限制 |
| --- | --- |
| 纯前端、无后端、无数据库、无登录 | 不能依赖账号、云端存储、服务端渲染、服务端推理；多人能力必须有「无服务器」路径 |
| 断网可完整演示 | 所有核心路径不得请求 CDN、字体、模型 API；演示数据必须随包发布 |
| 无 API Key 也能跑 | AI 只能是增强项；确定性逻辑必须能独立给出结论 |
| 无真实硬件 | 所有 I/O 来自 MockPLCAdapter 或本地脚本；不能把「接 PLC」当卖点 |
| 桌面四窗口 / 手机五 Tab | 不新增第五个桌面窗口、不新增第六个手机 Tab；新功能必须嵌进既有容器 |
| 引擎语义已锁定 | 输入映像冻结、逐梯级求值、扫描末刷新输出、TON 按 stepMs 累加；新功能不得改变这四条 |
| 性能预算 | 单次扫描默认 < 2ms、上限规模 < 12ms；输入反馈 ≤ 100ms；不得因新功能让扫描掉帧 |

### 1.2 什么才算「新机制」

不是加一个按钮、换一套配色、把聊天框挪个位置。本文用四条标准筛选，**至少满足两条**才进入创意池：

1. **新的时间粒度**：把「扫描周期」而不是「秒」当作可操作、可回放、可比较的单位。
2. **新的交互对象**：学生操作的不再是「项目文件」，而是「某一帧的映像」「一段波形」「一个被造出来的对象」「一条反例路径」。
3. **新的验证方式**：不再只靠规则模式匹配或老师肉眼，而是靠逐帧比对、状态搜索、反例见证、等价样本。
4. **新的协作面**：同学 / 老师能在同一台虚拟 PLC 的同一帧上留下可定位的意见。

按这四条，纯 UI 改良（例如「把变量表做成卡片」「给 Copilot 加语音」）不进入候选池。

### 1.3 评分口径

六个维度，1–5 分，加权百分制：

| 维度 | 权重 | 5 分含义 | 1 分含义 |
| --- | --- | --- | --- |
| 新颖度 | 20% | 未检索到同类机制，且不是既有产品的排列组合 | 市面上普遍存在，只是换了皮 |
| 教学价值 | 25% | 能讲清一个「没有它就讲不清」的 PLC 概念 | 只是让界面更好看 |
| 架构契合度 | 20% | 复用现有 engine / rules / store / 注册表，几乎不改契约 | 需要推翻现有数据流或引入后端 |
| 实现成本 | 15% | 新增文件为主，改动 < 5 个既有文件 | 需要新编辑器 / 新引擎 / 新协议栈 |
| 演示冲击力 | 15% | 30 秒内让非 PLC 专业评委「哇」一声 | 需要五分钟铺垫才看懂 |
| 断网 / 手机可演示 | 5% | 完全离线、手机可独立完成 | 必须联网或必须桌面大屏 |

> 说明：断网权重低，是因为本项目所有候选都按「纯前端」设计，这一项主要用于淘汰「必须联网」的方案，而不是拉开差距。真正拉开差距的是**教学价值**与**实现成本**。

---

## 2. 创意池：十个候选

> 每个概念固定六项：一句话 / 教学痛点 / 核心机制 / 30 秒演示 / 纯前端可行性 / 手机端呈现。末尾附「已知同类」简述，详细对照见 3.2。

### C1 扫描磁带（ScanTape）

**一句话**：把每一个扫描周期录成一条可倒放、可对比、可追问的磁带，让「只活在一个扫描周期里的 bug」可以被看见。

**教学痛点**：
- 学生能背出「读输入 → 执行 → 写输出」，但看不见**输入映像冻结**：同一扫描内再按 X1，本扫描不生效。
- 看不见 **NC 触点读的是上一扫描的输出映像**：同时按下正转 / 反转，Y0 与 Y1 会同时亮**一个扫描**，下一扫描互锁才生效。
- 看不见**扫描末刷新**：线圈「得电」与 Y 点「亮」之间差一帧。
- 看不见**双线圈后写覆盖**：前一个线圈在元件状态上是 ON，但输出映像被后一个梯级覆盖。
- 单步只能「往前走」，学生出错后无法回到「出错前一帧」逐项对照。

**核心机制**：
1. **逐扫描帧录制**：每次 `scanOnce` 产出的 `ScanResult` 扩展成 `ScanFrame`，保存 `inputsBefore`、`io`、`values`、`timers`、`rungStates`、`elementStates`、`changed`、`activeRungId`、`durationMs`。
2. **关键帧 + 增量压缩**：每 30 帧存一次全量关键帧，其余帧只存与上一帧的差量；`resolveFrame(seq)` 用「最近关键帧 + 重放差量」还原任意帧。
3. **冻结态回放**：拖动时间轴 = `seek(seq)`，不重新仿真、不写 `simStore`；四窗口进入只读「回放态」，梯形图用幽灵高亮显示该帧通断，变量表显示该帧值并标注「历史值」。
4. **确定性因果链**：`explainFrame(project, tape, seq, target)` 从目标线圈反推：触点取值来自 `frame.inputsBefore`（X）与 `resolveFrame(seq-1).io`（Y/M），TON 取 `frame.timers`，双线圈查同地址后续写入；输出一条带帧号与地址的因果链，不依赖 AI。
5. **事件轨**：输入变化、输出变化、TON 启动 / 完成、梯级通断、急停、项目结构变更都生成 `TapeEvent`，点击事件直接跳帧。

**30 秒演示**：
运行默认项目 → 按 X0 → 3 秒后 Y2 亮 → 暂停 → 把时间轴拖回 T0 刚开始计时的帧 → 连点「下一帧」→ 看见 T0 剩余时间从 3000ms 递减、Y 输出比线圈晚一帧。一句话：「单步是走一步，磁带是回到那一步。」

**纯前端可行性**：
- 引擎已经产出 `ScanResult` 的全部字段（`inputsBefore` / `io` / `values` / `timers` / `rungStates` / `elementStates` / `plant`），无需改扫描语义。
- 唯一需要动的引擎能力是「批量推进时保留每一帧结果」：现有 `stepSimStateBatch` 只返回最终 `SimState`，需要新增 `stepSimStateBatchTrace` 返回 `{ state, frames }`。
- 无新依赖；600 帧在默认项目下约 100–200KB，最坏规模约 2–4MB，可控。
- 无网络、无 Key；因果解释是纯函数。

**手机端**：仿真 Tab 内加一个可折叠的「扫描磁带」抽屉（默认收起，展开占 40% 高度），3–4 条通道 + 大号时间轴滑块 + 「回到实时」；变量表点地址可跳转并定位通道。不新增 Tab。

**已知同类**：TIA Portal 的监控表 / Trace、CODESYS 的 Trace、S7-PLCSIM 的仿真与暂停、通用时间旅行调试器（rr、WinDbg TTD、Replay.io）、PLC Fiddle 的在线仿真。差异见 3.2。

---

### C2 时序考古（Waveform Archaeologist）

**一句话**：给学生一段只有 X / Y / T 的时序波形，让他反推出「能产生这段波形的梯形图」。

**教学痛点**：
- 传统作业是「写梯形图 → 老师看」，学生缺少**从行为反推意图**的训练，而这正是排障与读别人程序的核心能力。
- 「看起来对」和「时序上对」是两件事：学生写的逻辑静态检查通过，但 TON 提前一拍、互锁晚一帧，波形立刻暴露。
- 老师出题成本高：要手工画波形、手工判分，无法规模化。

**核心机制**：
1. **题目 = 参考项目 + 刺激向量 + 参考波形**。刺激向量是一组「第几帧把哪个 X 置 ON/OFF」的事件；参考波形由参考项目跑现有引擎逐帧生成，离线固化为 JSON。
2. **判分 = 逐帧比对，不是字符串比对**。学生项目在同样的刺激向量下跑 `stepSimState`，把评分通道（Y / M / T）与参考波形逐帧比较；BOOL 要求完全一致，TON 按 `stepMs` 对齐。
3. **失败给反例帧**：第一个分歧的 `(vectorId, seq, address, expected, actual)` 直接高亮；自动把这次尝试录成磁带，跳到该帧，让学生看到「我的 Y1 比参考早亮了 1 帧」。
4. **通过只声明「样本通过」**：显示「通过 12/12 条测试向量（有限样本，不等价于形式化证明）」，绝不写「已证明等价」。
5. **约束门禁**：题目限定可用元件种类、最大梯级数、地址白名单；超限直接判 `invalid`，防止用题外手段凑波形。

**30 秒演示**：
打开「延时 + 互锁」题 → 上方三条波形（X0 脉冲、Y0 滞后 2 帧、Y1 与 Y0 互斥）→ 学生在半成品项目里补一个 TON 和一个 NC 触点 → 点「判定」→ 12 条向量里 11 条通过，第 7 条在第 38 帧分歧 → 点分歧 → 磁带回放显示 Y1 早亮一帧 → 加互锁 → 全通过。

**纯前端可行性**：
- 学生的答案就是一个 `LadderProject`，直接用现有引擎跑；不需要新仿真器。
- 题目数据是静态 JSON，3 道内置题 < 30KB；无 AI、无网络。
- 判分是纯计算：最常见规模 12 条向量 × 80 帧 = 960 次扫描，默认项目单次 < 0.2ms，总计 < 200ms；最坏规模用 Web Worker 或分片。
- 参考波形必须在构建时由参考项目生成，避免「运行时用学生项目生成参考」的作弊路径。

**手机端**：梯形图 Tab 负责编辑（已有移动编辑器），仿真 Tab 负责看波形与判定；切换 Tab 不丢状态；判定按钮做成底部 sticky，≥44px。

**已知同类**：PLC Fiddle 的练习题、LogixPro 的 I/O 仿真、TIA Portal Trace 的波形观测、学术界的「从轨迹反推程序」。差异见 3.2。

---

### C3 反例猎手（Counterexample Hunter）

**一句话**：不再只问「有没有坏味道」，而是问「你能不能证明这两个输出永远不会同时亮」——不能，就给出最短反例。

**教学痛点**：
- 现有 7 条规则是**模式匹配**：能发现「缺互锁触点」这种已知写法，但发现不了「互锁写了，但被另一条支路绕过」。
- 学生和老师都习惯说「应该不会同时亮」，但「应该」不是结论；安全相关课程需要**存在性证明或反例**。
- 形式化工具（PLCverif、NuSMV）门槛高：要学建模语言、写时序逻辑公式，课堂用不起来。

**核心机制**：
1. **编译成有限状态迁移系统**：状态 =（输入映像、Y/M 位、TON 已计时步数）；一次迁移 = 一次完整扫描 + 一个输入向量。
2. **有界搜索**：从初始状态 BFS，输入字母表只取程序中实际引用的 X 点（通常 ≤ 8 个，2^8 = 256 种），深度上限 200 帧；用位打包状态做 visited 去重。
3. **性质检查**：内置几类性质模板——「Y_a 与 Y_b 不得同时为 ON」「急停后 3 帧内所有 Y 必须为 OFF」「TON 完成前 Y 不得为 ON」。
4. **反例渲染**：找到路径后，把每一步的输入向量回放成帧序列，直接载入 C1 的磁带；用户看到的是「第 3 帧同时按下 X0/X1 → 第 4 帧 Y0/Y1 同时亮」，而不是一条抽象公式。
5. **诚实边界**：搜索预算用尽（状态数 / 深度）时输出「在给定边界内未发现反例」，**不输出「已证明安全」**。

**30 秒演示**：
打开「错误示例：缺互锁」→ 点「找反例」→ 2 秒内出现一条 3 步轨迹 → 点「回放」→ 磁带逐帧显示两个输出同时为 ON 的那一帧 → 点「生成修复」→ Diff 预览加上 NC 触点 → 再搜，反例消失。

**纯前端可行性**：
- 纯计算，无依赖；可放 Web Worker，避免阻塞扫描循环。
- 风险是状态爆炸：必须硬性限制变量数、深度、状态数（如 200k），并在 UI 明示预算。
- 与现有规则引擎互补：规则先跑（便宜），反例猎手按需跑（贵）。

**手机端**：结果页 + 轨迹回放可放仿真 Tab；不在手机上跑搜索（或只跑「小规模」档），避免低端机卡死。

**已知同类**：PLCverif（CERN）、NuSMV / NuXmv、UPPAAL、TIA Portal 的安全程序管理。差异见 3.2。

---

### C4 假设沙盘（What-if Sandbox）

**一句话**：在变量表上做「假设 X0 一直亮」「假设第 50 帧才按 X2」的非破坏推演，并与真实轨迹并排对比。

**教学痛点**：
- 变量表的「强制」是**破坏性**的：会改真实仿真状态，学生不敢在演示中乱试。
- 学生问「如果 X0 一直亮会怎样」，老师只能口头推演；无法量化「Y2 会提前几秒」。
- 多因素假设（X0 常亮 + T0 改 1 秒）无法同时试。

**核心机制**：
1. **假设 = 输入脚本 + 约束**，不是强制。约束只作用于「影子仿真」：`{address, fromSeq, mode: 'always-on' | 'always-off' | 'pulse', value?}`。
2. **克隆状态，向前推演 K 帧**：`stepSimState` 是纯函数，克隆当前 `SimState` 后在内存里跑，不写 `simStore`。
3. **双轨迹对比**：真实轨迹（来自 C1 磁带或实时快照）与假设轨迹并排画在同一时间轴上，标出首次分歧帧、受影响梯级、输出差异。
4. **可升级为强制**：只有用户点「升级为强制」才写回 `simStore`，并在审计日志留痕。
5. 完整版支持**反向假设**：给定「Y2 要在 5 秒内亮」，二分搜索 X0 的最晚按下帧——仍然是确定性仿真，不需要 AI。

**30 秒演示**：
运行中给 X0 加「恒 ON」→ 时间轴右侧出现一条分叉轨迹 → Y2 从 3.2s 提前到 0.4s → 撤销假设，分叉消失，真实轨迹未受任何影响。

**纯前端可行性**：
- 完全复用引擎；核心是状态克隆与批量推进；无新依赖。
- 需要 C1 的磁带或至少一个起始快照，否则只能从当前时刻向前推。
- 内存开销 = 推演帧数 × 状态大小，限制 K ≤ 300。

**手机端**：变量表行左滑「假设」；结果用底部对比条，点击分歧帧跳到仿真 Tab 的磁带。

**已知同类**：TIA Portal / CODESYS 的强制表、仿真断点、Excel 的假设分析。差异见 3.2。

---

### C5 造物台（Plant Forge）

**一句话**：让学生在浏览器里先「造」一个被控对象（传送带 / 机械手 / 分拣线），再为它写控制逻辑。

**教学痛点**：
- 现有被控对象是写死的 3 个动画（电机 / 传送带 / 交通灯），学生只看到「结果动画」，不知道 I/O 与机械动作的因果。
- 学生写逻辑时靠猜：「Y0 是正转还是启动？」「传感器应该接 X 几？」
- 没有「先有对象、再有 I/O、再有程序」的工程顺序体验。

**核心机制**：
1. **部件库 + 端口**：每个部件声明输入端口（如电机正转 / 反转）、输出端口（如光电传感器、限位开关）与 `tick(dt, inputs) → outputs` 纯函数；部件之间用「连接」表达物料 / 运动传递。
2. **扫描耦合**：每个扫描末，把 Y 输出写进 plant 的输入端口；下一扫描的 X 输入来自 plant 的输出端口。plant 的推进步长与 `SIM_STEP_MS` 对齐，保证确定性。
3. **自动生成变量表**：搭好后按端口生成 X/Y 变量（地址可改），并生成一张「接线说明」。
4. **导出 / 导入**：对象存成 JSON（`PlantDefinition`），可随项目一起导出；课堂上老师发一个对象，学生只写逻辑。
5. **可视化**：2D 俯视图（DOM + CSS 或 Canvas），不做 3D；物理只用离散规则（到位 / 挡住 / 延时），不引入物理引擎。

**30 秒演示**：
拖入「传送带 + 光电传感器 + 推料气缸」→ 自动生成 X0（光电）、Y0（传送带）、Y1（气缸）→ 写 3 个梯级 → 运行 → 工件挡光，传送带停，气缸推出。

**纯前端可行性**：
- 纯前端可做，但等于在项目里再造一个「轻量编辑器」；部件语义、连线、地址映射、保存格式都要重新设计。
- 最大风险不是技术，而是**范围失控**：很容易变成「浏览器版 Factory IO」，与本项目的梯形图主线争夺注意力。
- 与现有 `PlantState` / `derivePlant` 强耦合，需要改引擎的被控对象层。

**手机端**：搭建不适合拖拽，改为「列表 + 属性面板 + 端口选择」；仿真 Tab 播放。手机上只做「选一个预制对象 + 改参数」，不做完整搭建。

**已知同类**：Factory IO、RoboDK、Gazebo、Simulink、Scratch / Minecraft 式积木搭建。差异见 3.2。

---

### C6 图上追问（Ask the Rung）

**一句话**：把梯形图本身变成可提问的对象——选中一个触点 / 支路 / 梯级，就地追问，答案锚定在图上和帧上。

**教学痛点**：
- 现有 Copilot 是独立聊天窗，学生要描述「第 3 个梯级左边那个触点」，指代成本极高。
- AI 回答经常脱离当前帧：「Y0 不亮可能是因为互锁」——但学生想知道「这一帧、这个触点、为什么不通」。
- 学生不会提问：不知道该问「上一扫描」还是「本扫描」。

**核心机制**：
1. **锚点层**：在 `RungRow` 上覆盖一层透明的锚点热区，按 `elementId` 定位；选中后弹出气泡输入框。
2. **上下文打包**：`{project, rungId, elementId, currentSeq, frames: [seq-3..seq], causalTrace}`；不是把整份项目丢给模型。
3. **答案锚定**：回答必须引用「帧号 + 地址 + 元件」，并在图上高亮对应路径；点「跳到该帧」进入 C1 磁带。
4. **无 Key 路径**：用 `explainFrame` 的确定性结果填模板，例如「X2 是 NC 触点，第 87 帧读取的是上一扫描 Y0=ON，因此 X2 断开」；有 Key 时模型只负责改写措辞。
5. **防幻觉**：模型返回结构化字段（`verdict` / `evidenceSeq` / `elementIds`），前端校验；与确定性结论冲突时以确定性结论为准并提示。

**30 秒演示**：
选中 Y0 线圈 → 气泡问「为什么现在不亮」→ 回答「第 87 帧 X2 的 NC 断开，因为上一扫描 Y0 还是 ON」→ 高亮 X2 → 点「看那一帧」→ 磁带跳到 86 帧。

**纯前端可行性**：
- 复用 Copilot 的卡片、Diff、Provider 注册表；新增的是锚点层与上下文裁剪。
- 无 Key 也能答，依赖 C1 的因果链。
- 主要成本在梯形图 DOM 的锚点定位与移动端长按交互。

**手机端**：长按元件 → 底部弹层提问 → 回答卡可在图上高亮；不新增 Tab。

**已知同类**：GitHub Copilot 的行内聊天、JetBrains AI 的「解释这段代码」、Notebook 的单元格问答。差异见 3.2。

---

### C7 事故剧场（Incident Theater）

**一句话**：把真实工业事故案例放成一条可暂停、可回放、可从事故前一帧分叉重跑的时间线。

**教学痛点**：
- 安全教学多为文本案例：「某厂冲压机连冲，原因是……」。学生记不住「哪个动作在哪个扫描埋了雷」。
- 事故调查报告是事后叙述，学生看不到「如果当时改一根线，事故会不会不发生」。
- 老师缺少可交互、可复现、无需硬件的安全案例教具。

**核心机制**：
1. **案例包**：`IncidentCase` = 简化梯形图项目 + 输入时间线脚本 + 旁白节点（每帧一句）+ 事故判定条件 + 参考文献。
2. **时间线播放**：复用 C1 的磁带录制与回放；到事故点自动暂停并弹出「事故卡」：哪一帧、哪两个信号、哪条梯级。
3. **分叉重跑**：从事故前一帧克隆状态，允许改程序 / 改输入，重跑出新轨迹；并排显示「事故轨迹 vs 修正轨迹」。
4. **案例注册表**：`incidents/registry.ts`，每个案例一个 JSON / TS 模块；无网络也能加载。
5. **免责与出处**：案例标注「根据公开事故调查报告改编，已做教学简化，非事故调查结论」。

**30 秒演示**：
打开「输送线急停失效」案例 → 时间线推进到 t=12.4s → 事故卡指出「双线圈后写覆盖，安全输出被复位」→ 从第 118 帧分叉 → 删掉后写线圈 → 重跑 → 事故卡不再出现。

**纯前端可行性**：
- 技术上 = C1 + 模板 + 案例数据；不需要新引擎。
- 真正的成本在**内容**：案例准确性、版权、教学简化尺度；需要真实来源与免责声明。
- 案例数据量小（每个 < 50KB），离线无压力。

**手机端**：时间线 + 结论卡；编辑在梯形图 Tab；适合课堂投屏后学生手机跟看。

**已知同类**：过程工业事故 VR / 培训模拟器、HAZOP / PHA 教学软件、案例库网站。差异见 3.2。

---

### C8 扫描声景（Scan Sonification）

**一句话**：用节拍与音程把扫描周期「听」出来——稳定节拍是正常扫描，不协和音是互锁冲突或双线圈覆盖。

**教学痛点**：
- 扫描周期是「看不见的节拍」，学生很难建立「10Hz 扫描」的直觉。
- 互锁冲突、双线圈覆盖只闪一帧，肉眼容易错过；声音对**瞬时事件**更敏感。
- 视觉障碍学生对纯图形界面不友好（无障碍价值）。

**核心机制**：
1. **扫描四阶段映射**：读输入 = 短促木鱼声；逐梯级求值 = 一串按梯级数分频的脉冲；扫描末刷新 = 一个和弦；扫描计数 = 低音鼓。
2. **地址映射音高**：X 区低音、Y 区中音、T 区高音；梯级通断 = 音符开关；TON 计时 = 连续滑音。
3. **冲突检测**：互锁对同时导通 = 小二度不协和音；同一输出被多个梯级写 = 同音重复 + 失真；急停 = 全静音 + 一声长鸣。
4. **与磁带对齐**：每个声音事件带 `seq`，点声音波形可回跳该帧；可调 BPM = 扫描频率。
5. **默认关闭**：必须用户手势解锁音频；提供「仅冲突发声」模式，避免持续噪音。

**30 秒演示**：
运行默认项目 → 稳定「咚—哒哒哒—和弦」节拍 → 同时按 X0/X1 → 一声刺耳小二度 → 屏幕同步高亮冲突帧 → 关掉声音，节拍消失。

**纯前端可行性**：
- Web Audio API，无音频资源；纯代码合成。
- 浏览器自动播放策略要求用户点击后才能出声，必须设计「开启声景」按钮。
- 声音的**教学增益难以量化**，且赛场环境嘈杂、投屏音频不可控。

**手机端**：必须戴耳机；默认关闭；提供「只震动」替代（`navigator.vibrate`，部分浏览器不支持）。

**已知同类**：算法 / 代码执行的 sonification、工业 HMI 的报警音、音乐教学软件。差异见 3.2。

---

### C9 同机审查（Shared PLC Studio）

**一句话**：同学和老师同时接入同一台虚拟 PLC，在具体元件和具体帧上留下审查批注，而不是围着一块屏幕喊「这里不对」。

**教学痛点**：
- 课堂演示是「一人操作、众人围观」，同学无法在程序上留下可定位的意见。
- 老师批改只能截图圈画，学生看不到「老师说的是哪一帧、哪个触点」。
- 远程协作工具（腾讯会议 / 飞书）只能共享屏幕，不能共享「同一台 PLC 的同一帧」。

**核心机制**：
1. **主机权威**：电脑端是 host，持有唯一仿真时钟与项目状态；client 只发「意图」（运行 / 暂停 / 改地址 / 批注），由 host 校验后执行。
2. **传输分层**：同浏览器多标签用 `BroadcastChannel`（离线可用）；跨设备用 WebRTC DataChannel，手动交换 SDP 或二维码信令（无后端）；MQTT 作为阶段 4 已规划的通道。
3. **审查批注**：`Comment { elementId, seq, snapshot, author, text, threadId }`；批注锚定到「元件 + 帧」，点开即回放当时状态。
4. **批注转 Diff**：老师可把批注升级为 `AIDiff` 提案，学生端看到 Diff 预览，确认后才落库。
5. **冲突处理**：host 串行化所有写操作；client 的本地编辑在提交时校验版本号，过期则拒绝并提示「项目已变更」。

**30 秒演示**：
两个标签页并排 → 学生运行 → 老师在 Y1 线圈留批注「这里互锁晚了一帧」→ 学生端出现锚点 → 点开看到第 87 帧 → 应用老师给的修复 Diff。

**纯前端可行性**：
- BroadcastChannel 路径完全离线、零依赖，演示最稳。
- WebRTC 无后端时信令是硬伤：手动复制 SDP 体验差，二维码只能承载单向信息；需要两段式扫码或「同一 Wi-Fi + 手动码」。
- 多人同时编辑需要版本校验，复杂度接近一个小型协同编辑器。

**手机端**：手机作为「审查端」：只读 + 批注 + 看帧，不跑仿真；避免手机承担 host。

**已知同类**：TIA Portal Multiuser Engineering、Figma 多人协作、Wokwi 类在线仿真课堂、VS Code Live Share。差异见 3.2。

---

### C10 变更考古（Ladder Blame）

**一句话**：当规则突然报错时，追出「哪一次编辑、删了哪一根线、引入了这条问题」，并一键回到那一版。

**教学痛点**：
- 学生改了十几次后规则报错，不知道是哪一次改坏的；撤销栈只能回退，不能定位。
- 老师复盘时看不到「学生的思路演化」：先加了什么、后来删了什么。
- 现有 `AIDiff` 只描述「这一次改什么」，不描述「跨版本的因果关系」。

**核心机制**：
1. **语义快照**：每次结构变更存一份规范化快照（rung / element / address 的稳定排序 + 哈希），不是全文 JSON；相同内容不重复存。
2. **版本图**：线性版本链（MVP）或分叉图（完整版）；每个版本自动跑 7 条规则，记录 issue 集合。
3. **Issue 归因**：用 `(ruleId, address, elementIds)` 作为 issue 身份，比较相邻版本，标出「新引入 / 已修复 / 仍存在」；点 issue 显示引入版本 + 当时的 Diff。
4. **元件级 blame**：按 `elementId` 追踪跨版本的修改 / 移动 / 删除；点击元件显示「第 4 版被移动、第 6 版地址从 X2 改成 X3」。
5. **与磁带关联**：每个版本可关联一次运行的磁带，点「看当时运行」直接回放。

**30 秒演示**：
打开错误示例 → 规则列表点「缺互锁」→ 显示「第 4 次编辑引入：删除了 Y1 的 NC 触点」→ 看当时的 Diff → 一键回滚到第 3 版 → 规则问题消失。

**纯前端可行性**：
- 纯前端；结构化 diff 可复用 `AIDiff` 的 ops 思路；localStorage 存 50 版快照，需容量控制。
- 与阶段 3 的「撤销栈 20 条」不同：这是**跨会话、持久、可归因**的版本链。
- 主要成本在 diff 算法与 issue 身份匹配的准确性。

**手机端**：版本列表 + Diff 卡 + 回滚按钮；编辑仍在梯形图 Tab。

**已知同类**：git blame、TIA Portal 多用户版本管理、CODESYS 的 SVN 集成、IDE 的 Local History。差异见 3.2。

---

## 3. 筛选：评分矩阵与淘汰理由

### 3.1 评分矩阵

| 概念 | 新颖度 20% | 教学价值 25% | 架构契合 20% | 实现成本 15% | 演示冲击 15% | 断网/手机 5% | 加权总分 | 排名 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| C1 扫描磁带 | 4.0 | 5.0 | 5.0 | 4.0 | 5.0 | 5.0 | **4.65** | 1 |
| C2 时序考古 | 4.5 | 4.5 | 4.0 | 3.0 | 4.5 | 5.0 | **4.20** | 2 |
| C3 反例猎手 | 5.0 | 5.0 | 3.5 | 2.0 | 4.5 | 5.0 | **4.18** | 3 |
| C7 事故剧场 | 4.0 | 4.5 | 4.0 | 3.0 | 4.5 | 5.0 | **4.10** | 4 |
| C8 扫描声景 | 4.0 | 3.0 | 4.5 | 4.0 | 5.0 | 5.0 | **4.05** | 5 |
| C4 假设沙盘 | 3.0 | 4.0 | 4.5 | 4.5 | 3.5 | 5.0 | **3.95** | 6 |
| C5 造物台 | 3.5 | 4.5 | 3.5 | 2.0 | 5.0 | 4.0 | **3.78** | 7 |
| C6 图上追问 | 3.0 | 3.5 | 4.5 | 4.0 | 3.5 | 5.0 | **3.75** | 8 |
| C10 变更考古 | 3.0 | 4.0 | 4.0 | 3.5 | 3.5 | 5.0 | **3.70** | 9 |
| C9 同机审查 | 3.5 | 3.0 | 2.5 | 2.0 | 4.0 | 3.0 | **3.00** | 10 |

**读表要点**：

- C1 不是「最新颖」的，但它**教学价值、架构契合、演示、离线四项满分，成本 4 分**；在「要花多少改动」与「三分钟能不能看懂」之间，它的性价比最高。
- C3 的新颖度与教学价值都是满分，但「实现成本 2 分 + 架构契合 3.5 分」把它拉到第三；它适合作为 C1 的后续扩展，而不是第一枪。
- C2 是「第二枪」：它需要 C1 的磁带做失败回放，也需要一套新的题目数据与判分器，成本高于 C1，但演示叙事同样锋利。
- C9 垫底不是因为它不酷，而是「WebRTC 无后端信令」在演示现场风险太高，且与「学习科研」主线关系最弱。

### 3.2 新颖度诚实对照表

> 口径：以下均为**公开资料层面**的已知同类，未做穷尽检索；「差异」列只描述机制差异，不评价优劣。

| 概念 | 已知同类 | 它们已经做到的 | 本概念的差异点 | 可辩护表述 |
| --- | --- | --- | --- | --- |
| C1 扫描磁带 | TIA Portal 监控表 / Trace、CODESYS Trace、MCGS 曲线、S7-PLCSIM 仿真、PLC Fiddle、rr / WinDbg TTD / Replay.io | 实时监控、单步 / 暂停、变量曲线记录、通用时间旅行调试 | 以**扫描周期**为帧；四窗口同帧回放；确定性因果链；事件轨 + 帧间 diff；手机可拖动 | 在公开资料范围内，未检索到把每个扫描周期的 I/O 映像固化为可倒放「磁带」、并与梯形图/变量表/被控对象同帧联动的教学工具 |
| C2 时序考古 | PLC Fiddle 练习、LogixPro I/O 仿真、TIA Trace、学术界的「从示例/轨迹合成程序」 | 仿真练习、波形观测、从输入输出示例学习程序 | 以**逐帧 I/O 波形**为题面；用有限刺激向量逐帧比对判分；失败给首个分歧帧并自动录带 | 未检索到以逐帧波形为题干、以扫描级比对判分的梯形图练习机制 |
| C3 反例猎手 | PLCverif（CERN）、NuSMV / NuXmv、UPPAAL、TIA Safety | 模型检验、形式化性质、反例路径 | 不需要另写建模语言，直接吃 `LadderProject`；反例渲染成可回放扫描帧；预算与边界明示 | 形式化验证本身不新；未检索到把反例路径直接变成课堂可回放扫描帧的实现 |
| C4 假设沙盘 | TIA / CODESYS 强制表、仿真断点、Excel 假设分析 | 强制输入、断点、单变量敏感性 | 非破坏的多约束「假设脚本」；影子仿真；双轨迹首次分歧对比；可升级为强制 | 强制表普遍存在；「不写真实状态的假设推演 + 分叉轨迹对比」未检索到同类 |
| C5 造物台 | Factory IO、RoboDK、Gazebo、Simulink、Scratch | 3D 场景库、机器人仿真、物理仿真、积木编程 | 学生用 2D 部件造对象；端口自动生成 X/Y；对象直接接现有扫描引擎 | 被控对象建模不新；「学生造对象 → 自动生成 I/O → 直接接扫描引擎」的组合未检索到 |
| C6 图上追问 | GitHub Copilot 行内聊天、JetBrains AI、Notebook 单元格问答 | 对代码行/单元提问、解释与改写 | 锚定梯形图元件与拓扑；上下文含前后 3 帧；答案必须引用帧号与地址；无 Key 有确定性答案 | 对代码提问不新；锚定到梯形图元件与扫描帧证据的问答未检索到 |
| C7 事故剧场 | 过程工业事故 VR / 培训模拟器、HAZOP / PHA 软件、案例库 | 事故情景还原、风险分析、案例阅读 | 梯级级时间线；从事故前一帧分叉改程序并重跑；事故卡引用具体帧与梯级 | 事故案例教学不新；「从事故前一帧分叉、改程序、重跑对比」未检索到 |
| C8 扫描声景 | 算法 / 代码 sonification、工业 HMI 报警音、音乐教学软件 | 用声音表达执行过程、报警提示 | 扫描四阶段映射为节拍；互锁冲突映射为不协和音程；声音事件与磁带帧对齐 | 声音化教学不新；「以扫描四阶段为节拍、互锁冲突为不协和音」未检索到 |
| C9 同机审查 | TIA Portal Multiuser、Figma、VS Code Live Share、Wokwi 类在线仿真 | 多人协作、共享会话、批注 | 同一虚拟 PLC 的扫描级批注；批注锚定 elementId + seq；BroadcastChannel 离线降级 | 多人协作不新；「同一虚拟 PLC + 扫描帧锚点批注 + 无服务器降级」未检索到 |
| C10 变更考古 | git blame、IDE Local History、TIA 多用户版本、CODESYS SVN | 版本历史、逐行归因、回滚 | 按梯形图元件与规则问题归因；标出「哪一版引入」；关联运行帧 | 版本归因不新；「按元件与规则问题归因并关联运行帧」未检索到 |

### 3.3 为什么淘汰其余八个

**C3 反例猎手（第 3，差 0.02 分）**
教学价值最高、也最「硬核」，但它是本轮**工程风险最大**的一个：状态空间、输入字母表、TON 量化、预算耗尽后的措辞，任何一个处理不好都会在答辩现场翻车。它需要 Web Worker、位打包状态、可达性去重，还要向评委解释「未发现反例 ≠ 证明安全」。
**复活条件**：C1 的磁带底座完成之后，把反例路径直接渲染成磁带帧；届时它的成本会从「2 分」降到「3 分」，再考虑作为 8.4 的增强。

**C7 事故剧场（第 4）**
技术上是 C1 的用例包，真正的成本在内容：案例准确性、版权、教学简化尺度、免责声明。一个不严谨的「真实事故」会在答辩时变成把柄。
**复活条件**：有一份可公开引用、可简化、可标注出处的事故调查报告，并且 C1 已经稳定；否则只做「教学虚构案例」，不打着「真实事故」旗号。

**C8 扫描声景（第 5）**
30 秒冲击力可能是十个里最强的，但教学增益难以量化，且赛场音频不可控（投屏、噪音、自动播放策略）。它更像「演示彩蛋」而不是「功能主线」。
**复活条件**：作为 C1 的一个可选开关（「冲突时发声」），不单独占一个阶段。

**C4 假设沙盘（第 6）**
与现有「强制表」太像，评委很容易第一眼归类为「这不就是 Force」。除非把「双轨迹首次分歧」做成主画面，否则新颖度撑不住。
**复活条件**：C1 的磁带与分叉对比 UI 已存在，把它降级为磁带的一个模式（「假设轨」），而不是独立功能。

**C5 造物台（第 7）**
等于在项目里再造一个轻量编辑器：部件语义、连线、地址映射、保存格式、移动端替代交互，范围极易失控。它会稀释「梯形图学习」的主线，让评委不知道这个产品到底在解决什么。
**复活条件**：只做「预制对象 + 参数调节」，不做自由搭建；或者作为独立的阶段 9 产品线。

**C6 图上追问（第 8）**
交互上很自然，但本质是 Copilot 的入口改良，不构成新机制；而且强依赖 C1 的因果链，否则回答仍然是「泛泛而谈」。
**复活条件**：C1 的 `explainFrame` 稳定后，作为其自然入口，不单独立项。

**C10 变更考古（第 9）**
教学价值真实，但演示不「炸」：需要讲清楚「第 4 版删了一根线」才有感觉，30 秒内很难让非专业评委兴奋；且与阶段 3 的撤销栈、阶段 5 的导入导出有概念重叠。
**复活条件**：与 C1 合并为「时间线 + 版本线」双轨，或者等真实课堂数据证明「学生改坏后找不到原因」是高频痛点。

**C9 同机审查（第 10）**
无后端下的 WebRTC 信令是硬伤：手动交换 SDP 的体验在答辩现场几乎不可用；BroadcastChannel 只能同浏览器，讲不出「同学和老师」的故事。它与「学习科研」赛道的主线也最远。
**复活条件**：阶段 4 的 MQTT 通道已稳定，且演示环境有可靠网络；或者只做「同一浏览器双标签」的极简版。

---

## 4. 深挖 A：C1 扫描磁带（ScanTape）

### 4.1 一句话与定位

> **单步是走一步；扫描磁带是回到那一步，并且能问它「为什么」。**

它不是「录像回放」。录像只能看，磁带可以**定位到帧、比较两帧、追问因果、跳到事件、导出证据**。它把 PLC 教学里最抽象的一句话——「输出映像在扫描末刷新」——变成可以用手指拖动的东西。

### 4.2 教学落点：五个「没有它就讲不清」的知识点

| 知识点 | 静态梯形图 / 单步的局限 | 磁带怎么讲清 |
| --- | --- | --- |
| 输入映像冻结 | 学生以为「按下 X1，本扫描立即生效」 | 在同一帧里改 X1，`inputsBefore` 不变；下一帧才变。时间轴上能看到「输入台阶」比「逻辑反应」晚一帧 |
| NC 读上一扫描输出映像 | 「互锁都写了，为什么还会同时亮」无法演示 | 同时按 X0/X1 的那一帧，Y0/Y1 同时为 ON；因果链指出 X1 的 NC 读到的是**上一帧** Y0=ON |
| 扫描末刷新输出 | 线圈「得电」与 Y 点「亮」被当成同一件事 | 帧详情里同时显示 `elementStates[coil]` 与 `io.outputs[y]`，能指出「线圈已得电，但输出映像要到本扫描末才刷新」 |
| 双线圈后写覆盖 | 两个线圈都画着，看不出谁赢 | 同一地址的多个写者按梯级顺序列出；帧详情标「后写覆盖」，并显示被覆盖前的值 |
| TON 跨帧累计 | 只看到进度条，不知道「哪一帧开始计时」 | 事件轨标出 `timer-start` / `timer-done`；拖到起始帧，逐帧看 `elapsedMs` 递增 |

### 4.3 三条主交互路径

**路径 A：录制 → 回放（主演示路径）**

1. 用户在仿真面板点「运行」；若磁带未 arm，自动 arm 并开始录制。
2. 扫描每推进一帧，`tapeRuntime` 追加一帧；UI 只在状态栏显示「● 录制中 · 128 帧」，不逐帧渲染。
3. 用户点「暂停」→ 磁带仍在 `recording` 状态（只是没有新帧）。
4. 用户拖动时间轴 / 点事件 → 进入 `frozen`；四窗口切换到「该帧投影」。
5. 用户点「回到实时」→ 退出 `frozen`；若进入前是运行中，询问「继续运行？」（默认继续）。

**路径 B：事件跳转（讲解路径）**

事件轨按类型分层：输入、输出、TON、梯级、异常。点击任一事件 → `seek(event.seq)`；事件详情显示「谁在哪个梯级触发了它」。

**路径 C：因果追问（答疑路径）**

在回放态选中一个线圈 / 触点 / 梯级 → 点「为什么」→ `explainFrame` 返回因果链：
- 目标节点：`Y0 线圈 · 第 87 帧 · OFF`
- 上游节点：`X2 NC · OFF · 读上一帧 Y0=ON`
- 叶子原因：`上一帧（86）Y0=ON，因此本帧 X2 断开`
- 可判定结论：`若要让 Y0 在第 87 帧得电，需要 X2 在第 86 帧为 OFF 或 Y0 在第 86 帧为 OFF`

### 4.4 状态机

磁带系统有**两个正交状态**，不要混成一个：

- **录制器状态**：`off / armed / recording / full / stale`
- **视图状态**：`live / frozen`

#### 录制器状态迁移

| 当前 | 事件 | 下一 | 副作用 |
| --- | --- | --- | --- |
| off | `tape/arm(project)` | armed | 新建 `ScanTape`，计算 `projectHash`，清空旧帧（旧带进入 history，最多 3 条） |
| armed | `sim/run` 或 `sim/step` | recording | 捕获第 1 帧 |
| recording | `sim/advance` | recording | 追加 N 帧；超过容量则覆盖最旧帧并 `droppedFrames += N` |
| recording | `sim/pause` | recording | 不追加帧，不改变视图 |
| recording | `sim/step` | recording | 追加 1 帧，`kind='step'` |
| recording | 容量写满 | full | 继续录制但覆盖最旧帧；UI 显示「已覆盖 xx 帧」 |
| recording / full | 项目结构变更 | stale | 封带；禁止因果解释；保留帧供「历史参考」 |
| recording / full | `sim/reset` | armed | 封存当前带，开新带；`seq` 从 1 重新开始 |
| 任意 | `tape/disarm` | off | 释放帧内存；保留最近一条 sealed tape 供对比 |
| stale | `tape/rearm(project)` | armed | 用户确认「重新录制」后开新带 |

#### 视图状态迁移

| 当前 | 事件 | 下一 | 副作用 |
| --- | --- | --- | --- |
| live | `tape/scrub(seq)` / 点事件 | frozen | 若正在运行则先 `sim/pause`；记录 `resumeIntent` |
| frozen | `tape/next` / `prev` / `jump` | frozen | 光标移动；`resolveFrame`；四窗口投影更新 |
| frozen | `tape/goLive` | live | 清除历史投影；若 `resumeIntent` 为真则恢复运行 |
| frozen | 编辑结构 | 拒绝 | Toast「回放态只读，请先回到实时」；按钮 `aria-disabled` |
| frozen | `sim/reset` | live | 先退出回放再复位（复位意味着新时间线） |

```
录制器：
                    arm(project)              sim/run | sim/step
      [off] ───────────────────────► [armed] ─────────────────────► [recording]
        ▲                              │                                │   │
        │ disarm                       │ reset                          │   │ 容量满
        └──────────────────────────────┘                                │   ▼
                                                                         │ [full]
                                                                         │   │ 继续覆盖
                                                                         │   └──► [full]
                                                                         │
                                                                         └── 项目结构变更 ──► [stale]

视图：
      [live] ── scrub(seq) / 点事件 ──► [frozen] ── 回到实时 ──► [live]
                 ▲                          │
                 └────────── 复位 ──────────┘
```

**关键设计决策**：回放态**禁止结构编辑**。因为「看着历史改现在」会造成两个时间线混在一起，学生会以为改完历史帧就变了。要改程序，先「回到实时」。这条规则必须在界面横幅、按钮 tooltip、文档三处一致。

### 4.5 界面落位

#### 桌面（≥1366px）

不新增第五个窗口。磁带是**右上「PLC 实时仿真」窗口内的一级视图切换**：

```
┌ PLC 实时仿真 ─────────────────────────────────────────────┐
│ [ 实时 ] [ 磁带 ]        ● 录制中 128 帧   扫描 1287       │
│ ┌ 通道波形（Canvas，8 条）─────────────┐ ┌ 帧详情 ───────┐ │
│ │ X0  ─┐ ┌────┐                        │ │ 第 872 帧      │ │
│ │ X1  ──┘ │    │                       │ │ 模拟 87.2s     │ │
│ │ Y0  ────┘    └────                   │ │ 耗时 0.31ms    │ │
│ │ T0  ╱╱╱╱╱╱╱╱╱                        │ │ 变化 Y0,T0     │ │
│ │ ...                                   │ │ 当前梯级 1     │ │
│ └───────────────────────────────────────┘ └────────────────┘ │
│ ⏮  ◀  ▶  ⏭   ─────●───────────────  872 / 1287   [回到实时] │
│ 事件轨：▲X0  ▲T0 开始  ▲Y0  ▲T0 完成  ▲Y2  ▲急停            │
└──────────────────────────────────────────────────────────────┘
```

- **顶部**：`SegmentedControl`「实时 / 磁带」；切到磁带不改变运行状态。
- **左 60%**：`TapeWaveform` 用 Canvas 2D 绘制（不用每帧一个 SVG 节点）；默认 6–8 条通道，按「变量表监控列 + 当前选中地址」决定。
- **右 40%**：`TapeFrameDetail`，显示帧号、模拟时间、扫描耗时、变化地址、当前梯级、TON 快照。
- **底部**：`TapeTransport`（首帧 / 上一帧 / 播放 / 下一帧 / 末帧 + 滑块 + 帧号 + 回到实时）；`TapeEventTrack` 在滑块上方。
- **因果链**：选中元件后，右侧详情下方展开 `TapeCausalPanel`；链路节点可点击跳帧。
- **高度预算**：1366×768 下仿真面板内容高度约 320px；波形 150px、事件轨 24px、transport 40px、详情与波形并排。**不叠加在原 IO 灯板下方**，避免页面级滚动。

#### 紧凑布局（900–1365px）

沿用现有「右侧分区切换」：磁带作为仿真分区内的整页视图，不新增区域；波形通道降到 4 条。

#### 手机（<900px）

不新增 Tab。磁带是**仿真 Tab 内的可折叠抽屉**：

```
┌ 仿真 ──────────────────────┐
│ 运行  暂停  单步  复位      │
│ [I/O 灯板 / TON / 动画]     │
│ ▾ 扫描磁带 · 600 帧  [展开] │
│ ┌─────────────────────────┐ │
│ │ X0  ▁▔▔▔▁                │ │
│ │ Y0  ▁▁▔▔▔                │ │
│ │ ──────●────────────     │ │
│ │ 第 872 帧   [回到实时]   │ │
│ └─────────────────────────┘ │
└─────────────────────────────┘
```

- 默认收起，展开占 40% 高度；收起时只显示「磁带 · 128 帧」。
- 滑块命中区 ≥44px；帧号用等宽数字；「回到实时」固定右下。
- 变量表点地址 → `tape/focusAddress` → 自动切到仿真 Tab 并展开磁带、定位通道。
- 手机上不显示元件级因果链的完整树，只显示「一句话结论 + 证据地址」，点「详情」再展开。

#### 组件拆分（新增文件）

```
src/features/simulation/tape/
├─ ScanTapeView.tsx        # 容器：读取 tapeStore + 投影，决定桌面/移动布局
├─ TapeWaveform.tsx        # Canvas 波形，通道选择与命中测试
├─ TapeTransport.tsx       # 时间轴、帧号、播放/逐帧、回到实时
├─ TapeEventTrack.tsx      # 事件轨与事件气泡
├─ TapeFrameDetail.tsx     # 帧详情（值、变化、梯级、TON）
├─ TapeCausalPanel.tsx     # 因果链树
├─ TapeStatusBadge.tsx     # 录制/降级/覆盖/过期徽标
└─ tape.css
```

### 4.6 核心数据结构（TypeScript）

新增 `src/types/tape.ts`，**不修改** `types/sim.ts` 的既有字段；只引用它。

```ts
import type { IOSnapshot, PlantState, SimRunStatus, SimSpeed } from './sim';

/** 一帧的语义快照；落盘前会被关键帧/增量压缩 */
export interface ScanFrame {
  /** 与 SimState.scanCount 对齐；复位后从 1 重新开始 */
  seq: number;
  /** 录制墙钟时间（ISO） */
  at: string;
  /** 模拟时间：该帧之前所有 stepMs 之和 */
  simMs: number;
  status: SimRunStatus;
  /** 本扫描开始前的 X 映像（= ScanResult.inputsBefore） */
  inputsBefore: boolean[];
  /** 扫描末刷新的 I/O 映像 */
  io: IOSnapshot;
  /** 地址 → 值；增量编码前 */
  values: Record<string, boolean | number>;
  timers: TapeTimer[];
  rungStates: Record<string, boolean>;
  elementStates: Record<string, boolean>;
  activeRungId: string | null;
  plant: PlantState;
  /** 本帧相对上一帧发生变化的地址 */
  changed: string[];
  /** 本扫描耗时（ms） */
  durationMs: number;
  /** 正常扫描 / 单步 / 急停 / 标签页隐藏后的空档 */
  kind: 'scan' | 'step' | 'estop' | 'gap';
  events: TapeEvent[];
}

export interface TapeTimer {
  address: string;
  elementId: string;
  presetMs: number;
  elapsedMs: number;
  done: boolean;
  timing: boolean;
}

export type TapeEventKind =
  | 'input-on' | 'input-off'
  | 'output-on' | 'output-off'
  | 'timer-start' | 'timer-done'
  | 'rung-on' | 'rung-off'
  | 'estop' | 'gap' | 'project-change';

export interface TapeEvent {
  id: string;
  kind: TapeEventKind;
  seq: number;
  address?: string;
  elementId?: string;
  rungId?: string;
  /** 事件轨上的一句话，例如「T0 开始计时」 */
  label: string;
}

/** 关键帧：每 keyframeEvery 帧存一次全量 */
export interface TapeKeyframe {
  seq: number;
  frame: ScanFrame;
  /** 位打包的梯级/元件状态，避免 6400 个对象的开销 */
  rungBits: Uint8Array;
  elementBits: Uint8Array;
}

/** 差量帧：只存与上一帧不同的字段 */
export interface TapeDelta {
  seq: number;
  at: string;
  simMs: number;
  status: SimRunStatus;
  durationMs: number;
  kind: ScanFrame['kind'];
  /** 输入映像变化的位下标；undefined 表示与上一帧相同 */
  inputsBeforeBits?: number[];
  /** 变化的 I/O 位索引；undefined 表示与上一帧相同 */
  ioBits?: { inputs?: number[]; outputs?: number[]; internal?: number[] };
  values?: Array<[address: string, value: boolean | number]>;
  timers?: TapeTimer[];
  rungStates?: Array<[rungId: string, on: boolean]>;
  elementStates?: Array<[elementId: string, on: boolean]>;
  activeRungId?: string | null;
  plant?: PlantState;
  changed: string[];
  events: TapeEvent[];
}

export interface TapeMeta {
  id: string;
  projectId: string;
  /** 结构指纹：用于判断磁带是否已过期 */
  projectHash: string;
  startedAt: string;
  /** 该带录制时的模拟步长（ms） */
  stepMs: number;
  speed: SimSpeed;
  capacity: number;
  /** 位打包的索引表：elementId / rungId → 位下标 */
  elementOrder: string[];
  rungOrder: string[];
}

export interface ScanTape {
  meta: TapeMeta;
  keyframes: TapeKeyframe[];
  deltas: TapeDelta[];
  firstSeq: number;
  lastSeq: number;
  length: number;
  /** 环形覆盖导致丢失的最旧帧数 */
  droppedFrames: number;
  /** 项目结构变化后置 true：帧可看，因果解释禁用 */
  stale: boolean;
  sealedAt?: string;
}

export type TapeViewMode = 'live' | 'frozen';

export interface TapeSelection {
  kind: 'element' | 'rung' | 'address' | 'event';
  id: string;
}

export interface TapeCursor {
  mode: TapeViewMode;
  seq: number;
  /** 进入 frozen 前是否在运行，用于「回到实时」恢复 */
  resumeIntent: boolean;
  selection: TapeSelection | null;
}

export interface CausalNode {
  id: string;
  kind: 'rung' | 'element' | 'address' | 'timer' | 'frame';
  refId: string;
  /** 该节点在本帧的判定 */
  verdict: 'on' | 'off' | 'unknown';
  /** 必须带帧号与地址的证据句 */
  evidence: string;
  /** 依赖的上游节点 id */
  dependsOn: string[];
}

export interface CausalTrace {
  tapeId: string;
  seq: number;
  target: TapeSelection;
  result: boolean;
  /** 根因（叶子节点） */
  rootCauses: CausalNode[];
  /** 从目标到根的链路 */
  chain: CausalNode[];
  /** 若 result=false，给出「差哪个条件」的可判定结论 */
  missing: string[];
}

export type TapeRecorderStatus = 'off' | 'armed' | 'recording' | 'full' | 'stale';

export interface TapeState {
  status: TapeRecorderStatus;
  activeTapeId: string | null;
  /** 只放摘要，不放帧；帧在 tapeRuntime 的模块级环形缓冲里 */
  summary: {
    id: string;
    firstSeq: number;
    lastSeq: number;
    length: number;
    droppedFrames: number;
    stale: boolean;
    stepMs: number;
    projectHash: string;
  } | null;
  cursor: TapeCursor;
  config: {
    capacity: number;
    keyframeEvery: number;
    maxChannels: number;
    captureElementStates: boolean;
  };
  degradation: 'none' | 'decimated' | 'reduced-capacity' | 'final-state-only';
}
```

**为什么帧不放进 store**：600 帧 × 每帧上百个字段如果进 React store，每次追加都会让所有订阅者重渲染。帧放在模块级 `TapeRing`（普通对象，非响应式），store 只放 `summary + cursor`；UI 通过 `resolveFrame` 按需取。

### 4.7 与现有模块的接口

| 模块 | 现有能力 | 阶段 8 接入方式 | 改动性质 |
| --- | --- | --- | --- |
| `engine/scanCycle.ts` | `scanOnce(project, prev, options) → ScanResult`，纯函数 | **不改**；作为唯一帧来源 | 无 |
| `engine/index.ts` | `stepSimState` / `stepSimStateBatch` 只返回最终 `SimState` | 新增 `stepSimStateBatchTrace`，返回 `{ state, frames }`；`stepSimState` 内部改为调用 `stepSimStateWithResult`，行为不变 | 追加导出 + 小重构 |
| `store/simStore.ts` | `sim/advance` 批量推进，最多 200 次扫描 | `sim/advance` 内改用 `stepSimStateBatchTrace`，把 `frames` 交给 `tapeRuntime.append()`；**state 仍是纯函数**，副作用只写磁带 | 中等，需在阶段 2 定稿后改 |
| `store/tapeStore.ts` | 无 | 新增切片：`status / summary / cursor / config / degradation` | 新增 |
| `hooks/useSimLoop.ts` | 每帧批量推进，`sim/advance` | 不需要改（若采集放在 reducer 内）；若改为 `useSimLoop` 持有 trace，则需改 | 低 / 可选 |
| `store/selectors.ts` | `selectVariableRows(project, sim)` | 新增 `selectDisplayedSim(sim, tape, seq)`：frozen 时返回由帧投影出的 `SimState` 子集，`forced` 为空、`origins` 不覆盖历史值 | 追加 |
| `store/hooks.ts` | `useStoreSelector` | 新增 `useDisplayedSim()`：同时订阅 `simStore` 与 `tapeStore`，返回投影后的只读视图 | 追加 |
| `features/ladder/RungList.tsx` | 直接订阅 `simStore` 的 `rungStates/elementStates/timers/activeRungId` | 改用 `useDisplayedSim()`；frozen 时读帧投影 | 中等 |
| `features/simulation/SimulationPanel.tsx` | 实时视图 | 加「实时 / 磁带」切换与 `ScanTapeView` | 中等 |
| `features/variables/VariableTablePanel.tsx` | 读 `selectVariableRows` | frozen 时传 `historical`，禁用强制/点动，显示「历史」徽标 | 低 |
| `features/ladder/LadderEditorPanel.tsx` | `locked = status === 'running'` | 改为 `locked = status === 'running' \|\| tapeMode === 'frozen'` | 低，但必须改 |
| `rules/registry.ts` | `registerRule` / `runRules` | **不改**；新增独立的 `TapeFinding`（例如「本带内 Y0/Y1 同时为 ON 共 1 帧」），不混入 `RuleIssue` | 无 |
| `types/rules.ts` | `RuleIssue` 可带 `fix?: AIDiff` | 可选：加 `witness?: { tapeId, fromSeq, toSeq, addresses }`，让规则问题能跳到磁带 | 追加可选字段（阶段 3 文件） |
| `ai/*` / `features/copilot/*` | 4 类卡片、Provider 注册表、演示模式 | 上下文增加 `tapeContext`（选中帧、因果链、变化地址）；复用 `sim-explain` 卡片，**不新增卡片种类** | 中等，需在阶段 3 后 |
| `remote/*` / `features/remote/*` | 配对、MQTT、指令、日志 | 8.3 才做「手机只读看带」；新增 topic payload 类型放 feature 内，不改 `types/remote.ts` 的既有枚举 | 可选，阶段 4 后 |
| `templates/registry.ts` | 4 个模板 | **不改**；磁带场景（起始项目 + 输入脚本 + 讲解点）放新的 `tape/scenarios.ts` | 无 |
| `store/persistence.ts` | 项目 / 设置 / 聊天持久化 | 磁带默认**不持久化**；可选「导出磁带 JSON」走 `downloadJson` | 低 |

#### 4.7.1 批量推进丢帧问题（必须正面处理）

现有 `sim/advance` 一次可能推进多次扫描（10× 档下 33ms 渲染帧内可推进 4 次），而 `stepSimStateBatch` 只返回最终状态。如果只在 dispatch 后记录，会丢掉中间帧，磁带就不是「逐扫描」了。

三个方案：

| 方案 | 做法 | 优点 | 缺点 | 结论 |
| --- | --- | --- | --- | --- |
| A | `stepSimStateBatchTrace` 返回 `{ state, frames }`；`simReducer` 把 frames 交给 `tapeRuntime.append()` | 改动集中在引擎与 simStore；UI 无感；帧完整 | reducer 有一个显式副作用（写磁带），需要单测注入 null sink | **推荐** |
| B | `useSimLoop` 自己跑 trace，再 dispatch `sim/commit(nextState)` | reducer 纯净 | 改变「唯一时钟在 simStore」的约定，`sim/step` 等入口也要改 | 不推荐 |
| C | 只录 dispatch 后的最终帧 | 最简单 | 高倍速下丢帧，违背「逐扫描」卖点 | 淘汰 |

方案 A 的边界：**磁带采集失败绝不能影响仿真**。`append` 全程 `try/catch`；抛错时把 `degradation` 置为 `final-state-only`，仿真继续。

#### 4.7.2 关键函数签名

```ts
// engine/index.ts（新增）
export interface TraceBatchResult {
  state: SimState;
  frames: ScanFrame[];
}

export function stepSimStateBatchTrace(
  project: LadderProject,
  state: SimState,
  count: number,
  meta: TapeMeta,
  options: ScanOptions = {},
): TraceBatchResult;

// engine/tape.ts（新增，纯函数）
export function captureFrame(
  result: ScanResult,
  prev: SimState,
  meta: TapeMeta,
  nextSeq: number,
): ScanFrame;

export function resolveFrame(tape: ScanTape, seq: number): ScanFrame | null;

export function diffFrames(
  from: ScanFrame,
  to: ScanFrame,
): Array<{ address: string; before: boolean | number; after: boolean | number }>;

export function explainFrame(
  project: LadderProject,
  tape: ScanTape,
  seq: number,
  target: TapeSelection,
): CausalTrace;

export function hashProject(project: LadderProject): string;
```

#### 4.7.3 因果链的判定规则（确定性，不依赖模型）

`explainFrame` 不重新仿真，只读帧：

1. **目标线圈**：`result = frame.elementStates[elementId]`。
2. **若为 false**，按梯级从左到右找第一个不成立的串联条件（并联组按「整组是否导通」判断）：
   - 触点 NO：读 `frame.inputsBefore`（X）或 `resolveFrame(seq-1).io`（Y/M）；
   - 触点 NC：同上取反；
   - TON：读 `frame.timers[address]`，若 `done=false`，证据写「已计 2400/3000ms，差 600ms」；
   - 梯级 `disabled`：直接作为根因。
3. **若全部条件成立但线圈仍为 false**，检查同一地址在本帧后续梯级是否被再次写入（双线圈）：证据写「梯级 5 的 COIL Y0 在本帧后写覆盖」。
4. **若目标本身为 ON**，反向给出「是哪些条件让它成立」，用于讲解「为什么亮」。
5. 所有证据句必须包含**帧号 + 地址 + 值**；没有证据的节点不允许出现在链里。

### 4.8 录制、压缩与解码

**写入路径**：

```
useSimLoop → sim/advance → stepSimStateBatchTrace
   → 每帧 captureFrame(result, prev, meta, seq)
   → TapeRing.append(frame)
        ├─ 每 30 帧：写成 TapeKeyframe（全量 + 位打包）
        └─ 其余：算 TapeDelta（只存变化字段）
```

**压缩策略**：

| 数据 | 策略 |
| --- | --- |
| `values` | 只存与上一帧不同的地址；`changed` 已在 `ScanResult` 里给出 |
| `io.inputs/outputs/internal` | 位打包成 `Uint8Array`；只存变化的位 |
| `rungStates` / `elementStates` | 位打包；关键帧全量，差量只存翻转的 id |
| `timers` | 只存 `elapsedMs/done/timing` 变化的定时器 |
| `plant` | 只在关键帧存；差量不存（动画可由输出推导） |
| `events` | 去重 + 上限 400 条；超出丢最旧的非关键事件 |

**解码**：`resolveFrame(seq)` 找 ≤seq 的最近关键帧，顺序重放差量；最坏 29 帧差量，目标 < 0.3ms。

**容量**：默认 600 帧。注意容量按**帧**而不是墙钟：1× 档 600 帧 ≈ 60 秒模拟时间；10× 档 600 帧在约 4.8 秒墙钟内就会写满并开始覆盖。UI 必须显示「预计覆盖时间 = capacity × cycleMs」，避免学生以为「录了很久」。

### 4.9 性能预算与降级

| 指标 | 默认项目目标 | 上限项目目标（100 梯级 / 6400 元件 / 200 变量） | 测量方法 |
| --- | --- | --- | --- |
| 单帧采集开销 | < 0.1ms | < 0.8ms | `performance.now()` 包住 `captureFrame` |
| 单帧解码 | < 0.05ms | < 0.3ms | `resolveFrame` 循环 1000 次取均值 |
| 波形重绘（8 通道 × 600 帧） | < 2ms | < 4ms | Canvas 重绘计时 |
| 两帧 diff | < 1ms | < 5ms | `diffFrames` |
| 600 帧内存 | ~0.1MB | < 4MB（硬上限 8MB） | `performance.memory` 或估算 |
| 拖动时间轴 | 30fps 稳定 | 30fps 稳定 | 连续拖动 10 秒，无长任务 > 50ms |

**四级降级**（从轻到重）：

| 级别 | 触发 | 行为 | UI 提示 |
| --- | --- | --- | --- |
| 0 正常 | — | 600 帧 / 8 通道 / 元件状态全录 | 无 |
| 1 抽帧 | 连续 30 帧采集 > 2ms，或长任务 > 50ms 出现 3 次 | 每 2 帧录 1 帧；关键帧仍全量 | 徽标「1/2 采样」 |
| 2 减容 | 内存估算 > 8MB，或 `deviceMemory ≤ 4` | 容量 300 帧 / 4 通道 / 不录 `elementStates` | 徽标「精简磁带」 |
| 3 末帧 | 采集抛错，或 Canvas 不可用 | 每次 dispatch 只录最终状态；因果链可用性降级为「仅看值」 | 徽标「降级录制」+ 原因 |

**原则**：宁可少录，不可让扫描掉帧；宁可降级，不可让演示中断。

### 4.10 边界情况清单

| 场景 | 处理 |
| --- | --- |
| 磁带写满 | 覆盖最旧帧，`droppedFrames` 累加；事件轨保留最近 400 条；UI 明确「已覆盖 N 帧」 |
| 高倍速录制 | 按帧容量计；显示预计覆盖墙钟时间；建议教学用 1× 或 2× |
| 速度档切换 | 每帧记录 `stepMs`；`simMs` 按帧累加，不按墙钟；活塞式跳变在事件轨标 `gap` |
| 复位 | 封存旧带，开新带；旧带进 history（最多 3 条）供 A/B 对比 |
| 急停 | 继续录，`kind='estop'`，事件轨标红；急停后帧仍可回放 |
| 运行中改项目 | 结构变更立即封带并置 `stale`；帧可看，因果链禁用；横幅提示「项目已变更，磁带仅作历史参考」 |
| 撤销 / 重做 | 视为结构变更 → 同上；不允许把旧带「接回」新项目 |
| 导入项目 | 清空磁带并重新 arm；避免跨项目串帧 |
| 标签页隐藏 | `visibilitychange` 时插一帧 `kind='gap'`，记录墙钟差；切回后不补帧、不跳秒 |
| TON 预设被改 | 帧里记录 `presetMs`；因果链用帧内值，不用当前项目值 |
| 强制输入 | 帧里记录的是「输入映像」（已含强制结果）；回放态变量表不得再叠加当前强制表 |
| 未知 / 重复地址 | `captureFrame` 跳过无效地址；重复地址按变量表顺序取第一个并记 `gap` 事件 |
| 批量推进 > 200 次 | 沿用现有上限；每批最多 200 帧，超出分多次 dispatch |
| 多标签页 | 每个标签页独立 `TapeRing`；不跨标签共享（避免时钟竞争） |
| 刷新 / 关闭 | 磁带不持久化；刷新后从 `off` 开始；可选导出 JSON 另存 |
| 低端手机 | 自动降到级别 2；关闭动画与元件状态；时间轴仍可用 |

### 4.11 失败兜底

| 失败 | 兜底 |
| --- | --- |
| 无 API Key | 因果链完全由 `explainFrame` 生成，不请求模型；Copilot 只做措辞改写；界面不出现「AI 不可用」错误 |
| 断网 | 零网络请求；波形、字体、图标全部本地；DevTools Offline 下走完整演示 |
| 低端手机 | 级别 2 降级；4 通道 / 300 帧；不渲染元件级高亮 |
| 采集异常 | `try/catch` → 级别 3；仿真不停；Toast「磁带已降级，仿真继续」 |
| 帧解码失败 | 返回最近关键帧 + 「该帧已损坏」占位；不抛到 UI |
| 项目已变更 | `stale` 横幅 + 禁用因果按钮；「重新录制」一键开新带 |
| 用户误以为能改历史 | 回放态所有编辑按钮 `aria-disabled` + tooltip「回放只读」；顶部横幅常驻 |
| 时间轴拖太快 | 光标用 `ref + rAF` 更新，store 每 60ms 提交一次；拖动结束再做一次精确 resolve |
| Canvas 不可用 | 退回 `<table>` 事件列表（同时作为无障碍备选） |
| 无障碍 | `aria-live="polite"` 播报「第 N 帧」但限流 1 次/500ms；键盘 `←/→` 逐帧、`Shift+←/→` 十帧、`Home/End` 首末帧 |
| 演示误触 | 「复位」「急停」在回放态仍需二次确认（或先回到实时）；避免讲解中清空磁带 |

### 4.12 验收标准（可判定）

1. **逐帧一致**：默认项目运行 60 秒（600 帧）后，随机抽 5 帧（含首帧、末帧、TON 完成帧、输入变化帧），磁带显示的值、梯级通断、元件得电、TON 剩余时间与当时录屏逐帧一致，**0 处不符**。
2. **TON 精确**：X0 按下后 T0 每帧累加 100ms；磁带能定位「elapsed=0 的起始帧」与「elapsed=3000 的完成帧」，两帧号差恰为 30（30 次累加）；点击事件可跳到对应帧。
3. **一扫描互锁**：同时按 X0 与 X1 后，磁带能定位「Y0 与 Y1 同时为 ON」的帧，且该状态只持续 1 帧；因果链指出「NC 读上一帧 Y0=ON」。
4. **双线圈可见**：在错误示例上，帧详情能同时显示「前一个线圈得电」与「输出映像被后写覆盖」，并列出写者梯级序号。
5. **容量与覆盖**：连续运行超过 600 帧不崩溃；内存不持续增长；UI 显示「已覆盖 N 帧」；事件轨仍可用。
6. **过期保护**：录制中修改任意梯级结构，磁带在 100ms 内置 `stale`；因果解释按钮禁用；项目保存不受影响。
7. **手机可用**：390×844 下可单手拖动时间轴；帧号与关键值可读；触摸目标 ≥44px；连续拖动 10 秒无页面级横向滚动。
8. **性能**：默认项目 1× 档连续运行 60 秒，采集使单次扫描耗时增加 < 0.5ms；上限项目不出现连续 3 次 > 50ms 的长任务；降级按 4.9 触发并可见。
9. **无 Key / 断网**：DevTools Offline + 清空 Key，完整走通「录制 → 拖动 → 因果链 → 回到实时」，控制台无 error。
10. **回放只读**：回放态点击「新增梯级 / 删除 / 插入元件」均被拒绝并给出原因；回到实时后可正常编辑。

### 4.13 3 分钟演示脚本与钩子

**钩子（开场一句话）**：

> **「PLC 的 bug 只活在一个扫描周期里。我们把它录下来，让它可倒带。」**

> 演示前说明：为消除「人手同时按」的抖动，演示使用 `tape/scenarios.ts` 的「同时按下」输入脚本——在第 N 帧的读输入阶段同时置 X0 / X1，保证每次都能复现那一帧。这也是「无硬件、可重复」的一部分。

| 时间 | 操作 | 画面 | 台词 |
| --- | --- | --- | --- |
| 0:00–0:15 | 停在桌面四窗口 | 白色主题、四窗口、默认项目 | 「这是一个纯前端 PLC 工作台。今天只演示一件事：时间旅行。」 |
| 0:15–0:35 | 点「运行」，按 X0 | 扫描计数增长，Y0 得电，电机转 | 「运行后，每个扫描周期都被录进这条磁带。」 |
| 0:35–0:55 | 等 T0 到 3s，Y2 亮 | TON 完成、Y2 亮 | 「3 秒后 Y2 亮。现在暂停，把时间倒回去。」 |
| 0:55–1:25 | 暂停，切「磁带」，拖到 T0 起始帧，连续「下一帧」 | 波形倒退，T0 剩余时间递增，Y 输出晚一帧 | 「同一帧里，线圈已经得电，但 Y 点要到扫描末才刷新——这就是输出映像。」 |
| 1:25–1:55 | 载入「同时按下」场景，暂停，点事件「Y0/Y1 同时 ON」 | 两输出同时亮，因果链展开 | 「互锁都写了，为什么还同时亮？因为这一帧的 NC 读的是上一帧的映像。」 |
| 1:55–2:20 | 切回实时，删掉一个 NC 触点，再切磁带 | 磁带变灰，横幅「项目已变更」 | 「改了程序，旧磁带不会骗你：它立刻标记为历史。」 |
| 2:20–2:40 | 用手机浏览器打开同一地址，进仿真 Tab，展开磁带，拖动 | 手机时间轴同步显示同一带 | 「手机上也能拖动同一台虚拟 PLC 的时间轴。」 |
| 2:40–3:00 | 回到实时，运行，收尾 | 四窗口恢复实时 | 「单步是走一步；磁带是回到那一步，还能问它为什么。」 |

**失败兜底台词**：
- 如果 TON 时间没对上：点事件轨「T0 完成」直接跳帧，不依赖手感。
- 如果手机投屏失败：用 DevTools 响应式模式切 390×844，仍是同一个应用、同一份代码。
- 如果现场误触复位：磁带已封存，从 history 里选回上一条带继续讲。

### 4.14 阶段 8 拆分与文件清单

> 阶段编号：**阶段 8（8.1 → 8.5）**，排在现有阶段 1–7 之后。规模用 S/M/L 标注，不用天数。

#### 阶段 8.1 MVP（规模 M）

**目标**：能录制、能拖动、能同帧回放、能看帧间 diff、能看一条确定性因果链；手机仿真 Tab 可用。

**必须做**：

- `types/tape.ts`、`engine/tape.ts`、`engine/tapeRuntime.ts`（模块级环形缓冲 + sink）。
- `engine/index.ts` 的 `stepSimStateBatchTrace`；`simStore` 的 `sim/advance` 接入。
- `store/tapeStore.ts` + `store/index.ts` 导出。
- `selectDisplayedSim` 投影；`RungList` / `SimulationPanel` / `VariableTablePanel` 使用投影。
- `ScanTapeView` + 波形 + transport + 事件轨 + 帧详情 + 状态徽标。
- 回放态只读锁（`LadderEditorPanel`）。
- 降级 0–2 级。
- 3 个内置磁带场景（默认正反转、传送带延时、交通灯）。

**明确不做**：AI 措辞、双带 A/B、远程看带、持久化、波形反推、反例搜索。

**新增文件（约 12–14 个）**：

```
src/types/tape.ts
src/engine/tape.ts
src/engine/tapeRuntime.ts
src/store/tapeStore.ts
src/features/simulation/tape/ScanTapeView.tsx
src/features/simulation/tape/TapeWaveform.tsx
src/features/simulation/tape/TapeTransport.tsx
src/features/simulation/tape/TapeEventTrack.tsx
src/features/simulation/tape/TapeFrameDetail.tsx
src/features/simulation/tape/TapeCausalPanel.tsx
src/features/simulation/tape/TapeStatusBadge.tsx
src/features/simulation/tape/tape.css
src/tape/scenarios.ts
```

**改动既有文件（约 9 个）**：

```
src/engine/index.ts           追加 stepSimStateBatchTrace
src/store/simStore.ts         sim/advance 采集帧
src/store/index.ts            导出 tapeStore
src/store/selectors.ts        追加 selectDisplayedSim
src/store/hooks.ts            追加 useDisplayedSim
src/features/ladder/RungList.tsx          改用投影
src/features/ladder/LadderEditorPanel.tsx 回放只读锁
src/features/simulation/SimulationPanel.tsx 实时/磁带切换
src/features/variables/VariableTablePanel.tsx 历史值徽标
```

#### 阶段 8.2 增强（规模 M）

- 因果链覆盖「触点 / TON / 双线圈 / 禁用梯级」全部节点类型。
- 双带 A/B 对比：同项目两次运行、或改前 / 改后，并排显示首次分歧帧。
- 规则问题带 `witness`：点「缺互锁」直接跳到「两输出同时为 ON」的帧。
- Copilot 接入：上下文带 `tapeContext`，复用 `sim-explain` 卡；无 Key 用模板。
- 导出磁带 JSON（`TapeExportV1`，只导出事件 + 关键帧，体积可控）。
- 8.2 的可选开关：冲突发声（吸收 C8 的一小部分，不单独立项）。

#### 阶段 8.3（C2 MVP + 远程只读，规模 M/L）

- 波形反推练习（C2）接入，用磁带做失败回放；详见 5.13。
- 手机远程只读看带（依赖阶段 4 的传输稳定；新增 topic 的 payload 类型放 feature 内）。

#### 阶段 8.4（C2 完整 + C3 反例，规模 L，按需）

- C2 的 holdout 向量、随机化初始值、结构可疑提示、题目作者模式。
- 反例猎手（C3）接入，把反例路径直接渲染成磁带帧。
- 「从这一帧分叉重跑」：只在明确标注「新实验」的前提下做，不允许悄悄改写历史。

#### 阶段 8.5（C7 事故包，可选）

- 事故剧场（C7）作为案例包接入；内容与免责声明先行，技术复用 8.1 的磁带。

### 4.15 与阶段 2–7 的冲突与排期

| 既有文件 / 模块 | 所属阶段 | 改动方式 | 冲突级别 | 说明 |
| --- | --- | --- | --- | --- |
| `engine/scanCycle.ts` | 2 | 不改 | 无 | 只消费 `ScanResult` |
| `engine/index.ts` | 2 | 追加导出 | 低 | 不改既有函数签名 |
| `store/simStore.ts` | 2 | `sim/advance` 增加采集 | **中** | 必须等阶段 2 的 action 形状定稿 |
| `hooks/useSimLoop.ts` | 2 | 可选不改 | 低 | 采集放 reducer 时不需要动 |
| `features/simulation/SimulationPanel.tsx` | 2 | 加视图切换 | **中** | 面板已经较满，需要重排内部布局 |
| `features/ladder/RungList.tsx` | 2 | 改用投影 hook | **中** | 不能直接读 `simStore`，否则回放会显示实时值 |
| `features/ladder/LadderEditorPanel.tsx` | 2 | 增加 frozen 锁 | 低 | 一行条件 + tooltip |
| `features/variables/VariableTablePanel.tsx` | 1 / 4 | 历史徽标 | 低 | 只加展示态，不改数据类型 |
| `types/rules.ts` | 3 | 可选 `witness` 字段 | 低 | 追加可选字段，不破坏既有规则 |
| `ai/*` / `features/copilot/*` | 3 | 上下文 + 模板 | **中** | 需要阶段 3 的 `contextBuilder` 已存在 |
| `remote/*` / `features/remote/*` | 4 | 仅 8.3 只读看带 | 低 | 不改既有指令枚举 |
| `templates/registry.ts` | 3 / 5 | 不改 | 无 | 场景独立注册 |
| `store/index.ts` | 1 / 2 | 追加导出 | 低 | 无行为变化 |
| `store/uiStore.ts` / `MobileTabView.tsx` | 1 | 不改 | 无 | 不新增 Tab |

**结论**：与阶段 2–7 **没有文件级硬冲突**；有 4 处中等耦合（`simStore`、`SimulationPanel`、`RungList`、Copilot 上下文），都要求在对应阶段定稿后**追加**，而不是回改设计。

**排期建议**：

- 首选：**阶段 7 之后，作为阶段 8.1**。此时 2/3/4 的 action、卡片、传输都已定稿，追加成本最低。
- 次选：如果必须提前，最早在**阶段 5 之后**插队（此时 2/3/4 均已完成），但不能早于阶段 2——没有逐扫描的 `ScanResult`，磁带无从录起。
- 不建议在阶段 2 进行中插入：`simStore` 与 `SimulationPanel` 正在改，磁带会与实时联动抢同一块代码。

---

## 5. 深挖 B：C2 时序考古（Waveform Archaeologist）

### 5.1 一句话与定位

> **波形是梯形图留下的脚印。把脚印交给学生，让他把程序走回来。**

C1 是「给程序，看波形」；C2 是「给波形，写程序」。两者共用同一套扫描帧数据，但教学方向相反：C1 训练**解释**，C2 训练**反推**。这也是「学习科研」赛道里更稀缺的能力——读别人写的程序、从现象定位逻辑。

### 5.2 教学落点

| 能力 | 传统作业 | 时序考古 |
| --- | --- | --- |
| 从行为反推意图 | 缺少训练；学生只会「按题目写」 | 给波形，让学生判断「这里到底用了自锁、互锁还是定时器」 |
| 时序敏感 | 静态检查通过就以为对 | TON 早一拍、互锁晚一帧，波形立刻分歧 |
| 反例思维 | 老师口头说「这样不行」 | 系统给出「第 7 条向量、第 38 帧、Y1 应为 OFF 实际 ON」 |
| 等价类意识 | 学生以为「只有一种标准答案」 | 判分看行为等价，不看写法；不同结构只要波形一致都通过 |
| 证据表达 | 学生说「我觉得对了」 | 学生必须让 12 条测试向量都通过，并用分歧帧解释原因 |

### 5.3 两种模式

**出题模式（老师 / 内置）**：

1. 选一个参考项目（可用现有模板，也可新建）。
2. 定义通道（哪些 X 是刺激、哪些 Y/T 参与判分）。
3. 定义刺激向量（第几帧把哪个 X 置 ON/OFF）。
4. 用参考项目跑引擎，生成参考波形，固化成 JSON。
5. 定义约束（最大梯级数、允许元件、地址白名单）与三级提示。

**答题模式（学生）**：

1. 打开题目，看到 brief、约束、参考波形（X 刺激 + Y/T 目标）。
2. 在梯形图编辑器里写程序（从半成品开始，降低空白页焦虑）。
3. 点「判定」，系统在同样的刺激向量下跑学生项目，逐帧比对。
4. 失败 → 首个分歧帧 + 自动磁带 + 提示；修改后重判。
5. 通过 → 「12/12 条测试向量通过（有限样本）」+ 规范分（规则问题单列）。

### 5.4 交互流程与状态机

```
[idle] ──打开题目──► [briefing] ──开始──► [drawing] ──点判定──► [checking]
                        ▲                    │  ▲                  │
                        │                    │  └──修改/继续练习──┐ │
                        │                    │                    │ ▼
                        │                    └──退出（确认）──► [idle]（恢复原项目）
                        │                                         │
                        └──下一题──────────────── [pass] ◄────────┤
                                                   [fail] ◄────────┤
                                                   [invalid] ◄─────┤
                                                   [aborted] ◄─────┘
```

| 当前 | 事件 | 下一 | 副作用 |
| --- | --- | --- | --- |
| idle | `drill/open(id)` | briefing | 备份当前项目到 `backupProject`；加载题目起始项目 |
| briefing | `drill/start` | drawing | 初始化 `DrillAttempt`；锁定项目 hash |
| drawing | 编辑 | drawing | 正常走 `projectStore`；不自动判定 |
| drawing | `drill/check` | checking | 快照项目 hash；编辑锁；启动判定（Worker / 分片） |
| checking | 判定完成（全过） | pass | 写 `DrillAttempt`；显示「有限样本」声明 |
| checking | 判定完成（有分歧） | fail | 记录首个分歧；生成临时磁带；编辑器解锁 |
| checking | 约束不满足 / 项目异常 | invalid | 给出具体原因；不写入 attempt 历史 |
| checking | 用户取消 / 超时 | aborted | 终止计算；恢复编辑器；不改变项目 |
| fail | 看提示 L1/L2/L3 | fail | 逐级展开提示；不自动改程序 |
| fail | 修改 | drawing | 清除当前判定高亮；保留 attempt 历史 |
| pass | 下一题 | briefing | 备份与恢复逻辑同上 |
| 任意 | 退出 | idle | 恢复 `backupProject`；若学生改过，二次确认 |

**关键设计决策**：练习模式使用**临时项目**，退出时恢复原项目。否则学生做完题，自己的演示项目被覆盖，体验灾难。

### 5.5 界面落位

#### 桌面

- **左窗口（梯形图编辑）**：顶部加 `DrillBriefBar`（题目、约束、判定按钮），下方仍是现有编辑器；进入练习模式时标题变为「梯形图编辑 · 练习：延时 + 互锁」。
- **右上窗口（原仿真区）**：切换为 `WaveformCheckView`——参考波形（虚线）+ 学生波形（实线）+ 判定结果 + 分歧列表 + 「跳到分歧帧」。
- **右下窗口（Copilot）**：`HintCard` 显示三级提示；不自动泄露答案。
- **底部变量表**：只高亮参与判分的通道，加「评分通道」徽标；不参与判分的 M 不显示评分标记。

```
┌ 梯形图编辑 · 练习：延时 + 互锁 ────────────────────┐
│ 目标：X0 后 2 帧 Y0 亮；Y1 不得与 Y0 同时亮         │
│ 约束：≤4 梯级 / NO NC COIL TON / X0 X1 Y0 Y1 T0     │
│ [半成品梯级...]                        [判定 12 条] │
└─────────────────────────────────────────────────────┘
┌ 波形判定 ───────────────────────────────────────────┐
│ X0  ▁▔▔▔▔▁▁                                        │
│ Y0  ▁▁▔▔▔▔▁   ← 参考（虚线） / 你的（实线）          │
│ Y1  ▁▁▁▁▁▔▔                                        │
│ 11/12 通过 · 第 7 条 · 第 38 帧 · Y1 应为 OFF       │
│ [跳到该帧] [看提示 L1]                              │
└─────────────────────────────────────────────────────┘
```

#### 紧凑布局

右侧分区切换到「波形判定」；左窗口宽度收窄，`DrillBriefBar` 改为两行（题目 + 约束/按钮）。

#### 手机

- **梯形图 Tab**：编辑 + 底部 sticky「判定」条；`DrillBriefBar` 折叠成一行，点开展开约束。
- **仿真 Tab**：波形 + 判定结果 + 分歧列表；点分歧跳回梯形图并定位梯级。
- **Copilot Tab**：提示卡。
- 不新增 Tab；切 Tab 不丢草稿；判定中显示进度条，可取消。

### 5.6 核心数据结构（TypeScript）

新增 `src/types/drill.ts`：

```ts
import type { ElementKind, LadderProject } from './project';

export interface WaveformChannel {
  address: string;
  label: string;
  area: 'X' | 'Y' | 'M' | 'T';
  /** 是否参与判分；X 是刺激，不判分 */
  graded: boolean;
  /** 展示顺序 */
  order: number;
}

export interface StimulusEvent {
  /** 在第 seq 次扫描的「读输入」阶段生效 */
  seq: number;
  address: string;
  value: boolean;
}

export interface StimulusVector {
  id: string;
  label: string;
  /** 该向量的总扫描帧数 */
  steps: number;
  events: StimulusEvent[];
  /** 通道初值；缺省取项目变量初值 */
  initial?: Record<string, boolean | number>;
}

export interface ReferenceFrame {
  seq: number;
  values: Record<string, boolean | number>;
}

export interface ReferenceTrace {
  drillId: string;
  stepMs: number;
  /** 生成参考波形时的引擎版本；不一致时禁用判定 */
  engineVersion: string;
  frames: ReferenceFrame[];
  /** 生成参考波形时的项目指纹，用于版本校验 */
  sourceProjectHash: string;
}

export interface DrillConstraints {
  maxRungs: number;
  maxElementsPerRung: number;
  allowedKinds: ElementKind[];
  addressWhitelist: string[];
  allowPresetChange: boolean;
}

export interface DrillHint {
  level: 1 | 2 | 3;
  text: string;
  rungIndex?: number;
}

export interface WaveformDrill {
  id: string;
  title: string;
  brief: string;
  difficulty: 1 | 2 | 3;
  /** 起始项目：用现有模板 id，或内联一个项目快照 */
  templateId?: string;
  starterProject?: LadderProject;
  channels: WaveformChannel[];
  vectors: StimulusVector[];
  reference: ReferenceTrace;
  constraints: DrillConstraints;
  hints: DrillHint[];
  /** 仅用于回归测试，不在 UI 暴露 */
  solutionProject?: LadderProject;
}

export interface Divergence {
  vectorId: string;
  seq: number;
  address: string;
  expected: boolean | number;
  actual: boolean | number;
  area: WaveformChannel['area'];
}

export interface VectorResult {
  vectorId: string;
  pass: boolean;
  firstDivergence?: Divergence;
  scannedFrames: number;
  durationMs: number;
}

export type DrillVerdict = 'pass' | 'fail' | 'invalid' | 'aborted';

export interface DrillAttempt {
  drillId: string;
  projectHash: string;
  startedAt: string;
  finishedAt?: string;
  verdict: DrillVerdict;
  vectorResults: VectorResult[];
  /** 失败时自动关联的临时磁带 id */
  tapeId?: string;
  /** 规则问题只作「规范分」，不参与行为判分 */
  ruleIssueIds: string[];
  /** 通过时也必须为 true，UI 据此显示「有限样本」声明 */
  sampleOnly: true;
}
```

判定函数放在 `src/drills/grade.ts`，引擎只提供「按向量跑帧」：

```ts
// engine/sequence.ts（新增，纯函数）
export function applyStimulus(
  base: boolean[],
  vector: StimulusVector,
  seq: number,
): boolean[];

export function runVector(
  project: LadderProject,
  vector: StimulusVector,
  stepMs: number,
): { frames: ReferenceFrame[]; durationMs: number };

// drills/grade.ts（新增，纯函数）
export function gradeDrill(
  drill: WaveformDrill,
  project: LadderProject,
  options?: { stepMs?: number; maxVectors?: number },
): DrillAttempt;
```

### 5.7 判定算法与复杂度

```ts
for (const vector of drill.vectors.slice(0, maxVectors)) {
  let sim = createInitialSimState(project, { cycleMs: drill.reference.stepMs });
  if (vector.initial) sim = withInitialValues(sim, vector.initial);

  for (let seq = 1; seq <= vector.steps; seq += 1) {
    const inputs = applyStimulus(sim.io.inputs, vector, seq);
    sim = stepSimState(project, sim, { inputs, forced: {} });

    for (const channel of gradedChannels) {
      const expected = reference.frames[seq - 1].values[channel.address];
      const actual = sim.values[channel.address];
      if (!Object.is(expected, actual)) {
        return divergence(vector.id, seq, channel, expected, actual);
      }
    }
  }
}
```

**判定口径**：

| 通道 | 比较方式 | 说明 |
| --- | --- | --- |
| Y（BOOL） | 严格相等 | 最重要的行为判据 |
| T（TIMER） | 严格相等（`elapsedMs`） | 同一 `stepMs` 下应逐帧一致；改预设会立即分歧 |
| M（BOOL） | 默认不判分 | 学生可用 M 做中间变量，写法不同不应扣分；只有题目明确要求时才判 |
| X | 不判分 | 由刺激向量驱动，双方相同 |

**复杂度**：`向量数 × 帧数 × 单次扫描成本`。默认项目 12 × 80 × 0.1ms ≈ 96ms；上限项目 12 × 80 × 12ms ≈ 11.5s，必须降级或放 Worker。策略：

- 预算 > 1.5s：自动降到 6 条向量 × 60 帧，并在 UI 明示「已精简向量」。
- 始终在 Worker 中跑；Worker 不可用时用 `setTimeout` 分片，每片 100 帧。
- 判定中可取消；取消后不写 attempt。

**等价性表述**：

- 通过：显示「通过 12/12 条测试向量（有限样本，**不等价于形式化证明**）」。
- 失败：显示「存在反例」——这是强结论，因为确实找到了一条具体轨迹。
- 不通过 ≠ 程序一定错（可能只是写法不同但行为在未覆盖的输入上等价）；这点必须在 UI 说明，避免误导。

**防作弊（MVP 只做前两条）**：

1. 约束门禁：不允许白名单外的地址、不允许超限梯级 / 元件、不允许题外元件种类。
2. 规范分单列：规则问题不阻断通过，但显示「规范分 70/100」，避免「行为对但写法脏」被当成满分。
3. 完整版：隐藏 holdout 向量（不在 UI 展示，只参与判定）；判定时随机化向量顺序与初始 M 值；对「按帧硬编码」的结构（例如大量仅由 M 计数器驱动的分支）给出「结构可疑」提示，但不一票否决。

### 5.8 与现有模块的接口

| 模块 | 接入方式 | 改动性质 |
| --- | --- | --- |
| `engine/scanCycle.ts` | 不改；`stepSimState` 是判定核心 | 无 |
| `engine/sequence.ts` | 新增 `applyStimulus` / `runVector` | 新增 |
| `store/drillStore.ts` | 新增：`status / drillId / attempt / hintLevel / backupProject` | 新增 |
| `features/ladder/LadderEditorPanel.tsx` | 练习模式加 `DrillBriefBar`；判定中锁编辑 | 中等 |
| `features/simulation/SimulationPanel.tsx` | 练习模式切换为 `WaveformCheckView` | 中等（与 C1 共用切换容器） |
| `features/copilot/CopilotPanel.tsx` | 显示 `HintCard`；可选「让 AI 解释这个分歧」 | 中等，需阶段 3 后 |
| `rules/registry.ts` | 判定前跑 `runRules`，只算规范分 | 无改动，只调用 |
| `templates/registry.ts` | 起始项目可复用模板；不新增模板类型 | 无 |
| `remote/*` / `features/remote/*` | 练习模式是同一页面的本地布局，不是远程 client | MVP 不接入；手机通过本机布局完成，不做跨设备同步 | 无 |
| `tape/*` | 失败时创建临时磁带并跳到分歧帧 | 依赖 C1 8.1 |
| `store/persistence.ts` | 练习成绩存 localStorage（`laddermind:drills:v1`，最多 20 条） | 新增一个 key |
| `scripts/build-drills.mjs` | 用 esbuild 打包一个 TS 入口，导入引擎与题目定义，生成 `src/drills/data/*.json` | 新增构建脚本（与 `rules:check` 同套路） |

**构建期生成参考波形**（关键）：参考波形必须由**参考项目**在构建时生成，不能在运行时用学生项目生成，否则判分没有基准。脚本流程：

```
drills/source/*.ts（参考项目 + 向量 + 约束）
   → esbuild 打包 → node 运行 runVector
   → 输出 drills/data/*.json（reference.frames）
   → 前端只读 JSON，不打包参考项目源码
```

参考项目源码可不进前端包，避免学生从 bundle 里直接抄答案；`solutionProject` 只留在测试用例里。

### 5.9 性能与边界

| 场景 | 处理 |
| --- | --- |
| 默认项目判定 | 目标 < 1.5s；Worker + 进度条 |
| 上限项目判定 | 自动精简向量（6×60）；仍超时则提示「项目过大，仅判定前 6 条」 |
| Worker 不支持 | 分片 `setTimeout`，每片 100 帧；可取消 |
| 参考波形缺失 / 版本不符 | 拒绝开始，提示「题目数据损坏，请重新加载」；不静默用空参考 |
| 学生项目结构在判定中被改 | 判定用快照 hash；结束后若 hash 变化，结果标记「基于旧版本」，不写通过 |
| 学生用禁用元件 | `invalid`，指出具体元件与约束；不进入 fail |
| 空项目 / 0 梯级 | `invalid`，提示「至少写一个梯级」 |
| TON 预设被改且题目禁止 | `invalid`；若允许，按实际预设判分（自然会在分歧帧暴露） |
| 重复地址 / 未定义地址 | 先跑规则；未定义地址 → `invalid`（无法可靠判分） |
| 首帧就分歧 | 仍显示 seq=1 与通道；允许「看参考波形」 |
| 多个分歧 | 只报第一个（最短反例），其余折叠；避免信息过载 |
| 手机低端机 | 只跑 6×60；波形 3 通道；判定中禁用动画 |
| 退出练习 | 恢复备份项目；若备份 hash 与当前不符，二次确认 |

### 5.10 失败兜底

| 失败 | 兜底 |
| --- | --- |
| 无 Key / 断网 | 判定、波形、提示全部本地；AI 只做可选润色，不参与判分 |
| 题目 JSON 丢失 | 回退到 3 道内置题（随包发布）；不出现空白页 |
| 参考波形与引擎版本不一致 | 题目带 `engineVersion`；不一致时禁用判定并提示「题目需重新生成」 |
| Worker 崩溃 | 主线程分片重试一次；仍失败 → `aborted`，保留学生项目 |
| 判定超时 | 10s 硬超时；提示「已精简向量，是否继续」 |
| 学生看不懂分歧 | 三级提示：L1 指方向、L2 指梯级、L3 指具体元件；不直接给答案 |
| 通过但写法脏 | 规范分卡片列出规则问题，允许一键修复（走既有 Diff 流程） |
| 演示现场改题 | 题目只读；老师改题需在构建期重新生成，避免现场数据不一致 |

### 5.11 验收标准（可判定）

1. **三题可用**：3 道内置题在断网、无 Key 下均可打开；参考波形渲染 < 300ms。
2. **参考解通过**：内置参考解对每题的所有向量 100% 通过；UI 显示「有限样本」声明，绝不出现「已证明等价」。
3. **错误解失败**：去掉互锁的错误解在预期向量、预期帧、预期通道上产生分歧；点「跳到该帧」后磁带定位到同一 `seq` 并高亮该通道。
4. **约束门禁**：插入禁用元件或超过梯级上限 → `invalid` 并指出具体原因；不崩溃、不误判为 fail。
5. **性能**：默认项目 12×80 向量判定 < 1.5s；上限项目自动精简并明示；判定过程可取消。
6. **编辑安全**：判定中修改项目 → 结果标记「基于旧版本」；退出练习后原项目 hash 与进入前一致。
7. **手机可用**：390×844 下波形可读、判定按钮 ≥44px、无横向溢出；切 Tab 不丢草稿。
8. **构建可复现**：`npm run drills:build` 重新生成 3 个题目 JSON，与仓库内文件字节一致（或仅时间戳字段不同）。

### 5.12 3 分钟演示脚本与钩子

**钩子（开场一句话）**：

> **「这段波形，是一个梯形图留下的脚印。现在，请把程序走回来。」**

| 时间 | 操作 | 画面 | 台词 |
| --- | --- | --- | --- |
| 0:00–0:20 | 打开「时序考古」题 | 左梯形图、右三条波形、下方约束 | 「平时我们写程序看波形；今天反过来，给波形，写程序。」 |
| 0:20–0:50 | 读题：X0 后 2 帧 Y0 亮；Y1 与 Y0 互斥 | 波形上标出 2 帧延迟与互斥区 | 「两条约束，一条是延时，一条是互锁。」 |
| 0:50–1:35 | 在半成品上补 TON 与 NC 触点 | 梯形图逐步成形 | 「这里需要一个 TON；这里需要一个 NC，读的是 Y0 的上一帧。」 |
| 1:35–2:05 | 点判定 | 11/12 通过，第 7 条第 38 帧分歧 | 「11 条过了，但第 7 条暴露了：Y1 早亮了一帧。」 |
| 2:05–2:30 | 点「跳到该帧」 | 磁带回放，Y1 与 Y0 同时亮 | 「不是写法错，是时序错。波形不会说谎。」 |
| 2:30–2:45 | 加互锁，重判 | 12/12 通过，显示「有限样本」 | 「通过 12 条向量——注意，是有限样本，不是形式化证明。」 |
| 2:45–3:00 | 收尾 | 题目列表 / 下一题 | 「下一步，我们会用反例搜索，把『没覆盖到的输入』也找出来。」 |

**失败兜底台词**：
- 如果现场改代码太慢：直接加载「半成品 + 一个错误」的预设，把时间留给判定与回放。
- 如果判定超时：切到「精简向量」档，说明「大项目会自动降级，保证课堂节奏」。

### 5.13 阶段拆分与文件清单

**阶段 8.3（MVP，规模 M）**：

- 新增：`types/drill.ts`、`engine/sequence.ts`、`drills/grade.ts`、`drills/registry.ts`、`drills/data/*.json`（3 题）、`store/drillStore.ts`、`features/drill/DrillBriefBar.tsx`、`WaveformCheckView.tsx`、`ReferenceWaveform.tsx`、`DivergenceList.tsx`、`drill.css`、`scripts/build-drills.mjs`。
- 改动：`features/ladder/LadderEditorPanel.tsx`（brief bar + 判定锁）、`features/simulation/SimulationPanel.tsx`（视图切换）、`store/index.ts`、`store/persistence.ts`（成绩）、`package.json`（`drills:build` 脚本）。
- 依赖：C1 的 `resolveFrame` 与临时磁带（用于失败回放）；若 C1 延期，可先做「无回放的判定器」，但演示力减半。

**阶段 8.4（完整版，规模 M/L）**：

- holdout 向量、随机化初始值、结构可疑提示。
- TON 预设变更的判分策略、多通道波形叠加、题目作者模式（导入 JSON）。
- 与 C3 打通：判定失败后，用有界搜索找出「学生程序在哪些未测试输入下也会错」，把反例变成下一道题。

**与既有阶段的冲突**：主要集中在 `LadderEditorPanel`、`SimulationPanel`、`CopilotPanel` 三个阶段 2/3 文件，均为「追加视图切换 / 追加一张卡」，不改数据模型；`templates` 与 `rules` 不需要改。

---

## 6. 落地建议：先做哪一个

### 6.1 结论

**先做 C1 扫描磁带，作为阶段 8.1。**

一句话理由：

> **它用一条可拖动的时间轴，把 PLC 最抽象的四条扫描语义变成评委 30 秒就能看懂的「倒放」；而引擎已经把每一帧所需的数据都算出来了，我们只是把它接住。**

### 6.2 理由：落在「评委三分钟」与「成本可控」上

**评委三分钟能不能看懂**：

1. 不需要解释架构。评委看到「时间轴往回拖，Y 灯跟着倒着灭」，立刻理解这是时间旅行。
2. 有一个**强证据画面**：同时按 X0/X1 的那一帧，Y0 与 Y1 同时亮。这是 PLC 教学里最经典、最反直觉的现象，静态图讲不清，磁带上只要 3 秒。
3. 叙事闭环：运行 → 暂停 → 倒带 → 找到一帧 → 问为什么 → 得到「NC 读上一帧」→ 回到实时。整个故事没有一句需要 AI 或网络。
4. 手机上同一根时间轴，天然回应「移动端能不能呈现」。

**实现成本是否可控**：

1. 引擎已经产出 `ScanResult` 的**全部字段**，不需要重新设计仿真；新增的是采集、压缩、解码、UI。
2. 不需要新依赖、不需要后端、不需要 API Key；最重的技术点是 Canvas 波形与环形缓冲，都是成熟做法。
3. 改动集中在 9 个既有文件，且都是「追加」：一个 action 分支、一个投影函数、一个视图切换、一个只读锁。
4. 它是 **C2 / C3 / C4 / C7 的共同底座**：先做磁带，后续概念的边际成本递减；先做别的，最后还是要回来补磁带。
5. 它不改变任何既有语义，失败模式是「少录几帧」，不是「仿真算错」——风险可控。

### 6.3 MVP 与完整版的边界

| 能力 | MVP（8.1） | 完整版（8.2+） | 判定 |
| --- | --- | --- | --- |
| 录制容量 | 600 帧，环形覆盖 | 可配置 300–1200 帧 | 600 帧够 1× 档 60 秒 |
| 通道 | X / Y / M / T 选 6–8 条 | 任意监控变量 + 派生通道（扫描耗时、TON 余量） | MVP 够讲清四个知识点 |
| 回放 | 拖动、逐帧、首末帧、事件跳转 | 播放速度 0.5×/1×/2×、循环区间 | MVP 不需要自动播放 |
| 帧详情 | 值、变化地址、当前梯级、TON | 元件级依赖图、双线圈写者列表 | MVP 先给「结论」 |
| 因果链 | 线圈级：触点 / TON / 双线圈 / 禁用梯级 | 任意元件、任意帧、自然语言改写 | MVP 必须确定性可答 |
| 双带对比 | 不做 | A/B 并排、首次分歧帧 | 完整版再做 |
| 规则联动 | 不做 | `RuleIssue.witness` 跳帧 | 依赖阶段 3 定稿 |
| Copilot | 不做 | `sim-explain` 卡 + 磁带上下文 | 无 Key 用模板 |
| 远程 | 不做 | 手机远程只读看带 | 依赖阶段 4 |
| 持久化 | 不持久化 | 导出磁带 JSON | MVP 保持内存态，避免 quota |
| 波形反推 | 不做 | C2（阶段 8.3） | 独立阶段 |
| 反例搜索 | 不做 | C3（阶段 8.4） | 独立阶段 |
| 分叉重跑 | 不做 | 明确标注「新实验」后允许 | 高风险，最后做 |

### 6.4 明确不做

- **不在回放态允许编辑**：这是教学清晰度问题，不是技术限制。
- **不把磁带做成视频导出**：录屏是另一条产品线；磁带的价值是「可查询」，不是「可分享」。
- **不做真实 PLC 的逐帧回放**：真实 PLC 的 I/O 时序受网络与适配器抖动影响，MVP 只针对 MockPLCAdapter；真实模式只显示「采样帧」，不承诺逐扫描精确。
- **不持久化每一帧到 localStorage**：quota 风险高；需要分享时导出精简 JSON（事件 + 关键帧）。
- **不引入图表库 / 状态库 / 时间旅行库**：Canvas + 自研环形缓冲足够，保持零依赖。

### 6.5 风险与缓解

| 风险 | 可能性 | 影响 | 缓解 |
| --- | --- | --- | --- |
| 采集拖慢扫描 | 中 | 高 | 每帧预算 0.8ms；超预算立即降级；采集异常不影响仿真 |
| 高倍速下磁带很快写满 | 高 | 中 | UI 显示「预计覆盖时间」；教学建议 1×/2×；事件轨不丢 |
| 回放态与实时态混淆 | 高 | 高 | 顶部常驻横幅、整屏去饱和、编辑锁、按钮改名「回到实时」 |
| 手机小屏放不下 | 中 | 中 | 抽屉 + 4 通道 + 只显示一句话结论；不堆元件树 |
| 内存超限 | 低 | 高 | 8MB 硬上限 + 级别 2 降级 + `performance.memory` 监测 |
| 评委说「这不就是监控 / 单步」 | 高 | 中 | 开场钩子直接打「倒带」；用「一帧互锁」证据区分；不强调「监控」 |
| 演示误触复位 | 中 | 中 | 回放态复位二次确认；旧带进 history 可找回 |
| 与阶段 6/7 的复盘数据冲突 | 低 | 低 | 磁带作为证据源，不修改阶段 6/7 的数据结构 |

### 6.6 成功判据

演示结束后，如果满足以下四条，C1 就算成功：

1. 至少一位非 PLC 专业评委能用自己的话说出「这是把扫描周期倒带」。
2. 评委在 3 分钟内看到一次「同一扫描两个输出同时亮」的因果证据。
3. 评委问「AI 在哪里」时，回答是「这里不需要 AI，确定性因果链更强；AI 只负责改写措辞」。
4. 手机端能拖动同一根时间轴，且不卡顿。

---

## 7. 评委问答预案

**Q1：这不就是 PLCSIM / TIA Portal 的监控和单步吗？**
A：单步只能前进，监控表看的是当前值；磁带是**可倒放、可对比、可追问**。更关键的是，它把「扫描末刷新」「NC 读上一帧」做成了可视证据，而不仅是数值。TIA 的 Trace 更偏变量曲线，未检索到把每个扫描的 I/O 映像固化成可拖动磁带并联动四窗口的教学工具。

**Q2：时间旅行调试早有了（rr、Replay.io、WinDbg TTD），你们新在哪？**
A：通用调试器的时间粒度是「指令 / 事件」，没有 PLC 的扫描语义：输入映像冻结、输出扫描末刷新、TON 按步长累计。我们以**扫描周期**为帧，并且把梯形图、变量表、被控对象、AI 解释都对齐到同一帧。这是领域机制，不是通用技术的搬运。

**Q3：为什么不做后端？600 帧够吗？**
A：零后端是约束也是优势：断网可演示、数据不出浏览器。600 帧在 1× 档是 60 秒模拟时间，足够讲清所有扫描语义；满载会环形覆盖并明示「已覆盖 N 帧」；需要更长时可以调容量或导出关键帧。真实课堂不需要「录一整节课」，需要的是「录下出错的那 10 秒」。

**Q4：AI 在哪里？没有 Key 怎么办？**
A：因果链是确定性函数，不依赖模型；没有 Key 也能给出「第 87 帧、X2 为 OFF、因为上一帧 Y0=ON」这样的结论。有 Key 时，模型只负责把结论改写成更自然的语言，并经过结构化校验，不允许改变结论。这是设计原则，不是降级妥协。

**Q5：和阶段 6 的故障盲盒、阶段 7 的反向导师什么关系？**
A：盲盒负责「出题与注入故障」，反向导负责「让学生讲」，磁带负责「复盘证据」。三者可以串成闭环：盲盒注入 → 学生排障 → 导师追问 → 磁带回放证据。但阶段 8 不修改 6/7 的设计，只提供可选接口。

**Q6：为什么不是 C2 时序考古先做？它看起来更原创。**
A：C2 更原创，但它需要 C1 的磁带做失败回放，否则「分歧帧」只是一行文字；而且它需要一整套题目数据与构建流程。C1 是底座，先做底座，C2 的边际成本最低。评委三分钟内，C1 的「倒放」也比 C2 的「做题」更容易秒懂。

**Q7：这算「市场上此前没有」吗？**
A：我们不声称「全球首创」。可辩护的说法是：在公开资料范围内，**未检索到**把扫描周期作为可倒放帧、并与梯形图 / 变量表 / 被控对象 / 手机端同帧联动的教学工具。我们的贡献是机制组合与教学落位，不是发明「时间旅行调试」本身。

---

## 8. 阶段排期与文件冲突总结

### 8.1 建议排期

```
阶段 1 ─► 阶段 2 ─► 阶段 3 ─► 阶段 4 ─► 阶段 5 ─► 阶段 6 ─► 阶段 7 ─► 阶段 8.1（C1 MVP）
                                                                      ├─► 8.2（C1 增强）
                                                                      ├─► 8.3（C2 MVP + 远程只读）
                                                                      ├─► 8.4（C2 完整 + C3 反例）
                                                                      └─► 8.5（C7 事故包，可选）
```

- **首选**：阶段 7 之后接 8.1。
- **如果阶段 6/7 尚未实现**：8.1 可以在阶段 5 之后启动（此时 2/3/4 已定稿），但 8.1 的「规则 witness」要等阶段 3，「远程看带」要等阶段 4。
- **不可早于阶段 2**：没有 `ScanResult` 的逐帧数据，磁带无从录起。
- **不建议在阶段 2 进行中插入**：`simStore` 与 `SimulationPanel` 正在改，磁带会与实时联动抢同一块代码。

### 8.2 冲突结论（回答「是否有文件冲突」）

**没有文件级硬冲突；有 4 处中等耦合，均需在对应阶段定稿后追加。**

| 耦合点 | 所属阶段 | 冲突级别 | 处理 |
| --- | --- | --- | --- |
| `store/simStore.ts` 的 `sim/advance` 采集帧 | 2 | 中 | 阶段 2 完成后追加 `stepSimStateBatchTrace` 与 tape sink |
| `features/simulation/SimulationPanel.tsx` 增加「实时 / 磁带」 | 2 | 中 | 不改面板外壳，只加视图切换；注意 1366×768 高度预算 |
| `features/ladder/RungList.tsx` 改用显示投影 | 2 | 中 | 否则回放会显示实时值；需在阶段 2 联动完成后改 |
| `features/copilot/*` 上下文加入磁带摘要 | 3 | 中 | 阶段 3 的 `contextBuilder` 存在后追加，不改卡片种类 |
| `types/rules.ts` 可选 `witness` | 3 | 低 | 追加可选字段，不破坏既有规则 |
| `features/remote/*` 只读看带 | 4 | 低 | 8.2 才做，payload 类型放 feature 内 |
| `templates/registry.ts` | 3 / 5 | 无 | 磁带场景独立注册，不新增模板类型 |
| `store/uiStore.ts` / `MobileTabView.tsx` | 1 | 无 | 不新增 Tab |

### 8.3 与阶段 6 / 7 的接口边界（可选）

- 阶段 6 的 `DebriefReport` 可以引用 `tapeId + seq` 作为「你当时在这一帧做了什么」的证据；阶段 8 只提供 `resolveFrame` 与 `diffFrames`，不修改其报告结构。
- 阶段 7 的 `BlindSpotCard` 可以链接到「能证明该知识点的帧」；同样只读引用，不反向修改。
- 如果阶段 6/7 的实现尚未开始，阶段 8.1 不需要等它们。

---

## 9. 附录

### 9.1 评分计算明细

| 概念 | 计算式 | 总分 |
| --- | --- | ---: |
| C1 | 4.0×0.20 + 5.0×0.25 + 5.0×0.20 + 4.0×0.15 + 5.0×0.15 + 5.0×0.05 | 4.65 |
| C2 | 4.5×0.20 + 4.5×0.25 + 4.0×0.20 + 3.0×0.15 + 4.5×0.15 + 5.0×0.05 | 4.20 |
| C3 | 5.0×0.20 + 5.0×0.25 + 3.5×0.20 + 2.0×0.15 + 4.5×0.15 + 5.0×0.05 | 4.18 |
| C7 | 4.0×0.20 + 4.5×0.25 + 4.0×0.20 + 3.0×0.15 + 4.5×0.15 + 5.0×0.05 | 4.10 |
| C8 | 4.0×0.20 + 3.0×0.25 + 4.5×0.20 + 4.0×0.15 + 5.0×0.15 + 5.0×0.05 | 4.05 |
| C4 | 3.0×0.20 + 4.0×0.25 + 4.5×0.20 + 4.5×0.15 + 3.5×0.15 + 5.0×0.05 | 3.95 |
| C5 | 3.5×0.20 + 4.5×0.25 + 3.5×0.20 + 2.0×0.15 + 5.0×0.15 + 4.0×0.05 | 3.78 |
| C6 | 3.0×0.20 + 3.5×0.25 + 4.5×0.20 + 4.0×0.15 + 3.5×0.15 + 5.0×0.05 | 3.75 |
| C10 | 3.0×0.20 + 4.0×0.25 + 4.0×0.20 + 3.5×0.15 + 3.5×0.15 + 5.0×0.05 | 3.70 |
| C9 | 3.5×0.20 + 3.0×0.25 + 2.5×0.20 + 2.0×0.15 + 4.0×0.15 + 3.0×0.05 | 3.00 |

### 9.2 术语表

| 术语 | 含义 |
| --- | --- |
| 扫描帧（ScanFrame） | 一次完整扫描结束时的语义快照，包含输入映像、输出映像、梯级通断、元件得电、TON、被控对象 |
| 磁带（ScanTape） | 由连续扫描帧组成、可定位与回放的环形缓冲 |
| 关键帧（Keyframe） | 每 N 帧保存一次的全量快照，用于快速解码 |
| 差量帧（Delta） | 只记录与上一帧不同字段的帧 |
| 因果链（CausalTrace） | 从目标线圈反推到触点 / 定时器 / 上一帧映像的确定性证据链 |
| 见证（Witness） | 规则或性质被违反时给出的一条具体轨迹（帧序列 + 输入） |
| 刺激向量（StimulusVector） | 题目中驱动输入的一组「第几帧把哪个 X 置为什么」的事件 |
| 参考波形（ReferenceTrace） | 由参考项目在构建期生成的逐帧输出，用于判分 |
| 分歧帧（Divergence） | 学生波形与参考波形第一次不一致的帧 |
| 投影（Projection） | 回放态下，用帧数据临时替换实时 `SimState` 的只读视图，不写回 store |

### 9.3 竞品与参考清单（公开资料层面）

| 名称 | 类型 | 与本议题相关的已知能力 |
| --- | --- | --- |
| TIA Portal（西门子） | 工程软件 | 在线监控、监控表、Trace、PLCSIM 仿真、多用户工程 |
| CODESYS | 工程软件 | 在线监控、Trace、仿真、SVN 集成 |
| S7-PLCSIM / PLCSIM Advanced | PLC 仿真 | 虚拟 PLC、暂停 / 继续、API 调用 |
| Factory IO | 被控对象仿真 | 3D 场景库、驱动对接、场景搭建 |
| PLC Fiddle | 浏览器梯形图仿真 | 在线编辑、基础仿真、练习 |
| LogixPro | 教学仿真 | RSLogix 风格编辑、I/O 仿真 |
| MCGS | 组态 / HMI | 监控画面、报警、数据记录 |
| PLCverif（CERN） | 形式化验证 | PLC 程序模型检验、反例 |
| NuSMV / NuXmv / UPPAAL | 模型检验 | 时序逻辑、可达性、反例路径 |
| rr / WinDbg TTD / Replay.io | 通用时间旅行调试 | 录制与回放执行、反向单步 |
| GitHub Copilot / JetBrains AI | 代码助手 | 行内问答、解释、改写 |
| Figma / VS Code Live Share | 协作 | 多人实时协作、共享会话 |
| git blame / IDE Local History | 版本归因 | 逐行归因、本地历史、回滚 |

> 以上仅列「已知同类」，不代表完整竞品调研；答辩时如被追问，应说明「公开资料范围内未检索到同类机制」，而不是断言不存在。

### 9.4 变更记录

| 版本 | 日期 | 变更 |
| --- | --- | --- |
| v1.0 | 2026-12-19 | 首版：10 个概念、评分矩阵、C1 / C2 深挖、阶段 8 拆分与冲突结论 |

---

## 10. 本轮结论摘要

1. **创意池**：C1 扫描磁带、C2 时序考古、C3 反例猎手、C4 假设沙盘、C5 造物台、C6 图上追问、C7 事故剧场、C8 扫描声景、C9 同机审查、C10 变更考古。
2. **筛选**：C1（4.65）> C2（4.20）> C3（4.18）> C7（4.10）> C8（4.05）> C4（3.95）> C5（3.78）> C6（3.75）> C10（3.70）> C9（3.00）。
3. **深挖**：C1 扫描磁带、C2 时序考古；两者共用「扫描帧记录」底座。
4. **落地**：先做 C1，阶段 8.1；MVP 只做「录制 / 拖动 / 同帧回放 / 帧详情 / 确定性因果链 / 手机抽屉 / 降级」。
5. **冲突**：与阶段 2–7 无文件级硬冲突；4 处中等耦合需在阶段 2/3 定稿后追加；建议排在阶段 7 之后，最早不早于阶段 5，绝不早于阶段 2。


