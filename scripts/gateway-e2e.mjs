#!/usr/bin/env node
/**
 * 网关适配器链路端到端验证（不是厂商协议验证）。
 *
 * 流程：
 *   1. 起本地网关 stub（tools/gateway-stub，零第三方依赖）；
 *   2. 起 dist 静态服务；
 *   3. 无头 Chrome 打开构建产物，在设置页填写地址 / 端口并做三种连接测试
 *      （网关无响应 / 协议错误 / 正常）；
 *   4. 连接真实网关 → 断言顶栏「已连接」；stub 强制 X0 → 前端变量表读到 1；
 *      前端扫描写 Q0.0 → stub 侧 Y 区读到 1；
 *   5. 停掉 stub → 断言 N 秒内回退模拟 PLC 且显示原因、仿真继续跑；
 *   6. 重启 stub → 手动重连成功；
 *   7. 截图：设置页连接成功 / 断线回退 / 重连成功 / stub 日志与状态条同屏。
 *
 * 用法：
 *   npm run gateway:e2e          # 自动 build（若 dist 不存在）+ 全流程
 *   node scripts/gateway-e2e.mjs
 *
 * 环境变量：
 *   GATEWAY_STUB_PORT（默认 18081）   APP_PORT（默认 4176）   CHROME_PATH
 *   E2E_OUT（默认 /workspace/LadderMind-AI/docs/screenshots）
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, '..');
const DIST = path.join(ROOT, 'dist');
const OUT = process.env.E2E_OUT || path.join(ROOT, 'docs/screenshots');
const STUB_PORT = Number(process.env.GATEWAY_STUB_PORT || 8090);
const APP_PORT = Number(process.env.APP_PORT || 4176);
const GATEWAY_URL = `http://127.0.0.1:${STUB_PORT}`;
const APP_URL = `http://127.0.0.1:${APP_PORT}/`;
/** 断线到「已回退」的容忍时间（需求：N 秒内） */
const FALLBACK_BUDGET_MS = 5000;

mkdirSync(OUT, { recursive: true });

const results = [];
const t0 = Date.now();
let lastRecordAt = t0;
function record(name, ok, detail, extra = {}) {
  const now = Date.now();
  const durationMs = now - lastRecordAt;
  lastRecordAt = now;
  results.push({ name, ok, detail, ms: now - t0, durationMs, ...extra });
  const mark = ok ? '\u001b[32mPASS\u001b[0m' : '\u001b[31mFAIL\u001b[0m';
  console.log(`${mark} ${name}${detail ? ` — ${detail}` : ''}（${durationMs}ms）`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ------------------------------ 工具 ------------------------------ */

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/opt/google/chrome/chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/** 静态服务 dist（等价于 vite preview，但不依赖额外进程参数） */
function serveDist() {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '/' || pathname === '') pathname = '/index.html';
    const file = path.join(DIST, pathname.replace(/^\/+/, ''));
    if (!file.startsWith(DIST) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    const body = readFileSync(file);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
    });
    res.end(body);
  });
  return new Promise((resolve) => {
    server.listen(APP_PORT, '127.0.0.1', () => resolve(server));
  });
}

/** 「协议错误」用的假网关：200 + HTML，用来验证连接测试能区分故障位置 */
function serveFakeGateway() {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
    res.end('<!doctype html><html><body>这不是网关</body></html>');
  });
  return new Promise((resolve) => {
    server.listen(STUB_PORT + 1, '127.0.0.1', () => resolve(server));
  });
}

function startStub() {
  const child = spawn(
    process.execPath,
    [path.join(ROOT, 'tools/gateway-stub/gateway-stub.mjs'), '--port', String(STUB_PORT)],
    { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  child.logs = [];
  const collect = (chunk) => {
    const text = String(chunk);
    child.logs.push(text);
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  return child;
}

async function waitForStub(port, timeoutMs = 8000) {
  const started = Date.now();
  for (;;) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (response.ok) return true;
    } catch {
      /* 还没起来 */
    }
    if (Date.now() - started > timeoutMs) return false;
    await sleep(120);
  }
}

async function stubJson(pathname, init) {
  const response = await fetch(`${GATEWAY_URL}${pathname}`, init);
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text.slice(0, 200) };
  }
  return { status: response.status, body };
}

async function waitFor(predicate, timeoutMs, intervalMs = 100) {
  const started = Date.now();
  for (;;) {
    const value = await predicate();
    if (value) return { value, elapsed: Date.now() - started };
    if (Date.now() - started > timeoutMs) return { value: null, elapsed: Date.now() - started };
    await sleep(intervalMs);
  }
}

/* ------------------------------ 页面操作 ------------------------------ */

const clickByText = async (page, selector, text, mode = 'contains') => {
  return page.evaluate(
    (sel, needle, how) => {
      const nodes = [...document.querySelectorAll(sel)];
      const hit =
        nodes.find((node) => (node.textContent || '').replace(/\s+/g, ' ').trim() === needle) ??
        (how === 'contains'
          ? nodes.find((node) => (node.textContent || '').replace(/\s+/g, ' ').includes(needle))
          : null);
      if (!hit) return false;
      hit.click();
      return true;
    },
    selector,
    text,
    mode,
  );
};

const readSetting = (page, labelText) =>
  page.evaluate((label) => {
    const fields = [...document.querySelectorAll('.lm-settings__form label.lm-field')];
    const hit = fields.find((node) => node.querySelector('.lm-field__label')?.textContent.trim() === label);
    if (!hit) return null;
    const input = hit.querySelector('input, select');
    return input ? { value: input.value, tag: input.tagName.toLowerCase() } : null;
  }, labelText);

const setField = async (page, labelText, value) => {
  const handle = await page.evaluateHandle((label) => {
    const fields = [...document.querySelectorAll('.lm-settings__form label.lm-field')];
    const hit = fields.find((node) => node.querySelector('.lm-field__label')?.textContent.trim() === label);
    return hit?.querySelector('input') ?? null;
  }, labelText);
  const element = handle.asElement();
  if (!element) return false;
  await element.click({ clickCount: 3 });
  await page.keyboard.type(String(value));
  await page.keyboard.press('Tab');
  await sleep(120);
  return true;
};

const topbarStatus = (page) =>  page.evaluate(() => {
    const hint = document.querySelector('.lm-plc-switch__hint')?.textContent?.trim() ?? '';
    const fallbackChip = document.querySelector('.lm-status__fallback')?.textContent?.trim() ?? '';
    const adapterBadge =
      [...document.querySelectorAll('.lm-status')]
        .map((node) => node.textContent.replace(/\s+/g, ' ').trim())
        .find((text) => text.includes('PLC 模式')) ?? '';
    const toasts = [...document.querySelectorAll('.lm-toast__text')].map((node) => node.textContent.trim());
    return {
      gatewayHint: hint,
      fallbackChip,
      adapterBadge,
      toasts,
      connected: hint === '已连接',
    };
  });

const readVar = (page, address) =>
  page.evaluate((addr) => {
    const row = document.querySelector(`.lm-var-row[data-address="${addr}"]`);
    if (!row) return null;
    return {
      display: row.querySelector('.lm-addr')?.textContent?.trim() ?? '',
      value: row.querySelector('.lm-value')?.textContent?.trim() ?? '',
      isTrue: Boolean(row.querySelector('.lm-value.is-true')),
      origin: row.querySelector('.lm-origin')?.textContent?.trim() ?? '',
    };
  }, address);

const scanCount = (page) =>
  page.evaluate(() => {
    const span = document.querySelector('.lm-panel--sim .lm-panel__footer .lm-sim__status > span:first-child');
    const text = span?.textContent ?? '';
    const matched = /(\d+)/.exec(text);
    return matched ? Number(matched[1]) : -1;
  });

/* ------------------------------ 主流程 ------------------------------ */

async function main() {
  if (!existsSync(path.join(DIST, 'index.html'))) {
    console.error('缺少 dist/index.html，请先执行 npm run build');
    process.exit(2);
  }

  const chromePath = findChrome();
  if (!chromePath) {
    console.error('未找到 Chrome/Chromium，请设置 CHROME_PATH');
    process.exit(2);
  }

  // 看门狗：任何未捕获的挂起都不该让 CI 卡死
  const watchdog = setTimeout(() => {
    console.error('E2E 超时（180s），强制退出');
    process.exit(1);
  }, 180000);
  watchdog.unref?.();

  const fakeGateway = await serveFakeGateway();
  const appServer = await serveDist();
  let stub = startStub();
  let browser = null;
  let page = null;

  const cleanup = async () => {
    clearTimeout(watchdog);
    if (browser) await browser.close().catch(() => undefined);
    stub.kill('SIGKILL');
    fakeGateway.close();
    appServer.close();
  };

  try {
    await run();
  } finally {
    await cleanup();
  }

  async function run() {
  const stubReady = await waitForStub(STUB_PORT);
  record('E2E-00 本地网关 stub 启动（HTTP + WS）', stubReady, stubReady ? `${GATEWAY_URL}（ws /ws）` : '启动超时');
  if (!stubReady) {
    process.exitCode = 1;
  }

  const allStubLogs = [];
  const collectLogs = () => {
    allStubLogs.push(...stub.logs.join('').split('\n').filter(Boolean));
    stub.logs = [];
  };

  browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--hide-scrollbars'],
    defaultViewport: { width: 1440, height: 900 },
  });
  page = await browser.newPage();
  const consoleErrors = [];
  /** 断线测试期间浏览器必然打印「连接被拒 / 503」，这不是代码错误，单独统计 */
  const networkNoise = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (/ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|net::ERR_|Failed to load resource/.test(text)) {
      networkNoise.push(text.slice(0, 160));
      return;
    }
    consoleErrors.push(text.slice(0, 300));
  });
  page.on('pageerror', (error) => consoleErrors.push(String(error).slice(0, 300)));

  await page.goto(APP_URL, { waitUntil: 'networkidle2', timeout: 45000 });
  await sleep(1200);

  /* ---------- 设置页：地址 / 端口 / 三种连接测试 ---------- */

  const settingsStart = Date.now();
  await page.click('.lm-settings-launcher');
  const settingsOpened = await waitFor(async () => Boolean(await page.$('.lm-settings-card')), 4000);
  record(
    'E2E-01 设置页打开（含按需加载）',
    Boolean(settingsOpened.value),
    `打开耗时 ${Date.now() - settingsStart}ms（懒加载 SettingsOverlay）`,
  );

  // 先测「网关无响应」：stub 未启动的端口（注意：连接测试用「已保存」的配置，必须先后保存）
  await setField(page, '网关地址', 'http://127.0.0.1:18999');
  const portAfterUrl = await readSetting(page, '端口');
  record(
    'E2E-02 设置页可填地址与端口（端口由地址派生）',
    portAfterUrl?.value === '18999',
    `地址 http://127.0.0.1:18999 · 端口框 ${portAfterUrl?.value ?? '—'}`,
  );
  await clickByText(page, '.lm-settings__row button', '保存配置');
  await sleep(150);
  const unreachableStart = Date.now();
  await clickByText(page, '.lm-settings__row button', '测试网关');
  const unreachable = await waitFor(async () => {
    const node = await page.$('.lm-settings__test-result[data-test-kind="unreachable"]');
    return node ? await page.evaluate((el) => el.textContent.trim(), node) : null;
  }, 6000);
  record(
    'E2E-03 连接测试识别「网关无响应」',
    Boolean(unreachable.value),
    `${unreachable.value?.slice(0, 80) ?? '未识别为 unreachable'}（${Date.now() - unreachableStart}ms）`,
  );

  // 再测「协议错误」：对面是 200 的 HTML，不是网关接口
  await setField(page, '网关地址', `http://127.0.0.1:${STUB_PORT + 1}`);
  await clickByText(page, '.lm-settings__row button', '保存配置');
  await sleep(150);
  await clickByText(page, '.lm-settings__row button', '测试网关');
  const protocolTest = await waitFor(async () => {
    const node = await page.$('.lm-settings__test-result[data-test-kind="protocol"]');
    return node ? await page.evaluate((el) => el.textContent.trim(), node) : null;
  }, 6000);
  record(
    'E2E-04 连接测试识别「协议错误」（200 但不是网关 JSON）',
    Boolean(protocolTest.value),
    protocolTest.value ? protocolTest.value.slice(0, 90) : '未识别为 protocol',
  );

  // 正确的 stub：地址 + 端口 + 保存 + 测试
  await setField(page, '网关地址', GATEWAY_URL);
  const okPort = await readSetting(page, '端口');
  await clickByText(page, '.lm-settings__row button', '保存配置');
  await sleep(200);
  await clickByText(page, '.lm-settings__row button', '测试网关');
  const healthy = await waitFor(async () => {
    const node = await page.$('.lm-settings__test-result[data-test-kind="ok"]');
    return node ? await page.evaluate((el) => el.textContent.trim(), node) : null;
  }, 6000);
  record(
    'E2E-05 连接测试通过：网关可达 + 协议匹配',
    Boolean(healthy.value),
    `${healthy.value?.slice(0, 100) ?? '无结果'}（端口 ${okPort?.value ?? '—'}）`,
  );
  await page.screenshot({ path: path.join(OUT, 'gateway-settings-test.png') });

  /* ---------- 连接真实网关 ---------- */

  await page.click('.lm-settings-card__close');
  await sleep(200);
  const connectStart = Date.now();
  await clickByText(page, '.lm-plc-switch__btn', '真实 PLC 网关');
  await waitFor(async () => Boolean(await page.$('.lm-settings__confirm')), 4000);
  await clickByText(page, '.lm-settings__confirm button', '确认切换');
  const connected = await waitFor(async () => {
    const status = await topbarStatus(page);
    return status.gatewayHint === '已连接' ? status : null;
  }, 8000);
  record(
    'E2E-06 连接后顶栏显示「真实 PLC 网关 · 已连接」',
    Boolean(connected.value),
    connected.value
      ? `顶栏 ${connected.value.gatewayHint} / PLC 模式徽标「${connected.value.adapterBadge}」（${Date.now() - connectStart}ms）`
      : '未变为已连接',
  );

  // 打开设置留证 + 运行仿真
  await page.click('.lm-settings-launcher');
  await waitFor(async () => Boolean(await page.$('.lm-settings-card')), 4000);
  await clickByText(page, '.lm-sim__controls button', '运行');
  await sleep(600);
  await page.screenshot({ path: path.join(OUT, 'gateway-settings-connected.png') });

  /* ---------- 读输入：stub 强制 X0 → 前端变量表 ---------- */

  const forceResult = await stubJson('/api/force', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address: 'X0', value: true }),
  });
  record('E2E-07 stub 侧强制 X0 = 1', forceResult.status === 200, `POST /api/force → ${forceResult.status}`);

  const x0 = await waitFor(async () => {
    const row = await readVar(page, 'X0');
    return row && row.isTrue ? row : null;
  }, 5000);
  record(
    'E2E-08 前端变量表读到 X0 = 1（网关 → 前端）',
    Boolean(x0.value),
    x0.value ? `${x0.value.display} = ${x0.value.value}（来源 ${x0.value.origin}）` : '变量表未更新',
  );

  /* ---------- 写输出：前端扫描写 Q0.0 → stub 线圈 ---------- */

  const coilWrite = await waitFor(async () => {
    const { body } = await stubJson('/api/coils?start=100&count=18');
    return body?.values?.[0] ? body : null;
  }, 6000);
  record(
    'E2E-09 前端写 Q0.0 → stub 侧线圈 100（Y0）= 1',
    Boolean(coilWrite.value),
    coilWrite.value
      ? `GET /api/coils?start=100 → values[0]=1，Y 区 ${coilWrite.value.values.map((v) => (v ? 1 : 0)).join('')}`
      : 'stub 未读到线圈写入',
  );
  await page.screenshot({ path: path.join(OUT, 'gateway-connected-io.png') });

  /* ---------- 断线：停 stub → 自动回退 ---------- */

  const beforeKillScan = await scanCount(page);
  collectLogs();
  stub.kill('SIGKILL');
  const fallbackStart = Date.now();
  const fallback = await waitFor(async () => {
    const status = await topbarStatus(page);
    return status.fallbackChip ? status : null;
  }, FALLBACK_BUDGET_MS);
  const fallbackMs = Date.now() - fallbackStart;
  record(
    'E2E-10 停掉 stub → N 秒内转「已回退」',
    Boolean(fallback.value) && fallbackMs <= FALLBACK_BUDGET_MS,
    fallback.value
      ? `回退耗时 ${fallbackMs}ms（预算 ${FALLBACK_BUDGET_MS}ms）；顶栏徽标「${fallback.value.adapterBadge}」`
      : `${FALLBACK_BUDGET_MS}ms 内未回退`,
  );

  const reasonShown = await waitFor(async () => {
    const status = await topbarStatus(page);
    return status.toasts.find((text) => text.includes('已回退') || text.includes('回退到模拟 PLC')) ?? null;
  }, 4000);
  record(
    'E2E-11 回退原因可见（Toast 文案含原因）',
    Boolean(reasonShown.value),
    (reasonShown.value ?? '未捕获原因').slice(0, 140),
  );

  const simContinues = await waitFor(async () => {
    const count = await scanCount(page);
    return count > beforeKillScan ? count : null;
  }, 4000);
  record(
    'E2E-12 回退后仿真继续扫描（未暂停 / 未复位）',
    Boolean(simContinues.value),
    `扫描 ${beforeKillScan} → ${simContinues.value ?? '未变化'}`,
  );

  const fallbackShot = await page.evaluate(() => {
    const node = document.querySelector('.lm-settings__alert--warning');
    return node ? node.textContent.replace(/\s+/g, ' ').trim() : null;
  });
  await page.screenshot({ path: path.join(OUT, 'gateway-fallback.png') });
  record('E2E-13 设置页显示回退横幅（含原因）', Boolean(fallbackShot), fallbackShot?.slice(0, 140) ?? '未找到回退横幅');

  /* ---------- 重连：重启 stub → 手动重连 ---------- */

  stub = startStub();
  const restartReady = await waitForStub(STUB_PORT);
  record('E2E-14 重启 stub 成功', restartReady, restartReady ? `${GATEWAY_URL} 再次可达` : '重启超时');

  const reconnectStart = Date.now();
  await clickByText(page, '.lm-settings__row button', '重新连接');
  await waitFor(async () => Boolean(await page.$('.lm-settings__confirm')), 4000);
  await clickByText(page, '.lm-settings__confirm button', '确认切换');
  const reconnected = await waitFor(async () => {
    const status = await topbarStatus(page);
    return status.gatewayHint === '已连接' ? status : null;
  }, 8000);
  record(
    'E2E-15 重启后手动重连成功（顶栏回到「已连接」）',
    Boolean(reconnected.value),
    reconnected.value ? `重连耗时 ${Date.now() - reconnectStart}ms` : '重连失败',
  );

  // 重连后 I/O 仍然通：再强制 X1，检查变量表
  await stubJson('/api/force', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address: 'X1', value: true }),
  });
  const x1 = await waitFor(async () => {
    const row = await readVar(page, 'X1');
    return row && row.isTrue ? row : null;
  }, 5000);
  record('E2E-16 重连后 I/O 继续可用（X1 = 1）', Boolean(x1.value), x1.value ? `${x1.value.display} = ${x1.value.value}` : '未读到');
  await page.screenshot({ path: path.join(OUT, 'gateway-reconnect.png') });

  /* ---------- 同屏截图：stub 日志 + 前端状态条 ---------- */

  const writeComposeShot = async () => {
  collectLogs();
  const statusShot = readFileSync(path.join(OUT, 'gateway-reconnect.png')).toString('base64');
  const logText = allStubLogs.slice(-24).join('\n');
  const summary = results
    .map((item) => `${item.ok ? 'PASS' : 'FAIL'} ${item.name} (${item.durationMs}ms)`)
    .join('\n');
  const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const compose = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box}
    body{margin:0;background:#0b1220;color:#e5e7eb;font:13px/1.5 ui-monospace,Menlo,monospace}
    .wrap{display:grid;grid-template-columns:760px 1fr;gap:16px;width:1440px;min-height:900px;padding:18px}
    h2{font-size:13px;margin:0 0 8px;color:#93c5fd;letter-spacing:.04em}
    img{width:100%;border-radius:8px;border:1px solid #1f2937;display:block}
    pre{white-space:pre-wrap;word-break:break-all;margin:0;color:#a7f3d0;font-size:11.5px;line-height:1.5}
    .log{max-height:520px;overflow:hidden}
    .sum{margin-top:12px;padding-top:10px;border-top:1px solid #1f2937;color:#bfdbfe;font-size:11px;line-height:1.45}
  </style></head><body><div class="wrap">
    <div><h2>前端状态条（网关已连接 · 重连后）</h2><img src="data:image/png;base64,${statusShot}"></div>
    <div>
      <h2>gateway-stub 日志（最后 ${logText.split('\n').length} 行 / 含断开与重启）</h2>
      <pre class="log">${escape(logText)}</pre>
      <div class="sum">E2E 断言（${results.filter((item) => item.ok).length}/${results.length} 通过）<br>${escape(summary)}</div>
    </div>
  </div></body></html>`;
  const composePath = path.join('/tmp', 'gateway-e2e-compose.html');
  writeFileSync(composePath, compose, 'utf8');
  const composePage = await browser.newPage();
  await composePage.setViewport({ width: 1440, height: 900 });
  await composePage.goto(`file://${composePath}`, { waitUntil: 'load' });
  await sleep(300);
  await composePage.screenshot({ path: path.join(OUT, 'gateway-stub-log-and-status.png') });
  await composePage.close();
  };

  /* ---------- WebSocket 传输：同一 stub 的 /ws 通道（同语义） ---------- */

  const selectField = async (labelText, value) => {
    const handle = await page.evaluateHandle((label) => {
      const fields = [...document.querySelectorAll('.lm-settings__form label.lm-field')];
      const hit = fields.find((node) => node.querySelector('.lm-field__label')?.textContent.trim() === label);
      return hit?.querySelector('select') ?? null;
    }, labelText);
    const element = handle.asElement();
    if (!element) return false;
    await element.select(value);
    await sleep(150);
    return true;
  };

  const switched = await selectField('传输方式', 'ws');
  await clickByText(page, '.lm-settings__row button', '保存配置');
  await sleep(150);
  await clickByText(page, '.lm-settings__row button', '重新连接');
  await waitFor(async () => Boolean(await page.$('.lm-settings__confirm')), 4000);
  await clickByText(page, '.lm-settings__confirm button', '确认切换');
  const wsConnected = await waitFor(async () => {
    const status = await topbarStatus(page);
    return status.gatewayHint === '已连接' ? status : null;
  }, 8000);
  const wsTransport = await page.evaluate(() => {
    const saved = document.querySelector('.lm-settings__subsection code')?.textContent ?? '';
    return saved;
  });
  // 直接以 stub 日志为证：真的建立了 WS 连接（而不是仍在 HTTP 轮询）
  // 子进程 stdout 到父进程有传输延迟，这里轮询等最多 2s，避免偶发「日志还没到」的假失败
  let wsProof = null;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    collectLogs();
    wsProof = allStubLogs.filter((line) => line.includes('ws:open')).slice(-1)[0] ?? null;
    if (wsProof) break;
    await sleep(100);
  }
  record(
    'E2E-18 WebSocket 传输连接成功（/ws 通道）',
    Boolean(wsConnected.value) && switched && Boolean(wsProof),
    wsConnected.value
      ? `切到 ws 后顶栏仍为已连接（配置 ${wsTransport}）；stub 日志：${wsProof ?? '未见 ws:open'}`
      : 'ws 连接失败',
  );

  await stubJson('/api/force', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address: 'X2', value: true }),
  });
  const x2 = await waitFor(async () => {
    const row = await readVar(page, 'X2');
    return row && row.isTrue ? row : null;
  }, 5000);
  record('E2E-19 WS 推送通道读输入（X2 = 1）', Boolean(x2.value), x2.value ? `${x2.value.display} = ${x2.value.value}` : '未读到');

  record(
    'E2E-20 全流程无前端 JS 运行时错误',
    consoleErrors.length === 0,
    consoleErrors.slice(0, 3).join(' | ') ||
      `0 error（断线期间浏览器网络噪声 ${networkNoise.length} 条已按设计排除）`,
  );

  // 同屏图放在最后：此时日志已包含 http + ws 两段，断言列表也完整
  await writeComposeShot();
  record('E2E-17 stub 日志与前端状态条同屏截图', true, 'docs/screenshots/gateway-stub-log-and-status.png');

  /* ---------- 汇总 ---------- */

  const failed = results.filter((item) => !item.ok);
  console.log('\n===== 网关 E2E 汇总 =====');
  console.log(
    results
      .map((item) => `${item.ok ? 'PASS' : 'FAIL'} ${item.name} (${item.durationMs}ms / 累计 ${item.ms}ms)`)
      .join('\n'),
  );
  console.log(`\n合计 ${results.length} 条，FAIL ${failed.length} 条，总耗时 ${Date.now() - t0}ms`);
  writeFileSync(
    path.join(OUT, 'gateway-e2e-result.json'),
    JSON.stringify({ generatedAt: new Date().toISOString(), results, failures: failed.length }, null, 2),
    'utf8',
  );
  if (failed.length > 0) process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
