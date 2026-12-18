/**
 * 规则引擎适配层。
 *
 * 设计边界（docs/design.md §8.4 / §9.4）：规则是**确定性来源**，AI 只负责解释与建议。
 * 当 `src/rules` 提供 runRules / RuleIssue 时直接复用；若该模块尚未落地（空实现），
 * 这里会返回空数组，Copilot 仍能给出通用解释，不会白屏。
 *
 * 替换点：本文件的 `runProjectRules` 是唯一入口，规则模块升级后只需改这一处。
 */
import { runRules } from '../rules';
import type { DiagnosisCard, IssueSeverity, LadderProject, RuleIssue } from '../types';
import { normalizeDiff } from './diffBuilder';
import { createId } from '../utils/id';
import { nowIso } from '../utils/time';

/** 调用确定性规则引擎（异常时降级为空结果，绝不阻塞对话） */
export function runProjectRules(
  project: LadderProject,
  simValues?: Record<string, boolean | number>,
): RuleIssue[] {
  try {
    return runRules(project, project.variables, simValues);
  } catch (error) {
    console.warn('[ai] 规则引擎执行失败，本次诊断降级为通用解释', error);
    return [];
  }
}

export function countBySeverity(issues: RuleIssue[]): Record<IssueSeverity, number> {
  const counts: Record<IssueSeverity, number> = { error: 0, warning: 0, info: 0 };
  issues.forEach((issue) => {
    counts[issue.severity] += 1;
  });
  return counts;
}

/** 规则 Issue → 诊断卡（原因/建议全部来自规则，AI 只补解释语） */
export function ruleIssueToCard(issue: RuleIssue, project: LadderProject): DiagnosisCard {
  const foundIndex = project.rungs.findIndex((rung) => rung.id === issue.rungId);
  const rungIndex = issue.rungIndex ?? (foundIndex >= 0 ? foundIndex + 1 : null);
  return {
    id: createId('card'),
    cardType: 'diagnosis',
    createdAt: nowIso(),
    applyState: 'idle',
    level: issue.severity,
    rungIndex: rungIndex && rungIndex > 0 ? rungIndex : null,
    title: issue.title,
    reason: issue.description,
    suggestion: issue.suggestion ?? '请人工确认该梯级是否可安全修改。',
    target: {
      rungId: issue.rungId,
      elementIds: issue.elementIds ?? (issue.elementId ? [issue.elementId] : undefined),
      addresses: issue.addresses ?? (issue.address ? [issue.address] : undefined),
    },
    ruleId: issue.ruleId,
    diff: issue.fix ? normalizeDiff(issue.fix, project) : undefined,
  };
}

/** 取前 n 条问题转卡片（0~3 张，超过只保留前 3） */
export function ruleIssuesToCards(issues: RuleIssue[], project: LadderProject, limit = 3): DiagnosisCard[] {
  return issues.slice(0, limit).map((issue) => ruleIssueToCard(issue, project));
}

/** 规则级别的中文名 */
export const LEVEL_LABELS: Record<IssueSeverity, string> = {
  error: '错误',
  warning: '警告',
  info: '提示',
};
