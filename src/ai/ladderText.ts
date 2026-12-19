/**
 * 梯级文本化工具：把元件序列变成人类可读的一行，
 * 供上下文摘要、ST 生成、Diff 预览共用（纯函数，无副作用）。
 */
import type { LadderElement, Rung } from '../types';
import { formatAddress } from '../utils/address';

/** 会写入地址的元件 */
const WRITE_KINDS: ReadonlyArray<LadderElement['kind']> = ['COIL', 'SET', 'RESET', 'TON'];

export function isWriteKind(kind: LadderElement['kind']): boolean {
  return WRITE_KINDS.includes(kind);
}

/** 单个元件的简短描述，例如 `NC I0.2` / `TON T0 3000ms`（地址按 IEC 习惯显示） */
export function describeElement(element: LadderElement): string {
  const address = element.address ? formatAddress(element.address, 'iec') : '';
  const base = `${element.kind} ${address}`.trim();
  if (element.kind === 'TON' && element.presetMs) return `${base} ${element.presetMs}ms`;
  if (element.kind === 'INTERLOCK') {
    const target = element.interlock?.targetAddress ? formatAddress(element.interlock.targetAddress, 'iec') : '';
    return `互锁 ${target || element.address || ''}`.trim();
  }
  return base;
}

/** 并联组按 parallelBranch 拆支路：支路内 `·`，支路间 `∥` */
function describeGroup(groupElements: LadderElement[]): string {
  const branches = new Map<string, string[]>();
  groupElements.forEach((element, branchIndex) => {
    const key = element.parallelBranch !== undefined ? `b${element.parallelBranch}` : `i${branchIndex}`;
    const branch = branches.get(key) ?? [];
    branch.push(describeElement(element));
    branches.set(key, branch);
  });
  return Array.from(branches.values())
    .map((branch) => (branch.length > 1 ? `(${branch.join(' · ')})` : branch[0]))
    .join(' ∥ ');
}

/**
 * 梯级元件序列 → 一个字符串。
 * 并联组写成 `(X1 ∥ M0)`；并联中再串联写成 `((A · B) ∥ C)`。
 */
export function describeRungElements(elements: LadderElement[]): string {
  const parts: string[] = [];
  let index = 0;
  while (index < elements.length) {
    const element = elements[index];
    const group = element.parallelGroup;
    if (!group) {
      parts.push(describeElement(element));
      index += 1;
      continue;
    }
    const groupElements: LadderElement[] = [];
    while (index < elements.length && elements[index].parallelGroup === group) {
      groupElements.push(elements[index]);
      index += 1;
    }
    parts.push(`(${describeGroup(groupElements)})`);
  }
  return parts.join(' → ');
}

/** 一行梯级：`L1 [注释] : NO X0 → NC X2 → COIL Y0` */
export function describeRungLine(rung: Rung, index: number): string {
  const body = describeRungElements(rung.elements);
  return `L${index + 1} [${rung.comment}] : ${body || '（空梯级）'}`;
}

/**
 * 梯级元件拆成「行」，用于 Diff 预览的行级对比。
 * 每个元件一行，便于标出新增 / 修改 / 删除。
 */
export function rungToLines(rung: Rung): string[] {
  if (rung.elements.length === 0) return ['（空梯级）'];
  return rung.elements.map((element) => describeElement(element));
}

/** 变量一行：`I0.0 · 正转启动按钮 · BOOL · 初值 0` */
export function describeVariableLine(variable: {
  address: string;
  name: string;
  type: string;
  value: boolean | number;
}): string {
  return `${formatAddress(variable.address, 'iec')} · ${variable.name} · ${variable.type} · 初值 ${variable.type === 'BOOL' ? (variable.value ? '1' : '0') : String(variable.value)}`;
}
