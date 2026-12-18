/**
 * 远程传输通道注册表 + 中继预设 + 通道选择算法（design §10.2 / §10.3）。
 */
import type { RemoteTransportKind } from '../types';

export type TransportAvailability = 'available' | 'planned' | 'unsupported';

export interface RemoteTransportDescriptor {
  id: string;
  label: string;
  availability: TransportAvailability;
  description: string;
}

/** 默认中继：EMQX 公共 broker（design §10.3 锁定的默认值） */
export const DEFAULT_BROKER_URL =
  (import.meta.env.VITE_MQTT_BROKER_URL as string | undefined) ?? 'wss://broker.emqx.io:8084/mqtt';

export interface BrokerPreset {
  id: 'emqx' | 'hivemq' | 'self-hosted' | 'custom';
  label: string;
  url: string;
  hint: string;
}

/** 设置页可选的中继地址（design §10.3） */
export const BROKER_PRESETS: BrokerPreset[] = [
  {
    id: 'emqx',
    label: 'EMQX 公共（默认）',
    url: 'wss://broker.emqx.io:8084/mqtt',
    hint: '公共测试服务器，无鉴权，仅用于演示',
  },
  {
    id: 'hivemq',
    label: 'HiveMQ 公共',
    url: 'wss://broker.hivemq.com:8884/mqtt',
    hint: '备用公共服务器',
  },
  {
    id: 'self-hosted',
    label: '自有服务器中继',
    url: 'wss://your-domain.example/mqtt',
    hint: '请替换为部署者自己的 wss 地址（示例占位）',
  },
  {
    id: 'custom',
    label: '自定义 wss',
    url: '',
    hint: '必须使用 wss://（加密），请勿在公网明文传输',
  },
];

/** wss / ws 地址合法性校验 */
export function isValidBrokerUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'wss:' || url.protocol === 'ws:';
  } catch {
    return false;
  }
}

const transports = new Map<string, RemoteTransportDescriptor>();

registerTransport({
  id: 'mqtt',
  label: 'MQTT over WebSocket',
  availability: 'available',
  description: '主通道：电脑端与手机端通过 wss 中继同步项目摘要、变量与指令。',
});

registerTransport({
  id: 'broadcast',
  label: 'BroadcastChannel（本地）',
  availability: 'available',
  description: '同一浏览器多标签页降级通道，消息格式与 MQTT 完全一致。',
});

registerTransport({
  id: 'local-demo',
  label: '本地演示回环',
  availability: 'available',
  description: '无网络且无对端时的本地快照，指令仅影响本机演示。',
});

export function registerTransport(descriptor: RemoteTransportDescriptor): void {
  transports.set(descriptor.id, descriptor);
}

export function listTransports(): RemoteTransportDescriptor[] {
  return Array.from(transports.values());
}

export function getTransport(id: string): RemoteTransportDescriptor | undefined {
  return transports.get(id);
}

/**
 * 通道选择顺序（design §10.2）：
 * 在线：mqtt(6s) → broadcast(0.8s) → local-demo
 * 离线：broadcast(0.8s) → local-demo
 */
export function resolveTransportPlan(options: { online: boolean }): RemoteTransportKind[] {
  return options.online ? ['mqtt', 'broadcast', 'local-demo'] : ['broadcast', 'local-demo'];
}
