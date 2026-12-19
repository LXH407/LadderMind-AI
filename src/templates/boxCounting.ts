import type { TemplateDefinition } from '../types';
import { buildProject } from './factory';

/**
 * 装箱计数与满箱报警（10 件一箱）。
 *
 * 演示 v1 工业指令：CTU 计数器、比较触点、ADD 运算块、字变量 MW0。
 * 运行要点：I0.0 点动 10 次 → C0.CV 达到 10 / C0.Q 置位 → Q0.0 满箱报警 1.5s →
 * 定时器 T0 到点后自复位计数器（C0.CV 归零）并把 10 件累计进 MW0。
 */
export const boxCounting: TemplateDefinition = {
  id: 'box-counting',
  name: '装箱计数与满箱报警',
  description:
    'I0.0 每来一个脉冲计数一次，CTU C0 预设 10；满 10 件时 Q0.0 报警并保持 1.5s，随后自复位计数器归零，MW0 累计总件数；累计满 20 件时 Q0.1 亮（比较触点）。',
  category: '计数与数据处理',
  highlights: ['CTU 计数器', 'C0.Q / C0.CV 触点', '比较触点 MW0 >= 20', 'ADD 运算块', '字变量 MW0 计数'],
  build: () =>
    buildProject({
      id: 'box-counting',
      templateId: 'box-counting',
      name: '装箱计数与满箱报警',
      description:
        '传送带每通过一件产品（I0.0 一个脉冲）计数器加一；一箱 10 件装满后报警灯 Q0.0 亮 1.5 秒，然后计数器自复位、总产量 MW0 累加 10 件。累计满 20 件点亮 Q0.1。',
      tags: ['计数器', 'CTU', '比较触点', '运算块', '字变量'],
      rungs: [
        {
          comment: '计数：I0.0 每个上升沿 C0.CV + 1，预设 10，复位来自 M0.1',
          elements: [
            { kind: 'NO', address: 'X0', comment: '产品到位光电 / 点动脉冲' },
            {
              kind: 'CTU',
              address: 'C0',
              counter: { preset: 10, reset: 'M0.1' },
              comment: '装箱计数器：满 10 件完成位置位',
            },
          ],
        },
        {
          comment: '满箱锁存：C0.Q 由 0 变 1 时置位 M0.0（只锁存一次）',
          elements: [
            { kind: 'NO', address: 'C0.Q', comment: '计数器完成位' },
            { kind: 'NC', address: 'M0.0', comment: '未锁存' },
            { kind: 'SET', address: 'M0.0', comment: '满箱标志' },
          ],
        },
        {
          comment: '满箱脉冲：C0.Q 上升沿产生一个单扫描脉冲 M0.2（M0.3 记录上一扫描电平）',
          elements: [
            { kind: 'NO', address: 'C0.Q' },
            { kind: 'NC', address: 'M0.3', comment: '上一扫描完成位为 0' },
            { kind: 'SET', address: 'M0.2', comment: '产量累计脉冲' },
          ],
        },
        {
          comment: '记忆 C0.Q 电平，用于下一扫描的上升沿判断',
          elements: [
            { kind: 'NO', address: 'C0.Q' },
            { kind: 'COIL', address: 'M0.3' },
          ],
        },
        {
          comment: '满箱报警灯 Q0.0：满箱标志有效且报警时间未到',
          elements: [
            { kind: 'NO', address: 'M0.0' },
            { kind: 'NC', address: 'T0' },
            { kind: 'COIL', address: 'Y0', comment: '满箱报警灯 Q0.0' },
          ],
        },
        {
          comment: '报警保持 1.5s（TON 直接由满箱标志驱动，避免灯灭后定时器被折断）',
          elements: [
            { kind: 'NO', address: 'M0.0' },
            { kind: 'TON', address: 'T0', presetMs: 1500, comment: '报警保持时间' },
          ],
        },
        {
          comment: '报警到点：清满箱锁存',
          elements: [
            { kind: 'NO', address: 'T0' },
            { kind: 'RESET', address: 'M0.0' },
          ],
        },
        {
          comment: '报警到点：产生计数器复位脉冲 M0.1',
          elements: [
            { kind: 'NO', address: 'T0' },
            { kind: 'SET', address: 'M0.1', comment: 'CTU 的 RESET' },
          ],
        },
        {
          comment: '复位脉冲自复位：等计数器归零（C0.Q=0）后再清 M0.1，保证 CTU 能读到复位',
          elements: [
            { kind: 'NC', address: 'C0.Q', comment: '计数器已归零' },
            { kind: 'NO', address: 'M0.1' },
            { kind: 'RESET', address: 'M0.1' },
          ],
        },
        {
          comment: '产量累计：满箱脉冲时 MW0 := MW0 + 10（ADD 运算块）',
          elements: [
            { kind: 'NO', address: 'M0.2' },
            {
              kind: 'MATH',
              address: '',
              math: { op: 'ADD', dst: 'MW0', a: 'MW0', b: '10' },
              comment: '总产量字变量 MW0 累加 10 件',
            },
          ],
        },
        {
          comment: '产量脉冲自复位',
          elements: [
            { kind: 'NO', address: 'M0.2' },
            { kind: 'RESET', address: 'M0.2' },
          ],
        },
        {
          comment: '累计满 20 件：比较触点 MW0 >= 20 点亮 Q0.1',
          elements: [
            {
              kind: 'CMP',
              address: '',
              compare: { op: '>=', left: 'MW0', right: '20' },
              comment: '字变量比较',
            },
            { kind: 'COIL', address: 'Y1', comment: '累计满 20 件指示' },
          ],
        },
      ],
      variables: [
        { address: 'X0', name: '计数脉冲 I0.0', type: 'BOOL', initial: false, remoteState: 'writable' },
        { address: 'Y0', name: '满箱报警灯 Q0.0', type: 'BOOL', initial: false, monitored: true },
        { address: 'Y1', name: '累计满 20 件 Q0.1', type: 'BOOL', initial: false, monitored: true },
        { address: 'M0.0', name: '满箱锁存 M0.0', type: 'BOOL', initial: false },
        { address: 'M0.1', name: '计数器复位脉冲 M0.1', type: 'BOOL', initial: false },
        { address: 'M0.2', name: '产量累计脉冲 M0.2', type: 'BOOL', initial: false },
        { address: 'M0.3', name: 'C0.Q 上升沿记忆 M0.3', type: 'BOOL', initial: false },
        { address: 'T0', name: '报警保持 T0', type: 'TIMER', initial: 0, presetMs: 1500, monitored: true },
        { address: 'C0', name: '装箱计数器 C0', type: 'COUNTER', initial: 0, monitored: true, comment: 'CV 当前值 / Q 完成位' },
        { address: 'C0.Q', name: 'C0 完成位（满箱）', type: 'BOOL', initial: false, monitored: true },
        {
          address: 'MW0',
          name: '累计总件数 MW0',
          type: 'DINT',
          initial: 0,
          monitored: true,
          comment: '满箱时由 ADD 运算块累加 10',
        },
      ],
    }),
};

export default boxCounting;
