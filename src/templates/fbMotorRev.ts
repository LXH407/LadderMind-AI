/**
 * 示例场景：功能块多实例（FB_MotorRev）。
 *
 * 演示 v3 的核心能力，且刻意覆盖几条容易出错的语义：
 * - 自定义功能块 `FB_MotorRev`（VAR_INPUT / VAR_OUTPUT / VAR / VAR_TEMP 全用到）；
 * - MAIN 里 `motorA` / `motorB` **两个实例**调用同一个 FB，状态互不干扰；
 * - FB 内部再声明一个 TON 实例（`revDelay`），用 CALL 元件调用：
 *   定时器状态保存在**实例区**（MAIN.motorA.revDelay），不占 T 地址；
 * - `VAR_TEMP stepFlag` 每次调用重新清零（不跨扫描保持）。
 *
 * 过程：
 *   I0.0 启动正转 A → Q0.0；I0.1 反转 A（经 0.5s 延时）→ Q0.1；I0.2 停止 A
 *   I0.3 / I0.4 / I0.5 是 B 电机的同样三个按钮 → Q0.2 / Q0.3
 */
import type { LadderProject, LocalVariable, Pou, Rung } from '../types';
import { buildProject } from './factory';
import { withPous } from '../project/pous';

const TEMPLATE_ID = 'fb-motor-rev';

function local(id: string, name: string, section: LocalVariable['section'], type: string, initial?: boolean | number, comment?: string): LocalVariable {
  return { id, name, section, type, initial, comment };
}

/** FB_MotorRev 的局部变量表 */
const FB_VARIABLES: LocalVariable[] = [
  local('fb-rev-in-fwd', 'fwd', 'VAR_INPUT', 'BOOL', false, '正转按钮（调用方绑定）'),
  local('fb-rev-in-rev', 'rev', 'VAR_INPUT', 'BOOL', false, '反转按钮'),
  local('fb-rev-in-stop', 'stop', 'VAR_INPUT', 'BOOL', false, '停止按钮（常开，内部取反）'),
  local('fb-rev-out-fwd', 'fwdOut', 'VAR_OUTPUT', 'BOOL', false, '正转输出'),
  local('fb-rev-out-rev', 'revOut', 'VAR_OUTPUT', 'BOOL', false, '反转输出'),
  local('fb-rev-var-ready', 'revReady', 'VAR', 'BOOL', false, '反转延时到（静态）'),
  local('fb-rev-var-timer', 'revDelay', 'VAR', 'TON', undefined, '反转延时 0.5s（内建 FB 实例，也在实例区）'),
  local('fb-rev-temp-step', 'stepFlag', 'VAR_TEMP', 'BOOL', false, '每次调用清零的临时变量（演示用）'),
];

function fbRungs(): Rung[] {
  return [
    {
      id: `${TEMPLATE_ID}-fb-r1`,
      order: 1,
      comment: '反转延时：CALL revDelay : TON（IN=rev，PT=500ms，Q=revReady）',
      elements: [
        {
          id: `${TEMPLATE_ID}-fb-r1-e1`,
          kind: 'CALL',
          address: '',
          call: {
            instance: 'revDelay',
            fbType: 'TON',
            inputs: { IN: 'rev', PT: '500' },
            outputs: { Q: 'revReady', ET: '' },
          },
          comment: 'FB 内部定时器按实例存状态（MAIN.motorX.revDelay）',
        },
      ],
    },
    {
      id: `${TEMPLATE_ID}-fb-r2`,
      order: 2,
      comment: '反转自锁 + 正转互锁 + 停止',
      elements: [
        { id: `${TEMPLATE_ID}-fb-r2-e1`, kind: 'NO', address: 'revReady', parallelGroup: 'pg-rev', parallelBranch: 0 },
        { id: `${TEMPLATE_ID}-fb-r2-e2`, kind: 'NO', address: 'revOut', parallelGroup: 'pg-rev', parallelBranch: 1 },
        { id: `${TEMPLATE_ID}-fb-r2-e3`, kind: 'NC', address: 'stop' },
        { id: `${TEMPLATE_ID}-fb-r2-e4`, kind: 'NC', address: 'fwdOut' },
        { id: `${TEMPLATE_ID}-fb-r2-e5`, kind: 'NC', address: 'fwd' },
        { id: `${TEMPLATE_ID}-fb-r2-e6`, kind: 'COIL', address: 'revOut', group: 'forward-reverse' },
      ],
    },
    {
      id: `${TEMPLATE_ID}-fb-r3`,
      order: 3,
      comment: '正转自锁 + 反转互锁 + 停止',
      elements: [
        { id: `${TEMPLATE_ID}-fb-r3-e1`, kind: 'NO', address: 'fwd', parallelGroup: 'pg-fwd', parallelBranch: 0 },
        { id: `${TEMPLATE_ID}-fb-r3-e2`, kind: 'NO', address: 'fwdOut', parallelGroup: 'pg-fwd', parallelBranch: 1 },
        { id: `${TEMPLATE_ID}-fb-r3-e3`, kind: 'NC', address: 'stop' },
        { id: `${TEMPLATE_ID}-fb-r3-e4`, kind: 'NC', address: 'revOut' },
        { id: `${TEMPLATE_ID}-fb-r3-e5`, kind: 'NC', address: 'rev' },
        { id: `${TEMPLATE_ID}-fb-r3-e6`, kind: 'COIL', address: 'fwdOut', group: 'forward-reverse' },
      ],
    },
    {
      id: `${TEMPLATE_ID}-fb-r4`,
      order: 4,
      comment: 'VAR_TEMP 演示：每次调用重新初始化（不跨扫描保持）',
      elements: [
        { id: `${TEMPLATE_ID}-fb-r4-e1`, kind: 'NO', address: 'fwdOut' },
        { id: `${TEMPLATE_ID}-fb-r4-e2`, kind: 'COIL', address: 'stepFlag' },
      ],
    },
  ];
}

const FB_POU: Pou = {
  id: 'pou:FB_MotorRev',
  name: 'FB_MotorRev',
  kind: 'FUNCTION_BLOCK',
  variables: FB_VARIABLES,
  rungs: fbRungs(),
  comment: '电机正反转互锁（可多实例复用；内部含 TON 实例与 VAR_TEMP）',
};

/** 构建模板项目：MAIN 两个实例 + FB_MotorRev 定义 */
export function buildFbMotorRevProject(): LadderProject {
  const base = buildProject({
    id: TEMPLATE_ID,
    name: '功能块多实例：电机正反转',
    description:
      '把正反转互锁抽成 FB_MotorRev，在 MAIN 里实例化两台电机（motorA / motorB）。同一个 FB 的两个实例状态互不干扰；FB 内部的 TON 也按实例存状态。',
    templateId: TEMPLATE_ID,
    tags: ['功能块', '多实例', '互锁', '多 POU'],
    rungs: [
      {
        comment: '调用 motorA（正转 I0.0 / 反转 I0.1 / 停止 I0.2 → Q0.0 / Q0.1）',
        elements: [
          {
            kind: 'CALL',
            address: '',
            call: {
              instance: 'motorA',
              fbType: 'FB_MotorRev',
              inputs: { fwd: 'X0', rev: 'X1', stop: 'X2' },
              outputs: { fwdOut: 'Y0', revOut: 'Y1' },
            },
            comment: '实例路径 MAIN.motorA',
          },
        ],
      },
      {
        comment: '调用 motorB（正转 I0.3 / 反转 I0.4 / 停止 I0.5 → Q0.2 / Q0.3）',
        elements: [
          {
            kind: 'CALL',
            address: '',
            call: {
              instance: 'motorB',
              fbType: 'FB_MotorRev',
              inputs: { fwd: 'X3', rev: 'X4', stop: 'X5' },
              outputs: { fwdOut: 'Y2', revOut: 'Y3' },
            },
            comment: '实例路径 MAIN.motorB（与 motorA 完全独立）',
          },
        ],
      },
      {
        comment: '任一台电机运行 → 运行指示 Q0.4',
        elements: [
          { kind: 'NO', address: 'Y0', parallelGroup: 'pg-run', parallelBranch: 0 },
          { kind: 'NO', address: 'Y2', parallelGroup: 'pg-run', parallelBranch: 1 },
          { kind: 'COIL', address: 'Y4' },
        ],
      },
    ],
    variables: [
      { address: 'X0', name: 'A 正转按钮', remoteState: 'writable' },
      { address: 'X1', name: 'A 反转按钮', remoteState: 'writable' },
      { address: 'X2', name: 'A 停止按钮', remoteState: 'writable' },
      { address: 'X3', name: 'B 正转按钮', remoteState: 'writable' },
      { address: 'X4', name: 'B 反转按钮', remoteState: 'writable' },
      { address: 'X5', name: 'B 停止按钮', remoteState: 'writable' },
      { address: 'Y0', name: 'A 正转输出', monitored: true },
      { address: 'Y1', name: 'A 反转输出', monitored: true },
      { address: 'Y2', name: 'B 正转输出', monitored: true },
      { address: 'Y3', name: 'B 反转输出', monitored: true },
      { address: 'Y4', name: '运行指示', monitored: true },
    ],
  });

  const main: Pou = {
    id: base.pous?.[0]?.id ?? 'pou:MAIN',
    name: 'MAIN',
    kind: 'PROGRAM',
    variables: [
      local('main-var-a', 'motorA', 'VAR', 'FB_MotorRev', undefined, 'A 电机实例'),
      local('main-var-b', 'motorB', 'VAR', 'FB_MotorRev', undefined, 'B 电机实例'),
    ],
    rungs: base.rungs,
    comment: '主程序：两个 FB 实例 + 运行指示',
  };

  return withPous(base, [main, FB_POU]);
}

/** 模板定义（供注册表使用） */
export const fbMotorRev = {
  id: TEMPLATE_ID,
  name: '功能块多实例：电机正反转',
  category: '功能块',
  description:
    'FB_MotorRev 抽象正反转互锁，MAIN 里两处实例化；演示同一 FB 多实例状态隔离、FB 内部定时器按实例存状态、VAR_TEMP 每次清零。',
  highlights: [
    '自定义功能块 FB_MotorRev：VAR_INPUT / VAR_OUTPUT / VAR / VAR_TEMP 全用到',
    'MAIN 里 motorA / motorB 两个实例调用同一 FB，状态互不干扰（实例区按 MAIN.motorA 路径分配）',
    'FB 内部的 TON 实例（revDelay）状态也在实例区，不占 T0 / T1 地址',
    'VAR_TEMP stepFlag 每次调用清零，不跨扫描保持',
  ],
  build: buildFbMotorRevProject,
};
