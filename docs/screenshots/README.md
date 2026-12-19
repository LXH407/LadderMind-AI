# 截图索引 · LadderMind AI

> 本目录所有 PNG 均由脚本在**当前版本**的实际运行界面上生成，不是设计稿或手绘。
> 生成方式：`npm run build && npx vite preview --port 4177`，再运行 `node scripts/shots-*.mjs` / `node scripts/gateway-e2e.mjs`（网关 6 张自带 stub + 无头 Chrome）。
> 原始验收记录：[gateway-e2e-result.json](gateway-e2e-result.json)；视频关键帧在 `docs/video/keyframes/`。

## 1. 工作台、布局与地址约定（10）

| 截图 | 说明 |
| --- | --- |
| [desktop-1366x768.png](desktop-1366x768.png) | 桌面四窗口全貌（1366×768）：梯形图 / 仿真 / Copilot / 变量表 |
| [desktop-running.png](desktop-running.png) | 运行中的四区联动：扫描头、导电梯级、得电线圈、变量表高亮 |
| [compact-1200x800.png](compact-1200x800.png) | 紧凑布局（900–1365px）：右侧分区切换，四区信息不丢失 |
| [capacity-64-rungs.png](capacity-64-rungs.png) | 64 梯级上限 + 16 元件长梯级（运行 / 暂停 / 删除可用） |
| [parallel-branches.png](parallel-branches.png) | 并联支路渲染：`I0.0 ∥ Q0.0` 自锁 |
| [address-iec-iq.png](address-iec-iq.png) | 默认地址约定：变量表 / 元件 / 仿真统一 I/Q/M |
| [address-legacy-xy.png](address-legacy-xy.png) | 顶栏切到 X/Y：同一份工程换显示，数据不变 |
| [address-input-normalized.png](address-input-normalized.png) | 输入 `X1` 自动归一化为 `I0.1` |
| [settings-plc-mode.png](settings-plc-mode.png) | 设置页：适配器三态、网关 / 串口参数、连接测试、最近错误 |
| [import-export.png](import-export.png) | 项目 JSON 导入导出与校验提示 |

## 2. 规则、AI 与教学闭环（6）

| 截图 | 说明 |
| --- | --- |
| [copilot-demo-mode.png](copilot-demo-mode.png) | Copilot 演示模式：无 Key 的结构化卡片输出 |
| [copilot-diff-preview.png](copilot-diff-preview.png) | Diff 预览：梯级级 before/after + 逐条勾选 + 一键应用 |
| [blindbox-running.png](blindbox-running.png) | 故障盲盒训练中：静默状态条、教练追问、根因表单 |
| [blindbox-debrief.png](blindbox-debrief.png) | 排障复盘：四维评分 + 时间线 + 导出 |
| [tutor-dialog.png](tutor-dialog.png) | 反向苏格拉底导师：AI 扮演学不懂的同学追问 |
| [tutor-blindspot-card.png](tutor-blindspot-card.png) | 导师生成的盲区卡片与档案 |

## 3. 编译器与工程视图（6）

| 截图 | 说明 |
| --- | --- |
| [engineering-listing.png](engineering-listing.png) | 指令表：地址 / POU / 操作码 / 操作数 / 区可见性注释 / 来源梯级（电机模板 62 行） |
| [engineering-xref.png](engineering-xref.png) | 交叉引用：Q0.0 的读 / 写 / 标注与引用梯级，只读 / 只写 / 未使用过滤 |
| [engineering-memory.png](engineering-memory.png) | 内存映射：各区容量 / 已用 / 实例槽 / 临时槽 / 总字节 |
| [engineering-versions.png](engineering-versions.png) | 版本比较：梯级 + 变量差异摘要与元件级 before/after |
| [engineering-mobile.png](engineering-mobile.png) | 手机端工程面板（390×844）：全屏、44px 命中区、无横向溢出 |
| [listing-pou-filter.png](listing-pou-filter.png) | 指令表的 POU 列与按 POU 过滤 |

## 4. 多 POU 与功能块（7）

| 截图 | 说明 |
| --- | --- |
| [pou-list.png](pou-list.png) | POU 列表：MAIN 与 FB_MotorRev、类型徽标、新建 / 重命名 / 删除 |
| [pou-local-variables.png](pou-local-variables.png) | 局部变量表：VAR_INPUT / VAR_OUTPUT / VAR / VAR_TEMP 分组与实例路径 |
| [fb-editor-call.png](fb-editor-call.png) | 功能块编辑：梯级内 `revDelay : TON` 调用元件 |
| [fb-two-instances.png](fb-two-instances.png) | 两实例状态：`Q0.0=1 / Q0.2=1`，互不影响 |
| [fb-single-step-trace.png](fb-single-step-trace.png) | 单步跨 POU：调用轨迹显示进入 / 返回 MAIN 与 FB 第 N 梯级 |
| [xref-cross-pou.png](xref-cross-pou.png) | 跨 POU 交叉引用：每条引用标注 POU，可按 POU 过滤 |
| [mobile-pou-switch.png](mobile-pou-switch.png) | 手机端切换 POU（390×844）：44px 控件、无横向溢出 |

## 5. ST 语言前端（8）

| 截图 | 说明 |
| --- | --- |
| [st-editor.png](st-editor.png) | ST 编辑器：页签切换、行号、等宽文本域、0 error / 0 warning |
| [st-editor-valid.png](st-editor-valid.png) | ST 体编译通过状态（可保存并编译） |
| [st-diagnostics.png](st-diagnostics.png) | 语法错误：错误行红色高亮 + 诊断列表「IF 缺少 THEN」与行列号 |
| [st-template-run.png](st-template-run.png) | ST 模板运行：启动后 `Q0.0=1`、故障后 `Q0.1=1` |
| [ld-to-st-diff.png](ld-to-st-diff.png) | LD → ST 转换 Diff 预览（确认后才切换体语言） |
| [ld-to-st-converted.png](ld-to-st-converted.png) | 转换完成：ST 体生效、原梯形图保留 |
| [st-equivalence.png](st-equivalence.png) | ST / LD 等价性对拍：31 个扫描全 YES、93/93 断言通过 |
| [st-mobile.png](st-mobile.png) | 手机端 ST（390×844）：无横向溢出、控件 ≥44px |

## 6. 数组与 UDT（8）

| 截图 | 说明 |
| --- | --- |
| [recipe-template.png](recipe-template.png) | 配方模板运行：X0/X1 选配方，QW0/QW1 输出温度 / 时间 |
| [variables-array-expanded.png](variables-array-expanded.png) | 变量表展开全局数组 `MW20[0..3]`，逐元素实时值 |
| [udt-declaration.png](udt-declaration.png) | 局部变量页签内的 TYPE（UDT）声明编辑 |
| [udt-field-tree.png](udt-field-tree.png) | UDT 数组字段树（`recipes[0].temp / .time`） |
| [st-array-access.png](st-array-access.png) | ST 数组访问：`buf[3]`、`recipes[sel].temp` |
| [ld-array-operand.png](ld-array-operand.png) | 梯形图元件属性：运算目标 `buf[3]`（常量下标通过校验） |
| [array-oob-diagnostic.png](array-oob-diagnostic.png) | 数组越界诊断：`buf[9]` → E6026 中文提示 |
| [mobile-array-expanded.png](mobile-array-expanded.png) | 手机端展开数组 / UDT：无横向溢出、控件 44px |

## 7. 语言视图 FBD / IL 与功能块库（7）

| 截图 | 说明 |
| --- | --- |
| [fbd-motor.png](fbd-motor.png) | FBD · 电机模板：触点块 / OR 汇合块 / 线圈汇点块，列对齐无交叉 |
| [fbd-multi-instance.png](fbd-multi-instance.png) | FBD · 多实例：FB 调用块显示 `FB_MotorRev · motorA` 与引脚 |
| [fbd-64-rungs.png](fbd-64-rungs.png) | 57 梯级工程的 FBD 全览（`适应` 后首帧 23–32ms） |
| [fbd-mobile.png](fbd-mobile.png) | 手机端 FBD（390×844）：语言页签可见、画布可缩放 |
| [il-view.png](il-view.png) | IL 视图（只读）：`CAL / MOVE / LD / AND / JMPC / OUT` 与指令表逐行对应 |
| [library-list.png](library-list.png) | 功能块库列表：名称 / 版本 / 来源 / FB·UDT 数量 / 指纹 / 引用徽标 |
| [library-conflict.png](library-conflict.png) | 库导入冲突：覆盖 / 另存为新版本 / 取消 三选项与差值说明 |

## 8. 指令集 v1：计数器 / 比较 / 运算 / 字区（12）

| 截图 | 说明 |
| --- | --- |
| [v1-box-counting-running.png](v1-box-counting-running.png) | 装箱计数模板运行：C0 计到 10、Q0.0 满箱报警 |
| [v1-counter-table-c.png](v1-counter-table-c.png) | 变量表「C 计数」筛选：C0（CV=10）与 C0.Q |
| [v1-word-table.png](v1-word-table.png) | 变量表「字区」筛选：MW0 累计 20 件 |
| [v1-counter-inspector.png](v1-counter-inspector.png) | 计数器属性面板：预设值 / 复位输入 / 运行时 CV·PV·Q |
| [v1-compare-inspector.png](v1-compare-inspector.png) | 比较触点属性面板：`MW0 >= 20` |
| [v1-math-inspector.png](v1-math-inspector.png) | 运算块属性面板：`MW0 := MW0 + 10` |
| [v1-st-code-card-detail.png](v1-st-code-card-detail.png) | 代码卡 ST：`CTU(C0, CU := I0.0, RESET := M0.1, PV := 10);` |
| [v1-st-code-card-detail-math.png](v1-st-code-card-detail-math.png) | 代码卡 ST：`MW0 := MW0 + 10;` 与 `IF NOT C0.Q AND M0.1 THEN` |
| [v1-st-code-card-detail-bottom.png](v1-st-code-card-detail-bottom.png) | 代码卡 ST：`IF MW0 >= 20 THEN` 比较触点 |
| [v1-mobile-counter-edit.png](v1-mobile-counter-edit.png) | 手机端计数器编辑：44px 命中区、无横向溢出 |
| [v1-mobile-compare-edit.png](v1-mobile-compare-edit.png) | 手机端比较触点编辑 |
| [v1-mobile-math-edit.png](v1-mobile-math-edit.png) | 手机端运算块编辑 |

## 9. 指令集 v2：定时器族 / 数学转换 / PID（16）

| 截图 | 说明 |
| --- | --- |
| [v2-tof-waveform.png](v2-tof-waveform.png) | TOF 断电延时波形：停止后输出再保持 3s |
| [v2-tof-off-delay.png](v2-tof-off-delay.png) | TOF 延时窗口内：T0 剩余时间与 Y0 仍为 true |
| [v2-tp-single-pulse.png](v2-tp-single-pulse.png) | TP 单脉冲：输入断开后脉冲仍保持 PT 宽度 |
| [v2-tp-pulse-panel.png](v2-tp-pulse-panel.png) | TP 脉冲面板：脉宽与剩余时间 |
| [v2-tonr-hold-reset.png](v2-tonr-hold-reset.png) | TONR 断电保持与复位清零 |
| [v2-math-conversions.png](v2-math-conversions.png) | MOD / NEG / ABS / CONV / SHL / ROL 可见用例数值 |
| [v2-pid-convergence.png](v2-pid-convergence.png) | PID 恒温箱收敛：PV 由 25.4℃ 跟随 SP=60℃ |
| [v2-pid-convergence-panel.png](v2-pid-convergence-panel.png) | PID 面板：SP / PV / MV 与 P / I / D 分项 |
| [v2-pid-output-limit.png](v2-pid-output-limit.png) | PID 输出限幅：outMax=40 时 MV 钳在 40 并标记「限幅」 |
| [v2-pid-manual.png](v2-pid-manual.png) | PID 手动模式：MV 固定为手动值 20 |
| [v2-pid-manual-panel.png](v2-pid-manual-panel.png) | PID 手动 / 自动状态面板 |
| [v2-pid-inspector.png](v2-pid-inspector.png) | PID 属性面板：Kp / Ki / Kd、采样时间、PV / SP / MV |
| [v2-pid-inspector-panel.png](v2-pid-inspector-panel.png) | PID 属性面板：输出限幅与自动切换位 |
| [v2-pid-inspector-bottom.png](v2-pid-inspector-bottom.png) | PID 属性面板：MV、自动位、手动输出值 |
| [v2-blindbox-address.png](v2-blindbox-address.png) | 盲盒地址归一化：I0.0 与 X0 都接受并回显同一规范地址 |
| [v2-mobile-v2-components.png](v2-mobile-v2-components.png) | 手机端新元件选择器：28 项、44px 命中区、无横向溢出 |

## 10. 手机端与远程（7）

| 截图 | 说明 |
| --- | --- |
| [mobile-ladder-edit.png](mobile-ladder-edit.png) | 手机端梯形图编辑：与桌面共用同一份项目数据 |
| [mobile-long-rung.png](mobile-long-rung.png) | 手机端 16 元件长梯级：梯级内横向滚动，页面无横向溢出 |
| [mobile-remote-390x844.png](mobile-remote-390x844.png) | 手机远程端：连接状态、配对码入口、运行控制、操作日志 |
| [mobile-remote-connected.png](mobile-remote-connected.png) | 手机端配对成功后的远程 HMI（变量监控 + 控制 + 急停） |
| [mobile-variables-390x844.png](mobile-variables-390x844.png) | 手机变量监控：变量表滚动与状态标签 |
| [pairing-desktop.png](pairing-desktop.png) | 电脑端配对弹窗：6 位配对码 + 二维码 + 连接日志 |
| [estop-audit.png](estop-audit.png) | 急停后的两端横幅与审计记录（来源 / 扫描号 / 得电输出） |

## 11. 网关适配器链路（6）

| 截图 | 说明 |
| --- | --- |
| [gateway-settings-connected.png](gateway-settings-connected.png) | 设置页填写网关地址 / 端口并连接成功：顶栏「真实 PLC 网关 · 已连接」 |
| [gateway-settings-test.png](gateway-settings-test.png) | 连接测试：区分「无响应 / 协议错误」 |
| [gateway-connected-io.png](gateway-connected-io.png) | 网关连接后 I/O 读写可用 |
| [gateway-fallback.png](gateway-fallback.png) | 停掉网关后自动回退：顶栏「已回退」+ 设置页回退横幅写明原因 |
| [gateway-reconnect.png](gateway-reconnect.png) | 网关重启后手动「重新连接」成功 |
| [gateway-stub-log-and-status.png](gateway-stub-log-and-status.png) | 同屏：前端状态条 + stub 日志（连接 / 读输入 / 写输出 / 断开 / 重启） |

> 网关截图对应 `node scripts/gateway-e2e.mjs` 的 21 条断言；它验证的是**适配器契约**，不是厂商协议。原始结果见 [gateway-e2e-result.json](gateway-e2e-result.json)。
