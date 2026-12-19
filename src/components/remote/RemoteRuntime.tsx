import { useEffect } from 'react';
import { startRemoteEngine, stopRemoteEngine } from '../../remote/session';
import '../../features/remote/remote.css';
import PairDialog from './PairDialog';
import { EstopBanner, PermissionPrompt, RealPlcConfirm } from './RemotePrompts';

/**
 * 远程运行时挂载点（顶栏常驻）。
 * - 负责启动 / 停止远程会话引擎（每标签页一个实例）；
 * - 通过 Portal 渲染全局急停条与确认条，不参与顶栏布局重排。
 */
export function RemoteRuntime() {
  useEffect(() => {
    startRemoteEngine();
    return () => stopRemoteEngine();
  }, []);

  return (
    <>
      <EstopBanner />
      <PermissionPrompt />
      <RealPlcConfirm />
      <PairDialog />
    </>
  );
}

export default RemoteRuntime;
