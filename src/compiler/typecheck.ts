/**
 * 编译前端的语义与类型检查（对应编译流水线 ②③）。
 *
 * 只读项目模型，不 import 规则引擎（`src/rules/**`），避免 `compiler → rules` 的反向依赖；
 * 但判定口径与规则引擎保持一致（见各条注释里的"对齐规则"）。
 *
 * 产出：诊断列表 + 定时器实例绑定表 + 元件引用地址集合（供分配器使用）。
 */
import { LIMITS } from '../constants/limits';
import type { LadderElement, LadderProject, Rung, Variable, VariableArea } from '../types';
import { ADDRESS_RANGES, addressRangeText } from '../utils/address';
import { resolveAddress } from '../ir/addressSpace';
import type { CompileError, Severity } from '../ir/types';

const CONTACT_KINDS: ReadonlyArray<LadderElement['kind']> = ['NO', 'NC'];
const WRITE_KINDS: ReadonlyArray<LadderElement['kind']> = ['COIL', 'SET', 'RESET'];

export interface TimerBinding {
  address: string;
  element: LadderElement;
  rung: Rung;
}

export interface ReferencedAddress {
  /** 项目内部区（X / Y / M / T / C） */
  variableArea: VariableArea;
  index: number;
}

export interface TypecheckResult {
  errors: CompileError[];
  /** T 地址 → 绑定它的 TON 元件；>1 说明同一实例被重复占用（E2007） */
  timerBindings: Map<string, TimerBinding[]>;
  /** 元件引用到的全部规范地址（含变量表未声明的隐式地址） */
  referenced: Map<string, ReferencedAddress>;
  variableByAddress: Map<string, Variable>;
}

interface IssueLoc {
  rungId?: string;
  rungOrder?: number;
  elementId?: string;
  address?: string;
}

function add(
  errors: CompileError[],
  code: string,
  severity: Severity,
  message: string,
  loc: IssueLoc = {},
): void {
  errors.push({ code, severity, message, ...loc });
}

function isContact(element: LadderElement): boolean {
  return CONTACT_KINDS.includes(element.kind);
}

function isWrite(element: LadderElement): boolean {
  return WRITE_KINDS.includes(element.kind);
}

function locOf(rung: Rung, element?: LadderElement, address?: string): IssueLoc {
  return {
    rungId: rung.id,
    rungOrder: rung.order,
    elementId: element?.id,
    address,
  };
}

/** 主串联干路上是否有该地址的常闭触点（并联支路不算互锁）——与规则引擎一致 */
function hasNcContact(rung: Rung, address: string): boolean {
  return rung.elements.some(
    (element) => element.kind === 'NC' && element.address === address && element.parallelGroup === undefined,
  );
}

/** 是否已有互锁：主干路常闭触点，或显式 INTERLOCK 标注 */
function hasInterlock(rung: Rung, address: string): boolean {
  if (hasNcContact(rung, address)) return true;
  return rung.elements.some(
    (element) => element.kind === 'INTERLOCK' && element.interlock?.targetAddress === address,
  );
}

/**
 * 正反转互锁检查（对齐规则 `missing-interlock`）。
 * 配对来源：同一 `group` 标记的输出，或变量名含「正转/反转」。
 */
function checkInterlocks(
  project: LadderProject,
  errors: CompileError[],
  variableByAddress: Map<string, Variable>,
): void {
  const coilsByAddress = new Map<string, Array<{ element: LadderElement; rung: Rung }>>();
  for (const rung of project.rungs) {
    for (const element of rung.elements) {
      if (element.kind !== 'COIL') continue;
      const list = coilsByAddress.get(element.address);
      const ref = { element, rung };
      if (list) list.push(ref);
      else coilsByAddress.set(element.address, [ref]);
    }
  }

  const groups = new Map<string, string[]>();
  const forward: string[] = [];
  const reverse: string[] = [];
  for (const [address, refs] of coilsByAddress) {
    const group = refs.find((ref) => ref.element.group)?.element.group;
    if (group) {
      const list = groups.get(group);
      if (list) list.push(address);
      else groups.set(group, [address]);
      continue;
    }
    const name = variableByAddress.get(address)?.name ?? refs[0].element.label ?? '';
    if (/正转|forward|fwd/i.test(name)) forward.push(address);
    else if (/反转|reverse/i.test(name)) reverse.push(address);
  }

  const pairs: Array<[string, string]> = [];
  const seen = new Set<string>();
  const pushPair = (left: string, right: string) => {
    if (left === right) return;
    const key = [left, right].sort().join('|');
    if (seen.has(key)) return;
    seen.add(key);
    pairs.push([left, right]);
  };
  for (const addresses of groups.values()) {
    for (let i = 0; i < addresses.length; i += 1) {
      for (let j = i + 1; j < addresses.length; j += 1) pushPair(addresses[i], addresses[j]);
    }
  }
  for (const left of forward) for (const right of reverse) pushPair(left, right);

  for (const [addressA, addressB] of pairs) {
    const refsA = coilsByAddress.get(addressA) ?? [];
    const refsB = coilsByAddress.get(addressB) ?? [];
    const missingA = refsA.filter((ref) => !hasInterlock(ref.rung, addressB));
    const missingB = refsB.filter((ref) => !hasInterlock(ref.rung, addressA));
    if (missingA.length === 0 && missingB.length === 0) continue;

    const detail: string[] = [];
    for (const ref of missingA) {
      detail.push(`第 ${ref.rung.order} 梯级（COIL ${addressA}）没有串联常闭触点 ${addressB}`);
    }
    for (const ref of missingB) {
      detail.push(`第 ${ref.rung.order} 梯级（COIL ${addressB}）没有串联常闭触点 ${addressA}`);
    }
    const anchor = missingA[0] ?? missingB[0];
    add(
      errors,
      'E2009',
      'error',
      `${detail.join('；')}。期望两个输出互锁（常闭触点或 INTERLOCK 标注），实际缺少；请在对应梯级线圈前串联对方的常闭触点，否则两个接触器可能同时闭合。`,
      locOf(anchor.rung, anchor.element, addressA),
    );
  }
}

/**
 * 语义 + 类型检查。返回的诊断里 `error` 会中止后续阶段（不产出可执行 IR）。
 */
export function typecheckProject(project: LadderProject): TypecheckResult {
  const errors: CompileError[] = [];
  const variableByAddress = new Map<string, Variable>();
  const duplicateRows = new Map<string, number[]>();
  const referenced = new Map<string, ReferencedAddress>();
  const timerBindings = new Map<string, TimerBinding[]>();
  const writesByAddress = new Map<string, Array<{ element: LadderElement; rung: Rung }>>();

  project.variables.forEach((variable, index) => {
    if (!variableByAddress.has(variable.address)) variableByAddress.set(variable.address, variable);
    const rows = duplicateRows.get(variable.address);
    if (rows) rows.push(index + 1);
    else duplicateRows.set(variable.address, [index + 1]);
  });

  // 变量表重复地址（对齐规则 `duplicate-address`，级别 error）
  for (const [address, rows] of duplicateRows) {
    if (rows.length < 2) continue;
    add(
      errors,
      'E2002',
      'error',
      `变量表第 ${rows.join('、')} 行重复定义了地址「${address}」。期望每个地址只声明一次，实际出现 ${rows.length} 次；请删除多余条目，否则地址索引只能命中第一条。`,
      { address },
    );
  }

  if (project.rungs.length === 0) {
    add(errors, 'E1001', 'error', '项目没有任何梯级。期望至少一个梯级（含写入元件），实际为空；请先添加梯级或导入示例场景。');
  }

  for (const rung of project.rungs) {
    if (rung.elements.length > LIMITS.maxElementsPerRung) {
      add(
        errors,
        'E4005',
        'error',
        `第 ${rung.order} 梯级有 ${rung.elements.length} 个元件，超过上限 ${LIMITS.maxElementsPerRung}。请拆分为多个梯级。`,
        locOf(rung),
      );
    }

    let currentGroup: string | undefined;
    const closedGroups = new Set<string>();

    for (const element of rung.elements) {
      // 并联组结构性检查：连续同一 id 才是一组；组内只允许触点
      const group = element.parallelGroup;
      if (group !== currentGroup) {
        if (currentGroup) closedGroups.add(currentGroup);
        currentGroup = group;
        if (group && closedGroups.has(group)) {
          add(
            errors,
            'W2006',
            'warning',
            `第 ${rung.order} 梯级的并联组「${group}」被非连续使用。编译按两组独立并联处理，实际执行顺序与视觉上的连续并联不同；请把同组元件放在一起。`,
            locOf(rung, element),
          );
        }
      }
      if (group && !isContact(element) && element.kind !== 'INTERLOCK') {
        add(
          errors,
          'E1005',
          'error',
          `第 ${rung.order} 梯级的并联支路内出现了 ${element.kind}（${element.address || '无地址'}）。期望支路内只有触点，实际含非触点元件；请把线圈/定时器移到主干末端。`,
          locOf(rung, element, element.address),
        );
      }

      if (element.kind === 'INTERLOCK') {
        const target = element.interlock?.targetAddress ?? '';
        if (target && !resolveAddress(target)) {
          add(
            errors,
            'E1003',
            'error',
            `第 ${rung.order} 梯级的互锁标注目标「${target}」格式不正确。期望 I/Q/M 位地址或 T/C 实例地址（如 Q0.0、T0），实际无法解析；请修正目标地址。`,
            locOf(rung, element, target),
          );
          continue;
        }
        continue;
      }

      if (!element.address) {
        add(
          errors,
          'E1003',
          'error',
          `第 ${rung.order} 梯级的 ${element.kind} 元件没有地址。期望填写 I/Q/M/T/C 地址，实际为空；请补充地址。`,
          locOf(rung, element),
        );
        continue;
      }

      const resolved = resolveAddress(element.address);
      if (!resolved) {
        add(
          errors,
          'E1003',
          'error',
          `第 ${rung.order} 梯级的地址「${element.address}」格式不正确。期望 I/Q/M 位地址（如 I0.0）或 T/C 实例地址（如 T0），实际无法解析；请修正。`,
          locOf(rung, element, element.address),
        );
        continue;
      }

      const canonical = resolved.canonical;
      const { variableArea, index } = resolved;
      if (!referenced.has(canonical)) referenced.set(canonical, { variableArea, index });

      const capacity = ADDRESS_RANGES[variableArea];
      if (index >= capacity) {
        add(
          errors,
          'E1003',
          'error',
          `第 ${rung.order} 梯级的地址「${canonical}」超出容量。期望 ${addressRangeText(variableArea)}，实际序号 ${index}；请改用范围内的地址。`,
          locOf(rung, element, canonical),
        );
        continue;
      }

      const variable = variableByAddress.get(canonical);
      if (!variable) {
        // 对齐规则 `undefined-address`（warning），同时由分配器隐式分配存储
        add(
          errors,
          'W2004',
          'warning',
          `第 ${rung.order} 梯级的元件引用了「${canonical}」，但变量表中没有声明。编译会按 ${variableArea} 区隐式分配存储；建议在变量表补充声明，否则监控与远程写入无法解析该地址。`,
          locOf(rung, element, canonical),
        );
      }

      // C 区在引擎侧尚未实现（§9.5 D-03），编译层必须明确报"未实现"，不能静默通过
      if (variableArea === 'C') {
        add(
          errors,
          'E9001',
          'error',
          `第 ${rung.order} 梯级的地址「${canonical}」属于 C（计数器）区。v1 的计数器实例语义尚未实现，编译层不会生成任何可用指令；请改用 T 区定时器或先从程序中移除该元件。`,
          locOf(rung, element, canonical),
        );
        continue;
      }

      // 字变量在 LD 视图（触点/线圈）中没有语义（§9.5 D-04）
      if (variable?.type === 'WORD') {
        add(
          errors,
          'E9002',
          'error',
          `第 ${rung.order} 梯级的地址「${canonical}」是 WORD 类型，但 v1 的 LD 触点/线圈只支持 BOOL 与 TIMER。期望布尔位元件，实际为字变量；请改用布尔变量，或等待字区指令实现。`,
          locOf(rung, element, canonical),
        );
        continue;
      }

      if (isWrite(element)) {
        const refs = writesByAddress.get(canonical);
        const ref = { element, rung };
        if (refs) refs.push(ref);
        else writesByAddress.set(canonical, [ref]);

        if (variableArea === 'X') {
          add(
            errors,
            'E3010',
            'error',
            `第 ${rung.order} 梯级用 ${element.kind} 写输入「${canonical}」。输入映像只能由扫描头采样更新，程序写入会在下一扫描被覆盖；请改写 Q 区输出或 M 区中间继电器。`,
            locOf(rung, element, canonical),
          );
        } else if (variableArea === 'T' || variable?.type === 'TIMER') {
          add(
            errors,
            'E3002',
            'error',
            `第 ${rung.order} 梯级用 ${element.kind} 写定时器「${canonical}」。定时器只能由 TON 指令驱动，完成位只能作为触点读取；请改用 TON 元件或改接 Y/M 线圈。`,
            locOf(rung, element, canonical),
          );
        }
        continue;
      }

      if (element.kind === 'TON') {
        if (variableArea !== 'T') {
          add(
            errors,
            'E3002',
            'error',
            `第 ${rung.order} 梯级的 TON 绑定到「${canonical}」（${variableArea} 区）。期望 T 区定时器实例（如 T0），实际类型不匹配；请改用 T 区地址。`,
            locOf(rung, element, canonical),
          );
        } else {
          if (variable && variable.type !== 'TIMER') {
            add(
              errors,
              'E3001',
              'error',
              `第 ${rung.order} 梯级的 TON 目标「${canonical}」在变量表中是 ${variable.type} 类型。期望 TIMER 类型，实际 ${variable.type}；请把变量类型改为 TIMER 或改用其他 T 地址。`,
              locOf(rung, element, canonical),
            );
          }
          const preset = element.presetMs;
          if (preset === undefined) {
            add(
              errors,
              'W3003',
              'warning',
              `第 ${rung.order} 梯级的 TON「${canonical}」没有设置预设时间。编译按 0ms 处理，定时器会在第一个扫描就导通；请设置 presetMs。`,
              locOf(rung, element, canonical),
            );
          } else if (preset < 0 || preset > LIMITS.maxPresetMs) {
            add(
              errors,
              'E3013',
              'error',
              `第 ${rung.order} 梯级的 TON「${canonical}」预设时间 ${preset}ms 非法。期望 0 ~ ${LIMITS.maxPresetMs}ms，实际超出范围；请修正预设时间。`,
              locOf(rung, element, canonical),
            );
          }
          const bindings = timerBindings.get(canonical);
          const binding: TimerBinding = { address: canonical, element, rung };
          if (bindings) bindings.push(binding);
          else timerBindings.set(canonical, [binding]);
        }
        continue;
      }
    }

    // 梯级必须有写入元件，否则整条梯级不产生任何效果
    const hasWrite = rung.elements.some((element) => isWrite(element) || element.kind === 'TON');
    if (!hasWrite && !rung.disabled) {
      add(
        errors,
        'E1002',
        'error',
        `第 ${rung.order} 梯级没有写入元件（线圈 / SET / RESET / TON）。期望至少一个输出，实际只有触点；请补充输出元件或删除该梯级。`,
        locOf(rung),
      );
    }
  }

  // 双线圈（对齐规则 `double-coil`：多个 COIL = error，COIL 与 SET 混用 = warning）
  for (const [address, writes] of writesByAddress) {
    const coils = writes.filter((write) => write.element.kind === 'COIL');
    const sets = writes.filter((write) => write.element.kind === 'SET');
    if (coils.length >= 2) {
      const winner = coils[coils.length - 1];
      add(
        errors,
        'E2008',
        'error',
        `地址「${address}」在第 ${coils.map((write) => write.rung.order).join('、')} 梯级被 ${coils.length} 个 COIL 重复驱动。按扫描顺序以第 ${winner.rung.order} 梯级为准，前面的线圈结果会被覆盖；请合并为单一线圈或改用 SET/RESET 成对指令。`,
        locOf(winner.rung, winner.element, address),
      );
    } else if (coils.length >= 1 && sets.length >= 1) {
      const first = writes[0];
      add(
        errors,
        'W2003',
        'warning',
        `地址「${address}」同时被 COIL（第 ${coils.map((write) => write.rung.order).join('、')} 梯级）与 SET（第 ${sets.map((write) => write.rung.order).join('、')} 梯级）写入。置位后线圈仍会改写该地址；请统一写入语义，避免竞争。`,
        locOf(first.rung, first.element, address),
      );
    }
  }

  // 定时器实例重复绑定（§9.5 D-02）
  for (const [address, bindings] of timerBindings) {
    if (bindings.length < 2) continue;
    const first = bindings[0];
    add(
      errors,
      'E2007',
      'error',
      `定时器实例「${address}」被第 ${bindings.map((binding) => binding.rung.order).join('、')} 梯级的 ${bindings.length} 处 TON 绑定。期望每个 TON 使用独立实例，实际共享同一实例会互相覆盖状态；请为每处调用改用不同的 T 地址。`,
      locOf(first.rung, first.element, address),
    );
  }

  // 互锁
  checkInterlocks(project, errors, variableByAddress);

  return { errors, timerBindings, referenced, variableByAddress };
}

export function hasErrors(errors: CompileError[]): boolean {
  return errors.some((error) => error.severity === 'error');
}
