import type { TemplateDefinition } from '../types';
import { buildProject } from './factory';

/** 传送带延时停止（11 梯级：启停、延时、检测、故障锁存与复位） */
export const conveyorDelayStop: TemplateDefinition = {
  id: 'conveyor-delay-stop',
  name: '传送带延时停止',
  description: 'I0.0 启动锁存，I0.1 停止后 T0 延时 5s 停电机，I0.2 物料检测，I0.3 故障锁存 / I0.4 复位。',
  category: '产线物流',
  highlights: ['启动 SET 锁存', '停止延时 TON', '物料到位检测', '故障锁存与复位'],
  build: () =>
    buildProject({
      id: 'conveyor-delay-stop',
      templateId: 'conveyor-delay-stop',
      name: '传送带延时停止',
      description:
        '传送带启动后自锁运行；按下停止后不立即断电，而是由 T0 延时 5s 再停止，避免物料滞留；同时包含物料检测、过载故障锁存与人工复位。',
      tags: ['传送带', '延时', 'TON', '故障复位'],
      rungs: [
        {
          comment: '启动锁存运行标志：启动按钮置位，故障时禁止启动',
          elements: [
            { kind: 'NO', address: 'X0' },
            { kind: 'NC', address: 'X3' },
            { kind: 'SET', address: 'M0' },
          ],
        },
        {
          comment: '停止延时：停止按钮按下后 T0 计时 5s',
          elements: [
            { kind: 'NO', address: 'X1' },
            { kind: 'TON', address: 'T0', presetMs: 5000 },
          ],
        },
        {
          comment: '停止中指示：等待延时结束',
          elements: [
            { kind: 'NO', address: 'X1' },
            { kind: 'COIL', address: 'Y2' },
          ],
        },
        {
          comment: '延时到达复位运行标志',
          elements: [
            { kind: 'NO', address: 'T0' },
            { kind: 'RESET', address: 'M0' },
          ],
        },
        {
          comment: '传送带电机：由运行标志驱动',
          elements: [
            { kind: 'NO', address: 'M0' },
            { kind: 'COIL', address: 'Y0' },
          ],
        },
        {
          comment: '运行指示灯',
          elements: [
            { kind: 'NO', address: 'M0' },
            { kind: 'COIL', address: 'Y4' },
          ],
        },
        {
          comment: '物料到位检测指示',
          elements: [
            { kind: 'NO', address: 'X2' },
            { kind: 'COIL', address: 'Y1' },
          ],
        },
        {
          comment: '过载故障锁存：故障信号闭合时置位',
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
          comment: '故障时立即复位运行标志，电机停机',
          elements: [
            { kind: 'NO', address: 'X3' },
            { kind: 'RESET', address: 'M0' },
          ],
        },
      ],
      variables: [
        { address: 'X0', name: '启动按钮', initial: false, remoteState: 'writable' },
        { address: 'X1', name: '停止按钮', initial: false, remoteState: 'writable', comment: '按下后进入 5s 延时停止' },
        {
          address: 'X2',
          name: '物料到位传感器',
          initial: false,
          remoteState: 'writable',
          comment: '物料经过时置 1',
        },
        {
          address: 'X3',
          name: '过载 / 急停（常开触发）',
          initial: false,
          remoteState: 'writable',
          comment: '闭合即故障锁存并停机',
        },
        {
          address: 'X4',
          name: '故障复位按钮',
          initial: false,
          remoteState: 'writable',
        },
        { address: 'Y0', name: '传送带电机 M1', initial: false, monitored: true, remoteState: 'writable' },
        { address: 'Y1', name: '物料检测指示', initial: false, monitored: true, remoteState: 'readonly' },
        { address: 'Y2', name: '延时停止中指示', initial: false, monitored: true, remoteState: 'readonly' },
        { address: 'Y3', name: '故障报警灯', initial: false, monitored: true, remoteState: 'readonly' },
        { address: 'Y4', name: '运行指示灯', initial: false, monitored: true, remoteState: 'readonly' },
        {
          address: 'T0',
          name: '停止延时定时器',
          type: 'TIMER',
          initial: 0,
          presetMs: 5000,
          monitored: true,
        },
        {
          address: 'M0',
          name: '运行标志',
          initial: false,
          origin: 'local',
          comment: 'SET / RESET 锁存，供 Q0.0 与指示灯复用',
        },
        { address: 'M1', name: '故障锁存标志', initial: false, origin: 'local' },
      ],
    }),
};
