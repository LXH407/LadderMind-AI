import type { ReactNode } from 'react';
import type { MobileTab } from '../../store/uiStore';
import { setMobileTab } from '../../store/actions';
import { useStoreSelector } from '../../store/hooks';
import { uiStore } from '../../store/uiStore';
import { toggleSettings } from '../../store/adapterStore';
import { GearIcon } from '../../features/settings/SettingsLauncher';
import { IconCopilot, IconLadder, IconRemote, IconSim, IconTable } from '../icons';

const TABS: Array<{ id: MobileTab; label: string; icon: ReactNode }> = [
  { id: 'ladder', label: '梯形图', icon: <IconLadder size={20} /> },
  { id: 'sim', label: '仿真', icon: <IconSim size={20} /> },
  { id: 'copilot', label: 'Copilot', icon: <IconCopilot size={20} /> },
  { id: 'variables', label: '变量表', icon: <IconTable size={20} /> },
  { id: 'remote', label: '远程控制', icon: <IconRemote size={20} /> },
];

/** 移动端底部 5 Tab + 设置入口（原浮动页签在 375px 会压住按钮），每个按钮命中区 ≥44px */
export function MobileTabBar() {
  const active = useStoreSelector(uiStore, (state) => state.mobileTab);

  return (
    <nav className="lm-tabbar" aria-label="移动端主导航">
      {TABS.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={active === tab.id}
          className={`lm-tabbar__item${active === tab.id ? ' is-active' : ''}`}
          onClick={() => setMobileTab(tab.id)}
        >
          <span className="lm-tabbar__icon" aria-hidden="true">
            {tab.icon}
          </span>
          <span className="lm-tabbar__label">{tab.label}</span>
        </button>
      ))}
      <button
        type="button"
        className="lm-tabbar__item lm-tabbar__item--settings"
        aria-label="设置：PLC 适配器与项目导入导出"
        title="设置：PLC 适配器 / 项目导入导出"
        onClick={toggleSettings}
      >
        <span className="lm-tabbar__icon" aria-hidden="true">
          <GearIcon size={20} />
        </span>
        <span className="lm-tabbar__label">设置</span>
      </button>
    </nav>
  );
}

export default MobileTabBar;
