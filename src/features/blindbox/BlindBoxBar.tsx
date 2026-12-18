import { useEffect, useState } from 'react';
import { useStoreSelector } from '../../store/hooks';
import {
  abortBlindBox,
  blindBoxStore,
  requestHint,
  resumeBlindBox,
  setDrawerOpen,
  suspendBlindBox,
} from '../../store/blindBoxStore';
import { simStore } from '../../store/simStore';
import { seedToHex } from '../../faults/rng';

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/**
 * 盲盒状态条：只显示「训练中 / 用时 / 提示级别 / seed」，
 * 不显示类别、地址、参数（静默约束 F-03）。
 */
export function BlindBoxBar({ isMobile = false }: { isMobile?: boolean }) {
  const session = useStoreSelector(blindBoxStore, (state) => state.session);
  const simStatus = useStoreSelector(simStore, (state) => state.status);
  const [tick, setTick] = useState(() => Date.now());
  const [confirmingAbort, setConfirmingAbort] = useState(false);

  useEffect(() => {
    if (!session) return;
    const timer = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [session]);

  // 急停 → 挂起；解除急停 → 自动恢复（不判失败、不扣时间）
  useEffect(() => {
    if (!session) return;
    if (simStatus === 'estopped' && session.status === 'active') suspendBlindBox('急停锁存，训练已挂起');
    if (simStatus !== 'estopped' && session.status === 'suspended') resumeBlindBox();
  }, [simStatus, session]);

  if (!session) return null;

  const running = session.status === 'active' || session.status === 'suspended';
  if (!running) return null;

  const elapsed = new Date(tick).getTime() - new Date(session.startedAt).getTime() - session.metrics.pausedMs;
  const suspended = session.status === 'suspended';
  const hintLabel = session.hintLevelUsed > 0 ? `L${session.hintLevelUsed}` : 'L0';

  return (
    <div className={`lm-blindbox-bar${suspended ? ' is-suspended' : ''}`} role="status" aria-live="polite">
      <span className="lm-blindbox-bar__marker" aria-hidden="true" />
      <span className="lm-blindbox-bar__text">
        盲盒训练中 · <span className="lm-blindbox-bar__mono">{formatElapsed(elapsed)}</span> · 提示{' '}
        {session.hintLevelUsed}/3
      </span>
      <span className="lm-blindbox-bar__seed" title="种子用于复现同一次抽题（不含答案）">
        seed {seedToHex(session.seed)}
      </span>
      {suspended ? <span className="lm-blindbox-bar__paused">已暂停（急停中）</span> : null}
      <div className="lm-blindbox-bar__actions">
        <button
          type="button"
          className="lm-btn lm-btn--secondary lm-btn--sm"
          onClick={requestHint}
          disabled={session.hintLevelUsed >= 3}
          title="学生主动求助才会升级提示（L1 → L2 → L3），每级一次"
        >
          提示 <span className="lm-blindbox-bar__level">{hintLabel}</span>
        </button>
        <button
          type="button"
          className="lm-btn lm-btn--primary lm-btn--sm"
          onClick={() => setDrawerOpen(true)}
          disabled={isMobile}
          title={isMobile ? '根因提交请在电脑端完成，手机端可参与控制 / 强制 / 急停' : '打开教练抽屉提交根因'}
        >
          提交根因
        </button>
        {confirmingAbort ? (
          <>
            <button
              type="button"
              className="lm-btn lm-btn--danger lm-btn--sm"
              onClick={() => {
                setConfirmingAbort(false);
                abortBlindBox();
              }}
            >
              确认中止
            </button>
            <button type="button" className="lm-btn lm-btn--ghost lm-btn--sm" onClick={() => setConfirmingAbort(false)}>
              取消
            </button>
          </>
        ) : (
          <button type="button" className="lm-btn lm-btn--ghost lm-btn--sm" onClick={() => setConfirmingAbort(true)}>
            中止
          </button>
        )}
      </div>
    </div>
  );
}

export default BlindBoxBar;
