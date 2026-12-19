/**
 * 适配器注册入口：**新增一种 PLC 协议只改这里**（docs/design.md §11.5 / §12 第 5 项）。
 *
 * 最小步骤：
 * 1. 新建 `src/adapters/xxxAdapter.ts`，实现 6 个方法的 `PLCAdapter`；
 * 2. 在本文件写一个 `AdapterFactory`（id / label / capabilities / create / isSupported）；
 * 3. 调一次 `registerAdapter(factory)`；
 * 4. 在 `types/adapter.ts` 的 `AdapterId` 联合类型里加上新 id；
 * 5. 设置页无需改动：模式列表由 `listAdapters()` 驱动。
 */
import type { AdapterCapabilities, AdapterFactory } from '../types';
import { createMockAdapter } from './mockAdapter';
import { ModbusGatewayAdapter } from './modbusGatewayAdapter';
import { getMockPorts, registerAdapter } from './registry';
import { WebSerialAdapter, isWebSerialSupported, WEB_SERIAL_UNSUPPORTED } from './webSerialAdapter';

export const MOCK_CAPABILITIES: AdapterCapabilities = {
  readInputs: true,
  writeOutputs: true,
  scanCounter: true,
  requiresUserGesture: false,
};

const SERIAL_CAPABILITIES: AdapterCapabilities = {
  readInputs: true,
  writeOutputs: true,
  scanCounter: false,
  requiresUserGesture: true,
};

const GATEWAY_CAPABILITIES: AdapterCapabilities = {
  readInputs: true,
  writeOutputs: true,
  scanCounter: true,
  requiresUserGesture: false,
};

/** 默认适配器：模拟 PLC */
export const mockFactory: AdapterFactory = {
  id: 'mock',
  label: '模拟 PLC',
  capabilities: MOCK_CAPABILITIES,
  create: () => createMockAdapter(getMockPorts()),
  isSupported: () => true,
};

/** Web Serial：真实串口可达性验证（不做协议解析） */
export const webSerialFactory: AdapterFactory = {
  id: 'webserial',
  label: 'Web Serial（未连接）',
  capabilities: SERIAL_CAPABILITIES,
  create: () => new WebSerialAdapter(),
  isSupported: isWebSerialSupported,
  unsupportedReason: WEB_SERIAL_UNSUPPORTED,
};

/** 真实 PLC 网关（Modbus → HTTP/WebSocket，网关由部署者自备） */
export const modbusGatewayFactory: AdapterFactory = {
  id: 'modbus-gateway',
  label: '真实 PLC 网关（未连接）',
  capabilities: GATEWAY_CAPABILITIES,
  create: () => new ModbusGatewayAdapter(),
  isSupported: () => true,
};

registerAdapter(mockFactory);
registerAdapter(webSerialFactory);
registerAdapter(modbusGatewayFactory);

export {
  activateAdapter,
  describeAdapterError,
  forceFallbackToMock,
  getActiveAdapter,
  getActiveState,
  getAdapter,
  getLastAdapterConfig,
  getLastFallback,
  getMockPorts,
  listAdapters,
  setMockPorts,
  subscribeActiveAdapter,
  testAdapter,
} from './registry';
export type { AdapterTestResult, FallbackRecord } from './registry';
export { createMockAdapter } from './mockAdapter';
export type { MockPlcPorts } from './mockAdapter';
export {
  DEFAULT_GATEWAY_CONFIG,
  fromAdapterConfig,
  normalizeGatewayBase,
  normalizeGatewayConfig,
  toAdapterConfig,
  validateGatewayConfig,
} from './gatewayConfig';
export type { GatewayConfig, GatewayConfigErrors, GatewayField } from './gatewayConfig';
export {
  ModbusGatewayAdapter,
  classifyGatewayError,
  describeGatewayError,
  probeGateway,
  resolveWsUrl,
} from './modbusGatewayAdapter';
export type { GatewayProbeResult } from './modbusGatewayAdapter';
export {
  WEB_SERIAL_HINT,
  WEB_SERIAL_UNSUPPORTED,
  WebSerialAdapter,
  isWebSerialSupported,
  probeWebSerial,
} from './webSerialAdapter';
export type { WebSerialDiagnostics } from './webSerialAdapter';
export type {
  ActivateResult,
  AdapterCapabilities,
  AdapterConfig,
  AdapterFactory,
  AdapterId,
  AdapterState,
  PLCAdapter,
  PLCConnectionState,
} from '../types';
