/**
 * 规则 2：正反转缺少互锁
 * 同一互锁组（element.group，或名称含「正转 / 反转」）的两个输出线圈，
 * 其梯级中没有串联对方地址的常闭触点。
 */
import type { LadderElement, LadderProject, RuleDefinition, RuleIssue, Rung } from '../types';
import { getVariableByAddress, hasNcContact, makeIssue } from './helpers';
import { fixMissingInterlock } from './fixers';

interface CoilRef {
  address: string;
  element: LadderElement;
  rung: Rung;
}

/** 按地址收集全部 COIL 梯级（每个驱动梯级都必须有互锁） */
function collectCoils(project: LadderProject): Map<string, CoilRef[]> {
  const coils = new Map<string, CoilRef[]>();
  for (const rung of project.rungs) {
    for (const element of rung.elements) {
      if (element.kind !== 'COIL') continue;
      const ref: CoilRef = { address: element.address, element, rung };
      const list = coils.get(element.address);
      if (list) list.push(ref);
      else coils.set(element.address, [ref]);
    }
  }
  return coils;
}

/** 收集需要互锁校验的地址对 */
function collectPairs(
  coils: Map<string, CoilRef[]>,
  names: Map<string, string>,
): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  const seen = new Set<string>();
  const push = (left: string, right: string) => {
    if (left === right) return;
    const key = [left, right].sort().join('|');
    if (seen.has(key)) return;
    seen.add(key);
    pairs.push([left, right]);
  };

  const groups = new Map<string, string[]>();
  const forward: string[] = [];
  const reverse: string[] = [];
  for (const [address, refs] of coils) {
    const group = refs.find((ref) => ref.element.group)?.element.group;
    if (group) {
      const list = groups.get(group);
      if (list) list.push(address);
      else groups.set(group, [address]);
      continue;
    }
    // 兼容未打 group 标记的项目：按变量名中的「正转 / 反转」识别
    const name = names.get(address) ?? refs[0].element.label ?? '';
    if (/正转|forward|fwd/i.test(name)) forward.push(address);
    else if (/反转|reverse/i.test(name)) reverse.push(address);
  }

  for (const addresses of groups.values()) {
    for (let i = 0; i < addresses.length; i += 1) {
      for (let j = i + 1; j < addresses.length; j += 1) push(addresses[i], addresses[j]);
    }
  }
  for (const left of forward) {
    for (const right of reverse) push(left, right);
  }
  return pairs;
}

/** 该梯级是否已对目标地址互锁：主串联干路的 NC 触点，或显式 INTERLOCK 标注 */
function hasInterlock(rung: Rung, address: string): boolean {
  if (hasNcContact(rung, address)) return true;
  return rung.elements.some(
    (element) => element.kind === 'INTERLOCK' && element.interlock?.targetAddress === address,
  );
}

export const missingInterlockRule: RuleDefinition = {
  id: 'missing-interlock',
  name: '正反转缺少互锁',
  severity: 'error',
  description:
    '同一对被控输出（如 Y0 正转 / Y1 反转）的梯级中没有串联对方地址的常闭触点，正反转接触器可能同时得电造成相间短路。',
  fixer: fixMissingInterlock,
  check(context): RuleIssue[] {
    const coils = collectCoils(context.project);
    const variableByAddress = getVariableByAddress(context);
    const names = new Map<string, string>();
    for (const [address, variable] of variableByAddress) names.set(address, variable.name);
    const issues: RuleIssue[] = [];

    for (const [addressA, addressB] of collectPairs(coils, names)) {
      const refsA = coils.get(addressA) ?? [];
      const refsB = coils.get(addressB) ?? [];
      if (refsA.length === 0 || refsB.length === 0) continue;
      const missingA = refsA.filter((ref) => !hasInterlock(ref.rung, addressB));
      const missingB = refsB.filter((ref) => !hasInterlock(ref.rung, addressA));
      if (missingA.length === 0 && missingB.length === 0) continue;

      const details: string[] = [];
      const fixes: string[] = [];
      for (const ref of missingA) {
        details.push(`梯级 ${ref.rung.order}（COIL ${addressA}）缺少 NC ${addressB} 触点`);
        fixes.push(`在梯级 ${ref.rung.order} 的 ${addressA} 线圈前串联 NC ${addressB}`);
      }
      for (const ref of missingB) {
        details.push(`梯级 ${ref.rung.order}（COIL ${addressB}）缺少 NC ${addressA} 触点`);
        fixes.push(`在梯级 ${ref.rung.order} 的 ${addressB} 线圈前串联 NC ${addressA}`);
      }

      const anchor = missingA[0] ?? missingB[0];
      issues.push(
        makeIssue(
          {
            rule: missingInterlockRule,
            targetId: `${addressA}+${addressB}`,
            title: `${addressA} / ${addressB} 缺少互锁`,
            message: `${details.join('；')}。任一侧得电时另一侧仍可能被启动，接触器同时闭合会导致主回路短路。`,
            suggestion: `${fixes.join('；')}，并在各梯级都保留停止回路。`,
            rung: anchor.rung,
            element: anchor.element,
            address: addressA,
            addresses: [addressA, addressB],
            elementIds: [...missingA, ...missingB].map((ref) => ref.element.id),
          },
          context,
        ),
      );
    }
    return issues;
  },
};
