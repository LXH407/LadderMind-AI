import type { TemplateDefinition } from '../types';
import { buildProject } from './factory';

/** 交通灯循环（13 梯级：定时器链分相位 + 行人请求） */
export const trafficLight: TemplateDefinition = {
  id: 'traffic-light',
  name: '交通灯循环',
  description: 'I0.0 启动、I0.1 停止、I0.2 行人请求；红 8s → 绿 6s → 黄 2s 定时器链循环，Q0.3 行人灯。',
  category: '顺序控制',
  highlights: ['多定时器级联', '相位标志 M', 'RESET 复位循环', '行人请求锁存'],
  build: () =>
    buildProject({
      id: 'traffic-light',
      templateId: 'traffic-light',
      name: '交通灯循环',
      description:
        '一个启动开关驱动三色灯循环：红灯 8s → 绿灯 6s → 黄灯 2s，黄灯结束自动复位红灯进入下一轮；支持停止与行人请求。',
      tags: ['交通灯', '定时器', '循环', '相位'],
      rungs: [
        {
          comment: '启动 / 红灯输出：启动开关保持，停止开关断开',
          elements: [
            { kind: 'NO', address: 'X0' },
            { kind: 'NC', address: 'X1' },
            { kind: 'COIL', address: 'Y0' },
          ],
        },
        {
          comment: '红灯计时 T0：8s',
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
          comment: '绿灯计时 T1：6s',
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
          comment: '黄灯计时 T2：2s',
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
        {
          comment: '红灯相位标志',
          elements: [
            { kind: 'NO', address: 'Y0' },
            { kind: 'COIL', address: 'M0' },
          ],
        },
        {
          comment: '绿灯相位标志',
          elements: [
            { kind: 'NO', address: 'Y2' },
            { kind: 'COIL', address: 'M1' },
          ],
        },
        {
          comment: '黄灯相位标志',
          elements: [
            { kind: 'NO', address: 'Y1' },
            { kind: 'COIL', address: 'M2' },
          ],
        },
        {
          comment: '行人请求锁存：请求按钮置位',
          elements: [
            { kind: 'NO', address: 'X2' },
            { kind: 'SET', address: 'M3' },
          ],
        },
        {
          comment: '行人灯：请求锁存期间点亮',
          elements: [
            { kind: 'NO', address: 'M3' },
            { kind: 'COIL', address: 'Y3' },
          ],
        },
        {
          comment: '一个循环结束时复位行人请求',
          elements: [
            { kind: 'NO', address: 'T2' },
            { kind: 'RESET', address: 'M3' },
          ],
        },
      ],
      variables: [
        { address: 'X0', name: '启动开关', initial: false, remoteState: 'writable', comment: '保持型开关' },
        { address: 'X1', name: '停止开关', initial: false, remoteState: 'writable' },
        { address: 'X2', name: '行人请求按钮', initial: false, remoteState: 'writable' },
        { address: 'Y0', name: '红灯', initial: false, monitored: true, remoteState: 'readonly' },
        { address: 'Y1', name: '黄灯', initial: false, monitored: true, remoteState: 'readonly' },
        { address: 'Y2', name: '绿灯', initial: false, monitored: true, remoteState: 'readonly' },
        { address: 'Y3', name: '行人灯', initial: false, monitored: true, remoteState: 'readonly' },
        { address: 'T0', name: '红灯计时', type: 'TIMER', initial: 0, presetMs: 8000, monitored: true },
        { address: 'T1', name: '绿灯计时', type: 'TIMER', initial: 0, presetMs: 6000, monitored: true },
        { address: 'T2', name: '黄灯计时', type: 'TIMER', initial: 0, presetMs: 2000, monitored: true },
        { address: 'M0', name: '红灯相位标志', initial: false, origin: 'local' },
        { address: 'M1', name: '绿灯相位标志', initial: false, origin: 'local' },
        { address: 'M2', name: '黄灯相位标志', initial: false, origin: 'local' },
        { address: 'M3', name: '行人请求锁存', initial: false, origin: 'local' },
      ],
    }),
};
