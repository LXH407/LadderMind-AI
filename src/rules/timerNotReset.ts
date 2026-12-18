/**
 * 规则 5：定时器未复位
 * TON 使能梯级缺少复位 / 自复位条件，或定时器实例无驱动、无下游引用。
 */
import type { RuleDefinition, RuleIssue } from '../types';
import { describeContacts, getAddressIndex, makeIssue } from './helpers';

export const timerNotResetRule: RuleDefinition = {
  id: 'timer-not-reset',
  name: '定时器未复位',
  severity: 'warning',
  description:
    'TON 的使能条件恒为真或完成位没有任何下游引用时，计时到达后不会复位，下一周期无法重新开始计时，延时逻辑会「卡死」。',
  check(context): RuleIssue[] {
    const addressIndex = getAddressIndex(context);
    const issues: RuleIssue[] = [];

    for (const rung of context.project.rungs) {
      rung.elements.forEach((element, index) => {
        if (element.kind !== 'TON') return;
        const enables = rung.elements.slice(0, index);
        const contactRefs = (addressIndex.get(element.address) ?? []).filter(
          (candidate) => candidate.kind === 'NO' || candidate.kind === 'NC',
        );

        if (enables.length === 0) {
          issues.push(
            makeIssue(
              {
                rule: timerNotResetRule,
                targetId: element.id,
                title: `${element.address} 无使能条件`,
                message: `梯级 ${rung.order} 的 TON ${element.address} 直接接在母线上，使能恒为 1：上电即开始计时，到达后没有条件把它复位，后续延时动作只会触发一次。`,
                suggestion: `在 TON ${element.address} 前串联启动 / 延时条件，并串联 NC ${element.address} 或增加 ${element.address} → RESET 使能位的自复位梯级。`,
                rung,
                element,
                address: element.address,
                addresses: [element.address],
                elementIds: [element.id],
              },
              context,
            ),
          );
          return;
        }

        if (contactRefs.length === 0) {
          issues.push(
            makeIssue(
              {
                rule: timerNotResetRule,
                targetId: element.id,
                title: `${element.address} 完成后未复位`,
                message: `梯级 ${rung.order} 的 TON ${element.address} 使能条件为 ${describeContacts(enables)}，但全项目没有任何梯级引用 ${element.address} 的完成位，计时到达后既没有复位路径，也没有下游动作。`,
                suggestion: `用 NO ${element.address} 驱动下游输出，并在使能回路串联 NC ${element.address} 形成自复位（或增加一条 ${element.address} → RESET 使能位的梯级）。`,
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
      });
    }
    return issues;
  },
};
