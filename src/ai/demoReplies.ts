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

/**
 * 兼容导出：CopilotPanel 尚未迁移到 Provider 层时使用的占位应答。
 * 迁移完成后可删除（ai/index.ts 仍从本文件导出该符号）。
 */
export function buildCopilotReply(question: string, project: LadderProject): string {
  return [
    `已读取《${project.name}》：${project.rungs.length} 个梯级、${project.variables.length} 个变量。`,
    '',
    `关于「${question}」：请在上方面板查看仿真结果；结构化诊断卡与 Diff 预览正在迁移中。`,
  ].join('\n');
}
