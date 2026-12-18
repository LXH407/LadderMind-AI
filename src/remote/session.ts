/**
 * 远程会话引擎：电脑端（host）与手机端（client）共用。
 *
 * 职责：
 * - 通道建立与降级（mqtt → broadcast → local-demo）；
 * - host：发布项目摘要 / 变量 / 运行状态 / 扫描计数 / AI 诊断 / 连接日志，执行并回执指令；
 * - client：接收快照、发送指令、跟踪「已送达 / 已执行」、申请控制权；
 * - 急停：最高优先级、抢占其他指令、两端锁存并各自写审计。
 *
 * 设计依据：docs/design.md §10.2 ~ §10.10。
 */
import type {
  ChatMessage,
  DiagnosisCard,
  PairPayload,
  RemoteAck,
  RemoteAiPayload,
  RemoteCommandPayloadMap,
  RemoteEnvelope,
  RemoteLogPayload,
  RemotePermission,
  RemotePeerInfo,
  RemoteProjectSummary,
  RemoteRole,
  RemoteRunPayload,
  RemoteScanPayload,
  RemoteTransportKind,
  RemoteVarsPayload,
  RemoteWireCommand,
  RemoteWireCommandType,
  TopicSuffix,
} from '../types';
import { aiStore } from '../store/aiStore';
import {
  appendLog,
  logStore,
  mergeLogs,
  recordEmergencyStop,
  releaseEmergencyStop as releaseEstopLog,
} from '../store/logStore';
import { projectStore } from '../store/projectStore';
import { remoteStore } from '../store/remoteStore';
import { simStore } from '../store/simStore';
import { toast } from '../store/actions';
import { createId } from '../utils/id';
import { nowIso } from '../utils/time';
import {
  COMMAND_LABELS,
  COMMAND_PRIORITY,
  buildProjectSummary,
  buildRunPayload,
  buildScanPayload,
  buildVars,
  executeCommand,
  isRealPlcConnected,
  isRealPlcMode,
} from './controlBridge';
import {
  PAIRING_CODE_TTL_MS,
  PROTOCOL_VERSION,
  createEnvelope,
  createSeqCounter,
  generatePairingCode,
  isCodeExpired,
} from './protocol';
import { detectDeviceLabel, readPairParams } from './qr';
import { loadRemoteSettings, saveLastSession, saveRemoteSettings } from './settings';
import { createTransport, type Transport } from './transport';
import type { BrokerPresetId, RemoteBrokerConfig } from '../types';

const DEVICE_LABEL = detectDeviceLabel();

/** 手机端指令发送结果 */
export type SendResult = 'sent' | 'permission-required' | 'demo-local' | 'failed' | 'unavailable';

interface PendingCommand {
  command: RemoteWireCommand;
  sentAt: number;
  retries: number;
  timer: number;
}

export class RemoteEngine {
  readonly sessionId = createId('session');

  private role: RemoteRole;
  private code: string | null = null;
  private brokerUrl: string;
  private nextSeq = createSeqCounter();
  private transports: Transport[] = [];
  private active: Transport | null = null;
  private timers: number[] = [];
  private cleanups: Array<() => void> = [];
  private pending = new Map<string, PendingCommand>();
  private ackCache = new Map<string, RemoteAck>();
  private pendingCommand: { command: RemoteWireCommand; deviceLabel: string } | null = null;
  private varsDirty = true;
  private runDirty = true;
  private projectDirty = true;
  private lastProjectSentAt = 0;
  private lastAiMessageId: string | null = null;
  private lastAiAt = 0;
  private lastPingAt = 0;
  private peerLastSeen = 0;
  private bound = false;
  private stopped = false;
  private hostSessionId = '';
  private clientTimersStarted = false;
  private sendingLogIds = new Set<string>();
  private lastLogSyncAt = 0;

  constructor(role: RemoteRole) {
    this.role = role;
    const settings = loadRemoteSettings();
    this.brokerUrl = settings.url;
  }

  getRole(): RemoteRole {
    return this.role;
  }

  // ---------------------------------------------------------------- 生命周期

  start(): void {
    this.stopped = false;
    remoteStore.dispatch({
      type: 'remote/patchSession',
      patch: {
        id: this.sessionId,
        role: this.role,
        brokerUrl: this.brokerUrl,
        connection: 'disconnected',
        transportId: 'local-demo',
        permission: 'readonly',
        controlGranted: false,
        peer: null,
        hostSessionId: this.role === 'host' ? this.sessionId : null,
        reconnectAttempts: 0,
        degradedReason: undefined,
        lastError: undefined,
        connectedAt: undefined,
        statusDetail: this.role === 'host' ? '准备生成配对码' : '输入配对码或扫码连接',
      },
    });
    this.observeLocalState();
    this.addWindowListeners();

    if (this.role === 'host') {
      this.startHost();
    } else {
      const params = readPairParams();
      if (params.code) {
        void this.join(params.code);
      } else {
        this.startClientTransports(undefined);
      }
    }
  }

  stop(): void {
    this.stopped = true;
    this.timers.forEach((timer) => window.clearInterval(timer));
    this.timers = [];
    this.cleanups.forEach((cleanup) => cleanup());
    this.cleanups = [];
    this.pending.forEach((item) => window.clearTimeout(item.timer));
    this.pending.clear();
    this.transports.forEach((transport) => transport.disconnect());
    this.transports = [];
    this.active = null;
    this.bound = false;
    remoteStore.dispatch({
      type: 'remote/patchSession',
      patch: { connection: 'disconnected', statusDetail: '远程会话已停止', peer: null },
    });
  }

  // ---------------------------------------------------------------- 电脑端 host

  private startHost(): void {
    // StrictMode / HMR 重挂载时复用仍在有效期内的配对码，避免重复生成
    const existing = remoteStore.getState().session;
    const reusable = existing.pairingCode && !isCodeExpired(existing.codeExpiresAt);
    this.code = reusable ? existing.pairingCode : generatePairingCode();
    const expiresAt = reusable
      ? (existing.codeExpiresAt ?? new Date(Date.now() + PAIRING_CODE_TTL_MS).toISOString())
      : new Date(Date.now() + PAIRING_CODE_TTL_MS).toISOString();
    remoteStore.dispatch({
      type: 'remote/patchSession',
      patch: {
        pairingCode: this.code,
        codeExpiresAt: expiresAt,
        permission: 'readonly',
        controlGranted: false,
        statusDetail: '等待手机扫码',
      },
    });
    if (!reusable) {
      appendLog('system', 'PAIRING_CODE', `生成配对码 ${this.code}（30 分钟有效）`);
    }
    saveLastSession({ code: this.code, permission: 'readonly', controlGranted: false });
    void this.openHostTransports();

    this.addInterval(() => this.tickVars(), 200);
    this.addInterval(() => this.tickRun(), 500);
    this.addInterval(() => this.tickRunHeartbeat(), 2000);
    this.addInterval(() => this.tickScan(), 1000);
    this.addInterval(() => this.tickProject(), 1000);
    this.addInterval(() => this.tickLogSync(), 2000);
    this.addInterval(() => this.tickHeartbeat(), 5000);
    this.addInterval(() => this.tickCodeExpiry(), 30000);
  }

  /** 打开 host 的通道：BroadcastChannel 常开（本地降级），MQTT 在线时尝试 */
  private async openHostTransports(): Promise<void> {
    if (!this.code) return;
    const code = this.code;

    const broadcast = createTransport('broadcast');
    if (await this.connectTransport(broadcast, code)) {
      this.transports.push(broadcast);
      this.attachHandlers(broadcast);
    }

    if (typeof navigator !== 'undefined' && navigator.onLine) {
      const mqttTransport = createTransport('mqtt');
      const ready = await this.connectTransport(mqttTransport, code).catch(() => false);
      if (ready && !this.stopped) {
        this.transports.push(mqttTransport);
        this.attachHandlers(mqttTransport);
        if (!remoteStore.getState().session.peer) {
          remoteStore.dispatch({
            type: 'remote/patchSession',
            patch: { statusDetail: '中继已就绪，等待手机扫码', transportId: 'mqtt' },
          });
        }
      } else {
        appendLog('system', 'DEMO_FALLBACK', 'MQTT 连接失败，已降级为本地通道（演示模式）');
      }
    }
  }

  private async connectTransport(transport: Transport, code: string): Promise<boolean> {
    try {
      await transport.connect({ code, role: this.role, sessionId: this.sessionId, brokerUrl: this.brokerUrl });
      if (this.stopped) {
        transport.disconnect();
        return false;
      }
      return true;
    } catch (error) {
      if (this.stopped) return false;
      const detail = error instanceof Error ? error.message : String(error);
      appendLog('system', 'TRANSPORT_ERROR', `${transport.kind} 连接失败：${detail}`, { result: 'failed' });
      return false;
    }
  }

  // ---------------------------------------------------------------- 手机端 client

  private startClientTransports(code: string | undefined): void {
    const connect = async () => {
      if (this.stopped) return;
      const broadcast = createTransport('broadcast');
      if (await this.connectTransport(broadcast, code ?? '000000')) {
        this.transports.push(broadcast);
        this.attachHandlers(broadcast);
      }
      if (code && typeof navigator !== 'undefined' && navigator.onLine) {
        const mqttTransport = createTransport('mqtt');
        const ready = await this.connectTransport(mqttTransport, code).catch(() => false);
        if (ready && !this.stopped) {
          this.transports.push(mqttTransport);
          this.attachHandlers(mqttTransport);
          this.sendPairVia(mqttTransport, 'join');
        }
      }
      if (code) this.sendPairVia(broadcast, 'join');
    };
    void connect();

    if (!this.clientTimersStarted) {
      this.clientTimersStarted = true;
      this.addInterval(() => {
        if (this.bound || !this.code || this.stopped) return;
        // 未绑定：持续在本地通道广播 join，等电脑端出现（design §10.2 第 3 级）
        const broadcast = this.transports.find((transport) => transport.kind === 'broadcast');
        if (broadcast) this.sendPairVia(broadcast, 'join');
      }, 3000);
      this.addInterval(() => this.tickClientHeartbeat(), 5000);
      this.addInterval(() => this.tickClientTimeout(), 3000);
    }
  }

  /** 手机端连接：设置配对码 → 双通道并行尝试，6s 内未绑定则降级本地演示 */
  async join(codeInput: string): Promise<void> {
    const code = codeInput.trim();
    if (!/^\d{6}$/.test(code) || this.role !== 'client') return;
    this.code = code;
    remoteStore.dispatch({
      type: 'remote/patchSession',
      patch: { pairingCode: code, connection: 'connecting', statusDetail: '正在连接电脑端…' },
    });
    appendLog('system', 'REMOTE_CONNECTING', `尝试连接配对码 ${code}`);

    if (this.transports.length === 0) {
      this.startClientTransports(code);
    } else {
      // 已存在通道：BroadcastChannel 的 code 在 connect 时固定，重建以换码
      this.transports.forEach((transport) => transport.disconnect());
      this.transports = [];
      this.active = null;
      this.startClientTransports(code);
    }

    window.setTimeout(() => {
      if (this.bound || this.stopped) return;
      this.degradeToLocalDemo('未找到电脑端，已进入本地演示模式');
    }, 6000);
  }

  private degradeToLocalDemo(reason: string): void {
    const session = remoteStore.getState().session;
    if (this.role !== 'client') return;
    remoteStore.dispatch({
      type: 'remote/patchSession',
      patch: {
        connection: 'demo',
        transportId: 'local-demo',
        statusDetail: reason,
        degradedReason: reason,
        peer: null,
      },
    });
    if (session.transportId !== 'local-demo') {
      appendLog('system', 'DEMO_FALLBACK', reason, { result: 'failed' });
      toast('info', '演示模式（本地）：指令只影响本机演示');
    }
  }

  // ---------------------------------------------------------------- 消息通道

  private attachHandlers(transport: Transport): void {
    const guard = (handler: (envelope: RemoteEnvelope<unknown>) => void) => (envelope: RemoteEnvelope<unknown>) => {
      if (this.stopped) return;
      if (this.active && this.active !== transport) return;
      handler(envelope);
    };

    // pair 不做活动通道过滤：握手 / 心跳 / 权限需要在任意可用通道上处理
    transport.subscribe('pair', (envelope) => {
      if (this.stopped) return;
      this.handlePair(envelope.payload as PairPayload, transport);
    });
    transport.subscribe(
      'cmd',
      guard((envelope) => this.handleCommand(envelope.payload as RemoteWireCommand, transport)),
    );
    transport.subscribe(
      'ack',
      guard((envelope) => this.handleAck(envelope.payload as RemoteAck)),
    );
    transport.subscribe(
      'project',
      guard((envelope) => {
        this.peerLastSeen = Date.now();
        if (this.role !== 'client') return;
        remoteStore.dispatch({
          type: 'remote/setProjectSummary',
          summary: envelope.payload as RemoteProjectSummary,
        });
      }),
    );
    transport.subscribe('vars', (envelope) => {
      if (this.stopped || this.role !== 'client') return;
      if (this.active && this.active !== transport) return;
      this.peerLastSeen = Date.now();
      const payload = envelope.payload as RemoteVarsPayload;
      remoteStore.dispatch({ type: 'remote/setVars', vars: payload.variables, at: payload.ts, full: payload.full });
    });
    transport.subscribe('run', (envelope) => {
      if (this.stopped || this.role !== 'client') return;
      if (this.active && this.active !== transport) return;
      this.peerLastSeen = Date.now();
      this.handleRun(envelope.payload as RemoteRunPayload);
    });
    transport.subscribe('scan', (envelope) => {
      if (this.stopped || this.role !== 'client') return;
      if (this.active && this.active !== transport) return;
      this.peerLastSeen = Date.now();
      remoteStore.dispatch({ type: 'remote/setScan', scan: envelope.payload as RemoteScanPayload });
    });
    transport.subscribe('ai', (envelope) => {
      if (this.stopped || this.role !== 'client') return;
      if (this.active && this.active !== transport) return;
      remoteStore.dispatch({ type: 'remote/pushAi', payload: envelope.payload as RemoteAiPayload });
    });
    transport.subscribe('log', (envelope) => {
      if (this.stopped || this.role !== 'client') return;
      if (this.active && this.active !== transport) return;
      const payload = envelope.payload as RemoteLogPayload;
      if (payload?.entries) mergeLogs(payload.entries);
    });
  }

  private send<T>(suffix: TopicSuffix, payload: T): void {
    if (!this.active || !this.code) return;
    this.publishVia(this.active, suffix, payload);
  }

  private publishVia<T>(transport: Transport, suffix: TopicSuffix, payload: T): void {
    if (!this.code) return;
    const envelope = createEnvelope(this.code, suffix, this.role, this.nextSeq(suffix), payload);
    transport.publish(envelope as RemoteEnvelope<unknown>);
  }

  private activate(transport: Transport): void {
    if (this.active === transport) return;
    this.active = transport;
    // 关闭其他通道，避免重复消息；本地通道优先级最高（同浏览器更可靠）
    this.transports.forEach((item) => {
      if (item !== transport) item.disconnect();
    });
  }

  /** 首选通道：已激活通道 > 到达通道（本地通道先到即用，保证同浏览器演示的可靠性） */
  private preferredChannel(arriving: Transport): Transport {
    return this.active ?? arriving;
  }

  // ---------------------------------------------------------------- pair

  private sendPair(action: PairPayload['action'], extra: Partial<PairPayload> = {}): void {
    const session = remoteStore.getState().session;
    const payload: PairPayload = {
      action,
      sessionId: this.sessionId,
      deviceLabel: DEVICE_LABEL,
      role: this.role,
      permission: session.permission,
      protocolVersion: PROTOCOL_VERSION,
      controlGranted: session.controlGranted,
      ...extra,
    };
    this.send('pair', payload);
  }

  private sendPairVia(transport: Transport, action: PairPayload['action'], extra: Partial<PairPayload> = {}): void {
    const session = remoteStore.getState().session;
    const payload: PairPayload = {
      action,
      sessionId: this.sessionId,
      deviceLabel: DEVICE_LABEL,
      role: this.role,
      permission: session.permission,
      protocolVersion: PROTOCOL_VERSION,
      controlGranted: session.controlGranted,
      ...extra,
    };
    this.publishVia(transport, 'pair', payload);
  }

  private handlePair(payload: PairPayload, transport: Transport): void {
    if (!payload || payload.protocolVersion !== PROTOCOL_VERSION) {
      return;
    }
    if (this.role === 'host') {
      this.handlePairAsHost(payload, transport);
    } else {
      this.handlePairAsClient(payload, transport);
    }
  }

  private handlePairAsHost(payload: PairPayload, transport: Transport): void {
    switch (payload.action) {
      case 'announce': {
        // 配对码冲突：同一 topic 上出现另一个 host（design §10.3）
        if (payload.role === 'host' && payload.sessionId !== this.sessionId) {
          this.rotateCode('配对码冲突，已自动更换');
        }
        break;
      }
      case 'join': {
        const channel = this.preferredChannel(transport);
        if (channel !== transport) {
          // 已有活动会话：只在活动通道回应，不重复绑定第二个对端
          this.publishVia(channel, 'pair', {
            action: 'pong',
            sessionId: this.sessionId,
            hostSessionId: this.sessionId,
            targetSessionId: payload.sessionId,
            deviceLabel: DEVICE_LABEL,
            role: 'host',
            permission: remoteStore.getState().session.permission,
            controlGranted: remoteStore.getState().session.controlGranted,
            protocolVersion: PROTOCOL_VERSION,
          } satisfies PairPayload);
          break;
        }
        this.activate(transport);
        this.peerLastSeen = Date.now();
        const session = remoteStore.getState().session;
        const granted = session.controlGranted;
        const permission: RemotePermission = granted ? 'control' : 'readonly';
        const peer: RemotePeerInfo = {
          sessionId: payload.sessionId,
          deviceLabel: payload.deviceLabel,
          joinedAt: nowIso(),
          lastHeartbeatAt: nowIso(),
          rttMs: 0,
          permission,
        };
        const isMqtt = channel.kind === 'mqtt';
        remoteStore.dispatch({
          type: 'remote/patchSession',
          patch: {
            peer,
            permission,
            connection: isMqtt ? 'connected' : 'demo',
            transportId: channel.kind,
            connectedAt: nowIso(),
            statusDetail: isMqtt ? `已连接 · ${payload.deviceLabel}` : '演示模式（本地）· 同一浏览器多标签',
            degradedReason: isMqtt ? undefined : 'MQTT 不可用，已降级本地通道（BroadcastChannel）',
            reconnectAttempts: 0,
            hostSessionId: this.sessionId,
          },
        });
        this.publishVia(channel, 'pair', {
          action: 'pong',
          sessionId: this.sessionId,
          hostSessionId: this.sessionId,
          targetSessionId: payload.sessionId,
          deviceLabel: DEVICE_LABEL,
          role: 'host',
          permission,
          controlGranted: granted,
          protocolVersion: PROTOCOL_VERSION,
        } satisfies PairPayload);
        // 全量快照
        this.publishVia(channel, 'project', buildProjectSummary(projectStore.getState().project));
        this.publishVia(channel, 'vars', this.buildVarsPayload(true));
        this.publishVia(channel, 'run', buildRunPayload(projectStore.getState().project, simStore.getState()));
        this.publishVia(channel, 'scan', buildScanPayload(simStore.getState()));
        this.lastProjectSentAt = Date.now();
        this.varsDirty = false;
        this.runDirty = false;
        this.projectDirty = false;
        appendLog('system', 'REMOTE_PAIR', `${payload.deviceLabel} 已加入会话（配对码 ${this.code}，通道 ${channel.kind}）`, {
          deviceLabel: payload.deviceLabel,
          sessionId: payload.sessionId,
        });
        saveLastSession({ code: this.code, permission, controlGranted: granted });
        toast('success', `手机端已连接：${payload.deviceLabel}`);
        break;
      }
      case 'ping': {
        this.peerLastSeen = Date.now();
        this.publishVia(transport, 'pair', {
          action: 'pong',
          sessionId: this.sessionId,
          hostSessionId: this.sessionId,
          targetSessionId: payload.sessionId,
          deviceLabel: DEVICE_LABEL,
          role: 'host',
          permission: remoteStore.getState().session.permission,
          controlGranted: remoteStore.getState().session.controlGranted,
          protocolVersion: PROTOCOL_VERSION,
        } satisfies PairPayload);
        break;
      }
      case 'pong': {
        this.peerLastSeen = Date.now();
        const peer = remoteStore.getState().session.peer;
        if (peer && this.lastPingAt > 0) {
          remoteStore.dispatch({
            type: 'remote/setPeer',
            peer: { ...peer, lastHeartbeatAt: nowIso(), rttMs: Math.max(1, Date.now() - this.lastPingAt) },
          });
        }
        break;
      }
      case 'leave': {
        this.dropPeer('手机端已断开连接');
        break;
      }
      case 'control-request': {
        remoteStore.dispatch({
          type: 'remote/setPermissionRequest',
          request: { sessionId: payload.sessionId, deviceLabel: payload.deviceLabel, at: nowIso() },
        });
        appendLog('system', 'PERMISSION_REQUEST', `${payload.deviceLabel} 请求远程控制权`, {
          deviceLabel: payload.deviceLabel,
          sessionId: payload.sessionId,
        });
        break;
      }
      default:
        break;
    }
  }

  private handlePairAsClient(payload: PairPayload, transport: Transport): void {
    if (payload.targetSessionId && payload.targetSessionId !== this.sessionId) return;
    if (payload.role !== 'host') return;

    switch (payload.action) {
      case 'pong': {
        if (!this.bound) this.bindHost(payload, transport);
        this.peerLastSeen = Date.now();
        break;
      }
      case 'ping': {
        this.peerLastSeen = Date.now();
        this.sendPairVia(transport, 'pong', { targetSessionId: payload.sessionId, hostSessionId: payload.sessionId });
        break;
      }
      case 'announce': {
        if (!this.bound && payload.hostSessionId) {
          this.sendPairVia(transport, 'join');
        }
        break;
      }
      case 'control-grant': {
        remoteStore.dispatch({ type: 'remote/setPermission', permission: 'control', controlGranted: true });
        appendLog('system', 'PERMISSION_GRANT', '电脑端已授予本次会话的远程控制权');
        toast('success', '已获得远程控制权（本次会话有效）');
        saveLastSession({ code: this.code, permission: 'control', controlGranted: true });
        break;
      }
      case 'control-deny': {
        remoteStore.dispatch({ type: 'remote/setPermission', permission: 'readonly', controlGranted: false });
        appendLog('system', 'PERMISSION_DENY', payload.reason ?? '电脑端收回了远程控制权');
        toast('warning', '电脑端已设为只读，仅急停可用');
        break;
      }
      case 'leave': {
        this.dropPeer('电脑端已断开会话');
        break;
      }
      default:
        break;
    }
  }

  private bindHost(payload: PairPayload, transport: Transport): void {
    this.bound = true;
    this.activate(transport);
    const permission: RemotePermission = payload.controlGranted ? 'control' : (payload.permission ?? 'readonly');
    const isMqtt = transport.kind === 'mqtt';
    remoteStore.dispatch({
      type: 'remote/patchSession',
      patch: {
        hostSessionId: payload.hostSessionId ?? payload.sessionId,
        connection: isMqtt ? 'connected' : 'demo',
        transportId: transport.kind,
        permission,
        controlGranted: Boolean(payload.controlGranted),
        connectedAt: nowIso(),
        statusDetail: isMqtt ? '已连接电脑端（MQTT）' : '演示模式（本地）· 同一浏览器多标签',
        degradedReason: isMqtt ? undefined : 'MQTT 不可用，已通过本地通道连接',
        reconnectAttempts: 0,
        peer: {
          sessionId: payload.sessionId,
          deviceLabel: payload.deviceLabel,
          joinedAt: nowIso(),
          lastHeartbeatAt: nowIso(),
          rttMs: 0,
          permission,
        },
      },
    });
    this.peerLastSeen = Date.now();
    appendLog('system', 'REMOTE_JOIN', `已连接电脑端（配对码 ${this.code}，通道 ${transport.kind}）`);
    saveLastSession({ code: this.code, permission, controlGranted: Boolean(payload.controlGranted) });
    toast('success', isMqtt ? '已连接电脑端' : '已连接（演示模式 · 本地通道）');
  }

  private dropPeer(reason: string): void {
    this.bound = false;
    remoteStore.dispatch({
      type: 'remote/patchSession',
      patch: {
        peer: null,
        connection: this.role === 'client' ? 'demo' : 'disconnected',
        transportId: this.role === 'client' ? 'local-demo' : 'local-demo',
        statusDetail: reason,
        permission: 'readonly',
        controlGranted: false,
      },
    });
    remoteStore.dispatch({ type: 'remote/setPermissionRequest', request: null });
    appendLog('system', 'REMOTE_DISCONNECT', reason, { result: 'failed' });
  }

  // ---------------------------------------------------------------- host 定时发布

  private buildVarsPayload(full: boolean): RemoteVarsPayload {
    return {
      full,
      variables: buildVars(projectStore.getState().project, simStore.getState()),
      ts: nowIso(),
    };
  }

  private tickVars(): void {
    const peer = remoteStore.getState().session.peer;
    if (!peer || !this.varsDirty) return;
    this.send('vars', this.buildVarsPayload(false));
    this.varsDirty = false;
  }

  private tickRun(): void {
    const peer = remoteStore.getState().session.peer;
    if (!peer || !this.runDirty) return;
    this.send('run', buildRunPayload(projectStore.getState().project, simStore.getState()));
    this.runDirty = false;
  }

  private tickRunHeartbeat(): void {
    const peer = remoteStore.getState().session.peer;
    if (!peer) return;
    this.send('run', buildRunPayload(projectStore.getState().project, simStore.getState()));
    this.runDirty = false;
  }

  private tickScan(): void {
    const peer = remoteStore.getState().session.peer;
    if (!peer) return;
    this.send('scan', buildScanPayload(simStore.getState()));
  }

  private tickProject(): void {
    const peer = remoteStore.getState().session.peer;
    if (!peer || !this.projectDirty) return;
    if (Date.now() - this.lastProjectSentAt < 3000) return;
    this.send('project', buildProjectSummary(projectStore.getState().project));
    this.projectDirty = false;
    this.lastProjectSentAt = Date.now();
  }

  private tickLogSync(): void {
    const peer = remoteStore.getState().session.peer;
    if (!peer) return;
    if (Date.now() - this.lastLogSyncAt < 1800) return;
    const entries = logStore.getState().logs.filter((entry) => !this.sendingLogIds.has(entry.id));
    if (entries.length === 0) return;
    entries.forEach((entry) => this.sendingLogIds.add(entry.id));
    this.lastLogSyncAt = Date.now();
    this.send('log', { entries } satisfies RemoteLogPayload);
  }

  private tickHeartbeat(): void {
    const session = remoteStore.getState().session;
    if (this.role === 'host') {
      if (!session.peer) return;
      if (Date.now() - this.peerLastSeen > 15000) {
        this.dropPeer('手机端心跳超时，已断开');
        return;
      }
      this.lastPingAt = Date.now();
      this.sendPair('ping', { targetSessionId: session.peer.sessionId });
    } else if (this.bound) {
      this.lastPingAt = Date.now();
      this.sendPair('ping', { hostSessionId: this.hostSessionId });
    }
  }

  private tickCodeExpiry(): void {
    if (this.role !== 'host') return;
    const session = remoteStore.getState().session;
    if (isCodeExpired(session.codeExpiresAt)) {
      this.rotateCode('配对码已过期，已自动更换');
    }
  }

  private tickClientHeartbeat(): void {
    if (!this.bound) return;
    this.lastPingAt = Date.now();
    this.sendPair('ping', { hostSessionId: remoteStore.getState().session.hostSessionId ?? undefined });
  }

  private tickClientTimeout(): void {
    if (!this.bound) return;
    if (Date.now() - this.peerLastSeen > 15000) {
      this.bound = false;
      remoteStore.dispatch({
        type: 'remote/patchSession',
        patch: { connection: 'connecting', statusDetail: '重连中…', peer: null },
      });
      appendLog('system', 'RECONNECTING', '与电脑端的连接中断，正在重连', { result: 'failed' });
      if (this.code) void this.join(this.code);
    }
  }

  private rotateCode(reason: string): void {
    if (this.role !== 'host') return;
    const code = generatePairingCode();
    this.code = code;
    remoteStore.dispatch({
      type: 'remote/setPairing',
      code,
      codeExpiresAt: new Date(Date.now() + PAIRING_CODE_TTL_MS).toISOString(),
    });
    appendLog('system', 'PAIRING_ROTATE', `${reason}，新配对码 ${code}`, { result: 'failed' });
    toast('warning', `${reason}，新配对码 ${code}`);
    this.transports.forEach((transport) => transport.disconnect());
    this.transports = [];
    this.active = null;
    remoteStore.dispatch({
      type: 'remote/patchSession',
      patch: { peer: null, connection: 'disconnected', statusDetail: '等待手机扫码', permission: 'readonly' },
    });
    void this.openHostTransports();
  }

  // ---------------------------------------------------------------- 指令

  private handleCommand(command: RemoteWireCommand, transport: Transport): void {
    if (this.role !== 'host') return;
    if (!command || !command.id) return;
    const peer = remoteStore.getState().session.peer;

    // 幂等：同 id 只执行一次，第二次回放上次回执
    const cached = this.ackCache.get(command.id);
    if (cached) {
      this.publishVia(transport, 'ack', cached);
      return;
    }

    // 急停：最高优先级，抢占其他待执行指令
    if (command.type === 'ESTOP') {
      if (this.pendingCommand) {
        const preempted: RemoteAck = {
          commandId: this.pendingCommand.command.id,
          result: 'rejected',
          message: '已被急停抢占',
          ackedAt: nowIso(),
        };
        this.publishVia(transport, 'ack', preempted);
        remoteStore.dispatch({ type: 'remote/setConfirm', request: null });
        this.pendingCommand = null;
      }
      const ack = executeCommand(command, {
        source: 'remote',
        pairingCode: this.code ?? undefined,
        deviceLabel: peer?.deviceLabel,
      });
      this.ackCache.set(command.id, ack);
      this.publishVia(transport, 'ack', ack);
      this.runDirty = true;
      this.publishVia(transport, 'run', buildRunPayload(projectStore.getState().project, simStore.getState()));
      return;
    }

    const session = remoteStore.getState().session;
    if (session.permission !== 'control') {
      const ack: RemoteAck = {
        commandId: command.id,
        result: 'rejected',
        message: '只读会话无控制权限（急停不受限）',
        ackedAt: nowIso(),
      };
      this.ackCache.set(command.id, ack);
      this.publishVia(transport, 'ack', ack);
      appendLog('remote', command.type, '拒绝：只读会话无控制权限', {
        commandId: command.id,
        deviceLabel: peer?.deviceLabel,
        result: 'rejected',
      });
      return;
    }

    // 真实 PLC 模式：远程控制需电脑端二次确认（未接真实 PLC 时只提示，不影响模拟）
    if (isRealPlcMode()) {
      if (!isRealPlcConnected()) {
        toast('warning', '真实 PLC 未连接：本次远程指令仅作用于模拟仿真');
      }
      this.pendingCommand = { command, deviceLabel: peer?.deviceLabel ?? '手机端' };
      remoteStore.dispatch({
        type: 'remote/setConfirm',
        request: {
          commandId: command.id,
          type: command.type,
          deviceLabel: peer?.deviceLabel ?? '手机端',
          at: nowIso(),
        },
      });
      appendLog('system', 'REAL_PLC_CONFIRM', `真实 PLC 模式：等待电脑端确认远程指令 ${COMMAND_LABELS[command.type]}`);
      return;
    }

    const ack = executeCommand(command, {
      source: 'remote',
      pairingCode: this.code ?? undefined,
      deviceLabel: peer?.deviceLabel,
    });
    this.ackCache.set(command.id, ack);
    this.publishVia(transport, 'ack', ack);
    this.runDirty = true;
    this.varsDirty = true;
  }

  /** 电脑端确认 / 拒绝真实 PLC 下的远程指令 */
  confirmPendingCommand(accept: boolean): void {
    const pending = this.pendingCommand;
    if (!pending) return;
    this.pendingCommand = null;
    remoteStore.dispatch({ type: 'remote/setConfirm', request: null });
    const transport = this.active;
    if (!transport) return;
    if (!accept) {
      const ack: RemoteAck = {
        commandId: pending.command.id,
        result: 'rejected',
        message: '电脑端拒绝执行（真实 PLC 二次确认）',
        ackedAt: nowIso(),
      };
      this.ackCache.set(pending.command.id, ack);
      this.publishVia(transport, 'ack', ack);
      appendLog('system', 'REAL_PLC_DENY', '电脑端拒绝远程指令', { result: 'rejected' });
      return;
    }
    const ack = executeCommand(pending.command, {
      source: 'remote',
      pairingCode: this.code ?? undefined,
      deviceLabel: pending.deviceLabel,
    });
    this.ackCache.set(pending.command.id, ack);
    this.publishVia(transport, 'ack', ack);
    this.runDirty = true;
    this.varsDirty = true;
  }

  /** 手机端发送指令 */
  sendCommand<T extends RemoteWireCommandType>(
    type: T,
    payload: RemoteCommandPayloadMap[T],
  ): SendResult {
    if (this.role !== 'client' || !this.code) return 'unavailable';
    const session = remoteStore.getState().session;
    const command: RemoteWireCommand<T> = {
      id: createId('cmd'),
      seq: this.nextSeq('cmd'),
      type,
      payload,
      priority: COMMAND_PRIORITY[type],
      issuedAt: nowIso(),
      timeoutMs: type === 'ESTOP' ? 800 : 2000,
      from: 'mobile',
      requiresAck: true,
    };

    // 权限：首次控制需电脑端确认（急停不受限）
    const offline = !this.bound || !this.active;
    if (!offline && type !== 'ESTOP' && session.permission !== 'control') {
      return 'permission-required';
    }

    remoteStore.dispatch({
      type: 'remote/pushSent',
      command: {
        id: command.id,
        type,
        label: COMMAND_LABELS[type],
        delivery: 'sending',
        at: command.issuedAt,
      },
    });

    // 未绑定电脑端：本地演示，指令只影响本机
    if (offline) {
      remoteStore.dispatch({ type: 'remote/updateSent', id: command.id, patch: { delivery: 'sent' } });
      if (type === 'ESTOP') {
        this.localDemoEstop(command.id);
      } else {
        executeCommand(command, {
          source: 'remote',
          pairingCode: this.code,
          deviceLabel: DEVICE_LABEL,
        });
      }
      remoteStore.dispatch({
        type: 'remote/updateSent',
        id: command.id,
        patch: { delivery: 'acked', message: '本地演示（不影响电脑端）' },
      });
      return 'demo-local';
    }

    const transport = this.active;
    if (!transport) return 'failed';
    this.publishVia(transport, 'cmd', command);
    remoteStore.dispatch({ type: 'remote/updateSent', id: command.id, patch: { delivery: 'sent' } });
    appendLog('remote', type, `发送远程指令：${COMMAND_LABELS[type]}`, {
      commandId: command.id,
      deviceLabel: DEVICE_LABEL,
    });

    const timeoutMs = command.timeoutMs;
    const timer = window.setTimeout(() => this.handleTimeout(command.id), timeoutMs);
    this.pending.set(command.id, { command, sentAt: Date.now(), retries: 0, timer });
    return 'sent';
  }

  private localDemoEstop(commandId: string): void {
    const record = recordEmergencyStop({
      source: 'remote',
      reason: '本地演示急停（未连接电脑端）',
      commandId,
      pairingCode: this.code ?? undefined,
      deviceLabel: DEVICE_LABEL,
      scanCount: simStore.getState().scanCount,
      activeOutputs: [],
      activeRungIds: [],
    });
    simStore.dispatch({ type: 'sim/estop' });
    remoteStore.dispatch({
      type: 'remote/setEstop',
      latched: true,
      recordId: record.id,
      source: 'remote',
      at: record.at,
      reason: '本地演示急停',
    });
  }

  private handleTimeout(commandId: string): void {
    const pending = this.pending.get(commandId);
    if (!pending) return;
    const isEstop = pending.command.type === 'ESTOP';
    const maxRetries = isEstop ? 5 : 1;
    if (pending.retries < maxRetries) {
      pending.retries += 1;
      const transport = this.active;
      if (transport) this.publishVia(transport, 'cmd', pending.command);
      const delay = isEstop ? 400 : pending.command.timeoutMs;
      pending.timer = window.setTimeout(() => this.handleTimeout(commandId), delay);
      this.pending.set(commandId, pending);
      if (isEstop) toast('danger', '急停未确认！正在重发…');
      return;
    }
    this.pending.delete(commandId);
    remoteStore.dispatch({
      type: 'remote/updateSent',
      id: commandId,
      patch: { delivery: 'failed', message: '指令未确认，请检查连接' },
    });
    appendLog('remote', pending.command.type, '指令超时未确认', {
      commandId,
      result: 'failed',
    });
    if (isEstop) toast('danger', '急停未确认！请立即到电脑端手动急停');
  }

  private handleAck(ack: RemoteAck): void {
    if (!ack || !ack.commandId) return;
    const pending = this.pending.get(ack.commandId);
    if (pending) {
      window.clearTimeout(pending.timer);
      this.pending.delete(ack.commandId);
    }
    remoteStore.dispatch({ type: 'remote/setAck', ack });
    remoteStore.dispatch({
      type: 'remote/updateSent',
      id: ack.commandId,
      patch: {
        delivery: ack.result === 'ok' ? 'acked' : ack.result === 'rejected' ? 'rejected' : 'failed',
        latencyMs: pending ? Date.now() - pending.sentAt : undefined,
        message: ack.message,
      },
    });
    appendLog('remote', ack.result === 'ok' ? 'ACK_OK' : 'ACK_REJECTED', ack.message ?? '指令回执', {
      commandId: ack.commandId,
      result: ack.result === 'ok' ? 'success' : 'rejected',
      resultDetail: ack.message,
    });
  }

  // ---------------------------------------------------------------- 权限

  requestControl(): void {
    if (this.role !== 'client') return;
    appendLog('system', 'PERMISSION_REQUEST', '向电脑端申请远程控制权');
    if (this.bound && this.active) {
      this.sendPair('control-request');
      toast('info', '已向电脑端发送控制权申请');
    } else {
      remoteStore.dispatch({ type: 'remote/setPermission', permission: 'control', controlGranted: true });
      toast('info', '演示模式：已在本机解锁控制（不影响电脑端）');
    }
  }

  grantControl(): void {
    if (this.role !== 'host') return;
    remoteStore.dispatch({ type: 'remote/setPermission', permission: 'control', controlGranted: true });
    remoteStore.dispatch({ type: 'remote/setPermissionRequest', request: null });
    if (this.active) this.sendPair('control-grant');
    appendLog('system', 'PERMISSION_GRANT', '电脑端允许手机端控制（本次会话有效）');
    if (this.code) saveLastSession({ code: this.code, permission: 'control', controlGranted: true });
    toast('success', '已允许手机端控制（本次会话有效）');
  }

  denyControl(reason = '电脑端拒绝 / 收回了远程控制权'): void {
    if (this.role !== 'host') return;
    remoteStore.dispatch({ type: 'remote/setPermission', permission: 'readonly', controlGranted: false });
    remoteStore.dispatch({ type: 'remote/setPermissionRequest', request: null });
    if (this.active) this.sendPair('control-deny', { reason });
    appendLog('system', 'PERMISSION_DENY', reason);
    if (this.code) saveLastSession({ code: this.code, permission: 'readonly', controlGranted: false });
  }

  // ---------------------------------------------------------------- 急停

  /** 两端共用：解除急停锁存（仅电脑端 UI 提供入口） */
  releaseEstop(releasedBy: 'local' | 'remote'): void {
    const { estop } = remoteStore.getState();
    if (!estop.latched) return;
    if (estop.recordId) releaseEstopLog(estop.recordId, releasedBy);
    remoteStore.dispatch({ type: 'remote/setEstop', latched: false });
    const project = projectStore.getState().project;
    simStore.dispatch({ type: 'sim/releaseEstop', project });
    this.runDirty = true;
    if (this.role === 'host' && this.active) {
      this.send('run', buildRunPayload(projectStore.getState().project, simStore.getState()));
    }
  }

  /** 本机急停 / 解除检测：本地面板触发的急停也要有审计并同步到手机端 */
  private detectLocalEstop(): void {
    if (this.stopped) return;
    const sim = simStore.getState();
    const { estop } = remoteStore.getState();
    if (sim.status === 'estopped' && !estop.latched) {
      if (this.role === 'host') {
        const record = recordEmergencyStop({
          source: 'local',
          reason: '电脑端急停按钮',
          pairingCode: this.code ?? undefined,
          scanCount: sim.scanCount,
          activeOutputs: projectStore
            .getState()
            .project.variables.filter((item) => item.area === 'Y' && Boolean(sim.values[item.address]))
            .map((item) => item.address),
          activeRungIds: projectStore
            .getState()
            .project.rungs.filter((rung) => sim.rungStates[rung.id])
            .map((rung) => rung.id),
        });
        remoteStore.dispatch({
          type: 'remote/setEstop',
          latched: true,
          recordId: record.id,
          source: 'local',
          at: record.at,
          reason: '电脑端急停按钮',
        });
        this.runDirty = true;
        if (this.active) {
          this.send('run', buildRunPayload(projectStore.getState().project, sim));
        }
      }
    } else if (sim.status !== 'estopped' && estop.latched) {
      if (estop.recordId) releaseEstopLog(estop.recordId, 'local');
      remoteStore.dispatch({ type: 'remote/setEstop', latched: false });
      this.runDirty = true;
    }
  }

  private handleRun(payload: RemoteRunPayload): void {
    remoteStore.dispatch({ type: 'remote/setRun', run: payload });
    const { estop } = remoteStore.getState();
    if (payload.estopLatched && !estop.latched) {
      const origin: 'local' | 'remote' = payload.lastEstopSource === 'remote' ? 'remote' : 'local';
      const record = recordEmergencyStop({
        source: origin,
        reason: origin === 'remote' ? '手机端触发急停（两端同步）' : '电脑端急停锁存（手机端同步）',
        commandId: payload.lastEstopId,
        pairingCode: this.code ?? undefined,
        deviceLabel: origin === 'remote' ? '手机端' : '电脑端',
        scanCount: payload.scanCount,
        activeOutputs: [],
        activeRungIds: [],
      });
      remoteStore.dispatch({
        type: 'remote/setEstop',
        latched: true,
        recordId: record.id,
        source: origin,
        at: record.at,
        reason: origin === 'remote' ? '手机端急停' : '电脑端急停',
      });
    } else if (!payload.estopLatched && estop.latched) {
      if (estop.recordId) releaseEstopLog(estop.recordId, 'remote');
      remoteStore.dispatch({ type: 'remote/setEstop', latched: false });
    }
  }

  // ---------------------------------------------------------------- 设置 / 状态

  setBroker(config: RemoteBrokerConfig): void {
    this.brokerUrl = config.url;
    saveRemoteSettings(config);
    remoteStore.dispatch({ type: 'remote/patchSession', patch: { brokerUrl: config.url } });
    appendLog('system', 'BROKER_CHANGE', `切换中继地址：${config.url}`);
    if (this.role === 'host') {
      this.transports.forEach((transport) => transport.disconnect());
      this.transports = [];
      this.active = null;
      remoteStore.dispatch({
        type: 'remote/patchSession',
        patch: { peer: null, connection: 'disconnected', statusDetail: '正在连接新中继…' },
      });
      void this.openHostTransports();
    }
  }

  refreshPairingCode(): void {
    this.rotateCode('已手动更换配对码');
  }

  disconnect(): void {
    if (this.active) this.sendPair('leave');
    this.transports.forEach((transport) => transport.disconnect());
    this.transports = [];
    this.active = null;
    this.bound = false;
    remoteStore.dispatch({
      type: 'remote/patchSession',
      patch: {
        connection: 'disconnected',
        peer: null,
        permission: 'readonly',
        controlGranted: false,
        statusDetail: this.role === 'host' ? '已断开会话，可重新生成配对码' : '已断开连接',
        transportId: 'local-demo',
      },
    });
    appendLog('system', 'REMOTE_DISCONNECT', '已手动断开远程会话');
  }

  reconnect(): void {
    if (this.role === 'host') {
      this.transports.forEach((transport) => transport.disconnect());
      this.transports = [];
      this.active = null;
      remoteStore.dispatch({
        type: 'remote/patchSession',
        patch: { connection: 'disconnected', peer: null, statusDetail: '重新连接中…' },
      });
      void this.openHostTransports();
      return;
    }
    if (this.code) void this.join(this.code);
  }

  // ---------------------------------------------------------------- 本地状态监听

  private observeLocalState(): void {
    this.cleanups.push(
      simStore.subscribe(() => {
        this.varsDirty = true;
        this.runDirty = true;
        this.detectLocalEstop();
      }),
    );
    this.cleanups.push(
      projectStore.subscribe(() => {
        this.varsDirty = true;
        this.projectDirty = true;
        this.runDirty = true;
      }),
    );
    this.cleanups.push(
      aiStore.subscribe(() => {
        const messages = aiStore.getState().messages;
        const last = messages[messages.length - 1];
        if (!last || last.role !== 'assistant' || last.id === this.lastAiMessageId) return;
        this.lastAiMessageId = last.id;
        if (Date.now() - this.lastAiAt < 1000) return;
        this.lastAiAt = Date.now();
        if (this.role !== 'host' || !remoteStore.getState().session.peer) return;
        this.pushAiDiagnostics(last);
      }),
    );
  }

  /**
   * 把 Copilot 的结构化诊断卡同步到手机端（severity / 梯级 / 地址 / 建议）。
   * 没有诊断卡时退化为「文本摘要」旧行为，保证向后兼容。
   */
  private pushAiDiagnostics(message: ChatMessage): void {
    const cards = (message.cards ?? []).filter((card): card is DiagnosisCard => card.cardType === 'diagnosis');
    if (cards.length === 0) {
      this.send('ai', {
        messageId: message.id,
        level: /错误|冲突|短路|危险/.test(message.content) ? 'error' : 'warning',
        title: 'AI 诊断提醒',
        summary: message.content.slice(0, 120),
        rungIndex: null,
        addresses: [],
        ts: nowIso(),
      } satisfies RemoteAiPayload);
      return;
    }
    cards.slice(0, 3).forEach((card) => {
      this.send('ai', {
        messageId: `${message.id}:${card.id}`,
        level: card.level,
        title: card.title || 'AI 诊断',
        summary: card.reason.slice(0, 160),
        rungIndex: card.rungIndex,
        rungId: card.target?.rungId ?? null,
        addresses: card.target?.addresses ?? [],
        suggestion: card.suggestion,
        ruleId: card.ruleId,
        ts: nowIso(),
      } satisfies RemoteAiPayload);
    });
  }

  private addInterval(handler: () => void, ms: number): void {
    this.timers.push(window.setInterval(handler, ms));
  }

  private handleOnline = (): void => {
    if (this.stopped) return;
    appendLog('system', 'NETWORK_ONLINE', '网络已恢复，尝试重新连接中继');
    if (this.role === 'client' && this.code) {
      void this.join(this.code);
    } else if (this.role === 'host') {
      this.reconnect();
    }
  };

  private handleOffline = (): void => {
    if (this.stopped) return;
    appendLog('system', 'NETWORK_OFFLINE', '网络已断开，降级为本地通道（演示模式）', { result: 'failed' });
    const activeKind = this.active?.kind ?? 'local-demo';
    remoteStore.dispatch({
      type: 'remote/patchSession',
      patch: {
        connection: 'demo',
        transportId: activeKind,
        statusDetail: '网络已断开：演示模式（本地）',
        degradedReason: '网络已断开，MQTT 不可用',
      },
    });
    // MQTT 立即断开，本地通道保持可用（同浏览器多标签仍可演示）
    this.transports.forEach((transport) => {
      if (transport.kind === 'mqtt') transport.disconnect();
    });
    if (this.active?.kind === 'mqtt') this.active = null;
  };

  private addWindowListeners(): void {
    if (typeof window === 'undefined') return;
    window.addEventListener('online', this.handleOnline);
    window.addEventListener('offline', this.handleOffline);
    this.cleanups.push(() => window.removeEventListener('online', this.handleOnline));
    this.cleanups.push(() => window.removeEventListener('offline', this.handleOffline));
  }
}

// -------------------------------------------------------------------- 单例

let engine: RemoteEngine | null = null;

/** 解析角色：URL 显式指定优先，其次按布局宽度（<900px 视为手机端） */
export function resolveRole(explicit?: RemoteRole): RemoteRole {
  if (explicit) return explicit;
  const params = readPairParams();
  if (params.role === 'client') return 'client';
  if (params.role === 'host') return 'host';
  if (typeof window !== 'undefined' && window.innerWidth < 900) return 'client';
  return 'host';
}

export function startRemoteEngine(options: { role?: RemoteRole } = {}): RemoteEngine {
  if (engine) return engine;
  const role = resolveRole(options.role);
  engine = new RemoteEngine(role);
  engine.start();
  return engine;
}

export function stopRemoteEngine(): void {
  engine?.stop();
  engine = null;
}

export function getRemoteEngine(): RemoteEngine | null {
  return engine;
}

// -------------------------------------------------------------------- 供 UI 调用的薄封装

export function connectWithCode(code: string): void {
  void engine?.join(code);
}

export function disconnectRemote(): void {
  engine?.disconnect();
}

export function reconnectRemote(): void {
  engine?.reconnect();
}

export function refreshPairingCode(): void {
  engine?.refreshPairingCode();
}

export function requestRemoteControl(): void {
  engine?.requestControl();
}

export function grantRemoteControl(): void {
  engine?.grantControl();
}

export function denyRemoteControl(reason?: string): void {
  engine?.denyControl(reason);
}

export function revokeRemoteControl(): void {
  engine?.denyControl('电脑端已收回远程控制权');
}

export function confirmPendingRemoteCommand(accept: boolean): void {
  engine?.confirmPendingCommand(accept);
}

export function releaseRemoteEstop(): void {
  engine?.releaseEstop('local');
}

export function setRemoteBroker(config: { url: string; preset: BrokerPresetId }): void {
  engine?.setBroker(config);
  saveRemoteSettings(config);
}

export function sendRemoteCommand<T extends RemoteWireCommandType>(
  type: T,
  payload: RemoteCommandPayloadMap[T],
): SendResult {
  if (!engine) return 'unavailable';
  return engine.sendCommand(type, payload);
}

export type { RemoteTransportKind };
