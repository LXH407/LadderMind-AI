/**
 * 演示模式剧本（docs/design.md §8.4 + docs/demo-content.md）。
 *
 * 设计要点：剧本不是死文本，所有关键数字（扫描次数、X/Y 实际值、梯级数）
 * 都从当前上下文现场计算，因此「演示像真的」。
 * 无匹配时用规则引擎 + ST 生成器现场构造回复，保证任何输入都有合理回答。
 */
import type {
  AICard,
  AIContextPayload,
  AIDiff,
  AIIntent,
  CodeCard,
  DiagnosisCard,
  LadderElement,
  LadderProject,
  PredictCard,
  Rung,
  SimCheckStep,
  SimExplainCard,
  SimRef,
  SimVerdict,
  Variable,
} from '../types';
import { createId } from '../utils/id';
import { nowIso } from '../utils/time';
import { generateSt, generateStForRungs } from './stGenerator';
import { describeRungLine } from './ladderText';
import { createDiff } from './diffBuilder';
import { countBySeverity, ruleIssueToCard, runProjectRules } from './rulesAdapter';
import type { AIRequest } from './provider';

export interface DemoReply {
  reply: string;
  cards: AICard[];
}

/* ============================ 通用工具 ============================ */

function projectFromPayload(payload: AIContextPayload): LadderProject {
  const json = payload.projectJson;
  const stamp = json.updatedAt ?? nowIso();
  return {
    schemaVersion: 1,
    id: json.id ?? 'project-context',
    name: json.name ?? '当前项目',
    description: '',
    createdAt: json.createdAt ?? stamp,
    updatedAt: stamp,
    rungs: json.rungs,
    variables: json.variables,
    meta: json.meta,
  };
}

function simValues(project: LadderProject, payload: AIContextPayload): Record<string, boolean | number> {
  if (payload.simSnapshot) return payload.simSnapshot.values;
  const values: Record<string, boolean | number> = {};
  project.variables.forEach((variable) => {
    values[variable.address] = variable.value;
  });
  return values;
}

function valueOf(values: Record<string, boolean | number>, address: string): boolean | number {
  const value = values[address];
  return value === undefined ? false : value;
}

function printValue(variable: Variable | undefined, value: boolean | number): string {
  if (variable?.type === 'TIMER' || typeof value === 'number') return `${Math.round(Number(value))}ms`;
  return value ? '1' : '0';
}

function nameOf(project: LadderProject, address: string): string {
  return project.variables.find((variable) => variable.address === address)?.name ?? address;
}

function findWriteElement(project: LadderProject, address: string): { rung: Rung; element: LadderElement; index: number } | null {
  for (const rung of project.rungs) {
    const index = rung.elements.findIndex(
      (element) =>
        element.address === address &&
        (element.kind === 'COIL' || element.kind === 'SET' || element.kind === 'RESET' || element.kind === 'TON'),
    );
    if (index >= 0) return { rung, element: rung.elements[index], index };
  }
  return null;
}

function coilAddresses(project: LadderProject): string[] {
  const addresses: string[] = [];
  project.rungs.forEach((rung) => {
    rung.elements.forEach((element) => {
      if (element.kind === 'COIL' && !addresses.includes(element.address)) addresses.push(element.address);
    });
  });
  return addresses;
}

function rungNumberOf(project: LadderProject, rungId: string): number {
  return project.rungs.findIndex((rung) => rung.id === rungId) + 1;
}

function usedAddresses(project: LadderProject): Set<string> {
  const used = new Set(project.variables.map((variable) => variable.address));
  project.rungs.forEach((rung) => rung.elements.forEach((element) => used.add(element.address)));
  return used;
}

function nextAddress(project: LadderProject, area: 'X' | 'Y' | 'M' | 'T'): string {
  const used = usedAddresses(project);
  let index = 0;
  while (used.has(`${area}${index}`)) index += 1;
  return `${area}${index}`;
}

function makeVariable(
  address: string,
  name: string,
  options: Partial<Variable> = {},
): Variable {
  const area = (address.charAt(0).toUpperCase() as Variable['area']) ?? 'M';
  const isTimer = area === 'T';
  return {
    id: `var-${address.toLowerCase()}-${Math.random().toString(36).slice(2, 6)}`,
    address,
    name,
    type: isTimer ? 'TIMER' : 'BOOL',
    area,
    value: isTimer ? 0 : false,
    presetMs: isTimer ? 5000 : undefined,
    origin: 'ai',
    monitored: area === 'Y' || isTimer,
    forced: false,
    remoteState: area === 'X' || area === 'Y' ? 'writable' : 'readonly',
    comment: 'AI 生成',
    ...options,
  };
}

function makeRung(project: LadderProject, offset: number, comment: string, elements: Array<Omit<LadderElement, 'id'>>): Rung {
  const rungId = `${project.meta.templateId ?? project.id}-r${project.rungs.length + offset}`;
  return {
    id: rungId,
    order: project.rungs.length + offset,
    comment,
    elements: elements.map((element, index) => ({ ...element, id: `${rungId}-e${index + 1}` })),
  };
}

/* ============================ 剧本 1：ST + 互锁检查 ============================ */

export function buildStReply(payload: AIContextPayload): DemoReply {
  const project = projectFromPayload(payload);
  const issues = runProjectRules(project, payload.simSnapshot?.values);
  const counts = countBySeverity(issues);
  const st = generateSt(project);
  const interlock = project.rungs.filter((rung) =>
    rung.elements.some((element) => element.kind === 'NC' && element.group),
  );

  const codeCard: CodeCard = {
    id: createId('card'),
    cardType: 'code',
    createdAt: nowIso(),
    applyState: 'idle',
    title: `ST · ${project.rungs.length} 梯级`,
    language: 'st',
    code: st,
    // 本卡来源就是梯形图，无需反向转换；「应用」也置灰（无 diff）
    convertible: false,
  };

  const cards: AICard[] = [codeCard];
  if (issues.length > 0) {
    cards.push(...issues.slice(0, 2).map((issue) => ruleIssueToCard(issue, project)));
  } else {
    const targetElements = interlock.flatMap((rung) =>
      rung.elements.filter((element) => element.kind === 'NC' && element.group).map((element) => element.id),
    );
    cards.push({
      id: createId('card'),
      cardType: 'diagnosis',
      createdAt: nowIso(),
      applyState: 'idle',
      level: 'info',
      rungIndex: interlock.length > 0 ? rungNumberOf(project, interlock[0].id) : null,
      title: `互锁检查通过：${interlock.length} 条梯级已串入对方常闭触点`,
      reason: interlock.length
        ? `${interlock
            .map(
              (rung) =>
                `R${rungNumberOf(project, rung.id)} 串入 ${rung.elements
                  .filter((element) => element.kind === 'NC' && element.group)
                  .map((element) => `NC ${element.address}`)
                  .join('、')}`,
            )
            .join('；')}，互锁成对，规则引擎未发现双线圈或互锁缺失。`
        : '当前项目没有标记互锁组的梯级，规则引擎未发现双线圈、重复地址或定时器异常。',
      suggestion:
        '软件互锁已满足演示；上产线时建议在接触器线圈回路再加硬件互锁（互串对方常闭辅助触点），避免触点粘连导致同时吸合。',
      target: { rungId: interlock[0]?.id, elementIds: targetElements.slice(0, 6), addresses: ['Y0', 'Y1'] },
      ruleId: 'missing-interlock',
    });
  }

  const unused = project.variables.filter(
    (variable) =>
      variable.type === 'BOOL' &&
      !project.rungs.some((rung) => rung.elements.some((element) => element.address === variable.address)),
  );
  const lines = [
    `已把当前 ${project.rungs.length} 条梯级转成 ST，变量声明放在最上面，逻辑顺序和左窗口一致。`,
    '',
    issues.length > 0
      ? `规则检查：${counts.error} 个 error / ${counts.warning} 个 warning。${issues[0].title}——${issues[0].description}`
      : `互锁检查结果：${interlock.length} 条梯级带有互锁组触点，未发现互锁缺失或双线圈。`,
  ];
  if (unused.length > 0) {
    lines.push(
      '',
      `一个提醒：变量表里的 ${unused
        .slice(0, 3)
        .map((variable) => `${variable.address}「${variable.name}」`)
        .join('、')} 当前没有任何梯级使用，需要的话我可以补一条赋值梯级。`,
    );
  }
  return { reply: lines.join('\n'), cards };
}

/* ============================ 剧本 2：为什么 Y0 不亮 ============================ */

function pickExplainTarget(project: LadderProject, text: string, values: Record<string, boolean | number>): string | null {
  const matched = /([XYMT])(\d{1,3})/i.exec(text);
  if (matched) return `${matched[1].toUpperCase()}${matched[2]}`;
  const coils = coilAddresses(project);
  return coils.find((address) => !valueOf(values, address)) ?? coils[0] ?? null;
}

export function buildSimExplainReply(payload: AIContextPayload, text: string): DemoReply | null {
  const project = projectFromPayload(payload);
  const values = simValues(project, payload);
  const target = pickExplainTarget(project, text, values);
  if (!target) return null;
  const write = findWriteElement(project, target);
  if (!write) return null;

  const contacts = write.rung.elements.slice(0, write.index).filter((element) => element.kind !== 'INTERLOCK');
  const failures: Array<{ address: string; kind: 'NO' | 'NC'; value: boolean | number }> = [];
  const steps: SimCheckStep[] = [];
  const refs: SimRef[] = [];
  const seen = new Set<string>();

  const pushRef = (address: string, key = false) => {
    if (seen.has(address)) return;
    seen.add(address);
    const variable = project.variables.find((item) => item.address === address);
    const area = (address.charAt(0).toUpperCase() as SimRef['area']) ?? 'M';
    refs.push({ address, name: variable?.name ?? address, area, value: valueOf(values, address), key });
  };

  contacts.forEach((element) => {
    if (element.kind !== 'NO' && element.kind !== 'NC') return;
    const value = valueOf(values, element.address);
    const conducting = element.kind === 'NO' ? Boolean(value) : !value;
    const isFirstFailure = !conducting && failures.length === 0;
    if (isFirstFailure) failures.push({ address: element.address, kind: element.kind, value });
    const verdict: SimVerdict = isFirstFailure ? 'fail' : 'pass';
    steps.push({
      step: steps.length + 1,
      address: element.address,
      value,
      verdict,
      note:
        element.kind === 'NO'
          ? conducting
            ? `常开触点闭合（${element.address}=1），条件满足`
            : `常开触点未闭合（${element.address}=0），本梯级不导通——命中的原因`
          : conducting
            ? `常闭触点导通（${element.address}=0）`
            : `常闭触点在 ${element.address}=1 时断开，本梯级不导通——命中的原因`,
    });
    pushRef(element.address, isFirstFailure);
  });

  const firstFailure = failures[0] ?? null;

  const writers = project.rungs.filter((rung) =>
    rung.elements.some((element) => element.address === target && (element.kind === 'COIL' || element.kind === 'SET' || element.kind === 'RESET')),
  );
  steps.push({
    step: steps.length + 1,
    address: target,
    value: valueOf(values, target),
    verdict: 'check',
    note:
      writers.length <= 1
        ? `${project.rungs.length} 条梯级中只有 R${rungNumberOf(project, write.rung.id)} 写 ${target}，不存在后写覆盖`
        : `${writers.length} 条梯级同时写 ${target}，存在双线圈覆盖风险`,
  });
  pushRef(target, true);

  const timerElements = write.rung.elements.filter((element) => element.kind === 'TON');
  timerElements.forEach((element) => {
    const timer = payload.simSnapshot?.timers.find((item) => item.address === element.address);
    steps.push({
      step: steps.length + 1,
      address: element.address,
      value: timer?.remainMs ?? 0,
      verdict: 'pass',
      note: `${element.address} 只驱动本梯级，剩余 ${timer?.remainMs ?? 0}ms / 预设 ${timer?.presetMs ?? element.presetMs ?? 0}ms`,
    });
    pushRef(element.address);
  });

  const status = payload.simSnapshot?.status ?? 'idle';
  const scanCount = payload.simSnapshot?.scanCount ?? 0;
  const cycleMs = payload.simSnapshot?.cycleMs ?? 100;
  const outputValue = valueOf(values, target);
  const conclusion = firstFailure
    ? `${target} 不亮的原因是 ${firstFailure.address} 的${firstFailure.kind === 'NC' ? '常闭' : '常开'}触点不导通：R${rungNumberOf(
        project,
        write.rung.id,
      )} 需要 ${firstFailure.address}=${firstFailure.kind === 'NC' ? '0' : '1'} 才能导通，当前为 ${printValue(
        project.variables.find((variable) => variable.address === firstFailure.address),
        firstFailure.value,
      )}。`
    : outputValue
      ? `${target} 当前为 1，R${rungNumberOf(project, write.rung.id)} 的条件链全部满足，逻辑正常。`
      : `R${rungNumberOf(project, write.rung.id)} 的条件已全部满足，${target} 会在下一个扫描周期（≤${cycleMs}ms）内吸合；若仍未吸合请检查输出映像刷新。`;

  const card: SimExplainCard = {
    id: createId('card'),
    cardType: 'sim-explain',
    createdAt: nowIso(),
    applyState: 'idle',
    title: `${target} 仿真解释`,
    refs,
    conclusion,
    snapshot: { scanCount, cycleMs, status, capturedAt: nowIso() },
    checkOrder: steps,
  };

  const cards: AICard[] = [card];
  if (firstFailure) {
    const failing = firstFailure;
    const diagnosis: DiagnosisCard = {
      id: createId('card'),
      cardType: 'diagnosis',
      createdAt: nowIso(),
      applyState: 'idle',
      level: 'warning',
      rungIndex: rungNumberOf(project, write.rung.id),
      title: `${target} 不输出：${failing.address} 触点状态不满足`,
      reason: `R${rungNumberOf(project, write.rung.id)}（${write.rung.comment}）中 ${failing.kind} ${failing.address} 当前为 ${printValue(
        project.variables.find((variable) => variable.address === failing.address),
        failing.value,
      )}，条件不成立。这是运行态问题，不是程序缺陷。`,
      suggestion:
        failing.kind === 'NC'
          ? `先把 ${failing.address}（${nameOf(project, failing.address)}）恢复为 0 / 常闭闭合状态，再观察 ${target}；若需要急停自锁，请另外增加自锁支路。`
          : `先让 ${failing.address}（${nameOf(project, failing.address)}）置 1，再观察 ${target} 是否在下一个扫描周期吸合。`,
      target: { rungId: write.rung.id, elementIds: [write.element.id], addresses: [failing.address, target] },
      ruleId: 'sim-explain',
    };
    cards.push(diagnosis);
  }

  const refLine = refs
    .slice(0, 6)
    .map((ref) => `${ref.address}=${printValue(project.variables.find((variable) => variable.address === ref.address), ref.value)}`)
    .join('、');
  const reply = [
    status === 'idle'
      ? `当前仿真还没开始扫描（扫描计数 0），我用变量初值核对了一遍条件链：${refLine}。`
      : `我抓了第 ${scanCount} 次扫描的快照（周期 ${cycleMs}ms）：${refLine}。`,
    '',
    conclusion,
    '',
    `按这个顺序排查：${steps
      .map((step, index) => `${index + 1}) ${step.address} ${step.verdict === 'fail' ? '命中' : step.verdict === 'check' ? '核对' : '正常'}`)
      .join(' → ')}。`,
    firstFailure ? '' : '',
  ]
    .filter((line, index, all) => !(line === '' && all[index - 1] === ''))
    .join('\n');

  return { reply, cards };
}

/* ============================ 剧本 3：传送带延时停止插入 ============================ */

export function buildConveyorReply(payload: AIContextPayload): DemoReply {
  const project = projectFromPayload(payload);
  const startX = nextAddress(project, 'X');
  const stopX = nextAddress({ ...project, variables: [...project.variables, makeVariable(startX, '')] }, 'X');
  const motorY = nextAddress(project, 'Y');
  const doneY = nextAddress({ ...project, variables: [...project.variables, makeVariable(motorY, '')] }, 'Y');
  const timerT = nextAddress(project, 'T');
  const existing = project.rungs.some((rung) => rung.comment.includes('传送带'));

  if (existing) {
    const card: DiagnosisCard = {
      id: createId('card'),
      cardType: 'diagnosis',
      createdAt: nowIso(),
      applyState: 'idle',
      level: 'info',
      rungIndex: null,
      title: '已存在等价的传送带延时停止段，无需重复插入',
      reason: `变量表已有 ${motorY} 且梯级里存在传送带段；同一程序插入两套 ${motorY} 输出会产生双线圈。`,
      suggestion: '如果需要延长延时时间，直接修改现有 TON 的预设时间；需要新增工位时请先分配新的输出地址。',
      ruleId: 'double-coil',
    };
    return { reply: '当前项目已经包含传送带延时停止段，我不再重复插入，避免同一输出出现双线圈。', cards: [card] };
  }

  const startIndex = project.rungs.length;
  const rungA = makeRung(project, 1, `传送带启动：${startX} 启动，${stopX} 停止（常闭），${timerT} 到达后断开 ${motorY}`, [
    { kind: 'NO', address: startX },
    { kind: 'NC', address: stopX },
    { kind: 'NC', address: timerT },
    { kind: 'COIL', address: motorY },
  ]);
  const rungB = makeRung(project, 2, '启动信号保持 5s 后计时到达（延时停止）', [
    { kind: 'NO', address: startX },
    { kind: 'NC', address: stopX },
    { kind: 'TON', address: timerT, presetMs: 5000 },
  ]);
  const rungC = makeRung(project, 3, '延时到达，点亮停止完成指示', [
    { kind: 'NO', address: timerT },
    { kind: 'COIL', address: doneY },
  ]);

  const variables: Variable[] = [
    makeVariable(startX, '传送带启动按钮', { comment: '新增：传送带工位启动' }),
    makeVariable(stopX, '传送带停止按钮（常闭）', { value: true, comment: '新增：常闭接线，未按下为 1' }),
    makeVariable(motorY, '传送带电机', { comment: '新增：传送带驱动输出' }),
    makeVariable(doneY, '延时停止完成指示', { remoteState: 'readonly', comment: '新增：T1 到达后点亮' }),
    makeVariable(timerT, '传送带延时停止', { type: 'TIMER', value: 0, presetMs: 5000, monitored: true, comment: '新增：5s 延时' }),
  ];

  const diff = createDiff({
    title: `插入传送带延时停止（R${startIndex + 1}–R${startIndex + 3}）+ ${variables.length} 个变量声明`,
    summary: `在 R${startIndex} 之后插入 3 条梯级，并新增 ${variables
      .map((variable) => variable.address)
      .join('/')} 五个变量；应用后左窗口显示新增梯级。`,
    source: 'ai',
    project,
    ops: [
      { type: 'insert-rung', rung: rungA, atIndex: startIndex },
      { type: 'insert-rung', rung: rungB, atIndex: startIndex + 1 },
      { type: 'insert-rung', rung: rungC, atIndex: startIndex + 2 },
      ...variables.map((variable) => ({ type: 'add-variable' as const, variable })),
    ],
  });

  const code: CodeCard = {
    id: createId('card'),
    cardType: 'code',
    createdAt: nowIso(),
    applyState: 'idle',
    title: `ST · 新增 ${3} 条梯级`,
    language: 'st',
    convertible: true,
    code: [
      `(* ===== 新增段：传送带延时停止，插入到 R${startIndex} 之后 ===== *)`,
      `(* 新增变量声明：${startX} 启动 / ${stopX} 停止（常闭） / ${motorY} 电机 / ${timerT} 延时 5s / ${doneY} 完成指示 *)`,
      '',
      generateStForRungs([rungA, rungB, rungC], startIndex, new Set([timerT])),
    ].join('\n'),
  };

  const predict: PredictCard = {
    id: createId('card'),
    cardType: 'predict',
    createdAt: nowIso(),
    applyState: 'idle',
    mode: 'next-rung',
    title: `建议在 R${startIndex} 之后新增 3 条梯级，并声明 5 个变量`,
    rungSuggestion: rungA,
    variableSuggestion: variables[0],
    rationale: `R${startIndex + 1} 用 ${startX}/${stopX} 串出启动停止，并串入 NC ${timerT} 实现延时切断；R${startIndex + 2} 让 ${timerT} 在启动信号保持时计 5s；R${startIndex + 3} 用完成位点亮 ${doneY}。新地址均避开现有地址，不会产生双线圈或地址冲突。`,
    diff,
  };

  const reply = [
    `可以。左窗口现在是${project.rungs.length}梯级项目，${project.variables
      .slice(0, 6)
      .map((variable) => variable.address)
      .join('/')} 已被占用，我避开这些地址：用新增的 ${startX}/${stopX} 做启动停止、${motorY} 做传送带电机、${timerT} 做 5s 延时、${doneY} 做完成指示，插到 R${startIndex} 之后，变成 R${startIndex + 1}–R${startIndex + 3}。`,
    '',
    `三段逻辑：${startX} 启动 ${motorY}；${startX} 保持 5s 后 ${timerT} 到达，R${startIndex + 1} 里的 NC ${timerT} 断开 ${motorY}，实现延时停止；${doneY} 点亮表示延时已到。要重新启动，先把 ${startX} 点回 0（或按 ${stopX} 停止）让 ${timerT} 复位。`,
    '',
    '这是新增内容，我会先给 Diff 预览：左边当前项目、右边应用后，3 条梯级和 5 个变量逐条勾选，你点「应用」才会插入左窗口。',
  ].join('\n');

  return { reply, cards: [code, predict] };
}

/* ============================ 预测下一梯级 ============================ */

export function buildPredictReply(payload: AIContextPayload): DemoReply {
  const project = projectFromPayload(payload);
  const unused = project.variables.find(
    (variable) =>
      variable.type === 'BOOL' &&
      !project.rungs.some((rung) => rung.elements.some((element) => element.address === variable.address)),
  );
  const source = coilAddresses(project)[0] ?? project.variables.find((variable) => variable.area === 'Y')?.address ?? 'Y0';
  const targetAddress = unused?.address ?? nextAddress(project, 'M');
  const targetVariable = unused ?? makeVariable(targetAddress, `${targetAddress} AI 建议标志`, {
    comment: 'AI 预测：用于标记运行状态，供后续梯级复用',
  });

  const rung = makeRung(project, 1, `${source} 得电后置位 ${targetAddress}「${targetVariable.name}」`, [
    { kind: 'NO', address: source },
    { kind: 'COIL', address: targetAddress },
  ]);

  const ops = [
    { type: 'insert-rung' as const, rung, atIndex: project.rungs.length },
    ...(unused ? [] : [{ type: 'add-variable' as const, variable: targetVariable }]),
  ];
  const diff: AIDiff = createDiff({
    title: `新增梯级 R${project.rungs.length + 1}：${source} → ${targetAddress}`,
    summary: `用一条梯级把 ${source} 的状态映射到 ${targetAddress}「${targetVariable.name}」，供变量表监控或后续梯级复用。`,
    source: 'ai',
    project,
    ops,
  });

  const card: PredictCard = {
    id: createId('card'),
    cardType: 'predict',
    createdAt: nowIso(),
    applyState: 'idle',
    mode: 'next-rung',
    title: `建议新增梯级 R${project.rungs.length + 1}：NO ${source} → COIL ${targetAddress}`,
    rungSuggestion: rung,
    variableSuggestion: unused ? undefined : targetVariable,
    rationale: unused
      ? `${targetAddress}「${targetVariable.name}」已在变量表声明但没有任何梯级使用，用它承接 ${source} 的状态既能消掉孤立变量，也不新增地址。`
      : `现有变量表没有空闲的内部标志，建议新增 ${targetAddress} 作为运行标志；应用时会在同一次 Diff 里声明变量。`,
    diff,
  };

  const reply = [
    `按当前 ${project.rungs.length} 条梯级的结构，下一梯级最自然的是把 ${source} 的运行状态映射到一个内部标志。`,
    '',
    unused
      ? `变量表里 ${targetAddress}「${targetVariable.name}」已声明但一直没用，正好用它。`
      : `变量表没有空闲的 M 位，我建议新增 ${targetAddress} 并同时声明变量。`,
    '',
    '这条改动同样会先走 Diff 预览，确认后才会写入左窗口。',
  ].join('\n');

  return { reply, cards: [card] };
}

/* ============================ 逻辑检查 / Bug 诊断 ============================ */

export function buildLintReply(payload: AIContextPayload, mode: 'lint' | 'diagnose'): DemoReply {
  const project = projectFromPayload(payload);
  const issues = runProjectRules(project, payload.simSnapshot?.values);
  const counts = countBySeverity(issues);

  if (issues.length === 0) {
    const card: DiagnosisCard = {
      id: createId('card'),
      cardType: 'diagnosis',
      createdAt: nowIso(),
      applyState: 'idle',
      level: 'info',
      rungIndex: null,
      title: '规则引擎检查通过：未发现结构性缺陷',
      reason: `已用 ${project.rungs.length} 条梯级 / ${project.variables.length} 个变量跑完 7 条内置规则（双线圈、缺互锁、未定义地址、重复地址、定时器未复位、类型不匹配、死逻辑），没有命中。`,
      suggestion: '如果现场表现与逻辑不符，请切到「为什么某个输出不亮」这类运行态提问，我会抓仿真快照逐项核对。',
    };
    return {
      reply: [
        `我跑完了全部 7 条规则，当前 ${project.rungs.length} 条梯级 / ${project.variables.length} 个变量没有结构性缺陷。`,
        '',
        '想验证运行态是否符合预期，可以直接问「为什么 X0 按下后 Y0 不亮」这类问题，我会引用真实扫描值逐条排查。',
      ].join('\n'),
      cards: [card],
    };
  }

  const cards = issues.slice(0, 3).map((issue) => ruleIssueToCard(issue, project));
  const first = issues[0];
  const lines = [
    mode === 'diagnose'
      ? `这段程序能跑，但有 ${issues.length} 条问题（${counts.error} error / ${counts.warning} warning），我按梯级排好了：`
      : `逻辑检查完成：${counts.error} 个 error / ${counts.warning} 个 warning，最严重的一条在 R${first.rungIndex ?? '?' }。`,
    '',
    ...issues.slice(0, 3).map((issue, index) => `${index + 1}. **${issue.title}**（R${issue.rungIndex ?? '—'}）${issue.description}`),
    '',
    '每条都带修复入口；可以逐条点「一键修复」，确认 Diff 后才会写回项目。',
  ];
  return { reply: lines.join('\n'), cards };
}

/* ============================ 远程控制建议 ============================ */

export function buildRemoteAdviceReply(payload: AIContextPayload): DemoReply {
  const project = projectFromPayload(payload);
  const values = simValues(project, payload);
  const writable = project.variables.filter((variable) => variable.remoteState === 'writable').slice(0, 6);
  const refs: SimRef[] = writable.map((variable) => ({
    address: variable.address,
    name: variable.name,
    area: (variable.area === 'T' ? 'T' : variable.area === 'M' ? 'M' : variable.area === 'Y' ? 'Y' : 'X') as SimRef['area'],
    value: valueOf(values, variable.address),
    key: variable.area === 'X',
  }));

  const steps: SimCheckStep[] = refs.slice(0, 5).map((ref, index) => ({
    step: index + 1,
    address: ref.address,
    value: ref.value,
    verdict: index === 0 ? 'pass' : 'check',
    note:
      index === 0
        ? `先在手机上点动 ${ref.address}，确认电脑端变量表同拍闪烁`
        : `观察 ${ref.address} 是否在下一个扫描周期跟随变化（周期 ${payload.simSnapshot?.cycleMs ?? 100}ms）`,
  }));

  const card: SimExplainCard = {
    id: createId('card'),
    cardType: 'sim-explain',
    createdAt: nowIso(),
    applyState: 'idle',
    title: '远程控制建议：先只读观察，再点动输入，急停留在电脑端',
    refs,
    conclusion: `当前可远程写入 ${writable.length} 个地址（${
      writable.map((variable) => variable.address).join('/') || '无'
    }）。建议顺序：只读观察 → 点动 X 输入 → 观察 Y 输出 → 需要时急停（急停只在电脑端解除）。`,
    snapshot: {
      scanCount: payload.simSnapshot?.scanCount ?? 0,
      cycleMs: payload.simSnapshot?.cycleMs ?? 100,
      status: payload.simSnapshot?.status ?? 'idle',
      capturedAt: nowIso(),
    },
    checkOrder: steps,
  };

  return {
    reply: [
      `按当前变量表的远程权限，可写的是 ${writable.map((variable) => variable.address).join('、') || '（无）'}，Y 区输出和 T 区定时器只读。`,
      '',
      '建议的远程演示顺序：① 手机先只读看 1 个扫描周期，确认两端变量表一致；② 点动 X 输入（点一下切换，别长时间保持）；③ 在电脑端确认对应 Y 输出吸合；④ 结束时点 X 停止或复位，急停只允许在电脑端解除。',
      '',
      '现场安全边界：远程只能改动 I/O 映像，不能改梯形图、不能强制 Y 输出、不能解除急停；每次写入都会进审计日志。',
    ].join('\n'),
    cards: [card],
  };
}

/* ============================ 转梯形图 / 兜底 ============================ */

export function buildToLadderReply(payload: AIContextPayload): DemoReply {
  const project = projectFromPayload(payload);
  const description = project.rungs.map((rung, index) => describeRungLine(rung, index)).join('\n');
  const card: CodeCard = {
    id: createId('card'),
    cardType: 'code',
    createdAt: nowIso(),
    applyState: 'idle',
    title: `梯形图描述 · ${project.rungs.length} 梯级`,
    language: 'ladder-desc',
    code: description || '（当前项目没有梯级）',
    convertible: false,
  };
  return {
    reply: [
      `当前项目本身就是梯形图，我把它逐梯级描述出来，方便和 ST 逐行对照：`,
      '',
      description || '（当前项目没有梯级）',
      '',
      '如果要反向生成，请在代码卡上点「转梯形图」；要让 AI 真正改动左窗口，请用诊断卡的「一键修复」或预测卡的「采纳」，都会先弹 Diff。',
    ].join('\n'),
    cards: [card],
  };
}

export function buildFallbackReply(payload: AIContextPayload, text: string): DemoReply {
  const project = projectFromPayload(payload);
  const issues = runProjectRules(project, payload.simSnapshot?.values);
  if (issues.length > 0) return buildLintReply(payload, 'diagnose');

  const outputs = coilAddresses(project);
  const timers = project.variables.filter((variable) => variable.type === 'TIMER');
  const card: DiagnosisCard = {
    id: createId('card'),
    cardType: 'diagnosis',
    createdAt: nowIso(),
    applyState: 'idle',
    level: 'info',
    rungIndex: null,
    title: `已读取当前项目：${project.rungs.length} 梯级 / ${project.variables.length} 变量`,
    reason: `输出地址有 ${outputs.join('、') || '无'}；定时器 ${timers.map((variable) => variable.address).join('、') || '无'}。关于「${text.slice(0, 40)}」，演示模式没有命中预置剧本，这里给出结构摘要。`,
    suggestion: '可以试试：生成 ST 代码 / 逻辑检查 / 为什么 Y0 不亮 / 预测下一梯级 / 生成传送带延时停止程序。',
  };
  return {
    reply: [
      `我读到了当前项目（${project.rungs.length} 条梯级 / ${project.variables.length} 个变量），但「${text.slice(0, 40)}」没有命中内置演示剧本。`,
      '',
      `结构摘要：输出 ${outputs.join('、') || '无'}；定时器 ${timers.map((variable) => variable.address).join('、') || '无'}。`,
      '',
      '可以点上面的快捷指令，或问我「为什么 Y0 不亮」「检查这个程序有什么问题」「生成传送带延时停止程序」。',
    ].join('\n'),
    cards: [card],
  };
}

/* ============================ 入口 ============================ */

const INTENT_BY_TEXT: Array<{ pattern: RegExp; intent: AIIntent }> = [
  { pattern: /不亮|不输出|没输出|不动作|为什么.*[XYMT]\d|为什么不/i, intent: 'diagnose' },
  { pattern: /传送带|延时停止|插入左窗口|新增段/i, intent: 'predict' },
  { pattern: /转成\s*ST|生成\s*ST|ST\s*代码|结构化文本|转成代码/i, intent: 'gen-st' },
  { pattern: /互锁|检查|规则|lint|校验/i, intent: 'lint' },
  { pattern: /下一梯级|下一条梯级|预测|补充什么|下一步/i, intent: 'predict' },
  { pattern: /远程|手机|扫码|配对/i, intent: 'remote-advice' },
  { pattern: /梯形图/i, intent: 'to-ladder' },
];

export function inferIntent(text: string, fallback: AIIntent): AIIntent {
  for (const entry of INTENT_BY_TEXT) {
    if (entry.pattern.test(text)) return entry.intent;
  }
  return fallback;
}

/** 按 intent + 关键词匹配剧本；保证任何输入都有回复与至少一张卡片 */
export function respondWithScripts(req: AIRequest): DemoReply {
  const intent = inferIntent(req.text, req.intent);
  const text = req.text;

  if (intent === 'gen-st') return buildStReply(req.context);
  if (intent === 'to-ladder') return buildToLadderReply(req.context);
  if (intent === 'lint' || intent === 'diagnose') {
    const explain = buildSimExplainReply(req.context, text);
    if (explain && /不亮|不输出|没输出|不动作|为什么/i.test(text)) return explain;
    if (/传送带|延时停止|插入左窗口/i.test(text)) return buildConveyorReply(req.context);
    return buildLintReply(req.context, intent === 'diagnose' ? 'diagnose' : 'lint');
  }
  if (intent === 'predict') {
    if (/传送带|延时停止|插入左窗口|新增段/i.test(text)) return buildConveyorReply(req.context);
    return buildPredictReply(req.context);
  }
  if (intent === 'remote-advice') return buildRemoteAdviceReply(req.context);

  const explain = buildSimExplainReply(req.context, text);
  if (explain && /不亮|不输出|没输出|不动作|为什么/i.test(text)) return explain;
  return buildFallbackReply(req.context, text);
}
