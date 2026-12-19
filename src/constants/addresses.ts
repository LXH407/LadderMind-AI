/** 地址区显示名与配色语义，供各面板共享 */
import type { ElementKind, SimSpeed, VariableArea } from '../types';

export const AREA_LABELS: Record<VariableArea, string> = {
  X: '输入',
  Y: '输出',
  M: '中间继电器',
  T: '定时器',
  C: '计数器',
  PID: 'PID 实例',
  IW: '输入字',
  QW: '输出字',
  MW: '中间字',
};


/** 变量表「来源」列的展示文案 */
export const ORIGIN_LABELS = {
  template: '示例初值',
  local: '本地程序',
  'mobile-remote': '手机远程',
  forced: '强制值',
  plc: '真实 PLC',
  ai: 'AI 生成',
} as const;

/** 变量表「远程操作状态」列的展示文案 */
export const REMOTE_STATE_LABELS = {
  readonly: '只读',
  writable: '可远程写',
  operated: '已远程操作',
  blocked: '禁止远程',
} as const;

/** 远程连接状态展示文案 */
export const CONNECTION_LABELS = {
  disconnected: '未连接',
  connecting: '连接中',
  connected: '已连接',
  demo: '演示模式',
} as const;

/** 运行状态展示文案 */
export const SIM_STATUS_LABELS = {
  idle: '待机',
  running: '运行中',
  paused: '已暂停',
  estopped: '急停',
} as const;

/** 速度档位：墙钟倍率 */
export const SPEED_OPTIONS: SimSpeed[] = [1, 2, 5, 10];

/** 元件种类展示文案（调色板 / 检查器共用） */
export const ELEMENT_KIND_LABELS: Record<ElementKind, string> = {
  NO: '常开',
  NC: '常闭',
  COIL: '线圈',
  SET: '置位',
  RESET: '复位',
  TON: 'TON',
  TOF: 'TOF',
  TP: 'TP',
  TONR: 'TONR',
  CTU: 'CTU',
  CTD: 'CTD',
  CTUD: 'CTUD',
  CMP: '比较',
  MATH: '运算',
  PID: 'PID',
  CALL: '调用',
  INTERLOCK: '互锁',
};

/** 梯形图元件图形符号 */
export const ELEMENT_GLYPHS: Record<ElementKind, string> = {
  NO: '┤ ├',
  NC: '┤/├',
  COIL: '( )',
  SET: '(S)',
  RESET: '(R)',
  TON: 'TON',
  TOF: 'TOF',
  TP: 'TP',
  TONR: 'TONR',
  CTU: 'CTU',
  CTD: 'CTD',
  CTUD: 'CTUD',
  CMP: '>=',
  MATH: ':=',
  PID: 'PID',
  CALL: 'FB',
  INTERLOCK: '锁',
};

/** 新增元件时的默认地址（保证一次插入即可用） */
export const DEFAULT_ELEMENT_ADDRESS: Record<ElementKind, string> = {
  NO: 'X0',
  NC: 'X0',
  COIL: 'Y0',
  SET: 'Y0',
  RESET: 'Y0',
  TON: 'T0',
  TOF: 'T1',
  TP: 'T2',
  TONR: 'T3',
  CTU: 'C0',
  CTD: 'C0',
  CTUD: 'C0',
  CMP: '',
  MATH: '',
  PID: 'PID0',
  CALL: '',
  INTERLOCK: '',
};

/** 新增定时器时的默认预设（ms） */
export const DEFAULT_TIMER_PRESET: Record<'TON' | 'TOF' | 'TP' | 'TONR', number> = {
  TON: 3000,
  TOF: 3000,
  TP: 1000,
  TONR: 2000,
};

/** TON 预设快捷档（ms） */
export const PRESET_SHORTCUTS = [500, 1000, 3000, 5000, 10000];
