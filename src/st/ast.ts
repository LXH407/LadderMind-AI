/**
 * ST 子集 AST。
 *
 * 只覆盖本阶段明确支持的语法（docs/compiler-and-instruction-set.md 附录 B）：
 * 赋值、IF/ELSIF/ELSE、CASE、FOR、WHILE、RETURN、EXIT、FB 调用与函数调用；
 * 所有节点带源码位置，降级到 IR 时写入 `SourceLoc.statementId`，供编辑器错误高亮。
 *
 * 数组 / UDT / SFC / 指针不在 AST 里留占位节点：解析阶段直接报 E7003，
 * 避免"能解析但执行不了"的假象。
 */

export interface StPos {
  /** 1 起始行号 */
  line: number;
  /** 1 起始列号 */
  column: number;
  /** 0 起始字符偏移 */
  offset: number;
}

export interface StRange {
  start: StPos;
  end: StPos;
}

/** 名称路径：`timer.Q` → ['timer','Q']；`FB.Func` → ['FB','Func']；地址 `I0.0` → ['I0.0'] */
export type NamePath = string[];

export type StExpr =
  | { kind: 'literal'; literal: 'BOOL' | 'INT' | 'REAL' | 'TIME'; value: boolean | number; range: StRange }
  | { kind: 'path'; path: NamePath; range: StRange }
  /** 带下标 / 字段的引用：recipes[2].temp、buf[i]、recipe.temp */
  | { kind: 'ref'; path: NamePath; accesses: StAccess[]; range: StRange }
  | { kind: 'call'; callee: NamePath; args: StArg[]; range: StRange }
  | { kind: 'unary'; op: '-' | '+' | 'NOT'; operand: StExpr; range: StRange }
  | { kind: 'binary'; op: StBinaryOp; left: StExpr; right: StExpr; range: StRange };

/** 数组下标 / UDT 字段访问 */
export type StAccess =
  | { kind: 'member'; name: string; range: StRange }
  | { kind: 'index'; index: StExpr; range: StRange };

/** 左值设计ator：buf[3] / recipe.temp / recipes[i].temp */
export interface StDesignator {
  path: NamePath;
  accesses: StAccess[];
  range: StRange;
}

export type StBinaryOp =
  | '+'
  | '-'
  | '*'
  | '/'
  | 'MOD'
  | '**'
  | '='
  | '<>'
  | '<'
  | '>'
  | '<='
  | '>='
  | 'AND'
  | 'OR'
  | 'XOR';

export interface StArg {
  /** 命名实参（`IN := X`）才有；位置实参为 undefined */
  name?: string;
  value: StExpr;
  range: StRange;
}

export interface StCaseLabel {
  from: number;
  /** 单值标签时 to === from */
  to: number;
  range: StRange;
}

export type StStmt =
  | { kind: 'assign'; target: StDesignator; value: StExpr; range: StRange }
  | { kind: 'call'; callee: NamePath; args: StArg[]; range: StRange }
  | { kind: 'if'; branches: Array<{ cond: StExpr; body: StStmt[] }>; elseBody?: StStmt[]; range: StRange }
  | { kind: 'case'; selector: StExpr; clauses: Array<{ labels: StCaseLabel[]; body: StStmt[] }>; elseBody?: StStmt[]; range: StRange }
  | { kind: 'for'; variable: NamePath; from: StExpr; to: StExpr; by?: StExpr; body: StStmt[]; range: StRange }
  | { kind: 'while'; cond: StExpr; body: StStmt[]; range: StRange }
  | { kind: 'return'; value?: StExpr; range: StRange }
  | { kind: 'exit'; range: StRange }
  | { kind: 'empty'; range: StRange };

export interface StProgram {
  statements: StStmt[];
  range: StRange;
}

/** 遍历语句树（语义分析与 lowering 共用；不进入表达式） */
export function walkStatements(statements: StStmt[], visit: (stmt: StStmt) => void): void {
  for (const stmt of statements) {
    visit(stmt);
    switch (stmt.kind) {
      case 'if':
        for (const branch of stmt.branches) walkStatements(branch.body, visit);
        if (stmt.elseBody) walkStatements(stmt.elseBody, visit);
        break;
      case 'case':
        for (const clause of stmt.clauses) walkStatements(clause.body, visit);
        if (stmt.elseBody) walkStatements(stmt.elseBody, visit);
        break;
      case 'for':
      case 'while':
        walkStatements(stmt.body, visit);
        break;
      default:
        break;
    }
  }
}

/** 遍历表达式（含调用实参） */
export function walkExpr(expr: StExpr, visit: (expr: StExpr) => void): void {
  visit(expr);
  switch (expr.kind) {
    case 'unary':
      walkExpr(expr.operand, visit);
      break;
    case 'binary':
      walkExpr(expr.left, visit);
      walkExpr(expr.right, visit);
      break;
    case 'call':
      for (const arg of expr.args) walkExpr(arg.value, visit);
      break;
    case 'ref':
      for (const access of expr.accesses) {
        if (access.kind === 'index') walkExpr(access.index, visit);
      }
      break;
    default:
      break;
  }
}
