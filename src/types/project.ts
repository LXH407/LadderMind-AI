/**
 * 梯形图项目相关类型（阶段 1 冻结契约，阶段 2 增量扩展）
 */
import type { Variable } from './variable';

/**
 * 项目模型版本号（用于持久化与导入迁移）。
 * v2：新增并联支路内串联（parallelBranch）与地址显示约定元信息。
 */
export const PROJECT_SCHEMA_VERSION = 2;

/**
 * 梯形图元件种类。
 * INTERLOCK 是「互锁标注」：不参与导电求值，只参与渲染与规则检查。
 */
export type ElementKind = 'NO' | 'NC' | 'COIL' | 'SET' | 'RESET' | 'TON' | 'INTERLOCK';

/** 单个梯形图元件（行为 + 地址 + 位置，不携带运行时值） */
export interface LadderElement {
  id: string;
  kind: ElementKind;
  /** 关联地址，例如 X0 / Y0 / T0；INTERLOCK 不占用地址，为空字符串 */
  address: string;
  /** 元件显示别名（可选，缺省使用变量名称） */
  label?: string;
  /** TON 预设时间（ms） */
  presetMs?: number;
  /** 互锁组标记，例如 'forward-reverse'（梯级级互锁分组） */
  group?: string;
  /**
   * 并联分组：同一梯级中 parallelGroup 相同的**连续**元件构成一组并联支路。
   * undefined 表示串联主干。一个梯级允许多组（不同 id）并联，但不允许嵌套。
   * 老数据没有 parallelBranch 时，组内每个元件各自算一条支路（向后兼容）。
   */
  parallelGroup?: string;
  /**
   * 并联支路编号（可选）：同一 parallelGroup 内编号相同的元件在**同一条支路内串联**，
   * 不同编号是 OR 关系。用于表达 (A·B) ∥ C 这类「并联中再串联」组合。
   */
  parallelBranch?: number;
  /** 互锁标注（kind === 'INTERLOCK' 时填写） */
  interlock?: {
    targetAddress: string;
    note: string;
  };
  comment?: string;
}

/** 一个梯级（rung） */
export interface Rung {
  id: string;
  /** 从上到下的顺序，从 1 开始 */
  order: number;
  /** 梯级注释 */
  comment: string;
  /** 从左到右的元件序列（并联组由 parallelGroup 表达） */
  elements: LadderElement[];
  /** 规则/AI 可禁用某梯级而不删除 */
  disabled?: boolean;
}

/** 项目元信息 */
export interface ProjectMeta {
  author?: string;
  tags?: string[];
  /** 生成该项目时使用的示例模板 id */
  templateId?: string;
  /** 是否为故意包含错误的示例 */
  intentionalErrors?: boolean;
  /**
   * 地址显示约定：`iec`（I/Q/M，默认）或 `legacy`（X/Y/M）。
   * 仅影响展示与输入习惯，内部数据始终保存规范地址（X/Y/M/T/C）。
   */
  addressConvention?: 'iec' | 'legacy';
}

/** 完整梯形图项目 */
export interface LadderProject {
  schemaVersion: number;
  id: string;
  name: string;
  description: string;
  /** 创建时间（ISO 字符串） */
  createdAt: string;
  /** 最近更新时间（ISO 字符串） */
  updatedAt: string;
  rungs: Rung[];
  variables: Variable[];
  meta: ProjectMeta;
}
