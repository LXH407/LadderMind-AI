/**
 * FBD 自动布局（第一版）。
 *
 * 输入是**同一份项目模型**（`Pou.rungs`），输出是纯几何数据（块 + 折线 + 尺寸），
 * 不含任何业务状态：LD / ST / FBD 三个视图读的是同一份 IR 源，改的也是同一份项目模型。
 *
 * 布局算法（自上而下、从左到右）：
 * 1. 把一个梯级的元件序列切成三种节点：
 *    - 触点（NO / NC / CMP）→ 取位块（常开角标 AND，常闭角标 NOT）；
 *    - 并联组（parallelGroup / parallelBranch）→ 多输入 OR 块，支路自上而下堆叠，
 *      支路内多个触点横向串联（与编译器的「支路内串联」语义一致）；
 *    - 其他元件（线圈 / 定时器 / 计数器 / PID / 运算 / 互锁 / FB 调用）→ 汇点块，
 *      从当前母线垂直下引，块内显示地址、参数与引脚。
 * 2. 串联 = 一条水平母线依次穿过各块（串联本身不画 AND 块，语义由连线承担）；
 *    并联 = 先在公共 x 处画垂直分叉，再按支路 y 横向展开，最后汇入 OR 块。
 * 3. 因为结构是「串联-并联树」，子节点只在自己的水平带内展开，
 *    所以**不会出现导线交叉**；不同梯级之间按各自高度纵向堆叠。
 *
 * 限制（诚实标注）：
 * - 只做自动布局，**不支持自由布线 / 拖拽重连**（第一版明确未实现）；
 * - 并联支路里如果塞进了输出元件（数据模型允许，UI 的并联操作只允许触点），
 *   会按串联块绘制并在 warnings 里点明，避免"看起来对、实际语义不同"；
 * - 不支持嵌套并联组（同样给出 warnings）。
 */
import type { LadderElement, LadderProject, Rung } from '../../types';
import { builtinFbType } from '../../fblib';
import { parseAddress } from '../../utils/address';
import { formatDuration } from '../../utils/time';

/** 布局常量（像素）；列宽固定，便于"分列对齐" */
export const FBD_METRICS = {
  railX: 16,
  gap: 14,
  blockW: 118,
  blockH: 52,
  orW: 54,
  callW: 208,
  outputW: 148,
  outputH: 54,
  branchGap: 74,
  titleH: 30,
  topPad: 12,
  bottomPad: 12,
  outputGap: 18,
  rungGap: 20,
  minWidth: 520,
};

export type FbdBlockKind = 'contact' | 'or' | 'output' | 'call';

export interface FbdPinView {
  name: string;
  value: string;
  direction: 'in' | 'out';
}

export interface FbdBlock {
  id: string;
  kind: FbdBlockKind;
  /** 左上角坐标与尺寸 */
  x: number;
  y: number;
  w: number;
  h: number;
  rungId: string;
  /** 单元素块才有（OR 块没有 elementId，用 elementIds 记录来源元件） */
  elementId?: string;
  elementIds: string[];
  /** 角标算子：AND / NOT / CMP / OUT / S / R / TON / OR / 互锁 */
  operator: string;
  title: string;
  subtitle?: string;
  /** 常闭触点：画 NOT 极性标记 */
  negated?: boolean;
  pins?: FbdPinView[];
  /** OR 块的输入端口 y（绝对坐标），渲染端口圆点用 */
  inPorts?: number[];
  /** true = 汇点块（没有向右的输出端口） */
  sink?: boolean;
  /** 视觉弱化（互锁标注等不参与导电的块） */
  muted?: boolean;
}

export interface FbdWire {
  id: string;
  points: Array<{ x: number; y: number }>;
}

export interface FbdRungLayout {
  rungId: string;
  order: number;
  comment: string;
  disabled: boolean;
  y: number;
  height: number;
  blocks: FbdBlock[];
  wires: FbdWire[];
  /** 本梯级的 LD 元件数（用于"块数与元件数对得上"的验收） */
  elementCount: number;
  /** 单元素块数（应等于 elementCount） */
  elementBlocks: number;
  /** 汇合块数（OR） */
  junctions: number;
}

export interface FbdLayout {
  rungs: FbdRungLayout[];
  width: number;
  height: number;
  stats: {
    rungs: number;
    elements: number;
    elementBlocks: number;
    junctions: number;
    blocks: number;
  };
  warnings: string[];
}

export interface FbdLayoutOptions {
  formatAddress: (address: string) => string;
  nameOf: (address: string) => string;
  /** 当前项目（用于解析 FB 引脚） */
  project: LadderProject;
}

type Item =
  | { kind: 'block'; element: LadderElement }
  | { kind: 'group'; key: string; branches: LadderElement[][] }
  | { kind: 'tap'; element: LadderElement };

const CONTACT_KINDS = new Set(['NO', 'NC', 'CMP']);
const ELEMENT_LABELS: Record<string, string> = {
  COIL: 'OUT',
  SET: 'S',
  RESET: 'R',
  TON: 'TON',
  TOF: 'TOF',
  TP: 'TP',
  TONR: 'TONR',
  CTU: 'CTU',
  CTD: 'CTD',
  CTUD: 'CTUD',
  PID: 'PID',
  MATH: 'MATH',
  INTERLOCK: '互锁',
  CALL: 'CAL',
};

/** 元件序列 → 布局节点（并联组按 parallelGroup 连续段切分，支路内按 parallelBranch 串联） */
export function toItems(elements: LadderElement[], allowTaps: boolean): Item[] {
  const items: Item[] = [];
  let cursor = 0;
  let groupIndex = 0;
  while (cursor < elements.length) {
    const element = elements[cursor];
    if (element.parallelGroup) {
      const groupId = element.parallelGroup;
      const groupElements: LadderElement[] = [];
      let scan = cursor;
      while (scan < elements.length && elements[scan].parallelGroup === groupId) {
        groupElements.push(elements[scan]);
        scan += 1;
      }
      const branchMap = new Map<string, LadderElement[]>();
      groupElements.forEach((item, branchIndex) => {
        const key = item.parallelBranch !== undefined ? `b${item.parallelBranch}` : `i${branchIndex}`;
        const list = branchMap.get(key);
        if (list) list.push(item);
        else branchMap.set(key, [item]);
      });
      items.push({ kind: 'group', key: `g${groupIndex}`, branches: Array.from(branchMap.values()) });
      groupIndex += 1;
      cursor = scan;
      continue;
    }
    if (CONTACT_KINDS.has(element.kind)) items.push({ kind: 'block', element });
    else items.push(allowTaps ? { kind: 'tap', element } : { kind: 'block', element });
    cursor += 1;
  }
  return items;
}

/** FB 调用块的引脚（内建 FB 取元数据，用户 FB 取 VAR_INPUT / VAR_OUTPUT） */
export function callPins(project: LadderProject, fbType: string): Array<{ name: string; direction: 'in' | 'out' }> {
  const builtin = builtinFbType(fbType);
  if (builtin) return builtin.pins.map((pin) => ({ name: pin.name, direction: pin.direction === 'IN' ? 'in' : 'out' }));
  const target = (project.pous ?? []).find(
    (pou) => pou.kind === 'FUNCTION_BLOCK' && pou.name.toUpperCase() === fbType.trim().toUpperCase(),
  );
  if (!target) return [];
  return target.variables
    .filter((variable) => variable.section === 'VAR_INPUT' || variable.section === 'VAR_OUTPUT')
    .map((variable) => ({ name: variable.name, direction: variable.section === 'VAR_INPUT' ? 'in' : 'out' }));
}

function addressText(address: string, options: FbdLayoutOptions): string {
  if (!address) return '';
  return parseAddress(address) ? options.formatAddress(address) : address;
}

/** 单个元件的块（不含位置语义之外的任何状态） */
function elementBlock(
  element: LadderElement,
  rungId: string,
  x: number,
  y: number,
  options: FbdLayoutOptions,
): FbdBlock {
  const base = {
    id: `${rungId}:${element.id}`,
    rungId,
    elementId: element.id,
    elementIds: [element.id],
    x,
    y,
  };
  if (element.kind === 'NO' || element.kind === 'NC') {
    const text = addressText(element.address, options);
    return {
      ...base,
      kind: 'contact',
      w: FBD_METRICS.blockW,
      h: FBD_METRICS.blockH,
      operator: element.kind === 'NC' ? 'NOT' : 'AND',
      title: text || '（未填地址）',
      subtitle: (element.address ? options.nameOf(element.address) : '') || element.comment,
      negated: element.kind === 'NC',
    };
  }
  if (element.kind === 'CMP') {
    const compare = element.compare ?? { op: '>=', left: 'MW0', right: '0' };
    return {
      ...base,
      kind: 'contact',
      w: FBD_METRICS.blockW + 24,
      h: FBD_METRICS.blockH,
      operator: 'CMP',
      title: `${compare.left} ${compare.op} ${compare.right}`,
      subtitle: element.comment ?? '比较触点',
    };
  }
  if (element.kind === 'CALL') {
    const call = element.call;
    const pins = callPins(options.project, call?.fbType ?? '');
    const inPins: FbdPinView[] = [
      { name: 'EN', value: '', direction: 'in' },
      ...pins
        .filter((pin) => pin.direction === 'in')
        .map((pin) => ({ name: pin.name, value: call?.inputs[pin.name] ?? '', direction: 'in' as const })),
    ];
    const outPins: FbdPinView[] = pins
      .filter((pin) => pin.direction === 'out')
      .map((pin) => ({ name: pin.name, value: call?.outputs[pin.name] ?? '', direction: 'out' as const }));
    const rows = Math.max(inPins.length, outPins.length, 1);
    return {
      ...base,
      kind: 'call',
      w: FBD_METRICS.callW,
      h: 30 + rows * 18,
      operator: 'CAL',
      title: call?.fbType || 'FB',
      subtitle: call?.instance || '未声明实例',
      pins: [...inPins, ...outPins],
    };
  }
  const text = addressText(element.address, options);
  let subtitle = element.address ? options.nameOf(element.address) : element.comment;
  if (element.kind === 'TON' || element.kind === 'TOF' || element.kind === 'TP' || element.kind === 'TONR') {
    subtitle = `PT ${formatDuration(element.presetMs ?? 0)}`;
  } else if (element.kind === 'CTU' || element.kind === 'CTD' || element.kind === 'CTUD') {
    subtitle = `PV ${String(element.counter?.preset ?? 10)}`;
  } else if (element.kind === 'PID') {
    subtitle = `${element.pid?.pv ?? 'IW0'} → ${element.pid?.mv ?? 'QW0'}`;
  } else if (element.kind === 'MATH' && element.math) {
    const unary = ['MOV', 'NEG', 'ABS', 'CONV'].includes(element.math.op);
    subtitle = `${element.math.a}${unary ? '' : ` ${element.math.op} ${element.math.b}`}`;
  } else if (element.kind === 'INTERLOCK') {
    subtitle = `互锁 ${addressText(element.interlock?.targetAddress ?? '', options)}`;
  }
  return {
    ...base,
    kind: 'output',
    w: FBD_METRICS.outputW,
    h: FBD_METRICS.outputH,
    operator: element.kind === 'MATH' ? element.math?.op ?? 'MATH' : ELEMENT_LABELS[element.kind] ?? element.kind,
    title: element.kind === 'INTERLOCK' ? element.interlock?.note || '互锁标注' : text || (element.comment ?? ''),
    subtitle,
    sink: true,
    muted: element.kind === 'INTERLOCK',
  };
}

interface NetworkResult {
  /** 母线末端 x */
  endX: number;
  maxRight: number;
  minY: number;
  maxY: number;
  taps: Array<{ element: LadderElement; x: number }>;
}

function layoutRung(rung: Rung, top: number, options: FbdLayoutOptions, warnings: string[]): FbdRungLayout {
  const blocks: FbdBlock[] = [];
  const wires: FbdWire[] = [];
  const m = FBD_METRICS;
  const busY = top + m.titleH + m.topPad + m.blockH / 2;
  const taps: NetworkResult['taps'] = [];
  let minY = busY - m.blockH / 2;
  let maxY = busY + m.blockH / 2;
  let maxRight = m.railX;
  let nestedWarned = false;
  let branchOutputWarned = false;

  /**
   * 串联布局：从 startX 起，把 items 依次排到一条水平母线上。
   * 返回母线末端与竖直跨度；taps 由顶层 items 收集（输出元件下引）。
   */
  const layoutSeries = (items: Item[], startX: number, y: number, depth: number): NetworkResult => {
    let x = startX;
    let lastEnd = startX;
    const localTaps: NetworkResult['taps'] = [];
    items.forEach((item, index) => {
      if (item.kind === 'tap') {
        // 母线末端的输出元件直接串在母线上（汇点块，母线到此结束）；
        // 中间位置的输出元件从母线垂直下引，不打断后续触点的串联。
        if (index === items.length - 1) {
          const block = elementBlock(item.element, rung.id, x, y - m.blockH / 2, options);
          block.sink = true;
          if (block.h !== m.blockH) block.y = y - block.h / 2;
          blocks.push(block);
          if (x > lastEnd) wires.push({ id: `${rung.id}:w:${depth}:${index}`, points: [{ x: lastEnd, y }, { x, y }] });
          x += block.w + m.gap;
          lastEnd = block.x + block.w;
          maxRight = Math.max(maxRight, lastEnd);
          minY = Math.min(minY, block.y);
          maxY = Math.max(maxY, block.y + block.h);
          return;
        }
        localTaps.push({ element: item.element, x });
        return;
      }
      if (item.kind === 'block') {
        const block = elementBlock(item.element, rung.id, x, y - m.blockH / 2, options);
        if (!CONTACT_KINDS.has(item.element.kind)) {
          block.sink = false;
          if (!branchOutputWarned && depth > 0) {
            branchOutputWarned = true;
            warnings.push(
              `梯级 ${rung.order}：并联支路里含有输出元件（${item.element.kind}），FBD 按串联块绘制；该结构请在 LD 视图确认语义。`,
            );
          }
        }
        blocks.push(block);
        if (x > lastEnd) wires.push({ id: `${rung.id}:w:${depth}:${index}`, points: [{ x: lastEnd, y }, { x, y }] });
        x += block.w + m.gap;
        lastEnd = block.x + block.w;
        maxRight = Math.max(maxRight, lastEnd);
        minY = Math.min(minY, block.y);
        maxY = Math.max(maxY, block.y + block.h);
        return;
      }
      // 并联组：垂直分叉 → 各支路横向展开 → 汇入 OR 块
      const branches = item.branches;
      const count = Math.max(branches.length, 2);
      const span = (count - 1) * m.branchGap;
      const branchTop = y - span / 2;
      if (x > lastEnd) wires.push({ id: `${rung.id}:w:${depth}:${index}`, points: [{ x: lastEnd, y }, { x, y }] });
      wires.push({
        id: `${rung.id}:fork:${depth}:${item.key}`,
        points: [
          { x, y: branchTop },
          { x, y: branchTop + span },
        ],
      });
      let branchRight = x;
      const orX = { value: x };
      const outcomes: Array<{ endX: number; y: number }> = [];
      branches.forEach((branch, branchIndex) => {
        const branchY = branchTop + branchIndex * m.branchGap;
        // 支路内部已按串联处理：先去掉并联标记，否则会再次切出同一个并联组（无限递归）
        const branchItems = toItems(
          branch.map((element) => ({ ...element, parallelGroup: undefined, parallelBranch: undefined })),
          false,
        );
        if (branchItems.some((entry) => entry.kind === 'group') && !nestedWarned) {
          nestedWarned = true;
          warnings.push(`梯级 ${rung.order}：并联支路内还有嵌套并联组，FBD 自动布局按扁平处理，请以 LD 视图为准。`);
        }
        const result = layoutSeries(branchItems, x, branchY, depth + 1);
        outcomes.push({ endX: result.endX - m.gap, y: branchY });
        branchRight = Math.max(branchRight, result.maxRight);
        minY = Math.min(minY, result.minY);
        maxY = Math.max(maxY, result.maxY);
      });
      orX.value = branchRight + m.gap;
      const orBlock: FbdBlock = {
        id: `${rung.id}:or:${item.key}`,
        kind: 'or',
        x: orX.value,
        y: branchTop - m.blockH / 2,
        w: m.orW,
        h: span + m.blockH,
        rungId: rung.id,
        elementIds: branches.flat().map((element) => element.id),
        operator: 'OR',
        title: 'OR',
        subtitle: `${branches.length} 支路`,
        inPorts: branches.map((_, branchIndex) => branchTop + branchIndex * m.branchGap),
      };
      blocks.push(orBlock);
      outcomes.forEach((outcome, outcomeIndex) => {
        wires.push({
          id: `${rung.id}:merge:${depth}:${item.key}:${outcomeIndex}`,
          points: [
            { x: outcome.endX, y: outcome.y },
            { x: orX.value, y: outcome.y },
          ],
        });
      });
      maxRight = Math.max(maxRight, orBlock.x + orBlock.w);
      minY = Math.min(minY, orBlock.y);
      maxY = Math.max(maxY, orBlock.y + orBlock.h);
      x = orBlock.x + orBlock.w + m.gap;
      lastEnd = orBlock.x + orBlock.w;
    });
    taps.push(...localTaps);
    return { endX: x, maxRight, minY, maxY, taps: localTaps };
  };

  const items = toItems(rung.elements, true);
  // 左母线到第一个块
  wires.push({ id: `${rung.id}:w:rail`, points: [{ x: m.railX, y: busY }, { x: m.railX + m.gap, y: busY }] });
  layoutSeries(items, m.railX + m.gap, busY, 0);

  // 输出元件统一排在母线下方（不占列宽，避免把触点行挤宽）
  const contentBottom = maxY;
  let outputY = contentBottom + m.outputGap;
  let outputRight = m.railX;
  taps.forEach((tap, index) => {
    const blockX = Math.max(tap.x, outputRight + (index === 0 ? 0 : 10));
    const block = elementBlock(tap.element, rung.id, blockX, outputY, options);
    block.sink = true;
    blocks.push(block);
    const points = [{ x: tap.x, y: busY }];
    if (outputY !== busY) points.push({ x: tap.x, y: outputY });
    if (blockX !== tap.x) points.push({ x: blockX, y: outputY });
    // 单点折线（tap.x === blockX 且 outputY === busY）不可能出现，输出块至少下引一次
    if (points.length === 1) points.push({ x: tap.x + block.w, y: outputY });
    wires.push({ id: `${rung.id}:tap:${index}`, points });
    outputRight = block.x + block.w;
    outputY += block.h + 16;
    maxRight = Math.max(maxRight, block.x + block.w);
    maxY = Math.max(maxY, block.y + block.h);
  });

  // 并联组的 OR 块会向上突出（支路在母线上下对称展开），
  // 这里统一向下平移，保证任何梯级的内容都不会顶到标题行。
  const shiftY = top + m.titleH + m.topPad - minY;
  if (shiftY !== 0) {
    blocks.forEach((block) => {
      block.y += shiftY;
      if (block.inPorts) block.inPorts = block.inPorts.map((portY) => portY + shiftY);
    });
    wires.forEach((wire) => {
      wire.points.forEach((point) => {
        point.y += shiftY;
      });
    });
    maxY += shiftY;
  }

  const height = maxY - top + m.bottomPad;
  const elementBlocks = blocks.filter((block) => block.elementId).length;
  return {
    rungId: rung.id,
    order: rung.order,
    comment: rung.comment,
    disabled: rung.disabled === true,
    y: top,
    height,
    blocks,
    wires,
    elementCount: rung.elements.length,
    elementBlocks,
    junctions: blocks.filter((block) => block.kind === 'or').length,
  };
}

/** 计算整个 POU 的 FBD 布局（所有梯级纵向堆叠） */
export function layoutFbd(rungs: Rung[], options: FbdLayoutOptions): FbdLayout {
  const warnings: string[] = [];
  const layouts: FbdRungLayout[] = [];
  let top = 0;
  rungs.forEach((rung) => {
    const layout = layoutRung(rung, top, options, warnings);
    layouts.push(layout);
    top += layout.height + FBD_METRICS.rungGap;
  });
  const width = Math.max(FBD_METRICS.minWidth, ...layouts.map((rung) => Math.ceil(maxX(rung)) + 24));
  const height = Math.max(120, top);
  const stats = layouts.reduce(
    (acc, rung) => ({
      rungs: acc.rungs + 1,
      elements: acc.elements + rung.elementCount,
      elementBlocks: acc.elementBlocks + rung.elementBlocks,
      junctions: acc.junctions + rung.junctions,
      blocks: acc.blocks + rung.blocks.length,
    }),
    { rungs: 0, elements: 0, elementBlocks: 0, junctions: 0, blocks: 0 },
  );
  return { rungs: layouts, width, height, stats, warnings };
}

function maxX(rung: FbdRungLayout): number {
  let value = FBD_METRICS.railX;
  rung.blocks.forEach((block) => {
    value = Math.max(value, block.x + block.w);
  });
  rung.wires.forEach((wire) => {
    wire.points.forEach((point) => {
      value = Math.max(value, point.x);
    });
  });
  return value;
}

/** 度量布局耗时（渲染 ≤300ms 的验收口径：只算布局，不算 React 绘制） */
export function measureLayout(rungs: Rung[], options: FbdLayoutOptions): { layout: FbdLayout; layoutMs: number } {
  const started = typeof performance !== 'undefined' ? performance.now() : 0;
  const layout = layoutFbd(rungs, options);
  const layoutMs = typeof performance !== 'undefined' ? performance.now() - started : 0;
  return { layout, layoutMs };
}
