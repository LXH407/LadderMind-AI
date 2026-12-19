/**
 * 库文件解析与校验（导入边界：所有字段都可能来自外部文件）。
 *
 * 原则：**能明确报错就不猜**——结构错误、名称非法、版本非法直接拒绝；
 * 内容指纹缺失 / 不一致不拒绝，但按实际内容重算并给出警告（外部工具可能手工改过文件）。
 * 只接受三段式语义化版本，不做"容错解析"的假兼容。
 */
import type {
  LibraryBundleFile,
  LibraryDependency,
  LibraryFbDef,
  LibraryFile,
  LibraryUdtDef,
  LocalVariable,
  PouBodyKind,
  Rung,
} from '../types';
import { LIBRARY_BUNDLE_KIND, LIBRARY_FORMAT_VERSION, LIBRARY_KIND } from '../types/library';
import { normalizeLocalVariable, normalizeRung, normalizeUdtDefs } from '../utils/validate';
import { libraryContentHash, libraryFileHash } from './hash';
import { isValidVersion } from './version';
import { LIBRARY_NAME_PATTERN } from './build';

const FB_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;

export interface ParseOk<T> {
  ok: true;
  value: T;
  warnings: string[];
}

export interface ParseFail {
  ok: false;
  error: string;
}

export type ParseResult<T> = ParseOk<T> | ParseFail;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function parseDependencies(raw: unknown): LibraryDependency[] {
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

/** 单个 FB 定义校验：名称非法 / 无变量 / 无梯级 都按结构错误处理 */
function parseFbDef(raw: unknown, index: number): ParseResult<LibraryFbDef> {
  if (!isRecord(raw)) return { ok: false, error: `fbTypes[${index}] 不是对象` };
  const name = str(raw.name).trim();
  if (!FB_NAME_PATTERN.test(name)) {
    return { ok: false, error: `fbTypes[${index}].name 不合法：${name || '(空)'}（需字母或下划线开头，只含字母 / 数字 / 下划线）` };
  }
  const variables: LocalVariable[] = Array.isArray(raw.variables)
    ? raw.variables
        .map((variable, varIndex) => normalizeLocalVariable(variable, varIndex))
        .filter((variable): variable is LocalVariable => variable !== null)
    : [];
  const rungs: Rung[] = Array.isArray(raw.rungs)
    ? raw.rungs.map((rung, rungIndex) => normalizeRung(rung, rungIndex)).filter((rung): rung is Rung => rung !== null)
    : [];
  const bodyKind: PouBodyKind = raw.bodyKind === 'st' ? 'st' : 'ld';
  const stCode = typeof raw.stCode === 'string' ? raw.stCode : undefined;
  if (bodyKind === 'ld' && rungs.length === 0) {
    return { ok: false, error: `fbTypes[${index}]（${name}）是梯形图体但没有任何梯级` };
  }
  if (bodyKind === 'st' && !stCode?.trim()) {
    return { ok: false, error: `fbTypes[${index}]（${name}）声明为 ST 体但没有 stCode` };
  }
  return {
    ok: true,
    value: {
      name,
      comment: typeof raw.comment === 'string' ? raw.comment : undefined,
      variables,
      rungs,
      bodyKind,
      stCode,
      returnType: str(raw.returnType) ? str(raw.returnType).toUpperCase() : undefined,
    },
    warnings: [],
  };
}

/** 单个库文件校验（不做依赖解析） */
export function parseLibrary(raw: unknown): ParseResult<LibraryFile> {
  if (!isRecord(raw)) return { ok: false, error: '库文件内容不是 JSON 对象' };
  if (raw.kind !== LIBRARY_KIND) {
    return { ok: false, error: `不是 LadderMind 库文件（kind=${String(raw.kind)}，应为 ${LIBRARY_KIND}）` };
  }
  const formatVersion = typeof raw.formatVersion === 'number' ? raw.formatVersion : 0;
  if (formatVersion <= 0 || formatVersion > LIBRARY_FORMAT_VERSION) {
    return {
      ok: false,
      error: `库格式版本 ${formatVersion} 不受支持（当前支持 1..${LIBRARY_FORMAT_VERSION}）`,
    };
  }
  const name = str(raw.name).trim();
  if (!LIBRARY_NAME_PATTERN.test(name)) {
    return { ok: false, error: `库名不合法：${name || '(空)'}（需字母开头，只含字母 / 数字 / 下划线 / 连字符）` };
  }
  const version = str(raw.version).trim();
  if (!isValidVersion(version)) {
    return { ok: false, error: `库版本号不合法：${version || '(空)'}（需 X.Y.Z）` };
  }
  const warnings: string[] = [];
  if (!Array.isArray(raw.fbTypes)) return { ok: false, error: '缺少 fbTypes 数组' };
  const byName = new Map<string, LibraryFbDef>();
  for (let index = 0; index < raw.fbTypes.length; index += 1) {
    const parsed = parseFbDef(raw.fbTypes[index], index);
    if (!parsed.ok) return parsed;
    const def = parsed.value;
    const key = def.name.toUpperCase();
    if (byName.has(key)) warnings.push(`fbTypes 里 ${def.name} 重复出现，保留最后一个定义`);
    byName.set(key, def);
  }
  const fbTypes = [...byName.values()];
  if (fbTypes.length === 0) return { ok: false, error: '库文件里没有任何功能块定义' };
  const udts: LibraryUdtDef[] = Array.isArray(raw.udts) ? normalizeUdtDefs(raw.udts).map((def) => ({ name: def.name, comment: def.comment, fields: def.fields })) : [];
  const dependencies = parseDependencies(raw.dependencies);
  const declaredHash = str(raw.hash).trim();
  const content = {
    kind: LIBRARY_KIND as typeof LIBRARY_KIND,
    formatVersion: LIBRARY_FORMAT_VERSION,
    name,
    version,
    description: typeof raw.description === 'string' ? raw.description : undefined,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : undefined,
    dependencies,
    fbTypes,
    udts,
    hash: declaredHash,
  };
  const actual = libraryContentHash({ name, version, dependencies, fbTypes, udts });
  if (!declaredHash) {
    warnings.push('库文件没有内容指纹，已按实际内容补算');
  } else if (declaredHash !== actual) {
    warnings.push(`库文件内容指纹与声明不一致（声明 ${declaredHash}，实际 ${actual}），已按实际内容重算`);
  }
  return { ok: true, value: { ...content, hash: actual }, warnings };
}

/** 批量库文件校验 */
export function parseLibraryBundle(raw: unknown): ParseResult<LibraryFile[]> {
  if (!isRecord(raw)) return { ok: false, error: '文件内容不是 JSON 对象' };
  if (raw.kind !== LIBRARY_BUNDLE_KIND) {
    return { ok: false, error: `不是库合集文件（kind=${String(raw.kind)}）` };
  }
  if (!Array.isArray(raw.libraries) || raw.libraries.length === 0) {
    return { ok: false, error: '库合集里没有任何库' };
  }
  const libraries: LibraryFile[] = [];
  const warnings: string[] = [];
  for (const entry of raw.libraries) {
    const parsed = parseLibrary(entry);
    if (!parsed.ok) return parsed;
    warnings.push(...parsed.warnings.map((warning) => `${parsed.value.name}: ${warning}`));
    libraries.push(parsed.value);
  }
  return { ok: true, value: libraries, warnings };
}

/** 文本 → 库或库合集（自动识别 kind） */
export function parseLibraryText(text: string): ParseResult<LibraryFile[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: '文件不是合法 JSON' };
  }
  if (isRecord(raw) && raw.kind === LIBRARY_BUNDLE_KIND) return parseLibraryBundle(raw);
  const single = parseLibrary(raw);
  if (!single.ok) return single;
  return { ok: true, value: [single.value], warnings: single.warnings };
}

/** 构造批量导出文件 */
export function buildLibraryBundle(libraries: LibraryFile[], createdAt: string): LibraryBundleFile {
  return {
    kind: LIBRARY_BUNDLE_KIND,
    formatVersion: LIBRARY_FORMAT_VERSION,
    createdAt,
    libraries: libraries.map((library) => ({ ...library, hash: libraryFileHash(library) })),
  };
}
