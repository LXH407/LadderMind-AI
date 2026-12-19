/**
 * 编译入口：`compileProject(project) → { listing, memoryMap, crossRef, errors, fingerprint }`。
 *
 * 纯函数、无副作用：不读写 localStorage、不取时间、不碰 DOM，可在 Node 里跑
 * （`scripts/compiler-check.mjs` 就是这样验证的）。
 *
 * 任一阶段出现 error 级诊断即终止后续阶段，`ir` 为 null，
 * 只返回诊断与稳定指纹（供编辑器高亮 / 规则面板消费）。
 */
import type { LadderProject } from '../types';
import type {
  CompileError,
  CompileOptions,
  CompileResult,
  CompileStats,
  InstanceSlot,
  IRModule,
  IRPou,
  ListingTable,
  MemoryMap,
  VarDecl,
} from '../ir/types';
import { COMPILER_VERSION, IR_VERSION } from '../ir/types';
import { allocate, appendTempStack, MAX_TEMP_SLOTS } from './allocate';
import { buildListing, fingerprintOfErrors, fingerprintOfModule, type EmitContext } from './emitListing';
import { buildGlobals, lowerProject } from './lowerLd';
import { hasErrors, typecheckProject } from './typecheck';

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

function failed(
  errors: CompileError[],
  rungCount: number,
  timerInstances: number,
  counterInstances = 0,
  pidInstances = 0,
): CompileResult {
  const stats: CompileStats = { rungCount, instrCount: 0, tempSlots: 0, timerInstances, counterInstances, pidInstances };
  return {
    listing: EMPTY_LISTING,
    memoryMap: EMPTY_MEMORY_MAP,
    crossRef: [],
    errors,
    fingerprint: fingerprintOfErrors(errors),
    ir: null,
    stats,
  };
}

/**
 * 编译一个梯形图项目。
 *
 * 顺序：语义/类型（②③） → 分配（④） → 降级（⑤） → 发射（⑧）。
 * v1 不做优化（⑥⑦），因此产物与源码一一对应，便于单步与反汇编。
 */
export function compileProject(project: LadderProject, options: CompileOptions = {}): CompileResult {
  const convention = options.convention ?? 'iec';
  const timerInstanceCount = project.rungs.reduce(
    (count, rung) =>
      count +
      rung.elements.filter(
        (element) =>
          element.kind === 'TON' ||
          element.kind === 'TOF' ||
          element.kind === 'TP' ||
          element.kind === 'TONR',
      ).length,
    0,
  );
  const counterInstanceCount = project.rungs.reduce(
    (count, rung) =>
      count + rung.elements.filter((element) => element.kind === 'CTU' || element.kind === 'CTD' || element.kind === 'CTUD').length,
    0,
  );
  const pidInstanceCount = project.rungs.reduce(
    (count, rung) => count + rung.elements.filter((element) => element.kind === 'PID').length,
    0,
  );

  // ②③ 语义 + 类型
  const typecheck = typecheckProject(project);
  if (hasErrors(typecheck.errors)) {
    return failed(typecheck.errors, project.rungs.length, timerInstanceCount, counterInstanceCount, pidInstanceCount);
  }

  // ④ 内存布局
  const allocation = allocate(project, typecheck, { convention });
  if (hasErrors(allocation.errors)) {
    return failed([...typecheck.errors, ...allocation.errors], project.rungs.length, timerInstanceCount, counterInstanceCount, pidInstanceCount);
  }

  // ⑤ 降级到 IR
  const lowered = lowerProject(project, allocation, typecheck, { convention });
  if (hasErrors(lowered.errors)) {
    return failed(
      [...typecheck.errors, ...allocation.errors, ...lowered.errors],
      project.rungs.length,
      timerInstanceCount,
      counterInstanceCount,
      pidInstanceCount,
    );
  }

  if (lowered.instrCount > MAX_INSTRUCTIONS) {
    const error: CompileError = {
      code: 'E4004',
      severity: 'error',
      message: `指令数 ${lowered.instrCount} 超过上限 ${MAX_INSTRUCTIONS}。请拆分程序。`,
    };
    return failed([...typecheck.errors, ...allocation.errors, error], project.rungs.length, timerInstanceCount, counterInstanceCount, pidInstanceCount);
  }

  if (lowered.tempSlots > MAX_TEMP_SLOTS) {
    const error: CompileError = {
      code: 'E4003',
      severity: 'error',
      message: `临时变量区需要 ${lowered.tempSlots} 个槽位，超过上限 ${MAX_TEMP_SLOTS}。请减少嵌套调用或拆分梯级。`,
    };
    return failed([...typecheck.errors, ...allocation.errors, error], project.rungs.length, timerInstanceCount, counterInstanceCount, pidInstanceCount);
  }

  // ⑧ 发射
  const memoryMap = appendTempStack(allocation.memoryMap, lowered.tempSlots);
  const pous: IRPou[] = [lowered.pou];
  const globals: VarDecl[] = buildGlobals(project);
  const fingerprint = fingerprintOfModule(pous, globals, memoryMap);
  const instances = new Map<number, InstanceSlot>();
  for (const instance of memoryMap.instances) instances.set(instance.slot, instance);
  const ctx: EmitContext = { convention, instances };
  const listing = buildListing(pous, ctx);

  const ir: IRModule = {
    irVersion: IR_VERSION,
    compilerVersion: COMPILER_VERSION,
    pous,
    globals,
    memMap: memoryMap,
    xref: lowered.xref,
    fingerprint,
  };

  return {
    listing,
    memoryMap,
    crossRef: lowered.xref,
    errors: [...typecheck.errors, ...allocation.errors, ...lowered.errors],
    fingerprint,
    ir,
    stats: {
      rungCount: project.rungs.length,
      instrCount: lowered.instrCount,
      tempSlots: lowered.tempSlots,
      timerInstances: memoryMap.instances.filter((instance) => instance.area === 'T').length,
      counterInstances: memoryMap.instances.filter((instance) => instance.area === 'C').length,
      pidInstances: memoryMap.instances.filter((instance) => instance.area === 'PID').length,
    },
  };
}

export type { CompileOptions, CompileResult } from '../ir/types';
