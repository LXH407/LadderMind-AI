/**
 * 梯级求值：串联 = AND，并联组 = OR 后再 AND 进主干。
 *
 * 支持同一梯级内多组并联（不同 parallelGroup 各自成组），不支持嵌套并联。
 * INTERLOCK 是标注元件：不参与导电求值。
 */
import type { ElementKind, LadderElement, Rung, SimPidRuntime } from '../types';
import { parseWordOperand } from '../utils/address';
import { readBit, readWord, writeBit, writeWord, type Memory } from './memory';
import { stepCtd, stepCtu, stepCtud } from './counters';
import { createTimer, stepTimer } from './timers';
import { stepPid, createPidMemory, type PidConfig } from './pid';
import { convertValue, modValue, shiftWord } from './wordMath';

export interface RungEvaluation {
  rungId: string;
  /** 主干末端是否导电（梯级整体结果） */
  energized: boolean;
  /** elementId → 是否得电 */
  elementStates: Record<string, boolean>;
}

const CONTACT_KINDS: ElementKind[] = ['NO', 'NC'];
const COIL_KINDS: ElementKind[] = ['COIL', 'SET', 'RESET'];

export function isContactKind(kind: ElementKind): boolean {
  return CONTACT_KINDS.includes(kind);
}

export function isCoilKind(kind: ElementKind): boolean {
  return COIL_KINDS.includes(kind);
}

/** 读字操作数（常数 / MW / IW / QW / C0.CV）；非法操作数按 0 处理（编译期已拦截） */
export function wordValueOf(raw: string, memory: Memory): number {
  const parsed = parseWordOperand(raw);
  if (!parsed) return 0;
  if (parsed.kind === 'const') return Number(parsed.value) || 0;
  if (parsed.kind === 'counter-cv') return memory.counters[`C${parsed.counterIndex}`]?.current ?? 0;
  return readWord(memory, parsed.area as 'IW' | 'QW' | 'MW', parsed.index ?? 0);
}

function compareValues(op: string, left: number, right: number): boolean {
  switch (op) {
    case '==':
      return left === right;
    case '<>':
      return left !== right;
    case '>':
      return left > right;
    case '>=':
      return left >= right;
    case '<':
      return left < right;
    case '<=':
      return left <= right;
    default:
      return false;
  }
}

/** 触点状态：NO 读位，NC 取反；比较触点按两侧字操作数比较 */
export function contactOn(element: LadderElement, memory: Memory): boolean {
  if (element.kind === 'CMP') {
    const spec = element.compare ?? { op: '==', left: '0', right: '0' };
    return compareValues(spec.op, wordValueOf(spec.left, memory), wordValueOf(spec.right, memory));
  }
  const bit = readBit(memory, element.address);
  return element.kind === 'NC' ? !bit : bit;
}

/** 支路内可求值的「触点类」元件：常开 / 常闭 / 比较触点 */
function branchElementOn(element: LadderElement, memory: Memory): boolean {
  if (element.kind === 'CMP' || isContactKind(element.kind)) return contactOn(element, memory);
  return false;
}

/**
 * 求值一个梯级，并把线圈 / SET / RESET / TON 结果写入本扫描输出映像。
 * 注意：线圈得电条件 = 该元件之前的主干导电状态（不含自身）。
 */
export function evaluateRung(rung: Rung, memory: Memory, stepMs: number): RungEvaluation {
  const elementStates: Record<string, boolean> = {};
  let mainLine = true;
  const elements = rung.elements;
  let cursor = 0;

  while (cursor < elements.length) {
    const element = elements[cursor];

    if (element.kind === 'INTERLOCK') {
      elementStates[element.id] = false;
      cursor += 1;
      continue;
    }

    // 并联组：收集连续且 parallelGroup 相同的元件，按 parallelBranch 归并支路
    // - 支路内多个触点 = 串联（AND）
    // - 多条支路 = 并联（OR）
    // - 老数据没有 parallelBranch：每个元件各自一条支路（向后兼容）
    if (element.parallelGroup) {
      const groupId = element.parallelGroup;
      const groupElements: LadderElement[] = [];
      let scan = cursor;
      while (scan < elements.length && elements[scan].parallelGroup === groupId) {
        groupElements.push(elements[scan]);
        scan += 1;
      }

      const branches = new Map<string, LadderElement[]>();
      groupElements.forEach((branchElement, branchIndex) => {
        const key =
          branchElement.parallelBranch !== undefined ? `b${branchElement.parallelBranch}` : `i${branchIndex}`;
        const list = branches.get(key);
        if (list) list.push(branchElement);
        else branches.set(key, [branchElement]);
      });

      let groupOn = false;
      groupElements.forEach((branchElement) => {
        elementStates[branchElement.id] = branchElementOn(branchElement, memory);
      });
      branches.forEach((branchElements) => {
        const branchOn = branchElements.every((branchElement) => branchElementOn(branchElement, memory));
        groupOn = groupOn || branchOn;
      });
      mainLine = mainLine && groupOn;
      cursor = scan;
      continue;
    }

    if (isContactKind(element.kind) || element.kind === 'CMP') {
      const on = contactOn(element, memory);
      elementStates[element.id] = on;
      mainLine = mainLine && on;
      cursor += 1;
      continue;
    }

    if (isCoilKind(element.kind)) {
      const on = mainLine;
      elementStates[element.id] = on;
      if (element.kind === 'COIL') {
        writeBit(memory, element.address, on);
      } else if (element.kind === 'SET' && on) {
        writeBit(memory, element.address, true);
      } else if (element.kind === 'RESET' && on) {
        writeBit(memory, element.address, false);
      }
      cursor += 1;
      continue;
    }

    // 计数器：CU/CD = 之前的主干导电状态；RESET 读位；PV 为常数或字地址
    if ((element.kind === 'CTU' || element.kind === 'CTD' || element.kind === 'CTUD') && element.address) {
      const current =
        memory.counters[element.address] ??
        ({ preset: 0, current: 0, done: false, lastCU: false, lastCD: false } as const);
      const spec = element.counter ?? { preset: 0, reset: '' };
      const preset =
        typeof spec.preset === 'number' ? spec.preset : wordValueOf(String(spec.preset), memory);
      const reset = spec.reset.trim() ? readBit(memory, spec.reset) : false;
      const next =
        element.kind === 'CTU'
          ? stepCtu(current, mainLine, reset, preset)
          : element.kind === 'CTD'
            ? stepCtd(current, mainLine, reset, preset)
            : stepCtud(current, mainLine, false, reset, preset);
      memory.counters[element.address] = next;
      elementStates[element.id] = next.done;
      cursor += 1;
      continue;
    }

    // 运算块：母线导通时执行 dst := a op b
    if (element.kind === 'MATH') {
      const spec = element.math ?? { op: 'MOV', dst: 'MW0', a: '0', b: '' };
      elementStates[element.id] = mainLine;
      if (mainLine) {
        const parsed = parseWordOperand(spec.dst);
        if (parsed?.kind === 'word') {
          const left = wordValueOf(spec.a, memory);
          const right = spec.op === 'MOV' || spec.op === 'NEG' || spec.op === 'ABS' || spec.op === 'CONV' ? 0 : wordValueOf(spec.b, memory);
          let value: number;
          if (spec.op === 'ADD') value = left + right;
          else if (spec.op === 'SUB') value = left - right;
          else if (spec.op === 'MUL') value = left * right;
          else if (spec.op === 'DIV') value = right === 0 ? 0 : left / right;
          else if (spec.op === 'MOD') value = modValue(left, right);
          else if (spec.op === 'NEG') value = -left;
          else if (spec.op === 'ABS') value = Math.abs(left);
          else if (spec.op === 'CONV') value = Math.trunc(left);
          else if (spec.op === 'SHL') value = shiftWord(left, right, 'SHL');
          else if (spec.op === 'SHR') value = shiftWord(left, right, 'SHR');
          else if (spec.op === 'ROL') value = shiftWord(left, right, 'ROL');
          else if (spec.op === 'ROR') value = shiftWord(left, right, 'ROR');
          else value = left;
          if (spec.op !== 'SHL' && spec.op !== 'SHR' && spec.op !== 'ROL' && spec.op !== 'ROR') {
            value = convertValue(value, 'DINT').value;
          }
          writeWord(memory, parsed.area as 'IW' | 'QW' | 'MW', parsed.index ?? 0, value);
        }
      }
      cursor += 1;
      continue;
    }

    // PID 功能块：每个扫描都执行（自动 / 手动由 autoInput 位选择）
    if (element.kind === 'PID' && element.address && element.pid) {
      const spec = element.pid;
      const config: PidConfig = {
        kp: spec.kp,
        ki: spec.ki,
        kd: spec.kd,
        sampleMs: spec.sampleMs,
        outMin: spec.outMin,
        outMax: spec.outMax,
      };
      const auto = spec.autoInput.trim() ? readBit(memory, spec.autoInput) : true;
      const manual = wordValueOf(spec.manual || '0', memory);
      const result = stepPid(config, memory.pids[element.address] ?? createPidMemory(), {
        pv: wordValueOf(spec.pv, memory),
        sp: wordValueOf(spec.sp, memory),
        auto,
        manual,
        dtMs: stepMs,
      });
      memory.pids[element.address] = result.memory;
      memory.pidRuntime[element.address] = {
        address: element.address,
        elementId: element.id,
        sp: wordValueOf(spec.sp, memory),
        pv: wordValueOf(spec.pv, memory),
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
      const mvParsed = parseWordOperand(spec.mv);
      if (mvParsed?.kind === 'word') {
        writeWord(memory, mvParsed.area as 'IW' | 'QW' | 'MW', mvParsed.index ?? 0, result.mv);
      }
      elementStates[element.id] = true;
      cursor += 1;
      continue;
    }

    // 定时器：输入条件 = 之前的主干导电状态；不阻断主线
    if (
      (element.kind === 'TON' || element.kind === 'TOF' || element.kind === 'TP' || element.kind === 'TONR') &&
      element.address
    ) {
      const current =
        memory.timers[element.address] ?? createTimer(element.presetMs ?? 0, element.kind);
      const reset = element.kind === 'TONR' && element.resetInput ? readBit(memory, element.resetInput) : false;
      const timer = stepTimer(
        element.kind,
        current,
        mainLine,
        reset,
        stepMs,
        element.presetMs ?? current.presetMs,
      );
      memory.timers[element.address] = timer;
      elementStates[element.id] = timer.done;
    } else {
      elementStates[element.id] = false;
    }
    cursor += 1;
  }

  return { rungId: rung.id, energized: mainLine, elementStates };
}

/** 旧引擎的 PID 运行时快照：只读取求值时缓存的快照，绝不重复执行 PID */
export function collectPidRuntime(project: { rungs: Rung[] }, memory: Memory): SimPidRuntime[] {
  const pids: SimPidRuntime[] = [];
  const seen = new Set<string>();
  project.rungs.forEach((rung) => {
    rung.elements.forEach((element) => {
      if (element.kind !== 'PID' || !element.address || seen.has(element.address)) return;
      seen.add(element.address);
      const runtime = memory.pidRuntime[element.address];
      if (runtime) {
        pids.push(runtime);
        return;
      }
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
