/**
 * 故障盲盒 store：会话状态机 + 持久化恢复 + 遥测计数。
 *
 * 与引擎的分工：
 * - 会话（可持久化）在这里；运行态（含答案、schedule、影子项目）在 `faults/runtime` 单例里；
 * - 这里写入 localStorage 的内容不渲染到界面，UI 只读取 status / 时间 / 提示级别 / 对话；
 * - 判定与复盘都由 `faults/*` 的纯函数完成，模型不参与判卷（F-05）。
 */
import type { LadderProject, SimState } from '../types';
import type {
  BlindBoxSession,
  BlindBoxStatus,
  CoachTurn,
  DebriefReport,
  FaultCategory,
  HintLevel,
  RootCauseHypothesis,
  TimelineEntry,
  TimelineKind,
} from '../types/faults';
import { buildCandidates, gateProject } from '../faults/candidates';
import { stBodyPous } from '../project/pous';
import { buildDebrief, exportDebrief } from '../faults/debrief';
import { localCoachHint, localCoachNext, localCoachOpening, type CoachInput } from '../faults/coach';
import { abortFault, injectFault, revealFault, resolveFault, restoreFault, transitionStatus } from '../faults/injector';
import { missingDimensions } from '../faults/judge';
import { createSeed } from '../faults/rng';
import { clearFaultRuntime, getFaultRuntime, setFaultRuntime } from '../faults/runtime';
import { createId } from '../utils/id';
import { normalizeAddress } from '../utils/address';
import { nowIso } from '../utils/time';
import { readJson, writeJson } from '../utils/storage';
import { appendLog } from './logStore';
import { toast } from './actions';
import { uiStore } from './uiStore';
import { projectStore } from './projectStore';
import { simStore } from './simStore';
import { createStore } from './createStore';

export const BLINDBOX_STORAGE_KEY = 'laddermind:blindbox:v1';
export const DEBRIEF_STORAGE_KEY = 'laddermind:debrief:v1';
const MAX_TIMELINE = 100;
const MAX_DEBRIEFS = 10;

export interface BlindBoxState {
  session: BlindBoxSession | null;
  debrief: DebriefReport | null;
  debriefOpen: boolean;
  drawerOpen: boolean;
  notice: string | null;
  hydrated: boolean;
  history: DebriefReport[];
}

export type BlindBoxAction =
  | { type: 'blindbox/session'; session: BlindBoxSession | null }
  | { type: 'blindbox/ui'; drawerOpen?: boolean; debriefOpen?: boolean }
  | { type: 'blindbox/debrief'; debrief: DebriefReport | null; open: boolean }
  | { type: 'blindbox/notice'; notice: string | null }
  | { type: 'blindbox/history'; history: DebriefReport[] }
  | { type: 'blindbox/hydrated' };

export const initialBlindBoxState: BlindBoxState = {
  session: null,
  debrief: null,
  debriefOpen: false,
  drawerOpen: false,
  notice: null,
  hydrated: false,
  history: [],
};

export function blindBoxReducer(state: BlindBoxState, action: BlindBoxAction): BlindBoxState {
  switch (action.type) {
    case 'blindbox/session':
      return { ...state, session: action.session };
    case 'blindbox/ui':
      return {
        ...state,
        drawerOpen: action.drawerOpen ?? state.drawerOpen,
        debriefOpen: action.debriefOpen ?? state.debriefOpen,
      };
    case 'blindbox/debrief':
      return { ...state, debrief: action.debrief, debriefOpen: action.open };
    case 'blindbox/notice':
      return { ...state, notice: action.notice };
    case 'blindbox/history':
      return { ...state, history: action.history };
    case 'blindbox/hydrated':
      return { ...state, hydrated: true };
    default:
      return state;
  }
}

export const blindBoxStore = createStore<BlindBoxState, BlindBoxAction>(
  'blindbox',
  blindBoxReducer,
  initialBlindBoxState,
);

/* ---------------- 持久化 ---------------- */

let persistTimer: number | undefined;

function schedulePersist(): void {
  if (typeof window === 'undefined') return;
  window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    const { session, history } = blindBoxStore.getState();
    writeJson(BLINDBOX_STORAGE_KEY, session && isRunning(session) ? session : null);
    writeJson(DEBRIEF_STORAGE_KEY, history.slice(-MAX_DEBRIEFS));
  }, 400);
}

blindBoxStore.subscribe(schedulePersist);

/**
 * 把「盲盒进行中」同步到 uiStore。
 * 变量表只需要这一个布尔值，不应该为了一个 class 名把整个盲盒 / 故障注入模块拉进首屏包。
 */
function syncActiveFlag(): void {
  const session = blindBoxStore.getState().session;
  const active = Boolean(session && isRunning(session));
  if (uiStore.getState().blindBoxActive !== active) {
    uiStore.dispatch({ type: 'ui/setBlindBoxActive', active });
  }
}

blindBoxStore.subscribe(syncActiveFlag);

function isRunning(session: BlindBoxSession): boolean {
  return session.status === 'active' || session.status === 'suspended';
}

/* ---------------- 小工具 ---------------- */

function currentScanCount(): number {
  return simStore.getState().scanCount;
}

function pushEntry(
  session: BlindBoxSession,
  kind: TimelineKind,
  detail: string,
  data?: Record<string, unknown>,
): BlindBoxSession {
  const entry: TimelineEntry = {
    seq: (session.timeline[session.timeline.length - 1]?.seq ?? 0) + 1,
    at: nowIso(),
    scanCount: currentScanCount(),
    kind,
    detail,
    data,
  };
  let timeline = [...session.timeline, entry];
  if (timeline.length > MAX_TIMELINE) {
    // 超限时优先丢最早的观测类记录，保留关键事件
    const index = timeline.findIndex((item) => item.kind === 'observe' || item.kind === 'view-address');
    timeline = index >= 0 ? timeline.filter((_, i) => i !== index) : timeline.slice(1);
  }
  return {
    ...session,
    timeline,
    metrics: { ...session.metrics, scanCountAtEnd: entry.scanCount },
  };
}

function setSession(session: BlindBoxSession | null): void {
  blindBoxStore.dispatch({ type: 'blindbox/session', session });
}

function notice(message: string | null): void {
  blindBoxStore.dispatch({ type: 'blindbox/notice', notice: message });
}

function coachInput(session: BlindBoxSession, studentText = ''): CoachInput {
  const sim = simStore.getState();
  const runtime = getFaultRuntime();
  return {
    session,
    sim,
    studentText,
    hintLevel: session.hintLevelUsed,
    observed: { addresses: session.observedAddresses, stepCount: session.metrics.stepCount },
    digest: runtime?.digest ?? [],
  };
}

function pushTurn(session: BlindBoxSession, turn: CoachTurn): BlindBoxSession {
  return { ...session, coachTurns: [...session.coachTurns, turn].slice(-20) };
}

/* ---------------- 可用性门禁 ---------------- */

export interface BlindBoxAvailability {
  enabled: boolean;
  reason: string;
}

export function blindBoxAvailability(project: LadderProject, sim: SimState): BlindBoxAvailability {
  if (sim.plcMode !== 'mock') {
    return { enabled: false, reason: '排障训练仅在模拟 PLC 下可用' };
  }
  const running = blindBoxStore.getState().session;
  if (running && isRunning(running)) {
    return { enabled: false, reason: '先完成或中止当前训练' };
  }
  const gate = gateProject(project);
  if (!gate.ok) return { enabled: false, reason: gate.reason };
  const stPous = stBodyPous(project);
  const pool = buildCandidates(project);
  if (pool.length === 0) {
    return {
      enabled: false,
      reason: stPous.length > 0
        ? `当前程序的 ${stPous.length} 个 POU 是 ST 体，故障盲盒只对可注入的梯形图梯级生效；ST 体不会被静默注入。请切换到含梯形图的 POU，或先用规则面板排查 ST 体问题。`
        : '当前程序没有适合的排障训练场景（建议先补一个定时器或互锁）',
    };
  }
  const stNote = stPous.length > 0 ? ` · ${stPous.length} 个 ST 体 POU 不参与注入（只注入梯形图梯级）` : '';
  return {
    enabled: true,
    reason:
      gate.warningCount > 0
        ? `可抽题 ${pool.length} 种 · 存在 ${gate.warningCount} 个警告（不影响训练）${stNote}`
        : `可抽题 ${pool.length} 种${stNote}`,
  };
}

/* ---------------- 会话动作 ---------------- */

export interface StartBlindBoxOptions {
  seed?: number;
  category?: FaultCategory;
}

/** 开启盲盒：先复位仿真，再静默注入（单次只注入一个故障） */
export function startBlindBox(options: StartBlindBoxOptions = {}): boolean {
  const existing = blindBoxStore.getState().session;
  if (existing && isRunning(existing)) {
    notice('先完成或中止当前训练');
    return false;
  }

  const { project } = projectStore.getState();
  simStore.dispatch({ type: 'sim/reset', project });
  const sim = simStore.getState();
  const seed = options.seed ?? createSeed();

  const result = injectFault({ project, sim, seed, category: options.category, now: nowIso() });
  if (!result.ok) {
    notice(result.reason);
    return false;
  }

  setFaultRuntime(result.runtime);
  const withOpening = pushTurn(result.session, localCoachOpening(coachInput(result.session)));
  setSession(withOpening);
  blindBoxStore.dispatch({ type: 'blindbox/ui', drawerOpen: true, debriefOpen: false });
  blindBoxStore.dispatch({ type: 'blindbox/debrief', debrief: null, open: false });
  notice('训练已开始 · 程序表面看起来和之前一样');
  appendLog('local', 'BLINDBOX_OPEN', '开启排障训练', { result: 'success' });
  return true;
}

/** 学生发问 → 本地脚本式教练追问（模型只负责说话，不判卷） */
export function askCoach(text: string): void {
  const session = blindBoxStore.getState().session;
  if (!session || !isRunning(session)) return;
  const trimmed = text.trim().slice(0, 200);
  if (!trimmed) return;

  const repeated = session.coachTurns.some((turn) => turn.role === 'student' && turn.text === trimmed);
  const asksAnswer = /答案|直接说|告诉我|是什么故障/.test(trimmed);
  const invalid = repeated || asksAnswer || trimmed.length < 6;

  const studentTurn: CoachTurn = {
    id: createId('turn'),
    sessionId: session.id,
    role: 'student',
    at: nowIso(),
    text: trimmed,
    cites: [],
    hintLevel: session.hintLevelUsed,
    providerId: 'local-coach',
  };

  let next: BlindBoxSession = {
    ...session,
    coachTurns: [...session.coachTurns, studentTurn].slice(-20),
    metrics: {
      ...session.metrics,
      studentTurns: session.metrics.studentTurns + 1,
      invalidTurns: session.metrics.invalidTurns + (invalid ? 1 : 0),
    },
  };
  next = pushEntry(next, 'ask', `学生提问：${trimmed.slice(0, 40)}`);
  next = pushTurn(next, localCoachNext(coachInput(next, trimmed)));
  setSession(next);
}

/** 提示阶梯：学生主动点才升级，每级一次 */
export function requestHint(): void {
  const session = blindBoxStore.getState().session;
  if (!session || !isRunning(session)) return;
  if (session.hintLevelUsed >= 3) {
    notice('提示已用尽，可继续尝试或揭晓答案');
    return;
  }
  const level = (session.hintLevelUsed + 1) as HintLevel;
  let next: BlindBoxSession = {
    ...session,
    hintLevelUsed: level,
    hintUsedAt: [...session.hintUsedAt, nowIso()],
  };
  next = pushEntry(next, 'hint', `请求提示 · 升至 L${level}`);
  next = pushTurn(next, localCoachHint(coachInput(next), level));
  setSession(next);
  blindBoxStore.dispatch({ type: 'blindbox/ui', drawerOpen: true });
  appendLog('local', 'BLINDBOX_HINT', `请求提示 · 升至 L${level}`, { result: 'success' });
}

export interface RootCauseDraft {
  category: FaultCategory | 'unknown';
  address: string;
  rungId: string | null;
  narrative: string;
  fixClaim?: RootCauseHypothesis['fixClaim'];
}

/** 提交根因 → 引擎判定 → 正确则生成复盘 */
export function submitRootCause(draft: RootCauseDraft): 'correct' | 'partial' | 'wrong' {
  const session = blindBoxStore.getState().session;
  if (!session || !isRunning(session)) return 'wrong';

  const rawAddress = draft.address.trim().toUpperCase();
  const addressCheck = normalizeAddress(rawAddress);
  const hypothesis: RootCauseHypothesis = {
    id: createId('hyp'),
    at: nowIso(),
    category: draft.category,
    // 与 answerKey 使用同一套地址格式化：I0.0 与 X0 都落成规范地址后再比较
    address: addressCheck.ok ? addressCheck.normalized : rawAddress,
    rungId: draft.rungId,
    narrative: draft.narrative.trim().slice(0, 200),
    fixClaim: draft.fixClaim,
  };

  const { judge, session: judged } = resolveFault({
    session,
    hypothesis,
    now: nowIso(),
    scanCount: currentScanCount(),
  });

  if (judge.verdict === 'correct') {
    setSession(judged);
    finishBlindBox(judged, 'resolve');
    appendLog('system', 'BLINDBOX_RESOLVE', `判定 correct · 定位分 ${judge.points}/40`, { result: 'success' });
    return 'correct';
  }

  setSession(judged);
  notice(`判定 ${judge.verdict}：${missingDimensions(judge).join('；')}`);
  appendLog('local', 'BLINDBOX_HYPOTHESIS', `提交根因假设 · 第 ${judge.attempt} 次`, {
    result: judge.verdict === 'wrong' ? 'failed' : 'success',
  });
  return judge.verdict;
}

/** 生成复盘并解锁标准答案 */
function finishBlindBox(session: BlindBoxSession, mode: 'resolve' | 'reveal' | 'abort'): void {
  const runtime = getFaultRuntime();
  const { project } = projectStore.getState();
  const sim = simStore.getState();
  const now = nowIso();

  const report = buildDebrief({
    session,
    project,
    snapshots: runtime?.snapshots ?? [],
    digest: runtime?.digest ?? [],
    sim,
    now,
  });

  clearFaultRuntime();
  setSession(null);

  const history = [...blindBoxStore.getState().history, report].slice(-MAX_DEBRIEFS);
  blindBoxStore.dispatch({ type: 'blindbox/history', history });
  blindBoxStore.dispatch({ type: 'blindbox/debrief', debrief: report, open: true });
  blindBoxStore.dispatch({ type: 'blindbox/ui', drawerOpen: false, debriefOpen: true });
  notice(mode === 'resolve' ? '定位成功，复盘已生成' : mode === 'reveal' ? '已揭晓答案，定位分不计' : '训练已中止，已生成过程复盘');
}

export function abortBlindBox(reason = '学生中止训练'): void {
  const session = blindBoxStore.getState().session;
  if (!session || !isRunning(session)) return;
  const aborted = abortFault(session, reason, nowIso());
  finishBlindBox(aborted, 'abort');
  appendLog('local', 'BLINDBOX_ABORT', reason, { result: 'success' });
}

export function revealAnswer(): void {
  const session = blindBoxStore.getState().session;
  if (!session || !isRunning(session)) return;
  const revealed = revealFault(session, nowIso());
  finishBlindBox(revealed, 'reveal');
  appendLog('local', 'BLINDBOX_ABORT', '提示用尽，揭晓答案', { result: 'success' });
}

/** 急停 → suspended；解除后自动 resume（不判失败、不计时间） */
export function suspendBlindBox(reason: string): void {
  const session = blindBoxStore.getState().session;
  if (!session || session.status !== 'active') return;
  setSession(transitionStatus(session, 'suspended', reason, nowIso()));
}

export function resumeBlindBox(): void {
  const session = blindBoxStore.getState().session;
  if (!session || session.status !== 'suspended') return;
  const paused = session.suspendedAt ? Date.now() - new Date(session.suspendedAt).getTime() : 0;
  const resumed = transitionStatus(session, 'active', '已从急停恢复', nowIso());
  setSession({ ...resumed, metrics: { ...resumed.metrics, pausedMs: resumed.metrics.pausedMs + Math.max(0, paused) } });
}

/* ---------------- 遥测 ---------------- */

export function noteStep(): void {
  const session = blindBoxStore.getState().session;
  if (!session || !isRunning(session)) return;
  let next: BlindBoxSession = {
    ...session,
    metrics: { ...session.metrics, stepCount: session.metrics.stepCount + 1 },
  };
  next = pushEntry(next, 'step', `单步 · 扫描 #${currentScanCount()}`);
  setSession(next);
}

export function noteObserve(address: string): void {
  const session = blindBoxStore.getState().session;
  if (!session || !isRunning(session)) return;
  const normalized = address.trim().toUpperCase();
  if (!/^[XYMT]\d{1,3}$/.test(normalized)) return;
  if (session.observedAddresses.includes(normalized)) return;
  let next: BlindBoxSession = {
    ...session,
    observedAddresses: [...session.observedAddresses, normalized].slice(-12),
  };
  next = pushEntry(next, 'observe', `关注 ${normalized}`);
  setSession(next);
}

export function noteArea(area: string): void {
  const session = blindBoxStore.getState().session;
  if (!session || !isRunning(session)) return;
  if (session.observedAreas.includes(area)) return;
  let next: BlindBoxSession = { ...session, observedAreas: [...session.observedAreas, area] };
  next = pushEntry(next, 'view-address', `筛选 ${area} 区`);
  setSession(next);
}

/** 强制输入的观测链：本机 / 远程都计入 forceCount，并记录持续时长 */
const forceStartedAt = new Map<string, number>();

function noteForceDiff(forced: Record<string, boolean>): void {
  const session = blindBoxStore.getState().session;
  if (!session || !isRunning(session)) return;

  const current = Object.keys(forced).map((address) => address.toUpperCase());
  const previous = Array.from(forceStartedAt.keys());
  const added = current.filter((address) => !previous.includes(address));
  const removed = previous.filter((address) => !current.includes(address));
  if (added.length === 0 && removed.length === 0) return;

  const origins = simStore.getState().origins;
  let next = session;
  const forcedInputs = next.forcedInputs.map((item) => ({ ...item }));

  added.forEach((address) => {
    forceStartedAt.set(address, Date.now());
    const by: 'local' | 'remote' = origins[address] === 'mobile-remote' ? 'remote' : 'local';
    const existing = forcedInputs.find((item) => item.address === address);
    if (existing) {
      existing.times += 1;
      existing.by = by;
    } else {
      forcedInputs.push({ address, times: 1, by, totalMs: 0 });
    }
    next = pushEntry(next, 'force', `强制 ${address} = 1（${by === 'remote' ? '手机远程' : '本机'}）`, { by });
  });

  removed.forEach((address) => {
    const started = forceStartedAt.get(address) ?? Date.now();
    const delta = Math.max(0, Date.now() - started);
    forceStartedAt.delete(address);
    const item = forcedInputs.find((entry) => entry.address === address);
    if (item) item.totalMs += delta;
    next = pushEntry(next, 'force', `解除 ${address} 强制`);
  });

  setSession({
    ...next,
    forcedInputs,
    metrics: { ...next.metrics, forceCount: session.metrics.forceCount + added.length },
  });
}

/** 故障武装第一次发生 → 时间线留痕（复盘用来定位首次异常） */
function noteActivation(): void {
  const runtime = getFaultRuntime();
  const session = blindBoxStore.getState().session;
  if (!runtime || !session || !runtime.armed) return;
  if (session.timeline.some((entry) => entry.kind === 'activate')) return;
  setSession(pushEntry(session, 'activate', `现象首次出现 · 扫描 #${currentScanCount()}`));
}

let simSubscribed = false;

function subscribeSim(): void {
  if (simSubscribed) return;
  simSubscribed = true;
  simStore.subscribe(() => {
    noteForceDiff(simStore.getState().forced);
    noteActivation();
  });
}

subscribeSim();

/* ---------------- 恢复 / 导出 ---------------- */

/** 刷新恢复：指纹一致则精确重建运行态；不一致归档为 aborted */
export function hydrateBlindBox(): void {
  if (blindBoxStore.getState().hydrated) return;
  blindBoxStore.dispatch({ type: 'blindbox/hydrated' });

  const history = readJson<DebriefReport[]>(DEBRIEF_STORAGE_KEY);
  if (Array.isArray(history)) {
    blindBoxStore.dispatch({ type: 'blindbox/history', history: history.slice(-MAX_DEBRIEFS) });
  }

  const stored = readJson<BlindBoxSession>(BLINDBOX_STORAGE_KEY);
  if (!stored || !stored.instance || !isRunning(stored)) return;

  const { project } = projectStore.getState();
  const runtime = restoreFault(stored, project);
  if (!runtime) {
    const archived = abortFault(stored, '项目已变更，本次训练已归档', nowIso());
    setSession(null);
    writeJson(BLINDBOX_STORAGE_KEY, null);
    blindBoxStore.dispatch({ type: 'blindbox/debrief', debrief: buildDebrief({
      session: archived,
      project,
      snapshots: [],
      digest: [],
      sim: simStore.getState(),
      now: nowIso(),
    }), open: false });
    notice('项目已变更，本次训练已归档，可查看排障过程但不再判定答案');
    return;
  }

  setFaultRuntime(runtime);
  setSession({ ...stored, status: 'active', suspendedAt: null });
  blindBoxStore.dispatch({ type: 'blindbox/ui', debriefOpen: false });
  notice('训练已恢复 · 请重新运行');
  toast('info', '训练已恢复 · 请重新运行');
}

function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportCurrentDebrief(format: 'txt' | 'json'): void {
  const report = blindBoxStore.getState().debrief;
  if (!report) return;
  const { filename, content } = exportDebrief(report, format);
  if (format === 'json') downloadText(filename, content, 'application/json');
  else downloadText(filename, content, 'text/plain');
  appendLog('local', 'DEBRIEF_EXPORT', `导出复盘 · ${format}`, { result: 'success' });
}

export function closeDebrief(): void {
  blindBoxStore.dispatch({ type: 'blindbox/ui', debriefOpen: false });
}

export function setDrawerOpen(open: boolean): void {
  blindBoxStore.dispatch({ type: 'blindbox/ui', drawerOpen: open });
}

export function activeFaultCount(): 0 | 1 {
  const session = blindBoxStore.getState().session;
  return session && isRunning(session) ? 1 : 0;
}

export type { BlindBoxStatus };
