/**
 * 内存布局与实例区分配（编译流水线 ④）。
 *
 * 布局规则（docs §2.3.3）：
 * - 位区按固定顺序排布，字视图（IW/QW/MW）与位区共享同一段字节，**不单独分配**；
 * - `T` / `C` 各有独立实例区，每实例 16 字节（preset / elapsed / flags）；
 * - `L` 临时栈在 lowering 得到临时槽数后追加，单独记录 `tempBytes`。
 *
 * 所有容量都来自 `utils/address.ADDRESS_RANGES`（单一来源），这里不写死 18 / 32。
 */
import { ADDRESS_RANGES, formatAddress, type AddressConvention } from '../utils/address';
import type { LadderProject, Variable } from '../types';
import { bitsToBytes, resolveAddress } from '../ir/addressSpace';
import type {
  AreaCode,
  AreaPolicy,
  BitAreaCode,
  CompileError,
  InstanceField,
  InstanceSlot,
  MemSection,
  MemSymbol,
  MemoryMap,
  TypeRef,
} from '../ir/types';
import { ELEMENTARY_BITS, TYPE_BOOL } from '../ir/types';
import type { TypecheckResult } from './typecheck';

/** 定时器/计数器实例大小（字节，16 字节对齐） */
export const INSTANCE_BYTES = 16;
/** 临时槽大小（字节）：容纳 DINT / REAL / TIME */
export const TEMP_SLOT_BYTES = 8;
/** 临时栈上限（E4003 判定） */
export const MAX_TEMP_SLOTS = 512;

/** TON 实例字段布局（写死在分配器里，VM 按此解码） */
const TON_FIELDS: InstanceField[] = [
  { name: 'presetMs', offset: 0, bits: 32, typeId: 'TIME' },
  { name: 'elapsedMs', offset: 4, bits: 32, typeId: 'TIME' },
  { name: 'flags', offset: 8, bits: 8, typeId: 'WORD' },
];

/** CTU 实例字段布局（v1 只分配不使用；C 区在编译期报 E9001） */
const CTU_FIELDS: InstanceField[] = [
  { name: 'preset', offset: 0, bits: 32, typeId: 'DINT' },
  { name: 'current', offset: 4, bits: 32, typeId: 'DINT' },
  { name: 'flags', offset: 8, bits: 8, typeId: 'WORD' },
];

/** 位区顺序固定：I → Q → M → R → S（与文档布局表一致） */
const BIT_SECTION_ORDER: BitAreaCode[] = ['I', 'Q', 'M', 'R', 'S'];

/** R / S 是 IR 层保留区（项目模型暂无），按文档容量预留 */
const RESERVED_BIT_CAPACITY: Partial<Record<BitAreaCode, number>> = { R: 128, S: 32 };

/** 区中文名（诊断文案用） */
const AREA_NAME: Record<AreaCode, string> = {
  I: '输入 I',
  Q: '输出 Q',
  M: '中间继电器 M',
  R: '保持位 R',
  S: '系统位 S',
  T: '定时器 T',
  C: '计数器 C',
  FB: '功能块实例 FB',
  L: '临时区 L',
  IW: '输入字 IW',
  QW: '输出字 QW',
  MW: '中间字 MW',
};

function bitCapacityOf(area: BitAreaCode): number {
  if (area === 'I') return ADDRESS_RANGES.X;
  if (area === 'Q') return ADDRESS_RANGES.Y;
  if (area === 'M') return ADDRESS_RANGES.M;
  return RESERVED_BIT_CAPACITY[area] ?? 0;
}

function bitVisibilityOf(area: BitAreaCode): MemSection['visibility'] {
  // I 只在扫描头锁存；Q 的写入在扫描末提交（读到的仍是上一扫描末映像，见 areaPolicies）
  return area === 'I' ? 'SCAN_HEAD_LATCH' : 'IMMEDIATE';
}

function typeOfVariable(variable: Variable | undefined, instanceFb?: string): TypeRef {
  if (instanceFb) return { kind: 'fb', fbTypeId: instanceFb };
  if (variable?.type === 'WORD') return { kind: 'elementary', id: 'WORD' };
  if (variable?.type === 'TIMER') return { kind: 'fb', fbTypeId: 'TON' };
  return TYPE_BOOL;
}

export interface AllocationResult {
  memoryMap: MemoryMap;
  /** 规范地址 → 符号 */
  symbols: Map<string, MemSymbol>;
  errors: CompileError[];
}

export interface AllocationOptions {
  convention?: AddressConvention;
}

interface PendingSymbol {
  canonical: string;
  area: BitAreaCode | 'T' | 'C';
  offset: number;
  variable?: Variable;
  declared: boolean;
  fbTypeId?: string;
}

/**
 * 生成内存布局与符号表。返回的 `MemoryMap` 尚未包含 `L` 临时栈，
 * 由 `appendTempStack()` 在 lowering 之后补齐（临时槽数只有 lowering 才知道）。
 */
export function allocate(
  project: LadderProject,
  typecheck: TypecheckResult,
  options: AllocationOptions = {},
): AllocationResult {
  const convention = options.convention ?? 'iec';
  const errors: CompileError[] = [];
  const pending = new Map<string, PendingSymbol>();

  // 1. 变量表声明（含未被梯级引用的地址：变量监视需要）
  for (const variable of project.variables) {
    const resolved = resolveAddress(variable.address);
    if (!resolved) continue;
    const isInstance = resolved.ref.width === 'INSTANCE';
    pending.set(variable.address, {
      canonical: variable.address,
      area: isInstance ? (resolved.ref.area as 'T' | 'C') : (resolved.ref.area as BitAreaCode),
      offset: resolved.index,
      variable,
      declared: true,
      fbTypeId: isInstance ? (resolved.ref.area === 'T' ? 'TON' : 'CTU') : undefined,
    });
  }

  // 2. 元件隐式引用（变量表未声明的地址）
  for (const [canonical, info] of typecheck.referenced) {
    if (pending.has(canonical)) continue;
    const variable = typecheck.variableByAddress.get(canonical);
    const isInstance = info.variableArea === 'T' || info.variableArea === 'C';
    pending.set(canonical, {
      canonical,
      area: isInstance
        ? (info.variableArea as 'T' | 'C')
        : info.variableArea === 'X'
          ? 'I'
          : info.variableArea === 'Y'
            ? 'Q'
            : 'M',
      offset: info.index,
      variable,
      declared: false,
      fbTypeId: isInstance ? (info.variableArea === 'T' ? 'TON' : 'CTU') : undefined,
    });
  }

  // 3. 区段布局
  const sections: MemSection[] = [];
  let cursor = 0;
  for (const area of BIT_SECTION_ORDER) {
    const count = bitCapacityOf(area);
    const byteLength = bitsToBytes(count);
    sections.push({
      area,
      width: 'BIT',
      count,
      used: 0,
      baseByte: cursor,
      byteLength,
      visibility: bitVisibilityOf(area),
      writable: area !== 'I' && area !== 'S',
      note:
        area === 'I'
          ? '扫描头锁存，扫描内只读'
          : area === 'Q'
            ? '写本扫描映像，扫描末提交；读上一扫描末映像'
            : area === 'M'
              ? '单映像，本扫描内立即可见'
              : 'v1 保留区，未使用',
    });
    cursor += byteLength;
  }

  const instanceSpecs: Array<{ area: 'T' | 'C'; count: number; note: string }> = [
    { area: 'T', count: ADDRESS_RANGES.T, note: '定时器实例区（每实例 16B）' },
    { area: 'C', count: ADDRESS_RANGES.C, note: '计数器实例区（v1 未启用语义）' },
  ];
  for (const spec of instanceSpecs) {
    const byteLength = spec.count * INSTANCE_BYTES;
    sections.push({
      area: spec.area,
      width: 'INSTANCE',
      count: spec.count,
      used: 0,
      baseByte: cursor,
      byteLength,
      visibility: 'IMMEDIATE',
      writable: false,
      note: spec.note,
    });
    cursor += byteLength;
  }

  // 4. 符号 + 实例槽（顺序固定：区序 → 序号，保证产物稳定）
  const areaOrder: AreaCode[] = ['I', 'Q', 'M', 'R', 'S', 'T', 'C', 'FB', 'L'];
  const sorted = [...pending.values()].sort((left, right) => {
    const areaDiff = areaOrder.indexOf(left.area) - areaOrder.indexOf(right.area);
    return areaDiff !== 0 ? areaDiff : left.offset - right.offset;
  });

  const symbols: MemSymbol[] = [];
  const instances: InstanceSlot[] = [];
  const symbolsByCanonical = new Map<string, MemSymbol>();
  let nextSlot = 0;

  for (const entry of sorted) {
    const section = sections.find((item) => item.area === entry.area);
    if (!section) continue;
    if (entry.offset >= section.count) {
      errors.push({
        code: 'E4001',
        severity: 'error',
        message: `${AREA_NAME[entry.area]} 容量不足：地址「${entry.canonical}」的序号 ${entry.offset} 超出容量 ${section.count}。请精简程序或扩展容量。`,
        address: entry.canonical,
      });
      continue;
    }
    // used 记录区高水位（最大序号 + 1），比"符号个数"更能反映实际占用
    section.used = Math.max(section.used, entry.offset + 1);

    if (entry.area === 'T' || entry.area === 'C') {
      const fbTypeId = entry.fbTypeId ?? (entry.area === 'T' ? 'TON' : 'CTU');
      const slot = nextSlot;
      nextSlot += 1;
      instances.push({
        slot,
        area: entry.area,
        index: entry.offset,
        symbolId: entry.canonical,
        displayName: formatAddress(entry.canonical, convention),
        byteOffset: section.baseByte + entry.offset * INSTANCE_BYTES,
        sizeBytes: INSTANCE_BYTES,
        fbTypeId,
        fields: fbTypeId === 'TON' ? TON_FIELDS : CTU_FIELDS,
      });
      const symbol: MemSymbol = {
        symbolId: entry.canonical,
        displayName: formatAddress(entry.canonical, convention),
        area: entry.area,
        offset: entry.offset,
        bits: INSTANCE_BYTES * 8,
        type: typeOfVariable(entry.variable, fbTypeId),
        retain: false,
        slot,
        fbTypeId,
        declared: entry.declared,
        name: entry.variable?.name,
      };
      symbols.push(symbol);
      symbolsByCanonical.set(entry.canonical, symbol);
      continue;
    }

    const type = typeOfVariable(entry.variable);
    const symbol: MemSymbol = {
      symbolId: entry.canonical,
      displayName: formatAddress(entry.canonical, convention),
      area: entry.area,
      offset: entry.offset,
      bits: ELEMENTARY_BITS[type.kind === 'elementary' ? type.id : 'BOOL'],
      type,
      retain: false,
      declared: entry.declared,
      name: entry.variable?.name,
    };
    symbols.push(symbol);
    symbolsByCanonical.set(entry.canonical, symbol);
  }

  const areaPolicies: AreaPolicy[] = [
    {
      area: 'I',
      read: 'SCAN_HEAD_LATCH',
      write: 'FORBIDDEN',
      writable: false,
      note: '扫描头由输入采样整体刷新；程序写入报 E3010',
    },
    {
      area: 'Q',
      read: 'PREV_SCAN_COMMIT',
      write: 'SCAN_END_COMMIT',
      writable: true,
      note: '读到上一扫描末输出映像；写入本扫描映像，扫描末提交',
    },
    {
      area: 'M',
      read: 'IMMEDIATE',
      write: 'IMMEDIATE',
      writable: true,
      note: '单映像：前一条指令写、后一条指令读到新值（不再双缓冲）',
    },
    {
      area: 'R',
      read: 'IMMEDIATE',
      write: 'IMMEDIATE',
      writable: true,
      note: 'v1 保留区，未使用',
    },
    {
      area: 'S',
      read: 'IMMEDIATE',
      write: 'IMMEDIATE',
      writable: false,
      note: 'v1 保留区，仅运行期写',
    },
    {
      area: 'T',
      read: 'IMMEDIATE',
      write: 'IMMEDIATE',
      writable: false,
      note: '实例区：调用返回后立即可见，跨扫描保持',
    },
    {
      area: 'C',
      read: 'IMMEDIATE',
      write: 'IMMEDIATE',
      writable: false,
      note: '实例区已分配，但 v1 未实现计数语义（使用即报 E9001）',
    },
    {
      area: 'L',
      read: 'FRAME_LOCAL',
      write: 'FRAME_LOCAL',
      writable: true,
      note: '每次 POU 调用清零，仅本帧可见',
    },
  ];

  const memoryMap: MemoryMap = {
    sections,
    symbols,
    instances,
    areaPolicies,
    totalBytes: cursor,
    tempBytes: 0,
    fbBytes: 0,
    tempSlots: 0,
  };

  return { memoryMap, symbols: symbolsByCanonical, errors };
}

/**
 * 追加 `L` 临时栈段并回填统计。
 * 纯函数：返回新的 `MemoryMap`，不修改入参。
 */
export function appendTempStack(memoryMap: MemoryMap, tempSlots: number): MemoryMap {
  const tempBytes = tempSlots * TEMP_SLOT_BYTES;
  const lastEnd = memoryMap.sections.reduce(
    (end, section) => Math.max(end, section.baseByte + section.byteLength),
    0,
  );
  const sections = memoryMap.sections.filter((section) => section.area !== 'L');
  sections.push({
    area: 'L',
    width: 'WORD',
    count: tempSlots,
    used: tempSlots,
    baseByte: lastEnd,
    byteLength: tempBytes,
    visibility: 'FRAME_LOCAL',
    writable: true,
    note: `临时栈：${tempSlots} 槽 × ${TEMP_SLOT_BYTES}B`,
  });
  return {
    ...memoryMap,
    sections,
    tempBytes,
    tempSlots,
    totalBytes: lastEnd + tempBytes,
  };
}
