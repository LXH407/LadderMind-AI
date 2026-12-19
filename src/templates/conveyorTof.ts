import type { TemplateDefinition } from '../types';
import { buildProject } from './factory';

/**
 * 皮带延时停止 + 分拣脉冲（v2 定时器用例）。
 *
 * - T0（TOF，3s）：运行标志断开后，传送带继续运行 3s 再停止（断电延时）；
 * - T1（TP，0.5s）：物料检测上升沿给分拣气缸一个固定宽度单脉冲。
 */
export const conveyorTof: TemplateDefinition = {
  id: 'conveyor-tof',
  name: '皮带延时停止（TOF/TP）',
  description: 'I0.0 启动自锁；停止后 T0（TOF）让皮带再运行 3s；I0.2 物料检测经 T1（TP）输出 0.5s 分拣脉冲。',
  category: '产线物流',
  highlights: ['TOF 断电延时', 'TP 单脉冲', '启动自锁', '故障锁存'],
  build: () =>
    buildProject({
      id: 'conveyor-tof',
      templateId: 'conveyor-tof',
      name: '皮带延时停止（TOF/TP）',
      description:
        '按下停止后皮带不立即停机，而由 TOF 继续运行 3s，把物料送出；物料检测上升沿由 TP 产生 0.5s 分拣气缸脉冲，避免长按导致气缸持续动作。',
      tags: ['传送带', 'TOF', 'TP', '延时', '单脉冲'],
      rungs: [
        {
          comment: '启动自锁：启动按钮置位运行标志，急停禁止启动',
          elements: [
            { kind: 'NO', address: 'X0' },
            { kind: 'NC', address: 'X3' },
            { kind: 'SET', address: 'M0' },
          ],
        },
        {
          comment: 'TOF 断电延时：运行标志断开后 T0 继续保持 3s',
          elements: [
            { kind: 'NO', address: 'M0' },
            { kind: 'TOF', address: 'T0', presetMs: 3000 },
          ],
        },
        {
          comment: '皮带电机：TOF 输出期间保持运行',
          elements: [
            { kind: 'NO', address: 'T0' },
            { kind: 'COIL', address: 'Y0' },
          ],
        },
        {
          comment: 'TP 单脉冲：物料检测上升沿给分拣气缸 0.5s 脉冲',
          elements: [
            { kind: 'NO', address: 'X2' },
            { kind: 'TP', address: 'T1', presetMs: 500 },
          ],
        },
        {
          comment: '分拣气缸输出',
          elements: [
            { kind: 'NO', address: 'T1' },
            { kind: 'COIL', address: 'Y1' },
          ],
        },
        {
          comment: '运行指示灯',
          elements: [
            { kind: 'NO', address: 'T0' },
            { kind: 'COIL', address: 'Y4' },
          ],
        },
        {
          comment: '过载 / 急停锁存',
          elements: [
            { kind: 'NO', address: 'X3' },
            { kind: 'SET', address: 'M1' },
          ],
        },
        {
          comment: '故障报警灯',
          elements: [
            { kind: 'NO', address: 'M1' },
            { kind: 'COIL', address: 'Y3' },
          ],
        },
        {
          comment: '人工复位故障',
          elements: [
            { kind: 'NO', address: 'X4' },
            { kind: 'RESET', address: 'M1' },
          ],
        },
        {
          comment: '停机：停止按钮复位运行标志（TOF 随后延时断开）',
          elements: [
            { kind: 'NO', address: 'X1' },
            { kind: 'RESET', address: 'M0' },
          ],
        },
      ],
      variables: [
        { address: 'X0', name: '启动按钮', initial: false, remoteState: 'writable' },
        { address: 'X1', name: '停止按钮', initial: false, remoteState: 'writable', comment: '按下后 TOF 延时 3s 停机' },
        { address: 'X2', name: '物料检测传感器', initial: false, remoteState: 'writable' },
        { address: 'X3', name: '过载 / 急停', initial: false, remoteState: 'writable' },
        { address: 'X4', name: '故障复位按钮', initial: false, remoteState: 'writable' },
        { address: 'Y0', name: '皮带电机 M1', initial: false, monitored: true, remoteState: 'readonly' },
        { address: 'Y1', name: '分拣气缸', initial: false, monitored: true, remoteState: 'readonly' },
        { address: 'Y3', name: '故障报警灯', initial: false, monitored: true, remoteState: 'readonly' },
        { address: 'Y4', name: '运行指示灯', initial: false, monitored: true, remoteState: 'readonly' },
        {
          address: 'T0',
          name: 'TOF 停机延时',
          type: 'TIMER',
          initial: 0,
          presetMs: 3000,
          monitored: true,
        },
        {
          address: 'T1',
          name: 'TP 分拣脉冲',
          type: 'TIMER',
          initial: 0,
          presetMs: 500,
          monitored: true,
        },
        { address: 'M0', name: '运行标志', initial: false, origin: 'local' },
        { address: 'M1', name: '故障锁存', initial: false, origin: 'local' },
      ],
    }),
};
