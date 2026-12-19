import type { VariableRowData } from '../../types';
import { useAddressConvention } from '../../hooks/useAddressDisplay';
import VariableRow from './VariableRow';

interface VariableTableProps {
  rows: VariableRowData[];
  /** 工程视图定位过来的地址：短暂高亮该行 */
  highlightAddress?: string | null;
}

/** 表头吸顶，宽度不足时在表格容器内部横向滚动（页面不出现横向溢出） */
export function VariableTable({ rows, highlightAddress = null }: VariableTableProps) {
  const convention = useAddressConvention();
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
            rows.map((row) => (
              <VariableRow
                key={row.variable.id}
                row={row}
                highlight={Boolean(highlightAddress && highlightAddress === row.variable.address)}
              />
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

export default VariableTable;
