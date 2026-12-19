/**
 * 示例场景：传送带控制（ST / LD 等价双版本）。
 *
 * 逻辑（同一套，仅实现语言不同）：
 *   start 启动并自锁；stop 持续 2s 后停机；jam 故障锁存；reset 复位故障锁存。
 *   stopTimer 是 FB 内部 TON 实例：IN = stop AND motor（用上一扫描的 motor），PT = 2s。
 *   motor = (start OR motor) AND NOT stopTimer.Q AND NOT jamLatch
 *   jamLamp = jamLatch；runLamp = motor
 *
 * 关键点：LD 版把 stopTimer.Q 绑定到局部 BOOL `stopDone` 再取常闭触点；
 * ST 版直接读 `stopTimer.Q`。两者的扫描顺序与上一扫描值完全一致，因此对拍输出必须逐扫描相同。
 */
import type { LadderProject, LocalVariable, Pou, Rung } from '../types';
import { buildProject } from './factory';
import { withPous } from '../project/pous';

const ST_TEMPLATE_ID = 'fb-conveyor-st';
const LD_TEMPLATE_ID = 'fb-conveyor-ld';

function local(id: string, name: string, section: LocalVariable['section'], type: string, comment?: string): LocalVariable {
  return { id, name, section, type, comment };
}

/** 两个 FB 共用的接口（引脚 / 输出一致，才能逐扫描对拍） */
function conveyorVariables(prefix: string): LocalVariable[] {
  return [
    local(`${prefix}-in-start`, 'start', 'VAR_INPUT', 'BOOL', '启动按钮（自锁）'),
    local(`${prefix}-in-stop`, 'stop', 'VAR_INPUT', 'BOOL', '停止按钮（持续 2s 后停机）'),
    local(`${prefix}-in-jam`, 'jam', 'VAR_INPUT', 'BOOL', '故障信号（锁存）'),
    local(`${prefix}-in-reset`, 'reset', 'VAR_INPUT', 'BOOL', '故障复位'),
    local(`${prefix}-out-motor`, 'motor', 'VAR_OUTPUT', 'BOOL', '电机输出'),
    local(`${prefix}-out-jam`, 'jamLamp', 'VAR_OUTPUT', 'BOOL', '故障灯'),
    local(`${prefix}-out-run`, 'runLamp', 'VAR_OUTPUT', 'BOOL', '运行灯'),
    local(`${prefix}-var-latch`, 'jamLatch', 'VAR', 'BOOL', '故障锁存'),
    local(`${prefix}-var-timer`, 'stopTimer', 'VAR', 'TON', '停止延时 2s（FB 内实例）'),
    local(`${prefix}-var-done`, 'stopDone', 'VAR', 'BOOL', 'stopTimer.Q 的局部快照（LD 版使用；ST 版直接读引脚）'),
  ];
}

/** ST 体：定时器调用 + IF 锁存 + 布尔自锁 */
export const CONVEYOR_ST_CODE = `(* FB_Conveyor：定时器 + 故障锁存；全部语句只使用现有 IR 指令 *)
stopTimer(IN := stop AND motor, PT := T#2s);

IF jam THEN
  jamLatch := TRUE;
END_IF;

IF reset THEN
  jamLatch := FALSE;
END_IF;

motor := (start OR motor) AND NOT stopTimer.Q AND NOT jamLatch;
jamLamp := jamLatch;
runLamp := motor;
`;

/** LD 体：与 ST 完全相同的扫描顺序 */
function conveyorLdRungs(prefix: string): Rung[] {
  return [
    {
      id: `${prefix}-r1`,
      order: 1,
      comment: 'stop AND motor 持续 2s：CALL stopTimer : TON（Q → stopDone）',
      elements: [
        {
          id: `${prefix}-r1-e1`,
          kind: 'NO',
          address: 'stop',
        },
        {
          id: `${prefix}-r1-e2`,
          kind: 'NO',
          address: 'motor',
        },
        {
          id: `${prefix}-r1-e3`,
          kind: 'CALL',
          address: '',
          call: {
            instance: 'stopTimer',
            fbType: 'TON',
            inputs: { IN: '', PT: '2000' },
            outputs: { Q: 'stopDone', ET: '' },
          },
          comment: 'IN 为空时取本梯级母线（stop AND motor），与 ST 的 stopTimer(IN := stop AND motor) 等价',
        },
      ],
    },
    {
      id: `${prefix}-r2`,
      order: 2,
      comment: 'jam → SET jamLatch',
      elements: [
        { id: `${prefix}-r2-e1`, kind: 'NO', address: 'jam' },
        { id: `${prefix}-r2-e2`, kind: 'SET', address: 'jamLatch' },
      ],
    },
    {
      id: `${prefix}-r3`,
      order: 3,
      comment: 'reset → RESET jamLatch（顺序在 jam 之后，与 ST 的 IF 顺序一致）',
      elements: [
        { id: `${prefix}-r3-e1`, kind: 'NO', address: 'reset' },
        { id: `${prefix}-r3-e2`, kind: 'RESET', address: 'jamLatch' },
      ],
    },
    {
      id: `${prefix}-r4`,
      order: 4,
      comment: 'motor = (start OR motor) AND NOT stopDone AND NOT jamLatch',
      elements: [
        { id: `${prefix}-r4-e1`, kind: 'NO', address: 'start', parallelGroup: `${prefix}-pg-run`, parallelBranch: 0 },
        { id: `${prefix}-r4-e2`, kind: 'NO', address: 'motor', parallelGroup: `${prefix}-pg-run`, parallelBranch: 1 },
        { id: `${prefix}-r4-e3`, kind: 'NC', address: 'stopDone' },
        { id: `${prefix}-r4-e4`, kind: 'NC', address: 'jamLatch' },
        { id: `${prefix}-r4-e5`, kind: 'COIL', address: 'motor' },
      ],
    },
    {
      id: `${prefix}-r5`,
      order: 5,
      comment: 'jamLamp = jamLatch',
      elements: [
        { id: `${prefix}-r5-e1`, kind: 'NO', address: 'jamLatch' },
        { id: `${prefix}-r5-e2`, kind: 'COIL', address: 'jamLamp' },
      ],
    },
    {
      id: `${prefix}-r6`,
      order: 6,
      comment: 'runLamp = motor',
      elements: [
        { id: `${prefix}-r6-e1`, kind: 'NO', address: 'motor' },
        { id: `${prefix}-r6-e2`, kind: 'COIL', address: 'runLamp' },
      ],
    },
  ];
}

const CONVEYOR_VARIABLES = [
  { address: 'X0', name: '启动 start', remoteState: 'writable' as const },
  { address: 'X1', name: '停止 stop', remoteState: 'writable' as const },
  { address: 'X2', name: '故障 jam', remoteState: 'writable' as const },
  { address: 'X3', name: '复位 reset', remoteState: 'writable' as const },
  { address: 'Y0', name: '电机 motor', monitored: true },
  { address: 'Y1', name: '故障灯 jamLamp', monitored: true },
  { address: 'Y2', name: '运行灯 runLamp', monitored: true },
];

function buildConveyorProject(bodyKind: 'st' | 'ld', templateId: string, fbName: string): LadderProject {
  const variables = conveyorVariables(templateId);
  const fb: Pou = {
    id: `pou:${fbName}`,
    name: fbName,
    kind: 'FUNCTION_BLOCK',
    variables,
    rungs: bodyKind === 'ld' ? conveyorLdRungs(templateId) : [],
    bodyKind,
    stCode: bodyKind === 'st' ? CONVEYOR_ST_CODE : undefined,
    comment: bodyKind === 'st' ? 'ST 体：定时器调用 + IF 锁存 + 布尔自锁' : 'LD 体：与 ST 版逐扫描等价',
  };

  const base = buildProject({
    id: templateId,
    name: bodyKind === 'st' ? 'ST 传送带：定时器 + 状态锁存' : 'LD 传送带：ST 等价对照',
    description:
      bodyKind === 'st'
        ? 'FB_Conveyor 用 ST 实现（TON 调用、IF 锁存、布尔自锁），MAIN 用梯形图调用它。可在编辑器中切到 ST 视图直接改。'
        : '与 ST 模板同一逻辑的梯形图实现，用于逐扫描对拍：两版输出必须完全一致。',
    templateId,
    tags: bodyKind === 'st' ? ['ST', '功能块', '定时器', '结构化文本'] : ['梯形图', '功能块', '定时器', '等价对照'],
    rungs: [
      {
        comment: 'MAIN 调用 conveyor : FB_Conveyor（X0 启动 / X1 停止 / X2 故障 / X3 复位 → Y0 / Y1 / Y2）',
        elements: [
          {
            kind: 'CALL',
            address: '',
            call: {
              instance: 'conveyor',
              fbType: fbName,
              inputs: { start: 'X0', stop: 'X1', jam: 'X2', reset: 'X3' },
              outputs: { motor: 'Y0', jamLamp: 'Y1', runLamp: 'Y2' },
            },
            comment: '实例路径 MAIN.conveyor',
          },
        ],
      },
    ],
    variables: CONVEYOR_VARIABLES,
  });

  const main: Pou = {
    id: base.pous?.[0]?.id ?? 'pou:MAIN',
    name: 'MAIN',
    kind: 'PROGRAM',
    variables: [local(`${templateId}-main-conveyor`, 'conveyor', 'VAR', fbName, '传送带 FB 实例')],
    rungs: base.rungs,
    bodyKind: 'ld',
    comment: '主程序：梯形图调用 ST / LD 功能块',
  };

  return withPous(base, [main, fb]);
}

export function buildFbConveyorStProject(): LadderProject {
  return buildConveyorProject('st', ST_TEMPLATE_ID, 'FB_Conveyor');
}

export function buildFbConveyorLdProject(): LadderProject {
  return buildConveyorProject('ld', LD_TEMPLATE_ID, 'FB_Conveyor_LD');
}

export const fbConveyorSt = {
  id: ST_TEMPLATE_ID,
  name: 'ST 传送带：定时器 + 状态锁存',
  category: 'ST',
  description:
    'FB_Conveyor 用结构化文本实现：TON 调用、IF 故障锁存、布尔自锁；MAIN 用梯形图调用。与「LD 传送带」逐扫描对拍一致。',
  highlights: [
    'POU 体语言可切换：同一条目里 MAIN 是梯形图，FB_Conveyor 是 ST',
    'ST 子集：FB 实例调用 + 命名引脚、IF、布尔/比较表达式、T#2s 时间字面量',
    '停止延时 2s、故障锁存 / 复位，均为可实跑逻辑',
    '与 fb-conveyor-ld 使用同样接口，可对拍输出',
  ],
  build: buildFbConveyorStProject,
};

export const fbConveyorLd = {
  id: LD_TEMPLATE_ID,
  name: 'LD 传送带：ST 等价对照',
  category: '对照',
  description: '与 ST 传送带同一逻辑的梯形图实现，用于验证两种语言逐扫描输出一致。',
  highlights: [
    '与 FB_Conveyor（ST）同一套接口与扫描顺序',
    'TON 的 Q 绑定到局部 stopDone，再用常闭触点，对应 ST 的 stopTimer.Q',
    '可运行 scripts/st-equivalence.mjs 对拍两版输出',
  ],
  build: buildFbConveyorLdProject,
};
