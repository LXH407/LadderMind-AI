/**
 * 操作审计日志 store（design §2.6.2 / §4.10）。
 * - OperationLog 上限 200 条、EmergencyStopRecord 上限 20 条，只追加不修改；
 * - 持久化到 localStorage `laddermind:logs:v1`，追加即写（500ms 节流）；
 * - 急停为双记录：EmergencyStopRecord + ESTOP / RELEASE_ESTOP 两条 OperationLog。
 */
import type { EmergencyStopRecord, OperationLog } from '../types';
import { createId } from '../utils/id';
import { readJson, writeJson } from '../utils/storage';
import { nowIso } from '../utils/time';
import { createStore } from './createStore';
import { STORAGE_KEYS } from './persistence';

export const MAX_LOGS = 200;
export const MAX_ESTOPS = 20;

export interface LogState {
  logs: OperationLog[];
  estops: EmergencyStopRecord[];
}

export type LogAction =
  | { type: 'log/append'; entry: OperationLog }
  | { type: 'log/merge'; entries: OperationLog[] }
  | { type: 'log/estop'; record: EmergencyStopRecord }
  | { type: 'log/releaseEstop'; id: string; releasedBy: 'local' | 'remote'; at: string }
  | { type: 'log/clear' };

interface PersistedLogs {
  v: 1;
  logs: OperationLog[];
  estops: EmergencyStopRecord[];
}

/** 读取本地日志，结构不合法时用空数组重建（不阻塞启动） */
function loadPersisted(): LogState {
  const raw = readJson<Partial<PersistedLogs>>(STORAGE_KEYS.logs);
  if (!raw || typeof raw !== 'object') return { logs: [], estops: [] };
  const logs = Array.isArray(raw.logs) ? raw.logs.filter(isLog) : [];
  const estops = Array.isArray(raw.estops) ? raw.estops.filter(isEstop) : [];
  return {
    logs: logs.slice(-MAX_LOGS),
    estops: estops.slice(-MAX_ESTOPS),
  };
}

function isLog(value: unknown): value is OperationLog {
  if (!value || typeof value !== 'object') return false;
  const entry = value as OperationLog;
  return typeof entry.id === 'string' && typeof entry.at === 'string' && typeof entry.action === 'string';
}

function isEstop(value: unknown): value is EmergencyStopRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as EmergencyStopRecord;
  return typeof record.id === 'string' && typeof record.at === 'string' && Boolean(record.snapshot);
}

export const initialLogState: LogState = loadPersisted();

export function logReducer(state: LogState, action: LogAction): LogState {
  switch (action.type) {
    case 'log/append': {
      const logs = [...state.logs, action.entry];
      return { ...state, logs: logs.slice(-MAX_LOGS) };
    }
    case 'log/merge': {
      const known = new Set(state.logs.map((entry) => entry.id));
      const incoming = action.entries.filter((entry) => !known.has(entry.id));
      if (incoming.length === 0) return state;
      const logs = [...state.logs, ...incoming].sort((a, b) => a.at.localeCompare(b.at));
      return { ...state, logs: logs.slice(-MAX_LOGS) };
    }
    case 'log/estop': {
      const estops = [...state.estops, action.record];
      return { ...state, estops: estops.slice(-MAX_ESTOPS) };
    }
    case 'log/releaseEstop': {
      let changed = false;
      const estops = state.estops.map((record) => {
        if (record.id !== action.id) return record;
        changed = true;
        return { ...record, releasedAt: action.at, releasedBy: action.releasedBy };
      });
      return changed ? { ...state, estops } : state;
    }
    case 'log/clear':
      return { logs: [], estops: [] };
    default:
      return state;
  }
}

export const logStore = createStore<LogState, LogAction>('log', logReducer, initialLogState);

/** 日志落盘：追加即写（500ms 节流，避免高频指令写满配额） */
let persistTimer: number | undefined;

function schedulePersist(): void {
  if (typeof window === 'undefined') return;
  window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    const { logs, estops } = logStore.getState();
    const payload: PersistedLogs = { v: 1, logs, estops };
    writeJson(STORAGE_KEYS.logs, payload);
  }, 500);
}

logStore.subscribe(schedulePersist);

/** 统一入口：追加一条 OperationLog */
export function appendLog(
  actor: OperationLog['actor'],
  action: string,
  detail: string,
  meta: Partial<Omit<OperationLog, 'id' | 'at' | 'actor' | 'action' | 'detail'>> = {},
): OperationLog {
  const entry: OperationLog = {
    id: createId('log'),
    at: nowIso(),
    actor,
    action,
    detail,
    result: 'success',
    ...meta,
  };
  logStore.dispatch({ type: 'log/append', entry });
  return entry;
}

/** 合并远端日志（手机端与电脑端互看连接日志） */
export function mergeLogs(entries: OperationLog[]): void {
  if (!Array.isArray(entries) || entries.length === 0) return;
  logStore.dispatch({ type: 'log/merge', entries: entries.filter(isLog) });
}

/** 写入急停记录（并追加 ESTOP 日志） */
export function recordEmergencyStop(input: {
  source: 'local' | 'remote';
  reason: string;
  commandId?: string;
  pairingCode?: string;
  deviceLabel?: string;
  scanCount: number;
  activeOutputs: string[];
  activeRungIds: string[];
}): EmergencyStopRecord {
  const record: EmergencyStopRecord = {
    id: createId('estop'),
    at: nowIso(),
    source: input.source,
    commandId: input.commandId,
    pairingCode: input.pairingCode,
    deviceLabel: input.deviceLabel,
    snapshot: {
      scanCount: input.scanCount,
      activeOutputs: input.activeOutputs,
      activeRungIds: input.activeRungIds,
    },
    releasedAt: null,
    releasedBy: null,
    reason: input.reason,
  };
  logStore.dispatch({ type: 'log/estop', record });
  appendLog(input.source === 'remote' ? 'remote' : 'local', 'ESTOP', input.reason, {
    commandId: input.commandId,
    deviceLabel: input.deviceLabel,
    after: input.activeOutputs.join(',') || '无输出得电',
    result: 'success',
  });
  return record;
}

/** 解除急停：补 RELEASE_ESTOP 日志与释放人 */
export function releaseEmergencyStop(id: string, releasedBy: 'local' | 'remote'): void {
  const at = nowIso();
  logStore.dispatch({ type: 'log/releaseEstop', id, releasedBy, at });
  appendLog(releasedBy === 'remote' ? 'remote' : 'local', 'RELEASE_ESTOP', '解除急停锁存，输出保持安全状态', {
    result: 'success',
  });
}

/** 最近一条急停记录 */
export function latestEstop(state: LogState): EmergencyStopRecord | undefined {
  return state.estops[state.estops.length - 1];
}
