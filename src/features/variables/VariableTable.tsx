import { Fragment, useState } from 'react';
import type { VariableRowData } from '../../types';
import { useAddressConvention, useFormatAddress } from '../../hooks/useAddressDisplay';
import { simStore } from '../../store/simStore';
import { useStoreSelector } from '../../store/hooks';
import { formatValue } from '../../utils/format';
import VariableRow from './VariableRow';

interface VariableTableProps {
  rows: VariableRowData[];
  /** 工程视图定位过来的地址：短暂高亮该行 */
  highlightAddress?: string | null;
}

/** 表头吸顶，宽度不足时在表格容器内部横向滚动（页面不出现横向溢出） */
export function VariableTable({ rows, highlightAddress = null }: VariableTableProps) {
  const convention = useAddressConvention();
  const format = useFormatAddress();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const words = useStoreSelector(simStore, (state) => state.words);
  const io = useStoreSelector(simStore, (state) => state.io);

  const toggle = (id: string) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  /** 元素值：字区按字步长读 words，位区读 IO 映像 */
  const elementValue = (row: VariableRowData, index: number): boolean | number => {
    const variable = row.variable;
    const range = variable.array;
    if (!range) return 0;
    const base = Number(variable.address.replace(/\D/g, ''));
    const stride = variable.area === 'IW' || variable.area === 'QW' || variable.area === 'MW'
      ? variable.type === 'DINT' || variable.type === 'REAL'
        ? 2
        : 1
      : 1;
    const offset = base + (index - range.lower) * stride;
    if (variable.area === 'IW' || variable.area === 'QW' || variable.area === 'MW') {
      return words[variable.area]?.[offset] ?? 0;
    }
    const bits =
      variable.area === 'X' ? io.inputs : variable.area === 'Y' ? io.outputs : io.internal;
    return Boolean(bits[offset]);
  };

  const elementAddress = (row: VariableRowData, index: number): string => {
    const variable = row.variable;
    const base = Number(variable.address.replace(/\D/g, ''));
    const stride = variable.area === 'IW' || variable.area === 'QW' || variable.area === 'MW'
      ? variable.type === 'DINT' || variable.type === 'REAL'
        ? 2
        : 1
      : 1;
    const offset = base + (index - variable.array!.lower) * stride;
    if (variable.area === 'IW' || variable.area === 'QW' || variable.area === 'MW') {
      return format(`${variable.area}${offset}`);
    }
    return format(`${variable.area}${offset}`);
  };

  return (
    <div className="lm-var-table__scroll">
      <table className="lm-var-table">
        <thead>
          <tr>
            <th
              scope="col"
              title={
                convention === 'iec'
                  ? 'I 输入 / Q 输出 / M 中间变量 / T 定时器；也兼容输入 X0、Y0、M0'
                  : 'X 输入 / Y 输出 / M 中间变量 / T 定时器；也兼容输入 I0.0、Q0.0、M0.0'
              }
            >
              地址（{convention === 'iec' ? 'I/Q/M' : 'X/Y/M'}）
            </th>
            <th scope="col">名称</th>
            <th scope="col">类型</th>
            <th scope="col">当前值</th>
            <th scope="col">来源</th>
            <th scope="col">强制 / 监控</th>
            <th scope="col">远程操作状态</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={7} className="lm-var-table__empty">
                没有匹配的变量，试试清空搜索或切换地址区筛选
              </td>
            </tr>
          ) : (
            rows.map((row) => {
              const range = row.variable.array;
              const isOpen = expanded.has(row.variable.id);
              return (
                <Fragment key={row.variable.id}>
                  <VariableRow
                    row={row}
                    highlight={Boolean(highlightAddress && highlightAddress === row.variable.address)}
                    expandable={Boolean(range)}
                    expanded={isOpen}
                    onToggle={() => toggle(row.variable.id)}
                  />
                  {range && isOpen
                    ? Array.from({ length: range.upper - range.lower + 1 }, (_, offset) => {
                        const index = range.lower + offset;
                        const value = elementValue(row, index);
                        return (
                          <tr key={`${row.variable.id}-${index}`} className="lm-var-row lm-var-row--element">
                            <td>
                              <span className="lm-var-row__element-addr">{elementAddress(row, index)}</span>
                            </td>
                            <td className="lm-var-row__name">元素 [{index}]</td>
                            <td className="lm-var-row__type">{row.variable.type}</td>
                            <td>
                              <span className={`lm-value${Number(value) !== 0 ? ' is-true' : ''}`}>
                                {formatValue(value, row.variable.type)}
                              </span>
                            </td>
                            <td colSpan={3} />
                          </tr>
                        );
                      })
                    : null}
                </Fragment>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}

export default VariableTable;
