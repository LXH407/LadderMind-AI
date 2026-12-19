import type { PlantState, SimTimerRuntime } from '../../../types';
import { useFormatAddress } from '../../../hooks/useAddressDisplay';
import { formatDuration } from '../../../utils/time';
import { toPercent } from '../../../utils/format';

interface MotorPlantProps {
  plant: PlantState;
  timers: SimTimerRuntime[];
  animations: boolean;
}

/** 电机正反转：Y0 正转、Y1 反转，转向与转速由真实输出驱动 */
export function MotorPlant({ plant, timers, animations }: MotorPlantProps) {
  const format = useFormatAddress();
  const direction = plant.motorDirection;
  const label = direction === 1 ? '正转' : direction === -1 ? '反转' : '停止';
  const timer = timers[0];

  return (
    <div className="lm-plant lm-plant--motor">
      <div
        className={`lm-motor lm-motor--${direction === 1 ? 'fwd' : direction === -1 ? 'rev' : 'stop'}${
          animations && direction !== 0 ? ' is-spinning' : ''
        }`}
        data-direction={direction}
      >
        <span className="lm-motor__rotor" aria-hidden="true" />
        <span className="lm-motor__hub" aria-hidden="true" />
        <span className="lm-motor__arrow" aria-hidden="true">
          {direction === 1 ? '↻' : direction === -1 ? '↺' : '·'}
        </span>
      </div>
      <div className="lm-plant__info">
        <span className={`lm-plant__state lm-plant__state--${direction === 0 ? 'off' : 'on'}`}>电机{label}</span>
        <span className="lm-plant__meta">Y0 正转 / Y1 反转</span>
        {timer ? (
          <span className="lm-plant__meta">
            {format(timer.address)} {timer.done ? '已完成' : formatDuration(timer.remainMs)}
            <span className="lm-plant__bar" aria-hidden="true">
              <span style={{ width: `${toPercent(timer.elapsedMs, timer.presetMs)}%` }} />
            </span>
          </span>
        ) : null}
      </div>
    </div>
  );
}

export default MotorPlant;
