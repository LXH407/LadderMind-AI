/**
 * 项目 JSON 导出（阶段 5）。
 * 文件名固定为 `LadderMind-{项目名}-{yyyyMMdd}.json`（docs/design.md §13.5）。
 */
import type { LadderProject } from '../types';
import { sanitizeProjectForExport } from '../faults/sanitize';
import { downloadJson, sanitizeFilename } from '../utils/download';
import { buildProjectFile, type ProjectFileDocument } from './schema';

function dateStamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

export function buildProjectFilename(projectName: string, date = new Date()): string {
  return `LadderMind-${sanitizeFilename(projectName)}-${dateStamp(date)}.json`;
}

export interface ExportOutcome {
  filename: string;
  document: ProjectFileDocument;
}

/** 触发下载（浏览器行为，纯逻辑部分在 buildProjectFile 里，便于单测） */
export function exportProjectJson(project: LadderProject): ExportOutcome {
  // 阶段 6：导出前统一脱敏（故障盲盒的注入痕迹永不随项目外流）
  const document = buildProjectFile(sanitizeProjectForExport(project));
  const filename = buildProjectFilename(project.name);
  downloadJson(filename, document);
  return { filename, document };
}
