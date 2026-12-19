/**
 * ModbusGatewayAdapter（阶段 5，docs/design.md §11.4）。
 *
 * 场景：本机/局域网里有一个「Modbus → HTTP/WebSocket」的小网关（用户自备），
 * 本项目只对接它的 REST/WS 接口，**不做 Modbus 帧编解码**，也不下载梯形图到 PLC。
 *
 * 接口约定（网关需按此实现）：
 *   GET  {base}/api/health
 *   GET  {base}/api/coils?start={xBase}&count=18  → { values: boolean[18], ts, scanCount }
 *   POST {base}/api/coils  { start: yBase, values: boolean[18] }
 *   WS   {wsBase}{wsPath}  → { type:'io', inputs, outputs, scanCount, ts }
 *
 * 与仿真引擎的关系（§11.7）：逻辑仍在本地 engine，适配器只提供 I/O 端点。
 * 因此 `readInputs()` **永不等待网络**：返回缓存，轮询在后台进行，
 * 切换适配器时正在运行的仿真不会被阻塞。
 */
import type { AdapterConfig, AdapterId, AdapterState, GatewayErrorKind, PLCAdapter } from '../types';
import { nowIso } from '../utils/time';
import {
  DEFAULT_GATEWAY_CONFIG,
  normalizeGatewayBase,
  normalizeGatewayConfig,
  toAdapterConfig,
  validateGatewayConfig,
  type GatewayConfig,
} from './gatewayConfig';

const CHANNEL_COUNT = 18;
const HEALTH_TIMEOUT_MS = 3000;
const WS_OPEN_TIMEOUT_MS = 3000;
/** 连续失败达到该次数判定断连（§11.4 第 4 条） */
const FAILURE_THRESHOLD = 3;

interface CoilsResponse {
  values?: unknown;
  ts?: unknown;
  scanCount?: unknown;
}

function normalizeChannels(raw: unknown): boolean[] {
  const list = Array.isArray(raw) ? raw : [];
  const result = new Array<boolean>(CHANNEL_COUNT).fill(false);
  for (let i = 0; i < result.length; i += 1) result[i] = Boolean(list[i]);
  return result;
}

function mergeConfig(base: GatewayConfig, config?: AdapterConfig): GatewayConfig {
  if (!config) return base;
  return normalizeGatewayConfig({
    ...base,
    gatewayUrl: config.gatewayUrl ?? base.gatewayUrl,
    protocol: config.protocol ?? base.protocol,
    wsPath: config.wsPath ?? base.wsPath,
    unitId: config.unitId ?? base.unitId,
    pollIntervalMs: config.pollIntervalMs ?? base.pollIntervalMs,
    timeoutMs: config.timeoutMs ?? base.timeoutMs,
    xBase: config.xBase ?? base.xBase,
    yBase: config.yBase ?? base.yBase,
    token: config.token ?? base.token,
    readOutputs: config.readOutputs ?? base.readOutputs,
  });
}

/** 手工超时控制（避免依赖 AbortSignal.timeout 的浏览器版本差异） */
async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal, cache: 'no-store' });
  } finally {
    window.clearTimeout(timer);
  }
}

/** 把网络错误翻译成可执行的中文原因 */
export function describeGatewayError(error: unknown, url: string, timeoutMs: number): string {
  return classifyGatewayError(error, url, timeoutMs).message;
}

/** 错误分类：区分「网关无响应」「超时」「HTTP 错误」「协议错误」 */
export function classifyGatewayError(
  error: unknown,
  url: string,
  timeoutMs: number,
): { kind: GatewayErrorKind; message: string } {
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : '';
  if (name === 'AbortError') {
    return { kind: 'timeout', message: `【网关超时】${timeoutMs}ms 内没有响应：${url}` };
  }
  // fetch 因 CORS / DNS / 连接拒绝统一抛 TypeError: Failed to fetch
  if (error instanceof TypeError) {
    return {
      kind: 'unreachable',
      message: `【网关无响应】${url}（请确认网关已启动、端口正确，并允许本站跨域）`,
    };
  }
  if (message.startsWith('【协议错误】')) return { kind: 'protocol', message };
  if (message.startsWith('【HTTP 错误】')) return { kind: 'http', message };
  if (message.startsWith('【')) return { kind: 'http', message };
  return { kind: 'http', message: message || `【网关请求失败】${url}` };
}

function authHeaders(config: GatewayConfig): Record<string, string> {
  return config.token ? { Authorization: `Bearer ${config.token}` } : {};
}

/** ws 模式的目标地址：http(s) 自动换成 ws(s)，路径取 wsPath */
export function resolveWsUrl(config: GatewayConfig): string {
  const url = new URL(normalizeGatewayBase(config.gatewayUrl));
  url.protocol = url.protocol === 'https:' || url.protocol === 'wss:' ? 'wss:' : 'ws:';
  url.pathname = config.wsPath;
  url.search = '';
  url.hash = '';
  return url.toString();
}

/** 健康检查响应（网关自描述；字段都可选，缺失时只做最小校验） */
interface HealthResponse {
  ok?: unknown;
  service?: unknown;
  protocol?: unknown;
  message?: unknown;
  error?: unknown;
}

export interface GatewayProbeResult {
  ok: boolean;
  message: string;
  /** 失败分类：让设置页能区分「网关无响应」与「协议错误」 */
  kind?: GatewayErrorKind;
}

/**
 * 设置页「连接测试」：只做健康检查，不建立轮询 / WS 长连接。
 *
 * 三层判定（顺序即故障定位顺序）：
 * 1. 连不上 / 超时 → unreachable / timeout（网关无响应）
 * 2. 有响应但非 2xx → http（网关在，但服务异常或鉴权失败）
 * 3. 2xx 但不是约定 JSON / 自报 ok:false → protocol（协议错误：地址对了，但对面不是这套网关接口）
 */
export async function probeGateway(config: GatewayConfig): Promise<GatewayProbeResult> {
  const errors = validateGatewayConfig(config);
  const firstError = Object.values(errors)[0];
  if (firstError) return { ok: false, message: firstError, kind: 'config' };
  const base = normalizeGatewayBase(config.gatewayUrl);
  const url = `${base}/api/health`;
  try {
    const response = await fetchWithTimeout(url, { headers: authHeaders(config) }, HEALTH_TIMEOUT_MS);
    if (!response.ok) {
      return {
        ok: false,
        kind: 'http',
        message: `【HTTP 错误】网关健康检查返回 HTTP ${response.status}（${url}）`,
      };
    }
    const text = await response.text();
    let payload: HealthResponse | null = null;
    try {
      payload = JSON.parse(text) as HealthResponse;
    } catch {
      return {
        ok: false,
        kind: 'protocol',
        message: `【协议错误】健康检查返回的不是 JSON（${url}），请确认这是 Modbus→HTTP/WS 网关而不是普通网页`,
      };
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { ok: false, kind: 'protocol', message: `【协议错误】健康检查 JSON 结构不符合约定（${url}）` };
    }
    if (payload.ok === false) {
      const reason =
        (typeof payload.error === 'string' && payload.error) ||
        (typeof payload.message === 'string' && payload.message) ||
        '网关自报不健康';
      return { ok: false, kind: 'protocol', message: `【协议错误】网关自报不健康：${reason}` };
    }
    const service = typeof payload.service === 'string' ? `服务 ${payload.service}` : '未声明服务名';
    const protocol = typeof payload.protocol === 'string' ? `协议 ${payload.protocol}` : '未声明协议';
    return {
      ok: true,
      message: `网关可达：${base}（${service} / ${protocol}；传输 ${config.protocol.toUpperCase()}，站号 ${config.unitId}）`,
    };
  } catch (error) {
    const classified = classifyGatewayError(error, url, HEALTH_TIMEOUT_MS);
    return { ok: false, kind: classified.kind, message: classified.message };
  }
}

export class ModbusGatewayAdapter implements PLCAdapter {
  readonly id: AdapterId = 'modbus-gateway';
  readonly capabilities = {
    readInputs: true,
    writeOutputs: true,
    scanCounter: true,
    requiresUserGesture: false,
  };

  private state: AdapterState = {
    id: 'modbus-gateway',
    status: 'disconnected',
    modeLabel: '真实 PLC 网关（未连接）',
    capabilities: this.capabilities,
    message: '尚未连接网关',
  };

  private listeners = new Set<(state: AdapterState) => void>();
  private config: GatewayConfig = { ...DEFAULT_GATEWAY_CONFIG };
  private inputs: boolean[] = new Array<boolean>(CHANNEL_COUNT).fill(false);
  private lastSentOutputs: boolean[] | null = null;
  private pollTimer: number | null = null;
  private socket: WebSocket | null = null;
  private consecutiveFailures = 0;
  private inflight = false;
  private pollTicks = 0;
  private outputMismatchStreak = 0;

  private emit(next: Partial<AdapterState>): AdapterState {
    this.state = { ...this.state, ...next };
    this.listeners.forEach((listener) => listener(this.state));
    return this.state;
  }

  private fail(reason: string, kind: GatewayErrorKind = 'http'): Error {
    this.emit({
      status: 'error',
      modeLabel: '真实 PLC 网关（连接失败）',
      message: reason,
      lastError: reason,
      errorKind: kind,
    });
    return new Error(reason);
  }

  async connect(config?: AdapterConfig): Promise<AdapterState> {
    this.config = mergeConfig(this.config, config);
    const errors = validateGatewayConfig(this.config);
    const firstError = Object.values(errors)[0];
    if (firstError) throw this.fail(firstError, 'config');

    const base = normalizeGatewayBase(this.config.gatewayUrl);
    this.consecutiveFailures = 0;
    this.emit({
      status: 'connecting',
      modeLabel: '真实 PLC 网关（连接中）',
      message: `正在探测网关 ${base}…`,
      errorKind: undefined,
    });

    // 两种传输都先做健康检查：先确认「对面是这套网关接口」，再决定建什么通道。
    // 这样设置页的报错能明确区分「网关无响应」与「协议错误」。
    const health = await probeGateway(this.config);
    if (!health.ok) throw this.fail(health.message, health.kind ?? 'http');

    if (this.config.protocol === 'ws') {
      try {
        await this.openSocket();
      } catch (error) {
        throw this.fail(
          error instanceof Error ? error.message : `WebSocket 连接失败：${resolveWsUrl(this.config)}`,
          'protocol',
        );
      }
    } else {
      this.startPolling();
    }

    return this.emit({
      status: 'connected',
      modeLabel: '真实 PLC 网关（已连接）',
      message: `逻辑仍在本地扫描，仅 I/O 走网关（${this.config.protocol.toUpperCase()}）`,
      connectedAt: nowIso(),
      lastError: undefined,
      errorKind: undefined,
    });
  }

  /* ---------------- http 轮询 ---------------- */

  private startPolling(): void {
    this.stopPolling();
    this.pollTimer = window.setInterval(() => {
      void this.pollOnce();
    }, this.config.pollIntervalMs);
    void this.pollOnce();
  }

  private stopPolling(): void {
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private async pollOnce(): Promise<void> {
    if (this.inflight || this.state.status !== 'connected') return;
    this.inflight = true;
    const base = normalizeGatewayBase(this.config.gatewayUrl);
    const url = `${base}/api/coils?start=${this.config.xBase}&count=${CHANNEL_COUNT}&unitId=${this.config.unitId}`;
    try {
      const response = await fetchWithTimeout(url, { headers: authHeaders(this.config) }, this.config.timeoutMs);
      if (!response.ok) throw new Error(`【HTTP 错误】读取输入映像失败：HTTP ${response.status}`);
      const payload = (await response.json().catch(() => {
        throw new Error(`【协议错误】${url} 返回的不是 JSON`);
      })) as CoilsResponse;
      if (!payload || typeof payload !== 'object') {
        throw new Error(`【协议错误】${url} 响应不是对象`);
      }
      if (!Array.isArray(payload.values)) {
        throw new Error(`【协议错误】${url} 缺少 values 数组（应为 boolean[${CHANNEL_COUNT}]）`);
      }
      this.inputs = normalizeChannels(payload.values);
      this.consecutiveFailures = 0;
      this.state = { ...this.state, lastIoAt: nowIso() };
      // 回读 Y 区做一致性校验：每 5 个轮询周期一次，避免把网关压成两倍流量
      this.pollTicks += 1;
      if (this.config.readOutputs && this.pollTicks % 5 === 0) {
        void this.readbackOutputs(base);
      }
    } catch (error) {
      this.noteFailure(classifyGatewayError(error, url, this.config.timeoutMs));
    } finally {
      this.inflight = false;
    }
  }

  /** 回读 Y 区：网关侧线圈与本地输出映像不一致时，连续 3 次才提示（避免瞬时抖动刷屏） */
  private async readbackOutputs(base: string): Promise<void> {
    const url = `${base}/api/coils?start=${this.config.yBase}&count=${CHANNEL_COUNT}&unitId=${this.config.unitId}`;
    try {
      const response = await fetchWithTimeout(url, { headers: authHeaders(this.config) }, this.config.timeoutMs);
      if (!response.ok) return;
      const payload = (await response.json()) as CoilsResponse;
      if (!Array.isArray(payload.values)) return;
      const remote = normalizeChannels(payload.values);
      const expected = this.lastSentOutputs;
      const mismatch = Boolean(expected && remote.some((value, index) => value !== expected[index]));
      this.outputMismatchStreak = mismatch ? this.outputMismatchStreak + 1 : 0;
      this.state = {
        ...this.state,
        lastIoAt: nowIso(),
        message: mismatch
          ? `网关回读与本地输出映像不一致（连续 ${this.outputMismatchStreak} 次），请检查 Y 区地址映射`
          : `逻辑仍在本地扫描，仅 I/O 走网关（${this.config.protocol.toUpperCase()}）`,
      };
      this.listeners.forEach((listener) => listener(this.state));
    } catch {
      // 回读是诊断项，失败不打断输入轮询（真正的断线由输入轮询的失败计数判定）
    }
  }

  /* ---------------- ws 推送 ---------------- */

  private openSocket(): Promise<void> {
    const wsUrl = resolveWsUrl(this.config);
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let socket: WebSocket;
      try {
        socket = new WebSocket(wsUrl);
      } catch {
        reject(new Error(`WebSocket 地址不合法：${wsUrl}`));
        return;
      }
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          socket.close();
        } catch {
          /* 忽略关闭异常 */
        }
        reject(new Error(`WebSocket 连接超时（${WS_OPEN_TIMEOUT_MS}ms）：${wsUrl}`));
      }, WS_OPEN_TIMEOUT_MS);

      socket.onopen = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        this.socket = socket;
        this.bindSocket(socket);
        resolve();
      };
      socket.onerror = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(new Error(`WebSocket 连接失败：${wsUrl}（请确认网关已启动，且 wss/ws 未被浏览器拦截）`));
      };
      socket.onclose = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(new Error(`WebSocket 连接被关闭：${wsUrl}`));
      };
    });
  }

  private bindSocket(socket: WebSocket): void {
    socket.onmessage = (event: MessageEvent<string>) => {
      try {
        const payload = JSON.parse(String(event.data)) as {
          type?: string;
          inputs?: unknown;
          outputs?: unknown;
          scanCount?: unknown;
        };
        if (payload.type && payload.type !== 'io') return;
        if (payload.inputs) this.inputs = normalizeChannels(payload.inputs);
        if (payload.outputs) this.lastSentOutputs = normalizeChannels(payload.outputs);
        this.consecutiveFailures = 0;
        this.state = { ...this.state, lastIoAt: nowIso() };
      } catch {
        this.state = { ...this.state, lastError: '网关推送的消息不是合法 JSON，已忽略' };
      }
    };
    socket.onerror = () => {
      this.noteFailure({ kind: 'unreachable', message: '【网关无响应】WebSocket 连接异常' });
    };
    socket.onclose = () => {
      if (this.state.status === 'connected') {
        this.emit({
          status: 'error',
          message: '网关 WebSocket 已断开',
          lastError: '网关 WebSocket 已断开',
          errorKind: 'unreachable',
        });
      }
    };
  }

  /* ---------------- 失败计数 ---------------- */

  private noteFailure(error: { kind: GatewayErrorKind; message: string }): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= FAILURE_THRESHOLD) {
      this.stopPolling();
      if (this.socket) {
        try {
          this.socket.close();
        } catch {
          /* 忽略关闭异常 */
        }
        this.socket = null;
      }
      this.emit({
        status: 'error',
        modeLabel: '真实 PLC 网关（连接中断）',
        message: `连续 ${FAILURE_THRESHOLD} 次 I/O 失败：${error.message}`,
        lastError: error.message,
        errorKind: error.kind,
      });
      return;
    }
    // 未达阈值只记录最近错误，不打断扫描
    this.state = { ...this.state, lastError: error.message, errorKind: error.kind };
  }

  async disconnect(): Promise<void> {
    this.stopPolling();
    if (this.socket) {
      const socket = this.socket;
      this.socket = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        socket.close();
      } catch {
        /* 忽略关闭异常 */
      }
    }
    this.inflight = false;
    this.lastSentOutputs = null;
    this.emit({
      status: 'disconnected',
      modeLabel: '真实 PLC 网关（未连接）',
      message: '已断开网关',
      connectedAt: undefined,
    });
  }

  async readInputs(): Promise<{ inputs: boolean[]; at: string }> {
    // 永远返回缓存：网络 IO 在后台，扫描周期不被阻塞（§11.7）
    return { inputs: this.inputs, at: this.state.lastIoAt ?? nowIso() };
  }

  async writeOutputs(outputs: boolean[]): Promise<void> {
    const normalized = normalizeChannels(outputs);
    if (this.state.status !== 'connected') return;
    if (this.lastSentOutputs && this.lastSentOutputs.every((value, index) => value === normalized[index])) {
      return;
    }
    this.lastSentOutputs = normalized;

    if (this.config.protocol === 'ws') {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify({ type: 'io', outputs: normalized, ts: nowIso() }));
      }
      return;
    }
    // http 模式：不阻塞扫描帧，异步下发
    void this.postOutputs(normalized);
  }

  private async postOutputs(values: boolean[]): Promise<void> {
    const base = normalizeGatewayBase(this.config.gatewayUrl);
    const url = `${base}/api/coils`;
    try {
      const response = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders(this.config) },
          body: JSON.stringify({ start: this.config.yBase, values, unitId: this.config.unitId }),
        },
        this.config.timeoutMs,
      );
      if (!response.ok) throw new Error(`【HTTP 错误】下发输出映像失败：HTTP ${response.status}`);
      this.consecutiveFailures = 0;
      this.state = { ...this.state, lastIoAt: nowIso() };
    } catch (error) {
      this.noteFailure(classifyGatewayError(error, url, this.config.timeoutMs));
    }
  }

  getStatus(): AdapterState {
    return this.state;
  }

  onStateChange(handler: (state: AdapterState) => void): () => void {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }

  /** 设置页展示当前生效配置（不发起 IO） */
  getConfig(): GatewayConfig {
    return { ...this.config };
  }

  /** 供外部（设置页）复用同一份 AdapterConfig 映射 */
  toConfig(): AdapterConfig {
    return toAdapterConfig(this.config);
  }
}
