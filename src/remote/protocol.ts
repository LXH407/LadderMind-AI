/**
 * 远程连接协议基础：topic、配对码、信封、序号。
 * 契约：docs/design.md §10.3（配对码） / §10.4（topic） / §10.5.1（信封）。
 */
import type { RemoteEnvelope, RemoteRole, TopicSuffix } from '../types';

/** 协议版本 */
export const PROTOCOL_VERSION = 1;

/** topic 前缀（阶段 1 已导出，保持兼容） */
export const TOPIC_PREFIX = `laddermind/v${PROTOCOL_VERSION}`;

/** 配对码有效期：30 分钟 */
export const PAIRING_CODE_TTL_MS = 30 * 60 * 1000;

/** 配对码长度 */
export const PAIRING_CODE_LENGTH = 6;

/** 统一根：laddermind/v1/{code} */
export function topicRoot(code: string): string {
  return `${TOPIC_PREFIX}/${code}`;
}

/** laddermind/v1/{code}/{suffix} */
export function topicOf(code: string, suffix: TopicSuffix): string {
  return `${topicRoot(code)}/${suffix}`;
}

/** 阶段 1 的旧签名：buildTopic(code, channel) */
export function buildTopic(pairingCode: string, channel: string): string {
  return `${TOPIC_PREFIX}/${pairingCode}/${channel}`;
}

/** 全部 topic 后缀（订阅 / 发布按此顺序） */
export const TOPIC_SUFFIXES: TopicSuffix[] = [
  'pair',
  'project',
  'vars',
  'run',
  'scan',
  'ai',
  'cmd',
  'ack',
  'log',
];

function randomDigit(): number {
  const cryptoRef = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoRef && typeof cryptoRef.getRandomValues === 'function') {
    const buffer = new Uint32Array(1);
    cryptoRef.getRandomValues(buffer);
    return buffer[0] % 10;
  }
  return Math.floor(Math.random() * 10);
}

/**
 * 生成 6 位数字配对码：避开 000000 与 6 位全同（易错码）。
 * 使用 crypto.getRandomValues，不满足条件时重试。
 */
export function generatePairingCode(): string {
  for (let attempt = 0; attempt < 24; attempt += 1) {
    let code = '';
    for (let index = 0; index < PAIRING_CODE_LENGTH; index += 1) {
      code += String(randomDigit());
    }
    if (code === '000000') continue;
    if (/^(\d)\1{5}$/.test(code)) continue;
    if (/^012345$|^123456$|^654321$|^987654$/.test(code)) continue;
    return code;
  }
  return String(Math.floor(100000 + Math.random() * 900000));
}

/** 配对码格式校验 */
export function isPairingCode(value: string): boolean {
  return /^\d{6}$/.test(value);
}

/** 配对码是否过期 */
export function isCodeExpired(codeExpiresAt: string | null, now = Date.now()): boolean {
  if (!codeExpiresAt) return false;
  const at = new Date(codeExpiresAt).getTime();
  if (Number.isNaN(at)) return false;
  return at <= now;
}

/** 构造协议信封 */
export function createEnvelope<T>(
  code: string,
  type: TopicSuffix,
  from: RemoteRole,
  seq: number,
  payload: T,
): RemoteEnvelope<T> {
  return {
    v: PROTOCOL_VERSION,
    code,
    type,
    from,
    seq,
    ts: new Date().toISOString(),
    payload,
  };
}

/** 宽松解析收到的 JSON，失败返回 null（不向上抛异常） */
export function parseEnvelope(raw: string): RemoteEnvelope<unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const envelope = parsed as RemoteEnvelope<unknown>;
    if (envelope.v !== PROTOCOL_VERSION) return null;
    if (!envelope.type || !envelope.code) return null;
    return envelope;
  } catch {
    return null;
  }
}

/** 每 (type, from) 独立的序号发生器 */
export function createSeqCounter(): (type: TopicSuffix) => number {
  const counters = new Map<TopicSuffix, number>();
  return (type: TopicSuffix) => {
    const next = (counters.get(type) ?? 0) + 1;
    counters.set(type, next);
    return next;
  };
}
