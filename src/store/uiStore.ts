import { createStore } from './createStore';
import type { PlcMode } from '../types';
import { LIMITS } from '../constants/limits';
import { DEFAULT_ADDRESS_CONVENTION, type AddressConvention } from '../utils/address';
import { readRaw, writeRaw } from '../utils/storage';
import {
  DEFAULT_ENGINE_MODE,
  ENGINE_MODE_STORAGE_KEY,
  isEngineMode,
  setEngineMode,
  type EngineMode,
} from '../engine/engineMode';

export type LayoutMode = 'desktop' | 'mobile';
export type ThemeMode = 'light' | 'dark';
/** 移动端模式：移动远程端 / 本地工作台 */
export type MobileMode = 'remote' | 'local';
export type MobileTab = 'ladder' | 'sim' | 'copilot' | 'variables' | 'remote';
export type ToastTone = 'info' | 'success' | 'warning' | 'danger';

/** 地址显示约定持久化 key（与项目数据分开，切换不影响工程内容） */
const ADDRESS_CONVENTION_KEY = 'laddermind:address-convention:v1';

/** 执行引擎默认走 VM；读取失败或非法值一律回落默认（不让异常配置影响仿真） */
function loadEngineMode(): EngineMode {
  const raw = readRaw(ENGINE_MODE_STORAGE_KEY);
  return isEngineMode(raw) ? raw : DEFAULT_ENGINE_MODE;
}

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
  /** 执行引擎：默认 vm，可切回旧解释引擎（实验开关，设置页折叠区） */
  engineMode: EngineMode;
  /** 故障盲盒是否在进行中（由 blindBoxStore 同步过来，避免变量表反向依赖盲盒模块） */
  blindBoxActive: boolean;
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
  | { type: 'ui/setEngineMode'; mode: EngineMode }
  | { type: 'ui/setBlindBoxActive'; active: boolean }
  | { type: 'ui/pushToast'; toast: ToastItem }
  | { type: 'ui/dismissToast'; id: string }
  | { type: 'ui/setTemplateMenu'; open: boolean };

/** 两种移动端模式各自优先展示的页面 */
export const MOBILE_MODE_DEFAULT_TAB: Record<MobileMode, MobileTab> = {
  remote: 'remote',
  local: 'ladder',
};

const initialEngineMode = loadEngineMode();
// 模块加载即把持久化选择写入引擎（引擎不读 localStorage，依赖方向保持 store → engine）
setEngineMode(initialEngineMode);

export const initialUIState: UIState = {
  layout: 'desktop',
  theme: 'light',
  mobileMode: 'remote',
  mobileTab: 'remote',
  plcMode: 'mock',
  addressConvention: loadAddressConvention(),
  engineMode: initialEngineMode,
  blindBoxActive: false,
  toasts: [],
  templateMenuOpen: false,
};

/** 切换地址约定并落盘（唯一写入口，避免 reducer 副作用） */
export function persistAddressConvention(convention: AddressConvention): void {
  writeRaw(ADDRESS_CONVENTION_KEY, convention);
}

/** 切换执行引擎：落盘 + 写入运行时（reducer 不做副作用） */
export function persistEngineMode(mode: EngineMode): void {
  writeRaw(ENGINE_MODE_STORAGE_KEY, mode);
  setEngineMode(mode);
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
    case 'ui/setEngineMode':
      return action.mode === state.engineMode ? state : { ...state, engineMode: action.mode };
    case 'ui/setBlindBoxActive':
      return action.active === state.blindBoxActive ? state : { ...state, blindBoxActive: action.active };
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
