/**
 * 导出脱敏（docs §6.4 / Q4）。
 *
 * 设计上故障只存在于运行态，项目里根本不会出现注入痕迹；这里再做一层结构性兜底：
 * 任何层级下形如 fault / blindbox / injection / answerKey / shadowPatch / seed 的键
 * 在导出前一律剔除，避免后续会话把调试字段写进 LadderProject 后随导出泄露答案。
 */
import type { LadderProject } from '../types';

const FORBIDDEN_KEYS = /^(faults?|fault_?instances?|blind_?box|injection|injected|answer_?key|shadow_?patch|resolver_?version|seed)$/i;

function scrub(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => scrub(item));
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {};
    Object.entries(value as Record<string, unknown>).forEach(([key, item]) => {
      if (FORBIDDEN_KEYS.test(key)) return;
      output[key] = scrub(item);
    });
    return output;
  }
  return value;
}

/** 返回可安全导出的项目副本（不含任何注入痕迹） */
export function sanitizeProjectForExport(project: LadderProject): LadderProject {
  return scrub(project) as LadderProject;
}

/** 自查：返回命中的可疑键路径（用于回归与验收脚本） */
export function findInjectionTraces(value: unknown, path = ''): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    value.forEach((item, index) => hits.push(...findInjectionTraces(item, `${path}[${index}]`)));
    return hits;
  }
  if (value && typeof value === 'object') {
    Object.entries(value as Record<string, unknown>).forEach(([key, item]) => {
      if (FORBIDDEN_KEYS.test(key)) hits.push(`${path}.${key}`);
      hits.push(...findInjectionTraces(item, `${path}.${key}`));
    });
  }
  return hits;
}
