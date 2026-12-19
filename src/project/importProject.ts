/**
 * 项目 JSON 导入（阶段 5）。
 *
 * 设计原则（docs/design.md §13.5 验收点 2~4）：
 * - **失败不破坏当前项目**：只有全部校验通过才返回 project，调用方再决定是否替换；
 * - **未知字段容忍**：多余字段直接忽略，不报错；
 * - **缺字段给默认**：name / description / meta / 时间戳等由 validateProject 补默认；
 * - **错误给可读提示**：错误精确到字段路径（如 `rungs[2].elements[0].kind`）。
 */
import type { LadderProject } from '../types';
import { PROJECT_SCHEMA_VERSION } from '../types';
import { normalizeAddress } from '../utils/address';
import { validateProject } from '../utils/validate';
import { isFutureVersion, migrateDocument } from './migrations';
import { PROJECT_FILE_KIND, PROJECT_FILE_SCHEMA_VERSION } from './schema';

/** 项目 JSON 的体积上限：正常项目 < 200KB，2MB 足够兜底且防止误传大文件卡死 */
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

export type ImportProjectResult =
  | { ok: true; project: LadderProject; migratedFrom?: number; warnings: string[] }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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

/** 必须携带位地址的元件（其余元件允许局部符号 / 空地址） */
const ADDRESS_REQUIRED = new Set(['NO', 'NC', 'COIL', 'SET', 'RESET']);

/** 定时器 / 计数器 / PID 允许局部符号（FB 体内的实例名） */
const SYMBOL_ADDRESS_ALLOWED = new Set(['TON', 'TOF', 'TP', 'TONR', 'CTU', 'CTD', 'CTUD', 'PID']);

function checkElements(rungs: unknown[], prefix: string): string | undefined {
  for (let i = 0; i < rungs.length; i += 1) {
    const rung = rungs[i];
    if (!isRecord(rung)) return `${prefix}[${i}] 不是对象`;
    if (!Array.isArray(rung.elements)) return `${prefix}[${i}].elements 不是数组`;
    for (let j = 0; j < rung.elements.length; j += 1) {
      const element = rung.elements[j];
      if (!isRecord(element)) return `${prefix}[${i}].elements[${j}] 不是对象`;
      if (typeof element.kind !== 'string' || !ELEMENT_KINDS.has(element.kind)) {
        return `${prefix}[${i}].elements[${j}].kind「${String(element.kind)}」不是支持的元件类型（NO/NC/COIL/SET/RESET/TON/TOF/TP/TONR/CTU/CTD/CTUD/CMP/MATH/PID/CALL/INTERLOCK）`;
      }
      const address = typeof element.address === 'string' ? element.address.trim() : '';
      if (ADDRESS_REQUIRED.has(element.kind)) {
        if (!address) return `${prefix}[${i}].elements[${j}].address 缺失或不是字符串`;
        const check = normalizeAddress(address);
        if (!check.ok) {
          return `${prefix}[${i}].elements[${j}].address「${address}」不是合法地址：${check.error}`;
        }
      } else if (SYMBOL_ADDRESS_ALLOWED.has(element.kind)) {
        if (!address) return `${prefix}[${i}].elements[${j}].address 缺失（应为 T/C 地址或局部实例名）`;
        if (!normalizeAddress(address).ok && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(address)) {
          return `${prefix}[${i}].elements[${j}].address「${address}」既不是合法地址，也不是合法的局部变量名`;
        }
      }
      if (element.kind === 'CALL') {
        const call = element.call;
        if (!isRecord(call)) return `${prefix}[${i}].elements[${j}].call 缺失（调用元件需要实例名与 FB 类型）`;
        if (typeof call.instance !== 'string' || !call.instance.trim()) {
          return `${prefix}[${i}].elements[${j}].call.instance 缺失`;
        }
        if (typeof call.fbType !== 'string' || !call.fbType.trim()) {
          return `${prefix}[${i}].elements[${j}].call.fbType 缺失`;
        }
      }
    }
  }
  return undefined;
}

/** 结构校验：返回第一条可读错误（undefined 表示结构没问题） */
function checkStructure(project: Record<string, unknown>, variables: unknown): string | undefined {
  if (!Array.isArray(project.rungs)) {
    return '缺少 rungs 数组（项目梯级），文件可能不是 LadderMind 项目';
  }
  if (!Array.isArray(variables)) {
    return '缺少 variables 数组（变量表），文件可能不是 LadderMind 项目';
  }
  if (project.name !== undefined && typeof project.name !== 'string') {
    return 'name 字段必须是字符串';
  }
  if (project.description !== undefined && typeof project.description !== 'string') {
    return 'description 字段必须是字符串';
  }

  const rungError = checkElements(project.rungs, 'rungs');
  if (rungError) return rungError;

  // 多 POU（v4）：pous 必须是非空数组，pous[0] 恒为 PROGRAM
  if (project.pous !== undefined) {
    if (!Array.isArray(project.pous) || project.pous.length === 0) {
      return 'pous 字段必须是非空数组';
    }
    for (let i = 0; i < project.pous.length; i += 1) {
      const pou = project.pous[i];
      if (!isRecord(pou)) return `pous[${i}] 不是对象`;
      if (typeof pou.name !== 'string' || !pou.name.trim()) return `pous[${i}].name 缺失`;
      if (pou.kind !== undefined && !['PROGRAM', 'FUNCTION_BLOCK', 'FUNCTION'].includes(String(pou.kind))) {
        return `pous[${i}].kind「${String(pou.kind)}」不是 PROGRAM / FUNCTION_BLOCK / FUNCTION`;
      }
      if (!Array.isArray(pou.rungs)) return `pous[${i}].rungs 不是数组`;
      const nested = checkElements(pou.rungs, `pous[${i}].rungs`);
      if (nested) return nested;
      if (pou.variables !== undefined && !Array.isArray(pou.variables)) return `pous[${i}].variables 不是数组`;
    }
  }

  for (let k = 0; k < variables.length; k += 1) {
    const variable = variables[k];
    if (!isRecord(variable)) return `variables[${k}] 不是对象`;
    const check = normalizeAddress(typeof variable.address === 'string' ? variable.address : '');
    if (!check.ok) {
      return `variables[${k}].address「${String(variable.address)}」不是合法地址：${check.error}`;
    }
  }

  return undefined;
}

/** 校验并规范化一个已解析的 JSON 值 */
export function importProjectDocument(parsed: unknown): ImportProjectResult {
  if (!isRecord(parsed)) {
    return { ok: false, error: '文件内容必须是 JSON 对象（当前是数组或基本类型）' };
  }

  const kind = parsed.kind;
  if (typeof kind === 'string' && kind !== PROJECT_FILE_KIND) {
    return {
      ok: false,
      error: `kind 字段为「${kind}」，不是 LadderMind 项目文件（应为 ${PROJECT_FILE_KIND}）`,
    };
  }

  const rawVersion = parsed.schemaVersion;
  if (typeof rawVersion === 'number' && (!Number.isInteger(rawVersion) || rawVersion < 0)) {
    return { ok: false, error: `schemaVersion 字段不合法：${String(rawVersion)}（应为非负整数）` };
  }
  if (isFutureVersion(rawVersion)) {
    return {
      ok: false,
      error: `该文件由更高版本创建（schemaVersion ${String(rawVersion)}），当前仅支持 v${PROJECT_FILE_SCHEMA_VERSION}；请升级应用后再导入`,
    };
  }

  let document: Record<string, unknown>;
  let migratedFrom: number | undefined;
  try {
    const outcome = migrateDocument(parsed);
    document = outcome.document;
    migratedFrom = outcome.migratedFrom;
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '版本迁移失败' };
  }

  // 容忍两种情况：v2 信封（project 字段）与更早的扁平结构（根对象即项目）
  const projectRaw = isRecord(document.project) ? document.project : parsed;
  const variablesRaw = Array.isArray(projectRaw.variables)
    ? projectRaw.variables
    : Array.isArray(document.variables)
      ? document.variables
      : undefined;

  const structuralError = checkStructure(projectRaw, variablesRaw);
  if (structuralError) return { ok: false, error: structuralError };

  const result = validateProject({ ...projectRaw, variables: variablesRaw });
  if (!result.ok || !result.project) {
    return { ok: false, error: `项目内容校验失败：${result.error ?? '未知原因'}` };
  }

  const warnings: string[] = [];
  if (migratedFrom !== undefined) {
    warnings.push(`文件版本 v${migratedFrom} 已自动迁移到 v${PROJECT_FILE_SCHEMA_VERSION}`);
  }

  return {
    ok: true,
    project: { ...result.project, schemaVersion: PROJECT_SCHEMA_VERSION },
    migratedFrom,
    warnings,
  };
}

/** 从文本解析（纯函数，可直接在 Node 里测试） */
export function importProjectText(text: string): ImportProjectResult {
  if (!text.trim()) return { ok: false, error: '文件是空的' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : '';
    return { ok: false, error: `文件不是合法的 JSON${detail ? `（${detail}）` : ''}` };
  }
  return importProjectDocument(parsed);
}

/** 从用户选择的文件读取并解析 */
export async function readProjectFile(file: File): Promise<ImportProjectResult> {
  if (file.size > MAX_IMPORT_BYTES) {
    return { ok: false, error: `文件过大（${Math.round(file.size / 1024)}KB），项目 JSON 应小于 1MB` };
  }
  try {
    const text = await file.text();
    return importProjectText(text);
  } catch {
    return { ok: false, error: '文件读取失败，请确认文件未被其他程序占用' };
  }
}
