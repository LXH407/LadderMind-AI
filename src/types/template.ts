/**
 * 示例场景模板类型
 */
import type { LadderProject } from './project';

export interface TemplateDefinition {
  id: string;
  /** 场景名称（中文） */
  name: string;
  /** 一句话说明，显示在「示例场景」菜单中 */
  description: string;
  /** 分类标签，例如 电机 / 传送带 / 交通灯 / 反例 */
  category: string;
  /** 教学要点，显示在变量表与 Copilot 上下文提示 */
  highlights: string[];
  /** 是否为默认打开场景 */
  isDefault?: boolean;
  /** 是否故意包含错误（用于规则检查演示） */
  intentionalErrors?: boolean;
  /** 生成项目（含梯级与变量表初值） */
  build(): LadderProject;
}
