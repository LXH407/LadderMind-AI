/**
 * 故障类型 2：定时器被意外复位（值级，难度 2）。
 *
 * 生效位置：扫描阶段③「推进定时器」之后把 elapsedMs 归零。
 * 等效于定时器使能路径上被误加了一条复位指令：程序里找不到任何复位 T0 的指令，但计时值会回跳。
 */
import type { FaultSpec, TimerResetParams } from '../../types/faults';
import type { LadderProject } from '../../types/project';
import { elementsReferencing, hasObservableSink, isContactElement, timerElements } from '../projectQuery';

/** 完成位被至少一个线圈所在梯级引用 → 现象可观察 */
function doneObservable(project: LadderProject, address: string): boolean {
  return elementsReferencing(project, address).some(
    (ref) => isContactElement(ref.element) && hasObservableSink(ref.rung),
  );
}

function eligibleTimers(project: LadderProject): Array<{ address: string; elementId: string; rungId: string; presetMs: number }> {
  return timerElements(project)
    .filter(({ element }) => (element.presetMs ?? 0) >= 1000)
    .filter(({ element }) => doneObservable(project, element.address))
    .map(({ element, rung }) => ({
      address: element.address.toUpperCase(),
      elementId: element.id,
      rungId: rung.id,
      presetMs: element.presetMs ?? 0,
    }));
}

export const timerResetSpec: FaultSpec<TimerResetParams> = {
  id: 'timer-reset',
  label: '定时器被意外复位',
  level: 2,
  staticRevealable: false,
  traits: [
    'T 区当前值到预设的某个百分比就回跳 0，且回跳点固定',
    'remainMs 永远不收敛，依赖 done 的输出线圈永不点亮',
    '梯形图中不存在任何复位该定时器的指令',
  ],
  shape: 'value-hook',
  applicable(project) {
    return eligibleTimers(project).length > 0;
  },
  candidates(project) {
    const params: TimerResetParams[] = [];
    eligibleTimers(project).forEach((timer) => {
      [50, 60, 80].forEach((resetWhenElapsedPct) => {
        [5, 7].forEach((periodScans) => {
          params.push({
            timerAddress: timer.address,
            resetWhenElapsedPct,
            periodScans,
            arm: { kind: 'on-first-activation' },
          });
        });
      });
    });
    return params;
  },
  answerKey(params, project) {
    const timer = timerElements(project).find(
      (item) => item.element.address.toUpperCase() === params.timerAddress.toUpperCase(),
    );
    return {
      category: 'timer-reset',
      address: params.timerAddress,
      rungId: timer?.rung.id ?? '',
      elementId: timer?.element.id,
      acceptAliases: ['timer', 'ton', 'time', 'timeout'],
      triggerKeywords: ['回跳', '清零', '掉回', '回到 0', '百分比', '一半', '复位'],
      summary: `${params.timerAddress} 的当前值每计到预设的 ${params.resetWhenElapsedPct}% 就被清零一次，因此永远到不了完成位；程序里没有这条复位指令，是运行环境的干扰。`,
    };
  },
  describeFix() {
    return '确认定时器的使能路径没有被外部写入：把复位条件收敛到停止按钮，避免在计时中间断使能；现场侧排查是否有远端强制或通信写入。';
  },
};
