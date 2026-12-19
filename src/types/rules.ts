/**
 * 规则引擎类型（阶段 1 仅骨架）
 */
import type { AIDiff } from './ai';

export type IssueSeverity = 'error' | 'warning' | 'info';

/** 规则运行上下文（阶段 3 补全） */
export interface RuleContext {
  project: import('./project').LadderProject;
  /** 当前仿真状态可选传入，用于死逻辑判断 */
  simValues?: Record<string, boolean | number>;
  /** 变量表快照（默认取 project.variables） */
  variables?: import('./variable').Variable[];
  /** 主流程预建的索引：address → 使用该地址的元件 */
  addressIndex?: Map<string, import('./project').LadderElement[]>;
  /** 主流程预建的索引：elementId → 所属梯级 */
  rungByElementId?: Map<string, import('./project').Rung>;
  /** 主流程预建的索引：address → 变量定义 */
  variableByAddress?: Map<string, import('./variable').Variable>;
  /** 检测时间（ISO 字符串），缺省由注册表生成 */
  now?: string;
}

/** 单条规则检查结果 */
export interface RuleIssue {
  id: string;
  ruleId: string;
  severity: IssueSeverity;
  title: string;
  description: string;
  rungId?: string;
  /** 所属 POU（多 POU 扫描时由规则注册表补齐） */
  pouId?: string;
  pouName?: string;
  /** 梯级序号（1-based，展示用） */
  rungIndex?: number;
  elementId?: string;
  address?: string;
  /** 关联的多个地址（如双线圈、互锁对） */
  addresses?: string[];
  /** 关联的多个元件 id */
  elementIds?: string[];
  /** 修复建议文案（即使不可自动修复也给出） */
  suggestion?: string;
  /** 检测时间（ISO 字符串） */
  detectedAt?: string;
  /** 修复建议，用户确认后才写入项目 */
  fix?: AIDiff;
}

/** 规则定义 */
export interface Rule {
  id: string;
  name: string;
  description: string;
  severity: IssueSeverity;
  /** 执行检查，返回 0~n 条问题 */
  run(context: RuleContext): RuleIssue[];
}

/** 规则检查函数：只读上下文，返回 0~n 条问题 */
export type RuleCheck = (context: RuleContext) => RuleIssue[];

/**
 * 规则修复器：只生成 AIDiff 补丁，绝不直接写入项目。
 * 返回 undefined 表示当前问题已不可修复（已被修复或目标已变化）。
 */
export type RuleFixer = (
  issue: RuleIssue,
  project: import('./project').LadderProject,
) => AIDiff | undefined;

/**
 * 可注册的规则定义。新增规则只需实现本接口并在 rules/index.ts 注册，
 * 不需要改动 runRules 主流程。
 */
export interface RuleDefinition {
  id: string;
  name: string;
  severity: IssueSeverity;
  description: string;
  check: RuleCheck;
  /** 可选的修复器（生成 Diff 补丁，由 UI 确认后应用） */
  fixer?: RuleFixer;
}
