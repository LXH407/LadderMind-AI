/**
 * LD 降低到三地址 IR（编译流水线 ⑤）。
 *
 * 语义关键点（与现有引擎 `engine/evaluate.ts` 等价，但表达方式不同）：
 * - 串联 = 逐条 `AND`，累加器初值为母线 TRUE；
 * - 并联组 = **短路求值的控制流**：逐条支路求值，成立即 `JMPC` 跳到合流点，
 *   而不是把支路元件顺序展开（顺序展开会把「A·B ∥ C」算成「A·B·C」）；
 * - 触点只读，线圈 / SET / RESET 写在累加器当前值上；
 * - TON 独占一个实例槽位（slot），`T` 地址的触点编译成 `TIMER_Q` 读实例完成位；
 * - INTERLOCK 是标注元件，编译成 `NOP` 只携带源码位置，不参与求值，也不产生交叉引用读写。
 */
import type { LadderElement, LadderProject, Rung, Variable, WordArea } from '../types';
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
import type { AllocationResult } from './allocate';
import type { TypecheckResult } from './typecheck';

export interface LowerOptions {
  convention?: AddressConvention;
  pouId?: string;
  pouName?: string;
}

export interface LowerResult {
  pou: IRPou;
  blocks: IRBlock[];
  tempSlots: number;
  instrCount: number;
  xref: CrossRefEntry[];
  errors: CompileError[];
}

const CONTACT_KINDS: ReadonlyArray<LadderElement['kind']> = ['NO', 'NC'];

function isContact(element: LadderElement): boolean {
  return CONTACT_KINDS.includes(element.kind);
}

/** 比较触点按「触点」参与串联 / 并联，但不读位地址 */
function isContactLike(element: LadderElement): boolean {
  return isContact(element) || element.kind === 'CMP';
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

/** 读指令的区可见性 */
function readVisibility(area: MemSymbol['area']): MemoryVisibility {
  if (area === 'I') return 'SCAN_HEAD_LATCH';
  if (area === 'Q') return 'PREV_SCAN_COMMIT';
  return 'IMMEDIATE';
}

/** 写指令的区可见性 */
function writeVisibility(area: MemSymbol['area']): MemoryVisibility {
  return area === 'Q' ? 'SCAN_END_COMMIT' : 'IMMEDIATE';
}

interface XrefAccumulator {
  reads: CrossRefRef[];
  writes: CrossRefRef[];
  annotations: CrossRefRef[];
}

interface BlockContext {
  project: LadderProject;
  rung: Rung;
  symbols: Map<string, MemSymbol>;
  variableByAddress: Map<string, Variable>;
  convention: AddressConvention;
  pouId: string;
  errors: CompileError[];
  xref: Map<string, XrefAccumulator>;
  nextLabel: number;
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
    rungId: loc.rungId,
    rungOrder: loc.rungOrder,
    elementId: loc.elementId,
    note,
  };
}

/**
 * 降低一个梯级，返回一个 IR 块。
 * 所有临时槽在该块内从 0 递增；块之间顺序执行，可安全复用。
 */
function buildRungBlock(ctx: BlockContext): { block: IRBlock; tempSlots: number } {
  const { rung } = ctx;
  const instrs: Instr[] = [];
  const labels: IrLabel[] = [];
  const blockLabel = ctx.nextLabel;
  ctx.nextLabel += 1;
  let tempTop = 0;

  const locOf = (element?: LadderElement): SourceLoc => ({
    pouId: ctx.pouId,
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

  const fail = (message: string, element?: LadderElement): void => {
    ctx.errors.push({
      code: 'E5001',
      severity: 'error',
      message,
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

  /** 触点求值：返回承载该触点结果的临时操作数 */
  const lowerContact = (element: LadderElement): Operand => {
    const resolved = resolveAddress(element.address);
    const canonical = resolved?.canonical ?? element.address;
    const symbol = ctx.symbols.get(canonical);
    const loc = locOf(element);
    const display = symbol?.displayName ?? formatAddress(canonical, ctx.convention);

    // 定时器 / 计数器触点 = 读实例完成位，不是读某个"位地址存储"
    if (symbol && (symbol.area === 'T' || symbol.area === 'C')) {
      if (symbol.slot === undefined) {
        fail(
          `第 ${rung.order} 梯级的「${canonical}」没有分配实例槽位，无法生成完成位读取指令。`,
          element,
        );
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
      fail(`第 ${rung.order} 梯级的触点「${element.address}」无法解析为位地址，lowering 失败。`, element);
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

  /** 字操作数：常数 → const，字地址 → word，C0.CV → CNT_CV 读实例字段 */
  const lowerWordOperand = (
    raw: string,
    element: LadderElement,
  ): { operand: Operand; type: TypeRef; address?: string } => {
    const fallback = {
      operand: { k: 'const', type: { kind: 'elementary', id: 'DINT' } as TypeRef, value: 0 } as Operand,
      type: { kind: 'elementary', id: 'DINT' } as TypeRef,
    };
    const parsed = parseWordOperand(raw);
    if (!parsed) {
      fail(`第 ${rung.order} 梯级的操作数「${raw}」无法解析为字地址或常数，lowering 失败。`, element);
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

  const noteWordRead = (operand: Operand, element: LadderElement, instrIndex: number, note: string): void => {
    if (operand.k !== 'word') return;
    const canonical = `${operand.area}${operand.word}`;
    if (!ctx.symbols.has(canonical)) return;
    xrefAccOf(ctx, canonical).reads.push(buildRef(locOf(element), instrIndex, note));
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
    noteWordRead(left.operand, element, index, '比较左操作数读');
    noteWordRead(right.operand, element, index, '比较右操作数读');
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
    const dstParsed = parseWordOperand(spec.dst);
    if (!dstParsed || dstParsed.kind !== 'word') {
      fail(`第 ${rung.order} 梯级的运算目标「${spec.dst}」不是可写字节地址，lowering 失败。`, element);
      return;
    }
    const area = dstParsed.area as WordArea;
    const word = dstParsed.index ?? 0;
    const canonical = `${area}${word}`;
    const variable = ctx.variableByAddress.get(canonical);
    const dstType: TypeRef = variable ? typeOfVariable(variable) : { kind: 'elementary', id: 'DINT' };
    const unary = isUnaryMathOperator(spec.op);
    const a = lowerWordOperand(spec.a, element);
    const b = unary ? null : lowerWordOperand(spec.b, element);
    // CONV 的结果类型由目标地址声明类型决定；移位结果固定 WORD（16 位）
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
      dst: { k: 'word', area, word },
      a: a.operand,
      b: b?.operand,
      c: bus,
      type,
      loc: locOf(element),
      access: {
        area,
        mode: 'write',
        visibility: area === 'QW' ? 'SCAN_END_COMMIT' : 'IMMEDIATE',
      },
      comment:
        spec.op === 'MOV'
          ? `${canonical} := ${spec.a}（母线导通时执行）`
          : unary
            ? `${canonical} := ${spec.op}(${spec.a})（母线导通时执行）`
            : `${canonical} := ${spec.a} ${spec.op} ${spec.b}（母线导通时执行）`,
    });
    if (ctx.symbols.has(canonical)) {
      xrefAccOf(ctx, canonical).writes.push(buildRef(locOf(element), index, '运算块写目标字'));
    }
    noteWordRead(a.operand, element, index, '运算操作数 a 读');
    if (b) noteWordRead(b.operand, element, index, '运算操作数 b 读');
  };

  /** 计数器：预设值（常数 / 字地址）→ c 操作数，复位输入 → b 操作数 */
  const lowerCounter = (element: LadderElement, bus: Operand): void => {
    const resolved = resolveAddress(element.address);
    const canonical = resolved?.canonical ?? element.address;
    const symbol = ctx.symbols.get(canonical);
    if (!symbol || symbol.slot === undefined) {
      fail(`第 ${rung.order} 梯级的计数器「${canonical}」没有可用的实例槽位，lowering 失败。`, element);
      return;
    }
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
      const resetSymbol = ctx.symbols.get(resolveAddress(resetAddress)?.canonical ?? resetAddress);
      const bit = bitOperandOf(resetSymbol, { ...element, address: resetAddress });
      if (bit) reset = bit;
    }
    const op = element.kind === 'CTU' ? OP.CTU : element.kind === 'CTD' ? OP.CTD : OP.CTUD;
    const index = push({
      op,
      dst: { k: 'slot', slot: symbol.slot },
      a: bus,
      // CTUD 的 a/b/c = CU/CD/R（v1 梯形图只有一个计数输入，CD 恒为 0，PV 来自实例初值）；
      // CTU/CTD 的 b = R、c = PV。
      b: isCtud ? constBool(false) : reset,
      c: isCtud ? reset : preset,
      type: { kind: 'fb', fbTypeId: element.kind },
      loc: locOf(element),
      access: { area: 'C', mode: 'write', visibility: 'IMMEDIATE' },
      comment: `${element.kind} ${canonical} PV=${presetText}${resetAddress ? ` RESET=${resetAddress}` : ''}（实例 #${symbol.slot}）`,
    });
    if (!isCtud) noteWordRead(preset, element, index, '计数器预设值读');
    xrefAccOf(ctx, canonical).writes.push(buildRef(locOf(element), index, `${element.kind} 写实例（CV/Q）`));
  };

  /** 支路内串联：空支路 = 母线 TRUE */
  const lowerBranch = (elements: LadderElement[]): Operand => {
    let acc: Operand | undefined;
    for (const element of elements) {
      if (element.kind === 'INTERLOCK') {
        // 标注元件在支路内同样只留源码位置，不参与求值
        push({
          op: OP.NOP,
          type: TYPE_VOID,
          loc: locOf(element),
          comment: `互锁标注：${element.interlock?.targetAddress ?? '未指定目标'}（仅检查，不参与逻辑）`,
        });
        continue;
      }
      if (!isContactLike(element)) continue; // 非触点在 typecheck 已报 E1005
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
    const resolved = resolveAddress(element.address);
    const canonical = resolved?.canonical ?? element.address;
    const symbol = ctx.symbols.get(canonical);
    const bit = bitOperandOf(symbol, element);
    if (!bit) {
      fail(`第 ${rung.order} 梯级的输出「${element.address}」无法解析为位地址，lowering 失败。`, element);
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
    const resolved = resolveAddress(element.address);
    const canonical = resolved?.canonical ?? element.address;
    const symbol = ctx.symbols.get(canonical);
    if (!symbol || symbol.slot === undefined || symbol.area !== 'T') {
      fail(`第 ${rung.order} 梯级的 ${element.kind}「${canonical}」没有可用的实例槽位，lowering 失败。`, element);
      return;
    }
    const variable = ctx.variableByAddress.get(canonical);
    const preset = element.presetMs ?? variable?.presetMs ?? 0;
    const op = element.kind === 'TOF' ? OP.TOF : element.kind === 'TP' ? OP.TP : element.kind === 'TONR' ? OP.TONR : OP.TON;
    let reset: Operand | undefined;
    if (element.kind === 'TONR' && element.resetInput?.trim()) {
      const resetAddress = element.resetInput.trim();
      const resetSymbol = ctx.symbols.get(resolveAddress(resetAddress)?.canonical ?? resetAddress);
      reset = bitOperandOf(resetSymbol, { ...element, address: resetAddress }) ?? undefined;
    }
    const index = push({
      op,
      dst: { k: 'slot', slot: symbol.slot },
      a: value,
      b: { k: 'const', type: TYPE_TIME, value: preset },
      c: reset,
      type: { kind: 'fb', fbTypeId: element.kind },
      loc: locOf(element),
      access: { area: 'T', mode: 'write', visibility: 'IMMEDIATE' },
      comment: `${element.kind} ${symbol.displayName} PT=${preset}ms${reset ? ` RESET=${element.resetInput}` : ''}（实例 #${symbol.slot}）`,
    });
    xrefAccOf(ctx, canonical).writes.push(buildRef(locOf(element), index, `${element.kind} 写实例（Q/ET）`));
  };

  /** PID 功能块：PV/SP/MV 为字操作数，自动/手动位与手动值放在 extra */
  const lowerPid = (element: LadderElement): void => {
    const resolved = resolveAddress(element.address);
    const canonical = resolved?.canonical ?? element.address;
    const symbol = ctx.symbols.get(canonical);
    if (!symbol || symbol.slot === undefined || symbol.area !== 'PID') {
      fail(`第 ${rung.order} 梯级的 PID「${canonical}」没有可用的实例槽位，lowering 失败。`, element);
      return;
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
    const autoBit = spec.autoInput.trim()
      ? bitOperandOf(ctx.symbols.get(resolveAddress(spec.autoInput)?.canonical ?? spec.autoInput), {
          ...element,
          address: spec.autoInput,
        })
      : null;
    const manual = lowerWordOperand(spec.manual || '0', element);
    const autoOperand = autoBit ?? constBool(true);
    const index = push({
      op: OP.PID,
      dst: { k: 'slot', slot: symbol.slot },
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
      access: { area: 'PID', mode: 'write', visibility: 'IMMEDIATE' },
      comment: `PID ${symbol.displayName} PV=${spec.pv} SP=${spec.sp} MV=${spec.mv} Kp=${spec.kp} Ki=${spec.ki} Kd=${spec.kd} Ts=${spec.sampleMs}ms 限幅[${spec.outMin},${spec.outMax}]${autoBit ? ` 自动位=${spec.autoInput}` : ' 始终自动'}（实例 #${symbol.slot}）`,
    });
    xrefAccOf(ctx, canonical).writes.push(buildRef(locOf(element), index, 'PID 写实例（积分/输出）'));
    if (ctx.symbols.has(`${mvArea}${mvWord}`)) {
      xrefAccOf(ctx, `${mvArea}${mvWord}`).writes.push(buildRef(locOf(element), index, 'PID 写输出 MV'));
    }
    noteWordRead(pv.operand, element, index, 'PID 过程值 PV 读');
    noteWordRead(sp.operand, element, index, 'PID 设定值 SP 读');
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

/** 交叉引用按区序 + 序号排序，保证指纹与展示稳定 */
function sortXref(
  xref: Map<string, XrefAccumulator>,
  symbols: Map<string, MemSymbol>,
  pouId: string,
): CrossRefEntry[] {
  const areaOrder: MemSymbol['area'][] = ['I', 'Q', 'M', 'R', 'S', 'IW', 'QW', 'MW', 'T', 'C', 'PID', 'FB', 'L'];
  const entries: CrossRefEntry[] = [];
  for (const [canonical, acc] of xref) {
    const symbol = symbols.get(canonical);
    if (!symbol) continue;
    const all = [...acc.reads, ...acc.writes, ...acc.annotations];
    entries.push({
      symbolId: canonical,
      displayName: symbol.displayName,
      area: symbol.area,
      reads: acc.reads,
      writes: acc.writes,
      annotations: acc.annotations,
      pouIds: all.length > 0 ? [pouId] : [],
      rungIds: [
        ...new Set(
          all.map((ref) => ref.rungId).filter((id): id is string => Boolean(id)),
        ),
      ],
    });
  }
  entries.sort((left, right) => {
    const areaDiff = areaOrder.indexOf(left.area) - areaOrder.indexOf(right.area);
    if (areaDiff !== 0) return areaDiff;
    return (symbols.get(left.symbolId)?.offset ?? 0) - (symbols.get(right.symbolId)?.offset ?? 0);
  });
  return entries;
}

/**
 * 把整个项目降低为 IR。项目模型没有多 POU，这里合成一个 `MAIN` PROGRAM。
 */
export function lowerProject(
  project: LadderProject,
  allocation: AllocationResult,
  typecheck: TypecheckResult,
  options: LowerOptions = {},
): LowerResult {
  const convention = options.convention ?? 'iec';
  const pouId = options.pouId ?? 'pou:MAIN';
  const pouName = options.pouName ?? 'MAIN';
  const errors: CompileError[] = [];
  const xref = new Map<string, XrefAccumulator>();

  const blocks: IRBlock[] = [];
  let tempSlots = 0;
  let instrCount = 0;
  const entryLabel = 0;
  let nextLabel = entryLabel + 1;

  for (const rung of project.rungs) {
    const ctx: BlockContext = {
      project,
      rung,
      symbols: allocation.symbols,
      variableByAddress: typecheck.variableByAddress,
      convention,
      pouId,
      errors,
      xref,
      nextLabel,
    };
    const built = buildRungBlock(ctx);
    nextLabel = ctx.nextLabel;
    blocks.push(built.block);
    instrCount += built.block.instrs.length;
    tempSlots = Math.max(tempSlots, built.tempSlots);
  }

  const pou: IRPou = {
    pouId,
    name: pouName,
    kind: 'PROGRAM',
    blocks,
    tempSlots,
    entryLabel: blocks[0]?.label ?? entryLabel,
    vars: [],
  };

  return {
    pou,
    blocks,
    tempSlots,
    instrCount,
    xref: sortXref(xref, allocation.symbols, pouId),
    errors,
  };
}
