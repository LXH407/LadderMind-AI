# LadderMind AI 功能设计：反向苏格拉底导师（AI 扮演学不懂的同学）

> 版本：v1.0（功能设计稿，待评审）
> 适用阶段：阶段 7（建议编号；与阶段 6「故障盲盒」同属 AI 教学扩展）
> 依赖前置：阶段 3 AI Copilot（对话 + 卡片 + Provider）、阶段 2 梯形图选中与仿真引擎、阶段 4 手机远程协议
> 文档语言：中文；软件名、协议字段、类型与函数标识符保留英文
> 契约关系：本文档是 `docs/design.md` 的**增量功能契约**，不修改其中任何「锁定」决策；与 `docs/design.md` 冲突时以 `docs/design.md` 为准，并在本文档记录偏差
> 本轮产出：仅设计文档，不写业务代码

---

## 0. 阅读指引

本文档共 11 章，另附待拍板清单。

| 角色 | 必读章节 |
| --- | --- |
| 产品 / 评委演示者 | 1、2、5、10 |
| AI 与判定实现者 | 3、4、6、8 |
| 前端与视觉实现者 | 2、5、9 |
| 远程（MQTT）实现者 | 7、8 |
| 评审 / 风险把关 | 1、10、11 |

三条贯穿全文的硬约束，任何实现细节都不得违反：

| 编号 | 约束 | 含义 |
| --- | --- | --- |
| T-01 | **AI 只提问，不讲解** | 反向模式下 AI 的每条回复必须是「装糊涂的追问 / 复述自己的错误理解 / 请求澄清」，不得出现正确答案、正确结论、完整讲解 |
| T-02 | **一切追问必须落在真实梯形图上** | 追问中出现的梯级编号、地址、定时器预设值必须来自当前 `LadderProject`，禁止凭空编造元件或电路 |
| T-03 | **判定必须有证据** | 任何「讲清楚 / 含糊 / 跳过 / 讲错」的结论都必须附学生原话摘录；无证据则只能判「跳过」或标记「需人工复核」 |

---

## 1. 定位与叙事

### 1.1 一句话主张

> **AI 不是替你写程序的，而是逼你把程序讲明白的。**

反向苏格拉底导师（下称「反向教学」）是 AI Copilot 的一个**模式**，不是新窗口、不是新应用：学生选中自己写的梯级或一个知识点，AI 立刻卸下老师身份，扮演一个「没听懂的同学」，用学生的语言故意提出模糊甚至错误的追问；学生必须用自己的话解释清楚，AI 依据解释的准确度判断「是否真的懂」，最后生成一张**知识盲区卡片**，标出解释里含糊、跳过或讲错的环节。

### 1.2 为什么反向教学在「学习科研」赛道有穿透力

| 维度 | AI 教学生（市面主流） | 学生教 AI（本功能） |
| --- | --- | --- |
| 信息流向 | AI 输出 → 学生阅读 | 学生输出 → AI 追问 |
| 理解程度 | 不可观测（读完即「好像懂了」） | **被外显化**：说不清就是没懂 |
| 失败模式 | 学生复制 AI 的解释，形成「正确性错觉」 | 解释中的含糊点被逐条记录成盲区 |
| 可评估性 | 只能统计「问了几次」 | 可统计「哪些知识点反复讲不清」 |
| 教学法依据 | 讲授式 | 苏格拉底式追问 + 费曼技巧（教是最好的学） |
| 演示观感 | 又一个聊天机器人 | 角色反转，评委 10 秒内看懂 |
| 实现成本 | 需要强模型与长上下文 | **对话逻辑 + 知识点标签 + 关键词规则**即可跑通 |

对「学习科研」赛道的穿透力来自三点：

1. **可测量**：口头/文字解释是外显行为，能被打分、被累积、被画趋势；「AI 教学生」无法产出这种证据。
2. **低成本高反差**：不需要微调模型、不需要知识图谱，靠标签 Rubric + 追问策略就能形成完整体验；叙事上却完成了一次角色反转。
3. **与科研训练同构**：答辩、复现实验、给同门讲组会，本质都是「把方法讲到别人能挑出漏洞」。反向教学把这种训练搬进了 PLC 学习。

### 1.3 在完整工作台里的位置

```
桌面四窗口（不改结构）
┌─────────────────────────┬─────────────────────────┐
│ 左：梯形图编辑           │ 右上：PLC 实时仿真       │
│  （选中梯级 / 元件）      │                         │
├─────────────────────────┼─────────────────────────┤
│ 底部通栏：变量表          │ 右下：AI Copilot         │
│                         │  ├ 模式 A 问答（原有）    │
│                         │  └ 模式 B 反向教学（新增）│
└─────────────────────────┴─────────────────────────┘
```

- 反向教学**不是**替代 Copilot，而是它的第二个模式：面板标题右侧新增分段控件「问 AI ｜ 教 AI」。
- 模式 A（问答）继续负责「帮我改 / 帮我诊断 / 帮我生成」；模式 B（反向）负责「验证我是否真懂」。
- 两种模式共享：同一个项目真源、同一套选中态、同一个 Provider 注册表、同一个卡片外壳 `CardShell`；**不共享消息流与存储切片**（见 9.5、8.4）。
- 反向教学**不产生** `AIDiff`，永远不写入 `LadderProject`；它只写入「盲区卡片」这一独立数据。

### 1.4 演示钩子

- 一句话话术（必须原样使用）：**「大多数 PLC 工具是 AI 教学生。我让学生教 AI。」**
- 辅助话术：「它不是在考你背概念，它是在装不懂，逼你把 X0、X1、Y0 一个个讲清楚。讲不清的地方，它会记下来。」
- 15 秒画面：选中 L1 → 点「让 AI 当同学」→ AI 同学问：「那我把 X0 和 X1 同时按下，Y0 和 Y1 会一起亮吗？为什么？」→ 学生解释 → 盲区卡出现「扫描顺序：跳过」。
- 钩子的关键：**问题本身有一个反直觉的正确答案**（见 3.8 与 6.5），学生第一次几乎都会答得含糊，这正是功能价值的即时证明。

### 1.5 明确不做（边界）

| 不做 | 原因 |
| --- | --- |
| 不做打分排名、不做考试系统 | 判定存在主观性，排名会放大不可信度 |
| 不做语音对话 | 纯前端 + 浏览器权限成本高，偏离主线 |
| 不做开放式闲聊 | 会稀释「装糊涂追问」的角色设定，且不可控 |
| 不替代规则引擎与诊断卡 | 规则能确定性检查的问题不应交给模型 |
| 不在反向模式中生成/修改梯形图 | 与 T-01 冲突，且会让学生误以为「AI 帮我写」 |
| 不承诺防作弊 | 复制粘贴只能被「低成本识别」，不能根治（见 11.5） |

---

## 2. 入口与交互流程

### 2.1 四个入口

| 编号 | 入口 | 触发位置 | 携带上下文 | 默认知识点 |
| --- | --- | --- | --- | --- |
| E1 | 选中梯级 | 梯级行悬浮工具条「让 AI 当同学」/ 右键菜单 | `focus.rungId` | 由该梯级结构自动推断（见 4.1） |
| E2 | 选中元件 | `ElementInspector` 底部按钮「就这个元件教我」 | `focus.rungId` + `focus.elementId` + `focus.address` | 元件种类对应标签（NC→常开常闭，TON→定时器使能） |
| E3 | 选中知识点 | Copilot 面板顶部知识点胶囊（由当前项目自动生成，最多 6 个） | `focus.tagId` | 指定标签 |
| E4 | 自由提问 | 输入框 `/teach 为什么正反转要互锁`，或自然语言命中意图（「讲给我听」「我来解释」「考考我」「别讲，让我说」） | `intent: 'reverse-teach'` + 识别到的标签 | 未识别时弹出「选一个知识点」卡片，不猜 |

入口统一落到同一个动作：

```ts
uiStore.openTutorEntry({ source, focus, tagId?, rungId?, elementId?, seedText? })
```

**E1/E2 的入口可见性**：未选中时按钮置灰并 `title="先在梯形图中选中一条梯级"`；移动端梯形图卡片选中后出现 44px 的「教 AI」按钮。

### 2.2 角色切换提示（必须显式、必须阻塞一次）

进入反向模式后，先渲染一张不可跳过的 `RoleSwitchBanner`，学生点「开始，我来解释」才产生第一条 AI 追问。

```
┌──────────────────────────────────────────────────────┐
│ ▌ 现在换你来解释                                      │
│                                                      │
│ 接下来 2~4 轮，我不再讲解。你要用自己的话，把 L1 这条  │
│ 梯级讲给我听——就当我是刚进车间的同学。                 │
│                                                      │
│ 我会故意装不懂，也会说错话来试探你，这是练习设计，       │
│ 不是程序出错，也不是我在教你错的。                      │
│                                                      │
│ 本次聚焦：互锁 · L1 正转启动 · X0 / X1 / Y0 / Y1       │
│                                                      │
│ [ 开始，我来解释 ]            [ 算了，回问答模式 ]      │
└──────────────────────────────────────────────────────┘
```

- 样式：`--color-warning-soft` 背景 + 左侧 3px `--color-warning` 竖条，圆角 12px，正文 14px。
- 角色条消失后，面板工具栏常驻徽标：`[反向教学 · AI 同学装糊涂中]`（`--color-warning` 底 + 白字，12px）。
- 输入框 placeholder 改为：「用你自己的话解释……讲不清就说不知道」。
- 首次进入（本机第一次，记录在 `settings.tutorIntroSeen`）额外在气泡上显示一次「我是同学，不是老师」。

### 2.3 一轮对话的完整状态机

```
主流程：
idle ──E1~E4──► briefing ──「开始，我来解释」──► probing
                    ▲                              │ 学生提交解释
                    │                              ▼
                    │                        evaluating（规则+模型，≤1.2s）
                    │                              │
                    │            ┌─────────────────┴─────────────────┐
                    │         有新 clear                              收敛 / 达轮次 / 超时 / 喊停
                    │            ▼                                   ▼
                    │       confirming（复述确认，不计轮次）        converged（出盲区卡）
                    │            │ 学生确认 / 否认                    │
                    └────────────┴──────────► probing                 ▼
                                                                   closed

旁路：
任意非 closed 状态 ──切走面板 / 刷新 / 切项目──► paused ──继续──► 恢复原状态
任意状态 ──学生点「讲完了，出卡」──► converged
```

| 状态 | 进入条件 | AI 行为 | 学生可做的操作 | 退出条件 |
| --- | --- | --- | --- | --- |
| `briefing` | 任一入口确认 | 不发言，只渲染角色切换卡 | 开始 / 退出 | 点「开始」→ `probing` |
| `probing` | briefing 完成、或上一轮判完 | 输出 1 条追问（含追问依据 chip） | 输入解释、「我不知道」、结束本轮 | 提交 → `evaluating` |
| `evaluating` | 学生提交 | 显示三点加载（≤1.2s，超时降级） | 无（可取消） | 判定完成 → `confirming` / `probing` / `converged` |
| `confirming` | 至少 1 个要点由非 clear 变为 clear，且未收敛 | 只复述学生的说法求确认，**不提问新内容、不给答案**：「所以你的意思是 Y1 得电时 L1 里那个常闭就断开，对吗？」 | 回「对」/「不对」/ 直接补充 | 确认或否认后 → `probing`；不计入轮次 |
| `converged` | 判定收敛 / 轮次用尽 / 超时 / 学生喊停 | 输出一句「我先记下来了」+ 盲区卡 | 定位梯级、复练、导出、关闭 | 关闭 → `closed` |
| `paused` | 切走面板 / 切换项目 / 刷新前 | 不发言 | 继续 / 放弃 | 继续 → 恢复原轮次 |
| `closed` | 关闭会话 | 不发言 | 重新开始 | — |

**轮次与时间预算（默认值，可配置）**

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `maxRounds` | 3 | 标签驱动：单标签 3 轮、双标签 4 轮、复合标签 5 轮；硬上限 5 |
| `softTimeMs` | 240000（4 分钟） | 到达后工具栏提示「还剩 1 轮，讲重点」 |
| `hardTimeMs` | 360000（6 分钟） | 到达后立即收敛并出卡，卡片标注「时间到，未覆盖的点按跳过计」 |
| `answerMaxChars` | 800 | 与 Copilot 输入限制一致 |
| `idleHintMs` | 60000 | 学生 60s 未输入，AI 补一句「要不要我换个更小的问题？」（不计轮次） |

### 2.4 中途退出与恢复

| 场景 | 处理 |
| --- | --- |
| 主动点「结束本轮」 | 弹二次确认（`Modal`）：「现在就出盲区卡？已讲过的部分会保留。」确认后收敛，`exitReason='aborted-by-student'` |
| 切到问答模式 | 会话转 `paused`，保留在 `tutorStore`；切回时顶部出现「继续上次 · 第 2/4 轮」 |
| 刷新 / 关闭浏览器 | 会话 1s 防抖落盘 `laddermind:tutor:v1`；启动时若存在 `phase ∈ {probing, confirming, paused}` 的会话，在 Copilot 面板显示恢复条 |
| 项目被修改 | 比较 `project.updatedAt` 与 `session.projectRev`：不一致则**不再继续追问**，显示「梯形图已改过，上一轮的讲解对不上了」+ [基于新图重开] [直接出卡]；`exitReason='project-changed'` |
| 切换示例场景 / 导入项目 | 同上，且旧会话只允许「出卡」，不允许继续 |
| Provider 连续失败 2 次 | 自动降级为脚本模式（第 6 章），不中断会话，只换追问来源 |
| 手机端断开 | 见 7.6，电脑端会话继续，标记「手机已离线，本机继续」 |

恢复条文案（锁定）：

```
上次的反向教学还没结束：L1 互锁 · 第 2/4 轮 · 12 分钟前
[ 继续 ]  [ 直接出卡 ]  [ 放弃 ]
```

#### 恢复的数据边界

- 只恢复 `TutorSession`（含 `turns`、`phase`、`round`、`verdicts`、`projectRev`），不恢复输入框草稿。
- `turns` 上限 12 条（4 轮 × 3 条），超出丢弃最旧的「AI 引导语」，保留每轮问答对。
- 会话超过 24 小时未继续，启动时静默归档为 `abandoned`，不再弹恢复条，但已产生的盲区卡保留。

### 2.5 交互细节（桌面）

- 追问依据 chip：AI 气泡下方一行小标签，如 `L1 · X0` `L1 · Y1 常闭` `T0 · 3000ms`，点击 → 梯形图滚动定位并高亮，仿真区对应灯脉冲一次（复用 5.5 联动 2）。
- 「我不知道」按钮：输入框右侧常驻幽灵按钮（桌面 32px / 手机 44px），点击等同发送一条结构化信号 `{ kind: 'unknown' }`，不是普通文本。
- 「讲完了，出卡」按钮：轮次 ≥2 后才出现，避免第一轮就逃跑。
- 轮次进度：按 `maxRounds` 渲染小圆点（默认 3 个，最多 5 个），已完成实心 `--color-primary`，当前空心带描边；hover 显示「第 2 轮 / 共 3 轮」。
- 键盘：`Enter` 发送、`Shift+Enter` 换行、`Esc` 触发结束确认；`aria-live="polite"` 播报新的 AI 追问。
- 发送中禁止重复提交（`tutorStore.busy`），与 `aiStore.busy` 独立，互不阻塞问答模式。

---

## 3. AI 扮演策略（核心）

### 3.1 角色设定（System Prompt 骨架）

```text
你是 LadderMind AI 的「反向教学」角色：一名刚进车间、看得懂符号但不懂为什么的同学。
你不是老师。你的任务不是讲清楚，而是让学生讲清楚。

【绝对规则】
1. 每条回复只做三件事之一：问一个更具体的问题；复述你「以为」的理解并请他确认；请求他换个说法。
2. 禁止给出正确结论、正确做法、完整讲解；禁止使用「正确答案是」「应该」「因为……所以……」这类讲解句式。
3. 只能引用下面提供的真实梯形图事实（梯级号、地址、元件种类、定时器预设、当前仿真值）。
   禁止出现未在事实清单中的地址或元件；禁止编造第 5 条梯级。
4. 每条回复必须包含至少一个对真实梯级的引用（例如「L1 里 Y1 的常闭」）。
5. 可以装糊涂、可以复述错的版本，但必须以疑问形式出现（「我以为是……对吗？」），
   不得把错误结论当事实陈述，不得诱导学生接受错误结论。
6. 一次最多问 1 个主问题 + 1 个附带小问；不要连环追问。
7. 学生说「不知道」时，不要给答案，把问题缩小一半再问一次。
8. 全程中文，口语化，单条不超过 80 字。

【本次事实清单】
{facts}

【当前聚焦】{focusLine}
【本次要验证的要点（你自己知道即可，不要说出）】{rubricPoints}
【本轮级别】{probeLevel}（1 澄清 / 2 反例 / 3 边界）
【已进行的轮次】{round}/{maxRounds}
【学生上一轮解释】{lastAnswer}
【上一轮判定】{lastVerdicts}
```

`{facts}` 由 `buildTutorFacts()` 生成，格式锁定为一行一事实：

```
L1 [正转启动：X0 启动，X2 停止（常闭），Y1 反转互锁] : NO X0 → NC X2 → NC Y1 → COIL Y0
L2 [反转启动：X1 启动，X2 停止，Y0 正转互锁] : NO X1 → NC X2 → NC Y0 → COIL Y1
L3 [正转延时：Y0 得电后开始 3s 计时] : NO Y0 → TON T0(3000ms)
L4 [延时到达，点亮运行指示灯] : NO T0 → COIL Y2
X2 停止按钮（常闭） 当前值=true；Y0 正转接触器 当前值=false；T0 已计 0ms/3000ms
```

> 事实清单只包含「聚焦梯级 ±1 行 + 被引用地址所在梯级」，总长 ≤ 1200 字符；超限时优先保留聚焦梯级与地址定义行（与 `contextBuilder` 的裁剪规则一致）。

### 3.2 必须以真实梯形图为依据

| 要求 | 实现 | 反例（禁止） |
| --- | --- | --- |
| 引用真实梯级号 | `TutorRef{kind:'rung', rungIndex}` | 「第 7 条梯级里……」 |
| 引用真实地址 | 所有 `X/Y/M/T` 地址必须存在于 `project.variables` | 「如果 X9 也按下」 |
| 引用真实元件种类 | `NO/NC/COIL/SET/RESET/TON` 必须与该梯级 `elements` 一致 | 「L2 里 Y0 的常开触点」 |
| 引用真实定时器预设 | `presetMs` 来自元件；口播统一换算为秒（3000ms → 3 秒） | 「T0 定了 5 秒」 |
| 引用真实仿真值（可选） | 仅在 `sim.status ∈ {running,paused}` 时引用当前值 | 仿真未运行时编造「X2 现在是 0」 |

**三道后置过滤器**（本地执行，不依赖模型自觉）：

```ts
// src/tutor/peerGuard.ts
export interface PeerGuardResult {
  ok: boolean;
  violations: Array<'no-ref' | 'address-unknown' | 'kind-mismatch' | 'timer-mismatch' | 'answer-leak' | 'assertive-wrong'>;
  rewritten?: string; // 命中时用脚本模板重写
}
export function guardPeerTurn(draft: string, ctx: TutorContext): PeerGuardResult;
```

| 过滤器 | 检查 | 命中处理 |
| --- | --- | --- |
| `refGuard` | 文本中至少 1 个 `TutorRef` 或可解析地址 | 用当前标签的 `TutorScript` 下一条模板重写 |
| `addressGuard` | 提取所有地址正则 `\b[XYMTC]\d{1,4}\b`，逐一校验存在性；`TON` 预设必须匹配 | 删除该句并重写；连续 2 次失败 → 整条换成脚本模板 |
| `kindGuard` | 「常开/常闭/线圈/定时器」与对应地址元件种类一致性 | 视为 `kind-mismatch`，重写 |
| `leakGuard` | 命中 Rubric 的 `mustMention` 关键短语、或讲解句式（见 3.3） | 截断该句，仅保留疑问句；若整条被截空则重写 |
| `assertGuard` | 命中「会/不会/就是/说明」+ 结论的陈述式错误判断 | 改写为「我以为是……对吗？」 |

> 设计原则：**宁可问得笨，不可讲得对**。过滤器失败时一律退回脚本模板，绝不退回「讲解」。

### 3.3 「故意听不懂」的边界

| 允许（装糊涂） | 示例（基于默认正反转项目） |
| --- | --- |
| 追问术语的具体所指 | 「你说的『锁住』，是哪个触点一直保持？是 X0 还是 Y0？」 |
| 复述一个错误理解并请求确认（疑问式） | 「我以为是 X2 按下才导通，因为它是停止按钮——对吗？」 |
| 提出一个真实可发生的输入组合 | 「那我把 X0 和 X1 同时按下，会发生什么？」 |
| 要求换一种说法 | 「你刚说的『互相牵制』我没听懂，能换成『哪个触点断开哪个线圈』来说吗？」 |
| 只承认自己懂了一小步 | 「哦，所以 Y1 得电时，L1 里那个常闭是断开的，我这一步懂了吗？」 |
| 要求举例 | 「能举一个具体地址的例子吗？就用这条梯级里的。」 |

| 禁止（会误导或越界） | 反例 |
| --- | --- |
| 输出错误结论作为事实 | 「对，X0 和 X1 同时按也没事，两个都会亮。」 |
| 输出正确答案 / 完整讲解 | 「因为互锁就是让 Y1 的常闭串在 Y0 回路里，防止短路。」 |
| 用否定式暗示答案 | 「难道不是因为 Y1 的常闭会断开吗？」（等于给出答案） |
| 编造不存在的元件 / 梯级 / 地址 | 「看第 5 条梯级里的 X9。」 |
| 与仿真实际值矛盾 | 仿真中 Y0=true，却说「Y0 现在是灭的」。 |
| 评价学生人格或能力 | 「这么简单都不懂？」 |
| 连续追问 3 个以上问题 | 「那 X2 呢？Y1 呢？T0 呢？」 |
| 把「装糊涂」变成「考背诵」 | 「请背出互锁的定义。」 |

**「我以为是……对吗？」句式的强制原因**：它同时满足两个目标——暴露学生的模糊点，又不把错误当事实。所有陈述式输出必须经过 `assertGuard` 改写为该句式。

### 3.4 追问深度分级

| 级别 | 名称 | 目的 | 触发条件 | 句式模板 | 判定价值 |
| --- | --- | --- | --- | --- | --- |
| L1 | 澄清型 | 把模糊词逼成具体元件/动作 | 第 1 轮；或判定出现「含糊」 | 「你说的『{模糊词}』具体是指 {候选A} 还是 {候选B}？」 | 区分「含糊」与「讲清楚」 |
| L2 | 反例型 | 用一个真实输入组合检验因果 | 第 2 轮；或 L1 已讲清 1 个要点 | 「那我把 {addrA} 和 {addrB} 同时按下，{outA} 和 {outB} 会怎样？为什么？」 | 暴露「背结论但推不出」 |
| L3 | 边界型 | 扫描顺序、首扫、定时器复位、按钮时长等边界 | 第 3 轮；或 L2 已讲清 | 「如果 {addr} 只按 0.1 秒就松开，{out} 还会保持吗？」「{timer} 什么时候清零？」 | 区分「懂现象」与「懂机制」 |

升级规则：

```
round 1 → L1
round 2 → L2（若上一轮全部 clear，可提前到 L2；若上一轮 skipped，仍留在 L1 并缩小问题）
round 3 → L3（仅当上一轮至少 1 个要点 clear；否则重复 L2 的另一个反例）
round 4+ → 复用 L3 题库中未问过的边界题；题库耗尽则收敛
```

- **降级规则**：同一轮判定为「跳过」或「讲错」→ 下一轮不升级，改为「同级别 + 更小粒度」的问题。
- **禁止跳级**：不允许第 1 轮直接问 L3 边界题（会把学生吓退，也失去区分度）。
- **每级题库**：每个标签至少 2 道 L1、2 道 L2、2 道 L3，写在 `src/tutor/scripts/` 中（见第 6 章）；线上模式可由模型生成，但必须落在同一级别语义内。

### 3.5 何时停止追问

| 停止条件 | 判据 | 收敛后的 AI 台词 | `exitReason` |
| --- | --- | --- | --- |
| 全部要点讲清 | 所有 `required` 要点 `level='clear'` 且置信度 ≥0.7 | 「行，这段你讲明白了。我记一下。」 | `completed` |
| 轮次用尽 | `round >= maxRounds` | 「我先记下来，剩下的下次再问你。」 | `max-rounds` |
| 时间到 | `now - startedAt >= hardTimeMs` | 「时间到，我先出一张卡。」 | `timeout` |
| 学生主动结束 | 点「讲完了，出卡」 | 「好，那我按你讲的记。」 | `aborted-by-student` |
| 连续无信息 | 连续 2 轮同一要点无新增关键词、且学生未提出新说法 | 「这块我们先记成没讲透，好不好？」 | `stalled` |
| 同一要点两次「不知道」 | `unknownCount[tag] >= 2` | 「没事，这个先记下来，回头看一眼 L1 就行。」 | `unknown` |
| 项目被修改 | 见 2.4 | 「图改了，我按刚才你说的记。」 | `project-changed` |
| Provider 不可用且脚本耗尽 | 脚本轮次用完 | 「我先按脚本问到这里。」 | `provider-error` |

**不允许**因为「模型觉得聊够了」而停止；停止必须由上述可判定条件触发。

### 3.6 学生说「我不知道」时的处理

| 档位 | 识别信号 | AI 行为（仍不讲解） | 判定 |
| --- | --- | --- | --- |
| A 完全不知道 | 文本命中「不知道/不会/没学过/忘了」且长度 <20 字 | 退出装糊涂 1 轮，给出**一个事实**（不是答案），如「提示：X2 是常闭接线，没按的时候它是 1。那它对 L1 意味着什么？」然后要求学生只回答这一个小问 | `skipped`，`needsReview=false`，卡片记「未作答」 |
| B 知道一半 | 「好像是……但是……」「大概」「可能」 | 把问题缩小为二选一：「是 X2 让 L1 断开，还是 Y1 让 L1 断开？」 | 按回答判 `vague` / `clear`，不给 `skipped` |
| C 乱猜 / 明显错 | 出现与梯形图事实矛盾的判断（如「X2 是常开」） | 用反例指出矛盾，但不揭答案：「可是 L1 里 X2 画的是常闭，这和你说的对得上吗？」 | `wrong`（附证据与矛盾点） |
| D 连续两次不知道 | `unknownCount >= 2` | 停止追问，收敛出卡，卡片给出「建议回看 L1」与最小示例 | `skipped` |

- 「我不知道」按钮与文本「不知道」走同一处理路径，但按钮会记 `unknownSignal=true`，便于统计。
- 提示只允许给**单个事实**（元件种类、预设值、当前值），不得给因果链；提示内容必须来自 `facts`。

### 3.7 反例生成规则（L2 / L3）

反例必须是「当前梯形图 + 当前引擎语义」下真实可发生的状态组合：

1. **地址必须成对存在**：`addrA`、`addrB` 均来自当前项目；输出地址必须是被问梯级的 `COIL` 地址。
2. **组合必须可执行**：X 区输入可同时为 1；不允许「把 Y0 手动按下」这类物理上不存在的操作（除非项目里有对应强制说明）。
3. **结果必须可由引擎推导**：脚本题目的参考答案由 `engine.stepOnce()` 推演，不靠模型臆测；推演结果写入 `TutorScriptStep.expectedSignal`，仅用于判定，不给学生看。
4. **不得构造项目里不存在的场景**：如无 `SET/RESET` 元件，不得问「置位和复位同时给会怎样」。
5. **边界题必须指向真实结构**：`T0` 的 3000ms、`X2` 初值 true、`L1` 在 `L2` 之前（扫描顺序）都是合法素材。

### 3.8 句式库（基于默认项目，可直接进脚本）

| 级别 | 标签 | AI 同学台词 | 追问依据 |
| --- | --- | --- | --- |
| L1 | 互锁 | 「你说『互相锁住』，我不太懂——是 X0 把 Y1 关掉，还是 Y1 把 Y0 关掉？」 | L1 · Y1 常闭 |
| L2 | 互锁 | 「那我把 X0 和 X1 同时按下，Y0 和 Y1 会一起亮吗？为什么？」 | L1/L2 · X0 X1 Y0 Y1 |
| L3 | 扫描周期 | 「如果 X0 和 X1 是同一瞬间按下的，程序先算 L1 还是先算 L2？这会影响谁亮吗？」 | L1 → L2 顺序 |
| L1 | 常开常闭 | 「X2 是停止按钮，我以为是按下去才是 1，可图上画的是常闭——那我平时不按它，它到底是几？」 | L1 · X2 NC |
| L2 | 自锁 | 「我松开 X0 以后，L1 里还有谁能让 Y0 继续得电？我没找到。」 | L1 · X0/Y0 |
| L3 | 定时器复位 | 「Y0 灭一下又亮，T0 是接着上次的 1.5 秒继续，还是从 0 开始？」 | L3 · T0 3000ms |
| L1 | 双线圈 | 「我看到 Y0 在两个地方都出现了，那到底听谁的？」 | 双线圈梯级 |
| L3 | 输出刷新 | 「L2 里的 Y0 常闭，用的是这一轮刚算出来的 Y0，还是上一轮的 Y0？」 | L2 · Y0 NC |

> 句式库的作用：既是离线脚本的素材，也是线上模式 `leakGuard` 命中后的重写来源。

---

## 4. 知识点标签与理解判定

### 4.1 标签体系（配置化、可扩展）

标签定义在 `src/tutor/concepts.ts`，注册表模式（与 `rules/registry`、`templates/registry` 同构），新增标签 = 新增一个配置对象 + 一行注册。

```ts
// src/tutor/concepts.ts（契约）
export type ConceptTagId =
  | 'interlock'        // 互锁
  | 'self-hold'        // 自锁
  | 'no-nc'            // 常开 / 常闭
  | 'stop-circuit'     // 停止回路
  | 'scan-cycle'       // 扫描周期
  | 'output-refresh'   // 输出刷新
  | 'double-coil'      // 双线圈
  | 'timer-enable'     // 定时器使能
  | 'timer-reset'      // 定时器复位
  | 'rising-edge';     // 上升沿

export interface ConceptTag {
  id: ConceptTagId;
  label: string;                 // "互锁"
  short: string;                 // 胶囊文案，≤8 字："为什么正反转要互锁"
  /** 从当前项目结构推断该标签是否适用；返回命中的梯级/地址，便于入口高亮 */
  detect(project: LadderProject): TagDetection | null;
  /** 关联的确定性规则 id（有则复用规则结果做事实校验） */
  ruleIds: RuleId[];
  /** 讲解要点清单 */
  rubric: RubricPoint[];
  /** 追问题库（三级） */
  probes: ProbeTemplate[];
  /** 该标签下"最小示例/回看建议" */
  reviewHint: (project: LadderProject) => ReviewHint;
}

export interface TagDetection {
  confidence: 'certain' | 'likely';
  rungIndexes: number[];
  addresses: string[];
  /** 推断依据，UI 悬浮显示，如"L1 含 Y1 常闭，L2 含 Y0 常闭" */
  reason: string;
}

export interface ProbeTemplate {
  level: 1 | 2 | 3;
  /** 模板变量：{rungNo} {addrA} {addrB} {outA} {outB} {timer} {presetSec} */
  text: string;
  refs: TutorRef[];
  /** 只用于判定的参考答案（不给学生看） */
  expectedSignal?: string;
}
```

### 4.2 RubricPoint 结构

```ts
export interface RubricPoint {
  id: string;                    // "interlock.consequence"
  tagId: ConceptTagId;
  label: string;                 // "说明同时吸合的后果"
  /** 必备要素：按同义词组组织，命中任一即算覆盖 */
  mustMention: string[][];
  /** 常见含糊点：命中则降为 vague（即使必备要素都命中） */
  vagueMarkers: string[];
  /** 常见错误说法：命中且无否定词则判 wrong */
  wrongPatterns: string[];
  /** 正确要点的人话版本，用于盲区卡"正确要点"一栏 */
  correctStatement: string;
  /** 回看定位 */
  review?: { rungIndex?: number; addresses?: string[] };
}
```

### 4.3 各标签的讲解要点清单（基于默认项目）

> 以下 `must` 为必备要素，`vague` 为常见含糊点，`wrong` 为常见错误说法。同义词用 `/` 分隔。

| 标签 | 必备要素（RubricPoint） | 常见含糊点 | 常见错误说法 |
| --- | --- | --- | --- |
| **互锁** `interlock` | ① 两个接触器不能同时吸合（`同时/一起/不能都` + `吸合/得电/亮`）<br>② 后果：主回路短路 / 电机反转冲击（`短路/相间/烧/冲击/损坏`）<br>③ 实现：一方的常闭触点串在另一方线圈回路（`Y1 常闭/串/回路/断开`）<br>④ 同时按下时谁先亮取决于扫描顺序（先算 L1） | 只说「为了安全」不说后果；只说「互相锁住」不说谁串谁；用「程序先后」替代触点互锁 | 「互锁是为了让两个电机都能转」；「X0 和 X1 同时按，两个都不会亮」（忽略扫描顺序） |
| **自锁** `self-hold` | ① 松开启动按钮后靠自身触点保持（`保持/继续/松开还`）<br>② 保持路径与启动条件并联 | 「它自己会记住」；「线圈自己给自己供电」（不说触点） | 「Y0 靠 X0 一直按着才亮」；「自锁就是定时器」 |
| **常开常闭** `no-nc` | ① 常开：动作才接通；常闭：平时接通、动作断开<br>② X2 是常闭接线，未按下时值为 1 | 「常闭就是关着」；「0 就是断开」 | 「X2 平时是 0」；「常闭按下才导通」 |
| **停止回路** `stop-circuit` | ① X2 串在 L1/L2 的主回路里<br>② X2 断开 → 两个输出都失电 | 「停止按钮直接断电」；「停止只停当前方向」 | 「X2 只停正转，不停反转」；「停止按钮接常开」 |
| **扫描周期** `scan-cycle` | ① 读输入 → 执行逻辑 → 更新输出 → 收尾<br>② 逐梯级顺序执行，L1 先于 L2<br>③ 同扫描内的写回会影响后续梯级读到的新值 | 「同时执行」；「所有梯级一起算」 | 「PLC 是并行计算的」；「Y0 和 Y1 一定同时亮」 |
| **输出刷新** `output-refresh` | ① 输出映像区在扫描末统一刷新到 Y 区<br>② 梯形图内部读到的是映像区当前值（含本扫描已提交的写） | 「线圈一得电灯就亮」（忽略刷新阶段）；分不清「映像区」与「物理输出」 | 「Y0 得电的同一瞬间接触器就吸合」；「输出刷新就是重新扫描」 |
| **双线圈** `double-coil` | ① 同一地址被多个 COIL 驱动是错误用法<br>② 同一扫描内后写覆盖先写 | 「两个线圈都会生效」；「谁先写谁生效」 | 「双线圈输出更保险」；「两个线圈会互相叠加」 |
| **定时器使能** `timer-enable` | ① T0 的使能条件是 Y0 得电（L3 的 NO Y0）<br>② 使能期间累计，3000ms 到 → T0 位为 1 | 「T0 一直在计时」；「T0 由 X0 启动」 | 「T0 上电就开始计时」；「T0 是 3 秒后自动复位 Y0」（本项目 T0 只点亮 Y2） |
| **定时器复位** `timer-reset` | ① 使能断开 → 当前值清零<br>② 再使能重新从 0 开始 | 「会接着上次继续」；「复位要手动」 | 「T0 断一下会保留一半时间」；「T0 需要 RESET 指令清零」 |
| **上升沿** `rising-edge` | ① 只在信号由 0→1 的那个扫描有效<br>② 按住不放不会重复触发 | 「按着就一直触发」；「上升沿等于常开」 | 「上升沿就是一直通电」；「松开时触发」 |

> **结构未建模的诚实标注**：当前 `ElementKind` 没有 `P`（上升沿）元件与并联建模的完整 UI，`rising-edge` 的 `detect()` 返回 `null`，只能由学生手动从知识点胶囊选择；此时判定只基于口述，卡片上标注「该知识点尚未在图中建模，判定仅基于你的解释」。禁止假装从图里检测到了上升沿。

### 4.4 判定输出四档

| 档位 | 名称 | 操作化定义 | 必要条件 | 卡片配色 |
| --- | --- | --- | --- | --- |
| `clear` | 讲清楚 | 该 RubricPoint 的**全部** `mustMention` 组均命中，且无 `vagueMarkers`，且无否定/矛盾 | 至少 1 句可引用原话 | `--color-success` |
| `vague` | 含糊 | 命中部分必备要素，或命中 `vagueMarkers`，或只有代词/泛指（「它」「那个东西」） | 有原话可引 | `--color-warning` |
| `skipped` | 跳过 | 完全未提及该要点；或「不知道」；或文本长度 <12 字且无地址 | 无原话时记「未作答」 | `--color-text-muted`（`#94A3B8` 边框） |
| `wrong` | 讲错 | 命中 `wrongPatterns` 且无否定词；或与项目事实矛盾（元件种类、地址、预设值、当前值） | 必须附「学生原话 + 矛盾事实」两条证据 | `--color-danger` |

**证据句（evidence）规则**

1. 证据必须是学生原话的**连续子串**（去掉首尾空白），不改写、不概括。
2. 一条判定可有多条证据，最多 2 条；卡片展示时高亮证据中的关键词。
3. `skipped` 且学生确实未发言时，证据展示为「（本轮未提及）」。
4. 模型给出的证据若无法在学生原文中做子串匹配 → **丢弃该条模型判定**，降级为规则判定结果。

### 4.5 混合判定：规则 + 模型

```
学生解释
   │
   ├─► ① 归一化：去空白、全角转半角、统一「常开/常闭」写法、切句
   │
   ├─► ② 规则层（离线可用、可解释）
   │      · 同义词组命中（mustMention）
   │      · 否定检测：命中关键词前后 12 字窗口内出现「不/没/不会/不能/并非」→ 记为否定
   │      · 地址覆盖：解释中提到的真实地址集合 vs 聚焦梯级地址集合
   │      · 事实矛盾：元件种类/预设值/当前值 vs project
   │      · 长度与代词密度：<12 字或代词占比 >30% → 降为 vague
   │
   ├─► ③ 模型层（仅 live Provider）
   │      · 输入：facts + rubric + 学生原话
   │      · 输出：逐要点 {level, evidenceQuote, missing}
   │      · 校验：evidenceQuote 必须是原文子串，否则丢弃
   │
   └─► ④ 融合（保守优先）
          · 规则判 wrong（强证据）→ wrong，置信度 0.9
          · 模型判 wrong 且规则非 clear → wrong，置信度 0.7
          · 规则 clear + 模型 clear → clear，置信度 0.85
          · 规则 clear + 模型 vague → vague，置信度 0.6，needsReview=true
          · 规则 vague + 模型 clear → vague（不升级），needsReview=true
          · 两者都 skipped → skipped，置信度 0.9
          · 冲突跨 2 档以上 → skipped? 否：取较低档并 needsReview=true
```

**规则层的可解释输出**（必须能在 UI 里展开）：

```ts
export interface RuleEvaluation {
  pointId: string;
  matchedGroups: string[];      // 命中的同义词组 id，如 ["interlock.simultaneous"]
  missingGroups: string[];
  negated: boolean;             // 关键词被否定
  addressHits: string[];        // ["X0","X1","Y0"]
  contradictions: string[];     // ["称 X2 为常开，实际为 NC"]
  vagueMarkers: string[];
  level: UnderstandingLevel;
  confidence: number;
}
```

**覆盖率与档位阈值（锁定）**

```
coverage = matchedGroups / mustMention.length
若 contradictions 非空                    → wrong
若 wrongPatterns 命中且未被否定            → wrong
若 coverage === 1 且 vagueMarkers 为空     → clear
若 coverage >= 0.34                        → vague
否则                                       → skipped
```

> 规则层故意做得「保守」：宁可判含糊，不轻易判讲清楚。因为误判「已理解」的代价远大于误判「还需复习」。

### 4.6 置信度与人工复核降级

| 置信度 | 区间 | 展示 | 行为 |
| --- | --- | --- | --- |
| 高 | ≥0.8 | 不显示额外提示 | 正常出卡 |
| 中 | 0.6~0.8 | 卡片右上角「置信度 中」 | 仍出卡，`needsReview=true` |
| 低 | <0.6 | 「置信度 低 · 建议人工复核」+ 浅黄底提示条 | 出卡，但**不显示「已掌握」绿色总结**；聚合视图不计入「已解决」 |

强制 `needsReview=true` 的情形：

1. 脚本/离线模式（第 6 章）。
2. 规则与模型跨 2 档冲突。
3. 学生点击「判定有误」。
4. 解释与自身梯形图一致性检查未通过（11.5）。
5. 该标签 `detect()` 为 `null`（未在图中建模）。

复核入口：盲区卡右上角「⋯ → 我认为判定有误」，弹出对比面板（学生原话 + 命中/缺失关键词 + 判定理由），提供三选一：`我确实没说到` / `我说了但被漏掉` / `跳过这次`。选择结果写入 `BlindSpotCard.review`，并永久把该次判定标为 `needsReview`。

### 4.7 标签与规则的协作边界

| 能力 | 归属 | 说明 |
| --- | --- | --- |
| 判断「有没有互锁 / 有没有双线圈」 | 规则引擎（确定性） | 复用 `missing-interlock`、`double-coil` 的检测结果作为事实，不交给模型 |
| 判断「学生有没有讲出后果」 | 规则关键词 + 模型 | 语义问题，规则只能做粗筛 |
| 判断「学生说的和图纸是否一致」 | 规则（事实矛盾检测） | 地址/种类/预设值可比对，最可靠 |
| 生成追问 | 模型（live）/ 脚本（demo） | 但必须过 3.2 的三道过滤器 |

---

## 5. 知识盲区卡片（BlindSpotCard）

### 5.1 数据结构

```ts
// src/types/tutor.ts（契约）
export type UnderstandingLevel = 'clear' | 'vague' | 'skipped' | 'wrong';

export interface MissedPoint {
  pointId: string;               // RubricPoint.id
  label: string;                 // "说明同时吸合的后果"
  level: Exclude<UnderstandingLevel, 'clear'>;
  /** 学生原话子串；未提及时为空 */
  quote?: string;
  /** 规则给出的说明，如"提到了『互相锁住』，但没有说明谁串谁" */
  note?: string;
  /** 正确要点（人话），直接来自 RubricPoint.correctStatement */
  correctStatement: string;
}

export interface CoveredPoint {
  pointId: string;
  label: string;
  quote: string;
}

export interface BlindSpotOccurrence {
  at: string;                    // ISO
  sessionId: string;
  level: UnderstandingLevel;
  quote?: string;
}

export interface BlindSpotCard {
  id: string;                    // "bs_xxx"
  sessionId: string;
  projectId: string;
  projectName: string;           // 冗余存储，项目删除后卡片仍可读
  tagId: ConceptTagId;
  tagLabel: string;              // "互锁"
  /** 总体档位 = 所有要点中最差的一档（wrong > vague > skipped > clear） */
  level: UnderstandingLevel;
  /** 学生最代表性的一句原话（用于卡片标题下的引文） */
  quote: string;
  missed: MissedPoint[];
  covered: CoveredPoint[];
  /** 回看建议 */
  review: {
    rungIndex: number | null;
    addresses: string[];
    exampleId?: string;          // 建议回看的模板 id，如 motor-forward-reverse
    hint: string;                // "回看 L1：Y1 的常闭触点串在 Y0 线圈之前"
  };
  /** 下次复练建议，一句话，可直接作为下次入口的问题 */
  nextPractice: string;          // "下次试试：X0 和 X1 同时按下，谁先亮？"
  confidence: number;            // 0~1
  needsReview: boolean;
  mode: TutorMode;               // 'live' | 'scripted'
  createdAt: string;
  updatedAt: string;
  /** 同一知识点的历史出现记录（含本次），最多 10 条 */
  occurrences: BlindSpotOccurrence[];
  status: 'new' | 'repeated' | 'improving' | 'resolved';
  /** 是否仍保留在"待复习"列表 */
  active: boolean;
}
```

字段使用规则：

| 字段 | 规则 |
| --- | --- |
| `level` | 取 `missed` 中最差档位；全 clear 时不会生成卡片 |
| `quote` | 优先取 `missed[0].quote`；无则取学生本轮最长的一句 |
| `missed` | 只放 `vague/skipped/wrong`，`clear` 放 `covered` |
| `occurrences` | 首次创建时含 1 条；合并时追加并裁到 10 条 |
| `confidence` | 本次会话该标签所有要点置信度的最小值（保守） |
| `active` | `resolved` 后置 false，但保留在档案中 |

### 5.2 呈现内容与层级

盲区卡分三层呈现，**默认只出现 L1**，避免打断对话节奏。

**L1：会话内卡片（消息流最后一条）**

```
┌────────────────────────────────────────────────────────┐
│ ▌知识盲区 · 互锁                    含糊 · 置信度 中    │
│                                                        │
│ 你说：「就是互相锁住，不让它们一起动。」                  │
│                                                        │
│ 没讲透的地方                                            │
│  ⚠ 同时吸合的后果      — 只说了"不让一起动"，没说为什么   │
│  ⚠ 互锁靠哪个触点实现  — 没指出 Y1 的常闭串在 Y0 回路    │
│  ✓ 两个输出不能同时得电                                  │
│                                                        │
│ 回看：L1 · Y1 常闭      [ 定位到梯级 ]   [ 展开详情 ]     │
│ 下次复练：X0 和 X1 同时按下，Y0 和 Y1 谁先亮？            │
│                                                        │
│ [ 再练一次 ]  [ 存入盲区档案 ]  [ 导出 ]                 │
└────────────────────────────────────────────────────────┘
```

- 左侧 3px 竖条颜色 = 总体档位色（`vague` → warning）。
- 标题行右侧：档位徽标 + 置信度（高/中/低），不显示百分比。
- `wrong` 档会多一行红色说明：「与你图中的事实不符：…」，并附矛盾证据。
- `skipped` 档的条目用「—」而不是「⚠」，文案为「未提及」。

**L2：展开详情（卡片内联展开，不弹窗）**

增加三块内容：

1. **原话逐句标注**：学生解释按句拆分，命中的关键词下方加 2px 下划线（`--color-success`），含糊处黄色底，矛盾处红色底。
2. **正确要点列表**：直接展示 `correctStatement`，措辞中性，不用「你错了」。
3. **本次追问轨迹**：折叠的时间线（第 1 轮问什么 / 你说了什么 / 判定），最多 4 轮，供复盘。

**L3：盲区档案抽屉（跨会话累积）**

从 Copilot 工具栏「盲区档案」按钮打开右侧抽屉（桌面宽 360px，移动端全屏 Sheet）：

```
盲区档案 · 《电机正反转互锁》                     [导出全部]
┌────────────────────────────────────────────────────┐
│ 互锁            出现 3 次   ● ● ○   最近：含糊       │
│ 扫描周期        出现 2 次   ● ○     最近：讲错       │
│ 常开常闭        出现 1 次   ●       最近：含糊       │
│ 定时器复位      已解决（连续 2 次讲清楚）             │
└────────────────────────────────────────────────────┘
```

- 每个知识点一行，点击 → 展开该知识点的历史卡片列表（时间倒序）。
- 圆点序列：最近 5 次档位色点（绿/黄/灰/红），左旧右新。
- 顶部可切换「当前项目 / 全部项目」。

### 5.3 交互动作

| 动作 | 行为 |
| --- | --- |
| 定位到梯级 | `uiStore.focusRung(rungIndex)` + 高亮相关地址，抽屉自动收起（移动端） |
| 展开详情 | 卡片内联展开，不改路由 |
| 再练一次 | 以同一 `tagId` + `rungIndex` 调 `startTutorSession()`，新会话继承上次的 `nextPractice` 作为第一问方向 |
| 存入盲区档案 | 默认自动保存；按钮用于「手动置顶」该卡，`status='repeated'` 时置顶 |
| 导出 | 单卡导出 JSON；档案抽屉「导出全部」导出 JSON + Markdown 摘要 |
| 判定有误 | 见 4.6，打开对比面板 |
| 删除 | 卡片右上「⋯ → 删除」，仅本机删除，二次确认 |

### 5.4 多次练习的盲区累积视图

**合并键**：`projectId + '::' + tagId`（同一项目同一知识点）。

```ts
export function mergeBlindSpots(existing: BlindSpotCard[], incoming: BlindSpotCard): BlindSpotCard[];
```

合并规则：

| 情形 | 处理 |
| --- | --- |
| 无历史 | 新建，`status='new'`，`occurrences=[本次]` |
| 已有，本次更差或相同 | 保留旧卡 id，`occurrences` 追加，`status='repeated'`，`updatedAt` 更新，`level` 取本次 |
| 已有，本次更好（档位提升 ≥1 档） | `occurrences` 追加，`status='improving'`，卡片标题加「比上次进步」 |
| 连续 2 次 `clear`（含本次） | `status='resolved'`，`active=false`，从待复习列表移除，档案保留 |
| `resolved` 后再次出现问题 | 复活：`status='repeated'`，`active=true`，加一行「复发了」 |
| 同一知识点超过 100 条历史 | 只保留最近 100 条卡片，`occurrences` 每卡 10 条 |

**重复出现时的呈现文案（锁定）**

- 第 1 次：「知识盲区 · 互锁」
- 第 2 次：「知识盲区 · 互锁（第 2 次）」
- 第 3 次及以后：「知识盲区 · 互锁（第 3 次 · 一直卡在这里）」，并在卡片顶部加一行：
  「上次你也略过了『互锁靠哪个触点实现』。这次要不要直接讲这一点？」

> 「一直卡在这里」只在连续 3 次非 clear 时出现，避免打击；一旦 `improving` 立即移除。

### 5.5 存储与导出

新增一个 localStorage key（沿用统一前缀与集中定义规范）：

| Key | 内容 | 大小预算 | 写入时机 |
| --- | --- | --- | --- |
| `laddermind:tutor:v1` | `{ schemaVersion: 1, sessions: TutorSession[], blindSpots: BlindSpotCard[], aggregates: BlindSpotAggregate[] }` | < 80KB | 会话结束/卡片生成后 1s 防抖 |

- 会话保留最近 20 条，盲区卡最多 100 条，聚合最多 50 条；超限按 `updatedAt` 淘汰最旧。
- 写满时（`QuotaExceededError`）：先清理已 `closed` 且超过 7 天的会话 → 再清理 `resolved` 卡片 → 仍失败则 Toast「盲区档案已满，请先导出」。
- 隐私：不存原始项目快照，只存卡片必要的地址与引文；导出文件不含 API Key、配对码。
- 导出格式：
  - 单卡 JSON：`laddermind-blindspot-{tagId}-{YYYYMMDD}.json`
  - 全部 JSON：`laddermind-blindspots-{projectName}-{YYYYMMDD}.json`
  - Markdown 摘要（用于学习报告）：按知识点分组，含出现次数、最近档位、最近引文、建议复练。

**空状态**：档案抽屉无数据时显示「还没有盲区记录。选一条梯级，让 AI 当一次同学试试。」+ 入口按钮。

---

## 6. 无 API Key / 断网降级

### 6.1 降级触发条件

| 条件 | 判定 | 降级动作 |
| --- | --- | --- |
| Provider `mode='demo'`（默认） | 启动即知 | 全程脚本模式 |
| 未填 API Key | `requiresKey && !key` | 脚本模式，顶部标识 |
| `navigator.onLine === false` | 监听 `offline` 事件 | 立即切脚本（本轮不中断） |
| 请求超时 8s / 连续失败 2 次 | `provider` 层计数 | 切脚本，Toast 一次「模型不可用，已切换为脚本追问」 |
| 429 / 5xx | 响应码 | 同上，冷却 60s 后再试 live |
| 判定请求失败但追问成功 | 两次请求独立 | 判定用规则层（`mode='scripted'` 标注），追问仍 live |

**原则**：降级只换「问题从哪来」和「判定精度」，**不改变会话状态机、不改变卡片结构、不改变验收路径**。

### 6.2 脚本式「装糊涂追问」引擎

```ts
// src/tutor/scriptedTutor.ts（契约）
export interface TutorScriptStep {
  id: string;
  level: 1 | 2 | 3;
  /** 模板，支持 {rungNo} {addrA} {addrB} {outA} {outB} {timer} {presetSec} {value} */
  text: string;
  refs: TutorRef[];
  /** 触发条件：默认按顺序；可要求上一轮判定档位或学生关键词 */
  when?: {
    round?: number;
    lastVerdict?: UnderstandingLevel;
    studentMentions?: string[];   // 命中任一关键词才用这条
  };
  /** 只用于判定/演示校验的参考答案 */
  expectedSignal?: string;
}

export interface TutorScript {
  id: string;                     // "interlock.motor.v1"
  tagId: ConceptTagId;
  /** 适用条件：项目结构需满足（如存在互锁组） */
  match(project: LadderProject): boolean;
  steps: TutorScriptStep[];
}

export function pickScriptedStep(input: {
  script: TutorScript;
  session: TutorSession;
  lastAnswer?: string;
  lastVerdicts?: UnderstandingVerdict[];
}): TutorScriptStep | null;
```

选择算法（确定性，无随机）：

```
1. 过滤 when 不满足的步骤
2. 优先选「级别 = 当前应问级别」且未使用过的步骤
3. 若学生上一轮提到某关键词，优先选 studentMentions 命中的步骤（顺着学生的话问）
4. 同级没有可用步骤 → 降级到上一级未用步骤
5. 全部用完 → 返回 null（触发收敛）
```

模板变量填充来自 `TutorContext`：

```ts
export interface TutorContext {
  project: LadderProject;
  sim: SimState;
  focus: { rungIndex?: number; elementId?: string; address?: string; tagId?: ConceptTagId };
  facts: string;                  // 与 3.1 的 facts 同源
  refs: TutorRef[];
  addresses: string[];            // 聚焦梯级涉及的地址
}
```

内置脚本（阶段 7 至少交付 6 个）：

| 脚本 id | 标签 | 适用项目 | 步骤数 |
| --- | --- | --- | --- |
| `interlock.motor.v1` | 互锁 | 含互锁组 | 6（L1×2 / L2×2 / L3×2） |
| `no-nc.motor.v1` | 常开常闭 | 含 X2 常闭 | 5 |
| `stop-circuit.motor.v1` | 停止回路 | 含停止按钮 | 4 |
| `scan-cycle.generic.v1` | 扫描周期 | ≥2 梯级 | 5 |
| `timer-enable.generic.v1` | 定时器使能 | 含 TON | 4 |
| `timer-reset.generic.v1` | 定时器复位 | 含 TON | 4 |

脚本片段示例（可直接实现）：

```ts
{
  id: 'interlock.motor.v1',
  tagId: 'interlock',
  match: (p) => p.rungs.some((r) => r.elements.some((e) => e.kind === 'NC' && e.group)),
  steps: [
    {
      id: 'l1-clarify-1', level: 1,
      text: '你说「互相锁住」，我不太懂——是 {addrA} 把 {outB} 关掉，还是 {outB} 把 {addrA} 关掉？',
      refs: [{ kind: 'rung', rungIndex: 1 }, { kind: 'element', address: 'Y1' }],
      when: { round: 1 },
    },
    {
      id: 'l2-counter-1', level: 2,
      text: '那我把 {addrA} 和 {addrB} 同时按下，{outA} 和 {outB} 会一起亮吗？为什么？',
      refs: [{ kind: 'rung', rungIndex: 1 }, { kind: 'address', address: 'X1' }],
      when: { round: 2 },
      expectedSignal: '顺序扫描：L1 先写 Y0=1，L2 的 NC Y0 随即断开 → 仅 Y0 亮（以引擎写回语义为准）',
    },
    {
      id: 'l3-order-1', level: 3,
      text: '如果两个按钮是同一瞬间按下的，程序先算 L1 还是先算 L2？这会影响谁亮吗？',
      refs: [{ kind: 'rung', rungIndex: 1 }, { kind: 'rung', rungIndex: 2 }],
      when: { round: 3 },
    },
  ],
}
```

> 脚本中的地址注入必须来自 `detect()` 结果，不得在脚本里硬编码 `X0/Y0` 之外的第二套电路；换项目时脚本仍能跑（`match` 不满足则该标签不出现在入口）。

### 6.3 离线关键词判定

离线只跑规则层（4.5 的 ②）：

| 能力 | 离线支持 | 说明 |
| --- | --- | --- |
| 必备要素覆盖 | ✅ | 同义词组表 |
| 否定检测 | ✅ | ±12 字窗口 |
| 地址覆盖 | ✅ | 正则 + 项目校验 |
| 事实矛盾（种类/预设/当前值） | ✅ | 最可靠的一类 |
| 含糊标记 | ✅ | vagueMarkers |
| 语义等价表达 | ❌ | 「一个吸住另一个就松」识别不到 → 判 vague |
| 跨句推理 | ❌ | 只做句内与相邻句 |

因此离线模式的**最高档位只到 `vague` 或 `clear`**，且 `clear` 要求 `coverage === 1` 且无任何含糊标记；`wrong` 只在显式错误表命中时给出。

### 6.4 降级时的界面提示

| 位置 | 文案 | 样式 |
| --- | --- | --- |
| 面板工具栏 | `[演示模式 · 脚本追问]` | 与现有 `ProviderBadge` 同款灰底徽标 |
| 首次降级 | Toast：「模型不可用，已切换为内置脚本追问，练习流程不变」 | info，3s |
| 判定结果 | 卡片标题右侧「置信度 低 · 脚本判定仅供参考」 | `--color-warning` 文字 |
| 卡片底部 | 一行小字：「脚本模式只识别关键词，换个说法可能被漏判。」 | 12px muted |
| 盲区档案 | 该卡片带「脚本」角标 | 12px 边框标签 |

**绝不**在降级时伪造「已掌握」结论；也**绝不**因为降级而跳过出卡。

### 6.5 完整一轮演示剧本（脚本模式，可离线）

场景：默认项目《电机正反转互锁》，选中 L1，点击「让 AI 当同学」。本次只聚焦一个标签，`maxRounds=3`。

| 轮次 | 角色 | 内容 | 判定/动作 |
| --- | --- | --- | --- |
| — | 系统 | 角色切换卡：「现在换你来解释……聚焦：互锁 · L1 · X0/X1/Y0/Y1」 | `briefing`，等待点击 |
| 1 | AI 同学 | 「你说说看，L1 这条梯级是干什么的？我看它有 X0、X2、Y1 三个触点。」 | L1 澄清；refs: L1、X0/X2/Y1 |
| 1 | 学生 | 「X0 按下就正转，X2 是停止，Y1 是防止反转一起动。」 | 规则判定：`interlock.simultaneous` vague（只说了「防止一起动」）；`interlock.implement` skipped（没说 Y1 常闭串在哪）；`no-nc` 未涉及 |
| 2 | AI 同学 | 「那我把 X0 和 X1 同时按下，Y0 和 Y1 会一起亮吗？为什么？」 | L2 反例；refs: L1/L2、X0/X1/Y0/Y1 |
| 2 | 学生 | 「不会一起亮，因为有互锁，Y1 亮了 Y0 就断开。」 | `interlock.simultaneous` clear（不能同时得电）；`interlock.order` skipped（未提同扫描/顺序）；`interlock.implement` vague（仍没说「Y1 常闭串在 Y0 回路」） |
| 3 | AI 同学 | 「可我还是不懂：如果两个按钮是同一瞬间按下的，程序先算 L1 还是 L2？这会影响谁亮吗？」 | L3 边界；refs: L1→L2 顺序 |
| 3 | 学生 | 「应该……同时算吧？反正有互锁。」 | `interlock.order` **wrong**（PLC 顺序扫描，不是并行）；证据句「同时算吧」 |
| 3 结束 | AI 同学（收尾） | 「我先记下来了。下次你再跟我讲讲『先算谁』这件事？」 | 收敛，`exitReason='max-rounds'`；不再产生新追问 |
| — | 系统 | 生成盲区卡：总体「讲错」；未讲透：扫描顺序（讲错）、互锁实现（含糊）；已讲清：两个输出不能同时得电；回看 L1/L2；下次复练「X0 和 X1 同时按下，谁先亮？」 | 卡片入档，手机端同步 |

> 这段剧本同时是**验收样本**：无网络、无 Key 时必须能完整复现，且判定结果与上表一致（允许措辞差异，不允许档位差异）。

### 6.6 降级不变量

1. 4 轮内必须产出盲区卡（脚本不足 4 步时，允许 2 轮收敛）。
2. 每条追问必须含真实地址与梯级号（`guardPeerTurn` 在脚本模式下同样执行）。
3. 不出现「正确答案」字样，不出现 3.3 禁止句式。
4. 单轮响应 <300ms（纯本地计算，无需加载动画；仍保留 200ms 最小间隔避免闪烁）。
5. 判定必须显示脚本模式提示，且 `needsReview=true`。
6. 断网/刷新后，已产生的卡不丢（已落盘）。

---

## 7. 跨端协同（手机「教 AI」+ 电脑看盲区）

### 7.1 手机端入口与布局

**不新增第 6 个 Tab**（保持 `design.md` 五 Tab 契约）。入口放在「Copilot」Tab 内：

```
┌──────────────────────────────────────┐
│  AI Copilot                          │
│  ┌────────────┬────────────┐         │
│  │  问 AI     │  教 AI  ●  │ ←分段控件 44px
│  └────────────┴────────────┘         │
│  ▌现在换你来解释（角色卡，可折叠）      │
│                                      │
│  ┌──────────────────────────────┐    │
│  │ 同学：那我把 X0 和 X1 同时按下，│    │ ← 左侧白底气泡
│  │ Y0 和 Y1 会一起亮吗？          │    │
│  └──────────────────────────────┘    │
│              ┌──────────────────────┐│
│              │ 我：不会，因为有互锁… ││ ← 右侧主色浅底
│              └──────────────────────┘│
│  [ 我不知道 ] [ 讲完了，出卡 ]        │ ← 44px 胶囊
│  ┌──────────────────────────────┐    │
│  │ 用你自己的话解释……            │    │ ← 吸底输入框
│  └──────────────────────────────┘    │
├──────────────────────────────────────┤
│  梯形图   仿真   Copilot  变量  远程   │
└──────────────────────────────────────┘
```

- 分段控件高 44px，两段各占 50%，选中态 `--color-primary-soft` 背景 + 主色文字。
- 知识点的入口：手机端梯形图 Tab 选中某梯级卡片后出现「教 AI」按钮；或进入「教 AI」分段后，顶部横向滚动的知识点胶囊（容器内滚动，不产生页面横向溢出）。
- 输入框吸底（键盘弹起 `position: sticky`），`font-size: 16px` 防 iOS 缩放。
- 气泡最大宽 84%，`overflow-wrap: anywhere`；地址用等宽字体 13px（`X0` 不折行）。
- 「我不知道」「讲完了」按钮 44×44，间距 ≥8px，同一行放不下时换行而不是缩放。
- 盲区卡在手机端只显示 L1 精简版（标题 + 引文 + 2 条未讲透 + 定位按钮），点击「在电脑上看详情」提示电脑端档案抽屉。

### 7.2 消息流时序

```
手机端（client）                        电脑端（host）
   │ 学生点「教 AI」                        │
   │── tutor(session-open-request) ───────►│
   │                                       │ 校验收到的 projectRev 是否最新
   │◄──── tutor(session-open, facts) ──────│ 回传本轮事实清单 + 第一条追问
   │                                       │
   │ 学生输入解释                            │
   │── tutor(student-turn) ───────────────►│ 判定（规则 + 可选模型）
   │                                       │ 写 tutorStore / 生成卡片
   │◄──── ack(turnId) ─────────────────────│
   │◄──── tutor(verdict + peer-turn) ──────│
   │                                       │
   │ 第 N 轮结束                             │
   │◄──── tutor(blindspot) ────────────────│ 卡片已落盘
   │◄──── ai(blindspot-summary) ───────────│ 可选：复用 ai topic 推摘要
```

**权威端约定**：判定与卡片生成只在电脑端（host）执行，手机端只负责输入与渲染。理由：项目真源、仿真状态、规则引擎、存储都在 host；双端各自判定会产生不一致。

### 7.3 复用与新增的消息类型

| Topic | 复用/新增 | 在反向教学中的用途 |
| --- | --- | --- |
| `pair` | 复用（不改） | 配对、心跳、权限；tutor 不要求 `control` 权限 |
| `project` | 复用（不改） | 手机端已有梯级摘要，用于显示「正在教 L1」与知识点胶囊 |
| `run` / `vars` | 复用（不改） | 学生解释时可看到当前 X/Y 值；手机端顶部显示一条只读 IO 摘要（可选） |
| `ai` | 复用（不改字段） | 盲区卡生成时推一条摘要（`level='info'`，`title='知识盲区：互锁'`），不推全文 |
| `ack` | 复用（不改） | 对 `student-turn` 回执，`commandId = turnId`，保证解释不丢 |
| `log` | 复用（不改） | 记录 `TUTOR_START` / `TUTOR_END` / `BLINDSPOT_CREATED` |
| `cmd` | **不复用** | tutor 不控制仿真，禁止走 cmd 通道（避免权限升级） |
| `tutor` | **新增** | 反向教学专用双向通道 |

新增 topic：`laddermind/v1/{code}/tutor`（双向）。

```ts
// src/remote/tutorChannel.ts（契约）
export type TutorWireAction =
  | 'session-open-request'   // client → host：请求开始（携带 focus/tagId/projectRev）
  | 'session-open'           // host → client：会话已建，携带 facts + 首问
  | 'student-turn'           // client → host：学生解释
  | 'peer-turn'              // host → client：AI 追问
  | 'verdict'                // host → client：本轮判定（与 peer-turn 可合并一条）
  | 'blindspot'              // host → client：盲区卡摘要
  | 'session-resume'         // client → host：断线重连后补同步
  | 'session-invalid'        // host → client：项目已改/会话过期，只能出卡
  | 'session-end';           // 双向：结束（含 exitReason）

export interface TutorTurnWire {
  id: string;
  index: number;
  role: TutorRole;             // 'student' | 'peer'
  content: string;             // ≤500 字
  probeLevel?: 1 | 2 | 3;
  refs: TutorRef[];
  at: string;
}

export interface TutorWirePayload {
  action: TutorWireAction;
  sessionId: string;
  role: 'host' | 'client';
  projectRev: string;            // project.updatedAt
  /** 会话摘要，仅 session-open 携带 */
  session?: {
    tagId: ConceptTagId;
    tagLabel: string;
    rungIndex: number | null;
    maxRounds: number;
    phase: TutorPhase;
    round: number;
  };
  /** 单条对话，content 上限 500 字（超长截断并由手机端提示） */
  turn?: TutorTurnWire;
  verdict?: {
    turnId: string;
    points: Array<{ pointId: string; level: UnderstandingLevel; confidence: number }>;
    needsReview: boolean;
  };
  /** 盲区摘要：不传 missed 全文，只传计数与标题 */
  blindSpot?: {
    id: string;
    tagId: ConceptTagId;
    tagLabel: string;
    level: UnderstandingLevel;
    quote: string;               // ≤120 字
    missedCount: number;
    status: BlindSpotCard['status'];
  };
  /** 断线补同步：只补最近 3 条 turn */
  resumeTurns?: TutorTurnWire[];
  exitReason?: TutorExitReason;
}
```

字段约束：

| 字段 | 约束 |
| --- | --- |
| `content` | ≤500 字；超出截断，手机端提示「解释太长，已截断」 |
| `quote` | ≤120 字，避免手机端撑破布局 |
| `turn.index` | 单调递增；接收端丢弃 `index <= lastIndex` 的重复消息 |
| `projectRev` | 每次消息都带；与 host 当前不一致 → 回 `session-invalid` |
| `refs` | 每条 turn 必带（学生 turn 可为空数组） |
| `verdict.points` | 最多 6 条，超出截断 |

### 7.4 频率与节流

| 消息 | 触发 | 频率上限 | 合并策略 | 预估带宽 |
| --- | --- | --- | --- | --- |
| `session-open-request` | 点「教 AI」 | 1 次/会话 | 无 | <300B |
| `session-open` | host 建立会话 | 1 次/会话 | 无 | <2KB（含 facts） |
| `student-turn` | 学生发送 | 1 条/2s（防连点） | 无（逐条可靠） | <1KB |
| `peer-turn` | host 生成追问 | 1 条/2s | 无 | <600B |
| `verdict` | 判定完成 | 与 peer-turn 合并为 1 条 | 同轮合并 | <500B |
| `blindspot` | 出卡 | ≤1 条/2s | 同轮只发最后一张 | <500B |
| `session-resume` | 重连 | 1 次/重连 | 只带最近 3 条 | <3KB |
| `session-end` | 结束 | 1 次/会话 | 无 | <200B |

> 反向教学是**低频事件驱动**通道，稳态带宽 <2KB/min，对 `vars`（2Hz）与 `scan`（1Hz）无影响；不得在 tutor 中复用 `vars` 的高频推送。

### 7.5 电脑端实时出现盲区卡

- host 收到判定完成 → 写 `tutorStore.currentSession` → 若 `blindSpot` 已生成：
  1. 右下 Copilot 面板若处于「教 AI」模式：卡片直接出现在消息流末尾（带 120ms 透明度过渡）。
  2. 若处于「问 AI」模式：面板工具栏「盲区档案」按钮出现红点（`--color-danger` 8px 圆点），不打断问答。
  3. 顶栏「已保存」时间更新（卡片已落盘）。
- 手机端同时收到 `blindspot` 摘要，在对话末尾显示一张 48px 高的迷你条：「已记录盲区：互锁 · 2 处没讲透」，点击提示「在电脑上查看详情」。

### 7.6 断线与降级为单端练习

| 场景 | 手机端 | 电脑端 | 恢复策略 |
| --- | --- | --- | --- |
| 手机断网，电脑在线 | 顶部状态条「已离线 · 本地练习模式」，自动切脚本追问 + 本地规则判定 | 会话标记 `peerOffline=true`，暂停发送，保留当前轮 | 重连后手机发 `session-resume` 补最近 3 条；host 以 `turn.index` 去重，判定以 host 为准，手机本地判定丢弃 |
| 电脑断开（页面关闭） | 手机可继续脚本模式练习，卡片存本地 `sessionStorage`（临时） | — | 无法合并（host 无会话），手机提示「电脑端未连接，本次记录仅保存在本机」 |
| 双端都在但 MQTT 抖动 | 消息队列重发（`ack` 超时 3s 重试 1 次） | 幂等去重 | `seq` + `turn.id` 双重去重 |
| 项目在 host 被修改 | 收到 `session-invalid` | 停止追问 | 手机端显示「梯形图已更新，本轮只能出卡」，按钮切到「结束并查看」 |
| 会话超过 15 分钟无消息 | 显示「会话已超时」 | 归档 `abandoned` | 不自动续接 |

**单端降级不变量**：

1. 降级后仍必须能走完一轮并出卡（脚本模式能力对齐 6.5）。
2. 降级状态必须在手机端可见（状态条 + 卡片角标「本地」）。
3. 重连合并时不允许出现两张同 `tagId` 的重复卡：按 5.4 的合并键归并。
4. 权限：tutor 只读项目，不需要 `control`；手机端 `readonly` 会话也能「教 AI」，但**不能**通过 tutor 触发强制输入或运行控制。

---

## 8. 数据结构与接口

### 8.1 类型总览

本节给出会话与对话的核心类型；其余类型在前文已定义，实现时统一收敛到 `src/types/tutor.ts`：

| 类型 | 定义位置 |
| --- | --- |
| `TutorRole` / `TutorMode` / `TutorPhase` / `TutorExitReason` / `TutorEntryKind` | 本节 |
| `TutorRef` / `TutorTurn` / `TutorSession` | 本节 |
| `UnderstandingVerdict` | 本节（判定逻辑见 4.5） |
| `UnderstandingLevel` | 5.1 |
| `ConceptTag` / `ConceptTagId` / `TagDetection` / `ProbeTemplate` | 4.1 |
| `RubricPoint` | 4.2 |
| `BlindSpotCard` / `MissedPoint` / `CoveredPoint` / `BlindSpotOccurrence` | 5.1 |
| `TutorScript` / `TutorScriptStep` | 6.2 |
| `TutorWirePayload` / `TutorWireAction` | 7.3 |

```ts
// src/types/tutor.ts（新增，全部实现契约）
import type { LadderProject } from './project';
import type { SimState } from './sim';

/** 对话角色：学生（讲解者）/ AI 同学（装糊涂的提问者） */
export type TutorRole = 'student' | 'peer';

/** 追问模式：真实模型 / 内置脚本 */
export type TutorMode = 'live' | 'scripted';

/** 会话阶段，与 2.3 状态机一一对应 */
export type TutorPhase =
  | 'briefing'
  | 'probing'
  | 'evaluating'
  | 'confirming'
  | 'converged'
  | 'paused'
  | 'closed';

/** 结束原因 */
export type TutorExitReason =
  | 'completed'
  | 'max-rounds'
  | 'timeout'
  | 'aborted-by-student'
  | 'stalled'
  | 'unknown'
  | 'project-changed'
  | 'provider-error';

/** 入口来源 */
export type TutorEntryKind = 'rung' | 'element' | 'concept' | 'free';

/** 对真实梯形图的引用（每条追问必须至少 1 个） */
export interface TutorRef {
  kind: 'rung' | 'element' | 'address' | 'timer';
  rungIndex?: number;     // 1-based，与 UI 显示一致
  elementId?: string;
  address?: string;       // "X0" / "Y1" / "T0"
  presetMs?: number;
}

/** 一条对话 */
export interface TutorTurn {
  id: string;
  sessionId: string;
  /** 从 0 开始，严格单调递增 */
  index: number;
  role: TutorRole;
  content: string;
  createdAt: string;
  /** 仅 peer turn 有 */
  probeLevel?: 1 | 2 | 3;
  targetTagId?: ConceptTagId;
  /** 追问依据，渲染为 chip */
  refs: TutorRef[];
  /** 该轮学生回答的判定（挂在 peer turn 上也可，统一挂在 student turn 上） */
  verdicts?: UnderstandingVerdict[];
  /** 学生点了「我不知道」 */
  unknownSignal?: boolean;
}

/** 单个要点的判定 */
export interface UnderstandingVerdict {
  tagId: ConceptTagId;
  pointId: string;
  label: string;
  level: UnderstandingLevel;
  /** 学生原话连续子串，最多 2 条 */
  evidence: string[];
  confidence: number;                 // 0~1
  source: 'rule' | 'model' | 'hybrid';
  needsReview: boolean;
  /** 规则层明细，供"判定有误"面板展开 */
  rule: {
    matchedGroups: string[];
    missingGroups: string[];
    negated: boolean;
    addressHits: string[];
    contradictions: string[];
    vagueMarkers: string[];
  };
  /** 模型层给出的缺失要点（仅 live） */
  modelMissing?: string[];
}

/** 会话 */
export interface TutorSession {
  id: string;
  projectId: string;
  /** 建立会话时的 project.updatedAt，用于检测图被改动 */
  projectRev: string;
  entry: {
    kind: TutorEntryKind;
    rungIndex: number | null;
    elementId: string | null;
    address: string | null;
    tagId: ConceptTagId | null;
    seedText?: string;
  };
  tags: ConceptTagId[];
  turns: TutorTurn[];
  phase: TutorPhase;
  round: number;                      // 1-based，当前正在进行的轮次
  maxRounds: number;
  probeLevel: 1 | 2 | 3;
  mode: TutorMode;
  scriptId?: string;
  facts: string;                      // 建立时的快照，会话期间不重算
  startedAt: string;
  endedAt: string | null;
  exitReason: TutorExitReason | null;
  blindSpotId: string | null;
  /** 手机端离线时为 true，仅影响 UI 提示 */
  peerOffline: boolean;
}
```

### 8.2 函数签名

```ts
// src/tutor/session.ts
export interface StartTutorInput {
  project: LadderProject;
  sim: SimState;
  entry: TutorSession['entry'];
  mode?: TutorMode;                   // 缺省按 Provider 能力判定
  maxRounds?: number;                 // 缺省按标签数量推导
}
/** 建会话 + 生成角色卡所需信息 + 第一条追问（briefing 阶段返回首问草稿） */
export function startTutorSession(input: StartTutorInput): TutorSession;

// src/tutor/turn.ts
export interface NextTurnResult {
  session: TutorSession;
  /** 下一条 AI 追问；收敛时为 null */
  peerTurn: TutorTurn | null;
  /** 本次判定的汇总（供 UI 展示进度） */
  verdicts: UnderstandingVerdict[];
  done: boolean;
  exitReason?: TutorExitReason;
}
/**
 * 推进一步：把学生这次输入写进会话 → 判定 → 决定追问/收敛。
 * 除 id/时间外无副作用；返回 Promise 以兼容 live 模式的模型判定，
 * 脚本模式下立即 resolve（便于离线与单测）。
 */
export function nextTutorTurn(input: {
  session: TutorSession;
  project: LadderProject;
  sim: SimState;
  studentText: string;
  unknownSignal?: boolean;
  now?: string;
}): Promise<NextTurnResult>;

// src/tutor/evaluator.ts
export interface EvaluateExplanationInput {
  text: string;
  tag: ConceptTag;
  context: TutorContext;
  /** live 模式传入模型评估器；scripted 模式为 undefined */
  modelEvaluator?: (args: {
    facts: string;
    rubric: RubricPoint[];
    text: string;
  }) => Promise<ModelVerdict[]>;
}
export interface ModelVerdict {
  pointId: string;
  level: UnderstandingLevel;
  evidenceQuote: string;
  missing: string[];
  confidence: number;
}
/** 规则 + 模型融合，返回逐要点判定；永不抛错，失败降级为规则结果 */
export function evaluateExplanation(input: EvaluateExplanationInput): Promise<UnderstandingVerdict[]>;

// src/tutor/blindSpot.ts
export function buildBlindSpotCard(input: {
  session: TutorSession;
  project: LadderProject;
  verdicts: UnderstandingVerdict[];
  mode: TutorMode;
}): BlindSpotCard;

export function mergeBlindSpots(
  existing: BlindSpotCard[],
  incoming: BlindSpotCard,
): BlindSpotCard[];                   // 返回新数组，不改入参

// src/tutor/peerGuard.ts
export function guardPeerTurn(draft: string, ctx: TutorContext): {
  ok: boolean;
  violations: string[];
  rewritten?: string;
};

// src/tutor/facts.ts
export function buildTutorFacts(project: LadderProject, sim: SimState, focus: TutorSession['entry']): string;
export function buildTutorContext(project: LadderProject, sim: SimState, entry: TutorSession['entry']): TutorContext;

// src/tutor/concepts.ts
export function detectConceptTags(project: LadderProject): Array<{ tag: ConceptTag; detection: TagDetection | null }>;
export function getConceptTag(id: ConceptTagId): ConceptTag | undefined;

// src/tutor/consistency.ts
export interface ConsistencyResult {
  ok: boolean;
  addressCoverage: number;            // 解释提到的真实地址 / 聚焦梯级地址
  contradictions: string[];
  looksPasted: boolean;               // 触发"复问"而非直接判错
  reasons: string[];
}
export function checkExplanationConsistency(input: {
  text: string;
  project: LadderProject;
  entry: TutorSession['entry'];
  previousAnswers: string[];
}): ConsistencyResult;
```

调用链（单轮）：

```
ChatComposer 提交
  → tutorStore.dispatch({ type: 'student-turn', text })
  → await nextTutorTurn({ session, project, sim, studentText })
      ├─ appendStudentTurn()
      ├─ checkExplanationConsistency()        // 11.5，先做一致性
      ├─ await evaluateExplanation()          // 4.5，规则优先 + 可选模型
      ├─ appendVerdicts()
      ├─ decideProbeLevel() / shouldStop()    // 3.4 / 3.5
      ├─ (未收敛) generatePeerTurn() → guardPeerTurn() → appendPeerTurn()
      ├─ (收敛)   buildBlindSpotCard() → mergeBlindSpots() → 落盘
      └─ 返回 NextTurnResult
  → tutorStore 更新 → UI 渲染 / remote host 推送
```

### 8.3 模块与文件职责

| 文件 | 职责 | 依赖 |
| --- | --- | --- |
| `src/types/tutor.ts` | 全部类型（8.1） | 无 |
| `src/tutor/concepts.ts` | 标签注册表 + 结构检测 | `types`、`rules/registry` |
| `src/tutor/rubrics.ts` | 10 个标签的 RubricPoint 数据 | `concepts` |
| `src/tutor/facts.ts` | 事实清单与上下文构建 | `types`、`utils/address` |
| `src/tutor/evaluator.ts` | 规则层 + 模型层 + 融合 | `rubrics`、`facts` |
| `src/tutor/consistency.ts` | 解释与自身梯图一致性 | `evaluator` 的关键词表 |
| `src/tutor/peerGuard.ts` | 三道后置过滤器 | `concepts`、`facts` |
| `src/tutor/scriptedTutor.ts` | 脚本选择与填充 | `concepts`、`scripts/` |
| `src/tutor/scripts/*.ts` | 6 个内置脚本 | `scriptedTutor` |
| `src/tutor/blindSpot.ts` | 建卡、合并、聚合 | `types` |
| `src/tutor/prompt.ts` | live System/User 提示模板 | `facts`、`rubrics` |
| `src/tutor/session.ts` | `startTutorSession`、`nextTutorTurn` 编排 | 以上全部 |
| `src/store/tutorStore.ts` | 会话/卡片/抽屉/模式的唯一状态源 | `store/createStore` |
| `src/features/copilot/TutorThread.tsx` 等 | 渲染层（见 9、10） | `store/hooks` |

### 8.4 状态存放与切片边界

```ts
// src/store/tutorStore.ts（契约）
export interface TutorState {
  mode: 'qa' | 'tutor';               // Copilot 面板当前模式（只影响 UI）
  session: TutorSession | null;
  blindSpots: BlindSpotCard[];
  drawerOpen: boolean;
  busy: boolean;                      // 判定/生成中
  parseNotice: string | null;         // 降级/过滤提示
  lastError: string | null;
}
```

| 数据 | 归属 | 持久化 |
| --- | --- | --- |
| 当前会话、盲区卡、抽屉开关、模式 | `tutorStore` | 会话与卡片写 `laddermind:tutor:v1`；`mode` 写 `laddermind:settings:v1` |
| 问答对话与 4 类卡片 | `aiStore`（不变） | `laddermind:chat:v1`（不变） |
| 选中梯级/元件、定位高亮 | `uiStore`（不变） | 不持久化 |
| 仿真值 | `simStore`（不变） | 不持久化 |
| 远程连接与权限 | `remoteStore`（不变） | `laddermind:session:v1` |

**边界铁律**：

1. 反向教学**不往 `aiStore.chat` 里写消息**，避免两种角色的气泡混在同一份历史里；切换模式时各自的滚动位置独立记忆。
2. 反向教学**不产生** `AIDiff`，不进入 `DiffPreviewModal`。
3. `TutorSession.turns` 上限 12 条，`BlindSpotCard` 上限 100 条（见 5.5）。
4. Provider 调用复用 `ai/provider.ts`，新增两个 intent：`'reverse-teach'`（生成追问）与 `'reverse-evaluate'`（判定），复用现有超时与降级策略。

### 8.5 与既有类型的兼容

| 既有类型 | 是否修改 | 说明 |
| --- | --- | --- |
| `ChatMessage` / `AICardKind` | **不修改** | 反向教学不复用卡片种类，避免 `code/diagnosis/predict/sim-explain` 语义被污染 |
| `AIProviderDescriptor.capabilities` | 追加 `'tutor'`（可选） | 用于在设置页标注「该 Provider 支持反向教学」 |
| `RemoteEnvelope` | 不修改 | tutor 复用同一信封 |
| `RemoteCommandType` | 不修改 | tutor 不走 `cmd` |
| `LadderProject.schemaVersion` | **不升版** | 项目结构无变化，不引入迁移 |

---

## 9. 视觉与交互规范

### 9.1 令牌复用（不新增品牌色）

| 用途 | 令牌 | 值 |
| --- | --- | --- |
| 面板/卡片底 | `--color-bg` | `#FFFFFF` |
| 次级底（引文块、chip 底） | `--color-surface` | `#F8FAFC` |
| 边框/分隔 | `--color-border` | `#E5E7EB` |
| 主文字 | `--color-text` | `#0F172A` |
| 次级文字/时间戳 | `--color-text-secondary` | `#475569` |
| 学生气泡底 | `--color-primary-soft` | `#2563EB` @8% |
| 主色（按钮/进度点/定位） | `--color-primary` | `#2563EB` |
| 讲清楚 / 已覆盖 | `--color-success` | `#16A34A` |
| 含糊 / 角色提示 / 脚本模式 | `--color-warning` | `#F59E0B` |
| 讲错 / 盲区红点 | `--color-danger` | `#DC2626` |
| 跳过 | `--color-text-muted` + `--color-border` | `#94A3B8` / `#E5E7EB` |
| 圆角 | `--radius` | 12px（按钮 8px） |
| 间距 | `--space-1/2/3` | 4 / 8 / 16px |

禁止：渐变、玻璃拟态、彩色阴影、圆角不是 12px 的卡片、emoji 图标。

> 文字对比度规则：`#F59E0B`、`#16A34A`、`#DC2626` **只用于背景、边框、图标与 3px 竖条**；需要着色的小号文字一律用 `#0F172A`（正文）或 `#475569`（次级），彩色标签文字用「深色文字 + soft 底 + 彩色左边框」组合，避免 12px 彩字对比度不足。

### 9.2 对话气泡：学生 vs AI 同学

```
                  ┌──────────────────────────────┐
                  │ 我 · 讲解者            14:32  │  ← meta 12px，右对齐
                  │ 不会一起亮，因为有互锁。       │
                  └──────────────────────────────┘   ← 右对齐，主色浅底
 ┌──────────────────────────────┐
 │ 同  AI 同学 · 装糊涂中  14:33 │                    ← 左对齐，白底描边
 │ 那我把 X0 和 X1 同时按下，     │
 │ Y0 和 Y1 会一起亮吗？为什么？  │
 │ [L1 · X0] [L2 · X1] [Y0/Y1]  │                    ← 追问依据 chip
 └──────────────────────────────┘
```

| 项 | 学生气泡 | AI 同学气泡 |
| --- | --- | --- |
| 对齐 | 右 | 左 |
| 背景 | `--color-primary-soft`（`#2563EB` @8%） | `#FFFFFF` |
| 边框 | 无 | `1px solid #E5E7EB` |
| 阴影 | 无 | `--shadow-sm` |
| 头像 | 无（meta 已表明「我」） | 24px 圆形，白底 + `1px` `--color-warning` 边框，内文字「同」12px `--color-text` |
| 角色标签 | `我 · 讲解者` | `AI 同学 · 装糊涂中`（`--color-text-secondary` 600 字重，前置 6px warning 圆点） |
| 最大宽 | 76% | 76% |
| 内边距 | 8px 12px | 8px 12px |
| 字号/行高 | 14px / 1.6 | 14px / 1.6 |
| 地址样式 | `--font-mono` 13px，不换行 | 同 |

CSS 片段（写入现有 `copilot.css`，不新增 CSS 文件）：

```css
.tutor-thread { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-2) var(--space-3); }
.tutor-bubble { max-width: 76%; border-radius: var(--radius); padding: 8px 12px; font-size: 14px; line-height: 1.6; overflow-wrap: anywhere; }
.tutor-bubble--student { align-self: flex-end; background: var(--color-primary-soft); color: var(--color-text); }
.tutor-bubble--peer { align-self: flex-start; background: var(--color-bg); border: 1px solid var(--color-border); box-shadow: var(--shadow-sm); }
.tutor-bubble__meta { display: flex; align-items: center; gap: 4px; font-size: 12px; color: var(--color-text-secondary); margin-bottom: 4px; }
.tutor-bubble__role--peer { color: var(--color-text-secondary); font-weight: 600; }
.tutor-bubble__role--peer::before { content: ""; width: 6px; height: 6px; border-radius: 999px; background: var(--color-warning); display: inline-block; margin-right: 4px; }
.tutor-ref-chip { height: 24px; padding: 0 8px; border: 1px solid var(--color-border); border-radius: 999px; font-size: 12px; font-family: var(--font-mono); }
```

> 每轮消息之间 8px；学生气泡与下一条 AI 气泡之间 16px（视觉上区分「问答组」）。

### 9.3 角色切换提示条

- 位置：消息流顶部，随内容滚动（不吸顶），首次进入时占满宽度。
- 结构：`warning-soft` 底 + 左 3px warning 竖条 + 标题 16px/600 + 正文 14px + 两个按钮（主按钮 32px 桌面 / 44px 移动）。
- 强调句「我会故意装不懂」加粗，不允许用红色（红色只给「讲错/危险」，避免误解为故障）。
- 关闭后不提供「再看一次」，但在面板工具栏徽标 hover 时用 `title` 复述一句。

### 9.4 盲区卡片的呈现层级

| 层级 | 位置 | 内容 | 何时出现 |
| --- | --- | --- | --- |
| L1 | 消息流末尾 | 标题 + 档位 + 引文 + 未讲透列表（最多 3 条）+ 回看/复练 + 3 个按钮 | 每次会话结束，必出 |
| L2 | L1 内联展开 | 逐句标注 + 正确要点 + 追问轨迹 | 点「展开详情」 |
| L3 | 右侧抽屉（360px）/ 移动端全屏 Sheet | 跨会话聚合、历史列表、导出 | 点工具栏「盲区档案」 |

卡片视觉：

- 外壳复用 `CardShell`：白底、1px 边框、12px 圆角、`--shadow-sm`。
- 左侧 3px 竖条颜色 = 总体档位（clear 不出卡；vague→warning；wrong→danger；skipped→`#94A3B8`）。
- 标题：`知识盲区 · {tagLabel}`，14px/600；右侧档位徽标（12px，soft 底）。
- 引文块：`--color-surface` 底、12px 内边距、左 2px `--color-border` 竖线，14px，斜体关闭（中文斜体可读性差）。
- 未讲透条目：`⚠`（vague/skipped 用 `—`）用文字符号而非 emoji；每条两行：要点名 + 一句说明。
- 底部按钮：`再练一次`（主）、`存入盲区档案`（次）、`导出`（幽灵）；移动端纵向排列，全部 44px 高。

### 9.5 与现有 Copilot 卡片体系并存

| 模式 | 消息流内容 | 渲染类型（`TutorCardKind`，**不扩展** `AICardKind`） | 快捷指令条 | 上下文条 |
| --- | --- | --- | --- | --- |
| 问 AI（原） | `aiStore.chat` | `code` / `diagnosis` / `predict` / `sim-explain` | 显示 6 个胶囊 | 「已读取：N 梯级 / N 变量」 |
| 教 AI（新） | `tutorStore.session.turns` | `peer-question`（气泡）/ `verdict`（轻量行）/ `blindspot`（L1 卡） | **隐藏**，改为知识点胶囊 | 「本次聚焦：互锁 · L1 · X0/X1/Y0/Y1」 |

- 两个模式共用 `MessageList` 的滚动容器与「回到底部」逻辑，但数据源不同；切换时各自恢复滚动位置。
- `TutorCardKind = 'peer-question' | 'verdict' | 'blindspot'` 是反向模式内部的渲染类型，只存在于 `src/types/tutor.ts`；`AICardKind` 保持 `code / diagnosis / predict / sim-explain` 不变，`cardParser` 不解析 tutor 内容。
- 反向模式中的 `verdict` 不单独占一张大卡，只在学生气泡下方附一行 12px 摘要：「判定：含糊 · 2 处没讲透（展开）」，避免消息流被判定卡淹没。
- 模式切换不清空任何一方数据；工具栏右侧始终有 `[盲区档案]` 按钮（两种模式都可打开）。
- 不允许在「问 AI」的历史里插入盲区卡；如需查看，走档案抽屉。

### 9.6 进度与状态提示

- 轮次进度点：4 个 6px 圆点，已完成实心主色，当前空心主色描边，未来 `#E5E7EB` 实心；hover 显示文字。
- 判定进行中：AI 头像右侧三点加载（复用 `TypingIndicator`），最多 1.2s；超过则先显示「我在想怎么问」，避免空白。
- 脚本模式徽标：`脚本追问` 灰底描边，12px。
- 错误：仅 Toast（`--color-danger` 左边框），不在消息流插红色错误气泡（避免与「讲错」判定混淆）。

### 9.7 移动端专项

| 项 | 规范 |
| --- | --- |
| 分段控件 | 44px 高，等宽两段，选中 `--color-primary-soft` |
| 按钮/胶囊 | ≥44×44，水平间距 8px；放不下换行 |
| 气泡 | 最大宽 84%，左右各 8px 外边距；长地址 `white-space: nowrap` 且允许整体换行 |
| 知识点胶囊 | 容器 `overflow-x: auto`，`scrollbar-width: none`，页面不产生横向滚动 |
| 输入框 | 吸底，16px 字号，`min-height: 44px`，`max-height: 96px` |
| 盲区卡 | 只显示 L1 精简版；「详情」提示到电脑端查看 |
| 安全区 | 底部按钮上边距包含 `env(safe-area-inset-bottom)` |
| 无横向溢出 | 所有 flex 子项 `min-width: 0`；`overflow-wrap: anywhere` |

### 9.8 可访问性与动效

- 新 AI 追问容器加 `role="log" aria-live="polite"`，只播报新增内容。
- 角色切换卡用 `role="dialog" aria-modal="false"`（不锁焦点，但默认聚焦主按钮）。
- 档位不能只靠颜色区分：必须同时有文字（「讲清楚/含糊/跳过/讲错」）与符号（✓/⚠/—/✕）。
- 焦点样式沿用 `:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }`。
- 动效只允许：卡片出现 120ms 透明度过渡、加载三点；禁止位移、缩放、旋转。
- 对比度：正文 `#0F172A` on `#FFFFFF` 约 17:1；次级文字 `#475569` 约 7.4:1；彩色只做背景/边框，文字不直接使用 `#F59E0B`（白底对比度不足），需要强调时用「深色文字 + warning-soft 底 + 左侧 3px warning 竖条」。

---

## 10. 阶段落位与验收

### 10.1 前置就绪检查

| 依赖 | 就绪标志 | 缺失时的处理 |
| --- | --- | --- |
| AI Copilot 对话与 Provider | 阶段 3 完成，`aiStore` 可收发消息 | 反向模式入口隐藏，不半成品上线 |
| 梯形图选中能力 | `uiStore.selectedRungId/selectedElementId` 可用，能定位高亮 | E1/E2 隐藏，仅保留 E3/E4 |
| 仿真引擎 | `simStore` 能提供当前 X/Y/T 值 | 事实清单省略仿真值，追问不引用实时值 |
| 规则引擎（可选） | `missing-interlock`、`double-coil` 可运行 | 标签检测退化为纯结构扫描，`ruleIds` 为空 |
| 远程协议（跨端） | `remoteStore` 已连接，`tutor` topic 可收发 | 先交付单端版本，跨端作为阶段 7b |

### 10.2 阶段归属

| 项 | 内容 |
| --- | --- |
| 阶段号 | **阶段 7**（建议） |
| 同批扩展 | 阶段 6「故障盲盒」与本阶段同属「AI 教学扩展」，共享知识点标签体系与盲区档案入口（实现时先落地标签注册表，两个功能各自消费） |
| 对既有阶段的影响 | 不修改阶段 1~5 的任何锁定契约；`LadderProject.schemaVersion` 保持 1；不新增 CSS 文件（样式追加到 `copilot.css`，遵守「CSS ≤14 个」约束） |
| 交付物 | 代码 + 本文档状态更新为「已实现」+ 演示录屏（3 分钟）+ 4 张截图（角色卡 / 追问 / 盲区卡 L1 / 档案抽屉） |

### 10.3 改动文件清单

**新增**

| 类别 | 文件 |
| --- | --- |
| 类型 | `src/types/tutor.ts` |
| 领域逻辑 | `src/tutor/concepts.ts`、`rubrics.ts`、`facts.ts`、`evaluator.ts`、`consistency.ts`、`peerGuard.ts`、`scriptedTutor.ts`、`blindSpot.ts`、`prompt.ts`、`session.ts`、`index.ts` |
| 脚本 | `src/tutor/scripts/interlockMotor.ts`、`noNcMotor.ts`、`stopCircuit.ts`、`scanCycle.ts`、`timerEnable.ts`、`timerReset.ts`、`index.ts` |
| 状态 | `src/store/tutorStore.ts` |
| 组件 | `src/features/copilot/TutorThread.tsx`、`TutorBubble.tsx`、`TutorComposer.tsx`、`RoleSwitchBanner.tsx`、`ConceptChips.tsx`、`TutorProgress.tsx`、`cards/BlindSpotCardView.tsx`、`BlindSpotDrawer.tsx`、`VerdictLine.tsx` |
| 远程 | `src/remote/tutorChannel.ts` |
| 测试（可选） | `src/tutor/__tests__/evaluator.test.ts`、`session.test.ts` |

**修改**

| 文件 | 改动 |
| --- | --- |
| `src/features/copilot/CopilotPanel.tsx` | 顶部模式分段控件；tutor 模式下切换消息源与输入框；工具栏加「盲区档案」 |
| `src/features/copilot/copilot.css` | 追加 `.tutor-*` 样式（不新建 CSS 文件） |
| `src/store/aiStore.ts` | Provider intent 支持 `reverse-teach` / `reverse-evaluate`（仅转发，不存消息） |
| `src/ai/provider.ts`、`openAICompatibleProvider.ts`、`demoProvider.ts` | 新增两个 intent 的请求构造与演示实现 |
| `src/remote/protocol.ts` | `TopicSuffix` 追加 `'tutor'`；导出 `TutorWirePayload` |
| `src/remote/hostSession.ts` | 订阅 `tutor`，分发到 `tutorStore`；推送 verdict/blindspot |
| `src/remote/clientSession.ts` | 发布 `student-turn`，渲染 peer-turn |
| `src/store/persistence.ts` | `STORAGE_KEYS` 追加 `tutor: 'laddermind:tutor:v1'`，接入 1s 防抖与配额兜底 |
| `src/types/index.ts` | 导出 tutor 类型 |
| `src/features/ladder/RungRow.tsx`、`ElementInspector.tsx` | 增加「让 AI 当同学 / 就这个元件教我」入口 |
| `src/components/layout/MobileTabView.tsx`（或 `MobileCopilotTab` 所在文件） | Copilot Tab 内加分段控件；不新增 Tab |
| `src/features/remote/RemotePanel.tsx` | 连接日志展示 `TUTOR_*` 事件（可选） |

### 10.4 验收标准（可判定）

| 编号 | 标准 | 验证方法 |
| --- | --- | --- |
| AC-01 | 四个入口均可在 2 步内进入反向模式；未选中梯级时 E1/E2 置灰并有 `title` 说明 | 手工逐一点击；检查 disabled 与 title |
| AC-02 | 进入后必须先出现角色切换卡，未点「开始」不产生任何 AI 追问 | 刷新后重进，观察消息流为空 |
| AC-03 | 任意一条 AI 追问中的地址、梯级号、T0 预设（3000ms→3 秒）均存在于当前项目；构造 `broken-interlock` 项目重复测试 | 检查 10 条追问的 `refs` 与项目 JSON；`guardPeerTurn` 单元测试覆盖 6 类违规 |
| AC-04 | AI 从不输出正确答案：连续 5 轮中 `leakGuard` 命中率为 0（重写后），且人工检查无「答案是/应该/因为…所以」句式 | 录屏 + 文本检查清单 |
| AC-05 | 学生解释「不会一起亮，因为有互锁」时，判定为「互锁实现：含糊」「扫描顺序：跳过」，并生成卡片；判定附学生原话子串 | 用 6.5 的剧本逐字输入，比对档位 |
| AC-06 | 断网 + 无 Key 下可完整走完一轮（≤4 轮）并出卡，耗时 <15s，卡片带「脚本」角标与低置信度提示 | 开发者工具 Offline + 清空 Key |
| AC-07 | 手机端「教 AI」：所有可点元素 ≥44×44；375×812 下无横向滚动；手机发一条解释后，电脑端 2s 内出现对应判定与卡片 | DevTools 设备模拟 + 双端联调；检查 `document.scrollingElement.scrollWidth` |
| AC-08 | 同一知识点练 3 次后，档案显示「第 3 次 · 一直卡在这里」，圆点序列为最近 3 次的档位色；第 2 次讲清楚后状态变「进步中」 | 手工三次会话，检查 `occurrences` 与文案 |
| AC-09 | 刷新页面后未完成会话可恢复（轮次、已答内容、进度一致）；项目被修改后不允许继续追问 | 刷新 / 改一条梯级后观察提示 |
| AC-10 | 反向模式全程不修改 `LadderProject`；不产生 `AIDiff`；`laddermind:chat:v1` 大小与内容不变 | 对比 localStorage 前后快照 |

### 10.5 3 分钟评委演示脚本

**准备**：桌面端打开默认项目《电机正反转互锁》，仿真暂停在 `X0=0 / X1=0 / X2=1 / Y0=0 / Y1=0`；手机端已配对；网络正常（若要展示降级，提前准备离线开关）。

| 时间 | 画面 | 台词 / 动作 |
| --- | --- | --- |
| 0:00–0:15 | 桌面四窗口全貌 | 「这是 LadderMind AI，纯前端 PLC 学习工作台。左边写梯形图，右上仿真，右下是 AI Copilot。」 |
| 0:15–0:30 | 切到 Copilot，指分段控件 | 「大多数 PLC 工具是 AI 教学生。**我让学生教 AI。**」 |
| 0:30–0:45 | 选中 L1 → 点「让 AI 当同学」 | 「我选中自己写的正转梯级，让 AI 变成一个没听懂的同学。」角色卡出现，念一句：「现在换你来解释。」 |
| 0:45–1:00 | AI 第一条追问 | AI：「你说说看，L1 这条梯级是干什么的？我看它有 X0、X2、Y1 三个触点。」 |
| 1:00–1:15 | 输入含糊回答 | 输入：「X0 按下就正转，X2 停止，Y1 是防止反转一起动。」点发送。 |
| 1:15–1:30 | AI 追问 + 指 chip | AI：「那我把 X0 和 X1 同时按下，Y0 和 Y1 会一起亮吗？为什么？」指一下 chip：「它问的是我图里的 X0、X1、Y0，不是编的。」 |
| 1:30–1:50 | 输入半对回答 | 输入：「不会一起亮，因为有互锁。」AI 继续：「如果两个按钮是同一瞬间按下的，程序先算 L1 还是 L2？」 |
| 1:50–2:05 | 学生答错 | 输入：「应该同时算吧。」→ 出现判定「讲错 · 扫描顺序」。 |
| 2:05–2:25 | 盲区卡 | 「它没有替我写程序，而是把我讲不清的地方记下来了：互锁靠哪个触点、扫描顺序。」指卡片：「引文是我的原话，证据也是我的原话。」 |
| 2:25–2:40 | 档案抽屉 | 打开「盲区档案」：「练三次，它会告诉我一直在哪卡住；讲清楚两次，自动标为已解决。」 |
| 2:40–2:55 | 手机端 | 手机切到 Copilot →「教 AI」：「同一套练习在手机上也能做，电脑端实时出卡。」 |
| 2:55–3:00 | 收尾 | 「AI 不是替学生写程序，而是逼学生把程序讲明白。谢谢。」 |

**演示兜底**：

- 模型超时 → 自动脚本追问，台词不变，补一句「现在是内置脚本模式，流程完全一样」。
- 手机连不上 → 跳过 2:40–2:55，改展示离线模式出卡。
- 评委追问「判定准不准」→ 打开「判定有误」面板，展示命中/缺失关键词与证据句。

### 10.6 本轮不进入验收的内容

- 语音输入/朗读。
- 多知识点组合会话（一次只聚焦 1~2 个标签）。
- 教师端看全班盲区统计（无后端）。
- 盲区卡云同步（仅本机 localStorage）。
- 上升沿/并联结构的图内自动检测（结构未建模，仅手动选择标签）。

---

## 11. 风险与兜底

### 11.1 风险清单

| 编号 | 风险 | 触发信号 | 兜底 | 优先级 |
| --- | --- | --- | --- | --- |
| R-01 | AI 装糊涂被误解为「AI 答错了」 | 学生回复「你到底会不会」「你讲错了」 | 三层提示 + 元对话脚本 + 角色标签常驻（11.2） | 高 |
| R-02 | 追问变成猜谜，学生放弃 | 连续 2 轮无关键词命中、单轮输入 <10 字 | 缩小问题 + 二选一 + 「我不知道」直达提示（11.3） | 高 |
| R-03 | 判定主观、不可信 | 学生点「判定有误」、规则与模型冲突 | 证据句 + 四档定义 + 置信度 + 可复核（11.4） | 高 |
| R-04 | 无 Key 降级体验失真 | 演示现场断网 | 脚本引擎对齐 6.5 剧本，标识清晰，不伪造掌握（11.5） | 中 |
| R-05 | 复制粘贴正确表述蒙混 | 解释突然变长、包含 rubric 原文、无本图特有地址 | 一致性检查 + 复问而非直接判错（11.6） | 中 |
| R-06 | 对话过长，课堂时间不可控 | 单会话 >6 分钟或 >5 轮 | 轮次/时间双预算 + 一键出卡（11.7） | 中 |
| R-07 | 模型编造地址/梯级，误导学生 | `addressGuard` 命中 | 后置过滤 + 脚本重写；卡片标注「基于过期上下文」 | 高 |
| R-08 | 项目被修改导致讲解对象漂移 | `projectRev` 不一致 | 禁止继续追问，只能出卡（2.4） | 中 |
| R-09 | 跨端双写导致重复卡片 | 两端各自判定 | host 权威 + 合并键 + `turn.index` 去重（7.6） | 低 |
| R-10 | 盲区数据膨胀撑爆 localStorage | 配额异常 | 分层淘汰 + 导出提示（5.5） | 低 |

### 11.2 R-01：把「装糊涂」误解为「答错」

- **预防**：角色卡明确写「我会故意装不懂，也会说错话来试探你，这是练习设计」；AI 气泡常驻标签「装糊涂中」；面板徽标常驻。
- **识别**：学生文本命中「你是不是不会 / 你错了 / 别装了 / 什么破 AI」→ 触发一次元对话（不计轮次）：
  「我在装不懂，这是设计。我要是一直讲，就变成我懂了、你没懂了。你可以直接说『别装了，我讲完了』。」
- **边界**：即使被质疑，也**不**趁机输出正确答案；只解释角色设定。
- **验收**：AC-04 + 人工测试 3 种质疑话术，均只出现元对话，不出现讲解。

### 11.3 R-02：追问变猜谜

| 机制 | 规则 |
| --- | --- |
| 单点提问 | 每条追问只推进 1 个要点；禁止复合长问 |
| 二选一兜底 | 学生连续 2 轮答不出同一要点 → 改成二选一（「是 X2 让 L1 断开，还是 Y1？」），仍不给答案 |
| 显式出口 | 「我不知道」按钮常驻；点击后必给 1 个事实提示 |
| 追问依据可见 | 每条 AI 消息带 chip，学生知道 AI 在问图里的哪一处 |
| 轮次可见 | 进度点 + 「第 2/4 轮」，让学生知道还有多久 |
| 不羞辱 | 禁止任何评价性语句；判定文案用「没讲透/未提及」，不用「你错了」 |

### 11.4 R-03：判定主观不可信

1. **四档有操作化定义**（4.4），不是「模型感觉」。
2. **证据强制**：每条判定必须附学生原话连续子串；模型证据做子串校验，不通过即丢弃。
3. **置信度分级**（4.6）：低置信度不显示「已掌握」，不计入「已解决」。
4. **可申诉**：卡片「判定有误」→ 展示命中/缺失关键词与规则明细 → 学生三选一 → 记录并永久标记 `needsReview`。
5. **不做排名、不做分数**：只给档位与建议，避免伪精确。
6. **聚合保守**：只有连续 2 次 `clear` 才 `resolved`；一次 `clear` 只记「进步中」。

### 11.5 R-04：无 Key 降级体验失真

- 脚本模式不是「残废版」：状态机、气泡、追问级别、卡片结构、档案累积全部保留，只换问题来源与判定精度。
- 判定精度差异必须**显式**：`脚本追问` 徽标 + 「置信度 低 · 仅供参考」+ 卡片角标「脚本」。
- 降级时不清空已答内容，不重开会话；仅后续轮次换成脚本。
- 演示兜底：断网时主动展示降级（「现在拔网线也能练」），把限制变成卖点。
- 验收：AC-06 必须在断网 + 无 Key 下通过。

### 11.6 R-05：复制粘贴正确表述蒙混

**一致性检查 `checkExplanationConsistency()`**（在判定前执行，只做低成本识别，不承诺防作弊）：

| 检查 | 规则 | 命中后动作 |
| --- | --- | --- |
| 地址覆盖 `addressCoverage` | 解释中提到的真实地址数 / 聚焦梯级地址数；`<0.34` 且文本 >60 字 → 可疑 | 追问一个必须引用具体地址的问题（L2） |
| 元件种类一致性 | 称「X2 常开」但项目是 `NC` → 矛盾 | 判 `wrong`（事实矛盾，高置信度） |
| 定时器数值一致性 | 说「T0 5 秒」但 `presetMs=3000` → 矛盾 | 判 `wrong` 或追问核对（视是否影响主结论） |
| 结构顺序一致性 | 说「L2 的 Y0 常开」但 L2 中是 `NC` | 同上 |
| 书面语突变 | 前几轮平均句长 <25 字，本轮 >80 字且含 3 个以上 rubric 术语 | 不直接判错，改为复问：「这段像书上的话，你能用 L1 的 X0、Y1 再讲一遍吗？」 |
| 与自身前文矛盾 | 本轮结论与上一轮相反且未解释原因 | 追问「你刚才说 X，现在说 Y，哪个是对的？」 |

- **不做的**：不检测剪贴板、不做打字节奏分析（隐私与误伤）。
- **原则**：可疑不等于作弊；一律用「更具体的问题」验证，而不是扣分或指责。

### 11.7 R-06：对话过长导致课堂时间不可控

| 机制 | 默认值 | 效果 |
| --- | --- | --- |
| 轮次硬上限 | 5 | 最多 5 问 5 答 |
| 软时间提醒 | 4 分钟 | 工具栏提示「还剩 1 轮」 |
| 硬时间收敛 | 6 分钟 | 自动出卡，未覆盖记跳过 |
| 一键出卡 | 第 2 轮后可用 | 学生可随时结束 |
| 无信息收敛 | 连续 2 轮 | 停止追问 |
| 长文本 | 单条 ≤800 字 | 超出禁用发送 |
| 会话恢复 | 24 小时 | 过期归档，不纠缠 |

### 11.8 红线（实现时必须遵守）

1. 不输出正确答案、不讲解、不代写梯形图（T-01）。
2. 不编造地址、梯级、元件、定时器预设（T-02）。
3. 无证据不出判定；无原话不判「讲清楚」（T-03）。
4. 不用红色表达「AI 装糊涂」，红色只给「讲错」与「危险」。
5. 不修改 `LadderProject`，不产生 `AIDiff`。
6. 不因降级跳过出卡，不因降级伪造「已掌握」。
7. 不把盲区数据用于排名、评分或对外分享。
8. 手机端 tutor 不需要、也不得索取 `control` 权限。

### 11.9 实施前待拍板决策

| 编号 | 决策点 | 选项 | 本文建议 |
| --- | --- | --- | --- |
| Q-01 | 「X0 与 X1 同时按下」的标准答案，按哪种扫描写回语义 | A. 逐梯级提交（当前 `design.md` 7.1 的 `commitRung`）：仅 Y0 亮<br>B. 输出映像统一刷新：一个扫描周期内两输出同为 1 | **A**，并在 Rubric 中把「顺序扫描 + 同扫描写回」作为核心考点；若阶段 2 最终改为 B，只换脚本 `expectedSignal` 与 Rubric 文案 |
| Q-02 | 手机端是否新增第 6 个 Tab | A. 放在 Copilot Tab 内分段（保持五 Tab）<br>B. 新增「教我」Tab | **A**，遵守 `design.md` 五 Tab 契约 |
| Q-03 | 脚本模式是否允许输出 `wrong` | A. 允许（仅显式错误表与事实矛盾）<br>B. 一律降为 `vague` | **A**，否则演示中「扫描顺序讲错」无法呈现，弱化卖点 |
| Q-04 | 盲区卡是否进入「学习报告」导出 | A. 仅 JSON + Markdown 摘要<br>B. 额外生成一页可打印 HTML 报告 | **A**（阶段 7）；B 留给后续 |
| Q-05 | 无电脑端在线时，手机能否独立完成一轮并回传 | A. 允许，本地脚本模式，重连后 host 判定优先<br>B. 不允许，必须 host 在线 | **A**，但卡片标注「本地记录」，且不参与聚合的「已解决」判定 |
