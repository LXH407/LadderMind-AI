import type { VariableType } from '../types';

/** BOOL 显示 1 / 0，TIMER 显示毫秒数，REAL 保留最多 3 位小数，其它显示原值 */
export function formatValue(value: boolean | number | undefined, type: VariableType): string {
  if (value === undefined) return '—';
  if (type === 'BOOL') return value === true || value === 1 ? '1' : '0';
  if (typeof value === 'number') {
    if (type === 'REAL' && !Number.isInteger(value)) {
      return `${Number(value.toFixed(3))}`;
    }
    return `${Math.round(value)}`;
  }
  return String(value);
}

/** 数值 → 百分比，限制在 0~100 */
export function toPercent(value: number, total: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((value / total) * 100)));
}

/** 生成项目导出文件名 */
export function buildExportName(projectName: string, templateId?: string): string {
  const base = templateId || projectName || 'laddermind';
  return `laddermind-${base.replace(/[^\w-]/g, '')}.json`;
}
