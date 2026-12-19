/**
 * 功能块库文件格式（v1）。
 *
 * 设计约束（docs/compiler-and-instruction-set.md §7.2）：
 * - 库文件是**可读 JSON**，一个文件 = 一个库（`kind: laddermind-library`）；
 * - 库内容只有两类定义：FUNCTION_BLOCK（含梯形图体 / ST 体）与 UDT（TYPE）；
 * - 版本号是语义化版本字符串（`1.2.3`），内容指纹 `hash` 覆盖除 `hash` / `createdAt`
 *   以外的全部字段，用于判断"同名同版本但内容不同"的冲突；
 * - 依赖只记录"库名 + 版本"，不内联依赖内容：安装时从本地库列表递归解析，
 *   缺失依赖不阻断安装，但在库列表与编译诊断里明确标出。
 *
 * 不实现的部分（诚实的边界）：库不做命名空间隔离、不做跨库同名类型解析，
 * 同名 FB / UDT 一律按"后者覆盖前者"合并，冲突在导入前用对话框确认。
 */
import type { LocalVariable, PouBodyKind, Rung, UdtFieldDef } from './project';

/** 库文件格式版本（结构变化时 +1） */
export const LIBRARY_FORMAT_VERSION = 1;

export const LIBRARY_KIND = 'laddermind-library';
export const LIBRARY_BUNDLE_KIND = 'laddermind-library-bundle';

/** 库里的一个功能块定义（不含项目内 id，安装时重新分配） */
export interface LibraryFbDef {
  name: string;
  comment?: string;
  variables: LocalVariable[];
  rungs: Rung[];
  bodyKind?: PouBodyKind;
  stCode?: string;
  returnType?: string;
}

/** 库里的一个 UDT 定义 */
export interface LibraryUdtDef {
  name: string;
  fields: UdtFieldDef[];
  comment?: string;
}

/** 库依赖：库名 + 版本 */
export interface LibraryDependency {
  name: string;
  version: string;
}

/** 单个库文件 */
export interface LibraryFile {
  kind: typeof LIBRARY_KIND;
  formatVersion: number;
  name: string;
  version: string;
  description?: string;
  createdAt?: string;
  dependencies: LibraryDependency[];
  fbTypes: LibraryFbDef[];
  udts: LibraryUdtDef[];
  /** 内容指纹（不含 hash / createdAt） */
  hash: string;
}

/** 批量导出文件：一个文件装多个库 */
export interface LibraryBundleFile {
  kind: typeof LIBRARY_BUNDLE_KIND;
  formatVersion: number;
  createdAt: string;
  libraries: LibraryFile[];
}

/** 本地库来源：从当前项目导出 / 外部文件导入 / 内置示例 */
export type LibrarySource = 'project-export' | 'import' | 'builtin-sample';

/** 已安装的库（= 库文件 + 本地元信息） */
export interface InstalledLibrary extends LibraryFile {
  source: LibrarySource;
  installedAt: string;
}

/** 项目里记录的库引用（`project.libraries`） */
export interface ProjectLibraryRef {
  name: string;
  /** 项目期望的版本（安装时记录的版本） */
  version: string;
  /** 安装时记录的库内容指纹 */
  hash: string;
  /** 该库提供的 FB 名称（用于编译期检查定义是否还在） */
  fbTypes: string[];
  /** 该库提供的 UDT 名称 */
  udts: string[];
  dependencies: LibraryDependency[];
  /** 安装时依赖是否全部就绪（false 时编译给出 W7010） */
  resolved: boolean;
  source?: LibrarySource;
}
