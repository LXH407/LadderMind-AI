/**
 * 本地功能块库列表（`laddermind:libraries:v1`）。
 *
 * 存的是"已安装的库"：库文件内容 + 来源 + 安装时间。
 * 项目里的 FB / UDT 是安装时复制进去的副本，所以清空本地库列表不会破坏项目，
 * 只会少一条版本记录（编译时给 W8003 / 面板里显示"本地未安装"）。
 */
import type { InstalledLibrary, LibraryFile, LibrarySource } from '../types';
import { readJson, writeJson } from '../utils/storage';
import { STORAGE_KEYS } from '../store/persistence';
import { createStore } from '../store/createStore';
import { nowIso } from '../utils/time';
import { toInstalledLibrary } from './install';
import { libraryFileHash } from './hash';

export interface LibraryState {
  libraries: InstalledLibrary[];
  /** 库管理面板是否打开（与工程视图同构：关闭时不渲染） */
  open: boolean;
}

export type LibraryAction =
  | { type: 'library/open' }
  | { type: 'library/close' }
  | { type: 'library/setLibraries'; libraries: InstalledLibrary[] };

interface PersistedLibraries {
  v: 1;
  libraries: InstalledLibrary[];
}

function isLibrary(value: unknown): value is InstalledLibrary {
  if (!value || typeof value !== 'object') return false;
  const entry = value as InstalledLibrary;
  return (
    typeof entry.name === 'string' &&
    typeof entry.version === 'string' &&
    Array.isArray(entry.fbTypes) &&
    Array.isArray(entry.udts)
  );
}

function loadPersisted(): InstalledLibrary[] {
  const raw = readJson<Partial<PersistedLibraries>>(STORAGE_KEYS.libraries);
  if (!raw || !Array.isArray(raw.libraries)) return [];
  return raw.libraries.filter(isLibrary).map((library) => ({
    ...library,
    dependencies: Array.isArray(library.dependencies) ? library.dependencies : [],
    hash: library.hash || libraryFileHash(library),
  }));
}

export const initialLibraryState: LibraryState = { libraries: loadPersisted(), open: false };

export function libraryReducer(state: LibraryState, action: LibraryAction): LibraryState {
  switch (action.type) {
    case 'library/open':
      return state.open ? state : { ...state, open: true };
    case 'library/close':
      return state.open ? { ...state, open: false } : state;
    case 'library/setLibraries':
      return { ...state, libraries: action.libraries };
    default:
      return state;
  }
}

export const libraryStore = createStore<LibraryState, LibraryAction>('library', libraryReducer, initialLibraryState);

/** 落盘：库列表变化即写（库文件不大，不做节流） */
let lastWritten = libraryStore.getState().libraries;
libraryStore.subscribe(() => {
  const { libraries } = libraryStore.getState();
  if (libraries === lastWritten) return;
  lastWritten = libraries;
  const payload: PersistedLibraries = { v: 1, libraries };
  writeJson(STORAGE_KEYS.libraries, payload);
});

export function openLibrary(): void {
  libraryStore.dispatch({ type: 'library/open' });
}

export function closeLibrary(): void {
  libraryStore.dispatch({ type: 'library/close' });
}

export function listInstalledLibraries(): InstalledLibrary[] {
  return libraryStore.getState().libraries;
}

export function findInstalledLibrary(name: string): InstalledLibrary | undefined {
  const target = name.trim().toUpperCase();
  return libraryStore.getState().libraries.find((library) => library.name.toUpperCase() === target);
}

/** 安装（或按同名覆盖）一条库记录 */
export function upsertInstalledLibrary(
  library: LibraryFile,
  source: LibrarySource,
  options: { version?: string } = {},
): InstalledLibrary {
  const record = { ...toInstalledLibrary(library, source, options), installedAt: nowIso() };
  const libraries = [
    ...listInstalledLibraries().filter((item) => item.name.toUpperCase() !== record.name.toUpperCase()),
    record,
  ].sort((left, right) => left.name.localeCompare(right.name));
  libraryStore.dispatch({ type: 'library/setLibraries', libraries });
  return record;
}

/** 删除一条库记录（项目里的定义不动，见文件头说明） */
export function removeInstalledLibrary(name: string): void {
  const target = name.trim().toUpperCase();
  const libraries = listInstalledLibraries().filter((library) => library.name.toUpperCase() !== target);
  libraryStore.dispatch({ type: 'library/setLibraries', libraries });
}
