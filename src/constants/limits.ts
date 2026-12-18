/** 各处的数量上限，避免演示数据无限增长 */
export const LIMITS = {
  maxRungs: 100,
  maxVariables: 200,
  maxChatMessages: 200,
  maxToasts: 3,
  maxRemoteLogs: 20,
  /** 单梯级元件上限（防止误操作拖死浏览器） */
  maxElementsPerRung: 64,
  /** 单梯级并联组上限 */
  maxParallelGroupsPerRung: 8,
  /** 变量值闪烁高亮持续时长（ms） */
  flashMs: 700,
  /** TON 预设时间范围（ms） */
  minPresetMs: 10,
  maxPresetMs: 3600000,
} as const;
