import { useMemo } from 'react';
import { deleteRung, moveRung } from '../../store/actions';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { selectVariableNames } from '../../store/selectors';
import { simStore } from '../../store/simStore';
import RungRow from './RungRow';

interface RungListProps {
  selectedRungId: string | null;
  selectedElementId: string | null;
  locked: boolean;
  onSelectRung: (rungId: string) => void;
  onSelectElement: (rungId: string, elementId: string) => void;
}

/** 梯级列表：只读 project + simState，所有写入走 projectStore action */
export function RungList({ selectedRungId, selectedElementId, locked, onSelectRung, onSelectElement }: RungListProps) {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const rungStates = useStoreSelector(simStore, (state) => state.rungStates);
  const elementStates = useStoreSelector(simStore, (state) => state.elementStates);
  const timers = useStoreSelector(simStore, (state) => state.timers);
  const activeRungId = useStoreSelector(simStore, (state) => state.activeRungId);
  const names = useMemo(() => selectVariableNames(project), [project]);

  return (
    <div className="lm-rung-list">
      {project.rungs.map((rung, index) => (
        <RungRow
          key={rung.id}
          rung={rung}
          index={index}
          selected={rung.id === selectedRungId}
          active={rung.id === activeRungId}
          energized={Boolean(rungStates[rung.id])}
          elementStates={elementStates}
          timers={timers}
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
