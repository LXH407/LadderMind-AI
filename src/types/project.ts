/**
 * 梯形图项目相关类型（阶段 1 冻结契约，阶段 2 增量扩展）
 */
import type { Variable } from './variable';
import type { ProjectLibraryRef } from './library';

/**
 * 项目模型版本号（用于持久化与导入迁移）。
 * v2：新增并联支路内串联（parallelBranch）与地址显示约定元信息。
 * v3：多 POU（PROGRAM / FUNCTION_BLOCK / FUNCTION）+ 局部变量 + 功能块调用元件。
 * v3.x：POU 体语言（梯形图 / ST 子集），新增可选字段 `bodyKind` / `stCode`（旧数据缺省为 LD，行为不变）。
 */
export const PROJECT_SCHEMA_VERSION = 3;

/**
 * 梯形图元件种类。
 * INTERLOCK 是「互锁标注」：不参与导电求值，只参与渲染与规则检查。
 * v1 新增：CTU / CTD / CTUD（计数器）、CMP（比较触点）、MATH（算术 / 传送块）。
 * v3 新增：CALL（功能块调用：实例名 + FB 类型 + 引脚绑定）。
 */
export type ElementKind =
  | 'NO'
  | 'NC'
  | 'COIL'
  | 'SET'
  | 'RESET'
  | 'TON'
  | 'TOF'
  | 'TP'
  | 'TONR'
  | 'CTU'
  | 'CTD'
  | 'CTUD'
  | 'CMP'
  | 'MATH'
  | 'PID'
  | 'CALL'
  | 'INTERLOCK';

/** 定时器元件种类（v2 四种：TON / TOF / TP / TONR） */
export type TimerElementKind = 'TON' | 'TOF' | 'TP' | 'TONR';

/** 比较触点运算符（两侧可为字地址或整数常数） */
export type CompareOperator = '==' | '<>' | '>' | '>=' | '<' | '<=';

/** 运算块运算符；MOV / NEG / ABS / CONV 为单操作数形式 */
export type MathOperator =
  | 'ADD'
  | 'SUB'
  | 'MUL'
  | 'DIV'
  | 'MOD'
  | 'NEG'
  | 'ABS'
  | 'CONV'
  | 'SHL'
  | 'SHR'
  | 'ROL'
  | 'ROR'
  | 'MOV';

/** 计数器参数：预设值（整数常数或字地址）、复位输入（位地址，可空） */
export interface CounterSpec {
  preset: number | string;
  reset: string;
}

/** 比较触点参数：`left op right`，两侧为字地址 / 常数 / C0.CV */
export interface CompareSpec {
  op: CompareOperator;
  left: string;
  right: string;
}

/** 运算块参数：`dst := a op b`（MOV / NEG / ABS / CONV 只用 a） */
export interface MathSpec {
  op: MathOperator;
  dst: string;
  a: string;
  b: string;
}

/**
 * PID 功能块参数（v2）。
 * - PV / SP 为字操作数（MW / IW / QW / C0.CV / 常数）；
 * - MV 必须写 QW 或 MW；
 * - autoInput 为位地址（非空时：1 = 自动，0 = 手动），为空表示始终自动；
 * - manual 为手动模式下的 MV 值（常数或字操作数）；
 * - 抗积分饱和采用条件积分法（误差方向与饱和方向一致时冻结积分）。
 */
export interface PidSpec {
  kp: number;
  ki: number;
  kd: number;
  /** 采样时间（ms），与扫描步长解耦 */
  sampleMs: number;
  outMin: number;
  outMax: number;
  pv: string;
  sp: string;
  mv: string;
  autoInput: string;
  manual: string;
}

/** 单个梯形图元件（行为 + 地址 + 位置，不携带运行时值） */
export interface LadderElement {
  id: string;
  kind: ElementKind;
  /** 关联地址，例如 X0 / Y0 / T0 / C0 / C0.Q；INTERLOCK、CMP、MATH、CALL 不占用地址，为空字符串 */
  address: string;
  /** 元件显示别名（可选，缺省使用变量名称） */
  label?: string;
  /** TON / TOF / TP / TONR 预设时间（ms） */
  presetMs?: number;
  /** TONR 复位输入（位地址，可空） */
  resetInput?: string;
  /** 计数器参数（kind 为 CTU / CTD / CTUD 时填写） */
  counter?: CounterSpec;
  /** 比较触点参数（kind 为 CMP 时填写） */
  compare?: CompareSpec;
  /** 运算块参数（kind 为 MATH 时填写） */
  math?: MathSpec;
  /** PID 参数（kind 为 PID 时填写） */
  pid?: PidSpec;
  /** 功能块调用参数（kind 为 CALL 时填写） */
  call?: CallSpec;
  /** 互锁组标记，例如 'forward-reverse'（梯级级互锁分组） */
  group?: string;
  /**
   * 并联分组：同一梯级中 parallelGroup 相同的**连续**元件构成一组并联支路。
   * undefined 表示串联主干。一个梯级允许多组（不同 id）并联，但不允许嵌套。
   * 老数据没有 parallelBranch 时，组内每个元件各自算一条支路（向后兼容）。
   */
  parallelGroup?: string;
  /**
   * 并联支路编号（可选）：同一 parallelGroup 内编号相同的元件在**同一条支路内串联**，
   * 不同编号是 OR 关系。用于表达 (A·B) ∥ C 这类「并联中再串联」组合。
   */
  parallelBranch?: number;
  /** 互锁标注（kind === 'INTERLOCK' 时填写） */
  interlock?: {
    targetAddress: string;
    note: string;
  };
  comment?: string;
}

/** 一个梯级（rung） */
export interface Rung {
  id: string;
  /** 从上到下的顺序，从 1 开始 */
  order: number;
  /** 梯级注释 */
  comment: string;
  /** 从左到右的元件序列（并联组由 parallelGroup 表达） */
  elements: LadderElement[];
  /** 规则/AI 可禁用某梯级而不删除 */
  disabled?: boolean;
}

/**
 * 功能块调用参数（v3）。
 * - `instance`：实例名，必须在所属 POU 的局部变量表里声明（类型 = `fbType`）；
 * - `fbType`：内建 FB 类型（TON / TOF / TP / TONR / CTU / CTD / CTUD / PID）或用户自定义 FB 名称；
 * - `inputs` / `outputs`：引脚 → 操作数文本（位地址、字地址、常数或本 POU 局部变量名）。
 */
export interface CallSpec {
  instance: string;
  fbType: string;
  inputs: Record<string, string>;
  outputs: Record<string, string>;
}

/** 一维数组上下界（含端点；`lower <= index <= upper`） */
export interface ArrayRange {
  lower: number;
  upper: number;
}

/**
 * 用户定义类型（UDT）字段。
 * `type` 可以是基本类型，也可以是另一个 UDT 的名称；`array` 非空表示该字段是数组。
 */
export interface UdtFieldDef {
  id: string;
  name: string;
  type: string;
  array?: ArrayRange;
  comment?: string;
}

/**
 * 项目级 `TYPE` 定义。
 * 规则：名称唯一；字段类型必须已定义；禁止自引用与互相递归（编译期 E6021）。
 */
export interface UdtDef {
  id: string;
  name: string;
  fields: UdtFieldDef[];
  comment?: string;
}

/** POU 种类：PROGRAM 周期执行；FUNCTION_BLOCK 有实例数据；FUNCTION 无状态（ST 体内联求值） */
export type PouKind = 'PROGRAM' | 'FUNCTION_BLOCK' | 'FUNCTION';

/** POU 体语言：梯形图或结构化文本（v4 ST 前端） */
export type PouBodyKind = 'ld' | 'st';

/** 局部变量区段（IEC 61131-3 习惯；局部变量只有符号，不占 I/Q/M 地址） */
export type LocalVarSection = 'VAR_INPUT' | 'VAR_OUTPUT' | 'VAR_IN_OUT' | 'VAR' | 'VAR_TEMP';

/** 基本数据类型（局部变量与 FB 引脚只落地这 6 个） */
export type ElementaryTypeName = 'BOOL' | 'INT' | 'DINT' | 'REAL' | 'TIME' | 'WORD';

/**
 * POU 局部变量。
 * `type` 可以是基本类型，也可以是内建 / 用户功能块类型名（此时该变量是一个 FB 实例）。
 */
export interface LocalVariable {
  id: string;
  name: string;
  section: LocalVarSection;
  /** 基本类型名、UDT 名称或内建 / 用户 FB 类型名 */
  type: ElementaryTypeName | string;
  /** 一维数组上下界；`type` 为元素类型（可以是 UDT） */
  array?: ArrayRange;
  initial?: boolean | number;
  comment?: string;
}

/** 一个 POU（程序 / 功能块 / 函数） */
export interface Pou {
  id: string;
  name: string;
  kind: PouKind;
  /** FUNCTION 的返回类型（ST 函数必须填写；LD 函数暂不支持） */
  returnType?: ElementaryTypeName;
  /** 局部变量（VAR_INPUT / VAR_OUTPUT / VAR_IN_OUT / VAR / VAR_TEMP） */
  variables: LocalVariable[];
  /** 本 POU 的梯形图体（bodyKind 为 st 时保留，便于切回与 LD→ST 对拍） */
  rungs: Rung[];
  /**
   * 体语言，默认 `ld`。同一 POU 的两种体可以同时保存：
   * - `ld` 编译 `rungs`；
   * - `st` 编译 `stCode`（`rungs` 仍保留，用于切回梯形图 / 生成 Diff）。
   */
  bodyKind?: PouBodyKind;
  /** ST 体源码（bodyKind 为 st 时参与编译） */
  stCode?: string;
  comment?: string;
}

/** 项目元信息 */
export interface ProjectMeta {
  author?: string;
  tags?: string[];
  /** 生成该项目时使用的示例模板 id */
  templateId?: string;
  /** 是否为故意包含错误的示例 */
  intentionalErrors?: boolean;
  /**
   * 地址显示约定：`iec`（I/Q/M，默认）或 `legacy`（X/Y/M）。
   * 仅影响展示与输入习惯，内部数据始终保存规范地址（X/Y/M/T/C）。
   */
  addressConvention?: 'iec' | 'legacy';
}

/**
 * 完整梯形图项目。
 *
 * 多 POU 约定（v3）：
 * - `pous` 至少一项，`pous[0]` 恒为 `PROGRAM MAIN`；
 * - `rungs` 是 MAIN 的梯级**兼容镜像**（与 `pous[0].rungs` 同一数组），
 *   保证旧代码（规则 / 旧引擎 / AI 上下文）不改一行仍按单程序语义工作；
 * - 其余 POU（其他 PROGRAM / FUNCTION_BLOCK / FUNCTION）只存在于 `pous` 中。
 */
export interface LadderProject {
  schemaVersion: number;
  id: string;
  name: string;
  description: string;
  /** 创建时间（ISO 字符串） */
  createdAt: string;
  /** 最近更新时间（ISO 字符串） */
  updatedAt: string;
  rungs: Rung[];
  variables: Variable[];
  meta: ProjectMeta;
  /** 多 POU 列表，`pous[0]` 为 MAIN（v3 起必填；缺失时由迁移补齐） */
  pous?: Pou[];
  /** 项目级 TYPE（UDT）定义列表（可缺省；旧项目视为空） */
  types?: UdtDef[];
  /**
   * 引用的功能块库（v5）。
   * 库内容（FB / UDT）在安装时**复制进项目**，项目始终自带完整定义，
   * 因此库列表缺失不会让项目变成不可编译；`libraries` 只记录"来自哪个库、哪个版本、哪个指纹"，
   * 供编译诊断判断定义是否被删除 / 版本是否漂移（不静默降级）。
   */
  libraries?: ProjectLibraryRef[];
}
