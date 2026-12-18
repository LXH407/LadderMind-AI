/**
 * 规则 4：重复地址
 * 变量表中同一地址被定义多次，监控 / 强制 / 远程写入会指向不同条目。
 */
import type { RuleDefinition, RuleIssue, Variable } from '../types';
import { makeIssue } from './helpers';

export const duplicateAddressRule: RuleDefinition = {
  id: 'duplicate-address',
  name: '重复地址',
  severity: 'error',
  description: '变量表中同一地址被定义多次，地址索引只能命中第一条，监控值与强制值可能与用户看到的不一致。',
  check(context): RuleIssue[] {
    const rows = new Map<string, Array<{ variable: Variable; row: number }>>();
    context.project.variables.forEach((variable, index) => {
      const list = rows.get(variable.address);
      if (list) list.push({ variable, row: index + 1 });
      else rows.set(variable.address, [{ variable, row: index + 1 }]);
    });

    const issues: RuleIssue[] = [];
    for (const [address, entries] of rows) {
      if (entries.length < 2) continue;
      const rowsText = entries.map((entry) => `第 ${entry.row} 行「${entry.variable.name}」`).join('、');
      issues.push(
        makeIssue(
          {
            rule: duplicateAddressRule,
            targetId: address,
            title: `${address} 重复定义 ${entries.length} 次`,
            message: `变量表中 ${address} 出现在${rowsText}，重复定义会让地址索引只命中第 1 条，其余条目的监控与远程写入失效。`,
            suggestion: `删除后出现的 ${entries.length - 1} 条重复变量，仅保留第 ${entries[0].row} 行「${entries[0].variable.name}」，并确认梯级引用的类型一致。`,
            address,
            addresses: [address],
          },
          context,
        ),
      );
    }
    return issues;
  },
};
