/**
 * 编译入口：`compileProject(project) → { listing, memoryMap, crossRef, errors, fingerprint }`。
 *
 * 纯函数、无副作用：不读写 localStorage、不取时间、不碰 DOM，可在 Node 里跑
 * （`scripts/compiler-check.mjs` 就是这样验证的）。
 *
 * 任一阶段出现 error 级诊断即终止后续阶段，`ir` 为 null，
 * 只返回诊断与稳定指纹（供编辑器高亮 / 规则面板消费）。
 *
 * v3：编译**全部 POU**（`project.pous`），POU 之间用 CALL / RET 连接；
 * 实例数据按实例路径（`MAIN.MyTimer`）分配到功能块实例区。
 */
import type { LadderProject } from '../types';
import type {
  CompileError,
  CompileOptions,
  CompileResult,
  CompileStats,
  InstanceSlot,
  IRModule,
  ListingTable,
  MemoryMap,
  VarDecl,
} from '../ir/types';
import { COMPILER_VERSION, IR_VERSION } from '../ir/types';
import { allocate, appendTempStack, MAX_TEMP_SLOTS } from './allocate';
import { buildListing, fingerprintOfErrors, fingerprintOfModule, type EmitContext } from './emitListing';
import { buildGlobals, lowerProject } from './lowerLd';
import { hasErrors, typecheckProject } from './typecheck';
import { getPous, normalizeProjectPous } from '../project/pous';
import { libraryDiagnostics } from '../library/diagnostics';

/** 单程序指令数上限（文档 §11.1） */
export const MAX_INSTRUCTIONS = 50000;

const EMPTY_LISTING: ListingTable = { lines: [], text: '' };

const EMPTY_MEMORY_MAP: MemoryMap = {
  sections: [],
  symbols: [],
  instances: [],
  areaPolicies: [],
  totalBytes: 0,
  tempBytes: 0,
  fbBytes: 0,
  tempSlots: 0,
};

interface Counts {
  rungCount: number;
  timerInstances: number;
  counterInstances: number;
  pidInstances: number;
  pouCount: number;
}

function countElements(project: LadderProject): Counts {
  const pous = getPous(project);
  let rungCount = 0;
  let timerInstances = 0;
  let counterInstances = 0;
  let pidInstances = 0;
  for (const pou of pous) {
    for (const rung of pou.rungs) {
      rungCount += 1;
      for (const element of rung.elements) {
        if (element.kind === 'TON' || element.kind === 'TOF' || element.kind === 'TP' || element.kind === 'TONR') timerInstances += 1;
        else if (element.kind === 'CTU' || element.kind === 'CTD' || element.kind === 'CTUD') counterInstances += 1;
        else if (element.kind === 'PID') pidInstances += 1;
      }
    }
  }
  return { rungCount, timerInstances, counterInstances, pidInstances, pouCount: pous.length };
}

function failed(errors: CompileError[], counts: Counts): CompileResult {
  const stats: CompileStats = {
    rungCount: counts.rungCount,
    instrCount: 0,
    tempSlots: 0,
    timerInstances: counts.timerInstances,
    counterInstances: counts.counterInstances,
    pidInstances: counts.pidInstances,
    pouCount: counts.pouCount,
    fbInstances: 0,
    fbFields: 0,
  };
  return {
    listing: EMPTY_LISTING,
    memoryMap: EMPTY_MEMORY_MAP,
    crossRef: [],
    errors,
    fingerprint: fingerprintOfErrors(errors),
    ir: null,
    stats,
    symbols: [],
  };
}

/**
 * 编译一个梯形图项目（全部 POU）。
 *
 * 顺序：语义/类型（②③） → 分配（④） → 降级（⑤） → 发射（⑧）。
 * v1 不做优化（⑥⑦），因此产物与源码一一对应，便于单步与反汇编。
 */
export function compileProject(project: LadderProject, options: CompileOptions = {}): CompileResult {
  const convention = options.convention ?? 'iec';
  const normalized = normalizeProjectPous(project);
  const counts = countElements(normalized);

  // ⓪ 库引用（v5）：定义缺失是 error，指纹 / 版本漂移是 warning，绝不静默降级
  const libraryIssues = libraryDiagnostics(normalized);
  const withLibrary = (errors: CompileError[]): CompileError[] => [...libraryIssues, ...errors];
  if (hasErrors(libraryIssues)) {
    return failed(libraryIssues, counts);
  }

  // ②③ 语义 + 类型（含跨 POU：调用、递归、深度）
  const typecheck = typecheckProject(normalized);
  if (hasErrors(typecheck.errors)) {
    return failed(withLibrary(typecheck.errors), counts);
  }

  // ④ 内存布局（全局区 + 实例区 + FB 实例区）
  const allocation = allocate(normalized, typecheck, { convention });
  if (hasErrors(allocation.errors)) {
    return failed(withLibrary([...typecheck.errors, ...allocation.errors]), counts);
  }

  // ⑤ 降级到 IR（每个 POU 一个 IRPou）
  const lowered = lowerProject(normalized, allocation, typecheck, { convention });
  if (hasErrors(lowered.errors)) {
    return failed(withLibrary([...typecheck.errors, ...allocation.errors, ...lowered.errors]), counts);
  }

  if (lowered.instrCount > MAX_INSTRUCTIONS) {
    const error: CompileError = {
      code: 'E4004',
      severity: 'error',
      message: `指令数 ${lowered.instrCount} 超过上限 ${MAX_INSTRUCTIONS}。请拆分程序。`,
    };
    return failed(withLibrary([...typecheck.errors, ...allocation.errors, error]), counts);
  }

  const frameSlots = lowered.pous.reduce((max, pou) => Math.max(max, pou.frameSize), 0);
  if (frameSlots > MAX_TEMP_SLOTS) {
    const error: CompileError = {
      code: 'E4003',
      severity: 'error',
      message: `调用帧需要 ${frameSlots} 个槽位（临时值 + VAR_TEMP），超过上限 ${MAX_TEMP_SLOTS}。请减少嵌套调用或拆分梯级。`,
    };
    return failed(withLibrary([...typecheck.errors, ...allocation.errors, error]), counts);
  }

  // ⑧ 发射
  const memoryMap = appendTempStack(allocation.memoryMap, frameSlots);
  const globals: VarDecl[] = buildGlobals(normalized);
  const fingerprint = fingerprintOfModule(lowered.pous, globals, memoryMap, normalized.types ?? []);
  const instances = new Map<number, InstanceSlot>();
  for (const instance of memoryMap.instances) instances.set(instance.slot, instance);
  const ctx: EmitContext = { convention, instances };
  const listing = buildListing(lowered.pous, ctx);

  const ir: IRModule = {
    irVersion: IR_VERSION,
    compilerVersion: COMPILER_VERSION,
    pous: lowered.pous,
    globals,
    memMap: memoryMap,
    xref: lowered.xref,
    fingerprint,
  };

  const fbInstances = memoryMap.instances.filter((instance) => instance.area === 'FB');
  const fbSection = memoryMap.sections.find((section) => section.area === 'FB');
  const fbFields = fbSection ? Math.round(fbSection.byteLength / 16) : 0;

  return {
    listing,
    memoryMap,
    crossRef: lowered.xref,
    errors: [...libraryIssues, ...typecheck.errors, ...allocation.errors, ...lowered.errors],
    fingerprint,
    ir,
    stats: {
      rungCount: counts.rungCount,
      instrCount: lowered.instrCount,
      tempSlots: frameSlots,
      timerInstances: memoryMap.instances.filter((instance) => instance.area === 'T').length,
      counterInstances: memoryMap.instances.filter((instance) => instance.area === 'C').length,
      pidInstances: memoryMap.instances.filter((instance) => instance.area === 'PID').length,
      pouCount: lowered.pous.length,
      fbInstances: fbInstances.length,
      fbFields,
    },
    symbols: [...allocation.symbols.values()],
  };
}

export type { CompileOptions, CompileResult } from '../ir/types';
