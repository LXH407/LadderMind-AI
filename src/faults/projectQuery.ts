/**
 * 故障类型注册表所需的项目查询工具。
 * 只读：任何 helper 都不会修改传入的项目。
 */
import type { LadderElement, LadderProject, Rung } from '../types/project';
import type { Variable as VariableType } from '../types/variable';
import { allPouRungs } from '../project/pous';

export const WRITE_KINDS = ['COIL', 'SET', 'RESET'] as const;

export function isWriteElement(element: LadderElement): boolean {
  return element.kind === 'COIL' || element.kind === 'SET' || element.kind === 'RESET';
}

export function isContactElement(element: LadderElement): boolean {
  return element.kind === 'NO' || element.kind === 'NC';
}

export function findRungOf(project: LadderProject, elementId: string): Rung | null {
  return allPouRungs(project).find((rung) => rung.elements.some((element) => element.id === elementId)) ?? null;
}

export function findElement(project: LadderProject, elementId: string): LadderElement | null {
  for (const rung of allPouRungs(project)) {
    const element = rung.elements.find((item) => item.id === elementId);
    if (element) return element;
  }
  return null;
}

/** 全部被线圈写入的地址（COIL / SET / RESET） */
export function writtenAddresses(project: LadderProject): Set<string> {
  const set = new Set<string>();
  allPouRungs(project).forEach((rung) => {
    rung.elements.forEach((element) => {
      if (isWriteElement(element) && element.address) set.add(element.address.toUpperCase());
    });
  });
  return set;
}

/** 全部被元件引用（读或写）的地址 */
export function referencedAddresses(project: LadderProject): Set<string> {
  const set = new Set<string>();
  allPouRungs(project).forEach((rung) => {
    rung.elements.forEach((element) => {
      if (element.address) set.add(element.address.toUpperCase());
    });
  });
  return set;
}

export function variableByAddress(project: LadderProject): Map<string, VariableType> {
  const map = new Map<string, VariableType>();
  project.variables.forEach((variable) => map.set(variable.address.toUpperCase(), variable));
  return map;
}

/** 梯级里第一个 X 区常开触点（作为「操作这个梯级需要的按钮」） */
export function firstInputContact(rung: Rung): string | null {
  const element = rung.elements.find(
    (item) => item.kind === 'NO' && /^X\d{1,3}$/i.test(item.address.trim()),
  );
  return element ? element.address.toUpperCase() : null;
}

/** 梯级是否含有输出或定时器（用于判断「这个输入会带来可观测的下游变化」） */
export function hasObservableSink(rung: Rung): boolean {
  return rung.elements.some((element) => isWriteElement(element) || element.kind === 'TON');
}

/** 引用了某地址的全部元件（含所属梯级） */
export function elementsReferencing(project: LadderProject, address: string): Array<{ element: LadderElement; rung: Rung }> {
  const target = address.toUpperCase();
  const found: Array<{ element: LadderElement; rung: Rung }> = [];
  allPouRungs(project).forEach((rung) => {
    rung.elements.forEach((element) => {
      if (element.address && element.address.toUpperCase() === target) found.push({ element, rung });
    });
  });
  return found;
}

/** 项目里全部 TON 元件（含所属梯级） */
export function timerElements(project: LadderProject): Array<{ element: LadderElement; rung: Rung }> {
  const found: Array<{ element: LadderElement; rung: Rung }> = [];
  allPouRungs(project).forEach((rung) => {
    rung.elements.forEach((element) => {
      if (element.kind === 'TON' && element.address) found.push({ element, rung });
    });
  });
  return found;
}

/** 每个 Y 地址的驱动梯级（COIL / SET / RESET） */
export function drivingRungs(project: LadderProject): Map<string, Rung[]> {
  const map = new Map<string, Rung[]>();
  allPouRungs(project).forEach((rung) => {
    rung.elements.forEach((element) => {
      if (!isWriteElement(element) || !/^Y\d{1,3}$/i.test(element.address.trim())) return;
      const key = element.address.toUpperCase();
      const list = map.get(key);
      if (list) {
        if (!list.includes(rung)) list.push(rung);
      } else {
        map.set(key, [rung]);
      }
    });
  });
  return map;
}

/** 项目内某地址区全部变量（按地址序号升序） */
export function variablesInArea(project: LadderProject, area: 'X' | 'Y' | 'M' | 'T'): VariableType[] {
  return project.variables
    .filter((variable) => variable.area === area)
    .slice()
    .sort((left, right) => Number(left.address.replace(/\D/g, '')) - Number(right.address.replace(/\D/g, '')));
}
