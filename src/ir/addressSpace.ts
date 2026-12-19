/**
 * 地址空间换算——**唯一实现处**。
 *
 * 规则（docs/compiler-and-instruction-set.md §2.3.2）：
 * 1. 位地址规范序号 = `字节号 × 8 + 位号`（与 utils/address 的 `I0.2 → 2` 一致）；
 * 2. 字地址 `%MWn` 覆盖位 `16n .. 16n+15`；
 * 3. 字内低字节为低位（小端），即 `%MW0` 的 bit0 是 `%M0.0`；
 * 4. 位/字重叠是合法用法，交叉引用表同时列出两种访问。
 *
 * 编译层**不得**再写第二套正则：所有字符串解析与格式化都走 `utils/address`。
 */
import { formatAddress, parseAddress, type AddressConvention, type VariableArea } from '../utils/address';
import type { AddressRef, AreaCode, BitAreaCode, InstanceAreaCode, WordAreaCode } from './types';

/** 1 字节 = 8 位 */
export const BITS_PER_BYTE = 8;
/** 1 字 = 16 位（PLC 字区） */
export const BITS_PER_WORD = 16;

/** 项目内部区 → IR 位区语义名（字区 / 实例区不在表内） */
const BIT_AREA_OF_VARIABLE: Partial<Record<VariableArea, BitAreaCode>> = {
  X: 'I',
  Y: 'Q',
  M: 'M',
};

/** IR 位区语义名 → 项目内部区（I/Q 是显示别名，内部仍是 X/Y；R/S 不在项目模型中） */
const VARIABLE_AREA_OF_BIT: Record<'I' | 'Q' | 'M', VariableArea> = {
  I: 'X',
  Q: 'Y',
  M: 'M',
};

/**
 * 位地址 → 位序号。**位/字换算的唯一核心实现**，其余函数都从它派生。
 * @param byte 字节号（I/Q/M 的 `a` 部分）
 * @param bit 位号（0..7）
 */
export function bitIndexOf(byte: number, bit: number): number {
  return byte * BITS_PER_BYTE + bit;
}

/** 位序号 → 所在的字与字内位（`%MWn` 视图） */
export function bitToWord(bitIndex: number): { word: number; bit: number } {
  return { word: Math.floor(bitIndex / BITS_PER_WORD), bit: bitIndex % BITS_PER_WORD };
}

/** 字序号 → 覆盖的位区间（闭区间），是 `bitToWord` 的逆运算 */
export function wordToBitRange(wordIndex: number): { from: number; to: number } {
  const from = wordIndex * BITS_PER_WORD;
  return { from, to: from + BITS_PER_WORD - 1 };
}

/** 字序号 → 字节偏移 */
export function wordByteOffset(wordIndex: number): number {
  return wordIndex * (BITS_PER_WORD / BITS_PER_BYTE);
}

/** 位区 → 对应字视图区码 */
export function wordAreaOf(area: BitAreaCode): WordAreaCode | null {
  if (area === 'I') return 'IW';
  if (area === 'Q') return 'QW';
  if (area === 'M') return 'MW';
  return null;
}

/** 位区 / 实例区判定 */
export function isBitArea(area: AreaCode): area is BitAreaCode {
  return area === 'I' || area === 'Q' || area === 'M' || area === 'R' || area === 'S';
}

export function isInstanceArea(area: AreaCode): area is InstanceAreaCode {
  return area === 'T' || area === 'C' || area === 'FB' || area === 'PID';
}

/** 位数 → 字节数（向上取整到偶数字节，保持 16 位字对齐） */
export function bitsToBytes(bits: number): number {
  const bytes = Math.ceil(bits / BITS_PER_BYTE);
  return bytes % 2 === 0 ? bytes : bytes + 1;
}

export interface ResolvedAddress {
  ref: AddressRef;
  /** 项目规范地址（X0 / Y3 / M12 / T0 / C1 / MW0），用于回查变量表；C0.Q 回查 C0 */
  canonical: string;
  variableArea: VariableArea;
  index: number;
  /** 计数器成员：C0.Q / C0.CV */
  member?: 'Q' | 'CV';
}

/**
 * 字符串地址 → IR 地址。解析一律复用 `utils/address.parseAddress`。
 * 非法格式返回 null，由调用方给出 E1003 诊断。
 */
export function resolveAddress(raw: string): ResolvedAddress | null {
  const parsed = parseAddress(raw);
  if (!parsed) return null;
  if (parsed.area === 'IW' || parsed.area === 'QW' || parsed.area === 'MW') {
    return {
      ref: { area: parsed.area, offset: parsed.index, width: 'WORD' },
      canonical: `${parsed.area}${parsed.index}`,
      variableArea: parsed.area,
      index: parsed.index,
    };
  }
  if (parsed.area === 'T' || parsed.area === 'C' || parsed.area === 'PID') {
    return {
      ref: { area: parsed.area, offset: parsed.index, width: 'INSTANCE' },
      canonical: `${parsed.area}${parsed.index}`,
      variableArea: parsed.area,
      index: parsed.index,
      member: parsed.member,
    };
  }
  return {
    ref: { area: BIT_AREA_OF_VARIABLE[parsed.area]!, offset: parsed.index, width: 'BIT' },
    canonical: `${parsed.area}${parsed.index}`,
    variableArea: parsed.area,
    index: parsed.index,
  };
}

/** IR 地址 → 项目规范地址（I→X、Q→Y）；字区/帧区/保留区不在项目模型内 */
export function canonicalOf(ref: AddressRef): string | null {
  if (isInstanceArea(ref.area)) return `${ref.area}${ref.offset}`;
  if (ref.area === 'IW' || ref.area === 'QW' || ref.area === 'MW') return `${ref.area}${ref.offset}`;
  if (ref.area === 'I' || ref.area === 'Q' || ref.area === 'M') {
    return `${VARIABLE_AREA_OF_BIT[ref.area]}${ref.offset}`;
  }
  return null;
}

/**
 * 按显示约定格式化 IR 地址（指令表/报告用）。
 * 结果缓存在模块内：同一地址在一次编译里会被指令表、交叉引用反复格式化，
 * 缓存只影响性能，不改变产物（纯函数语义保持不变）。
 */
const displayCache = new Map<string, string>();

export function displayAddress(ref: AddressRef, convention: AddressConvention = 'iec'): string {
  const key = `${ref.area}:${ref.offset}:${convention}`;
  const cached = displayCache.get(key);
  if (cached !== undefined) return cached;
  const canonical = canonicalOf(ref);
  const text = canonical ? formatAddress(canonical, convention) : `${ref.area}${ref.offset}`;
  displayCache.set(key, text);
  return text;
}
