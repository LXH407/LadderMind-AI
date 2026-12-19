import { useCallback, useMemo } from 'react';
import { useStoreSelector } from '../store/hooks';
import { uiStore } from '../store/uiStore';
import {
  DEFAULT_ADDRESS_CONVENTION,
  formatAddress,
  formatAreaLetter,
  localizeAddressText,
  type AddressConvention,
} from '../utils/address';
import type { VariableArea } from '../types';

/** 当前地址显示约定（I/Q/M 或 X/Y/M） */
export function useAddressConvention(): AddressConvention {
  return useStoreSelector(uiStore, (state) => state.addressConvention ?? DEFAULT_ADDRESS_CONVENTION);
}

/** 规范地址 → 当前约定显示地址 */
export function useFormatAddress(): (address: string) => string {
  const convention = useAddressConvention();
  return useCallback((address: string) => formatAddress(address, convention), [convention]);
}

/** 区字母（X→I / Y→Q） */
export function useAreaLetter(): (area: VariableArea) => string {
  const convention = useAddressConvention();
  return useCallback((area: VariableArea) => formatAreaLetter(area, convention), [convention]);
}

/** 文本中的地址按当前约定本地化（诊断卡 / 日志 / AI 回复用） */
export function useLocalizeAddressText(): (text: string) => string {
  const convention = useAddressConvention();
  return useCallback((text: string) => localizeAddressText(text, convention), [convention]);
}

/** 输入框提示文案 */
export function useAddressPlaceholder(): string {
  const convention = useAddressConvention();
  return useMemo(
    () => (convention === 'iec' ? 'I0.0 / Q0.0 / M0.0 / T0' : 'X0 / Y12 / M3 / T0'),
    [convention],
  );
}
