import LadderEditorPanel from '../../features/ladder/LadderEditorPanel';
import SimulationPanel from '../../features/simulation/SimulationPanel';
import CopilotPanel from '../../features/copilot/CopilotPanel';
import VariableTablePanel from '../../features/variables/VariableTablePanel';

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
        <CopilotPanel />
      </div>
      <div className="lm-desktop-grid__vars">
        <VariableTablePanel />
      </div>
    </main>
  );
}

export default DesktopGrid;
