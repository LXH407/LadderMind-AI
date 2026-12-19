/**
 * ST → 三地址 IR（复用 LD 同一套操作码与 VM，不新增执行路径）。
 *
 * 控制流全部用标签跳转表达：
 * - IF / CASE：条件 `JMPC` + 合流标签；
 * - FOR：编译期已知迭代次数，条件跳转 + 变量自增；
 * - WHILE：运行期迭代上限保护（超过 10000 次触发一次 R1001 诊断后退出）；
 * - FUNCTION 调用：在调用点内联函数体（参数 / 局部变量映射到临时槽），
 *   因此 FUNCTION 不需要新的调用帧或 VM 语义，也不会留在可执行模块里。
 */
import type { LadderProject, Pou, Variable } from '../types';
import { isBuiltinFbType } from '../fblib';
import { resolveAddress } from '../ir/addressSpace';
import { OP } from '../ir/opcodes';
import type { AreaAccess, CompileError, IRBlock, Instr, MemSymbol, Operand, SourceLoc, TypeRef } from '../ir/types';
import { TYPE_BOOL, TYPE_TIME, TYPE_VOID } from '../ir/types';
import { getPous } from '../project/pous';
import type { LocalBinding, PouScope } from '../compiler/pouScope';
import type { LocalSymbolInfo, XrefAccumulator } from '../compiler/lowerLd';
import type { NamePath, StAccess, StDesignator, StExpr, StPos, StStmt } from './ast';
import { parseSt } from './parser';
import {
  elementaryInfo,
  resolveDesignator,
  type Designator,
  type DesignatorAccess,
  type ResolvedDesignator,
} from '../compiler/dataTypes';
import {
  MAX_LOOP_ITERATIONS,
  buildPinTable,
  functionTable,
  isBool,
  isNumeric,
  promoteNumeric,
  sameType,
  typeIdOf,
  typeOfStBinding,
  typeOfStType,
  upperName,
  userFbTable,
  type StBinding,
  type StPin,
} from './env';

export interface StLowerEnv {
  project: LadderProject;
  pou: Pou;
  scope: PouScope;
  scopes: Map<string, PouScope>;
  symbols: Map<string, MemSymbol>;
  variableByAddress: Map<string, Variable>;
  xref: Map<string, XrefAccumulator>;
  localSymbols: Map<string, LocalSymbolInfo>;
  userFbs: Map<string, Pou>;
  pinTable: Map<string, Array<{ name: string; direction: 'IN' | 'OUT'; type: string }>>;
  errors: CompileError[];
}

export interface StLowerResult {
  block: IRBlock;
  tempSlots: number;
}

function numericTypeOfValue(value: number): TypeRef {
  if (!Number.isInteger(value)) return { kind: 'elementary', id: 'REAL' };
  if (value >= -32768 && value <= 32767) return { kind: 'elementary', id: 'INT' };
  return { kind: 'elementary', id: 'DINT' };
}

function constOf(type: TypeRef, value: boolean | number): Operand {
  return { k: 'const', type, value };
}

function defaultPinValue(pinType: string): Operand {
  if (pinType === 'BOOL') return constOf(TYPE_BOOL, false);
  if (pinType === 'TIME') return constOf(TYPE_TIME, 0);
  return constOf({ kind: 'elementary', id: 'DINT' }, 0);
}

interface LoopFrame {
  breakLabel: number;
}

interface InlineFrame {
  functionName: string;
  returnOperand: Operand;
  returnLabel: number;
}

export class StLowerer {
  private env: StLowerEnv;
  private instrs: Instr[] = [];
  private labels: Array<{ id: number; index: number }> = [];
  private blockLabel = 0;
  private labelSeq = 0;
  private tempTop = 0;
  private bindings = new Map<string, StBinding>();
  private functions = new Map<string, Pou>();
  private userFbs = new Map<string, Pou>();
  private pins = new Map<string, StPin[]>();
  private loops: LoopFrame[] = [];
  private inlineStack: string[] = [];
  private inlineFrame: InlineFrame | null = null;
  private inlineLocals = new Set<string>();

  constructor(env: StLowerEnv) {
    this.env = env;
    this.functions = functionTable(env.project);
    this.userFbs = userFbTable(env.project);
    this.pins = buildPinTable(env.project);
    for (const binding of env.scope.order) this.bindings.set(binding.upper, this.fromLocal(binding));
  }

  private fromLocal(binding: LocalBinding): StBinding {
    return {
      name: binding.name,
      upper: binding.upper,
      section: binding.section,
      type: binding.type,
      kind: binding.kind === 'instance' ? 'instance' : binding.kind === 'temp' ? 'temp' : 'scalar',
      fieldOffset: binding.fieldOffset,
      tempSlot: binding.tempSlot,
      fbType: binding.fbType,
      dataType: binding.dataType,
      array: binding.array,
      udt: binding.udt,
      span: binding.span,
    };
  }

  private loc(pos: StPos): SourceLoc {
    return {
      pouId: this.env.pou.id,
      pouName: this.env.pou.name,
      line: pos.line,
      column: pos.column,
      statementId: `st:${pos.line}:${pos.column}`,
    };
  }

  private error(code: string, message: string, pos: StPos): void {
    this.env.errors.push({
      code,
      severity: 'error',
      message,
      pouId: this.env.pou.id,
      pouName: this.env.pou.name,
      line: pos.line,
      column: pos.column,
      statementId: `st:${pos.line}:${pos.column}`,
    });
  }

  private push(partial: Omit<Instr, 'id'>): number {
    const index = this.instrs.length;
    this.instrs.push({ ...partial, id: index });
    return index;
  }

  private newTemp(): Operand {
    const index = this.tempTop;
    this.tempTop += 1;
    return { k: 'temp', index };
  }

  private newLabel(): number {
    const id = this.labelSeq;
    this.labelSeq += 1;
    return id;
  }

  private markLabel(id: number): void {
    this.labels.push({ id, index: this.instrs.length });
  }

  private jump(op: typeof OP.JMP | typeof OP.JMPC, label: number, pos: StPos, cond?: Operand): void {
    this.push({
      op,
      dst: { k: 'label', id: label },
      a: cond,
      type: TYPE_VOID,
      loc: this.loc(pos),
    });
  }

  private xrefAcc(canonical: string): XrefAccumulator {
    const existing = this.env.xref.get(canonical);
    if (existing) return existing;
    const created: XrefAccumulator = { reads: [], writes: [], annotations: [] };
    this.env.xref.set(canonical, created);
    return created;
  }

  private ref(pos: StPos, instrIndex: number, note: string) {
    return {
      instrIndex,
      blockId: '',
      pouId: this.env.pou.id,
      pouName: this.env.pou.name,
      rungId: undefined,
      rungOrder: undefined,
      elementId: undefined,
      line: pos.line,
      column: pos.column,
      note,
    };
  }

  private localSymbolId(binding: StBinding): string {
    return `${this.env.pou.name}.${binding.name}`;
  }

  private noteLocal(binding: StBinding): void {
    if (this.inlineLocals.has(binding.upper)) return;
    this.env.localSymbols.set(this.localSymbolId(binding), {
      displayName: this.env.pou.kind === 'PROGRAM' ? this.localSymbolId(binding) : binding.name,
      area: binding.kind === 'temp' ? 'L' : 'FB',
      offset: binding.kind === 'temp' ? binding.tempSlot ?? 0 : binding.fieldOffset ?? 0,
    });
  }

  private localOperand(binding: StBinding): Operand {
    return binding.kind === 'temp'
      ? { k: 'frame', index: binding.tempSlot ?? 0 }
      : { k: 'local', index: binding.fieldOffset ?? 0 };
  }

  /** 降低整个 ST 体：一个 POU 对应一个 IR 块，块内标签表达控制流 */
  run(): StLowerResult {
    const parsed = parseSt(this.env.pou.stCode ?? '');
    if (!parsed.program) {
      // 语法错误已由 typecheck 报告；这里返回空块保证编译器不抛异常
      return {
        block: {
          id: `blk:st:${this.env.pou.id}`,
          label: 0,
          instrs: [
            {
              id: 0,
              op: OP.NOP,
              type: TYPE_VOID,
              loc: {
                pouId: this.env.pou.id,
                pouName: this.env.pou.name,
                line: parsed.errors[0]?.line,
                column: parsed.errors[0]?.column,
              },
              comment: 'ST 语法错误：未生成可执行指令',
            },
          ],
          labels: [],
          comment: 'ST 体（语法错误）',
        },
        tempSlots: 0,
      };
    }
    this.blockLabel = 0;
    this.lowerBlock(parsed.program.statements);
    return {
      block: {
        id: `blk:st:${this.env.pou.id}`,
        label: this.blockLabel,
        instrs: this.instrs,
        labels: this.labels,
        comment: `ST 体（${this.env.pou.rungs.length} 个保留梯级，未参与本块）`,
      },
      tempSlots: this.tempTop,
    };
  }

  private lowerBlock(statements: StStmt[]): void {
    for (const stmt of statements) this.lowerStatement(stmt);
  }

  private lowerStatement(stmt: StStmt): void {
    switch (stmt.kind) {
      case 'assign':
        this.lowerAssign(stmt);
        return;
      case 'call':
        this.lowerCallStatement(stmt);
        return;
      case 'if':
        this.lowerIf(stmt);
        return;
      case 'case':
        this.lowerCase(stmt);
        return;
      case 'for':
        this.lowerFor(stmt);
        return;
      case 'while':
        this.lowerWhile(stmt);
        return;
      case 'return':
        this.lowerReturn(stmt);
        return;
      case 'exit': {
        const frame = this.loops[this.loops.length - 1];
        if (frame) this.jump(OP.JMP, frame.breakLabel, stmt.range.start);
        return;
      }
      case 'empty':
        return;
      default:
        return;
    }
  }

  private lowerAssign(stmt: Extract<StStmt, { kind: 'assign' }>): void {
    const target = this.resolveTarget(stmt.target.path, stmt.range.start, stmt.target.accesses);
    if (!target) {
      this.lowerExpr(stmt.value);
      return;
    }
    const value = this.lowerExpr(stmt.value, target.type);
    const coerced = this.coerce(value.operand, value.type, target.type, stmt.value.range.start);
    const index = this.push({
      op: target.storeOp,
      dst: target.operand,
      a: coerced,
      type: target.type,
      loc: this.loc(stmt.range.start),
      access: target.access,
      params: target.indexed
        ? { space: target.indexed.space, area: target.indexed.area ?? '' }
        : undefined,
      comment: `ST 赋值 ${this.targetText(stmt.target)}`,
    });
    if (target.symbolId) this.xrefAcc(target.symbolId).writes.push(this.ref(stmt.range.start, index, 'ST 赋值写'));
  }

  private targetText(target: StDesignator): string {
    return `${target.path.join('.')}${target.accesses
      .map((access) => (access.kind === 'member' ? `.${access.name}` : '[…]'))
      .join('')}`;
  }

  /** 用于诊断 / 注释的可读路径：运行期下标显示变量名而不是占位符 */
  private accessText(path: NamePath, accesses: StAccess[]): string {
    let text = path.join('.');
    for (const access of accesses) {
      text += access.kind === 'member' ? `.${access.name}` : `[${this.exprLabel(access.index)}]`;
    }
    return text;
  }

  private exprLabel(expr: StExpr): string {
    if (expr.kind === 'literal') return String(expr.value);
    if (expr.kind === 'path') return expr.path.join('.');
    if (expr.kind === 'ref') {
      return `${expr.path.join('.')}${expr.accesses
        .map((access) => (access.kind === 'member' ? `.${access.name}` : `[${this.exprLabel(access.index)}]`))
        .join('')}`;
    }
    if (expr.kind === 'call') return `${expr.callee.join('.')}(…)`;
    if (expr.kind === 'unary') return `${expr.op}${this.exprLabel(expr.operand)}`;
    return '表达式';
  }

  private constantOf(expr: StExpr): number | null {
    if (expr.kind === 'literal') return typeof expr.value === 'number' ? expr.value : null;
    if (expr.kind === 'unary') {
      const inner = this.constantOf(expr.operand);
      if (inner === null) return null;
      return expr.op === '-' ? -inner : inner;
    }
    if (expr.kind === 'binary') {
      const left = this.constantOf(expr.left);
      const right = this.constantOf(expr.right);
      if (left === null || right === null) return null;
      if (expr.op === '+') return left + right;
      if (expr.op === '-') return left - right;
      if (expr.op === '*') return left * right;
      if (expr.op === '/') return right === 0 ? null : Math.trunc(left / right);
      if (expr.op === 'MOD') return right === 0 ? null : left % right;
    }
    return null;
  }

  private designatorAccesses(accesses: StAccess[]): DesignatorAccess[] {
    return accesses.map((access) =>
      access.kind === 'member'
        ? { kind: 'member', name: access.name }
        : { kind: 'index', raw: this.constantOf(access.index) === null ? '__runtime__' : String(this.constantOf(access.index)) },
    );
  }

  private resolveLocalDesignator(binding: StBinding, path: NamePath, accesses: StAccess[]): ResolvedDesignator | null {
    const combined: DesignatorAccess[] = [
      ...path.slice(1).map((name) => ({ kind: 'member' as const, name })),
      ...this.designatorAccesses(accesses),
    ];
    if (combined.length === 0) return null;
    const designator: Designator = {
      root: binding.name,
      accesses: combined,
      raw: path.join('.') + accesses.map((access) => (access.kind === 'member' ? `.${access.name}` : '[…]')).join(''),
    };
    const rootType = binding.dataType ?? elementaryInfo(binding.type);
    const resolved = resolveDesignator(binding.name, rootType, binding.array, designator);
    if (resolved.error) return null;
    if (resolved.array || resolved.type.kind === 'udt') return null;
    return resolved;
  }

  private resolveTarget(
    path: NamePath,
    pos: StPos,
    accesses: StAccess[] = [],
  ): { operand: Operand; type: TypeRef; storeOp: number; access?: Instr['access']; symbolId?: string; indexed?: { space: 'local' | 'word'; area?: string } } | null {
    const name = upperName(path.join('.'));
    // 函数名赋值 = 写返回值（仅函数体内联时）
    if (this.inlineFrame && path.length === 1 && accesses.length === 0 && name === upperName(this.inlineFrame.functionName)) {
      return { operand: this.inlineFrame.returnOperand, type: this.inlineFrame.returnOperand.k === 'temp' ? this.inlineReturnType : TYPE_BOOL, storeOp: OP.MOV };
    }
    const rootBinding = this.bindings.get(upperName(path[0]));
    if (rootBinding && rootBinding.kind !== 'instance' && (accesses.length > 0 || path.length > 1)) {
      const resolved = this.resolveLocalDesignator(rootBinding, path, accesses);
      if (!resolved) return null;
      this.noteLocal(rootBinding);
      if (resolved.dynamicIndex) {
        const runtime = accesses.find((access) => access.kind === 'index' && this.constantOf(access.index) === null);
        const indexOperand =
          runtime && runtime.kind === 'index'
            ? this.lowerExpr(runtime.index).operand
            : constOf({ kind: 'elementary', id: 'DINT' }, 0);
        const addr = this.newTemp();
        this.push({
          op: OP.INDEX_ADDR,
          dst: addr,
          a: indexOperand,
          type: resolved.type.typeRef,
          loc: this.loc(pos),
          params: {
            space: 'local',
            base: rootBinding.fieldOffset ?? 0,
            lower: resolved.dynamicIndex.lower,
            upper: resolved.dynamicIndex.upper,
            stride: resolved.dynamicIndex.stride,
            offset: resolved.dynamicIndex.offsetAfter,
            variable: rootBinding.name,
          },
          comment: `ST 数组下标 ${this.accessText(path, accesses)}`,
        });
        return {
          operand: addr,
          type: resolved.type.typeRef,
          storeOp: OP.STORE_IDX,
          access: { area: rootBinding.kind === 'temp' ? 'L' : 'FB', mode: 'write', visibility: 'IMMEDIATE' },
          symbolId: this.localSymbolId(rootBinding),
          indexed: { space: 'local' },
        };
      }
      const operand: Operand = rootBinding.kind === 'temp'
        ? { k: 'frame', index: (rootBinding.tempSlot ?? 0) + resolved.offset }
        : { k: 'local', index: (rootBinding.fieldOffset ?? 0) + resolved.offset };
      return {
        operand,
        type: resolved.type.typeRef,
        storeOp: resolved.type.name === 'BOOL' ? OP.STORE_LOCAL : OP.MOV,
        access: { area: rootBinding.kind === 'temp' ? 'L' : 'FB', mode: 'write', visibility: 'IMMEDIATE' },
        symbolId: this.localSymbolId(rootBinding),
      };
    }

    // 全局数组常量下标
    if (accesses.length === 1 && accesses[0].kind === 'index' && path.length === 1 && !rootBinding) {
      const resolvedAddress = resolveAddress(path[0]);
      const variable = resolvedAddress ? this.env.project.variables.find((item) => item.address === resolvedAddress.canonical) : undefined;
      const constant = this.constantOf(accesses[0].index);
      if (resolvedAddress && variable?.array && constant !== null) {
        const isWord = resolvedAddress.ref.width === 'WORD';
        const offset = (constant - variable.array.lower) * (isWord && (variable.type === 'DINT' || variable.type === 'REAL') ? 2 : 1);
        if (isWord) {
          const area = resolvedAddress.ref.area as 'IW' | 'QW' | 'MW';
          return {
            operand: { k: 'word', area, word: resolvedAddress.ref.offset + offset },
            type: typeOfStType(variable.type),
            storeOp: OP.MOV,
            access: { area, mode: 'write', visibility: area === 'QW' ? 'SCAN_END_COMMIT' : 'IMMEDIATE' },
            symbolId: resolvedAddress.canonical,
          };
        }
        const area = resolvedAddress.ref.area as 'I' | 'Q' | 'M';
        return {
          operand: { k: 'bit', area, bit: resolvedAddress.ref.offset + offset },
          type: TYPE_BOOL,
          storeOp: OP.STORE_BIT,
          access: { area, mode: 'write', visibility: area === 'Q' ? 'SCAN_END_COMMIT' : 'IMMEDIATE' },
          symbolId: resolvedAddress.canonical,
        };
      }
    }

    const binding = path.length === 1 ? this.bindings.get(name) : undefined;
    if (binding) {
      if (binding.kind === 'instance') {
        this.error('E7004', `不能给功能块实例「${binding.name}」赋值；请用调用语句绑定引脚。`, pos);
        return null;
      }
      this.noteLocal(binding);
      const type = typeOfStBinding(binding);
      return {
        operand: this.localOperand(binding),
        type,
        storeOp: isBool(type) ? OP.STORE_LOCAL : OP.MOV,
        access: { area: binding.kind === 'temp' ? 'L' : 'FB', mode: 'write', visibility: 'IMMEDIATE' },
        symbolId: this.localSymbolId(binding),
      };
    }
    const resolved = resolveAddress(path.join('.'));
    if (resolved && resolved.ref.width === 'BIT') {
      const area = resolved.ref.area;
      if (area !== 'I' && area !== 'Q' && area !== 'M') return null;
      return {
        operand: { k: 'bit', area, bit: resolved.ref.offset },
        type: TYPE_BOOL,
        storeOp: OP.STORE_BIT,
        access: { area, mode: 'write', visibility: area === 'Q' ? 'SCAN_END_COMMIT' : 'IMMEDIATE' },
        symbolId: resolved.canonical,
      };
    }
    if (resolved && resolved.ref.width === 'WORD') {
      const area = resolved.ref.area;
      if (area !== 'IW' && area !== 'QW' && area !== 'MW') return null;
      const variable = this.env.variableByAddress.get(resolved.canonical);
      return {
        operand: { k: 'word', area, word: resolved.ref.offset },
        type: typeOfStType(variable?.type ?? 'DINT'),
        storeOp: OP.MOV,
        access: { area, mode: 'write', visibility: area === 'QW' ? 'SCAN_END_COMMIT' : 'IMMEDIATE' },
        symbolId: resolved.canonical,
      };
    }
    this.error('E7004', `赋值目标「${path.join('.')}」无法写入。期望局部变量、数组元素、UDT 字段、MW/QW 字地址或 M/Q 位地址。`, pos);
    return null;
  }

  private inlineReturnType: TypeRef = TYPE_BOOL;

  private lowerIf(stmt: Extract<StStmt, { kind: 'if' }>): void {
    const end = this.newLabel();
    const elseLabel = this.newLabel();
    const bodyLabels = stmt.branches.map(() => this.newLabel());
    stmt.branches.forEach((branch, index) => {
      const cond = this.lowerExpr(branch.cond);
      this.jump(OP.JMPC, bodyLabels[index], branch.cond.range.start, cond.operand);
      if (index < stmt.branches.length - 1) {
        // 继续判断下一个 ELSIF
        return;
      }
      this.jump(OP.JMP, elseLabel, branch.cond.range.start);
    });
    stmt.branches.forEach((branch, index) => {
      this.markLabel(bodyLabels[index]);
      this.lowerBlock(branch.body);
      this.jump(OP.JMP, end, branch.cond.range.start);
    });
    this.markLabel(elseLabel);
    if (stmt.elseBody) this.lowerBlock(stmt.elseBody);
    this.markLabel(end);
  }

  private lowerCase(stmt: Extract<StStmt, { kind: 'case' }>): void {
    const selector = this.lowerExpr(stmt.selector);
    const end = this.newLabel();
    const elseLabel = this.newLabel();
    const bodyLabels = stmt.clauses.map(() => this.newLabel());
    stmt.clauses.forEach((clause, index) => {
      for (const label of clause.labels) {
        if (label.from === label.to) {
          const cmp = this.binaryOp(OP.EQ, selector.operand, constOf(numericTypeOfValue(label.from), label.from), selector.type, label.range.start, 'CASE');
          this.jump(OP.JMPC, bodyLabels[index], label.range.start, cmp);
        } else {
          const ge = this.binaryOp(OP.GE, selector.operand, constOf(numericTypeOfValue(label.from), label.from), selector.type, label.range.start, 'CASE');
          const le = this.binaryOp(OP.LE, selector.operand, constOf(numericTypeOfValue(label.to), label.to), selector.type, label.range.start, 'CASE');
          const both = this.binaryOp(OP.AND, ge, le, TYPE_BOOL, label.range.start, 'CASE');
          this.jump(OP.JMPC, bodyLabels[index], label.range.start, both);
        }
      }
    });
    this.jump(OP.JMP, elseLabel, stmt.range.start);
    stmt.clauses.forEach((clause, index) => {
      this.markLabel(bodyLabels[index]);
      this.lowerBlock(clause.body);
      this.jump(OP.JMP, end, clause.body[0]?.range.start ?? stmt.range.start);
    });
    this.markLabel(elseLabel);
    if (stmt.elseBody) this.lowerBlock(stmt.elseBody);
    this.markLabel(end);
  }

  private constInt(expr: StExpr): number | null {
    if (expr.kind === 'literal') return expr.literal === 'INT' && typeof expr.value === 'number' ? expr.value : null;
    if (expr.kind === 'unary') {
      const inner = this.constInt(expr.operand);
      if (inner === null) return null;
      return expr.op === '-' ? -inner : inner;
    }
    if (expr.kind === 'binary') {
      const left = this.constInt(expr.left);
      const right = this.constInt(expr.right);
      if (left === null || right === null) return null;
      if (expr.op === '+') return left + right;
      if (expr.op === '-') return left - right;
      if (expr.op === '*') return left * right;
      if (expr.op === '/') return right === 0 ? null : Math.trunc(left / right);
      if (expr.op === 'MOD') return right === 0 ? null : left % right;
    }
    return null;
  }

  private lowerFor(stmt: Extract<StStmt, { kind: 'for' }>): void {
    const target = this.resolveTarget(stmt.variable, stmt.range.start);
    const from = this.constInt(stmt.from);
    const to = this.constInt(stmt.to);
    const by = stmt.by ? this.constInt(stmt.by) : 1;
    if (!target || from === null || to === null || by === null || by === 0) {
      this.lowerExpr(stmt.from);
      this.lowerExpr(stmt.to);
      if (stmt.by) this.lowerExpr(stmt.by);
      this.lowerBlock(stmt.body);
      return;
    }
    const condLabel = this.newLabel();
    const bodyLabel = this.newLabel();
    const end = this.newLabel();
    this.storeTarget(target, constOf(numericTypeOfValue(from), from), stmt.range.start, 'FOR 初值');
    this.markLabel(condLabel);
    const current = this.loadTarget(target, stmt.range.start);
    const limit = constOf(numericTypeOfValue(to), to);
    const cond = this.binaryOp(by > 0 ? OP.LE : OP.GE, current, limit, target.type, stmt.range.start, 'FOR');
    this.jump(OP.JMPC, bodyLabel, stmt.range.start, cond);
    this.jump(OP.JMP, end, stmt.range.start);
    this.markLabel(bodyLabel);
    this.loops.push({ breakLabel: end });
    this.lowerBlock(stmt.body);
    this.loops.pop();
    const after = this.loadTarget(target, stmt.range.start);
    const next = this.binaryOp(OP.ADD, after, constOf(numericTypeOfValue(by), by), target.type, stmt.range.start, 'FOR');
    this.storeTarget(target, next, stmt.range.start, 'FOR 步进');
    this.jump(OP.JMP, condLabel, stmt.range.start);
    this.markLabel(end);
  }

  private lowerWhile(stmt: Extract<StStmt, { kind: 'while' }>): void {
    const condLabel = this.newLabel();
    const bodyLabel = this.newLabel();
    const overflowLabel = this.newLabel();
    const continueLabel = this.newLabel();
    const end = this.newLabel();
    const guard = this.newTemp();
    // guard := 0
    this.push({
      op: OP.MOV,
      dst: guard,
      a: constOf({ kind: 'elementary', id: 'DINT' }, 0),
      type: { kind: 'elementary', id: 'DINT' },
      loc: this.loc(stmt.range.start),
      comment: 'WHILE 迭代保护计数器初始化',
    });
    this.markLabel(condLabel);
    const cond = this.lowerExpr(stmt.cond);
    this.jump(OP.JMPC, bodyLabel, stmt.cond.range.start, cond.operand);
    this.jump(OP.JMP, end, stmt.cond.range.start);
    this.markLabel(bodyLabel);
    // guard := guard + 1
    const guardNext = this.newTemp();
    this.push({
      op: OP.ADD,
      dst: guardNext,
      a: guard,
      b: constOf({ kind: 'elementary', id: 'DINT' }, 1),
      type: { kind: 'elementary', id: 'DINT' },
      loc: this.loc(stmt.range.start),
      comment: 'WHILE 迭代保护计数器自增',
    });
    this.push({
      op: OP.MOV,
      dst: guard,
      a: guardNext,
      type: { kind: 'elementary', id: 'DINT' },
      loc: this.loc(stmt.range.start),
    });
    const over = this.binaryOp(
      OP.GT,
      guard,
      constOf({ kind: 'elementary', id: 'DINT' }, MAX_LOOP_ITERATIONS),
      { kind: 'elementary', id: 'DINT' },
      stmt.range.start,
      'WHILE',
    );
    this.jump(OP.JMPC, overflowLabel, stmt.range.start, over);
    this.jump(OP.JMP, continueLabel, stmt.range.start);
    this.markLabel(overflowLabel);
    // 复用既有 DIV 的除零诊断（R1001）：不新增 VM 语义，但能给出运行诊断并强制退出
    this.push({
      op: OP.DIV,
      dst: this.newTemp(),
      a: constOf({ kind: 'elementary', id: 'DINT' }, 1),
      b: constOf({ kind: 'elementary', id: 'DINT' }, 0),
      type: { kind: 'elementary', id: 'DINT' },
      loc: this.loc(stmt.range.start),
      comment: `WHILE 循环超过上限 ${MAX_LOOP_ITERATIONS} 次，已强制退出`,
    });
    this.jump(OP.JMP, end, stmt.range.start);
    this.markLabel(continueLabel);
    this.loops.push({ breakLabel: end });
    this.lowerBlock(stmt.body);
    this.loops.pop();
    this.jump(OP.JMP, condLabel, stmt.range.start);
    this.markLabel(end);
  }

  private lowerReturn(stmt: Extract<StStmt, { kind: 'return' }>): void {
    if (!this.inlineFrame) {
      if (stmt.value) this.lowerExpr(stmt.value);
      this.push({ op: OP.RET, type: TYPE_VOID, loc: this.loc(stmt.range.start), comment: 'ST RETURN' });
      return;
    }
    if (stmt.value) {
      const value = this.lowerExpr(stmt.value, this.inlineReturnType);
      const coerced = this.coerce(value.operand, value.type, this.inlineReturnType, stmt.value.range.start);
      this.push({
        op: OP.MOV,
        dst: this.inlineFrame.returnOperand,
        a: coerced,
        type: this.inlineReturnType,
        loc: this.loc(stmt.range.start),
        comment: 'ST FUNCTION 返回值',
      });
    }
    this.jump(OP.JMP, this.inlineFrame.returnLabel, stmt.range.start);
  }

  /* ---------------- 表达式 ---------------- */

  private lowerExpr(expr: StExpr, expected?: TypeRef): { operand: Operand; type: TypeRef } {
    switch (expr.kind) {
      case 'literal': {
        if (expr.literal === 'BOOL') return { operand: constOf(TYPE_BOOL, Boolean(expr.value)), type: TYPE_BOOL };
        if (expr.literal === 'TIME') return { operand: constOf(TYPE_TIME, Number(expr.value ?? 0)), type: TYPE_TIME };
        const value = Number(expr.value ?? 0);
        return { operand: constOf(numericTypeOfValue(value), value), type: numericTypeOfValue(value) };
      }
      case 'path':
        return this.lowerPath(expr.path, expr.range.start);
      case 'ref':
        return this.lowerPath(expr.path, expr.range.start, expr.accesses);
      case 'unary': {
        const inner = this.lowerExpr(expr.operand, expected);
        if (expr.op === 'NOT') {
          const dst = this.newTemp();
          this.push({
            op: OP.NOT,
            dst,
            a: inner.operand,
            type: TYPE_BOOL,
            loc: this.loc(expr.range.start),
            comment: 'ST NOT',
          });
          return { operand: dst, type: TYPE_BOOL };
        }
        if (expr.op === '+') return inner;
        const dst = this.newTemp();
        this.push({
          op: OP.NEG,
          dst,
          a: inner.operand,
          type: inner.type,
          loc: this.loc(expr.range.start),
          comment: 'ST 一元负号',
        });
        return { operand: dst, type: inner.type };
      }
      case 'binary':
        return this.lowerBinary(expr);
      case 'call':
        return this.lowerCallExpr(expr, expected);
      default:
        return { operand: constOf(TYPE_BOOL, false), type: TYPE_BOOL };
    }
  }

  private lowerBinary(expr: Extract<StExpr, { kind: 'binary' }>): { operand: Operand; type: TypeRef } {
    const left = this.lowerExpr(expr.left);
    const right = this.lowerExpr(expr.right);
    const op = expr.op;
    if (op === 'AND') return { operand: this.binaryOp(OP.AND, left.operand, right.operand, TYPE_BOOL, expr.range.start, 'ST AND'), type: TYPE_BOOL };
    if (op === 'OR') return { operand: this.binaryOp(OP.OR, left.operand, right.operand, TYPE_BOOL, expr.range.start, 'ST OR'), type: TYPE_BOOL };
    if (op === 'XOR') return { operand: this.binaryOp(OP.XOR, left.operand, right.operand, TYPE_BOOL, expr.range.start, 'ST XOR'), type: TYPE_BOOL };
    if (op === '=') return { operand: this.binaryOp(OP.EQ, left.operand, right.operand, left.type, expr.range.start, 'ST ='), type: TYPE_BOOL };
    if (op === '<>') return { operand: this.binaryOp(OP.NE, left.operand, right.operand, left.type, expr.range.start, 'ST <>'), type: TYPE_BOOL };
    if (op === '<') return { operand: this.binaryOp(OP.LT, left.operand, right.operand, left.type, expr.range.start, 'ST <'), type: TYPE_BOOL };
    if (op === '>') return { operand: this.binaryOp(OP.GT, left.operand, right.operand, left.type, expr.range.start, 'ST >'), type: TYPE_BOOL };
    if (op === '<=') return { operand: this.binaryOp(OP.LE, left.operand, right.operand, left.type, expr.range.start, 'ST <='), type: TYPE_BOOL };
    if (op === '>=') return { operand: this.binaryOp(OP.GE, left.operand, right.operand, left.type, expr.range.start, 'ST >='), type: TYPE_BOOL };
    if (op === 'MOD') {
      const type = isNumeric(left.type) && isNumeric(right.type) ? promoteNumeric(left.type, right.type) : left.type;
      return { operand: this.binaryOp(OP.MOD, left.operand, right.operand, type, expr.range.start, 'ST MOD'), type };
    }
    const type = promoteNumeric(left.type, right.type);
    const arithmetic =
      op === '+' ? OP.ADD : op === '-' ? OP.SUB : op === '*' ? OP.MUL : op === '/' ? OP.DIV : OP.MOV;
    return { operand: this.binaryOp(arithmetic, left.operand, right.operand, type, expr.range.start, `ST ${op}`), type };
  }

  private binaryOp(op: number, left: Operand, right: Operand, type: TypeRef, pos: StPos, comment: string): Operand {
    const dst = this.newTemp();
    this.push({ op, dst, a: left, b: right, type, loc: this.loc(pos), comment });
    return dst;
  }

  private lowerCallExpr(expr: Extract<StExpr, { kind: 'call' }>, expected?: TypeRef): { operand: Operand; type: TypeRef } {
    const name = upperName(expr.callee.join('.'));
    const last = upperName(expr.callee[expr.callee.length - 1]);
    if (name === 'CONV' && expr.callee.length === 1) {
      const arg = expr.args[0] ? this.lowerExpr(expr.args[0].value) : { operand: constOf(TYPE_BOOL, false), type: TYPE_BOOL };
      const target = expected && isNumeric(expected) && isNumeric(arg.type) ? expected : arg.type;
      const dst = this.newTemp();
      this.push({
        op: OP.CONV,
        dst,
        a: arg.operand,
        type: target,
        loc: this.loc(expr.range.start),
        comment: `ST 显式 CONV → ${typeIdOf(target)}`,
      });
      return { operand: dst, type: target };
    }
    const fn = this.functions.get(name) ?? (expr.callee.length > 1 ? this.functions.get(last) : undefined);
    if (fn) return { operand: this.inlineFunction(fn, expr.args, expr.range.start), type: typeOfStType(fn.returnType ?? 'BOOL') };
    this.error('E6018', `函数「${expr.callee.join('.')}」未定义，无法求值。`, expr.range.start);
    return { operand: constOf(TYPE_BOOL, false), type: TYPE_BOOL };
  }

  /* ---------------- 路径 / 目标读写 ---------------- */

  private lowerPath(path: NamePath, pos: StPos, accesses: StAccess[] = []): { operand: Operand; type: TypeRef } {
    const rootBinding = this.bindings.get(upperName(path[0]));
    if (rootBinding && rootBinding.kind !== 'instance' && (accesses.length > 0 || path.length > 1)) {
      const resolved = this.resolveLocalDesignator(rootBinding, path, accesses);
      if (!resolved) {
        this.error('E6029', `「${path.join('.')}」不是合法的数组元素 / UDT 字段访问；请检查下标与字段名。`, pos);
        return { operand: constOf(TYPE_BOOL, false), type: TYPE_BOOL };
      }
      this.noteLocal(rootBinding);
      if (resolved.dynamicIndex) {
        const runtime = accesses.find((access) => access.kind === 'index' && this.constantOf(access.index) === null);
        const indexOperand =
          runtime && runtime.kind === 'index'
            ? this.lowerExpr(runtime.index).operand
            : constOf({ kind: 'elementary', id: 'DINT' }, 0);
        const addr = this.newTemp();
        this.push({
          op: OP.INDEX_ADDR,
          dst: addr,
          a: indexOperand,
          type: resolved.type.typeRef,
          loc: this.loc(pos),
          params: {
            space: 'local',
            base: rootBinding.fieldOffset ?? 0,
            lower: resolved.dynamicIndex.lower,
            upper: resolved.dynamicIndex.upper,
            stride: resolved.dynamicIndex.stride,
            offset: resolved.dynamicIndex.offsetAfter,
            variable: rootBinding.name,
          },
          comment: `ST 数组下标 ${this.accessText(path, accesses)}`,
        });
        const dst = this.newTemp();
        const index = this.push({
          op: OP.LOAD_IDX,
          dst,
          a: addr,
          type: resolved.type.typeRef,
          loc: this.loc(pos),
          params: { space: 'local' },
          access: { area: rootBinding.kind === 'temp' ? 'L' : 'FB', mode: 'read', visibility: 'IMMEDIATE' },
          comment: `ST 读 ${this.accessText(path, accesses)}`,
        });
        this.xrefAcc(this.localSymbolId(rootBinding)).reads.push(this.ref(pos, index, 'ST 读数组元素 / UDT 字段'));
        return { operand: dst, type: resolved.type.typeRef };
      }
      const source: Operand = rootBinding.kind === 'temp'
        ? { k: 'frame', index: (rootBinding.tempSlot ?? 0) + resolved.offset }
        : { k: 'local', index: (rootBinding.fieldOffset ?? 0) + resolved.offset };
      const dst = this.newTemp();
      const index = this.push({
        op: OP.LOAD_LOCAL,
        dst,
        a: source,
        type: resolved.type.typeRef,
        loc: this.loc(pos),
        access: { area: rootBinding.kind === 'temp' ? 'L' : 'FB', mode: 'read', visibility: 'IMMEDIATE' },
        comment: `ST 读 ${resolved.path}`,
      });
      this.xrefAcc(this.localSymbolId(rootBinding)).reads.push(this.ref(pos, index, 'ST 读数组元素 / UDT 字段'));
      return { operand: dst, type: resolved.type.typeRef };
    }
    // 全局数组常量下标
    if (!rootBinding && accesses.length === 1 && accesses[0].kind === 'index' && path.length === 1) {
      const resolvedAddress = resolveAddress(path[0]);
      const variable = resolvedAddress ? this.env.project.variables.find((item) => item.address === resolvedAddress.canonical) : undefined;
      const constant = this.constantOf(accesses[0].index);
      if (resolvedAddress && variable?.array && constant !== null) {
        const isWord = resolvedAddress.ref.width === 'WORD';
        const stride = isWord && (variable.type === 'DINT' || variable.type === 'REAL') ? 2 : 1;
        const offset = (constant - variable.array.lower) * stride;
        const dst = this.newTemp();
        if (isWord) {
          const area = resolvedAddress.ref.area as 'IW' | 'QW' | 'MW';
          const index = this.push({
            op: OP.MOV,
            dst,
            a: { k: 'word', area, word: resolvedAddress.ref.offset + offset },
            type: typeOfStType(variable.type),
            loc: this.loc(pos),
            access: { area, mode: 'read', visibility: area === 'IW' ? 'SCAN_HEAD_LATCH' : area === 'QW' ? 'PREV_SCAN_COMMIT' : 'IMMEDIATE' },
            comment: `ST 读数组 ${resolvedAddress.canonical}[${constant}]`,
          });
          this.xrefAcc(resolvedAddress.canonical).reads.push(this.ref(pos, index, 'ST 读全局数组元素'));
          return { operand: dst, type: typeOfStType(variable.type) };
        }
        const area = resolvedAddress.ref.area as 'I' | 'Q' | 'M';
        const index = this.push({
          op: OP.LOAD_BIT,
          dst,
          a: { k: 'bit', area, bit: resolvedAddress.ref.offset + offset },
          type: TYPE_BOOL,
          loc: this.loc(pos),
          access: { area, mode: 'read', visibility: area === 'I' ? 'SCAN_HEAD_LATCH' : area === 'Q' ? 'PREV_SCAN_COMMIT' : 'IMMEDIATE' },
          comment: `ST 读数组 ${resolvedAddress.canonical}[${constant}]`,
        });
        this.xrefAcc(resolvedAddress.canonical).reads.push(this.ref(pos, index, 'ST 读全局数组元素'));
        return { operand: dst, type: TYPE_BOOL };
      }
    }
    return this.lowerPlainPath(path, pos);
  }

  private lowerPlainPath(path: NamePath, pos: StPos): { operand: Operand; type: TypeRef } {
    const first = upperName(path[0]);
    const binding = this.bindings.get(first);
    if (binding) {
      if (path.length === 1) {
        if (binding.kind === 'instance') {
          this.error('E7004', `功能块实例「${binding.name}」不能当值读取；请读它的引脚（如 ${binding.name}.Q）。`, pos);
          return { operand: constOf(TYPE_BOOL, false), type: TYPE_BOOL };
        }
        this.noteLocal(binding);
        const type = typeOfStBinding(binding);
        const dst = this.newTemp();
        const index = this.push({
          op: OP.LOAD_LOCAL,
          dst,
          a: this.localOperand(binding),
          type,
          loc: this.loc(pos),
          access: { area: binding.kind === 'temp' ? 'L' : 'FB', mode: 'read', visibility: 'IMMEDIATE' },
          comment: `ST 读局部 ${binding.name}`,
        });
        this.xrefAcc(this.localSymbolId(binding)).reads.push(this.ref(pos, index, 'ST 读局部变量'));
        return { operand: dst, type };
      }
      if (path.length === 2 && binding.kind === 'instance') {
        const fbType = upperName(binding.fbType ?? binding.type);
        const member = upperName(path[1]);
        if (this.isTimer(fbType) && (member === 'Q' || member === 'ET')) {
          const dst = this.newTemp();
          const type = member === 'Q' ? TYPE_BOOL : TYPE_TIME;
          const index = this.push({
            op: member === 'Q' ? OP.TIMER_Q : OP.TIMER_ET,
            dst,
            a: this.localOperand(binding),
            type,
            loc: this.loc(pos),
            access: { area: 'FB', mode: 'read', visibility: 'IMMEDIATE' },
            comment: `ST 读 ${binding.name}.${member}`,
          });
          this.xrefAcc(this.localSymbolId(binding)).reads.push(this.ref(pos, index, 'ST 读定时器引脚'));
          return { operand: dst, type };
        }
        if (this.isCounter(fbType) && (member === 'Q' || member === 'CV')) {
          const dst = this.newTemp();
          const type = member === 'Q' ? TYPE_BOOL : { kind: 'elementary' as const, id: 'DINT' as const };
          const index = this.push({
            op: member === 'Q' ? OP.CNT_Q : OP.CNT_CV,
            dst,
            a: this.localOperand(binding),
            type,
            loc: this.loc(pos),
            access: { area: 'FB', mode: 'read', visibility: 'IMMEDIATE' },
            comment: `ST 读 ${binding.name}.${member}`,
          });
          this.xrefAcc(this.localSymbolId(binding)).reads.push(this.ref(pos, index, 'ST 读计数器引脚'));
          return { operand: dst, type };
        }
        const offset = this.pinOffsetOf(fbType, member);
        if (offset === null) {
          this.error('E6016', `功能块实例「${binding.name}」没有引脚「${path[1]}」。请检查实例类型 ${fbType} 的引脚声明。`, pos);
          return { operand: constOf(TYPE_BOOL, false), type: TYPE_BOOL };
        }
        const pinType = this.pinTypeOf(fbType, member);
        const dst = this.newTemp();
        const index = this.push({
          op: OP.LOAD_LOCAL,
          dst,
          a: { k: 'local', index: (binding.fieldOffset ?? 0) + offset },
          type: pinType,
          loc: this.loc(pos),
          access: { area: 'FB', mode: 'read', visibility: 'IMMEDIATE' },
          comment: `ST 读 ${binding.name}.${member}`,
        });
        this.xrefAcc(this.localSymbolId(binding)).reads.push(this.ref(pos, index, 'ST 读实例引脚'));
        return { operand: dst, type: pinType };
      }
      this.error('E6018', `「${path.join('.')}」无法解析为局部变量或实例引脚。`, pos);
      return { operand: constOf(TYPE_BOOL, false), type: TYPE_BOOL };
    }

    // 全局实例成员 T0.Q / T0.ET / C0.Q / C0.CV
    if (path.length === 2) {
      const base = resolveAddress(path[0]);
      const member = upperName(path[1]);
      if (base && base.ref.width === 'INSTANCE') {
        const fbType = this.fbTypeOfAddress(base.canonical, base.variableArea);
        const symbol = this.env.symbols.get(base.canonical);
        if (symbol?.slot !== undefined && this.isTimer(fbType) && (member === 'Q' || member === 'ET')) {
          const dst = this.newTemp();
          const type = member === 'Q' ? TYPE_BOOL : TYPE_TIME;
          const index = this.push({
            op: member === 'Q' ? OP.TIMER_Q : OP.TIMER_ET,
            dst,
            a: { k: 'slot', slot: symbol.slot },
            type,
            loc: this.loc(pos),
            access: { area: symbol.area, mode: 'read', visibility: 'IMMEDIATE' },
            comment: `ST 读 ${base.canonical}.${member}`,
          });
          this.xrefAcc(base.canonical).reads.push(this.ref(pos, index, 'ST 读全局定时器引脚'));
          return { operand: dst, type };
        }
        if (symbol?.slot !== undefined && this.isCounter(fbType) && (member === 'Q' || member === 'CV')) {
          const dst = this.newTemp();
          const type = member === 'Q' ? TYPE_BOOL : { kind: 'elementary' as const, id: 'DINT' as const };
          const index = this.push({
            op: member === 'Q' ? OP.CNT_Q : OP.CNT_CV,
            dst,
            a: { k: 'slot', slot: symbol.slot },
            type,
            loc: this.loc(pos),
            access: { area: symbol.area, mode: 'read', visibility: 'IMMEDIATE' },
            comment: `ST 读 ${base.canonical}.${member}`,
          });
          this.xrefAcc(base.canonical).reads.push(this.ref(pos, index, 'ST 读全局计数器引脚'));
          return { operand: dst, type };
        }
      }
    }

    const resolved = resolveAddress(path.join('.'));
    if (resolved && resolved.ref.width === 'BIT') {
      const area = resolved.ref.area;
      if (area !== 'I' && area !== 'Q' && area !== 'M') {
        this.error('E7004', `「${path.join('.')}」落在保留区，ST 子集不读取。`, pos);
        return { operand: constOf(TYPE_BOOL, false), type: TYPE_BOOL };
      }
      const dst = this.newTemp();
      const index = this.push({
        op: OP.LOAD_BIT,
        dst,
        a: { k: 'bit', area, bit: resolved.ref.offset },
        type: TYPE_BOOL,
        loc: this.loc(pos),
        access: { area, mode: 'read', visibility: area === 'I' ? 'SCAN_HEAD_LATCH' : area === 'Q' ? 'PREV_SCAN_COMMIT' : 'IMMEDIATE' },
        comment: `ST 读 ${resolved.canonical}`,
      });
      this.xrefAcc(resolved.canonical).reads.push(this.ref(pos, index, 'ST 读位地址'));
      return { operand: dst, type: TYPE_BOOL };
    }
    if (resolved && resolved.ref.width === 'WORD') {
      const area = resolved.ref.area;
      if (area !== 'IW' && area !== 'QW' && area !== 'MW') {
        this.error('E7004', `「${path.join('.')}」不是可读字地址。`, pos);
        return { operand: constOf(TYPE_BOOL, false), type: TYPE_BOOL };
      }
      const variable = this.env.variableByAddress.get(resolved.canonical);
      const type = typeOfStType(variable?.type ?? 'DINT');
      const dst = this.newTemp();
      const index = this.push({
        op: OP.MOV,
        dst,
        a: { k: 'word', area, word: resolved.ref.offset },
        type,
        loc: this.loc(pos),
        access: { area, mode: 'read', visibility: area === 'IW' ? 'SCAN_HEAD_LATCH' : area === 'QW' ? 'PREV_SCAN_COMMIT' : 'IMMEDIATE' },
        comment: `ST 读字地址 ${resolved.canonical}`,
      });
      this.xrefAcc(resolved.canonical).reads.push(this.ref(pos, index, 'ST 读字地址'));
      return { operand: dst, type };
    }
    if (resolved && resolved.ref.width === 'INSTANCE') {
      const symbol = this.env.symbols.get(resolved.canonical);
      if (symbol?.slot !== undefined && (symbol.area === 'T' || symbol.area === 'C')) {
        const dst = this.newTemp();
        const index = this.push({
          op: symbol.area === 'T' ? OP.TIMER_Q : OP.CNT_Q,
          dst,
          a: { k: 'slot', slot: symbol.slot },
          type: TYPE_BOOL,
          loc: this.loc(pos),
          access: { area: symbol.area, mode: 'read', visibility: 'IMMEDIATE' },
          comment: `ST 读 ${resolved.canonical}.Q`,
        });
        this.xrefAcc(resolved.canonical).reads.push(this.ref(pos, index, 'ST 读实例完成位'));
        return { operand: dst, type: TYPE_BOOL };
      }
    }

    const globalAddress = path.length === 1 ? this.globalVariableAddress(path[0]) : null;
    if (globalAddress) return this.lowerPath([globalAddress], pos);

    this.error('E6018', `「${path.join('.')}」未声明或不是合法地址。期望局部变量 / X / Y / M / MW / T / C 地址。`, pos);
    return { operand: constOf(TYPE_BOOL, false), type: TYPE_BOOL };
  }

  private globalVariableAddress(name: string): string | null {
    const target = upperName(name);
    const hit = this.env.project.variables.find((variable) => upperName(variable.name) === target);
    return hit?.address ?? null;
  }

  private loadTarget(
    target: { operand: Operand; type: TypeRef; symbolId?: string },
    pos: StPos,
  ): Operand {
    const dst = this.newTemp();
    const index = this.push({
      op: target.operand.k === 'bit' ? OP.LOAD_BIT : target.operand.k === 'word' ? OP.MOV : OP.LOAD_LOCAL,
      dst,
      a: target.operand,
      type: target.type,
      loc: this.loc(pos),
      comment: 'ST 读循环变量',
    });
    if (target.symbolId) this.xrefAcc(target.symbolId).reads.push(this.ref(pos, index, 'ST 读循环变量'));
    return dst;
  }

  private storeTarget(
    target: { operand: Operand; type: TypeRef; storeOp: number; symbolId?: string },
    value: Operand,
    pos: StPos,
    note: string,
  ): void {
    const index = this.push({
      op: target.storeOp,
      dst: target.operand,
      a: value,
      type: target.type,
      loc: this.loc(pos),
      comment: note,
    });
    if (target.symbolId) this.xrefAcc(target.symbolId).writes.push(this.ref(pos, index, note));
  }

  private coerce(operand: Operand, from: TypeRef, to: TypeRef, pos: StPos): Operand {
    if (sameType(from, to)) return operand;
    if (!isNumeric(from) || !isNumeric(to)) return operand;
    const dst = this.newTemp();
    this.push({
      op: OP.CONV,
      dst,
      a: operand,
      type: to,
      loc: this.loc(pos),
      comment: `ST 隐式/显式转换 ${typeIdOf(from)} → ${typeIdOf(to)}`,
    });
    return dst;
  }

  /* ---------------- FB 调用 ---------------- */

  private lowerCallStatement(stmt: Extract<StStmt, { kind: 'call' }>): void {
    const name = upperName(stmt.callee.join('.'));
    const last = upperName(stmt.callee[stmt.callee.length - 1]);
    const fn = this.functions.get(name) ?? (stmt.callee.length > 1 ? this.functions.get(last) : undefined);
    if (fn) {
      const value = this.inlineFunction(fn, stmt.args, stmt.range.start);
      void value;
      return;
    }
    const first = upperName(stmt.callee[0]);
    const binding = stmt.callee.length === 1 ? this.bindings.get(first) : undefined;
    if (binding && binding.kind === 'instance') {
      this.lowerFbCall(binding.fbType ?? binding.type, stmt.args, stmt.range.start, {
        dst: { k: 'local', index: binding.fieldOffset ?? 0 },
        instanceSymbolId: this.localSymbolId(binding),
        instanceLabel: binding.name,
        accessArea: 'FB',
      });
      return;
    }
    if (stmt.callee.length === 1) {
      const resolved = resolveAddress(stmt.callee[0]);
      if (resolved && resolved.ref.width === 'INSTANCE') {
        const fbType = this.fbTypeOfAddress(resolved.canonical, resolved.variableArea);
        const symbol = this.env.symbols.get(resolved.canonical);
        if (symbol?.slot !== undefined) {
          this.lowerFbCall(fbType, stmt.args, stmt.range.start, {
            dst: { k: 'slot', slot: symbol.slot },
            instanceSymbolId: resolved.canonical,
            instanceLabel: resolved.canonical,
            accessArea: symbol.area,
          });
          return;
        }
      }
      const typeName = first;
      if (isBuiltinFbType(typeName) || this.userFbs.has(typeName)) {
        const firstArg = stmt.args[0];
        if (!firstArg || firstArg.name || firstArg.value.kind !== 'path' || firstArg.value.path.length !== 1) {
          this.error('E7006', `按类型调用 ${typeName} 时，第一个参数必须是实例名。`, stmt.range.start);
          return;
        }
        const target = this.bindings.get(upperName(firstArg.value.path[0]));
        if (target && target.kind === 'instance') {
          const declared = upperName(target.fbType ?? target.type);
          this.lowerFbCall(declared, stmt.args.slice(1), stmt.range.start, {
            dst: { k: 'local', index: target.fieldOffset ?? 0 },
            instanceSymbolId: this.localSymbolId(target),
            instanceLabel: target.name,
            accessArea: 'FB',
          });
          return;
        }
        const address = resolveAddress(firstArg.value.path[0]);
        if (address && address.ref.width === 'INSTANCE') {
          const symbol = this.env.symbols.get(address.canonical);
          if (symbol?.slot !== undefined) {
            this.lowerFbCall(this.fbTypeOfAddress(address.canonical, address.variableArea), stmt.args.slice(1), stmt.range.start, {
              dst: { k: 'slot', slot: symbol.slot },
              instanceSymbolId: address.canonical,
              instanceLabel: address.canonical,
              accessArea: symbol.area,
            });
            return;
          }
        }
      }
    }
    this.error('E6016', `调用目标「${stmt.callee.join('.')}」未定义。期望 FUNCTION、FB 实例或内建 FB 类型。`, stmt.range.start);
  }

  private lowerFbCall(
    fbType: string,
    args: Extract<StStmt, { kind: 'call' }>['args'],
    pos: StPos,
    instance: { dst: Operand; instanceSymbolId: string; instanceLabel: string; accessArea: AreaAccess['area'] },
  ): void {
    const type = upperName(fbType);
    const pins = this.pins.get(type) ?? this.env.pinTable.get(type);
    if (!pins) {
      this.error('E6016', `调用目标类型「${fbType}」未定义。`, pos);
      return;
    }
    const bindings = new Map<string, Operand>();
    for (const arg of args) {
      if (!arg.name) continue;
      const pin = pins.find((item) => upperName(item.name) === upperName(arg.name!));
      if (!pin) continue;
      if (pin.direction === 'OUT') {
        if (arg.value.kind !== 'path' && arg.value.kind !== 'ref') {
          this.error('E7004', `输出引脚「${pin.name}」必须绑定变量 / 地址。`, arg.range.start);
          continue;
        }
        const target = this.resolveTarget(
          arg.value.path,
          arg.range.start,
          arg.value.kind === 'ref' ? arg.value.accesses : [],
        );
        if (target) bindings.set(upperName(arg.name), target.operand);
      } else {
        bindings.set(upperName(arg.name), this.lowerExpr(arg.value, typeOfStType(pin.type)).operand);
      }
    }
    const extra: Operand[] = [];
    for (const pin of pins) {
      const bound = bindings.get(upperName(pin.name));
      if (pin.direction === 'IN') {
        extra.push(bound ?? defaultPinValue(pin.type));
      } else if (bound) {
        extra.push(bound);
      } else {
        extra.push(defaultPinValue(pin.type));
      }
    }
    const index = this.push({
      op: OP.CALL,
      dst: instance.dst,
      a: constOf(TYPE_BOOL, true),
      b: { k: 'pou', name: type },
      type: { kind: 'fb', fbTypeId: type },
      extra,
      loc: this.loc(pos),
      access: { area: instance.accessArea, mode: 'write', visibility: 'IMMEDIATE' } satisfies AreaAccess,
      comment: `ST CALL ${instance.instanceLabel} : ${type}`,
    });
    this.xrefAcc(instance.instanceSymbolId).writes.push(this.ref(pos, index, `ST 调用功能块 ${type}`));
    // 输出引脚写全局地址 / 局部变量时补交叉引用
    for (const arg of args) {
      if (!arg.name) continue;
      const pin = pins.find((item) => upperName(item.name) === upperName(arg.name!));
      if (!pin || pin.direction === 'IN') continue;
      const target = this.resolveTargetForXref(arg.value);
      if (target?.symbolId) this.xrefAcc(target.symbolId).writes.push(this.ref(pos, index, `ST 调用输出引脚 ${pin.name}`));
    }
  }

  private resolveTargetForXref(expr: StExpr): { symbolId?: string } | null {
    if (expr.kind !== 'path' && expr.kind !== 'ref') return null;
    const binding = this.bindings.get(upperName(expr.path[0]));
    if (binding && expr.path.length === 1 && (expr.kind === 'path' || expr.accesses.length === 0)) {
      return { symbolId: this.localSymbolId(binding) };
    }
    const resolved = resolveAddress(expr.path.join('.'));
    return resolved ? { symbolId: resolved.canonical } : null;
  }

  /* ---------------- FUNCTION 内联 ---------------- */

  private inlineFunction(fn: Pou, args: Extract<StStmt, { kind: 'call' }>['args'], pos: StPos): Operand {
    const fnName = upperName(fn.name);
    if (this.inlineStack.includes(fnName)) {
      this.error('E6001', `函数「${fn.name}」递归调用自身（或形成调用环）。ST 子集不支持递归；请改为迭代（FOR / WHILE）。`, pos);
      const type = typeOfStType(fn.returnType ?? 'BOOL');
      return constOf(type, isBool(type) ? false : 0);
    }
    if (fn.bodyKind !== 'st') {
      this.error('E7010', `函数「${fn.name}」的体不是 ST，无法内联调用。请把函数 POU 切换为 ST 体。`, pos);
      return constOf(TYPE_BOOL, false);
    }
    const parsed = parseSt(fn.stCode ?? '');
    if (!parsed.program) {
      this.error('E7010', `函数「${fn.name}」的 ST 体有语法错误，无法内联。`, pos);
      return constOf(TYPE_BOOL, false);
    }
    const returnType = typeOfStType(fn.returnType ?? 'BOOL');
    const returnOperand = this.newTemp();
    const returnLabel = this.newLabel();
    const previousBindings = this.bindings;
    const previousLocals = this.inlineLocals;
    const previousFrame = this.inlineFrame;
    const previousReturnType = this.inlineReturnType;
    const previousLoops = this.loops;

    // 局部视图：函数变量全部映射到临时槽（无状态，每次调用初始化）
    const localMap = new Map<string, StBinding>();
    const previouslyBound = new Set<string>();
    for (const [key, value] of previousBindings) {
      if (value.kind === 'instance') {
        localMap.set(key, value);
        previouslyBound.add(key);
      }
    }
    for (const variable of fn.variables) {
      const upper = upperName(variable.name);
      if (!upper) continue;
      const type = upperName(variable.type);
      if (isBuiltinFbType(type) || this.userFbs.has(type)) {
        this.error('E7013', `函数「${fn.name}」声明了功能块实例「${variable.name} : ${variable.type}」。FUNCTION 必须无状态；请把定时器 / 计数器移到 FUNCTION_BLOCK 里。`, pos);
        continue;
      }
      const binding: StBinding = {
        name: variable.name,
        upper,
        section: variable.section,
        type,
        kind: 'temp',
        fieldOffset: 0,
        tempSlot: this.tempTop,
      };
      this.tempTop += 1;
      localMap.set(upper, binding);
      previouslyBound.add(upper);
    }
    // 参数临时槽已分配；现在初始化
    const params = fn.variables.filter((variable) => variable.section === 'VAR_INPUT');
    const argValues = new Map<string, { operand: Operand; type: TypeRef }>();
    let positional = 0;
    for (const arg of args) {
      if (arg.name) {
        const param = params.find((variable) => upperName(variable.name) === upperName(arg.name!));
        if (param) argValues.set(upperName(param.name), this.lowerExpr(arg.value, typeOfStType(param.type)));
      } else {
        const param = params[positional];
        if (param) argValues.set(upperName(param.name), this.lowerExpr(arg.value, typeOfStType(param.type)));
        positional += 1;
      }
    }

    this.bindings = localMap;
    this.inlineLocals = new Set([...previouslyBound]);
    this.inlineFrame = { functionName: fn.name, returnOperand, returnLabel };
    this.inlineReturnType = returnType;
    this.inlineStack.push(fnName);
    try {
      // 返回值初值 0 / FALSE
      this.push({
        op: OP.MOV,
        dst: returnOperand,
        a: constOf(returnType, isBool(returnType) ? false : 0),
        type: returnType,
        loc: this.loc(pos),
        comment: `ST 函数 ${fn.name} 返回值初始化`,
      });
      for (const variable of fn.variables) {
        const upper = upperName(variable.name);
        const binding = localMap.get(upper);
        if (!binding) continue;
        const type = typeOfStBinding(binding);
        const arg = argValues.get(upper);
        if (arg) {
          const coerced = this.coerce(arg.operand, arg.type, type, pos);
          this.push({
            op: OP.MOV,
            dst: this.localOperand(binding),
            a: coerced,
            type,
            loc: this.loc(pos),
            comment: `ST 函数参数 ${variable.name}`,
          });
        } else if (variable.section !== 'VAR_INPUT') {
          const initial = variable.initial;
          this.push({
            op: OP.MOV,
            dst: this.localOperand(binding),
            a: constOf(type, typeof initial === 'boolean' ? initial : Number(initial ?? 0)),
            type,
            loc: this.loc(pos),
            comment: `ST 函数局部 ${variable.name} 初始化`,
          });
        }
      }
      // 函数体的 RETURN 只跳到本函数的返回标签
      this.lowerBlock(parsed.program.statements);
      this.markLabel(returnLabel);
    } finally {
      this.inlineStack.pop();
      this.inlineFrame = previousFrame;
      this.inlineReturnType = previousReturnType;
      this.bindings = previousBindings;
      this.inlineLocals = previousLocals;
      this.loops = previousLoops;
    }
    return returnOperand;
  }

  private isTimer(fbType: string): boolean {
    return ['TON', 'TOF', 'TP', 'TONR'].includes(upperName(fbType));
  }

  private isCounter(fbType: string): boolean {
    return ['CTU', 'CTD', 'CTUD'].includes(upperName(fbType));
  }

  private pinTypeOf(fbType: string, pinName: string): TypeRef {
    const pin = this.pins.get(upperName(fbType))?.find((item) => upperName(item.name) === pinName);
    return typeOfStType(pin?.type ?? 'DINT');
  }

  private pinOffsetOf(fbType: string, pinName: string): number | null {
    const fb = this.userFbs.get(upperName(fbType));
    if (!fb) return null;
    const scope = this.env.scopes.get(fb.id);
    if (!scope) return null;
    const binding = scope.order.find((item) => item.upper === pinName);
    return binding?.fieldOffset ?? null;
  }

  private fbTypeOfAddress(canonical: string, area: string): string {
    const variable = this.env.variableByAddress.get(canonical);
    const declared = upperName(variable?.type ?? '');
    if (declared === 'TIMER') return 'TON';
    if (declared === 'COUNTER') return 'CTU';
    if (declared === 'PID') return 'PID';
    if (isBuiltinFbType(declared)) return declared;
    if (area === 'T') return 'TON';
    if (area === 'C') return 'CTU';
    return 'TON';
  }
}

/** 降低一个 ST POU 体为一个 IR 块（块内控制流用标签表达） */
export function lowerStPou(env: StLowerEnv): StLowerResult {
  return new StLowerer(env).run();
}

/** 编译前工具：项目内 ST POU 列表 */
export function stPous(project: LadderProject): Pou[] {
  return getPous(project).filter((pou) => pou.bodyKind === 'st');
}
