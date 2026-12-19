/**
 * ST 体轻量扫描（规则 / 故障盲盒共用）：不执行语义分析，只收集引用与写入。
 * 解析失败时返回 `parsed:false`，规则应给出「ST 体无法扫描」的明确提示而不是静默跳过。
 */
import type { NamePath, StAccess, StExpr, StStmt, StRange } from '../st/ast';
import { walkExpr } from '../st/ast';
import { parseSt } from '../st/parser';

export interface StRef {
  root: string;
  path: NamePath;
  accesses: StAccess[];
  range: StRange;
}

export interface StScanResult {
  parsed: boolean;
  error?: string;
  refs: StRef[];
  /** 被赋值的根名（大写） */
  assigned: Set<string>;
  /** 调用的函数 / FB 根名（大写） */
  calls: Set<string>;
}

export function scanStCode(code: string): StScanResult {
  const parsed = parseSt(code ?? '');
  const refs: StRef[] = [];
  const assigned = new Set<string>();
  const calls = new Set<string>();
  if (!parsed.program) {
    return { parsed: false, error: parsed.errors[0]?.message, refs, assigned, calls };
  }
  const program = parsed.program;
  const visitExpr = (expr: StExpr) => {
    walkExpr(expr, (node) => {
      if (node.kind === 'path') {
        refs.push({ root: node.path[0].toUpperCase(), path: node.path, accesses: [], range: node.range });
      } else if (node.kind === 'ref') {
        refs.push({ root: node.path[0].toUpperCase(), path: node.path, accesses: node.accesses, range: node.range });
      } else if (node.kind === 'call') {
        calls.add(node.callee[0].toUpperCase());
      }
    });
  };
  for (const stmt of walkAll(program.statements)) {
    switch (stmt.kind) {
      case 'assign':
        refs.push({ root: stmt.target.path[0].toUpperCase(), path: stmt.target.path, accesses: stmt.target.accesses, range: stmt.target.range });
        assigned.add(stmt.target.path[0].toUpperCase());
        visitExpr(stmt.value);
        break;
      case 'call':
        calls.add(stmt.callee[0].toUpperCase());
        for (const arg of stmt.args) visitExpr(arg.value);
        break;
      case 'if':
        for (const branch of stmt.branches) visitExpr(branch.cond);
        break;
      case 'case':
        visitExpr(stmt.selector);
        break;
      case 'for':
        assigned.add(stmt.variable[0].toUpperCase());
        refs.push({ root: stmt.variable[0].toUpperCase(), path: stmt.variable, accesses: [], range: stmt.range });
        visitExpr(stmt.from);
        visitExpr(stmt.to);
        if (stmt.by) visitExpr(stmt.by);
        break;
      case 'while':
        visitExpr(stmt.cond);
        break;
      case 'return':
        if (stmt.value) visitExpr(stmt.value);
        break;
      default:
        break;
    }
  }
  return { parsed: true, refs, assigned, calls };
}

/** 递归展开语句（含 IF/CASE/FOR/WHILE 子体） */
function* walkAll(statements: StStmt[]): Generator<StStmt> {
  for (const stmt of statements) {
    yield stmt;
    if (stmt.kind === 'if') {
      for (const branch of stmt.branches) yield* walkAll(branch.body);
      if (stmt.elseBody) yield* walkAll(stmt.elseBody);
    } else if (stmt.kind === 'case') {
      for (const clause of stmt.clauses) yield* walkAll(clause.body);
      if (stmt.elseBody) yield* walkAll(stmt.elseBody);
    } else if (stmt.kind === 'for' || stmt.kind === 'while') {
      yield* walkAll(stmt.body);
    }
  }
}
