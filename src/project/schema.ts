/**
 * 项目 JSON 文件结构（阶段 5 新增，docs/design.md §4.10 / §13.5）。
 *
 * 两个版本号的分工（刻意分开，避免混淆）：
 * - `PROJECT_FILE_SCHEMA_VERSION`：**文件信封**版本，管导入迁移（v1 扁平文件 → v2 封装文件）；
 * - `LadderProject.schemaVersion`：**项目模型**版本（`types/project.ts`），管字段结构演进。
 *
 * 导出结构：
 * {
 *   "kind": "laddermind-project",
 *   "schemaVersion": 2,
 *   "project": { ...LadderProject },
 *   "variables": [ ...Variable 去掉运行时字段 ],
 *   "metadata": { "exportedAt", "app", "appVersion", "templateId", "rungCount", "variableCount" }
 * }
 * 其中 `variables` 与 `project.variables` 同源（冗余一份，便于外部工具直接读取）；
 * 导入时以 `project.variables` 为准，缺失则回退 `variables`。
 */
import type { LadderProject, Variable } from '../types';

export const PROJECT_FILE_KIND = 'laddermind-project';

/** 当前文件信封版本：v2 = 封装 + 变量 + 元数据；v1 = 阶段 1–4 的扁平 LadderProject */
export const PROJECT_FILE_SCHEMA_VERSION = 2;

export const APP_NAME = 'LadderMind AI';
export const APP_VERSION = '0.1.0';

/** 导出时的变量结构：`origin / forced / forcedValue` 属于运行时，不落文件 */
export type ExportedVariable = Omit<Variable, 'origin' | 'forced' | 'forcedValue'>;

export interface ProjectFileMetadata {
  exportedAt: string;
  app: string;
  appVersion: string;
  /** 来源模板 id（若有） */
  templateId?: string;
  rungCount: number;
  variableCount: number;
  /** 迁移来源版本（由迁移链写入） */
  migratedFrom?: number;
  note?: string;
}

export interface ProjectFileDocument {
  kind: typeof PROJECT_FILE_KIND;
  schemaVersion: number;
  project: LadderProject;
  variables: ExportedVariable[];
  metadata: ProjectFileMetadata;
}

/** 剥离运行时字段：origin / forced / forcedValue 只属于当前会话 */
export function stripRuntimeVariable(variable: Variable): ExportedVariable {
  return {
    id: variable.id,
    address: variable.address,
    area: variable.area,
    name: variable.name,
    type: variable.type,
    value: variable.value,
    presetMs: variable.presetMs,
    monitored: variable.monitored,
    remoteState: variable.remoteState,
    comment: variable.comment,
  };
}

/** 构造可下载的项目文件（纯函数，便于测试） */
export function buildProjectFile(project: LadderProject): ProjectFileDocument {
  const variables = project.variables.map(stripRuntimeVariable);
  const cleanProject: LadderProject = {
    schemaVersion: project.schemaVersion,
    id: project.id,
    name: project.name,
    description: project.description,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    rungs: project.rungs.map((rung) => ({
      ...rung,
      elements: rung.elements.map((element) => ({ ...element })),
    })),
    variables: variables.map((variable) => ({ ...variable, origin: 'local', forced: false })),
    meta: { ...project.meta },
  };
  return {
    kind: PROJECT_FILE_KIND,
    schemaVersion: PROJECT_FILE_SCHEMA_VERSION,
    project: cleanProject,
    variables: variables.map((variable) => ({ ...variable })),
    metadata: {
      exportedAt: new Date().toISOString(),
      app: APP_NAME,
      appVersion: APP_VERSION,
      templateId: project.meta.templateId,
      rungCount: project.rungs.length,
      variableCount: project.variables.length,
    },
  };
}
