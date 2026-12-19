# 旧数据兼容性报告

生成时间：2026-12-19T07:54:55.435Z

| 断言 | 结果 | 证据 |
| --- | --- | --- |
| v2 旧文件导入成功 | PASS | 4 梯级 / 9 变量，迁移提示 1 条 |
| 旧文件梯级与地址完整 | PASS | X0,X2,Y1,Y0,X1,X2,Y0,Y1,Y0,T0,T0,Y2 |
| 旧地址按 I/Q/M 显示（X0→I0.0 / Y0→Q0.0 / M0→M0.0 / T0→T0） | PASS | I0.0 / Q0.0 / M0.0 / T0 |
| 项目模型版本升级到当前版本 | PASS | schemaVersion=3 |
| 导出升级为 v4 并写 addressConvention + pous | PASS | file v4 / convention=iec / pous=1 / 地址 X0,X2,Y1,Y0 |
| 旧项目迁移后自动获得 PROGRAM MAIN（多 POU 模型） | PASS | pous=1 / kind=PROGRAM / 名称 MAIN |
| v1 扁平文件自动迁移 | PASS | migratedFrom=1，文件版本 v1 已自动迁移到 v4 |
| I/Q 写法导入后落成规范地址 | PASS | X0,X1,Y0 / X0,X1,Y0,M0 |
| I/Q 项目写入 store 后归一化（AI Diff 通道） | PASS | X0,X1,Y0 / X0,X1,Y0,M0 |
| 旧并联组（无 parallelBranch）保持可渲染 | PASS | R1 第 3 元件 group=forward-reverse，parallelGroup=undefined |
| 未知字段忽略 / 缺字段补默认 | PASS | 项目名 额外字段，梯级 1 |

> 地址约定：内部规范地址 X/Y/M/T/C；显示默认 I/Q/M（X0↔I0.0、Y0↔Q0.0、M0↔M0.0、T0↔T0），可在顶栏切换为 X/Y。
