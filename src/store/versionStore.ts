/**
 * 程序版本快照（工程视图 · 版本比较）。
 *
 * 存的是「保存那一刻的完整项目副本 + 编译指纹」，与当前项目数据完全隔离：
 * - 单独一个 localStorage key（`laddermind:versions:v1`），不写进项目文件；
 * - 最多保留 10 个，超出后丢弃最旧的一条；
 * - reducer 不做副作用，落盘由 `saveVersion` / `deleteVersion` 显式调用。
 */
import type { LadderProject } from '../types';
import { readJson, writeJson } from '../utils/storage';
import { nowIso } from '../utils/time';
import { createId } from '../utils/id';
import { createStore } from './createStore';

export const VERSIONS_STORAGE_KEY = 'laddermind:versions:v1';
export const MAX_VERSIONS = 10;

export interface ProjectVersion {
  id: string;
  /** 保存时间（ISO） */
  savedAt: string;
  /** 用户备注，空则显示「未命名版本」 */
  note: string;
  /** 保存时的编译指纹（完整字符串） */
  fingerprint: string;
  /** 项目快照（深拷贝，与当前项目对象无共享引用） */
  project: LadderProject;
}

export interface VersionState {
  versions: ProjectVersion[];
}

export type VersionAction =
  | { type: 'version/add'; version: ProjectVersion }
  | { type: 'version/remove'; id: string };

function cloneProject(project: LadderProject): LadderProject {
  return JSON.parse(JSON.stringify(project)) as LadderProject;
}

function isVersion(value: unknown): value is ProjectVersion {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<ProjectVersion>;
  return (
    typeof item.id === 'string' &&
    typeof item.savedAt === 'string' &&
    typeof item.fingerprint === 'string' &&
    Boolean(item.project) &&
    Array.isArray(item.project?.rungs) &&
    Array.isArray(item.project?.variables)
  );
}

/** 读取本地快照：结构不合法或超出上限的条目直接丢弃，不阻塞启动 */
export function loadVersions(): ProjectVersion[] {
  const raw = readJson<unknown>(VERSIONS_STORAGE_KEY);
  if (!Array.isArray(raw)) return [];
  return raw.filter(isVersion).slice(0, MAX_VERSIONS);
}

export function versionReducer(state: VersionState, action: VersionAction): VersionState {
  switch (action.type) {
    case 'version/add': {
      const versions = [action.version, ...state.versions].slice(0, MAX_VERSIONS);
      return { ...state, versions };
    }
    case 'version/remove': {
      const versions = state.versions.filter((version) => version.id !== action.id);
      return versions.length === state.versions.length ? state : { ...state, versions };
    }
    default:
      return state;
  }
}

export const versionStore = createStore<VersionState, VersionAction>('version', versionReducer, {
  versions: loadVersions(),
});

function persist(): void {
  writeJson(VERSIONS_STORAGE_KEY, versionStore.getState().versions);
}

/** 保存当前项目为快照（最多 10 个，最旧的被挤出） */
export function saveVersion(project: LadderProject, note: string, fingerprint: string): ProjectVersion {
  const version: ProjectVersion = {
    id: createId('ver'),
    savedAt: nowIso(),
    note: note.trim(),
    fingerprint,
    project: cloneProject(project),
  };
  versionStore.dispatch({ type: 'version/add', version });
  persist();
  return version;
}

export function deleteVersion(id: string): void {
  versionStore.dispatch({ type: 'version/remove', id });
  persist();
}
