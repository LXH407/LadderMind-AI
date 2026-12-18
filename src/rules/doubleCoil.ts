/**
 * 规则 1：双线圈冲突
 * 同一输出地址被多个 COIL / SET / RESET 写入，后写覆盖前写。
 */
import type { RuleDefinition, RuleIssue } from '../types';
import { collectWrites, makeIssue } from './helpers';
import { fixDoubleCoil } from './fixers';

export const doubleCoilRule: RuleDefinition = {
  id: 'double-coil',
  name: '双线圈冲突',
  severity: 'error',
  description:
    '同一输出地址在多个梯级被线圈 / 置位 / 复位写入。PLC 每个扫描周期按梯形图顺序执行，后写会覆盖前写，输出会「闪一下又灭」。',
  fixer: fixDoubleCoil,
  check(context): RuleIssue[] {
    const issues: RuleIssue[] = [];
    for (const [address, writes] of collectWrites(context.project)) {
      const coils = writes.filter((write) => write.element.kind === 'COIL');
      const sets = writes.filter((write) => write.element.kind === 'SET');
      const orders = writes.map((write) => write.rung.order);

      if (coils.length >= 2) {
        const winner = coils[coils.length - 1];
        issues.push(
          makeIssue(
            {
              rule: doubleCoilRule,
              targetId: address,
              title: `${address} 双线圈冲突（${coils.length} 处写入）`,
              message: `地址 ${address} 在梯级 ${orders.join('、')} 被 ${coils.length} 个 COIL 重复驱动；按扫描顺序以梯级 ${winner.rung.order} 为准，前面 ${coils.length - 1} 个线圈的运算结果会被覆盖。`,
              suggestion: `合并为单一线圈驱动，或改用 SET/RESET 成对指令；若确认采用「后写覆盖」语义，可删除前 ${coils.length - 1} 个被覆盖的线圈梯级。`,
              rung: winner.rung,
              element: winner.element,
              address,
              addresses: [address],
              elementIds: coils.map((write) => write.element.id),
            },
            context,
          ),
        );
        continue;
      }

      if (coils.length >= 1 && sets.length >= 1) {
        const first = writes[0];
        issues.push(
          makeIssue(
            {
              rule: doubleCoilRule,
              severity: 'warning',
              targetId: address,
              title: `${address} 线圈与置位混用`,
              message: `地址 ${address} 同时存在 COIL（梯级 ${coils.map((write) => write.rung.order).join('、')}）与 SET（梯级 ${sets.map((write) => write.rung.order).join('、')}）写入；置位后线圈仍会改写该地址，容易产生竞争。`,
              suggestion: `统一为 COIL 驱动，或改为 SET/RESET 成对使用，避免同一地址混用两种写入语义。`,
              rung: first.rung,
              element: first.element,
              address,
              addresses: [address],
              elementIds: writes.map((write) => write.element.id),
            },
            context,
          ),
        );
      }
    }
    return issues;
  },
};
