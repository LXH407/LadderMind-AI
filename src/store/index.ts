import { aiStore } from './aiStore';
import { initPersistence, loadPersistedProject, saveProjectNow } from './persistence';
import { projectStore } from './projectStore';
import { remoteStore } from './remoteStore';
import { simStore } from './simStore';
import { uiStore } from './uiStore';
import { initSimRuntime, toast } from './actions';
import { getCompileResult, setEngineNoticeHandler } from '../engine';
import { nowIso } from '../utils/time';

/**
 * 应用启动引导：
 * 1. 有本地保存的项目则恢复
 * 2. 否则使用默认示例场景「电机正反转互锁」
 * 3. 仿真复位到 idle，并接入模拟 PLC 适配器
 * 4. 启动防抖落盘订阅
 */
export function bootstrapStore(): void {
  const persisted = loadPersistedProject();
  if (persisted) {
    projectStore.dispatch({ type: 'project/load', project: persisted, source: 'local' });
    simStore.dispatch({ type: 'sim/init', project: persisted });
    aiStore.dispatch({ type: 'ai/bootstrap', project: persisted });
    projectStore.dispatch({ type: 'project/markSaved', at: nowIso() });
  } else {
    const { project } = projectStore.getState();
    simStore.dispatch({ type: 'sim/init', project });
    aiStore.dispatch({ type: 'ai/bootstrap', project });
    // 首次进入且本地为空：立即落盘一次，顶栏显示「已保存」时间
    if (saveProjectNow(project)) {
      projectStore.dispatch({ type: 'project/markSaved', at: nowIso() });
    }
  }
  initPersistence();
  // 执行引擎：启动时编译一次并缓存；项目变更后按 300ms 防抖预热（与规则检查同一档位），
  // 扫描期只取缓存，不会每次扫描都编译。
  getCompileResult(projectStore.getState().project);
  let prewarmTimer: number | undefined;
  projectStore.subscribe(() => {
    window.clearTimeout(prewarmTimer);
    prewarmTimer = window.setTimeout(() => {
      getCompileResult(projectStore.getState().project);
    }, 300);
  });
  // 编译失败 / VM 异常时由引擎回调一次，转成轻提示；仿真本身已回退旧引擎，不中断
  setEngineNoticeHandler((notice) => {
    toast(notice.kind === 'vm-error' ? 'danger' : 'warning', notice.message);
  });
  void initSimRuntime();
}

export { aiStore, projectStore, remoteStore, simStore, uiStore };
export { projectReducer, initialProjectState } from './projectStore';
export type { ProjectState, ProjectAction, ProjectSource } from './projectStore';
export { initialSimState } from './simStore';
export type { SimSlice, SimAction } from './simStore';
export type { UIState, UIAction, MobileTab, MobileMode, ThemeMode, ToastItem, ToastTone } from './uiStore';
export type { AIState, AIAction } from './aiStore';
export type { RemoteState, RemoteAction } from './remoteStore';
export { useStoreSelector, shallowEqual } from './hooks';
export {
  isForceable,
  selectInputs,
  selectOutputs,
  selectRungCount,
  selectVariableNames,
  selectVariableRows,
} from './selectors';
export {
  addElement,
  addRung,
  applyProject,
  controlSim,
  deleteRung,
  exportCurrentProject,
  importProjectFile,
  initSimRuntime,
  loadTemplate,
  moveRung,
  setForce,
  setMobileMode,
  setMobileTab,
  setPlcMode,
  setSimSpeed,
  switchEngineMode,
  toast,
  toggleInput,
  toggleTheme,
} from './actions';
