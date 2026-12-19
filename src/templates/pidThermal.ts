import type { TemplateDefinition } from '../types';
import { buildProject } from './factory';

/**
 * 恒温箱 PID 调温（v2 演示场景）。
 *
 * 被控对象：箱内一阶热模型（见 engine/plantModels.ts），QW0 为加热功率百分比，
 * 模型把温度写回 IW0 作为「模拟量输入」，PID0 以 IW0 为 PV、MW1 为 SP（60℃）。
 * X2=1 自动、X2=0 手动（输出 MW2=20），用于演示手动/自动无扰切换与输出限幅。
 */
export const pidThermal: TemplateDefinition = {
  id: 'pid-thermal',
  name: '恒温箱 PID 调温',
  description: 'PID0 以 IW0（箱温）为反馈、MW1=60℃ 为设定值，输出 QW0 控制加热功率；X2 切换自动/手动，MW2 为手动输出，限幅 0~100。',
  category: '过程控制',
  highlights: ['PID 功能块', '条件积分抗饱和', '手动/自动无扰切换', '一阶热模型闭环'],
  build: () =>
    buildProject({
      id: 'pid-thermal',
      templateId: 'pid-thermal',
      name: '恒温箱 PID 调温',
      description:
        '箱内温度由加热功率驱动（轻量一阶模型，仅用于演示）。PID0 采样 200ms，Kp=1.6 / Ki=0.25 / Kd=2.0，输出限幅 0~100；X2=1 自动、X2=0 手动输出 20%，可观察无扰切换与抗积分饱和。',
      tags: ['PID', '恒温箱', '模拟量', '过程控制'],
      rungs: [
        {
          comment: 'PID 调温：PV=IW0 箱温，SP=MW1 设定值，MV=QW0 加热功率；X2 为自动/手动切换位',
          elements: [
            {
              kind: 'PID',
              address: 'PID0',
              pid: {
                kp: 1.6,
                ki: 0.25,
                kd: 2,
                sampleMs: 200,
                outMin: 0,
                outMax: 100,
                pv: 'IW0',
                sp: 'MW1',
                mv: 'QW0',
                autoInput: 'X2',
                manual: 'MW2',
              },
              comment: '恒温箱主回路',
            },
          ],
        },
        {
          comment: '加热器：MV 大于 0 时接触器吸合',
          elements: [
            { kind: 'CMP', address: '', compare: { op: '>', left: 'QW0', right: '0' } },
            { kind: 'COIL', address: 'Y0' },
          ],
        },
        {
          comment: '到温指示：箱温达到设定值',
          elements: [
            { kind: 'CMP', address: '', compare: { op: '>=', left: 'IW0', right: 'MW1' } },
            { kind: 'COIL', address: 'Y1' },
          ],
        },
        {
          comment: '手动模式指示：X2=0 时点亮',
          elements: [
            { kind: 'NC', address: 'X2' },
            { kind: 'COIL', address: 'Y2' },
          ],
        },
      ],
      variables: [
        {
          address: 'X2',
          name: '自动 / 手动切换（1=自动）',
          initial: false,
          remoteState: 'writable',
          comment: '置 1 进入自动 PID；置 0 输出固定为手动值 20%',
        },
        { address: 'Y0', name: '加热器接触器', initial: false, monitored: true, remoteState: 'readonly' },
        { address: 'Y1', name: '到温指示灯', initial: false, monitored: true, remoteState: 'readonly' },
        { address: 'Y2', name: '手动模式指示', initial: false, monitored: true, remoteState: 'readonly' },
        {
          address: 'IW0',
          name: '箱内温度 PV',
          type: 'INT',
          initial: 25,
          monitored: true,
          remoteState: 'readonly',
          comment: '由恒温箱模型每个扫描写回',
        },
        {
          address: 'QW0',
          name: 'PID 输出 MV（加热功率 %）',
          type: 'INT',
          initial: 0,
          monitored: true,
          remoteState: 'readonly',
        },
        {
          address: 'MW1',
          name: '温度设定值 SP',
          type: 'DINT',
          initial: 60,
          monitored: true,
          remoteState: 'writable',
          comment: '默认 60℃',
        },
        {
          address: 'MW2',
          name: '手动输出值',
          type: 'DINT',
          initial: 20,
          monitored: true,
          remoteState: 'writable',
          comment: '手动模式下 MV 固定为改值（当前实现用常数 20，可改为 MW2）',
        },
        {
          address: 'PID0',
          name: '恒温箱 PID 实例',
          type: 'PID',
          initial: 0,
          monitored: true,
        },
      ],
    }),
};
