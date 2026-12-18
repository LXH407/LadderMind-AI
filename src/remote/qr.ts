/**
 * 配对二维码 / 深链。
 * URL 一律由 location.origin + import.meta.env.BASE_URL 生成，禁止硬编码域名（design §10.3）。
 */
import type { RemoteRole } from '../types';
import { isPairingCode } from './protocol';

/**
 * 生成扫码深链：
 * - `pair` 为 design §10.3 锁定参数；
 * - 同时附带 `code`，兼容验收脚本与旧链接（两者等价，读取时任一命中即可）。
 */
export function buildPairUrl(code: string): string {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin);
  url.searchParams.set('pair', code);
  url.searchParams.set('code', code);
  url.searchParams.set('role', 'client');
  return url.toString();
}

export interface PairUrlParams {
  code: string | null;
  role: RemoteRole | null;
}

/** 从当前 URL 读取配对参数（扫码进入时使用） */
export function readPairParams(): PairUrlParams {
  if (typeof window === 'undefined') return { code: null, role: null };
  const params = new URLSearchParams(window.location.search);
  const rawCode = params.get('pair') ?? params.get('code');
  const rawRole = params.get('role');
  return {
    code: rawCode && isPairingCode(rawCode) ? rawCode : null,
    role: rawRole === 'client' || rawRole === 'host' ? rawRole : null,
  };
}

/** 设备标签，例如「iPhone · Safari」，用于配对卡与审计 */
export function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return '未知设备';
  const ua = navigator.userAgent;
  const isIOS = /iPad|iPhone|iPod/.test(ua);
  const isAndroid = /Android/.test(ua);
  const device = isIOS ? 'iPhone' : isAndroid ? 'Android' : '桌面浏览器';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua) && !/Edg\//.test(ua)
      ? 'Chrome'
      : /Safari\//.test(ua) && !/Chrome\//.test(ua)
        ? 'Safari'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : '浏览器';
  return `${device} · ${browser}`;
}
