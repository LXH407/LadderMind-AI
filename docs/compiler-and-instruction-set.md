# LadderMind AI 编译层与指令集技术方案

> 文档类型：技术方案（非 README、非提交材料）
> 适用代码基线：`0817dd4` + 当前未提交的「地址 I/Q/M + 容量扩展」改造
> 关联文档：[design.md](design.md)（阶段 0 架构）、[rules-report.md](rules-report.md)（规则）、[feature-fault-blind-box.md](feature-fault-blind-box.md)（故障注入）
> **P1 已落地**：`src/ir/**`、`src/compiler/**`、`src/engine/vm.ts`、`scripts/shadow-compare.mjs` 与 `docs/vm-shadow-report.md` 已实现并对拍通过（2026-12-19）。**v1 工业指令层已落地**：计数器 CTU/CTD/CTUD、比较触点、ADD/SUB/MUL/DIV/MOV、字区 MW/IW/QW、三条新规则与「装箱计数与满箱报警」模板。**v2 指令集已落地（2026-12-19）**：TOF/TP/TONR、MOD/NEG/ABS/CONV、SHL/SHR/ROL/ROR、PID 功能块（含 `PID0–PID7` 实例区、条件积分抗饱和、手动/自动无扰切换）、两条新规则与三个新模板；字级位测试/置位因与现有元件模型冲突未做（见 §5.7）。**v3 多 POU / 功能块第一阶段已落地（2026-12-19）**：项目模型升级为 `pous: Pou[]`（`PROGRAM` / `FUNCTION_BLOCK` / `FUNCTION` 三类，默认 `PROGRAM MAIN`，旧数据自动迁移）、变量作用域 `VAR_GLOBAL / VAR_INPUT / VAR_OUTPUT / VAR_IN_OUT / VAR / VAR_TEMP`、内建 FB（TON 族 / 计数器族 / PID）注册为功能块类型、`CALL` 调用元件、`CALL`/`RET` 调用约定、实例区（按 `MAIN.motorA.revDelay` 路径分配）、`VAR_TEMP` 调用帧、调用深度上限 16、跨 POU 交叉引用与指令表 POU 过滤；**v3.x ST 前端已落地（2026-12-19）**：`src/st/` 词法 / 语法 / AST / 语义 / 降 IR，POU 增加 `bodyKind: 'ld' \| 'st'`，支持赋值、IF/ELSIF、CASE、FOR、WHILE、RETURN/EXIT、FB 调用、FUNCTION 返回值（调用点内联），ST 体编译到现有指令集与 VM；ST 模板 `FB_Conveyor` 与 LD 等价版逐扫描对拍 0 差异。实现细节见 §2.4.1 / §2.4.3 / §2.6.3、§6.4 与附录 A.1 / A.2；库管理仍留给后续。本文其余阶段（P2 及以后）仍是设计，标注「计划 / 未实现」的内容没有在仓库里假装支持。

---

## 0. 结论先行

### 0.1 三条结论

1. **本项目能把「编译器 + 确定性虚拟 PLC」做到可信**：统一的类型化 IR、真实的内存分配、指令选择、扫描契约、可复现的黄金轨迹，这些在纯前端、无后端的约束下完全可以做实，而且是当前项目最值得补的一块。
2. **本项目不能把「连接真实 PLC 的编程软件」做到可信**：厂商协议、程序下载、真实 CPU 代码生成、功能安全认证、硬实时，这些依赖后端/驱动/硬件/认证机构，纯浏览器做不到。正确做法是只做**网关 I/O 映射**与**模拟实现**，并在 UI 里明确标注能力级别。
3. **最危险的失败模式不是"没做"，而是"看起来像"**：半成品 FBD/SFC、假下载按钮、自称支持某厂商、把模拟强制说成在线强制。本文第 12 节给出标注规范与红线，实施时必须遵守。

### 0.2 能力标记约定

全文统一使用三种标记，不允许出现第四种暗示：

| 标记 | 含义 | UI 呈现要求 |
| --- | --- | --- |
| **已实现** | 当前仓库代码可运行、可复现 | 无需标注 |
| **计划** | 本方案定义了接口与验收标准，代码尚未落地 | 不得出现在面向用户的可用功能列表中 |
| **不做** | 明确放弃，且不会用近似实现冒充 | 设置页/文档需给出「为什么不支持」一句话 |

能力级别（用于第 1.3 与第 12 节的矩阵）：

- **L1 做实**：有编译器/运行时真实实现，行为可被测试判定。
- **L2 接口 + 模拟**：有稳定接口、有确定性模拟实现，但不触达真实设备/真实协议。
- **L3 不声称**：只在文档里说明边界，UI 不提供入口或入口永久禁用并附原因。

---

## 1. 现状与差距的诚实盘点

### 1.1 当前实现基线（可逐条核对代码）

| 能力 | 实现位置 | 事实边界 |
| --- | --- | --- |
| 项目模型 | `src/types/project.ts` | `LadderProject`：`rungs[] + variables[]`，v3 起增加 `pous: Pou[]`（多 POU，`PROGRAM` / `FUNCTION_BLOCK` / `FUNCTION`）；v3.x 增加可选 `bodyKind: 'ld' \| 'st'` 与 `stCode`（缺省 LD，旧数据行为不变）；`rungs` 保持为 `pous[0].rungs` 的镜像以兼容旧消费者；`PROJECT_SCHEMA_VERSION = 3` |
| 元件种类 | `ElementKind` | `NO / NC / COIL / SET / RESET / TON / TOF / TP / TONR / CTU / CTD / CTUD / CMP / MATH / INTERLOCK / PID / CALL`（v2 补齐定时器族、数学与 PID，v3 增加 FB 调用元件） |
| 地址区 | `src/utils/address.ts` | 规范地址 X/Y/M/T/C/PID + 十进制序号；容量 X18 / Y18 / M32 / T16 / C16 / PID8；I/Q 只是显示层别名 |
| 扫描引擎 | `src/engine/scanCycle.ts` | 四阶段固定：读输入 → 逐梯级求值 → 刷输出映像 → 计数；`SIM_STEP_MS = 100` |
| 存储区 | `src/engine/memory.ts` | 位区 X/Y/M + `timers` / `counters` / `pids` 实例状态 + `words`（MW/IW/QW） |
| 求值语义 | `src/engine/evaluate.ts` | 串联 AND、并联组 OR、不支持嵌套；TON/TOF/TP/TONR + CTU/CTD/CTUD + 比较 + 数学/转换/移位 + PID + 字区（旧引擎为对拍基线） |
| 定时器 | `src/engine/timers.ts` | TON / TOF / TP / TONR 四种语义；实例按编译期分配的槽存放，`T0–T15` 复用同一实例槽机制 |
| 地址容量约束 | `src/constants/limits.ts` | 64 梯级 × 24 元件、12 个并联组、200 变量 |
| ST 前端 | `src/st/**` + `src/ai/stGenerator.ts` | `lexer.ts` / `parser.ts` / `ast.ts` / `analyze.ts` / `lower.ts`：ST 子集 → 类型化 AST → 现有 IR；`stGenerator.ts` 仍用于 AI 代码卡与 LD→ST 预览转换 |
| 适配器 | `src/adapters/**` | `mock` 可用；`modbus-gateway` 对接用户自备网关的 REST/WS（不做 Modbus 帧编解码、不下载程序）；`webserial` 只验证串口可达（不解析任何协议） |
| 规则引擎 | `src/rules/**` | 12 条教学规则（重复线圈、缺互锁、未定义地址、重复地址、定时器未复位、类型不匹配、死逻辑、计数器未复位、比较类型、字地址未声明、PID 输出未映射、定时器类型误用） |
| 故障注入 | `src/faults/**` | 4 类基线故障：传感器抖动、定时器误复位、互锁短接、线圈篡改；seed 可复现 |
| 工程文件 | `src/project/schema.ts` | 文件信封 v4（封装 + 变量 + `pous` + 元数据 + 地址约定）；迁移链 v1→v2→v3→v4，v4 之前的项目自动补一个 `PROGRAM MAIN` |

**基线结论（P1 前的原始盘点，保留作差距来源）**：当时的系统是「梯形图子集编辑器 + 布尔离散仿真器 + 文本代码生成 + 适配器 I/O 端点（不含协议解析）」，没有编译器、没有指令集，`evaluateRung` 直接解释元件数组，不存在任何中间表示。P1 / v1 / v2 / v3 已按本文方案补齐编译前端、指令集、执行层与多 POU 功能块；下表与 §1.2 的「现状证据」列保留的是**改造前**的判定依据，逐条落地结果见各节的状态列与附录 A.1。

### 1.2 七类差距逐条对应

#### 1.2.1 语言不全（FBD / IL / SFC / 功能块 / 结构体 / 数组 / UDT）

| 项 | 现状证据 | 判定 | 落位 |
| --- | --- | --- | --- |
| FBD | **v5 已落地**：`src/features/fbd/layout.ts` 从 `Pou.rungs` 自动布局（串联-并联树），块带 `elementId`，点击定位 LD | **L1 已落地**：自动布局 + 有限编辑（改 FB 引脚 / 删块）；自由拉线重连**未实现**并在 UI 标明 | §6.3 |
| IL | **v5 已落地**：`src/features/il/ilMap.ts` 把指令表逐行映射成 IEC 风格 IL（1 指令 = 1 行） | **L2 已落地**：只读 IL，**不做 IL 反向编译**；三地址呈现，非栈式 IL | §6.6 |
| SFC | 无步骤/转换模型 | **不做**：语言切换里页签永久禁用并写明「未实现，不做占位图」，不放静态图 | §6.5 |
| 功能块（FB） | 改造前：无 POU 类型，TON 是元件内建、不是可复用块 | **L1 已落地（v3）**：`pous[]` + 记录型 FB 实例 + 实例区，内建 FB 与用户 FB 同一套调用语义 | §2.4、§2.6、§2.6.3 |
| FUNCTION | 无 | **L1 可做实**（无状态、纯函数调用） | §2.4 |
| 结构体 / UDT | 变量类型只有 `BOOL / TIMER / WORD` | **L1 可做实**（布局 + 字段偏移 + 访问路径） | §2.5 |
| 数组 | 无 | **L1 可做实**（编译期维度 + 运行期边界检查） | §2.5 |
| 字符串 / 变体 / 指针 | 无 | **不做**（纯前端教学场景无收益，且引入大量内存管理复杂度） | §5.12 |

#### 1.2.2 没有真编译器（只有文本转换，无目标指令、无内存分配、无扫描确定性）

| 项 | 现状证据 | 判定 | 落位 |
| --- | --- | --- | --- |
| 目标指令 | 无；`evaluateRung` 直接遍历元件 | **L1 可做实**：定义虚拟目标机指令表 | §2.8、§5 |
| 内存分配 | 静态常量区长度 + 按地址字符串查表 | **L1 可做实**：区段布局 + 符号槽位 + FB 实例区 + 临时栈 | §2.3、§3 |
| 类型系统 | 仅 3 个展示类型；规则里做浅层类型不匹配提示 | **L1 可做实**：类型推导 + 隐式转换规则 | §2.2、§3 |
| 优化 | 无 | **L1 可做实但有边界**：常量折叠、死代码、公共子表达式；不做跨 POU 内联 | §3.1、§11 |
| 扫描确定性 | **已有确定性基础**：逻辑时间 `stepMs` 与墙钟解耦，速度只改扫描间隔 | 已实现，但缺**契约文本与验证手段** | §4 |
| 编译产物 | 无 | **L1**：指令表 + 内存映射表 + 交叉引用表 + 指纹 | §3.5 |

> 注意：说「没有编译器」是准确的，但不要说「没有确定性」——当前引擎在逻辑时间上已经是确定性的，缺的是契约和可执行的判据。这是本项目的一个已有优势，方案要保住它。

#### 1.2.3 连不上真 PLC（厂商协议 / 下载 / 在线监控 / 强制 / 断点 / 程序比较）

| 项 | 现状证据 | 判定 | 落位 |
| --- | --- | --- | --- |
| 厂商协议（S7 / MC / EtherNet-IP / OPC UA） | 无 | **L3 不声称**：浏览器无法开原始 TCP，OPC UA 需服务端 | §12 |
| Modbus 帧编解码 | 明确没做，只对接用户自备网关的 REST/WS | **L2**：保持网关模式，补「变量 ↔ 线圈/寄存器」映射表 | §7.4 |
| 程序下载 | 无；网关适配器注释明确「不下载梯形图」 | **L3 不声称**：不做下载入口 | §12 |
| 在线监控（读设备变量） | 网关可读 X 区线圈；无通用地址映射 | **L2**：只读监视 + 明确「监视的是网关映射，不是 PLC 符号表」 | §7.4 |
| 强制（force） | 仅模拟层 `simStore.forced`，只对 X/M 生效 | **L2**：模拟强制；真实设备强制**不做** | §12 |
| 断点 | 无 | **L1 可做实**：只对本地 VM 有效 | §8.3 |
| 程序比较 | 只有 UI 行级文本 diff（`src/components/diff/lineDiff.ts`） | **L1 可做实**：IR 级结构与语义 diff | §7.5 |

#### 1.2.4 指令集太小

| 项 | 现状证据 | 判定 | 落位 |
| --- | --- | --- | --- |
| 计数器 CTU/CTD/CTUD | C 区地址已定义（16 点），v1 已实现（含 CV/Q 监视、同址多实例 E2010） | **已实现** | §5.4 |
| 比较 | 无 | **L1** | §5.5 |
| 算术 / 转换 | 无；`words` 是空占位 | **L1**（INT/DINT/REAL 子集） | §5.6 |
| 移位 / 位操作 | 无 | **L1**（WORD/DWORD 级） | §5.7 |
| 数据传送 / 块操作 | 无 | **L1**（MOV / 块填充） | §5.8 |
| 边沿检测 | 无独立元件（靠 SET/RESET 组合模拟） | **L1** | §5.2 |
| PID | 无 | **L1 可做实**（算法是确定性数值计算） | §5.10 |
| 运动控制 | 无 | **L2 接口 + 模拟**：虚拟轴，不产生真实脉冲 | §5.11 |
| 通讯指令 | 无 | **L2 接口 + 模拟**：邮箱模型，不触达真实总线 | §5.11 |

#### 1.2.5 工程化缺失（多 POU / 库 / 版本 / 协作 / 交叉引用 / 全局变量表）

| 项 | 现状证据 | 判定 | 落位 |
| --- | --- | --- | --- |
| 多 POU | 单体 `rungs[]`，一个隐式 PROGRAM | **L1** | §7.1 |
| 任务配置 | 无；扫描顺序 = 数组顺序 | **L1**（v1 单周期任务） | §7.1 |
| 库与版本 | **v5 已落地**：JSON 库文件（FB + UDT + 版本 + 指纹 + 依赖）、导出 / 导入 / 冲突三选 / 编译诊断 | **L1 本地库**：内容复制进项目；不是包管理器，无版本约束求解与命名空间 | §7.2 |
| 全局变量表 | `variables[]` 是扁平表，没有作用域概念 | **L1**（GVL + 直接地址） | §7.3 |
| 交叉引用 | 无（规则每次自行遍历建索引） | **L1 已落地**：编译产物 `crossRef`（IR 级 use/def）+ 工程视图「交叉引用」面板 | §7.4 |
| 协作 | 只有手机远程**观察/操作**，无并发编辑 | **不做并发编辑**，只做单写者 + 远程只读/操作 | §7.6 |
| 版本管理 | 只有 `updatedAt` 与撤销栈 | **L2 已落地（UI 侧）**：本地版本快照（最多 10 个）+ 梯级 / 变量级 diff；IR 级语义 diff 未做，无 Git 集成 | §7.5 |

#### 1.2.6 安全与认证缺失

| 项 | 现状证据 | 判定 | 落位 |
| --- | --- | --- | --- |
| 登录 / 账号 | 无（设计约束 C-03 明确无登录） | **不做**：不引入账号体系 | §7.6 |
| 角色权限 | 无 | **L2**：本地 UI 门禁（观察者/操作员/程序员），**不是安全边界** | §7.6 |
| 审计日志 | 已有 `OperationLog` 与急停双记录 | 已实现；计划补**哈希链**防本地篡改 | §7.6 |
| 传输安全 | MQTT over WSS（用户自备 Broker） | 已实现（取决于 Broker 配置）；计划补明文传输警告 | §12 |
| 功能安全（SIL / PL） | 无，也不可能有 | **L3 不声称**：UI 与文档必须写「非安全相关」 | §12 |

#### 1.2.7 仿真深度不够（时序 / IO 映像 / 故障注入）

| 项 | 现状证据 | 判定 | 落位 |
| --- | --- | --- | --- |
| IO 映像 | 已有双缓冲：X 冻结、Y 读旧写新、扫描末刷新 | 已实现（**M 区也是双缓冲，与工业惯例不同**，见 §4.2） | §4 |
| 扫描确定性 | 逻辑时间与墙钟解耦已实现 | 已实现；缺契约与黄金轨迹测试 | §4.7 |
| 定时器时基 | `stepMs` 固定 100ms，速度只改墙钟 | 已实现 | §4.3 |
| 指令级单步 | 只有「整扫描单步」 | **L1**：VM 指令级单步 | §8.3 |
| 回溯 | 无 | **L1**：快照 + 输入重放 | §8.3 |
| 故障注入 | 4 类值级/结构级故障，seed 可复现 | 已实现；计划扩展到 IR 指令级篡改 | §8.4 |
| 真实时序抖动 | 无（也不需要） | **L3 不声称**：浏览器非实时 | §12 |

### 1.3 差距判定汇总矩阵

| 差距 | 判定 | 一句话理由 |
| --- | --- | --- |
| FBD 视图 | L1 | 与 LD 共用逻辑树，只换渲染 |
| IL 编辑 | L3（只做只读反汇编 L2） | 解析成本高、用户价值低 |
| SFC 完整语义 | L3（只做单序列只读 L2） | 并行/分支的语义与调度成本远超收益 |
| FB / FUNCTION | L1 | 实例区 + 调用栈即可 |
| 数组 / UDT | L1 | 布局 + 访问路径 + 边界检查 |
| 真编译器（IR/分配/指令选择） | L1 | 纯数据结构与算法，无外部依赖 |
| 厂商协议 / 程序下载 | L3 | 浏览器无原始 TCP、无驱动、无认证 |
| 网关变量监控 | L2 | 已有 REST/WS 通道，补映射即可 |
| 指令集扩展 | L1 | 纯函数实现，可单测 |
| PID | L1 | 确定性数值算法 |
| 运动 / 通讯指令 | L2 | 接口 + 模拟，不触达真实硬件 |
| 多 POU / GVL / 交叉引用 | L1 | 数据模型 + 索引 |
| 库与版本 | L1（本地库） | 无后端，只能本地快照 |
| 并发协作 | L3 | 无冲突解决机制，不做 |
| 权限 / 认证 | L2（本地门禁）但不做登录 | 纯前端无安全边界 |
| 功能安全 | L3 | 需认证机构 |
| 指令级单步 / 断点 / 回溯 | L1 | VM 自带 PC 与状态快照 |

---

## 2. 统一中间表示（IR）

### 2.1 分层与设计约束

```
语言视图（LD / FBD / ST / SFC 只读 / IL 只读）
        │  parse / build
        ▼
   AST（按视图）──┐
        │  normalize
        ▼         │
   逻辑网络（AND/OR/NOT 树 + 块调用图）  ← FBD 与 LD 共用
        │  typecheck / lower
        ▼
   IR（类型化三地址指令，保留符号）
        │  allocate / select
        ▼
   目标指令表（槽位已解析） + 内存映射表 + 交叉引用表
```

设计约束（都是硬约束，违反会导致后面返工）：

| 编号 | 约束 | 理由 |
| --- | --- | --- |
| IR-1 | IR 必须可 JSON 序列化、可哈希、与渲染无关 | 程序比较、审计、黄金轨迹都依赖稳定序列化 |
| IR-2 | IR 不出现地址字符串，只出现 `slot / area+offset / const` | 字符串查表是扫描期最大开销来源 |
| IR-3 | 指令数固定 4 操作数（dst/a/b/c），缺省为空 | 便于扁平数组存储与快速解码 |
| IR-4 | 所有隐式类型转换必须在 lowering 阶段显式插入 `CONV` | 运行期不做类型判断 |
| IR-5 | 不存在隐式状态；定时器/计数器/边沿的"上一拍"必须落在实例字段或静态槽 | 否则无法单步、无法回溯 |
| IR-6 | 同一份源码 + 同一编译器版本 ⇒ 字节级相同的产物 | 可复现性（§3.4） |

### 2.2 数据类型系统

#### 2.2.1 基本类型

| 类型 | 宽度 | 范围/表示 | 存储 | v1 |
| --- | --- | --- | --- | --- |
| `BOOL` | 1 bit | 0/1 | 位区 | 必做 |
| `SINT` | 8 bit | −128..127 | 字区（占 1 字节） | v2 |
| `INT` | 16 bit | −32768..32767 | 字区 | 必做 |
| `DINT` | 32 bit | −2^31..2^31−1 | 字区（2 字） | 必做 |
| `USINT/UINT/UDINT` | 8/16/32 | 无符号 | 字区 | v2 |
| `REAL` | 32 bit | IEEE-754 单精度（引擎内用 JS number 计算，写出时按 float32 舍入） | 字区（2 字） | 必做 |
| `LREAL` | 64 bit | IEEE-754 双精度 | 字区（4 字） | 不做 |
| `BYTE/WORD/DWORD` | 8/16/32 | 纯位串，无算术语义（除位操作） | 字区 | 必做（WORD） |
| `TIME` | 32 bit | 毫秒，`0..2^31−1`，显示 `T#1.5s` | 字区（2 字） | 必做 |
| `STRING` | — | — | — | 不做 |

`TIME` 用毫秒整数表示，不用浮点：定时器比较必须是整数运算，否则跨平台可能出现 1 ulp 差异，破坏确定性。

#### 2.2.2 派生的类型

| 形式 | 示例 | 布局规则 |
| --- | --- | --- |
| 数组 | `ARRAY[0..9] OF INT` | 一维、元素连续；元素步长 = 元素字段数（基本类型 1、UDT = 字段总数） |
| 结构体（UDT） | `TYPE Motor : STRUCT run:BOOL; speed:INT; END_STRUCT` | 字段按声明顺序，每个字段起点对齐到 16B 字段边界；嵌套 UDT 递归展开 |
| 枚举 | `TYPE State : (Idle, Run, Fault)` | 底层 `INT`，常量折叠 |
| FB 实例 | `fbDrive : FB_Drive` | 按 FB 类型布局，放在实例区（§2.6） |
| 别名 | `TYPE Speed : INT` | 编译期擦除 |

#### 2.2.3 类型规则

| 场景 | 规则 | 违反时 |
| --- | --- | --- |
| 赋值 | 目标类型必须能**无精度损失**容纳源类型 | `E3001` |
| 隐式提升 | `SINT→INT→DINT→REAL`（单向）；`BOOL` 不参与数值提升 | — |
| 隐式降位 | **禁止** `REAL→INT`、`DINT→INT` | `E3005`，必须显式 `CONV` |
| 比较 | 两侧先提升到公共类型；`BOOL` 只允许 `=`/`<>` | `E3002` |
| 位运算 | 仅 `BYTE/WORD/DWORD/BOOL` | `E3002` |
| 数组下标 | 必须为整数类型；常量下标越界编译期报错，变量下标运行期检查 | `E6026` / `R3001` |
| 结构体访问 | 字段必须存在 | `E2005` |
| FB 调用 | 实参类型与 `VAR_INPUT` 匹配；`VAR_OUTPUT` 只读 | `E3006` |
| 函数返回 | 所有路径必须赋值（v1 简化为：函数体最后一条指令写返回槽） | `E3007` |

浮点注意：`REAL` 的算术在 JS 里是双精度，**写回内存时按 `Math.fround` 舍入**，保证同一指令在不同引擎上结果一致。这一条必须写进实现，否则确定性测试会在长链累加时失败。

### 2.3 地址与内存区模型

#### 2.3.1 区定义（v1 目标容量）

| 区 | 含义 | 寻址 | v1 容量 | 可写 | 掉电保持 | 现状 |
| --- | --- | --- | --- | --- | --- | --- |
| `I`（显示 I，内部 X） | 输入位 | 位 | 64 | 否（写→`E3010`） | 否 | 18，已实现 |
| `Q`（显示 Q，内部 Y） | 输出位 | 位 | 64 | 是 | 否 | 18，已实现 |
| `M` | 中间位 | 位 | 256 | 是 | 否 | 32，已实现 |
| `MW` | 字区（v1 独立字区，不复用位区字节） | 字（16/32 bit） | **32** | 是 | 否 | **已实现**（VM `words.MW`，单映像） |
| `IW` / `QW` | 输入 / 输出字区 | 字 | **8 / 8** | `IW` 否 | 否 | **已实现**（IW 只读、QW 扫描末提交） |
| `T` | 定时器实例 | 实例 | 64 | 由指令写 | 可配置 | 16（地址上限），实例按地址 |
| `C` | 计数器实例 | 实例 | 16 | 由指令写 | 可配置 | **已实现**（CTU / CTD / CTUD，CV/Q 可监视） |
| `R` | 保持位 | 位 | 128 | 是 | **是** | 未实现 |
| `S` | 系统/诊断位 | 位 | 32 | 运行时写 | 否 | 未实现 |
| `L` | 临时/局部 | 字 | 按 POU 帧 | 是 | 否（每次调用清零） | 未实现 |

容量取值原则：覆盖单机小型程序（≤ 64 梯级 × 24 元件、≤ 200 变量）且内存 < 4KB，不追求"越大越好"。

#### 2.3.2 位/字重叠规则（必须唯一确定）

这是整个内存模型最容易出错的地方，必须写死：

1. 位地址 `%M` 的规范序号 = `字节号 × 8 + 位号`（与现有 `parseAddress` 的 `I1.2 → 10` 一致）。
2. 字地址 `%MWn` 覆盖位 `16n .. 16n+15`。
3. 位与字的对应关系：**字内低字节为低位**（小端）。即 `%MW0` 的 bit0 是 `%M0.0`，bit15 是 `%M1.7`。
4. 同一地址同时以位和字访问时，编译期不报错（这是合法用法），但交叉引用表必须同时列出两种访问。
5. `REAL` 占 2 个字，按 IEEE-754 单精度小端写入；`DINT` 同理。

> **v1 实现说明（2026-12-19）**：当前落地的字区（`MW` 32 字 / `IW` 8 字 / `QW` 8 字）是**独立字区**，不复用上述位区字节，也不支持 `%MWn` 与 `%M` 位重叠访问。原因是 v1 的 M 区只有 32 位（2 字），而工业常用 MW 需要 32 字，二者无法在同一字节图上自洽。位/字重叠视图作为 P2 目标保留在本节设计中；届时会迁移到扁平 `Uint8Array` 并补位/字交叉引用测试。

对应函数（放在 `src/ir/addressSpace.ts`，复用现有解析器，不重复实现）：

```ts
// 仅示意签名，不是最终实现
export function bitIndex(area: 'I'|'Q'|'M'|'R', byte: number, bit: number): number;
export function wordToBitRange(wordIndex: number): { from: number; to: number };
export function resolveAddress(raw: string): AddressRef | null; // 内部调用 utils/address.parseAddress
```

> 与进行中的改造的关系：`src/utils/address.ts` 已经统一了 `parseAddress / canonicalAddress / formatAddress`，IR 层**只能**调用这些函数获取区与序号，禁止在编译器里再写一套正则。当前改造把 I/Q 定为显示别名、内部仍是 X/Y，这个决定要继续保持；IR 的 `AreaCode` 用 `I/Q` 作为对外语义名，映射到内部的 `X/Y` 只在解析/格式化边界发生一次。

#### 2.3.3 内存布局（由分配器生成，不手写常量）

```
偏移 0x0000  I 位/字节区    8 B   (64 bit = 4 word)
偏移 0x0008  Q 位/字节区    8 B   (64 bit = 4 word)
偏移 0x0010  M 位/字节区   32 B   (256 bit = 16 word)
偏移 0x0030  R 位区        16 B   (128 bit)
偏移 0x0040  S 位区         4 B   (32 bit)
偏移 0x0044  T 实例区    64×16 B
偏移 0x0444  C 实例区    64×16 B
偏移 0x0844  FB 实例区     动态（按类型布局累加）
偏移 ...     L 临时栈       动态（按最大调用深度）
```

注意：`MW/IW/QW` **不单独分配**，它们是与对应位区共用同一段字节的字访问视图；上表只列位区的物理存储，避免同一块内存被算两次。

实例区大小计算：`T` 每实例 `{ preset:u32, elapsed:u32, q:u1, in:u1, mode:u8 }` 取 16 字节对齐；`C` 类似。分配器输出 `totalBytes / tempBytes / fbBytes`，扫描期一次性分配 `Uint8Array(totalBytes)`，之后**不再分配对象**。

### 2.4 POU 模型与变量作用域

#### 2.4.1 POU 种类

| 种类 | 有无状态 | 能否被调用 | 返回 | 当前状态 |
| --- | --- | --- | --- | --- |
| `PROGRAM` | 有（全局静态） | 只能由任务调用 | 无 | **已实现**：可多个，按项目顺序每扫描执行一次 |
| `FUNCTION_BLOCK` | 有（每实例独立） | 由 PROGRAM/FB 调用 | 无（输出经 `VAR_OUTPUT`） | **已实现**：体可以是梯形图或 ST，支持多实例与嵌套实例 |
| `FUNCTION` | 无 | 任意 POU 表达式内调用 | 有（`returnType`） | **已实现（ST 体）**：调用点内联求值；LD 体函数仍只登记（`W6001`） |

#### 2.4.2 变量区段与作用域

| 区段 | 生命周期 | 初值 | 可见性 | 存储位置 |
| --- | --- | --- | --- | --- |
| `VAR_INPUT` | 调用期 | 实参 | 本 POU 只读 | 实例/帧 |
| `VAR_OUTPUT` | 调用期 | 缺省值 | 本 POU 写，调用者读 | 实例/帧 |
| `VAR_IN_OUT` | 调用期 | 引用 | 双向 | 引用（v1 用拷贝回写） |
| `VAR` | 静态 | 初值 | 本 POU | PROGRAM→全局区；FB→实例区 |
| `VAR_TEMP` | 单次调用 | 每次调用清零 | 本 POU | 临时栈 |
| `VAR_GLOBAL` | 全局 | 初值 | 所有 POU | 全局区 |
| `VAR_EXTERNAL` | — | — | 引用 GVL 变量 | 不单独分配 |
| 直接地址变量 | 全局 | 初值 | 所有 POU | 对应 I/Q/M 区 |

名称解析顺序（写死，避免歧义）：**局部（含输入输出）→ 全局 → 直接地址符号 → 报 `E2001`**。禁止同名局部变量遮蔽全局变量时静默通过：编译器发 `W2001` 警告并要求显式 `#` 前缀或改名。

#### 2.4.3 调用约定

- `FUNCTION_BLOCK` 调用必须绑定实例：梯形图里用 `CALL` 元件，实例名 + FB 类型 + 引脚绑定；
  实例声明在调用方 POU 的局部变量表（`VAR` / `VAR_INPUT` …）里：`motorA : FB_MotorRev;`。
- 实例是**静态变量**，其内部字段跨扫描保持（`SimState.fbFields` 快照）。
- 递归调用禁止：实例嵌套环报 `E6003`，调用图成环报 `E6001`（防御性检查）。
- 调用深度上限 **16**（`LIMITS.maxCallDepth`）：编译期静态链超限报 `E6002`，运行期超深报 `R2001` 并跳过该次调用。
- `FUNCTION` 不分配持久实例，只有临时帧；ST 函数在调用点内联，参数与局部变量落到调用点临时槽。

### 2.5 数组与 UDT（v3.x 已实现）

> 本节已按**实际实现**改写：早期草案里的「2 字节对齐 / 多维展平 / `LOAD_IND`」没有落地，
> 下面给出的是 `src/compiler/dataTypes.ts`、`src/compiler/pouScope.ts` 与 `src/engine/vm.ts` 的真实语义。

#### 2.5.1 结构定义（项目级 TYPE 列表）

```ts
export interface ArrayRange { lower: number; upper: number }

export interface UdtFieldDef {
  id: string;
  name: string;          // 大小写不敏感，编译期统一大写比较
  type: string;          // 基本类型或另一个 UDT 名称
  array?: ArrayRange;    // 该字段是一维数组
}

export interface UdtDef {
  id: string;
  name: string;
  fields: UdtFieldDef[];
}

// 项目：project.types?: UdtDef[]
// 局部变量：LocalVariable { type: 基本类型 | UDT 名称; array?: ArrayRange }
// 全局变量：Variable { address: 基地址; array?: ArrayRange }
```

校验规则（编译期）：

| 码 | 条件 |
| --- | --- |
| `E6020` | TYPE / 字段名称为空或重名 |
| `E6021` | UDT 自引用或互相递归（DFS + 环路径提示） |
| `E6022` | 字段类型未定义 |
| `E6023` | 数组上下界非法（`lower > upper`） |
| `E6024` | 全局数组元素类型与地址区不匹配（位区只能 BOOL；字区只能 INT/DINT/REAL/TIME/WORD） |
| `E6025` | 全局变量使用 UDT（不支持；UDT 只能作为 POU 局部变量 / FB 字段） |
| `E6026` | 常量下标越界 |
| `E6027` | `VAR_TEMP` 声明数组 / UDT |
| `E6028` | 下标用在非数组、运行期下标出现在 LD 元件、FB 实例数组 / 多维 / 多运行期下标 |
| `E6029` | UDT 字段不存在 / 引用 UDT 整体 / 字段访问缺少下标 |

#### 2.5.2 布局与对齐（实例区）

实例区沿用 v3 的 **16 字节字段**粒度（T/C/FB 实例字段相同），不额外引入字节级打包：

- 基本类型标量：1 个字段（16 B）。
- 数组：元素**连续**排布，`stride = 元素字段数`；`ARRAY[0..3] OF Recipe`（Recipe 有 2 个字段）占 8 个字段 = 128 B。
- UDT：字段按声明顺序排列，每个字段起点 = 前一字段末尾，且天然对齐到 16 B；嵌套 UDT 递归展开，数组字段 `count × stride`。
- 变量字节偏移 = `字段下标 × 16`；`MemSymbol.byteOffset` / `bits` 直接给出符号级占用。
- 符号路径：`MAIN.buf[3]`、`MAIN.recipe.temp`；内存映射与交叉引用折叠到变量级（元素数量 + 字节数 + 字段偏移），不逐元素生成符号。

示例（`Recipe { temp: INT; time: TIME }`）：

| 变量 | 字段偏移 | 字段数 | 字节偏移 |
| --- | --- | --- | --- |
| `recipes : ARRAY[0..3] OF Recipe` | 0 | 8 | 0 |
| `active : Recipe` | 8 | 2 | 128 |
| `buf : ARRAY[0..7] OF INT` | 10 | 8 | 160 |

#### 2.5.3 访问路径与运行期下标

- 常量下标 + 字段访问 ⇒ 编译期折叠成 `local/frame` 或 `word/bit` 操作数，零运行期开销。
- 运行期下标 ⇒ `INDEX_ADDR` 计算绝对字段下标到临时槽，再 `LOAD_IDX` / `STORE_IDX`：

```text
INDEX_ADDR  t_addr, i        ; 参数 space/base/lower/upper/stride/offset/variable
LOAD_IDX    t_value, t_addr  ; 参数 space=local|word
STORE_IDX   t_addr, value    ; 参数 space=local|word
```

`INDEX_ADDR` 的边界策略是 **钳制 + 诊断**：`i < lower` 取 `lower`，`i > upper` 取 `upper`，并产生 `R3001`（每次扫描同类诊断只保留一条），然后继续执行。这样既不会越界读写，也不会因一个坏下标让整台设备停机。常量下标越界在编译期直接 `E6026`，不进入运行期。

#### 2.5.4 全局数组

- 位区（I/Q/M）：`BOOL` 数组按位连续，元素 `i` = 基址位 + `(i−lower)`。
- 字区（IW/QW/MW）：`INT/WORD/TIME` 每元素 1 字，`DINT/REAL` 每元素 2 字。
- 全局数组参与容量检查（`E4001`），内存映射显示基址、元素数量、步长与字节数。
- ST 支持常量下标（`MW20[2]`）；运行期下标访问全局数组暂不支持（`E6028` 明确提示改用局部数组）。

#### 2.5.5 仍不支持项

- 多维数组（`ARRAY[a..b, c..d]`）——解析期直接报「仅支持一维」。
- 全局 UDT 变量（只能声明在 POU 局部变量表，作为 FB 字段 / 实例区数据）。
- FB 实例数组（`ARRAY[0..3] OF TON`）。
- 数组 / UDT 作为 `VAR_TEMP`。
- 梯形图元件中的运行期下标（只支持 `buf[3]` 常量下标；变量下标请在 ST 体中使用）。
- 数组整体赋值、UDT 整体赋值、UDT 常量初始化列表。

### 2.6 功能块实例与状态保持

```ts
export interface FbInstanceDecl {
  id: string;
  name: string;         // 变量名
  fbTypeId: string;     // 'fb:FB_Drive'
  ownerPouId: string;
  section: 'VAR' | 'VAR_TEMP';
  slotOffset: number;   // 实例区字节偏移
}

export interface FbTypeLayout {
  fbTypeId: string;
  sizeBytes: number;
  fields: Array<{ name: string; offset: number; type: TypeRef }>; // 含 VAR_INPUT/OUTPUT/VAR
}
```

规则：
1. FB 实例区在编译期一次性分配；同一 FB 类型的多个实例是**不同的槽位**，互不影响。
2. FB 内部 `VAR_TEMP` 不进实例区，走调用帧；`VAR` 进实例区。
3. 实例的初始化只在**冷启动**执行一次；热复位（STOP→RUN）保留实例状态（可配置为清零，需在 UI 明示）。
4. 定时器/计数器统一建模为**内建 FB 类型**（`TON`/`TOF`/`TP`/`CTU`/`CTD`/`CTUD`），不再是"元件自带的隐式状态"。这样 `T0` 就是一个 `TON` 实例，`T0.Q` / `T0.ET` 是字段访问，两个 TON 不可能再共享同一份状态。

> 历史记录（v2 及以前）：`memory.timers` 以 T 地址为键，两个不同元件写同一个 `T0` 会互相覆盖。v3 起：绑 `T0` 的元件仍走实例槽（同址多实例报 `E2007`），而声明为局部实例的定时器（`revDelay : TON`）状态完全按实例路径存放，不再存在共享地址的问题；见 §2.6.3。

#### 2.6.3 实例区与 VAR_TEMP 的落地规则（v3 已实现）

这一节是**代码实际行为**，不是目标设计；对应实现见 `src/compiler/pouScope.ts`、`src/compiler/allocate.ts`、`src/engine/vm.ts`。

| 规则 | 实现 |
| --- | --- |
| 字段粒度 | 1 字段 = **16 字节**（`FB_FIELD_BYTES`），与 T/C 实例粒度一致；标量占 1 字段，内建 FB 占 `fblib` 声明的字段数（TON 3 / 计数器 5 / PID 7） |
| FB 类型模板 | 由 POU 的 `VAR_INPUT / VAR_OUTPUT / VAR_IN_OUT / VAR` 声明顺序累加得出，`VAR_TEMP` **不计入**；嵌套 FB 实例按子模板大小整体占用 |
| 实例路径 | `POU名.变量名[.嵌套变量名…]`，例如 `MAIN.motorA`、`MAIN.motorA.revDelay`；同一 FB 的两个实例是**两段互不重叠的字段块** |
| 实例区 | 内存映射新增 `FB` 分区（`area: 'FB'`, `width: 'INSTANCE'`），`MemoryMap.fbBytes` = 字段数 × 16；每个实例的 `byteOffset / sizeBytes / fields` 可在工程视图「内存映射」里逐条查 |
| 寻址方式 | 所有 `local` 操作数的下标都**相对当前调用帧的实例基址**（`frame.instanceBase`），因此同一份 FB 体被任意多个实例共享 |
| 程序块 | 每个 PROGRAM 的静态变量与实例按 POU 顺序连续分配，`IRPou.instanceBase` 就是该程序的块基址（MAIN 为 0） |
| VAR_TEMP | 进调用帧：帧布局 = `[0, tempSlots)` 块临时值 + `[tempSlots, tempSlots+VAR_TEMP 数)` 临时变量；每次 CALL / 每次扫描新建 `Float64Array`，天然全零 |
| 状态快照 | 实例区整体作为 `SimState.fbFields` 跨扫描传递；首次扫描前写入声明初值（`localInitials`） |
| 内建 FB | `TON/TOF/TP/TONR/CTU/CTD/CTUD/PID` 注册为「内建功能块类型」，与用户 FB 走同一条 `CALL` 通道；状态字段按实例基址存放，不再依赖 T/C 地址 |
| 调用指令 | `CALL inst, fb, enable`：`inst` = 相对实例基址，`fb` = FB 类型名，`extra` = 按引脚顺序的操作数；返回由 `RET` 或块末隐式完成 |

### 2.7 TypeScript 类型定义草案

以下为 `src/ir/types.ts` 的草案，可直接作为实现起点。

```ts
/** 基本类型标识 */
export type ElementaryTypeId =
  | 'BOOL' | 'SINT' | 'INT' | 'DINT' | 'USINT' | 'UINT' | 'UDINT'
  | 'REAL' | 'BYTE' | 'WORD' | 'DWORD' | 'TIME';

export type TypeRef =
  | { kind: 'elementary'; id: ElementaryTypeId }
  | { kind: 'array'; arrayId: string }
  | { kind: 'struct'; structId: string }
  | { kind: 'enum'; enumId: string }
  | { kind: 'fb'; fbTypeId: string }
  | { kind: 'void' };

export type AreaCode = 'I' | 'Q' | 'M' | 'MW' | 'IW' | 'QW' | 'T' | 'C' | 'R' | 'S' | 'L';

export interface AddressRef {
  area: AreaCode;
  /** 位区：位序号；字区：字序号；T/C：实例序号 */
  offset: number;
  width: 'BIT' | 'WORD';
}

export type VarSection =
  | 'VAR_INPUT' | 'VAR_OUTPUT' | 'VAR_IN_OUT'
  | 'VAR' | 'VAR_TEMP' | 'VAR_GLOBAL' | 'VAR_EXTERNAL';

export interface VarDecl {
  id: string;
  name: string;
  section: VarSection;
  type: TypeRef;
  /** 直接地址变量才有；FB 内部变量一律无地址 */
  address?: AddressRef;
  initial?: boolean | number;
  retain?: boolean;
  comment?: string;
}

export type PouKind = 'PROGRAM' | 'FUNCTION_BLOCK' | 'FUNCTION';

export interface Pou {
  id: string;
  name: string;
  kind: PouKind;
  /** FUNCTION 才有 */
  returnType?: TypeRef;
  vars: VarDecl[];
  /** 语言视图的语法树，按 kind 区分 */
  body: PouBody;
}

export type PouBody =
  | { language: 'LD'; rungs: AstRung[] }
  | { language: 'FBD'; networks: AstNetwork[] }
  | { language: 'ST'; statements: AstStatement[] }
  | { language: 'SFC'; steps: AstStep[]; transitions: AstTransition[] };

/** 逻辑网络：LD 与 FBD 共用（核心中间结构） */
export type LogicNode =
  | { kind: 'contact'; negated: boolean; target: LValueRef; loc: SourceLoc }
  | { kind: 'and'; children: LogicNode[] }
  | { kind: 'or'; children: LogicNode[] }
  | { kind: 'not'; child: LogicNode }
  | { kind: 'coil'; mode: 'NORMAL' | 'SET' | 'RESET'; target: LValueRef; loc: SourceLoc }
  | { kind: 'blockCall'; calleeId: string; inputs: Array<{ name: string; value: ExprNode }>; loc: SourceLoc };

export type LValueRef =
  | { kind: 'symbol'; symbolId: string; path?: AccessPath }
  | { kind: 'address'; address: AddressRef };

export type ExprNode =
  | { kind: 'const'; type: TypeRef; value: boolean | number }
  | { kind: 'lvalue'; ref: LValueRef }
  | { kind: 'binary'; op: string; left: ExprNode; right: ExprNode; type: TypeRef }
  | { kind: 'unary'; op: string; operand: ExprNode; type: TypeRef }
  | { kind: 'call'; calleeId: string; args: ExprNode[]; type: TypeRef };

/* ---------------- IR ---------------- */

export type Opcode = number; // 见 §5，按高字节分组

export type Operand =
  | { k: 'const'; type: TypeRef; value: boolean | number }
  | { k: 'slot'; slot: number }          // 全局/实例字段的绝对槽位
  | { k: 'temp'; index: number }         // 当前帧的临时槽
  | { k: 'bit'; area: AreaCode; bit: number }
  | { k: 'word'; area: AreaCode; word: number }
  | { k: 'label'; id: number };

export interface SourceLoc {
  pouId: string;
  rungId?: string;
  elementId?: string;
  /** 反向映射：该指令由哪个源码位置生成 */
  astNodeId?: string;
  instrIndex?: number;
}

export interface Instr {
  op: Opcode;
  dst?: Operand;
  a?: Operand;
  b?: Operand;
  c?: Operand;
  type: TypeRef;
  loc?: SourceLoc;
}

export interface IRBlock {
  id: string;
  instrs: Instr[];
  /** 入口标号（用于断点与单步展示） */
  label: number;
}

export interface IRPou {
  pouId: string;
  blocks: IRBlock[];
  /** 最大临时槽数 */
  tempSlots: number;
  entryLabel: number;
}

export interface MemSection {
  area: AreaCode;
  width: 'BIT' | 'WORD';
  count: number;
  baseByte: number;
}

export interface MemSymbol {
  symbolId: string;
  area: AreaCode;
  offset: number;
  bits: number;
  type: TypeRef;
  retain: boolean;
  /** FB 实例才有 */
  fbTypeId?: string;
}

export interface MemoryMap {
  sections: MemSection[];
  symbols: MemSymbol[];
  totalBytes: number;
  tempBytes: number;
}

export interface CrossRefEntry {
  symbolId: string;
  displayName: string;
  reads: SourceLoc[];
  writes: SourceLoc[];
  pouIds: string[];
  rungIds: string[];
}

export interface IRModule {
  irVersion: 1;
  compilerVersion: string;
  types: {
    structs: StructType[];
    arrays: ArrayType[];
    fbLayouts: FbTypeLayout[];
    enums: Array<{ id: string; name: string; members: Array<{ name: string; value: number }> }>;
  };
  pous: IRPou[];
  globals: VarDecl[];
  fbInstances: FbInstanceDecl[];
  tasks: TaskConfig[];
  memMap: MemoryMap;
  xref: CrossRefEntry[];
  /** 内容指纹：类型 + 指令 + 布局的稳定哈希 */
  fingerprint: string;
}

export interface TaskConfig {
  id: string;
  name: string;
  type: 'CYCLIC';
  intervalMs: number;
  /** 任务内的 POU 调用顺序（确定） */
  pouOrder: string[];
}

export interface CompileArtifact {
  ir: IRModule;
  diagnostics: Diagnostic[];
  stats: { instrCount: number; compileMs: number; memBytes: number };
}

export type Severity = 'error' | 'warning' | 'info';

export interface Diagnostic {
  code: string;             // E1001 / W2001 / R1003
  severity: Severity;
  message: string;          // 中文，见 §3.3
  loc?: SourceLoc;
  related?: SourceLoc[];
  fix?: { title: string; edits: Array<{ loc: SourceLoc; text: string }> };
}

/** 运行时状态（VM 持有，可快照） */
export interface VmState {
  mem: Uint8Array;
  temps: Int32Array;
  pc: { pouId: string; blockId: string; index: number };
  callStack: Array<{ pouId: string; returnLabel: number; frameBase: number }>;
  scanCount: number;
  virtualTimeMs: number;
  fault: RuntimeFault | null;
}

export interface RuntimeFault {
  code: string;             // R1001..R1xxx
  message: string;
  loc?: SourceLoc;
  atScan: number;
}
```

### 2.8 IR 指令编码

| 项 | 约定 |
| --- | --- |
| 编码 | 数值操作码，高字节为组，低字节为具体指令（`0x0101` = 第 1 组第 1 条） |
| 存储 | 调试态用 `Instr[]`（可读）；运行态用 4 条并行的 `Int32Array`（op / dst / a / b）加速解码 |
| 操作数 | 统一 32 bit 编码：高 4 bit 类型标签（const/slot/temp/bit/word/label），低 28 bit 值 |
| 类型 | 每条指令带一个 `TypeRef`；同型算术不做运行期分派（`ADD_I16` / `ADD_I32` / `ADD_R32` 在指令选择阶段特化） |
| 跳转 | 块内相对跳转（指令序号差），跨 POU 不允许；用户 `JMP` 只允许向前，循环的回边由 `LOOP_*` 自己持有 |
| 调用 | `CALL` 只带 `pouId` 索引与实参帧基址；不传符号名 |

#### 2.8.1 指令组总览

| 组 | 范围 | 内容 | 章节 |
| --- | --- | --- | --- |
| `0x01` | 位逻辑 | AND/OR/XOR/NOT、位读写、边沿、选择 | §5.2 |
| `0x02` | 定时器 | TON/TOF/TP、读 Q/ET | §5.3 |
| `0x03` | 计数器 | CTU/CTD/CTUD、读 CV/Q | §5.4 |
| `0x04` | 比较 | EQ/NE/LT/LE/GT/GE | §5.5 |
| `0x05` | 算术 | 四则、取模、取反、绝对值、类型转换 | §5.6 |
| `0x06` | 位运算 | 移位、按位逻辑、位测试/置位/清零 | §5.7 |
| `0x07` | 传送 | 单值、块传送、块填充 | §5.8 |
| `0x08` | 控制 | 跳转、调用、返回、循环 | §5.9 |
| `0x09` | PID | `PID_CALC`、复位 | §5.10 |
| `0x0A` | 运动（L2） | 虚拟轴状态机 | §5.11 |
| `0x0B` | 通讯（L2） | 内存邮箱 | §5.11 |

#### 2.8.2 编译示例（一个梯级 → IR）

源（LD 视图，规范地址显示为 IEC 约定）：

```
第 1 梯级：I0.0 常开  ──  I0.1 常闭  ──  ( Q0.0 )
第 2 梯级：I0.2 常开  ──  [ TON T0, PT = 3s ]  ──  ( Q0.1 )
```

编译产物（调试态文本形式，`t0` 是临时槽，`label` 用相对偏移）：

```
; POU: MAIN
block#0
  LOAD_BIT  dst=t0           bit=I.0          ; 常开触点直接取值
  LOAD_BIT  dst=t1           bit=I.1
  NOT       dst=t2           a=t1             ; 常闭 = NOT
  AND       dst=t3           a=t0 b=t2
  STORE_BIT bit=Q.0          a=t3
  ; ---- 第 2 梯级 ----
  LOAD_BIT  dst=t4           bit=I.2
  TON       inst=slot(T0,#0) IN=t4 PT=const(TIME,3000)
  TIMER_Q   dst=t5           inst=slot(T0,#0)
  STORE_BIT bit=Q.1          a=t5
  RET
```

要点：
- 同一个 `TON` 实例只被 `TON` 指令写一次，`TIMER_Q` 只读；因此"两个线圈抢一个定时器"在 IR 层不可能发生。
- `I/Q` 在产物里存为区码 + 位号，不存字符串；调试视图再格式化回 `I0.0`。
- `PT` 是 `TIME` 常量（毫秒），不是字符串 `T#3s`；字符串只存在于源码与展示层。

---

## 3. 编译流水线

### 3.1 总体流程

```
源（LD/FBD/ST）
  │ ① parse / build        → AST + 逻辑网络
  │ ② semantic             → 符号表、作用域、POU 解析
  │ ③ typecheck            → 类型化 AST（插入显式 CONV）
  │ ④ allocate             → 内存布局、FB 实例槽、临时帧
  │ ⑤ lower                → 三地址 IR
  │ ⑥ optimize             → 常量折叠、死代码、CSE
  │ ⑦ select               → 指令特化（位宽/类型）
  │ ⑧ emit                 → 指令表 + 内存映射表 + 交叉引用表
  ▼
CompileArtifact（可哈希、可缓存、可 diff）
```

**优化清单（v1 只做保守优化，全部可开关，且必须通过语义等价校验）：**

| 优化 | 规则 | 安全性约束 | 预期收益 |
| --- | --- | --- | --- |
| 常量折叠 | 两侧均为常量时直接求值 | 除零、溢出必须产生与运行期相同的故障码，或直接报编译错误 | 5%~15% |
| 常量条件裁剪 | `IF FALSE THEN ...` 整段删除 | 只删纯计算；含 `CALL`/`STORE` 的块保留 | 视代码 |
| 公共子表达式（CSE） | 同一表达式在同一基本块内只算一次 | 操作数在两次使用之间未被写 | 3%~10% |
| 死代码删除 | 无读者且无副作用的临时槽赋值 | 有副作用（位写、实例更新、调用）的指令一律保留 | 5% |
| 位区直读 | 单比特 `LOAD_BIT` 后立即 `AND` 且无其他读者时合并 | 仅当调试信息允许合并（保留 `loc` 映射） | 2%~5% |
| 空梯级消除 | 没有任何写入元件的梯级编译为空 | 保留 `SourceLoc` 以便梯形图仍能高亮该梯级 | 视代码 |
| 跳转串联 | 目标块只有一条 `JMP` 时直接指向最终目标 | 不跨越 `LOOP` 边界 | <2% |

**明确不做的优化**：跨 POU 内联、循环展开、指令重排（会改变扫描可见性）、删除"看起来无用"的定时器调用（有状态副作用）。

### 3.2 各阶段输入输出与失败模式

| 阶段 | 输入 | 输出 | 失败模式 | 错误码 |
| --- | --- | --- | --- | --- |
| ① 解析 | 项目 JSON / 编辑器结构 | AST、逻辑网络 | 非法元件组合、并联嵌套超限、缺线圈、地址格式错 | `E1001–E1010` |
| ② 语义 | AST | 符号表、POU 表、调用图 | 未定义变量、重名、未声明 POU、递归、调用深度超限 | `E2001–E2010` |
| ③ 类型 | 符号表 + AST | 类型化 AST（含 `CONV`） | 赋值/运算/比较/实参类型不匹配 | `E3001–E3010` |
| ④ 分配 | 类型化 AST + 类型布局 | 槽位表、`MemoryMap` | 区容量不足、实例超限、临时栈超限、指令数超限 | `E4001–E4010` |
| ⑤ lowering | 槽位表 + 类型化 AST | IR 块 | 不支持的构造（如嵌套并联转 IR 失败） | `E5001` |
| ⑥ 优化 | IR | IR'（语义等价） | 优化后校验失败（内部断言） | `E5002` |
| ⑦ 选择 | IR' | 特化指令 | 无匹配指令变体 | `E5003` |
| ⑧ 发射 | 特化指令 | 产物 + 指纹 | 序列化不稳定（哈希不一致） | `E5004` |

任一阶段出现 `error` 级诊断即**终止后续阶段**，返回已完成阶段的部分产物（仅供编辑器高亮），不产出可执行 IR。

### 3.3 错误模型

#### 3.3.1 诊断结构

除 §2.7 的 `Diagnostic` 外，约定：

- `loc` 必须能定位到 `pouId + rungId + elementId`（LD）或 `statementId`（ST）；无定位的诊断在 UI 里归入"工程级问题"。
- 每条诊断最多 1 个主定位 + 3 个关联定位。
- 有可行修复时必须给 `fix`，且修复走现有的 Diff 预览（约束 C-13），不得静默改写。

#### 3.3.2 错误码段

| 段 | 含义 | 示例 |
| --- | --- | --- |
| `E1xxx` | 语法/结构 | `E1001` 无法识别的元件组合；`E1002` 梯级缺少写入元件；`E1003` 地址格式错误；`E1004` 并联组嵌套超过 1 层；`E1005` 并联组内出现线圈 |
| `E2xxx` | 名称/作用域 | `E2001` 未定义变量；`E2002` 重复定义；`E2003` 未声明的 POU；`E2004` 递归调用；`E2005` 结构体无此字段；`E2006` 调用深度超限 |
| `E3xxx` | 类型 | `E3001` 赋值类型不匹配；`E3002` 运算类型不支持；`E3005` 禁止隐式降位；`E3006` 实参类型不匹配；`E3007` 函数缺少返回值；`E3010` 写入只读区（v3.x 数组实际使用 `E6023` / `E6026` / `E6028`） |
| `E4xxx` | 资源 | `E4001` 区容量不足；`E4002` FB 实例超限；`E4003` 临时栈超限；`E4004` 指令数超限；`E4005` 梯级/元件超限 |
| `E5xxx` | 内部 | `E5001` lowering 失败；`E5002` 优化校验失败；`E5003` 指令选择失败；`E5004` 产物不稳定 |
| `W2xxx` | 警告 | `W2001` 局部变量遮蔽全局；`W3001` 常量比较恒真/恒假；`W4001` 临时变量未初始化即读 |
| `R1xxx` | 运行期故障（非编译错误） | `R1001` 除零；`R1002` 整数溢出（v1 饱和）；`R1004` 看门狗超时；`R1005` 无效定时器 / 计数器预设（v3.x 数组越界为 `R3001`，钳制后继续执行） |

**v2 新增诊断码**（2026-12-19）：

| 码 | 级别 | 含义 |
| --- | --- | --- |
| `E2011` | error | 同一 `PID` 地址被多处 PID 实例绑定 |
| `E3017` / `E3018` / `E3019` | error | TOF / TP / TONR 预设时间越界 |
| `E3023` | error | TONR 复位输入非法（非 I/Q/M 位地址） |
| `E3024` | error | MOD 操作数含 REAL |
| `E3025` | error | 移位操作数含 REAL |
| `E3026` | error | 移位位数为非常量整数或不在 0–15 |
| `E3027` | error | CONV 目标类型不是 INT / DINT / REAL / WORD |
| `E3028` | error | PID 整定参数 / 采样时间 / 输出限幅非法 |
| `E3029` | error | PID 的 MV 不可写（如 IW）或自动位非法 |
| `W3013` | warning | REAL 与 INT 混用，运行期按 REAL 隐式提升 |
| `W3014` | warning | TONR 没有复位输入 |
| `W3016` | warning | REAL 结果写入整数目标（隐式截断） |
| `W3017` | warning | CONV 源与目标同族（等价 MOV） |
| `R1006` | run | CONV 越界，已钳制到目标类型边界 |

**v5 新增诊断码（功能块库，2026-12-19）**：

| 码 | 级别 | 含义 |
| --- | --- | --- |
| `E8001` | error | 引用库声明的 FB 在项目里找不到（定义被删） |
| `E8002` | error | 引用库声明的 UDT 在项目里找不到（定义被删） |
| `W8001` | warning | 库安装时依赖未就绪（`resolved: false`） |
| `W8002` | warning | 库记录的版本号不是 `X.Y.Z` |
| `W8003` | warning | 库内容指纹与安装时记录的 `hash` 不一致（定义被手工修改） |

（E7xxx / W7xxx 段已被 ST 前端占用，库诊断另开 E8xxx 段，避免"同一个码两种含义"。）

#### 3.3.3 中文提示规范

每条消息必须包含四要素：**位置 + 期望 + 实际 + 动作**。

```
✗ 地址错误
✓ 第 3 梯级第 2 个触点：定时器地址应为 T0 ~ T15，收到「T20」。请改为 T0 ~ T15 之间的地址。
```

禁止：「参数错误」「非法操作」「出错了」这类无信息文案。

### 3.4 可复现性要求

| 要求 | 实现方式 | 验证 |
| --- | --- | --- |
| 同一输入 ⇒ 同一产物 | 禁止在编译路径使用 `Date.now` / `Math.random` / 对象键顺序依赖 `Map` 插入顺序 | 连续编译两次，指纹相等 |
| 指纹稳定 | `fingerprint = fnv1a(canonicalJson(types, pous, memMap))`，键按字典序 | 单测 |
| 跨浏览器一致 | 不做依赖 `localeCompare` 的排序；数值计算避开 `toFixed` | Node 与浏览器各编译一次比对 |
| 缓存安全 | 缓存键 = `projectHash + compilerVersion`；编译器版本变化必失效 | 版本变更后强制重编译 |
| 审计可追溯 | 产物内嵌 `compilerVersion`，日志记录指纹 | 审计日志字段检查 |

### 3.5 产物格式

编译产物是一个 `CompileArtifact`，落 localStorage 时压缩为三段：

| 表 | 内容 | 用途 |
| --- | --- | --- |
| 指令表 | `IRPou[]`（含反向 `loc`） | 执行、单步、断点、反汇编 |
| 内存映射表 | `MemoryMap.symbols` | 变量表显示、强制、在线监视映射 |
| 交叉引用表 | `CrossRefEntry[]` | 交叉引用面板、程序比较、规则增强 |

调试态可导出可读 JSON，运行态转成扁平数组。二者必须能互相还原（`decode(encode(x)) === x`），并作为单元测试。

### 3.6 编译入口伪代码

```ts
export function compileProject(project: LadderProject, options: CompileOptions): CompileArtifact {
  const diags: Diagnostic[] = [];
  const ast = parseProject(project, diags);              // ①
  if (hasError(diags)) return emptyArtifact(diags);

  const scope = buildSymbolTable(ast, diags);            // ②
  if (hasError(diags)) return emptyArtifact(diags);

  const typed = typecheck(ast, scope, diags);            // ③
  if (hasError(diags)) return emptyArtifact(diags);

  const layout = allocate(typed, scope, options, diags); // ④
  if (hasError(diags)) return emptyArtifact(diags);

  let ir = lower(typed, layout);                         // ⑤
  ir = optimize(ir, options.optLevel);                   // ⑥
  verify(ir);                                            // 内部断言（开发期）
  ir = selectInstructions(ir);                           // ⑦

  return emit(ir, layout, scope, diags);                 // ⑧
}
```

---

## 4. 确定性扫描契约

### 4.1 扫描五阶段

| 阶段 | 动作 | 关键约束 |
| --- | --- | --- |
| ① 输入锁存 | 采样输入源（模拟面板 / 适配器缓存 / 脚本）写入 `I` 映像 | 扫描期内 `I` 只读；外部写请求进队列，下一扫描生效 |
| ② 程序执行 | 按任务配置顺序执行 POU，逐条指令执行 IR | 指令顺序 = 编译产物顺序，不允许并行 |
| ③ 输出锁存 | 把 `Q` 写映像整体提交为读映像，并推送给适配器 | 扫描期内对 `Q` 的写只改写映像 |
| ④ 诊断 | 看门狗、故障检查、故障注入钩子、trace 采样 | 不影响逻辑结果（除故障态） |
| ⑤ 计数 | `scanCount++`、`virtualTimeMs += Ts` | 时间是逻辑量，不是墙钟 |

### 4.2 区可见性矩阵（**核心契约**）

| 区 | 扫描内读到的值 | 扫描内写入 | 对其他 POU 何时可见 | 现状 |
| --- | --- | --- | --- | --- |
| `I` | 本扫描锁存值 | 禁止（`E3010`） | 全扫描一致 | 已实现（X 区） |
| `Q` | **上一扫描末**的输出映像 | 本扫描写映像 | 扫描末提交后才可见 | 已实现（Y 区双缓冲） |
| `M` | **本扫描当前值**（立即） | 立即生效 | 下一条指令即可见 | **已实现**（VM 单映像；旧解释路径的双缓冲仅保留作对拍基线） |
| `MW/IW/QW` | MW 单映像；QW 上一扫描末映像；IW 扫描头锁存 | MW / QW 可写；IW 写报 `E3014` | 下一条指令即可见 / QW 扫描末提交 | **已实现**（v1 独立字区，MW 32 / IW 8 / QW 8） |
| `T/C/PID` | 实例字段，由指令更新 | `TON/TOF/TP/TONR`、`CTU/CTD/CTUD`、`PID` | 调用之后立即可见 | **已实现**（VM 实例槽 + E2007 / E2010 / E2011 拦截重复绑定） |
| `R` | 当前值 | 立即 | 立即 | 未实现 |
| `L` | 每次 POU 调用清零 | 立即 | 仅本帧 | 帧临时槽已分配（`tempSlots`），跨 POU 清零待 P3 |

**M 区为什么要改成"立即读写"**：工业 PLC 的内部继电器是单映像，前一条指令写、后一条指令读必须看到新值。当前实现把 M 也做了双缓冲（`readInternal` / `writeInternal`），导致同一扫描内"先 SET M0、后读 M0"读到旧值，这与直觉和行业惯例都不一致。修改后：
- 教学点「同时按 X0/X1，Y0/Y1 同亮一拍」**不受影响**，因为它靠的是 Q 区双缓冲，不是 M。
- 需要跑 golden trace 对拍，确认现有模板没有依赖旧行为；若有差异，逐条列出并判定是"修 bug"还是"保留兼容"。
- `R` 区如果将来做保持型，也按立即读写。

**FB 状态可见性**：FB 实例（含 TON/CTU）是静态存储，规则同 `M`/`R`——调用返回后，其 `VAR_OUTPUT` 与内部 `VAR` 对后续指令立即可见；实例状态跨扫描保持，只有冷启动或显式复位指令才清零。因此"同一扫描内调用两次同一实例"是有明确定义的（后一次基于前一次的结果），编译器对此发 `W4002` 提示，而不是禁止。

### 4.3 时基与定时器语义

| 项 | 契约 |
| --- | --- |
| 逻辑时间 | 每个扫描固定 `Ts`（默认 100ms，可配 50–1000ms） |
| 墙钟关系 | 速度档位只改变扫描**间隔**，不改变 `Ts`；因此 1× 与 10× 的逻辑结果必须完全一致 |
| 定时器分辨率 | `Ts`；`PT` 不是 `Ts` 整数倍时向上取整到扫描边界 |
| TON | `IN=true` 时 `ET += Ts`，`ET>=PT` 时 `Q=true`；`IN=false` 立即清零 |
| TOF | 需要先出现 `IN=true` 才「武装」：`IN=true` 时 `Q=true`、`ET=0`；`IN` 由 true→false 后 `ET += Ts`，`ET>=PT` 时 `Q=false`；从未接过通的 TOF 不会凭空输出延时窗口 |
| TP | 上升沿启动固定脉宽：启动那一拍只置 `Q=true`、**不累加** `ET`，保证脉宽至少 `PT`；脉冲期间 `IN` 变化不影响，到时 `Q=false` |
| TONR | 保持型：`IN=true` 时累加，`IN=false` 保持 `ET` 不清零；复位输入 `RST=true` 时 `ET=0`、`Q=false`，复位优先于计时；到达 `PT` 后保持 `Q=true` |
| 定时器诊断 | 预设越界：TON `E3013`、TOF `E3017`、TP `E3018`、TONR `E3019`；复位输入非法 `E3023`（仅 TONR 有复位输入）；TONR 无复位 `W3014` |
| 预设变更 | 编译期常量 `PT` 变更即视为不同程序（不能热改）；运行期变量 `PT` 变更时复位 `ET`（需在 UI 说明） |
| 定时器实例 | 每个 `TON` 调用一个独立实例槽；同一实例在同一扫描被调用两次时按顺序执行（第二次基于第一次的结果），通常属于编程错误，编译器发 `W4002` |
| 计数器 | `CU` 上升沿 `CV++`（饱和到 `PV`），`Q = CV >= PV`；`R=true` 清零；`CV` 为 `DINT` |

### 4.4 执行顺序

```
for task of tasks:                       // v1 只有一个 MAIN
  if (task.interval % Ts != 0) → E4006
  if (scanCount % (task.interval / Ts) != 0) continue
  for pouId of task.pouOrder:            // 顺序固定，来自配置而非对象键
    execute(pouId)
```

- 同一任务内 POU 顺序由 `task.pouOrder` 数组决定，UI 可拖拽调整，改动会改变程序语义（需要提示）。
- FB 调用是深度优先、同步执行。
- v1 **不支持**中断任务、事件任务、多任务抢占；多周期任务在 v2 引入，仍然是单线程顺序执行（只是按间隔跳过）。

### 4.5 扫描超时与看门狗

纯前端没有硬件看门狗，定义**虚拟看门狗**，目的是防止死循环与病态程序：

| 阈值 | 默认值 | 触发后 |
| --- | --- | --- |
| 单扫描指令数 | 200,000 | `R1004`，进入 `FAULT`，所有 `Q` 清零 |
| 单扫描墙钟耗时（仅诊断） | 250 ms | 记录警告，不改变逻辑结果（避免因机器性能导致行为不一致） |
| 循环迭代上限 | 10,000 次/循环 | `R1004` |
| 调用深度 | 8 | 编译期 `E2006` |

关键设计：**逻辑行为只由指令数与循环上限决定，不由墙钟决定**。墙钟超时只写诊断日志，不改变输出，否则同一程序在不同机器上结果不同，确定性就破了。

### 4.6 单步语义

| 模式 | 粒度 | 语义 | 用途 |
| --- | --- | --- | --- |
| 扫描单步（已实现） | 一个完整扫描 | 执行 ①②③④⑤ 后暂停 | 教学演示 |
| POU 单步（计划） | 一个 POU 调用 | 执行完当前 POU 后暂停在下一个 POU 入口 | 调试 |
| 指令单步（计划） | 一条 IR 指令 | 执行一条后暂停，`pc` 前进 | 精确定位 |
| 断点（计划） | 指定 `rungId`/`elementId` | 该源码位置对应的第一条指令执行前暂停 | 教学排错 |

指令单步要求 VM 可暂停/恢复，因此 VM 状态必须是显式的（`VmState`），不能把中间值放在闭包或局部变量里。

### 4.7 确定性判据与验证方法

#### 4.7.1 判据（可写成测试断言）

定义：

```
H0 = fnv1a(artifactFingerprint ‖ canonicalJson(initialState))
H(n+1) = fnv1a(H(n) ‖ scanNo ‖ packBits(I) ‖ packBits(Q) ‖ packWords(M) ‖ packTimers(T,C) ‖ packCounters(C))
```

**通过条件**（全部满足）：

1. 同一 `artifactFingerprint`、同一初始状态、同一输入序列，连续运行两次，`H(n)` 序列逐项相等。
2. 不同速度档位（1×/10×）运行，`H(n)` 相等。
3. Node 环境与浏览器环境运行，`H(n)` 相等。
4. 新旧引擎影子对拍：同一项目、同一输入序列，逐扫描 `H(n)` 相等（迁移期强制）。

#### 4.7.2 测试方法

```
scripts/determinism-check.mjs
  ├─ 读取 fixtures/projects/*.json
  ├─ 对每个项目：compileProject → 断言 diagnostics 无 error
  ├─ 生成固定输入序列（种子固定，例如 1000 扫描的伪随机 X 序列）
  ├─ 运行 VM 1000 扫描，打印最终 H 与逐扫描 H 数组
  └─ 与 fixtures/traces/*.hash 比对，不一致则退出码 1
```

要点：
- 引擎与编译器必须是纯 TS、不 import React/DOM，才能在 Node 里跑。当前 `src/engine/**` 已满足这个约束，新增代码必须保持。
- 输入序列本身也要可复现：使用 `src/faults/rng.ts` 同款确定性 RNG，禁止 `Math.random`。
- 轨迹文件只存哈希数组（1000 × 8 字节），不存全量状态，体积可控。
- 该脚本纳入 `npm run qa`，成为阻断项。

#### 4.7.3 反例（必须能检出）

| 反例 | 检出方式 |
| --- | --- |
| 用 `performance.now()` 参与逻辑 | 人为插入后 `H(n)` 在两次运行中不同 |
| 定时器用墙钟累加 | 1× 与 10× 的 `H(n)` 不同 |
| `M` 区双缓冲 | 手写"先 SET M0 再读 M0"用例，输出不符合期望 |
| 依赖对象键顺序 | 两次编译指纹不同 |
| 浮点未按 float32 舍入 | 长链 REAL 累加在 Node/浏览器出现差异 |

---

## 5. 指令集清单（v1 + v2 已实现）

### 5.1 约定

- 优先级：**v1**（本方案第一批实现）、**v2**（后续）、**不做**（明确放弃）。
- 所有指令都是**确定性纯函数**：输出只依赖输入操作数与实例状态。
- 整数溢出策略：v1 采用**饱和**（`R1002` 记录一次，不中断扫描）；除零 → `R1001` 并令结果为 0。
- 每条指令都要有对应单测（边界值：0、±1、类型最大/最小值、除零、越界）。

#### 5.1.1 实现状态（2026-12-19，对照 `src/ir/opcodes.ts` / `src/engine/vm.ts`）

> 注意：「优先级 v1」是设计批次，不等同于「已实现」。下表是仓库当前真实状态。

| 组 | 操作码 | 状态 |
| --- | --- | --- |
| 位逻辑 `0x01` | `AND` `OR` `NOT` `LOAD_BIT` `STORE_BIT` `SET_BIT` `RST_BIT` | **已实现**（LD 触点 / 线圈） |
| 位逻辑 `0x01` | `XOR` `EDGE_R` `EDGE_F` `SEL` | 未实现（VM 抛错回退旧引擎） |
| 定时器 `0x02` | `TON` `TIMER_Q` `TIMER_ET` | **已实现** |
| 定时器 `0x02` | `TOF` `TP` `TONR` | **已实现（v2）**：T0–T15 复用实例槽；同 T 多实例仍报 E2007 |
| 计数器 `0x03` | `CTU` `CTD` `CTUD` `CNT_CV` `CNT_Q` | **已实现**（CTUD 为简化版，见 §5.4） |
| 比较 `0x04` | `EQ` `NE` `LT` `LE` `GT` `GE` | **已实现**；`IN_RANGE` 未实现 |
| 算术 `0x05` | `ADD` `SUB` `MUL` `DIV` | **已实现**（INT / DINT / REAL，溢出 `R1002`、除零 `R1001`） |
| 算术 `0x05` | `MOD` `NEG` `ABS` `CONV` | **已实现（v2）**：MOD 除零 `R1001`、CONV 越界钳制 `R1006` |
| 算术 `0x05` | `INC` `DEC` `MIN` `MAX` `LIMIT` `SQRT` 等 | 未实现 |
| 移位 `0x06` | `SHL` `SHR` `ROL` `ROR` | **已实现（v2，16 位字级）** |
| 移位 `0x06` | `BAND` `BOR` `BXOR` `BNOT` `BIT_TEST` `BIT_SET` `BIT_CLR` | 未实现（与现有元件模型冲突，见 §5.7） |
| 传送 `0x07` | `MOV` | **已实现**（字目标 + 母线使能）；`MOV_BLK` / `FILL_BLK` / `SWAP` / `XCHG` 未实现 |
| 控制 `0x08` | `JMP` `JMPC` `LABEL` | **已实现**（LD 并联组 / 条件求值）；`CALL` / `RET` / 循环 / `HALT` 未实现 |
| PID `0x09` | `PID`（`PID_CALC` 等价） | **已实现（v2）**：`PID0–PID7` 独立实例区，见 §5.10 |

未实现的操作码在 VM 中**保持抛错 + 回退旧引擎**，不会静默返回 0。

#### 5.1.2 产物的 UI 落地与版本比较（2026-12-19）

编译产物不再只服务 VM：`compileProject()` 的 `listing` / `crossRef` / `memoryMap` / `stats` / `fingerprint` 已接到「工程视图」（只读面板）：

| UI | 读取字段 | 说明 |
| --- | --- | --- |
| 指令表 | `listing.lines[]` | 地址 / 操作码 / 操作数 / 注释（追加 `renderAccess(access)` 区可见性）/ 来源梯级；支持搜索操作码·地址、区筛选、点击行跳到梯级并高亮、CSV 导出 |
| 交叉引用 | `crossRef[]` | `reads / writes / annotations` 每条带 `rungId + rungOrder + instrIndex + elementId`；点地址定位变量表、点梯级定位编辑器 |
| 内存映射 | `memoryMap.sections[]` / `tempSlots` / `totalBytes` | 区容量、已用、位区 / 字区、T/C 实例槽、临时槽与总字节；UI 只读，不参与分配 |
| 编译摘要 | `stats` / `fingerprint` / 缓存 `compileMs` | 指令条数、梯级数、是否成功、指纹前 8 位 |

**刷新策略**：`getCompileArtifact(project)` 与扫描共用「按项目引用」的编译缓存；面板只在打开时挂载，打开立即读缓存（启动 / 项目变更已按 300ms 防抖预热），编辑后 300ms 防抖重取。面板不订阅扫描 tick，自动验收 `QA-E7` 验证打开面板时扫描计数仍连续。

**版本比较**（`src/features/engineering/versionDiff.ts`）：快照保存 `rungs / variables / fingerprint` 到独立 localStorage key；比较先按 id、再按梯级序号 / 变量地址配对，输出梯级增删改、变量增删改、指令条数变化与指纹一致性；行级差异复用 `components/diff/lineDiff.ts`。这是 **UI 级（结构 + 行）diff**，不是 §7.5 规划的 IR 语义 diff——语义等价但重排仍会报告为改动，恢复入口必须二次确认。

### 5.2 位逻辑与边沿（组 `0x01`）

| 操作码 | 助记符 | 语义 | 操作数 | 类型 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| `0x0101` | `AND` | `dst = a & b` | dst,a,b | BOOL | v1 |
| `0x0102` | `OR` | `dst = a \| b` | dst,a,b | BOOL | v1 |
| `0x0103` | `XOR` | `dst = a ^ b` | dst,a,b | BOOL | v1 |
| `0x0104` | `NOT` | `dst = !a` | dst,a | BOOL | v1 |
| `0x0110` | `LOAD_BIT` | `dst = bit[addr]` | dst,bit | BOOL | v1 |
| `0x0111` | `STORE_BIT` | `bit[addr] = a` | bit,a | BOOL | v1 |
| `0x0112` | `SET_BIT` | 条件置位（`a=true` 时写 1） | bit,a | BOOL | v1 |
| `0x0113` | `RST_BIT` | 条件复位（`a=true` 时写 0） | bit,a | BOOL | v1 |
| `0x0120` | `EDGE_R` | 上升沿：`dst = a & !prev; prev = a` | dst,a,prevSlot | BOOL | v1 |
| `0x0121` | `EDGE_F` | 下降沿：`dst = !a & prev; prev = a` | dst,a,prevSlot | BOOL | v1 |
| `0x0122` | `ALT` | 单按钮交替（`a` 上升沿翻转 `dst`） | dst,a,prevSlot | BOOL | v2 |
| `0x0130` | `SEL` | `dst = cond ? a : b` | dst,cond,a,b | 任意 | v1 |

LD 视图映射：触点序列 → `LOAD_BIT` + `AND/OR/NOT`；线圈 → `STORE_BIT` / `SET_BIT` / `RST_BIT`。IL 只读视图反向映射回 `LD/AND/OR/OUT` 文本。

### 5.3 定时器（组 `0x02`）

| 操作码 | 助记符 | 语义 | 操作数 | 状态 |
| --- | --- | --- | --- | --- |
| `0x0201` | `TON` | 接通延时，写实例 `Q/ET` | inst, IN, PT | **已实现** |
| `0x0202` | `TOF` | 断开延时：先有 `IN` 上升沿，`IN` 断开后再保持 `PT` | inst, IN, PT | **已实现（v2）** |
| `0x0203` | `TP` | 脉冲定时：上升沿启动，脉宽至少 `PT` | inst, IN, PT | **已实现（v2）** |
| `0x0204` | `TONR` | 保持型接通延时（需复位） | inst, IN, PT, RST | **已实现（v2）** |
| `0x0210` | `TIMER_Q` | 读完成位 | dst, inst | **已实现** |
| `0x0211` | `TIMER_ET` | 读当前值 | dst, inst | **已实现** |

实例字段：`{ IN, PT, Q, ET, prevIN, mode, reset? }`。所有时间单位为 ms，整数。

**v2 定时器实现语义**（`src/engine/timers.ts`）：

- **TOF**：`IN=true` 时 `Q=true`、`ET=0`；`IN` 从 true→false 后开始累加，`ET>=PT` 时 `Q=false`。从未接通过（无上升沿）的 TOF 不会凭空输出一个延时窗口。
- **TP**：`IN` 上升沿启动脉冲，启动那一拍**只置 `Q=true`、不累加 `ET`**，保证脉宽至少 `PT`；脉冲期间 `IN` 再变化不影响，到时 `Q=false`。
- **TONR**：`IN=true` 累加，`IN=false` 保持 `ET`（断电保持）；`RST=true` 时清零且 `Q=false`，复位优先。到达 `PT` 后保持 `Q=true`。
- 三种新定时器的实例槽与 TON **完全复用**：状态按编译期分配的 `T0–T15` 实例槽存放，同一 `T` 被多处绑定仍报 `E2007`，运行期不会互相覆盖。
- 诊断：预设越界 `E3017`（TOF）/ `E3018`（TP）/ `E3019`（TONR）；复位输入非法 `E3023`；TONR 无复位 `W3014`。预设为 0 时沿用 `W3003`。

### 5.4 计数器（组 `0x03`）

| 操作码 | 助记符 | 语义 | 操作数 | 优先级 |
| --- | --- | --- | --- | --- |
| `0x0301` | `CTU` | 上升沿加计数，`CV >= PV` 时 `Q=1` | inst, CU, R, PV | **已实现** |
| `0x0302` | `CTD` | 下降沿减计数，`CV <= 0` 时 `Q=1` | inst, CD, R, PV | **已实现** |
| `0x0303` | `CTUD` | 双向计数 | inst, CU, CD, R | **已实现（简化）** |
| `0x0310` | `CNT_CV` | 读当前值 | dst, inst | **已实现** |
| `0x0311` | `CNT_Q` | 读完成位 | dst, inst | **已实现** |

`CV` 为 `DINT`，饱和到 `[0, PV]`（CTU）/ `[0, PV]`（CTD 从 PV 递减）。

**v1 实现语义**（`src/engine/counters.ts`）：

- `CTU`：`CU` 上升沿 `CV+1`（饱和到 PV），`Q = CV >= PV`；`R=1` 时 `CV=0`、`Q=0`，复位优先于计数。
- `CTD`：`CD` 上升沿 `CV-1`（下限 0），`Q = CV <= 0`；`R=1` 时 `CV=PV`、`Q=0`。
- `CTUD`：v1 梯形图只有一个计数输入，`CU=母线`、`CD=0`、`R=复位输入`，`PV` 取实例初值（只支持常数）；完整双输入 CTUD 留给 v2。
- 预设值范围 `0 ~ 32767`（`E3016` 编译期拦截）；运行期字地址预设越界报 `R1005` 并按边界钳制。
- 同一 `C` 地址被多处计数器指令绑定报 `E2010`，运行期不会互相覆盖。

### 5.5 比较（组 `0x04`）

| 操作码 | 助记符 | 语义 | 优先级 |
| --- | --- | --- | --- |
| `0x0401` | `EQ` | `a == b` | v1 |
| `0x0402` | `NE` | `a != b` | v1 |
| `0x0403` | `LT` | `a < b` | v1 |
| `0x0404` | `LE` | `a <= b` | v1 |
| `0x0405` | `GT` | `a > b` | v1 |
| `0x0406` | `GE` | `a >= b` | v1 |
| `0x0407` | `IN_RANGE` | `min <= a <= max` | v2 |

比较前按 §2.2.3 提升到公共类型；`REAL` 比较禁止直接用 `==`（编译器发 `W3002`，建议用区间）。

### 5.6 算术与类型转换（组 `0x05`）

| 操作码 | 助记符 | 语义 | 类型 | 状态 |
| --- | --- | --- | --- | --- |
| `0x0501` | `ADD` | `dst = a + b` | INT/DINT/REAL | **已实现** |
| `0x0502` | `SUB` | `dst = a - b` | 同上 | **已实现** |
| `0x0503` | `MUL` | `dst = a * b` | 同上 | **已实现** |
| `0x0504` | `DIV` | `dst = a / b`（除零→`R1001`） | 同上 | **已实现** |
| `0x0505` | `MOD` | `dst = a % b`（除数为 0 → `R1001`，结果为 0） | INT/DINT | **已实现（v2）** |
| `0x0506` | `NEG` | `dst = -a` | 有符号 | **已实现（v2）** |
| `0x0507` | `ABS` | `dst = \|a\|` | 有符号 | **已实现（v2）** |
| `0x0508` | `INC` / `DEC` | `dst = a ± 1` | 整数 | 未实现 |
| `0x0510` | `CONV` | 显式类型转换（INT ↔ DINT ↔ REAL，越界钳制） | 任意 | **已实现（v2）** |
| `0x0511` | `MIN` / `MAX` | 二选一 | 数值 | 未实现 |
| `0x0512` | `LIMIT` | 限幅 | 数值 | 未实现 |
| `0x0520` | `SQRT` / `SIN` / `COS` / `LN` / `EXP` | 实数函数 | REAL | 未实现 |
| `0x0530` | `RAND` | — | — | **不做**（破坏确定性） |

**v2 实现语义**（`src/engine/wordMath.ts`）：

- `MOD`：整数取余，符号跟随被除数（JS `%`）；除数为 0 时报运行诊断 `R1001` 并令结果为 0；操作数含 REAL 报 `E3024`（先 `CONV` 取整）。
- `NEG` / `ABS`：一元运算，`dst := -a` / `dst := |a|`；结果按目标类型钳制（`R1002`）。
- `CONV`：`INT → DINT → REAL` 双向转换；`REAL → INT` 四舍五入（`Math.round`），`DINT → INT` / `REAL → INT` 超出目标范围时**钳制到边界并报 `R1006`**；目标类型不是 `INT / DINT / REAL / WORD` 报 `E3027`；源与目标同族只给提示 `W3017`（等价 MOV）。
- **REAL / INT 混用规则**：二元运算混用 REAL 与 INT 时按 REAL 隐式提升并给 `W3013`；结果为 REAL 却写入整数目标时给 `W3016`（运行期截断小数）。需要精确整数语义时必须先用 `CONV` 统一类型，编译器不会静默替用户选择。

### 5.7 移位与位操作（组 `0x06`）

| 操作码 | 助记符 | 语义 | 类型 | 状态 |
| --- | --- | --- | --- | --- |
| `0x0601` | `SHL` | 左移，移出位丢弃，补 0 | 16 位字 | **已实现（v2）** |
| `0x0602` | `SHR` | 右移，逻辑右移 | 同上 | **已实现（v2）** |
| `0x0603` | `ROL` / `ROR` | 循环移位 | 同上 | **已实现（v2）** |
| `0x0610` | `BAND` / `BOR` / `BXOR` / `BNOT` | 按位逻辑 | 同上 | 未实现 |
| `0x0620` | `BIT_TEST` | 取第 n 位到 BOOL | WORD | 未实现（见下） |
| `0x0621` | `BIT_SET` / `BIT_CLR` | 置/清第 n 位 | WORD | 未实现（见下） |

**v2 实现语义**（`src/engine/wordMath.ts`）：

- 全部按 **16 位无符号字**运算：`SHL` / `SHR` 移出位丢弃、补 0；`ROL` / `ROR` 为 16 位循环移位；结果再按目标类型（INT / DINT / WORD）解释与钳制。
- 移位位数 0–15；编译期常量位数越界报 `E3026`，操作数含 REAL 报 `E3025`。位数 ≥ 16 不取模（避免歧义），由诊断拦下。
- **字级位测试 / 置位（`BIT_TEST` / `BIT_SET` / `BIT_CLR`）本轮跳过**：现有元件模型只有「触点 + 线圈 + 功能块」三类，位元件直接绑定 `X/Y/M` 位地址，没有「字号 + 位号」的操作数形态；要支持就得引入新的操作数类型（如 `MW2.3`）并改造地址解析、检查器与规则，属于元件模型变更而非补一条指令。因此本轮只做字级移位，位操作保留在未实现清单，VM 遇到这些操作码保持抛错回退。

### 5.8 数据传送与块操作（组 `0x07`）

| 操作码 | 助记符 | 语义 | 优先级 |
| --- | --- | --- | --- |
| `0x0701` | `MOV` | 单值传送（含类型检查） | v1 |
| `0x0702` | `MOV_BLK` | 块传送 `n` 个元素 | v1 |
| `0x0703` | `FILL_BLK` | 块填充 | v1 |
| `0x0704` | `SWAP` | 字节序交换 | v2 |
| `0x0705` | `XCHG` | 交换两个变量 | v2 |

块操作必须做重叠检查（源/目标区间重叠时按快照语义执行，编译器在可能重叠时插入临时缓冲）。

### 5.9 程序控制（组 `0x08`）

| 操作码 | 助记符 | 语义 | 约束 | 优先级 |
| --- | --- | --- | --- | --- |
| `0x0801` | `JMP` | 无条件跳转 | 仅同 POU 同块；不得跳入循环 | v1 |
| `0x0802` | `JMPC` | 条件跳转 | 同上 | v1 |
| `0x0804` | `CALL` | 调用 FB/FUNCTION | 深度 ≤ 8，禁止递归 | v1 |
| `0x0805` | `RET` | 返回 | 仅 FUNCTION/FB | v1 |
| `0x0810` | `LOOP_BEGIN` | 循环开始（含计数上限） | 上限 10,000；禁止嵌套 > 4 | v2 |
| `0x0811` | `LOOP_END` | 循环结束 | — | v2 |
| `0x0820` | `HALT` | 主动停机 | 仅调试构建 | 不做 |

约束原因：任意跳转是"看起来像但不可信"的典型——它让交叉引用、死代码分析、单步语义全部失效。v1 只允许**向前**跳转且不跨越循环边界，编译器静态校验。

### 5.10 PID 功能块（`0x09`）

PID 作为内建 FB 类型，不是单条指令；VM 中由 `PID` 操作码执行（`src/engine/pid.ts` 的 `stepPid`）。**已实现（v2）**。

**实例与地址**：`PID0 … PID7` 共 8 个实例，独立实例区（每实例 32 字节：整定参数 + 积分/微分状态 + 采样累加器），不复用 M/T/C 槽。同一 `PID` 地址被多处绑定报 `E2011`，运行期不会互相覆盖。

**参数**（`PidSpec`，属性面板可编辑）：

| 参数 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `Kp` / `Ki` / `Kd` | REAL | 1.0 / 0.1 / 0 | 比例增益 / 积分增益（1/s）/ 微分增益（s）；必须有限且非负 |
| `sampleMs` | INT | 200 | 采样时间（ms），与扫描步长解耦；10 ~ 60000 |
| `outMin` / `outMax` | REAL | 0 / 100 | 输出限幅，要求 `outMin < outMax` |
| `pv` / `sp` | 字操作数 | `IW0` / `MW0` | 过程量 / 设定值，可为字地址或常数 |
| `mv` | 字操作数 | `QW0` | 输出，必须是**可写**的 `QW` / `MW`（写 `IW` 报错） |
| `autoInput` | 位地址 | 空 | 自动/手动切换位（`I/Q/M`），空 = 始终自动 |
| `manual` | 字操作数 | `0` | 手动模式输出值（常数或字地址），按 `[outMin, outMax]` 钳制 |

**算法**（位置式 + 条件积分抗饱和 + 采样累加，与 `src/engine/pid.ts` 一致）：

```
acc += Ts                                  // 只有 acc >= sampleMs 才更新一次输出
e    = SP - PV
P    = Kp * e
D    = initialized ? Kd * (e - e_prev) / dt : 0
I'   = I + Ki * e * dt
raw  = P + I' + D
if (raw > outMax && e > 0) || (raw < outMin && e < 0):
    I = I                                   // 条件积分：饱和时冻结，防止 windup
else:
    I = I'
MV   = clamp(P + I + D, outMin, outMax)
// 手动分支（autoInput = 0）：
MV   = clamp(manual, outMin, outMax)
I    = MV - P                               // 无扰切换：切回自动时输出从手动值附近继续
acc  = 0
```

- **抗积分饱和**按文档 §5.10 的**条件积分法**：只有未饱和（或误差方向会让输出离开饱和区）才接受本次积分增量。
- **手动 → 自动无扰切换**：手动期间把积分反算成 `MV - P`，切回自动的首拍不会跳变。
- **采样时间**：`sampleMs` 与扫描步长解耦，1× / 10× 速度下整定结果一致；未到采样时间保持上一输出。
- 确定性：只用四则运算，无随机、无墙钟；`REAL` 按 JS `number` 计算，不引入平台差异。
- 诊断：参数越界 / 采样时间越界 / 限幅非法 `E3028`；MV 不可写或自动位非法 `E3029`；同址多实例 `E2011`。规则层另有 `pid-output-mapping` 检查「输出未映射 / 越界」。

**被控对象（仅演示）**：`src/engine/plantModels.ts` 的 `thermal` 场景是一阶热模型——加热功率 `QW0`（0–100%）以增益 `THERMAL_GAIN=3.0` 升温、按 `THERMAL_LOSS=0.05` 向环境（`THERMAL_AMBIENT=25℃`）散热，温度写回 `IW0` 作为 PID 的 PV。模型只用于观察收敛与限幅，不追求物理精度。

### 5.11 数组 / UDT 间接访问（v3.x 新增，组 `0x0A`）

| 助记符 | Opcode | 操作数 | 语义 |
| --- | --- | --- | --- |
| `INDEX_ADDR` | `0x0144` | dst, index | `dst ← base + (clamp(index) − lower) × stride + offset`；参数 `space=local\|word`、`base`、`lower`、`upper`、`stride`、`offset`、`variable`；越界钳制并产生 `R3001` |
| `LOAD_IDX` | `0x0A02` | dst, addr | `dst ← fields[frameBase + addr]`（`space=local`）或 `words[area][addr]`（`space=word`） |
| `STORE_IDX` | `0x0A03` | addr, value | 与 `LOAD_IDX` 对称写入；可选 `c` 作为使能 |

约定：

- 常量下标不会生成上述指令（直接折算成 `local/frame/word/bit` 操作数）。
- `INDEX_ADDR` 的结果是**字段下标 / 字下标**，不是字节地址；实例区字段固定 16 B，因此 `byteOffset = 字段下标 × 16`。
- `R3001` 是运行诊断，不改变扫描状态机：钳制后继续执行，输出不会被清零。
- 指令表 / 交叉引用把 `INDEX_ADDR` 标注为「数组下标 `变量名[表达式]`」，`LOAD_IDX/STORE_IDX` 标注读写来源；`MemSymbol` 提供元素数量、步长、字节数。

### 5.12 运动控制与通讯指令的处理原则

| 组 | 指令 | 判定 | 实现方式 |
| --- | --- | --- | --- |
| 运动 | `MC_POWER` / `MC_RESET` / `MC_MOVE_VELOCITY` / `MC_MOVE_ABSOLUTE` / `MC_STOP` / `MC_HOME` | **L2 接口 + 模拟** | 虚拟轴对象（位置/速度/状态机），按扫描周期积分位置；不输出真实脉冲 |
| 通讯 | `COMM_OPEN` / `COMM_SEND` / `COMM_RECV` / `COMM_STATUS` | **L2 接口 + 模拟** | 内存邮箱（发送缓冲/接收缓冲），对端是模拟器或网关；不做任何现场总线协议 |
| 厂商专用 | `S7_*` / `MC_*`（三菱）/ `CJ_*`（欧姆龙） | **不做** | 不提供入口 |

运动模拟的诚实边界：位置积分是"理想伺服"，没有加减速曲线约束、没有跟随误差、没有限位硬停。UI 必须标「虚拟轴（理想模型）」。

### 5.13 明确不做

| 项 | 理由 |
| --- | --- |
| 字符串 / 字符数组处理 | 教学场景无需求，内存管理复杂度高 |
| 指针 / 引用 / 动态内存 | 破坏确定性，且难以做边界检查 |
| `RAND` / 时间戳指令 | 破坏确定性契约 |
| 浮点 `LREAL` 与超越函数全量 | 收益低，先做 `REAL` 四则 |
| 中断 / 事件任务 / 多任务抢占 | 纯前端单线程，做了也不可信 |
| 在线修改（RUN 中改程序） | 需要双缓冲程序区与状态迁移，v1 不做；RUN 中禁止结构编辑（现状已如此） |
| 真实运动插补 / 电子凸轮 | 需要真实运动控制器 |

---

## 6. 语言视图

### 6.1 共用一个项目模型（同一份 IR 源）

v5 的落地方式比早期方案更克制：**没有引入第二套 LogicNode 树**，四个语言视图都直接读写同一份
`LadderProject`（`Pou.rungs` / `Pou.variables` / `project.types`）：

```
                 ┌────────────► LD 视图（可编辑）
LadderProject ───┤             FBD 视图（自动布局 + 有限编辑）
(Pou.rungs)      ├────────────► ST 视图（可编辑，独立前端）
                 └────────────► 编译器 ──► 指令表 ──► IL 视图（只读）
```

关键结论：

- **FBD 不是独立模型**：它把 `Pou.rungs` 里的元件序列（含 `parallelGroup` / `parallelBranch`）
  折算成"串联-并联树"再画成块图；块上带 `elementId`，点击即定位到 LD 的同一元件。
- 编辑只有两条写路径：`element/update`（改 FB 引脚）与 `element/delete`（删块，带确认）。
  两者都是现有 projectStore action，所以 LD / FBD 不可能不一致。
- **IL 不是第四个模型，也不是反编译器**：它是 `compileProject()` 产出的指令表逐行映射成 IEC 风格文本，
  1 条 IR 指令 = 1 行 IL（含标签行），只读。
- ST 体 POU 的 LD / FBD 视图显示的是"保留的梯形图体（不参与编译）"，并明确提示：ST 才是编译源。

### 6.2 LD 视图改造点（v5 已落地）

| 位置 | 改动 |
| --- | --- |
| `src/features/ladder/LadderEditorPanel.tsx` | 语言页签扩为 6 个：梯形图 / ST / FBD / IL / SFC（禁用）/ 局部变量；FBD、IL 按需加载（`React.lazy`），不占首屏预算 |
| `src/features/ladder/ladder.css` | 页签行 `flex: 0 0 auto; min-height: 44px; overflow-x: auto`（6 个页签在 375px 下横向滚动，不产生页面横向溢出） |
| 选中态 | FBD 点击块 → 复用面板内的 `selectedElementId` + `project/selectRung`，与 LD 共用同一份选中态；「在梯形图中定位」切回梯形图页签并滚动到梯级 |

### 6.3 FBD 视图（v5：自动布局 + 有限编辑）

实现：`src/features/fbd/layout.ts`（纯函数，无 React / 无 DOM）、`FbdCanvas.tsx`（画布）、`FbdView.tsx`（工具条 + 检查器）。

**元件 → 块的映射**

| LD 结构 | FBD 表现 | 算子角标 |
| --- | --- | --- |
| 常开触点 `NO` | 取位块，输入来自左侧母线 | `AND` |
| 常闭触点 `NC` | 取位块 + 反相标记 | `NOT` |
| 比较触点 `CMP` | 取位块，块内显示 `MW0 >= 10` | `CMP` |
| 串联 | 水平母线依次穿过各块（串联语义由连线承担，不再画独立 AND 块） | — |
| 并联组（`parallelGroup`） | 公共 x 处垂直分叉 → 各支路横向展开 → 汇入多输入 OR 块；支路内多个触点是"支路内串联" | `OR` |
| 线圈 / SET / RESET / 定时器 / 计数器 / PID / 运算 / 互锁 | 汇点块（`EN` 输入），母线末端直接串上，中途则从母线垂直下引 | `OUT` / `S` / `R` / `TON` / `CTU` / `ADD` / `互锁` |
| `CALL`（FB 调用） | 带引脚名的方框：标题 `FB类型 · 实例名`，左侧输入引脚（含 `EN`）、右侧输出引脚，引脚值取自 `CallSpec` | `CAL` |

**布局算法（串联-并联树，保证不交叉）**

1. 把梯级元件切成节点：触点块 / 并联组（按 `parallelGroup` 连续段切分，支路内按 `parallelBranch` 分组）/ 输出汇点。
2. `layoutSeries(items, startX, busY)` 递归：
   - 触点：块放在 `[x, x+118]`，`y` 以母线为中心，块后 `x += 118 + 14`；
   - 并联：`span = (支路数-1) × 74`，在 `x` 处画垂直分叉，各支路在自己的 `y` 上横向展开（递归），
     再在 `max(支路右端) + 14` 处放 OR 块（高 `span + 52`），汇合线水平进入 OR 输入端口；
   - 输出：母线末端直接串上（汇点），中途则记录 tap，等整条母线算完再在下方逐行排布并用 L 形下引线连接。
3. 所有梯级自上而下堆叠；若某梯级的 OR 块向上超过标题行，整体下移（`shiftY`），保证标题永不被块遮挡。
4. 列宽固定（118 / 208），同级块对齐；块矩形互不重叠（`scripts/shots-multilang.mjs` 与 Node 断言都检查重叠数为 0）。

**能编辑什么、不能编辑什么（第一版边界）**

| 能力 | 状态 |
| --- | --- |
| 点击块高亮 + 检查器显示来源梯级 / 元件 | 已实现 |
| 「在梯形图中定位」（切回 LD 并滚到梯级、选中元件） | 已实现 |
| 滚轮以光标为中心缩放（0.2×–2.4×）/ 拖拽平移 / ＋ － 100% 适应 / 手机端查看 | 已实现 |
| 修改 FB 调用块的引脚绑定 | 已实现（写回 `element/update` 的 `call`，LD 面板同步显示） |
| 删除单个块（二次确认） | 已实现（`element/delete`，运行中禁用） |
| **自由拉线重连 / 拖拽改拓扑 / 新增块** | **未实现**，界面上直接写明，画布不提供端口拖拽 |
| 并联组嵌套 | 数据模型允许、UI 不产生；若出现则按扁平布局并给出警告 |
| 并联支路内的输出元件 | 按串联块绘制并给出警告（提示以 LD 为准） |

统计口径（界面与测试都用同一套）：`元件块数 == LD 元件数`，`块总数 = 元件块 + OR 汇合块`；
电机模板 10 梯级为 29 元件块 + 3 OR = 32 块。

### 6.4 ST 视图（v3.x 已实现）

| 项 | 现状 |
| --- | --- |
| 前端 | `src/st/lexer.ts`（含 `(* *)` 嵌套注释 / `//` / `T#2s` 时间字面量）、`parser.ts`（递归下降，中文语法错误带 1 起始行列）、`ast.ts`、`analyze.ts`（符号 / 类型 / 地址引用登记）、`lower.ts`（降为现有 IR） |
| POU 体 | `Pou.bodyKind: 'ld' \| 'st'` + `Pou.stCode`；同一 POU 保留两种体，切换不丢代码 |
| 支持的语句 | 赋值、`IF/ELSIF/ELSE`、`CASE`（单值 / 列表 / `a..b` / `ELSE`）、`FOR`（编译期常量边界，≤10000 次）、`WHILE`（运行期 10000 次上限保护）、`RETURN` / `EXIT`、FB 实例调用（命名引脚 / 按类型调用）、FUNCTION 调用与返回值（含 `FB.Func(...)` 命名空间形式） |
| 支持的表达式 | `+ - * / MOD`、`= <> < > <= >=`、`AND OR XOR NOT`、括号与优先级、BOOL/INT/DINT/REAL/TIME 字面量 |
| 类型规则 | INT/DINT/REAL/WORD/BOOL/TIME；数值提升 `W7001`；收窄 / BOOL / TIME 混用必须显式 `CONV(...)`，否则 `E7005` |
| 控制流 lowering | IF/CASE/FOR/WHILE 全部生成带标签的 `JMP/JMPC`；FOR 迭代次数编译期校验；WHILE 超限复用 `DIV` 除零诊断触发一次 `R1001` 后退出；FUNCTION 在调用点内联，不新增 VM 调用帧 |
| 诊断 | `E7001–E7013` / `W7001–W7004`（附录 A.2）；语义错误复用 `E6018/E6014/E6016/E6010/E3010/E3014/E6001` |
| 不支持 | 多维数组 / 指针 / 字符串 / SFC / POU 体内变量声明；数组下标、UDT 字段、`TYPE` 已在 POU 变量区支持，多维等写法给出 `E7003` / `E6028` 明确提示 |
| UI | ST 页签（行号、错误行 / 警告行高亮、诊断列表点击跳行）；LD POU 显示自动生成预览，一键「转为 ST 体」走 Diff 确认；手机端 390×844 无横向溢出、控件 ≥44px |
| 等价性 | `FB_Conveyor`（ST）与 `FB_Conveyor_LD`（LD）同接口同扫描顺序，`node scripts/st-equivalence.mjs` 对拍 31 个扫描 0 差异；ST 29 条指令 / LD 27 条指令 |

ST 生成的正确性要求仍是：**反生成的 ST 再编译回去，必须保持语义一致**；本阶段的 LD→ST 单向转换只用于预览与人工确认，不承诺复杂梯级的逐指纹往返。

### 6.5 SFC 取舍（v5：未实现，不做占位图）

用户能在语言切换里看到 **SFC（未实现）** 页签，但它是 `disabled` 的，`title`/`aria-label` 写明
「SFC 未实现，不做占位图（本版本不提供顺序功能图）」。

为什么不做：

1. SFC 的语义核心是"步骤激活集合 + 转换扫描 + 动作限定符（N/S/R/L/D/P）"，与现有确定性扫描契约耦合深，
   做全了要引入第二套调度器（步骤表、并发步、转换优先级），不是"多一个渲染器"的量级。
2. 只画个图不做语义，就是**假功能**：能看不能用，还会让人误以为项目支持 SFC。
3. 单序列子集虽然可以降级成"状态机 + 布尔逻辑"，但一旦上线就会被要求并行分支 / 选择分支 / 跳转，
   与本版本"语言视图 + 库管理"的目标冲突。

所以这一版的选择是：**明确禁用 + 写明原因**，而不是放一张静态占位图。

### 6.6 IL 视图（v5：只读，指令表语言化）

实现：`src/features/il/ilMap.ts`（纯映射，可在 Node 里对拍）、`ilText.ts`（接编译产物）、`IlView.tsx`（渲染 / 复制 / 导出）。

**映射规则（1 条 IR 指令 = 1 行 IL）**

| IR 助记符 | IL | 说明 |
| --- | --- | --- |
| `LOAD_BIT` / `LOAD_LOCAL` | `LD` | 结果写入临时槽（dst） |
| `STORE_BIT` / `STORE_LOCAL` | `OUT` | 位 / 局部变量写回 |
| `SET_BIT` / `RST_BIT`（含 LOCAL） | `S` / `R` | 置位 / 复位 |
| `AND` / `OR` / `NOT` / `XOR` | 同名 | 三地址形式 `dst, a, b` |
| `TIMER_Q` / `TIMER_ET` | `LD <inst>.Q` / `.ET` | 读定时器成员时补后缀 |
| `CNT_Q` / `CNT_CV` | `LD <inst>.Q` / `.CV` | 读计数器成员时补后缀 |
| `CALL` | `CAL <fbType>, <instance>` | 从源元件取类型 / 实例名（比按 IR 位置猜更准确），引脚在行尾注释 |
| `JMP` / `JMPC` | 同名 | 并联组短路用到的 IR 级跳转，标签写成 `L1:` |
| `MOV` | `MOVE` | 其余算术 / 比较 / 定时器指令保持 IR 原名（`ADD` / `EQ` / `TON` / `PID` …） |
| `EDGE_R` / `EDGE_F` | `R_TRIG` / `F_TRIG` | 边沿检测 |
| 未列出的助记符 | 原名 | 不做"看起来像 IEC"的猜测式翻译 |

**为什么是"三地址 IL"而不是栈式 IL**

现有 IR 是三地址（每条指令自带 dst / a / b），要变成标准栈式 IL（`LD` / `AND` 隐含累加器）需要重写数据流，
并且要证明"IL 再编译回去"等价。第一版明确不做：**没有 IL 反向编译**，所以操作数按 IR 顺序原样列出，
`t0 / t1 …` 就是编译器临时槽，可逐行与工程视图的指令表对照。

**界面与验收**

- 顶部黄条写明「只读，编辑请用 LD 或 ST」，没有输入框、没有"应用"按钮；
- 行数对齐：`data-il-count`（IL 行数，含标签）== `data-il-listing`（该 POU 在指令表里的行数），
  Node 断言与浏览器实测都校验；
- 复制到剪贴板 + 导出 `.il`（`<项目名>-<POU>.il`，`text/plain`）；
- 编译失败时不显示半截文本，而是列出错误码与原因。

### 6.7 语言视图矩阵

| 语言 | 视图 | 可编辑 | 编辑落点 | 说明 |
| --- | --- | --- | --- | --- |
| LD（梯形图） | 主视图 | 是 | 全部结构编辑（梯级 / 元件 / 并联 / 互锁） | 运行时结构锁定 |
| ST | 页签 | 是 | `Pou.bodyKind='st'` + `stCode` | 子集前端，编译为同一 IR |
| FBD | 页签 | **有限** | FB 引脚绑定、删除单块 | 自动布局只读渲染；自由布线未实现 |
| IL | 页签 | **否（只读）** | — | 指令表逐行映射，不做反向编译 |
| SFC | 页签（禁用） | 否 | — | **未实现，不做占位图** |
| 局部变量 | 页签 | 是 | `Pou.variables` | 与 FB 引脚 / 数组 / UDT 共用 |

### 6.8 编辑器改造点汇总

| 文件/目录 | 类型 | 说明 |
| --- | --- | --- |
| `src/features/fbd/**` | 新增 | `layout.ts` 纯布局 + `FbdCanvas.tsx` 平移缩放 + `FbdView.tsx` 检查器（有限编辑） |
| `src/features/il/**` | 新增 | `ilMap.ts` 映射 + `ilText.ts` 编译产物接入 + `IlView.tsx` 只读渲染 / 复制 / 导出 |
| `src/features/library/**` | 新增 | 库管理面板（导出 / 导入 / 冲突三选 / 删除 / 引用） |
| `src/library/**` | 新增 | 库文件哈希、构建、解析、安装、目录（localStorage）、编译诊断 |
| `src/features/ladder/LadderEditorPanel.tsx` | 改造 | 6 个语言页签；FBD / IL 懒加载；FBD↔LD 共享选中态 |
| `src/compiler/index.ts` | 改造 | 类型检查前先跑库诊断（E7010 / E7011 / W7010–W7012） |
| `src/types/project.ts` / `utils/validate.ts` / `project/schema.ts` | 改造 | `libraries: ProjectLibraryRef[]` 落盘与回读 |

---

## 7. 工程化

### 7.1 多 POU 组织与任务

数据模型（v4）：

```ts
export interface EngineeringProject {
  schemaVersion: 4;
  id: string;
  name: string;
  pous: Pou[];
  globals: VarDecl[];
  types: { structs: StructType[]; arrays: ArrayType[]; enums: EnumType[] };
  tasks: TaskConfig[];          // v1 只有 MAIN
  libraries: LibraryRef[];
  /** 固定为 false：本工具不承担任何功能安全责任，导出文件必须携带 */
  safetyRelated: false;
  meta: ProjectMeta;
}
```

任务：
- v1：一个 `MAIN` 周期任务，`intervalMs` 必须等于 `Ts` 的整数倍。
- v2：允许多个周期任务（按 `intervalMs / Ts` 计数跳过），仍单线程顺序执行。
- 任务内的 POU 顺序可配置，UI 需提示"调整顺序会改变程序语义"。
- 没有 POU 被任何任务引用 → `W2002` 警告（否则用户以为在运行）。

### 7.2 库与版本（v5 已实现）

库 = **一份可读 JSON**，装 `FUNCTION_BLOCK`（梯形图体或 ST 体）+ UDT 定义 + 语义化版本 + 内容指纹 + 依赖声明。
实现在 `src/library/`（纯逻辑）与 `src/features/library/`（面板），不联网、不解析第三方包格式。

**库文件格式（`formatVersion: 1`）**

```json
{
  "kind": "laddermind-library",
  "formatVersion": 1,
  "name": "motor-lib",
  "version": "1.0.0",
  "description": "电机正反转功能块",
  "createdAt": "2026-12-19T02:00:00.000Z",
  "dependencies": [{ "name": "base-lib", "version": "1.0.0" }],
  "fbTypes": [
    {
      "name": "FB_MotorRev",
      "comment": "正反转控制",
      "bodyKind": "ld",
      "variables": [{ "name": "fwd", "section": "VAR_INPUT", "type": "BOOL" }],
      "rungs": [{ "order": 1, "comment": "…", "elements": [{ "kind": "NO", "address": "fwd" }] }]
    }
  ],
  "udts": [{ "name": "MOTOR_DATA", "fields": [{ "name": "speed", "type": "INT" }] }],
  "hash": "fnv1a32:9a1c3f20"
}
```

批量导出用 `kind: "laddermind-library-bundle"`，`libraries: [...]` 装多个库；导入时按 `kind` 自动识别单库 / 合集。

**版本与指纹规则**

| 项 | 规则 |
| --- | --- |
| 版本号 | 只接受 `MAJOR.MINOR.PATCH` 三段数字；`v1`、`1.0`、`1.0.0-beta` 一律拒绝（非法版本记录会在编译期给 W8002 警告） |
| 指纹 `hash` | `fnv1a32:` + 规范 JSON 的 FNV-1a；覆盖 `kind / formatVersion / name / version / dependencies / fbTypes / udts`，**不覆盖** `hash` 与 `createdAt` |
| 指纹稳定性 | 元素 / 梯级 / 变量的 `id` 不参与；地址与标识符统一大写比较，因此"同一内容反复导出"得到同一指纹 |
| 依赖 | 只记 `{name, version}`，不内联依赖内容；安装时从本地库列表解析，缺失不阻断安装但会标 `resolved: false` |
| 依赖推导 | 导出时扫描 FB 里的变量类型与 `CALL.fbType`，引用到"没有打包进本库、但属于某个已安装库"的自定义 FB 就自动记一条依赖；找不到来源则只警告 |

**冲突处理（导入前）**

同名库已存在，且 **版本不同** 或 **同版本但内容指纹不同** → 弹出对话框，三个选项行为如下：

| 选择 | 行为 |
| --- | --- |
| 覆盖 | 用新内容替换本地库记录，并把项目内同名 FB / UDT 整体替换为新定义（保留 POU id，已有 CALL 继续有效） |
| 另存为新版本 | 保留新内容，版本号取 `PATCH + 1`（取本地与待安装版本较大者再 +1，例如 1.0.0 / 1.0.1 → 1.0.2），以新版本写入本地库并记录引用 |
| 取消 | 不改动任何内容；批量导入时剩余库也不再继续 |

同名同版本同内容不算冲突（只更新描述也会被视为同内容，因为描述不进指纹）。

**安装（合并）规则**

1. FB 按名称（大小写不敏感）合并：项目里已有同名 `FUNCTION_BLOCK` 就**整体替换**（变量 / 梯级 / 体语言 / ST 源码 / 注释），
   保留原 `id`；没有就追加。梯级与元件 id 重新分配（`lib:<库名>:<FB>…`），避免与项目内 id 撞车。
2. UDT 按名称合并，同样整体替换。
3. 同名但不是 `FUNCTION_BLOCK`（例如一个叫这个名字的 PROGRAM）→ 拒绝安装并给出原因，不做隐式类型转换。
4. 写入一条 `project.libraries` 引用：`{ name, version, hash, fbTypes[], udts[], dependencies[], resolved, source }`。
5. 仿真运行中禁止安装 / 卸载（结构变更会打断扫描），界面直接提示"请先暂停或复位"。

**项目引用与编译诊断（不静默降级）**

库内容在安装时**复制进项目**，所以删掉本地库不会让项目变成不可编译；`project.libraries` 记录的是"来自哪个库、哪个版本、哪个指纹"。
`compileProject()` 在类型检查之前先跑 `libraryDiagnostics()`：

| 码 | 级别 | 触发条件 | 处置建议 |
| --- | --- | --- | --- |
| `E8001` | error | 引用库声明的某个 FB 在项目里找不到（被删了） | 从库重新安装该版本，或删除引用后自行维护 |
| `E8002` | error | 引用库声明的某个 UDT 在项目里找不到 | 同上，或改写引用该类型的变量 |
| `W8001` | warning | 安装时依赖未就绪（`resolved: false`） | 先安装依赖库再重新安装本库 |
| `W8002` | warning | 记录的版本号不是 `X.Y.Z` | 重新导出 / 安装 |
| `W8003` | warning | 项目内实际定义的指纹与记录的 `hash` 不一致（安装后手工改过） | 编译按项目内实际定义进行；要回到库版本就重新安装 |

FB / UDT 缺失是 **error**：调用点必然编译不过，早报比晚报好。指纹漂移是 **warning**：内容还在，只是"不再是库里的那一版"。

**其他约束**

- 库列表显示名称、版本、来源（项目导出 / 外部导入）、FB / UDT 数量、依赖与引用状态；
- 支持"导出全部"（合集 JSON）与"删除未被引用的库"；被当前项目引用的库要二次确认才会删除（并提示项目内定义保留）；
- 打开库面板即可看到"本地版本 ≠ 引用版本"的徽标，不必等编译。
- 诚实边界：**不是包管理器**——没有依赖版本约束求解（`^1.2` 之类）、没有命名空间隔离、不做跨库同名类型解析，
  同名一律按"覆盖"处理，冲突必须由用户在对话框里确认。

### 7.3 全局变量表（GVL）

- `globals: VarDecl[]`，支持直接地址（`AT %MW10`）与符号名。
- 全局变量与直接地址变量共享命名空间；重名 → `E2002`。
- 变量表 UI 增加"作用域"列（全局 / POU 局部 / 直接地址）。
- v1 不支持多个 GVL 分组；v2 支持 `VAR_GLOBAL` 块分组（仅组织用途）。

### 7.4 交叉引用

从 IR 的 def/use 直接生成，不重新遍历源码：

```ts
export interface CrossRefQuery {
  symbolId?: string;
  address?: string;
  kind?: 'read' | 'write' | 'both';
}
// 结果：每个符号的读点、写点、所属 POU、所属梯级
```

UI 行为：
- 点击变量 → 列出所有读写位置 → 点击跳转到梯级并高亮元件。
- 从梯级元件 → 反查该地址还被谁读写。
- 交叉引用表同时用于：
  - 规则增强（重复线圈、死逻辑可以直接用写点集合，不必重扫）；
  - 程序比较（哪些地址的读写发生了变化）；
  - 在线监视映射（符号 → 网关线圈/寄存器）。

与现有 `src/rules/helpers.ts` 的区别：helpers 是每次跑规则时临时建索引，交叉引用是**编译产物的一部分**，稳定、可缓存、可展示。

### 7.5 程序比较（IR 级 diff）

```
diffArtifacts(a: CompileArtifact, b: CompileArtifact): ProjectDiff
```

| 层级 | 对齐方式 | 输出 |
| --- | --- | --- |
| 工程 | POU 名 + 指纹 | 新增/删除/修改的 POU 列表 |
| POU | 块指纹 | 修改的块列表 |
| 块 | 指令规范化文本的 LCS | 指令级增/删/改 |
| 语义 | 符号读写集合差异 | "地址 X 的写入者从 R3 变为 R5" |

变更分类（给用户看的语言）：
- **逻辑变更**：指令序列变化影响输出。
- **参数变更**：常量/预设值变化（单独列出，最常见）。
- **地址变更**：符号映射变化但逻辑结构相同。
- **声明变更**：变量/类型增删改。

UI：三级折叠（POU → 梯级 → 指令），默认只展开"逻辑变更"。

与现有 `lineDiff.ts` 的关系：保留它做"同一梯级的行内文本 diff"，IR diff 是上层结构 diff，两者互补。

### 7.6 审计与权限

| 项 | 设计 | 诚实标注 |
| --- | --- | --- |
| 角色 | 观察者（只读）/ 操作员（运行控制 + 强制）/ 程序员（编辑程序） | UI 门禁，**不是安全边界**；有 DevTools 即可绕过 |
| 登录 | 不做 | 设计约束 C-03 无登录 |
| 审计 | 已有 `OperationLog`；计划增加 `prevHash/hash` 形成哈希链 | 只能发现"本地日志被改"，不能防伪造 |
| 急停 | 任何角色可用，优先级最高 | 已实现 |
| 远程 | 远程端权限由本机授予（配对码 + 角色） | 传输安全取决于 MQTT Broker 配置 |
| 协作 | 不做并发编辑；同一工程同一时刻只允许一个写者，其他端只读 | 冲突无法解决，所以不提供 |

### 7.7 导入导出与向后兼容

| 版本 | 内容 | 迁移 |
| --- | --- | --- |
| 文件 v1 | 扁平项目 | → v2 |
| 文件 v2 | 封装 + 变量 | → v3 |
| 文件 v3 | + 地址约定元信息（当前） | → v4：把 `rungs/variables` 包装为单个 `PROGRAM` + `globals` |
| 文件 v4（计划） | + POU/任务/类型/库 | 当前版本 |

规则：
- 导入永远接受旧版本，迁移链逐级执行，迁移前备份原始字符串（约束 C-17）。
- 导出默认 v4；提供"导出为 v3（兼容旧版）"选项，导出的 v3 只包含主 PROGRAM 的梯级与全局变量，并在 `metadata.note` 写明"已降级，FB/多 POU 丢失"。
- 高版本文件在低版本应用中打开 → 只读保护 + 明确提示，不静默丢弃。
- 地址一律以规范形式（内部 X/Y/M/T/C）落盘，`addressConvention` 只描述显示习惯（现状已如此，继续保持）。

---

## 8. 仿真深度

### 8.1 IO 映像

现状已经正确实现了 Q 区双缓冲与 X 区冻结（`src/engine/memory.ts`）。新模型要补齐：

| 能力 | 现状 | 计划 |
| --- | --- | --- |
| 输入映像冻结 | 有 | 保持 |
| 输出映像双缓冲 | 有 | 保持 |
| 内部继电器单映像 | 无（双缓冲） | 改为立即读写（§4.2） |
| 字区映像 | `words: { IW, QW, MW }`（v1 独立字区） | 与位区共享字节空间（P2） |
| 适配器 I/O 与映像的边界 | 通过 `ScanOptions.inputs` 注入 | 保持；适配器只提供端点，不参与逻辑 |
| 强制表 | X/M 可强制 | 扩展到字区；Y 仍不可强制（现状） |

### 8.2 扫描确定性

见 §4。补充一条工程要求：**UI 渲染不得影响引擎状态**。当前 `stepSimState` 是纯函数，保持这个性质；trace 采样也必须是纯函数式的，不能反向修改 `SimState`。

### 8.3 指令级单步与回溯

#### 8.3.1 单步

```ts
interface DebugSession {
  vm: VmState;
  breakpoints: Set<string>;        // 'pouId:rungId' / 'pouId:blockId:index'
  mode: 'run' | 'pause' | 'stepInstr' | 'stepScan';
  onBreak?: (loc: SourceLoc) => void;
}
```

- `stepInstr`：执行一条 IR 指令。跨 POU 调用时，`CALL` 算一条，进入被调 POU 后停在第一条。
- 单步时 `Ts` 不推进（或按"每次单步算一个扫描"配置），必须在 UI 上写清楚，否则用户会以为定时器在走。
- 断点只对本地 VM 有效，且**运行中修改断点不会改变程序结构**。

#### 8.3.2 回溯

| 方案 | 成本 | 精确性 |
| --- | --- | --- |
| 每扫描全量快照 | 内存高（每扫描 ~1KB × 600 = 600KB） | 精确 |
| 每 N 扫描快照 + 输入重放 | 低 | 精确（重放是确定性的） |
| 反向指令（逆运算） | 实现复杂，定时器不可逆 | 不推荐 |

**选择：每 30 扫描一次快照（环形 20 个）+ 输入重放。** 回溯到任意扫描 = 找最近快照 + 重放 ≤ 29 个扫描。因为引擎是确定性的，重放结果与原始一致，这一点由 §4.7 的判据保证。

trace 记录内容（每扫描）：

```ts
interface ScanTrace {
  scanNo: number;
  virtualTimeMs: number;
  inputs: Uint8Array;      // 位打包
  outputs: Uint8Array;
  internal: Uint8Array;
  words: Int32Array;       // 变化字（稀疏）
  timers: Array<{ slot: number; et: number; q: boolean }>;
  activeRungId: string | null;
  digest: number;          // 该扫描的哈希
}
```

体积：1000 扫描约 100KB（位打包 + 稀疏字），放内存不落盘。

### 8.4 故障注入与编译层配合

现有 `src/faults/stepWithFault.ts` 在 `scanOnce` 前后挂钩子，新架构保留同样的两个钩子点：

| 钩子 | 现有行为 | 新架构 |
| --- | --- | --- |
| `beforeScan` | 武装判定、输入映像修正、影子项目 | 不变；影子项目走单独编译，产物缓存键带 `faultId` |
| `afterScan` | 定时器值修正、快照、摘要 | 不变；值修正改为按实例槽位（不再按地址字符串） |

故障类型与实现层：

| 故障 | 注入点 | 编译层配合 |
| --- | --- | --- |
| 传感器抖动 | 输入映像位翻转 | 无（不需要重编译） |
| 定时器误复位 | 扫描后把实例 `ET` 清零 | 需要实例槽位映射 |
| 互锁短接 | 影子项目（删除互锁/改逻辑） | 影子项目需单独编译并缓存 |
| 线圈篡改 | 影子项目（改线圈类型或地址） | 同上 |
| 指令级篡改（计划） | 直接替换 IR 指令（`AND→OR`） | 需要 IR 可编辑与重新发射；必须标记产物来源 |

确定性要求：故障调度只能依赖 `scanCount` 与 seed，禁止墙钟；同一 seed 必须产生同一故障序列（现状已满足）。

### 8.5 时序精度边界

必须写清楚：

- 定时的最小分辨率是 `Ts`（默认 100ms），**不是毫秒级**。
- 定时器误差上界 = 1 个扫描周期。
- 扫描周期本身不抖动（逻辑时间），但**墙钟间隔会抖动**（浏览器调度），所以"仿真里的 1 秒"不等于"墙钟 1 秒"。
- 涉及高速计数、脉冲输出、运动插补的场景，本仿真**不能**用于验证。

---

## 9. 与现有代码的落位

### 9.1 新增与改造清单

| 路径 | 类型 | 职责 |
| --- | --- | --- |
| `src/ir/types.ts` | 新增 | §2.7 的类型定义 |
| `src/ir/addressSpace.ts` | 新增 | 区/位/字换算，内部调用 `utils/address` |
| `src/ir/opcodes.ts` | 新增 | 操作码常量与元数据（助记符、操作数模式、优先级） |
| `src/ir/serialize.ts` | 新增 | 稳定 JSON、指纹（FNV-1a） |
| `src/compiler/parseLd.ts` | 新增 | 梯级/元件 → `LogicNode` |
| `src/compiler/parseSt.ts` | 新增（v2） | ST 子集 → AST |
| `src/compiler/symbols.ts` | 新增 | 作用域与符号表 |
| `src/compiler/typecheck.ts` | 新增 | 类型推导、隐式转换插入 |
| `src/compiler/layout.ts` | 新增 | 类型布局（结构体/数组/FB） |
| `src/compiler/allocate.ts` | 新增 | 内存映射、实例槽、临时帧 |
| `src/compiler/lower.ts` | 新增 | 类型化 AST → IR |
| `src/compiler/optimize.ts` | 新增 | 常量折叠、死代码、CSE |
| `src/compiler/select.ts` | 新增 | 指令特化 |
| `src/compiler/emit.ts` | 新增 | 产物组装与指纹 |
| `src/compiler/diagnostics.ts` | 新增 | 错误码表与文案 |
| `src/compiler/index.ts` | 新增 | `compileProject` 入口 |
| `src/engine/vm.ts` | 新增 | IR 解释执行（纯函数式状态推进） |
| `src/engine/memoryImage.ts` | 新增 | 扁平 `Uint8Array` 读写、位/字视图 |
| `src/engine/scheduler.ts` | 新增 | 任务/POU 顺序、扫描五阶段 |
| `src/engine/trace.ts` | 新增 | 轨迹、摘要、快照与重放 |
| `src/engine/index.ts` | 改造 | 保留旧导出；新增 `createEngine(kind)`，`legacy` / `ir` 两种实现 |
| `src/engine/scanCycle.ts` | 改造 | 旧路径标 `@deprecated`，待对拍通过后删除 |
| `src/types/project.ts` | 改造 | 增加 `pous/tasks/globals/types`（v4），保留 `rungs/variables` 作为兼容字段 |
| `src/project/schema.ts` / `migrations.ts` | 改造 | 文件 v4 + v3→v4 迁移 |
| `src/ai/stGenerator.ts` | 已改造 | 保留 AI 代码卡 / LD→ST 预览生成；ST 编译走 `src/st/**`（不是反向依赖） |
| `src/rules/**` | 改造 | 消费 `xref` 与编译诊断；教学规则保持不变 |
| `src/features/ladder/**` | 改造 | 见 §6.7 |
| `src/features/debug/**` | 新增 | 单步、断点、轨迹回放 |
| `src/features/crossref/**` | 新增 | 交叉引用面板 |
| `src/features/compare/**` | 新增 | IR diff |
| `src/store/projectStore.ts` | 改造 | 编译产物缓存、增量编译 |
| `scripts/determinism-check.mjs` | 新增 | §4.7 的验证脚本 |

**P1 实际交付与上表的对应**：`src/ir/**`、`src/compiler/*`（typecheck / allocate / lowerLd / emitListing / index）、`src/engine/vm.ts`（IR 解释执行）、`src/engine/engineMode.ts`（引擎开关）、`src/engine/scanCycle.ts`（双路径 + 编译缓存 + 回退）、`scripts/compiler-check.mjs`、`scripts/shadow-compare.mjs`、`docs/vm-shadow-report.md`。`optimize.ts / select.ts / scheduler.ts / trace.ts / memoryImage.ts` 仍属后续阶段，未创建空壳文件。

### 9.2 依赖方向（必须保持）

```
types ← ir ← compiler ← engine(vm) ← store ← features
                              ↖ adapters（只提供 I/O 端点，不依赖 compiler）
rules → (compiler 产物只读)      // 规则可以读诊断与 xref，编译器不依赖规则
ai/stGenerator → ir              // 反生成，不反向依赖 engine
```

铁律：
- `compiler` 不 import React / store / DOM / adapters。
- `engine/vm` 不 import store，只接收 `VmState` 并返回新状态。
- `ir` 不 import 任何上层模块。
- `adapters` 不认识 IR，只认识"输入位数组 / 输出位数组 + 字区映射表"。

### 9.3 与现有模块的关系

| 现有模块 | 关系 | 替换顺序 |
| --- | --- | --- |
| `engine/scanCycle.ts` + `evaluate.ts` | 被 `scheduler + vm` 取代；迁移期并存 | 最后删除（对拍通过后） |
| `engine/memory.ts` | 语义被 `memoryImage + addressSpace` 吸收 | 第二阶段 |
| `engine/timers.ts` | 逻辑迁入 `TON` 内建 FB 指令 | 第二阶段 |
| `rules/**` | 保留全部规则；新增"消费编译诊断"的适配层 | 第三阶段 |
| `ai/stGenerator.ts` | 保留 API，内部改为 IR 反生成 | 第二阶段 |
| `adapters/**` | 不变；新增可选 `variableMap`（符号 ↔ 线圈/寄存器） | 第四阶段 |
| `faults/**` | 钩子点不变；值修改从地址改为槽位 | 第二阶段 |
| `project/**` | 增加 v4 与迁移；旧文件继续可导入 | 第三阶段 |

### 9.4 迁移步骤（不破坏现有功能）

1. **冻结现状**：先用现有引擎录一组 golden trace（现有模板 × 固定输入序列），作为回归基线。没有基线不动手。
2. **并行引入**：新增 `src/ir`、`src/compiler`、`src/engine/vm.ts`，旧引擎一行不改。
3. **影子对拍**：开发态每次扫描同时跑旧引擎与新 VM，比较 `digest`；不一致时打印首个分歧点（扫描号 + 区 + 地址）。差异分三类：旧引擎 bug、新引擎 bug、预期语义变更（如 M 区单映像）。第三类必须逐条记录并确认。
4. **切换开关**：设置项 `engine.kind = 'legacy' | 'ir'`，默认 `legacy`；对拍稳定后默认 `ir`，保留 `legacy` 一个版本周期。
5. **语义升级**：M 区改单映像、C 区实例化、T 实例化；每项都跑 golden trace 并更新基线，变更写进发布说明。
6. **删除旧路径**：确认没有任何调用方后再删 `evaluate.ts`。

风险控制：每一步都可回滚，且回滚只需切开关，不需要回滚代码。

### 9.5 必须先处理的现有语义债

这些是迁移中一定会撞上的问题，方案里先列清楚：

| 编号 | 现状 | 影响 | 处理 |
| --- | --- | --- | --- |
| D-01 | `M` 区双缓冲（`readInternal/writeInternal`） | 同扫描内先写后读拿到旧值，不符合工业惯例 | 新模型改单映像；golden trace 确认无模板依赖 |
| D-02 | 定时器状态以 T 地址为键 | 两个 TON 写同一个 `T0` 会互相覆盖，且无规则检查 | 改为每元件/每实例独立槽位；新增 `E2007`（同一实例重复绑定） |
| D-03 | `C` 区地址已定义、引擎未实现 | 用户可以填 `C0` 但没有任何行为，属于"看起来支持" | 要么在 v1 实现 CTU/CTD，要么在 UI 禁用 C 区并标注；不能保持现状 |
| D-04 | `words` 字段是空占位 | 变量类型 `WORD` 可选，但值永远是初值 | v1 实现字区，或先把 `WORD` 从可选项移除 |
| D-05 | 元件 `INTERLOCK` 不参与求值 | 规则能查，但仿真完全忽略 | 保持（它是标注），但在 UI 明确"仅检查，不影响逻辑" |
| D-06 | 规则与引擎各自解析地址 | 两套逻辑容易漂移 | 统一到 `utils/address` + `ir/addressSpace` |
| D-07 | `stGenerator` 与引擎语义可能不一致 | 代码卡展示的 ST 不等价于实际执行 | 改为 IR 反生成，并加往返测试 |

### 9.6 与"地址 I/Q/M + 容量扩展"改造的接口

当前未提交的改造正在改 `utils/address.ts`、`engine/memory.ts`、`scanCycle.ts`、`types/project.ts`、`project/schema.ts`、`migrations.ts`、`store/**`、`templates/factory.ts`。接入原则：

1. **以它为准，不重写**：IR 的地址解析一律调用 `parseAddress / canonicalAddress / formatAddress`，编译层不再出现正则。
2. **容量常量单一来源**：`ADDRESS_RANGES` 扩展后，`ir/addressSpace.ts` 直接读取，`MemoryMap` 由分配器生成，不写死 18/32。
3. **显示与存储分离**：`addressConvention` 只在 UI 层生效，IR 与产物里永远是规范区码；网关适配器仍然用 X/Y 序号（现状如此）。
4. **等改造收口再定基线**：M 区容量、schema v3 元信息、迁移链稳定后，再录 golden trace，避免基线反复。
5. **不引入第二套迁移**：v3→v4 的迁移建立在现有 `migrations.ts` 链上追加，不改已有分支。

---

## 10. 分阶段实施计划

### 阶段 P0：地址与容量改造收口（前置，进行中）

| 项 | 内容 |
| --- | --- |
| 交付物 | `parseAddress/canonicalAddress/formatAddress` 单一入口；I/Q 显示约定；M 区容量确定；schema v3 元信息；地址相关单测 |
| 验收标准 | ① 导入导出往返后项目字节级等价（除 `updatedAt`）；② 地址单测覆盖 X/Y/M/T/C 与 I/Q 两种写法；③ `npm run qa` 全绿；④ 现有模板行为无变化（或差异有书面清单） |
| 依赖 | 无 |
| 明确不做 | 不引入字区、不改扫描语义 |

### 阶段 P1：IR + LD 编译 + 影子 VM 对拍

| 项 | 内容 |
| --- | --- |
| 交付物 | `src/ir/**`、`src/compiler/*`（parseLd/symbols/typecheck/allocate/lower/emit）、`src/engine/vm.ts`、`scripts/determinism-check.mjs`、golden trace 基线 |
| 验收标准 | ① 现有全部模板编译 0 error；② 新旧引擎 10,000 扫描逐扫描 digest 一致（或有逐条确认的差异清单）；③ 关闭开关时 UI 行为与现在完全一致；④ 编译产物指纹在两次编译中相同；⑤ Node 与浏览器 digest 一致 |
| 依赖 | P0 |
| 明确不做 | 不加新指令、不加新视图、不动 UI 结构 |
| **状态** | **已完成（2026-12-19）**：编译前端 30/30 断言通过；4 模板 × 220 扫描与「旧引擎 + M 单映像」参照零偏差；M 区单映像与定时器实例化两条语义债已修；VM 64×16 单扫描 avg 0.225ms / p95 0.347ms / max 0.494ms（预算 8ms）。证据见 `docs/vm-shadow-report.md` |

### 阶段 P2：指令集第一批（字区、比较、算术、计数、边沿）

| 项 | 内容 |
| --- | --- |
| 交付物 | `MW/IW/QW` 字区；`INT/DINT/REAL/TIME`；`C` 区 CTU/CTD；比较/算术/转换/移位/传送/边沿指令；变量表显示整数值；LD 新增比较触点、计数框、运算框 |
| 验收标准 | ① 每条 v1 指令至少 1 个边界单测（除零、溢出、饱和、类型提升）；② 1000 条指令的单次扫描 ≤ 0.5ms（见 §11）；③ 变量表能正确显示 `INT/REAL` 值并参与强制（字区）；④ 计数器/定时器实例互不干扰（D-02 修复） |
| 依赖 | P1 |
| 明确不做 | PID、运动、通讯、数组/结构体 |

### 阶段 P3：工程化（多 POU / FB / 数组 / UDT / GVL / 交叉引用）

| 项 | 内容 |
| --- | --- |
| 交付物 | `pous/tasks/globals/types` 数据模型；FB 实例区；数组与结构体访问；GVL；交叉引用面板；schema v4 + v3→v4 迁移 |
| 验收标准 | ① 示例工程含 1 PROGRAM + 2 FB + 1 FUNCTION 且可运行；② FB 状态跨扫描保持，两个实例互不影响；③ 交叉引用对任意地址能列出读写位置并可跳转；④ 导入 v3 文件自动迁移后行为不变；⑤ v4 导出再导入指纹一致 |
| 依赖 | P2 |
| 明确不做 | SFC、IL、FBD 编辑、库 |

### 阶段 P4：调试与在线（单步 / 断点 / 程序比较 / 网关监控）

| 项 | 内容 |
| --- | --- |
| 交付物 | 指令级单步、断点、轨迹回放（快照+重放）、IR 级 diff、网关变量映射表（符号 ↔ 线圈/寄存器） |
| 验收标准 | ① 断点能停在指定梯级对应的第一条指令；② 回放任意扫描得到的 digest 与实时一致；③ 两个版本的 diff 能定位到具体梯级与指令；④ 网关掉线自动回退模拟 PLC，本地仿真不中断 |
| 依赖 | P3 |
| 明确不做 | 程序下载、真实强制、厂商协议 |

### 阶段 P5：语言视图（ST 子集 / IL 只读 / SFC 只读）

| 项 | 内容 |
| --- | --- |
| 交付物 | ST 子集解析与只读预览（先只读，再编辑）、IL 反汇编只读面板、SFC 单序列只读视图（可选） |
| 验收标准 | ① LD→ST→LD 往返后指纹一致；② IL 能反汇编全部 v1 指令且可读；③ 若做 SFC，仅单序列且标注"只读子集"，不提供编辑入口 |
| 依赖 | P4 |
| 明确不做 | SFC 并行/分支/编辑、IL 编辑 |

### 阶段依赖与"进行中改造"的关系

```
P0（当前改造收口）
  └─► P1（IR + 对拍）        ← 必须在 P0 之后，否则容量基线会反复
        └─► P2（指令集）
              └─► P3（工程化）
                    └─► P4（调试/在线）
                          └─► P5（视图）
```

P1 与 P0 可以部分并行（IR 类型定义、地址换算可以先写），但**golden trace 基线必须在 P0 收口后录制**。

---

## 11. 性能与体积预算

### 11.1 目标数值

| 指标 | 目标 | 说明 |
| --- | --- | --- |
| 首次编译（当前上限 64×24，约 1.5k 元件） | ≤ 10 ms | 主线程可接受的一次性开销 |
| 增量编译（改 1 个元件） | ≤ 2 ms | 按 POU 脏标记，只重编译受影响 POU |
| 大工程编译（8 POU × 1000 指令） | ≤ 60 ms | 超过则进 Worker |
| IR 指令数上限 | 50,000 | 超过报 `E4004` |
| 运行态 IR 体积 | ≤ 48 B/指令（扁平数组） | 4×Int32 + 类型/行号旁表 |
| 调试态 IR JSON | ≤ 180 B/指令 | 含 `loc` |
| 5,000 指令工程产物 | JSON ≤ 500 KB，gzip ≤ 60 KB | 可放 localStorage（注意 5MB 配额） |
| 单次扫描（1,000 指令） | ≤ 0.3 ms | 现代笔记本 Chrome |
| 单次扫描（10,000 指令） | ≤ 2.5 ms | 100ms 周期下占用 <3% |
| 单次扫描（50,000 指令） | ≤ 12 ms | 硬上限，超出进故障态 |
| trace 内存 | ≤ 100 KB / 1000 扫描 | 位打包 + 稀疏字 |
| 快照内存 | ≤ 20 × 4 KB | 环形缓冲 |

### 11.2 纯前端约束下的优化手段

| 手段 | 收益 | 成本 |
| --- | --- | --- |
| 编译期解析槽位（IR 无字符串） | 扫描期省去全部字符串查表 | 编译期多做一次映射 |
| 指令特化（`ADD_I16/ADD_I32/ADD_R32`） | 去掉运行期类型分派 | 指令数 ×3，产物略大 |
| 操作数扁平 `Int32Array` | 解码快、无对象分配 | 调试信息旁置 |
| 位区按 bit 打包到 `Uint8Array` | 内存小、缓存友好 | 读写要移位 |
| 常量折叠 + 死代码删除 | 减少 10%~30% 指令 | 需要保守的保守策略（不能删除有副作用的块调用） |
| 增量编译（POU 脏标记） | 编辑时几乎零编译 | 需要依赖图 |
| 编译产物缓存（localStorage，键含指纹） | 二次打开免编译 | 需处理版本失效与配额 |
| 扫描期零分配（复用缓冲区） | 避免 GC 抖动 | 代码需谨慎，不能用闭包/临时对象 |
| 渲染与扫描解耦（现有 `useSimLoop`） | 输入不卡 | 已实现 |
| 大工程进 Worker（v2） | 不阻塞主线程 | 需要结构化克隆或 `SharedArrayBuffer`（后者跨源隔离限制） |

### 11.3 明确不做的优化

- JIT 生成 JS 函数（`new Function`）：CSP 限制、调试困难、收益不稳定。
- WebAssembly：当前规模不需要，且增加构建复杂度。
- 跨 POU 内联：收益低，破坏调试映射。

---

## 12. 风险与边界

### 12.1 "看起来像但不可信"清单

| 风险点 | 做下去会变成 | 处理方式 |
| --- | --- | --- |
| 厂商协议（S7/MC/EtherNet-IP） | 一个"连接成功"的假象：没有真实握手、没有真实读写 | **不做**；设置页该选项永久禁用，提示"浏览器无法建立厂商私有连接，请使用网关" |
| 程序下载到 PLC | 一个"下载成功"的 Toast，实际什么都没发生 | **不做**；不提供任何下载按钮 |
| 功能安全（SIL2/PL d） | 用户以为可以用于真实设备 | 全局声明"非安全相关，禁止用于实际设备控制"；导出文件带 `safetyRelated: false` |
| 真实 CPU / PLC 机器码生成 | 自称"编译成机器码" | 明确写"目标指令是虚拟机的字节码，不是任何真实 CPU 指令" |
| 硬实时 | 声称扫描周期精确到毫秒 | 标注"逻辑时间确定，墙钟不确定；最小分辨率 = Ts" |
| 在线强制 | 以为在强制真实设备 | 强制只在模拟层；网关模式下强制按钮禁用并说明 |
| 断点/单步 | 以为能调试运行中的真机 | 仅本地 VM；RUN 模式下不承诺与真机时序一致 |
| 并发协作 | 两人同时编辑导致互相覆盖 | 不做并发编辑；同一工程单写者，其他端只读 |
| 权限/登录 | 以为有安全边界 | 明确"本地门禁，不是安全机制"；不做登录 |
| 半成品 SFC/IL | 用户以为支持完整 IEC | 只读视图 + 标题标注 + 不提供编辑入口 |
| "支持 IEC 61131-3" | 用户以为全兼容 | 只能写"参考 IEC 61131-3 的**子集**"，并列出不支持项 |

### 12.2 UI 标注规范

| 级别 | 徽标 | 颜色 | 悬浮说明模板 |
| --- | --- | --- | --- |
| 已实现 | 无 | — | — |
| 模拟 | `模拟` | 警告色 | "在本地虚拟 PLC 中执行，不连接真实设备" |
| 接口 | `接口` | 主色 | "提供标准接口与模拟实现，未连接真实设备/协议" |
| 未实现 | `未实现` | 次级文字 | "本版本不支持：{一句话原因}" |

禁用词表（文档与 UI 均不得出现）：
- "支持西门子/三菱/欧姆龙 PLC"
- "一键下载到 PLC"
- "在线调试真实设备"
- "符合 IEC 61131-3 标准"（只能写"参考其子集"）
- "工业级"（除非有对应测试与认证）

### 12.3 技术风险

| 风险 | 概率 | 影响 | 缓解 |
| --- | --- | --- | --- |
| 新 VM 与旧引擎语义分歧导致回归 | 高 | 中 | 影子对拍 + golden trace + 差异逐条确认 |
| 类型系统过度设计，拖慢交付 | 中 | 高 | v1 只做 5 种类型；数组/结构体放 P3 |
| 内存布局与位/字重叠出错 | 中 | 高 | 单一换算函数 + 属性测试（随机地址往返） |
| M 区改单映像引发既有模板行为变化 | 中 | 中 | 先录基线，再逐条比对 |
| 编译产物体积超出 localStorage | 低 | 中 | 只存指纹与增量；产物放内存，重开时重编译 |
| 浮点跨环境差异破坏确定性 | 中 | 高 | `Math.fround` 强制舍入 + Node/浏览器对拍 |
| ST 反生成与执行不一致 | 中 | 高 | 往返指纹测试作为阻断项 |
| 性能预算在低端机不达标 | 中 | 中 | 降级：减少 trace 采样、关闭指令单步、限制指令数 |

### 12.4 验收红线（任何阶段都不能破）

1. 没有 `npm run build` 通过，不算完成。
2. 没有 golden trace 对拍通过，不允许切换默认引擎。
3. 任何面向用户的能力，必须能在 §1.3 矩阵里找到对应级别；找不到就是没定义。
4. UI 不得出现 §12.2 的禁用词。
5. 任何"计划"功能不得出现在可用功能列表、演示脚本或提交材料中。
6. 编译器不得在运行期做隐式类型转换（IR-4）。
7. 扫描逻辑不得读取墙钟（§4.5）。

---

## 附录 A 编译错误码总表（v1）

| 码 | 级别 | 中文提示（模板） |
| --- | --- | --- |
| `E1001` | error | 第 {rung} 梯级的元件组合无法识别：{detail}。请检查触点/线圈顺序。 |
| `E1002` | error | 第 {rung} 梯级没有写入元件（线圈/定时器/功能块）。请至少放置一个输出。 |
| `E1003` | error | 地址「{raw}」格式不正确。期望 I/Q/M 的位地址（如 I0.0）或 T/C 的实例地址（如 T0）。 |
| `E1004` | error | 第 {rung} 梯级的并联嵌套超过 1 层。请拆分为多个梯级。 |
| `E1005` | error | 第 {rung} 梯级的并联支路内不允许放置线圈。请把线圈移到主干末端。 |
| `E2001` | error | 未定义的变量「{name}」。请先在变量表或全局变量表中声明。 |
| `E2002` | error | 「{name}」重复定义（第 {a} 行与第 {b} 行）。请删除或重命名其中一个。 |
| `E2003` | error | 未声明的 POU「{name}」。请先创建该功能块或函数。 |
| `E2004` | error | 检测到递归调用：{chain}。PLC 功能块不允许递归。 |
| `E2005` | error | 结构体「{type}」没有字段「{field}」。可用字段：{list}。 |
| `E2006` | error | 调用深度超过上限 {max}：{chain}。请拆分逻辑。 |
| `E2007` | error | 定时器实例「{name}」被 {n} 处调用绑定。请为每处调用声明独立实例。 |
| `E3001` | error | 第 {rung} 梯级：{target} 的类型是 {to}，不能接收 {from} 类型的值。请显式转换或修改变量类型。 |
| `E3002` | error | 运算符「{op}」不支持类型 {type}。可用类型：{list}。 |
| `E6026` | error | 数组「{name}」的常量下标 {index} 越界。声明范围 {lower}..{upper}；请修正。 |
| `E6029` | error | UDT「{type}」没有字段「{field}」。可用字段：{list}。 |
| `E3005` | error | 不允许把 {from} 隐式转换为 {to}（会丢失精度）。请使用显式转换。 |
| `E3006` | error | 功能块「{fb}」的输入「{pin}」需要 {expected}，收到 {actual}。 |
| `E3007` | error | 函数「{fn}」缺少返回值。请在最后一条语句前给返回值赋值。 |
| `E3010` | error | 不能写入只读区：{area}「{addr}」。输入映像只能由外部采样更新。 |
| `E3011` | error | PID 参数「{param}」非法：{detail}。 |
| `E4001` | error | {area} 区容量不足：需要 {need} 点，可用 {avail} 点。请精简程序或扩展容量。 |
| `E4002` | error | 功能块实例超过上限 {max}。请减少实例或拆分程序。 |
| `E4003` | error | 临时变量区超过上限 {max} 字节。请减少嵌套调用或局部变量。 |
| `E4004` | error | 指令数 {count} 超过上限 {max}。请拆分程序。 |
| `E4005` | error | 第 {rung} 梯级元件数 {count} 超过上限 {max}。 |
| `E4006` | error | 任务「{task}」的周期 {interval}ms 不是扫描周期 {ts}ms 的整数倍。 |
| `E5001` | error | 内部错误：逻辑网络无法转换为中间表示（{detail}）。请把该梯级导出后反馈。 |
| `E5002` | error | 内部错误：优化后校验失败（{detail}）。已回退到未优化版本。 |
| `E5003` | error | 内部错误：指令选择失败（{opcode} / {type}）。 |
| `E5004` | error | 内部错误：编译产物不稳定（两次指纹不同）。 |
| `W2001` | warning | 局部变量「{name}」遮蔽了全局变量。建议改名以避免歧义。 |
| `W2002` | warning | POU「{name}」没有被任何任务调用，不会执行。 |
| `W3001` | warning | 常量比较结果恒为 {value}，该条件可能无效。 |
| `W3002` | warning | 不建议用 `=` 比较 REAL 类型。建议用区间比较。 |
| `W4002` | warning | 定时器实例「{name}」在同一扫描内被多次调用，后一次会覆盖前一次的状态。 |
| `R1001` | fault | 运行期除零：{detail}。结果为 0，已记录一次故障。 |
| `R1002` | fault | 运行期整数溢出：{detail}。结果已饱和。 |
| `R3001` | warning | 运行期数组下标越界：下标 {index} 超出 [{lower}..{upper}]，已钳制为 {clamped}。 |
| `R1004` | fault | 看门狗超时：单次扫描指令数超过 {max}。已停机并清零输出。 |
| `R1005` | fault | 定时器 / 计数器预设值无效：{value}。已按边界钳制。 |

---

## 附录 A.1 多 POU / 功能块诊断码（v3 已实现）

| 码 | 级别 | 触发条件 | 提示要点 |
| --- | --- | --- | --- |
| `E6001` | error | 调用图成环 | 列出环路 `A → B → A`，要求拆环 |
| `E6002` | error | 静态调用链深度 > 16 | 给出实际深度与上限 |
| `E6003` | error | FB 实例嵌套环（FB 内含自身实例 / 互相包含） | 列出嵌套路径 |
| `E6004` | error | 空变量名 | 要求补名称或删行 |
| `E6005` | error | 局部变量类型未定义 | 允许基本类型或已定义 FB |
| `E6006` | error | FB 名称重复 | 要求重命名 |
| `E6007` | error | POU 名称重复 | 要求重命名 |
| `E6008` | error | `CALL` 缺实例名 / FB 类型 | 要求补全 |
| `E6009` | error | `CALL` 的实例未在局部变量表声明 | 给出应写的声明形式 |
| `E6010` | error | 实例类型 ≠ `CALL` 的 FB 类型 | 指出两处不一致 |
| `E6011` | error | 局部变量重名 | 要求删除多余条目 |
| `E6012` | error | 局部变量名看起来像地址（如 `M1`） | 改为符号名 |
| `E6013` | error | `VAR_TEMP` 声明为 FB 类型 | 临时变量只支持基本类型 |
| `E6014` | error | 引脚 / 触点 / 运算的操作数类型不匹配 | 指出期望类型与实际类型 |
| `E6015` | error | `CALL` 引脚名不存在于 FB 类型 | 列可用引脚 |
| `E6016` | error | 调用目标未定义，或把 FB 实例直接当触点 / 线圈 | 要求先定义 FB / 改用 CALL |
| `E6018` | error | FB 体（或 PROGRAM 局部）引用了未声明符号 | 要求补声明 |
| `E6019` | error | **梯形图** `CALL` 元件指向 `FUNCTION`（ST 侧已解除，LD 侧仍不支持） | 改在 ST 体里调用，或改用 FUNCTION_BLOCK |
| `W6001` | warning | LD 体 `FUNCTION` 只登记不编译（ST 体函数会内联执行） | 在函数 POU 上切换为 ST 体并赋值返回值 |
| `W6002` | warning | 在 FB 内写 `VAR_INPUT` | 输入由调用方绑定 |
| `R2001` | fault | 运行期调用深度超过 16 | 跳过该次调用并记录 |
| `R2002` | fault | `CALL` 目标不在可执行模块里 | 跳过该次调用 |

## 附录 A.2 ST 前端诊断码（v3.x 已实现）

| 码 | 级别 | 触发条件 | 提示要点 |
| --- | --- | --- | --- |
| `E7001` | error | 词法错误：未知字符、时间单位无法识别、块注释未闭合 | 给出 1 起始行列与合法写法 |
| `E7002` | error | 语法错误：缺 `;`、IF 缺 THEN、缺 END_IF、CASE 缺 OF、FOR 缺 DO 等 | 「位置 + 期望 + 实际 + 动作」，带行列号 |
| `E7003` | error | 不支持的构造：多维数组 / SFC / 指针 / 字符串 / 体内声明块（一维数组与 UDT 字段已在 POU 变量区支持） | 明确说明 ST 子集边界，绝不静默忽略 |
| `E7004` | error | 赋值目标不可写、把 FB 实例当值、调用写法不合法 | 指出合法左值或调用形式 |
| `E7005` | error | 赋值 / 运算 / 比较 / CASE 选择器类型不兼容 | 指出目标类型与表达式类型，提示 `CONV(...)` |
| `E7006` | error | FOR 超 10000 次、按类型调用缺实例、函数参数数量不符 | 要求缩小范围 / 补实例 / 补参数 |
| `E7007` | error | FOR 边界非编译期整数常量，或 BY 步长为 0 | 要求常量边界或改用 WHILE |
| `E7008` | error | RETURN 用于非 FUNCTION，或 EXIT 不在循环内 | 指出所在语句位置 |
| `E7009` | error | FUNCTION 没有给返回值赋值 / 缺少返回类型 | 给出 `Fn := ...;` 或 `RETURN ...;` 写法 |
| `E7010` | error | FUNCTION 体不是 ST，或被 ST 调用时无法内联 | 要求把函数 POU 切换为 ST |
| `E7013` | error | FUNCTION 内声明 FB 实例 | FUNCTION 必须无状态，移到 FUNCTION_BLOCK |
| `W7001` | warning | 隐式数值提升；TIME 引脚绑定数值（按毫秒） | 建议显式 `CONV` / `T#` |
| `W7002` | warning | WHILE 带 10000 次运行期上限保护 | 建议改用有界 FOR |
| `W7003` | warning | CASE 标签重复 | 后一个分支不可达 |
| `W7004` | warning | 常量表达式超出 INT / DINT 范围 | 运行期按目标类型钳制 |

ST 语义错误复用：`E6018` 未声明变量 / 地址、`E6014` 引脚类型、`E6016` 未定义引脚 / 实例、`E6010` 实例类型不一致、`E3010/E3014` 写只读区、`E6001` 递归。

## 附录 B 术语

| 术语 | 含义 |
| --- | --- |
| IR | 中间表示，本方案指类型化三地址指令序列 |
| LogicNode | LD/FBD 共用的布尔逻辑树 |
| 槽位（slot） | 编译期分配的存储位置编号，运行期直接用下标访问 |
| 实例区 | FB / 定时器 / 计数器实例状态的连续内存区域 |
| 指纹（fingerprint） | 编译产物内容的稳定哈希，用于缓存、比较、审计 |
| 黄金轨迹（golden trace） | 固定输入序列下的逐扫描状态哈希，用于确定性回归 |
| 对拍 | 新旧两个实现同时运行并比较结果 |
