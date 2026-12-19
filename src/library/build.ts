/**
 * 从当前项目导出一个功能块库。
 *
 * 导出内容 = 选中的 FUNCTION_BLOCK（定义 + 梯形图体 / ST 体）+ 全部项目 UDT。
 * 依赖推导：FB 里引用到的**其它自定义 FB 类型**，若它也来自某个已安装库且没被打包进本库，
 * 就记一条 `{name, version}` 依赖；若既不在本库、也不属于任何已安装库，则给出警告（不阻断导出，
 * 但安装方会看到"依赖缺失"，编译诊断 W8001 也会点出）。
 *
 * 纯函数：不读 localStorage、不取时间（createdAt 由调用方传入），可在 Node 里测。
 */
import type {
  InstalledLibrary,
  LadderProject,
  LibraryDependency,
  LibraryFbDef,
  LibraryFile,
  LibraryUdtDef,
  LocalVariable,
  Pou,
  Rung,
} from '../types';
import { LIBRARY_FORMAT_VERSION, LIBRARY_KIND } from '../types/library';
import { isBuiltinFbType, isElementaryType } from '../fblib';
import { getPous } from '../project/pous';
import { libraryContentHash } from './hash';
import { isValidVersion } from './version';

export const LIBRARY_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;

export interface BuildLibraryOptions {
  project: LadderProject;
  name: string;
  version: string;
  description?: string;
  /** 打包哪些 FB；缺省 = 项目内全部 FUNCTION_BLOCK */
  fbNames?: string[];
  /** 已安装库（用于推导依赖版本） */
  installed?: InstalledLibrary[];
  /** 导出时间（ISO）；缺省不写，保证纯函数 */
  createdAt?: string;
}

export interface BuiltLibrary {
  library: LibraryFile;
  /** 不阻断导出、但必须让用户看到的问题 */
  warnings: string[];
}

function cloneVariable(variable: LocalVariable, index: number): LocalVariable {
  return {
    ...variable,
    id: `v${index + 1}`,
    array: variable.array ? { ...variable.array } : undefined,
  };
}

function cloneRung(rung: Rung, index: number): Rung {
  return {
    ...rung,
    id: `r${index + 1}`,
    elements: rung.elements.map((element, elementIndex) => ({
      ...element,
      id: `e${elementIndex + 1}`,
      counter: element.counter ? { ...element.counter } : undefined,
      compare: element.compare ? { ...element.compare } : undefined,
      math: element.math ? { ...element.math } : undefined,
      pid: element.pid ? { ...element.pid } : undefined,
      call: element.call
        ? {
            ...element.call,
            inputs: { ...element.call.inputs },
            outputs: { ...element.call.outputs },
          }
        : undefined,
      interlock: element.interlock ? { ...element.interlock } : undefined,
    })),
  };
}

/** 把一个 FUNCTION_BLOCK POU 转成库定义 */
export function toLibraryFbDef(pou: Pou): LibraryFbDef {
  return {
    name: pou.name,
    comment: pou.comment,
    variables: pou.variables.map(cloneVariable),
    rungs: pou.rungs.map(cloneRung),
    bodyKind: pou.bodyKind === 'st' ? 'st' : 'ld',
    stCode: pou.bodyKind === 'st' ? pou.stCode ?? '' : undefined,
    returnType: pou.returnType,
  };
}

/** 收集一个 FB 定义里引用到的自定义 FB 类型（大写，去重） */
export function referencedFbTypes(def: LibraryFbDef): string[] {
  const names = new Set<string>();
  def.variables.forEach((variable) => {
    const type = variable.type.trim().toUpperCase();
    if (!type || isElementaryType(type) || isBuiltinFbType(type)) return;
    names.add(type);
  });
  def.rungs.forEach((rung) => {
    rung.elements.forEach((element) => {
      if (element.kind !== 'CALL' || !element.call) return;
      const type = element.call.fbType.trim().toUpperCase();
      if (!type || isBuiltinFbType(type)) return;
      names.add(type);
    });
  });
  return [...names];
}

/** 收集一个 FB 定义里引用到的 UDT 名称（大写，去重） */
export function referencedUdtTypes(def: LibraryFbDef, udtNames: Set<string>): string[] {
  const names = new Set<string>();
  def.variables.forEach((variable) => {
    const type = variable.type.trim().toUpperCase();
    if (udtNames.has(type)) names.add(type);
  });
  return [...names];
}

/**
 * 推导依赖：引用到的自定义 FB 型若不随本库打包，就必须来自其它已安装库。
 * 返回依赖列表 + 未找到来源的类型名（后者只警告）。
 */
function resolveDependencies(
  defs: LibraryFbDef[],
  includedFbNames: Set<string>,
  installed: InstalledLibrary[],
  selfName: string,
): { dependencies: LibraryDependency[]; missing: string[] } {
  const dependencies = new Map<string, LibraryDependency>();
  const missing = new Set<string>();
  defs.forEach((def) => {
    referencedFbTypes(def).forEach((type) => {
      if (includedFbNames.has(type)) return;
      const owner = installed.find(
        (library) =>
          library.name.toUpperCase() !== selfName.toUpperCase() &&
          library.fbTypes.some((fb) => fb.name.toUpperCase() === type),
      );
      if (owner) {
        dependencies.set(owner.name.toUpperCase(), { name: owner.name, version: owner.version });
        return;
      }
      missing.add(type);
    });
  });
  return { dependencies: [...dependencies.values()], missing: [...missing] };
}

/** 构建库文件；名称 / 版本不合法时抛错（调用方负责提示） */
export function buildLibrary(options: BuildLibraryOptions): BuiltLibrary {
  const name = options.name.trim();
  const version = options.version.trim();
  if (!LIBRARY_NAME_PATTERN.test(name)) {
    throw new Error('库名不合法：需以字母开头，只含字母 / 数字 / 下划线 / 连字符，最长 40 字符');
  }
  if (!isValidVersion(version)) {
    throw new Error('版本号不合法：需为 语义化版本 X.Y.Z（例如 1.0.0）');
  }
  const pous = getPous(options.project);
  const fbs = pous.filter((pou) => pou.kind === 'FUNCTION_BLOCK');
  if (fbs.length === 0) {
    throw new Error('当前项目没有 FUNCTION_BLOCK，无法导出功能块库');
  }
  const wanted = options.fbNames && options.fbNames.length > 0 ? new Set(options.fbNames.map((item) => item.toUpperCase())) : null;
  const selected = fbs.filter((pou) => (wanted ? wanted.has(pou.name.toUpperCase()) : true));
  if (selected.length === 0) {
    throw new Error('未选择任何功能块，无法导出');
  }
  const fbTypes = selected.map(toLibraryFbDef);
  const udts: LibraryUdtDef[] = (options.project.types ?? []).map((def) => ({
    name: def.name,
    comment: def.comment,
    fields: def.fields.map((field) => ({ ...field, id: `f-${field.name}` })),
  }));
  const included = new Set(fbTypes.map((def) => def.name.toUpperCase()));
  const { dependencies, missing } = resolveDependencies(fbTypes, included, options.installed ?? [], name);
  const warnings: string[] = [];
  if (missing.length > 0) {
    warnings.push(
      `以下自定义 FB 类型既不在本库、也不属于任何已安装库：${missing.join(', ')}。安装方会看到"依赖缺失"并在编译时收到 W8001 诊断。`,
    );
  }
  const library: LibraryFile = {
    kind: LIBRARY_KIND,
    formatVersion: LIBRARY_FORMAT_VERSION,
    name,
    version,
    description: options.description?.trim() || undefined,
    createdAt: options.createdAt,
    dependencies,
    fbTypes,
    udts,
    hash: libraryContentHash({ name, version, dependencies, fbTypes, udts }),
  };
  return { library, warnings };
}

/** 把项目当前内容折算成"库指纹"，用于安装后判断定义是否被改过 */
export function projectLibraryDefs(
  project: LadderProject,
  fbNames: string[],
  udtNames: string[],
): { fbTypes: LibraryFbDef[]; udts: LibraryUdtDef[]; missingFb: string[]; missingUdt: string[] } {
  const pous = getPous(project);
  const fbTypes: LibraryFbDef[] = [];
  const missingFb: string[] = [];
  fbNames.forEach((name) => {
    const pou = pous.find((item) => item.kind === 'FUNCTION_BLOCK' && item.name.toUpperCase() === name.toUpperCase());
    if (pou) fbTypes.push(toLibraryFbDef(pou));
    else missingFb.push(name);
  });
  const defs = project.types ?? [];
  const udts: LibraryUdtDef[] = [];
  const missingUdt: string[] = [];
  udtNames.forEach((name) => {
    const def = defs.find((item) => item.name.toUpperCase() === name.toUpperCase());
    if (def) udts.push({ name: def.name, comment: def.comment, fields: def.fields.map((field) => ({ ...field })) });
    else missingUdt.push(name);
  });
  return { fbTypes, udts, missingFb, missingUdt };
}
