/**
 * 项目 JSON 文件结构（阶段 5 新增，docs/design.md §4.10 / §13.5）。
 *
 * 两个版本号的分工（刻意分开，避免混淆）：
 * - `PROJECT_FILE_SCHEMA_VERSION`：**文件信封**版本，管导入迁移（v1 扁平文件 → v2 封装文件 → v3 地址约定）；
 * - `LadderProject.schemaVersion`：**项目模型**版本（`types/project.ts`），管字段结构演进。
 *
 * 导出结构：
 * {
 *   "kind": "laddermind-project",
 *   "schemaVersion": 3,
 *   "project": { ...LadderProject },
 *   "variables": [ ...Variable 去掉运行时字段 ],
 *   "metadata": { "exportedAt", "app", "appVersion", "templateId", "rungCount", "variableCount", "addressConvention": "iec" }
 * }
 * 其中 `variables` 与 `project.variables` 同源（冗余一份，便于外部工具直接读取）；
 * 导入时以 `project.variables` 为准，缺失则回退 `variables`。
 * 地址一律以规范形式（X/Y/M/T/C + 序号）落盘，`addressConvention` 只描述显示习惯。
 */
import type { LadderProject, Variable } from '../types';

export const PROJECT_FILE_KIND = 'laddermind-project';

/** 当前文件信封版本：v4 = 多 POU（pous + 局部变量）；v3 = 封装 + 变量 + 元数据 + 地址显示约定；v2 = 封装文件；v1 = 扁平项目 */
export const PROJECT_FILE_SCHEMA_VERSION = 4;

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
  /** 地址显示约定（文件内地址始终是规范 X/Y/M/T/C 形式） */
  addressConvention?: 'iec' | 'legacy';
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

/**
 * 构造可下载的项目文件（纯函数，便于测试）。
 * v4：完整导出 `pous`（含局部变量），`rungs` 仍是 MAIN 的镜像。
 */
export function buildProjectFile(project: LadderProject): ProjectFileDocument {
  const variables = project.variables.map(stripRuntimeVariable);
  const rungs = project.rungs.map((rung) => ({
    ...rung,
    elements: rung.elements.map((element) => ({ ...element })),
  }));
  const pous = (project.pous ?? []).map((pou) => ({
    ...pou,
    variables: pou.variables.map((variable) => ({ ...variable })),
    rungs: pou.rungs.map((rung) => ({
      ...rung,
      elements: rung.elements.map((element) => ({ ...element })),
    })),
  }));
  // 保证 pous[0] 与 rungs 同源（MAIN 的梯级镜像）
  if (pous.length > 0) pous[0] = { ...pous[0], kind: 'PROGRAM', rungs };
  const cleanProject: LadderProject = {
    schemaVersion: project.schemaVersion,
    id: project.id,
    name: project.name,
    description: project.description,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    rungs,
    variables: variables.map((variable) => ({ ...variable, origin: 'local', forced: false })),
    meta: { ...project.meta, addressConvention: 'iec' },
    ...(project.types && project.types.length > 0
      ? {
          types: project.types.map((def) => ({
            ...def,
            fields: def.fields.map((field) => ({ ...field })),
          })),
        }
      : {}),
    ...(pous.length > 0 ? { pous } : {}),
    // 库引用随项目落盘：项目自带 FB / UDT 定义，libraries 只记录来源版本与指纹
    ...(project.libraries && project.libraries.length > 0
      ? {
          libraries: project.libraries.map((ref) => ({
            ...ref,
            fbTypes: [...ref.fbTypes],
            udts: [...ref.udts],
            dependencies: ref.dependencies.map((dep) => ({ ...dep })),
          })),
        }
      : {}),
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
      addressConvention: 'iec',
      note: pous.length > 1 ? `多 POU 项目：${pous.length} 个 POU（MAIN + ${pous.length - 1}）` : undefined,
    },
  };
}
