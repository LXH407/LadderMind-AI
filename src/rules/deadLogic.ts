/**
 * 规则 7：死逻辑
 * 条件恒假（常开与常闭同地址串联）或梯级无输出元件导致的不可达梯级。
 */
import type { RuleDefinition, RuleIssue } from '../types';
import { isContactElement, isWriteElement, makeIssue } from './helpers';

export const deadLogicRule: RuleDefinition = {
  id: 'dead-logic',
  name: '死逻辑',
  severity: 'warning',
  description:
    '梯级条件恒为假或没有输出元件，导致该段逻辑永远不会执行；常见于同一地址的常开与常闭触点误串联。',
  check(context): RuleIssue[] {
    const issues: RuleIssue[] = [];

    for (const rung of context.project.rungs) {
      if (rung.elements.length === 0) {
        issues.push(
          makeIssue(
            {
              rule: deadLogicRule,
              targetId: `${rung.id}:empty`,
              title: `梯级 ${rung.order} 为空`,
              message: `梯级 ${rung.order}（${rung.comment || '无注释'}）没有任何元件，不会被扫描执行。`,
              suggestion: `删除该空梯级，或补全触点与输出线圈。`,
              rung,
            },
            context,
          ),
        );
        continue;
      }

      const noAddresses = new Set<string>();
      const ncAddresses = new Set<string>();
      for (const element of rung.elements) {
        // 并联支路各自独立，不构成串联恒假
        if (element.parallelGroup !== undefined) continue;
        if (element.kind === 'NO') noAddresses.add(element.address);
        if (element.kind === 'NC') ncAddresses.add(element.address);
      }
      const conflicts = [...noAddresses].filter((address) => ncAddresses.has(address));

      if (conflicts.length > 0) {
        const output = rung.elements.find(isWriteElement);
        issues.push(
          makeIssue(
            {
              rule: deadLogicRule,
              targetId: `${rung.id}:contradiction`,
              title: `梯级 ${rung.order} 条件恒为假`,
              message: `梯级 ${rung.order} 中 ${conflicts.map((address) => `NO ${address} 与 NC ${address}`).join('、')} 串联，条件恒为假${output ? `，${output.kind} ${output.address} 永远不可达` : '，整条梯级不可达'}。`,
              suggestion: `删除其中一个互补触点；若本意是「启动并自锁」，请把自锁触点并联到启动触点，或确认是否把地址写错（如本应 NC 另一个地址）。`,
              rung,
              element: rung.elements.find((element) => element.address === conflicts[0]),
              address: conflicts[0],
              addresses: conflicts,
            },
            context,
          ),
        );
        continue;
      }

      const hasOutput = rung.elements.some(
        (element) =>
          isWriteElement(element) ||
          element.kind === 'TON' ||
          element.kind === 'TOF' ||
          element.kind === 'TP' ||
          element.kind === 'TONR' ||
          element.kind === 'CTU' ||
          element.kind === 'CTD' ||
          element.kind === 'CTUD' ||
          element.kind === 'MATH' ||
          element.kind === 'PID',
      );
      if (!hasOutput) {
        const contacts = rung.elements.filter(isContactElement).length;
        issues.push(
          makeIssue(
            {
              rule: deadLogicRule,
              targetId: `${rung.id}:no-output`,
              title: `梯级 ${rung.order} 没有输出元件`,
              message: `梯级 ${rung.order} 只有 ${contacts} 个触点、没有 COIL / SET / RESET / 定时器 / 计数器 / 运算块 / PID，运算结果被丢弃，该段逻辑不会产生任何动作。`,
              suggestion: `在梯级末尾补上输出线圈、定时器、计数器、PID 或运算块，或删除该无效梯级。`,
              rung,
            },
            context,
          ),
        );
      }
    }
    return issues;
  },
};
