/**
 * 梯级文本化工具：把元件序列变成人类可读的一行，
 * 供上下文摘要、ST 生成、Diff 预览共用（纯函数，无副作用）。
 */
import type { LadderElement, Rung } from '../types';

/** 会写入地址的元件 */
const WRITE_KINDS: ReadonlyArray<LadderElement['kind']> = ['COIL', 'SET', 'RESET', 'TON'];

export function isWriteKind(kind: LadderElement['kind']): boolean {
  return WRITE_KINDS.includes(kind);
}

/** 单个元件的简短描述，例如 `NC X2` / `TON T0 3000ms` */
export function describeElement(element: LadderElement): string {
  const base = `${element.kind} ${element.address}`.trim();
  if (element.kind === 'TON' && element.presetMs) return `${base} ${element.presetMs}ms`;
  if (element.kind === 'INTERLOCK') return `互锁 ${element.address || element.interlock?.targetAddress || ''}`.trim();
  return base;
}

/**
 * 梯级元件序列 → 一个字符串。
 * 并联组（parallelGroup 相同且连续）写成 `(X1 ∥ M0)`。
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
    const branches: string[] = [];
    while (index < elements.length && elements[index].parallelGroup === group) {
      branches.push(describeElement(elements[index]));
      index += 1;
    }
    parts.push(branches.length > 1 ? `(${branches.join(' ∥ ')})` : branches[0]);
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

/** 变量一行：`X0 · 正转启动按钮 · BOOL · 初值 0` */
export function describeVariableLine(variable: {
  address: string;
  name: string;
  type: string;
  value: boolean | number;
}): string {
  return `${variable.address} · ${variable.name} · ${variable.type} · 初值 ${variable.type === 'BOOL' ? (variable.value ? '1' : '0') : String(variable.value)}`;
}
