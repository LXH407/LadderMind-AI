/**
 * 功能块类型库（v3）。
 *
 * 设计目标：内建功能块（TON / TOF / TP / TONR / CTU / CTD / CTUD / PID）与用户自定义 FB
 * 使用**同一套**实例化与调用语义：
 * - 实例声明在 POU 的局部变量表（`VAR` / `VAR_INPUT` ...），类型为本库中的类型名；
 * - 梯形图里用 `CALL` 元件调用实例，引脚绑定写在 `call.inputs / call.outputs`；
 * - 实例数据区按实例路径（如 `MAIN.MyTimer`）分配，跨扫描保持，多实例互不干扰。
 *
 * 内建类型只描述「引脚 + 实例字段布局」，运行语义仍在 `engine/vm.ts` 里实现，
 * 这样编译器只需要知道字段偏移，不必理解 PID 积分之类的细节。
 */
import type { ElementaryTypeName } from '../types';

/** 引脚方向 */
export type FbPinDirection = 'IN' | 'OUT';

export interface FbPinDef {
  name: string;
  type: ElementaryTypeName;
  direction: FbPinDirection;
  /** 说明（属性面板提示用） */
  hint?: string;
}

/** 内建 FB 的实例字段（运行期状态，不出现在梯形图上） */
export interface FbStateFieldDef {
  name: string;
  /** 该字段在实例块内的相对下标（单位：字段，VM 内部按 double 存储） */
  index: number;
  hint?: string;
}

export interface FbTypeDef {
  name: string;
  /** 显示名（属性面板 / 元件库） */
  label: string;
  kind: 'builtin' | 'user';
  pins: FbPinDef[];
  /** 实例字段数（VM 按字段数分配实例块） */
  fieldCount: number;
  stateFields: FbStateFieldDef[];
  hint: string;
}

const BOOL: ElementaryTypeName = 'BOOL';
const INT: ElementaryTypeName = 'INT';
const TIME: ElementaryTypeName = 'TIME';

const TIMER_PINS: FbPinDef[] = [
  { name: 'IN', type: BOOL, direction: 'IN', hint: '使能输入' },
  { name: 'PT', type: TIME, direction: 'IN', hint: '预设时间（ms）' },
  { name: 'Q', type: BOOL, direction: 'OUT', hint: '完成位' },
  { name: 'ET', type: TIME, direction: 'OUT', hint: '已计时（ms）' },
];

const TIMER_FIELDS: FbStateFieldDef[] = [
  { name: 'elapsedMs', index: 0 },
  { name: 'presetMs', index: 1 },
  { name: 'flags', index: 2, hint: 'bit0 done / bit1 lastInput / bit2 active / bit3 reset' },
];

/** 计数器字段：preset / current / done / lastCU / lastCD */
const COUNTER_FIELDS: FbStateFieldDef[] = [
  { name: 'preset', index: 0 },
  { name: 'current', index: 1 },
  { name: 'done', index: 2 },
  { name: 'lastCU', index: 3 },
  { name: 'lastCD', index: 4 },
];

const COUNTER_PINS_COMMON: FbPinDef[] = [
  { name: 'PV', type: INT, direction: 'IN', hint: '预设值' },
  { name: 'Q', type: BOOL, direction: 'OUT', hint: '完成位' },
  { name: 'CV', type: INT, direction: 'OUT', hint: '当前值' },
];

/** PID 字段：积分 / 上次误差 / 上次输出 / 已初始化 / 采样累加 / 上次自动 / 自动已见 */
const PID_FIELDS: FbStateFieldDef[] = [
  { name: 'integral', index: 0 },
  { name: 'lastError', index: 1 },
  { name: 'lastMv', index: 2 },
  { name: 'initialized', index: 3 },
  { name: 'sampleAccMs', index: 4 },
  { name: 'lastAuto', index: 5 },
  { name: 'autoSeen', index: 6 },
];

const BUILTIN_LIST: FbTypeDef[] = [
  {
    name: 'TON',
    label: 'TON 接通延时',
    kind: 'builtin',
    pins: TIMER_PINS,
    fieldCount: 3,
    stateFields: TIMER_FIELDS,
    hint: 'IN 导通并保持 PT 后 Q=1；IN 断开立即复位',
  },
  {
    name: 'TOF',
    label: 'TOF 断电延时',
    kind: 'builtin',
    pins: TIMER_PINS,
    fieldCount: 3,
    stateFields: TIMER_FIELDS,
    hint: 'IN 断开后 Q 继续保持 PT 时间再断开',
  },
  {
    name: 'TP',
    label: 'TP 脉冲',
    kind: 'builtin',
    pins: TIMER_PINS,
    fieldCount: 3,
    stateFields: TIMER_FIELDS,
    hint: 'IN 上升沿输出一个宽度为 PT 的单脉冲',
  },
  {
    name: 'TONR',
    label: 'TONR 保持型接通延时',
    kind: 'builtin',
    pins: [...TIMER_PINS.slice(0, 2), { name: 'R', type: BOOL, direction: 'IN', hint: '复位输入' }, ...TIMER_PINS.slice(2)],
    fieldCount: 3,
    stateFields: TIMER_FIELDS,
    hint: 'IN 断开时保持累计时间，R=1 清零',
  },
  {
    name: 'CTU',
    label: 'CTU 加计数',
    kind: 'builtin',
    pins: [
      { name: 'CU', type: BOOL, direction: 'IN', hint: '计数输入（上升沿）' },
      { name: 'R', type: BOOL, direction: 'IN', hint: '复位' },
      ...COUNTER_PINS_COMMON,
    ],
    fieldCount: 5,
    stateFields: COUNTER_FIELDS,
    hint: '每个上升沿 CV+1，达到 PV 后 Q=1',
  },
  {
    name: 'CTD',
    label: 'CTD 减计数',
    kind: 'builtin',
    pins: [
      { name: 'CD', type: BOOL, direction: 'IN', hint: '计数输入（上升沿）' },
      { name: 'LD', type: BOOL, direction: 'IN', hint: '装载预设值' },
      ...COUNTER_PINS_COMMON,
    ],
    fieldCount: 5,
    stateFields: COUNTER_FIELDS,
    hint: '每个上升沿 CV-1，CV 到 0 后 Q=1',
  },
  {
    name: 'CTUD',
    label: 'CTUD 加减计数',
    kind: 'builtin',
    pins: [
      { name: 'CU', type: BOOL, direction: 'IN', hint: '加计数输入' },
      { name: 'CD', type: BOOL, direction: 'IN', hint: '减计数输入' },
      { name: 'R', type: BOOL, direction: 'IN', hint: '复位' },
      ...COUNTER_PINS_COMMON,
    ],
    fieldCount: 5,
    stateFields: COUNTER_FIELDS,
    hint: '加 / 减计数与复位',
  },
  {
    name: 'PID',
    label: 'PID 控制器',
    kind: 'builtin',
    pins: [
      { name: 'PV', type: INT, direction: 'IN', hint: '过程值' },
      { name: 'SP', type: INT, direction: 'IN', hint: '设定值' },
      { name: 'AUTO', type: BOOL, direction: 'IN', hint: '1=自动（留空始终自动）' },
      { name: 'MANUAL', type: INT, direction: 'IN', hint: '手动输出值' },
      { name: 'MV', type: INT, direction: 'OUT', hint: '输出' },
    ],
    fieldCount: 7,
    stateFields: PID_FIELDS,
    hint: '整定参数保存在实例区，按实例而非地址存状态',
  },
];

export const BUILTIN_FB_TYPES: Record<string, FbTypeDef> = Object.fromEntries(
  BUILTIN_LIST.map((def) => [def.name, def]),
);

/** 所有内建 FB 类型名（顺序固定，供 UI 下拉框使用） */
export const BUILTIN_FB_NAMES: string[] = BUILTIN_LIST.map((def) => def.name);

export function isBuiltinFbType(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(BUILTIN_FB_TYPES, name.toUpperCase());
}

export function builtinFbType(name: string): FbTypeDef | undefined {
  return BUILTIN_FB_TYPES[name.toUpperCase()];
}

/** 基本类型判定（非基本类型 = FB 类型名） */
const ELEMENTARY_TYPES: ElementaryTypeName[] = ['BOOL', 'INT', 'DINT', 'REAL', 'TIME', 'WORD'];

export function isElementaryType(name: string): name is ElementaryTypeName {
  return ELEMENTARY_TYPES.includes(name.toUpperCase() as ElementaryTypeName);
}

/** 基本类型归一化；非法返回 null */
export function normalizeElementaryType(name: string): ElementaryTypeName | null {
  const upper = name.trim().toUpperCase();
  return ELEMENTARY_TYPES.includes(upper as ElementaryTypeName) ? (upper as ElementaryTypeName) : null;
}

/** 类型是否按数值参与比较 / 运算 */
export function isNumericType(name: string): boolean {
  return ['INT', 'DINT', 'REAL', 'WORD', 'TIME'].includes(name.toUpperCase());
}

/** 引脚默认绑定值（新增 CALL 元件时预填） */
export function defaultPinBindings(fbType: string): { inputs: Record<string, string>; outputs: Record<string, string> } {
  const def = builtinFbType(fbType);
  const inputs: Record<string, string> = {};
  const outputs: Record<string, string> = {};
  for (const pin of def?.pins ?? []) {
    if (pin.direction === 'IN') inputs[pin.name] = pin.type === 'TIME' ? '1000' : pin.type === 'BOOL' ? '' : '0';
    else outputs[pin.name] = '';
  }
  return { inputs, outputs };
}
