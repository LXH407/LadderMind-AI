import type {
  CommandSource,
  LadderProject,
  RemoteCommand,
  RemoteCommandType,
  SimSpeed,
  VariableOrigin,
} from '../types';
import type { ElementKind } from '../types';
import { getTemplate } from '../templates';
import { exportProjectJson, readProjectFile } from '../project';
import { LIMITS } from '../constants/limits';
import { type AddressConvention } from '../utils/address';
import { createId } from '../utils/id';
import { nowIso } from '../utils/time';
import { aiStore } from './aiStore';
import { initAdapterStore, requestAdapterMode } from './adapterStore';
import { projectStore, type ProjectSource } from './projectStore';
import { remoteStore } from './remoteStore';
import { simStore } from './simStore';
import { persistAddressConvention, persistEngineMode, uiStore, type ToastTone } from './uiStore';
import type { EngineMode } from '../engine/engineMode';

/** 轻提示：自动 2.6s 消失，最多堆叠 3 条 */
export function toast(tone: ToastTone, message: string): void {
  const item = { id: createId('toast'), tone, message };
  uiStore.dispatch({ type: 'ui/pushToast', toast: item });
  window.setTimeout(() => {
    uiStore.dispatch({ type: 'ui/dismissToast', id: item.id });
  }, 2600);
}

/**
 * 一次性替换项目并同步四区：
 * 项目（梯级 + 变量）→ 仿真复位 → Copilot 上下文 → 远程日志复位。
 */
export function applyProject(project: LadderProject, source: ProjectSource): void {
  projectStore.dispatch({ type: 'project/load', project, source });
  simStore.dispatch({ type: 'sim/init', project });
  aiStore.dispatch({ type: 'ai/bootstrap', project });
  remoteStore.dispatch({ type: 'remote/reset' });
}

export function loadTemplate(templateId: string): void {
  const template = getTemplate(templateId);
  if (!template) {
    toast('danger', '未找到该示例场景');
    return;
  }
  applyProject(template.build(), 'template');
  toast('success', `已切换示例场景：${template.name}`);
}

export function importProjectFile(file: File): void {
  void readProjectFile(file).then((result) => {
    if (!result.ok) {
      toast('danger', `导入失败：${result.error}`);
      return;
    }
    applyProject(result.project, 'import');
    const migrated = result.migratedFrom !== undefined ? `（已从 v${result.migratedFrom} 迁移）` : '';
    toast('success', `已导入项目：${result.project.name}${migrated}`);
  });
}

export function exportCurrentProject(): void {
  const { project } = projectStore.getState();
  try {
    const { filename } = exportProjectJson(project);
    toast('success', `已导出项目 JSON：${filename}`);
  } catch {
    toast('danger', '导出失败：当前浏览器不支持文件下载');
  }
}

export function toggleTheme(): void {
  uiStore.dispatch({ type: 'ui/toggleTheme' });
}

/** 切换地址显示约定（I/Q/M ↔ X/Y/M），只改展示，不改项目数据 */
/**
 * 切换执行引擎（实验开关）：落盘 → 更新运行时 → 提示复位。
 * 切回旧引擎只影响后续扫描，已跑出的仿真值保留，因此提示"建议复位仿真"。
 */
export function switchEngineMode(mode: EngineMode): void {
  persistEngineMode(mode);
  uiStore.dispatch({ type: 'ui/setEngineMode', mode });
  toast('warning', '已切换执行引擎，建议复位仿真');
}

export function setAddressConvention(convention: AddressConvention): void {
  persistAddressConvention(convention);
  uiStore.dispatch({ type: 'ui/setAddressConvention', convention });
  toast('info', convention === 'iec' ? '地址显示已切换为 I/Q/M（IEC 习惯）' : '地址显示已切换为 X/Y（传统写法）');
}

export function setMobileMode(mode: 'remote' | 'local'): void {
  uiStore.dispatch({ type: 'ui/setMobileMode', mode });
}

export function setMobileTab(tab: 'ladder' | 'sim' | 'copilot' | 'variables' | 'remote'): void {
  uiStore.dispatch({ type: 'ui/setMobileTab', tab });
}

/**
 * 启动时接入默认适配器（模拟 PLC）。
 * 阶段 5 起实现迁移到 `adapterStore`（配置持久化 / 回退记录 / 设置页共用一份状态），
 * 本入口保留原名，避免阶段 2–4 的调用方改动。
 */
export function initSimRuntime(): void {
  initAdapterStore();
}

/** 顶栏 PLC 模式切换（阶段 2 兼容入口，内部走 adapterStore 的二次确认流程） */
export function setPlcMode(mode: 'mock' | 'gateway'): void {
  requestAdapterMode(mode === 'gateway' ? 'modbus-gateway' : 'mock');
}

/** 本地 / 远程共用的输入点切换入口（仅 X 区） */
export function toggleInput(address: string, origin: VariableOrigin): void {
  if (!/^X\d{1,3}$/i.test(address)) return;
  simStore.dispatch({ type: 'sim/toggleInput', address: address.toUpperCase(), origin });
  if (origin === 'mobile-remote') {
    remoteStore.dispatch({
      type: 'remote/logCommand',
      command: {
        id: createId('cmd'),
        type: 'force-input',
        source: 'mobile-remote',
        status: 'sent',
        payload: { address },
        issuedAt: nowIso(),
      },
    });
  }
}

/** 强制 / 解除强制（仅 X、M；Y 由扫描写入不可强制） */
export function setForce(address: string, value: boolean | null): void {
  const normalized = address.toUpperCase();
  if (!/^[XM]\d{1,3}$/.test(normalized)) {
    toast('warning', 'Y 区输出由扫描周期写入，不可强制');
    return;
  }
  simStore.dispatch({ type: 'sim/force', address: normalized, value });
}

export function setSimSpeed(speed: SimSpeed): void {
  simStore.dispatch({ type: 'sim/setSpeed', speed });
}

/** 结构编辑 / 梯级操作统一入口（供编辑器与快捷键复用） */
export function addRung(): void {
  if (projectStore.getState().project.rungs.length >= LIMITS.maxRungs) {
    toast('warning', `梯级数已达上限 ${LIMITS.maxRungs}`);
    return;
  }
  projectStore.dispatch({ type: 'rung/add' });
}

/** 在指定梯级之前 / 之后插入空梯级 */
export function insertRung(afterRungId: string | null, position: 'before' | 'after' = 'after'): void {
  const { project } = projectStore.getState();
  if (project.rungs.length >= LIMITS.maxRungs) {
    toast('warning', `梯级数已达上限 ${LIMITS.maxRungs}`);
    return;
  }
  const index = afterRungId ? project.rungs.findIndex((rung) => rung.id === afterRungId) : project.rungs.length - 1;
  const base = index < 0 ? project.rungs.length : index + (position === 'after' ? 1 : 0);
  projectStore.dispatch({ type: 'rung/insert', index: base });
  toast('success', '已插入空梯级');
}

/** 复制梯级（含元件地址与并联结构），插入到原梯级之后 */
export function duplicateRung(rungId: string): void {
  if (projectStore.getState().project.rungs.length >= LIMITS.maxRungs) {
    toast('warning', `梯级数已达上限 ${LIMITS.maxRungs}`);
    return;
  }
  projectStore.dispatch({ type: 'rung/duplicate', rungId });
  toast('success', '已复制梯级');
}

/** 批量清空全部梯级（保留一个空梯级，变量表不变） */
export function clearRungs(): void {
  projectStore.dispatch({ type: 'rung/clearAll' });
  toast('warning', '已清空全部梯级（变量表保留）');
}

export function deleteRung(rungId: string): void {
  const count = projectStore.getState().project.rungs.length;
  if (count <= 1) {
    toast('warning', '至少保留 1 个梯级');
    return;
  }
  projectStore.dispatch({ type: 'rung/delete', rungId });
}

export function moveRung(rungId: string, direction: -1 | 1): void {
  projectStore.dispatch({ type: 'rung/move', rungId, direction });
}

export function addElement(rungId: string, kind: ElementKind): void {
  projectStore.dispatch({ type: 'element/add', rungId, kind });
}

/** 把当前触点并入上一元件所在的并联支路（支路内串联） */
export function joinElementBranch(rungId: string, elementId: string): void {
  projectStore.dispatch({ type: 'element/joinBranch', rungId, elementId });
}

/**
 * 本地与远程共用同一套控制入口：远程按钮与本地按钮走完全相同的 action。
 */
export function controlSim(type: RemoteCommandType, source: CommandSource = 'local'): void {
  const command: RemoteCommand = {
    id: createId('cmd'),
    type,
    source,
    status: 'sent',
    issuedAt: nowIso(),
  };
  const { project } = projectStore.getState();
  const { status } = simStore.getState();

  switch (type) {
    case 'run':
      if (status === 'estopped') {
        toast('danger', '已急停锁存，请先复位再运行');
        break;
      }
      simStore.dispatch({ type: 'sim/run' });
      break;
    case 'pause':
      simStore.dispatch({ type: 'sim/pause' });
      break;
    case 'step':
      if (status === 'estopped') break;
      simStore.dispatch({ type: 'sim/step', project });
      break;
    case 'estop':
      simStore.dispatch({ type: 'sim/estop' });
      toast('danger', '已触发急停：输出全部断开，定时器冻结');
      break;
    case 'reset':
      simStore.dispatch({ type: 'sim/reset', project });
      break;
    default:
      break;
  }

  remoteStore.dispatch({ type: 'remote/logCommand', command });
}
