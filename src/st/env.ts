/**
 * ST 前端共享环境：局部符号视图、类型工具、调用引脚表。
 *
 * 与 LD lowering 共用同一套作用域（`compiler/pouScope`）与地址解析（`utils/address`），
 * 不在 ST 目录里复制第二套规则。
 */
import type { LadderProject, LocalVarSection, Pou } from '../types';
import type { TypeRef } from '../ir/types';
import { TYPE_BOOL, TYPE_TIME } from '../ir/types';
import { builtinFbType, isBuiltinFbType } from '../fblib';
import { getPous } from '../project/pous';
import type { LocalBinding, PouScope } from '../compiler/pouScope';
import { isElementaryType } from '../fblib';
import type { DataArrayInfo, DataTypeInfo } from '../compiler/dataTypes';

/** WHILE 运行期迭代上限（超限触发一次 R1001 诊断并退出，不让浏览器挂死） */
export const MAX_LOOP_ITERATIONS = 10_000;

export type StBindingKind = 'scalar' | 'temp' | 'instance';

export interface StBinding {
  name: string;
  upper: string;
  section: LocalVarSection;
  /** 基本类型名或 FB 类型名（大写） */
  type: string;
  kind: StBindingKind;
  /** 实例 / 标量在实例区的相对字段偏移（FUNCTION 内恒为 0，用临时槽承载） */
  fieldOffset?: number;
  /** VAR_TEMP 的帧内下标 */
  tempSlot?: number;
  /** 实例的 FB 类型 */
  fbType?: string;
  /** 数组 / UDT 类型信息 */
  dataType?: DataTypeInfo;
  array?: DataArrayInfo;
  udt?: string;
  /** 变量占用的字段数 */
  span?: number;
}

export function upperName(name: string): string {
  return name.trim().toUpperCase();
}

/** 把 `PouScope`（PROGRAM / FUNCTION_BLOCK）或 FUNCTION 的变量表统一成 ST 视图 */
export function collectBindings(pou: Pou, scope: PouScope | null): Map<string, StBinding> {
  const bindings = new Map<string, StBinding>();
  if (scope) {
    for (const binding of scope.order) {
      bindings.set(binding.upper, fromLocalBinding(binding));
    }
    return bindings;
  }
  for (const variable of pou.variables) {
    const upper = upperName(variable.name);
    if (!upper) continue;
    const type = upperName(variable.type);
    const kind: StBindingKind = isBuiltinFbType(type) || findUserFbType(pou, type) ? 'instance' : variable.section === 'VAR_TEMP' ? 'temp' : 'scalar';
    bindings.set(upper, {
      name: variable.name,
      upper,
      section: variable.section,
      type,
      kind,
      fieldOffset: 0,
      tempSlot: kind === 'temp' ? bindings.size : undefined,
      fbType: kind === 'instance' ? type : undefined,
    });
  }
  return bindings;
}

/** FUNCTION 里不允许声明 FB 实例（无状态），但类型解析仍需要知道用户 FB 名称 */
function findUserFbType(_pou: Pou, _type: string): boolean {
  return false;
}

function fromLocalBinding(binding: LocalBinding): StBinding {
  return {
    name: binding.name,
    upper: binding.upper,
    section: binding.section,
    type: binding.type,
    kind: binding.kind === 'instance' ? 'instance' : binding.kind === 'temp' ? 'temp' : 'scalar',
    fieldOffset: binding.fieldOffset,
    tempSlot: binding.tempSlot,
    fbType: binding.fbType,
    dataType: binding.dataType,
    array: binding.array,
    udt: binding.udt,
    span: binding.span,
  };
}

/** 局部声明类型 → IR 类型（与 lowerLd.typeOfLocal 口径一致） */
export function typeOfStBinding(binding: StBinding): TypeRef {
  if (binding.dataType) {
    if (binding.array) {
      return {
        kind: 'array',
        arrayId: `${binding.name}[${binding.array.lower}..${binding.array.upper}]`,
        lower: binding.array.lower,
        upper: binding.array.upper,
        element: binding.dataType.typeRef,
      };
    }
    return binding.dataType.typeRef;
  }
  return typeOfStType(binding.type, binding.kind === 'instance' ? binding.fbType ?? binding.type : undefined);
}

export function typeOfStType(typeName: string, fbType?: string): TypeRef {
  if (fbType) return { kind: 'fb', fbTypeId: fbType };
  const type = upperName(typeName);
  if (type === 'BOOL') return TYPE_BOOL;
  if (type === 'TIME') return TYPE_TIME;
  if (type === 'INT' || type === 'DINT' || type === 'REAL' || type === 'WORD') {
    return { kind: 'elementary', id: type };
  }
  if (isBuiltinFbType(type)) return { kind: 'fb', fbTypeId: type };
  if (isElementaryType(type)) return { kind: 'elementary', id: type };
  return TYPE_BOOL;
}

/** POU 的返回类型（FUNCTION 必须有；缺省按 INT，编译期会诊断） */
export function returnTypeOf(pou: Pou): TypeRef {
  const name = upperName(pou.returnType ?? 'BOOL');
  return typeOfStType(name);
}

/** 类型是否是数值（INT / DINT / REAL / WORD） */
export function isNumeric(type: TypeRef): boolean {
  return type.kind === 'elementary' && (type.id === 'INT' || type.id === 'DINT' || type.id === 'REAL' || type.id === 'WORD');
}

export function isBool(type: TypeRef): boolean {
  return type.kind === 'elementary' && type.id === 'BOOL';
}

export function isTime(type: TypeRef): boolean {
  return type.kind === 'elementary' && type.id === 'TIME';
}

export function typeIdOf(type: TypeRef): string {
  if (type.kind === 'elementary') return type.id;
  if (type.kind === 'fb') return type.fbTypeId;
  return type.kind.toUpperCase();
}

/** 数值提升：任一 REAL → REAL；任一 DINT/WORD → DINT；否则 INT */
export function promoteNumeric(left: TypeRef, right: TypeRef): TypeRef {
  const ids = [left, right].map((type) => (type.kind === 'elementary' ? type.id : 'DINT'));
  if (ids.includes('REAL')) return { kind: 'elementary', id: 'REAL' };
  if (ids.includes('DINT') || ids.includes('WORD')) return { kind: 'elementary', id: 'DINT' };
  return { kind: 'elementary', id: 'INT' };
}

/** 类型精确相等（数值族不相等，便于给出隐式转换提示） */
export function sameType(left: TypeRef, right: TypeRef): boolean {
  return typeIdOf(left) === typeIdOf(right) && left.kind === right.kind;
}

/** 引脚表：内建 FB + 用户 FUNCTION_BLOCK（VAR_INPUT / VAR_OUTPUT 声明顺序） */
export interface StPin {
  name: string;
  direction: 'IN' | 'OUT';
  type: string;
}

export function buildPinTable(project: LadderProject): Map<string, StPin[]> {
  const table = new Map<string, StPin[]>();
  for (const name of ['TON', 'TOF', 'TP', 'TONR', 'CTU', 'CTD', 'CTUD', 'PID']) {
    const def = builtinFbType(name);
    if (!def) continue;
    table.set(name, def.pins.map((pin) => ({ name: pin.name, direction: pin.direction, type: pin.type })));
  }
  for (const pou of getPous(project)) {
    if (pou.kind !== 'FUNCTION_BLOCK') continue;
    const pins: StPin[] = [];
    for (const variable of pou.variables) {
      if (variable.section === 'VAR_INPUT') pins.push({ name: variable.name, direction: 'IN', type: upperName(variable.type) });
      else if (variable.section === 'VAR_OUTPUT') pins.push({ name: variable.name, direction: 'OUT', type: upperName(variable.type) });
      else if (variable.section === 'VAR_IN_OUT') {
        pins.push({ name: variable.name, direction: 'IN', type: upperName(variable.type) });
        pins.push({ name: variable.name, direction: 'OUT', type: upperName(variable.type) });
      }
    }
    table.set(upperName(pou.name), pins);
  }
  return table;
}

/** 函数 POU 表（按名称大写） */
export function functionTable(project: LadderProject): Map<string, Pou> {
  const table = new Map<string, Pou>();
  for (const pou of getPous(project)) {
    if (pou.kind === 'FUNCTION') table.set(upperName(pou.name), pou);
  }
  return table;
}

/** 用户 FB 表（按名称大写） */
export function userFbTable(project: LadderProject): Map<string, Pou> {
  const table = new Map<string, Pou>();
  for (const pou of getPous(project)) {
    if (pou.kind === 'FUNCTION_BLOCK') table.set(upperName(pou.name), pou);
  }
  return table;
}

/** ST 变量名 → 变量表地址（便于用符号名直接访问全局变量；找不到返回 null） */
export function globalVariableAddress(project: LadderProject, name: string): string | null {
  const target = upperName(name);
  const hit = project.variables.find((variable) => upperName(variable.name) === target);
  return hit?.address ?? null;
}

/** 诊断定位文本：行:列 */
export function locText(line: number, column: number): string {
  return `第 ${line} 行第 ${column} 列`;
}

/** 判断变量是否可写（I / IW 只读） */
export function isWritableLocal(binding: StBinding): boolean {
  return binding.kind !== 'instance';
}

export function localSectionLabel(section: LocalVarSection): string {
  return section;
}
