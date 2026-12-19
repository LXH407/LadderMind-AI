/**
 * 规则 9：比较操作数类型不匹配
 *
 * 比较触点两侧类型族不一致（实数 vs 整数、BOOL vs 数值）时，
 * 运行期会发生隐式提升 / 把 BOOL 当 0-1 比较，结果与现场预期可能不同。
 */
import type { RuleDefinition, RuleIssue, Variable, WordArea } from '../types';
import { parseWordOperand, type WordOperandParsed } from '../utils/address';
import { getVariableByAddress, makeIssue } from './helpers';

function familyOf(parsed: WordOperandParsed, variableByAddress: Map<string, Variable>): 'real' | 'int' | 'bool' | 'const' {
  if (parsed.kind === 'const') return Number.isInteger(parsed.value) ? 'const' : 'real';
  if (parsed.kind === 'counter-cv') return 'int';
  const variable = variableByAddress.get(`${parsed.area}${parsed.index}` as string);
  if (!variable) return 'int';
  if (variable.type === 'REAL') return 'real';
  if (variable.type === 'BOOL' || variable.type === 'TIMER' || variable.type === 'COUNTER') return 'bool';
  return 'int';
}

function describeFamily(family: 'real' | 'int' | 'bool' | 'const'): string {
  return family === 'real' ? '实数 REAL' : family === 'bool' ? '布尔 BOOL' : family === 'const' ? '常数' : '整数 INT / DINT / WORD';
}

function wordAreaOf(parsed: WordOperandParsed): WordArea | null {
  return parsed.kind === 'word' ? (parsed.area as WordArea) : null;
}

export const compareTypeMismatchRule: RuleDefinition = {
  id: 'compare-type-mismatch',
  name: '比较操作数类型不匹配',
  severity: 'warning',
  description:
    '比较触点两侧类型族不一致（REAL 与整数、BOOL 与数值）时，运行期会发生隐式转换，比较结果可能与工艺预期不符。',
  check(context): RuleIssue[] {
    const issues: RuleIssue[] = [];
    const variableByAddress = getVariableByAddress(context);

    context.project.rungs.forEach((rung) => {
      rung.elements.forEach((element) => {
        if (element.kind !== 'CMP') return;
        const spec = element.compare;
        if (!spec) return;
        const left = parseWordOperand(spec.left);
        const right = parseWordOperand(spec.right);
        if (!left || !right) return;

        const leftFamily = familyOf(left, variableByAddress);
        const rightFamily = familyOf(right, variableByAddress);
        const leftArea = wordAreaOf(left);
        const rightArea = wordAreaOf(right);

        const pairMismatch =
          (leftFamily === 'real' && (rightFamily === 'int' || rightFamily === 'bool')) ||
          (rightFamily === 'real' && (leftFamily === 'int' || leftFamily === 'bool')) ||
          (leftFamily === 'bool' && rightFamily !== 'bool') ||
          (rightFamily === 'bool' && leftFamily !== 'bool');

        if (pairMismatch) {
          const leftVariable = leftArea ? variableByAddress.get(`${leftArea}${left.index}`) : undefined;
          const rightVariable = rightArea ? variableByAddress.get(`${rightArea}${right.index}`) : undefined;
          issues.push(
            makeIssue(
              {
                rule: compareTypeMismatchRule,
                targetId: element.id,
                title: `比较 ${spec.left} ${spec.op} ${spec.right} 类型不一致`,
                message: `梯级 ${rung.order} 的比较触点左侧是 ${describeFamily(leftFamily)}${
                  leftVariable ? `（${leftVariable.name}）` : ''
                }，右侧是 ${describeFamily(rightFamily)}${
                  rightVariable ? `（${rightVariable.name}）` : ''
                }：运行期会隐式提升 / 按 0-1 处理，比较边界可能与工艺值不一致。`,
                suggestion: `把两侧统一成同一类型族：实数变量与实数常数比较（如 MW0 声明 REAL 后与 10.0 比较），整数变量与整数常数比较；不要把 BOOL 变量直接放进比较触点。`,
                rung,
                element,
                addresses: [spec.left, spec.right],
                elementIds: [element.id],
              },
              context,
            ),
          );
        }
      });
    });

    return issues;
  },
};
