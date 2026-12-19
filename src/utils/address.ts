import type { CompareOperator, ElementKind, MathOperator, VariableArea, WordArea } from '../types';

export type { VariableArea, WordArea };

export const AREA_ORDER: VariableArea[] = ['X', 'Y', 'M', 'T', 'C', 'PID', 'IW', 'MW', 'QW'];

/** 位 / 实例区容量（锁定，见 docs/design.md §4.4） */
export const ADDRESS_RANGES: Record<VariableArea, number> = {
  X: 18,
  Y: 18,
  M: 32,
  T: 16,
  C: 16,
  PID: 8,
  IW: 8,
  QW: 8,
  MW: 32,
};

/** 字区容量（v1：MW 32 字、IW/QW 各 8 字） */
export const WORD_AREA_RANGES: Record<WordArea, number> = {
  IW: 8,
  QW: 8,
  MW: 32,
};

/** 字区英文名，用于诊断文案 */
export const WORD_AREA_LABELS: Record<WordArea, string> = {
  IW: '输入字 IW',
  QW: '输出字 QW',
  MW: '中间字 MW',
};

export function isWordArea(area: VariableArea | string): area is WordArea {
  return area === 'IW' || area === 'QW' || area === 'MW';
}

/** 字区是否可写：MW / QW 可写，IW 只读（输入映像由扫描头锁存） */
export function isWritableWordArea(area: WordArea): boolean {
  return area === 'MW' || area === 'QW';
}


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
  PID: 'PID',
  IW: 'IW',
  QW: 'QW',
  MW: 'MW',
};

/** IEC 区字母 → 内部区 */
const IEC_TO_AREA: Record<string, VariableArea> = {
  I: 'X',
  Q: 'Y',
  M: 'M',
  T: 'T',
  C: 'C',
  IW: 'IW',
  QW: 'QW',
  MW: 'MW',
};

/** 解析地址区（首字母，兼容 I/Q 写法与字区 IW/QW/MW、PID 实例区） */
export function parseArea(address: string): VariableArea | null {
  const text = address.trim().toUpperCase();
  if (/^PID\d/.test(text)) return 'PID';
  if (/^(IW|QW|MW)\d/.test(text)) return text.slice(0, 2) as WordArea;
  const head = text.charAt(0);
  if (head === 'X' || head === 'Y' || head === 'M' || head === 'T' || head === 'C') return head;
  return IEC_TO_AREA[head] ?? null;
}

export interface ParsedAddress {
  /** 内部规范区：X / Y / M / T / C / PID / IW / QW / MW */
  area: VariableArea;
  /** 内部序号：X0 → 0；I0.2 → 2；I1.0 → 8；字区为字序号 */
  index: number;
  /** 字区 / 实例区标记；缺省按位地址处理 */
  width?: 'BIT' | 'WORD' | 'INSTANCE';
  /** 计数器成员：C0.Q 的 Q、C0.CV 的 CV */
  member?: 'Q' | 'CV';
}

/**
 * 宽松解析：同时接受 X0 / Y12 / M3 / T0 / C5、I0.0 / Q0.0 / M0.0、
 * 字地址 MW0 / IW0 / QW0 与计数器成员 C0.Q / C0.CV。
 * I0 / Q0 / M0 视为第 0 位（等价 I0.0 / Q0.0 / M0.0）。
 * 解析失败返回 null（位号 8 以上、T/C 带位号等交给 normalizeAddress 给可读错误）。
 */
export function parseAddress(raw: string): ParsedAddress | null {
  const text = raw.trim().toUpperCase();
  if (!text) return null;

  const word = /^(IW|QW|MW)(\d{1,3})$/.exec(text);
  if (word) return { area: word[1] as WordArea, index: Number(word[2]), width: 'WORD' };

  // PID 功能块实例（v2）：PID0 ~ PID7，不与 P/I/D 位地址混淆
  const pid = /^PID(\d{1,2})$/.exec(text);
  if (pid) return { area: 'PID', index: Number(pid[1]), width: 'INSTANCE' };

  const counterMember = /^C(\d{1,3})\.(Q|CV)$/.exec(text);
  if (counterMember) {
    return {
      area: 'C',
      index: Number(counterMember[1]),
      width: 'INSTANCE',
      member: counterMember[2] as 'Q' | 'CV',
    };
  }

  const legacy = /^([XYMTC])(\d{1,3})$/.exec(text);
  if (legacy) return { area: legacy[1] as VariableArea, index: Number(legacy[2]), width: 'BIT' };

  const iec = /^([IQMTC])(\d{1,3})(?:\.([0-9]{1,2}))?$/.exec(text);
  if (!iec) return null;
  const area = IEC_TO_AREA[iec[1]];
  if (!area) return null;
  const byteOrIndex = Number(iec[2]);
  if (iec[3] === undefined) {
    // T0 / C0 与 I0 / Q0 / M0 的简写
    return { area, index: byteOrIndex, width: area === 'T' || area === 'C' ? 'INSTANCE' : 'BIT' };
  }
  if (area === 'T' || area === 'C' || isWordArea(area)) return null;
  const bit = Number(iec[3]);
  if (bit > 7) return null;
  return { area, index: byteOrIndex * 8 + bit, width: 'BIT' };
}

/** 解析地址序号（规范地址或 IEC 地址均可），非法返回 null */
export function parseAddressNumber(address: string): number | null {
  return parseAddress(address)?.index ?? null;
}

/** 规范地址：X0 / Y12 / M3 / T0 / MW0 / C0.Q */
export function canonicalAddress(address: string): string | null {
  const parsed = parseAddress(address);
  if (!parsed) return null;
  return `${parsed.area}${parsed.index}${parsed.member ? `.${parsed.member}` : ''}`;
}

export function isValidAddress(address: string): boolean {
  const parsed = parseAddress(address);
  return parsed !== null && parsed.index < ADDRESS_RANGES[parsed.area];
}

/** 规范地址 → 指定约定的显示地址 */
export function formatAddress(address: string, convention: AddressConvention = DEFAULT_ADDRESS_CONVENTION): string {
  const parsed = parseAddress(address);
  if (!parsed) return address.trim().toUpperCase();
  // 字区与计数器成员没有 X/Y 旧写法，两种约定一致
  if (isWordArea(parsed.area)) return `${parsed.area}${parsed.index}`;
  if (parsed.area === 'C' && parsed.member) return `C${parsed.index}.${parsed.member}`;
  if (convention === 'legacy') return `${parsed.area}${parsed.index}`;
  const letter = IEC_AREA_LETTERS[parsed.area];
  if (parsed.area === 'T' || parsed.area === 'C' || parsed.area === 'PID') return `${letter}${parsed.index}`;
  return `${letter}${Math.floor(parsed.index / 8)}.${parsed.index % 8}`;
}

/** 区字母的显示形式（变量表筛选按钮用）：X→I、Y→Q、字区原样 */
export function formatAreaLetter(area: VariableArea, convention: AddressConvention = DEFAULT_ADDRESS_CONVENTION): string {
  if (convention === 'legacy') return area;
  return IEC_AREA_LETTERS[area];
}

/** 某区的合法地址范围文案 */
export function addressRangeText(area: VariableArea, convention: AddressConvention = DEFAULT_ADDRESS_CONVENTION): string {
  const limit = ADDRESS_RANGES[area];
  if (isWordArea(area)) return `${area}0 ~ ${area}${limit - 1}（共 ${limit} 字）`;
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
  TOF: { areas: ['T'], message: 'TOF 的输出位必须是 T 区，例如 T1' },
  TP: { areas: ['T'], message: 'TP 的输出位必须是 T 区，例如 T2' },
  TONR: { areas: ['T'], message: 'TONR 的输出位必须是 T 区，例如 T3' },
  CTU: { areas: ['C'], message: '计数器实例必须是 C 区，例如 C0' },
  CTD: { areas: ['C'], message: '计数器实例必须是 C 区，例如 C0' },
  CTUD: { areas: ['C'], message: '计数器实例必须是 C 区，例如 C0' },
  PID: { areas: ['PID'], message: 'PID 实例必须是 PID 区，例如 PID0' },
};

/** 无地址元件（按各自参数校验，不走地址归一化） */
export const ADDRESSLESS_KINDS: ReadonlyArray<ElementKind> = ['INTERLOCK', 'CMP', 'MATH'];

/**
 * 地址归一化：格式（I/Q/M/T/C 或 X/Y/M/T/C，含字区与 C0.Q / C0.CV）→ 范围 → 规范地址。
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
      ? '地址格式应为 I0.0 / Q0.0 / M0.0 / T0 / C0 / MW0（也兼容 X0 / Y0 / M0）'
      : '地址格式应为 X0 / Y0 / M0 / T0 / C0 / MW0（也兼容 I0.0 / Q0.0 / M0.0）';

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
    if (/^[TC]\d{1,3}\.\d{1,2}$/i.test(normalizedInput) && !/^C\d{1,3}\.(Q|CV)$/i.test(normalizedInput)) {
      return { ok: false, normalized: '', display: '', error: '定时器 / 计数器实例地址不带位号，例如 T0 / C0' };
    }
    return { ok: false, normalized: '', display: '', error: formatHint };
  }

  const canonical = `${parsed.area}${parsed.index}${parsed.member ? `.${parsed.member}` : ''}`;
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
  if (ADDRESSLESS_KINDS.includes(kind)) {
    return { ok: true, normalized: raw.trim().toUpperCase(), display: raw.trim().toUpperCase() };
  }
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

/** 地址排序：先按区（X→Y→M→T→C→IW→MW→QW），再按序号 */
export function compareAddress(a: string, b: string): number {
  const areaA = AREA_ORDER.indexOf(parseArea(a) ?? 'C');
  const areaB = AREA_ORDER.indexOf(parseArea(b) ?? 'C');
  if (areaA !== areaB) return areaA - areaB;
  return (parseAddressNumber(a) ?? 0) - (parseAddressNumber(b) ?? 0);
}

/* ---------------- 字操作数（比较 / 运算块共用） ---------------- */

export type WordOperandKind = 'word' | 'const' | 'counter-cv';

export interface WordOperandParsed {
  kind: WordOperandKind;
  /** 规范化文本：MW0 / 10 / C0.CV */
  normalized: string;
  area?: WordArea;
  /** 字序号 */
  index?: number;
  /** 常数数值 */
  value?: number;
  /** C0.CV 的计数器序号 */
  counterIndex?: number;
}

export interface WordOperandCheck {
  ok: boolean;
  parsed?: WordOperandParsed;
  display: string;
  error?: string;
}

export interface WordOperandOptions {
  /** 是否允许整数 / 小数常数（默认 true） */
  allowConst?: boolean;
  /** 目标位置必须可写（MW / QW），IW 会报只读错误 */
  writable?: boolean;
  /** 是否允许 C0.CV（计数器当前值，只读） */
  allowCounterCv?: boolean;
}

/** 解析字操作数：MW0 / IW0 / QW0 / C0.CV / 整数或小数常数 */
export function parseWordOperand(raw: string): WordOperandParsed | null {
  const text = raw.trim().toUpperCase();
  if (!text) return null;
  const counter = /^C(\d{1,3})\.CV$/.exec(text);
  if (counter) {
    return { kind: 'counter-cv', normalized: text, counterIndex: Number(counter[1]) };
  }
  const word = /^(IW|QW|MW)(\d{1,3})$/.exec(text);
  if (word) {
    return { kind: 'word', normalized: text, area: word[1] as WordArea, index: Number(word[2]) };
  }
  if (/^[+-]?\d+(?:\.\d+)?$/.test(text)) {
    const value = Number(text);
    if (Number.isFinite(value)) return { kind: 'const', normalized: String(value), value };
  }
  return null;
}

/**
 * 字操作数校验：格式 → 容量 → 可写性。非法时给出中文提示（元素属性面板与编译层共用）。
 */
export function validateWordOperand(raw: string, options: WordOperandOptions = {}): WordOperandCheck {
  const { allowConst = true, writable = false, allowCounterCv = true } = options;
  const text = raw.trim().toUpperCase();
  if (!text) {
    return { ok: false, display: '', error: '操作数不能为空：请填写字地址（如 MW0）或整数常数' };
  }
  const parsed = parseWordOperand(text);
  if (!parsed) {
    return {
      ok: false,
      display: text,
      error: `操作数格式不正确：「${text}」。期望字地址 MW0 / IW0 / QW0 / C0.CV，或整数常数（如 10）`,
    };
  }
  if (parsed.kind === 'const') {
    if (!allowConst) {
      return { ok: false, parsed, display: text, error: '这里需要字地址（如 MW0），不能是常数' };
    }
    return { ok: true, parsed, display: parsed.normalized };
  }
  if (parsed.kind === 'counter-cv') {
    if (!allowCounterCv) {
      return { ok: false, parsed, display: text, error: '该位置不接受计数器当前值 C0.CV' };
    }
    const idx = parsed.counterIndex ?? 0;
    if (idx >= ADDRESS_RANGES.C) {
      return {
        ok: false,
        parsed,
        display: text,
        error: `计数器序号 ${idx} 超出范围：C 区仅 ${addressRangeText('C')}`,
      };
    }
    return { ok: true, parsed, display: `C${idx}.CV` };
  }
  const area = parsed.area as WordArea;
  const index = parsed.index ?? 0;
  if (index >= WORD_AREA_RANGES[area]) {
    return {
      ok: false,
      parsed,
      display: `${area}${index}`,
      error: `字地址超出范围：${WORD_AREA_LABELS[area]} 仅 ${area}0 ~ ${area}${WORD_AREA_RANGES[area] - 1}（共 ${WORD_AREA_RANGES[area]} 字）`,
    };
  }
  if (writable && !isWritableWordArea(area)) {
    return {
      ok: false,
      parsed,
      display: `${area}${index}`,
      error: `${WORD_AREA_LABELS[area]} 是只读区，不能作为赋值目标；请改用 MW（或 QW）`,
    };
  }
  return { ok: true, parsed, display: `${area}${index}` };
}

/** 字操作数显示文本（比较触点 / 运算块的标签与 ST 共用） */
export function formatWordOperand(parsed: WordOperandParsed | null, raw: string): string {
  if (!parsed) return raw.trim().toUpperCase();
  if (parsed.kind === 'const') return parsed.normalized;
  if (parsed.kind === 'counter-cv') return parsed.normalized;
  return `${parsed.area}${parsed.index}`;
}

/* ---------------- 比较 / 运算元数据 ---------------- */

export const COMPARE_OPERATORS: CompareOperator[] = ['==', '<>', '>', '>=', '<', '<='];

export const COMPARE_OPERATOR_LABELS: Record<CompareOperator, string> = {
  '==': '等于 ==',
  '<>': '不等于 <>',
  '>': '大于 >',
  '>=': '大于等于 >=',
  '<': '小于 <',
  '<=': '小于等于 <=',
};

export const MATH_OPERATORS: MathOperator[] = [
  'ADD',
  'SUB',
  'MUL',
  'DIV',
  'MOD',
  'NEG',
  'ABS',
  'CONV',
  'SHL',
  'SHR',
  'ROL',
  'ROR',
  'MOV',
];

export const MATH_OPERATOR_LABELS: Record<MathOperator, string> = {
  ADD: '加法 ADD',
  SUB: '减法 SUB',
  MUL: '乘法 MUL',
  DIV: '除法 DIV',
  MOD: '取余 MOD',
  NEG: '取负 NEG',
  ABS: '绝对值 ABS',
  CONV: '类型转换 CONV',
  SHL: '左移 SHL',
  SHR: '右移 SHR',
  ROL: '循环左移 ROL',
  ROR: '循环右移 ROR',
  MOV: '传送 MOV',
};

/** 只使用 a 一个源操作数的运算（b 不参与） */
export function isUnaryMathOperator(op: MathOperator): boolean {
  return op === 'MOV' || op === 'NEG' || op === 'ABS' || op === 'CONV';
}

/** 移位类运算（字级 16 位） */
export function isShiftMathOperator(op: MathOperator): boolean {
  return op === 'SHL' || op === 'SHR' || op === 'ROL' || op === 'ROR';
}

/** 需要整数操作数的运算（MOD / 移位） */
export function isIntegerMathOperator(op: MathOperator): boolean {
  return op === 'MOD' || isShiftMathOperator(op);
}

export function isCompareOperator(value: string): value is CompareOperator {
  return (COMPARE_OPERATORS as string[]).includes(value);
}

export function isMathOperator(value: string): value is MathOperator {
  return (MATH_OPERATORS as string[]).includes(value);
}

