/**
 * 计数器实例语义（CTU / CTD / CTUD）。
 *
 * 状态只存在于实例槽（`CounterMemory`），跨扫描经 `SimState.counters` 快照传递；
 * 计数在**计数输入上升沿**发生（`lastCU` / `lastCD` 保存上一扫描电平），
 * 复位优先于计数：复位为真时本扫描不计数。
 *
 * 语义（docs/compiler-and-instruction-set.md §5.4）：
 * - CTU：CV 在 CU 上升沿 +1，饱和到 PV；Q = CV >= PV；R 为真时 CV=0、Q=0。
 * - CTD：CV 在 CD 上升沿 -1，下限 0；Q = CV <= 0；R 为真时 CV=PV、Q=0。
 * - CTUD：CU 上升沿 +1（饱和 PV），CD 上升沿 -1（下限 0）；Q = CV >= PV；R 为真时 CV=0、Q=0。
 */
import { LIMITS } from '../constants/limits';

export interface CounterMemory {
  /** 预设值（PV），每次执行按指令操作数刷新 */
  preset: number;
  /** 当前值（CV） */
  current: number;
  /** 完成位（Q） */
  done: boolean;
  /** 上一次扫描的加计数输入（上升沿检测） */
  lastCU: boolean;
  /** 上一次扫描的减计数输入 */
  lastCD: boolean;
}

export function createCounter(preset = 0): CounterMemory {
  return { preset: clampPreset(preset).value, current: 0, done: false, lastCU: false, lastCD: false };
}

/** 预设值钳制到 0 ~ maxCounterPreset；返回是否被钳制（运行期 R1005 诊断依据） */
export function clampPreset(preset: number): { value: number; invalid: boolean } {
  if (!Number.isFinite(preset)) return { value: 0, invalid: true };
  const rounded = Math.round(preset);
  if (rounded < 0) return { value: 0, invalid: true };
  if (rounded > LIMITS.maxCounterPreset) return { value: LIMITS.maxCounterPreset, invalid: true };
  return { value: rounded, invalid: false };
}

export function stepCtu(memory: CounterMemory, cu: boolean, reset: boolean, preset: number): CounterMemory {
  const pv = clampPreset(preset).value;
  if (reset) {
    return { preset: pv, current: 0, done: false, lastCU: cu, lastCD: memory.lastCD };
  }
  let current = memory.current;
  if (cu && !memory.lastCU) current = Math.min(pv, current + 1);
  if (current > pv) current = pv;
  return { preset: pv, current, done: current >= pv, lastCU: cu, lastCD: memory.lastCD };
}

export function stepCtd(memory: CounterMemory, cd: boolean, reset: boolean, preset: number): CounterMemory {
  const pv = clampPreset(preset).value;
  if (reset) {
    return { preset: pv, current: pv, done: false, lastCU: memory.lastCU, lastCD: cd };
  }
  let current = memory.current;
  if (cd && !memory.lastCD) current = Math.max(0, current - 1);
  return { preset: pv, current, done: current <= 0, lastCU: memory.lastCU, lastCD: cd };
}

export function stepCtud(
  memory: CounterMemory,
  cu: boolean,
  cd: boolean,
  reset: boolean,
  preset: number,
): CounterMemory {
  const pv = clampPreset(preset).value;
  if (reset) {
    return { preset: pv, current: 0, done: false, lastCU: cu, lastCD: cd };
  }
  let current = memory.current;
  if (cu && !memory.lastCU) current = Math.min(pv, current + 1);
  if (cd && !memory.lastCD) current = Math.max(0, current - 1);
  return { preset: pv, current, done: current >= pv, lastCU: cu, lastCD: cd };
}
