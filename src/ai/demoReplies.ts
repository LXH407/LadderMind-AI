/**
 * Copilot 欢迎语（进入面板 / 切换示例场景时写入会话首条消息）。
 * 具体问答已迁移到 `demoScripts.ts` 与 Provider 层。
 */
import type { ChatMessage, LadderProject } from '../types';
import { createId } from '../utils/id';
import { nowIso } from '../utils/time';

/** 切换示例场景后重置的欢迎语 */
export function buildWelcomeMessage(project: LadderProject): ChatMessage {
  return {
    id: createId('msg'),
    role: 'assistant',
    content: [
      `你好，我是 LadderMind AI Copilot。已载入《${project.name}》：${project.rungs.length} 个梯级 / ${project.variables.length} 个变量。`,
      '',
      '我可以把当前梯形图转成 ST、按规则引擎做逻辑检查、解释某个输出为什么不亮，也可以生成新梯级 —— 任何写入都会先给你 Diff 预览，确认后才落到左窗口。',
      '',
      '没有配置 API Key 时使用内置演示模式（完全离线）；所有诊断结论都来自本地 7 条确定性规则，AI 只负责解释。',
    ].join('\n'),
    createdAt: nowIso(),
    providerId: 'demo',
    status: 'complete',
    demo: true,
  };
}
