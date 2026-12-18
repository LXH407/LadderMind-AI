import type { PlantState } from '../../../types';
import { formatDuration } from '../../../utils/time';

interface TrafficLightPlantProps {
  plant: PlantState;
}

/** 交通灯：Y0 红 / Y1 黄 / Y2 绿（与示例模板一致） */
export function TrafficLightPlant({ plant }: TrafficLightPlantProps) {
  const light = plant.trafficLight;

  return (
    <div className="lm-plant lm-plant--light">
      <div className="lm-light" role="img" aria-label={`交通灯当前 ${light}`}>
        <span className={`lm-light__lamp lm-light__lamp--red${light === 'red' ? ' is-on' : ''}`} />
        <span className={`lm-light__lamp lm-light__lamp--yellow${light === 'yellow' ? ' is-on' : ''}`} />
        <span className={`lm-light__lamp lm-light__lamp--green${light === 'green' ? ' is-on' : ''}`} />
      </div>
      <div className="lm-plant__info">
        <span className={`lm-plant__state lm-plant__state--on`}>
          {light === 'red' ? '红灯' : light === 'yellow' ? '黄灯' : '绿灯'}
        </span>
        <span className="lm-plant__meta">
          Y0 红 / Y1 黄 / Y2 绿 · 剩余 {formatDuration(plant.trafficRemainMs)}
        </span>
      </div>
    </div>
  );
}

export default TrafficLightPlant;
