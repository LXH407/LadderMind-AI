/**
 * 规则修复器：只生成 AIDiff 补丁，绝不直接写入项目。
 * 所有补丁必须经 UI 的 Diff 预览确认后，由统一的 applyDiff 通路应用。
 */
import type {
  AIDiff,
  AIDiffOp,
  LadderElement,
  LadderProject,
  RuleIssue,
  Rung,
  Variable,
  VariableArea,
} from '../types';
import { parseArea } from '../utils/address';
import { hasNcContact, isWriteElement, uniqueElementId } from './helpers';

const AREA_NAMES: Record<VariableArea, string> = {
  X: '输入',
  Y: '输出',
  M: '中间继电器',
  T: '定时器',
  C: '计数器',
  PID: 'PID 实例',
  IW: '输入字',
  QW: '输出字',
  MW: '中间字',
};

function createDiff(issue: RuleIssue, title: string, summary: string, ops: AIDiffOp[]): AIDiff {
  return {
    id: `rule-fix-${issue.id}-${Date.now()}`,
    title,
    summary,
    ops,
    source: 'rules',
    createdAt: new Date().toISOString(),
  };
}

/** 收集某地址的全部 COIL 写入，按梯级顺序排序 */
function collectCoilWrites(project: LadderProject, address: string) {
  const writes: Array<{ element: LadderElement; rung: Rung }> = [];
  for (const rung of project.rungs) {
    for (const element of rung.elements) {
      if (element.kind === 'COIL' && element.address === address) {
        writes.push({ element, rung });
      }
    }
  }
  return writes.sort((left, right) => left.rung.order - right.rung.order);
}

/**
 * 双线圈冲突修复：按 PLC「后写覆盖前写」的扫描语义，
 * 保留最后一个驱动梯级，删除前面被覆盖的线圈梯级。
 * 若被覆盖梯级还驱动了其它元件，则不生成该条补丁（避免误删逻辑）。
 */
export function fixDoubleCoil(issue: RuleIssue, project: LadderProject): AIDiff | undefined {
  const address = issue.address;
  if (!address) return undefined;
  const coils = collectCoilWrites(project, address);
  if (coils.length < 2) return undefined;
  const keep = coils[coils.length - 1];
  const ops: AIDiffOp[] = [];
  for (const covered of coils.slice(0, -1)) {
    if (covered.rung.id === keep.rung.id) continue;
    const writes = covered.rung.elements.filter(isWriteElement);
    if (writes.length !== 1) continue;
    ops.push({
      type: 'remove',
      target: 'rung',
      targetId: covered.rung.id,
      summary: `删除梯级 ${covered.rung.order}：其 COIL ${address}（元件 ${covered.element.id}）会被梯级 ${keep.rung.order} 的写入覆盖`,
      before: covered.rung,
    });
  }
  if (ops.length === 0) return undefined;
  return createDiff(
    issue,
    `消除 ${address} 的双线圈冲突`,
    `按扫描顺序保留梯级 ${keep.rung.order} 的 ${address} 线圈作为唯一驱动，删除 ${ops.length} 个被覆盖的重复线圈梯级；应用前请确认被删梯级没有工艺含义。`,
    ops,
  );
}

/**
 * 缺互锁修复：在缺少互锁的梯级中，于线圈前串联对方地址的常闭触点。
 */
export function fixMissingInterlock(issue: RuleIssue, project: LadderProject): AIDiff | undefined {
  const pair = issue.addresses;
  if (!pair || pair.length < 2) return undefined;
  const [addressA, addressB] = pair;
  const ops: AIDiffOp[] = [];
  const directions: Array<[string, string]> = [
    [addressA, addressB],
    [addressB, addressA],
  ];
  const patchedRungs = new Set<string>();
  for (const [own, other] of directions) {
    for (const wire of collectCoilWrites(project, own)) {
      if (patchedRungs.has(wire.rung.id)) continue;
      if (hasNcContact(wire.rung, other)) continue;
      const hasAnnotation = wire.rung.elements.some(
        (element) => element.kind === 'INTERLOCK' && element.interlock?.targetAddress === other,
      );
      if (hasAnnotation) continue;
      const insertAt = wire.rung.elements.findIndex((element) => element.id === wire.element.id);
      if (insertAt < 0) continue;
      const contact: LadderElement = {
        id: uniqueElementId(wire.rung, `nc-${other.toLowerCase()}`),
        kind: 'NC',
        address: other,
        group: wire.element.group,
        comment: `规则修复：${own} 与 ${other} 互锁`,
      };
      const after: Rung = {
        ...wire.rung,
        elements: [
          ...wire.rung.elements.slice(0, insertAt),
          contact,
          ...wire.rung.elements.slice(insertAt),
        ],
      };
      patchedRungs.add(wire.rung.id);
      ops.push({
        type: 'modify',
        target: 'rung',
        targetId: wire.rung.id,
        summary: `梯级 ${wire.rung.order}：在 COIL ${own}（元件 ${wire.element.id}）前插入 NC ${other}（新元件 ${contact.id}，第 ${insertAt + 1} 个元件）`,
        before: wire.rung,
        after,
      });
    }
  }
  if (ops.length === 0) return undefined;
  return createDiff(
    issue,
    `为 ${addressA}/${addressB} 补充互锁触点`,
    `在 ${ops.length} 个缺少互锁的梯级中串联对方常闭触点，防止正反转接触器同时得电。`,
    ops,
  );
}

function inferVariable(address: string): Variable {
  const area = parseArea(address) ?? 'M';
  const type = area === 'T' ? 'TIMER' : 'BOOL';
  return {
    id: `rulefix-${address.toLowerCase()}`,
    address,
    name: `${AREA_NAMES[area]} ${address}（规则补全）`,
    type,
    area,
    value: type === 'BOOL' ? false : 0,
    presetMs: type === 'TIMER' ? 1000 : undefined,
    origin: 'ai',
    monitored: area === 'Y',
    forced: false,
    remoteState: area === 'X' || area === 'Y' ? 'writable' : 'readonly',
    comment: '规则引擎自动补全的地址定义',
  };
}

/**
 * 未定义地址修复：按地址区推断名称与类型，在变量表新增一条定义。
 */
export function fixUndefinedAddress(issue: RuleIssue, project: LadderProject): AIDiff | undefined {
  const address = issue.address;
  if (!address) return undefined;
  if (project.variables.some((variable) => variable.address === address)) return undefined;
  const variable = inferVariable(address);
  const op: AIDiffOp = {
    type: 'add',
    target: 'variable',
    targetId: variable.id,
    summary: `新增变量 ${address}：${variable.name}（${variable.type} / ${AREA_NAMES[variable.area]}）`,
    after: variable,
  };
  return createDiff(
    issue,
    `补全未定义地址 ${address}`,
    `变量表缺少 ${address}，按地址区推断为 ${AREA_NAMES[variable.area]} / ${variable.type}，新增后元件引用即可解析。`,
    [op],
  );
}

/** 按 ruleId 分发修复器（供外部按 issue 直接取补丁） */
export function buildFix(issue: RuleIssue, project: LadderProject): AIDiff | undefined {
  switch (issue.ruleId) {
    case 'double-coil':
      return fixDoubleCoil(issue, project);
    case 'missing-interlock':
      return fixMissingInterlock(issue, project);
    case 'undefined-address':
      return fixUndefinedAddress(issue, project);
    default:
      return undefined;
  }
}
