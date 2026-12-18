import type { VariableRowData } from '../../types';
import VariableRow from './VariableRow';

interface VariableTableProps {
  rows: VariableRowData[];
}

/** 表头吸顶，宽度不足时在表格容器内部横向滚动（页面不出现横向溢出） */
export function VariableTable({ rows }: VariableTableProps) {
  return (
    <div className="lm-var-table__scroll">
      <table className="lm-var-table">
        <thead>
          <tr>
            <th scope="col">地址</th>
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
            rows.map((row) => <VariableRow key={row.variable.id} row={row} />)
          )}
        </tbody>
      </table>
    </div>
  );
}

export default VariableTable;
