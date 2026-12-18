/**
 * 注入 / 恢复 / 结束（docs §7.3）。
 *
 * 注入只产出两样东西：会话（可持久化、不含 UI 可见的答案）与运行态（内存单例）。
 * 项目本身永远不被写入任何故障字段（F-01 / B-06）。
 */
import type { LadderProject, SimState } from '../types';
import type {
  AnswerKey,
  BlindBoxSession,
  BlindBoxStatus,
  FaultCandidate,
  FaultCategory,
  FaultInstance,
  FaultRuntime,
  InjectResult,
  JitterParams,
  JudgeResult,
  RootCauseHypothesis,
  TimelineEntry,
} from '../types/faults';
import { createId } from '../utils/id';
import { buildCandidates, buildPatches, gateProject } from './candidates';
import { getFaultSpec } from './registry';
import { judgeRootCause } from './judge';
import { pickWithSeed } from './rng';
import { applyShadowPatches, fingerprintProject } from './shadow';
import { createRuntime } from './runtime';

/** 物化触发时刻：抖动只存前 32 个偏移用于复核，运行时按 (period, phase) 取模判定 */
function materializeSchedule(category: FaultCategory, params: FaultInstance['params']): number[] {
  if (category !== 'sensor-jitter') return [];
  const jitter = params as JitterParams;
  const start = 2 + jitter.phaseOffset;
  return Array.from({ length: 32 }, (_, index) => start + index * Math.max(1, jitter.periodScans));
}

export interface InjectInput {
  project: LadderProject;
  sim: SimState;
  seed: number;
  /** 演示 / 回归可锁定类别；正常抽题传 undefined */
  category?: FaultCategory;
  now: string;
}

export function injectFault(input: InjectInput): InjectResult {
  const { project, sim, seed, now } = input;

  if (sim.plcMode !== 'mock') {
    return { ok: false, reason: '排障训练仅在模拟 PLC 下可用' };
  }

  const gate = gateProject(project);
  if (!gate.ok) return { ok: false, reason: gate.reason };

  let pool = buildCandidates(project);
  if (input.category) pool = pool.filter((candidate) => candidate.spec.id === input.category);
  if (pool.length === 0) {
    return {
      ok: false,
      reason: input.category
        ? '当前程序没有该类型的可解训练场景，换一类或换模板再试'
        : '当前程序没有适合的排障训练场景（建议先补一个定时器或互锁）',
    };
  }

  const candidate = pickWithSeed<FaultCandidate>(seed, 'blindbox-pick', pool, (item) => 1 / item.spec.level);
  if (!candidate) return { ok: false, reason: '抽题失败，请重试' };

  const spec = candidate.spec;
  const params = candidate.params;
  const answerKey = spec.answerKey(params, project);
  const shadowPatch = buildPatches(spec, params, project);
  const shadowProject = shadowPatch.length > 0 ? applyShadowPatches(project, shadowPatch) : null;

  const instance: FaultInstance = {
    id: createId('fault'),
    category: spec.id,
    params,
    answerKey,
    schedule: materializeSchedule(spec.id, params),
    armAtScan: null,
    shadowPatch,
    resolverVersion: 1,
    createdAt: now,
  };

  const runtime = createRuntime({ instance, shadowProject });

  const session: BlindBoxSession = {
    id: createId('blindbox'),
    status: 'active',
    seed,
    resolverVersion: 1,
    instance,
    projectFingerprint: fingerprintProject(project),
    startedAt: now,
    endedAt: null,
    statusLog: [{ at: now, from: 'arming', to: 'active', reason: '抽题通过三道门禁' }],
    hintLevelUsed: 0,
    hintUsedAt: [],
    attempts: [],
    judge: null,
    timeline: [
      {
        seq: 1,
        at: now,
        scanCount: sim.scanCount,
        kind: 'session-start',
        detail: '排障训练开始',
        data: { seed },
      },
    ],
    metrics: {
      stepCount: 0,
      forceCount: 0,
      studentTurns: 0,
      invalidTurns: 0,
      pausedMs: 0,
      scanCountAtStart: sim.scanCount,
      scanCountAtEnd: sim.scanCount,
    },
    coachTurns: [],
    observedAddresses: [],
    observedAreas: [],
    forcedInputs: [],
    suspendedAt: null,
    coachProviderId: 'local-coach',
  };

  return { ok: true, session, runtime };
}

/** 刷新恢复：按 seed + category + params + shadowPatch 精确重建（不重抽题） */
export function restoreFault(session: BlindBoxSession, project: LadderProject): FaultRuntime | null {
  if (session.status !== 'active' && session.status !== 'suspended') return null;
  if (!getFaultSpec(session.instance.category)) return null;
  if (fingerprintProject(project) !== session.projectFingerprint) return null;

  const shadowProject =
    session.instance.shadowPatch.length > 0
      ? applyShadowPatches(project, session.instance.shadowPatch)
      : null;

  return createRuntime({ instance: session.instance, shadowProject });
}

export function transitionStatus(
  session: BlindBoxSession,
  status: BlindBoxStatus,
  reason: string,
  now: string,
): BlindBoxSession {
  if (session.status === status) return session;
  const entry: TimelineEntry = {
    seq: (session.timeline[session.timeline.length - 1]?.seq ?? 0) + 1,
    at: now,
    scanCount: session.metrics.scanCountAtEnd,
    kind: status === 'suspended' ? 'suspend' : status === 'active' ? 'resume' : status === 'revealed' ? 'reveal' : 'abort',
    detail: reason,
  };
  return {
    ...session,
    status,
    endedAt: status === 'resolved' || status === 'revealed' || status === 'aborted' ? now : null,
    suspendedAt: status === 'suspended' ? now : null,
    statusLog: [...session.statusLog, { at: now, from: session.status, to: status, reason }],
    timeline: [...session.timeline, entry],
  };
}

export function revealFault(session: BlindBoxSession, now: string): BlindBoxSession {
  if (session.status === 'resolved' || session.status === 'aborted') return session;
  return transitionStatus(session, 'revealed', '提示用尽或超时，揭晓标准答案（定位分计 0）', now);
}

export function abortFault(session: BlindBoxSession, reason: string, now: string): BlindBoxSession {
  if (session.status === 'resolved' || session.status === 'revealed' || session.status === 'aborted') return session;
  return transitionStatus(session, 'aborted', reason, now);
}

export interface ResolveOutput {
  judge: JudgeResult;
  session: BlindBoxSession;
}

/** 提交根因 → 引擎判定（模型不参与判卷） */
export function resolveFault(input: {
  session: BlindBoxSession;
  hypothesis: RootCauseHypothesis;
  now: string;
  scanCount: number;
}): ResolveOutput {
  const { session, hypothesis, now, scanCount } = input;
  const attempt = session.attempts.length + 1;
  const judge = judgeRootCause(session.instance, hypothesis, attempt);
  const resolved = judge.verdict === 'correct';

  const entries: TimelineEntry[] = [
    {
      seq: (session.timeline[session.timeline.length - 1]?.seq ?? 0) + 1,
      at: now,
      scanCount,
      kind: 'hypothesis',
      detail: `提交根因假设 · 第 ${attempt} 次`,
      data: { category: hypothesis.category, address: hypothesis.address },
    },
    {
      seq: (session.timeline[session.timeline.length - 1]?.seq ?? 1) + 2,
      at: now,
      scanCount,
      kind: 'judge',
      detail: `判定 ${judge.verdict} · 定位分 ${judge.points}/40`,
      data: { verdict: judge.verdict, points: judge.points },
    },
  ];

  if (resolved) {
    entries.push({
      seq: entries[entries.length - 1].seq + 1,
      at: now,
      scanCount,
      kind: 'resolve',
      detail: '定位成功，生成复盘',
    });
  }

  return {
    judge,
    session: {
      ...session,
      attempts: [...session.attempts, hypothesis],
      judge,
      status: resolved ? 'resolved' : session.status,
      endedAt: resolved ? now : session.endedAt,
      metrics: { ...session.metrics, scanCountAtEnd: scanCount },
      statusLog: resolved
        ? [...session.statusLog, { at: now, from: session.status, to: 'resolved' as BlindBoxStatus, reason: '根因判定正确' }]
        : session.statusLog,
      timeline: [...session.timeline, ...entries],
    },
  };
}

/** 把候选答案翻译成「教师视角」的一行摘要（仅复盘使用） */
export function describeAnswerKey(answerKey: AnswerKey): string {
  return answerKey.summary;
}
