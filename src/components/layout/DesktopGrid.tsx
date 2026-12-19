import { lazy, Suspense } from 'react';
import LadderEditorPanel from '../../features/ladder/LadderEditorPanel';
import SimulationPanel from '../../features/simulation/SimulationPanel';
import VariableTablePanel from '../../features/variables/VariableTablePanel';
import { PanelSkeleton } from '../../components/common/Skeleton';

// AI Copilot（含 AI Provider / 卡片渲染）低频且体积大：首屏后按需加载，加载期间给出骨架
const CopilotPanel = lazy(() => import('../../features/copilot/CopilotPanel'));

/** 桌面四窗口：左梯形图 / 右上仿真 / 右下 Copilot / 底部变量表 */
export function DesktopGrid() {
  return (
    <main className="lm-desktop-grid">
      <div className="lm-desktop-grid__ladder">
        <LadderEditorPanel />
      </div>
      <div className="lm-desktop-grid__sim">
        <SimulationPanel />
      </div>
      <div className="lm-desktop-grid__copilot">
        <Suspense
          fallback={
            <section className="lm-panel lm-panel--copilot">
              <PanelSkeleton rows={5} label="正在加载 AI Copilot…" />
            </section>
          }
        >
          <CopilotPanel />
        </Suspense>
      </div>
      <div className="lm-desktop-grid__vars">
        <VariableTablePanel />
      </div>
    </main>
  );
}

export default DesktopGrid;
