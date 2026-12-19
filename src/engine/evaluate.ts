/**
 * 梯级求值：串联 = AND，并联组 = OR 后再 AND 进主干。
 *
 * 支持同一梯级内多组并联（不同 parallelGroup 各自成组），不支持嵌套并联。
 * INTERLOCK 是标注元件：不参与导电求值。
 */
import type { ElementKind, LadderElement, Rung } from '../types';
import { readBit, writeBit, type Memory } from './memory';
import { stepTon } from './timers';

export interface RungEvaluation {
  rungId: string;
  /** 主干末端是否导电（梯级整体结果） */
  energized: boolean;
  /** elementId → 是否得电 */
  elementStates: Record<string, boolean>;
}

const CONTACT_KINDS: ElementKind[] = ['NO', 'NC'];
const COIL_KINDS: ElementKind[] = ['COIL', 'SET', 'RESET'];

export function isContactKind(kind: ElementKind): boolean {
  return CONTACT_KINDS.includes(kind);
}

export function isCoilKind(kind: ElementKind): boolean {
  return COIL_KINDS.includes(kind);
}

/** 触点状态：NO 读位，NC 取反 */
export function contactOn(element: LadderElement, memory: Memory): boolean {
  const bit = readBit(memory, element.address);
  return element.kind === 'NC' ? !bit : bit;
}

/**
 * 求值一个梯级，并把线圈 / SET / RESET / TON 结果写入本扫描输出映像。
 * 注意：线圈得电条件 = 该元件之前的主干导电状态（不含自身）。
 */
export function evaluateRung(rung: Rung, memory: Memory, stepMs: number): RungEvaluation {
  const elementStates: Record<string, boolean> = {};
  let mainLine = true;
  const elements = rung.elements;
  let cursor = 0;

  while (cursor < elements.length) {
    const element = elements[cursor];

    if (element.kind === 'INTERLOCK') {
      elementStates[element.id] = false;
      cursor += 1;
      continue;
    }

    // 并联组：收集连续且 parallelGroup 相同的元件，按 parallelBranch 归并支路
    // - 支路内多个触点 = 串联（AND）
    // - 多条支路 = 并联（OR）
    // - 老数据没有 parallelBranch：每个元件各自一条支路（向后兼容）
    if (element.parallelGroup) {
      const groupId = element.parallelGroup;
      const groupElements: LadderElement[] = [];
      let scan = cursor;
      while (scan < elements.length && elements[scan].parallelGroup === groupId) {
        groupElements.push(elements[scan]);
        scan += 1;
      }

      const branches = new Map<string, LadderElement[]>();
      groupElements.forEach((branchElement, branchIndex) => {
        const key =
          branchElement.parallelBranch !== undefined ? `b${branchElement.parallelBranch}` : `i${branchIndex}`;
        const list = branches.get(key);
        if (list) list.push(branchElement);
        else branches.set(key, [branchElement]);
      });

      let groupOn = false;
      groupElements.forEach((branchElement) => {
        elementStates[branchElement.id] = isContactKind(branchElement.kind)
          ? contactOn(branchElement, memory)
          : false;
      });
      branches.forEach((branchElements) => {
        const branchOn = branchElements.every((branchElement) =>
          isContactKind(branchElement.kind) ? contactOn(branchElement, memory) : false,
        );
        groupOn = groupOn || branchOn;
      });
      mainLine = mainLine && groupOn;
      cursor = scan;
      continue;
    }

    if (isContactKind(element.kind)) {
      const on = contactOn(element, memory);
      elementStates[element.id] = on;
      mainLine = mainLine && on;
      cursor += 1;
      continue;
    }

    if (isCoilKind(element.kind)) {
      const on = mainLine;
      elementStates[element.id] = on;
      if (element.kind === 'COIL') {
        writeBit(memory, element.address, on);
      } else if (element.kind === 'SET' && on) {
        writeBit(memory, element.address, true);
      } else if (element.kind === 'RESET' && on) {
        writeBit(memory, element.address, false);
      }
      cursor += 1;
      continue;
    }

    // TON：输入条件 = 之前的主干导电状态；输出位写入 T 区；不阻断主线
    if (element.kind === 'TON' && element.address) {
      const current = memory.timers[element.address] ?? {
        presetMs: element.presetMs ?? 0,
        elapsedMs: 0,
        done: false,
        lastInput: false,
      };
      const timer = stepTon(current, mainLine, stepMs, element.presetMs ?? current.presetMs);
      memory.timers[element.address] = timer;
      elementStates[element.id] = timer.done;
    } else {
      elementStates[element.id] = false;
    }
    cursor += 1;
  }

  return { rungId: rung.id, energized: mainLine, elementStates };
}
