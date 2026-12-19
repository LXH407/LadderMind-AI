/**
 * 字级数学 / 移位 / 转换的共用实现（VM 与旧解释引擎保持一致）。
 *
 * 约定：
 * - INT / DINT 运算结果钳制到各自范围，并报告 R1002（整数溢出）；
 * - DIV / MOD 除数为 0 时结果为 0，并报告 R1001；
 * - SHL / SHR 是 16 位**逻辑**移位（高位补 0），ROL / ROR 在 16 位内循环；
 * - 移位位数取整数并限制在 0 ~ 15（编译期已拦截常量越界，运行期变量越界按 15 处理）；
 * - CONV 按目标类型截断 / 钳制，越界报告 R1006。
 */

export type NumericTypeId = 'INT' | 'DINT' | 'REAL' | 'WORD' | 'TIME' | 'BOOL';

export interface ClampResult {
  value: number;
  clamped: boolean;
}

export function rangeOf(typeId: NumericTypeId): { min: number; max: number } | null {
  if (typeId === 'INT') return { min: -32768, max: 32767 };
  if (typeId === 'DINT' || typeId === 'TIME') return { min: -2147483648, max: 2147483647 };
  if (typeId === 'WORD') return { min: 0, max: 65535 };
  return null;
}

/** 整数结果钳制：先四舍五入到整数，再钳制到类型范围 */
export function clampInteger(value: number, typeId: NumericTypeId): ClampResult {
  const range = rangeOf(typeId);
  if (!range) return { value, clamped: false };
  if (!Number.isFinite(value)) return { value: 0, clamped: true };
  const rounded = Math.trunc(value);
  if (rounded < range.min) return { value: range.min, clamped: true };
  if (rounded > range.max) return { value: range.max, clamped: true };
  return { value: rounded, clamped: false };
}

/** CONV：目标为整数时截断并钳制；目标为 REAL 时原样返回 */
export function convertValue(value: number, target: NumericTypeId): ClampResult {
  if (target === 'REAL') return { value, clamped: false };
  if (!Number.isFinite(value)) return { value: 0, clamped: true };
  const truncated = Math.trunc(value);
  return clampInteger(truncated, target);
}

/** 字级移位 / 循环移位（16 位无符号视角） */
export function shiftWord(value: number, count: number, op: 'SHL' | 'SHR' | 'ROL' | 'ROR'): number {
  const bits = Number.isFinite(count) ? Math.trunc(count) : 0;
  const n = Math.min(15, Math.max(0, bits));
  if (n === 0) return Math.trunc(value) & 0xffff;
  const raw = Math.trunc(value) & 0xffff;
  if (op === 'SHL') return (raw << n) & 0xffff;
  if (op === 'SHR') return (raw >>> n) & 0xffff;
  if (op === 'ROL') return ((raw << n) | (raw >>> (16 - n))) & 0xffff;
  return ((raw >>> n) | (raw << (16 - n))) & 0xffff;
}

/** 取余：除数为 0 返回 0（调用方报告 R1001） */
export function modValue(left: number, right: number): number {
  if (right === 0 || !Number.isFinite(right)) return 0;
  return left % right;
}
