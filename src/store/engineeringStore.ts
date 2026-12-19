/**
 * 工程视图的 UI 状态（只读面板：指令表 / 交叉引用 / 内存映射 / 版本比较）。
 *
 * 只保存「打开哪个页签」与「要在变量表定位哪个地址」，
 * 不保存任何编译产物：产物每次打开时从编译器读取，避免副本与编译器不一致。
 */
import { createId } from '../utils/id';
import { createStore } from './createStore';

export type EngineeringTab = 'listing' | 'xref' | 'memory' | 'versions';

export const ENGINEERING_TABS: Array<{ id: EngineeringTab; label: string }> = [
  { id: 'listing', label: '指令表' },
  { id: 'xref', label: '交叉引用' },
  { id: 'memory', label: '内存映射' },
  { id: 'versions', label: '版本比较' },
];

/** 变量表定位请求：address 是规范地址（X0 / Q0.0 / T0），nonce 保证重复点击也能再次触发 */
export interface VariableFocus {
  address: string;
  nonce: string;
}

export interface EngineeringState {
  open: boolean;
  tab: EngineeringTab;
  variableFocus: VariableFocus | null;
}

export type EngineeringAction =
  | { type: 'engineering/open' }
  | { type: 'engineering/close' }
  | { type: 'engineering/setTab'; tab: EngineeringTab }
  | { type: 'engineering/focusVariable'; address: string }
  | { type: 'engineering/clearVariableFocus' };

export const initialEngineeringState: EngineeringState = {
  open: false,
  tab: 'listing',
  variableFocus: null,
};

export function engineeringReducer(state: EngineeringState, action: EngineeringAction): EngineeringState {
  switch (action.type) {
    case 'engineering/open':
      return state.open ? state : { ...state, open: true };
    case 'engineering/close':
      return state.open ? { ...state, open: false } : state;
    case 'engineering/setTab':
      return action.tab === state.tab ? state : { ...state, tab: action.tab };
    case 'engineering/focusVariable':
      return { ...state, variableFocus: { address: action.address, nonce: createId('focus') } };
    case 'engineering/clearVariableFocus':
      return state.variableFocus ? { ...state, variableFocus: null } : state;
    default:
      return state;
  }
}

export const engineeringStore = createStore<EngineeringState, EngineeringAction>(
  'engineering',
  engineeringReducer,
  initialEngineeringState,
);

export function openEngineering(tab?: EngineeringTab): void {
  if (tab) engineeringStore.dispatch({ type: 'engineering/setTab', tab });
  engineeringStore.dispatch({ type: 'engineering/open' });
}

export function closeEngineering(): void {
  engineeringStore.dispatch({ type: 'engineering/close' });
}

export function setEngineeringTab(tab: EngineeringTab): void {
  engineeringStore.dispatch({ type: 'engineering/setTab', tab });
}
