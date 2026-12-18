/**
 * 规则 3：未定义地址
 * 梯级元件引用了变量表中不存在的地址。
 */
import type { RuleDefinition, RuleIssue } from '../types';
import { parseArea } from '../utils/address';
import { getVariableByAddress, makeIssue } from './helpers';
import { fixUndefinedAddress } from './fixers';

const AREA_NAMES: Record<string, string> = {
  X: '输入 X',
  Y: '输出 Y',
  M: '中间继电器 M',
  T: '定时器 T',
  C: '计数器 C',
};

export const undefinedAddressRule: RuleDefinition = {
  id: 'undefined-address',
  name: '未定义地址',
  severity: 'warning',
  description: '梯级中的元件引用了变量表中不存在的地址，仿真、变量监控与手机远程都无法解析该地址。',
  fixer: fixUndefinedAddress,
  check(context): RuleIssue[] {
    const variableByAddress = getVariableByAddress(context);
    const issues: RuleIssue[] = [];
    for (const rung of context.project.rungs) {
      for (const element of rung.elements) {
        // INTERLOCK 是不占地址的标注元件，不参与地址解析
        if (element.kind === 'INTERLOCK' || element.address === '') continue;
        if (variableByAddress.has(element.address)) continue;
        const area = parseArea(element.address);
        const areaText = area ? AREA_NAMES[area] : '未知地址区';
        issues.push(
          makeIssue(
            {
              rule: undefinedAddressRule,
              targetId: element.id,
              title: `未定义地址 ${element.address}`,
              message: `梯级 ${rung.order} 的 ${element.kind} 元件（${element.id}）引用了 ${element.address}，但变量表中没有该地址；仿真与远程读写都会忽略它。`,
              suggestion: `在变量表新增 ${element.address}（推断为${areaText}变量），或把该元件地址改为已存在的变量。`,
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
    return issues;
  },
};
