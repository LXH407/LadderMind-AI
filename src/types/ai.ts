/**
 * AI Copilot 类型契约。
 *
 * 阶段 3 按 docs/design.md §4.7 / §8 与 docs/demo-content.md 扩展：
 * - 四类结构化卡片（code / diagnosis / predict / sim-explain）
 * - 结构化 DiffOp 联合（insert-rung / update-rung / delete-rung / add-variable ...）
 * - Provider 配置、上下文引用、降级信息
 *
 * 向后兼容：`AIDiffOp`（add/remove/modify）与 `AIDiff` 的可选字段保留，
 * 因为 `src/rules/fixers.ts` 仍以旧结构产出补丁，阶段 3 在 `ai/diffBuilder`
 * 里统一归一化后再预览与应用。
 */
import type { LadderProject, Rung } from './project';
import type { Variable } from './variable';

export type ChatRole = 'user' | 'assistant' | 'system';

/** AI 返回的结构化卡片种类 */
export type AICardKind = 'code' | 'diagnosis' | 'predict' | 'sim-explain';

/** 卡片生命周期：待处理 / 预览中 / 已应用 / 已取消 / 上下文过期 */
export type CardApplyState = 'idle' | 'previewing' | 'applied' | 'rejected' | 'stale';

/** 诊断卡级别（与规则引擎 IssueSeverity 对齐） */
export type AICardLevel = 'error' | 'warning' | 'info';

/* ============================ Diff ============================ */

/** Diff 操作对象（旧结构，仅为兼容 rules/fixers 保留） */
export type DiffTarget = 'project' | 'rung' | 'element' | 'variable';

/** 旧版单条 Diff 操作（add / remove / modify），由 diffBuilder 归一化 */
export interface AIDiffOp {
  type: 'add' | 'remove' | 'modify';
  target: DiffTarget;
  /** 目标 id（add 时可为空） */
  targetId?: string;
  /** 人类可读的一句话说明 */
  summary: string;
  before?: unknown;
  after?: unknown;
}

/**
 * 白名单补丁动作（docs/design.md §4.7）。
 * `insert-rung.atIndex` 是 **0-based 插入位**：4 表示插到第 4 条之后，成为第 5 条。
 */
export type DiffOp =
  | { type: 'insert-rung'; rung: Rung; atIndex: number }
  | { type: 'update-rung'; rungId: string; before: Rung; after: Rung }
  | { type: 'delete-rung'; rungId: string; before: Rung }
  | { type: 'move-rung'; rungId: string; fromIndex: number; toIndex: number }
  | { type: 'add-variable'; variable: Variable }
  | { type: 'update-variable'; variableId: string; before: Variable; after: Variable }
  | { type: 'delete-variable'; variableId: string; before: Variable }
  | {
      type: 'update-settings';
      before: Record<string, unknown>;
      after: Record<string, unknown>;
    };

/** 任一版本的 Diff 操作 */
export type AnyDiffOp = DiffOp | AIDiffOp;

/** 变更来源 */
export type DiffSource = 'ai' | 'rule-fix' | 'template' | 'import' | 'rules';

export interface DiffStats {
  added: number;
  removed: number;
  changed: number;
}

/** AI / 规则产出的待确认变更（自包含 before / after） */
export interface AIDiff {
  id: string;
  title: string;
  summary: string;
  ops: AnyDiffOp[];
  /** 变更来源：AI 建议 / 规则修复 / 模板 / 导入 */
  source: DiffSource;
  createdAt: string;
  /**
   * 生成时项目版本（project.updatedAt），应用前校验，避免过期覆盖。
   * 可选：兼容 rules/fixers 的旧补丁，归一化时补齐。
   */
  baseUpdatedAt?: string;
  /** 统计，渲染用 */
  stats?: DiffStats;
  /** 生命周期：draft → previewing → applied / rejected */
  status?: 'draft' | 'previewing' | 'applied' | 'rejected';
}

/* ============================ 卡片 ============================ */

export interface CardBase {
  id: string;
  cardType: AICardKind;
  createdAt: string;
  applyState: CardApplyState;
  /** 可选标题（诊断卡必有，其它卡可由 UI 兜底生成） */
  title?: string;
}

/** 代码卡：ST 代码 / 复制 / 转梯形图 / 应用 */
export interface CodeCard extends CardBase {
  cardType: 'code';
  language: 'st' | 'ladder-desc';
  /** ST 源码；ladder-desc 时为人类可读的梯级描述文本 */
  code: string;
  /** 生成好的 diff（若有），供「应用」按钮直接打开预览 */
  diff?: AIDiff;
  /** 是否可直接转梯形图（演示模式下由模板生成，真实模式下由模型产出） */
  convertible: boolean;
}

/** 诊断卡：级别 / 梯级 / 原因 / 修复建议 / 定位 / 一键修复 */
export interface DiagnosisCard extends CardBase {
  cardType: 'diagnosis';
  level: AICardLevel;
  /** 梯级序号（1-based，展示用）；null 表示与具体梯级无关 */
  rungIndex: number | null;
  title: string;
  /** 原因分析（中文，引用地址） */
  reason: string;
  /** 修复建议 */
  suggestion: string;
  /** 定位目标（点击后滚动并高亮） */
  target?: { rungId?: string; elementIds?: string[]; addresses?: string[] };
  /** 一键修复的 diff */
  diff?: AIDiff;
  /** 关联的规则 id（若来自规则引擎） */
  ruleId?: string;
}

/** 预测卡：建议下一梯级 / 变量声明 */
export interface PredictCard extends CardBase {
  cardType: 'predict';
  mode: 'next-rung' | 'declare-variable';
  title: string;
  /** 建议新增的梯级（next-rung） */
  rungSuggestion?: Rung;
  /** 建议新增的变量（declare-variable 或 next-rung 附带声明） */
  variableSuggestion?: Variable;
  /** 理由 */
  rationale: string;
  /** 采纳后应用的 diff */
  diff: AIDiff;
}

/** 仿真解释卡引用的变量快照 */
export interface SimRef {
  address: string;
  name: string;
  area: 'X' | 'Y' | 'M' | 'T';
  value: boolean | number;
  /** 该值是否与本结论相关（用于高亮） */
  key?: boolean;
}

export type SimVerdict = 'pass' | 'fail' | 'check';

/** 排查顺序的一步 */
export interface SimCheckStep {
  step: number;
  address: string;
  value: boolean | number;
  verdict: SimVerdict;
  note: string;
}

/** 抓取快照（demo-content §1.2 扩展字段） */
export interface SimSnapshot {
  scanCount: number;
  cycleMs: number;
  status: 'idle' | 'running' | 'paused' | 'estopped';
  capturedAt: string;
}

/** 仿真解释卡：引用 X/Y/M/T 实时状态 */
export interface SimExplainCard extends CardBase {
  cardType: 'sim-explain';
  refs: SimRef[];
  conclusion: string;
  snapshot?: SimSnapshot;
  checkOrder?: SimCheckStep[];
}

export type AICard = CodeCard | DiagnosisCard | PredictCard | SimExplainCard;

/* ============================ 消息与上下文 ============================ */

/** 生成该消息的 Provider 标识 */
export type AIProviderId = 'demo' | 'openai-compatible' | 'rule-engine';

export interface AIContextRef {
  rungCount: number;
  variableCount: number;
  simStatus: 'idle' | 'running' | 'paused' | 'estopped';
  /** 当前选中梯级（可空） */
  focusRungId?: string | null;
  /** 被裁剪掉的梯级数（超预算时） */
  trimmedRungCount?: number;
}

/** 对话消息 */
export interface ChatMessage {
  id: string;
  role: ChatRole;
  /** 纯文本正文（卡片消息也保留一句引导语） */
  content: string;
  createdAt: string;
  /** 生成该消息的 Provider：演示模式会显示「演示模式」徽标 */
  providerId?: AIProviderId;
  /** 结构化卡片（0~n 张，最多 3 张） */
  cards?: AICard[];
  /** 上下文引用（发送时的快照摘要） */
  contextRef?: AIContextRef;
  /** 生成失败时的降级说明 */
  degraded?: { reason: string; fallbackProviderId: string };
  /** 消息状态（流式时可显示 typing） */
  status?: 'complete' | 'streaming' | 'error';

  /* —— 阶段 1 遗留字段（向后兼容，新代码不再写入） —— */
  /** 关联的结构化卡片种类 */
  card?: AICardKind;
  /** 待确认的 Diff */
  diff?: AIDiff;
  /** 是否来自演示 Provider */
  demo?: boolean;
}

/* ============================ Provider ============================ */

/**
 * Provider 描述（注册表条目，阶段 1 起就用于标题栏/能力标签）。
 * 与 AIProvider（可执行实现）区分：descriptor 只描述、不带 respond。
 */
export interface AIProviderDescriptor {
  id: string;
  label: string;
  /** demo：内置演示剧本；live：真实模型 */
  mode: 'demo' | 'live';
  /** 是否需要用户填写 API Key */
  requiresKey: boolean;
  description: string;
  /** 能力标记，用于界面提示 */
  capabilities: AICardKind[];
}

export type AIIntent = 'chat' | 'gen-st' | 'to-ladder' | 'lint' | 'diagnose' | 'predict' | 'remote-advice';

/** Provider 配置（apiKey 只存在于内存，不落 localStorage） */
export interface AIProviderConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
  /** 同源代理 endpoint（可选）：填写后请求发往 proxyUrl，前端不带 Authorization */
  proxyUrl?: string;
  temperature: number;
  timeoutMs: number;
  /** 由 keyResolver 计算，UI 只展示 */
  keySource?: 'runtime' | 'build' | 'none';
}

/** 项目摘要快照（供 Provider 与本地校验共用） */
export interface AIContextPayload {
  /** 人类可读的项目摘要（给模型的主输入） */
  projectDigest: string;
  /** 机器可用的结构化快照 */
  projectJson: Pick<LadderProject, 'meta' | 'variables' | 'rungs'> & {
    id?: string;
    name?: string;
    createdAt?: string;
    updatedAt?: string;
  };
  /** 仿真快照（仅运行/暂停时包含） */
  simSnapshot?: {
    status: 'idle' | 'running' | 'paused' | 'estopped';
    scanCount: number;
    cycleMs: number;
    values: Record<string, boolean | number>;
    activeRungId: string | null;
    timers: Array<{ address: string; remainMs: number; presetMs: number; done: boolean }>;
  };
  /** 用户在界面上的聚焦对象 */
  focus?: { rungId?: string | null; elementId?: string | null; address?: string | null };
  /** 裁剪说明 */
  trimmed?: { rungCount: number; variableCount: number };
}
