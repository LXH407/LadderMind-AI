/**
 * 版本比较（纯函数）：两份项目快照 → 差异摘要 + 逐条改动。
 *
 * 匹配顺序：先按梯级 / 变量 id（同一工程的连续版本 id 稳定），
 * 再按梯级序号 / 变量地址兜底配对，剩余按新增 / 删除处理。
 * 行级差异复用 `components/diff/lineDiff`，与 AI Diff 预览同一套实现。
 */
import type { LadderProject, Rung, Variable } from '../../types';
import { describeVariableLine, rungToLines } from '../../ai/ladderText';
import { diffLines, type LineDiff } from '../../components/diff/lineDiff';
import { formatAddress } from '../../utils/address';

export type ChangeKind = 'add' | 'remove' | 'change';

export interface DiffCounts {
  added: number;
  removed: number;
  changed: number;
}

export interface RungChange {
  key: string;
  kind: ChangeKind;
  label: string;
  meta: string;
  lines: LineDiff[];
}

export interface VariableChange {
  key: string;
  kind: ChangeKind;
  label: string;
  meta: string;
  lines: LineDiff[];
}

export interface ProjectSide {
  project: LadderProject;
  fingerprint: string;
  instrCount: number;
}

export interface ComparisonSummary {
  rungs: DiffCounts;
  variables: DiffCounts;
  instrBefore: number;
  instrAfter: number;
  instrDelta: number;
  fingerprintBefore: string;
  fingerprintAfter: string;
  fingerprintSame: boolean;
  rungCountBefore: number;
  rungCountAfter: number;
  variableCountBefore: number;
  variableCountAfter: number;
}

export interface VersionComparison {
  summary: ComparisonSummary;
  rungs: RungChange[];
  variables: VariableChange[];
}

/** 指纹显示：去掉 `fnv1a32:` 前缀后取前 8 位 */
export function shortFingerprint(fingerprint: string): string {
  const body = fingerprint.includes(':') ? fingerprint.split(':').slice(1).join(':') : fingerprint;
  return body.slice(0, 8);
}

function emptyCounts(): DiffCounts {
  return { added: 0, removed: 0, changed: 0 };
}

function bump(counts: DiffCounts, kind: ChangeKind): void {
  if (kind === 'add') counts.added += 1;
  else if (kind === 'remove') counts.removed += 1;
  else counts.changed += 1;
}

/** 元件签名：忽略自动生成的元件 id，只比结构与参数 */
function elementSignature(element: Rung['elements'][number]): string {
  const copy: Record<string, unknown> = { ...element };
  delete copy.id;
  return JSON.stringify(copy);
}

function rungSignature(rung: Rung): string {
  return JSON.stringify({
    comment: rung.comment,
    disabled: Boolean(rung.disabled),
    elements: rung.elements.map((element) => elementSignature(element)),
  });
}

function variableSignature(variable: Variable): string {
  return JSON.stringify({
    address: variable.address,
    area: variable.area,
    name: variable.name,
    type: variable.type,
    value: variable.value,
    origin: variable.origin,
    monitored: variable.monitored,
    forced: Boolean(variable.forced),
    remoteState: variable.remoteState,
    presetMs: variable.presetMs ?? null,
    comment: variable.comment ?? null,
  });
}

/** 梯级比较用的文本行：注释 + 每个元件一行（并联结构由元件顺序体现） */
function rungLines(rung: Rung): string[] {
  const lines = [`注释：${rung.comment || '（未命名）'}`];
  if (rung.disabled) lines.push('（已禁用）');
  lines.push(...rungToLines(rung));
  return lines;
}

function rungMeta(before: Rung | undefined, after: Rung | undefined): string {
  if (!before) return after?.comment ?? '';
  if (!after) return before.comment;
  if (before.comment !== after.comment) return `注释：${before.comment || '（空）'} → ${after.comment || '（空）'}`;
  if (Boolean(before.disabled) !== Boolean(after.disabled)) return after.disabled ? '已禁用' : '已启用';
  return after.comment;
}

function compareRungs(before: Rung[], after: Rung[]): { changes: RungChange[]; counts: DiffCounts } {
  const counts = emptyCounts();
  const changes: RungChange[] = [];
  const beforeById = new Map(before.map((rung) => [rung.id, rung]));
  const usedBefore = new Set<string>();
  const usedAfter = new Set<string>();
  const pairs: Array<{ before?: Rung; after?: Rung }> = [];

  after.forEach((rung) => {
    const match = beforeById.get(rung.id);
    if (!match) return;
    pairs.push({ before: match, after: rung });
    usedBefore.add(match.id);
    usedAfter.add(rung.id);
  });

  // 兜底：不同工程 / 复制过的梯级按序号配对，仍能给出元件级 before/after
  after.forEach((rung) => {
    if (usedAfter.has(rung.id)) return;
    const match = before.find((item) => !usedBefore.has(item.id) && item.order === rung.order);
    if (match) {
      pairs.push({ before: match, after: rung });
      usedBefore.add(match.id);
    } else {
      pairs.push({ after: rung });
    }
    usedAfter.add(rung.id);
  });
  before.forEach((rung) => {
    if (!usedBefore.has(rung.id)) pairs.push({ before: rung });
  });

  pairs.sort((left, right) => {
    const leftOrder = left.after?.order ?? left.before?.order ?? 0;
    const rightOrder = right.after?.order ?? right.before?.order ?? 0;
    return leftOrder - rightOrder;
  });

  pairs.forEach((pair, index) => {
    const { before: previous, after: next } = pair;
    if (previous && next && rungSignature(previous) === rungSignature(next)) return;
    const kind: ChangeKind = !previous ? 'add' : !next ? 'remove' : 'change';
    bump(counts, kind);
    const order = next?.order ?? previous?.order ?? index + 1;
    changes.push({
      key: `rung-${next?.id ?? previous?.id ?? index}`,
      kind,
      label: `梯级 ${order}`,
      meta: rungMeta(previous, next),
      lines: diffLines(previous ? rungLines(previous) : [], next ? rungLines(next) : []),
    });
  });

  return { changes, counts };
}

function compareVariables(before: Variable[], after: Variable[]): { changes: VariableChange[]; counts: DiffCounts } {
  const counts = emptyCounts();
  const changes: VariableChange[] = [];
  const beforeById = new Map(before.map((variable) => [variable.id, variable]));
  const usedBefore = new Set<string>();
  const usedAfter = new Set<string>();
  const pairs: Array<{ before?: Variable; after?: Variable }> = [];

  after.forEach((variable) => {
    const match = beforeById.get(variable.id);
    if (!match) return;
    pairs.push({ before: match, after: variable });
    usedBefore.add(match.id);
    usedAfter.add(variable.id);
  });
  after.forEach((variable) => {
    if (usedAfter.has(variable.id)) return;
    const match = before.find((item) => !usedBefore.has(item.id) && item.address === variable.address);
    if (match) {
      pairs.push({ before: match, after: variable });
      usedBefore.add(match.id);
    } else {
      pairs.push({ after: variable });
    }
    usedAfter.add(variable.id);
  });
  before.forEach((variable) => {
    if (!usedBefore.has(variable.id)) pairs.push({ before: variable });
  });

  pairs
    .map((pair) => {
      const address = pair.after?.address ?? pair.before?.address ?? '';
      return { ...pair, address };
    })
    .sort((left, right) => left.address.localeCompare(right.address))
    .forEach((pair, index) => {
      const { before: previous, after: next } = pair;
      if (previous && next && variableSignature(previous) === variableSignature(next)) return;
      const kind: ChangeKind = !previous ? 'add' : !next ? 'remove' : 'change';
      bump(counts, kind);
      const target = next ?? previous!;
      const label =
        kind === 'add'
          ? `新增 ${formatAddress(target.address, 'iec')}`
          : kind === 'remove'
            ? `删除 ${formatAddress(target.address, 'iec')}`
            : `修改 ${formatAddress(target.address, 'iec')}`;
      changes.push({
        key: `var-${next?.id ?? previous?.id ?? index}`,
        kind,
        label,
        meta: target.name,
        lines: diffLines(
          previous ? [describeVariableLine(previous)] : [],
          next ? [describeVariableLine(next)] : [],
        ),
      });
    });

  return { changes, counts };
}

/** 两份快照的差异（after 一般是「当前项目」） */
export function compareProjectSides(before: ProjectSide, after: ProjectSide): VersionComparison {
  const rungResult = compareRungs(before.project.rungs, after.project.rungs);
  const variableResult = compareVariables(before.project.variables, after.project.variables);
  return {
    summary: {
      rungs: rungResult.counts,
      variables: variableResult.counts,
      instrBefore: before.instrCount,
      instrAfter: after.instrCount,
      instrDelta: after.instrCount - before.instrCount,
      fingerprintBefore: before.fingerprint,
      fingerprintAfter: after.fingerprint,
      fingerprintSame: before.fingerprint === after.fingerprint,
      rungCountBefore: before.project.rungs.length,
      rungCountAfter: after.project.rungs.length,
      variableCountBefore: before.project.variables.length,
      variableCountAfter: after.project.variables.length,
    },
    rungs: rungResult.changes,
    variables: variableResult.changes,
  };
}

/** 导出用：把比较结果摊平成可读 JSON（行级 diff 保留 kind/text） */
export function serializeComparison(
  comparison: VersionComparison,
  meta: { beforeLabel: string; afterLabel: string; generatedAt: string; projectName: string },
): unknown {
  return {
    kind: 'laddermind-version-comparison',
    version: 1,
    projectName: meta.projectName,
    generatedAt: meta.generatedAt,
    before: meta.beforeLabel,
    after: meta.afterLabel,
    summary: comparison.summary,
    rungs: comparison.rungs,
    variables: comparison.variables,
  };
}
