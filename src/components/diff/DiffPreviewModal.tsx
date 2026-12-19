import { useEffect, useMemo, useState } from 'react';
import type { AIDiff, AnyDiffOp, DiffOp, LadderProject } from '../../types';
import { diffOpKey, isDiffStale, normalizeOps, computeStats } from '../../ai/diffBuilder';
import { describeVariableLine, rungToLines } from '../../ai/ladderText';
import { useLocalizeAddressText } from '../../hooks/useAddressDisplay';
import { diffLines, type LineDiff } from './lineDiff';

export interface DiffPreviewModalProps {
  diff: AIDiff;
  project: LadderProject;
  onCancel: () => void;
  onApply: (ops: AnyDiffOp[]) => void;
}

interface OpView {
  key: string;
  op: DiffOp;
  badge: 'add' | 'remove' | 'change';
  label: string;
  meta?: string;
  lines: LineDiff[];
}

function rungIndexLabel(project: LadderProject, rungId: string, fallback: number): string {
  const index = project.rungs.findIndex((rung) => rung.id === rungId);
  return `R${index >= 0 ? index + 1 : fallback}`;
}

function buildViews(ops: DiffOp[], project: LadderProject): OpView[] {
  return ops.map((op, index) => {
    const key = diffOpKey(op, index);
    switch (op.type) {
      case 'insert-rung':
        return {
          key,
          op,
          badge: 'add',
          label: `新增梯级 ${op.atIndex + 1}`,
          meta: op.rung.comment,
          lines: diffLines([], rungToLines(op.rung)),
        };
      case 'update-rung':
        return {
          key,
          op,
          badge: 'change',
          label: `修改梯级 ${rungIndexLabel(project, op.rungId, op.before.order)}`,
          meta: op.before.comment !== op.after.comment ? `${op.before.comment} → ${op.after.comment}` : op.before.comment,
          lines: diffLines(rungToLines(op.before), rungToLines(op.after)),
        };
      case 'delete-rung':
        return {
          key,
          op,
          badge: 'remove',
          label: `删除梯级 ${op.before.order}`,
          meta: op.before.comment,
          lines: diffLines(rungToLines(op.before), []),
        };
      case 'move-rung':
        return {
          key,
          op,
          badge: 'change',
          label: `移动梯级 ${op.fromIndex + 1} → ${op.toIndex + 1}`,
          lines: [],
        };
      case 'add-variable':
        return {
          key,
          op,
          badge: 'add',
          label: `新增变量 ${op.variable.address}`,
          meta: op.variable.name,
          lines: diffLines([], [describeVariableLine(op.variable)]),
        };
      case 'update-variable':
        return {
          key,
          op,
          badge: 'change',
          label: `修改变量 ${op.before.address}`,
          meta: op.after.name,
          lines: diffLines([describeVariableLine(op.before)], [describeVariableLine(op.after)]),
        };
      case 'delete-variable':
        return {
          key,
          op,
          badge: 'remove',
          label: `删除变量 ${op.before.address}`,
          meta: op.before.name,
          lines: diffLines([describeVariableLine(op.before)], []),
        };
      case 'update-settings':
        return {
          key,
          op,
          badge: 'change',
          label: '修改项目设置',
          lines: diffLines(
            Object.entries(op.before).map(([k, v]) => `${k}: ${String(v)}`),
            Object.entries(op.after).map(([k, v]) => `${k}: ${String(v)}`),
          ),
        };
      default:
        return { key, op, badge: 'change', label: '未知操作', lines: [] };
    }
  });
}

const BADGE_LABEL: Record<OpView['badge'], string> = { add: '新增', remove: '删除', change: '修改' };

/** Diff 预览弹窗：梯级级 before/after 对比 + 逐条勾选 + 应用/取消 */
export function DiffPreviewModal({ diff, project, onCancel, onApply }: DiffPreviewModalProps) {
  const localize = useLocalizeAddressText();
  const ops = useMemo(() => normalizeOps(diff.ops, project), [diff, project]);
  const views = useMemo(() => buildViews(ops, project), [ops, project]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(views.map((view) => view.key)));

  useEffect(() => {
    setSelected(new Set(views.map((view) => view.key)));
  }, [views]);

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

  const stale = isDiffStale(diff, project);
  const selectedOps = ops.filter((op, index) => selected.has(diffOpKey(op, index)));
  const stats = computeStats(selectedOps);
  const totalStats = computeStats(ops);

  const toggle = (key: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="lm-diff" role="dialog" aria-modal="true" aria-label="Diff 预览">
      <div className="lm-diff__backdrop" onClick={onCancel} />
      <div className="lm-diff__panel">
        <header className="lm-diff__header">
          <div className="lm-diff__heading">
            <span className="lm-diff__eyebrow">Diff 预览 · {diff.source === 'rule-fix' || diff.source === 'rules' ? '规则修复' : 'AI 建议'}</span>
            <h2 className="lm-diff__title">{diff.title}</h2>
            <p className="lm-diff__summary">{diff.summary}</p>
          </div>
          <div className="lm-diff__stats" aria-label="变更统计">
            <span className="lm-diff__stat lm-diff__stat--add">+{stats.added}</span>
            <span className="lm-diff__stat lm-diff__stat--remove">-{stats.removed}</span>
            <span className="lm-diff__stat lm-diff__stat--change">~{stats.changed}</span>
          </div>
        </header>

        {stale ? (
          <div className="lm-diff__stale" role="alert">
            项目在生成该建议后已被修改（基线 {diff.baseUpdatedAt ?? '未知'}），为避免覆盖已禁止应用。请关闭后重新生成。
          </div>
        ) : null}

        <div className="lm-diff__body">
          {views.length === 0 ? (
            <div className="lm-diff__empty">该建议没有可应用的变更。</div>
          ) : (
            views.map((view) => (
              <label
                key={view.key}
                className={`lm-diff__op lm-diff__op--${view.badge}${selected.has(view.key) ? ' is-selected' : ''}`}
              >
                <div className="lm-diff__op-head">
                  <input
                    type="checkbox"
                    className="lm-diff__check"
                    checked={selected.has(view.key)}
                    onChange={() => toggle(view.key)}
                  />
                  <span className={`lm-diff__badge lm-diff__badge--${view.badge}`}>{BADGE_LABEL[view.badge]}</span>
                  <span className="lm-diff__op-label">{localize(view.label)}</span>
                  {view.meta ? <span className="lm-diff__op-meta">{view.meta}</span> : null}
                </div>
                {view.lines.length > 0 ? (
                  <div className="lm-diff__lines">
                    {view.lines.map((line, lineIndex) => (
                      <div key={`${view.key}-${lineIndex}`} className={`lm-diff__line lm-diff__line--${line.kind}`}>
                        <span className="lm-diff__sign" aria-hidden="true">
                          {line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '}
                        </span>
                        <span className="lm-diff__text">{line.text}</span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </label>
            ))
          )}
        </div>

        <footer className="lm-diff__footer">
          <span className="lm-diff__hint">
            已选 {selectedOps.length}/{ops.length} 项变更（共 +{totalStats.added} / -{totalStats.removed} / ~
            {totalStats.changed}）· 应用后可在 Copilot 顶部撤销一次
          </span>
          <div className="lm-diff__actions">
            <button type="button" className="lm-btn lm-btn--secondary lm-btn--sm" onClick={onCancel}>
              取消
            </button>
            <button
              type="button"
              className="lm-btn lm-btn--primary lm-btn--sm"
              disabled={stale || selectedOps.length === 0}
              onClick={() => onApply(selectedOps)}
            >
              确认应用
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

export default DiffPreviewModal;
