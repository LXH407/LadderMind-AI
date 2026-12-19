/**
 * ST 体规则（补上「规则引擎只扫 MAIN」的已知缺口）：
 * - `st-address-declared`：ST 体中直接引用的 X/Y/M/T/C/IW/QW/MW 地址必须在变量表声明；
 * - `st-unused-variable`：ST POU 的局部变量声明后从未被读取 / 写入。
 *
 * 说明：盲盒注入仍只针对可注入的梯形图梯级；ST 体不在注入范围内（UI 会明确提示）。
 */
import type { LadderProject, RuleContext, RuleDefinition, RuleIssue } from '../types';
import { getPous, stBodyPous } from '../project/pous';
import { resolveAddress } from '../ir/addressSpace';
import { scanStCode } from './stScan';

export const stAddressDeclaredRule: RuleDefinition = {
  id: 'st-address-declared',
  name: 'ST 地址未声明',
  severity: 'error',
  description: 'ST 体中引用的 X/Y/M/T/C/IW/QW/MW 地址必须先在变量表声明，否则仿真会忽略该地址。',
  check(context: RuleContext): RuleIssue[] {
    const issues: RuleIssue[] = [];
    const seen = new Set<string>();
    for (const pou of stBodyPous(context.project)) {
      const scan = scanStCode(pou.stCode ?? '');
      if (!scan.parsed) continue;
      for (const ref of scan.refs) {
        if (ref.path.length !== 1) continue;
        const resolved = resolveAddress(ref.root);
        if (!resolved) continue;
        if (context.variableByAddress?.has(resolved.canonical)) continue;
        const key = `${pou.id}:${resolved.canonical}:${ref.range.start.line}`;
        if (seen.has(key)) continue;
        seen.add(key);
        issues.push({
          id: `st-address-declared:${pou.id}:${resolved.canonical}:${ref.range.start.line}`,
          ruleId: 'st-address-declared',
          severity: 'error',
          title: `ST 地址未声明：${resolved.canonical}`,
          description: `${pou.name} 的 ST 体第 ${ref.range.start.line} 行第 ${ref.range.start.column} 列引用了地址 ${ref.root}，但变量表没有 ${resolved.canonical}；该地址的读写会被仿真忽略。`,
          suggestion: `在变量表新增 ${resolved.canonical}，或把 ST 中的地址改成已声明变量。`,
          address: resolved.canonical,
          pouId: pou.id,
          pouName: pou.name,
        });
      }
    }
    return issues;
  },
};

export const stUnusedVariableRule: RuleDefinition = {
  id: 'st-unused-variable',
  name: 'ST 未使用变量',
  severity: 'info',
  description: 'ST POU 的 VAR / VAR_TEMP / VAR_INPUT 声明后未被引用，通常是重构残留。',
  check(context: RuleContext): RuleIssue[] {
    const issues: RuleIssue[] = [];
    for (const pou of stBodyPous(context.project)) {
      const scan = scanStCode(pou.stCode ?? '');
      if (!scan.parsed) continue;
      const used = new Set<string>([...scan.refs.map((ref) => ref.root), ...scan.assigned, ...scan.calls]);
      for (const variable of pou.variables) {
        if (variable.section === 'VAR_OUTPUT') continue; // 输出供调用方使用，不算未使用
        const upper = variable.name.trim().toUpperCase();
        if (!upper || used.has(upper)) continue;
        issues.push({
          id: `st-unused-variable:${pou.id}:${upper}`,
          ruleId: 'st-unused-variable',
          severity: 'info',
          title: `ST 未使用变量：${pou.name}.${variable.name}`,
          description: `${pou.name} 的 ST 体声明了「${variable.name} : ${variable.type}」，但代码中从未读取或写入；该变量会一直保持初值。`,
          suggestion: '删除未使用的声明，或在 ST 体中补充使用；如果是有意保留的接口，请移到 VAR_OUTPUT 并补注释。',
          pouId: pou.id,
          pouName: pou.name,
          address: `${pou.name}.${variable.name}`,
        });
      }
    }
    return issues;
  },
};

/** 供规则注册表与测试使用：所有 ST 体 POU */
export function stPousOf(project: LadderProject) {
  return getPous(project).filter((pou) => pou.bodyKind === 'st');
}
