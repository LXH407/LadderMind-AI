/**
 * 规则：数组下标常量越界（编译期可判定的常量下标）。
 *
 * 覆盖范围：
 * - 所有 POU 的梯形图元件地址 / 操作数（如 `buf[3]`、`recipes[0].temp`）；
 * - 所有 ST 体的常量下标（`buf[3] := 10;`、`recipes[9].temp`）。
 *
 * 运行期变量下标不在此规则范围内（由 VM 的 R3001 诊断 + 钳制策略处理）。
 */
import type { LadderElement, LadderProject, Pou, RuleContext, RuleDefinition, RuleIssue, Rung } from '../types';
import { getPous } from '../project/pous';
import { buildProjectLayout } from '../compiler/pouScope';
import {
  elementaryInfo,
  parseDesignator,
  resolveDesignator,
  type DesignatorAccess,
} from '../compiler/dataTypes';
import { scanStCode } from './stScan';

function elementDesignators(element: LadderElement): Array<{ raw: string; role: string }> {
  const out: Array<{ raw: string; role: string }> = [];
  if (element.kind !== 'INTERLOCK' && element.address) out.push({ raw: element.address, role: `${element.kind} 地址` });
  if (element.compare) {
    out.push({ raw: element.compare.left, role: '比较左操作数' }, { raw: element.compare.right, role: '比较右操作数' });
  }
  if (element.math) {
    out.push({ raw: element.math.dst, role: '运算目标' }, { raw: element.math.a, role: '运算 a' });
    if (element.math.b) out.push({ raw: element.math.b, role: '运算 b' });
  }
  if (element.counter) {
    if (typeof element.counter.preset === 'string') out.push({ raw: element.counter.preset, role: '计数器预设值' });
    if (element.counter.reset) out.push({ raw: element.counter.reset, role: '计数器复位' });
  }
  if (element.resetInput) out.push({ raw: element.resetInput, role: 'TONR 复位' });
  if (element.pid) {
    out.push(
      { raw: element.pid.pv, role: 'PID PV' },
      { raw: element.pid.sp, role: 'PID SP' },
      { raw: element.pid.mv, role: 'PID MV' },
      { raw: element.pid.autoInput, role: 'PID 自动位' },
      { raw: element.pid.manual, role: 'PID 手动值' },
    );
  }
  if (element.call) {
    for (const [pin, raw] of Object.entries(element.call.inputs ?? {})) if (raw) out.push({ raw, role: `CALL ${pin}` });
    for (const [pin, raw] of Object.entries(element.call.outputs ?? {})) if (raw) out.push({ raw, role: `CALL ${pin}` });
  }
  return out;
}

export const arrayIndexBoundsRule: RuleDefinition = {
  id: 'array-index-bounds',
  name: '数组下标越界',
  severity: 'error',
  description: '常量下标必须落在 ARRAY[lo..hi] 声明范围内；越界会在编译期报 E6026。',
  check(context: RuleContext): RuleIssue[] {
    const project: LadderProject = context.project;
    const layout = buildProjectLayout(project);
    const issues: RuleIssue[] = [];
    const seen = new Set<string>();

    const inspect = (
      pou: Pou,
      raw: string,
      role: string,
      rung?: Rung,
      element?: LadderElement,
    ) => {
      const designator = parseDesignator(raw);
      if (!designator || designator.accesses.length === 0) return;
      const scope = layout.scopes.get(pou.id);
      const binding = scope?.bindings.get(designator.root.toUpperCase());
      if (!binding || binding.kind === 'instance') return;
      const resolved = resolveDesignator(
        binding.name,
        binding.dataType ?? elementaryInfo(binding.type),
        binding.array,
        designator,
      );
      if (resolved.error?.code !== 'E6026') return;
      const key = `${pou.id}:${rung?.id ?? 'st'}:${raw}:${resolved.error.message}`;
      if (seen.has(key)) return;
      seen.add(key);
      issues.push({
        id: `array-index-bounds:${pou.id}:${rung?.id ?? raw}:${resolved.path}`,
        ruleId: 'array-index-bounds',
        severity: 'error',
        title: `数组下标越界：${resolved.path}`,
        description: `${pou.name}${rung ? ` 第 ${rung.order} 梯级` : ''} 的 ${role}「${raw}」使用了越界常量下标。${resolved.error.message}`,
        suggestion: '把常量下标改到声明范围内，或扩大 ARRAY[lo..hi] 的上下界。',
        rungId: rung?.id,
        rungIndex: rung?.order,
        elementId: element?.id,
        address: raw,
        pouId: pou.id,
        pouName: pou.name,
      });
    };

    for (const pou of getPous(project)) {
      if (pou.bodyKind !== 'st') {
        for (const rung of pou.rungs) {
          for (const element of rung.elements) {
            for (const { raw, role } of elementDesignators(element)) inspect(pou, raw, role, rung, element);
          }
        }
      } else {
        const scan = scanStCode(pou.stCode ?? '');
        if (!scan.parsed) continue;
        const scope = layout.scopes.get(pou.id);
        for (const ref of scan.refs) {
          const binding = scope?.bindings.get(ref.root);
          if (!binding || binding.kind === 'instance') continue;
          const accesses: DesignatorAccess[] = [];
          let dynamic = false;
          for (const access of ref.accesses) {
            if (access.kind === 'member') {
              accesses.push({ kind: 'member', name: access.name });
            } else {
              const expr = access.index;
              const constant =
                expr.kind === 'literal' && typeof expr.value === 'number'
                  ? expr.value
                  : expr.kind === 'unary' && expr.op === '-' && expr.operand.kind === 'literal' && typeof expr.operand.value === 'number'
                    ? -expr.operand.value
                    : null;
              if (constant === null) {
                dynamic = true;
                accesses.push({ kind: 'index', raw: '__runtime__' });
              } else {
                accesses.push({ kind: 'index', raw: String(constant) });
              }
            }
          }
          if (dynamic) continue;
          const resolved = resolveDesignator(
            binding.name,
            binding.dataType ?? elementaryInfo(binding.type),
            binding.array,
            { root: binding.name, accesses, raw: ref.path.join('.') },
          );
          if (resolved.error?.code !== 'E6026') continue;
          const key = `${pou.id}:st:${ref.range.start.line}:${ref.range.start.column}`;
          if (seen.has(key)) continue;
          seen.add(key);
          issues.push({
            id: `array-index-bounds:${pou.id}:st:${ref.range.start.line}:${ref.range.start.column}`,
            ruleId: 'array-index-bounds',
            severity: 'error',
            title: `数组下标越界：${resolved.path}`,
            description: `${pou.name} 的 ST 体第 ${ref.range.start.line} 行第 ${ref.range.start.column} 列引用了越界常量下标。${resolved.error.message}`,
            suggestion: '把常量下标改到声明范围内，或改用运行期变量下标（越界时 VM 会钳制并给 R3001 诊断）。',
            pouId: pou.id,
            pouName: pou.name,
            address: resolved.path,
          });
        }
      }
    }
    return issues;
  },
};
