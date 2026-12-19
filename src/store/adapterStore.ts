/**
 * 适配器 store：设置页 / 顶栏 / 仿真之间的唯一接线点（docs/design.md §11.5 / §11.6）。
 *
 * 职责边界：
 * - 持有「用户选择的模式 + 当前适配器状态 + 配置 + 最近错误」；
 * - 通过注册表的 `activateAdapter` 切换，**从不改动 simStore 的运行状态**，
 *   因此切换适配器不会暂停 / 复位正在运行的仿真；
 * - 真实适配器连接失败（或运行期连续 I/O 失败）自动回退模拟 PLC，
 *   把失败原因同时写进状态、Toast 与最近错误列表。
 *
 * 本文件是阶段 5 新增；阶段 2 的 `store/actions.ts` 仍保留同名入口，内部委托到这里，
 * 后续联调只需把顶栏的模式标签/下拉接到 `adapterStore`。
 */
import { createStore } from './createStore';
import type { AdapterConfig, AdapterId, AdapterState, PlcMode } from '../types';
import {
  activateAdapter,
  forceFallbackToMock,
  MOCK_CAPABILITIES,
  normalizeGatewayConfig,
  probeGateway,
  probeWebSerial,
  setMockPorts,
  subscribeActiveAdapter,
  toAdapterConfig,
  getLastFallback,
  type AdapterTestResult,
  type FallbackRecord,
  type GatewayConfig,
} from '../adapters';
import { readJson, writeJson } from '../utils/storage';
import { createId } from '../utils/id';
import { nowIso } from '../utils/time';
import { mockPlcPorts } from './mockPorts';
import { STORAGE_KEYS } from './persistence';
import { simStore } from './simStore';
import { uiStore, type ToastTone } from './uiStore';

/** Web Serial 的表单配置（映射为 AdapterConfig.serialFilters） */
export interface SerialConfig {
  baudRate: number;
  vendorId?: number;
  productId?: number;
}

export const DEFAULT_SERIAL_CONFIG: SerialConfig = { baudRate: 9600 };

const MOCK_DISCONNECTED: AdapterState = {
  id: 'mock',
  status: 'disconnected',
  modeLabel: '模拟 PLC',
  capabilities: MOCK_CAPABILITIES,
};

const MAX_RECENT_ERRORS = 5;

export interface AdapterStoreState {
  /** 用户期望的模式（连接失败时会回落为 'mock'） */
  mode: AdapterId;
  /** 当前生效适配器状态（永远非 null，初始为 mock/disconnected） */
  state: AdapterState;
  gateway: GatewayConfig;
  serial: SerialConfig;
  /** 连接 / 测试进行中：用于禁用按钮，避免并发激活 */
  busy: boolean;
  lastError: string | null;
  /** 最近错误（新→旧，最多 5 条） */
  recentErrors: string[];
  lastFallback: FallbackRecord | null;
  testResult: AdapterTestResult | null;
  /** 危险操作二次确认弹窗 */
  confirmOpen: boolean;
  pendingMode: AdapterId | null;
  /** 设置页开关（不占用 uiStore，避免与顶栏改动冲突） */
  settingsOpen: boolean;
}

export type AdapterAction =
  | { type: 'adapter/setMode'; mode: AdapterId }
  | { type: 'adapter/setState'; state: AdapterState }
  | { type: 'adapter/setBusy'; busy: boolean }
  | { type: 'adapter/noteError'; message: string }
  | { type: 'adapter/setFallback'; fallback: FallbackRecord | null }
  | { type: 'adapter/setGateway'; patch: Partial<GatewayConfig> }
  | { type: 'adapter/setSerial'; patch: Partial<SerialConfig> }
  | { type: 'adapter/setTestResult'; result: AdapterTestResult | null }
  | { type: 'adapter/confirm'; open: boolean; pendingMode?: AdapterId | null }
  | { type: 'adapter/settings'; open: boolean };

export const initialAdapterState: AdapterStoreState = {
  mode: 'mock',
  state: MOCK_DISCONNECTED,
  gateway: normalizeGatewayConfig(),
  serial: { ...DEFAULT_SERIAL_CONFIG },
  busy: false,
  lastError: null,
  recentErrors: [],
  lastFallback: null,
  testResult: null,
  confirmOpen: false,
  pendingMode: null,
  settingsOpen: false,
};

function pushRecent(list: string[], message: string): string[] {
  const trimmed = message.trim();
  if (!trimmed) return list;
  return [trimmed, ...list.filter((item) => item !== trimmed)].slice(0, MAX_RECENT_ERRORS);
}

export function adapterReducer(state: AdapterStoreState, action: AdapterAction): AdapterStoreState {
  switch (action.type) {
    case 'adapter/setMode':
      return action.mode === state.mode ? state : { ...state, mode: action.mode };
    case 'adapter/setState':
      return { ...state, state: action.state };
    case 'adapter/setBusy':
      return action.busy === state.busy ? state : { ...state, busy: action.busy };
    case 'adapter/noteError':
      return {
        ...state,
        lastError: action.message,
        recentErrors: pushRecent(state.recentErrors, action.message),
      };
    case 'adapter/setFallback':
      return { ...state, lastFallback: action.fallback };
    case 'adapter/setGateway':
      return { ...state, gateway: normalizeGatewayConfig({ ...state.gateway, ...action.patch }) };
    case 'adapter/setSerial':
      return {
        ...state,
        serial: {
          ...state.serial,
          ...action.patch,
          baudRate:
            typeof action.patch.baudRate === 'number' && Number.isFinite(action.patch.baudRate)
              ? action.patch.baudRate
              : state.serial.baudRate,
        },
      };
    case 'adapter/setTestResult':
      return { ...state, testResult: action.result };
    case 'adapter/confirm':
      return {
        ...state,
        confirmOpen: action.open,
        pendingMode: action.open ? (action.pendingMode ?? state.pendingMode) : null,
      };
    case 'adapter/settings':
      return action.open === state.settingsOpen ? state : { ...state, settingsOpen: action.open };
    default:
      return state;
  }
}

export const adapterStore = createStore<AdapterStoreState, AdapterAction>(
  'adapter',
  adapterReducer,
  initialAdapterState,
);

/* ------------------------------ 持久化 ------------------------------ */

interface PersistedAdapterSettings {
  mode?: AdapterId;
  gateway?: Partial<GatewayConfig>;
  serial?: Partial<SerialConfig>;
}

function readPersisted(): PersistedAdapterSettings {
  const raw = readJson<{ adapter?: PersistedAdapterSettings }>(STORAGE_KEYS.settings);
  return raw?.adapter ?? {};
}

function persist(): void {
  const { gateway, serial } = adapterStore.getState();
  const raw = readJson<Record<string, unknown>>(STORAGE_KEYS.settings) ?? {};
  const next = {
    ...raw,
    adapter: { gateway, serial } satisfies PersistedAdapterSettings,
  };
  writeJson(STORAGE_KEYS.settings, next);
}

/* ------------------------------ 应用接线 ------------------------------ */

function pushToast(tone: ToastTone, message: string, durationMs?: number): void {
  const toast = { id: createId('toast'), tone, message };
  uiStore.dispatch({ type: 'ui/pushToast', toast });
  window.setTimeout(
    () => uiStore.dispatch({ type: 'ui/dismissToast', id: toast.id }),
    durationMs ?? (tone === 'warning' || tone === 'danger' ? 6000 : 2600),
  );
}

/** 顶栏 / 仿真区读取的兼容字段（阶段 2 的 simStore 契约保持不变） */
function syncLegacyState(state: AdapterState): void {
  const plcMode: PlcMode = state.id === 'mock' ? 'mock' : 'gateway';
  simStore.dispatch({
    type: 'sim/setAdapter',
    label: state.modeLabel,
    status: state.status,
    plcMode,
  });
  uiStore.dispatch({ type: 'ui/setPlcMode', plcMode });
}

function configFor(mode: AdapterId): AdapterConfig | undefined {
  const { gateway, serial } = adapterStore.getState();
  if (mode === 'modbus-gateway') return toAdapterConfig(gateway);
  if (mode === 'webserial') {
    const filters =
      typeof serial.vendorId === 'number'
        ? [{ usbVendorId: serial.vendorId, usbProductId: serial.productId }]
        : undefined;
    return { baudRate: serial.baudRate, serialFilters: filters };
  }
  return undefined;
}

const MODE_LABELS: Record<AdapterId, string> = {
  mock: '模拟 PLC',
  webserial: 'Web Serial',
  'modbus-gateway': '真实 PLC 网关',
};

let initialized = false;
let fallingBack = false;

/** 自动回退：运行期连续 I/O 失败时由状态订阅触发 */
async function autoFallback(from: AdapterId, reason: string): Promise<void> {
  if (fallingBack) return;
  fallingBack = true;
  try {
    await forceFallbackToMock(from, reason);
    adapterStore.dispatch({ type: 'adapter/setMode', mode: 'mock' });
    // 运行期回退同样要留下结构化回退记录：顶栏「已回退」徽标与「重新连接」按钮都依赖它
    const record = getLastFallback();
    adapterStore.dispatch({
      type: 'adapter/setFallback',
      fallback: record ? { ...record, at: nowIso() } : { from, reason, at: nowIso() },
    });
    adapterStore.dispatch({ type: 'adapter/noteError', message: reason });
    pushToast(
      'warning',
      `${MODE_LABELS[from]}连接中断：${reason}。已回退到模拟 PLC，演示不受影响。`,
    );
  } finally {
    fallingBack = false;
  }
}

/** 应用启动时调用一次（幂等）：注入 I/O 端点、恢复配置、接入模拟 PLC */
export function initAdapterStore(): void {
  if (initialized) return;
  initialized = true;

  setMockPorts(mockPlcPorts);
  const persisted = readPersisted();
  adapterStore.dispatch({ type: 'adapter/setGateway', patch: persisted.gateway ?? {} });
  adapterStore.dispatch({ type: 'adapter/setSerial', patch: persisted.serial ?? {} });
  // 安全默认：无论上次选择什么，启动一律先连模拟 PLC；
  // 真实网关需要在设置页确认后再连（避免刷新即触发远程可控制状态）。
  adapterStore.dispatch({ type: 'adapter/setMode', mode: 'mock' });

  subscribeActiveAdapter((state) => {
    if (!state) return;
    adapterStore.dispatch({ type: 'adapter/setState', state });
    syncLegacyState(state);
    if (state.status === 'error' && state.id !== 'mock') {
      void autoFallback(state.id, state.lastError ?? state.message ?? '连接中断');
    }
  });

  void applyAdapterMode('mock', { silent: true });
}

/**
 * 真正执行切换。失败自动回退模拟 PLC。
 * @param silent 启动时静默，不弹 Toast
 */
async function applyAdapterMode(mode: AdapterId, options: { silent?: boolean } = {}): Promise<void> {
  adapterStore.dispatch({ type: 'adapter/setBusy', busy: true });
  adapterStore.dispatch({ type: 'adapter/setMode', mode });
  try {
    const result = await activateAdapter(mode, configFor(mode));
    const state = result.adapter.getStatus();
    adapterStore.dispatch({ type: 'adapter/setState', state });
    adapterStore.dispatch({
      type: 'adapter/setFallback',
      fallback: result.fallback ? { ...result.fallback, at: nowIso() } : null,
    });

    if (result.fallback) {
      adapterStore.dispatch({ type: 'adapter/setMode', mode: 'mock' });
      adapterStore.dispatch({ type: 'adapter/noteError', message: result.fallback.reason });
      if (!options.silent) {
        pushToast(
          'warning',
          `${MODE_LABELS[result.fallback.from]}连接失败：${result.fallback.reason}。已回退到模拟 PLC，演示不受影响。`,
        );
      }
      return;
    }

    if (!options.silent) {
      pushToast('success', `已切换适配器：${state.modeLabel}`);
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : '未知错误';
    adapterStore.dispatch({ type: 'adapter/noteError', message: reason });
    if (!options.silent) pushToast('danger', `适配器切换失败：${reason}`);
  } finally {
    adapterStore.dispatch({ type: 'adapter/setBusy', busy: false });
  }
}

/**
 * 用户切换模式入口。切换到真实 PLC 网关属于危险操作：
 * 先弹二次确认（提示「手机远程控制需要电脑端二次确认」），确认后才连接。
 */
export function requestAdapterMode(mode: AdapterId): void {
  const { mode: current, busy } = adapterStore.getState();
  if (busy) {
    pushToast('info', '正在连接，请稍候…');
    return;
  }
  if (mode === current && mode !== 'modbus-gateway') {
    void applyAdapterMode(mode);
    return;
  }
  if (mode === 'modbus-gateway') {
    adapterStore.dispatch({ type: 'adapter/confirm', open: true, pendingMode: mode });
    return;
  }
  void applyAdapterMode(mode);
}

/** 二次确认通过 */
export function confirmAdapterMode(): void {
  const { pendingMode } = adapterStore.getState();
  adapterStore.dispatch({ type: 'adapter/confirm', open: false });
  if (pendingMode) void applyAdapterMode(pendingMode);
}

export function cancelAdapterMode(): void {
  adapterStore.dispatch({ type: 'adapter/confirm', open: false, pendingMode: null });
}

/** 回退后手动重试（保留上一次配置） */
export function retryAdapter(): void {
  const { mode, lastFallback } = adapterStore.getState();
  const target: AdapterId = mode === 'mock' && lastFallback ? lastFallback.from : mode;
  if (target === 'modbus-gateway') {
    adapterStore.dispatch({ type: 'adapter/confirm', open: true, pendingMode: target });
    return;
  }
  void applyAdapterMode(target);
}

/** 连接测试：只探测，不替换当前适配器，不影响正在运行的仿真 */
export async function testActiveConnection(preferred?: AdapterId): Promise<void> {
  const { mode, gateway, lastFallback } = adapterStore.getState();
  // 显式指定优先（设置页「测试网关」）；否则回退到「刚才失败的那个真实适配器」
  const target: AdapterId = preferred ?? (mode === 'mock' && lastFallback ? lastFallback.from : mode);
  adapterStore.dispatch({ type: 'adapter/setBusy', busy: true });
  try {
    if (target === 'modbus-gateway') {
      const result = await probeGateway(gateway);
      const at = nowIso();
      adapterStore.dispatch({ type: 'adapter/setTestResult', result: { ...result, at } });
      if (!result.ok) adapterStore.dispatch({ type: 'adapter/noteError', message: result.message });
      pushToast(result.ok ? 'success' : 'danger', result.message);
      return;
    }
    if (target === 'webserial') {
      const result = await probeWebSerial();
      const at = nowIso();
      adapterStore.dispatch({
        type: 'adapter/setTestResult',
        result: { ok: result.supported, message: result.message, at },
      });
      pushToast(result.supported ? 'info' : 'warning', result.message);
      return;
    }
    const message = '模拟 PLC 始终可用：无需连接，I/O 走本地内存映像';
    adapterStore.dispatch({ type: 'adapter/setTestResult', result: { ok: true, message, at: nowIso() } });
    pushToast('info', message);
  } finally {
    adapterStore.dispatch({ type: 'adapter/setBusy', busy: false });
  }
}

export function updateGatewayConfig(patch: Partial<GatewayConfig>): void {
  adapterStore.dispatch({ type: 'adapter/setGateway', patch });
  persist();
}

export function updateSerialConfig(patch: Partial<SerialConfig>): void {
  adapterStore.dispatch({ type: 'adapter/setSerial', patch });
  persist();
}

export function openSettings(): void {
  adapterStore.dispatch({ type: 'adapter/settings', open: true });
}

export function closeSettings(): void {
  adapterStore.dispatch({ type: 'adapter/settings', open: false });
}

export function toggleSettings(): void {
  adapterStore.dispatch({ type: 'adapter/settings', open: !adapterStore.getState().settingsOpen });
}

export type { GatewayConfig, AdapterTestResult, FallbackRecord };
