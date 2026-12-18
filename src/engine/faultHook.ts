/**
 * 引擎侧唯一的注入挂点（阶段 6 只允许新增这一个文件）。
 * 调用点在 engine/index.ts 的 stepSimState —— 也即 scanOnce 的唯一调用点。
 *
 * 兜底（R1）：钩子内部任何异常都不会影响扫描继续跑，
 * 捕获后清空运行态并让引擎回退到设计态项目。
 */
import type { LadderProject, ScanResult, SimState } from '../types';
import type { PreScanResult } from '../faults/stepWithFault';
import { afterScan, beforeScan } from '../faults/stepWithFault';
import { clearFaultRuntime, getFaultRuntime } from '../faults/runtime';

export function hookBeforeScan(project: LadderProject, prev: SimState): PreScanResult {
  const runtime = getFaultRuntime();
  if (!runtime) return { project, inputs: null, armed: false };
  try {
    return beforeScan(project, prev, runtime);
  } catch (error) {
    console.warn('[faults] 注入钩子异常，已回退到无故障运行', error);
    clearFaultRuntime();
    return { project, inputs: null, armed: false };
  }
}

export function hookAfterScan(prev: SimState, result: ScanResult): ScanResult {
  const runtime = getFaultRuntime();
  if (!runtime) return result;
  try {
    return afterScan(prev, result, runtime);
  } catch (error) {
    console.warn('[faults] 注入钩子异常，已回退到无故障运行', error);
    clearFaultRuntime();
    return result;
  }
}
