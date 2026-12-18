import CopilotPanel from '../../features/copilot/CopilotPanel';
import LadderEditorPanel from '../../features/ladder/LadderEditorPanel';
import RemotePanel from '../../features/remote/RemotePanel';
import SimulationPanel from '../../features/simulation/SimulationPanel';
import VariableTablePanel from '../../features/variables/VariableTablePanel';
import { useStoreSelector } from '../../store/hooks';
import { uiStore } from '../../store/uiStore';

/** 移动端单 Tab 容器：只挂载当前 Tab，避免四个面板同时渲染 */
export function MobileTabView() {
  const tab = useStoreSelector(uiStore, (state) => state.mobileTab);

  return (
    <main className="lm-mobile-main" data-tab={tab}>
      {tab === 'ladder' ? <LadderEditorPanel /> : null}
      {tab === 'sim' ? <SimulationPanel /> : null}
      {tab === 'copilot' ? <CopilotPanel /> : null}
      {tab === 'variables' ? <VariableTablePanel /> : null}
      {tab === 'remote' ? <RemotePanel /> : null}
    </main>
  );
}

export default MobileTabView;
