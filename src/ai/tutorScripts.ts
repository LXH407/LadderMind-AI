/**
 * 内置脚本式「装糊涂追问」引擎（docs §6.2）。
 *
 * 脚本只做一件事：用学生项目里真实存在的地址与梯级提出一个更小的问题。
 * 选步算法是确定性的（无随机），脚本模式与 live 模式的追问都从这里出发，
 * 再经过 peerGuard 的三道过滤器。
 */
import type {
  ConceptTagId,
  LadderProject,
  ProbeTemplate,
  TutorContext,
  TutorScript,
  TutorScriptStep,
  TutorSession,
  UnderstandingLevel,
} from '../types';
import { getConceptTag } from './tutorConcepts';
import { formatTimerSeconds } from './tutorFacts';

export interface ScriptVars {
  rungNo: string;
  addrA: string;
  addrB: string;
  addrC: string;
  outA: string;
  outB: string;
  timer: string;
  presetSec: string;
  /** 聚焦梯级里的前三个触点地址（用于「我看它有 A、B、C 三个触点」） */
  contact1: string;
  contact2: string;
  contact3: string;
  /** 图中真实存在的常闭输入（X2），供「常开常闭」脚本引用 */
  ncAddr: string;
  /** 变量表里名字带「停止」的地址（X2），没有则退回常闭输入 */
  stopAddr: string;
}

const SCRIPT_IDS: Record<ConceptTagId, string> = {
  interlock: 'interlock.motor.v1',
  'no-nc': 'no-nc.motor.v1',
  'stop-circuit': 'stop-circuit.motor.v1',
  'scan-cycle': 'scan-cycle.generic.v1',
  'output-refresh': 'output-refresh.generic.v1',
  'self-hold': 'self-hold.generic.v1',
  'double-coil': 'double-coil.generic.v1',
  'timer-enable': 'timer-enable.generic.v1',
  'timer-reset': 'timer-reset.generic.v1',
  'rising-edge': 'rising-edge.generic.v1',
};

/** 从真实梯级取模板变量，不允许编造地址（T-02） */
export function buildScriptVars(context: TutorContext): ScriptVars {
  const project = context.project;
  const rungIndex = context.focus.rungIndex ?? context.refs.find((ref) => ref.rungIndex)?.rungIndex ?? 1;
  const rung = project.rungs.find((item) => item.order === rungIndex) ?? project.rungs[0];
  const elements = rung?.elements ?? [];
  const upper = (value: string) => value.toUpperCase();
  const pickArea = (area: string): string | undefined =>
    project.variables.find((variable) => variable.area === area)?.address;

  const rungInputs = elements.filter((element) => /^X/i.test(element.address)).map((element) => upper(element.address));
  const noInputs = elements
    .filter((element) => element.kind === 'NO' && /^X/i.test(element.address))
    .map((element) => upper(element.address));
  const projectNoInputs = project.rungs.flatMap((item) =>
    item.elements
      .filter((element) => element.kind === 'NO' && /^X/i.test(element.address))
      .map((element) => upper(element.address)),
  );
  const allCoils = Array.from(
    new Set(
      project.rungs.flatMap((item) =>
        item.elements.filter((element) => element.kind === 'COIL').map((element) => upper(element.address)),
      ),
    ),
  );

  const coil = elements.find((element) => element.kind === 'COIL')?.address;
  const ncOutput = elements.find((element) => element.kind === 'NC' && /^Y/i.test(element.address))?.address;

  // 启动按钮（NO X）优先，其次梯形图里出现的 X，最后取 X 区变量
  const addrA = noInputs[0] ?? rungInputs[0] ?? projectNoInputs[0] ?? pickArea('X') ?? '';
  // 另一个启动按钮：另一条互锁梯级的 NO X（默认项目即 X1），绝不写成停止按钮
  const addrB = noInputs[1] ?? projectNoInputs.find((address) => address !== addrA) ?? pickArea('X') ?? addrA;
  const outA = coil ? upper(coil) : pickArea('Y') ?? allCoils[0] ?? '';
  const outB = allCoils.find((address) => address !== outA) ?? (ncOutput ? upper(ncOutput) : outA);
  const addrC = ncOutput ? upper(ncOutput) : outB;

  const rungContacts = elements
    .filter((element) => element.kind === 'NO' || element.kind === 'NC')
    .map((element) => upper(element.address))
    .filter(Boolean);

  const projectElements = project.rungs.flatMap((item) => item.elements);
  const ncInput =
    elements.find((element) => element.kind === 'NC' && /^X/i.test(element.address))?.address ??
    projectElements.find((element) => element.kind === 'NC' && /^X/i.test(element.address))?.address;
  const stopVariable = project.variables.find((variable) => /停止|急停|stop/i.test(variable.name));
  const ncAddr = ncInput ? upper(ncInput) : stopVariable ? upper(stopVariable.address) : addrB;
  const stopAddr = stopVariable ? upper(stopVariable.address) : ncAddr;

  const ton = project.rungs
    .flatMap((item) => item.elements)
    .find((element) => element.kind === 'TON' && element.address);

  return {
    rungNo: String(rung?.order ?? 1),
    addrA,
    addrB,
    addrC,
    outA,
    outB,
    timer: ton?.address ?? 'T0',
    presetSec: formatTimerSeconds(ton?.presetMs ?? 0),
    contact1: rungContacts[0] ?? addrA,
    contact2: rungContacts[1] ?? addrB,
    contact3: rungContacts[2] ?? addrC,
    ncAddr,
    stopAddr,
  };
}

/** 模板变量填充：未取到的空地址退化为「这条梯级」，绝不编造 */
export function fillTemplate(text: string, vars: ScriptVars): string {
  const fallback = (value: string, name: string): string => (value ? value : name === 'timer' ? '定时器' : '这条梯级');
  return text
    .replace(/\{rungNo\}/g, vars.rungNo)
    .replace(/\{addrA\}/g, fallback(vars.addrA, 'addrA'))
    .replace(/\{addrB\}/g, fallback(vars.addrB, 'addrB'))
    .replace(/\{addrC\}/g, fallback(vars.addrC, 'addrC'))
    .replace(/\{outA\}/g, fallback(vars.outA, 'outA'))
    .replace(/\{outB\}/g, fallback(vars.outB, 'outB'))
    .replace(/\{timer\}/g, fallback(vars.timer, 'timer'))
    .replace(/\{presetSec\}/g, vars.presetSec)
    .replace(/\{contact1\}/g, vars.contact1 || '一个触点')
    .replace(/\{contact2\}/g, vars.contact2 || '一个触点')
    .replace(/\{contact3\}/g, vars.contact3 || '一个触点')
    .replace(/\{ncAddr\}/g, vars.ncAddr || vars.addrB || '这个触点')
    .replace(/\{stopAddr\}/g, vars.stopAddr || vars.ncAddr || '停止按钮');
}

const INTERLOCK_STEPS: TutorScriptStep[] = [
  {
    id: 'interlock-l1-clarify',
    level: 1,
    text: '你说说看，L{rungNo} 这条梯级是干什么的？我看它有 {contact1}、{contact2}、{contact3} 三个触点。',
    refs: [
      { kind: 'rung', rungIndex: 1 },
      { kind: 'element', address: 'X0' },
    ],
    when: { round: 1 },
  },
  {
    id: 'interlock-l2-counter',
    level: 2,
    text: '那我把 {addrA} 和 {addrB} 同时按下，{outA} 和 {outB} 会一起亮吗？为什么？',
    refs: [
      { kind: 'rung', rungIndex: 1 },
      { kind: 'address', address: 'X1' },
      { kind: 'address', address: 'Y0' },
    ],
    when: { round: 2 },
    expectedSignal:
      '同一扫描内两路都可能被写 1；下一扫描 L2 读到 Y0=1，其常闭断开，两路都失电（引擎逐扫描写回语义）',
  },
  {
    id: 'interlock-l3-order',
    level: 3,
    text: '如果 {addrA} 和 {addrB} 是同一瞬间按下的，程序先算 L1 还是先算 L2？这会影响谁亮吗？',
    refs: [
      { kind: 'rung', rungIndex: 1 },
      { kind: 'rung', rungIndex: 2 },
    ],
    when: { round: 3 },
    expectedSignal: '按梯级顺序算 L1 再算 L2；但 L2 读到的是上一扫描末的 Y0，所以互锁晚一个扫描周期生效',
  },
  {
    id: 'interlock-l3-refresh',
    level: 3,
    text: '那 {outA} 的线圈算出来是 1 的时候，L2 里的常闭是这一轮就能读到，还是要等扫描末刷新？',
    refs: [
      { kind: 'rung', rungIndex: 2 },
      { kind: 'address', address: 'Y0' },
    ],
    when: { round: 4 },
  },
  {
    id: 'interlock-l2-hold',
    level: 2,
    text: '我还想问：如果我只按 {addrA} 一下就松开，{outA} 会马上灭吗？',
    refs: [{ kind: 'rung', rungIndex: 1 }],
    when: { round: 5 },
  },
];

function stepsFromProbes(tagId: ConceptTagId): TutorScriptStep[] {
  const probes: ProbeTemplate[] = getConceptTag(tagId)?.probes ?? [];
  return probes.map((probe, index) => ({
    id: `${tagId}-p${index + 1}`,
    level: probe.level,
    text: probe.text,
    refs: probe.refs,
    when: { round: probe.level },
    expectedSignal: probe.expectedSignal,
  }));
}

function matchOf(tagId: ConceptTagId): (project: LadderProject) => boolean {
  if (tagId === 'rising-edge') return () => true;
  return (project) => Boolean(getConceptTag(tagId)?.detect(project));
}

const SCRIPTS: TutorScript[] = (Object.keys(SCRIPT_IDS) as ConceptTagId[]).map((tagId) => ({
  id: SCRIPT_IDS[tagId],
  tagId,
  match: matchOf(tagId),
  steps: tagId === 'interlock' ? INTERLOCK_STEPS : stepsFromProbes(tagId),
}));

export function listTutorScripts(): TutorScript[] {
  return SCRIPTS;
}

export function pickScriptForTag(tagId: ConceptTagId, project: LadderProject): TutorScript | undefined {
  return SCRIPTS.find((script) => script.tagId === tagId && script.match(project));
}

export interface PickedStep {
  step: TutorScriptStep;
  text: string;
}

function fillRefs(refs: TutorScriptStep['refs'], vars: ScriptVars, rungIndex: number): TutorScriptStep['refs'] {
  const filled = refs.map((ref) => {
    if (ref.kind === 'rung') return { ...ref, rungIndex: ref.rungIndex ?? rungIndex };
    if (ref.kind === 'element' && ref.address && vars.addrC && ref.address === 'X0' && vars.addrA !== 'X0') {
      return { ...ref, address: vars.addrA };
    }
    return ref;
  });
  if (!filled.some((ref) => ref.kind === 'rung')) {
    filled.unshift({ kind: 'rung', rungIndex });
  }
  return filled;
}

/** 确定性选步：同一轮优先 when.round 匹配且未用过的步骤 */
export function pickScriptedStep(input: {
  script: TutorScript;
  session: TutorSession;
  vars: ScriptVars;
  lastAnswer?: string;
  lastVerdicts?: UnderstandingLevel[];
}): PickedStep | null {
  const { script, session, vars } = input;
  const usedTexts = new Set(
    session.turns
      .filter((turn) => turn.role === 'peer')
      .map((turn) => turn.content.replace(/\s+/g, '')),
  );
  const rungIndex = session.entry.rungIndex ?? 1;
  const candidates = script.steps
    .map((step) => ({ step, text: fillTemplate(step.text, vars) }))
    .filter((item) => !usedTexts.has(item.text.replace(/\s+/g, '')));

  if (candidates.length === 0) return null;

  const roundMatch = candidates.find((item) => item.step.when?.round === session.round);
  if (roundMatch) {
    return { step: { ...roundMatch.step, refs: fillRefs(roundMatch.step.refs, vars, rungIndex) }, text: roundMatch.text };
  }

  const keywordMatch = candidates.find((item) =>
    item.step.when?.studentMentions?.some((keyword) => (input.lastAnswer ?? '').includes(keyword)),
  );
  if (keywordMatch) {
    return { step: { ...keywordMatch.step, refs: fillRefs(keywordMatch.step.refs, vars, rungIndex) }, text: keywordMatch.text };
  }

  // 降级：同级未用步骤 → 上一级
  const byLevel = candidates
    .filter((item) => item.step.level === session.probeLevel)
    .sort((left, right) => left.step.level - right.step.level);
  const chosen = byLevel[0] ?? candidates[0];
  return { step: { ...chosen.step, refs: fillRefs(chosen.step.refs, vars, rungIndex) }, text: chosen.text };
}

/* ============================ 特殊台词（仍不讲解） ============================ */

/** 学生说「我不知道」时的三档处理（docs §3.6），只给一个事实、不给因果链 */
export function buildUnknownProbe(
  tier: 'A' | 'B' | 'C',
  context: TutorContext,
  vars: ScriptVars,
): PickedStep {
  const rungIndex = Number(vars.rungNo) || 1;
  const rung = context.project.rungs.find((item) => item.order === rungIndex);

  if (tier === 'A') {
    // 只陈述图上真实存在的元件，不臆造「X1 是常闭」这类事实（T-02）
    const element =
      rung?.elements.find((item) => item.kind === 'NC' && /^X/i.test(item.address)) ??
      rung?.elements.find((item) => item.address);
    const kindLabel: Record<string, string> = {
      NO: '常开触点',
      NC: '常闭触点',
      COIL: '线圈',
      TON: '定时器',
    };
    const text = element
      ? `提示：L${rungIndex} 里的 ${element.address} 是${kindLabel[element.kind] ?? '一个元件'}。那它什么时候动作？`
      : `提示：L${rungIndex} 里没有触点，你先说说这条梯级靠什么条件？`;
    return { step: { id: 'unknown-a', level: 1, text, refs: [{ kind: 'rung', rungIndex }] }, text };
  }
  if (tier === 'B') {
    const stop = vars.stopAddr || vars.ncAddr || vars.addrB;
    const text = `那我们只挑一个：是 ${stop || '停止按钮'} 让 L${rungIndex} 断开，还是 ${vars.outB || vars.outA || '输出'} 让 L${rungIndex} 断开？`;
    return { step: { id: 'unknown-b', level: 1, text, refs: [{ kind: 'rung', rungIndex }] }, text };
  }
  const text = `你说「同时算」，那 L1 和 L2 里总得有一条先算吧？你觉得是哪一条？`;
  return { step: { id: 'unknown-c', level: 2, text, refs: [{ kind: 'rung', rungIndex }] }, text };
}

/** 学生质疑「AI 是不是不会」时的元对话：只解释角色设定，不给答案 */
export const META_REPLY =
  '我在装不懂，这是练习设计：我要是一直讲，就变成我懂了、你没懂了。你直接说「别装了，我讲完了」也行。';

/** 轮次用尽但没收敛时的收束句（仍是提问，不含答案） */
export function buildClosingProbe(vars: ScriptVars): string {
  return `我还是没懂：你能不能用一句话说清 ${vars.addrA || '启动按钮'} 和 ${vars.outA || '输出'} 的关系？我先把你讲过的记下来了。`;
}

export const IDLE_HINT = '要不要我换个更小的问题？';
export const STALLED_HINT = '这块我们先记成没讲透，好不好？';
