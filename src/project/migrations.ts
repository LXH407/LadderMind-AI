/**
 * 项目文件迁移链（docs/design.md §4.10 版本策略）。
 *
 * 规则：
 * - 每一级迁移都是**纯函数**，输入输出都是「原始 JSON 对象」，不依赖 store / DOM；
 * - 从 `raw.schemaVersion` 逐级 +1 迁移到 `PROJECT_FILE_SCHEMA_VERSION`；
 * - 缺版本号（阶段 1 早期文件）按 v1 处理；
 * - 版本高于当前 → 不迁移，由导入层报可读错误（避免降级损坏数据）。
 */
import { APP_NAME, APP_VERSION, PROJECT_FILE_KIND, PROJECT_FILE_SCHEMA_VERSION } from './schema';

type RawDocument = Record<string, unknown>;

export type FileMigration = (raw: RawDocument) => RawDocument;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** v0 → v1：早期草稿没有版本号，补齐为 v1（仍是扁平项目结构） */
const migrateV0ToV1: FileMigration = (raw) => ({ ...raw, schemaVersion: 1 });

/** v1 → v2：阶段 1–4 的扁平 LadderProject → 带 kind / variables / metadata 的信封 */
const migrateV1ToV2: FileMigration = (raw) => {
  const timestamp = typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString();
  return {
    kind: PROJECT_FILE_KIND,
    schemaVersion: 2,
    project: raw,
    variables: Array.isArray(raw.variables) ? raw.variables : [],
    metadata: {
      exportedAt: timestamp,
      app: APP_NAME,
      appVersion: APP_VERSION,
      templateId: isRecord(raw.meta) && typeof raw.meta.templateId === 'string' ? raw.meta.templateId : undefined,
      rungCount: Array.isArray(raw.rungs) ? raw.rungs.length : 0,
      variableCount: Array.isArray(raw.variables) ? raw.variables.length : 0,
      migratedFrom: 1,
      note: '由阶段 1–4 的扁平项目文件迁移（v1 → v2）',
    },
  };
};

/** v2 → v3：补充地址显示约定元信息（地址本身保持规范 X/Y/M/T/C，不做改写） */
const migrateV2ToV3: FileMigration = (raw) => {
  const project = isRecord(raw.project) ? raw.project : {};
  const meta = isRecord(project.meta) ? project.meta : {};
  const metadata = isRecord(raw.metadata) ? raw.metadata : {};
  return {
    ...raw,
    schemaVersion: 3,
    project: {
      ...project,
      meta: { ...meta, addressConvention: meta.addressConvention ?? 'iec' },
    },
    metadata: {
      ...metadata,
      ...(typeof metadata.exportedAt === 'string' ? {} : { exportedAt: new Date().toISOString() }),
      app: APP_NAME,
      appVersion: APP_VERSION,
      migratedFrom: 2,
      note: '由 v2 文件迁移（v2 → v3）：补充地址显示约定，内部地址保持规范 X/Y/M/T/C 形式',
    },
  };
};

/**
 * v3 → v4：多 POU 模型。
 *
 * - 旧项目只有一张梯形图 → 迁移成 `PROGRAM MAIN`（`pous[0]`，rungs 同源）；
 * - 项目模型版本号升到 3（`LadderProject.schemaVersion`）；
 * - 地址与梯级内容**一律不改写**，因此迁移后行为与迁移前完全一致（对拍零差异）。
 */
const migrateV3ToV4: FileMigration = (raw) => {
  const project = isRecord(raw.project) ? raw.project : {};
  const metadata = isRecord(raw.metadata) ? raw.metadata : {};
  const rungs = Array.isArray(project.rungs) ? project.rungs : [];
  const existing = Array.isArray(project.pous) ? project.pous : [];
  const main = existing.length > 0 && isRecord(existing[0]) ? existing[0] : {};
  const mainPou = {
    id: typeof main.id === 'string' && main.id ? main.id : 'pou:MAIN',
    name: typeof main.name === 'string' && main.name ? main.name : 'MAIN',
    kind: 'PROGRAM',
    variables: Array.isArray(main.variables) ? main.variables : [],
    rungs,
  };
  return {
    ...raw,
    schemaVersion: 4,
    project: {
      ...project,
      schemaVersion: 3,
      pous: existing.length > 0 ? [mainPou, ...existing.slice(1)] : [mainPou],
      rungs,
    },
    metadata: {
      ...metadata,
      app: APP_NAME,
      appVersion: APP_VERSION,
      migratedFrom: 3,
      note: '由 v3 文件迁移（v3 → v4）：单梯形图 → PROGRAM MAIN，新增多 POU / 功能块实例模型',
    },
  };
};

export const FILE_MIGRATIONS: Record<number, FileMigration> = {
  0: migrateV0ToV1,
  1: migrateV1ToV2,
  2: migrateV2ToV3,
  3: migrateV3ToV4,
};

export interface MigrationOutcome {
  document: RawDocument;
  /** 起始版本低于当前版本时给出，供 UI 提示「已迁移」 */
  migratedFrom?: number;
}

/** 逐级迁移到当前版本；缺少迁移步骤时抛出可读错误 */
export function migrateDocument(raw: RawDocument): MigrationOutcome {
  const rawVersion = typeof raw.schemaVersion === 'number' ? Math.floor(raw.schemaVersion) : 1;
  let version = rawVersion;
  let current: RawDocument = raw;
  let steps = 0;

  while (version < PROJECT_FILE_SCHEMA_VERSION) {
    const migration = FILE_MIGRATIONS[version];
    if (!migration) {
      throw new Error(`缺少 v${version} → v${version + 1} 的迁移步骤，无法导入该文件`);
    }
    current = migration(current);
    version += 1;
    steps += 1;
    if (steps > 20) {
      throw new Error('迁移链异常：步骤过多，已中止');
    }
  }

  return {
    document: { ...current, schemaVersion: PROJECT_FILE_SCHEMA_VERSION },
    migratedFrom: rawVersion < PROJECT_FILE_SCHEMA_VERSION ? rawVersion : undefined,
  };
}

/** 版本号是否高于当前支持的上限（高于时不迁移，直接报错） */
export function isFutureVersion(rawVersion: unknown): boolean {
  return typeof rawVersion === 'number' && Math.floor(rawVersion) > PROJECT_FILE_SCHEMA_VERSION;
}
