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
import type { AdapterConfig, AdapterId, AdapterState, PLCAdapter } from '../types';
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
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : '';
  if (name === 'AbortError') return `网关请求超时（${timeoutMs}ms）：${url}`;
  // fetch 因 CORS / DNS / 连接拒绝统一抛 TypeError: Failed to fetch
  if (error instanceof TypeError) {
    return `网关无响应（${url}），请确认网关已启动，并允许本站跨域（CORS: Access-Control-Allow-Origin）`;
  }
  return message || `网关请求失败：${url}`;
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

/** 设置页「连接测试」：只做健康检查，不建立轮询 / WS 长连接 */
export async function probeGateway(config: GatewayConfig): Promise<{ ok: boolean; message: string }> {
  const errors = validateGatewayConfig(config);
  const firstError = Object.values(errors)[0];
  if (firstError) return { ok: false, message: firstError };
  const base = normalizeGatewayBase(config.gatewayUrl);
  const url = `${base}/api/health`;
  try {
    const response = await fetchWithTimeout(url, { headers: authHeaders(config) }, HEALTH_TIMEOUT_MS);
    if (!response.ok) {
      return { ok: false, message: `网关健康检查返回 HTTP ${response.status}（${url}）` };
    }
    return { ok: true, message: `网关可达：${base}（协议 ${config.protocol.toUpperCase()}，站号 ${config.unitId}）` };
  } catch (error) {
    return { ok: false, message: describeGatewayError(error, url, HEALTH_TIMEOUT_MS) };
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

  private emit(next: Partial<AdapterState>): AdapterState {
    this.state = { ...this.state, ...next };
    this.listeners.forEach((listener) => listener(this.state));
    return this.state;
  }

  private fail(reason: string): Error {
    this.emit({ status: 'error', modeLabel: '真实 PLC 网关（连接失败）', message: reason, lastError: reason });
    return new Error(reason);
  }

  async connect(config?: AdapterConfig): Promise<AdapterState> {
    this.config = mergeConfig(this.config, config);
    const errors = validateGatewayConfig(this.config);
    const firstError = Object.values(errors)[0];
    if (firstError) throw this.fail(firstError);

    const base = normalizeGatewayBase(this.config.gatewayUrl);
    this.consecutiveFailures = 0;
    this.emit({ status: 'connecting', modeLabel: '真实 PLC 网关（连接中）', message: `正在探测网关 ${base}…` });

    if (this.config.protocol === 'ws') {
      try {
        await this.openSocket();
      } catch (error) {
        throw this.fail(error instanceof Error ? error.message : `WebSocket 连接失败：${resolveWsUrl(this.config)}`);
      }
    } else {
      const health = await probeGateway(this.config);
      if (!health.ok) throw this.fail(health.message);
      this.startPolling();
    }

    return this.emit({
      status: 'connected',
      modeLabel: '真实 PLC 网关（已连接）',
      message: `逻辑仍在本地扫描，仅 I/O 走网关（${this.config.protocol.toUpperCase()}）`,
      connectedAt: nowIso(),
      lastError: undefined,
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
      if (!response.ok) throw new Error(`读取输入映像失败：HTTP ${response.status}`);
      const payload = (await response.json()) as CoilsResponse;
      this.inputs = normalizeChannels(payload.values);
      this.consecutiveFailures = 0;
      this.state = { ...this.state, lastIoAt: nowIso() };
    } catch (error) {
      this.noteFailure(describeGatewayError(error, url, this.config.timeoutMs));
    } finally {
      this.inflight = false;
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
      this.noteFailure('网关 WebSocket 连接异常');
    };
    socket.onclose = () => {
      if (this.state.status === 'connected') {
        this.emit({
          status: 'error',
          message: '网关 WebSocket 已断开',
          lastError: '网关 WebSocket 已断开',
        });
      }
    };
  }

  /* ---------------- 失败计数 ---------------- */

  private noteFailure(reason: string): void {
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
        message: `连续 ${FAILURE_THRESHOLD} 次 I/O 失败：${reason}`,
        lastError: reason,
      });
      return;
    }
    // 未达阈值只记录最近错误，不打断扫描
    this.state = { ...this.state, lastError: reason };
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
      if (!response.ok) throw new Error(`下发输出映像失败：HTTP ${response.status}`);
      this.consecutiveFailures = 0;
      this.state = { ...this.state, lastIoAt: nowIso() };
    } catch (error) {
      this.noteFailure(describeGatewayError(error, url, this.config.timeoutMs));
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
