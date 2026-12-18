/**
 * Provider 注册表实例（内置 demo + openai-compatible）。
 * 新增 Provider 只需实现 AIProvider 并在下方 register，解析与降级逻辑无需改动。
 */
import type { AIProviderConfig, AIProviderDescriptor, AICardKind } from '../types';
import { createProviderRegistry, type AIProvider, type AIProviderRegistry } from './provider';
import { demoProvider } from './demoProvider';
import { openAICompatibleProvider } from './openaiProvider';
import { resolveCredentials } from './keyResolver';

export const providerRegistry: AIProviderRegistry = createProviderRegistry();
providerRegistry.register(demoProvider);
providerRegistry.register(openAICompatibleProvider);

/** 兼容阶段 1 的 descriptor 视图（标题栏/能力标签用） */
const CAPABILITIES: AICardKind[] = ['code', 'diagnosis', 'predict', 'sim-explain'];

const DESCRIPTIONS: Record<string, string> = {
  demo: '无网络 / 无 Key 时使用的内置剧本应答，结果来自规则引擎与内置示例库。',
  'openai-compatible': '用户自填 baseURL / model / API Key，请求仅在本机浏览器发出；失败自动回退演示模式。',
};

function toDescriptor(provider: AIProvider): AIProviderDescriptor {
  return {
    id: provider.id,
    label: provider.label,
    mode: provider.id === 'demo' ? 'demo' : 'live',
    requiresKey: provider.requiresConfig,
    description: DESCRIPTIONS[provider.id] ?? '',
    capabilities: CAPABILITIES,
  };
}

export function registerProvider(provider: AIProvider): void {
  providerRegistry.register(provider);
}

export function listProviders(): AIProviderDescriptor[] {
  return providerRegistry.list().map(toDescriptor);
}

export function listAIProviders(): AIProvider[] {
  return providerRegistry.list();
}

export function getProvider(id: string): AIProviderDescriptor | undefined {
  const provider = providerRegistry.get(id);
  return provider ? toDescriptor(provider) : undefined;
}

export function getAIProvider(id: string): AIProvider | undefined {
  return providerRegistry.get(id);
}

export function getDefaultProvider(): AIProviderDescriptor {
  return toDescriptor(providerRegistry.get('demo') ?? demoProvider);
}

export function getProviderCapabilityLabel(capability: AICardKind): string {
  switch (capability) {
    case 'code':
      return 'ST 代码生成';
    case 'diagnosis':
      return '诊断与修复';
    case 'predict':
      return '下一梯级预测';
    case 'sim-explain':
      return '仿真解释';
    default:
      return capability;
  }
}

/** 解析本次真正使用的 Provider（无 Key / 非法配置时回退演示模式） */
export function resolveProvider(config: AIProviderConfig, preferredId: string) {
  return providerRegistry.resolve(config, preferredId);
}

export { resolveCredentials };
