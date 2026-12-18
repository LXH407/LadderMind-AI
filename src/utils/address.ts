import type { ElementKind, VariableArea } from '../types';

export const AREA_ORDER: VariableArea[] = ['X', 'Y', 'M', 'T', 'C'];

/** 各区地址容量（锁定，见 docs/design.md §4.4） */
export const ADDRESS_RANGES: Record<VariableArea, number> = {
  X: 18,
  Y: 18,
  M: 32,
  T: 16,
  C: 16,
};

/** 解析地址区（地址首字母） */
export function parseArea(address: string): VariableArea | null {
  const head = address.trim().charAt(0).toUpperCase();
  if (head === 'X' || head === 'Y' || head === 'M' || head === 'T' || head === 'C') {
    return head;
  }
  return null;
}

/** 解析地址序号，非法返回 null */
export function parseAddressNumber(address: string): number | null {
  const match = /^[A-Za-z]{1}(\d{1,3})$/.exec(address.trim());
  if (!match) return null;
  return Number(match[1]);
}

export function isValidAddress(address: string): boolean {
  return parseArea(address) !== null && parseAddressNumber(address) !== null;
}

export interface AddressCheck {
  ok: boolean;
  /** 规范化后的地址（大写、去空格） */
  normalized: string;
  error?: string;
}

const KIND_AREA_RULES: Partial<Record<ElementKind, { areas: VariableArea[]; message: string }>> = {
  COIL: { areas: ['Y', 'M'], message: '线圈只能写 Y（输出）或 M（中间继电器）' },
  SET: { areas: ['Y', 'M'], message: '置位线圈只能写 Y 或 M' },
  RESET: { areas: ['Y', 'M'], message: '复位线圈只能写 Y 或 M' },
  TON: { areas: ['T'], message: 'TON 的输出位必须是 T 区，例如 T0' },
};

/**
 * 元件地址校验：格式（X/Y/M/T + 数字）→ 范围 → 元件种类可写性。
 * 非法时返回可读中文提示，调用方不提交写入。
 */
export function validateElementAddress(kind: ElementKind, raw: string): AddressCheck {
  const normalized = raw.trim().toUpperCase();
  if (kind === 'INTERLOCK') return { ok: true, normalized };
  if (!normalized) return { ok: false, normalized, error: '地址不能为空' };

  const match = /^([XYMT])(\d{1,3})$/.exec(normalized);
  if (!match) {
    return { ok: false, normalized, error: '格式应为 X0 / Y12 / M3 / T0（区字母 + 数字）' };
  }

  const area = match[1] as VariableArea;
  const index = Number(match[2]);
  const limit = ADDRESS_RANGES[area];
  if (index >= limit) {
    return {
      ok: false,
      normalized,
      error: `地址超出范围：${area} 区仅 ${area}0 ~ ${area}${limit - 1}`,
    };
  }

  const rule = KIND_AREA_RULES[kind];
  if (rule && !rule.areas.includes(area)) {
    return { ok: false, normalized, error: rule.message };
  }

  return { ok: true, normalized };
}

/** 地址排序：先按区（X→Y→M→T→C），再按序号 */
export function compareAddress(a: string, b: string): number {
  const areaA = AREA_ORDER.indexOf(parseArea(a) ?? 'C');
  const areaB = AREA_ORDER.indexOf(parseArea(b) ?? 'C');
  if (areaA !== areaB) return areaA - areaB;
  return (parseAddressNumber(a) ?? 0) - (parseAddressNumber(b) ?? 0);
}
