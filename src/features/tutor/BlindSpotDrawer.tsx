import { useState } from 'react';
import type { BlindSpotCard, UnderstandingLevel } from '../../types';
import { LEVEL_LABELS, LEVEL_SYMBOLS, aggregateBlindSpots } from '../../ai/tutor';
import { formatClock } from '../../utils/time';

interface BlindSpotDrawerProps {
  cards: BlindSpotCard[];
  projectName: string;
  onClose: () => void;
  onLocate: (rungIndex?: number | null) => void;
  onExportAll: () => void;
}

function dots(levels: UnderstandingLevel[]) {
  return (
    <span className="tutor-dots" aria-label={`最近 ${levels.length} 次档位`}>
      {levels.map((level, index) => (
        <span key={`${level}-${index}`} className={`tutor-dot tutor-dot--${level}`} title={LEVEL_LABELS[level]} />
      ))}
    </span>
  );
}

/** 盲区档案（L3）：跨会话累积、按知识点聚合、导出全部 */
export function BlindSpotDrawer({ cards, projectName, onClose, onLocate, onExportAll }: BlindSpotDrawerProps) {
  const [openTag, setOpenTag] = useState<string | null>(null);
  const aggregates = aggregateBlindSpots(cards);

  return (
    <div className="tutor-drawer" role="dialog" aria-modal="false" aria-label="盲区档案">
      <button type="button" className="tutor-drawer__backdrop" aria-label="关闭盲区档案" onClick={onClose} />
      <div className="tutor-drawer__panel">
        <header className="tutor-drawer__head">
          <div>
            <p className="tutor-drawer__eyebrow">盲区档案</p>
            <h3 className="tutor-drawer__title">{projectName}</h3>
          </div>
          <div className="tutor-drawer__actions">
            <button type="button" className="tutor-btn tutor-btn--ghost" onClick={onExportAll} disabled={cards.length === 0}>
              导出全部
            </button>
            <button type="button" className="tutor-btn tutor-btn--ghost" onClick={onClose}>
              关闭
            </button>
          </div>
        </header>

        <div className="tutor-drawer__body">
          {aggregates.length === 0 ? (
            <p className="tutor-drawer__empty">还没有盲区记录。选一条梯级，让 AI 当一次同学试试。</p>
          ) : (
            <ul className="tutor-archive">
              {aggregates.map((item) => {
                const list = cards
                  .filter((card) => card.tagId === item.tagId)
                  .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
                const open = openTag === item.tagId;
                return (
                  <li key={item.tagId} className="tutor-archive__item">
                    <button
                      type="button"
                      className="tutor-archive__row"
                      onClick={() => setOpenTag(open ? null : item.tagId)}
                      aria-expanded={open}
                    >
                      <span className="tutor-archive__label">{item.tagLabel}</span>
                      <span className="tutor-archive__count">出现 {item.count} 次</span>
                      {dots(item.recent)}
                      <span className={`tutor-level tutor-level--${item.level}`}>
                        <span aria-hidden="true">{LEVEL_SYMBOLS[item.level]}</span>
                        {LEVEL_LABELS[item.level]}
                      </span>
                    </button>
                    {open ? (
                      <ul className="tutor-archive__cards">
                        {list.map((card) => (
                          <li key={card.id}>
                            <div className="tutor-archive__card">
                              <span className={`tutor-verdict-row__mark tutor-verdict-row__mark--${card.level}`} aria-hidden="true">
                                {LEVEL_SYMBOLS[card.level]}
                              </span>
                              <span className="tutor-archive__quote">{card.quote}</span>
                              <span className="tutor-archive__time">{formatClock(card.updatedAt)}</span>
                              <button
                                type="button"
                                className="tutor-archive__locate"
                                onClick={() => onLocate(card.review.rungIndex)}
                              >
                                定位 L{card.review.rungIndex ?? '?'}
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

export default BlindSpotDrawer;
