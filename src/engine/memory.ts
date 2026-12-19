/**
 * 存储区模型：输入映像 / 输出映像（双缓冲）/ 内部继电器 / 定时器。
 *
 * 关键语义（与真实 PLC 对齐，见 docs/design.md §7.1）：
 * - 触点读取的是「本扫描开始时的映像」：X 为本扫描输入映像，Y/M 为上一扫描末的输出映像；
 * - 线圈写入的是「本扫描输出映像」，扫描末才整体刷新到 Y/M；
 * - 因此同一扫描内同时按下 X0 与 X1 时，Y0、Y1 可能同时亮一个扫描周期（互锁下一扫描生效）。
 */
import type { LadderProject, SimState } from '../types';
import { parseAddress } from '../utils/address';
import type { TimerMemory } from './timers';

/** X 区长度（X0..X17） */
export const INPUT_COUNT = 18;
/** Y 区长度（Y0..Y17） */
export const OUTPUT_COUNT = 18;
/** M 区长度（M0..M31） */
export const INTERNAL_COUNT = 32;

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
  /** 字区（预留给 INT/REAL） */
  words: Record<string, number>;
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

/** 读位：X → 本扫描输入映像；Y/M → 上一扫描末映像；T → 定时器完成位（本扫描实时） */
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
    default:
      return false;
  }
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

  // 先继承上一扫描的定时器，再按项目 TON 补齐（预设改动由 TON 求值时复位）
  prev.timers.forEach((timer) => {
    timers[timer.address] = {
      presetMs: timer.presetMs,
      elapsedMs: timer.elapsedMs,
      done: timer.done,
      lastInput: timer.timing,
    };
  });
  project.rungs.forEach((rung) => {
    rung.elements.forEach((element) => {
      if (element.kind !== 'TON' || !element.address) return;
      if (!timers[element.address]) {
        timers[element.address] = {
          presetMs: element.presetMs ?? 0,
          elapsedMs: 0,
          done: false,
          lastInput: false,
        };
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
    words: {},
  };
}
