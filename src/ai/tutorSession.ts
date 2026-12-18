/**
 * 会话编排：建会话、推进一轮、决定追问级别与收敛（docs §2.3 / §3.4 / §3.5）。
 *
 * 无副作用（除 id/时间），便于离线单测；store 与远程推送由 tutorRuntime 负责。
 */
import type {
  ConceptTag,
  LadderProject,
  NextTurnResult,
  SimState,
  TutorEntry,
  TutorExitReason,
  TutorMode,
  TutorSession,
  TutorTurn,
  UnderstandingLevel,
  UnderstandingVerdict,
} from '../types';
import { createId } from '../utils/id';
import { nowIso } from '../utils/time';
import { evaluateExplanation, worstLevel, type ModelEvaluator } from './tutorEvaluator';
import { buildTutorContext } from './tutorFacts';
import { getConceptTag, inferTagFromRung, isTagModelled } from './tutorConcepts';
import { guardPeerTurn } from './tutorPeerGuard';
import {
  buildClosingProbe,
  buildScriptVars,
  buildUnknownProbe,
  META_REPLY,
  pickScriptForTag,
  pickScriptedStep,
  type PickedStep,
} from './tutorScripts';

export const TUTOR_LIMITS = {
  /** 单标签 3 轮、双标签 4 轮，硬上限 5 */
  defaultMaxRounds: 3,
  hardMaxRounds: 5,
  hardTimeMs: 360_000,
  answerMaxChars: 800,
  /** 会话轮次上限（4 轮 × 3 条） */
  maxTurns: 12,
} as const;

const META_PATTERN = /你是不是不会|你错了|别装了|什么破\s*ai|你到底会不会|你讲错|答错了/;

function trimTurns(turns: TutorTurn[]): TutorTurn[] {
  return turns.length > TUTOR_LIMITS.maxTurns ? turns.slice(-TUTOR_LIMITS.maxTurns) : turns;
}

function makeTurn(
  session: TutorSession,
  index: number,
  role: TutorTurn['role'],
  content: string,
  extra: Partial<TutorTurn> = {},
): TutorTurn {
  return {
    id: createId('tt'),
    sessionId: session.id,
    index,
    role,
    content,
    createdAt: nowIso(),
    refs: [],
    ...extra,
  };
}

export interface StartTutorInput {
  project: LadderProject;
  sim: SimState;
  entry: TutorEntry;
  mode?: TutorMode;
  maxRounds?: number;
}

/** 建会话：只到 briefing 阶段，不产生任何 AI 追问（AC-02） */
export function startTutorSession(input: StartTutorInput): TutorSession {
  const project = input.project;
  const inferredTag = input.entry.tagId ?? inferTagFromRung(project, input.entry.rungIndex);
  const tagId = inferredTag ?? 'interlock';
  const context = buildTutorContext(project, input.sim, { ...input.entry, tagId });
  const script = pickScriptForTag(tagId, project);
  const tags = [tagId];

  return {
    id: createId('tutor'),
    projectId: project.id,
    projectRev: project.updatedAt,
    entry: { ...input.entry, tagId },
    tags,
    turns: [],
    phase: 'briefing',
    round: 1,
    maxRounds:
      input.maxRounds ??
      Math.min(TUTOR_LIMITS.hardMaxRounds, tags.length > 1 ? 4 : TUTOR_LIMITS.defaultMaxRounds),
    probeLevel: 1,
    mode: input.mode ?? 'scripted',
    scriptId: script?.id,
    facts: context.facts,
    startedAt: nowIso(),
    endedAt: null,
    exitReason: null,
    blindSpotId: null,
    peerOffline: false,
  };
}

function guardedPeerText(
  picked: PickedStep | null,
  session: TutorSession,
  project: LadderProject,
  sim: SimState,
): { text: string; refs: TutorTurn['refs']; level: 1 | 2 | 3 } | null {
  if (!picked) return null;
  const context = buildTutorContext(project, sim, session.entry);
  const guard = guardPeerTurn(picked.text, context);
  const text = guard.ok ? picked.text : guard.rewritten ?? picked.text;
  const refs = picked.step.refs.length > 0 ? picked.step.refs : context.refs.slice(0, 2);
  return { text, refs, level: picked.step.level };
}

/** briefing → probing：生成第一条追问 */
export function beginTutorSession(input: {
  session: TutorSession;
  project: LadderProject;
  sim: SimState;
}): { session: TutorSession; peerTurn: TutorTurn | null } {
  const { session, project, sim } = input;
  if (session.phase !== 'briefing') {
    return { session, peerTurn: session.turns.filter((turn) => turn.role === 'peer').slice(-1)[0] ?? null };
  }
  const context = buildTutorContext(project, sim, session.entry);
  const vars = buildScriptVars(context);
  const script = pickScriptForTag(session.tags[0], project);
  const picked = script ? pickScriptedStep({ script, session, vars }) : null;
  const peer = guardedPeerText(picked, session, project, sim);
  if (!peer) {
    return {
      session: { ...session, phase: 'converged', endedAt: nowIso(), exitReason: 'provider-error' },
      peerTurn: null,
    };
  }
  const peerTurn = makeTurn(session, 0, 'peer', peer.text, {
    probeLevel: peer.level,
    targetTagId: session.tags[0],
    refs: peer.refs,
  });
  return {
    session: { ...session, phase: 'probing', turns: [peerTurn] },
    peerTurn,
  };
}

/** 判定档位 → 下一轮该问哪一级（3.4：禁止跳级，跳过/讲错不升级） */
export function decideProbeLevel(round: number, verdicts: UnderstandingVerdict[]): 1 | 2 | 3 {
  const hasClear = verdicts.some((verdict) => verdict.level === 'clear');
  const allSkipped = verdicts.length > 0 && verdicts.every((verdict) => verdict.level === 'skipped');
  if (round <= 1) return 1;
  if (round === 2) return allSkipped ? 1 : 2;
  return hasClear ? 3 : 2;
}

function isMetaQuestion(text: string): boolean {
  return META_PATTERN.test(text.toLowerCase());
}

function unknownTier(text: string): 'A' | 'B' | 'C' | null {
  const trimmed = text.trim();
  const hasAddress = /[XYMT]\d{1,3}/i.test(trimmed);
  const explicitIgnorance =
    /不知道|不清楚|没学过|忘了|不懂|不会做|不会说|答不上来/.test(trimmed) && !hasAddress;
  if (explicitIgnorance && trimmed.length < 25) return 'A';
  if (/好像|大概|可能|也许|记不清|不确定/.test(trimmed)) return 'B';
  if (/同时算|一起算|并行/.test(trimmed)) return 'C';
  return null;
}

function unknownStreak(turns: TutorTurn[]): number {
  let streak = 0;
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index];
    if (turn.role !== 'student') continue;
    const skipped = turn.verdicts ? turn.verdicts.every((verdict) => verdict.level === 'skipped') : true;
    if (turn.unknownSignal || skipped) {
      streak += 1;
      continue;
    }
    break;
  }
  return streak;
}

function stopReason(input: {
  session: TutorSession;
  verdicts: UnderstandingVerdict[];
  turns: TutorTurn[];
  now: string;
  mode: TutorMode;
}): TutorExitReason | null {
  const { session, verdicts, turns, now, mode } = input;
  if (unknownStreak(turns) >= 2) return 'unknown';
  if (Date.parse(now) - Date.parse(session.startedAt) >= TUTOR_LIMITS.hardTimeMs) return 'timeout';
  // 脚本模式置信度上限是 0.55，完成阈值要相应放宽，否则永远无法判「讲清楚」
  const threshold = mode === 'scripted' ? 0.5 : 0.7;
  if (
    verdicts.length > 0 &&
    verdicts.every((verdict) => verdict.level === 'clear' && verdict.confidence >= threshold)
  ) {
    return 'completed';
  }
  if (session.round >= session.maxRounds) return 'max-rounds';
  // 连续两轮同一批要点没有任何新命中 → 无信息收敛
  const recent = turns.filter((turn) => turn.role === 'student').slice(-2);
  if (session.round >= 3 && recent.length === 2) {
    const first = recent[0].verdicts ?? [];
    const second = recent[1].verdicts ?? [];
    const noNewHits = second.every((verdict) => {
      const before = first.find((item) => item.pointId === verdict.pointId);
      return before && before.rule.matchedGroups.length === verdict.rule.matchedGroups.length;
    });
    if (noNewHits) return 'stalled';
  }
  return null;
}

function closingLine(reason: TutorExitReason, session: TutorSession, project: LadderProject, sim: SimState): string {
  const vars = buildScriptVars(buildTutorContext(project, sim, session.entry));
  switch (reason) {
    case 'completed':
      return '行，这段你讲明白了，我记一下。';
    case 'max-rounds':
    case 'stalled':
      return buildClosingProbe(vars);
    case 'unknown':
      return `没事，这个先记下来，回头看一眼 L${vars.rungNo} 就行。`;
    case 'timeout':
      return '时间到，我先出一张卡。';
    case 'project-changed':
      return '图改了，我按刚才你说的记。';
    default:
      return '我先按脚本问到这里。';
  }
}

export interface NextTutorTurnInput {
  session: TutorSession;
  project: LadderProject;
  sim: SimState;
  studentText: string;
  unknownSignal?: boolean;
  now?: string;
  mode?: TutorMode;
  modelEvaluator?: ModelEvaluator;
}

/**
 * 推进一步：学生解释 → 判定 → 决定追问 / 收敛。
 * 永不抛错：模型失败自动降级为规则判定。
 */
export async function nextTutorTurn(input: NextTutorTurnInput): Promise<NextTurnResult> {
  const { project, sim } = input;
  const now = input.now ?? nowIso();
  let session = input.session;

  if (session.phase === 'converged' || session.phase === 'closed') {
    return { session, peerTurn: null, verdicts: [], done: true, exitReason: session.exitReason ?? 'completed' };
  }

  const mode = input.mode ?? session.mode;
  const text = (input.studentText ?? '').slice(0, TUTOR_LIMITS.answerMaxChars).trim();
  session = { ...session, mode };

  // 项目被改过：不再继续追问，只允许出卡
  if (session.projectRev !== project.updatedAt) {
    const studentTurn = makeTurn(session, session.turns.length, 'student', text || '（项目已修改）', {
      unknownSignal: Boolean(input.unknownSignal),
    });
    const turns = trimTurns([...session.turns, studentTurn]);
    const peerTurn = makeTurn(session, turns.length, 'peer', closingLine('project-changed', session, project, sim), {
      probeLevel: session.probeLevel,
      refs: [{ kind: 'rung', rungIndex: session.entry.rungIndex ?? 1 }],
    });
    return {
      session: {
        ...session,
        turns: trimTurns([...turns, peerTurn]),
        phase: 'converged',
        endedAt: now,
        exitReason: 'project-changed',
      },
      peerTurn,
      verdicts: [],
      done: true,
      exitReason: 'project-changed',
    };
  }

  // 质疑「AI 是不是不会」：只解释角色设定，不计轮次、不泄题
  if (!input.unknownSignal && isMetaQuestion(text)) {
    const studentTurn = makeTurn(session, session.turns.length, 'student', text);
    const peerTurn = makeTurn(session, session.turns.length + 1, 'peer', META_REPLY, {
      probeLevel: session.probeLevel,
      refs: [{ kind: 'rung', rungIndex: session.entry.rungIndex ?? 1 }],
    });
    return {
      session: { ...session, turns: trimTurns([...session.turns, studentTurn, peerTurn]) },
      peerTurn,
      verdicts: [],
      done: false,
    };
  }

  const tag: ConceptTag | undefined = getConceptTag(session.tags[0]);
  const context = buildTutorContext(project, sim, { ...session.entry, tagId: session.tags[0] });
  const verdicts = tag
    ? await evaluateExplanation({
        text,
        tag,
        context,
        mode,
        modelEvaluator: mode === 'live' ? input.modelEvaluator : undefined,
      })
    : [];
  const level = verdicts.length > 0 ? worstLevel(verdicts.map((verdict) => verdict.level)) : 'skipped';

  const studentTurn = makeTurn(session, session.turns.length, 'student', text || '（未作答）', {
    verdicts,
    unknownSignal: Boolean(input.unknownSignal),
    verdictLevel: level,
  });
  let turns = trimTurns([...session.turns, studentTurn]);

  const reason = stopReason({ session, verdicts, turns, now, mode });
  if (reason) {
    const peerTurn = makeTurn(session, turns.length, 'peer', closingLine(reason, session, project, sim), {
      probeLevel: session.probeLevel,
      refs: [{ kind: 'rung', rungIndex: session.entry.rungIndex ?? 1 }],
    });
    turns = trimTurns([...turns, peerTurn]);
    return {
      session: {
        ...session,
        turns,
        phase: 'converged',
        endedAt: now,
        exitReason: reason,
        probeLevel: session.probeLevel,
      },
      peerTurn,
      verdicts,
      done: true,
      exitReason: reason,
    };
  }

  const tier = input.unknownSignal ? 'A' : unknownTier(text);
  const vars = buildScriptVars(context);
  let picked: PickedStep | null;
  let nextRound = session.round;
  let nextLevel = session.probeLevel;

  if (tier) {
    picked = buildUnknownProbe(tier, context, vars);
    nextLevel = tier === 'C' ? 2 : 1;
  } else {
    nextRound = session.round + 1;
    nextLevel = decideProbeLevel(nextRound, verdicts);
    const script = pickScriptForTag(session.tags[0], project);
    picked = script
      ? pickScriptedStep({
          script,
          session: { ...session, round: nextRound, probeLevel: nextLevel },
          vars,
          lastAnswer: text,
          lastVerdicts: verdicts.map((verdict) => verdict.level as UnderstandingLevel),
        })
      : null;
  }

  const nextSessionBase: TutorSession = { ...session, round: nextRound, probeLevel: nextLevel };
  const peer = guardedPeerText(picked, nextSessionBase, project, sim);
  if (!peer) {
    return {
      session: {
        ...nextSessionBase,
        turns,
        phase: 'converged',
        endedAt: now,
        exitReason: 'provider-error',
      },
      peerTurn: null,
      verdicts,
      done: true,
      exitReason: 'provider-error',
    };
  }

  const peerTurn = makeTurn(nextSessionBase, turns.length, 'peer', peer.text, {
    probeLevel: nextLevel,
    targetTagId: session.tags[0],
    refs: peer.refs,
  });

  return {
    session: {
      ...nextSessionBase,
      turns: trimTurns([...turns, peerTurn]),
      phase: 'probing',
    },
    peerTurn,
    verdicts,
    done: false,
  };
}

/** 学生点「讲完了，出卡」：立即收敛，已讲过的部分保留 */
export function finishTutorSession(input: {
  session: TutorSession;
  project: LadderProject;
  sim: SimState;
  now?: string;
}): TutorSession {
  const now = input.now ?? nowIso();
  const peerTurn = makeTurn(
    input.session,
    input.session.turns.length,
    'peer',
    closingLine('aborted-by-student', input.session, input.project, input.sim),
    {
      probeLevel: input.session.probeLevel,
      refs: [{ kind: 'rung', rungIndex: input.session.entry.rungIndex ?? 1 }],
    },
  );
  return {
    ...input.session,
    turns: trimTurns([...input.session.turns, peerTurn]),
    phase: 'converged',
    endedAt: now,
    exitReason: 'aborted-by-student',
  };
}

/** 结构未建模的标签（如上升沿）在卡片上要诚实标注 */
export function tagModelled(tagId: TutorSession['tags'][number], project: LadderProject): boolean {
  return isTagModelled(tagId, project);
}
