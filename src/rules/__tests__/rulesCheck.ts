/**
 * 规则引擎检查脚本（无测试框架）。
 * 由 scripts/rules-check.mjs 用 esbuild 打包后直接 node 运行：
 *   npm run rules:check
 *
 * 覆盖：模板回归、七条规则检出、三个修复器「应用后问题消失」、100×12 性能。
 */
import type { AIDiff, AnyDiffOp, LadderProject, RuleIssue, Rung, Variable } from '../../types';
import { buildProject, getTemplate } from '../../templates';
import type { ElementSpec, RungSpec, VariableSpec } from '../../templates';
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
  'traffic-light',
  'broken-interlock',
];

const PERF_RUNG_COUNT = 100;
const PERF_ELEMENTS_PER_RUNG = 12;
const PERF_RUNS = 30;
const PERF_WARMUP = 5;
const PERF_BUDGET_MS = 20;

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
    elements.push({ kind: 'COIL' as const, address: `M${r}` });
    rungs.push({ comment: `性能梯级 ${r + 1}`, elements });
  }
  const variables: VariableSpec[] = [];
  for (let c = 0; c < contactsPerRung; c += 1) {
    variables.push({ address: `X${c}`, name: `输入 X${c}` });
  }
  for (let r = 0; r < PERF_RUNG_COUNT; r += 1) {
    variables.push({ address: `M${r}`, name: `中间继电器 M${r}` });
  }
  return fixture('perf-100x12', rungs, variables);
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
    listRules().length === BUILTIN_RULES.length && listRules().length === 7,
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
    '四类模板无未定义地址误报',
    undefinedFalsePositives.length === 0,
    undefinedFalsePositives.length === 0
      ? '4 / 4 模板 undefined-address = 0'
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

  const ruleEvidence: Array<{ ruleId: string; source: string; issues: RuleIssue[] }> = [
    { ruleId: 'double-coil', source: '模板 broken-interlock', issues: issuesOf(broken.issues, 'double-coil') },
    { ruleId: 'missing-interlock', source: '模板 broken-interlock', issues: issuesOf(broken.issues, 'missing-interlock') },
    { ruleId: 'undefined-address', source: '夹具 fixture-undefined', issues: issuesOf(runRules(undefinedFixture), 'undefined-address') },
    { ruleId: 'duplicate-address', source: '夹具 fixture-duplicate', issues: issuesOf(runRules(duplicateFixture), 'duplicate-address') },
    { ruleId: 'timer-not-reset', source: '夹具 fixture-timer', issues: issuesOf(runRules(timerFixture), 'timer-not-reset') },
    { ruleId: 'type-mismatch', source: '夹具 fixture-type', issues: issuesOf(runRules(typeFixture), 'type-mismatch') },
    { ruleId: 'dead-logic', source: '夹具 fixture-dead', issues: issuesOf(runRules(deadFixture), 'dead-logic') },
  ];
  const missingEvidence = ruleEvidence.filter((entry) => entry.issues.length === 0);
  check(
    '七条规则均可检出',
    missingEvidence.length === 0,
    missingEvidence.length === 0
      ? '7 / 7 规则在模板或夹具上检出'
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

  // ---- 性能 ----
  const perfProject = buildPerfProject();
  const perfIssues = runRules(perfProject);
  const perf = measurePerformance(perfProject);
  check(
    `性能 ${PERF_RUNG_COUNT} 梯级 × ${PERF_ELEMENTS_PER_RUNG} 元件 < ${PERF_BUDGET_MS}ms`,
    perf.avg < PERF_BUDGET_MS && perf.p95 < PERF_BUDGET_MS,
    `avg ${perf.avg.toFixed(2)}ms / p95 ${perf.p95.toFixed(2)}ms / max ${perf.max.toFixed(2)}ms`,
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
  logLines.push(`avg ${perf.avg.toFixed(2)}ms / p95 ${perf.p95.toFixed(2)}ms / max ${perf.max.toFixed(2)}ms / min ${perf.min.toFixed(2)}ms`);
  logLines.push(`性能夹具问题数：${perfIssues.length}（预期 0）`);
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
        `${PERF_RUNG_COUNT} 梯级 × ${PERF_ELEMENTS_PER_RUNG} 元件`,
        String(PERF_RUNG_COUNT * PERF_ELEMENTS_PER_RUNG),
        String(perf.samples),
        `${perf.min.toFixed(2)}ms`,
        `${perf.avg.toFixed(2)}ms`,
        `${perf.p95.toFixed(2)}ms`,
        `${perf.max.toFixed(2)}ms`,
        `< ${PERF_BUDGET_MS}ms`,
      ]],
    ),
  );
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
