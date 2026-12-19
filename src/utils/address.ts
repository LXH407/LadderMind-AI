import type { ElementKind, VariableArea } from '../types';

export type { VariableArea };

export const AREA_ORDER: VariableArea[] = ['X', 'Y', 'M', 'T', 'C'];

/** 各区地址容量（锁定，见 docs/design.md §4.4） */
export const ADDRESS_RANGES: Record<VariableArea, number> = {
  X: 18,
  Y: 18,
  M: 32,
  T: 16,
  C: 16,
};

/**
 * 地址显示约定：
 * - `iec`（默认）：I 输入 / Q 输出 / M 中间变量 / T 定时器，例如 I0.0、Q0.0、M0.0、T0；
 * - `legacy`：X 输入 / Y 输出 / M 中间变量 / T 定时器，例如 X0、Y0、M0、T0。
 *
 * 内部一律保存 **规范地址**（X/Y/M/T/C + 十进制序号），显示层按约定转换，
 * 因此老项目、老 JSON、远程消息（X/Y）与新输入（I/Q）可以共存。
 */
export type AddressConvention = 'iec' | 'legacy';

export const DEFAULT_ADDRESS_CONVENTION: AddressConvention = 'iec';

/** IEC 区字母（显示用） */
const IEC_AREA_LETTERS: Record<VariableArea, string> = {
  X: 'I',
  Y: 'Q',
  M: 'M',
  T: 'T',
  C: 'C',
};

/** IEC 区字母 → 内部区 */
const IEC_TO_AREA: Record<string, VariableArea> = {
  I: 'X',
  Q: 'Y',
  M: 'M',
  T: 'T',
  C: 'C',
};

/** 解析地址区（首字母，兼容 I/Q 写法） */
export function parseArea(address: string): VariableArea | null {
  const head = address.trim().charAt(0).toUpperCase();
  if (head === 'X' || head === 'Y' || head === 'M' || head === 'T' || head === 'C') return head;
  return IEC_TO_AREA[head] ?? null;
}

export interface ParsedAddress {
  /** 内部规范区：X / Y / M / T / C */
  area: VariableArea;
  /** 内部序号：X0 → 0；I0.2 → 2；I1.0 → 8 */
  index: number;
}

/**
 * 宽松解析：同时接受 X0 / Y12 / M3 / T0 / C5 与 I0.0 / Q0.0 / M0.0 / T0 / C0。
 * I0 / Q0 / M0 视为第 0 位（等价 I0.0 / Q0.0 / M0.0）。
 * 解析失败返回 null（位号 8 以上、T/C 带位号等交给 normalizeAddress 给可读错误）。
 */
export function parseAddress(raw: string): ParsedAddress | null {
  const text = raw.trim().toUpperCase();
  if (!text) return null;

  const legacy = /^([XYMTC])(\d{1,3})$/.exec(text);
  if (legacy) return { area: legacy[1] as VariableArea, index: Number(legacy[2]) };

  const iec = /^([IQMTC])(\d{1,3})(?:\.([0-9]{1,2}))?$/.exec(text);
  if (!iec) return null;
  const area = IEC_TO_AREA[iec[1]];
  if (!area) return null;
  const byteOrIndex = Number(iec[2]);
  if (iec[3] === undefined) {
    // T0 / C0 与 I0 / Q0 / M0 的简写
    return { area, index: byteOrIndex };
  }
  if (area === 'T' || area === 'C') return null;
  const bit = Number(iec[3]);
  if (bit > 7) return null;
  return { area, index: byteOrIndex * 8 + bit };
}

/** 解析地址序号（规范地址或 IEC 地址均可），非法返回 null */
export function parseAddressNumber(address: string): number | null {
  return parseAddress(address)?.index ?? null;
}

/** 规范地址：X0 / Y12 / M3 / T0 */
export function canonicalAddress(address: string): string | null {
  const parsed = parseAddress(address);
  return parsed ? `${parsed.area}${parsed.index}` : null;
}

export function isValidAddress(address: string): boolean {
  const parsed = parseAddress(address);
  return parsed !== null && parsed.index < ADDRESS_RANGES[parsed.area];
}

/** 规范地址 → 指定约定的显示地址 */
export function formatAddress(address: string, convention: AddressConvention = DEFAULT_ADDRESS_CONVENTION): string {
  const parsed = parseAddress(address);
  if (!parsed) return address.trim().toUpperCase();
  if (convention === 'legacy') return `${parsed.area}${parsed.index}`;
  const letter = IEC_AREA_LETTERS[parsed.area];
  if (parsed.area === 'T' || parsed.area === 'C') return `${letter}${parsed.index}`;
  return `${letter}${Math.floor(parsed.index / 8)}.${parsed.index % 8}`;
}

/** 区字母的显示形式（变量表筛选按钮用）：X→I、Y→Q */
export function formatAreaLetter(area: VariableArea, convention: AddressConvention = DEFAULT_ADDRESS_CONVENTION): string {
  if (convention === 'legacy') return area;
  return IEC_AREA_LETTERS[area];
}

/** 某区的合法地址范围文案 */
export function addressRangeText(area: VariableArea, convention: AddressConvention = DEFAULT_ADDRESS_CONVENTION): string {
  const limit = ADDRESS_RANGES[area];
  return `${formatAddress(`${area}0`, convention)} ~ ${formatAddress(`${area}${limit - 1}`, convention)}（共 ${limit} 点）`;
}

export interface AddressCheck {
  ok: boolean;
  /** 规范地址（内部存储用，X/Y/M/T/C + 序号） */
  normalized: string;
  /** 按当前约定显示的地址（输入提示 / 展示用） */
  display: string;
  error?: string;
}

const KIND_AREA_RULES: Partial<Record<ElementKind, { areas: VariableArea[]; message: string }>> = {
  COIL: { areas: ['Y', 'M'], message: '线圈只能写 Q（输出）或 M（中间继电器），例如 Q0.0 / M0.0' },
  SET: { areas: ['Y', 'M'], message: '置位线圈只能写 Q 或 M，例如 Q0.0 / M0.0' },
  RESET: { areas: ['Y', 'M'], message: '复位线圈只能写 Q 或 M，例如 Q0.0 / M0.0' },
  TON: { areas: ['T'], message: 'TON 的输出位必须是 T 区，例如 T0' },
};

/**
 * 地址归一化：格式（I/Q/M/T/C 或 X/Y/M/T/C）→ 范围 → 规范地址。
 * 非法时返回可读中文提示，调用方不提交写入。
 */
export function normalizeAddress(
  raw: string,
  convention: AddressConvention = DEFAULT_ADDRESS_CONVENTION,
): AddressCheck {
  const normalizedInput = raw.trim().toUpperCase();
  if (!normalizedInput) return { ok: false, normalized: '', display: '', error: '地址不能为空' };

  const formatHint =
    convention === 'iec'
      ? '地址格式应为 I0.0 / Q0.0 / M0.0 / T0（也兼容 X0 / Y0 / M0）'
      : '地址格式应为 X0 / Y0 / M0 / T0（也兼容 I0.0 / Q0.0 / M0.0）';

  const parsed = parseAddress(normalizedInput);
  if (!parsed) {
    // 给出更具体的位号错误
    const bitMatch = /^([IQM])\.?(\d{1,3})\.(\d{1,2})$/i.exec(normalizedInput);
    if (bitMatch && Number(bitMatch[3]) > 7) {
      return {
        ok: false,
        normalized: '',
        display: '',
        error: `I/Q/M 的位号只能是 0–7，例如 I0.0；收到「${normalizedInput}」`,
      };
    }
    if (/^[TC]\d{1,3}\.\d{1,2}$/i.test(normalizedInput)) {
      return { ok: false, normalized: '', display: '', error: '定时器 / 计数器地址不带位号，例如 T0 / C0' };
    }
    return { ok: false, normalized: '', display: '', error: formatHint };
  }

  const canonical = `${parsed.area}${parsed.index}`;
  const limit = ADDRESS_RANGES[parsed.area];
  if (parsed.index >= limit) {
    return {
      ok: false,
      normalized: canonical,
      display: formatAddress(canonical, convention),
      error: `地址超出范围：${formatAreaLetter(parsed.area, convention)} 区仅 ${addressRangeText(parsed.area, convention)}`,
    };
  }

  return { ok: true, normalized: canonical, display: formatAddress(canonical, convention) };
}

/**
 * 元件地址校验：归一化 → 元件种类可写性。
 */
export function validateElementAddress(
  kind: ElementKind,
  raw: string,
  convention: AddressConvention = DEFAULT_ADDRESS_CONVENTION,
): AddressCheck {
  if (kind === 'INTERLOCK') return { ok: true, normalized: raw.trim().toUpperCase(), display: raw.trim().toUpperCase() };
  const base = normalizeAddress(raw, convention);
  if (!base.ok) return base;

  const area = parseArea(base.normalized);
  const rule = area ? KIND_AREA_RULES[kind] : undefined;
  if (area && rule && !rule.areas.includes(area)) {
    return { ...base, ok: false, error: rule.message };
  }
  return base;
}

/**
 * 文本中的规范地址按显示约定替换（诊断卡、审计日志、AI 回复共用）。
 * 只替换独立的地址 token，不碰 TON / INTERLOCK 等关键字。
 */
export function localizeAddressText(text: string, convention: AddressConvention = DEFAULT_ADDRESS_CONVENTION): string {
  if (convention === 'legacy' || !text) return text;
  return text.replace(/(^|[^A-Za-z0-9_.])([XYMTC])(\d{1,3})(?![0-9.])/g, (_match, prefix: string, area: string, digits: string) => {
    const canonical = `${area}${digits}`;
    if (!isValidAddress(canonical)) return `${prefix}${area}${digits}`;
    return `${prefix}${formatAddress(canonical, convention)}`;
  });
}

/** 地址排序：先按区（X→Y→M→T→C），再按序号 */
export function compareAddress(a: string, b: string): number {
  const areaA = AREA_ORDER.indexOf(parseArea(a) ?? 'C');
  const areaB = AREA_ORDER.indexOf(parseArea(b) ?? 'C');
  if (areaA !== areaB) return areaA - areaB;
  return (parseAddressNumber(a) ?? 0) - (parseAddressNumber(b) ?? 0);
}
