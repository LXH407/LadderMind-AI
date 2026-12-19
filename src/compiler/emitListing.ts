/**
 * 产物发射（编译流水线 ⑧）：指令表 + 交叉引用表 + 稳定指纹。
 *
 * 指令表的列固定为「地址 / 操作码 / 操作数 / 注释」；
 * 交叉引用表按「地址 → 被哪些指令读 / 写 / 标注」聚合。
 *
 * 指纹只覆盖语义相关内容（指令、类型、布局、源码定位），
 * 不含显示约定、注释文本、时间戳与随机数，保证同一程序两次编译字节级一致。
 */
import type { AddressConvention } from '../utils/address';
import { displayAddress } from '../ir/addressSpace';
import { mnemonicOf, operandsOf } from '../ir/opcodes';
import type {
  AreaAccess,
  CompileError,
  CrossRefEntry,
  CrossRefRef,
  Instr,
  IRBlock,
  IRPou,
  InstanceSlot,
  ListingLine,
  ListingTable,
  MemoryMap,
  Operand,
  TypeRef,
  VarDecl,
} from '../ir/types';
import { COMPILER_VERSION, IR_VERSION } from '../ir/types';
import { hashOf } from '../ir/serialize';

export interface EmitContext {
  convention: AddressConvention;
  /** 实例槽位 → 显示名（T0 / C0） */
  instances: Map<number, InstanceSlot>;
  /** 当前 POU 的实例字段显示名（指令表按 POU 切换） */
  localNames?: Record<string, string>;
  /** 当前 POU 的 VAR_TEMP 显示名 */
  frameNames?: Record<string, string>;
}

/** 操作数渲染：`t3` / `I0.0` / `T0` / `T#3000ms` / `MAIN.MyTimer` */
export function renderOperand(operand: Operand | undefined, ctx: EmitContext): string {
  if (!operand) return '';
  switch (operand.k) {
    case 'const':
      return renderConst(operand.type, operand.value);
    case 'temp':
      return `t${operand.index}`;
    case 'slot':
      return ctx.instances.get(operand.slot)?.displayName ?? `slot#${operand.slot}`;
    case 'local':
      return ctx.localNames?.[String(operand.index)] ?? `f${operand.index}`;
    case 'frame':
      return ctx.frameNames?.[String(operand.index)] ?? `T${operand.index}`;
    case 'pou':
      return operand.name;
    case 'bit':
      return displayAddress({ area: operand.area, offset: operand.bit, width: 'BIT' }, ctx.convention);
    case 'word':
      return `${operand.area}${operand.word}`;
    case 'label':
      return `L${operand.id}`;
    default:
      return '?';
  }
}

function renderConst(type: TypeRef, value: boolean | number): string {
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (type.kind === 'elementary' && type.id === 'TIME') return `T#${value}ms`;
  return String(value);
}

/** 区属性渲染，例如 `Q 写@扫描末`，让"何时可见"出现在指令表里 */
export function renderAccess(access: AreaAccess | undefined): string {
  if (!access) return '';
  const mode = access.mode === 'read' ? '读' : '写';
  const visibility =
    access.visibility === 'SCAN_HEAD_LATCH'
      ? '扫描头锁存'
      : access.visibility === 'PREV_SCAN_COMMIT'
        ? '上一扫描末提交'
        : access.visibility === 'SCAN_END_COMMIT'
          ? '扫描末提交'
          : access.visibility === 'FRAME_LOCAL'
            ? '本帧'
            : '立即';
  return `${access.area} 区${mode}@${visibility}`;
}

/** 指令的操作数字符串：按元数据的操作数模式拼 `dst=..., a=...` */
export function renderOperands(instr: Instr, ctx: EmitContext): string {
  const pattern = operandsOf(instr.op);
  if (pattern === '-' || pattern === '?') return '';
  // 元数据的操作数名按**位置**对应 dst / a / b / c（IR-3：四操作数定长）
  const names = pattern.split(',').map((token) => token.trim());
  const slots: Array<Operand | undefined> = [instr.dst, instr.a, instr.b, instr.c];
  const defaults = ['dst', 'a', 'b', 'c'];
  const parts: string[] = [];
  slots.forEach((operand, index) => {
    if (!operand) return;
    parts.push(`${names[index] ?? defaults[index]}=${renderOperand(operand, ctx)}`);
  });
  (instr.extra ?? []).forEach((operand, index) => {
    parts.push(`${index === 0 ? 'auto' : index === 1 ? 'manual' : `x${index}`}=${renderOperand(operand, ctx)}`);
  });
  return parts.join(', ');
}

function displayWidth(text: string): number {
  let width = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    // 中日韩方块字按 2 列宽，避免在终端/报告里对不齐
    width += code >= 0x4e00 && code <= 0x9fa5 ? 2 : 1;
  }
  return width;
}

function padCell(text: string, width: number, textWidth: number): string {
  return text + ' '.repeat(Math.max(0, width - textWidth));
}

function toText(headers: string[], rows: string[][]): string {
  // 先算一次宽度矩阵，避免在拼行时反复扫描同一段文本
  const matrix = rows.map((row) => row.map((cell) => displayWidth(cell)));
  const widths = headers.map((header, column) => {
    let width = displayWidth(header);
    for (const row of matrix) width = Math.max(width, row[column] ?? 0);
    return width;
  });
  const line = (cells: string[], cellWidths: number[]) =>
    widths.map((width, column) => padCell(cells[column] ?? '', width, cellWidths[column] ?? 0)).join(' | ');
  const headerLine = line(headers, headers.map((header) => displayWidth(header)));
  const bodyLines = rows.map((row, index) => line(row, matrix[index]));
  return [headerLine, widths.map((width) => '-'.repeat(width)).join('-+-'), ...bodyLines].join('\n');
}

/**
 * 指令表。`address` 是跨块连续递增的指令地址（4 位十六进制），
 * 便于日志与反汇编定位；块内下标保存在 `Instr.id`。
 */
export function buildListing(pous: IRPou[], ctx: EmitContext): ListingTable {
  const lines: ListingLine[] = [];
  let pc = 0;
  for (const pou of pous) {
    // 每个 POU 一份渲染上下文：同一字段下标在不同 POU 里显示名不同
    const pouCtx: EmitContext = {
      ...ctx,
      localNames: pou.localNames,
      frameNames: pou.frameNames,
    };
    for (const block of pou.blocks) {
      const labelsAtIndex = new Map<number, number[]>();
      for (const label of block.labels) {
        const list = labelsAtIndex.get(label.index);
        if (list) list.push(label.id);
        else labelsAtIndex.set(label.index, [label.id]);
      }
      const pushLabels = (index: number) => {
        const ids = labelsAtIndex.get(index);
        if (!ids) return;
        for (const id of ids) {
          lines.push({
            kind: 'label',
            address: pc.toString(16).toUpperCase().padStart(4, '0'),
            mnemonic: `L${id}:`,
            operands: '',
            comment: '',
            pouId: pou.pouId,
            pouName: pou.name,
            rungId: block.rungId,
            rungOrder: block.rungOrder,
          });
        }
      };
      for (let index = 0; index < block.instrs.length; index += 1) {
        pushLabels(index);
        const instr = block.instrs[index];
        lines.push({
          kind: 'instr',
          address: pc.toString(16).toUpperCase().padStart(4, '0'),
          mnemonic: mnemonicOf(instr.op),
          operands: renderOperands(instr, pouCtx),
          comment: instr.comment ?? '',
          pouId: pou.pouId,
          pouName: pou.name,
          rungId: block.rungId,
          rungOrder: block.rungOrder,
          elementId: instr.loc?.elementId,
          access: instr.access,
        });
        pc += 1;
      }
      pushLabels(block.instrs.length);
    }
  }

  const rows = lines.map((line) => [
    line.address,
    line.pouName ?? '',
    line.mnemonic,
    line.operands,
    renderAccess(line.access) ? `${line.comment}｜${renderAccess(line.access)}` : line.comment,
  ]);
  return { lines, text: toText(['地址', 'POU', '操作码', '操作数', '注释'], rows) };
}

function renderRefs(refs: CrossRefRef[]): string {
  return refs.map((ref) => `第${ref.rungOrder ?? '?'}梯级#${ref.instrIndex}`).join(', ');
}

/** 交叉引用表：一行一个地址 */
export function buildCrossRefTable(entries: CrossRefEntry[]): ListingTable {
  const rungOrdersOf = (entry: CrossRefEntry): string => {
    const orders = [...entry.reads, ...entry.writes, ...entry.annotations]
      .map((ref) => ref.rungOrder)
      .filter((order): order is number => typeof order === 'number');
    return [...new Set(orders)].sort((left, right) => left - right).join(', ') || '-';
  };
  const rows = entries.map((entry) => [
    entry.displayName,
    entry.area,
    renderRefs(entry.reads) || '-',
    renderRefs(entry.writes) || '-',
    renderRefs(entry.annotations) || '-',
    rungOrdersOf(entry),
  ]);
  return {
    lines: entries.map((entry) => ({
      kind: 'instr' as const,
      address: entry.displayName,
      mnemonic: entry.area,
      operands: `R:${entry.reads.length} W:${entry.writes.length} A:${entry.annotations.length}`,
      comment: `读 ${renderRefs(entry.reads) || '-'}；写 ${renderRefs(entry.writes) || '-'}`,
    })),
    text: toText(['地址', '区', '读（梯级#指令）', '写（梯级#指令）', '标注', '引用梯级'], rows),
  };
}

/* ---------------- 指纹 ---------------- */

/** 类型 / 操作数 / 区属性的紧凑投影：只保留语义，避免 2000+ 条指令重复写对象键名 */
function typeKey(type: TypeRef): string {
  switch (type.kind) {
    case 'elementary':
      return type.id;
    case 'fb':
      return `FB:${type.fbTypeId}`;
    case 'array':
      return `AR:${type.arrayId}`;
    case 'struct':
      return `ST:${type.structId}`;
    case 'enum':
      return `EN:${type.enumId}`;
    default:
      return 'VOID';
  }
}

function operandKey(operand: Operand | undefined): string | null {
  if (!operand) return null;
  switch (operand.k) {
    case 'const':
      return `c:${typeKey(operand.type)}:${String(operand.value)}`;
    case 'temp':
      return `t${operand.index}`;
    case 'slot':
      return `s${operand.slot}`;
    case 'local':
      return `l${operand.index}`;
    case 'frame':
      return `f${operand.index}`;
    case 'pou':
      return `p:${operand.name}`;
    case 'bit':
      return `b:${operand.area}${operand.bit}`;
    case 'word':
      return `w:${operand.area}${operand.word}`;
    case 'label':
      return `L${operand.id}`;
    default:
      return null;
  }
}

function accessKey(access: AreaAccess | undefined): string | null {
  return access ? `${access.area}:${access.mode}:${access.visibility}` : null;
}

/** 指令归一化：去掉显示用注释，只保留语义字段（数组形式，序列化更快） */
function normalizeInstr(instr: Instr): unknown[] {
  return [
    instr.op,
    operandKey(instr.dst),
    operandKey(instr.a),
    operandKey(instr.b),
    operandKey(instr.c),
    typeKey(instr.type),
    accessKey(instr.access),
    // 梯级身份已在 block 上，指令只保留元件级定位
    instr.loc?.elementId ?? null,
    // v2 块扩展：额外操作数与整定参数必须参与指纹，否则改 PID 参数不会重编译
    (instr.extra ?? []).map((operand) => operandKey(operand)),
    instr.params
      ? Object.keys(instr.params)
          .sort()
          .map((key) => [key, instr.params![key]])
      : null,
  ];
}

function normalizeBlock(block: IRBlock): unknown[] {
  return [
    block.id,
    block.label,
    block.rungId ?? null,
    block.rungOrder ?? null,
    block.labels.map((label) => [label.id, label.index]),
    block.instrs.map((instr) => normalizeInstr(instr)),
  ];
}

function normalizePou(pou: IRPou): unknown[] {
  return [
    pou.pouId,
    pou.name,
    pou.kind,
    pou.entryLabel,
    pou.tempSlots,
    pou.tempVars,
    pou.frameSize,
    pou.instanceBase,
    pou.vars.map((decl) => [decl.name, decl.section, typeKey(decl.type)]),
    pou.blocks.map((block) => normalizeBlock(block)),
  ];
}

function normalizeMemoryMap(memoryMap: MemoryMap): unknown {
  return {
    sections: memoryMap.sections.map((section) => [
      section.area,
      section.width,
      section.count,
      section.byteLength,
    ]),
    symbols: memoryMap.symbols.map((symbol) => [
      symbol.symbolId,
      symbol.area,
      symbol.offset,
      symbol.bits,
      typeKey(symbol.type),
      symbol.slot ?? null,
      symbol.fbTypeId ?? null,
      symbol.declared,
    ]),
    instances: memoryMap.instances.map((instance) => [
      instance.slot,
      instance.area,
      instance.index,
      instance.symbolId,
      instance.sizeBytes,
      instance.fbTypeId,
      instance.path ?? null,
      instance.baseField ?? null,
      instance.pid
        ? [
            instance.pid.kp,
            instance.pid.ki,
            instance.pid.kd,
            instance.pid.sampleMs,
            instance.pid.outMin,
            instance.pid.outMax,
            instance.pid.hasAutoInput,
          ]
        : null,
    ]),
    areaPolicies: memoryMap.areaPolicies.map((policy) => [
      policy.area,
      policy.read,
      policy.write,
      policy.writable,
    ]),
    totalBytes: memoryMap.totalBytes,
    tempBytes: memoryMap.tempBytes,
    tempSlots: memoryMap.tempSlots,
  };
}

/** 语义指纹：canonical JSON + FNV-1a，无显示约定、无注释、无时间戳 */
export function fingerprintOfModule(
  pous: IRPou[],
  globals: VarDecl[],
  memoryMap: MemoryMap,
  types: Array<{ name: string; fields: Array<{ name: string; type: string; array?: { lower: number; upper: number } }> }> = [],
): string {
  const payload = {
    irVersion: IR_VERSION,
    compilerVersion: COMPILER_VERSION,
    // 类型定义参与指纹：字段名 / 字段类型 / 数组上下界任一变化都必须改变指纹
    types: types
      .map((def) => [
        def.name.toUpperCase(),
        def.fields.map((field) => [field.name.toUpperCase(), field.type.toUpperCase(), field.array ? [field.array.lower, field.array.upper] : null]),
      ])
      .sort((left, right) => String(left[0]).localeCompare(String(right[0]))),
    pous: pous.map((pou) => normalizePou(pou)),
    globals: globals.map((decl) => [
      decl.id,
      decl.name,
      decl.section,
      typeKey(decl.type),
      decl.address ?? null,
      decl.initial ?? null,
      decl.retain ?? false,
    ]),
    memMap: normalizeMemoryMap(memoryMap),
  };
  return `fnv1a32:${hashOf(payload)}`;
}

/** 有 error 时的指纹：只覆盖诊断（同样稳定可比较） */
export function fingerprintOfErrors(errors: CompileError[]): string {
  return `fnv1a32:${hashOf({
    irVersion: IR_VERSION,
    compilerVersion: COMPILER_VERSION,
    errors: errors.map((error) => [
      error.code,
      error.severity,
      error.message,
      error.rungId ?? null,
      error.elementId ?? null,
      error.address ?? null,
    ]),
  })}`;
}

/** 供测试/报告使用：把指令表前 n 行转成字符串数组 */
export function headLines(table: ListingTable, count: number): string[] {
  return table.text.split('\n').slice(0, count);
}
