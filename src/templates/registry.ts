import type { LadderProject, TemplateDefinition } from '../types';
import { brokenInterlockExample } from './brokenInterlockExample';
import { conveyorDelayStop } from './conveyorDelayStop';
import { motorForwardReverse } from './motorForwardReverse';
import { trafficLight } from './trafficLight';

/** 默认打开场景 */
export const DEFAULT_TEMPLATE_ID = motorForwardReverse.id;

const templates: TemplateDefinition[] = [
  motorForwardReverse,
  conveyorDelayStop,
  trafficLight,
  brokenInterlockExample,
];

export function listTemplates(): TemplateDefinition[] {
  return templates;
}

export function getTemplate(id: string): TemplateDefinition | undefined {
  return templates.find((template) => template.id === id);
}

export function getDefaultTemplate(): TemplateDefinition {
  return getTemplate(DEFAULT_TEMPLATE_ID) ?? motorForwardReverse;
}

/** 按模板 id 生成项目，找不到时回退默认场景 */
export function buildTemplateProject(templateId: string = DEFAULT_TEMPLATE_ID): LadderProject {
  return (getTemplate(templateId) ?? getDefaultTemplate()).build();
}
