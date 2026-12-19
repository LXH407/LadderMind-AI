/**
 * 编译前端的语义与类型检查（对应编译流水线 ②③）。
 *
 * 只读项目模型，不 import 规则引擎（`src/rules/**`），避免 `compiler → rules` 的反向依赖；
 * 但判定口径与规则引擎保持一致（见各条注释里的"对齐规则"）。
 *
 * 产出：诊断列表 + 定时器 / 计数器实例绑定表 + 元件引用地址集合（供分配器使用）。
 */
import { LIMITS, MAX_CALL_DEPTH } from '../constants/limits';
import type {
  CompareSpec,
  LadderElement,
  LadderProject,
  MathSpec,
  PidSpec,
  Pou,
  Rung,
  Variable,
  VariableArea,
  WordArea,
} from '../types';
import {
  ADDRESS_RANGES,
  addressRangeText,
  isCompareOperator,
  isMathOperator,
  isShiftMathOperator,
  isUnaryMathOperator,
  isWordArea,
  parseAddress,
  validateWordOperand,
  type WordOperandParsed,
} from '../utils/address';
import { resolveAddress } from '../ir/addressSpace';
import type { CompileError, PidInstanceConfig, Severity, TypeRef } from '../ir/types';
import { builtinFbType, isBuiltinFbType } from '../fblib';
import { getPous, normalizeProjectPous, pouBodyKind } from '../project/pous';
import { buildProjectLayout } from './pouScope';
import type { LocalBinding, PouScope } from './pouScope';
import { analyzeStPou } from '../st/analyze';
import {
  buildDataTypeTable,
  elementaryInfo,
  parseDesignator,
  resolveDesignator,
  type DataTypeInfo,
} from './dataTypes';

const CONTACT_KINDS: ReadonlyArray<LadderElement['kind']> = ['NO', 'NC'];
const WRITE_KINDS: ReadonlyArray<LadderElement['kind']> = ['COIL', 'SET', 'RESET'];
const COUNTER_KINDS: ReadonlyArray<LadderElement['kind']> = ['CTU', 'CTD', 'CTUD'];
const TIMER_KINDS: ReadonlyArray<LadderElement['kind']> = ['TON', 'TOF', 'TP', 'TONR'];

/** 定时器预设越界诊断码：每种定时器独立，便于文档与排障定位 */
const TIMER_PRESET_CODE: Record<string, string> = {
  TON: 'E3013',
  TOF: 'E3017',
  TP: 'E3018',
  TONR: 'E3019',
};

export interface TimerBinding {
  address: string;
  element: LadderElement;
  rung: Rung;
  /** 绑定该实例的定时器种类（TON / TOF / TP / TONR） */
  kind?: LadderElement['kind'];
}

export interface PidBinding {
  address: string;
  element: LadderElement;
  rung: Rung;
}

export interface ReferencedAddress {
  /** 项目内部区（X / Y / M / T / C / PID） */
  variableArea: VariableArea;
  index: number;
  /** 计数器 / PID 实例的内建 FB 类型（CTU / CTD / CTUD / PID） */
  fbTypeId?: string;
  /** 计数器常数预设值（字地址预设由指令操作数运行期给出） */
  counterPreset?: number;
  /** PID 整定参数（分配实例槽时写入 InstanceSlot.pid） */
  pidConfig?: PidInstanceConfig;
}

/** 字操作数引用（比较 / 运算块），供分配器建符号表与交叉引用 */
export interface WordReference {
  area: WordArea;
  index: number;
  /** 出现在哪些元件的哪个位置（元素 id 列表） */
  elementIds: string[];
  /** 读写方向 */
  access: 'read' | 'write';
}

export interface TypecheckResult {
  errors: CompileError[];
  /** T 地址 → 绑定它的定时器元件；>1 说明同一实例被重复占用（E2007） */
  timerBindings: Map<string, TimerBinding[]>;
  /** C 地址 → 绑定它的计数器元件；>1 报 E2010 */
  counterBindings: Map<string, TimerBinding[]>;
  /** PID 地址 → 绑定它的 PID 元件；>1 报 E2011 */
  pidBindings: Map<string, PidBinding[]>;
  /** 元件引用到的全部规范地址（含变量表未声明的隐式地址） */
  referenced: Map<string, ReferencedAddress>;
  /** 字地址 → 引用聚合（MW0 / IW0 / QW0） */
  wordReferences: Map<string, WordReference>;
  variableByAddress: Map<string, Variable>;
}

interface IssueLoc {
  pouId?: string;
  pouName?: string;
  rungId?: string;
  rungOrder?: number;
  elementId?: string;
  address?: string;
}

function add(
  errors: CompileError[],
  code: string,
  severity: Severity,
  message: string,
  loc: IssueLoc = {},
): void {
  errors.push({ code, severity, message, ...loc });
}

function isContact(element: LadderElement): boolean {
  return CONTACT_KINDS.includes(element.kind);
}

function isWrite(element: LadderElement): boolean {
  return WRITE_KINDS.includes(element.kind);
}

function isCounter(element: LadderElement): boolean {
  return COUNTER_KINDS.includes(element.kind);
}

function isTimer(element: LadderElement): boolean {
  return TIMER_KINDS.includes(element.kind);
}

/** 会产生写入效果的元件（用于「梯级必须有输出」判定） */
function isOutput(element: LadderElement): boolean {
  return (
    isWrite(element) ||
    isTimer(element) ||
    isCounter(element) ||
    element.kind === 'MATH' ||
    element.kind === 'PID' ||
    element.kind === 'CALL'
  );
}

function locOf(rung: Rung, element?: LadderElement, address?: string): IssueLoc {
  return {
    rungId: rung.id,
    rungOrder: rung.order,
    elementId: element?.id,
    address,
  };
}

/** 运算 / 比较的整数范围（用于编译期常量折叠的溢出诊断） */
const INT_RANGE = { min: -32768, max: 32767 };
const DINT_RANGE = { min: -2147483648, max: 2147483647 };

/** 主串联干路上是否有该地址的常闭触点（并联支路不算互锁）——与规则引擎一致 */
function hasNcContact(rung: Rung, address: string): boolean {
  return rung.elements.some(
    (element) => element.kind === 'NC' && element.address === address && element.parallelGroup === undefined,
  );
}

/** 是否已有互锁：主干路常闭触点，或显式 INTERLOCK 标注 */
function hasInterlock(rung: Rung, address: string): boolean {
  if (hasNcContact(rung, address)) return true;
  return rung.elements.some(
    (element) => element.kind === 'INTERLOCK' && element.interlock?.targetAddress === address,
  );
}

/**
 * 正反转互锁检查（对齐规则 `missing-interlock`）。
 * 配对来源：同一 `group` 标记的输出，或变量名含「正转/反转」。
 */
function checkInterlocks(
  project: LadderProject,
  errors: CompileError[],
  variableByAddress: Map<string, Variable>,
): void {
  const coilsByAddress = new Map<string, Array<{ element: LadderElement; rung: Rung }>>();
  for (const rung of project.rungs) {
    for (const element of rung.elements) {
      if (element.kind !== 'COIL') continue;
      const list = coilsByAddress.get(element.address);
      const ref = { element, rung };
      if (list) list.push(ref);
      else coilsByAddress.set(element.address, [ref]);
    }
  }

  const groups = new Map<string, string[]>();
  const forward: string[] = [];
  const reverse: string[] = [];
  for (const [address, refs] of coilsByAddress) {
    const group = refs.find((ref) => ref.element.group)?.element.group;
    if (group) {
      const list = groups.get(group);
      if (list) list.push(address);
      else groups.set(group, [address]);
      continue;
    }
    const name = variableByAddress.get(address)?.name ?? refs[0].element.label ?? '';
    if (/正转|forward|fwd/i.test(name)) forward.push(address);
    else if (/反转|reverse/i.test(name)) reverse.push(address);
  }

  const pairs: Array<[string, string]> = [];
  const seen = new Set<string>();
  const pushPair = (left: string, right: string) => {
    if (left === right) return;
    const key = [left, right].sort().join('|');
    if (seen.has(key)) return;
    seen.add(key);
    pairs.push([left, right]);
  };
  for (const addresses of groups.values()) {
    for (let i = 0; i < addresses.length; i += 1) {
      for (let j = i + 1; j < addresses.length; j += 1) pushPair(addresses[i], addresses[j]);
    }
  }
  for (const left of forward) for (const right of reverse) pushPair(left, right);

  for (const [addressA, addressB] of pairs) {
    const refsA = coilsByAddress.get(addressA) ?? [];
    const refsB = coilsByAddress.get(addressB) ?? [];
    const missingA = refsA.filter((ref) => !hasInterlock(ref.rung, addressB));
    const missingB = refsB.filter((ref) => !hasInterlock(ref.rung, addressA));
    if (missingA.length === 0 && missingB.length === 0) continue;

    const detail: string[] = [];
    for (const ref of missingA) {
      detail.push(`第 ${ref.rung.order} 梯级（COIL ${addressA}）没有串联常闭触点 ${addressB}`);
    }
    for (const ref of missingB) {
      detail.push(`第 ${ref.rung.order} 梯级（COIL ${addressB}）没有串联常闭触点 ${addressA}`);
    }
    const anchor = missingA[0] ?? missingB[0];
    add(
      errors,
      'E2009',
      'error',
      `${detail.join('；')}。期望两个输出互锁（常闭触点或 INTERLOCK 标注），实际缺少；请在对应梯级线圈前串联对方的常闭触点，否则两个接触器可能同时闭合。`,
      locOf(anchor.rung, anchor.element, addressA),
    );
  }
}

/* ---------------- 字操作数 ---------------- */

interface WordCheckContext {
  errors: CompileError[];
  rung: Rung;
  element: LadderElement;
  wordReferences: Map<string, WordReference>;
  variableByAddress: Map<string, Variable>;
  undecidedWarned: Set<string>;
}

function variableTypeRef(type: Variable['type'] | undefined): TypeRef {
  switch (type) {
    case 'REAL':
      return { kind: 'elementary', id: 'REAL' };
    case 'DINT':
      return { kind: 'elementary', id: 'DINT' };
    case 'WORD':
      return { kind: 'elementary', id: 'WORD' };
    case 'INT':
      return { kind: 'elementary', id: 'INT' };
    default:
      return { kind: 'elementary', id: 'DINT' };
  }
}

/** 字地址（MW0 / IW0 / QW0）在变量表中的类型；未声明时按 DINT 推断 */
export function wordTypeOf(ctx: WordCheckContext, area: WordArea, index: number): TypeRef {
  const variable = ctx.variableByAddress.get(`${area}${index}`);
  return variableTypeRef(variable?.type);
}

/**
 * 校验一个比较 / 运算操作数，并把字地址登记到引用表。
 * 非法时产出 E3014（格式 / 越界 / 只读），未声明字变量产出 W2010（每个地址只报一次）。
 */
function checkWordOperand(
  ctx: WordCheckContext,
  raw: string,
  role: string,
  options: { allowConst: boolean; writable?: boolean; allowCounterCv?: boolean },
): WordOperandParsed | null {
  const check = validateWordOperand(raw, {
    allowConst: options.allowConst,
    writable: options.writable,
    allowCounterCv: options.allowCounterCv,
  });
  if (!check.ok) {
    add(
      ctx.errors,
      'E3014',
      'error',
      `第 ${ctx.rung.order} 梯级的${role}「${raw}」不合法：${check.error}。请修正该操作数后再编译。`,
      locOf(ctx.rung, ctx.element, raw.trim().toUpperCase()),
    );
    return null;
  }
  const parsed = check.parsed;
  if (!parsed) return null;
  if (parsed.kind === 'word') {
    const area = parsed.area as WordArea;
    const index = parsed.index ?? 0;
    const address = `${area}${index}`;
    const existing = ctx.wordReferences.get(address);
    const access = options.writable ? 'write' : 'read';
    if (existing) {
      if (!existing.elementIds.includes(ctx.element.id)) existing.elementIds.push(ctx.element.id);
      if (access === 'write') existing.access = 'write';
    } else {
      ctx.wordReferences.set(address, { area, index, elementIds: [ctx.element.id], access });
    }
    if (!ctx.variableByAddress.has(address) && !ctx.undecidedWarned.has(address)) {
      ctx.undecidedWarned.add(address);
      add(
        ctx.errors,
        'W2010',
        'warning',
        `第 ${ctx.rung.order} 梯级的${role}引用了字地址「${address}」，但变量表中没有声明。编译会按 ${area} 区隐式分配；建议在变量表补一条 ${area} 变量，否则监控与远程读取无法显示该字。`,
        locOf(ctx.rung, ctx.element, address),
      );
    }
  }
  if (parsed.kind === 'counter-cv') {
    const index = parsed.counterIndex ?? 0;
    const address = `C${index}`;
    if (!ctx.variableByAddress.has(address) && !ctx.undecidedWarned.has(address)) {
      ctx.undecidedWarned.add(address);
      add(
        ctx.errors,
        'W2010',
        'warning',
        `第 ${ctx.rung.order} 梯级的${role}引用了计数器「${address}.CV」，但变量表中没有声明 ${address}。建议在变量表补一条 COUNTER 变量，否则计数器当前值无法在变量表与远程端读出。`,
        locOf(ctx.rung, ctx.element, address),
      );
    }
  }
  return parsed;
}

/** 操作数的类型族：整数 / 实数 / 常数（常数兼容任何整数比较） */
function wordFamily(parsed: WordOperandParsed, ctx: WordCheckContext): 'int' | 'real' | 'const' {
  if (parsed.kind === 'const') {
    return Number.isInteger(parsed.value) ? 'const' : 'real';
  }
  if (parsed.kind === 'counter-cv') return 'int';
  const area = parsed.area as WordArea;
  const type = wordTypeOf(ctx, area, parsed.index ?? 0);
  return type.kind === 'elementary' && type.id === 'REAL' ? 'real' : 'int';
}

function validateCompare(ctx: WordCheckContext, spec: CompareSpec | undefined): void {
  if (!spec || !isCompareOperator(spec.op)) {
    add(
      ctx.errors,
      'E3014',
      'error',
      `第 ${ctx.rung.order} 梯级的比较触点运算符「${spec?.op ?? '空'}」不合法。期望 == / <> / > / >= / < / <= 之一；请重新选择运算符。`,
      locOf(ctx.rung, ctx.element),
    );
    return;
  }
  const left = checkWordOperand(ctx, spec.left, '比较左操作数', { allowConst: true });
  const right = checkWordOperand(ctx, spec.right, '比较右操作数', { allowConst: true });
  if (!left || !right) return;

  const leftFamily = wordFamily(left, ctx);
  const rightFamily = wordFamily(right, ctx);
  if (
    (leftFamily === 'real' && rightFamily === 'int') ||
    (leftFamily === 'int' && rightFamily === 'real')
  ) {
    add(
      ctx.errors,
      'W3011',
      'warning',
      `第 ${ctx.rung.order} 梯级的比较 ${spec.left} ${spec.op} ${spec.right} 两侧类型不一致（实数 vs 整数）。运行时会按实数比较，整数会被隐式提升；请确认这是本意，必要时统一变量类型。`,
      locOf(ctx.rung, ctx.element),
    );
  }
  if (leftFamily === 'const' && rightFamily === 'const') {
    add(
      ctx.errors,
      'W3012',
      'warning',
      `第 ${ctx.rung.order} 梯级的比较 ${spec.left} ${spec.op} ${spec.right} 两侧都是常数，结果恒为定值，梯级不会随工艺变化。请把至少一侧改为字地址（如 MW0）。`,
      locOf(ctx.rung, ctx.element),
    );
  }
}

function validateMath(ctx: WordCheckContext, spec: MathSpec | undefined): void {
  if (!spec || !isMathOperator(spec.op)) {
    add(
      ctx.errors,
      'E3014',
      'error',
      `第 ${ctx.rung.order} 梯级的运算块运算符「${spec?.op ?? '空'}」不合法。期望 ADD / SUB / MUL / DIV / MOD / NEG / ABS / CONV / SHL / SHR / ROL / ROR / MOV 之一；请重新选择运算符。`,
      locOf(ctx.rung, ctx.element),
    );
    return;
  }
  const dst = checkWordOperand(ctx, spec.dst, '运算目标', {
    allowConst: false,
    writable: true,
    allowCounterCv: false,
  });
  const a = checkWordOperand(ctx, spec.a, '运算操作数 a', { allowConst: true });
  const needsB = !isUnaryMathOperator(spec.op);
  const b = needsB ? checkWordOperand(ctx, spec.b, '运算操作数 b', { allowConst: true }) : null;
  if (!dst || !a) return;
  if (needsB && !b) return;

  // 除零 / 取余零：常量 0 在编译期直接拦截（运行期变量为 0 由 R1001 诊断）
  if ((spec.op === 'DIV' || spec.op === 'MOD') && b?.kind === 'const' && Number(b.value) === 0) {
    add(
      ctx.errors,
      'E3020',
      'error',
      `第 ${ctx.rung.order} 梯级的 ${spec.op} 除数为常数 0。除零在 PLC 上会触发运算异常；请改用非零常数或先判断除数（如 MW1 <> 0）。`,
      locOf(ctx.rung, ctx.element),
    );
    return;
  }

  const dstType = dst.kind === 'word' ? wordTypeOf(ctx, dst.area as WordArea, dst.index ?? 0) : null;
  const dstId = dstType?.kind === 'elementary' ? dstType.id : 'DINT';
  const dstFamily = dstId === 'REAL' ? 'real' : 'int';
  const aFamily = wordFamily(a, ctx);
  const bFamily = b ? wordFamily(b, ctx) : 'int';

  // 取余只接受整数
  if (spec.op === 'MOD' && (aFamily === 'real' || bFamily === 'real')) {
    add(
      ctx.errors,
      'E3024',
      'error',
      `第 ${ctx.rung.order} 梯级的 MOD 操作数含实数（${spec.a} / ${spec.b}）。MOD 只接受整数；请先用 CONV 或 ABS 取整，或改用 REAL 除法。`,
      locOf(ctx.rung, ctx.element),
    );
    return;
  }

  // 移位：操作数必须整数，位数 0 ~ 15
  if (isShiftMathOperator(spec.op)) {
    if (aFamily === 'real' || bFamily === 'real') {
      add(
        ctx.errors,
        'E3025',
        'error',
        `第 ${ctx.rung.order} 梯级的 ${spec.op} 操作数含实数（${spec.a} / ${spec.b}）。移位是 16 位字级整数运算；请改用 INT / DINT / WORD 变量或先 CONV。`,
        locOf(ctx.rung, ctx.element),
      );
      return;
    }
    if (b?.kind === 'const') {
      const count = Number(b.value);
      if (!Number.isInteger(count) || count < 0 || count > 15) {
        add(
          ctx.errors,
          'E3026',
          'error',
          `第 ${ctx.rung.order} 梯级的 ${spec.op} 移位位数 ${spec.b} 非法。期望 0 ~ 15 的整数，实际超出范围；请修正移位位数。`,
          locOf(ctx.rung, ctx.element),
        );
        return;
      }
    }
    return;
  }

  // CONV：目标必须是 INT / DINT / REAL / WORD 字地址
  if (spec.op === 'CONV') {
    if (!['INT', 'DINT', 'REAL', 'WORD'].includes(String(dstId))) {
      add(
        ctx.errors,
        'E3027',
        'error',
        `第 ${ctx.rung.order} 梯级的 CONV 目标「${spec.dst}」类型为 ${dstId}。期望 INT / DINT / REAL / WORD，实际不支持；请在变量表声明目标字变量类型。`,
        locOf(ctx.rung, ctx.element),
      );
      return;
    }
    if (aFamily === dstFamily) {
      add(
        ctx.errors,
        'W3017',
        'warning',
        `第 ${ctx.rung.order} 梯级的 CONV「${spec.a} → ${spec.dst}」源与目标同为 ${dstFamily === 'real' ? '实数' : '整数'}族，转换等价于 MOV；若只是搬运可直接用 MOV。`,
        locOf(ctx.rung, ctx.element),
      );
    }
    return;
  }

  // REAL / INT 混用：显式提升为 REAL，但要求用户确认
  const hasReal = aFamily === 'real' || bFamily === 'real';
  const hasInt = aFamily === 'int' || bFamily === 'int' || aFamily === 'const' || bFamily === 'const';
  if (hasReal && hasInt) {
    add(
      ctx.errors,
      'W3013',
      'warning',
      `第 ${ctx.rung.order} 梯级的 ${spec.op} 混用了 REAL 与 INT 操作数（${spec.a} / ${spec.b}），运行期按 REAL 隐式提升。请确认本意；需要精确整数运算时先用 CONV 统一类型。`,
      locOf(ctx.rung, ctx.element),
    );
  }
  if (hasReal && dstFamily === 'int') {
    add(
      ctx.errors,
      'W3016',
      'warning',
      `第 ${ctx.rung.order} 梯级的 ${spec.op} 结果为 REAL，却写入整数目标「${spec.dst}」（${dstId}）。运行期会截断小数；如需四舍五入或显式转换，请拆成 CONV 两步。`,
      locOf(ctx.rung, ctx.element),
    );
  }

  // 常量折叠溢出 / 范围诊断
  if (a.kind === 'const' && b?.kind === 'const') {
    const left = Number(a.value);
    const right = Number(b.value);
    let folded: number;
    if (spec.op === 'ADD') folded = left + right;
    else if (spec.op === 'SUB') folded = left - right;
    else if (spec.op === 'MUL') folded = left * right;
    else if (spec.op === 'DIV') folded = right === 0 ? 0 : left / right;
    else if (spec.op === 'MOD') folded = right === 0 ? 0 : left % right;
    else if (spec.op === 'NEG') folded = -left;
    else if (spec.op === 'ABS') folded = Math.abs(left);
    else folded = left;
    const range = dstId === 'INT' ? INT_RANGE : dstId === 'DINT' ? DINT_RANGE : null;
    if (
      Number.isFinite(folded) &&
      ((range && (folded < range.min || folded > range.max)) ||
        (spec.op === 'MUL' && Math.abs(folded) > Number.MAX_SAFE_INTEGER))
    ) {
      add(
        ctx.errors,
        'E3021',
        'error',
        `第 ${ctx.rung.order} 梯级的常量运算 ${left} ${spec.op} ${right} = ${folded} 超出目标地址类型范围。期望 ${dstId} 范围内的值，实际溢出；请改用更大的类型（DINT / REAL）或修正常量。`,
        locOf(ctx.rung, ctx.element),
      );
    }
  }
}

/** 计数器参数校验：预设值（常数 / 字地址）与复位输入 */
function validateCounter(
  ctx: WordCheckContext,
  element: LadderElement,
  resolvedCanonical: string,
  counterBindings: Map<string, TimerBinding[]>,
  addDiagnostic: (code: string, severity: Severity, message: string, loc: IssueLoc) => void,
): void {
  const { rung } = ctx;
  const spec = element.counter ?? { preset: 0, reset: '' };
  if (!Array.isArray(counterBindings.get(resolvedCanonical))) counterBindings.set(resolvedCanonical, []);
  counterBindings.get(resolvedCanonical)!.push({ address: resolvedCanonical, element, rung });

  // 预设值
  if (typeof spec.preset === 'number') {
    if (!Number.isInteger(spec.preset) || spec.preset < 0 || spec.preset > LIMITS.maxCounterPreset) {
      addDiagnostic(
        'E3016',
        'error',
        `第 ${rung.order} 梯级的计数器「${resolvedCanonical}」预设值 ${spec.preset} 非法。期望 0 ~ ${LIMITS.maxCounterPreset} 的整数，实际超出范围；请修正预设值。`,
        locOf(rung, element, resolvedCanonical),
      );
    }
  } else if (element.kind === 'CTUD') {
    addDiagnostic(
      'E3016',
      'error',
      `第 ${rung.order} 梯级的 CTUD「${resolvedCanonical}」预设值用了字地址「${spec.preset}」。v1 的 CTUD 只支持常数预设（IR 的 3 个源操作数要同时容纳 CU / CD / R）；请改为常数，或改用 CTU / CTD。`,
      locOf(rung, element, resolvedCanonical),
    );
  } else {
    const preset = checkWordOperand(ctx, String(spec.preset), '计数器预设值', {
      allowConst: true,
      allowCounterCv: false,
    });
    if (preset?.kind === 'const') {
      const value = Number(preset.value);
      if (!Number.isInteger(value) || value < 0 || value > LIMITS.maxCounterPreset) {
        addDiagnostic(
          'E3016',
          'error',
          `第 ${rung.order} 梯级的计数器「${resolvedCanonical}」预设值 ${spec.preset} 非法。期望 0 ~ ${LIMITS.maxCounterPreset} 的整数；请修正预设值。`,
          locOf(rung, element, resolvedCanonical),
        );
      }
    }
  }

  // 复位输入（可选）：只接受 X / Y / M 位地址
  const reset = spec.reset.trim();
  if (reset) {
    const parsed = parseAddress(reset);
    if (!parsed || isWordArea(parsed.area) || parsed.area === 'T' || parsed.area === 'C') {
      addDiagnostic(
        'E3022',
        'error',
        `第 ${rung.order} 梯级的计数器「${resolvedCanonical}」复位输入「${spec.reset}」不合法。期望 I/Q/M 位地址（如 M0.1），实际无法解析或不是位地址；请修正复位输入。`,
        locOf(rung, element, reset.toUpperCase()),
      );
    }
  }
}

/** PID 参数默认值（属性面板「新增 PID」与编译兜底共用一套语义） */
export const DEFAULT_PID_SPEC: PidSpec = {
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

/**
 * PID 参数与操作数校验：
 * - 整定参数必须是有限数，采样时间 10 ~ 60000ms，输出上下限 outMin < outMax；
 * - PV / SP 为字操作数，MV 必须是可写 QW / MW；
 * - autoInput 可空，非空时必须是 I/Q/M 位地址；
 * - manual 为手动输出值（常数或字操作数）。
 */
function validatePid(
  ctx: WordCheckContext,
  element: LadderElement,
  canonical: string,
  pidBindings: Map<string, PidBinding[]>,
  addDiagnostic: (code: string, severity: Severity, message: string, loc: IssueLoc) => void,
): void {
  const { rung } = ctx;
  const spec = element.pid ?? DEFAULT_PID_SPEC;
  if (!Array.isArray(pidBindings.get(canonical))) pidBindings.set(canonical, []);
  pidBindings.get(canonical)!.push({ address: canonical, element, rung });

  const numericFields: Array<[string, number, number, number]> = [
    ['Kp', spec.kp, 0, 100000],
    ['Ki', spec.ki, 0, 100000],
    ['Kd', spec.kd, 0, 100000],
  ];
  numericFields.forEach(([name, value, min, max]) => {
    if (!Number.isFinite(value) || value < min || value > max) {
      addDiagnostic(
        'E3028',
        'error',
        `第 ${rung.order} 梯级的 PID「${canonical}」参数 ${name}=${value} 非法。期望 ${min} ~ ${max} 的有限数；请修正整定参数。`,
        locOf(rung, element, canonical),
      );
    }
  });
  if (!Number.isFinite(spec.sampleMs) || spec.sampleMs < 10 || spec.sampleMs > 60000) {
    addDiagnostic(
      'E3028',
      'error',
      `第 ${rung.order} 梯级的 PID「${canonical}」采样时间 ${spec.sampleMs}ms 非法。期望 10 ~ 60000ms；请修正采样时间。`,
      locOf(rung, element, canonical),
    );
  }
  if (!Number.isFinite(spec.outMin) || !Number.isFinite(spec.outMax) || spec.outMin >= spec.outMax) {
    addDiagnostic(
      'E3028',
      'error',
      `第 ${rung.order} 梯级的 PID「${canonical}」输出限幅 [${spec.outMin}, ${spec.outMax}] 非法。期望下限 < 上限，例如 [0, 100]；请修正输出上下限。`,
      locOf(rung, element, canonical),
    );
  }

  checkWordOperand(ctx, spec.pv, 'PID 过程值 PV', { allowConst: true, allowCounterCv: true });
  checkWordOperand(ctx, spec.sp, 'PID 设定值 SP', { allowConst: true, allowCounterCv: true });
  checkWordOperand(ctx, spec.mv, 'PID 输出 MV', {
    allowConst: false,
    writable: true,
    allowCounterCv: false,
  });
  checkWordOperand(ctx, spec.manual || '0', 'PID 手动输出值', { allowConst: true, allowCounterCv: false });

  const auto = spec.autoInput.trim();
  if (auto) {
    const parsed = parseAddress(auto);
    if (!parsed || isWordArea(parsed.area) || parsed.area === 'T' || parsed.area === 'C' || parsed.area === 'PID') {
      addDiagnostic(
        'E3029',
        'error',
        `第 ${rung.order} 梯级的 PID「${canonical}」自动/手动切换位「${spec.autoInput}」非法。期望 I/Q/M 位地址（如 M2.0），留空表示始终自动；请修正。`,
        locOf(rung, element, auto.toUpperCase()),
      );
    }
  }
}

/**
 * 单 PROGRAM 体的语义 + 类型检查（v3：被 `typecheckProject` 按 POU 循环调用）。
 *
 * 返回的 error 还未带 `pouId`，由外层统一补上。
 */
export function typecheckProgramBody(project: LadderProject, pou: Pou, locals = new Set<string>()): TypecheckResult {
  const errors: CompileError[] = [];
  const rungs = pou.rungs;
  const variableByAddress = new Map<string, Variable>();
  const duplicateRows = new Map<string, number[]>();
  const referenced = new Map<string, ReferencedAddress>();
  const wordReferences = new Map<string, WordReference>();
  const timerBindings = new Map<string, TimerBinding[]>();
  const counterBindings = new Map<string, TimerBinding[]>();
  const pidBindings = new Map<string, PidBinding[]>();
  const writesByAddress = new Map<string, Array<{ element: LadderElement; rung: Rung }>>();
  const undecidedWarned = new Set<string>();

  project.variables.forEach((variable, index) => {
    if (!variableByAddress.has(variable.address)) variableByAddress.set(variable.address, variable);
    const rows = duplicateRows.get(variable.address);
    if (rows) rows.push(index + 1);
    else duplicateRows.set(variable.address, [index + 1]);
  });

  // 变量表重复地址（对齐规则 `duplicate-address`，级别 error）
  for (const [address, rows] of duplicateRows) {
    if (rows.length < 2) continue;
    add(
      errors,
      'E2002',
      'error',
      `变量表第 ${rows.join('、')} 行重复定义了地址「${address}」。期望每个地址只声明一次，实际出现 ${rows.length} 次；请删除多余条目，否则地址索引只能命中第一条。`,
      { address },
    );
  }

  if (rungs.length === 0) {
    add(
      errors,
      'E1001',
      'error',
      `${pou.name} 没有任何梯级。期望至少一个梯级（含写入元件），实际为空；请先添加梯级或导入示例场景。`,
    );
  }

  for (const rung of rungs) {
    if (rung.elements.length > LIMITS.maxElementsPerRung) {
      add(
        errors,
        'E4005',
        'error',
        `第 ${rung.order} 梯级有 ${rung.elements.length} 个元件，超过上限 ${LIMITS.maxElementsPerRung}。请拆分为多个梯级。`,
        locOf(rung),
      );
    }

    let currentGroup: string | undefined;
    const closedGroups = new Set<string>();

    for (const element of rung.elements) {
      // 并联组结构性检查：连续同一 id 才是一组；组内只允许触点（比较触点算触点）
      const group = element.parallelGroup;
      if (group !== currentGroup) {
        if (currentGroup) closedGroups.add(currentGroup);
        currentGroup = group;
        if (group && closedGroups.has(group)) {
          add(
            errors,
            'W2006',
            'warning',
            `第 ${rung.order} 梯级的并联组「${group}」被非连续使用。编译按两组独立并联处理，实际执行顺序与视觉上的连续并联不同；请把同组元件放在一起。`,
            locOf(rung, element),
          );
        }
      }
      if (group && !isContact(element) && element.kind !== 'CMP' && element.kind !== 'INTERLOCK') {
        add(
          errors,
          'E1005',
          'error',
          `第 ${rung.order} 梯级的并联支路内出现了 ${element.kind}（${element.address || '无地址'}）。期望支路内只有触点或比较触点，实际含非触点元件；请把线圈 / 定时器 / 计数器移到主干末端。`,
          locOf(rung, element, element.address),
        );
      }

      if (element.kind === 'INTERLOCK') {
        const target = element.interlock?.targetAddress ?? '';
        if (target && !resolveAddress(target)) {
          add(
            errors,
            'E1003',
            'error',
            `第 ${rung.order} 梯级的互锁标注目标「${target}」格式不正确。期望 I/Q/M 位地址或 T/C 实例地址（如 Q0.0、T0），实际无法解析；请修正目标地址。`,
            locOf(rung, element, target),
          );
          continue;
        }
        continue;
      }

      // 功能块调用元件没有地址，由 validateCalls() 统一检查
      if (element.kind === 'CALL') continue;

      // 引用局部变量的元件交给 typecheckLocalBody()（局部变量不占 I/Q/M 地址）
      if (touchesLocal(element, locals)) continue;

      const wordCtx: WordCheckContext = {
        errors,
        rung,
        element,
        wordReferences,
        variableByAddress,
        undecidedWarned,
      };

      // 比较触点：地址为空，操作数在 compare 里
      if (element.kind === 'CMP') {
        validateCompare(wordCtx, element.compare);
        continue;
      }

      // 运算块：地址为空，目标 / 操作数在 math 里
      if (element.kind === 'MATH') {
        validateMath(wordCtx, element.math);
        continue;
      }

      // PID 功能块：地址为 PID 实例（PID0 ~ PID7），参数在 pid 里
      if (element.kind === 'PID') {
        if (!element.address) {
          add(
            errors,
            'E1003',
            'error',
            `第 ${rung.order} 梯级的 PID 元件没有实例地址。期望 PID0 ~ PID${ADDRESS_RANGES.PID - 1}，实际为空；请补充地址。`,
            locOf(rung, element),
          );
          continue;
        }
        const resolvedPid = resolveAddress(element.address);
        if (!resolvedPid || resolvedPid.variableArea !== 'PID') {
          add(
            errors,
            'E3002',
            'error',
            `第 ${rung.order} 梯级的 PID 绑定到「${element.address}」。期望 PID 区实例（如 PID0），实际类型不匹配；请改用 PID0 ~ PID${ADDRESS_RANGES.PID - 1}。`,
            locOf(rung, element, element.address),
          );
          continue;
        }
        const canonicalPid = resolvedPid.canonical;
        if (resolvedPid.index >= ADDRESS_RANGES.PID) {
          add(
            errors,
            'E1003',
            'error',
            `第 ${rung.order} 梯级的 PID 实例「${canonicalPid}」超出容量。期望 PID0 ~ PID${ADDRESS_RANGES.PID - 1}，实际序号 ${resolvedPid.index}；请改用范围内地址。`,
            locOf(rung, element, canonicalPid),
          );
          continue;
        }
        if (!referenced.has(canonicalPid)) {
          const pidSpec = element.pid ?? DEFAULT_PID_SPEC;
          referenced.set(canonicalPid, {
            variableArea: 'PID',
            index: resolvedPid.index,
            fbTypeId: 'PID',
            pidConfig: {
              kp: pidSpec.kp,
              ki: pidSpec.ki,
              kd: pidSpec.kd,
              sampleMs: pidSpec.sampleMs,
              outMin: pidSpec.outMin,
              outMax: pidSpec.outMax,
              hasAutoInput: Boolean(pidSpec.autoInput.trim()),
            },
          });
        }
        const pidVariable = variableByAddress.get(canonicalPid);
        if (!pidVariable) {
          add(
            errors,
            'W2004',
            'warning',
            `第 ${rung.order} 梯级的 PID「${canonicalPid}」未在变量表声明。编译会隐式分配实例；建议补一条 PID 变量，便于监控整定状态。`,
            locOf(rung, element, canonicalPid),
          );
        } else if (pidVariable.type !== 'PID') {
          add(
            errors,
            'E3001',
            'error',
            `第 ${rung.order} 梯级的 PID「${canonicalPid}」在变量表中是 ${pidVariable.type} 类型。期望 PID，实际 ${pidVariable.type}；请把变量类型改为 PID，或换一个 PID 地址。`,
            locOf(rung, element, canonicalPid),
          );
        }
        validatePid(
          wordCtx,
          element,
          canonicalPid,
          pidBindings,
          (code, severity, message, loc) => add(errors, code, severity, message, loc),
        );
        continue;
      }

      if (!element.address) {
        add(
          errors,
          'E1003',
          'error',
          `第 ${rung.order} 梯级的 ${element.kind} 元件没有地址。期望填写 I/Q/M/T/C 地址，实际为空；请补充地址。`,
          locOf(rung, element),
        );
        continue;
      }

      const resolved = resolveAddress(element.address);
      if (!resolved) {
        add(
          errors,
          'E1003',
          'error',
          `第 ${rung.order} 梯级的地址「${element.address}」格式不正确。期望 I/Q/M 位地址（如 I0.0）、T/C 实例地址（如 T0）或 C0.Q 完成位，实际无法解析；请修正。`,
          locOf(rung, element, element.address),
        );
        continue;
      }

      const canonical = resolved.canonical;
      const { variableArea, index } = resolved;

      // 计数器：C 区、同址多实例、预设值 / 复位输入
      if (isCounter(element)) {
        if (variableArea !== 'C') {
          add(
            errors,
            'E3002',
            'error',
            `第 ${rung.order} 梯级的 ${element.kind} 绑定到「${canonical}」（${variableArea} 区）。期望 C 区计数器实例（如 C0），实际类型不匹配；请改用 C0 ~ C${ADDRESS_RANGES.C - 1}。`,
            locOf(rung, element, canonical),
          );
          continue;
        }
        if (resolved.member) {
          add(
            errors,
            'E1003',
            'error',
            `第 ${rung.order} 梯级的计数器实例地址「${element.address}」带了成员后缀。计数器指令只接受 C0 形式，完成位 C0.Q / 当前值 C0.CV 只能作为触点或操作数读取；请去掉后缀。`,
            locOf(rung, element, canonical),
          );
          continue;
        }
        if (index >= ADDRESS_RANGES.C) {
          add(
            errors,
            'E1003',
            'error',
            `第 ${rung.order} 梯级的计数器地址「${canonical}」超出容量。期望 ${addressRangeText('C')}，实际序号 ${index}；请改用范围内的地址。`,
            locOf(rung, element, canonical),
          );
          continue;
        }
        if (!referenced.has(canonical)) {
          referenced.set(canonical, {
            variableArea: 'C',
            index,
            fbTypeId: element.kind,
            counterPreset: typeof element.counter?.preset === 'number' ? element.counter.preset : undefined,
          });
        }
        const variable = variableByAddress.get(canonical);
        if (!variable) {
          add(
            errors,
            'W2004',
            'warning',
            `第 ${rung.order} 梯级的计数器「${canonical}」未在变量表声明。编译会隐式分配实例；建议补一条 COUNTER 变量，否则计数器当前值不会出现在变量表与远程端。`,
            locOf(rung, element, canonical),
          );
        } else if (variable.type !== 'COUNTER') {
          add(
            errors,
            'E3001',
            'error',
            `第 ${rung.order} 梯级的计数器「${canonical}」在变量表中是 ${variable.type} 类型。期望 COUNTER，实际 ${variable.type}；请把变量类型改为 COUNTER，或换一个 C 地址。`,
            locOf(rung, element, canonical),
          );
        }
        validateCounter(
          wordCtx,
          element,
          canonical,
          counterBindings,
          (code, severity, message, loc) => add(errors, code, severity, message, loc),
        );
        continue;
      }

      // 字区地址只能出现在比较 / 运算块里
      if (isWordArea(variableArea) || resolved.ref.width === 'WORD') {
        add(
          errors,
          'E9002',
          'error',
          `第 ${rung.order} 梯级的「${canonical}」是字地址，但当前元件（${element.kind}）只接受位地址。期望位元件（I/Q/M、T、C.Q），实际为字；请改用比较触点或运算块处理字变量。`,
          locOf(rung, element, canonical),
        );
        continue;
      }

      if (!referenced.has(canonical)) referenced.set(canonical, { variableArea, index });

      const capacity = ADDRESS_RANGES[variableArea];
      if (index >= capacity) {
        add(
          errors,
          'E1003',
          'error',
          `第 ${rung.order} 梯级的地址「${canonical}」超出容量。期望 ${addressRangeText(variableArea)}，实际序号 ${index}；请改用范围内的地址。`,
          locOf(rung, element, canonical),
        );
        continue;
      }

      const variable = variableByAddress.get(canonical);
      if (!variable) {
        // 对齐规则 `undefined-address`（warning），同时由分配器隐式分配存储
        add(
          errors,
          'W2004',
          'warning',
          `第 ${rung.order} 梯级的元件引用了「${canonical}」，但变量表中没有声明。编译会按 ${variableArea} 区隐式分配存储；建议在变量表补充声明，否则监控与远程写入无法解析该地址。`,
          locOf(rung, element, canonical),
        );
      }

      // C 区触点：C0 / C0.Q 读完成位；C0.CV 是字，不能当触点
      if (variableArea === 'C') {
        if (resolved.member === 'CV') {
          add(
            errors,
            'E1003',
            'error',
            `第 ${rung.order} 梯级的触点「${element.address}」使用了计数器当前值 C0.CV。C0.CV 是字（只读），不能当触点；请改用比较触点（如 C0.CV >= 10）或完成位 C0.Q。`,
            locOf(rung, element, canonical),
          );
        }
        continue;
      }

      // 字变量在 LD 视图（触点/线圈）中没有语义
      if (variable && ['WORD', 'INT', 'DINT', 'REAL'].includes(variable.type)) {
        add(
          errors,
          'E9002',
          'error',
          `第 ${rung.order} 梯级的地址「${canonical}」是 ${variable.type} 类型，但 v1 的 LD 触点/线圈只支持 BOOL 与 TIMER/COUNTER。期望布尔位元件，实际为字变量；请改用比较触点或运算块。`,
          locOf(rung, element, canonical),
        );
        continue;
      }

      if (isWrite(element)) {
        const refs = writesByAddress.get(canonical);
        const ref = { element, rung };
        if (refs) refs.push(ref);
        else writesByAddress.set(canonical, [ref]);

        if (variableArea === 'X') {
          add(
            errors,
            'E3010',
            'error',
            `第 ${rung.order} 梯级用 ${element.kind} 写输入「${canonical}」。输入映像只能由扫描头采样更新，程序写入会在下一扫描被覆盖；请改写 Q 区输出或 M 区中间继电器。`,
            locOf(rung, element, canonical),
          );
        } else if (variableArea === 'T' || variable?.type === 'TIMER') {
          add(
            errors,
            'E3002',
            'error',
            `第 ${rung.order} 梯级用 ${element.kind} 写定时器「${canonical}」。定时器只能由 TON 指令驱动，完成位只能作为触点读取；请改用 TON 元件或改接 Y/M 线圈。`,
            locOf(rung, element, canonical),
          );
        }
        continue;
      }

      if (isTimer(element)) {
        if (variableArea !== 'T') {
          add(
            errors,
            'E3002',
            'error',
            `第 ${rung.order} 梯级的 ${element.kind} 绑定到「${canonical}」（${variableArea} 区）。期望 T 区定时器实例（如 T0），实际类型不匹配；请改用 T 区地址。`,
            locOf(rung, element, canonical),
          );
        } else {
          if (variable && variable.type !== 'TIMER') {
            add(
              errors,
              'E3001',
              'error',
              `第 ${rung.order} 梯级的 ${element.kind} 目标「${canonical}」在变量表中是 ${variable.type} 类型。期望 TIMER 类型，实际 ${variable.type}；请把变量类型改为 TIMER 或改用其他 T 地址。`,
              locOf(rung, element, canonical),
            );
          }
          const preset = element.presetMs;
          if (preset === undefined) {
            add(
              errors,
              'W3003',
              'warning',
              `第 ${rung.order} 梯级的 ${element.kind}「${canonical}」没有设置预设时间。编译按 0ms 处理，定时器会在第一个扫描就输出；请设置 presetMs。`,
              locOf(rung, element, canonical),
            );
          } else if (!Number.isFinite(preset) || preset < 0 || preset > LIMITS.maxPresetMs) {
            add(
              errors,
              TIMER_PRESET_CODE[element.kind] ?? 'E3013',
              'error',
              `第 ${rung.order} 梯级的 ${element.kind}「${canonical}」预设时间 ${preset}ms 非法。期望 0 ~ ${LIMITS.maxPresetMs}ms，实际超出范围；请修正预设时间。`,
              locOf(rung, element, canonical),
            );
          }
          // TONR 的复位输入：可空，非空时必须是 I/Q/M 位地址（定时器/计数器不能当复位源）
          const resetInput = (element.resetInput ?? '').trim();
          if (resetInput) {
            const parsedReset = parseAddress(resetInput);
            if (
              !parsedReset ||
              isWordArea(parsedReset.area) ||
              parsedReset.area === 'T' ||
              parsedReset.area === 'C' ||
              parsedReset.area === 'PID'
            ) {
              add(
                errors,
                'E3023',
                'error',
                `第 ${rung.order} 梯级的 ${element.kind}「${canonical}」复位输入「${element.resetInput}」不合法。期望 I/Q/M 位地址（如 M0.1），实际无法解析或不是位地址；请修正复位输入。`,
                locOf(rung, element, resetInput.toUpperCase()),
              );
            }
          } else if (element.kind === 'TONR') {
            add(
              errors,
              'W3014',
              'warning',
              `第 ${rung.order} 梯级的 TONR「${canonical}」没有复位输入。保持型定时器到达预设后只能靠程序复位清零；建议补一个复位位地址（如 M0.1）。`,
              locOf(rung, element, canonical),
            );
          }
          const bindings = timerBindings.get(canonical);
          const binding: TimerBinding = { address: canonical, element, rung, kind: element.kind };
          if (bindings) bindings.push(binding);
          else timerBindings.set(canonical, [binding]);
          // 实例的 FB 类型跟随实际定时器种类（TON / TOF / TP / TONR），供槽位初始化使用
          const timerRef = referenced.get(canonical);
          if (!timerRef) {
            referenced.set(canonical, {
              variableArea: 'T',
              index,
              fbTypeId: element.kind,
            });
          } else if (!timerRef.fbTypeId) {
            timerRef.fbTypeId = element.kind;
          }
        }
        continue;
      }
    }

    // 梯级必须有写入元件，否则整条梯级不产生任何效果
    const hasWrite = rung.elements.some((element) => isOutput(element));
    if (!hasWrite && !rung.disabled) {
      add(
        errors,
        'E1002',
        'error',
        `第 ${rung.order} 梯级没有写入元件（线圈 / SET / RESET / TON / 计数器 / 运算块）。期望至少一个输出，实际只有触点；请补充输出元件或删除该梯级。`,
        locOf(rung),
      );
    }
  }

  // 双线圈（对齐规则 `double-coil`：多个 COIL = error，COIL 与 SET 混用 = warning）
  for (const [address, writes] of writesByAddress) {
    const coils = writes.filter((write) => write.element.kind === 'COIL');
    const sets = writes.filter((write) => write.element.kind === 'SET');
    if (coils.length >= 2) {
      const winner = coils[coils.length - 1];
      add(
        errors,
        'E2008',
        'error',
        `地址「${address}」在第 ${coils.map((write) => write.rung.order).join('、')} 梯级被 ${coils.length} 个 COIL 重复驱动。按扫描顺序以第 ${winner.rung.order} 梯级为准，前面的线圈结果会被覆盖；请合并为单一线圈或改用 SET/RESET 成对指令。`,
        locOf(winner.rung, winner.element, address),
      );
    } else if (coils.length >= 1 && sets.length >= 1) {
      const first = writes[0];
      add(
        errors,
        'W2003',
        'warning',
        `地址「${address}」同时被 COIL（第 ${coils.map((write) => write.rung.order).join('、')} 梯级）与 SET（第 ${sets.map((write) => write.rung.order).join('、')} 梯级）写入。置位后线圈仍会改写该地址；请统一写入语义，避免竞争。`,
        locOf(first.rung, first.element, address),
      );
    }
  }

  // 定时器实例重复绑定（§9.5 D-02）：TON / TOF / TP / TONR 共用 T 区，同址多实例一律拦截
  for (const [address, bindings] of timerBindings) {
    if (bindings.length < 2) continue;
    const first = bindings[0];
    add(
      errors,
      'E2007',
      'error',
      `定时器实例「${address}」被第 ${bindings.map((binding) => binding.rung.order).join('、')} 梯级的 ${bindings.length} 处定时器指令（${bindings.map((binding) => binding.kind ?? 'TON').join(' / ')}）绑定。期望每个定时器使用独立实例，实际共享同一实例会互相覆盖状态；请为每处调用改用不同的 T 地址。`,
      locOf(first.rung, first.element, address),
    );
  }

  // 计数器实例重复绑定（同址多实例）
  for (const [address, bindings] of counterBindings) {
    if (bindings.length < 2) continue;
    const first = bindings[0];
    add(
      errors,
      'E2010',
      'error',
      `计数器实例「${address}」被第 ${bindings.map((binding) => binding.rung.order).join('、')} 梯级的 ${bindings.length} 处计数器指令绑定。期望每个计数器使用独立实例，实际同址多实例会互相覆盖计数状态；请为每处调用改用不同的 C 地址。`,
      locOf(first.rung, first.element, address),
    );
  }

  // PID 实例重复绑定（PID 区独立实例区）
  for (const [address, bindings] of pidBindings) {
    if (bindings.length < 2) continue;
    const first = bindings[0];
    add(
      errors,
      'E2011',
      'error',
      `PID 实例「${address}」被第 ${bindings.map((binding) => binding.rung.order).join('、')} 梯级的 ${bindings.length} 个 PID 功能块绑定。期望每个 PID 使用独立实例，实际同址多实例会互相覆盖积分状态；请为每处调用改用不同的 PID 地址。`,
      locOf(first.rung, first.element, address),
    );
  }

  // 互锁
  checkInterlocks({ ...project, rungs }, errors, variableByAddress);

  return { errors, timerBindings, counterBindings, pidBindings, referenced, wordReferences, variableByAddress };
}

/** 元件的任一操作数字段是否引用了本 POU 的局部变量 */
function touchesLocal(element: LadderElement, locals: Set<string>): boolean {
  if (locals.size === 0) return false;
  const hit = (raw: string | undefined): boolean => {
    if (!raw) return false;
    const designator = parseDesignator(raw);
    return Boolean(designator && locals.has(designator.root.toUpperCase()));
  };
  if (hit(element.address)) return true;
  if (element.compare && (hit(element.compare.left) || hit(element.compare.right))) return true;
  if (element.math && (hit(element.math.dst) || hit(element.math.a) || hit(element.math.b))) return true;
  if (element.counter && typeof element.counter.preset === 'string' && hit(element.counter.preset)) return true;
  if (element.counter && hit(element.counter.reset)) return true;
  if (element.resetInput && hit(element.resetInput)) return true;
  if (element.pid && (hit(element.pid.pv) || hit(element.pid.sp) || hit(element.pid.mv) || hit(element.pid.autoInput) || hit(element.pid.manual))) return true;
  if (element.call) {
    const all = [...Object.values(element.call.inputs), ...Object.values(element.call.outputs)];
    if (all.some((raw) => hit(raw))) return true;
  }
  return false;
}

/* ---------------- 多 POU：局部变量 / 调用 / 递归 ---------------- */

function mergeInto(target: TypecheckResult, source: TypecheckResult): void {
  target.errors.push(...source.errors);
  const mergeList = <T>(into: Map<string, T[]>, from: Map<string, T[]>) => {
    for (const [key, list] of from) {
      const existing = into.get(key);
      if (existing) existing.push(...list);
      else into.set(key, [...list]);
    }
  };
  mergeList(target.timerBindings, source.timerBindings);
  mergeList(target.counterBindings, source.counterBindings);
  mergeList(target.pidBindings, source.pidBindings);
  for (const [key, value] of source.referenced) if (!target.referenced.has(key)) target.referenced.set(key, value);
  for (const [key, value] of source.wordReferences) {
    const existing = target.wordReferences.get(key);
    if (!existing) target.wordReferences.set(key, value);
    else {
      existing.elementIds.push(...value.elementIds.filter((id) => !existing.elementIds.includes(id)));
      if (value.access === 'write') existing.access = 'write';
    }
  }
  for (const [key, value] of source.variableByAddress) if (!target.variableByAddress.has(key)) target.variableByAddress.set(key, value);
}

/** 局部符号解析（大小写不敏感；支持 buf[3] / recipe.temp 的根名） */
function localOf(scope: { bindings: Map<string, { name: string; type: string; kind: string; fbType?: string; section: string }> } | undefined, raw: string) {
  if (!scope) return undefined;
  const designator = parseDesignator(raw);
  if (!designator) return undefined;
  return scope.bindings.get(designator.root.toUpperCase());
}

/** 引脚绑定是否像「位」 */
function looksBoolBinding(raw: string): boolean {
  const text = raw.trim();
  if (!text) return true;
  if (/^[+-]?\d+$/.test(text)) return text === '0' || text === '1';
  const parsed = parseAddress(text);
  if (!parsed) return false;
  if (isWordArea(parsed.area)) return false;
  return true;
}

/** 引脚绑定是否像「数值 / 字」 */
function looksNumericBinding(raw: string): boolean {
  const text = raw.trim();
  if (!text) return true;
  if (/^[+-]?\d+(\.\d+)?$/.test(text)) return true;
  const parsed = parseAddress(text);
  if (!parsed) return false;
  return isWordArea(parsed.area) || parsed.area === 'T' || parsed.area === 'C';
}

/* ---------------- 数组 / UDT 设计ator 检查 ---------------- */

type DesignatorCheck =
  | { local: false }
  | {
      local: true;
      ok: boolean;
      code?: string;
      message?: string;
      binding?: LocalBinding;
      resolved?: ReturnType<typeof resolveDesignator>;
    };

/** 检查 `buf[3]` / `recipe.temp` / `recipes[i].temp` 这类局部设计ator */
function checkLocalDesignator(
  scope: PouScope | undefined,
  raw: string,
  role: string,
  expect: 'bool' | 'numeric' | 'any',
  writable: boolean,
): DesignatorCheck {
  if (!scope) return { local: false };
  const designator = parseDesignator(raw);
  if (!designator) return { local: false };
  const binding = scope.bindings.get(designator.root.toUpperCase());
  if (!binding) return { local: false };
  if (designator.accesses.length === 0) return { local: false };
  if (binding.kind === 'instance') {
    return { local: true, ok: false, code: 'E6016', message: `${role}「${raw}」引用了功能块实例「${binding.name}」的成员。实例只通过 CALL 元件或调用语句访问；请改用实例引脚。`, binding };
  }
  const element = binding.dataType ?? elementaryInfo(binding.type);
  const resolved = resolveDesignator(binding.name, element, binding.array, designator);
  if (resolved.error) {
    return { local: true, ok: false, code: resolved.error.code, message: `${role}「${raw}」：${resolved.error.message}`, binding, resolved };
  }
  if (resolved.array) {
    return { local: true, ok: false, code: 'E6028', message: `${role}「${raw}」指向整个数组，缺少下标。请写成 ${raw}[${resolved.array.lower}] 形式。`, binding, resolved };
  }
  if (resolved.type.kind === 'udt') {
    return { local: true, ok: false, code: 'E6029', message: `${role}「${raw}」指向 UDT「${resolved.type.name}」整体。请继续写到具体字段（如 ${raw}.字段名）。`, binding, resolved };
  }
  if (expect === 'bool' && resolved.type.name !== 'BOOL') {
    return { local: true, ok: false, code: 'E6014', message: `${role}「${raw}」类型为 ${resolved.type.name}。期望 BOOL；请改用比较触点或运算块。`, binding, resolved };
  }
  if (expect === 'numeric' && (resolved.type.name === 'BOOL')) {
    return { local: true, ok: false, code: 'E6014', message: `${role}「${raw}」类型为 BOOL。期望 INT / DINT / REAL / TIME / WORD；请修正变量类型。`, binding, resolved };
  }
  if (!writable && binding.section === 'VAR_TEMP') {
    return { local: true, ok: true, binding, resolved };
  }
  return { local: true, ok: true, binding, resolved };
}

/** 全局数组声明检查（编译期前置；allocate 还会做容量检查） */
function validateGlobalVariables(project: LadderProject, types: Map<string, DataTypeInfo>, errors: CompileError[]): void {
  for (const variable of project.variables) {
    if (types.has(variable.type.toUpperCase())) {
      add(
        errors,
        'E6025',
        'error',
        `全局变量「${variable.address}」的类型「${variable.type}」是 UDT。全局 UDT 变量不支持；请在 POU 局部变量表声明（作为 FB 字段 / 实例区数据）。`,
        { address: variable.address },
      );
      continue;
    }
    if (!variable.array) continue;
    const { lower, upper } = variable.array;
    if (!Number.isFinite(lower) || !Number.isFinite(upper) || lower > upper) {
      add(
        errors,
        'E6023',
        'error',
        `全局数组「${variable.address}」的上下界 ${lower}..${upper} 非法。期望下界 ≤ 上界；请修正变量表。`,
        { address: variable.address },
      );
      continue;
    }
    const bitArea = variable.area === 'X' || variable.area === 'Y' || variable.area === 'M';
    const wordArea = variable.area === 'IW' || variable.area === 'QW' || variable.area === 'MW';
    if (bitArea && variable.type !== 'BOOL') {
      add(errors, 'E6024', 'error', `位区数组「${variable.address}」的元素类型必须是 BOOL，实际为 ${variable.type}。请改到字区或把元素类型改为 BOOL。`, { address: variable.address });
    } else if (wordArea && !['INT', 'DINT', 'REAL', 'TIME', 'WORD'].includes(variable.type)) {
      add(errors, 'E6024', 'error', `字区数组「${variable.address}」的元素类型必须是 INT / DINT / REAL / TIME / WORD，实际为 ${variable.type}。请修正类型。`, { address: variable.address });
    } else if (!bitArea && !wordArea) {
      add(errors, 'E6024', 'error', `全局数组「${variable.address}」只能声明在 I/Q/M 位区或 IW/QW/MW 字区。`, { address: variable.address });
    }
  }
}

/** 扫一个 POU 的梯形图元件，校验其中引用的局部数组 / UDT 设计ator */
function validateElementDesignators(
  pou: Pou,
  scope: PouScope | undefined,
  errors: CompileError[],
): void {
  if (!scope) return;
  const issue = (code: string, message: string, rung: Rung, element: LadderElement) => {
    errors.push({ code, severity: 'error', message, pouId: pou.id, pouName: pou.name, rungId: rung.id, rungOrder: rung.order, elementId: element.id, address: element.address });
  };
  const check = (raw: string, role: string, expect: 'bool' | 'numeric' | 'any', rung: Rung, element: LadderElement) => {
    const result = checkLocalDesignator(scope, raw, role, expect, true);
    if (result.local && !result.ok) {
      issue(result.code ?? 'E6029', result.message ?? `${role}「${raw}」不合法。`, rung, element);
    } else if (result.local && result.ok && result.resolved?.dynamicIndex) {
      issue(
        'E6028',
        `${role}「${raw}」包含运行期下标。梯形图元件地址只支持常量下标（如 ${raw.replace(/\[[^\]]*\]/, '[0]')}）；变量下标请在 ST 体中使用。`,
        rung,
        element,
      );
    }
  };
  for (const rung of pou.rungs) {
    for (const element of rung.elements) {
      if (element.kind === 'INTERLOCK' || element.kind === 'CALL') continue;
      check(element.address, `${element.kind} 地址`, 'bool', rung, element);
      if (element.compare) {
        check(element.compare.left, '比较左操作数', 'numeric', rung, element);
        check(element.compare.right, '比较右操作数', 'numeric', rung, element);
      }
      if (element.math) {
        check(element.math.dst, '运算目标', 'numeric', rung, element);
        check(element.math.a, '运算操作数 a', 'numeric', rung, element);
        if (!isUnaryMathOperator(element.math.op)) check(element.math.b, '运算操作数 b', 'numeric', rung, element);
      }
      if (element.counter) {
        if (typeof element.counter.preset === 'string') check(element.counter.preset, '计数器预设值', 'numeric', rung, element);
        if (element.counter.reset) check(element.counter.reset, '计数器复位输入', 'bool', rung, element);
      }
      if (element.resetInput) check(element.resetInput, 'TONR 复位输入', 'bool', rung, element);
      if (element.pid) {
        check(element.pid.pv, 'PID PV', 'numeric', rung, element);
        check(element.pid.sp, 'PID SP', 'numeric', rung, element);
        check(element.pid.mv, 'PID MV', 'numeric', rung, element);
        check(element.pid.autoInput, 'PID 自动位', 'bool', rung, element);
        check(element.pid.manual, 'PID 手动值', 'numeric', rung, element);
      }
    }
  }
}

/**
 * 多 POU 语义 + 类型检查入口。
 *
 * 分三层：
 * 1. PROGRAM 体沿用单程序检查（按 POU 逐个跑，诊断补 pouId）；
 * 2. FUNCTION_BLOCK 体做「局部符号 / 类型 / 输出」检查（不占 I/Q/M 的写法在这里落地）；
 * 3. 跨 POU：CALL 的实例 / FB 类型 / 引脚校验 + 递归与调用深度。
 */
export function typecheckProject(project: LadderProject): TypecheckResult {
  const norm = normalizeProjectPous(project);
  const pous = norm.pous!;
  const result: TypecheckResult = {
    errors: [],
    timerBindings: new Map(),
    counterBindings: new Map(),
    pidBindings: new Map(),
    referenced: new Map(),
    wordReferences: new Map(),
    variableByAddress: new Map(),
  };

  const layout = buildProjectLayout(norm);
  // 类型定义错误（重名 / 递归 / 未定义字段类型 / 数组边界）在这里统一报告一次
  const typeTable = buildDataTypeTable(norm);
  result.errors.push(...typeTable.errors);
  validateGlobalVariables(norm, typeTable.types, result.errors);
  // 布局阶段诊断（E6003 实例嵌套环 / E6005 未定义类型 / E6006 重名 / E6011 重复 / E6012 名称像地址）
  result.errors.push(...layout.errors);
  // ST 分析与 LD 分析共用全局变量地址表
  for (const variable of norm.variables) {
    if (!result.variableByAddress.has(variable.address)) result.variableByAddress.set(variable.address, variable);
  }

  const localsOf = (pouId: string): Set<string> => {
    const scope = layout.scopes.get(pouId);
    return new Set(scope ? [...scope.bindings.keys()] : []);
  };

  // POU 名称唯一性（编译器兜底，UI 也会阻止重名）
  const seenNames = new Map<string, string>();
  for (const pou of pous) {
    const key = pou.name.trim().toUpperCase();
    if (seenNames.has(key)) {
      add(result.errors, 'E6007', 'error', `POU 名称「${pou.name}」重复（${seenNames.get(key)} 与 ${pou.id}）。期望每个 POU 名称唯一；请重命名其中一个。`, {});
    } else {
      seenNames.set(key, pou.id);
    }
  }

  for (const pou of pous) {
    const scope = layout.scopes.get(pou.id) ?? null;
    if (pouBodyKind(pou) === 'st') {
      // ST 体：语法 / 语义 / 类型检查走 st/analyze；不再扫描保留的梯级
      if (pou.kind === 'FUNCTION' && !pou.returnType) {
        add(result.errors, 'E7009', 'error', `函数「${pou.name}」缺少返回类型。请在 POU 上设置 returnType（BOOL / INT / DINT / REAL / TIME / WORD）。`, { pouId: pou.id, pouName: pou.name });
      }
      if (pou.kind === 'FUNCTION' && scope === null) {
        // FUNCTION 不分配实例区，analyze 用变量表构造临时符号视图
      }
      const analysis = analyzeStPou(norm, pou, scope, result.variableByAddress);
      result.errors.push(...analysis.errors);
      for (const [key, value] of analysis.referenced) {
        if (!result.referenced.has(key)) result.referenced.set(key, value);
      }
      for (const [key, value] of analysis.wordReferences) {
        const existing = result.wordReferences.get(key);
        if (!existing) {
          result.wordReferences.set(key, value);
        } else {
          if (value.access === 'write') existing.access = 'write';
          for (const id of value.elementIds) {
            if (!existing.elementIds.includes(id)) existing.elementIds.push(id);
          }
        }
      }
      continue;
    }
    if (pou.kind === 'PROGRAM') {
      const sub = typecheckProgramBody(norm, pou, localsOf(pou.id));
      for (const error of sub.errors) {
        result.errors.push({ ...error, pouId: pou.id, pouName: pou.name });
      }
      mergeInto(result, sub);
      typecheckLocalBody(norm, pou, result, layout);
      validateElementDesignators(pou, layout.scopes.get(pou.id), result.errors);
    } else if (pou.kind === 'FUNCTION_BLOCK') {
      typecheckLocalBody(norm, pou, result, layout);
      validateElementDesignators(pou, layout.scopes.get(pou.id), result.errors);
    } else {
      add(
        result.errors,
        'W6001',
        'warning',
        `函数「${pou.name}」的体是梯形图，本阶段只登记但不编译。ST 调用会报 E7010；请把函数切换为 ST 体并给返回值赋值。`,
        { pouId: pou.id, pouName: pou.name },
      );
    }
  }

  validateCalls(norm, result);

  return result;
}

/** POU 体内的局部符号检查（PROGRAM 与 FUNCTION_BLOCK 共用） */
function typecheckLocalBody(
  _project: LadderProject,
  pou: Pou,
  result: TypecheckResult,
  layout: ReturnType<typeof buildProjectLayout>,
): void {
  const scope = layout.scopes.get(pou.id);
  const bindings = scope?.bindings;
  if (!bindings) return;
  const error = (code: string, message: string, rung: Rung, element?: LadderElement) => {
    result.errors.push({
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

  for (const rung of pou.rungs) {
    if (rung.elements.length > LIMITS.maxElementsPerRung) {
      error(
        'E4005',
        `${pou.name} 第 ${rung.order} 梯级有 ${rung.elements.length} 个元件，超过上限 ${LIMITS.maxElementsPerRung}。请拆分为多个梯级。`,
        rung,
      );
    }
    for (const element of rung.elements) {
      if (element.kind === 'INTERLOCK') {
        const target = element.interlock?.targetAddress ?? '';
        if (target && !resolveAddress(target) && !localOf({ bindings: bindings! }, target)) {
          error('E1003', `${pou.name} 第 ${rung.order} 梯级的互锁目标「${target}」无法解析为地址或局部变量。`, rung, element);
        }
        continue;
      }
      if (element.kind === 'CALL') continue;

      if (element.kind === 'CMP') {
        for (const [role, raw] of [
          ['左', element.compare?.left ?? ''],
          ['右', element.compare?.right ?? ''],
        ] as const) {
          const local = localOf({ bindings: bindings! }, raw);
          const ok = local ? local.kind !== 'instance' : Boolean(validateWordOperand(raw, { allowConst: true }).ok);
          if (!ok) {
            error('E6018', `${pou.name} 第 ${rung.order} 梯级的比较${role}操作数「${raw}」未声明。期望局部变量或字地址；请在 POU 局部变量表声明。`, rung, element);
          }
        }
        continue;
      }

      if (element.kind === 'MATH') {
        const dst = element.math?.dst ?? '';
        const dstLocal = localOf({ bindings: bindings! }, dst);
        const dstOk = dstLocal ? dstLocal.kind !== 'instance' && dstLocal.type !== 'BOOL' : validateWordOperand(dst, { allowConst: false, writable: true }).ok;
        if (!dstOk) {
          error('E6018', `${pou.name} 第 ${rung.order} 梯级的运算目标「${dst}」不可写。期望 INT/DINT/REAL/WORD 局部变量或字地址；请修正。`, rung, element);
        }
        for (const raw of [element.math?.a ?? '', isUnaryMathOperator(element.math?.op ?? 'MOV') ? '' : element.math?.b ?? '']) {
          if (!raw) continue;
          const local = localOf({ bindings: bindings! }, raw);
          const ok = local ? local.kind !== 'instance' : Boolean(validateWordOperand(raw, { allowConst: true }).ok);
          if (!ok) {
            error('E6018', `${pou.name} 第 ${rung.order} 梯级的运算操作数「${raw}」未声明。期望局部变量、字地址或常数；请修正。`, rung, element);
          }
        }
        continue;
      }

      if (!element.address) {
        error('E1003', `${pou.name} 第 ${rung.order} 梯级的 ${element.kind} 元件没有地址。期望局部变量名或 I/Q/M 地址；请补充。`, rung, element);
        continue;
      }

      const local = localOf({ bindings: bindings! }, element.address);
      const addressDesignator = parseDesignator(element.address);
      if (local && addressDesignator && addressDesignator.accesses.length > 0) {
        // 数组元素 / UDT 字段的类型检查由 validateElementDesignators() 统一完成
        continue;
      }
      if (!local) {
        const resolved = resolveAddress(element.address);
        if (!resolved) {
          error(
            'E6018',
            `${pou.name} 第 ${rung.order} 梯级的「${element.address}」既不是已声明的局部变量，也不是合法地址。期望局部符号（在 POU 变量表声明）或 I/Q/M/T/C 地址；请补声明。`,
            rung,
            element,
          );
          continue;
        }
        if (isWordArea(resolved.variableArea) || resolved.ref.width === 'WORD') {
          error('E9002', `${pou.name} 第 ${rung.order} 梯级的「${element.address}」是字地址，不能直接当触点 / 线圈。请改用比较触点或运算块。`, rung, element);
          continue;
        }
        continue;
      }

      const isTimerKind = TIMER_KINDS.includes(element.kind);
      const isCounterKind = COUNTER_KINDS.includes(element.kind);
      if (isTimerKind || isCounterKind || element.kind === 'PID') {
        const expected = element.kind === 'PID' ? 'PID' : isTimerKind ? 'TIMER' : 'COUNTER';
        if (local.kind !== 'instance') {
          error('E6014', `${pou.name} 第 ${rung.order} 梯级的 ${element.kind}「${element.address}」是 ${local.type} 标量变量。期望实例变量（类型 ${element.kind}）；请在局部变量表声明「${element.address} : ${expected === 'PID' ? 'PID' : element.kind}」。`, rung, element);
          continue;
        }
        const instanceType = (local.fbType ?? local.type).toUpperCase();
        const expectedTypes: string[] =
          element.kind === 'PID' ? ['PID'] : isTimerKind ? ['TON', 'TOF', 'TP', 'TONR'] : ['CTU', 'CTD', 'CTUD'];
        if (!expectedTypes.includes(instanceType)) {
          error('E6014', `${pou.name} 第 ${rung.order} 梯级的 ${element.kind} 绑定到实例「${element.address}」（类型 ${instanceType}）。期望 ${expectedTypes.join(' / ')}；请修正实例类型。`, rung, element);
        }
        if (element.kind === 'TONR' && (element.resetInput ?? '').trim()) {
          const raw = (element.resetInput ?? '').trim();
          if (!localOf({ bindings: bindings! }, raw) && !resolveAddress(raw)) {
            error('E3023', `${pou.name} 第 ${rung.order} 梯级的 TONR 复位输入「${raw}」未声明。期望局部变量或 I/Q/M 位地址；请修正。`, rung, element);
          }
        }
        continue;
      }

      if (local.kind === 'instance') {
        error('E6016', `${pou.name} 第 ${rung.order} 梯级的「${element.address}」是功能块实例，不能直接当触点或线圈。请改用实例的输入 / 输出引脚（通过 CALL 元件绑定）。`, rung, element);
        continue;
      }
      if (local.type !== 'BOOL') {
        error('E6014', `${pou.name} 第 ${rung.order} 梯级的「${element.address}」类型为 ${local.type}。触点 / 线圈只接受 BOOL；请改用比较触点或运算块。`, rung, element);
        continue;
      }
      if (element.kind === 'SET' || element.kind === 'RESET' || element.kind === 'COIL') {
        if (local.section === 'VAR_INPUT') {
          result.errors.push({
            code: 'W6002',
            severity: 'warning',
            message: `${pou.name} 第 ${rung.order} 梯级用 ${element.kind} 写 VAR_INPUT「${element.address}」。输入由调用方绑定，程序内改写会在下次调用被覆盖；建议改用 VAR_OUTPUT 或 VAR。`,
            pouId: pou.id,
            pouName: pou.name,
            rungId: rung.id,
            rungOrder: rung.order,
            elementId: element.id,
          });
        }
      }
    }
  }
}

/** CALL 元件校验 + 递归 / 调用深度检查 */
function validateCalls(project: LadderProject, result: TypecheckResult): void {
  const pous = getPous(project);
  const userFbs = new Map<string, Pou>();
  for (const pou of pous) {
    if (pou.kind === 'FUNCTION_BLOCK') userFbs.set(pou.name.trim().toUpperCase(), pou);
  }
  const functions = new Set(pous.filter((pou) => pou.kind === 'FUNCTION').map((pou) => pou.name.toUpperCase()));
  const layout = buildProjectLayout(project);
  /** caller POU id → callee FB 名称（小写）集合 */
  const edges = new Map<string, Set<string>>();

  for (const pou of pous) {
    if (pouBodyKind(pou) === 'st') continue;
    const scope = layout.scopes.get(pou.id);
    const bindings = scope?.bindings;
    for (const rung of pou.rungs) {
      for (const element of rung.elements) {
        if (element.kind !== 'CALL') continue;
        const push = (code: string, message: string) => {
          result.errors.push({
            code,
            severity: 'error',
            message,
            pouId: pou.id,
            pouName: pou.name,
            rungId: rung.id,
            rungOrder: rung.order,
            elementId: element.id,
          });
        };
        const spec = element.call;
        if (!spec || !spec.instance.trim() || !spec.fbType.trim()) {
          push('E6008', `${pou.name} 第 ${rung.order} 梯级的调用元件缺少「实例名 : FB 类型」。期望例如「MyTimer : TON」；请补全。`);
          continue;
        }
        const fbName = spec.fbType.trim().toUpperCase();
        if (functions.has(fbName)) {
          push('E6019', `${pou.name} 第 ${rung.order} 梯级调用了函数「${spec.fbType}」。本阶段 FUNCTION 体不参与编译；请改用 FUNCTION_BLOCK。`);
          continue;
        }
        const fbPou = userFbs.get(fbName);
        if (!fbPou && !isBuiltinFbType(fbName)) {
          push('E6016', `${pou.name} 第 ${rung.order} 梯级的调用目标「${spec.fbType}」未定义。期望内建 FB（TON/TOF/TP/TONR/CTU/CTD/CTUD/PID）或已定义的 FUNCTION_BLOCK；请先创建。`);
          continue;
        }
        // 递归：记录调用边
        const set = edges.get(pou.id) ?? new Set<string>();
        if (fbPou) set.add(fbPou.id);
        edges.set(pou.id, set);

        const instance = localOf({ bindings: bindings! }, spec.instance);
        if (!instance || instance.kind !== 'instance') {
          push('E6009', `${pou.name} 第 ${rung.order} 梯级的实例「${spec.instance}」未在局部变量表声明为功能块实例。期望一条「${spec.instance} : ${spec.fbType}」声明；请先声明实例。`);
          continue;
        }
        const instanceType = (instance.fbType ?? instance.type).toUpperCase();
        if (instanceType !== fbName) {
          push('E6010', `${pou.name} 第 ${rung.order} 梯级的实例「${spec.instance}」声明为 ${instanceType}，但调用写的是 ${spec.fbType}。期望一致；请修正其中一处。`);
          continue;
        }

        // 引脚：必须存在，绑定类型要匹配
        const pins: Array<{ name: string; direction: 'IN' | 'OUT'; type: string }> = [];
        if (fbPou) {
          for (const variable of fbPou.variables) {
            if (variable.section === 'VAR_INPUT') pins.push({ name: variable.name, direction: 'IN', type: variable.type.toUpperCase() });
            else if (variable.section === 'VAR_OUTPUT') pins.push({ name: variable.name, direction: 'OUT', type: variable.type.toUpperCase() });
          }
        } else {
          const def = builtinFbType(fbName)!;
          pins.push(...def.pins.map((pin) => ({ name: pin.name, direction: pin.direction, type: pin.type })));
        }
        for (const pin of pins) {
          const raw = (pin.direction === 'IN' ? spec.inputs[pin.name] : spec.outputs[pin.name]) ?? '';
          const text = raw.trim();
          if (!text) continue;
          const local = localOf({ bindings: bindings! }, text);
          const isDesignator = (parseDesignator(text)?.accesses.length ?? 0) > 0;
          if (isDesignator) continue; // 由 validateElementDesignators() 校验数组元素 / UDT 字段类型
          if (pin.type === 'BOOL') {
            const ok = local ? local.kind !== 'instance' && local.type === 'BOOL' : looksBoolBinding(text);
            if (!ok) {
              push('E6014', `${pou.name} 第 ${rung.order} 梯级调用 ${spec.instance}.${pin.name} 需要 BOOL，实际绑定「${text}」。期望 I/Q/M 位地址、BOOL 局部变量或 0/1；请修正。`);
            }
          } else {
            const ok = local
              ? local.kind !== 'instance' && local.type !== 'BOOL'
              : looksNumericBinding(text);
            if (!ok) {
              push('E6014', `${pou.name} 第 ${rung.order} 梯级调用 ${spec.instance}.${pin.name} 需要 ${pin.type}，实际绑定「${text}」。期望字地址、数值常数或数值局部变量；请修正。`);
            }
          }
        }
      }
    }
  }

  // 递归检测（DFS 三色）
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  let reported = false;
  const dfs = (pouId: string): void => {
    state.set(pouId, 1);
    stack.push(pouId);
    for (const next of edges.get(pouId) ?? []) {
      if (state.get(next) === 1) {
        if (!reported) {
          reported = true;
          const cycleStart = stack.indexOf(next);
          const cycle = [...stack.slice(cycleStart), next].map((id) => pous.find((pou) => pou.id === id)?.name ?? id);
          result.errors.push({
            code: 'E6001',
            severity: 'error',
            message: `检测到递归调用：${cycle.join(' → ')}。功能块调用不允许成环（实例数据无法分配）；请拆掉其中一条调用或把共用逻辑抽成无环的 FB。`,
            pouId,
          });
        }
      } else if (!state.has(next)) {
        dfs(next);
      }
    }
    stack.pop();
    state.set(pouId, 2);
  };
  for (const pou of pous) if (!state.has(pou.id)) dfs(pou.id);

  // 调用深度（静态最长链，从 PROGRAM 出发）
  const depthOf = new Map<string, number>();
  const depth = (pouId: string, visiting: Set<string>): number => {
    if (depthOf.has(pouId)) return depthOf.get(pouId)!;
    if (visiting.has(pouId)) return 0;
    visiting.add(pouId);
    let max = 1;
    for (const next of edges.get(pouId) ?? []) {
      max = Math.max(max, 1 + depth(next, visiting));
    }
    visiting.delete(pouId);
    depthOf.set(pouId, max);
    return max;
  };
  for (const pou of pous) {
    if (pou.kind !== 'PROGRAM') continue;
    const value = depth(pou.id, new Set());
    if (value > MAX_CALL_DEPTH) {
      result.errors.push({
        code: 'E6002',
        severity: 'error',
        message: `${pou.name} 的调用链深度 ${value} 超过上限 ${MAX_CALL_DEPTH}。期望不超过 ${MAX_CALL_DEPTH} 层；请拆解嵌套或把深层逻辑合并。`,
        pouId: pou.id,
        pouName: pou.name,
      });
    }
  }
}

export function hasErrors(errors: CompileError[]): boolean {
  return errors.some((error) => error.severity === 'error');
}
