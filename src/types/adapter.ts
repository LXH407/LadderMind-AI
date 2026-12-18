/**
 * PLC 适配器类型（§11 锁定接口）。
 * 适配器只负责 I/O 端点：读输入映像 / 写输出映像，不解释梯形图、不产生扫描。
 */

export type AdapterId = 'mock' | 'webserial' | 'modbus-gateway';

export type PLCConnectionState = 'disconnected' | 'connecting' | 'connected' | 'error';

/** 适配器能力声明：UI 据此决定按钮可用性与提示 */
export interface AdapterCapabilities {
  readInputs: boolean;
  writeOutputs: boolean;
  scanCounter: boolean;
  requiresUserGesture: boolean;
}

/** 适配器状态（自描述，顶栏直接使用 modeLabel，不写 id 分支） */
export interface AdapterState {
  id: AdapterId;
  status: PLCConnectionState;
  /** 顶栏展示名：「模拟 PLC」/「真实 PLC 网关（未连接）」/「Web Serial（不支持）」 */
  modeLabel: string;
  capabilities: AdapterCapabilities;
  /** 回退原因 / 错误详情（悬浮展示） */
  message?: string;
  connectedAt?: string;
}

/** 连接配置（真实网关 / 串口用，模拟适配器忽略） */
export interface AdapterConfig {
  gatewayUrl?: string;
  protocol?: 'http' | 'ws';
  unitId?: number;
  pollIntervalMs?: number;
  timeoutMs?: number;
  serialFilters?: Array<{ usbVendorId?: number; usbProductId?: number }>;
}

/** §11.1 PLCAdapter 接口（6 个方法） */
export interface PLCAdapter {
  readonly id: AdapterId;
  readonly capabilities: AdapterCapabilities;
  connect(config?: AdapterConfig): Promise<AdapterState>;
  disconnect(): Promise<void>;
  readInputs(): Promise<{ inputs: boolean[]; at: string }>;
  writeOutputs(outputs: boolean[]): Promise<void>;
  getStatus(): AdapterState;
  onStateChange(handler: (state: AdapterState) => void): () => void;
}

/** 适配器工厂：注册表条目 */
export interface AdapterFactory {
  id: AdapterId;
  label: string;
  capabilities: AdapterCapabilities;
  create(): PLCAdapter;
  isSupported(): boolean;
  unsupportedReason?: string;
}

/** 激活结果：失败时 fallback 描述回退原因 */
export interface ActivateResult {
  adapter: PLCAdapter;
  fallback?: { from: AdapterId; reason: string };
}
