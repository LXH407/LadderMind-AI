/**
 * 控制桥：远程指令 → 现有 store action 的适配层。
 *
 * 约束：本阶段不改引擎与 store 实现，所有动作都通过 projectStore / simStore / aiStore
 * 已暴露的 action 与 selectors 完成；缺失的动作在此集中标注 TODO。
 */
import type {
  LadderProject,
  RemoteAck,
  RemoteCommandPayloadMap,
  RemoteProjectSummary,
  RemoteRunPayload,
  RemoteScanPayload,
  RemoteStateDigest,
  RemoteVarItem,
  RemoteWireCommand,
  RemoteWireCommandType,
  SimState,
} from '../types';
import { remoteStore } from '../store/remoteStore';
import { projectStore } from '../store/projectStore';
import { simStore } from '../store/simStore';
import { aiStore } from '../store/aiStore';
import { uiStore } from '../store/uiStore';
import { recordEmergencyStop, releaseEmergencyStop } from '../store/logStore';
import { normalizeAddress } from '../utils/address';
import { appendLog } from '../store/logStore';
import { buildTemplateProject, listTemplates } from '../templates';
import { selectVariableRows } from '../store/selectors';
import { nowIso } from '../utils/time';

/** 指令优先级（design §10.6） */
export const COMMAND_PRIORITY: Record<RemoteWireCommandType, number> = {
  START: 20,
  PAUSE: 20,
  STEP: 20,
  RESET: 50,
  ESTOP: 100,
  FORCE_INPUT: 10,
  RELEASE_FORCE: 10,
  SET_SCENE: 10,
};

/** 指令中文标签 */
export const COMMAND_LABELS: Record<RemoteWireCommandType, string> = {
  START: '启动',
  PAUSE: '暂停',
  STEP: '单步',
  RESET: '复位',
  ESTOP: '急停',
  FORCE_INPUT: '强制输入',
  RELEASE_FORCE: '解除强制',
  SET_SCENE: '切换场景',
};

/** 场景 → 模板 id */
export const SCENE_TEMPLATE: Record<'motor' | 'conveyor' | 'trafficLight', string> = {
  motor: 'motor-forward-reverse',
  conveyor: 'conveyor-delay-stop',
  trafficLight: 'traffic-light',
};

/**
 * 项目摘要（project topic payload）。
 * TODO（阶段 2）：梯级注释仍由 project.rungs[].comment 提供，若结构变更需同步。
 */
export function buildProjectSummary(project: LadderProject): RemoteProjectSummary {
  const templateId = project.meta.templateId ?? '';
  const scene: RemoteProjectSummary['scene'] =
    templateId === 'traffic-light'
      ? 'trafficLight'
      : templateId === 'conveyor-delay-stop'
        ? 'conveyor'
        : templateId === 'motor-forward-reverse'
          ? 'motor'
          : 'generic';
  const maxRungs = 30;
  return {
    projectId: project.id,
    name: project.name,
    scene,
    updatedAt: project.updatedAt,
    rungCount: project.rungs.length,
    variableCount: project.variables.length,
    rungs: project.rungs.slice(0, maxRungs).map((rung, index) => ({
      index,
      comment: rung.comment ?? '',
    })),
    truncated: project.rungs.length > maxRungs,
  };
}

/** 变量快照（vars topic payload） */
export function buildVars(project: LadderProject, sim: SimState): RemoteVarItem[] {
  return selectVariableRows(project, sim).map((row) => ({
    address: row.variable.address,
    name: row.variable.name,
    area: row.variable.area,
    dataType: row.variable.type,
    value: row.value,
    origin: row.origin,
    forced: row.forced,
    remoteWritable: row.variable.area === 'X' && row.remoteState !== 'blocked',
  }));
}

/** 运行状态快照（run topic payload） */
export function buildRunPayload(project: LadderProject, sim: SimState): RemoteRunPayload {
  const activeRungIndexes: number[] = [];
  project.rungs.forEach((rung, index) => {
    if (sim.rungStates[rung.id]) activeRungIndexes.push(index);
  });
  const currentRungIndex = sim.activeRungId
    ? project.rungs.findIndex((rung) => rung.id === sim.activeRungId)
    : null;
  return {
    status: sim.status,
    estopLatched: sim.status === 'estopped' || remoteStore.getState().estop.latched,
    speed: sim.speed,
    scanCount: sim.scanCount,
    activeRungIndexes,
    currentRungIndex: currentRungIndex === -1 ? null : currentRungIndex,
    plant: {
      motorDirection: sim.plant.motorDirection,
      trafficLight: sim.plant.trafficLight,
    },
    lastEstopId: remoteStore.getState().estop.recordId ?? undefined,
    lastEstopSource: remoteStore.getState().estop.source ?? undefined,
  };
}

/** 扫描计数快照（scan topic payload，1Hz） */
export function buildScanPayload(sim: SimState): RemoteScanPayload {
  return {
    scanCount: sim.scanCount,
    lastScanDurationMs: sim.lastScanDurationMs,
    ts: nowIso(),
  };
}

/** 当前得电输出与导电梯级（急停快照） */
export function buildEstopSnapshot(project: LadderProject, sim: SimState): {
  activeOutputs: string[];
  activeRungIds: string[];
} {
  const activeOutputs = project.variables
    .filter((variable) => variable.area === 'Y' && Boolean(sim.values[variable.address]))
    .map((variable) => variable.address);
  const activeRungIds = project.rungs.filter((rung) => sim.rungStates[rung.id]).map((rung) => rung.id);
  return { activeOutputs, activeRungIds };
}

function stateDigest(): RemoteStateDigest {
  const sim = simStore.getState();
  return { status: sim.status, scanCount: sim.scanCount };
}

/** 场景切换：等价于「应用模板项目」（不走 applyProject，避免重置远程会话） */
export function applyScene(scene: 'motor' | 'conveyor' | 'trafficLight', actorDetail: string): void {
  const templateId = SCENE_TEMPLATE[scene];
  const exists = listTemplates().some((template) => template.id === templateId);
  if (!exists) return;
  const project = buildTemplateProject(templateId);
  projectStore.dispatch({ type: 'project/load', project, source: 'template' });
  simStore.dispatch({ type: 'sim/init', project });
  aiStore.dispatch({ type: 'ai/bootstrap', project });
  appendLog('system', 'SCENE_SWITCH', actorDetail);
}

/** 触发急停（本地 / 远程共用）：写双记录 + 锁存 + 广播 */
export function triggerEmergencyStop(input: {
  source: 'local' | 'remote';
  reason: string;
  commandId?: string;
  pairingCode?: string;
  deviceLabel?: string;
}): void {
  const project = projectStore.getState().project;
  const sim = simStore.getState();
  if (!remoteStore.getState().estop.latched) {
    const { activeOutputs, activeRungIds } = buildEstopSnapshot(project, sim);
    const record = recordEmergencyStop({
      source: input.source,
      reason: input.reason,
      commandId: input.commandId,
      pairingCode: input.pairingCode,
      deviceLabel: input.deviceLabel,
      scanCount: sim.scanCount,
      activeOutputs,
      activeRungIds,
    });
    remoteStore.dispatch({
      type: 'remote/setEstop',
      latched: true,
      recordId: record.id,
      source: input.source,
      at: record.at,
      reason: input.reason,
    });
  }
  simStore.dispatch({ type: 'sim/estop' });
}

/** 解除急停（电脑端横幅 / 手机端复位触发）：只清锁存，复位走独立入口 */
export function releaseEmergencyStopLatch(releasedBy: 'local' | 'remote'): void {
  const { estop } = remoteStore.getState();
  const project = projectStore.getState().project;
  simStore.dispatch({ type: 'sim/releaseEstop', project });
  if (estop.latched) {
    if (estop.recordId) releaseEmergencyStop(estop.recordId, releasedBy);
    remoteStore.dispatch({ type: 'remote/setEstop', latched: false });
  }
}

export interface ExecuteContext {
  source: 'local' | 'remote';
  pairingCode?: string;
  deviceLabel?: string;
}

/** 执行一条线上指令，返回回执 */
export function executeCommand<T extends RemoteWireCommandType>(
  command: RemoteWireCommand<T>,
  context: ExecuteContext,
): RemoteAck {
  const project = projectStore.getState().project;
  const sim = simStore.getState();
  const ackAt = nowIso();
  const base = { commandId: command.id, ackedAt: ackAt, stateDigest: stateDigest() };
  const reject = (message: string): RemoteAck => {
    appendLog(context.source === 'remote' ? 'remote' : 'local', command.type, message, {
      commandId: command.id,
      deviceLabel: context.deviceLabel,
      result: 'rejected',
      resultDetail: message,
    });
    return { ...base, result: 'rejected', message };
  };

  switch (command.type) {
    case 'ESTOP': {
      const payload = command.payload as RemoteCommandPayloadMap['ESTOP'];
      triggerEmergencyStop({
        source: context.source,
        reason: payload.reason || (context.source === 'remote' ? '手机远程触发急停' : '本地触发急停'),
        commandId: command.id,
        pairingCode: context.pairingCode,
        deviceLabel: context.deviceLabel,
      });
      return { ...base, result: 'ok', message: '已急停并锁存', stateDigest: stateDigest() };
    }
    case 'START': {
      if (sim.status === 'estopped') return reject('已急停锁存，请先解除急停');
      simStore.dispatch({ type: 'sim/run' });
      appendLog(context.source === 'remote' ? 'remote' : 'local', 'START', '启动仿真', {
        commandId: command.id,
        deviceLabel: context.deviceLabel,
      });
      return { ...base, result: 'ok', stateDigest: stateDigest() };
    }
    case 'PAUSE': {
      if (sim.status === 'estopped') return reject('急停状态下忽略暂停');
      simStore.dispatch({ type: 'sim/pause' });
      appendLog(context.source === 'remote' ? 'remote' : 'local', 'PAUSE', '暂停仿真', {
        commandId: command.id,
        deviceLabel: context.deviceLabel,
      });
      return { ...base, result: 'ok', stateDigest: stateDigest() };
    }
    case 'STEP': {
      if (sim.status === 'estopped') return reject('急停状态下不可单步');
      if (sim.status === 'running') return reject('请先暂停再单步');
      simStore.dispatch({ type: 'sim/step', project });
      appendLog(context.source === 'remote' ? 'remote' : 'local', 'STEP', '单步扫描一次', {
        commandId: command.id,
        deviceLabel: context.deviceLabel,
      });
      return { ...base, result: 'ok', stateDigest: stateDigest() };
    }
    case 'RESET': {
      // 复位不解除急停锁存（design §10.6）；急停态下的复位请求被拒绝，需显式解除
      if (sim.status === 'estopped') return reject('急停锁存中，请先解除急停');
      simStore.dispatch({ type: 'sim/reset', project });
      appendLog(context.source === 'remote' ? 'remote' : 'local', 'RESET', '复位仿真与输出', {
        commandId: command.id,
        deviceLabel: context.deviceLabel,
      });
      return { ...base, result: 'ok', stateDigest: stateDigest() };
    }
    case 'FORCE_INPUT': {
      const payload = command.payload as RemoteCommandPayloadMap['FORCE_INPUT'];
      const check = normalizeAddress(String(payload.address ?? ''));
      const address = check.normalized;
      const variable = project.variables.find((item) => item.address === address);
      if (!check.ok || !address.startsWith('X') || !variable) {
        return reject(
          `地址非法：仅支持工程中已定义的输入（X 或 I 写法，收到 ${String(payload.address ?? '空')}）`,
        );
      }
      if (variable.remoteState === 'blocked') return reject(`${address} 禁止远程写入`);
      const current = Boolean(sim.values[address]);
      const next = Boolean(payload.value);
      // 显式写值：origin 标记为手机远程，变量表来源列据此显示「手机远程」
      simStore.dispatch({ type: 'sim/setInput', address, value: next, origin: 'mobile-remote' });
      appendLog(context.source === 'remote' ? 'remote' : 'local', 'FORCE_INPUT', `强制 ${address} = ${next ? 'ON' : 'OFF'}`, {
        commandId: command.id,
        deviceLabel: context.deviceLabel,
        before: current ? 'ON' : 'OFF',
        after: next ? 'ON' : 'OFF',
      });
      return { ...base, result: 'ok', stateDigest: stateDigest() };
    }
    case 'RELEASE_FORCE': {
      const payload = command.payload as RemoteCommandPayloadMap['RELEASE_FORCE'];
      const check = normalizeAddress(String(payload.address ?? ''));
      const address = check.normalized;
      if (!check.ok || !/^[XM]/.test(address)) return reject(`地址非法：${String(payload.address ?? '空')}`);
      simStore.dispatch({ type: 'sim/force', address, value: null });
      appendLog(context.source === 'remote' ? 'remote' : 'local', 'RELEASE_FORCE', `解除 ${address} 强制`, {
        commandId: command.id,
        deviceLabel: context.deviceLabel,
      });
      return { ...base, result: 'ok', stateDigest: stateDigest() };
    }
    case 'SET_SCENE': {
      const payload = command.payload as RemoteCommandPayloadMap['SET_SCENE'];
      const scene = payload.scene;
      if (!scene || !(scene in SCENE_TEMPLATE)) return reject('未知场景');
      applyScene(scene, `远程切换示例场景：${scene}`);
      return { ...base, result: 'ok', stateDigest: stateDigest() };
    }
    default:
      return reject('不支持的指令');
  }
}

/** 真实 PLC 模式判断（远程控制需电脑端二次确认） */
export function isRealPlcMode(): boolean {
  return uiStore.getState().plcMode === 'gateway';
}

/** 当前适配器是否真实连接（未连接时只做提示，不阻塞模拟） */
export function isRealPlcConnected(): boolean {
  return simStore.getState().adapterStatus === 'connected' && simStore.getState().plcMode !== 'mock';
}
