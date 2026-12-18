/**
 * OpenAI 兼容 Provider（providerId = openai-compatible）。
 *
 * 约束（docs/design.md §8.5）：
 * - 只输出 §8.3 的卡片 JSON；解析失败时降级为纯文本回复（保留 raw）。
 * - 20s 超时、失败重试 1 次；任何异常都抛出结构化错误，由上层回退演示模式。
 * - 配置了 proxyUrl 时请求发往代理，前端不发送 Authorization。
 */
import type { AICard, AICardLevel, AIContextPayload, AIProviderConfig } from '../types';
import type { AIProvider, AIRequest, AIResponse } from './provider';
import { AIProviderError } from './provider';
import { resolveCredentials } from './keyResolver';
import { createId } from '../utils/id';
import { nowIso } from '../utils/time';

const SYSTEM_PROMPT = [
  '你是 LadderMind AI 的 PLC 梯形图助手，回答必须使用简体中文。',
  '只输出一个 JSON 对象，不要输出 Markdown 代码围栏或额外解释，结构如下：',
  '{"reply":"一句中文引导语","cards":[{"cardType":"code|diagnosis|predict|sim-explain", ...}]}',
  '卡片字段：',
  '- code: {"cardType":"code","language":"st","code":"ST 源码","convertible":false}',
  '- diagnosis: {"cardType":"diagnosis","level":"error|warning|info","rungIndex":1,"title":"","reason":"","suggestion":"","target":{"rungId":"","addresses":["Y0"]},"ruleId":""}',
  '- predict: {"cardType":"predict","mode":"next-rung","title":"","rationale":""}',
  '- sim-explain: {"cardType":"sim-explain","conclusion":"","refs":[{"address":"X0","name":"","area":"X","value":true}]}',
  '最多 3 张卡片；不要编造不存在的 rungId / elementId / 地址；不确定时只返回 reply。',
].join('\n');

function buildMessages(req: AIRequest): Array<{ role: 'system' | 'user' | 'assistant'; content: string }> {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    ...req.history.map((item) => ({ role: item.role, content: item.content })),
    { role: 'user', content: `${req.text}\n\n=== 当前项目上下文 ===\n${req.context.projectDigest}` },
  ];
}

function stripFence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith('```')) return trimmed;
  return trimmed
    .replace(/^```[a-zA-Z]*\s*/, '')
    .replace(/```$/, '')
    .trim();
}

function pickLevel(value: unknown): AICardLevel {
  return value === 'error' || value === 'warning' ? value : 'info';
}

/** 校验模型给的卡片：不认识的卡片/动作直接丢弃（防止幻觉写入项目） */
function parseCards(payload: unknown, context: AIContextPayload): { reply: string; cards: AICard[] } {
  if (!payload || typeof payload !== 'object') throw new AIProviderError('parse', '模型返回不是 JSON 对象');
  const data = payload as { reply?: unknown; cards?: unknown };
  const reply = typeof data.reply === 'string' ? data.reply : '';
  const rawCards = Array.isArray(data.cards) ? data.cards.slice(0, 3) : [];
  const knownRungs = new Set(context.projectJson.rungs.map((rung) => rung.id));
  const knownAddresses = new Set(context.projectJson.variables.map((variable) => variable.address));

  const cards: AICard[] = [];
  rawCards.forEach((raw) => {
    if (!raw || typeof raw !== 'object') return;
    const card = raw as Record<string, unknown>;
    const base = { id: createId('card'), createdAt: nowIso(), applyState: 'idle' as const };
    switch (card.cardType) {
      case 'code': {
        if (typeof card.code !== 'string') return;
        cards.push({
          ...base,
          cardType: 'code',
          language: card.language === 'ladder-desc' ? 'ladder-desc' : 'st',
          code: card.code,
          convertible: Boolean(card.convertible),
        });
        break;
      }
      case 'diagnosis': {
        if (typeof card.title !== 'string') return;
        const target = (card.target ?? {}) as { rungId?: unknown; addresses?: unknown };
        const rungId = typeof target.rungId === 'string' && knownRungs.has(target.rungId) ? target.rungId : undefined;
        const addresses = Array.isArray(target.addresses)
          ? target.addresses.filter((address): address is string => typeof address === 'string' && knownAddresses.has(address))
          : undefined;
        cards.push({
          ...base,
          cardType: 'diagnosis',
          level: pickLevel(card.level),
          rungIndex: typeof card.rungIndex === 'number' ? card.rungIndex : null,
          title: card.title,
          reason: typeof card.reason === 'string' ? card.reason : '',
          suggestion: typeof card.suggestion === 'string' ? card.suggestion : '',
          target: rungId || addresses ? { rungId, addresses } : undefined,
          ruleId: typeof card.ruleId === 'string' ? card.ruleId : undefined,
          // 模型不直接产出可执行 Diff：补丁一律由本地规则/白名单生成
          diff: undefined,
        });
        break;
      }
      case 'predict': {
        if (typeof card.title !== 'string') return;
        cards.push({
          ...base,
          cardType: 'predict',
          mode: card.mode === 'declare-variable' ? 'declare-variable' : 'next-rung',
          title: card.title,
          rationale: typeof card.rationale === 'string' ? card.rationale : '',
          diff: {
            id: createId('diff'),
            title: card.title,
            summary: typeof card.rationale === 'string' ? card.rationale : '',
            source: 'ai',
            createdAt: nowIso(),
            baseUpdatedAt: context.projectJson.updatedAt,
            ops: [],
            stats: { added: 0, removed: 0, changed: 0 },
            status: 'draft',
          },
        });
        break;
      }
      case 'sim-explain': {
        const refs = Array.isArray(card.refs) ? card.refs : [];
        cards.push({
          ...base,
          cardType: 'sim-explain',
          refs: refs
            .filter((ref): ref is Record<string, unknown> => Boolean(ref) && typeof ref === 'object')
            .filter((ref) => typeof ref.address === 'string' && knownAddresses.has(ref.address as string))
            .slice(0, 8)
            .map((ref) => ({
              address: String(ref.address),
              name: typeof ref.name === 'string' ? ref.name : String(ref.address),
              area: (['X', 'Y', 'M', 'T'].includes(String(ref.area)) ? ref.area : 'X') as 'X' | 'Y' | 'M' | 'T',
              value: typeof ref.value === 'number' ? ref.value : Boolean(ref.value),
              key: Boolean(ref.key),
            })),
          conclusion: typeof card.conclusion === 'string' ? card.conclusion : '',
        });
        break;
      }
      default:
        break;
    }
  });

  return { reply, cards };
}

function endpointOf(credentials: { baseUrl: string; proxyUrl?: string }): { url: string; viaProxy: boolean } {
  if (credentials.proxyUrl) return { url: credentials.proxyUrl, viaProxy: true };
  return { url: `${credentials.baseUrl.replace(/\/+$/, '')}/chat/completions`, viaProxy: false };
}

async function requestOnce(
  req: AIRequest,
  config: AIProviderConfig,
  credentials: ReturnType<typeof resolveCredentials>,
): Promise<string> {
  const { url, viaProxy } = endpointOf(credentials);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs || 20000);
  const onOuterAbort = () => controller.abort();
  req.signal?.addEventListener('abort', onOuterAbort, { once: true });

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(viaProxy ? {} : { Authorization: `Bearer ${credentials.apiKey}` }),
      },
      body: JSON.stringify({
        model: credentials.model,
        temperature: config.temperature ?? 0.2,
        stream: false,
        messages: buildMessages(req),
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new AIProviderError('http', `接口返回 HTTP ${response.status}`);
    }
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new AIProviderError('parse', '接口返回内容为空');
    return content;
  } catch (error) {
    if (error instanceof AIProviderError) throw error;
    if ((error as Error).name === 'AbortError') {
      throw new AIProviderError(req.signal?.aborted ? 'aborted' : 'timeout', '接口超时或请求被取消');
    }
    throw new AIProviderError('network', '网络请求失败（断网 / CORS / DNS）');
  } finally {
    clearTimeout(timeout);
    req.signal?.removeEventListener('abort', onOuterAbort);
  }
}

export const openAICompatibleProvider: AIProvider = {
  id: 'openai-compatible',
  label: 'OpenAI 兼容接口',
  requiresConfig: true,
  isAvailable(config) {
    const credentials = resolveCredentials(config);
    return credentials.source !== 'none' && Boolean(credentials.model.trim());
  },
  async respond(req: AIRequest, config: AIProviderConfig): Promise<AIResponse> {
    const started = performance.now();
    const credentials = resolveCredentials(config);
    if (credentials.source === 'none') {
      throw new AIProviderError('config', '未配置 API Key');
    }

    let content: string;
    try {
      content = await requestOnce(req, config, credentials);
    } catch (error) {
      if (error instanceof AIProviderError && (error.code === 'aborted' || error.code === 'timeout')) throw error;
      // 失败重试 1 次
      content = await requestOnce(req, config, credentials);
    }

    const latencyMs = Math.round(performance.now() - started);
    let parsed: { reply: string; cards: AICard[] };
    try {
      parsed = parseCards(JSON.parse(stripFence(content)), req.context);
    } catch {
      // 解析失败：保留原文，标记为未生成结构化卡片
      return {
        reply: content.slice(0, 4000),
        cards: [],
        raw: content,
        providerId: 'openai-compatible',
        latencyMs,
      };
    }

    return {
      reply: parsed.reply || '（模型未返回引导语）',
      cards: parsed.cards,
      raw: content,
      providerId: 'openai-compatible',
      latencyMs,
    };
  },
};

export default openAICompatibleProvider;
