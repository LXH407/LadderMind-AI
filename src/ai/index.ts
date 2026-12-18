/**
 * AI Copilot 编排层（UI 唯一入口）。
 *
 * 流程：采集上下文 → 写用户消息 → 解析 Provider（无 Key/异常自动回退演示）
 * → 写助手消息（正文 + 0~3 张卡片）→ 失败时标注降级原因，绝不白屏。
 */
import type { AIContextRef, AIProviderConfig, AIIntent, ChatMessage } from '../types';
import { aiStore } from '../store/aiStore';
import { projectStore } from '../store/projectStore';
import { simStore } from '../store/simStore';
import { createId } from '../utils/id';
import { nowIso } from '../utils/time';
import { buildContext } from './contextBuilder';
import { initAIChatPersistence } from './chatPersistence';
import { buildWelcomeMessage } from './demoReplies';
import { AIProviderError, trimHistory, type AIRequest, type AIResponse } from './provider';
import { getAIProvider, resolveProvider } from './registry';
import { resolveCredentials, withResolvedKeySource } from './keyResolver';

export { AIProviderError } from './provider';
export type { AIRequest, AIResponse, AIProvider, AIProviderRegistry } from './provider';
export { buildContext } from './contextBuilder';
export { createDiff, applyOpsToProject, normalizeOps, normalizeDiff, computeStats, isDiffStale, diffOpKey } from './diffBuilder';
export { runProjectRules, ruleIssueToCard, ruleIssuesToCards, countBySeverity, LEVEL_LABELS } from './rulesAdapter';
export { generateSt } from './stGenerator';
export { describeElement, describeRungElements, describeRungLine, rungToLines } from './ladderText';
export { initAIChatPersistence, loadPersistedChat, loadPersistedAISettings } from './chatPersistence';
export { DEFAULT_AI_CONFIG, resolveCredentials, keySourceLabel, keySourceHint, withResolvedKeySource } from './keyResolver';
export { getAIProvider, listAIProviders, getProvider, listProviders, getDefaultProvider, getProviderCapabilityLabel, resolveProvider, registerProvider } from './registry';
export {
  confirmApplyDiff,
  closeDiffPreview,
  locateCard,
  locateRung,
  openDiffPreview,
  undoLastApply,
} from './applyDiff';

let controller: AbortController | null = null;

/** 从会话历史里提取给模型的纯文本（最近 8 条） */
function historyOf(messages: ChatMessage[]): Array<{ role: 'user' | 'assistant'; content: string }> {
  return trimHistory(
    messages.map((message) => ({
      role: message.role === 'system' ? ('system' as const) : message.role,
      content: message.content,
    })),
  );
}

function snapshotRef(): AIContextRef {
  const project = projectStore.getState().project;
  return {
    rungCount: project.rungs.length,
    variableCount: project.variables.length,
    simStatus: simStore.getState().status,
    focusRungId: projectStore.getState().selectedRungId,
  };
}

/**
 * 发送一条 Copilot 消息。
 * @param text 用户输入或快捷指令文案
 * @param intent 快捷指令对应的意图；自由输入默认 chat（由演示剧本按关键词再判定）
 */
export async function sendCopilotMessage(text: string, intent: AIIntent = 'chat'): Promise<void> {
  const content = text.trim();
  if (!content) return;
  const state = aiStore.getState();
  if (state.isTyping) return;

  const project = projectStore.getState().project;
  const sim = simStore.getState();
  const focusRungId = projectStore.getState().selectedRungId;
  const { payload, ref } = buildContext({ project, sim, focusRungId, intent });

  aiStore.dispatch({
    type: 'ai/addMessage',
    message: {
      id: createId('msg'),
      role: 'user',
      content,
      createdAt: nowIso(),
      status: 'complete',
      contextRef: ref,
    },
  });
  aiStore.dispatch({ type: 'ai/setTyping', typing: true });

  const config = withResolvedKeySource(state.config);
  if (config !== state.config) aiStore.dispatch({ type: 'ai/setConfig', config });

  const { provider, fallbackReason } = resolveProvider(config, state.providerId);
  if (fallbackReason) {
    aiStore.dispatch({ type: 'ai/setNotice', notice: { tone: 'warning', text: fallbackReason } });
  } else {
    aiStore.dispatch({ type: 'ai/setNotice', notice: null });
  }

  controller?.abort();
  controller = new AbortController();
  const request: AIRequest = {
    intent,
    text: content,
    context: payload,
    history: historyOf(aiStore.getState().messages),
    signal: controller.signal,
  };

  const appendAssistant = (response: AIResponse, degraded?: { reason: string; fallbackProviderId: string }) => {
    aiStore.dispatch({
      type: 'ai/addMessage',
      message: {
        id: createId('msg'),
        role: 'assistant',
        content: response.reply,
        createdAt: nowIso(),
        providerId: response.providerId,
        cards: response.cards.length > 0 ? response.cards : undefined,
        contextRef: ref,
        status: 'complete',
        degraded,
      },
    });
  };

  try {
    const response = await provider.respond(request, config);
    appendAssistant(response, undefined);
  } catch (error) {
    if (error instanceof AIProviderError && error.code === 'aborted') {
      aiStore.dispatch({ type: 'ai/setTyping', typing: false });
      return;
    }
    const reason =
      error instanceof AIProviderError
        ? error.message
        : error instanceof Error
          ? error.message
          : '未知错误';
    const demo = getAIProvider('demo');
    if (!demo) {
      aiStore.dispatch({
        type: 'ai/addMessage',
        message: {
          id: createId('msg'),
          role: 'assistant',
          content: `生成失败：${reason}。当前没有可用的演示 Provider，请刷新页面重试。`,
          createdAt: nowIso(),
          status: 'error',
          contextRef: ref,
        },
      });
    } else {
      try {
        const fallback = await demo.respond(request, config);
        appendAssistant(fallback, { reason, fallbackProviderId: 'demo' });
        aiStore.dispatch({
          type: 'ai/setNotice',
          notice: { tone: 'warning', text: `${reason}，本条已由演示模式接管。` },
        });
      } catch {
        aiStore.dispatch({
          type: 'ai/addMessage',
          message: {
            id: createId('msg'),
            role: 'assistant',
            content: `生成失败：${reason}。演示模式也未能生成回复，请稍后重试。`,
            createdAt: nowIso(),
            status: 'error',
            contextRef: ref,
          },
        });
      }
    }
  } finally {
    aiStore.dispatch({ type: 'ai/setTyping', typing: false });
  }
}

/** 取消正在生成的请求（清空对话 / 卸载时调用） */
export function cancelCopilotRequest(): void {
  controller?.abort();
  controller = null;
  if (aiStore.getState().isTyping) aiStore.dispatch({ type: 'ai/setTyping', typing: false });
}

/** 清空对话（只清 aiStore，不动项目） */
export function clearConversation(): void {
  cancelCopilotRequest();
  const project = projectStore.getState().project;
  aiStore.dispatch({ type: 'ai/clear', messages: [buildWelcomeMessage(project)] });
}

/** 切换 Provider（立即生效并写入 settings） */
export function selectProvider(providerId: 'demo' | 'openai-compatible'): void {
  aiStore.dispatch({ type: 'ai/setProvider', providerId });
  const config = withResolvedKeySource(aiStore.getState().config);
  aiStore.dispatch({ type: 'ai/setConfig', config });
  const credentials = resolveCredentials(config);
  const notice =
    providerId === 'openai-compatible' && credentials.source === 'none'
      ? { tone: 'warning' as const, text: '未配置 API Key，已自动使用演示模式；在设置里填入 Key 后即可调用真实接口。' }
      : null;
  aiStore.dispatch({ type: 'ai/setNotice', notice });
}

/** 更新 Provider 配置（apiKey 只留在内存） */
export function updateProviderConfig(patch: Partial<AIProviderConfig>): void {
  const next = withResolvedKeySource({ ...aiStore.getState().config, ...patch });
  aiStore.dispatch({ type: 'ai/setConfig', config: next });
}

/** UI 挂载时调用一次：回填会话与配置 */
export function bootstrapCopilot(): () => void {
  initAIChatPersistence();
  return () => cancelCopilotRequest();
}

/** 上下文条快照（无消息时用实时值） */
export function currentContextRef(): AIContextRef {
  return snapshotRef();
}
