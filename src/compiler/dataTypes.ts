/**
 * 数组 / UDT（结构体）类型系统：类型解析、字段布局、下标解析。
 *
 * 布局策略（与 `pouScope` 的实例字段粒度一致）：
 * - 实例区以 **16 字节字段** 为最小分配单位（与 T/C / FB 实例粒度相同）；
 * - 基本类型标量占 1 个字段（16 B）；
 * - 数组元素按元素字段数**连续**排布，元素步长 = 元素字段数（基本类型 = 1，UDT = 其字段总数）；
 * - UDT 字段按声明顺序排列，每个字段起点对齐到 16 B 边界；嵌套 UDT 递归展开；
 * - 字节偏移 = 字段下标 × 16（实例区段内相对偏移），绝对字节 = 实例区 baseByte + 字段下标 × 16。
 *
 * 这样同一份 FB / PROGRAM 体可以被任意实例共享，VM 只需按字段下标寻址；
 * 同时每个变量仍能报告"元素数量 + 字节数"，满足内存映射展示要求。
 */
import type { ArrayRange, LadderProject, LocalVariable, UdtDef, Variable } from '../types';
import type { CompileError, TypeRef } from '../ir/types';

/** 实例区字段字节数（与 compiler/pouScope.FB_FIELD_BYTES 一致） */
export const DATA_FIELD_BYTES = 16;

export interface DataArrayInfo {
  lower: number;
  upper: number;
  count: number;
  /** 元素步长（字段数） */
  stride: number;
  element: DataTypeInfo;
  /** 整个数组占用的字段数 */
  fieldCount: number;
}

export interface DataFieldInfo {
  name: string;
  /** 相对 UDT 起点的字段偏移 */
  offset: number;
  type: DataTypeInfo;
  array?: DataArrayInfo;
  /** 该字段占用的字段数（数组为 count × stride） */
  fieldCount: number;
}

export interface DataTypeInfo {
  kind: 'elementary' | 'udt';
  /** 基本类型名或 UDT 名称（保留原始大小写，比较时统一大写） */
  name: string;
  fieldCount: number;
  bytes: number;
  typeRef: TypeRef;
  /** UDT 才有：字段名（大写）→ 字段布局 */
  fields?: Map<string, DataFieldInfo>;
  /** UDT 才有：声明顺序 */
  order?: DataFieldInfo[];
}

const ELEMENTARY_NAMES = ['BOOL', 'INT', 'DINT', 'REAL', 'TIME', 'WORD'] as const;

export function isElementaryName(name: string): boolean {
  return (ELEMENTARY_NAMES as readonly string[]).includes(name.trim().toUpperCase());
}

export function elementaryInfo(name: string): DataTypeInfo {
  const id = name.trim().toUpperCase();
  const safe = isElementaryName(id) ? (id as (typeof ELEMENTARY_NAMES)[number]) : 'BOOL';
  return {
    kind: 'elementary',
    name: safe,
    fieldCount: 1,
    bytes: DATA_FIELD_BYTES,
    typeRef: { kind: 'elementary', id: safe },
  };
}

export function arrayOf(element: DataTypeInfo, range: ArrayRange): DataArrayInfo {
  const lower = Math.trunc(range.lower);
  const upper = Math.trunc(range.upper);
  const count = upper >= lower ? upper - lower + 1 : 0;
  return {
    lower,
    upper,
    count,
    stride: element.fieldCount,
    element,
    fieldCount: count * element.fieldCount,
  };
}

export function typeRefOf(info: DataTypeInfo): TypeRef {
  return info.typeRef;
}

export interface DataTypeTable {
  types: Map<string, DataTypeInfo>;
  errors: CompileError[];
}

/**
 * 构建项目级 UDT 表并做结构校验：
 * - 名称 / 字段名唯一且非空；
 * - 字段类型必须已定义；
 * - 禁止自引用与互相递归（DFS 环检测）。
 *
 * 纯函数：同一项目必然得到同一布局（确定性要求）。
 */
export function buildDataTypeTable(project: LadderProject): DataTypeTable {
  const defs = project.types ?? [];
  const errors: CompileError[] = [];
  const byName = new Map<string, UdtDef>();
  for (const def of defs) {
    const name = def.name.trim().toUpperCase();
    if (!name) {
      errors.push({
        code: 'E6020',
        severity: 'error',
        message: '存在一条名称为空的 TYPE 定义。期望非空标识符；请补名称或删除该类型。',
      });
      continue;
    }
    if (byName.has(name)) {
      errors.push({
        code: 'E6020',
        severity: 'error',
        message: `TYPE「${def.name}」重复定义。期望每个类型名唯一；请重命名其中一个。`,
      });
      continue;
    }
    byName.set(name, def);
  }

  const building = new Set<string>();
  const built = new Map<string, DataTypeInfo>();

  const resolve = (typeName: string, stack: string[]): DataTypeInfo | null => {
    const key = typeName.trim().toUpperCase();
    if (isElementaryName(key)) return elementaryInfo(key);
    const cached = built.get(key);
    if (cached) return cached;
    const def = byName.get(key);
    if (!def) {
      errors.push({
        code: 'E6022',
        severity: 'error',
        message: `类型「${typeName}」未定义。期望基本类型（BOOL / INT / DINT / REAL / TIME / WORD）或已定义的 TYPE；请先定义该类型。`,
      });
      return null;
    }
    if (stack.includes(key)) {
      const cycle = [...stack, key].join(' → ');
      errors.push({
        code: 'E6021',
        severity: 'error',
        message: `TYPE「${def.name}」存在递归引用（${cycle}）。UDT 不允许自引用或互相递归；请拆开循环引用。`,
      });
      return null;
    }
    if (building.has(key)) return null;
    building.add(key);

    let cursor = 0;
    const fields = new Map<string, DataFieldInfo>();
    const order: DataFieldInfo[] = [];
    for (const field of def.fields) {
      const fieldName = field.name.trim().toUpperCase();
      if (!fieldName) {
        errors.push({
          code: 'E6020',
          severity: 'error',
          message: `TYPE「${def.name}」存在空字段名。期望非空标识符；请补字段名或删除该字段。`,
        });
        continue;
      }
      if (fields.has(fieldName)) {
        errors.push({
          code: 'E6020',
          severity: 'error',
          message: `TYPE「${def.name}」的字段「${field.name}」重复声明。期望字段名唯一；请重命名。`,
        });
        continue;
      }
      const element = resolve(field.type, [...stack, key]);
      if (!element) continue;
      let array: DataArrayInfo | undefined;
      if (field.array) {
        if (!Number.isFinite(field.array.lower) || !Number.isFinite(field.array.upper) || field.array.lower > field.array.upper) {
          errors.push({
            code: 'E6023',
            severity: 'error',
            message: `TYPE「${def.name}.${field.name}」的数组上下界「${field.array.lower}..${field.array.upper}」非法。期望下界 ≤ 上界；请修正。`,
          });
          continue;
        }
        array = arrayOf(element, field.array);
      }
      const fieldCount = array ? array.fieldCount : element.fieldCount;
      const info: DataFieldInfo = {
        name: field.name,
        offset: cursor,
        type: element,
        array,
        fieldCount,
      };
      cursor += fieldCount;
      fields.set(fieldName, info);
      order.push(info);
    }

    building.delete(key);
    const info: DataTypeInfo = {
      kind: 'udt',
      name: def.name,
      fieldCount: cursor,
      bytes: cursor * DATA_FIELD_BYTES,
      typeRef: { kind: 'udt', udtId: key },
      fields,
      order,
    };
    built.set(key, info);
    return info;
  };

  for (const def of byName.values()) resolve(def.name, []);
  return { types: built, errors };
}

/** 单个局部变量的类型视图（数组变量返回 element + array） */
export interface VariableTypeInfo {
  element: DataTypeInfo;
  array?: DataArrayInfo;
  /** 变量占用的总字段数 */
  fieldCount: number;
  /** 标量类型引用（UDT / 基本类型） */
  typeRef: TypeRef;
}

export function localVariableType(project: LadderProject, variable: LocalVariable, types?: Map<string, DataTypeInfo>): VariableTypeInfo {
  const table = types ?? buildDataTypeTable(project).types;
  const element = resolveTypeName(variable.type, table);
  if (variable.array) {
    const array = arrayOf(element, variable.array);
    return {
      element,
      array,
      fieldCount: array.fieldCount,
      typeRef: { kind: 'array', arrayId: `${variable.name}[${array.lower}..${array.upper}]`, lower: array.lower, upper: array.upper, element: element.typeRef },
    };
  }
  return { element, fieldCount: element.fieldCount, typeRef: element.typeRef };
}

export function resolveTypeName(typeName: string, types: Map<string, DataTypeInfo>): DataTypeInfo {
  const key = typeName.trim().toUpperCase();
  if (isElementaryName(key)) return elementaryInfo(key);
  return types.get(key) ?? elementaryInfo(key);
}

/** 全局变量数组信息：位区按位、字区按字步长（DINT/REAL/TIME 每元素 2 字） */
export interface GlobalArrayInfo {
  lower: number;
  upper: number;
  count: number;
  /** 元素步长（位区 = 1 位；字区 = 1 或 2 字） */
  stride: number;
  elementType: string;
}

export function globalArrayInfo(variable: Variable): GlobalArrayInfo | null {
  if (!variable.array) return null;
  const lower = Math.trunc(variable.array.lower);
  const upper = Math.trunc(variable.array.upper);
  const count = upper >= lower ? upper - lower + 1 : 0;
  const area = variable.area;
  const stride = area === 'IW' || area === 'QW' || area === 'MW'
    ? variable.type === 'DINT' || variable.type === 'REAL' ? 2 : 1
    : 1;
  return { lower, upper, count, stride, elementType: variable.type };
}

/* ---------------- 设计ator（a.b[3].c）解析与类型走查 ---------------- */

export type DesignatorAccess =
  | { kind: 'member'; name: string }
  | { kind: 'index'; raw: string };

export interface Designator {
  root: string;
  accesses: DesignatorAccess[];
  raw: string;
}

/** 解析 `buf[3]` / `recipe.temp` / `recipes[i].temp`；失败返回 null */
export function parseDesignator(raw: string): Designator | null {
  const text = raw.trim();
  if (!text) return null;
  const match = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(text);
  if (!match) return null;
  const root = match[1];
  let index = root.length;
  const accesses: DesignatorAccess[] = [];
  while (index < text.length) {
    const char = text[index];
    if (char === '.') {
      const rest = /^\.([A-Za-z_][A-Za-z0-9_]*)/.exec(text.slice(index));
      if (!rest) return null;
      accesses.push({ kind: 'member', name: rest[1] });
      index += rest[0].length;
      continue;
    }
    if (char === '[') {
      let depth = 0;
      let cursor = index;
      let closed = false;
      for (; cursor < text.length; cursor += 1) {
        if (text[cursor] === '[') depth += 1;
        else if (text[cursor] === ']') {
          depth -= 1;
          if (depth === 0) {
            closed = true;
            break;
          }
        }
      }
      if (!closed) return null;
      accesses.push({ kind: 'index', raw: text.slice(index + 1, cursor).trim() });
      index = cursor + 1;
      continue;
    }
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    return null;
  }
  return { root, accesses, raw: text };
}

/** 解析常量下标；非常量返回 null */
export function constantIndex(raw: string): number | null {
  const text = raw.trim();
  if (!/^[+-]?\d+$/.test(text)) return null;
  return Number(text);
}

export interface ResolvedDesignator {
  /** 相对根变量起点的字段偏移（只含常量下标与字段访问） */
  offset: number;
  /** 最终标量类型（若停在数组上则为元素类型并设置 array） */
  type: DataTypeInfo;
  /** 仍处于数组形态（未给下标）时的数组信息 */
  array?: DataArrayInfo;
  /** 运行期下标（最多一个，按 `index` access 顺序记录） */
  dynamicIndex?: { raw: string; lower: number; upper: number; stride: number; offsetAfter: number };
  /** 规范化显示路径（如 recipes[2].temp） */
  path: string;
  error?: { code: string; message: string };
}

/**
 * 从根类型出发走查访问链。
 * 运行期下标（非常量）只允许出现一次，且之后的字段访问偏移会累加到 `offsetAfter`。
 */
export function resolveDesignator(rootName: string, rootType: DataTypeInfo, rootArray: DataArrayInfo | undefined, designator: Designator): ResolvedDesignator {
  let current = rootType;
  let currentArray = rootArray;
  let offset = 0;
  let dynamic: ResolvedDesignator['dynamicIndex'];
  let dynamicBase = 0;
  let path = rootName;
  for (const access of designator.accesses) {
    if (access.kind === 'member') {
      if (currentArray) {
        return {
          offset,
          type: current,
          array: currentArray,
          path,
          error: {
            code: 'E6029',
            message: `「${path}」是数组，不能直接取字段「${access.name}」；请先写下标（如 ${rootName}[0].${access.name}）。`,
          },
        };
      }
      if (current.kind !== 'udt' || !current.fields) {
        return {
          offset,
          type: current,
          path,
          error: {
            code: 'E6029',
            message: `「${path}」是 ${current.name}，不是 UDT，没有字段「${access.name}」。期望 UDT 变量或字段路径。`,
          },
        };
      }
      const field = current.fields.get(access.name.toUpperCase());
      if (!field) {
        return {
          offset,
          type: current,
          path,
          error: {
            code: 'E6029',
            message: `UDT「${current.name}」没有字段「${access.name}」。可用字段：${(current.order ?? []).map((item) => item.name).join(' / ') || '无'}。`,
          },
        };
      }
      offset += field.offset;
      current = field.type;
      currentArray = field.array;
      path = `${path}.${field.name}`;
      continue;
    }
    // 下标
    if (!currentArray) {
      return {
        offset,
        type: current,
        path,
        error: {
          code: 'E6028',
          message: `「${path}」不是数组，不能使用下标 [${access.raw}]。请修正变量声明或下标。`,
        },
      };
    }
    const constant = constantIndex(access.raw);
    if (constant === null) {
      if (dynamic) {
        return {
          offset,
          type: current,
          array: currentArray,
          path,
          error: {
            code: 'E6028',
            message: `「${designator.raw}」包含多个运行期下标。v1 只支持一维数组且每个引用最多一个运行期下标；请拆分表达式。`,
          },
        };
      }
      dynamic = { raw: access.raw, lower: currentArray.lower, upper: currentArray.upper, stride: currentArray.stride, offsetAfter: 0 };
      dynamicBase = offset;
      path = `${path}[${access.raw}]`;
      current = currentArray.element;
      currentArray = undefined;
      continue;
    }
    if (constant < currentArray.lower || constant > currentArray.upper) {
      return {
        offset,
        type: currentArray.element,
        array: currentArray,
        path: `${path}[${constant}]`,
        error: {
          code: 'E6026',
          message: `数组「${path}」的常量下标 ${constant} 越界。声明范围 ${currentArray.lower}..${currentArray.upper}；请改为范围内的下标。`,
        },
      };
    }
    offset += (constant - currentArray.lower) * currentArray.stride;
    current = currentArray.element;
    currentArray = undefined;
    path = `${path}[${constant}]`;
  }
  if (dynamic) dynamic.offsetAfter = offset - dynamicBase;
  return { offset, type: current, array: currentArray, dynamicIndex: dynamic, path };
}
