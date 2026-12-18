/**
 * Diff 的应用通路（docs/design.md §6.5 / §8.6）。
 *
 * 所有「应用 / 一键修复 / 采纳」都先进入 `aiStore.pendingDiff`，由 DiffPreviewModal 预览；
 * 只有用户确认后才在这里写入 projectStore，并保留一次撤销快照。
 *
 * 说明：本阶段 `projectStore` 尚未提供 `project/applyDiff` action（属于阶段 2 的文件），
 * 因此这里用现有 `project/load` 落地计算结果，作为适配层：
 *   applyDiff 落地后，把 applyProjectPatch 内部替换成 dispatch({type:'project/applyDiff'}) 即可，
 *   其余（过期校验、撤销、定位、审计）无需改动。
 */
import type { AIDiff, AnyDiffOp, CardApplyState, DiagnosisCard, LadderProject } from '../types';
import { applyOpsToProject, isDiffStale, normalizeOps } from './diffBuilder';
import { aiStore } from '../store/aiStore';
import { projectStore } from '../store/projectStore';
import { uiStore } from '../store/uiStore';
import { nowIso } from '../utils/time';

function toast(tone: 'info' | 'success' | 'warning' | 'danger', message: string): void {
  const item = { id: `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, tone, message };
  uiStore.dispatch({ type: 'ui/pushToast', toast: item });
  window.setTimeout(() => uiStore.dispatch({ type: 'ui/dismissToast', id: item.id }), 3400);
}

/** 打开 Diff 预览（卡片：应用 / 一键修复 / 采纳 都走这里） */
export function openDiffPreview(diff: AIDiff, messageId: string, cardId: string): void {
  const project = projectStore.getState().project;
  if (isDiffStale(diff, project)) {
    aiStore.dispatch({ type: 'ai/updateCardState', messageId, cardId, applyState: 'stale' });
    aiStore.dispatch({
      type: 'ai/setNotice',
      notice: { tone: 'warning', text: '该建议基于旧的项目版本生成，已禁止一键应用，请重新生成后再试。' },
    });
    toast('warning', '建议已过期：项目在生成后被修改，请重新生成');
    return;
  }
  aiStore.dispatch({ type: 'ai/openDiff', pending: { diff, messageId, cardId } });
}

/** 关闭预览；applyState=rejected 表示用户取消 */
export function closeDiffPreview(applyState: CardApplyState = 'rejected'): void {
  aiStore.dispatch({ type: 'ai/closeDiff', applyState });
}

export interface ApplyDiffResult {
  ok: boolean;
  reason?: string;
}

/**
 * 落地 Diff：复核过期 → 只应用勾选项 → 重排 → 落盘（projectStore 变更会触发持久化）
 * → 记录一次性撤销 → 定位新增/修改的梯级。
 */
export function confirmApplyDiff(diff: AIDiff, selectedOps: AnyDiffOp[], messageId: string, cardId: string): ApplyDiffResult {
  const before = projectStore.getState().project;
  if (isDiffStale(diff, before)) {
    aiStore.dispatch({ type: 'ai/updateCardState', messageId, cardId, applyState: 'stale' });
    closeDiffPreview('stale');
    toast('warning', '项目已被修改，本次 Diff 已过期，请重新生成');
    return { ok: false, reason: 'stale' };
  }

  const ops = normalizeOps(selectedOps, before);
  if (ops.length === 0) {
    toast('warning', '没有勾选任何变更');
    return { ok: false, reason: 'empty' };
  }

  const { project, focusRungId } = applyOpsToProject(before, ops);
  applyProjectPatch(project);
  if (focusRungId) locateRung(focusRungId);

  aiStore.dispatch({
    type: 'ai/markApplied',
    undo: { project: before, title: diff.title, at: nowIso(), messageId, cardId },
  });
  aiStore.dispatch({ type: 'ai/setNotice', notice: null });
  toast('success', `已应用：${diff.title}（可在 Copilot 顶部撤销一次）`);
  return { ok: true };
}

/**
 * 把计算好的项目写回 store（适配层）。
 * 阶段 2 提供 project/applyDiff 后，只需替换这一处实现。
 */
function applyProjectPatch(project: LadderProject): void {
  projectStore.dispatch({ type: 'project/load', project, source: 'local' });
}

/** 撤销最近一次应用（只保留一次） */
export function undoLastApply(): void {
  const { undo } = aiStore.getState();
  if (!undo) {
    toast('info', '没有可撤销的 AI 变更');
    return;
  }
  projectStore.dispatch({ type: 'project/load', project: undo.project, source: 'local' });
  aiStore.dispatch({ type: 'ai/updateCardState', messageId: undo.messageId, cardId: undo.cardId, applyState: 'rejected' });
  aiStore.dispatch({ type: 'ai/clearUndo' });
  toast('info', `已撤销：${undo.title}`);
}

/** 选中并高亮指定梯级（滚动到视口中央，1.5s 闪烁） */
export function locateRung(rungId: string | null): void {
  if (!rungId) return;
  projectStore.dispatch({ type: 'project/selectRung', rungId });
  window.setTimeout(() => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('.lm-panel--ladder .lm-rung'));
    const index = projectStore.getState().project.rungs.findIndex((rung) => rung.id === rungId);
    const node = index >= 0 ? nodes[index] : null;
    if (!node) return;
    node.scrollIntoView({ block: 'center', behavior: 'smooth' });
    node.classList.add('is-copilot-focus');
    window.setTimeout(() => node.classList.remove('is-copilot-focus'), 1500);
  }, 60);
}

/** 诊断卡「定位」：优先 target.rungId，其次按 rungIndex 反查 */
export function locateCard(card: DiagnosisCard): void {
  const project = projectStore.getState().project;
  const rungId =
    card.target?.rungId ??
    (card.rungIndex ? project.rungs.find((rung) => rung.order === card.rungIndex)?.id : undefined) ??
    null;
  if (!rungId) {
    toast('info', '该诊断没有可定位的梯级');
    return;
  }
  locateRung(rungId);
}
