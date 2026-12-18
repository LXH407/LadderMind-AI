/**
 * 被控对象模型：由输出映像推导动画状态。
 * 动画组件只消费 PlantState，不自行读 store、不自行计时。
 */
import type { IOSnapshot, PlantScene, PlantState, SimTimerRuntime } from '../types';

export function resolveScene(templateId?: string): PlantScene {
  switch (templateId) {
    case 'motor-forward-reverse':
      return 'motor';
    case 'conveyor-delay-stop':
      return 'conveyor';
    case 'traffic-light':
      return 'trafficLight';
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
  };
}

/** Y0 正转、Y1 反转；Y0 驱动传送带；Y0/Y1/Y2 对应红/黄/绿 */
export function derivePlant(
  scene: PlantScene,
  io: IOSnapshot,
  timers: SimTimerRuntime[],
  prev: PlantState,
): PlantState {
  const y0 = Boolean(io.outputs[0]);
  const y1 = Boolean(io.outputs[1]);
  const y2 = Boolean(io.outputs[2]);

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
