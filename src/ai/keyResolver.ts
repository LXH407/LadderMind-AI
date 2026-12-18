/**
 * Key 解析（docs/design.md §8.5「Key 来源与安全边界」）。
 *
 * 固定优先级：
 *   1. 运行时输入（设置页填写的 apiKey）        → source='runtime'
 *   2. 构建时内置（VITE_AI_API_KEY 等）         → source='build'（会暴露在 bundle 中）
 *   3. 两者都无                                → source='none'，强制演示模式
 *
 * Provider 只消费解析结果，不自行读环境变量或 localStorage。
 * 运行时 Key 只存在于页面内存，不写 localStorage / sessionStorage。
 */
import type { AIProviderConfig } from '../types';

export interface ResolvedAICredentials {
  apiKey: string;
  baseUrl: string;
  model: string;
  proxyUrl?: string;
  source: 'runtime' | 'build' | 'none';
  /** 当 source==='build' 时为 true，UI 必须常驻风险提示 */
  exposedInBundle: boolean;
}

export const DEFAULT_AI_CONFIG: AIProviderConfig = {
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
  apiKey: '',
  temperature: 0.2,
  timeoutMs: 20000,
  keySource: 'none',
};

/** 构建时环境变量（Vite 只会注入 VITE_ 前缀） */
function buildEnv(): Record<string, string | undefined> {
  const meta = import.meta as unknown as { env?: Record<string, string | undefined> };
  return meta.env ?? {};
}

export function resolveCredentials(config: AIProviderConfig): ResolvedAICredentials {
  const env = buildEnv();
  const runtimeKey = config.apiKey.trim();
  const buildKey = (env.VITE_AI_API_KEY ?? '').trim();
  const buildBase = (env.VITE_AI_BASE_URL ?? '').trim();
  const buildModel = (env.VITE_AI_MODEL ?? '').trim();
  const buildProxy = (env.VITE_AI_PROXY_URL ?? '').trim();
  const proxyUrl = (config.proxyUrl ?? '').trim() || buildProxy || undefined;

  if (runtimeKey) {
    return {
      apiKey: runtimeKey,
      baseUrl: config.baseUrl.trim() || DEFAULT_AI_CONFIG.baseUrl,
      model: config.model.trim() || DEFAULT_AI_CONFIG.model,
      proxyUrl,
      source: 'runtime',
      exposedInBundle: false,
    };
  }

  if (buildKey) {
    return {
      apiKey: buildKey,
      baseUrl: buildBase || config.baseUrl.trim() || DEFAULT_AI_CONFIG.baseUrl,
      model: buildModel || config.model.trim() || DEFAULT_AI_CONFIG.model,
      proxyUrl,
      source: 'build',
      exposedInBundle: true,
    };
  }

  return {
    apiKey: '',
    baseUrl: config.baseUrl.trim() || DEFAULT_AI_CONFIG.baseUrl,
    model: config.model.trim() || DEFAULT_AI_CONFIG.model,
    proxyUrl,
    source: 'none',
    exposedInBundle: false,
  };
}

/** 把解析结果写回配置，UI 只展示 keySource */
export function withResolvedKeySource(config: AIProviderConfig): AIProviderConfig {
  return { ...config, keySource: resolveCredentials(config).source };
}

/** Key 来源徽标文案 */
export function keySourceLabel(source: ResolvedAICredentials['source']): string {
  if (source === 'runtime') return '本机填写';
  if (source === 'build') return '构建内置';
  return '未配置（演示）';
}

/** Key 来源提示（source==='build' 时必须常驻展示） */
export function keySourceHint(source: ResolvedAICredentials['source']): string {
  if (source === 'runtime') return 'Key 仅保存在当前页面内存中，刷新后需重新输入，不会写入 localStorage。';
  if (source === 'build') {
    return '当前使用构建内置 Key，访问者可在浏览器中看到，请勿用于公开站点；公开部署请改用运行时输入或同源代理。';
  }
  return '未检测到 API Key：AI 会使用内置演示模式（无网络请求，功能完整可用）。';
}
