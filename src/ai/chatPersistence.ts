/**
 * Copilot 持久化（docs/design.md §4.10）。
 *
 * - `laddermind:chat:v1`：最近 50 条 ChatMessage，消息完成 / 卡片状态变化后 1s 防抖写；
 * - `laddermind:settings:v1`：只写 `ai` 子对象（providerId / baseUrl / model / proxyUrl / 温度 / 超时）；
 * - **API Key 不落任何 storage**，只在页面内存里，刷新即失效并提示重新输入。
 */
import type { AICard, AIProviderConfig, AIProviderId, ChatMessage } from '../types';
import { readJson, writeJson } from '../utils/storage';
import { MAX_CHAT_MESSAGES, aiStore } from '../store/aiStore';
import { DEFAULT_AI_CONFIG, withResolvedKeySource } from './keyResolver';

const CHAT_KEY = 'laddermind:chat:v1';
const SETTINGS_KEY = 'laddermind:settings:v1';
const WRITE_DEBOUNCE_MS = 1000;

interface PersistedAISettings {
  providerId: AIProviderId;
  baseUrl: string;
  model: string;
  proxyUrl?: string;
  temperature: number;
  timeoutMs: number;
}

const CARD_TYPES = new Set<AICard['cardType']>(['code', 'diagnosis', 'predict', 'sim-explain']);

function sanitizeCard(raw: unknown): AICard | null {
  if (!raw || typeof raw !== 'object') return null;
  const card = raw as AICard;
  if (!card.cardType || !CARD_TYPES.has(card.cardType)) return null;
  return card;
}

function sanitizeMessages(raw: unknown): ChatMessage[] | null {
  if (!Array.isArray(raw)) return null;
  const messages: ChatMessage[] = [];
  raw.forEach((item) => {
    if (!item || typeof item !== 'object') return;
    const message = item as ChatMessage;
    if (typeof message.id !== 'string' || typeof message.content !== 'string') return;
    if (message.role !== 'user' && message.role !== 'assistant' && message.role !== 'system') return;
    messages.push({
      ...message,
      createdAt: typeof message.createdAt === 'string' ? message.createdAt : new Date().toISOString(),
      cards: Array.isArray(message.cards)
        ? message.cards.map(sanitizeCard).filter((card): card is AICard => Boolean(card))
        : undefined,
      // 刷新后所有卡片回到待处理态：Diff 的 baseUpdatedAt 会走过期保护
      status: 'complete',
    });
  });
  return messages.length > 0 ? messages.slice(-MAX_CHAT_MESSAGES) : null;
}

export function loadPersistedChat(): ChatMessage[] | null {
  return sanitizeMessages(readJson<unknown>(CHAT_KEY));
}

export function loadPersistedAISettings(): { providerId: AIProviderId; config: AIProviderConfig } {
  const raw = readJson<{ ai?: Partial<PersistedAISettings> }>(SETTINGS_KEY);
  const ai = raw?.ai;
  const providerId: AIProviderId = ai?.providerId === 'openai-compatible' ? 'openai-compatible' : 'demo';
  const config = withResolvedKeySource({
    ...DEFAULT_AI_CONFIG,
    baseUrl: typeof ai?.baseUrl === 'string' && ai.baseUrl.trim() ? ai.baseUrl : DEFAULT_AI_CONFIG.baseUrl,
    model: typeof ai?.model === 'string' && ai.model.trim() ? ai.model : DEFAULT_AI_CONFIG.model,
    proxyUrl: typeof ai?.proxyUrl === 'string' ? ai.proxyUrl : undefined,
    temperature: typeof ai?.temperature === 'number' ? ai.temperature : DEFAULT_AI_CONFIG.temperature,
    timeoutMs: typeof ai?.timeoutMs === 'number' ? ai.timeoutMs : DEFAULT_AI_CONFIG.timeoutMs,
    // Key 只在内存：持久化层永远不读取也不写入 apiKey
    apiKey: '',
  });
  return { providerId, config };
}

function saveChat(messages: ChatMessage[]): void {
  writeJson(CHAT_KEY, messages.slice(-MAX_CHAT_MESSAGES));
}

function saveSettings(providerId: AIProviderId, config: AIProviderConfig): void {
  const existing = readJson<Record<string, unknown>>(SETTINGS_KEY) ?? {};
  const ai: PersistedAISettings = {
    providerId,
    baseUrl: config.baseUrl,
    model: config.model,
    proxyUrl: config.proxyUrl,
    temperature: config.temperature,
    timeoutMs: config.timeoutMs,
  };
  writeJson(SETTINGS_KEY, { ...existing, ai });
}

let started = false;

/** 启动一次：先回填历史会话与 Provider 配置，再订阅写盘 */
export function initAIChatPersistence(): void {
  if (started) return;
  started = true;

  const persistedMessages = loadPersistedChat();
  const settings = loadPersistedAISettings();
  const current = aiStore.getState();
  const isWelcomeOnly = current.messages.length <= 1;

  if (persistedMessages && isWelcomeOnly) {
    aiStore.dispatch({ type: 'ai/hydrate', messages: persistedMessages, ...settings });
  } else if (settings.providerId !== current.providerId || settings.config.baseUrl !== current.config.baseUrl) {
    aiStore.dispatch({ type: 'ai/setProvider', providerId: settings.providerId });
    aiStore.dispatch({ type: 'ai/setConfig', config: settings.config });
  }

  let lastMessages = aiStore.getState().messages;
  let lastProviderId = aiStore.getState().providerId;
  let lastConfig = aiStore.getState().config;
  let timer: number | undefined;

  aiStore.subscribe(() => {
    const state = aiStore.getState();
    if (state.messages !== lastMessages) {
      lastMessages = state.messages;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => saveChat(aiStore.getState().messages), WRITE_DEBOUNCE_MS);
    }
    if (state.providerId !== lastProviderId || state.config !== lastConfig) {
      lastProviderId = state.providerId;
      lastConfig = state.config;
      saveSettings(state.providerId, state.config);
    }
  });

  window.addEventListener('beforeunload', () => {
    saveChat(aiStore.getState().messages);
    saveSettings(aiStore.getState().providerId, aiStore.getState().config);
  });
}
