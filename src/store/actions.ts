import type {
  CommandSource,
  LadderProject,
  RemoteCommand,
  RemoteCommandType,
  SimSpeed,
  VariableOrigin,
} from '../types';
import type { ElementKind } from '../types';
import { activateAdapter, setMockPorts } from '../adapters';
import { getTemplate } from '../templates';
import { buildExportName } from '../utils/format';
import { downloadJson } from '../utils/download';
import { createId } from '../utils/id';
import { nowIso } from '../utils/time';
import { validateProject } from '../utils/validate';
import { aiStore } from './aiStore';
import { mockPlcPorts } from './mockPorts';
import { projectStore, type ProjectSource } from './projectStore';
import { remoteStore } from './remoteStore';
import { simStore } from './simStore';
import { uiStore, type ToastTone } from './uiStore';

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
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed: unknown = JSON.parse(String(reader.result ?? ''));
      const result = validateProject(parsed);
      if (!result.ok || !result.project) {
        toast('danger', `导入失败：${result.error ?? '文件格式不正确'}`);
        return;
      }
      applyProject(result.project, 'import');
      toast('success', `已导入项目：${result.project.name}`);
    } catch {
      toast('danger', '导入失败：文件不是合法的 JSON');
    }
  };
  reader.onerror = () => {
    toast('danger', '导入失败：文件读取错误');
  };
  reader.readAsText(file);
}

export function exportCurrentProject(): void {
  const { project } = projectStore.getState();
  try {
    downloadJson(buildExportName(project.name, project.meta.templateId), project);
    toast('success', '已导出当前项目 JSON');
  } catch {
    toast('danger', '导出失败：当前浏览器不支持文件下载');
  }
}

export function toggleTheme(): void {
  uiStore.dispatch({ type: 'ui/toggleTheme' });
}

export function setMobileMode(mode: 'remote' | 'local'): void {
  uiStore.dispatch({ type: 'ui/setMobileMode', mode });
}

export function setMobileTab(tab: 'ladder' | 'sim' | 'copilot' | 'variables' | 'remote'): void {
  uiStore.dispatch({ type: 'ui/setMobileTab', tab });
}

/**
 * 启动时接入默认适配器（模拟 PLC）：
 * 注册 I/O 端点 → 连接 → 把自描述状态写入 simStore 供顶栏展示。
 */
export async function initSimRuntime(): Promise<void> {
  setMockPorts(mockPlcPorts);
  try {
    const { adapter } = await activateAdapter('mock');
    const status = adapter.getStatus();
    simStore.dispatch({
      type: 'sim/setAdapter',
      label: status.modeLabel,
      status: status.status,
      plcMode: 'mock',
    });
    adapter.onStateChange((next) => {
      simStore.dispatch({
        type: 'sim/setAdapter',
        label: next.modeLabel,
        status: next.status,
        plcMode: next.id === 'mock' ? 'mock' : 'gateway',
      });
    });
  } catch {
    simStore.dispatch({ type: 'sim/setAdapter', label: '模拟 PLC', status: 'error', plcMode: 'mock' });
  }
}

export function setPlcMode(mode: 'mock' | 'gateway'): void {
  uiStore.dispatch({ type: 'ui/setPlcMode', plcMode: mode });
  if (mode === 'mock') {
    void initSimRuntime();
    toast('info', '已切换到模拟 PLC');
    return;
  }
  void activateAdapter('modbus-gateway').then((result) => {
    simStore.dispatch({
      type: 'sim/setAdapter',
      label: result.adapter.getStatus().modeLabel,
      status: result.adapter.getStatus().status,
      plcMode: 'mock',
    });
    uiStore.dispatch({ type: 'ui/setPlcMode', plcMode: 'mock' });
    const reason = result.fallback?.reason ?? '真实 PLC 网关未连接';
    toast('warning', `真实 PLC 网关连接失败：${reason}。已回退到模拟 PLC，演示不受影响。`);
  });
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
  projectStore.dispatch({ type: 'rung/add' });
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
