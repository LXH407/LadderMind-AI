import type { LadderProject } from '../types';
import { readJson, writeJson } from '../utils/storage';
import { nowIso } from '../utils/time';
import { validateProject } from '../utils/validate';
import { projectStore } from './projectStore';

/** localStorage key 集中定义（契约：统一前缀 laddermind:） */
export const STORAGE_KEYS = {
  project: 'laddermind:project:v1',
  chat: 'laddermind:chat:v1',
  logs: 'laddermind:logs:v1',
  settings: 'laddermind:settings:v1',
  session: 'laddermind:session:v1',
  libraries: 'laddermind:libraries:v1',
} as const;

/** 项目 key（阶段 1 唯一落盘内容） */
export const PROJECT_STORAGE_KEY = STORAGE_KEYS.project;

const WRITE_DEBOUNCE_MS = 600;

let started = false;

/** 读取并校验本地保存的项目，失败返回 null（不阻塞启动） */
export function loadPersistedProject(): LadderProject | null {
  const raw = readJson<unknown>(PROJECT_STORAGE_KEY);
  if (!raw) return null;
  const result = validateProject(raw);
  return result.ok && result.project ? result.project : null;
}

export function saveProjectNow(project: LadderProject): boolean {
  return writeJson(PROJECT_STORAGE_KEY, project);
}

export function clearPersistedProject(): void {
  writeJson(PROJECT_STORAGE_KEY, null);
}

/**
 * 订阅 projectStore，防抖落盘。
 * 只有 project 引用变化才写盘，markSaved 引起的状态更新不会形成循环。
 */
export function initPersistence(): void {
  if (started) return;
  started = true;

  let lastProject = projectStore.getState().project;
  let timer: number | undefined;

  projectStore.subscribe(() => {
    const { project } = projectStore.getState();
    if (project === lastProject) return;
    lastProject = project;

    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      const ok = saveProjectNow(project);
      if (ok) {
        projectStore.dispatch({ type: 'project/markSaved', at: nowIso() });
      }
    }, WRITE_DEBOUNCE_MS);
  });
}
