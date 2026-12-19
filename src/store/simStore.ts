/**
 * 仿真 store：唯一时钟推进的落点。
 * reducer 内部调用纯 TS 引擎，把 ScanResult 合并成新的 SimState，
 * 对未变化的数组/对象复用旧引用，避免高频 tick 触发无意义渲染。
 */
import { createStore } from './createStore';
import type {
  LadderProject,
  PLCConnectionState,
  PlcMode,
  SimSpeed,
  SimState,
  VariableOrigin,
} from '../types';
import { createInitialSimState, scanIntervalMs, stepSimState, stepSimStateBatch } from '../engine';
import { nowIso } from '../utils/time';

export type SimAction =
  | { type: 'sim/init'; project: LadderProject; adapterLabel?: string; adapterStatus?: PLCConnectionState }
  | { type: 'sim/run' }
  | { type: 'sim/pause' }
  | { type: 'sim/estop' }
  /** 解除急停锁存：与复位解耦，单独清锁存并回到待机 */
  | { type: 'sim/releaseEstop'; project: LadderProject }
  | { type: 'sim/reset'; project: LadderProject }
  | { type: 'sim/advance'; project: LadderProject; scans: number; inputs?: boolean[] }
  | { type: 'sim/step'; project: LadderProject; inputs?: boolean[] }
  /** 显式写值：远程 / 本地都可用，origin 决定变量表来源列 */
  | { type: 'sim/setInput'; address: string; value: boolean; origin: VariableOrigin }
  | { type: 'sim/toggleInput'; address: string; origin: VariableOrigin }
  | { type: 'sim/force'; address: string; value: boolean | null }
  | { type: 'sim/setSpeed'; speed: SimSpeed }
  | { type: 'sim/setAdapter'; label: string; status: PLCConnectionState; plcMode: PlcMode };

export type SimSlice = SimState;

const EMPTY_PROJECT: LadderProject = {
  schemaVersion: 1,
  id: 'empty',
  name: '空项目',
  description: '',
  createdAt: nowIso(),
  updatedAt: nowIso(),
  rungs: [],
  variables: [],
  meta: {},
};

export const initialSimState: SimSlice = createInitialSimState(EMPTY_PROJECT);

/** 只允许 X 区输入点切换（真实 PLC 的输入映像由现场信号决定） */
function isInputAddress(address: string): boolean {
  return /^X\d{1,3}$/i.test(address);
}

/** 可强制区：X 与 M（Y 由扫描写入，不可强制） */
function isForceableAddress(address: string): boolean {
  return /^[XM]\d{1,3}$/i.test(address);
}

export function simReducer(state: SimSlice, action: SimAction): SimSlice {
  switch (action.type) {
    case 'sim/init':
      return {
        ...createInitialSimState(action.project, {
          adapterLabel: state.adapterLabel,
          adapterStatus: state.adapterStatus,
          cycleMs: scanIntervalMs(state.speed),
        }),
      };
    case 'sim/run':
      if (state.status === 'estopped') return state;
      return state.status === 'running' ? state : { ...state, status: 'running', lastScanAt: nowIso() };
    case 'sim/pause':
      return state.status === 'paused' ? state : { ...state, status: 'paused' };
    case 'sim/estop': {
      const outputs = state.io.outputs.map(() => false);
      const values = { ...state.values };
      Object.keys(values).forEach((address) => {
        if (/^Y\d{1,3}$/i.test(address)) values[address] = false;
      });
      return {
        ...state,
        status: 'estopped',
        values,
        io: { ...state.io, outputs },
        timers: state.timers.map((timer) => ({ ...timer, timing: false })),
        lastScanAt: nowIso(),
      };
    }
    case 'sim/releaseEstop':
      // 解除急停 = 清锁存并回到待机（复位语义），但只由显式的解除入口触发
      return {
        ...createInitialSimState(action.project, {
          adapterLabel: state.adapterLabel,
          adapterStatus: state.adapterStatus,
          cycleMs: scanIntervalMs(state.speed),
        }),
        speed: state.speed,
      };
    case 'sim/reset': {
      const next = {
        ...createInitialSimState(action.project, {
          adapterLabel: state.adapterLabel,
          adapterStatus: state.adapterStatus,
          cycleMs: scanIntervalMs(state.speed),
        }),
        speed: state.speed,
      };
      // 复位不解除急停锁存（design §10.6）：急停态下复位只清运行数据，状态保持
      return state.status === 'estopped' ? { ...next, status: 'estopped' } : next;
    }
    case 'sim/advance': {
      if (state.status !== 'running' || action.scans <= 0) return state;
      const next = stepSimStateBatch(action.project, state, Math.min(action.scans, 200), {
        inputs: action.inputs,
        forced: state.forced,
      });
      return next;
    }
    case 'sim/step': {
      if (state.status === 'estopped') return state;
      const next = stepSimState(action.project, { ...state, status: 'paused' }, {
        inputs: action.inputs,
        forced: state.forced,
        trace: true,
      });
      return next;
    }
    case 'sim/setInput': {
      if (!isInputAddress(action.address)) return state;
      const address = action.address.toUpperCase();
      const value = Boolean(action.value);
      if (Boolean(state.values[address]) === value && state.origins[address] === action.origin) return state;
      return {
        ...state,
        values: { ...state.values, [address]: value },
        origins: { ...state.origins, [address]: action.origin },
      };
    }
    case 'sim/toggleInput': {
      if (!isInputAddress(action.address)) return state;
      const value = !Boolean(state.values[action.address]);
      return {
        ...state,
        values: { ...state.values, [action.address]: value },
        origins: { ...state.origins, [action.address]: action.origin },
      };
    }
    case 'sim/force': {
      if (!isForceableAddress(action.address)) return state;
      const forced = { ...state.forced };
      if (action.value === null) {
        delete forced[action.address];
      } else {
        forced[action.address] = action.value;
      }
      return { ...state, forced };
    }
    case 'sim/setSpeed': {
      const speed = action.speed;
      if (speed === state.speed) return state;
      return { ...state, speed, cycleMs: scanIntervalMs(speed) };
    }
    case 'sim/setAdapter':
      return { ...state, adapterLabel: action.label, adapterStatus: action.status, plcMode: action.plcMode };
    default:
      return state;
  }
}

export const simStore = createStore<SimSlice, SimAction>('sim', simReducer, initialSimState);
