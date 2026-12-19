# 编译前端（P1：IR + LD lowering）

本目录实现 [docs/compiler-and-instruction-set.md](../../docs/compiler-and-instruction-set.md) 第 3、4、5 节的
**加法式**最小可用编译前端：只新增 `src/ir/**` 与 `src/compiler/**`，
不改动 `src/engine/**`、`src/features/**`、`src/store/**`、`src/types/**` 与 `package.json`。

## 1. 模块边界

```
src/types/**            ← 最底层数据契约（项目/变量/仿真）
src/utils/address.ts    ← 地址解析与格式化的唯一入口（parseAddress / formatAddress）
src/ir/**               ← 只依赖上面两层，不依赖 engine / store / React
  types.ts              IR 类型、区码、可见性枚举、CompileResult
  addressSpace.ts       位/字换算的唯一实现 + 地址 → IR 地址
  opcodes.ts            操作码常量与元数据（助记符、操作数模式）
  serialize.ts          canonical JSON + FNV-1a（流式哈希）
src/compiler/**         ← 只依赖 types / utils / ir
  typecheck.ts          语义 + 类型诊断（不 import src/rules，避免反向依赖）
  allocate.ts           内存布局、符号表、T/C 实例槽、临时栈
  lowerLd.ts            梯级 → 三地址 IR（含并联短路控制流）
  emitListing.ts        指令表、交叉引用表、稳定指纹
  index.ts              compileProject 入口（纯函数）
```

依赖铁律：`compiler` 不 import `rules` / `engine` / `store` / DOM；
IR 与编译器可在 Node 里直接跑（`scripts/compiler-check.mjs` 即如此验证）。

## 2. 入口与产物

```ts
import { compileProject } from '../compiler';

const result = compileProject(project); // 纯函数，无副作用、不取时间
result.listing;     // 指令表：地址 / 操作码 / 操作数 / 注释（含区可见性）
result.memoryMap;   // 区段、符号、实例槽、区可见性策略
result.crossRef;    // 每个地址被哪些 IR 指令读 / 写 / 标注
result.errors;      // 诊断（error / warning）
result.fingerprint; // fnv1a32:xxxxxxxx，只覆盖语义内容
result.ir;          // 有 error 时为 null，避免"看起来能用"
result.stats;       // 梯级数 / 指令数 / 临时槽 / 定时器实例数
```

指纹输入为「指令 + 类型 + 内存布局 + 源码定位」的 canonical JSON：
对象键按字典序、数值不经过 `toFixed`、不出现时间戳/随机数/显示约定，
因此同一项目连续编译两次指纹相同，改一个 `TON` 预设值指纹即变化。

## 3. 内存可见性怎么表达

`ir/types.ts` 的 `MemoryVisibility` 是确定性扫描契约在产物里的落地方式：

| 区 | 读 | 写 | IR 里的标记 |
| --- | --- | --- | --- |
| I | 扫描头锁存 | 禁止（`E3010`） | `SCAN_HEAD_LATCH` / 区策略 `write: FORBIDDEN` |
| Q | 上一扫描末提交映像 | 本扫描映像，扫描末提交 | 读 `PREV_SCAN_COMMIT`，写 `SCAN_END_COMMIT` |
| M / R / T / C / FB | 本扫描当前值 | 立即生效 | `IMMEDIATE`（单映像，不再双缓冲） |
| L 临时槽 | 当前帧 | 当前帧 | `FRAME_LOCAL` |

- 每条触碰内存的指令都带 `access: { area, mode, visibility }`，
  指令表里以「Q 区写@扫描末提交」的形式输出，VM 可直接据此实现锁存/提交。
- `MemoryMap.areaPolicies` 给出整区的读写策略，`sections[].visibility` 给出区段默认可见性。
- 定时器/计数器不是"按 T/C 地址存储"：每个 `TON` 拥有独立实例槽
  （`MemoryMap.instances`，16 字节：`presetMs` / `elapsedMs` / `flags`），
  `T0` 触点编译为 `TIMER_Q dst, slot`，同一 T 地址被两个 TON 绑定时报 `E2007`。

## 4. LD → IR 的语义

- 串联 = 逐条 `AND`；累加器初值为母线 `TRUE`（无触点时直接用常量）。
- 并联组 = **短路求值的控制流**：每条支路求值后 `JMPC` 到合流点，
  不会把 `(A·B) ∥ C` 展开成顺序 `AND`（测试里有真值表 + 指令数双重断言）。
- 线圈 `STORE_BIT`、置位 `SET_BIT`、复位 `RST_BIT`（条件写，母线为真才动作）。
- `TON` 写实例；`INTERLOCK` 编译为 `NOP` 标注（只携带源码位置，不参与求值，交叉引用表里记为"标注"）。
- 已禁用梯级只发一条 `NOP`，不产生写入，保持"冻结上一次输出"的既有行为。
- 一个梯级一个 `IRBlock`，临时槽从 0 递增；多个梯级顺序执行，临时槽可安全复用。

## 5. 诊断

沿用文档附录 A 的分段；P1 新增/明确的码：

| 码 | 级别 | 含义 |
| --- | --- | --- |
| `E1002` | error | 梯级没有写入元件 |
| `E1003` | error | 地址格式错误 / 超出区容量 |
| `E1005` | error | 并联支路内出现线圈 / 定时器 |
| `E2002` | error | 变量表地址重复定义 |
| `E2007` | error | 同一 T 地址被多个 TON 实例绑定 |
| `E2008` | error | 双线圈（同一地址被多个 COIL 驱动） |
| `E2009` | error | 正反转缺少互锁（与规则引擎同口径） |
| `E3010` | error | 写只读输入区 |
| `E3002` | error | 运算/写入类型不支持（如线圈写定时器、TON 绑定非 T 区） |
| `E3013` | error | TON 预设时间越界 |
| `E4001` / `E4003` / `E4004` / `E4005` | error | 区容量 / 临时栈 / 指令数 / 元件数超限 |
| `W2003` | warning | 同一地址 COIL 与 SET 混用 |
| `W2004` | warning | 地址未在变量表声明（隐式分配，与规则引擎同级别） |
| `W2006` | warning | 并联组 id 非连续使用 |
| `W3003` | warning | TON 未设置预设时间（按 0ms） |
| `E9001` | error | **未实现**：使用 C 区计数器语义 |
| `E9002` | error | **未实现**：WORD 变量出现在 LD 触点/线圈中 |

`E9xxx` 是本文档之外新增的"明确未实现"段：v1 宁可报错，也不产出静默成功的假象。

## 6. 后续 VM 怎么复用

1. `result.ir.pous[].blocks[].instrs` 是扁平可执行序列，`Instr.id` 即块内下标；
   运行态可按文档 §2.8 把 `op / dst / a / b` 压成 4 条 `Int32Array`。
2. `Instr.access.visibility` 直接决定读源（`SCAN_HEAD_LATCH` / `PREV_SCAN_COMMIT` / `IMMEDIATE`）
   与写入提交时机（`SCAN_END_COMMIT`），不需要 VM 再写一份区规则。
3. `MemoryMap` 给出 `sections`（基址/长度）、`symbols`（地址 → 槽位）、
   `instances`（T/C 实例字节偏移与字段布局），VM 只需 `new Uint8Array(totalBytes)`。
4. `Instr.loc` 保留 `pouId / rungId / elementId`，可直接支撑断点、单步与梯形图高亮。
5. 产物可 JSON 序列化、可哈希，适合做 golden trace 与程序比较的基准。

## 7. 当前不支持（v1 边界）

- **C 区计数器**：实例区已分配但无指令语义，使用即 `E9001`（文档 §9.5 D-03）。
- **字区（`MW/IW/QW`）**：位/字换算函数已就绪（`bitToWord` / `wordToBitRange`），
  但 LD 视图没有字元件，`WORD` 变量出现在触点/线圈时报 `E9002`（D-04）。
- **多 POU / FB / 函数**：项目模型目前只有单程序，编译器合成 `MAIN`（`pou:MAIN`）；
  `E2003 / E2004 / E2006` 等 POU 诊断留给 v4 项目模型（P3）。
- **数组 / UDT / 位号嵌套访问**：未实现，类型系统里保留占位联合成员。
- **优化（常量折叠 / CSE / 死代码）**：v1 不优化，产物与源码一一对应，便于单步与对拍。
- **比较 / 算术 / 移位 / 块传送指令**：编码已在 `opcodes.ts` 登记，LD 视图尚不产生这些指令。
- **R / S 保留区**：仅按文档容量预留，不生成符号。
- `INTERLOCK` 只做标注与诊断，**不影响仿真逻辑**（与现有规则引擎一致）。

## 8. 自测

```bash
node scripts/compiler-check.mjs   # esbuild 打包 src/compiler/__tests__/compile.test.ts 后 node 运行
```

覆盖：默认电机模板 0 error / 指纹稳定 / 区可见性标记 / 实例槽 / 并联互锁关键路径 /
`(A·B) ∥ C` 真值表 / 错误示例双线圈与缺互锁 / 类型不匹配 / 未定义地址 /
C 区未实现 / 定时器重复绑定 / 变量重复地址 / M 区单映像 / 位字换算 / 64 梯级编译耗时。
脚本不写入 `package.json`，也不产生仓库内缓存（中间产物落在 `node_modules/.cache`）。
