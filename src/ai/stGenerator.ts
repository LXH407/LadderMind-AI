/**
 * 梯形图 → ST（结构化文本）生成器。
 * 演示模式在没有模型的情况下也用它现场生成代码卡，保证「像真的」。
 *
 * 地址统一输出 IEC 习惯的 I/Q/M/T/MW（X0 → I0.0、Y0 → Q0.0、M0 → M0.0、T0 → T0、MW0 → MW0），
 * 与界面默认显示一致；内部项目数据仍是规范 X/Y/M/T 地址。
 */
import type { LadderElement, LadderProject, Rung } from '../types';
import { formatAddress, parseAddress } from '../utils/address';

const WRITE_KINDS: ReadonlyArray<LadderElement['kind']> = [
  'COIL',
  'SET',
  'RESET',
  'TON',
  'CTU',
  'CTD',
  'CTUD',
  'MATH',
];

/** ST 中的地址写法（IEC） */
function stAddress(address: string): string {
  return formatAddress(address, 'iec');
}

function isWrite(element: LadderElement): boolean {
  return WRITE_KINDS.includes(element.kind);
}

/** 读实例地址（T / C）的完成位：T0.Q / C0.Q */
function memberAddress(address: string): string {
  const parsed = parseAddress(address);
  if (parsed && (parsed.area === 'T' || parsed.area === 'C')) {
    return parsed.member === 'CV' ? `${stAddress(address)}` : `${stAddress(address)}${parsed.member ? '' : '.Q'}`;
  }
  return stAddress(address);
}

/** 比较触点表达式：MW0 >= 10 / C0.CV >= 10 */
function compareExpression(element: LadderElement): string {
  const spec = element.compare ?? { op: '>=', left: 'MW0', right: '0' };
  const operand = (raw: string): string => {
    const parsed = parseAddress(raw);
    if (parsed?.member === 'CV') return stAddress(raw);
    return raw.trim().toUpperCase();
  };
  return `(${operand(spec.left)} ${spec.op} ${operand(spec.right)})`;
}

/** 并联组按 parallelBranch 拆支路：支路内 AND，支路间 OR；老数据每个元件一条支路 */
function contactsExpression(elements: LadderElement[]): string {
  const contact = (element: LadderElement): string => {
    if (element.kind === 'CMP') return compareExpression(element);
    const name = memberAddress(element.address);
    return element.kind === 'NC' ? `NOT ${name}` : name;
  };
  const parts: string[] = [];
  let index = 0;
  while (index < elements.length) {
    const element = elements[index];
    if (isWrite(element) || element.kind === 'INTERLOCK') {
      index += 1;
      continue;
    }
    const group = element.parallelGroup;
    if (!group) {
      parts.push(contact(element));
      index += 1;
      continue;
    }
    const groupElements: LadderElement[] = [];
    while (index < elements.length && elements[index].parallelGroup === group) {
      groupElements.push(elements[index]);
      index += 1;
    }
    const branches = new Map<string, string[]>();
    groupElements.forEach((groupElement, branchIndex) => {
      const key =
        groupElement.parallelBranch !== undefined ? `b${groupElement.parallelBranch}` : `i${branchIndex}`;
      const branch = branches.get(key) ?? [];
      branch.push(contact(groupElement));
      branches.set(key, branch);
    });
    const expressions = Array.from(branches.values()).map((branch) =>
      branch.length > 1 ? `(${branch.join(' AND ')})` : branch[0],
    );
    parts.push(expressions.length > 1 ? `(${expressions.join(' OR ')})` : expressions[0]);
  }
  return parts.length > 0 ? parts.join(' AND ') : 'TRUE';
}

/** 计数器预设值 / 复位输入 */
function counterPreset(element: LadderElement): string {
  const preset = element.counter?.preset ?? 0;
  return typeof preset === 'number' ? String(preset) : preset.trim().toUpperCase();
}

function counterCall(element: LadderElement, expression: string): string {
  const address = stAddress(element.address);
  const reset = element.counter?.reset ? memberAddress(element.counter.reset) : 'FALSE';
  const preset = counterPreset(element);
  if (element.kind === 'CTD') {
    return `CTD(${address}, CD := ${expression}, RESET := ${reset}, PV := ${preset});`;
  }
  if (element.kind === 'CTUD') {
    return `CTUD(${address}, CU := ${expression}, RESET := ${reset}, PV := ${preset});`;
  }
  return `CTU(${address}, CU := ${expression}, RESET := ${reset}, PV := ${preset});`;
}

function mathStatement(element: LadderElement): string {
  const spec = element.math ?? { op: 'MOV', dst: 'MW0', a: '0', b: '' };
  const dst = spec.dst.trim().toUpperCase();
  const a = spec.a.trim().toUpperCase();
  if (spec.op === 'MOV') return `${dst} := ${a};`;
  const b = spec.b.trim().toUpperCase();
  const operator = spec.op === 'ADD' ? '+' : spec.op === 'SUB' ? '-' : spec.op === 'MUL' ? '*' : '/';
  return `${dst} := ${a} ${operator} ${b};`;
}

function writeStatement(write: LadderElement, expression: string): string {
  const address = stAddress(write.address);
  switch (write.kind) {
    case 'COIL':
      return `${address} := ${expression};`;
    case 'SET':
      return `${address} := TRUE;`;
    case 'RESET':
      return `${address} := FALSE;`;
    case 'TON': {
      const presetMs = write.presetMs ?? 3000;
      const seconds = Math.round((presetMs / 1000) * 10) / 10;
      return `${address}(IN := ${expression}, PT := T#${seconds}s);`;
    }
    case 'CTU':
    case 'CTD':
    case 'CTUD':
      return counterCall(write, expression);
    case 'MATH':
      return mathStatement(write);
    default:
      return '';
  }
}

function rungLines(rung: Rung, index: number): string[] {
  const writeIndex = rung.elements.reduce((found, element, elementIndex) => (isWrite(element) ? elementIndex : found), -1);
  const header = `(* R${index + 1} ${rung.comment} *)`;
  if (writeIndex < 0) return [header, '(* 本梯级没有写入元件，未生成语句 *)'];
  const expression = contactsExpression(rung.elements.slice(0, writeIndex));
  const write = rung.elements[writeIndex];
  const statement = writeStatement(write, expression);
  // 比较触点用 IF 形式呈现条件语句；SET/RESET/MATH 没有"输出表达式"，必须用 IF 包住才等价
  const hasCompare = rung.elements.slice(0, writeIndex).some((element) => element.kind === 'CMP');
  const needsIf =
    expression !== 'TRUE' &&
    write.kind !== 'TON' &&
    (hasCompare || write.kind === 'SET' || write.kind === 'RESET' || write.kind === 'MATH');
  if (needsIf) {
    const condition = expression.startsWith('(') && expression.endsWith(')') ? expression.slice(1, -1) : expression;
    if (write.kind === 'COIL') {
      return [
        header,
        `IF ${condition} THEN`,
        `  ${stAddress(write.address)} := TRUE;`,
        'ELSE',
        `  ${stAddress(write.address)} := FALSE;`,
        'END_IF;',
      ];
    }
    return [header, `IF ${condition} THEN`, `  ${statement}`, 'END_IF;'];
  }
  return [header, statement];
}

function programName(project: LadderProject): string {
  const raw = project.meta.templateId ?? project.id ?? 'ladder';
  const cleaned = raw.replace(/[^A-Za-z0-9]/g, ' ').trim();
  if (!cleaned) return 'LadderProgram';
  return cleaned
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');
}

function stType(variable: LadderProject['variables'][number]): string {
  if (variable.type === 'TIMER') return 'TON';
  if (variable.type === 'COUNTER') return 'CTU';
  if (variable.type === 'WORD') return 'WORD';
  if (variable.type === 'INT') return 'INT';
  if (variable.type === 'DINT') return 'DINT';
  if (variable.type === 'REAL') return 'REAL';
  return 'BOOL';
}

/** 生成完整 ST 程序（含变量声明与每条梯级的语句） */
export function generateSt(project: LadderProject): string {
  const lines: string[] = [`PROGRAM ${programName(project)}`, 'VAR'];
  project.variables.forEach((variable) => {
    // C0.Q / C0.CV 是实例成员，不单独声明
    if (variable.address.includes('.')) return;
    const timer = variable.type === 'TIMER' ? ` PT = ${Math.round((variable.presetMs ?? 0) / 100) / 10}s` : '';
    lines.push(`  ${stAddress(variable.address)} : ${stType(variable)};  (* ${variable.name}${timer} *)`);
  });
  lines.push('END_VAR', '');

  project.rungs.forEach((rung, index) => {
    lines.push(...rungLines(rung, index), '');
  });

  lines.push('END_PROGRAM');
  return lines.join('\n');
}

/** 只生成语句部分（不含变量声明），用于「新增段」代码卡 */
export function generateStForRungs(rungs: Rung[], startIndex: number, _timerAddresses?: Set<string>): string {
  const blocks = rungs.map((rung, index) => rungLines(rung, startIndex + index).join('\n'));
  return blocks.join('\n\n');
}
