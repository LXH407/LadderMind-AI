import type { LadderProject, SimState, Variable, VariableOrigin, VariableRowData } from '../types';

/** 可强制区：X 与 M（Y 由扫描写入，不可强制；T 只能改预设） */
export function isForceable(variable: Variable): boolean {
  return (variable.area === 'X' || variable.area === 'M') && variable.type === 'BOOL';
}

/**
 * 当前值来源：
 * 强制 → 强制值；本地点动/手机远程 → sim.origins；未扫描过 → 示例初值；其余 → 本地程序。
 */
function resolveOrigin(variable: Variable, sim: SimState): VariableOrigin {
  if (Object.prototype.hasOwnProperty.call(sim.forced, variable.address)) return 'forced';
  const override = sim.origins[variable.address];
  if (override) return override;
  if (sim.scanCount === 0) return 'template';
  return 'local';
}

/** 变量表展示行：项目定义 + 仿真值 + 强制/来源 */
export function selectVariableRows(project: LadderProject, sim: SimState): VariableRowData[] {
  return project.variables.map((variable) => {
    const hasForce = Object.prototype.hasOwnProperty.call(sim.forced, variable.address);
    const simulated = sim.values[variable.address];
    const value = hasForce ? sim.forced[variable.address] : simulated === undefined ? variable.value : simulated;
    return {
      variable,
      value: value ?? variable.value,
      origin: resolveOrigin(variable, sim),
      forced: hasForce,
      monitored: variable.monitored,
      remoteState: variable.remoteState,
      forceable: isForceable(variable),
    };
  });
}

export function selectInputs(project: LadderProject): Variable[] {
  return project.variables.filter((variable) => variable.area === 'X');
}

export function selectOutputs(project: LadderProject): Variable[] {
  return project.variables.filter((variable) => variable.area === 'Y');
}

export function selectVariableNames(project: LadderProject): Record<string, string> {
  const names: Record<string, string> = {};
  project.variables.forEach((variable) => {
    names[variable.address] = variable.name;
  });
  return names;
}

export function selectRungCount(project: LadderProject): number {
  return project.rungs.length;
}
