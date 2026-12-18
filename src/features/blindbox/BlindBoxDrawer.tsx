import { useEffect, useRef, useState } from 'react';
import { useStoreSelector } from '../../store/hooks';
import { askCoach, blindBoxStore, requestHint, setDrawerOpen } from '../../store/blindBoxStore';
import { simStore } from '../../store/simStore';
import { remoteStore } from '../../store/remoteStore';
import CoachTurnItem from './CoachCard';
import RootCauseForm from './RootCauseForm';
import './blindbox.css';

const QUICK_ASKS = ['我看到了：', '为什么输出不亮？', '给我一个观测方向'];

interface BlindBoxDrawerProps {
  /**
   * float：仿真区右下浮层（桌面）；
   * inline：挂进 Copilot 对话流（复用同一套教练卡，移动端也能用）。
   */
  variant?: 'float' | 'inline';
}

/**
 * 盲盒教练：教练追问 + 根因提交。
 * 同一份实现同时用于「仿真区浮动抽屉」与「Copilot 对话流内联」，
 * 保证两处教练卡（CoachCard）的文案、引用与判定完全一致。
 */
export function BlindBoxDrawer({ variant = 'float' }: BlindBoxDrawerProps) {
  const session = useStoreSelector(blindBoxStore, (state) => state.session);
  const open = useStoreSelector(blindBoxStore, (state) => state.drawerOpen);
  const notice = useStoreSelector(blindBoxStore, (state) => state.notice);
  const scanCount = useStoreSelector(simStore, (state) => state.scanCount);
  const estopLatched = useStoreSelector(remoteStore, (state) => state.estop.latched);
  const [draft, setDraft] = useState('');
  const [showForm, setShowForm] = useState(false);
  const threadRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if ((open || variant === 'inline') && session) threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight });
  }, [open, variant, session?.coachTurns.length, session]);

  if (!session) return null;
  if (variant === 'float' && !open) return null;

  const send = () => {
    if (!draft.trim()) return;
    askCoach(draft);
    setDraft('');
  };

  return (
    <aside
      className={`lm-blindbox-drawer${variant === 'inline' ? ' lm-blindbox-drawer--inline' : ''}${estopLatched ? ' is-estop' : ''}`}
      aria-label="排障教练"
    >
      <header className="lm-blindbox-drawer__head">
        <div>
          <strong>排障教练</strong>
          <span className="lm-blindbox-drawer__meta">本地教练（规则式） · 扫描 #{scanCount}</span>
        </div>
        {variant === 'float' ? (
          <button
            type="button"
            className="lm-blindbox-drawer__close"
            aria-label="收起教练抽屉"
            onClick={() => setDrawerOpen(false)}
          >
            ×
          </button>
        ) : null}
      </header>

      {notice ? <p className="lm-blindbox-drawer__notice">{notice}</p> : null}

      <div className="lm-blindbox-drawer__thread" ref={threadRef}>
        {session.coachTurns.map((turn, index) => (
          <CoachTurnItem key={turn.id} turn={turn} index={index} />
        ))}
      </div>

      <div className="lm-blindbox-drawer__quick">
        {QUICK_ASKS.map((text) => (
          <button
            key={text}
            type="button"
            className="lm-blindbox-drawer__chip"
            onClick={() => setDraft((current) => (current ? current : text))}
          >
            {text}
          </button>
        ))}
      </div>

      <div className="lm-blindbox-drawer__input">
        <textarea
          value={draft}
          rows={2}
          maxLength={200}
          placeholder="用你自己的话描述现象，教练只追问、不给答案"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              send();
            }
          }}
        />
        <div className="lm-blindbox-drawer__input-actions">
          <button type="button" className="lm-btn lm-btn--secondary lm-btn--sm" onClick={requestHint}>
            提示
          </button>
          <button type="button" className="lm-btn lm-btn--primary lm-btn--sm" onClick={send}>
            发送
          </button>
        </div>
      </div>

      <div className="lm-blindbox-drawer__footer">
        <button
          type="button"
          className={`lm-btn lm-btn--sm ${showForm ? 'lm-btn--secondary' : 'lm-btn--primary'}`}
          onClick={() => setShowForm((value) => !value)}
        >
          {showForm ? '收起根因表单' : '提交根因'}
        </button>
      </div>

      {showForm ? <RootCauseForm /> : null}
    </aside>
  );
}

export default BlindBoxDrawer;
