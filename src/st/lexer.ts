/**
 * ST 子集词法分析。
 *
 * 位置信息按 1 起始行 / 列记录，语法错误与 UI 行号高亮直接消费。
 * 注释支持 `(* ... *)`（可嵌套，符合 IEC 61131-3）与 `//` 行注释。
 * 时间字面量支持 `T#2s` / `TIME#500ms` / `T#1m30s`，统一折算为毫秒。
 */
import type { StPos, StRange } from './ast';

export type StTokenType = 'ident' | 'int' | 'real' | 'time' | 'op' | 'eof';

export interface StToken {
  t: StTokenType;
  /** 原始文本（标识符保留大小写） */
  text: string;
  /** 标识符的大写形式（关键字匹配用）；非标识符为空串 */
  upper: string;
  /** 数值字面量的值（INT / REAL / TIME 毫秒） */
  value?: number;
  range: StRange;
}

export interface StSyntaxIssue {
  /** E7001 词法 / E7002 语法 / E7003 不支持的构造 */
  code: string;
  message: string;
  line: number;
  column: number;
}

function pos(line: number, column: number, offset: number): StPos {
  return { line, column, offset };
}

function range(start: StPos, end: StPos): StRange {
  return { start, end };
}

const TIME_UNITS: Record<string, number> = {
  d: 86_400_000,
  h: 3_600_000,
  m: 60_000,
  s: 1_000,
  ms: 1,
  us: 0.001,
};

export interface StLexResult {
  tokens: StToken[];
  errors: StSyntaxIssue[];
}

export function lexSt(source: string): StLexResult {
  const tokens: StToken[] = [];
  const errors: StSyntaxIssue[] = [];
  let index = 0;
  let line = 1;
  let column = 1;
  const length = source.length;

  const here = (): StPos => pos(line, column, index);
  const advance = (count = 1): void => {
    for (let step = 0; step < count; step += 1) {
      const char = source[index];
      index += 1;
      if (char === '\n') {
        line += 1;
        column = 1;
      } else {
        column += 1;
      }
    }
  };
  const error = (code: string, message: string, start: StPos): void => {
    errors.push({ code, message, line: start.line, column: start.column });
  };

  const readTimeLiteral = (start: StPos, keyword: string): void => {
    // 当前 index 指向 '#'
    advance(); // '#'
    let total = 0;
    let digits = '';
    let sawUnit = false;
    while (index < length) {
      const char = source[index];
      if (/[0-9]/.test(char)) {
        digits += char;
        advance();
        continue;
      }
      if (/[a-zA-Z]/.test(char)) {
        let unit = char.toLowerCase();
        advance();
        if (index < length && source[index].toLowerCase() === 's' && unit === 'm') {
          unit = 'ms';
          advance();
        } else if (index < length && source[index].toLowerCase() === 's' && unit === 'u') {
          unit = 'us';
          advance();
        }
        const factor = TIME_UNITS[unit];
        if (factor === undefined || digits === '') {
          error('E7001', `时间字面量「${keyword}#${digits}${unit}」的单位无法识别。期望 d / h / m / s / ms，例如 T#2s。`, start);
          return;
        }
        total += Number(digits) * factor;
        digits = '';
        sawUnit = true;
        continue;
      }
      break;
    }
    if (!sawUnit || digits !== '') {
      error('E7001', `时间字面量「${keyword}#」不完整。期望类似 T#2s / T#500ms；请补数值与单位。`, start);
      return;
    }
    tokens.push({ t: 'time', text: source.slice(start.offset, index), upper: '', value: total, range: range(start, here()) });
  };

  while (index < length) {
    const char = source[index];

    // 空白 / 换行
    if (char === ' ' || char === '\t' || char === '\r' || char === '\n') {
      advance();
      continue;
    }

    // 行注释
    if (char === '/' && source[index + 1] === '/') {
      while (index < length && source[index] !== '\n') advance();
      continue;
    }

    // 块注释（可嵌套）
    if (char === '(' && source[index + 1] === '*') {
      const start = here();
      advance(2);
      let depth = 1;
      while (index < length && depth > 0) {
        if (source[index] === '(' && source[index + 1] === '*') {
          depth += 1;
          advance(2);
        } else if (source[index] === '*' && source[index + 1] === ')') {
          depth -= 1;
          advance(2);
        } else {
          advance();
        }
      }
      if (depth > 0) error('E7001', '块注释「(*」没有对应的「*)」。请补上注释结束符。', start);
      continue;
    }

    // 标识符 / 关键字 / 时间字面量
    if (/[A-Za-z_]/.test(char)) {
      const start = here();
      let text = '';
      while (index < length && /[A-Za-z0-9_]/.test(source[index])) {
        text += source[index];
        advance();
      }
      // 位地址 I0.0 / Q0.1 / M0.0 作为单个标识符（点后必须是数字）
      if (index < length && source[index] === '.' && /[0-9]/.test(source[index + 1] ?? '')) {
        text += '.';
        advance();
        while (index < length && /[0-9]/.test(source[index])) {
          text += source[index];
          advance();
        }
      }
      const upper = text.toUpperCase();
      if ((upper === 'T' || upper === 'TIME') && source[index] === '#') {
        readTimeLiteral(start, upper);
        continue;
      }
      tokens.push({ t: 'ident', text, upper, range: range(start, here()) });
      continue;
    }

    // 数字字面量
    if (/[0-9]/.test(char)) {
      const start = here();
      let text = '';
      while (index < length && /[0-9]/.test(source[index])) {
        text += source[index];
        advance();
      }
      let real = false;
      if (source[index] === '.' && /[0-9]/.test(source[index + 1] ?? '')) {
        real = true;
        text += '.';
        advance();
        while (index < length && /[0-9]/.test(source[index])) {
          text += source[index];
          advance();
        }
      }
      tokens.push({
        t: real ? 'real' : 'int',
        text,
        upper: '',
        value: Number(text),
        range: range(start, here()),
      });
      continue;
    }

    // 字符串：本阶段不支持
    if (char === '\'' || char === '"') {
      const start = here();
      error('E7003', 'ST 子集暂不支持字符串字面量（STRING）。请改用数值 / 时间 / 布尔字面量。', start);
      advance();
      while (index < length && source[index] !== '\n' && source[index] !== char) advance();
      if (source[index] === char) advance();
      continue;
    }

    // 运算符
    const start = here();
    const two = source.slice(index, index + 2);
    if (two === ':=' || two === '<=' || two === '>=' || two === '<>' || two === '**') {
      advance(2);
      tokens.push({ t: 'op', text: two, upper: '', range: range(start, here()) });
      continue;
    }
    if ('+-*/=<>();,.#[]:^%&'.includes(char)) {
      advance();
      tokens.push({ t: 'op', text: char, upper: '', range: range(start, here()) });
      continue;
    }

    error('E7001', `无法识别的字符「${char}」。ST 子集不支持该符号；请删除或改写。`, start);
    advance();
  }

  const end = here();
  tokens.push({ t: 'eof', text: '', upper: '', range: range(end, end) });
  return { tokens, errors };
}
