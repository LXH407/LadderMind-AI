/** 与 src/styles/tokens.css 一一对应，供 SVG / Canvas / 内联样式使用 */
export const COLORS = {
  bg: '#FFFFFF',
  surface: '#F8FAFC',
  border: '#E5E7EB',
  text: '#0F172A',
  textMuted: '#64748B',
  primary: '#2563EB',
  success: '#16A34A',
  warning: '#F59E0B',
  danger: '#DC2626',
} as const;

export type ColorToken = keyof typeof COLORS;
