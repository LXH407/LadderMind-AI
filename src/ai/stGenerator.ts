/**
 * 梯形图 → ST（结构化文本）生成器。
 * 演示模式在没有模型的情况下也用它现场生成代码卡，保证「像真的」。
 */
import type { LadderElement, LadderProject, Rung } from '../types';

const WRITE_KINDS: ReadonlyArray<LadderElement['kind']> = ['COIL', 'SET', 'RESET', 'TON'];

function isWrite(element: LadderElement): boolean {
  return WRITE_KINDS.includes(element.kind);
}

/** 触点表达式：NO → X0，NC → NOT X2；并联组 → (a OR b)；定时器触点写成 T0.Q */
function contactsExpression(elements: LadderElement[], timerAddresses: Set<string>): string {
  const contact = (element: LadderElement): string => {
    const name = timerAddresses.has(element.address) ? `${element.address}.Q` : element.address;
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
    const branches: string[] = [];
    while (index < elements.length && elements[index].parallelGroup === group) {
      branches.push(contact(elements[index]));
      index += 1;
    }
    parts.push(branches.length > 1 ? `(${branches.join(' OR ')})` : branches[0]);
  }
  return parts.length > 0 ? parts.join(' AND ') : 'TRUE';
}

function writeStatement(write: LadderElement, expression: string): string {
  switch (write.kind) {
    case 'COIL':
      return `${write.address} := ${expression};`;
    case 'SET':
      return `${write.address} := TRUE;`;
    case 'RESET':
      return `${write.address} := FALSE;`;
    case 'TON': {
      const presetMs = write.presetMs ?? 3000;
      const seconds = Math.round((presetMs / 1000) * 10) / 10;
      return `${write.address}(IN := ${expression}, PT := T#${seconds}s);`;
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
    lines.push(`  ${variable.address} : ${stType(variable)};  (* ${variable.name}${timer} *)`);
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
