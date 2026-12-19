import type { CoachTurn } from '../../types/faults';
import { useFormatAddress } from '../../hooks/useAddressDisplay';
import { noteObserve } from '../../store/blindBoxStore';

function formatCiteValue(value: boolean | number): string {
  if (typeof value === 'boolean') return value ? 'ON' : 'OFF';
  return `${Math.round(value)}ms`;
}

interface CoachTurnItemProps {
  turn: CoachTurn;
  index: number;
}

/**
 * 教练卡 / 学生气泡。
 * 卡上没有「应用 / 一键修复 / 采纳」按钮 —— 教练只引导观测，不产出修复补丁。
 */
export function CoachTurnItem({ turn, index }: CoachTurnItemProps) {
  const format = useFormatAddress();
  if (turn.role === 'student') {
    return (
      <div className="lm-coach-student" aria-label={`学生第 ${index + 1} 轮`}>
        {turn.text}
      </div>
    );
  }

  return (
    <article className="lm-coach-card" aria-label={`排障教练第 ${index + 1} 轮`}>
      <header className="lm-coach-card__head">
        <span className="lm-coach-card__who">排障教练 · 本地教练（规则式）</span>
        {turn.hintLevel > 0 ? <span className="lm-coach-card__level">L{turn.hintLevel} 提示</span> : null}
      </header>
      <p className="lm-coach-card__body">{turn.text}</p>
      {turn.cites.length > 0 ? (
        <div className="lm-coach-card__cites">
          {turn.cites.map((cite) => (
            <button
              key={`${cite.address}-${cite.scanCount}`}
              type="button"
              className={`lm-coach-chip${cite.key ? ' is-key' : ''}`}
              title="定位到变量表"
              onClick={() => noteObserve(cite.address)}
            >
              {format(cite.address)} = {formatCiteValue(cite.value)} · #{cite.scanCount}
            </button>
          ))}
        </div>
      ) : null}
      {turn.question ? <p className="lm-coach-card__question">{turn.question}</p> : null}
    </article>
  );
}

export default CoachTurnItem;
