import { createStore } from './createStore';
import type { PlcMode } from '../types';
import { LIMITS } from '../constants/limits';
import { DEFAULT_ADDRESS_CONVENTION, type AddressConvention } from '../utils/address';
import { readRaw, writeRaw } from '../utils/storage';

export type LayoutMode = 'desktop' | 'mobile';
export type ThemeMode = 'light' | 'dark';
/** 移动端模式：移动远程端 / 本地工作台 */
export type MobileMode = 'remote' | 'local';
export type MobileTab = 'ladder' | 'sim' | 'copilot' | 'variables' | 'remote';
export type ToastTone = 'info' | 'success' | 'warning' | 'danger';

/** 地址显示约定持久化 key（与项目数据分开，切换不影响工程内容） */
const ADDRESS_CONVENTION_KEY = 'laddermind:address-convention:v1';

function loadAddressConvention(): AddressConvention {
  const raw = readRaw(ADDRESS_CONVENTION_KEY);
  return raw === 'legacy' || raw === 'iec' ? raw : DEFAULT_ADDRESS_CONVENTION;
}

export interface ToastItem {
  id: string;
  tone: ToastTone;
  message: string;
}

export interface UIState {
  layout: LayoutMode;
  theme: ThemeMode;
  mobileMode: MobileMode;
  mobileTab: MobileTab;
  plcMode: PlcMode;
  /** 地址显示约定：默认 IEC（I/Q/M），可切换为老写法 X/Y */
  addressConvention: AddressConvention;
  toasts: ToastItem[];
  templateMenuOpen: boolean;
}

export type UIAction =
  | { type: 'ui/setLayout'; layout: LayoutMode }
  | { type: 'ui/toggleTheme' }
  | { type: 'ui/setMobileMode'; mode: MobileMode }
  | { type: 'ui/setMobileTab'; tab: MobileTab }
  | { type: 'ui/setPlcMode'; plcMode: PlcMode }
  | { type: 'ui/setAddressConvention'; convention: AddressConvention }
  | { type: 'ui/pushToast'; toast: ToastItem }
  | { type: 'ui/dismissToast'; id: string }
  | { type: 'ui/setTemplateMenu'; open: boolean };

/** 两种移动端模式各自优先展示的页面 */
export const MOBILE_MODE_DEFAULT_TAB: Record<MobileMode, MobileTab> = {
  remote: 'remote',
  local: 'ladder',
};

export const initialUIState: UIState = {
  layout: 'desktop',
  theme: 'light',
  mobileMode: 'remote',
  mobileTab: 'remote',
  plcMode: 'mock',
  addressConvention: loadAddressConvention(),
  toasts: [],
  templateMenuOpen: false,
};

/** 切换地址约定并落盘（唯一写入口，避免 reducer 副作用） */
export function persistAddressConvention(convention: AddressConvention): void {
  writeRaw(ADDRESS_CONVENTION_KEY, convention);
}

export function uiReducer(state: UIState, action: UIAction): UIState {
  switch (action.type) {
    case 'ui/setLayout':
      return action.layout === state.layout ? state : { ...state, layout: action.layout };
    case 'ui/toggleTheme':
      return { ...state, theme: state.theme === 'light' ? 'dark' : 'light' };
    case 'ui/setMobileMode':
      return {
        ...state,
        mobileMode: action.mode,
        mobileTab: MOBILE_MODE_DEFAULT_TAB[action.mode],
      };
    case 'ui/setMobileTab':
      return action.tab === state.mobileTab ? state : { ...state, mobileTab: action.tab };
    case 'ui/setPlcMode':
      return { ...state, plcMode: action.plcMode };
    case 'ui/setAddressConvention':
      return action.convention === state.addressConvention
        ? state
        : { ...state, addressConvention: action.convention };
    case 'ui/pushToast': {
      const toasts = [...state.toasts, action.toast].slice(-LIMITS.maxToasts);
      return { ...state, toasts };
    }
    case 'ui/dismissToast':
      return { ...state, toasts: state.toasts.filter((toast) => toast.id !== action.id) };
    case 'ui/setTemplateMenu':
      return { ...state, templateMenuOpen: action.open };
    default:
      return state;
  }
}

export const uiStore = createStore<UIState, UIAction>('ui', uiReducer, initialUIState);
