/**
 * 首屏之后的空闲预取（体积预算的配套策略）。
 *
 * 首屏只保留四窗口骨架 + 顶栏 + 变量表；下面这些低频模块通过 `import()` 拆成独立 chunk，
 * 不阻塞首屏。为了避免用户在首屏刚结束时点击「设置 / 工程 / 库 / 元件」还要等下载，
 * 在浏览器空闲时（requestIdleCallback，回退 setTimeout）再预取一次。
 *
 * 注意：预取发生在首屏渲染之后，不改变首屏必须下载的字节数；弱网下也只是「晚一点就绪」。
 */
const deferredLoaders: Array<() => Promise<unknown>> = [
  () => import('../features/settings/SettingsOverlay'),
  () => import('../features/engineering'),
  () => import('../features/library/LibraryDialog'),
  () => import('../features/ladder/ElementInspector'),
  () => import('../features/pou/LocalVariableTable'),
  () => import('../features/st/StEditor'),
  () => import('../features/remote/RemotePanel'),
  () => import('../components/remote/RemoteRuntime'),
  () => import('../features/copilot/CopilotPanel'),
  () => import('../store/blindBoxStore'),
];

let started = false;

export function preloadDeferredFeatures(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  const run = () => {
    deferredLoaders.forEach((load) => {
      void load().catch(() => undefined);
    });
  };
  const idle = (window as unknown as { requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number })
    .requestIdleCallback;
  if (typeof idle === 'function') {
    idle(run, { timeout: 2500 });
  } else {
    window.setTimeout(run, 1200);
  }
}

export default preloadDeferredFeatures;
