/**
 * 工程视图 · 指令表（只读）。
 *
 * 数据来自 `compileProject().listing.lines`：地址是跨块连续的 4 位十六进制，
 * 注释列追加区可见性标注（例如 `Q 区写@扫描末提交`），来源梯级用于点击跳转。
 */
import { useMemo, useState } from 'react';
import type { AreaCode, ListingLine } from '../../ir/types';
import { renderAccess } from '../../compiler/emitListing';
import SearchInput from '../../components/common/SearchInput';
import Button from '../../components/common/Button';
import { useLocalizeAddressText } from '../../hooks/useAddressDisplay';
import { downloadText } from '../../utils/download';

interface InstructionTableProps {
  lines: ListingLine[];
  fileBase: string;
  onJumpToRung: (rungId: string) => void;
}

const AREA_ORDER: AreaCode[] = ['I', 'Q', 'M', 'R', 'S', 'T', 'C', 'FB', 'IW', 'QW', 'MW', 'L'];

function rungLabelOf(line: ListingLine): string {
  if (typeof line.rungOrder !== 'number') return '—';
  return `第 ${line.rungOrder} 梯级`;
}

function csvCell(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

/** 指令表：搜索操作码 / 地址、按区筛选、点击行跳到梯级、导出 CSV */
export function InstructionTable({ lines, fileBase, onJumpToRung }: InstructionTableProps) {
  const localize = useLocalizeAddressText();
  const [query, setQuery] = useState('');
  const [area, setArea] = useState<AreaCode | 'all'>('all');
  const [pou, setPou] = useState<string>('all');

  const areas = useMemo(() => {
    const present = new Set<AreaCode>();
    lines.forEach((line) => {
      if (line.access) present.add(line.access.area);
    });
    return AREA_ORDER.filter((item) => present.has(item));
  }, [lines]);

  const pouNames = useMemo(() => {
    const names = new Set<string>();
    lines.forEach((line) => {
      if (line.pouName) names.add(line.pouName);
    });
    return [...names];
  }, [lines]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return lines.filter((line) => {
      if (pou !== 'all' && line.pouName !== pou) return false;
      if (area !== 'all' && line.access?.area !== area) return false;
      if (!keyword) return true;
      return (
        line.mnemonic.toLowerCase().includes(keyword) ||
        line.address.toLowerCase().includes(keyword) ||
        line.operands.toLowerCase().includes(keyword)
      );
    });
  }, [lines, query, area, pou]);

  const exportCsv = () => {
    const header = ['指令地址', 'POU', '操作码', '操作数', '注释（含区可见性）', '来源梯级'];
    const rows = filtered.map((line) => {
      const access = renderAccess(line.access);
      const comment = localize(access ? `${line.comment}｜${access}` : line.comment);
      return [line.address, line.pouName ?? '', line.mnemonic, localize(line.operands), comment, rungLabelOf(line)];
    });
    const csv = [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
    downloadText(`${fileBase}-listing.csv`, `\ufeff${csv}`, 'text/csv;charset=utf-8');
  };

  return (
    <section className="lm-eng__panel lm-eng__listing" data-panel="listing">
      <div className="lm-eng__toolbar">
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="搜索操作码 / 地址，例如 LOAD_BIT、000A、Q0.0"
          ariaLabel="搜索指令表"
        />
        <div className="lm-eng__chips" role="group" aria-label="按区筛选指令">
          <button
            type="button"
            className={`lm-eng__chip${area === 'all' ? ' is-active' : ''}`}
            aria-pressed={area === 'all'}
            onClick={() => setArea('all')}
          >
            全部区
          </button>
          {areas.map((item) => (
            <button
              key={item}
              type="button"
              className={`lm-eng__chip${area === item ? ' is-active' : ''}`}
              aria-pressed={area === item}
              onClick={() => setArea(item)}
            >
              {item}
            </button>
          ))}
        </div>
        <label className="lm-eng__field">
          <span className="lm-eng__field-label">POU</span>
          <select
            className="lm-eng__select"
            value={pou}
            aria-label="按 POU 过滤指令"
            onChange={(event) => setPou(event.target.value)}
            data-field="listing-pou"
          >
            <option value="all">全部 POU</option>
            {pouNames.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <span className="lm-eng__count">
          显示 {filtered.length} / {lines.length} 行
        </span>
        <Button size="sm" className="lm-eng__export" onClick={exportCsv} disabled={filtered.length === 0}>
          导出 CSV
        </Button>
      </div>

      <div className="lm-eng__table-scroll">
        <table className="lm-eng__table lm-eng__table--listing">
          <thead>
            <tr>
              <th scope="col">指令地址</th>
              <th scope="col">POU</th>
              <th scope="col">操作码</th>
              <th scope="col">操作数</th>
              <th scope="col">注释（区可见性）</th>
              <th scope="col">来源梯级</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="lm-eng__empty">
                  没有匹配的指令，试试清空搜索或切换区筛选
                </td>
              </tr>
            ) : (
              filtered.map((line, index) => {
                const access = renderAccess(line.access);
                const comment = localize(access ? `${line.comment}｜${access}` : line.comment);
                const clickable = Boolean(line.rungId);
                return (
                  <tr
                    key={`${line.address}-${line.mnemonic}-${index}`}
                    className={`lm-eng__row${clickable ? ' is-clickable' : ''}`}
                    data-kind={line.kind}
                    data-address={line.address}
                    data-area={line.access?.area ?? ''}
                    data-rung-order={line.rungOrder ?? ''}
                    data-rung-id={line.rungId ?? ''}
                    tabIndex={clickable ? 0 : undefined}
                    title={clickable ? '点击跳转到左侧对应梯级并高亮' : undefined}
                    onClick={() => {
                      if (line.rungId) onJumpToRung(line.rungId);
                    }}
                    onKeyDown={(event) => {
                      if (!line.rungId) return;
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onJumpToRung(line.rungId);
                      }
                    }}
                  >
                    <td className="lm-eng__mono">{line.address}</td>
                    <td className="lm-eng__mono" data-pou-cell={line.pouName ?? ''}>
                      {line.pouName ?? '—'}
                    </td>
                    <td className="lm-eng__mono lm-eng__mnemonic">{line.mnemonic}</td>
                    <td className="lm-eng__mono">{localize(line.operands) || '—'}</td>
                    <td className="lm-eng__comment">{comment || '—'}</td>
                    <td data-rung-cell={line.rungOrder ?? ''}>{rungLabelOf(line)}</td>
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

export default InstructionTable;
