import { lazy, Suspense, useEffect } from 'react';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useSimLoop } from '../../hooks/useSimLoop';
import { useStoreSelector } from '../../store/hooks';
import { uiStore } from '../../store/uiStore';
import { adapterStore } from '../../store/adapterStore';
import { engineeringStore } from '../../store/engineeringStore';
import { libraryStore } from '../../library/catalog';
import { preloadDeferredFeatures } from '../../bootstrap/preload';
import { OverlaySkeleton } from '../common/Skeleton';
import SettingsLauncher from '../../features/settings/SettingsLauncher';
import ToastViewport from '../common/ToastViewport';
import DesktopGrid from './DesktopGrid';
import MobileTabBar from './MobileTabBar';
import MobileTabView from './MobileTabView';
import TopBar from './TopBar';

// 低频浮层全部按需加载：设置（网关/串口/项目 JSON）、工程视图、功能块库
const SettingsOverlay = lazy(() => import('../../features/settings/SettingsOverlay'));
const EngineeringDialog = lazy(() =>
  import('../../features/engineering').then((mod) => ({ default: mod.EngineeringDialog })),
);
const LibraryDialog = lazy(() => import('../../features/library/LibraryDialog').then((mod) => ({ default: mod.LibraryDialog })));

/** 应用骨架：≥900px 桌面四窗口，<900px 移动端 Tab 布局 */
export function AppShell() {
  const isMobile = useMediaQuery('(max-width: 899px)');
  const theme = useStoreSelector(uiStore, (state) => state.theme);
  const settingsOpen = useStoreSelector(adapterStore, (state) => state.settingsOpen || state.confirmOpen);
  const engineeringOpen = useStoreSelector(engineeringStore, (state) => state.open);
  const libraryOpen = useStoreSelector(libraryStore, (state) => state.open);

  useSimLoop();

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  useEffect(() => {
    uiStore.dispatch({ type: 'ui/setLayout', layout: isMobile ? 'mobile' : 'desktop' });
  }, [isMobile]);

  // 首屏渲染完成后按需预取低频 chunk（不增加首屏必须下载的字节）
  useEffect(() => {
    preloadDeferredFeatures();
  }, []);

  return (
    <div className={`lm-shell${isMobile ? ' lm-shell--mobile' : ' lm-shell--desktop'}`}>
      <TopBar variant={isMobile ? 'mobile' : 'desktop'} />
      {isMobile ? (
        <>
          <MobileTabView />
          <MobileTabBar />
        </>
      ) : (
        <DesktopGrid />
      )}
      <ToastViewport />
      <SettingsLauncher />
      {engineeringOpen ? (
        <Suspense fallback={<OverlaySkeleton label="正在加载工程视图…" />}>
          <EngineeringDialog />
        </Suspense>
      ) : null}
      {settingsOpen ? (
        <Suspense fallback={<OverlaySkeleton label="正在加载设置…" />}>
          <SettingsOverlay />
        </Suspense>
      ) : null}
      {libraryOpen ? (
        <Suspense fallback={<OverlaySkeleton label="正在加载功能块库…" />}>
          <LibraryDialog />
        </Suspense>
      ) : null}
    </div>
  );
}

export default AppShell;
