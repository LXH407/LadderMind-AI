import { createStore } from './createStore';
import type { PlcMode } from '../types';
import { LIMITS } from '../constants/limits';

export type LayoutMode = 'desktop' | 'mobile';
export type ThemeMode = 'light' | 'dark';
/** 移动端模式：移动远程端 / 本地工作台 */
export type MobileMode = 'remote' | 'local';
export type MobileTab = 'ladder' | 'sim' | 'copilot' | 'variables' | 'remote';
export type ToastTone = 'info' | 'success' | 'warning' | 'danger';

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
  toasts: ToastItem[];
  templateMenuOpen: boolean;
}

export type UIAction =
  | { type: 'ui/setLayout'; layout: LayoutMode }
  | { type: 'ui/toggleTheme' }
  | { type: 'ui/setMobileMode'; mode: MobileMode }
  | { type: 'ui/setMobileTab'; tab: MobileTab }
  | { type: 'ui/setPlcMode'; plcMode: PlcMode }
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
  toasts: [],
  templateMenuOpen: false,
};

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
