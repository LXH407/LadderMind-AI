/**
 * 设置浮层（按需加载）：设置弹窗 + 危险操作二次确认。
 *
 * 拆成独立文件的原因：设置页含网关 / 串口 / 项目 JSON 三张表单（约 20KB+），
 * 属于低频功能，不应进入首屏预算。`SettingsLauncher` 只保留一个齿轮按钮。
 */
import SettingsDialog, { ConfirmAdapterDialog } from './SettingsDialog';
import './settings.css';

export function SettingsOverlay() {
  return (
    <>
      <SettingsDialog />
      <ConfirmAdapterDialog />
    </>
  );
}

export default SettingsOverlay;
