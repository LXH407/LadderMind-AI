import type { AIContextRef, LadderProject } from '../../types';
import { SIM_STATUS_LABELS } from '../../constants/addresses';
import { useFormatAddress } from '../../hooks/useAddressDisplay';

export interface ContextBarProps {
  /** 实时读取的项目（用于展示真实梯级/变量数） */
  project: LadderProject;
  simStatus: AIContextRef['simStatus'];
  /** 当前选中梯级 id（来自 projectStore，真实选中态） */
  selectedRungId: string | null;
  /** 最近一条消息的发送快照（可空） */
  snapshot?: AIContextRef;
}

/** 上下文状态条：数字全部来自当前项目 / 仿真 / 选中态，不写死 */
export function ContextBar({ project, simStatus, selectedRungId, snapshot }: ContextBarProps) {
  const format = useFormatAddress();
  const selectedIndex = project.rungs.findIndex((rung) => rung.id === selectedRungId);
  const selectedLabel = selectedIndex >= 0 ? `R${selectedIndex + 1}` : '未选中';
  const detail = [
    `项目：${project.name}`,
    `梯级：${project.rungs.map((rung) => `R${rung.order}`).join('、')}`,
    `变量：${project.variables.map((variable) => format(variable.address)).join('、')}`,
    selectedIndex >= 0 ? `当前梯级：R${selectedIndex + 1} ${project.rungs[selectedIndex].comment}` : '当前梯级：未选中',
    snapshot ? `最近一次提问的快照：${snapshot.rungCount} 梯级 / ${snapshot.variableCount} 变量` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return (
    <div className="lm-copilot__context" title={detail}>
      <span className="lm-copilot__context-main">
        已读取：{project.rungs.length} 个梯级 / {project.variables.length} 个变量 / 仿真
        {SIM_STATUS_LABELS[simStatus]} / 当前梯级 {selectedLabel}
      </span>
      {snapshot?.trimmedRungCount ? (
        <span className="lm-copilot__context-right">已裁剪 {snapshot.trimmedRungCount} 个梯级</span>
      ) : null}
    </div>
  );
}

export default ContextBar;
