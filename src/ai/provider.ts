/**
 * AI Provider 契约与注册表（docs/design.md §8.5）。
 *
 * 两条实现：
 * - demoProvider：内置剧本 + 规则引擎 + ST 生成器，无网络、无 Key 也能完整演示；
 * - openAICompatibleProvider：任意 OpenAI 兼容接口，失败/超时/断网由上层回退到演示模式。
 */
import type { AICard, AIContextPayload, AIProviderConfig, AIProviderId, AIIntent } from '../types';

export interface AIRequest {
  intent: AIIntent;
  /** 用户原始输入（快捷指令时为预置文案） */
  text: string;
  context: AIContextPayload;
  /** 会话历史（最多最近 8 条，已裁剪为纯文本） */
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  signal?: AbortSignal;
}

export interface AIResponse {
  /** 一句引导语 */
  reply: string;
  cards: AICard[];
  /** 原始文本（调试/降级展示） */
  raw?: string;
  /** 实际产出方（用于 UI 徽标与降级提示） */
  providerId: AIProviderId;
  /** 耗时 */
  latencyMs: number;
  /** 是否发生降级 */
  degraded?: { reason: string; from: string };
}

export interface AIProvider {
  id: AIProviderId;
  label: string;
  /** 是否需要配置（Key/BaseURL/Model） */
  requiresConfig: boolean;
  /** 是否可用（演示模式恒为 true） */
  isAvailable(config: AIProviderConfig): boolean;
  /** 生成回复；必须自行处理超时（默认 20s） */
  respond(req: AIRequest, config: AIProviderConfig): Promise<AIResponse>;
}

export interface AIProviderRegistry {
  register(provider: AIProvider): void;
  list(): AIProvider[];
  get(id: string): AIProvider | undefined;
  /** 解析出本次真正使用的 provider：无 Key 时回退 demo */
  resolve(config: AIProviderConfig, preferredId: string): { provider: AIProvider; fallbackReason?: string };
}

/** Provider 调用失败的结构化错误（上层据此回退演示模式） */
export class AIProviderError extends Error {
  readonly code: 'network' | 'timeout' | 'http' | 'parse' | 'config' | 'aborted';

  constructor(code: AIProviderError['code'], message: string) {
    super(message);
    this.name = 'AIProviderError';
    this.code = code;
  }
}

export function createProviderRegistry(): AIProviderRegistry {
  const providers = new Map<string, AIProvider>();
  return {
    register(provider) {
      providers.set(provider.id, provider);
    },
    list() {
      return Array.from(providers.values());
    },
    get(id) {
      return providers.get(id);
    },
    resolve(config, preferredId) {
      const preferred = providers.get(preferredId) ?? providers.get('demo');
      const demo = providers.get('demo');
      if (!preferred) throw new AIProviderError('config', '没有任何可用的 AI Provider');
      if (preferred.id === 'demo') return { provider: preferred };

      const source = config.keySource ?? 'none';
      if (source === 'none') {
        return {
          provider: demo ?? preferred,
          fallbackReason: '未配置 API Key，已自动切换到演示模式',
        };
      }
      if (!/^https?:\/\//i.test(config.proxyUrl && config.proxyUrl.trim() ? config.proxyUrl : config.baseUrl)) {
        return {
          provider: demo ?? preferred,
          fallbackReason: 'BaseURL / 代理地址不是合法的 http(s) 地址，已切换到演示模式',
        };
      }
      if (!config.model.trim()) {
        return { provider: demo ?? preferred, fallbackReason: '未填写模型名，已切换到演示模式' };
      }
      if (!preferred.isAvailable(config)) {
        return { provider: demo ?? preferred, fallbackReason: '该 Provider 当前不可用，已切换到演示模式' };
      }
      return { provider: preferred };
    },
  };
}

/** 空历史裁剪：只保留最近 8 条纯文本，避免上下文膨胀 */
export function trimHistory(
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>,
): Array<{ role: 'user' | 'assistant'; content: string }> {
  return messages
    .filter((message) => message.role === 'user' || message.role === 'assistant')
    .slice(-8)
    .map((message) => ({ role: message.role as 'user' | 'assistant', content: message.content.slice(0, 1200) }));
}
