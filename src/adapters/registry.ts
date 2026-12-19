/**
 * PLC 适配器注册表（docs/design.md §11.5 / §11.6）。
 *
 * 统一形态：`registerAdapter / listAdapters / getAdapter` + `activateAdapter`。
 * - **activate 是唯一的切换入口**：UI 不允许 `new` 适配器，新增协议只需 `registerAdapter`；
 * - 真实适配器连接失败（含环境不支持）自动回退 `MockPLCAdapter`，
 *   回退后的状态为 `fallback` 并保留 `fallbackFrom / fallbackReason`；
 * - 注册表只负责「当前适配器」与状态广播，不碰仿真状态：
 *   `simStore.status` 由 `useSimLoop` 与用户操作控制，切换适配器不会暂停/复位仿真。
 */
import type {
  ActivateResult,
  AdapterConfig,
  AdapterFactory,
  AdapterId,
  AdapterState,
  GatewayErrorKind,
  PLCAdapter,
} from '../types';
import { nowIso } from '../utils/time';
import { createMockAdapter, type MockPlcPorts } from './mockAdapter';

export interface FallbackRecord {
  from: AdapterId;
  reason: string;
  at: string;
}

export interface AdapterTestResult {
  ok: boolean;
  message: string;
  at: string;
  /** 失败分类（网关适配器用）：unreachable / timeout / http / protocol / config */
  kind?: GatewayErrorKind;
}

const factories = new Map<AdapterId, AdapterFactory>();
const stateListeners = new Set<(state: AdapterState | null) => void>();

let activeAdapter: PLCAdapter | null = null;
let detachActive: (() => void) | null = null;
let mockPorts: MockPlcPorts | undefined;
let lastFallback: FallbackRecord | null = null;
let lastConfig: AdapterConfig | undefined;

/** 注册一个适配器工厂；id 重复时后者覆盖前者并告警（开发期暴露问题） */
export function registerAdapter(factory: AdapterFactory): void {
  if (factories.has(factory.id)) {
    console.warn(`[adapters] 适配器 id 重复，后者覆盖前者：${factory.id}`);
  }
  factories.set(factory.id, factory);
}

export function listAdapters(): AdapterFactory[] {
  return Array.from(factories.values());
}

export function getAdapter(id: AdapterId): AdapterFactory | undefined {
  return factories.get(id);
}

/** app 层注入模拟适配器的 I/O 端点（避免 adapters 依赖 store） */
export function setMockPorts(ports: MockPlcPorts): void {
  mockPorts = ports;
}

export function getMockPorts(): MockPlcPorts | undefined {
  return mockPorts;
}

export function getActiveAdapter(): PLCAdapter | null {
  return activeAdapter;
}

/** 当前适配器状态快照（未激活返回 null） */
export function getActiveState(): AdapterState | null {
  return activeAdapter ? activeAdapter.getStatus() : null;
}

/** 订阅当前适配器状态变化；切换适配器时会自动改绑新实例 */
export function subscribeActiveAdapter(handler: (state: AdapterState | null) => void): () => void {
  stateListeners.add(handler);
  return () => {
    stateListeners.delete(handler);
  };
}

/** 最近一次回退记录（设置页「最近错误」用） */
export function getLastFallback(): FallbackRecord | null {
  return lastFallback;
}

/** 最近一次激活使用的配置（重试连接用） */
export function getLastAdapterConfig(): AdapterConfig | undefined {
  return lastConfig;
}

function notify(state: AdapterState | null): void {
  stateListeners.forEach((listener) => listener(state));
}

function bind(adapter: PLCAdapter | null): void {
  if (detachActive) {
    detachActive();
    detachActive = null;
  }
  activeAdapter = adapter;
  if (adapter) {
    detachActive = adapter.onStateChange((state) => notify(state));
  }
  notify(adapter ? adapter.getStatus() : null);
}

export function describeAdapterError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return '连接失败（未知原因）';
}

/**
 * 创建并连接适配器；失败自动回退 mock。
 * mock 自身失败视为致命错误（直接抛出，避免「回退到不存在的兜底」）。
 *
 * 注意顺序：**先连接新适配器，成功后再断开旧适配器**。
 * 这样 Web Serial 的 `requestPort()` 仍在用户点击的同一个任务里执行（不丢失手势），
 * 且切换过程中不存在「无适配器」窗口。
 */
export async function activateAdapter(id: AdapterId, config?: AdapterConfig): Promise<ActivateResult> {
  const factory = factories.get(id);
  if (!factory) {
    throw new Error(`未知适配器：${id}`);
  }
  lastConfig = config;
  const previous = activeAdapter;

  if (!factory.isSupported()) {
    const reason = factory.unsupportedReason ?? '当前环境不支持该适配器';
    return fallbackToMock(id, reason, previous);
  }

  const adapter = factory.create();
  try {
    await adapter.connect(config);
  } catch (error) {
    const reason = describeAdapterError(error);
    if (id === 'mock') throw error;
    return fallbackToMock(id, reason, previous);
  }

  lastFallback = null;
  bind(adapter);
  if (previous && previous !== adapter) {
    await previous.disconnect().catch(() => undefined);
  }
  return { adapter };
}

/** 回退到模拟 PLC：连接成功即视为可用，状态标记为 fallback */
async function fallbackToMock(
  from: AdapterId,
  reason: string,
  previous: PLCAdapter | null,
): Promise<ActivateResult> {
  const adapter = createMockAdapter(mockPorts);
  await adapter.connect();
  adapter.markFallback(from, reason);
  lastFallback = { from, reason, at: nowIso() };
  bind(adapter);
  if (previous && previous !== adapter) {
    await previous.disconnect().catch(() => undefined);
  }
  return { adapter, fallback: { from, reason } };
}

/** 运行期连接中断时由上层（adapterStore）调用：强制回退并保留原因 */
export async function forceFallbackToMock(from: AdapterId, reason: string): Promise<ActivateResult> {
  return fallbackToMock(from, reason, activeAdapter);
}

/**
 * 连接测试：创建临时实例、连接、断开，**不替换当前适配器**。
 * 因此可以随时测试，不会打断正在运行的仿真。
 */export async function testAdapter(
  id: AdapterId,
  config?: AdapterConfig,
  timeoutMs = 6000,
): Promise<AdapterTestResult> {
  const factory = factories.get(id);
  const at = nowIso();
  if (!factory) return { ok: false, message: `未知适配器：${id}`, at };
  if (!factory.isSupported()) {
    return { ok: false, message: factory.unsupportedReason ?? '当前环境不支持该适配器', at };
  }

  const adapter = factory.create();
  try {
    const state = await Promise.race([
      adapter.connect(config),
      new Promise<never>((_, reject) => {
        window.setTimeout(() => reject(new Error(`连接测试超时（${timeoutMs}ms）`)), timeoutMs);
      }),
    ]);
    await adapter.disconnect().catch(() => undefined);
    return { ok: true, message: `连接成功：${state.modeLabel}`, at };
  } catch (error) {
    await adapter.disconnect().catch(() => undefined);
    return { ok: false, message: describeAdapterError(error), at };
  }
}
