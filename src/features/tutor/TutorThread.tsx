import { useState } from 'react';
import type { TutorSession, TutorTurn, UnderstandingVerdict } from '../../types';
import { LEVEL_LABELS, LEVEL_SYMBOLS, describeRef, worstLevel } from '../../ai/tutor';
import { formatClock } from '../../utils/time';

interface TutorThreadProps {
  session: TutorSession;
  onLocate: (rungIndex?: number | null) => void;
}

function LevelChip({ level }: { level: UnderstandingVerdict['level'] }) {
  return (
    <span className={`tutor-level tutor-level--${level}`}>
      <span aria-hidden="true">{LEVEL_SYMBOLS[level]}</span>
      {LEVEL_LABELS[level]}
    </span>
  );
}

function VerdictLine({ turn }: { turn: TutorTurn }) {
  const [open, setOpen] = useState(false);
  const verdicts = turn.verdicts ?? [];
  if (verdicts.length === 0) return null;
  const level = worstLevel(verdicts.map((verdict) => verdict.level));
  const missed = verdicts.filter((verdict) => verdict.level !== 'clear');
  const needsReview = verdicts.some((verdict) => verdict.needsReview) || level === 'skipped';

  return (
    <>
      <div className="tutor-verdict">
        <LevelChip level={level} />
        <span>{missed.length > 0 ? `${missed.length} 处没讲透` : '全部要点已覆盖'}</span>
        {needsReview ? <span className="tutor-verdict__review">需要复核</span> : null}
        {missed.length > 0 ? (
          <button type="button" className="tutor-verdict__toggle" onClick={() => setOpen((value) => !value)}>
            {open ? '收起' : '展开'}
          </button>
        ) : null}
      </div>
      {open ? (
        <div className="tutor-verdict-detail">
          {verdicts.map((verdict) => (
            <div key={verdict.pointId} className="tutor-verdict-row">
              <span className={`tutor-verdict-row__mark tutor-verdict-row__mark--${verdict.level}`}>
                {LEVEL_SYMBOLS[verdict.level]}
              </span>
              <span className="tutor-verdict-row__label">{verdict.label}</span>
              <span className="tutor-verdict-row__note">
                {verdict.note ?? ''}
                {verdict.rule.missingGroups.length > 0
                  ? `（缺 ${verdict.rule.missingGroups.length} 个要素）`
                  : ''}
              </span>
            </div>
          ))}
          <p className="tutor-verdict-detail__foot">
            判定由规则关键词给出；置信度低时会标「需要复核」，可点卡片里的「展开详情」查看依据。
          </p>
        </div>
      ) : null}
    </>
  );
}

/** 反向教学消息流：左 = AI 同学（白底描边），右 = 我（主色浅底） */
export function TutorThread({ session, onLocate }: TutorThreadProps) {
  const turns = session.turns;

  return (
    <div className="tutor-thread" role="log" aria-live="polite">
      {turns.map((turn) => {
        if (turn.role === 'peer') {
          const refs = turn.refs.filter((ref) => ref.kind !== 'rung' || ref.rungIndex);
          return (
            <div key={turn.id} className="tutor-bubble tutor-bubble--peer">
              <div className="tutor-bubble__meta">
                <span className="tutor-avatar" aria-hidden="true">
                  同
                </span>
                <span className="tutor-bubble__role">AI 同学 · 装糊涂中</span>
                {turn.probeLevel && /[？?]/.test(turn.content) ? (
                  <span className="tutor-level-chip">
                    {turn.probeLevel === 1 ? '① 澄清' : turn.probeLevel === 2 ? '② 反例' : '③ 边界'}
                  </span>
                ) : null}
                <span className="tutor-bubble__time">{formatClock(turn.createdAt)}</span>
              </div>
              <p className="tutor-bubble__text">{turn.content}</p>
              {refs.length > 0 ? (
                <div className="tutor-refs">
                  {refs.map((ref, index) => (
                    <button
                      key={`${turn.id}-ref-${index}`}
                      type="button"
                      className="tutor-ref-chip"
                      onClick={() => onLocate(ref.rungIndex ?? session.entry.rungIndex)}
                      title="点击定位到梯形图对应梯级"
                    >
                      {describeRef(ref)}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        }

        return (
          <div key={turn.id} className="tutor-turn tutor-turn--student">
            <div className="tutor-bubble tutor-bubble--student">
              <div className="tutor-bubble__meta tutor-bubble__meta--student">
                <span className="tutor-bubble__role">我 · 讲解者</span>
                <span className="tutor-bubble__time">{formatClock(turn.createdAt)}</span>
              </div>
              <p className="tutor-bubble__text">{turn.content}</p>
            </div>
            <VerdictLine turn={turn} />
          </div>
        );
      })}

      {session.turns.length === 0 ? (
        <p className="tutor-empty-line">还没有开始：先点「开始，我来解释」，我才会提第一个问题。</p>
      ) : null}
      {session.phase === 'converged' ? (
        <p className="tutor-empty-line">
          本次练习结束（
          {session.exitReason === 'completed'
            ? '要点讲清'
            : session.exitReason === 'max-rounds'
              ? '轮次用尽'
              : session.exitReason === 'aborted-by-student'
                ? '学生主动出卡'
                : session.exitReason === 'project-changed'
                  ? '梯形图已修改'
                  : session.exitReason === 'timeout'
                    ? '时间到'
                    : '已收敛'}
          ）。
        </p>
      ) : null}
    </div>
  );
}

export default TutorThread;
