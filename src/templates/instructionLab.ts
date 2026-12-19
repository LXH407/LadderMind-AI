import type { TemplateDefinition } from '../types';
import { buildProject } from './factory';

/**
 * 指令实验台（v2）：TONR 保持型定时器 + MOD / NEG / ABS / CONV / SHL / ROL 可见用例。
 *
 * 打开 I0.0 后：
 * - MW0 = MW1 MOD 10 = 7（MW1=27）
 * - MW2 = -MW1 = -27
 * - MW3 = ABS(MW2) = 27
 * - MW4 = CONV(MW1) = 27.0（MW4 声明为 REAL）
 * - MW5 = MW1 << 2 = 108
 * - MW6 = ROL(MW1, 1) = 54
 * 同时 TONR T0 累计 I0.0 的接通时间，断开保持，I0.1 复位。
 */
export const instructionLab: TemplateDefinition = {
  id: 'instruction-lab',
  name: '指令实验台（v2 运算 / TONR）',
  description: 'I0.0 使能后演示 MOD / NEG / ABS / CONV / SHL / ROL；TONR 累计接通时间，I0.1 复位清零。',
  category: '指令实验',
  highlights: ['TONR 保持定时', 'MOD / NEG / ABS', 'CONV 类型转换', '字级移位'],
  build: () =>
    buildProject({
      id: 'instruction-lab',
      templateId: 'instruction-lab',
      name: '指令实验台（v2 运算 / TONR）',
      description:
        'MW1=27 作为输入样本：MW0=MW1 MOD 10，MW2=-MW1，MW3=|MW2|，MW4=CONV(MW1)（REAL），MW5=SHL(MW1,2)，MW6=ROL(MW1,1)。TONR T0 预设 2s，I0.0 接通累计、断开保持、I0.1 复位。',
      tags: ['TONR', 'MOD', 'NEG', 'ABS', 'CONV', 'SHL', 'ROL'],
      rungs: [
        {
          comment: 'TONR 保持型定时器：I0.0 累计，I0.1 复位',
          elements: [
            { kind: 'NO', address: 'X0' },
            { kind: 'TONR', address: 'T0', presetMs: 2000, resetInput: 'X1' },
          ],
        },
        {
          comment: '累计到 2s 输出',
          elements: [
            { kind: 'NO', address: 'T0' },
            { kind: 'COIL', address: 'Y0' },
          ],
        },
        {
          comment: 'MOD：MW0 := MW1 MOD 10',
          elements: [
            { kind: 'NO', address: 'X0' },
            { kind: 'MATH', address: '', math: { op: 'MOD', dst: 'MW0', a: 'MW1', b: '10' } },
          ],
        },
        {
          comment: 'NEG：MW2 := -MW1',
          elements: [
            { kind: 'NO', address: 'X0' },
            { kind: 'MATH', address: '', math: { op: 'NEG', dst: 'MW2', a: 'MW1', b: '0' } },
          ],
        },
        {
          comment: 'ABS：MW3 := ABS(MW2)',
          elements: [
            { kind: 'NO', address: 'X0' },
            { kind: 'MATH', address: '', math: { op: 'ABS', dst: 'MW3', a: 'MW2', b: '0' } },
          ],
        },
        {
          comment: 'CONV：MW4 := CONV(MW1)，MW4 为 REAL',
          elements: [
            { kind: 'NO', address: 'X0' },
            { kind: 'MATH', address: '', math: { op: 'CONV', dst: 'MW4', a: 'MW1', b: '0' } },
          ],
        },
        {
          comment: 'SHL：MW5 := SHL(MW1, 2)',
          elements: [
            { kind: 'NO', address: 'X0' },
            { kind: 'MATH', address: '', math: { op: 'SHL', dst: 'MW5', a: 'MW1', b: '2' } },
          ],
        },
        {
          comment: 'ROL：MW6 := ROL(MW1, 1)',
          elements: [
            { kind: 'NO', address: 'X0' },
            { kind: 'MATH', address: '', math: { op: 'ROL', dst: 'MW6', a: 'MW1', b: '1' } },
          ],
        },
      ],
      variables: [
        { address: 'X0', name: '使能 / 累计输入', initial: false, remoteState: 'writable' },
        { address: 'X1', name: 'TONR 复位', initial: false, remoteState: 'writable' },
        { address: 'Y0', name: 'TONR 完成指示', initial: false, monitored: true, remoteState: 'readonly' },
        { address: 'T0', name: 'TONR 保持定时器', type: 'TIMER', initial: 0, presetMs: 2000, monitored: true },
        { address: 'MW0', name: 'MOD 结果', type: 'DINT', initial: 0, monitored: true },
        { address: 'MW1', name: '样本值', type: 'DINT', initial: 27, monitored: true, remoteState: 'writable' },
        { address: 'MW2', name: 'NEG 结果', type: 'DINT', initial: 0, monitored: true },
        { address: 'MW3', name: 'ABS 结果', type: 'DINT', initial: 0, monitored: true },
        { address: 'MW4', name: 'CONV 结果（REAL）', type: 'REAL', initial: 0, monitored: true },
        { address: 'MW5', name: 'SHL 结果', type: 'DINT', initial: 0, monitored: true },
        { address: 'MW6', name: 'ROL 结果', type: 'DINT', initial: 0, monitored: true },
      ],
    }),
};
