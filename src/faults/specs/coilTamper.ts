/**
 * 故障类型 4：线圈地址被篡改（结构级，难度 3）。
 *
 * 生效位置：影子项目把该线圈的 address 改成另一个「已定义且无人写入」的地址，
 * elementId 与顺序不变（编辑器渲染、得电高亮、Diff 定位全部不受影响）。
 * 现象：按启动按钮后本该亮的输出不亮，另一个「不该亮」的地址在变量表亮起，且梯形图里找不到驱动它的线圈。
 *
 * 为什么目标地址必须已定义：规则面板是学生的常规工具，改成未定义地址会立刻报 undefined-address，
 * 盲盒就退化成「点开诊断」；改成已定义且无人写入的地址则静态规则完全不报警。
 */
import type { CoilTamperParams, FaultSpec } from '../../types/faults';
import type { LadderProject } from '../../types/project';
import { referencedAddresses, writtenAddresses } from '../projectQuery';
import { allPouRungs } from '../../project/pous';
import { applyShadowPatches } from '../shadow';

interface TamperTarget {
  coilElementId: string;
  rungId: string;
  fromAddress: string;
}

function eligibleCoils(project: LadderProject): TamperTarget[] {
  const coils: TamperTarget[] = [];
  allPouRungs(project).forEach((rung) => {
    rung.elements.forEach((element) => {
      if (element.kind !== 'COIL') return;
      const address = element.address.trim().toUpperCase();
      if (!/^Y\d{1,3}$/.test(address)) return;
      coils.push({ coilElementId: element.id, rungId: rung.id, fromAddress: address });
    });
  });
  return coils.slice(0, 6);
}

/** 合规的篡改目标：已定义、未被任何线圈写入、未被任何元件引用 */
function eligibleTargets(project: LadderProject): string[] {
  const written = writtenAddresses(project);
  const referenced = referencedAddresses(project);
  return project.variables
    .filter((variable) => (variable.area === 'Y' || variable.area === 'M') && variable.type === 'BOOL')
    .map((variable) => variable.address.toUpperCase())
    .filter((address) => !written.has(address) && !referenced.has(address))
    .sort((left, right) => {
      const areaDelta = (left.startsWith('M') ? 0 : 1) - (right.startsWith('M') ? 0 : 1);
      if (areaDelta !== 0) return areaDelta;
      return Number(left.replace(/\D/g, '')) - Number(right.replace(/\D/g, ''));
    })
    .slice(0, 2);
}

export const coilTamperSpec: FaultSpec<CoilTamperParams> = {
  id: 'coil-tamper',
  label: '线圈地址被篡改',
  level: 3,
  staticRevealable: false,
  traits: [
    '本该得电的输出始终不亮，另一个不该亮的地址亮起',
    '得电地址在梯形图里找不到任何驱动它的线圈（凭空得电）',
    '全项目静态检查 0 错误（篡改目标已定义且未被写入）',
  ],
  shape: 'shadow-patch',
  applicable(project) {
    return eligibleCoils(project).length > 0 && eligibleTargets(project).length > 0;
  },
  candidates(project) {
    const targets = eligibleTargets(project);
    const params: CoilTamperParams[] = [];
    eligibleCoils(project).forEach((coil) => {
      targets.forEach((toAddress) => {
        if (toAddress === coil.fromAddress) return;
        params.push({
          coilElementId: coil.coilElementId,
          fromAddress: coil.fromAddress,
          toAddress,
          arm: { kind: 'after-scans', scans: 1 },
        });
      });
    });
    return params;
  },
  answerKey(params, project) {
    let rungId = '';
    allPouRungs(project).forEach((rung) => {
      if (rung.elements.some((element) => element.id === params.coilElementId)) rungId = rung.id;
    });
    return {
      category: 'coil-tamper',
      address: params.toAddress,
      rungId,
      elementId: params.coilElementId,
      acceptAliases: ['coil', 'address', 'tamper'],
      triggerKeywords: ['地址', '不亮', '凭空', '得电', '写错', '改'],
      acceptAddresses: [params.toAddress, params.fromAddress],
      summary: `驱动 ${params.fromAddress} 的线圈地址被改成了 ${params.toAddress}：${params.fromAddress} 永远不亮，${params.toAddress} 凭空得电。`,
    };
  },
  describeFix(params) {
    return `把该梯级的线圈地址从 ${params.toAddress} 改回 ${params.fromAddress}，再运行确认输出与指示灯一致。`;
  },
  ruleProject(params, project) {
    const rung = allPouRungs(project).find((item) => item.elements.some((element) => element.id === params.coilElementId));
    return applyShadowPatches(project, [
      { elementId: params.coilElementId, rungId: rung?.id ?? '', field: 'address', from: params.fromAddress, to: params.toAddress },
    ]);
  },
};
