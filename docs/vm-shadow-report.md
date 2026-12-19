# VM 影子对拍报告

> 生成时间：2026-12-19T04:24:08.087Z　命令：`node scripts/shadow-compare.mjs`（esbuild 打包后在 Node 运行，与浏览器同一份引擎代码）

## 1. 判定口径

- **对拍对象**：`vm`（编译产物 + 虚拟机，默认路径） / `legacy`（旧解释执行） / `legacy-m1`（旧求值函数 + M 单映像，测试内构造的第三参照）。
- **零偏差目标**：VM 与 `legacy-m1` 在 Y / M / T / 监视层上逐扫描完全一致 → 说明 VM 没有引入任何额外语义。
- **有意的语义修正**：M 区单映像（docs §4.2 明确要求）与定时器实例化。前者会让 VM 与旧引擎出现差异，属于**旧引擎的语义债**；后者在"每个 T 地址只绑定一个 TON"（E2007 强制）时与旧引擎等价，差异必须为 0。
- **输入序列**：固定种子（mulberry32）随机翻转 X0..X5，"以保持为主、偶尔翻转"，四个模板种子互不相同，可原样复现。

## 2. 模板随机对拍

| 模板 | 扫描数 | 种子 | 编译 | VM vs 旧引擎 | VM vs 旧引擎+M单映像 |
| --- | --- | --- | --- | --- | --- |
| motor-forward-reverse | 220 | 20261219 | 通过（VM 执行） | 0 条 | 0 条 |
| conveyor-delay-stop | 220 | 20269138 | 通过（VM 执行） | Y=99 / elementStates=198 / rungStates=99 | 0 条 |
| traffic-light | 220 | 20277057 | 通过（VM 执行） | Y=1 / elementStates=2 / rungStates=1 | 0 条 |
| broken-interlock | 220 | 20284976 | 不通过 E2008/E2009（回退旧引擎，仿真可用） | 0 条 | 0 条 |
| **合计** | **880** | - | - | **400** | **0** |

## 3. 差异逐条判定

| 模板 | 差异类 | 差异点（示例） | 首次扫描 | 次数 | 判定 |
| --- | --- | --- | --- | --- | --- |
| motor-forward-reverse | - | 无差异 | - | 0 | 两条路径一致 |
| conveyor-delay-stop | Y | Y0、Y4、Y3 | 4 | 99 | 旧引擎的错（M 双缓冲）（M-01：VM 与"M 单映像"参照零偏差，差异全部来自旧引擎的 M 双缓冲） |
| conveyor-delay-stop | rungStates | conveyor-delay-stop-r5、conveyor-delay-stop-r6、conveyor-delay-stop-r9 | 4 | 99 | 旧引擎的错（M 双缓冲）（M-01：VM 与"M 单映像"参照零偏差，差异全部来自旧引擎的 M 双缓冲） |
| conveyor-delay-stop | elementStates | conveyor-delay-stop-r5-e1、conveyor-delay-stop-r5-e2、conveyor-delay-stop-r6-e1、conveyor-delay-stop-r6-e2 | 4 | 198 | 旧引擎的错（M 双缓冲）（M-01：VM 与"M 单映像"参照零偏差，差异全部来自旧引擎的 M 双缓冲） |
| traffic-light | Y | Y3 | 6 | 1 | 旧引擎的错（M 双缓冲）（M-01：VM 与"M 单映像"参照零偏差，差异全部来自旧引擎的 M 双缓冲） |
| traffic-light | rungStates | traffic-light-r12 | 6 | 1 | 旧引擎的错（M 双缓冲）（M-01：VM 与"M 单映像"参照零偏差，差异全部来自旧引擎的 M 双缓冲） |
| traffic-light | elementStates | traffic-light-r12-e1、traffic-light-r12-e2 | 6 | 2 | 旧引擎的错（M 双缓冲）（M-01：VM 与"M 单映像"参照零偏差，差异全部来自旧引擎的 M 双缓冲） |
| broken-interlock | - | 编译不通过（E2008/E2009） | - | 0 | 按设计回退旧引擎，VM 未执行，仿真继续可用（相对旧引擎零差异） |

### 差异样例（VM vs 旧引擎）

| 扫描 | 类 | 地址/元件 | VM | 旧引擎 |
| --- | --- | --- | --- | --- |
| 4 | Y | Y0 | TRUE | FALSE |
| 4 | Y | Y4 | TRUE | FALSE |
| 5 | Y | Y3 | TRUE | FALSE |
| 9 | Y | Y3 | TRUE | FALSE |
| 4 | rungStates | conveyor-delay-stop-r5 | TRUE | FALSE |
| 4 | rungStates | conveyor-delay-stop-r6 | TRUE | FALSE |
| 5 | rungStates | conveyor-delay-stop-r9 | TRUE | FALSE |
| 9 | rungStates | conveyor-delay-stop-r9 | TRUE | FALSE |
| 4 | elementStates | conveyor-delay-stop-r5-e1 | TRUE | FALSE |
| 4 | elementStates | conveyor-delay-stop-r5-e2 | TRUE | FALSE |
| 4 | elementStates | conveyor-delay-stop-r6-e1 | TRUE | FALSE |
| 4 | elementStates | conveyor-delay-stop-r6-e2 | TRUE | FALSE |
| 6 | Y | Y3 | TRUE | FALSE |
| 6 | rungStates | traffic-light-r12 | TRUE | FALSE |
| 6 | elementStates | traffic-light-r12-e1 | TRUE | FALSE |
| 6 | elementStates | traffic-light-r12-e2 | TRUE | FALSE |

## 4. 结论条目与依据

### M-01　M 区双缓冲 → 单映像（有意的语义修正）

- 现象：同一扫描内"先写 M、后读 M"时，旧引擎读到的是上一扫描末的值（readInternal / writeInternal 双缓冲），VM 读到刚写入的值。
- 判定：旧引擎的错。工业 PLC 的内部继电器是单映像，docs/compiler-and-instruction-set.md §4.2 已把这条列为必须修正的语义债；VM 按文档实现。
- 依据：微场景 m-single-image：VM 在首个扫描就让 Q0.0 跟随刚写入的 M0，旧引擎延迟一拍；把旧求值函数的两段内存指向同一数组（legacy-m1）后，四个模板 220 扫描逐值零偏差——说明差异只来自 M 可见性，不是 VM 求值错误。

### T-01　定时器按地址键 → 实例槽（结构修正，等价性已证明）

- 现象：旧引擎用「T 地址 → 计时器」的字典保存状态；同一 T 地址被两个 TON 绑定时两个元件会互相覆盖进度。VM 改用编译期分配的实例槽，每处 TON 独占一个槽。
- 判定：旧引擎的结构缺陷。VM 的槽位化本身不改变单 TON 程序的任何数值：编译期 E2007 保证每个 T 地址只绑定一处 TON，因此两者在合法程序上完全等价。
- 依据：微场景 timer-instance-isolation：T0（1s）与 T1（3s）互不污染；重复绑定场景：编译报 E2007 且 ir=null、VM 拒绝执行（运行期不可能互相覆盖）；四个模板的 T 区对拍差异为 0。

### Q-01　Q 区双缓冲保持不变（防止"顺手改坏"）

- 现象：线圈写入本扫描映像、扫描末提交，触点读到上一扫描末的映像。
- 判定：两条路径必须完全一致，不需要修正。
- 依据：微场景 q-double-buffer：同时按下两路互锁按钮时两输出同亮一拍，VM / 旧引擎 / legacy-m1 三者一致；模板对拍里 Q 区的差异全部出现在"M 被同扫描读取"的下游梯级，把 M 换成单映像参照后 Q 区差异归零——双缓冲机制本身没有被改动。

### I-01　I 区扫描头锁存保持不变

- 现象：同一扫描内所有触点读到同一份输入映像，外部写入排队到下一扫描。
- 判定：两条路径必须完全一致，不需要修正。
- 依据：微场景 i-scan-head-latch：同一输入的常开/常闭输出始终互补；模板对拍中 I 区差异数为 0。

### MON-01　监视层 elementStates：短路支路的显示补全

- 现象：并联组按文档用 JMPC 短路求值，命中后后续支路的触点指令不会执行；旧引擎则把所有支路都算一遍。
- 判定：VM 正确（执行语义不变），只是对"没有执行记录"的触点在扫描末用位值补齐监视状态，避免监视层出现"实际导通但显示断开"的假象。
- 依据：执行到的触点按当时位值记录；被短路跳过的触点用扫描末映像补齐。相对旧引擎的 elementStates 差异只出现在 M 被同扫描读取的下游梯级（conveyor r5/r6、traffic r12），换成"M 单映像"参照后逐元件差异归零。

## 5. 语义微场景

| 场景 | 扫描 | 差异 | 判定 | 说明 |
| --- | --- | --- | --- | --- |
| M 区单映像：本扫描写、本扫描读 | 2 | 0 | VM 符合目标语义 | VM vs 旧引擎：Y=1 / elementStates=2 / rungStates=1；VM vs 旧引擎+M单映像：0 条 |
| Q 区双缓冲：同时按下两路按钮时两输出同亮一拍 | 3 | 0 | VM 符合目标语义 | VM vs 旧引擎：0 条；VM vs 旧引擎+M单映像：0 条；与旧引擎无差异 |
| I 区扫描头锁存：同一扫描内一次输入的两种逻辑互补 | 6 | 0 | VM 符合目标语义 | VM vs 旧引擎：0 条；VM vs 旧引擎+M单映像：0 条；与旧引擎无差异 |
| 手机远程强制 I 点：下一扫描进入 VM 输入映像 | 1 | 0 | VM 符合目标语义 | VM vs 旧引擎：0 条；VM vs 旧引擎+M单映像：0 条；与旧引擎无差异 |
| 定时器实例隔离：T0 / T1 各自计时互不覆盖 | 35 | 0 | VM 符合目标语义 | VM vs 旧引擎：0 条；VM vs 旧引擎+M单映像：0 条；与旧引擎无差异 |
| 同一 T 地址被两个 TON 绑定 → E2007，VM 拒绝执行 | 0 | 0 | 编译期拦截，运行期不会互相覆盖 | 诊断：E2007；ir=null；程序=null |

## 6. 单步 / 复位 / 暂停 / 急停

| 行为 | 扫描 | 差异 | 判定 | 证据 |
| --- | --- | --- | --- | --- |
| 单步（暂停态下执行一次扫描） | 4 | 0 | 两条路径行为一致 | VM: scan=4 status=paused Y=05 M=0 T=T0:300,T1:0；旧引擎: scan=4 status=paused Y=05 M=0 T=T0:300,T1:0 |
| 复位（清输出 / 定时器归零） | 0 | 0 | 两条路径行为一致 | VM: scan=0 status=idle Y=- M=- T=T0:0,T1:0；旧引擎: scan=0 status=idle Y=- M=- T=T0:0,T1:0 |
| 暂停 / 继续（暂停期不推进扫描） | 4 | 0 | 两条路径行为一致 | VM: scan=4 status=running Y=05 M=0 T=T0:300,T1:0；旧引擎: scan=4 status=running Y=05 M=0 T=T0:300,T1:0 |
| 急停锁存（RUN / STEP / RESET 均不解除） | 0 | 0 | 两条路径行为一致 | VM: scan=0 status=idle Y=- M=- T=T0:0,T1:0；旧引擎: scan=0 status=idle Y=- M=- T=T0:0,T1:0 |

## 7. 可复现性

| 场景 | 扫描 | 差异 | 判定 | 证据 |
| --- | --- | --- | --- | --- |
| motor-forward-reverse 可复现性（两次编译 + 两次 100 扫描） | 100 | 0 | 指纹与轨迹完全一致 | 指纹 fnv1a32:90adfd13（两次一致）；产物可执行；终态扫描 100/100 |
| conveyor-delay-stop 可复现性（两次编译 + 两次 100 扫描） | 100 | 0 | 指纹与轨迹完全一致 | 指纹 fnv1a32:8447c383（两次一致）；产物可执行；终态扫描 100/100 |
| traffic-light 可复现性（两次编译 + 两次 100 扫描） | 100 | 0 | 指纹与轨迹完全一致 | 指纹 fnv1a32:8fe58778（两次一致）；产物可执行；终态扫描 100/100 |
| broken-interlock 可复现性（两次编译 + 两次 100 扫描） | 100 | 0 | 指纹与轨迹完全一致 | 指纹 fnv1a32:07b07c2f（两次一致）；编译不通过（仅比对诊断指纹，运行走回退）；终态扫描 100/100 |

## 8. 性能

| 引擎 | avg | p95 | max | min | 样本 |
| --- | --- | --- | --- | --- | --- |
| VM | 0.228 ms | 0.295 ms | 1.115 ms | 0.182 ms | 200 |
| 旧引擎 | 0.207 ms | 0.363 ms | 0.563 ms | 0.178 ms | 200 |

- 夹具：64 梯级 × 16 元件（2240 条 IR 指令）；编译一次 22.91 ms（编译产物按项目引用缓存，扫描期不重编译），指纹 `fnv1a32:4e594321`。
- 预算：VM 单次扫描 ≤ 8 ms；实测 avg 0.228 ms / p95 0.295 ms / max 1.115 ms。

## 9. 结论

- VM 与「旧引擎 + M 单映像」参照在全部模板、微场景、行为场景、可复现性场景上零偏差（参照差异 0 条）。
- 与旧引擎的全部差异均归类为 M 区单映像修正（旧引擎双缓冲），没有为了让对拍"全绿"而把旧语义带回 VM。
- 单步 / 复位 / 暂停 / 急停锁存的行为在两条路径上完全一致；急停锁存不会被 RUN / STEP / RESET 解除。
- 定时器（T 区）在整个对拍中差异为 0：实例槽与旧的地址键在合法程序上等价，重复绑定由 E2007 拦截。
