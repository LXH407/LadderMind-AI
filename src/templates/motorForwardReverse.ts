import type { TemplateDefinition } from '../types';
import { buildProject } from './factory';

/** 默认打开场景：电机正反转互锁（10 梯级，含自锁并联支路） */
export const motorForwardReverse: TemplateDefinition = {
  id: 'motor-forward-reverse',
  name: '电机正反转互锁',
  description: 'I0.0 正转、I0.1 反转、I0.2 停止、I0.3 热继电器；Q0.0/Q0.1 互锁，T0/T1 延时指示。',
  category: '电机控制',
  highlights: ['正反转互锁', '启动自锁并联支路', '常闭停止回路', 'TON 延时指示', '默认打开场景'],
  isDefault: true,
  build: () =>
    buildProject({
      id: 'motor-forward-reverse',
      templateId: 'motor-forward-reverse',
      name: '电机正反转互锁',
      description:
        '经典电机正反转控制：I0.0 / I0.1 分别启动正反转，各自用自身输出并联自锁，停止与热继电器串入常闭触点，正反转互锁，运行 3s / 2s 后点亮指示灯。',
      tags: ['电机', '互锁', 'TON', '自锁'],
      rungs: [
        {
          comment: '正转启动并自锁：启动按钮与正转输出并联，停止、热继电器、反转互锁串联',
          elements: [
            { kind: 'NO', address: 'X0', parallelGroup: 'fwd-hold', parallelBranch: 0 },
            { kind: 'NO', address: 'Y0', parallelGroup: 'fwd-hold', parallelBranch: 1 },
            { kind: 'NC', address: 'X2' },
            { kind: 'NC', address: 'X3' },
            { kind: 'NC', address: 'Y1', group: 'forward-reverse' },
            { kind: 'COIL', address: 'Y0', group: 'forward-reverse' },
          ],
        },
        {
          comment: '反转启动并自锁：反转按钮与反转输出并联，停止、热继电器、正转互锁串联',
          elements: [
            { kind: 'NO', address: 'X1', parallelGroup: 'rev-hold', parallelBranch: 0 },
            { kind: 'NO', address: 'Y1', parallelGroup: 'rev-hold', parallelBranch: 1 },
            { kind: 'NC', address: 'X2' },
            { kind: 'NC', address: 'X3' },
            { kind: 'NC', address: 'Y0', group: 'forward-reverse' },
            { kind: 'COIL', address: 'Y1', group: 'forward-reverse' },
          ],
        },
        {
          comment: '正转运行标志（供后续梯级复用）',
          elements: [
            { kind: 'NO', address: 'Y0' },
            { kind: 'COIL', address: 'M0' },
          ],
        },
        {
          comment: '反转运行标志',
          elements: [
            { kind: 'NO', address: 'Y1' },
            { kind: 'COIL', address: 'M1' },
          ],
        },
        {
          comment: '正转延时确认：正转输出得电后 T0 计时 3s',
          elements: [
            { kind: 'NO', address: 'Y0' },
            { kind: 'TON', address: 'T0', presetMs: 3000 },
          ],
        },
        {
          comment: '正转运行指示灯（T0 到达）',
          elements: [
            { kind: 'NO', address: 'T0' },
            { kind: 'COIL', address: 'Y2' },
          ],
        },
        {
          comment: '反转延时确认：反转输出得电后 T1 计时 2s',
          elements: [
            { kind: 'NO', address: 'Y1' },
            { kind: 'TON', address: 'T1', presetMs: 2000 },
          ],
        },
        {
          comment: '反转运行指示灯（T1 到达）',
          elements: [
            { kind: 'NO', address: 'T1' },
            { kind: 'COIL', address: 'Y3' },
          ],
        },
        {
          comment: '热继电器动作报警灯',
          elements: [
            { kind: 'NO', address: 'X3' },
            { kind: 'COIL', address: 'Y4' },
          ],
        },
        {
          comment: '系统运行指示：正转或反转任一运行（并联支路）',
          elements: [
            { kind: 'NO', address: 'Y0', parallelGroup: 'run-any', parallelBranch: 0 },
            { kind: 'NO', address: 'Y1', parallelGroup: 'run-any', parallelBranch: 1 },
            { kind: 'COIL', address: 'Y5' },
          ],
        },
      ],
      variables: [
        {
          address: 'X0',
          name: '正转启动按钮',
          initial: false,
          remoteState: 'writable',
          comment: '现场按钮，可被手机远程点动',
        },
        {
          address: 'X1',
          name: '反转启动按钮',
          initial: false,
          remoteState: 'writable',
        },
        {
          address: 'X2',
          name: '停止按钮',
          initial: false,
          remoteState: 'writable',
          comment: '程序中用常闭触点：按下（1）时断开回路',
        },
        {
          address: 'X3',
          name: '热继电器（常闭）',
          initial: false,
          remoteState: 'writable',
          comment: '过载时闭合，程序中用常闭触点断开正反转',
        },
        {
          address: 'Y0',
          name: '正转接触器 KM1',
          initial: false,
          monitored: true,
          remoteState: 'writable',
        },
        {
          address: 'Y1',
          name: '反转接触器 KM2',
          initial: false,
          monitored: true,
          remoteState: 'writable',
        },
        {
          address: 'Y2',
          name: 'KM1 运行指示灯 HL1',
          initial: false,
          monitored: true,
          remoteState: 'readonly',
          comment: '正转 T0 延时 3s 后点亮',
        },
        {
          address: 'Y3',
          name: 'KM2 运行指示灯 HL2',
          initial: false,
          monitored: true,
          remoteState: 'readonly',
          comment: '反转 T1 延时 2s 后点亮',
        },
        {
          address: 'Y4',
          name: '过载报警灯 HL3',
          initial: false,
          monitored: true,
          remoteState: 'readonly',
        },
        {
          address: 'Y5',
          name: '系统运行指示灯 HL4',
          initial: false,
          monitored: true,
          remoteState: 'readonly',
        },
        {
          address: 'T0',
          name: '正转延时确认',
          type: 'TIMER',
          initial: 0,
          presetMs: 3000,
          monitored: true,
          remoteState: 'readonly',
        },
        {
          address: 'T1',
          name: '反转延时确认',
          type: 'TIMER',
          initial: 0,
          presetMs: 2000,
          monitored: true,
          remoteState: 'readonly',
        },
        {
          address: 'M0',
          name: 'KM1 运行标志',
          initial: false,
          origin: 'local',
          remoteState: 'readonly',
          comment: '内部中间继电器，供后续梯级复用',
        },
        {
          address: 'M1',
          name: 'KM2 运行标志',
          initial: false,
          origin: 'local',
          remoteState: 'readonly',
        },
      ],
    }),
};
