import { lazy, Suspense } from 'react';
import LadderEditorPanel from '../../features/ladder/LadderEditorPanel';
import SimulationPanel from '../../features/simulation/SimulationPanel';
import VariableTablePanel from '../../features/variables/VariableTablePanel';
import { PanelSkeleton } from '../../components/common/Skeleton';
import { useStoreSelector } from '../../store/hooks';
import { uiStore } from '../../store/uiStore';

// AI Copilot 与手机远程面板都只在切到对应 Tab 时才下载
const CopilotPanel = lazy(() => import('../../features/copilot/CopilotPanel'));
const RemotePanel = lazy(() => import('../../features/remote/RemotePanel'));

/** 移动端单 Tab 容器：只挂载当前 Tab，避免四个面板同时渲染 */
export function MobileTabView() {
  const tab = useStoreSelector(uiStore, (state) => state.mobileTab);

  return (
    <main className="lm-mobile-main" data-tab={tab}>
      {tab === 'ladder' ? <LadderEditorPanel /> : null}
      {tab === 'sim' ? <SimulationPanel /> : null}
      {tab === 'copilot' ? (
        <Suspense fallback={<PanelSkeleton rows={5} label="正在加载 AI Copilot…" />}>
          <CopilotPanel />
        </Suspense>
      ) : null}
      {tab === 'variables' ? <VariableTablePanel /> : null}
      {tab === 'remote' ? (
        <Suspense fallback={<PanelSkeleton rows={5} label="正在加载远程控制面板…" />}>
          <RemotePanel />
        </Suspense>
      ) : null}
    </main>
  );
}

export default MobileTabView;
