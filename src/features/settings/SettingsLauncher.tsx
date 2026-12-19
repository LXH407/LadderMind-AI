/**
 * 设置入口（阶段 5 自包含）：右下浮动页签 + 按需加载的设置浮层。
 * 移动端（<900px）不再用浮动页签（会压住仿真控制条 / 底部 Tab），
 * 改由 `MobileTabBar` 的「设置」项调用同一个弹窗；浮动页签只在桌面端渲染。
 *
 * 体积预算：设置表单（网关 / 串口 / 项目 JSON）拆到 `SettingsOverlay` 按需加载，
 * 首屏只保留这个按钮与图标。
 */
import { toggleSettings } from '../../store/adapterStore';

/**
 * 齿轮按钮的样式放在 `styles/components.css`（随首屏 CSS 下发），
 * settings.css 只在浮层打开时按需加载，避免低频样式占首屏。
 */

export function GearIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.9 19.3a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.7 15a1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.7 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.7h.09A1.7 1.7 0 0 0 10.1 3.14V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.3 9v.09a1.7 1.7 0 0 0 1.56 1.03H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1.03Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.75"
      />
    </svg>
  );
}

export function SettingsLauncher() {
  return (
    <button
      type="button"
      className="lm-settings-launcher"
      aria-label="打开设置：PLC 适配器与项目导入导出"
      title="设置：PLC 适配器 / 项目导入导出"
      onClick={toggleSettings}
    >
      <GearIcon />
    </button>
  );
}

export default SettingsLauncher;
