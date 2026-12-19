/** 各处的数量上限，避免演示数据无限增长 */
export const LIMITS = {
  /** 可编辑梯级上限（用户反馈后从 100 收紧为 64，仍覆盖真实小型程序） */
  maxRungs: 64,
  maxVariables: 200,
  maxChatMessages: 200,
  maxToasts: 3,
  maxRemoteLogs: 20,
  /** 单梯级元件上限（64 梯级 × 24 元件仍在扫描预算内，见 docs/rules-report.md） */
  maxElementsPerRung: 24,
  /** 单梯级并联组上限（每组可再含多条支路内串联） */
  maxParallelGroupsPerRung: 12,
  /** 变量值闪烁高亮持续时长（ms） */
  flashMs: 700,
  /** TON 预设时间范围（ms） */
  minPresetMs: 10,
  maxPresetMs: 3600000,
  /** 计数器预设值范围（DINT 语义，v1 限 16 位有符号上限） */
  maxCounterPreset: 32767,
  /** POU 数量上限（含 MAIN） */
  maxPous: 32,
  /** 单 POU 局部变量上限 */
  maxLocalVariables: 64,
  /** 调用深度上限（编译期静态检查 + 运行期调用栈保护同一口径） */
  maxCallDepth: 16,
} as const;

/** 调用深度上限（编译期与 VM 共用，避免两套数字漂移） */
export const MAX_CALL_DEPTH = LIMITS.maxCallDepth;
