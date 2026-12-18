/**
 * 故障类型注册表：新增类型 = 写一个 FaultSpec + 这里 register 一行。
 * 注入主流程、教练流程、评分公式都不需要改动。
 */
import type { FaultCategory, FaultSpec } from '../types/faults';
import { coilTamperSpec } from './specs/coilTamper';
import { interlockShortSpec } from './specs/interlockShort';
import { sensorJitterSpec } from './specs/sensorJitter';
import { timerResetSpec } from './specs/timerReset';

const specs = new Map<FaultCategory, FaultSpec>();

/** 注册（id 重复时后者覆盖，便于回归时替换实现） */
export function registerFaultSpec(spec: FaultSpec): void {
  if (spec.staticRevealable !== false) {
    console.warn(`[faults] 故障 ${spec.id} 可能被静态检查发现，已拒绝注册`);
    return;
  }
  if (specs.has(spec.id)) {
    console.warn(`[faults] 故障类型 id 重复，后者覆盖前者：${spec.id}`);
  }
  specs.set(spec.id, spec as FaultSpec);
}

/** 基线四类（注册顺序即抽题遍历顺序） */
export const BASELINE_FAULTS: FaultSpec[] = [
  sensorJitterSpec as FaultSpec,
  timerResetSpec as FaultSpec,
  interlockShortSpec as FaultSpec,
  coilTamperSpec as FaultSpec,
];

BASELINE_FAULTS.forEach(registerFaultSpec);

export function listFaultSpecs(): FaultSpec[] {
  return Array.from(specs.values());
}

export function getFaultSpec(category: FaultCategory): FaultSpec | undefined {
  return specs.get(category);
}

export function hasFaultSpec(category: string): category is FaultCategory {
  return specs.has(category as FaultCategory);
}
