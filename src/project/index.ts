/**
 * 项目 JSON 导入导出模块（阶段 5 新增）。
 *
 * 分层：
 * - `schema.ts`：文件结构 + 纯函数构造（buildProjectFile）；
 * - `migrations.ts`：版本迁移链（v0/v1 → v2）；
 * - `importProject.ts`：严格校验 + 可读错误（失败不破坏当前项目）；
 * - `exportProject.ts`：文件名规则 + 触发下载。
 */
export {
  APP_NAME,
  APP_VERSION,
  PROJECT_FILE_KIND,
  PROJECT_FILE_SCHEMA_VERSION,
  buildProjectFile,
  stripRuntimeVariable,
} from './schema';
export type { ExportedVariable, ProjectFileDocument, ProjectFileMetadata } from './schema';
export { FILE_MIGRATIONS, isFutureVersion, migrateDocument } from './migrations';
export type { FileMigration, MigrationOutcome } from './migrations';
export { importProjectDocument, importProjectText, readProjectFile } from './importProject';
export type { ImportProjectResult } from './importProject';
export { buildProjectFilename, exportProjectJson } from './exportProject';
export type { ExportOutcome } from './exportProject';
