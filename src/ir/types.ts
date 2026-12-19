/**
 * 类型化三地址中间表示（IR）——P1 契约。
 *
 * 依赖方向：`types ← ir ← compiler`。本目录不 import store / engine / features，
 * 只允许引用 `src/types`（最底层的数据契约）。
 *
 * 设计约束（对应 docs/compiler-and-instruction-set.md §2.1）：
 * - IR 可 JSON 序列化、可哈希，不含时间戳与随机值；
 * - 指令固定 4 操作数（dst / a / b / c），缺省为空；
 * - 隐式类型转换在 lowering 阶段显式插入 CONV；
 * - 定时器/计数器状态只存在于实例区（instance slot），不按地址隐式存储。
 */
import type { Rung } from '../types';

/** 产物格式版本：结构变化时 +1，缓存键随之变化 */
export const IR_VERSION = 3;

/** 编译器版本：任何影响产物的改动都要 +1（指纹缓存的安全边界） */
export const COMPILER_VERSION = '0.4.0-ir-v3-multi-pou';

/* ---------------- 类型系统 ---------------- */

/**
 * 基本类型标识。
 * P1 只落地 LD 编译所需的 6 个：BOOL / INT / DINT / REAL / TIME + WORD（字区占位）。
 * SINT / UINT / LREAL 等按文档 §2.2 列为后续阶段，不在此处假装支持。
 */
export type ElementaryTypeId = 'BOOL' | 'INT' | 'DINT' | 'REAL' | 'TIME' | 'WORD';

/** 各基本类型占用的位宽（内存布局与地址换算的唯一来源） */
export const ELEMENTARY_BITS: Record<ElementaryTypeId, number> = {
  BOOL: 1,
  INT: 16,
  DINT: 32,
  REAL: 32,
  TIME: 32,
  WORD: 16,
};

export type TypeRef =
  | { kind: 'elementary'; id: ElementaryTypeId }
  | { kind: 'array'; arrayId: string; lower?: number; upper?: number; element?: TypeRef }
  | { kind: 'struct'; structId: string }
  /** 项目级 UDT（`udtId` 为类型名称，大写比较） */
  | { kind: 'udt'; udtId: string }
  | { kind: 'enum'; enumId: string }
  | { kind: 'fb'; fbTypeId: string }
  | { kind: 'void' };

/** 便捷常量，避免在编译器里到处写字面量对象 */
export const TYPE_BOOL: TypeRef = { kind: 'elementary', id: 'BOOL' };
export const TYPE_TIME: TypeRef = { kind: 'elementary', id: 'TIME' };
export const TYPE_VOID: TypeRef = { kind: 'void' };

/* ---------------- 地址与内存区 ---------------- */

/**
 * 区码（对外语义名）。I/Q 是显示语义名，内部项目模型仍保存 X/Y；
 * 二者的映射只在 `ir/addressSpace.ts` 的解析/格式化边界发生一次。
 */
export type BitAreaCode = 'I' | 'Q' | 'M' | 'R' | 'S';
export type WordAreaCode = 'IW' | 'QW' | 'MW';
export type InstanceAreaCode = 'T' | 'C' | 'FB' | 'PID';
export type AreaCode = BitAreaCode | WordAreaCode | InstanceAreaCode | 'L';

export type AddressWidth = 'BIT' | 'WORD' | 'INSTANCE';

export interface AddressRef {
  area: AreaCode;
  /** 位区：位序号；字区：字序号；T/C：实例序号 */
  offset: number;
  width: AddressWidth;
}

/* ---------------- 变量与 POU ---------------- */

export type VarSection =
  | 'VAR_INPUT'
  | 'VAR_OUTPUT'
  | 'VAR_IN_OUT'
  | 'VAR'
  | 'VAR_TEMP'
  | 'VAR_GLOBAL'
  | 'VAR_EXTERNAL';

export interface VarDecl {
  id: string;
  name: string;
  section: VarSection;
  type: TypeRef;
  /** 直接地址变量才有；FB 内部变量一律无地址 */
  address?: AddressRef;
  initial?: boolean | number;
  retain?: boolean;
  comment?: string;
}

export type PouKind = 'PROGRAM' | 'FUNCTION_BLOCK' | 'FUNCTION';

/**
 * POU 体。P1 只实现 LD 视图，其余视图在 P3 之后按需加入联合类型，
 * 不在这里放 `unknown[]` 占位以免下游误以为已支持。
 */
export type PouBody = { language: 'LD'; rungs: Rung[] };

export interface Pou {
  id: string;
  name: string;
  kind: PouKind;
  /** FUNCTION 才有 */
  returnType?: TypeRef;
  vars: VarDecl[];
  body: PouBody;
}

/* ---------------- 内存可见性契约（§4.2） ---------------- */

/**
 * 可见性枚举是"确定性扫描契约"在编译产物里的表达：
 * - `SCAN_HEAD_LATCH`：I 区，只在扫描头由输入采样刷新，扫描内读到的值恒定；
 * - `PREV_SCAN_COMMIT`：Q 区读，读到的是上一扫描末提交的输出映像；
 * - `SCAN_END_COMMIT`：Q 区写，写本扫描映像，扫描末才整体提交；
 * - `IMMEDIATE`：M / R / T / C / FB 实例，本扫描内立即可见（单映像）；
 * - `FRAME_LOCAL`：临时槽，仅当前调用帧可见。
 *
 * 注意：这里刻意**不使用**"全部双缓冲"的假设，M 区是单映像。
 */
export type MemoryVisibility =
  | 'SCAN_HEAD_LATCH'
  | 'PREV_SCAN_COMMIT'
  | 'SCAN_END_COMMIT'
  | 'IMMEDIATE'
  | 'FRAME_LOCAL';

export type AccessMode = 'read' | 'write';

/** 指令的区属性：让"何时可见"成为产物的一部分，而不是运行期口头约定 */
export interface AreaAccess {
  area: AreaCode;
  mode: AccessMode;
  visibility: MemoryVisibility;
}

/* ---------------- IR 指令 ---------------- */

export type Opcode = number;

export type Operand =
  | { k: 'const'; type: TypeRef; value: boolean | number }
  | { k: 'slot'; slot: number } // 实例区槽位（T/C/FB）
  | { k: 'temp'; index: number } // 当前帧临时槽
  /** 实例数据字段：下标**相对当前调用帧的实例基址**（PROGRAM 的基址非 0） */
  | { k: 'local'; index: number }
  /** VAR_TEMP 槽：帧内下标（每次调用清零） */
  | { k: 'frame'; index: number }
  /** 调用目标 POU / FB 类型名 */
  | { k: 'pou'; name: string }
  | { k: 'bit'; area: BitAreaCode; bit: number }
  | { k: 'word'; area: WordAreaCode; word: number }
  | { k: 'label'; id: number };

export interface SourceLoc {
  pouId: string;
  pouName?: string;
  rungId?: string;
  rungOrder?: number;
  elementId?: string;
  instrIndex?: number;
  /** ST 语句定位（行 / 列，1 起始） */
  statementId?: string;
  line?: number;
  column?: number;
}

export interface Instr {
  /** 块内指令序号（= 数组下标，便于反汇编与单步） */
  id: number;
  op: Opcode;
  dst?: Operand;
  a?: Operand;
  b?: Operand;
  c?: Operand;
  type: TypeRef;
  loc?: SourceLoc;
  /** 该指令触碰哪个区、读还是写、何时可见 */
  access?: AreaAccess;
  /** 可读注释（发射阶段写入指令表，不参与指纹） */
  comment?: string;
  /**
   * 第 5 个及以后的操作数（v2 块调用扩展：PID 的自动/手动位与手动值）。
   * 三地址数据流仍是 dst / a / b / c，`extra` 只承载不属于数据流的控制参数。
   */
  extra?: Operand[];
  /** 块属性（PID 的 Kp/Ki/Kd/采样时间/输出限幅），运行期只读、参与指纹 */
  params?: Record<string, number | boolean | string>;
}

export interface IrLabel {
  id: number;
  /** 指向块内指令下标；等于 instrs.length 表示块末尾 */
  index: number;
}

export interface IRBlock {
  id: string;
  /** 入口标号（断点与单步展示用） */
  label: number;
  instrs: Instr[];
  labels: IrLabel[];
  /** 源码梯级定位（LD 视图一个梯级一个块） */
  rungId?: string;
  rungOrder?: number;
  comment?: string;
}

export interface IRPou {
  pouId: string;
  name: string;
  kind: PouKind;
  blocks: IRBlock[];
  /** 最大临时槽数（块内临时值，不含 VAR_TEMP） */
  tempSlots: number;
  /** VAR_TEMP 个数（帧内紧随临时槽之后，每次调用清零） */
  tempVars: number;
  /** 调用帧大小 = tempSlots + tempVars */
  frameSize: number;
  /** 程序块在实例区的绝对字段基址（FUNCTION_BLOCK 固定 0） */
  instanceBase: number;
  entryLabel: number;
  vars: VarDecl[];
  /** 实例字段下标 → 显示名（指令表用，不参与指纹） */
  localNames?: Record<string, string>;
  /** VAR_TEMP 槽下标 → 显示名（指令表用，不参与指纹） */
  frameNames?: Record<string, string>;
  /** 局部变量名（大写）→ 相对实例字段下标（VM 按引脚名绑定） */
  localMap?: Record<string, number>;
  /** VAR_TEMP 变量名（大写）→ 帧内下标 */
  frameMap?: Record<string, number>;
  /** 字段初值（下标 → 数值），只含声明了初值的局部变量 */
  localInitials?: Record<string, number>;
}

export interface IRModule {
  irVersion: number;
  compilerVersion: string;
  pous: IRPou[];
  globals: VarDecl[];
  memMap: MemoryMap;
  xref: CrossRefEntry[];
  fingerprint: string;
}

/* ---------------- 内存映射 ---------------- */

export interface MemSection {
  area: AreaCode;
  width: AddressWidth;
  /** 区容量（点数 / 实例数） */
  count: number;
  /** 实际使用（高水位） */
  used: number;
  baseByte: number;
  byteLength: number;
  visibility: MemoryVisibility;
  writable: boolean;
  note: string;
}

export interface MemSymbol {
  symbolId: string;
  /** 按显示约定格式化后的地址，例如 I0.0 / T0；FB 实例是实例路径 */
  displayName: string;
  area: AreaCode;
  offset: number;
  bits: number;
  type: TypeRef;
  retain: boolean;
  /** 实例符号才有：实例区槽位号 */
  slot?: number;
  /** 实例符号才有：内建 FB 类型 */
  fbTypeId?: string;
  /** 是否在变量表中显式声明（false = 由元件隐式引用） */
  declared: boolean;
  /** 变量名（有则填写） */
  name?: string;
  /** FB 实例才有：实例路径（如 MAIN.MyTimer） */
  path?: string;
  /** FB 实例才有：所属 POU 名称 */
  ownerPou?: string;
  /** 数组符号：元素个数（含上下界推导） */
  elements?: number;
  /** 数组符号：单个元素字节数 */
  elementBytes?: number;
  /** 数组符号：元素步长（位区为位，字区为字，实例区为字段） */
  stride?: number;
  /** UDT 符号：字段列表（折叠展示用，不逐元素展开） */
  members?: Array<{ name: string; offset: number; bits: number; typeName: string; elements?: number }>;
  /** 数组符号的声明上下界 */
  arrayRange?: { lower: number; upper: number };
  /** 字节偏移（实例区 = 字段下标 × 16；字区 = 字序号 × 2；位区为空） */
  byteOffset?: number;
}

export interface InstanceField {
  name: string;
  offset: number;
  bits: number;
  typeId: ElementaryTypeId;
}

/** PID 实例的整定参数（与 PV/SP/MV 的操作数分开存放，保证产物可哈希） */
export interface PidInstanceConfig {
  kp: number;
  ki: number;
  kd: number;
  sampleMs: number;
  outMin: number;
  outMax: number;
  /** 自动/手动选择位由指令 extra 操作数给出，这里只记录是否启用切换 */
  hasAutoInput: boolean;
}

export interface InstanceSlot {
  slot: number;
  area: InstanceAreaCode;
  index: number;
  symbolId: string;
  displayName: string;
  byteOffset: number;
  sizeBytes: number;
  fbTypeId: string;
  fields: InstanceField[];
  /** 实例初值（计数器预设值等常量参数；字地址预设由指令操作数运行期给出） */
  initial?: number;
  /** PID 整定参数（area === 'PID' 时存在） */
  pid?: PidInstanceConfig;
  /** FB 实例路径（area === 'FB' 时存在，如 MAIN.MyTimer） */
  path?: string;
  /** FB 实例所属 POU（area === 'FB' 时存在） */
  ownerPou?: string;
  /** FB 实例的绝对字段基址（VM 按字段寻址，area === 'FB' 时存在） */
  baseField?: number;
}

export interface AreaPolicy {
  area: AreaCode;
  read: MemoryVisibility;
  write: MemoryVisibility | 'FORBIDDEN';
  /** 扫描期内是否允许程序写入 */
  writable: boolean;
  note: string;
}

export interface MemoryMap {
  sections: MemSection[];
  symbols: MemSymbol[];
  instances: InstanceSlot[];
  areaPolicies: AreaPolicy[];
  totalBytes: number;
  tempBytes: number;
  fbBytes: number;
  tempSlots: number;
}

/* ---------------- 交叉引用 ---------------- */

export interface CrossRefRef {
  instrIndex: number;
  blockId: string;
  /** 所属 POU（跨 POU 交叉引用） */
  pouId?: string;
  pouName?: string;
  rungId?: string;
  rungOrder?: number;
  elementId?: string;
  /** 该次访问的语义说明，例如「TON 写实例」「常开触点读完成位」 */
  note: string;
}

export interface CrossRefEntry {
  symbolId: string;
  displayName: string;
  area: AreaCode;
  reads: CrossRefRef[];
  writes: CrossRefRef[];
  pouIds: string[];
  rungIds: string[];
  /** 互锁标注等"只声明不执行"的引用 */
  annotations: CrossRefRef[];
}

/* ---------------- 诊断 ---------------- */

export type Severity = 'error' | 'warning' | 'info';

/**
 * 编译诊断。`code` 沿用文档附录 A 的分段；P1 新增两类文档未覆盖的码：
 * - `E9001` / `E9002`：v1 明确未实现的语义（C 区、字变量），必须报错而不是静默成功。
 */
export interface CompileError {
  code: string;
  severity: Severity;
  /** 中文提示，包含"位置 + 期望 + 实际 + 动作"四要素 */
  message: string;
  /** 诊断所属 POU（跨 POU 编译时必填，单 POU 时可为空） */
  pouId?: string;
  pouName?: string;
  rungId?: string;
  rungOrder?: number;
  elementId?: string;
  address?: string;
  /** ST 语句定位：行 / 列（1 起始），UI 用它们做错误行高亮与跳转 */
  line?: number;
  column?: number;
  statementId?: string;
}

/* ---------------- 指令表 ---------------- */

export interface ListingLine {
  kind: 'label' | 'instr';
  /** 指令地址（块内下标的十六进制，4 位） */
  address: string;
  mnemonic: string;
  operands: string;
  comment: string;
  /** 所属 POU（指令表按 POU 过滤用） */
  pouId?: string;
  pouName?: string;
  /** 源码定位 */
  rungId?: string;
  rungOrder?: number;
  elementId?: string;
  access?: AreaAccess;
}

export interface ListingTable {
  lines: ListingLine[];
  /** 固定列宽的纯文本表，便于贴进报告或日志 */
  text: string;
}

/* ---------------- 编译产物 ---------------- */

export interface CompileStats {
  rungCount: number;
  instrCount: number;
  tempSlots: number;
  timerInstances: number;
  /** 计数器实例数（CTU / CTD / CTUD） */
  counterInstances: number;
  /** PID 实例数 */
  pidInstances: number;
  /** POU 数量（含 MAIN） */
  pouCount: number;
  /** 功能块实例数（含内建 FB 实例与嵌套实例） */
  fbInstances: number;
  /** 实例区字段数（1 字段 = 16B） */
  fbFields: number;
}

export interface CompileResult {
  listing: ListingTable;
  memoryMap: MemoryMap;
  crossRef: CrossRefEntry[];
  errors: CompileError[];
  /** 内容指纹：canonical JSON + FNV-1a，无时间戳/随机数 */
  fingerprint: string;
  /** 有 error 时为 null（不产出可执行 IR，避免"看起来能用"） */
  ir: IRModule | null;
  stats: CompileStats;
  /** 符号表（数组 / UDT 折叠展示用：元素数量 + 字节数） */
  symbols: MemSymbol[];
}

export interface CompileOptions {
  /** 指令表里地址的显示约定，默认 iec（I/Q/M） */
  convention?: 'iec' | 'legacy';
}
