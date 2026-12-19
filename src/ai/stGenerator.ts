/**
 * 梯形图 → ST（结构化文本）生成器。
 * 演示模式在没有模型的情况下也用它现场生成代码卡，保证「像真的」。
 *
 * 地址统一输出 IEC 习惯的 I/Q/M/T（X0 → I0.0、Y0 → Q0.0、M0 → M0.0、T0 → T0），
 * 与界面默认显示一致；内部项目数据仍是规范 X/Y/M/T 地址。
 */
import type { LadderElement, LadderProject, Rung } from '../types';
import { formatAddress } from '../utils/address';

const WRITE_KINDS: ReadonlyArray<LadderElement['kind']> = ['COIL', 'SET', 'RESET', 'TON'];

/** ST 中的地址写法（IEC） */
function stAddress(address: string): string {
  return formatAddress(address, 'iec');
}

function isWrite(element: LadderElement): boolean {
  return WRITE_KINDS.includes(element.kind);
}

/** 并联组按 parallelBranch 拆支路：支路内 AND，支路间 OR；老数据每个元件一条支路 */
function contactsExpression(elements: LadderElement[], timerAddresses: Set<string>): string {
  const contact = (element: LadderElement): string => {
    const name = timerAddresses.has(element.address) ? `${stAddress(element.address)}.Q` : stAddress(element.address);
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
    default:
      return '';
  }
}

function rungLines(rung: Rung, index: number, timerAddresses: Set<string>): string[] {
  const writeIndex = rung.elements.reduce((found, element, elementIndex) => (isWrite(element) ? elementIndex : found), -1);
  const header = `(* R${index + 1} ${rung.comment} *)`;
  if (writeIndex < 0) return [header, '(* 本梯级没有写入元件，未生成语句 *)'];
  const expression = contactsExpression(rung.elements.slice(0, writeIndex), timerAddresses);
  const write = rung.elements[writeIndex];
  return [header, writeStatement(write, expression)];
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
  if (variable.type === 'WORD') return 'INT';
  return 'BOOL';
}

/** 生成完整 ST 程序（含变量声明与每条梯级的语句） */
export function generateSt(project: LadderProject): string {
  const timerAddresses = new Set(
    project.variables.filter((variable) => variable.type === 'TIMER').map((variable) => variable.address),
  );
  const lines: string[] = [`PROGRAM ${programName(project)}`, 'VAR'];
  project.variables.forEach((variable) => {
    const timer = variable.type === 'TIMER' ? ` PT = ${Math.round((variable.presetMs ?? 0) / 100) / 10}s` : '';
    lines.push(`  ${stAddress(variable.address)} : ${stType(variable)};  (* ${variable.name}${timer} *)`);
  });
  lines.push('END_VAR', '');

  project.rungs.forEach((rung, index) => {
    lines.push(...rungLines(rung, index, timerAddresses), '');
  });

  lines.push('END_PROGRAM');
  return lines.join('\n');
}

/** 只生成语句部分（不含变量声明），用于「新增段」代码卡 */
export function generateStForRungs(rungs: Rung[], startIndex: number, timerAddresses = new Set<string>()): string {
  const blocks = rungs.map((rung, index) => rungLines(rung, startIndex + index, timerAddresses).join('\n'));
  return blocks.join('\n\n');
}
