/**
 * 抽题随机源：所有随机只发生在「抽题」阶段（docs §3.3）。
 * 运行时零随机 —— 抖动时刻在前端物化为 period/phase，定时器复位按阈值触发，
 * 因此同一 seed 两次训练逐扫描可比对（验收 A2）。
 */

/** 32 位整数哈希（FNV-1a），用于把 salt 混入种子 */
export function hashSeed(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** mulberry32：确定性伪随机，返回 [0,1) */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 把种子渲染成 8 位等宽十六进制（状态条展示 / 教师复核用，不含答案信息） */
export function seedToHex(seed: number): string {
  return (seed >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

/** 生成默认种子（32 位非负整数） */
export function createSeed(): number {
  return Date.now() & 0x7fffffff;
}

/** 按 seed + salt 从候选池抽取一个元素；weight 越大越容易被抽中 */
export function pickWithSeed<T>(
  seed: number,
  salt: string,
  pool: T[],
  weight: (item: T) => number = () => 1,
): T | null {
  if (pool.length === 0) return null;
  const random = mulberry32((seed ^ hashSeed(salt)) >>> 0);
  const total = pool.reduce((sum, item) => sum + Math.max(0, weight(item)), 0);
  if (total <= 0) return pool[Math.floor(random() * pool.length) % pool.length];
  let cursor = random() * total;
  for (const item of pool) {
    cursor -= Math.max(0, weight(item));
    if (cursor <= 0) return item;
  }
  return pool[pool.length - 1];
}

/** 按 seed + salt 取一个 [min,max] 的整数（不含随机表，仅抽题期使用） */
export function pickInt(seed: number, salt: string, min: number, max: number): number {
  const random = mulberry32((seed ^ hashSeed(salt)) >>> 0);
  const span = Math.max(1, max - min + 1);
  return min + Math.floor(random() * span);
}
