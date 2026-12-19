/**
 * 仿真引擎入口：纯 TS，不 import React / store / DOM。
 * 输入 (project, prevSimState) → 输出 SimState，UI 与 store 只消费结果。
 */
import type { LadderProject, PLCConnectionState, SimCounterRuntime, SimPidRuntime, SimState, SimTimerRuntime, VariableArea, WordImages } from '../types';
import { parseAddress, WORD_AREA_RANGES } from '../utils/address';
import { createPlantState, resolveScene } from './plantModels';
import { scanOnce, getEngineDiagnostics, SIM_STEP_MS, type ScanOptions } from './scanCycle';
import { hookAfterScan, hookBeforeScan } from './faultHook';
import { createWordImages } from './memory';

export { evaluateRung, contactOn, isContactKind, isCoilKind } from './evaluate';
export { derivePlant, createPlantState, resolveScene } from './plantModels';
export { readBit, writeBit, padBits, INPUT_COUNT, OUTPUT_COUNT, INTERNAL_COUNT } from './memory';
export { stepTon, stepTof, stepTp, stepTonr, stepTimer, createTimer } from './timers';
export { stepCtu, stepCtd, stepCtud, createCounter, clampPreset } from './counters';
export { stepPid, createPidMemory } from './pid';
export type { PidConfig, PidMemory } from './pid';
export type { CounterMemory } from './counters';
export {
  scanOnce,
  scanIntervalMs,
  SIM_STEP_MS,
  getCompileResult,
  getCompileArtifact,
  getEngineDiagnostics,
  setEngineNoticeHandler,
} from './scanCycle';
export type { ScanOptions, EngineNotice, EngineDiagnostics, CompileArtifact } from './scanCycle';
export { getEngineMode, setEngineMode, isEngineMode, DEFAULT_ENGINE_MODE, ENGINE_MODE_STORAGE_KEY } from './engineMode';
export type { EngineMode } from './engineMode';
export { prepareProgram, runVm } from './vm';
export type { VmProgram, VmScanInput, VmScanOutcome } from './vm';
export type { Memory } from './memory';
export type { TimerMemory } from './timers';
export type { RungEvaluation } from './evaluate';

/** 扫描周期四阶段（UI 展示用） */
export const SCAN_PHASES = ['读输入映像', '逐梯级求值', '扫描末刷新输出映像', '扫描计数递增'] as const;

export interface InitialSimOptions {
  cycleMs?: number;
  adapterLabel?: string;
  adapterStatus?: PLCConnectionState;
}

function areaIndex(address: string): { area: VariableArea; index: number } | null {
  const parsed = parseAddress(address);
  return parsed ? { area: parsed.area, index: parsed.index } : null;
}

function collectCounters(project: LadderProject): SimCounterRuntime[] {
  const counters: SimCounterRuntime[] = [];
  const seen = new Set<string>();
  project.rungs.forEach((rung) => {
    rung.elements.forEach((element) => {
      if (element.kind !== 'CTU' && element.kind !== 'CTD' && element.kind !== 'CTUD') return;
      if (!element.address || seen.has(element.address)) return;
      seen.add(element.address);
      const preset = typeof element.counter?.preset === 'number' ? element.counter.preset : 0;
      counters.push({
        address: element.address,
        elementId: element.id,
        preset,
        current: 0,
        done: false,
        lastCU: false,
        lastCD: false,
      });
    });
  });
  return counters;
}

/** 复位态字区：变量初值写入 MW / QW；IW 为 0（只读） */
function initialWords(project: LadderProject): WordImages {
  const words = createWordImages();
  project.variables.forEach((variable) => {
    const parsed = areaIndex(variable.address);
    if (!parsed) return;
    if (parsed.area !== 'IW' && parsed.area !== 'QW' && parsed.area !== 'MW') return;
    if (parsed.index >= WORD_AREA_RANGES[parsed.area]) return;
    if (parsed.area === 'IW') return;
    words[parsed.area][parsed.index] = Number(variable.value) || 0;
  });
  return words;
}

function collectTimers(project: LadderProject): SimTimerRuntime[] {
  const timers: SimTimerRuntime[] = [];
  const seen = new Set<string>();
  project.rungs.forEach((rung) => {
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
      seen.add(element.address);
      const presetMs = element.presetMs ?? 0;
      timers.push({
        address: element.address,
        elementId: element.id,
        kind: element.kind,
        presetMs,
        elapsedMs: 0,
        remainMs: presetMs,
        done: false,
        timing: false,
      });
    });
  });
  return timers;
}

/** PID 复位态：SP / PV / MV 取操作数初值，模式按自动位推断 */
function collectPids(project: LadderProject): SimPidRuntime[] {
  const pids: SimPidRuntime[] = [];
  const seen = new Set<string>();
  project.rungs.forEach((rung) => {
    rung.elements.forEach((element) => {
      if (element.kind !== 'PID' || !element.address || seen.has(element.address)) return;
      seen.add(element.address);
      pids.push({
        address: element.address,
        elementId: element.id,
        sp: 0,
        pv: 0,
        mv: 0,
        error: 0,
        p: 0,
        i: 0,
        d: 0,
        mode: 'auto',
        saturated: false,
        sampled: false,
      });
    });
  });
  return pids;
}

/**
 * 复位态：X/Y/M 取变量初值，定时器清零，扫描计数 0，动画归位。
 * status 固定 idle，由 store 决定后续状态迁移。
 */
export function createInitialSimState(project: LadderProject, options: InitialSimOptions = {}): SimState {
  const inputs = new Array<boolean>(18).fill(false);
  const outputs = new Array<boolean>(18).fill(false);
  const internal = new Array<boolean>(32).fill(false);
  const values: Record<string, boolean | number> = {};

  project.variables.forEach((variable) => {
    const parsed = areaIndex(variable.address);
    // 复位语义：X 区全部 false（现场按钮未按下），其余区取变量初值
    const initial = parsed?.area === 'X' ? false : variable.value;
    values[variable.address] = initial;
    if (!parsed) return;
    const bit = Boolean(initial);
    if (parsed.area === 'X' && parsed.index < inputs.length) inputs[parsed.index] = bit;
    if (parsed.area === 'Y' && parsed.index < outputs.length) outputs[parsed.index] = bit;
    if (parsed.area === 'M' && parsed.index < internal.length) internal[parsed.index] = bit;
  });

  const scene = resolveScene(project.meta.templateId);
  const words = initialWords(project);
  // 恒温箱：箱内初始温度 25℃，作为模拟量输入 IW0（下一个扫描由 PID 读取）
  if (scene === 'thermal') words.IW[0] = 25;
  return {
    status: 'idle',
    plcMode: 'mock',
    adapterLabel: options.adapterLabel ?? '模拟 PLC',
    adapterStatus: options.adapterStatus ?? 'connected',
    scanCount: 0,
    cycleMs: options.cycleMs ?? SIM_STEP_MS,
    speed: 1,
    values,
    origins: {},
    forced: {},
    timers: collectTimers(project),
    counters: collectCounters(project),
    pids: collectPids(project),
    words,
    rungStates: {},
    elementStates: {},
    activeRungId: null,
    activePouId: null,
    activePouName: null,
    fbFields: [],
    callTrace: [],
    io: { inputs, outputs, internal },
    plant: createPlantState(scene),
    lastScanAt: null,
    lastScanDurationMs: 0,
  };
}

/** 执行一次扫描并合并成新的 SimState（合并逻辑在此，便于单测） */
export function stepSimState(project: LadderProject, state: SimState, options: ScanOptions = {}): SimState {
  // 阶段 6：故障盲盒在这里挂一次钩子（无运行态时零开销直通，见 engine/faultHook.ts）
  const pre = hookBeforeScan(project, state);
  const scanOptions = pre.inputs ? { ...options, inputs: pre.inputs } : options;
  const result = hookAfterScan(state, scanOnce(pre.project, state, scanOptions));
  return {
    ...state,
    scanCount: result.scanCount,
    values: result.values,
    timers: result.timers,
    counters: result.counters,
    pids: result.pids,
    words: result.words,
    rungStates: result.rungStates,
    elementStates: result.elementStates,
    activeRungId: result.activeRungId,
    activePouId: result.activePouId ?? state.activePouId ?? null,
    activePouName: result.activePouName ?? state.activePouName ?? null,
    fbFields: result.fbFields ?? state.fbFields,
    callTrace: result.callTrace ?? state.callTrace,
    io: result.io,
    plant: result.plant,
    lastScanAt: new Date().toISOString(),
    lastScanDurationMs: result.durationMs,
  };
}

/** 连续执行 count 次扫描（帧内批量推进，渲染仍按帧节流） */
export function stepSimStateBatch(
  project: LadderProject,
  state: SimState,
  count: number,
  options: ScanOptions = {},
): SimState {
  let next = state;
  for (let i = 0; i < count; i += 1) {
    next = stepSimState(project, next, options);
  }
  return next;
}

/**
 * 只读诊断挂点：自动验收与现场排障用（不含写操作、不影响扫描）。
 * 例：`__laddermindEngine()` → 当前引擎模式、编译指纹、编译耗时、回退错误。
 */
if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__laddermindEngine = getEngineDiagnostics;
}
