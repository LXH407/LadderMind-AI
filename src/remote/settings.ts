/**
 * 远程设置持久化：中继地址与最近会话（design §4.10 的 settings / session key）。
 * 只读写自己负责的字段，避免覆盖其他模块写入的 settings。
 */
import type { BrokerPresetId, RemoteBrokerConfig, RemotePermission } from '../types';
import { STORAGE_KEYS } from '../store/persistence';
import { readJson, writeJson } from '../utils/storage';
import { DEFAULT_BROKER_URL, isValidBrokerUrl } from './transportRegistry';

interface StoredSettings {
  remote?: {
    brokerUrl?: string;
    brokerPreset?: BrokerPresetId;
  };
  [key: string]: unknown;
}

interface StoredSession {
  v?: number;
  code?: string | null;
  permission?: RemotePermission;
  controlGranted?: boolean;
  at?: string;
}

/** 读取中继配置（不合法时回退默认 EMQX 公共 broker） */
export function loadRemoteSettings(): RemoteBrokerConfig {
  const raw = readJson<StoredSettings>(STORAGE_KEYS.settings);
  const url = raw?.remote?.brokerUrl;
  const preset = raw?.remote?.brokerPreset;
  if (typeof url === 'string' && isValidBrokerUrl(url)) {
    return { url, preset: preset ?? 'custom' };
  }
  return { url: DEFAULT_BROKER_URL, preset: 'emqx' };
}

/** 保存中继配置（合并写入，保留 settings 的其他字段） */
export function saveRemoteSettings(config: RemoteBrokerConfig): boolean {
  const raw = readJson<StoredSettings>(STORAGE_KEYS.settings) ?? {};
  const next: StoredSettings = {
    ...raw,
    remote: { brokerUrl: config.url, brokerPreset: config.preset },
  };
  return writeJson(STORAGE_KEYS.settings, next);
}

/** 读取上次会话（仅本机，用于审计展示，不用于恢复连接） */
export function loadLastSession(): { code: string | null; permission: RemotePermission; controlGranted: boolean } {
  const raw = readJson<StoredSession>(STORAGE_KEYS.session);
  return {
    code: typeof raw?.code === 'string' ? raw.code : null,
    permission: raw?.permission === 'control' ? 'control' : 'readonly',
    controlGranted: Boolean(raw?.controlGranted),
  };
}

/** 保存会话摘要 */
export function saveLastSession(input: {
  code: string | null;
  permission: RemotePermission;
  controlGranted: boolean;
}): void {
  const payload: StoredSession = {
    v: 1,
    code: input.code,
    permission: input.permission,
    controlGranted: input.controlGranted,
    at: new Date().toISOString(),
  };
  writeJson(STORAGE_KEYS.session, payload);
}
