import { createStore } from './createStore';
import type { ElementKind, LadderElement, LadderProject, Rung, Variable } from '../types';
import { buildTemplateProject } from '../templates';
import { DEFAULT_ELEMENT_ADDRESS, DEFAULT_TIMER_PRESET } from '../constants/addresses';
import { LIMITS } from '../constants/limits';
import { normalizeAddress, parseArea, parseWordOperand } from '../utils/address';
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
  | { type: 'rung/insert'; index: number }
  | { type: 'rung/duplicate'; rungId: string }
  | { type: 'rung/clearAll' }
  | { type: 'rung/delete'; rungId: string }
  | { type: 'rung/move'; rungId: string; direction: -1 | 1 }
  | { type: 'rung/update'; rungId: string; patch: { comment?: string; disabled?: boolean } }
  | { type: 'element/add'; rungId: string; kind: ElementKind }
  | { type: 'element/update'; rungId: string; elementId: string; patch: Partial<LadderElement> }
  | { type: 'element/delete'; rungId: string; elementId: string }
  | { type: 'element/move'; rungId: string; elementId: string; direction: -1 | 1 }
  | { type: 'element/toggleParallel'; rungId: string; elementId: string }
  | { type: 'element/joinBranch'; rungId: string; elementId: string };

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
    return { ...element, parallelGroup: undefined, parallelBranch: undefined };
  });
}

/**
 * 把并联组的支路编号补齐：老数据（没有 parallelBranch）按组内顺序每条元件一条支路，
 * 新数据保留已有编号，未编号的元件顺延成独立支路。
 */
function materializeBranches(elements: LadderElement[]): LadderElement[] {
  const counters = new Map<string, number>();
  return elements.map((element) => {
    if (!element.parallelGroup) return element;
    const next = counters.get(element.parallelGroup) ?? 0;
    const branch = element.parallelBranch ?? next;
    counters.set(element.parallelGroup, Math.max(next, branch) + 1);
    return element.parallelBranch === branch ? element : { ...element, parallelBranch: branch };
  });
}

/** 组内最大支路号 + 1 */
function nextBranchIndex(elements: LadderElement[], groupId: string): number {
  let max = -1;
  elements.forEach((element) => {
    if (element.parallelGroup !== groupId) return;
    max = Math.max(max, element.parallelBranch ?? 0);
  });
  return max + 1;
}

function createEmptyRung(order: number): Rung {
  return {
    id: createId('rung'),
    order,
    comment: `梯级 ${order}`,
    elements: [],
  };
}

/**
 * 统一入口地址：模板、导入、AI Diff、撤销快照可能带来 I0.0 写法，
 * 写入 store 前统一落成规范 X0 / Q0.0→Y0 / M0.0→M0，避免规则误判「未定义地址」。
 */
function normalizeProjectAddresses(project: LadderProject): LadderProject {
  const variables = project.variables.map((variable) => {
    const check = normalizeAddress(variable.address);
    if (!check.ok || check.normalized === variable.address) return variable;
    return { ...variable, address: check.normalized, area: parseArea(check.normalized) ?? variable.area };
  });
  const rungs = project.rungs.map((rung) => ({
    ...rung,
    elements: rung.elements.map((element) => {
      if (!element.address) return element;
      const check = normalizeAddress(element.address);
      if (!check.ok || check.normalized === element.address) return element;
      return { ...element, address: check.normalized };
    }),
  }));
  return { ...project, variables, rungs };
}

const DEFAULT_ADDRESS = DEFAULT_ELEMENT_ADDRESS;

/** 地址对应的变量不存在时自动补一条，保证变量表与梯形图始终同源 */
function ensureVariable(project: LadderProject, address: string): LadderProject {
  const check = normalizeAddress(address);
  if (!check.ok) return project;
  const normalized = check.normalized;
  if (project.variables.some((variable) => variable.address === normalized)) return project;
  if (project.variables.length >= LIMITS.maxVariables) return project;

  const area = parseArea(normalized) ?? 'M';
  const isTimer = area === 'T';
  const isCounter = area === 'C' && !normalized.includes('.');
  const isCounterMember = area === 'C' && normalized.includes('.Q');
  const isWord = area === 'IW' || area === 'QW' || area === 'MW';
  const isPid = area === 'PID';
  const type = isTimer
    ? 'TIMER'
    : isCounter
      ? 'COUNTER'
      : isPid
        ? 'PID'
        : isWord
          ? area === 'MW'
            ? 'DINT'
            : 'INT'
          : 'BOOL';
  const name = isTimer
    ? `${normalized} 定时器`
    : isCounter
      ? `${normalized} 计数器`
      : isPid
        ? `${normalized} PID 实例`
        : isCounterMember
          ? `${normalized} 完成位`
          : isWord
            ? `${normalized} 字变量`
            : `${normalized}（自动创建）`;
  const variable: Variable = {
    id: `var-${normalized.toLowerCase().replace('.', '-')}`,
    address: normalized,
    area,
    name,
    type,
    value: isWord ? 0 : false,
    origin: 'local',
    monitored: area === 'Y' || area === 'T' || area === 'C' || isWord,
    forced: false,
    remoteState: area === 'X' ? 'writable' : 'readonly',
  };
  return { ...project, variables: [...project.variables, variable] };
}

/** 比较 / 运算块里引用的字地址自动建变量，保证变量表能监视 */
function ensureWordOperands(project: LadderProject, element: LadderElement): LadderProject {
  const addresses: string[] = [];
  if (element.kind === 'CMP' && element.compare) {
    addresses.push(element.compare.left, element.compare.right);
  }
  if (element.kind === 'MATH' && element.math) {
    addresses.push(element.math.dst, element.math.a);
    if (
      element.math.op !== 'MOV' &&
      element.math.op !== 'NEG' &&
      element.math.op !== 'ABS' &&
      element.math.op !== 'CONV'
    ) {
      addresses.push(element.math.b);
    }
  }
  if (element.kind === 'PID' && element.pid) {
    addresses.push(element.pid.pv, element.pid.sp, element.pid.mv, element.pid.manual);
  }
  return addresses.reduce((next, raw) => {
    const parsed = parseWordOperand(raw);
    if (parsed?.kind === 'word') return ensureVariable(next, `${parsed.area}${parsed.index}`);
    return next;
  }, project);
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
        project: normalizeProjectAddresses(action.project),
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
      const rung = createEmptyRung(project.rungs.length + 1);
      return {
        ...state,
        dirty: true,
        selectedRungId: rung.id,
        project: { ...project, rungs: [...project.rungs, rung], updatedAt: nowIso() },
      };
    }
    case 'rung/insert': {
      const { project } = state;
      if (project.rungs.length >= LIMITS.maxRungs) return state;
      const index = Math.max(0, Math.min(project.rungs.length, Math.floor(action.index)));
      const rung = createEmptyRung(index + 1);
      const rungs = [...project.rungs];
      rungs.splice(index, 0, rung);
      return {
        ...state,
        dirty: true,
        selectedRungId: rung.id,
        project: { ...project, rungs: normalizeRungs(rungs), updatedAt: nowIso() },
      };
    }
    case 'rung/duplicate': {
      const { project } = state;
      if (project.rungs.length >= LIMITS.maxRungs) return state;
      const index = project.rungs.findIndex((rung) => rung.id === action.rungId);
      if (index < 0) return state;
      const source = project.rungs[index];
      const rung: Rung = {
        id: createId('rung'),
        order: index + 2,
        comment: `${source.comment || `梯级 ${index + 1}`}（副本）`,
        elements: source.elements.map((element) => ({ ...element, id: createId('el') })),
        disabled: source.disabled,
      };
      const rungs = [...project.rungs];
      rungs.splice(index + 1, 0, rung);
      return {
        ...state,
        dirty: true,
        selectedRungId: rung.id,
        project: { ...project, rungs: normalizeRungs(rungs), updatedAt: nowIso() },
      };
    }
    case 'rung/clearAll': {
      const { project } = state;
      const rung = createEmptyRung(1);
      return {
        ...state,
        dirty: true,
        selectedRungId: rung.id,
        project: { ...project, rungs: [rung], updatedAt: nowIso() },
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
      const isCounter = action.kind === 'CTU' || action.kind === 'CTD' || action.kind === 'CTUD';
      const isTimer = action.kind === 'TON' || action.kind === 'TOF' || action.kind === 'TP' || action.kind === 'TONR';
      const element: LadderElement = {
        id: createId('el'),
        kind: action.kind,
        address: DEFAULT_ADDRESS[action.kind],
        presetMs: isTimer ? DEFAULT_TIMER_PRESET[action.kind as 'TON' | 'TOF' | 'TP' | 'TONR'] : undefined,
        resetInput: action.kind === 'TONR' ? '' : undefined,
        interlock: isInterlock ? { targetAddress: 'Y1', note: '互锁标注' } : undefined,
        counter: isCounter ? { preset: 10, reset: '' } : undefined,
        compare: action.kind === 'CMP' ? { op: '>=', left: 'MW0', right: '10' } : undefined,
        math: action.kind === 'MATH' ? { op: 'ADD', dst: 'MW1', a: 'MW0', b: '1' } : undefined,
        pid:
          action.kind === 'PID'
            ? {
                kp: 2,
                ki: 0.5,
                kd: 0.1,
                sampleMs: 200,
                outMin: 0,
                outMax: 100,
                pv: 'IW0',
                sp: 'MW0',
                mv: 'QW0',
                autoInput: '',
                manual: '0',
              }
            : undefined,
      };
      const next = updateRung(project, action.rungId, (item) => ({ ...item, elements: [...item.elements, element] }));
      const withVars = isInterlock
        ? next
        : ensureWordOperands(ensureVariable(next, element.address), element);
      return {
        ...state,
        dirty: true,
        project: { ...withVars, updatedAt: nowIso() },
      };
    }
    case 'element/update': {
      const { project } = state;
      const patch = { ...action.patch };
      if (typeof patch.address === 'string') {
        const check = normalizeAddress(patch.address);
        if (check.ok) patch.address = check.normalized;
      }
      const next = updateRung(project, action.rungId, (rung) => ({
        ...rung,
        elements: rung.elements.map((element) =>
          element.id === action.elementId ? { ...element, ...patch } : element,
        ),
      }));
      const address = patch.address;
      const updated = next.rungs
        .flatMap((rung) => rung.elements)
        .find((element) => element.id === action.elementId);
      const withVars = updated
        ? ensureWordOperands(
            typeof address === 'string' ? ensureVariable(next, address) : next,
            updated,
          )
        : next;
      return {
        ...state,
        dirty: true,
        project: {
          ...withVars,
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
        const elements = materializeBranches(rung.elements.map((element) => ({ ...element })));
        const index = elements.findIndex((element) => element.id === action.elementId);
        if (index < 0) return rung;
        const current = elements[index];
        // 并联组只容纳触点：线圈 / TON / 互锁标注不参与分叉
        if (current.kind !== 'NO' && current.kind !== 'NC') return rung;
        if (current.parallelGroup) {
          current.parallelGroup = undefined;
          current.parallelBranch = undefined;
          return { ...rung, elements: normalizeParallelGroups(elements) };
        }
        const previous = elements[index - 1];
        if (!previous || (previous.kind !== 'NO' && previous.kind !== 'NC')) return rung;
        const groups = new Set(elements.map((element) => element.parallelGroup).filter(Boolean));
        if (!previous.parallelGroup && groups.size >= LIMITS.maxParallelGroupsPerRung) return rung;
        const groupId = previous.parallelGroup ?? createId('pg');
        if (previous.parallelGroup === undefined) {
          previous.parallelGroup = groupId;
          previous.parallelBranch = 0;
        }
        current.parallelGroup = groupId;
        // 与上一元件「并联」= 新增一条独立支路；支路内串联走 element/joinBranch
        current.parallelBranch = nextBranchIndex(elements, groupId);
        return { ...rung, elements };
      });
      return next === project ? state : { ...state, dirty: true, project: { ...next, updatedAt: nowIso() } };
    }
    case 'element/joinBranch': {
      const { project } = state;
      const next = updateRung(project, action.rungId, (rung) => {
        const elements = materializeBranches(rung.elements.map((element) => ({ ...element })));
        const index = elements.findIndex((element) => element.id === action.elementId);
        if (index <= 0) return rung;
        const current = elements[index];
        const previous = elements[index - 1];
        if (current.kind !== 'NO' && current.kind !== 'NC') return rung;
        if (previous.kind !== 'NO' && previous.kind !== 'NC') return rung;
        if (!previous.parallelGroup) return rung;
        // 嵌套并联不支持：当前元件已在另一个并联组时拒绝
        if (current.parallelGroup && current.parallelGroup !== previous.parallelGroup) return rung;
        current.parallelGroup = previous.parallelGroup;
        current.parallelBranch = previous.parallelBranch ?? 0;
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
