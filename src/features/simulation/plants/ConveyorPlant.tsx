import type { PlantState } from '../../../types';

interface ConveyorPlantProps {
  plant: PlantState;
  animations: boolean;
}

/** 传送带：Y0 运行时皮带位移（真实输出驱动），工件数随 Y1/Y2 变化 */
export function ConveyorPlant({ plant, animations }: ConveyorPlantProps) {
  const running = plant.conveyorItems > 0;
  const items = Math.max(0, Math.min(3, plant.conveyorItems));

  return (
    <div className="lm-plant lm-plant--conveyor">
      <div
        className={`lm-conveyor${running ? ' is-running' : ''}${animations ? '' : ' is-static'}`}
        style={{ backgroundPositionX: `${-plant.conveyorOffset}px` }}
      >
        <span className="lm-conveyor__belt" aria-hidden="true" />
        <span className="lm-conveyor__items" aria-hidden="true">
          {Array.from({ length: items }).map((_, index) => (
            <span key={index} className="lm-conveyor__item" style={{ left: `${18 + index * 30}%` }} />
          ))}
        </span>
      </div>
      <div className="lm-plant__info">
        <span className={`lm-plant__state lm-plant__state--${running ? 'on' : 'off'}`}>
          传送带{running ? '运行' : '停止'}
        </span>
        <span className="lm-plant__meta">Y0 驱动皮带 · 工件 {items} 个</span>
      </div>
    </div>
  );
}

export default ConveyorPlant;
