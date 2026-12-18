import type { AIIntent } from '../../types';

export interface QuickPrompt {
  key: string;
  label: string;
  intent: AIIntent;
  text: string;
}

/** 6 个快捷指令胶囊（docs/design.md §8.1，文案锁定） */
export const QUICK_PROMPTS: QuickPrompt[] = [
  { key: 'gen-st', label: '生成 ST 代码', intent: 'gen-st', text: '把当前梯形图转成 ST 代码' },
  { key: 'to-ladder', label: '转梯形图', intent: 'to-ladder', text: '把当前 ST 代码转成梯形图' },
  { key: 'lint', label: '逻辑检查', intent: 'lint', text: '逻辑检查当前程序' },
  { key: 'diagnose', label: 'Bug 诊断', intent: 'diagnose', text: '诊断这个程序有什么问题' },
  { key: 'predict', label: '预测下一梯级', intent: 'predict', text: '预测下一梯级' },
  { key: 'remote-advice', label: '生成远程控制建议', intent: 'remote-advice', text: '生成手机远程控制建议' },
];

export function PromptBar({
  disabled,
  onSend,
}: {
  disabled: boolean;
  onSend: (prompt: QuickPrompt) => void;
}) {
  return (
    <div className="lm-copilot__quick" role="toolbar" aria-label="快捷指令">
      {QUICK_PROMPTS.map((prompt) => (
        <button
          key={prompt.key}
          type="button"
          className="lm-chip"
          disabled={disabled}
          title={prompt.text}
          onClick={() => onSend(prompt)}
        >
          {prompt.label}
        </button>
      ))}
    </div>
  );
}

export default PromptBar;
