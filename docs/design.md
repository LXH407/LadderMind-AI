# LadderMind AI 阶段 0 架构设计文档

> 版本：v1.2（阶段 0 交付物 + 2026-12-19 决策锁定 + 同日用户反馈增补）
> 适用范围：阶段 1 ~ 阶段 6 的实现依据
> 文档语言：中文（软件名、协议字段、代码标识符保留英文）
> 状态：已评审，L-1~L-7 决策已锁定（见第 15 章）。后续阶段不得擅自更改标注「锁定」的决策；如需更改，先在本文档第 15 章记录变更条目。
>
> **2026-12-19 增补（用户反馈）**：
> 1. 地址体系内部仍保存规范 X/Y/M/T/C，界面默认按 IEC 习惯显示 `I0.0 / Q0.0 / M0.0 / T0`（`X0↔I0.0`、`Y0↔Q0.0`、`M0↔M0.0`、`T0↔T0`），顶栏可切回 X/Y；输入两套写法都接受并归一化。本文中出现的 X0 / Y0 示例均按此规则映射到 I/Q 显示。
> 2. 可编辑容量调整为 **64 梯级 × 24 元件 / 单梯级 12 个并联组**（原 500 / 64 / 8 的「防误操作上限」下调为真实可验证的规模）；并联组支持支路内串联，嵌套并联不支持并给出提示。
> 3. 项目文件信封升级为 v3（新增 `addressConvention`），v1/v2 自动迁移；迁移断言见 `docs/compat-report.md`。

---

## 0. 阅读指引

本文档共 15 章。建议阅读顺序：

| 角色 | 必读章节 |
| --- | --- |
| 产品 / 评审者 | 1、2、5、13、14、15 |
| 前端实现者（阶段 1~2） | 3、4、5、6、7、12、13 |
| AI / 规则实现者（阶段 3） | 4.7、8、9、12 |
| 远程 / 适配器实现者（阶段 4~5） | 4.8、10、11、12 |

本文档中出现的所有接口、类型、文件名、localStorage key、MQTT topic 均为**实现契约**。实现时若发现契约不可行，必须先修改本文档再改代码。

---

## 目录

1. 项目定位与不可违背的既定约束
2. 技术总览与分层架构
3. 完整项目目录结构
4. 核心数据模型
5. 界面架构：桌面四窗口与移动端五 Tab
6. 梯形图编辑器设计
7. 仿真引擎设计
8. AI Copilot 设计
9. 规则引擎设计
10. 远程连接协议设计
11. PLCAdapter 接口设计
12. 注册表机制总览
13. 分阶段实现计划
14. 决策与风险清单
15. 决策锁定与变更记录

---

# 1. 项目定位与不可违背的既定约束

## 1.1 一句话定义

LadderMind AI 是一个**纯前端单页应用**：在浏览器内用「行式梯级编辑器」编写梯形图，用「纯 JS 离散扫描周期引擎」实时仿真 PLC 运行，用「AI Copilot」对话式生成/诊断/改写梯形图，并通过 MQTT over WebSocket 把同一份项目状态同步到手机端做**远程监控与控制**。桌面端与手机端共用同一套 `LadderProject` 数据模型与 store：手机端既能作为远程操作端，也能在本机独立编写梯形图。

## 1.2 阶段 0 的边界

本阶段**只产出设计文档**：

- 不初始化代码工程（不执行 `npm create vite`，不生成 `package.json`）。
- 不写业务代码、不写页面、不装依赖。
- 允许产出：`docs/design.md`（本文档）。阶段 5 才会追加 `docs/demo-script.md` 与 `README.md`。

## 1.3 硬性技术约束（锁定）

以下约束来自需求方，任何阶段都不得违反。

| 编号 | 约束 | 说明 |
| --- | --- | --- |
| C-01 | Vite + React + TypeScript | 构建工具与框架固定，不引入 Next.js / Remix / Vue |
| C-02 | 原生 CSS | 不使用 Tailwind、CSS-in-JS、组件库（Ant Design / MUI / shadcn 一律不引入）。样式全部写在 `src/styles/*.css` 与各 feature 目录下的 `*.css` 中，用 CSS 变量做主题令牌 |
| C-03 | 纯前端静态部署 | 无后端、无数据库、无登录、无强制付费 Key（可选自带 Key 或演示模式）。构建产物为 `dist/`，可直接放到自有服务器静态目录（主）、Vercel 或 GitHub Pages。允许可选配置**同源反向代理 endpoint**（用于隐藏 AI Key），但本项目不实现、不要求任何服务端代码 |
| C-04 | localStorage 持久化 + 项目 JSON 导入导出 | 唯一数据落盘方式；不引入 IndexedDB（可后续升级，见 4.10） |
| C-05 | `npm run build` 必须通过 | 每个阶段结束前必须跑通 `tsc -b && vite build`，CI 同款校验 |
| C-06 | 部署目标 | **自有服务器静态托管（主）**，Nginx/Apache 指向 `dist/` 即可；同时必须保持 Vercel 与 GitHub Pages 兼容（`vercel.json` + `.github/workflows/deploy-pages.yml` 继续保留）。`vite base` 必须可配置，默认 `/` |
| C-07 | 中文界面 | 全部 UI 文案中文；代码标识符、日志 key、protocol 字段英文 |
| C-08 | 桌面断点 | ≥1366px 按桌面四窗口布局；<900px 进入移动端 Tab 布局；900~1365px 为「紧凑桌面」，四窗口降级为两列布局（见 5.1） |
| C-09 | 移动端触摸目标 ≥44px | 所有可点击元素的命中区域（含 padding）不小于 44×44 CSS px |
| C-10 | 移动端无横向溢出 | `body` 不出现横向滚动条；宽表格在**表格容器内部**横向滚动 |
| C-11 | 无花哨渐变 | 禁止大面积渐变、发光、玻璃拟态；只允许极淡的 1px 分隔线、纯色填充、轻阴影 |
| C-12 | 圆角 12px、8px 间距体系 | `--radius: 12px`；所有 margin/padding/gap 取 8 的倍数（4px 作为唯一例外用于微调） |
| C-13 | AI 修改必须 Diff 预览后确认 | 任何会写入 `LadderProject` 的 AI/规则修复结果，都必须先渲染 `AIDiff`，用户点「应用」才落库；不可有「静默改写」路径 |
| C-14 | 无 Key 可演示 | AI 在无 Key / 请求失败 / 超时 / 离线时，自动降级到内置演示 Provider，界面必须给出「演示模式」标识，不得报错弹窗打断演示 |
| C-15 | 全局错误边界与异常兜底 | 任何未捕获异常不得导致白屏。应用壳、四个面板、扫描循环、AI 请求、远程会话各自有边界；捕获后降级为可继续操作的状态并写审计日志，Toast 只给一句中文原因 |
| C-16 | 操作审计日志 | 本地 / 手机远程 / AI / 系统的所有会改变运行态或项目的数据动作必须写 `OperationLog`；急停必须同时写 `EmergencyStopRecord` 与触发/解除两条审计日志，字段不可省略 |
| C-17 | 数据版本迁移 | 所有持久化 key 必须带版本号与迁移链；迁移失败先备份原始字符串再加载默认项目；高版本数据进入只读保护。禁止静默丢弃用户数据 |
| C-18 | 离线可用 | 应用壳（HTML/JS/CSS/图标）离线可打开；演示 Provider、规则引擎、扫描引擎、编辑与持久化在离线时全部可用；离线只影响真实 AI 与 MQTT |
| C-19 | 键盘可达性 | 所有交互可用键盘完成：Tab 顺序符合视觉顺序、焦点可见、无键盘陷阱、弹窗关闭后焦点归还触发元素、梯形图元件支持方向键导航 |
| C-20 | 性能预算：输入不被阻塞 | 扫描与渲染不得阻塞输入。任何一次按键/触摸到可见反馈 ≤ 100ms；扫描计算超出预算时降频而不是丢输入；编辑输入框在扫描 tick 中不得掉字 |
| C-21 | 移动端具备完整编程能力 | 手机端不是只读镜像：梯形图 Tab 必须可编辑（增删梯级/元件、改地址、多组并联），与桌面共用 `LadderProject` 与 store；同时支持 X 点动/保持两种输入操作 |

## 1.4 设计令牌（锁定）

白色主题，只使用下列色值与其 8% / 12% 透明度派生色。禁止引入其它品牌色。

```css
/* src/styles/tokens.css —— 仅列核心，完整版见 5.9 */
:root {
  --color-bg: #FFFFFF;          /* 页面背景 */
  --color-surface: #F8FAFC;     /* 卡片 / 面板背景 */
  --color-border: #E5E7EB;      /* 边框 / 分隔线 */
  --color-text: #0F172A;        /* 主文字 */
  --color-text-muted: #64748B;  /* 次级文字（由 #0F172A 60% 混合推导，允许） */
  --color-primary: #2563EB;     /* 主色：选中、主按钮、链接 */
  --color-success: #16A34A;     /* 成功 / 运行中 / 线圈得电 */
  --color-warning: #F59E0B;     /* 警告 / 强制值 / 暂停 */
  --color-danger: #DC2626;      /* 危险 / 急停 / 错误 */

  --radius: 12px;
  --space-1: 4px;  --space-2: 8px;  --space-3: 16px;
  --space-4: 24px; --space-5: 32px; --space-6: 40px;

  --shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.06);
  --shadow-md: 0 4px 12px rgba(15, 23, 42, 0.08);
  --font-mono: "JetBrains Mono", "SFMono-Regular", Consolas, monospace;
}
```

界面语言中文，字号体系：12 / 13 / 14 / 16 / 20 / 24px，正文 14px，变量表与代码 13px 等宽字体。

---

# 2. 技术总览与分层架构

## 2.1 运行时依赖（锁定）

整个项目**只允许** 4 个运行时依赖，其余全部自研：

| 依赖 | 版本策略 | 用途 | 备注 |
| --- | --- | --- | --- |
| `react` / `react-dom` | ^18.3 | 视图 | 不用 19，避免生态不稳 |
| `mqtt` | ^5.x | MQTT over WebSocket 客户端 | 唯一网络库；浏览器端 `mqtt/dist/mqtt.esm.js` |
| `qrcode` | ^1.5 | 生成配对二维码（生成到 canvas） | 仅阶段 4 使用；若体积敏感可改为自研 QR 编码（不建议） |

开发依赖：`typescript`、`vite`、`@vitejs/plugin-react`、`@types/react`、`@types/react-dom`、`@types/qrcode`、`eslint`（可选）。**不引入** zustand / redux / react-query / tailwind / styled-components / framer-motion / lodash。

> 说明：状态管理自研 60 行 `createStore` + `useSyncExternalStore`（见 5.6），完全满足本项目的订阅与选择器需求，且能精确控制「扫描 tick 高频更新不拖垮四面板」这一核心诉求。

## 2.2 分层架构

```
┌──────────────────────────────────────────────────────────────────────┐
│ 视图层 src/features/** + src/components/**                          │
│  LadderEditorPanel  SimulationPanel  CopilotPanel  VariableTable     │
│  RemotePanel        DiagnosticsPanel ProjectMenu    TopBar/TabBar    │
└───────────────┬──────────────────────────────────────────────────────┘
                │ 只读：useStoreSelector；只写：dispatch(action)
┌───────────────▼──────────────────────────────────────────────────────┐
│ 状态层 src/store/**（6 个 store 切片 + persistence + selectors）      │
│  projectStore  simStore  uiStore  aiStore  remoteStore  logStore     │
└───┬────────┬────────┬────────┬────────┬────────┬─────────────────────┘
    │        │        │        │        │        │
┌───▼──┐ ┌───▼───┐ ┌──▼───┐ ┌──▼───┐ ┌──▼────┐ ┌▼──────────────┐
│engine│ │ rules │ │  ai  │ │remote│ │adapters│ │templates      │
│扫描  │ │ 规则  │ │Provider│ │协议  │ │PLC+传输│ │示例项目       │
└──────┘ └───────┘ └──────┘ └──────┘ └───────┘ └───────────────┘
                │
┌───────────────▼──────────────────────────────────────────────────────┐
│ 纯工具层 src/utils/** + src/types/** + src/constants/**              │
└──────────────────────────────────────────────────────────────────────┘
```

### 依赖方向铁律

1. `types/` 不依赖任何业务模块（只能依赖 TS 标准库）。
2. `utils/` 不依赖 `store/`、`features/`。
3. `engine/`、`rules/`、`ai/`、`remote/`、`adapters/`、`templates/` **不得 import `features/` 或 `store/`**。它们是纯逻辑层，输入输出都是普通对象，方便单测与替换。
4. `features/` 不得互相 import 内部文件；跨 feature 复用必须上提到 `components/common/`。**唯一例外**：`features/simulation/PlantAnimation` 可被 `features/remote/RemoteMirrorView` 复用（只读展示）。
5. 只有 `store/` 可以调用 `persistence`、`engine`、`rules`、`ai`、`remote`、`adapters`；`features/` 只与 `store/` 通信。
6. 任何模块不得直接读写 `localStorage`，除 `utils/storage.ts` 外。

> 这条铁律是「四区联动」能成立的前提：四个面板不各自持有业务状态，而是共同订阅同一份 store；引擎每 tick 只写 `simStore`，四个面板各自用选择器取自己关心的切片。

## 2.3 数据流总览（单向）

```
用户操作 ──► dispatch(action) ──► reducer/命令 ──► store 新快照
                                                    │
        ┌───────────────────────────────────────────┼──────────────────────────┐
        ▼                       ▼                   ▼                          ▼
  localStorage 持久化     engine 输入(项目)     remote 广播(变量/运行态)     AI 上下文构建
        │                       │                   │                          │
        └──────────────► simStore ◄─────────────────┘                          │
                            │                                                  │
                    订阅(tick) ──► 四个面板重渲染（选择器粒度）      ◄────────────┘
```

三条必须存在的「反向通道」：

- **远程 → 本地**：`remoteStore` 收到 `cmd` 消息 → 转成与本地按钮完全相同的 action（`sim/forceInput`、`sim/estop`…）→ 写入 `logStore`。远程操作与本地操作走**同一 reducer**，不允许远程路径直接改 `simStore`。
- **AI → 本地**：`aiStore` 产出 `AIDiff` → 用户确认 → `project/applyDiff` action。
- **规则 → 本地**：`rules` 产出 `RuleIssue.fix`（一个 `AIDiff`）→ 同一套 Diff 预览 → 同一 action。

## 2.4 性能预算（验收时测量）

| 指标 | 目标 | 约束来源 |
| --- | --- | --- |
| 默认扫描周期 | 100ms（速度 1×），可调 50~1000ms | 仿真需要肉眼可见 |
| 单次扫描纯计算耗时 | 默认示例 < 2ms；当前上限 64 梯级 × 16 元件实测 avg 0.413ms（见 `docs/rules-report.md`），50ms 档位余量充足 | 保证 50ms 档位不卡 |
| 输入反馈延迟 | 按键/触摸到可见反馈 ≤ 100ms；编辑输入框逐字符回显 ≤ 16ms | C-20，扫描与输入解耦 |
| 四面板同屏重渲染 | 每 tick 只重渲染读 `simStore` 的子树；`projectStore` 未变则编辑器不重渲染 | 见 5.6 |
| 渲染不阻塞输入 | 单 tick 渲染工作量 ≤ 8ms；连续 3 帧超预算时自动把扫描显示降到 2Hz（逻辑仍按 10Hz 计算），不得丢输入 | C-20 |
| 首屏 JS（gzip） | < 260KB（含 mqtt 约 90KB） | 静态托管可接受 |
| 移动端首屏可交互 | < 2.5s（4G） | 演示要求 |
| 离线首屏 | Service Worker 命中后 < 1s（本地静态资源） | C-18 |
| MQTT 上行带宽 | 稳态 < 8KB/s | 见 10.5 节流表 |

## 2.5 浏览器兼容

- 目标：Chrome / Edge 最新两个大版本（演示机以 Chromium 为准），Safari 16+ 基本可用。
- `WebSerialAdapter` 仅在 Chromium 桌面版可用（`navigator.serial` 存在性检测），其它浏览器显示「当前浏览器不支持 Web Serial」并禁用该选项。
- `BroadcastChannel` 在所有现代浏览器可用；`WebRTC` 作为可选降级（见 10.2）。

## 2.6 工业级质量基线（锁定）

以下 6 条为 C-15 ~ C-20 的落地口径，任何阶段都不得以「演示够用」为由跳过。

### 2.6.1 全局错误边界与异常兜底

| 层级 | 边界 | 捕获后的行为 |
| --- | --- | --- |
| 应用壳 | `AppErrorBoundary`（`components/common/ErrorBoundary.tsx`） | 显示「界面遇到异常」+「重新加载」+「导出当前项目」三个按钮；不得白屏 |
| 面板 | 四个面板各包一层 `PanelBoundary`，单个面板崩溃只替换该面板为错误占位 | 其余三区继续可用；错误写 `OperationLog(action='UI_ERROR')` |
| 扫描循环 | `useSimLoop` 每次 `simulator.step` 外层 `try/catch` | 捕获后 `sim.pause()` + 保留上一帧 `SimState` + Toast「仿真已暂停：计算异常」；连续 3 次则 `sim.reset()` |
| AI / 远程 | Provider 与 `Transport` 的所有 `await` 统一超时与 `catch` | 走既有降级链（8.5 / 10.10），不向上抛未处理 Promise |
| 持久化 | `persistence` 读/写/迁移全链路 `try/catch` | 走 4.10 的备份 + 内存模式，绝不因存储异常崩溃 |

要求：`window.onerror` / `unhandledrejection` 只做**兜底记录**（写日志 + 一条 Toast），不替代上述分层边界；控制台不得出现未捕获异常。

### 2.6.2 操作审计日志（含急停审计）

- 统一入口：`logStore.append(action, actor, detail, meta?)`，禁止各模块自行拼字符串写 localStorage。
- 必须记录的动作：`START/PAUSE/STEP/RESET`、`FORCE_INPUT/RELEASE_FORCE`、`ESTOP/RELEASE_ESTOP`、`APPLY_DIFF/UNDO`、`IMPORT/EXPORT`、`PROVIDER_SWITCH`、`BROKER_CHANGE`、`ADAPTER_SELECT`、`UI_ERROR`。
- 急停审计为**双记录**：`EmergencyStopRecord`（含触发来源、当时得电输出、扫描号、解除人与时间）+ 两条 `OperationLog`（`ESTOP` / `RELEASE_ESTOP`）。急停审计缺字段视为验收不通过。
- 远程动作必须带 `commandId` 与 `deviceLabel`；AI 动作必须带 `diffId` 与 `providerId`。日志只追加不修改，超出上限丢最旧。

### 2.6.3 数据版本迁移

- `LadderProject.schemaVersion` 仍是项目数据唯一版本真相；`settings / chat / logs / session / blindbox / debrief` 各自带 `v1` 后缀并在读取时校验结构，不合法则用默认值重建并记录 `STORAGE_REPAIR` 日志。
- 迁移链只允许纯函数、只允许向前；迁移失败先备份原始字符串再回退默认项目（4.10 第 5 条）。
- 新增字段必须同时补迁移与「旧数据无该字段」的测试用例；禁止依赖 `undefined` 的隐式行为。

### 2.6.4 离线可用

- `public/sw.js`：预缓存应用壳（`index.html` 与构建产物 manifest），`cache-first` 提供静态资源、`network-first` 更新；版本号随构建注入，更新后提示「已更新，刷新生效」。
- 离线时必须可用：编辑、扫描、规则、演示 Provider、导入导出、localStorage、盲盒（本地教练）。
- 离线时必须明确不可用：真实 AI Provider、MQTT；界面显示原因而不是转圈。
- 禁止缓存项目数据与 AI Key 到 Service Worker 缓存。

### 2.6.5 键盘可达性与无障碍

- Tab 顺序与视觉顺序一致；提供「跳到主内容」skip link；焦点始终可见（不得 `outline: none`）。
- 梯形图：`RungList` 使用 roving tabindex，`↑/↓` 切梯级、`←/→` 切元件、`Enter` 打开检查器、`Delete` 删除（运行中禁用并给 `aria-disabled`）。
- 弹窗/抽屉：打开时焦点进入、`Esc` 关闭、关闭后焦点归还触发元素；禁止键盘陷阱。
- 状态变化用 `aria-live="polite"` 播报（保存成功、急停、连接降级、AI 降级），但扫描计数**不**播报。

### 2.6.6 性能预算与输入优先

- 扫描计算与 React 渲染分离：`useSimLoop` 只 `dispatch`，渲染在订阅侧；长任务用 `startTransition` 或按行分片，保证输入事件先处理。
- 编辑器输入使用非受控/草稿 + `requestAnimationFrame` 提交，扫描 tick 不得导致输入框失焦或掉字。
- 满配项目下 50ms 档连续运行 60s：无长任务 > 50ms 连续出现、输入反馈仍 ≤ 100ms；不达标时降显示频率而不是降输入响应。

---

# 3. 完整项目目录结构

## 3.1 根目录树（到文件级）

以下是阶段 5 完成时的**目标结构**。阶段 1 只需创建其中标注 `[P1]` 的文件，后续阶段逐步补齐；未标注的按阶段号创建。空目录用 `.gitkeep` 占位。

```text
LadderMind-AI/
├─ .github/
│  └─ workflows/
│     └─ deploy-pages.yml              # [P5] GitHub Pages 自动构建部署
├─ docs/
│  ├─ design.md                        # 本文档（阶段 0）
│  └─ demo-script.md                   # [P5] 3 分钟演示脚本（含手机远程流程）
├─ public/
│  ├─ favicon.svg                      # [P1] 站点图标（16x16 梯形图符号）
│  ├─ logo.svg                         # [P1] 顶栏 Logo
│  ├─ og-cover.png                     # [P5] 社交分享图（可选）
│  ├─ robots.txt                       # [P5]
│  ├─ 404.html                         # [P5] GitHub Pages SPA 回退页
│  ├─ sw.js                            # [P5] Service Worker（应用壳离线缓存，手写无依赖）
│  └─ manifest.webmanifest             # [P5] 可安装元信息（名称/图标/主题色）
├─ deploy/
│  └─ nginx.conf                       # [P5] 自有服务器静态托管示例（SPA rewrite + 缓存头）
├─ src/
│  ├─ main.tsx                         # [P1] 应用入口，挂载 <App/>
│  ├─ App.tsx                          # [P1] 路由级壳层（无路由库，按状态切换桌面/移动布局）
│  ├─ vite-env.d.ts                    # [P1] Vite 类型声明
│  ├─ styles/
│  │  ├─ tokens.css                    # [P1] 设计令牌（颜色/圆角/间距/阴影/字号）
│  │  ├─ reset.css                     # [P1] 轻量 reset
│  │  ├─ base.css                      # [P1] html/body/字体/滚动条/焦点环
│  │  ├─ layout.css                    # [P1] AppShell / 桌面网格 / 移动 Tab 布局
│  │  └─ utilities.css                 # [P1] .u-row .u-col .u-gap 等少量原子类
│  ├─ components/
│  │  ├─ layout/
│  │  │  ├─ AppShell.tsx               # [P1] 断点判断 + 桌面/移动二选一渲染
│  │  │  ├─ TopBar.tsx                 # [P1] 顶部栏（Logo、项目名、PLC 模式、运行态、保存态、操作入口）
│  │  │  ├─ DesktopGrid.tsx            # [P1] 桌面四窗口 CSS Grid
│  │  │  ├─ MobileTabBar.tsx           # [P1] 移动端底部 5 Tab
│  │  │  ├─ MobileTabView.tsx          # [P1] 移动端单 Tab 容器（懒挂载）
│  │  │  ├─ Panel.tsx                  # [P1] 面板外壳：标题栏 + 工具区 + 内容 + 状态条
│  │  │  └─ PanelToolbar.tsx           # [P1] 面板工具栏通用容器
│  │  ├─ common/
│  │  │  ├─ Button.tsx                 # [P1] 主/次/危险/幽灵 4 变体
│  │  │  ├─ IconButton.tsx             # [P1] 图标按钮（强制 44px 命中区）
│  │  │  ├─ Badge.tsx                  # [P1] 状态徽标（success/warning/danger/neutral）
│  │  │  ├─ Card.tsx                   # [P1] 通用卡片容器
│  │  │  ├─ Modal.tsx                  # [P1] 模态框（焦点陷阱、Esc 关闭）
│  │  │  ├─ Drawer.tsx                 # [P2] 侧滑抽屉（移动端元件检查器用）
│  │  │  ├─ Tooltip.tsx                # [P2]
│  │  │  ├─ EmptyState.tsx             # [P1] 空态插画位 + 文案 + 主操作
│  │  │  ├─ Toast.tsx                  # [P1] 轻提示（最多 3 条堆叠，2.4s 消失）
│  │  │  ├─ ToastProvider.tsx          # [P1] Toast 上下文
│  │  │  ├─ SearchInput.tsx            # [P1] 带清空的搜索框
│  │  │  ├─ SegmentedControl.tsx       # [P2] 分段控件（如 只读/可控制）
│  │  │  ├─ AddressTag.tsx             # [P1] 地址标签，按区着色（X/Y/M/T）
│  │  │  ├─ ValueFlash.tsx             # [P2] 值变化闪烁（1 次 300ms 高亮）
│  │  │  ├─ DiffViewer.tsx             # [P2] 通用 Diff 渲染（新增/删除/修改着色）
│  │  │  ├─ ConfirmDialog.tsx          # [P2] 二次确认（急停/删除梯级）
│  │  │  ├─ ErrorBoundary.tsx          # [P1] 应用壳/面板错误边界 + 错误占位
│  │  │  ├─ SkipLink.tsx               # [P1] 「跳到主内容」键盘入口
│  │  │  └─ Skeleton.tsx               # [P2]
│  │  └─ icons/
│  │     └─ index.tsx                  # [P1] 内联 SVG 图标集（Play/Pause/Step/Reset/Stop/Ai/Remote/...）
│  ├─ features/
│  │  ├─ ladder/
│  │  │  ├─ LadderEditorPanel.tsx      # [P1] 左窗口根组件
│  │  │  ├─ LadderToolbar.tsx          # [P2] 新建梯级/删除/上移下移/元件调色板入口
│  │  │  ├─ RungList.tsx               # [P1] 梯级列表（虚拟化不需要，直接 map）
│  │  │  ├─ RungRow.tsx                # [P1] 单梯级行容器（选中/高亮/拖拽手柄）
│  │  │  ├─ LadderCanvas.tsx           # [P2] 梯形图可视化渲染（DOM + SVG 连线）
│  │  │  ├─ ElementNode.tsx            # [P2] 单个元件渲染（触点/线圈/定时器/互锁标识）
│  │  │  ├─ ElementPalette.tsx         # [P2] 元件插入面板（7 种元件）
│  │  │  ├─ ElementInspector.tsx       # [P2] 选中元件属性（地址/名称/定时器预设/互锁组）
│  │  │  ├─ RungComment.tsx            # [P2] 梯级注释内联编辑
│  │  │  ├─ AddRungButton.tsx          # [P2]
│  │  │  ├─ MobileRungEditor.tsx       # [P2] 移动端行式编辑器（梯级卡片 + 元件行 + 地址输入）
│  │  │  ├─ MobileElementPicker.tsx    # [P2] 移动端元件选择底部抽屉（7 种元件）
│  │  │  └─ ladder.css                 # [P1]
│  │  ├─ simulation/
│  │  │  ├─ SimulationPanel.tsx        # [P1] 右上窗口根组件
│  │  │  ├─ SimToolbar.tsx             # [P2] 运行/暂停/单步/复位/速度
│  │  │  ├─ ScanIndicator.tsx          # [P2] 扫描计数 / 周期 / 当前梯级
│  │  │  ├─ IOIndicatorBoard.tsx       # [P2] X 输入 / Y 输出 指示灯阵列
│  │  │  ├─ TimerMonitor.tsx           # [P2] TON 队列（预设/已计/剩余）
│  │  │  ├─ PlantAnimation.tsx         # [P2] 被控对象动画调度（按项目场景选组件）
│  │  │  ├─ plants/
│  │  │  │  ├─ MotorPlant.tsx          # [P2] 电机正反转（转子+方向箭头）
│  │  │  │  ├─ ConveyorPlant.tsx       # [P2] 传送带（皮带纹理位移+工件）
│  │  │  │  └─ TrafficLightPlant.tsx   # [P2] 交通灯（三灯循环）
│  │  │  ├─ EstopBanner.tsx            # [P4] 急停横幅（全宽红色，带解除按钮）
│  │  │  └─ simulation.css             # [P1]
│  │  ├─ copilot/
│  │  │  ├─ CopilotPanel.tsx           # [P1] 右下窗口根组件
│  │  │  ├─ QuickPromptBar.tsx         # [P3] 快捷指令胶囊（6 个）
│  │  │  ├─ ContextBar.tsx             # [P3] 「已读取：N 个梯级 / N 个变量 / 仿真运行中」
│  │  │  ├─ MessageList.tsx            # [P3] 消息流（自动滚底）
│  │  │  ├─ MessageBubble.tsx          # [P3] 用户/助手气泡 + Provider 标识
│  │  │  ├─ ChatComposer.tsx           # [P3] 输入框（Enter 发送 / Shift+Enter 换行）
│  │  │  ├─ TypingIndicator.tsx        # [P3] 三点加载
│  │  │  ├─ cards/
│  │  │  │  ├─ CardShell.tsx           # [P3] 卡片通用外壳（标题/图标/操作区）
│  │  │  │  ├─ CodeCard.tsx            # [P3] ST 代码卡（复制/转梯形图/应用）
│  │  │  │  ├─ DiagnosisCard.tsx       # [P3] 诊断卡（级别/梯级/原因/建议/定位/一键修复）
│  │  │  │  ├─ PredictCard.tsx         # [P3] 预测卡（下一梯级建议或变量声明/采纳）
│  │  │  │  └─ SimExplainCard.tsx      # [P3] 仿真解释卡（引用 X/Y/M/T 实时状态）
│  │  │  ├─ DiffPreviewModal.tsx       # [P2] Diff 预览与应用弹窗（含逐条勾选）
│  │  │  ├─ ProviderBadge.tsx          # [P3] 演示模式 / OpenAI 兼容 标识
│  │  │  └─ copilot.css                # [P1]
│  │  ├─ variables/
│  │  │  ├─ VariableTablePanel.tsx     # [P1] 底部通栏根组件
│  │  │  ├─ VariableToolbar.tsx        # [P1] 搜索 + 区筛选 + 仅显示强制 + 新增变量
│  │  │  ├─ VariableTable.tsx          # [P1] 表格（表头吸顶、容器内横向滚动）
│  │  │  ├─ VariableRow.tsx            # [P1] 行渲染（值闪烁、强制标记）
│  │  │  ├─ ForceValuePopover.tsx      # [P2] 强制值设置（X 只读/可强制）
│  │  │  ├─ AddVariableDialog.tsx      # [P2]
│  │  │  └─ variables.css              # [P1]
│  │  ├─ diagnostics/
│  │  │  ├─ DiagnosticsPanel.tsx       # [P3] 问题列表（右侧抽屉或 Copilot 上方折叠区）
│  │  │  ├─ IssueItem.tsx              # [P3] 单条问题（定位/修复）
│  │  │  └─ diagnostics.css            # [P3]
│  │  ├─ remote/
│  │  │  ├─ RemotePanel.tsx            # [P4] 移动端「远程控制」Tab 根组件
│  │  │  ├─ PairingCard.tsx            # [P4] 电脑端配对卡：6 位码 + 二维码 + 复制
│  │  │  ├─ QrCodeCanvas.tsx           # [P4] 二维码 Canvas 渲染
│  │  │  ├─ JoinSessionForm.tsx        # [P4] 手机端输入配对码
│  │  │  ├─ ConnectionStatusPill.tsx   # [P4] 连接状态（已连接/重连中/已降级/离线）
│  │  │  ├─ RemoteCommandPad.tsx       # [P4] 远程控制按钮组（含急停）
│  │  │  ├─ RemoteVariableList.tsx     # [P4] 手机端变量只读/可强制列表
│  │  │  ├─ PermissionRequestModal.tsx # [P4] 电脑端一次性授权确认
│  │  │  ├─ RemoteLogList.tsx          # [P4] 连接日志 / 操作日志
│  │  │  ├─ TransportSettingsDialog.tsx# [P4] 中继地址切换 / 通道选择
│  │  │  └─ remote.css                 # [P4]
│  │  └─ project/
│  │     ├─ ProjectMenu.tsx            # [P1] 项目菜单（新建/重命名/导入/导出/示例）
│  │     ├─ ImportProjectInput.tsx     # [P5] 隐藏 file input + 校验
│  │     ├─ ExportProjectButton.tsx    # [P5] 导出 JSON（下载）
│  │     ├─ ProjectInfoDialog.tsx      # [P2] 项目信息（名称/描述/作者/版本）
│  │     └─ MigrationNotice.tsx        # [P2] 版本迁移提示条
│  ├─ engine/
│  │  ├─ index.ts                      # [P2] 对外导出 createSimulator / stepOnce
│  │  ├─ simulator.ts                  # [P2] 仿真器实例（状态机 + 扫描驱动，纯 TS）
│  │  ├─ scanCycle.ts                  # [P2] 单次扫描四阶段实现
│  │  ├─ evaluateElement.ts            # [P2] 元件求值（NO/NC/COIL/SET/RESET/TON）
│  │  ├─ timers.ts                     # [P2] TON 计时器（基于模拟时钟，非真实时间）
│  │  ├─ memory.ts                     # [P2] 位/字存储区与地址解析
│  │  ├─ plantModels.ts                # [P2] 被控对象状态推导（电机转速/传送带位移/灯色）
│  │  ├─ speedControl.ts               # [P2] 速度档位 → tick 间隔
│  │  └─ __tests__/
│  │     ├─ scanCycle.test.ts          # [P2] 可选用 vitest（不强制）
│  │     └─ timers.test.ts             # [P2]
│  ├─ adapters/
│  │  ├─ PLCAdapter.ts                 # [P2] 接口 + 能力/状态类型
│  │  ├─ registry.ts                   # [P2] 适配器注册表 + 工厂
│  │  ├─ mockAdapter.ts                # [P2] 模拟 PLC（与 engine 对接）
│  │  ├─ webSerialAdapter.ts           # [P5] Web Serial 占位（未连接）
│  │  ├─ modbusGatewayAdapter.ts       # [P5] 本地网关 HTTP/WebSocket
│  │  ├─ transport/
│  │  │  ├─ Transport.ts               # [P4] 传输通道接口
│  │  │  ├─ transportRegistry.ts       # [P4] 通道注册表 + 优先级选择
│  │  │  ├─ mqttTransport.ts           # [P4] MQTT over WebSocket
│  │  │  ├─ broadcastTransport.ts      # [P4] BroadcastChannel（同浏览器多标签）
│  │  │  ├─ webRtcTransport.ts         # [P4] WebRTC DataChannel（同浏览器/局域网降级）
│  │  │  └─ localDemoTransport.ts      # [P4] 本地演示（无网络，内存回环）
│  ├─ ai/
│  │  ├─ provider.ts                   # [P3] AIProvider 接口 + 请求/响应类型
│  │  ├─ keyResolver.ts                # [P3] Key 解析优先级（运行时 > 构建内置 > 演示）+ 代理 endpoint
│  │  ├─ registry.ts                   # [P3] Provider 注册表
│  │  ├─ demoProvider.ts               # [P3] 演示模式（剧本匹配 + 规则生成）
│  │  ├─ openAICompatibleProvider.ts   # [P3] OpenAI 兼容（baseURL/model/key 可选）
│  │  ├─ contextBuilder.ts             # [P3] 项目上下文序列化与裁剪
│  │  ├─ promptTemplates.ts            # [P3] 6 类快捷指令的 system/user 模板
│  │  ├─ cardParser.ts                 # [P3] 结构化卡片 JSON 解析 + 降级
│  │  ├─ diffBuilder.ts                # [P3] 建议 → AIDiff 的构造器
│  │  ├─ demoScripts.ts                # [P3] 3 组示例对话 + 3 个预置提问的应答
│  │  └─ stGenerator.ts                # [P3] 梯形图 → ST 的确定性生成（不依赖模型）
│  ├─ rules/
│  │  ├─ types.ts                      # [P3] Rule / RuleContext / RuleIssue / 修复动作类型
│  │  ├─ registry.ts                   # [P3] 规则注册表（runAll）
│  │  ├─ index.ts                      # [P3] 内置规则注册入口
│  │  ├─ rules/
│  │  │  ├─ doubleCoil.ts              # [P3] 双线圈冲突
│  │  │  ├─ missingInterlock.ts        # [P3] 正反转缺互锁
│  │  │  ├─ undefinedAddress.ts        # [P3] 未定义地址
│  │  │  ├─ duplicateAddress.ts        # [P3] 重复地址（变量表重复定义）
│  │  │  ├─ timerNotReset.ts           # [P3] 定时器未复位
│  │  │  ├─ typeMismatch.ts            # [P3] 类型不匹配
│  │  │  └─ deadLogic.ts               # [P3] 死逻辑
│  │  └─ fixers.ts                     # [P3] 各规则 fix → AIDiff 的构造
│  ├─ templates/
│  │  ├─ registry.ts                   # [P3] 模板注册表
│  │  ├─ motorForwardReverse.ts        # [P1] 电机正反转互锁（默认示例）
│  │  ├─ conveyorDelayStop.ts          # [P3] 传送带延时停止
│  │  ├─ trafficLight.ts               # [P3] 交通灯循环
│  │  ├─ brokenInterlockExample.ts     # [P3] 故意缺互锁 + 双线圈的错误示例
│  │  └─ index.ts                      # [P3] 注册全部模板
│  ├─ remote/
│  │  ├─ protocol.ts                   # [P4] topic 生成、Envelope、payload 类型、版本号
│  │  ├─ pairing.ts                    # [P4] 6 位配对码生成 / 校验 / 过期
│  │  ├─ qrUrl.ts                      # [P4] 二维码/分享链接运行时拼接（origin + BASE_URL）
│  │  ├─ hostSession.ts                # [P4] 电脑端会话（发布者 + 指令接收者）
│  │  ├─ clientSession.ts              # [P4] 手机端会话（订阅者 + 指令发送者）
│  │  ├─ useRemoteHost.ts              # [P4] 电脑端 hook（把 store 接到 hostSession）
│  │  ├─ useRemoteClient.ts            # [P4] 手机端 hook
│  │  ├─ throttler.ts                  # [P4] 节流/合并（按 topic 配置）
│  │  ├─ ackTracker.ts                 # [P4] 回执跟踪、超时重试、去重
│  │  ├─ permission.ts                 # [P4] 只读/可控制权限协商 + 一次性授权
│  │  └─ logRecorder.ts                # [P4] 连接日志 / 操作日志写入
│  ├─ store/
│  │  ├─ index.ts                      # [P1] 汇总导出 + 初始化（persistence 挂载）
│  │  ├─ createStore.ts                # [P1] 极简 store（subscribe/getSnapshot/dispatch）
│  │  ├─ hooks.ts                      # [P1] useStoreSelector / useDispatch
│  │  ├─ projectStore.ts               # [P1] 项目（梯级/变量/元信息）+ 选中态之外的编辑动作
│  │  ├─ simStore.ts                   # [P2] 仿真状态（高频，单独切片）
│  │  ├─ uiStore.ts                    # [P1] 布局/选中/弹窗/Toast/移动 Tab
│  │  ├─ aiStore.ts                    # [P3] 对话、卡片、Diff 待确认队列、Provider 状态
│  │  ├─ remoteStore.ts                # [P4] 会话、连接状态、权限、远程信道快照
│  │  ├─ logStore.ts                   # [P4] 操作日志 / 急停记录
│  │  ├─ selectors.ts                  # [P1] 记忆化选择器（按需组合）
│  │  ├─ persistence.ts                # [P1] 订阅 + 防抖落盘 + 启动恢复
│  │  └─ migrations/
│  │     ├─ index.ts                   # [P1] migrate(raw) 版本链
│  │     ├─ v1.ts                      # [P1] schemaVersion 1 基线
│  │     └─ v2.ts                      # [P5] 示例：新增字段后的迁移（当前已到 v3：地址显示约定）
│  ├─ hooks/
│  │  ├─ useSimLoop.ts                 # [P2] requestAnimationFrame + 累积时钟驱动扫描
│  │  ├─ useMediaQuery.ts              # [P1] 断点监听（<900 / <1366）
│  │  ├─ useHotkeys.ts                 # [P2] 空格=运行暂停、F8=单步、Esc=关闭弹窗
│  │  ├─ useThrottledCallback.ts       # [P4]
│  │  └─ useAutoScroll.ts              # [P3] 消息流自动滚底（用户上滑则暂停）
│  ├─ utils/
│  │  ├─ address.ts                    # [P1] 地址解析/格式化/比较（X0/Y1/M10/T0）
│  │  ├─ id.ts                         # [P1] nanoid 风格 id（crypto.randomUUID 降级）
│  │  ├─ time.ts                       # [P1] nowIso / formatDuration / formatClock
│  │  ├─ format.ts                     # [P1] 数值/地址/百分比格式化
│  │  ├─ throttle.ts                   # [P4] throttle / debounce / rafThrottle
│  │  ├─ diff.ts                       # [P2] 项目对象级 diff（用于 AIDiff 的 before/after 渲染）
│  │  ├─ download.ts                   # [P5] JSON 文件下载
│  │  ├─ storage.ts                    # [P1] localStorage 安全封装（配额/隐私模式）
│  │  └─ validate.ts                   # [P5] 导入 JSON 的 schema 校验（手写，不引 zod）
│  ├─ constants/
│  │  ├─ theme.ts                      # [P1] 颜色常量（与 CSS 令牌一一对应，供 SVG/Canvas 使用）
│  │  ├─ limits.ts                     # [P1] 上限（梯级数/变量数/消息数/日志数）
│  │  ├─ addresses.ts                  # [P1] 默认地址范围（X0-X17 / Y0-Y17 / M0-M31 / T0-T15）
│  │  └─ demoData.ts                   # [P1] 默认示例项目 + 3 组示例对话 + 远程演示脚本常量
│  └─ types/
│     ├─ index.ts                      # [P1] 统一 re-export
│     ├─ project.ts                    # [P1] LadderProject / Rung / LadderElement
│     ├─ variable.ts                   # [P1] Variable / VariableOrigin / 地址区
│     ├─ sim.ts                        # [P2] SimState / ScanResult / TimerRuntime
│     ├─ ai.ts                         # [P3] ChatMessage / AICard / AIDiff / DiffOp
│     ├─ rules.ts                      # [P3] RuleIssue / RuleFix
│     ├─ remote.ts                     # [P4] RemoteCommand / RemoteSession / Envelope
│     └─ adapter.ts                    # [P2] PLCAdapter 相关类型
├─ index.html                          # [P1]
├─ package.json                        # [P1]
├─ package-lock.json                   # [P1]（提交）
├─ .env.example                        # [P5] 构建时 AI Key / base 路径 / 代理 endpoint 示例（不含真实 Key）
├─ tsconfig.json                       # [P1]
├─ tsconfig.node.json                  # [P1]
├─ vite.config.ts                      # [P1]
├─ vercel.json                         # [P5]
├─ .gitignore                          # [P1]
├─ .nvmrc                              # [P5]（node 20）
├─ README.md                           # [P5]
└─ LICENSE                             # [P5]（MIT，可选）
```

> 注意：`src/features/**/**.css` 与 `src/styles/**` 合计不超过 14 个 CSS 文件；禁止每个组件一个 CSS 文件。

## 3.2 目录职责速查

| 目录 | 职责 | 禁止 |
| --- | --- | --- |
| `components/layout` | 应用骨架、断点切换、面板外壳 | 不放业务逻辑，不 import `features/*` |
| `components/common` | 无业务语义的通用 UI 原子 | 不读 store |
| `components/icons` | 内联 SVG，`currentColor` 着色 | 不引图标库 |
| `features/*` | 一个面板/一块业务 UI，可读 store、可 dispatch | 不实现协议/算法；不互相 import |
| `engine` | 扫描周期、内存、定时器、被控对象推导 | 不 import React，不读 store |
| `adapters` | PLC 与传输通道的接口、实现、注册 | 不 import store |
| `ai` | Provider、上下文、卡片解析、Diff 构造 | 不直接改项目；只产出 `AIDiff` |
| `rules` | 确定性检查与修复补丁 | 不依赖 AI |
| `templates` | 示例项目工厂函数 | 不改全局状态 |
| `remote` | 协议、会话、节流、回执、权限 | 不改 store（由 hook 层桥接） |
| `store` | 唯一可变状态中心 + 持久化 | 不放 JSX |
| `hooks` | 跨 feature 的通用 React 逻辑 | 不放业务规则 |
| `utils` | 纯函数 | 无副作用（除 storage/download） |
| `constants` | 静态常量与默认示例数据 | 不依赖其它业务模块 |
| `types` | 类型契约 | 不含运行时代码（除 const 枚举对象） |

## 3.3 文件命名规范

- 组件文件：`PascalCase.tsx`，一个文件一个默认导出组件；文件名与组件名一致。
- 非组件模块：`camelCase.ts`。
- 类型文件：`camelCase.ts`，只导出 type/interface/const 枚举。
- CSS：按 feature 聚合，`ladder.css` / `simulation.css` / `copilot.css` / `variables.css` / `remote.css` / `diagnostics.css`，类名统一 `lm-` 前缀 + BEM 近似写法（`lm-panel__header`, `lm-rung--active`）。
- 所有导出走具名导出，除页面级组件用 `export default`（便于 `React.lazy`）。

## 3.4 构建与部署配置要点

**部署主目标：自有服务器静态托管。** `dist/` 直接由 Nginx/Apache 提供即可；Vercel 与 GitHub Pages 作为兼容渠道保留，三者共用同一份构建产物与同一套运行时 URL 生成逻辑。

`vite.config.ts`：

```ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base 必须可配置：默认 '/'（自有服务器根目录 / Vercel）
// GitHub Pages 项目页传 VITE_BASE=/LadderMind-AI/
// 自有服务器子目录部署传 VITE_BASE=/tools/laddermind/
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [react()],
  build: { outDir: 'dist', sourcemap: false, target: 'es2020' },
  server: { port: 5173, host: true },
});
```

- **自有服务器（主）**：`deploy/nginx.conf` 提供可直接改域名使用的示例：`root /var/www/laddermind; try_files $uri $uri/ /index.html;`，静态资源 `Cache-Control: public, max-age=31536000, immutable`，`index.html` 与 `sw.js` 用 `no-cache`；必须启用 gzip/brotli 与 `X-Content-Type-Options: nosniff`。
- **Vercel**：`vercel.json` 声明 SPA rewrite（`{"rewrites":[{"source":"/(.*)","destination":"/index.html"}]}`）与安全响应头。
- **GitHub Pages**：`deploy-pages.yml` 构建时注入 `VITE_BASE=/LadderMind-AI/`；`base` 只影响静态资源与路由前缀，不影响二维码/分享链接（见下条）。
- **构建时可配置项**（全部可选，均有默认值，缺失不得构建失败）：

  | 变量 | 默认 | 用途 |
  | --- | --- | --- |
  | `VITE_BASE` | `/` | 静态资源与路由前缀 |
  | `VITE_AI_BASE_URL` | 空 | 内置 AI baseURL（OpenAI 兼容） |
  | `VITE_AI_MODEL` | 空 | 内置模型名 |
  | `VITE_AI_API_KEY` | 空 | **构建时内置 Key**；会被打包进前端，访问者可通过 DevTools 看到，界面必须显式警告 |
  | `VITE_AI_PROXY_URL` | 空 | 同源代理 endpoint（自有服务器反代），填入后优先走代理而不直连上游 |
  | `VITE_MQTT_BROKER_URL` | `wss://broker.emqx.io:8084/mqtt` | 预置中继 |

- **二维码 / 分享链接**：一律运行时生成，`const url = new URL(import.meta.env.BASE_URL, location.origin); url.searchParams.set('pair', code); url.searchParams.set('role', 'client')`。**禁止**在代码或文档示例里硬编码域名；`BASE_URL` 已包含首尾斜杠处理，`new URL` 负责拼接。
- **不需要任何后端即可运行**；`VITE_AI_PROXY_URL` 只约定「同源 POST，路径可配」，由部署者自行用 Nginx `proxy_pass` 或任意函数服务实现，本项目不提供也不依赖该实现。
- AI Key 优先级与风险提示见 8.5；MQTT 中继自定义与自有服务器占位见 10.3。

---

# 4. 核心数据模型

## 4.1 模型全景

```
LadderProject（可持久化，唯一真源）
├─ meta: ProjectMeta
├─ variables: Variable[]           ← 变量表（X/Y/M/T）
├─ rungs: Rung[]                   ← 梯级
│    └─ elements: LadderElement[]  ← 触点/线圈/定时器/互锁标识
└─ settings: ProjectSettings

运行时（不持久化，由 engine 产生）
├─ SimState                        ← 运行态、扫描计数、当前梯级、定时器、I/O 快照
└─ ScanResult                      ← 单次扫描的完整结果（供 UI 追溯与 AI 解释）

诊断与 AI（部分持久化）
├─ RuleIssue（由 rules 产生，不持久化）
├─ ChatMessage / AICard（持久化，上限 50 条）
└─ AIDiff（待确认时驻留 aiStore，确认/放弃后不持久化）

远程（部分持久化）
├─ RemoteSession / RemoteCommand（会话内存）
├─ OperationLog（持久化，上限 200 条）
└─ EmergencyStopRecord（持久化，上限 20 条）
```

**核心原则**：`LadderProject` 是唯一可导出/导入的「设计态」数据。`SimState`、`RuleIssue`、`AIDiff` 全部由项目 + 操作**可重算**，绝不写入项目 JSON，避免导入导出携带脏状态。

## 4.2 基础类型

```ts
// src/types/variable.ts

/** 存储区：输入 X、输出 Y、内部继电器 M、定时器 T */
export type AddressArea = 'X' | 'Y' | 'M' | 'T';

/** 变量数据类型（PLC 简化子集） */
export type DataType = 'BOOL' | 'INT' | 'REAL' | 'TIME';

/** 变量值：BOOL → boolean；INT/REAL → number；TIME → number(ms) */
export type VariableValue = boolean | number;

/** 结构化地址，避免在业务里反复解析字符串 */
export interface PLCAddress {
  area: AddressArea;
  /** 区内序号，X0 的 index 为 0 */
  index: number;
  /** 规范化字符串，如 "X0"、"M12"、"T3" */
  text: string;
  /** 字地址（INT/REAL 占用 MW0 这类），位地址时为 undefined */
  wordOffset?: number;
}

/** 变量来源（变量表「来源」列的右半部分；左半部分显示所属区 X/Y/M/T） */
export type VariableOrigin =
  | 'project'   // 项目定义（设计态默认值）
  | 'scan'      // 扫描引擎写入（Y/M/T 常态）
  | 'force'     // 本地强制
  | 'remote'    // 手机远程强制/写入
  | 'adapter';  // 真实 PLC 网关回读
```

```ts
// src/types/project.ts

export type ElementKind =
  | 'NO'      // 常开触点  -| |-
  | 'NC'      // 常闭触点  -|/|-
  | 'COIL'    // 输出线圈  -( )-
  | 'SET'     // 置位线圈  -(S)-
  | 'RESET'   // 复位线圈  -(R)-
  | 'TON'     // 接通延时定时器 -(TON)-
  | 'INTERLOCK'; // 互锁标识（不是可执行元件，是可视化+规则依据的标注）
```

## 4.3 LadderProject / Rung / LadderElement

```ts
// src/types/project.ts

/** 项目元信息（导出 JSON 时原样携带） */
export interface ProjectMeta {
  name: string;              // 默认 "电机正反转互锁"
  description: string;       // 一句话说明
  author: string;            // 默认 "LadderMind Demo"
  /** 场景标识，决定仿真区使用哪个被控对象动画 */
  scene: 'motor' | 'conveyor' | 'trafficLight' | 'generic';
  templateId?: string;       // 来源模板（用于展示「基于模板」）
  createdAt: string;         // ISO8601
  updatedAt: string;         // ISO8601
}

export interface ProjectSettings {
  /** 扫描周期基准（ms），速度档位会在此基础上乘系数 */
  baseScanIntervalMs: number;   // 默认 100
  /** 速度档位：0.5× / 1× / 2× / 5×，映射见 7.4 */
  speed: 0.5 | 1 | 2 | 5;
  /** 是否在运行时高亮当前梯级 */
  highlightActiveRung: boolean; // 默认 true
  /** 是否启用动画（低端设备可关） */
  animations: boolean;          // 默认 true
  /** 默认折叠被禁用的梯级 */
  foldDisabledRungs: boolean;   // 默认 false
}

/** 项目根对象：唯一真源，localStorage 与导入导出均以此为根 */
export interface LadderProject {
  /** 固定字符串，用于校验导入文件 */
  kind: 'laddermind/project';
  /** 数据模型版本，迁移依据，见 4.10 */
  schemaVersion: 1;
  /** 项目唯一 id（uuid） */
  id: string;
  meta: ProjectMeta;
  settings: ProjectSettings;
  variables: Variable[];
  rungs: Rung[];
}

/** 一个梯级（行）。行式编辑模型：元件按 series 顺序线性排列，可含多组并联支路 */
export interface Rung {
  id: string;                // 稳定 id，AI Diff 与规则定位都用它
  /** 展示序号，从 0 开始；仅用于渲染，真实顺序由数组下标决定 */
  index: number;
  /** 梯级注释，如 "正转启动/自锁" */
  comment: string;
  /** 元件序列。渲染时从左到右；并联支路由 parallelGroup 表达（可多组） */
  elements: LadderElement[];
  /** 规则/AI 可禁用某梯级而不删除 */
  disabled?: boolean;
  /** 可选的梯级级互锁组（例如正反转两条梯级同属 "FWD_REV"） */
  interlockGroupId?: string;
}

/**
 * 梯形图元件。注意：元件只有「行为 + 地址 + 位置」三要素，
 * 不携带任何运行时值（运行时值在 SimState 里按 elementId / address 索引）。
 */
export interface LadderElement {
  id: string;
  kind: ElementKind;
  /** PLC 地址文本，如 "X0"/"Y0"/"T0"；INTERLOCK 元件为 undefined */
  address?: string;
  /** 位号：同一梯级内元素从左到右的位置序号，用于渲染与 Diff 稳定比较 */
  slot: number;
  /** 显示名（缺省从 variables 里按地址取 name 渲染） */
  label?: string;
  /**
   * 并联分组：同一梯级中 parallelGroup 相同的**连续**元件构成一组并联支路；
   * 每个元件即一条支路，数组顺序即支路自上而下的渲染顺序。
   * 一个梯级允许出现多组不同 id 的并联组（例如 X0∥M0 自锁、X1∥M1 互锁）。
   * undefined 表示串联主干。
   */
  parallelGroup?: string;
  /** TON 参数（仅 kind === 'TON' 时有效） */
  timer?: { presetMs: number; unit: 'ms' | 's' };
  /** 互锁标注（kind === 'INTERLOCK' 时填写，或给线圈加注互锁对象） */
  interlock?: {
    /** 互锁对象地址，如 Y1 */
    targetAddress: string;
    /** 说明文案，如 "与 Y1 互锁" */
    note: string;
  };
  /** 元件注释（悬浮/Inspector 展示） */
  comment?: string;
}
```

**为什么不设计成二维网表？**

行式梯级模型（一梯级 = 一串元件 + 多组并联支路）足以表达工业现场绝大多数梯形图写法（自锁、互锁、多条件并联、启保停、延时链），同时让「新增一行」「插入元件」「AI 生成第 N 梯级」这类操作变成数组操作，Diff 也可精确到 `rungId + slot`。**允许多组并联、但不允许嵌套并联**：嵌套会迫使渲染、Diff 与规则都升级为树形结构，成本远超本项目范围（明确写入 7.7 不做清单）。真正的二维网表不在本项目范围内。

数量上限（`constants/limits.ts`，锁定）：单梯级元件 ≤ 24；单梯级并联组 ≤ 12 组（组内支持支路内串联，嵌套并联不支持）；梯级 ≤ 64；变量 ≤ 200。上限存在的目的只是防止误操作把浏览器拖死，不再是「演示布局保护」。

## 4.4 Variable

```ts
// src/types/variable.ts

export interface Variable {
  id: string;                // uuid，变量表主键
  /** 规范化地址文本，项目内唯一（重复由规则 duplicateAddress 检出） */
  address: string;           // "X0" | "Y0" | "M10" | "T0"
  area: AddressArea;
  /** 区内序号，便于排序 */
  index: number;
  /** 名称，中文，如 "正转启动" */
  name: string;
  dataType: DataType;
  /** 设计态初值（BOOL: false，INT/REAL: 0，TIME: 0） */
  initialValue: VariableValue;
  /** TON 变量对应的预设时间（ms），仅 area === 'T' 且 dataType === 'TIME' */
  presetMs?: number;
  /** 注释 */
  comment?: string;
  /** 运行时来源标记（不持久化到项目 JSON，导出时剥离） */
  origin?: VariableOrigin;
  /** 是否被本地/远程强制（不持久化） */
  forced?: boolean;
  /** 强制值（不持久化） */
  forcedValue?: VariableValue;
  /** 是否在变量表监控（默认 true） */
  monitored: boolean;
}

/** 变量表的派生行（UI 用，project + simState + remoteState 合成） */
export interface VariableRowView extends Variable {
  /** 当前值（来自 SimState） */
  value: VariableValue;
  /** 上一次扫描的值，用于闪烁判断 */
  previousValue: VariableValue;
  /** 值刚变化（300ms 内） */
  flashing: boolean;
  /** 远程是否可写（权限 + 地址区规则） */
  remoteWritable: boolean;
  /** 最近一次远程操作描述，如 "手机远程 强制 ON" */
  remoteOpText?: string;
  /** 最近一次远程操作时间 */
  remoteOpAt?: string;
}
```

**默认地址范围**（`constants/addresses.ts`，锁定）：

| 区 | 范围 | 默认数据类型 | 可强制 | 说明 |
| --- | --- | --- | --- | --- |
| X | X0 ~ X17 | BOOL | 是（本地/远程） | 输入，仿真中由用户/远程按下 |
| Y | Y0 ~ Y17 | BOOL | 否 | 输出，由扫描写入 |
| M | M0 ~ M31 | BOOL | 是 | 内部继电器/自锁 |
| T | T0 ~ T15 | TIME | 否（可改预设） | 定时器当前值（ms） |

## 4.5 SimState / ScanResult

```ts
// src/types/sim.ts

export type SimStatus = 'idle' | 'running' | 'paused' | 'estopped';

/** 单个元件的运行时状态（渲染高亮用） */
export interface ElementRuntime {
  /** 触点/线圈是否「得电」（触点=通，线圈=ON） */
  energized: boolean;
  /** 是否处于闪烁诊断态（如双线圈冲突标红） */
  issue?: 'doubleCoil' | 'undefined' | 'dead';
}

/** TON 定时器运行时 */
export interface TimerRuntime {
  address: string;         // "T0"
  elementId: string;       // 关联元件
  presetMs: number;
  /** 已累计时间（ms，按模拟时钟累加，与真实时间解耦） */
  elapsedMs: number;
  /** 剩余时间（ms） */
  remainMs: number;
  /** 输出位（到达预设后为 true） */
  done: boolean;
  /** 输入条件当前是否成立（用于 UI 显示「计时中/未计时」） */
  timing: boolean;
}

/** I/O 快照：数组顺序对应地址序号，便于指示灯网格渲染 */
export interface IOSnapshot {
  inputs: boolean[];   // X0..X17，长度 18
  outputs: boolean[];  // Y0..Y17，长度 18
  internal: boolean[]; // M0..M31，长度 32
}

/**
 * 仿真状态：高频（每 tick 变化），单独一个 store 切片。
 * 不持久化，刷新后回到 idle。
 */
export interface SimState {
  status: SimStatus;
  /** 扫描计数（从 0 开始，每次完整扫描 +1） */
  scanCount: number;
  /** 最近一次扫描耗时（ms，真实计算耗时） */
  lastScanDurationMs: number;
  /** 当前扫描索引（= scanCount） */
  currentRungId: string | null;
  /** 当前正在执行的梯级（渲染高亮用；单步时指向下一条） */
  activeRungIds: string[];     // 通常 1 个；复位/停止为空
  /** 梯级通断结果 */
  rungStates: Record<string, boolean>;
  /** 元件运行时（key = elementId） */
  elementStates: Record<string, ElementRuntime>;
  /** 定时器（key = 地址，如 "T0"） */
  timers: Record<string, TimerRuntime>;
  /** I/O 快照 */
  io: IOSnapshot;
  /** 字区（INT/REAL 变量，key = 地址） */
  words: Record<string, number>;
  /** 被控对象动画状态 */
  plant: PlantState;
  /** 本次运行开始时间 */
  startedAt: string | null;
  /** 最近一次扫描时间 */
  lastScanAt: string | null;
  /** 急停锁存（true 时必须显式复位才能重新运行） */
  estopLatched: boolean;
  /** 仿真提示（如「已回退到模拟 PLC」） */
  notice?: string;
}

export interface PlantState {
  scene: 'motor' | 'conveyor' | 'trafficLight' | 'generic';
  /** 电机：0=停止 1=正转 -1=反转 */
  motorDirection: -1 | 0 | 1;
  /** 电机转速（0~1，用于动画速率） */
  motorSpeed: number;
  /** 传送带位移（px，累计后取模，驱动 CSS transform） */
  conveyorOffset: number;
  /** 传送带上工件数（0~3，视觉用） */
  conveyorItems: number;
  /** 交通灯：当前灯色 */
  trafficLight: 'red' | 'yellow' | 'green';
  /** 交通灯剩余秒（视觉倒计时） */
  trafficRemainMs: number;
}

/** 单次扫描结果：不可变，供「上一步追溯」与 AI 解释卡引用 */
export interface ScanResult {
  seq: number;                 // = scanCount
  startedAt: string;           // ISO
  durationMs: number;          // 计算耗时
  /** 扫描前的输入快照（X 区） */
  inputsBefore: boolean[];
  /** 扫描后的完整 I/O */
  ioAfter: IOSnapshot;
  /** 每梯级求值结果 */
  rungs: Array<{
    rungId: string;
    energized: boolean;
    elementEnergized: Record<string, boolean>; // elementId → 是否得电
  }>;
  /** 本周期定时器变化 */
  timerDeltas: Array<{
    address: string;
    elapsedMs: number;
    remainMs: number;
    done: boolean;
  }>;
  /** 有变化的变量（用于远程「变量表」增量推送） */
  changedVariables: Array<{ address: string; value: VariableValue }>;
}
```

**不变量**：

1. `simState.scanCount` 单调递增，只有 `reset` 归零。
2. `simState.io.outputs.length === 18`，`internal.length === 32`，长度不足时补 false，禁止 `undefined`。
3. `status === 'estopped'` 时所有 `outputs` 强制为 false，`timers` 全部冻结（`timing: false`）。
4. `SimState` 永不写入 `LadderProject`。

## 4.6 RuleIssue

```ts
// src/types/rules.ts
import type { LadderProject, Rung, LadderElement } from './project';
import type { AIDiff } from './ai';

export type IssueSeverity = 'error' | 'warning' | 'info';

export type RuleId =
  | 'double-coil'
  | 'missing-interlock'
  | 'undefined-address'
  | 'duplicate-address'
  | 'timer-not-reset'
  | 'type-mismatch'
  | 'dead-logic';

/** 规则执行上下文：只读快照，规则不得修改 */
export interface RuleContext {
  project: LadderProject;
  /** 由主流程预先建好的索引，避免每条规则重复遍历 */
  addressIndex: Map<string, LadderElement[]>;  // address → 使用该地址的元件
  rungByElementId: Map<string, Rung>;
  variableByAddress: Map<string, import('./variable').Variable>;
  now: string;
}

/** 修复补丁：本质是一个 AIDiff，复用同一套 Diff 预览与应用流程 */
export interface RuleFix {
  /** 修复说明，如「为 Y0 线圈补充 Y1 常闭触点」 */
  summary: string;
  /** 生成好的 diff（含 before/after 快照），直接送 DiffPreviewModal */
  diff: AIDiff;
  /** 是否可自动修复（false 时只给建议，按钮置灰） */
  autoFixable: boolean;
}

export interface RuleIssue {
  id: string;                 // `${ruleId}:${primaryTargetId}`
  ruleId: RuleId;
  severity: IssueSeverity;
  /** 一句话标题，如「Y0 双线圈冲突」 */
  title: string;
  /** 详细原因（中文，含地址与梯级号） */
  message: string;
  /** 定位信息 */
  location: {
    rungId?: string;
    rungIndex?: number;       // 展示用，1-based
    elementIds?: string[];
    addresses?: string[];
  };
  /** 修复建议文案（即使不可自动修复也给出） */
  suggestion?: string;
  fix?: RuleFix;
  /** 检测时间 */
  detectedAt: string;
}
```

## 4.7 AIDiff / ChatMessage / 卡片

```ts
// src/types/ai.ts
import type { LadderProject, Rung, LadderElement } from './project';
import type { Variable } from './variable';

export type DiffSource = 'ai' | 'rule-fix' | 'template' | 'import';

export type DiffOp =
  | { type: 'insert-rung'; rung: Rung; atIndex: number }
  | { type: 'update-rung'; rungId: string; before: Rung; after: Rung }
  | { type: 'delete-rung'; rungId: string; before: Rung }
  | { type: 'move-rung'; rungId: string; fromIndex: number; toIndex: number }
  | { type: 'add-variable'; variable: Variable }
  | { type: 'update-variable'; variableId: string; before: Variable; after: Variable }
  | { type: 'delete-variable'; variableId: string; before: Variable }
  | { type: 'update-settings'; before: Partial<import('./project').ProjectSettings>; after: Partial<import('./project').ProjectSettings> };

/**
 * AI/规则对项目的一次「待确认修改」。
 * 关键约束：AIDiff 必须是自包含的（含 before/after 全量对象），
 * 这样 Diff 预览、逐条勾选、撤销都不需要重新计算。
 */
export interface AIDiff {
  id: string;
  source: DiffSource;
  createdAt: string;
  /** 基于哪个项目版本生成（project.updatedAt），应用前校验，避免过期覆盖 */
  baseUpdatedAt: string;
  title: string;              // "为 Y0 补充互锁触点"
  summary: string;            // 1~2 句中文说明
  ops: DiffOp[];
  /** 统计，渲染用 */
  stats: { added: number; removed: number; changed: number };
  /** 生命周期：draft → previewing → applied / rejected */
  status: 'draft' | 'previewing' | 'applied' | 'rejected';
}
```

卡片联合类型：

```ts
// src/types/ai.ts

export type CardApplyState = 'idle' | 'previewing' | 'applied' | 'rejected';

export interface CardBase {
  id: string;
  cardType: 'code' | 'diagnosis' | 'predict' | 'sim-explain';
  createdAt: string;
  applyState: CardApplyState;
}

/** 代码卡：ST 代码 / 复制 / 转梯形图 / 应用 */
export interface CodeCard extends CardBase {
  cardType: 'code';
  language: 'st' | 'ladder-desc';
  /** ST 源码；ladder-desc 时为人类可读的梯级描述文本 */
  code: string;
  /** 生成好的 diff（若有），供「应用」按钮直接打开预览 */
  diff?: AIDiff;
  /** 是否可直接转梯形图（演示模式下由模板生成，真实模式下由模型产出） */
  convertible: boolean;
}

/** 诊断卡：级别 / 梯级 / 原因 / 修复建议 / 定位 / 一键修复 */
export interface DiagnosisCard extends CardBase {
  cardType: 'diagnosis';
  level: 'error' | 'warning' | 'info';
  rungIndex: number | null;
  title: string;             // "Y0 不亮：互锁触点未闭合"
  reason: string;            // 原因分析（中文，引用地址）
  suggestion: string;        // "在 Y0 梯级串联 Y1 常闭触点"
  /** 定位目标（点击后滚动并高亮） */
  target?: { rungId?: string; elementIds?: string[]; addresses?: string[] };
  /** 一键修复的 diff */
  diff?: AIDiff;
  /** 关联的规则 id（若来自规则引擎） */
  ruleId?: string;
}

/** 预测卡：建议下一梯级 / 变量声明 */
export interface PredictCard extends CardBase {
  cardType: 'predict';
  mode: 'next-rung' | 'declare-variable';
  /** 展示文案 */
  title: string;
  /** 建议新增的梯级（next-rung）或变量（declare-variable） */
  rungSuggestion?: Rung;
  variableSuggestion?: Variable;
  /** 理由 */
  rationale: string;
  /** 采纳后应用的 diff */
  diff: AIDiff;
}

/** 仿真解释卡：引用 X/Y/M/T 实时状态 */
export interface SimExplainCard extends CardBase {
  cardType: 'sim-explain';
  /** 引用的变量快照（发送时抓取，渲染时用实时值刷新） */
  refs: Array<{
    address: string;
    name: string;
    area: 'X' | 'Y' | 'M' | 'T';
    value: boolean | number;
    /** 该值是否与本结论相关（用于高亮） */
    key?: boolean;
  }>;
  /** 结论，如「Y0 不亮是因为 X2 常闭触点断开」 */
  conclusion: string;
}

export type AICard = CodeCard | DiagnosisCard | PredictCard | SimExplainCard;

/** 对话消息 */
export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  /** 纯文本正文（卡片消息也保留一句引导语） */
  content: string;
  createdAt: string;
  /** 生成该消息的 Provider：演示模式会显示「演示模式」徽标 */
  providerId?: 'demo' | 'openai-compatible' | 'rule-engine';
  /** 结构化卡片（0~n 张） */
  cards?: AICard[];
  /** 上下文引用（发送时的快照摘要） */
  contextRef?: AIContextRef;
  /** 生成失败时的降级说明 */
  degraded?: { reason: string; fallbackProviderId: string };
  /** 消息状态（流式时可显示 typing） */
  status: 'complete' | 'streaming' | 'error';
}

export interface AIContextRef {
  rungCount: number;
  variableCount: number;
  simStatus: 'idle' | 'running' | 'paused' | 'estopped';
  /** 当前选中梯级（可空） */
  focusRungId?: string | null;
  /** 被裁剪掉的梯级数（超预算时） */
  trimmedRungCount?: number;
}
```

## 4.8 远程模型

```ts
// src/types/remote.ts

export type RemoteRole = 'host' | 'client';        // host=电脑端(PLC)，client=手机端
export type RemoteTransportKind = 'mqtt' | 'webrtc' | 'broadcast' | 'local-demo';
export type RemotePermission = 'readonly' | 'control';

export type ConnectionStatus =
  | 'idle'          // 未开始
  | 'connecting'    // 正在连接
  | 'connected'     // 已连接
  | 'reconnecting'  // 断线重连中（指数退避）
  | 'degraded'      // 已降级到本地演示（无真实对端）
  | 'error';        // 配置错误（如 wss 地址非法）

export interface RemoteSession {
  /** 6 位数字配对码，如 "482913" */
  code: string;
  role: RemoteRole;
  transport: RemoteTransportKind;
  status: ConnectionStatus;
  /** 当前生效的权限：手机端默认 readonly，电脑端确认后升级为 control */
  permission: RemotePermission;
  /** 中继地址，默认 wss://broker.emqx.io:8084/mqtt */
  brokerUrl: string;
  /** 主题前缀，见 10.4 */
  topicRoot: string;
  /** 对端信息（心跳中携带） */
  peer?: {
    deviceLabel: string;   // "iPhone · Safari"
    joinedAt: string;
    lastHeartbeatAt: string;
    rttMs: number;
  };
  connectedAt: string | null;
  /** 重连次数（UI 展示） */
  reconnectAttempts: number;
  /** 降级原因 */
  degradedReason?: string;
  /** 是否已一次性授权（本次会话内有效，重连不失效，换配对码失效） */
  controlGranted: boolean;
}
```

```ts
// src/types/remote.ts

export type RemoteCommandType =
  | 'START'         // 启动
  | 'PAUSE'         // 暂停
  | 'STEP'          // 单步
  | 'RESET'         // 复位
  | 'ESTOP'         // 急停（最高优先级，可抢占）
  | 'FORCE_INPUT'   // 强制 X 输入
  | 'RELEASE_FORCE' // 解除强制
  | 'SET_SCENE';    // 切换示例场景（motor/conveyor/trafficLight）

export interface RemoteCommandPayload {
  START: Record<string, never>;
  PAUSE: Record<string, never>;
  STEP: Record<string, never>;
  RESET: Record<string, never>;
  ESTOP: { reason: string };
  FORCE_INPUT: { address: string; value: boolean };
  RELEASE_FORCE: { address: string };
  SET_SCENE: { scene: 'motor' | 'conveyor' | 'trafficLight' };
}

export interface RemoteCommand<T extends RemoteCommandType = RemoteCommandType> {
  /** 命令唯一 id，用于回执匹配与幂等去重 */
  id: string;
  /** 单调递增序号（同一发送端），用于丢弃过期/乱序命令 */
  seq: number;
  type: T;
  payload: RemoteCommandPayload[T];
  /** 优先级：ESTOP=100，其余=10，用于抢占与排序 */
  priority: number;
  issuedAt: string;
  /** 超时时间（ms），超过未回执则重试一次，再失败则提示 */
  timeoutMs: number;
  /** 发送方 */
  from: 'mobile' | 'desktop';
  /** 是否需要回执（全部需要，保留字段以便未来 fire-and-forget） */
  requiresAck: boolean;
}

export type AckResult = 'ok' | 'rejected' | 'timeout' | 'stale';

/** 回执 */
export interface RemoteAck {
  commandId: string;
  result: AckResult;
  /** 失败原因（如 "权限不足：只读会话"） */
  message?: string;
  ackedAt: string;
  /** 执行后的关键状态，便于发送端即时校正 */
  stateDigest?: { status: string; scanCount: number };
}

/** 操作日志（持久化，上限 200 条） */
export interface OperationLog {
  id: string;
  at: string;
  /** 操作者：本机 / 手机远程 / AI / 系统 */
  actor: 'local' | 'remote' | 'ai' | 'system';
  /** 操作类型，如 "FORCE_INPUT" / "ESTOP" / "APPLY_DIFF" / "CONNECT" */
  action: string;
  /** 中文可读描述，如 "手机远程 强制 X0 = ON" */
  detail: string;
  /** 关联命令 id（远程操作时） */
  commandId?: string;
  /** 关联会话 id（远程/盲盒训练时），审计追踪用 */
  sessionId?: string;
  /** 操作来源设备标签，如 "iPhone · Safari"（远程时必填） */
  deviceLabel?: string;
  /** 变更前值（可序列化的短值，如地址的旧值） */
  before?: string;
  /** 变更后值 */
  after?: string;
  /** 结果 */
  result: 'success' | 'failed' | 'rejected';
  resultDetail?: string;
}

/** 急停记录（持久化，上限 20 条） */
export interface EmergencyStopRecord {
  id: string;
  at: string;
  /** 触发来源：本地按钮 / 手机远程 / 规则（如双线圈自动保护，可选） */
  source: 'local' | 'remote';
  /** 触发命令 id（远程时） */
  commandId?: string;
  /** 触发时快照：哪些输出正在得电 */
  snapshot: {
    scanCount: number;
    activeOutputs: string[];   // ["Y0"]
    activeRungIds: string[];
  };
  /** 解除时间与操作者 */
  releasedAt: string | null;
  releasedBy: 'local' | 'remote' | null;
  /** 备注（远程急停 reason） */
  reason: string;
}
```

**远程消息信封**（协议层，见 10.5）：

```ts
export interface RemoteEnvelope<T = unknown> {
  v: 1;                          // 协议版本
  code: string;                  // 6 位配对码
  type: 'pair' | 'project' | 'vars' | 'run' | 'scan' | 'ai' | 'cmd' | 'ack' | 'log';
  /** 发送端标识 */
  from: RemoteRole;
  /** 单调序号（每 type 独立递增），用于丢弃乱序 */
  seq: number;
  /** ISO 时间戳 */
  ts: string;
  payload: T;
}
```

## 4.9 适配器相关类型

```ts
// src/types/adapter.ts

export type AdapterId = 'mock' | 'webserial' | 'modbus-gateway';

export type AdapterStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface AdapterCapabilities {
  /** 能否读取 X 输入 */
  readInputs: boolean;
  /** 能否写 Y 输出 */
  writeOutputs: boolean;
  /** 是否支持真实扫描计数回读 */
  scanCounter: boolean;
  /** 是否需要用户手势触发（Web Serial 的 requestPort 必须在点击中调用） */
  requiresUserGesture: boolean;
}

export interface AdapterState {
  id: AdapterId;
  status: AdapterStatus;
  /** 中文模式标签，顶栏直接显示："模拟 PLC" / "真实 PLC 网关（未连接）" */
  modeLabel: string;
  /** 错误/回退原因（中文），顶栏 hover 显示 */
  message?: string;
  capabilities: AdapterCapabilities;
  /** 最近一次 I/O 交换时间 */
  lastIoAt?: string;
}
```

## 4.10 localStorage 持久化与版本迁移

### Key 清单（锁定）

| Key | 内容 | 大小预算 | 写入时机 |
| --- | --- | --- | --- |
| `laddermind:project:v1` | `LadderProject` 全量 | < 200KB | 项目变更后 **600ms 防抖**；`beforeunload` 强制刷盘 |
| `laddermind:chat:v1` | `ChatMessage[]`（最近 50 条） | < 120KB | 消息完成/卡片状态变化后 1s 防抖 |
| `laddermind:logs:v1` | `OperationLog[]`（最近 200 条）+ `EmergencyStopRecord[]`（最近 20 条） | < 60KB | 追加即写（节流 500ms） |
| `laddermind:settings:v1` | 界面与连接设置：主题（仅白）、AI Provider 配置（`baseUrl/model/apiKey/proxyUrl/autoFromEnv`）、MQTT 中继地址（含自定义 wss 与自有服务器占位）、上次使用的传输通道、动画开关、X 输入操作模式（`momentary` 点动 / `hold` 保持） | < 8KB | 立即写 |
| `laddermind:session:v1` | 最近配对码、权限、`controlGranted` 标记（仅本机） | < 1KB | 立即写 |
| `laddermind:schema` | 纯数字字符串，如 `"1"` | 16B | 迁移完成后写 |

> 统一前缀 `laddermind:`。所有 key 集中定义在 `store/persistence.ts` 的 `STORAGE_KEYS` 常量里，禁止散落硬编码。

### 版本策略

1. **单版本号**：`LadderProject.schemaVersion` 是唯一版本真相。当前为 `1`。
2. **迁移链**：`migrations/index.ts` 维护 `MIGRATIONS: Record<number, (raw: any) => any>`，从 `raw.schemaVersion` 逐级 +1 迁移到当前版本，每步都是纯函数。
3. **迁移时机**：应用启动、`persistence.load()` 读到数据后立即迁移；导入 JSON 时同样走一遍。
4. **向前不兼容**：读到 `schemaVersion > CURRENT` 时**不迁移**，进入只读保护：显示「该项目由更高版本创建，已切换为只读，避免数据损坏」，并阻止保存（保留导出能力）。
5. **失败兜底**：迁移抛错时，把原始字符串备份到 `laddermind:project:backup:<timestamp>`（最多保留 2 份），然后加载默认示例项目，并用 Toast 告知「原数据已备份，可导出排查」。
6. **写保护**：`localStorage.setItem` 抛 `QuotaExceededError` 时，依次清理 `chat` → `logs` → 提示用户导出 JSON；绝不静默丢项目数据。
7. **隐私模式/禁用存储**：`storage.ts` 用 try/catch 探测可用性，不可用时进入「内存模式」，顶栏显示「未启用本地保存」，功能仍可用。
8. **非项目 key 的版本化**：`settings/chat/logs/session` 均以 `:v1` 后缀标识结构版本；读取时做结构校验，字段缺失用默认值补齐，整体不合法则备份后重建并记录 `STORAGE_REPAIR`。升级结构时新增 `:v2` key 并写一次性迁移，不原地猜测。

```ts
// src/store/migrations/index.ts（阶段 1 实现，此处为契约）
import type { LadderProject } from '../../types/project';

export const CURRENT_SCHEMA_VERSION = 1;

type Migration = (raw: Record<string, unknown>) => Record<string, unknown>;

export const MIGRATIONS: Record<number, Migration> = {
  // 阶段 1 只有基线：把任意历史数据补齐为 v1 结构
  1: (raw) => ({ ...raw, schemaVersion: 1 }),
  // 阶段 5 示例：新增 settings.animations 字段
  // 2: (raw) => ({ ...raw, schemaVersion: 2, settings: { ...raw.settings, animations: true } }),
};

export function migrateProject(raw: unknown): { project: LadderProject | null; migrated: boolean; error?: string } {
  // 1) 结构粗校验（kind/schemaVersion 存在）  2) 逐级迁移
  // 3) 最终用 validateProject() 深校验  4) 返回结果
  throw new Error('阶段 1 实现');
}
```

## 4.11 不变量与校验函数

| 编号 | 不变量 | 校验位置 |
| --- | --- | --- |
| I-01 | `rungs[i].index === i` | `applyDiff` 后统一重排 |
| I-02 | `elements[].id` 全局唯一 | `projectStore` 插入时生成 uuid |
| I-03 | `variables[].address` 唯一（重复由规则报警，不在写入时拦截） | `rules/duplicateAddress` |
| I-04 | 元件 `address` 必须在 `variables` 中存在，否则标 `undefined-address`（**不阻断编辑**，允许先画后定义） | `rules/undefinedAddress` |
| I-05 | `TON.presetMs` 范围 10ms ~ 3600000ms | `ElementInspector` 输入约束 |
| I-06 | 梯级数 ≤ 500，变量数 ≤ 512；单梯级元件 ≤ 64，并联组 ≤ 8，每组支路 ≤ 8 | `constants/limits.ts`，超出时禁用「新增」并 Toast |
| I-07 | `schemaVersion` 只增不减 | 迁移链 |
| I-08 | 聊天记录 ≤ 50 条、日志 ≤ 200 条、急停 ≤ 20 条，超出丢最旧 | `aiStore` / `logStore` 追加时裁剪 |
| I-09 | 同一 `parallelGroup` 的元件必须在 `elements` 中连续出现，且组内 ≥ 2 条支路 | `projectStore` 写入前规范化；`rules` 兜底报警 |
| I-10 | `slot` 在每个梯级内从 0 连续递增；任何插入/删除/移动后重排 | `applyDiff` 与 `projectStore` 统一重排 |

---

# 5. 界面架构：桌面四窗口与移动端五 Tab

## 5.1 断点与布局

三个断点（`useMediaQuery`）：

| 断点 | 布局 | 说明 |
| --- | --- | --- |
| `≥1366px` | 桌面四窗口 | 左梯形图 + 右上仿真 + 右下 AI + 底部通栏变量表；顶栏固定 |
| `900 ~ 1365px` | 紧凑桌面（三窗口） | 左侧梯形图 + 右侧「仿真 / Copilot」分段切换；底部变量表高度压缩到 180px |
| `<900px` | 移动端五 Tab | 顶部精简栏 + 单 Tab 内容区 + 底部 Tab 栏；一次只挂载一个 Tab |

### 桌面四窗口布局（ASCII）

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ TopBar（56px）：Logo·LadderMind AI │ 项目名▾ │ [模拟 PLC ▾] │ ●运行中 扫描 128 │ 已保存 │ ⋯ │
├───────────────────────────────────────────┬──────────────────────────────────┤
│                                           │ Panel: PLC 实时仿真              │
│ Panel: 梯形图编辑                          │ ┌──────────────────────────────┐ │
│ ┌ Toolbar ──────────────────────────────┐ │ │ ▶ ⏸ ⏭ ⟲  速度 [1×▾]         │ │
│ │ ＋梯级  元件调色板  删除  上移 下移   │ │ ├──────────────────────────────┤ │
│ ├───────────────────────────────────────┤ │ │ 扫描 #128 · 12ms · 当前梯级 2│ │
│ │ 0 ─| X0 |──| /X2 |────────( Y0 )──    │ │ │ X0 ● X1 ○ X2 ○ …             │ │
│ │ 1 ─| X1 |──| /X2 |────┬───( Y1 )──    │ │ │ Y0 ● Y1 ○ …                 │ │
│ │ 2 ─| Y0 |──[TON T0 3s]──( M0 )──     │ │ │ T0 2.4s / 3.0s 剩余 0.6s     │ │
│ │ …                                     │ │ │ ┌ 电机动画（正转/反转/停止）┐│ │
│ │                                       │ │ └──────────────────────────────┘│ │
│ └───────────────────────────────────────┘ │                                  │
├───────────────────────────────────────────┤ Panel: AI Copilot                │
│                                           │ [生成ST][转梯形图][逻辑检查]…    │
│                                           │ 已读取：4 个梯级 / 9 个变量 / 运行中│
│                                           │ ┌ 对话流 ──────────────────────┐ │
│                                           │ │ 用户：为什么 Y0 不亮？        │ │
│                                           │ │ AI：〔诊断卡〕...             │ │
│                                           │ └──────────────────────────────┘ │
│                                           │ [输入框…………………………] [发送]    │
├───────────────────────────────────────────┴──────────────────────────────────┤
│ Panel: 变量表（通栏，默认 260px，可拖拽 180~420px）                            │
│ [搜索] [区: 全部▾] [□仅强制] [＋变量]                    共 9 个 · 强制 1      │
│ 地址 │ 名称       │ 类型 │ 当前值 │ 来源      │ 强制/监控 │ 远程操作状态        │
│ X0   │ 正转启动   │ BOOL │ ON ●   │ X · 本机  │ 强制中    │ 手机远程 强制 ON   │
└──────────────────────────────────────────────────────────────────────────────┘
```

CSS Grid 契约：

```css
/* src/styles/layout.css */
.lm-desktop {
  display: grid;
  height: calc(100dvh - 56px);
  grid-template-columns: minmax(520px, 1.12fr) minmax(380px, 1fr);
  grid-template-rows: minmax(320px, 1fr) 260px; /* 变量表行高由 JS 变量 --vars-h 覆盖 */
  grid-template-areas:
    "ladder sim"
    "ladder copilot"
    "vars   vars";
  gap: var(--space-2);
  padding: var(--space-2);
  background: var(--color-bg);
}
.lm-desktop__ladder  { grid-area: ladder; min-height: 0; }
.lm-desktop__sim     { grid-area: sim;    min-height: 0; }
.lm-desktop__copilot { grid-area: copilot; min-height: 0; }
.lm-desktop__vars    { grid-area: vars;   min-height: 0; }
```

> 每个 `grid-area` 内部面板必须 `min-height: 0` + 内部滚动，禁止用页面级滚动条撑开布局（否则四窗口会互相挤动）。

### 移动端布局（ASCII）

```
┌──────────────────────────────┐
│ LadderMind AI   ⚙  ●运行中   │ 48px 精简顶栏
├──────────────────────────────┤
│                              │
│  当前 Tab 内容（唯一挂载）     │
│  scroll-y: auto              │
│                              │
├──────────────────────────────┤
│ 梯形图 仿真 Copilot 变量 远程 │ 56px + safe-area
└──────────────────────────────┘
```

- Tab 栏：5 个等宽项，图标 + 8px 文字，命中区 56×56；选中项主色文字 + 顶部 2px 指示条（不用渐变）。
- 安全区：`padding-bottom: env(safe-area-inset-bottom)`。
- 移动端顶栏保留：项目名（溢出省略）、运行态圆点、设置入口。PLC 模式与扫描计数在「仿真」Tab 内展示。
- 每个 Tab 内容独立滚动，`overflow-x: hidden`；任何宽于视口的表格/代码块放在 `overflow-x: auto` 的容器内。

## 5.2 桌面四窗口组件拆分

### 5.2.1 顶栏 TopBar

| 组件 | 职责 | props | 读取切片 | 触发 action |
| --- | --- | --- | --- | --- |
| `TopBar` | 全局状态与入口 | 无（容器组件） | `project.meta.name`、`ui.savedAt`、`sim.status/scanCount`、`adapter.state`、`remote.session` | `ui/openProjectMenu`、`ui/openTransportSettings` |
| `ProjectMenu` | 新建/重命名/导入/导出/示例 | `open: boolean` | `project.meta`、`templates` 列表 | `project/load`、`project/rename`、`project/export`、`project/import` |
| `PlcModeSelect`（TopBar 内联） | 显示并切换适配器 | `state: AdapterState` | `adapter` | `adapter/select` |
| `RunStatusPill`（TopBar 内联） | 运行态 + 扫描计数 + 保存态 | `status, scanCount, savedAt` | `sim`、`ui` | 无（纯展示） |

> TopBar **不订阅** `simStore` 的 `io/elementStates`，只订阅 `status` 与 `scanCount`（标量），因此每 tick 只做两次数字比较，不会带动整页渲染。

### 5.2.2 左窗口：梯形图编辑区

| 组件 | 职责 | props | 本地 state | 读取切片 | action |
| --- | --- | --- | --- | --- | --- |
| `LadderEditorPanel` | 面板外壳、工具栏 + 列表 + 检查器 | 无 | `isInspectorOpen` | `project.rungs`、`ui.selectedRungId/ElementId`、`sim.rungStates/activeRungIds`、`rules.issues` | — |
| `LadderToolbar` | 新增/删除/移动梯级、打开调色板、运行中禁用编辑 | `disabled: boolean` | `paletteOpen` | `ui.selectedRungId` | `project/addRung`、`project/deleteRung`、`project/moveRung` |
| `RungList` | 梯级列表容器、空态、滚动到定位目标 | `rungs, selectedRungId, activeRungIds` | 无 | — | `ui/selectRung` |
| `RungRow` | 单行：序号、注释、画布、行内操作 | `rung, index, selected, active, issues` | `hover` | — | `ui/selectRung`、`ui/focusElement` |
| `LadderCanvas` | 梯形图可视化：串联主干 + 并联支路 + 连接线 | `rung, elementStates, issues` | 无 | — | `ui/selectElement` |
| `ElementNode` | 单元件图形（NO/NC/COIL/SET/RESET/TON/INTERLOCK）+ 地址标签 + 得电态 | `element, energized, issue, selected` | 无 | — | `ui/selectElement`、`ui/openAddressPopover` |
| `ElementPalette` | 7 种元件插入（点击追加到选中梯级末尾） | `open, rungId` | `hoverKind` | — | `project/addElement` |
| `ElementInspector` | 选中元件的地址/名称/定时器/互锁组编辑 | `element, variables` | `draft`（受控输入草稿，Enter 提交） | `project.variables` | `project/updateElement`、`project/deleteElement` |
| `RungComment` | 行内注释编辑 | `rungId, comment` | `draft` | — | `project/updateRung` |

**状态边界原则**：编辑器唯一持有的本地 state 是「正在输入但未提交的草稿」（如 Inspector 的地址输入框、注释编辑）。所有**已提交**的结构数据都在 `projectStore`，因此 AI/规则/远程看到的是同一份梯级。

### 5.2.3 右上窗口：PLC 实时仿真区

| 组件 | 职责 | props | 读取切片 | action |
| --- | --- | --- | --- | --- |
| `SimulationPanel` | 面板外壳 + 错误横幅 + 急停横幅 | 无 | `sim.status`、`sim.estopLatched`、`adapter.state` | — |
| `SimToolbar` | 运行/暂停/单步/复位/速度 | `status, speed, disabled` | 同左 | `sim/start`、`sim/pause`、`sim/step`、`sim/reset`、`sim/setSpeed` |
| `ScanIndicator` | 扫描计数、周期耗时、当前梯级 | `scanCount, durationMs, rungIndex` | — | — |
| `IOIndicatorBoard` | X/Y/M 指示灯；X 灯支持两种操作：**点动**（按下 ON / 松开 OFF）与**保持**（点击切换） | `io, forced, inputMode` | — | `sim/pressInput`、`sim/releaseInput`、`sim/toggleInput` |
| `TimerMonitor` | TON 列表：预设/已计/剩余/进度条 | `timers` | — | `sim/updateTimerPreset`（仅停止态） |
| `PlantAnimation` | 按 `project.meta.scene` 选渲染器 | `plant, scene` | — | — |
| `plants/MotorPlant` 等 | 纯展示动画（CSS transform，不读 store） | `state` | 无 | — |
| `EstopBanner` | 急停锁存横幅 + 解除按钮（需二次确认） | `latched, lastRecord` | `log.estopRecords` | `sim/releaseEstop` |

> 动画组件必须是**纯展示**：只接收 `PlantState`，内部最多用 CSS transition，禁止自己 `setInterval` 推算状态。否则会与扫描周期脱节，出现「程序已停但动画还在转」的演示事故。

### 5.2.4 右下窗口：AI Copilot

| 组件 | 职责 | props | 本地 state | 读取切片 | action |
| --- | --- | --- | --- | --- | --- |
| `CopilotPanel` | 面板外壳、快捷指令、上下文条、消息流、输入框 | 无 | `draft` 输入文本 | `ai.messages`、`ai.pendingDiff`、`ai.provider` | `ai/send`、`ai/openDiff` |
| `QuickPromptBar` | 6 个胶囊：生成 ST / 转梯形图 / 逻辑检查 / Bug 诊断 / 预测下一梯级 / 远程控制建议 | `disabled` | 无 | — | `ai/send`（带 intent） |
| `ContextBar` | 「已读取：N 个梯级 / N 个变量 / 仿真运行中」 | `ref: AIContextRef` | 无 | — | — |
| `MessageList` | 滚动容器、自动滚底 | `messages` | `stickToBottom` | — | — |
| `MessageBubble` | 气泡 + Provider 徽标 + 卡片渲染分发 | `message` | 无 | — | — |
| `cards/*` | 4 类卡片 | `card` | 各卡片自己的展开态 | `sim`（仅 SimExplainCard 用实时值刷新） | `ai/applyCard`、`ui/focusAddress` |
| `DiffPreviewModal` | 并排/统一 Diff + 逐条勾选 + 应用/取消 | `diff` | `selectedOpIds` | — | `project/applyDiff`、`ai/rejectDiff` |
| `ChatComposer` | 输入框、Enter 发送、Shift+Enter 换行、字数限制 | `onSend, busy` | `text` | — | `ai/send` |

> **Copilot 不订阅扫描 tick**。它只订阅 `sim.status`（枚举），需要实时变量时调用 `simStore.getState()` 现取（例如生成仿真解释卡时）。这样扫描 10Hz 时对话流不重渲染，滚动不打嗝。

### 5.2.5 底部通栏：变量表

| 组件 | 职责 | props | 读取切片 | action |
| --- | --- | --- | --- | --- |
| `VariableTablePanel` | 面板外壳、拖拽改高、统计 | 无 | `project.variables`、`sim.io/words`、`ui.variableFilter` | — |
| `VariableToolbar` | 搜索、区筛选、仅显示强制、新增变量 | `filter, counts` | — | `ui/setVariableFilter`、`ui/openAddVariable` |
| `VariableTable` | 表格骨架、吸顶表头、容器内横滚 | `rows` | — | — |
| `VariableRow` | 单元格渲染、值闪烁、强制标记、远程状态 | `row` | — | `sim/toggleForce`、`sim/setForceValue`、`ui/focusAddress` |
| `ForceValuePopover` | 强制值输入（BOOL 开关 / INT 数字） | `address, current` | `draft` | `sim/setForceValue` |

变量表列（锁定顺序）：

| 列 | 宽度 | 内容 | 交互 |
| --- | --- | --- | --- |
| 地址 | 88px | `AddressTag`，按区着色（X 蓝 / Y 绿 / M 紫灰 / T 橙） | 点击 → 定位所有使用该地址的元件（联动三面板） |
| 名称 | 180px（移动 140px） | 中文名，缺省「未命名」 | 双击可编辑（阶段 2） |
| 类型 | 72px | BOOL / INT / REAL / TIME | 只读 |
| 当前值 | 88px | BOOL 显示 `ON/OFF` + 圆点；数值显示单位 | 变化时 `ValueFlash` 300ms 高亮 |
| 来源 | 112px | 区长标签 + `origin` 文案（本机/扫描/强制/手机远程/网关） | 只读 |
| 强制/监控 | 96px | 「强制中」徽标 / 「监控」开关 | X、M 可强制；Y、T 只读 |
| 远程操作状态 | 140px | 如「手机远程 强制 ON · 12:31:04」 | 悬停显示完整操作日志 |

## 5.3 移动端五 Tab

**定位**：手机端是**完整可编程终端 + 可选远程操作端**，不是只读镜像。梯形图 Tab 直接编辑本机 `LadderProject`（localStorage，与桌面同一模型、同一 store、同一套 action）；「远程控制」Tab 才是只读镜像 + 指令下发。两者互不混用：远程会话永远不改手机本机项目。

| Tab | 组件 | 复用 | 移动端差异 |
| --- | --- | --- | --- |
| 梯形图 | `MobileLadderTab` → `LadderEditorPanel` + `MobileRungEditor` + `MobileElementPicker` | 复用 `RungRow/LadderCanvas`、`projectStore` action | **可编辑**：每条梯级一张卡纵向排列；卡内为行式编辑器（元件行 + 地址输入 + 增删元件 + 上移/下移 + 并联组标记 + 增删梯级）。元件选择用底部抽屉（7 种），地址输入用等宽键盘友好的文本框；所有按钮/输入 ≥44px；表格/元件行超宽时容器内横向滚动，页面无横向溢出 |
| 仿真 | `MobileSimTab` → `SimulationPanel` | 复用全部仿真组件 | 工具栏按钮 44px；IO 面板 2 列网格；动画高度 180px；X0~X17 每个输入点支持「点动（按住 ON，松开 OFF）」与「保持（点一下切换）」两种方式，模式在 Tab 顶部切换并持久化到 `settings` |
| Copilot | `MobileCopilotTab` → `CopilotPanel` | 复用 | 快捷指令横向滚动条；输入框吸底（键盘弹起时 `position: sticky`） |
| 变量表 | `MobileVariableTab` → `VariableTablePanel` | 复用 `VariableTable` | 固定列宽合计 736px，容器内横向滚动 + 首列 sticky；行高 48px |
| 远程控制 | `RemotePanel` | 独立（仅移动端展示控制台） | 手机端为主角：配对码输入、连接状态、变量只读/可强制、指令区（含大号急停） |

移动端编辑的硬性要求：

1. **同一数据模型**：不新增移动端专用字段、不做「简化版梯级」；`Rung.elements/parallelGroup/slot` 与桌面完全一致。
2. **同一 store 与 action**：手机端编辑走 `project/addRung`、`project/addElement`、`project/updateElement`、`project/deleteElement`、`project/moveElement`、`project/updateRung` 等既有 action，禁止另写 reducer。
3. **触摸目标**：所有可点元素命中区 ≥44×44 CSS px；元件行内按钮间距 ≥8px，避免误触删除。
4. **无横向溢出**：`html, body { overflow-x: hidden }`；元件行用 `overflow-x: auto` 的容器，纵向不滚动、横向可滚动，滚动时页面不跟着位移。
5. **键盘与输入法**：地址输入 `inputMode="text"`、`autoCapitalize="characters"`、`enterKeyHint="done"`；输入法候选条弹出时不遮挡当前输入框。
6. **运行中保护**：`sim.status === 'running'` 时结构编辑按钮禁用（与桌面同规则），只允许改注释与查看。
7. **盲盒/训练模式**：若本机正在盲盒训练，移动端梯形图 Tab 仍可编辑，但结构编辑与桌面同规则处理（不计入故障判定，刷新恢复时按指纹归档，见盲盒文档 3.8）。

```ts
// src/store/uiStore.ts 片段
export type MobileTab = 'ladder' | 'sim' | 'copilot' | 'vars' | 'remote';
export interface UIState {
  breakpoint: 'desktop' | 'compact' | 'mobile';
  mobileTab: MobileTab;
  selectedRungId: string | null;
  selectedElementId: string | null;
  /** 跨面板定位目标：地址 → 三个面板同时高亮 */
  focusAddress: string | null;
  variableFilter: { keyword: string; area: 'ALL' | AddressArea; onlyForced: boolean };
  /** 移动端 X 输入操作方式：点动/保持 */
  mobileInputMode: 'momentary' | 'hold';
  openModal: null | 'project-menu' | 'transport-settings' | 'diff-preview' | 'confirm-estop' | 'add-variable';
  toast: Array<{ id: string; level: 'info' | 'success' | 'warning' | 'danger'; text: string }>;
  varsPanelHeight: number;   // 桌面底栏高度，持久化到 settings
  savedAt: string | null;    // 落盘时间，顶栏「已保存」用
}
```

## 5.4 状态所有权矩阵

| 状态 | 归属 | 理由 |
| --- | --- | --- |
| 梯级/元件/变量/项目元信息 | `projectStore` | 唯一真源，需持久化与 Diff |
| 仿真运行态/IO/定时器/当前梯级/动画 | `simStore` | 高频，10Hz 更新，独立切片避免污染项目 |
| 选中项/断点/Tab/筛选/弹窗/Toast | `uiStore` | 纯界面态，持久化仅 `varsPanelHeight` |
| 对话/卡片/Diff 待确认/Provider | `aiStore` | 跨面板（Copilot + 抽屉 + 弹窗）共享 |
| 会话/连接状态/权限/远程快照 | `remoteStore` | 远程面板 + 顶栏 + 变量表共用 |
| 日志/急停记录 | `logStore` | 多来源写入（本地/远程/AI） |
| 输入框草稿、hover、展开态 | 组件本地 `useState` | 不需要跨面板，不该进 store |
| 扫描循环的定时器句柄 | `useSimLoop` 的 ref | 非 UI 状态 |

## 5.5 四区实时联动数据流（核心）

### 联动 1：扫描 tick 广播

```
useSimLoop（唯一时钟）
   │ 每 tick（默认 100ms / 速度系数）
   ▼
simulator.step(project, prevSimState)  ── 纯函数 ──► ScanResult
   │
   ▼
simStore.dispatch({ type: 'tick', result })
   │
   ├─► LadderEditorPanel（订阅 rungStates/elementStates）
   │      → 当前梯级左侧蓝色指示条 + 得电线圈变绿 + 导线加粗
   ├─► SimulationPanel（订阅 io/timers/plant）
   │      → 扫描计数跳动、X/Y 灯、TON 进度、电机/传送带动画
   ├─► VariableTablePanel（订阅 io/words）
   │      → 当前值刷新 + 变化行 300ms 闪烁
   └─► remoteHost（非 React，直接订阅 simStore）
          → 按节流（500ms/1s）推送 vars / scan / run
```

关键点：**同一个 ScanResult 驱动四个区域**。任何一个面板显示的 `Y0` 都来自 `simState.io.outputs[0]`，不存在各自维护副本的可能。

### 联动 2：选中与定位

```
点击梯形图 Y0 线圈
  → ui/selectElement({rungId, elementId})
  → uiStore.selectedElementId
  → 变量表滚动到 Y0 行 + 行左侧 2px 主色标记 + 该行短暂底色 #2563EB@8%
点击变量表 X0 行
  → ui/focusAddress('X0')
  → 梯形图滚动到第一个使用 X0 的梯级并高亮该元件
  → 仿真区 X0 指示灯外圈脉冲 1 次
点击仿真区 X0 灯
  → sim/toggleInput('X0')（仅 X 区）
  → 运行时下一 tick 生效 → 梯形图相关梯级高亮 → 变量表 X0 行闪烁 → 手机端 vars 推送
```

`focusAddress` 是一个**一次性事件**：消费后由 `ui/clearFocus()` 清空，避免反复触发滚动（用 `focusRequestId` 递增，组件比对 id 决定是否滚动）。

### 联动 3：AI 上下文与结果回写

```
用户发送消息
  → contextBuilder.build(projectStore.getState(), simStore.getState(), uiStore.getState())
  → 得到 { 梯级摘要, 变量表摘要, 仿真快照, 选中梯级 }
  → ai/send（带 intent）
  → provider.respond() → 文本 + 卡片（含 AIDiff）
  → aiStore.appendMessage
  → 用户点「应用」→ ai/openDiff(diffId)
  → DiffPreviewModal（并排差异 + 逐条勾选）
  → 确认 → project/applyDiff(diff) → 项目变更 → 编辑器重渲染 + 规则重算 + 落盘
  → logStore 追加 "AI 应用修改：为 Y0 补充互锁触点"
```

**上下文条数字必须来自同一次快照**，不允许三个组件各自 `getState()` 拼装（会出现「4 个梯级 / 9 个变量 / 运行中」但实际已暂停的错位）。

### 联动 4：远程事件

```
MQTT cmd 到达（手机点「急停」）
  → remoteStore 收命令 → 权限校验 → 优先级比较
  → 转成与本地按钮相同 action：sim/estop({ source:'remote', commandId })
  → simStore 立刻进入 estopped（输出全 0，定时器冻结）
  → 四区同时反应：仿真区红横幅、编辑器去掉高亮、变量表输出行变灰、顶栏状态变红
  → logStore 写 OperationLog + EmergencyStopRecord
  → 发布 ack（ok）+ run/vars 快照给手机
```

## 5.6 共享 store 与订阅机制

### 5.6.1 极简 store（无第三方依赖）

```ts
// src/store/createStore.ts
export type Listener = () => void;

export interface Store<S, A> {
  getState(): S;
  dispatch(action: A): void;
  subscribe(listener: Listener): () => void;
}

export function createStore<S, A>(initial: S, reducer: (state: S, action: A) => S): Store<S, A> {
  let state = initial;
  const listeners = new Set<Listener>();

  return {
    getState: () => state,
    dispatch(action) {
      const next = reducer(state, action);
      if (next === state) return;          // reducer 必须返回同一引用表示「无变化」
      state = next;
      listeners.forEach((l) => l());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
```

### 5.6.2 选择器订阅 hook

```ts
// src/store/hooks.ts
import { useCallback, useRef, useSyncExternalStore } from 'react';
import type { Store } from './createStore';

export function useStoreSelector<S, A, T>(
  store: Store<S, A>,
  selector: (state: S) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const cache = useRef<{ state: S; value: T } | null>(null);

  const getSnapshot = useCallback(() => {
    const state = store.getState();
    const c = cache.current;
    if (c && c.state === state) return c.value;

    const next = selector(state);
    if (c && isEqual(c.value, next)) {
      cache.current = { state, value: c.value };   // 保持旧引用，避免无意义重渲染
      return c.value;
    }
    cache.current = { state, value: next };
    return next;
  }, [store, selector, isEqual]);

  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}

export function shallowEqualArray<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (!Object.is(a[i], b[i])) return false;
  return true;
}
```

**强制规范**：

1. `selector` 必须定义在组件外，或用 `useCallback` 包裹；禁止内联箭头函数（会导致快照函数每次重建）。
2. 返回数组/对象的选择器，必须传 `shallowEqualArray` / `shallowEqualObject`，否则每 tick 都会新建引用而重渲染。
3. 只取需要的字段：`(s) => s.status` 而不是 `(s) => s`。
4. 派生列表用 `useMemo` 在组件内计算，selector 只返回原始切片。

### 5.6.3 各面板订阅粒度（性能契约）

| 面板 | 订阅的切片 | 变更频率 | 重渲染范围 |
| --- | --- | --- | --- |
| `TopBar` | `sim.status`、`sim.scanCount`、`ui.savedAt`、`adapter.state.modeLabel` | 10Hz（标量） | 仅状态胶囊 |
| `LadderEditorPanel` | `project.rungs`（引用）、`ui.selectedRungId/ElementId`、`sim.rungStates`、`sim.activeRungIds` | 10Hz | 梯级行（Row 用 `React.memo`，只有状态变化的行重渲染） |
| `SimulationPanel` | `sim.io`、`sim.timers`、`sim.scanCount`、`sim.plant`、`sim.status` | 10Hz | 指示灯/动画/计数（纯展示，轻） |
| `CopilotPanel` | `ai.messages`、`ai.pendingDiff`、`ai.providerId`、`sim.status` | 低（用户操作时） | 消息列表；**不订 tick** |
| `VariableTablePanel` | `project.variables`、`sim.io`、`sim.words` | 10Hz | 表格行（`VariableRow` memo，值未变则跳过） |
| `remote/*` | `remoteStore`、`logStore` | 事件驱动 + 1Hz 心跳 | 状态条/日志列表 |

> `simStore` 每次 tick 产生新 state 对象，但 `sim.io` 引用是否变化由 reducer 决定：**只有实际变化时才替换 `io` 对象**（reducer 内做逐位比较）。这让 `useStoreSelector(s => s.io)` 在「没有任何 I/O 变化」的 tick 上不触发重渲染。

### 5.6.4 扫描循环钩子

```ts
// src/hooks/useSimLoop.ts（契约）
export function useSimLoop(): void {
  // 1) 订阅 simStore.status 与 project.settings.speed
  // 2) status === 'running' 时启动 requestAnimationFrame 循环
  // 3) 用累积时钟 accumulator 判定是否到达 tickInterval（避免 setInterval 漂移）
  // 4) 每次到点：const result = simulator.step(latestProject, simStore.getState())
  //    simStore.dispatch({ type: 'tick', result })
  // 5) 页面隐藏（document.visibilityState === 'hidden'）时暂停累积，恢复后最多补 1 帧，
  //    避免后台切回来瞬间连跑几十次扫描
  // 6) 单步（step）走同一条路径，只执行一次且不启动循环
}
```

> 循环必须**只有一个实例**（挂载在 `AppShell` 顶层）。禁止每个面板自己开 `setInterval` —— 这是「四个面板不联动」最常见的根因。

## 5.7 明确禁止的「假四窗口」做法

| 反模式 | 后果 | 本设计的约束 |
| --- | --- | --- |
| 四个面板各自维护一份 `useState` 梯级/变量副本 | 改一个不动另一个 | 全部读 `projectStore`，禁止 `useState` 存业务数据 |
| 每个面板自己 `setInterval` 跑仿真 | 计数不一致、高亮错位 | 仅 `useSimLoop` 一个时钟 |
| 变量表从 DOM 读值或从 ladder 回调拼接 | 值与逻辑不同源 | 变量值只来自 `simState.io/words` |
| AI 直接 `setRungs([...])` | 无 Diff、不可撤销 | AI 只产出 `AIDiff`，经 `project/applyDiff` |
| 远程面板直接改本地 state | 本地与远程状态分叉 | 远程命令转本地同名 action |
| 选中态放在各面板内 | 点变量表无法定位梯形图 | 选中/定位统一在 `uiStore` |
| 传 `store` 对象给子组件、子组件随意 `getState` | 无法追踪重渲染 | 只允许 `useStoreSelector` 或 action |

## 5.8 主题与样式系统

### 5.8.1 完整令牌

```css
/* src/styles/tokens.css */
:root {
  /* 色彩 */
  --color-bg: #FFFFFF;
  --color-surface: #F8FAFC;
  --color-surface-hover: #F1F5F9;
  --color-border: #E5E7EB;
  --color-border-strong: #CBD5E1;
  --color-text: #0F172A;
  --color-text-secondary: #475569;
  --color-text-muted: #94A3B8;
  --color-primary: #2563EB;
  --color-primary-hover: #1D4ED8;
  --color-primary-soft: rgba(37, 99, 235, 0.08);
  --color-success: #16A34A;
  --color-success-soft: rgba(22, 163, 74, 0.10);
  --color-warning: #F59E0B;
  --color-warning-soft: rgba(245, 158, 11, 0.12);
  --color-danger: #DC2626;
  --color-danger-soft: rgba(220, 38, 38, 0.08);

  /* 形状 */
  --radius-sm: 8px;
  --radius: 12px;
  --radius-full: 999px;

  /* 间距（8px 体系，4px 仅用于微调） */
  --space-1: 4px; --space-2: 8px; --space-3: 16px;
  --space-4: 24px; --space-5: 32px; --space-6: 40px;

  /* 阴影（轻） */
  --shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.06);
  --shadow-md: 0 4px 12px rgba(15, 23, 42, 0.08);
  --shadow-panel: 0 1px 3px rgba(15, 23, 42, 0.05), 0 0 0 1px var(--color-border);

  /* 字体 */
  --font-ui: -apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif;
  --font-mono: "JetBrains Mono", "SFMono-Regular", Consolas, monospace;
  --text-xs: 12px; --text-sm: 13px; --text-base: 14px; --text-lg: 16px;
  --text-xl: 20px; --text-2xl: 24px;

  /* 尺寸 */
  --topbar-h: 56px;
  --tabbar-h: 56px;
  --touch-min: 44px;
}
```

### 5.8.2 组件样式规则

- 面板：`background: var(--color-bg)`，`border: 1px solid var(--color-border)`，`border-radius: var(--radius)`，`box-shadow: 0 1px 2px rgba(15,23,42,.04)`。
- 面板标题栏：高 40px，左侧标题 14px/600，右侧工具区 gap 8px，底边框 1px。
- 按钮：主按钮 `#2563EB` 白字；次按钮白底 `#E5E7EB` 边；危险按钮 `#DC2626` 白字（仅急停/删除）；幽灵按钮透明底。全部圆角 8px（按钮比面板小一档），高度 32px（桌面）/ 44px（移动）。
- 输入框：高 32/44px，边框 `#E5E7EB`，聚焦时 2px `#2563EB` 外环（`box-shadow: 0 0 0 3px var(--color-primary-soft)`）。
- 表格：表头 `#F8FAFC` 背景、`#0F172A` 600 字重、粘顶；行分隔 1px `#E5E7EB`；hover `#F8FAFC`；无斑马纹（避免视觉噪音）。
- 禁止：`linear-gradient` 大面积使用、`backdrop-filter`、彩色阴影、旋转/缩放动效（除电机转子与加载三点）。

### 5.8.3 梯形图配色

| 元素 | 常态 | 得电 | 异常 |
| --- | --- | --- | --- |
| 导线 | `#94A3B8` 1.5px | `#16A34A` 2px | — |
| 常开/常闭触点 | `#0F172A` 深色符号 | 符号旁绿点 + 绿描边 | 未定义地址显示 `#DC2626` 虚线框 |
| 线圈 | `#0F172A` 圆圈 | 圆内填充 `#16A34A`，文字白 | 双线圈时外圈 `#DC2626` |
| 定时器 | `#2563EB` 方块 | 进度条填充 + 剩余时间文字 | 预设非法 `#F59E0B` |
| 互锁标识 | `#64748B` 虚线 + 锁图标 | — | 缺互锁时规则卡提示（不直接改图） |
| 当前梯级 | 左侧 3px `#2563EB` 指示条 + `#2563EB@4%` 背景 | — | — |

## 5.9 响应式与可访问性

- 触摸目标：按钮/开关/表格操作 44×44；表格整行可点（行高 ≥48）；Tab 项 56×56；移动端梯形图元件行内按钮 44×44。
- 焦点：`:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }`，禁止 `outline: none`。
- 键盘：空格切换运行/暂停（输入框聚焦时不拦截）、`F8` 单步、`Esc` 关闭弹窗、`Ctrl/Cmd+S` 立即保存并 Toast。
- 键盘导航（C-19）：`↑/↓` 切换梯级、`←/→` 切换元件、`Enter` 打开检查器、`Delete` 删除元件（运行中禁用并 `aria-disabled`）；`RungList` 使用 roving tabindex，整个列表只占一个 Tab 位。
- 焦点管理：弹窗/抽屉打开时焦点进入首个可操作元素，关闭后归还触发元素；禁止键盘陷阱；顶部提供「跳到主内容」skip link。
- 语义：变量表用 `<table>`；指示灯用 `role="img"` + `aria-label="X0 正转启动 已接通"`；急停按钮 `aria-label="急停：立即停止所有输出"`；状态变化用 `aria-live="polite"`，扫描计数不播报。
- 对比度：正文 `#0F172A` on `#FFFFFF` ≈ 17:1；次级文字 `#475569` ≈ 7.4:1；禁用态不低于 3:1。
- 移动端无横向溢出：`html, body { overflow-x: hidden; }`，所有 flex 子项加 `min-width: 0`，长文本 `overflow-wrap: anywhere`；梯形图元件行与变量表只在自身容器内横向滚动。
- 输入优先（C-20）：扫描 tick 与渲染不得让输入框失焦、掉字或延迟 > 100ms；移动端键盘弹起时当前输入元素保持可见。

---

# 6. 梯形图编辑器设计

## 6.1 渲染模型：从数据到图形

一个 `Rung` 渲染为**一行梯形图**，横向从左到右：左母线 → 元件序列 → 右母线。元件序列的排布规则：

1. `parallelGroup === undefined` 的元件在**主干**上依次串联。
2. `parallelGroup` 相同的**连续**元件构成**一组**并联支路：每个元件是一条支路，数组顺序即自上而下的支路顺序；整组在它出现的位置与主干并联，组结束后继续接主干。
3. **一个梯级允许出现多组并联**（不同 `parallelGroup` id 各自成组），例如 `(X0∥M0) → NC X2 → (X1∥M1) → COIL Y0`。不允许并联组嵌套（7.7）。
4. `INTERLOCK` 元件不参与导电逻辑，只渲染为虚线框 + 锁图标，挂在所属梯级右侧（或在两个线圈之间画互锁虚线）。
5. 上限：单梯级元件 ≤ 24、并联组 ≤ 12、梯级 ≤ 64（支持支路内串联，嵌套并联不支持）。超出时禁用新增并提示「单梯级元件已达上限」。上限只防误操作，不作为表达力限制。

几何参数（`ladder.css` 变量，锁定）：

```css
.lm-ladder {
  --element-w: 88px;      /* 单元件宽 */
  --element-h: 40px;      /* 元件高 */
  --element-gap: 16px;    /* 元件水平间距 */
  --rung-pad-y: 12px;     /* 上下留白 */
  --rung-min-h: 64px;     /* 无并联时的行高 */
  --branch-offset: 28px;  /* 并联支路相对主干的垂直偏移 */
  --wire: 1.5px;
  --wire-active: 2px;
}
```

渲染结构（DOM + 一层 SVG 连线）：

```html
<div class="lm-rung" data-active="true" data-selected="false">
  <div class="lm-rung__index">2</div>
  <div class="lm-rung__canvas" style="--element-count: 5">
    <svg class="lm-rung__wires"><!-- 主干 + 并联支路的连接线 --></svg>
    <div class="lm-rung__elements">
      <button class="lm-el lm-el--no" data-address="X0">…</button>
      <button class="lm-el lm-el--nc" data-address="X2">…</button>
      <span class="lm-el lm-el--interlock">…</span>
      <button class="lm-el lm-el--coil lm-el--energized" data-address="Y0">…</button>
    </div>
  </div>
  <div class="lm-rung__meta"><!-- 注释 / 操作按钮 --></div>
</div>
```

**为什么不用 Canvas / SVG 全量绘制？**

- 本项目的梯形图规模可控（≤500 梯级、单梯级 ≤64 元件），DOM 足够；超过 200 个元件可见时按梯级窗口化渲染（只挂载视口附近梯级）；
- DOM 天然支持点击、键盘聚焦、`aria-label`、文本选中，移动端可点击性最好；
- 高亮/闪烁只需切 class，不需要重绘；
- 连线用一层 `position: absolute` 的 SVG，路径由元件坐标计算（`x = pad + i * (w + gap) + w/2`）；每个 `parallelGroup` 独立计算上下分叉与汇合折线，多组并联互不影响。

## 6.2 编辑交互

| 操作 | 桌面 | 移动端 | 说明 |
| --- | --- | --- | --- |
| 选中梯级 | 点击梯级空白处 | 点击卡片头部 | 写入 `ui.selectedRungId` |
| 选中元件 | 点击元件 | 点击元件 | 写入 `ui.selectedElementId`，同时打开 Inspector（移动端为底部抽屉） |
| 新增梯级 | 工具栏「＋ 梯级」或末行按钮 | 卡片列表底部按钮 | 追加空梯级，自动选中并聚焦注释 |
| 删除梯级 | 行内「⋯ → 删除」+ 二次确认 | 卡片菜单 | 至少保留 1 个梯级 |
| 上移/下移 | 行内 ↑↓ 按钮 | 卡片菜单 | 移动后重排 `index`，选中态跟随 |
| 插入元件 | 调色板点击 → 追加到选中梯级末尾 | 底部抽屉 | 7 种：NO/NC/COIL/SET/RESET/TON/INTERLOCK |
| 调整元件顺序 | 元件选中后 ←→ 按钮（或 Inspector 里的位置序号） | 同 | 阶段 2 不做拖拽；拖拽作为阶段 5 可选增强，不进入验收 |
| 加入/移出并联组 | 选中元件 → Inspector「与上一元件并联」/「取消并联」；或工具栏「并联」按钮 | 元件行内「并联」按钮 + 底部抽屉 | 分配新的 `parallelGroup` id；组内自动 ≥2 条支路，只剩 1 条时自动解散该组 |
| 编辑地址 | 点击元件上的地址标签 → 弹出地址选择/输入 | 同 | 输入支持 `X0` `Y12` `M3` `T0`；非法格式即时红框提示，不提交 |
| 编辑定时器预设 | Inspector 中数字输入 + 单位（ms/s） | 同 | 10ms ~ 3600000ms；快捷档 0.5s/1s/3s/5s/10s |
| 编辑互锁 | Inspector 中选择「互锁对象地址」下拉 | 同 | 写入 `element.interlock`；同时在梯级上渲染虚线 |
| 删除元件 | 元件选中后 Delete 键 / Inspector 删除 | 同 | 元件数归零时保留空梯级 |
| 运行中编辑 | **禁止结构编辑**（增删改元件/梯级/并联） | 同 | 运行中按钮置灰 + Tooltip「请先暂停或停止」；仅允许改注释与查看 |

撤销：阶段 2 实现**单步撤销**（`uiStore.undoStack`，保存最近 20 次 project 快照），AI 应用与规则修复也入栈。快捷键 `Ctrl/Cmd+Z`。不做重做（明确写入不做清单，避免复杂度）。

## 6.3 元件图形规范

| 元件 | 图形 | 地址位置 | 交互 |
| --- | --- | --- | --- |
| NO 常开 | `─\| \|─` 两条竖线 | 图形下方居中 12px | 点击选中；得电时竖线加粗变绿 |
| NC 常闭 | `─\|/\|─` 带斜线 | 同上 | 同上 |
| COIL 线圈 | `─( )─` 圆圈 | 圆圈内或下方 | 得电填充绿色 |
| SET 置位 | `─(S)─` | 圆圈内 `S` | 得电填充 |
| RESET 复位 | `─(R)─` | 圆圈内 `R` | 得电填充 |
| TON | 矩形块 `TON` + 地址 + 预设 | 块内第一行地址，第二行预设 | 块底进度条；剩余时间在仿真区显示 |
| INTERLOCK | 虚线圆角框 + 锁图标 + 「互锁 Y1」 | 框内 | 点击选中，可跳到互锁对象 |

接线：元件上方 20px 处画横向主干线；并联组按 `--branch-offset` 上下错开，两端画折线回到主干；线圈右侧接右母线（`x = 容器右边缘 - 16px`）。

**运行时高亮**：`simState.rungStates[rungId] === true` 时，整行导线与得电元件切绿色；`simState.activeRungIds.includes(rungId)` 时显示左侧指示条。当前梯级自动滚动到可视区（仅在「跟随」开关开启时，避免用户手动浏览被强行拉回）。

## 6.4 与 AI / 规则的接口

- 编辑器**不知道** AI 的存在。它只渲染 `project.rungs` 与 `simState`。
- AI 生成的「下一梯级」进入 `PredictCard`，采纳后走 `AIDiff`（`insert-rung`），编辑器收到新的 `project.rungs` 后自然渲染，并自动滚动到新梯级 + 300ms 高亮。
- 规则问题的定位：`DiagnosticsPanel` 点「定位」→ `ui/focusRung({ rungId, elementIds })` → 编辑器滚动 + 元件外圈 2px 橙色（warning）或红色（error）持续 1.2s。
- 所有对项目的写入必须经过 `projectStore` 的 action，且这些 action 统一在 reducer 内做「结构合法性」校验（`index` 重排、`slot` 重排、id 唯一）。

## 6.5 AI 结果应用的 Diff 流程（与第 8 章共享）

```
AIDiff（draft）
  → 用户点「应用」或「预览修改」
  → DiffPreviewModal 打开（status: previewing）
  → 校验 diff.baseUpdatedAt === project.meta.updatedAt
       ├─ 不一致 → 显示警告「项目在生成后已被修改」，仅提供「重新生成」/「逐条查看」（禁止一键应用）
       └─ 一致 → 渲染 DiffOp 列表
  → 用户可逐条勾选（默认全选）
  → 点「确认应用」→ project/applyDiff（仅应用勾选项，重新计算 stats）
  → 成功：diff.status = 'applied'，Toast「已应用 2 处修改」，logStore 记录
  → 失败（校验不通过）：Toast 说明原因，diff 保持 previewing 供用户调整
```

Diff 渲染规则：

| 操作 | 展示 |
| --- | --- |
| `insert-rung` | 绿色左边框 + 「新增梯级 3」标题 + 新梯级完整渲染（灰底） |
| `update-rung` | 旧梯级（删除线红底）与新梯级（绿色）上下对照，元件级高亮差异位置 |
| `delete-rung` | 红色左边框 + 删除线 + 「删除梯级 4」 |
| `move-rung` | 「梯级 2 → 位置 4」单行说明 |
| `add-variable` | 变量行绿色 + 地址/名称/类型 |
| `update-variable` | 字段级对照（旧值删除线、新值绿底） |
| `update-settings` | 键值对照 |

## 6.6 移动端行式编辑器（与桌面同源）

移动端不复制一套编辑器逻辑，而是把桌面「行式编辑」的交互降维成**卡片 + 行**：

```
┌ 梯级 0 ─────────────────────── ⋯ ┐
│ [NO  X0      ] [∥] [删除]        │   ← 元件行：类型徽标 + 地址输入 + 并联/删除
│ [NO  M0      ] [∥] [删除]        │   ← 同一 parallelGroup：左侧显示并联竖线
│ [NC  X2      ]     [删除]        │
│ [COIL Y0     ]     [删除]        │
│ [＋ 元件]  [＋ 并联支路]          │
└──────────────────────────────────┘
[＋ 新增梯级]
```

| 要求 | 实现口径 |
| --- | --- |
| 元件选择 | `MobileElementPicker` 底部抽屉，7 个大按钮（≥48px），点选后追加到当前梯级末尾并聚焦地址输入 |
| 地址输入 | 每行一个等宽输入框，`inputMode` 适配字母数字，失焦或 Enter 提交；非法地址红框 + 行内错误文案，不写入 store |
| 并联 | 行内「并联」按钮把该元件加入/移出相邻并联组；同组元件左侧画 2px 主色竖线 + 组标签（`并联 1`），不依赖颜色单独传达 |
| 增删梯级 | 卡片底部「＋ 新增梯级」；卡片菜单「删除梯级」需二次确认，至少保留 1 条 |
| 排序 | 行内 `↑/↓` 移动元件，卡片菜单移动梯级；重排后 `slot/index` 立即刷新 |
| 运行中 | 全部结构操作禁用，保留滚动、选中、查看；提示与桌面一致 |
| 性能 | 单梯级 ≤64 元件时仍直接渲染，不做虚拟化；≥200 梯级时按视口窗口化挂载卡片 |

> 移动端与桌面共用 `LadderProject`、`projectStore` 与全部 action；任何一端保存后，另一端通过 localStorage 的 `storage` 事件（同浏览器多标签）刷新，不做第二套同步协议。

---

# 7. 仿真引擎设计

## 7.1 扫描周期四阶段

每个 tick 执行一次完整扫描，严格四阶段（与真实 PLC 对齐）：

```
① 读输入（Read Inputs）
   把「用户按下的 X」与「强制值」写入输入映像 inputImage（本扫描内冻结）
② 执行逻辑（Execute Logic）
   按 rungs 顺序逐行求值：触点读取「本扫描开始时的映像」，
   线圈 / SET / RESET / TON 只写「本扫描输出映像」，不回写读映像
③ 扫描末刷新输出映像（Refresh Output Image）
   本扫描输出映像整体提交为 Y 区；SET/RESET 的 M 区锁存同批提交；
   TON 当前值 → T 区；推导被控对象 PlantState
④ 扫描计数（Housekeeping）
   scanCount++；计算耗时；生成 ScanResult 与 changedVariables
```

扫描语义（阶段 2 实现口径，锁定）：

1. **线圈写入输出映像，NC 触点读取的是上一扫描末的输出映像**（Y / M 双缓冲）。
   **同一扫描内同时按下 X0 与 X1 时**：两条正反转梯级的互锁触点 `NC Y1` / `NC Y0` 都读到上一扫描的 0，
   于是 `Y0`、`Y1` 会**同时亮一个扫描周期**，下一扫描互锁生效后立即断开。
   这是刻意保留的教学点（真实 PLC 输出映像刷新时序缺陷的最小复现），不是 bug——用「单步」可逐扫描观察。
2. TON 是功能块指令：输入条件为它之前的主干导电状态；`done` 位在指令执行时**即时**更新，
   因此同一扫描内后续梯级的 `NO T0` 能立即读到完成位（交通灯模板依赖该行为）。
   X / Y / M 触点则始终使用扫描开始时的冻结映像。
3. 同一扫描内多个线圈写同一地址：后写覆盖先写（与真实 PLC 一致），同时规则引擎报 `double-coil`。
4. 暂停（`paused`）与急停（`estopped`）时不推进定时器；复位（`sim/reset`）清空全部定时器、X/Y/M 与扫描计数。
5. 扫描计数每次完整扫描 +1；UI 的「扫描头（当前执行梯级）」按 `(scanCount - 1) % 梯级数` 轮转，
   仅用于指示扫描位置。一帧内可批量推进多次扫描，界面渲染按 ~30fps 节流。

```ts
// src/engine/scanCycle.ts（阶段 2 实现）
export interface ScanOptions {
  stepMs?: number;          // 模拟时间步长，默认 100ms（与墙钟解耦）
  inputs?: boolean[];       // 适配器读到的输入映像（可选）
  forced?: Record<string, boolean>;
}

export function scanOnce(project: LadderProject, prev: SimState, options?: ScanOptions): ScanResult;

// src/engine/index.ts：把 ScanResult 合并成新的 SimState，供 simStore 直接 dispatch
export function stepSimState(project: LadderProject, state: SimState, options?: ScanOptions): SimState;
```

## 7.2 元件求值语义

```ts
// src/engine/evaluateElement.ts（契约）
export type ElementResult = { energized: boolean; writes?: WriteOp[] };

export function evaluateRung(
  rung: Rung,
  memory: Memory,
  project: LadderProject,
  prev: SimState,
): { rungId: string; energized: boolean; elementEnergized: Record<string, boolean> } {
  // 主线导电标志
  let mainLine = true;
  // 并联支路状态：groupId → 或结果
  const branch: Record<string, boolean> = {};

  for (const el of rung.elements) {
    const bit = readBit(memory, el.address);   // 地址非法 → false，并标记 issue
    switch (el.kind) {
      case 'NO':  setResult(el, bit);                        break;
      case 'NC':  setResult(el, !bit);                        break;
      case 'COIL': / 'SET' / 'RESET': 见下;                    break;
      case 'TON':  见 7.2.3;                                  break;
      case 'INTERLOCK': setResult(el, false); /* 不参与导电 */  break;
    }
  }

  // 串联 = AND，并联组 = OR 后再 AND 进主线
  // 线圈得电条件 = 该元件之前的主线导电状态
}
```

### 7.2.1 触点与并联

- 主干导电标志 `mainLine` 初始为 `true`。
- `NO`：`energized = bit`；`NC`：`energized = !bit`。
- 并联组：同一 `parallelGroup` 的元件先各自求值，组结果 `groupOK = OR(各元件)`，然后 `mainLine = mainLine && groupOK`；组内元件的 `energized` 仍按自身触点状态渲染（视觉上能看到哪条支路通）。
- 非并联元件：`mainLine = mainLine && energized`。

### 7.2.2 线圈 / 置位 / 复位

- `COIL`：得电条件 = 元件之前的主线状态（不含自身）。得电写 `true`，失电写 `false`。
- `SET`：得电时写 `true`；失电时不写（保持）。
- `RESET`：得电时写 `false`；失电时不写。
- **同一扫描内后写覆盖先写**：双线圈时排在后面的线圈生效（与真实 PLC 行为一致），同时规则引擎必须报 `double-coil` 错误。UI 上两个线圈都渲染，但后者的外圈标红虚线，提示「本梯级覆盖前者」。
- 线圈写目标必须是 Y 或 M；写 X 视为 `type-mismatch`（规则报错，引擎忽略写入）。写 T 视为非法地址。

### 7.2.3 TON 定时器

```ts
// src/engine/timers.ts（契约）
export interface TimerMemory {
  presetMs: number;
  elapsedMs: number;
  done: boolean;
  lastInput: boolean;
}

/**
 * TON（接通延时）：输入为 true 时累加，达到预设后 done = true；
 * 输入为 false 时立即清零（非保持型）。
 * 累加步长使用模拟时间 SIM_STEP_MS（默认 100ms），与真实时间解耦，
 * 保证"速度 ×5"时定时器在墙钟上也是 5 倍速，演示可控且可复现。
 */
export function stepTon(t: TimerMemory, input: boolean, stepMs: number): TimerMemory {
  if (!input) return { ...t, elapsedMs: 0, done: false, lastInput: false };
  const elapsed = Math.min(t.presetMs, t.elapsedMs + stepMs);
  return { ...t, elapsedMs: elapsed, done: elapsed >= t.presetMs, lastInput: true };
}
```

TON 语义细节（锁定）：

1. TON 的**输入条件**是它之前的串联导电状态（`mainLine`），不是某个地址。
2. TON 的**输出位**写入其 `address`（必须是 T 区，如 `T0`）。其它元件可用 `NO T0` 引用。
3. TON 不改变主线导电（它不阻断，与真实梯形图一致：定时器是"功能块"，其输出位另行引用）。
4. `elapsedMs` 只在输入为 true 时累加；输入断开立即清零（TON，非 TONR）。
5. 复位（`sim/reset`）清空全部定时器。
6. 暂停时**不推进**定时器（`status !== 'running'` 时定时器冻结，UI 显示「已暂停」）。

## 7.3 存储区模型

```ts
// src/engine/memory.ts（契约）
export interface Memory {
  /** X0..X17 */
  inputs: boolean[];
  /** Y0..Y17 */
  outputs: boolean[];
  /** M0..M31 */
  internal: boolean[];
  /** T0..T15 → 当前计时值（ms）；T 的输出位由 done 决定 */
  timers: Record<string, TimerMemory>;
  /** 字区：MW0.. 以及 INT/REAL 变量 */
  words: Record<string, number>;
  /** 本次扫描内被强制覆盖的地址 */
  forced: Record<string, VariableValue>;
}

export function readBit(mem: Memory, address?: string): boolean;   // 非法地址返回 false 并记录 issue
export function writeBit(mem: Memory, address: string, value: boolean): boolean; // 返回是否写入成功
```

- 地址解析统一走 `utils/address.ts`：`parseAddress('X12') → { area:'X', index:12, text:'X12' }`；非法输入返回 `null`。
- 强制值（`forced`）在阶段 ① 覆盖输入映像；**Y 不可强制**（真实 PLC 的输出也不能被 HMI 直接改），Y 只能由扫描写。
- `M` 可强制（用于演示"强制中间继电器"），但规则会在变量表标注「强制中」黄标。

## 7.4 运行控制与速度

| 控制 | 语义 | 状态迁移 |
| --- | --- | --- |
| 启动 `START` | 开始扫描循环；若 `estopLatched` 为 true，先拒绝并提示「请先解除急停」 | `idle/paused → running` |
| 暂停 `PAUSE` | 停止扫描，保留所有内存、定时器、动画（动画静止） | `running → paused` |
| 单步 `STEP` | 执行**一次**扫描，保持在 `paused`；若处于 `idle`，先进入 `paused` 再执行一次 | `paused/idle → paused` |
| 复位 `RESET` | 全清：X 全部 false、清除所有强制、Y/M false、定时器清零、扫描计数 0、动画归位、解除急停锁存 | `任意 → idle` |
| 急停 `ESTOP` | 输出立即全 0、定时器冻结、锁存 `estopLatched=true`、记录 `EmergencyStopRecord` | `running/paused → estopped` |
| 解除急停 `RELEASE_ESTOP` | 仅清除锁存，不自动运行；二次确认后执行 | `estopped → idle` |

速度档位（`useSimLoop` + `simStore`，阶段 2 锁定为 1× / 2× / 5× / 10×）：

| 档位 | 扫描间隔（墙钟） | 模拟时间步长 | 3s 定时器实际耗时 | 用途 |
| --- | --- | --- | --- | --- |
| 1× | 100ms | 100ms | 3.0s | 默认演示，可逐扫描观察 |
| 2× | 50ms | 100ms | 1.5s | 快速验证 |
| 5× | 20ms | 100ms | 0.6s | 展示"程序跑得很快" |
| 10× | 10ms | 100ms | 0.3s | 压力演示（渲染按 30fps 节流合并渲染） |

> 模拟步长恒为 100ms，只改墙钟间隔。这样定时器行为在任何速度下**逻辑完全一致**，只是播放快慢不同，便于截图与复现。
> 高倍速下一帧内会批量推进多次扫描（`sim/advance` 的 `scans` 参数），扫描计数与定时器按模拟时间精确推进，但 React 只按 ~30fps 重渲染，避免 100fps 渲染拖死界面。

## 7.5 被控对象动画（轻量、纯 CSS）

`plantModels.derivePlant(scene, io, timers)` 输出 `PlantState`，动画组件只消费它：

| 场景 | 映射规则 | 视觉 |
| --- | --- | --- |
| `motor`（默认） | `Y0=true → 正转(1)`；`Y1=true → 反转(-1)`；都为 false → 停止；`motorSpeed = 1` | 圆形转子 + 方向箭头（CSS `animation: spin` 正/反向）；正转绿、反转蓝、停止灰；T0 进度显示在下方 |
| `conveyor` | `Y0=true → 传送带运行`；每 tick `conveyorOffset += 6px` 取模；`Y1` 控制工件计数 | 条纹皮带位移（`background-position`）+ 2~3 个方块工件 |
| `trafficLight` | `M0/M1/M2` 或 `Y0/Y1/Y2` 三灯；由定时器序列驱动 | 三灯竖排，当前灯亮 + 其它灰；下方倒计时文字 |
| `generic` | 直接展示 Y0~Y7 的输出灯与对应名称 | 简洁灯板 |

动画约束：只用 `transform` / `opacity` / `background-position`，不用 JS 逐帧计算 DOM；`settings.animations === false` 时全部降级为静态颜色。

## 7.6 引擎与 UI 的边界

- `engine` 是**纯 TS**，不 import React / store / DOM。输入 `(project, prevSimState, now)`，输出 `ScanResult`。
- `simStore` 的 reducer 把 `ScanResult` 合并成新的 `SimState`（合并逻辑在 `simStore`，不在 engine，便于单测）。
- `useSimLoop` 只负责"何时调用"，不参与"如何计算"。
- 引擎内部维护 `Memory`，但通过 `SimState` 暴露快照；**禁止** UI 直接读 `Memory`。
- 确定性：同一 `project` + 同一输入序列 → 同一 `ScanResult` 序列（不依赖 `Date.now()` 做逻辑判断，只用于 `startedAt` 展示）。

## 7.7 不做（明确排除）

- 不支持分支嵌套（并联中再并联）；**支持同一梯级内多组并联**（见 4.3/6.1）。
- 不支持功能块（定时器仅 TON）。
- 不支持 MPS/MRD/MPP 栈指令、不支持上升沿/下降沿触点（P/N）。
- 不做真实 PLC 的微秒级扫描精度，扫描耗时仅作展示。
- 不做断电保持区（M 全部为非保持）。

---

# 8. AI Copilot 设计

## 8.1 交互结构

```
┌ Panel 标题：AI Copilot                    [演示模式 ▾] [清空] ┐
├ 快捷指令胶囊（横向可滚动）                                     │
│ [生成 ST 代码] [转梯形图] [逻辑检查] [Bug 诊断] [预测下一梯级] [远程控制建议] │
├ 上下文状态条                                                   │
│ 已读取：4 个梯级 / 9 个变量 / 仿真运行中 · 聚焦梯级 2           │
├ 消息流（自动滚底，用户上滑则暂停跟随，右下出现「回到底部 ↓」）    │
│  ┌ 用户气泡（右对齐，主色浅底）                                 │
│  └ 助手气泡（左对齐，白底）+ 结构化卡片 + 操作按钮               │
│   [演示模式] 徽标（仅演示 Provider）                           │
├ 输入框（多行，最高 4 行）                          [发送 ⏎]    │
└────────────────────────────────────────────────────────────────┘
```

- 快捷指令：点击等于发送一条预置 prompt（intent 明确，不走自由文本解析），6 个胶囊与需求一一对应。发送后胶囊区不禁用，但同一条消息生成中显示「生成中…」并阻止重复发送（`aiStore.busy`）。
- 上下文状态条：始终显示，数字来自**发送时快照**；鼠标悬浮显示明细（读了哪些梯级、变量、仿真状态）。
- 消息上限 50 条（超出丢最旧），「清空对话」只清 `aiStore`，不动项目。
- 输入限制：单条 ≤ 800 字；超出禁用发送并计数提示。

## 8.2 上下文采集（`contextBuilder`）

```ts
// src/ai/contextBuilder.ts（契约）
export interface AIContextPayload {
  /** 人类可读的项目摘要（给模型的主输入） */
  projectDigest: string;
  /** 机器可用的结构化快照（用于卡片解析与本地规则交叉验证） */
  projectJson: Pick<LadderProject, 'meta' | 'settings' | 'variables' | 'rungs'>;
  /** 仿真快照（仅运行/暂停时包含） */
  simSnapshot?: {
    status: SimStatus;
    scanCount: number;
    inputs: Record<string, boolean>;
    outputs: Record<string, boolean>;
    activeRungs: number[];
    timers: Array<{ address: string; remainingMs: number }>;
  };
  /** 用户在界面上的聚焦对象 */
  focus?: { rungId?: string | null; elementId?: string | null; address?: string | null };
  /** 裁剪说明 */
  trimmed?: { rungCount: number; variableCount: number };
}

export function buildContext(input: {
  project: LadderProject;
  sim: SimState;
  ui: UIState;
  intent: AIIntent;
}): { payload: AIContextPayload; ref: AIContextRef; digestText: string };
```

序列化规则（锁定）：

1. 每个梯级序列化为一行：`L{index+1} [注释] : NO X0 → NC X2 → COIL Y0`（并联写成 `X1 ∥ M0`）。
2. 变量表序列化为紧凑表：`X0 正转启动 BOOL=false; Y0 正转输出 BOOL=true; T0 延时 TIME=3000ms`。
3. 仿真快照只保留 X/Y/M/T 的**当前值**与活跃梯级，不传历史。
4. **Token 预算**：`digestText` 上限约 6000 字符（≈3000 tokens）。超限时按优先级裁剪：先裁未选中且无问题的梯级（保留首尾各 5 行 + 选中行 ±2 行），再裁 `monitored=false` 的变量；裁剪后必须在上下文状态条显示「已裁剪 N 个梯级」。
5. 不发送：localStorage 内容、AI Key、配对码、日志、用户本机信息。

## 8.3 卡片协议

模型必须输出如下 JSON（`cardParser` 只认这一种结构，其它一律降级为纯文本）：

```json
{
  "reply": "一句中文引导语",
  "cards": [
    {
      "cardType": "diagnosis",
      "level": "warning",
      "rungIndex": 1,
      "title": "Y0 不亮：X2 常闭触点处于断开状态",
      "reason": "当前 X2 = true，常闭触点因此断开，Y0 梯级不导通。",
      "suggestion": "先复位 X2，或在 Y0 梯级前增加 X2 的旁路。",
      "target": { "rungId": "r1", "addresses": ["X2", "Y0"] },
      "fixKind": "add-parallel-contact",
      "fixPayload": { "rungId": "r1", "beforeElementId": "e3", "address": "X2" }
    }
  ]
}
```

约束：

| 项 | 规则 |
| --- | --- |
| `cards` 数量 | 0~3 张；超过 3 张只保留前 3 |
| `cardType` | 必须是 `code` / `diagnosis` / `predict` / `sim-explain` 之一 |
| `fixKind` | 只有白名单动作能生成 `AIDiff`：`add-parallel-contact`、`insert-rung`、`append-element`、`add-variable`、`update-timer-preset`、`replace-rung` |
| 解析失败 | 整条消息降级为纯文本（保留 `reply`，若无则显示原文），并附一行小字「本次未生成结构化卡片」 |
| 幻觉防护 | `fixPayload` 里出现的 `rungId/elementId/address` 必须在当前项目中存在，否则丢弃该修复（卡片仍展示诊断，但「一键修复」置灰并提示「建议基于过期上下文，请重新生成」） |
| 安全 | 卡片里的任何内容都按纯文本渲染（禁止 `dangerouslySetInnerHTML`），代码卡用 `<pre><code>` |

**为什么用「结构化卡片 + 本地 diffBuilder」而不是让模型直接输出完整 JSON 项目？**

1. 模型输出整份项目容易丢字段、改 id，导致不可控；
2. 白名单补丁动作可被本地校验、可被 Diff 逐条勾选、可被规则二次检查；
3. 演示模式（无模型）也能用同一套协议，用规则/模板直接产出补丁，两条路径产出一致。

## 8.4 演示模式剧本（内置 3 组示例对话）

`ai/demoScripts.ts` 内置 3 组**完整对话**，进入 Copilot 面板时以「示例问题」胶囊展示（点击即回放）。回放不是打字机式的死文本：助手回复会**基于当前项目实时计算**关键数字（如扫描计数、Y0 实际值），保证「演示像真的」。

### 剧本 1：为什么 Y0 不亮？（诊断）

| 轮次 | 内容 |
| --- | --- |
| 用户 | 为什么 Y0 不亮？ |
| 助手文本 | 我读取了当前 4 个梯级和 9 个变量。Y0 不亮的原因在梯级 1：X2（停止）当前为 ON，Y0 梯级中的 X2 常闭触点因此断开。 |
| 卡片 | `sim-explain`：引用 X0=OFF、X2=ON、Y0=OFF、T0=0ms（因 Y0 失电已复位）；结论「X2 常闭断开导致 Y0 失电」 |
| 卡片 | `diagnosis`：warning，梯级 1，原因同上，建议「复位 X2 后重新启动；若需急停自锁请增加 M0 自锁支路」，带「定位」按钮（无自动修复，因为属于操作态而非程序缺陷） |

### 剧本 2：转 ST 并检查互锁（代码 + 诊断）

| 轮次 | 内容 |
| --- | --- |
| 用户 | 把当前梯形图转成 ST 并检查互锁 |
| 助手文本 | 已把 4 个梯级转换为 ST，并检查到 1 处互锁风险。 |
| 卡片 | `code`（language=st）：`Y0 := (X0 OR Y0) AND NOT X2 AND NOT Y1;` 等 4 行，操作「复制 / 转梯形图 / 应用（Diff）」 |
| 卡片 | `diagnosis`：warning，梯级 2，「Y1 支路仅用 X2 停止，未串联 Y0 常闭」，建议补互锁，`fixKind: add-parallel-contact` 的反向操作（串联），带「一键修复」→ `AIDiff` |

### 剧本 3：生成传送带延时停止并插入（预测 + 代码）

| 轮次 | 内容 |
| --- | --- |
| 用户 | 生成传送带延时停止程序并插入左窗口 |
| 助手文本 | 已生成 2 个梯级（启动自锁 + 延时停止），并声明新的定时器 T2（5s，T0/T1 已被现有梯级占用）。应用后编辑器会滚动到新梯级。 |
| 卡片 | `code`（st）：两段 ST |
| 卡片 | `predict`（next-rung）：新梯级「Y0 启动自锁」与「TON T1 5s → 复位 Y0」，含「采纳并插入」→ `AIDiff(insert-rung ×2 + add-variable T1)` |

> 3 组剧本覆盖了 4 类卡片中的全部类型（code / diagnosis / predict / sim-explain），且都走 Diff 预览。

## 8.5 AI Provider 注册表

```ts
// src/ai/provider.ts
import type { AICard } from '../types/ai';
import type { AIContextPayload } from './contextBuilder';

export type AIIntent =
  | 'chat' | 'gen-st' | 'to-ladder' | 'lint' | 'diagnose' | 'predict' | 'remote-advice';

export interface AIRequest {
  intent: AIIntent;
  /** 用户原始输入（快捷指令时为预置文案） */
  text: string;
  context: AIContextPayload;
  /** 会话历史（最多最近 8 条，已裁剪为纯文本） */
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  signal?: AbortSignal;
}

export interface AIResponse {
  /** 一句引导语 */
  reply: string;
  cards: AICard[];
  /** 原始文本（调试/降级展示） */
  raw?: string;
  /** 实际产出方（用于 UI 徽标与降级提示） */
  providerId: 'demo' | 'openai-compatible';
  /** 耗时 */
  latencyMs: number;
  /** 是否发生降级 */
  degraded?: { reason: string; from: string };
}

export interface AIProvider {
  id: 'demo' | 'openai-compatible';
  label: string;             // "演示模式" / "OpenAI 兼容接口"
  /** 是否需要配置（Key/BaseURL/Model） */
  requiresConfig: boolean;
  /** 是否可用（演示模式恒为 true） */
  isAvailable(config: AIProviderConfig): boolean;
  /** 生成回复；必须自行处理超时（默认 20s） */
  respond(req: AIRequest, config: AIProviderConfig): Promise<AIResponse>;
}

export interface AIProviderConfig {
  baseUrl: string;          // 默认 https://api.openai.com/v1
  model: string;            // 默认 gpt-4o-mini（可改）
  apiKey: string;           // 运行时输入；仅存 localStorage，不写入项目/导出/日志
  /** 同源代理 endpoint（可选）。填写后请求发往 `${proxyUrl}`，由自有服务器反代上游，前端不带 Key */
  proxyUrl?: string;
  temperature: number;      // 默认 0.2
  timeoutMs: number;        // 默认 20000
  /** 由 keyResolver 计算，UI 只展示，不允许用户直接改 */
  keySource?: 'runtime' | 'build' | 'none';
}

/** Key 解析结果：优先级 运行时输入 > 构建内置 > 演示模式 */
export interface ResolvedAICredentials {
  apiKey: string;
  baseUrl: string;
  model: string;
  proxyUrl?: string;
  source: 'runtime' | 'build' | 'none';
  /** 当 source==='build' 时为 true，UI 必须常驻风险提示 */
  exposedInBundle: boolean;
}

export interface AIProviderRegistry {
  register(provider: AIProvider): void;
  list(): AIProvider[];
  get(id: string): AIProvider | undefined;
  /** 解析出本次真正使用的 provider：按 keyResolver 结果直连/走代理，否则回退 demo */
  resolve(config: AIProviderConfig, preferredId: string): { provider: AIProvider; fallbackReason?: string };
}
```

实现要点：

| Provider | 实现要点 |
| --- | --- |
| `demoProvider` | ① 按 `intent` + 关键词匹配 `demoScripts`；② 无匹配时用**规则引擎 + ST 生成器**现场构造回复（保证任何输入都有合理中文回答）；③ 永远返回结构化卡片；④ 延迟 300~700ms 模拟思考（可用 `AbortSignal` 中断） |
| `openAICompatibleProvider` | ① `POST {baseUrl}/chat/completions`，`Authorization: Bearer <key>`；② system prompt 要求「只输出 8.3 的 JSON」；③ 超时 20s、失败重试 1 次；④ 解析失败 → 把 `raw` 作为纯文本回复并标记 `degraded`；⑤ 任何异常（401/429/网络/CORS）都抛出结构化错误，由上层回退到 demo，不弹错误框 |

**Key 来源与安全边界（锁定）**：

`keyResolver.resolve()` 按固定优先级返回凭据，Provider 只消费解析结果，不自行读环境变量或 localStorage：

```
1. 运行时输入（设置页填写的 apiKey）                     → source='runtime'
2. 构建时内置（VITE_AI_API_KEY / VITE_AI_BASE_URL / VITE_AI_MODEL） → source='build'
3. 两者都无                                             → source='none'，强制演示模式
```

规则：

1. **默认 Provider 始终是演示模式**。即使构建时内置了 Key，也不自动切换到真实接口；用户必须在 Copilot 下拉里主动选择 `openai-compatible`。
2. 运行时输入优先：用户在设置页填 Key 后覆盖构建内置值；清空运行时 Key 时回落到构建内置（而不是直接掉到演示模式），界面显示当前来源徽标「本机填写 / 构建内置 / 演示」。
3. **构建时内置 Key 会被访问者看到**：纯前端没有秘密。`VITE_AI_API_KEY` 会被打进 JS bundle，任何人打开 DevTools 都能提取并滥用。因此：
   - 构建内置 Key 仅用于**自有服务器上的内部演示/教学环境**；
   - 设置页与 Copilot 在 `source==='build'` 时必须常驻一行警示：「当前使用构建内置 Key，访问者可在浏览器中看到，请勿用于公开站点」；
   - 公开部署必须改用运行时输入，或改用 `proxyUrl` 指向自有服务器反代（推荐），前端不携带任何 Key。
4. **同源代理**：`VITE_AI_PROXY_URL` 或设置页 `proxyUrl` 非空时，请求路径为 `POST {proxyUrl}`，请求体与 OpenAI 兼容格式一致，前端**不发送** `Authorization`；由部署者自行在 Nginx/函数服务里注入真实 Key。本项目只约定契约，不提供后端实现，缺省时直连上游。
5. 任何 Key 都不得写入项目 JSON、聊天记录、导出文件、MQTT 消息或 Service Worker 缓存；`logStore` 只记录「已配置/来源」，不记录 Key 值。

**自动降级规则（锁定）**：

```
用户选择 openai-compatible 但
  ├─ resolve 后 source==='none' → 直接使用 demo，提示"未配置 Key，已切换演示模式"
  ├─ baseUrl 非法/为空          → demo + 顶栏 Toast（不阻塞）
  ├─ proxyUrl 非法（非 http(s) 或跨源） → demo + 提示"代理地址无效"
  ├─ 请求超时（>20s）        → demo + 该条消息标注"接口超时，演示模式接管"
  ├─ HTTP 4xx/5xx           → demo + 记录原因（不展示堆栈）
  └─ 返回无法解析            → 保留文本 + 标记"未生成结构化卡片"
```

演示模式在所有场景必须可用，且**离线可用**（无任何网络请求）。Provider 切换在 Copilot 标题栏右侧下拉，切换后立即生效并写入 `laddermind:settings:v1`；切换动作写 `OperationLog(action='PROVIDER_SWITCH')`（只记 providerId 与 keySource）。

## 8.6 Diff 预览与应用的完整流程

见 6.5 的通用流程，这里补充 AI 特有规则：

1. **生成即构造 Diff**：模型只给补丁动作，`diffBuilder` 读取当前项目快照，构造 `AIDiff`（含 `before/after` 全量对象）。生成时不改项目。
2. **预览入口**：卡片上的「应用」/「一键修复」/「采纳」全部指向同一动作 `ai/openDiff(diffId)`，打开 `DiffPreviewModal`。
3. **逐条勾选**：默认全选；取消勾选的操作不进入最终 diff；`stats` 实时重算。
4. **过期保护**：`diff.baseUpdatedAt !== project.meta.updatedAt` 时，禁止应用，只允许「重新生成」（把当前上下文重发一次）或「查看差异」。
5. **应用**：`project/applyDiff` 内按 ops 顺序执行 → 校验不变量（I-01~I-06）→ 一次性替换 `rungs/variables` → `updatedAt` 更新 → 入撤销栈 → 触发规则重算 → 落盘。
6. **撤销**：应用后 10s 内 Toast 提供「撤销」，调用 `project/undo`（等价于恢复快照）。
7. **审计**：`logStore` 记录 `actor='ai'`、`action='APPLY_DIFF'`、`detail=diff.title`。

## 8.7 预置演示提问（锁定）

Copilot 空态展示三张「示例提问」卡片，点击直接发送：

| # | 提问原文 | 期望产出 | 验收点 |
| --- | --- | --- | --- |
| 1 | 把当前梯形图转成 ST 并检查互锁 | `code` 卡（4 行 ST）+ `diagnosis` 卡（互锁缺失，warning，可一键修复） | 代码可复制；修复走 Diff 预览；应用后规则问题消失 |
| 2 | 为什么 Y0 不亮？ | `sim-explain` 卡（引用 X0/X2/Y0/T0 实时值）+ `diagnosis` 卡（含「定位」） | 定位能滚动并高亮梯级 1 |
| 3 | 生成传送带延时停止程序并插入左窗口 | `code` 卡 + `predict` 卡（2 个新梯级 + T1 变量） | 采纳后左窗口出现新梯级并滚动定位；T1 出现在变量表 |

---

# 9. 规则引擎设计

## 9.1 规则接口与注册表

```ts
// src/rules/types.ts
import type { RuleContext, RuleIssue } from '../types/rules';

export interface Rule {
  id: RuleId;
  /** 中文名，UI 展示 */
  name: string;
  /** 默认级别 */
  severity: IssueSeverity;
  /** 规则说明（用于「关于检查项」抽屉） */
  description: string;
  /** 纯函数：输入只读上下文，输出问题列表（0~n 条） */
  run(ctx: RuleContext): RuleIssue[];
}

// src/rules/registry.ts
export interface RuleRegistry {
  register(rule: Rule): void;
  /** 按注册顺序执行全部规则，内部已建索引 */
  runAll(project: LadderProject): RuleIssue[];
  list(): Rule[];
}

export function createRuleRegistry(): RuleRegistry { /* Map<RuleId, Rule>，重复 id 覆盖并 console.warn */ }
```

**注册表约束**：

- 新增规则 = 在 `rules/index.ts` 里 `register(xxxRule)` 一行，**不得修改 `runAll` 主流程**。
- 规则执行顺序固定为注册顺序（结果排序：error → warning → info，同级别按 `rungIndex` 升序）。
- 单条规则抛错不能影响其它规则：`runAll` 内 `try/catch` 包裹，捕获后记录 `console.warn` 并跳过（不产生 issue，避免噪音）。
- 规则**只读** `RuleContext`，禁止修改项目（TypeScript 用 `Readonly` 深度类型约束关键路径）。
- 触发时机：项目变更后 300ms 防抖；进入 Copilot「逻辑检查」时立即执行；阶段 2 起每次 `applyDiff` 后强制执行。

## 9.2 内置 7 条规则

| # | ruleId | 名称 | 级别 | 触发条件（算法） | 定位 | 修复动作 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `double-coil` | 双线圈冲突 | error | 同一 `address`（Y 或 M）被 ≥2 个 `COIL/SET/RESET` 写入 | 所有涉及的 `elementId` 与梯级 | 不可自动修复（语义歧义），只给建议：合并梯级或改用 SET/RESET |
| 2 | `missing-interlock` | 正反转缺互锁 | error | 存在两个 `COIL` 分别写 Y_a、Y_b（同 `interlockGroupId` 或场景为 motor），且任一梯级中不含对对方地址的 `NC` 触点 | 两个线圈所在梯级 | 为缺互锁的梯级**串联**对方 `NC` 触点（`add-series-contact`） |
| 3 | `undefined-address` | 未定义地址 | warning | 元件的 `address` 不在 `variables` 中 | 元件 | 自动在变量表新增该变量（按地址推断默认名/类型），或改地址 |
| 4 | `duplicate-address` | 重复地址 | error | `variables` 中同一 `address` 出现 >1 次 | 变量行 | 自动删除后出现的那一条（保留首个），并提示 |
| 5 | `timer-not-reset` | 定时器未复位 | warning | `TON` 的输出位被 `NO` 引用驱动某个 `COIL`，但全项目**没有任何** `TON/COIL` 的输入路径包含其复位条件（即定时器输入恒为 true 的路径） | 定时器元件 + 引用它的梯级 | 在定时器所在梯级串联复位条件（如 `NC M1`），或改为瞬时逻辑；不可确定时只给建议 |
| 6 | `type-mismatch` | 类型不匹配 | error | ① 线圈写 X 区；② `BOOL` 地址被用于数值比较/定时器预设；③ 定时器地址区不是 T | 元件 | 改地址或改类型；提供「改为 M 区」快捷修复 |
| 7 | `dead-logic` | 死逻辑 | warning | ① 梯级中存在 `NO A` 与 `NC A` 同时串联（恒 false）；② 线圈前无任何触点且恒 false 的梯级；③ 某个 M 只写不读（孤立变量，info） | 梯级/变量 | 删除该梯级或删除恒假支路；孤立变量建议删除（逐条勾选） |

### 9.2.1 关键判定细节

**双线圈**：按地址聚合写入元件；`SET` 与 `COIL` 混用也计入冲突（真实 PLC 同样危险）。`SET`+`RESET` 成对出现**不**视为双线圈（这是合法的置位复位对），判定时把 `SET/RESET` 配对抵消后再统计 `COIL`。

**缺互锁**：判定顺序
1. 找出所有「输出线圈」地址集合 `outs`；
2. 对每个 `Y_a`，找出其梯级中的所有串联触点地址集合 `S_a`；
3. 若存在 `Y_b` 满足：`Y_b` 与 `Y_a` 同属一个 `interlockGroupId`（或场景为 `motor` 且两者都是 Y），且 `Y_b ∉ S_a` → 报 `Y_a` 缺与 `Y_b` 的互锁；
4. 两侧都缺时合并为一条 issue（`location.elementIds` 含两个线圈），避免重复报警。

**定时器未复位**：检查 `TON` 的输入路径（该梯级中 TON 之前的串联触点）。若这些触点都不包含该定时器 `done` 位或相关的复位 M，并且存在 `NO T0 → COIL Yx` 的自保持结构，则判定「定时器会持续计时且无法复位」。演示项目里的正确写法（`X0 OR Y0` 自锁 + `TON` + `NC T0` 断开）不会误报——实现时必须用错误示例 `brokenInterlockExample` 验证「能报出来」、用默认示例验证「不误报」。

**死逻辑**：串联出现互补地址（`A` 与 `!A`）→ 该梯级恒不通，直接报；`mainLine` 为常 false（首元件是 `NC` 且其地址恒 true 的常量）不做静态推断（避免误报），只报互补对与空梯级。

## 9.3 修复补丁（fixers）

```ts
// src/rules/fixers.ts
export function buildFix(issue: RuleIssue, project: LadderProject): RuleFix | undefined {
  switch (issue.ruleId) {
    case 'missing-interlock': return fixMissingInterlock(issue, project);   // 串联 NC 触点
    case 'undefined-address': return fixUndefinedAddress(issue, project);   // 新增变量
    case 'duplicate-address': return fixDuplicateAddress(issue, project);   // 删除重复变量
    case 'type-mismatch':     return fixTypeMismatch(issue, project);       // 改地址区
    case 'timer-not-reset':   return fixTimerNotReset(issue, project);      // 串联复位触点（可确定时）
    case 'dead-logic':        return fixDeadLogic(issue, project);          // 删除恒假梯级
    case 'double-coil':       return undefined;                             // 只给建议
  }
}
```

- 所有 fix 产出 `AIDiff`，**必须**经 Diff 预览确认（与 AI 修改同一入口、同一 action）。
- fix 生成后要在本地再跑一次 `runAll` 预演（在内存副本上），若修复后仍有 error，卡片显示「修复后仍有 1 个错误」，但不禁用应用按钮（用户有最终决定权）。
- 修复动作必须**幂等**：同一 issue 连续修复两次，第二次因目标已变化而返回 `undefined` 并提示「该问题已不存在」。

## 9.4 规则与 AI 的协作边界

| 场景 | 谁负责 | 原因 |
| --- | --- | --- |
| 确定性缺陷（双线圈、类型、地址） | 规则引擎 | 可复现、可单测、不能靠模型"猜" |
| 语义建议（"这样写是否符合工艺习惯"） | AI | 需要自然语言解释 |
| 诊断卡中的「级别/定位」 | 优先用规则结果（确定性） | AI 只补充「为什么」的叙述 |
| 「逻辑检查」快捷指令 | 规则先跑 → 把 issue 列表塞进 prompt → AI 组织成中文解释 + 修复建议 | 两者结合，避免模型漏检或幻觉 |
| 「一键修复」 | 规则 fixer（AI 不直接改项目） | 补丁必须可校验、可 Diff |

> 一句话原则：**规则负责"发现与修补"，AI 负责"解释与生成"**。任何写入项目的动作都收敛到 `AIDiff` 一条通路。

---

# 10. 远程连接协议设计

## 10.1 拓扑与角色

```
┌──────────────────────────┐       MQTT over WebSocket       ┌──────────────────────────┐
│ 电脑端（桌面浏览器）      │ ──────────────────────────────► │ broker.emqx.io:8084/mqtt │
│ role = host（PLC 本体）   │ ◄────────────────────────────── │ （公共 broker，无需鉴权） │
│ · 持有项目与仿真引擎      │                                 └────────────┬─────────────┘
│ · 发布状态 / 执行指令      │                                              │
└──────────────────────────┘                                              │
                                                            ┌────────────────▼─────────────┐
                                                            │ 手机端（移动浏览器）          │
                                                            │ role = client（远程 HMI）     │
                                                            │ · 只订阅状态 / 发指令          │
                                                            └──────────────────────────────┘
```

- 电脑端是**唯一权威**：项目、仿真、扫描、日志都在电脑端；手机端以 `client` 角色加入会话时**不运行远程仿真**，只做展示与指令下发。手机端以本机模式打开应用时，拥有独立的 `LadderProject`、扫描引擎与编程能力（C-21），与远程会话互不干扰。
- 手机端进入方式：扫码（二维码内含 `?pair=482913&role=client`）或手动输入 6 位配对码。
- 同一浏览器开两个标签页也能演示（电脑端一个标签、手机模拟一个窄窗口标签），此时优先走 `BroadcastChannel`，不依赖外网。

## 10.2 传输通道与优先级

| 优先级 | 通道 | 适用 | 建立方式 | 失败处理 |
| --- | --- | --- | --- | --- |
| 1 | `mqtt` | 手机与电脑不同设备 | `mqtt.connect(brokerUrl, { clean: true, connectTimeout: 6000, reconnectPeriod: 0 })`；`brokerUrl` 默认 `wss://broker.emqx.io:8084/mqtt`，可改为任意自定义 wss 或自有服务器中继（`wss://<your-domain>/mqtt` 占位） | 6s 超时 / `error` / `close` → 尝试下一级 |
| 2 | `webrtc` | 同一浏览器多标签、局域网演示 | `RTCPeerConnection` + `RTCDataChannel('laddermind')`；信令优先用 `BroadcastChannel('laddermind-signal')` 交换 SDP/ICE | 8s 未 open → 下一级 |
| 3 | `broadcast` | 同一浏览器多标签（最稳） | `BroadcastChannel('laddermind-bus')`，消息格式与 MQTT payload 完全一致 | 对端 800ms 内无 pong → 下一级 |
| 4 | `local-demo` | 完全离线 / 无对端 | 内存回环：手机端展示**本地生成**的模拟快照（由手机端自己的示例项目驱动） | 终态，标注「本地演示模式」 |

**统一抽象**：所有通道实现同一个 `Transport` 接口，上层（`hostSession` / `clientSession`）不关心底层是 MQTT 还是 BroadcastChannel，消息体完全相同（`RemoteEnvelope` JSON 字符串）。WebRTC/BroadcastChannel 也**不用 MessagePack**——统一 JSON 文本，便于抓包排查与跨端一致。

```ts
// src/adapters/transport/Transport.ts
export interface Transport {
  readonly kind: RemoteTransportKind;
  connect(opts: { code: string; role: RemoteRole; brokerUrl?: string }): Promise<void>;
  disconnect(): Promise<void>;
  /** 发布到某个 topic 后缀（mqtt 用真实 topic；broadcast 用 `${code}/${suffix}` 作为 channel 消息 type） */
  publish(suffix: TopicSuffix, payload: unknown): void;
  /** 订阅；回调收到已解析的 payload */
  subscribe(suffix: TopicSuffix, handler: (payload: unknown, meta: { from: RemoteRole; seq: number; ts: string }) => void): () => void;
  onStatusChange(handler: (s: ConnectionStatus, detail?: string) => void): () => void;
  getStatus(): ConnectionStatus;
}
```

**通道选择算法**（`transportRegistry.resolve`）：

```
用户可选「自动 / MQTT / WebRTC / 本地通道 / 本地演示」
自动模式：
  if (!navigator.onLine)             → 尝试 broadcast（同浏览器可救）→ 失败则 local-demo
  else try mqtt(6s)                  → 失败 → try webrtc(8s) → 失败 → try broadcast(0.8s) → 失败 → local-demo
每次降级都写入 connected log（"MQTT 连接失败：WebSocket 握手超时，已降级到本地通道"）
并在手机端顶部显示黄色状态条「本地通道 · 数据仅本机」
```

## 10.3 Broker 配置与配对码

| 项 | 默认值 | 可配置 | 说明 |
| --- | --- | --- | --- |
| Broker URL | `wss://broker.emqx.io:8084/mqtt` | 是 | 设置页可填任意 `ws(s)://host:port/path`；同时提供预设：**EMQX 公共（默认）**、HiveMQ 公共（`wss://broker.hivemq.com:8884/mqtt`）、**自有服务器中继（占位 `wss://<your-domain>/mqtt`，由部署者填入实际域名）**、自定义。构建时可用 `VITE_MQTT_BROKER_URL` 覆盖默认值 |
| 协议 | MQTT 3.1.1 over WebSocket | 否 | `mqtt` v5 客户端，`protocolVersion: 4` |
| QoS | `cmd/ack/pair`: 1；其余: 0 | 否 | 公共 broker 上 QoS 1 足够演示 |
| retain | 全部 `false` | 否 | 避免公共 broker 上残留他人数据；手机端连上后由 host 主动补发全量快照 |
| clean session | `true` | 否 | 每次连接都是干净会话 |
| clientId | `lm-{role}-{sessionId 前 8 位}` | 否 | 避免与公共 broker 上其他客户端冲突 |
| 配对码 | 6 位数字（100000~999999） | 是（可重新生成） | `crypto.getRandomValues` 生成，避开 `000000`、连号（`111111`）等易错码 |
| 配对码有效期 | 30 分钟 | 否 | 过期后 host 自动换码，旧码的订阅被忽略，手机端提示「配对码已过期，请重新扫码」 |
| Topic 根 | `laddermind/v1/{code}` | 否 | 见 10.4 |

**配对码冲突处理**：公共 broker 上可能撞码。host 订阅 `{root}/pair` 后，若收到**另一个 host** 的 `announce`（`role=host` 且 `sessionId` 不同），立即生成新码并重新订阅，同时在面板提示「配对码冲突，已自动更换」。手机端加入时会校验 `pair/ack` 中的 `hostSessionId`，不匹配则提示重新扫码。

**二维码内容**（锁定，运行时生成，禁止硬编码域名）：

```ts
// src/features/remote/qrUrl.ts（契约）
export function buildPairUrl(code: string): string {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin);
  url.searchParams.set('pair', code);
  url.searchParams.set('role', 'client');
  return url.toString();
}
```

生成结果形如 `https://<当前站点 origin><base>?pair=482913&role=client`：自有服务器根目录部署为 `https://demo.example.com/?pair=...`，子目录部署为 `https://demo.example.com/tools/laddermind/?pair=...`，GitHub Pages 为 `https://<user>.github.io/LadderMind-AI/?pair=...`。三者共用同一段代码，切换部署方式不需要改代码。

二维码由 `qrcode` 库绘制到 `<canvas>`，尺寸 160×160（桌面）/ 200×200（移动），白底黑码，无 logo 遮挡（保证扫码成功率）。旁边同时显示大号 6 位数字（可点击复制），保证扫不出码时也能手输。

## 10.4 Topic 命名规范

统一根：`laddermind/v1/{code}`，`{code}` 为 6 位配对码。

| 用途 | Topic | 方向 | 说明 |
| --- | --- | --- | --- |
| 配对 | `laddermind/v1/{code}/pair` | 双向 | 握手、心跳、权限申请/授予、离开 |
| 项目摘要 | `laddermind/v1/{code}/project` | host → client | 项目名、场景、梯级摘要（供手机只读展示） |
| 变量表 | `laddermind/v1/{code}/vars` | host → client | 全量（连接时）+ 增量（变化时） |
| 运行状态 | `laddermind/v1/{code}/run` | host → client | 运行/暂停/急停、活跃梯级、动画摘要，兼作心跳 |
| 扫描计数 | `laddermind/v1/{code}/scan` | host → client | 扫描计数与耗时（轻量，1Hz） |
| AI 诊断 | `laddermind/v1/{code}/ai` | host → client | 规则/AI 产出的诊断摘要（只推摘要，不推对话全文） |
| 控制指令 | `laddermind/v1/{code}/cmd` | client → host | 启动/暂停/单步/复位/急停/强制/切场景 |
| 回执 | `laddermind/v1/{code}/ack` | 双向 | 指令回执、权限回执、心跳回执 |
| 连接日志 | `laddermind/v1/{code}/log` | 双向 | 连接/断开/降级/权限变更等事件（批量） |

```ts
// src/remote/protocol.ts
export const PROTOCOL_VERSION = 1;
export type TopicSuffix = 'pair' | 'project' | 'vars' | 'run' | 'scan' | 'ai' | 'cmd' | 'ack' | 'log';

export const topicRoot = (code: string) => `laddermind/v${PROTOCOL_VERSION}/${code}`;
export const topicOf = (code: string, suffix: TopicSuffix) => `${topicRoot(code)}/${suffix}`;
```

## 10.5 消息 payload 与节流

### 10.5.1 通用信封

```json
{
  "v": 1,
  "code": "482913",
  "type": "vars",
  "from": "host",
  "seq": 57,
  "ts": "2026-12-19T10:31:04.512Z",
  "payload": { }
}
```

- `seq` 按 `(type, from)` 独立递增；接收端按 `type` 记录 `lastSeq`，`seq <= lastSeq` 直接丢弃（MQTT QoS 1 可能重复）。
- `v` 不匹配时：接收端回 `ack { result:'rejected', message:'协议版本不兼容' }` 并停止处理。

### 10.5.2 各 topic payload

**pair**（双向）

```ts
interface PairPayload {
  action: 'announce' | 'join' | 'leave' | 'ping' | 'pong'
        | 'control-request' | 'control-grant' | 'control-deny';
  sessionId: string;        // 本次会话 uuid，用于识别"还是不是同一个手机"
  hostSessionId?: string;   // host 的会话 id（client 校验用）
  deviceLabel: string;      // "iPhone 15 · Safari"
  role: RemoteRole;
  permission: RemotePermission;
  protocolVersion: number;
  /** join 时携带，便于 host 直接授权判断 */
  clientCapabilities?: { canVibrate: boolean; screen: 'small' | 'large' };
}
```

**project**（host → client，连接时 / 项目变更后）

```ts
interface ProjectPayload {
  projectId: string;
  name: string;
  scene: 'motor' | 'conveyor' | 'trafficLight' | 'generic';
  updatedAt: string;
  rungCount: number;
  variableCount: number;
  /** 最多 30 条梯级摘要；超出时 truncated=true */
  rungs: Array<{ index: number; comment: string; elements: Array<{ kind: ElementKind; address?: string; parallel?: boolean }> }>;
  truncated: boolean;
}
```

**vars**（host → client）

```ts
interface VarsPayload {
  /** 全量快照（连接后首条）或增量（仅变化的变量） */
  full: boolean;
  variables: Array<{
    address: string;
    name: string;
    area: AddressArea;
    dataType: DataType;
    value: boolean | number;
    origin: VariableOrigin;
    forced: boolean;
    /** 远程是否可写（X/M 为 true） */
    remoteWritable: boolean;
  }>;
  ts: string;
}
```

**run**（host → client，变化即发 + 2s 心跳）

```ts
interface RunPayload {
  status: SimStatus;              // idle|running|paused|estopped
  estopLatched: boolean;
  speed: 0.5 | 1 | 2 | 5;
  scanCount: number;
  activeRungIndexes: number[];    // 0-based
  currentRungIndex: number | null;
  plant: { motorDirection: -1 | 0 | 1; trafficLight: 'red' | 'yellow' | 'green' };
  /** 最近一次急停记录 id（便于手机端提示） */
  lastEstopId?: string;
}
```

**scan**（host → client，1Hz）

```ts
interface ScanPayload { scanCount: number; lastScanDurationMs: number; ts: string }
```

**ai**（host → client，规则/AI 产生诊断时，≤1 条/秒）

```ts
interface AiPayload {
  messageId: string;              // 与电脑端 ChatMessage.id 对应（仅摘要）
  level: 'error' | 'warning' | 'info';
  title: string;                  // "Y0 双线圈冲突"
  summary: string;                // 一句话
  rungIndex: number | null;
  addresses: string[];
  ts: string;
}
```

**cmd**（client → host）

```ts
// payload 即 4.8 的 RemoteCommand
interface CmdPayload extends RemoteCommand { }
```

**ack**（双向）

```ts
// payload 即 4.8 的 RemoteAck
interface AckPayload extends RemoteAck { }
```

**log**（双向，批量 2s）

```ts
interface LogPayload {
  entries: Array<{
    id: string;
    at: string;
    actor: 'local' | 'remote' | 'ai' | 'system';
    action: string;
    detail: string;
    result: 'success' | 'failed' | 'rejected';
  }>;
}
```

### 10.5.3 节流/合并频率表（锁定）

| Topic | 触发 | 频率上限 | 合并策略 | 预估带宽 |
| --- | --- | --- | --- | --- |
| `pair` | 握手/心跳/权限 | 心跳 5s 一次 | 无（事件驱动，立即发） | 极低 |
| `project` | 连接、项目变更 | 3s 防抖 | 只发最后一次 | 连接时约 3~8KB |
| `vars` | 值变化 | **500ms 一次**（2Hz） | 合并所有变化地址为一条增量；全量仅在连接/重连后 | 增量 < 500B，稳态 < 1KB/s |
| `run` | 状态变化 / 心跳 | 变化立即（≤5 次/秒），心跳 2s | 状态相同则不重发 | 约 0.3KB/s |
| `scan` | 定时 | **1000ms 一次** | 只发最新计数（丢中间帧） | 约 0.1KB/s |
| `ai` | 诊断产生 | **1 条/秒** | 超出则丢弃低级别（info 先丢） | 事件驱动 |
| `cmd` | 用户点击 | 立即，≤10 条/秒 | 同类非急停指令在 200ms 内合并（连点防抖） | 事件驱动 |
| `ack` | 收到 cmd | 立即 | 无 | 事件驱动 |
| `log` | 事件产生 | **2s 批量** | 聚合成一条 entries 数组 | 极低 |

> 稳态上行（host→client）合计 < 8KB/s，符合 2.4 的性能预算。移动网络下若检测到 `navigator.connection.effectiveType === '2g/3g'`，把 `vars` 降到 1Hz、`scan` 降到 3s。

## 10.6 控制指令与优先级

| 指令 | type | payload | 优先级 | 权限要求 | 说明 |
| --- | --- | --- | --- | --- | --- |
| 启动 | `START` | `{}` | 20 | control | 急停锁存时拒绝，`ack.result='rejected'` |
| 暂停 | `PAUSE` | `{}` | 20 | control | 任意运行态可暂停（急停态忽略） |
| 单步 | `STEP` | `{}` | 20 | control | 仅 `paused/idle` 有效 |
| 复位 | `RESET` | `{}` | 50 | control | 全清，不解除急停锁存（需单独 `RELEASE_ESTOP`） |
| 急停 | `ESTOP` | `{ reason }` | **100** | **readonly 也允许** | 安全动作优先于权限；执行后锁存 |
| 强制 X 输入 | `FORCE_INPUT` | `{ address:'X0', value:true }` | 10 | control | 仅 X 区；地址非法则 rejected |
| 解除强制 | `RELEASE_FORCE` | `{ address:'X0' }` | 10 | control | 无强制时幂等返回 ok |
| 切换场景 | `SET_SCENE` | `{ scene:'conveyor' }` | 10 | control | 切换前自动复位；会改变被控对象动画 |

**优先级与抢占规则（锁定）**：

1. host 维护一个**指令队列**（最多 16 条），按 `priority` 降序 + `issuedAt` 升序执行。
2. `ESTOP` **不入队**：收到立即执行，并清空队列中所有 `priority < 100` 的待执行指令（逐个回 `ack { result:'rejected', message:'已被急停抢占' }`）。
3. 正在执行的非急停指令（如 `SET_SCENE` 需要复位 + 重建动画）允许被打断：执行函数每步检查 `estopLatched`，为 true 立即中止并回执 `rejected`。
4. 同级指令按到达顺序执行；同 `id` 的重复指令只执行一次（幂等），第二次直接回放上次的 ack。
5. 急停后 2 秒内的 `START/STEP` 一律 `rejected`（防止手滑连点）。

## 10.7 回执机制

```
手机点击「启动」
  → clientSession 构造 RemoteCommand{ id:'c-7f2a', seq:12, type:'START', timeoutMs:2000 }
  → 发布 cmd（QoS 1）
  → 本地 pending Map 记录 { id, sentAt, retries:0, timer }
  → host 收到：去重 → 权限校验 → 入队执行 → 发布 ack{ commandId:'c-7f2a', result:'ok', stateDigest }
  → client 收到 ack：清 timer、更新 UI（按钮态 + "已执行 120ms"）
超时（2000ms）：
  → retries < 1：用**同一 id** 重发一次（host 幂等去重，不会重复执行）
  → 仍超时：标记 failed，UI 显示「指令未确认，请检查连接」，并触发一次 run 快照请求
急停：
  → timeoutMs = 800，超时立即在手机端显示红色「急停未确认！」并震动 + 持续重发（最多 5 次，间隔 400ms）
```

`stateDigest`（ack 携带）：`{ status, scanCount, changed?: string[] }`，让手机端即使错过 `run` 消息也能立即校正状态。

## 10.8 权限模型与电脑端一次性确认

```
手机 join（permission=readonly）
  → 电脑端配对卡显示「1 台设备已连接 · 只读」
  → 手机端指令区：启动/暂停/单步/复位/强制 全部置灰，仅「急停」可用（安全例外）
  → 手机点「申请控制权」
      → 发 pair{ action:'control-request', sessionId }
      → 电脑端弹 PermissionRequestModal：
         「iPhone 15 · Safari 请求远程控制权」[拒绝] [允许本次会话]
      → 允许 → 发 pair{ action:'control-grant' } → remoteStore.controlGranted=true
      → 手机端解锁全部指令按钮，顶部绿色条「已获得控制权（本次会话有效）」
```

规则：

1. 「一次性确认」= **本次配对会话内有效**：重连（同一 code + 同一 sessionId）不重复弹窗；换配对码 / 手动断开 / 刷新电脑端页面 → 失效，需重新确认。
2. 电脑端可随时「收回控制权」（发 `control-deny`），手机端立即降回只读，正在执行的指令不中断（急停除外，急停永远受支持）。
3. 权限变更写入 `OperationLog`（actor=system，action=`PERMISSION_GRANT/DENY`）。
4. 只读会话的强制/写入类指令 → host 回 `ack{result:'rejected', message:'只读会话无控制权限'}`，不执行。
5. **急停例外（锁定）**：只读会话可直接执行 `ESTOP`，不要求控制权、不弹授权。host 收到后立即抢占、锁存，并写入 `EmergencyStopRecord` 与两条 `OperationLog`（`ESTOP` / `RELEASE_ESTOP`）；审计字段缺失视为缺陷。

## 10.9 连接状态机

```
idle ──开始配对──► connecting ──成功──► connected
                        │                 │
                        │ 失败/超时        │ 断开/网络错误
                        ▼                 ▼
                    (尝试下一通道)     reconnecting ──成功──► connected
                        │                 │
                        │ 全部失败         │ 6 次仍失败 / 离线
                        ▼                 ▼
                     degraded ◄───────────┘
                        │
                        └── 用户点「重新连接」──► connecting
```

| 状态 | UI 呈现 | 可执行操作 |
| --- | --- | --- |
| `idle` | 灰色「未连接」+ 生成配对码按钮 | 生成码 / 扫码加入 |
| `connecting` | 蓝色「连接中…」+ 骨架 | 取消 |
| `connected` | 绿色「已连接 · 设备名 · 延迟 82ms」 | 断开 / 收回权限 / 重新生成码 |
| `reconnecting` | 橙色「重连中（第 2/6 次）」 | 取消（转 degraded） |
| `degraded` | 黄色「本地演示模式：MQTT 不可用」+ 原因 | 重新连接 / 切换通道 |
| `error` | 红色「配置错误：broker 地址无效」 | 打开设置 |

重连退避：`1s → 2s → 4s → 8s → 15s → 15s`，共 6 次；期间保持 host 的配对码不变。

## 10.10 断网与降级

| 触发 | 行为 |
| --- | --- |
| `navigator.onLine === false` | 立即停止 MQTT 重连，转 `broadcast` 尝试；无对端则 `degraded`（本地演示） |
| MQTT `error` / `close` | 进入 `reconnecting`，指数退避；6 次失败 → `degraded`，并尝试 `broadcast/webrtc` |
| `degraded` 时用户操作 | 电脑端一切照常（仿真/编辑不受影响，只是不广播）；手机端展示本地模拟快照，指令按钮全部标注「演示」并给出 Toast「当前为本地演示，指令不会影响电脑端」 |
| 恢复 | `online` 事件 或 用户点「重新连接」→ 重新握手 → 发全量 `project` + `vars`（`full:true`）+ `run` 快照 |
| 消息乱序/重复 | 按 `(type, from)` 的 `seq` 丢弃旧消息；`cmd` 按 `id` 幂等去重 |
| 长时断连 | 断连 > 10 分钟自动换新配对码，手机端需重新扫码（避免公共 broker 上旧码被他人复用） |

## 10.11 安全边界（必须写进 README 与界面提示）

1. **公共 broker**：`broker.emqx.io` 是公开测试服务器，**无鉴权、明文传输、任何人可订阅同主题**。本项目仅用于演示，禁止接入真实设备或生产数据。
2. **配对码是唯一凭证**：知道 6 位码即可加入会话（只读）。因此：码 30 分钟过期、可随时手动更换、界面提示「请勿在公开场合投屏配对码」。
3. **控制权需电脑端当面确认**，且会话级有效；急停对只读开放（安全优先，且只会让系统停止，不会造成输出误动作）。
4. **不传输**：AI Key、localStorage 内容、用户设备指纹、项目以外的任何文件。`vars` 只含地址/名称/值。
5. **中继可切换**：企业内网演示可填自建 `wss://` 地址（含自有服务器中继占位）；自定义地址栏明确提示「请确保使用 wss（加密）」。
6. **AI Key 不是秘密**：纯前端应用若在构建时内置 Key，访问者可通过 DevTools 读取。公开部署必须使用「运行时填写」或「同源代理 endpoint」，并在界面常驻风险提示；构建内置 Key 只用于内部演示/教学环境（详见 8.5）。
7. **同源代理**：`proxyUrl` 必须是同源或显式允许的 https endpoint，前端不携带 `Authorization`；代理由部署者维护，本应用不内置任何后端逻辑。
8. 界面在远程面板底部固定一行小字：`演示用途 · 公共 MQTT 通道 · 请勿连接真实设备`。

## 10.12 预置手机远程演示流程（锁定，阶段 4 验收脚本）

| 步 | 手机端操作 | 电脑端预期 | 验收点 |
| --- | --- | --- | --- |
| 1 | 扫码或输入配对码 `482913` → 连接 | 配对卡显示「已连接 · iPhone · 只读」，连接日志新增一条 | 3s 内完成；状态为绿色 |
| 2 | 打开「变量」页，看到 X0/X1/X2/Y0/Y1/T0 等变量与实时值 | 变量表无变化（仅手机侧展示） | 变量值与电脑端一致（如 Y0=OFF） |
| 3 | 点击 X0 → 「强制 ON」 | 变量表 X0 行闪烁、来源列显示「手机远程」、远程操作状态「手机远程 强制 ON · 10:31:04」；梯形图 X0 触点变绿；下一扫描 Y0 得电；电机动画正转 | 三处同源一致；电脑端日志记录 actor=remote |
| 4 | 点击「急停」（长按 600ms 确认） | 仿真区红色急停横幅 + 全部 Y 熄灭 + 定时器冻结 + 顶栏红色「急停」+ 急停记录 1 条；手机端收到 ack（<800ms） | 急停抢占成功；此时手机点「启动」被拒绝 |
| 5 | 手机点「复位」（需控制权） | 电脑端解除急停锁存、全清、回到 idle；手机端状态同步 | 双向状态一致；操作日志完整 5 条以上 |

> 该流程必须能在**无外网**时以 `broadcast`（两个标签页）完成 1~5 步中的 1、3、4、5（2 的实时值依赖 host，broadcast 同样支持），这是演示的兜底能力。

---

# 11. PLCAdapter 接口设计

## 11.1 接口定义（锁定）

```ts
// src/adapters/PLCAdapter.ts
import type { AdapterId, AdapterState, AdapterCapabilities } from '../types/adapter';

export interface PLCAdapter {
  readonly id: AdapterId;
  readonly capabilities: AdapterCapabilities;

  /** 建立连接。失败时抛出 Error（message 为中文可读原因），并同步更新内部状态 */
  connect(config?: AdapterConfig): Promise<AdapterState>;

  /** 断开连接。幂等：未连接时也 resolve */
  disconnect(): Promise<void>;

  /** 读取输入映像（X 区，长度 18）。返回时间戳用于诊断 */
  readInputs(): Promise<{ inputs: boolean[]; at: string }>;

  /** 写输出映像（Y 区，长度 18）。实现需自行做长度与地址范围校验 */
  writeOutputs(outputs: boolean[]): Promise<void>;

  /** 同步获取当前状态（不发起 IO） */
  getStatus(): AdapterState;

  /** 订阅状态变化；返回取消订阅函数 */
  onStateChange(handler: (state: AdapterState) => void): () => void;
}

export interface AdapterConfig {
  /** modbus-gateway 用 */
  gatewayUrl?: string;
  protocol?: 'http' | 'ws';
  unitId?: number;
  pollIntervalMs?: number;
  timeoutMs?: number;
  /** webserial 用（可选：预筛选） */
  serialFilters?: Array<{ usbVendorId?: number; usbProductId?: number }>;
}

export interface AdapterFactory {
  id: AdapterId;
  /** 顶栏展示名："模拟 PLC" / "真实 PLC 网关（未连接）" / "Web Serial（未连接）" */
  label: string;
  /** 默认能力声明 */
  capabilities: AdapterCapabilities;
  /** 创建实例（不连接） */
  create(): PLCAdapter;
  /** 该适配器在当前环境是否可选（如 Web Serial 需 navigator.serial） */
  isSupported(): boolean;
  /** 不支持时的中文原因 */
  unsupportedReason?: string;
}
```

接口设计说明：

1. **全部异步**：即便 `MockPLCAdapter` 是内存实现也返回 Promise，保证替换成真实适配器时调用方无需改动（统一 `await`）。
2. **只读写映像，不做逻辑**：适配器不解释梯形图、不做定时器。逻辑永远在本地 `engine`（见 11.7）。
3. **状态自描述**：`getStatus().modeLabel` 直接给顶栏用，避免 UI 里写 `if (id === 'mock')` 这种分支。
4. **`onStateChange` 是唯一的状态推送通道**：UI 不在轮询 `getStatus`，避免无效渲染。
5. 接口不包含 `writeSingle`、`readAnalog` 等扩展方法，保持 6 个方法的最小面；未来扩展通过新增可选方法 + 能力位（`capabilities`）表达，不破坏现有实现。

## 11.2 MockPLCAdapter（默认，阶段 2）

职责：作为「模拟 PLC」的 I/O 端点，与本地仿真引擎共享同一份内存映像，使整条链路（读输入 → 逻辑 → 写输出）在模拟模式下与真实模式**走完全相同的调用路径**。

实现要点：

```ts
// src/adapters/mockAdapter.ts（契约）
export class MockPLCAdapter implements PLCAdapter {
  readonly id = 'mock' as const;
  readonly capabilities = { readInputs: true, writeOutputs: true, scanCounter: true, requiresUserGesture: false };

  private state: AdapterState = {
    id: 'mock', status: 'disconnected',
    modeLabel: '模拟 PLC',
    capabilities: this.capabilities,
  };
  private listeners = new Set<(s: AdapterState) => void>();

  async connect(): Promise<AdapterState> {
    // 模拟 120ms 连接耗时，状态 connecting → connected；modeLabel 固定 "模拟 PLC"
    // 连接后立即 emit 一次，UI 顶栏 1 帧内更新
  }

  async readInputs() {
    // 读取 padState（用户在 IO 灯板上按下的 X）与 forced（强制值）
    // 强制优先；返回长度恒为 18 的布尔数组
  }

  async writeOutputs(outputs: boolean[]) {
    // 写入 simulator 的 output 映像；长度不足补 false，超出截断
    // 不抛错（模拟层不存在的地址直接忽略），但会 console.warn 一次
  }

  // getStatus / onStateChange / disconnect 为常规实现
}
```

- `MockPLCAdapter` **不启动定时器、不产生扫描**：扫描节奏由 `useSimLoop` 控制，适配器只提供 I/O 端点。
- 与 `simStore` 的耦合通过构造参数注入读写函数（`createMockAdapter({ readPads, writeOutputs })`），避免 `adapters` 反向依赖 `store`。

## 11.3 WebSerialAdapter（阶段 5，未连接占位）

定位：证明「适配器层可扩展」的占位实现，**不要求真的能连上 PLC**（浏览器端没有统一的 PLC 协议，真实串口协议因厂商而异）。

实现要点：

| 项 | 设计 |
| --- | --- |
| 能力检测 | `'serial' in navigator`；不支持时 `isSupported()` 返回 false，`unsupportedReason = '当前浏览器不支持 Web Serial，请使用 Chrome/Edge 桌面版'` |
| connect | 必须由**用户手势**调用（按钮点击内直接调用 `navigator.serial.requestPort()`），否则浏览器抛 `SecurityError`；本阶段实现为：点击后在 10s 内等待用户选串口，超时抛「未选择串口设备」 |
| 阶段 5 范围 | 只实现「选择端口 → 打开 → 读到字节 → 状态置 connected」的最小闭环；**不做协议解析**（不解析 Modbus RTU 帧），`readInputs` 返回全 false，`writeOutputs` 仅记录日志 |
| UI 文案 | 顶栏显示「Web Serial（未连接）」；连接面板显示「实验性功能：仅验证串口可达，未实现 PLC 协议」 |
| 失败回退 | 任何异常（未选择/打开失败/权限拒绝）→ 自动切回 `MockPLCAdapter` 并 Toast「Web Serial 连接失败：未选择串口设备，已回退到模拟 PLC」 |
| 安全 | 不自动重连（避免反复弹权限框），不缓存端口权限之外的任何信息 |

> 明确写入不做：Modbus RTU 帧编解码、PLC 厂商协议（三菱 MC、西门子 S7）、写入 PLC 程序。阶段 5 的验收只要求「选项存在、未连接状态正确、失败能回退」。

## 11.4 ModbusGatewayAdapter（阶段 5）

定位：面向「本机/局域网有一个把 Modbus 转成 HTTP/WebSocket 的小网关」的场景。网关本身不在本项目范围内（用户自备），本项目只对接其 REST/WS 接口。

配置页字段（`TransportSettingsDialog` 的「真实 PLC 网关」分区）：

| 字段 | 键 | 默认值 | 校验 | 说明 |
| --- | --- | --- | --- | --- |
| 网关地址 | `gatewayUrl` | `http://127.0.0.1:8080` | 必须 `http(s)://` 或 `ws(s)://` 开头 | 本机网关常见为 localhost |
| 传输方式 | `protocol` | `http` | `http` / `ws` | http 为轮询，ws 为推送 |
| WS 路径 | `wsPath` | `/ws` | 以 `/` 开头 | 仅 ws 模式 |
| 站号 | `unitId` | `1` | 1~247 | Modbus slave id |
| 轮询周期 | `pollIntervalMs` | `100` | 50~1000 | http 模式的读周期；建议与扫描周期一致 |
| 超时 | `timeoutMs` | `800` | 100~5000 | 单次请求超时，连续 3 次失败判定断连 |
| X 起始线圈 | `xBase` | `0` | 0~65535 | 输入线圈起始地址（0-based） |
| Y 起始线圈 | `yBase` | `100` | 0~65535 | 输出线圈起始地址 |
| 鉴权令牌 | `token` | 空 | 可选 | 放在 `Authorization: Bearer`，仅本机保存 |
| 只读回读 | `readOutputs` | `true` | 布尔 | 是否回读 Y 区做一致性校验 |

接口约定（**由适配器定义，网关需按此实现**）：

```http
GET  {gatewayUrl}/api/coils?start={xBase}&count=18
→ 200 { "values": [false, true, ...], "ts": "2026-12-19T10:31:04Z", "scanCount": 128 }

POST {gatewayUrl}/api/coils
body { "start": 100, "values": [true, false, ...] }
→ 200 { "ok": true }
```

```json
// ws 模式：网关主动推送
{ "type": "io", "inputs": [false, true, ...], "outputs": [true, false, ...], "scanCount": 128, "ts": "..." }
```

实现要点：

1. `connect()` 先 `GET /api/health`（3s 超时）探测网关；成功则状态 `connected`，`modeLabel = '真实 PLC 网关（已连接）'`；失败抛「网关无响应（http://127.0.0.1:8080），请确认网关已启动」。
2. `readInputs()`：http 模式按 `pollIntervalMs` 轮询（适配器内部维护缓存，调用时返回缓存并触发下一次轮询）；ws 模式返回最近一次推送的 `inputs`。
3. `writeOutputs()`：仅当 `outputs` 与上次不同才发送（去抖），失败计入连续失败计数。
4. 连续 3 次请求失败 → 状态 `error` + emit；上层捕获后**自动回退 Mock**（见 11.6），并保留「重试连接」按钮。
5. CORS：网关需允许本站 origin；文档与配置页给出提示（`Access-Control-Allow-Origin`）。若被 CORS 拦截，报错文案明确写「网关未允许跨域，请添加 CORS 头」。

## 11.5 注册表与工厂

```ts
// src/adapters/registry.ts
export interface AdapterRegistry {
  register(factory: AdapterFactory): void;
  list(): AdapterFactory[];
  get(id: AdapterId): AdapterFactory | undefined;
  /** 创建并连接，失败自动回退 mock（见 11.6），返回最终生效的适配器 */
  activate(id: AdapterId, config?: AdapterConfig): Promise<{ adapter: PLCAdapter; fallback?: { from: AdapterId; reason: string } }>;
}

export const adapterRegistry: AdapterRegistry = createAdapterRegistry();

// src/adapters/index.ts —— 新增适配器只改这里
adapterRegistry.register({ id: 'mock', label: '模拟 PLC', capabilities: MOCK_CAPS, create: () => createMockAdapter(deps), isSupported: () => true });
adapterRegistry.register({ id: 'webserial', label: 'Web Serial（未连接）', capabilities: SERIAL_CAPS, create: () => new WebSerialAdapter(), isSupported: () => 'serial' in navigator, unsupportedReason: '当前浏览器不支持 Web Serial' });
adapterRegistry.register({ id: 'modbus-gateway', label: '真实 PLC 网关（未连接）', capabilities: GATEWAY_CAPS, create: () => new ModbusGatewayAdapter(), isSupported: () => true });
```

约束：`activate` 是**唯一**的切换入口（`store/adapters` 切片调用它），UI 不允许 new 适配器。

## 11.6 连接失败自动回退与模式显示

```
用户选择「真实 PLC 网关」
  → activate('modbus-gateway', config)
  → connect() 失败（超时/CORS/协议错误）
  → 自动 activate('mock')（不递归：mock 失败视为致命错误，直接抛出）
  → 返回 { adapter: mock, fallback: { from:'modbus-gateway', reason:'网关无响应（连接超时 3s）' } }
  → store 更新 adapterState = mock 的状态
  → 顶栏模式显示回「模拟 PLC」
  → Toast（warning，6s）：「真实 PLC 网关连接失败：网关无响应（连接超时 3s）。已回退到模拟 PLC，演示不受影响。」
  → logStore 记录 action='ADAPTER_FALLBACK'
  → 适配器面板保留「重试连接」按钮
```

顶栏模式标签（**逐字**）：

| 适配器状态 | 顶栏文案 | 颜色 |
| --- | --- | --- |
| mock + connected | `模拟 PLC` | 主色蓝点 |
| mock + 由失败回退而来 | `模拟 PLC`（右侧小字 `已回退`） | 主色 + 警告色小字 |
| modbus-gateway + 未连接 | `真实 PLC 网关（未连接）` | 灰点 |
| modbus-gateway + connected | `真实 PLC 网关（已连接）` | 绿点 |
| webserial + 未连接 | `Web Serial（未连接）` | 灰点 |
| webserial + 不支持 | `Web Serial（不支持）` | 灰点，禁用 |

鼠标悬浮显示 `AdapterState.message`（回退原因/错误详情）。

## 11.7 适配器与仿真引擎的关系（重要，必须向用户说明）

| 模式 | 逻辑在哪运行 | I/O 来源 | 扫描计数 | 说明 |
| --- | --- | --- | --- | --- |
| 模拟 PLC | 本地 `engine` | 本地 X 面板/强制 | 本地计数 | 默认，完全离线 |
| 真实 PLC 网关 | **仍在本地 `engine`** | 网关回读的真实 X | 网关 `scanCount`（若提供）否则本地 | 属于「半实物仿真」：逻辑不下载到 PLC |
| Web Serial | 本地 `engine` | 全 false（占位） | 本地计数 | 仅验证链路 |

**明确声明**：本项目**不下载梯形图到真实 PLC**，也不读取 PLC 内部程序。接入真实网关时，本地引擎按网关回读的输入执行同一套逻辑，再把结果写给网关——这只适合演示「I/O 能打通」，不能用于真实控制。该声明必须出现在 README、适配器配置页与演示脚本中，避免误导。

---

# 12. 注册表机制总览

项目共有 6 个注册表，全部遵循同一模式：**接口 + Map + register/list/get + 主流程只遍历不判断**。新增实现 = 新增文件 + 一行注册，不改主流程。

| # | 注册表 | 文件 | 注册内容 | 扩展方式 | 消费方 |
| --- | --- | --- | --- | --- | --- |
| 1 | 规则 | `rules/registry.ts` | `Rule` | 新增 `rules/rules/xxx.ts` + 在 `rules/index.ts` 注册 | Copilot / DiagnosticsPanel |
| 2 | 模板 | `templates/registry.ts` | `ProjectTemplate` | 新增 `templates/xxx.ts` + 注册 | ProjectMenu「从模板新建」 |
| 3 | AI Provider | `ai/registry.ts` | `AIProvider` | 新增 provider + 注册 | Copilot / aiStore |
| 4 | 传输通道 | `adapters/transport/transportRegistry.ts` | `TransportFactory` | 新增 transport + 注册（含优先级） | hostSession / clientSession |
| 5 | PLC 适配器 | `adapters/registry.ts` | `AdapterFactory` | 新增适配器 + 注册 | 顶栏模式选择 / 仿真驱动 |
| 6 | 被控对象渲染器 | `engine/plantModels.ts` + `simulation/PlantAnimation.tsx` | `PlantRenderer` | 新增场景渲染组件 + 注册 | SimulationPanel |

统一接口形状：

```ts
export interface Registry<T extends { id: string }> {
  register(item: T): void;       // 重复 id → 覆盖并 console.warn（开发期暴露问题）
  get(id: string): T | undefined;
  list(): T[];
}
export function createRegistry<T extends { id: string }>(): Registry<T>;
```

模板注册表示例：

```ts
// src/templates/registry.ts
export interface ProjectTemplate {
  id: string;
  name: string;                  // "电机正反转互锁"
  description: string;
  scene: 'motor' | 'conveyor' | 'trafficLight' | 'generic';
  /** 工厂函数：每次调用返回全新对象（深拷贝），避免共享引用 */
  create(): LadderProject;
  /** 该模板预期的规则问题（用于演示与自检），如 broken 示例应返回 2 条 */
  expectedIssues?: RuleId[];
}
```

模板清单（阶段 3 全部就绪）：

| id | 名称 | 场景 | 说明 | 预期问题 |
| --- | --- | --- | --- | --- |
| `motor-forward-reverse` | 电机正反转互锁 | motor | 默认示例，X0 正转 / X1 反转 / X2 停止 / Y0 Y1 互锁 / T0 延时 | 0 |
| `conveyor-delay-stop` | 传送带延时停止 | conveyor | 启动自锁 + TON 延时停止 + 再启动互锁 | 0 |
| `traffic-light` | 交通灯循环 | trafficLight | 三个 TON 顺序切换三色灯 | 0 |
| `broken-interlock` | 错误示例：缺互锁 + 双线圈 | motor | 故意缺 Y1 互锁、Y0 双线圈、未定义 X9 | `missing-interlock`、`double-coil`、`undefined-address` |

> `broken-interlock` 是规则引擎与 AI 诊断的**验收样本**：必须能稳定检出至少 3 条问题，且「一键修复」后重新检查只剩 0 条（双线圈除外，它不可自动修复，需人工合并）。

---

# 13. 分阶段实现计划

## 13.0 全阶段通用要求

1. 每个阶段结束必须满足：`npm run build` 通过（`tsc -b && vite build`，零 TS 错误、零未使用变量）、`npm run dev` 可正常演示、控制台无 error。
2. 不提前实现后续阶段的功能（避免半成品互相干扰）；但目录与类型可以按本文档预留。
3. 每个阶段收尾必须产出**提交材料**：
   - 保存当前 **TRAE Session ID**（写在阶段交付说明中）；
   - 截图至少覆盖：桌面四窗口全貌（1366×768 以上）、移动端关键页（375×812）、本阶段新增交互的关键状态；
   - 一段 ≤200 字的阶段说明（做了什么 / 验收结果 / 已知问题）。
4. 每阶段结束更新本文档末尾的「实现进度」表（勾选完成项、记录偏差）。
5. 提交材料目录建议：`/workspace/LadderMind-AI/submissions/phase-{n}/`（截图 + notes.md）。该目录不参与构建，`.gitignore` 可选忽略。
6. 每阶段必须提交 2.6 质量基线的实测结果：错误边界演练（人为抛错一次）、审计日志抽查 5 条、迁移向后兼容用例、离线刷新一次、键盘走查一遍、输入延迟与扫描耗时各 1 组数据。
7. 任何「为演示临时绕过质量基线」的改动必须在本章记录为偏差，并在下一阶段首日修复。

## 13.1 阶段 1：项目骨架 + 白主题 + 桌面四窗口 + 手机五 Tab + 示例数据 + 变量表基础

**目标**：一个「看起来完整、能点、有数据、能持久化」的静态骨架。此阶段不跑仿真、不接 AI。

**改动文件**

| 类别 | 文件 |
| --- | --- |
| 工程 | `package.json`、`package-lock.json`、`tsconfig.json`、`tsconfig.node.json`、`vite.config.ts`、`index.html`、`.gitignore` |
| 入口 | `src/main.tsx`、`src/App.tsx`、`src/vite-env.d.ts` |
| 样式 | `src/styles/tokens.css`、`reset.css`、`base.css`、`layout.css`、`utilities.css` |
| 布局 | `components/layout/AppShell.tsx`、`TopBar.tsx`、`DesktopGrid.tsx`、`MobileTabBar.tsx`、`MobileTabView.tsx`、`Panel.tsx`、`PanelToolbar.tsx` |
| 通用 | `Button.tsx`、`IconButton.tsx`、`Badge.tsx`、`Card.tsx`、`Modal.tsx`、`EmptyState.tsx`、`Toast.tsx`、`ToastProvider.tsx`、`SearchInput.tsx`、`AddressTag.tsx`、`ErrorBoundary.tsx`、`SkipLink.tsx`、`icons/index.tsx` |
| 梯形图（阶段 1 只读渲染，阶段 2 转为可编辑） | `features/ladder/LadderEditorPanel.tsx`、`RungList.tsx`、`RungRow.tsx`、`ladder.css` |
| 仿真（外壳） | `features/simulation/SimulationPanel.tsx`、`simulation.css`（工具栏先占位，不实现扫描） |
| Copilot（外壳） | `features/copilot/CopilotPanel.tsx`、`copilot.css`（空态 + 输入框，不接 AI） |
| 变量表 | `features/variables/VariableTablePanel.tsx`、`VariableToolbar.tsx`、`VariableTable.tsx`、`VariableRow.tsx`、`variables.css` |
| 项目 | `features/project/ProjectMenu.tsx` |
| 状态 | `store/createStore.ts`、`hooks.ts`、`index.ts`、`projectStore.ts`、`uiStore.ts`、`persistence.ts`、`selectors.ts`、`migrations/index.ts`、`migrations/v1.ts` |
| 类型 | `types/index.ts`、`project.ts`、`variable.ts`、`ai.ts`、`rules.ts`、`remote.ts`、`sim.ts`、`adapter.ts`（先给全量类型，避免后期返工） |
| 工具 | `utils/address.ts`、`id.ts`、`time.ts`、`format.ts`、`storage.ts` |
| 常量/数据 | `constants/theme.ts`、`limits.ts`、`addresses.ts`、`demoData.ts`、`templates/motorForwardReverse.ts` |
| 静态资源 | `public/favicon.svg`、`public/logo.svg` |
| 钩子 | `hooks/useMediaQuery.ts` |

**实现要点**

- 用 `useMediaQuery` 驱动 `AppShell` 在 `desktop / compact / mobile` 三套布局间切换；断点值写在 JS 与 CSS 各一份（900 / 1366），并在 `constants/limits.ts` 注释说明同步维护。
- 默认加载 `motorForwardReverse` 模板（4 梯级 / 9 变量），首次进入若 localStorage 为空则写入；后续启动读 localStorage。
- 变量表已实现：搜索（地址+名称）、区筛选、仅强制筛选、横向滚动、表头吸顶、值列占位（本阶段值为 `initialValue`）。
- 梯形图本阶段用**静态 DOM 渲染**（元件用带边框的方块 + 文本，如 `X0`/`─| |─` 用字符或简单 CSS），验证行模型与布局；阶段 2 换成完整图形。

**验收点**

1. `npm run build` 通过，`dist/` 可被静态服务器打开。
2. 1366×768 下四区完整：左梯形图、右上仿真、右下 Copilot、底部通栏变量表，均无页面级滚动条，各面板内部独立滚动。
3. 900~1365 下为紧凑布局（右侧分段切换），不出现布局错位。
4. 375×812 下五 Tab 可切换，当前 Tab 唯一挂载；无横向滚动条；触摸目标 ≥44px（用 DevTools 检查）。
5. 变量表 9 行可见，含地址/名称/类型/当前值/来源/强制监控/远程操作状态 7 列；横向滚动容器内可滚动，首列在移动端 sticky。
6. 刷新页面后项目仍在（localStorage），顶栏「已保存」时间更新。
7. 颜色严格使用令牌：背景 `#FFFFFF`、卡片 `#F8FAFC`、边框 `#E5E7EB`、主色 `#2563EB`；圆角 12px；无渐变。
8. 控制台无 error/warning（React key 警告也算不通过）。

**提交材料提醒**：**保存阶段 1 的 TRAE Session ID**；截图：桌面四窗口（1366）、紧凑布局（1200）、移动端五 Tab（至少 3 张）、变量表横滚、刷新后数据仍在。

**风险**：布局用 `height: 100dvh` 在部分移动浏览器有兼容问题，备选用 `100vh` + `env(safe-area-inset)`。

## 13.2 阶段 2：行式编辑器 + MockPLCAdapter + 扫描引擎 + 变量联动 + 动画 + 运行控制

**目标**：让梯形图「动起来」，并且四区严格联动；完成 Diff 预览组件（供阶段 3 复用）。

**改动文件**

| 类别 | 文件 |
| --- | --- |
| 引擎 | `engine/index.ts`、`simulator.ts`、`scanCycle.ts`、`evaluateElement.ts`、`timers.ts`、`memory.ts`、`plantModels.ts`、`speedControl.ts` |
| 适配器 | `adapters/PLCAdapter.ts`、`registry.ts`、`mockAdapter.ts`、`adapters/index.ts` |
| 状态 | `store/simStore.ts`、`store/selectors.ts`（补仿真选择器）、`store/persistence.ts`（补 settings 写入） |
| 钩子 | `hooks/useSimLoop.ts`、`hooks/useHotkeys.ts` |
| 编辑器 | `features/ladder/LadderToolbar.tsx`、`LadderCanvas.tsx`、`ElementNode.tsx`、`ElementPalette.tsx`、`ElementInspector.tsx`、`RungComment.tsx`、`AddRungButton.tsx`、`MobileRungEditor.tsx`、`MobileElementPicker.tsx`（改造 `RungRow`/`RungList`） |
| 仿真 | `features/simulation/SimToolbar.tsx`、`ScanIndicator.tsx`、`IOIndicatorBoard.tsx`、`TimerMonitor.tsx`、`PlantAnimation.tsx`、`plants/MotorPlant.tsx`、`ConveyorPlant.tsx`、`TrafficLightPlant.tsx` |
| 变量 | `features/variables/ForceValuePopover.tsx`、`AddVariableDialog.tsx`（改造 `VariableRow` 支持闪烁/强制） |
| 通用 | `components/common/ValueFlash.tsx`、`DiffViewer.tsx`、`ConfirmDialog.tsx`、`Drawer.tsx`、`Tooltip.tsx`、`Skeleton.tsx`、`SegmentedControl.tsx` |
| 工具 | `utils/diff.ts`、`utils/throttle.ts` |
| 类型 | 补 `types/sim.ts`、`types/adapter.ts`（若阶段 1 未定稿） |

**实现要点**

- `simStore` 单独切片，reducer 内做「逐位比较」：`io.outputs` 未变则复用旧引用，避免无意义重渲染。
- 编辑器在 `status === 'running'` 时禁止结构编辑，只允许查看与选中。
- 变量表值来自 `simState`，`ValueFlash` 通过比较 `previousValue` 触发 300ms 高亮；高亮用 CSS class 切换，不用 `setTimeout` 驱动 React state（用 `animation` 更省）。
- 动画组件纯展示，禁止自行计时；`settings.animations === false` 时静止。
- `MockPLCAdapter` 走与真实适配器相同的 `readInputs/writeOutputs` 路径（便于阶段 5 替换）。
- `useSimLoop` 挂载在 `AppShell`，全应用唯一；`visibilitychange` 时暂停累积。

**验收点**

1. 点「运行」后扫描计数持续增长（默认 10Hz），「暂停」后停止，「单步」每次 +1，「复位」归零。
2. 默认示例：按 X0（点 IO 灯板的 X0）→ Y0 变绿得电、电机正转动画、变量表 X0/Y0 行闪烁；按 X2 → Y0 失电、动画停。
3. 按 X0 后 T0 开始计时，3.0s 到达后 M0 得电，再过 1s Y2 得电（TON 链）；定时器面板显示剩余时间递减。
4. 当前梯级左侧蓝色指示条随扫描移动；得电线圈填充绿色。
5. 速度 0.5×/1×/2×/5× 切换生效，且 T0 的实际耗时符合 7.4 表格。
6. 单梯级元件数达到 64、并联组 8 组/每组 8 支路时禁用新增并提示；多组并联渲染正确（≥2 组同梯级）、SVG 连线无错位。
7. 运行中尝试删除梯级 → 按钮禁用 + Tooltip。
8. 变量表强制 X0 后，`origin` 显示「强制」，Y 区不可强制（按钮禁用）。
9. 50ms 档位下连续运行 60s 不卡顿、内存不持续增长；满配项目输入反馈 ≤100ms（DevTools Performance 粗测）。
10. 空格/F8/Esc 快捷键可用（输入框聚焦时不拦截空格）。
11. **移动端编程**：375×812 下梯形图 Tab 可增删梯级、插入 7 类元件、改地址、增删并联支路；触摸目标 ≥44px、无横向溢出、元件行容器内可横滚；刷新后编辑结果仍在。
12. **移动端输入信号**：仿真 Tab 的 X0 支持点动（按住 ON/松开 OFF）与保持（点击切换）两种方式，切换模式后操作结果与桌面 IO 灯板一致。

**提交材料提醒**：**保存阶段 2 的 TRAE Session ID**；截图：运行中四区联动（含高亮梯级、得电线圈、Y0 指示灯、电机动画）、暂停/单步、T0 进度、强制 X0、移动端仿真 Tab；录屏 10s（可选但强烈建议）。

**风险**：`requestAnimationFrame` 在后台标签被节流，`visibilitychange` 处理必须到位，否则切回时定时器会「跳秒」。

## 13.3 阶段 3：AI Copilot + 快捷指令 + 演示模式 + 结构化卡片 + Diff + 规则引擎

**目标**：Copilot 可用（含无网络演示）、4 类卡片齐备、7 条规则可检出可修复、所有修改走 Diff。

**改动文件**

| 类别 | 文件 |
| --- | --- |
| AI | `ai/provider.ts`、`keyResolver.ts`、`registry.ts`、`demoProvider.ts`、`openAICompatibleProvider.ts`、`contextBuilder.ts`、`promptTemplates.ts`、`cardParser.ts`、`diffBuilder.ts`、`demoScripts.ts`、`stGenerator.ts` |
| 规则 | `rules/types.ts`、`registry.ts`、`index.ts`、`rules/doubleCoil.ts`、`missingInterlock.ts`、`undefinedAddress.ts`、`duplicateAddress.ts`、`timerNotReset.ts`、`typeMismatch.ts`、`deadLogic.ts`、`fixers.ts` |
| 模板 | `templates/registry.ts`、`conveyorDelayStop.ts`、`trafficLight.ts`、`brokenInterlockExample.ts`、`index.ts` |
| Copilot | `QuickPromptBar.tsx`、`ContextBar.tsx`、`MessageList.tsx`、`MessageBubble.tsx`、`ChatComposer.tsx`、`TypingIndicator.tsx`、`ProviderBadge.tsx`、`cards/CardShell.tsx`、`CodeCard.tsx`、`DiagnosisCard.tsx`、`PredictCard.tsx`、`SimExplainCard.tsx`、`DiffPreviewModal.tsx` |
| 诊断 | `features/diagnostics/DiagnosticsPanel.tsx`、`IssueItem.tsx`、`diagnostics.css` |
| 状态 | `store/aiStore.ts`、`store/selectors.ts`（补 AI/规则选择器） |
| 钩子 | `hooks/useAutoScroll.ts` |
| 类型 | 补 `types/ai.ts`、`types/rules.ts` |

**实现要点**

- 规则引擎注册式实现，`runAll` 内置索引构建（address → elements），7 条规则互不依赖。
- 「逻辑检查」快捷指令：先跑规则，把 issue 列表注入 prompt，AI 负责组织中文解释；演示 Provider 直接按 issue 生成诊断卡。
- 演示 Provider 的剧本匹配按 `intent + 关键词`，未命中时用规则 + ST 生成器现场组织回答，保证任何输入都有回应。
- `DemoScripts` 里的数字（扫描计数、Y0 当前值）在回放时从 `simStore.getState()` 现取。
- 卡片里的「定位」统一调用 `ui/focusRung` / `ui/focusAddress`；「应用/采纳/一键修复」统一调用 `ai/openDiff`。
- `project/applyDiff` 实现：按 ops 执行 → 校验不变量 → 更新 `updatedAt` → 入撤销栈（20 条）→ 触发规则重算 → 落盘。

**验收点**

1. 6 个快捷指令胶囊均可发送并得到回复；演示模式在断网下仍可用。
2. 3 组示例对话可回放，且覆盖 4 类卡片（code / diagnosis / predict / sim-explain）。
3. 预置 3 个提问（8.7）均能得到期望产出；「为什么 Y0 不亮」的定位能滚动并高亮梯级 1。
4. 代码卡「复制」可用，「应用」打开 Diff 预览；确认后项目变更，撤销可用。
5. 诊断卡「一键修复」→ Diff 预览 → 应用后规则问题消失（用缺互锁场景验证）。
6. 规则引擎在默认示例上报 **0 条问题**；在 `broken-interlock` 模板上报 ≥3 条（缺互锁、双线圈、未定义地址）。
7. 双线圈场景下编辑器两个线圈都可见，后者标红虚线，诊断卡提示「后写覆盖」。
8. 手动把某变量删除造成未定义地址 → 规则 300ms 内报出，修复后变量表出现该地址。
9. 填入错误 API Key / 非法 baseUrl → 自动降级演示模式，界面有「演示模式」徽标与降级说明，无红色报错弹窗。
10. 过期上下文应用被拦截（先应用一次修改，再应用旧 diff → 提示「项目已变更」）。
11. Key 优先级：清空运行时 Key 且存在构建内置 Key 时，来源徽标显示「构建内置」且界面常驻泄露风险提示；两者都无时显示「演示」。
12. 配置合法 `proxyUrl` 后，请求发往该 endpoint 且不携带 `Authorization` 头（可在 Network 面板验证）。

**提交材料提醒**：**保存阶段 3 的 TRAE Session ID**；截图：6 个快捷指令、4 类卡片各 1 张、Diff 预览（含逐条勾选）、规则问题列表（broken 模板）、修复前后对比、演示模式徽标。

**风险**：模型输出 JSON 不稳定 → `cardParser` 必须宽容（剥离 ```json 包裹、截取首个 `{...}`、失败降级纯文本）；规则误报 → 必须用默认示例做「零误报」回归。

## 13.4 阶段 4：配对码 + 二维码 + MQTT 同步 + 远程控制 + 状态 + 急停与日志 + 降级

**目标**：手机扫码即可看到电脑端状态并下发指令，急停可抢占，全链路有日志有回执；无网络时可用 BroadcastChannel 演示。

**改动文件**

| 类别 | 文件 |
| --- | --- |
| 协议 | `remote/protocol.ts`、`pairing.ts`、`qrUrl.ts`、`throttler.ts`、`ackTracker.ts`、`permission.ts`、`logRecorder.ts`、`hostSession.ts`、`clientSession.ts`、`useRemoteHost.ts`、`useRemoteClient.ts` |
| 传输 | `adapters/transport/Transport.ts`、`transportRegistry.ts`、`mqttTransport.ts`、`broadcastTransport.ts`、`webRtcTransport.ts`、`localDemoTransport.ts` |
| 状态 | `store/remoteStore.ts`、`store/logStore.ts` |
| 界面 | `features/remote/RemotePanel.tsx`、`PairingCard.tsx`、`QrCodeCanvas.tsx`、`JoinSessionForm.tsx`、`ConnectionStatusPill.tsx`、`RemoteCommandPad.tsx`、`RemoteVariableList.tsx`、`PermissionRequestModal.tsx`、`RemoteLogList.tsx`、`TransportSettingsDialog.tsx`、`remote.css` |
| 其他 | `features/simulation/EstopBanner.tsx`、`features/variables/VariableRow.tsx`（补远程操作状态）、`TopBar.tsx`（补连接状态点）、`App.tsx`（支持 `?pair=` 自动进入手机端模式） |
| 类型 | 补 `types/remote.ts` |
| 依赖 | `mqtt`、`qrcode`（+ `@types/qrcode`） |

**实现要点**

- URL 带 `?pair=482913&role=client` 时，App 直接渲染移动端「远程控制」Tab 并自动加入会话。
- `clientSession` 只读渲染，不跑远程仿真（这是**远程 client 角色**；手机本机模式可独立编程/仿真，见 5.3）；`local-demo` 通道下用手机端内置快照驱动，并明确标注。
- 所有远程指令转成与本地按钮相同的 action；权限校验在 host 侧做（client 侧只是 UI 置灰，不可信）。
- 急停：`priority=100`、`timeoutMs=800`、清空队列、长按 600ms 触发；成功后写入 `EmergencyStopRecord`。
- `vars` 增量推送：由 `simStore` 订阅触发，`throttler` 合并 500ms 内的变化地址。
- 连接日志：pair 事件、状态迁移、降级原因、权限变更全部记录（最多 200 条，落盘）。
- 断网检测：`online/offline` 事件 + MQTT `close` 双通道触发降级。

**验收点**

1. 电脑端生成 6 位码 + 二维码；手机扫码 3s 内连接成功，状态绿色，显示设备名与 RTT。
2. 变量实时同步：电脑端点 X0 → 手机变量页 X0 在 1s 内变 ON；手机端 Y0 状态与电脑一致。
3. 手机强制 X0 → 电脑端变量表来源列显示「手机远程」、X0 行闪烁、梯形图 X0 触点变绿、Y0 得电（**预置演示流程第 3 步**）。
4. 手机急停 → 电脑端 800ms 内进入急停态、输出全灭、红色横幅、急停记录 1 条；手机收到 ack；随后点「启动」被拒绝并提示原因。
5. 只读状态下启动/单步/强制按钮置灰；申请控制权 → 电脑端弹窗 → 允许后解锁；收回后立即恢复置灰。
6. 断开 Wi-Fi（或用 DevTools 离线）→ 状态转 `degraded` 并显示原因；恢复网络后点重连 → 全量快照补齐。
7. 两个标签页（同一浏览器）在无外网时用 `broadcast` 完成连接、强制、急停、复位。
8. 操作日志 ≥5 条，含 actor=remote 的记录；刷新页面后日志仍在；急停后 `EmergencyStopRecord` 含触发来源/得电输出/扫描号/解除人，另有 `ESTOP`/`RELEASE_ESTOP` 两条日志。
9. 配对码 30 分钟过期逻辑可手动触发（测试用按钮）并提示重新扫码。
10. 手机端无横向溢出，急停按钮 ≥44px 且不易误触（长按确认）。

**提交材料提醒**：**保存阶段 4 的 TRAE Session ID**；截图：配对码/二维码、手机连接成功、远程强制 X0 后电脑端高亮（含「手机远程」来源）、急停同步、连接日志、降级状态；建议录屏完整 5 步演示。

**风险**：公共 broker 不稳定或撞码 → 必须有 broadcast 兜底并在演示前预跑一遍；二维码在暗色屏幕/投屏下识别率低 → 同时提供大号数字手输。

## 13.5 阶段 5：适配器扩展 + 注册表完善 + 导入导出 + README + 部署 + 演示脚本

**目标**：从「能演示」变成「可交付」：可部署、可导入导出、可扩展、有文档与脚本。

**改动文件**

| 类别 | 文件 |
| --- | --- |
| 适配器 | `adapters/webSerialAdapter.ts`、`modbusGatewayAdapter.ts`、`adapters/registry.ts`（补注册）、`adapters/index.ts` |
| 注册表 | `templates/index.ts`（补全）、`rules/index.ts`（确认全部注册）、`ai/registry.ts`（两种 Provider）、`transportRegistry.ts`（4 通道 + 优先级） |
| 导入导出 | `utils/validate.ts`、`utils/download.ts`、`features/project/ImportProjectInput.tsx`、`ExportProjectButton.tsx`、`ProjectInfoDialog.tsx`、`MigrationNotice.tsx` |
| 设置 | `TransportSettingsDialog.tsx`（补网关字段与 AI 配置分区）、`store/persistence.ts`（settings 落盘） |
| 部署 | `deploy/nginx.conf`（自有服务器主目标）、`vercel.json`、`.github/workflows/deploy-pages.yml`、`public/404.html`、`public/robots.txt`、`public/sw.js`、`public/manifest.webmanifest`、`.env.example`、`.nvmrc` |
| 文档 | `README.md`、`docs/demo-script.md` |
| 迁移 | `store/migrations/index.ts`（补 v2 示例，仅当本阶段确实改字段） |
| 其他 | `features/simulation/plants/TrafficLightPlant.tsx`（若阶段 2 未完成）、`App.tsx`（版本迁移提示） |

**实现要点**

- 导入导出 JSON：导出为 `LadderMind-{name}-{yyyyMMdd}.json`，内容为 `LadderProject` 全量（剥离 `origin/forced` 等运行时字段）；导入走 `validate.ts`（手写校验：`kind`、`schemaVersion`、必需字段、数组类型、地址格式），失败给出**具体到字段**的中文错误。
- 适配器切换：顶栏下拉 + 设置页；连接失败回退 Mock 并 Toast（11.6 文案逐字）；模式标签严格按 11.6 表格。
- README 必含：项目简介、技术栈与约束、快速开始（install/dev/build）、**部署三选一（自有服务器 Nginx / Vercel / GH Pages）**、构建时环境变量与 Key 风险说明、演示步骤（含手机远程）、已知限制与安全声明（10.11、11.7）、目录结构、扩展指南（6 个注册表各一段）、License。
- `docs/demo-script.md`：3 分钟演示脚本，含时间轴、每步台词、预期画面、失败兜底（改用 broadcast）。
- 部署验证：自有服务器根目录与子目录（`VITE_BASE`）各验一次；Vercel 线上地址可打开；GH Pages 子路径下资源 404 检查。
- 离线验证：Service Worker 生效后断网刷新，应用壳可打开、编辑与演示 AI 可用、Header 显示离线提示。
- 构建时 Key 验证：设置 `VITE_AI_API_KEY` 构建一次，确认来源徽标与泄露风险提示出现；公开部署文档必须默认建议使用运行时填写或同源代理。

**验收点**

1. `npm run build` 通过；`dist/` 在**自有服务器（根目录 + 子目录）**、Vercel、GH Pages 四处均可正常打开（子路径资源正确）。
2. 导出 JSON → 清空 localStorage → 导入 → 项目、变量、梯级完全一致（不含运行时状态）。
3. 导入非法文件（改坏 `kind` / 删字段 / 版本过高）→ 明确中文错误提示，不崩溃、不覆盖现有项目。
4. 版本过高时进入只读保护并提示（可导出不可保存）。
5. 选择「真实 PLC 网关」且网关未启动 → 自动回退模拟 PLC，顶栏显示「模拟 PLC」+「已回退」，Toast 说明原因，演示可继续。
6. 选择「Web Serial」在非 Chromium 浏览器 → 显示「不支持」并禁用；在 Chromium 未选端口 → 回退并提示。
7. AI Provider 配置页可填 baseUrl/model/key/proxyUrl 并保存；清空运行时 key 后按「构建内置 > 演示」回落并显示来源。
8. 6 个注册表均有 `README` 段落与至少 1 个可运行示例；新增模板/规则只需改一个文件（可现场演示加一条规则）。
9. `docs/demo-script.md` 的脚本被完整走通一次（含手机远程 5 步）。
10. 移动端与桌面端最终回归：无横向溢出、44px 命中、无 console error、键盘可完成主要操作。
11. 断网刷新后应用壳可用（C-18）；Service Worker 更新提示出现且不缓存项目数据/Key。
12. 二维码在自有服务器根目录、子目录、GH Pages 三种 base 下均指向正确 URL（运行时拼接，无硬编码域名）。

**提交材料提醒**：**保存阶段 5 的 TRAE Session ID**；截图：线上地址、导入导出成功、导入失败提示、适配器回退提示（含「已回退」小字）、README 目录、演示脚本页面；交付说明中附线上链接与 3 分钟录屏。

**风险**：子路径部署（GH Pages / 自有服务器子目录）导致二维码 URL 错误 → 二维码必须用 `new URL(import.meta.env.BASE_URL, location.origin)` 运行时拼接，并在三种 base 下各扫码验证一次。

## 13.6 阶段依赖与不可跳跃项

```
阶段1（骨架/主题/布局/数据）
   └─► 阶段2（编辑器/引擎/联动）
          ├─► 阶段3（AI/规则/Diff）──┐
          └─► 阶段4（远程）──────────┴─► 阶段5（扩展/部署/文档）
```

- 阶段 3 的 Diff 预览依赖阶段 2 的 `DiffViewer` 与 `project/applyDiff`（若阶段 2 未做，阶段 3 第一件事是补齐）。
- 阶段 4 依赖阶段 2 的仿真 action（远程指令必须复用同一 action）。
- 阶段 5 的适配器扩展依赖阶段 2 的 `PLCAdapter` 接口与注册表。
- **禁止**跳过阶段 2 直接做 AI 或远程：没有仿真联动，"四窗口"就无法验收，AI 诊断也没有真实状态可引用。
- 阶段 6（故障盲盒 + AI 排障教练）在阶段 5 之后实施，见 `docs/feature-fault-blind-box.md`；其 5 个开放问题已随本轮 L-7 锁定。

---

# 14. 决策与风险清单

## 14.1 已拍板决策（原开放决策，2026-12-19 锁定）

以下 7 条已于 2026-12-19 由需求方拍板，**不再是开放项**，实现与验收一律按「结论」列执行；变更需在 15 章登记。

| # | 决策 | 原选项 | 结论（锁定） | 影响面 |
| --- | --- | --- | --- | --- |
| D-1 | 部署主目标与仓库路径 | A. Vercel 主 + GH Pages 次；B. 只做 Vercel；C. 只做 GH Pages | **自有服务器静态托管为主**（Nginx/静态目录），同时保留 Vercel 与 GH Pages 兼容；`vite base` 可配置（默认 `/`）；二维码/分享链接运行时用 `location.origin + base` 生成 | 3.4、10.3、13.5、C-03/C-06 |
| D-2 | AI 真实接口与 Key 策略 | A. 默认 OpenAI 兼容 + 设置页填 Key；B. 只保留演示模式 | 支持**构建时内置 Key + 运行时可填写覆盖**，优先级「运行时 > 构建内置 > 演示」；默认 Provider 仍为演示模式；必须提示「内置 Key 会被访问者看到」，并提供可选同源代理 endpoint | 3.4、8.5、10.11、13.3、13.5 |
| D-3 | MQTT 中继范围 | A. 仅公共 EMQX + 自定义 wss；B. 额外预置自建/企业地址 | 预置公共 EMQX（`broker.emqx.io:8084/mqtt`）+ 支持手填自定义 wss + **预留自有服务器中继地址占位** | 10.2、10.3、13.4 |
| D-4 | 只读会话是否允许急停 | A. 允许；B. 不允许 | **允许**：只读会话可直接急停，安全优先；急停必须双审计 | 10.6、10.8、10.11、13.4 |
| D-5 | 编辑器表达力上限 | A. 12 元件 / 1 组并联；B. 放宽多组并联 | **放宽为多组并联**（同一梯级允许多个并联支路），元件上限放宽到 64/梯级、8 组/梯级、8 支路/组；按工业级表达力设计 | 4.3、4.11、6.1、6.2、13.2 |
| D-6 | 手机端是否支持编程 | 原设计：手机端仅监控/只读镜像 | **支持完整编程**：梯形图 Tab 提供可编辑行式编辑器（元件选择、地址填写、增删元件、增删梯级、多组并联），与桌面共用 `LadderProject` 与 store；触摸目标 ≥44px、无横向溢出、表格/元件行容器内横滚；同时支持 X 点动/保持两种输入操作 | 1.3 C-21、5.3、5.9、6.2、6.6、13.2 |
| D-7 | 盲盒 5 个开放问题 | Q1~Q5 见 `feature-fault-blind-box.md` 10.3 | 全部按该文档第 11 节结论执行（强制可计分并标注、warning 可开启且 error/intentionalErrors 禁用、权重 40/25/20/15、手机端不新增只读旁观但可参与、复盘 JSON 默认带 groundTruth） | `feature-fault-blind-box.md` 3.6、5.1、5.4、6.6、8.7、10.3 |

> 这 7 条同样适用于阶段 1/2 的实现，不再有「阶段 2 开始前再确认」的窗口；若实现中发现不可行，先改文档并在 15 章登记。

## 14.2 风险清单

| # | 风险 | 概率 | 影响 | 缓解 |
| --- | --- | --- | --- | --- |
| R-1 | 公共 MQTT broker 不稳定/被墙 | 中 | 阶段 4 演示失败 | BroadcastChannel 兜底 + 演示前预跑 + 可切自定义 wss / 自有服务器中继 |
| R-2 | 4 个面板高频重渲染导致卡顿 | 中 | 演示不流畅 | 严格按 5.6 的订阅粒度 + `React.memo` + 逐位比较复用引用 |
| R-3 | AI 输出不符合卡片 JSON | 高 | 卡片不出现 | 宽容解析 + 纯文本降级 + 演示 Provider 兜底 |
| R-4 | 规则误报干扰演示 | 中 | 可信度下降 | 默认示例零误报作为回归门槛；规则可单条禁用（设置项） |
| R-5 | 手机端表格/元件行横向溢出 | 中 | 体验差 | 容器内滚动 + 首列 sticky + 375px 实测 |
| R-6 | Web Serial / 真实网关不可用 | 高 | 阶段 5 验收受阻 | 明确为「占位/半实物」，验收只要求状态与回退正确 |
| R-7 | localStorage 配额/隐私模式 | 低 | 数据丢失 | `storage.ts` 探测 + 内存模式降级 + 备份 key |
| R-8 | 二维码在投屏下扫不出 | 中 | 演示卡顿 | 同屏显示 6 位数字可手输 + 复制按钮 |
| R-9 | 构建内置 AI Key 泄露 | 高（一旦公开部署） | 额度被盗刷、接口被滥用 | 默认演示模式；公开部署强制使用运行时 Key 或同源代理；界面常驻风险提示；文档不鼓励内置 |
| R-10 | 自有服务器子目录部署导致资源/二维码 404 | 中 | 部署失败 | `VITE_BASE` 单点配置；二维码运行时拼接；根目录/子目录各跑一次验收 |
| R-11 | 多组并联导致渲染错位或性能下降 | 中 | 编辑器可信度下降 | I-09 连续性校验；SVG 按组计算；满配项目性能验收 |
| R-12 | 移动端编程误触（删除/移动） | 中 | 数据被改坏 | 44px 命中 + 删除二次确认 + 单步撤销 + 运行中禁编辑 |

## 14.3 实现进度（每阶段收尾时更新）

| 阶段 | 状态 | 完成日期 | 偏差说明 |
| --- | --- | --- | --- |
| 0 设计文档 | 已完成 | 2026-12-19 | 本文档 |
| 0.1 决策锁定（本轮） | 已完成 | 2026-12-19 | 7 条决策 + 工业级质量基线，见第 15 章 |
| 1 骨架/主题/布局/数据 | 已完成 | 2026-12-19 | 四窗口骨架 + 数据模型 + 只读梯形图 + 变量表 + Copilot 演示模式；`npm run build` 通过 |
| 2 编辑器/引擎/联动 | 已完成 | 2026-12-19 | 行式编辑器（7 类元件 / 多组并联 / 地址校验）、四阶段扫描引擎（Y/M 双缓冲）、MockPLCAdapter + 注册表、运行控制 1×/2×/5×/10×、变量表强制/来源/闪烁、电机与传送带动画、移动端编辑；实测见 13.2。偏差：`INTERLOCK.address` 用空串而非 `undefined`，连线用 CSS 段式而非 SVG 折线，未实现拖拽排序（用 ↑/↓ 按钮） |
| 3 AI/规则/Diff | 未开始 | — | — |
| 4 远程/配对/急停 | 未开始 | — | — |
| 5 扩展/部署/文档 | 未开始 | — | — |
| 6 故障盲盒/排障教练 | 未开始 | — | 见 `docs/feature-fault-blind-box.md`；Q1~Q5 已锁定 |

---

# 15. 决策锁定与变更记录

## 15.1 锁定信息

| 项 | 内容 |
| --- | --- |
| 锁定日期 | 2026-12-19（Asia/Shanghai） |
| 锁定依据 | 需求方原话：「部署我有服务器，可以填key内置，手机端操作可以进行编程，按启动停止等输入信号，其他的你决定，工业级」 |
| 适用范围 | 阶段 1 ~ 阶段 6（含 `feature-fault-blind-box.md`） |
| 本文档版本 | v1.1（在 v1.0 基础上锁定决策并补齐工业级质量基线） |
| 变更规则 | 任何对本章结论的修改，必须在 15.6 追加变更行、同步 14.1，并说明影响的验收点；禁止只改实现不改文档 |

## 15.2 决策总表

| 编号 | 决策 | 锁定结论 | 影响章节 |
| --- | --- | --- | --- |
| L-1 | 部署 | 自有服务器静态托管为主（Nginx/静态目录），Vercel 与 GitHub Pages 保持兼容；`vite base` 可配置（默认 `/`）；二维码与分享链接运行时用 `location.origin + base` 生成，禁止硬编码域名 | 1.3 C-03/C-06、3.4、10.3、13.5、14.1 D-1 |
| L-2 | AI Key | 支持构建时内置（环境变量）+ 运行时填写覆盖，优先级「运行时 > 构建内置 > 演示」；默认 Provider 仍是演示模式；文档与 UI 必须写明「纯前端内置 Key 会被访问者看到」；提供可选同源代理 endpoint | 1.3 C-03、3.4、4.10、8.5、10.11、13.3、13.5、14.1 D-2 |
| L-3 | MQTT | 预置公共 EMQX（`broker.emqx.io:8084/mqtt`），支持手填自定义 wss，预留自有服务器中继地址占位 | 4.8、10.2、10.3、13.4、14.1 D-3 |
| L-4 | 只读急停 | 只读权限会话允许直接急停，安全优先；急停必须有完整审计 | 10.6、10.8、10.11、14.1 D-4、2.6.2 |
| L-5 | 编辑器表达力 | 放宽为多组并联（单梯级允许多个并联支路），元件上限放宽到 64/梯级、8 组/梯级、8 支路/组，按工业级表达力设计；仍不做嵌套并联 | 4.3、4.11、6.1、6.2、7.7、13.2、14.1 D-5 |
| L-6 | 手机端 | 底部「梯形图」Tab 提供可编辑行式编辑器（元件选择、地址填写、增删元件、增删梯级），与桌面共用同一 `LadderProject` 与 store；触摸目标 ≥44px、无横向溢出、表格/元件行容器内横滚；同时支持按启动/停止等 X 输入信号操作，X 点支持点动与保持两种方式 | 1.3 C-21、5.3、5.9、6.2、6.6、13.2、14.1 D-6 |
| L-7 | 盲盒 5 问 | 强制 X 允许并计入 `forceCount`，复盘标注「靠强制掩盖现象」；含 warning 可开启，存在 error 或 `intentionalErrors` 时禁用；权重 40/25/20/15；手机端不新增只读旁观入口但可参与训练；复盘 JSON 默认携带 `groundTruth` | `feature-fault-blind-box.md` 3.6、5.1、5.4、5.5、6.6、8.7、10.3、11、14.1 D-7 |

## 15.3 逐条落地契约

### 15.3.1 部署（L-1）

1. `vite.config.ts` 只认 `VITE_BASE`，默认 `/`；`GITHUB_PAGES` 旧开关废弃。
2. 自有服务器：`deploy/nginx.conf` 提供 `try_files` SPA 回退、静态资源长缓存、`index.html/sw.js` 不缓存、gzip/brotli、安全响应头。
3. Vercel 与 GH Pages 保留为兼容渠道，不降低自有服务器的验收优先级。
4. 二维码/分享链接统一走 `buildPairUrl(code)`（10.3），在根目录、子目录、GH Pages 三种 base 下均正确。
5. 不引入任何服务端代码；同源代理只约定 endpoint 契约。

### 15.3.2 AI Key（L-2）

1. `keyResolver` 固定优先级：运行时输入 > 构建内置 > 无；Provider 只消费解析结果。
2. 默认 Provider 恒为演示模式，构建内置 Key 不触发自动切换。
3. `source === 'build'` 时设置页与 Copilot 常驻警告：「构建内置 Key 会被访问者看到，请勿用于公开站点」。
4. `proxyUrl` 非空时走同源代理，前端不发送 `Authorization`；代理实现不在本项目范围。
5. Key 不进入项目 JSON、聊天记录、导出、MQTT、SW 缓存与审计日志正文。

### 15.3.3 MQTT（L-3）

1. 默认 broker 常量：`wss://broker.emqx.io:8084/mqtt`，可用 `VITE_MQTT_BROKER_URL` 覆盖。
2. 设置页预设：EMQX 公共 / HiveMQ 公共 / 自有服务器中继（`wss://<your-domain>/mqtt` 占位）/ 自定义。
3. 切换 broker 写 `OperationLog(action='BROKER_CHANGE')`，不含凭据（本项目不使用 broker 账号密码）。

### 15.3.4 只读急停（L-4）

1. `ESTOP` 的权限要求固定为「readonly 也允许」，不因控制权变化而改变。
2. 急停路径：抢占队列 → 输出全 0 → 定时器冻结 → 锁存 → 写 `EmergencyStopRecord` + `OperationLog(ESTOP)`；解除时再写 `RELEASE_ESTOP`。
3. 远程急停 800ms 内未收到 ack，手机端显示红色「急停未确认」并持续重发（10.7）。

### 15.3.5 编辑器表达力（L-5）

1. 数据模型不变，仍用 `parallelGroup` 字符串；同组元件必须连续（I-09），组内每个元件是一条支路。
2. 一个梯级允许多组并联，渲染层按组独立画折线；不做嵌套。
3. 上限：单梯级 64 元件、8 组并联、每组 8 支路、500 梯级、512 变量（I-06）。
4. Diff 粒度仍为 `rungId + slot`；多组并联不改变 Diff 协议，只改变 `elements` 数组内容。

### 15.3.6 手机端编程与输入（L-6）

1. 手机端编辑的是**本机项目**（localStorage），与桌面同模型、同 store、同 action；远程控制 Tab 仍是只读镜像 + 指令，两者不回写。
2. `MobileRungEditor` 提供：元件行、地址输入、增删元件、增删梯级、上下移动、并联/取消并联。
3. 所有命中区 ≥44px；页面无横向溢出；元件行与变量表在容器内横向滚动。
4. `sim.status === 'running'` 时移动端禁止结构编辑，与桌面一致。
5. X 输入支持「点动」「保持」两种模式，模式存 `settings`；点动使用 `pointerdown/pointerup/pointercancel`，避免触摸卡住。
6. 键盘可达性要求同样适用于手机端外接键盘与桌面窄窗口。

### 15.3.7 盲盒 5 问（L-7）

结论与理由以 `feature-fault-blind-box.md` 第 11 节为准。本设计只补充一条界面约束：盲盒状态条、复盘与教练卡必须显式区分「本机强制」与「手机远程强制」，否则「靠强制掩盖现象」的标注无法落地。

## 15.4 工业级质量基线（本轮新增）

| 基线 | 约束编号 | 落地位置 | 验收方式 |
| --- | --- | --- | --- |
| 全局错误边界与异常兜底 | C-15 | 2.6.1；`ErrorBoundary.tsx`；`useSimLoop` try/catch；Provider/Transport 超时 | 人为抛错：单面板崩溃其余可用；扫描异常自动暂停；控制台无未捕获异常 |
| 操作审计日志（含急停） | C-16 | 2.6.2；`logStore.append`；`EmergencyStopRecord` | 抽查 5 条动作；急停后必有 1 条急停记录 + 2 条日志；远程动作带 `commandId/deviceLabel` |
| 数据版本迁移 | C-17 | 2.6.3；4.10 第 8 条；`migrations/` | 旧版本数据可迁移；结构损坏走备份 + 默认项目；高版本只读 |
| 离线可用 | C-18 | 2.6.4；`public/sw.js`；演示 Provider | 断网刷新可打开；编辑/扫描/规则/演示 AI 可用；真实 AI 与 MQTT 显示离线原因 |
| 键盘可达性 | C-19 | 2.6.5；5.9；`SkipLink.tsx` | 仅键盘完成：切梯级、改地址、开弹窗、急停确认、关闭后焦点归还 |
| 性能预算：输入不被阻塞 | C-20 | 2.4 表；2.6.6 | 满配 50ms 档 60s：输入反馈 ≤100ms、无连续长任务、编辑器不掉字 |

## 15.5 本轮就地修改的旧表述

| 原表述（位置） | 新表述 | 原因 |
| --- | --- | --- |
| 「可直接放 Vercel 或 GitHub Pages」（C-03） | 自有服务器静态目录为主，Vercel/GH Pages 兼容 | L-1 |
| 「Vercel（主）或 GitHub Pages（次）」（C-06） | 自有服务器静态托管（主） | L-1 |
| 「两个平台都不需要环境变量；Key 来自界面设置」（3.4） | 增加构建时环境变量表与 Key 优先级 | L-1/L-2 |
| `base: GITHUB_PAGES ? ...`（3.4） | `base: VITE_BASE || '/'` | L-1 |
| 「一行最多 12 个元件、最多 1 组并联、每组 ≤3」（6.1） | 64 元件、8 组、每组 8 支路 | L-5 |
| 「梯级 ≤200、变量 ≤128」（4.11 I-06） | 梯级 ≤500、变量 ≤512 | L-5 |
| 「编辑默认收起，点『编辑』进入」（5.3） | 手机端默认即可编辑的行式编辑器 | L-6 |
| 「手机端只读镜像 / 仅监控」（10.1、13.4 的远程 client 描述） | 手机端=完整编程终端 + 可选远程操作端（远程 client 仍只读镜像） | L-6 |
| 14.1 D-1~D-5 的「本设计建议」 | 改为已拍板结论 | L-1~L-5 |
| 二维码 `https://<origin>/<base>?pair=...` 文本示意 | `buildPairUrl()` 运行时生成 | L-1 |
| 阶段 2 验收「元件数达到 12」 | 「达到 64 / 并联 8 组」 | L-5 |

## 15.6 变更记录

| 日期 | 版本 | 变更 | 影响 |
| --- | --- | --- | --- |
| 2026-12-19 | v1.0 | 初版阶段 0 设计文档 | — |
| 2026-12-19 | v1.1 | 锁定 L-1~L-7；新增 2.6 工业级质量基线、C-15~C-21、6.6 移动端行式编辑器、15 章；就地修正部署/Key/表达力/手机端旧表述 | 实现与验收按本章执行 |

## 15.7 仍存在但**不属于矛盾**的边界

1. 嵌套并联（并联中再并联）仍不支持（7.7）；L-5 只放宽到多组并联。若后续必须支持，需先升级数据模型与 Diff 协议。
2. 同源代理只约定 endpoint，不提供后端实现；没有代理时仍是纯前端直连或演示模式。
3. 手机端「本机编程」与「远程控制镜像」是两条独立路径：手机编辑不会同步回电脑端项目；需要同步时用导出/导入或远程只读镜像演示。
4. 盲盒训练中允许编辑项目，但按 `feature-fault-blind-box.md` 3.8 的指纹规则归档；移动端编辑同样适用，不额外放宽。
5. 二维码/分享链接的真实可达性依赖部署域名与 HTTPS；本地 `localhost` 生成的二维码手机不可扫，验收需用局域网或线上地址。

---

# 附录 A：默认示例项目「电机正反转互锁」定义

```ts
// src/templates/motorForwardReverse.ts（数据契约）
export const motorForwardReverse: ProjectTemplate = {
  id: 'motor-forward-reverse',
  name: '电机正反转互锁',
  description: 'X0 正转启动、X1 反转启动、X2 停止、Y0/Y1 输出互锁、T0 延时',
  scene: 'motor',
  expectedIssues: [],
  create: () => ({ /* 见下 */ }),
};
```

**变量表（9 个）**

| 地址 | 名称 | 类型 | 初值 | 说明 |
| --- | --- | --- | --- | --- |
| X0 | 正转启动 | BOOL | false | 按钮，常开 |
| X1 | 反转启动 | BOOL | false | 按钮，常开 |
| X2 | 停止 | BOOL | false | 按钮，常闭接法（程序里用 NC 触点） |
| Y0 | 正转输出 | BOOL | false | 电机正转接触器 |
| Y1 | 反转输出 | BOOL | false | 电机反转接触器 |
| Y2 | 运行指示 | BOOL | false | 正转持续 3s 后点亮 |
| M0 | 正转运行标志 | BOOL | false | 正转延时到达标志 |
| T0 | 正转延时 | TIME | 0 | 预设 3000ms |
| T1 | 指示延时 | TIME | 0 | 预设 1000ms |

**梯级（4 条）**

| # | 注释 | 元件序列（从左到右） | 说明 |
| --- | --- | --- | --- |
| 0 | 正转启动/自锁/互锁 | `NO X0` ∥ `NO Y0`（pg1） → `NC X2` → `NC Y1` → `COIL Y0` | 自锁 + 停止 + 与反转互锁 |
| 1 | 反转启动/自锁/互锁 | `NO X1` ∥ `NO Y1`（pg2） → `NC X2` → `NC Y0` → `COIL Y1` | 与正转互锁 |
| 2 | 正转延时到达 | `NO Y0` → `TON T0 (3000ms)` → `COIL M0` | 正转持续 3s 置 M0 |
| 3 | 运行指示 | `NO M0` → `TON T1 (1000ms)` → `COIL Y2` | M0 持续 1s 后点亮 Y2 |

**ST 等价代码**（`stGenerator` 的输出基准，也是剧本 2 的期望答案）：

```st
(* 梯级 0：正转 *)
Y0 := (X0 OR Y0) AND NOT X2 AND NOT Y1;
(* 梯级 1：反转 *)
Y1 := (X1 OR Y1) AND NOT X2 AND NOT Y0;
(* 梯级 2：正转延时到达 *)
TON(T0, Y0, 3000ms);
M0 := T0;
(* 梯级 3：运行指示 *)
TON(T1, M0, 1000ms);
Y2 := T1;
```

**单梯级 JSON 示例（导出格式）**

```json
{
  "id": "r-0f3a",
  "index": 0,
  "comment": "正转启动/自锁/互锁",
  "elements": [
    { "id": "e-1", "kind": "NO",  "address": "X0", "slot": 0, "parallelGroup": "pg1" },
    { "id": "e-2", "kind": "NO",  "address": "Y0", "slot": 1, "parallelGroup": "pg1" },
    { "id": "e-3", "kind": "NC",  "address": "X2", "slot": 2 },
    { "id": "e-4", "kind": "NC",  "address": "Y1", "slot": 3 },
    { "id": "e-5", "kind": "COIL","address": "Y0", "slot": 4 }
  ]
}
```

# 附录 B：关键文件与契约索引

| 主题 | 首要文件 | 关联章节 |
| --- | --- | --- |
| 项目/梯级/元件类型 | `src/types/project.ts` | 4.3 |
| 变量类型与地址区 | `src/types/variable.ts` | 4.2、4.4 |
| 仿真状态与扫描结果 | `src/types/sim.ts` | 4.5 |
| AI 卡片与 Diff | `src/types/ai.ts` | 4.7、8.3 |
| 规则与问题 | `src/types/rules.ts` | 4.6、9 |
| 远程协议与日志 | `src/types/remote.ts`、`src/remote/protocol.ts` | 4.8、10 |
| 适配器 | `src/adapters/PLCAdapter.ts` | 11 |
| store 与订阅 | `src/store/createStore.ts`、`hooks.ts` | 5.6 |
| 扫描引擎 | `src/engine/scanCycle.ts`、`timers.ts` | 7 |
| 持久化 key | `src/store/persistence.ts` | 4.10 |
| AI Key 解析 | `src/ai/keyResolver.ts` | 8.5、15.3.2 |
| 二维码/分享链接 | `src/features/remote/qrUrl.ts` | 10.3、15.3.1 |
| 移动端行式编辑 | `src/features/ladder/MobileRungEditor.tsx` | 5.3、6.6 |
| 错误边界 | `src/components/common/ErrorBoundary.tsx` | 2.6.1 |
| 离线缓存 | `public/sw.js` | 2.6.4 |
| 自有服务器部署 | `deploy/nginx.conf` | 3.4、13.5 |
| 主题令牌 | `src/styles/tokens.css` | 1.4、5.8 |
| 阶段计划 | 本文档第 13 章 | 13 |
| 决策锁定 | 本文档第 15 章 | 15 |

---

**文档结束。** 本文件为阶段 1~6 启动前的唯一设计依据；任何与实现冲突的细节，以本文档为准，先改文档再改代码。

