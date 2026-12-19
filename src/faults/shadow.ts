/**
 * 结构级影子补丁：只在内存里的项目副本上生效，设计态项目零改动。
 *
 * - `address`：把线圈地址改写为目标地址，elementId / 顺序不变；
 * - `bypass`：把常闭互锁触点替换为 INTERLOCK 标注元件（引擎语义里 INTERLOCK 不参与导电求值、
 *   也不阻断主线，等价于「该触点被短接恒通」），元件 id 与位置保持不变。
 */
import type { LadderProject } from '../types/project';
import type { ShadowPatch } from '../types/faults';
import { allPouRungs } from '../project/pous';

export function applyShadowPatches(project: LadderProject, patches: ShadowPatch[]): LadderProject {
  if (patches.length === 0) return project;
  const patchRungs = (rungs: LadderProject['rungs']) =>
    rungs.map((rung) => {
      const touched = patches.some((patch) => patch.rungId === rung.id);
      if (!touched) return rung;
      return {
        ...rung,
        elements: rung.elements.map((element) => {
          const patch = patches.find((item) => item.elementId === element.id);
          if (!patch) return element;
          if (patch.field === 'address') {
            return { ...element, address: String(patch.to) };
          }
          return { ...element, kind: 'INTERLOCK' as const, address: '' };
        }),
      };
    });
  const rungs = patchRungs(project.rungs);
  return {
    ...project,
    rungs,
    // 多 POU：补丁可能落在非 MAIN 的梯形图体上，必须同步 pous 内的梯级
    pous: project.pous?.map((pou, index) => ({
      ...pou,
      rungs: index === 0 ? rungs : patchRungs(pou.rungs),
    })),
  };
}

/** 结构级补丁只在存在与设计态一致的 rungId / elementId 时才允许应用（B-03） */
export function patchesAreApplicable(project: LadderProject, patches: ShadowPatch[]): boolean {
  const elementIds = new Set<string>();
  allPouRungs(project).forEach((rung) => rung.elements.forEach((element) => elementIds.add(element.id)));
  return patches.every((patch) => elementIds.has(patch.elementId));
}

/**
 * 项目指纹：FNV-1a(规范化投影)。
 * 必须用「语义投影」而不是 JSON.stringify 原对象：项目经过 validateProject 归一化
 * （补默认字段、丢弃 undefined）后字符串会变，但语义没变；指纹只应反映结构语义。
 */
export function fingerprintProject(project: LadderProject): string {
  const payload = JSON.stringify({
    templateId: project.meta?.templateId ?? '',
    rungs: project.rungs.map((rung) => ({
      id: rung.id,
      order: rung.order,
      disabled: rung.disabled === true,
      elements: rung.elements.map((element) => [
        element.id,
        element.kind,
        element.address,
        element.group ?? '',
        element.parallelGroup ?? '',
        element.presetMs ?? 0,
      ]),
    })),
    variables: project.variables.map((variable) => [
      variable.id,
      variable.address,
      variable.type,
      variable.value,
      variable.presetMs ?? 0,
    ]),
  });
  let hash = 0x811c9dc5;
  for (let index = 0; index < payload.length; index += 1) {
    hash ^= payload.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
