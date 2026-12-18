/**
 * 模拟 PLC 的 I/O 端点：由 store 层注入适配器，避免 adapters 反向依赖 store。
 */
import type { MockPlcPorts } from '../adapters';
import { simStore } from './simStore';

export const mockPlcPorts: MockPlcPorts = {
  readPads: () => {
    const { values } = simStore.getState();
    const pads = new Array<boolean>(18).fill(false);
    for (let i = 0; i < pads.length; i += 1) pads[i] = Boolean(values[`X${i}`]);
    return pads;
  },
  readForces: () => simStore.getState().forced,
  // 输出映像由引擎在扫描末写回 simStore，模拟层无需额外下发
  writeOutputs: () => undefined,
};
