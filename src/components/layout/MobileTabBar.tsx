import type { ReactNode } from 'react';
import type { MobileTab } from '../../store/uiStore';
import { setMobileTab } from '../../store/actions';
import { useStoreSelector } from '../../store/hooks';
import { uiStore } from '../../store/uiStore';
import { toggleSettings } from '../../store/adapterStore';
import { openEngineering } from '../../store/engineeringStore';
import { openLibrary } from '../../library/catalog';
import { GearIcon } from '../../features/settings/SettingsLauncher';
import { IconCode, IconCopilot, IconLadder, IconRemote, IconSim, IconTable } from '../icons';

const TABS: Array<{ id: MobileTab; label: string; icon: ReactNode }> = [
  { id: 'ladder', label: '梯形图', icon: <IconLadder size={20} /> },
  { id: 'sim', label: '仿真', icon: <IconSim size={20} /> },
  { id: 'copilot', label: 'Copilot', icon: <IconCopilot size={20} /> },
  { id: 'variables', label: '变量表', icon: <IconTable size={20} /> },
  { id: 'remote', label: '远程控制', icon: <IconRemote size={20} /> },
];

/** 移动端底部 5 Tab + 工程视图 + 设置入口（每个按钮命中区 ≥44px） */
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
        className="lm-tabbar__item lm-tabbar__item--engineering"
        aria-label="打开工程视图：指令表、交叉引用、内存映射与版本比较"
        title="工程视图：编译产物与版本比较"
        onClick={() => openEngineering()}
      >
        <span className="lm-tabbar__icon" aria-hidden="true">
          <IconCode size={20} />
        </span>
        <span className="lm-tabbar__label">工程</span>
      </button>
      <button
        type="button"
        className="lm-tabbar__item lm-tabbar__item--library"
        aria-label="打开功能块库：导出、导入与版本管理"
        title="功能块库：导出 / 导入 / 版本与冲突"
        onClick={() => openLibrary()}
      >
        <span className="lm-tabbar__icon" aria-hidden="true">
          <IconTable size={20} />
        </span>
        <span className="lm-tabbar__label">库</span>
      </button>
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
