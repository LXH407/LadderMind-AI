/**
 * 未实现适配器占位（Web Serial / Modbus 网关，阶段 5 接入）。
 * 只保证「选项存在、未连接状态正确、连接失败能回退」，不做协议解析。
 */
import type { AdapterConfig, AdapterId, AdapterState, PLCAdapter } from '../types';

export class PlaceholderAdapter implements PLCAdapter {
  readonly id: AdapterId;
  readonly capabilities = {
    readInputs: false,
    writeOutputs: false,
    scanCounter: false,
    requiresUserGesture: true,
  };

  private state: AdapterState;

  constructor(id: AdapterId, label: string) {
    this.id = id;
    this.state = {
      id,
      status: 'disconnected',
      modeLabel: label,
      capabilities: this.capabilities,
      message: '阶段 5 接入，当前仅占位',
    };
  }

  async connect(_config?: AdapterConfig): Promise<AdapterState> {
    throw new Error(`${this.state.modeLabel.replace('（未连接）', '')}：阶段 5 接入，当前版本仅支持模拟 PLC`);
  }

  async disconnect(): Promise<void> {
    this.state = { ...this.state, status: 'disconnected' };
  }

  async readInputs(): Promise<{ inputs: boolean[]; at: string }> {
    return { inputs: new Array<boolean>(18).fill(false), at: new Date().toISOString() };
  }

  async writeOutputs(_outputs: boolean[]): Promise<void> {
    // 占位：不实现协议
  }

  getStatus(): AdapterState {
    return this.state;
  }

  onStateChange(_handler: (state: AdapterState) => void): () => void {
    return () => undefined;
  }
}
