/**
 * 反向教学 store：会话、盲区卡、抽屉、模式（docs §8.4）。
 *
 * 边界铁律：
 * - 不往 aiStore.chat 写消息，两种角色的气泡不混；
 * - 只持久化到 `laddermind:tutor:v1`，不写项目、不产生 AIDiff；
 * - store 只放状态，判定/建卡等重逻辑在 ai/tutor 里按需动态加载。
 */
import { createStore } from './createStore';
import type { BlindSpotCard, TutorPhase, TutorSession } from '../types';
import { readJson, writeJson } from '../utils/storage';

/** 与 docs §5.5 一致；集中定义放在本文件，避免与并行开发的 persistence.ts 冲突 */
export const TUTOR_STORAGE_KEY = 'laddermind:tutor:v1';
const MAX_CARDS = 100;
const WRITE_DEBOUNCE_MS = 1000;

export interface TutorNotice {
  tone: 'info' | 'success' | 'warning' | 'danger';
  text: string;
}

export interface TutorPersisted {
  schemaVersion: 1;
  sessions: TutorSession[];
  blindSpots: BlindSpotCard[];
}

export interface TutorState {
  /** Copilot 面板当前模式（只影响 UI）：问 AI / 教 AI / 盲盒教练 */
  mode: 'qa' | 'tutor' | 'blindbox';
  session: TutorSession | null;
  blindSpots: BlindSpotCard[];
  drawerOpen: boolean;
  busy: boolean;
  notice: TutorNotice | null;
  lastError: string | null;
  hydrated: boolean;
}

export type TutorAction =
  | { type: 'tutor/setMode'; mode: 'qa' | 'tutor' | 'blindbox' }
  | { type: 'tutor/open'; session: TutorSession }
  | { type: 'tutor/setSession'; session: TutorSession }
  | { type: 'tutor/setPhase'; phase: TutorPhase }
  | { type: 'tutor/setBusy'; busy: boolean }
  | { type: 'tutor/setNotice'; notice: TutorNotice | null }
  | { type: 'tutor/upsertCard'; cards: BlindSpotCard[]; blindSpotId?: string }
  | { type: 'tutor/removeCard'; cardId: string }
  | { type: 'tutor/clearCards' }
  | { type: 'tutor/setDrawer'; open: boolean }
  | { type: 'tutor/hydrate'; blindSpots: BlindSpotCard[]; session: TutorSession | null }
  | { type: 'tutor/close' };

export const initialTutorState: TutorState = {
  mode: 'qa',
  session: null,
  blindSpots: [],
  drawerOpen: false,
  busy: false,
  notice: null,
  lastError: null,
  hydrated: false,
};

function trimCards(cards: BlindSpotCard[]): BlindSpotCard[] {
  if (cards.length <= MAX_CARDS) return cards;
  return [...cards]
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
    .slice(0, MAX_CARDS);
}

export function tutorReducer(state: TutorState, action: TutorAction): TutorState {
  switch (action.type) {
    case 'tutor/setMode':
      return action.mode === state.mode ? state : { ...state, mode: action.mode };
    case 'tutor/open':
      return { ...state, session: action.session, notice: null, lastError: null };
    case 'tutor/setSession':
      return action.session === state.session ? state : { ...state, session: action.session };
    case 'tutor/setPhase':
      return state.session && state.session.phase !== action.phase
        ? { ...state, session: { ...state.session, phase: action.phase } }
        : state;
    case 'tutor/setBusy':
      return action.busy === state.busy ? state : { ...state, busy: action.busy };
    case 'tutor/setNotice':
      return { ...state, notice: action.notice };
    case 'tutor/upsertCard':
      return {
        ...state,
        blindSpots: trimCards(action.cards),
        session:
          state.session && action.blindSpotId
            ? { ...state.session, blindSpotId: action.blindSpotId }
            : state.session,
      };
    case 'tutor/removeCard':
      return { ...state, blindSpots: state.blindSpots.filter((card) => card.id !== action.cardId) };
    case 'tutor/clearCards':
      return { ...state, blindSpots: [] };
    case 'tutor/setDrawer':
      return { ...state, drawerOpen: action.open };
    case 'tutor/hydrate':
      return {
        ...state,
        blindSpots: trimCards(action.blindSpots),
        session: action.session,
        hydrated: true,
      };
    case 'tutor/close':
      return { ...state, session: null, busy: false, drawerOpen: false };
    default:
      return state;
  }
}

export const tutorStore = createStore<TutorState, TutorAction>('tutor', tutorReducer, initialTutorState);

/** 可恢复的会话：还在练习中途（刷新/切走后回来） */
function pickResumable(sessions: TutorSession[]): TutorSession | null {
  const candidates = sessions.filter((session) =>
    session.phase === 'probing' || session.phase === 'confirming' || session.phase === 'paused',
  );
  if (candidates.length === 0) return null;
  const latest = candidates.sort((left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt))[0];
  // 超过 24 小时不再打扰（docs §2.4）
  if (Date.now() - Date.parse(latest.startedAt) > 24 * 3600 * 1000) return null;
  return { ...latest, phase: 'paused' };
}

let persistenceStarted = false;

/** 挂载时调用一次：读盘 + 1s 防抖落盘（配额异常不阻塞） */
export function initTutorPersistence(): void {
  if (persistenceStarted) return;
  persistenceStarted = true;

  const saved = readJson<TutorPersisted>(TUTOR_STORAGE_KEY);
  if (saved && saved.schemaVersion === 1) {
    tutorStore.dispatch({
      type: 'tutor/hydrate',
      blindSpots: Array.isArray(saved.blindSpots) ? saved.blindSpots : [],
      session: Array.isArray(saved.sessions) ? pickResumable(saved.sessions) : null,
    });
  }

  let lastSession = tutorStore.getState().session;
  let lastCards = tutorStore.getState().blindSpots;
  let timer: number | undefined;

  tutorStore.subscribe(() => {
    const { session, blindSpots } = tutorStore.getState();
    if (session === lastSession && blindSpots === lastCards) return;
    lastSession = session;
    lastCards = blindSpots;

    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      const payload: TutorPersisted = {
        schemaVersion: 1,
        sessions: session ? [session] : [],
        blindSpots,
      };
      writeJson(TUTOR_STORAGE_KEY, payload);
    }, WRITE_DEBOUNCE_MS);
  });
}

/** 立即落盘（导出前 / 收敛后调用，保证刷新不丢卡） */
export function persistTutorNow(): void {
  const { session, blindSpots } = tutorStore.getState();
  const payload: TutorPersisted = {
    schemaVersion: 1,
    sessions: session ? [session] : [],
    blindSpots,
  };
  writeJson(TUTOR_STORAGE_KEY, payload);
}
