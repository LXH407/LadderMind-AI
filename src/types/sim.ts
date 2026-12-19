/**
 * 仿真状态类型：由 engine 扫描周期产出，simStore 合并，UI 只读。
 */
import type { VariableOrigin } from './variable';
import type { PLCConnectionState } from './adapter';
import type { VmTraceEntry } from '../engine/vm';

/** 运行状态：待机 / 运行中 / 已暂停 / 急停 */
export type SimRunStatus = 'idle' | 'running' | 'paused' | 'estopped';

/** PLC 模式：模拟 PLC / 真实 PLC 网关 */
export type PlcMode = 'mock' | 'gateway';

/** 速度档位（墙钟倍率）：1× / 2× / 5× / 10× */
export type SimSpeed = 1 | 2 | 5 | 10;

/** 被控对象场景 */
export type PlantScene = 'motor' | 'conveyor' | 'trafficLight' | 'thermal' | 'generic';

/** 定时器运行时快照 */
export interface SimTimerRuntime {
  address: string;
  /** 关联元件 id，用于在梯形图上标记计时中的 TON */
  elementId: string;
  /** 定时器种类（TON / TOF / TP / TONR） */
  kind?: 'TON' | 'TOF' | 'TP' | 'TONR';
  presetMs: number;
  elapsedMs: number;
  /** 剩余时间（ms） */
  remainMs: number;
  done: boolean;
  /** 输入条件是否成立（计时中） */
  timing: boolean;
  /** 上一扫描输入电平（TOF / TP 的边沿判定依赖它，不能从 timing 推断） */
  lastInput?: boolean;
  /** TONR 复位输入当前电平 */
  reset?: boolean;
}

/** PID 运行时快照（v2） */
export interface SimPidRuntime {
  address: string;
  elementId: string;
  /** 设定值 SP / 过程值 PV / 输出 MV */
  sp: number;
  pv: number;
  mv: number;
  error: number;
  p: number;
  i: number;
  d: number;
  mode: 'auto' | 'manual';
  /** 输出是否被限幅 */
  saturated: boolean;
  /** 本扫描是否执行了采样 */
  sampled: boolean;
  /** 内部状态（跨扫描保持，UI 不直接展示） */
  integralState?: number;
  lastError?: number;
  lastMv?: number;
  initialized?: boolean;
  sampleAccMs?: number;
}

/** 计数器运行时快照（CTU / CTD / CTUD） */
export interface SimCounterRuntime {
  address: string;
  /** 关联元件 id，用于在梯形图上标记计数中的计数器 */
  elementId: string;
  /** 预设值（PV） */
  preset: number;
  /** 当前值（CV） */
  current: number;
  /** 完成位（Q） */
  done: boolean;
  /** 上一扫描的计数输入电平（跨扫描上升沿检测；UI 不展示） */
  lastCU?: boolean;
  lastCD?: boolean;
}

/** 字区映像（v1 独立字区：MW 32 字、IW/QW 各 8 字） */
export interface WordImages {
  IW: number[];
  QW: number[];
  MW: number[];
}

/** I/O 映像快照：长度固定，便于指示灯网格渲染 */
export interface IOSnapshot {
  /** X0..X17 */
  inputs: boolean[];
  /** Y0..Y17 */
  outputs: boolean[];
  /** M0..M31 */
  internal: boolean[];
}

/** 被控对象动画状态（纯展示，由输出映像推导） */
export interface PlantState {
  scene: PlantScene;
  /** 电机：0=停止 1=正转 -1=反转 */
  motorDirection: -1 | 0 | 1;
  /** 电机转速（0~1，用于动画速率） */
  motorSpeed: number;
  /** 传送带位移（px，累计后取模） */
  conveyorOffset: number;
  /** 传送带上工件数（0~3，视觉用） */
  conveyorItems: number;
  /** 交通灯：当前灯色 */
  trafficLight: 'red' | 'yellow' | 'green';
  /** 交通灯剩余秒（视觉倒计时） */
  trafficRemainMs: number;
  /** 恒温箱：当前温度（℃，PID 演示用一阶模型） */
  temperature: number;
  /** 恒温箱：加热功率（0~100，来自 PID 的 MV） */
  heaterPower: number;
}

/**
 * 仿真状态。
 * 高频（每 tick 变化），不持久化，刷新后回到 idle。
 */
export interface SimState {
  status: SimRunStatus;
  plcMode: PlcMode;
  /** 顶栏模式标签，如「模拟 PLC」 */
  adapterLabel: string;
  adapterStatus: PLCConnectionState;
  /** 扫描计数，每次完整扫描 +1，只有复位归零 */
  scanCount: number;
  /** 墙钟扫描间隔（ms），由速度档位推导 */
  cycleMs: number;
  /** 速度倍率 */
  speed: SimSpeed;
  /** 地址 → 当前值（X/Y/M 为布尔，T 为已计时 ms） */
  values: Record<string, boolean | number>;
  /** 地址 → 当前值来源（本地点动 / 手机远程覆盖） */
  origins: Record<string, VariableOrigin>;
  /** 强制表：地址 → 强制值（仅 X / M 可强制，Y 不可） */
  forced: Record<string, boolean>;
  /** 定时器运行时（按项目中的 TON 元件顺序） */
  timers: SimTimerRuntime[];
  /** 计数器运行时（按项目中的 CTU/CTD/CTUD 元件顺序） */
  counters: SimCounterRuntime[];
  /** PID 运行时（按项目中的 PID 元件顺序） */
  pids: SimPidRuntime[];
  /** 字区映像（MW / IW / QW） */
  words: WordImages;
  /** 梯级通断结果：rungId → 是否导电 */
  rungStates: Record<string, boolean>;
  /** 元件得电：elementId → 是否得电 */
  elementStates: Record<string, boolean>;
  /** 扫描头所在梯级（用于「当前执行梯级」高亮） */
  activeRungId: string | null;
  /** 扫描末所在的 POU（v3 多 POU：单步 / 监视显示「当前 POU / 梯级」） */
  activePouId?: string | null;
  activePouName?: string | null;
  /** 实例区字段快照（FB 状态跨扫描保持） */
  fbFields?: number[];
  /** 最近一次扫描的调用轨迹（仅在单步调试时写入） */
  callTrace?: VmTraceEntry[];
  /** 扫描末刷新的输出映像 */
  io: IOSnapshot;
  /** 被控对象动画状态 */
  plant: PlantState;
  /** 最近一次扫描时间（ISO 字符串） */
  lastScanAt: string | null;
  /** 最近一次扫描耗时（ms） */
  lastScanDurationMs: number;
}

/** 单次扫描结果：不可变，供 UI 追溯与后续 AI 解释卡引用 */
export interface ScanResult {
  scanCount: number;
  durationMs: number;
  /** 本扫描开始前的 X 输入映像 */
  inputsBefore: boolean[];
  /** 扫描末刷新的 I/O 映像 */
  io: IOSnapshot;
  values: Record<string, boolean | number>;
  timers: SimTimerRuntime[];
  counters: SimCounterRuntime[];
  pids: SimPidRuntime[];
  words: WordImages;
  rungStates: Record<string, boolean>;
  elementStates: Record<string, boolean>;
  activeRungId: string | null;
  activePouId?: string | null;
  activePouName?: string | null;
  /** 实例区字段快照（v3） */
  fbFields?: number[];
  /** 调用轨迹（单步调试） */
  callTrace?: VmTraceEntry[];
  plant: PlantState;
  /** 本扫描中有变化的地址 */
  changed: string[];
}
