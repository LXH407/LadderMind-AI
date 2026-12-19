/**
 * 变量表相关类型（阶段 1 冻结契约）
 */

/**
 * 地址区：X 输入 / Y 输出 / M 内部中间继电器 / T 定时器 / C 计数器 / PID 功能块实例；
 * IW / QW / MW 为字区（v1 独立字区，不复用位区字节）。
 */
export type VariableArea = 'X' | 'Y' | 'M' | 'T' | 'C' | 'PID' | 'IW' | 'QW' | 'MW';

/** 字区（16/32 位数值区） */
export type WordArea = 'IW' | 'QW' | 'MW';

/** 变量数据类型 */
export type VariableType = 'BOOL' | 'TIMER' | 'COUNTER' | 'PID' | 'WORD' | 'INT' | 'DINT' | 'REAL' | 'TIME';

/** 变量「当前值」的来源，对应变量表「来源」列 */
export type VariableOrigin =
  | 'template' // 示例场景初值
  | 'local' // 本地程序 / 本地点动
  | 'mobile-remote' // 手机远程
  | 'forced' // 强制值
  | 'plc' // 真实 PLC 读取
  | 'ai'; // AI 生成

/** 远程操作状态，对应变量表「远程操作状态」列 */
export type RemoteValueState = 'readonly' | 'writable' | 'operated' | 'blocked';

/** 变量定义 */
export interface Variable {
  id: string;
  /** 地址（数组为基地址），例如 X0 / Y1 / M10 / T0 / MW0 */
  address: string;
  /** 中文名称 */
  name: string;
  type: VariableType;
  area: VariableArea;
  /**
   * 一维数组上下界（可选）。
   * - 位区（X / Y / M）只允许 BOOL 数组，元素按位连续；
   * - 字区（IW / QW / MW）允许 INT / DINT / REAL / TIME / WORD，按字步长连续。
   * 全局变量不支持 UDT（UDT 只能作为 POU 局部变量 / FB 字段）。
   */
  array?: { lower: number; upper: number };
  /** 阶段 1 的初值（示例场景自带） */
  value: boolean | number;
  /** TON 预设时间（ms），仅 TIMER 使用 */
  presetMs?: number;
  /** 来源：示例初值 / 本地 / 手机远程 ... */
  origin: VariableOrigin;
  /** 是否加入监控 */
  monitored: boolean;
  /** 是否被强制 */
  forced: boolean;
  /** 强制值，仅 forced 为 true 时有效 */
  forcedValue?: boolean | number;
  /** 是否允许手机远程写入 */
  remoteState: RemoteValueState;
  comment?: string;
}

/** 变量表的展示行（project 变量 + 仿真值合并后） */
export interface VariableRowData {
  variable: Variable;
  value: boolean | number;
  origin: VariableOrigin;
  forced: boolean;
  monitored: boolean;
  remoteState: RemoteValueState;
  /** 当前地址是否允许强制（X / M 可，Y / T 不可） */
  forceable: boolean;
}
