/**
 * 规则 10：字地址越界 / 未声明
 *
 * 比较触点与运算块引用的字地址（MW0 / IW0 / QW0 / C0.CV）超出区容量，
 * 或没有在变量表声明，会导致运行值只存在于 VM 映像里，变量表 / 远程端读不到。
 */
import type { RuleDefinition, RuleIssue, WordArea } from '../types';
import { parseWordOperand, WORD_AREA_LABELS, WORD_AREA_RANGES } from '../utils/address';
import { getVariableByAddress, makeIssue } from './helpers';

function wordOperandsOf(element: { kind: string; compare?: { left: string; right: string }; math?: { dst: string; a: string; b: string; op: string } }): string[] {
  if (element.kind === 'CMP' && element.compare) return [element.compare.left, element.compare.right];
  if (element.kind === 'MATH' && element.math) {
    return element.math.op === 'MOV'
      ? [element.math.dst, element.math.a]
      : [element.math.dst, element.math.a, element.math.b];
  }
  return [];
}

export const wordAddressRule: RuleDefinition = {
  id: 'word-address-undeclared',
  name: '字地址越界 / 未声明',
  severity: 'warning',
  description:
    '比较触点 / 运算块引用的字地址超出 MW 32 字、IW/QW 8 字容量，或没有在变量表声明，变量表与远程端将无法读到该值。',
  check(context): RuleIssue[] {
    const issues: RuleIssue[] = [];
    const variableByAddress = getVariableByAddress(context);

    context.project.rungs.forEach((rung) => {
      rung.elements.forEach((element) => {
        if (element.kind !== 'CMP' && element.kind !== 'MATH') return;
        const seen = new Set<string>();
        wordOperandsOf(element).forEach((raw) => {
          const parsed = parseWordOperand(raw);
          if (!parsed || parsed.kind === 'const') return;
          if (parsed.kind === 'counter-cv') {
            const canonical = `C${parsed.counterIndex}`;
            if (seen.has(canonical)) return;
            seen.add(canonical);
            const variable = variableByAddress.get(canonical);
            if (!variable || variable.type !== 'COUNTER') {
              issues.push(
                makeIssue(
                  {
                    rule: wordAddressRule,
                    targetId: `${element.id}:${canonical}`,
                    title: `${canonical}.CV 未声明为计数器`,
                    message: `梯级 ${rung.order} 的 ${element.kind} 引用了 ${canonical}.CV，但变量表里${variable ? ` ${canonical} 是 ${variable.type} 类型` : `没有 ${canonical}`}：计数器当前值不会出现在变量表与远程端。`,
                    suggestion: `在变量表新增 ${canonical}，类型选 COUNTER（当前值自动显示为 CV）；同时确认有且仅有一个 CTU / CTD / CTUD 绑定 ${canonical}。`,
                    rung,
                    element,
                    address: canonical,
                    addresses: [canonical],
                    elementIds: [element.id],
                  },
                  context,
                ),
              );
            }
            return;
          }

          const area = parsed.area as WordArea;
          const index = parsed.index ?? 0;
          const canonical = `${area}${index}`;
          if (seen.has(canonical)) return;
          seen.add(canonical);

          if (index >= WORD_AREA_RANGES[area]) {
            issues.push(
              makeIssue(
                {
                  rule: wordAddressRule,
                  targetId: `${element.id}:${canonical}`,
                  title: `${canonical} 超出字区容量`,
                  message: `梯级 ${rung.order} 的 ${element.kind} 引用了 ${canonical}，但${WORD_AREA_LABELS[area]}只有 ${area}0 ~ ${area}${
                    WORD_AREA_RANGES[area] - 1
                  }（共 ${WORD_AREA_RANGES[area]} 字）：编译会报 E3014，运行值也不可预期。`,
                  suggestion: `把 ${canonical} 改成范围内的字地址（${area}0 ~ ${area}${WORD_AREA_RANGES[area] - 1}），或在需要更大范围时改用 DINT 变量并调整字区容量。`,
                  rung,
                  element,
                  address: canonical,
                  addresses: [canonical],
                  elementIds: [element.id],
                },
                context,
              ),
            );
            return;
          }

          if (!variableByAddress.has(canonical)) {
            issues.push(
              makeIssue(
                {
                  rule: wordAddressRule,
                  targetId: `${element.id}:${canonical}`,
                  title: `${canonical} 未在变量表声明`,
                  message: `梯级 ${rung.order} 的 ${element.kind} 引用了字地址 ${canonical}，但变量表没有声明：编译会隐式分配存储（W2010），变量表与远程端看不到该值，也无法命名 / 注释。`,
                  suggestion: `在变量表新增 ${area} 变量 ${canonical}（MW 建议 DINT，IW/QW 建议 INT），并填写名称与注释。`,
                  rung,
                  element,
                  addresses: [canonical],
                  elementIds: [element.id],
                },
                context,
              ),
            );
          }
        });
      });
    });

    return issues;
  },
};
