/**
 * 编译前端检查脚本（无测试框架）。
 * 由 `scripts/compiler-check.mjs` 用 esbuild 打包后直接 node 运行：
 *   node scripts/compiler-check.mjs
 *
 * 覆盖：默认模板编译、错误示例诊断、并联互锁关键路径、类型不匹配、
 * 未定义地址、C 区未实现、定时器实例重复绑定、64 梯级编译耗时、指纹稳定性。
 */
import type { LadderProject } from '../../types';
import { buildProject, getTemplate } from '../../templates';
import type { ElementSpec, RungSpec, VariableSpec } from '../../templates';
import { formatAddress, parseAddress } from '../../utils/address';
import {
  bitIndexOf,
  bitToWord,
  bitsToBytes,
  resolveAddress,
  wordByteOffset,
  wordToBitRange,
} from '../../ir/addressSpace';
import { OP } from '../../ir/opcodes';
import type { CompileResult, IRBlock, Instr, Operand } from '../../ir/types';
import { compileProject } from '..';
import { buildCrossRefTable } from '../emitListing';
import { runPouChecks } from './pou.test';
import { runStChecks } from './st.test';
import { runLibraryChecks } from '../../library/__tests__/libraryCheck';
import { runViewChecks } from '../../features/__tests__/viewCheck';

export interface CompileCheckResult {
  ok: boolean;
  log: string;
}

interface Assertion {
  name: string;
  passed: boolean;
  detail: string;
}

interface MiniMemory {
  /** `${area}${bit}` → 值，例如 `I0` / `Q0` */
  bits: Map<string, boolean>;
  /** 实例槽位 → 完成位 */
  timerQ: Map<number, boolean>;
}

function fixture(templateId: string, rungs: RungSpec[], variables: VariableSpec[]): LadderProject {
  return buildProject({
    id: templateId,
    templateId,
    name: templateId,
    description: `编译前端夹具：${templateId}`,
    rungs,
    variables,
  });
}

function elementOf(kind: ElementSpec['kind'], address: string, extra: Partial<ElementSpec> = {}): ElementSpec {
  return { kind, address, ...extra };
}

/* ---------------- 迷你 IR 解释器（只用于验证控制流语义） ---------------- */

function bitKey(operand: Operand): string {
  if (operand.k !== 'bit') throw new Error('期望位操作数');
  return `${operand.area}${operand.bit}`;
}

function labelId(operand: Operand | undefined): number {
  if (!operand || operand.k !== 'label') throw new Error('期望标号操作数');
  return operand.id;
}

function evalBlock(block: IRBlock, mem: MiniMemory): void {
  const labels = new Map<number, number>();
  for (const label of block.labels) labels.set(label.id, label.index);
  const temps: Array<boolean | number> = [];

  const valueOf = (operand: Operand | undefined): boolean | number => {
    if (!operand) throw new Error('缺少操作数');
    switch (operand.k) {
      case 'const':
        return operand.value;
      case 'temp':
        return temps[operand.index] ?? false;
      case 'bit':
        return mem.bits.get(bitKey(operand)) ?? false;
      case 'slot':
        return mem.timerQ.get(operand.slot) ?? false;
      case 'word':
        return 0;
      case 'label':
        return 0;
      default:
        throw new Error('未知操作数');
    }
  };

  const setTemp = (operand: Operand | undefined, value: boolean | number): void => {
    if (!operand || operand.k !== 'temp') throw new Error('期望临时槽目标');
    temps[operand.index] = value;
  };

  const writeBit = (operand: Operand, value: boolean): void => {
    mem.bits.set(bitKey(operand), value);
  };

  let pc = 0;
  let guard = 0;
  while (pc < block.instrs.length) {
    guard += 1;
    if (guard > 20000) throw new Error(`IR 解释器超过步数上限：${block.id}`);
    const instr: Instr = block.instrs[pc];
    let next = pc + 1;
    switch (instr.op) {
      case OP.NOP:
        break;
      case OP.LOAD_BIT:
        setTemp(instr.dst, Boolean(valueOf(instr.a)));
        break;
      case OP.TIMER_Q:
        if (!instr.a || instr.a.k !== 'slot') throw new Error('TIMER_Q 需要实例槽位');
        setTemp(instr.dst, mem.timerQ.get(instr.a.slot) ?? false);
        break;
      case OP.NOT:
        setTemp(instr.dst, !valueOf(instr.a));
        break;
      case OP.AND:
        setTemp(instr.dst, Boolean(valueOf(instr.a)) && Boolean(valueOf(instr.b)));
        break;
      case OP.OR:
        setTemp(instr.dst, Boolean(valueOf(instr.a)) || Boolean(valueOf(instr.b)));
        break;
      case OP.MOV:
        setTemp(instr.dst, valueOf(instr.a));
        break;
      case OP.STORE_BIT:
        if (!instr.dst) throw new Error('STORE_BIT 缺少目标');
        writeBit(instr.dst, Boolean(valueOf(instr.a)));
        break;
      case OP.SET_BIT:
        if (!instr.dst) throw new Error('SET_BIT 缺少目标');
        if (Boolean(valueOf(instr.a))) writeBit(instr.dst, true);
        break;
      case OP.RST_BIT:
        if (!instr.dst) throw new Error('RST_BIT 缺少目标');
        if (Boolean(valueOf(instr.a))) writeBit(instr.dst, false);
        break;
      case OP.TON: {
        if (!instr.dst || instr.dst.k !== 'slot') throw new Error('TON 需要实例槽位');
        // 简化：IN 为真即认为完成（定时语义不在编译层验证范围）
        mem.timerQ.set(instr.dst.slot, Boolean(valueOf(instr.a)));
        break;
      }
      case OP.JMP:
        next = labels.get(labelId(instr.dst)) ?? block.instrs.length;
        break;
      case OP.JMPC:
        if (Boolean(valueOf(instr.a))) next = labels.get(labelId(instr.dst)) ?? block.instrs.length;
        break;
      default:
        throw new Error(`迷你解释器未覆盖操作码 0x${instr.op.toString(16)}`);
    }
    pc = next;
  }
}

function blockOf(result: CompileResult, rungId: string): IRBlock {
  const pou = result.ir?.pous[0];
  const block = pou?.blocks.find((item) => item.rungId === rungId);
  if (!block) throw new Error(`找不到梯级块：${rungId}`);
  return block;
}

function countOp(block: IRBlock, op: number): number {
  return block.instrs.filter((instr) => instr.op === op).length;
}

function errorCodes(result: CompileResult): string[] {
  return result.errors.map((error) => error.code);
}

function hasCode(result: CompileResult, code: string): boolean {
  return result.errors.some((error) => error.code === code);
}

function displayWidth(text: string): number {
  let width = 0;
  for (const char of text) width += /[\u4e00-\u9fa5]/.test(char) ? 2 : 1;
  return width;
}

function consoleTable(headers: string[], rows: string[][]): string[] {
  const widths = headers.map((header, column) =>
    Math.max(displayWidth(header), ...rows.map((row) => displayWidth(row[column] ?? ''))),
  );
  const line = (cells: string[]) =>
    widths.map((width, column) => `${cells[column] ?? ''}${' '.repeat(Math.max(0, width - displayWidth(cells[column] ?? '')))}`).join(' | ');
  return [line(headers), widths.map((width) => '-'.repeat(width)).join('-+-'), ...rows.map(line)];
}

/* ---------------- 用例 ---------------- */

const PERF_RUNGS = 64;
const PERF_ELEMENTS = 16;
const PERF_WARMUP = 3;
const PERF_SAMPLES = 20;
const PERF_BUDGET_MS = 50;

function buildPerfProject(): LadderProject {
  const rungs: RungSpec[] = [];
  for (let r = 0; r < PERF_RUNGS; r += 1) {
    const elements: ElementSpec[] = [];
    for (let c = 0; c < PERF_ELEMENTS - 1; c += 1) {
      elements.push(elementOf(c % 3 === 0 ? 'NC' : 'NO', `X${c}`));
    }
    // 用 SET 而非 COIL：64 梯级无法凑出 64 个互不重复的 COIL 地址，想让压力用例 0 error
    elements.push(elementOf('SET', `M${r % 30}`));
    rungs.push({ comment: `压力梯级 ${r + 1}`, elements });
  }
  const variables: VariableSpec[] = [];
  for (let c = 0; c < PERF_ELEMENTS - 1; c += 1) variables.push({ address: `X${c}`, name: `输入 X${c}` });
  for (let m = 0; m < 30; m += 1) variables.push({ address: `M${m}`, name: `中间继电器 M${m}` });
  return fixture('perf-64x16', rungs, variables);
}

export function runCompileChecks(): CompileCheckResult {
  const assertions: Assertion[] = [];
  const log: string[] = [];
  const check = (name: string, passed: boolean, detail: string) => {
    assertions.push({ name, passed, detail });
  };

  /* ---- 1. 默认电机模板 ---- */
  const motorTemplate = getTemplate('motor-forward-reverse');
  if (!motorTemplate) throw new Error('默认模板不存在');
  const motor = motorTemplate.build();
  const motorResult = compileProject(motor);
  const motorErrors = motorResult.errors.filter((error) => error.severity === 'error');
  check(
    '默认电机模板编译 0 error',
    motorErrors.length === 0,
    motorErrors.length === 0 ? `诊断 ${motorResult.errors.length} 条（含 warning）` : motorErrors.map((e) => `${e.code}:${e.message}`).join('；'),
  );
  check(
    '默认电机模板产出可执行 IR',
    motorResult.ir !== null && motorResult.stats.rungCount === motor.rungs.length,
    motorResult.ir ? `梯级 ${motorResult.stats.rungCount} / 指令 ${motorResult.stats.instrCount} / 临时槽 ${motorResult.stats.tempSlots}` : 'ir = null',
  );
  check(
    '默认电机模板指纹稳定',
    compileProject(motor).fingerprint === motorResult.fingerprint,
    motorResult.fingerprint,
  );

  const motorWithNewPreset = motorTemplate.build();
  const presetRung = motorWithNewPreset.rungs.find((rung) => rung.elements.some((element) => element.kind === 'TON'));
  if (presetRung) {
    presetRung.elements = presetRung.elements.map((element) =>
      element.kind === 'TON' ? { ...element, presetMs: (element.presetMs ?? 0) + 1 } : element,
    );
  }
  check(
    '定时器预设变化改变指纹',
    compileProject(motorWithNewPreset).fingerprint !== motorResult.fingerprint,
    `原 ${motorResult.fingerprint} / 改后 ${compileProject(motorWithNewPreset).fingerprint}`,
  );

  // 指令表结构 & 区属性
  const firstBlock = blockOf(motorResult, motor.rungs[0].id);
  check(
    '并联自锁梯级使用短路控制流（JMPC + 标号）',
    countOp(firstBlock, OP.JMPC) >= 1 && firstBlock.labels.length >= 2,
    `JMPC ${countOp(firstBlock, OP.JMPC)} 条 / 标号 ${firstBlock.labels.length} 个`,
  );

  const allInstrs = motorResult.ir ? motorResult.ir.pous[0].blocks.flatMap((block) => block.instrs) : [];
  const qWrite = allInstrs.find((instr) => instr.op === OP.STORE_BIT && instr.access?.area === 'Q');
  check(
    'Q 区写入标记为扫描末提交',
    qWrite?.access?.visibility === 'SCAN_END_COMMIT',
    qWrite ? `${qWrite.comment}｜${qWrite.access?.visibility}` : '未找到 Q 区写入',
  );
  const qRead = allInstrs.find((instr) => instr.op === OP.LOAD_BIT && instr.access?.area === 'Q');
  check(
    'Q 区读取标记为上一扫描末提交',
    qRead?.access?.visibility === 'PREV_SCAN_COMMIT',
    qRead ? `${qRead.comment}｜${qRead.access?.visibility}` : '未找到 Q 区读取',
  );
  const iRead = allInstrs.find((instr) => instr.op === OP.LOAD_BIT && instr.access?.area === 'I');
  check(
    'I 区读取标记为扫描头锁存',
    iRead?.access?.visibility === 'SCAN_HEAD_LATCH',
    iRead ? `${iRead.comment}｜${iRead.access?.visibility}` : '未找到 I 区读取',
  );
  const policyM = motorResult.memoryMap.areaPolicies.find((policy) => policy.area === 'M');
  const policyI = motorResult.memoryMap.areaPolicies.find((policy) => policy.area === 'I');
  check(
    '区可见性矩阵：M 单映像 / I 只读',
    policyM?.read === 'IMMEDIATE' && policyM?.write === 'IMMEDIATE' && policyI?.write === 'FORBIDDEN',
    `M 读=${policyM?.read} 写=${policyM?.write}；I 写=${policyI?.write}`,
  );

  const t0Symbol = motorResult.memoryMap.symbols.find((symbol) => symbol.symbolId === 'T0');
  const t0Instance = motorResult.memoryMap.instances.find((instance) => instance.symbolId === 'T0');
  check(
    '定时器拥有独立实例槽（不按 T 地址当存储）',
    t0Symbol?.slot !== undefined && t0Instance?.sizeBytes === 16 && Boolean(t0Instance?.fields.length),
    `T0 slot=${t0Symbol?.slot} 字节偏移=${t0Instance?.byteOffset} 大小=${t0Instance?.sizeBytes}B`,
  );
  const timerContact = allInstrs.find((instr) => instr.op === OP.TIMER_Q);
  check(
    'T 触点编译为 TIMER_Q 读实例完成位',
    Boolean(timerContact) && timerContact?.a?.k === 'slot',
    timerContact ? (timerContact.comment ?? 'TIMER_Q') : '未找到 TIMER_Q',
  );
  const tempSection = motorResult.memoryMap.sections.find((section) => section.area === 'L');
  check(
    '临时栈单独成段并计入总字节',
    Boolean(tempSection) && tempSection!.byteLength === motorResult.stats.tempSlots * 8,
    tempSection ? `tempBytes=${motorResult.memoryMap.tempBytes} / totalBytes=${motorResult.memoryMap.totalBytes}` : '缺少 L 段',
  );

  /* ---- 2. 并联互锁关键路径（迷你解释器求值） ---- */
  const latchMem = (): MiniMemory => ({ bits: new Map(), timerQ: new Map() });
  const runLatch = (inputs: Record<string, boolean>): boolean => {
    const mem = latchMem();
    for (const [key, value] of Object.entries(inputs)) mem.bits.set(key, value);
    evalBlock(blockOf(motorResult, motor.rungs[0].id), mem);
    return mem.bits.get('Q0') ?? false;
  };
  const latchCases: Array<[Record<string, boolean>, boolean, string]> = [
    [{ I0: true, I2: false, I3: false, Q1: false }, true, '启动按下 → 正转输出'],
    [{ I0: false, Q0: true, I2: false, I3: false, Q1: false }, true, '松开按钮 → 自身并联支路自锁'],
    [{ I0: true, Q0: false, I2: false, I3: false, Q1: true }, false, '反转已得电 → 互锁断开'],
    [{ I0: true, I2: true, I3: false, Q1: false }, false, '停止按下 → 常闭断开'],
  ];
  const latchFailures = latchCases.filter(([inputs, expected]) => runLatch(inputs) !== expected);
  check(
    '并联互锁关键路径求值正确（4 条路径）',
    latchFailures.length === 0,
    latchFailures.length === 0
      ? latchCases.map(([, expected, label]) => `${label}=${expected}`).join('；')
      : latchFailures.map(([, expected, label]) => `${label}（期望 ${expected}）不符`).join('；'),
  );

  /* ---- 3. (A·B) ∥ C 并联组求值 ---- */
  const branchProject = fixture(
    'fixture-branch',
    [
      {
        comment: '(I0.0·I0.1) ∥ I0.2 → Q0.0',
        elements: [
          elementOf('NO', 'X0', { parallelGroup: 'pg', parallelBranch: 0 }),
          elementOf('NO', 'X1', { parallelGroup: 'pg', parallelBranch: 0 }),
          elementOf('NO', 'X2', { parallelGroup: 'pg', parallelBranch: 1 }),
          elementOf('COIL', 'Y0'),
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
  const branchResult = compileProject(branchProject);
  const branchBlock = branchResult.ir ? blockOf(branchResult, branchProject.rungs[0].id) : null;
  const runBranch = (a: boolean, b: boolean, c: boolean): boolean => {
    const mem: MiniMemory = { bits: new Map([['I0', a], ['I1', b], ['I2', c]]), timerQ: new Map() };
    evalBlock(blockOf(branchResult, branchProject.rungs[0].id), mem);
    return mem.bits.get('Q0') ?? false;
  };
  const branchCases: Array<[boolean, boolean, boolean, boolean, string]> = [
    [true, true, false, true, 'A·B 成立'],
    [true, false, false, false, 'A 单独不成立'],
    [false, false, true, true, 'C 单独成立'],
    [false, false, false, false, '全部不成立'],
  ];
  const branchFailures = branchCases.filter(([a, b, c, expected]) => runBranch(a, b, c) !== expected);
  check(
    '并联组按短路求值（A·B ∥ C 真值表 4 条）',
    branchFailures.length === 0,
    branchFailures.length === 0
      ? branchCases.map(([a, b, c, expected]) => `${a}${b}${c}→${expected}`).join('；')
      : branchFailures.map(([, , , expected, label]) => `${label}（期望 ${expected}）不符`).join('；'),
  );
  check(
    '并联组未被展开成顺序 AND（A·B ∥ C 只有 1 条 AND）',
    branchBlock !== null && countOp(branchBlock, OP.AND) === 1 && countOp(branchBlock, OP.JMPC) === 2,
    branchBlock ? `AND=${countOp(branchBlock, OP.AND)} / JMPC=${countOp(branchBlock, OP.JMPC)} / JMP=${countOp(branchBlock, OP.JMP)}` : 'ir = null',
  );

  /* ---- 4. 错误示例：双线圈 + 缺互锁 ---- */
  const brokenTemplate = getTemplate('broken-interlock');
  if (!brokenTemplate) throw new Error('错误示例模板不存在');
  const broken = brokenTemplate.build();
  const brokenResult = compileProject(broken);
  check(
    '错误示例检出双线圈（E2008）',
    hasCode(brokenResult, 'E2008'),
    `codes=${[...new Set(errorCodes(brokenResult))].join(',')}`,
  );
  check(
    '错误示例检出缺少互锁（E2009）',
    hasCode(brokenResult, 'E2009'),
    brokenResult.errors.find((error) => error.code === 'E2009')?.message ?? '未检出',
  );
  check(
    '有 error 时不产出可执行 IR / 指令表',
    brokenResult.ir === null && brokenResult.listing.lines.length === 0,
    `ir=${brokenResult.ir === null ? 'null' : 'object'} / listing ${brokenResult.listing.lines.length} 行`,
  );
  check(
    '诊断指纹稳定（两次编译一致）',
    compileProject(broken).fingerprint === brokenResult.fingerprint,
    brokenResult.fingerprint,
  );

  /* ---- 5. 类型不匹配 / 写只读区 ---- */
  const typeProject = fixture(
    'fixture-type',
    [
      { comment: '写输入区', elements: [elementOf('NO', 'X0'), elementOf('COIL', 'X1')] },
      { comment: '线圈写定时器', elements: [elementOf('NO', 'X0'), elementOf('COIL', 'T0')] },
      { comment: 'TON 用 Y 地址', elements: [elementOf('NO', 'X0'), elementOf('TON', 'Y0', { presetMs: 1000 })] },
    ],
    [
      { address: 'X0', name: '启动' },
      { address: 'X1', name: '输入' },
      { address: 'Y0', name: '输出' },
      { address: 'T0', name: '定时器', type: 'TIMER' },
    ],
  );
  const typeResult = compileProject(typeProject);
  check(
    '类型不匹配给出 E3010 / E3002',
    hasCode(typeResult, 'E3010') && hasCode(typeResult, 'E3002'),
    [...new Set(errorCodes(typeResult))].join(','),
  );

  /* ---- 6. 未定义地址（warning + 隐式分配） ---- */
  const undefinedProject = fixture(
    'fixture-undefined',
    [{ comment: '引用未声明的 Y5', elements: [elementOf('NO', 'X0'), elementOf('COIL', 'Y5')] }],
    [{ address: 'X0', name: '启动' }],
  );
  const undefinedResult = compileProject(undefinedProject);
  const y5Symbol = undefinedResult.memoryMap.symbols.find((symbol) => symbol.symbolId === 'Y5');
  check(
    '未定义地址给出 W2004 并隐式分配',
    hasCode(undefinedResult, 'W2004') && y5Symbol?.declared === false && undefinedResult.ir !== null,
    y5Symbol ? `Y5 declared=${y5Symbol.declared} / warnings=${errorCodes(undefinedResult).join(',')}` : 'Y5 未分配',
  );

  /* ---- 7. 计数器：IR 落地 + 参数校验 ---- */
  const counterProject = fixture(
    'fixture-counter',
    [
      {
        comment: 'CTU 计数',
        elements: [
          elementOf('NO', 'X0'),
          elementOf('CTU', 'C0', { counter: { preset: 10, reset: 'M1' } }),
        ],
      },
      { comment: '完成位触点', elements: [elementOf('NO', 'C0.Q'), elementOf('COIL', 'Y0')] },
      { comment: '当前值比较', elements: [elementOf('CMP', '', { compare: { op: '>=', left: 'C0.CV', right: '5' } }), elementOf('COIL', 'Y1')] },
    ],
    [
      { address: 'X0', name: '计数' },
      { address: 'M1', name: '复位' },
      { address: 'C0', name: '计数器', type: 'COUNTER' },
      { address: 'Y0', name: '完成' },
      { address: 'Y1', name: '中间值' },
    ],
  );
  const counterResult = compileProject(counterProject);
  const counterListing = JSON.stringify(counterResult.listing.lines);
  const counterInstance = counterResult.memoryMap.instances.find((instance) => instance.area === 'C');
  check(
    'CTU 编译为真实 IR（CTU / CNT_Q / CNT_CV / GE），并分配 C 实例',
    counterResult.ir !== null &&
      counterResult.errors.every((error) => error.severity !== 'error') &&
      ['CTU', 'CNT_Q', 'CNT_CV', 'GE'].every((mnemonic) => counterListing.includes(mnemonic)) &&
      Boolean(counterInstance) &&
      counterInstance?.initial === 10,
    counterResult.errors.map((error) => error.code).join(',') || '无诊断',
  );
  check(
    '计数器实例类型为 CTU / 预设值初值 10',
    counterInstance?.fbTypeId === 'CTU' && counterInstance?.initial === 10,
    `fbTypeId=${counterInstance?.fbTypeId ?? '缺失'} / initial=${counterInstance?.initial ?? '缺失'}`,
  );

  const counterRangeProject = fixture(
    'fixture-counter-range',
    [
      {
        comment: '预设值越界',
        elements: [elementOf('NO', 'X0'), elementOf('CTU', 'C0', { counter: { preset: 40000, reset: 'M1' } })],
      },
    ],
    [{ address: 'X0', name: '计数' }, { address: 'M1', name: '复位' }],
  );
  const counterRangeResult = compileProject(counterRangeProject);
  check(
    '计数器预设值越界报 E3016',
    hasCode(counterRangeResult, 'E3016') && counterRangeResult.ir === null,
    counterRangeResult.errors.find((error) => error.code === 'E3016')?.message ?? '未报错',
  );

  const dupCounterProject = fixture(
    'fixture-dup-counter',
    [
      { comment: 'C0 第一处', elements: [elementOf('NO', 'X0'), elementOf('CTU', 'C0', { counter: { preset: 5, reset: 'M1' } })] },
      { comment: 'C0 第二处', elements: [elementOf('NO', 'X1'), elementOf('CTU', 'C0', { counter: { preset: 9, reset: 'M1' } })] },
    ],
    [
      { address: 'X0', name: 'A' },
      { address: 'X1', name: 'B' },
      { address: 'M1', name: '复位' },
      { address: 'C0', name: 'C0', type: 'COUNTER' },
    ],
  );
  const dupCounterResult = compileProject(dupCounterProject);
  check(
    '同一 C 地址多实例报 E2010',
    hasCode(dupCounterResult, 'E2010'),
    dupCounterResult.errors.find((error) => error.code === 'E2010')?.message ?? '未报错',
  );

  /* ---- 7b. 比较触点 / 运算块 / 字变量 ---- */
  const wordProject = fixture(
    'fixture-word',
    [
      {
        comment: 'MW0 累加',
        elements: [
          elementOf('NO', 'X0'),
          elementOf('MATH', '', { math: { op: 'ADD', dst: 'MW0', a: 'MW0', b: '1' } }),
        ],
      },
      {
        comment: 'MW0 >= 10',
        elements: [
          elementOf('CMP', '', { compare: { op: '>=', left: 'MW0', right: '10' } }),
          elementOf('COIL', 'Y0'),
        ],
      },
    ],
    [
      { address: 'X0', name: '累加' },
      { address: 'Y0', name: '阈值' },
      { address: 'MW0', name: '字变量', type: 'DINT' },
    ],
  );
  const wordResult = compileProject(wordProject);
  const wordListing = JSON.stringify(wordResult.listing.lines);
  const mwSymbol = wordResult.memoryMap.symbols.find((symbol) => symbol.symbolId === 'MW0');
  check(
    '比较触点 / ADD 运算块产出 GE / ADD，MW0 按 DINT 分配',
    wordResult.ir !== null &&
      wordResult.errors.every((error) => error.severity !== 'error') &&
      ['GE', 'ADD'].every((mnemonic) => wordListing.includes(mnemonic)) &&
      mwSymbol?.area === 'MW' &&
      mwSymbol?.type.kind === 'elementary' &&
      mwSymbol.type.id === 'DINT',
    wordResult.errors.map((error) => error.code).join(',') || '无诊断',
  );

  const divZeroProject = fixture(
    'fixture-div-zero',
    [
      {
        comment: '常量除零',
        elements: [
          elementOf('NO', 'X0'),
          elementOf('MATH', '', { math: { op: 'DIV', dst: 'MW0', a: 'MW0', b: '0' } }),
        ],
      },
    ],
    [{ address: 'X0', name: '使能' }, { address: 'MW0', name: '字', type: 'DINT' }],
  );
  const divZeroResult = compileProject(divZeroProject);
  check(
    '常量除零报 E3020',
    hasCode(divZeroResult, 'E3020'),
    divZeroResult.errors.find((error) => error.code === 'E3020')?.message ?? '未报错',
  );

  const iwWriteProject = fixture(
    'fixture-iw-write',
    [
      {
        comment: '写只读输入字 IW0',
        elements: [
          elementOf('NO', 'X0'),
          elementOf('MATH', '', { math: { op: 'MOV', dst: 'IW0', a: '10', b: '' } }),
        ],
      },
    ],
    [{ address: 'X0', name: '使能' }, { address: 'IW0', name: '输入字', type: 'INT' }],
  );
  const iwWriteResult = compileProject(iwWriteProject);
  check(
    '写只读字区 IW0 报 E3014',
    hasCode(iwWriteResult, 'E3014'),
    iwWriteResult.errors.find((error) => error.code === 'E3014')?.message ?? '未报错',
  );

  const wordRangeProject = fixture(
    'fixture-word-range',
    [
      {
        comment: 'MW99 越界',
        elements: [
          elementOf('NO', 'X0'),
          elementOf('MATH', '', { math: { op: 'MOV', dst: 'MW99', a: '1', b: '' } }),
        ],
      },
    ],
    [{ address: 'X0', name: '使能' }],
  );
  const wordRangeResult = compileProject(wordRangeProject);
  check(
    '字地址越界报 E3014',
    hasCode(wordRangeResult, 'E3014'),
    wordRangeResult.errors.find((error) => error.code === 'E3014')?.message ?? '未报错',
  );

  const undeclaredWordProject = fixture(
    'fixture-undeclared-word',
    [
      {
        comment: 'MW7 未声明',
        elements: [
          elementOf('CMP', '', { compare: { op: '>', left: 'MW7', right: '0' } }),
          elementOf('COIL', 'Y0'),
        ],
      },
    ],
    [{ address: 'Y0', name: '输出' }],
  );
  const undeclaredWordResult = compileProject(undeclaredWordProject);
  const mw7Symbol = undeclaredWordResult.memoryMap.symbols.find((symbol) => symbol.symbolId === 'MW7');
  check(
    '未声明字地址给出 W2010 并隐式分配 MW 符号',
    hasCode(undeclaredWordResult, 'W2010') && mw7Symbol?.declared === false && undeclaredWordResult.ir !== null,
    mw7Symbol ? `MW7 declared=${mw7Symbol.declared}` : 'MW7 未分配',
  );

  /* ---- 8. 定时器实例重复绑定 ---- */
  const dupTimerProject = fixture(
    'fixture-dup-timer',
    [
      { comment: '第一个 TON 用 T0', elements: [elementOf('NO', 'X0'), elementOf('TON', 'T0', { presetMs: 1000 })] },
      { comment: '第二个 TON 也用 T0', elements: [elementOf('NO', 'X1'), elementOf('TON', 'T0', { presetMs: 2000 })] },
    ],
    [
      { address: 'X0', name: '启动' },
      { address: 'X1', name: '启动 2' },
      { address: 'T0', name: '定时器', type: 'TIMER', presetMs: 1000 },
    ],
  );
  const dupTimerResult = compileProject(dupTimerProject);
  check(
    '同一 T 地址被两个实例占用报 E2007',
    hasCode(dupTimerResult, 'E2007'),
    dupTimerResult.errors.find((error) => error.code === 'E2007')?.message ?? '未报错',
  );

  /* ---- 9. 变量表重复地址 ---- */
  const dupVarProject = fixture(
    'fixture-dup-var',
    [{ comment: '正常驱动', elements: [elementOf('NO', 'X0'), elementOf('COIL', 'Y0')] }],
    [
      { address: 'X0', name: '启动' },
      { address: 'Y0', name: '输出 1' },
      { address: 'Y0', name: '输出 2' },
    ],
  );
  check('变量表重复地址报 E2002', hasCode(compileProject(dupVarProject), 'E2002'), errorCodes(compileProject(dupVarProject)).join(','));

  /* ---- 10. M 区本扫描内立即可见 ---- */
  const conveyorTemplate = getTemplate('conveyor-delay-stop');
  if (!conveyorTemplate) throw new Error('传送带模板不存在');
  const conveyor = conveyorTemplate.build();
  const conveyorResult = compileProject(conveyor);
  const conveyorInstrs = conveyorResult.ir ? conveyorResult.ir.pous[0].blocks.flatMap((block) => block.instrs) : [];
  const mWrite = conveyorInstrs.find((instr) => instr.op === OP.SET_BIT && instr.access?.area === 'M');
  const mRead = conveyorInstrs.find((instr) => instr.op === OP.LOAD_BIT && instr.access?.area === 'M');
  check(
    'M 区读写标记为立即可见（单映像）',
    mWrite?.access?.visibility === 'IMMEDIATE' && mRead?.access?.visibility === 'IMMEDIATE',
    `写=${mWrite?.access?.visibility} / 读=${mRead?.access?.visibility}`,
  );
  const converMem: MiniMemory = { bits: new Map([['I0', true], ['I3', false]]), timerQ: new Map() };
  evalBlock(blockOf(conveyorResult, conveyor.rungs[0].id), converMem);
  const m0AfterSet = converMem.bits.get('M0') ?? false;
  const motorRung = conveyor.rungs.findIndex((rung) => rung.elements.some((element) => element.kind === 'COIL' && element.address === 'Y0'));
  evalBlock(blockOf(conveyorResult, conveyor.rungs[motorRung].id), converMem);
  const q0SameScan = converMem.bits.get('Q0') ?? false;
  check(
    '同一扫描内 SET M0 后立刻读到（M 单映像）',
    m0AfterSet && q0SameScan,
    `M0=${m0AfterSet} → 同扫描 Y0=${q0SameScan}`,
  );

  /* ---- 11. 地址换算单一实现 ---- */
  check(
    '位/字换算只有一套实现（bitIndexOf / bitToWord / wordToBitRange）',
    bitIndexOf(1, 2) === 10 &&
      bitToWord(17).word === 1 &&
      bitToWord(17).bit === 1 &&
      wordToBitRange(1).from === 16 &&
      wordToBitRange(1).to === 31 &&
      wordByteOffset(1) === 2 &&
      bitsToBytes(18) === 4,
    `bitIndexOf(1,2)=${bitIndexOf(1, 2)}；bitToWord(17)={${bitToWord(17).word},${bitToWord(17).bit}}；wordToBitRange(1)=[${wordToBitRange(1).from},${wordToBitRange(1).to}]；bitsToBytes(18)=${bitsToBytes(18)}`,
  );
  const parsed = parseAddress('I1.2');
  const resolved = resolveAddress('I1.2');
  check(
    'IR 地址解析复用 utils/address（I1.2 → X10）',
    parsed?.index === 10 && resolved?.canonical === 'X10' && resolved?.ref.area === 'I',
    `parseAddress=${parsed?.area}${parsed?.index} / resolveAddress=${resolved?.canonical} / area=${resolved?.ref.area} / 显示=${formatAddress('X10', 'iec')}`,
  );

  /* ---- 12. 64 梯级编译耗时 ---- */
  const perfProject = buildPerfProject();
  for (let i = 0; i < PERF_WARMUP; i += 1) compileProject(perfProject);
  const samples: number[] = [];
  for (let i = 0; i < PERF_SAMPLES; i += 1) {
    const started = performance.now();
    compileProject(perfProject);
    samples.push(performance.now() - started);
  }
  const sorted = [...samples].sort((left, right) => left - right);
  const avg = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  const perfResult = compileProject(perfProject);
  check(
    `64 梯级 × ${PERF_ELEMENTS} 元件编译耗时 < ${PERF_BUDGET_MS}ms`,
    avg < PERF_BUDGET_MS && p95 < PERF_BUDGET_MS,
    `avg ${avg.toFixed(2)}ms / p95 ${p95.toFixed(2)}ms / max ${sorted[sorted.length - 1].toFixed(2)}ms / min ${sorted[0].toFixed(2)}ms（${samples.length} 次采样，指令 ${perfResult.stats.instrCount} 条）`,
  );
  check(
    '压力用例编译无 error',
    perfResult.errors.filter((error) => error.severity === 'error').length === 0,
    `诊断 ${perfResult.errors.length} 条`,
  );

  /* ---- 多 POU / 功能块（v3） ---- */
  const pouAssertions = runPouChecks();
  for (const assertion of pouAssertions) check(assertion.name, assertion.passed, assertion.detail);

  /* ---- ST 前端（v3.x） ---- */
  const stAssertions = runStChecks();
  for (const assertion of stAssertions) check(assertion.name, assertion.passed, assertion.detail);

  /* ---- 功能块库（v5） ---- */
  const libraryAssertions = runLibraryChecks();
  for (const assertion of libraryAssertions) check(assertion.name, assertion.passed, assertion.detail);

  /* ---- 语言视图：FBD / IL（v5） ---- */
  const viewAssertions = runViewChecks();
  for (const assertion of viewAssertions) check(assertion.name, assertion.passed, assertion.detail);

  /* ---- 输出 ---- */
  const failures = assertions.filter((assertion) => !assertion.passed);
  log.push('LadderMind AI · 编译前端检查（IR + LD lowering）');
  log.push(`断言 ${assertions.length} 条，失败 ${failures.length} 条`);
  log.push('');
  log.push('一、断言明细');
  for (const assertion of assertions) {
    log.push(`${assertion.passed ? 'PASS' : 'FAIL'}  ${assertion.name}  —  ${assertion.detail}`);
  }

  log.push('');
  log.push('二、默认电机模板：指令表（前 20 行）');
  log.push(...motorResult.listing.text.split('\n').slice(0, 20));

  log.push('');
  log.push('三、默认电机模板：交叉引用表（前 20 行）');
  log.push(...buildCrossRefTable(motorResult.crossRef).text.split('\n').slice(0, 20));

  log.push('');
  log.push('四、内存布局（默认电机模板）');
  log.push(
    ...consoleTable(
      ['区', '宽度', '容量', '已用', '基址', '字节', '读可见性'],
      motorResult.memoryMap.sections.map((section) => [
        section.area,
        section.width,
        String(section.count),
        String(section.used),
        String(section.baseByte),
        String(section.byteLength),
        section.visibility,
      ]),
    ),
  );
  log.push(`totalBytes=${motorResult.memoryMap.totalBytes} / tempBytes=${motorResult.memoryMap.tempBytes} / 实例=${motorResult.memoryMap.instances.length}`);
  log.push('');
  log.push('五、多 POU / 功能块');
  for (const assertion of pouAssertions) {
    log.push(`${assertion.passed ? 'PASS' : 'FAIL'}  ${assertion.name}  —  ${assertion.detail}`);
  }
  log.push('');
  log.push('六、ST 前端（v3.x）');
  for (const assertion of stAssertions) {
    log.push(`${assertion.passed ? 'PASS' : 'FAIL'}  ${assertion.name}  —  ${assertion.detail}`);
  }
  log.push('');
  log.push('七、功能块库（v5）');
  for (const assertion of libraryAssertions) {
    log.push(`${assertion.passed ? 'PASS' : 'FAIL'}  ${assertion.name}  —  ${assertion.detail}`);
  }
  log.push('');
  log.push('八、语言视图 FBD / IL（v5）');
  for (const assertion of viewAssertions) {
    log.push(`${assertion.passed ? 'PASS' : 'FAIL'}  ${assertion.name}  —  ${assertion.detail}`);
  }
  log.push('');
  log.push('九、性能');
  log.push(
    `64 梯级 × ${PERF_ELEMENTS} 元件：avg ${avg.toFixed(2)}ms / p95 ${p95.toFixed(2)}ms / max ${sorted[sorted.length - 1].toFixed(2)}ms / min ${sorted[0].toFixed(2)}ms`,
  );
  log.push('');
  log.push(`结果：${assertions.length - failures.length}/${assertions.length} 通过${failures.length === 0 ? '，全部通过' : `，${failures.length} 条失败`}`);

  return { ok: failures.length === 0, log: log.join('\n') };
}
