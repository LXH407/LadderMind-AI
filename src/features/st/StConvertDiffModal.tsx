import { useEffect, useMemo } from 'react';
import { diffLines } from '../../components/diff/lineDiff';

export interface StConvertDiffModalProps {
  title: string;
  before: string;
  after: string;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * LD → ST 转换的 Diff 预览：只做纯文本行对比，确认后才写入 POU。
 * 复用 Copilot Diff 的视觉类名（lm-diff），但只支持"整段替换"一种操作。
 */
export function StConvertDiffModal({ title, before, after, onCancel, onConfirm }: StConvertDiffModalProps) {
  const lines = useMemo(() => {
    const beforeLines = before ? before.split('\n') : ['(* 当前 POU 没有 ST 体；确认后写入下面的生成结果 *)'];
    const afterLines = after.split('\n');
    return diffLines(beforeLines, afterLines);
  }, [before, after]);

  const added = lines.filter((line) => line.kind === 'add').length;
  const removed = lines.filter((line) => line.kind === 'remove').length;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCancel();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onCancel]);

  return (
    <div className="lm-diff" role="dialog" aria-modal="true" aria-label="ST 转换 Diff 预览" data-st-diff>
      <div className="lm-diff__backdrop" onClick={onCancel} />
      <div className="lm-diff__panel">
        <header className="lm-diff__header">
          <div className="lm-diff__heading">
            <span className="lm-diff__eyebrow">Diff 预览 · 梯形图 → ST</span>
            <h2 className="lm-diff__title">{title}</h2>
            <p className="lm-diff__summary">
              转换只改写 POU 体语言，变量声明与原有梯级都会保留；确认后可在 ST 视图继续编辑，也可随时切回梯形图。复杂梯级请人工核对。
            </p>
          </div>
          <div className="lm-diff__stats" aria-label="变更统计">
            <span className="lm-diff__stat lm-diff__stat--add">+{added}</span>
            <span className="lm-diff__stat lm-diff__stat--remove">-{removed}</span>
            <span className="lm-diff__stat lm-diff__stat--change">~0</span>
          </div>
        </header>
        <div className="lm-diff__body">
          <div className="lm-diff__lines">
            {lines.map((line, index) => (
              <div key={`st-diff-${index}`} className={`lm-diff__line lm-diff__line--${line.kind}`}>
                <span className="lm-diff__sign" aria-hidden="true">
                  {line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '}
                </span>
                <span className="lm-diff__text">{line.text || ' '}</span>
              </div>
            ))}
          </div>
        </div>
        <footer className="lm-diff__footer">
          <span className="lm-diff__hint">+{added} / -{removed} 行 · 确认后立即切换为 ST 体</span>
          <div className="lm-diff__actions">
            <button type="button" className="lm-btn lm-btn--secondary lm-btn--sm" onClick={onCancel}>
              取消
            </button>
            <button type="button" className="lm-btn lm-btn--primary lm-btn--sm" onClick={onConfirm} data-st-diff-confirm>
              确认转换
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

export default StConvertDiffModal;
