/**
 * 值钩子：在 scanOnce 的调用点前后各挂一次，不改引擎求值语义。
 *
 * beforeScan：武装判定 + 输入映像修正（只用于传感器抖动），并返回影子项目；
 * afterScan ：定时器值级修正 + 同步 values / timers / changed，并采集教练可引用的真实值摘要。
 *
 * 运行时零随机：抖动按 (period, phase) 取模触发，定时器复位按「计到预设百分比」触发。
 */
import type { LadderProject, ScanResult, SimState } from '../types';
import type { ArmCondition, FaultRuntime, JitterParams, ScanSnapshot, TimerResetParams } from '../types/faults';
import { derivePlant } from '../engine/plantModels';

const INPUT_COUNT = 18;
const OUTPUT_COUNT = 18;
const DIGEST_LIMIT = 24;

export interface PreScanResult {
  /** 实际参与扫描的项目（结构级故障时是影子项目） */
  project: LadderProject;
  /** 值级修正后的输入映像；null 表示不干预 */
  inputs: boolean[] | null;
  armed: boolean;
}

function indexOfInput(address: string): number {
  const match = /^X(\d{1,3})$/i.exec(address.trim());
  if (!match) return -1;
  const index = Number(match[1]);
  return index >= 0 && index < INPUT_COUNT ? index : -1;
}

function anyInputOn(state: SimState): boolean {
  for (let index = 0; index < INPUT_COUNT; index += 1) {
    if (state.values[`X${index}`]) return true;
  }
  return false;
}

function matchesArm(arm: ArmCondition, prev: SimState): boolean {
  switch (arm.kind) {
    case 'on-first-activation':
      return anyInputOn(prev);
    case 'after-scans':
      return prev.scanCount >= arm.scans;
    case 'concurrent-inputs':
      return arm.addresses.every((address) => Boolean(prev.values[address]));
    default:
      return false;
  }
}

/** 抖动触发时刻：武装后至少 2 个扫描才第一次掉电，之后每 period 个扫描一次 */
function isJitterTick(scanNo: number, armAtScan: number | null, params: JitterParams): boolean {
  if (armAtScan === null) return false;
  const relative = scanNo - armAtScan;
  const start = 2 + params.phaseOffset;
  if (relative < start) return false;
  return (relative - start) % Math.max(1, params.periodScans) === 0;
}

export function beforeScan(project: LadderProject, prev: SimState, runtime: FaultRuntime | null): PreScanResult {
  if (!runtime || prev.plcMode !== 'mock') {
    return { project, inputs: null, armed: false };
  }

  const instance = runtime.instance;

  // 武装：未武装前注入前后扫描结果逐字段一致（G2）
  if (!runtime.armed && matchesArm(instance.params.arm, prev)) {
    runtime.armed = true;
    runtime.instance.armAtScan = prev.scanCount + 1;
  }

  if (instance.category !== 'sensor-jitter') {
    return { project: runtime.shadowProject ?? project, inputs: null, armed: runtime.armed };
  }

  const params = instance.params as JitterParams;
  const targetIndex = indexOfInput(params.address);

  // 维护「学生按住的物理态」：掉电扫描会把 values 写成 false，下一扫描需还原，否则抖动会变成永久断开
  for (let index = 0; index < INPUT_COUNT; index += 1) {
    if (index === runtime.lastDropIndex) continue;
    runtime.physicalInputs[index] = Boolean(prev.values[`X${index}`]);
  }
  runtime.lastDropIndex = -1;

  const inputs = runtime.physicalInputs.slice(0, INPUT_COUNT);
  const scanNo = prev.scanCount + 1;
  if (targetIndex >= 0 && runtime.armed && isJitterTick(scanNo, instance.armAtScan, params)) {
    inputs[targetIndex] = false;
    runtime.lastDropIndex = targetIndex;
    runtime.triggered += 1;
  }

  return { project: runtime.shadowProject ?? project, inputs, armed: runtime.armed };
}

function emptySnapshot(seq: number): ScanSnapshot {
  return {
    seq,
    at: new Date().toISOString(),
    inputs: {},
    outputs: {},
    timers: [],
    activeRungIds: [],
  };
}

function toSnapshot(result: ScanResult): ScanSnapshot {
  const snapshot = emptySnapshot(result.scanCount);
  for (let index = 0; index < INPUT_COUNT; index += 1) {
    snapshot.inputs[`X${index}`] = Boolean(result.io.inputs[index]);
  }
  for (let index = 0; index < OUTPUT_COUNT; index += 1) {
    snapshot.outputs[`Y${index}`] = Boolean(result.io.outputs[index]);
  }
  snapshot.timers = result.timers.map((timer) => ({
    address: timer.address,
    elapsedMs: timer.elapsedMs,
    presetMs: timer.presetMs,
  }));
  snapshot.activeRungIds = result.activeRungId ? [result.activeRungId] : [];
  return snapshot;
}

/** 快照采样：首帧必留 + 每 25 个扫描补一帧，总量 ≤ 12（不存逐元件得电，体积可控） */
function recordSnapshot(runtime: FaultRuntime, result: ScanResult): void {
  if (runtime.snapshots.length === 0) {
    runtime.snapshots.push(toSnapshot(result));
    return;
  }
  if (runtime.snapshots.length >= 12) {
    if (result.scanCount % 25 !== 0) return;
    runtime.snapshots.splice(1, 1);
  } else if (result.scanCount % 25 !== 0) {
    return;
  }
  runtime.snapshots.push(toSnapshot(result));
}

function recordDigest(runtime: FaultRuntime, prev: SimState, result: ScanResult): void {
  result.changed.forEach((address) => {
    const from = prev.values[address];
    const to = result.values[address];
    if (from === undefined || Object.is(from, to)) return;
    runtime.digest.push({ address, from, to, scanCount: result.scanCount });
  });
  if (runtime.digest.length > DIGEST_LIMIT) {
    runtime.digest.splice(0, runtime.digest.length - DIGEST_LIMIT);
  }
}

export function afterScan(prev: SimState, result: ScanResult, runtime: FaultRuntime | null): ScanResult {
  if (!runtime) return result;

  const instance = runtime.instance;
  let next = result;

  // 定时器被意外复位：扫描阶段③之后把当前值清零（等效于使能路径上被误加复位指令）
  if (instance.category === 'timer-reset' && runtime.armed) {
    const params = instance.params as TimerResetParams;
    const timer = next.timers.find((item) => item.address === params.timerAddress);
    if (timer && timer.presetMs > 0 && timer.elapsedMs > 0) {
      const threshold = Math.round((timer.presetMs * params.resetWhenElapsedPct) / 100);
      const canReset =
        runtime.lastResetScan === null || next.scanCount - runtime.lastResetScan >= params.periodScans;
      if (timer.elapsedMs >= threshold && canReset) {
        const timers = next.timers.map((item) =>
          item.address === params.timerAddress
            ? { ...item, elapsedMs: 0, remainMs: item.presetMs, done: false, timing: false }
            : item,
        );
        const values = { ...next.values, [params.timerAddress]: 0 };
        const changed = next.changed.includes(params.timerAddress)
          ? next.changed
          : [...next.changed, params.timerAddress];
        next = {
          ...next,
          timers,
          values,
          changed,
          plant: derivePlant(prev.plant.scene, next.io, timers, prev.plant),
        };
        runtime.lastResetScan = next.scanCount;
        runtime.triggered += 1;
      }
    }
  }

  recordDigest(runtime, prev, next);
  recordSnapshot(runtime, next);
  return next;
}
