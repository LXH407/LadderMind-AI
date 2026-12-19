/**
 * ST 语义 / 类型检查（编译流水线 ②③ 的 ST 分支）。
 *
 * 与 LD 的 typecheck 共用同一套诊断码：
 * - E6018 未声明变量 / 地址；E6014 引脚类型；E6009/E6010 实例；
 * - E3010 / E3014 写只读区；
 * 新增 ST 专属码（E7xxx）见 docs/compiler-and-instruction-set.md 附录 A.2。
 *
 * 这里只做"能不能编译"的判断并登记地址引用（供分配器建符号表）；
 * 真正的 IR 发射在 `lower.ts`，两者解析同一份源码但职责分开，避免分配前拿不到槽位。
 */
import type { LadderProject, Pou } from '../types';
import { WORD_AREA_RANGES, isWritableWordArea, parseAddress, parseWordOperand } from '../utils/address';
import { resolveAddress } from '../ir/addressSpace';
import type { CompileError, Severity, TypeRef } from '../ir/types';
import { TYPE_BOOL, TYPE_TIME } from '../ir/types';
import { isBuiltinFbType } from '../fblib';import { getPous } from '../project/pous';
import type { ReferencedAddress, WordReference } from '../compiler/typecheck';
import type { NamePath, StAccess, StDesignator, StExpr, StPos, StProgram, StStmt } from './ast';
import { parseSt } from './parser';
import {
  MAX_LOOP_ITERATIONS,
  buildPinTable,
  collectBindings,
  functionTable,
  globalVariableAddress,
  isBool,
  isNumeric,
  isTime,
  isWritableLocal,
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
import type { PouScope } from '../compiler/pouScope';
import {
  buildDataTypeTable,
  elementaryInfo,
  resolveDesignator,
  type Designator,
  type DesignatorAccess,
  type ResolvedDesignator,
} from '../compiler/dataTypes';

export interface StAnalysisResult {
  errors: CompileError[];
  referenced: Map<string, ReferencedAddress>;
  wordReferences: Map<string, WordReference>;
}

interface PathInfo {
  kind:
    | 'local'
    | 'temp'
    | 'instance'
    | 'instance-pin'
    | 'global-bit'
    | 'global-word'
    | 'global-instance'
    | 'function';
  type: TypeRef;
  writable: boolean;
  /** 写只读区时的诊断码与说明 */
  readOnlyCode?: string;
  readOnlyMessage?: string;
  binding?: StBinding;
  canonical?: string;
  /** 位区：I/Q/M；字区：IW/QW/MW */
  area?: string;
  /** 全局实例 / 实例成员的 FB 类型 */
  fbType?: string;
  /** 计数器成员 C0.Q / C0.CV */
  member?: 'Q' | 'CV';
  /** 函数 POU */
  functionPou?: Pou;
  /** 数组 / UDT 设计ator 解析结果（lowering 复用） */
  designator?: ResolvedDesignator;
  /** 设计ator 的原始访问链（含运行期下标表达式） */
  accesses?: StAccess[];
  /** 全局数组常量下标：相对基址的元素偏移（位 / 字） */
  elementIndex?: number;
  /** 全局数组元素步长（位 / 字） */
  elementStride?: number;
}

interface ExprInfo {
  type: TypeRef;
  /** 顶层是 CONV(...) 显式转换 */
  explicitConv: boolean;
  /** 字面量常数（FOR 边界 / CASE 标签用） */
  constValue?: number;
}

const INT_RANGE = { min: -32768, max: 32767 };
const DINT_RANGE = { min: -2147483648, max: 2147483647 };

class StAnalyzer {
  private project: LadderProject;
  private pou: Pou;
  private bindings: Map<string, StBinding>;
  private pins: Map<string, StPin[]>;
  private functions: Map<string, Pou>;
  private userFbs: Map<string, Pou>;
  private variableByAddress: Map<string, { type?: string }>;
  errors: CompileError[] = [];
  referenced = new Map<string, ReferencedAddress>();
  wordReferences = new Map<string, WordReference>();
  private loopDepth = 0;
  private returnAssigned = false;
  private returnValue = false;
  private whileWarned = false;
  private types: ReturnType<typeof buildDataTypeTable>['types'];

  constructor(project: LadderProject, pou: Pou, scope: PouScope | null, variableByAddress: Map<string, { type?: string }>) {
    this.project = project;
    this.pou = pou;
    this.bindings = collectBindings(pou, scope);
    this.pins = buildPinTable(project);
    this.functions = functionTable(project);
    this.userFbs = userFbTable(project);
    this.variableByAddress = variableByAddress;
    this.types = buildDataTypeTable(project).types;
  }

  private issue(code: string, severity: Severity, message: string, pos: StPos): void {
    this.errors.push({
      code,
      severity,
      message,
      pouId: this.pou.id,
      pouName: this.pou.name,
      line: pos.line,
      column: pos.column,
      statementId: `st:${pos.line}:${pos.column}`,
    });
  }

  private error(code: string, message: string, pos: StPos): void {
    this.issue(code, 'error', message, pos);
  }

  private warn(code: string, message: string, pos: StPos): void {
    this.issue(code, 'warning', message, pos);
  }

  run(program: StProgram): StAnalysisResult {
    if (this.pou.kind === 'FUNCTION') {
      for (const variable of this.pou.variables) {
        const type = upperName(variable.type);
        if (isBuiltinFbType(type) || this.userFbs.has(type)) {
          this.error(
            'E7013',
            `函数「${this.pou.name}」声明了功能块实例「${variable.name} : ${variable.type}」。FUNCTION 必须无状态；请把定时器 / 计数器 / FB 实例移到 FUNCTION_BLOCK。`,
            program.range.start,
          );
        } else if (variable.array || this.types.has(type)) {
          this.error(
            'E7013',
            `函数「${this.pou.name}」声明了数组 / UDT 变量「${variable.name} : ${variable.type}」。FUNCTION 没有实例区；请把数组 / UDT 移到 PROGRAM 或 FUNCTION_BLOCK 的变量表。`,
            program.range.start,
          );
        }
      }
    }
    this.checkBlock(program.statements);
    if (this.pou.kind === 'FUNCTION' && !this.returnAssigned) {
      this.error(
        'E7009',
        `函数 ${this.pou.name} 没有给返回值赋值。期望在函数体里写「${this.pou.name} := <表达式>;」或「RETURN <表达式>;」；请补上返回值。`,
        program.range.start,
      );
    }
    if (this.pou.kind === 'FUNCTION' && this.returnValue) {
      // RETURN <expr> 已被接受；无额外动作，保留分支便于后续扩展
    }
    return { errors: this.errors, referenced: this.referenced, wordReferences: this.wordReferences };
  }

  private checkBlock(statements: StStmt[]): void {
    for (const stmt of statements) this.checkStatement(stmt);
  }

  private checkStatement(stmt: StStmt): void {
    switch (stmt.kind) {
      case 'assign':
        this.checkAssign(stmt.target, stmt.value, stmt.range.start);
        return;
      case 'call':
        this.checkCallStatement(stmt.callee, stmt.args, stmt.range.start);
        return;
      case 'if':
        for (const branch of stmt.branches) {
          const info = this.infer(branch.cond);
          if (!isBool(info.type)) {
            this.error('E7005', `IF 条件必须是 BOOL，实际是 ${typeIdOf(info.type)}。请改用比较表达式（如 X0 AND NOT X1）或 BOOL 变量。`, branch.cond.range.start);
          }
          this.checkBlock(branch.body);
        }
        if (stmt.elseBody) this.checkBlock(stmt.elseBody);
        return;
      case 'case':
        this.checkCase(stmt);
        return;
      case 'for':
        this.checkFor(stmt);
        return;
      case 'while': {
        const info = this.infer(stmt.cond);
        if (!isBool(info.type)) {
          this.error('E7005', `WHILE 条件必须是 BOOL，实际是 ${typeIdOf(info.type)}。请改用比较表达式。`, stmt.cond.range.start);
        }
        if (!this.whileWarned) {
          this.whileWarned = true;
          this.warn(
            'W7002',
            `WHILE 循环带运行期上限 ${MAX_LOOP_ITERATIONS} 次：超限会触发一次 R1001 运行诊断并强制退出，避免浏览器挂死。请尽量使用有界 FOR。`,
            stmt.range.start,
          );
        }
        this.loopDepth += 1;
        this.checkBlock(stmt.body);
        this.loopDepth -= 1;
        return;
      }
      case 'return': {
        if (this.pou.kind !== 'FUNCTION') {
          this.error('E7008', 'RETURN 只能用于 FUNCTION。PROGRAM / FUNCTION_BLOCK 的体执行到末尾会自动返回；请删除 RETURN。', stmt.range.start);
          if (stmt.value) this.infer(stmt.value);
          return;
        }
        this.returnAssigned = true;
        if (stmt.value) {
          this.returnValue = true;
          const value = this.infer(stmt.value);
          this.checkAssignable(typeOfStType(this.pou.returnType ?? 'BOOL'), value.type, stmt.value.range.start, '函数返回值');
        }
        return;
      }
      case 'exit':
        if (this.loopDepth === 0) {
          this.error('E7008', 'EXIT 只能写在 FOR / WHILE 循环体内。当前位置没有可退出的循环。', stmt.range.start);
        }
        return;
      case 'empty':
        return;
      default:
        return;
    }
  }

  private checkCase(stmt: Extract<StStmt, { kind: 'case' }>): void {
    const selector = this.infer(stmt.selector);
    const id = typeIdOf(selector.type);
    if (!(id === 'INT' || id === 'DINT' || id === 'WORD')) {
      this.error('E7005', `CASE 选择器必须是整数类型（INT / DINT / WORD），实际是 ${id}。请改用整数变量或把 REAL 用 CONV 转成 INT。`, stmt.selector.range.start);
    }
    const seen = new Set<number>();
    for (const clause of stmt.clauses) {
      for (const label of clause.labels) {
        if (label.from > label.to) {
          this.error('E7005', `CASE 范围标签 ${label.from}..${label.to} 的起点大于终点。请改成从小到大，例如 1..3。`, label.range.start);
        }
        if (label.from === label.to) {
          if (seen.has(label.from)) {
            this.warn('W7003', `CASE 标签 ${label.from} 重复出现；后一个分支不会被执行。请删除重复标签。`, label.range.start);
          }
          seen.add(label.from);
        }
      }
      this.checkBlock(clause.body);
    }
    if (stmt.elseBody) this.checkBlock(stmt.elseBody);
  }

  private checkFor(stmt: Extract<StStmt, { kind: 'for' }>): void {
    const info = this.resolvePath(stmt.variable, stmt.range.start);
    if (!info) return;
    if (!info.writable) {
      this.error(info.readOnlyCode ?? 'E7004', info.readOnlyMessage ?? `FOR 循环变量「${stmt.variable.join('.')}」不可写。请改用 VAR 区整数变量。`, stmt.range.start);
    }
    if (!(isNumeric(info.type) && typeIdOf(info.type) !== 'REAL')) {
      this.error('E7005', `FOR 循环变量「${stmt.variable.join('.')}」必须是整数类型（INT / DINT / WORD），实际是 ${typeIdOf(info.type)}。`, stmt.range.start);
    }
    const from = this.constInt(stmt.from);
    const to = this.constInt(stmt.to);
    const by = stmt.by ? this.constInt(stmt.by) : 1;
    this.infer(stmt.from);
    this.infer(stmt.to);
    if (stmt.by) this.infer(stmt.by);
    if (from === null || to === null || by === null) {
      this.error(
        'E7007',
        'FOR 的初值 / 终值 / 步长必须是编译期整数常量（例如 FOR i := 0 TO 9 DO）。这是 v1 ST 子集的边界，保证循环次数可静态限制；请把变量边界改用 WHILE。',
        stmt.range.start,
      );
      return;
    }
    if (by === 0) {
      this.error('E7007', 'FOR 的 BY 步长不能为 0，否则循环不会推进。请改成 1 或 -1。', stmt.by?.range.start ?? stmt.range.start);
      return;
    }
    const count = by > 0 ? Math.floor((to - from) / by) + 1 : Math.floor((from - to) / -by) + 1;
    const iterations = Number.isFinite(count) ? Math.max(0, count) : Number.POSITIVE_INFINITY;
    if (iterations > MAX_LOOP_ITERATIONS) {
      this.error(
        'E7006',
        `FOR 循环将执行 ${iterations} 次，超过编译期上限 ${MAX_LOOP_ITERATIONS}。请缩小范围或拆成多次扫描；本子集不允许无界循环。`,
        stmt.range.start,
      );
    }
    this.loopDepth += 1;
    this.checkBlock(stmt.body);
    this.loopDepth -= 1;
  }

  private checkAssign(target: StDesignator, value: StExpr, pos: StPos): void {
    const info = this.resolvePath(target.path, pos, target.accesses);
    if (!info) return;
    if (info.kind === 'instance' || info.kind === 'instance-pin') {
      this.error('E7004', `赋值目标「${this.pathText(target)}」是功能块实例或引脚。ST 子集只允许在调用语句里绑定引脚（如 MyTimer(IN := X);），不能直接赋值。`, pos);
      return;
    }
    if (info.kind === 'function') {
      if (this.pou.kind === 'FUNCTION' && info.functionPou?.id === this.pou.id) {
        // 函数名赋值 = 写返回值
        this.returnAssigned = true;
        const result = this.infer(value);
        this.checkAssignable(info.type, result.type, value.range.start, '函数返回值');
        return;
      }
      this.error('E7004', `不能给函数「${this.pathText(target)}」赋值。函数返回值请在函数体内部赋值（${this.pathText(target)} := ...;）。`, pos);
      return;
    }
    if (!info.writable) {
      this.error(info.readOnlyCode ?? 'E7004', info.readOnlyMessage ?? `赋值目标「${this.pathText(target)}」不可写。`, pos);
      this.infer(value);
      return;
    }
    const result = this.infer(value);
    this.checkAssignable(info.type, result.type, value.range.start, `赋值目标「${this.pathText(target)}」`, result.explicitConv);
    this.noteTargetAccess(info, target.path, pos);
  }

  private pathText(path: { path: NamePath; accesses: StAccess[] }): string {
    let text = path.path.join('.');
    for (const access of path.accesses) {
      text += access.kind === 'member' ? `.${access.name}` : `[${access.index.kind === 'literal' ? String(access.index.value) : '…'}]`;
    }
    return text;
  }

  /** 赋值兼容性：数值提升给 W7001；收窄 / BOOL / TIME 混用给 E7005；显式 CONV 放行 */
  private checkAssignable(target: TypeRef, source: TypeRef, pos: StPos, role: string, explicitConv = false): void {
    if (sameType(target, source)) return;
    if (isBool(target) !== isBool(source) || isTime(target) !== isTime(source)) {
      this.error(
        'E7005',
        `${role}类型不兼容：目标 ${typeIdOf(target)}，表达式 ${typeIdOf(source)}。BOOL / TIME / 数值三类之间必须显式 CONV；请修正类型或使用 CONV(...)。`,
        pos,
      );
      return;
    }
    if (!isNumeric(target) || !isNumeric(source)) {
      this.error('E7005', `${role}类型不兼容：目标 ${typeIdOf(target)}，表达式 ${typeIdOf(source)}。请修正变量声明或表达式。`, pos);
      return;
    }
    if (explicitConv) return;
    const t = typeIdOf(target);
    const s = typeIdOf(source);
    const safePromotion =
      (t === 'REAL' && (s === 'INT' || s === 'DINT' || s === 'WORD')) ||
      (t === 'DINT' && s === 'INT') ||
      (t === 'DINT' && s === 'WORD') ||
      (t === 'INT' && s === 'WORD') ||
      (t === 'WORD' && (s === 'INT' || s === 'DINT'));
    if (safePromotion) {
      this.warn('W7001', `${role}发生隐式数值提升：${s} → ${t}。结果按 ${t} 计算；如需消除告警，请显式写 CONV(...)。`, pos);
      return;
    }
    this.error(
      'E7005',
      `${role}类型不兼容：目标 ${t}，表达式 ${s}。收窄 / 可能溢出的转换必须显式写 CONV(...)；请修正类型或补转换。`,
      pos,
    );
  }

  private checkPinAssignable(pin: StPin, source: TypeRef, pos: StPos, role: string, explicitConv = false): void {
    const pinType = typeOfStType(pin.type);
    if (pin.type === 'TIME') {
      if (isTime(source) || (isNumeric(source) && !explicitConv)) {
        if (!isTime(source)) {
          this.warn('W7001', `${role} 的 TIME 引脚绑定了数值 ${typeIdOf(source)}，运行期按毫秒处理；建议改用 T#2s 形式。`, pos);
        }
        return;
      }
      this.error('E6014', `${role} 的 TIME 引脚需要 TIME（如 T#2s），实际是 ${typeIdOf(source)}。请修正绑定。`, pos);
      return;
    }
    if (pin.type === 'BOOL') {
      if (!isBool(source)) this.error('E6014', `${role} 的 BOOL 引脚需要 BOOL 表达式，实际是 ${typeIdOf(source)}。请修正绑定。`, pos);
      return;
    }
    if (isBool(source) || isTime(source)) {
      this.error('E6014', `${role} 的数值引脚需要 ${pin.type}，实际是 ${typeIdOf(source)}。请修正绑定。`, pos);
      return;
    }
    if (!isNumeric(pinType) || !isNumeric(source)) {
      this.error('E6014', `${role} 引脚类型不匹配：需要 ${pin.type}，实际是 ${typeIdOf(source)}。`, pos);
    }
  }

  private noteTargetAccess(info: PathInfo, target: NamePath, pos: StPos): void {
    if (info.kind === 'global-word' && info.canonical) {
      const parsed = parseWordOperand(info.canonical);
      if (parsed?.kind === 'word' && parsed.area && parsed.index !== undefined) {
        const existing = this.wordReferences.get(info.canonical);
        if (existing) existing.access = 'write';
        else
          this.wordReferences.set(info.canonical, {
            area: parsed.area,
            index: parsed.index,
            elementIds: [`st:${pos.line}:${pos.column}`],
            access: 'write',
          });
      }
    }
    if (info.kind === 'global-bit' && info.canonical) {
      this.noteReferenced(info.canonical);
    }
    void target;
  }

  /* ---------------- 表达式 ---------------- */

  private infer(expr: StExpr): ExprInfo {
    switch (expr.kind) {
      case 'literal':
        if (expr.literal === 'BOOL') return { type: TYPE_BOOL, explicitConv: false, constValue: expr.value ? 1 : 0 };
        if (expr.literal === 'TIME') return { type: TYPE_TIME, explicitConv: false, constValue: typeof expr.value === 'number' ? expr.value : 0 };
        if (expr.literal === 'REAL') return { type: { kind: 'elementary', id: 'REAL' }, explicitConv: false };
        {
          const value = typeof expr.value === 'number' ? expr.value : 0;
          const type: TypeRef =
            value < INT_RANGE.min || value > INT_RANGE.max ? { kind: 'elementary', id: 'DINT' } : { kind: 'elementary', id: 'INT' };
          return { type, explicitConv: false, constValue: value };
        }
      case 'path': {
        const info = this.resolvePath(expr.path, expr.range.start);
        if (!info) return { type: TYPE_BOOL, explicitConv: false };
        if (info.kind === 'function') {
          this.error('E7004', `函数「${expr.path.join('.')}」必须带参数调用，例如「${expr.path.join('.')}(...)」；不能当作变量读取。`, expr.range.start);
          return { type: info.type, explicitConv: false };
        }
        if (info.kind === 'instance-pin') {
          // resolvePath 已登记全局地址引用（若有）
        }
        return { type: info.type, explicitConv: false };
      }
      case 'ref': {
        const info = this.resolvePath(expr.path, expr.range.start, expr.accesses);
        if (!info) return { type: TYPE_BOOL, explicitConv: false };
        if (info.kind === 'function' || info.kind === 'instance') {
          this.error('E7004', `「${this.pathText(expr)}」不能作为值读取。请改用变量、数组元素或 UDT 字段。`, expr.range.start);
          return { type: TYPE_BOOL, explicitConv: false };
        }
        return { type: info.type, explicitConv: false };
      }
      case 'unary': {
        const operand = this.infer(expr.operand);
        if (expr.op === 'NOT') {
          if (!isBool(operand.type)) {
            this.error('E7005', `NOT 需要 BOOL 操作数，实际是 ${typeIdOf(operand.type)}。请改用数值比较或把变量声明为 BOOL。`, expr.range.start);
          }
          return { type: TYPE_BOOL, explicitConv: false };
        }
        if (!isNumeric(operand.type)) {
          this.error('E7005', `一元 ${expr.op} 需要数值操作数，实际是 ${typeIdOf(operand.type)}。`, expr.range.start);
          return { type: operand.type, explicitConv: false };
        }
        if (expr.op === '-' && operand.constValue !== undefined) {
          return { ...operand, constValue: -operand.constValue };
        }
        return operand;
      }
      case 'binary':
        return this.inferBinary(expr);
      case 'call':
        return this.inferCall(expr);
      default:
        return { type: TYPE_BOOL, explicitConv: false };
    }
  }

  private inferBinary(expr: Extract<StExpr, { kind: 'binary' }>): ExprInfo {
    const left = this.infer(expr.left);
    const right = this.infer(expr.right);
    const op = expr.op;
    if (op === 'AND' || op === 'OR' || op === 'XOR') {
      if (!isBool(left.type) || !isBool(right.type)) {
        this.error('E7005', `${op} 两侧都必须是 BOOL，实际为 ${typeIdOf(left.type)} 与 ${typeIdOf(right.type)}。请改用比较表达式。`, expr.range.start);
      }
      const constValue =
        op === 'AND' && left.constValue !== undefined && right.constValue !== undefined
          ? left.constValue && right.constValue
            ? 1
            : 0
          : op === 'OR' && left.constValue !== undefined && right.constValue !== undefined
            ? left.constValue || right.constValue
              ? 1
              : 0
            : undefined;
      return { type: TYPE_BOOL, explicitConv: false, constValue };
    }
    if (op === '=' || op === '<>' || op === '<' || op === '>' || op === '<=' || op === '>=') {
      const lf = isBool(left.type) ? 'bool' : isTime(left.type) ? 'time' : isNumeric(left.type) ? 'num' : 'other';
      const rf = isBool(right.type) ? 'bool' : isTime(right.type) ? 'time' : isNumeric(right.type) ? 'num' : 'other';
      if (lf !== rf || lf === 'other') {
        this.error(
          'E7005',
          `比较 ${op} 两侧类型不兼容：${typeIdOf(left.type)} 与 ${typeIdOf(right.type)}。BOOL / TIME / 数值之间请显式 CONV 后再比较。`,
          expr.range.start,
        );
      } else if (lf === 'num' && typeIdOf(left.type) !== typeIdOf(right.type)) {
        this.warn('W7001', `比较两侧数值类型不同（${typeIdOf(left.type)} 与 ${typeIdOf(right.type)}），运行期按较大类型提升；建议统一类型。`, expr.range.start);
      }
      return { type: TYPE_BOOL, explicitConv: false };
    }
    if (op === '**') {
      this.error('E7003', 'ST 子集暂不支持幂运算「**」。请改成连续乘法（如 x * x）或使用 WHILE 计算。', expr.range.start);
      return { type: left.type, explicitConv: false };
    }
    if (op === 'MOD' && (!isNumeric(left.type) || !isNumeric(right.type) || typeIdOf(left.type) === 'REAL' || typeIdOf(right.type) === 'REAL')) {
      this.error('E7005', 'MOD 只接受整数操作数（INT / DINT / WORD）。REAL 请先 CONV 成整数。', expr.range.start);
      return { type: left.type, explicitConv: false };
    }
    if (!isNumeric(left.type) || !isNumeric(right.type)) {
      this.error('E7005', `算术运算 ${op} 需要数值操作数，实际为 ${typeIdOf(left.type)} 与 ${typeIdOf(right.type)}。`, expr.range.start);
      return { type: promoteNumeric(left.type, right.type), explicitConv: false };
    }
    const type = promoteNumeric(left.type, right.type);
    let constValue: number | undefined;
    if (left.constValue !== undefined && right.constValue !== undefined) {
      if (op === '+') constValue = left.constValue + right.constValue;
      else if (op === '-') constValue = left.constValue - right.constValue;
      else if (op === '*') constValue = left.constValue * right.constValue;
      else if (op === '/') constValue = right.constValue === 0 ? undefined : Math.trunc(left.constValue / right.constValue);
      else if (op === 'MOD') constValue = right.constValue === 0 ? undefined : left.constValue % right.constValue;
      if (constValue !== undefined && !Number.isFinite(constValue)) constValue = undefined;
    }
    if (constValue !== undefined) {
      const id = typeIdOf(type);
      if (id === 'INT' && (constValue < INT_RANGE.min || constValue > INT_RANGE.max)) {
        this.warn('W7004', `常量表达式结果 ${constValue} 超出 INT 范围，运行期会按 INT 钳制；请改用 DINT 变量或缩小常数。`, expr.range.start);
      }
      if (id === 'DINT' && (constValue < DINT_RANGE.min || constValue > DINT_RANGE.max)) {
        this.warn('W7004', `常量表达式结果 ${constValue} 超出 DINT 范围，运行期会钳制；请缩小常数。`, expr.range.start);
      }
    }
    return { type, explicitConv: false, constValue };
  }

  private inferCall(expr: Extract<StExpr, { kind: 'call' }>): ExprInfo {
    const name = expr.callee.join('.');
    const upper = upperName(name);
    const last = upperName(expr.callee[expr.callee.length - 1]);
    if (last === 'CONV' && expr.callee.length === 1) {
      if (expr.args.length !== 1) {
        this.error('E7004', `CONV 需要且只需要 1 个参数，实际 ${expr.args.length} 个。请写成 CONV(表达式)。`, expr.range.start);
      }
      const arg = expr.args[0] ? this.infer(expr.args[0].value) : { type: TYPE_BOOL, explicitConv: false };
      return { type: arg.type, explicitConv: true };
    }
    const fn = this.functions.get(upper) ?? (expr.callee.length > 1 ? this.functions.get(last) : undefined);
    if (fn) {
      this.checkFunctionCall(fn, expr.args, expr.range.start, name);
      return { type: typeOfStType(fn.returnType ?? 'BOOL'), explicitConv: false };
    }
    if (this.bindings.has(upper)) {
      this.error('E7004', `功能块实例「${name}」的调用是语句，不能写在表达式里。请单独一行写「${name}(...);」，再用实例引脚（如 ${name}.Q）取值。`, expr.range.start);
      for (const arg of expr.args) this.infer(arg.value);
      return { type: TYPE_BOOL, explicitConv: false };
    }
    if (isBuiltinFbType(upper) || this.userFbs.has(upper)) {
      this.error('E7004', `功能块类型「${name}」不能当函数取值。请声明实例后调用，例如「MyTimer : ${name}; MyTimer(...);」。`, expr.range.start);
      for (const arg of expr.args) this.infer(arg.value);
      return { type: TYPE_BOOL, explicitConv: false };
    }
    this.error('E6018', `函数「${name}」未定义。期望已创建的 FUNCTION POU；请先创建函数或修正名称。`, expr.range.start);
    for (const arg of expr.args) this.infer(arg.value);
    return { type: TYPE_BOOL, explicitConv: false };
  }

  /* ---------------- 调用 ---------------- */

  private checkCallStatement(callee: NamePath, args: Extract<StStmt, { kind: 'call' }>['args'], pos: StPos): void {
    const upper = upperName(callee.join('.'));
    const last = upperName(callee[callee.length - 1]);
    const functionPou = this.functions.get(upper) ?? (callee.length > 1 ? this.functions.get(last) : undefined);
    const instance = callee.length === 1 ? this.bindings.get(upper) : undefined;
    const global = callee.length === 1 ? resolveAddress(callee[0]) : resolveAddress(callee.join('.'));
    const typeName = upper;

    if (functionPou) {
      this.checkFunctionCall(functionPou, args, pos, callee.join('.'));
      return;
    }
    if (instance && instance.kind === 'instance') {
      this.checkInstanceCall(instance.fbType ?? instance.type, args, pos, instance.name, false);
      return;
    }
    if (instance) {
      this.error('E7004', `「${callee.join('.')}」是 ${instance.type} 变量，不是功能块实例，不能调用。期望 FB 实例（如 MyTimer : TON）。`, pos);
      return;
    }
    if (global && global.ref.width === 'INSTANCE') {
      const fbType = this.instanceTypeOfAddress(global.canonical, global.variableArea);
      this.noteReferenced(global.canonical);
      this.checkInstanceCall(fbType, args, pos, global.canonical, false);
      return;
    }
    if (isBuiltinFbType(typeName) || this.userFbs.has(typeName)) {
      // 调用形式：TON(MyTimer, IN := ..., PT := ...)
      const first = args[0];
      if (!first || first.name) {
        this.error('E7006', `按类型调用 ${typeName} 时，第一个参数必须是实例名（例如「${typeName}(MyTimer, IN := X);」）。请补实例或改用「MyTimer(IN := X);」。`, pos);
        return;
      }
      if (first.value.kind !== 'path' || first.value.path.length !== 1) {
        this.error('E7006', `按类型调用 ${typeName} 的第一个参数必须是实例名，不能是表达式。`, first.range.start);
        return;
      }
      const target = this.bindings.get(upperName(first.value.path[0]));
      const address = target ? null : resolveAddress(first.value.path[0]);
      if (target) {
        if (target.kind !== 'instance') {
          this.error('E6014', `「${first.value.path[0]}」不是功能块实例，不能作为 ${typeName} 的调用目标。`, first.range.start);
          return;
        }
        const declared = upperName(target.fbType ?? target.type);
        if (!this.compatibleFbType(typeName, declared)) {
          this.error('E6010', `实例「${target.name}」声明为 ${declared}，但调用写的是 ${typeName}。期望两者一致；请修正。`, first.range.start);
          return;
        }
        this.checkInstanceCall(declared, args.slice(1), pos, target.name, false);
        return;
      }
      if (address && address.ref.width === 'INSTANCE') {
        const declared = this.instanceTypeOfAddress(address.canonical, address.variableArea);
        if (!this.compatibleFbType(typeName, declared)) {
          this.error('E6010', `实例「${address.canonical}」按 ${declared} 使用，但调用写的是 ${typeName}。请修正。`, first.range.start);
          return;
        }
        this.noteReferenced(address.canonical);
        this.checkInstanceCall(declared, args.slice(1), pos, address.canonical, false);
        return;
      }
      this.error('E6009', `${typeName} 的调用实例「${first.value.path[0]}」未在 ${this.pou.name} 的局部变量表声明。期望「${first.value.path[0]} : ${typeName};」。`, first.range.start);
      return;
    }
    this.error(
      'E6016',
      `调用目标「${callee.join('.')}」未定义。期望 FUNCTION、已声明的 FB 实例，或内建 FB 类型（TON/TOF/TP/TONR/CTU/CTD/CTUD/PID）。请先声明。`,
      pos,
    );
  }

  private compatibleFbType(callType: string, declaredType: string): boolean {
    if (callType === declaredType) return true;
    const timer = ['TON', 'TOF', 'TP', 'TONR'];
    if (timer.includes(callType) && timer.includes(declaredType)) return true;
    if (callType === 'TIMER' && timer.includes(declaredType)) return true;
    if (declaredType === 'TIMER' && timer.includes(callType)) return true;
    const counter = ['CTU', 'CTD', 'CTUD'];
    if (counter.includes(callType) && counter.includes(declaredType)) return true;
    return false;
  }

  private instanceTypeOfAddress(canonical: string, area: string): string {
    const variable = this.variableByAddress.get(canonical);
    const declared = upperName(variable?.type ?? '');
    if (declared === 'TIMER') return 'TON';
    if (declared === 'COUNTER') return 'CTU';
    if (declared === 'PID') return 'PID';
    if (isBuiltinFbType(declared)) return declared;
    if (area === 'T') return 'TON';
    if (area === 'C') return 'CTU';
    if (area === 'PID') return 'PID';
    return 'TON';
  }

  private checkInstanceCall(fbType: string, args: Extract<StStmt, { kind: 'call' }>['args'], pos: StPos, instanceName: string, byType: boolean): void {
    const pins = this.pins.get(upperName(fbType));
    if (!pins) {
      this.error('E6016', `调用目标类型「${fbType}」未定义。期望内建 FB 或已定义的 FUNCTION_BLOCK。`, pos);
      return;
    }
    const byName = new Map(pins.map((pin) => [upperName(pin.name), pin]));
    const bound = new Set<string>();
    for (const arg of args) {
      if (!arg.name) {
        this.error('E7006', `实例调用「${instanceName}」必须使用命名引脚（如 IN := X0）。位置参数只用于「${fbType}(实例, ...)」形式。`, arg.range.start);
        this.infer(arg.value);
        continue;
      }
      const key = upperName(arg.name);
      const pin = byName.get(key);
      if (!pin) {
        this.error('E6016', `实例「${instanceName}」没有引脚「${arg.name}」。可用引脚：${pins.map((item) => item.name).join(' / ')}。`, arg.range.start);
        this.infer(arg.value);
        continue;
      }
      if (bound.has(key)) {
        this.error('E6016', `引脚「${arg.name}」在本次调用里重复绑定。请删除重复参数。`, arg.range.start);
      }
      bound.add(key);
      if (pin.direction === 'IN') {
        const info = this.infer(arg.value);
        this.checkPinAssignable(pin, info.type, arg.range.start, `${instanceName}.${pin.name}`, info.explicitConv);
      } else {
        const target = this.resolvePathFromExpr(arg.value, arg.range.start);
        if (!target) continue;
        if (!target.writable) {
          this.error(target.readOnlyCode ?? 'E7004', target.readOnlyMessage ?? `输出引脚「${pin.name}」的绑定目标不可写。`, arg.range.start);
          continue;
        }
        this.checkAssignable(typeOfStType(pin.type), target.type, arg.range.start, `输出引脚 ${instanceName}.${pin.name}`);
        this.noteTargetAccess(target, [], arg.range.start);
      }
    }
    void byType;
  }

  private checkFunctionCall(fn: Pou, args: Extract<StStmt, { kind: 'call' }>['args'], pos: StPos, callName: string): void {
    if (fn.bodyKind !== 'st') {
      this.error(
        'E7010',
        `函数「${fn.name}」的体是梯形图。ST 函数调用只能调用 ST 实现的 FUNCTION；请在函数 POU 上切换为 ST 体并赋值返回值。`,
        pos,
      );
      for (const arg of args) this.infer(arg.value);
      return;
    }
    const params = fn.variables.filter((variable) => variable.section === 'VAR_INPUT');
    const used = new Set<string>();
    let positional = 0;
    for (const arg of args) {
      if (arg.name) {
        const param = params.find((item) => upperName(item.name) === upperName(arg.name!));
        if (!param) {
          this.error('E7006', `函数「${fn.name}」没有输入参数「${arg.name}」。可用参数：${params.map((item) => item.name).join(' / ') || '无'}。`, arg.range.start);
          this.infer(arg.value);
          continue;
        }
        used.add(upperName(param.name));
        const info = this.infer(arg.value);
        this.checkAssignable(typeOfStType(param.type), info.type, arg.range.start, `函数 ${callName} 参数 ${param.name}`, info.explicitConv);
      } else {
        const param = params[positional];
        if (!param) {
          this.error('E7006', `函数「${fn.name}」只接受 ${params.length} 个输入参数，实际多传了第 ${positional + 1} 个。请检查调用。`, arg.range.start);
          this.infer(arg.value);
          positional += 1;
          continue;
        }
        used.add(upperName(param.name));
        const info = this.infer(arg.value);
        this.checkAssignable(typeOfStType(param.type), info.type, arg.range.start, `函数 ${callName} 参数 ${param.name}`, info.explicitConv);
        positional += 1;
      }
    }
    for (const param of params) {
      if (!used.has(upperName(param.name))) {
        this.error('E7006', `函数「${fn.name}」的参数「${param.name}」没有传入。ST 函数调用要求所有 VAR_INPUT 都有实参。`, pos);
      }
    }
  }

  /* ---------------- 路径解析 ---------------- */

  private resolvePathFromExpr(expr: StExpr, pos: StPos): PathInfo | null {
    if (expr.kind === 'ref') return this.resolvePath(expr.path, pos, expr.accesses);
    if (expr.kind !== 'path') {
      this.error('E7004', '输出引脚只能绑定到变量 / 地址（可写左值），不能是表达式。请改用局部变量或 Q/M 地址。', pos);
      this.infer(expr);
      return null;
    }
    return this.resolvePath(expr.path, pos);
  }

  private resolvePath(path: NamePath, pos: StPos, accesses: StAccess[] = []): PathInfo | null {
    const root = upperName(path[0]);
    const binding = this.bindings.get(root);
    if (binding && binding.kind !== 'instance' && (accesses.length > 0 || path.length > 1)) {
      return this.resolveLocalDesignator(binding, path, accesses, pos);
    }
    if (!binding && accesses.length > 0) {
      return this.resolveGlobalDesignator(path, accesses, pos);
    }
    return this.resolvePlainPath(path, pos);
  }

  /** 下标表达式 → 设计ator 访问链（常量折叠；运行期下标用占位标记） */
  private designatorAccesses(accesses: StAccess[]): DesignatorAccess[] {
    return accesses.map((access) => {
      if (access.kind === 'member') return { kind: 'member', name: access.name };
      const constant = this.constantOf(access.index);
      return { kind: 'index', raw: constant === null ? '__runtime__' : String(constant) };
    });
  }

  private constantOf(expr: StExpr): number | null {
    if (expr.kind === 'literal' && typeof expr.value === 'number') return expr.literal === 'BOOL' ? null : expr.value;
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

  /** 局部变量 + 下标 / 字段（buf[3]、recipe.temp、recipes[i].temp） */
  private resolveLocalDesignator(binding: StBinding, path: NamePath, accesses: StAccess[], pos: StPos): PathInfo | null {
    if (binding.kind === 'instance') {
      this.error('E7004', `「${path.join('.')}」是功能块实例，不能按数组 / UDT 访问；请读实例引脚。`, pos);
      return null;
    }
    const combined: DesignatorAccess[] = [
      ...path.slice(1).map((name) => ({ kind: 'member' as const, name })),
      ...this.designatorAccesses(accesses),
    ];
    if (combined.length === 0) {
      return {
        kind: binding.kind === 'temp' ? 'temp' : 'local',
        type: typeOfStBinding(binding),
        writable: isWritableLocal(binding),
        binding,
      };
    }
    const rootType = binding.dataType ?? elementaryInfo(binding.type);
    const designator: Designator = {
      root: binding.name,
      accesses: combined,
      raw: path.join('.') + accesses.map((access) => (access.kind === 'member' ? `.${access.name}` : '[…]')).join(''),
    };
    // 校验运行期下标表达式本身可求值（整数）
    for (const access of accesses) {
      if (access.kind !== 'index') continue;
      const info = this.infer(access.index);
      if (info.constValue === undefined && !(isNumeric(info.type) && typeIdOf(info.type) !== 'REAL')) {
        this.error('E6028', `数组下标必须是整数表达式，实际是 ${typeIdOf(info.type)}。请改用 INT / DINT 变量或整数常量。`, access.index.range.start);
      }
    }
    const resolved = resolveDesignator(binding.name, rootType, binding.array, designator);
    if (resolved.error) {
      this.error(resolved.error.code, `「${designator.raw}」：${resolved.error.message}`, pos);
      return null;
    }
    if (resolved.array) {
      this.error('E6028', `「${designator.raw}」指向整个数组，缺少下标。请写成 ${binding.name}[${resolved.array.lower}] 形式。`, pos);
      return null;
    }
    if (resolved.type.kind === 'udt') {
      this.error('E6029', `「${designator.raw}」指向 UDT「${resolved.type.name}」整体。请继续写到具体字段（如 ${designator.raw}.字段名）。`, pos);
      return null;
    }
    return {
      kind: binding.kind === 'temp' ? 'temp' : 'local',
      type: resolved.type.typeRef,
      writable: isWritableLocal(binding),
      binding,
      designator: resolved,
      accesses,
    };
  }

  /** 全局数组（MW0[2] / X0[1]）常量下标访问；运行期下标暂不支持 */
  private resolveGlobalDesignator(path: NamePath, accesses: StAccess[], pos: StPos): PathInfo | null {
    if (path.length !== 1 || accesses.length !== 1 || accesses[0].kind !== 'index') {
      this.error('E6028', `「${path.join('.')}」不是合法的数组变量访问。全局数组只支持「变量名[常量]」形式。`, pos);
      return null;
    }
    const resolvedAddress = resolveAddress(path[0]);
    if (!resolvedAddress) {
      this.error('E6018', `「${path[0]}」未声明。请在变量表声明数组变量，或改用局部数组。`, pos);
      return null;
    }
    const variable = this.variableByAddress.get(resolvedAddress.canonical);
    const variableFull = this.project.variables.find((item) => item.address === resolvedAddress.canonical) ?? variable;
    const range = (variableFull as { array?: { lower: number; upper: number } } | undefined)?.array;
    if (!range) {
      this.error('E6028', `「${path[0]}」不是数组变量，不能使用下标。请在变量表勾选数组并填写上下界。`, pos);
      return null;
    }
    const constant = this.constantOf(accesses[0].index);
    if (constant === null) {
      this.error('E6028', `全局数组「${path[0]}」暂只支持常量下标。请改用局部数组在 ST 中做变量下标访问。`, accesses[0].index.range.start);
      return null;
    }
    if (constant < range.lower || constant > range.upper) {
      this.error('E6026', `全局数组「${path[0]}」的常量下标 ${constant} 越界。声明范围 ${range.lower}..${range.upper}；请修正。`, pos);
      return null;
    }
    this.noteReferenced(resolvedAddress.canonical);
    const isWord = resolvedAddress.ref.width === 'WORD';
    const typeName = variableFull?.type ?? 'DINT';
    const stride = isWord
      ? typeName === 'DINT' || typeName === 'REAL'
        ? 2
        : 1
      : 1;
    return {
      kind: isWord ? 'global-word' : 'global-bit',
      type: typeOfStType(typeName),
      writable: isWord ? resolvedAddress.ref.area !== 'IW' : resolvedAddress.ref.area !== 'I',
      canonical: resolvedAddress.canonical,
      area: resolvedAddress.ref.area,
      elementIndex: (constant - range.lower) * stride,
      elementStride: stride,
    };
  }

  private resolvePlainPath(path: NamePath, pos: StPos): PathInfo | null {
    const first = upperName(path[0]);
    const binding = this.bindings.get(first);
    if (binding) {
      if (path.length === 1) {
        if (binding.kind === 'instance') {
          return { kind: 'instance', type: { kind: 'fb', fbTypeId: binding.fbType ?? binding.type }, writable: false, binding, fbType: binding.fbType ?? binding.type };
        }
        return {
          kind: binding.kind === 'temp' ? 'temp' : 'local',
          type: typeOfStBinding(binding),
          writable: isWritableLocal(binding),
          binding,
        };
      }
      if (path.length === 2 && binding.kind === 'instance') {
        const fbType = upperName(binding.fbType ?? binding.type);
        const member = upperName(path[1]);
        const pins = this.pins.get(fbType);
        const pin = pins?.find((item) => upperName(item.name) === member);
        if (pin) {
          return {
            kind: 'instance-pin',
            type: typeOfStType(pin.type),
            writable: false,
            binding,
            fbType,
          };
        }
        this.error('E6016', `功能块实例「${binding.name}」没有引脚「${path[1]}」。可用引脚：${(pins ?? []).map((item) => item.name).join(' / ') || '无'}。`, pos);
        return null;
      }
      this.error('E6018', `「${path.join('.')}」无法解析为 ${binding.name} 的成员。请检查实例引脚名。`, pos);
      return null;
    }

    // 全局实例成员：T0.Q / T0.ET / C0.Q / C0.CV / PID0.Q
    if (path.length === 2) {
      const base = resolveAddress(path[0]);
      const member = upperName(path[1]);
      if (base && base.ref.width === 'INSTANCE' && (member === 'Q' || member === 'ET' || member === 'CV')) {
        const fbType = this.instanceTypeOfAddress(base.canonical, base.variableArea);
        this.noteReferenced(base.canonical);
        const type = member === 'CV' ? typeOfStType('DINT') : member === 'ET' ? TYPE_TIME : TYPE_BOOL;
        return {
          kind: 'global-instance',
          type,
          writable: false,
          canonical: base.canonical,
          fbType,
          member: member === 'CV' ? 'CV' : member === 'Q' ? 'Q' : undefined,
        };
      }
    }

    // 函数（含 FB.Func 命名空间形式）
    const full = upperName(path.join('.'));
    const functionPou = this.functions.get(full) ?? (path.length > 1 ? this.functions.get(upperName(path[path.length - 1])) : undefined);
    if (functionPou && (path.length === 1 || !this.looksLikeAddress(path) || functionPou.name.toUpperCase() === upperName(path[path.length - 1]))) {
      return { kind: 'function', type: typeOfStType(functionPou.returnType ?? 'BOOL'), writable: false, functionPou };
    }

    // 全局地址 / 变量名
    const addressText = this.addressTextOf(path);
    if (addressText) {
      const resolved = resolveAddress(addressText);
      if (resolved) return this.pathFromAddress(resolved.canonical, resolved, addressText, pos);
    }
    const globalAddress = path.length === 1 ? globalVariableAddress(this.project, path[0]) : null;
    if (globalAddress) {
      const resolved = resolveAddress(globalAddress);
      if (resolved) return this.pathFromAddress(resolved.canonical, resolved, globalAddress, pos);
    }

    this.error(
      'E6018',
      `「${path.join('.')}」既不是已声明的局部变量，也不是合法地址 / 实例 / 函数。期望形如 X0 / I0.0 / MW0 / T0 / C0.CV / 局部变量名；请先声明。`,
      pos,
    );
    return null;
  }

  private looksLikeAddress(path: NamePath): boolean {
    return Boolean(resolveAddress(this.addressTextOf(path)));
  }

  private addressTextOf(path: NamePath): string {
    if (path.length === 1) {
      // 位地址 I0.0 已被词法合并；其余按原样
      if (parseAddress(path[0]) || parseWordOperand(path[0])) return path[0];
      if (/^(IW|QW|MW)\d+$/i.test(path[0])) return path[0];
      return '';
    }
    return path.join('.');
  }

  private pathFromAddress(
    canonical: string,
    resolved: NonNullable<ReturnType<typeof resolveAddress>>,
    text: string,
    pos: StPos,
  ): PathInfo | null {
    if (resolved.ref.width === 'BIT') {
      const area = resolved.ref.area as 'I' | 'Q' | 'M';
      this.noteReferenced(canonical);
      const writable = area !== 'I';
      return {
        kind: 'global-bit',
        type: TYPE_BOOL,
        writable,
        canonical,
        area,
        readOnlyCode: 'E3010',
        readOnlyMessage: `「${text}」属于输入 I 区，只读。请改用 M 或 Q 地址作为赋值目标。`,
      };
    }
    if (resolved.ref.width === 'WORD') {
      const area = resolved.ref.area as 'IW' | 'QW' | 'MW';
      const parsed = parseWordOperand(canonical);
      if (parsed?.kind === 'word' && parsed.area && parsed.index !== undefined && parsed.index >= WORD_AREA_RANGES[parsed.area]) {
        this.error('E3014', `字地址「${text}」超出 ${parsed.area} 区容量。请改用 ${parsed.area}0 ~ ${parsed.area}${WORD_AREA_RANGES[parsed.area] - 1}。`, pos);
        return null;
      }
      const variable = this.variableByAddress.get(canonical);
      const type = typeOfStType(variable?.type ?? 'DINT');
      this.noteWordReference(canonical, area, parsed?.index ?? 0, 'read', pos);
      return {
        kind: 'global-word',
        type,
        writable: isWritableWordArea(area),
        canonical,
        area,
        readOnlyCode: 'E3014',
        readOnlyMessage: `「${text}」属于输入字 IW 区，只读。请改用 MW / QW 作为赋值目标。`,
      };
    }
    // 实例 T / C / PID
    const fbType = this.instanceTypeOfAddress(canonical, resolved.variableArea);
    this.noteReferenced(canonical);
    if (resolved.member === 'Q') {
      return { kind: 'global-instance', type: TYPE_BOOL, writable: false, canonical, fbType, member: 'Q' };
    }
    if (resolved.member === 'CV') {
      return { kind: 'global-instance', type: typeOfStType('DINT'), writable: false, canonical, fbType, member: 'CV' };
    }
    return { kind: 'global-instance', type: { kind: 'fb', fbTypeId: fbType }, writable: false, canonical, fbType };
  }

  private noteReferenced(canonical: string): void {
    if (this.referenced.has(canonical)) return;
    const resolved = resolveAddress(canonical);
    if (!resolved) return;
    const variable = this.variableByAddress.get(canonical);
    const declared = upperName(variable?.type ?? '');
    const fbTypeId =
      resolved.variableArea === 'T'
        ? declared === 'TIMER' || isBuiltinFbType(declared) ? (declared === 'TIMER' ? 'TON' : declared) : 'TON'
        : resolved.variableArea === 'C'
          ? declared === 'COUNTER' || isBuiltinFbType(declared) ? (declared === 'COUNTER' ? 'CTU' : declared) : 'CTU'
          : resolved.variableArea === 'PID'
            ? 'PID'
            : undefined;
    this.referenced.set(canonical, {
      variableArea: resolved.variableArea,
      index: resolved.index,
      fbTypeId,
    });
  }

  private noteWordReference(canonical: string, area: WordReference['area'], index: number, access: 'read' | 'write', pos: StPos): void {
    const existing = this.wordReferences.get(canonical);
    if (existing) {
      if (access === 'write') existing.access = 'write';
      const id = `st:${pos.line}:${pos.column}`;
      if (!existing.elementIds.includes(id)) existing.elementIds.push(id);
      return;
    }
    this.wordReferences.set(canonical, {
      area,
      index,
      elementIds: [`st:${pos.line}:${pos.column}`],
      access,
    });
  }

  private constInt(expr: StExpr): number | null {
    switch (expr.kind) {
      case 'literal':
        return expr.literal === 'INT' && typeof expr.value === 'number' ? expr.value : null;
      case 'unary': {
        const inner = this.constInt(expr.operand);
        if (inner === null) return null;
        return expr.op === '-' ? -inner : inner;
      }
      case 'binary': {
        const left = this.constInt(expr.left);
        const right = this.constInt(expr.right);
        if (left === null || right === null) return null;
        if (expr.op === '+') return left + right;
        if (expr.op === '-') return left - right;
        if (expr.op === '*') return left * right;
        if (expr.op === '/') return right === 0 ? null : Math.trunc(left / right);
        if (expr.op === 'MOD') return right === 0 ? null : left % right;
        return null;
      }
      case 'path': {
        const info = this.resolvePath(expr.path, expr.range.start);
        if (info && info.kind === 'local') {
          const binding = info.binding;
          const source = this.pou.variables.find((variable) => upperName(variable.name) === binding?.upper);
          if (typeof source?.initial === 'number') return source.initial;
        }
        return null;
      }
      default:
        return null;
    }
  }
}

/** 分析一个 ST POU 体；解析失败时只返回语法诊断 */
export function analyzeStPou(
  project: LadderProject,
  pou: Pou,
  scope: PouScope | null,
  variableByAddress: Map<string, { type?: string }>,
): StAnalysisResult {
  const parsed = parseSt(pou.stCode ?? '');
  if (!parsed.program) {
    return {
      errors: parsed.errors.map((issue) => ({
        code: issue.code,
        severity: 'error' as const,
        message: issue.message,
        pouId: pou.id,
        pouName: pou.name,
        line: issue.line,
        column: issue.column,
        statementId: `st:${issue.line}:${issue.column}`,
      })),
      referenced: new Map(),
      wordReferences: new Map(),
    };
  }
  const analyzer = new StAnalyzer(project, pou, scope, variableByAddress);
  return analyzer.run(parsed.program);
}

/** 供 UI / 测试读取：POU 的 ST 源码（没有时为空串） */
export function stSourceOf(pou: Pou): string {
  return pou.bodyKind === 'st' ? pou.stCode ?? '' : '';
}

/** 供编译前检查：项目里是否存在 ST POU */
export function hasStPous(project: LadderProject): boolean {
  return getPous(project).some((pou) => pou.bodyKind === 'st');
}
