/**
 * 扫描周期：严格四阶段。
 *
 * ① 读输入：把「用户按下的 X」与「强制值」写入输入映像（本扫描冻结）
 * ② 逐梯级求值：触点 → 逻辑 → 线圈/SET/RESET/TON 写入本扫描输出映像
 * ③ 扫描末刷新输出映像：输出映像 → Y 区 / M 区；TON → T 区；推导被控对象状态
 * ④ 扫描计数：scanCount + 1，记录耗时与变化值
 *
 * 语义要点：NC 触点读取的是上一扫描末的输出映像，因此同一扫描内
 * 同时按下 X0 与 X1 时 Y0、Y1 可能同时亮一个扫描周期（教学点，非 bug）。
 */
import type { LadderProject, ScanResult, SimSpeed, SimState, SimTimerRuntime } from '../types';
import { parseAddress } from '../utils/address';
import { evaluateRung } from './evaluate';
import { buildInputImage, createMemory, padBits, INTERNAL_COUNT, OUTPUT_COUNT } from './memory';
import { derivePlant } from './plantModels';

/** 模拟时间步长（ms）：与墙钟解耦，速度只改扫描间隔 */
export const SIM_STEP_MS = 100;

/** 速度档位 → 墙钟扫描间隔 */
export function scanIntervalMs(speed: SimSpeed): number {
  return Math.max(8, Math.round(SIM_STEP_MS / speed));
}

export interface ScanOptions {
  stepMs?: number;
  /** 适配器读到的输入映像（可选；缺省用本地 X 状态 + 强制表） */
  inputs?: boolean[];
  /** 强制表（仅 X / M 生效） */
  forced?: Record<string, boolean>;
}

function areaIndex(address: string): { area: string; index: number } | null {
  const parsed = parseAddress(address);
  return parsed ? { area: parsed.area, index: parsed.index } : null;
}

function toRuntimeTimers(project: LadderProject, memoryTimers: ReturnType<typeof createMemory>['timers']): SimTimerRuntime[] {
  const timers: SimTimerRuntime[] = [];
  const seen = new Set<string>();
  project.rungs.forEach((rung) => {
    rung.elements.forEach((element) => {
      if (element.kind !== 'TON' || !element.address || seen.has(element.address)) return;
      seen.add(element.address);
      const memory = memoryTimers[element.address];
      const presetMs = memory?.presetMs ?? element.presetMs ?? 0;
      const elapsedMs = memory?.elapsedMs ?? 0;
      timers.push({
        address: element.address,
        elementId: element.id,
        presetMs,
        elapsedMs,
        remainMs: Math.max(0, presetMs - elapsedMs),
        done: Boolean(memory?.done),
        timing: Boolean(memory?.lastInput) && !memory?.done,
      });
    });
  });
  return timers;
}

function buildValues(
  project: LadderProject,
  inputs: boolean[],
  outputs: boolean[],
  internal: boolean[],
  timers: ReturnType<typeof createMemory>['timers'],
): Record<string, boolean | number> {
  const values: Record<string, boolean | number> = {};
  project.variables.forEach((variable) => {
    const parsed = areaIndex(variable.address);
    if (!parsed) {
      values[variable.address] = variable.value;
      return;
    }
    switch (parsed.area) {
      case 'X':
        values[variable.address] = Boolean(inputs[parsed.index]);
        break;
      case 'Y':
        values[variable.address] = Boolean(outputs[parsed.index]);
        break;
      case 'M':
        values[variable.address] = Boolean(internal[parsed.index]);
        break;
      case 'T':
        values[variable.address] = timers[variable.address]?.elapsedMs ?? 0;
        break;
      default:
        values[variable.address] = variable.value;
    }
  });
  return values;
}

function collectChanged(prev: SimState['values'], next: Record<string, boolean | number>): string[] {
  const changed: string[] = [];
  Object.keys(next).forEach((address) => {
    if (!Object.is(prev[address], next[address])) changed.push(address);
  });
  return changed;
}

/** 执行一次完整扫描 */
export function scanOnce(project: LadderProject, prev: SimState, options: ScanOptions = {}): ScanResult {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const stepMs = options.stepMs ?? SIM_STEP_MS;

  // ① 读输入
  const inputsBefore = padBits(prev.io.inputs, 18);
  const forced = options.forced ?? prev.forced;
  const inputs = buildInputImage(prev, forced, options.inputs);

  // ② 逐梯级求值
  const memory = createMemory(project, prev, inputs);
  const rungStates: Record<string, boolean> = {};
  const elementStates: Record<string, boolean> = {};

  project.rungs.forEach((rung) => {
    if (rung.disabled) {
      rungStates[rung.id] = false;
      rung.elements.forEach((element) => {
        elementStates[element.id] = false;
      });
      return;
    }
    const result = evaluateRung(rung, memory, stepMs);
    rungStates[rung.id] = result.energized;
    Object.assign(elementStates, result.elementStates);
  });

  // ③ 扫描末刷新输出映像
  const io = {
    inputs,
    outputs: padBits(memory.writeOutputs, OUTPUT_COUNT),
    internal: padBits(memory.writeInternal, INTERNAL_COUNT),
  };
  const timers = toRuntimeTimers(project, memory.timers);
  const values = buildValues(project, io.inputs, io.outputs, io.internal, memory.timers);
  const plant = derivePlant(prev.plant.scene, io, timers, prev.plant);

  // ④ 扫描计数
  const scanCount = prev.scanCount + 1;
  const rungCount = project.rungs.length;
  const activeRungId = rungCount > 0 ? project.rungs[(scanCount - 1) % rungCount].id : null;
  const duration = typeof performance !== 'undefined' ? performance.now() - started : 0;

  return {
    scanCount,
    durationMs: Number(duration.toFixed(2)),
    inputsBefore,
    io,
    values,
    timers,
    rungStates,
    elementStates,
    activeRungId,
    plant,
    changed: collectChanged(prev.values, values),
  };
}
