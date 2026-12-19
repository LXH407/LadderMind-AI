/**
 * 示例场景模板注册表（docs/design.md §12 第 2 项）。
 *
 * 统一形态（与规则 / AI Provider / 传输通道 / PLC 适配器一致）：
 * `registerTemplate / listTemplates / getTemplate`，主流程只遍历不判断。
 *
 * 新增一个场景模板的最小步骤：
 * 1. 新建 `src/templates/xxx.ts`，导出 `TemplateDefinition`（build 每次返回全新项目）；
 * 2. 在本文件 import 后调一次 `registerTemplate(xxx)`；
 * 3. 完成——「示例场景」菜单自动出现该项，无需改 UI。
 */
import type { LadderProject, TemplateDefinition } from '../types';
import { boxCounting } from './boxCounting';
import { brokenInterlockExample } from './brokenInterlockExample';
import { conveyorDelayStop } from './conveyorDelayStop';
import { conveyorTof } from './conveyorTof';
import { motorForwardReverse } from './motorForwardReverse';
import { fbMotorRev } from './fbMotorRev';
import { fbConveyorLd, fbConveyorSt } from './fbConveyor';
import { instructionLab } from './instructionLab';
import { pidThermal } from './pidThermal';
import { recipeStorage } from './recipeStorage';
import { trafficLight } from './trafficLight';

/** 默认打开场景 */
export const DEFAULT_TEMPLATE_ID = motorForwardReverse.id;

const templates = new Map<string, TemplateDefinition>();

/** 注册模板；id 重复时后者覆盖前者并告警（开发期暴露问题） */
export function registerTemplate(template: TemplateDefinition): void {
  if (templates.has(template.id)) {
    console.warn(`[templates] 模板 id 重复，后者覆盖前者：${template.id}`);
  }
  templates.set(template.id, template);
}

export function listTemplates(): TemplateDefinition[] {
  return Array.from(templates.values());
}

export function getTemplate(id: string): TemplateDefinition | undefined {
  return templates.get(id);
}

export function getDefaultTemplate(): TemplateDefinition {
  return getTemplate(DEFAULT_TEMPLATE_ID) ?? motorForwardReverse;
}

/** 按模板 id 生成项目，找不到时回退默认场景 */
export function buildTemplateProject(templateId: string = DEFAULT_TEMPLATE_ID): LadderProject {
  return (getTemplate(templateId) ?? getDefaultTemplate()).build();
}

registerTemplate(motorForwardReverse);
registerTemplate(fbMotorRev);
registerTemplate(fbConveyorSt);
registerTemplate(fbConveyorLd);
registerTemplate(conveyorDelayStop);
registerTemplate(conveyorTof);
registerTemplate(trafficLight);
registerTemplate(recipeStorage);
registerTemplate(boxCounting);
registerTemplate(brokenInterlockExample);
registerTemplate(pidThermal);
registerTemplate(instructionLab);
