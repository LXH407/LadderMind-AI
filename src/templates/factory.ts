import type {
  CallSpec,
  CompareSpec,
  CounterSpec,
  ElementKind,
  LadderElement,
  LadderProject,
  MathSpec,
  PidSpec,
  Rung,
  Variable,
  VariableOrigin,
  VariableType,
  RemoteValueState,
} from '../types';
import { PROJECT_SCHEMA_VERSION } from '../types/project';
import { normalizeAddress, parseArea } from '../utils/address';
import { nowIso } from '../utils/time';

/** 元件配置 */
export interface ElementSpec {
  kind: ElementKind;
  address: string;
  label?: string;
  presetMs?: number;
  /** TONR 复位输入 */
  resetInput?: string;
  /** 互锁组标记，用于规则检查与梯形图着色 */
  group?: string;
  /** 并联分组：同组连续元件构成并联支路 */
  parallelGroup?: string;
  /** 并联支路编号：同组同号元件在支路内串联 */
  parallelBranch?: number;
  /** 互锁标注（kind === 'INTERLOCK'） */
  interlock?: { targetAddress: string; note: string };
  /** 计数器参数（CTU / CTD / CTUD） */
  counter?: CounterSpec;
  /** 比较触点参数（CMP） */
  compare?: CompareSpec;
  /** 运算块参数（MATH） */
  math?: MathSpec;
  /** PID 参数（PID） */
  pid?: PidSpec;
  /** 功能块调用参数（CALL）：实例名 + FB 类型 + 引脚绑定 */
  call?: CallSpec;
  comment?: string;
}

/** 梯级配置 */
export interface RungSpec {
  comment: string;
  elements: ElementSpec[];
  disabled?: boolean;
}

/** 变量表初值配置 */
export interface VariableSpec {
  address: string;
  name: string;
  type?: VariableType;
  /** 一维数组上下界（可选） */
  array?: { lower: number; upper: number };
  initial?: boolean | number;
  presetMs?: number;
  origin?: VariableOrigin;
  monitored?: boolean;
  forced?: boolean;
  remoteState?: RemoteValueState;
  comment?: string;
}

export interface ProjectSpec {
  id: string;
  name: string;
  description: string;
  templateId: string;
  tags?: string[];
  intentionalErrors?: boolean;
  rungs: RungSpec[];
  variables: VariableSpec[];
}

function deriveType(spec: VariableSpec, address: string): VariableType {
  if (spec.type) return spec.type;
  if (spec.presetMs !== undefined || address.startsWith('T')) return 'TIMER';
  return 'BOOL';
}

/**
 * 由配置生成完整的 LadderProject。
 * 所有 id 与 order 在此统一生成，模板文件只写「梯级 + 变量初值」的声明式配置。
 */
export function buildProject(spec: ProjectSpec): LadderProject {
  const now = nowIso();

  const rungs: Rung[] = spec.rungs.map((rungSpec, rungIndex) => {
    const rungId = `${spec.templateId}-r${rungIndex + 1}`;
    const elements: LadderElement[] = rungSpec.elements.map((elementSpec, elementIndex) => ({
      id: `${rungId}-e${elementIndex + 1}`,
      kind: elementSpec.kind,
      // 模板允许写 X0 或 I0.0，统一落成规范地址（X0）
      address: normalizeAddress(elementSpec.address).normalized || elementSpec.address.toUpperCase(),
      label: elementSpec.label,
      presetMs: elementSpec.presetMs,
      resetInput: elementSpec.resetInput,
      group: elementSpec.group,
      parallelGroup: elementSpec.parallelGroup,
      parallelBranch: elementSpec.parallelBranch,
      interlock: elementSpec.interlock,
      counter: elementSpec.counter,
      compare: elementSpec.compare,
      math: elementSpec.math,
      pid: elementSpec.pid,
      call: elementSpec.call,
      comment: elementSpec.comment,
    }));
    return {
      id: rungId,
      order: rungIndex + 1,
      comment: rungSpec.comment,
      elements,
      disabled: rungSpec.disabled,
    };
  });

  const variables: Variable[] = spec.variables.map((variableSpec) => {
    const address = normalizeAddress(variableSpec.address).normalized || variableSpec.address.toUpperCase();
    const area = parseArea(address) ?? 'M';
    const type = deriveType(variableSpec, address);
    const initialValue = variableSpec.initial ?? (type === 'BOOL' ? false : 0);
    return {
      id: `${spec.templateId}-v-${address.toLowerCase()}`,
      address,
      area,
      name: variableSpec.name,
      type,
      array: variableSpec.array,
      value: initialValue,
      presetMs: variableSpec.presetMs,
      origin: variableSpec.origin ?? 'template',
      monitored: variableSpec.monitored ?? area === 'Y',
      forced: variableSpec.forced ?? false,
      remoteState: variableSpec.remoteState ?? (area === 'X' || area === 'Y' ? 'writable' : 'readonly'),
      comment: variableSpec.comment,
    };
  });

  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    id: `project-${spec.templateId}`,
    name: spec.name,
    description: spec.description,
    createdAt: now,
    updatedAt: now,
    rungs,
    variables,
    meta: {
      templateId: spec.templateId,
      tags: spec.tags ?? [],
      intentionalErrors: spec.intentionalErrors ?? false,
      addressConvention: 'iec',
      author: 'LadderMind AI 示例库',
    },
  };
}
