import type { PlantState } from '../../../types';

interface ThermalPlantProps {
  plant: PlantState;
  animations: boolean;
}

/** 恒温箱被控对象：展示温度与加热功率（PID 演示用一阶模型） */
export function ThermalPlant({ plant, animations }: ThermalPlantProps) {
  const temperature = plant.temperature;
  const power = plant.heaterPower;
  // 25℃ 环境温度 ~ 100℃ 显示上限
  const percent = Math.min(100, Math.max(0, ((temperature - 25) / 75) * 100));
  return (
    <div className="lm-plant lm-plant--thermal" data-plant="thermal" aria-label="恒温箱被控对象">
      <div className={`lm-thermal__box${power > 0 ? ' is-heating' : ''}${animations ? ' is-animated' : ''}`}>
        <span className="lm-thermal__glow" aria-hidden="true" />
        <span className="lm-thermal__value" data-thermal-temp={temperature.toFixed(1)}>
          {temperature.toFixed(1)}℃
        </span>
        <span className="lm-thermal__label">箱内温度</span>
        <span className="lm-thermal__gauge" aria-hidden="true">
          <span className="lm-thermal__gauge-fill" style={{ height: `${percent}%` }} />
        </span>
      </div>
      <div className="lm-thermal__heater">
        <span className="lm-thermal__heater-label">加热功率</span>
        <span className="lm-thermal__heater-track" aria-hidden="true">
          <span className="lm-thermal__heater-fill" style={{ width: `${power}%` }} />
        </span>
        <span className="lm-thermal__heater-value">{Math.round(power)}%</span>
      </div>
    </div>
  );
}

export default ThermalPlant;
