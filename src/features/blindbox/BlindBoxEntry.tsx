import { useEffect, useMemo, useState } from 'react';
import type { FaultCategory } from '../../types/faults';
import { useStoreSelector } from '../../store/hooks';
import { blindBoxAvailability, blindBoxStore, startBlindBox } from '../../store/blindBoxStore';
import { hasFaultSpec } from '../../faults/registry';
import { projectStore } from '../../store/projectStore';
import { simStore } from '../../store/simStore';

interface BlindBoxEntryProps {
  /** 桌面端可开启；手机端出入口禁用（训练入口只在电脑端） */
  isMobile: boolean;
}

/**
 * 演示 / 回归用固定抽题：?blindboxSeed=12345&blindboxFault=timer-reset
 * 只影响抽题输入，不改变判定逻辑（9.4 演示脚本要求 seed 可复现）。
 */
function readDemoPick(): { seed?: number; category?: FaultCategory } {
  if (typeof window === 'undefined') return {};
  const params = new URLSearchParams(window.location.search);
  const seedRaw = Number(params.get('blindboxSeed'));
  const faultRaw = params.get('blindboxFault') ?? '';
  const seed = Number.isFinite(seedRaw) && seedRaw > 0 ? Math.floor(seedRaw) : undefined;
  const category = hasFaultSpec(faultRaw) ? faultRaw : undefined;
  return { seed, category };
}

/**
 * 仿真区「故障盲盒」按钮。
 * 静默约束：开启后按钮不再出现「故障」二字（状态条只显示训练中/提示级别/seed）。
 */
export function BlindBoxEntry({ isMobile }: BlindBoxEntryProps) {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const sim = useStoreSelector(simStore, (state) => state);
  const session = useStoreSelector(blindBoxStore, (state) => state.session);
  const [confirming, setConfirming] = useState(false);
  const [hint, setHint] = useState('');

  const active = Boolean(session && (session.status === 'active' || session.status === 'suspended'));
  const availability = useMemo(
    () => blindBoxAvailability(project, sim),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, sim.plcMode, sim.status, session?.status],
  );

  useEffect(() => {
    if (!confirming) return;
    const timer = window.setTimeout(() => setConfirming(false), 6000);
    return () => window.clearTimeout(timer);
  }, [confirming]);

  const disabled = isMobile || active || !availability.enabled;
  const title = isMobile
    ? '请在电脑端开启排障训练（手机端可参与控制 / 强制 / 急停）'
    : active
      ? '训练进行中'
      : availability.reason;

  const handleClick = () => {
    if (disabled) {
      setHint(title);
      window.setTimeout(() => setHint(''), 2400);
      return;
    }
    if (sim.status === 'running') {
      setConfirming(true);
      return;
    }
    startBlindBox(readDemoPick());
  };

  return (
    <div className="lm-blindbox-entry">
      {confirming ? (
        <div className="lm-blindbox-confirm" role="dialog" aria-label="确认开启排障训练">
          <span>将复位仿真并开始训练，继续？</span>
          <button
            type="button"
            className="lm-btn lm-btn--primary lm-btn--sm"
            onClick={() => {
              setConfirming(false);
              startBlindBox(readDemoPick());
            }}
          >
            继续
          </button>
          <button type="button" className="lm-btn lm-btn--ghost lm-btn--sm" onClick={() => setConfirming(false)}>
            取消
          </button>
        </div>
      ) : (
        <button
          type="button"
          className={`lm-blindbox-btn${active ? ' is-active' : ''}${disabled && !active ? ' is-disabled' : ''}`}
          aria-pressed={active}
          aria-disabled={disabled}
          title={title}
          onClick={handleClick}
        >
          {active ? '盲盒训练中' : '故障盲盒'}
        </button>
      )}
      {hint ? <span className="lm-blindbox-entry__hint">{hint}</span> : null}
    </div>
  );
}

export default BlindBoxEntry;
