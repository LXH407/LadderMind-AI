export type StoreListener = () => void;

export interface Store<S, A> {
  readonly name: string;
  getState(): S;
  dispatch(action: A): void;
  subscribe(listener: StoreListener): () => void;
}

/**
 * 极简 store：subscribe / getSnapshot / dispatch。
 * 配合 hooks.ts 的 useSyncExternalStore 选择器订阅，避免引入状态管理库。
 */
export function createStore<S, A>(
  name: string,
  reducer: (state: S, action: A) => S,
  initialState: S,
): Store<S, A> {
  let state = initialState;
  const listeners = new Set<StoreListener>();

  return {
    name,
    getState: () => state,
    dispatch(action: A) {
      const next = reducer(state, action);
      if (next === state) return;
      state = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener: StoreListener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
