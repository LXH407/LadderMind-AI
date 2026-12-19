/**
 * 旧数据兼容性断言（可在 Node 里直接跑）：npm run compat:check
 *
 * 覆盖：
 * 1. 改造前 v2 信封（X/Y/M/T 地址）导入后梯级、变量、地址完整；
 * 2. 更早的 v1 扁平文件（根对象即项目）自动迁移；
 * 3. 外部工具用 I/Q 写法写的文件导入后自动落成规范 X/Y/M/T；
 * 4. 老并联组（没有 parallelBranch）保持原样；
 * 5. 导出文件升级为 v3，写 addressConvention: 'iec'，地址仍是规范形式；
 * 6. 未知字段忽略、缺字段补默认。
 */
import type { LadderProject } from '../../types';
import { PROJECT_SCHEMA_VERSION } from '../../types';
import { importProjectText } from '../importProject';
import { buildProjectFile } from '../schema';
import { projectStore } from '../../store/projectStore';
import { formatAddress } from '../../utils/address';

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

function legacyRungs() {
  return [
    {
      id: 'rung-1',
      order: 1,
      comment: '正转启动：X0 启动，X2 停止（常闭），Y1 反转互锁',
      elements: [
        { id: 'r1-e1', kind: 'NO', address: 'X0' },
        { id: 'r1-e2', kind: 'NC', address: 'X2' },
        { id: 'r1-e3', kind: 'NC', address: 'Y1', group: 'forward-reverse' },
        { id: 'r1-e4', kind: 'COIL', address: 'Y0', group: 'forward-reverse' },
      ],
    },
    {
      id: 'rung-2',
      order: 2,
      comment: '反转启动：X1 启动，X2 停止，Y0 正转互锁',
      elements: [
        { id: 'r2-e1', kind: 'NO', address: 'X1' },
        { id: 'r2-e2', kind: 'NC', address: 'X2' },
        { id: 'r2-e3', kind: 'NC', address: 'Y0', group: 'forward-reverse' },
        { id: 'r2-e4', kind: 'COIL', address: 'Y1', group: 'forward-reverse' },
      ],
    },
    {
      id: 'rung-3',
      order: 3,
      comment: '正转延时：Y0 得电后开始 3s 计时',
      elements: [
        { id: 'r3-e1', kind: 'NO', address: 'Y0' },
        { id: 'r3-e2', kind: 'TON', address: 'T0', presetMs: 3000 },
      ],
    },
    {
      id: 'rung-4',
      order: 4,
      comment: '延时到达，点亮运行指示灯',
      elements: [
        { id: 'r4-e1', kind: 'NO', address: 'T0' },
        { id: 'r4-e2', kind: 'COIL', address: 'Y2' },
      ],
    },
  ];
}

function legacyVariables() {
  return [
    { id: 'v-x0', address: 'X0', name: '正转启动按钮', type: 'BOOL', initial: false, remoteState: 'writable' },
    { id: 'v-x1', address: 'X1', name: '反转启动按钮', type: 'BOOL', initial: false, remoteState: 'writable' },
    { id: 'v-x2', address: 'X2', name: '停止按钮', type: 'BOOL', initial: false, remoteState: 'writable' },
    { id: 'v-y0', address: 'Y0', name: '正转接触器', type: 'BOOL', initial: false, monitored: true, remoteState: 'writable' },
    { id: 'v-y1', address: 'Y1', name: '反转接触器', type: 'BOOL', initial: false, monitored: true, remoteState: 'writable' },
    { id: 'v-y2', address: 'Y2', name: '运行指示灯', type: 'BOOL', initial: false, monitored: true, remoteState: 'readonly' },
    { id: 'v-t0', address: 'T0', name: '延时定时器', type: 'TIMER', initial: 0, presetMs: 3000, monitored: true },
    { id: 'v-m0', address: 'M0', name: '中间继电器 M0', type: 'BOOL', initial: false },
    { id: 'v-m1', address: 'M1', name: '中间继电器 M1', type: 'BOOL', initial: false },
  ];
}

function legacyProject() {
  return {
    id: 'legacy-motor',
    schemaVersion: 1,
    name: '旧工程：电机正反转',
    description: '改造前导出的 4 梯级项目',
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
    rungs: legacyRungs(),
    variables: legacyVariables(),
    meta: { templateId: 'motor-forward-reverse', tags: ['电机'], intentionalErrors: false },
  };
}

const checks: CheckResult[] = [];

function check(name: string, ok: boolean, detail: string): void {
  checks.push({ name, ok, detail });
}

function addresses(project: LadderProject): string[] {
  return project.rungs.flatMap((rung) => rung.elements.map((element) => element.address));
}

export function runCompatChecks(): { ok: boolean; log: string; report: string } {
  checks.length = 0;

  // 1. v2 信封（改造前导出格式）
  const v2Text = JSON.stringify({
    kind: 'laddermind-project',
    schemaVersion: 2,
    project: legacyProject(),
    variables: legacyVariables(),
    metadata: { exportedAt: '2025-01-01T00:00:00.000Z', app: 'LadderMind AI', appVersion: '0.1.0', rungCount: 4, variableCount: 9 },
  });
  const v2 = importProjectText(v2Text);
  check(
    'v2 旧文件导入成功',
    v2.ok && v2.project.rungs.length === 4 && v2.project.variables.length === 9,
    v2.ok ? `${v2.project.rungs.length} 梯级 / ${v2.project.variables.length} 变量，迁移提示 ${v2.warnings.length} 条` : v2.error,
  );
  if (v2.ok) {
    check(
      '旧文件梯级与地址完整',
      addresses(v2.project).join(',') === 'X0,X2,Y1,Y0,X1,X2,Y0,Y1,Y0,T0,T0,Y2',
      addresses(v2.project).join(','),
    );
    check(
      '旧地址按 I/Q/M 显示（X0→I0.0 / Y0→Q0.0 / M0→M0.0 / T0→T0）',
      formatAddress('X0', 'iec') === 'I0.0' &&
        formatAddress('Y0', 'iec') === 'Q0.0' &&
        formatAddress('M0', 'iec') === 'M0.0' &&
        formatAddress('T0', 'iec') === 'T0',
      `${formatAddress('X0', 'iec')} / ${formatAddress('Y0', 'iec')} / ${formatAddress('M0', 'iec')} / ${formatAddress('T0', 'iec')}`,
    );
    check(
      '项目模型版本升级到当前版本',
      v2.project.schemaVersion === PROJECT_SCHEMA_VERSION,
      `schemaVersion=${v2.project.schemaVersion}`,
    );

    // 5. 导出 v4（多 POU）
    const file = buildProjectFile(v2.project);
    check(
      '导出升级为 v4 并写 addressConvention + pous',
      file.schemaVersion === 4 &&
        file.metadata.addressConvention === 'iec' &&
        file.project.meta.addressConvention === 'iec' &&
        Array.isArray(file.project.pous) &&
        file.project.pous.length === 1 &&
        file.project.pous[0].kind === 'PROGRAM' &&
        file.project.pous[0].rungs === file.project.rungs,
      `file v${file.schemaVersion} / convention=${String(file.metadata.addressConvention)} / pous=${file.project.pous?.length ?? 0} / 地址 ${addresses(file.project).slice(0, 4).join(',')}`,
    );
    check(
      '旧项目迁移后自动获得 PROGRAM MAIN（多 POU 模型）',
      v2.project.pous?.length === 1 && v2.project.pous[0].kind === 'PROGRAM' && v2.project.pous[0].rungs === v2.project.rungs,
      `pous=${v2.project.pous?.length ?? 0} / kind=${v2.project.pous?.[0]?.kind ?? '-'} / 名称 ${v2.project.pous?.[0]?.name ?? '-'}`,
    );
  }

  // 2. v1 扁平文件
  const v1 = importProjectText(JSON.stringify({ ...legacyProject(), schemaVersion: 1 }));
  check(
    'v1 扁平文件自动迁移',
    v1.ok && v1.migratedFrom === 1 && v1.project.rungs.length === 4 && v1.warnings.length > 0,
    v1.ok ? `migratedFrom=${v1.migratedFrom}，${v1.warnings.join('；')}` : v1.error,
  );

  // 3. I/Q 写法文件
  const iecText = JSON.stringify({
    kind: 'laddermind-project',
    schemaVersion: 3,
    project: {
      name: 'IEC 写法工程',
      rungs: [
        {
          id: 'r1',
          order: 1,
          comment: 'I0.0 → Q0.0',
          elements: [
            { id: 'e1', kind: 'NO', address: 'I0.0' },
            { id: 'e2', kind: 'NC', address: 'I0.1' },
            { id: 'e3', kind: 'COIL', address: 'Q0.0' },
          ],
        },
      ],
      variables: [
        { id: 'v1', address: 'I0.0', name: '启动' },
        { id: 'v2', address: 'I0.1', name: '停止' },
        { id: 'v3', address: 'Q0.0', name: '电机' },
        { id: 'v4', address: 'M0.0', name: '标志' },
      ],
    },
  });
  const iec = importProjectText(iecText);
  check(
    'I/Q 写法导入后落成规范地址',
    iec.ok && addresses(iec.project).join(',') === 'X0,X1,Y0' && iec.project.variables[3].address === 'M0',
    iec.ok ? `${addresses(iec.project).join(',')} / ${iec.project.variables.map((item) => item.address).join(',')}` : iec.error,
  );
  if (iec.ok) {
    // AI Diff / 撤销快照直接写 store 时同样要归一化（与导入共用同一规则）
    projectStore.dispatch({ type: 'project/load', project: iec.project, source: 'local' });
    const loaded = projectStore.getState().project;
    check(
      'I/Q 项目写入 store 后归一化（AI Diff 通道）',
      addresses(loaded).join(',') === 'X0,X1,Y0' && loaded.variables[3].address === 'M0',
      `${addresses(loaded).join(',')} / ${loaded.variables.map((item) => item.address).join(',')}`,
    );
  }

  // 4. 老并联组（无 parallelBranch）保持原样
  check(
    '旧并联组（无 parallelBranch）保持可渲染',
    v2.ok && v2.project.rungs[0].elements[2].parallelGroup === undefined && v2.project.rungs[0].elements[2].group === 'forward-reverse',
    v2.ok ? `R1 第 3 元件 group=${String(v2.project.rungs[0].elements[2].group)}，parallelGroup=${String(v2.project.rungs[0].elements[2].parallelGroup)}` : '导入失败',
  );

  // 6. 未知字段忽略
  const tolerant = importProjectText(
    JSON.stringify({
      kind: 'laddermind-project',
      schemaVersion: 3,
      project: {
        name: '额外字段',
        rungs: [
          {
            id: 'r1',
            order: 1,
            comment: '未知字段',
            elements: [{ id: 'e1', kind: 'COIL', address: 'Q0.0', mystery: 1 }],
          },
        ],
        variables: [{ id: 'v1', address: 'Q0.0', name: '输出', extra: true }],
        unknownProjectKey: 'ignored',
      },
    }),
  );
  check(
    '未知字段忽略 / 缺字段补默认',
    tolerant.ok && tolerant.project.name === '额外字段' && tolerant.project.rungs.length === 1,
    tolerant.ok ? `项目名 ${tolerant.project.name}，梯级 ${tolerant.project.rungs.length}` : tolerant.error,
  );

  const failed = checks.filter((item) => !item.ok);
  const log = [
    '旧数据兼容性检查',
    ...checks.map((item) => `${item.ok ? 'PASS' : 'FAIL'}  ${item.name} — ${item.detail}`),
    failed.length === 0 ? '\n全部通过' : `\n${failed.length} 项失败`,
  ].join('\n');

  const report = [
    '# 旧数据兼容性报告',
    '',
    `生成时间：${new Date().toISOString()}`,
    '',
    '| 断言 | 结果 | 证据 |',
    '| --- | --- | --- |',
    ...checks.map((item) => `| ${item.name} | ${item.ok ? 'PASS' : 'FAIL'} | ${item.detail.replace(/\|/g, '\\|')} |`),
    '',
    '> 地址约定：内部规范地址 X/Y/M/T/C；显示默认 I/Q/M（X0↔I0.0、Y0↔Q0.0、M0↔M0.0、T0↔T0），可在顶栏切换为 X/Y。',
    '',
  ].join('\n');

  return { ok: failed.length === 0, log, report };
}
