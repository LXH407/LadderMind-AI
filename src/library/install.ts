/**
 * 库安装：把库文件里的 FB / UDT 合并进当前项目，并写一条 `project.libraries` 引用。
 *
 * 合并规则（docs/compiler-and-instruction-set.md §7.2）：
 * - FB 按名称（大小写不敏感）合并：项目里已有同名 FUNCTION_BLOCK 时**整体替换**定义
 *   （变量、梯级、体语言、ST 源码、注释），保留原 POU 的 `id`，因此已有 CALL 全部继续有效；
 * - UDT 按名称合并，同样整体替换；
 * - 同名但不是 FUNCTION_BLOCK（例如 PROJECT 叫这个名字）时拒绝安装，不做隐式类型转换；
 * - 安装会重新分配梯级 / 元件 id，避免与项目内已有 id 撞车（库里的 id 只在库文件内有效）。
 *
 * 库内容始终**复制进项目**：安装完删掉本地库列表，项目仍然可编译（只少一条版本记录）。
 */
import type {
  InstalledLibrary,
  LadderProject,
  LibraryDependency,
  LibraryFbDef,
  LibraryFile,
  LibrarySource,
  Pou,
  ProjectLibraryRef,
  Rung,
} from '../types';
import { getPous, withPous } from '../project/pous';
import { nowIso } from '../utils/time';
import { libraryFileHash } from './hash';

export interface InstallConflict {
  name: string;
  existing: InstalledLibrary;
  incoming: LibraryFile;
  /** version = 同名不同版本；content = 同名同版本但内容指纹不同 */
  reason: 'version' | 'content';
}

/** 本地库里是否已有同名库、且版本或内容不同 */
export function findConflict(libraries: InstalledLibrary[], incoming: LibraryFile): InstallConflict | null {
  const existing = libraries.find((library) => library.name.toUpperCase() === incoming.name.toUpperCase());
  if (!existing) return null;
  const hash = libraryFileHash(incoming);
  if (existing.version === incoming.version && existing.hash === hash) return null;
  return {
    name: existing.name,
    existing,
    incoming,
    reason: existing.version === incoming.version ? 'content' : 'version',
  };
}

/** 依赖是否全部就绪（同库名 + 同版本都在本地库列表里） */
export function resolveDependencies(
  dependencies: LibraryDependency[],
  libraries: InstalledLibrary[],
): { resolved: boolean; missing: LibraryDependency[] } {
  const missing = dependencies.filter(
    (dep) =>
      !libraries.some(
        (library) => library.name.toUpperCase() === dep.name.toUpperCase() && library.version === dep.version,
      ),
  );
  return { resolved: missing.length === 0, missing };
}

function rewriteRung(rung: Rung, prefix: string, index: number): Rung {
  return {
    ...rung,
    id: `${prefix}:r${index + 1}`,
    elements: rung.elements.map((element, elementIndex) => ({
      ...element,
      id: `${prefix}:r${index + 1}:e${elementIndex + 1}`,
      counter: element.counter ? { ...element.counter } : undefined,
      compare: element.compare ? { ...element.compare } : undefined,
      math: element.math ? { ...element.math } : undefined,
      pid: element.pid ? { ...element.pid } : undefined,
      call: element.call ? { ...element.call, inputs: { ...element.call.inputs }, outputs: { ...element.call.outputs } } : undefined,
      interlock: element.interlock ? { ...element.interlock } : undefined,
    })),
  };
}

/** 库里的 FB 定义 → 项目 POU（保留已有 id，重排梯级 / 元件 id） */
export function libraryFbToPou(def: LibraryFbDef, existingId: string | undefined, libraryName: string): Pou {
  const prefix = `lib:${libraryName}:${def.name}`;
  return {
    id: existingId ?? `pou:${libraryName}:${def.name}`,
    name: def.name,
    kind: 'FUNCTION_BLOCK',
    variables: def.variables.map((variable) => ({ ...variable, array: variable.array ? { ...variable.array } : undefined })),
    rungs: def.rungs.map((rung, index) => rewriteRung(rung, prefix, index)),
    bodyKind: def.bodyKind === 'st' ? 'st' : 'ld',
    stCode: def.stCode,
    returnType: (def.returnType as Pou['returnType']) ?? undefined,
    comment: def.comment,
  };
}

export interface ApplyLibraryResult {
  ok: true;
  project: LadderProject;
  ref: ProjectLibraryRef;
  added: string[];
  replaced: string[];
  resolved: boolean;
  missing: LibraryDependency[];
}

export interface ApplyLibraryFailure {
  ok: false;
  error: string;
}

/**
 * 把库合并进项目（纯函数）。`version` 允许覆盖（"另存为新版本"时用新版本号记录引用）。
 */
export function applyLibraryToProject(
  project: LadderProject,
  library: LibraryFile,
  installed: InstalledLibrary[],
  options: { version?: string; source?: LibrarySource } = {},
): ApplyLibraryResult | ApplyLibraryFailure {
  const version = options.version ?? library.version;
  const pous = [...getPous(project)];
  const added: string[] = [];
  const replaced: string[] = [];

  for (const def of library.fbTypes) {
    const index = pous.findIndex((pou) => pou.name.toUpperCase() === def.name.toUpperCase());
    if (index === 0) {
      return { ok: false, error: `库内 FB ${def.name} 与项目主程序 MAIN 同名，无法安装` };
    }
    if (index > 0) {
      const target = pous[index];
      if (target.kind !== 'FUNCTION_BLOCK') {
        return {
          ok: false,
          error: `库内 FB ${def.name} 与项目里的 ${target.kind}「${target.name}」同名，无法安装（请先改名）`,
        };
      }
      pous[index] = libraryFbToPou(def, target.id, library.name);
      replaced.push(def.name);
      continue;
    }
    pous.push(libraryFbToPou(def, undefined, library.name));
    added.push(def.name);
  }

  const udts = [...(project.types ?? [])];
  for (const def of library.udts) {
    const index = udts.findIndex((item) => item.name.toUpperCase() === def.name.toUpperCase());
    const next = {
      id: index >= 0 ? udts[index].id : `udt:${library.name}:${def.name}`,
      name: def.name,
      comment: def.comment,
      fields: def.fields.map((field) => ({ ...field, array: field.array ? { ...field.array } : undefined })),
    };
    if (index >= 0) {
      udts[index] = next;
      replaced.push(def.name);
    } else {
      udts.push(next);
      added.push(def.name);
    }
  }

  const realHash = libraryFileHash(library);
  const { resolved, missing } = resolveDependencies(library.dependencies, installed);
  const ref: ProjectLibraryRef = {
    name: library.name,
    version,
    hash: realHash,
    fbTypes: library.fbTypes.map((def) => def.name),
    udts: library.udts.map((def) => def.name),
    dependencies: library.dependencies.map((dep) => ({ ...dep })),
    resolved,
    source: options.source,
  };
  const libraries = [
    ...(project.libraries ?? []).filter((item) => item.name.toUpperCase() !== library.name.toUpperCase()),
    ref,
  ].sort((left, right) => left.name.localeCompare(right.name));

  const nextProject = withPous({ ...project, types: udts, libraries }, pous);
  return {
    ok: true,
    project: { ...nextProject, updatedAt: nowIso() },
    ref,
    added,
    replaced,
    resolved,
    missing,
  };
}

/** 已安装库记录（本地库列表的一行） */
export function toInstalledLibrary(
  library: LibraryFile,
  source: LibrarySource,
  options: { version?: string } = {},
): InstalledLibrary {
  const version = options.version ?? library.version;
  const normalised: LibraryFile = { ...library, version, hash: libraryFileHash({ ...library, version }) };
  return {
    ...normalised,
    source,
    installedAt: nowIso(),
  };
}
