#!/usr/bin/env node
/**
 * LadderMind AI · 本地网关 stub（零第三方依赖）
 *
 * 用途：在没有真实 Modbus 网关 / PLC 的环境里，端到端验证前端的
 * `ModbusGatewayAdapter` 链路（连接 → 读输入 → 写输出 → 状态回报 → 断线 → 重连）。
 *
 * ⚠️ 边界：这只是「网关适配器链路验证」，**不是厂商协议实现**。
 * 它不解析 Modbus RTU/TCP 帧，也不模拟西门子 / 三菱 / 欧姆龙等任何厂商的 PLC。
 * 真实 PLC 仍需要厂商网关或协议转换器（详见 README 与 docs/deployment.md）。
 *
 * 启动：
 *   node tools/gateway-stub/gateway-stub.mjs [--port 8080] [--host 127.0.0.1] [--ws-path /ws] [--token xxx]
 *
 * HTTP 接口（与 src/adapters/modbusGatewayAdapter.ts 的契约一致）：
 *   GET  /api/health                          健康检查（返回服务信息与地址映射）
 *   GET  /api/inputs                          读输入映像 X0..X17
 *   GET  /api/coils?start=0&count=18          读线圈（统一线圈空间：X / Y / M）
 *   POST /api/coils  {start,values[]}         写线圈（前端写输出时 start=100）
 *   POST /api/force  {address:"X0",value:true} 或 {start,values[]} 强制输入
 *   GET  /api/memory                          调试：I/Q/M 三张表全量快照
 *   POST /api/admin/offline {offline:true}    模拟「网关断开」（保留进程，关闭 WS 并拒绝请求）
 *   POST /api/admin/shutdown                  进程退出（模拟网关掉电）
 *
 * WebSocket（同一端口，默认路径 /ws）：
 *   服务端每 100ms 推送 {type:'io', inputs[], outputs[], scanCount, ts}
 *   客户端可发     {type:'io', outputs[]} 写输出；{type:'ping'} 保活
 *
 * 地址映射（与前端 gatewayConfig 默认值一致）：
 *   X0..X17  → 线圈 0..17      （GET /api/coils?start=0&count=18）
 *   Y0..Y17  → 线圈 100..117   （前端 yBase=100）
 *   M0..M31  → 线圈 200..231
 */
import { createHash } from 'node:crypto';
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const DEFAULTS = {
  host: '127.0.0.1',
  port: 8080,
  wsPath: '/ws',
  token: '',
  count: 18,
  xBase: 0,
  yBase: 100,
  mBase: 200,
  mCount: 32,
  pushIntervalMs: 100,
};

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export function createGatewayState(options = {}) {
  const config = { ...DEFAULTS, ...options };
  return {
    config,
    /** 输入映像（X） */
    inputs: new Array(config.count).fill(false),
    /** 输出映像（Y，前端写入） */
    outputs: new Array(config.count).fill(false),
    /** 中间继电器（M） */
    m: new Array(config.mCount).fill(false),
    scanCount: 0,
    offline: false,
    startedAt: Date.now(),
    lastWriteAt: null,
    lastForceAt: null,
    writeCount: 0,
  };
}

/* ------------------------------- 工具 ------------------------------- */

function json(res, status, body, extraHeaders = {}) {
  const payload = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    ...extraHeaders,
  });
  res.end(payload);
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new Error('请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

/** 统一直流线圈地址 → 区域 + 下标；越界返回 null */
function locate(state, address) {
  const { xBase, yBase, mBase, count, mCount } = state.config;
  if (address >= xBase && address < xBase + count) return { area: 'X', index: address - xBase };
  if (address >= yBase && address < yBase + count) return { area: 'Y', index: address - yBase };
  if (address >= mBase && address < mBase + mCount) return { area: 'M', index: address - mBase };
  return null;
}

function readAt(state, address) {
  const slot = locate(state, address);
  if (!slot) return false;
  if (slot.area === 'X') return state.inputs[slot.index];
  if (slot.area === 'Y') return state.outputs[slot.index];
  return state.m[slot.index];
}

function writeAt(state, address, value) {
  const slot = locate(state, address);
  if (!slot) return false;
  if (slot.area === 'X') state.inputs[slot.index] = Boolean(value);
  else if (slot.area === 'Y') state.outputs[slot.index] = Boolean(value);
  else state.m[slot.index] = Boolean(value);
  return true;
}

function readRange(state, start, count) {
  return Array.from({ length: count }, (_, index) => readAt(state, start + index));
}

/** "X0" / "Y12" / "M3" → 统一线圈地址 */
function parseAddress(state, address) {
  const matched = /^([XYM])(\d+)$/i.exec(String(address ?? '').trim());
  if (!matched) return null;
  const area = matched[1].toUpperCase();
  const index = Number(matched[2]);
  const base = area === 'X' ? state.config.xBase : area === 'Y' ? state.config.yBase : state.config.mBase;
  return base + index;
}

function snapshot(state) {
  return {
    type: 'io',
    inputs: [...state.inputs],
    outputs: [...state.outputs],
    m: [...state.m],
    scanCount: state.scanCount,
    ts: new Date().toISOString(),
  };
}

/* --------------------------- 最小 WS 实现 --------------------------- */

function wsAccept(key) {
  return createHash('sha1').update(key + WS_GUID).digest('base64');
}

function encodeFrame(opcode, payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload ?? ''), 'utf8');
  const length = data.length;
  let header;
  if (length < 126) {
    header = Buffer.from([0x80 | opcode, length]);
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([header, data]);
}

/** 从累积缓冲区里切出完整帧（客户端帧必须带 mask） */
function decodeFrames(client, chunk) {
  client.buffer = Buffer.concat([client.buffer, chunk]);
  const frames = [];
  for (;;) {
    const buffer = client.buffer;
    if (buffer.length < 2) break;
    const opcode = buffer[0] & 0x0f;
    const masked = (buffer[1] & 0x80) !== 0;
    let length = buffer[1] & 0x7f;
    let offset = 2;
    if (length === 126) {
      if (buffer.length < 4) break;
      length = buffer.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (buffer.length < 10) break;
      length = Number(buffer.readBigUInt64BE(2));
      offset = 10;
    }
    const maskLength = masked ? 4 : 0;
    if (buffer.length < offset + maskLength + length) break;
    const mask = masked ? buffer.subarray(offset, offset + 4) : null;
    const payload = Buffer.from(buffer.subarray(offset + maskLength, offset + maskLength + length));
    if (mask) {
      for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
    }
    client.buffer = buffer.subarray(offset + maskLength + length);
    frames.push({ opcode, payload });
  }
  return frames;
}

/* ------------------------------ 服务 ------------------------------ */

export function createGatewayStub(options = {}) {
  const state = createGatewayState(options);
  const clients = new Set();
  const sockets = new Set();
  const logLines = [];
  let pushTimer = null;
  let closed = false;

  const log = (event, detail = {}) => {
    const line = `[${new Date().toISOString()}] ${event} ${JSON.stringify(detail)}`;
    logLines.push(line);
    if (logLines.length > 500) logLines.shift();
    if (!options.silent) process.stdout.write(`${line}\n`);
  };

  log('stub:start', {
    host: state.config.host,
    port: state.config.port,
    wsPath: state.config.wsPath,
    xBase: state.config.xBase,
    yBase: state.config.yBase,
    count: state.config.count,
  });

  const broadcast = () => {
    state.scanCount += 1;
    const frame = encodeFrame(0x1, JSON.stringify(snapshot(state)));
    for (const client of clients) {
      if (client.socket.destroyed) {
        clients.delete(client);
        continue;
      }
      client.socket.write(frame);
    }
  };

  const closeClients = () => {
    for (const client of clients) {
      try {
        client.socket.write(encodeFrame(0x8, Buffer.from([0x03, 0xe8])));
        client.socket.end();
      } catch {
        /* 忽略关闭异常 */
      }
      clients.delete(client);
    }
  };

  const sendTo = (client, payload) => {
    if (client.socket.destroyed) return;
    client.socket.write(encodeFrame(0x1, JSON.stringify(payload)));
  };

  const authorized = (req) => {
    if (!state.config.token) return true;
    const header = req.headers.authorization ?? '';
    return header === `Bearer ${state.config.token}`;
  };

  const handleHttp = async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    // CORS 预检：浏览器在 POST JSON 前会先发 OPTIONS
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type,Authorization',
        'Access-Control-Max-Age': '600',
      });
      res.end();
      return;
    }

    if (!authorized(req)) {
      log('http:unauthorized', { path: pathname });
      json(res, 401, { ok: false, error: '缺少或非法 Authorization（Bearer token）' });
      return;
    }

    if (pathname === '/api/admin/offline') {
      const body = req.method === 'POST' ? await readBody(req).catch(() => ({})) : {};
      state.offline = body.offline !== false;
      log('admin:offline', { offline: state.offline });
      if (state.offline) closeClients();
      json(res, 200, { ok: true, offline: state.offline });
      return;
    }

    if (pathname === '/api/admin/shutdown') {
      log('admin:shutdown', {});
      json(res, 200, { ok: true, stopping: true });
      setTimeout(() => {
        closeClients();
        server.close(() => process.exit(0));
        for (const socket of sockets) socket.destroy();
      }, 30).unref?.();
      return;
    }

    if (pathname === '/api/health') {
      if (state.offline) {
        log('http:health:offline', {});
        json(res, 503, { ok: false, error: 'gateway offline（模拟断开）' });
        return;
      }
      log('http:health', {});
      json(res, 200, {
        ok: true,
        service: 'laddermind-gateway-stub',
        protocol: 'modbus-tcp',
        simulated: true,
        unitId: Number(url.searchParams.get('unitId') ?? 1),
        coils: { xBase: state.config.xBase, yBase: state.config.yBase, count: state.config.count },
        scanCount: state.scanCount,
        uptimeMs: Date.now() - state.startedAt,
      });
      return;
    }

    if (state.offline) {
      log('http:offline', { path: pathname, method: req.method });
      json(res, 503, { ok: false, error: 'gateway offline（模拟断开）' });
      return;
    }

    if (pathname === '/api/inputs' && req.method === 'GET') {
      const values = [...state.inputs];
      log('http:inputs:read', { values: values.map((value) => (value ? 1 : 0)).join('') });
      json(res, 200, { values, ts: new Date().toISOString(), scanCount: state.scanCount });
      return;
    }

    if (pathname === '/api/coils' && req.method === 'GET') {
      const start = Number(url.searchParams.get('start') ?? state.config.xBase);
      const count = Math.min(256, Math.max(1, Number(url.searchParams.get('count') ?? state.config.count)));
      const values = readRange(state, start, count);
      if (start === state.config.xBase) {
        log('http:coils:read-inputs', { start, count, values: values.map((value) => (value ? 1 : 0)).join('') });
      } else if (start === state.config.yBase) {
        log('http:coils:read-outputs', { start, count, values: values.map((value) => (value ? 1 : 0)).join('') });
      } else {
        log('http:coils:read', { start, count, count1: values.filter(Boolean).length });
      }
      json(res, 200, { values, ts: new Date().toISOString(), scanCount: state.scanCount });
      return;
    }

    if (pathname === '/api/coils' && req.method === 'POST') {
      const body = await readBody(req).catch((error) => ({ error: error.message }));
      if (body.error) {
        json(res, 400, { ok: false, error: body.error });
        return;
      }
      const start = Number(body.start ?? state.config.yBase);
      const values = Array.isArray(body.values) ? body.values : [];
      values.forEach((value, index) => {
        if (!writeAt(state, start + index, value)) {
          // 越界地址忽略，但记录下来便于排障
          log('http:coils:out-of-range', { address: start + index });
        }
      });
      state.lastWriteAt = new Date().toISOString();
      state.writeCount += 1;
      log('http:coils:write', {
        start,
        values: values.map((value) => (value ? 1 : 0)).join(''),
        y: state.outputs.map((value) => (value ? 1 : 0)).join(''),
      });
      json(res, 200, { ok: true, start, count: values.length, ts: state.lastWriteAt, scanCount: state.scanCount });
      return;
    }

    if (pathname === '/api/force' && req.method === 'POST') {
      const body = await readBody(req).catch((error) => ({ error: error.message }));
      if (body.error) {
        json(res, 400, { ok: false, error: body.error });
        return;
      }
      if (typeof body.address === 'string') {
        const address = parseAddress(state, body.address);
        if (address === null) {
          json(res, 400, { ok: false, error: `无法解析地址：${body.address}` });
          return;
        }
        writeAt(state, address, body.value);
        state.lastForceAt = new Date().toISOString();
        log('http:force', { address: body.address, value: Boolean(body.value) });
      } else if (Array.isArray(body.values)) {
        const start = Number(body.start ?? state.config.xBase);
        body.values.forEach((value, index) => writeAt(state, start + index, value));
        state.lastForceAt = new Date().toISOString();
        log('http:force', {
          start,
          values: body.values.map((value) => (value ? 1 : 0)).join(''),
        });
      } else {
        json(res, 400, { ok: false, error: 'force 需要 address 或 values' });
        return;
      }
      json(res, 200, { ok: true, inputs: [...state.inputs], ts: state.lastForceAt });
      return;
    }

    if (pathname === '/api/memory' && req.method === 'GET') {
      json(res, 200, {
        ok: true,
        x: [...state.inputs],
        y: [...state.outputs],
        m: [...state.m],
        scanCount: state.scanCount,
        writeCount: state.writeCount,
        lastWriteAt: state.lastWriteAt,
        lastForceAt: state.lastForceAt,
        log: logLines.slice(-30),
      });
      return;
    }

    json(res, 404, { ok: false, error: `未知路由：${req.method} ${pathname}` });
  };

  const server = http.createServer((req, res) => {
    handleHttp(req, res).catch((error) => {
      json(res, 500, { ok: false, error: error?.message ?? '网关内部错误' });
    });
  });

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  server.on('upgrade', (req, socket) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
    if (url.pathname !== state.config.wsPath) {
      socket.end('HTTP/1.1 404 Not Found\r\n\r\n');
      return;
    }
    if (state.offline) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\n\r\n');
      return;
    }
    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }
    const headers = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${wsAccept(String(key))}`,
      '\r\n',
    ];
    socket.write(headers.join('\r\n'));
    const client = { socket, buffer: Buffer.alloc(0) };
    clients.add(client);
    log('ws:open', { clients: clients.size });
    sendTo(client, snapshot(state));

    socket.on('data', (chunk) => {
      for (const frame of decodeFrames(client, chunk)) {
        if (frame.opcode === 0x8) {
          clients.delete(client);
          try {
            socket.write(encodeFrame(0x8, Buffer.from([0x03, 0xe8])));
          } catch {
            /* 忽略 */
          }
          socket.end();
          log('ws:close', { clients: clients.size });
          return;
        }
        if (frame.opcode === 0x9) {
          socket.write(encodeFrame(0xa, frame.payload));
          continue;
        }
        if (frame.opcode !== 0x1) continue;
        let payload;
        try {
          payload = JSON.parse(frame.payload.toString('utf8'));
        } catch {
          log('ws:bad-json', {});
          continue;
        }
        if (payload.type === 'ping') {
          sendTo(client, { type: 'pong', ts: new Date().toISOString() });
          continue;
        }
        if (payload.type === 'io' && Array.isArray(payload.outputs)) {
          payload.outputs.forEach((value, index) => writeAt(state, state.config.yBase + index, value));
          state.writeCount += 1;
          state.lastWriteAt = new Date().toISOString();
          log('ws:write', {
            y: state.outputs.map((value) => (value ? 1 : 0)).join(''),
          });
          sendTo(client, snapshot(state));
        }
      }
    });

    socket.on('error', () => {
      clients.delete(client);
    });
    socket.on('close', () => {
      clients.delete(client);
    });
  });

  const start = () =>
    new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(state.config.port, state.config.host, () => {
        pushTimer = setInterval(broadcast, state.config.pushIntervalMs);
        pushTimer.unref?.();
        resolve({ port: state.config.port, host: state.config.host });
      });
    });

  const stop = () =>
    new Promise((resolve) => {
      if (closed) return resolve();
      closed = true;
      if (pushTimer) clearInterval(pushTimer);
      closeClients();
      server.close(() => resolve());
      for (const socket of sockets) socket.destroy();
    });

  return { state, server, start, stop, logLines, clients };
}

/* ------------------------------ CLI ------------------------------ */

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  const stub = createGatewayStub({
    host: args.host ? String(args.host) : DEFAULTS.host,
    port: args.port ? Number(args.port) : DEFAULTS.port,
    wsPath: args['ws-path'] ? String(args['ws-path']) : DEFAULTS.wsPath,
    token: args.token ? String(args.token) : '',
  });
  stub.start().then(({ host, port }) => {
    process.stdout.write(`gateway-stub listening on http://${host}:${port} (ws ${stub.state.config.wsPath})\n`);
  });
  const shutdown = () => {
    process.stdout.write('gateway-stub shutting down\n');
    void stub.stop().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

export default createGatewayStub;
