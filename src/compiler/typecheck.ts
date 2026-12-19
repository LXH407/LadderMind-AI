/**
 * 编译前端的语义与类型检查（对应编译流水线 ②③）。
 *
 * 只读项目模型，不 import 规则引擎（`src/rules/**`），避免 `compiler → rules` 的反向依赖；
 * 但判定口径与规则引擎保持一致（见各条注释里的"对齐规则"）。
 *
 * 产出：诊断列表 + 定时器 / 计数器实例绑定表 + 元件引用地址集合（供分配器使用）。
 */
import { LIMITS } from '../constants/limits';
import type {
  CompareSpec,
  LadderElement,
  LadderProject,
  MathSpec,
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
  isWordArea,
  parseAddress,
  validateWordOperand,
  type WordOperandParsed,
} from '../utils/address';
import { resolveAddress } from '../ir/addressSpace';
import type { CompileError, Severity, TypeRef } from '../ir/types';

const CONTACT_KINDS: ReadonlyArray<LadderElement['kind']> = ['NO', 'NC'];
const WRITE_KINDS: ReadonlyArray<LadderElement['kind']> = ['COIL', 'SET', 'RESET'];
const COUNTER_KINDS: ReadonlyArray<LadderElement['kind']> = ['CTU', 'CTD', 'CTUD'];

export interface TimerBinding {
  address: string;
  element: LadderElement;
  rung: Rung;
}

export interface ReferencedAddress {
  /** 项目内部区（X / Y / M / T / C） */
  variableArea: VariableArea;
  index: number;
  /** 计数器实例的内建 FB 类型（CTU / CTD / CTUD） */
  fbTypeId?: string;
  /** 计数器常数预设值（字地址预设由指令操作数运行期给出） */
  counterPreset?: number;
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
  /** T 地址 → 绑定它的 TON 元件；>1 说明同一实例被重复占用（E2007） */
  timerBindings: Map<string, TimerBinding[]>;
  /** C 地址 → 绑定它的计数器元件；>1 报 E2010 */
  counterBindings: Map<string, TimerBinding[]>;
  /** 元件引用到的全部规范地址（含变量表未声明的隐式地址） */
  referenced: Map<string, ReferencedAddress>;
  /** 字地址 → 引用聚合（MW0 / IW0 / QW0） */
  wordReferences: Map<string, WordReference>;
  variableByAddress: Map<string, Variable>;
}

interface IssueLoc {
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

/** 会产生写入效果的元件（用于「梯级必须有输出」判定） */
function isOutput(element: LadderElement): boolean {
  return isWrite(element) || element.kind === 'TON' || isCounter(element) || element.kind === 'MATH';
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
      `第 ${ctx.rung.order} 梯级的运算块运算符「${spec?.op ?? '空'}」不合法。期望 ADD / SUB / MUL / DIV / MOV 之一；请重新选择运算符。`,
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
  const b = spec.op === 'MOV' ? null : checkWordOperand(ctx, spec.b, '运算操作数 b', { allowConst: true });
  if (!dst || !a) return;
  if (spec.op !== 'MOV' && !b) return;

  // 除零：常量 0 在编译期直接拦截（运行期变量为 0 由 R1001 诊断）
  if (spec.op === 'DIV' && b?.kind === 'const' && Number(b.value) === 0) {
    add(
      ctx.errors,
      'E3020',
      'error',
      `第 ${ctx.rung.order} 梯级的 DIV 除数为常数 0。除零在 PLC 上会触发运算异常；请改用非零常数或先判断除数（如 MW1 <> 0）。`,
      locOf(ctx.rung, ctx.element),
    );
  }

  // 常量折叠溢出：只有两侧都是常数时才能在编译期确定
  if (spec.op !== 'MOV' && a.kind === 'const' && b?.kind === 'const') {
    const left = Number(a.value);
    const right = Number(b.value);
    const folded =
      spec.op === 'ADD' ? left + right : spec.op === 'SUB' ? left - right : spec.op === 'MUL' ? left * right : left / right;
    const dstType = dst.kind === 'word' ? wordTypeOf(ctx, dst.area as WordArea, dst.index ?? 0) : null;
    const typeId = dstType?.kind === 'elementary' ? dstType.id : null;
    const range = typeId === 'INT' ? INT_RANGE : typeId === 'DINT' ? DINT_RANGE : null;
    if (
      Number.isFinite(folded) &&
      ((range && (folded < range.min || folded > range.max)) ||
        (spec.op === 'MUL' && Math.abs(folded) > Number.MAX_SAFE_INTEGER))
    ) {
      add(
        ctx.errors,
        'E3021',
        'error',
        `第 ${ctx.rung.order} 梯级的常量运算 ${left} ${spec.op} ${right} = ${folded} 超出目标地址类型范围。期望 ${typeId ?? 'DINT'} 范围内的值，实际溢出；请改用更大的类型（DINT / REAL）或修正常量。`,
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

/**
 * 语义 + 类型检查。返回的诊断里 `error` 会中止后续阶段（不产出可执行 IR）。
 */
export function typecheckProject(project: LadderProject): TypecheckResult {
  const errors: CompileError[] = [];
  const variableByAddress = new Map<string, Variable>();
  const duplicateRows = new Map<string, number[]>();
  const referenced = new Map<string, ReferencedAddress>();
  const wordReferences = new Map<string, WordReference>();
  const timerBindings = new Map<string, TimerBinding[]>();
  const counterBindings = new Map<string, TimerBinding[]>();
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

  if (project.rungs.length === 0) {
    add(errors, 'E1001', 'error', '项目没有任何梯级。期望至少一个梯级（含写入元件），实际为空；请先添加梯级或导入示例场景。');
  }

  for (const rung of project.rungs) {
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

      if (element.kind === 'TON') {
        if (variableArea !== 'T') {
          add(
            errors,
            'E3002',
            'error',
            `第 ${rung.order} 梯级的 TON 绑定到「${canonical}」（${variableArea} 区）。期望 T 区定时器实例（如 T0），实际类型不匹配；请改用 T 区地址。`,
            locOf(rung, element, canonical),
          );
        } else {
          if (variable && variable.type !== 'TIMER') {
            add(
              errors,
              'E3001',
              'error',
              `第 ${rung.order} 梯级的 TON 目标「${canonical}」在变量表中是 ${variable.type} 类型。期望 TIMER 类型，实际 ${variable.type}；请把变量类型改为 TIMER 或改用其他 T 地址。`,
              locOf(rung, element, canonical),
            );
          }
          const preset = element.presetMs;
          if (preset === undefined) {
            add(
              errors,
              'W3003',
              'warning',
              `第 ${rung.order} 梯级的 TON「${canonical}」没有设置预设时间。编译按 0ms 处理，定时器会在第一个扫描就导通；请设置 presetMs。`,
              locOf(rung, element, canonical),
            );
          } else if (preset < 0 || preset > LIMITS.maxPresetMs) {
            add(
              errors,
              'E3013',
              'error',
              `第 ${rung.order} 梯级的 TON「${canonical}」预设时间 ${preset}ms 非法。期望 0 ~ ${LIMITS.maxPresetMs}ms，实际超出范围；请修正预设时间。`,
              locOf(rung, element, canonical),
            );
          }
          const bindings = timerBindings.get(canonical);
          const binding: TimerBinding = { address: canonical, element, rung };
          if (bindings) bindings.push(binding);
          else timerBindings.set(canonical, [binding]);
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

  // 定时器实例重复绑定（§9.5 D-02）
  for (const [address, bindings] of timerBindings) {
    if (bindings.length < 2) continue;
    const first = bindings[0];
    add(
      errors,
      'E2007',
      'error',
      `定时器实例「${address}」被第 ${bindings.map((binding) => binding.rung.order).join('、')} 梯级的 ${bindings.length} 处 TON 绑定。期望每个 TON 使用独立实例，实际共享同一实例会互相覆盖状态；请为每处调用改用不同的 T 地址。`,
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

  // 互锁
  checkInterlocks(project, errors, variableByAddress);

  return { errors, timerBindings, counterBindings, referenced, wordReferences, variableByAddress };
}

export function hasErrors(errors: CompileError[]): boolean {
  return errors.some((error) => error.severity === 'error');
}
