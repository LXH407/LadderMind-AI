let seq = 0;

/**
 * 生成短 id。优先使用 crypto.randomUUID，不可用时退化为时间戳 + 自增序号。
 * 纯前端演示无需全局唯一，但要求同一会话内不重复。
 */
export function createId(prefix = 'id'): string {
  const cryptoRef = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoRef && typeof cryptoRef.randomUUID === 'function') {
    return `${prefix}-${cryptoRef.randomUUID().slice(0, 8)}`;
  }
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}${seq.toString(36)}`;
}
