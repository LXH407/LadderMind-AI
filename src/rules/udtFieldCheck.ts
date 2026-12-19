/**
 * 规则：UDT 字段不存在 / UDT 变量未初始化。
 *
 * - 字段不存在：`recipe.nope`、`recipes[2].nope` 等设计ator 在 UDT 定义里找不到字段（编译期 E6029）；
 * - 未初始化：某 POU 声明了 UDT / UDT 数组变量，但整个体中没有任何写入（LD 线圈 / MATH 目标 / CALL 输出 / ST 赋值）。
 */
import type { LadderElement, LadderProject, RuleContext, RuleDefinition, RuleIssue, Rung } from '../types';
import { getPous } from '../project/pous';
import { buildProjectLayout } from '../compiler/pouScope';
import type { PouScope } from '../compiler/pouScope';
import { elementaryInfo, parseDesignator, resolveDesignator, type DesignatorAccess } from '../compiler/dataTypes';
import { scanStCode } from './stScan';

function designatorsOf(element: LadderElement): string[] {
  const out: string[] = [];
  if (element.kind !== 'INTERLOCK' && element.address) out.push(element.address);
  if (element.compare) out.push(element.compare.left, element.compare.right);
  if (element.math) {
    out.push(element.math.dst, element.math.a);
    if (element.math.b) out.push(element.math.b);
  }
  if (element.counter) {
    if (typeof element.counter.preset === 'string') out.push(element.counter.preset);
    if (element.counter.reset) out.push(element.counter.reset);
  }
  if (element.pid) out.push(element.pid.pv, element.pid.sp, element.pid.mv, element.pid.autoInput, element.pid.manual);
  if (element.call) {
    for (const raw of Object.values(element.call.inputs ?? {})) if (raw) out.push(raw);
    for (const raw of Object.values(element.call.outputs ?? {})) if (raw) out.push(raw);
  }
  return out;
}

const WRITE_KINDS = new Set(['COIL', 'SET', 'RST']);

export const udtFieldCheckRule: RuleDefinition = {
  id: 'udt-field-check',
  name: 'UDT 字段 / 初始化检查',
  severity: 'warning',
  description: 'UDT 字段必须存在；声明的 UDT 变量至少要被写入一次，否则运行期值为 0。',
  check(context: RuleContext): RuleIssue[] {
    const project: LadderProject = context.project;
    const layout = buildProjectLayout(project);
    const issues: RuleIssue[] = [];
    const missing = new Set<string>();

    const inspectDesignator = (
      pouId: string,
      pouName: string,
      layoutScope: PouScope | undefined,
      raw: string,
      rung?: Rung,
      element?: LadderElement,
      stPos?: { line: number; column: number },
    ) => {
      const designator = parseDesignator(raw);
      if (!designator || designator.accesses.length === 0) return;
      const binding = layoutScope?.bindings.get(designator.root.toUpperCase());
      if (!binding || binding.kind === 'instance') return;
      const resolved = resolveDesignator(
        binding.name,
        binding.dataType ?? elementaryInfo(binding.type),
        binding.array,
        designator,
      );
      if (resolved.error?.code !== 'E6029') return;
      const key = `${pouId}:${rung?.id ?? 'st'}:${raw}:${resolved.error.message}`;
      if (missing.has(key)) return;
      missing.add(key);
      issues.push({
        id: `udt-field-check:${pouId}:${rung?.id ?? `${stPos?.line ?? 0}:${stPos?.column ?? 0}`}:${raw}`,
        ruleId: 'udt-field-check',
        severity: 'error',
        title: `UDT 字段不存在：${raw}`,
        description: `${pouName}${rung ? ` 第 ${rung.order} 梯级` : stPos ? ` 的 ST 体第 ${stPos.line} 行` : ''} 引用了不存在的 UDT 字段。${resolved.error.message}`,
        suggestion: '按 TYPE 定义修正字段名，或先在项目类型定义里补该字段。',
        rungId: rung?.id,
        rungIndex: rung?.order,
        elementId: element?.id,
        address: raw,
        pouId,
        pouName,
      });
    };

    for (const pou of getPous(project)) {
      const scope = layout.scopes.get(pou.id);
      if (!scope) continue;
      const scan = pou.bodyKind === 'st' ? scanStCode(pou.stCode ?? '') : null;

      // 1) 字段不存在
      if (pou.bodyKind === 'st' && scan?.parsed) {
        for (const ref of scan.refs) {
          const accesses: DesignatorAccess[] = ref.accesses.map((access) =>
            access.kind === 'member'
              ? { kind: 'member', name: access.name }
              : {
                  kind: 'index',
                  raw:
                    access.index.kind === 'literal' && typeof access.index.value === 'number'
                      ? String(access.index.value)
                      : '__runtime__',
                },
          );
          const binding = scope.bindings.get(ref.root);
          if (!binding || binding.kind === 'instance') continue;
          const resolved = resolveDesignator(
            binding.name,
            binding.dataType ?? elementaryInfo(binding.type),
            binding.array,
            { root: binding.name, accesses, raw: ref.path.join('.') },
          );
          if (resolved.error?.code !== 'E6029') continue;
          const key = `${pou.id}:st:${ref.range.start.line}:${ref.range.start.column}`;
          if (missing.has(key)) continue;
          missing.add(key);
          issues.push({
            id: `udt-field-check:${pou.id}:st:${ref.range.start.line}:${ref.range.start.column}`,
            ruleId: 'udt-field-check',
            severity: 'error',
            title: `UDT 字段不存在：${resolved.path}`,
            description: `${pou.name} 的 ST 体第 ${ref.range.start.line} 行第 ${ref.range.start.column} 列引用了不存在的 UDT 字段。${resolved.error.message}`,
            suggestion: '按 TYPE 定义修正字段名，或先在项目类型定义里补该字段。',
            address: resolved.path,
            pouId: pou.id,
            pouName: pou.name,
          });
        }
      } else if (pou.bodyKind !== 'st') {
        for (const rung of pou.rungs) {
          for (const element of rung.elements) {
            for (const raw of designatorsOf(element)) inspectDesignator(pou.id, pou.name, scope, raw, rung, element);
          }
        }
      }

      // 2) UDT 变量未初始化
      const written = new Set<string>();
      if (pou.bodyKind === 'st' && scan?.parsed) {
        for (const root of scan.assigned) written.add(root);
      } else {
        for (const rung of pou.rungs) {
          for (const element of rung.elements) {
            const targets: string[] = [];
            if (WRITE_KINDS.has(element.kind) && element.address) targets.push(element.address);
            if (element.kind === 'MATH' && element.math?.dst) targets.push(element.math.dst);
            if (element.kind === 'CALL' && element.call) {
              for (const raw of Object.values(element.call.outputs ?? {})) if (raw) targets.push(raw);
            }
            for (const raw of targets) {
              const designator = parseDesignator(raw);
              if (designator) written.add(designator.root.toUpperCase());
            }
          }
        }
      }
      for (const binding of scope.order) {
        if (binding.kind === 'temp') continue;
        const isUdt = binding.dataType?.kind === 'udt';
        if (!isUdt) continue;
        if (written.has(binding.upper)) continue;
        issues.push({
          id: `udt-field-check:${pou.id}:uninit:${binding.upper}`,
          ruleId: 'udt-field-check',
          severity: 'warning',
          title: `UDT 变量未初始化：${pou.name}.${binding.name}`,
          description: `${pou.name} 声明了 UDT 变量「${binding.name} : ${binding.type}」，但梯形图 / ST 体中没有任何字段被写入；运行期所有字段初值为 0，可能导致配方 / 参数输出全为 0。`,
          suggestion: `在首次扫描时初始化，例如「${binding.name}.${binding.dataType?.order?.[0]?.name ?? '字段'} := 0;」，或确认该变量只作为只读缓存并补注释。`,
          pouId: pou.id,
          pouName: pou.name,
          address: `${pou.name}.${binding.name}`,
        });
      }
    }
    return issues;
  },
};
