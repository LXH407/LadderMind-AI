/**
 * 判定用的模型补充（可选，live 模式）。
 *
 * 约束（docs §4.5 / 4.6）：
 * - 只有配置了 OpenAI 兼容接口且在线时才启用；
 * - 模型只做「补充」，融合规则在 tutorEvaluator 里以规则为准：模型不能把档位升级为讲清楚；
 * - 证据句必须是学生原话的连续子串，否则该条模型判定被丢弃。
 */
import type { RubricPoint, UnderstandingLevel } from '../types';
import { aiStore } from '../store/aiStore';
import { resolveCredentials } from './keyResolver';
import type { ModelEvaluator, ModelVerdict } from './tutorEvaluator';

const MODEL_TIMEOUT_MS = 8000;

const SYSTEM_PROMPT = [
  '你是 PLC 教学判定助手。学生正在向一个「装糊涂的同学」解释梯形图。',
  '只做判定，不要讲解、不要输出建议。',
  '输出 JSON 数组，每项：{"pointId":"要点 id","level":"clear|vague|skipped|wrong","evidenceQuote":"学生原话连续子串","missing":["缺失要点"],"confidence":0.0~1.0}',
  'evidenceQuote 必须逐字来自学生原文；找不到原话时该项不要输出。',
].join('\n');

function stripFence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith('```')) return trimmed;
  return trimmed.replace(/^```[a-zA-Z]*\s*/, '').replace(/```$/, '').trim();
}

/** 是否具备模型判定条件（不影响离线可用性） */
export function tutorModelAvailable(): boolean {
  const { providerId, config } = aiStore.getState();
  if (providerId !== 'openai-compatible') return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  return resolveCredentials(config).source !== 'none';
}

function parseVerdicts(raw: unknown, text: string, rubric: RubricPoint[]): ModelVerdict[] {
  if (!Array.isArray(raw)) return [];
  const known = new Set(rubric.map((point) => point.id));
  const levels: UnderstandingLevel[] = ['clear', 'vague', 'skipped', 'wrong'];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .filter((item) => typeof item.pointId === 'string' && known.has(item.pointId))
    .filter((item) => levels.includes(item.level as UnderstandingLevel))
    .filter(
      (item) =>
        typeof item.evidenceQuote === 'string' &&
        item.evidenceQuote.length > 0 &&
        text.includes(item.evidenceQuote),
    )
    .slice(0, 8)
    .map((item) => ({
      pointId: String(item.pointId),
      level: item.level as UnderstandingLevel,
      evidenceQuote: String(item.evidenceQuote),
      missing: Array.isArray(item.missing)
        ? item.missing.filter((entry): entry is string => typeof entry === 'string').slice(0, 4)
        : [],
      confidence: typeof item.confidence === 'number' ? Math.max(0, Math.min(1, item.confidence)) : 0.7,
    }));
}

export const modelEvaluator: ModelEvaluator = async ({ facts, rubric, text }) => {
  if (!tutorModelAvailable()) return [];
  const credentials = resolveCredentials(aiStore.getState().config);
  if (credentials.source === 'none') return [];
  const url = credentials.proxyUrl
    ? credentials.proxyUrl
    : `${credentials.baseUrl.replace(/\/+$/, '')}/chat/completions`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MODEL_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(credentials.proxyUrl ? {} : { Authorization: `Bearer ${credentials.apiKey}` }),
      },
      body: JSON.stringify({
        model: credentials.model,
        temperature: 0.1,
        stream: false,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              '【梯形图事实】',
              facts,
              '【要点清单】',
              rubric.map((point) => `${point.id} ${point.label}`).join('\n'),
              '【学生解释】',
              text,
            ].join('\n'),
          },
        ],
      }),
      signal: controller.signal,
    });
    if (!response.ok) return [];
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = data.choices?.[0]?.message?.content;
    if (!content) return [];
    try {
      return parseVerdicts(JSON.parse(stripFence(content)), text, rubric);
    } catch {
      return [];
    }
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
};
