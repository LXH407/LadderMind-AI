/**
 * 适配器注册表：activate 是唯一的切换入口（UI 不允许 new 适配器）。
 * 连接失败自动回退 mock，并返回回退原因（见 docs/design.md §11.5 / §11.6）。
 */
import type { ActivateResult, AdapterConfig, AdapterFactory, AdapterId, PLCAdapter } from '../types';
import { createMockAdapter, type MockPlcPorts } from './mockAdapter';

const factories = new Map<AdapterId, AdapterFactory>();
let activeAdapter: PLCAdapter | null = null;
let mockPorts: MockPlcPorts | undefined;

export function registerAdapter(factory: AdapterFactory): void {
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

/** 创建并连接；失败时自动回退 mock（mock 失败视为致命错误直接抛出） */
export async function activateAdapter(id: AdapterId, config?: AdapterConfig): Promise<ActivateResult> {
  const factory = factories.get(id);
  if (!factory) {
    throw new Error(`未知适配器：${id}`);
  }
  if (!factory.isSupported()) {
    const reason = factory.unsupportedReason ?? '当前环境不支持该适配器';
    const fallback = await activateMock(reason);
    return { adapter: fallback, fallback: { from: id, reason } };
  }

  if (activeAdapter) {
    await activeAdapter.disconnect();
    activeAdapter = null;
  }

  const adapter = factory.create();
  try {
    await adapter.connect(config);
    activeAdapter = adapter;
    return { adapter };
  } catch (error) {
    const reason = error instanceof Error ? error.message : '连接失败';
    if (id === 'mock') throw error;
    const fallback = await activateMock(reason);
    return { adapter: fallback, fallback: { from: id, reason } };
  }
}

async function activateMock(message: string): Promise<PLCAdapter> {
  const adapter = createMockAdapter(mockPorts);
  await adapter.connect();
  // 保留回退原因，供顶栏悬浮展示
  adapter.noteFallback(message);
  activeAdapter = adapter;
  return adapter;
}
