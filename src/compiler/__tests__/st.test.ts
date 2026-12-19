/**
 * ST 前端检查：表达式优先级、IF/ELSIF、CASE 边界、FOR/WHILE 上限、
 * FB 调用引脚、FUNCTION 返回值、语法错误定位、类型兼容、指纹稳定、性能。
 *
 * 由 `scripts/compiler-check.mjs` 经 `compile.test.ts` 汇总执行；无测试框架。
 */
import type { LadderProject, LocalVariable, Pou, Rung, UdtDef } from '../../types';
import { buildProject, type VariableSpec } from '../../templates';
import { buildFbConveyorLdProject, buildFbConveyorStProject } from '../../templates/fbConveyor';
import { recipeStorage } from '../../templates/recipeStorage';
import { withPous } from '../../project/pous';
import { compileProject } from '..';
import { buildProjectLayout } from '../pouScope';
import { prepareProgram, runVm, type VmProgram, type VmScanInput } from '../../engine/vm';
import { INPUT_COUNT, OUTPUT_COUNT, INTERNAL_COUNT } from '../../engine/memory';
import { generateStForPou } from '../../ai/stGenerator';

export interface StAssertion {
  name: string;
  passed: boolean;
  detail: string;
}

function local(name: string, section: LocalVariable['section'], type: string, initial?: boolean | number): LocalVariable {
  return { id: `v-${name}-${section}`, name, section, type, initial };
}

function stPou(
  name: string,
  kind: Pou['kind'],
  stCode: string,
  variables: LocalVariable[] = [],
  returnType?: Pou['returnType'],
): Pou {
  return {
    id: `pou:${name}`,
    name,
    kind,
    returnType,
    variables,
    rungs: [],
    bodyKind: 'st',
    stCode,
  };
}

/** 最小项目：MAIN 为 ST，另可带 FB / FUNCTION */
function stProject(mainSt: string, options: { mainVars?: LocalVariable[]; pous?: Pou[]; vars?: VariableSpec[] } = {}): LadderProject {
  const dummy: Rung = { id: 'rung:dummy', order: 1, comment: '占位（ST 体不参与）', elements: [] };
  const base = buildProject({
    id: 'st-check',
    templateId: 'st-check',
    name: 'st-check',
    description: 'ST 检查夹具',
    rungs: [dummy],
    variables: options.vars ?? [
      { address: 'X0', name: 'X0' },
      { address: 'X1', name: 'X1' },
      { address: 'X2', name: 'X2' },
      { address: 'X3', name: 'X3' },
      { address: 'Y0', name: 'Y0' },
      { address: 'Y1', name: 'Y1' },
      { address: 'Y2', name: 'Y2' },
      { address: 'MW0', name: 'MW0', type: 'DINT' },
      { address: 'MW1', name: 'MW1', type: 'DINT' },
      { address: 'M0', name: 'M0' },
    ],
  });
  const main: Pou = {
    id: 'pou:MAIN',
    name: 'MAIN',
    kind: 'PROGRAM',
    variables: options.mainVars ?? [],
    rungs: [],
    bodyKind: 'st',
    stCode: mainSt,
  };
  return withPous(base, [main, ...(options.pous ?? [])]);
}

function programOf(project: LadderProject): { program: VmProgram; errors: ReturnType<typeof compileProject>['errors'] } {
  const compiled = compileProject(project);
  const program = prepareProgram(compiled);
  if (!program) throw new Error(`编译失败：${compiled.errors.filter((error) => error.severity === 'error').map((error) => error.message).join('；')}`);
  return { program, errors: compiled.errors };
}

export function runScans(program: VmProgram, scans: boolean[][], stepMs = 100) {
  let prev: VmScanInput = {
    inputs: new Array(INPUT_COUNT).fill(false),
    prevOutputs: new Array(OUTPUT_COUNT).fill(false),
    prevInternal: new Array(INTERNAL_COUNT).fill(false),
    prevTimers: [],
    prevCounters: [],
    prevPids: [],
    prevWords: { IW: [], QW: [], MW: [] },
    prevFbFields: undefined,
    stepMs,
  };
  let outcome = runVm(program, prev);
  const history = [outcome];
  for (const scan of scans) {
    const inputs = new Array(INPUT_COUNT).fill(false);
    scan.forEach((value, index) => {
      if (value) inputs[index] = true;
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

function word(outcome: ReturnType<typeof runVm>, index: number): number {
  return outcome.words.MW[index] ?? 0;
}

export function runStChecks(): StAssertion[] {
  const assertions: StAssertion[] = [];
  const check = (name: string, passed: boolean, detail: string) => assertions.push({ name, passed, detail });

  /* ---------------- 1. 表达式优先级 ---------------- */
  {
    const project = stProject('MW0 := 2 + 3 * 4; MW1 := (2 + 3) * 4; M0 := MW0 = 14 AND MW1 = 20;');
    const compiled = compileProject(project);
    const errors = compiled.errors.filter((error) => error.severity === 'error');
    const { program } = programOf(project);
    const { outcome } = runScans(program, [[]]);
    check('ST 表达式优先级：2+3*4=14、(2+3)*4=20、AND/比较正确', errors.length === 0 && word(outcome, 0) === 14 && word(outcome, 1) === 20 && outcome.internal[0], `errors=${errors.length} / MW0=${word(outcome, 0)} / MW1=${word(outcome, 1)} / M0=${outcome.internal[0]}`);
  }
  check(
    'ST 表达式优先级（NOT/OR 组合）',
    (() => {
      const project = stProject('M0 := NOT X0 OR X1 AND X2;');
      const { program } = programOf(project);
      const { outcome } = runScans(program, [[false, true, true], [true, true, true]]);
      return outcome.internal[0] === true;
    })(),
    'NOT X0 OR (X1 AND X2) 在 X0=1 时仍由 X1&X2 为真',
  );

  /* ---------------- 2. IF / ELSIF / ELSE ---------------- */
  {
    const project = stProject(
      'IF X0 AND NOT X1 THEN MW0 := 1; ELSIF X2 THEN MW0 := 2; ELSE MW0 := 3; END_IF;',
    );
    const { program } = programOf(project);
    const { history } = runScans(program, [
      [true, false, false],
      [false, false, true],
      [false, false, false],
    ]);
    const ok = word(history[1], 0) === 1 && word(history[2], 0) === 2 && word(history[3], 0) === 3;
    check('ST IF / ELSIF / ELSE 分支', ok, `MW0=${word(history[1], 0)} → ${word(history[2], 0)} → ${word(history[3], 0)}`);
  }

  /* ---------------- 3. CASE 边界 / 范围 / ELSE ---------------- */
  {
    const project = stProject(
      [
        'IF X0 AND X1 THEN MW0 := 3;',
        'ELSIF X0 THEN MW0 := 1;',
        'ELSIF X1 THEN MW0 := 2;',
        'ELSIF X2 THEN MW0 := 4;',
        'ELSE MW0 := 9;',
        'END_IF;',
        'CASE MW0 OF',
        '  1: MW1 := 10;',
        '  2..3: MW1 := 20;',
        '  4,6: MW1 := 30;',
        '  ELSE MW1 := 99;',
        'END_CASE;',
      ].join('\n'),
    );
    const { program } = programOf(project);
    const { history } = runScans(program, [
      [true, false, false],
      [false, true, false],
      [true, true, false],
      [false, false, true],
      [false, false, false],
    ]);
    const values = [1, 2, 3, 4, 5].map((index) => word(history[index], 1));
    check('ST CASE 单值 / 范围 / 边界 / ELSE', JSON.stringify(values) === JSON.stringify([10, 20, 20, 30, 99]), `MW1 序列 ${values.join(' → ')}`);
    check('ST CASE 选择器边界 1 与 2..3 起点命中', values[0] === 10 && values[1] === 20 && values[2] === 20, `MW1=${values.slice(0, 3).join(',')}`);
  }

  /* ---------------- 4. FOR 有界循环 ---------------- */
  {
    const project = stProject('MW0 := 0; FOR i := 1 TO 5 DO MW0 := MW0 + i; END_FOR;', {
      mainVars: [local('i', 'VAR', 'INT')],
    });
    const { program } = programOf(project);
    const { history } = runScans(program, [[]]);
    check('ST FOR 1..5 求和 = 15（有界循环）', word(history[0], 0) === 15, `MW0=${word(history[0], 0)}`);
  }
  {
    const project = stProject('FOR i := 0 TO 10001 DO MW0 := MW0 + 1; END_FOR;', {
      mainVars: [local('i', 'VAR', 'INT')],
    });
    const errors = compileProject(project).errors;
    check('ST FOR 超过 10000 次 → E7006 编译期诊断', errors.some((error) => error.code === 'E7006'), errors.map((error) => `${error.code}:${error.message}`).join('；'));
  }
  {
    const project = stProject('FOR i := 0 TO 9 BY 0 DO MW0 := MW0 + 1; END_FOR;', {
      mainVars: [local('i', 'VAR', 'INT')],
    });
    const errors = compileProject(project).errors;
    check('ST FOR 步长为 0 → E7007 编译期诊断', errors.some((error) => error.code === 'E7007'), errors.map((error) => `${error.code}:${error.message}`).join('；'));
  }

  /* ---------------- 5. WHILE 运行期上限 ---------------- */
  {
    const project = stProject('MW0 := 0; WHILE MW0 < 10 DO MW0 := MW0 + 1; END_WHILE;');
    const compiled = compileProject(project);
    const { program } = programOf(project);
    const { history } = runScans(program, [[]]);
    check(
      'ST WHILE 常规循环 + W7002 上限告警',
      word(history[0], 0) === 10 && compiled.errors.some((error) => error.code === 'W7002'),
      `MW0=${word(history[0], 0)} / 告警=${compiled.errors.filter((error) => error.code === 'W7002').length}`,
    );
  }
  {
    const project = stProject('MW0 := 0; WHILE TRUE DO MW0 := MW0 + 1; END_WHILE;');
    const { program } = programOf(project);
    const started = Date.now();
    const { history } = runScans(program, [[]]);
    const elapsed = Date.now() - started;
    const diagnostic = history[0].diagnostics.find((item) => item.code === 'R1001');
    check(
      'ST WHILE 死循环被 10000 次上限截断并给出 R1001 运行诊断',
      word(history[0], 0) === 10000 && Boolean(diagnostic) && elapsed < 5000,
      `MW0=${word(history[0], 0)} / R1001=${diagnostic?.message ?? '无'} / 用时 ${elapsed}ms`,
    );
  }

  /* ---------------- 6. FB 调用与引脚 ---------------- */
  {
    const project = stProject('MyTimer(IN := X0, PT := T#2s, Q := Y0);', {
      mainVars: [local('MyTimer', 'VAR', 'TON')],
    });
    const compiled = compileProject(project);
    const errors = compiled.errors.filter((error) => error.severity === 'error');
    const { program } = programOf(project);
    const scans = new Array(25).fill(null).map(() => [true, false, false]);
    const { outcome } = runScans(program, scans, 100);
    check(
      'ST FB 实例调用 + 命名引脚（TON 2s 后 Q=1）',
      errors.length === 0 && outcome.outputs[0] === true,
      `errors=${errors.length} / Y0=${outcome.outputs[0]} / fbFields=${outcome.fbFields.length}`,
    );
  }
  {
    const project = stProject('TON(MyTimer, IN := X0, PT := 2000, Q := Y0);', {
      mainVars: [local('MyTimer', 'VAR', 'TON')],
    });
    const errors = compileProject(project).errors.filter((error) => error.severity === 'error');
    const { program } = programOf(project);
    const { outcome } = runScans(program, new Array(25).fill(null).map(() => [true]), 100);
    check('ST 按类型调用 TON(实例, ...) 形式', errors.length === 0 && outcome.outputs[0] === true, `errors=${errors.length} / Y0=${outcome.outputs[0]}`);
  }
  {
    const fb = stPou('FB_Twice', 'FUNCTION_BLOCK', 'out := in1 + in2;', [
      local('in1', 'VAR_INPUT', 'INT'),
      local('in2', 'VAR_INPUT', 'INT'),
      local('out', 'VAR_OUTPUT', 'DINT'),
    ]);
    const project = stProject('MyFb(in1 := 2, in2 := 3); MW0 := MyFb.out;', {
      mainVars: [local('MyFb', 'VAR', 'FB_Twice')],
      pous: [fb],
    });
    const compiled = compileProject(project);
    const errors = compiled.errors.filter((error) => error.severity === 'error');
    const { program } = programOf(project);
    const { outcome } = runScans(program, [[]]);
    check('ST 调用用户 FUNCTION_BLOCK 并读取输出引脚', errors.length === 0 && word(outcome, 0) === 5, `errors=${errors.length} / MW0=${word(outcome, 0)}`);
  }
  {
    const project = stProject('TON(T0, IN := X0, PT := T#2s, Q := Y0);', {
      vars: [
        { address: 'X0', name: 'X0' },
        { address: 'Y0', name: 'Y0' },
        { address: 'T0', name: 'T0' },
        { address: 'MW0', name: 'MW0', type: 'DINT' },
        { address: 'MW1', name: 'MW1', type: 'DINT' },
        { address: 'M0', name: 'M0' },
      ],
    });
    const compiled = compileProject(project);
    const errors = compiled.errors.filter((error) => error.severity === 'error');
    const { program } = programOf(project);
    const { outcome } = runScans(program, new Array(25).fill(null).map(() => [true]), 100);
    check('ST 调用全局 T0 实例（LD→ST 转换兼容）', errors.length === 0 && outcome.outputs[0] === true, `errors=${errors.length} / Y0=${outcome.outputs[0]}`);
  }
  {
    const project = stProject('MyTimer(IN := X0, NOPE := Y0);', {
      mainVars: [local('MyTimer', 'VAR', 'TON')],
    });
    const errors = compileProject(project).errors;
    check('ST FB 引脚名错误 → E6016', errors.some((error) => error.code === 'E6016'), errors.map((error) => `${error.code}:${error.message}`).join('；'));
  }

  /* ---------------- 7. FUNCTION 返回值 / FB.Func 形式 ---------------- */
  {
    const add = stPou('Add', 'FUNCTION', 'Add := x + y;', [local('x', 'VAR_INPUT', 'INT'), local('y', 'VAR_INPUT', 'INT')], 'DINT');
    const scale = stPou('Scale', 'FUNCTION', 'RETURN x * y;', [local('x', 'VAR_INPUT', 'DINT'), local('y', 'VAR_INPUT', 'DINT')], 'DINT');
    const fb = stPou('FB_Demo', 'FUNCTION_BLOCK', 'done := enable;', [local('enable', 'VAR_INPUT', 'BOOL'), local('done', 'VAR_OUTPUT', 'BOOL')]);
    const project = stProject('MW0 := Add(2, 3); MW1 := FB_Demo.Scale(MW0, 2);', { pous: [add, scale, fb] });
    const compiled = compileProject(project);
    const errors = compiled.errors.filter((error) => error.severity === 'error');
    const hasE6019 = compiled.errors.some((error) => error.code === 'E6019');
    const { program } = programOf(project);
    const { outcome } = runScans(program, [[]]);
    check(
      'ST FUNCTION 返回值（Add / RETURN 形式 / FB.Func）且不再报 E6019',
      errors.length === 0 && !hasE6019 && word(outcome, 0) === 5 && word(outcome, 1) === 10,
      `errors=${errors.length} / E6019=${hasE6019} / MW0=${word(outcome, 0)} / MW1=${word(outcome, 1)}`,
    );
  }
  {
    const add = stPou('Add', 'FUNCTION', 'Add := x + y;', [local('x', 'VAR_INPUT', 'INT'), local('y', 'VAR_INPUT', 'INT')], 'INT');
    const project = stProject('MW0 := Add(2);', { pous: [add] });
    const errors = compileProject(project).errors;
    check('ST FUNCTION 缺少实参 → E7006', errors.some((error) => error.code === 'E7006'), errors.map((error) => `${error.code}:${error.message}`).join('；'));
  }
  {
    const fn = stPou('Fn', 'FUNCTION', 'Fn := Fn(x);', [local('x', 'VAR_INPUT', 'INT')], 'INT');
    const project = stProject('MW0 := Fn(1);', { pous: [fn] });
    const errors = compileProject(project).errors;
    check('ST FUNCTION 递归调用 → E6001', errors.some((error) => error.code === 'E6001'), errors.map((error) => `${error.code}:${error.message}`).join('；'));
  }

  /* ---------------- 8. 语法错误定位（5 类） ---------------- */
  {
    const cases: Array<{ name: string; code: string; source: string; line: number; column: number; keyword: string }> = [
      { name: '缺少分号', code: 'E7002', source: 'MW0 := 1', line: 1, column: 9, keyword: "缺少 ';'" },
      { name: 'IF 缺少 THEN', code: 'E7002', source: 'IF X0 MW0 := 1; END_IF;', line: 1, column: 7, keyword: 'IF 缺少 THEN' },
      { name: 'IF 缺少 END_IF', code: 'E7002', source: 'IF X0 THEN MW0 := 1;', line: 1, column: 21, keyword: 'IF 缺少 END_IF' },
      { name: 'CASE 缺少 OF', code: 'E7002', source: 'CASE MW1 1: MW0 := 1; END_CASE;', line: 1, column: 10, keyword: 'CASE 缺少 OF' },
      { name: 'FOR 缺少 DO', code: 'E7002', source: 'FOR i := 0 TO 1 MW0 := 1; END_FOR;', line: 1, column: 17, keyword: 'FOR 缺少 DO' },
    ];
    for (const testCase of cases) {
      const errors = compileProject(stProject(testCase.source, { mainVars: [local('i', 'VAR', 'INT')] })).errors;
      const hit = errors.find((error) => error.code === testCase.code && error.message.includes(testCase.keyword));
      check(
        `ST 语法错误定位：${testCase.name}（行 ${testCase.line} 列 ${testCase.column}）`,
        Boolean(hit && hit.line === testCase.line && hit.column === testCase.column),
        hit ? `${hit.code} @ ${hit.line}:${hit.column} ${hit.message}` : errors.map((error) => `${error.code}@${error.line}:${error.column} ${error.message}`).join('；'),
      );
    }
  }
  {
    // 数组语法已支持：未声明的数组名仍然要报「未声明」，而不是静默忽略
    const errors = compileProject(stProject('MW0 := A[0];')).errors;
    check(
      'ST 数组语法：未声明数组 → E6018（不再直接拒绝下标语法）',
      errors.some((error) => error.code === 'E6018'),
      errors.map((error) => `${error.code}:${error.message}`).join('；'),
    );
  }
  {
    const errors = compileProject(stProject('MW0 := 1; STRUCT')).errors;
    check('ST UDT/STRUCT 声明 → E7003 明确不支持', errors.some((error) => error.code === 'E7003' && error.message.includes('结构体')), errors.map((error) => `${error.code}:${error.message}`).join('；'));
  }
  {
    const errors = compileProject(stProject('MW0 := ptr^;')).errors;
    check('ST 指针解引用 → E7003 明确不支持', errors.some((error) => error.code === 'E7003' && error.message.includes('指针')), errors.map((error) => `${error.code}:${error.message}`).join('；'));
  }
  {
    const errors = compileProject(stProject('STEP S1;')).errors;
    check('ST SFC STEP → E7003 明确不支持', errors.some((error) => error.code === 'E7003' && error.message.includes('SFC')), errors.map((error) => `${error.code}:${error.message}`).join('；'));
  }

  /* ---------------- 9. 类型兼容 ---------------- */
  {
    const boolToWord = compileProject(stProject('MW0 := TRUE;')).errors;
    check('ST 类型不兼容：BOOL → DINT 给 E7005', boolToWord.some((error) => error.code === 'E7005'), boolToWord.map((error) => `${error.code}:${error.message}`).join('；'));
    const realToInt = compileProject(stProject('MW0 := 3.5;')).errors;
    check('ST 类型不兼容：REAL → DINT（未 CONV）给 E7005', realToInt.some((error) => error.code === 'E7005'), realToInt.map((error) => `${error.code}:${error.message}`).join('；'));
    const explicit = compileProject(stProject('MW0 := CONV(3.5);')).errors.filter((error) => error.severity === 'error');
    check('ST 显式 CONV(REAL) → DINT 放行', explicit.length === 0, explicit.map((error) => `${error.code}:${error.message}`).join('；'));
    const promoteProject = stProject('r := 5;', { mainVars: [local('r', 'VAR', 'REAL')] });
    const promote = compileProject(promoteProject);
    check(
      'ST 隐式提升 INT → REAL 给 W7001（不是 error）',
      promote.errors.some((error) => error.code === 'W7001') && promote.errors.filter((error) => error.severity === 'error').length === 0,
      promote.errors.map((error) => `${error.code}:${error.message}`).join('；'),
    );
  }

  /* ---------------- 10. 指纹稳定 ---------------- */
  {
    const project = stProject('IF X0 THEN MW0 := MW0 + 1; ELSE MW0 := 0; END_IF; FOR i := 1 TO 3 DO MW1 := MW1 + i; END_FOR;', {
      mainVars: [local('i', 'VAR', 'INT')],
    });
    const first = compileProject(project);
    const second = compileProject(project);
    const clone = JSON.parse(JSON.stringify(project)) as LadderProject;
    const third = compileProject(clone);
    check('ST 同源码重复编译指纹稳定', first.fingerprint === second.fingerprint && second.fingerprint === third.fingerprint, `${first.fingerprint} / ${second.fingerprint} / ${third.fingerprint}`);
  }

  /* ---------------- 11. ST / LD 模板等价性对拍 ---------------- */
  {
    const stProjectBuilt = buildFbConveyorStProject();
    const ldProjectBuilt = buildFbConveyorLdProject();
    const stCompiled = compileProject(stProjectBuilt);
    const ldCompiled = compileProject(ldProjectBuilt);
    const stProgram = prepareProgram(stCompiled);
    const ldProgram = prepareProgram(ldCompiled);
    const scans: boolean[][] = [];
    for (let index = 0; index < 30; index += 1) {
      scans.push([false, false, false, false]);
    }
    scans[0] = [true, false, false, false];
    scans[1] = [true, false, false, false];
    for (let index = 2; index <= 24; index += 1) scans[index] = [false, true, false, false];
    scans[12] = [false, true, true, false];
    scans[20] = [false, true, true, true];
    const stHistory = stProgram && ldProgram ? runScans(stProgram, scans).history : [];
    const ldHistory = stProgram && ldProgram ? runScans(ldProgram, scans).history : [];
    let mismatches = 0;
    for (let index = 0; index < Math.min(stHistory.length, ldHistory.length); index += 1) {
      const a = stHistory[index].outputs.slice(0, 3).map((value) => (value ? 1 : 0)).join('');
      const b = ldHistory[index].outputs.slice(0, 3).map((value) => (value ? 1 : 0)).join('');
      if (a !== b) mismatches += 1;
    }
    const stErrors = stCompiled.errors.filter((error) => error.severity === 'error').length;
    const ldErrors = ldCompiled.errors.filter((error) => error.severity === 'error').length;
    check(
      'ST 模板 FB_Conveyor 与 LD 版逐扫描输出一致（0 差异）',
      Boolean(stProgram && ldProgram) && stErrors === 0 && ldErrors === 0 && mismatches === 0 && stHistory.length === ldHistory.length,
      `ST 指令 ${stCompiled.stats.instrCount} / LD 指令 ${ldCompiled.stats.instrCount} / 扫描 ${stHistory.length} / 差异 ${mismatches}`,
    );
    check(
      'ST 模板运行结果符合传送带时序（启动自锁 / 停止延时 / 故障锁存 / 复位）',
      stHistory[1]?.outputs[0] === true && stHistory[24]?.outputs[0] === false && stHistory[13]?.outputs[1] === true && stHistory[21]?.outputs[1] === false,
      `Y=${stHistory.map((outcome) => `${outcome.outputs[0] ? 1 : 0}${outcome.outputs[1] ? 1 : 0}${outcome.outputs[2] ? 1 : 0}`).join(' ')}`,
    );
  }

  /* ---------------- 12. 性能：200 行 ST ≤ 20ms ---------------- */
  {
    const lines: string[] = [];
    for (let index = 0; index < 25; index += 1) {
      lines.push(`MW0 := MW0 + ${index + 1};`);
      lines.push(`IF X0 THEN MW1 := MW1 + 1; ELSE MW1 := MW1 - 1; END_IF;`);
      lines.push(`CASE MW1 OF 0: MW0 := MW0 + 2; ELSE MW0 := MW0 + 4; END_CASE;`);
      lines.push(`M0 := (X0 OR M0) AND NOT X1;`);
      lines.push(`MW0 := MW0 MOD 1000;`);
      lines.push(`IF MW0 > 500 THEN MW0 := MW0 - 1; ELSIF MW0 < 10 THEN MW0 := MW0 + 1; ELSE MW0 := MW0; END_IF;`);
      lines.push(`MW1 := MW1 + 1;`);
      lines.push(`MW1 := MW1 - 1;`);
    }
    const project = stProject(lines.join('\n'));
    compileProject(project); // 预热（JIT / 模块初始化）
    const samples: number[] = [];
    for (let index = 0; index < 9; index += 1) {
      const start = performance.now();
      compileProject(project);
      samples.push(performance.now() - start);
    }
    samples.sort((left, right) => left - right);
    const avg = samples.reduce((sum, value) => sum + value, 0) / samples.length;
    const median = samples[Math.floor(samples.length / 2)];
    const max = samples[samples.length - 1];
    check(
      `200 行 ST 编译耗时 ≤ 20ms（avg ${avg.toFixed(2)}ms / median ${median.toFixed(2)}ms）`,
      avg <= 20 && median <= 20,
      `源码 ${lines.length} 行 / 采样 ${samples.length} 次 / min ${samples[0].toFixed(2)}ms / max ${max.toFixed(2)}ms`,
    );
  }

  /* ---------------- 13. 数组 / UDT：布局、下标、诊断、指纹、性能 ---------------- */
  {
    const recipeType: UdtDef = {
      id: 'udt-recipe-test',
      name: 'Recipe',
      fields: [
        { id: 'udt-recipe-temp', name: 'temp', type: 'INT' },
        { id: 'udt-recipe-time', name: 'time', type: 'TIME' },
      ],
    };
    const pointType: UdtDef = {
      id: 'udt-point-test',
      name: 'Point',
      fields: [
        { id: 'udt-point-x', name: 'x', type: 'INT' },
        { id: 'udt-point-y', name: 'y', type: 'INT' },
      ],
    };
    const nestedType: UdtDef = {
      id: 'udt-nested-test',
      name: 'Nested',
      fields: [
        { id: 'udt-nested-p', name: 'p', type: 'Point' },
        { id: 'udt-nested-vals', name: 'vals', type: 'INT', array: { lower: 0, upper: 1 } },
      ],
    };
    const vars: VariableSpec[] = [
      { address: 'X0', name: 'X0' },
      { address: 'QW0', name: 'QW0', type: 'TIME' },
      { address: 'MW0', name: 'MW0', type: 'INT' },
      { address: 'MW2', name: 'MW2', type: 'INT' },
      { address: 'MW3', name: 'MW3', type: 'INT' },
      { address: 'MW4', name: 'MW4', type: 'INT' },
      { address: 'MW5', name: 'MW5', type: 'INT' },
      { address: 'MW20', name: '料仓位号数组', type: 'INT', array: { lower: 0, upper: 3 } },
    ];
    const mainVars: LocalVariable[] = [
      { id: 'arr-recipes', name: 'recipes', section: 'VAR', type: 'Recipe', array: { lower: 0, upper: 3 } },
      { id: 'arr-active', name: 'active', section: 'VAR', type: 'Recipe' },
      { id: 'arr-buf', name: 'buf', section: 'VAR', type: 'INT', array: { lower: 0, upper: 7 } },
      { id: 'arr-nested', name: 'nested', section: 'VAR', type: 'Nested' },
      { id: 'arr-i', name: 'i', section: 'VAR', type: 'INT' },
    ];

    const project: LadderProject = {
      ...stProject(
        `recipes[0].temp := 11; recipes[0].time := T#1s;
recipes[1].temp := 12; recipes[1].time := T#2s;
active.temp := recipes[1].temp;
active.time := recipes[1].time;
MW0 := active.temp;
QW0 := active.time;
buf[3] := 7;
MW2 := buf[3];
nested.p.y := 5;
MW3 := nested.p.y;
nested.vals[1] := 9;
MW4 := nested.vals[1];
MW20[2] := 42;
i := 9;
buf[i] := 6;
MW5 := buf[i];`,
        { mainVars, vars },
      ),
      types: [recipeType, pointType, nestedType],
    };

    const compiled = compileProject(project);
    const errors = compiled.errors.filter((error) => error.severity === 'error');
    const program = prepareProgram(compiled)!;
    const { outcome } = runScans(program, [[]]);
    check(
      '数组 / UDT：ST 常量与运行期下标可编译运行（UDT 嵌套 + 全局数组）',
      errors.length === 0 && word(outcome, 0) === 12 && word(outcome, 2) === 7 && word(outcome, 3) === 5 && word(outcome, 4) === 9 && word(outcome, 5) === 6 && (outcome.words.QW[0] ?? 0) === 2000 && (outcome.words.MW[20 + 2] ?? 0) === 42,
      `errors=${errors.length} / MW0=${word(outcome, 0)} / MW2=${word(outcome, 2)} / MW3=${word(outcome, 3)} / MW4=${word(outcome, 4)} / MW5=${word(outcome, 5)} / QW0=${outcome.words.QW[0]} / MW22=${outcome.words.MW[22]}`,
    );

    check(
      '运行期下标越界：R3001 诊断 + 钳制到上界（buf[9] → buf[7]）',
      outcome.diagnostics.some((item) => item.code === 'R3001') && word(outcome, 5) === 6,
      `MW5=${word(outcome, 5)} / diagnostics=${outcome.diagnostics.map((item) => `${item.code}:${item.message}`).join('；')}`,
    );

    const layout = buildProjectLayout(project);
    const mainScope = [...layout.scopes.values()].find((scope) => scope.pou.name === 'MAIN')!;
    const recipesBinding = mainScope.bindings.get('RECIPES')!;
    const activeBinding = mainScope.bindings.get('ACTIVE')!;
    const bufBinding = mainScope.bindings.get('BUF')!;
    const nestedBinding = mainScope.bindings.get('NESTED')!;
    check(
      '布局：ARRAY[0..3] OF Recipe 连续 8 字段；UDT 字段 / 嵌套数组偏移正确',
      recipesBinding.fieldOffset === 0 && recipesBinding.span === 8 && activeBinding.fieldOffset === 8 && bufBinding.fieldOffset === 10 && bufBinding.span === 8 && nestedBinding.fieldOffset === 18 && nestedBinding.span === 4,
      `recipes@${recipesBinding.fieldOffset}/${recipesBinding.span} active@${activeBinding.fieldOffset} buf@${bufBinding.fieldOffset}/${bufBinding.span} nested@${nestedBinding.fieldOffset}/${nestedBinding.span}`,
    );

    const recipesSymbol = compiled.symbols.find((symbol) => symbol.symbolId === 'MAIN.recipes');
    check(
      '内存映射符号：数组元素数量 / 字节数 / UDT 字段偏移（折叠到变量级）',
      recipesSymbol?.elements === 4 && recipesSymbol?.bits === 8 * 16 * 8 && recipesSymbol?.byteOffset === 0 && recipesSymbol?.members?.[0]?.name.toUpperCase() === 'TEMP' && recipesSymbol?.members?.[1]?.offset === 1,
      JSON.stringify({ elements: recipesSymbol?.elements, bits: recipesSymbol?.bits, byteOffset: recipesSymbol?.byteOffset, members: recipesSymbol?.members?.map((member) => `${member.name}@${member.offset}`) }),
    );

    const oob = compileProject({
      ...project,
      pous: project.pous?.map((pou, index) =>
        index === 0 ? { ...pou, stCode: 'buf[9] := 1;' } : pou,
      ),
    });
    check(
      '数组边界：常量下标越界 → E6026（中文提示含声明范围）',
      oob.errors.some((error) => error.code === 'E6026' && error.message.includes('0..7')),
      oob.errors.filter((error) => error.severity === 'error').map((error) => `${error.code}:${error.message}`).join('；'),
    );

    const multidim = compileProject({
      ...project,
      pous: project.pous?.map((pou, index) => (index === 0 ? { ...pou, stCode: 'buf[1, 2] := 3;' } : pou)),
    });
    check(
      '多维数组：明确报「仅支持一维」而不是静默解析',
      multidim.errors.some((error) => error.code === 'E7002' && error.message.includes('仅支持一维')),
      multidim.errors.map((error) => `${error.code}:${error.message}`).join('；'),
    );

    const missing = compileProject({
      ...project,
      pous: project.pous?.map((pou, index) => (index === 0 ? { ...pou, stCode: 'active.nope := 1;' } : pou)),
    });
    check(
      'UDT 字段：不存在的字段 → E6029（列出可用字段）',
      missing.errors.some((error) => error.code === 'E6029' && /temp/i.test(error.message)),
      missing.errors.filter((error) => error.severity === 'error').map((error) => `${error.code}:${error.message}`).join('；'),
    );

    const recursive = compileProject({
      ...project,
      types: [
        { id: 'a', name: 'A', fields: [{ id: 'a-b', name: 'b', type: 'B' }] },
        { id: 'b', name: 'B', fields: [{ id: 'b-a', name: 'a', type: 'A' }] },
      ],
    });
    check(
      'UDT 递归：互相引用 → E6021（编译期拒绝）',
      recursive.errors.some((error) => error.code === 'E6021'),
      recursive.errors.filter((error) => error.severity === 'error').map((error) => `${error.code}:${error.message}`).join('；'),
    );

    const fingerprintBase = compileProject(project).fingerprint;
    const fingerprintStable = compileProject(project).fingerprint;
    const fingerprintExtra = compileProject({
      ...project,
      types: [...(project.types ?? []), { id: 'extra', name: 'Extra', fields: [{ id: 'extra-x', name: 'x', type: 'INT' }] }],
    }).fingerprint;
    check(
      '指纹：同项目稳定；类型定义（即使未被引用）参与指纹',
      fingerprintBase === fingerprintStable && fingerprintBase !== fingerprintExtra,
      `base=${fingerprintBase} / extra=${fingerprintExtra}`,
    );

    // 性能：100 元素数组 + 10 个 UDT 变量
    const perfVars: LocalVariable[] = [
      { id: 'perf-arr', name: 'arr', section: 'VAR', type: 'INT', array: { lower: 0, upper: 99 } },
      ...Array.from({ length: 10 }, (_, index) => ({
        id: `perf-udt-${index}`,
        name: `u${index}`,
        section: 'VAR' as const,
        type: 'Recipe',
      })),
    ];
    const perfProject: LadderProject = {
      ...stProject('arr[0] := arr[0] + 1; u0.temp := arr[0]; u9.time := T#1s; MW0 := u0.temp;', { mainVars: perfVars, vars }),
      types: [recipeType],
    };
    const perfCompiled = compileProject(perfProject);
    const perfProgram = prepareProgram(perfCompiled)!;
    const compileSamples: number[] = [];
    for (let index = 0; index < 7; index += 1) {
      const start = performance.now();
      compileProject(perfProject);
      compileSamples.push(performance.now() - start);
    }
    compileSamples.sort((left, right) => left - right);
    const compileMedian = compileSamples[Math.floor(compileSamples.length / 2)];
    const scanCount = 80;
    const scanStart = performance.now();
    runScans(perfProgram, Array.from({ length: scanCount }, () => [] as boolean[]));
    const scanAvg = (performance.now() - scanStart) / (scanCount + 1);
    check(
      `性能：100 元素数组 + 10 个 UDT 变量，编译 ≤ 50ms、扫描 ≤ 8ms（compile ${compileMedian.toFixed(2)}ms / scan ${scanAvg.toFixed(3)}ms）`,
      compileMedian <= 50 && scanAvg <= 8,
      `compile min ${compileSamples[0].toFixed(2)} / median ${compileMedian.toFixed(2)} / max ${compileSamples[compileSamples.length - 1].toFixed(2)} ms；scan 平均 ${scanAvg.toFixed(3)} ms（${scanCount + 1} 次）`,
    );

    const ldArrayRung: Rung = {
      id: 'ld-array-r1',
      order: 1,
      comment: 'buf[3] := buf[3] + 1',
      elements: [
        { id: 'ld-array-e1', kind: 'NO', address: 'X0' },
        { id: 'ld-array-e2', kind: 'MATH', address: '', math: { op: 'ADD', dst: 'buf[3]', a: 'buf[3]', b: '1' } },
      ],
    };
    const ldArrayProject: LadderProject = withPous(
      buildProject({
        id: 'ld-array-codegen',
        templateId: 'ld-array-codegen',
        name: 'LD 数组代码卡',
        description: '',
        variables: vars,
        rungs: [ldArrayRung],
      }),
      [
        {
          id: 'pou:MAIN',
          name: 'MAIN',
          kind: 'PROGRAM',
          variables: [{ id: 'ld-buf', name: 'buf', section: 'VAR', type: 'INT', array: { lower: 0, upper: 7 } }],
          rungs: [ldArrayRung],
          bodyKind: 'ld',
        },
      ],
    );
    const generatedSt = generateStForPou(ldArrayProject.pous![0]);
    check(
      'ST 生成：梯形图 MATH 引用 buf[3] 时生成的 ST 带下标',
      generatedSt.includes('buf[3]'),
      generatedSt.split('\n').filter((line) => line.includes('buf')).join(' | '),
    );

    check(
      '配方模板：X0/X1 选择 4 组配方，QW0/QW1 输出不同温度与时间',
      (() => {
        const recipeProject = recipeStorage.build();
        const recipeCompiled = compileProject(recipeProject);
        const recipeProgram = prepareProgram(recipeCompiled);
        if (!recipeProgram) return false;
        const results = [
          [false, false],
          [true, false],
          [false, true],
          [true, true],
        ].map(([x0, x1]) => {
          let prev: VmScanInput = {
            inputs: new Array(INPUT_COUNT).fill(false),
            prevOutputs: new Array(OUTPUT_COUNT).fill(false),
            prevInternal: new Array(INTERNAL_COUNT).fill(false),
            prevTimers: [],
            prevCounters: [],
            prevPids: [],
            prevWords: { IW: [], QW: [], MW: [] },
            stepMs: 100,
          };
          const inputs = new Array(INPUT_COUNT).fill(false);
          inputs[0] = x0;
          inputs[1] = x1;
          prev = { ...prev, inputs };
          return runVm(recipeProgram, prev);
        });
        return recipeCompiled.errors.filter((error) => error.severity === 'error').length === 0 &&
          results.map((item) => item.words.QW[0]).join(',') === '60,75,85,95' &&
          results.map((item) => item.words.QW[1]).join(',') === '10000,20000,30000,45000';
      })(),
      '期望 QW0=60/75/85/95，QW1=10000/20000/30000/45000',
    );
  }

  return assertions;
}
