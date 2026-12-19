import type { LadderElement, LadderProject, Rung, Variable } from '../types';
import { PROJECT_SCHEMA_VERSION } from '../types/project';
import { normalizeAddress, parseArea } from './address';
import { createId } from './id';
import { nowIso } from './time';

export interface ValidationResult {
  ok: boolean;
  project?: LadderProject;
  error?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeElement(raw: unknown, rungId: string, index: number): LadderElement | null {
  if (!isRecord(raw)) return null;
  const kind = raw.kind;
  if (
    kind !== 'NO' &&
    kind !== 'NC' &&
    kind !== 'COIL' &&
    kind !== 'SET' &&
    kind !== 'RESET' &&
    kind !== 'TON' &&
    kind !== 'INTERLOCK'
  ) {
    return null;
  }
  const rawAddress = typeof raw.address === 'string' ? raw.address.trim() : '';
  const addressCheck = normalizeAddress(rawAddress);
  const address = addressCheck.ok ? addressCheck.normalized : rawAddress.toUpperCase();
  if (kind !== 'INTERLOCK' && !address) return null;
  const interlock = isRecord(raw.interlock)
    ? {
        targetAddress:
          typeof raw.interlock.targetAddress === 'string'
            ? normalizeAddress(raw.interlock.targetAddress).normalized || raw.interlock.targetAddress
            : '',
        note: typeof raw.interlock.note === 'string' ? raw.interlock.note : '',
      }
    : undefined;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `${rungId}-e${index + 1}`,
    kind,
    address,
    label: typeof raw.label === 'string' ? raw.label : undefined,
    presetMs: typeof raw.presetMs === 'number' ? raw.presetMs : undefined,
    group: typeof raw.group === 'string' ? raw.group : undefined,
    parallelGroup: typeof raw.parallelGroup === 'string' ? raw.parallelGroup : undefined,
    parallelBranch: typeof raw.parallelBranch === 'number' ? raw.parallelBranch : undefined,
    interlock,
    comment: typeof raw.comment === 'string' ? raw.comment : undefined,
  };
}

function normalizeRung(raw: unknown, index: number): Rung | null {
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

function normalizeVariable(raw: unknown): Variable | null {
  if (!isRecord(raw)) return null;
  const check = normalizeAddress(typeof raw.address === 'string' ? raw.address : '');
  if (!check.ok) return null;
  const address = check.normalized;
  const area = parseArea(address);
  if (!area) return null;
  const type = raw.type === 'TIMER' || raw.type === 'WORD' ? raw.type : 'BOOL';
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

/**
 * 导入 JSON 的结构校验（手写，不引 zod）。
 * 校验失败返回可读错误，调用方给 Toast 提示，不允许崩溃。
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

  if (rungs.length === 0) {
    return { ok: false, error: '项目中没有任何有效梯级' };
  }
  if (variables.length === 0) {
    return { ok: false, error: '项目中没有任何有效变量' };
  }

  const now = nowIso();
  const project: LadderProject = {
    schemaVersion: typeof raw.schemaVersion === 'number' ? raw.schemaVersion : PROJECT_SCHEMA_VERSION,
    id: typeof raw.id === 'string' && raw.id ? raw.id : createId('project'),
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : '导入项目',
    description: typeof raw.description === 'string' ? raw.description : '',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now,
    updatedAt: now,
    rungs,
    variables,
    meta: isRecord(raw.meta) ? (raw.meta as LadderProject['meta']) : {},
  };

  return { ok: true, project };
}
