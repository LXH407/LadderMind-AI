import { createStore } from './createStore';
import type {
  ElementKind,
  LadderElement,
  LadderProject,
  LocalVarSection,
  LocalVariable,
  Pou,
  PouBodyKind,
  PouKind,
  Rung,
  UdtDef,
  UdtFieldDef,
  Variable,
} from '../types';
import { buildTemplateProject } from '../templates';
import { DEFAULT_ELEMENT_ADDRESS, DEFAULT_TIMER_PRESET } from '../constants/addresses';
import { LIMITS } from '../constants/limits';
import { normalizeAddress, parseArea, parseWordOperand } from '../utils/address';
import { createId } from '../utils/id';
import { nowIso } from '../utils/time';
import {
  MAIN_POU_ID,
  createPou,
  findCallSites,
  findPouByRungId,
  getPou,
  getPous,
  isPouNameTaken,
  nextLocalVarName,
  nextPouName,
  renameFbReferences,
  withPous,
} from '../project/pous';
import { defaultPinBindings, isBuiltinFbType } from '../fblib';

export type ProjectSource = 'template' | 'import' | 'local';

export interface ProjectState {
  project: LadderProject;
  selectedRungId: string | null;
  /** 当前编辑对象（POU id）；始终指向 project.pous 里存在的 POU */
  activePouId: string;
  /** 是否存在未落盘的修改 */
  dirty: boolean;
  lastSavedAt: string | null;
  source: ProjectSource;
}

export type ProjectAction =
  | { type: 'project/load'; project: LadderProject; source: ProjectSource }
  | { type: 'project/applyLibrary'; project: LadderProject; activePouId?: string }
  | { type: 'project/selectRung'; rungId: string | null }
  | { type: 'project/markSaved'; at: string }
  | { type: 'project/rename'; name: string }
  | { type: 'variable/toggleMonitor'; variableId: string }
  | { type: 'pou/select'; pouId: string }
  | { type: 'pou/create'; kind: PouKind }
  | { type: 'pou/rename'; pouId: string; name: string }
  | { type: 'pou/delete'; pouId: string }
  | { type: 'pou/setBodyKind'; pouId: string; bodyKind: PouBodyKind; stCode?: string }
  | { type: 'pou/setStCode'; pouId: string; stCode: string }
  | { type: 'pou/setReturnType'; pouId: string; returnType: NonNullable<Pou['returnType']> }
  | { type: 'var/addLocal'; pouId: string; section: LocalVarSection; varType?: string }
  | { type: 'var/updateLocal'; pouId: string; variableId: string; patch: Partial<LocalVariable> }
  | { type: 'var/deleteLocal'; pouId: string; variableId: string }
  | { type: 'type/add' }
  | { type: 'type/update'; typeId: string; patch: Partial<UdtDef> }
  | { type: 'type/delete'; typeId: string }
  | { type: 'type/addField'; typeId: string }
  | { type: 'type/updateField'; typeId: string; fieldId: string; patch: Partial<UdtFieldDef> }
  | { type: 'type/deleteField'; typeId: string; fieldId: string }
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
  activePouId: defaultProject.pous?.[0]?.id ?? MAIN_POU_ID,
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

/** 取当前编辑 POU（找不到回退 MAIN） */
function activePouOf(state: ProjectState): Pou {
  return getPou(state.project, state.activePouId);
}

/** 用新的梯级集合替换某个 POU 的体，并同步 MAIN 镜像 */
function setPouRungs(project: LadderProject, pouId: string, rungs: Rung[]): LadderProject {
  const pous = getPous(project).map((pou) => (pou.id === pouId ? { ...pou, rungs: normalizeRungs(rungs) } : pou));
  return { ...withPous(project, pous), updatedAt: nowIso() };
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
  const normalizeRungElement = (element: LadderElement): LadderElement => {
    if (!element.address) return element;
    const check = normalizeAddress(element.address);
    if (!check.ok || check.normalized === element.address) return element;
    return { ...element, address: check.normalized };
  };
  const pous = getPous(project).map((pou) => ({
    ...pou,
    rungs: pou.rungs.map((rung) => ({ ...rung, elements: rung.elements.map(normalizeRungElement) })),
  }));
  const rungs = pous[0].rungs;
  return { ...project, variables, pous, rungs };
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

/** 在指定 POU 里按 rungId 更新梯级（元件级操作不需要知道 POU） */
function updateRungInPou(
  project: LadderProject,
  rungId: string,
  updater: (rung: Rung) => Rung,
): LadderProject {
  const pou = findPouByRungId(project, rungId);
  if (!pou) return project;
  return setPouRungs(project, pou.id, pou.rungs.map((rung) => (rung.id === rungId ? updater(rung) : rung)));
}

/** 新 POU 的默认体：一个空梯级（保证编译器"至少一个梯级"能通过） */
function emptyPouBody(): Rung[] {
  return [createEmptyRung(1)];
}

/** 局部变量是否是功能块实例（内建或用户 FB） */
function isInstanceType(project: LadderProject, type: string): boolean {
  if (isBuiltinFbType(type)) return true;
  const upper = type.trim().toUpperCase();
  return getPous(project).some((pou) => pou.kind === 'FUNCTION_BLOCK' && pou.name.toUpperCase() === upper);
}

/** CALL 元件的默认参数：优先复用本 POU 已声明的 FB 实例 */
function defaultCallSpec(project: LadderProject, pou: Pou): LadderElement['call'] {
  const instance = pou.variables.find(
    (variable) => variable.section !== 'VAR_TEMP' && isInstanceType(project, variable.type),
  );
  if (instance) {
    const type = instance.type.toUpperCase();
    const bindings = defaultPinBindings(type);
    return { instance: instance.name, fbType: type, inputs: bindings.inputs, outputs: bindings.outputs };
  }
  const fallback = 'TON';
  const bindings = defaultPinBindings(fallback);
  return { instance: '', fbType: fallback, inputs: bindings.inputs, outputs: bindings.outputs };
}

export function projectReducer(state: ProjectState, action: ProjectAction): ProjectState {
  switch (action.type) {
    case 'project/load': {
      const project = normalizeProjectAddresses(action.project);
      const main = getPous(project)[0];
      return {
        ...state,
        project,
        selectedRungId: main.rungs[0]?.id ?? null,
        activePouId: main.id,
        dirty: false,
        source: action.source,
      };
    }
    case 'project/applyLibrary': {
      // 安装库只改项目内容（pous / types / libraries），不重建仿真运行时：
      // 仿真循环按项目引用检测变化，下一扫描自然使用新定义。
      const project = normalizeProjectAddresses(action.project);
      const pous = getPous(project);
      const activePouId =
        action.activePouId && pous.some((pou) => pou.id === action.activePouId)
          ? action.activePouId
          : state.activePouId && pous.some((pou) => pou.id === state.activePouId)
            ? state.activePouId
            : pous[0].id;
      const selectedRungId =
        getPou(project, activePouId).rungs.some((rung) => rung.id === state.selectedRungId)
          ? state.selectedRungId
          : getPou(project, activePouId).rungs[0]?.id ?? null;
      return { ...state, project, activePouId, selectedRungId, dirty: true };
    }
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

    /* ---------------- 多 POU ---------------- */

    case 'pou/select': {
      const pous = getPous(state.project);
      const pou = pous.find((item) => item.id === action.pouId);
      if (!pou) return state;
      return { ...state, activePouId: pou.id, selectedRungId: pou.rungs[0]?.id ?? null };
    }
    case 'pou/create': {
      const pous = getPous(state.project);
      if (pous.length >= LIMITS.maxPous) return state;
      const name = nextPouName(state.project, action.kind);
      const pou: Pou = { ...createPou(action.kind, name), rungs: emptyPouBody() };
      if (action.kind === 'FUNCTION_BLOCK') {
        // 常见骨架：一个输入 + 一个输出，便于直接写体
        pou.variables = [
          { id: createId('var'), name: 'enable', section: 'VAR_INPUT', type: 'BOOL' },
          { id: createId('var'), name: 'done', section: 'VAR_OUTPUT', type: 'BOOL' },
        ];
      } else if (action.kind === 'FUNCTION') {
        pou.returnType = 'INT';
        pou.variables = [{ id: createId('var'), name: 'x', section: 'VAR_INPUT', type: 'INT' }];
        pou.bodyKind = 'st';
        pou.stCode = `(* ${name}：FUNCTION 无状态；用函数名或 RETURN 赋值 *)\n${name} := x;\n`;
      }
      const next = withPous(state.project, [...pous, pou]);
      return {
        ...state,
        dirty: true,
        activePouId: pou.id,
        selectedRungId: pou.rungs[0]?.id ?? null,
        project: { ...next, updatedAt: nowIso() },
      };
    }
    case 'pou/rename': {
      const pous = getPous(state.project);
      const pou = pous.find((item) => item.id === action.pouId);
      const name = action.name.trim();
      if (!pou || !name) return state;
      if (isPouNameTaken(state.project, name, pou.id)) return state;
      const renamed = withPous(
        state.project,
        pous.map((item) => (item.id === pou.id ? { ...item, name } : item)),
      );
      // FB 重命名时同步所有调用点与实例声明，避免改名后整片 E6010 / E6005
      const next =
        pou.kind === 'FUNCTION_BLOCK' ? renameFbReferences(renamed, pou.name, name) : renamed;
      return { ...state, dirty: true, project: { ...next, updatedAt: nowIso() } };
    }
    case 'pou/delete': {
      const pous = getPous(state.project);
      const index = pous.findIndex((item) => item.id === action.pouId);
      if (index <= 0) return state; // MAIN 不可删除
      const target = pous[index];
      if (findCallSites(state.project, target).length > 0) return state; // 被调用时禁止删除
      const nextPous = pous.filter((item) => item.id !== action.pouId);
      const next = withPous(state.project, nextPous);
      const nextActive = state.activePouId === action.pouId ? nextPous[0].id : state.activePouId;
      return {
        ...state,
        dirty: true,
        activePouId: nextActive,
        selectedRungId: getPou(next, nextActive).rungs[0]?.id ?? null,
        project: { ...next, updatedAt: nowIso() },
      };
    }
    case 'pou/setBodyKind': {
      const pous = getPous(state.project);
      const pou = pous.find((item) => item.id === action.pouId);
      if (!pou) return state;
      if (action.bodyKind === 'ld' && pou.rungs.length === 0) return state;
      const stCode = action.stCode ?? pou.stCode ?? '';
      const next = withPous(
        state.project,
        pous.map((item) =>
          item.id === pou.id ? { ...item, bodyKind: action.bodyKind, stCode: action.bodyKind === 'st' ? stCode : item.stCode } : item,
        ),
      );
      return {
        ...state,
        dirty: true,
        selectedRungId:
          action.bodyKind === 'ld' ? (pou.rungs[0]?.id ?? state.selectedRungId) : state.selectedRungId,
        project: { ...next, updatedAt: nowIso() },
      };
    }
    case 'pou/setStCode': {
      const pous = getPous(state.project);
      const pou = pous.find((item) => item.id === action.pouId);
      if (!pou) return state;
      const next = withPous(
        state.project,
        pous.map((item) => (item.id === pou.id ? { ...item, stCode: action.stCode, bodyKind: 'st' } : item)),
      );
      return {
        ...state,
        dirty: true,
        project: { ...next, updatedAt: nowIso() },
      };
    }
    case 'pou/setReturnType': {
      const pous = getPous(state.project);
      const next = withPous(
        state.project,
        pous.map((item) => (item.id === action.pouId ? { ...item, returnType: action.returnType } : item)),
      );
      return { ...state, dirty: true, project: { ...next, updatedAt: nowIso() } };
    }
    case 'var/addLocal': {
      const pous = getPous(state.project);
      const pou = pous.find((item) => item.id === action.pouId);
      if (!pou) return state;
      if (pou.variables.length >= LIMITS.maxLocalVariables) return state;
      const base =
        action.section === 'VAR_INPUT'
          ? 'in'
          : action.section === 'VAR_OUTPUT'
            ? 'out'
            : action.section === 'VAR_TEMP'
              ? 'tmp'
              : 'stat';
      const variable: LocalVariable = {
        id: createId('var'),
        name: nextLocalVarName(pou, base),
        section: action.section,
        type: action.varType ?? 'BOOL',
      };
      const next = withPous(state.project, pous.map((item) => (item.id === pou.id ? { ...item, variables: [...item.variables, variable] } : item)));
      return { ...state, dirty: true, project: { ...next, updatedAt: nowIso() } };
    }
    case 'var/updateLocal': {
      const pous = getPous(state.project);
      const pou = pous.find((item) => item.id === action.pouId);
      if (!pou) return state;
      const patch = { ...action.patch };
      if (typeof patch.name === 'string') {
        const name = patch.name.trim();
        if (!name || /^[0-9]/.test(name) || /\s/.test(name)) return state;
        const upper = name.toUpperCase();
        if (pou.variables.some((variable) => variable.id !== action.variableId && variable.name.toUpperCase() === upper)) {
          return state;
        }
        patch.name = name;
      }
      const next = withPous(
        state.project,
        pous.map((item) =>
          item.id === pou.id
            ? {
                ...item,
                variables: item.variables.map((variable) =>
                  variable.id === action.variableId ? { ...variable, ...patch } : variable,
                ),
              }
            : item,
        ),
      );
      return { ...state, dirty: true, project: { ...next, updatedAt: nowIso() } };
    }
    case 'var/deleteLocal': {
      const pous = getPous(state.project);
      const pou = pous.find((item) => item.id === action.pouId);
      if (!pou) return state;
      const next = withPous(
        state.project,
        pous.map((item) =>
          item.id === pou.id
            ? { ...item, variables: item.variables.filter((variable) => variable.id !== action.variableId) }
            : item,
        ),
      );
      return { ...state, dirty: true, project: { ...next, updatedAt: nowIso() } };
    }

    /* ---------------- 项目级 TYPE（UDT）定义 ---------------- */

    case 'type/add': {
      const defs = state.project.types ?? [];
      const names = new Set(defs.map((def) => def.name.toUpperCase()));
      let index = defs.length + 1;
      while (names.has(`TYPE_${index}`)) index += 1;
      const def: UdtDef = {
        id: createId('udt'),
        name: `Type_${index}`,
        fields: [{ id: createId('udt-field'), name: 'field1', type: 'INT' }],
      };
      return {
        ...state,
        dirty: true,
        project: { ...state.project, types: [...defs, def], updatedAt: nowIso() },
      };
    }
    case 'type/update': {
      const defs = state.project.types ?? [];
      const patch = { ...action.patch };
      if (typeof patch.name === 'string') {
        const name = patch.name.trim();
        if (!name || /^[0-9]/.test(name)) return state;
        const upper = name.toUpperCase();
        if (defs.some((def) => def.id !== action.typeId && def.name.toUpperCase() === upper)) return state;
        patch.name = name;
      }
      return {
        ...state,
        dirty: true,
        project: {
          ...state.project,
          types: defs.map((def) => (def.id === action.typeId ? { ...def, ...patch } : def)),
          updatedAt: nowIso(),
        },
      };
    }
    case 'type/delete': {
      const defs = state.project.types ?? [];
      return {
        ...state,
        dirty: true,
        project: { ...state.project, types: defs.filter((def) => def.id !== action.typeId), updatedAt: nowIso() },
      };
    }
    case 'type/addField': {
      const defs = state.project.types ?? [];
      return {
        ...state,
        dirty: true,
        project: {
          ...state.project,
          types: defs.map((def) => {
            if (def.id !== action.typeId) return def;
            const names = new Set(def.fields.map((field) => field.name.toUpperCase()));
            let index = def.fields.length + 1;
            while (names.has(`FIELD${index}`)) index += 1;
            return {
              ...def,
              fields: [...def.fields, { id: createId('udt-field'), name: `field${index}`, type: 'INT' }],
            };
          }),
          updatedAt: nowIso(),
        },
      };
    }
    case 'type/updateField': {
      const defs = state.project.types ?? [];
      const patch = { ...action.patch };
      if (typeof patch.name === 'string') {
        const name = patch.name.trim();
        if (!name || /^[0-9]/.test(name)) return state;
        patch.name = name;
      }
      return {
        ...state,
        dirty: true,
        project: {
          ...state.project,
          types: defs.map((def) =>
            def.id === action.typeId
              ? {
                  ...def,
                  fields: def.fields.map((field) => {
                    if (field.id !== action.fieldId) return field;
                    const upper = String(patch.name ?? field.name).toUpperCase();
                    if (def.fields.some((item) => item.id !== field.id && item.name.toUpperCase() === upper)) return field;
                    return { ...field, ...patch };
                  }),
                }
              : def,
          ),
          updatedAt: nowIso(),
        },
      };
    }
    case 'type/deleteField': {
      const defs = state.project.types ?? [];
      return {
        ...state,
        dirty: true,
        project: {
          ...state.project,
          types: defs.map((def) =>
            def.id === action.typeId
              ? { ...def, fields: def.fields.filter((field) => field.id !== action.fieldId) }
              : def,
          ),
          updatedAt: nowIso(),
        },
      };
    }

    /* ---------------- 梯级（作用于当前 POU） ---------------- */

    case 'rung/add': {
      const { project } = state;
      const pou = activePouOf(state);
      if (pou.rungs.length >= LIMITS.maxRungs) return state;
      const rung = createEmptyRung(pou.rungs.length + 1);
      return {
        ...state,
        dirty: true,
        selectedRungId: rung.id,
        project: setPouRungs(project, pou.id, [...pou.rungs, rung]),
      };
    }
    case 'rung/insert': {
      const { project } = state;
      const pou = activePouOf(state);
      if (pou.rungs.length >= LIMITS.maxRungs) return state;
      const index = Math.max(0, Math.min(pou.rungs.length, Math.floor(action.index)));
      const rung = createEmptyRung(index + 1);
      const rungs = [...pou.rungs];
      rungs.splice(index, 0, rung);
      return {
        ...state,
        dirty: true,
        selectedRungId: rung.id,
        project: setPouRungs(project, pou.id, rungs),
      };
    }
    case 'rung/duplicate': {
      const { project } = state;
      const pou = activePouOf(state);
      if (pou.rungs.length >= LIMITS.maxRungs) return state;
      const index = pou.rungs.findIndex((rung) => rung.id === action.rungId);
      if (index < 0) return state;
      const source = pou.rungs[index];
      const rung: Rung = {
        id: createId('rung'),
        order: index + 2,
        comment: `${source.comment || `梯级 ${index + 1}`}（副本）`,
        elements: source.elements.map((element) => ({ ...element, id: createId('el') })),
        disabled: source.disabled,
      };
      const rungs = [...pou.rungs];
      rungs.splice(index + 1, 0, rung);
      return {
        ...state,
        dirty: true,
        selectedRungId: rung.id,
        project: setPouRungs(project, pou.id, rungs),
      };
    }
    case 'rung/clearAll': {
      const { project } = state;
      const pou = activePouOf(state);
      const rung = createEmptyRung(1);
      return {
        ...state,
        dirty: true,
        selectedRungId: rung.id,
        project: setPouRungs(project, pou.id, [rung]),
      };
    }
    case 'rung/delete': {
      const { project } = state;
      const pou = activePouOf(state);
      if (pou.rungs.length <= 1) return state;
      const rungs = pou.rungs.filter((rung) => rung.id !== action.rungId);
      const selectedRungId =
        state.selectedRungId === action.rungId
          ? rungs[Math.min(pou.rungs.findIndex((rung) => rung.id === action.rungId), rungs.length - 1)]?.id ?? null
          : state.selectedRungId;
      return { ...state, dirty: true, selectedRungId, project: setPouRungs(project, pou.id, rungs) };
    }
    case 'rung/move': {
      const { project } = state;
      const pou = activePouOf(state);
      const index = pou.rungs.findIndex((rung) => rung.id === action.rungId);
      const target = index + action.direction;
      if (index < 0 || target < 0 || target >= pou.rungs.length) return state;
      const rungs = [...pou.rungs];
      const [moved] = rungs.splice(index, 1);
      rungs.splice(target, 0, moved);
      return { ...state, dirty: true, project: setPouRungs(project, pou.id, rungs) };
    }
    case 'rung/update': {
      const { project } = state;
      const next = updateRungInPou(project, action.rungId, (rung) => ({ ...rung, ...action.patch }));
      return next === project ? state : { ...state, dirty: true, project: next };
    }

    /* ---------------- 元件（按 rungId 定位 POU） ---------------- */

    case 'element/add': {
      const { project } = state;
      const pou = findPouByRungId(project, action.rungId);
      if (!pou) return state;
      const rung = pou.rungs.find((item) => item.id === action.rungId);
      if (!rung) return state;
      if (rung.elements.length >= LIMITS.maxElementsPerRung) return state;
      const isInterlock = action.kind === 'INTERLOCK';
      const isCounter = action.kind === 'CTU' || action.kind === 'CTD' || action.kind === 'CTUD';
      const isTimer = action.kind === 'TON' || action.kind === 'TOF' || action.kind === 'TP' || action.kind === 'TONR';
      const isCall = action.kind === 'CALL';
      const element: LadderElement = {
        id: createId('el'),
        kind: action.kind,
        address: isCall ? '' : DEFAULT_ADDRESS[action.kind],
        presetMs: isTimer ? DEFAULT_TIMER_PRESET[action.kind as 'TON' | 'TOF' | 'TP' | 'TONR'] : undefined,
        resetInput: action.kind === 'TONR' ? '' : undefined,
        interlock: isInterlock ? { targetAddress: 'Y1', note: '互锁标注' } : undefined,
        counter: isCounter ? { preset: 10, reset: '' } : undefined,
        compare: action.kind === 'CMP' ? { op: '>=', left: 'MW0', right: '10' } : undefined,
        math: action.kind === 'MATH' ? { op: 'ADD', dst: 'MW1', a: 'MW0', b: '1' } : undefined,
        call: isCall ? defaultCallSpec(state.project, pou) : undefined,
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
      const next = updateRungInPou(project, action.rungId, (item) => ({ ...item, elements: [...item.elements, element] }));
      const withVars =
        isInterlock || isCall || !element.address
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
      const next = updateRungInPou(project, action.rungId, (rung) => ({
        ...rung,
        elements: rung.elements.map((element) =>
          element.id === action.elementId ? { ...element, ...patch } : element,
        ),
      }));
      if (next === project) return state;
      const address = patch.address;
      const updated = getPous(next)
        .flatMap((pou) => pou.rungs)
        .flatMap((rung) => rung.elements)
        .find((element) => element.id === action.elementId);
      const withVars = updated
        ? ensureWordOperands(
            typeof address === 'string' && address ? ensureVariable(next, address) : next,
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
      const next = updateRungInPou(project, action.rungId, (rung) => ({
        ...rung,
        elements: normalizeParallelGroups(rung.elements.filter((element) => element.id !== action.elementId)),
      }));
      return next === project ? state : { ...state, dirty: true, project: next };
    }
    case 'element/move': {
      const { project } = state;
      const next = updateRungInPou(project, action.rungId, (rung) => {
        const index = rung.elements.findIndex((element) => element.id === action.elementId);
        const target = index + action.direction;
        if (index < 0 || target < 0 || target >= rung.elements.length) return rung;
        const elements = [...rung.elements];
        const [moved] = elements.splice(index, 1);
        elements.splice(target, 0, moved);
        return { ...rung, elements: normalizeParallelGroups(elements) };
      });
      return next === project ? state : { ...state, dirty: true, project: next };
    }
    case 'element/toggleParallel': {
      const { project } = state;
      const next = updateRungInPou(project, action.rungId, (rung) => {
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
      return next === project ? state : { ...state, dirty: true, project: next };
    }
    case 'element/joinBranch': {
      const { project } = state;
      const next = updateRungInPou(project, action.rungId, (rung) => {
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
      return next === project ? state : { ...state, dirty: true, project: next };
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
