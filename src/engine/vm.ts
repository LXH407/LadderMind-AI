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
 * - **T/C**：按实例槽（`MemSymbol.slot`）寻址，不按地址串查表；跨扫描状态经 `SimState.timers`
 *   快照传递，每个 T 地址只允许绑定一个 TON（编译期 E2007），因此槽位之间不会互相覆盖。
 *
 * 性能取向：指令与操作数在 `prepareProgram()` 里预解析（标签目标表、实例槽地址表），
 * 扫描期只做数值读写，不解析地址字符串、不分配 IR 对象。
 */
import type { SimTimerRuntime } from '../types';
import type { CompileResult, IRModule, Instr, InstanceSlot, Operand } from '../ir/types';
import { OP } from '../ir/opcodes';
import { INPUT_COUNT, OUTPUT_COUNT, INTERNAL_COUNT } from './memory';
import { stepTon, type TimerMemory } from './timers';

/** R / S 为 IR 层保留区：P1 不发射任何访问指令，这里只保留等长存储以避免越界 */
const RESERVED_R_BITS = 128;
const RESERVED_S_BITS = 32;

/** 预解析后的 IR 块：标签 id → 块内指令下标 */
interface PreparedBlock {
  rungId?: string;
  instrs: Instr[];
  /** 下标 = 标签 id，值 = 块内指令下标（越界表示块末） */
  labelTargets: Int32Array;
  /** 梯级主干末端承载值（未执行时为 FALSE） */
  result: Operand | null;
}

interface PreparedPou {
  blocks: PreparedBlock[];
  tempSlots: number;
}

/** 一次编译产物对应的可执行程序（同一 project 版本只构建一次） */
export interface VmProgram {
  fingerprint: string;
  module: IRModule;
  pou: PreparedPou;
  /** 槽位 → T 地址（如 T0），用于跨扫描快照存取 */
  slotAddress: string[];
  /** 槽位 → 该 TON 的预设值（首次执行前的默认值） */
  slotPreset: number[];
  slotArea: string[];
  instrCount: number;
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
  /** 逻辑步长（ms） */
  stepMs: number;
}

export interface VmScanOutcome {
  outputs: boolean[];
  internal: boolean[];
  /** T 地址 → 定时器状态（供 snapshots / 故障钩子消费） */
  timers: Record<string, TimerMemory>;
  rungStates: Record<string, boolean>;
  elementStates: Record<string, boolean>;
  /** 实际执行的指令条数（诊断用） */
  executed: number;
}

/**
 * 把编译产物预解析成可执行程序。
 * 有 error（`ir === null`）时返回 null——调用方必须回退旧引擎，不能"跑半份程序"。
 */
export function prepareProgram(result: CompileResult): VmProgram | null {
  const module = result.ir;
  if (!module || module.pous.length === 0) return null;
  const pou = module.pous[0];

  const maxSlots = module.memMap.instances.reduce((max, instance) => Math.max(max, instance.slot), -1) + 1;
  const slotAddress = new Array<string>(maxSlots).fill('');
  const slotPreset = new Array<number>(maxSlots).fill(0);
  const slotArea = new Array<string>(maxSlots).fill('');
  for (const instance of module.memMap.instances) {
    applyInstance(instance, slotAddress, slotArea);
  }

  let instrCount = 0;
  const blocks: PreparedBlock[] = pou.blocks.map((block) => {
    instrCount += block.instrs.length;
    const maxLabel = block.labels.reduce((max, label) => Math.max(max, label.id), 0);
    const labelTargets = new Int32Array(maxLabel + 1).fill(-1);
    for (const label of block.labels) labelTargets[label.id] = label.index;
    return {
      rungId: block.rungId,
      instrs: block.instrs,
      labelTargets,
      result: blockResultOperand(block.instrs),
    };
  });

  // 槽位预设值来自 TON 指令的常量操作数（未执行过的 TON 也要有正确预设）
  for (const block of blocks) {
    for (const instr of block.instrs) {
      if (instr.op !== OP.TON || !instr.dst || instr.dst.k !== 'slot') continue;
      const preset = instr.b && instr.b.k === 'const' && typeof instr.b.value === 'number' ? instr.b.value : 0;
      slotPreset[instr.dst.slot] = preset;
    }
  }

  return {
    fingerprint: module.fingerprint,
    module,
    pou: { blocks, tempSlots: Math.max(1, pou.tempSlots) },
    slotAddress,
    slotPreset,
    slotArea,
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
      (instr.op === OP.STORE_BIT || instr.op === OP.SET_BIT || instr.op === OP.RST_BIT || instr.op === OP.TON) &&
      instr.a
    ) {
      return instr.a;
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
  let presetMs = program.slotPreset[slot] ?? 0;
  let elapsedMs = 0;
  let done = false;
  let lastInput = false;
  if (address) {
    for (const timer of prevTimers) {
      if (timer.address !== address) continue;
      presetMs = timer.presetMs;
      elapsedMs = timer.elapsedMs;
      done = timer.done;
      // 快照的 timing = lastInput && !done；与旧引擎 createMemory 的映射保持一致
      lastInput = timer.timing;
      break;
    }
  }
  return { presetMs, elapsedMs, done, lastInput };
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

/** 执行一次扫描。纯函数：不读写模块级可变状态。 */
export function runVm(program: VmProgram, input: VmScanInput): VmScanOutcome {
  const images: VmImages = {
    i: toBits(input.inputs, INPUT_COUNT),
    qRead: toBits(input.prevOutputs, OUTPUT_COUNT),
    qWrite: toBits(input.prevOutputs, OUTPUT_COUNT),
    m: toBits(input.prevInternal, INTERNAL_COUNT),
    r: new Uint8Array(RESERVED_R_BITS),
    s: new Uint8Array(RESERVED_S_BITS),
  };

  const slotsBucket: TimerMemory[] = new Array(program.slotAddress.length);
  for (let slot = 0; slot < slotsBucket.length; slot += 1) {
    slotsBucket[slot] = readSlotSeed(program, slot, input.prevTimers);
  }

  const temps = new Float64Array(program.pou.tempSlots);
  const rungStates: Record<string, boolean> = {};
  const elementStates: Record<string, boolean> = {};
  let executed = 0;

  const readOperand = (operand: Operand | undefined): number => {
    if (!operand) return 0;
    switch (operand.k) {
      case 'const':
        return operand.value === true || (typeof operand.value === 'number' && operand.value !== 0) ? 1 : 0;
      case 'temp':
        return temps[operand.index] ?? 0;
      case 'bit':
        return readBit(images, operand.area, operand.bit);
      case 'word':
        throw new Error(`VM 不支持字操作数 ${operand.area}${operand.word}（v1 未实现字区）`);
      case 'slot':
        throw new Error(`VM 不能把实例槽 #${operand.slot} 当作布尔值读取`);
      default:
        return 0;
    }
  };

  const writeTemp = (operand: Operand | undefined, value: number): void => {
    if (operand && operand.k === 'temp') temps[operand.index] = value;
  };

  const writeBitOperand = (operand: Operand | undefined, value: number): void => {
    if (!operand || operand.k !== 'bit') return;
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

  /** 记录元件得电状态（与旧引擎 elementStates 语义逐项对齐） */
  const note = (instr: Instr, value: number): void => {
    const elementId = instr.loc?.elementId;
    if (!elementId) return;
    elementStates[elementId] = value !== 0;
  };

  for (const block of program.pou.blocks) {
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
          writeTemp(instr.dst, readOperand(instr.a));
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
        case OP.TON: {
          if (!instr.dst || instr.dst.k !== 'slot') throw new Error(`TON 缺少实例槽位（指令 #${instr.id}）`);
          const slot = instr.dst.slot;
          const preset = instr.b && instr.b.k === 'const' && typeof instr.b.value === 'number' ? instr.b.value : 0;
          const next = stepTon(slotsBucket[slot], readOperand(instr.a) !== 0, input.stepMs, preset);
          slotsBucket[slot] = next;
          note(instr, next.done ? 1 : 0);
          pc += 1;
          break;
        }
        case OP.TIMER_Q: {
          const slot = instr.a && instr.a.k === 'slot' ? instr.a.slot : -1;
          const value = slot >= 0 && slotsBucket[slot] ? (slotsBucket[slot].done ? 1 : 0) : 0;
          writeTemp(instr.dst, value);
          note(instr, value);
          pc += 1;
          break;
        }
        case OP.TIMER_ET: {
          const slot = instr.a && instr.a.k === 'slot' ? instr.a.slot : -1;
          writeTemp(instr.dst, slot >= 0 && slotsBucket[slot] ? slotsBucket[slot].elapsedMs : 0);
          pc += 1;
          break;
        }
        case OP.JMP: {
          const target = instr.dst && instr.dst.k === 'label' ? block.labelTargets[instr.dst.id] ?? -1 : -1;
          if (target < 0) throw new Error(`JMP 目标标签 L${instr.dst?.k === 'label' ? instr.dst.id : '?'} 不存在`);
          pc = target;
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
        case OP.RET:
          pc = instrs.length;
          break;
        default:
          throw new Error(`VM 未实现的指令 0x${instr.op.toString(16)}（${instr.comment ?? '无注释'}）`);
      }
    }

    if (block.rungId) {
      rungStates[block.rungId] = block.result ? readOperand(block.result) !== 0 : false;
    }
  }

  // 短路求值的显示补全：并联组"命中即跳"会跳过后续支路，被跳过的触点没有执行记录，
  // 但监视层要看到位值（真实 PLC 监视的是位值，不区分是否被执行过）。
  // 只补没有执行记录的触点元件，用扫描末映像求值；逆序遍历让 NC 的 NOT 先生效。
  for (let blockIndex = program.pou.blocks.length - 1; blockIndex >= 0; blockIndex -= 1) {
    const instrs = program.pou.blocks[blockIndex].instrs;
    for (let cursor = instrs.length - 1; cursor >= 0; cursor -= 1) {
      const instr = instrs[cursor];
      const elementId = instr.loc?.elementId;
      if (!elementId || elementId in elementStates) continue;
      if (instr.op === OP.NOT) {
        elementStates[elementId] = readOperand(instr.a) === 0;
      } else if (instr.op === OP.LOAD_BIT && instr.a && instr.a.k === 'bit') {
        elementStates[elementId] = readBit(images, instr.a.area, instr.a.bit) === 1;
      } else if (instr.op === OP.TIMER_Q) {
        const slot = instr.a && instr.a.k === 'slot' ? instr.a.slot : -1;
        elementStates[elementId] = slot >= 0 && slotsBucket[slot] ? slotsBucket[slot].done : false;
      }
    }
  }

  const outputs = new Array<boolean>(OUTPUT_COUNT);
  for (let index = 0; index < OUTPUT_COUNT; index += 1) outputs[index] = images.qWrite[index] === 1;

  const internal = new Array<boolean>(INTERNAL_COUNT);
  for (let index = 0; index < INTERNAL_COUNT; index += 1) internal[index] = images.m[index] === 1;

  const timers: Record<string, TimerMemory> = {};
  for (let slot = 0; slot < slotsBucket.length; slot += 1) {
    const address = program.slotAddress[slot];
    if (!address || program.slotArea[slot] !== 'T') continue;
    timers[address] = slotsBucket[slot];
  }

  return { outputs, internal, timers, rungStates, elementStates, executed };
}
