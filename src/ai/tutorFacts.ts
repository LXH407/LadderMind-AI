/**
 * 事实清单与教学上下文（docs §3.1 / §8.2）。
 *
 * 事实清单是 AI 追问的唯一素材来源：追问里出现的梯级号、地址、定时器预设
 * 必须来自这里，peerGuard 会用同一份事实做后置校验（T-02）。
 */
import type { LadderProject, SimState, TutorContext, TutorEntry, TutorRef, Variable } from '../types';
import { getConceptTag, rungAddressSet } from './tutorConcepts';

const FACTS_MAX_CHARS = 1200;

function variableOf(project: LadderProject, address: string): Variable | undefined {
  return project.variables.find((variable) => variable.address === address);
}

function describeValue(project: LadderProject, sim: SimState, address: string): string {
  const variable = variableOf(project, address);
  const value = sim.values[address];
  const raw = value === undefined ? variable?.value : value;
  if (variable?.type === 'TIMER' || /^T/i.test(address)) {
    const timer = sim.timers.find((item) => item.address === address);
    if (timer) return `已计 ${Math.round(timer.elapsedMs)}ms/${timer.presetMs}ms`;
    const preset = variable?.presetMs ?? 0;
    return `已计 0ms/${preset}ms`;
  }
  return raw ? 'true' : 'false';
}

export function formatTimerSeconds(presetMs: number): string {
  if (!presetMs) return '0';
  const seconds = presetMs / 1000;
  return Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1);
}

function rungLine(project: LadderProject, order: number): string | null {
  const rung = project.rungs.find((item) => item.order === order);
  if (!rung) return null;
  const elements = rung.elements
    .map((element) => {
      if (element.kind === 'TON') return `TON ${element.address}(${element.presetMs ?? 0}ms)`;
      if (element.kind === 'INTERLOCK') return `INTERLOCK ${element.interlock?.targetAddress ?? ''}`.trim();
      return `${element.kind} ${element.address}`.trim();
    })
    .join(' → ');
  return `L${rung.order} [${rung.comment || '无注释'}] : ${elements || '（空梯级）'}`;
}

/** 挑出与本次聚焦最相关的梯级号（聚焦行 ±1 + 含聚焦地址的行） */
function pickRungOrders(project: LadderProject, focus: TutorEntry): number[] {
  const orders: number[] = [];
  const push = (order: number) => {
    if (!orders.includes(order)) orders.push(order);
  };
  const focusOrder = focus.rungIndex;
  if (focusOrder) {
    push(focusOrder);
    if (focusOrder - 1 >= 1) push(focusOrder - 1);
    if (project.rungs.some((rung) => rung.order === focusOrder + 1)) push(focusOrder + 1);
  }
  const address = focus.address;
  if (address) {
    project.rungs.forEach((rung) => {
      if (rung.elements.some((element) => element.address === address)) push(rung.order);
    });
  }
  if (focus.tagId) {
    const detection = getConceptTag(focus.tagId)?.detect(project);
    detection?.rungIndexes.forEach(push);
  }
  return orders.slice(0, 5);
}

export function buildTutorFacts(project: LadderProject, sim: SimState, focus: TutorEntry): string {
  const orders = pickRungOrders(project, focus);
  const rungLines = orders
    .map((order) => rungLine(project, order))
    .filter((line): line is string => Boolean(line));

  const addresses = new Set<string>(rungAddressSet(project, focus.rungIndex));
  if (focus.address) addresses.add(focus.address);
  if (focus.tagId) {
    getConceptTag(focus.tagId)?.detect(project)?.addresses.forEach((address) => addresses.add(address));
  }
  const valueLines = Array.from(addresses)
    .slice(0, 8)
    .map((address) => {
      const variable = variableOf(project, address);
      const name = variable?.name ?? `${address}（未命名）`;
      const kind = variable?.type === 'TIMER' ? '定时器' : '';
      return `${address} ${name}${kind ? `（${kind}）` : ''} 当前值=${describeValue(project, sim, address)}`;
    });

  const lines = [...rungLines, ...(valueLines.length > 0 ? [valueLines.join('；')] : [])];
  let facts = '';
  for (const line of lines) {
    const next = facts ? `${facts}\n${line}` : line;
    if (next.length > FACTS_MAX_CHARS) break;
    facts = next;
  }
  return facts;
}

export function buildTutorRefs(project: LadderProject, focus: TutorEntry): TutorRef[] {
  const refs: TutorRef[] = [];
  const focusOrder = focus.rungIndex ?? project.rungs[0]?.order ?? null;
  if (focusOrder) refs.push({ kind: 'rung', rungIndex: focusOrder });
  const rung = project.rungs.find((item) => item.order === focusOrder);
  rung?.elements.forEach((element) => {
    if (!element.address) return;
    if (refs.length >= 5) return;
    if (element.kind === 'TON') {
      refs.push({ kind: 'timer', rungIndex: focusOrder ?? undefined, address: element.address, presetMs: element.presetMs });
      return;
    }
    refs.push({
      kind: 'element',
      rungIndex: focusOrder ?? undefined,
      elementId: element.id,
      address: element.address,
    });
  });
  return refs;
}

export function buildTutorContext(project: LadderProject, sim: SimState, focus: TutorEntry): TutorContext {
  const facts = buildTutorFacts(project, sim, focus);
  const addresses = Array.from(
    new Set([
      ...rungAddressSet(project, focus.rungIndex),
      ...(focus.tagId ? getConceptTag(focus.tagId)?.detect(project)?.addresses ?? [] : []),
      ...(focus.address ? [focus.address] : []),
    ]),
  );
  return { project, sim, focus, facts, refs: buildTutorRefs(project, focus), addresses };
}

/** 当前仿真值（仅 running/paused 时可信，用于提示词） */
export function simulationIsLive(sim: SimState): boolean {
  return sim.status === 'running' || sim.status === 'paused';
}
