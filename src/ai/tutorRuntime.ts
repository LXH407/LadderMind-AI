/**
 * 反向教学编排层（UI 唯一入口，类比 ai/index.ts）。
 *
 * 流程：入口 → 建会话（briefing）→ 开始（首问）→ 学生解释 → 判定 → 追问/收敛
 * → 生成盲区卡并落盘。模型不可用/断网时自动降级为脚本模式，流程不变。
 */
import type {
  BlindSpotCard,
  ConceptTagId,
  TutorEntry,
  TutorEntryKind,
  TutorMode,
  TutorSession,
  TutorSyncEvent,
} from '../types';
import { tutorStore, initTutorPersistence, persistTutorNow } from '../store/tutorStore';
import { projectStore } from '../store/projectStore';
import { simStore } from '../store/simStore';
import { aiStore } from '../store/aiStore';
import { downloadJson, sanitizeFilename } from '../utils/download';
import { nowIso } from '../utils/time';
import { buildBlindSpotCard, mergeBlindSpots } from './tutorBlindSpot';
import { getConceptTag, inferTagFromRung, inferTagFromText } from './tutorConcepts';
import { worstLevel } from './tutorEvaluator';
import { resolveCredentials } from './keyResolver';
import { modelEvaluator, tutorModelAvailable } from './tutorModel';
import { beginTutorSession, finishTutorSession, nextTutorTurn, startTutorSession } from './tutorSession';
import { publishTutorEvent } from './tutorSync';

function resolveTutorMode(): TutorMode {
  const { providerId, config } = aiStore.getState();
  if (providerId !== 'openai-compatible') return 'scripted';
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'scripted';
  return resolveCredentials(config).source === 'none' ? 'scripted' : 'live';
}

function tagLabelOf(tagId: ConceptTagId): string {
  return getConceptTag(tagId)?.label ?? tagId;
}

function notify(tone: 'info' | 'success' | 'warning' | 'danger', text: string): void {
  tutorStore.dispatch({ type: 'tutor/setNotice', notice: { tone, text } });
}

function publish(session: TutorSession, event: Omit<TutorSyncEvent, 'sessionId' | 'projectRev' | 'tagId' | 'tagLabel' | 'at'>): void {
  publishTutorEvent({
    ...event,
    sessionId: session.id,
    projectRev: session.projectRev,
    tagId: session.tags[0],
    tagLabel: tagLabelOf(session.tags[0]),
    at: nowIso(),
  });
}

export interface OpenTutorInput {
  kind?: TutorEntryKind;
  tagId?: ConceptTagId | null;
  rungIndex?: number | null;
  elementId?: string | null;
  address?: string | null;
  seedText?: string;
}

/** 解析入口上下文（选中梯级 / 元件 / 知识点 / 自由提问） */
export function resolveTutorEntry(input: OpenTutorInput): TutorEntry | null {
  const project = projectStore.getState().project;
  const selectedRungId = projectStore.getState().selectedRungId;
  const selectedOrder = project.rungs.find((rung) => rung.id === selectedRungId)?.order ?? null;
  const rungIndex = input.rungIndex ?? selectedOrder ?? project.rungs[0]?.order ?? 1;
  const tagId =
    input.tagId ??
    inferTagFromRung(project, rungIndex) ??
    inferTagFromText(input.seedText ?? '') ??
    // 从梯级进入但没识别到具体结构时，用「扫描周期」兜底（任何多梯级项目都成立）
    (input.kind === 'rung' ? 'scan-cycle' : null);
  if (!tagId) return null;
  return {
    kind: input.kind ?? 'concept',
    rungIndex,
    elementId: input.elementId ?? null,
    address: input.address ?? null,
    tagId,
    seedText: input.seedText,
  };
}

/** 打开会话（briefing，不产生 AI 追问） */
export function openTutorSession(input: OpenTutorInput): boolean {
  const entry = resolveTutorEntry(input);
  if (!entry) {
    notify('warning', '没识别出知识点：请先从下拉里选一个知识点，再开始。');
    return false;
  }
  const project = projectStore.getState().project;
  const sim = simStore.getState();
  const session = startTutorSession({ project, sim, entry, mode: resolveTutorMode() });
  tutorStore.dispatch({ type: 'tutor/open', session });
  publish(session, { kind: 'session-open', round: session.round, maxRounds: session.maxRounds });
  persistTutorNow();
  if (session.mode === 'scripted') {
    notify('info', '脚本模式：AI 同学按内置题库追问，判定只做关键词匹配，精度有限。');
  }
  return true;
}

/** 角色卡点「开始，我来解释」：生成第一条追问 */
export function beginTutorProbing(): void {
  const session = tutorStore.getState().session;
  if (!session) return;
  const project = projectStore.getState().project;
  const sim = simStore.getState();
  const result = beginTutorSession({ session, project, sim });
  tutorStore.dispatch({ type: 'tutor/setSession', session: result.session });
  if (result.peerTurn) {
    publish(result.session, {
      kind: 'peer-turn',
      round: result.session.round,
      maxRounds: result.session.maxRounds,
    });
  }
  persistTutorNow();
}

let submitting = false;

/** 提交一条解释；内部完成判定、追问或出卡 */
export async function submitTutorExplanation(text: string, unknownSignal = false): Promise<void> {
  const state = tutorStore.getState();
  const session = state.session;
  if (!session || submitting) return;
  if (session.phase === 'briefing') {
    beginTutorProbing();
    return;
  }
  if (session.phase !== 'probing' && session.phase !== 'paused') return;

  submitting = true;
  tutorStore.dispatch({ type: 'tutor/setBusy', busy: true });

  let working: TutorSession = session.phase === 'paused' ? { ...session, phase: 'probing' } : session;
  if (working.mode === 'live' && !tutorModelAvailable()) {
    working = { ...working, mode: 'scripted' };
    notify('warning', '模型不可用，已切换为内置脚本追问，练习流程不变。');
  }

  const project = projectStore.getState().project;
  const sim = simStore.getState();

  try {
    const result = await nextTutorTurn({
      session: working,
      project,
      sim,
      studentText: text,
      unknownSignal,
      mode: working.mode,
      modelEvaluator,
    });
    tutorStore.dispatch({ type: 'tutor/setSession', session: result.session });

    if (result.verdicts.length > 0) {
      publish(result.session, {
        kind: 'verdict',
        round: result.session.round,
        maxRounds: result.session.maxRounds,
        level: worstLevel(result.verdicts.map((verdict) => verdict.level)),
      });
    }
    if (result.peerTurn) {
      publish(result.session, {
        kind: 'peer-turn',
        round: result.session.round,
        maxRounds: result.session.maxRounds,
      });
    }
    if (result.done) {
      finalizeTutorSession(result.session);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : '未知错误';
    tutorStore.dispatch({ type: 'tutor/setBusy', busy: false });
    tutorStore.dispatch({ type: 'tutor/setNotice', notice: { tone: 'danger', text: `判定失败：${message}` } });
    tutorStore.dispatch({ type: 'tutor/setSession', session: { ...working, phase: 'probing' } });
    submitting = false;
    return;
  }

  tutorStore.dispatch({ type: 'tutor/setBusy', busy: false });
  submitting = false;
}

/** 收敛：生成盲区卡 → 合并同一知识点 → 落盘 → 发布 */
function finalizeTutorSession(session: TutorSession): void {
  const project = projectStore.getState().project;
  const card = buildBlindSpotCard({ session, project, mode: session.mode });

  if (card.level === 'clear') {
    persistTutorNow();
    notify('success', '这段你讲明白了：所有要点都覆盖到了，本次不生成盲区卡。');
    publish(session, { kind: 'session-end', level: 'clear', round: session.round });
    return;
  }

  const cards = mergeBlindSpots(tutorStore.getState().blindSpots, card);
  tutorStore.dispatch({ type: 'tutor/upsertCard', cards, blindSpotId: card.id });
  persistTutorNow();
  publish(session, {
    kind: 'blindspot',
    level: card.level,
    quote: card.quote.slice(0, 120),
    missedCount: card.missed.length,
    round: session.round,
  });
  notify('info', `已生成盲区卡：${card.tagLabel} · ${card.missed.length} 处没讲透。`);
}

/** 学生点「讲完了，出卡」 */
export async function finishTutorNow(): Promise<void> {
  const session = tutorStore.getState().session;
  if (!session || session.phase === 'converged' || session.phase === 'briefing') return;
  const project = projectStore.getState().project;
  const sim = simStore.getState();
  const finished = finishTutorSession({ session, project, sim });
  tutorStore.dispatch({ type: 'tutor/setSession', session: finished });
  finalizeTutorSession(finished);
}

/** 恢复条「继续」：回到 probing（已有历史追问，不重复生成） */
export function continuePausedTutor(): void {
  const session = tutorStore.getState().session;
  if (!session) return;
  tutorStore.dispatch({ type: 'tutor/setSession', session: { ...session, phase: 'probing' } });
}

/** 恢复条「直接出卡」 */
export async function flushPausedTutor(): Promise<void> {
  await finishTutorNow();
}

/** 放弃会话（保留已落盘的盲区卡） */
export function discardTutorSession(): void {
  tutorStore.dispatch({ type: 'tutor/close' });
  persistTutorNow();
}

/** 再练一次：沿用上次的知识点与梯级 */
export function retryTutorSession(): void {
  const session = tutorStore.getState().session;
  if (!session) return;
  const opened = openTutorSession({
    kind: session.entry.kind,
    tagId: session.tags[0],
    rungIndex: session.entry.rungIndex,
    elementId: session.entry.elementId,
    address: session.entry.address,
  });
  if (opened) beginTutorProbing();
}

/** 挂载时调用：读盘 + 订阅落盘 */
export function hydrateTutor(): void {
  initTutorPersistence();
}

function dateStamp(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}${month}${day}`;
}

/** 单卡导出 */
export function exportBlindSpot(card: BlindSpotCard): void {
  downloadJson(`laddermind-blindspot-${card.tagId}-${dateStamp()}.json`, card);
}

/** 全部导出（JSON，含导出时间与 schemaVersion） */
export function exportAllBlindSpots(): void {
  const { blindSpots } = tutorStore.getState();
  const project = projectStore.getState().project;
  downloadJson(`laddermind-blindspots-${sanitizeFilename(project.name)}-${dateStamp()}.json`, {
    schemaVersion: 1,
    exportedAt: nowIso(),
    projectId: project.id,
    projectName: project.name,
    cards: blindSpots,
  });
}
