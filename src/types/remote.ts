/**
 * 手机远程控制类型（阶段 4：MQTT over WebSocket + BroadcastChannel 降级）
 *
 * 契约来源：docs/design.md §4.8 / §10（topic、payload、节流、优先级、回执、权限、状态机、降级）。
 * 约定：host = 电脑端（PLC 本体，唯一权威）；client = 手机端（远程 HMI）。
 */
import type { SimRunStatus } from './sim';
import type { VariableArea, VariableOrigin, VariableType } from './variable';

/** 角色：host=电脑端（持有项目与仿真）/ client=手机端（展示与指令） */
export type RemoteRole = 'host' | 'client';

/** 传输通道 */
export type RemoteTransportKind = 'mqtt' | 'broadcast' | 'local-demo';

/** 连接状态（CONNECTION_LABELS 已锁定该集合，不新增枚举值） */
export type RemoteConnectionState = 'disconnected' | 'connecting' | 'connected' | 'demo';

/** 远程权限 */
export type RemotePermission = 'readonly' | 'control';

/** 指令来源（本地指令日志用） */
export type CommandSource = 'local' | 'mobile-remote';

/** 本地 / 远程指令记录的类型（小写，供操作日志展示） */
export type RemoteCommandType = 'run' | 'pause' | 'step' | 'estop' | 'reset' | 'force-input';

/** 指令执行状态 */
export type RemoteCommandStatus = 'pending' | 'sent' | 'acked' | 'failed';

/** 一条本地 / 远程指令记录（操作日志用，保留阶段 1 结构） */
export interface RemoteCommand {
  id: string;
  type: RemoteCommandType;
  source: CommandSource;
  status: RemoteCommandStatus;
  /** 附带参数，例如强制地址与值 */
  payload?: Record<string, string | number | boolean>;
  /** 发出时间（ISO 字符串） */
  issuedAt: string;
}

/** 对端设备信息（心跳中携带） */
export interface RemotePeerInfo {
  sessionId: string;
  deviceLabel: string;
  joinedAt: string;
  lastHeartbeatAt: string;
  rttMs: number;
  permission: RemotePermission;
}

/** 远程会话（电脑端与手机端共享结构） */
export interface RemoteSession {
  /** 本标签页会话 id */
  id: string;
  role: RemoteRole;
  /** 6 位配对码，未生成时为 null */
  pairingCode: string | null;
  /** 配对码过期时间（ISO），30 分钟有效 */
  codeExpiresAt: string | null;
  connection: RemoteConnectionState;
  /** 当前生效的传输通道 */
  transportId: RemoteTransportKind;
  permission: RemotePermission;
  /** 中继地址（默认 wss://broker.emqx.io:8084/mqtt） */
  brokerUrl: string;
  /** 本次会话是否已获电脑端一次性授权（换码 / 刷新失效） */
  controlGranted: boolean;
  connectedAt?: string;
  /** 状态详情（「等待手机扫码」「重连中（第 2/6 次）」等） */
  statusDetail: string;
  reconnectAttempts: number;
  /** 降级原因 */
  degradedReason?: string;
  peer: RemotePeerInfo | null;
  /** 电脑端会话 id（手机端校验用） */
  hostSessionId: string | null;
  lastError?: string;
}

/** 协议 topic 后缀（design §10.4） */
export type TopicSuffix = 'pair' | 'project' | 'vars' | 'run' | 'scan' | 'ai' | 'cmd' | 'ack' | 'log';

/** 协议信封（design §10.5.1） */
export interface RemoteEnvelope<T = unknown> {
  v: 1;
  code: string;
  type: TopicSuffix;
  from: RemoteRole;
  /** 每 (type, from) 独立递增，接收端丢弃 seq <= lastSeq */
  seq: number;
  ts: string;
  payload: T;
}

/** 线上指令类型（大写，与 design §10.6 对齐） */
export type RemoteWireCommandType =
  | 'START'
  | 'PAUSE'
  | 'STEP'
  | 'RESET'
  | 'ESTOP'
  | 'FORCE_INPUT'
  | 'RELEASE_FORCE'
  | 'SET_SCENE';

/** 线上指令 payload 映射 */
export interface RemoteCommandPayloadMap {
  START: Record<string, never>;
  PAUSE: Record<string, never>;
  STEP: Record<string, never>;
  RESET: Record<string, never>;
  ESTOP: { reason: string };
  FORCE_INPUT: { address: string; value: boolean };
  RELEASE_FORCE: { address: string };
  SET_SCENE: { scene: 'motor' | 'conveyor' | 'trafficLight' };
}

/** 线上指令（cmd topic payload） */
export interface RemoteWireCommand<T extends RemoteWireCommandType = RemoteWireCommandType> {
  /** 命令唯一 id，用于回执匹配与幂等去重 */
  id: string;
  /** 同一发送端单调递增 */
  seq: number;
  type: T;
  payload: RemoteCommandPayloadMap[T];
  /** ESTOP=100，其余 10~50 */
  priority: number;
  issuedAt: string;
  timeoutMs: number;
  from: 'mobile' | 'desktop';
  requiresAck: boolean;
}

/** 回执结果 */
export type RemoteAckResult = 'ok' | 'rejected' | 'timeout' | 'stale';

/** 执行后状态摘要，便于发送端即时校正 */
export interface RemoteStateDigest {
  status: SimRunStatus;
  scanCount: number;
  changed?: string[];
}

/** 回执（ack topic payload） */
export interface RemoteAck {
  commandId: string;
  result: RemoteAckResult;
  message?: string;
  ackedAt: string;
  stateDigest?: RemoteStateDigest;
}

/** 手机端已发送指令的送达 / 执行状态 */
export interface RemoteSentCommand {
  id: string;
  type: RemoteWireCommandType;
  /** 中文标签，用于列表展示 */
  label: string;
  /** sent=已送达（已发布）/ acked=已执行 / rejected=被拒绝 / failed=未确认 */
  delivery: 'sending' | 'sent' | 'acked' | 'rejected' | 'failed';
  at: string;
  latencyMs?: number;
  message?: string;
}

/** pair topic payload（design §10.5.2） */
export interface PairPayload {
  action:
    | 'announce'
    | 'join'
    | 'leave'
    | 'ping'
    | 'pong'
    | 'control-request'
    | 'control-grant'
    | 'control-deny';
  /** 发送方 sessionId */
  sessionId: string;
  /** 目标 sessionId（点对点过滤） */
  targetSessionId?: string;
  hostSessionId?: string;
  deviceLabel: string;
  role: RemoteRole;
  permission: RemotePermission;
  protocolVersion: number;
  controlGranted?: boolean;
  reason?: string;
}

/** project topic payload：项目摘要（供手机只读展示） */
export interface RemoteProjectSummary {
  projectId: string;
  name: string;
  scene: 'motor' | 'conveyor' | 'trafficLight' | 'generic';
  updatedAt: string;
  rungCount: number;
  variableCount: number;
  rungs: Array<{ index: number; comment: string }>;
  truncated: boolean;
}

/** 变量行（vars topic payload） */
export interface RemoteVarItem {
  address: string;
  name: string;
  area: VariableArea;
  dataType: VariableType;
  value: boolean | number;
  origin: VariableOrigin;
  forced: boolean;
  /** 远程是否可写（X 为 true） */
  remoteWritable: boolean;
}

/** vars topic payload */
export interface RemoteVarsPayload {
  full: boolean;
  variables: RemoteVarItem[];
  ts: string;
}

/** run topic payload */
export interface RemoteRunPayload {
  status: SimRunStatus;
  estopLatched: boolean;
  speed: number;
  scanCount: number;
  activeRungIndexes: number[];
  currentRungIndex: number | null;
  plant: { motorDirection: -1 | 0 | 1; trafficLight: 'red' | 'yellow' | 'green' };
  lastEstopId?: string;
  /** 最近一次急停的触发方：local=电脑端 / remote=手机端（两端横幅据此显示来源） */
  lastEstopSource?: 'local' | 'remote';
}

/** scan topic payload（1Hz） */
export interface RemoteScanPayload {
  scanCount: number;
  lastScanDurationMs: number;
  ts: string;
}

/** ai topic payload：诊断摘要（阶段 3 起带结构化字段，旧字段保持必填以兼容） */
export interface RemoteAiPayload {
  messageId: string;
  level: 'error' | 'warning' | 'info';
  title: string;
  summary: string;
  rungIndex: number | null;
  addresses: string[];
  /** 结构化诊断附加字段（来自 Copilot 诊断卡，缺省时手机端只显示摘要） */
  rungId?: string | null;
  suggestion?: string;
  ruleId?: string;
  ts: string;
}

/** log topic payload（批量） */
export interface RemoteLogPayload {
  entries: OperationLog[];
}

/** 操作日志（持久化，上限 200 条） */
export interface OperationLog {
  id: string;
  at: string;
  /** 操作者：本机 / 手机远程 / AI / 系统 */
  actor: 'local' | 'remote' | 'ai' | 'system';
  /** 操作类型，如 "FORCE_INPUT" / "ESTOP" / "CONNECT" */
  action: string;
  /** 中文可读描述 */
  detail: string;
  commandId?: string;
  sessionId?: string;
  /** 操作来源设备标签（远程时必填） */
  deviceLabel?: string;
  before?: string;
  after?: string;
  result: 'success' | 'failed' | 'rejected';
  resultDetail?: string;
}

/** 急停记录（持久化，上限 20 条） */
export interface EmergencyStopRecord {
  id: string;
  at: string;
  /** 触发来源：本地按钮 / 手机远程 */
  source: 'local' | 'remote';
  /** 触发命令 id（远程时） */
  commandId?: string;
  /** 配对码（审计追踪用，阶段 4 新增） */
  pairingCode?: string;
  /** 触发设备标签（远程时） */
  deviceLabel?: string;
  /** 触发时快照 */
  snapshot: {
    scanCount: number;
    activeOutputs: string[];
    activeRungIds: string[];
  };
  releasedAt: string | null;
  releasedBy: 'local' | 'remote' | null;
  reason: string;
}

/** Broker 预设 */
export type BrokerPresetId = 'emqx' | 'hivemq' | 'self-hosted' | 'custom';

/** 中继配置 */
export interface RemoteBrokerConfig {
  url: string;
  preset: BrokerPresetId;
}
