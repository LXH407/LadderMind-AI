/**
 * 虚拟执行层：按 IR 指令集逐条执行一次扫描。
 *
 * 依赖方向：`engine/vm` 只依赖 `ir`（类型 + 操作码）与 `types`，不 import store / React / DOM，
 * 因此可以在 Node 里被 `scripts/shadow-compare.mjs` 打包后直接运行（与浏览器同一份代码）。
 *
 * 内存可见性（docs/compiler-and-instruction-set.md §4.2 的运行时落点）：
 * - **I 区**：扫描头锁存。整次扫描只读同一个输入映像，任何写入被忽略（编译期已报 E3010）；
 * - **Q 区**：读上一扫描末提交的映像（`qRead`），写本扫描映像（`qWrite`），扫描末整体提交；
 * - **M 区**：单映像。前一条指令写、后一条指令立刻读到新值（不再双缓冲）；
 * - **T/C/PID**：按实例槽（`MemSymbol.slot`）寻址；跨扫描状态经 `SimState.timers`
 *   快照传递，每个 T 地址只允许绑定一个 TON（编译期 E2007），因此槽位之间不会互相覆盖。
 *
 * v3 多 POU / 功能块（§6）：
 * - **实例区字段**（`fields: Float64Array`）：所有 PROGRAM 的静态变量与全部 FB 实例的数据，
 *   字段下标相对调用帧基址（`frame.instanceBase`）寻址，同一份 FB 体被多个实例共享；
 *   跨扫描状态经 `SimState.fbFields` 快照传递；
 * - **调用帧**（`Frame`）：每次 CALL 新建，`temps` 数组（块临时值 + VAR_TEMP）**全零**，
 *   因此 VAR_TEMP 每次调用重新初始化；PROGRAM 每扫描也新建帧；
 * - **调用栈**：`CALL` 递归进入被调 POU，`RET` 返回；深度超过 `MAX_CALL_DEPTH` 报 R2001 并跳过该次调用；
 * - **内建 FB**（TON/TOF/TP/TONR/CTU/CTD/CTUD/PID）与用户 FB 走同一条 CALL 通道，
 *   状态字段按实例基址存放在实例区，不再依赖 T/C 地址。
 */
import { LIMITS, MAX_CALL_DEPTH } from '../constants/limits';
import type { SimCounterRuntime, SimPidRuntime, SimTimerRuntime, WordImages } from '../types';
import type {
  CompileResult,
  Instr,
  InstanceSlot,
  IRPou,
  Operand,
  PidInstanceConfig,
} from '../ir/types';
import { OP } from '../ir/opcodes';
import { INPUT_COUNT, OUTPUT_COUNT, INTERNAL_COUNT } from './memory';
import { stepTimer, type TimerKind, type TimerMemory } from './timers';
import { clampPreset, createCounter, stepCtd, stepCtu, stepCtud, type CounterMemory } from './counters';
import { createPidMemory, stepPid, type PidMemory } from './pid';
import { clampInteger, convertValue, modValue, shiftWord, type NumericTypeId } from './wordMath';
import { builtinFbType } from '../fblib';

/** R / S 为 IR 层保留区：P1 不发射任何访问指令，这里只保留等长存储以避免越界 */
const RESERVED_R_BITS = 128;
const RESERVED_S_BITS = 32;

/** 预解析后的 IR 块：标签 id → 块内指令下标 */
interface PreparedBlock {
  rungId?: string;
  rungOrder?: number;
  instrs: Instr[];
  /** 下标 = 标签 id，值 = 块内指令下标（越界表示块末） */
  labelTargets: Int32Array;
  /** 梯级主干末端承载值（未执行时为 FALSE） */
  result: Operand | null;
}

/** FB 调用引脚（fieldIndex 为相对实例基址的字段下标） */
export interface PreparedPin {
  name: string;
  direction: 'IN' | 'OUT';
  fieldIndex: number;
  type: string;
}

interface PreparedPou {
  index: number;
  pouId: string;
  name: string;
  kind: IRPou['kind'];
  blocks: PreparedBlock[];
  tempSlots: number;
  frameSize: number;
  instanceBase: number;
  pins: PreparedPin[];
}

/** 调用目标：内建 FB 或用户 FUNCTION_BLOCK */
interface CallTarget {
  kind: 'builtin' | 'pou';
  name: string;
  pouIndex?: number;
  pins: PreparedPin[];
  /** 引脚名（大写）→ 在 CALL.extra 里的顺序下标 */
  pinOrder: Record<string, number>;
  fieldCount: number;
  /** 内建 FB 类型名（大写） */
  builtin?: string;
}

/** 一次编译产物对应的可执行程序（同一 project 版本只构建一次） */
export interface VmProgram {
  fingerprint: string;
  module: IRModuleLike;
  pous: PreparedPou[];
  /** PROGRAM 类型的 POU 下标（按项目顺序执行） */
  programs: number[];
  /** POU id → 下标 */
  pouById: Map<string, number>;
  /** FB 类型名（大写）→ 调用目标 */
  targets: Map<string, CallTarget>;
  /** 实例区字段总数 */
  fieldCount: number;
  /** 字段初值（首次扫描前写入） */
  fieldInitial: Float64Array;
  /** 槽位 → T / C / PID 地址（如 T0 / PID0），用于跨扫描快照存取 */
  slotAddress: string[];
  /** 槽位 → 该定时器 / 计数器的预设值（首次执行前的默认值） */
  slotPreset: number[];
  slotArea: string[];
  /** 槽位 → 定时器种类（T 区） */
  slotKind: TimerKind[];
  /** 槽位 → PID 整定参数（PID 区） */
  slotPid: Array<PidInstanceConfig | undefined>;
  instrCount: number;
}

/** 只取 VM 需要的最小模块形状（避免把整个 IRModule 拖进运行时） */
interface IRModuleLike {
  fingerprint: string;
  pous: IRPou[];
  memMap: { instances: InstanceSlot[]; sections: Array<{ area: string; byteLength: number }> };
}

export interface VmScanInput {
  /** 扫描头锁存的 I 映像 */
  inputs: boolean[];
  /** 上一扫描末提交的 Q 映像 */
  prevOutputs: boolean[];
  /** 上一扫描末的 M 映像（单映像的跨扫描载体） */
  prevInternal: boolean[];
  /** 上一扫描末的定时器快照 */
  prevTimers: SimTimerRuntime[];
  /** 上一扫描末的计数器快照 */
  prevCounters?: SimCounterRuntime[];
  /** 上一扫描末的 PID 快照 */
  prevPids?: SimPidRuntime[];
  /** 上一扫描末的字区映像（MW / IW / QW） */
  prevWords?: WordImages;
  /** 上一扫描末的实例区字段快照（v3） */
  prevFbFields?: number[];
  /** 逻辑步长（ms） */
  stepMs: number;
  /** 是否记录调用轨迹（单步调试用；默认关闭以保证性能） */
  trace?: boolean;
}

/** VM 运行期诊断（除零 / 溢出 / 预设越界 / 调用深度），不中断扫描 */
export interface VmRuntimeDiagnostic {
  code: string;
  message: string;
}

/** 扫描内调用轨迹条目（单步调试展示「当前 POU / 梯级」） */
export interface VmTraceEntry {
  kind: 'rung' | 'call' | 'return';
  pouId: string;
  pouName: string;
  rungId?: string;
  rungOrder?: number;
  elementId?: string;
  /** 调用 / 返回的目标 FB 名称 */
  target?: string;
  depth: number;
}

export interface VmScanOutcome {
  outputs: boolean[];
  internal: boolean[];
  /** T 地址 → 定时器状态（供 snapshots / 故障钩子消费） */
  timers: Record<string, TimerMemory>;
  /** C 地址 → 计数器状态 */
  counters: Record<string, CounterMemory>;
  /** PID 地址 → PID 运行时快照 */
  pids: SimPidRuntime[];
  /** 字区映像（MW 单映像、QW 本扫描写映像） */
  words: WordImages;
  rungStates: Record<string, boolean>;
  elementStates: Record<string, boolean>;
  /** 实例区字段快照（v3，跨扫描保持 FB 状态） */
  fbFields: number[];
  /** 运行期诊断码（R1001 除零 / R1002 整数溢出 / R1005 预设越界 / R2001 调用深度） */
  diagnostics: VmRuntimeDiagnostic[];
  /** 实际执行的指令条数（诊断用） */
  executed: number;
  /** 调用轨迹（仅在输入 trace=true 时非空） */
  trace: VmTraceEntry[];
  /** 最后一个执行到的 POU / 梯级（单步高亮用） */
  lastPouId?: string;
  lastPouName?: string;
  lastRungId?: string;
  lastRungOrder?: number;
}

/**
 * 把编译产物预解析成可执行程序。
 * 有 error（`ir === null`）时返回 null——调用方必须回退旧引擎，不能"跑半份程序"。
 */
export function prepareProgram(result: CompileResult): VmProgram | null {
  const module = result.ir;
  if (!module || module.pous.length === 0) return null;

  const maxSlots = module.memMap.instances.reduce((max, instance) => Math.max(max, instance.slot), -1) + 1;
  const slotAddress = new Array<string>(maxSlots).fill('');
  const slotPreset = new Array<number>(maxSlots).fill(0);
  const slotArea = new Array<string>(maxSlots).fill('');
  const slotKind = new Array<TimerKind>(maxSlots).fill('TON');
  const slotPid = new Array<PidInstanceConfig | undefined>(maxSlots).fill(undefined);
  for (const instance of module.memMap.instances) {
    applyInstance(instance, slotAddress, slotArea);
    if (instance.fbTypeId === 'TOF' || instance.fbTypeId === 'TP' || instance.fbTypeId === 'TONR') {
      slotKind[instance.slot] = instance.fbTypeId;
    }
    if (instance.area === 'PID' && instance.pid) slotPid[instance.slot] = instance.pid;
  }

  let instrCount = 0;
  const pous: PreparedPou[] = module.pous.map((pou, index) => {
    const blocks: PreparedBlock[] = pou.blocks.map((block) => {
      instrCount += block.instrs.length;
      const maxLabel = block.labels.reduce((max, label) => Math.max(max, label.id), 0);
      const labelTargets = new Int32Array(maxLabel + 1).fill(-1);
      for (const label of block.labels) labelTargets[label.id] = label.index;
      return {
        rungId: block.rungId,
        rungOrder: block.rungOrder,
        instrs: block.instrs,
        labelTargets,
        result: blockResultOperand(block.instrs),
      };
    });
    const pins: PreparedPin[] = [];
    for (const variable of pou.vars) {
      if (variable.section !== 'VAR_INPUT' && variable.section !== 'VAR_OUTPUT') continue;
      const fieldIndex = pou.localMap?.[variable.name.toUpperCase()];
      if (typeof fieldIndex !== 'number') continue;
      pins.push({
        name: variable.name,
        direction: variable.section === 'VAR_INPUT' ? 'IN' : 'OUT',
        fieldIndex,
        type: variable.type.kind === 'elementary' ? variable.type.id : 'INT',
      });
    }
    return {
      index,
      pouId: pou.pouId,
      name: pou.name,
      kind: pou.kind,
      blocks,
      tempSlots: Math.max(1, pou.tempSlots),
      frameSize: Math.max(1, pou.frameSize),
      instanceBase: pou.instanceBase,
      pins,
    };
  });

  const pouById = new Map<string, number>();
  const programs: number[] = [];
  const targets = new Map<string, CallTarget>();
  for (const pou of pous) {
    pouById.set(pou.pouId, pou.index);
    if (pou.kind === 'PROGRAM') programs.push(pou.index);
    if (pou.kind !== 'FUNCTION_BLOCK') continue;
    const pinOrder: Record<string, number> = {};
    pou.pins.forEach((pin, index) => {
      if (!(pin.name.toUpperCase() in pinOrder)) pinOrder[pin.name.toUpperCase()] = index;
    });
    const fieldCount = (pou.instanceBase, Math.max(0, pou.frameSize));
    void fieldCount;
    targets.set(pou.name.toUpperCase(), {
      kind: 'pou',
      name: pou.name,
      pouIndex: pou.index,
      pins: pou.pins,
      pinOrder,
      fieldCount: 0,
    });
  }
  // 内建 FB：引脚顺序与 fblib 一致（CALL.extra 按此顺序）
  for (const name of ['TON', 'TOF', 'TP', 'TONR', 'CTU', 'CTD', 'CTUD', 'PID']) {
    const def = builtinFbType(name);
    if (!def) continue;
    const pins: PreparedPin[] = def.pins.map((pin) => ({ name: pin.name, direction: pin.direction, fieldIndex: -1, type: pin.type }));
    const pinOrder: Record<string, number> = {};
    pins.forEach((pin, index) => {
      pinOrder[pin.name.toUpperCase()] = index;
    });
    targets.set(name, { kind: 'builtin', name, pins, pinOrder, fieldCount: def.fieldCount, builtin: name });
  }

  // 槽位预设值：实例初值（CTUD 的 PV）与定时器 / 计数器指令的常量操作数
  for (const instance of module.memMap.instances) {
    if (typeof instance.initial === 'number') slotPreset[instance.slot] = instance.initial;
  }
  for (const pou of pous) {
    for (const block of pou.blocks) {
      for (const instr of block.instrs) {
        if (!instr.dst || instr.dst.k !== 'slot') continue;
        if (instr.op === OP.TON || instr.op === OP.TOF || instr.op === OP.TP || instr.op === OP.TONR) {
          const preset = instr.b && instr.b.k === 'const' && typeof instr.b.value === 'number' ? instr.b.value : 0;
          slotPreset[instr.dst.slot] = preset;
        } else if (instr.op === OP.CTU || instr.op === OP.CTD) {
          const preset = instr.c && instr.c.k === 'const' && typeof instr.c.value === 'number' ? instr.c.value : 0;
          slotPreset[instr.dst.slot] = preset;
        }
      }
    }
  }

  // 实例区：字段总数与首次扫描初值
  const fbSection = module.memMap.sections.find((section) => section.area === 'FB');
  const fieldCount = fbSection ? Math.round(fbSection.byteLength / 16) : 0;
  const fieldInitial = new Float64Array(fieldCount);
  for (const pou of module.pous) {
    if (pou.kind !== 'PROGRAM' || !pou.localInitials) continue;
    for (const [key, value] of Object.entries(pou.localInitials)) {
      const index = pou.instanceBase + Number(key);
      if (index >= 0 && index < fieldCount) fieldInitial[index] = value;
    }
  }

  return {
    fingerprint: module.fingerprint,
    module,
    pous,
    programs,
    pouById,
    targets,
    fieldCount,
    fieldInitial,
    slotAddress,
    slotPreset,
    slotArea,
    slotKind,
    slotPid,
    instrCount,
  };
}

function applyInstance(instance: InstanceSlot, slotAddress: string[], slotArea: string[]): void {
  slotAddress[instance.slot] = instance.symbolId;
  slotArea[instance.slot] = instance.area;
}

/**
 * 梯级主干末端承载值：从后往前找第一条"写临时槽"的指令；
 * 若只有写入元件（线圈 / SET / RESET / TON），取它的输入操作数（= 该元件之前的主干值）；
 * 已禁用梯级只有一条 NOP，返回 null（结果为 FALSE）。
 */
function blockResultOperand(instrs: Instr[]): Operand | null {
  for (let index = instrs.length - 1; index >= 0; index -= 1) {
    const instr = instrs[index];
    if (instr.dst && instr.dst.k === 'temp') return instr.dst;
    if (
      (instr.op === OP.STORE_BIT ||
        instr.op === OP.SET_BIT ||
        instr.op === OP.RST_BIT ||
        instr.op === OP.STORE_LOCAL ||
        instr.op === OP.SET_LOCAL ||
        instr.op === OP.RST_LOCAL ||
        instr.op === OP.TON ||
        instr.op === OP.TOF ||
        instr.op === OP.TP ||
        instr.op === OP.TONR ||
        instr.op === OP.CTU ||
        instr.op === OP.CTD ||
        instr.op === OP.CTUD) &&
      instr.a
    ) {
      return instr.a;
    }
    // 运算块：母线使能承载值（c）；没有母线条件时恒为 TRUE
    if (
      (instr.op === OP.ADD ||
        instr.op === OP.SUB ||
        instr.op === OP.MUL ||
        instr.op === OP.DIV ||
        instr.op === OP.MOD ||
        instr.op === OP.NEG ||
        instr.op === OP.ABS ||
        instr.op === OP.CONV ||
        instr.op === OP.SHL ||
        instr.op === OP.SHR ||
        instr.op === OP.ROL ||
        instr.op === OP.ROR ||
        instr.op === OP.MOV) &&
      instr.dst?.k === 'word'
    ) {
      return instr.c ?? instr.a ?? null;
    }
    // PID / FB 调用不串接母线，但所在梯级执行到即视为有电（与旧引擎一致）
    if (instr.op === OP.PID || instr.op === OP.CALL) {
      return { k: 'const', type: { kind: 'elementary', id: 'BOOL' }, value: true };
    }
  }
  return null;
}

/** 可执行的扫描状态（每次调用新建，不复用跨调用的缓冲区，避免重入问题） */
interface VmImages {
  i: Uint8Array;
  /** 上一扫描末提交的 Q 映像（读） */
  qRead: Uint8Array;
  /** 本扫描写入的 Q 映像（扫描末提交） */
  qWrite: Uint8Array;
  m: Uint8Array;
  r: Uint8Array;
  s: Uint8Array;
  /** 字区映像（v1 独立字区） */
  iw: Float64Array;
  qw: Float64Array;
  mw: Float64Array;
}

/** 调用帧：每次 CALL / 每个 PROGRAM 新建；VAR_TEMP 与块临时值都在 `temps` 里 */
export interface VmFrame {
  pouIndex: number;
  /** 实例区字段基址（PROGRAM 为自身块基址，FB 为实例基址） */
  instanceBase: number;
  temps: Float64Array;
}

const WORD_SIZES = { IW: 8, QW: 8, MW: 32 } as const;

function toWords(source: number[] | undefined, length: number): Float64Array {
  const words = new Float64Array(length);
  for (let index = 0; index < length; index += 1) words[index] = Number(source?.[index]) || 0;
  return words;
}

function wordsOf(source: WordImages | undefined): { iw: Float64Array; qw: Float64Array; mw: Float64Array } {
  return {
    iw: toWords(source?.IW, WORD_SIZES.IW),
    qw: toWords(source?.QW, WORD_SIZES.QW),
    mw: toWords(source?.MW, WORD_SIZES.MW),
  };
}

function readWordImage(images: VmImages, area: string, word: number): number {
  const list = area === 'IW' ? images.iw : area === 'QW' ? images.qw : area === 'MW' ? images.mw : null;
  if (!list) return 0;
  return list[word] ?? 0;
}

function writeWordImage(images: VmImages, area: string, word: number, value: number): void {
  const list = area === 'IW' ? null : area === 'QW' ? images.qw : area === 'MW' ? images.mw : null;
  if (!list || word < 0 || word >= list.length) return;
  list[word] = value;
}

function toBits(source: boolean[] | undefined, length: number): Uint8Array {
  const bits = new Uint8Array(length);
  for (let index = 0; index < length; index += 1) bits[index] = source?.[index] ? 1 : 0;
  return bits;
}

function readSlotSeed(
  program: VmProgram,
  slot: number,
  prevTimers: SimTimerRuntime[],
): TimerMemory {
  const address = program.slotAddress[slot] ?? '';
  const kind = program.slotKind[slot] ?? 'TON';
  let presetMs = program.slotPreset[slot] ?? 0;
  let elapsedMs = 0;
  let done = false;
  let lastInput = false;
  let active = false;
  let reset = false;
  if (address) {
    for (const timer of prevTimers) {
      if (timer.address !== address) continue;
      presetMs = timer.presetMs;
      elapsedMs = timer.elapsedMs;
      done = timer.done;
      // 快照必须保留真实输入电平：TOF / TP 的边沿判定不能从 timing 推断
      lastInput = timer.lastInput ?? timer.timing;
      active = timer.timing;
      reset = Boolean(timer.reset);
      break;
    }
  }
  return { presetMs, elapsedMs, done, lastInput, kind, active, reset };
}

/** 读计数器种子：优先用上一扫描快照（含边沿电平），否则用实例初值 */
function readCounterSeed(
  program: VmProgram,
  slot: number,
  prevCounters: SimCounterRuntime[] | undefined,
): CounterMemory {
  const address = program.slotAddress[slot] ?? '';
  const preset = clampPreset(program.slotPreset[slot] ?? 0).value;
  if (!address || program.slotArea[slot] !== 'C') return createCounter(0);
  if (prevCounters) {
    for (const counter of prevCounters) {
      if (counter.address !== address) continue;
      return {
        preset: counter.preset,
        current: counter.current,
        done: counter.done,
        lastCU: counter.lastCU ?? false,
        lastCD: counter.lastCD ?? false,
      };
    }
  }
  return createCounter(preset);
}

/** 读 PID 种子：优先上一扫描快照的内部状态，否则用空状态 */
function readPidSeed(program: VmProgram, slot: number, prevPids: SimPidRuntime[] | undefined): PidMemory {
  const address = program.slotAddress[slot] ?? '';
  const memory = createPidMemory();
  if (!address || program.slotArea[slot] !== 'PID' || !prevPids) return memory;
  const previous = prevPids.find((item) => item.address === address);
  if (!previous) return memory;
  return {
    ...memory,
    integral: previous.integralState ?? 0,
    lastError: previous.lastError ?? 0,
    lastMv: previous.lastMv ?? previous.mv ?? 0,
    initialized: Boolean(previous.initialized),
    sampleAccMs: previous.sampleAccMs ?? 0,
    lastAuto: previous.mode !== 'manual',
    autoSeen: previous.mode === 'auto',
  };
}

/** 读位：I 读锁存映像、Q 读上一扫描末映像、M 读单映像 */
function readBit(images: VmImages, area: string, bit: number): number {
  switch (area) {
    case 'I':
      return images.i[bit] ?? 0;
    case 'Q':
      return images.qRead[bit] ?? 0;
    case 'M':
      return images.m[bit] ?? 0;
    case 'R':
      return images.r[bit] ?? 0;
    case 'S':
      return images.s[bit] ?? 0;
    default:
      return 0;
  }
}

/** 实例字段的定时器状态编码：bit0 done / bit1 lastInput / bit2 active / bit3 reset */
const T_DONE = 1;
const T_LAST = 2;
const T_ACTIVE = 4;
const T_RESET = 8;

/** 执行一次扫描。纯函数：不读写模块级可变状态。 */
export function runVm(program: VmProgram, input: VmScanInput): VmScanOutcome {
  const wordImages = wordsOf(input.prevWords);
  const images: VmImages = {
    i: toBits(input.inputs, INPUT_COUNT),
    qRead: toBits(input.prevOutputs, OUTPUT_COUNT),
    qWrite: toBits(input.prevOutputs, OUTPUT_COUNT),
    m: toBits(input.prevInternal, INTERNAL_COUNT),
    r: new Uint8Array(RESERVED_R_BITS),
    s: new Uint8Array(RESERVED_S_BITS),
    iw: wordImages.iw,
    qw: wordImages.qw,
    mw: wordImages.mw,
  };

  const timersBucket: TimerMemory[] = new Array(program.slotAddress.length);
  const countersBucket: CounterMemory[] = new Array(program.slotAddress.length);
  const pidsBucket: PidMemory[] = new Array(program.slotAddress.length);
  for (let slot = 0; slot < program.slotAddress.length; slot += 1) {
    timersBucket[slot] = readSlotSeed(program, slot, input.prevTimers);
    countersBucket[slot] = readCounterSeed(program, slot, input.prevCounters);
    pidsBucket[slot] = readPidSeed(program, slot, input.prevPids);
  }

  // 实例区：跨扫描保持；首次扫描写入初值
  const fields = new Float64Array(program.fieldCount);
  if (input.prevFbFields && input.prevFbFields.length === program.fieldCount) {
    fields.set(input.prevFbFields);
  } else if (program.fieldCount === 0 || !input.prevFbFields) {
    if (program.fieldInitial.length === fields.length) fields.set(program.fieldInitial);
  }

  const rungStates: Record<string, boolean> = {};
  const elementStates: Record<string, boolean> = {};
  const pidsRuntime: Array<SimPidRuntime | undefined> = new Array(program.slotAddress.length);
  const diagnostics: VmRuntimeDiagnostic[] = [];
  const diagnosticCodes = new Set<string>();
  const trace: VmTraceEntry[] = [];
  const recordTrace = Boolean(input.trace);
  let executed = 0;
  let lastPouId: string | undefined;
  let lastPouName: string | undefined;
  let lastRungId: string | undefined;
  let lastRungOrder: number | undefined;
  let depthPeak = 0;

  const reportDiagnostic = (code: string, message: string): void => {
    if (diagnosticCodes.has(code)) return;
    diagnosticCodes.add(code);
    diagnostics.push({ code, message });
  };

  const frameStack: VmFrame[] = [];
  const frameOf = (): VmFrame => frameStack[frameStack.length - 1];

  const absLocal = (operand: Operand): number => {
    const base = frameOf().instanceBase;
    if (operand.k === 'local') return base + operand.index;
    return -1;
  };

  const readOperand = (operand: Operand | undefined): number => {
    if (!operand) return 0;
    switch (operand.k) {
      case 'const':
        return operand.value === true || (typeof operand.value === 'number' && operand.value !== 0) ? 1 : 0;
      case 'temp':
        return frameOf().temps[operand.index] ?? 0;
      case 'bit':
        return readBit(images, operand.area, operand.bit);
      case 'word':
        return readWordImage(images, operand.area, operand.word);
      case 'local': {
        const index = absLocal(operand);
        return index >= 0 ? (fields[index] ?? 0) : 0;
      }
      case 'frame':
        return frameOf().temps[operand.index] ?? 0;
      case 'slot':
        throw new Error(`VM 不能把实例槽 #${operand.slot} 当作布尔值读取`);
      default:
        return 0;
    }
  };

  /** 数值读取：常数保留原值（10 而不是 1），供比较 / 字运算 / 计数器预设使用 */
  const readNumeric = (operand: Operand | undefined): number => {
    if (!operand) return 0;
    if (operand.k === 'const') {
      if (operand.value === true) return 1;
      if (operand.value === false) return 0;
      return typeof operand.value === 'number' ? operand.value : 0;
    }
    return readOperand(operand);
  };

  const writeTemp = (operand: Operand | undefined, value: number): void => {
    if (operand && operand.k === 'temp') frameOf().temps[operand.index] = value;
  };

  const writeLocal = (operand: Operand | undefined, value: number): void => {
    if (!operand) return;
    if (operand.k === 'local') {
      const index = absLocal(operand);
      if (index >= 0 && index < fields.length) fields[index] = value;
    } else if (operand.k === 'frame') {
      const frame = frameOf();
      if (operand.index < frame.temps.length) frame.temps[operand.index] = value;
    }
  };

  const writeBitOperand = (operand: Operand | undefined, value: number): void => {
    if (!operand) return;
    if (operand.k === 'local' || operand.k === 'frame') {
      writeLocal(operand, value);
      return;
    }
    if (operand.k !== 'bit') return;
    if (operand.area === 'Q') {
      images.qWrite[operand.bit] = value ? 1 : 0;
      return;
    }
    if (operand.area === 'M') {
      // M 区单映像：写立即对后续指令可见
      images.m[operand.bit] = value ? 1 : 0;
    }
    // I / R / S：编译期已拒绝写入，运行期忽略
  };

  const writeWordOperand = (operand: Operand | undefined, value: number): void => {
    if (!operand) return;
    if (operand.k === 'temp') {
      // ST 表达式的结果先落到临时槽；LD 现有指令不写 temp，补上不改变既有程序语义
      writeTemp(operand, value);
      return;
    }
    if (operand.k === 'local' || operand.k === 'frame') {
      writeLocal(operand, value);
      return;
    }
    if (operand.k !== 'word') return;
    writeWordImage(images, operand.area, operand.word, value);
  };

  /** 记录元件得电状态（与旧引擎 elementStates 语义逐项对齐） */
  const note = (instr: Instr, value: number): void => {
    const elementId = instr.loc?.elementId;
    if (!elementId) return;
    elementStates[elementId] = value !== 0;
  };

  /* ---------- 实例区内的内建 FB 状态存取 ---------- */

  const timerAt = (operand: Operand, kind: TimerKind): TimerMemory => {
    if (operand.k === 'slot') return timersBucket[operand.slot] ?? { presetMs: 0, elapsedMs: 0, done: false, lastInput: false, kind, active: false, reset: false };
    const base = absLocal(operand);
    const flags = base >= 0 ? fields[base + 2] ?? 0 : 0;
    return {
      presetMs: base >= 0 ? fields[base + 1] ?? 0 : 0,
      elapsedMs: base >= 0 ? fields[base] ?? 0 : 0,
      done: (flags & T_DONE) !== 0,
      lastInput: (flags & T_LAST) !== 0,
      active: (flags & T_ACTIVE) !== 0,
      reset: (flags & T_RESET) !== 0,
      kind,
    };
  };

  const storeTimer = (operand: Operand, memory: TimerMemory): void => {
    if (operand.k === 'slot') {
      timersBucket[operand.slot] = memory;
      return;
    }
    const base = absLocal(operand);
    if (base < 0 || base + 2 >= fields.length) return;
    fields[base] = memory.elapsedMs;
    fields[base + 1] = memory.presetMs;
    fields[base + 2] =
      (memory.done ? T_DONE : 0) |
      (memory.lastInput ? T_LAST : 0) |
      (memory.active ? T_ACTIVE : 0) |
      (memory.reset ? T_RESET : 0);
  };

  const counterAt = (operand: Operand): CounterMemory => {
    if (operand.k === 'slot') return countersBucket[operand.slot] ?? createCounter(0);
    const base = absLocal(operand);
    if (base < 0 || base + 4 >= fields.length) return createCounter(0);
    return {
      preset: fields[base] ?? 0,
      current: fields[base + 1] ?? 0,
      done: (fields[base + 2] ?? 0) !== 0,
      lastCU: (fields[base + 3] ?? 0) !== 0,
      lastCD: (fields[base + 4] ?? 0) !== 0,
    };
  };

  const storeCounter = (operand: Operand, memory: CounterMemory): void => {
    if (operand.k === 'slot') {
      countersBucket[operand.slot] = memory;
      return;
    }
    const base = absLocal(operand);
    if (base < 0 || base + 4 >= fields.length) return;
    fields[base] = memory.preset;
    fields[base + 1] = memory.current;
    fields[base + 2] = memory.done ? 1 : 0;
    fields[base + 3] = memory.lastCU ? 1 : 0;
    fields[base + 4] = memory.lastCD ? 1 : 0;
  };

  const pidAt = (operand: Operand): PidMemory => {
    const memory = createPidMemory();
    if (operand.k === 'slot') return pidsBucket[operand.slot] ?? memory;
    const base = absLocal(operand);
    if (base < 0 || base + 6 >= fields.length) return memory;
    return {
      ...memory,
      integral: fields[base] ?? 0,
      lastError: fields[base + 1] ?? 0,
      lastMv: fields[base + 2] ?? 0,
      initialized: (fields[base + 3] ?? 0) !== 0,
      sampleAccMs: fields[base + 4] ?? 0,
      lastAuto: (fields[base + 5] ?? 0) !== 0,
      autoSeen: (fields[base + 6] ?? 0) !== 0,
    };
  };

  const storePid = (operand: Operand, memory: PidMemory): void => {
    if (operand.k === 'slot') {
      pidsBucket[operand.slot] = memory;
      return;
    }
    const base = absLocal(operand);
    if (base < 0 || base + 6 >= fields.length) return;
    fields[base] = memory.integral;
    fields[base + 1] = memory.lastError;
    fields[base + 2] = memory.lastMv;
    fields[base + 3] = memory.initialized ? 1 : 0;
    fields[base + 4] = memory.sampleAccMs;
    fields[base + 5] = memory.lastAuto ? 1 : 0;
    fields[base + 6] = memory.autoSeen ? 1 : 0;
  };

  const slotLabel = (operand: Operand): string => {
    if (operand.k === 'slot') return program.slotAddress[operand.slot] || `#${operand.slot}`;
    const abs = absLocal(operand);
    return `field#${abs}`;
  };

  /** 内建 FB 的 CALL：引脚 → 实例字段状态，输出引脚回写 */
  const execBuiltin = (target: CallTarget, base: number, instr: Instr): void => {
    const pins = instr.extra ?? [];
    const order = target.pinOrder;
    const pin = (name: string): Operand | undefined => {
      const index = order[name];
      return index === undefined ? undefined : pins[index];
    };
    const type = target.builtin ?? 'TON';
    const stateOperand: Operand = instr.dst ?? { k: 'temp', index: 0 };
    if (type === 'TON' || type === 'TOF' || type === 'TP' || type === 'TONR') {
      const memory = timerAt(stateOperand, type);
      const preset = readNumeric(pin('PT'));
      const reset = type === 'TONR' ? readOperand(pin('R')) !== 0 : false;
      const next = stepTimer(type, memory, readOperand(pin('IN')) !== 0, reset, input.stepMs, preset);
      storeTimer(stateOperand, next);
      const q = pin('Q');
      if (q) writeBitOperand(q, next.done ? 1 : 0);
      const et = pin('ET');
      if (et) writeWordOperand(et, next.elapsedMs);
      return;
    }
    if (type === 'CTU' || type === 'CTD' || type === 'CTUD') {
      const memory = counterAt(stateOperand);
      const rawPreset = readNumeric(pin('PV'));
      const clamped = clampPreset(rawPreset);
      if (clamped.invalid) {
        reportDiagnostic(
          'R1005',
          `计数器实例字段 #${base} 的预设值 ${rawPreset} 超出 0 ~ ${LIMITS.maxCounterPreset}，运行期按 ${clamped.value} 处理。`,
        );
      }
      let next: CounterMemory;
      if (type === 'CTU') next = stepCtu(memory, readOperand(pin('CU')) !== 0, readOperand(pin('R')) !== 0, clamped.value);
      else if (type === 'CTD') next = stepCtd(memory, readOperand(pin('CD')) !== 0, readOperand(pin('LD')) !== 0, clamped.value);
      else next = stepCtud(memory, readOperand(pin('CU')) !== 0, readOperand(pin('CD')) !== 0, readOperand(pin('R')) !== 0, clamped.value);
      storeCounter(stateOperand, next);
      const q = pin('Q');
      if (q) writeBitOperand(q, next.done ? 1 : 0);
      const cv = pin('CV');
      if (cv) writeWordOperand(cv, next.current);
      return;
    }
    // PID
    const memory = pidAt(stateOperand);
    const config: PidInstanceConfig = instr.params
      ? {
          kp: Number(instr.params.kp ?? 1),
          ki: Number(instr.params.ki ?? 0),
          kd: Number(instr.params.kd ?? 0),
          sampleMs: Number(instr.params.sampleMs ?? 200),
          outMin: Number(instr.params.outMin ?? 0),
          outMax: Number(instr.params.outMax ?? 100),
          hasAutoInput: Boolean(instr.params.hasAutoInput),
        }
      : { kp: 1, ki: 0, kd: 0, sampleMs: 200, outMin: 0, outMax: 100, hasAutoInput: false };
    const result = stepPid(config, memory, {
      pv: readNumeric(pin('PV')),
      sp: readNumeric(pin('SP')),
      auto: config.hasAutoInput ? readOperand(pin('AUTO')) !== 0 : true,
      manual: readNumeric(pin('MANUAL')),
      dtMs: input.stepMs,
    });
    storePid(stateOperand, result.memory);
    const mv = pin('MV');
    if (mv) writeWordOperand(mv, result.mv);
  };
  const runPou = (pouIndex: number, depth: number): void => {
    const pou = program.pous[pouIndex];
    if (depth > depthPeak) depthPeak = depth;
    for (const block of pou.blocks) {
      const instrs = block.instrs;
      let pc = 0;
      while (pc < instrs.length) {
        const instr = instrs[pc];
        executed += 1;
        switch (instr.op) {
          case OP.NOP:
            // 互锁标注 / 已禁用梯级 / 未识别元件：不参与逻辑，元件状态为 false
            note(instr, 0);
            pc += 1;
            break;
          case OP.LOAD_BIT: {
            const value = instr.a && instr.a.k === 'bit' ? readBit(images, instr.a.area, instr.a.bit) : 0;
            writeTemp(instr.dst, value);
            note(instr, value);
            pc += 1;
            break;
          }
          case OP.LOAD_LOCAL: {
            const value = readOperand(instr.a);
            writeTemp(instr.dst, value);
            note(instr, value);
            pc += 1;
            break;
          }
          case OP.STORE_LOCAL: {
            const value = readOperand(instr.a);
            note(instr, value);
            writeLocal(instr.dst, value);
            pc += 1;
            break;
          }
          case OP.SET_LOCAL: {
            const value = readOperand(instr.a);
            note(instr, value);
            if (value) writeLocal(instr.dst, 1);
            pc += 1;
            break;
          }
          case OP.RST_LOCAL: {
            const value = readOperand(instr.a);
            note(instr, value);
            if (value) writeLocal(instr.dst, 0);
            pc += 1;
            break;
          }
          case OP.NOT: {
            const value = readOperand(instr.a) ? 0 : 1;
            writeTemp(instr.dst, value);
            note(instr, value);
            pc += 1;
            break;
          }
          case OP.AND: {
            const value = readOperand(instr.a) && readOperand(instr.b) ? 1 : 0;
            writeTemp(instr.dst, value);
            pc += 1;
            break;
          }
          case OP.OR: {
            const value = readOperand(instr.a) || readOperand(instr.b) ? 1 : 0;
            writeTemp(instr.dst, value);
            pc += 1;
            break;
          }
          case OP.MOV: {
            const enabled = instr.c ? readOperand(instr.c) !== 0 : true;
            if (enabled) {
              if (instr.dst && (instr.dst.k === 'word' || instr.dst.k === 'local' || instr.dst.k === 'frame')) {
                writeWordOperand(instr.dst, readNumeric(instr.a));
              } else writeTemp(instr.dst, readOperand(instr.a));
            }
            // 只有运算块的 MOV（目标是字 / 局部字段）才代表元件得电；并联组初值的 MOV 不参与监视
            if (instr.dst && (instr.dst.k === 'word' || instr.dst.k === 'local' || instr.dst.k === 'frame')) {
              note(instr, enabled ? 1 : 0);
            }
            pc += 1;
            break;
          }
          case OP.STORE_BIT:
            note(instr, readOperand(instr.a));
            writeBitOperand(instr.dst, readOperand(instr.a));
            pc += 1;
            break;
          case OP.SET_BIT: {
            const value = readOperand(instr.a);
            note(instr, value);
            if (value) writeBitOperand(instr.dst, 1);
            pc += 1;
            break;
          }
          case OP.RST_BIT: {
            const value = readOperand(instr.a);
            note(instr, value);
            if (value) writeBitOperand(instr.dst, 0);
            pc += 1;
            break;
          }
          case OP.TON:
          case OP.TOF:
          case OP.TP:
          case OP.TONR: {
            if (!instr.dst || (instr.dst.k !== 'slot' && instr.dst.k !== 'local')) {
              throw new Error(`定时器缺少实例槽位（指令 #${instr.id}）`);
            }
            const kind: TimerKind =
              instr.op === OP.TOF ? 'TOF' : instr.op === OP.TP ? 'TP' : instr.op === OP.TONR ? 'TONR' : 'TON';
            const preset = instr.b && instr.b.k === 'const' && typeof instr.b.value === 'number' ? instr.b.value : 0;
            const reset = instr.c ? readOperand(instr.c) !== 0 : false;
            const next = stepTimer(kind, timerAt(instr.dst, kind), readOperand(instr.a) !== 0, reset, input.stepMs, preset);
            storeTimer(instr.dst, next);
            note(instr, next.done ? 1 : 0);
            pc += 1;
            break;
          }
          case OP.TIMER_Q: {
            const operand = instr.a;
            const done =
              operand && (operand.k === 'slot' || operand.k === 'local')
                ? timerAt(operand, 'TON').done
                : false;
            const value = done ? 1 : 0;
            writeTemp(instr.dst, value);
            note(instr, value);
            pc += 1;
            break;
          }
          case OP.TIMER_ET: {
            const operand = instr.a;
            writeTemp(
              instr.dst,
              operand && (operand.k === 'slot' || operand.k === 'local') ? timerAt(operand, 'TON').elapsedMs : 0,
            );
            pc += 1;
            break;
          }
          case OP.CTU:
          case OP.CTD:
          case OP.CTUD: {
            if (!instr.dst || (instr.dst.k !== 'slot' && instr.dst.k !== 'local')) {
              throw new Error(`${instr.op === OP.CTU ? 'CTU' : instr.op === OP.CTD ? 'CTD' : 'CTUD'} 缺少实例槽位（指令 #${instr.id}）`);
            }
            const memory = counterAt(instr.dst);
            const countInput = readOperand(instr.a) !== 0;
            const presetOperand = instr.op === OP.CTUD ? undefined : instr.c;
            const rawPreset = presetOperand ? readNumeric(presetOperand) : memory.preset;
            const clamped = clampPreset(rawPreset);
            if (clamped.invalid) {
              reportDiagnostic(
                'R1005',
                `计数器 ${slotLabel(instr.dst)} 的预设值 ${rawPreset} 超出 0 ~ ${LIMITS.maxCounterPreset}，运行期按 ${clamped.value} 处理。`,
              );
            }
            let next: CounterMemory;
            if (instr.op === OP.CTU) {
              next = stepCtu(memory, countInput, instr.b ? readOperand(instr.b) !== 0 : false, clamped.value);
            } else if (instr.op === OP.CTD) {
              next = stepCtd(memory, countInput, instr.b ? readOperand(instr.b) !== 0 : false, clamped.value);
            } else {
              next = stepCtud(
                memory,
                countInput,
                instr.b ? readOperand(instr.b) !== 0 : false,
                instr.c ? readOperand(instr.c) !== 0 : false,
                clamped.value,
              );
            }
            storeCounter(instr.dst, next);
            note(instr, next.done ? 1 : 0);
            pc += 1;
            break;
          }
          case OP.CNT_Q: {
            const operand = instr.a;
            const value =
              operand && (operand.k === 'slot' || operand.k === 'local') && counterAt(operand).done ? 1 : 0;
            writeTemp(instr.dst, value);
            note(instr, value);
            pc += 1;
            break;
          }
          case OP.CNT_CV: {
            const operand = instr.a;
            const value = operand && (operand.k === 'slot' || operand.k === 'local') ? counterAt(operand).current : 0;
            writeTemp(instr.dst, value);
            pc += 1;
            break;
          }
          case OP.PID: {
            if (!instr.dst || (instr.dst.k !== 'slot' && instr.dst.k !== 'local')) {
              throw new Error(`PID 缺少实例槽位（指令 #${instr.id}）`);
            }
            const slotOf = instr.dst.k === 'slot' ? instr.dst.slot : -1;
            const config = (slotOf >= 0 ? program.slotPid[slotOf] : undefined) ?? {
              kp: 1,
              ki: 0,
              kd: 0,
              sampleMs: 200,
              outMin: 0,
              outMax: 100,
              hasAutoInput: false,
            };
            const pv = readNumeric(instr.a);
            const sp = readNumeric(instr.b);
            const auto = instr.extra?.[0] ? readOperand(instr.extra[0]) !== 0 : true;
            const manual = instr.extra?.[1] ? readNumeric(instr.extra[1]) : 0;
            const result = stepPid(config, pidAt(instr.dst), {
              pv,
              sp,
              auto,
              manual,
              dtMs: input.stepMs,
            });
            storePid(instr.dst, result.memory);
            if (instr.c) writeWordOperand(instr.c, result.mv);
            pidsRuntime[slotOf] = {
              address: slotOf >= 0 ? program.slotAddress[slotOf] || `PID#${slotOf}` : `FB#${absLocal(instr.dst)}`,
              elementId: instr.loc?.elementId ?? '',
              sp,
              pv,
              mv: result.mv,
              error: result.error,
              p: result.p,
              i: result.i,
              d: result.d,
              mode: result.mode,
              saturated: result.saturated,
              sampled: result.sampled,
              integralState: result.memory.integral,
              lastError: result.memory.lastError,
              lastMv: result.memory.lastMv,
              initialized: result.memory.initialized,
              sampleAccMs: result.memory.sampleAccMs,
            };
            note(instr, 1);
            pc += 1;
            break;
          }
          case OP.EQ:
          case OP.NE:
          case OP.LT:
          case OP.LE:
          case OP.GT:
          case OP.GE: {
            const left = readNumeric(instr.a);
            const right = readNumeric(instr.b);
            const value =
              instr.op === OP.EQ
                ? left === right
                : instr.op === OP.NE
                  ? left !== right
                  : instr.op === OP.LT
                    ? left < right
                    : instr.op === OP.LE
                      ? left <= right
                      : instr.op === OP.GT
                        ? left > right
                        : left >= right;
            writeTemp(instr.dst, value ? 1 : 0);
            note(instr, value ? 1 : 0);
            pc += 1;
            break;
          }
          case OP.ADD:
          case OP.SUB:
          case OP.MUL:
          case OP.DIV:
          case OP.MOD:
          case OP.NEG:
          case OP.ABS:
          case OP.CONV:
          case OP.SHL:
          case OP.SHR:
          case OP.ROL:
          case OP.ROR: {
            const enabled = instr.c ? readOperand(instr.c) !== 0 : true;
            if (!enabled) {
              note(instr, 0);
              pc += 1;
              break;
            }
            const left = readNumeric(instr.a);
            const right = readNumeric(instr.b);
            const typeId = instr.type.kind === 'elementary' ? (instr.type.id as NumericTypeId) : 'DINT';
            let value: number;
            if (instr.op === OP.ADD) value = left + right;
            else if (instr.op === OP.SUB) value = left - right;
            else if (instr.op === OP.MUL) value = left * right;
            else if (instr.op === OP.DIV) value = right === 0 ? 0 : left / right;
            else if (instr.op === OP.MOD) value = modValue(left, right);
            else if (instr.op === OP.NEG) value = -left;
            else if (instr.op === OP.ABS) value = Math.abs(left);
            else if (instr.op === OP.CONV) value = left;
            else if (instr.op === OP.SHL) value = shiftWord(left, right, 'SHL');
            else if (instr.op === OP.SHR) value = shiftWord(left, right, 'SHR');
            else if (instr.op === OP.ROL) value = shiftWord(left, right, 'ROL');
            else value = shiftWord(left, right, 'ROR');

            if ((instr.op === OP.DIV || instr.op === OP.MOD) && right === 0) {
              reportDiagnostic(
                'R1001',
                `运算块 ${instr.comment ?? ''} 出现除零（除数 = 0），本次结果为 0；请在程序中先判断除数非零。`,
              );
              value = 0;
            }

            if (instr.op === OP.CONV) {
              const converted = convertValue(value, typeId);
              if (converted.clamped) {
                reportDiagnostic(
                  'R1006',
                  `CONV ${instr.comment ?? ''} 的源值 ${value} 超出目标类型 ${typeId} 范围，运行期已截断 / 钳制为 ${converted.value}。`,
                );
              }
              value = converted.value;
            } else if (instr.op === OP.SHL || instr.op === OP.SHR || instr.op === OP.ROL || instr.op === OP.ROR) {
              // 16 位字级移位，结果天然在 0 ~ 65535
              value = Math.trunc(value);
            } else if (typeId === 'INT' || typeId === 'DINT' || typeId === 'WORD') {
              const clamped = clampInteger(value, typeId);
              if (clamped.clamped) {
                const range = typeId === 'INT' ? '-32768 ~ 32767' : typeId === 'WORD' ? '0 ~ 65535' : '-2147483648 ~ 2147483647';
                reportDiagnostic(
                  'R1002',
                  `运算块 ${instr.comment ?? ''} 结果 ${value} 超出 ${typeId} 范围 ${range}，运行期已钳制到边界。`,
                );
              }
              value = clamped.value;
            }
            writeWordOperand(instr.dst, value);
            note(instr, 1);
            pc += 1;
            break;
          }
          case OP.JMP: {
            const target = instr.dst && instr.dst.k === 'label' ? block.labelTargets[instr.dst.id] ?? -1 : -1;
            if (target < 0) throw new Error(`JMP 目标标签 L${instr.dst?.k === 'label' ? instr.dst.id : '?'} 不存在`);
            pc = target;
            break;
          }
          case OP.INDEX_ADDR: {
            const lower = Number(instr.params?.lower ?? 0);
            const upper = Number(instr.params?.upper ?? 0);
            const stride = Number(instr.params?.stride ?? 1);
            const base = Number(instr.params?.base ?? 0);
            const offset = Number(instr.params?.offset ?? 0);
            const raw = Math.trunc(readNumeric(instr.a));
            let index = raw;
            if (!Number.isFinite(index) || index < lower || index > upper) {
              index = Math.min(upper, Math.max(lower, Number.isFinite(index) ? index : lower));
              reportDiagnostic(
                'R3001',
                `${instr.comment ?? '数组访问'} 的下标 ${Number.isFinite(raw) ? raw : '非数值'} 越界（声明范围 ${lower}..${upper}），运行期已钳制为 ${index} 并继续执行。请在程序中先判断下标范围。`,
              );
            }
            writeTemp(instr.dst, base + (index - lower) * stride + offset);
            pc += 1;
            break;
          }
          case OP.LOAD_IDX: {
            const addr = Math.trunc(readNumeric(instr.a));
            const space = String(instr.params?.space ?? 'local');
            let value = 0;
            if (space === 'word') {
              value = readWordImage(images, String(instr.params?.area ?? 'MW'), addr);
            } else {
              const abs = frameOf().instanceBase + addr;
              value = abs >= 0 && abs < fields.length ? fields[abs] ?? 0 : 0;
            }
            writeTemp(instr.dst, value);
            pc += 1;
            break;
          }
          case OP.STORE_IDX: {
            const enabled = instr.c ? readOperand(instr.c) !== 0 : true;
            if (!enabled) {
              pc += 1;
              break;
            }
            const addr = Math.trunc(readNumeric(instr.dst));
            const value = readNumeric(instr.a);
            const space = String(instr.params?.space ?? 'local');
            if (space === 'word') {
              writeWordImage(images, String(instr.params?.area ?? 'MW'), addr, value);
            } else {
              const abs = frameOf().instanceBase + addr;
              if (abs >= 0 && abs < fields.length) fields[abs] = value;
            }
            pc += 1;
            break;
          }
          case OP.JMPC: {
            if (readOperand(instr.a)) {
              const target = instr.dst && instr.dst.k === 'label' ? block.labelTargets[instr.dst.id] ?? -1 : -1;
              if (target < 0) throw new Error(`JMPC 目标标签不存在（指令 #${instr.id}）`);
              pc = target;
            } else {
              pc += 1;
            }
            break;
          }
          case OP.CALL: {
            const calleeName = instr.b && instr.b.k === 'pou' ? instr.b.name.toUpperCase() : '';
            const target = program.targets.get(calleeName);
            const base =
              instr.dst?.k === 'slot'
                ? instr.dst.slot
                : frameOf().instanceBase + (instr.dst?.k === 'local' ? instr.dst.index : 0);
            if (!target) {
              reportDiagnostic('R2002', `CALL 目标「${instr.b?.k === 'pou' ? instr.b.name : '?'}」不在可执行模块里，已跳过该次调用。`);
              note(instr, 0);
              pc += 1;
              break;
            }
            if (depth >= MAX_CALL_DEPTH) {
              reportDiagnostic(
                'R2001',
                `调用深度超过上限 ${MAX_CALL_DEPTH}：${pou.name} 的 CALL 未执行。请检查是否存在过深嵌套。`,
              );
              note(instr, 0);
              pc += 1;
              break;
            }
            if (recordTrace) {
              trace.push({
                kind: 'call',
                pouId: pou.pouId,
                pouName: pou.name,
                rungId: block.rungId,
                rungOrder: block.rungOrder,
                elementId: instr.loc?.elementId,
                target: target.name,
                depth,
              });
            }
            if (target.kind === 'builtin') {
              execBuiltin(target, base, instr);
              note(instr, 1);
              pc += 1;
              break;
            }
            // 用户 FB：IN 引脚 → 实例字段，执行 FB 体，OUT 引脚 → 绑定目标
            const pins = target.pins;
            const extra = instr.extra ?? [];
            for (let pinIndex = 0; pinIndex < pins.length; pinIndex += 1) {
              const pin = pins[pinIndex];
              if (pin.direction !== 'IN') continue;
              const value = readNumeric(extra[pinIndex]);
              const field = base + pin.fieldIndex;
              if (field >= 0 && field < fields.length) fields[field] = value;
            }
            const callee = program.pous[target.pouIndex!];
            const frame: VmFrame = {
              pouIndex: callee.index,
              instanceBase: base,
              temps: new Float64Array(callee.frameSize),
            };
            frameStack.push(frame);
            runPou(callee.index, depth + 1);
            frameStack.pop();
            for (let pinIndex = 0; pinIndex < pins.length; pinIndex += 1) {
              const pin = pins[pinIndex];
              if (pin.direction !== 'OUT') continue;
              const field = base + pin.fieldIndex;
              const value = field >= 0 && field < fields.length ? fields[field] ?? 0 : 0;
              // 引脚类型决定回写通道：BOOL → 位（Q/M/局部），INT/TIME/WORD → 字地址 / 局部字段
              if (pin.type === 'BOOL') writeBitOperand(extra[pinIndex], value);
              else writeWordOperand(extra[pinIndex], value);
            }
            if (recordTrace) {
              trace.push({
                kind: 'return',
                pouId: pou.pouId,
                pouName: pou.name,
                rungId: block.rungId,
                rungOrder: block.rungOrder,
                elementId: instr.loc?.elementId,
                target: target.name,
                depth,
              });
            }
            note(instr, 1);
            pc += 1;
            break;
          }
          case OP.RET:
            pc = instrs.length;
            break;
          default:
            throw new Error(`VM 未实现的指令 0x${instr.op.toString(16)}（${instr.comment ?? '无注释'}）`);
        }
      }

      if (block.rungId) {
        rungStates[block.rungId] = block.result ? readOperand(block.result) !== 0 : false;
        lastRungId = block.rungId;
        lastRungOrder = block.rungOrder;
      }
      lastPouId = pou.pouId;
      lastPouName = pou.name;
      if (recordTrace && block.rungId) {
        trace.push({
          kind: 'rung',
          pouId: pou.pouId,
          pouName: pou.name,
          rungId: block.rungId,
          rungOrder: block.rungOrder,
          depth,
        });
      }
    }
  };

  // 按项目顺序执行全部 PROGRAM（确定性）：每个 PROGRAM 一个独立帧
  for (const pouIndex of program.programs) {
    const pou = program.pous[pouIndex];
    const frame: VmFrame = {
      pouIndex,
      instanceBase: pou.instanceBase,
      temps: new Float64Array(pou.frameSize),
    };
    frameStack.push(frame);
    runPou(pouIndex, 1);
    frameStack.pop();
  }

  // 短路求值的显示补全：并联组"命中即跳"会跳过后续支路，被跳过的触点没有执行记录，
  // 但监视层要看到位值（真实 PLC 监视的是位值，不区分是否被执行过）。
  // 只补没有执行记录的触点元件，用扫描末映像求值；逆序遍历让 NC 的 NOT 先生效。
  // 注意：此时帧栈为空，`local` / `frame` 操作数不能求值，跳过（FB 实例内的触点由执行路径记录）。
  for (let pouIndex = program.pous.length - 1; pouIndex >= 0; pouIndex -= 1) {
    const blocks = program.pous[pouIndex].blocks;
    for (let blockIndex = blocks.length - 1; blockIndex >= 0; blockIndex -= 1) {
      const instrs = blocks[blockIndex].instrs;
      for (let cursor = instrs.length - 1; cursor >= 0; cursor -= 1) {
        const instr = instrs[cursor];
        const elementId = instr.loc?.elementId;
        if (!elementId || elementId in elementStates) continue;
        if (instr.op === OP.NOT) {
          const inner = instr.a;
          if (inner?.k === 'local' || inner?.k === 'frame') continue;
          elementStates[elementId] = readOperand(inner) === 0;
        } else if (instr.op === OP.LOAD_BIT && instr.a && instr.a.k === 'bit') {
          elementStates[elementId] = readBit(images, instr.a.area, instr.a.bit) === 1;
        } else if (instr.op === OP.TIMER_Q || instr.op === OP.CNT_Q) {
          const operand = instr.a;
          if (!operand) continue;
          if (operand.k === 'slot') {
            elementStates[elementId] =
              instr.op === OP.TIMER_Q
                ? Boolean(timersBucket[operand.slot]?.done)
                : Boolean(countersBucket[operand.slot]?.done);
          }
        }
      }
    }
  }

  const outputs = new Array<boolean>(OUTPUT_COUNT);
  for (let index = 0; index < OUTPUT_COUNT; index += 1) outputs[index] = images.qWrite[index] === 1;

  const internal = new Array<boolean>(INTERNAL_COUNT);
  for (let index = 0; index < INTERNAL_COUNT; index += 1) internal[index] = images.m[index] === 1;

  const timers: Record<string, TimerMemory> = {};
  const counters: Record<string, CounterMemory> = {};
  const pids: SimPidRuntime[] = [];
  for (let slot = 0; slot < program.slotAddress.length; slot += 1) {
    const address = program.slotAddress[slot];
    if (!address) continue;
    if (program.slotArea[slot] === 'T') timers[address] = timersBucket[slot];
    else if (program.slotArea[slot] === 'C') counters[address] = countersBucket[slot];
    else if (program.slotArea[slot] === 'PID') {
      const runtime = pidsRuntime[slot];
      if (runtime) pids.push(runtime);
    }
  }

  const words: WordImages = {
    IW: Array.from(images.iw),
    QW: Array.from(images.qw),
    MW: Array.from(images.mw),
  };

  return {
    outputs,
    internal,
    timers,
    counters,
    pids,
    words,
    rungStates,
    elementStates,
    fbFields: Array.from(fields),
    diagnostics,
    executed,
    trace,
    lastPouId,
    lastPouName,
    lastRungId,
    lastRungOrder,
  };
}

/** 供调试面板使用：调用深度上限 */
export const VM_MAX_CALL_DEPTH = MAX_CALL_DEPTH;
export { MAX_CALL_DEPTH };
