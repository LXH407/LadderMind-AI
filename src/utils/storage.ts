/**
 * localStorage 安全封装：隐私模式 / 配额超限 / 非浏览器环境都不抛错。
 * 全项目唯一允许直接访问 localStorage 的位置。
 */
const memoryFallback = new Map<string, string>();

function getStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readRaw(key: string): string | null {
  const storage = getStorage();
  if (!storage) return memoryFallback.get(key) ?? null;
  try {
    return storage.getItem(key);
  } catch {
    return memoryFallback.get(key) ?? null;
  }
}

export function writeRaw(key: string, value: string): boolean {
  const storage = getStorage();
  if (!storage) {
    memoryFallback.set(key, value);
    return true;
  }
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    memoryFallback.set(key, value);
    return false;
  }
}

export function removeRaw(key: string): void {
  memoryFallback.delete(key);
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    /* 忽略：隐私模式下无写权限 */
  }
}

export function readJson<T>(key: string): T | null {
  const raw = readRaw(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function writeJson(key: string, value: unknown): boolean {
  try {
    return writeRaw(key, JSON.stringify(value));
  } catch {
    return false;
  }
}
