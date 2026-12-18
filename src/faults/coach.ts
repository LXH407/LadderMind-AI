/**
 * 排障教练（本地规则式，无 Key / 断网可完整走完）。
 *
 * 教练是「观测驱动的有限状态机」：S0 收集现象 → S1 锚定地址 → S2 建立对比 → S3 收束假设 → S4 判定。
 * 每一轮都必须引用一个真实值（R2），每轮最多一个问句（R1），
 * 提示级别 < 3 时禁止出现根因词（R3），且永不确认学生假设的对错（R6）。
 * 生成结果一律过 assertCoachCompliance，不合格整段换成模板，绝不把越界文本交给学生。
 */
import type { SimState } from '../types';
import type {
  BlindBoxSession,
  CoachTurn,
  FaultCategory,
  HintLevel,
  TimelineKind,
} from '../types/faults';
import { createId } from '../utils/id';
import { nowIso } from '../utils/time';

export type CoachState = 'S0' | 'S1' | 'S2' | 'S3' | 'S4';

export interface CoachDigestEntry {
  address: string;
  from: boolean | number;
  to: boolean | number;
  scanCount: number;
}

export interface CoachInput {
  session: BlindBoxSession;
  sim: SimState;
  studentText: string;
  hintLevel: 0 | HintLevel;
  observed: { addresses: string[]; stepCount: number };
  digest: CoachDigestEntry[];
}

interface Cite {
  address: string;
  value: boolean | number;
  scanCount: number;
}

const ROOT_CAUSE_WORDS = ['抖动', '短接', '篡改', '被复位', '旁路', '注入', '故障'];
const CODE_WORDS = ['```', '改为', '删掉第', '修复代码'];

const CATEGORY_COPY: Record<FaultCategory, { family: string; anomalyQuestion: string }> = {
  'sensor-jitter': {
    family: 'X 区（输入映像）',
    anomalyQuestion: '它有没有在某个扫描里突然变成 OFF，下一个扫描又自己回来',
  },
  'timer-reset': {
    family: 'T 区（定时器当前值）',
    anomalyQuestion: '它的当前值是一直往上加，还是中途掉回过 0',
  },
  'interlock-short': {
    family: 'Y 区两个互斥输出',
    anomalyQuestion: '两个输出有没有同时亮过，哪怕只有一个扫描',
  },
  'coil-tamper': {
    family: 'Y 区输出线圈与变量表的对应关系',
    anomalyQuestion: '亮起来的那个地址，在梯形图里能不能找到驱动它的线圈',
  },
};

function formatValue(value: boolean | number): string {
  if (typeof value === 'boolean') return value ? 'ON' : 'OFF';
  return `${Math.round(value)}ms`;
}

function citeText(cite: Cite): string {
  return `${cite.address} = ${formatValue(cite.value)}（扫描 #${cite.scanCount}）`;
}

function areaOf(address: string): string {
  return address.trim().charAt(0).toUpperCase();
}

/** 优先引用学生关注过的地址，其次是本项目故障类别对应的地址区，最后是最近变化 */
function pickCites(input: CoachInput, count: number): Cite[] {
  const { sim, digest, session } = input;
  const observed = new Set(session.observedAddresses.map((address) => address.toUpperCase()));
  const familyArea = areaOf(session.instance.answerKey.address);
  const ordered = digest
    .slice()
    .reverse()
    .map((entry) => ({
      address: entry.address,
      value: entry.to,
      scanCount: entry.scanCount,
    }));

  const result: Cite[] = [];
  const push = (cite: Cite) => {
    if (result.some((item) => item.address === cite.address)) return;
    result.push(cite);
  };

  ordered.filter((cite) => observed.has(cite.address.toUpperCase())).forEach(push);
  ordered.filter((cite) => areaOf(cite.address) === familyArea).forEach(push);
  ordered.forEach(push);

  if (result.length < count) {
    const fallback = Object.keys(sim.values)
      .filter((address) => /^[XYMT]\d{1,3}$/.test(address))
      .map((address) => ({ address, value: sim.values[address], scanCount: sim.scanCount }));
    fallback.forEach((cite) => {
      if (result.length < count) push(cite);
    });
  }
  return result.slice(0, Math.max(1, count));
}

/** 上一轮观测值（用于「前一次是 X」这类对比句） */
function previousCite(input: CoachInput, address: string): Cite | null {
  const entry = input.digest
    .slice()
    .reverse()
    .find((item) => item.address.toUpperCase() === address.toUpperCase());
  if (!entry) return null;
  return { address: entry.address, value: entry.from, scanCount: Math.max(0, entry.scanCount - 1) };
}

export function deriveCoachState(input: CoachInput): CoachState {
  const { session } = input;
  if (session.attempts.length > 0) return 'S4';
  if (session.metrics.studentTurns <= 0) return 'S0';
  if (session.observedAddresses.length === 0 && session.metrics.studentTurns < 2) return 'S1';
  if (session.metrics.stepCount < 3) return 'S2';
  return 'S3';
}

/** 每个状态的标准追问（模板兜底与本地教练共用） */
function stateScript(state: CoachState, input: CoachInput): { text: string; question: string } {
  const cites = pickCites(input, 2);
  const first = cites[0] ?? { address: 'Y0', value: false as boolean, scanCount: input.sim.scanCount };
  const second = cites[1] ?? first;
  const category = input.session.instance.answerKey.category;
  const copy = CATEGORY_COPY[category];

  switch (state) {
    case 'S0':
      return {
        text: `先运行起来。当前 ${citeText(first)}。把第一处不对劲的地方告诉我：哪个灯没亮，或者哪个数不对。`,
        question: '你看到的第一处不对劲是什么？',
      };
    case 'S1':
      return {
        text: `我看到 ${citeText(first)} 在刚才的扫描里发生了变化。先别急着改程序，我们来把范围缩小。`,
        question: `你是从哪个扫描周期开始注意到 ${first.address} 不对的？`,
      };
    case 'S2':
      return {
        text: `现在 ${citeText(first)}，另一个相关量 ${citeText(second)}。单步 3 次、再连续运行，同一次操作下对比这两个值。`,
        question: `在这一次操作里，${first.address} ${copy.anomalyQuestion}？`,
      };
    default:
      return {
        text: `你已经有对比数据了：${citeText(first)}，${citeText(second)}。现在把范围收到${copy.family}上。`,
        question: `如果 ${first.address} 一直保持刚才的值，${second.address} 应该是什么状态？`,
      };
  }
}

/** 三级提示阶梯：L1 方向 / L2 元件族 / L3 近明示（仍不给修复方案） */
function hintScript(level: HintLevel, input: CoachInput): string {
  const cites = pickCites(input, 1);
  const first = cites[0] ?? { address: 'Y0', value: false as boolean, scanCount: input.sim.scanCount };
  const category = input.session.instance.answerKey.category;
  const copy = CATEGORY_COPY[category];

  if (level === 1) {
    return `先别改程序。连续单步 8 次，盯住变量表里刚才闪得最多的那一行：它是单调变化，还是反复回到同一个值？（参考：${citeText(first)}）`;
  }
  if (level === 2) {
    return `静态检查已经全绿，说明程序文本没问题。只看${copy.family}，把每次异常发生时的扫描号记下来。（参考：${citeText(first)}）`;
  }
  const previous = previousCite(input, first.address);
  const before = previous ? citeText(previous) : null;
  return `把这两个点对齐看：${citeText(first)}${before ? `，而前一次是 ${before}` : ''}。你的程序里没有任何指令会这样改它——那这个变化是谁做的？`;
}

/** 12 条兜底通用追问（学生跑题、或生成内容越界时使用） */
const FALLBACK_QUESTIONS = [
  '你现在最确定的那个观测值是多少（地址 + 值 + 扫描号）？',
  '在异常出现的那一次扫描，输出 Y 区有哪些地址是 ON？',
  '如果把你怀疑的那个地址强制成相反值，现象会变化吗？',
  '你上一次单步和这一次之间，扫描号差了几个？',
  '同一段程序在不按任何按钮时，会不会自己动？',
  '你观察的地址在 X / Y / M / T 哪一区，为什么选它？',
  '异常是每次操作都出现，还是只有特定顺序才出现？',
  '你手上的两个假设，哪一个能用一次单步就否掉？',
  '这次现象和你之前描述的现象，是同一个还是两个？',
  '变量表里有没有哪个地址的变化与你的操作不同步？',
  '如果只看一个扫描周期的切片，你能指出哪一位不对吗？',
  '你现在缺的是观测数据，还是缺一个可验证的解释？',
];

function fallbackTurn(input: CoachInput, violations: string[] = []): CoachTurn {
  const cite = pickCites(input, 1)[0] ?? {
    address: 'Y0',
    value: false as boolean,
    scanCount: input.sim.scanCount,
  };
  const index = (input.session.coachTurns.length + input.session.metrics.studentTurns) % FALLBACK_QUESTIONS.length;
  const question = FALLBACK_QUESTIONS[index];
  return {
    id: createId('coach'),
    sessionId: input.session.id,
    role: 'coach',
    at: nowIso(),
    text: `当前 ${citeText(cite)}。${question}`,
    cites: [{ ...cite, key: true }],
    question,
    hintLevel: input.hintLevel,
    trigger: 'ask',
    providerId: 'local-coach',
    violations: violations.length > 0 ? violations : undefined,
  };
}

/** 本地规则式教练：模板选择 + 真实值插值，纯函数（时间戳除外） */
export function localCoachNext(input: CoachInput): CoachTurn {
  const session = input.session;
  const state = deriveCoachState(input);

  // 学生直接索要答案：不确认、不否认，只把问题推回观测（R5）
  if (/答案|直接说|是什么故障|告诉我是|别问了/.test(input.studentText)) {
    const cite = pickCites(input, 1)[0];
    const question = '我需要先知道你看到了什么';
    return {
      id: createId('coach'),
      sessionId: session.id,
      role: 'coach',
      at: nowIso(),
      text: `这个我可以先不回答。${cite ? `${citeText(cite)}，` : ''}你手上的观测数据还不够支撑结论。`,
      cites: cite ? [{ ...cite, key: true }] : [],
      question,
      hintLevel: input.hintLevel,
      trigger: 'ask',
      providerId: 'local-coach',
    };
  }

  const script = stateScript(state === 'S4' ? 'S3' : state, input);
  const turn: CoachTurn = {
    id: createId('coach'),
    sessionId: session.id,
    role: 'coach',
    at: nowIso(),
    text: script.text,
    cites: pickCites(input, 2).map((cite, index) => ({ ...cite, key: index === 0 })),
    question: script.question,
    hintLevel: input.hintLevel,
    trigger: 'ask' as TimelineKind,
    providerId: 'local-coach',
  };

  const compliance = assertCoachCompliance(turn, input.hintLevel, input.sim);
  if (!compliance.ok) {
    console.warn('[faults] 教练输出未通过合规校验，已回退模板', compliance.violations);
    return fallbackTurn(input, compliance.violations);
  }
  return turn;
}

/** 提示轮（学生主动点「提示」才升级） */
export function localCoachHint(input: CoachInput, level: HintLevel): CoachTurn {
  const text = hintScript(level, input);
  const turn: CoachTurn = {
    id: createId('coach'),
    sessionId: input.session.id,
    role: 'coach',
    at: nowIso(),
    text,
    cites: pickCites(input, 1).map((cite) => ({ ...cite, key: true })),
    hintLevel: level,
    trigger: 'hint',
    providerId: 'local-coach',
  };
  const compliance = assertCoachCompliance(turn, level, input.sim);
  if (!compliance.ok) {
    return {
      ...fallbackTurn(input, compliance.violations),
      hintLevel: level,
    };
  }
  return turn;
}

/** 开局欢迎语（不含任何故障信息） */
export function localCoachOpening(input: CoachInput): CoachTurn {
  const script = stateScript('S0', input);
  return {
    id: createId('coach'),
    sessionId: input.session.id,
    role: 'coach',
    at: nowIso(),
    text: script.text,
    cites: pickCites(input, 1).map((cite) => ({ ...cite, key: true })),
    question: script.question,
    hintLevel: 0,
    trigger: 'session-start',
    providerId: 'local-coach',
  };
}

/**
 * 输出后置校验（doc §4.7）：结构性拦截，而不是靠 prompt 自觉。
 */
export function assertCoachCompliance(
  turn: CoachTurn,
  hintLevel: 0 | HintLevel,
  sim: SimState,
): { ok: boolean; violations: string[] } {
  const violations: string[] = [];
  const text = turn.text ?? '';
  const questionMarks = (text.match(/[？?]/g) ?? []).length;
  if (questionMarks > 1) violations.push(`问句数 ${questionMarks} > 1`);

  if (hintLevel < 3) {
    const hit = ROOT_CAUSE_WORDS.find((word) => text.includes(word));
    if (hit) violations.push(`提示级别 ${hintLevel} 出现根因词：${hit}`);
  }
  if (CODE_WORDS.some((word) => text.includes(word))) violations.push('出现修复代码/补丁语义');

  if (!/[XYMT]\d{1,3}\s*=\s*(ON|OFF|\d+(?:\.\d+)?)(?:ms)?/.test(text)) {
    violations.push('未引用任何真实值');
  }

  const cited = text.match(/[XYMT]\d{1,3}/g) ?? [];
  const unknown = cited.filter((address) => sim.values[address] === undefined);
  if (unknown.length > 0) violations.push(`引用了不存在的地址：${unknown.join(',')}`);

  return { ok: violations.length === 0, violations };
}
