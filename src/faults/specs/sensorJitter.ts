/**
 * 故障类型 1：传感器信号抖动（值级，难度 1）。
 *
 * 生效位置：扫描阶段①「读输入」之后覆盖输入映像位，不影响学生按键的物理态。
 * 现象：该 X 以固定节奏出现 1 个扫描周期的 OFF，下游 Y 随之通断，关联 TON 的 elapsedMs 反复回落。
 */
import type { FaultSpec, JitterParams } from '../../types/faults';
import type { LadderProject } from '../../types/project';
import { elementsReferencing, hasObservableSink, isContactElement } from '../projectQuery';

/** 可以作为抖动目标的输入点：被触点引用，且所在梯级有输出/定时器（现象可观察） */
function eligibleInputs(project: LadderProject): string[] {
  return project.variables
    .filter((variable) => variable.area === 'X' && variable.type === 'BOOL')
    .map((variable) => variable.address.toUpperCase())
    .filter((address) => {
      const refs = elementsReferencing(project, address);
      return refs.some((ref) => isContactElement(ref.element) && hasObservableSink(ref.rung));
    });
}

export const sensorJitterSpec: FaultSpec<JitterParams> = {
  id: 'sensor-jitter',
  label: '传感器信号抖动',
  level: 1,
  staticRevealable: false,
  traits: [
    '某 X 以固定周期出现 1 个扫描的 OFF，异常与 scanCount % periodScans 同相',
    '下游 Y 随之通断，TON 的 elapsedMs 反复回落',
    '程序文本与静态检查完全正常',
  ],
  shape: 'value-hook',
  applicable(project) {
    return eligibleInputs(project).length > 0;
  },
  candidates(project) {
    const inputs = eligibleInputs(project);
    const params: JitterParams[] = [];
    inputs.forEach((address) => {
      [4, 6, 8].forEach((periodScans) => {
        [0, 1].forEach((phaseOffset) => {
          params.push({
            address,
            periodScans,
            dropScans: 1,
            phaseOffset,
            arm: { kind: 'on-first-activation' },
          });
        });
      });
    });
    return params;
  },
  answerKey(params, project) {
    const firstRef = elementsReferencing(project, params.address)[0];
    return {
      category: 'sensor-jitter',
      address: params.address,
      rungId: firstRef?.rung.id ?? '',
      elementId: firstRef?.element.id,
      acceptAliases: ['sensor', 'signal', 'jitter', 'input'],
      triggerKeywords: ['周期', '节拍', '闪', '时通时断', '一个扫描', '跳变', '抖动'],
      summary: `${params.address} 的输入信号被周期性干扰：每 ${params.periodScans} 个扫描出现 1 个扫描的 OFF，程序本身没有缺陷。`,
    };
  },
  describeFix(_params) {
    return '在现场侧处理信号质量：紧固端子、更换屏蔽线或加装输入滤波，程序逻辑无需修改。';
  },
};
