/**
 * Mock PLC 适配器（阶段 2 默认）：作为「模拟 PLC」的 I/O 端点。
 *
 * 与本地扫描引擎共享同一份内存映像，使整条链路（读输入 → 逻辑 → 写输出）
 * 与真实模式走完全相同的调用路径。适配器本身不启动定时器、不产生扫描，
 * 扫描节奏由 useSimLoop 控制（见 docs/design.md §11.2 / §7.6）。
 */
import type { AdapterConfig, AdapterId, AdapterState, PLCAdapter } from '../types';
import { nowIso } from '../utils/time';

/** 由 app 层注入的 I/O 端点，避免 adapters 反向依赖 store */
export interface MockPlcPorts {
  /** 读取本地 X 面板状态（长度 18） */
  readPads(): boolean[];
  /** 读取强制表（地址 → 强制值） */
  readForces(): Record<string, boolean>;
  /** 写输出映像（模拟层仅记录；真实适配器会下发到硬件） */
  writeOutputs(outputs: boolean[]): void;
}

const MOCK_CAPABILITIES = {
  readInputs: true,
  writeOutputs: true,
  scanCounter: true,
  requiresUserGesture: false,
} as const;

const EMPTY_PORTS: MockPlcPorts = {
  readPads: () => new Array<boolean>(18).fill(false),
  readForces: () => ({}),
  writeOutputs: () => undefined,
};

export class MockPLCAdapter implements PLCAdapter {
  readonly id: AdapterId = 'mock';
  readonly capabilities = MOCK_CAPABILITIES;

  private state: AdapterState = {
    id: 'mock',
    status: 'disconnected',
    modeLabel: '模拟 PLC',
    capabilities: MOCK_CAPABILITIES,
  };

  private listeners = new Set<(state: AdapterState) => void>();
  private ports: MockPlcPorts;

  constructor(ports: MockPlcPorts = EMPTY_PORTS) {
    this.ports = ports;
  }

  private emit(next: Partial<AdapterState>): AdapterState {
    this.state = { ...this.state, ...next };
    this.listeners.forEach((listener) => listener(this.state));
    return this.state;
  }

  async connect(_config?: AdapterConfig): Promise<AdapterState> {
    this.emit({ status: 'connecting', message: '正在启动模拟 PLC…' });
    // 模拟 120ms 连接耗时，让顶栏状态迁移可见
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 120);
    });
    return this.emit({ status: 'connected', modeLabel: '模拟 PLC', message: undefined, connectedAt: nowIso() });
  }

  async disconnect(): Promise<void> {
    this.emit({ status: 'disconnected', message: undefined });
  }

  async readInputs(): Promise<{ inputs: boolean[]; at: string }> {
    const pads = this.ports.readPads();
    const forces = this.ports.readForces();
    const inputs = new Array<boolean>(18).fill(false);
    for (let i = 0; i < inputs.length; i += 1) {
      const address = `X${i}`;
      inputs[i] = Object.prototype.hasOwnProperty.call(forces, address) ? Boolean(forces[address]) : Boolean(pads[i]);
    }
    return { inputs, at: nowIso() };
  }

  async writeOutputs(outputs: boolean[]): Promise<void> {
    const normalized = new Array<boolean>(18).fill(false);
    for (let i = 0; i < normalized.length; i += 1) normalized[i] = Boolean(outputs[i]);
    this.ports.writeOutputs(normalized);
  }

  getStatus(): AdapterState {
    return this.state;
  }

  /** 记录「由某个适配器回退而来」的原因，供顶栏悬浮展示 */
  noteFallback(reason: string): AdapterState {
    return this.emit({ message: reason });
  }

  /**
   * 阶段 5：真实适配器连接失败后由注册表调用。
   * 状态迁移到 `fallback`（仍可正常读输入 / 写输出，仿真不受影响），
   * 并把「从哪来、为什么」写入状态，供设置页与顶栏展示。
   */
  markFallback(from: AdapterId, reason: string): AdapterState {
    return this.emit({
      status: 'fallback',
      modeLabel: '模拟 PLC',
      message: reason,
      fallbackFrom: from,
      fallbackReason: reason,
      lastError: reason,
    });
  }

  onStateChange(handler: (state: AdapterState) => void): () => void {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }
}

export function createMockAdapter(ports?: MockPlcPorts): MockPLCAdapter {
  return new MockPLCAdapter(ports);
}
