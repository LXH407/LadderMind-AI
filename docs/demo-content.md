# LadderMind AI 演示内容包

> 用途：无 API Key 时的演示模式剧本（`providerId = demo`）、规则引擎验收样本、手机远程旁白、3 分钟评委演示总脚本。
> 口径：所有地址、梯级编号、变量名以 `src/templates/motorForwardReverse.ts`、`src/templates/brokenInterlockExample.ts` 为准；新增地址一律标注「新增」。
> 字段：卡片与 Diff 采用 `docs/design.md` 4.6 / 4.7 的契约，变量与项目字段采用 `src/types/` 的冻结契约。两者与当前代码的差异集中在第 6 节，便于后续阶段对齐。

---

## 0. 基线

### 0.1 三个场景的梯级与变量

| 场景 | 模板 id | 梯级 | 变量表 | 用途 |
| --- | --- | --- | --- | --- |
| 默认示例 | `motor-forward-reverse` | R1–R4 | 9 个：X0/X1/X2/Y0/Y1/Y2/T0/M1/M0 | 对话一、对话二、3 分钟演示 |
| 错误示例 | `broken-interlock` | R1–R4 | 6 个：X0/X1/Y0/Y1/T0/M0 | 第 2 节诊断、3 分钟演示 |
| 对话三新增段 | 插入到默认示例 | R5–R7 | 新增 5 个：X3/X4/Y3/Y4/T1 | 对话三、Diff 插入 |

#### 默认示例：电机正反转互锁（4 梯级）

| 梯级 | 注释 | 元件序列（从左到右） |
| --- | --- | --- |
| R1 | 正转启动：X0 启动，X2 停止（常闭），Y1 反转互锁 | `NO X0 → NC X2 → NC Y1(forward-reverse) → COIL Y0(forward-reverse)` |
| R2 | 反转启动：X1 启动，X2 停止，Y0 正转互锁 | `NO X1 → NC X2 → NC Y0(forward-reverse) → COIL Y1(forward-reverse)` |
| R3 | 正转延时：Y0 得电后开始 3s 计时 | `NO Y0 → TON T0(3000ms)` |
| R4 | 延时到达，点亮运行指示灯 | `NO T0 → COIL Y2` |

| 地址 | 名称 | 类型 | 初值 | 远程状态 |
| --- | --- | --- | --- | --- |
| X0 | 正转启动按钮 | BOOL | 0 | 可远程写 |
| X1 | 反转启动按钮 | BOOL | 0 | 可远程写 |
| X2 | 停止按钮（常闭） | BOOL | 1 | 可远程写 |
| Y0 | 正转接触器 KM1 | BOOL | 0 | 可远程写 |
| Y1 | 反转接触器 KM2 | BOOL | 0 | 可远程写 |
| Y2 | 运行指示灯 HL1 | BOOL | 0 | 已远程操作 |
| T0 | 正转延时确认 | TIMER | 0（预设 3000ms） | 只读 |
| M1 | 正转运行标志 | BOOL | 0 | 只读 |
| M0 | 演示心跳位 | BOOL | 0 | 只读 |

#### 错误示例：缺少互锁 / 双线圈（4 梯级）

| 梯级 | 注释 | 元件序列 |
| --- | --- | --- |
| R1 | 正转启动：缺少 Y1 互锁（错误） | `NO X0 → COIL Y0(forward-reverse)` |
| R2 | 反转启动：缺少 Y0 互锁（错误） | `NO X1 → COIL Y1(forward-reverse)` |
| R3 | 第 3 梯级重复输出 Y0（双线圈） | `NO X1 → COIL Y0(forward-reverse)` |
| R4 | T0 计时完成后没有复位条件（错误） | `NO Y1 → TON T0(3000ms)` |

变量表只有 6 个：X0、X1、Y0、Y1、T0、M0；**没有 X2、Y2、M1**。

#### 对话三新增段（插入默认示例 R4 之后）

| 梯级 | 注释 | 元件序列 |
| --- | --- | --- |
| R5 | 传送带启动：X3 启动，X4 停止（常闭），T1 到达后断开 Y3 | `NO X3 → NC X4 → NC T1 → COIL Y3` |
| R6 | 启动信号保持 5s 后计时到达（延时停止） | `NO X3 → NC X4 → TON T1(5000ms)` |
| R7 | 延时到达，点亮停止完成指示 | `NO T1 → COIL Y4` |

新增变量 5 个：X3 传送带启动按钮、X4 传送带停止按钮（常闭）、Y3 传送带电机、Y4 延时停止完成指示、T1 传送带延时停止。

### 0.2 编号与坐标约定

- 梯级号在界面与文案中是 **1-based**；`rungId = <templateId>-r<n>`，元件 id = `<rungId>-e<m>`，由 `buildProject` 生成。
- Diff 的 `atIndex` 是 **0-based 插入位**：`4` 表示插到第 4 条之后，成为第 5 条。
- `R1`～`R4` 的既有 id 示例：`motor-forward-reverse-r1`、`motor-forward-reverse-r1-e3`；错误示例为 `broken-interlock-r1` 等。
- 本文 JSON 中的时间戳为演示占位（`2026-12-19T10:00:00.000Z` 量级），实现时用 `nowIso()`；`baseUpdatedAt` 取应用前项目的 `updatedAt`。
- 新增段以「新增」标注的地址（X3/X4/Y3/Y4/T1）不属于默认示例，不得在其它剧本中当作既有地址使用。

### 0.3 卡片字段速查

| `cardType` | 中文 | 必备字段 | 底部动作 |
| --- | --- | --- | --- |
| `code` | 代码卡 | `language`、`code`、`convertible`、（可选 `diff`） | 复制 / 转梯形图 / 应用 |
| `diagnosis` | 诊断卡 | `level`、`rungIndex`、`title`、`reason`、`suggestion`、`target`、`ruleId`、（可选 `diff`） | 定位 / 一键修复 |
| `predict` | 预测卡 | `mode`、`title`、`rungSuggestion` 或 `variableSuggestion`、`rationale`、`diff` | 采纳（打开 Diff） |
| `sim-explain` | 仿真解释卡 | `refs`、`conclusion`、`snapshot`、`checkOrder` | 定位变量 |

所有卡片都带公共字段：`id`、`cardType`、`createdAt`、`applyState`（`idle / previewing / applied / rejected`）。

---

## 1. 三组演示对话剧本

### 1.1 对话一：转 ST 并检查互锁

**前置状态**：默认示例《电机正反转互锁》，4 梯级 / 9 变量，仿真「已暂停」，Copilot 徽标「演示模式」。

**用户提问原文**

```json
{
  "id": "msg-demo01-user",
  "role": "user",
  "content": "把当前梯形图转成 ST 并检查互锁",
  "createdAt": "2026-12-19T10:00:02.000Z",
  "status": "complete"
}
```

**AI 回复（正文 + 两张卡）**

```json
{
  "id": "msg-demo01-assistant",
  "role": "assistant",
  "content": "已把当前 4 条梯级转成 ST，变量声明放在最上面，逻辑顺序和左窗口一致。\n\n互锁检查结果：R1 串了 Y1 常闭、R2 串了 Y0 常闭，是一组成对的软件互锁；X2 停止常闭同时串在两条梯级里，没有发现互锁缺失或双线圈。\n\n一个提醒：变量表里的 M1「正转运行标志」当前没有任何梯级使用，需要的话我可以补一条 M1 := Y0 的赋值。",
  "createdAt": "2026-12-19T10:00:03.400Z",
  "providerId": "demo",
  "status": "complete",
  "contextRef": {
    "rungCount": 4,
    "variableCount": 9,
    "simStatus": "paused",
    "focusRungId": null
  },
  "cards": [
    {
      "id": "card-demo01-code",
      "cardType": "code",
      "createdAt": "2026-12-19T10:00:03.100Z",
      "applyState": "idle",
      "language": "st",
      "convertible": false,
      "code": "PROGRAM MotorForwardReverse\nVAR\n  X0 : BOOL;  (* 正转启动按钮 *)\n  X1 : BOOL;  (* 反转启动按钮 *)\n  X2 : BOOL;  (* 停止按钮（常闭，未按下 = TRUE） *)\n  Y0 : BOOL;  (* 正转接触器 KM1 *)\n  Y1 : BOOL;  (* 反转接触器 KM2 *)\n  Y2 : BOOL;  (* 运行指示灯 HL1 *)\n  T0 : TON;   (* 正转延时确认，PT = 3s *)\n  M1 : BOOL;  (* 正转运行标志：变量表已声明，当前梯级未使用 *)\n  M0 : BOOL;  (* 演示心跳位：引擎写入，不参与逻辑 *)\nEND_VAR\n\n(* R1 正转启动：X0 启动，X2 停止（常闭），Y1 反转互锁 *)\nY0 := X0 AND X2 AND NOT Y1;\n\n(* R2 反转启动：X1 启动，X2 停止（常闭），Y0 正转互锁 *)\nY1 := X1 AND X2 AND NOT Y0;\n\n(* R3 正转延时：Y0 得电后开始 3s 计时 *)\nT0(IN := Y0, PT := T#3s);\n\n(* R4 延时到达，点亮运行指示灯 *)\nY2 := T0.Q;\nEND_PROGRAM"
    },
    {
      "id": "card-demo01-diag",
      "cardType": "diagnosis",
      "createdAt": "2026-12-19T10:00:03.200Z",
      "applyState": "idle",
      "level": "info",
      "rungIndex": null,
      "title": "互锁检查通过：R1/R2 成对互锁，停止回路完整",
      "reason": "R1 在 Y0 线圈前串入 Y1 常闭触点，R2 在 Y1 线圈前串入 Y0 常闭触点，互锁成对；X2 常闭同时串在 R1、R2，停止路径完整；Y0、Y1 各只有 1 个线圈，不存在双线圈覆盖。",
      "suggestion": "软件互锁已满足演示；上产线时建议在 KM1/KM2 线圈回路再加硬件互锁（互串对方常闭辅助触点），避免触点粘连导致正反转同时吸合。",
      "target": {
        "rungId": "motor-forward-reverse-r1",
        "elementIds": [
          "motor-forward-reverse-r1-e3",
          "motor-forward-reverse-r1-e4",
          "motor-forward-reverse-r2-e3",
          "motor-forward-reverse-r2-e4"
        ],
        "addresses": ["Y0", "Y1"]
      },
      "ruleId": "missing-interlock"
    }
  ]
}
```

**ST 代码（可读版，与卡片 `code` 字段一致）**

```st
PROGRAM MotorForwardReverse
VAR
  X0 : BOOL;  (* 正转启动按钮 *)
  X1 : BOOL;  (* 反转启动按钮 *)
  X2 : BOOL;  (* 停止按钮（常闭，未按下 = TRUE） *)
  Y0 : BOOL;  (* 正转接触器 KM1 *)
  Y1 : BOOL;  (* 反转接触器 KM2 *)
  Y2 : BOOL;  (* 运行指示灯 HL1 *)
  T0 : TON;   (* 正转延时确认，PT = 3s *)
  M1 : BOOL;  (* 正转运行标志：变量表已声明，当前梯级未使用 *)
  M0 : BOOL;  (* 演示心跳位：引擎写入，不参与逻辑 *)
END_VAR

(* R1 正转启动：X0 启动，X2 停止（常闭），Y1 反转互锁 *)
Y0 := X0 AND X2 AND NOT Y1;

(* R2 反转启动：X1 启动，X2 停止（常闭），Y0 正转互锁 *)
Y1 := X1 AND X2 AND NOT Y0;

(* R3 正转延时：Y0 得电后开始 3s 计时 *)
T0(IN := Y0, PT := T#3s);

(* R4 延时到达，点亮运行指示灯 *)
Y2 := T0.Q;
END_PROGRAM
```

**界面表现**

- 代码卡标题行显示 `ST · 4 梯级`；「复制」可用，「转梯形图」置灰（本卡来源就是梯形图），「应用」置灰（无 `diff`）。
- 诊断卡为 `info` 级绿色，标题「互锁检查通过」；点击卡片后左窗口 R1/R2 的 `NC Y1`、`NC Y0` 高亮 1.2s，`target.addresses` 中的 Y0/Y1 在变量表同步闪烁。
- 回复末尾的 M1 提醒对应变量表 `M1 正转运行标志`；若后续启用「孤立变量」规则，这条应作为 `info` 单独出现，不应把上面的「通过」卡变成 warning。

**变体：若当前加载的是错误示例，同一句提问返回 3 张错误卡**

| 卡片 | `level` | `rungIndex` | 标题 | 对应本文 |
| --- | --- | --- | --- | --- |
| 双线圈 | error | 3 | Y0 双线圈冲突：R1 与 R3 同时驱动 Y0 | 2.2 D1 |
| 缺互锁 | error | 1 | R1 缺少反转互锁：Y1 吸合时仍可启动正转 | 2.2 D2 |
| 缺互锁 | error | 2 | R2 缺少正转互锁：Y0 吸合时仍可启动反转 | 2.2 D3 |

三张卡的完整 JSON 与第 2 节 D1–D3 相同，不在此重复。

---

### 1.2 对话二：为什么 Y0 不亮？

**前置状态**：默认示例，仿真「运行中」，扫描周期 100ms，当前第 128 次扫描。现场操作：按住 X0，但 Y0 不亮；X2 被按下（常闭断开）。

**用户提问原文**

```json
{
  "id": "msg-demo02-user",
  "role": "user",
  "content": "为什么 Y0 不亮？",
  "createdAt": "2026-12-19T10:01:12.000Z",
  "status": "complete"
}
```

**AI 回复（正文 + 仿真解释卡）**

```json
{
  "id": "msg-demo02-assistant",
  "role": "assistant",
  "content": "我抓了第 128 次扫描的快照：X0=1、X2=0、Y1=0。R1 的导通条件是 X0 AND X2 AND NOT Y1，现在卡在 X2 这一项——停止按钮的常闭点在程序里是断开的，所以 Y0 不会输出，和互锁无关。\n\n按这个顺序排查：① X0 是否真为 1 → 正常；② X2 常闭是否为 1 → 当前为 0，就是它；③ Y1 互锁是否误动作 → 当前为 0，排除；④ Y0 是否被后面的梯级覆盖 → 4 条梯级里只有 R1 写 Y0，排除；⑤ T0 只驱动 Y2，与 Y0 无关。\n\n把 X2 恢复为 1（松开停止按钮），Y0 会在下一个扫描周期（≤100ms）内吸合。",
  "createdAt": "2026-12-19T10:01:13.200Z",
  "providerId": "demo",
  "status": "complete",
  "contextRef": {
    "rungCount": 4,
    "variableCount": 9,
    "simStatus": "running",
    "focusRungId": "motor-forward-reverse-r1"
  },
  "cards": [
    {
      "id": "card-demo02-sim",
      "cardType": "sim-explain",
      "createdAt": "2026-12-19T10:01:13.000Z",
      "applyState": "idle",
      "refs": [
        { "address": "X0", "name": "正转启动按钮", "area": "X", "value": true },
        { "address": "X1", "name": "反转启动按钮", "area": "X", "value": false },
        { "address": "X2", "name": "停止按钮（常闭）", "area": "X", "value": false, "key": true },
        { "address": "Y0", "name": "正转接触器 KM1", "area": "Y", "value": false, "key": true },
        { "address": "Y1", "name": "反转接触器 KM2", "area": "Y", "value": false },
        { "address": "T0", "name": "正转延时确认", "area": "T", "value": 0 }
      ],
      "conclusion": "Y0 不亮的原因是停止回路断开，不是互锁：R1 需要 X2=1 才能导通，当前 X2=0。",
      "snapshot": {
        "scanCount": 128,
        "cycleMs": 100,
        "status": "running",
        "capturedAt": "2026-12-19T10:01:12.300Z"
      },
      "checkOrder": [
        { "step": 1, "address": "X0", "value": true, "verdict": "pass", "note": "启动信号为 1，排除按钮未按下或点动失效" },
        { "step": 2, "address": "X2", "value": false, "verdict": "fail", "note": "常闭停止点断开，R1 不导通——命中的原因" },
        { "step": 3, "address": "Y1", "value": false, "verdict": "pass", "note": "反转未运行，互锁触点未动作，排除" },
        { "step": 4, "address": "Y0", "value": false, "verdict": "check", "note": "4 条梯级中只有 R1 写 Y0，不存在后写覆盖" },
        { "step": 5, "address": "T0", "value": 0, "verdict": "pass", "note": "T0 只驱动 Y2，与 Y0 无因果关系" }
      ]
    }
  ]
}
```

**排查顺序（卡内 `checkOrder` 的表格版）**

| 顺序 | 看什么 | 当前值 | 判定 | 说明 |
| --- | --- | --- | --- | --- |
| 1 | X0 正转启动 | 1 | 通过 | 按钮/点动信号正常 |
| 2 | X2 停止（常闭） | 0 | **命中** | R1 的 `NC X2` 不导通，Y0 不可能输出 |
| 3 | Y1 反转输出（互锁） | 0 | 通过 | 互锁未动作，不是互锁问题 |
| 4 | Y0 写入者 | 只有 R1 | 通过 | 无双线圈覆盖 |
| 5 | T0 | 0ms | 通过 | T0 只影响 Y2 |

**界面表现**

- 仿真解释卡顶部是 6 个变量 chip（X0/X1/X2/Y0/Y1/T0），`key=true` 的 X2、Y0 用红色描边；底部一行小字「第 128 次扫描 · 100ms/周期」。
- `checkOrder` 第 2 行标红并带「命中」标签；其余为灰色「排除」。
- 点击 chip `X2` 时左窗口 R1 的 `NC X2` 元件高亮，底部变量表滚动到 X2 行并闪烁一次。

---

### 1.3 对话三：生成传送带延时停止并插入左窗口

**前置状态**：默认示例《电机正反转互锁》，左窗口已有 R1–R4，X0/X1/X2、Y0/Y1/Y2、T0 均已被占用；仿真「已暂停」。

**地址冲突处理**：不覆盖既有地址，新增 X3 启动、X4 停止（常闭）、Y3 传送带电机、Y4 完成指示、T1 延时 5s；插入为 R5–R7。

**用户提问原文**

```json
{
  "id": "msg-demo03-user",
  "role": "user",
  "content": "生成传送带延时停止程序并插入左窗口",
  "createdAt": "2026-12-19T10:05:00.000Z",
  "status": "complete"
}
```

**AI 回复（正文 + 代码卡 + 预测卡）**

```json
{
  "id": "msg-demo03-assistant",
  "role": "assistant",
  "content": "可以。左窗口现在是电机正反转项目，X0/X1/X2、Y0/Y1/Y2、T0 都已被占用，我避开这些地址：用新增的 X3/X4 做启动停止、Y3 做传送带电机、T1 做 5s 延时、Y4 做完成指示，插到 R4 之后，变成 R5–R7。\n\n三段逻辑：X3 启动 Y3；X3 保持 5s 后 T1 到达，R5 里的 NC T1 断开 Y3，实现延时停止；Y4 点亮表示延时已到。要重新启动，先把 X3 点回 0（或按 X4 停止）让 T1 复位。\n\n这是新增内容，我会先给 Diff 预览：左边当前项目、右边应用后，3 条梯级和 5 个变量逐条勾选，你点「应用」才会插入左窗口。",
  "createdAt": "2026-12-19T10:05:02.000Z",
  "providerId": "demo",
  "status": "complete",
  "contextRef": {
    "rungCount": 4,
    "variableCount": 9,
    "simStatus": "paused",
    "focusRungId": "motor-forward-reverse-r4"
  },
  "cards": [
    {
      "id": "card-demo03-code",
      "cardType": "code",
      "createdAt": "2026-12-19T10:05:01.400Z",
      "applyState": "idle",
      "language": "st",
      "convertible": true,
      "code": "(* ===== 新增段：传送带延时停止，插入到 R4 之后 ===== *)\n(* 新增变量声明：X3 启动 / X4 停止（常闭） / Y3 电机 / T1 延时 5s / Y4 完成指示 *)\n\n(* R5 传送带启动：X3 启动，X4 停止（常闭），T1 到达后断开 Y3 *)\nY3 := X3 AND X4 AND NOT T1.Q;\n\n(* R6 启动信号保持 5s 后计时到达（延时停止） *)\nT1(IN := X3 AND X4, PT := T#5s);\n\n(* R7 延时到达，点亮停止完成指示 *)\nY4 := T1.Q;"
    },
    {
      "id": "card-demo03-predict",
      "cardType": "predict",
      "createdAt": "2026-12-19T10:05:01.700Z",
      "applyState": "idle",
      "mode": "next-rung",
      "title": "建议在 R4 之后新增 3 条梯级，并声明 5 个变量",
      "rungSuggestion": {
        "id": "motor-forward-reverse-r5",
        "order": 5,
        "comment": "传送带启动：X3 启动，X4 停止（常闭），T1 到达后断开 Y3",
        "elements": [
          { "id": "motor-forward-reverse-r5-e1", "kind": "NO", "address": "X3" },
          { "id": "motor-forward-reverse-r5-e2", "kind": "NC", "address": "X4" },
          { "id": "motor-forward-reverse-r5-e3", "kind": "NC", "address": "T1" },
          { "id": "motor-forward-reverse-r5-e4", "kind": "COIL", "address": "Y3" }
        ]
      },
      "variableSuggestion": {
        "id": "motor-forward-reverse-v-x3",
        "address": "X3",
        "name": "传送带启动按钮",
        "type": "BOOL",
        "area": "X",
        "value": false,
        "origin": "ai",
        "monitored": false,
        "forced": false,
        "remoteState": "writable",
        "comment": "新增：传送带工位启动"
      },
      "rationale": "R5 用 X3/X4 串出启动停止，并串入 NC T1 实现延时切断；R6 让 T1 在启动信号保持时计 5s；R7 用 T1 完成位点亮 Y4。X3/X4/Y3/T1/Y4 均避开现有地址，不会产生双线圈或地址冲突。",
      "diff": {
        "id": "diff-conveyor-insert",
        "source": "ai",
        "createdAt": "2026-12-19T10:05:01.800Z",
        "baseUpdatedAt": "2026-12-19T09:58:00.000Z",
        "title": "插入传送带延时停止（R5–R7）+ 5 个变量声明",
        "summary": "在 R4 之后插入 3 条梯级，并新增 X3/X4/Y3/Y4/T1 五个变量；应用后左窗口显示 R5–R7。",
        "ops": [
          {
            "type": "insert-rung",
            "atIndex": 4,
            "rung": {
              "id": "motor-forward-reverse-r5",
              "order": 5,
              "comment": "传送带启动：X3 启动，X4 停止（常闭），T1 到达后断开 Y3",
              "elements": [
                { "id": "motor-forward-reverse-r5-e1", "kind": "NO", "address": "X3" },
                { "id": "motor-forward-reverse-r5-e2", "kind": "NC", "address": "X4" },
                { "id": "motor-forward-reverse-r5-e3", "kind": "NC", "address": "T1" },
                { "id": "motor-forward-reverse-r5-e4", "kind": "COIL", "address": "Y3" }
              ]
            }
          },
          {
            "type": "insert-rung",
            "atIndex": 5,
            "rung": {
              "id": "motor-forward-reverse-r6",
              "order": 6,
              "comment": "启动信号保持 5s 后计时到达（延时停止）",
              "elements": [
                { "id": "motor-forward-reverse-r6-e1", "kind": "NO", "address": "X3" },
                { "id": "motor-forward-reverse-r6-e2", "kind": "NC", "address": "X4" },
                { "id": "motor-forward-reverse-r6-e3", "kind": "TON", "address": "T1", "presetMs": 5000 }
              ]
            }
          },
          {
            "type": "insert-rung",
            "atIndex": 6,
            "rung": {
              "id": "motor-forward-reverse-r7",
              "order": 7,
              "comment": "延时到达，点亮停止完成指示",
              "elements": [
                { "id": "motor-forward-reverse-r7-e1", "kind": "NO", "address": "T1" },
                { "id": "motor-forward-reverse-r7-e2", "kind": "COIL", "address": "Y4" }
              ]
            }
          },
          {
            "type": "add-variable",
            "variable": {
              "id": "motor-forward-reverse-v-x3",
              "address": "X3",
              "name": "传送带启动按钮",
              "type": "BOOL",
              "area": "X",
              "value": false,
              "origin": "ai",
              "monitored": false,
              "forced": false,
              "remoteState": "writable",
              "comment": "新增：传送带工位启动"
            }
          },
          {
            "type": "add-variable",
            "variable": {
              "id": "motor-forward-reverse-v-x4",
              "address": "X4",
              "name": "传送带停止按钮（常闭）",
              "type": "BOOL",
              "area": "X",
              "value": true,
              "origin": "ai",
              "monitored": false,
              "forced": false,
              "remoteState": "writable",
              "comment": "新增：常闭接线，未按下为 1"
            }
          },
          {
            "type": "add-variable",
            "variable": {
              "id": "motor-forward-reverse-v-y3",
              "address": "Y3",
              "name": "传送带电机",
              "type": "BOOL",
              "area": "Y",
              "value": false,
              "origin": "ai",
              "monitored": true,
              "forced": false,
              "remoteState": "writable",
              "comment": "新增：传送带驱动输出"
            }
          },
          {
            "type": "add-variable",
            "variable": {
              "id": "motor-forward-reverse-v-y4",
              "address": "Y4",
              "name": "延时停止完成指示",
              "type": "BOOL",
              "area": "Y",
              "value": false,
              "origin": "ai",
              "monitored": true,
              "forced": false,
              "remoteState": "readonly",
              "comment": "新增：T1 到达后点亮"
            }
          },
          {
            "type": "add-variable",
            "variable": {
              "id": "motor-forward-reverse-v-t1",
              "address": "T1",
              "name": "传送带延时停止",
              "type": "TIMER",
              "area": "T",
              "value": 0,
              "presetMs": 5000,
              "origin": "ai",
              "monitored": true,
              "forced": false,
              "remoteState": "readonly",
              "comment": "新增：5s 延时"
            }
          }
        ],
        "stats": { "added": 8, "removed": 0, "changed": 0 },
        "status": "draft"
      }
    }
  ]
}
```

**ST 代码（可读版，与卡片 `code` 字段一致）**

```st
(* ===== 新增段：传送带延时停止，插入到 R4 之后 ===== *)
(* 新增变量声明：X3 启动 / X4 停止（常闭） / Y3 电机 / T1 延时 5s / Y4 完成指示 *)

(* R5 传送带启动：X3 启动，X4 停止（常闭），T1 到达后断开 Y3 *)
Y3 := X3 AND X4 AND NOT T1.Q;

(* R6 启动信号保持 5s 后计时到达（延时停止） *)
T1(IN := X3 AND X4, PT := T#5s);

(* R7 延时到达，点亮停止完成指示 *)
Y4 := T1.Q;
```

**Diff 插入说明**

- 预测卡标题显示「新增 3 条梯级 · 5 个变量 · 8 项变更」；点「采纳」打开 `DiffPreviewModal`，左窗格为当前 4 梯级项目，右窗格为应用后的 7 梯级项目。
- 新增梯级整行绿色、新增变量行绿色；每一行可单独勾选；默认全选。
- 点「应用」后：左窗口在 R4 下方出现 R5–R7，行尾显示「AI 生成」徽标；底部变量表新增 X3/X4/Y3/Y4/T1 五行，来源列显示「AI 生成」；规则复检 0 error / 0 warning。
- 仿真操作：在仿真区把 X3 点成 ON（保持型）→ Y3 亮；5s 后 Y3 灭、Y4 亮；把 X3 点回 0（或点 X4 停止）→ T1 复位，可重新启动。
- 若当前加载的本来就是「传送带延时停止」模板，AI 应先提示「已存在等价梯级」，只补变量声明，不重复插入——避免同一程序出现两套 Y 输出。

**界面表现**

- 代码卡：「复制」「转梯形图」可用，「应用」置灰（本卡不带 `diff`）；插入动作在预测卡的「采纳」里。
- 预测卡：`rungSuggestion` 以迷你梯级预览渲染（X3 → X4/ → T1/ → Y3）；下方列出 5 个变量声明小标签。
- Diff 预览标题行显示 `+8 / -0 / ~0`，与应用后变量表新增 5 行、左窗口新增 3 行一致。

---

## 2. 错误示例完整诊断

### 2.1 缺陷总览

| 编号 | 级别 | `ruleId` | 梯级 | 涉及地址 | 一句话现象 | 一键修复 |
| --- | --- | --- | --- | --- | --- | --- |
| D1 | error | `double-coil` | R3（与 R1 冲突） | Y0 | 按 X0 没反应：Y0 在扫描内被 R3 覆盖为 X1 | 删除 R3（候选补丁，见 2.5 口径） |
| D2 | error | `missing-interlock` | R1 | Y0/Y1 | Y1 吸合时仍能启动正转 | 在 R1 的 Y0 线圈前插入 `NC Y1` |
| D3 | error | `missing-interlock` | R2 | Y1/Y0 | Y0 吸合时仍能启动反转 | 在 R2 的 Y1 线圈前插入 `NC Y0` |
| D4 | warning | `timer-not-reset` | R4 | T0 | T0 白计时：完成位无人使用、无主动复位 | 删除 R4（或补消费梯级，见 2.2 D4） |

> 该示例没有「未定义地址」缺陷：4 条梯级只引用 X0/X1/Y0/Y1/T0，全部已在变量表声明。未定义地址的演示放在第 3 节 `UA-1`。

### 2.2 诊断对话与四张卡

**用户提问**：「检查这个程序有什么问题」

**AI 回复正文**

> 这段程序能跑，但有四条问题，我按梯级排好了：
>
> 1. **R1 和 R3 都写 Y0——双线圈。** 扫描从上到下执行，R3 后写会覆盖 R1。按住 X0 时 Y0 在扫描内被置 1，刷新输出前又被 R3 清 0，现场表现就是「按正转没反应」。
> 2. **R1 没串 Y1 常闭、R2 没串 Y0 常闭——正反转没有互锁。** 两个接触器可能同时吸合。
> 3. **R4 的 T0 只被计时、没有被任何梯级使用，也没有主动复位路径。** Y1 一直接通时 T0 停在 3000ms，计时结果对输出零影响。
>
> 另外，这个示例里根本没有 X2 停止回路（变量表也没声明 X2），两条启动梯级都停不下来，建议一并补上。
>
> 每条都带修复入口；双线圈语义有歧义时只给建议，其余走 Diff 预览，你确认后才写回项目。

#### D1 双线圈冲突（error / R3）

```json
{
  "id": "card-broken-d1-doublecoil",
  "cardType": "diagnosis",
  "createdAt": "2026-12-19T10:10:02.000Z",
  "applyState": "idle",
  "level": "error",
  "rungIndex": 3,
  "title": "Y0 双线圈冲突：R1 与 R3 同时驱动 Y0",
  "reason": "R1（X0 → Y0）和 R3（X1 → Y0）都写同一个 Y0。同一扫描内后写覆盖先写，最终 Y0 只等于 X1；按住 X0 时 Y0 只在扫描内短暂为 1，IO 刷新前已被 R3 清 0，所以现场看到「正转不吸合」。",
  "suggestion": "保留 R1 作为正转输出，删除 R3；若 R3 另有用意，把它的线圈改成中间继电器 M2（需同时在变量表新增 M2），再在需要处引用。",
  "target": {
    "rungId": "broken-interlock-r3",
    "elementIds": ["broken-interlock-r1-e2", "broken-interlock-r3-e2"],
    "addresses": ["Y0"]
  },
  "ruleId": "double-coil",
  "diff": {
    "id": "diff-broken-d1",
    "source": "rule-fix",
    "createdAt": "2026-12-19T10:10:02.100Z",
    "baseUpdatedAt": "2026-12-19T10:09:00.000Z",
    "title": "删除重复驱动 Y0 的 R3",
    "summary": "R3 与 R1 双线圈，删除后 Y0 只由 R1 驱动。",
    "ops": [
      {
        "type": "delete-rung",
        "rungId": "broken-interlock-r3",
        "before": {
          "id": "broken-interlock-r3",
          "order": 3,
          "comment": "第 3 梯级重复输出 Y0（双线圈）",
          "elements": [
            { "id": "broken-interlock-r3-e1", "kind": "NO", "address": "X1" },
            { "id": "broken-interlock-r3-e2", "kind": "COIL", "address": "Y0", "group": "forward-reverse" }
          ]
        }
      }
    ],
    "stats": { "added": 0, "removed": 1, "changed": 0 },
    "status": "draft"
  }
}
```

#### D2 R1 缺少反转互锁（error / R1）

```json
{
  "id": "card-broken-d2-interlock-r1",
  "cardType": "diagnosis",
  "createdAt": "2026-12-19T10:10:02.300Z",
  "applyState": "idle",
  "level": "error",
  "rungIndex": 1,
  "title": "R1 缺少反转互锁：Y1 吸合时仍可启动正转",
  "reason": "R1 只有 X0 一个常开触点，没有串入 Y1 常闭。Y1（反转接触器）已经吸合时，按 X0 仍会把 Y0 置 1，KM1/KM2 可能同时得电。",
  "suggestion": "在 R1 的 Y0 线圈前串入 Y1 常闭触点，并标记为 forward-reverse 互锁组；上产线再补硬件互锁。",
  "target": {
    "rungId": "broken-interlock-r1",
    "elementIds": ["broken-interlock-r1-e2"],
    "addresses": ["Y0", "Y1"]
  },
  "ruleId": "missing-interlock",
  "diff": {
    "id": "diff-broken-d2",
    "source": "rule-fix",
    "createdAt": "2026-12-19T10:10:02.400Z",
    "baseUpdatedAt": "2026-12-19T10:09:00.000Z",
    "title": "为 R1 补 Y1 常闭互锁触点",
    "summary": "在 Y0 线圈前插入 NC Y1，R1 由 2 个元件变为 3 个元件。",
    "ops": [
      {
        "type": "update-rung",
        "rungId": "broken-interlock-r1",
        "before": {
          "id": "broken-interlock-r1",
          "order": 1,
          "comment": "正转启动：缺少 Y1 互锁（错误）",
          "elements": [
            { "id": "broken-interlock-r1-e1", "kind": "NO", "address": "X0" },
            { "id": "broken-interlock-r1-e2", "kind": "COIL", "address": "Y0", "group": "forward-reverse" }
          ]
        },
        "after": {
          "id": "broken-interlock-r1",
          "order": 1,
          "comment": "正转启动：X0 启动，Y1 反转互锁（已修复）",
          "elements": [
            { "id": "broken-interlock-r1-e1", "kind": "NO", "address": "X0" },
            { "id": "broken-interlock-r1-e2", "kind": "NC", "address": "Y1", "group": "forward-reverse" },
            { "id": "broken-interlock-r1-e3", "kind": "COIL", "address": "Y0", "group": "forward-reverse" }
          ]
        }
      }
    ],
    "stats": { "added": 0, "removed": 0, "changed": 1 },
    "status": "draft"
  }
}
```

#### D3 R2 缺少正转互锁（error / R2）

```json
{
  "id": "card-broken-d3-interlock-r2",
  "cardType": "diagnosis",
  "createdAt": "2026-12-19T10:10:02.600Z",
  "applyState": "idle",
  "level": "error",
  "rungIndex": 2,
  "title": "R2 缺少正转互锁：Y0 吸合时仍可启动反转",
  "reason": "R2 只有 X1 一个常开触点，没有串入 Y0 常闭。Y0（正转接触器）已经吸合时，按 X1 仍会把 Y1 置 1，两个接触器可能同时得电。",
  "suggestion": "在 R2 的 Y1 线圈前串入 Y0 常闭触点，与 R1 构成成对互锁。",
  "target": {
    "rungId": "broken-interlock-r2",
    "elementIds": ["broken-interlock-r2-e2"],
    "addresses": ["Y1", "Y0"]
  },
  "ruleId": "missing-interlock",
  "diff": {
    "id": "diff-broken-d3",
    "source": "rule-fix",
    "createdAt": "2026-12-19T10:10:02.700Z",
    "baseUpdatedAt": "2026-12-19T10:09:00.000Z",
    "title": "为 R2 补 Y0 常闭互锁触点",
    "summary": "在 Y1 线圈前插入 NC Y0，R2 由 2 个元件变为 3 个元件。",
    "ops": [
      {
        "type": "update-rung",
        "rungId": "broken-interlock-r2",
        "before": {
          "id": "broken-interlock-r2",
          "order": 2,
          "comment": "反转启动：缺少 Y0 互锁（错误）",
          "elements": [
            { "id": "broken-interlock-r2-e1", "kind": "NO", "address": "X1" },
            { "id": "broken-interlock-r2-e2", "kind": "COIL", "address": "Y1", "group": "forward-reverse" }
          ]
        },
        "after": {
          "id": "broken-interlock-r2",
          "order": 2,
          "comment": "反转启动：X1 启动，Y0 正转互锁（已修复）",
          "elements": [
            { "id": "broken-interlock-r2-e1", "kind": "NO", "address": "X1" },
            { "id": "broken-interlock-r2-e2", "kind": "NC", "address": "Y0", "group": "forward-reverse" },
            { "id": "broken-interlock-r2-e3", "kind": "COIL", "address": "Y1", "group": "forward-reverse" }
          ]
        }
      }
    ],
    "stats": { "added": 0, "removed": 0, "changed": 1 },
    "status": "draft"
  }
}
```

#### D4 定时器完成位无人消费 / 无复位路径（warning / R4）

```json
{
  "id": "card-broken-d4-timer",
  "cardType": "diagnosis",
  "createdAt": "2026-12-19T10:10:02.900Z",
  "applyState": "idle",
  "level": "warning",
  "rungIndex": 4,
  "title": "T0 完成位无人消费，也没有主动复位路径",
  "reason": "R4 是唯一引用 T0 的梯级（Y1 → TON T0 3s）。T0 到达后没有 NO T0 驱动任何线圈，也没有任何复位条件；Y1 保持接通时 T0 一直停在 3000ms，计时结果对输出零影响，属于白计时。",
  "suggestion": "若该延时没有下游用途，删除 R4；若要保留，新增一条 NO T0 → COIL Y2（需在变量表新增 Y2）消费完成位，并给出明确复位条件（例如新增 X2 停止按钮后，用 X2 断开 Y1）。",
  "target": {
    "rungId": "broken-interlock-r4",
    "elementIds": ["broken-interlock-r4-e2"],
    "addresses": ["T0"]
  },
  "ruleId": "timer-not-reset",
  "diff": {
    "id": "diff-broken-d4",
    "source": "rule-fix",
    "createdAt": "2026-12-19T10:10:03.000Z",
    "baseUpdatedAt": "2026-12-19T10:09:00.000Z",
    "title": "删除无消费方、无复位路径的 R4",
    "summary": "T0 不驱动任何输出，删除 R4 后规则告警清零。",
    "ops": [
      {
        "type": "delete-rung",
        "rungId": "broken-interlock-r4",
        "before": {
          "id": "broken-interlock-r4",
          "order": 4,
          "comment": "T0 计时完成后没有复位条件（错误）",
          "elements": [
            { "id": "broken-interlock-r4-e1", "kind": "NO", "address": "Y1" },
            { "id": "broken-interlock-r4-e2", "kind": "TON", "address": "T0", "presetMs": 3000 }
          ]
        }
      }
    ],
    "stats": { "added": 0, "removed": 1, "changed": 0 },
    "status": "draft"
  }
}
```

### 2.3 一键修复补丁明细

| 缺陷 | Diff 操作 | 目标 | 具体改成什么 |
| --- | --- | --- | --- |
| D1 双线圈 | `delete-rung` | `broken-interlock-r3` | 删除第 3 梯级（X1 → Y0）。若保留 R3，则把 `COIL Y0` 改为 `COIL M2` 并在变量表新增 M2 |
| D2 R1 缺互锁 | `update-rung` | `broken-interlock-r1` | 在 `COIL Y0` 之前插入 `NC Y1`（`group = forward-reverse`），线圈 id 顺延为 e3 |
| D3 R2 缺互锁 | `update-rung` | `broken-interlock-r2` | 在 `COIL Y1` 之前插入 `NC Y0`（`group = forward-reverse`），线圈 id 顺延为 e3 |
| D4 T0 未消费 | `delete-rung` | `broken-interlock-r4` | 删除第 4 梯级（Y1 → TON T0）。若保留，则新增 `NO T0 → COIL Y2` 并新增变量 Y2 |

**应用顺序与基线**

- 四条 Diff 都以同一个 `baseUpdatedAt`（10:09:00）为基线，仅用于内容说明。实际演示时逐条点「一键修复」，实现应按**当前项目**重新生成 Diff，否则第二条会因 `baseUpdatedAt` 过期被拒绝。
- D1 与 D2/D3 无依赖；建议先修 D2/D3（消除安全风险），再修 D1（消除覆盖），最后决定 D4 是否删除。
- 若提供「全部修复」，应合并成**一个** Diff（2 个 `update-rung` + 2 个 `delete-rung`），一次预览、一次应用，统计为 `+0 / -2 / ~2`。

### 2.4 修复后复检

应用 D1–D4 后项目应为：

| 梯级 | 元件序列 |
| --- | --- |
| R1 | `NO X0 → NC Y1 → COIL Y0` |
| R2 | `NO X1 → NC Y0 → COIL Y1` |
| R3 | 已删除 |
| R4 | 已删除 |

- `double-coil`：0；`missing-interlock`：0；`timer-not-reset`：0。
- **仍缺停止回路**：错误示例没有声明 X2，R1/R2 也没有 `NC X2`。建议再补一条人工修复：变量表新增 X2「停止按钮（常闭）」，初值 `true`，R1/R2 各串入 `NC X2`，即可与默认示例结构一致。
- 修复后的 R1/R2 仍是无自锁的点动逻辑（按住才吸合），与默认示例一致，不额外生成自锁支路。
- 删除 R4 后变量表仍保留 T0 声明；若启用「未使用变量」检测，可再删 T0，或保留并作为 `info`，不影响 error 数。

### 2.5 与设计稿的口径差异

1. **未定义地址**：`docs/design.md` 第 12 章模板表写 `broken-interlock` 预期包含「未定义 X9」，但当前 `src/templates/brokenInterlockExample.ts` 没有引用 X9，变量表也没有 X9。本文按**真实模板**写诊断，不把 X9 当作现存缺陷；若后续在 R3 增加 `NO X9` 引用，规则会新增一条 `undefined-address`（warning / R3），一键修复为在变量表新增 X9。
2. **定时器未复位**：设计稿 12 章的判定口径是「TON 完成位被 `NO` 引用驱动某个 `COIL`，且定时器输入恒为 true」；本示例属于「完成位 0 引用」的另一种形态，严格按该口径不会触发。建议规则把「完成位无人消费」也纳入 `timer-not-reset`（或归入 `dead-logic`），否则 D4 在演示中不会出现。两种口径二选一，需在第 6 节对齐。
3. **双线圈一键修复**：设计稿写 `double-coil` 不可自动修复（语义歧义），本文 D1 给出了「删除后写梯级」的候选补丁。演示时可以保留按钮但标注「需人工确认」，或让按钮置灰只给建议；不要静默删除。

---

## 3. 规则引擎测试用例

### 3.1 约定

- 变量表默认含默认示例的 9 个变量（X0/X1/X2/Y0/Y1/Y2/T0/M1/M0），片段中未注明的地址均可解析。
- 片段用 `Rn:` 表示梯级号（1-based），`→` 表示串联，`(group)` 表示 `interlockGroupId`。
- `SET`/`RESET` 视为线圈类写入，参与双线圈统计（但见 3.3 的误报风险）。
- 「不检出」指该规则返回 0 条，不限制其它规则是否命中。

### 3.2 用例表

| 用例 | 规则 | 输入片段 | 期望 | 级别 / 定位 |
| --- | --- | --- | --- | --- |
| `DC-1` 正例 | `double-coil` | `R1: NO X0 → COIL Y0`；`R3: NO X1 → COIL Y0` | 检出 1 条双线圈 | error / 梯级 1、3，地址 Y0 |
| `DC-2` 反例 | `double-coil` | 单向电机：仅 `R1: NO X0 → COIL Y0`，无第二个 Y0 写入 | 不检出 | — |
| `MI-1` 正例 | `missing-interlock` | `R1: NO X0 → COIL Y0 (forward-reverse)`；`R2: NO X1 → COIL Y1 (forward-reverse)`，双方均无对方 `NC` | 检出 2 条 | error / 梯级 1、2，地址 Y0/Y1 |
| `MI-2` 反例 | `missing-interlock` | 默认示例 `R1: NO X0 → NC X2 → NC Y1 → COIL Y0`；`R2: NO X1 → NC X2 → NC Y0 → COIL Y1` | 不检出 | — |
| `UA-1` 正例 | `undefined-address` | `R2: NO X9 → COIL Y1`（X9 为测试片段新增，变量表无 X9） | 检出 1 条 | warning / 梯级 2，地址 X9 |
| `UA-2` 反例 | `undefined-address` | 默认示例 4 梯级，引用 X0/X1/X2/Y0/Y1/Y2/T0，全部已声明 | 不检出 | — |
| `DA-1` 正例 | `duplicate-address` | 变量表两行 `Y1`：`{id:"...-v-y1", address:"Y1"}` 与 `{id:"...-v-y1-dup", address:"Y1"}` | 检出 1 条 | error / 变量行（`rungIndex = null`），地址 Y1 |
| `DA-2` 反例 | `duplicate-address` | X0 在 R1、R3 被引用 2 次，变量表只有 1 行 X0 | 不检出（引用次数 ≠ 声明次数） | — |
| `TR-1` 正例 | `timer-not-reset` | `R1: NO X0 → SET M1`；`R2: NO M1 → TON T0(3000)`；`R3: NO T0 → COIL Y2`；M1 无复位，T0 输入恒 true | 检出 1 条 | warning / 梯级 2，关联梯级 3，地址 T0 |
| `TR-2` 反例 | `timer-not-reset` | 默认示例 `R3: NO Y0 → TON T0`；`R4: NO T0 → COIL Y2`，X2 可断开 Y0 使 T0 复位 | 不检出 | — |
| `TM-1` 正例 | `type-mismatch` | `R3: NO M1 → COIL X2`（线圈写 X 区） | 检出 1 条 | error / 梯级 3，地址 X2 |
| `TM-2` 正例 | `type-mismatch` | `R3: NO X0 → TON Y2`（定时器地址不是 T 区，Y2 已声明为 BOOL） | 检出 1 条 | error / 梯级 3，地址 Y2 |
| `TM-3` 反例 | `type-mismatch` | `R1: NO X2 → COIL Y0`；`R3: NO X0 → TON T0(3000)` | 不检出 | — |
| `DL-1` 正例 | `dead-logic` | `R2: NO X0 → NC X0 → COIL Y0`（同一地址常开常闭串联，恒 false） | 检出 1 条 | warning / 梯级 2，地址 X0/Y0 |
| `DL-2` 反例 | `dead-logic` | `R1: NO X0 → NC X1 → COIL Y0`（正常串联，非恒假） | 不检出 | — |

### 3.3 判定口径与已知风险

- **双线圈统计范围**：`COIL`/`SET`/`RESET` 写入同一地址 ≥2 次。注意同一地址的 `SET` + `RESET` 是标准锁存写法（如 `M2`），若直接按「≥2 次写入」会误报；建议将「同一地址仅一对 SET/RESET 且无 COIL」排除，或降为 info。本文对话三因此没有使用 SET/RESET 锁存。
- **梯级定位**：界面 1-based，`rungIndex` 直接取 `rung.order`；数组下标另存 0-based，Diff 的 `atIndex` 用 0-based。
- **未定义地址**：warning，不阻断编辑（允许先画后定义，见设计 I-04）；一键修复自动新增变量，默认名可用「未命名 + 区 + 序号」，类型按地址区推断。
- **重复地址**：只比较变量表 `address`（统一大写后），与梯级引用次数无关；保留首条、删除后出现的那条。
- **定时器未复位**：至少覆盖两种形态——① 完成位被 `NO` 引用但定时器输入恒 true；② 完成位 0 引用且无复位路径（本文 D4）。否则错误示例与设计稿的预期不一致。
- **死逻辑**：只对「同一地址 `NO` 与 `NC` 串联」做静态恒假判定；`NO X ∥ NC X` 并联是恒真，不要误判为死逻辑。孤立变量（只写不读）建议单独 `info`，不计入 error 数。
- **反例上下文**：规则只看结构，不看 `meta.intentionalErrors`；反例必须在同一项目类型下测试，避免因场景（motor/conveyor）不同导致 `missing-interlock` 行为差异。

---

## 4. 手机远程演示旁白脚本

### 4.1 前置状态

- 电脑端：默认示例《电机正反转互锁》，仿真「运行中」，扫描周期 100ms，X0=0、X2=1、Y0=0、T0=0。
- 手机与电脑同一网络（演示模式走本地 Transport，不依赖公网 MQTT）；手机浏览器已打开演示地址。
- 电脑端停在四宫格，右上仿真区的输入/输出灯可见，底部变量表可见。

### 4.2 分步旁白

| 步骤 | 谁 / 在哪 | 旁白（一句话） | 期望界面现象 |
| --- | --- | --- | --- |
| 1 生成配对码 | 电脑端 · 远程入口 / 配对卡 | 「电脑这边生成一个 6 位码，二维码就在旁边。」 | 显示配对码 `482913` 与二维码；连接状态仍为「未连接」；手机端顶部也是「未连接」。 |
| 2 扫码连接 | 手机 · 扫码 | 「手机扫一下，不用装 App，浏览器直接进远程端。」 | 手机自动填入 `482913` 并连接；电脑端弹出「允许远程控制？」→ 点允许后，手机权限从「只读」变「可控制」，顶部徽标变「已连接」；电脑端连接状态同步为「已连接」。 |
| 3 查看变量 | 手机 · 变量监控 | 「两台设备看到的是同一份变量表。」 | 手机列表出现 X0/X1/X2/Y0/Y1/T0（含名称、值、远程状态）：X2=1，其余为 0；电脑端变量表数值一致，扫描继续跳动，手机端数值随推送刷新。 |
| 4 强制 X0 | 手机 · 变量监控 | 「在手机上点一下 X0，等于在现场按正转按钮。」 | 手机 X0 行变 1 并高亮；电脑端仿真区 X0 灯亮，底部变量表 X0 行闪烁，来源列显示「手机远程」，远程操作状态变「已远程操作」；下一扫描 Y0=1（X2=1、Y1=0），T0 开始计时；手机操作日志新增「写入变量 X0 · 手机远程」。 |
| 5 触发急停 | 手机 · 运行控制 | 「急停不需要申请权限，按下就断。」 | 手机弹二次确认「确定急停？」；确认后电脑端顶栏运行状态变红色「急停」，出现全宽急停横幅；Y0/Y1/Y2 立即归 0，T0 冻结；变量表 Y 行全部为 0；审计新增一条 `ESTOP`（来源=手机远程、扫描号、当时得电输出 Y0、时间）；手机端显示「已急停」并禁用运行按钮。 |
| 6 解除急停 | 电脑端 · 急停横幅 | 「解除只能在电脑端做，而且会留下第二条日志。」 | 电脑端点「解除急停」→ 二次确认 → 运行状态回「待机」，输出保持 0，T0=0；审计追加 `RELEASE_ESTOP`（操作人、时间）；手机端状态同步回「待机」，按钮恢复可用。 |

### 4.3 失败兜底

- 扫码失败：手输配对码 `482913`；仍失败则切「演示模式」本地传输，界面显示「演示模式」徽标，不弹错误。
- 手机不在手边：用第二个浏览器窗口打开 `/?code=482913` 充当手机端，窗口缩到 375px 宽，界面与手机一致。
- 急停横幅挡住证据：先截屏审计日志再解除；解除后日志保留，不随会话重置。
- 远程写入被拒：先检查远程权限是否为「可控制」，再检查变量 `remoteState`；默认示例中 X0/X1/X2、Y0/Y1 可写，Y2 已是「已远程操作」，T0/M1/M0 只读。

---

## 5. 3 分钟评委演示总脚本

### 5.1 时间轴总表

| 时间 | 展示区域 | 动作 | 一句关键话术 |
| --- | --- | --- | --- |
| 0:00–0:30 | 桌面四宫格 + 顶栏 | 全貌展示，默认项目已运行 | 「不用装软件、不用 API Key，一个浏览器标签页里，梯形图能画、能跑、能被 AI 读懂，还能用手机接管。」 |
| 0:30–1:30 | 左窗口 + 右上仿真 + 底部变量表 | 手写 R5，运行，点 X0 | 「三次点击写出第五条梯级：Y0 一吸合，M1 就亮——梯形图不是画给评委看的，它真的在跑。」 |
| 1:30–2:10 | 左窗口 + 规则/诊断 + Diff 预览 | 切错误示例，一键修复 D2/D3，D1 只给建议 | 「缺互锁它直接给补丁，双线圈只给建议——改不改，我说了算。」 |
| 2:10–2:50 | 电脑端变量表 + 手机远程端 | 扫码、授权、强制 X0、急停 | 「操作端交给手机：扫码、授权、点 X0，电脑立刻亮；按急停，两边同时停，日志留下是谁在哪个扫描周期按的。」 |
| 2:50–3:00 | 四宫格全貌 + 品牌 | 回到总览，收尾 | 「一块屏幕写逻辑，一部手机到现场。LadderMind AI，让 PLC 学习像在玩，而不是在背。」 |

### 5.2 分段细节

#### 0:00–0:30 开场：一句话主张

- 画面：桌面四宫格全貌，顶栏显示项目名「电机正反转互锁」、`4 梯级 / 9 变量`、运行状态「运行中」、AI 徽标「演示模式」。
- 动作：不点任何按钮，让扫描计数与 M0 心跳先跳起来。
- 话术：「PLC 逻辑不该只活在教材里。LadderMind AI 把梯形图、仿真、AI 和手机远程放进同一个浏览器标签页——不用装软件，没有 API Key 也能完整演示。」
- 预期现象：右上仿真区 X/Y 灯有值，底部变量表 M0 在闪，T0 进度条在走。

#### 0:30–1:30 手写梯级并运行

- 展示区域：左窗口 R4 下方、右上「PLC 实时仿真」、底部变量表。
- 动作：左窗口点「新建梯级」→ 从元件库加 `NO Y0` → 加 `COIL M1` → 点「运行」→ 点仿真区 X0。
- 关键话术：「三次点击写出第五条梯级：Y0 一吸合，M1 就亮——梯形图不是画给评委看的，它真的在跑。」
- 预期现象：X0 灯亮 → Y0 灯亮 → M1 行变 1 并闪烁；T0 从 0 计到 3000ms，Y2 灯亮；变量表来源列显示「本地程序」。
- 提示：M1 是默认示例里已声明但未使用的变量，正好用这条梯级把它用起来，避免出现「孤立变量」提示。

#### 1:30–2:10 故意错误、规则检查与 Diff 修复

- 展示区域：顶部模板菜单、左窗口标红梯级、Copilot 诊断卡 / 规则列表、Diff 预览弹窗。
- 动作：顶部切「错误示例：缺少互锁 / 双线圈」→ 指出 R1/R2 红色互锁标记与 R3 双线圈 → 打开 D2「一键修复」→ Diff 预览 → 应用；再修 D3 → 应用；D1 只讲不修。
- 关键话术：「缺互锁它直接给补丁；双线圈语义有歧义，它只给建议，不替我删梯级——这就是我要的边界。」
- 预期现象：规则列表 3 error + 1 warning；D2 应用后 R1 出现 `NC Y1`，D3 应用后 R2 出现 `NC Y0`，两处红色消失；D1 仍标红但带「建议」标签，说明 R3 会覆盖 R1。
- 时间控制：修 D2 + D3 两条即可；D1 只讲不修，D4 留给提问，不在台上展开。

#### 2:10–2:50 手机远程强制与急停

- 展示区域：电脑端配对卡 / 顶栏连接状态、手机「远程控制」页、电脑端底部变量表与急停横幅、审计日志。
- 动作：电脑生成配对码 → 手机扫码 → 电脑点「允许控制」→ 手机点 X0 → 电脑变量表高亮「手机远程」→ 手机按急停。
- 关键话术：「操作端交给手机：扫码、授权、点 X0，电脑这边立刻亮；再按急停，两边同时停，日志里留下是谁、在哪个扫描周期按的。」
- 预期现象：手机 X0=1；电脑 X0 行闪烁、来源「手机远程」、远程状态「已远程操作」；Y0 在下一扫描吸合；急停后电脑顶栏红色「急停」、Y0/Y1/Y2 全 0、T0 冻结、审计新增 `ESTOP`。
- 关键前置：**2:08 切回默认示例**。错误示例即使修完 D2/D3，也缺 X2 停止回路，手机强制 X0 时 Y0 可能不亮；切回默认示例能保证「X0 → Y0」立即可见。

#### 2:50–3:00 收尾主张

- 展示区域：四宫格全貌，鼠标从梯形图划到变量表再到手机。
- 话术：「一块屏幕写逻辑，一部手机到现场。LadderMind AI，让 PLC 学习第一次像在玩，而不是在背。」
- 动作：停在这一帧，不要关页面；让扫描计数继续跳，证明系统仍在运行。

### 5.3 演示前检查清单

- [ ] `npm run build` 通过，使用 `npm run dev` 或部署 URL 打开。
- [ ] localStorage 已清理，首次打开加载默认示例，不是上次残留项目。
- [ ] 扫描周期固定 100ms；速度档位不要临场改。
- [ ] Copilot 显示「演示模式」徽标；断网也不弹错误。
- [ ] 手机已连同一网络，配对码提前生成过一次，确认二维码可扫。
- [ ] 浏览器缩放 90%，1366×768 下四宫格不出现横向滚动。
- [ ] 关闭系统通知、微信弹窗、浏览器下载栏。
- [ ] 备用方案：第二个浏览器窗口（375px 宽）代替手机；提前打开错误示例标签页，避免现场切模板卡顿。
- [ ] 若现场只能投屏一个窗口，优先保证「左窗口 + 变量表 + 手机」三处同框。

---

## 6. 附：字段与接口假设（供后续阶段对齐）

以下字段/接口在本文中被引用，但当前工程可能还没有或与 `docs/design.md` 不一致。按影响从高到低排列。

| # | 假设的字段 / 接口 | 当前状态 | 影响与建议 |
| --- | --- | --- | --- |
| 1 | `CodeCard` / `DiagnosisCard` / `PredictCard` / `SimExplainCard` 及 `cardType`、`applyState` | `src/types/ai.ts` 只有 `AICardKind` 联合，无卡片对象；design 4.7 有完整定义 | 阶段 3 按 design 4.7 补齐，本文 JSON 可直接作为 `demoData.ts` 的类型样本 |
| 2 | `SimExplainCard.snapshot`：`scanCount`、`cycleMs`、`status`、`capturedAt` | design 4.7 没有；本文对话二必须引用「第 128 次扫描 / 100ms」 | 建议加入卡片类型；否则只能把扫描信息塞进 `conclusion` 文本，UI 无法结构化展示 |
| 3 | `SimExplainCard.checkOrder[]`：`step/address/value/verdict/note` | design 4.7 没有 | 建议加入；否则「排查顺序」只能写在 `conclusion` 多行文本里 |
| 4 | `AIDiff.ops` 采用 `insert-rung / update-rung / delete-rung / add-variable` 联合 | `src/types/ai.ts` 目前是 `{type:'add'\|'remove'\|'modify', target, before, after}` | 两套结构不兼容；阶段 3 需统一为 design 4.7 的联合类型，否则本文 Diff 不能直接引用 |
| 5 | `AIDiff.baseUpdatedAt / stats / status`，以及 `source` 枚举 | `src/types/ai.ts` 没有前三个字段；`source` 是 `'ai' \| 'rules'`，design 4.7 是 `'ai' \| 'rule-fix' \| 'template' \| 'import'` | 影响 Diff 预览统计、「过期覆盖」校验与来源徽标；本文按 design 用 `rule-fix`，阶段 3 需统一枚举 |
| 6 | `RuleIssue.ruleId / location / fix / detectedAt` 与 `RuleId` 七类联合 | `src/types/rules.ts` 只有 `ruleId: string`、`rungId?`、`fix?: AIDiff` | 需按 design 4.6 升级，否则第 3 节用例无法映射到类型 |
| 7 | `runAllRules` 真实实现 | 当前 `src/rules/registry.ts` 恒返回 `[]` | 第 2、3 节全部依赖规则引擎；阶段 3 必须实现 |
| 8 | `project/applyDiff` action 与 `DiffPreviewModal` | 当前 `src/store/actions.ts`、`src/features` 没有 | 「一键修复 / 采纳 / 应用」全部无法落地；阶段 3 补 |
| 9 | 桌面端配对入口（6 位码 + 二维码） | 当前 `DesktopGrid` 只有四窗口，`RemotePanel` 是移动端页面且「生成配对码」按钮禁用 | 3 分钟演示 2:10 需要电脑端入口；建议在 TopBar 连接状态或抽屉中放 `PairingCard` |
| 10 | `logStore` / `OperationLog` / `EmergencyStopRecord` / `EstopBanner` | 当前急停只写 `RemoteCommand`，无审计日志与急停横幅 | 第 4 节第 5–6 步的「审计记录」无法展示；阶段 4 补 |
| 11 | 远程写入后 `remoteState = 'operated'` | `toggleInput` 只写 `sim.origins = 'mobile-remote'`，变量 `remoteState` 仍为 `writable` | 第 4 节第 4 步的「已远程操作」标签不会出现；需在远程路径额外更新变量状态或由 selector 派生 |
| 12 | 手机扫码深链（如 `/?code=482913`）与 `JoinSessionForm` | 当前无路由、无加入会话页面 | 第 4 节第 2 步无法扫码直达；阶段 4 补 |
| 12b | 远程控制授权（电脑端「允许控制」→ `permission = control`） | `remoteStore` 初始 `permission: 'readonly'`，无升级 action，也无授权弹窗 | 第 4 节第 2、4 步无法从只读升到可写；阶段 4 需补授权动作与确认弹窗 |
| 13 | 左窗口编辑（新建梯级 / 插入元件 / 删除 / 拖拽） | 当前 `LadderEditorPanel` 为「阶段 1 只读」，按钮全部 disabled | 3 分钟演示 0:30–1:30 的「手写梯级」依赖阶段 2 编辑器 |
| 14 | ST 表面 `T0.Q`、`PT := T#3s` 与梯形图互转 | 引擎运行时用 `timers[].done`、`presetMs`；无 ST 解析器 | 代码卡只做文本展示与复制即可；「转梯形图」若真解析，需要 ST→Ladder 映射，阶段 3 再定 |
| 15 | `Variable` 字段采用 `value / origin / monitored / forced / remoteState` | `src/types/variable.ts` 是冻结契约；design 的 RuleIssue 示例里出现 `dataType / remoteWritable` | 本文新增变量按 `src/types` 写；若阶段 3 改字段名，需同步改本文 `add-variable` 的 JSON |
| 16 | 默认示例 M1 未使用不报错 | 若启用「孤立变量」死逻辑检测，默认项目会多一条 `info` | 演示开场应保持「0 error」；建议孤立变量只做 `info` 且不计入顶栏 problem badge |
| 17 | `broken-interlock` 含未定义 X9 | `src/templates/brokenInterlockExample.ts` 没有 X9，design 12 章模板表却写了 X9 | 二选一：给 R3 增加 `NO X9` 引用，或更新 design 模板表；否则第 2 节诊断与设计稿的预期问题清单不一致 |
| 18 | `timer-not-reset` 覆盖「完成位 0 引用」 | design 12 章的口径只覆盖「完成位被引用且输入恒 true」 | 不补口径则错误示例的 D4 不触发；建议规则同时检测两种形态 |
| 19 | `double-coil` 是否允许一键修复 | design 12 章写「不可自动修复」；本文 D1 给了删除 R3 的候选 Diff | 需产品决策：按钮置灰只给建议，或允许「删除后写梯级」但必须 Diff 确认 |
| 20 | `insert-rung.atIndex` 为 0-based | design 4.7 只写 `atIndex`，未注明基准 | 本文按 0-based 写；实现时在类型注释中锁定，避免插入位置差 1 |
| 21 | 仿真引擎按真实梯形图求值 | 当前 `simStore` 是心跳 + 定时器演示值，不执行 R1–R4 逻辑 | 对话二的 X0/X2/Y0/T0 快照、3 分钟演示的 Y0/M1 联动都依赖阶段 2 引擎 |
| 22 | 手机端变量列表显示 T0 当前值 | 当前 `RemotePanel` 只渲染变量表值，仿真定时器值来自 `sim.values` | 阶段 2 引擎写回 `T0` 后即可显示 `0ms / 3000ms`；无需新接口 |

---

**维护约定**：新增地址、梯级或规则时，先改 `src/templates/` 与 `src/types/`，再回写本文对应表格与 JSON；本文中的 `rungId`、`elementId` 必须可由 `buildProject` 复现。
