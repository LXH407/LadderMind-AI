# 规则引擎检查报告

> 本文件由 `npm run rules:check`（`scripts/rules-check.mjs`）自动生成，数据来自当前模板与内置规则，禁止手工修改数据表。

- 生成时间：2026-12-19T10:13:55.897Z
- 内置规则：16 条
- 回归模板：电机正反转互锁、传送带延时停止、皮带延时停止（TOF/TP）、恒温箱 PID 调温、指令实验台（v2 运算 / TONR）、交通灯循环、装箱计数与满箱报警、错误示例：缺少互锁 / 双线圈
- 断言：23 / 23 通过

## 1. 规则清单

| ruleId | 名称 | 级别 | 自动修复 | 说明 |
| --- | --- | --- | --- | --- |
| double-coil | 双线圈冲突 | error | 是 | 同一输出地址在多个梯级被线圈 / 置位 / 复位写入。PLC 每个扫描周期按梯形图顺序执行，后写会覆盖前写，输出会「闪一下又灭」。 |
| missing-interlock | 正反转缺少互锁 | error | 是 | 同一对被控输出（如 Y0 正转 / Y1 反转）的梯级中没有串联对方地址的常闭触点，正反转接触器可能同时得电造成相间短路。 |
| undefined-address | 未定义地址 | warning | 是 | 梯级中的元件引用了变量表中不存在的地址，仿真、变量监控与手机远程都无法解析该地址。 |
| duplicate-address | 重复地址 | error | 否 | 变量表中同一地址被定义多次，地址索引只能命中第一条，监控值与强制值可能与用户看到的不一致。 |
| timer-not-reset | 定时器未复位 | warning | 否 | TON 的使能条件恒为真或完成位没有任何下游引用时，计时到达后不会复位，下一周期无法重新开始计时，延时逻辑会「卡死」。 |
| type-mismatch | 类型不匹配 | error | 否 | 元件用法与变量类型不一致：普通线圈写输入 / 定时器地址、TON 使用非 T 区地址等，仿真与真实 PLC 都会报错或产生不可预期行为。 |
| dead-logic | 死逻辑 | warning | 否 | 梯级条件恒为假或没有输出元件，导致该段逻辑永远不会执行；常见于同一地址的常开与常闭触点误串联。 |
| counter-not-reset | 计数器未复位 | warning | 否 | CTU / CTD / CTUD 没有配置复位输入，或复位输入没有任何写入元件驱动时，计数到达预设值后不会归零，完成位会一直保持，循环计数失效。 |
| compare-type-mismatch | 比较操作数类型不匹配 | warning | 否 | 比较触点两侧类型族不一致（REAL 与整数、BOOL 与数值）时，运行期会发生隐式转换，比较结果可能与工艺预期不符。 |
| word-address-undeclared | 字地址越界 / 未声明 | warning | 否 | 比较触点 / 运算块引用的字地址超出 MW 32 字、IW/QW 8 字容量，或没有在变量表声明，变量表与远程端将无法读到该值。 |
| pid-output-mapping | PID 输出未映射 / 越界 | warning | 否 | PID 的输出限幅非法、MV 写到只读 IW，或 MV 写入后没有任何比较 / 输出引用时，PID 即使收敛也不会影响被控对象，现场表现为「调了没反应」。 |
| timer-type-mismatch | 定时器类型与用途不匹配 | warning | 否 | TOF / TP / TONR 与 TON 的完成位语义不同；在驱动梯级之前读取完成位、TP 脉宽小于扫描步长、TONR 缺少复位，都会让延时行为与预期不符。 |
| array-index-bounds | 数组下标越界 | error | 否 | 常量下标必须落在 ARRAY[lo..hi] 声明范围内；越界会在编译期报 E6026。 |
| udt-field-check | UDT 字段 / 初始化检查 | warning | 否 | UDT 字段必须存在；声明的 UDT 变量至少要被写入一次，否则运行期值为 0。 |
| st-address-declared | ST 地址未声明 | error | 否 | ST 体中引用的 X/Y/M/T/C/IW/QW/MW 地址必须先在变量表声明，否则仿真会忽略该地址。 |
| st-unused-variable | ST 未使用变量 | info | 否 | ST POU 的 VAR / VAR_TEMP / VAR_INPUT 声明后未被引用，通常是重构残留。 |

## 2. 模板检出矩阵

| ruleId | 电机正反转互锁 | 传送带延时停止 | 皮带延时停止（TOF/TP） | 恒温箱 PID 调温 | 指令实验台（v2 运算 / TONR） | 交通灯循环 | 装箱计数与满箱报警 | 错误示例：缺少互锁 / 双线圈 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| double-coil | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| missing-interlock | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| undefined-address | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| duplicate-address | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| timer-not-reset | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| type-mismatch | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| dead-logic | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| counter-not-reset | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| compare-type-mismatch | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| word-address-undeclared | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| pid-output-mapping | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| timer-type-mismatch | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| array-index-bounds | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| udt-field-check | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| st-address-declared | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| st-unused-variable | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

## 3. 错误示例（broken-interlock）实际检出

| # | ruleId | 级别 | 梯级 | 地址 | 标题 | 原因 | 修复建议 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | missing-interlock | error | 1 | Y0 | Y0 / Y1 缺少互锁 | 梯级 1（COIL Y0）缺少 NC Y1 触点；梯级 3（COIL Y0）缺少 NC Y1 触点；梯级 2（COIL Y1）缺少 NC Y0 触点。任一侧得电时另一侧仍可能被启动，接触器同时闭合会导致主回路短路。 | 在梯级 1 的 Y0 线圈前串联 NC Y1；在梯级 3 的 Y0 线圈前串联 NC Y1；在梯级 2 的 Y1 线圈前串联 NC Y0，并在各梯级都保留停止回路。 |
| 2 | double-coil | error | 3 | Y0 | Y0 双线圈冲突（2 处写入） | 地址 Y0 在梯级 1、3 被 2 个 COIL 重复驱动；按扫描顺序以梯级 3 为准，前面 1 个线圈的运算结果会被覆盖。 | 合并为单一线圈驱动，或改用 SET/RESET 成对指令；若确认采用「后写覆盖」语义，可删除前 1 个被覆盖的线圈梯级。 |
| 3 | timer-not-reset | warning | 4 | T0 | T0 完成后未复位 | 梯级 4 的 TON T0 使能条件为 NO Y1，但全项目没有任何梯级引用 T0 的完成位，计时到达后既没有复位路径，也没有下游动作。 | 用 NO T0 驱动下游输出，并在使能回路串联 NC T0 形成自复位（或增加一条 T0 → RESET 使能位的梯级）。 |

### 未在该示例中触发的规则

- `undefined-address`（未定义地址）：错误示例不含此类缺陷，检出证据见第 5 节夹具。
- `duplicate-address`（重复地址）：错误示例不含此类缺陷，检出证据见第 5 节夹具。
- `type-mismatch`（类型不匹配）：错误示例不含此类缺陷，检出证据见第 5 节夹具。
- `dead-logic`（死逻辑）：错误示例不含此类缺陷，检出证据见第 5 节夹具。
- `counter-not-reset`（计数器未复位）：错误示例不含此类缺陷，检出证据见第 5 节夹具。
- `compare-type-mismatch`（比较操作数类型不匹配）：错误示例不含此类缺陷，检出证据见第 5 节夹具。
- `word-address-undeclared`（字地址越界 / 未声明）：错误示例不含此类缺陷，检出证据见第 5 节夹具。
- `pid-output-mapping`（PID 输出未映射 / 越界）：错误示例不含此类缺陷，检出证据见第 5 节夹具。
- `timer-type-mismatch`（定时器类型与用途不匹配）：错误示例不含此类缺陷，检出证据见第 5 节夹具。
- `array-index-bounds`（数组下标越界）：错误示例不含此类缺陷，检出证据见第 5 节夹具。
- `udt-field-check`（UDT 字段 / 初始化检查）：错误示例不含此类缺陷，检出证据见第 5 节夹具。
- `st-address-declared`（ST 地址未声明）：错误示例不含此类缺陷，检出证据见第 5 节夹具。
- `st-unused-variable`（ST 未使用变量）：错误示例不含此类缺陷，检出证据见第 5 节夹具。

## 4. 修复器验证（应用补丁后重跑规则）

| ruleId | 修复前 | 补丁 op 数 | 修复后 | 幂等（二次修复） |
| --- | --- | --- | --- | --- |
| double-coil | 1 | 1 | 0 | 返回 undefined |
| missing-interlock | 1 | 3 | 0 | 返回 undefined |
| undefined-address | 1 | 1 | 0 | 返回 undefined |

## 5. 修复补丁样例（AIDiff，仅生成不写入）

每个补丁的 `ops[].before` / `ops[].after` 均为**完整梯级或变量快照**，Diff 预览可直接渲染；应用需走统一 Diff 确认流程。

| ruleId | 补丁标题 | 说明 | 补丁操作 |
| --- | --- | --- | --- |
| missing-interlock | 为 Y0/Y1 补充互锁触点 | 在 3 个缺少互锁的梯级中串联对方常闭触点，防止正反转接触器同时得电。 | modify rung:broken-interlock-r1 — 梯级 1：在 COIL Y0（元件 broken-interlock-r1-e2）前插入 NC Y1（新元件 broken-interlock-r1-fix-nc-y1，第 2 个元件）<br>modify rung:broken-interlock-r3 — 梯级 3：在 COIL Y0（元件 broken-interlock-r3-e2）前插入 NC Y1（新元件 broken-interlock-r3-fix-nc-y1，第 2 个元件）<br>modify rung:broken-interlock-r2 — 梯级 2：在 COIL Y1（元件 broken-interlock-r2-e2）前插入 NC Y0（新元件 broken-interlock-r2-fix-nc-y0，第 2 个元件） |
| double-coil | 消除 Y0 的双线圈冲突 | 按扫描顺序保留梯级 3 的 Y0 线圈作为唯一驱动，删除 1 个被覆盖的重复线圈梯级；应用前请确认被删梯级没有工艺含义。 | remove rung:broken-interlock-r1 — 删除梯级 1：其 COIL Y0（元件 broken-interlock-r1-e2）会被梯级 3 的写入覆盖 |
| undefined-address | 补全未定义地址 Y5 | 变量表缺少 Y5，按地址区推断为 输出 / BOOL，新增后元件引用即可解析。 | add variable:rulefix-y5 — 新增变量 Y5：输出 Y5（规则补全）（BOOL / 输出） |

## 6. 每条规则的检出证据

| ruleId | 来源 | 检出条数 | 定位（梯级 / 地址） | 标题 |
| --- | --- | --- | --- | --- |
| double-coil | 模板 broken-interlock | 1 | 梯级 3 / Y0 | Y0 双线圈冲突（2 处写入） |
| missing-interlock | 模板 broken-interlock | 1 | 梯级 1 / Y0 | Y0 / Y1 缺少互锁 |
| undefined-address | 夹具 fixture-undefined | 1 | 梯级 1 / Y5 | 未定义地址 Y5 |
| duplicate-address | 夹具 fixture-duplicate | 1 | 梯级 - / Y0 | Y0 重复定义 2 次 |
| timer-not-reset | 夹具 fixture-timer | 1 | 梯级 1 / T0 | T0 无使能条件 |
| type-mismatch | 夹具 fixture-type | 3 | 梯级 1 / X0；梯级 2 / T0；梯级 3 / Y0 | 对输入 X0 做线圈写入 |
| dead-logic | 夹具 fixture-dead | 2 | 梯级 1 / X0；梯级 2 / - | 梯级 1 条件恒为假 |
| counter-not-reset | 夹具 fixture-counter-no-reset | 1 | 梯级 1 / C0 | C0 未配置复位输入 |
| compare-type-mismatch | 夹具 fixture-compare-type | 1 | 梯级 1 / MW0/MW1 | 比较 MW0 >= MW1 类型不一致 |
| word-address-undeclared | 夹具 fixture-word-undeclared | 1 | 梯级 1 / MW9 | MW9 未在变量表声明 |
| pid-output-mapping | 夹具 fixture-pid-mapping | 2 | 梯级 1 / PID0；梯级 1 / IW1 | PID0 输出限幅非法 |
| timer-type-mismatch | 夹具 fixture-timer-type | 1 | 梯级 2 / T0 | T0（TOF）完成位在驱动前被读取 |

## 7. 性能

| 规模 | 元件总数 | 采样次数 | min | avg | p95 | max | 预算 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 规则检查 64 梯级 × 16 元件 | 1024 | 30 | 1.32ms | 2.04ms | 3.67ms | 6.82ms | < 20ms |
| 扫描引擎 64 梯级 × 16 元件 | 1024 | 30 | 0.348ms | 0.510ms | 0.712ms | 1.206ms | < 8ms |

> 地址约定：内部统一保存规范地址 X/Y/M/T/C，界面默认按 I/Q/M 显示（X0 ↔ I0.0、Y0 ↔ Q0.0、M0 ↔ M0.0、T0 ↔ T0），可切换到 X/Y 显示；两种写法共用同一套规则判定。

## 8. 断言明细

| 断言 | 结果 | 说明 |
| --- | --- | --- |
| 规则注册完整 | PASS | 注册 16 条 / 内置 16 条 |
| 错误示例检出双线圈冲突 | PASS | double-coil 1 条 |
| 错误示例检出缺少互锁 | PASS | missing-interlock 1 条 |
| 正转示例不误报缺少互锁 | PASS | missing-interlock 0 条 |
| 模板无未定义地址误报 | PASS | 8 / 8 模板 undefined-address = 0 |
| 默认模板零问题 | PASS | motor-forward-reverse 共 0 条 |
| 全部规则均可检出 | PASS | 12 / 12 规则在模板或夹具上检出 |
| 错误示例：double-coil 修复后问题消失 | PASS | 修复前 1 条 → 修复后 0 条 |
| 错误示例：double-coil 修复器幂等 | PASS | 二次修复返回 undefined |
| 错误示例：missing-interlock 修复后问题消失 | PASS | 修复前 1 条 → 修复后 0 条 |
| 错误示例：missing-interlock 修复器幂等 | PASS | 二次修复返回 undefined |
| 未定义地址夹具：undefined-address 修复后问题消失 | PASS | 修复前 1 条 → 修复后 0 条 |
| 未定义地址夹具：undefined-address 修复器幂等 | PASS | 二次修复返回 undefined |
| 未定义地址修复补全变量 | PASS | Y5 → BOOL / Y |
| 地址映射 X0↔I0.0 / Y0↔Q0.0 / M0↔M0.0 / T0↔T0 | PASS | X0↔I0.0 / X9↔I1.1 / Y0↔Q0.0 / Y12↔Q1.4 / M0↔M0.0 / M9↔M1.1 / T0↔T0 |
| 输入框同时接受 X0 与 I0.0 并归一化 | PASS | X0 → 规范 X0 / 显示 I0.0；I0.2 → 规范 X2 / 显示 I0.2 |
| 非法地址给出明确中文错误 | PASS | I/Q/M 的位号只能是 0–7，例如 I0.0；收到「I0.8」；地址超出范围：I 区仅 I0.0 ~ I2.1（共 18 点）；地址格式应为 I0.0 / Q0.0 / M0.0 / T0 / C0 / MW0（也兼容 X0 / Y0 / M0）；地址不能为空 |
| I/Q 与 X/Y 写法规则判定一致 | PASS | 规范地址序列一致=true；问题签名一致=true（0 条） |
| 并联中再串联 (A·B) ∥ C 求值正确 | PASS | A·B 成立 → 输出=true；A 单独不成立 → 不输出=false；C 单独成立 → 输出=true；两条支路都成立 → 输出=true |
| 数组 / UDT / ST 规则：越界、字段不存在、ST 未声明地址、ST 未使用变量均可检出 | PASS | array-index-bounds, st-address-declared, udt-field-check, st-unused-variable |
| UDT 变量未初始化：warning 而不是静默通过 | PASS | UDT 变量未初始化：MAIN.recipe |
| 性能 64 梯级 × 16 元件 < 20ms | PASS | avg 2.04ms / p95 3.67ms / max 6.82ms |
| 扫描性能 64 梯级 × 16 元件单次 < 8ms | PASS | avg 0.510ms / p95 0.712ms / max 1.206ms |

## 9. 构建验证

- `npm run build`（`tsc --noEmit && vite build`）：交付前实测 **0 error**，`dist/` 产物生成成功。
- 本脚本只负责规则断言与性能采样，不重复执行完整构建；构建结果以交付时实测为准。
