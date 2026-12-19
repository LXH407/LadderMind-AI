/**
 * PLC 适配器类型（§11 锁定接口，阶段 5 增量扩展）。
 * 适配器只负责 I/O 端点：读输入映像 / 写输出映像，不解释梯形图、不产生扫描。
 *
 * 阶段 5 扩展约定（均为**新增可选字段**，不破坏阶段 2 的 6 方法接口）：
 * - 状态机新增 `fallback`：真实适配器连接失败、已自动回退模拟 PLC；
 * - `AdapterState` 记录 `fallbackFrom / fallbackReason / lastError / lastIoAt`，供设置页与顶栏展示；
 * - `AdapterConfig` 覆盖真实 PLC 网关（HTTP/WS）与 Web Serial 的配置项。
 */

export type AdapterId = 'mock' | 'webserial' | 'modbus-gateway';

/**
 * 适配器连接状态机：
 * disconnected → connecting → connected
 *                        ↘ fallback（连接失败自动回退模拟 PLC，保留失败原因）
 *                        ↘ error（已连接后连续 I/O 失败，上层应回退）
 */
export type PLCConnectionState = 'disconnected' | 'connecting' | 'connected' | 'fallback' | 'error';

/**
 * 网关故障分类（设置页「连接测试」用）：
 * - unreachable：连不上（进程未启动 / 端口错 / CORS 被拒）→ 网关无响应
 * - timeout：连上了但超时
 * - http：网关回了非 2xx
 * - protocol：回了 2xx 但不是约定的 JSON / 自报不健康 → 协议错误
 * - config：本地表单校验未通过
 */
export type GatewayErrorKind = 'unreachable' | 'timeout' | 'http' | 'protocol' | 'config';

/** 适配器能力声明：UI 据此决定按钮可用性与提示 */
export interface AdapterCapabilities {
  readInputs: boolean;
  writeOutputs: boolean;
  scanCounter: boolean;
  requiresUserGesture: boolean;
}

/** 适配器状态（自描述，顶栏直接使用 modeLabel，不写 id 分支） */
export interface AdapterState {
  id: AdapterId;
  status: PLCConnectionState;
  /** 顶栏展示名：「模拟 PLC」/「真实 PLC 网关（未连接）」/「Web Serial（不支持）」 */
  modeLabel: string;
  capabilities: AdapterCapabilities;
  /** 回退原因 / 错误详情（悬浮展示） */
  message?: string;
  connectedAt?: string;
  /** status === 'fallback' 时：从哪个适配器回退而来 */
  fallbackFrom?: AdapterId;
  /** status === 'fallback' 时：回退原因（与 message 同源，便于结构化展示） */
  fallbackReason?: string;
  /** 最近一次失败原因（连接失败或 I/O 失败），成功后不清空，供设置页「最近错误」展示 */
  lastError?: string;
  /** 最近一次成功 I/O 交换时间（诊断用） */
  lastIoAt?: string;
  /** 最近一次失败分类（见 GatewayErrorKind），供设置页区分「无响应 / 协议错误」 */
  errorKind?: GatewayErrorKind;
}

/** 连接配置（真实网关 / 串口用，模拟适配器忽略） */
export interface AdapterConfig {
  /** modbus-gateway：网关基地址，如 http://127.0.0.1:8080 */
  gatewayUrl?: string;
  /** modbus-gateway：http 为轮询，ws 为推送 */
  protocol?: 'http' | 'ws';
  /** modbus-gateway：ws 模式路径（以 / 开头） */
  wsPath?: string;
  /** modbus-gateway：Modbus 站号 1~247 */
  unitId?: number;
  /** modbus-gateway：http 模式读周期（ms） */
  pollIntervalMs?: number;
  /** modbus-gateway：单次请求超时（ms） */
  timeoutMs?: number;
  /** modbus-gateway：X 区起始线圈（0-based） */
  xBase?: number;
  /** modbus-gateway：Y 区起始线圈 */
  yBase?: number;
  /** modbus-gateway：可选鉴权令牌（Authorization: Bearer） */
  token?: string;
  /** modbus-gateway：是否回读 Y 区做一致性校验 */
  readOutputs?: boolean;
  /** webserial：可选预筛选（USB VID / PID） */
  serialFilters?: Array<{ usbVendorId?: number; usbProductId?: number }>;
  /** webserial：波特率，默认 9600 */
  baudRate?: number;
}

/** §11.1 PLCAdapter 接口（6 个方法，阶段 5 保持不变） */
export interface PLCAdapter {
  readonly id: AdapterId;
  readonly capabilities: AdapterCapabilities;
  connect(config?: AdapterConfig): Promise<AdapterState>;
  disconnect(): Promise<void>;
  readInputs(): Promise<{ inputs: boolean[]; at: string }>;
  writeOutputs(outputs: boolean[]): Promise<void>;
  getStatus(): AdapterState;
  onStateChange(handler: (state: AdapterState) => void): () => void;
}

/** 适配器工厂：注册表条目 */
export interface AdapterFactory {
  id: AdapterId;
  label: string;
  capabilities: AdapterCapabilities;
  create(): PLCAdapter;
  isSupported(): boolean;
  unsupportedReason?: string;
}

/** 激活结果：失败时 fallback 描述回退原因 */
export interface ActivateResult {
  adapter: PLCAdapter;
  fallback?: { from: AdapterId; reason: string };
}
