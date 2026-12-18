/**
 * 真实 PLC 网关配置：默认值、归一化与校验（docs/design.md §11.4 字段表）。
 *
 * 这里是「配置」的唯一真相：适配器与设置页共用同一套默认值与校验规则，
 * 避免 UI 放行、适配器又拒绝的两套逻辑。
 */
import type { AdapterConfig } from '../types';

export interface GatewayConfig {
  gatewayUrl: string;
  protocol: 'http' | 'ws';
  wsPath: string;
  unitId: number;
  pollIntervalMs: number;
  timeoutMs: number;
  xBase: number;
  yBase: number;
  token: string;
  readOutputs: boolean;
}

export const DEFAULT_GATEWAY_CONFIG: GatewayConfig = {
  gatewayUrl: 'http://127.0.0.1:8080',
  protocol: 'http',
  wsPath: '/ws',
  unitId: 1,
  pollIntervalMs: 100,
  timeoutMs: 800,
  xBase: 0,
  yBase: 100,
  token: '',
  readOutputs: true,
};

export type GatewayField = keyof GatewayConfig;
export type GatewayConfigErrors = Partial<Record<GatewayField, string>>;

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

/** 把任意来源（localStorage / 表单 / AdapterConfig）归一化为合法结构 */
export function normalizeGatewayConfig(raw?: Partial<GatewayConfig> | null): GatewayConfig {
  const source = raw ?? {};
  const gatewayUrl =
    typeof source.gatewayUrl === 'string' && source.gatewayUrl.trim()
      ? source.gatewayUrl.trim()
      : DEFAULT_GATEWAY_CONFIG.gatewayUrl;
  const wsPath = typeof source.wsPath === 'string' && source.wsPath.trim() ? source.wsPath.trim() : DEFAULT_GATEWAY_CONFIG.wsPath;
  return {
    gatewayUrl,
    protocol: source.protocol === 'ws' ? 'ws' : 'http',
    wsPath: wsPath.startsWith('/') ? wsPath : `/${wsPath}`,
    unitId: clampInt(source.unitId, DEFAULT_GATEWAY_CONFIG.unitId, 1, 247),
    pollIntervalMs: clampInt(source.pollIntervalMs, DEFAULT_GATEWAY_CONFIG.pollIntervalMs, 50, 1000),
    timeoutMs: clampInt(source.timeoutMs, DEFAULT_GATEWAY_CONFIG.timeoutMs, 100, 5000),
    xBase: clampInt(source.xBase, DEFAULT_GATEWAY_CONFIG.xBase, 0, 65535),
    yBase: clampInt(source.yBase, DEFAULT_GATEWAY_CONFIG.yBase, 0, 65535),
    token: typeof source.token === 'string' ? source.token : '',
    readOutputs: source.readOutputs !== false,
  };
}

const GATEWAY_URL_RE = /^(https?|wss?):\/\/[^\s]+$/i;

/** 表单校验：返回中文错误（键为字段名），空对象表示通过 */
export function validateGatewayConfig(config: GatewayConfig): GatewayConfigErrors {
  const errors: GatewayConfigErrors = {};
  if (!GATEWAY_URL_RE.test(config.gatewayUrl)) {
    errors.gatewayUrl = '网关地址必须以 http:// https:// ws:// wss:// 开头';
  } else {
    try {
      const url = new URL(config.gatewayUrl);
      if (!url.hostname) errors.gatewayUrl = '网关地址缺少主机名';
    } catch {
      errors.gatewayUrl = '网关地址不是合法 URL';
    }
  }
  if (!config.wsPath.startsWith('/')) errors.wsPath = 'WS 路径必须以 / 开头';
  if (config.unitId < 1 || config.unitId > 247) errors.unitId = '站号必须在 1~247 之间';
  if (config.pollIntervalMs < 50 || config.pollIntervalMs > 1000) errors.pollIntervalMs = '轮询周期必须在 50~1000ms 之间';
  if (config.timeoutMs < 100 || config.timeoutMs > 5000) errors.timeoutMs = '超时必须在 100~5000ms 之间';
  if (config.xBase < 0 || config.xBase > 65535) errors.xBase = 'X 起始线圈必须在 0~65535 之间';
  if (config.yBase < 0 || config.yBase > 65535) errors.yBase = 'Y 起始线圈必须在 0~65535 之间';
  return errors;
}

/** 去掉末尾斜杠，便于拼接 /api/xxx */
export function normalizeGatewayBase(gatewayUrl: string): string {
  return gatewayUrl.replace(/\/+$/, '');
}

/** 把网关配置转成 AdapterConfig（适配器与测试入口共用） */
export function toAdapterConfig(config: GatewayConfig): AdapterConfig {
  return {
    gatewayUrl: normalizeGatewayBase(config.gatewayUrl),
    protocol: config.protocol,
    wsPath: config.wsPath,
    unitId: config.unitId,
    pollIntervalMs: config.pollIntervalMs,
    timeoutMs: config.timeoutMs,
    xBase: config.xBase,
    yBase: config.yBase,
    token: config.token,
    readOutputs: config.readOutputs,
  };
}

/** 从 AdapterConfig 反推表单字段（用于读回持久化配置） */
export function fromAdapterConfig(config?: AdapterConfig | null): GatewayConfig {
  if (!config) return { ...DEFAULT_GATEWAY_CONFIG };
  return normalizeGatewayConfig({
    gatewayUrl: config.gatewayUrl,
    protocol: config.protocol,
    wsPath: config.wsPath,
    unitId: config.unitId,
    pollIntervalMs: config.pollIntervalMs,
    timeoutMs: config.timeoutMs,
    xBase: config.xBase,
    yBase: config.yBase,
    token: config.token,
    readOutputs: config.readOutputs,
  });
}
