/**
 * 执行引擎选择（运行期开关）。
 *
 * - `vm`：编译结果 + 虚拟机（默认，`src/engine/vm.ts`）；
 * - `legacy`：旧的解释执行（`src/engine/evaluate.ts`），仅用于影子对拍与回退。
 *
 * 持久化键 `laddermind:engine:v1` 由 `store/uiStore` 读写（本文件不碰 localStorage，
 * 保证 `engine/vm` 可以被 Node 脚本直接打包运行）。
 */
export type EngineMode = 'vm' | 'legacy';

/** 设置页实验开关的 localStorage 键 */
export const ENGINE_MODE_STORAGE_KEY = 'laddermind:engine:v1';

/** 默认走 VM */
export const DEFAULT_ENGINE_MODE: EngineMode = 'vm';

let current: EngineMode = DEFAULT_ENGINE_MODE;

export function getEngineMode(): EngineMode {
  return current;
}

export function setEngineMode(mode: EngineMode): void {
  current = mode;
}

export function isEngineMode(value: unknown): value is EngineMode {
  return value === 'vm' || value === 'legacy';
}
