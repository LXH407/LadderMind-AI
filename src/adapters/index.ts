/**
 * 适配器注册入口：新增适配器只改这里（docs/design.md §11.5）。
 */
import type { AdapterCapabilities, AdapterFactory } from '../types';
import { createMockAdapter } from './mockAdapter';
import { PlaceholderAdapter } from './placeholders';
import { getMockPorts, registerAdapter } from './registry';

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

/** Web Serial：阶段 5 接入，仅占位 */
export const webSerialFactory: AdapterFactory = {
  id: 'webserial',
  label: 'Web Serial（未连接）',
  capabilities: SERIAL_CAPABILITIES,
  create: () => new PlaceholderAdapter('webserial', 'Web Serial（未连接）'),
  isSupported: () => typeof navigator !== 'undefined' && 'serial' in navigator,
  unsupportedReason: '当前浏览器不支持 Web Serial，请使用 Chrome/Edge 桌面版',
};

/** 真实 PLC 网关：阶段 5 接入，仅占位 */
export const modbusGatewayFactory: AdapterFactory = {
  id: 'modbus-gateway',
  label: '真实 PLC 网关（未连接）',
  capabilities: GATEWAY_CAPABILITIES,
  create: () => new PlaceholderAdapter('modbus-gateway', '真实 PLC 网关（未连接）'),
  isSupported: () => true,
};

registerAdapter(mockFactory);
registerAdapter(webSerialFactory);
registerAdapter(modbusGatewayFactory);

export { activateAdapter, getActiveAdapter, getAdapter, getMockPorts, listAdapters, setMockPorts } from './registry';
export { createMockAdapter } from './mockAdapter';
export type { MockPlcPorts } from './mockAdapter';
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
