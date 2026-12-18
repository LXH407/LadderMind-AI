import { useMemo, useState } from 'react';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import SearchInput from '../../components/common/SearchInput';
import Panel from '../../components/layout/Panel';
import type { VariableArea } from '../../types';
import { AREA_LABELS } from '../../constants/addresses';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { selectVariableRows } from '../../store/selectors';
import { simStore } from '../../store/simStore';
import VariableTable from './VariableTable';

const AREA_FILTERS: Array<VariableArea | 'all'> = ['all', 'X', 'Y', 'M', 'T'];

/** 底部通栏：变量表（搜索 / 筛选 / 值变化闪烁 / 来源与远程状态） */
export function VariableTablePanel() {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const sim = useStoreSelector(simStore, (state) => state);
  const [query, setQuery] = useState('');
  const [area, setArea] = useState<VariableArea | 'all'>('all');
  const [onlyForced, setOnlyForced] = useState(false);

  const rows = useMemo(() => selectVariableRows(project, sim), [project, sim]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (area !== 'all' && row.variable.area !== area) return false;
      if (onlyForced && !row.forced) return false;
      if (!keyword) return true;
      const haystack = `${row.variable.address} ${row.variable.name} ${row.variable.comment ?? ''}`.toLowerCase();
      return haystack.includes(keyword);
    });
  }, [rows, query, area, onlyForced]);

  return (
    <Panel
      className="lm-panel--vars"
      title="变量表"
      hint={`${project.variables.length} 个变量`}
      actions={
        <>
          <Badge tone="neutral">值来源 / 远程状态</Badge>
          <Badge tone="primary">扫描实时联动</Badge>
        </>
      }
      footer={
        <div className="lm-vars__status">
          <span>
            显示 {filtered.length} / {rows.length} 个变量
          </span>
          <span>X 可点击当前值切换；X / M 可强制，Y 输出与 T 定时器不可强制</span>
          <span className="lm-vars__status-right">值变化 0.7s 闪烁高亮</span>
        </div>
      }
    >
      <div className="lm-vars">
        <div className="lm-vars__toolbar">
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="搜索地址或名称，例如 X0 / 正转"
            ariaLabel="搜索变量"
          />
          <div className="lm-vars__filters" role="group" aria-label="按地址区筛选">
            {AREA_FILTERS.map((item) => (
              <button
                key={item}
                type="button"
                className={`lm-filter-btn${area === item ? ' is-active' : ''}`}
                aria-pressed={area === item}
                onClick={() => setArea(item)}
              >
                {item === 'all' ? '全部' : `${item} ${AREA_LABELS[item]}`}
              </button>
            ))}
          </div>
          <label className="lm-vars__checkbox">
            <input
              type="checkbox"
              checked={onlyForced}
              onChange={(event) => setOnlyForced(event.target.checked)}
            />
            仅显示强制
          </label>
          <Button size="sm" disabled title="变量随梯形图地址自动创建">
            自动同步
          </Button>
        </div>

        <VariableTable rows={filtered} />
      </div>
    </Panel>
  );
}

export default VariableTablePanel;
