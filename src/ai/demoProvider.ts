/**
 * 演示模式 Provider（providerId = demo）。
 * 完全离线：剧本 + 规则引擎 + ST 生成器，永远返回结构化卡片。
 */
import type { AIProviderConfig } from '../types';
import type { AIProvider, AIRequest, AIResponse } from './provider';
import { AIProviderError } from './provider';
import { respondWithScripts } from './demoScripts';

/** 模拟思考延迟，让「生成中…」有真实节奏（可用 AbortSignal 中断） */
const MIN_DELAY_MS = 320;
const MAX_DELAY_MS = 680;

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AIProviderError('aborted', '已取消本次生成'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AIProviderError('aborted', '已取消本次生成'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export const demoProvider: AIProvider = {
  id: 'demo',
  label: '演示模式',
  requiresConfig: false,
  isAvailable: () => true,
  async respond(req: AIRequest, _config: AIProviderConfig): Promise<AIResponse> {
    const started = performance.now();
    const wait = MIN_DELAY_MS + Math.random() * (MAX_DELAY_MS - MIN_DELAY_MS);
    await delay(wait, req.signal);
    const { reply, cards } = respondWithScripts(req);
    return {
      reply,
      cards: cards.slice(0, 3),
      providerId: 'demo',
      latencyMs: Math.round(performance.now() - started),
    };
  },
};

export default demoProvider;
