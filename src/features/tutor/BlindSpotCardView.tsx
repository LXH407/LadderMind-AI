import { useState } from 'react';
import type { BlindSpotCard, TutorSession } from '../../types';
import { LEVEL_LABELS, LEVEL_SYMBOLS, blindSpotTitle } from '../../ai/tutor';

interface BlindSpotCardViewProps {
  card: BlindSpotCard;
  session?: TutorSession | null;
  onLocate: (rungIndex?: number | null) => void;
  onRetry: () => void;
  onExport: () => void;
}

function confidenceLabel(confidence: number): '高' | '中' | '低' {
  if (confidence >= 0.8) return '高';
  if (confidence >= 0.6) return '中';
  return '低';
}

/** 盲区卡 L1（消息流末尾）+ L2（内联展开） */
export function BlindSpotCardView({ card, session, onLocate, onRetry, onExport }: BlindSpotCardViewProps) {
  const [expanded, setExpanded] = useState(false);
  const confidence = confidenceLabel(card.confidence);
  const confidenceClass = confidence === '高' ? 'high' : confidence === '中' ? 'mid' : 'low';
  const occurrences = card.occurrences.length;

  return (
    <section className={`tutor-card tutor-card--${card.level}`} aria-label={`知识盲区：${card.tagLabel}`}>
      <header className="tutor-card__head">
        <span className="tutor-card__title">{blindSpotTitle(card)}</span>
        <span className={`tutor-level tutor-level--${card.level}`}>
          <span aria-hidden="true">{LEVEL_SYMBOLS[card.level]}</span>
          {LEVEL_LABELS[card.level]}
        </span>
        <span className={`tutor-confidence tutor-confidence--${confidenceClass}`}>置信度 {confidence}</span>
        {card.mode === 'scripted' ? <span className="tutor-card__mode">脚本</span> : null}
      </header>

      <div className="tutor-card__body">
        <blockquote className="tutor-quote">
          <span className="tutor-quote__label">你说：</span>
          {card.quote}
        </blockquote>

        {card.needsReview || confidence === '低' ? (
          <p className="tutor-card__review">置信度 {confidence} · 建议人工复核：判定只做关键词匹配，换个说法可能被漏判。</p>
        ) : null}

        {occurrences > 1 ? (
          <p className="tutor-card__repeat">
            同一知识点第 {occurrences} 次出现
            {occurrences >= 3 ? ' · 一直卡在这里' : ''}
            {card.missed[0] ? `；上次也略过了「${card.missed[0].label}」` : ''}
          </p>
        ) : null}

        <div>
          <p className="tutor-card__section">没讲透的地方</p>
          <ul className="tutor-missed">
            {card.missed.map((point) => (
              <li key={point.pointId}>
                <span className={`tutor-verdict-row__mark tutor-verdict-row__mark--${point.level}`} aria-hidden="true">
                  {LEVEL_SYMBOLS[point.level]}
                </span>
                <div className="tutor-missed__main">
                  <div className="tutor-missed__label">
                    {point.label}
                    <span className="tutor-missed__level">{LEVEL_LABELS[point.level]}</span>
                  </div>
                  <div className="tutor-missed__note">
                    {point.level === 'skipped' ? '未提及' : point.note}
                    {point.quote ? ` · 你说「${point.quote}」` : ''}
                  </div>
                  {expanded ? <div className="tutor-missed__correct">正确要点：{point.correctStatement}</div> : null}
                </div>
              </li>
            ))}
          </ul>
        </div>

        {card.covered.length > 0 ? (
          <div>
            <p className="tutor-card__section">已讲清</p>
            <ul className="tutor-covered">
              {card.covered.map((point) => (
                <li key={point.pointId}>
                  <span className="tutor-verdict-row__mark tutor-verdict-row__mark--clear" aria-hidden="true">
                    ✓
                  </span>
                  <span>{point.label}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {expanded ? (
          <div className="tutor-card__trail">
            <p className="tutor-card__section">本次追问轨迹</p>
            <ol>
              {(session?.turns ?? [])
                .filter((turn) => turn.role === 'peer')
                .slice(0, 4)
                .map((turn, index) => (
                  <li key={turn.id}>
                    <span className="tutor-trail__round">第 {index + 1} 问</span>
                    <span className="tutor-trail__text">{turn.content}</span>
                  </li>
                ))}
            </ol>
          </div>
        ) : null}

        <div className="tutor-card__review-row">
          <span className="tutor-card__hint">{card.review.hint}</span>
          <button
            type="button"
            className="tutor-btn tutor-btn--ghost"
            onClick={() => onLocate(card.review.rungIndex)}
          >
            定位到梯级
          </button>
        </div>

        <p className="tutor-card__practice">
          <span>下次复练：</span>
          {card.nextPractice}
        </p>
        {card.mode === 'scripted' ? (
          <p className="tutor-card__footnote">脚本模式只识别关键词，换个说法可能被漏判。</p>
        ) : null}
      </div>

      <footer className="tutor-card__foot">
        <button type="button" className="tutor-btn tutor-btn--primary" onClick={onRetry}>
          再练一次
        </button>
        <button type="button" className="tutor-btn" onClick={() => setExpanded((value) => !value)}>
          {expanded ? '收起详情' : '展开详情'}
        </button>
        <button type="button" className="tutor-btn tutor-btn--ghost" onClick={onExport}>
          导出
        </button>
      </footer>
    </section>
  );
}

export default BlindSpotCardView;
