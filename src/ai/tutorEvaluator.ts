/**
 * 讲解判定：规则层 + 可选模型层 + 保守融合（docs §4.5）。
 *
 * 铁律：
 * 1. 判定必须以规则结果为准：模型只能把档位往下拉（更保守），不能升级为「讲清楚」；
 * 2. 每条判定必须附学生原话的连续子串作为证据，没有证据不判「讲清楚」（T-03）；
 * 3. 规则层明细（命中/缺失/否定/矛盾）要能在 UI 里展开，判定是可解释的。
 */
import type {
  ConceptTag,
  ConceptTagId,
  LadderProject,
  RubricPoint,
  RuleEvaluationDetail,
  TutorContext,
  TutorEntry,
  TutorMode,
  UnderstandingLevel,
  UnderstandingVerdict,
} from '../types';
import { getRubric } from './tutorRubrics';

export const LEVEL_LABELS: Record<UnderstandingLevel, string> = {
  clear: '讲清楚',
  vague: '含糊',
  skipped: '跳过',
  wrong: '讲错',
};

export const LEVEL_SYMBOLS: Record<UnderstandingLevel, string> = {
  clear: '✓',
  vague: '⚠',
  skipped: '—',
  wrong: '✕',
};

const SEVERITY: Record<UnderstandingLevel, number> = {
  clear: 0,
  skipped: 1,
  vague: 2,
  wrong: 3,
};

export function levelSeverity(level: UnderstandingLevel): number {
  return SEVERITY[level];
}

export function worstLevel(levels: UnderstandingLevel[]): UnderstandingLevel {
  return levels.reduce<UnderstandingLevel>(
    (worst, level) => (SEVERITY[level] > SEVERITY[worst] ? level : worst),
    'clear',
  );
}

/** 全角转半角 + 去空白 + 小写，只用于关键词比对，不改变原话证据 */
export function normalizeText(text: string): string {
  return text
    .replace(/[\uff01-\uff5e]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

function splitSentences(text: string): string[] {
  return text
    .split(/[。！？!?；;\n]+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function hasKeyword(normalized: string, keyword: string): boolean {
  const key = normalizeText(keyword);
  return key.length > 0 && normalized.includes(key);
}

function matchedKeywords(normalized: string, keywords: string[]): string[] {
  return keywords.filter((keyword) => hasKeyword(normalized, keyword));
}

/** 关键词前后 10 字窗口内出现否定词（只用于错误说法，不用于必备要素） */
function isNegatedAround(normalized: string, keyword: string): boolean {
  const key = normalizeText(keyword);
  if (!key) return false;
  const negation = /[不没非别]/;
  const clauseOf = (text: string, side: 'before' | 'after'): string => {
    const parts = text.split(/[，,。.？?！!；;、\n]/);
    return side === 'before' ? parts[parts.length - 1] : parts[0];
  };
  let index = normalized.indexOf(key);
  while (index >= 0) {
    const before = clauseOf(normalized.slice(Math.max(0, index - 10), index), 'before');
    const after = clauseOf(normalized.slice(index + key.length, index + key.length + 10), 'after');
    if (negation.test(before) || negation.test(after)) return true;
    index = normalized.indexOf(key, index + 1);
  }
  return false;
}

function pickEvidence(sentences: string[], keywords: string[]): string[] {
  const evidence: string[] = [];
  sentences.forEach((sentence) => {
    if (evidence.length >= 2) return;
    const normalized = normalizeText(sentence);
    if (keywords.some((keyword) => hasKeyword(normalized, keyword))) {
      evidence.push(sentence.slice(0, 120));
    }
  });
  return evidence;
}

function extractAddresses(text: string): string[] {
  const matches = text.toUpperCase().match(/[XYMT]\d{1,3}/g) ?? [];
  return Array.from(new Set(matches));
}

const PRONOUNS = ['它', '这个', '那个', '东西', '啥', '反正', '那个啥'];

function pronounHeavy(normalized: string): boolean {
  if (normalized.length < 12) return false;
  const hits = PRONOUNS.reduce((total, word) => {
    let count = 0;
    let index = normalized.indexOf(word);
    while (index >= 0) {
      count += 1;
      index = normalized.indexOf(word, index + word.length);
    }
    return total + count;
  }, 0);
  return hits * 3 >= normalized.length;
}

/** 与图中事实矛盾的说法（元件种类 / 定时器预设） */
export function findContradictions(text: string, project: LadderProject): string[] {
  const normalized = normalizeText(text);
  const contradictions: string[] = [];

  project.rungs.forEach((rung) => {
    rung.elements.forEach((element) => {
      const address = element.address.toUpperCase();
      if (!/^[XYMT]\d{1,3}$/.test(address)) return;
      const claimsNo = new RegExp(`${address}(是|为|的)?常开`).test(normalized);
      const claimsNc = new RegExp(`${address}(是|为|的)?常闭`).test(normalized);
      if (element.kind === 'NC' && claimsNo && !contradictions.some((item) => item.includes(address))) {
        contradictions.push(`称 ${address} 为常开，图中实际是常闭（L${rung.order}）`);
      }
      if (element.kind === 'NO' && claimsNc && rung.order && !contradictions.some((item) => item.includes(address))) {
        contradictions.push(`称 ${address} 为常闭，图中实际是常开（L${rung.order}）`);
      }
      if (element.kind === 'TON' && element.presetMs) {
        const timerPattern = new RegExp(`${address}[^0-9]{0,6}(\\d+(?:\\.\\d+)?)秒`);
        const match = timerPattern.exec(normalized);
        if (match) {
          const claimed = Number(match[1]);
          const actual = element.presetMs / 1000;
          if (Number.isFinite(claimed) && Math.abs(claimed - actual) > 0.001) {
            contradictions.push(`称 ${address} 是 ${claimed} 秒，图中预设 ${actual} 秒`);
          }
        }
      }
    });
  });

  return contradictions;
}

interface RuleOutcome {
  level: UnderstandingLevel;
  confidence: number;
  note: string;
  evidence: string[];
  detail: RuleEvaluationDetail;
}

function evaluatePointWithRules(
  point: RubricPoint,
  text: string,
  context: TutorContext,
  contradictions: string[],
): RuleOutcome {
  const normalized = normalizeText(text);
  const sentences = splitSentences(text);
  const groupHits = point.mustMention.map((group) => matchedKeywords(normalized, group));
  const matchedGroups = groupHits
    .map((hits, index) => (hits.length > 0 ? `${point.id}.g${index + 1}` : ''))
    .filter(Boolean);
  const missingGroups = groupHits
    .map((hits, index) => (hits.length === 0 ? `${point.id}.g${index + 1}` : ''))
    .filter(Boolean);
  const coverage = point.mustMention.length > 0 ? matchedGroups.length / point.mustMention.length : 0;
  const vagueMarkers = matchedKeywords(normalized, point.vagueMarkers);
  const wrongHits = matchedKeywords(normalized, point.wrongPatterns).filter(
    (keyword) => !isNegatedAround(normalized, keyword),
  );
  const addressHits = extractAddresses(text).filter((address) =>
    context.project.variables.some((variable) => variable.address === address),
  );
  const pronouns = pronounHeavy(normalized);
  // 事实矛盾只归因到「正确要点里提到同一地址」的要点；no-nc 整条都受影响
  const contradictionAddress = (item: string): string => /[XYMT]\d{1,3}/.exec(item)?.[0] ?? '';
  const relevantContradictions = contradictions.filter((item) => {
    const address = contradictionAddress(item);
    if (!address) return false;
    // 定时器预设错误只影响「预设值」要点
    if (item.includes('秒')) return point.id.includes('preset');
    if (point.tagId === 'no-nc') return true;
    return point.correctStatement.includes(address);
  });

  const detail: RuleEvaluationDetail = {
    matchedGroups,
    missingGroups,
    negated: wrongHits.length === 0 && point.wrongPatterns.some((keyword) => isNegatedAround(normalized, keyword)),
    addressHits,
    contradictions: relevantContradictions,
    vagueMarkers,
  };

  const baseEvidence = pickEvidence(
    sentences,
    groupHits.flat().length > 0 ? groupHits[groupHits.length - 1] : point.vagueMarkers,
  );

  if (relevantContradictions.length > 0) {
    return {
      level: 'wrong',
      confidence: 0.9,
      note: `与你图中的事实不符：${relevantContradictions[0]}`,
      evidence: pickEvidence(sentences, addressHits).slice(0, 2),
      detail,
    };
  }

  if (wrongHits.length > 0) {
    return {
      level: 'wrong',
      confidence: 0.9,
      note: `说法与要点不符：出现了「${wrongHits[0]}」`,
      evidence: pickEvidence(sentences, wrongHits),
      detail,
    };
  }

  if (coverage === 1 && vagueMarkers.length === 0 && !pronouns) {
    return {
      level: 'clear',
      confidence: addressHits.length > 0 ? 0.9 : 0.85,
      note: '要点要素齐全，且指向了具体地址',
      evidence: baseEvidence,
      detail,
    };
  }

  if (coverage > 0 || vagueMarkers.length > 0 || pronouns) {
    const reason =
      vagueMarkers.length > 0
        ? `只说到「${vagueMarkers[0]}」，没有展开具体环节`
        : `只覆盖 ${matchedGroups.length}/${point.mustMention.length} 个要素${missingGroups.length > 0 ? '，还缺关键一环' : ''}`;
    return {
      level: 'vague',
      confidence: vagueMarkers.length > 0 ? 0.62 : 0.68,
      note: reason,
      evidence: baseEvidence,
      detail,
    };
  }

  return {
    level: 'skipped',
    confidence: 0.9,
    note: `本轮没有提到「${point.label}」`,
    evidence: [],
    detail,
  };
}

/** 模型层结果（仅 live 模式；证据必须能在原文中做子串匹配） */
export interface ModelVerdict {
  pointId: string;
  level: UnderstandingLevel;
  evidenceQuote: string;
  missing: string[];
  confidence: number;
}

export type ModelEvaluator = (args: {
  facts: string;
  rubric: RubricPoint[];
  text: string;
}) => Promise<ModelVerdict[]>;

/** 规则判定（离线可用）：逐要点输出四档 + 可解释明细 */
export function evaluateWithRules(
  text: string,
  tag: ConceptTag,
  context: TutorContext,
  mode: TutorMode = 'scripted',
): UnderstandingVerdict[] {
  const contradictions = findContradictions(text, context.project);
  const trimmed = text.trim();
  const addressHits = extractAddresses(trimmed);
  const tooShort = trimmed.length < 12 && addressHits.length === 0;

  return tag.rubric.map((point) => {
    const outcome = evaluatePointWithRules(point, trimmed, context, contradictions);
    // 短回答只在「完全没有命中要素」时判跳过；带含糊标记的短句仍按含糊处理
    const tooShortNoSignal =
      tooShort && outcome.detail.matchedGroups.length === 0 && outcome.detail.vagueMarkers.length === 0;
    const capped: RuleOutcome = tooShortNoSignal && outcome.level !== 'wrong'
      ? {
          ...outcome,
          level: 'skipped',
          note: '本轮回答过短，且没有引用具体地址',
          evidence: [],
        }
      : outcome;
    const needsReview = mode === 'scripted' || capped.confidence < 0.6;
    return {
      tagId: tag.id,
      pointId: point.id,
      label: point.label,
      level: capped.level,
      evidence: capped.evidence,
      confidence: mode === 'scripted' ? Math.min(capped.confidence, 0.55) : capped.confidence,
      source: 'rule' as const,
      needsReview,
      rule: capped.detail,
      note: capped.note,
    };
  });
}

/** 保守融合：规则优先，模型只能降级（绝不把含糊升级成讲清楚） */
function mergeWithModel(
  verdict: UnderstandingVerdict,
  model: ModelVerdict | undefined,
  originalText: string,
): UnderstandingVerdict {
  if (!model) return verdict;
  const quoteValid = Boolean(model.evidenceQuote) && originalText.includes(model.evidenceQuote);
  if (!quoteValid) return verdict;

  const modelMissing = Array.isArray(model.missing) ? model.missing.slice(0, 4) : [];
  const ruleSeverity = levelSeverity(verdict.level);
  const modelSeverity = levelSeverity(model.level);

  if (modelSeverity > ruleSeverity) {
    return {
      ...verdict,
      level: model.level,
      confidence: Math.min(verdict.confidence, model.confidence || 0.7),
      source: 'hybrid',
      needsReview: true,
      modelMissing,
    };
  }

  if (modelSeverity < ruleSeverity) {
    return {
      ...verdict,
      source: 'hybrid',
      needsReview: true,
      modelMissing,
    };
  }

  return { ...verdict, source: 'hybrid', modelMissing };
}

export interface EvaluateExplanationInput {
  text: string;
  tag: ConceptTag;
  context: TutorContext;
  mode?: TutorMode;
  /** live 模式传入模型评估器；scripted 模式为 undefined */
  modelEvaluator?: ModelEvaluator;
}

/** 规则 + 模型融合；永不抛错，失败降级为规则结果 */
export async function evaluateExplanation(input: EvaluateExplanationInput): Promise<UnderstandingVerdict[]> {
  const mode = input.mode ?? 'scripted';
  const ruleVerdicts = evaluateWithRules(input.text, input.tag, input.context, mode);
  if (!input.modelEvaluator) return ruleVerdicts;

  try {
    const modelVerdicts = await input.modelEvaluator({
      facts: input.context.facts,
      rubric: input.tag.rubric,
      text: input.text,
    });
    if (modelVerdicts.length === 0) return ruleVerdicts;
    return ruleVerdicts.map((verdict) =>
      mergeWithModel(
        verdict,
        modelVerdicts.find((item) => item.pointId === verdict.pointId),
        input.text,
      ),
    );
  } catch {
    return ruleVerdicts;
  }
}

/* ============================ 一致性检查（R-05） ============================ */

export interface ConsistencyResult {
  ok: boolean;
  addressCoverage: number;
  contradictions: string[];
  looksPasted: boolean;
  reasons: string[];
}

function countRubricTerms(text: string, tagId: ConceptTagId | null): number {
  if (!tagId) return 0;
  const normalized = normalizeText(text);
  const terms = new Set(
    getRubric(tagId)
      .flatMap((point) => point.mustMention.flat())
      .filter((term) => term.length >= 3),
  );
  let hits = 0;
  terms.forEach((term) => {
    if (hasKeyword(normalized, term)) hits += 1;
  });
  return hits;
}

/**
 * 解释与自身梯形图的一致性：只做低成本识别，不承诺防作弊。
 * 命中可疑不判作弊，只让追问更具体（R-05）。
 */
export function checkExplanationConsistency(input: {
  text: string;
  project: LadderProject;
  entry: TutorEntry;
  previousAnswers: string[];
}): ConsistencyResult {
  const focusAddresses = input.entry.rungIndex
    ? Array.from(
        new Set(
          (input.project.rungs.find((rung) => rung.order === input.entry.rungIndex)?.elements ?? [])
            .map((element) => element.address.toUpperCase())
            .filter(Boolean),
        ),
      )
    : [];
  const mentioned = extractAddresses(input.text).filter((address) =>
    input.project.variables.some((variable) => variable.address === address),
  );
  const addressCoverage = focusAddresses.length > 0 ? mentioned.length / focusAddresses.length : 0;
  const contradictions = findContradictions(input.text, input.project);
  const reasons: string[] = [];

  if (contradictions.length > 0) reasons.push(contradictions[0]);

  const averageLength =
    input.previousAnswers.length > 0
      ? input.previousAnswers.reduce((total, answer) => total + answer.length, 0) / input.previousAnswers.length
      : 0;
  const terms = countRubricTerms(input.text, input.entry.tagId);
  const looksPasted =
    input.text.length > 80 && averageLength > 0 && averageLength < 25 && terms >= 3;
  if (looksPasted) reasons.push('这段像书上的话：比前几轮长很多，且一次出现了多个术语');

  if (addressCoverage === 0 && input.text.length > 60) reasons.push('整段没有引用任何本图地址');

  return {
    ok: contradictions.length === 0,
    addressCoverage,
    contradictions,
    looksPasted,
    reasons,
  };
}
