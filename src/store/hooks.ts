import { useRef, useSyncExternalStore } from 'react';
import type { Store } from './createStore';

/** 浅比较，用于选择器返回对象字面量的场景 */
export function shallowEqual<T extends Record<string, unknown>>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => Object.is(a[key], b[key]));
}

/**
 * 订阅 store 的一个切片。
 * 选择器结果通过 isEqual 缓存，高频扫描 tick 时只有值真正变化的组件重渲染。
 */
export function useStoreSelector<S, A, T>(
  store: Store<S, A>,
  selector: (state: S) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const cache = useRef<{ state: S; selector: (state: S) => T; value: T } | null>(null);

  const getSnapshot = () => {
    const state = store.getState();
    const current = cache.current;
    if (current && current.state === state && current.selector === selector) {
      return current.value;
    }
    const value = selector(state);
    if (current && isEqual(current.value, value)) {
      cache.current = { state, selector, value: current.value };
      return current.value;
    }
    cache.current = { state, selector, value };
    return value;
  };

  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}
