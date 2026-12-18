/**
 * AI Copilot store：会话、Provider 配置、Diff 预览、一次性撤销。
 *
 * 约定（docs/design.md §4.10 / §8.5）：
 * - 聊天记录最多保留 50 条（持久化同口径）；
 * - API Key 不进入本 store 的持久化（只在内存 config 里）；
 * - 撤销只保留最近一次应用，供「应用后 10s 内撤销」使用。
 */
import { createStore } from './createStore';
import type {
  AIDiff,
  AIProviderConfig,
  AIProviderId,
  AnyDiffOp,
  CardApplyState,
  ChatMessage,
  LadderProject,
} from '../types';
import { buildWelcomeMessage } from '../ai/demoReplies';
import { DEFAULT_AI_CONFIG } from '../ai/keyResolver';

/** 会话上限（design §4.10：最近 50 条） */
export const MAX_CHAT_MESSAGES = 50;

export interface AINotice {
  tone: 'info' | 'success' | 'warning' | 'danger';
  text: string;
}

/** 当前打开 Diff 预览的上下文（定位到具体消息与卡片） */
export interface AIPendingDiff {
  diff: AIDiff;
  messageId: string;
  cardId: string;
}

/** 最近一次应用（仅一条，可撤销一次） */
export interface AIUndoEntry {
  project: LadderProject;
  title: string;
  at: string;
  messageId: string;
  cardId: string;
}

export interface AIState {
  messages: ChatMessage[];
  isTyping: boolean;
  /** 当前选中的 Provider id */
  providerId: AIProviderId;
  /** 派生展示字段：demo / live */
  providerMode: 'demo' | 'live';
  config: AIProviderConfig;
  notice: AINotice | null;
  pendingDiff: AIPendingDiff | null;
  undo: AIUndoEntry | null;
}

export type AIAction =
  | { type: 'ai/bootstrap'; project: LadderProject }
  | { type: 'ai/hydrate'; messages: ChatMessage[]; providerId: AIProviderId; config: AIProviderConfig }
  | { type: 'ai/addMessage'; message: ChatMessage }
  | { type: 'ai/setTyping'; typing: boolean }
  | { type: 'ai/setProvider'; providerId: AIProviderId }
  | { type: 'ai/setConfig'; config: AIProviderConfig }
  | { type: 'ai/setNotice'; notice: AINotice | null }
  | { type: 'ai/openDiff'; pending: AIPendingDiff }
  | { type: 'ai/closeDiff'; applyState: CardApplyState }
  | { type: 'ai/updateCardState'; messageId: string; cardId: string; applyState: CardApplyState }
  | { type: 'ai/markApplied'; undo: AIUndoEntry }
  | { type: 'ai/clearUndo' }
  | { type: 'ai/clear'; messages: ChatMessage[] };

export const initialAIState: AIState = {
  messages: [],
  isTyping: false,
  providerId: 'demo',
  providerMode: 'demo',
  config: DEFAULT_AI_CONFIG,
  notice: null,
  pendingDiff: null,
  undo: null,
};

function trimMessages(messages: ChatMessage[]): ChatMessage[] {
  return messages.length > MAX_CHAT_MESSAGES ? messages.slice(-MAX_CHAT_MESSAGES) : messages;
}

function patchCard(
  messages: ChatMessage[],
  messageId: string,
  cardId: string,
  applyState: CardApplyState,
): ChatMessage[] {
  return messages.map((message) => {
    if (message.id !== messageId || !message.cards) return message;
    return {
      ...message,
      cards: message.cards.map((card) => (card.id === cardId ? { ...card, applyState } : card)),
    };
  });
}

export function aiReducer(state: AIState, action: AIAction): AIState {
  switch (action.type) {
    case 'ai/bootstrap':
      return {
        ...state,
        messages: [buildWelcomeMessage(action.project)],
        isTyping: false,
        pendingDiff: null,
        undo: null,
      };
    case 'ai/hydrate':
      return {
        ...state,
        messages: trimMessages(action.messages),
        providerId: action.providerId,
        providerMode: action.providerId === 'demo' ? 'demo' : 'live',
        config: action.config,
      };
    case 'ai/addMessage':
      return { ...state, messages: trimMessages([...state.messages, action.message]) };
    case 'ai/setTyping':
      return action.typing === state.isTyping ? state : { ...state, isTyping: action.typing };
    case 'ai/setProvider':
      return state.providerId === action.providerId
        ? state
        : { ...state, providerId: action.providerId, providerMode: action.providerId === 'demo' ? 'demo' : 'live' };
    case 'ai/setConfig':
      return { ...state, config: action.config };
    case 'ai/setNotice':
      return { ...state, notice: action.notice };
    case 'ai/openDiff':
      return {
        ...state,
        pendingDiff: action.pending,
        messages: patchCard(state.messages, action.pending.messageId, action.pending.cardId, 'previewing'),
      };
    case 'ai/closeDiff': {
      if (!state.pendingDiff) return state;
      const { messageId, cardId } = state.pendingDiff;
      return {
        ...state,
        pendingDiff: null,
        messages: patchCard(state.messages, messageId, cardId, action.applyState),
      };
    }
    case 'ai/updateCardState':
      return {
        ...state,
        messages: patchCard(state.messages, action.messageId, action.cardId, action.applyState),
      };
    case 'ai/markApplied':
      return {
        ...state,
        pendingDiff: null,
        undo: action.undo,
        messages: patchCard(state.messages, action.undo.messageId, action.undo.cardId, 'applied'),
      };
    case 'ai/clearUndo':
      return state.undo ? { ...state, undo: null } : state;
    case 'ai/clear':
      return { ...state, messages: action.messages, isTyping: false, pendingDiff: null, notice: null };
    default:
      return state;
  }
}

export const aiStore = createStore<AIState, AIAction>('ai', aiReducer, initialAIState);

/** 便捷：取某条消息里的某张卡片（用于打开 Diff 时回填） */
export function findCard(messages: ChatMessage[], messageId: string, cardId: string) {
  const message = messages.find((item) => item.id === messageId);
  return message?.cards?.find((card) => card.id === cardId);
}

/** 待应用的操作数量（UI 用） */
export function countOps(ops: AnyDiffOp[]): number {
  return ops.length;
}
