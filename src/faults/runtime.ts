/**
 * 盲盒运行态单例：引擎钩子每帧读取，store / UI 永不直接持有它。
 * 只存在于内存，不落盘、不导出、不进 AI 上下文。
 */
import type { FaultInstance, FaultRuntime } from '../types/faults';
import type { LadderProject } from '../types/project';

let current: FaultRuntime | null = null;

export function getFaultRuntime(): FaultRuntime | null {
  return current;
}

export function setFaultRuntime(runtime: FaultRuntime | null): void {
  current = runtime;
}

export function clearFaultRuntime(): void {
  current = null;
}

/** 创建一份新的运行态（注入 / 恢复都走这里，保证字段完整） */
export function createRuntime(input: {
  instance: FaultInstance;
  shadowProject: LadderProject | null;
}): FaultRuntime {
  return {
    instance: input.instance,
    shadowProject: input.shadowProject,
    armed: false,
    triggered: 0,
    digest: [],
    snapshots: [],
    physicalInputs: new Array<boolean>(18).fill(false),
    lastDropIndex: -1,
    lastResetScan: null,
  };
}
