import { createStore } from './createStore';
import type { ElementKind, LadderElement, LadderProject, Rung, Variable } from '../types';
import { buildTemplateProject } from '../templates';
import { DEFAULT_ELEMENT_ADDRESS } from '../constants/addresses';
import { LIMITS } from '../constants/limits';
import { parseArea } from '../utils/address';
import { createId } from '../utils/id';
import { nowIso } from '../utils/time';

export type ProjectSource = 'template' | 'import' | 'local';

export interface ProjectState {
  project: LadderProject;
  selectedRungId: string | null;
  /** 是否存在未落盘的修改 */
  dirty: boolean;
  lastSavedAt: string | null;
  source: ProjectSource;
}

export type ProjectAction =
  | { type: 'project/load'; project: LadderProject; source: ProjectSource }
  | { type: 'project/selectRung'; rungId: string | null }
  | { type: 'project/markSaved'; at: string }
  | { type: 'project/rename'; name: string }
  | { type: 'variable/toggleMonitor'; variableId: string }
  | { type: 'rung/add' }
  | { type: 'rung/delete'; rungId: string }
  | { type: 'rung/move'; rungId: string; direction: -1 | 1 }
  | { type: 'rung/update'; rungId: string; patch: { comment?: string; disabled?: boolean } }
  | { type: 'element/add'; rungId: string; kind: ElementKind }
  | { type: 'element/update'; rungId: string; elementId: string; patch: Partial<LadderElement> }
  | { type: 'element/delete'; rungId: string; elementId: string }
  | { type: 'element/move'; rungId: string; elementId: string; direction: -1 | 1 }
  | { type: 'element/toggleParallel'; rungId: string; elementId: string };

const defaultProject = buildTemplateProject();

export const initialProjectState: ProjectState = {
  project: defaultProject,
  selectedRungId: defaultProject.rungs[0]?.id ?? null,
  dirty: false,
  lastSavedAt: null,
  source: 'template',
};

/** 重排 order，保证 1..n 连续 */
function normalizeRungs(rungs: Rung[]): Rung[] {
  return rungs.map((rung, index) => (rung.order === index + 1 ? rung : { ...rung, order: index + 1 }));
}

/** 并联组只剩 1 条支路时自动解散（组内必须 ≥2 条） */
function normalizeParallelGroups(elements: LadderElement[]): LadderElement[] {
  const counts = new Map<string, number>();
  elements.forEach((element) => {
    if (!element.parallelGroup) return;
    counts.set(element.parallelGroup, (counts.get(element.parallelGroup) ?? 0) + 1);
  });
  return elements.map((element) => {
    if (!element.parallelGroup) return element;
    if ((counts.get(element.parallelGroup) ?? 0) > 1) return element;
    return { ...element, parallelGroup: undefined };
  });
}

const DEFAULT_ADDRESS = DEFAULT_ELEMENT_ADDRESS;

/** 地址对应的变量不存在时自动补一条，保证变量表与梯形图始终同源 */
function ensureVariable(project: LadderProject, address: string): LadderProject {
  if (!/^[XYMT]\d{1,3}$/i.test(address)) return project;
  const normalized = address.toUpperCase();
  if (project.variables.some((variable) => variable.address === normalized)) return project;
  if (project.variables.length >= LIMITS.maxVariables) return project;

  const area = parseArea(normalized) ?? 'M';
  const isTimer = area === 'T';
  const variable: Variable = {
    id: `var-${normalized.toLowerCase()}`,
    address: normalized,
    area,
    name: isTimer ? `${normalized} 定时器` : `${normalized}（自动创建）`,
    type: isTimer ? 'TIMER' : 'BOOL',
    value: false,
    origin: 'local',
    monitored: area === 'Y' || area === 'T',
    forced: false,
    remoteState: area === 'X' ? 'writable' : 'readonly',
  };
  return { ...project, variables: [...project.variables, variable] };
}

function updateRung(
  project: LadderProject,
  rungId: string,
  updater: (rung: Rung) => Rung,
): LadderProject {
  return {
    ...project,
    rungs: normalizeRungs(project.rungs.map((rung) => (rung.id === rungId ? updater(rung) : rung))),
  };
}

export function projectReducer(state: ProjectState, action: ProjectAction): ProjectState {
  switch (action.type) {
    case 'project/load':
      return {
        ...state,
        project: action.project,
        selectedRungId: action.project.rungs[0]?.id ?? null,
        dirty: false,
        source: action.source,
      };
    case 'project/selectRung':
      return action.rungId === state.selectedRungId ? state : { ...state, selectedRungId: action.rungId };
    case 'project/markSaved':
      return { ...state, dirty: false, lastSavedAt: action.at };
    case 'project/rename':
      return {
        ...state,
        dirty: true,
        project: { ...state.project, name: action.name, updatedAt: nowIso() },
      };
    case 'variable/toggleMonitor': {
      const variables = state.project.variables.map((variable) =>
        variable.id === action.variableId ? { ...variable, monitored: !variable.monitored } : variable,
      );
      return {
        ...state,
        dirty: true,
        project: { ...state.project, variables, updatedAt: nowIso() },
      };
    }
    case 'rung/add': {
      const { project } = state;
      if (project.rungs.length >= LIMITS.maxRungs) return state;
      const rung: Rung = {
        id: createId('rung'),
        order: project.rungs.length + 1,
        comment: `梯级 ${project.rungs.length + 1}`,
        elements: [],
      };
      return {
        ...state,
        dirty: true,
        selectedRungId: rung.id,
        project: { ...project, rungs: [...project.rungs, rung], updatedAt: nowIso() },
      };
    }
    case 'rung/delete': {
      const { project } = state;
      if (project.rungs.length <= 1) return state;
      const rungs = normalizeRungs(project.rungs.filter((rung) => rung.id !== action.rungId));
      const selectedRungId =
        state.selectedRungId === action.rungId
          ? rungs[Math.min(project.rungs.findIndex((rung) => rung.id === action.rungId), rungs.length - 1)]?.id ?? null
          : state.selectedRungId;
      return { ...state, dirty: true, selectedRungId, project: { ...project, rungs, updatedAt: nowIso() } };
    }
    case 'rung/move': {
      const { project } = state;
      const index = project.rungs.findIndex((rung) => rung.id === action.rungId);
      const target = index + action.direction;
      if (index < 0 || target < 0 || target >= project.rungs.length) return state;
      const rungs = [...project.rungs];
      const [moved] = rungs.splice(index, 1);
      rungs.splice(target, 0, moved);
      return { ...state, dirty: true, project: { ...project, rungs: normalizeRungs(rungs), updatedAt: nowIso() } };
    }
    case 'rung/update': {
      const { project } = state;
      const next = updateRung(project, action.rungId, (rung) => ({ ...rung, ...action.patch }));
      return { ...state, dirty: true, project: { ...next, updatedAt: nowIso() } };
    }
    case 'element/add': {
      const { project } = state;
      const rung = project.rungs.find((item) => item.id === action.rungId);
      if (!rung) return state;
      if (rung.elements.length >= LIMITS.maxElementsPerRung) return state;
      const isInterlock = action.kind === 'INTERLOCK';
      const element: LadderElement = {
        id: createId('el'),
        kind: action.kind,
        address: DEFAULT_ADDRESS[action.kind],
        presetMs: action.kind === 'TON' ? 3000 : undefined,
        interlock: isInterlock ? { targetAddress: 'Y1', note: '互锁标注' } : undefined,
      };
      const next = updateRung(project, action.rungId, (item) => ({ ...item, elements: [...item.elements, element] }));
      return {
        ...state,
        dirty: true,
        project: isInterlock ? { ...next, updatedAt: nowIso() } : { ...ensureVariable(next, element.address), updatedAt: nowIso() },
      };
    }
    case 'element/update': {
      const { project } = state;
      const next = updateRung(project, action.rungId, (rung) => ({
        ...rung,
        elements: rung.elements.map((element) =>
          element.id === action.elementId ? { ...element, ...action.patch } : element,
        ),
      }));
      const address = action.patch.address;
      return {
        ...state,
        dirty: true,
        project: {
          ...(typeof address === 'string' ? ensureVariable(next, address) : next),
          updatedAt: nowIso(),
        },
      };
    }
    case 'element/delete': {
      const { project } = state;
      const next = updateRung(project, action.rungId, (rung) => ({
        ...rung,
        elements: normalizeParallelGroups(rung.elements.filter((element) => element.id !== action.elementId)),
      }));
      return { ...state, dirty: true, project: { ...next, updatedAt: nowIso() } };
    }
    case 'element/move': {
      const { project } = state;
      const next = updateRung(project, action.rungId, (rung) => {
        const index = rung.elements.findIndex((element) => element.id === action.elementId);
        const target = index + action.direction;
        if (index < 0 || target < 0 || target >= rung.elements.length) return rung;
        const elements = [...rung.elements];
        const [moved] = elements.splice(index, 1);
        elements.splice(target, 0, moved);
        return { ...rung, elements: normalizeParallelGroups(elements) };
      });
      return next === project ? state : { ...state, dirty: true, project: { ...next, updatedAt: nowIso() } };
    }
    case 'element/toggleParallel': {
      const { project } = state;
      const next = updateRung(project, action.rungId, (rung) => {
        const index = rung.elements.findIndex((element) => element.id === action.elementId);
        if (index < 0) return rung;
        const elements = rung.elements.map((element) => ({ ...element }));
        const current = elements[index];
        // 并联组只容纳触点：线圈 / TON / 互锁标注不参与分叉
        if (current.kind !== 'NO' && current.kind !== 'NC') return rung;
        if (current.parallelGroup) {
          delete current.parallelGroup;
          return { ...rung, elements: normalizeParallelGroups(elements) };
        }
        const previous = elements[index - 1];
        if (!previous || (previous.kind !== 'NO' && previous.kind !== 'NC')) return rung;
        const groupId = previous.parallelGroup ?? createId('pg');
        const groups = new Set(elements.map((element) => element.parallelGroup).filter(Boolean));
        if (!previous.parallelGroup && groups.size >= LIMITS.maxParallelGroupsPerRung) return rung;
        previous.parallelGroup = groupId;
        current.parallelGroup = groupId;
        return { ...rung, elements };
      });
      return next === project ? state : { ...state, dirty: true, project: { ...next, updatedAt: nowIso() } };
    }
    default:
      return state;
  }
}

export const projectStore = createStore<ProjectState, ProjectAction>(
  'project',
  projectReducer,
  initialProjectState,
);
