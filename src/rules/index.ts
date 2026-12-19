/**
 * 规则引擎入口。
 * 新增规则只需实现 RuleDefinition 并在 BUILTIN_RULES 中追加一行，
 * runRules 主流程无需修改。
 */
import type { RuleDefinition } from '../types';
import { arrayIndexBoundsRule } from './arrayIndexBounds';
import { compareTypeMismatchRule } from './compareTypeMismatch';
import { counterNotResetRule } from './counterNotReset';
import { deadLogicRule } from './deadLogic';
import { doubleCoilRule } from './doubleCoil';
import { duplicateAddressRule } from './duplicateAddress';
import { missingInterlockRule } from './missingInterlock';
import { pidOutputMappingRule } from './pidOutputMapping';
import { registerRule } from './registry';
import { stAddressDeclaredRule, stUnusedVariableRule } from './stBodies';
import { timerNotResetRule } from './timerNotReset';
import { timerTypeMismatchRule } from './timerTypeMismatch';
import { typeMismatchRule } from './typeMismatch';
import { udtFieldCheckRule } from './udtFieldCheck';
import { undefinedAddressRule } from './undefinedAddress';
import { wordAddressRule } from './wordAddress';

/** 内置确定性规则（12 条原有 + 数组/UDT/ST 体 5 条） */
export const BUILTIN_RULES: RuleDefinition[] = [
  doubleCoilRule,
  missingInterlockRule,
  undefinedAddressRule,
  duplicateAddressRule,
  timerNotResetRule,
  typeMismatchRule,
  deadLogicRule,
  counterNotResetRule,
  compareTypeMismatchRule,
  wordAddressRule,
  pidOutputMappingRule,
  timerTypeMismatchRule,
  arrayIndexBoundsRule,
  udtFieldCheckRule,
  stAddressDeclaredRule,
  stUnusedVariableRule,
];

let registered = false;

/** 注册内置规则（幂等，模块加载时自动执行一次） */
export function registerBuiltinRules(): void {
  if (registered) return;
  for (const rule of BUILTIN_RULES) registerRule(rule);
  registered = true;
}

registerBuiltinRules();

export { getRule, listRules, registerRule, runAllRules, runRules, createRuleContext } from './registry';
export type { RuleContext, RuleDefinition, RuleIssue } from '../types';
export type { RuleFixer } from '../types';
export { buildFix } from './fixers';
export { deadLogicRule } from './deadLogic';
export { doubleCoilRule } from './doubleCoil';
export { duplicateAddressRule } from './duplicateAddress';
export { missingInterlockRule } from './missingInterlock';
export { timerNotResetRule } from './timerNotReset';
export { typeMismatchRule } from './typeMismatch';
export { undefinedAddressRule } from './undefinedAddress';
export { counterNotResetRule } from './counterNotReset';
export { compareTypeMismatchRule } from './compareTypeMismatch';
export { wordAddressRule } from './wordAddress';
export { pidOutputMappingRule } from './pidOutputMapping';
export { timerTypeMismatchRule } from './timerTypeMismatch';
export { arrayIndexBoundsRule } from './arrayIndexBounds';
export { udtFieldCheckRule } from './udtFieldCheck';
export { stAddressDeclaredRule, stUnusedVariableRule } from './stBodies';
