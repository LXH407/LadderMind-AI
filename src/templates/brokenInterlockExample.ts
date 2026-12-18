import type { TemplateDefinition } from '../types';
import { buildProject } from './factory';

/** 故意包含错误的示例：缺少互锁 + 双线圈，用于规则检查演示 */
export const brokenInterlockExample: TemplateDefinition = {
  id: 'broken-interlock',
  name: '错误示例：缺少互锁 / 双线圈',
  description: '正反转缺少互锁、Y0 被两个梯级重复驱动，用于规则检查与 AI 诊断演示。',
  category: '反例演示',
  highlights: ['缺少互锁', '双线圈冲突', '定时器未复位'],
  intentionalErrors: true,
  build: () =>
    buildProject({
      id: 'broken-interlock',
      templateId: 'broken-interlock',
      name: '错误示例：缺少互锁 / 双线圈',
      description: '故意写错的电机正反转程序：正转与反转之间没有互锁，Y0 在第 1 与第 3 梯级被重复驱动，T0 没有复位条件。',
      tags: ['反例', '互锁', '双线圈'],
      intentionalErrors: true,
      rungs: [
        {
          comment: '正转启动：缺少 Y1 互锁（错误）',
          elements: [
            { kind: 'NO', address: 'X0' },
            { kind: 'COIL', address: 'Y0', group: 'forward-reverse' },
          ],
        },
        {
          comment: '反转启动：缺少 Y0 互锁（错误）',
          elements: [
            { kind: 'NO', address: 'X1' },
            { kind: 'COIL', address: 'Y1', group: 'forward-reverse' },
          ],
        },
        {
          comment: '第 3 梯级重复输出 Y0（双线圈）',
          elements: [
            { kind: 'NO', address: 'X1' },
            { kind: 'COIL', address: 'Y0', group: 'forward-reverse' },
          ],
        },
        {
          comment: 'T0 计时完成后没有复位条件（错误）',
          elements: [
            { kind: 'NO', address: 'Y1' },
            { kind: 'TON', address: 'T0', presetMs: 3000 },
          ],
        },
      ],
      variables: [
        { address: 'X0', name: '正转启动按钮', initial: false, remoteState: 'writable' },
        { address: 'X1', name: '反转启动按钮', initial: false, remoteState: 'writable' },
        { address: 'Y0', name: '正转接触器 KM1', initial: false, monitored: true, remoteState: 'writable' },
        { address: 'Y1', name: '反转接触器 KM2', initial: false, monitored: true, remoteState: 'writable' },
        {
          address: 'T0',
          name: '正转延时（未复位）',
          type: 'TIMER',
          initial: 0,
          presetMs: 3000,
          monitored: true,
          comment: '规则演示：定时器缺少复位条件',
        },
        { address: 'M0', name: '演示心跳位', initial: false, origin: 'local' },
      ],
    }),
};
