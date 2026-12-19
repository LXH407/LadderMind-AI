/**
 * 工程视图 · 交叉引用（只读）。
 *
 * 数据来自 `compileProject().crossRef`：一行一个地址，
 * 读 / 写 / 标注分别列出「第 N 梯级#第 M 条指令」，可点地址定位变量表、点梯级跳到编辑器。
 */
import { useMemo, useState } from 'react';
import type { CrossRefEntry, CrossRefRef } from '../../ir/types';
import { useLocalizeAddressText } from '../../hooks/useAddressDisplay';

type XrefFilter = 'all' | 'read' | 'write' | 'unused';

const FILTERS: Array<{ id: XrefFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'read', label: '只读' },
  { id: 'write', label: '只写' },
  { id: 'unused', label: '未使用' },
];

interface CrossRefTableProps {
  entries: CrossRefEntry[];
  onJumpToRung: (rungId: string, elementId?: string) => void;
  onFocusVariable: (address: string) => void;
}

function refLabel(ref: CrossRefRef): string {
  const rung = ref.rungOrder ?? '?';
  return `${rung}#${ref.instrIndex}`;
}

function refTitle(ref: CrossRefRef): string {
  return `第 ${ref.rungOrder ?? '?'} 梯级 · 第 ${ref.instrIndex} 条指令${ref.note ? ` · ${ref.note}` : ''}`;
}

function rungOrdersOf(entry: CrossRefEntry): number[] {
  const orders = [...entry.reads, ...entry.writes, ...entry.annotations]
    .map((ref) => ref.rungOrder)
    .filter((order): order is number => typeof order === 'number');
  return [...new Set(orders)].sort((left, right) => left - right);
}

function matchesFilter(entry: CrossRefEntry, filter: XrefFilter): boolean {
  const hasRead = entry.reads.length > 0;
  const hasWrite = entry.writes.length > 0;
  if (filter === 'read') return hasRead && !hasWrite;
  if (filter === 'write') return hasWrite && !hasRead;
  if (filter === 'unused') return !hasRead && !hasWrite;
  return true;
}

/** 交叉引用表：地址 → 区、读、写、标注、引用梯级 */
export function CrossRefTable({ entries, onJumpToRung, onFocusVariable }: CrossRefTableProps) {
  const localize = useLocalizeAddressText();
  const [filter, setFilter] = useState<XrefFilter>('all');

  const counts = useMemo(
    () => ({
      all: entries.length,
      read: entries.filter((entry) => matchesFilter(entry, 'read')).length,
      write: entries.filter((entry) => matchesFilter(entry, 'write')).length,
      unused: entries.filter((entry) => matchesFilter(entry, 'unused')).length,
    }),
    [entries],
  );

  const filtered = useMemo(() => entries.filter((entry) => matchesFilter(entry, filter)), [entries, filter]);

  const renderRefs = (refs: CrossRefRef[]) => {
    if (refs.length === 0) return <span className="lm-eng__dash">—</span>;
    return (
      <span className="lm-eng__refs">
        {refs.map((ref, index) => (
          <button
            key={`${ref.blockId}-${ref.instrIndex}-${index}`}
            type="button"
            className="lm-eng__ref"
            title={refTitle(ref)}
            aria-label={refTitle(ref)}
            onClick={() => ref.rungId && onJumpToRung(ref.rungId, ref.elementId)}
            disabled={!ref.rungId}
          >
            {refLabel(ref)}
          </button>
        ))}
      </span>
    );
  };

  return (
    <section className="lm-eng__panel lm-eng__xref" data-panel="xref">
      <div className="lm-eng__toolbar">
        <div className="lm-eng__chips" role="group" aria-label="按读写属性筛选地址">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`lm-eng__chip${filter === item.id ? ' is-active' : ''}`}
              aria-pressed={filter === item.id}
              onClick={() => setFilter(item.id)}
            >
              {item.label} {counts[item.id]}
            </button>
          ))}
        </div>
        <span className="lm-eng__count">
          显示 {filtered.length} / {entries.length} 个地址
        </span>
        <span className="lm-eng__legend">单元格格式：梯级#指令</span>
      </div>

      <div className="lm-eng__table-scroll">
        <table className="lm-eng__table lm-eng__table--xref">
          <thead>
            <tr>
              <th scope="col">地址</th>
              <th scope="col">区</th>
              <th scope="col">读（梯级#指令）</th>
              <th scope="col">写（梯级#指令）</th>
              <th scope="col">标注</th>
              <th scope="col">引用梯级</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="lm-eng__empty">
                  没有匹配的地址，试试切换「全部 / 只读 / 只写 / 未使用」
                </td>
              </tr>
            ) : (
              filtered.map((entry) => {
                const orders = rungOrdersOf(entry);
                return (
                  <tr key={entry.symbolId} className="lm-eng__row" data-address={entry.symbolId}>
                    <td>
                      <button
                        type="button"
                        className="lm-eng__addr"
                        title={`在变量表定位 ${localize(entry.displayName)}`}
                        onClick={() => onFocusVariable(entry.symbolId)}
                      >
                        {localize(entry.displayName)}
                      </button>
                    </td>
                    <td>
                      <span className={`lm-eng__area lm-eng__area--${entry.area.toLowerCase()}`}>{entry.area}</span>
                    </td>
                    <td>{renderRefs(entry.reads)}</td>
                    <td>{renderRefs(entry.writes)}</td>
                    <td>{renderRefs(entry.annotations)}</td>
                    <td className="lm-eng__mono">
                      {orders.length === 0 ? <span className="lm-eng__dash">—</span> : orders.join(', ')}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default CrossRefTable;
