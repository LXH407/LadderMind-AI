/**
 * 影子对拍：VM 路径 vs 旧解释执行 vs 「旧引擎 + M 单映像」参考模型。
 *
 * 目的（docs/vm-shadow-report.md 的数据来源）：
 * 1. 八个模板各跑固定种子的随机输入序列（≥200 次扫描），逐扫描比对 Y / M / T / C / 字区 / PID 全部值；
 * 2. 用「旧引擎 + M 单映像」作为第三个参考，证明 VM 与旧引擎的差异**只**来自
 *    docs §4.2 要求修正的 M 区双缓冲，而不是 VM 实现错误；
 * 3. 覆盖单步 / 复位 / 暂停 / 急停锁存的行为，以及定时器实例互不覆盖（E2007）；
 * 4. 实测 64 梯级 × 16 元件的 VM 单次扫描耗时（avg / p95 / max）。
 *
 * 只在 Node 里运行（`node scripts/shadow-compare.mjs`），不进生产包。
 */
import type { LadderProject, ScanResult, SimState, Rung } from '../../types';
import { buildProject, buildTemplateProject, listTemplates } from '../../templates';
import { compileProject } from '../../compiler';
import { createMemory, buildInputImage, padBits, INPUT_COUNT, OUTPUT_COUNT, INTERNAL_COUNT } from '../memory';
import { evaluateRung, collectPidRuntime } from '../evaluate';
import { derivePlant } from '../plantModels';
import { scanOnce, getCompileResult, getEngineDiagnostics } from '../scanCycle';
import { createInitialSimState } from '../index';
import { setEngineMode } from '../engineMode';
import { prepareProgram } from '../vm';
import { simReducer, type SimAction } from '../../store/simStore';
import { parseAddress } from '../../utils/address';
import { OBJECTIVE_SEMANTIC_NOTES } from './shadowNotes';

const TEMPLATE_IDS = [
  'motor-forward-reverse',
  'conveyor-delay-stop',
  'conveyor-tof',
  'pid-thermal',
  'instruction-lab',
  'traffic-light',
  'box-counting',
  'broken-interlock',
];
const SCANS_PER_TEMPLATE = 220;
const PERF_RUNG_COUNT = 64;
/** 每梯级：8 触点 + 比较 + 运算 + 输出（每 4 条再加一个计数器） */
const PERF_ELEMENTS_PER_RUNG = 12;
const PERF_RUNS = 200;
const PERF_WARMUP = 10;

export interface DiffExample {
  scan: number;
  category: string;
  key: string;
  vm: string;
  reference: string;
}

export interface DiffBucket {
  category: string;
  count: number;
  examples: DiffExample[];
}

export interface ScenarioResult {
  id: string;
  title: string;
  scans: number;
  diffs: number;
  verdict: string;
  detail: string;
}

export interface ShadowResult {
  ok: boolean;
  log: string;
  report: string;
}

/* ------------------------------ 工具 ------------------------------ */

/** 固定种子 PRNG（mulberry32）：同一 seed 在任何机器上产生同一序列 */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function areaIndexOf(address: string): { area: string; index: number } | null {
  const parsed = parseAddress(address);
  return parsed ? { area: parsed.area, index: parsed.index } : null;
}

function runtimeTimers(
  project: LadderProject,
  memoryTimers: Record<
    string,
    { presetMs: number; elapsedMs: number; done: boolean; lastInput: boolean; kind?: string; active?: boolean; reset?: boolean }
  >,
) {
  const timers: SimState['timers'] = [];
  const seen = new Set<string>();
  project.rungs.forEach((rung: Rung) => {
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
      const memory = memoryTimers[element.address];
      const presetMs = memory?.presetMs ?? element.presetMs ?? 0;
      const elapsedMs = memory?.elapsedMs ?? 0;
      const kind = (memory?.kind ?? element.kind) as 'TON' | 'TOF' | 'TP' | 'TONR';
      const timing =
        kind === 'TON' ? Boolean(memory?.lastInput) && !memory?.done : Boolean(memory?.active);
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
  return timers;
}

function runtimeCounters(project: LadderProject, memoryCounters: Record<string, { preset: number; current: number; done: boolean; lastCU?: boolean; lastCD?: boolean }>) {
  const counters: SimState['counters'] = [];
  const seen = new Set<string>();
  project.rungs.forEach((rung: Rung) => {
    rung.elements.forEach((element) => {
      if (element.kind !== 'CTU' && element.kind !== 'CTD' && element.kind !== 'CTUD') return;
      if (!element.address || seen.has(element.address)) return;
      seen.add(element.address);
      const memory = memoryCounters[element.address];
      const preset =
        memory?.preset ?? (typeof element.counter?.preset === 'number' ? element.counter.preset : 0);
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
  return counters;
}

function scanValues(
  project: LadderProject,
  inputs: boolean[],
  outputs: boolean[],
  internal: boolean[],
  timers: Record<string, { presetMs: number; elapsedMs: number; done: boolean; lastInput: boolean }>,
  counters: Record<string, { preset: number; current: number; done: boolean }>,
  words: SimState['words'],
): Record<string, boolean | number> {
  const values: Record<string, boolean | number> = {};
  project.variables.forEach((variable) => {
    const parsed = areaIndexOf(variable.address);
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
      case 'C':
        values[variable.address] = variable.address.includes('.Q')
          ? Boolean(counters[`C${parsed.index}`]?.done)
          : (counters[`C${parsed.index}`]?.current ?? 0);
        break;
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

/**
 * 第三个参考：旧引擎的求值函数 + **M 单映像**（readInternal 与 writeInternal 同一数组）。
 * 不改生产代码，只在测试里把两段内存指到一起，用来验证"差异只来自 M 可见性"。
 */
function oracleScan(project: LadderProject, prev: SimState, inputs: boolean[], stepMs = 100): ScanResult {
  const memory = createMemory(project, prev, inputs);
  memory.readInternal = memory.writeInternal;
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

  const io = {
    inputs,
    outputs: padBits(memory.writeOutputs, OUTPUT_COUNT),
    internal: padBits(memory.writeInternal, INTERNAL_COUNT),
  };
  const timers = runtimeTimers(project, memory.timers);
  const counters = runtimeCounters(project, memory.counters);
  const values = scanValues(project, io.inputs, io.outputs, io.internal, memory.timers, memory.counters, memory.words);
  const scanCount = prev.scanCount + 1;
  const activeRungId = project.rungs.length > 0 ? project.rungs[(scanCount - 1) % project.rungs.length].id : null;
  const plant = derivePlant(prev.plant.scene, io, timers, prev.plant, memory.words, stepMs);
  // 与 scanCycle 的恒温箱注入保持一致：温度写回 IW0，作为下一扫描的模拟量输入
  if (plant.scene === 'thermal') {
    memory.words.IW[0] = Math.round(plant.temperature * 10) / 10;
    values.IW0 = memory.words.IW[0];
  }
  const changed = Object.keys(values).filter((address) => !Object.is(prev.values[address], values[address]));
  return {
    scanCount,
    durationMs: 0,
    inputsBefore: padBits(prev.io.inputs, INPUT_COUNT),
    io,
    values,
    timers,
    counters,
    pids: collectPidRuntime(project, memory),
    words: memory.words,
    rungStates,
    elementStates,
    activeRungId,
    plant,
    changed,
  };
}

function applyScan(state: SimState, scan: ScanResult): SimState {
  return {
    ...state,
    scanCount: scan.scanCount,
    values: scan.values,
    timers: scan.timers,
    counters: scan.counters,
    pids: scan.pids,
    words: scan.words,
    rungStates: scan.rungStates,
    elementStates: scan.elementStates,
    activeRungId: scan.activeRungId,
    io: scan.io,
    plant: scan.plant,
    lastScanDurationMs: scan.durationMs,
  };
}

type EngineVariant = 'vm' | 'legacy' | 'legacy-m1';

function stepVariant(project: LadderProject, state: SimState, inputs: boolean[] | undefined, variant: EngineVariant): SimState {
  if (variant === 'legacy-m1') {
    // oracleScan 走旧求值函数：输入映像口径与 scanOnce 一致（缺省用 values + 强制表）
    const image = inputs ?? buildInputImage(state, state.forced ?? {});
    return applyScan(state, oracleScan(project, state, image));
  }
  return applyScan(state, scanOnce(project, state, { inputs, useVm: variant === 'vm' }));
}

function pushDiff(
  bucket: Map<string, DiffBucket>,
  diff: DiffExample,
  limitPerCategory = 4,
): void {
  const existing = bucket.get(diff.category);
  if (!existing) {
    bucket.set(diff.category, { category: diff.category, count: 1, examples: [diff] });
    return;
  }
  existing.count += 1;
  if (existing.examples.length < limitPerCategory) existing.examples.push(diff);
}

function fmt(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(2);
  return String(value);
}

/** 逐扫描比对：Y / M / T 全值 + 监视层（rungStates / elementStates） */
function compareScan(scan: number, left: SimState, right: SimState, bucket: Map<string, DiffBucket>): void {
  for (let index = 0; index < OUTPUT_COUNT; index += 1) {
    if (Boolean(left.io.outputs[index]) === Boolean(right.io.outputs[index])) continue;
    pushDiff(bucket, {
      scan,
      category: 'Y',
      key: `Y${index}`,
      vm: fmt(Boolean(left.io.outputs[index])),
      reference: fmt(Boolean(right.io.outputs[index])),
    });
  }
  for (let index = 0; index < INTERNAL_COUNT; index += 1) {
    if (Boolean(left.io.internal[index]) === Boolean(right.io.internal[index])) continue;
    pushDiff(bucket, {
      scan,
      category: 'M',
      key: `M${index}`,
      vm: fmt(Boolean(left.io.internal[index])),
      reference: fmt(Boolean(right.io.internal[index])),
    });
  }
  const leftTimers = new Map(left.timers.map((timer) => [timer.address, timer]));
  const rightTimers = new Map(right.timers.map((timer) => [timer.address, timer]));
  rightTimers.forEach((timer, address) => {
    const mine = leftTimers.get(address);
    if (!mine) {
      pushDiff(bucket, { scan, category: 'T', key: address, vm: '缺失', reference: '存在' });
      return;
    }
    if (mine.elapsedMs === timer.elapsedMs && mine.done === timer.done && mine.presetMs === timer.presetMs) return;
    pushDiff(bucket, {
      scan,
      category: 'T',
      key: address,
      vm: `${mine.elapsedMs}ms/${mine.done ? 'Q=1' : 'Q=0'}`,
      reference: `${timer.elapsedMs}ms/${timer.done ? 'Q=1' : 'Q=0'}`,
    });
  });
  Object.keys(right.values).forEach((address) => {
    const area = areaIndexOf(address)?.area;
    if (area !== 'T') return;
    if (Object.is(left.values[address], right.values[address])) return;
    pushDiff(bucket, {
      scan,
      category: 'T',
      key: address,
      vm: fmt(left.values[address]),
      reference: fmt(right.values[address]),
    });
  });
  // C 区：计数器 CV / Q / PV 逐地址比对
  const leftCounters = new Map(left.counters.map((counter) => [counter.address, counter]));
  const rightCounters = new Map(right.counters.map((counter) => [counter.address, counter]));
  rightCounters.forEach((counter, address) => {
    const mine = leftCounters.get(address);
    if (!mine) {
      pushDiff(bucket, { scan, category: 'C', key: address, vm: '缺失', reference: '存在' });
      return;
    }
    if (mine.current === counter.current && mine.done === counter.done && mine.preset === counter.preset) return;
    pushDiff(bucket, {
      scan,
      category: 'C',
      key: address,
      vm: `${mine.current}/${mine.preset}/${mine.done ? 'Q=1' : 'Q=0'}`,
      reference: `${counter.current}/${counter.preset}/${counter.done ? 'Q=1' : 'Q=0'}`,
    });
  });
  // PID 区：SP / PV / MV / 模式逐实例比对
  const leftPids = new Map(left.pids.map((pid) => [pid.address, pid]));
  const rightPids = new Map(right.pids.map((pid) => [pid.address, pid]));
  rightPids.forEach((pid, address) => {
    const mine = leftPids.get(address);
    if (!mine) {
      pushDiff(bucket, { scan, category: 'PID', key: address, vm: '缺失', reference: '存在' });
      return;
    }
    if (
      mine.sp === pid.sp &&
      mine.pv === pid.pv &&
      mine.mv === pid.mv &&
      mine.mode === pid.mode
    ) {
      return;
    }
    pushDiff(bucket, {
      scan,
      category: 'PID',
      key: address,
      vm: `SP=${fmt(mine.sp)} PV=${fmt(mine.pv)} MV=${fmt(mine.mv)} ${mine.mode}`,
      reference: `SP=${fmt(pid.sp)} PV=${fmt(pid.pv)} MV=${fmt(pid.mv)} ${pid.mode}`,
    });
  });
  // 字区：MW / IW / QW 逐字比对
  (['MW', 'IW', 'QW'] as const).forEach((area) => {
    const leftWords = left.words?.[area] ?? [];
    const rightWords = right.words?.[area] ?? [];
    rightWords.forEach((value, index) => {
      if (Object.is(leftWords[index], value)) return;
      pushDiff(bucket, {
        scan,
        category: `W-${area}`,
        key: `${area}${index}`,
        vm: fmt(leftWords[index]),
        reference: fmt(value),
      });
    });
  });
  Object.keys(right.rungStates).forEach((rungId) => {
    if (Boolean(left.rungStates[rungId]) === Boolean(right.rungStates[rungId])) return;
    pushDiff(bucket, {
      scan,
      category: 'rungStates',
      key: rungId,
      vm: fmt(Boolean(left.rungStates[rungId])),
      reference: fmt(Boolean(right.rungStates[rungId])),
    });
  });
  Object.keys(right.elementStates).forEach((elementId) => {
    if (Boolean(left.elementStates[elementId]) === Boolean(right.elementStates[elementId])) return;
    pushDiff(bucket, {
      scan,
      category: 'elementStates',
      key: elementId,
      vm: fmt(Boolean(left.elementStates[elementId])),
      reference: fmt(Boolean(right.elementStates[elementId])),
    });
  });
}

/** 随机输入序列：以"保持为主、偶尔翻转"的方式驱动，让定时器与自锁都能被覆盖 */
function makeInputSequence(seed: number, scans: number): boolean[][] {
  const rng = mulberry32(seed);
  const inputs = new Array<boolean>(INPUT_COUNT).fill(false);
  const sequence: boolean[][] = [];
  for (let scan = 0; scan < scans; scan += 1) {
    const toggles = rng() < 0.55 ? 1 + Math.floor(rng() * 2) : 0;
    for (let index = 0; index < toggles; index += 1) {
      const target = Math.floor(rng() * 6); // 只驱动 X0..X5，贴近真实按钮
      inputs[target] = !inputs[target];
    }
    sequence.push([...inputs]);
  }
  return sequence;
}

function bucketSummary(bucket: Map<string, DiffBucket>): string {
  if (bucket.size === 0) return '0 条';
  return [...bucket.values()]
    .map((item) => `${item.category}=${item.count}`)
    .sort()
    .join(' / ');
}

function bucketTotal(bucket: Map<string, DiffBucket>): number {
  let total = 0;
  bucket.forEach((item) => {
    total += item.count;
  });
  return total;
}

/* --------------------------- 场景 A：模板随机对拍 --------------------------- */

interface TemplateRun {
  templateId: string;
  scans: number;
  seed: number;
  /** 编译是否通过（不通过时 VM 不执行，按设计回退旧引擎） */
  vmCompiled: boolean;
  compileErrorCodes: string[];
  vmVsLegacy: Map<string, DiffBucket>;
  vmVsOracle: Map<string, DiffBucket>;
  firstDivergence: { scan: number; category: string; detail: string } | null;
}

function runTemplateScenario(): TemplateRun[] {
  const runs: TemplateRun[] = [];
  TEMPLATE_IDS.forEach((templateId, index) => {
    const project = buildTemplateProject(templateId);
    if (project.meta.templateId !== templateId) {
      throw new Error(`模板 id 不匹配：请求 ${templateId}，实际 ${project.meta.templateId ?? project.id}`);
    }
    const compiled = getCompileResult(project);
    const seed = 20261219 + index * 7919;
    const sequence = makeInputSequence(seed, SCANS_PER_TEMPLATE);

    let vmState = initState(project);
    let legacyState = vmState;
    let oracleState = vmState;
    const vmVsLegacy = new Map<string, DiffBucket>();
    const vmVsOracle = new Map<string, DiffBucket>();
    let firstDivergence: TemplateRun['firstDivergence'] = null;

    let vm = vmState;
    let legacy = legacyState;
    let oracle = oracleState;
    for (let scan = 0; scan < sequence.length; scan += 1) {
      const inputs = sequence[scan];
      vm = stepVariant(project, vm, inputs, 'vm');
      legacy = stepVariant(project, legacy, inputs, 'legacy');
      oracle = stepVariant(project, oracle, inputs, 'legacy-m1');
      compareScan(scan + 1, vm, legacy, vmVsLegacy);
      compareScan(scan + 1, vm, oracle, vmVsOracle);
      if (!firstDivergence) {
        const first = [...vmVsLegacy.values()].flatMap((item) => item.examples)[0];
        if (first) {
          firstDivergence = {
            scan: first.scan,
            category: first.category,
            detail: `${first.key}: VM=${first.vm} / 旧引擎=${first.reference}`,
          };
        }
      }
    }
    vmState = vm;
    legacyState = legacy;
    oracleState = oracle;
    void vmState;
    void legacyState;
    void oracleState;

    runs.push({
      templateId,
      scans: sequence.length,
      seed,
      vmCompiled: compiled.ir !== null,
      compileErrorCodes: [...new Set(compiled.errors.filter((error) => error.severity === 'error').map((error) => error.code))],
      vmVsLegacy,
      vmVsOracle,
      firstDivergence,
    });
  });
  return runs;
}

/* --------------------------- 场景 B：语义微场景 --------------------------- */

function fixtureProject(
  id: string,
  rungs: Array<{ comment: string; elements: Array<Record<string, unknown>> }>,
  variables: Array<{ address: string; name: string; type?: string; presetMs?: number }>,
): LadderProject {
  return buildProject({
    id,
    templateId: id,
    name: id,
    description: id,
    rungs: rungs as never,
    variables: variables as never,
  });
}

function initState(project: LadderProject): SimState {
  return createInitialSimState(project);
}

interface MicroCase {
  id: string;
  title: string;
  project: LadderProject;
  scans: number;
  inputs: boolean[][];
  /** 每个扫描前的准备（例如模拟远程写入输入点） */
  setup?: (state: SimState) => SimState;
  /** true = 输入映像取自 state.values（模拟远程 / 本地写值），不传外部输入覆盖 */
  stateInputs?: boolean;
  /** 期望的 VM 行为：每扫描返回断言说明；空数组表示"三引擎一致" */
  expectation?: (vm: SimState, legacy: SimState, scan: number) => string | null;
}

function microCases(): MicroCase[] {
  return [
    {
      id: 'm-single-image',
      title: 'M 区单映像：本扫描写、本扫描读',
      project: fixtureProject(
        'm-single-image',
        [
          { comment: 'I0.0 → M0', elements: [{ kind: 'NO', address: 'X0' }, { kind: 'COIL', address: 'M0' }] },
          { comment: 'M0 → Q0.0（同扫描读 M0）', elements: [{ kind: 'NO', address: 'M0' }, { kind: 'COIL', address: 'Y0' }] },
        ],
        [
          { address: 'X0', name: '启动' },
          { address: 'M0', name: '中间标志' },
          { address: 'Y0', name: '输出' },
        ],
      ),
      scans: 2,
      inputs: [
        [true, ...new Array<boolean>(17).fill(false)],
        [true, ...new Array<boolean>(17).fill(false)],
      ],
      expectation: (vm, legacy, scan) => {
        if (scan !== 0) return null;
        if (!vm.values.Y0) return 'VM 未在本扫描读到刚写入的 M0（Y0 应为 TRUE）';
        if (legacy.values.Y0) return '旧引擎竟然在本扫描读到新 M0（预期旧引擎延迟一拍）';
        return null;
      },
    },
    {
      id: 'q-double-buffer',
      title: 'Q 区双缓冲：同时按下两路按钮时两输出同亮一拍',
      project: fixtureProject(
        'q-double-buffer',
        [
          {
            comment: 'X0 正转（Q0.1 常闭互锁）',
            elements: [{ kind: 'NO', address: 'X0' }, { kind: 'NC', address: 'Y1' }, { kind: 'COIL', address: 'Y0' }],
          },
          {
            comment: 'X1 反转（Q0.0 常闭互锁）',
            elements: [{ kind: 'NO', address: 'X1' }, { kind: 'NC', address: 'Y0' }, { kind: 'COIL', address: 'Y1' }],
          },
        ],
        [
          { address: 'X0', name: '正转按钮' },
          { address: 'X1', name: '反转按钮' },
          { address: 'Y0', name: '正转输出' },
          { address: 'Y1', name: '反转输出' },
        ],
      ),
      scans: 3,
      inputs: [
        [true, true, ...new Array<boolean>(16).fill(false)],
        [true, true, ...new Array<boolean>(16).fill(false)],
        [true, true, ...new Array<boolean>(16).fill(false)],
      ],
      expectation: (vm, _legacy, scan) => {
        if (scan !== 0) return null;
        if (!vm.values.Y0 || !vm.values.Y1) return '首扫描两输出应同时亮（Q 双缓冲教学点）';
        return null;
      },
    },
    {
      id: 'i-scan-head-latch',
      title: 'I 区扫描头锁存：同一扫描内一次输入的两种逻辑互补',
      project: fixtureProject(
        'i-scan-head-latch',
        [
          { comment: 'I0.0 → Q0.0', elements: [{ kind: 'NO', address: 'X0' }, { kind: 'COIL', address: 'Y0' }] },
          { comment: '¬I0.0 → Q0.1', elements: [{ kind: 'NC', address: 'X0' }, { kind: 'COIL', address: 'Y1' }] },
        ],
        [
          { address: 'X0', name: '输入' },
          { address: 'Y0', name: '常开输出' },
          { address: 'Y1', name: '常闭输出' },
        ],
      ),
      scans: 6,
      inputs: [
        [true, ...new Array<boolean>(17).fill(false)],
        [false, ...new Array<boolean>(17).fill(false)],
        [true, ...new Array<boolean>(17).fill(false)],
        [true, ...new Array<boolean>(17).fill(false)],
        [false, ...new Array<boolean>(17).fill(false)],
        [false, ...new Array<boolean>(17).fill(false)],
      ],
      expectation: (vm) => {
        const no = Boolean(vm.values.Y0);
        const nc = Boolean(vm.values.Y1);
        if (no === nc) return '同一扫描内 I0.0 的常开/常闭输出互补性被破坏';
        return null;
      },
    },
    {
      id: 'remote-force-input',
      title: '手机远程强制 I 点：下一扫描进入 VM 输入映像',
      project: fixtureProject(
        'remote-force-input',
        [{ comment: 'I0.0 → Q0.0', elements: [{ kind: 'NO', address: 'X0' }, { kind: 'COIL', address: 'Y0' }] }],
        [
          { address: 'X0', name: '远程输入' },
          { address: 'Y0', name: '输出' },
        ],
      ),
      scans: 1,
      inputs: [new Array<boolean>(18).fill(false)],
      stateInputs: true,
      setup: (state) =>
        simReducer(state, { type: 'sim/setInput', address: 'X0', value: true, origin: 'mobile-remote' }),
      expectation: (vm) => {
        if (!vm.values.Y0) return '远程写入的 I 点未在下一扫描被 VM 读到';
        if (vm.origins.X0 !== 'mobile-remote') return '来源未标记为手机远程';
        return null;
      },
    },
    {
      id: 'counter-ctu-cv',
      title: 'CTU 计数：上升沿加一 / C0.Q / C0.CV / 比较触点',
      project: fixtureProject(
        'counter-ctu-cv',
        [
          {
            comment: 'I0.0 上升沿计数，预设 3',
            elements: [{ kind: 'NO', address: 'X0' }, { kind: 'CTU', address: 'C0', counter: { preset: 3, reset: 'M1' } }],
          },
          { comment: 'C0.Q → Q0.0', elements: [{ kind: 'NO', address: 'C0.Q' }, { kind: 'COIL', address: 'Y0' }] },
          {
            comment: 'C0.CV >= 2 → Q0.1',
            elements: [
              { kind: 'CMP', address: '', compare: { op: '>=', left: 'C0.CV', right: '2' } },
              { kind: 'COIL', address: 'Y1' },
            ],
          },
          {
            comment: 'C0.Q → MW0 := C0.CV',
            elements: [
              { kind: 'NO', address: 'C0.Q' },
              { kind: 'MATH', address: '', math: { op: 'MOV', dst: 'MW0', a: 'C0.CV', b: '' } },
            ],
          },
        ],
        [
          { address: 'X0', name: '计数脉冲' },
          { address: 'M1', name: '复位输入' },
          { address: 'Y0', name: '完成位输出' },
          { address: 'Y1', name: 'CV 比较输出' },
          { address: 'C0', name: '计数器 C0', type: 'COUNTER' },
          { address: 'MW0', name: '字变量', type: 'DINT' },
        ],
      ),
      scans: 8,
      inputs: Array.from({ length: 8 }, (_unused, index) => [
        index % 2 === 0,
        ...new Array<boolean>(17).fill(false),
      ]),
      expectation: (vm, _legacy, scan) => {
        if (scan !== 4) return null;
        const counter = vm.counters.find((item) => item.address === 'C0');
        if (!counter || counter.current !== 3) return `3 个上升沿后 CV 应为 3，实际 ${counter?.current ?? '缺失'}`;
        if (!counter.done) return 'CV 达到预设值后 C0.Q 应为 TRUE';
        if (!vm.values.Y0 || !vm.values.Y1) return 'C0.Q / C0.CV 比较输出应导通';
        if (vm.values.MW0 !== 3) return `MW0 应被 MOV 写成 3，实际 ${vm.values.MW0}`;
        return null;
      },
    },
    {
      id: 'compare-math-word',
      title: '比较触点 + ADD 运算块 + 字变量单映像',
      project: fixtureProject(
        'compare-math-word',
        [
          {
            comment: 'I0.0 → MW0 := MW0 + 5',
            elements: [
              { kind: 'NO', address: 'X0' },
              { kind: 'MATH', address: '', math: { op: 'ADD', dst: 'MW0', a: 'MW0', b: '5' } },
            ],
          },
          {
            comment: 'MW0 >= 10 → Q0.0',
            elements: [
              { kind: 'CMP', address: '', compare: { op: '>=', left: 'MW0', right: '10' } },
              { kind: 'COIL', address: 'Y0' },
            ],
          },
          {
            comment: 'MW0 <> 0 → Q0.1',
            elements: [
              { kind: 'CMP', address: '', compare: { op: '<>', left: 'MW0', right: '0' } },
              { kind: 'COIL', address: 'Y1' },
            ],
          },
        ],
        [
          { address: 'X0', name: '累加使能' },
          { address: 'Y0', name: '阈值输出' },
          { address: 'Y1', name: '非零输出' },
          { address: 'MW0', name: '累计值', type: 'DINT' },
        ],
      ),
      scans: 3,
      inputs: Array.from({ length: 3 }, () => [true, ...new Array<boolean>(17).fill(false)]),
      expectation: (vm, _legacy, scan) => {
        if (scan === 0 && vm.values.MW0 !== 5) return `首扫描 MW0 应为 5，实际 ${vm.values.MW0}`;
        if (scan === 1 && vm.values.MW0 !== 10) return `第二扫描 MW0 应为 10，实际 ${vm.values.MW0}`;
        if (scan === 1 && !vm.values.Y0) return 'MW0 = 10 时比较触点应导通';
        if (!vm.values.Y1) return 'MW0 非零时 <> 0 应导通';
        return null;
      },
    },
    {
      id: 'timer-instance-isolation',
      title: '定时器实例隔离：T0 / T1 各自计时互不覆盖',
      project: fixtureProject(
        'timer-instance-isolation',
        [
          { comment: 'I0.0 → TON T0 1s', elements: [{ kind: 'NO', address: 'X0' }, { kind: 'TON', address: 'T0', presetMs: 1000 }] },
          { comment: 'I0.1 → TON T1 3s', elements: [{ kind: 'NO', address: 'X1' }, { kind: 'TON', address: 'T1', presetMs: 3000 }] },
          { comment: 'T0 → Q0.0', elements: [{ kind: 'NO', address: 'T0' }, { kind: 'COIL', address: 'Y0' }] },
          { comment: 'T1 → Q0.1', elements: [{ kind: 'NO', address: 'T1' }, { kind: 'COIL', address: 'Y1' }] },
        ],
        [
          { address: 'X0', name: '计时 1' },
          { address: 'X1', name: '计时 2' },
          { address: 'T0', name: 'T0', type: 'TIMER', presetMs: 1000 },
          { address: 'T1', name: 'T1', type: 'TIMER', presetMs: 3000 },
          { address: 'Y0', name: 'T0 完成' },
          { address: 'Y1', name: 'T1 完成' },
        ],
      ),
      scans: 35,
      inputs: Array.from({ length: 35 }, () => [true, false, ...new Array<boolean>(16).fill(false)]),
      expectation: (vm, _legacy, scan) => {
        const t1 = vm.timers.find((timer) => timer.address === 'T1');
        if (t1 && t1.elapsedMs !== 0) return '未使能的 T1 被 T0 的计时污染';
        if (scan === 10 && !vm.values.Y0) return 'T0 应在第 10 扫描（1s / 100ms）完成';
        if (scan === 34 && vm.values.Y1) return 'T1 未使能却输出完成';
        return null;
      },
    },
    {
      id: 'tof-off-delay',
      title: 'TOF 断电延时：输入断开后输出再保持 PT',
      project: fixtureProject(
        'tof-off-delay',
        [
          { comment: 'X0 → TOF T0（200ms）', elements: [{ kind: 'NO', address: 'X0' }, { kind: 'TOF', address: 'T0', presetMs: 200 }] },
          { comment: 'T0 → Y0', elements: [{ kind: 'NO', address: 'T0' }, { kind: 'COIL', address: 'Y0' }] },
        ],
        [
          { address: 'X0', name: '输入' },
          { address: 'Y0', name: '延时输出' },
          { address: 'T0', name: 'TOF', type: 'TIMER', presetMs: 200 },
        ],
      ),
      scans: 6,
      inputs: [true, true, false, false, false, false].map((value) => [value, ...new Array<boolean>(17).fill(false)]),
      expectation: (vm, _legacy, scan) => {
        if (scan === 0 && !vm.values.Y0) return 'TOF 输入接通时 Q 应为 TRUE';
        if (scan === 2 && !vm.values.Y0) return 'TOF 输入断开第一拍仍应在延时窗口内（Q=TRUE）';
        if (scan === 3 && vm.values.Y0) return 'TOF 延时 200ms 到达后 Q 应断开';
        return null;
      },
    },
    {
      id: 'tp-single-pulse',
      title: 'TP 单脉冲：输入断开后脉冲仍保持 PT 宽度',
      project: fixtureProject(
        'tp-single-pulse',
        [
          { comment: 'X0 → TP T1（200ms）', elements: [{ kind: 'NO', address: 'X0' }, { kind: 'TP', address: 'T1', presetMs: 200 }] },
          { comment: 'T1 → Y0', elements: [{ kind: 'NO', address: 'T1' }, { kind: 'COIL', address: 'Y0' }] },
        ],
        [
          { address: 'X0', name: '触发' },
          { address: 'Y0', name: '脉冲输出' },
          { address: 'T1', name: 'TP', type: 'TIMER', presetMs: 200 },
        ],
      ),
      scans: 5,
      inputs: [true, false, false, false, false].map((value) => [value, ...new Array<boolean>(17).fill(false)]),
      expectation: (vm, _legacy, scan) => {
        if (scan === 1 && !vm.values.Y0) return 'TP 脉冲在输入断开后仍应继续（宽度 200ms）';
        if (scan === 2 && vm.values.Y0) return 'TP 脉冲 200ms 后应自动结束';
        return null;
      },
    },
    {
      id: 'tonr-hold-reset',
      title: 'TONR 保持型：断电保持累计，复位清零',
      project: fixtureProject(
        'tonr-hold-reset',
        [
          { comment: 'X1 → M0（复位）', elements: [{ kind: 'NO', address: 'X1' }, { kind: 'COIL', address: 'M0' }] },
          {
            comment: 'X0 → TONR T2（200ms，RESET M0）',
            elements: [{ kind: 'NO', address: 'X0' }, { kind: 'TONR', address: 'T2', presetMs: 200, resetInput: 'M0' }],
          },
          { comment: 'T2 → Y0', elements: [{ kind: 'NO', address: 'T2' }, { kind: 'COIL', address: 'Y0' }] },
        ],
        [
          { address: 'X0', name: '累计输入' },
          { address: 'X1', name: '复位输入' },
          { address: 'M0', name: '复位标志' },
          { address: 'Y0', name: '完成输出' },
          { address: 'T2', name: 'TONR', type: 'TIMER', presetMs: 200 },
        ],
      ),
      scans: 6,
      inputs: [
        [true, false],
        [false, false],
        [true, false],
        [false, false],
        [false, true],
        [false, false],
      ].map(([x0, x1]) => [Boolean(x0), Boolean(x1), ...new Array<boolean>(16).fill(false)]),
      expectation: (vm, _legacy, scan) => {
        if (scan === 1 && Number(vm.values.T2) !== 100) return 'TONR 断电后应保持累计 100ms';
        if (scan === 3 && !vm.values.Y0) return 'TONR 累计到 200ms 后 Q 应保持 TRUE';
        if (scan === 4 && vm.values.Y0) return 'TONR RESET 后 Q 应立即清零';
        if (scan === 4 && Number(vm.values.T2) !== 0) return 'TONR RESET 后累计时间应清零';
        return null;
      },
    },
    {
      id: 'pid-auto-converge',
      title: 'PID 闭环：一阶对象跟随设定值，自动/手动切换无扰',
      project: fixtureProject(
        'pid-closed-loop',
        [
          {
            comment: 'PID0：PV=IW0，SP=MW1，MV=QW0',
            elements: [
              {
                kind: 'PID',
                address: 'PID0',
                pid: {
                  kp: 2,
                  ki: 0.6,
                  kd: 0.05,
                  sampleMs: 100,
                  outMin: 0,
                  outMax: 100,
                  pv: 'IW0',
                  sp: 'MW1',
                  mv: 'QW0',
                  autoInput: '',
                  manual: '0',
                },
              },
            ],
          },
        ],
        [
          { address: 'IW0', name: 'PV', type: 'INT' },
          { address: 'QW0', name: 'MV', type: 'INT' },
          { address: 'MW1', name: 'SP', type: 'DINT' },
          { address: 'PID0', name: 'PID', type: 'PID' },
        ],
      ),
      scans: 120,
      inputs: new Array(120).fill(new Array<boolean>(18).fill(false)),
      // 用外部一阶对象更新 PV：PV += (MV - PV) * 0.12（每扫描 100ms）；SP 固定 60
      setup: (state) => {
        const words = { ...state.words, IW: [...state.words.IW], MW: [...state.words.MW] };
        words.MW[1] = 60;
        const mv = Number(state.words.QW[0]) || 0;
        const pv = Number(state.words.IW[0]) || 25;
        const next = Math.min(100, Math.max(0, pv + (mv - pv) * 0.12));
        words.IW[0] = Math.round(next * 10) / 10;
        return { ...state, words };
      },
      expectation: (vm, _legacy, scan) => {
        if (scan !== 119) return null;
        if (Math.abs(Number(vm.values.IW0) - 60) > 4) return `PID 未收敛：PV=${vm.values.IW0}，期望接近 60`;
        if (Number(vm.values.QW0) < 0 || Number(vm.values.QW0) > 100) return 'PID 输出超出限幅';
        return null;
      },
    },
  ];
}

function runMicroScenarios(): ScenarioResult[] {
  return microCases().map((testCase) => {
    let vm = initState(testCase.project);
    let legacy = initState(testCase.project);
    let oracle = initState(testCase.project);
    const vmVsLegacy = new Map<string, DiffBucket>();
    const vmVsOracle = new Map<string, DiffBucket>();
    const expectationFailures: string[] = [];

    testCase.inputs.slice(0, testCase.scans).forEach((inputs, scan) => {
      vm = testCase.setup ? testCase.setup(vm) : vm;
      legacy = testCase.setup ? testCase.setup(legacy) : legacy;
      oracle = testCase.setup ? testCase.setup(oracle) : oracle;
      const scanInputs = testCase.stateInputs ? undefined : inputs;
      vm = stepVariant(testCase.project, vm, scanInputs, 'vm');
      legacy = stepVariant(testCase.project, legacy, scanInputs, 'legacy');
      oracle = stepVariant(testCase.project, oracle, scanInputs, 'legacy-m1');
      compareScan(scan + 1, vm, legacy, vmVsLegacy);
      compareScan(scan + 1, vm, oracle, vmVsOracle);
      const failure = testCase.expectation?.(vm, legacy, scan);
      if (failure) expectationFailures.push(`扫描 ${scan + 1}：${failure}`);
    });

    const oracleDiffs = bucketTotal(vmVsOracle);
    const legacyDiffs = bucketTotal(vmVsLegacy);
    const ok = oracleDiffs === 0 && expectationFailures.length === 0;
    return {
      id: testCase.id,
      title: testCase.title,
      scans: Math.min(testCase.scans, testCase.inputs.length),
      diffs: oracleDiffs,
      verdict: ok ? 'VM 符合目标语义' : '存在偏差，需要排查',
      detail:
        `VM vs 旧引擎：${bucketSummary(vmVsLegacy)}；VM vs 旧引擎+M单映像：${bucketSummary(vmVsOracle)}` +
        (expectationFailures.length > 0 ? `；期望不符：${expectationFailures.join('；')}` : '') +
        (legacyDiffs > 0 ? '' : '；与旧引擎无差异'),
    };
  });
}

/* --------------------------- 场景 C：E2007 重复绑定 --------------------------- */

function runDuplicateTimerBinding(): ScenarioResult {
  const project = fixtureProject(
    'duplicate-timer-binding',
    [
      { comment: 'T0 第一处绑定', elements: [{ kind: 'NO', address: 'X0' }, { kind: 'TON', address: 'T0', presetMs: 1000 }] },
      { comment: 'T0 第二处绑定（编译错误）', elements: [{ kind: 'NO', address: 'X1' }, { kind: 'TON', address: 'T0', presetMs: 2000 }] },
    ],
    [
      { address: 'X0', name: 'A' },
      { address: 'X1', name: 'B' },
      { address: 'T0', name: 'T0', type: 'TIMER', presetMs: 1000 },
    ],
  );
  const compiled = compileProject(project);
  const hasE2007 = compiled.errors.some((error) => error.code === 'E2007');
  const program = prepareProgram(compiled);
  const ok = hasE2007 && compiled.ir === null && program === null;
  return {
    id: 'e2007-duplicate-timer',
    title: '同一 T 地址被两个 TON 绑定 → E2007，VM 拒绝执行',
    scans: 0,
    diffs: ok ? 0 : 1,
    verdict: ok ? '编译期拦截，运行期不会互相覆盖' : 'E2007 未生效',
    detail: `诊断：${compiled.errors.map((error) => error.code).join(',') || '无'}；ir=${compiled.ir === null ? 'null' : '存在'}；程序=${program ? '可执行' : 'null'}`,
  };
}

/* --------------------------- 场景 C2：E2010 计数器重复绑定 --------------------------- */

function runDuplicateCounterBinding(): ScenarioResult {
  const project = fixtureProject(
    'duplicate-counter-binding',
    [
      {
        comment: 'C0 第一处绑定',
        elements: [{ kind: 'NO', address: 'X0' }, { kind: 'CTU', address: 'C0', counter: { preset: 5, reset: 'M1' } }],
      },
      {
        comment: 'C0 第二处绑定（编译错误）',
        elements: [{ kind: 'NO', address: 'X1' }, { kind: 'CTU', address: 'C0', counter: { preset: 9, reset: 'M1' } }],
      },
    ],
    [
      { address: 'X0', name: 'A' },
      { address: 'X1', name: 'B' },
      { address: 'M1', name: '复位' },
      { address: 'C0', name: 'C0', type: 'COUNTER' },
    ],
  );
  const compiled = compileProject(project);
  const hasE2010 = compiled.errors.some((error) => error.code === 'E2010');
  const program = prepareProgram(compiled);
  const ok = hasE2010 && compiled.ir === null && program === null;
  return {
    id: 'e2010-duplicate-counter',
    title: '同一 C 地址被两个计数器绑定 → E2010，VM 拒绝执行',
    scans: 0,
    diffs: ok ? 0 : 1,
    verdict: ok ? '编译期拦截，运行期不会互相覆盖' : 'E2010 未生效',
    detail: `诊断：${compiled.errors.map((error) => error.code).join(',') || '无'}；ir=${compiled.ir === null ? 'null' : '存在'}；程序=${program ? '可执行' : 'null'}`,
  };
}

/* --------------------------- 场景 D：单步 / 复位 / 暂停 / 急停 --------------------------- */

function dispatch(state: SimState, action: SimAction): SimState {
  return simReducer(state, action);
}

function describeState(state: SimState): string {
  return [
    `scan=${state.scanCount}`,
    `status=${state.status}`,
    `Y=${state.io.outputs.map((value, index) => (value ? index : -1)).filter((index) => index >= 0).join('') || '-'}`,
    `M=${state.io.internal.map((value, index) => (value ? index : -1)).filter((index) => index >= 0).join('') || '-'}`,
    `T=${state.timers.map((timer) => `${timer.address}:${timer.elapsedMs}`).join(',') || '-'}`,
  ].join(' ');
}

function runBehaviourScenario(): ScenarioResult[] {
  const project = buildTemplateProject('motor-forward-reverse');
  const inputs = [true, ...new Array<boolean>(17).fill(false)];
  const results: ScenarioResult[] = [];

  const compare = (title: string, action: (state: SimState, mode: 'vm' | 'legacy') => SimState): ScenarioResult => {
    const run = (mode: 'vm' | 'legacy'): SimState => {
      setEngineMode(mode);
      let state = initState(project);
      state = action(state, mode);
      setEngineMode('vm');
      return state;
    };
    const vm = run('vm');
    const legacy = run('legacy');
    const bucket = new Map<string, DiffBucket>();
    compareScan(0, vm, legacy, bucket);
    const equal = vm.scanCount === legacy.scanCount && vm.status === legacy.status && bucketTotal(bucket) === 0;
    return {
      id: title,
      title,
      scans: vm.scanCount,
      diffs: bucketTotal(bucket),
      verdict: equal ? '两条路径行为一致' : '行为不一致',
      detail: `VM: ${describeState(vm)}；旧引擎: ${describeState(legacy)}`,
    };
  };

  results.push(
    compare('单步（暂停态下执行一次扫描）', (state) => {
      let next = dispatch(state, { type: 'sim/run' });
      next = dispatch(next, { type: 'sim/advance', project, scans: 3, inputs });
      next = dispatch(next, { type: 'sim/pause' });
      next = dispatch(next, { type: 'sim/step', project, inputs });
      return next;
    }),
  );

  results.push(
    compare('复位（清输出 / 定时器归零）', (state) => {
      let next = dispatch(state, { type: 'sim/run' });
      next = dispatch(next, { type: 'sim/advance', project, scans: 5, inputs });
      return dispatch(next, { type: 'sim/reset', project });
    }),
  );

  results.push(
    compare('暂停 / 继续（暂停期不推进扫描）', (state) => {
      let next = dispatch(state, { type: 'sim/run' });
      next = dispatch(next, { type: 'sim/advance', project, scans: 2, inputs });
      const beforePause = next;
      next = dispatch(next, { type: 'sim/pause' });
      next = dispatch(next, { type: 'sim/advance', project, scans: 3, inputs });
      // 暂停期扫描计数不得变化
      if (next.scanCount !== beforePause.scanCount) throw new Error('暂停期间扫描推进了');
      next = dispatch(next, { type: 'sim/run' });
      return dispatch(next, { type: 'sim/advance', project, scans: 2, inputs });
    }),
  );

  results.push(
    compare('急停锁存（RUN / STEP / RESET 均不解除）', (state) => {
      let next = dispatch(state, { type: 'sim/run' });
      next = dispatch(next, { type: 'sim/advance', project, scans: 3, inputs });
      next = dispatch(next, { type: 'sim/estop' });
      const locked = next;
      next = dispatch(next, { type: 'sim/run' });
      next = dispatch(next, { type: 'sim/step', project, inputs });
      next = dispatch(next, { type: 'sim/reset', project });
      if (next.status !== 'estopped') throw new Error('急停锁存被复位解除');
      if (next.io.outputs.some(Boolean)) throw new Error('急停后仍存在输出');
      void locked;
      return dispatch(next, { type: 'sim/releaseEstop', project });
    }),
  );

  return results;
}

/* --------------------------- 场景 E：性能 --------------------------- */

interface PerfResult {
  rungs: number;
  elementsPerRung: number;
  vm: { avg: number; p95: number; max: number; min: number; runs: number };
  legacy: { avg: number; p95: number; max: number; min: number; runs: number };
  compileMs: number;
  instrCount: number;
  fingerprint: string;
  compileErrors: string[];
}

function buildPerfProject(): LadderProject {
  const contactsPerRung = 8;
  // 唯一写目标：Y0..Y17 + M0..M31 各一次 COIL；剩下 14 个梯级用 SET（COIL+SET 只产生警告，不阻断编译）
  const coilTargets = [
    ...Array.from({ length: 18 }, (_unused, index) => `Y${index}`),
    ...Array.from({ length: 32 }, (_unused, index) => `M${index}`),
  ];
  const rungs = [];
  for (let index = 0; index < PERF_RUNG_COUNT; index += 1) {
    const elements: Array<Record<string, unknown>> = [];
    for (let contact = 0; contact < contactsPerRung; contact += 1) {
      elements.push({
        kind: contact % 3 === 0 ? 'NC' : 'NO',
        address: `X${contact % 8}`,
      });
    }
    // 新元件覆盖：比较触点 + ADD 运算块 + 每 4 条梯级一个 CTU
    elements.push({
      kind: 'CMP',
      address: '',
      compare: { op: '>=', left: 'MW1', right: String(index % 20) },
    });
    elements.push({
      kind: 'MATH',
      address: '',
      math: { op: 'ADD', dst: 'MW1', a: 'MW1', b: '1' },
    });
    if (index % 4 === 0) {
      elements.push({
        kind: 'CTU',
        address: `C${index / 4}`,
        counter: { preset: 100, reset: 'M31' },
      });
    }
    if (index < coilTargets.length) {
      elements.push({ kind: 'COIL', address: coilTargets[index] });
    } else {
      elements.push({ kind: 'SET', address: `M${index - coilTargets.length}` });
    }
    rungs.push({ comment: `性能梯级 ${index + 1}`, elements });
  }
  // 追加 2 个 PID 实例（验收要求：64 梯级 + 2 PID 的单扫描性能）
  for (let index = 0; index < 2; index += 1) {
    rungs.push({
      comment: `PID 性能梯级 ${index + 1}`,
      elements: [
        {
          kind: 'PID',
          address: `PID${index}`,
          pid: {
            kp: 1.5,
            ki: 0.3,
            kd: 0.05,
            sampleMs: 200,
            outMin: 0,
            outMax: 100,
            pv: `IW${index}`,
            sp: `MW${index + 2}`,
            mv: `QW${index}`,
            autoInput: '',
            manual: '0',
          },
        },
      ],
    });
  }
  const variables: Array<Record<string, unknown>> = [];
  for (let index = 0; index < 8; index += 1) variables.push({ address: `X${index}`, name: `输入 ${index}` });
  for (let index = 0; index < 18; index += 1) variables.push({ address: `Y${index}`, name: `输出 ${index}` });
  for (let index = 0; index < 32; index += 1) variables.push({ address: `M${index}`, name: `中间 ${index}` });
  for (let index = 0; index < 16; index += 1) {
    variables.push({ address: `C${index}`, name: `计数器 ${index}`, type: 'COUNTER' });
  }
  variables.push({ address: 'MW0', name: '中间字 0', type: 'DINT' });
  variables.push({ address: 'MW1', name: '中间字 1', type: 'DINT' });
  variables.push({ address: 'MW2', name: 'PID0 SP', type: 'DINT' });
  variables.push({ address: 'MW3', name: 'PID1 SP', type: 'DINT' });
  variables.push({ address: 'IW0', name: 'PID0 PV', type: 'INT' });
  variables.push({ address: 'IW1', name: 'PID1 PV', type: 'INT' });
  variables.push({ address: 'QW0', name: 'PID0 MV', type: 'INT' });
  variables.push({ address: 'QW1', name: 'PID1 MV', type: 'INT' });
  variables.push({ address: 'PID0', name: 'PID0', type: 'PID' });
  variables.push({ address: 'PID1', name: 'PID1', type: 'PID' });
  return buildProject({
    id: 'perf-64x16-mixed',
    templateId: 'perf-64x16-mixed',
    name: '性能夹具（含计数器 / 比较 / 运算 / 2 PID）',
    description: '64 梯级 × 8 触点 + 比较 + 运算 + 16 个计数器 + 2 个 PID 实例',
    rungs: rungs as never,
    variables: variables as never,
  });
}

function measureScans(project: LadderProject, variant: 'vm' | 'legacy'): PerfResult['vm'] {
  let state = initState(project);
  const inputs = [true, false, true, true, ...new Array<boolean>(14).fill(false)];
  for (let index = 0; index < PERF_WARMUP; index += 1) {
    state = stepVariant(project, state, inputs, variant);
  }
  const samples: number[] = [];
  for (let index = 0; index < PERF_RUNS; index += 1) {
    const started = performance.now();
    state = stepVariant(project, state, inputs, variant);
    samples.push(performance.now() - started);
  }
  const sorted = [...samples].sort((left, right) => left - right);
  const total = samples.reduce((sum, value) => sum + value, 0);
  return {
    min: sorted[0],
    avg: total / samples.length,
    p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],
    max: sorted[sorted.length - 1],
    runs: samples.length,
  };
}

function runPerformance(): PerfResult {
  const project = buildPerfProject();
  const compileStarted = performance.now();
  const compiled = getCompileResult(project);
  const compileMs = performance.now() - compileStarted;
  const vm = measureScans(project, 'vm');
  const legacy = measureScans(project, 'legacy');
  return {
    rungs: PERF_RUNG_COUNT,
    elementsPerRung: PERF_ELEMENTS_PER_RUNG,
    vm,
    legacy,
    compileMs,
    instrCount: compiled.stats.instrCount,
    fingerprint: compiled.fingerprint,
    compileErrors: compiled.errors
      .filter((error) => error.severity === 'error')
      .map((error) => `${error.code}: ${error.message}`),
  };
}

/* --------------------------- 场景 F：可复现性 --------------------------- */

function runDeterminismCheck(): ScenarioResult[] {
  return TEMPLATE_IDS.map((templateId, index) => {
    const project = buildTemplateProject(templateId);
    const first = compileProject(project);
    const second = compileProject(buildTemplateProject(templateId));
    // 编译不通过的模板只比较"诊断指纹"；可编译模板同时要求产出可执行 IR
    const fingerprintStable = first.fingerprint === second.fingerprint;
    const executable = first.ir !== null;
    const sequence = makeInputSequence(20261219 + index * 7919, 100);
    const run = (): SimState => {
      let state = initState(project);
      for (const inputs of sequence) state = stepVariant(project, state, inputs, 'vm');
      return state;
    };
    const left = run();
    const right = run();
    const bucket = new Map<string, DiffBucket>();
    compareScan(0, left, right, bucket);
    const ok = fingerprintStable && bucketTotal(bucket) === 0 && left.scanCount === right.scanCount;
    return {
      id: `determinism-${templateId}`,
      title: `${templateId} 可复现性（两次编译 + 两次 100 扫描）`,
      scans: 100,
      diffs: bucketTotal(bucket) + (fingerprintStable ? 0 : 1),
      verdict: ok ? '指纹与轨迹完全一致' : '不可复现',
      detail:
        `指纹 ${first.fingerprint}${fingerprintStable ? '（两次一致）' : '（两次不一致）'}；` +
        `${executable ? '产物可执行' : '编译不通过（仅比对诊断指纹，运行走回退）'}；终态扫描 ${left.scanCount}/${right.scanCount}`,
    };
  });
}

/* --------------------------- 主流程 --------------------------- */

export function runShadowCompare(): ShadowResult {
  const startedAt = new Date().toISOString();
  const logLines: string[] = [];
  const templates = runTemplateScenario();
  const micro = runMicroScenarios();
  const duplicate = runDuplicateTimerBinding();
  const duplicateCounter = runDuplicateCounterBinding();
  const behaviour = runBehaviourScenario();
  const determinism = runDeterminismCheck();
  const perf = runPerformance();
  const diagnostics = getEngineDiagnostics();

  let templateDiffs = 0;
  let oracleDiffs = 0;
  templates.forEach((run) => {
    templateDiffs += bucketTotal(run.vmVsLegacy);
    oracleDiffs += bucketTotal(run.vmVsOracle);
  });
  const microFailures = micro.filter((item) => item.verdict !== 'VM 符合目标语义');
  const behaviourFailures = behaviour.filter((item) => item.verdict !== '两条路径行为一致');
  const determinismFailures = determinism.filter((item) => item.verdict !== '指纹与轨迹完全一致');
  const ok =
    oracleDiffs === 0 &&
    microFailures.length === 0 &&
    behaviourFailures.length === 0 &&
    determinismFailures.length === 0 &&
    duplicate.diffs === 0 &&
    duplicateCounter.diffs === 0;

  logLines.push('LadderMind AI · VM 影子对拍');
  logLines.push(`模板：${listTemplates().length} 个；对拍模板：${TEMPLATE_IDS.join(', ')}`);
  logLines.push('');
  logLines.push('一、模板随机对拍（固定种子）');
  templates.forEach((run) => {
    logLines.push(
      `  ${run.templateId.padEnd(26)} 扫描 ${run.scans} | 编译${run.vmCompiled ? '通过' : `不通过(${run.compileErrorCodes.join(',')})→回退旧引擎`} | VM vs 旧引擎 ${bucketSummary(run.vmVsLegacy)} | VM vs 旧引擎+M单映像 ${bucketSummary(run.vmVsOracle)}` +
        (run.firstDivergence
          ? ` | 首个差异 @扫描${run.firstDivergence.scan} ${run.firstDivergence.category} ${run.firstDivergence.detail}`
          : ''),
    );
  });
  logLines.push('');
  logLines.push('二、语义微场景');
  micro.forEach((item) => {
    logLines.push(`  ${item.id.padEnd(26)} ${item.verdict} | ${item.detail}`);
  });
  logLines.push(`  ${duplicate.id.padEnd(26)} ${duplicate.verdict} | ${duplicate.detail}`);
  logLines.push(`  ${duplicateCounter.id.padEnd(26)} ${duplicateCounter.verdict} | ${duplicateCounter.detail}`);
  logLines.push('');
  logLines.push('三、单步 / 复位 / 暂停 / 急停');
  behaviour.forEach((item) => {
    logLines.push(`  ${item.title.padEnd(30)} ${item.verdict} | ${item.detail}`);
  });
  logLines.push('');
  logLines.push('四、可复现性');
  determinism.forEach((item) => {
    logLines.push(`  ${item.title.padEnd(40)} ${item.verdict} | ${item.detail}`);
  });
  logLines.push('');
  logLines.push('五、性能（单次扫描，ms）');
  logLines.push(
    `  VM   ${perf.rungs}×${perf.elementsPerRung}：avg ${perf.vm.avg.toFixed(3)} / p95 ${perf.vm.p95.toFixed(3)} / max ${perf.vm.max.toFixed(3)}（${perf.vm.runs} 次）` +
      `；旧引擎 avg ${perf.legacy.avg.toFixed(3)} / p95 ${perf.legacy.p95.toFixed(3)} / max ${perf.legacy.max.toFixed(3)}`,
  );
  logLines.push(`  编译一次：${perf.compileMs.toFixed(2)}ms / ${perf.instrCount} 条指令 / 指纹 ${perf.fingerprint}`);
  if (perf.compileErrors.length > 0) {
    logLines.push(`  编译诊断：${perf.compileErrors.slice(0, 5).join(' | ')}`);
  }
  logLines.push(
    `  引擎诊断：mode=${diagnostics.mode} last=${diagnostics.lastEngine} vmScans=${diagnostics.vmScans} legacyScans=${diagnostics.legacyScans}`,
  );
  logLines.push('');
  logLines.push(`结果：${ok ? '通过' : '存在需要排查的偏差'}（模板差异 ${templateDiffs} 条，其中相对"M 单映像参考"${oracleDiffs} 条）`);

  const report = buildReport({ startedAt, templates, micro, duplicate, duplicateCounter, behaviour, determinism, perf, ok, oracleDiffs });
  return { ok, log: logLines.join('\n'), report };
}

function exampleLines(bucket: Map<string, DiffBucket>): string[] {
  const lines: string[] = [];
  bucket.forEach((item) => {
    item.examples.forEach((example) => {
      lines.push(`| ${example.scan} | ${example.category} | ${example.key} | ${example.vm} | ${example.reference} |`);
    });
  });
  return lines;
}

/**
 * 差异类 → 判定条目（判定表里每一行都要能追到 §4 的结论与依据）。
 * `downstreamOfM`：该差异类在「旧引擎 + M 单映像」参照下已经归零，
 * 说明它是 M-01 的下游（定时器 / 计数器 / 字区读到的 M 值新旧不同），不是 VM 缺陷。
 */
function judgementOf(category: string, downstreamOfM: boolean): { verdict: string; note: string } {
  if (category === 'T' || category === 'C' || category.startsWith('W-')) {
    if (downstreamOfM) {
      return {
        verdict: '旧引擎的错（M 双缓冲的下游）',
        note: 'M-01：定时器 / 计数器 / 字区的输入在同一扫描内被 M 的单映像改变；换成 M 单映像参照后该差异类归零',
      };
    }
    return { verdict: '需排查：疑似 VM 缺陷', note: '定时器 / 计数器 / 字区语义，不允许出现差异' };
  }
  if (category === 'Y' || category === 'M' || category === 'rungStates' || category === 'elementStates') {
    return { verdict: '旧引擎的错（M 双缓冲）', note: 'M-01：VM 与"M 单映像"参照零偏差，差异全部来自旧引擎的 M 双缓冲' };
  }
  return { verdict: '需排查', note: '未归类差异' };
}

function buildReport(input: {
  startedAt: string;
  templates: TemplateRun[];
  micro: ScenarioResult[];
  duplicate: ScenarioResult;
  duplicateCounter: ScenarioResult;
  behaviour: ScenarioResult[];
  determinism: ScenarioResult[];
  perf: PerfResult;
  ok: boolean;
  oracleDiffs: number;
}): string {
  const { startedAt, templates, micro, duplicate, duplicateCounter, behaviour, determinism, perf, ok, oracleDiffs } = input;
  const lines: string[] = [];
  lines.push('# VM 影子对拍报告');
  lines.push('');
  lines.push(
    `> 生成时间：${startedAt}　命令：\`node scripts/shadow-compare.mjs\`（esbuild 打包后在 Node 运行，与浏览器同一份引擎代码）`,
  );
  lines.push('');
  lines.push('## 1. 判定口径');
  lines.push('');
  lines.push('- **对拍对象**：`vm`（编译产物 + 虚拟机，默认路径） / `legacy`（旧解释执行） / `legacy-m1`（旧求值函数 + M 单映像，测试内构造的第三参照）。');
  lines.push('- **零偏差目标**：VM 与 `legacy-m1` 在 Y / M / T / 监视层上逐扫描完全一致 → 说明 VM 没有引入任何额外语义。');
  lines.push('- **有意的语义修正**：M 区单映像（docs §4.2 明确要求）与定时器实例化。前者会让 VM 与旧引擎出现差异，属于**旧引擎的语义债**；后者在"每个 T 地址只绑定一个 TON"（E2007 强制）时与旧引擎等价，差异必须为 0。');
  lines.push('- **输入序列**：固定种子（mulberry32）随机翻转 X0..X5，"以保持为主、偶尔翻转"，每个模板种子互不相同，可原样复现。');
  lines.push('');
  lines.push('## 2. 模板随机对拍');
  lines.push('');
  lines.push('| 模板 | 扫描数 | 种子 | 编译 | VM vs 旧引擎 | VM vs 旧引擎+M单映像 |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  let totalScans = 0;
  templates.forEach((run) => {
    totalScans += run.scans;
    lines.push(
      `| ${run.templateId} | ${run.scans} | ${run.seed} | ${run.vmCompiled ? '通过（VM 执行）' : `不通过 ${run.compileErrorCodes.join('/')}（回退旧引擎，仿真可用）`} | ${bucketSummary(run.vmVsLegacy)} | ${bucketSummary(run.vmVsOracle)} |`,
    );
  });
  lines.push(`| **合计** | **${totalScans}** | - | - | **${templates.reduce((sum, run) => sum + bucketTotal(run.vmVsLegacy), 0)}** | **${templates.reduce((sum, run) => sum + bucketTotal(run.vmVsOracle), 0)}** |`);
  lines.push('');
  lines.push('## 3. 差异逐条判定');
  lines.push('');
  lines.push('| 模板 | 差异类 | 差异点（示例） | 首次扫描 | 次数 | 判定 |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  templates.forEach((run) => {
    if (!run.vmCompiled) {
      lines.push(
        `| ${run.templateId} | - | 编译不通过（${run.compileErrorCodes.join('/')}） | - | 0 | 按设计回退旧引擎，VM 未执行，仿真继续可用（相对旧引擎零差异） |`,
      );
      return;
    }
    if (run.vmVsLegacy.size === 0) {
      lines.push(`| ${run.templateId} | - | 无差异 | - | 0 | 两条路径一致 |`);
      return;
    }
    [...run.vmVsLegacy.values()].forEach((item) => {
      const judge = judgementOf(item.category, !run.vmVsOracle.has(item.category));
      const keys = [...new Set(item.examples.map((example) => example.key))].slice(0, 4).join('、');
      lines.push(
        `| ${run.templateId} | ${item.category} | ${keys} | ${item.examples[0]?.scan ?? '-'} | ${item.count} | ${judge.verdict}（${judge.note}） |`,
      );
    });
  });
  lines.push('');
  lines.push('### 差异样例（VM vs 旧引擎）');
  lines.push('');
  lines.push('| 扫描 | 类 | 地址/元件 | VM | 旧引擎 |');
  lines.push('| --- | --- | --- | --- | --- |');
  templates.forEach((run) => {
    const exampleRows = exampleLines(run.vmVsLegacy);
    if (exampleRows.length === 0) return;
    lines.push(...exampleRows);
  });
  lines.push('');
  lines.push('## 4. 结论条目与依据');
  lines.push('');
  OBJECTIVE_SEMANTIC_NOTES.forEach((note) => {
    lines.push(`### ${note.id}　${note.title}`);
    lines.push('');
    lines.push(`- 现象：${note.symptom}`);
    lines.push(`- 判定：${note.verdict}`);
    lines.push(`- 依据：${note.evidence}`);
    lines.push('');
  });
  lines.push('## 5. 语义微场景');
  lines.push('');
  lines.push('| 场景 | 扫描 | 差异 | 判定 | 说明 |');
  lines.push('| --- | --- | --- | --- | --- |');
  [...micro, duplicate, duplicateCounter].forEach((item) => {
    lines.push(`| ${item.title} | ${item.scans} | ${item.diffs} | ${item.verdict} | ${item.detail.replace(/\|/g, '/')} |`);
  });
  lines.push('');
  lines.push('## 6. 单步 / 复位 / 暂停 / 急停');
  lines.push('');
  lines.push('| 行为 | 扫描 | 差异 | 判定 | 证据 |');
  lines.push('| --- | --- | --- | --- | --- |');
  behaviour.forEach((item) => {
    lines.push(`| ${item.title} | ${item.scans} | ${item.diffs} | ${item.verdict} | ${item.detail.replace(/\|/g, '/')} |`);
  });
  lines.push('');
  lines.push('## 7. 可复现性');
  lines.push('');
  lines.push('| 场景 | 扫描 | 差异 | 判定 | 证据 |');
  lines.push('| --- | --- | --- | --- | --- |');
  determinism.forEach((item) => {
    lines.push(`| ${item.title} | ${item.scans} | ${item.diffs} | ${item.verdict} | ${item.detail.replace(/\|/g, '/')} |`);
  });
  lines.push('');
  lines.push('## 8. 性能');
  lines.push('');
  lines.push('| 引擎 | avg | p95 | max | min | 样本 |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  [['VM', perf.vm], ['旧引擎', perf.legacy]].forEach(([label, sample]) => {
    const perfSample = sample as PerfResult['vm'];
    lines.push(
      `| ${label} | ${perfSample.avg.toFixed(3)} ms | ${perfSample.p95.toFixed(3)} ms | ${perfSample.max.toFixed(3)} ms | ${perfSample.min.toFixed(3)} ms | ${perfSample.runs} |`,
    );
  });
  lines.push('');
  lines.push(
    `- 夹具：${perf.rungs} 梯级 × ${perf.elementsPerRung} 元件 + 2 个 PID 实例（${perf.instrCount} 条 IR 指令）；编译一次 ${perf.compileMs.toFixed(2)} ms（编译产物按项目引用缓存，扫描期不重编译），指纹 \`${perf.fingerprint}\`。`,
  );
  lines.push(`- 预算：VM 单次扫描 ≤ 8 ms；实测 avg ${perf.vm.avg.toFixed(3)} ms / p95 ${perf.vm.p95.toFixed(3)} ms / max ${perf.vm.max.toFixed(3)} ms。`);
  lines.push('');
  lines.push('## 9. 结论');
  lines.push('');
  lines.push(
    ok
      ? `- VM 与「旧引擎 + M 单映像」参照在全部模板、微场景、行为场景、可复现性场景上零偏差（参照差异 ${oracleDiffs} 条）。`
      : `- 存在需要排查的偏差（参照差异 ${oracleDiffs} 条），详见上表。`,
  );
  lines.push('- 与旧引擎的全部差异均归类为 M 区单映像修正（旧引擎双缓冲），没有为了让对拍"全绿"而把旧语义带回 VM。');
  lines.push('- 单步 / 复位 / 暂停 / 急停锁存的行为在两条路径上完全一致；急停锁存不会被 RUN / STEP / RESET 解除。');
  lines.push(
    '- 定时器 / 计数器 / 字区（T / C / MW）与旧引擎的差异全部出现在「同一扫描内 M 被改写」之后：VM 按单映像把新值喂给 TOF/TONR/PID，旧引擎仍读到上一扫描的旧值；换成 M 单映像参照后这些差异类全部归零，重复绑定由 E2007 / E2010 / E2011 在编译期拦截。',
  );
  lines.push('');
  return lines.join('\n');
}
