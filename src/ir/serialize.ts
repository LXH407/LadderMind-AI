/**
 * 稳定序列化与指纹（docs/compiler-and-instruction-set.md §3.4）。
 *
 * 约束：
 * - 禁止 `Date.now` / `Math.random` / `Object.keys` 插入顺序依赖；
 * - 对象键按字典序（UTF-16 code unit，不用 localeCompare）排序；
 * - 数值统一走 `String(n)`，不经过 `toFixed`（避免 locale/精度差异）。
 *
 * 提供两种用法：
 * - `canonicalJson` / `hashOf`：一次性生成字符串并哈希（产物导出、调试用）；
 * - `createFnv` / `hashValue`：流式哈希，不生成中间大字符串（编译热路径用）。
 */

/** 稳定 JSON：对象键递归排序，数组保持顺序 */
export function canonicalJson(value: unknown): string {
  const state: string[] = [];
  writeJson(value, state);
  return state.join('');
}

function writeJson(value: unknown, out: string[]): void {
  if (value === null || value === undefined) {
    out.push('null');
    return;
  }
  switch (typeof value) {
    case 'boolean':
      out.push(value ? 'true' : 'false');
      return;
    case 'number': {
      if (!Number.isFinite(value)) throw new TypeError('canonicalJson：不允许 NaN / Infinity');
      // -0 与 0 序列化一致，避免指纹因符号位抖动
      out.push(Object.is(value, -0) ? '0' : String(value));
      return;
    }
    case 'string':
      out.push(JSON.stringify(value));
      return;
    case 'object': {
      if (Array.isArray(value)) {
        out.push('[');
        for (let index = 0; index < value.length; index += 1) {
          if (index > 0) out.push(',');
          writeJson(value[index], out);
        }
        out.push(']');
        return;
      }
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record);
      keys.sort();
      out.push('{');
      let first = true;
      for (const key of keys) {
        const field = record[key];
        if (field === undefined) continue;
        if (!first) out.push(',');
        first = false;
        out.push(`${JSON.stringify(key)}:`);
        writeJson(field, out);
      }
      out.push('}');
      return;
    }
    default:
      throw new TypeError(`canonicalJson：不支持的类型 ${typeof value}`);
  }
}

/** 流式 FNV-1a 状态 */
export interface FnvState {
  hash: number;
}

export function createFnv(seed = 0x811c9dc5): FnvState {
  return { hash: seed >>> 0 };
}

/** 把一段文本喂进流式哈希（与 `fnv1a(text)` 等价） */
export function hashText(state: FnvState, text: string): void {
  let hash = state.hash;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    hash = Math.imul((hash ^ (code & 0xff)) >>> 0, 0x01000193) >>> 0;
    hash = Math.imul((hash ^ (code >>> 8)) >>> 0, 0x01000193) >>> 0;
  }
  state.hash = hash;
}

/** 按 canonicalJson 的规则遍历值并流式哈希（不生成中间字符串） */
export function hashValue(state: FnvState, value: unknown): void {
  if (value === null || value === undefined) {
    hashText(state, 'null');
    return;
  }
  switch (typeof value) {
    case 'boolean':
      hashText(state, value ? 'true' : 'false');
      return;
    case 'number':
      if (!Number.isFinite(value)) throw new TypeError('hashValue：不允许 NaN / Infinity');
      hashText(state, Object.is(value, -0) ? '0' : String(value));
      return;
    case 'string':
      hashText(state, JSON.stringify(value));
      return;
    case 'object': {
      if (Array.isArray(value)) {
        hashText(state, '[');
        for (let index = 0; index < value.length; index += 1) {
          if (index > 0) hashText(state, ',');
          hashValue(state, value[index]);
        }
        hashText(state, ']');
        return;
      }
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record);
      keys.sort();
      hashText(state, '{');
      let first = true;
      for (const key of keys) {
        const field = record[key];
        if (field === undefined) continue;
        if (!first) hashText(state, ',');
        first = false;
        hashText(state, `${JSON.stringify(key)}:`);
        hashValue(state, field);
      }
      hashText(state, '}');
      return;
    }
    default:
      throw new TypeError(`hashValue：不支持的类型 ${typeof value}`);
  }
}

export function digestOf(state: FnvState): string {
  return state.hash.toString(16).padStart(8, '0');
}

/** FNV-1a 32 位哈希（按 UTF-16 code unit 计算，跨引擎一致），输出 8 位十六进制 */
export function fnv1a(text: string, seed = 0x811c9dc5): string {
  const state = createFnv(seed);
  hashText(state, text);
  return digestOf(state);
}

/** 任意可序列化值的指纹：canonicalJson → FNV-1a */
export function hashOf(value: unknown): string {
  const state = createFnv();
  hashValue(state, value);
  return digestOf(state);
}
