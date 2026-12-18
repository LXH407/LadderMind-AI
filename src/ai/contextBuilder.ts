/**
 * Copilot 上下文采集（docs/design.md §8.2）。
 *
 * 只读项目 / 仿真 / 选中状态，构造：
 * - digestText：给模型的人类可读摘要（≈6000 字符预算，超限按优先级裁剪）
 * - payload：机器可用的结构化快照（本地卡片解析与幻觉校验用）
 * - ref：上下文状态条展示的快照摘要
 */
import type { AIContextPayload, AIContextRef, AIIntent, LadderProject, SimState } from '../types';
import { describeRungLine } from './ladderText';

/** digest 字符预算（≈3000 tokens） */
const DIGEST_BUDGET = 6000;

export interface BuildContextInput {
  project: LadderProject;
  sim: SimState;
  /** 当前选中梯级（来自 projectStore.selectedRungId） */
  focusRungId: string | null;
  intent: AIIntent;
}

export interface BuiltContext {
  payload: AIContextPayload;
  ref: AIContextRef;
  digestText: string;
}

function variableLine(project: LadderProject, address: string, values: Record<string, boolean | number>): string {
  const variable = project.variables.find((item) => item.address === address);
  if (!variable) return `${address} 未声明`;
  const value = values[address] ?? variable.value;
  const printed = variable.type === 'BOOL' ? (value ? '1' : '0') : `${value}ms`;
  return `${variable.address} ${variable.name} ${variable.type}=${printed}`;
}

/** 按优先级裁剪梯级：保留首尾各 5 条 + 聚焦行 ±2 条 */
function pickRungs(project: LadderProject, focusRungId: string | null): { lines: string[]; trimmed: number } {
  const all = project.rungs.map((rung, index) => describeRungLine(rung, index));
  const kept = new Set<number>();
  const focusIndex = project.rungs.findIndex((rung) => rung.id === focusRungId);
  for (let i = 0; i < Math.min(5, all.length); i += 1) kept.add(i);
  for (let i = Math.max(0, all.length - 5); i < all.length; i += 1) kept.add(i);
  if (focusIndex >= 0) {
    for (let i = Math.max(0, focusIndex - 2); i <= Math.min(all.length - 1, focusIndex + 2); i += 1) kept.add(i);
  }
  const indices = Array.from(kept).sort((a, b) => a - b);
  const lines: string[] = [];
  let previous = -1;
  indices.forEach((index) => {
    if (previous >= 0 && index > previous + 1) lines.push(`… 省略 ${index - previous - 1} 条梯级 …`);
    lines.push(all[index]);
    previous = index;
  });
  return { lines, trimmed: all.length - indices.length };
}

export function buildContext({ project, sim, focusRungId, intent }: BuildContextInput): BuiltContext {
  const values = sim.values;
  const rungLines = project.rungs.map((rung, index) => describeRungLine(rung, index));
  const variableLines = project.variables.map((variable) => variableLine(project, variable.address, values));

  const header = [
    `项目：${project.name}（${project.meta.templateId ?? project.id}）`,
    `规模：${project.rungs.length} 个梯级 / ${project.variables.length} 个变量`,
    `意图：${intent}`,
  ];

  const focusRung = project.rungs.find((rung) => rung.id === focusRungId);
  const focusLine = focusRung
    ? `聚焦梯级：R${project.rungs.findIndex((rung) => rung.id === focusRung.id) + 1} [${focusRung.comment}]`
    : '聚焦梯级：无';

  const simLine =
    sim.status === 'idle'
      ? '仿真：待机（尚未开始扫描）'
      : `仿真：${sim.status}，第 ${sim.scanCount} 次扫描，周期 ${sim.cycleMs}ms，最近扫描耗时 ${sim.lastScanDurationMs.toFixed(2)}ms`;

  const timerLines = sim.timers
    .slice(0, 8)
    .map((timer) => `${timer.address} 剩余 ${timer.remainMs}ms / 预设 ${timer.presetMs}ms${timer.done ? '（已到达）' : ''}`);

  let digest = [
    ...header,
    '',
    `梯级（${project.rungs.length}）：`,
    ...rungLines,
    '',
    `变量（${project.variables.length}）：`,
    ...variableLines,
    ...(timerLines.length > 0 ? ['', '定时器：', ...timerLines] : []),
    '',
    focusLine,
    simLine,
  ].join('\n');

  let trimmedRungCount = 0;
  let trimmedVariableCount = 0;

  if (digest.length > DIGEST_BUDGET) {
    const picked = pickRungs(project, focusRungId);
    trimmedRungCount = picked.trimmed;
    const monitored = project.variables.filter((variable) => variable.monitored);
    const variableSubset = (monitored.length > 0 ? monitored : project.variables).map((variable) =>
      variableLine(project, variable.address, values),
    );
    trimmedVariableCount = project.variables.length - variableSubset.length;
    digest = [
      ...header,
      `（上下文已裁剪：${trimmedRungCount} 条梯级 / ${trimmedVariableCount} 个变量未发送）`,
      '',
      `梯级（保留 ${project.rungs.length - trimmedRungCount} 条）：`,
      ...picked.lines,
      '',
      `变量（保留 ${variableSubset.length} 个）：`,
      ...variableSubset,
      '',
      focusLine,
      simLine,
    ].join('\n');
  }

  const payload: AIContextPayload = {
    projectDigest: digest,
    projectJson: {
      id: project.id,
      name: project.name,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      meta: project.meta,
      variables: project.variables,
      rungs: project.rungs,
    },
    simSnapshot:
      sim.status === 'idle'
        ? undefined
        : {
            status: sim.status,
            scanCount: sim.scanCount,
            cycleMs: sim.cycleMs,
            values: sim.values,
            activeRungId: sim.activeRungId,
            timers: sim.timers.map((timer) => ({
              address: timer.address,
              remainMs: timer.remainMs,
              presetMs: timer.presetMs,
              done: timer.done,
            })),
          },
    focus: { rungId: focusRungId },
    trimmed:
      trimmedRungCount > 0 || trimmedVariableCount > 0
        ? { rungCount: trimmedRungCount, variableCount: trimmedVariableCount }
        : undefined,
  };

  const ref: AIContextRef = {
    rungCount: project.rungs.length,
    variableCount: project.variables.length,
    simStatus: sim.status,
    focusRungId: focusRungId,
    trimmedRungCount: trimmedRungCount > 0 ? trimmedRungCount : undefined,
  };

  return { payload, ref, digestText: digest };
}
