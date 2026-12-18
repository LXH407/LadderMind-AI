import type {
  RemoteAck,
  RemoteAiPayload,
  RemoteCommand,
  RemoteConnectionState,
  RemotePermission,
  RemotePeerInfo,
  RemoteProjectSummary,
  RemoteRunPayload,
  RemoteScanPayload,
  RemoteSentCommand,
  RemoteSession,
  RemoteTransportKind,
  RemoteVarItem,
  RemoteWireCommandType,
} from '../types';
import { createId } from '../utils/id';
import { createStore } from './createStore';

/** 急停锁存状态（两端同步展示） */
export interface RemoteEstopState {
  latched: boolean;
  recordId: string | null;
  source: 'local' | 'remote' | null;
  at: string | null;
  reason?: string;
}

/** 电脑端权限确认条（首次控制需确认一次，本会话有效） */
export interface RemotePermissionRequest {
  sessionId: string;
  deviceLabel: string;
  at: string;
}

/** 真实 PLC 模式下的二次确认 */
export interface RemoteConfirmRequest {
  commandId: string;
  type: RemoteWireCommandType;
  deviceLabel: string;
  at: string;
}

export interface RemoteState {
  session: RemoteSession;
  /** 最近的本地 / 远程指令（新指令在后） */
  commands: RemoteCommand[];
  /** 电脑端下发的项目摘要（手机端展示） */
  projectSummary: RemoteProjectSummary | null;
  /** 最新变量快照（手机端展示 / 电脑端回放） */
  vars: RemoteVarItem[] | null;
  varsAt: string | null;
  run: RemoteRunPayload | null;
  scan: RemoteScanPayload | null;
  /** AI 诊断摘要流（最多 12 条） */
  aiFeed: RemoteAiPayload[];
  /** 手机端已发送指令的送达 / 执行状态 */
  sent: RemoteSentCommand[];
  estop: RemoteEstopState;
  permissionRequest: RemotePermissionRequest | null;
  pendingConfirm: RemoteConfirmRequest | null;
  /** 配对面板（桌面顶栏入口 / 手机端连接卡片共用） */
  pairPanelOpen: boolean;
  lastAck: RemoteAck | null;
}

export type RemoteAction =
  | { type: 'remote/reset' }
  | { type: 'remote/setConnection'; connection: RemoteConnectionState }
  | { type: 'remote/setPairingCode'; code: string | null }
  | { type: 'remote/logCommand'; command: RemoteCommand }
  | { type: 'remote/patchSession'; patch: Partial<RemoteSession> }
  | { type: 'remote/setPairing'; code: string | null; codeExpiresAt: string | null }
  | { type: 'remote/setTransport'; transport: RemoteTransportKind }
  | { type: 'remote/setPermission'; permission: RemotePermission; controlGranted?: boolean }
  | { type: 'remote/setPeer'; peer: RemotePeerInfo | null }
  | { type: 'remote/setProjectSummary'; summary: RemoteProjectSummary | null }
  | { type: 'remote/setVars'; vars: RemoteVarItem[]; at: string; full: boolean }
  | { type: 'remote/setRun'; run: RemoteRunPayload }
  | { type: 'remote/setScan'; scan: RemoteScanPayload }
  | { type: 'remote/pushAi'; payload: RemoteAiPayload }
  | { type: 'remote/pushSent'; command: RemoteSentCommand }
  | { type: 'remote/updateSent'; id: string; patch: Partial<RemoteSentCommand> }
  | { type: 'remote/setEstop'; latched: boolean; recordId?: string | null; source?: 'local' | 'remote' | null; at?: string | null; reason?: string }
  | { type: 'remote/setPermissionRequest'; request: RemotePermissionRequest | null }
  | { type: 'remote/setConfirm'; request: RemoteConfirmRequest | null }
  | { type: 'remote/setPairPanel'; open: boolean }
  | { type: 'remote/setAck'; ack: RemoteAck | null };

export const initialRemoteState: RemoteState = {
  session: {
    id: createId('session'),
    role: 'host',
    pairingCode: null,
    codeExpiresAt: null,
    connection: 'disconnected',
    transportId: 'local-demo',
    permission: 'readonly',
    brokerUrl: 'wss://broker.emqx.io:8084/mqtt',
    controlGranted: false,
    statusDetail: '未开始配对',
    reconnectAttempts: 0,
    peer: null,
    hostSessionId: null,
  },
  commands: [],
  projectSummary: null,
  vars: null,
  varsAt: null,
  run: null,
  scan: null,
  aiFeed: [],
  sent: [],
  estop: { latched: false, recordId: null, source: null, at: null },
  permissionRequest: null,
  pendingConfirm: null,
  pairPanelOpen: false,
  lastAck: null,
};

/** 指令日志上限（本地演示足够，避免无限增长） */
const MAX_COMMANDS = 40;
const MAX_SENT = 20;
const MAX_AI_FEED = 12;

export function remoteReducer(state: RemoteState, action: RemoteAction): RemoteState {
  switch (action.type) {
    /**
     * 项目切换时的远程日志复位。
     * 注意：**不重置会话**（配对码 / 连接 / 授权），否则切换示例场景会打断远程演示。
     */
    case 'remote/reset':
      return {
        ...state,
        commands: [],
        sent: [],
        projectSummary: null,
        vars: null,
        varsAt: null,
        run: null,
        scan: null,
        aiFeed: [],
        lastAck: null,
      };
    case 'remote/setConnection':
      return {
        ...state,
        session: {
          ...state.session,
          connection: action.connection,
          connectedAt:
            action.connection === 'connected' || action.connection === 'demo'
              ? state.session.connectedAt ?? new Date().toISOString()
              : state.session.connectedAt,
        },
      };
    case 'remote/setPairingCode':
      return { ...state, session: { ...state.session, pairingCode: action.code } };
    case 'remote/logCommand': {
      const commands = [...state.commands, action.command];
      return { ...state, commands: commands.slice(-MAX_COMMANDS) };
    }
    case 'remote/patchSession':
      return { ...state, session: { ...state.session, ...action.patch } };
    case 'remote/setPairing':
      return {
        ...state,
        session: { ...state.session, pairingCode: action.code, codeExpiresAt: action.codeExpiresAt },
      };
    case 'remote/setTransport':
      return { ...state, session: { ...state.session, transportId: action.transport } };
    case 'remote/setPermission':
      return {
        ...state,
        session: {
          ...state.session,
          permission: action.permission,
          controlGranted: action.controlGranted ?? state.session.controlGranted,
          peer: state.session.peer ? { ...state.session.peer, permission: action.permission } : null,
        },
      };
    case 'remote/setPeer':
      return { ...state, session: { ...state.session, peer: action.peer } };
    case 'remote/setProjectSummary':
      return { ...state, projectSummary: action.summary };
    case 'remote/setVars': {
      if (action.full || !state.vars) {
        return { ...state, vars: action.vars, varsAt: action.at };
      }
      // 增量：按地址合并，保持电脑端变量顺序
      const patch = new Map(action.vars.map((item) => [item.address, item]));
      const merged = state.vars.map((item) => patch.get(item.address) ?? item);
      patch.forEach((item, address) => {
        if (!state.vars?.some((row) => row.address === address)) merged.push(item);
      });
      return { ...state, vars: merged, varsAt: action.at };
    }
    case 'remote/setRun':
      return { ...state, run: action.run };
    case 'remote/setScan':
      return { ...state, scan: action.scan };
    case 'remote/pushAi': {
      if (state.aiFeed.some((item) => item.messageId === action.payload.messageId)) return state;
      return { ...state, aiFeed: [...state.aiFeed, action.payload].slice(-MAX_AI_FEED) };
    }
    case 'remote/pushSent': {
      const sent = [...state.sent, action.command];
      return { ...state, sent: sent.slice(-MAX_SENT) };
    }
    case 'remote/updateSent': {
      let changed = false;
      const sent = state.sent.map((item) => {
        if (item.id !== action.id) return item;
        changed = true;
        return { ...item, ...action.patch };
      });
      return changed ? { ...state, sent } : state;
    }
    case 'remote/setEstop':
      return {
        ...state,
        estop: {
          latched: action.latched,
          recordId: action.recordId ?? (action.latched ? state.estop.recordId : null),
          source: action.source ?? (action.latched ? state.estop.source : null),
          at: action.at ?? (action.latched ? state.estop.at : null),
          reason: action.reason ?? (action.latched ? state.estop.reason : undefined),
        },
      };
    case 'remote/setPermissionRequest':
      return { ...state, permissionRequest: action.request };
    case 'remote/setConfirm':
      return { ...state, pendingConfirm: action.request };
    case 'remote/setPairPanel':
      return { ...state, pairPanelOpen: action.open };
    case 'remote/setAck':
      return { ...state, lastAck: action.ack };
    default:
      return state;
  }
}

export const remoteStore = createStore<RemoteState, RemoteAction>(
  'remote',
  remoteReducer,
  initialRemoteState,
);
