/**
 * 规则 6：类型不匹配
 * 元件用法与变量类型 / 地址区不符（对定时器用普通线圈、对输入做线圈写入、TON 用非 T 地址）。
 */
import type { RuleDefinition, RuleIssue } from '../types';
import { parseArea } from '../utils/address';
import { getVariableByAddress, isWriteElement, makeIssue } from './helpers';

export const typeMismatchRule: RuleDefinition = {
  id: 'type-mismatch',
  name: '类型不匹配',
  severity: 'error',
  description:
    '元件用法与变量类型不一致：普通线圈写输入 / 定时器地址、TON 使用非 T 区地址等，仿真与真实 PLC 都会报错或产生不可预期行为。',
  check(context): RuleIssue[] {
    const variableByAddress = getVariableByAddress(context);
    const issues: RuleIssue[] = [];

    for (const rung of context.project.rungs) {
      for (const element of rung.elements) {
        const variable = variableByAddress.get(element.address);
        const area = variable?.area ?? parseArea(element.address);
        const type = variable?.type;

        if (isWriteElement(element)) {
          if (area === 'X') {
            issues.push(
              makeIssue(
                {
                  rule: typeMismatchRule,
                  targetId: `${element.id}:input-write`,
                  title: `对输入 ${element.address} 做线圈写入`,
                  message: `梯级 ${rung.order} 用 ${element.kind} 写 ${element.address}，但它是 X 区输入，只能由现场信号 / 强制值驱动，程序写入会被输入刷新覆盖。`,
                  suggestion: `改用 Y 区输出或 M 区中间继电器（如 M${element.address.slice(1)}）承接该逻辑。`,
                  rung,
                  element,
                  address: element.address,
                  addresses: [element.address],
                  elementIds: [element.id],
                },
                context,
              ),
            );
            continue;
          }
          if (type === 'TIMER' || area === 'T') {
            issues.push(
              makeIssue(
                {
                  rule: typeMismatchRule,
                  targetId: `${element.id}:timer-coil`,
                  title: `对定时器 ${element.address} 使用 ${element.kind}`,
                  message: `梯级 ${rung.order} 用 ${element.kind} 写 ${element.address}，但它是 TIMER 类型；定时器只能由 TON 指令驱动，完成位只能作为触点引用。`,
                  suggestion: `把 ${element.address} 改为 TON 元件驱动，或用 NO ${element.address} 触点去驱动 Y / M 线圈。`,
                  rung,
                  element,
                  address: element.address,
                  addresses: [element.address],
                  elementIds: [element.id],
                },
                context,
              ),
            );
            continue;
          }
        }

        if (element.kind === 'TON' && (area !== 'T' || (type !== undefined && type !== 'TIMER'))) {
          issues.push(
            makeIssue(
              {
                rule: typeMismatchRule,
                targetId: `${element.id}:ton-address`,
                title: `TON 使用非定时器地址 ${element.address}`,
                message: `梯级 ${rung.order} 的 TON 绑定到 ${element.address}（${area ?? '未知'} 区 / ${type ?? '未定义'}），定时器实例必须使用 T 区 TIMER 变量。`,
                suggestion: `把 TON 的地址改为 T 区（如 T0），或在变量表把 ${element.address} 的类型改为 TIMER 并归入 T 区。`,
                rung,
                element,
                address: element.address,
                addresses: [element.address],
                elementIds: [element.id],
              },
              context,
            ),
          );
        }
      }
    }
    return issues;
  },
};
