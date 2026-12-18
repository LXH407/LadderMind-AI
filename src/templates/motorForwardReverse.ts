import type { TemplateDefinition } from '../types';
import { buildProject } from './factory';

/** 默认打开场景：电机正反转互锁 */
export const motorForwardReverse: TemplateDefinition = {
  id: 'motor-forward-reverse',
  name: '电机正反转互锁',
  description: 'X0 正转启动、X1 反转启动、X2 停止，Y0/Y1 输出互锁，T0 延时确认。',
  category: '电机控制',
  highlights: ['正反转互锁', '常闭停止回路', 'TON 延时确认', '默认打开场景'],
  isDefault: true,
  build: () =>
    buildProject({
      id: 'motor-forward-reverse',
      templateId: 'motor-forward-reverse',
      name: '电机正反转互锁',
      description: '经典电机正反转控制：正转、反转互相闭锁，停止按钮串入常闭触点，正转延时 3s 后点亮运行指示灯。',
      tags: ['电机', '互锁', 'TON'],
      rungs: [
        {
          comment: '正转启动：X0 启动，X2 停止（常闭），Y1 反转互锁',
          elements: [
            { kind: 'NO', address: 'X0' },
            { kind: 'NC', address: 'X2' },
            { kind: 'NC', address: 'Y1', group: 'forward-reverse' },
            { kind: 'COIL', address: 'Y0', group: 'forward-reverse' },
          ],
        },
        {
          comment: '反转启动：X1 启动，X2 停止，Y0 正转互锁',
          elements: [
            { kind: 'NO', address: 'X1' },
            { kind: 'NC', address: 'X2' },
            { kind: 'NC', address: 'Y0', group: 'forward-reverse' },
            { kind: 'COIL', address: 'Y1', group: 'forward-reverse' },
          ],
        },
        {
          comment: '正转延时：Y0 得电后开始 3s 计时',
          elements: [
            { kind: 'NO', address: 'Y0' },
            { kind: 'TON', address: 'T0', presetMs: 3000 },
          ],
        },
        {
          comment: '延时到达，点亮运行指示灯',
          elements: [
            { kind: 'NO', address: 'T0' },
            { kind: 'COIL', address: 'Y2' },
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
          name: '运行指示灯 HL1',
          initial: false,
          monitored: true,
          remoteState: 'readonly',
          comment: 'TON 延时到达后点亮',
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
          address: 'M1',
          name: '正转运行标志',
          initial: false,
          origin: 'local',
          remoteState: 'readonly',
          comment: '内部中间继电器，供后续梯级复用',
        },
        {
          address: 'M0',
          name: '演示心跳位',
          initial: false,
          origin: 'local',
          remoteState: 'readonly',
          comment: '阶段 1 定时器模拟值变化，用于验证闪烁高亮',
        },
      ],
    }),
};
