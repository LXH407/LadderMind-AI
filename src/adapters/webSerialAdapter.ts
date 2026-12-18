/**
 * WebSerialAdapter（阶段 5，docs/design.md §11.3）。
 *
 * 定位：证明「适配器层可扩展」的最小闭环 —— 选择串口 → 打开 → 读到字节 → 状态 connected。
 * **不做协议解析**：不解析 Modbus RTU 帧，不识别任何 PLC 厂商协议；
 * `readInputs` 恒返回全 false，`writeOutputs` 只记录日志。
 *
 * 浏览器约束：
 * - `requestPort()` 必须在用户手势（点击）中被调用，因此 `connect()` 的第一句就是发起请求；
 * - 不自动重连（避免反复弹出权限框），不缓存端口权限之外的任何信息；
 * - 任何异常都以中文可读原因抛出，由注册表负责回退 MockPLCAdapter。
 */
import type { AdapterConfig, AdapterId, AdapterState, PLCAdapter } from '../types';
import { nowIso } from '../utils/time';

export const WEB_SERIAL_UNSUPPORTED = '当前浏览器不支持 Web Serial，请使用 Chrome/Edge 桌面版';
export const WEB_SERIAL_HINT = '实验性功能：仅验证串口可达，未实现 PLC 协议';

const CHANNEL_COUNT = 18;
const DEFAULT_BAUD_RATE = 9600;
/** 等待用户在系统弹窗里选串口的上限 */
const REQUEST_TIMEOUT_MS = 10_000;
const OPEN_TIMEOUT_MS = 5_000;

/* ---------- Web Serial 的最小类型声明（TS DOM lib 尚未包含） ---------- */

interface SerialPortInfoLike {
  usbVendorId?: number;
  usbProductId?: number;
}

interface SerialPortLike {
  readable?: ReadableStream<Uint8Array> | null;
  open(options: {
    baudRate: number;
    dataBits?: number;
    stopBits?: number;
    parity?: 'none' | 'even' | 'odd';
    bufferSize?: number;
  }): Promise<void>;
  close(): Promise<void>;
  getInfo?(): SerialPortInfoLike;
}

interface SerialLike {
  requestPort(options?: { filters?: SerialPortInfoLike[] }): Promise<SerialPortLike>;
  getPorts(): Promise<SerialPortLike[]>;
}

function getSerial(): SerialLike | null {
  if (typeof navigator === 'undefined') return null;
  const candidate = (navigator as Navigator & { serial?: SerialLike }).serial;
  return candidate ?? null;
}

/** 能力检测：浏览器是否提供 Web Serial（不做任何权限请求） */
export function isWebSerialSupported(): boolean {
  return getSerial() !== null;
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** 把浏览器抛出的 DOMException 翻译成可执行的中文提示 */
function describeSerialError(error: unknown, phase: 'request' | 'open'): string {
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : '';
  if (name === 'NotFoundError') return '未选择串口设备';
  if (name === 'SecurityError') return '浏览器拒绝了串口访问：请在页面内点击按钮后重试';
  if (name === 'NetworkError') return '串口打开失败：设备可能已被其他程序占用或已拔出';
  if (name === 'InvalidStateError') return '串口已被打开，请先关闭其他串口调试工具';
  if (message) return message;
  return phase === 'request' ? '未选择串口设备' : '串口打开失败';
}

export interface WebSerialDiagnostics {
  bytesRead: number;
  portLabel: string;
}

export class WebSerialAdapter implements PLCAdapter {
  readonly id: AdapterId = 'webserial';
  readonly capabilities = {
    readInputs: true,
    writeOutputs: true,
    scanCounter: false,
    requiresUserGesture: true,
  };

  private state: AdapterState = {
    id: 'webserial',
    status: 'disconnected',
    modeLabel: 'Web Serial（未连接）',
    capabilities: this.capabilities,
    message: WEB_SERIAL_HINT,
  };

  private listeners = new Set<(state: AdapterState) => void>();
  private port: SerialPortLike | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private pumpTask: Promise<void> | null = null;
  private bytesRead = 0;
  private lastOutputs: boolean[] = new Array<boolean>(CHANNEL_COUNT).fill(false);
  private portLabel = '未知设备';

  private emit(next: Partial<AdapterState>): AdapterState {
    this.state = { ...this.state, ...next };
    this.listeners.forEach((listener) => listener(this.state));
    return this.state;
  }

  private fail(error: unknown, phase: 'request' | 'open'): Error {
    const reason = error instanceof Error && error.message && !(error instanceof DOMException)
      ? error.message
      : describeSerialError(error, phase);
    this.emit({ status: 'error', message: reason, lastError: reason });
    return new Error(reason);
  }

  async connect(config?: AdapterConfig): Promise<AdapterState> {
    const serial = getSerial();
    if (!serial) {
      const error = new Error(WEB_SERIAL_UNSUPPORTED);
      this.emit({ status: 'error', message: WEB_SERIAL_UNSUPPORTED, lastError: WEB_SERIAL_UNSUPPORTED });
      throw error;
    }

    this.emit({ status: 'connecting', message: '请在浏览器弹窗中选择串口设备…' });

    const filters = (config?.serialFilters ?? []).filter(
      (filter) => typeof filter.usbVendorId === 'number' || typeof filter.usbProductId === 'number',
    );

    // 关键：requestPort() 必须是本函数内第一个异步动作，否则会丢失用户手势
    let port: SerialPortLike;
    try {
      const request = serial.requestPort(filters.length > 0 ? { filters } : undefined);
      port = await withTimeout(request, REQUEST_TIMEOUT_MS, '未选择串口设备（10 秒内未选择）');
    } catch (error) {
      throw this.fail(error, 'request');
    }

    try {
      await withTimeout(
        port.open({
          baudRate: config?.baudRate ?? DEFAULT_BAUD_RATE,
          dataBits: 8,
          stopBits: 1,
          parity: 'none',
        }),
        OPEN_TIMEOUT_MS,
        '打开串口超时（5 秒）',
      );
    } catch (error) {
      throw this.fail(error, 'open');
    }

    this.port = port;
    const info = port.getInfo?.() ?? {};
    this.portLabel =
      typeof info.usbVendorId === 'number'
        ? `USB ${info.usbVendorId.toString(16)}:${(info.usbProductId ?? 0).toString(16)}`
        : '已授权串口';
    this.bytesRead = 0;
    this.startPump();

    return this.emit({
      status: 'connected',
      modeLabel: 'Web Serial（已连接）',
      message: WEB_SERIAL_HINT,
      connectedAt: nowIso(),
    });
  }

  /** 读循环只累计字节数，用于证明「串口可达」；不做协议解析 */
  private startPump(): void {
    const readable = this.port?.readable;
    if (!readable) return;
    const reader = readable.getReader();
    this.reader = reader;
    this.pumpTask = (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value) this.bytesRead += value.byteLength;
        }
      } catch (error) {
        if (this.state.status === 'connected') {
          const reason = `串口读取中断：${describeSerialError(error, 'open')}`;
          this.emit({ status: 'error', message: reason, lastError: reason });
        }
      }
    })();
  }

  async disconnect(): Promise<void> {
    const reader = this.reader;
    this.reader = null;
    if (reader) {
      try {
        await reader.cancel();
      } catch {
        /* 串口已断开时 cancel 可能抛错，忽略 */
      }
      try {
        reader.releaseLock();
      } catch {
        /* 忽略：releaseLock 在流已关闭时会抛错 */
      }
    }
    if (this.pumpTask) {
      await this.pumpTask.catch(() => undefined);
      this.pumpTask = null;
    }
    if (this.port) {
      try {
        await this.port.close();
      } catch {
        /* 忽略：设备已拔出时 close 会抛错 */
      }
      this.port = null;
    }
    this.emit({ status: 'disconnected', modeLabel: 'Web Serial（未连接）', message: '已断开串口', connectedAt: undefined });
  }

  async readInputs(): Promise<{ inputs: boolean[]; at: string }> {
    const at = nowIso();
    if (this.state.status === 'connected') {
      // 只在内部记录，不 emit：扫描期高频调用，避免无意义渲染
      this.state = { ...this.state, lastIoAt: at };
    }
    return { inputs: new Array<boolean>(CHANNEL_COUNT).fill(false), at };
  }

  async writeOutputs(outputs: boolean[]): Promise<void> {
    const normalized = new Array<boolean>(CHANNEL_COUNT).fill(false);
    for (let i = 0; i < normalized.length; i += 1) normalized[i] = Boolean(outputs[i]);
    const changed = normalized.some((value, index) => value !== this.lastOutputs[index]);
    this.lastOutputs = normalized;
    if (changed) {
      const onCount = normalized.filter(Boolean).length;
      console.debug(`[adapter:webserial] 输出映像变化（仅记录，未下发协议）：${onCount} 个 Y 为 ON`);
      this.state = { ...this.state, lastIoAt: nowIso() };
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

  /** 设置页诊断：已读字节数 + 端口标识（不参与 PLCAdapter 接口） */
  getDiagnostics(): WebSerialDiagnostics {
    return { bytesRead: this.bytesRead, portLabel: this.portLabel };
  }
}

/** 设置页「连接测试」用：只做能力检测，不触发权限弹窗 */
export async function probeWebSerial(): Promise<{ supported: boolean; grantedPorts: number; message: string }> {
  const serial = getSerial();
  if (!serial) return { supported: false, grantedPorts: 0, message: WEB_SERIAL_UNSUPPORTED };
  try {
    const ports = await serial.getPorts();
    return {
      supported: true,
      grantedPorts: ports.length,
      message:
        ports.length > 0
          ? `浏览器支持 Web Serial，已授权 ${ports.length} 个串口（点击「连接」可直接打开）`
          : '浏览器支持 Web Serial，但尚未授权任何串口（点击「连接」会弹出选择框）',
    };
  } catch {
    return { supported: true, grantedPorts: 0, message: '浏览器支持 Web Serial，但读取已授权串口失败' };
  }
}
