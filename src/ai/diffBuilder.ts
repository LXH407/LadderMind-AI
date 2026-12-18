/**
 * Diff 构建与应用（docs/design.md §4.7 / §6.5 / §8.6）。
 *
 * 职责：
 * 1. 把规则引擎的旧补丁（add/remove/modify）与 AI 的新补丁（insert-rung/...）统一归一化；
 * 2. 补齐 baseUpdatedAt / stats / status，做「过期覆盖」校验；
 * 3. 在内存中把 ops 应用到项目副本（纯函数），供预览与应用共用。
 */
import type { AIDiff, AnyDiffOp, DiffOp, DiffSource, DiffStats, LadderProject, Rung, Variable } from '../types';
import { createId } from '../utils/id';
import { nowIso } from '../utils/time';

function isRungLike(value: unknown): value is Rung {
  return Boolean(value) && typeof value === 'object' && Array.isArray((value as Rung).elements);
}

function isVariableLike(value: unknown): value is Variable {
  return Boolean(value) && typeof value === 'object' && typeof (value as Variable).address === 'string';
}

/** 旧补丁 → 新补丁（rules/fixers 仍产出 add/remove/modify） */
function normalizeLegacyOp(op: AnyDiffOp, project: LadderProject): DiffOp | null {
  const legacy = op as { type: string; target?: string; targetId?: string; before?: unknown; after?: unknown };
  if (legacy.type !== 'add' && legacy.type !== 'remove' && legacy.type !== 'modify') return null;

  if (legacy.target === 'rung') {
    if (legacy.type === 'remove') {
      const before = isRungLike(legacy.before) ? legacy.before : project.rungs.find((rung) => rung.id === legacy.targetId);
      if (!before) return null;
      return { type: 'delete-rung', rungId: before.id, before };
    }
    if (legacy.type === 'modify') {
      if (!isRungLike(legacy.before) || !isRungLike(legacy.after)) return null;
      return { type: 'update-rung', rungId: legacy.after.id, before: legacy.before, after: legacy.after };
    }
    if (!isRungLike(legacy.after)) return null;
    return { type: 'insert-rung', rung: legacy.after, atIndex: project.rungs.length };
  }

  if (legacy.target === 'variable') {
    if (legacy.type === 'add') {
      if (!isVariableLike(legacy.after)) return null;
      return { type: 'add-variable', variable: legacy.after };
    }
    if (legacy.type === 'remove') {
      if (!isVariableLike(legacy.before)) return null;
      return { type: 'delete-variable', variableId: legacy.before.id, before: legacy.before };
    }
    if (!isVariableLike(legacy.before) || !isVariableLike(legacy.after)) return null;
    return { type: 'update-variable', variableId: legacy.after.id, before: legacy.before, after: legacy.after };
  }

  return null;
}

/** 归一化为白名单补丁；无法识别的操作丢弃（宁可少改，不做猜测） */
export function normalizeOps(ops: AnyDiffOp[], project: LadderProject): DiffOp[] {
  const result: DiffOp[] = [];
  ops.forEach((op) => {
    const legacy = normalizeLegacyOp(op, project);
    if (legacy) {
      result.push(legacy);
      return;
    }
    if (
      op.type === 'insert-rung' ||
      op.type === 'update-rung' ||
      op.type === 'delete-rung' ||
      op.type === 'move-rung' ||
      op.type === 'add-variable' ||
      op.type === 'update-variable' ||
      op.type === 'delete-variable' ||
      op.type === 'update-settings'
    ) {
      result.push(op);
    }
  });
  return result;
}

export function computeStats(ops: DiffOp[]): DiffStats {
  const stats: DiffStats = { added: 0, removed: 0, changed: 0 };
  ops.forEach((op) => {
    switch (op.type) {
      case 'insert-rung':
      case 'add-variable':
        stats.added += 1;
        break;
      case 'delete-rung':
      case 'delete-variable':
        stats.removed += 1;
        break;
      case 'update-rung':
      case 'update-variable':
      case 'move-rung':
      case 'update-settings':
        stats.changed += 1;
        break;
      default:
        break;
    }
  });
  return stats;
}

/** 补齐 Diff 元信息（旧规则补丁没有 baseUpdatedAt / stats / status） */
export function normalizeDiff(diff: AIDiff, project: LadderProject): AIDiff {
  const ops = normalizeOps(diff.ops, project);
  return {
    ...diff,
    ops,
    baseUpdatedAt: diff.baseUpdatedAt ?? project.updatedAt,
    stats: diff.stats ?? computeStats(ops),
    status: diff.status ?? 'draft',
  };
}

export interface CreateDiffInput {
  title: string;
  summary: string;
  source: DiffSource;
  ops: AnyDiffOp[];
  project: LadderProject;
  id?: string;
}

/** 生成即构造 Diff：读当前项目快照，不写项目 */
export function createDiff({ title, summary, source, ops, project, id }: CreateDiffInput): AIDiff {
  const normalized = normalizeOps(ops, project);
  return {
    id: id ?? createId('diff'),
    title,
    summary,
    source,
    createdAt: nowIso(),
    baseUpdatedAt: project.updatedAt,
    ops: normalized,
    stats: computeStats(normalized),
    status: 'draft',
  };
}

export function isDiffStale(diff: AIDiff, project: LadderProject): boolean {
  return Boolean(diff.baseUpdatedAt) && diff.baseUpdatedAt !== project.updatedAt;
}

/** 预览/应用时的稳定键，用于逐条勾选 */
export function diffOpKey(op: DiffOp, index: number): string {
  switch (op.type) {
    case 'insert-rung':
      return `insert-${op.rung.id}-${index}`;
    case 'update-rung':
    case 'delete-rung':
      return `${op.type}-${op.rungId}`;
    case 'move-rung':
      return `move-${op.rungId}`;
    case 'add-variable':
      return `addvar-${op.variable.id}`;
    case 'update-variable':
    case 'delete-variable':
      return `${op.type}-${op.variableId}`;
    case 'update-settings':
      return `settings-${index}`;
    default:
      return `op-${index}`;
  }
}

function uniqueId(candidate: string, taken: Set<string>): string {
  if (!taken.has(candidate)) {
    taken.add(candidate);
    return candidate;
  }
  let counter = 2;
  while (taken.has(`${candidate}-ai${counter}`)) counter += 1;
  const next = `${candidate}-ai${counter}`;
  taken.add(next);
  return next;
}

function cloneRung(rung: Rung, rungIds: Set<string>, elementIds: Set<string>): Rung {
  const id = uniqueId(rung.id, rungIds);
  return {
    ...rung,
    id,
    elements: rung.elements.map((element) => ({
      ...element,
      id: uniqueId(element.id, elementIds),
    })),
  };
}

export interface ApplyOpsResult {
  project: LadderProject;
  /** 应用后建议聚焦的梯级（新增/修改的第一条） */
  focusRungId: string | null;
}

/**
 * 在项目副本上按顺序应用 ops，并重排 order（不变量 I-01）。
 * 纯函数：不触碰 store，预览与应用都走同一条计算路径。
 */
export function applyOpsToProject(project: LadderProject, ops: DiffOp[]): ApplyOpsResult {
  const rungs: Rung[] = project.rungs.map((rung) => ({
    ...rung,
    elements: rung.elements.map((element) => ({ ...element })),
  }));
  const variables: Variable[] = project.variables.map((variable) => ({ ...variable }));
  const rungIds = new Set(rungs.map((rung) => rung.id));
  const elementIds = new Set(rungs.flatMap((rung) => rung.elements.map((element) => element.id)));
  let focusRungId: string | null = null;

  ops.forEach((op) => {
    switch (op.type) {
      case 'insert-rung': {
        const clone = cloneRung(op.rung, rungIds, elementIds);
        const at = Math.max(0, Math.min(op.atIndex, rungs.length));
        rungs.splice(at, 0, clone);
        focusRungId = focusRungId ?? clone.id;
        break;
      }
      case 'update-rung': {
        const index = rungs.findIndex((rung) => rung.id === op.rungId);
        if (index < 0) break;
        const current = rungs[index];
        rungs[index] = {
          ...op.after,
          id: current.id,
          order: current.order,
          elements: op.after.elements.map((element, elementIndex) => {
            const id = element.id || `${current.id}-e${elementIndex + 1}`;
            if (elementIds.has(id) && !current.elements.some((item) => item.id === id)) {
              return { ...element, id: uniqueId(id, elementIds) };
            }
            elementIds.add(id);
            return { ...element, id };
          }),
        };
        focusRungId = focusRungId ?? current.id;
        break;
      }
      case 'delete-rung': {
        const index = rungs.findIndex((rung) => rung.id === op.rungId);
        if (index < 0) break;
        rungs.splice(index, 1);
        break;
      }
      case 'move-rung': {
        const from = rungs.findIndex((rung) => rung.id === op.rungId);
        if (from < 0) break;
        const [moved] = rungs.splice(from, 1);
        rungs.splice(Math.max(0, Math.min(op.toIndex, rungs.length)), 0, moved);
        focusRungId = focusRungId ?? moved.id;
        break;
      }
      case 'add-variable': {
        if (variables.some((variable) => variable.address === op.variable.address)) break;
        variables.push({ ...op.variable });
        break;
      }
      case 'update-variable': {
        const index = variables.findIndex((variable) => variable.id === op.variableId);
        if (index < 0) break;
        variables[index] = { ...op.after };
        break;
      }
      case 'delete-variable': {
        const index = variables.findIndex((variable) => variable.id === op.variableId);
        if (index < 0) break;
        variables.splice(index, 1);
        break;
      }
      case 'update-settings':
        // 项目设置不在本阶段范围（LadderProject 暂无 settings 字段），跳过
        break;
      default:
        break;
    }
  });

  const normalizedRungs = rungs.map((rung, index) => (rung.order === index + 1 ? rung : { ...rung, order: index + 1 }));

  return {
    project: { ...project, rungs: normalizedRungs, variables, updatedAt: nowIso() },
    focusRungId,
  };
}
