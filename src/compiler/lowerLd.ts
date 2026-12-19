/**
 * LD 降低到三地址 IR（编译流水线 ⑤），v3 起支持多 POU。
 *
 * 语义关键点（与现有引擎 `engine/evaluate.ts` 等价，但表达方式不同）：
 * - 串联 = 逐条 `AND`，累加器初值为母线 TRUE；
 * - 并联组 = **短路求值的控制流**：逐条支路求值，成立即 `JMPC` 跳到合流点；
 * - 触点只读，线圈 / SET / RESET 写在累加器当前值上；
 * - TON 独占一个实例槽位（slot），`T` 地址的触点编译成 `TIMER_Q` 读实例完成位；
 * - INTERLOCK 是标注元件，编译成 `NOP` 只携带源码位置；
 * - 多 POU：PROGRAM 的梯级按项目顺序执行；FUNCTION_BLOCK 的体只编译一次，
 *   由 `CALL` 带着实例基址进入（`local` 操作数相对调用帧基址）；
 * - 局部变量只有符号：实例字段用 `local`，VAR_TEMP 用 `frame`，都不占 I/Q/M 地址。
 */
import type { LadderElement, LadderProject, LocalVariable, Pou, Rung, Variable, WordArea } from '../types';
import { formatAddress, isUnaryMathOperator, parseWordOperand, type AddressConvention } from '../utils/address';
import { isBitArea, resolveAddress } from '../ir/addressSpace';
import { OP } from '../ir/opcodes';
import type {
  CompileError,
  CrossRefEntry,
  CrossRefRef,
  Instr,
  IRBlock,
  IRPou,
  IrLabel,
  MemSymbol,
  MemoryVisibility,
  Operand,
  SourceLoc,
  TypeRef,
  VarDecl,
} from '../ir/types';
import { TYPE_BOOL, TYPE_TIME, TYPE_VOID } from '../ir/types';
import { getPous, pouBodyKind } from '../project/pous';
import type { AllocationResult } from './allocate';
import type { TypecheckResult } from './typecheck';
import type { LocalBinding, PouScope } from './pouScope';
import { elementaryInfo, parseDesignator, resolveDesignator } from './dataTypes';
import { lowerStPou } from '../st/lower';

export interface LowerOptions {
  convention?: AddressConvention;
}

export interface LowerResult {
  pous: IRPou[];
  /** 全部 POU 的指令总数 */
  instrCount: number;
  /** 全部 POU 中最大的临时槽数 */
  tempSlots: number;
  xref: CrossRefEntry[];
  errors: CompileError[];
}

const CONTACT_KINDS: ReadonlyArray<LadderElement['kind']> = ['NO', 'NC'];

function isContact(element: LadderElement): boolean {
  return CONTACT_KINDS.includes(element.kind);
}

function typeOfVariable(variable: Variable | undefined): TypeRef {
  if (variable?.type === 'WORD') return { kind: 'elementary', id: 'WORD' };
  if (variable?.type === 'INT') return { kind: 'elementary', id: 'INT' };
  if (variable?.type === 'DINT') return { kind: 'elementary', id: 'DINT' };
  if (variable?.type === 'REAL') return { kind: 'elementary', id: 'REAL' };
  if (variable?.type === 'TIMER') return { kind: 'fb', fbTypeId: 'TON' };
  if (variable?.type === 'COUNTER') return { kind: 'fb', fbTypeId: 'CTU' };
  if (variable?.type === 'PID') return { kind: 'fb', fbTypeId: 'PID' };
  return TYPE_BOOL;
}

/** 局部变量声明 → 元素类型（枚举类型统一映射到 IR 基本类型） */
export function typeOfLocal(local: LocalBinding): TypeRef {
  const type = local.type.toUpperCase();
  if (type === 'WORD') return { kind: 'elementary', id: 'WORD' };
  if (type === 'INT') return { kind: 'elementary', id: 'INT' };
  if (type === 'DINT') return { kind: 'elementary', id: 'DINT' };
  if (type === 'REAL') return { kind: 'elementary', id: 'REAL' };
  if (type === 'TIME') return { kind: 'elementary', id: 'TIME' };
  if (type === 'BOOL') return TYPE_BOOL;
  if (local.kind === 'instance') return { kind: 'fb', fbTypeId: local.fbType ?? type };
  return { kind: 'elementary', id: 'BOOL' };
}

/** 常数类型：整数按 INT / DINT，带小数按 REAL */
function numericTypeOfValue(value: number): TypeRef {
  if (!Number.isInteger(value)) return { kind: 'elementary', id: 'REAL' };
  if (value >= -32768 && value <= 32767) return { kind: 'elementary', id: 'INT' };
  return { kind: 'elementary', id: 'DINT' };
}

/** 运算结果类型：任一 REAL → REAL；任一 DINT → DINT；否则 INT */
function promoteNumeric(left: TypeRef, right: TypeRef, dst: TypeRef): TypeRef {
  const ids = [left, right].map((type) => (type.kind === 'elementary' ? type.id : 'DINT'));
  const dstId = dst.kind === 'elementary' ? dst.id : 'DINT';
  if (ids.includes('REAL') || dstId === 'REAL') return { kind: 'elementary', id: 'REAL' };
  if (ids.includes('DINT') || dstId === 'DINT' || dstId === 'WORD') return { kind: 'elementary', id: 'DINT' };
  return { kind: 'elementary', id: 'INT' };
}

function constBool(value: boolean): Operand {
  return { k: 'const', type: TYPE_BOOL, value };
}

function tempOperand(index: number): Operand {
  return { k: 'temp', index };
}

function labelOperand(id: number): Operand {
  return { k: 'label', id };
}

/** 读指令的区可见性 */function readVisibility(area: MemSymbol['area']): MemoryVisibility {
  if (area === 'I') return 'SCAN_HEAD_LATCH';
  if (area === 'Q') return 'PREV_SCAN_COMMIT';
  return 'IMMEDIATE';
}

/** 写指令的区可见性 */
function writeVisibility(area: MemSymbol['area']): MemoryVisibility {
  return area === 'Q' ? 'SCAN_END_COMMIT' : 'IMMEDIATE';
}

export interface XrefAccumulator {
  reads: CrossRefRef[];
  writes: CrossRefRef[];
  annotations: CrossRefRef[];
}

/** 局部符号在交叉引用里的展示信息 */
export interface LocalSymbolInfo {
  displayName: string;
  area: 'FB' | 'L';
  offset: number;
}

interface BlockContext {
  project: LadderProject;
  pou: Pou;
  scope: PouScope;
  rung: Rung;
  symbols: Map<string, MemSymbol>;
  variableByAddress: Map<string, Variable>;
  convention: AddressConvention;
  errors: CompileError[];
  xref: Map<string, XrefAccumulator>;
  localSymbols: Map<string, LocalSymbolInfo>;
  nextLabel: number;
  /** 用户 FB 名称（大写）→ POU，用于 CALL 校验 */
  userFbs: Map<string, Pou>;
  /** FB 类型 → 引脚定义（含用户 FB），CALL lowering 用 */
  pinTable: Map<string, Array<{ name: string; direction: 'IN' | 'OUT'; type: string }>>;
  /** 每个 PROGRAM 的实例基址（CALL 到非实例目标时不需要） */
  programBases: Map<string, number>;
}

function xrefAccOf(ctx: BlockContext, canonical: string): XrefAccumulator {
  const existing = ctx.xref.get(canonical);
  if (existing) return existing;
  const created: XrefAccumulator = { reads: [], writes: [], annotations: [] };
  ctx.xref.set(canonical, created);
  return created;
}

function buildRef(loc: SourceLoc, instrIndex: number, note: string): CrossRefRef {
  return {
    instrIndex,
    blockId: loc.rungId ? `blk:${loc.rungId}` : '',
    pouId: loc.pouId,
    pouName: loc.pouName,
    rungId: loc.rungId,
    rungOrder: loc.rungOrder,
    elementId: loc.elementId,
    note,
  };
}

/** 局部符号 id：`POU.变量名`，与实例路径同构 */
function localSymbolId(pou: Pou, name: string): string {
  return `${pou.name}.${name}`;
}

function localSymbolInfo(pou: Pou, local: LocalBinding): LocalSymbolInfo {
  return {
    displayName: localSymbolId(pou, local.name),
    area: local.kind === 'temp' ? 'L' : 'FB',
    offset: local.kind === 'temp' ? (local.tempSlot ?? 0) : (local.fieldOffset ?? 0),
  };
}

/** 局部变量在指令表 / 注释里的显示名 */
function localLabel(pou: Pou, local: LocalBinding): string {
  return localSymbolId(pou, local.name);
}

interface ResolvedLocal {
  local: LocalBinding;
  operand: Operand;
  type: TypeRef;
  symbolId: string;
}

/** 元素地址 → 局部变量（大小写不敏感；找不到返回 null） */
function resolveLocal(scope: PouScope, raw: string): LocalBinding | null {
  const designator = parseDesignator(raw);
  if (!designator) return null;
  const binding = scope.bindings.get(designator.root.toUpperCase()) ?? null;
  if (!binding) return null;
  if (designator.accesses.length === 0) return binding;
  if (binding.kind === 'instance') return null;
  // 数组元素 / UDT 字段：常量下标直接折算成字段偏移（LD 元件只支持常量下标）
  const resolved = resolveDesignator(
    binding.name,
    binding.dataType ?? elementaryInfo(binding.type),
    binding.array,
    designator,
  );
  if (resolved.error || resolved.array || resolved.type.kind === 'udt' || resolved.dynamicIndex) return null;
  return {
    ...binding,
    type: resolved.type.name,
    fieldOffset: (binding.fieldOffset ?? 0) + resolved.offset,
    dataType: resolved.type,
    array: undefined,
    udt: undefined,
    span: 1,
  };
}

/**
 * 降低一个梯级，返回一个 IR 块。
 * 所有临时槽在该块内从 0 递增；块之间顺序执行，可安全复用。
 */
function buildRungBlock(ctx: BlockContext): { block: IRBlock; tempSlots: number } {
  const { rung, pou } = ctx;
  const instrs: Instr[] = [];
  const labels: IrLabel[] = [];
  const blockLabel = ctx.nextLabel;
  ctx.nextLabel += 1;
  let tempTop = 0;

  const locOf = (element?: LadderElement): SourceLoc => ({
    pouId: pou.id,
    pouName: pou.name,
    rungId: rung.id,
    rungOrder: rung.order,
    elementId: element?.id,
  });

  const newTemp = (): number => {
    const index = tempTop;
    tempTop += 1;
    return index;
  };

  const push = (partial: Omit<Instr, 'id'>): number => {
    const index = instrs.length;
    instrs.push({ ...partial, id: index });
    return index;
  };

  const markLabel = (id: number): void => {
    labels.push({ id, index: instrs.length });
  };

  const newLabel = (): number => {
    const id = ctx.nextLabel;
    ctx.nextLabel += 1;
    return id;
  };

  const fail = (message: string, element?: LadderElement, code = 'E5001'): void => {
    ctx.errors.push({
      code,
      severity: 'error',
      message,
      pouId: pou.id,
      pouName: pou.name,
      rungId: rung.id,
      rungOrder: rung.order,
      elementId: element?.id,
      address: element?.address,
    });
  };

  /** 位操作数：来自符号（已分配）或直接由地址解析结果构造 */
  const bitOperandOf = (symbol: MemSymbol | undefined, element: LadderElement): Operand | null => {
    if (symbol && isBitArea(symbol.area)) {
      if (symbol.area === 'R' || symbol.area === 'S') {
        fail(`第 ${rung.order} 梯级的「${element.address}」落在保留区 ${symbol.area}，v1 不生成指令。`, element);
        return null;
      }
      return { k: 'bit', area: symbol.area, bit: symbol.offset };
    }
    const resolved = resolveAddress(element.address);
    if (resolved && resolved.ref.width === 'BIT' && isBitArea(resolved.ref.area)) {
      if (resolved.ref.area === 'R' || resolved.ref.area === 'S') {
        fail(`第 ${rung.order} 梯级的「${element.address}」落在保留区，v1 不生成指令。`, element);
        return null;
      }
      return { k: 'bit', area: resolved.ref.area, bit: resolved.ref.offset };
    }
    return null;
  };

  /** 局部变量 → 可读写操作数（scalar → local，temp → frame） */
  const localRuntime = (local: LocalBinding): ResolvedLocal => {
    const operand: Operand =
      local.kind === 'temp'
        ? { k: 'frame', index: local.tempSlot ?? 0 }
        : { k: 'local', index: local.fieldOffset ?? 0 };
    if (local.kind === 'instance') {
      ctx.localSymbols.set(localSymbolId(pou, local.name), localSymbolInfo(pou, local));
    } else {
      ctx.localSymbols.set(localSymbolId(pou, local.name), localSymbolInfo(pou, local));
    }
    return {
      local,
      operand,
      type: typeOfLocal(local),
      symbolId: localSymbolId(pou, local.name),
    };
  };

  /** 触点求值：返回承载该触点结果的临时操作数 */
  const lowerContact = (element: LadderElement): Operand => {
    const local = resolveLocal(ctx.scope, element.address);
    if (local) {
      if (local.kind === 'instance') {
        fail(
          `第 ${rung.order} 梯级的「${element.address}」是功能块实例，不能直接当触点。期望 BOOL 局部变量，实际为 ${local.fbType} 实例；请改用实例的输出引脚（如 Q）。`,
          element,
          'E6016',
        );
        return constBool(false);
      }
      if (local.type !== 'BOOL') {
        fail(
          `第 ${rung.order} 梯级的触点「${element.address}」类型为 ${local.type}。触点只接受 BOOL 局部变量；请改用比较触点。`,
          element,
          'E6014',
        );
        return constBool(false);
      }
      const resolved = localRuntime(local);
      const dst = newTemp();
      const index = push({
        op: OP.LOAD_LOCAL,
        dst: tempOperand(dst),
        a: resolved.operand,
        type: TYPE_BOOL,
        loc: locOf(element),
        access: { area: local.kind === 'temp' ? 'L' : 'FB', mode: 'read', visibility: 'IMMEDIATE' },
        comment: `${element.kind} 触点读局部 ${localLabel(pou, local)}`,
      });
      xrefAccOf(ctx, resolved.symbolId).reads.push(buildRef(locOf(element), index, `${element.kind} 触点读局部变量`));
      if (element.kind === 'NC') return lowerNot(tempOperand(dst), element);
      return tempOperand(dst);
    }

    const resolved = resolveAddress(element.address);
    const canonical = resolved?.canonical ?? element.address;
    const symbol = ctx.symbols.get(canonical);
    const loc = locOf(element);
    const display = symbol?.displayName ?? formatAddress(canonical, ctx.convention);

    // 定时器 / 计数器触点 = 读实例完成位，不是读某个"位地址存储"
    if (symbol && (symbol.area === 'T' || symbol.area === 'C')) {
      if (symbol.slot === undefined) {
        fail(`第 ${rung.order} 梯级的「${canonical}」没有分配实例槽位，无法生成完成位读取指令。`, element);
        return constBool(false);
      }
      const counter = symbol.area === 'C';
      const dst = newTemp();
      const index = push({
        op: counter ? OP.CNT_Q : OP.TIMER_Q,
        dst: tempOperand(dst),
        a: { k: 'slot', slot: symbol.slot },
        type: TYPE_BOOL,
        loc,
        access: { area: symbol.area, mode: 'read', visibility: 'IMMEDIATE' },
        comment: `${element.kind} 触点读 ${display}.Q`,
      });
      xrefAccOf(ctx, canonical).reads.push(buildRef(loc, index, `${element.kind} 触点读完成位`));
      if (element.kind === 'NC') return lowerNot(tempOperand(dst), element);
      return tempOperand(dst);
    }

    const bit = bitOperandOf(symbol, element);
    if (!bit) {
      fail(`第 ${rung.order} 梯级的触点「${element.address}」无法解析为位地址或局部变量，lowering 失败。`, element);
      return constBool(false);
    }
    const dst = newTemp();
    const area = bit.k === 'bit' ? bit.area : 'M';
    const index = push({
      op: OP.LOAD_BIT,
      dst: tempOperand(dst),
      a: bit,
      type: TYPE_BOOL,
      loc,
      access: { area, mode: 'read', visibility: readVisibility(area) },
      comment: `${element.kind} 触点读 ${display}（${area} 区）`,
    });
    xrefAccOf(ctx, canonical).reads.push(buildRef(loc, index, `${element.kind} 触点读`));
    if (element.kind === 'NC') return lowerNot(tempOperand(dst), element);
    return tempOperand(dst);
  };

  const lowerNot = (source: Operand, element: LadderElement): Operand => {
    const dst = newTemp();
    push({
      op: OP.NOT,
      dst: tempOperand(dst),
      a: source,
      type: TYPE_BOOL,
      loc: locOf(element),
      comment: `${element.kind} 常闭取反`,
    });
    return tempOperand(dst);
  };

  const lowerAnd = (left: Operand, right: Operand, element?: LadderElement): Operand => {
    const dst = newTemp();
    push({
      op: OP.AND,
      dst: tempOperand(dst),
      a: left,
      b: right,
      type: TYPE_BOOL,
      loc: locOf(element),
    });
    return tempOperand(dst);
  };

  /**
   * 字操作数：常数 → const，字地址 → word，C0.CV → CNT_CV，
   * 局部数值变量 → local / frame 操作数。
   */
  const lowerWordOperand = (
    raw: string,
    element: LadderElement,
  ): { operand: Operand; type: TypeRef; address?: string; local?: LocalBinding } => {
    const fallback = {
      operand: { k: 'const', type: { kind: 'elementary', id: 'DINT' } as TypeRef, value: 0 } as Operand,
      type: { kind: 'elementary', id: 'DINT' } as TypeRef,
    };
    const local = resolveLocal(ctx.scope, raw);
    if (local) {
      const runtime = localRuntime(local);
      return { operand: runtime.operand, type: runtime.type, local };
    }
    const parsed = parseWordOperand(raw);
    if (!parsed) {
      fail(`第 ${rung.order} 梯级的操作数「${raw}」无法解析为字地址、局部变量或常数，lowering 失败。`, element);
      return fallback;
    }
    if (parsed.kind === 'const') {
      const value = Number(parsed.value ?? 0);
      const type = numericTypeOfValue(value);
      return { operand: { k: 'const', type, value }, type };
    }
    if (parsed.kind === 'counter-cv') {
      const canonical = `C${parsed.counterIndex}`;
      const symbol = ctx.symbols.get(canonical);
      if (!symbol || symbol.slot === undefined) {
        fail(`第 ${rung.order} 梯级的计数器「${canonical}.CV」没有实例槽位，无法读取当前值。`, element);
        return fallback;
      }
      const dst = newTemp();
      const index = push({
        op: OP.CNT_CV,
        dst: tempOperand(dst),
        a: { k: 'slot', slot: symbol.slot },
        type: { kind: 'elementary', id: 'DINT' },
        loc: locOf(element),
        access: { area: 'C', mode: 'read', visibility: 'IMMEDIATE' },
        comment: `读 ${canonical}.CV`,
      });
      xrefAccOf(ctx, canonical).reads.push(buildRef(locOf(element), index, '读计数器当前值'));
      return { operand: tempOperand(dst), type: { kind: 'elementary', id: 'DINT' } };
    }
    const area = parsed.area as WordArea;
    const word = parsed.index ?? 0;
    const canonical = `${area}${word}`;
    const variable = ctx.variableByAddress.get(canonical);
    const type: TypeRef = variable ? typeOfVariable(variable) : { kind: 'elementary', id: 'DINT' };
    return { operand: { k: 'word', area, word }, type, address: canonical };
  };

  const noteWordRead = (
    _operand: Operand,
    symbolId: string | undefined,
    element: LadderElement,
    instrIndex: number,
    note: string,
  ): void => {
    if (!symbolId) return;
    xrefAccOf(ctx, symbolId).reads.push(buildRef(locOf(element), instrIndex, note));
  };

  const COMPARE_OPS: Record<string, number> = {
    '==': OP.EQ,
    '<>': OP.NE,
    '>': OP.GT,
    '>=': OP.GE,
    '<': OP.LT,
    '<=': OP.LE,
  };

  /** 比较触点：两侧字操作数 → 比较指令 → BOOL 临时值 */
  const lowerCompare = (element: LadderElement): Operand => {
    const spec = element.compare ?? { op: '>=', left: 'MW0', right: '0' };
    const left = lowerWordOperand(spec.left, element);
    const right = lowerWordOperand(spec.right, element);
    const dst = newTemp();
    const index = push({
      op: COMPARE_OPS[spec.op] ?? OP.GE,
      dst: tempOperand(dst),
      a: left.operand,
      b: right.operand,
      type: TYPE_BOOL,
      loc: locOf(element),
      comment: `比较 ${spec.left} ${spec.op} ${spec.right}`,
    });
    noteWordRead(left.operand, left.address ?? (left.local ? localSymbolId(pou, left.local.name) : undefined), element, index, '比较左操作数读');
    noteWordRead(right.operand, right.address ?? (right.local ? localSymbolId(pou, right.local.name) : undefined), element, index, '比较右操作数读');
    return tempOperand(dst);
  };

  const MATH_OPS: Record<string, number> = {
    ADD: OP.ADD,
    SUB: OP.SUB,
    MUL: OP.MUL,
    DIV: OP.DIV,
    MOD: OP.MOD,
    NEG: OP.NEG,
    ABS: OP.ABS,
    CONV: OP.CONV,
    SHL: OP.SHL,
    SHR: OP.SHR,
    ROL: OP.ROL,
    ROR: OP.ROR,
    MOV: OP.MOV,
  };

  /** 运算块：`dst := a op b`，c 操作数承载母线使能（母线为假时不写目标） */
  const lowerMath = (element: LadderElement, bus: Operand): void => {
    const spec = element.math ?? { op: 'MOV', dst: 'MW0', a: '0', b: '' };
    const dstLocal = resolveLocal(ctx.scope, spec.dst);
    let dstOperand: Operand;
    let dstType: TypeRef;
    let dstSymbolId: string | undefined;
    let dstLabel: string;
    if (dstLocal) {
      const runtime = localRuntime(dstLocal);
      if (dstLocal.kind === 'instance') {
        fail(`第 ${rung.order} 梯级的运算目标「${spec.dst}」是功能块实例，不能当字变量写入。`, element, 'E6014');
        return;
      }
      if (dstLocal.type === 'BOOL') {
        fail(`第 ${rung.order} 梯级的运算目标「${spec.dst}」是 BOOL。期望 INT / DINT / REAL / WORD 局部变量；请改类型。`, element, 'E6014');
        return;
      }
      dstOperand = runtime.operand;
      dstType = runtime.type;
      dstSymbolId = runtime.symbolId;
      dstLabel = localLabel(pou, dstLocal);
    } else {
      const dstParsed = parseWordOperand(spec.dst);
      if (!dstParsed || dstParsed.kind !== 'word') {
        fail(`第 ${rung.order} 梯级的运算目标「${spec.dst}」不是可写字节地址或局部变量，lowering 失败。`, element);
        return;
      }
      const area = dstParsed.area as WordArea;
      const word = dstParsed.index ?? 0;
      const canonical = `${area}${word}`;
      const variable = ctx.variableByAddress.get(canonical);
      dstOperand = { k: 'word', area, word };
      dstType = variable ? typeOfVariable(variable) : { kind: 'elementary', id: 'DINT' };
      dstSymbolId = ctx.symbols.has(canonical) ? canonical : undefined;
      dstLabel = canonical;
    }

    const unary = isUnaryMathOperator(spec.op);
    const a = lowerWordOperand(spec.a, element);
    const b = unary ? null : lowerWordOperand(spec.b, element);
    // CONV 的结果类型由目标类型决定；移位结果固定 WORD（16 位）
    const isShift = spec.op === 'SHL' || spec.op === 'SHR' || spec.op === 'ROL' || spec.op === 'ROR';
    const type: TypeRef = isShift
      ? { kind: 'elementary', id: 'WORD' }
      : spec.op === 'CONV'
        ? dstType
        : b
          ? promoteNumeric(a.type, b.type, dstType)
          : a.type;
    const index = push({
      op: MATH_OPS[spec.op] ?? OP.MOV,
      dst: dstOperand,
      a: a.operand,
      b: b?.operand,
      c: bus,
      type,
      loc: locOf(element),
      access: {
        area: dstOperand.k === 'word' ? dstOperand.area : dstLocal?.kind === 'temp' ? 'L' : 'FB',
        mode: 'write',
        visibility: dstOperand.k === 'word' && dstOperand.area === 'QW' ? 'SCAN_END_COMMIT' : 'IMMEDIATE',
      },
      comment:
        spec.op === 'MOV'
          ? `${dstLabel} := ${spec.a}（母线导通时执行）`
          : unary
            ? `${dstLabel} := ${spec.op}(${spec.a})（母线导通时执行）`
            : `${dstLabel} := ${spec.a} ${spec.op} ${spec.b}（母线导通时执行）`,
    });
    if (dstSymbolId) xrefAccOf(ctx, dstSymbolId).writes.push(buildRef(locOf(element), index, '运算块写目标'));
    noteWordRead(a.operand, a.address ?? (a.local ? localSymbolId(pou, a.local.name) : undefined), element, index, '运算操作数 a 读');
    if (b) noteWordRead(b.operand, b.address ?? (b.local ? localSymbolId(pou, b.local.name) : undefined), element, index, '运算操作数 b 读');
  };

  /** 解析实例目标：局部 FB 实例 或 全局 T/C/PID 实例 */
  const lowerInstanceTarget = (
    element: LadderElement,
    expected: 'T' | 'C' | 'PID',
    kindLabel: string,
  ): { operand: Operand; symbolId: string; label: string; local: LocalBinding | null } | null => {
    const local = resolveLocal(ctx.scope, element.address);
    if (local) {
      if (local.kind !== 'instance') {
        fail(
          `第 ${rung.order} 梯级的 ${kindLabel}「${element.address}」是局部变量（${local.type}），不是功能块实例。期望 ${element.kind} 类型的实例变量；请在局部变量表声明，例如「${element.address} : ${element.kind}」。`,
          element,
          'E6014',
        );
        return null;
      }
      localRuntime(local);
      return {
        operand: { k: 'local', index: local.fieldOffset ?? 0 },
        symbolId: localSymbolId(pou, local.name),
        label: localLabel(pou, local),
        local,
      };
    }
    const resolved = resolveAddress(element.address);
    const canonical = resolved?.canonical ?? element.address;
    const symbol = ctx.symbols.get(canonical);
    if (!symbol || symbol.slot === undefined || symbol.area !== expected) {
      fail(`第 ${rung.order} 梯级的 ${kindLabel}「${canonical}」没有可用的实例槽位，lowering 失败。`, element);
      return null;
    }
    return { operand: { k: 'slot', slot: symbol.slot }, symbolId: canonical, label: symbol.displayName, local: null };
  };

  /** 计数器：预设值（常数 / 字地址）→ c 操作数，复位输入 → b 操作数 */
  const lowerCounter = (element: LadderElement, bus: Operand): void => {
    const target = lowerInstanceTarget(element, 'C', element.kind);
    if (!target) return;
    const spec = element.counter ?? { preset: 0, reset: '' };
    const isCtud = element.kind === 'CTUD';
    let preset: Operand;
    let presetText: string;
    if (typeof spec.preset === 'number') {
      preset = { k: 'const', type: { kind: 'elementary', id: 'DINT' }, value: spec.preset };
      presetText = String(spec.preset);
    } else {
      const lowered = lowerWordOperand(String(spec.preset), element);
      preset = lowered.operand;
      presetText = spec.preset;
    }
    let reset: Operand = constBool(false);
    const resetAddress = spec.reset.trim();
    if (resetAddress) {
      const resetLocal = resolveLocal(ctx.scope, resetAddress);
      if (resetLocal) {
        reset = localRuntime(resetLocal).operand;
      } else {
        const resetSymbol = ctx.symbols.get(resolveAddress(resetAddress)?.canonical ?? resetAddress);
        const bit = bitOperandOf(resetSymbol, { ...element, address: resetAddress });
        if (bit) reset = bit;
      }
    }
    const op = element.kind === 'CTU' ? OP.CTU : element.kind === 'CTD' ? OP.CTD : OP.CTUD;
    const index = push({
      op,
      dst: target.operand,
      a: bus,
      b: isCtud ? constBool(false) : reset,
      c: isCtud ? reset : preset,
      type: { kind: 'fb', fbTypeId: element.kind },
      loc: locOf(element),
      access: { area: target.local ? 'FB' : 'C', mode: 'write', visibility: 'IMMEDIATE' },
      comment: `${element.kind} ${target.label} PV=${presetText}${resetAddress ? ` RESET=${resetAddress}` : ''}`,
    });
    if (!isCtud) noteWordRead(preset, undefined, element, index, '计数器预设值读');
    xrefAccOf(ctx, target.symbolId).writes.push(buildRef(locOf(element), index, `${element.kind} 写实例（CV/Q）`));
  };

  /** 支路内串联：空支路 = 母线 TRUE */
  const lowerBranch = (elements: LadderElement[]): Operand => {
    let acc: Operand | undefined;
    for (const element of elements) {
      if (element.kind === 'INTERLOCK') {
        push({
          op: OP.NOP,
          type: TYPE_VOID,
          loc: locOf(element),
          comment: `互锁标注：${element.interlock?.targetAddress ?? '未指定目标'}（仅检查，不参与逻辑）`,
        });
        continue;
      }
      if (!isContact(element) && element.kind !== 'CMP') continue;
      const value = element.kind === 'CMP' ? lowerCompare(element) : lowerContact(element);
      acc = acc ? lowerAnd(acc, value, element) : value;
    }
    return acc ?? constBool(true);
  };

  /** 并联组：短路求值控制流（A·B ∥ C → 命中即跳，不再求值后续支路） */
  const lowerParallelGroup = (elements: LadderElement[]): Operand => {
    const branches = new Map<string, LadderElement[]>();
    elements.forEach((element, index) => {
      const key = element.parallelBranch !== undefined ? `b${element.parallelBranch}` : `i${index}`;
      const list = branches.get(key);
      if (list) list.push(element);
      else branches.set(key, [element]);
    });
    const branchList = [...branches.values()];

    const result = newTemp();
    push({
      op: OP.MOV,
      dst: tempOperand(result),
      a: constBool(false),
      type: TYPE_BOOL,
      loc: locOf(elements[0]),
      comment: `并联组初值 FALSE（${branchList.length} 条支路）`,
    });

    const trueLabel = newLabel();
    const endLabel = newLabel();
    branchList.forEach((branch, index) => {
      const value = lowerBranch(branch);
      if (index < branchList.length - 1) {
        push({
          op: OP.JMPC,
          dst: labelOperand(trueLabel),
          a: value,
          type: TYPE_BOOL,
          loc: locOf(branch[0]),
          comment: `第 ${index + 1} 条支路成立 → 短路跳到合流`,
        });
      } else {
        push({
          op: OP.JMPC,
          dst: labelOperand(trueLabel),
          a: value,
          type: TYPE_BOOL,
          loc: locOf(branch[0]),
          comment: `最后一条支路成立 → 置位结果`,
        });
        push({
          op: OP.JMP,
          dst: labelOperand(endLabel),
          type: TYPE_BOOL,
          loc: locOf(branch[0]),
          comment: '所有支路均不成立 → 结果保持 FALSE',
        });
      }
    });
    markLabel(trueLabel);
    push({
      op: OP.MOV,
      dst: tempOperand(result),
      a: constBool(true),
      type: TYPE_BOOL,
      loc: locOf(elements[0]),
      comment: '并联组有一支成立 → TRUE',
    });
    markLabel(endLabel);
    return tempOperand(result);
  };

  const lowerWrite = (element: LadderElement, value: Operand): void => {
    const local = resolveLocal(ctx.scope, element.address);
    if (local) {
      if (local.kind === 'instance') {
        fail(
          `第 ${rung.order} 梯级的输出「${element.address}」是功能块实例，不能直接写。期望 BOOL 局部变量；请改用实例调用元件（CALL）。`,
          element,
          'E6016',
        );
        return;
      }
      if (local.type !== 'BOOL') {
        fail(`第 ${rung.order} 梯级的输出「${element.address}」类型为 ${local.type}。线圈只接受 BOOL；请改用运算块。`, element, 'E6014');
        return;
      }
      const runtime = localRuntime(local);
      const op = element.kind === 'COIL' ? OP.STORE_LOCAL : element.kind === 'SET' ? OP.SET_LOCAL : OP.RST_LOCAL;
      const note = element.kind === 'COIL' ? '线圈按母线值写入' : element.kind === 'SET' ? '母线为真时置位' : '母线为真时复位';
      const index = push({
        op,
        dst: runtime.operand,
        a: value,
        type: TYPE_BOOL,
        loc: locOf(element),
        access: { area: local.kind === 'temp' ? 'L' : 'FB', mode: 'write', visibility: 'IMMEDIATE' },
        comment: `${element.kind} 写局部 ${localLabel(pou, local)}（${note}）`,
      });
      xrefAccOf(ctx, runtime.symbolId).writes.push(buildRef(locOf(element), index, note));
      return;
    }

    const resolved = resolveAddress(element.address);
    const canonical = resolved?.canonical ?? element.address;
    const symbol = ctx.symbols.get(canonical);
    const bit = bitOperandOf(symbol, element);
    if (!bit) {
      fail(`第 ${rung.order} 梯级的输出「${element.address}」无法解析为位地址或局部变量，lowering 失败。`, element);
      return;
    }
    const area = bit.k === 'bit' ? bit.area : 'M';
    const op = element.kind === 'COIL' ? OP.STORE_BIT : element.kind === 'SET' ? OP.SET_BIT : OP.RST_BIT;
    const note =
      element.kind === 'COIL' ? '线圈按母线值写入' : element.kind === 'SET' ? '母线为真时置位' : '母线为真时复位';
    const index = push({
      op,
      dst: bit,
      a: value,
      type: TYPE_BOOL,
      loc: locOf(element),
      access: { area, mode: 'write', visibility: writeVisibility(area) },
      comment: `${element.kind} 写 ${symbol?.displayName ?? formatAddress(canonical, ctx.convention)}（${note}）`,
    });
    xrefAccOf(ctx, canonical).writes.push(buildRef(locOf(element), index, note));
  };

  const lowerTimer = (element: LadderElement, value: Operand): void => {
    const target = lowerInstanceTarget(element, 'T', element.kind);
    if (!target) return;
    let preset = element.presetMs ?? 0;
    if (!target.local) {
      const variable = ctx.variableByAddress.get(target.symbolId);
      preset = element.presetMs ?? variable?.presetMs ?? 0;
    }
    const op = element.kind === 'TOF' ? OP.TOF : element.kind === 'TP' ? OP.TP : element.kind === 'TONR' ? OP.TONR : OP.TON;
    let reset: Operand | undefined;
    if (element.kind === 'TONR' && element.resetInput?.trim()) {
      const resetAddress = element.resetInput.trim();
      const resetLocal = resolveLocal(ctx.scope, resetAddress);
      if (resetLocal) {
        reset = localRuntime(resetLocal).operand;
      } else {
        const resetSymbol = ctx.symbols.get(resolveAddress(resetAddress)?.canonical ?? resetAddress);
        reset = bitOperandOf(resetSymbol, { ...element, address: resetAddress }) ?? undefined;
      }
    }
    const index = push({
      op,
      dst: target.operand,
      a: value,
      b: { k: 'const', type: TYPE_TIME, value: preset },
      c: reset,
      type: { kind: 'fb', fbTypeId: element.kind },
      loc: locOf(element),
      access: { area: target.local ? 'FB' : 'T', mode: 'write', visibility: 'IMMEDIATE' },
      comment: `${element.kind} ${target.label} PT=${preset}ms${reset ? ` RESET=${element.resetInput}` : ''}`,
    });
    xrefAccOf(ctx, target.symbolId).writes.push(buildRef(locOf(element), index, `${element.kind} 写实例（Q/ET）`));
  };

  /** PID 功能块：PV/SP/MV 为字操作数，自动/手动位与手动值放在 extra */
  const lowerPid = (element: LadderElement): void => {
    const local = resolveLocal(ctx.scope, element.address);
    let target: { operand: Operand; symbolId: string; label: string } | null = null;
    if (local) {
      if (local.kind !== 'instance' || (local.fbType ?? local.type) !== 'PID') {
        fail(
          `第 ${rung.order} 梯级的 PID「${element.address}」不是 PID 实例。期望局部变量声明为「${element.address} : PID」；请修正类型。`,
          element,
          'E6014',
        );
        return;
      }
      localRuntime(local);
      target = { operand: { k: 'local', index: local.fieldOffset ?? 0 }, symbolId: localSymbolId(pou, local.name), label: localLabel(pou, local) };
    } else {
      const resolved = resolveAddress(element.address);
      const canonical = resolved?.canonical ?? element.address;
      const symbol = ctx.symbols.get(canonical);
      if (!symbol || symbol.slot === undefined || symbol.area !== 'PID') {
        fail(`第 ${rung.order} 梯级的 PID「${canonical}」没有可用的实例槽位，lowering 失败。`, element);
        return;
      }
      target = { operand: { k: 'slot', slot: symbol.slot }, symbolId: canonical, label: symbol.displayName };
    }

    const spec = element.pid ?? {
      kp: 1,
      ki: 0,
      kd: 0,
      sampleMs: 200,
      outMin: 0,
      outMax: 100,
      pv: 'IW0',
      sp: 'MW0',
      mv: 'QW0',
      autoInput: '',
      manual: '0',
    };
    const mvParsed = parseWordOperand(spec.mv);
    if (!mvParsed || mvParsed.kind !== 'word') {
      fail(`第 ${rung.order} 梯级的 PID 输出「${spec.mv}」不是可写字节地址，lowering 失败。`, element);
      return;
    }
    const mvArea = mvParsed.area as WordArea;
    const mvWord = mvParsed.index ?? 0;
    const pv = lowerWordOperand(spec.pv, element);
    const sp = lowerWordOperand(spec.sp, element);
    const autoLocal = spec.autoInput.trim() ? resolveLocal(ctx.scope, spec.autoInput) : null;
    const autoBit = autoLocal
      ? localRuntime(autoLocal).operand
      : spec.autoInput.trim()
        ? bitOperandOf(ctx.symbols.get(resolveAddress(spec.autoInput)?.canonical ?? spec.autoInput), {
            ...element,
            address: spec.autoInput,
          })
        : null;
    const manual = lowerWordOperand(spec.manual || '0', element);
    const autoOperand = autoBit ?? constBool(true);
    const index = push({
      op: OP.PID,
      dst: target.operand,
      a: pv.operand,
      b: sp.operand,
      c: { k: 'word', area: mvArea, word: mvWord },
      type: { kind: 'fb', fbTypeId: 'PID' },
      extra: [autoOperand, manual.operand],
      params: {
        kp: spec.kp,
        ki: spec.ki,
        kd: spec.kd,
        sampleMs: spec.sampleMs,
        outMin: spec.outMin,
        outMax: spec.outMax,
        hasAutoInput: Boolean(autoBit),
      },
      loc: locOf(element),
      access: { area: local ? 'FB' : 'PID', mode: 'write', visibility: 'IMMEDIATE' },
      comment: `PID ${target.label} PV=${spec.pv} SP=${spec.sp} MV=${spec.mv} Kp=${spec.kp} Ki=${spec.ki} Kd=${spec.kd} Ts=${spec.sampleMs}ms 限幅[${spec.outMin},${spec.outMax}]`,
    });
    xrefAccOf(ctx, target.symbolId).writes.push(buildRef(locOf(element), index, 'PID 写实例（积分/输出）'));
    if (ctx.symbols.has(`${mvArea}${mvWord}`)) {
      xrefAccOf(ctx, `${mvArea}${mvWord}`).writes.push(buildRef(locOf(element), index, 'PID 写输出 MV'));
    }
    noteWordRead(pv.operand, pv.address ?? (pv.local ? localSymbolId(pou, pv.local.name) : undefined), element, index, 'PID 过程值 PV 读');
    noteWordRead(sp.operand, sp.address ?? (sp.local ? localSymbolId(pou, sp.local.name) : undefined), element, index, 'PID 设定值 SP 读');
  };

  /**
   * 引脚绑定 → 操作数。
   * 支持：空（BOOL 输入回落到母线） / 常数 / 位地址 / 字地址 / 本 POU 局部变量。
   */
  const pinOperand = (
    raw: string,
    pinType: string,
    element: LadderElement,
    bus: Operand | null,
  ): { operand: Operand; label: string; symbolId?: string } => {
    const text = raw.trim();
    const isBool = pinType === 'BOOL';
    if (!text) {
      if (isBool && bus) return { operand: bus, label: '母线' };
      return {
        operand: { k: 'const', type: isBool ? TYPE_BOOL : { kind: 'elementary', id: 'DINT' }, value: isBool ? false : 0 },
        label: isBool ? 'FALSE' : '0',
      };
    }
    const local = resolveLocal(ctx.scope, text);
    if (local) {
      const runtime = localRuntime(local);
      return { operand: runtime.operand, label: localLabel(pou, local), symbolId: runtime.symbolId };
    }
    const constant = Number(text);
    if (/^[+-]?\d+(\.\d+)?$/.test(text) && Number.isFinite(constant)) {
      return {
        operand: {
          k: 'const',
          type: pinType === 'TIME' ? TYPE_TIME : isBool ? TYPE_BOOL : numericTypeOfValue(constant),
          value: isBool ? constant !== 0 : constant,
        },
        label: text,
      };
    }
    const word = parseWordOperand(text);
    if (word && word.kind === 'word') {
      return {
        operand: { k: 'word', area: word.area as WordArea, word: word.index ?? 0 },
        label: `${word.area}${word.index ?? 0}`,
        symbolId: ctx.symbols.has(`${word.area}${word.index ?? 0}`) ? `${word.area}${word.index ?? 0}` : undefined,
      };
    }
    const resolved = resolveAddress(text);
    const symbol = resolved ? ctx.symbols.get(resolved.canonical) : undefined;
    const bit = bitOperandOf(symbol, { ...element, address: text });
    if (bit) {
      return { operand: bit, label: symbol?.displayName ?? formatAddress(resolved?.canonical ?? text, ctx.convention), symbolId: resolved?.canonical };
    }
    fail(
      `第 ${rung.order} 梯级的调用引脚「${text}」无法解析。期望位地址 / 字地址 / 常数或本 POU 局部变量；请修正绑定。`,
      element,
      'E6014',
    );
    return { operand: { k: 'const', type: TYPE_BOOL, value: false }, label: text };
  };

  /** 功能块调用元件：CALL dst=实例基址, b=FB 类型, extra=按引脚顺序的操作数 */
  const lowerCall = (element: LadderElement, bus: Operand): void => {
    const spec = element.call;
    if (!spec || !spec.instance.trim() || !spec.fbType.trim()) {
      fail(
        `第 ${rung.order} 梯级的调用元件缺少「实例名 : FB 类型」。期望填写例如「MyTimer : TON」；请补全后再编译。`,
        element,
        'E6008',
      );
      return;
    }
    const fbName = spec.fbType.trim().toUpperCase();
    const pins = ctx.pinTable.get(fbName);
    if (!pins) {
      fail(
        `第 ${rung.order} 梯级的调用目标「${spec.fbType}」未定义。期望内建 FB（TON/TOF/TP/TONR/CTU/CTD/CTUD/PID）或已定义的功能块 POU；请先创建该功能块。`,
        element,
        'E6016',
      );
      return;
    }
    const instance = resolveLocal(ctx.scope, spec.instance);
    if (!instance || instance.kind !== 'instance') {
      fail(
        `第 ${rung.order} 梯级的调用实例「${spec.instance}」未在 ${pou.name} 的局部变量表声明。期望一条「${spec.instance} : ${spec.fbType}」的 VAR 声明；请先声明实例。`,
        element,
        'E6009',
      );
      return;
    }
    const instanceFb = (instance.fbType ?? instance.type).toUpperCase();
    if (instanceFb !== fbName) {
      fail(
        `第 ${rung.order} 梯级的调用实例「${spec.instance}」声明为 ${instanceFb}，但调用元件写的是 ${fbName}。期望两者一致；请改实例类型或改 FB 类型。`,
        element,
        'E6010',
      );
      return;
    }
    localRuntime(instance);

    const pinOperands: Operand[] = [];
    const pinLabels: string[] = [];
    for (const pin of pins) {
      const binding = pin.direction === 'IN' ? spec.inputs[pin.name] ?? '' : spec.outputs[pin.name] ?? '';
      const bound = pinOperand(binding, pin.type, element, pin.direction === 'IN' ? bus : null);
      pinOperands.push(bound.operand);
      pinLabels.push(`${pin.name}=${bound.label}`);
      // 输入引脚读到全局地址时补交叉引用
      if (pin.direction === 'IN' && bound.symbolId) {
        xrefAccOf(ctx, bound.symbolId).reads.push(
          buildRef(locOf(element), instrs.length, `调用 ${spec.instance}.${pin.name} 输入绑定`),
        );
      }
    }

    const instanceSymbolId = localSymbolId(pou, instance.name);
    const index = push({
      op: OP.CALL,
      dst: { k: 'local', index: instance.fieldOffset ?? 0 },
      a: bus,
      b: { k: 'pou', name: fbName },
      type: { kind: 'fb', fbTypeId: fbName },
      extra: pinOperands,
      loc: locOf(element),
      access: { area: 'FB', mode: 'write', visibility: 'IMMEDIATE' },
      comment: `CALL ${spec.instance} : ${fbName}（${pinLabels.join(', ')}）`,
    });
    xrefAccOf(ctx, instanceSymbolId).writes.push(buildRef(locOf(element), index, `调用功能块 ${fbName}`));
    // 输出引脚写全局地址时补交叉引用
    pins.forEach((pin, pinIndex) => {
      if (pin.direction === 'IN') return;
      const binding = spec.outputs[pin.name] ?? '';
      const text = binding.trim();
      if (!text) return;
      const resolved = resolveAddress(text);
      if (resolved && ctx.symbols.has(resolved.canonical)) {
        xrefAccOf(ctx, resolved.canonical).writes.push(
          buildRef(locOf(element), index, `调用 ${spec.instance}.${pin.name} 输出绑定`),
        );
      }
      void pinIndex;
    });
  };

  if (rung.disabled) {
    push({
      op: OP.NOP,
      type: TYPE_VOID,
      loc: locOf(),
      comment: `梯级已禁用：不生成求值指令（${rung.comment || '无注释'}）`,
    });
    return {
      block: {
        id: `blk:${rung.id}`,
        label: blockLabel,
        instrs,
        labels,
        rungId: rung.id,
        rungOrder: rung.order,
        comment: rung.comment,
      },
      tempSlots: tempTop,
    };
  }

  let acc: Operand | undefined;
  let cursor = 0;
  while (cursor < rung.elements.length) {
    const element = rung.elements[cursor];

    if (element.kind === 'INTERLOCK') {
      const target = element.interlock?.targetAddress ?? '';
      push({
        op: OP.NOP,
        type: TYPE_VOID,
        loc: locOf(element),
        comment: `互锁标注：${target || '未指定目标'}（仅检查，不参与逻辑）`,
      });
      if (target) {
        const resolved = resolveAddress(target);
        if (resolved) {
          xrefAccOf(ctx, resolved.canonical).annotations.push(
            buildRef(locOf(element), instrs.length - 1, '互锁标注（不执行）'),
          );
        }
      }
      cursor += 1;
      continue;
    }

    // 并联组：收集连续的同一 parallelGroup 元件，整体降为控制流
    if (element.parallelGroup) {
      const groupId = element.parallelGroup;
      const groupElements: LadderElement[] = [];
      let scan = cursor;
      while (scan < rung.elements.length && rung.elements[scan].parallelGroup === groupId) {
        groupElements.push(rung.elements[scan]);
        scan += 1;
      }
      const groupValue = lowerParallelGroup(groupElements);
      acc = acc ? lowerAnd(acc, groupValue, element) : groupValue;
      cursor = scan;
      continue;
    }

    if (isContact(element) || element.kind === 'CMP') {
      const value = element.kind === 'CMP' ? lowerCompare(element) : lowerContact(element);
      acc = acc ? lowerAnd(acc, value, element) : value;
      cursor += 1;
      continue;
    }

    // 写入元件使用"该元件之前的主干导电状态"（不含自身）
    const busValue = acc ?? constBool(true);
    if (element.kind === 'COIL' || element.kind === 'SET' || element.kind === 'RESET') {
      lowerWrite(element, busValue);
      cursor += 1;
      continue;
    }
    if (
      element.kind === 'TON' ||
      element.kind === 'TOF' ||
      element.kind === 'TP' ||
      element.kind === 'TONR'
    ) {
      lowerTimer(element, busValue);
      cursor += 1;
      continue;
    }
    if (element.kind === 'CTU' || element.kind === 'CTD' || element.kind === 'CTUD') {
      lowerCounter(element, busValue);
      cursor += 1;
      continue;
    }
    if (element.kind === 'MATH') {
      lowerMath(element, busValue);
      cursor += 1;
      continue;
    }
    if (element.kind === 'PID') {
      lowerPid(element);
      cursor += 1;
      continue;
    }
    if (element.kind === 'CALL') {
      lowerCall(element, busValue);
      // 调用元件不串接母线（与 PID 一致）：所在梯级执行到即视为有电
      acc = constBool(true);
      cursor += 1;
      continue;
    }

    push({
      op: OP.NOP,
      type: TYPE_VOID,
      loc: locOf(element),
      comment: `未识别元件 ${element.kind}（不参与求值）`,
    });
    cursor += 1;
  }

  return {
    block: {
      id: `blk:${rung.id}`,
      label: blockLabel,
      instrs,
      labels,
      rungId: rung.id,
      rungOrder: rung.order,
      comment: rung.comment,
    },
    tempSlots: tempTop,
  };
}

/** 变量表 → IR 全局变量声明（供 VM / 调试复用） */
export function buildGlobals(project: LadderProject): VarDecl[] {
  return project.variables.map((variable) => {
    const resolved = resolveAddress(variable.address);
    return {
      id: variable.id,
      name: variable.name,
      section: 'VAR_GLOBAL' as const,
      type: typeOfVariable(variable),
      address: resolved?.ref,
      initial: variable.value,
      comment: variable.comment,
    };
  });
}

/**
 * VAR_TEMP 的帧内下标整体后移：块临时值占 [0, tempSlots)，VAR_TEMP 占 [tempSlots, ...)。
 * 这样 `frame` 操作数与块临时槽永不重叠（每帧独立、每次调用清零）。
 */
function shiftFrameOperands(instrs: Instr[], offset: number): void {
  if (offset <= 0) return;
  const shift = (operand: Operand | undefined): Operand | undefined => {
    if (!operand || operand.k !== 'frame') return operand;
    return { k: 'frame', index: operand.index + offset };
  };
  for (const instr of instrs) {
    instr.dst = shift(instr.dst);
    instr.a = shift(instr.a);
    instr.b = shift(instr.b);
    instr.c = shift(instr.c);
    if (instr.extra) instr.extra = instr.extra.map((operand) => shift(operand) ?? operand);
  }
}

/** 局部变量声明 → IR VarDecl（不携带地址：局部变量只有符号） */
export function buildLocalDecls(pou: Pou, scope: PouScope): VarDecl[] {
  return scope.order.map((binding, index) => {
    const source = pou.variables.find(
      (variable) => variable.name.trim().toUpperCase() === binding.upper,
    ) as LocalVariable | undefined;
    return {
      id: `${pou.id}:${index}`,
      name: binding.name,
      section: binding.section,
      type: typeOfLocal(binding),
      initial: source?.initial,
      comment: source?.comment,
    };
  });
}

/** 交叉引用按区序 + 序号排序，保证指纹与展示稳定 */
function sortXref(
  xref: Map<string, XrefAccumulator>,
  symbols: Map<string, MemSymbol>,
  locals: Map<string, LocalSymbolInfo>,
): CrossRefEntry[] {
  const areaOrder: string[] = ['I', 'Q', 'M', 'R', 'S', 'IW', 'QW', 'MW', 'T', 'C', 'PID', 'FB', 'L'];
  const entries: CrossRefEntry[] = [];
  for (const [canonical, acc] of xref) {
    const symbol = symbols.get(canonical);
    const local = locals.get(canonical);
    if (!symbol && !local) continue;
    const all = [...acc.reads, ...acc.writes, ...acc.annotations];
    entries.push({
      symbolId: canonical,
      displayName: symbol?.displayName ?? local!.displayName,
      area: (symbol?.area ?? local!.area) as CrossRefEntry['area'],
      reads: acc.reads,
      writes: acc.writes,
      annotations: acc.annotations,
      pouIds: [...new Set(all.map((ref) => ref.pouId).filter((id): id is string => Boolean(id)))],
      rungIds: [...new Set(all.map((ref) => ref.rungId).filter((id): id is string => Boolean(id)))],
    });
  }
  entries.sort((left, right) => {
    const areaDiff = areaOrder.indexOf(left.area) - areaOrder.indexOf(right.area);
    if (areaDiff !== 0) return areaDiff;
    const leftOffset = symbols.get(left.symbolId)?.offset ?? locals.get(left.symbolId)?.offset ?? 0;
    const rightOffset = symbols.get(right.symbolId)?.offset ?? locals.get(right.symbolId)?.offset ?? 0;
    if (leftOffset !== rightOffset) return leftOffset - rightOffset;
    return left.symbolId < right.symbolId ? -1 : left.symbolId > right.symbolId ? 1 : 0;
  });
  return entries;
}

/**
 * 把整个项目降低为 IR（每个 POU 一个 `IRPou`，按项目顺序排列）。
 * MAIN 的梯级来自 `project.rungs`（兼容镜像），其余 POU 来自 `pou.rungs`。
 */
export function lowerProject(
  project: LadderProject,
  allocation: AllocationResult,
  typecheck: TypecheckResult,
  options: LowerOptions = {},
): LowerResult {
  const convention = options.convention ?? 'iec';
  const pous = getPous(project);
  const errors: CompileError[] = [];
  const xref = new Map<string, XrefAccumulator>();
  const localSymbols = new Map<string, LocalSymbolInfo>();

  const userFbs = new Map<string, Pou>();
  for (const pou of pous) {
    if (pou.kind === 'FUNCTION_BLOCK') userFbs.set(pou.name.trim().toUpperCase(), pou);
  }

  // 引脚表：内建 FB 用类型库；用户 FB 用 VAR_INPUT / VAR_OUTPUT 声明顺序
  const pinTable = new Map<string, Array<{ name: string; direction: 'IN' | 'OUT'; type: string }>>();
  for (const name of Object.keys(allocation.fbPinTable)) {
    pinTable.set(name, allocation.fbPinTable[name]);
  }
  for (const [name, pou] of userFbs) {
    if (pinTable.has(name)) continue;
    const pins: Array<{ name: string; direction: 'IN' | 'OUT'; type: string }> = [];
    for (const variable of pou.variables) {
      if (variable.section === 'VAR_INPUT') pins.push({ name: variable.name, direction: 'IN', type: variable.type.toUpperCase() });
      else if (variable.section === 'VAR_OUTPUT') pins.push({ name: variable.name, direction: 'OUT', type: variable.type.toUpperCase() });
      else if (variable.section === 'VAR_IN_OUT') {
        pins.push({ name: variable.name, direction: 'IN', type: variable.type.toUpperCase() });
        pins.push({ name: variable.name, direction: 'OUT', type: variable.type.toUpperCase() });
      }
    }
    pinTable.set(name, pins);
  }

  const programBases = new Map<string, number>();
  for (const [pouId, scope] of allocation.scopes) programBases.set(pouId, scope.instanceBase);

  const irPous: IRPou[] = [];
  let instrCount = 0;
  let maxTempSlots = 0;

  for (const pou of pous) {
    const scope = allocation.scopes.get(pou.id);
    if (!scope) {
      // 非 PROGRAM 的 POU 也要有作用域（FUNCTION_BLOCK 用相对基址）
      continue;
    }
    let nextLabel = 0;
    const blocks: IRBlock[] = [];
    let tempSlots = 0;
    if (pouBodyKind(pou) === 'st') {
      const built = lowerStPou({
        project,
        pou,
        scope,
        scopes: allocation.scopes,
        symbols: allocation.symbols,
        variableByAddress: typecheck.variableByAddress,
        xref,
        localSymbols,
        userFbs,
        pinTable,
        errors,
      });
      blocks.push(built.block);
      instrCount += built.block.instrs.length;
      tempSlots = Math.max(tempSlots, built.tempSlots);
    }
    for (const rung of pouBodyKind(pou) === 'st' ? [] : pou.rungs) {
      const ctx: BlockContext = {
        project,
        pou,
        scope,
        rung,
        symbols: allocation.symbols,
        variableByAddress: typecheck.variableByAddress,
        convention,
        errors,
        xref,
        localSymbols,
        nextLabel,
        userFbs,
        pinTable,
        programBases,
      };
      const built = buildRungBlock(ctx);
      nextLabel = ctx.nextLabel;
      blocks.push(built.block);
      instrCount += built.block.instrs.length;
      tempSlots = Math.max(tempSlots, built.tempSlots);
    }
    maxTempSlots = Math.max(maxTempSlots, tempSlots);
    // VAR_TEMP 帧内下标后移到块临时槽之后
    if (scope.tempCount > 0) {
      for (const block of blocks) shiftFrameOperands(block.instrs, tempSlots);
    }
    const localNames: Record<string, string> = {};
    const frameNames: Record<string, string> = {};
    const localMap: Record<string, number> = {};
    const frameMap: Record<string, number> = {};
    const localInitials: Record<string, number> = {};
    for (const binding of scope.order) {
      if (binding.kind === 'temp') {
        const frameIndex = tempSlots + (binding.tempSlot ?? 0);
        frameNames[String(frameIndex)] = `${pou.name}.${binding.name}`;
        frameMap[binding.upper] = frameIndex;
      } else {
        localNames[String(binding.fieldOffset ?? 0)] =
          pou.kind === 'PROGRAM' ? `${pou.name}.${binding.name}` : `${binding.name}`;
        localMap[binding.upper] = binding.fieldOffset ?? 0;
        const source = pou.variables.find((variable) => variable.name.trim().toUpperCase() === binding.upper);
        if (source?.initial !== undefined) {
          localInitials[String(binding.fieldOffset ?? 0)] =
            typeof source.initial === 'boolean' ? (source.initial ? 1 : 0) : Number(source.initial) || 0;
        }
      }
    }
    irPous.push({
      pouId: pou.id,
      name: pou.name,
      kind: pou.kind,
      blocks,
      tempSlots,
      tempVars: scope.tempCount,
      frameSize: tempSlots + scope.tempCount,
      instanceBase: scope.instanceBase,
      entryLabel: blocks[0]?.label ?? 0,
      vars: buildLocalDecls(pou, scope),
      localNames,
      frameNames,
      localMap,
      frameMap,
      localInitials,
    });
  }

  return {
    pous: irPous,
    instrCount,
    tempSlots: maxTempSlots,
    xref: sortXref(xref, allocation.symbols, localSymbols),
    errors,
  };
}
