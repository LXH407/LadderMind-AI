import { useEffect, useMemo, useState } from 'react';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import SearchInput from '../../components/common/SearchInput';
import Panel from '../../components/layout/Panel';
import type { VariableArea } from '../../types';
import { useAddressConvention } from '../../hooks/useAddressDisplay';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { engineeringStore } from '../../store/engineeringStore';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { selectVariableRows } from '../../store/selectors';
import { simStore } from '../../store/simStore';
import { uiStore } from '../../store/uiStore';
import { formatAddress, normalizeAddress } from '../../utils/address';
import VariableTable from './VariableTable';

/**
 * 盲盒观测埋点按需加载：变量表是首屏窗口，不应该为了两个埋点函数
 * 把故障注入 / 复盘模块（约 86KB 源）拉进首屏包。
 */
function noteBlindBox(kind: 'observe' | 'area', value: string): void {
  void import('../../store/blindBoxStore').then((mod) => {
    if (kind === 'observe') mod.noteObserve(value);
    else mod.noteArea(value as VariableArea);
  });
}

type AreaFilter = VariableArea | 'all' | 'WORD';

const AREA_FILTERS: Array<{ key: AreaFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'X', label: 'I 输入' },
  { key: 'Y', label: 'Q 输出' },
  { key: 'M', label: 'M 中间' },
  { key: 'T', label: 'T 定时' },
  { key: 'C', label: 'C 计数' },
  { key: 'WORD', label: '字区' },
];

/** 底部通栏：变量表（搜索 / 筛选 / 值变化闪烁 / 来源与远程状态） */
export function VariableTablePanel() {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const sim = useStoreSelector(simStore, (state) => state);
  const isMobile = useMediaQuery('(max-width: 899px)');
  const convention = useAddressConvention();
  const blindBoxActive = useStoreSelector(uiStore, (state) => state.blindBoxActive);
  const [query, setQuery] = useState('');
  const [area, setArea] = useState<AreaFilter>('all');
  const [onlyForced, setOnlyForced] = useState(false);
  const [highlightAddress, setHighlightAddress] = useState<string | null>(null);
  const variableFocus = useStoreSelector(engineeringStore, (state) => state.variableFocus);

  // 工程视图「交叉引用」点地址：筛选到该地址、滚动到对应行并短暂高亮
  useEffect(() => {
    if (!variableFocus) return;
    setQuery(formatAddress(variableFocus.address, convention));
    setArea('all');
    setOnlyForced(false);
    const reveal = window.setTimeout(() => {
      setHighlightAddress(variableFocus.address);
      const row = document.querySelector(`.lm-var-row[data-address="${variableFocus.address}"]`);
      row?.scrollIntoView({ block: 'center' });
    }, 80);
    const clear = window.setTimeout(() => setHighlightAddress(null), 2200);
    return () => {
      window.clearTimeout(reveal);
      window.clearTimeout(clear);
    };
    // 只按 nonce 触发：同一地址再次点击也要重新定位
  }, [variableFocus?.nonce]);

  const rows = useMemo(() => selectVariableRows(project, sim), [project, sim]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return rows.filter((row) => {
      const variableArea = row.variable.area;
      const isWord = variableArea === 'IW' || variableArea === 'QW' || variableArea === 'MW';
      if (area === 'WORD' && !isWord) return false;
      if (area !== 'all' && area !== 'WORD' && variableArea !== area) return false;
      if (onlyForced && !row.forced) return false;
      if (!keyword) return true;
      const haystack = `${row.variable.address} ${formatAddress(row.variable.address, 'iec')} ${formatAddress(
        row.variable.address,
        'legacy',
      )} ${formatAddress(row.variable.address, convention)} ${row.variable.name} ${
        row.variable.comment ?? ''
      }`.toLowerCase();
      return haystack.includes(keyword);
    });
  }, [rows, query, area, onlyForced, convention]);

  return (
    <Panel
      className="lm-panel--vars"
      title="变量表"
      hint={`全局 VAR_GLOBAL · ${project.variables.length} 个变量 · 局部变量在 POU 编辑器的「局部变量」页签`}
      actions={
        <>
          <Badge tone="primary">全局 VAR_GLOBAL</Badge>
          <Badge tone="neutral">值来源 / 远程状态</Badge>
          <Badge tone="primary">扫描实时联动</Badge>
        </>
      }
      footer={
        <div className="lm-vars__status">
          <span>
            显示 {filtered.length} / {rows.length} 个变量
          </span>
          <span>输入区可点击当前值切换；输入 / M 可强制，输出与定时器不可强制</span>
          <span className="lm-vars__status-right">值变化 0.7s 闪烁高亮</span>
        </div>
      }
    >
      <div className={`lm-vars${blindBoxActive ? ' lm-vars--blindbox' : ''}`}>
        <div className="lm-vars__toolbar">
          <SearchInput
            value={query}
            onChange={(value) => {
              setQuery(value);
              // 盲盒期间：学生按地址搜索也算一次观测（不改变任何展示）
              if (blindBoxActive) {
                const check = normalizeAddress(value);
                if (check.ok) noteBlindBox('observe', check.normalized);
              }
            }}
            placeholder={convention === 'iec' ? '搜索地址或名称，例如 I0.0 / 正转' : '搜索地址或名称，例如 X0 / 正转'}
            ariaLabel="搜索变量"
          />
          <div className="lm-vars__filters" role="group" aria-label="按地址区筛选">
            {AREA_FILTERS.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`lm-filter-btn${area === item.key ? ' is-active' : ''}`}
                aria-pressed={area === item.key}
                onClick={() => {
                  setArea(item.key);
                  if (blindBoxActive && item.key !== 'all' && item.key !== 'WORD') noteBlindBox('area', item.key);
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
          {blindBoxActive && !isMobile ? (
            <span className="lm-vars__training-chip" aria-label="当前处于排障训练状态">
              排障训练中
            </span>
          ) : null}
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

        <VariableTable rows={filtered} highlightAddress={highlightAddress} />
      </div>
    </Panel>
  );
}

export default VariableTablePanel;
