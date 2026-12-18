/**
 * 规则引擎内部工具：索引构建、元件分类、Issue 工厂。
 * 纯函数，只读项目，不产生任何副作用。
 */
import type {
  IssueSeverity,
  LadderElement,
  LadderProject,
  RuleContext,
  RuleDefinition,
  RuleIssue,
  Rung,
  Variable,
} from '../types';

/** 会写入地址的元件种类 */
export const WRITE_KINDS: ReadonlyArray<LadderElement['kind']> = ['COIL', 'SET', 'RESET'];

/** 会引用地址的触点种类 */
export const CONTACT_KINDS: ReadonlyArray<LadderElement['kind']> = ['NO', 'NC'];

export function isWriteElement(element: LadderElement): boolean {
  return WRITE_KINDS.includes(element.kind);
}

export function isContactElement(element: LadderElement): boolean {
  return CONTACT_KINDS.includes(element.kind);
}

/** 单个地址的一次写入 */
export interface WriteRef {
  element: LadderElement;
  rung: Rung;
}

/** 按地址聚合所有写入元件（COIL / SET / RESET） */
export function collectWrites(project: LadderProject): Map<string, WriteRef[]> {
  const index = new Map<string, WriteRef[]>();
  for (const rung of project.rungs) {
    for (const element of rung.elements) {
      if (!isWriteElement(element)) continue;
      const list = index.get(element.address);
      if (list) list.push({ element, rung });
      else index.set(element.address, [{ element, rung }]);
    }
  }
  return index;
}

export function buildAddressIndex(project: LadderProject): Map<string, LadderElement[]> {
  const index = new Map<string, LadderElement[]>();
  for (const rung of project.rungs) {
    for (const element of rung.elements) {
      const list = index.get(element.address);
      if (list) list.push(element);
      else index.set(element.address, [element]);
    }
  }
  return index;
}

export function buildRungByElementId(project: LadderProject): Map<string, Rung> {
  const index = new Map<string, Rung>();
  for (const rung of project.rungs) {
    for (const element of rung.elements) index.set(element.id, rung);
  }
  return index;
}

export function buildVariableByAddress(variables: Variable[]): Map<string, Variable> {
  const index = new Map<string, Variable>();
  for (const variable of variables) {
    if (!index.has(variable.address)) index.set(variable.address, variable);
  }
  return index;
}

/** 取上下文中已建好的索引，缺失时按需构建（规则可独立运行） */
export function getAddressIndex(context: RuleContext): Map<string, LadderElement[]> {
  return context.addressIndex ?? buildAddressIndex(context.project);
}

export function getVariableByAddress(context: RuleContext): Map<string, Variable> {
  if (context.variableByAddress) return context.variableByAddress;
  return buildVariableByAddress(context.variables ?? context.project.variables);
}

/** 该梯级主串联干路上是否包含指定地址的常闭触点（并联支路不算互锁） */
export function hasNcContact(rung: Rung, address: string): boolean {
  return rung.elements.some(
    (element) =>
      element.kind === 'NC' &&
      element.address === address &&
      element.parallelGroup === undefined,
  );
}

/** 元件中文描述，例如「NO X0」「COIL Y0」 */
export function describeElement(element: LadderElement): string {
  return `${element.kind} ${element.address}`;
}

/** 梯级内所有触点地址（含种类），用于文案 */
export function describeContacts(elements: LadderElement[]): string {
  const contacts = elements.filter(isContactElement).map(describeElement);
  return contacts.length > 0 ? contacts.join('、') : '（无触点，母线直连）';
}

/** 生成唯一元件 id（避免与现有元件冲突） */
export function uniqueElementId(rung: Rung, suffix: string): string {
  const base = `${rung.id}-fix-${suffix}`;
  const ids = new Set(rung.elements.map((element) => element.id));
  if (!ids.has(base)) return base;
  let counter = 2;
  while (ids.has(`${base}-${counter}`)) counter += 1;
  return `${base}-${counter}`;
}

export interface IssueInput {
  rule: Pick<RuleDefinition, 'id' | 'severity'>;
  /** 覆盖规则默认级别（如双线圈混用时降级为 warning） */
  severity?: IssueSeverity;
  /** 用于拼 issue.id 的主目标（地址 / 元件 id / 梯级 id） */
  targetId: string;
  title: string;
  /** 原因说明（中文，含坐标） */
  message: string;
  suggestion: string;
  rung?: Rung;
  element?: LadderElement;
  address?: string;
  addresses?: string[];
  elementIds?: string[];
}

/** 构造 RuleIssue，统一补齐 id / 级别 / 定位 / 检测时间 */
export function makeIssue(input: IssueInput, context: RuleContext): RuleIssue {
  const detectedAt = context.now ?? new Date().toISOString();
  const issue: RuleIssue = {
    id: `${input.rule.id}:${input.targetId}`,
    ruleId: input.rule.id,
    severity: input.severity ?? input.rule.severity,
    title: input.title,
    description: input.message,
    rungId: input.rung?.id,
    rungIndex: input.rung?.order,
    elementId: input.element?.id,
    address: input.address,
    addresses: input.addresses,
    elementIds: input.elementIds,
    suggestion: input.suggestion,
    detectedAt,
  };
  return issue;
}
