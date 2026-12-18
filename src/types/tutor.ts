/**
 * 反向苏格拉底导师（AI 扮演学不懂的同学）类型契约。
 *
 * 对应 docs/feature-reverse-socratic-tutor.md §8.1：
 * - 本功能是 Copilot 的第二个模式（问 AI / 教 AI），不是新窗口；
 * - 永远不写入 LadderProject，也不产生 AIDiff；
 * - 判定必须带学生原话证据（T-03）。
 */
import type { LadderProject } from './project';
import type { SimState } from './sim';

/** 对话角色：学生（讲解者）/ AI 同学（装糊涂的提问者） */
export type TutorRole = 'student' | 'peer';

/** 追问来源：真实模型 / 内置脚本 */
export type TutorMode = 'live' | 'scripted';

/** 会话阶段，与设计文档 2.3 状态机一一对应 */
export type TutorPhase =
  | 'briefing'
  | 'probing'
  | 'evaluating'
  | 'confirming'
  | 'converged'
  | 'paused'
  | 'closed';

/** 结束原因 */
export type TutorExitReason =
  | 'completed'
  | 'max-rounds'
  | 'timeout'
  | 'aborted-by-student'
  | 'stalled'
  | 'unknown'
  | 'project-changed'
  | 'provider-error';

/** 入口来源 */
export type TutorEntryKind = 'rung' | 'element' | 'concept' | 'free';

/** 理解档位：讲清楚 / 含糊 / 跳过 / 讲错 */
export type UnderstandingLevel = 'clear' | 'vague' | 'skipped' | 'wrong';

/** 知识点标签 id（配置化、可扩展） */
export type ConceptTagId =
  | 'interlock'
  | 'self-hold'
  | 'no-nc'
  | 'stop-circuit'
  | 'scan-cycle'
  | 'output-refresh'
  | 'double-coil'
  | 'timer-enable'
  | 'timer-reset'
  | 'rising-edge';

/** 对真实梯形图的引用（每条 AI 追问至少 1 个） */
export interface TutorRef {
  kind: 'rung' | 'element' | 'address' | 'timer';
  /** 1-based，与 UI 显示一致 */
  rungIndex?: number;
  elementId?: string;
  /** X0 / Y1 / T0 */
  address?: string;
  presetMs?: number;
}

/** 会话入口上下文 */
export interface TutorEntry {
  kind: TutorEntryKind;
  rungIndex: number | null;
  elementId: string | null;
  address: string | null;
  tagId: ConceptTagId | null;
  seedText?: string;
}

/** 规则层可解释明细（UI 可展开） */
export interface RuleEvaluationDetail {
  matchedGroups: string[];
  missingGroups: string[];
  negated: boolean;
  addressHits: string[];
  contradictions: string[];
  vagueMarkers: string[];
}

/** 单个要点的判定 */
export interface UnderstandingVerdict {
  tagId: ConceptTagId;
  pointId: string;
  label: string;
  level: UnderstandingLevel;
  /** 学生原话连续子串，最多 2 条 */
  evidence: string[];
  /** 0~1 */
  confidence: number;
  source: 'rule' | 'model' | 'hybrid';
  needsReview: boolean;
  /** 规则明细，供「判定有误」面板展开 */
  rule: RuleEvaluationDetail;
  /** 模型给出的缺失要点（仅 live） */
  modelMissing?: string[];
  /** 规则给出的说明（如「提到了『互相锁住』，但没说明谁串谁」） */
  note?: string;
}

/** 一条对话 */
export interface TutorTurn {
  id: string;
  sessionId: string;
  /** 从 0 开始，严格单调递增 */
  index: number;
  role: TutorRole;
  content: string;
  createdAt: string;
  /** 仅 peer turn 有 */
  probeLevel?: 1 | 2 | 3;
  targetTagId?: ConceptTagId;
  /** 追问依据，渲染为 chip */
  refs: TutorRef[];
  /** 学生回答的判定，挂在 student turn 上 */
  verdicts?: UnderstandingVerdict[];
  /** 学生点了「我不知道」 */
  unknownSignal?: boolean;
  /** 本轮结束时的整体档位提示（渲染在学生气泡下方一行） */
  verdictLevel?: UnderstandingLevel;
}

/** 会话 */
export interface TutorSession {
  id: string;
  projectId: string;
  /** 建立会话时的 project.updatedAt，用于检测图被改动 */
  projectRev: string;
  entry: TutorEntry;
  tags: ConceptTagId[];
  turns: TutorTurn[];
  phase: TutorPhase;
  /** 1-based，当前正在进行的轮次 */
  round: number;
  maxRounds: number;
  probeLevel: 1 | 2 | 3;
  mode: TutorMode;
  scriptId?: string;
  /** 建立时的快照，会话期间不重算 */
  facts: string;
  startedAt: string;
  endedAt: string | null;
  exitReason: TutorExitReason | null;
  blindSpotId: string | null;
  /** 手机端离线时为 true，仅影响 UI 提示 */
  peerOffline: boolean;
}

/** 结构检测结果 */
export interface TagDetection {
  confidence: 'certain' | 'likely';
  rungIndexes: number[];
  addresses: string[];
  /** 推断依据，UI 悬浮显示 */
  reason: string;
}

/** 追问题库模板（live 模式重写与脚本题库共用） */
export interface ProbeTemplate {
  level: 1 | 2 | 3;
  /** 模板变量：{rungNo} {addrA} {addrB} {outA} {outB} {timer} {presetSec} */
  text: string;
  refs: TutorRef[];
  /** 只用于判定的参考答案（不给学生看） */
  expectedSignal?: string;
}

/** 单个要点的人话判定规则（docs §4.2） */
export interface RubricPoint {
  /** "interlock.consequence" */
  id: string;
  tagId: ConceptTagId;
  label: string;
  /** 必备要素：按同义词组组织，命中任一即算覆盖 */
  mustMention: string[][];
  /** 常见含糊点：命中则降为 vague（即使必备要素都命中） */
  vagueMarkers: string[];
  /** 常见错误说法：命中且无否定词则判 wrong */
  wrongPatterns: string[];
  /** 正确要点的人话版本，用于盲区卡「正确要点」一栏 */
  correctStatement: string;
  /** 回看定位 */
  review?: { rungIndex?: number; addresses?: string[] };
}

/** 回看建议 */
export interface ReviewHint {
  rungIndex: number | null;
  addresses: string[];
  hint: string;
  exampleId?: string;
}

/** 知识点标签定义（注册表条目） */
export interface ConceptTag {
  id: ConceptTagId;
  label: string;
  /** 胶囊文案，≤8 字 */
  short: string;
  /** 从当前项目结构推断该标签是否适用 */
  detect(project: LadderProject): TagDetection | null;
  /** 关联的确定性规则 id（有则复用规则结果做事实校验） */
  ruleIds: string[];
  /** 讲解要点清单 */
  rubric: RubricPoint[];
  /** 追问题库（三级） */
  probes: ProbeTemplate[];
  /** 该标签下的回看建议 */
  reviewHint(project: LadderProject): ReviewHint;
}

/** 一次判定所需的上下文 */
export interface TutorContext {
  project: LadderProject;
  sim: SimState;
  focus: TutorEntry;
  /** 与提示词 facts 同源 */
  facts: string;
  refs: TutorRef[];
  /** 聚焦梯级涉及的地址 */
  addresses: string[];
}

/** 脚本步骤 */
export interface TutorScriptStep {
  id: string;
  level: 1 | 2 | 3;
  text: string;
  refs: TutorRef[];
  when?: {
    round?: number;
    lastVerdict?: UnderstandingLevel;
    studentMentions?: string[];
  };
  /** 只用于判定/演示校验的参考答案 */
  expectedSignal?: string;
}

/** 内置脚本 */
export interface TutorScript {
  id: string;
  tagId: ConceptTagId;
  match(project: LadderProject): boolean;
  steps: TutorScriptStep[];
}

/* ============================ 盲区卡 ============================ */

export interface MissedPoint {
  pointId: string;
  label: string;
  level: Exclude<UnderstandingLevel, 'clear'>;
  /** 学生原话子串；未提及时为空 */
  quote?: string;
  /** 规则给出的说明 */
  note?: string;
  /** 正确要点（人话） */
  correctStatement: string;
}

export interface CoveredPoint {
  pointId: string;
  label: string;
  quote: string;
}

export interface BlindSpotOccurrence {
  at: string;
  sessionId: string;
  level: UnderstandingLevel;
  quote?: string;
}

export interface BlindSpotCard {
  id: string;
  sessionId: string;
  projectId: string;
  /** 冗余存储，项目删除后卡片仍可读 */
  projectName: string;
  tagId: ConceptTagId;
  tagLabel: string;
  /** 总体档位 = 所有要点中最差的一档 */
  level: UnderstandingLevel;
  /** 学生最代表性的一句原话 */
  quote: string;
  missed: MissedPoint[];
  covered: CoveredPoint[];
  review: {
    rungIndex: number | null;
    addresses: string[];
    exampleId?: string;
    hint: string;
  };
  nextPractice: string;
  confidence: number;
  needsReview: boolean;
  mode: TutorMode;
  createdAt: string;
  updatedAt: string;
  /** 同一知识点的历史出现记录（含本次），最多 10 条 */
  occurrences: BlindSpotOccurrence[];
  status: 'new' | 'repeated' | 'improving' | 'resolved';
  active: boolean;
}

/* ============================ 跨端（阶段 4 未定型） ============================ */

/** 可插拔同步事件（本阶段只定义契约，不引用 remote API） */
export type TutorSyncKind = 'session-open' | 'peer-turn' | 'verdict' | 'blindspot' | 'session-end';

export interface TutorSyncEvent {
  kind: TutorSyncKind;
  sessionId: string;
  projectRev: string;
  tagId: ConceptTagId;
  tagLabel: string;
  round?: number;
  maxRounds?: number;
  level?: UnderstandingLevel;
  quote?: string;
  missedCount?: number;
  at: string;
}

/* ============================ 会话编排返回 ============================ */

export interface NextTurnResult {
  session: TutorSession;
  /** 下一条 AI 追问；收敛时为 null */
  peerTurn: TutorTurn | null;
  verdicts: UnderstandingVerdict[];
  done: boolean;
  exitReason?: TutorExitReason;
}
