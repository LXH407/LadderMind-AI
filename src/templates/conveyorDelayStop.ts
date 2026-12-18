import type { TemplateDefinition } from '../types';
import { buildProject } from './factory';

/** 传送带延时停止 */
export const conveyorDelayStop: TemplateDefinition = {
  id: 'conveyor-delay-stop',
  name: '传送带延时停止',
  description: 'X0 启动自锁，X1 停止，Y0 传送带电机运行后 T0 计时 5s 延时停止。',
  category: '产线物流',
  highlights: ['启动自锁', 'TON 延时停止', '物料到位检测'],
  build: () =>
    buildProject({
      id: 'conveyor-delay-stop',
      templateId: 'conveyor-delay-stop',
      name: '传送带延时停止',
      description: '传送带启动后自锁运行，物料到位触发检测，停止指令后延时 5s 停止电机，避免物料滞留。',
      tags: ['传送带', '延时', 'TON'],
      rungs: [
        {
          comment: '启动自锁：X0 启动，X1 停止',
          elements: [
            { kind: 'NO', address: 'X0' },
            { kind: 'NC', address: 'X1' },
            { kind: 'COIL', address: 'Y0' },
          ],
        },
        {
          comment: '传送带运行后开始 5s 延时',
          elements: [
            { kind: 'NO', address: 'Y0' },
            { kind: 'TON', address: 'T0', presetMs: 5000 },
          ],
        },
        {
          comment: '物料到位传感器触发检测指示',
          elements: [
            { kind: 'NO', address: 'X2' },
            { kind: 'COIL', address: 'Y1' },
          ],
        },
        {
          comment: '延时到达，点亮停止中指示',
          elements: [
            { kind: 'NO', address: 'T0' },
            { kind: 'COIL', address: 'Y2' },
          ],
        },
      ],
      variables: [
        { address: 'X0', name: '启动按钮', initial: false, remoteState: 'writable' },
        { address: 'X1', name: '停止按钮', initial: false, remoteState: 'writable', comment: '程序中用常闭触点：按下时断开' },
        {
          address: 'X2',
          name: '物料到位传感器',
          initial: false,
          remoteState: 'writable',
          comment: '物料经过时置 1',
        },
        { address: 'Y0', name: '传送带电机 M1', initial: false, monitored: true, remoteState: 'writable' },
        { address: 'Y1', name: '物料检测指示', initial: false, monitored: true, remoteState: 'readonly' },
        { address: 'Y2', name: '停止中指示', initial: false, monitored: true, remoteState: 'readonly' },
        {
          address: 'T0',
          name: '延时停止定时器',
          type: 'TIMER',
          initial: 0,
          presetMs: 5000,
          monitored: true,
        },
        { address: 'M0', name: '演示心跳位', initial: false, origin: 'local' },
      ],
    }),
};
