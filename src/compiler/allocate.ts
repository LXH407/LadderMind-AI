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
import { ADDRESS_RANGES, WORD_AREA_RANGES, formatAddress, isWordArea, type AddressConvention } from '../utils/address';
import type { LadderProject, Variable, WordArea } from '../types';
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
  PidInstanceConfig,
  TypeRef,
} from '../ir/types';
import { ELEMENTARY_BITS, TYPE_BOOL } from '../ir/types';
import { BUILTIN_FB_TYPES, builtinFbType, isBuiltinFbType } from '../fblib';
import type { TypecheckResult } from './typecheck';
import { buildProjectLayout, FB_FIELD_BYTES, type PouScope } from './pouScope';
import { buildDataTypeTable, type DataFieldInfo } from './dataTypes';

/** 定时器/计数器实例大小（字节，16 字节对齐） */
export const INSTANCE_BYTES = 16;
/** PID 实例大小（字节）：整定参数 + 积分/微分状态，独立实例区 */
export const PID_INSTANCE_BYTES = 32;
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

/** 计数器实例字段布局（preset / current / flags；CTU / CTD / CTUD 共用） */
const CTU_FIELDS: InstanceField[] = [
  { name: 'preset', offset: 0, bits: 32, typeId: 'DINT' },
  { name: 'current', offset: 4, bits: 32, typeId: 'DINT' },
  { name: 'flags', offset: 8, bits: 8, typeId: 'WORD' },
];

/** PID 实例字段布局（Kp/Ki/Kd/采样时间/输出限幅/积分与微分状态，32 字节） */
const PID_FIELDS: InstanceField[] = [
  { name: 'kp', offset: 0, bits: 32, typeId: 'REAL' },
  { name: 'ki', offset: 4, bits: 32, typeId: 'REAL' },
  { name: 'kd', offset: 8, bits: 32, typeId: 'REAL' },
  { name: 'sampleMs', offset: 12, bits: 32, typeId: 'TIME' },
  { name: 'outMin', offset: 16, bits: 32, typeId: 'REAL' },
  { name: 'outMax', offset: 20, bits: 32, typeId: 'REAL' },
  { name: 'integral', offset: 24, bits: 32, typeId: 'REAL' },
  { name: 'lastError', offset: 28, bits: 32, typeId: 'REAL' },
];

/** 位区顺序固定：I → Q → M → R → S（与文档布局表一致） */
const BIT_SECTION_ORDER: BitAreaCode[] = ['I', 'Q', 'M', 'R', 'S'];

/** 字区顺序固定：IW → QW → MW（v1 独立字区，不复用位区字节） */
const WORD_SECTION_ORDER: WordArea[] = ['IW', 'QW', 'MW'];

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
  PID: 'PID 实例',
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
  if (variable?.type === 'INT') return { kind: 'elementary', id: 'INT' };
  if (variable?.type === 'DINT') return { kind: 'elementary', id: 'DINT' };
  if (variable?.type === 'REAL') return { kind: 'elementary', id: 'REAL' };
  if (variable?.type === 'TIME') return { kind: 'elementary', id: 'TIME' };
  if (variable?.type === 'TIMER') return { kind: 'fb', fbTypeId: 'TON' };
  if (variable?.type === 'COUNTER') return { kind: 'fb', fbTypeId: 'CTU' };
  if (variable?.type === 'PID') return { kind: 'fb', fbTypeId: 'PID' };
  return TYPE_BOOL;
}

export interface AllocationResult {
  memoryMap: MemoryMap;
  /** 规范地址 → 符号 */
  symbols: Map<string, MemSymbol>;
  /** POU id → 局部作用域（字段偏移） */
  scopes: Map<string, PouScope>;
  /** FB 类型名（大写）→ 引脚定义（内建类型来自 fblib） */
  fbPinTable: Record<string, Array<{ name: string; direction: 'IN' | 'OUT'; type: string }>>;
  errors: CompileError[];
}

export interface AllocationOptions {
  convention?: AddressConvention;
}

interface PendingSymbol {
  canonical: string;
  area: BitAreaCode | 'T' | 'C' | 'PID' | WordArea;
  offset: number;
  variable?: Variable;
  declared: boolean;
  fbTypeId?: string;
  /** 计数器常数预设值（CTUD 的 PV 由实例初值提供） */
  counterPreset?: number;
  /** PID 整定参数 */
  pidConfig?: PidInstanceConfig;
  /** 全局数组：元素个数 / 步长 / 单元素字节 */
  array?: { lower: number; upper: number; count: number; stride: number; elementBytes: number; elementType: string };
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
  const layout = buildProjectLayout(project);

  // 1. 变量表声明（含未被梯级引用的地址：变量监视需要）
  const typeTable = buildDataTypeTable(project).types;
  for (const variable of project.variables) {
    const resolved = resolveAddress(variable.address);
    if (!resolved) continue;
    const isInstance = resolved.ref.width === 'INSTANCE';
    const isWord = resolved.ref.width === 'WORD';
    // C0.Q / C0.CV 是实例成员，共享 C0 的符号与实例槽
    const canonical = resolved.canonical;
    if (pending.has(canonical)) continue;
    let array: PendingSymbol['array'];
    if (variable.array) {
      const lower = Math.trunc(variable.array.lower);
      const upper = Math.trunc(variable.array.upper);
      if (lower > upper) {
        errors.push({
          code: 'E6023',
          severity: 'error',
          message: `全局数组「${variable.address}」的上下界 ${lower}..${upper} 非法。期望下界 ≤ 上界；请修正变量表。`,
          address: canonical,
        });
        continue;
      }
      if (typeTable.has(variable.type.toUpperCase())) {
        errors.push({
          code: 'E6025',
          severity: 'error',
          message: `全局变量「${variable.address}」使用了 UDT 类型「${variable.type}」。全局 UDT 变量不支持；请在 POU 局部变量表声明（作为 FB 字段 / 实例区数据），或改为基本类型数组。`,
          address: canonical,
        });
        continue;
      }
      const bitArea = resolved.ref.area === 'I' || resolved.ref.area === 'Q' || resolved.ref.area === 'M';
      const wordArea = resolved.ref.area === 'IW' || resolved.ref.area === 'QW' || resolved.ref.area === 'MW';
      if (!bitArea && !wordArea) {
        errors.push({
          code: 'E6024',
          severity: 'error',
          message: `全局数组「${variable.address}」只能声明在 I/Q/M 位区（BOOL）或 IW/QW/MW 字区（INT/DINT/REAL/TIME/WORD）；实际落在 ${resolved.ref.area} 区。`,
          address: canonical,
        });
        continue;
      }
      if (bitArea && variable.type !== 'BOOL') {
        errors.push({
          code: 'E6024',
          severity: 'error',
          message: `位区数组「${variable.address}」的元素类型必须是 BOOL，实际为 ${variable.type}。请改到字区或把元素类型改为 BOOL。`,
          address: canonical,
        });
        continue;
      }
      if (wordArea && (variable.type === 'BOOL' || variable.type === 'TIMER' || variable.type === 'COUNTER' || variable.type === 'PID')) {
        errors.push({
          code: 'E6024',
          severity: 'error',
          message: `字区数组「${variable.address}」的元素类型必须是 INT / DINT / REAL / TIME / WORD，实际为 ${variable.type}。请修正类型。`,
          address: canonical,
        });
        continue;
      }
      const stride = wordArea ? (variable.type === 'DINT' || variable.type === 'REAL' ? 2 : 1) : 1;
      array = {
        lower,
        upper,
        count: upper - lower + 1,
        stride,
        elementBytes: wordArea ? stride * 2 : 1,
        elementType: variable.type,
      };
    }
    pending.set(canonical, {
      canonical,
      area: isInstance
        ? (resolved.ref.area as 'T' | 'C' | 'PID')
        : isWord
          ? (resolved.ref.area as WordArea)
          : (resolved.ref.area as BitAreaCode),
      offset: resolved.index,
      variable,
      declared: true,
      fbTypeId: isInstance
        ? resolved.ref.area === 'T'
          ? 'TON'
          : resolved.ref.area === 'PID'
            ? 'PID'
            : 'CTU'
        : undefined,
      array,
    });
  }

  // 2. 元件隐式引用（变量表未声明的地址）
  for (const [canonical, info] of typecheck.referenced) {
    const existing = pending.get(canonical);
    if (existing) {
      // 变量表已声明：用元件信息补齐实例类型 / 计数器预设 / PID 参数
      if (info.variableArea === 'T' && info.fbTypeId) {
        existing.fbTypeId = info.fbTypeId;
      }
      if (info.variableArea === 'C') {
        existing.fbTypeId = info.fbTypeId ?? existing.fbTypeId;
        if (info.counterPreset !== undefined) existing.counterPreset = info.counterPreset;
      }
      if (info.variableArea === 'PID' && info.pidConfig) {
        existing.fbTypeId = info.fbTypeId ?? 'PID';
        existing.pidConfig = info.pidConfig;
      }
      continue;
    }
    const variable = typecheck.variableByAddress.get(canonical);
    const isInstance = info.variableArea === 'T' || info.variableArea === 'C' || info.variableArea === 'PID';
    pending.set(canonical, {
      canonical,
      area: isInstance
        ? (info.variableArea as 'T' | 'C' | 'PID')
        : info.variableArea === 'X'
          ? 'I'
          : info.variableArea === 'Y'
            ? 'Q'
            : 'M',
      offset: info.index,
      variable,
      declared: false,
      fbTypeId: isInstance
        ? (info.fbTypeId ?? (info.variableArea === 'T' ? 'TON' : info.variableArea === 'PID' ? 'PID' : 'CTU'))
        : undefined,
      counterPreset: info.variableArea === 'C' ? info.counterPreset : undefined,
      pidConfig: info.variableArea === 'PID' ? info.pidConfig : undefined,
    });
  }

  // 3. 字区隐式引用（比较 / 运算块引用了变量表未声明的 MW0 等）
  typecheck.wordReferences.forEach((info, canonical) => {
    if (pending.has(canonical)) return;
    pending.set(canonical, {
      canonical,
      area: info.area,
      offset: info.index,
      variable: typecheck.variableByAddress.get(canonical),
      declared: false,
    });
  });

  // 4. 区段布局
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

  // 字区（v1 独立字区：每字 2 字节，与位区字节不重叠）
  for (const area of WORD_SECTION_ORDER) {
    const count = WORD_AREA_RANGES[area];
    const byteLength = count * 2;
    sections.push({
      area,
      width: 'WORD',
      count,
      used: 0,
      baseByte: cursor,
      byteLength,
      visibility: area === 'IW' ? 'SCAN_HEAD_LATCH' : 'IMMEDIATE',
      writable: area !== 'IW',
      note:
        area === 'IW'
          ? '输入字：扫描头锁存，只读'
          : area === 'QW'
            ? '输出字：写本扫描映像，扫描末提交'
            : '中间字：单映像，本扫描内立即可见',
    });
    cursor += byteLength;
  }

  const instanceSpecs: Array<{ area: 'T' | 'C' | 'PID'; count: number; bytes: number; note: string }> = [
    { area: 'T', count: ADDRESS_RANGES.T, bytes: INSTANCE_BYTES, note: '定时器实例区（每实例 16B）' },
    { area: 'C', count: ADDRESS_RANGES.C, bytes: INSTANCE_BYTES, note: '计数器实例区（每实例 16B：preset / current / flags）' },
    { area: 'PID', count: ADDRESS_RANGES.PID, bytes: PID_INSTANCE_BYTES, note: 'PID 实例区（每实例 32B：整定参数 + 积分/微分状态）' },
  ];
  for (const spec of instanceSpecs) {
    const byteLength = spec.count * spec.bytes;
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

  // 功能块实例区（v3）：每字段 16B，实例大小由 FB 类型模板决定（支持嵌套）
  const fbByteLength = layout.fieldCount * FB_FIELD_BYTES;
  const fbSection: MemSection = {
    area: 'FB',
    width: 'INSTANCE',
    count: Math.max(1, layout.instances.length),
    used: layout.instances.length,
    baseByte: cursor,
    byteLength: fbByteLength,
    visibility: 'IMMEDIATE',
    writable: false,
    note: `功能块实例区：${layout.instances.length} 个实例 / ${layout.fieldCount} 字段 × ${FB_FIELD_BYTES}B（实例状态跨扫描保持）`,
  };
  sections.push(fbSection);
  cursor += fbByteLength;

  // 5. 符号 + 实例槽（顺序固定：区序 → 序号，保证产物稳定）
  const areaOrder: AreaCode[] = ['I', 'Q', 'M', 'R', 'S', 'IW', 'QW', 'MW', 'T', 'C', 'PID', 'FB', 'L'];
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
    // used 记录区高水位（最大序号 + 占用），比"符号个数"更能反映实际占用
    const span = entry.array ? entry.array.count * entry.array.stride : 1;
    if (entry.offset + span > section.count) {
      errors.push({
        code: 'E4001',
        severity: 'error',
        message: `${AREA_NAME[entry.area]} 容量不足：数组「${entry.canonical}」需要序号 ${entry.offset} ~ ${entry.offset + span - 1}（${entry.array?.count ?? 1} 个元素），超出容量 ${section.count}。请缩小数组或扩展容量。`,
        address: entry.canonical,
      });
      continue;
    }
    section.used = Math.max(section.used, entry.offset + span);

    if (entry.area === 'T' || entry.area === 'C' || entry.area === 'PID') {
      const fbTypeId = entry.fbTypeId ?? (entry.area === 'T' ? 'TON' : entry.area === 'PID' ? 'PID' : 'CTU');
      const sizeBytes = entry.area === 'PID' ? PID_INSTANCE_BYTES : INSTANCE_BYTES;
      const slot = nextSlot;
      nextSlot += 1;
      instances.push({
        slot,
        area: entry.area,
        index: entry.offset,
        symbolId: entry.canonical,
        displayName: formatAddress(entry.canonical, convention),
        byteOffset: section.baseByte + entry.offset * sizeBytes,
        sizeBytes,
        fbTypeId,
        fields: fbTypeId === 'TON' ? TON_FIELDS : fbTypeId === 'PID' ? PID_FIELDS : CTU_FIELDS,
        initial: entry.area === 'C' ? entry.counterPreset : undefined,
        pid: entry.area === 'PID' ? entry.pidConfig : undefined,
      });
      const symbol: MemSymbol = {
        symbolId: entry.canonical,
        displayName: formatAddress(entry.canonical, convention),
        area: entry.area,
        offset: entry.offset,
        bits: sizeBytes * 8,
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

    const type: TypeRef = isWordArea(entry.area)
      ? entry.variable
        ? typeOfVariable(entry.variable)
        : { kind: 'elementary', id: 'DINT' }
      : typeOfVariable(entry.variable);
    const symbol: MemSymbol = {
      symbolId: entry.canonical,
      displayName: formatAddress(entry.canonical, convention),
      area: entry.area,
      offset: entry.offset,
      bits: entry.array
        ? entry.array.count * (isWordArea(entry.area) ? entry.array.stride * 16 : 1)
        : ELEMENTARY_BITS[type.kind === 'elementary' ? type.id : 'BOOL'],
      type: entry.array
        ? {
            kind: 'array',
            arrayId: `${entry.canonical}[${entry.array.lower}..${entry.array.upper}]`,
            lower: entry.array.lower,
            upper: entry.array.upper,
            element: type,
          }
        : type,
      retain: false,
      declared: entry.declared,
      name: entry.variable?.name,
      elements: entry.array?.count,
      elementBytes: entry.array?.elementBytes,
      stride: entry.array?.stride,
      arrayRange: entry.array ? { lower: entry.array.lower, upper: entry.array.upper } : undefined,
    };
    symbols.push(symbol);
    symbolsByCanonical.set(entry.canonical, symbol);
  }

  // 功能块实例符号（实例路径，如 MAIN.MyTimer）：按实例声明顺序，确定性
  const fbScopeByType = new Map<string, PouScope>();
  for (const scope of layout.scopes.values()) {
    if (scope.pou.kind === 'FUNCTION_BLOCK') fbScopeByType.set(scope.pou.name.toUpperCase(), scope);
  }
  for (const inst of layout.instances) {
    const slot = nextSlot;
    nextSlot += 1;
    const sizeBytes = inst.fieldCount * FB_FIELD_BYTES;
    const builtin = isBuiltinFbType(inst.fbType) ? builtinFbType(inst.fbType) : undefined;
    const userScope = builtin ? undefined : fbScopeByType.get(inst.fbType);
    const fields: InstanceField[] = builtin
      ? builtin.stateFields.map((field) => ({
          name: field.name,
          offset: field.index * FB_FIELD_BYTES,
          bits: 32,
          typeId: 'DINT',
        }))
      : (userScope?.order ?? [])
          .filter((binding) => binding.kind !== 'temp')
          .map((binding) => ({
            name: `${binding.name}${binding.kind === 'instance' ? ` : ${binding.fbType}` : ` : ${binding.type}`}`,
            offset: (binding.fieldOffset ?? 0) * FB_FIELD_BYTES,
            bits: binding.kind === 'instance' ? (binding.fieldCount ?? 0) * FB_FIELD_BYTES * 8 : 16,
            typeId: binding.type === 'REAL' ? 'REAL' : binding.type === 'BOOL' ? 'BOOL' : binding.type === 'TIME' ? 'TIME' : 'DINT',
          }));
    instances.push({
      slot,
      area: 'FB',
      index: inst.baseField,
      symbolId: inst.path,
      displayName: inst.path,
      byteOffset: fbSection.baseByte + inst.baseField * FB_FIELD_BYTES,
      sizeBytes,
      fbTypeId: inst.fbType,
      fields,
      path: inst.path,
      ownerPou: inst.ownerPouName,
      baseField: inst.baseField,
    });
    const symbol: MemSymbol = {
      symbolId: inst.path,
      displayName: inst.path,
      area: 'FB',
      offset: inst.baseField,
      bits: sizeBytes * 8,
      type: { kind: 'fb', fbTypeId: inst.fbType },
      retain: false,
      slot,
      fbTypeId: inst.fbType,
      declared: true,
      name: inst.varName,
      path: inst.path,
      ownerPou: inst.ownerPouName,
    };
    symbols.push(symbol);
    symbolsByCanonical.set(inst.path, symbol);
  }
  fbSection.used = Math.max(1, instances.filter((instance) => instance.area === 'FB').length);

  // 局部数组 / UDT 符号（折叠到变量级：元素数量 + 字节数，不逐元素生成符号）
  const memberPreview = (fields: DataFieldInfo[] | undefined, baseOffset: number): MemSymbol['members'] =>
    (fields ?? []).map((field) => ({
      name: field.name,
      offset: baseOffset + field.offset,
      bits: field.array ? field.array.fieldCount * FB_FIELD_BYTES * 8 : field.type.fieldCount * FB_FIELD_BYTES * 8,
      typeName: field.array ? `ARRAY OF ${field.type.name}` : field.type.name,
      elements: field.array?.count,
    }));
  for (const scope of layout.scopes.values()) {
    for (const binding of scope.order) {
      if (binding.kind === 'temp') continue;
      if (!binding.array && binding.dataType?.kind !== 'udt') continue;
      const symbolId = `${scope.pou.name}.${binding.name}`;
      if (symbolsByCanonical.has(symbolId)) continue;
      const absField = scope.instanceBase + (binding.fieldOffset ?? 0);
      const span = binding.span ?? binding.array?.fieldCount ?? binding.dataType?.fieldCount ?? 1;
      const type: TypeRef = binding.array
        ? {
            kind: 'array',
            arrayId: `${symbolId}[${binding.array.lower}..${binding.array.upper}]`,
            lower: binding.array.lower,
            upper: binding.array.upper,
            element: binding.array.element.typeRef,
          }
        : (binding.dataType?.typeRef ?? { kind: 'elementary', id: 'BOOL' });
      const symbol: MemSymbol = {
        symbolId,
        displayName: symbolId,
        area: 'FB',
        offset: absField,
        bits: span * FB_FIELD_BYTES * 8,
        type,
        retain: false,
        declared: true,
        name: binding.name,
        path: symbolId,
        ownerPou: scope.pou.name,
        byteOffset: absField * FB_FIELD_BYTES,
        elements: binding.array?.count,
        elementBytes: binding.array ? binding.array.element.fieldCount * FB_FIELD_BYTES : undefined,
        stride: binding.array?.stride,
        arrayRange: binding.array ? { lower: binding.array.lower, upper: binding.array.upper } : undefined,
        members: binding.dataType?.kind === 'udt'
          ? memberPreview(binding.dataType.order, absField)
          : binding.array?.element.kind === 'udt'
            ? memberPreview(binding.array.element.order, absField)
            : undefined,
      };
      symbols.push(symbol);
      symbolsByCanonical.set(symbolId, symbol);
    }
  }

  const fbPinTable: Record<string, Array<{ name: string; direction: 'IN' | 'OUT'; type: string }>> = {};
  for (const def of Object.values(BUILTIN_FB_TYPES)) {
    fbPinTable[def.name] = def.pins.map((pin) => ({ name: pin.name, direction: pin.direction, type: pin.type }));
  }
  for (const scope of layout.scopes.values()) {
    if (scope.pou.kind !== 'FUNCTION_BLOCK') continue;
    const pins: Array<{ name: string; direction: 'IN' | 'OUT'; type: string }> = [];
    for (const binding of scope.order) {
      if (binding.section === 'VAR_INPUT') pins.push({ name: binding.name, direction: 'IN', type: binding.type });
      else if (binding.section === 'VAR_OUTPUT') pins.push({ name: binding.name, direction: 'OUT', type: binding.type });
      else if (binding.section === 'VAR_IN_OUT') {
        pins.push({ name: binding.name, direction: 'IN', type: binding.type });
        pins.push({ name: binding.name, direction: 'OUT', type: binding.type });
      }
    }
    fbPinTable[scope.pou.name.toUpperCase()] = pins;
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
      note: '计数器实例区：CTU / CTD / CTUD 写实例，CV 与完成位可直接监视',
    },
    {
      area: 'PID',
      read: 'IMMEDIATE',
      write: 'IMMEDIATE',
      writable: false,
      note: 'PID 实例区：整定参数与积分状态跨扫描保持，同址多实例报 E2011',
    },
    {
      area: 'IW',
      read: 'SCAN_HEAD_LATCH',
      write: 'FORBIDDEN',
      writable: false,
      note: '输入字：扫描头锁存，程序只读（写入报 E3014）',
    },
    {
      area: 'QW',
      read: 'PREV_SCAN_COMMIT',
      write: 'SCAN_END_COMMIT',
      writable: true,
      note: '输出字：读上一扫描末映像，写本扫描映像并在扫描末提交',
    },
    {
      area: 'MW',
      read: 'IMMEDIATE',
      write: 'IMMEDIATE',
      writable: true,
      note: '中间字：单映像，前一条指令写、后一条指令读到新值',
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
    fbBytes: fbByteLength,
    tempSlots: 0,
  };

  return { memoryMap, symbols: symbolsByCanonical, scopes: layout.scopes, fbPinTable, errors };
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
