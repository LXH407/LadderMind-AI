/**
 * 多 POU / 功能块（v3）检查：编译期 + 运行期断言。
 * 由 `scripts/compiler-check.mjs` 打包 `compile.test.ts` 时一并执行。
 *
 * 覆盖：
 * 1. 自定义 FB 模板（两个实例）编译通过、实例路径 / 偏移 / 嵌套实例正确；
 * 2. 同一 FB 两个实例状态互不干扰（运行期）；
 * 3. VAR_TEMP 每次调用清零（运行期）；
 * 4. 多个 PROGRAM 按项目顺序执行（运行期）；
 * 5. 递归 / 实例嵌套环编译期报错（E6003）、调用深度超限报错（E6002）；
 * 6. 未定义实例 / 类型不匹配的诊断码（E6009 / E6010 / E6016）；
 * 7. 性能：64 梯级 + 20 个 FB 实例的扫描与编译耗时。
 */
import type { LadderProject, LocalVariable, Pou, Rung } from '../../types';
import { buildProject } from '../../templates';
import { buildFbMotorRevProject } from '../../templates/fbMotorRev';
import { withPous } from '../../project/pous';
import { compileProject } from '..';
import { prepareProgram, runVm, type VmProgram, type VmScanInput } from '../../engine/vm';
import { INPUT_COUNT, OUTPUT_COUNT, INTERNAL_COUNT } from '../../engine/memory';

export interface PouAssertion {
  name: string;
  passed: boolean;
  detail: string;
}

function rung(id: string, order: number, elements: Rung['elements'], comment = ''): Rung {
  return { id, order, comment: comment || `梯级 ${order}`, elements };
}

function local(name: string, section: LocalVariable['section'], type: string, initial?: boolean | number): LocalVariable {
  return { id: `v-${name}-${section}`, name, section, type, initial };
}

/** 运行 N 次扫描，返回最后一次结果 + 输出历史 */
function runScans(
  program: VmProgram,
  scans: boolean[][],
  options: { stepMs?: number; trace?: boolean } = {},
) {
  let prev: VmScanInput = {
    inputs: new Array(INPUT_COUNT).fill(false),
    prevOutputs: new Array(OUTPUT_COUNT).fill(false),
    prevInternal: new Array(INTERNAL_COUNT).fill(false),
    prevTimers: [],
    prevCounters: [],
    prevPids: [],
    prevWords: { IW: [], QW: [], MW: [] },
    prevFbFields: undefined,
    stepMs: options.stepMs ?? 100,
    trace: options.trace,
  };
  let outcome = runVm(program, prev);
  const history = [outcome];
  for (let index = 0; index < scans.length; index += 1) {
    const inputs = new Array(INPUT_COUNT).fill(false);
    scans[index].forEach((value, inputIndex) => {
      if (value) inputs[inputIndex] = true;
    });
    prev = {
      ...prev,
      inputs,
      prevOutputs: outcome.outputs,
      prevInternal: outcome.internal,
      prevTimers: [],
      prevCounters: [],
      prevPids: outcome.pids,
      prevWords: outcome.words,
      prevFbFields: outcome.fbFields,
    };
    // 定时器 / 计数器快照要有地址，这里从 outcome 恢复
    prev.prevTimers = Object.entries(outcome.timers).map(([address, memory]) => ({
      address,
      elementId: '',
      kind: memory.kind,
      presetMs: memory.presetMs,
      elapsedMs: memory.elapsedMs,
      remainMs: Math.max(0, memory.presetMs - memory.elapsedMs),
      done: memory.done,
      timing: Boolean(memory.active),
      lastInput: Boolean(memory.lastInput),
      reset: Boolean(memory.reset),
    }));
    prev.prevCounters = Object.entries(outcome.counters).map(([address, memory]) => ({
      address,
      elementId: '',
      preset: memory.preset,
      current: memory.current,
      done: memory.done,
      lastCU: memory.lastCU,
      lastCD: memory.lastCD,
    }));
    outcome = runVm(program, prev);
    history.push(outcome);
  }
  return { outcome, history };
}

interface VariableSeed {
  address: string;
  name: string;
  monitored?: boolean;
}

/** 构造一个最小项目：MAIN + 若干 POU */
function projectWith(pous: Pou[], variables: VariableSeed[]): LadderProject {
  const main = pous[0];
  const base = buildProject({
    id: 'pou-check',
    templateId: 'pou-check',
    name: 'pou-check',
    description: '多 POU 检查夹具',
    rungs: main.rungs,
    variables,
  });
  return withPous(base, [{ ...main, rungs: main.rungs }, ...pous.slice(1)]);
}

function callElement(id: string, instance: string, fbType: string, inputs: Record<string, string>, outputs: Record<string, string>) {
  return { id, kind: 'CALL' as const, address: '', call: { instance, fbType, inputs, outputs } };
}

export function runPouChecks(): PouAssertion[] {
  const assertions: PouAssertion[] = [];
  const check = (name: string, passed: boolean, detail: string) => assertions.push({ name, passed, detail });

  /* ---------------- 1. 模板：FB 双实例编译 + 实例区 ---------------- */
  const template = buildFbMotorRevProject();
  const compiled = compileProject(template);
  const errors = compiled.errors.filter((error) => error.severity === 'error');
  check(
    'FB 双实例模板编译 0 error',
    errors.length === 0,
    errors.length === 0
      ? `诊断 ${compiled.errors.length} 条（含 warning），POU ${compiled.stats.pouCount} 个，指令 ${compiled.stats.instrCount} 条`
      : errors.map((error) => `${error.code}:${error.message}`).join('；'),
  );

  const fbInstances = compiled.memoryMap.instances.filter((instance) => instance.area === 'FB');
  const motorA = fbInstances.find((instance) => instance.path === 'MAIN.motorA');
  const motorB = fbInstances.find((instance) => instance.path === 'MAIN.motorB');
  const revDelayA = fbInstances.find((instance) => instance.path === 'MAIN.motorA.revDelay');
  check(
    '实例区按实例路径分配（MAIN.motorA / MAIN.motorB / 嵌套 revDelay）',
    Boolean(motorA && motorB && revDelayA),
    fbInstances.map((instance) => `${instance.path}@${instance.byteOffset}B/${instance.sizeBytes}B`).join('，'),
  );
  check(
    '同一 FB 两实例字段块不重叠且偏移正确',
    Boolean(
      motorA &&
        motorB &&
        motorA.baseField === 0 &&
        motorB &&
        motorB.baseField === (motorA.sizeBytes / 16) &&
        motorA.sizeBytes === motorB.sizeBytes &&
        revDelayA &&
        revDelayA.baseField === motorA.baseField + 6,
    ),
    motorA && motorB && revDelayA
      ? `motorA base=${motorA.baseField} size=${motorA.sizeBytes}B；motorB base=${motorB.baseField} size=${motorB.sizeBytes}B；revDelay(A) base=${revDelayA.baseField}`
      : '实例缺失',
  );
  check(
    '实例区计入内存映射 FB 分区',
    compiled.memoryMap.sections.some((section) => section.area === 'FB' && section.byteLength > 0) &&
      compiled.memoryMap.fbBytes > 0,
    `FB 分区 ${compiled.memoryMap.fbBytes}B / fbInstances=${compiled.stats.fbInstances} / fbFields=${compiled.stats.fbFields}`,
  );
  check(
    '交叉引用带 POU 维度（跨 POU 可追溯）',
    compiled.crossRef.every((entry) => entry.pouIds.length >= 1) &&
      compiled.crossRef.some((entry) => entry.pouIds.length >= 1 && entry.reads.some((ref) => ref.pouName === 'MAIN')),
    `条目 ${compiled.crossRef.length} 个，其中带 POU 的 ${compiled.crossRef.filter((entry) => entry.pouIds.length > 0).length} 个`,
  );
  check(
    '指令表可按 POU 过滤（每行带 pouName）',
    compiled.listing.lines.filter((line) => line.kind === 'instr').every((line) => Boolean(line.pouName)) &&
      new Set(compiled.listing.lines.map((line) => line.pouName)).size >= 2,
    `POU 集合 ${[...new Set(compiled.listing.lines.map((line) => line.pouName))].join(',')}`,
  );

  /* ---------------- 2. 运行期：两个实例互不干扰 ---------------- */
  const program = prepareProgram(compiled);
  if (!program) {
    check('FB 模板可执行程序构建成功', false, 'prepareProgram 返回 null');
  } else {
    // X0 = A 正转；X3 = B 正转；X2 = A 停止
    const { history } = runScans(program, [
      [true, false, false, true, false, false], // A 正转 + B 正转
      [false, true, false, true, false, false], // A 按反转（需要 0.5s 延时）
      [false, true, false, true, false, false],
      [false, true, false, true, false, false],
      [false, true, false, true, false, false],
      [false, true, false, true, false, false],
      [false, true, false, true, false, false],
      [false, false, true, true, false, false], // A 停止（B 保持）
    ]);
    const afterStart = history[1];
    const afterReverse = history[6];
    const afterStop = history[8];
    check(
      'A 正转启动只影响 motorA（Y0=1，Y2=0→1 各自独立）',
      Boolean(afterStart.outputs[0]) && Boolean(afterStart.outputs[2]),
      `Y0=${afterStart.outputs[0]} / Y1=${afterStart.outputs[1]} / Y2=${afterStart.outputs[2]} / Y3=${afterStart.outputs[3]}`,
    );
    check(
      'A 反转延时到并互锁正转（Y1=1、Y0=0），B 不受影响（Y2=1）',
      Boolean(afterReverse.outputs[1]) && !afterReverse.outputs[0] && Boolean(afterReverse.outputs[2]),
      `Y0=${afterReverse.outputs[0]} / Y1=${afterReverse.outputs[1]} / Y2=${afterReverse.outputs[2]} / Y3=${afterReverse.outputs[3]}`,
    );
    check(
      '停 A 后 A 输出全灭、B 仍在运行（实例状态隔离）',
      !afterStop.outputs[0] && !afterStop.outputs[1] && Boolean(afterStop.outputs[2]),
      `Y0=${afterStop.outputs[0]} / Y1=${afterStop.outputs[1]} / Y2=${afterStop.outputs[2]} / Y3=${afterStop.outputs[3]}`,
    );
    check(
      '实例区字段跨扫描保持（fbFields 长度与实例区一致）',
      Array.isArray(afterStop.fbFields) && afterStop.fbFields.length * 16 === compiled.memoryMap.fbBytes,
      `fbFields=${afterStop.fbFields.length} / 实例区 ${compiled.memoryMap.fbBytes}B`,
    );

    /* ------------ 3. VAR_TEMP 每次调用清零 ------------ */
    const tempFb: Pou = {
      id: 'pou:FB_TempProbe',
      name: 'FB_TempProbe',
      kind: 'FUNCTION_BLOCK',
      variables: [
        local('in', 'VAR_INPUT', 'BOOL'),
        local('n', 'VAR_TEMP', 'INT'),
        local('out', 'VAR_OUTPUT', 'INT'),
      ],
      rungs: [
        rung('tp-r1', 1, [
          { id: 'tp-r1-e1', kind: 'NO', address: 'in' },
          { id: 'tp-r1-e2', kind: 'MATH', address: '', math: { op: 'ADD', dst: 'out', a: 'n', b: '1' } },
        ]),
        rung('tp-r2', 2, [
          { id: 'tp-r2-e1', kind: 'NO', address: 'in' },
          { id: 'tp-r2-e2', kind: 'MATH', address: '', math: { op: 'ADD', dst: 'n', a: 'n', b: '1' } },
        ]),
      ],
    };
    const tempMain: Pou = {
      id: 'pou:MAIN',
      name: 'MAIN',
      kind: 'PROGRAM',
      variables: [local('probe', 'VAR', 'FB_TempProbe')],
      rungs: [rung('tm-r1', 1, [callElement('tm-r1-e1', 'probe', 'FB_TempProbe', { in: 'X0' }, { out: 'MW0' })])],
    };
    const tempProject = projectWith([tempMain, tempFb], [
      { address: 'X0', name: '使能' },
      { address: 'MW0', name: '输出值' },
    ]);
    const tempCompiled = compileProject(tempProject);
    const tempErrors = tempCompiled.errors.filter((error) => error.severity === 'error');
    check(
      'VAR_TEMP 夹具编译 0 error',
      tempErrors.length === 0,
      tempErrors.map((error) => `${error.code}:${error.message}`).join('；') || `诊断 ${tempCompiled.errors.length} 条`,
    );
    const tempProgram = prepareProgram(tempCompiled);
    if (tempProgram) {
      const { history } = runScans(tempProgram, [[true], [true], [true]]);
      // history[0] 是使能前的预扫描，只看使能后的 3 次扫描
      const values = history.slice(1).map((entry) => entry.words.MW[0]);
      check(
        'VAR_TEMP 每次调用重新初始化（n 始终从 0 开始，输出恒为 1）',
        values.every((value) => value === 1),
        `3 次扫描的 MW0 = ${values.join(' / ')}（若未清零会递增 1/2/3/4）`,
      );
    }

    /* ------------ 4. 多 PROGRAM 顺序执行 ------------ */
    const second: Pou = {
      id: 'pou:PROG2',
      name: 'PROG2',
      kind: 'PROGRAM',
      variables: [],
      rungs: [
        rung('p2-r1', 1, [
          { id: 'p2-r1-e1', kind: 'NO', address: 'M0' },
          { id: 'p2-r1-e2', kind: 'MATH', address: '', math: { op: 'MOV', dst: 'MW1', a: 'MW0', b: '' } },
        ]),
        rung('p2-r2', 2, [
          { id: 'p2-r2-e1', kind: 'NO', address: 'M0' },
          { id: 'p2-r2-e2', kind: 'MATH', address: '', math: { op: 'MOV', dst: 'MW2', a: '1', b: '' } },
        ]),
      ],
    };
    const orderMain: Pou = {
      id: 'pou:MAIN',
      name: 'MAIN',
      kind: 'PROGRAM',
      variables: [],
      rungs: [
        rung('om-r1', 1, [
          { id: 'om-r1-e1', kind: 'NO', address: 'X0' },
          { id: 'om-r1-e2', kind: 'MATH', address: '', math: { op: 'MOV', dst: 'MW0', a: '7', b: '' } },
        ]),
        rung('om-r2', 2, [
          { id: 'om-r2-e1', kind: 'NO', address: 'X0' },
          { id: 'om-r2-e2', kind: 'COIL', address: 'M0' },
        ]),
      ],
    };
    const orderProject = projectWith([orderMain, second], [
      { address: 'X0', name: '使能' },
      { address: 'M0', name: '中间标志' },
      { address: 'MW0', name: 'MAIN 写入' },
      { address: 'MW1', name: 'PROG2 读取' },
      { address: 'MW2', name: 'PROG2 写入' },
    ]);
    const orderCompiled = compileProject(orderProject);
    const orderErrors = orderCompiled.errors.filter((error) => error.severity === 'error');
    check(
      '多 PROGRAM 夹具编译 0 error',
      orderErrors.length === 0,
      orderErrors.map((error) => `${error.code}:${error.message}`).join('；') || `POU ${orderCompiled.stats.pouCount} 个`,
    );
    const orderProgram = prepareProgram(orderCompiled);
    if (orderProgram) {
      const { outcome } = runScans(orderProgram, [[true]]);
      check(
        '多个 PROGRAM 按项目顺序执行（MAIN 先写 MW0，PROG2 读到 7）',
        outcome.words.MW[1] === 7 && outcome.words.MW[0] === 7 && outcome.words.MW[2] === 1,
        `MW0=${outcome.words.MW[0]} / MW1=${outcome.words.MW[1]} / MW2=${outcome.words.MW[2]}（若顺序相反 MW1 会是 0）`,
      );
    }
  }

  /* ---------------- 5. 递归 / 深度 / 诊断码 ---------------- */
  const selfFb: Pou = {
    id: 'pou:FB_Self',
    name: 'FB_Self',
    kind: 'FUNCTION_BLOCK',
    variables: [local('self', 'VAR', 'FB_Self')],
    rungs: [rung('sf-r1', 1, [{ id: 'sf-r1-e1', kind: 'COIL', address: 'self' }])],
  };
  const selfMain: Pou = {
    id: 'pou:MAIN',
    name: 'MAIN',
    kind: 'PROGRAM',
    variables: [local('s', 'VAR', 'FB_Self')],
    rungs: [rung('sm-r1', 1, [callElement('sm-r1-e1', 's', 'FB_Self', {}, {})])],
  };
  const selfCompiled = compileProject(projectWith([selfMain, selfFb], [{ address: 'X0', name: 'x' }]));
  const selfCodes = selfCompiled.errors.map((error) => error.code);
  check(
    '递归实例（FB 内含自身实例）编译期报错 E6003',
    selfCodes.includes('E6003'),
    `诊断码 ${selfCodes.join(',') || '无'}；${selfCompiled.errors.map((error) => error.message).join('；')}`,
  );

  // 17 层链 → 静态调用深度 18 > 16
  const chain: Pou[] = [];
  const CHAIN = 17;
  for (let index = 1; index <= CHAIN; index += 1) {
    const next = index < CHAIN ? `FB_C${index + 1}` : '';
    chain.push({
      id: `pou:FB_C${index}`,
      name: `FB_C${index}`,
      kind: 'FUNCTION_BLOCK',
      variables: next ? [local('next', 'VAR', next)] : [local('done', 'VAR_OUTPUT', 'BOOL')],
      rungs: [
        next
          ? rung(`c${index}-r1`, 1, [callElement(`c${index}-e1`, 'next', next, {}, {})])
          : rung(`c${index}-r1`, 1, [
              { id: `c${index}-e1`, kind: 'NO', address: 'X0' },
              { id: `c${index}-e2`, kind: 'COIL', address: 'done' },
            ]),
      ],
    });
  }
  const deepMain: Pou = {
    id: 'pou:MAIN',
    name: 'MAIN',
    kind: 'PROGRAM',
    variables: [local('head', 'VAR', 'FB_C1')],
    rungs: [rung('dm-r1', 1, [callElement('dm-r1-e1', 'head', 'FB_C1', {}, {})])],
  };
  const deepCompiled = compileProject(projectWith([deepMain, ...chain], [{ address: 'X0', name: 'x' }]));
  const depthError = deepCompiled.errors.find((error) => error.code === 'E6002');
  check(
    `调用深度超过 16 层编译期报错 E6002（链长 ${CHAIN + 1}）`,
    Boolean(depthError),
    depthError?.message ?? `诊断码 ${deepCompiled.errors.map((error) => error.code).join(',') || '无'}`,
  );

  // 未声明实例 / 类型不匹配 / 实例当触点
  const badMain: Pou = {
    id: 'pou:MAIN',
    name: 'MAIN',
    kind: 'PROGRAM',
    variables: [local('timer1', 'VAR', 'TON')],
    rungs: [
      rung('bad-r1', 1, [callElement('bad-r1-e1', 'missing', 'TON', {}, {})]),
      rung('bad-r2', 2, [callElement('bad-r2-e1', 'timer1', 'CTU', {}, {})]),
      rung('bad-r3', 3, [
        { id: 'bad-r3-e1', kind: 'NO', address: 'timer1' },
        { id: 'bad-r3-e2', kind: 'COIL', address: 'Y0' },
      ]),
    ],
  };
  const badCompiled = compileProject(
    projectWith([badMain], [
      { address: 'Y0', name: '输出' },
    ]),
  );
  const badCodes = new Set(badCompiled.errors.map((error) => error.code));
  check(
    '未声明实例 / 类型不匹配 / 实例当触点分别报 E6009 / E6010 / E6016',
    badCodes.has('E6009') && badCodes.has('E6010') && badCodes.has('E6016'),
    `诊断码 ${[...badCodes].join(',')}`,
  );

  /* ---------------- 6. 性能：64 梯级 + 20 个 FB 实例 ---------------- */
  const perfFb: Pou = {
    id: 'pou:FB_Tiny',
    name: 'FB_Tiny',
    kind: 'FUNCTION_BLOCK',
    variables: [local('in', 'VAR_INPUT', 'BOOL'), local('out', 'VAR_OUTPUT', 'BOOL'), local('timer', 'VAR', 'TON')],
    rungs: [
      rung('tiny-r1', 1, [callElement('tiny-r1-e1', 'timer', 'TON', { IN: 'in', PT: '100' }, { Q: 'ready', ET: '' })]),
      rung('tiny-r2', 2, [
        { id: 'tiny-r2-e1', kind: 'NO', address: 'in' },
        { id: 'tiny-r2-e2', kind: 'COIL', address: 'out' },
      ]),
    ],
  };
  // 补一个 VAR 声明（ready），保证引脚可绑定
  perfFb.variables.push(local('ready', 'VAR', 'BOOL'));

  const PERF_INSTANCES = 20;
  const instances = Array.from({ length: PERF_INSTANCES }, (_, index) => local(`motor${index + 1}`, 'VAR', 'FB_Tiny'));
  const perfMain: Pou = {
    id: 'pou:MAIN',
    name: 'MAIN',
    kind: 'PROGRAM',
    variables: instances,
    rungs: Array.from({ length: 64 }, (_, index) => {
      const instance = `motor${(index % PERF_INSTANCES) + 1}`;
      return rung(`perf-r${index + 1}`, index + 1, [
        { id: `perf-r${index + 1}-e1`, kind: 'NO', address: `X${index % 8}` },
        callElement(`perf-r${index + 1}-e2`, instance, 'FB_Tiny', { in: `X${(index + 1) % 8}` }, { out: `Y${index % 8}` }),
      ]);
    }),
  };
  const perfProject = projectWith(
    [perfMain, perfFb],
    Array.from({ length: 16 }, (_, index) =>
      index < 8 ? { address: `X${index}`, name: `输入 ${index}` } : { address: `Y${index - 8}`, name: `输出 ${index - 8}` },
    ),
  );

  const compileSamples: number[] = [];
  for (let index = 0; index < 5; index += 1) {
    const start = performance.now();
    compileProject(perfProject);
    compileSamples.push(performance.now() - start);
  }
  const compiledPerf = compileProject(perfProject);
  const perfErrors = compiledPerf.errors.filter((error) => error.severity === 'error');
  check(
    '性能夹具（64 梯级 + 20 FB 实例）编译 0 error',
    perfErrors.length === 0,
    perfErrors.map((error) => `${error.code}:${error.message}`).join('；') || `指令 ${compiledPerf.stats.instrCount} 条 / FB 实例 ${compiledPerf.stats.fbInstances} 个`,
  );
  const compileAvg = compileSamples.reduce((sum, value) => sum + value, 0) / compileSamples.length;
  const compileSorted = [...compileSamples].sort((a, b) => a - b);
  const compileP95 = compileSorted[Math.floor(compileSorted.length * 0.95)];
  check(
    '编译耗时 ≤ 50ms（64 梯级 + 20 FB 实例）',
    compileAvg <= 50 && compileP95 <= 50,
    `avg ${compileAvg.toFixed(2)}ms / p95 ${compileP95.toFixed(2)}ms / max ${compileSorted[compileSorted.length - 1].toFixed(2)}ms`,
  );

  const perfProgram = prepareProgram(compiledPerf);
  if (perfProgram) {
    const scanSamples: number[] = [];
    const { outcome } = runScans(perfProgram, [Array.from({ length: 8 }, () => true)]);
    let prev = outcome;
    for (let index = 0; index < 20; index += 1) {
      const started = performance.now();
      prev = runVm(perfProgram, {
        inputs: Array.from({ length: INPUT_COUNT }, (_, bit) => bit < 8),
        prevOutputs: prev.outputs,
        prevInternal: prev.internal,
        prevTimers: [],
        prevCounters: [],
        prevPids: prev.pids,
        prevWords: prev.words,
        prevFbFields: prev.fbFields,
        stepMs: 100,
      });
      scanSamples.push(performance.now() - started);
    }
    const scanAvg = scanSamples.reduce((sum, value) => sum + value, 0) / scanSamples.length;
    const scanSorted = [...scanSamples].sort((a, b) => a - b);
    const scanP95 = scanSorted[Math.floor(scanSorted.length * 0.95)];
    check(
      '扫描 ≤ 8ms（64 梯级 + 20 FB 实例）',
      scanAvg <= 8 && scanP95 <= 8,
      `avg ${scanAvg.toFixed(3)}ms / p95 ${scanP95.toFixed(3)}ms / max ${scanSorted[scanSorted.length - 1].toFixed(3)}ms（${scanSamples.length} 次）`,
    );
  }

  return assertions;
}
