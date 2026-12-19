import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Panel from '../../components/layout/Panel';
import { IconCopilot } from '../../components/icons';
import type { AIDiff, AIIntent, AIProviderConfig, ChatMessage, DiagnosisCard } from '../../types';
import { SIM_STATUS_LABELS } from '../../constants/addresses';
import { useLocalizeAddressText } from '../../hooks/useAddressDisplay';
import { useStoreSelector } from '../../store/hooks';
import { aiStore } from '../../store/aiStore';
import { projectStore } from '../../store/projectStore';
import { simStore } from '../../store/simStore';
import { tutorStore } from '../../store/tutorStore';
import { blindBoxStore, hydrateBlindBox } from '../../store/blindBoxStore';
import { formatClock } from '../../utils/time';
import { AICardView } from './cards';
import BlindBoxDrawer from '../blindbox/BlindBoxDrawer';
import ContextBar from './ContextBar';
import PromptBar, { type QuickPrompt } from './PromptBar';
import ProviderSettings from './ProviderSettings';
import '../tutor/tutor.css';
import './copilot.css';

/**
 * 体积预算：Diff 预览、AI Provider 与「教 AI」都按需加载，避免打进主包。
 * - `import('../../components/diff/DiffPreviewModal')` → 独立 chunk
 * - `import('../../ai')`（Provider 注册表 / 剧本 / 规则适配）→ 独立 chunk
 * - `import('../tutor/TutorPanel')`（反向苏格拉底导师）→ 独立 chunk
 */
const DiffPreviewModal = lazy(() => import('../../components/diff/DiffPreviewModal'));
const TutorPanel = lazy(() => import('../tutor/TutorPanel'));

async function ai(): Promise<typeof import('../../ai')> {
  return import('../../ai');
}

const KEY_SOURCE_LABEL: Record<'runtime' | 'build' | 'none', string> = {
  runtime: '本机填写',
  build: '构建内置',
  none: '未配置（演示）',
};

const MAX_INPUT = 800;

const PROVIDER_LABEL: Record<string, string> = {
  demo: '演示模式',
  'openai-compatible': 'OpenAI 兼容',
  'rule-engine': '规则引擎',
};

function MessageBubble({
  message,
  onOpenDiff,
  onLocate,
}: {
  message: ChatMessage;
  onOpenDiff: (messageId: string, cardId: string, diff: AIDiff) => void;
  onLocate: (card: DiagnosisCard) => void;
}) {
  const isUser = message.role === 'user';
  const providerLabel = PROVIDER_LABEL[message.providerId ?? 'demo'] ?? '演示模式';
  const localize = useLocalizeAddressText();

  return (
    <div className={`lm-msg lm-msg--${message.role}`}>
      <div className="lm-msg__bubble">
        {!isUser ? (
          <span className="lm-msg__avatar" aria-hidden="true">
            <IconCopilot size={14} />
          </span>
        ) : null}
        <div className="lm-msg__main">
          <div className="lm-msg__content">
            {message.content.split('\n').map((line, lineIndex) => (
              <p key={`${message.id}-${lineIndex}`} className="lm-msg__line">
                {line ? (isUser ? line : localize(line)) : '\u00a0'}
              </p>
            ))}
          </div>

          {message.degraded ? (
            <div className="lm-msg__degraded">
              已降级到演示模式：{message.degraded.reason}
            </div>
          ) : null}

          {message.cards && message.cards.length > 0 ? (
            <div className="lm-msg__cards">
              {message.cards.map((card) => (
                <AICardView
                  key={card.id}
                  card={card}
                  callbacks={{
                    onOpenDiff: (diff) => onOpenDiff(message.id, card.id, diff),
                    onLocate,
                  }}
                />
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <div className="lm-msg__meta">
        {!isUser ? (
          <>
            <span className={`lm-msg__provider lm-msg__provider--${message.providerId ?? 'demo'}`}>{providerLabel}</span>
            {message.contextRef ? (
              <span className="lm-msg__ctx">
                上下文 {message.contextRef.rungCount} 梯级 / {message.contextRef.variableCount} 变量 / 仿真
                {SIM_STATUS_LABELS[message.contextRef.simStatus]}
                {message.contextRef.focusRungId ? ' · 聚焦梯级' : ''}
              </span>
            ) : null}
          </>
        ) : (
          <span>我</span>
        )}
        <span className="lm-msg__time">{formatClock(message.createdAt)}</span>
      </div>
    </div>
  );
}

/** 右下窗口：AI Copilot 对话（阶段 3：快捷指令 + 上下文条 + 结构化卡片 + Diff） */
export function CopilotPanel() {
  const messages = useStoreSelector(aiStore, (state) => state.messages);
  const isTyping = useStoreSelector(aiStore, (state) => state.isTyping);
  const providerId = useStoreSelector(aiStore, (state) => state.providerId);
  const config = useStoreSelector(aiStore, (state) => state.config);
  const notice = useStoreSelector(aiStore, (state) => state.notice);
  const pendingDiff = useStoreSelector(aiStore, (state) => state.pendingDiff);
  const undo = useStoreSelector(aiStore, (state) => state.undo);

  const project = useStoreSelector(projectStore, (state) => state.project);
  const selectedRungId = useStoreSelector(projectStore, (state) => state.selectedRungId);
  const simStatus = useStoreSelector(simStore, (state) => state.status);
  const copilotMode = useStoreSelector(tutorStore, (state) => state.mode);
  const blindBoxSession = useStoreSelector(blindBoxStore, (state) => state.session);

  const [input, setInput] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const stickRef = useRef(true);
  const [atBottom, setAtBottom] = useState(true);

  const keySource = config.keySource ?? 'none';
  const lastSnapshot = messages[messages.length - 1]?.contextRef;

  useEffect(() => {
    let dispose: (() => void) | undefined;
    void ai().then((module) => {
      dispose = module.bootstrapCopilot();
    });
    return () => dispose?.();
  }, []);

  // 移动端可能没进过「仿真」Tab，这里补一次盲盒会话恢复，保证「盲盒教练」直接可用
  useEffect(() => {
    hydrateBlindBox();
  }, []);

  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => aiStore.dispatch({ type: 'ai/clearUndo' }), 10000);
    return () => window.clearTimeout(timer);
  }, [undo]);

  const scrollToBottom = () => {
    const node = listRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  };

  useEffect(() => {
    if (stickRef.current) scrollToBottom();
  }, [messages, isTyping]);

  const send = (text: string, intent: AIIntent = 'chat') => {
    void ai().then((module) => module.sendCopilotMessage(text, intent));
    setInput('');
    stickRef.current = true;
    setAtBottom(true);
  };

  const handleQuick = (prompt: QuickPrompt) => {
    if (isTyping) return;
    send(prompt.text, prompt.intent);
  };

  const providerBadge =
    providerId === 'demo'
      ? { tone: 'primary' as const, text: '演示模式' }
      : keySource === 'none'
        ? { tone: 'warning' as const, text: '无 Key · 自动演示' }
        : { tone: 'success' as const, text: `接口已就绪 · ${KEY_SOURCE_LABEL[keySource]}` };

  return (
    <Panel
      className="lm-panel--copilot"
      title="AI Copilot"
      hint="对话式生成 / 诊断 / 改写"
      actions={
        <>
          <Badge tone={providerBadge.tone} dot>
            {providerBadge.text}
          </Badge>
          <select
            className="lm-copilot__provider"
            aria-label="选择 AI Provider"
            value={providerId}
            disabled={isTyping}
            onChange={(event) => {
              const next = event.target.value as 'demo' | 'openai-compatible';
              void ai().then((module) => module.selectProvider(next));
            }}
          >
            <option value="demo">演示模式</option>
            <option value="openai-compatible">OpenAI 兼容接口</option>
          </select>
          <button
            type="button"
            className="lm-btn lm-btn--ghost lm-btn--sm"
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen((open) => !open)}
          >
            设置
          </button>
          {copilotMode === 'qa' ? (
            <button
              type="button"
              className="lm-btn lm-btn--ghost lm-btn--sm"
              onClick={() => void ai().then((module) => module.clearConversation())}
            >
              清空
            </button>
          ) : null}
        </>
      }
      footer={
        <div className="lm-copilot__footer">
          <span className={`lm-copilot__key lm-copilot__key--${keySource}`}>
            Key：{KEY_SOURCE_LABEL[keySource]}
          </span>
          <span className="lm-copilot__footer-hint">
            {providerId === 'demo'
              ? '演示模式完全离线：剧本 + 7 条规则 + ST 生成器，不发起任何网络请求'
              : '请求失败 / 超时 / 断网会自动回退演示模式'}
          </span>
        </div>
      }
    >
      <div className="lm-copilot">
        <div className="lm-copilot__mode" role="tablist" aria-label="Copilot 模式">
          <button
            type="button"
            role="tab"
            aria-selected={copilotMode === 'qa'}
            className={`lm-copilot__mode-btn${copilotMode === 'qa' ? ' is-active' : ''}`}
            onClick={() => tutorStore.dispatch({ type: 'tutor/setMode', mode: 'qa' })}
          >
            问 AI
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={copilotMode === 'tutor'}
            className={`lm-copilot__mode-btn${copilotMode === 'tutor' ? ' is-active' : ''}`}
            onClick={() => tutorStore.dispatch({ type: 'tutor/setMode', mode: 'tutor' })}
          >
            教 AI
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={copilotMode === 'blindbox'}
            className={`lm-copilot__mode-btn${copilotMode === 'blindbox' ? ' is-active' : ''}`}
            onClick={() => tutorStore.dispatch({ type: 'tutor/setMode', mode: 'blindbox' })}
          >
            盲盒教练
          </button>
        </div>

        {copilotMode === 'tutor' ? (
          <Suspense fallback={<div className="lm-copilot__mode-loading">正在加载「教 AI」…</div>}>
            <TutorPanel />
          </Suspense>
        ) : copilotMode === 'blindbox' ? (
          blindBoxSession ? (
            <BlindBoxDrawer variant="inline" />
          ) : (
            <div className="lm-copilot__mode-loading">
              尚未开启故障盲盒：先在「仿真」区点「故障盲盒」开始一次排障训练，教练追问会显示在这里。
            </div>
          )
        ) : (
          <>
        <PromptBar disabled={isTyping} onSend={handleQuick} />
        <ContextBar project={project} simStatus={simStatus} selectedRungId={selectedRungId} snapshot={lastSnapshot} />

        {notice ? (
          <div className={`lm-copilot__notice lm-copilot__notice--${notice.tone}`} role="status">
            <span>{notice.text}</span>
            <button
              type="button"
              className="lm-copilot__notice-close"
              aria-label="关闭提示"
              onClick={() => aiStore.dispatch({ type: 'ai/setNotice', notice: null })}
            >
              ×
            </button>
          </div>
        ) : null}

        {undo ? (
          <div className="lm-copilot__undo" role="status">
            <span>已应用「{undo.title}」</span>
            <button
              type="button"
              className="lm-btn lm-btn--secondary lm-btn--sm"
              onClick={() => void ai().then((module) => module.undoLastApply())}
            >
              撤销
            </button>
          </div>
        ) : null}

        {settingsOpen ? (
          <ProviderSettings
            config={config}
            onChange={(patch: Partial<AIProviderConfig>) => {
              void ai().then((module) => module.updateProviderConfig(patch));
            }}
            onClose={() => setSettingsOpen(false)}
          />
        ) : null}

        <div
          className="lm-copilot__messages"
          ref={listRef}
          onScroll={() => {
            const node = listRef.current;
            if (!node) return;
            const near = node.scrollHeight - node.scrollTop - node.clientHeight < 24;
            stickRef.current = near;
            setAtBottom(near);
          }}
        >
          {messages.map((message) => (
            <MessageBubble
              key={message.id}
              message={message}
              onOpenDiff={(messageId, cardId, diff) => {
                void ai().then((module) => module.openDiffPreview(diff, messageId, cardId));
              }}
              onLocate={(card) => {
                void ai().then((module) => module.locateCard(card));
              }}
            />
          ))}

          {isTyping ? (
            <div className="lm-msg lm-msg--assistant">
              <div className="lm-msg__bubble">
                <span className="lm-msg__avatar" aria-hidden="true">
                  <IconCopilot size={14} />
                </span>
                <div className="lm-msg__typing" aria-label="正在生成">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
              <div className="lm-msg__meta">生成中…</div>
            </div>
          ) : null}

          {!atBottom ? (
            <button
              type="button"
              className="lm-copilot__jump"
              onClick={() => {
                stickRef.current = true;
                setAtBottom(true);
                scrollToBottom();
              }}
            >
              回到底部 ↓
            </button>
          ) : null}
        </div>

        <form
          className="lm-copilot__composer"
          onSubmit={(event) => {
            event.preventDefault();
            if (isTyping) return;
            send(input);
          }}
        >
          <textarea
            className="lm-copilot__input"
            value={input}
            rows={2}
            maxLength={MAX_INPUT}
            placeholder="描述你的梯形图需求，Enter 发送 / Shift+Enter 换行"
            aria-label="Copilot 输入框"
            onChange={(event) => setInput(event.target.value.slice(0, MAX_INPUT))}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (!isTyping) send(input);
              }
            }}
          />
          <div className="lm-copilot__composer-side">
            <span className={`lm-copilot__count${input.length > MAX_INPUT - 60 ? ' is-near' : ''}`}>
              {input.length}/{MAX_INPUT}
            </span>
            <Button type="submit" size="sm" variant="primary" disabled={!input.trim() || isTyping}>
              {isTyping ? '生成中' : '发送'}
            </Button>
          </div>
        </form>
          </>
        )}
      </div>

      {pendingDiff ? (
        <Suspense fallback={null}>
          <DiffPreviewModal
            diff={pendingDiff.diff}
            project={project}
            onCancel={() => {
              void ai().then((module) => module.closeDiffPreview('rejected'));
            }}
            onApply={(ops) => {
              void ai().then((module) =>
                module.confirmApplyDiff(pendingDiff.diff, ops, pendingDiff.messageId, pendingDiff.cardId),
              );
            }}
          />
        </Suspense>
      ) : null}
    </Panel>
  );
}

export default CopilotPanel;
