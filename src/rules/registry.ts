/**
 * 规则注册表：规则以「注册」方式接入，新增规则不需要改动本文件的主流程。
 * 运行顺序 = 注册顺序；结果排序 = error → warning → info，同级别按梯级序号升序。
 *
 * 统一形态（docs/design.md §12 第 1 项）：`registerRule / listRules / getRule`。
 *
 * 新增一条规则的最小步骤（5 行内）：
 * 1. 新建 `src/rules/xxx.ts`：`export const xxx: RuleDefinition = { id, name, severity, description, check(ctx) { … } }`；
 * 2. 在 `src/rules/index.ts` 里 `import { xxx } from './xxx'`；
 * 3. 调一次 `registerRule(xxx)`；
 * 4. 如需一键修复，在定义里加 `fixer(issue, project)`，规则引擎会自动挂到 `issue.fix`；
 * 5. 完成——Copilot / 诊断面板只遍历 `listRules()`，不需要改 UI 或 AI 主流程。
 */
import type {
  IssueSeverity,
  LadderProject,
  RuleContext,
  RuleDefinition,
  RuleIssue,
  Variable,
} from '../types';
import { buildAddressIndex, buildRungByElementId, buildVariableByAddress } from './helpers';
import { allPouRungs, getPous } from '../project/pous';

const rules = new Map<string, RuleDefinition>();

const SEVERITY_ORDER: Record<IssueSeverity, number> = {
  error: 0,
  warning: 1,
  info: 2,
};

/** 注册一条规则；id 重复时后者覆盖前者并给出警告 */
export function registerRule(rule: RuleDefinition): void {
  if (rules.has(rule.id)) {
    console.warn(`[rules] 规则 id 重复，后者覆盖前者：${rule.id}`);
  }
  rules.set(rule.id, rule);
}

/** 列出全部已注册规则（注册顺序 = 运行顺序） */
export function listRules(): RuleDefinition[] {
  return Array.from(rules.values());
}

/** 按 id 取规则（用于「只跑某条规则」或文档生成） */
export function getRule(id: string): RuleDefinition | undefined {
  return rules.get(id);
}

/** 构建只读运行上下文（含预建索引，规则无需重复遍历） */
export function createRuleContext(
  project: LadderProject,
  variables?: Variable[],
  simValues?: Record<string, boolean | number>,
): RuleContext {
  const effectiveVariables = variables ?? project.variables;
  // 规则 / 诊断扫描全部 POU 的梯形图体（不再只看 MAIN）；MAIN 的镜像 rungs 不重复计入。
  const scanRungs = allPouRungs(project);
  const scanProject: LadderProject = {
    ...project,
    variables: effectiveVariables,
    rungs: scanRungs.length > 0 ? scanRungs : project.rungs,
  };
  return {
    project: scanProject,
    simValues,
    variables: effectiveVariables,
    addressIndex: buildAddressIndex(scanProject),
    rungByElementId: buildRungByElementId(scanProject),
    variableByAddress: buildVariableByAddress(effectiveVariables),
    now: new Date().toISOString(),
  };
}

function sortIssues(issues: RuleIssue[]): RuleIssue[] {
  return issues.sort((left, right) => {
    const bySeverity = SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity];
    if (bySeverity !== 0) return bySeverity;
    const byRung = (left.rungIndex ?? Number.MAX_SAFE_INTEGER) - (right.rungIndex ?? Number.MAX_SAFE_INTEGER);
    if (byRung !== 0) return byRung;
    return left.id.localeCompare(right.id);
  });
}

/** 在给定上下文上执行全部已注册规则（单条规则异常不影响其它规则） */
export function runRulesInContext(context: RuleContext): RuleIssue[] {
  const issues: RuleIssue[] = [];
  const rungPou = new Map<string, { id: string; name: string }>();
  for (const pou of getPous(context.project)) {
    for (const rung of pou.rungs) rungPou.set(rung.id, { id: pou.id, name: pou.name });
  }
  for (const rule of rules.values()) {
    try {
      const produced = rule.check(context);
      for (const issue of produced) {
        let fix = issue.fix;
        if (!fix && rule.fixer) {
          try {
            fix = rule.fixer(issue, context.project);
          } catch (error) {
            console.warn(`[rules] 规则 ${rule.id} 的修复器执行失败：${issue.id}`, error);
          }
        }
        const pou = issue.rungId ? rungPou.get(issue.rungId) : undefined;
        issues.push({
          ...issue,
          pouId: issue.pouId ?? pou?.id,
          pouName: issue.pouName ?? pou?.name,
          fix,
          detectedAt: issue.detectedAt ?? context.now,
        });
      }
    } catch (error) {
      console.warn(`[rules] 规则 ${rule.id} 执行失败，已跳过`, error);
    }
  }
  return sortIssues(issues);
}

/**
 * 规则引擎统一入口。
 * @param project 当前项目（只读）
 * @param variables 变量表快照，缺省取 project.variables
 * @param simValues 可选仿真状态（供死逻辑等规则使用）
 */
export function runRules(
  project: LadderProject,
  variables?: Variable[],
  simValues?: Record<string, boolean | number>,
): RuleIssue[] {
  return runRulesInContext(createRuleContext(project, variables, simValues));
}

/** 兼容旧入口：复用调用方已建好的索引上下文 */
export function runAllRules(context: RuleContext): RuleIssue[] {
  if (context.addressIndex && context.rungByElementId && context.variableByAddress) {
    return runRulesInContext({ ...context, now: context.now ?? new Date().toISOString() });
  }
  return runRules(context.project, context.variables ?? context.project.variables, context.simValues);
}
