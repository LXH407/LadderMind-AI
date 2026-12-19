/**
 * 故障类型 3：互锁触点被短接（结构级，难度 2）。
 *
 * 生效位置：影子项目里该互锁对的常闭触点运行时恒通（元件仍在梯形图上显示，不删除、不改 id）。
 * 现象：单独正转、单独反转都正常；同时按下两个启动按钮时两个输出一直同时得电。
 *
 * 说明：互锁是「一对」装置，只短接一侧时另一侧仍会拦住，现象退化成「一个永远不亮」，
 * 与「短接」这个故障本身的因果不一致。因此把互为闭锁的两个常闭触点视为同一个故障单元一起旁路。
 */
import type { FaultSpec, InterlockShortParams } from '../../types/faults';
import type { LadderProject, Rung } from '../../types/project';
import { allPouRungs } from '../../project/pous';
import { firstInputContact, drivingRungs, findRungOf, isWriteElement } from '../projectQuery';

interface InterlockPair {
  elementIds: string[];
  rungId: string;
  address: string;
  inputs: [string, string];
}

function ownCoilAddress(rung: Rung): string | null {
  const coil = rung.elements.find(
    (element) => isWriteElement(element) && /^Y\d{1,3}$/i.test(element.address.trim()),
  );
  return coil ? coil.address.trim().toUpperCase() : null;
}

export function interlockPairs(project: LadderProject): InterlockPair[] {
  const drives = drivingRungs(project);
  const pairs: InterlockPair[] = [];
  const seen = new Set<string>();

  allPouRungs(project).forEach((rung) => {
    const ownAddress = ownCoilAddress(rung);
    if (!ownAddress) return;
    rung.elements.forEach((element) => {
      if (element.kind !== 'NC') return;
      const address = element.address.trim().toUpperCase();
      if (!/^Y\d{1,3}$/.test(address)) return;
      const targets = drives.get(address);
      if (!targets || targets.length === 0) return;
      const otherRung = targets.find((item) => item.id !== rung.id);
      if (!otherRung) return;
      // 对侧必须也有指向本侧输出的常闭触点，才构成完整的一对互锁
      const reciprocal = otherRung.elements.find(
        (item) => item.kind === 'NC' && item.address.trim().toUpperCase() === ownAddress,
      );
      if (!reciprocal) return;
      const ownInput = firstInputContact(rung);
      const otherInput = firstInputContact(otherRung);
      if (!ownInput || !otherInput || ownInput === otherInput) return;
      const key = [element.id, reciprocal.id].sort().join('|');
      if (seen.has(key)) return;
      seen.add(key);
      pairs.push({
        elementIds: [element.id, reciprocal.id],
        rungId: rung.id,
        address,
        inputs: [ownInput, otherInput],
      });
    });
  });
  return pairs;
}

export const interlockShortSpec: FaultSpec<InterlockShortParams> = {
  id: 'interlock-short',
  label: '互锁触点被短接',
  level: 2,
  staticRevealable: false,
  traits: [
    '单独启动任一侧完全正常，两个启动按钮同时按下时两个输出一直同时得电',
    '存在扫描使两个互斥输出同时为 true（正常程序最多重叠 1 个扫描）',
    '梯形图上的互锁触点依然存在，静态检查无告警',
  ],
  shape: 'shadow-patch',
  applicable(project) {
    return interlockPairs(project).length > 0;
  },
  candidates(project) {
    return interlockPairs(project).map((pair) => ({
      bypassElementId: pair.elementIds[0],
      bypassElementIds: pair.elementIds,
      address: pair.address,
      arm: { kind: 'concurrent-inputs' as const, addresses: pair.inputs },
    }));
  },
  answerKey(params, project) {
    const rung = findRungOf(project, params.bypassElementId);
    const ownAddress = rung ? ownCoilAddress(rung) : null;
    const otherRung = (params.bypassElementIds ?? [])
      .map((elementId) => findRungOf(project, elementId))
      .find((item) => item && item.id !== rung?.id);
    return {
      category: 'interlock-short',
      address: params.address,
      rungId: rung?.id ?? '',
      elementId: params.bypassElementId,
      acceptAliases: ['interlock', 'bypass', 'short'],
      triggerKeywords: ['同时', '一起', '两个按钮', '同时按', '互锁', '并联'],
      acceptAddresses: [params.address, ownAddress ?? params.address],
      acceptRungIds: [rung?.id, otherRung?.id].filter(Boolean) as string[],
      summary: `梯级 ${(rung?.order ?? 1)} 中保护 ${params.address} 的常闭互锁触点被短接，两个启动按钮同时按下时 ${ownAddress ?? '两个输出'} 与 ${params.address} 会一直同时得电。`,
    };
  },
  describeFix() {
    return '恢复互锁触点的电气连接：检查该常闭触点的接线端子，确认没有被短接线旁路；程序里的 NC 触点保持原样即可。';
  },
};
