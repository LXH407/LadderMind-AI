import type {
  CallSpec,
  CompareSpec,
  CounterSpec,
  LadderElement,
  LadderProject,
  LibraryDependency,
  LocalVariable,
  LocalVarSection,
  MathSpec,
  PidSpec,
  Pou,
  PouKind,
  ProjectLibraryRef,
  Rung,
  UdtDef,
  UdtFieldDef,
  Variable,
} from '../types';
import { PROJECT_SCHEMA_VERSION } from '../types/project';
import { normalizeAddress, parseArea } from './address';
import { createId } from './id';
import { nowIso } from './time';
import { MAIN_POU_ID, MAIN_POU_NAME } from '../project/pous';

export interface ValidationResult {
  ok: boolean;
  project?: LadderProject;
  error?: string;
}

const ELEMENT_KINDS = new Set([
  'NO',
  'NC',
  'COIL',
  'SET',
  'RESET',
  'TON',
  'TOF',
  'TP',
  'TONR',
  'CTU',
  'CTD',
  'CTUD',
  'CMP',
  'MATH',
  'PID',
  'CALL',
  'INTERLOCK',
]);

const LOCAL_SECTIONS: LocalVarSection[] = ['VAR_INPUT', 'VAR_OUTPUT', 'VAR_IN_OUT', 'VAR', 'VAR_TEMP'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function normalizeAddressText(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return '';
  const check = normalizeAddress(text);
  return check.ok ? check.normalized : text.toUpperCase();
}

function normalizeCompare(raw: unknown): CompareSpec | undefined {
  if (!isRecord(raw)) return undefined;
  const op = str(raw.op, '>=');
  return {
    op: (['==', '<>', '>', '>=', '<', '<='].includes(op) ? op : '>=') as CompareSpec['op'],
    left: normalizeAddressText(raw.left) || str(raw.left),
    right: normalizeAddressText(raw.right) || str(raw.right),
  };
}

function normalizeCounter(raw: unknown): CounterSpec | undefined {
  if (!isRecord(raw)) return undefined;
  const preset = typeof raw.preset === 'number' ? raw.preset : (normalizeAddressText(raw.preset) || 0);
  return { preset, reset: normalizeAddressText(raw.reset) || '' };
}

function normalizeMath(raw: unknown): MathSpec | undefined {
  if (!isRecord(raw)) return undefined;
  return {
    op: str(raw.op, 'MOV') as MathSpec['op'],
    dst: normalizeAddressText(raw.dst) || str(raw.dst),
    a: normalizeAddressText(raw.a) || str(raw.a),
    b: normalizeAddressText(raw.b) || str(raw.b),
  };
}

function normalizePid(raw: unknown): PidSpec | undefined {
  if (!isRecord(raw)) return undefined;
  return {
    kp: num(raw.kp) ?? 1,
    ki: num(raw.ki) ?? 0,
    kd: num(raw.kd) ?? 0,
    sampleMs: num(raw.sampleMs) ?? 200,
    outMin: num(raw.outMin) ?? 0,
    outMax: num(raw.outMax) ?? 100,
    pv: normalizeAddressText(raw.pv) || 'IW0',
    sp: normalizeAddressText(raw.sp) || 'MW0',
    mv: normalizeAddressText(raw.mv) || 'QW0',
    autoInput: normalizeAddressText(raw.autoInput) || '',
    manual: str(raw.manual, '0'),
  };
}

function normalizeStringMap(raw: unknown): Record<string, string> {
  if (!isRecord(raw)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string') out[key] = value;
  }
  return out;
}

function normalizeCall(raw: unknown): CallSpec | undefined {
  if (!isRecord(raw)) return undefined;
  return {
    instance: str(raw.instance).trim(),
    fbType: str(raw.fbType).trim(),
    inputs: normalizeStringMap(raw.inputs),
    outputs: normalizeStringMap(raw.outputs),
  };
}

function normalizeElement(raw: unknown, rungId: string, index: number): LadderElement | null {
  if (!isRecord(raw)) return null;
  const kind = raw.kind;
  if (typeof kind !== 'string' || !ELEMENT_KINDS.has(kind)) return null;
  const address = normalizeAddressText(raw.address);
  const needsAddress = kind === 'NO' || kind === 'NC' || kind === 'COIL' || kind === 'SET' || kind === 'RESET';
  const isInstanceElement =
    kind === 'TON' || kind === 'TOF' || kind === 'TP' || kind === 'TONR' || kind === 'CTU' || kind === 'CTD' || kind === 'CTUD' || kind === 'PID';
  if (needsAddress && !address) return null;
  // 定时器 / 计数器 / PID 的地址可以是局部符号（FB 体内的实例），不能强制要求是合法 I/Q/M 地址
  if (isInstanceElement && !address) return null;
  const interlock = isRecord(raw.interlock)
    ? {
        targetAddress: normalizeAddressText(raw.interlock.targetAddress),
        note: str(raw.interlock.note),
      }
    : undefined;
  return {
    id: str(raw.id) || `${rungId}-e${index + 1}`,
    kind: kind as LadderElement['kind'],
    address,
    label: typeof raw.label === 'string' ? raw.label : undefined,
    presetMs: num(raw.presetMs),
    resetInput: normalizeAddressText(raw.resetInput) || undefined,
    counter: normalizeCounter(raw.counter),
    compare: normalizeCompare(raw.compare),
    math: normalizeMath(raw.math),
    pid: normalizePid(raw.pid),
    call: normalizeCall(raw.call),
    group: typeof raw.group === 'string' ? raw.group : undefined,
    parallelGroup: typeof raw.parallelGroup === 'string' ? raw.parallelGroup : undefined,
    parallelBranch: typeof raw.parallelBranch === 'number' ? raw.parallelBranch : undefined,
    interlock,
    comment: typeof raw.comment === 'string' ? raw.comment : undefined,
  };
}

export function normalizeRung(raw: unknown, index: number): Rung | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === 'string' && raw.id ? raw.id : `rung-${index + 1}`;
  const elements = Array.isArray(raw.elements)
    ? raw.elements.map((el, elIndex) => normalizeElement(el, id, elIndex)).filter((el): el is LadderElement => el !== null)
    : [];
  return {
    id,
    order: index + 1,
    comment: typeof raw.comment === 'string' ? raw.comment : `梯级 ${index + 1}`,
    elements,
    disabled: raw.disabled === true,
  };
}

function normalizeArray(raw: unknown): { lower: number; upper: number } | undefined {
  if (!isRecord(raw)) return undefined;
  const lower = typeof raw.lower === 'number' && Number.isFinite(raw.lower) ? Math.trunc(raw.lower) : 0;
  const upper = typeof raw.upper === 'number' && Number.isFinite(raw.upper) ? Math.trunc(raw.upper) : -1;
  if (lower > upper) return undefined;
  return { lower, upper };
}

function normalizeVariable(raw: unknown): Variable | null {
  if (!isRecord(raw)) return null;
  const check = normalizeAddress(typeof raw.address === 'string' ? raw.address : '');
  if (!check.ok) return null;
  const address = check.normalized;
  const area = parseArea(address);
  if (!area) return null;
  const allowed = ['BOOL', 'TIMER', 'WORD', 'COUNTER', 'PID', 'INT', 'DINT', 'REAL', 'TIME'];
  const type = typeof raw.type === 'string' && allowed.includes(raw.type.toUpperCase()) ? (raw.type.toUpperCase() as Variable['type']) : 'BOOL';
  const value = typeof raw.value === 'number' || typeof raw.value === 'boolean' ? raw.value : type === 'BOOL' ? false : 0;
  const origin =
    raw.origin === 'template' ||
    raw.origin === 'local' ||
    raw.origin === 'mobile-remote' ||
    raw.origin === 'forced' ||
    raw.origin === 'plc' ||
    raw.origin === 'ai'
      ? raw.origin
      : 'local';
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `var-${address.toLowerCase()}`,
    address,
    area,
    name: typeof raw.name === 'string' && raw.name ? raw.name : address,
    type,
    array: normalizeArray(raw.array),
    value,
    presetMs: typeof raw.presetMs === 'number' ? raw.presetMs : undefined,
    origin,
    monitored: Boolean(raw.monitored),
    forced: Boolean(raw.forced),
    forcedValue: typeof raw.forcedValue === 'number' || typeof raw.forcedValue === 'boolean' ? raw.forcedValue : undefined,
    remoteState:
      raw.remoteState === 'writable' || raw.remoteState === 'operated' || raw.remoteState === 'blocked'
        ? raw.remoteState
        : 'readonly',
    comment: typeof raw.comment === 'string' ? raw.comment : undefined,
  };
}

export function normalizeLocalVariable(raw: unknown, index: number): LocalVariable | null {
  if (!isRecord(raw)) return null;
  const name = str(raw.name).trim();
  if (!name) return null;
  const section = LOCAL_SECTIONS.includes(raw.section as LocalVarSection) ? (raw.section as LocalVarSection) : 'VAR';
  return {
    id: str(raw.id) || `var-${index + 1}`,
    name,
    section,
    type: str(raw.type, 'BOOL').toUpperCase(),
    array: normalizeArray(raw.array),
    initial: typeof raw.initial === 'number' || typeof raw.initial === 'boolean' ? raw.initial : undefined,
    comment: typeof raw.comment === 'string' ? raw.comment : undefined,
  };
}

export function normalizeUdtDefs(raw: unknown): UdtDef[] {
  if (!Array.isArray(raw)) return [];
  const defs: UdtDef[] = [];
  raw.forEach((entry, index) => {
    if (!isRecord(entry)) return;
    const name = str(entry.name).trim().toUpperCase();
    if (!name) return;
    const fields: UdtFieldDef[] = Array.isArray(entry.fields)
      ? entry.fields
          .map((field, fieldIndex): UdtFieldDef | null => {
            if (!isRecord(field)) return null;
            const fieldName = str(field.name).trim().toUpperCase();
            if (!fieldName) return null;
            return {
              id: str(field.id) || `field-${index + 1}-${fieldIndex + 1}`,
              name: fieldName,
              type: str(field.type, 'BOOL').trim().toUpperCase(),
              array: normalizeArray(field.array),
              comment: typeof field.comment === 'string' ? field.comment : undefined,
            } satisfies UdtFieldDef;
          })
          .filter((field): field is UdtFieldDef => field !== null)
      : [];
    defs.push({
      id: str(entry.id) || `udt-${index + 1}`,
      name,
      fields,
      comment: typeof entry.comment === 'string' ? entry.comment : undefined,
    });
  });
  return defs;
}

/** 库依赖：只保留 {name, version} 字符串对 */
function normalizeDependencies(raw: unknown): LibraryDependency[] {
  if (!Array.isArray(raw)) return [];
  const out: LibraryDependency[] = [];
  raw.forEach((entry) => {
    if (!isRecord(entry)) return;
    const name = str(entry.name).trim();
    if (!name) return;
    if (out.some((item) => item.name.toUpperCase() === name.toUpperCase())) return;
    out.push({ name, version: str(entry.version, '0.0.0').trim() || '0.0.0' });
  });
  return out;
}

/**
 * 项目引用的库列表（v3.x 增量字段）。
 * 未知字段忽略、缺失字段补默认；`resolved` 缺失时按 true 处理（旧文件没有这个概念）。
 */
function normalizeLibraries(raw: unknown): ProjectLibraryRef[] {
  if (!Array.isArray(raw)) return [];
  const refs: ProjectLibraryRef[] = [];
  raw.forEach((entry) => {
    if (!isRecord(entry)) return;
    const name = str(entry.name).trim();
    if (!name) return;
    if (refs.some((item) => item.name.toUpperCase() === name.toUpperCase())) return;
    const strings = (value: unknown): string[] =>
      Array.isArray(value) ? value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean) : [];
    refs.push({
      name,
      version: str(entry.version, '0.0.0').trim() || '0.0.0',
      hash: str(entry.hash, '').trim(),
      fbTypes: strings(entry.fbTypes),
      udts: strings(entry.udts),
      dependencies: normalizeDependencies(entry.dependencies),
      resolved: entry.resolved !== false,
      source:
        entry.source === 'import' || entry.source === 'builtin-sample' || entry.source === 'project-export'
          ? entry.source
          : undefined,
    });
  });
  return refs;
}

function normalizePou(raw: unknown, index: number): Pou | null {
  if (!isRecord(raw)) return null;
  const kind: PouKind =
    raw.kind === 'FUNCTION_BLOCK' || raw.kind === 'FUNCTION' || raw.kind === 'PROGRAM' ? raw.kind : 'PROGRAM';
  const name = str(raw.name).trim() || (index === 0 ? MAIN_POU_NAME : `POU_${index + 1}`);
  const variables = Array.isArray(raw.variables)
    ? raw.variables.map((variable, varIndex) => normalizeLocalVariable(variable, varIndex)).filter((v): v is LocalVariable => v !== null)
    : [];
  const rungs = Array.isArray(raw.rungs)
    ? raw.rungs.map((rung, rungIndex) => normalizeRung(rung, rungIndex)).filter((rung): rung is Rung => rung !== null)
    : [];
  return {
    id: str(raw.id) || (index === 0 ? MAIN_POU_ID : createId('pou')),
    name,
    kind: index === 0 ? 'PROGRAM' : kind,
    returnType: str(raw.returnType) ? (str(raw.returnType).toUpperCase() as Pou['returnType']) : undefined,
    variables,
    rungs,
    bodyKind: raw.bodyKind === 'st' ? 'st' : 'ld',
    stCode: typeof raw.stCode === 'string' ? raw.stCode : undefined,
    comment: typeof raw.comment === 'string' ? raw.comment : undefined,
  };
}

/**
 * 导入 JSON 的结构校验（手写，不引 zod）。
 * 校验失败返回可读错误，调用方给 Toast 提示，不允许崩溃。
 *
 * v3：`pous` 缺失时按「单个 PROGRAM MAIN」补齐（旧文件 / 旧 localStorage 自动迁移），
 * 并且 `project.rungs` 始终是 MAIN 的梯级镜像。
 */
export function validateProject(raw: unknown): ValidationResult {
  if (!isRecord(raw)) {
    return { ok: false, error: '文件内容不是合法的 JSON 对象' };
  }
  if (!Array.isArray(raw.rungs) || !Array.isArray(raw.variables)) {
    return { ok: false, error: '缺少 rungs 或 variables 字段' };
  }

  const rungs = raw.rungs.map((rung, index) => normalizeRung(rung, index)).filter((rung): rung is Rung => rung !== null);
  const variables = raw.variables
    .map((variable) => normalizeVariable(variable))
    .filter((variable): variable is Variable => variable !== null);

  const declaredStMain =
    Array.isArray(raw.pous) && raw.pous.length > 0 && isRecord(raw.pous[0]) && raw.pous[0].bodyKind === 'st';
  if (rungs.length === 0 && !declaredStMain) {
    return { ok: false, error: '项目中没有任何有效梯级' };
  }
  if (variables.length === 0) {
    return { ok: false, error: '项目中没有任何有效变量' };
  }

  const pous: Pou[] = Array.isArray(raw.pous)
    ? raw.pous.map((pou, index) => normalizePou(pou, index)).filter((pou): pou is Pou => pou !== null)
    : [];
  if (pous.length === 0) {
    pous.push({ id: MAIN_POU_ID, name: MAIN_POU_NAME, kind: 'PROGRAM', variables: [], rungs });
  } else {
    pous[0] = { ...pous[0], kind: 'PROGRAM', rungs };
    // 第一个 POU 必须是 MAIN：旧文件里可能叫别的名字
    if (!pous[0].name) pous[0] = { ...pous[0], name: MAIN_POU_NAME };
  }

  const now = nowIso();
  const project: LadderProject = {
    schemaVersion: typeof raw.schemaVersion === 'number' ? raw.schemaVersion : PROJECT_SCHEMA_VERSION,
    id: typeof raw.id === 'string' && raw.id ? raw.id : createId('project'),
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : '导入项目',
    description: typeof raw.description === 'string' ? raw.description : '',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now,
    updatedAt: now,
    rungs: pous[0].rungs,
    variables,
    meta: isRecord(raw.meta) ? (raw.meta as LadderProject['meta']) : {},
    pous,
    types: normalizeUdtDefs(raw.types),
    libraries: normalizeLibraries(raw.libraries),
  };

  return { ok: true, project };
}
