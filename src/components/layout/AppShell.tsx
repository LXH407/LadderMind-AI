import { useEffect } from 'react';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useSimLoop } from '../../hooks/useSimLoop';
import { useStoreSelector } from '../../store/hooks';
import { uiStore } from '../../store/uiStore';
import SettingsLauncher from '../../features/settings/SettingsLauncher';
import { EngineeringDialog } from '../../features/engineering';
import ToastViewport from '../common/ToastViewport';
import DesktopGrid from './DesktopGrid';
import MobileTabBar from './MobileTabBar';
import MobileTabView from './MobileTabView';
import TopBar from './TopBar';

/** 应用骨架：≥900px 桌面四窗口，<900px 移动端 Tab 布局 */
export function AppShell() {
  const isMobile = useMediaQuery('(max-width: 899px)');
  const theme = useStoreSelector(uiStore, (state) => state.theme);

  useSimLoop();

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  useEffect(() => {
    uiStore.dispatch({ type: 'ui/setLayout', layout: isMobile ? 'mobile' : 'desktop' });
  }, [isMobile]);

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
      <EngineeringDialog />
    </div>
  );
}

export default AppShell;
