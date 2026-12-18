# LadderMind AI 阶段 6 功能设计：故障注入盲盒 + AI 排障教练

> 版本：v1.1（阶段 6 设计交付物 + 2026-12-19 开放问题锁定）
> 状态：已评审，Q1~Q5 结论见第 11 节；标注「锁定」的决策不得擅自更改。
> 上位文档：[design.md](./design.md)（阶段 0 架构设计）。本文档只补充阶段 6 的增量设计，遵循 `design.md` 1.3 的 C-01 ~ C-21 约束与第 15 章锁定的 L-1 ~ L-7 决策。
> 依赖：阶段 2（扫描引擎）、阶段 3（AI Copilot + 规则引擎）已就绪；阶段 4/5 为可选增强。
> 本轮范围：**只产出设计文档**，不写业务代码。第 11 节记录 5 个开放问题的最终结论（2026-12-19 锁定）。

---

## 0. 阅读指引

| 角色 | 必读章节 |
| --- | --- |
| 产品 / 评委 | 1、4、8、9.4 |
| 引擎实现者 | 2、3、7.2、7.3 |
| AI / 教练实现者 | 4、7.3、8.4 |
| 前端 / 移动端 | 6、8 |
| 评审放行 | 9.3、10.3 |

### 术语对齐（本文档 ↔ 现有代码骨架）

`design.md` 是阶段 6 的**实现契约来源**；`src/types/*.ts` 当前是阶段 1 的简化骨架，两者存在命名差异。实现阶段 6 时以 `design.md` 为准，差异如下（**不要求本轮修改骨架**，但阶段 6 落地前必须完成收敛）：

| 概念 | design.md | 现骨架 `src/types` | 处理 |
| --- | --- | --- | --- |
| 地址区 | `AddressArea = 'X'\|'Y'\|'M'\|'T'` | `VariableArea`（多 `C`） | 故障类型基线只用 X/Y/M/T，`C` 区不参与注入 |
| 运行状态 | `SimStatus` | `SimRunStatus` | 阶段 6 统一用 `SimStatus` |
| IO 快照 | `SimState.io: IOSnapshot` | `SimState.values: Record<string, boolean\|number>` | 注入钩子按 `IOSnapshot` 写，兼容层在 simulator 内 |
| 卡片种类 | `AICard`（4 类） | `AICardKind`（4 类枚举） | 阶段 6 **新增** `coach` / `debrief` 两类（第 6.5 节） |
| 规则问题 | `RuleIssue.description` | `RuleIssue.message`（design.md） | 门禁只读 `severity` 与 `ruleId`，不受影响 |

### 阶段 6 增量硬约束（锁定）

| 编号 | 约束 | 说明 |
| --- | --- | --- |
| F-01 | 注入不得进入 `LadderProject` | 故障是运行态，与 `SimState` 同级；导出 JSON 永不带故障字段 |
| F-02 | 单次只注入一个故障 | `session.activeFaultCount ≤ 1`，必须先 resolve/reveal/abort 才能开新盒 |
| F-03 | 注入必须静默 | 梯形图编辑器、变量表、AI 上下文、规则面板均不得出现故障标记或参数 |
| F-04 | 单次故障必须可解 | 注入前通过「静态门禁 + 潜伏门禁 + 局部门禁」，否则拒绝注入并换候选 |
| F-05 | 判定不在模型侧 | 对错由 `judgeRootCause()` 确定性判定；模型只负责追问与叙述 |
| F-06 | 无 Key 可完整玩 | 断网/无 Key 时降级为本地规则式教练，全流程（含复盘）可走完 |
| F-07 | 急停优先于一切 | 急停（`priority=100`）不被盲盒暂停、不被拦截；盲盒只进入 `suspended` |
| F-08 | 真实 PLC 适配器零改动 | `adapterId !== 'mock'` 时盲盒入口禁用，注入钩子不挂载 |
| F-09 | 现有令牌与版式不变 | 复用 `#FFFFFF/#F8FAFC/#E5E7EB/#0F172A/#2563EB/#16A34A/#F59E0B/#DC2626`、`--radius: 12px`、8px 间距、禁用渐变 |
| F-10 | 可退出 | 顶栏「⋯」菜单提供「关闭盲盒训练」，一键清空 runtime 回到无故障运行 |

---

## 1. 定位与教学落点

### 1.1 一句话定义

在右上仿真区放一个「故障盲盒」按钮：AI 从注册表里**静默**挑一种典型故障注入当前程序，学生只能通过变量表、单步调试和 Copilot 对话去逼近根因；AI 扮演**不直接给答案的排障教练**，最后产出一份可留档的排障路径复盘。

### 1.2 排障训练闭环（五拍）

| 拍 | 学生动作 | 系统 / AI 动作 | 训练的能力 |
| --- | --- | --- | --- |
| 注入 | 点「故障盲盒」 | 抽样 → 门禁校验 → 静默注入 → 记录冻结的观测窗口 | — |
| 观测 | 运行、单步、看变量表、看 I/O 灯、看定时器 | 高亮真实值变化（不带故障标记）；记录观测事件 | 现象识别、数据采集 |
| 假设 | 说出「我猜是 X」 | 教练只追问、不确认（避免猜对/猜错二值反馈） | 提出可证伪的假设 |
| 验证 | 改输入、单步对比、强制某地址 | 引擎如实反馈；规则引擎做静态解释 | 实验设计、因果隔离 |
| 复盘 | 提交根因 | 引擎判定 → 生成 `DebriefReport` | 结构化表达、方法沉淀 |

与普通仿真的差别：普通仿真里「程序跑不通」几乎总是**自己写错**，学生按静态检查改到不报错就结束了；盲盒把「程序看起来是对的」和「设备不听话」拆开，逼学生用**运行时证据**而不是静态检查去定位问题。

### 1.3 与「学习科研」赛道的教学价值

| 教学痛点 | 盲盒怎么解 | 可留档的证据 |
| --- | --- | --- |
| 真实产线禁止学生随意制造故障 | 在纯前端仿真层注入，零设备风险、零停机成本 | 每次训练的 `seed` 可复现 |
| 普通仿真器没有「异常体验」，学生只会写不会修 | 四类典型故障按注册表扩充，可反复抽题 | 故障类型 / 难度 / 命中率分布 |
| 排障能力难以量化 | 四维评分（定位、提问、观测、耗时）确定可算 | `DebriefReport.score` |
| 一对多教学无法逐个盯过程 | 时间线（单步次数、强制次数、提问内容）自动记录 | `timeline` + `metrics` |
| 演示/比赛缺少「有难度但可控」的桥段 | 固定 seed 的演示模式，3 分钟可完整闭环 | 9.4 演示脚本 |

对「学习科研」赛道的定位：它不是「加个小游戏」，而是把**排障过程数据化**——同一份项目、同一颗种子、同一套评分维度，可做前后测对比（对照组只做静态检查，实验组做盲盒训练），这正好是教学研究需要的可复现实验台。

### 1.4 为什么教练角色必须由 AI 承担

| 若去掉 AI | 后果 |
| --- | --- |
| 直接显示答案 | 学生形成「点一下看答案」路径，训练退化为阅读题，无法迁移 |
| 固定提示文本 | 提示与当前 `scanCount`/实际值脱节，学生照着文本也验证不了 |
| 纯规则式问答 | 规则只能匹配关键词，无法把「Y0 不亮」翻译成「你观察到 X0 在哪个扫描周期发生了变化？」这种**基于真实值**的追问 |

AI 的不可替代性在于三件事，且都可被验收：

1. **把现象翻译成观测动作**：学生说「电机不转」，教练必须从当前快照里挑出最值得看的那一个地址和那一个扫描区间。
2. **控制信息释放节奏**：每轮只给一个追问、分级提示，答案永远晚于学生的观测。
3. **把散乱过程写成复盘**：把时间线、假设、验证动作组织成可读的排障路径。

同时必须反向约束：**AI 不判卷**。判定交给 `judgeRootCause()`（F-05），否则模型幻觉会让「答对了被判错」。

### 1.5 明确不做

- 不做多故障叠加、不做故障连锁传播（会破坏「单次一个、可解」的可判定性）。
- 不做真实 PLC 写入（F-08）。
- 不做排行榜 / 成绩上传（无后端，C-03）。
- 不做「AI 直接修好程序」：教练模式禁产出 `AIDiff` 修复补丁（会直接泄题）。
- 不做运行时随机抖动采样：所有随机都前移到「抽题」阶段（见 3.3）。

---

## 2. 故障类型注册表设计

### 2.1 契约

注册表是**配置化**的：新增故障类型 = 新增一个 `FaultSpec` 文件 + 在 `registry.ts` 里 `register()` 一行，**不改注入主流程、不改教练流程、不改评分公式**。

```ts
// src/engine/faults/types.ts（契约）
export type FaultCategory =
  | 'sensor-jitter'    // 传感器信号抖动
  | 'timer-reset'      // 定时器被意外复位
  | 'interlock-short'  // 互锁触点被短接
  | 'coil-tamper';     // 线圈地址被篡改

/** 故障何时「武装」：未武装前，注入前后的扫描结果必须逐字段一致 */
export type ArmCondition =
  | { kind: 'on-first-activation' }                       // 输入区首次从全 false 变为非全 false（学生第一次按按钮）
  | { kind: 'after-scans'; scans: number }                 // 运行若干扫描后
  | { kind: 'concurrent-inputs'; addresses: string[] };    // 多个输入同时成立（如 X0 与 X1 同时按）

export interface FaultSpec<P = FaultParams> {
  id: FaultCategory;
  /** 中文名，仅用于复盘与教师视角；教练对话中按提示级别决定是否出现 */
  label: string;
  /** 教学难度 1~3，用于抽题权重与评分基线 */
  level: 1 | 2 | 3;
  /** 该故障是否可能被静态检查（规则引擎）直接发现；必须为 false，否则拒绝注册 */
  staticRevealable: boolean;
  /** 可检测的现象特征（教练与评分使用，绝不进入 AI 上下文与 UI） */
  traits: string[];
  /** 该项目是否允许本类故障（结构前提） */
  applicable(project: LadderProject): boolean;
  /** 枚举本项目下全部合法参数组合；返回值即候选池 */
  candidates(project: LadderProject): P[];
  /** 参数 → 标准答案键（判定依据） */
  answerKey(params: P): AnswerKey;
  /** 注入形态：值级钩子还是结构级影子补丁 */
  shape: 'value-hook' | 'shadow-patch';
}
```

### 2.2 四类基线

#### 2.2.1 `sensor-jitter` 传感器信号抖动（值级，难度 1）

| 项 | 内容 |
| --- | --- |
| 参数 | `address`（X 区）、`periodScans`（4~8）、`dropScans`（固定 1）、`phaseOffset`（0~periodScans-1）、`arm` |
| 生效位置 | 扫描阶段①「读输入」之后覆盖输入映像位（不影响学生按键的物理态） |
| 现象特征 | 变量表 / I/O 灯里该 X 以**固定节奏**出现 1 个扫描周期的 OFF；下游 Y 随之通断；关联 TON 的 `elapsedMs` 反复回落；异常与 `scanCount % periodScans` 同相 |
| 检测签名 | 最近 24 个扫描内该地址翻转次数 ≥ 3，且相邻翻转间隔恒定 |
| 前提 | 该 X 至少被 2 个梯级引用；项目存在 TON 或在运行态可观察到下游 Y 变化 |
| 不可解风险 | 若该 X 只在一条无输出的梯级里 → `candidates()` 直接排除 |

#### 2.2.2 `timer-reset` 定时器被意外复位（值级，难度 2）

| 项 | 内容 |
| --- | --- |
| 参数 | `timerAddress`（T 区）、`resetWhenElapsedPct`（50~80）、`periodScans`（5~9）、`arm` |
| 生效位置 | 扫描阶段③「推进定时器」之后，把 `elapsedMs` 归零（等效于定时器使能路径上被误加了一条复位指令） |
| 现象特征 | T 进度条到某个百分比就回跳 0；`remainMs` 永远不收敛；依赖 `done` 的 Y 永不点亮；回跳时刻呈周期性 |
| 检测签名 | 最近 40 个扫描内该定时器 `elapsedMs` 出现 ≥2 次单调递减，且回跳点百分比一致 |
| 前提 | 项目存在 TON，且其 `done` 位被至少一个线圈引用 |
| 不可解风险 | TON 结果无人引用 → 现象不可见 → 排除 |

#### 2.2.3 `interlock-short` 互锁触点被短接（结构级，难度 2）

| 项 | 内容 |
| --- | --- |
| 参数 | `bypassElementId`（某 `NC` 互锁触点）、`address`、`arm = concurrent-inputs` |
| 生效位置 | 影子项目求值时该元件**恒通**（元件仍在梯形图上显示，不删除、不改 id） |
| 现象特征 | 单独正转、单独反转都完全正常；**同时**按下正转与反转时 Y0、Y1 同时得电，电机动画出现双向抖动；松开任一按钮即恢复 |
| 检测签名 | 存在扫描使 `Y0 && Y1` 同时为 true（正常程序不可能出现） |
| 前提 | 项目存在对另一个 Y 的 `NC` 触点（`interlock.group` 或规则 `missing-interlock` 认可的判定口径） |
| 不可解风险 | 项目本身已缺互锁（错误示例）→ 门禁拒绝（见 3.6） |

#### 2.2.4 `coil-tamper` 线圈地址被篡改（结构级，难度 3）

| 项 | 内容 |
| --- | --- |
| 参数 | `coilElementId`（Y 区 `COIL/SET` 元件）、`fromAddress`、`toAddress`、`arm` |
| 生效位置 | 影子项目把该元件的 `address` 改写为 `toAddress`，**elementId 与顺序不变**（编辑器渲染、得电高亮、Diff 定位全部不受影响） |
| 现象特征 | 按 X0 启动后 Y0 灯不亮，但另一个「本不该亮」的地址在变量表亮起；该地址在梯形图中找不到任何驱动它的线圈（"凭空得电"） |
| 检测签名 | 某地址得电，但全项目无任何 `COIL/SET` 写它；且该地址在故障前恒为 false |
| 前提 | `toAddress` 必须**已存在于 `variables`**（否则规则 `undefined-address` 会直接暴露故障），且未被任何线圈写入（否则触发 `double-coil`） |
| 不可解风险 | 找不到合规 `toAddress` → `candidates()` 返回空 → 该类别不参与抽题 |

> **为什么篡改目标必须已定义**：规则面板是学生的常规工具。若篡改到一个未定义地址，`undefined-address` 会立刻在诊断抽屉里报出来，盲盒就变成「点开诊断」的游戏。同理，目标地址被选为「无人驱动的已定义地址」后，静态规则完全不报警。

### 2.3 候选生成与可解性门禁

```ts
// src/engine/faults/candidates.ts（契约）
export interface FaultCandidate {
  spec: FaultSpec;
  params: FaultParams;
  answerKey: AnswerKey;
  /** 门禁结论，全部通过才可入池 */
  gates: { static: boolean; latent: boolean; local: boolean };
  reason?: string;  // 未通过原因，仅开发期日志可见
}

export function buildCandidates(project: LadderProject): FaultCandidate[];
export function assertSolvable(c: FaultCandidate, project: LadderProject): boolean;
```

候选池生成顺序：

1. 遍历注册表所有 `FaultSpec`；`applicable(project) === false` 的整类跳过。
2. 每类 `candidates(project)` 展开为具体参数组合。
3. 对每个组合跑 `assertSolvable()` 的三道门禁（3.5）。全部通过入池。
4. 池为空 → 盲盒按钮禁用，tooltip「当前程序没有适合的排障训练场景（建议先补一个定时器或互锁）」。
5. 抽题：`pickWithSeed(seed, 'category', pool)`，权重按 `level` 反比（难度 3 出现概率降低，避免演示抽到最难）。

### 2.4 扩展新故障类型的三步

1. `src/engine/faults/specs/xxx.ts` 写一个 `FaultSpec`（`staticRevealable: false`）。
2. `registry.ts` 里 `register(xxxSpec)` 一行。
3. 在 `engine/faults/__tests__/solvability.test.ts` 的矩阵里加入「该类别 × 4 个模板」的可解性用例。

主流程（注入 / 教练 / 评分 / 复盘）**不需要改动**；若新类别需要新的注入形态，先在 `FaultShape` 里扩展并在此文档登记。

---

## 3. 注入机制

### 3.1 三层静默边界

```
┌─ 设计态（可持久化 / 可导出 / 可进 AI 上下文） ────────────────────────────┐
│ projectStore.state.project : LadderProject                              │
│ LadderEditor / 规则面板 / contextBuilder / 项目导出 全部只读它            │
└───────────────────────────┬─────────────────────────────────────────────┘
                            │ 开启盲盒时复制（structuredClone）
                            ▼
┌─ 影子运行态（仅在内存，不落盘、不导出、不进上下文） ──────────────────────┐
│ faultRuntime.shadowProject : LadderProject   // 仅结构级故障改写 address   │
│ faultRuntime.instance      : FaultInstance   // 参数 + schedule + answer  │
│ faultRuntime.armed         : boolean                                  │
└───────────────────────────┬─────────────────────────────────────────────┘
                            │ simulator.step() 内部替换 project 实参
                            ▼
┌─ 引擎钩子（值级修正） ───────────────────────────────────────────────────┐
│ beforeScan(project, prev, runtime) → { project, inputPatch, armed }     │
│ afterScan(prev, result, runtime)   → ScanResult（同步 changedVariables） │
└──────────────────────────────────────────────────────────────────────────┘
```

**四区联动不破的前提**：影子项目保留全部 `rungId / elementId / 顺序`，只改 `address` 或加一个运行时 `bypass` 标记。因此 `simState.elementStates` 仍按 `elementId` 索引，梯形图得电高亮、当前梯级指示、变量表 `focusAddress` 定位全部继续正确。

**为什么不做「运行时覆盖 projectStore」**：会同时污染导出、AI 上下文、Diff 基线、撤销栈与规则输入，等于把教学故障变成数据损坏，且违反 C-13 的「不可静默改写」。

### 3.2 值钩子 vs 结构钩子

| 方案 | 适用 | 优点 | 风险 | 结论 |
| --- | --- | --- | --- | --- |
| 值级钩子（改 IO/定时器值） | 抖动、定时器复位 | 零结构改动，`stepOnce` 纯函数不动 | 只能造「值异常」，造不出「接线错」 | **采用** |
| 结构级影子补丁（改影子项目） | 互锁短接、线圈篡改 | 能表达「程序/接线被改」的真实故障 | 一旦泄漏到设计态就毁项目 | **采用，但严格隔离** |
| 直接改设计态项目 | — | 实现最省事 | 污染导出/上下文/Diff/撤销 | **禁止** |
| 改 `scanCycle.ts` 内部 | — | 时序最贴近真实 | 破坏纯函数与可单测性 | **禁止** |

结论：**两类故障各用其形，统一收敛到 `FaultRuntime` 一个对象**；`stepOnce` 签名与实现保持 `design.md` 7.1 的契约不变，钩子挂在有状态层 `engine/simulator.ts`（正是 5.6.4 里唯一调用 `stepOnce` 的地方）。

### 3.3 随机种子与确定性

- 随机**只发生在抽题**：`seed`（32 位整数，默认 `Date.now() & 0x7fffffff`）→ `mulberry32(seed)` → 依次抽取类别、目标地址、相位参数。
- 抖动/复位的触发时刻在注入时**物化为 `schedule: number[]`**（升序扫描序号）。运行时**零随机**：`if (schedule.includes(scanCount)) apply()`。这样同 seed 两次运行逐扫描可比对（验收 A2）。
- 种子在 UI 状态条以等宽小字显示（如 `seed 4F2A19C3`），用于演示复现与教师复核；它不是答案（不含类别与地址）。
- 抽题器版本 `resolverVersion: 1` 写入 `session`，算法变更时旧 session 一律归档为 `aborted` 并提示（避免"同 seed 不同题"造成困惑）。

### 3.4 单故障与状态机

```
idle ──点「故障盲盒」──► arming（校验：适配器=mock、项目 0 error、intentionalErrors=false、sim 未运行）
                          │ 成功：注入 + 保存 session
                          ▼
                       active ◄──────────────┐
                          │                 │ resume
          ┌───────────────┼──────────────┐  │
          │               │              │  │
     急停/暂停       提交根因        超过 15 分钟
          ▼               ▼              ▼
      suspended       resolved       revealed（揭晓答案，定位分计 0）
          │
     学生点「中止」
          ▼
      aborted（生成残缺复盘，无答案）
```

规则：

1. `activeFaultCount ≤ 1`（F-02）；`arming` 时若已有未结束 session → 拒绝并提示「先完成或中止当前训练」。
2. 仅 `sim.status` 为 `idle / paused` 时允许开启；运行中点击 → 先弹「将复位仿真并注入故障，继续？」确认后 `reset` 再注入。
3. `suspended` 只由两种原因进入：急停锁存、学生主动暂停超过 60s（防止挂机刷时间）。救援：解除急停后自动 `resume`，不判失败。
4. 结束态（`resolved / revealed / aborted`）**不可回退**，只可导出复盘或开新盒。

### 3.5 「表面正常但跑不起来」的三道门禁

| 门禁 | 判定 | 不通过的处置 |
| --- | --- | --- |
| G1 静态不可见 | 对**影子项目**跑 `rules.runAll()`，新增 `error` 数必须为 0；`warning` 新增数 ≤ 0 | 换参数；整类不可行则排除该候选 |
| G2 潜伏期 | `arm` 条件未成立时，注入前后各 3 个 `ScanResult` 逐字段深比较必须完全一致（时序、IO、梯级、定时器） | 收紧 `arm` 条件或调整 `periodScans` |
| G3 局部性 | 单次注入只影响 **1 个地址**或 **1 个梯级**的语义；不得改变 `sim.status`、不得触发 `estopLatched`、不得让单帧扫描耗时增加 > 20% | 排除候选（说明参数命中面过大） |

补充：G2 保证「学生不操作时一切正常」，G3 保证「不是整机崩了」——两者合起来才是「表面正常，但一用就出问题」的真实故障感。

### 3.6 与「错误示例（缺互锁 / 双线圈）」的隔离

`brokenInterlockExample` 模板带 `intentionalErrors: true`，其静态问题会与注入故障混淆，导致不可解或误判。策略：

| 项目状态 | 盲盒入口 | 说明 |
| --- | --- | --- |
| 0 个 `error` 级 issue 且 `intentionalErrors !== true`（可含 `warning/info`） | 可用 | 正常训练；`warning` 不影响可解性，不阻断开启 |
| 存在 `error` 级 issue | **禁用** | tooltip：「当前程序还有 1 个错误，先修好再开始排障训练」+ 提供「打开诊断」按钮 |
| `intentionalErrors === true`（即使当前 0 error） | **禁用** | 错误示例模板的静态问题会与注入故障混淆，必须先修复或换模板 |
| `error` 出现在注入之后（学生自己改坏） | 训练继续，但该 `error` 不计入故障判定 | 结束时复盘标注「本次训练期间项目被修改，评分仅统计故障定位」 |

组件级 `applicable()` 再兜一层：`interlock-short` 要求互锁 `NC` 完整存在（用与 `missing-interlock` 相同的判定口径反查），`coil-tamper` 要求存在「已定义且未被写入」的地址。双保险，防止"注入了一个本来就坏的程序"。

### 3.7 持久化与导出

| Key | 内容 | 预算 | 写入时机 |
| --- | --- | --- | --- |
| `laddermind:blindbox:v1` | `BlindBoxSession`（当前未结束的一局） | < 8KB | 状态变更 / 每次 hint / hypothesis / 每 10s 心跳 |
| `laddermind:debrief:v1` | `DebriefReport[]`（最近 10 份） | < 60KB | 复盘生成后立即写 |

复用 `design.md` 4.10 的迁移与配额策略：`QuotaExceededError` 时先清 `debrief`，再清过期 `blindbox`，最后提示导出。

导出脱敏矩阵：

| 载体 | 是否包含故障信息 | 说明 |
| --- | --- | --- |
| 项目 JSON（`LadderProject`） | **否** | 故障从未进入 `project`，`schemaVersion` 不变，无需迁移 |
| 手机端 `project` 消息 | 否 | 只发设计态摘要 |
| 进行中的 `BlindBoxSession` 导出 | **禁止** | 按钮置灰，防止提前泄题 |
| 已结束的 `DebriefReport` JSON | 是（含 `rootCause.groundTruth`） | 复盘本身需要答案；`containsGroundTruth: true` 显式标注 |
| `DebriefReport` 文本 | 是 | 教师留档用；学生可自行选择不导出 |

> 说明（写进 README 与文档，不写进 UI 弹窗）：纯前端无法阻止学生打开 DevTools 读取 localStorage。**本文档不宣称这是安全边界**，只保证「正常交互路径不可见」；教学诚信由课堂约束，`session` 中的字段命名也不做混淆（混淆只是自欺）。

### 3.8 刷新恢复

1. 启动时读 `laddermind:blindbox:v1`，计算 `projectFingerprint`（`FNV-1a(JSON.stringify({rungs, variables}))`，与 session 中记录比对）。
2. 指纹一致 → 用 `seed + category + schedule + shadowPatch` **精确重建** `FaultRuntime`（不重抽题），恢复 `hintLevelUsed`、`attempts`、`timeline`；`SimState` 按 4.5 原则回到 `idle`，状态条提示「训练已恢复 · 请重新运行」。
3. 指纹不一致（学生刷新前改过程序）→ `status = 'aborted'`，生成残缺复盘（不含答案），Toast：「项目已变更，本次训练已归档，可查看排障过程但不再判定答案」。
4. `sim` 状态永不恢复；`armed` 重置为 false，等学生重新操作触发（保证 G2 不被刷新绕过）。

---

## 4. AI 排障教练策略

### 4.1 角色契约（system prompt 硬规则，锁定）

```
你是 PLC 实训的排障教练。学生正在排查一个已知故障，但你绝对不能说出答案。
规则：
R1 每轮最多提出 1 个问句（全文问号 ≤ 1）。不要连续追问多个点。
R2 每次回复必须至少引用 1 个来自"实时观测"的真实值，格式：`Y0 = OFF（扫描 #312）`。
   严禁编造地址、值或扫描号；只能使用提供的观测数据。
R3 在提示级别 < 3 时，禁止出现根因词：抖动、短接、篡改、被复位、旁路、注入、故障类型名称。
R4 禁止给出修复代码、修复步骤、AIDiff 或"改哪一行"的建议；你只引导观测与推理。
R5 学生直接索要答案时，回应："我需要先知道你看到了什么"，并允许其点击「提示」升级级别。
R6 不确认学生假设的对错（不说"对了/错了"）；只追问可验证的观测。
```

### 4.2 上下文注入（白名单 / 黑名单）

```ts
// src/ai/faultCoach/types.ts（契约）
export interface FaultCoachContext {
  active: true;
  elapsedMs: number;
  scanCount: number;
  studentTurnCount: number;
  hintLevelUsed: 0 | 1 | 2 | 3;
  /** 学生主动关注过的地址（变量表点击 / 搜索 / focusAddress 触发） */
  observedAddresses: string[];
  stepCount: number;
  forceCount: number;
  /** 最近 5 轮对话（已裁剪为纯文本） */
  recentTurns: Array<{ role: 'student' | 'coach'; text: string }>;
  /** 最近 12 个扫描的真实变化摘要，供教练引用 */
  changeDigest: Array<{ address: string; from: boolean | number; to: boolean | number; scanCount: number }>;
}
```

| 允许进入 | 禁止进入 |
| --- | --- |
| 设计态项目（`projectDigest`，与现有 8.2 一致） | `FaultInstance`、`FaultSpec`、`answerKey`、`params` |
| 仿真实时快照（X/Y/M/T 当前值、`scanCount`、活跃梯级） | `schedule`、`shadowPatch`、`traits` |
| 学生观测行为统计 | `blindbox` localStorage 原文、seed |
| 最近 5 轮对话 | 规则引擎在影子项目上的 issue 列表 |

实现上由 `contextBuilder` 新增 `blindBox?: FaultCoachContext` 分支，**只从 `session` 的白名单字段投影**，禁止把 `session` 对象整体序列化（评审必须检查这一点）。

### 4.3 分级提示阶梯（3 级）

| 级别 | 给什么 | 示例（`timer-reset`，T0 每 6 扫描回跳） | 评分影响 |
| --- | --- | --- | --- |
| L1 方向 | 指向"看哪个维度"，不给地址 | 「先别改程序。连续单步 8 次，盯住 T 区的当前值，看它是单调增加还是有回退。」 | 提问效率 -3 |
| L2 定位 | 指向梯级或元件族 | 「问题不在 X 区。只看第 3 梯级里的时间语义，记录每次回退发生在什么时刻。」 | 提问效率 -8（累计） |
| L3 近明示 | 指出地址与时刻，但**仍不给修复方案** | 「T0 在扫描 #126 计到 1.8s 时被清零，扫描 #132 又在同一位置清零。你的程序里没有任何复位 T0 的指令——那这个清零是谁做的？」 | 提问效率 -14（累计），定位分上限 50% |

规则：

1. 学生主动点「提示」才升级，禁止自动升级（除 4.5 的强制兜底）。
2. 每级可用一次；L3 用完后进入 `revealed` 倒计时（`提示已用尽，可继续尝试或揭晓答案`）。
3. 提示内容同样是**模型产出 + 本地模板双轨**：无 Key 时用 `localCoachProvider` 的同级模板（带真实值插值），保证等级语义一致。

### 4.4 每轮追问的生成逻辑

教练本质是一个**观测驱动的有限状态机**，模型只负责把选定动作说人话：

| 状态 | 进入条件 | 教练动作 | 退出条件 |
| --- | --- | --- | --- |
| `S0 收集现象` | session 开始 | 「先运行起来，把你看到的第一处不对劲告诉我：哪个灯没亮，或者哪个数不对？」 | 学生给出具体现象 |
| `S1 锚定地址` | 有现象，`observedAddresses` 为空 | 从 `changeDigest` 挑 1 个最相关地址，问「你在哪个扫描周期第一次看到它变化？」 | 学生引用地址或打开变量表 |
| `S2 建立对比` | 已锚定地址 | 引导学生做「正常 vs 异常」对比（单步前后、两次动作之间） | `stepCount ≥ 3` 或有对比描述 |
| `S3 收束假设` | 有对比数据 | 「如果 X 一直为 ON，Y 还应该为 OFF 吗？」→ 逼出可证伪假设 | 学生提交 `RootCauseHypothesis` |
| `S4 判定` | 收到假设 | **不由模型说话**：直接调 `judgeRootCause()`，回卡片 | resolved / 继续 S2 |

模型输出后必须过 `assertCoachCompliance(turn)`（4.7）；不合格就地重写为当前状态的标准追问模板，保证「不泄漏」是结构性的而非靠 prompt 自觉。

### 4.5 结束判定（引擎判定，非模型判定）

```ts
export function judgeRootCause(instance: FaultInstance, hyp: RootCauseHypothesis): JudgeResult;
```

判定维度与权重（对应定位准确度 40 分，见 5.4）：

| 检查项 | 判定方式 | 分值 |
| --- | --- | --- |
| `category` | `hyp.category === answerKey.category` 或命中 `acceptAliases`（如 `timer-reset` 接受 `timer`） | 10 |
| `address` | 规范化地址文本全等（大写、去空格） | 15 |
| `rungId` | 全等；`coil-tamper` 允许填线圈所在梯级或"被篡改地址所在梯级"任一 | 10 |
| `trigger` | `hyp.narrative` 关键词集与 `answerKey.triggerKeywords` 交集 ≥ 1（如「同时按下」「每 6 个扫描」「到 60%」） | 5 |

判定输出三档：`correct`（≥ 30 分且 `address` 命中）、`partial`（10~29 分）、`wrong`（< 10 分或 `address` 未命中）。

流程约束：

1. 提交由 `RootCauseForm` 结构化产生（不允许纯自然语言直接判定，避免关键词运气）。
2. 连续 3 次 `wrong` → 强制展示 L3 提示一次（不扣额外分，但记录 `forcedHint: true`）。
3. `correct` 后立即锁定 session，生成复盘；`partial` 时教练只追问缺失维度（「你定位到 T 区了，但具体是哪个梯级的时间语义？」）。
4. 同一假设重复 5 次，`judgeRootCause` 结果必须完全一致（验收 A5），因为函数内无随机、无模型、无时间依赖。

### 4.6 无 Key / 断网降级（本地规则式教练）

| 项 | 说明 |
| --- | --- |
| 触发 | Provider 未配置 Key / 请求失败 / 超时 8s / `navigator.onLine === false` |
| 实现 | `src/ai/faultCoach/localCoachProvider.ts`，纯函数式模板选择 |
| 选择逻辑 | `templateIndex = f(fsmState, hintLevelUsed, observedAddresses.length, stepCount)`，模板中 `${address} = ${value}（扫描 #${scanCount}）` 由当前快照插值 |
| 覆盖面 | 4 类故障 × 4 个 FSM 状态 × 3 个提示级别 = 48 条模板，另加 12 条兜底通用追问 |
| 标识 | 教练卡右上角显示「本地教练（规则式）」徽标；`CoachTurn.providerId = 'local-coach'` |
| 保证 | 全流程（开场 → 追问 → 提示 → 提交 → 判定 → 复盘）可走完；不弹错误框（继承 C-14） |

### 4.7 越界与防泄漏（输出后置校验）

`assertCoachCompliance(turn: CoachTurn): { ok: boolean; violations: string[] }`，检查项：

| 检查 | 失败处置 |
| --- | --- |
| 问号数量 ≤ 1 | 截断到第一个问句，丢弃其余 |
| 命中根因黑名单词（`抖动/短接/篡改/被复位/旁路/注入/故障`）且 `hintLevelUsed < 3` | 用当前 FSM 状态的模板替换整段 |
| 未引用任何真实值（正则 `[XYMT]\d+\s*=\s*(ON\|OFF\|\d+(\.\d+)?)\s*(（扫描 #\d+）)?` 不匹配） | 追加一条标准化引用句 |
| 出现代码块 / `AIDiff` / 「改为」「删掉第 N 行」 | 整段丢弃，回退模板 |
| 引用的地址或值在上一扫描中不存在 | 该句删除，回退模板 |

失败时**不向学生展示原始文本**（避免"越界内容一闪而过"被截图），只记录 `console.warn` 与 `turn.violations`（教师视角可见）。

---

## 5. 复盘报告（DebriefReport）

### 5.1 结构

固定六段式，与训练闭环一一对应：

| 段 | 字段 | 内容 | 来源 |
| --- | --- | --- | --- |
| 1 现象描述 | `phenomenon` | 学生首次描述 + 系统认定的可观测现象 | 首轮对话 + `changeDigest` 首异常 |
| 2 观测记录 | `observations` | 每个被关注地址的采样序列（`scanCount → value`）与异常标注 | `timeline` + 采样快照 |
| 3 假设列表 | `hypotheses` | 每次提交的结构化假设与判定结果 | `session.attempts` |
| 4 验证动作 | `verifications` | 单步、强制、对比观察、聚焦检查 | `timeline` 聚合 |
| 5 根因 | `rootCause` | 学生最终表述 + 标准答案 + 判定档位 | `judge` + `answerKey` |
| 6 正确修复 | `correctFix` | 修复说明 + 验证方式（修复后规则 0 error 且现象消失） | `resolve` 校验 |

```ts
// src/ai/faultCoach/types.ts（契约）
export interface DebriefReport {
  id: string;
  sessionId: string;
  createdAt: string;
  projectFingerprint: string;
  phenomenon: {
    summary: string;
    firstAnomalyAt: string | null;
    firstAnomalyScan: number | null;
  };
  observations: Array<{
    address: string;
    samples: Array<{ scanCount: number; value: boolean | number }>;
    anomaly: string;          // "每 6 个扫描回退到 0"
  }>;
  hypotheses: RootCauseHypothesis[];
  verifications: Array<{
    at: string;
    kind: 'step' | 'force' | 'watch' | 'compare';
    detail: string;
    result: string;
  }>;
  rootCause: {
    studentText: string;
    category: FaultCategory | 'unknown';
    address: string;
    rungId: string | null;
    groundTruth: AnswerKey;
    verdict: JudgeVerdict | 'unresolved';
  };
  correctFix: { summary: string; diffHint: string; verifiedBy: 'rule-engine' | 'manual' };
  scanSnapshots: ScanSnapshot[];
  timeline: TimelineEntry[];
  metrics: {
    durationMs: number;
    stepCount: number;
    forceCount: number;
    studentTurns: number;
    hintLevelUsed: 0 | 1 | 2 | 3;
    attempts: number;
    scanCountAtStart: number;
    scanCountAtEnd: number;
  };
  score: ScoreBreakdown;
  suggestions: string[];
  /** 强制输入对观测的干扰说明（Q1 结论：允许强制，但必须可复核） */
  integrity: {
    /** 是否可能"靠强制掩盖现象"：forceCount>0 且强制地址与故障表现地址相关 */
    forceMasked: boolean;
    /** 被强制过的地址与持续时长（ms） */
    forcedInputs: Array<{ address: string; totalMs: number; times: number; by: 'local' | 'remote' }>;
    /** 复盘展示用中文说明；未触发时为空字符串 */
    note: string;
  };
  containsGroundTruth: true;
}
```

`integrity` 的判定（Q1 结论的落地）：

1. 盲盒期间允许强制 X/M 输入，且每次强制计入 `metrics.forceCount` 与时间线。
2. `buildDebrief()` 结束时计算：若 `forceCount > 0` 且被强制地址出现在 `observations` 或故障表现地址中，则 `forceMasked = true`。
3. `forceMasked = true` 时必须在复盘第 2 段与导出的文本/JSON 中显示：**「本次训练使用了强制输入，可能掩盖了真实故障现象；定位分仅按最终提交判定，不因此加分。」**
4. 强制不直接扣分（它本身是合法排障手段），但会作为 `suggestions` 的第一优先级条目（见 5.5），避免"靠强制掩盖现象"被误判为定位正确。
5. `groundTruth` 默认写入 `rootCause.groundTruth`，`containsGroundTruth` 恒为 `true`（Q5 结论）；不提供"教师模式"开关。

### 5.2 扫描周期快照采样策略

不存全量（10Hz × 15 分钟 = 9000 帧，远超配额）。采样规则：

1. **异常帧必留**：`changeDigest` 中标记为异常的扫描（最多 20 帧）。
2. **首尾必留**：`scanCountAtStart` 与结束帧各 1 帧。
3. **均匀抽样**：其余按固定间隔补到总计 ≤ 12 帧。
4. 每帧只存 `seq / inputs / outputs / timers(精简) / activeRungIds`，不存 `rungs[].elementEnergized`（体积大且可复算）。

### 5.3 操作时间线事件字典

| `kind` | 触发 | 记录数据 |
| --- | --- | --- |
| `session-start` | 抽题成功 | `seed`、`category`（仅教师视角渲染） |
| `activate` | `arm` 条件首次成立 | 扫描号、触发地址 |
| `observe` / `view-address` | 变量表点击、搜索、`focusAddress`、筛选区切换 | 地址 |
| `step` | 单步 | 扫描号 |
| `force` | 强制 / 解除强制 | 地址、值 |
| `ask` | 学生发问 | 文本（≤200 字） |
| `hint` | 点提示 | 级别 |
| `hypothesis` | 提交根因 | 结构化假设 |
| `judge` | 判定返回 | `verdict`、`accuracy` |
| `estop` / `suspend` / `resume` | 安全动作与挂起 | 原因 |
| `abort` / `reveal` / `resolve` | 结束 | 方式 |
| `debrief-export` | 导出 | 格式 |

上限 300 条，超出丢弃最早的 `observe` 类（保留关键事件），在报告里标注「部分观测记录已裁剪」。

### 5.4 评分（100 分制，全部可判定）

| 维度 | 分值 | 算法 |
| --- | --- | --- |
| 定位准确度 | 40 | 首次 `correct` = 40；第 2 次 = 30；第 3 次 = 20；第 4 次及以后 = 10；用了 L3 = 上限 20；`revealed/unresolved` = 0。`partial` 取 `round(accuracy × 40 × 0.7)` |
| 提问效率 | 25 | `25 − 3 × 无效提问数 − hintPenalty`，下限 5。无效提问 = 未引用任何真实值、或重复已有现象描述、或要求直接给答案；`hintPenalty` = L1:3 / L2:8 / L3:14（取最高级，不累加） |
| 观测充分性 | 20 | 4 项各 5 分：① 单步 ≥ 3 次；② 聚焦/筛选到目标地址所在区（X/Y/M/T）；③ 有 ≥ 2 个「假设→验证」动作（force 或对比观察）；④ 记录了跨扫描周期对比（两次观测 `scanCount` 差 ≥ 3） |
| 耗时 | 15 | ≤180s:15 / ≤300s:11 / ≤480s:7 / ≤900s:3 / >900s:1（暂停与急停挂起时间不计） |

等级：`≥85 excellent`、`70~84 good`、`55~69 pass`、`<55 needs-practice`。

> **权重锁定（2026-12-19）**：四维权重固定为 **40 / 25 / 20 / 15**，100 分制，不提供课程级自定义，也不因强制输入次数直接扣分。若未来课程口径变化，需先改本文档第 11 节并在 `design.md` 15.6 登记。

`ScoreBreakdown.reason` 必须为每个维度写出**计算依据**（如「定位：第 2 次提交命中，30/40」「提问：1 次无效提问、L2 提示，14/25」），保证学生能复核，避免"黑箱打分"。

### 5.5 改进建议生成

规则式生成 3~5 条（不依赖模型），优先级：定位错误类型 > 观测缺失项 > 提问习惯 > 耗时。

| 触发条件 | 建议模板 |
| --- | --- |
| `integrity.forceMasked = true` | 「本次你多次强制了输入（{地址}），真实故障可能被这个强制值掩盖。下次先记录强制前的原始现象，再决定是否强制。」 |
| `address` 未命中 | 「你能描述现象，但没把范围收敛到具体地址。下次先用变量表逐区排除：X 是否稳定 → Y 是否跟随 → T 是否推进。」 |
| 从未单步 | 「全程只用连续运行观察。下次至少单步 3 次，用扫描周期对齐两个变量的变化次序。」 |
| 未做对比验证 | 「假设提出后没有做可证伪的验证动作。可以强制一个输入，看现象是否随之改变。」 |
| `hintLevelUsed = 3` | 「本次依赖 L3 提示。建议重做同一 seed，争取在 L2 内完成。」 |
| 耗时 > 900s | 「定位耗时偏长，注意先用最小区间定位（单梯级/单地址）再扩展。」 |

可选：有 Key 时由模型把这些结构化条目润色为一段连贯评语（**不得新增事实**，只做语言组织），无 Key 时逐条展示。

### 5.6 导出格式

| 格式 | 文件名 | 内容 |
| --- | --- | --- |
| 文本 | `排障复盘_<项目名>_<yyyyMMdd-HHmm>.txt` | 六段式纯文本 + 评分表 + 时间线摘要（等宽对齐，便于贴进作业） |
| JSON | `debrief-<sessionId>.json` | `DebriefReport` 全量，首行注释字段 `containsGroundTruth: true` |

两者复用 `utils/download.ts`，文件名做非法字符过滤；导出动作写 `OperationLog`（`action: 'DEBRIEF_EXPORT'`）。

---

## 6. 与现有模块的集成点

### 6.1 集成矩阵

| 模块 | 集成方式 | 约束 |
| --- | --- | --- |
| 仿真引擎 `engine/simulator.ts` | 两个钩子：`beforeScan` / `afterScan`；无 runtime 时为零开销直通 | 不改 `stepOnce` 契约；不得让 tick 抖动 |
| 扫描循环 `hooks/useSimLoop.ts` | 不改 | 仍是唯一时钟 |
| 变量表 | 盲盒态顶部 chip + 值闪烁改用 warning 色 | 不新增行、不显示故障来源、不加 tooltip 暗示 |
| 规则引擎 | 只读调用 `runAll` 做注入门禁与修复校验 | 不改 `runAll`；盲盒态禁用「一键修复」按钮（避免用修复掩盖故障） |
| AI Copilot | 新增 2 类卡片 `coach` / `debrief`；新增 intent `fault-coach` | 教练不产出 `AIDiff`；上下文白名单投影 |
| 手机远程端 | `run` 消息新增 `training: true` 标记；不透露故障 | 盲盒入口仅桌面；急停优先级与行为完全不变 |
| 操作日志 | 新增 5 种 action | 复用 `logStore`，不新建存储 |
| 真实 PLC 适配器 | 盲盒按钮禁用；注入钩子不挂载 | 适配器默认安全策略零改动 |

### 6.2 仿真引擎

```ts
// src/engine/simulator.ts（增量，示意）
const runtime = getFaultRuntime();                    // null 时直通
const pre = beforeScan(latestProject, prev, runtime); // 可能返回 shadowProject 与 inputPatch
const result = stepOnce(pre.project, pre.prev, now);
const patched = afterScan(prev, result, runtime);     // 值级修正 + 同步 changedVariables
simStore.dispatch({ type: 'tick', result: patched });
```

- `afterScan` 修正 `ioAfter` / `timerDeltas` / `changedVariables` 时必须**三者同步**，否则变量表与手机端会出现"值变了但没推送"的割裂。
- 注入不得改变 `durationMs` 的统计口径（G3 用它做局部性门禁）。
- 单步走同一路径，因此单步观测与连续运行观测一致（这是排障训练成立的前提）。

### 6.3 变量表

| 项 | 普通模式 | 盲盒模式 |
| --- | --- | --- |
| 顶部工具条 | 搜索 / 区筛选 / 仅强制 / 新增 | 追加琥珀色 chip「排障训练中」（不可点击，`aria-label` 说明含义） |
| 值变化高亮 | `#2563EB@8%` 300ms | `#F59E0B@8%` 300ms（**所有行统一**，不针对异常行，避免通过颜色定位） |
| 来源列 | 本机/扫描/强制/手机远程 | 完全一致（不出现 fault 来源） |
| 强制功能 | 可用 | 可用，但每次强制计入 `metrics.forceCount` 与时间线 |
| 新增强制提示 | — | 无（任何额外提示都会变成线索） |

### 6.4 规则引擎

1. **注入门禁**：`assertSolvable` 在影子项目上 `runAll`，要求新增 `error = 0`（G1）。
2. **修复验证**：学生 `correct` 后，用「去掉注入的等价项目」跑一次 `runAll` 与一次 3 秒仿真，确认现象消失，写入 `correctFix.verifiedBy = 'rule-engine'`。
3. **面板行为**：盲盒态诊断抽屉仍可打开（它只看设计态，不泄题），但「一键修复」按钮置灰并提示「训练模式下请手动定位并修改」。
4. **禁止**：把影子项目的 issue 列表塞进教练上下文（会直接暴露被篡改地址）。

### 6.5 AI Copilot

| 扩展点 | 内容 |
| --- | --- |
| `AIIntent` | 新增 `'fault-coach' \| 'fault-debrief'` |
| 卡片协议 | 新增 `CoachCard`（追问 + 引用值 + 提示级别）与 `DebriefCard`（评分摘要 + 打开复盘） |
| 快捷指令 | 盲盒态下 `QuickPromptBar` 前两个胶囊替换为「我看到了什么」「给我一个提示」 |
| 上下文条 | 追加「排障训练中 · 02:14 · 提示 L0」，与现有「已读取 N 个梯级」同一行右侧 |
| 卡片约束 | 教练卡**不出现**「应用 / 一键修复 / 采纳」按钮；`applyState` 固定 `'idle'` |
| 泄题防护 | `cardParser` 在 `intent === 'fault-coach'` 时丢弃任何 `diff` / `fixKind` 字段 |

### 6.6 手机远程端

> 前提（`design.md` L-6 / C-21）：手机端已是**完整编程终端**，不再是纯只读镜像。因此本节把「手机是否参与训练」与「手机是否能看到答案」分开定义：**可以参与操作，但不新增只读旁观入口**。

| 项 | 决策 | 理由 |
| --- | --- | --- |
| 是否同步故障态 | **不同步详情**，只同步 `training: true` 布尔标记 | 手机不是训练判定终端，同步详情等于把「电脑上正在训练」变成可被旁观的答案线索（学生自己看手机） |
| 手机能否开盲盒 | 否 | 入口只在桌面仿真区；避免远程误触中断教学 |
| 手机能否参与训练 | **可以**：有控制权时可启动/暂停/单步/复位/强制 X；只读时仍可急停 | 教师或学生可用手机观察并操作，行为与普通模式一致；「参与」指操作，不是新增旁观进度条 |
| 手机编程与训练 | 手机端「梯形图」Tab 仍可编辑本机项目；若该手机同时在远程会话中作为 client，编辑只作用于手机本机项目，不写回电脑端训练项目 | 两条路径隔离（`design.md` 5.3 / 15.7）；避免手机编辑意外改变指纹 |
| 变量推送 | 照常推 `vars`（值本身已含故障表现） | 与"同一份状态驱动全部终端"原则一致 |
| 急停 | `priority=100` 不变，立即生效，session 转 `suspended` | F-07；急停后 2 秒内的 `START/STEP` 仍按 10.6 拒绝 |
| 解除急停后 | 盲盒自动 `resume`，状态条提示「已从急停恢复」 | 不判失败，不扣时间 |
| 强制审计 | 手机强制计入 `metrics.forceCount`，来源标记 `remote`，进入 `integrity.forcedInputs` | Q1 结论；复盘可区分本机/远程强制 |

### 6.7 日志与审计

新增 `OperationLog.action`：

| action | actor | detail 示例 |
| --- | --- | --- |
| `BLINDBOX_OPEN` | local | 「开启排障训练 · seed 4F2A19C3」 |
| `BLINDBOX_HINT` | local | 「请求提示 · 升至 L2」 |
| `BLINDBOX_HYPOTHESIS` | local | 「提交根因假设 · 第 2 次」 |
| `BLINDBOX_RESOLVE` | system | 「判定 correct · 用时 4m12s」 |
| `BLINDBOX_ABORT` | local | 「中止训练」 |
| `DEBRIEF_EXPORT` | local | 「导出复盘 · json」 |

日志**不含**类别、地址、参数（避免通过日志回看答案）；详情只在 `session` 中。上限沿用 200 条。

### 6.8 真实 PLC 适配器安全边界

> 依据 `design.md` 11.7：真实网关模式下**逻辑仍在本地 engine 运行**，本地执行结果会写回网关。因此「注入必须关闭」不只是体验问题，而是**安全要求**——被注入的假输入/假输出一旦写回网关，就不是仿真了。

1. 注入钩子只在 `adapterId === 'mock'` 时挂载；`webserial / modbus-gateway` 下 `beforeScan` 恒返回 `{ project, inputPatch: null }`，`afterScan` 恒返回原 `result`。
2. 盲盒按钮在非 mock 模式禁用，tooltip：「排障训练仅在模拟 PLC 下可用」。
3. 若在盲盒进行中切换到真实适配器：先强制 `abort`（生成残缺复盘）+ `sim.reset()`，再切换。
4. 适配器的连接、超时、写保护、急停策略**完全不受本功能影响**（F-08）。

---

## 7. 数据结构与接口

### 7.1 文件落位

```
src/
├─ engine/faults/
│  ├─ types.ts          # 全部故障类型（本节）
│  ├─ registry.ts       # FaultSpec 注册表
│  ├─ specs/
│  │  ├─ sensorJitter.ts
│  │  ├─ timerReset.ts
│  │  ├─ interlockShort.ts
│  │  └─ coilTamper.ts
│  ├─ rng.ts            # mulberry32 + pickWithSeed
│  ├─ candidates.ts     # 候选生成 + 三道门禁
│  ├─ injector.ts       # injectFault / resolveFault / revealFault / clearFault
│  ├─ judge.ts          # judgeRootCause（纯函数）
│  ├─ stepWithFault.ts  # beforeScan / afterScan
│  └─ __tests__/solvability.test.ts
├─ ai/faultCoach/
│  ├─ types.ts          # CoachTurn / FaultCoachContext / DebriefReport
│  ├─ promptTemplates.ts
│  ├─ coachProvider.ts  # coachNext（含降级）
│  ├─ localCoachProvider.ts
│  ├─ compliance.ts     # assertCoachCompliance
│  └─ debriefBuilder.ts # buildDebrief / exportDebrief
├─ store/blindBoxStore.ts
└─ features/blindbox/
   ├─ BlindBoxButton.tsx
   ├─ BlindBoxBar.tsx
   ├─ HintLadderPopover.tsx
   ├─ RootCauseForm.tsx
   ├─ DebriefModal.tsx
   └─ blindbox.css
```

### 7.2 TypeScript 定义

```ts
// src/engine/faults/types.ts
import type { LadderProject } from '../../types/project';
import type { SimState, ScanResult } from '../../types/sim';

export type FaultCategory =
  | 'sensor-jitter'
  | 'timer-reset'
  | 'interlock-short'
  | 'coil-tamper';

export type ArmCondition =
  | { kind: 'on-first-activation' }
  | { kind: 'after-scans'; scans: number }
  | { kind: 'concurrent-inputs'; addresses: string[] };

export interface JitterParams {
  address: string;
  periodScans: number;
  dropScans: number;
  phaseOffset: number;
  arm: ArmCondition;
}

export interface TimerResetParams {
  timerAddress: string;
  resetWhenElapsedPct: number;
  periodScans: number;
  arm: ArmCondition;
}

export interface InterlockShortParams {
  bypassElementId: string;
  address: string;
  arm: ArmCondition;
}

export interface CoilTamperParams {
  coilElementId: string;
  fromAddress: string;
  toAddress: string;
  arm: ArmCondition;
}

export type FaultParams =
  | JitterParams
  | TimerResetParams
  | InterlockShortParams
  | CoilTamperParams;

/** 判定用的标准答案（永不进入 AI 上下文与 UI） */
export interface AnswerKey {
  category: FaultCategory;
  address: string;
  rungId: string;
  elementId?: string;
  acceptAliases: string[];
  triggerKeywords: string[];
}

export interface FaultSpec<P extends FaultParams = FaultParams> {
  id: FaultCategory;
  label: string;
  level: 1 | 2 | 3;
  staticRevealable: false;
  traits: string[];
  shape: 'value-hook' | 'shadow-patch';
  applicable(project: LadderProject): boolean;
  candidates(project: LadderProject): P[];
  answerKey(params: P): AnswerKey;
}

export interface ShadowPatch {
  elementId: string;
  rungId: string;
  field: 'address' | 'bypass';
  from?: string;
  to: string | true;
}

export interface FaultInstance {
  id: string;
  category: FaultCategory;
  params: FaultParams;
  answerKey: AnswerKey;
  /** 物化后的触发扫描序号（升序），运行时零随机 */
  schedule: number[];
  armAtScan: number | null;
  shadowPatch: ShadowPatch[];
  resolverVersion: 1;
  createdAt: string;
}

export interface FaultRuntime {
  instance: FaultInstance;
  shadowProject: LadderProject | null;
  armed: boolean;
  /** 已执行的 schedule 游标，避免重复触发 */
  cursor: number;
}

export interface FaultTrace {
  scanCount: number;
  triggered: boolean;
  patched: string[];
}
```

```ts
// src/engine/faults/types.ts（会话与判定）
export type BlindBoxStatus =
  | 'arming'
  | 'active'
  | 'suspended'
  | 'resolved'
  | 'revealed'
  | 'aborted';

export type HintLevel = 1 | 2 | 3;

export type TimelineKind =
  | 'session-start' | 'activate' | 'observe' | 'view-address' | 'step'
  | 'force' | 'ask' | 'hint' | 'hypothesis' | 'judge'
  | 'estop' | 'suspend' | 'resume'
  | 'resolve' | 'reveal' | 'abort' | 'debrief-export';

export interface TimelineEntry {
  seq: number;
  at: string;
  scanCount: number;
  kind: TimelineKind;
  detail: string;
  data?: Record<string, unknown>;
}

export interface RootCauseHypothesis {
  id: string;
  at: string;
  category: FaultCategory | 'unknown';
  address: string;
  rungId: string | null;
  narrative: string;
  fixClaim?: 'remove-bypass' | 'restore-address' | 'reset-timer-input' | 'filter-input' | 'other';
}

export type JudgeVerdict = 'correct' | 'partial' | 'wrong';

export interface JudgeResult {
  verdict: JudgeVerdict;
  checks: Array<{
    key: 'category' | 'address' | 'rung' | 'trigger';
    ok: boolean;
    expected: string;
    got: string;
    points: number;
  }>;
  accuracy: number;
  attempt: number;
  judgedAt: string;
}

export interface BlindBoxSession {
  id: string;
  status: BlindBoxStatus;
  seed: number;
  resolverVersion: 1;
  instance: FaultInstance;
  projectFingerprint: string;
  startedAt: string;
  endedAt: string | null;
  /** 状态机审计：arming → active → ... */
  statusLog: Array<{ at: string; from: BlindBoxStatus; to: BlindBoxStatus; reason: string }>;
  hintLevelUsed: 0 | HintLevel;
  hintUsedAt: string[];
  attempts: RootCauseHypothesis[];
  judge: JudgeResult | null;
  timeline: TimelineEntry[];
  metrics: {
    stepCount: number;
    forceCount: number;
    studentTurns: number;
    invalidTurns: number;
    pausedMs: number;
    scanCountAtStart: number;
    scanCountAtEnd: number;
  };
  coachProviderId: 'demo' | 'openai-compatible' | 'local-coach';
}
```

```ts
// src/ai/faultCoach/types.ts
import type { FaultCategory, HintLevel, JudgeVerdict, TimelineEntry } from '../../engine/faults/types';

export interface CoachTurn {
  id: string;
  sessionId: string;
  role: 'student' | 'coach' | 'system';
  at: string;
  /** 展示正文（教练轮必为中文、必含一个真实值引用） */
  text: string;
  /** 教练轮引用的观测点（渲染为值 chips） */
  cites: Array<{
    address: string;
    value: boolean | number;
    scanCount: number;
    key?: boolean;
  }>;
  /** 本轮唯一的追问（结构字段，便于校验问号 ≤ 1） */
  question?: string;
  hintLevel: 0 | HintLevel;
  /** 由哪个观测事件触发本轮 */
  trigger?: TimelineKind;
  providerId: 'demo' | 'openai-compatible' | 'local-coach';
  violations?: string[];
}

export interface ScoreBreakdown {
  total: number;
  location: number;
  questioning: number;
  observation: number;
  efficiency: number;
  grade: 'excellent' | 'good' | 'pass' | 'needs-practice';
  reason: Record<'location' | 'questioning' | 'observation' | 'efficiency', string>;
}

export interface ScanSnapshot {
  seq: number;
  at: string;
  inputs: Record<string, boolean>;
  outputs: Record<string, boolean>;
  timers: Array<{ address: string; elapsedMs: number; presetMs: number }>;
  activeRungIds: string[];
}

// DebriefReport 见 5.1
```

### 7.3 关键函数签名

```ts
// src/engine/faults/injector.ts
export type InjectResult =
  | { ok: true; session: BlindBoxSession; runtime: FaultRuntime }
  | { ok: false; reason: string };

export function injectFault(input: {
  project: LadderProject;
  sim: SimState;
  seed: number;
  /** 回归/演示可锁定类别；正常抽题传 undefined */
  category?: FaultCategory;
  now: string;
}): InjectResult;

export function resolveFault(
  runtime: FaultRuntime,
  hyp: RootCauseHypothesis,
  session: BlindBoxSession,
): { judge: JudgeResult; session: BlindBoxSession };

export function revealFault(runtime: FaultRuntime, session: BlindBoxSession): BlindBoxSession;

export function abortFault(session: BlindBoxSession, reason: string): BlindBoxSession;

/** 恢复：由持久化 session 精确重建 runtime；指纹不一致返回 null */
export function restoreFault(session: BlindBoxSession, project: LadderProject): FaultRuntime | null;

export function clearFault(): void;
```

```ts
// src/engine/faults/stepWithFault.ts
export function beforeScan(
  project: LadderProject,
  prev: SimState,
  runtime: FaultRuntime | null,
): { project: LadderProject; inputPatch: Record<string, boolean> | null; armed: boolean };

export function afterScan(
  prev: SimState,
  result: ScanResult,
  runtime: FaultRuntime | null,
): ScanResult;

// src/engine/faults/judge.ts
export function judgeRootCause(
  instance: FaultInstance,
  hyp: RootCauseHypothesis,
  attempt: number,
): JudgeResult;

// src/engine/faults/candidates.ts
export function buildCandidates(project: LadderProject): FaultCandidate[];
export function assertSolvable(c: FaultCandidate, project: LadderProject): boolean;
```

```ts
// src/ai/faultCoach/coachProvider.ts
export function coachNext(input: {
  session: BlindBoxSession;
  project: LadderProject;
  sim: SimState;
  studentText: string;
  hintLevel: 0 | HintLevel;
  provider: AIProvider;
  signal?: AbortSignal;
}): Promise<{ turn: CoachTurn; degraded: boolean }>;

// src/ai/faultCoach/localCoachProvider.ts
export function localCoachNext(input: {
  session: BlindBoxSession;
  sim: SimState;
  studentText: string;
  hintLevel: 0 | HintLevel;
  observed: { addresses: string[]; stepCount: number };
}): CoachTurn;

// src/ai/faultCoach/compliance.ts
export function assertCoachCompliance(
  turn: CoachTurn,
  hintLevel: 0 | HintLevel,
  sim: SimState,
): { ok: boolean; violations: string[] };

// src/ai/faultCoach/debriefBuilder.ts
export function buildDebrief(input: {
  session: BlindBoxSession;
  project: LadderProject;
  snapshots: ScanSnapshot[];
  judge: JudgeResult | null;
}): DebriefReport;

export function exportDebrief(
  report: DebriefReport,
  format: 'txt' | 'json',
): { filename: string; content: string };
```

### 7.4 不变量

| 编号 | 不变量 | 校验位置 |
| --- | --- | --- |
| B-01 | `session.instance.category` 在注册表中存在 | `restoreFault`、`injectFault` |
| B-02 | `session.instance.answerKey` 不出现在 `FaultCoachContext`、`CoachTurn`、`OperationLog` 中 | `contextBuilder` 单测 + 序列化断言 |
| B-03 | `runtime.shadowProject` 的 `rungId/elementId` 集合与设计态完全一致 | `injectFault` 注入后断言 |
| B-04 | `schedule` 严格升序且无重复 | `injectFault` |
| B-05 | `activeFaultCount ≤ 1` | `blindBoxStore` 派生 |
| B-06 | `SimState` 与 `session` 都不写入 `LadderProject` | 导出前 `deepEqual` 断言（无 fault 键） |
| B-07 | `judgeRootCause` 对同一输入恒返回相同结果（纯函数） | 单测 5 次调用比对 |
| B-08 | `debrief.metrics.stepCount/forceCount` 与时间线计数一致 | `buildDebrief` 内部断言 |

---

## 8. 交互与视觉

### 8.1 桌面入口（右上仿真区）

```
Panel: PLC 实时仿真 ─────────────────────────────────────────────
 ┌ 工具栏 ─────────────────────────────────────────────────────┐
 │ ▶  ⏸  ⏭  ⟲   速度 [1×▾]   │   [ 🎲 故障盲盒 ]              │
 └─────────────────────────────────────────────────────────────┘
 扫描 #312 · 12ms · 当前梯级 2
 ▍盲盒训练中 · 02:14 · 提示 0/3        [提示] [提交根因] [中止]
 ─────────────────────────────────────────────────────────────
 X0 ●  X1 ○  X2 ○ …
```

- 按钮：幽灵按钮（透明底 + 1px `#E5E7EB` 边 + `#0F172A` 文字），桌面高 32px，移动 44px，与速度选择器之间用 8px + 1px 分隔线隔开，靠右对齐。
- 点击后：若 `sim.status === 'running'` → 弹确认（复位并注入）；否则直接 `arming`。
- 禁用态（三因）：非模拟 PLC / 项目存在 `error` / 候选池为空。禁用时按钮 `opacity: .5`，tooltip 给出具体原因与下一步动作。
- 开启后按钮文案不变，但左侧出现 3px `#F59E0B` 竖条，`aria-pressed="true"`。

### 8.2 盲盒状态条（`BlindBoxBar`）

| 元素 | 规格 |
| --- | --- |
| 高度 | 40px，底部 1px `#E5E7EB` |
| 左侧标记 | 3px `#F59E0B` 竖条（不是渐变） |
| 文案 | 13px `#0F172A`：`盲盒训练中 · 02:14 · 提示 0/3`，时间等宽字体 |
| 右侧按钮 | 次按钮「提示」（带级别角标 L1/L2/L3）、主按钮「提交根因」、幽灵按钮「中止」 |
| 状态变体 | `suspended`：文字色 `#F59E0B` + 文案「已暂停（急停中）」；`revealed`：文案「已揭晓 · 定位分不计」 |
| 间距 | 元素间 8px，左右 padding 16px |

### 8.3 变量表在盲盒模式下的呈现

1. 工具条右侧追加 chip：`排障训练中`（`#F59E0B@12%` 底、`#F59E0B` 边、`#0F172A` 文字，圆角 8px，高 24px）。**不可点击**，不提供任何解释性 tooltip。
2. 值变化闪烁统一改为 `#F59E0B@8%` 300ms；不使用红色（红=错误，会引导学生）。
3. 不新增列、不新增行、不改「来源」文案。
4. 行内若因故障导致值异常（如 T0 回跳），**不做任何额外标注**——高亮节奏本身已经足够被观察到。
5. 行首 2px 选中标记维持 `#2563EB`。

### 8.4 教练卡（`CoachCard`）样式要求

```
┌──────────────────────────────────────────────────┐ 白底 #FFFFFF
│ 排障教练 · 本地教练（规则式）        L2  提示     │ 12px #64748B
│ ──────────────────────────────────────────────── │ 1px #E5E7EB
│ T0 现在 = 1200ms（扫描 #126），比上一次观测      │ 14px #0F172A，行高 1.6
│ 少了 600ms。                                      
│                                                  │
│ ┌ T0 = 1200ms · #126 ┐ ┌ Y2 = OFF · #126 ┐      │ 值 chips
│                                                  │
│ ▍你把 X0 按住不动的这段时间里，T0 的当前值是      │ 问句：2px #2563EB 左边条
│ ▍一直在增加，还是中途掉回去过？                   │ 14px/600 #0F172A
└──────────────────────────────────────────────────┘
```

| 项 | 规格 |
| --- | --- |
| 容器 | `background: #FFFFFF`；`border: 1px solid #E5E7EB`；`border-radius: 12px`；`padding: 16px`；`box-shadow: 0 1px 2px rgba(15,23,42,.04)` |
| 头部 | 高 24px，`排障教练 · <Provider 标签>` 12px `#64748B`；右侧提示级别徽标（`L1/L2/L3`，`#F59E0B` 文字 + `#F59E0B@12%` 底，圆角 8px，高 20px） |
| 正文 | 14px、行高 1.6、`#0F172A` |
| 值 chips | 等宽 13px；底 `#F8FAFC`；1px `#E5E7EB`；圆角 8px；高 24px；内边距 8px；点击 → `ui/focusAddress(address)` |
| 问句 | 独立段落，`padding-left: 8px`，左边 `2px solid #2563EB`，字重 600 |
| 操作区 | **无**。禁止出现「应用 / 一键修复 / 采纳 / 复制代码」按钮 |
| 动效 | 仅 opacity 150ms 淡入；禁止位移、缩放、渐变 |
| 无障碍 | 容器 `role="article"`，`aria-label="排障教练第 3 轮"`；chips 为 `<button>`（移动端 44px 命中区，桌面 32px） |

### 8.5 提交根因表单（`RootCauseForm`）

字段（全部必填，`category` 用 4 个单选胶囊，`address` 用带校验的文本 + 现有地址自动补全，`rungId` 用下拉，`narrative` 多行 ≤ 200 字）：

| 字段 | 控件 | 校验 |
| --- | --- | --- |
| 故障类别 | 4 个胶囊单选 + 「不确定」 | 必选 |
| 目标地址 | 文本框 + 地址补全（只允许已定义地址） | 非空、在 `variables` 中 |
| 涉及梯级 | 下拉（L1..Ln） | 可空（`coil-tamper` 允许空） |
| 触发条件描述 | 多行文本 | ≥ 8 字 |
| 主张的修复 | 5 选 1（可选） | — |

提交后：调 `resolveFault` → 展示判定卡（`correct` 绿色边 / `partial` 琥珀 / `wrong` 红色边，但**只显示缺失维度**，不显示答案原文）。

### 8.6 复盘弹窗（`DebriefModal`）

- 尺寸：桌面 720×560 居中，12px 圆角；移动端全屏 sheet，顶部 56px 拖拽条。**当前阶段手机端不能开盒也不能提交根因，因此手机端不进入复盘弹窗**；该 sheet 规格仅作为未来「手机本机训练」的预留，不在本轮验收范围。
- 六段用可折叠区块，首段默认展开；评分区用 4 条横向进度条（`#2563EB` 填充，8px 高，圆角 4px），右侧分数等宽。
- 底部操作：`导出文本`（次）、`导出 JSON`（次）、`关闭`（主）。禁用渐变与大阴影。
- 打印友好：`@media print` 下隐藏按钮、展开全部区块。

### 8.7 移动端

| 项 | 决策 |
| --- | --- |
| 入口 | 「仿真」Tab 顶部工具栏保留 44×44 的「盲盒」按钮位，但**禁用**（点击提示「请在电脑端开启排障训练」）；不新增 Tab（沿用 5 Tab）。见 6.6「手机能否开盲盒 = 否」 |
| 教练卡 | 手机端**不展示**（不接收训练详情与对话投影）；教练卡只出现在电脑端 Copilot。若未来支持手机本机开盒，再复用同一 `CoachCard` |
| 提交根因 | 手机端**不提供**；提示「请在电脑端提交根因」 |
| 变量表 | 手机端不显示训练 chip（避免形成状态线索），仅保留普通变量展示；电脑端变量表 chip 见 6.3 |
| 触摸目标 | 所有按钮 ≥ 44×44（含 padding） |
| 无横向溢出 | 容器 `min-width: 0` + `overflow-wrap: anywhere`；元件行/变量表只在自身容器内横向滚动 |
| 手机端限制 | 不能开启盲盒；**不新增只读旁观入口**（不做训练进度条/答案预览）。电脑端正在训练时，手机端只在远程面板显示 `training: true` 布尔徽标 |
| 手机端可参与 | 有控制权时可启动/暂停/单步/复位/强制 X；只读时仍可急停。参与方式为操作，不是旁观（见 6.6） |
| 手机端编程 | 梯形图 Tab 仍可编辑本机项目；与远程训练项目隔离，不写回电脑端（`design.md` C-21 / 15.7） |

### 8.8 令牌与禁用清单

| 用途 | 令牌 |
| --- | --- |
| 训练/提示语义 | `#F59E0B`（warning） |
| 主操作 | `#2563EB` |
| 正确/已验证 | `#16A34A` |
| 危险（中止/揭晓） | `#DC2626` |
| 面板/卡片底 | `#FFFFFF` / `#F8FAFC` |
| 边框 | `#E5E7EB` |
| 正文/次文 | `#0F172A` / `#64748B` |

禁止：`linear-gradient`、`backdrop-filter`、彩色阴影、发光、旋转/缩放动效、emoji（含「🎲」在正式 UI 中，示意稿除外）、非 8 倍数间距（4px 仅微调）、圆角非 12px（按钮 8，chip 8，徽标 8）。

---

## 9. 阶段落位与验收

### 9.1 依赖前置

| 依赖 | 需要的具体能力 | 就绪阶段 |
| --- | --- | --- |
| 扫描引擎 | `stepOnce` 纯函数、`ScanResult.changedVariables`、`simulator.step` 单入口、单步与连续运行同路径 | 阶段 2 |
| 规则引擎 | `runAll(project)` 可对任意项目快照运行（用于门禁与修复校验） | 阶段 3 |
| AI Copilot | Provider 注册表、`contextBuilder`、卡片协议与 `cardParser`、演示降级 | 阶段 3 |
| 变量表 / 仿真面板 | 值闪烁、`focusAddress` 联动、I/O 灯、定时器监视 | 阶段 2 |
| 远程（可选） | `run` 消息扩展一个布尔字段 | 阶段 4 |

**结论**：本功能是**新增阶段 6**，实施于现有五阶段（0 设计 / 1 骨架 / 2 编辑+仿真 / 3 AI+规则 / 4 远程 / 5 打磨与交付）全部完成之后，在 `design.md` 13.6 的依赖链尾部追加 `阶段5 ──► 阶段6`。理由：它同时改动引擎、AI、规则三个"已冻结契约"的调用侧，放在阶段 5 之后可避免反复回归；且演示与部署流程已稳定，新增阶段不会挤占交付窗口。**不得**把它提前到阶段 3 之前——没有稳定的 `ScanResult.changedVariables` 与规则 `runAll`，三道门禁无法实现。

### 9.2 阶段 6 范围与改动文件

**新增（19 个文件）**

| 文件 | 职责 |
| --- | --- |
| `src/engine/faults/types.ts` | 全部故障类型 |
| `src/engine/faults/registry.ts` | `FaultSpec` 注册表 |
| `src/engine/faults/specs/sensorJitter.ts` | 抖动 |
| `src/engine/faults/specs/timerReset.ts` | 定时器复位 |
| `src/engine/faults/specs/interlockShort.ts` | 互锁短接 |
| `src/engine/faults/specs/coilTamper.ts` | 线圈篡改 |
| `src/engine/faults/rng.ts` | `mulberry32` / `pickWithSeed` |
| `src/engine/faults/candidates.ts` | 候选 + 三道门禁 |
| `src/engine/faults/injector.ts` | 注入 / 恢复 / 结束 |
| `src/engine/faults/judge.ts` | 根因判定（纯函数） |
| `src/engine/faults/stepWithFault.ts` | `beforeScan` / `afterScan` |
| `src/engine/faults/__tests__/solvability.test.ts` | 4×4 可解性矩阵 |
| `src/ai/faultCoach/types.ts` | `CoachTurn` / `DebriefReport` |
| `src/ai/faultCoach/promptTemplates.ts` | 教练 prompt 与模板 |
| `src/ai/faultCoach/coachProvider.ts` | `coachNext` + 降级路由 |
| `src/ai/faultCoach/localCoachProvider.ts` | 规则式教练（48 条模板） |
| `src/ai/faultCoach/compliance.ts` | 输出合规校验 |
| `src/ai/faultCoach/debriefBuilder.ts` | 复盘生成与导出 |
| `src/store/blindBoxStore.ts` | session / runtime / 状态机 |

UI 另加：`src/features/blindbox/{BlindBoxButton,BlindBoxBar,HintLadderPopover,RootCauseForm,DebriefModal}.tsx` 与 `blindbox.css`（合计 6 个新文件；CSS 总数 +1，需控制在 14 个上限内，复用 `simulation.css` / `copilot.css` 的既有类）。

**修改（10 处）**

| 文件 | 改动 |
| --- | --- |
| `src/types/index.ts` | 导出 faults 与 faultCoach 类型 |
| `src/engine/simulator.ts` | 挂 `beforeScan` / `afterScan`（默认直通） |
| `src/features/simulation/SimToolbar.tsx` | 追加盲盒按钮 |
| `src/features/simulation/SimulationPanel.tsx` | 挂载 `BlindBoxBar` |
| `src/features/variables/VariableTablePanel.tsx` | 训练 chip + 闪烁色令牌 |
| `src/features/copilot/MessageBubble.tsx` | 分发 `coach` / `debrief` 卡片 |
| `src/ai/contextBuilder.ts` | 新增 `blindBox` 分支（白名单投影） |
| `src/ai/provider.ts` | 新增 `fault-coach` / `fault-debrief` intent |
| `src/store/persistence.ts` | 新增 2 个 storage key |
| `src/remote/remoteHost.ts` | `run` 消息加 `training` 布尔 |

不改：`scanCycle.ts`、`evaluateElement.ts`、`rules/**`、`adapters/**`、`tokens.css`。

### 9.3 验收点（可判定）

| 编号 | 标准 | 判定方法 |
| --- | --- | --- |
| A1 静默性 | 盲盒激活后，梯形图 DOM、变量表 DOM、`contextBuilder` 输出、`OperationLog` 中均不出现 `specId / answerKey / 参数 / 「故障」「抖动」「短接」「篡改」` 等词 | 自动化：开启后抓取三处文本 + `JSON.stringify(context)`，断言零命中；人工：目视四窗口 |
| A2 可复现 | 同一 `seed` 两次注入，`category / params / schedule` 完全一致；同一 schedule 驱动的抖动值序列逐扫描相同 | 单测：两次 `injectFault` 深比较 + 跑 60 帧 `ScanResult` 序列 `deepEqual` |
| A3 可解性 | 4 类故障 × 4 模板（默认/传送带/交通灯/错误示例）组合中，合法组合必须：注入后 `error = 0`、G2 潜伏期成立、按 `answerKey` 提交得到 `correct` | `solvability.test.ts` 矩阵全绿；错误示例应全部被 `applicable()` 排除 |
| A4 无 Key 完整可玩 | 断网 + 无 Key：开启 → 3 轮追问 → L1 提示 → 提交根因 → 判定 → 生成复盘 → 导出，全程 0 报错弹窗、0 空白卡 | 人工（Chrome DevTools Offline）+ 断言 `coachProviderId === 'local-coach'` |
| A5 判定确定性 | 同一 `RootCauseHypothesis` 连续判定 5 次结果完全一致，且调用栈内无 fetch / Provider 调用 | 单测 + 代码评审（`judge.ts` 无 `await`、无随机） |
| A6 导出脱敏 | 项目 JSON 无任何 fault 字段；进行中 session 不可导出；已结束 debrief 含 `containsGroundTruth: true` | 断言 `JSON.stringify(project)` 零命中 + 按钮 `disabled` 检查 |
| A7 安全边界 | 盲盒 active 时手机远程急停 ≤800ms 生效、`session.status === 'suspended'`、解除后自动 `resume`；切到 gateway 适配器时 session 被 `abort` | 手动 + 单元测试（状态机） |
| A8 性能 | 注入钩子使单帧扫描耗时增加 < 5%（无故障）/< 20%（有故障）；训练 15 分钟内存增长 < 10MB | `ScanIndicator` 的 `durationMs` 采样 100 帧取中位数对比 |
| A9 强制可复核（Q1） | 强制 X 后 `metrics.forceCount` 增加、时间线有 `force` 事件；复盘 `integrity.forceMasked` 与固定文案正确出现；强制地址与本机/远程来源可区分 | 单测构造强制序列 + 人工导出文本/JSON 检查 |
| A10 开启门禁（Q2） | 含 `warning` 的项目可开启；存在 `error` 或 `intentionalErrors === true` 时按钮禁用且 tooltip 说明原因 | 4 个模板逐一检查 + 状态机单测 |

至少 4 条为硬门槛（A1/A2/A3/A6），其余为验收必查项；A9/A10 为 Q1/Q2 结论的回归项。

### 9.4 3 分钟评委演示脚本

**准备**：打开默认模板「电机正反转互锁」，仿真 `idle`，变量表可见，Copilot 清空，固定 `seed`（例如 `4F2A19C3`，演示前用一次彩排确认抽到 `timer-reset`）。

| 时间 | 画面 | 台词 / 动作 |
| --- | --- | --- |
| 0:00–0:20 | 四窗口全景 | 「这是一个纯前端 PLC 学习工作台：左边写梯形图，右上跑仿真，右下是 AI，底部是变量表。」 |
| 0:20–0:35 | 点「故障盲盒」 | 「真实产线不允许学生随便制造故障。所以我做了一个盲盒：AI 会悄悄往当前程序里注入一种典型故障。」（点按钮，状态条出现 `训练中 · seed 4F2A19C3`） |
| 0:35–1:00 | 按 X0 启动，Y0 不亮 | **演示钩子**：「注意看——程序表面看起来一切正常，但电机就是转不起来。梯形图没有报错，静态检查也全绿。」 |
| 1:00–1:20 | 变量表：T0 到 1.8s 回跳 | 「学生只能靠自己看：T0 到 1.8 秒就掉回 0，而且每隔几个扫描就重来一次。程序里没有任何复位 T0 的指令。」 |
| 1:20–1:50 | 打开 Copilot，学生描述现象 | **演示钩子**：「AI 不直接告诉他，先问了他一个问题：『你把 X0 按住不动的这段时间里，T0 是一直在增加，还是中途掉回去过？』」 |
| 1:50–2:15 | 学生点「提示」（L1）→ 单步 6 次 | 「AI 一次只给一个观测方向，答案永远晚于学生的观察。这是教练，不是答案机。」 |
| 2:15–2:40 | 提交根因 → 绿色判定 | 「判定不是模型说了算，是引擎拿标准答案逐项比对：类别、地址、梯级、触发条件。」 |
| 2:40–3:00 | 复盘弹窗 + 导出 | 「最后是排障复盘：现象、观测、假设、验证、根因、正确修复，加四维评分。整个过程可复现、可留档——这就是教学闭环。」 |

**兜底台词**（若现场抽到较难的 `coil-tamper`）：「这次抽到的是更隐蔽的一类——某个线圈的地址被改了。学生看到的现象是『该亮的没亮，不该亮的亮了』。」

---

## 10. 风险与兜底

### 10.1 风险表

| # | 风险 | 触发条件 | 影响 | 兜底 |
| --- | --- | --- | --- | --- |
| R1 | 注入导致引擎异常 | 影子项目非法（地址不存在、schedule 越界） | 扫描抛错，四窗口冻结 | 钩子整体 `try/catch`：捕获后 `clearFault()` + `sim.reset()` + Toast「本次训练已中止，项目未受影响」；引擎回退用设计态项目继续 |
| R2 | 规则引擎在注入态误报 | 影子项目改地址命中 `undefined-address` / `double-coil` | 诊断面板直接给出答案线索 | 三重：① `candidates()` 只选已定义且未被写入的地址；② 注入前 G1 门禁用 `runAll` 预演；③ 盲盒态诊断面板「一键修复」置灰，且训练期间不把影子项目 issue 送入上下文 |
| R3 | 故障不可解 | 学生操作路径无法触发 `arm`（如从未同时按两个按钮） | 卡住 15 分钟，体验崩 | ① `arm` 条件使用"首次激活"为主，`concurrent-inputs` 仅在 15 分钟倒计时过半时由教练用 L3 提示引导；② 15 分钟自动进入 `revealed`，给完整答案与修复，定位分计 0；③ 复盘标注「未在限时内定位」 |
| R4 | 无 Key 时教练退化 | 断网、Key 失效、请求超时 8s | 对话变成死板模板，甚至空白 | `localCoachProvider` 48 条模板按 FSM 选，全部带真实值插值；卡面明确标「本地教练（规则式）」；回退后仍可完整走完判定与复盘（A4） |
| R5 | 演示中途刷新 | 误按 F5 / 浏览器崩溃 | 演示中断，答案丢失 | session 落盘 + `projectFingerprint` 校验 → 精确重建同一故障（3.8）；指纹不符则归档为 `aborted` 并提示；演示前建议先彩排一次记录 seed |
| R6 | AI 泄题（幻觉说出根因） | 模型不遵守 R3/R4 | 训练失去意义，评委会质疑 | 输出后置校验 `assertCoachCompliance` 结构性拦截（黑名单词、代码块、未引用真实值），不合格整段替换为模板，绝不展示原文 |
| R7 | 学生开 DevTools 读 localStorage | 主动作弊 | 答案泄露 | 不在范围内（纯前端无安全边界）；文档明确声明，不在 UI 承诺"防作弊"；教师可用 seed 复现核对操作时间线 |
| R8 | 与远程操作冲突 | 手机端同时强制输入 | 现象被远程操作掩盖，误判为「故障不可解」 | 变量表与时间线记录 `force` 来源；复盘中区分「本机强制 / 手机远程强制」；教练优先追问"你是否自己动过输入" |

### 10.2 兜底总开关

- 设置项：`settings.blindBox.enabled`（默认 `true`），持久化在 `laddermind:settings:v1`。
- 顶栏「⋯」→「关闭排障训练」：`clearFault()` + 清 `laddermind:blindbox:v1`（保留 debrief）+ 置 `enabled = false`；重新打开需在设置里恢复。
- 任何未捕获的故障异常都会自动触发该开关的**软回退**（只清 runtime，不改设置），并在控制台与 `OperationLog` 记录 `BLINDBOX_ABORT (reason=exception)`。

### 10.3 原开放问题（2026-12-19 已拍板，结论见第 11 节）

| # | 问题 | 选项 | 结论速览 |
| --- | --- | --- | --- |
| Q1 | 盲盒期间是否允许学生强制 X 输入？ | A. 允许并计分（计入 `forceCount`）；B. 允许但不计分；C. 禁止 | **A**：允许并计入 `forceCount`，复盘用 `integrity.forceMasked` 标注「靠强制掩盖现象」 |
| Q2 | 存在 `warning`（非 `error`）的项目能否开启盲盒？ | A. 允许；B. 仅 `intentionalErrors` 为 false 且 0 error 时允许 | **A+B 合并**：`warning` 可开启；存在 `error` **或** `intentionalErrors === true` 时禁用 |
| Q3 | 四维评分权重（40/25/20/15）是否符合教学口径？ | 可整体缩放或调整 | **保持 40/25/20/15**，100 分制，不再自定义 |
| Q4 | 手机远程端是否需要「只读旁观」入口（看训练进度但不看答案）？ | A. 不加（当前设计）；B. 加只读进度条 | **A**：不新增只读旁观入口；手机可参与训练（控制/强制/急停），但不展示进度条或答案线索 |
| Q5 | 复盘 JSON 默认是否携带标准答案（`groundTruth`）？ | A. 携带（教学留档）；B. 需教师模式解锁 | **A**：默认携带，`containsGroundTruth: true`，不做教师模式 |

---

## 11. 开放问题结论（2026-12-19 锁定）

> 以下 5 条为 Q1~Q5 的最终结论，已同步到 3.6、5.1、5.4、5.5、6.6、8.7 与 10.3。变更需同时更新本节与 `design.md` 15.6。

| # | 结论 | 落地要求 | 影响章节 |
| --- | --- | --- | --- |
| Q1 强制输入 | **允许强制 X 输入，并计入 `forceCount`；复盘必须标注「靠强制掩盖现象」** | ① 每次强制写时间线（本机/远程来源）；② `DebriefReport.integrity.forceMasked` 在强制地址与故障表现相关时为 true；③ 复盘第 2 段与导出文本/JSON 展示固定文案；④ 强制不直接扣分，但作为 `suggestions` 第一优先级 | 5.1、5.5、6.3、6.6、6.7 |
| Q2 开启门禁 | **含 `warning` 可开启；存在 `error` 或 `intentionalErrors === true` 时禁用** | ① `arming` 校验 `errorCount === 0 && intentionalErrors !== true`；② 按钮禁用时 tooltip 说明原因并提供「打开诊断」；③ `error` 在训练中新增不改变判定，但复盘标注项目被修改 | 3.4、3.6、9.3 |
| Q3 评分权重 | **固定 40 / 25 / 20 / 15，100 分制** | ① 不提供课程级权重配置；② `ScoreBreakdown.reason` 必须写清计算依据；③ 强制输入不直接减分，只通过 `integrity` 与建议体现 | 5.4 |
| Q4 手机端 | **不新增只读旁观入口；手机端可参与训练** | ① 不新增进度条/答案预览；② 有控制权时可启动/暂停/单步/复位/强制；③ 只读时仍可急停；④ 手机「梯形图」Tab 编辑本机项目，不回写训练项目 | 6.6、8.7 |
| Q5 复盘导出 | **复盘 JSON 默认携带 `groundTruth`** | ① `containsGroundTruth: true` 恒为 true；② 不实现教师模式；③ 文档明确「纯前端无秘密，防作弊靠课堂约束」；④ 导出动作写 `DEBRIEF_EXPORT` 审计 | 3.7、5.1、5.6、9.3 |

**与上位文档的一致性**：上述结论依赖 `design.md` L-4（只读急停）、L-6（手机端可编程）与 C-16（审计）已锁定；若上位文档变更，本节需同步复核，不得单方面放宽。

---

## 附：与本功能的关联文档

| 文档 | 关系 |
| --- | --- |
| [design.md](./design.md) 7.1 / 7.2 | 扫描四阶段与元件求值语义，注入钩子必须与之对齐 |
| [design.md](./design.md) 8.2 / 8.3 | 上下文序列化与卡片协议，教练卡沿用其解析与降级规则 |
| [design.md](./design.md) 9.1 / 9.3 | 规则注册表与 fixers，本功能只读调用，不改主流程 |
| [design.md](./design.md) 10.6 | 指令优先级，急停 100 优先于盲盒任何状态 |
| [design.md](./design.md) 11.7 | 真实网关仍走本地引擎，故注入在非 mock 模式必须关闭（安全要求） |
| [design.md](./design.md) 13.6 | 阶段依赖链，本功能在其尾部追加阶段 6 |
| [design.md](./design.md) 5.8 / 5.9 | 设计令牌与可访问性，第 8 章全部引用其变量 |
| [design.md](./design.md) 5.3 / 6.6 | 手机端可编程与行式编辑器，6.6/8.7 的移动端结论以其为前提 |
| [design.md](./design.md) 15 | 2026-12-19 决策锁定（L-6 手机端、L-7 盲盒 5 问），与本文件第 11 节互为引用 |
