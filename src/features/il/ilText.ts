/**
 * IL（指令表语言）文本 —— 指令表的 IEC 风格呈现。
 *
 * 映射规则（docs/compiler-and-instruction-set.md §6.6 有同一张表）：
 * - **每一条 IR 指令 = 一行 IL**，标签单独一行；因此 IL 行数（不含注释头）与
 *   「指令表按 POU 过滤后的行数」严格相等，可以逐行对照；
 * - 助记符按 IEC 61131-3 习惯改名（LOAD_BIT→LD、STORE_BIT→OUT、SET_BIT→S、
 *   RST_BIT→R、CALL→CAL、MOV→MOVE、EQ..GE 保持、EDGE_R/F→R_TRIG/F_TRIG）；
 * - 操作数按 IR 的 dst / a / b / c 顺序原样列出（含编译器临时槽 t0、t1…），
 *   不做栈式重写：**这是三地址 IL 呈现，不是可以直接回编译的栈式 IL**（第一版明确不做 IL 反向编译）；
 * - 定时器 / 计数器的状态读取补上成员后缀（T0.Q / C0.CV），与源码语义对齐；
 * - FB 调用从**源元件**取 `FB 类型 + 实例名`，写成 `CAL <fbType>, <instance>`，
 *   引脚绑定放在行尾注释里（引脚名来自 FB 定义，和 FBD / LD 面板同源）。
 */
import type { LadderElement, LadderProject, Pou } from '../../types';
import type { ListingLine } from '../../ir/types';
import { getCompileArtifact } from '../../engine';

/** IR 助记符 → IEC 风格 IL 助记符（未列出的保持原名，不假装翻译） */
const IL_MNEMONICS: Record<string, string> = {
  LOAD_BIT: 'LD',
  LOAD_LOCAL: 'LD',
  STORE_BIT: 'OUT',
  STORE_LOCAL: 'OUT',
  SET_BIT: 'S',
  SET_LOCAL: 'S',
  RST_BIT: 'R',
  RST_LOCAL: 'R',
  TIMER_Q: 'LD',
  TIMER_ET: 'LD',
  CNT_Q: 'LD',
  CNT_CV: 'LD',
  EDGE_R: 'R_TRIG',
  EDGE_F: 'F_TRIG',
  CALL: 'CAL',
  MOV: 'MOVE',
  RET: 'RET',
  JMP: 'JMP',
  JMPC: 'JMPC',
  LOAD_IDX: 'LD_IDX',
  STORE_IDX: 'ST_IDX',
};

/** 读取实例成员时补后缀：TIMER_Q 读 .Q、TIMER_ET 读 .ET、CNT_CV 读 .CV */
const MEMBER_SUFFIX: Record<string, string> = {
  TIMER_Q: '.Q',
  TIMER_ET: '.ET',
  CNT_Q: '.Q',
  CNT_CV: '.CV',
};

export interface IlLine {
  index: number;
  /** 指令地址（与指令表一致，纯展示） */
  address: string;
  kind: 'label' | 'instr';
  mnemonic: string;
  operands: string;
  comment: string;
  rungOrder?: number;
  elementId?: string;
}

export interface IlText {
  lines: IlLine[];
  /** 纯 IL 文本（含 `;` 注释头），用于复制 / 导出 */
  text: string;
  /** 指令表里该 POU 的行数（含标签），用于逐行对照验收 */
  listingCount: number;
  errors: string[];
}

/** 把 `dst=t0, a=I0.0` 拆成有序键值对（值里不含 `, key=`，按此切分） */
function splitOperands(raw: string): Array<{ name: string; value: string }> {
  if (!raw.trim()) return [];
  const parts: string[] = [];
  let buffer = '';
  for (let index = 0; index < raw.length; index += 1) {
    if (raw.startsWith(', ', index)) {
      const rest = raw.slice(index + 2);
      if (/^[A-Za-z][A-Za-z0-9_]*=/.test(rest)) {
        parts.push(buffer);
        buffer = '';
        index += 1;
        continue;
      }
    }
    buffer += raw[index];
  }
  if (buffer) parts.push(buffer);
  return parts.map((part) => {
    const equals = part.indexOf('=');
    if (equals < 0) return { name: '', value: part.trim() };
    return { name: part.slice(0, equals).trim(), value: part.slice(equals + 1).trim() };
  });
}

function findElement(project: LadderProject, line: ListingLine): LadderElement | undefined {
  if (!line.elementId) return undefined;
  for (const pou of project.pous ?? []) {
    for (const rung of pou.rungs) {
      if (line.rungId && rung.id !== line.rungId) continue;
      const hit = rung.elements.find((element) => element.id === line.elementId);
      if (hit) return hit;
    }
  }
  return undefined;
}

function callOperands(element: LadderElement): string {
  const call = element.call;
  if (!call) return '';
  return `${call.fbType || 'FB'}, ${call.instance || '未声明'}`;
}

/** 单行 IL：助记符 + 操作数（IR 顺序），必要时补实例成员后缀 */
function toIlLine(line: ListingLine, element: LadderElement | undefined): { mnemonic: string; operands: string } {
  const mnemonic = IL_MNEMONICS[line.mnemonic] ?? line.mnemonic;
  if (line.kind === 'label') return { mnemonic: line.mnemonic, operands: '' };
  if (line.mnemonic === 'CALL' && element) return { mnemonic: 'CAL', operands: callOperands(element) };
  const operands = splitOperands(line.operands);
  const suffix = MEMBER_SUFFIX[line.mnemonic];
  if (suffix && operands.length >= 2) {
    // dst, inst → dst, inst.Q（读定时器 / 计数器成员）
    const [, inst] = operands;
    return {
      mnemonic,
      operands: [operands[0].value, `${inst.value}${suffix}`].filter(Boolean).join(', '),
    };
  }
  return { mnemonic, operands: operands.map((item) => item.value).join(', ') };
}

/** 纯映射：指令表行 → IL 行（不含编译调用，便于 Node 里对拍） */
export function mapListingToIl(
  listing: ListingLine[],
  project: LadderProject,
  pouId: string,
): { lines: IlLine[]; listingCount: number } {
  const scoped = listing.filter((line) => line.pouId === pouId);
  const lines: IlLine[] = scoped.map((line, index) => {
    const element = line.kind === 'instr' ? findElement(project, line) : undefined;
    const converted = toIlLine(line, element);
    return {
      index,
      address: line.address,
      kind: line.kind,
      mnemonic: converted.mnemonic,
      operands: converted.operands,
      comment: line.comment,
      rungOrder: line.rungOrder,
      elementId: line.elementId,
    };
  });
  return { lines, listingCount: scoped.length };
}

function renderIlText(pou: Pou, lines: IlLine[], compilerVersion: string, fingerprint: string): string {
  const header = [
    '; LadderMind AI · IL 视图（只读）',
    `; POU: ${pou.name}（${pou.kind}）`,
    `; 指令数: ${lines.filter((line) => line.kind === 'instr').length} / 标签数: ${lines.filter((line) => line.kind === 'label').length}`,
    '; 三地址 IL：每条 IR 指令一行，t0/t1… 为编译器临时槽；本视图不做 IL 反向编译',
    `; 编译器: ${compilerVersion || '—'} · 指纹: ${fingerprint}`,
  ];
  const body = lines.map((line) => {
    const padding = Math.max(0, 7 - line.mnemonic.length);
    const head = `${line.mnemonic}${' '.repeat(padding)}${line.operands ? ` ${line.operands}` : ''}`;
    return line.comment ? `${head}    (* ${line.comment} *)` : head;
  });
  return [...header, ...body].join('\n');
}

/** 生成某个 POU 的 IL 文本（只读视图，不反向编译） */
export function buildIlText(pou: Pou, project: LadderProject): IlText {
  const { result } = getCompileArtifact(project);
  const errors = result.errors
    .filter((error) => error.severity === 'error')
    .map((error) => `${error.code} ${error.message}`);
  const { lines, listingCount } = mapListingToIl(result.listing.lines, project, pou.id);
  return {
    lines,
    text: renderIlText(pou, lines, result.ir?.compilerVersion ?? '', result.fingerprint),
    listingCount,
    errors,
  };
}
