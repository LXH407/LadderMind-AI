import type { IOSnapshot, PlantState, SimTimerRuntime } from '../../types';
import ConveyorPlant from './plants/ConveyorPlant';
import GenericPlant from './plants/GenericPlant';
import MotorPlant from './plants/MotorPlant';
import ThermalPlant from './plants/ThermalPlant';
import TrafficLightPlant from './plants/TrafficLightPlant';

interface PlantAnimationProps {
  plant: PlantState;
  io: IOSnapshot;
  timers: SimTimerRuntime[];
  animations: boolean;
}

/** 被控对象动画调度：只消费 PlantState，不自行计时 */
export function PlantAnimation({ plant, io, timers, animations }: PlantAnimationProps) {
  switch (plant.scene) {
    case 'motor':
      return <MotorPlant plant={plant} timers={timers} animations={animations} />;
    case 'conveyor':
      return <ConveyorPlant plant={plant} animations={animations} />;
    case 'trafficLight':
      return <TrafficLightPlant plant={plant} />;
    case 'thermal':
      return <ThermalPlant plant={plant} animations={animations} />;
    default:
      return <GenericPlant io={io} />;
  }
}

export default PlantAnimation;
