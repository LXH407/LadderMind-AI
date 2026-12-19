/**
 * 扫描周期：严格四阶段。
 *
 * ① 读输入：把「用户按下的 X」与「强制值」写入输入映像（本扫描冻结）
 * ② 程序执行：两条路径二选一
 *    - `vm`（默认）：编译产物 + 虚拟机（`engine/vm.ts`），内存可见性见 IR 的 `access` 标注；
 *    - `legacy`（`useVm: false`）：旧的解释执行（`engine/evaluate.ts`），用于对拍与回退。
 * ③ 扫描末刷新输出映像：输出映像 → Y 区 / M 区；TON → T 区；推导被控对象状态
 * ④ 扫描计数：scanCount + 1，记录耗时与变化值
 *
 * 编译失败（有 error 级诊断）或 VM 运行期抛异常时**不执行 VM**，自动回退旧引擎并
 * 通过 `setEngineNoticeHandler` 发一次性提示，保证仿真永远可用（不白屏）。
 *
 * 语义要点：NC 触点读取的是 Q 区上一扫描末的输出映像，因此同一扫描内
 * 同时按下 X0 与 X1 时 Y0、Y1 可能同时亮一个扫描周期（教学点，非 bug）。
 */
import type {
  LadderProject,
  ScanResult,
  SimCounterRuntime,
  SimPidRuntime,
  SimSpeed,
  SimState,
  SimTimerRuntime,
  WordImages,
} from '../types';
import type { CompileError, CompileResult } from '../ir/types';
import { compileProject } from '../compiler';
import { parseAddress } from '../utils/address';
import { evaluateRung, collectPidRuntime } from './evaluate';
import { createMemory, buildInputImage, padBits, INTERNAL_COUNT, OUTPUT_COUNT } from './memory';
import { derivePlant } from './plantModels';
import { getEngineMode, type EngineMode } from './engineMode';
import { prepareProgram, runVm, type VmProgram, type VmRuntimeDiagnostic, type VmTraceEntry } from './vm';
import type { TimerMemory, TimerKind } from './timers';
import type { CounterMemory } from './counters';
import { getPous } from '../project/pous';

/** 模拟时间步长（ms）：与墙钟解耦，速度只改扫描间隔 */
export const SIM_STEP_MS = 100;

/** 速度档位 → 墙钟扫描间隔 */
export function scanIntervalMs(speed: SimSpeed): number {
  return Math.max(8, Math.round(SIM_STEP_MS / speed));
}

/** 引擎回退提示的最小间隔（ms） */
const NOTICE_COOLDOWN_MS = 3000;

export interface ScanOptions {
  stepMs?: number;
  /** 适配器读到的输入映像（可选；缺省用本地 X 状态 + 强制表） */
  inputs?: boolean[];
  /** 强制表（仅 X / M 生效） */
  forced?: Record<string, boolean>;
  /** 执行路径：true = VM（默认，跟随引擎模式开关），false = 旧解释执行（对拍 / 回退） */
  useVm?: boolean;
  /**
   * 独立编译上下文：不读写主编译缓存、不触发回退提示、不更新全局诊断。
   * 盲盒候选生成等「旁路判定」必须用它，避免污染正常扫描的编译产物。
   */
  isolated?: boolean;
  /** 记录调用轨迹（单步调试用；默认关闭，避免影响扫描性能） */
  trace?: boolean;
}

export interface EngineNotice {
  kind: 'compile-error' | 'vm-error';
  message: string;
  errors: CompileError[];
  fingerprint: string;
}

/** 引擎诊断快照（设置页与自动验收读取，不参与扫描逻辑） */
export interface EngineDiagnostics {
  mode: EngineMode;
  lastEngine: EngineMode;
  fingerprint: string;
  compileMs: number;
  instrCount: number;
  errors: CompileError[];
  vmScans: number;
  legacyScans: number;
  lastError: string | null;
  /** 最近一次扫描的运行期诊断码（R1001 / R1002 / R1005） */
  runtimeCodes: string[];
}

let lastRuntimeCodes: string[] = [];
const warnedRuntimeCodes = new Set<string>();

interface CompiledEntry {
  project: LadderProject;
  compile: CompileResult;
  program: VmProgram | null;
  compileMs: number;
}

let cache: CompiledEntry | null = null;
let noticeHandler: ((notice: EngineNotice) => void) | null = null;
/** 已提示过的错误签名（kind + 错误码集合）：同类问题只提示一次，避免编辑期刷屏 */
const notifiedSignatures = new Set<string>();
let lastNoticeAt = 0;
let loggedFirstCompile = false;

const diagnostics = {
  lastEngine: 'legacy' as EngineMode,
  vmScans: 0,
  legacyScans: 0,
  lastError: null as string | null,
};

/** 一次性提示回调：store 启动时注册（engine 不 import store，保持依赖方向） */
export function setEngineNoticeHandler(handler: ((notice: EngineNotice) => void) | null): void {
  noticeHandler = handler;
}

/**
 * 一次性提示：同一"错误签名"（kind + 错误码集合）只提示一次，并加 3s 冷却，
 * 避免编辑期每改一个元件就弹一条；诊断本身仍由规则面板持续展示。
 */
function notifyOnce(notice: EngineNotice): void {
  const signature = `${notice.kind}:${notice.errors
    .map((error) => error.code)
    .sort()
    .join(',')}`;
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (notifiedSignatures.has(signature) || now - lastNoticeAt < NOTICE_COOLDOWN_MS) return;
  notifiedSignatures.add(signature);
  lastNoticeAt = now;
  diagnostics.lastError = notice.message;
  console.warn(`[engine] ${notice.message}`);
  noticeHandler?.(notice);
}

/**
 * 取项目对应的编译产物：**按项目引用缓存**，一个项目版本只编译一次
 * （项目编辑由 store 合并成新的 project 对象，等价于一次编辑一次编译，
 * 不会随扫描反复编译）。若需要显式失效，传入新的项目对象即可。
 */
function compiledFor(project: LadderProject): CompiledEntry {
  if (cache && cache.project === project) return cache;
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const compile = compileProject(project);
  const compileMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started;
  const program = prepareProgram(compile);
  cache = { project, compile, program, compileMs };
  if (!loggedFirstCompile) {
    loggedFirstCompile = true;
    console.info(
      `[engine] 编译缓存就绪：${compile.stats.rungCount} 梯级 / ${compile.stats.instrCount} 条指令 / ` +
        `${compileMs.toFixed(2)}ms / 指纹 ${compile.fingerprint}`,
    );
  }
  return cache;
}

/** 独立编译：返回一次性产物，不触碰主编译缓存与提示通道（盲盒影子工程专用） */
function compileIsolated(project: LadderProject): CompiledEntry {
  const compile = compileProject(project);
  return { project, compile, program: prepareProgram(compile), compileMs: 0 };
}

/** 当前项目的编译产物（UI / 验收可直接读取，不触发额外编译） */
export function getCompileResult(project: LadderProject): CompileResult {
  return compiledFor(project).compile;
}

/** 编译产物 + 首次编译耗时（工程视图的编译摘要用） */
export interface CompileArtifact {
  result: CompileResult;
  compileMs: number;
}

/**
 * 工程视图读取编译产物：与扫描共用同一份按项目引用的缓存，
 * 已编译的项目不会再编译一次（只取缓存里的耗时与产物）。
 */
export function getCompileArtifact(project: LadderProject): CompileArtifact {
  const entry = compiledFor(project);
  return { result: entry.compile, compileMs: entry.compileMs };
}

export function getEngineDiagnostics(): EngineDiagnostics {
  const entry = cache;
  return {
    mode: getEngineMode(),
    lastEngine: diagnostics.lastEngine,
    fingerprint: entry?.compile.fingerprint ?? '',
    compileMs: entry?.compileMs ?? 0,
    instrCount: entry?.compile.stats.instrCount ?? 0,
    errors: entry?.compile.errors ?? [],
    vmScans: diagnostics.vmScans,
    legacyScans: diagnostics.legacyScans,
    lastError: diagnostics.lastError,
    runtimeCodes: lastRuntimeCodes,
  };
}

function areaIndex(address: string): { area: string; index: number } | null {
  const parsed = parseAddress(address);
  return parsed ? { area: parsed.area, index: parsed.index } : null;
}

function toRuntimeTimers(project: LadderProject, memoryTimers: Record<string, TimerMemory>): SimTimerRuntime[] {
  const timers: SimTimerRuntime[] = [];
  const seen = new Set<string>();
  // 只收集 PROGRAM POU 的 T 地址定时器（FB 体内的定时器是实例字段，不占 T 地址）
  for (const pou of getPous(project)) {
    if (pou.kind !== 'PROGRAM') continue;
    pou.rungs.forEach((rung) => {
      rung.elements.forEach((element) => {
        if (
          element.kind !== 'TON' &&
          element.kind !== 'TOF' &&
          element.kind !== 'TP' &&
          element.kind !== 'TONR'
        ) {
          return;
        }
        if (!element.address || seen.has(element.address)) return;
        if (parseAddress(element.address)?.area !== 'T') return;
        seen.add(element.address);
        const memory = memoryTimers[element.address];
        const presetMs = memory?.presetMs ?? element.presetMs ?? 0;
        const elapsedMs = memory?.elapsedMs ?? 0;
        const kind = (memory?.kind ?? element.kind) as TimerKind;
        const timing =
          kind === 'TP' || kind === 'TONR'
            ? Boolean(memory?.active)
            : kind === 'TOF'
              ? Boolean(memory?.active)
              : Boolean(memory?.lastInput) && !memory?.done;
        timers.push({
          address: element.address,
          elementId: element.id,
          kind,
          presetMs,
          elapsedMs,
          remainMs: Math.max(0, presetMs - elapsedMs),
          done: Boolean(memory?.done),
          timing,
          lastInput: Boolean(memory?.lastInput),
          reset: Boolean(memory?.reset),
        });
      });
    });
  }
  return timers;
}

function toRuntimeCounters(project: LadderProject, memoryCounters: Record<string, CounterMemory>): SimCounterRuntime[] {
  const counters: SimCounterRuntime[] = [];
  const seen = new Set<string>();
  for (const pou of getPous(project)) {
    if (pou.kind !== 'PROGRAM') continue;
    pou.rungs.forEach((rung) => {
      rung.elements.forEach((element) => {
        if (element.kind !== 'CTU' && element.kind !== 'CTD' && element.kind !== 'CTUD') return;
        if (!element.address || seen.has(element.address)) return;
        if (parseAddress(element.address)?.area !== 'C') return;
        seen.add(element.address);
        const memory = memoryCounters[element.address];
        const preset =
          memory?.preset ??
          (typeof element.counter?.preset === 'number' ? element.counter.preset : 0);
        counters.push({
          address: element.address,
          elementId: element.id,
          preset,
          current: memory?.current ?? 0,
          done: Boolean(memory?.done),
          lastCU: memory?.lastCU,
          lastCD: memory?.lastCD,
        });
      });
    });
  }
  return counters;
}

function buildValues(
  project: LadderProject,
  inputs: boolean[],
  outputs: boolean[],
  internal: boolean[],
  timers: Record<string, TimerMemory>,
  counters: Record<string, CounterMemory>,
  words: WordImages,
): Record<string, boolean | number> {
  const values: Record<string, boolean | number> = {};
  project.variables.forEach((variable) => {
    const parsed = areaIndex(variable.address);
    if (!parsed) {
      values[variable.address] = variable.value;
      return;
    }
    switch (parsed.area) {
      case 'X':
        values[variable.address] = Boolean(inputs[parsed.index]);
        break;
      case 'Y':
        values[variable.address] = Boolean(outputs[parsed.index]);
        break;
      case 'M':
        values[variable.address] = Boolean(internal[parsed.index]);
        break;
      case 'T':
        values[variable.address] = timers[variable.address]?.elapsedMs ?? 0;
        break;
      case 'C': {
        const counter = counters[`C${parsed.index}`];
        values[variable.address] = variable.address.includes('.Q')
          ? Boolean(counter?.done)
          : (counter?.current ?? 0);
        break;
      }
      case 'IW':
      case 'QW':
      case 'MW':
        values[variable.address] = Number(words[parsed.area]?.[parsed.index]) || 0;
        break;
      default:
        values[variable.address] = variable.value;
    }
  });
  return values;
}

function collectChanged(prev: SimState['values'], next: Record<string, boolean | number>): string[] {
  const changed: string[] = [];
  Object.keys(next).forEach((address) => {
    if (!Object.is(prev[address], next[address])) changed.push(address);
  });
  return changed;
}

/** 两条执行路径的共同产物 */
interface EvalOutcome {
  outputs: boolean[];
  internal: boolean[];
  timers: Record<string, TimerMemory>;
  counters: Record<string, CounterMemory>;
  pids: SimPidRuntime[];
  words: WordImages;
  rungStates: Record<string, boolean>;
  elementStates: Record<string, boolean>;
  diagnostics?: VmRuntimeDiagnostic[];
  /** 实例区字段快照（v3） */
  fbFields?: number[];
  /** 调用轨迹（单步调试） */
  trace?: VmTraceEntry[];
  lastPouId?: string;
  lastPouName?: string;
  lastRungId?: string;
  lastRungOrder?: number;
}

/** 旧解释执行：保持原有语义（M 区双缓冲），仅用于对拍与回退 */
function evaluateLegacy(
  project: LadderProject,
  prev: SimState,
  inputs: boolean[],
  stepMs: number,
): EvalOutcome {
  const memory = createMemory(project, prev, inputs);
  const rungStates: Record<string, boolean> = {};
  const elementStates: Record<string, boolean> = {};

  project.rungs.forEach((rung) => {
    if (rung.disabled) {
      rungStates[rung.id] = false;
      rung.elements.forEach((element) => {
        elementStates[element.id] = false;
      });
      return;
    }
    const result = evaluateRung(rung, memory, stepMs);
    rungStates[rung.id] = result.energized;
    Object.assign(elementStates, result.elementStates);
  });

  // PID 运行时快照：直接读求值时缓存的结果，不重复积分
  const pids = collectPidRuntime(project, memory);

  return {
    outputs: padBits(memory.writeOutputs, OUTPUT_COUNT),
    internal: padBits(memory.writeInternal, INTERNAL_COUNT),
    timers: memory.timers,
    counters: memory.counters,
    pids,
    words: memory.words,
    rungStates,
    elementStates,
  };
}

/** VM 路径的显示补全：已禁用 / 未被执行到的元件状态统一 false */
function completeElementStates(project: LadderProject, states: Record<string, boolean>): void {
  for (const pou of getPous(project)) {
    pou.rungs.forEach((rung) => {
      rung.elements.forEach((element) => {
        if (states[element.id] === undefined) states[element.id] = false;
      });
    });
  }
}

/** 执行一次完整扫描 */
export function scanOnce(project: LadderProject, prev: SimState, options: ScanOptions = {}): ScanResult {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const stepMs = options.stepMs ?? SIM_STEP_MS;

  // ① 读输入
  const inputsBefore = padBits(prev.io.inputs, 18);
  const forced = options.forced ?? prev.forced;
  const inputs = buildInputImage(prev, forced, options.inputs);

  // ② 程序执行：VM 优先；编译失败 / 运行异常回退旧引擎
  const useVm = options.useVm ?? getEngineMode() === 'vm';
  let outcome: EvalOutcome | null = null;
  let engine: EngineMode = 'legacy';

  if (useVm) {
    // 旁路判定（盲盒候选 / 对拍）走独立编译上下文：不替换主编译缓存，
    // 因此影子工程即使编译失败也不会让正常扫描弹出「已回退旧引擎」。
    const entry = options.isolated ? compileIsolated(project) : compiledFor(project);
    if (!entry.program) {
      if (!options.isolated) {
        notifyOnce({
          kind: 'compile-error',
          message: `编译未通过（${entry.compile.errors.length} 条错误），已回退旧执行引擎，仿真继续可用。`,
          errors: entry.compile.errors,
          fingerprint: entry.compile.fingerprint,
        });
      }
    } else {
      try {
        const vm = runVm(entry.program, {
          inputs,
          prevOutputs: padBits(prev.io.outputs, OUTPUT_COUNT),
          prevInternal: padBits(prev.io.internal, INTERNAL_COUNT),
          prevTimers: prev.timers,
          prevCounters: prev.counters,
          prevPids: prev.pids,
          prevWords: prev.words,
          prevFbFields: prev.fbFields,
          stepMs,
          trace: options.trace,
        });
        completeElementStates(project, vm.elementStates);
        outcome = {
          outputs: vm.outputs,
          internal: vm.internal,
          timers: vm.timers,
          counters: vm.counters,
          pids: vm.pids,
          words: vm.words,
          rungStates: vm.rungStates,
          elementStates: vm.elementStates,
          diagnostics: vm.diagnostics,
          fbFields: vm.fbFields,
          trace: vm.trace,
          lastPouId: vm.lastPouId,
          lastPouName: vm.lastPouName,
          lastRungId: vm.lastRungId,
          lastRungOrder: vm.lastRungOrder,
        };
        engine = 'vm';
        if (!options.isolated) {
          diagnostics.vmScans += 1;
          lastRuntimeCodes = vm.diagnostics.map((diagnostic) => diagnostic.code);
          vm.diagnostics.forEach((diagnostic) => {
            if (warnedRuntimeCodes.has(diagnostic.code)) return;
            warnedRuntimeCodes.add(diagnostic.code);
            console.warn(`[engine] ${diagnostic.code} ${diagnostic.message}`);
          });
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!options.isolated) {
          notifyOnce({
            kind: 'vm-error',
            message: `VM 执行异常（${message}），本扫描已回退旧执行引擎。`,
            errors: [],
            fingerprint: entry.compile.fingerprint,
          });
        }
      }
    }
  }

  if (!outcome) {
    outcome = evaluateLegacy(project, prev, inputs, stepMs);
    engine = 'legacy';
    if (!options.isolated) diagnostics.legacyScans += 1;
  }
  diagnostics.lastEngine = engine;

  // ③ 扫描末刷新输出映像
  const io = {
    inputs,
    outputs: outcome.outputs,
    internal: outcome.internal,
  };
  const timers = toRuntimeTimers(project, outcome.timers);
  const counters = toRuntimeCounters(project, outcome.counters);
  const values = buildValues(project, io.inputs, io.outputs, io.internal, outcome.timers, outcome.counters, outcome.words);
  const plant = derivePlant(prev.plant.scene, io, timers, prev.plant, outcome.words, stepMs);
  // 恒温箱模型：把温度作为「模拟量输入」写到 IW0，下一个扫描由 PID 的 PV 读取
  if (plant.scene === 'thermal') {
    outcome.words.IW[0] = Math.round(plant.temperature * 10) / 10;
    values.IW0 = outcome.words.IW[0];
  }

  // ④ 扫描计数
  const scanCount = prev.scanCount + 1;
  const rungCount = project.rungs.length;
  const activeRungId = rungCount > 0 ? project.rungs[(scanCount - 1) % rungCount].id : null;
  const duration = typeof performance !== 'undefined' ? performance.now() - started : 0;

  return {
    scanCount,
    durationMs: Number(duration.toFixed(2)),
    inputsBefore,
    io,
    values,
    timers,
    counters,
    pids: outcome.pids,
    words: outcome.words,
    rungStates: outcome.rungStates,
    elementStates: outcome.elementStates,
    activeRungId,
    activePouId: outcome.lastPouId ?? null,
    activePouName: outcome.lastPouName ?? null,
    fbFields: outcome.fbFields,
    callTrace: outcome.trace,
    plant,
    changed: collectChanged(prev.values, values),
  };
}
