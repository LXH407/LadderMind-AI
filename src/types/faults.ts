/**
 * 阶段 6：故障注入盲盒 + AI 排障教练 —— 领域类型（docs/feature-fault-blind-box.md §7.2）。
 *
 * 三条硬边界：
 * 1. 故障只存在于运行态（FaultRuntime），永不进入 LadderProject；
 * 2. 标准答案（AnswerKey）只被 judge / debrief 读取，不进 UI、不进教练上下文；
 * 3. 判定是纯函数（无 await、无随机、无时间依赖），模型不判卷。
 */
import type { LadderProject } from './project';

/** 故障类别（基线四类，新增类型只需实现 FaultSpec 并注册） */
export type FaultCategory = 'sensor-jitter' | 'timer-reset' | 'interlock-short' | 'coil-tamper';

/** 注入形态：值级钩子 / 结构级影子补丁 */
export type FaultShape = 'value-hook' | 'shadow-patch';

/** 故障何时「武装」：未武装前，注入前后扫描结果必须逐字段一致 */
export type ArmCondition =
  | { kind: 'on-first-activation' }
  | { kind: 'after-scans'; scans: number }
  | { kind: 'concurrent-inputs'; addresses: string[] };

export interface JitterParams {
  /** 被干扰的输入地址（X 区） */
  address: string;
  /** 抖动周期（扫描数） */
  periodScans: number;
  /** 每次掉电的扫描数（固定 1） */
  dropScans: number;
  /** 首次掉电的相位偏移 */
  phaseOffset: number;
  arm: ArmCondition;
}

export interface TimerResetParams {
  /** 被反复复位的定时器地址（T 区） */
  timerAddress: string;
  /** 计到预设的百分之多少时被清零 */
  resetWhenElapsedPct: number;
  /** 两次清零之间的扫描间隔 */
  periodScans: number;
  arm: ArmCondition;
}

export interface InterlockShortParams {
  /** 被短接的互锁常闭触点（元件 id 不变，仅运行时恒通） */
  bypassElementId: string;
  /**
   * 同一互锁对里另一侧的常闭触点。
   * 互锁是「一对」装置：只短接一侧时，另一侧仍会拦住，两个输出不可能同时得电，
   * 因此在同一个故障单元内把互为闭锁的两个触点一起旁路（仍视为 1 个故障目标）。
   */
  bypassElementIds?: string[];
  /** 该互锁触点指向的输出地址（如 Y1） */
  address: string;
  arm: ArmCondition;
}

export interface CoilTamperParams {
  /** 被篡改地址的线圈元件 id */
  coilElementId: string;
  fromAddress: string;
  toAddress: string;
  arm: ArmCondition;
}

export type FaultParams = JitterParams | TimerResetParams | InterlockShortParams | CoilTamperParams;

/** 判定用的标准答案（永不进入 AI 上下文与 UI） */
export interface AnswerKey {
  category: FaultCategory;
  /** 主答案地址 */
  address: string;
  rungId: string;
  elementId?: string;
  /** 允许的等价类别别名（如 timer-reset 接受 timer） */
  acceptAliases: string[];
  /** 触发条件关键词（与学生的自然语言描述求交集） */
  triggerKeywords: string[];
  /** 允许的等价地址（如互锁短接认可 Y0 / Y1 任一） */
  acceptAddresses?: string[];
  /** 允许的等价梯级（如线圈篡改认可线圈梯级或原地址梯级） */
  acceptRungIds?: string[];
  /** 复盘用的中文标准答案描述 */
  summary: string;
}

/** 结构级影子补丁：只改运行态副本，设计态项目零改动 */
export interface ShadowPatch {
  elementId: string;
  rungId: string;
  field: 'address' | 'bypass';
  from?: string;
  to: string | true;
}

/** 配置化的故障类型 */
export interface FaultSpec<P extends FaultParams = FaultParams> {
  id: FaultCategory;
  label: string;
  /** 教学难度 1~3，用于抽题权重 */
  level: 1 | 2 | 3;
  /** 是否可能被静态规则直接发现；必须为 false */
  staticRevealable: false;
  /** 可检测现象特征（教练与评分内部使用，绝不进入 AI 上下文与 UI） */
  traits: string[];
  shape: FaultShape;
  applicable(project: LadderProject): boolean;
  candidates(project: LadderProject): P[];
  /** 参数 → 标准答案键（判定依据） */
  answerKey(params: P, project: LadderProject): AnswerKey;
  /** 复盘「正确修复」说明 */
  describeFix(params: P, project: LadderProject): string;
  /** 规则引擎视角的项目（默认设计态；仅线圈篡改需要改写地址复算） */
  ruleProject?(params: P, project: LadderProject): LadderProject;
}

/** 单个故障实例（运行态，不落盘到项目） */
export interface FaultInstance {
  id: string;
  category: FaultCategory;
  params: FaultParams;
  answerKey: AnswerKey;
  /** 物化后的相对触发扫描偏移（升序，运行时零随机） */
  schedule: number[];
  /** 武装发生的扫描号（未武装为 null） */
  armAtScan: number | null;
  shadowPatch: ShadowPatch[];
  resolverVersion: 1;
  createdAt: string;
}

/** 引擎可见的运行态（单例，不进入 store 快照） */
export interface FaultRuntime {
  instance: FaultInstance;
  /** 影子项目：仅结构级故障非空 */
  shadowProject: LadderProject | null;
  armed: boolean;
  /** 已触发的扫描数（遥测用） */
  triggered: number;
  /** 最近 24 条真实值变化（教练引用来源，全部是学生看得到的值） */
  digest: Array<{ address: string; from: boolean | number; to: boolean | number; scanCount: number }>;
  /** 扫描快照（≤12 帧） */
  snapshots: ScanSnapshot[];
  /** 学生按下输入点的「物理态」缓存，避免掉电扫描污染后续扫描 */
  physicalInputs: boolean[];
  /** 最近一次掉电的输入索引（-1 表示无） */
  lastDropIndex: number;
  /** 定时器最近一次被动清零的扫描号 */
  lastResetScan: number | null;
}

/** 盲盒会话状态机 */
export type BlindBoxStatus = 'arming' | 'active' | 'suspended' | 'resolved' | 'revealed' | 'aborted';

export type HintLevel = 1 | 2 | 3;

export type TimelineKind =
  | 'session-start'
  | 'activate'
  | 'observe'
  | 'view-address'
  | 'step'
  | 'force'
  | 'ask'
  | 'hint'
  | 'hypothesis'
  | 'judge'
  | 'estop'
  | 'suspend'
  | 'resume'
  | 'resolve'
  | 'reveal'
  | 'abort'
  | 'debrief-export';

export interface TimelineEntry {
  seq: number;
  at: string;
  scanCount: number;
  kind: TimelineKind;
  detail: string;
  data?: Record<string, unknown>;
}

export interface RootCauseHypothesis {
  id: string;
  at: string;
  category: FaultCategory | 'unknown';
  address: string;
  rungId: string | null;
  narrative: string;
  fixClaim?: 'remove-bypass' | 'restore-address' | 'reset-timer-input' | 'filter-input' | 'other';
}

export type JudgeVerdict = 'correct' | 'partial' | 'wrong';

export interface JudgeCheck {
  key: 'category' | 'address' | 'rung' | 'trigger';
  ok: boolean;
  expected: string;
  got: string;
  points: number;
}

export interface JudgeResult {
  verdict: JudgeVerdict;
  checks: JudgeCheck[];
  /** 命中比例 0~1（= 得分 / 40） */
  accuracy: number;
  /** 本次得分（0~40） */
  points: number;
  attempt: number;
  judgedAt: string;
}

/** 排障训练会话（可持久化，< 8KB） */
export interface BlindBoxSession {
  id: string;
  status: BlindBoxStatus;
  seed: number;
  resolverVersion: 1;
  instance: FaultInstance;
  projectFingerprint: string;
  startedAt: string;
  endedAt: string | null;
  statusLog: Array<{ at: string; from: BlindBoxStatus; to: BlindBoxStatus; reason: string }>;
  hintLevelUsed: 0 | HintLevel;
  hintUsedAt: string[];
  attempts: RootCauseHypothesis[];
  judge: JudgeResult | null;
  timeline: TimelineEntry[];
  metrics: {
    stepCount: number;
    forceCount: number;
    studentTurns: number;
    invalidTurns: number;
    pausedMs: number;
    scanCountAtStart: number;
    scanCountAtEnd: number;
  };
  /** 教练对话（与本机/远程来源无关，重建后继续） */
  coachTurns: CoachTurn[];
  /** 学生主动关注过的地址 / 地址区（观测充分性评分依据） */
  observedAddresses: string[];
  observedAreas: string[];
  /** 强制输入明细（integrity 依据） */
  forcedInputs: Array<{ address: string; times: number; by: 'local' | 'remote'; totalMs: number }>;
  suspendedAt: string | null;
  coachProviderId: 'demo' | 'openai-compatible' | 'local-coach';
}

/** 教练一轮发言 */
export interface CoachTurn {
  id: string;
  sessionId: string;
  role: 'student' | 'coach' | 'system';
  at: string;
  text: string;
  cites: Array<{ address: string; value: boolean | number; scanCount: number; key?: boolean }>;
  question?: string;
  hintLevel: 0 | HintLevel;
  trigger?: TimelineKind;
  providerId: 'demo' | 'openai-compatible' | 'local-coach';
  violations?: string[];
}

export interface ScoreBreakdown {
  total: number;
  location: number;
  questioning: number;
  observation: number;
  efficiency: number;
  grade: 'excellent' | 'good' | 'pass' | 'needs-practice';
  reason: Record<'location' | 'questioning' | 'observation' | 'efficiency', string>;
}

export interface ScanSnapshot {
  seq: number;
  at: string;
  inputs: Record<string, boolean>;
  outputs: Record<string, boolean>;
  timers: Array<{ address: string; elapsedMs: number; presetMs: number }>;
  activeRungIds: string[];
}

/** 复盘报告（六段式，含标准答案） */
export interface DebriefReport {
  id: string;
  sessionId: string;
  createdAt: string;
  projectName: string;
  projectFingerprint: string;
  phenomenon: {
    summary: string;
    firstAnomalyAt: string | null;
    firstAnomalyScan: number | null;
  };
  observations: Array<{
    address: string;
    samples: Array<{ scanCount: number; value: boolean | number }>;
    anomaly: string;
  }>;
  hypotheses: RootCauseHypothesis[];
  verifications: Array<{
    at: string;
    kind: 'step' | 'force' | 'watch' | 'compare';
    detail: string;
    result: string;
  }>;
  rootCause: {
    studentText: string;
    category: FaultCategory | 'unknown';
    address: string;
    rungId: string | null;
    groundTruth: AnswerKey;
    verdict: JudgeVerdict | 'unresolved';
  };
  correctFix: { summary: string; diffHint: string; verifiedBy: 'rule-engine' | 'manual' };
  scanSnapshots: ScanSnapshot[];
  timeline: TimelineEntry[];
  metrics: {
    durationMs: number;
    stepCount: number;
    forceCount: number;
    studentTurns: number;
    hintLevelUsed: 0 | HintLevel;
    attempts: number;
    scanCountAtStart: number;
    scanCountAtEnd: number;
  };
  score: ScoreBreakdown;
  suggestions: string[];
  integrity: {
    forceMasked: boolean;
    forcedInputs: Array<{ address: string; totalMs: number; times: number; by: 'local' | 'remote' }>;
    note: string;
  };
  containsGroundTruth: true;
}

/** 候选（含门禁结论） */
export interface FaultCandidate {
  spec: FaultSpec;
  params: FaultParams;
  answerKey: AnswerKey;
  gates: { static: boolean; latent: boolean; local: boolean };
  reason?: string;
}

/** 注入结果 */
export type InjectResult =
  | { ok: true; session: BlindBoxSession; runtime: FaultRuntime }
  | { ok: false; reason: string };
