/**
 * POU 作用域与 FB 实例布局（编译流水线 ②之前的准备阶段）。
 *
 * 核心规则（docs/compiler-and-instruction-set.md §6）：
 * - 局部变量只有符号，不占 I/Q/M 地址；PROGRAM 与 FUNCTION_BLOCK 的
 *   `VAR_INPUT / VAR_OUTPUT / VAR_IN_OUT / VAR / VAR_TEMP` 统一由本模块布局；
 * - `VAR_TEMP` 进调用帧（每次调用清零），其余进「实例区」；
 * - 实例区以 **字段** 为单位（1 字段 = 16 字节，与 T/C 实例粒度一致），
 *   FB 实例的字段块由类型模板决定，支持嵌套（FB 里再声明 FB 实例）；
 * - 所有 `local` 操作数的下标都**相对当前调用帧的实例基址**，
 *   因此同一份 FB 体可以被任意多个实例共享。
 */
import type { LadderProject, LocalVarSection, LocalVariable, Pou } from '../types';
import { getPous } from '../project/pous';
import { builtinFbType, isBuiltinFbType, isElementaryType } from '../fblib';
import type { CompileError } from '../ir/types';
import {
  buildDataTypeTable,
  localVariableType,
  type DataArrayInfo,
  type DataTypeInfo,
  type DataTypeTable,
} from './dataTypes';

/** 每个实例字段占用的字节数（与 T/C 实例粒度对齐） */
export const FB_FIELD_BYTES = 16;

export type LocalKind = 'scalar' | 'instance' | 'temp';

export interface LocalBinding {
  name: string;
  upper: string;
  section: LocalVarSection;
  /** 基本类型名或 FB 类型名（统一大写） */
  type: string;
  kind: LocalKind;
  /** scalar / instance：相对本 POU 实例基址的字段下标 */
  fieldOffset?: number;
  /** instance：FB 类型名（大写） */
  fbType?: string;
  /** instance：实例块字段数 */
  fieldCount?: number;
  /** temp：帧内下标（已加在 VAR_TEMP 基址上，由 lowering 填入） */
  tempSlot?: number;
  /** 数组 / UDT 的类型信息（标量为 undefined） */
  dataType?: DataTypeInfo;
  /** 数组变量的数组信息（含元素类型与步长） */
  array?: DataArrayInfo;
  /** UDT 变量的类型名（大写） */
  udt?: string;
  /** 该变量占用的字段数（标量 = 1，数组 = count × stride，UDT = 字段总数） */
  span?: number;
}

export interface PouScope {
  pou: Pou;
  bindings: Map<string, LocalBinding>;
  /** 程序块在实例区的绝对字段基址；FUNCTION_BLOCK 固定 0（相对基址） */
  instanceBase: number;
  /** 本 POU 的实例数据字段数（不含 VAR_TEMP） */
  fieldCount: number;
  /** VAR_TEMP 个数 */
  tempCount: number;
  /** 局部变量声明顺序（交叉引用 / 指令表展示用） */
  order: LocalBinding[];
}

export interface FbInstanceAlloc {
  /** 实例路径，例如 MAIN.MyTimer / MAIN.rev.timer */
  path: string;
  /** FB 类型名（大写） */
  fbType: string;
  builtin: boolean;
  /** 绝对字段基址（实例区内） */
  baseField: number;
  fieldCount: number;
  ownerPouId: string;
  ownerPouName: string;
  varName: string;
}

export interface ProjectLayout {
  scopes: Map<string, PouScope>;
  instances: FbInstanceAlloc[];
  fieldCount: number;
  errors: CompileError[];
  /** 项目级 UDT 表（类型名大写 → 布局） */
  types: Map<string, DataTypeInfo>;
}

/**
 * 计算一个 POU 的局部变量布局（相对偏移）。
 * FUNCTION_BLOCK 模板与 PROGRAM 块共用这一套规则。
 *
 * 数组 / UDT：
 * - 标量占 1 个 16B 字段；数组元素连续排布（步长 = 元素字段数）；
 * - UDT 字段按声明顺序展开，每个字段 16B 对齐；
 * - VAR_TEMP 只允许基本类型标量（每次调用清零），数组 / UDT 报 E6027。
 */
function layoutPou(
  _project: LadderProject,
  pou: Pou,
  userFbs: Map<string, Pou>,
  types: Map<string, DataTypeInfo>,
  errors: CompileError[],
  stack: string[],
): { bindings: Map<string, LocalBinding>; order: LocalBinding[]; fieldCount: number; tempCount: number } {
  const bindings = new Map<string, LocalBinding>();
  const order: LocalBinding[] = [];
  let cursor = 0;
  let tempCount = 0;

  for (const variable of pou.variables) {
    const upper = variable.name.trim().toUpperCase();
    if (!upper) {
      errors.push({
        code: 'E6004',
        severity: 'error',
        message: `${pou.name} 的变量表里有一条空名称声明（${variable.section}）。期望非空标识符，实际为空；请补名称或删除该行。`,
        pouId: pou.id,
      });
      continue;
    }
    if (bindings.has(upper)) {
      errors.push({
        code: 'E6011',
        severity: 'error',
        message: `${pou.name} 的局部变量「${variable.name}」重复声明。期望每个名称唯一，实际出现多次；请删除多余条目。`,
        pouId: pou.id,
      });
      continue;
    }
    if (looksLikeAddress(variable.name)) {
      errors.push({
        code: 'E6012',
        severity: 'error',
        message: `${pou.name} 的局部变量名「${variable.name}」看起来像地址。局部变量只能是符号（不占 I/Q/M 地址）；请改用 @Flag 之类的名字。`,
        pouId: pou.id,
      });
    }

    const type = variable.type.trim().toUpperCase();
    if (variable.section === 'VAR_TEMP') {
      if (!isElementaryType(type) || variable.array) {
        errors.push({
          code: 'E6027',
          severity: 'error',
          message: `${pou.name} 的 VAR_TEMP 变量「${variable.name}」声明为${variable.array ? '数组 / UDT' : `类型「${variable.type}」`}。临时变量只支持基本类型标量（BOOL / INT / DINT / REAL / TIME / WORD）；请改类型或移到 VAR 区。`,
          pouId: pou.id,
        });
      }
      const binding: LocalBinding = {
        name: variable.name,
        upper,
        section: variable.section,
        type,
        kind: 'temp',
        tempSlot: tempCount,
        span: 1,
      };
      tempCount += 1;
      bindings.set(upper, binding);
      order.push(binding);
      continue;
    }

    if (variable.array && (isBuiltinFbType(type) || userFbs.has(type))) {
      errors.push({
        code: 'E6028',
        severity: 'error',
        message: `${pou.name} 的变量「${variable.name}」把功能块类型「${variable.type}」声明为数组。v1 不支持 FB 实例数组；请逐个声明实例。`,
        pouId: pou.id,
      });
      continue;
    }

    if (isBuiltinFbType(type)) {
      const def = builtinFbType(type)!;
      const binding: LocalBinding = {
        name: variable.name,
        upper,
        section: variable.section,
        type,
        kind: 'instance',
        fieldOffset: cursor,
        fbType: type,
        fieldCount: def.fieldCount,
        span: def.fieldCount,
      };
      cursor += def.fieldCount;
      bindings.set(upper, binding);
      order.push(binding);
      continue;
    }

    const userFb = userFbs.get(type);
    if (userFb) {
      if (stack.includes(type)) {
        errors.push({
          code: 'E6003',
          severity: 'error',
          message: `${pou.name} 的实例「${variable.name}」类型为「${userFb.name}」，形成实例嵌套环（${[...stack, type].join(' → ')}）。期望实例类型无环，实际自包含；请改为引用全局实例或拆出一个不含该实例的 FB。`,
          pouId: pou.id,
        });
        continue;
      }
      const nested = layoutPou(_project, userFb, userFbs, types, errors, [...stack, type]);
      const binding: LocalBinding = {
        name: variable.name,
        upper,
        section: variable.section,
        type,
        kind: 'instance',
        fieldOffset: cursor,
        fbType: type,
        fieldCount: nested.fieldCount,
        span: nested.fieldCount,
      };
      cursor += nested.fieldCount;
      bindings.set(upper, binding);
      order.push(binding);
      continue;
    }

    // 数组 / UDT / 基本类型标量
    const udt = types.get(type);
    if (!isElementaryType(type) && !udt) {
      errors.push({
        code: 'E6005',
        severity: 'error',
        message: `${pou.name} 的局部变量「${variable.name}」类型「${variable.type}」未定义。期望 BOOL / INT / DINT / REAL / TIME / WORD、已定义的 TYPE（UDT）或 FUNCTION_BLOCK 名称；请修正类型。`,
        pouId: pou.id,
      });
      continue;
    }
    if (variable.array && variable.array.lower > variable.array.upper) {
      errors.push({
        code: 'E6023',
        severity: 'error',
        message: `${pou.name} 的数组「${variable.name}」上下界 ${variable.array.lower}..${variable.array.upper} 非法。期望下界 ≤ 上界；请修正。`,
        pouId: pou.id,
      });
      continue;
    }
    const info = localVariableType(_project, variable, types);
    const binding: LocalBinding = {
      name: variable.name,
      upper,
      section: variable.section,
      type,
      kind: 'scalar',
      fieldOffset: cursor,
      dataType: info.element,
      array: info.array,
      udt: udt ? type : undefined,
      span: info.fieldCount,
    };
    cursor += info.fieldCount;
    bindings.set(upper, binding);
    order.push(binding);
  }

  // 未使用的声明不报错（与全局变量表一致），只做字段占位
  return { bindings, order, fieldCount: cursor, tempCount };
}

/** 名称是否会被误认为地址（X0 / I0.0 / MW1 / T0 ...） */
function looksLikeAddress(name: string): boolean {
  return /^([IQMXYRS]\d+(\.\d+)?|MW\d+|IW\d+|QW\d+|T\d+|C\d+|PID\d+)$/i.test(name.trim());
}

/** FB 类型模板缓存：类型名 → 字段数（只看字段数，偏移由 layoutPou 给出） */
export interface FbTypeTemplate {
  name: string;
  pou: Pou;
  fieldCount: number;
  bindings: Map<string, LocalBinding>;
  order: LocalBinding[];
  tempCount: number;
}

/**
 * 建立整个项目的布局：程序块 + FB 类型模板 + 全部实例（含嵌套路径）。
 * 纯函数：同样的项目必然得到同样的字段偏移（确定性要求）。
 */
export function buildProjectLayout(project: LadderProject): ProjectLayout {
  const pous = getPous(project);
  const errors: CompileError[] = [];
  const typeTable: DataTypeTable = buildDataTypeTable(project);
  const types = typeTable.types;
  const userFbs = new Map<string, Pou>();
  for (const pou of pous) {
    if (pou.kind !== 'FUNCTION_BLOCK') continue;
    const key = pou.name.trim().toUpperCase();
    if (userFbs.has(key)) {
      errors.push({
        code: 'E6006',
        severity: 'error',
        message: `功能块名称「${pou.name}」重复定义。期望每个 FB 名称唯一，实际出现多次；请重命名其中一个 POU。`,
        pouId: pou.id,
      });
      continue;
    }
    userFbs.set(key, pou);
  }

  // FB 类型模板（先算模板，再分配实例）
  const templates = new Map<string, FbTypeTemplate>();
  for (const [name, pou] of userFbs) {
    const laid = layoutPou(project, pou, userFbs, types, errors, [name]);
    templates.set(name, { name, pou, ...laid });
  }

  const scopes = new Map<string, PouScope>();
  const instances: FbInstanceAlloc[] = [];
  let cursor = 0;

  const walk = (
    owner: Pou,
    base: number,
    bindings: Map<string, LocalBinding>,
    prefix: string,
  ): void => {
    for (const binding of bindings.values()) {
      if (binding.kind !== 'instance' || binding.fieldOffset === undefined) continue;
      const fbType = binding.fbType!;
      const builtin = isBuiltinFbType(fbType);
      const fieldCount = binding.fieldCount ?? 0;
      const path = `${prefix}.${binding.name}`;
      instances.push({
        path,
        fbType,
        builtin,
        baseField: base + binding.fieldOffset,
        fieldCount,
        ownerPouId: owner.id,
        ownerPouName: owner.name,
        varName: binding.name,
      });
      if (builtin) continue;
      const template = templates.get(fbType);
      if (!template) continue; // 未定义类型已由 layoutPou 报 E6005
      walk(owner, base + binding.fieldOffset, template.bindings, path);
    }
  };

  // 程序块按 POU 顺序依次分配（确定性：POU 顺序固定）
  for (const pou of pous) {
    if (pou.kind === 'FUNCTION_BLOCK') {
      const template = templates.get(pou.name.trim().toUpperCase());
      if (!template) continue;
      scopes.set(pou.id, {
        pou,
        bindings: template.bindings,
        instanceBase: 0,
        fieldCount: template.fieldCount,
        tempCount: template.tempCount,
        order: template.order,
      });
      continue;
    }
    if (pou.kind !== 'PROGRAM') continue;
    const laid = layoutPou(project, pou, userFbs, types, errors, []);
    const scope: PouScope = {
      pou,
      bindings: laid.bindings,
      instanceBase: cursor,
      fieldCount: laid.fieldCount,
      tempCount: laid.tempCount,
      order: laid.order,
    };
    scopes.set(pou.id, scope);
    walk(pou, cursor, laid.bindings, pou.name);
    cursor += laid.fieldCount;
  }

  return { scopes, instances, fieldCount: cursor, errors, types };
}

/** 取实例的字段显示名（MAIN.MyTimer.ET 之类，指令表与内存映射用） */
export function instanceFieldName(path: string, fieldName: string | undefined): string {
  return fieldName ? `${path}.${fieldName}` : path;
}

/** 局部变量 → 展示文本 */
export function localVarLabel(pou: Pou, variable: LocalVariable): string {
  return `${pou.name}.${variable.name}`;
}
