# LadderMind AI · QA 验收线使用手册

> 这条线解决一个问题：**每个阶段改完，怎么用同一条命令证明“没有变坏、可以进入下一阶段”**。
> 配套报告：[qa-report.md](qa-report.md)。

## 1. 一键运行

```bash
cd /workspace/LadderMind-AI
npm install            # 首次：会安装 puppeteer-core（仅 devDependency）
npm run qa             # 构建 → vite preview(4175) → 无头 Chrome 全量检查
```

- 端口固定 **4175**（刻意避开 `npm run dev` 的 5173）；若被占用，先停掉旧进程再跑。
- 命令会**先执行 `npm run build`**（含 `tsc --noEmit` 与 `vite build`），再启动 `vite preview` 驱动无头浏览器。
- 退出码：存在「阻断 / 严重」级 FAIL 时为 `1`，否则为 `0`，可直接接到 CI / pre-push。

可选环境变量：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `QA_PORT` | `4175` | 预览服务端口 |
| `QA_OUT_DIR` | `/workspace/qa-screenshots` | 证据根目录 |
| `CHROME_PATH` | 自动探测 | 指定的 Chrome/Chromium **可执行文件**路径 |

## 2. 浏览器依赖方式（为什么是 puppeteer-core + 系统 Chrome）

- `package.json` 只加了 **`puppeteer-core`**（devDependency）。它不下载浏览器，不会把 Chrome 打进生产包，也不影响 `dependencies` 里的 `react` / `react-dom`。
- 启动时按顺序探测可执行文件：
  `CHROME_PATH` → `/opt/google/chrome/chrome` → `/usr/bin/google-chrome` → `/usr/bin/chromium` → macOS / Windows 常见路径。
- 探测时会读取文件头，**跳过 shell 包装脚本**。例如本机的 `/usr/local/bin/google-chrome` 是一个转发脚本，直接传给 puppeteer 会报
  `Cannot open managed browser: Browser entrypoint accepts URLs/files, not Chrome launch flags`；真正的二进制在 `/opt/google/chrome/chrome`。
- 如果换一台机器没有 Chrome：`export CHROME_PATH=/path/to/chrome` 即可；仍找不到会把 `QA-S1` 标为阻断并退出。
- 不选完整版 `puppeteer` 的原因：它会在 `npm install` 时额外下载 ~150MB 浏览器，对纯静态项目属于不必要的体积与网络风险。

## 3. 输出与证据

每次运行生成一个时间戳目录：

```text
/workspace/qa-screenshots/<YYYYMMDD-HHmmss>/
├─ desktop-1366x768.png      # 桌面四窗口
├─ compact-1200x800.png      # 紧凑布局
├─ mobile-390x844-01-ladder.png
├─ ...
└─ qa-result.json            # 每项检查的状态、严重度、detail、evidence
```

- 控制台逐项打印 `PASS / FAIL / WARN / SKIP` 与一句话证据，最后输出汇总和未通过清单。
- `qa-result.json` 里 `results[]` 每项包含：`id / group / title / status / severity / detail / evidence`，`evidence` 里是选择器、包围盒、截图路径、错误原文等可复查材料。
- 截图是验收报告的一部分：即使页面白屏也会归档，作为“当前构建不可用”的证据。

## 4. 检查项清单

严重度：**阻断** = 无法构建/白屏/无法交付；**严重** = 明确违反设计约束或演示路径不可用；**一般** = 体验问题；**建议** = 记录即可。

### 4.1 构建与类型

| ID | 检查项 | PASS 判定 |
| --- | --- | --- |
| QA-B1 | `tsc --noEmit` | `npm run build` 退出码 0；否则记录全部 `error TSxxxx` 原文 |
| QA-B2 | `vite build` 产出 `dist` | 打包成功；tsc 失败但 vite 成功时会改用 `vite build` 的最新产物继续检查，并在 detail 标注 |
| QA-B3 | 产物体积 | 列出 JS/CSS 原始与 gzip；首屏 JS gzip < 260KB（design.md 2.4）。构建失败时 `dist` 可能陈旧 → 降级 WARN |

### 4.2 运行时健康

| ID | 检查项 | PASS 判定 |
| --- | --- | --- |
| QA-S0 | preview/dev 服务就绪 | 40s 内 `http://127.0.0.1:4175/` 返回 200 |
| QA-S1 | 找到可执行 Chrome | 文件头为 ELF/PE/Mach-O |
| QA-R1 | React 挂载 | 存在 `.lm-shell` |
| QA-R2 | 控制台无 error | `console.error` 数量为 0 |
| QA-R3 | 控制台无 warning | warning 记为 WARN（不阻断） |
| QA-R4 | 无未捕获异常 | `pageerror` 数量为 0 |
| QA-R5 | 资源无 404/失败 | 无 `requestfailed`、无 4xx/5xx 响应 |

### 4.3 布局

| ID | 检查项 | PASS 判定 |
| --- | --- | --- |
| QA-L1 | 页面级横向滚动 | 1440/1366/1200/900/899/768/414/375 下 `scrollWidth ≤ clientWidth` |
| QA-L2 | 容器级横向溢出 | `.lm-panel__body`、`.lm-ladder`、`.lm-sim`、`.lm-vars` 等无溢出；自身 `overflow-x:auto/scroll` 的容器（变量表、梯级列表、Copilot 消息区）按设计豁免 |
| QA-L3 | 文本未越出视口 | 非滚动容器内的可见文本 `rect` 都在视口内 |
| QA-L4 | 文本无意外重叠 | 可见文本两两包围盒相交面积 ≥ 较小元素的 12% 即报；已排除父子/祖孙关系、`position:absolute/fixed` 的刻意叠层、`aria-hidden` 子树，以及被 `overflow` 祖先裁掉的不可见部分 |
| QA-L5 | 文本无硬截断 | 不存在 `scrollWidth > clientWidth` 且自身与 4 层内祖先都没有 `text-overflow:ellipsis`、也不是滚动容器的元素 |
| QA-L6 | 触摸目标 | 899/414/375 下所有可点元素（button/a/input/textarea/select/role=button/tab/menuitem）可见命中区 ≥44×44，去重列出 |
| QA-L7 | 1366 四区断言 | 左编辑器 / 右上仿真 / 右下 Copilot / 底部变量表都在视口内且宽高 > 0 |
| QA-L8 | 移动 Tab 布局 | <900px 出现 `.lm-shell--mobile`、`.lm-mobile-main`、5 个 `.lm-tabbar [role=tab]`；内容底部 ≤ 底栏顶部；底栏不超出视口 |
| QA-L9 | 紧凑布局四区存在 | 1200px 下四区 DOM 均渲染（允许纵向滚动） |
| QA-L10 | 移动端 5 Tab 可切换 | 逐个点击后 `.lm-mobile-main[data-tab]` 与 Tab 匹配，且页面无横向滚动 |

### 4.4 功能冒烟

| ID | 检查项 | PASS 判定 |
| --- | --- | --- |
| QA-F1 | 四个示例场景刷新四区 | 每个模板切换后：项目名 = 模板名；`.lm-rung` 数 = 标题梯级数；变量行数 = 标题变量数；Copilot 面板仍挂载；出现成功 Toast |
| QA-F2 | 运行控制 | 复位→待机、运行→运行中、暂停→已暂停、单步→已暂停且扫描计数 +1、复位→待机且计数归零 |
| QA-F3 | 变量表搜索 | 输入 `X0` 后行数减少且每行地址/名称都含 `x0` |
| QA-F4 | 变量表区筛选 | 点「X 输入」后每行都是 `.lm-addr--x` 且行数 > 0 |
| QA-F5 | X 点动 → Y 联动 | 默认场景运行态按下 X0：X0=1 且 Y0 为真；松开 X0：X0=0 且 Y0 为假（变量表同步） |
| QA-F6 | 非法 JSON 导入 | 提示包含「导入失败」，项目名不变，无新异常，页面仍挂载 |
| QA-F7 | 默认场景启动链路 | 默认「电机正反转互锁」运行态按下 X0，Y0 吸合（三分钟演示与诊断剧本的前提） |

### 4.5 可访问性基础项

| ID | 检查项 | PASS 判定 |
| --- | --- | --- |
| QA-A1 | 图片 alt | 所有 `<img>` 有 `alt` 属性 |
| QA-A2 | 可点元素有名称 | button / `[role=button]` / `a[href]` 具备 `aria-label`、`aria-labelledby`、文本或 `title` |
| QA-A3 | 表单控件有 label | 有 `label[for]`、被 `<label>` 包裹，或 `aria-label`/`aria-labelledby` |
| QA-A4 | 焦点可见 | 键盘 Tab 遍历 26 次，每个焦点元素自身或直接父级有 outline / box-shadow 焦点样式（`.lm-search:focus-within` 也算） |

### 4.6 截图归档

| ID | 检查项 | 产物 |
| --- | --- | --- |
| QA-S2 | 截图归档 | `desktop-1366x768.png`、`compact-1200x800.png`、`mobile-390x844-01..05-<tab>.png` |

## 5. 阶段准入门槛（必须每次执行）

> 原则：**每个阶段完成后必须先过 QA，再进入下一阶段**。报告未更新 = 阶段未完成。

### 5.1 放行必须 PASS（硬门槛）

以下任意一项 FAIL，**不得进入下一阶段**：

- 构建：`QA-B1`、`QA-B2`
- 运行时：`QA-R1`、`QA-R2`、`QA-R4`、`QA-R5`
- 布局：`QA-L1`、`QA-L6`、`QA-L7`、`QA-L8`、`QA-L10`
- 功能：`QA-F1`、`QA-F2`、`QA-F5`、`QA-F6`、`QA-F7`
- 可访问性：`QA-A2`、`QA-A3`

### 5.2 允许带问题放行（需登记）

- `QA-L4` / `QA-L5` / `QA-L2` / `QA-L3`（重叠与截断）：必须在 `docs/qa-report.md` 登记编号、截图、修复 owner，且不得出现在“演示主路径”上；下一阶段结束前必须关闭。
- `QA-R3`（warning）、`QA-B3`（体积超标）、`QA-A1`、`QA-A4`、`QA-L9`：登记即可，不阻塞，但不允许连续两个阶段不处理。

### 5.3 阶段收尾动作

1. `npm run qa`，确认硬门槛全 PASS；
2. 把新的 `qa-result.json` 时间戳与统计写进 `docs/qa-report.md`；
3. 若有未关闭的一般/建议项，写清 owner 与文件路径；
4. 提交时附上本次截图目录路径，便于复查。

## 6. 已知限制与注意事项

1. **并发编辑会让结果“错位”**：QA 的浏览器检查针对“构建那一刻的源码产物”。若其它会话正在改 `src/`，可能出现 `tsc` 报错、`dist` 与源码不一致、白屏等情况。请在**代码稳定点**运行，并把报告时间戳写清楚；同一提交上重跑应得到一致结果。
2. **构建降级策略**：`tsc` 失败但 `vite build` 成功时，脚本会用最新产物继续跑运行时检查（`QA-B1` FAIL、`QA-B2` PASS，并在 detail 标注）；两者都失败时降级到 `vite dev` 并标记 `QA-B2` FAIL。
3. **重叠检测是启发式**：12% 面积阈值、排除绝对定位与父子关系，可能漏掉“视觉上叠但盒模型不叠”的情况（如 canvas 绘制、负 margin 视觉错位）；发现漏报请补进脚本并在报告里注明。
4. **触摸目标按元素自身盒模型计算**：伪元素扩展的命中区不会被计入；若某控件靠 `::before` 扩大点击区，请改为真实 padding 或写明豁免。
5. **截图归档在 `/workspace/qa-screenshots/`**，属于用户可见产物目录；脚本不会修改 `src/`、`docs/design.md` 等设计文档。
6. **无障碍仅覆盖基础项**：不含对比度、屏幕阅读器朗读顺序、ARIA 角色合法性；这些留到专项检查。

## 7. 常见问题

| 现象 | 原因 / 处理 |
| --- | --- |
| `EADDRINUSE :4175` | 上一次 preview/dev 没退出；停掉占用进程后重跑 |
| `Cannot open managed browser...` | `CHROME_PATH` 指向了包装脚本；改用真实二进制（如 `/opt/google/chrome/chrome`） |
| `QA-R1 FAIL` 且 body 为空 | 运行时模块导入错误；看 `qa-result.json` 的 `logs.pageErrors` 原文，先修构建 |
| `QA-L4` 报交叠但肉眼看不出 | 看 `evidence[].a/b.rect` 与 `ratio`；若是刻意叠层，把该选择器加入 `run-qa.mjs` 的排除规则并注明原因 |
| 想只看某一层 | 直接查看 `qa-result.json`，按 `group` 过滤；截图在输出目录 |
