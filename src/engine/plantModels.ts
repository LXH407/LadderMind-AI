/**
 * 被控对象模型：由输出映像推导动画状态。
 * 动画组件只消费 PlantState，不自行读 store、不自行计时。
 */
import type { IOSnapshot, PlantScene, PlantState, SimTimerRuntime, WordImages } from '../types';

export function resolveScene(templateId?: string): PlantScene {
  switch (templateId) {
    case 'motor-forward-reverse':
      return 'motor';
    case 'conveyor-delay-stop':
    case 'conveyor-tof':
      return 'conveyor';
    case 'traffic-light':
      return 'trafficLight';
    case 'pid-thermal':
      return 'thermal';
    default:
      return 'generic';
  }
}

export function createPlantState(scene: PlantScene): PlantState {
  return {
    scene,
    motorDirection: 0,
    motorSpeed: 0,
    conveyorOffset: 0,
    conveyorItems: 0,
    trafficLight: 'red',
    trafficRemainMs: 0,
    temperature: 25,
    heaterPower: 0,
  };
}

/**
 * 恒温箱一阶模型（仅用于 PID 演示，不追求物理精度）：
 * `T' = 25 + 加热功率 × 3.0 - (T - 25) × 0.05`（每秒），
 * 满功率平衡点约 85℃，SP=60℃ 时稳态 MV 约 66%。
 */
const THERMAL_AMBIENT = 25;
const THERMAL_GAIN = 3.0;
const THERMAL_LOSS = 0.05;

function deriveThermal(prev: PlantState, words: WordImages | undefined, stepMs: number): PlantState {
  const mv = Number(words?.QW?.[0]) || 0;
  const power = Math.min(100, Math.max(0, mv));
  const dt = Math.max(0, stepMs) / 1000;
  const heat = (power / 100) * THERMAL_GAIN;
  const loss = (prev.temperature - THERMAL_AMBIENT) * THERMAL_LOSS;
  const temperature = Math.min(200, Math.max(THERMAL_AMBIENT, prev.temperature + (heat - loss) * dt));
  return { ...prev, scene: 'thermal', temperature, heaterPower: power };
}

/** Y0 正转、Y1 反转；Y0 驱动传送带；Y0/Y1/Y2 对应红/黄/绿；PID 场景读 QW0 作为加热功率 */
export function derivePlant(
  scene: PlantScene,
  io: IOSnapshot,
  timers: SimTimerRuntime[],
  prev: PlantState,
  words?: WordImages,
  stepMs = 100,
): PlantState {
  const y0 = Boolean(io.outputs[0]);
  const y1 = Boolean(io.outputs[1]);
  const y2 = Boolean(io.outputs[2]);

  if (scene === 'thermal') return deriveThermal(prev, words, stepMs);

  if (scene === 'motor') {
    const direction: -1 | 0 | 1 = y1 && !y0 ? -1 : y0 ? 1 : 0;
    return {
      ...prev,
      scene,
      motorDirection: direction,
      motorSpeed: direction === 0 ? 0 : 1,
    };
  }

  if (scene === 'conveyor') {
    const offset = y0 ? (prev.conveyorOffset + 6) % 240 : prev.conveyorOffset;
    return {
      ...prev,
      scene,
      conveyorOffset: offset,
      conveyorItems: y2 ? 3 : y1 ? 2 : y0 ? 1 : 0,
    };
  }

  if (scene === 'trafficLight') {
    const light: PlantState['trafficLight'] = y2 ? 'green' : y1 ? 'yellow' : 'red';
    const timer = timers.find((item) => item.timing) ?? timers[0];
    return {
      ...prev,
      scene,
      trafficLight: light,
      trafficRemainMs: timer ? timer.remainMs : 0,
    };
  }

  return { ...prev, scene };
}
