import { useEffect, useState } from 'react';

/**
 * 空闲挂载：首屏之后（浏览器空闲或超时）再把 `true` 返回给调用方。
 * 用于「必须常驻但不需要阻塞首屏」的组件（如手机远程运行时）。
 */
export function useDeferredMount(timeoutMs = 800): boolean {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const mount = () => {
      if (!cancelled) setReady(true);
    };
    const idle = (window as unknown as { requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number })
      .requestIdleCallback;
    if (typeof idle === 'function') {
      const handle = idle(mount, { timeout: 2500 });
      return () => {
        cancelled = true;
        (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(handle);
      };
    }
    const timer = window.setTimeout(mount, timeoutMs);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [timeoutMs]);

  return ready;
}

export default useDeferredMount;
