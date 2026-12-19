import { useEffect, useMemo, useRef } from 'react';
import { deleteRung, moveRung } from '../../store/actions';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { selectVariableNames } from '../../store/selectors';
import { getPou } from '../../project/pous';
import { simStore } from '../../store/simStore';
import RungRow from './RungRow';

interface RungListProps {
  /** 当前编辑的 POU（只渲染该 POU 的梯级） */
  pouId: string;
  selectedRungId: string | null;
  selectedElementId: string | null;
  locked: boolean;
  onSelectRung: (rungId: string) => void;
  onSelectElement: (rungId: string, elementId: string) => void;
}

/** 梯级列表：只读 project + simState，所有写入走 projectStore action */
export function RungList({ pouId, selectedRungId, selectedElementId, locked, onSelectRung, onSelectElement }: RungListProps) {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const pou = getPou(project, pouId);
  const rungs = pou.rungs;
  const rungStates = useStoreSelector(simStore, (state) => state.rungStates);
  const elementStates = useStoreSelector(simStore, (state) => state.elementStates);
  const timers = useStoreSelector(simStore, (state) => state.timers);
  const counters = useStoreSelector(simStore, (state) => state.counters);
  const activeRungId = useStoreSelector(simStore, (state) => state.activeRungId);
  const names = useMemo(() => selectVariableNames(project), [project]);
  const listRef = useRef<HTMLDivElement | null>(null);

  // 新增 / 插入 / 复制 / 移动后自动滚动定位到目标梯级
  useEffect(() => {
    if (!selectedRungId) return;
    const list = listRef.current;
    const node = list?.querySelector(`[data-rung-id="${selectedRungId}"]`);
    if (!list || !(node instanceof HTMLElement)) return;
    const listRect = list.getBoundingClientRect();
    const nodeRect = node.getBoundingClientRect();
    // 目标放到列表上部 1/3，长梯级与 64 梯级时都能立刻看到
    const offset = nodeRect.top - listRect.top - list.clientHeight / 3;
    list.scrollTop = Math.max(0, list.scrollTop + offset);
  }, [selectedRungId, rungs.length]);

  return (
    <div className="lm-rung-list" ref={listRef}>
      {rungs.map((rung, index) => (
        <RungRow
          key={rung.id}
          rung={rung}
          index={index}
          selected={rung.id === selectedRungId}
          active={rung.id === activeRungId}
          energized={Boolean(rungStates[rung.id])}
          elementStates={elementStates}
          timers={timers}
          counters={counters}
          names={names}
          selectedElementId={rung.id === selectedRungId ? selectedElementId : null}
          locked={locked}
          onSelectRung={() => onSelectRung(rung.id)}
          onSelectElement={(elementId) => onSelectElement(rung.id, elementId)}
          onDelete={() => deleteRung(rung.id)}
          onMove={(direction) => moveRung(rung.id, direction)}
        />
      ))}
    </div>
  );
}

export default RungList;
