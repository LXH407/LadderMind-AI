/**
 * 存储区模型：输入映像 / 输出映像（双缓冲）/ 内部继电器 / 定时器。
 *
 * 关键语义（与真实 PLC 对齐，见 docs/design.md §7.1）：
 * - 触点读取的是「本扫描开始时的映像」：X 为本扫描输入映像，Y/M 为上一扫描末的输出映像；
 * - 线圈写入的是「本扫描输出映像」，扫描末才整体刷新到 Y/M；
 * - 因此同一扫描内同时按下 X0 与 X1 时，Y0、Y1 可能同时亮一个扫描周期（互锁下一扫描生效）。
 */
import type { LadderProject, SimPidRuntime, SimState, WordImages } from '../types';
import { parseAddress, WORD_AREA_RANGES } from '../utils/address';
import type { CounterMemory } from './counters';
import { createCounter } from './counters';
import type { TimerMemory } from './timers';
import { createTimer } from './timers';
import type { PidMemory } from './pid';
import { createPidMemory } from './pid';

/** X 区长度（X0..X17） */
export const INPUT_COUNT = 18;
/** Y 区长度（Y0..Y17） */
export const OUTPUT_COUNT = 18;
/** M 区长度（M0..M31） */
export const INTERNAL_COUNT = 32;

/** 空字区映像（按 v1 容量初始化） */
export function createWordImages(source?: Partial<WordImages>): WordImages {
  const make = (area: 'IW' | 'QW' | 'MW') => {
    const count = WORD_AREA_RANGES[area];
    const bits = new Array<number>(count).fill(0);
    const incoming = source?.[area];
    if (incoming) for (let i = 0; i < count; i += 1) bits[i] = Number(incoming[i]) || 0;
    return bits;
  };
  return { IW: make('IW'), QW: make('QW'), MW: make('MW') };
}

export interface Memory {
  /** 本扫描输入映像（冻结，触点读到） */
  inputs: boolean[];
  /** 上一扫描末输出映像（触点读到） */
  readOutputs: boolean[];
  /** 上一扫描末内部继电器映像（触点读到） */
  readInternal: boolean[];
  /** 本扫描输出映像（线圈写入） */
  writeOutputs: boolean[];
  /** 本扫描内部继电器映像（SET/RESET/COIL 写入） */
  writeInternal: boolean[];
  /** T 区：地址 → 定时器内存 */
  timers: Record<string, TimerMemory>;
  /** C 区：地址 → 计数器内存 */
  counters: Record<string, CounterMemory>;
  /** PID 区：地址 → PID 内部状态 */
  pids: Record<string, PidMemory>;
  /** PID 区：地址 → 本扫描运行时快照（旧引擎监视用，避免重复积分） */
  pidRuntime: Record<string, SimPidRuntime>;
  /** 字区映像（MW 单映像，QW 扫描末提交） */
  words: WordImages;
}

/** 补齐定长布尔数组，禁止 undefined */
export function padBits(source: boolean[] | undefined, length: number): boolean[] {
  const bits = new Array<boolean>(length);
  for (let i = 0; i < length; i += 1) bits[i] = Boolean(source?.[i]);
  return bits;
}

function parseIndex(address: string | undefined): { area: string; index: number } | null {
  if (!address) return null;
  const parsed = parseAddress(address);
  return parsed ? { area: parsed.area, index: parsed.index } : null;
}

/** 读位：X → 本扫描输入映像；Y/M → 上一扫描末映像；T → 定时器完成位；C → 计数器完成位 */
export function readBit(memory: Memory, address?: string): boolean {
  const parsed = parseIndex(address);
  if (!parsed) return false;
  switch (parsed.area) {
    case 'X':
      return Boolean(memory.inputs[parsed.index]);
    case 'Y':
      return Boolean(memory.readOutputs[parsed.index]);
    case 'M':
      return Boolean(memory.readInternal[parsed.index]);
    case 'T':
      return Boolean(memory.timers[`T${parsed.index}`]?.done);
    case 'C':
      return Boolean(memory.counters[`C${parsed.index}`]?.done);
    default:
      return false;
  }
}

/** 读字：MW 单映像；QW 读上一扫描末提交映像；IW 锁存输入字 */
export function readWord(memory: Memory, area: 'IW' | 'QW' | 'MW', index: number): number {
  return Number(memory.words[area][index]) || 0;
}

/** 写字：仅 MW / QW 可写；IW 忽略写入（编译期已拒绝） */
export function writeWord(memory: Memory, area: 'IW' | 'QW' | 'MW', index: number, value: number): void {
  if (area === 'IW') return;
  const list = memory.words[area];
  if (index < 0 || index >= list.length) return;
  list[index] = value;
}

/** 写位：仅 Y / M 可写；X 视为接线错误忽略写入；T 由 TON 维护 */
export function writeBit(memory: Memory, address: string | undefined, value: boolean): boolean {
  const parsed = parseIndex(address);
  if (!parsed) return false;
  if (parsed.area === 'Y') {
    if (parsed.index >= OUTPUT_COUNT) return false;
    memory.writeOutputs[parsed.index] = value;
    return true;
  }
  if (parsed.area === 'M') {
    if (parsed.index >= INTERNAL_COUNT) return false;
    memory.writeInternal[parsed.index] = value;
    return true;
  }
  return false;
}

/** 阶段 ①：由「上一扫描的 X 状态 + 强制表」生成本扫描输入映像 */
export function buildInputImage(prev: SimState, forced: Record<string, boolean>, override?: boolean[]): boolean[] {
  const inputs = new Array<boolean>(INPUT_COUNT);
  for (let i = 0; i < INPUT_COUNT; i += 1) {
    const address = `X${i}`;
    if (Object.prototype.hasOwnProperty.call(forced, address)) {
      inputs[i] = Boolean(forced[address]);
    } else if (override) {
      inputs[i] = Boolean(override[i]);
    } else {
      inputs[i] = Boolean(prev.values[address]);
    }
  }
  return inputs;
}

/** 建立扫描内存：Y/M 读映像来自上一扫描末，写映像从读映像克隆 */
export function createMemory(
  project: LadderProject,
  prev: SimState,
  inputs: boolean[],
): Memory {
  const readOutputs = padBits(prev.io.outputs, OUTPUT_COUNT);
  const readInternal = padBits(prev.io.internal, INTERNAL_COUNT);
  const timers: Record<string, TimerMemory> = {};
  const counters: Record<string, CounterMemory> = {};
  const pids: Record<string, PidMemory> = {};

  // 先继承上一扫描的定时器，再按项目定时器元件补齐（预设改动由求值时复位）
  prev.timers.forEach((timer) => {
    timers[timer.address] = {
      presetMs: timer.presetMs,
      elapsedMs: timer.elapsedMs,
      done: timer.done,
      lastInput: timer.lastInput ?? timer.timing,
      kind: timer.kind ?? 'TON',
      active: timer.timing,
      reset: Boolean(timer.reset),
    };
  });
  prev.counters?.forEach((counter) => {
    counters[counter.address] = {
      preset: counter.preset,
      current: counter.current,
      done: counter.done,
      // 保留上一扫描计数输入电平，否则输入保持时会每个扫描都当上升沿
      lastCU: counter.lastCU ?? false,
      lastCD: counter.lastCD ?? false,
    };
  });
  prev.pids?.forEach((pid) => {
    pids[pid.address] = {
      integral: pid.integralState ?? 0,
      lastError: pid.lastError ?? 0,
      lastMv: pid.lastMv ?? pid.mv ?? 0,
      initialized: Boolean(pid.initialized),
      sampleAccMs: pid.sampleAccMs ?? 0,
      lastAuto: pid.mode !== 'manual',
      autoSeen: pid.mode === 'auto',
    };
  });
  project.rungs.forEach((rung) => {
    rung.elements.forEach((element) => {
      if (
        (element.kind === 'TON' || element.kind === 'TOF' || element.kind === 'TP' || element.kind === 'TONR') &&
        element.address &&
        !timers[element.address]
      ) {
        timers[element.address] = createTimer(element.presetMs ?? 0, element.kind);
      }
      if (
        (element.kind === 'CTU' || element.kind === 'CTD' || element.kind === 'CTUD') &&
        element.address &&
        !counters[element.address]
      ) {
        const preset = typeof element.counter?.preset === 'number' ? element.counter.preset : 0;
        counters[element.address] = createCounter(preset);
      }
      if (element.kind === 'PID' && element.address && !pids[element.address]) {
        pids[element.address] = createPidMemory();
      }
    });
  });

  return {
    inputs,
    readOutputs,
    readInternal,
    writeOutputs: [...readOutputs],
    writeInternal: [...readInternal],
    timers,
    counters,
    pids,
    pidRuntime: {},
    // QW 读上一扫描末映像、写本扫描映像；简化起见读写共用一份（扫描末以 write 映像提交）
    words: createWordImages(prev.words),
  };
}
