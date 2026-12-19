/**
 * 指令集 v1 操作码（对应 docs/compiler-and-instruction-set.md §5）。
 *
 * 编码约定：高字节为组，低字节为组内序号（`0x0101` = 第 1 组第 1 条）。
 * 这里只登记 P1 会真正发射的指令 + 少量已确定编码的邻居，
 * 未实现的指令不登记，避免"查表能查到但执行不了"的假象。
 */
import type { Opcode } from './types';

export const OP = {
  /** 空操作：仅用于承载互锁标注 / 已禁用梯级的源码位置 */
  NOP: 0x0000,

  // 组 0x01：位逻辑
  AND: 0x0101,
  OR: 0x0102,
  XOR: 0x0103,
  NOT: 0x0104,
  LOAD_BIT: 0x0110,
  STORE_BIT: 0x0111,
  SET_BIT: 0x0112,
  RST_BIT: 0x0113,
  EDGE_R: 0x0120,
  EDGE_F: 0x0121,
  SEL: 0x0130,
  /** 局部 / 实例字段读：dst ← 实例字段或 VAR_TEMP 槽 */
  LOAD_LOCAL: 0x0140,
  /** 局部 / 实例字段写：实例字段或 VAR_TEMP 槽 ← a */
  STORE_LOCAL: 0x0141,
  SET_LOCAL: 0x0142,
  RST_LOCAL: 0x0143,
  /** 数组下标地址计算：dst ← base + (index - lower) × stride + offset（带边界检查与钳制） */
  INDEX_ADDR: 0x0144,

  // 组 0x02：定时器
  TON: 0x0201,
  TOF: 0x0202,
  TP: 0x0203,
  TONR: 0x0204,
  TIMER_Q: 0x0210,
  TIMER_ET: 0x0211,

  // 组 0x03：计数器
  CTU: 0x0301,
  CTD: 0x0302,
  CTUD: 0x0303,
  CNT_CV: 0x0310,
  CNT_Q: 0x0311,

  // 组 0x04：比较
  EQ: 0x0401,
  NE: 0x0402,
  LT: 0x0403,
  LE: 0x0404,
  GT: 0x0405,
  GE: 0x0406,

  // 组 0x05：算术与转换
  ADD: 0x0501,
  SUB: 0x0502,
  MUL: 0x0503,
  DIV: 0x0504,
  MOD: 0x0505,
  NEG: 0x0506,
  ABS: 0x0507,
  INC: 0x0508,
  DEC: 0x0509,
  CONV: 0x0510,

  // 组 0x06：位运算
  SHL: 0x0601,
  SHR: 0x0602,
  ROL: 0x0603,
  ROR: 0x0604,
  BAND: 0x0610,
  BOR: 0x0611,
  BXOR: 0x0612,
  BNOT: 0x0613,

  // 组 0x07：传送
  MOV: 0x0701,
  MOV_BLK: 0x0702,
  FILL_BLK: 0x0703,

  // 组 0x08：程序控制
  JMP: 0x0801,
  JMPC: 0x0802,
  CALL: 0x0804,
  RET: 0x0805,
  LOOP_BEGIN: 0x0810,
  LOOP_END: 0x0811,

  // 组 0x09：功能块
  PID: 0x0901,

  // 组 0x0A：数组 / UDT 间接访问
  /** dst ← fields/words[addr]（addr 由 INDEX_ADDR 计算） */
  LOAD_IDX: 0x0A02,
  /** fields/words[addr] ← a（addr 由 INDEX_ADDR 计算） */
  STORE_IDX: 0x0A03,
} as const satisfies Record<string, Opcode>;

export type OpName = keyof typeof OP;

export type OpGroup = 'BIT' | 'TIMER' | 'COUNTER' | 'COMPARE' | 'ARITH' | 'BITWISE' | 'MOVE' | 'CONTROL' | 'MISC';

export interface OpMeta {
  mnemonic: string;
  group: OpGroup;
  /** 操作数顺序说明，发射指令表时用作列名 */
  operands: string;
  /** 该指令触碰的区（用于交叉引用与可见性自检） */
  touchesMemory: boolean;
}

/**
 * 指令元数据表。顺序无关，查表按操作码。
 * `operands` 的字母含义：dst = 目标，a/b/c = 源操作数。
 */
export const OP_META: Record<number, OpMeta> = {
  [OP.NOP]: { mnemonic: 'NOP', group: 'MISC', operands: '-', touchesMemory: false },
  [OP.AND]: { mnemonic: 'AND', group: 'BIT', operands: 'dst,a,b', touchesMemory: false },
  [OP.OR]: { mnemonic: 'OR', group: 'BIT', operands: 'dst,a,b', touchesMemory: false },
  [OP.XOR]: { mnemonic: 'XOR', group: 'BIT', operands: 'dst,a,b', touchesMemory: false },
  [OP.NOT]: { mnemonic: 'NOT', group: 'BIT', operands: 'dst,a', touchesMemory: false },
  [OP.LOAD_BIT]: { mnemonic: 'LOAD_BIT', group: 'BIT', operands: 'dst,bit', touchesMemory: true },
  [OP.STORE_BIT]: { mnemonic: 'STORE_BIT', group: 'BIT', operands: 'bit,a', touchesMemory: true },
  [OP.SET_BIT]: { mnemonic: 'SET_BIT', group: 'BIT', operands: 'bit,a', touchesMemory: true },
  [OP.RST_BIT]: { mnemonic: 'RST_BIT', group: 'BIT', operands: 'bit,a', touchesMemory: true },
  [OP.EDGE_R]: { mnemonic: 'EDGE_R', group: 'BIT', operands: 'dst,a,prev', touchesMemory: false },
  [OP.EDGE_F]: { mnemonic: 'EDGE_F', group: 'BIT', operands: 'dst,a,prev', touchesMemory: false },
  [OP.SEL]: { mnemonic: 'SEL', group: 'BIT', operands: 'dst,cond,a,b', touchesMemory: false },
  [OP.LOAD_LOCAL]: { mnemonic: 'LOAD_LOCAL', group: 'BIT', operands: 'dst,src', touchesMemory: true },
  [OP.STORE_LOCAL]: { mnemonic: 'STORE_LOCAL', group: 'BIT', operands: 'dst,src', touchesMemory: true },
  [OP.SET_LOCAL]: { mnemonic: 'SET_LOCAL', group: 'BIT', operands: 'dst,a', touchesMemory: true },
  [OP.RST_LOCAL]: { mnemonic: 'RST_LOCAL', group: 'BIT', operands: 'dst,a', touchesMemory: true },
  [OP.INDEX_ADDR]: { mnemonic: 'INDEX_ADDR', group: 'BIT', operands: 'dst,index', touchesMemory: false },
  [OP.TON]: { mnemonic: 'TON', group: 'TIMER', operands: 'inst,a,b', touchesMemory: true },
  [OP.TOF]: { mnemonic: 'TOF', group: 'TIMER', operands: 'inst,a,b', touchesMemory: true },
  [OP.TP]: { mnemonic: 'TP', group: 'TIMER', operands: 'inst,a,b', touchesMemory: true },
  [OP.TONR]: { mnemonic: 'TONR', group: 'TIMER', operands: 'inst,a,b,reset', touchesMemory: true },
  [OP.TIMER_Q]: { mnemonic: 'TIMER_Q', group: 'TIMER', operands: 'dst,inst', touchesMemory: true },
  [OP.TIMER_ET]: { mnemonic: 'TIMER_ET', group: 'TIMER', operands: 'dst,inst', touchesMemory: true },
  [OP.CTU]: { mnemonic: 'CTU', group: 'COUNTER', operands: 'inst,a,b,c', touchesMemory: true },
  [OP.CTD]: { mnemonic: 'CTD', group: 'COUNTER', operands: 'inst,a,b,c', touchesMemory: true },
  [OP.CTUD]: { mnemonic: 'CTUD', group: 'COUNTER', operands: 'inst,a,b,c', touchesMemory: true },
  [OP.CNT_CV]: { mnemonic: 'CNT_CV', group: 'COUNTER', operands: 'dst,inst', touchesMemory: true },
  [OP.CNT_Q]: { mnemonic: 'CNT_Q', group: 'COUNTER', operands: 'dst,inst', touchesMemory: true },
  [OP.EQ]: { mnemonic: 'EQ', group: 'COMPARE', operands: 'dst,a,b', touchesMemory: false },
  [OP.NE]: { mnemonic: 'NE', group: 'COMPARE', operands: 'dst,a,b', touchesMemory: false },
  [OP.LT]: { mnemonic: 'LT', group: 'COMPARE', operands: 'dst,a,b', touchesMemory: false },
  [OP.LE]: { mnemonic: 'LE', group: 'COMPARE', operands: 'dst,a,b', touchesMemory: false },
  [OP.GT]: { mnemonic: 'GT', group: 'COMPARE', operands: 'dst,a,b', touchesMemory: false },
  [OP.GE]: { mnemonic: 'GE', group: 'COMPARE', operands: 'dst,a,b', touchesMemory: false },
  [OP.ADD]: { mnemonic: 'ADD', group: 'ARITH', operands: 'dst,a,b,en', touchesMemory: true },
  [OP.SUB]: { mnemonic: 'SUB', group: 'ARITH', operands: 'dst,a,b,en', touchesMemory: true },
  [OP.MUL]: { mnemonic: 'MUL', group: 'ARITH', operands: 'dst,a,b,en', touchesMemory: true },
  [OP.DIV]: { mnemonic: 'DIV', group: 'ARITH', operands: 'dst,a,b,en', touchesMemory: true },
  [OP.MOD]: { mnemonic: 'MOD', group: 'ARITH', operands: 'dst,a,b,en', touchesMemory: true },
  [OP.NEG]: { mnemonic: 'NEG', group: 'ARITH', operands: 'dst,a,en', touchesMemory: true },
  [OP.ABS]: { mnemonic: 'ABS', group: 'ARITH', operands: 'dst,a,en', touchesMemory: true },
  [OP.CONV]: { mnemonic: 'CONV', group: 'ARITH', operands: 'dst,a,en', touchesMemory: true },
  [OP.SHL]: { mnemonic: 'SHL', group: 'BITWISE', operands: 'dst,a,b,en', touchesMemory: true },
  [OP.SHR]: { mnemonic: 'SHR', group: 'BITWISE', operands: 'dst,a,b,en', touchesMemory: true },
  [OP.ROL]: { mnemonic: 'ROL', group: 'BITWISE', operands: 'dst,a,b,en', touchesMemory: true },
  [OP.ROR]: { mnemonic: 'ROR', group: 'BITWISE', operands: 'dst,a,b,en', touchesMemory: true },
  [OP.MOV]: { mnemonic: 'MOV', group: 'MOVE', operands: 'dst,a,en', touchesMemory: true },
  [OP.PID]: { mnemonic: 'PID', group: 'MISC', operands: 'inst,pv,sp,mv', touchesMemory: true },
  [OP.LOAD_IDX]: { mnemonic: 'LOAD_IDX', group: 'MOVE', operands: 'dst,addr', touchesMemory: true },
  [OP.STORE_IDX]: { mnemonic: 'STORE_IDX', group: 'MOVE', operands: 'addr,a', touchesMemory: true },
  [OP.JMP]: { mnemonic: 'JMP', group: 'CONTROL', operands: 'label', touchesMemory: false },
  [OP.JMPC]: { mnemonic: 'JMPC', group: 'CONTROL', operands: 'label,a', touchesMemory: false },
  [OP.CALL]: { mnemonic: 'CALL', group: 'CONTROL', operands: 'inst,fb,enable', touchesMemory: true },
  [OP.RET]: { mnemonic: 'RET', group: 'CONTROL', operands: '-', touchesMemory: false },
};

/** 操作码 → 助记符；未知操作码返回 `OP_0xXXXX`，便于定位未登记指令 */
export function mnemonicOf(op: Opcode): string {
  return OP_META[op]?.mnemonic ?? `OP_0x${op.toString(16).toUpperCase().padStart(4, '0')}`;
}

/** 操作数模式（语义同上），未知时返回 `?` */
export function operandsOf(op: Opcode): string {
  return OP_META[op]?.operands ?? '?';
}
