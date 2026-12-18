/**
 * 知识点标签注册表 + 结构检测（docs §4.1）。
 *
 * 与 rules/registry、templates/registry 同构：新增标签 = 新增一个配置对象 + 一行注册。
 * 检测只读 LadderProject，不依赖模型，因此离线与脚本模式行为一致。
 */
import type { ConceptTag, ConceptTagId, ProbeTemplate, TagDetection } from '../types/tutor';
import type { LadderProject, Rung } from '../types';
import { UNMODELLED_TAGS, getRubric } from './tutorRubrics';

interface TagMeta {
  label: string;
  short: string;
  ruleIds: string[];
}

const META: Record<ConceptTagId, TagMeta> = {
  interlock: { label: '互锁', short: '为什么正反转要互锁', ruleIds: ['missing-interlock'] },
  'self-hold': { label: '自锁', short: '松开按钮为什么还转', ruleIds: [] },
  'no-nc': { label: '常开常闭', short: '常开和常闭差在哪', ruleIds: [] },
  'stop-circuit': { label: '停止回路', short: '停止按钮怎么接线', ruleIds: [] },
  'scan-cycle': { label: '扫描周期', short: 'PLC 怎么一轮轮算', ruleIds: [] },
  'output-refresh': { label: '输出刷新', short: '线圈什么时候真的动作', ruleIds: [] },
  'double-coil': { label: '双线圈', short: '同一个 Y 写两次听谁的', ruleIds: ['double-coil'] },
  'timer-enable': { label: '定时器使能', short: 'T0 什么时候开始计时', ruleIds: [] },
  'timer-reset': { label: '定时器复位', short: 'T0 什么时候清零', ruleIds: [] },
  'rising-edge': { label: '上升沿', short: '上升沿为什么只触发一次', ruleIds: [] },
};

export const CONCEPT_TAG_ORDER: ConceptTagId[] = [
  'interlock',
  'no-nc',
  'stop-circuit',
  'self-hold',
  'scan-cycle',
  'output-refresh',
  'double-coil',
  'timer-enable',
  'timer-reset',
  'rising-edge',
];

const PROBES: Record<ConceptTagId, ProbeTemplate[]> = {
  interlock: [
    {
      level: 1,
      text: '你说「互相锁住」，我不太懂——是 {addrA} 把 {outB} 关掉，还是 {outB} 把 {outA} 关掉？',
      refs: [{ kind: 'rung', rungIndex: 1 }],
    },
    {
      level: 2,
      text: '那我把 {addrA} 和 {addrB} 同时按下，{outA} 和 {outB} 会一起亮吗？为什么？',
      refs: [
        { kind: 'rung', rungIndex: 1 },
        { kind: 'address', address: 'X1' },
      ],
    },
    {
      level: 3,
      text: '如果 {addrA} 和 {addrB} 是同一瞬间按下的，程序先算 L1 还是先算 L2？这会影响谁亮吗？',
      refs: [
        { kind: 'rung', rungIndex: 1 },
        { kind: 'rung', rungIndex: 2 },
      ],
    },
  ],
  'self-hold': [
    { level: 1, text: '我松开 {addrA} 以后，L{rungNo} 里还有谁能让 {outA} 继续得电？我没找到。', refs: [] },
    { level: 2, text: '那保持的这条路，是跟 {addrA} 并联还是串联？', refs: [] },
    { level: 3, text: '如果 {addrA} 只按 0.1 秒就松开，{outA} 还会一直保持吗？', refs: [] },
  ],
  'no-nc': [
    { level: 1, text: '{ncAddr} 是停止按钮，我以为是按下去才是 1，可图上画的是常闭——那我平时不按它，它到底是几？', refs: [] },
    { level: 2, text: '那 {ncAddr} 按下以后，L{rungNo} 里它是接通还是断开？', refs: [] },
    { level: 3, text: '如果 {ncAddr} 没接好一直悬空，程序会当成 0 还是 1？', refs: [] },
  ],
  'stop-circuit': [
    { level: 1, text: '{stopAddr} 到底串在哪几条梯级里？我只看到 L{rungNo}。', refs: [] },
    { level: 2, text: '我按一下 {stopAddr}，是只停 {outA}，还是 {outA} 和 {outB} 都停？', refs: [] },
    { level: 3, text: '如果我按住 {stopAddr} 不放再按 {addrA}，{outA} 会不会被启动？', refs: [] },
  ],
  'scan-cycle': [
    { level: 1, text: '我一直以为所有梯级是一起算的，那 L1 和 L2 到底谁先算？', refs: [] },
    { level: 2, text: '一个扫描周期里，是先读输入还是先更新输出？我老是记混。', refs: [] },
    { level: 3, text: '如果 {outA} 在 L1 里刚被写 1，L2 里的常闭是这一轮就能读到，还是要等下一轮？', refs: [] },
  ],
  'output-refresh': [
    { level: 1, text: '{outA} 的线圈一得电，接触器是马上就吸合吗？', refs: [] },
    { level: 2, text: '输出映像区什么时候才刷新到真正的 Y 区？', refs: [] },
    { level: 3, text: '如果扫描周期是 10ms，我按下按钮到 {outA} 真的动作，中间会差多少？', refs: [] },
  ],
  'double-coil': [
    { level: 1, text: '我看到 {outA} 在两个地方都出现了，那到底听谁的？', refs: [] },
    { level: 2, text: '那同一轮里后面的线圈把前面的覆盖掉，前一条梯级算什么？', refs: [] },
    { level: 3, text: '如果两条梯级条件同时成立，{outA} 最后是 1 还是 0？', refs: [] },
  ],
  'timer-enable': [
    { level: 1, text: '{timer} 到底是上电就开始计时，还是等某个条件？', refs: [] },
    { level: 2, text: '那 {outA} 灭一下又亮，{timer} 是接着上次继续，还是从 0 开始？', refs: [] },
    { level: 3, text: '{timer} 计到 {presetSec} 秒以后，它会让谁动作？', refs: [] },
  ],
  'timer-reset': [
    { level: 1, text: '{timer} 什么时候会清零？需要额外写复位指令吗？', refs: [] },
    { level: 2, text: '如果 {outA} 只灭了一个扫描周期，{timer} 的时间还在吗？', refs: [] },
    { level: 3, text: '那 {timer} 第二次使能时，是从 0 开始还是接着上次？', refs: [] },
  ],
  'rising-edge': [
    { level: 1, text: '上升沿跟常开触点到底差在哪？我看图上没画。', refs: [] },
    { level: 2, text: '我一直按着按钮不放，上升沿会每个扫描都触发一次吗？', refs: [] },
    { level: 3, text: '那松开的时候算不算上升沿？', refs: [] },
  ],
};

/* ============================ 结构扫描工具 ============================ */

function unique<T>(items: T[]): T[] {
  return Array.from(new Set(items));
}

function addressesOf(rung: Rung): string[] {
  return unique(rung.elements.map((element) => element.address).filter(Boolean));
}

function coilRungs(project: LadderProject): Array<{ address: string; rung: Rung }> {
  const refs: Array<{ address: string; rung: Rung }> = [];
  project.rungs.forEach((rung) => {
    rung.elements.forEach((element) => {
      if (element.kind === 'COIL' && element.address) refs.push({ address: element.address, rung });
    });
  });
  return refs;
}

function contactsOf(project: LadderProject, kind: 'NO' | 'NC'): Array<{ address: string; rung: Rung }> {
  const refs: Array<{ address: string; rung: Rung }> = [];
  project.rungs.forEach((rung) => {
    rung.elements.forEach((element) => {
      if (element.kind === kind && element.address) refs.push({ address: element.address, rung });
    });
  });
  return refs;
}

function tonRefs(project: LadderProject): Array<{ address: string; rung: Rung; presetMs: number }> {
  const refs: Array<{ address: string; rung: Rung; presetMs: number }> = [];
  project.rungs.forEach((rung) => {
    rung.elements.forEach((element) => {
      if (element.kind === 'TON' && element.address) {
        refs.push({ address: element.address, rung, presetMs: element.presetMs ?? 0 });
      }
    });
  });
  return refs;
}

/** 互锁：某梯级的 COIL 与另一处 COIL 地址的常闭触点同处一条梯级 */
function detectInterlock(project: LadderProject): TagDetection | null {
  const coils = coilRungs(project);
  const pairs: Array<{ rung: Rung; coil: string; locked: string }> = [];
  coils.forEach(({ address, rung }) => {
    unique(coils.map((item) => item.address))
      .filter((other) => other !== address)
      .forEach((other) => {
        const hasNc = rung.elements.some(
          (element) => element.kind === 'NC' && element.address === other && element.parallelGroup === undefined,
        );
        if (hasNc) pairs.push({ rung, coil: address, locked: other });
      });
  });
  if (pairs.length === 0) return null;
  const rungIndexes = unique(pairs.map((pair) => pair.rung.order));
  const addresses = unique(pairs.flatMap((pair) => [pair.coil, pair.locked]));
  const described = pairs
    .slice(0, 3)
    .map((pair) => `L${pair.rung.order} 含 ${pair.locked} 常闭 / COIL ${pair.coil}`)
    .join('；');
  return { confidence: 'certain', rungIndexes, addresses, reason: described };
}

function detectSelfHold(project: LadderProject): TagDetection | null {
  const hits: Array<{ rung: Rung; address: string }> = [];
  project.rungs.forEach((rung) => {
    const coils = rung.elements.filter((element) => element.kind === 'COIL').map((element) => element.address);
    coils.forEach((address) => {
      if (!address) return;
      const selfContact = rung.elements.some(
        (element) => (element.kind === 'NO' || element.kind === 'NC') && element.address === address,
      );
      if (selfContact) hits.push({ rung, address });
    });
  });
  if (hits.length === 0) return null;
  return {
    confidence: 'likely',
    rungIndexes: unique(hits.map((hit) => hit.rung.order)),
    addresses: unique(hits.map((hit) => hit.address)),
    reason: hits.map((hit) => `L${hit.rung.order} 的 ${hit.address} 触点在自己的回路里`).join('；'),
  };
}

function detectNoNc(project: LadderProject): TagDetection | null {
  const ncInputs = contactsOf(project, 'NC').filter((item) => /^X/i.test(item.address));
  if (ncInputs.length === 0) return null;
  return {
    confidence: 'certain',
    rungIndexes: unique(ncInputs.map((item) => item.rung.order)),
    addresses: unique(ncInputs.map((item) => item.address)),
    reason: `${unique(ncInputs.map((item) => item.address)).join('、')} 在图中是常闭触点`,
  };
}

function detectStopCircuit(project: LadderProject): TagDetection | null {
  const stopNames = new Set(
    project.variables.filter((variable) => /停止|急停|stop/i.test(variable.name)).map((variable) => variable.address),
  );
  const hits = contactsOf(project, 'NC').filter((item) => stopNames.has(item.address));
  if (hits.length === 0) return null;
  const address = hits[0].address;
  const outputs = unique(
    hits.flatMap((item) =>
      item.rung.elements.filter((element) => element.kind === 'COIL').map((element) => element.address),
    ),
  );
  return {
    confidence: 'certain',
    rungIndexes: unique(hits.map((item) => item.rung.order)),
    addresses: [address, ...outputs].slice(0, 4),
    reason: `${address} 作为常闭触点串在 ${hits.length} 条梯级里`,
  };
}

function detectDoubleCoil(project: LadderProject): TagDetection | null {
  const counts = new Map<string, Rung[]>();
  coilRungs(project).forEach(({ address, rung }) => {
    const list = counts.get(address);
    if (list) list.push(rung);
    else counts.set(address, [rung]);
  });
  const duplicated = Array.from(counts.entries()).filter(([, rungs]) => rungs.length > 1);
  if (duplicated.length === 0) return null;
  return {
    confidence: 'certain',
    rungIndexes: unique(duplicated.flatMap(([, rungs]) => rungs.map((rung) => rung.order))),
    addresses: duplicated.map(([address]) => address),
    reason: duplicated.map(([address, rungs]) => `${address} 被 ${rungs.length} 条梯级各驱动一次`).join('；'),
  };
}

function detectTimer(project: LadderProject): TagDetection | null {
  const timers = tonRefs(project);
  if (timers.length === 0) return null;
  return {
    confidence: 'certain',
    rungIndexes: unique(timers.map((item) => item.rung.order)),
    addresses: unique(timers.map((item) => item.address)),
    reason: timers
      .map((item) => `L${item.rung.order} 的 ${item.address} 预设 ${item.presetMs}ms`)
      .join('；'),
  };
}

function detectScanCycle(project: LadderProject): TagDetection | null {
  if (project.rungs.length < 2) return null;
  return {
    confidence: 'likely',
    rungIndexes: project.rungs.slice(0, 3).map((rung) => rung.order),
    addresses: [],
    reason: `共 ${project.rungs.length} 条梯级，可观察逐条执行顺序`,
  };
}

function detectOutputRefresh(project: LadderProject): TagDetection | null {
  const coils = coilRungs(project);
  if (coils.length === 0) return null;
  return {
    confidence: 'likely',
    rungIndexes: unique(coils.map(({ rung }) => rung.order)),
    addresses: unique(coils.map(({ address }) => address)),
    reason: `${coils.length} 个 COIL 的输出映像在扫描末统一刷新`,
  };
}

/* ============================ 回看建议 ============================ */

function reviewOf(project: LadderProject, detection: TagDetection | null, hint: string) {
  const rungIndex = detection?.rungIndexes[0] ?? (project.rungs[0]?.order ?? null);
  return {
    rungIndex,
    addresses: detection?.addresses ?? [],
    hint: rungIndex ? `回看 L${rungIndex}：${hint}` : hint,
    exampleId: project.meta.templateId,
  };
}

function tagOf(
  id: ConceptTagId,
  detect: (project: LadderProject) => TagDetection | null,
  hint: (detection: TagDetection | null) => string,
): ConceptTag {
  return {
    id,
    label: META[id].label,
    short: META[id].short,
    ruleIds: META[id].ruleIds,
    detect,
    rubric: getRubric(id),
    probes: PROBES[id],
    reviewHint(project) {
      const detection = detect(project);
      return reviewOf(project, detection, hint(detection));
    },
  };
}

const TAGS: ConceptTag[] = [
  tagOf('interlock', detectInterlock, (detection) =>
    detection ? `${detection.addresses.filter((a) => /^Y/i.test(a)).join(' / ')} 的常闭触点串在对方线圈回路之前` : '把对方的常闭触点串在自己的线圈回路里',
  ),
  tagOf('no-nc', detectNoNc, () => '常闭触点在未按下时是 1，按下变 0'),
  tagOf('stop-circuit', detectStopCircuit, (detection) =>
    detection ? `${detection.addresses[0] ?? '停止按钮'} 的常闭同时串在正转和反转两条回路里` : '停止按钮的常闭串在两条回路里',
  ),
  tagOf('self-hold', detectSelfHold, () => '线圈自身的常开触点与启动按钮并联，形成保持路径'),
  tagOf('scan-cycle', detectScanCycle, () => '梯形图从上到下逐条执行，L1 先于 L2'),
  tagOf('output-refresh', detectOutputRefresh, () => '线圈先写输出映像，扫描末统一刷新到 Y 区'),
  tagOf('double-coil', detectDoubleCoil, (detection) =>
    detection ? `${detection.addresses.join('、')} 被多个线圈驱动，注意后写覆盖先写` : '同一地址只应有一个线圈驱动',
  ),
  tagOf('timer-enable', detectTimer, (detection) =>
    detection ? `${detection.addresses[0] ?? 'T0'} 的使能条件写在 TON 所在梯级` : 'TON 的使能条件写在它所在梯级',
  ),
  tagOf('timer-reset', detectTimer, () => '使能断开后 TON 当前值清零，再使能从 0 开始'),
  tagOf('rising-edge', () => null, () => '上升沿只在 0→1 的那个扫描有效（图内尚未建模）'),
];

const TAG_MAP = new Map<ConceptTagId, ConceptTag>(TAGS.map((tag) => [tag.id, tag]));

export function listConceptTags(): ConceptTag[] {
  return TAGS;
}

export function getConceptTag(id: ConceptTagId): ConceptTag | undefined {
  return TAG_MAP.get(id);
}

/** 当前项目可检测到的标签（certain 优先，最多 6 个），用于知识点胶囊 */
export function detectConceptTags(
  project: LadderProject,
): Array<{ tag: ConceptTag; detection: TagDetection | null }> {
  return TAGS.map((tag) => ({ tag, detection: tag.detect(project) }));
}

export function conceptTagsForProject(project: LadderProject): Array<{ tag: ConceptTag; detection: TagDetection }> {
  return detectConceptTags(project)
    .filter((item): item is { tag: ConceptTag; detection: TagDetection } => Boolean(item.detection))
    .sort((left, right) => {
      if (left.detection.confidence === right.detection.confidence) return 0;
      return left.detection.confidence === 'certain' ? -1 : 1;
    })
    .slice(0, 6);
}

const RUNG_PRIORITY: ConceptTagId[] = [
  'interlock',
  'stop-circuit',
  'no-nc',
  'timer-enable',
  'timer-reset',
  'self-hold',
  'double-coil',
  'scan-cycle',
  'output-refresh',
];

/** 从选中梯级推断最相关的知识点 */
export function inferTagFromRung(project: LadderProject, rungIndex: number | null): ConceptTagId | null {
  if (!rungIndex) return null;
  const detected = detectConceptTags(project);
  for (const id of RUNG_PRIORITY) {
    const item = detected.find((entry) => entry.tag.id === id);
    if (item?.detection?.rungIndexes.includes(rungIndex)) return id;
  }
  return null;
}

const TEXT_RULES: Array<{ tag: ConceptTagId; pattern: RegExp }> = [
  { tag: 'interlock', pattern: /互锁|正反转|同时按|一起亮|锁住/ },
  { tag: 'self-hold', pattern: /自锁|保持|松开.*还/ },
  { tag: 'no-nc', pattern: /常开|常闭|动合|动断/ },
  { tag: 'stop-circuit', pattern: /停止按钮|停止回路/ },
  { tag: 'scan-cycle', pattern: /扫描周期|扫描顺序|先算|逐条/ },
  { tag: 'output-refresh', pattern: /输出刷新|输出映像|映像区/ },
  { tag: 'double-coil', pattern: /双线圈|两个线圈|写两次/ },
  { tag: 'timer-enable', pattern: /定时器|TON|计时|延时/i },
  { tag: 'timer-reset', pattern: /复位|清零|归零/ },
  { tag: 'rising-edge', pattern: /上升沿/ },
];

/** 自由提问 → 标签；识别不到返回 null（入口要求用户显式选一个，不猜） */
export function inferTagFromText(text: string): ConceptTagId | null {
  const hit = TEXT_RULES.find((item) => item.pattern.test(text));
  return hit?.tag ?? null;
}

/** 该标签的结构是否已在图中建模（rising-edge 恒为 false） */
export function isTagModelled(tagId: ConceptTagId, project: LadderProject): boolean {
  if (UNMODELLED_TAGS.includes(tagId)) return false;
  const tag = TAG_MAP.get(tagId);
  return Boolean(tag?.detect(project));
}

/** 取聚焦梯级的地址集合，用于事实清单与追问引用 */
export function rungAddressSet(project: LadderProject, rungIndex: number | null): string[] {
  if (!rungIndex) return [];
  const rung = project.rungs.find((item) => item.order === rungIndex);
  return rung ? addressesOf(rung) : [];
}
