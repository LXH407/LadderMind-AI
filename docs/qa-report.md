# LadderMind AI · QA 体检报告

> 由自动验收线 `npm run qa` 生成；使用方式与准入门槛见 [qa-checklist.md](qa-checklist.md)。
> 最终快照：**2026-12-19 01:50:30（Asia/Shanghai）**
> 被测代码：`/workspace/LadderMind-AI`；采集期间 `src/` 有其它会话并行修改，过程快照见第 5 节。

## 0. 结论速览

| 指标 | 结果 |
| --- | --- |
| `npm run build` | **PASS**（6.6s，tsc 0 error + vite build 成功） |
| 运行时 | **PASS**：无 console error/warning、无未捕获异常、无 404/失败请求 |
| 检查统计 | **PASS 28 / FAIL 4 / WARN 0 / SKIP 0**（共 32 项） |
| 阻断项 | **0** |
| 严重项 | **1**（移动端 3 类控件触摸目标 <44×44） |
| 一般项 | **2**（900px 顶栏溢出裁切、远程日志时间戳硬截断） |
| 产物体积 | JS 735.9KB / **gzip 231.4KB**；CSS 69.7KB / gzip 10.5KB（预算 260KB，余量约 28KB） |

**阶段结论：暂不放行。** 阻断级（构建、挂载、运行时、四区布局、核心功能）全部 PASS；但硬门槛里 `QA-L6`（触摸目标）仍是严重级 FAIL，另有 2 个一般项。修完 S-01 的三处 44×44、并清掉 M-01/M-02 后，即可满足 [qa-checklist.md](qa-checklist.md) 的放行条件。

证据目录：`/workspace/qa-screenshots/20261218-175030/`（`qa-result.json` + 7 张截图）
复现命令：`cd /workspace/LadderMind-AI && npm run qa`

---

## 1. 严重（Critical）

### S-01 移动端 3 类可点击控件命中区小于 44×44（违反设计约束 C-09）

- **复现路径**：
  1. `npm run qa`，或在浏览器把视口切到 899 / 414 / 375；
  2. 顶栏右侧「配对」芯片、移动端「远程控制」页的场景下拉、「变量监控」里的「置 1」按钮；
  3. DevTools 量测命中区。
- **证据**（`qa-result.json` → `QA-L6`，三档宽度去重）：

  | 选择器 | 可访问名称 | 实测尺寸 | 所在位置 |
  | --- | --- | --- | --- |
  | `.lm-topbar__remote-chip` | 打开手机远程配对 | 66 × **22** | 移动端顶栏 |
  | `.lm-vscroll__toggle` | 置 1（变量强制） | 56 × **34** | 远程控制页变量列表 |
  | `.lm-remote__select` | 选择场景… | 130 × **40** | 远程控制页场景下拉 |

- **影响**：手机上点按容易误触/点不中，直接违反 `docs/design.md` 的 C-09「移动端所有可点击元素命中区 ≥44×44」；远程控制是演示主路径之一。
- **修复建议**：
  1. `.lm-topbar__remote-chip`（`src/features/remote/remote.css:973` 附近）在 `@media (max-width:899px)` 下把 `min-height` 提到 44px，或改为 44×44 图标按钮；
  2. `.lm-vscroll__toggle`（`src/features/remote/remote.css:291` 附近）的 `height:34px` 改为 `min-height:44px`（横向已有 56px，可保持）；
  3. `.lm-remote__select`（`src/features/remote/remote.css:141` 附近）的 `height:40px` 改为 44px；
  4. 修完以 `npm run qa` 的 `QA-L6` PASS 为准，并复查 375/414/899 三档。
- **对应文件**：`src/features/remote/remote.css`、`src/components/layout/TopBar.tsx`、`src/features/remote/RemotePanel.tsx`

---

## 2. 一般（Minor）

### M-01 900px 宽度下顶栏横向溢出 19px，主题按钮被裁到视口外

- **复现路径**：视口设为 **900×800**（紧凑布局下边界）→ 观察顶栏最右侧「浅色」按钮。
- **证据**（`QA-L2` / `QA-L3`）：
  - `.lm-topbar` `scrollWidth 919 / clientWidth 900`（溢出 19px）；`.lm-shell` 同样 919，且 `overflow-x: hidden`，所以页面没有横向滚动条，但内容被裁掉；
  - `.lm-btn__label`「浅色」`left=880, right=906`，超出 900 视口 6px。
- **影响**：900–1000px 窗口下顶栏右侧操作（主题切换）显示不全、点击热区被裁；该区间正好是平板/小笔记本常用宽度。
- **修复建议**：在 `@media (min-width:900px) and (max-width:1100px)` 内收敛顶栏：隐藏「已保存」文案与项目分类徽标（已有的紧凑规则可下移断点）、把「配对」收进「示例场景」同级菜单，或给 `.lm-topbar__center` 允许收缩；改完用 `QA-L1~L3` 复核。
- **对应文件**：`src/components/layout/TopBar.tsx`、`src/styles/layout.css`（`.lm-topbar` 与 `@media (min-width:900px) and (max-width:1365px)` 段）

### M-02 移动端远程日志时间戳被硬截断（无省略号）

- **复现路径**：390×844 → 远程控制 Tab → 连接日志区，观察每行左侧时间。
- **证据**（`QA-L5`）：`.lm-logline__time` 文本 `01:50:39`，`scrollWidth 58 > clientWidth 54`，且没有 `text-overflow: ellipsis`。
- **影响**：时间末位被切掉，日志可追溯性下降；属于“内容被裁但无任何提示”的硬截断。
- **修复建议**：给 `.lm-logline__time` 设 `flex: none; width: auto;`（或至少 `min-width: 60px`），或对日志行改 `grid-template-columns: 60px 1fr`；不要用固定 54px 宽。
- **对应文件**：`src/components/remote/ConnectionLogList.tsx`、`src/features/remote/remote.css:348`

---

## 3. 建议（Info）

- **I-01 体积余量**：首屏 JS gzip 231.4KB，距 260KB 预算只剩约 28KB。本轮新增 AI Provider / 远程会话后原始体积已到 735.9KB。后续再引入模型 SDK、二维码等，建议先做动态 `import()` 拆包，否则很快超预算（design.md 2.4）。
- **I-02 顶栏信息密度**：1366 下项目名已出现省略号（“电机正反…”），900px 更紧。建议把「配对 / 导入 / 导出」在窄屏收进「更多」菜单，把空间留给项目名与运行状态。
- **I-03 变量表没有 X 点动入口**：本轮“X 输入切换是否影响 Y”落在仿真面板的 X 按钮上验证；变量表只有「监控中/未监控」。若产品希望变量表也能点动 X，需要单独开需求（当前设计写明阶段 2 开放）。
- **I-04 移动端远程页底部提示条**：390×844 截图里「本地演示（无对端）」横条贴底且下半部分被裁（见 `mobile-390x844-05-remote.png`）。自动项未覆盖，建议人工复查该提示条的高度/安全区。
- **I-05 QA 自身口径**：文本重叠检查已改为“裁剪感知”（被 `overflow` 祖先裁掉的部分不参与两两比较），此前快照中的 18 处交叠主要是滚动区域外的不可见内容，属于误报；最终快照 `QA-L4` 为 PASS。

---

## 4. 本轮通过项（回归基线）

| 维度 | 通过内容 |
| --- | --- |
| 构建 | `npm run build` 0 error；tsc 与 vite build 均成功；JS gzip 231.4KB < 260KB |
| 运行时 | `.lm-shell` 正常挂载；console error/warning = 0；未捕获异常 = 0；404/失败请求 = 0 |
| 布局 | 1440/1366/1200/900/899/768/414/375 均无页面级横向滚动；文本未被推出视口（除 M-01 的 900px 例外）；主要面板容器无溢出 |
| 关键布局 | 1366×768 四区齐全且在视口内；899/768/414/375 均切换移动 Tab 布局，底栏不遮挡内容；1200 紧凑布局四区仍在；移动端五个 Tab 可切换 |
| 触摸目标 | 仅 S-01 的 3 类不达标，其余全部 ≥44×44 |
| 功能冒烟 | 四个示例场景切换后梯级数/变量数/项目名/Toast 同步；运行/暂停/单步/复位状态与扫描计数正确；变量表搜索 6→1、X 区筛选 6→2；默认场景 X0 按下 Y0=1、松开 Y0=0；导入非法 JSON 仅提示且项目不变 |
| 可访问性 | 图片 alt 齐全；按钮/链接均有可访问名称；表单控件均有 label；Tab 26 次焦点全部可见 |

---

## 5. 过程快照（并行开发期间，均已恢复）

采集期间 `src/` 同时被其它会话修改，QA 记录了三次“中间态”，用于说明为什么必须把 QA 作为每次提交的硬门槛：

| 时间 | 构建 | 页面 | 统计 | 原因与原文 |
| --- | --- | --- | --- | --- |
| 01:43:58 | tsc 1 error / vite 成功 | 正常 | 28 PASS / 4 FAIL | `PlantAnimation.tsx(1,62): Cannot find module '../../../types'`（少一级 `../`）；布局重叠为裁剪误报，修正检测后消失 |
| 01:45:52 | tsc 7 error / vite 失败 | 白屏 | 7 PASS / 5 FAIL / 20 SKIP | `demoReplies.ts` 未导出 `buildCopilotReply`，dev 与 build 同时失败 |
| 01:47:41 | tsc 6 error / vite 失败 | 白屏 | 5 PASS / 5 FAIL / 1 WARN / 21 SKIP | `src/ai/rulesAdapter.ts:40:87 ERROR: Cannot use "||" with "??" without parentheses`，dev 模块返回 500 |
| **01:50:30** | **全部通过** | 正常 | **28 PASS / 4 FAIL** | 上述错误均已被并行会话修复 |

> 结论：类型与打包错误在并行开发中出现频率很高，且会直接导致白屏。阶段门禁必须要求 `QA-B1`、`QA-B2`、`QA-R1` 全绿后再看其它结论。
>
> 另外，早先快照里“梯形图线圈得电但变量表 Y0 为 0”的现象在 01:50:30 快照中已无法复现（`QA-F5`/`QA-F7` 均 PASS），判定为中间态构建产物错位，不是稳定缺陷。

---

## 6. 建议的修复顺序

1. **S-01**：补齐 3 个移动端控件的 44×44 命中区（`remote.css` 三处），`QA-L6` 归零。
2. **M-01**：收敛 900–1100px 顶栏，消除 19px 溢出与「浅色」裁切（`TopBar.tsx` + `layout.css`），`QA-L1/L2/L3` 归零。
3. **M-02**：修远程日志时间列宽度（`ConnectionLogList.tsx` + `remote.css`），`QA-L5` 归零。
4. 关注 **I-01** 体积余量；下一次功能合入前评估拆包。
5. 每步完成后重跑 `npm run qa`，按 [qa-checklist.md](qa-checklist.md) 的硬门槛决定是否进入下一阶段。
