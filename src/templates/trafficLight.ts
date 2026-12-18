import type { TemplateDefinition } from '../types';
import { buildProject } from './factory';

/** 交通灯循环 */
export const trafficLight: TemplateDefinition = {
  id: 'traffic-light',
  name: '交通灯循环',
  description: 'X0 启动后红/绿/黄三灯按 8s / 6s / 2s 循环切换。',
  category: '顺序控制',
  highlights: ['多定时器级联', '顺序步进', '复位指令 RESET'],
  build: () =>
    buildProject({
      id: 'traffic-light',
      templateId: 'traffic-light',
      name: '交通灯循环',
      description: '单个启动开关驱动三色灯循环：红灯 8s → 绿灯 6s → 黄灯 2s，黄灯结束复位红灯进入下一轮。',
      tags: ['交通灯', '定时器', '循环'],
      rungs: [
        {
          comment: '启动后点亮红灯',
          elements: [
            { kind: 'NO', address: 'X0' },
            { kind: 'COIL', address: 'Y0' },
          ],
        },
        {
          comment: '红灯计时 8s',
          elements: [
            { kind: 'NO', address: 'Y0' },
            { kind: 'TON', address: 'T0', presetMs: 8000 },
          ],
        },
        {
          comment: '红灯结束转绿灯',
          elements: [
            { kind: 'NO', address: 'T0' },
            { kind: 'COIL', address: 'Y2' },
          ],
        },
        {
          comment: '绿灯计时 6s',
          elements: [
            { kind: 'NO', address: 'Y2' },
            { kind: 'TON', address: 'T1', presetMs: 6000 },
          ],
        },
        {
          comment: '绿灯结束转黄灯',
          elements: [
            { kind: 'NO', address: 'T1' },
            { kind: 'COIL', address: 'Y1' },
          ],
        },
        {
          comment: '黄灯计时 2s',
          elements: [
            { kind: 'NO', address: 'Y1' },
            { kind: 'TON', address: 'T2', presetMs: 2000 },
          ],
        },
        {
          comment: '黄灯结束复位红灯，进入下一循环',
          elements: [
            { kind: 'NO', address: 'T2' },
            { kind: 'RESET', address: 'Y0' },
          ],
        },
      ],
      variables: [
        { address: 'X0', name: '启动开关', initial: false, remoteState: 'writable' },
        { address: 'Y0', name: '红灯', initial: true, monitored: true, remoteState: 'readonly' },
        { address: 'Y1', name: '黄灯', initial: false, monitored: true, remoteState: 'readonly' },
        { address: 'Y2', name: '绿灯', initial: false, monitored: true, remoteState: 'readonly' },
        { address: 'T0', name: '红灯计时', type: 'TIMER', initial: 0, presetMs: 8000, monitored: true },
        { address: 'T1', name: '绿灯计时', type: 'TIMER', initial: 0, presetMs: 6000, monitored: true },
        { address: 'T2', name: '黄灯计时', type: 'TIMER', initial: 0, presetMs: 2000, monitored: true },
        { address: 'M0', name: '演示心跳位', initial: false, origin: 'local' },
      ],
    }),
};
