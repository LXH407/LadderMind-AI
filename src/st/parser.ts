/**
 * ST 子集递归下降语法分析。
 *
 * 设计取舍：
 * - 只接受本阶段真正能降为 IR 的语句；遇到数组 / UDT / SFC / 指针等构造
 *   立即报 E7003，绝不"解析成功但降级时静默忽略"；
 * - 语法错误统一抛出一个带行列的中文诊断（E7002），由 `parseSt` 捕获；
 * - CASE 标签只允许整数常量与 `a..b` 范围，与"整数选择器"的边界一致。
 */
import type {
  NamePath,
  StAccess,
  StArg,
  StBinaryOp,
  StCaseLabel,
  StDesignator,
  StExpr,
  StProgram,
  StRange,
  StStmt,
} from './ast';
import { lexSt, type StSyntaxIssue, type StToken } from './lexer';

class StParserError extends Error {
  issue: StSyntaxIssue;
  constructor(issue: StSyntaxIssue) {
    super(issue.message);
    this.issue = issue;
  }
}

export interface StParseResult {
  program: StProgram | null;
  errors: StSyntaxIssue[];
}

const UNSUPPORTED_KEYWORDS: Record<string, string> = {
  TYPE: '用户定义类型（TYPE / UDT）',
  STRUCT: '结构体（STRUCT / UDT）',
  END_STRUCT: '结构体（STRUCT / UDT）',
  ARRAY: '数组（ARRAY）',
  POINTER: '指针（POINTER / REF）',
  REF: '引用（REF / 指针）',
  SFC: '顺序功能图（SFC）',
  STEP: '顺序功能图（SFC）中的 STEP',
  TRANSITION: '顺序功能图（SFC）中的 TRANSITION',
  CONTINUE: 'CONTINUE（本子集只支持 EXIT）',
  JMP: 'JMP 标签跳转（本子集只支持结构化控制流）',
  LABEL: '标签（LABEL）',
  GOTO: 'GOTO 跳转',
  VAR: 'VAR 变量声明块',
  VAR_INPUT: 'VAR_INPUT 变量声明块',
  VAR_OUTPUT: 'VAR_OUTPUT 变量声明块',
  VAR_IN_OUT: 'VAR_IN_OUT 变量声明块',
  VAR_TEMP: 'VAR_TEMP 变量声明块',
  VAR_GLOBAL: 'VAR_GLOBAL 变量声明块',
  END_VAR: 'END_VAR 变量声明结束符',
  PROGRAM: 'PROGRAM / FUNCTION_BLOCK 包裹声明',
  FUNCTION_BLOCK: 'PROGRAM / FUNCTION_BLOCK 包裹声明',
  FUNCTION: 'FUNCTION 包裹声明',
  END_PROGRAM: 'PROGRAM 结束声明',
  END_FUNCTION: 'FUNCTION 结束声明',
  END_FUNCTION_BLOCK: 'FUNCTION_BLOCK 结束声明',
};

/** 顶层入口：先词法、再语法；任一步失败都返回可读诊断 */
export function parseSt(source: string): StParseResult {
  const lexed = lexSt(source);
  if (lexed.errors.length > 0) return { program: null, errors: lexed.errors };
  const parser = new Parser(lexed.tokens);
  try {
    return { program: parser.parseProgram(), errors: [] };
  } catch (error) {
    if (error instanceof StParserError) return { program: null, errors: [error.issue] };
    throw error;
  }
}

class Parser {
  private tokens: StToken[];
  private index = 0;

  constructor(tokens: StToken[]) {
    this.tokens = tokens;
  }

  private current(): StToken {
    return this.tokens[this.index];
  }

  private peek(offset = 1): StToken {
    return this.tokens[Math.min(this.index + offset, this.tokens.length - 1)];
  }

  private advance(): StToken {
    const token = this.current();
    if (token.t !== 'eof') this.index += 1;
    return token;
  }

  private isKeyword(word: string): boolean {
    const token = this.current();
    return token.t === 'ident' && token.upper === word;
  }

  private matchKeyword(word: string): boolean {
    if (!this.isKeyword(word)) return false;
    this.advance();
    return true;
  }

  private at(text: string): boolean {
    return this.current().t === 'op' && this.current().text === text;
  }

  private match(text: string): boolean {
    if (!this.at(text)) return false;
    this.advance();
    return true;
  }

  private fail(message: string, token: StToken = this.current()): never {
    throw new StParserError({
      code: 'E7002',
      message,
      line: token.range.start.line,
      column: token.range.start.column,
    });
  }

  private unsupported(what: string, token: StToken = this.current()): never {
    throw new StParserError({
      code: 'E7003',
      message: `ST 子集暂不支持${what}。请改用赋值、IF/CASE、FOR/WHILE、RETURN/EXIT、FB/函数调用；该构造不会被静默忽略。`,
      line: token.range.start.line,
      column: token.range.start.column,
    });
  }

  private expectOp(text: string, message: string): StToken {
    if (!this.at(text)) this.fail(message);
    return this.advance();
  }

  private expectKeyword(word: string, message: string): StToken {
    if (!this.isKeyword(word)) this.fail(message);
    return this.advance();
  }

  private rangeFrom(start: StToken): StRange {
    return { start: start.range.start, end: this.tokens[Math.max(0, this.index - 1)].range.end };
  }

  parseProgram(): StProgram {
    const start = this.current();
    const statements: StStmt[] = [];
    while (this.current().t !== 'eof') {
      statements.push(this.parseStatement());
    }
    return { statements, range: this.rangeFrom(start) };
  }

  private parseStatement(): StStmt {
    const token = this.current();
    if (token.t === 'ident') {
      const unsupported = UNSUPPORTED_KEYWORDS[token.upper];
      if (unsupported) this.unsupported(unsupported, token);
      if (token.upper === 'IF') return this.parseIf();
      if (token.upper === 'CASE') return this.parseCase();
      if (token.upper === 'FOR') return this.parseFor();
      if (token.upper === 'WHILE') return this.parseWhile();
      if (token.upper === 'RETURN') return this.parseReturn();
      if (token.upper === 'EXIT') return this.parseExit();
      if (
        token.upper === 'ELSIF' ||
        token.upper === 'ELSE' ||
        token.upper === 'END_IF' ||
        token.upper === 'END_CASE' ||
        token.upper === 'END_FOR' ||
        token.upper === 'END_WHILE' ||
        token.upper === 'THEN' ||
        token.upper === 'DO' ||
        token.upper === 'OF'
      ) {
        this.fail(`多余的「${token.text}」：当前位置没有对应的块语句。请检查 IF/CASE/FOR/WHILE 的结束符是否配对。`, token);
      }
    }

    if (this.match(';')) {
      return { kind: 'empty', range: this.rangeFrom(token) };
    }

    const target = this.parseDesignator('语句必须以赋值或调用开头，例如「Q0.0 := X0;」或「MyTimer(IN := X0, PT := T#2s);」。');
    if (this.match(':=')) {
      const value = this.parseExpression();
      if (this.at('^')) this.unsupported('指针解引用（^）');
      this.expectOp(';', '赋值语句缺少 \';\'。请在赋值表达式末尾补分号，例如「Q0.0 := X0;」。');
      return { kind: 'assign', target, value, range: this.rangeFrom(token) };
    }
    if (this.at('(') && target.accesses.length === 0) {
      const args = this.parseCallArgs();
      this.expectOp(';', '调用语句缺少 \';\'。请在右括号后补分号，例如「MyTimer(IN := X0);」。');
      return { kind: 'call', callee: target.path, args, range: this.rangeFrom(token) };
    }
    this.fail(
      '语句缺少赋值符号或调用括号。期望「目标 := 表达式;」或「实例/函数(参数);」；请检查该行。',
      this.current(),
    );
  }

  private parseIf(): StStmt {
    const start = this.advance(); // IF
    const branches: Array<{ cond: StExpr; body: StStmt[] }> = [];
    const cond = this.parseExpression();
    this.expectKeyword('THEN', 'IF 缺少 THEN。期望「IF <条件> THEN ... END_IF;」；请补上 THEN。');
    branches.push({ cond, body: this.parseBlock(['ELSIF', 'ELSE', 'END_IF']) });
    while (this.matchKeyword('ELSIF')) {
      const elsifCond = this.parseExpression();
      this.expectKeyword('THEN', 'ELSIF 缺少 THEN。期望「ELSIF <条件> THEN ...」；请补上 THEN。');
      branches.push({ cond: elsifCond, body: this.parseBlock(['ELSIF', 'ELSE', 'END_IF']) });
    }
    let elseBody: StStmt[] | undefined;
    if (this.matchKeyword('ELSE')) elseBody = this.parseBlock(['END_IF']);
    this.expectKeyword('END_IF', 'IF 缺少 END_IF。请在每个 IF/ELSIF 结构末尾补「END_IF;」。');
    this.match(';');
    return { kind: 'if', branches, elseBody, range: this.rangeFrom(start) };
  }

  private parseCase(): StStmt {
    const start = this.advance(); // CASE
    const selector = this.parseExpression();
    this.expectKeyword('OF', 'CASE 缺少 OF。期望「CASE <整数选择器> OF ... END_CASE;」；请补上 OF。');
    const clauses: Array<{ labels: StCaseLabel[]; body: StStmt[] }> = [];
    while (!this.isKeyword('ELSE') && !this.isKeyword('END_CASE') && this.current().t !== 'eof') {
      const labels = this.parseCaseLabels();
      this.expectOp(':', 'CASE 标签缺少 \':\'。期望「1: 语句;」或「1..3: 语句;」；请补冒号。');
      const body: StStmt[] = [];
      while (
        this.current().t !== 'eof' &&
        !this.isKeyword('ELSE') &&
        !this.isKeyword('END_CASE') &&
        !this.isCaseLabelStart()
      ) {
        body.push(this.parseStatement());
      }
      clauses.push({ labels, body });
    }
    let elseBody: StStmt[] | undefined;
    if (this.matchKeyword('ELSE')) {
      elseBody = [];
      while (this.current().t !== 'eof' && !this.isKeyword('END_CASE')) {
        elseBody.push(this.parseStatement());
      }
    }
    this.expectKeyword('END_CASE', 'CASE 缺少 END_CASE。请在每个 CASE 结构末尾补「END_CASE;」。');
    this.match(';');
    return { kind: 'case', selector, clauses, elseBody, range: this.rangeFrom(start) };
  }

  private isCaseLabelStart(): boolean {
    if (this.current().t === 'int') return true;
    if (this.at('-') && this.peek().t === 'int') return true;
    return false;
  }

  private parseCaseLabels(): StCaseLabel[] {
    const labels: StCaseLabel[] = [];
    for (;;) {
      const start = this.current();
      const from = this.parseSignedInteger('CASE 标签必须是整数常量（例如 1 或 1..3）。');
      let to = from;
      if (this.at('.') && this.peek().text === '.') {
        this.advance();
        this.advance();
        to = this.parseSignedInteger('CASE 范围标签的结束值必须是整数常量。');
      }
      labels.push({ from, to, range: this.rangeFrom(start) });
      if (!this.match(',')) break;
    }
    return labels;
  }

  private parseSignedInteger(message: string): number {
    let sign = 1;
    if (this.match('-')) sign = -1;
    else this.match('+');
    const token = this.current();
    if (token.t !== 'int') this.fail(message, token);
    this.advance();
    return sign * Number(token.value ?? 0);
  }

  private parseFor(): StStmt {
    const start = this.advance(); // FOR
    const variable = this.parsePath('FOR 缺少循环变量。期望「FOR i := 0 TO 9 DO ... END_FOR;」。');
    this.expectOp(':=', 'FOR 缺少 \':=\'。期望「FOR i := <初值> TO <终值> DO ...」。');
    const from = this.parseExpression();
    this.expectKeyword('TO', 'FOR 缺少 TO。期望「FOR i := 初值 TO 终值 DO ...」。');
    const to = this.parseExpression();
    let by: StExpr | undefined;
    if (this.matchKeyword('BY')) by = this.parseExpression();
    this.expectKeyword('DO', 'FOR 缺少 DO。期望「FOR i := 初值 TO 终值 DO ... END_FOR;」。');
    const body = this.parseBlock(['END_FOR']);
    this.expectKeyword('END_FOR', 'FOR 缺少 END_FOR。请在循环体末尾补「END_FOR;」。');
    this.match(';');
    return { kind: 'for', variable, from, to, by, body, range: this.rangeFrom(start) };
  }

  private parseWhile(): StStmt {
    const start = this.advance(); // WHILE
    const cond = this.parseExpression();
    this.expectKeyword('DO', 'WHILE 缺少 DO。期望「WHILE <条件> DO ... END_WHILE;」。');
    const body = this.parseBlock(['END_WHILE']);
    this.expectKeyword('END_WHILE', 'WHILE 缺少 END_WHILE。请在循环体末尾补「END_WHILE;」。');
    this.match(';');
    return { kind: 'while', cond, body, range: this.rangeFrom(start) };
  }

  private parseReturn(): StStmt {
    const start = this.advance(); // RETURN
    let value: StExpr | undefined;
    if (!this.at(';')) value = this.parseExpression();
    this.expectOp(';', 'RETURN 缺少 \';\'。期望「RETURN;」或「RETURN <表达式>;」。');
    return { kind: 'return', value, range: this.rangeFrom(start) };
  }

  private parseExit(): StStmt {
    const start = this.advance(); // EXIT
    this.expectOp(';', 'EXIT 缺少 \';\'。期望「EXIT;」并写在 FOR / WHILE 循环体内。');
    return { kind: 'exit', range: this.rangeFrom(start) };
  }

  /** 解析块：遇到任一终止关键字 / EOF 停止（不消费终止符） */
  private parseBlock(terminators: string[]): StStmt[] {
    const statements: StStmt[] = [];
    while (this.current().t !== 'eof') {
      const token = this.current();
      if (token.t === 'ident' && terminators.includes(token.upper)) break;
      statements.push(this.parseStatement());
    }
    return statements;
  }

  private parsePath(message: string): NamePath {
    const token = this.current();
    if (token.t !== 'ident') this.fail(message, token);
    const path: NamePath = [token.text];
    this.advance();
    while (this.at('.')) {
      const memberToken = this.peek();
      if (memberToken.t !== 'ident' && memberToken.t !== 'int') break;
      this.advance();
      const member = this.current();
      path.push(member.text);
      this.advance();
    }
    return path;
  }

  /** 路径 + 下标 / 字段访问（buf[3]、recipe.temp、recipes[i].temp） */
  private parseDesignator(message: string): StDesignator {
    const start = this.current();
    const path = this.parsePath(message);
    const accesses: StAccess[] = [];
    for (;;) {
      if (this.at('[')) {
        const bracket = this.advance();
        const index = this.parseExpression();
        if (this.at(',')) {
          this.fail('仅支持一维数组（ARRAY[lo..hi]），不支持多维下标 [i, j]。请拆成一维数组或把第二维展开成字段。', this.current());
        }
        this.expectOp(']', '数组下标缺少 \']\'。期望「buf[3]」形式；请补右方括号。');
        accesses.push({ kind: 'index', index, range: this.rangeFrom(bracket) });
        continue;
      }
      if (this.at('.')) {
        const dot = this.advance();
        const member = this.current();
        if (member.t !== 'ident' && member.t !== 'int') {
          this.fail('字段访问「.」后缺少字段名（例如 recipe.temp）。', member);
        }
        accesses.push({ kind: 'member', name: member.text, range: this.rangeFrom(dot) });
        this.advance();
        continue;
      }
      break;
    }
    return { path, accesses, range: this.rangeFrom(start) };
  }

  private parseCallArgs(): StArg[] {
    this.expectOp('(', '调用缺少左括号。');
    const args: StArg[] = [];
    if (!this.at(')')) {
      for (;;) {
        const start = this.current();
        let name: string | undefined;
        if (start.t === 'ident' && this.peek().t === 'op' && this.peek().text === ':=') {
          name = start.text;
          this.advance();
          this.advance();
        }
        const value = this.parseExpression();
        args.push({ name, value, range: this.rangeFrom(start) });
        if (!this.match(',')) break;
      }
    }
    this.expectOp(')', '调用参数缺少右括号 \')\'。请检查参数列表。');
    return args;
  }

  /* ---------------- 表达式优先级（低 → 高） ---------------- */

  private parseExpression(): StExpr {
    return this.parseOr();
  }

  private parseOr(): StExpr {
    let left = this.parseXor();
    while (this.matchKeyword('OR')) {
      const right = this.parseXor();
      left = { kind: 'binary', op: 'OR', left, right, range: { start: left.range.start, end: right.range.end } };
    }
    return left;
  }

  private parseXor(): StExpr {
    let left = this.parseAnd();
    while (this.matchKeyword('XOR')) {
      const right = this.parseAnd();
      left = { kind: 'binary', op: 'XOR', left, right, range: { start: left.range.start, end: right.range.end } };
    }
    return left;
  }

  private parseAnd(): StExpr {
    let left = this.parseEquality();
    while (this.isKeyword('AND') || this.at('&')) {
      this.advance();
      const right = this.parseEquality();
      left = { kind: 'binary', op: 'AND', left, right, range: { start: left.range.start, end: right.range.end } };
    }
    return left;
  }

  private parseEquality(): StExpr {
    let left = this.parseRelational();
    for (;;) {
      const op = this.at('=') ? '=' : this.at('<>') ? '<>' : null;
      if (!op) break;
      this.advance();
      const right = this.parseRelational();
      left = {
        kind: 'binary',
        op: op as StBinaryOp,
        left,
        right,
        range: { start: left.range.start, end: right.range.end },
      };
    }
    return left;
  }

  private parseRelational(): StExpr {
    let left = this.parseAdditive();
    for (;;) {
      const op = this.at('<') ? '<' : this.at('>') ? '>' : this.at('<=') ? '<=' : this.at('>=') ? '>=' : null;
      if (!op) break;
      this.advance();
      const right = this.parseAdditive();
      left = {
        kind: 'binary',
        op: op as StBinaryOp,
        left,
        right,
        range: { start: left.range.start, end: right.range.end },
      };
    }
    return left;
  }

  private parseAdditive(): StExpr {
    let left = this.parseMultiplicative();
    for (;;) {
      const op = this.at('+') ? '+' : this.at('-') ? '-' : null;
      if (!op) break;
      this.advance();
      const right = this.parseMultiplicative();
      left = {
        kind: 'binary',
        op: op as StBinaryOp,
        left,
        right,
        range: { start: left.range.start, end: right.range.end },
      };
    }
    return left;
  }

  private parseMultiplicative(): StExpr {
    let left = this.parsePower();
    for (;;) {
      const op = this.at('*') ? '*' : this.at('/') ? '/' : this.isKeyword('MOD') ? 'MOD' : null;
      if (!op) break;
      this.advance();
      const right = this.parsePower();
      left = {
        kind: 'binary',
        op: op as StBinaryOp,
        left,
        right,
        range: { start: left.range.start, end: right.range.end },
      };
    }
    return left;
  }

  private parsePower(): StExpr {
    const left = this.parseUnary();
    if (this.at('**')) {
      this.advance();
      const right = this.parsePower();
      return { kind: 'binary', op: '**', left, right, range: { start: left.range.start, end: right.range.end } };
    }
    return left;
  }

  private parseUnary(): StExpr {
    const token = this.current();
    if (this.match('-') || this.match('+')) {
      const op = token.text as '-' | '+';
      const operand = this.parseUnary();
      return { kind: 'unary', op, operand, range: { start: token.range.start, end: operand.range.end } };
    }
    if (this.matchKeyword('NOT')) {
      const operand = this.parseUnary();
      return { kind: 'unary', op: 'NOT', operand, range: { start: token.range.start, end: operand.range.end } };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): StExpr {
    const token = this.current();
    if (token.t === 'int') {
      this.advance();
      return { kind: 'literal', literal: 'INT', value: Number(token.value ?? 0), range: token.range };
    }
    if (token.t === 'real') {
      this.advance();
      return { kind: 'literal', literal: 'REAL', value: Number(token.value ?? 0), range: token.range };
    }
    if (token.t === 'time') {
      this.advance();
      return { kind: 'literal', literal: 'TIME', value: Number(token.value ?? 0), range: token.range };
    }
    if (token.t === 'op' && token.text === '(') {
      this.advance();
      const inner = this.parseExpression();
      this.expectOp(')', '表达式缺少右括号 \')\'。请检查括号是否配对。');
      return inner;
    }
    if (token.t === 'op' && token.text === '[') {
      this.unsupported('数组下标（[...]）', token);
    }
    if (token.t === 'op' && token.text === '^') {
      this.unsupported('指针解引用（^）', token);
    }
    if (token.t === 'ident') {
      if (token.upper === 'TRUE' || token.upper === 'FALSE') {
        this.advance();
        return { kind: 'literal', literal: 'BOOL', value: token.upper === 'TRUE', range: token.range };
      }
      if (UNSUPPORTED_KEYWORDS[token.upper]) this.unsupported(UNSUPPORTED_KEYWORDS[token.upper], token);
      const start = token;
      const designator = this.parseDesignator('表达式中的标识符不合法。');
      if (designator.accesses.length === 0 && this.at('(')) {
        const args = this.parseCallArgs();
        return { kind: 'call', callee: designator.path, args, range: this.rangeFrom(start) };
      }
      if (designator.accesses.length > 0) {
        return { kind: 'ref', path: designator.path, accesses: designator.accesses, range: designator.range };
      }
      return { kind: 'path', path: designator.path, range: this.rangeFrom(start) };
    }
    this.fail(
      `表达式不完整：遇到「${token.text || '文件末尾'}」。期望变量、地址、常数、TRUE/FALSE、T#时间或函数调用。`,
      token,
    );
  }
}
