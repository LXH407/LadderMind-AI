/**
 * 传输通道实现：MQTT over WebSocket / BroadcastChannel / 本地演示回环。
 * 上层（hostSession / clientSession）只依赖 Transport 接口，消息体完全一致（design §10.2）。
 */
import type { MqttClient } from 'mqtt';
import type { RemoteEnvelope, RemoteRole, RemoteTransportKind, TopicSuffix } from '../types';
import { PROTOCOL_VERSION, TOPIC_SUFFIXES, parseEnvelope, topicOf, topicRoot } from './protocol';

export type TransportStatus = 'idle' | 'connecting' | 'ready' | 'closed' | 'error';

export interface TransportConnectOptions {
  code: string;
  role: RemoteRole;
  sessionId: string;
  brokerUrl?: string;
}

/** 统一传输接口（design §10.2） */
export interface Transport {
  readonly kind: RemoteTransportKind;
  connect(options: TransportConnectOptions): Promise<void>;
  disconnect(): void;
  publish(envelope: RemoteEnvelope<unknown>): void;
  subscribe(suffix: TopicSuffix, handler: (envelope: RemoteEnvelope<unknown>) => void): () => void;
  getStatus(): TransportStatus;
}

/** QoS：cmd/ack/pair 用 1，其余 0（design §10.3） */
function qosFor(suffix: TopicSuffix): 0 | 1 {
  return suffix === 'cmd' || suffix === 'ack' || suffix === 'pair' ? 1 : 0;
}

/** MQTT 握手超时（design §10.2：6s） */
const MQTT_CONNECT_TIMEOUT_MS = 6000;

export class MqttTransport implements Transport {
  readonly kind = 'mqtt' as const;

  private client: MqttClient | null = null;
  private code = '';
  private status: TransportStatus = 'idle';
  private handlers = new Map<TopicSuffix, Set<(envelope: RemoteEnvelope<unknown>) => void>>();
  private connectResolve: (() => void) | null = null;
  private connectReject: ((error: Error) => void) | null = null;
  private timer: number | undefined;
  private subscribed = false;

  getStatus(): TransportStatus {
    return this.status;
  }

  connect(options: TransportConnectOptions): Promise<void> {
    const brokerUrl = options.brokerUrl;
    if (!brokerUrl) return Promise.reject(new Error('未配置中继地址'));
    this.code = options.code;
    this.status = 'connecting';

    return new Promise<void>((resolve, reject) => {
      this.connectResolve = resolve;
      this.connectReject = reject;

      this.timer = window.setTimeout(() => {
        this.fail(new Error('WebSocket 握手超时'));
      }, MQTT_CONNECT_TIMEOUT_MS);

      // 动态 import：mqtt.js 只在真正尝试 MQTT 时加载，避免主包体积超预算
      void (async () => {
        try {
          const mod = await import('mqtt');
          const lib = (mod.default ?? mod) as { connect: typeof import('mqtt').connect };
          if (this.status !== 'connecting') return;
          const client = lib.connect(brokerUrl, {
            clean: true,
            connectTimeout: MQTT_CONNECT_TIMEOUT_MS,
            reconnectPeriod: 0,
            protocolVersion: 4,
            clientId: `lm-${options.role}-${options.sessionId.slice(-8)}`,
            keepalive: 30,
          });
          this.client = client;
          if (this.status !== 'connecting') {
            client.end(true);
            return;
          }

          client.on('connect', () => {
            if (this.status !== 'connecting') return;
            this.status = 'ready';
            window.clearTimeout(this.timer);
            this.subscribeAll();
            this.connectResolve?.();
            this.connectResolve = null;
            this.connectReject = null;
          });

          client.on('message', (topic: string, payload: Uint8Array) => {
            const suffix = topic.split('/').pop() as TopicSuffix | undefined;
            if (!suffix || !TOPIC_SUFFIXES.includes(suffix)) return;
            const envelope = parseEnvelope(new TextDecoder().decode(payload));
            if (!envelope || envelope.code !== this.code) return;
            this.handlers.get(suffix)?.forEach((handler) => handler(envelope));
          });

          client.on('error', (error: Error) => {
            this.fail(error instanceof Error ? error : new Error(String(error)));
          });

          client.on('close', () => {
            if (this.status === 'ready') {
              this.status = 'closed';
            } else if (this.status === 'connecting') {
              this.fail(new Error('连接被关闭'));
            }
          });
        } catch (error) {
          this.fail(error instanceof Error ? error : new Error(String(error)));
        }
      })();
    });
  }

  private subscribeAll(): void {
    if (!this.client || this.subscribed) return;
    this.subscribed = true;
    // 一次性订阅统一根下的全部后缀，按 topic 尾段分发
    this.client.subscribe(`${topicRoot(this.code)}/+`, { qos: 0 }, () => undefined);
  }

  private fail(error: Error): void {
    if (this.status === 'error') return;
    this.status = 'error';
    window.clearTimeout(this.timer);
    this.connectReject?.(error);
    this.connectResolve = null;
    this.connectReject = null;
    try {
      this.client?.end(true);
    } catch {
      /* 忽略：关闭失败不影响降级 */
    }
    this.client = null;
  }

  disconnect(): void {
    this.status = 'closed';
    this.handlers.clear();
    try {
      this.client?.end(true);
    } catch {
      /* 忽略 */
    }
    this.client = null;
  }

  publish(envelope: RemoteEnvelope<unknown>): void {
    if (!this.client || this.status !== 'ready') return;
    try {
      this.client.publish(topicOf(this.code, envelope.type), JSON.stringify(envelope), {
        qos: qosFor(envelope.type),
        retain: false,
      });
    } catch {
      /* 忽略：发布失败由上层心跳超时兜底 */
    }
  }

  subscribe(suffix: TopicSuffix, handler: (envelope: RemoteEnvelope<unknown>) => void): () => void {
    let set = this.handlers.get(suffix);
    if (!set) {
      set = new Set();
      this.handlers.set(suffix, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }
}

/** BroadcastChannel 消息包装：{ code, suffix, envelope }（design §10.2） */
interface BroadcastMessage {
  v: number;
  code: string;
  suffix: TopicSuffix;
  envelope: RemoteEnvelope<unknown>;
}

const BROADCAST_CHANNEL_NAME = 'laddermind-bus';

export class BroadcastTransport implements Transport {
  readonly kind = 'broadcast' as const;

  private channel: BroadcastChannel | null = null;
  private code = '';
  private status: TransportStatus = 'idle';
  private handlers = new Map<TopicSuffix, Set<(envelope: RemoteEnvelope<unknown>) => void>>();

  getStatus(): TransportStatus {
    return this.status;
  }

  connect(options: TransportConnectOptions): Promise<void> {
    if (typeof BroadcastChannel === 'undefined') {
      this.status = 'error';
      return Promise.reject(new Error('当前浏览器不支持 BroadcastChannel'));
    }
    this.code = options.code;
    try {
      const channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent<BroadcastMessage>) => {
        const data = event.data;
        if (!data || data.v !== PROTOCOL_VERSION) return;
        if (data.code !== this.code) return;
        if (!data.envelope || data.envelope.code !== this.code) return;
        this.handlers.get(data.suffix)?.forEach((handler) => handler(data.envelope));
      };
      this.channel = channel;
      this.status = 'ready';
      return Promise.resolve();
    } catch (error) {
      this.status = 'error';
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  disconnect(): void {
    this.status = 'closed';
    this.handlers.clear();
    try {
      this.channel?.close();
    } catch {
      /* 忽略 */
    }
    this.channel = null;
  }

  publish(envelope: RemoteEnvelope<unknown>): void {
    if (!this.channel || this.status !== 'ready') return;
    const message: BroadcastMessage = {
      v: PROTOCOL_VERSION,
      code: this.code,
      suffix: envelope.type,
      envelope,
    };
    try {
      this.channel.postMessage(message);
    } catch {
      /* 忽略：本地通道失败等同降级 */
    }
  }

  subscribe(suffix: TopicSuffix, handler: (envelope: RemoteEnvelope<unknown>) => void): () => void {
    let set = this.handlers.get(suffix);
    if (!set) {
      set = new Set();
      this.handlers.set(suffix, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }
}

/** 本地演示回环：没有对端，发布丢弃、订阅永不触发（design §10.2 第 4 级） */
export class LocalDemoTransport implements Transport {
  readonly kind = 'local-demo' as const;

  getStatus(): TransportStatus {
    return 'ready';
  }

  connect(): Promise<void> {
    return Promise.resolve();
  }

  disconnect(): void {
    /* 无资源可释放 */
  }

  publish(): void {
    /* 本地演示：指令只作用于本机 */
  }

  subscribe(): () => void {
    return () => undefined;
  }
}

export function createTransport(kind: RemoteTransportKind): Transport {
  if (kind === 'mqtt') return new MqttTransport();
  if (kind === 'broadcast') return new BroadcastTransport();
  return new LocalDemoTransport();
}
