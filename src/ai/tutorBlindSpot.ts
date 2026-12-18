/**
 * 知识盲区卡片：建卡、合并、聚合（docs §5）。
 *
 * 卡片是「证据卡」：引文必须是学生原话，未讲透的要点必须带正确要点与回看定位。
 * 同一项目 + 同一知识点多次练习时按合并键归并，保留最近 10 次档位轨迹。
 */
import type {
  BlindSpotCard,
  CoveredPoint,
  LadderProject,
  MissedPoint,
  TutorSession,
  UnderstandingLevel,
  UnderstandingVerdict,
} from '../types';
import { createId } from '../utils/id';
import { nowIso } from '../utils/time';
import { getConceptTag } from './tutorConcepts';
import { getRubric } from './tutorRubrics';
import { levelSeverity, worstLevel } from './tutorEvaluator';

const MAX_OCCURRENCES = 10;

function allVerdicts(session: TutorSession): UnderstandingVerdict[] {
  return session.turns
    .filter((turn) => turn.role === 'student')
    .flatMap((turn) => turn.verdicts ?? []);
}

/**
 * 每个要点取「最后一次明确讲到」的判定：
 * - 明确讲到 = 档位非 skipped，或命中了要点要素；
 * - 本轮没提到该要点时保留上一次的判定，避免把已讲过的要点误判成跳过。
 */
function resolveByPoint(verdicts: UnderstandingVerdict[]): Map<string, UnderstandingVerdict> {
  const map = new Map<string, UnderstandingVerdict>();
  verdicts.forEach((verdict) => {
    const explicit = verdict.level !== 'skipped' || verdict.rule.matchedGroups.length > 0;
    if (!map.has(verdict.pointId) || explicit) map.set(verdict.pointId, verdict);
  });
  return map;
}

function longestStudentSentence(session: TutorSession): string {
  const sentences = session.turns
    .filter((turn) => turn.role === 'student')
    .flatMap((turn) => turn.content.split(/[。！？!?；;\n]+/))
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  return sentences.sort((left, right) => right.length - left.length)[0] ?? '（本轮未提及）';
}

function practiceHint(project: LadderProject, session: TutorSession, tagId: string): string {
  const rungIndex = session.entry.rungIndex ?? project.rungs[0]?.order ?? 1;
  const rung = project.rungs.find((item) => item.order === rungIndex);
  const elements = rung?.elements ?? [];
  const projectInputs = project.rungs.flatMap((item) =>
    item.elements
      .filter((element) => element.kind === 'NO' && /^X/i.test(element.address))
      .map((element) => element.address.toUpperCase()),
  );
  const inputs = elements
    .filter((element) => element.kind === 'NO' && /^X/i.test(element.address))
    .map((element) => element.address.toUpperCase());
  const outputs = elements
    .filter((element) => element.kind === 'COIL')
    .map((element) => element.address.toUpperCase());
  const allOutputs = project.rungs.flatMap((item) =>
    item.elements.filter((element) => element.kind === 'COIL').map((element) => element.address.toUpperCase()),
  );

  const addrA = inputs[0] ?? projectInputs[0] ?? '';
  const addrB = inputs[1] ?? projectInputs.find((address) => address !== addrA) ?? '';
  const outA = outputs[0] ?? allOutputs[0] ?? '';
  const outB = allOutputs.find((address) => address !== outA) ?? outA;

  if (tagId === 'interlock' && addrA && addrB && outA) {
    return `下次试试：${addrA} 和 ${addrB} 同时按下，${outA} 和 ${outB} 谁先亮？`;
  }
  if (tagId === 'timer-reset') {
    return `下次试试：${outA || addrA} 灭一下又亮，定时器会不会从 0 重新计时？`;
  }
  return `下次试试：用一句话说清 L${rungIndex} 里 ${addrA || '输入'} 和 ${outA || '输出'} 的关系。`;
}

export interface BuildBlindSpotInput {
  session: TutorSession;
  project: LadderProject;
  mode: BlindSpotCard['mode'];
}

/** 生成盲区卡；全部要点讲清楚时 level='clear'，调用方不落库 */
export function buildBlindSpotCard(input: BuildBlindSpotInput): BlindSpotCard {
  const { session, project } = input;
  const tagId = session.tags[0];
  const tag = getConceptTag(tagId);
  const rubric = getRubric(tagId);
  const verdicts = allVerdicts(session);
  const resolved = resolveByPoint(verdicts);
  const now = nowIso();

  const missed: MissedPoint[] = [];
  const covered: CoveredPoint[] = [];
  rubric.forEach((point) => {
    const verdict = resolved.get(point.id);
    const level: UnderstandingLevel = verdict?.level ?? 'skipped';
    if (level === 'clear') {
      covered.push({ pointId: point.id, label: point.label, quote: verdict?.evidence[0] ?? '' });
      return;
    }
    missed.push({
      pointId: point.id,
      label: point.label,
      level,
      quote: verdict?.evidence[0],
      note: verdict?.note ?? '本轮未提及',
      correctStatement: point.correctStatement,
    });
  });

  const levels = Array.from(resolved.values()).map((verdict) => verdict.level);
  const overall = levels.length > 0 ? worstLevel(levels) : 'skipped';
  const confidences = Array.from(resolved.values()).map((verdict) => verdict.confidence);
  // 引文优先取「最差档位」那条的学生原话，保证卡片引用的就是没讲透的那句话
  const quote =
    [...missed]
      .sort((left, right) => levelSeverity(right.level) - levelSeverity(left.level))
      .find((point) => point.quote)?.quote ??
    missed.find((point) => point.quote)?.quote ??
    longestStudentSentence(session);
  const reviewHint = tag?.reviewHint(project) ?? { rungIndex: session.entry.rungIndex, addresses: [], hint: '回看本梯级' };
  const unmodelled = tag ? tag.detect(project) === null : false;

  return {
    id: createId('bs'),
    sessionId: session.id,
    projectId: project.id,
    projectName: project.name,
    tagId,
    tagLabel: tag?.label ?? tagId,
    level: overall,
    quote,
    missed,
    covered,
    review: {
      rungIndex: session.entry.rungIndex ?? reviewHint.rungIndex,
      addresses: reviewHint.addresses,
      exampleId: reviewHint.exampleId,
      hint: reviewHint.hint,
    },
    nextPractice: practiceHint(project, session, tagId),
    confidence: confidences.length > 0 ? Math.min(...confidences) : 0.55,
    needsReview: input.mode === 'scripted' || unmodelled || confidences.some((value) => value < 0.6),
    mode: input.mode,
    createdAt: now,
    updatedAt: now,
    occurrences: [{ at: now, sessionId: session.id, level: overall, quote: missed[0]?.quote }],
    status: 'new',
    active: true,
  };
}

/** 合并键：projectId + '::' + tagId */
export function blindSpotKey(card: Pick<BlindSpotCard, 'projectId' | 'tagId'>): string {
  return `${card.projectId}::${card.tagId}`;
}

/** 返回新数组，不改入参；同一知识点多次出现时合并并累计次数 */
export function mergeBlindSpots(existing: BlindSpotCard[], incoming: BlindSpotCard): BlindSpotCard[] {
  const key = blindSpotKey(incoming);
  const index = existing.findIndex((card) => blindSpotKey(card) === key);
  if (index < 0) return [...existing, incoming];

  const previous = existing[index];
  const occurrences = [...previous.occurrences];
  const alreadyCounted = occurrences.some((item) => item.sessionId === incoming.sessionId);
  if (!alreadyCounted) {
    occurrences.push({
      at: incoming.updatedAt,
      sessionId: incoming.sessionId,
      level: incoming.level,
      quote: incoming.quote,
    });
  }
  const trimmed = occurrences.slice(-MAX_OCCURRENCES);
  const improving = levelSeverity(incoming.level) < levelSeverity(previous.level);
  const resolved = incoming.level === 'clear';

  const merged: BlindSpotCard = {
    ...incoming,
    id: previous.id,
    createdAt: previous.createdAt,
    occurrences: trimmed,
    status: resolved ? 'resolved' : improving ? 'improving' : 'repeated',
    active: !resolved,
  };

  const next = [...existing];
  next[index] = merged;
  return next;
}

export interface BlindSpotAggregate {
  tagId: string;
  tagLabel: string;
  count: number;
  level: UnderstandingLevel;
  recent: UnderstandingLevel[];
  active: boolean;
}

/** 档案抽屉用的聚合视图：按知识点归并，圆点 = 最近 5 次档位 */
export function aggregateBlindSpots(cards: BlindSpotCard[]): BlindSpotAggregate[] {
  const map = new Map<string, BlindSpotAggregate>();
  cards.forEach((card) => {
    const current = map.get(card.tagId);
    if (!current) {
      map.set(card.tagId, {
        tagId: card.tagId,
        tagLabel: card.tagLabel,
        count: card.occurrences.length,
        level: card.level,
        recent: card.occurrences.slice(-5).map((item) => item.level),
        active: card.active,
      });
      return;
    }
    current.count += card.occurrences.length;
    current.recent = [...current.recent, ...card.occurrences.slice(-5).map((item) => item.level)].slice(-5);
    if (levelSeverity(card.level) > levelSeverity(current.level)) current.level = card.level;
    current.active = current.active || card.active;
  });
  return Array.from(map.values()).sort((left, right) => right.count - left.count);
}

/** 重复出现时的标题后缀（锁定文案，docs §5.4） */
export function blindSpotTitle(card: BlindSpotCard): string {
  const times = card.occurrences.length;
  if (times <= 1) return `知识盲区 · ${card.tagLabel}`;
  if (times === 2) return `知识盲区 · ${card.tagLabel}（第 2 次）`;
  return `知识盲区 · ${card.tagLabel}（第 ${times} 次 · 一直卡在这里）`;
}
