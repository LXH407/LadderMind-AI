/**
 * 规则 8：计数器未复位
 *
 * 计数器有计数输入但没有 RESET 路径时，CV 会一直停在预设值（或持续增长），
 * 完成位 Q 无法回到 0，下一箱 / 下一批无法重新计数。
 */
import type { RuleDefinition, RuleIssue } from '../types';
import { normalizeAddress } from '../utils/address';
import { getVariableByAddress, makeIssue } from './helpers';

export const counterNotResetRule: RuleDefinition = {
  id: 'counter-not-reset',
  name: '计数器未复位',
  severity: 'warning',
  description:
    'CTU / CTD / CTUD 没有配置复位输入，或复位输入没有任何写入元件驱动时，计数到达预设值后不会归零，完成位会一直保持，循环计数失效。',
  check(context): RuleIssue[] {
    const issues: RuleIssue[] = [];
    const variableByAddress = getVariableByAddress(context);

    // 复位地址 → 是否有 SET / RESET / COIL 驱动
    const drivenAddresses = new Set<string>();
    context.project.rungs.forEach((rung) => {
      rung.elements.forEach((element) => {
        if (element.kind === 'COIL' || element.kind === 'SET' || element.kind === 'RESET') {
          if (element.address) drivenAddresses.add(element.address);
        }
      });
    });

    context.project.rungs.forEach((rung) => {
      rung.elements.forEach((element) => {
        if (element.kind !== 'CTU' && element.kind !== 'CTD' && element.kind !== 'CTUD') return;
        const reset = element.counter?.reset?.trim() ?? '';
        const variable = variableByAddress.get(element.address);
        const label = variable?.name ?? element.address;

        if (!reset) {
          issues.push(
            makeIssue(
              {
                rule: counterNotResetRule,
                targetId: element.id,
                title: `${element.address} 未配置复位输入`,
                message: `梯级 ${rung.order} 的 ${element.kind} ${element.address}（${label}）只接了计数输入，没有 RESET 路径：CV 到达预设值后完成位 Q 一直为 1，下一批无法重新开始计数。`,
                suggestion: `在计数器属性里把「复位输入」设为复位脉冲位（如 M0.1），并增加一条完成位 → 复位脉冲的梯级；或直接把复位输入接 C0.Q（自复位，报警会只保持一个扫描）。`,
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

        const isSelfReset = reset.toUpperCase().startsWith(`${element.address.toUpperCase()}.Q`);
        const resetCheck = normalizeAddress(reset);
        const resetCanonical = resetCheck.ok ? resetCheck.normalized : reset.toUpperCase();
        if (!isSelfReset && !drivenAddresses.has(resetCanonical)) {
          issues.push(
            makeIssue(
              {
                rule: counterNotResetRule,
                targetId: `${element.id}:${reset}`,
                title: `${element.address} 的复位输入 ${reset} 没有驱动`,
                message: `梯级 ${rung.order} 的 ${element.kind} ${element.address} 把 RESET 接到 ${reset}，但全项目没有任何 COIL / SET / RESET 写入 ${reset}：复位条件永远不成立，计数器计满后不会归零。`,
                suggestion: `增加一条梯级驱动 ${reset}（例如完成位 C0.Q → SET ${reset}，再加一条 ${reset} → RESET ${reset} 做单扫描脉冲），或把 RESET 改接已有写入的位。`,
                rung,
                element,
                address: reset,
                addresses: [element.address, reset],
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
