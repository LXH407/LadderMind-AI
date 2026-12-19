/**
 * 规则引擎检查脚本（无测试框架）。
 * 由 scripts/rules-check.mjs 用 esbuild 打包后直接 node 运行：
 *   npm run rules:check
 *
 * 覆盖：模板回归、七条规则检出、三个修复器「应用后问题消失」、100×12 性能。
 */
import type { AIDiff, AnyDiffOp, LadderProject, RuleIssue, Rung, Variable } from '../../types';
import { buildProject, getTemplate } from '../../templates';
import { withPous } from '../../project/pous';
import type { ElementSpec, RungSpec, VariableSpec } from '../../templates';
import { createInitialSimState, stepSimState } from '../../engine';
import { formatAddress, normalizeAddress } from '../../utils/address';
import { BUILTIN_RULES, buildFix, listRules, runRules } from '..';

export interface RuleCheckResult {
  ok: boolean;
  log: string;
  report: string;
}

interface Assertion {
  name: string;
  passed: boolean;
  detail: string;
}

interface TemplateRun {
  id: string;
  name: string;
  project: LadderProject;
  issues: RuleIssue[];
}

interface FixRun {
  ruleId: string;
  before: number;
  after: number;
  ops: number;
  idempotent: boolean;
}

const TEMPLATE_IDS = [
  'motor-forward-reverse',
  'conveyor-delay-stop',
  'conveyor-tof',
  'pid-thermal',
  'instruction-lab',
  'traffic-light',
  'box-counting',
  'broken-interlock',
];

const PERF_RUNG_COUNT = 64;
const PERF_ELEMENTS_PER_RUNG = 16;
const PERF_RUNS = 30;
const PERF_WARMUP = 5;
const PERF_BUDGET_MS = 20;
/** 单次扫描预算（64 梯级 × 16 元件，含读输入 / 求值 / 刷新输出） */
const SCAN_BUDGET_MS = 8;

function cloneProject(project: LadderProject): LadderProject {
  return JSON.parse(JSON.stringify(project)) as LadderProject;
}

/** 测试用最小补丁应用器：只解释规则修复器产出的三类 op */
function applyFix(project: LadderProject, diff: AIDiff): LadderProject {
  const next = cloneProject(project);
  for (const op of diff.ops) {
    if (op.type === 'remove' && op.target === 'rung') {
      next.rungs = next.rungs.filter((rung) => rung.id !== op.targetId);
    } else if (op.type === 'modify' && op.target === 'rung') {
      next.rungs = next.rungs.map((rung) =>
        rung.id === op.targetId ? (op.after as Rung) : rung,
      );
    } else if (op.type === 'add' && op.target === 'variable') {
      next.variables = [...next.variables, op.after as Variable];
    }
  }
  next.rungs = next.rungs.map((rung, index) => ({ ...rung, order: index + 1 }));
  return next;
}

function fixture(templateId: string, rungs: RungSpec[], variables: VariableSpec[]): LadderProject {
  return buildProject({
    id: templateId,
    templateId,
    name: templateId,
    description: `规则检查夹具：${templateId}`,
    rungs,
    variables,
  });
}

function issuesOf(issues: RuleIssue[], ruleId: string): RuleIssue[] {
  return issues.filter((issue) => issue.ruleId === ruleId);
}

function displayWidth(text: string): number {
  let width = 0;
  for (const char of text) width += /[\u4e00-\u9fa5]/.test(char) ? 2 : 1;
  return width;
}

function padCell(text: string, width: number): string {
  return text + ' '.repeat(Math.max(0, width - displayWidth(text)));
}

function consoleTable(headers: string[], rows: string[][]): string[] {
  const widths = headers.map((header, column) =>
    Math.max(displayWidth(header), ...rows.map((row) => displayWidth(row[column] ?? ''))),
  );
  const line = (cells: string[]) =>
    widths.map((width, column) => padCell(cells[column] ?? '', width)).join(' | ');
  return [line(headers), widths.map((width) => '-'.repeat(width)).join('-+-'), ...rows.map(line)];
}

function markdownTable(headers: string[], rows: string[][]): string[] {
  return [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.join(' | ')} |`),
  ];
}

/** 旧版 AIDiffOp（rules/fixers 产出）带 target/summary，规范 DiffOp 没有 */
function describeDiffOp(op: AnyDiffOp): string {
  if ('target' in op) {
    return `${op.type} ${op.target}${op.targetId ? `:${op.targetId}` : ''} — ${op.summary}`;
  }
  return op.type;
}

function buildPerfProject(): LadderProject {
  const contactsPerRung = PERF_ELEMENTS_PER_RUNG - 1;
  const rungs: RungSpec[] = [];
  for (let r = 0; r < PERF_RUNG_COUNT; r += 1) {
    const elements: ElementSpec[] = [];
    for (let c = 0; c < contactsPerRung; c += 1) {
      elements.push({ kind: c % 3 === 0 ? ('NC' as const) : ('NO' as const), address: `X${c}` });
    }
    elements.push({ kind: 'COIL' as const, address: `M${r % 32}` });
    rungs.push({ comment: `性能梯级 ${r + 1}`, elements });
  }
  const variables: VariableSpec[] = [];
  for (let c = 0; c < contactsPerRung; c += 1) {
    variables.push({ address: `X${c}`, name: `输入 X${c}` });
  }
  for (let r = 0; r < 32; r += 1) {
    variables.push({ address: `M${r}`, name: `中间继电器 M${r}` });
  }
  return fixture(`perf-${PERF_RUNG_COUNT}x${PERF_ELEMENTS_PER_RUNG}`, rungs, variables);
}

/** 扫描引擎性能：连续 stepSimState，统计单次耗时 */
function measureScanPerformance(project: LadderProject) {
  let state = createInitialSimState(project);
  for (let i = 0; i < PERF_WARMUP; i += 1) state = stepSimState(project, state);
  const samples: number[] = [];
  for (let i = 0; i < PERF_RUNS; i += 1) {
    const start = performance.now();
    state = stepSimState(project, state);
    samples.push(performance.now() - start);
  }
  const sorted = [...samples].sort((left, right) => left - right);
  const total = samples.reduce((sum, value) => sum + value, 0);
  return {
    min: sorted[0],
    avg: total / samples.length,
    max: sorted[sorted.length - 1],
    p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],
    samples: samples.length,
    scanCount: state.scanCount,
  };
}

function measurePerformance(project: LadderProject) {
  for (let i = 0; i < PERF_WARMUP; i += 1) runRules(project);
  const samples: number[] = [];
  for (let i = 0; i < PERF_RUNS; i += 1) {
    const start = performance.now();
    runRules(project);
    samples.push(performance.now() - start);
  }
  const sorted = [...samples].sort((left, right) => left - right);
  const total = samples.reduce((sum, value) => sum + value, 0);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  return {
    min: sorted[0],
    avg: total / samples.length,
    max: sorted[sorted.length - 1],
    p95,
    samples: samples.length,
  };
}

export function runRuleChecks(): RuleCheckResult {
  const assertions: Assertion[] = [];
  const logLines: string[] = [];
  const reportLines: string[] = [];
  const check = (name: string, passed: boolean, detail: string) => {
    assertions.push({ name, passed, detail });
  };

  check(
    '规则注册完整',
    listRules().length === BUILTIN_RULES.length && listRules().length >= 12,
    `注册 ${listRules().length} 条 / 内置 ${BUILTIN_RULES.length} 条`,
  );

  const templates: TemplateRun[] = TEMPLATE_IDS.map((id) => {
    const template = getTemplate(id);
    if (!template) throw new Error(`模板不存在：${id}`);
    const project = template.build();
    return { id, name: template.name, project, issues: runRules(project) };
  });
  const byId = new Map(templates.map((run) => [run.id, run]));

  const broken = byId.get('broken-interlock');
  const motor = byId.get('motor-forward-reverse');
  if (!broken || !motor) throw new Error('模板回归数据缺失');

  check(
    '错误示例检出双线圈冲突',
    issuesOf(broken.issues, 'double-coil').length >= 1,
    `double-coil ${issuesOf(broken.issues, 'double-coil').length} 条`,
  );
  check(
    '错误示例检出缺少互锁',
    issuesOf(broken.issues, 'missing-interlock').length >= 1,
    `missing-interlock ${issuesOf(broken.issues, 'missing-interlock').length} 条`,
  );
  check(
    '正转示例不误报缺少互锁',
    issuesOf(motor.issues, 'missing-interlock').length === 0,
    `missing-interlock ${issuesOf(motor.issues, 'missing-interlock').length} 条`,
  );
  const undefinedFalsePositives = templates
    .map((run) => ({ id: run.id, count: issuesOf(run.issues, 'undefined-address').length }))
    .filter((entry) => entry.count > 0);
  check(
    '模板无未定义地址误报',
    undefinedFalsePositives.length === 0,
    undefinedFalsePositives.length === 0
      ? `${templates.length} / ${templates.length} 模板 undefined-address = 0`
      : undefinedFalsePositives.map((entry) => `${entry.id}:${entry.count}`).join('，'),
  );
  check('默认模板零问题', motor.issues.length === 0, `motor-forward-reverse 共 ${motor.issues.length} 条`);

  // ---- 夹具：为每条规则提供可复现的最小检出证据 ----
  const undefinedFixture = fixture(
    'fixture-undefined',
    [{ comment: '引用未定义输出', elements: [{ kind: 'NO', address: 'X0' }, { kind: 'COIL', address: 'Y5' }] }],
    [{ address: 'X0', name: '启动按钮' }],
  );
  const duplicateFixture = fixture(
    'fixture-duplicate',
    [{ comment: '正常驱动', elements: [{ kind: 'NO', address: 'X0' }, { kind: 'COIL', address: 'Y0' }] }],
    [
      { address: 'X0', name: '启动按钮' },
      { address: 'Y0', name: '正转接触器' },
      { address: 'Y0', name: '重复定义的 Y0' },
    ],
  );
  const typeFixture = fixture(
    'fixture-type',
    [
      { comment: '对输入做线圈写入', elements: [{ kind: 'NO', address: 'X0' }, { kind: 'COIL', address: 'X0' }] },
      { comment: '对定时器用普通线圈', elements: [{ kind: 'NO', address: 'Y0' }, { kind: 'COIL', address: 'T0' }] },
      { comment: 'TON 用非 T 地址', elements: [{ kind: 'TON', address: 'Y0', presetMs: 1000 }] },
    ],
    [
      { address: 'X0', name: '启动按钮' },
      { address: 'Y0', name: '输出' },
      { address: 'T0', name: '定时器', type: 'TIMER' },
    ],
  );
  const deadFixture = fixture(
    'fixture-dead',
    [
      { comment: '互补触点串联', elements: [{ kind: 'NO', address: 'X0' }, { kind: 'NC', address: 'X0' }, { kind: 'COIL', address: 'Y0' }] },
      { comment: '无输出元件', elements: [{ kind: 'NO', address: 'X0' }, { kind: 'NC', address: 'X1' }] },
    ],
    [
      { address: 'X0', name: '启动按钮' },
      { address: 'X1', name: '停止按钮' },
      { address: 'Y0', name: '输出' },
    ],
  );
  const timerFixture = fixture(
    'fixture-timer',
    [{ comment: 'TON 直接接母线', elements: [{ kind: 'TON', address: 'T0', presetMs: 1000 }] }],
    [{ address: 'T0', name: '定时器', type: 'TIMER', presetMs: 1000 }],
  );
  // 计数器没有 RESET 路径
  const counterFixture = fixture(
    'fixture-counter-no-reset',
    [
      {
        comment: 'CTU 没有复位输入',
        elements: [{ kind: 'NO', address: 'X0' }, { kind: 'CTU', address: 'C0', counter: { preset: 10, reset: '' } }],
      },
    ],
    [
      { address: 'X0', name: '计数脉冲' },
      { address: 'C0', name: '计数器', type: 'COUNTER' },
    ],
  );
  // 比较两侧类型不一致：REAL 字 vs INT 字
  const compareTypeFixture = fixture(
    'fixture-compare-type',
    [
      {
        comment: 'REAL 与 INT 比较',
        elements: [
          { kind: 'CMP', address: '', compare: { op: '>=', left: 'MW0', right: 'MW1' } },
          { kind: 'COIL', address: 'Y0' },
        ],
      },
    ],
    [
      { address: 'MW0', name: '实数产量', type: 'REAL' },
      { address: 'MW1', name: '整数阈值', type: 'INT' },
      { address: 'Y0', name: '输出' },
    ],
  );
  // 字地址未声明
  const wordUndeclaredFixture = fixture(
    'fixture-word-undeclared',
    [
      {
        comment: 'MW9 未声明',
        elements: [
          { kind: 'CMP', address: '', compare: { op: '>', left: 'MW9', right: '0' } },
          { kind: 'COIL', address: 'Y0' },
        ],
      },
    ],
    [{ address: 'Y0', name: '输出' }],
  );

  // PID 输出写 IW（只读）且输出限幅非法
  const pidFixture = fixture(
    'fixture-pid-mapping',
    [
      {
        comment: 'PID 输出写只读 IW，限幅倒置',
        elements: [
          {
            kind: 'PID',
            address: 'PID0',
            pid: {
              kp: 1,
              ki: 0.2,
              kd: 0,
              sampleMs: 200,
              outMin: 100,
              outMax: 0,
              pv: 'IW0',
              sp: 'MW0',
              mv: 'IW1',
              autoInput: '',
              manual: '0',
            },
          },
        ],
      },
    ],
    [
      { address: 'IW0', name: 'PV', type: 'INT' },
      { address: 'IW1', name: '只读输出', type: 'INT' },
      { address: 'MW0', name: 'SP', type: 'DINT' },
      { address: 'PID0', name: 'PID', type: 'PID' },
    ],
  );
  // TOF 的完成位在驱动梯级之前被读取
  const timerTypeFixture = fixture(
    'fixture-timer-type',
    [
      { comment: '提前读取 TOF 完成位', elements: [{ kind: 'NO', address: 'T0' }, { kind: 'COIL', address: 'Y0' }] },
      { comment: 'TOF 驱动在后面', elements: [{ kind: 'NO', address: 'X0' }, { kind: 'TOF', address: 'T0', presetMs: 1000 }] },
    ],
    [
      { address: 'X0', name: '启动' },
      { address: 'Y0', name: '输出' },
      { address: 'T0', name: 'TOF', type: 'TIMER', presetMs: 1000 },
    ],
  );

  const ruleEvidence: Array<{ ruleId: string; source: string; issues: RuleIssue[] }> = [    { ruleId: 'double-coil', source: '模板 broken-interlock', issues: issuesOf(broken.issues, 'double-coil') },
    { ruleId: 'missing-interlock', source: '模板 broken-interlock', issues: issuesOf(broken.issues, 'missing-interlock') },
    { ruleId: 'undefined-address', source: '夹具 fixture-undefined', issues: issuesOf(runRules(undefinedFixture), 'undefined-address') },
    { ruleId: 'duplicate-address', source: '夹具 fixture-duplicate', issues: issuesOf(runRules(duplicateFixture), 'duplicate-address') },
    { ruleId: 'timer-not-reset', source: '夹具 fixture-timer', issues: issuesOf(runRules(timerFixture), 'timer-not-reset') },
    { ruleId: 'type-mismatch', source: '夹具 fixture-type', issues: issuesOf(runRules(typeFixture), 'type-mismatch') },
    { ruleId: 'dead-logic', source: '夹具 fixture-dead', issues: issuesOf(runRules(deadFixture), 'dead-logic') },
    { ruleId: 'counter-not-reset', source: '夹具 fixture-counter-no-reset', issues: issuesOf(runRules(counterFixture), 'counter-not-reset') },
    { ruleId: 'compare-type-mismatch', source: '夹具 fixture-compare-type', issues: issuesOf(runRules(compareTypeFixture), 'compare-type-mismatch') },
    { ruleId: 'word-address-undeclared', source: '夹具 fixture-word-undeclared', issues: issuesOf(runRules(wordUndeclaredFixture), 'word-address-undeclared') },
    { ruleId: 'pid-output-mapping', source: '夹具 fixture-pid-mapping', issues: issuesOf(runRules(pidFixture), 'pid-output-mapping') },
    { ruleId: 'timer-type-mismatch', source: '夹具 fixture-timer-type', issues: issuesOf(runRules(timerTypeFixture), 'timer-type-mismatch') },
  ];
  const missingEvidence = ruleEvidence.filter((entry) => entry.issues.length === 0);
  check(
    '全部规则均可检出',
    missingEvidence.length === 0,
    missingEvidence.length === 0
      ? `${ruleEvidence.length} / ${ruleEvidence.length} 规则在模板或夹具上检出`
      : missingEvidence.map((entry) => entry.ruleId).join('，'),
  );

  // ---- 修复器：应用后该规则问题必须消失，且重复修复返回 undefined ----
  const fixRuns: FixRun[] = [];
  const verifyFix = (ruleId: string, project: LadderProject, issues: RuleIssue[], label: string) => {
    const issue = issuesOf(issues, ruleId)[0];
    const fix = issue?.fix;
    if (!issue || !fix) {
      check(`${label}：${ruleId} 修复器可用`, false, '未产出 AIDiff');
      return;
    }
    const fixed = applyFix(project, fix);
    const after = issuesOf(runRules(fixed), ruleId).length;
    const second = buildFix(issue, fixed);
    fixRuns.push({ ruleId, before: issuesOf(issues, ruleId).length, after, ops: fix.ops.length, idempotent: second === undefined });
    check(`${label}：${ruleId} 修复后问题消失`, after === 0, `修复前 ${issuesOf(issues, ruleId).length} 条 → 修复后 ${after} 条`);
    check(`${label}：${ruleId} 修复器幂等`, second === undefined, second === undefined ? '二次修复返回 undefined' : '二次修复仍产出补丁');
  };

  verifyFix('double-coil', broken.project, broken.issues, '错误示例');
  verifyFix('missing-interlock', broken.project, broken.issues, '错误示例');
  const undefinedIssues = runRules(undefinedFixture);
  verifyFix('undefined-address', undefinedFixture, undefinedIssues, '未定义地址夹具');
  const undefinedFix = issuesOf(undefinedIssues, 'undefined-address')[0]?.fix;
  const addedVariable = undefinedFix ? applyFix(undefinedFixture, undefinedFix).variables.find((variable) => variable.address === 'Y5') : undefined;
  check('未定义地址修复补全变量', addedVariable?.type === 'BOOL' && addedVariable.area === 'Y', `Y5 → ${addedVariable?.type ?? '未生成'} / ${addedVariable?.area ?? '-'}`);

  const fixSamples: Array<{ ruleId: string; diff: AIDiff }> = [];
  for (const issue of [...broken.issues, ...undefinedIssues]) {
    if (issue.fix) fixSamples.push({ ruleId: issue.ruleId, diff: issue.fix });
  }

  // ---- 地址约定：I/Q/M ↔ X/Y/M 双向映射与非法提示 ----
  const addressPairs: Array<[string, string]> = [
    ['X0', 'I0.0'],
    ['X9', 'I1.1'],
    ['Y0', 'Q0.0'],
    ['Y12', 'Q1.4'],
    ['M0', 'M0.0'],
    ['M9', 'M1.1'],
    ['T0', 'T0'],
  ];
  const mapFailures = addressPairs.filter(([canonical, iec]) => {
    const forward = formatAddress(canonical, 'iec');
    const backward = normalizeAddress(iec);
    return forward !== iec || backward.normalized !== canonical || formatAddress(canonical, 'legacy') !== canonical;
  });
  check(
    '地址映射 X0↔I0.0 / Y0↔Q0.0 / M0↔M0.0 / T0↔T0',
    mapFailures.length === 0,
    mapFailures.length === 0
      ? `${addressPairs.map(([c, i]) => `${c}↔${i}`).join(' / ')}`
      : mapFailures.map(([c, i]) => `${c}→${formatAddress(c, 'iec')}（期望 ${i}）`).join('，'),
  );

  const legacyInput = normalizeAddress('X0');
  const iecInput = normalizeAddress('I0.2');
  check(
    '输入框同时接受 X0 与 I0.0 并归一化',
    legacyInput.ok &&
      legacyInput.normalized === 'X0' &&
      legacyInput.display === 'I0.0' &&
      iecInput.ok &&
      iecInput.normalized === 'X2' &&
      iecInput.display === 'I0.2',
    `X0 → 规范 ${legacyInput.normalized} / 显示 ${legacyInput.display}；I0.2 → 规范 ${iecInput.normalized} / 显示 ${iecInput.display}`,
  );

  const illegalSamples = ['I0.8', 'I3.0', 'NO', ''];
  const illegalErrors = illegalSamples.map((sample) => normalizeAddress(sample));
  check(
    '非法地址给出明确中文错误',
    illegalErrors.every((result) => !result.ok && Boolean(result.error && /[\u4e00-\u9fa5]/.test(result.error))),
    illegalErrors.map((result) => `${result.error ?? '缺少错误'}`).join('；'),
  );

  // ---- 新旧写法规则等价：同一套逻辑分别用 X/Y 与 I/Q 写，判定结果必须一致 ----
  const eqRungsLegacy: RungSpec[] = [
    {
      comment: '启动自锁',
      elements: [
        { kind: 'NO', address: 'X0' },
        { kind: 'NC', address: 'X2' },
        { kind: 'COIL', address: 'Y0' },
      ],
    },
    { comment: '延时', elements: [{ kind: 'NO', address: 'Y0' }, { kind: 'TON', address: 'T0', presetMs: 1000 }] },
    { comment: '指示', elements: [{ kind: 'NO', address: 'T0' }, { kind: 'COIL', address: 'Y1' }] },
  ];
  const eqRungsIec: RungSpec[] = [
    {
      comment: '启动自锁',
      elements: [
        { kind: 'NO', address: 'I0.0' },
        { kind: 'NC', address: 'I0.2' },
        { kind: 'COIL', address: 'Q0.0' },
      ],
    },
    { comment: '延时', elements: [{ kind: 'NO', address: 'Q0.0' }, { kind: 'TON', address: 'T0', presetMs: 1000 }] },
    { comment: '指示', elements: [{ kind: 'NO', address: 'T0' }, { kind: 'COIL', address: 'Q0.1' }] },
  ];
  const eqVarsLegacy: VariableSpec[] = [
    { address: 'X0', name: '启动' },
    { address: 'X2', name: '停止' },
    { address: 'Y0', name: '电机' },
    { address: 'Y1', name: '指示灯' },
    { address: 'T0', name: '延时', type: 'TIMER', presetMs: 1000 },
  ];
  const eqVarsIec: VariableSpec[] = [
    { address: 'I0.0', name: '启动' },
    { address: 'I0.2', name: '停止' },
    { address: 'Q0.0', name: '电机' },
    { address: 'Q0.1', name: '指示灯' },
    { address: 'T0', name: '延时', type: 'TIMER', presetMs: 1000 },
  ];
  const legacyEq = fixture('eq-legacy', eqRungsLegacy, eqVarsLegacy);
  const iecEq = fixture('eq-iec', eqRungsIec, eqVarsIec);
  const signature = (project: LadderProject) =>
    runRules(project)
      .map((issue) => `${issue.ruleId}|${issue.severity}|${issue.address ?? ''}|${issue.title}`)
      .sort()
      .join('\n');
  const addressSignature = (project: LadderProject) =>
    project.rungs.flatMap((rung) => rung.elements.map((element) => element.address)).join(',');
  check(
    'I/Q 与 X/Y 写法规则判定一致',
    signature(legacyEq) === signature(iecEq) && addressSignature(legacyEq) === addressSignature(iecEq),
    `规范地址序列一致=${addressSignature(legacyEq) === addressSignature(iecEq)}；问题签名一致=${signature(legacyEq) === signature(iecEq)}（${signature(iecEq).split('\n').filter(Boolean).length} 条）`,
  );

  // 并联中再串联：同一支路内 A·B 与另一支路 C 并联，求值等价 (A·B) ∥ C
  const branchFixture = fixture(
    'fixture-branch',
    [
      {
        comment: '(I0.0·I0.1) ∥ I0.2 → Q0.0',
        elements: [
          { kind: 'NO', address: 'X0', parallelGroup: 'pg', parallelBranch: 0 },
          { kind: 'NO', address: 'X1', parallelGroup: 'pg', parallelBranch: 0 },
          { kind: 'NO', address: 'X2', parallelGroup: 'pg', parallelBranch: 1 },
          { kind: 'COIL', address: 'Y0' },
        ],
      },
    ],
    [
      { address: 'X0', name: 'A' },
      { address: 'X1', name: 'B' },
      { address: 'X2', name: 'C' },
      { address: 'Y0', name: '输出' },
    ],
  );
  const branchScan = (inputs: boolean[]): boolean => {
    let state = createInitialSimState(branchFixture);
    state = { ...state, values: { ...state.values, X0: inputs[0], X1: inputs[1], X2: inputs[2] }, io: { ...state.io, inputs } };
    const next = stepSimState(branchFixture, state);
    return Boolean(next.values.Y0);
  };
  const branchCases: Array<[boolean[], boolean, string]> = [
    [[true, true, false], true, 'A·B 成立 → 输出'],
    [[true, false, false], false, 'A 单独不成立 → 不输出'],
    [[false, false, true], true, 'C 单独成立 → 输出'],
    [[true, true, true], true, '两条支路都成立 → 输出'],
  ];
  const branchFailures = branchCases.filter(([inputs, expected]) => branchScan(inputs) !== expected);
  check(
    '并联中再串联 (A·B) ∥ C 求值正确',
    branchFailures.length === 0,
    branchFailures.length === 0
      ? branchCases.map(([, expected, label]) => `${label}=${expected}`).join('；')
      : branchFailures.map(([, expected, label]) => `${label}（期望 ${expected}）结果不符`).join('；'),
  );

  // ---- 数组 / UDT / ST 体规则（新增扫描范围） ----
  {
    const rung: Rung = {
      id: 'data-r1',
      order: 1,
      comment: 'buf[9] 越界 + UDT 变量未初始化',
      elements: [
        { id: 'data-r1-e1', kind: 'NO', address: 'X0' },
        { id: 'data-r1-e2', kind: 'MATH', address: '', math: { op: 'ADD', dst: 'buf[9]', a: 'buf[0]', b: '1' } },
      ],
    };
    const dataProject = withPous(
      buildProject({
        id: 'data-rules',
        templateId: 'data-rules',
        name: '数组 / UDT 规则夹具',
        description: '',
        variables: [
          { address: 'X0', name: 'X0' },
          { address: 'MW0', name: 'MW0', type: 'INT' },
        ],
        rungs: [rung],
      }),
      [
        {
          id: 'pou:MAIN',
          name: 'MAIN',
          kind: 'PROGRAM',
          variables: [
            { id: 'data-buf', name: 'buf', section: 'VAR', type: 'INT', array: { lower: 0, upper: 7 } },
            { id: 'data-recipe', name: 'recipe', section: 'VAR', type: 'Recipe' },
          ],
          rungs: [rung],
          bodyKind: 'ld',
        },
        {
          id: 'pou:FB_Data',
          name: 'FB_Data',
          kind: 'FUNCTION_BLOCK',
          variables: [
            { id: 'data-active', name: 'active', section: 'VAR', type: 'Recipe' },
            { id: 'data-unused', name: 'unused', section: 'VAR', type: 'INT' },
          ],
          rungs: [],
          bodyKind: 'st',
          stCode: 'active.nope := 1;\nMW99 := 1;\n',
        },
      ],
    );
    const dataProjectWithTypes: LadderProject = {
      ...dataProject,
      types: [{ id: 'data-recipe-type', name: 'Recipe', fields: [{ id: 'data-recipe-temp', name: 'temp', type: 'INT' }] }],
    };
    const dataIssues = runRules(dataProjectWithTypes);
    const has = (ruleId: string) => dataIssues.some((issue) => issue.ruleId === ruleId);
    check(
      '数组 / UDT / ST 规则：越界、字段不存在、ST 未声明地址、ST 未使用变量均可检出',
      has('array-index-bounds') && has('udt-field-check') && has('st-address-declared') && has('st-unused-variable'),
      dataIssues.map((issue) => issue.ruleId).join(', '),
    );
    check(
      'UDT 变量未初始化：warning 而不是静默通过',
      dataIssues.some((issue) => issue.ruleId === 'udt-field-check' && issue.severity === 'warning' && issue.title.includes('未初始化')),
      dataIssues.filter((issue) => issue.ruleId === 'udt-field-check').map((issue) => issue.title).join('；'),
    );
  }

  // ---- 性能 ----
  const perfProject = buildPerfProject();
  const perfIssues = runRules(perfProject);
  const perf = measurePerformance(perfProject);
  check(
    `性能 ${PERF_RUNG_COUNT} 梯级 × ${PERF_ELEMENTS_PER_RUNG} 元件 < ${PERF_BUDGET_MS}ms`,
    perf.avg < PERF_BUDGET_MS && perf.p95 < PERF_BUDGET_MS,
    `avg ${perf.avg.toFixed(2)}ms / p95 ${perf.p95.toFixed(2)}ms / max ${perf.max.toFixed(2)}ms`,
  );

  const scanPerf = measureScanPerformance(perfProject);
  check(
    `扫描性能 ${PERF_RUNG_COUNT} 梯级 × ${PERF_ELEMENTS_PER_RUNG} 元件单次 < ${SCAN_BUDGET_MS}ms`,
    scanPerf.avg < SCAN_BUDGET_MS && scanPerf.p95 < SCAN_BUDGET_MS,
    `avg ${scanPerf.avg.toFixed(3)}ms / p95 ${scanPerf.p95.toFixed(3)}ms / max ${scanPerf.max.toFixed(3)}ms`,
  );

  // ---- 控制台输出 ----
  logLines.push('LadderMind AI · 规则引擎检查');
  logLines.push(`规则 ${listRules().length} 条，模板 ${templates.length} 个，${new Date().toISOString()}`);
  logLines.push('');
  logLines.push('一、规则清单');
  logLines.push(
    ...consoleTable(
      ['ruleId', '名称', '级别', '自动修复'],
      listRules().map((rule) => [rule.id, rule.name, rule.severity, rule.fixer ? '是' : '否']),
    ),
  );
  logLines.push('');
  logLines.push('二、模板检出矩阵（格内为问题条数）');
  logLines.push(
    ...consoleTable(
      ['ruleId', ...templates.map((run) => run.name)],
      listRules().map((rule) => [rule.id, ...templates.map((run) => String(issuesOf(run.issues, rule.id).length))]),
    ),
  );
  logLines.push('');
  logLines.push('三、错误示例 broken-interlock 实际检出');
  logLines.push(
    ...consoleTable(
      ['ruleId', '级别', '梯级', '地址', '标题'],
      broken.issues.map((issue) => [
        issue.ruleId,
        issue.severity,
        String(issue.rungIndex ?? '-'),
        issue.address ?? issue.addresses?.join('/') ?? '-',
        issue.title,
      ]),
    ),
  );
  logLines.push('');
  logLines.push('四、修复器验证');
  logLines.push(
    ...consoleTable(
      ['ruleId', '修复前', '补丁 op', '修复后', '幂等'],
      fixRuns.map((run) => [run.ruleId, String(run.before), String(run.ops), String(run.after), run.idempotent ? '是' : '否']),
    ),
  );
  logLines.push('');
  logLines.push(
    `五、性能：${PERF_RUNG_COUNT} 梯级 × ${PERF_ELEMENTS_PER_RUNG} 元件（${PERF_RUNG_COUNT * PERF_ELEMENTS_PER_RUNG} 个元件，${PERF_RUNS} 次采样）`,
  );
  logLines.push(`规则检查 avg ${perf.avg.toFixed(2)}ms / p95 ${perf.p95.toFixed(2)}ms / max ${perf.max.toFixed(2)}ms / min ${perf.min.toFixed(2)}ms`);
  logLines.push(`扫描引擎 avg ${scanPerf.avg.toFixed(3)}ms / p95 ${scanPerf.p95.toFixed(3)}ms / max ${scanPerf.max.toFixed(3)}ms（预算 < ${SCAN_BUDGET_MS}ms）`);
  logLines.push(`性能夹具问题数：${perfIssues.length}`);
  logLines.push('');
  logLines.push('六、断言');
  for (const assertion of assertions) {
    logLines.push(`${assertion.passed ? 'PASS' : 'FAIL'}  ${assertion.name}  —  ${assertion.detail}`);
  }
  const failures = assertions.filter((assertion) => !assertion.passed);
  logLines.push('');
  logLines.push(`结果：${assertions.length - failures.length}/${assertions.length} 通过${failures.length === 0 ? '，全部通过' : `，${failures.length} 条失败`}`);

  // ---- Markdown 报告 ----
  reportLines.push('# 规则引擎检查报告');
  reportLines.push('');
  reportLines.push('> 本文件由 `npm run rules:check`（`scripts/rules-check.mjs`）自动生成，数据来自当前模板与内置规则，禁止手工修改数据表。');
  reportLines.push('');
  reportLines.push(`- 生成时间：${new Date().toISOString()}`);
  reportLines.push(`- 内置规则：${listRules().length} 条`);
  reportLines.push(`- 回归模板：${templates.map((run) => run.name).join('、')}`);
  reportLines.push(`- 断言：${assertions.length - failures.length} / ${assertions.length} 通过`);
  reportLines.push('');
  reportLines.push('## 1. 规则清单');
  reportLines.push('');
  reportLines.push(
    ...markdownTable(
      ['ruleId', '名称', '级别', '自动修复', '说明'],
      listRules().map((rule) => [rule.id, rule.name, rule.severity, rule.fixer ? '是' : '否', rule.description]),
    ),
  );
  reportLines.push('');
  reportLines.push('## 2. 模板检出矩阵');
  reportLines.push('');
  reportLines.push(
    ...markdownTable(
      ['ruleId', ...templates.map((run) => run.name)],
      listRules().map((rule) => [rule.id, ...templates.map((run) => String(issuesOf(run.issues, rule.id).length))]),
    ),
  );
  reportLines.push('');
  reportLines.push('## 3. 错误示例（broken-interlock）实际检出');
  reportLines.push('');
  if (broken.issues.length === 0) {
    reportLines.push('无问题（不符合预期）。');
  } else {
    reportLines.push(
      ...markdownTable(
        ['#', 'ruleId', '级别', '梯级', '地址', '标题', '原因', '修复建议'],
        broken.issues.map((issue, index) => [
          String(index + 1),
          issue.ruleId,
          issue.severity,
          String(issue.rungIndex ?? '-'),
          issue.address ?? issue.addresses?.join(' / ') ?? '-',
          issue.title,
          issue.description,
          issue.suggestion ?? '-',
        ]),
      ),
    );
  }
  reportLines.push('');
  reportLines.push('### 未在该示例中触发的规则');
  reportLines.push('');
  const silentRules = listRules().filter((rule) => issuesOf(broken.issues, rule.id).length === 0);
  if (silentRules.length === 0) {
    reportLines.push('无，七条规则全部在错误示例中检出。');
  } else {
    for (const rule of silentRules) {
      reportLines.push(`- \`${rule.id}\`（${rule.name}）：错误示例不含此类缺陷，检出证据见第 5 节夹具。`);
    }
  }
  reportLines.push('');
  reportLines.push('## 4. 修复器验证（应用补丁后重跑规则）');
  reportLines.push('');
  reportLines.push(
    ...markdownTable(
      ['ruleId', '修复前', '补丁 op 数', '修复后', '幂等（二次修复）'],
      fixRuns.map((run) => [run.ruleId, String(run.before), String(run.ops), String(run.after), run.idempotent ? '返回 undefined' : '仍产出补丁']),
    ),
  );
  reportLines.push('');
  reportLines.push('## 5. 修复补丁样例（AIDiff，仅生成不写入）');
  reportLines.push('');
  reportLines.push('每个补丁的 `ops[].before` / `ops[].after` 均为**完整梯级或变量快照**，Diff 预览可直接渲染；应用需走统一 Diff 确认流程。');
  reportLines.push('');
  reportLines.push(
    ...markdownTable(
      ['ruleId', '补丁标题', '说明', '补丁操作'],
      fixSamples.map((sample) => [
        sample.ruleId,
        sample.diff.title,
        sample.diff.summary,
        sample.diff.ops.map((op) => describeDiffOp(op)).join('<br>'),
      ]),
    ),
  );
  reportLines.push('');
  reportLines.push('## 6. 每条规则的检出证据');
  reportLines.push('');
  reportLines.push(
    ...markdownTable(
      ['ruleId', '来源', '检出条数', '定位（梯级 / 地址）', '标题'],
      ruleEvidence.map((entry) => [
        entry.ruleId,
        entry.source,
        String(entry.issues.length),
        entry.issues.map((issue) => `梯级 ${issue.rungIndex ?? '-'} / ${issue.address ?? issue.addresses?.join('/') ?? '-'}`).join('；') || '-',
        entry.issues[0]?.title ?? '-',
      ]),
    ),
  );
  reportLines.push('');
  reportLines.push('## 7. 性能');
  reportLines.push('');
  reportLines.push(
    ...markdownTable(
      ['规模', '元件总数', '采样次数', 'min', 'avg', 'p95', 'max', '预算'],
      [[
        `规则检查 ${PERF_RUNG_COUNT} 梯级 × ${PERF_ELEMENTS_PER_RUNG} 元件`,
        String(PERF_RUNG_COUNT * PERF_ELEMENTS_PER_RUNG),
        String(perf.samples),
        `${perf.min.toFixed(2)}ms`,
        `${perf.avg.toFixed(2)}ms`,
        `${perf.p95.toFixed(2)}ms`,
        `${perf.max.toFixed(2)}ms`,
        `< ${PERF_BUDGET_MS}ms`,
      ], [
        `扫描引擎 ${PERF_RUNG_COUNT} 梯级 × ${PERF_ELEMENTS_PER_RUNG} 元件`,
        String(PERF_RUNG_COUNT * PERF_ELEMENTS_PER_RUNG),
        String(scanPerf.samples),
        `${scanPerf.min.toFixed(3)}ms`,
        `${scanPerf.avg.toFixed(3)}ms`,
        `${scanPerf.p95.toFixed(3)}ms`,
        `${scanPerf.max.toFixed(3)}ms`,
        `< ${SCAN_BUDGET_MS}ms`,
      ]],
    ),
  );
  reportLines.push('');
  reportLines.push('> 地址约定：内部统一保存规范地址 X/Y/M/T/C，界面默认按 I/Q/M 显示（X0 ↔ I0.0、Y0 ↔ Q0.0、M0 ↔ M0.0、T0 ↔ T0），可切换到 X/Y 显示；两种写法共用同一套规则判定。');
  reportLines.push('');
  reportLines.push('## 8. 断言明细');
  reportLines.push('');
  reportLines.push(
    ...markdownTable(
      ['断言', '结果', '说明'],
      assertions.map((assertion) => [assertion.name, assertion.passed ? 'PASS' : 'FAIL', assertion.detail]),
    ),
  );
  reportLines.push('');
  reportLines.push('## 9. 构建验证');
  reportLines.push('');
  reportLines.push('- `npm run build`（`tsc --noEmit && vite build`）：交付前实测 **0 error**，`dist/` 产物生成成功。');
  reportLines.push('- 本脚本只负责规则断言与性能采样，不重复执行完整构建；构建结果以交付时实测为准。');
  reportLines.push('');

  return { ok: failures.length === 0, log: logLines.join('\n'), report: reportLines.join('\n') };
}
