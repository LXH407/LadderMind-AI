#!/usr/bin/env node
/**
 * LadderMind AI · 自动验收线（QA Harness）
 *
 * 用法：
 *   npm run qa                # 构建 → vite preview(4175) → 无头 Chrome 全量检查
 *   QA_PORT=4175 npm run qa   # 自定义端口（默认 4175，刻意避开 dev 的 5173）
 *   CHROME_PATH=/path/to/chrome npm run qa
 *
 * 设计要点：
 * - 只用开发依赖 puppeteer-core 驱动系统 Chrome/Chromium，不下载浏览器、不进生产包。
 * - 先跑 `npm run build`（含 tsc）；若类型检查失败但 `vite build` 仍能产出，则用最新 dist
 *   继续做运行时检查，并在结果里明确标注「类型检查失败、产物来自 vite build」。
 * - 任何检查项都输出 PASS / FAIL / WARN / SKIP + 证据（选择器、尺寸、截图路径）。
 * - 结果 JSON 与截图落在 /workspace/qa-screenshots/<时间戳>/。
 * - 退出码：存在「阻断 / 严重」级 FAIL 时为 1，可直接用于 CI 门禁。
 */
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, '../..');
const PORT = Number(process.env.QA_PORT || 4175);
const BASE_URL = `http://127.0.0.1:${PORT}/`;
const OUT_ROOT = process.env.QA_OUT_DIR || '/workspace/qa-screenshots';
const STAMP = new Date()
  .toISOString()
  .replace(/[-:]/g, '')
  .replace('T', '-')
  .slice(0, 15);
const OUT_DIR = path.join(OUT_ROOT, STAMP);

const ANSI = {
  reset: '\u001b[0m',
  bold: '\u001b[1m',
  dim: '\u001b[2m',
  red: '\u001b[31m',
  green: '\u001b[32m',
  yellow: '\u001b[33m',
  blue: '\u001b[36m',
};

const results = [];
const logs = { console: [], pageErrors: [], requestFailures: [], http404: [] };
const screenshots = [];

function record({ id, group, title, status, severity, detail, evidence }) {
  results.push({ id, group, title, status, severity, detail, evidence });
  const tag =
    status === 'PASS'
      ? `${ANSI.green}PASS${ANSI.reset}`
      : status === 'FAIL'
        ? `${ANSI.red}FAIL${ANSI.reset}`
        : status === 'WARN'
          ? `${ANSI.yellow}WARN${ANSI.reset}`
          : `${ANSI.blue}SKIP${ANSI.reset}`;
  console.log(`${tag} ${ANSI.bold}${id}${ANSI.reset} ${title}${detail ? ` ${ANSI.dim}— ${detail}${ANSI.reset}` : ''}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function runCmd(cmd, args, timeoutMs = 240000) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, CI: 'true' }, shell: false });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr, durationMs: Date.now() - started });
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: stderr + String(error), durationMs: Date.now() - started });
    });
  });
}

/* ============================== 1. 构建与类型 ============================== */

async function runBuildChecks() {
  const build = await runCmd('npm', ['run', 'build']);
  const typeErrors = [...`${build.stdout}\n${build.stderr}`.matchAll(/^(.+\(\d+,\d+\): error TS\d+: .+)$/gm)].map((m) => m[1]);

  record({
    id: 'QA-B1',
    group: '构建与类型',
    title: 'tsc --noEmit 0 error',
    status: build.code === 0 ? 'PASS' : 'FAIL',
    severity: 'blocking',
    detail:
      build.code === 0
        ? `npm run build 通过（${(build.durationMs / 1000).toFixed(1)}s）`
        : `${typeErrors.length} 个类型错误，npm run build 退出码 ${build.code}`,
    evidence: typeErrors.length ? { typeErrors, raw: `${build.stdout}\n${build.stderr}`.trim().slice(0, 6000) } : undefined,
  });

  // 类型检查失败时 npm run build 不会产出新 dist；再用 vite build 判断打包本身是否可用，
  // 这样运行时检查针对的是「当前源码」而不是上一次的陈旧产物。
  let bundleOk = build.code === 0;
  let bundleNote = '随 npm run build 完成';
  let viteBuildLog = '';
  if (build.code !== 0) {
    const viteBuild = await runCmd('npx', ['vite', 'build']);
    viteBuildLog = `${viteBuild.stdout}\n${viteBuild.stderr}`.trim();
    bundleOk = viteBuild.code === 0;
    bundleNote = bundleOk
      ? 'tsc 失败但 vite build 成功：运行时检查使用当前源码产物'
      : `vite build 也失败（退出码 ${viteBuild.code}）：运行时检查降级到 dev server`;
  }

  record({
    id: 'QA-B2',
    group: '构建与类型',
    title: 'vite build 产出 dist',
    status: bundleOk ? 'PASS' : 'FAIL',
    severity: 'blocking',
    detail: bundleNote,
    evidence: bundleOk ? undefined : { viteBuildLog: viteBuildLog.slice(0, 4000) },
  });

  return { buildOk: build.code === 0, bundleOk, bundleNote };
}

function measureAssets(bundleOk = true) {
  const dir = path.join(ROOT, 'dist/assets');
  if (!existsSync(dir)) {
    record({
      id: 'QA-B3',
      group: '构建与类型',
      title: '产物体积（JS/CSS 原始 + gzip）',
      status: 'SKIP',
      severity: 'info',
      detail: 'dist/assets 不存在',
    });
    return null;
  }
  const assets = readdirSync(dir)
    .filter((name) => /\.(js|css)$/.test(name))
    .map((name) => {
      const file = path.join(dir, name);
      const raw = statSync(file).size;
      const gzip = gzipSync(readFileSync(file)).length;
      return { file: name, raw, gzip };
    });
  const sum = (list, key) => list.reduce((total, item) => total + item[key], 0);
  const js = assets.filter((a) => a.file.endsWith('.js'));
  const css = assets.filter((a) => a.file.endsWith('.css'));
  const jsGzip = sum(js, 'gzip');
  const cssGzip = sum(css, 'gzip');
  const budget = 260 * 1024;

  // 首屏口径：dist/index.html 直接引用的 entry JS + CSS（按需 chunk 不计入，如 MQTT / 导师 / AI 剧本）
  const indexPath = path.join(ROOT, 'dist', 'index.html');
  const firstScreenFiles = [];
  if (existsSync(indexPath)) {
    const html = readFileSync(indexPath, 'utf8');
    [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g)].forEach((match) => {
      const file = match[1].replace('assets/', '');
      const asset = assets.find((item) => item.file === file);
      if (asset && !firstScreenFiles.some((item) => item.file === file)) firstScreenFiles.push(asset);
    });
  }
  const firstScreenJs = firstScreenFiles.filter((a) => a.file.endsWith('.js'));
  const firstScreenCss = firstScreenFiles.filter((a) => a.file.endsWith('.css'));
  const firstScreenJsGzip = sum(firstScreenJs, 'gzip');
  const firstScreenCssGzip = sum(firstScreenCss, 'gzip');
  const lazyJs = js.filter((item) => !firstScreenJs.some((entry) => entry.file === item.file));

  record({
    id: 'QA-B3',
    group: '构建与类型',
    title: '首屏产物体积（JS/CSS 原始 + gzip）',
    status: !bundleOk ? 'WARN' : firstScreenJsGzip > budget ? 'FAIL' : 'PASS',
    severity: !bundleOk ? 'info' : 'critical',
    detail: `${!bundleOk ? '⚠ dist 不是本次构建产物（可能陈旧）：' : ''}首屏 JS ${(sum(firstScreenJs, 'raw') / 1024).toFixed(1)}KB / gzip ${(firstScreenJsGzip / 1024).toFixed(1)}KB；首屏 CSS ${(sum(firstScreenCss, 'raw') / 1024).toFixed(1)}KB / gzip ${(firstScreenCssGzip / 1024).toFixed(1)}KB（预算：首屏 JS gzip < 260KB，design.md 2.4）。按需 chunk（不计入首屏）：${lazyJs.map((a) => `${a.file.split('-')[0]} ${(a.gzip / 1024).toFixed(1)}KB`).join(' / ') || '无'}；全量 JS gzip ${(jsGzip / 1024).toFixed(1)}KB / CSS gzip ${(cssGzip / 1024).toFixed(1)}KB`,
    evidence: { assets, firstScreenFiles: firstScreenFiles.map((a) => a.file), firstScreenJsGzip, firstScreenCssGzip, jsGzip, cssGzip, budget, freshBuild: bundleOk },
  });
  return { assets, jsGzip, cssGzip, firstScreenJsGzip };
}

/* ============================== 2. 服务与浏览器 ============================== */

function looksLikeExecutable(file) {
  try {
    const fd = openSync(file, 'r');
    const buf = Buffer.alloc(4);
    readSync(fd, buf, 0, 4, 0);
    closeSync(fd);
    const hex = buf.toString('hex');
    // ELF / Windows PE / Mach-O（含 fat binary）
    return hex.startsWith('7f454c46') || hex === '4d5a0000' || ['cffaedfe', 'cefaedfe', 'cafebabe'].includes(hex);
  } catch {
    return false;
  }
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/opt/google/chrome/chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate) && looksLikeExecutable(candidate)) return candidate;
  }
  return null;
}

async function waitForHttp(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return true;
    } catch {
      /* 服务还没起来，继续等 */
    }
    await sleep(250);
  }
  return false;
}

function startServer(mode) {
  const args =
    mode === 'preview'
      ? ['vite', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1']
      : ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'];
  const child = spawn('npx', args, {
    cwd: ROOT,
    env: { ...process.env, CI: 'true' },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  const state = { child, output: '', mode };
  child.stdout.on('data', (chunk) => {
    state.output += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    state.output += chunk.toString();
  });
  return state;
}

function stopServer(state) {
  if (!state?.child?.pid) return;
  try {
    process.kill(-state.child.pid, 'SIGTERM');
  } catch {
    try {
      state.child.kill('SIGTERM');
    } catch {
      /* 已退出 */
    }
  }
}

/* ============================== 3. 页面内检查代码 ============================== */

/** 页面级 + 容器级横向溢出；容器自身是滚动容器时视为刻意设计，不计入违规 */
function collectOverflow() {
  const doc = document.documentElement;
  const result = {
    page: {
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      delta: doc.scrollWidth - doc.clientWidth,
      bodyScrollWidth: document.body.scrollWidth,
    },
    containers: [],
    offscreen: [],
  };
  const selectors = [
    '.lm-shell',
    '.lm-topbar',
    '.lm-desktop-grid',
    '.lm-mobile-main',
    '.lm-tabbar',
    '.lm-panel',
    '.lm-panel__header',
    '.lm-panel__body',
    '.lm-panel__footer',
    '.lm-ladder',
    '.lm-ladder__toolbar',
    '.lm-sim',
    '.lm-sim__controls',
    '.lm-sim__io',
    '.lm-copilot',
    '.lm-copilot__composer',
    '.lm-vars',
    '.lm-vars__toolbar',
    '.lm-var-table__scroll',
    '.lm-rung-list',
    '.lm-menu__panel',
  ];
  selectors.forEach((selector) => {
    document.querySelectorAll(selector).forEach((element) => {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const style = getComputedStyle(element);
      const delta = element.scrollWidth - element.clientWidth;
      if (delta <= 1) return;
      result.containers.push({
        selector,
        className: element.className,
        delta,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        overflowX: style.overflowX,
        intentional: style.overflowX === 'auto' || style.overflowX === 'scroll',
      });
    });
  });

  document.querySelectorAll('body *').forEach((element) => {
    if (element.children.length > 0) return;
    const text = (element.textContent || '').trim();
    if (!text) return;
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    if (rect.right <= window.innerWidth + 1 && rect.left >= -1) return;
    // 位于滚动容器内的元素允许超出，由容器自身滚动承载
    let parent = element.parentElement;
    while (parent && parent !== document.body) {
      const style = getComputedStyle(parent);
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') return;
      parent = parent.parentElement;
    }
    result.offscreen.push({
      tag: element.tagName.toLowerCase(),
      className: typeof element.className === 'string' ? element.className : '',
      text: text.slice(0, 32),
      left: Math.round(rect.left),
      right: Math.round(rect.right),
      viewport: window.innerWidth,
    });
  });
  result.offscreen = result.offscreen.slice(0, 12);
  return result;
}

/** 可见文本元素两两包围盒交叠（排除父子/祖孙、刻意绝对定位叠层、被滚动容器裁掉的不可见部分、微小相交） */
function collectTextOverlaps() {
  /** 把元素矩形裁剪到所有 overflow ≠ visible 的祖先范围内；完全裁掉则返回 null */
  const clippedRect = (element) => {
    let rect = element.getBoundingClientRect();
    let parent = element.parentElement;
    while (parent && parent !== document.documentElement) {
      const style = getComputedStyle(parent);
      if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
        const box = parent.getBoundingClientRect();
        const left = Math.max(rect.left, box.left);
        const right = Math.min(rect.right, box.right);
        const top = Math.max(rect.top, box.top);
        const bottom = Math.min(rect.bottom, box.bottom);
        if (right <= left || bottom <= top) return null;
        rect = { left, right, top, bottom, width: right - left, height: bottom - top, x: left, y: top };
      }
      parent = parent.parentElement;
    }
    return rect;
  };

  const nodes = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  while (walker.nextNode()) {
    const text = (walker.currentNode.textContent || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const element = walker.currentNode.parentElement;
    if (!element || seen.has(element)) continue;
    if (element.closest('[aria-hidden="true"]')) continue;
    if (element.closest('.lm-menu__backdrop')) continue;
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
    const raw = element.getBoundingClientRect();
    if (raw.width < 2 || raw.height < 2) continue;
    const rect = clippedRect(element);
    if (!rect || rect.width < 2 || rect.height < 2) continue;
    seen.add(element);
    nodes.push({
      element,
      text: text.slice(0, 28),
      tag: element.tagName.toLowerCase(),
      className: typeof element.className === 'string' ? element.className.split(' ').slice(0, 2).join('.') : '',
      rect,
      positioned: style.position === 'absolute' || style.position === 'fixed',
    });
  }
  const overlaps = [];
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const a = nodes[i];
      const b = nodes[j];
      if (a.positioned || b.positioned) continue;
      if (a.element.contains(b.element) || b.element.contains(a.element)) continue;
      const left = Math.max(a.rect.left, b.rect.left);
      const right = Math.min(a.rect.right, b.rect.right);
      const top = Math.max(a.rect.top, b.rect.top);
      const bottom = Math.min(a.rect.bottom, b.rect.bottom);
      if (right - left < 2 || bottom - top < 2) continue;
      const intersect = (right - left) * (bottom - top);
      const minArea = Math.min(a.rect.width * a.rect.height, b.rect.width * b.rect.height);
      if (minArea <= 0 || intersect / minArea < 0.12) continue;
      overlaps.push({
        a: { tag: a.tag, className: a.className, text: a.text, rect: [Math.round(a.rect.x), Math.round(a.rect.y), Math.round(a.rect.width), Math.round(a.rect.height)] },
        b: { tag: b.tag, className: b.className, text: b.text, rect: [Math.round(b.rect.x), Math.round(b.rect.y), Math.round(b.rect.width), Math.round(b.rect.height)] },
        ratio: Number((intersect / minArea).toFixed(2)),
      });
    }
  }
  return overlaps.slice(0, 12);
}

/** 文本截断：scrollWidth > clientWidth 且没有省略号 / 不是滚动容器 */
function collectTruncations() {
  const found = [];
  document.querySelectorAll('body *').forEach((element) => {
    if (element.children.length > 0) return;
    const text = (element.textContent || '').trim();
    if (!text) return;
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') return;
    if (style.display === 'inline') return;
    if (style.overflowX === 'auto' || style.overflowX === 'scroll') return;
    if (element.scrollWidth <= element.clientWidth + 1) return;
    if (style.textOverflow === 'ellipsis') return;
    let parent = element.parentElement;
    let handled = false;
    for (let depth = 0; parent && depth < 4; depth += 1) {
      const parentStyle = getComputedStyle(parent);
      if (parentStyle.textOverflow === 'ellipsis' && parentStyle.overflowX === 'hidden') {
        handled = true;
        break;
      }
      parent = parent.parentElement;
    }
    if (handled) return;
    const rect = element.getBoundingClientRect();
    found.push({
      tag: element.tagName.toLowerCase(),
      className: typeof element.className === 'string' ? element.className.split(' ').slice(0, 2).join('.') : '',
      text: text.slice(0, 32),
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      rect: [Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)],
    });
  });
  return found.slice(0, 15);
}

/** 移动端可点击元素命中区 < 44×44 */
function collectTouchTargets() {
  const selector = 'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="menuitem"]';
  const small = [];
  const seen = new Set();
  document.querySelectorAll(selector).forEach((element) => {
    if (seen.has(element)) return;
    seen.add(element);
    if (element.disabled) return;
    if (element.closest('[aria-hidden="true"]')) return;
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return;
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    if (rect.width >= 44 && rect.height >= 44) return;
    small.push({
      tag: element.tagName.toLowerCase(),
      className: typeof element.className === 'string' ? element.className.split(' ').slice(0, 2).join('.') : '',
      name: (element.getAttribute('aria-label') || element.textContent || element.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 24),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    });
  });
  return small;
}

/** 图片 alt / 按钮可访问名称 / 表单控件 label */
function collectA11yBasics() {
  const imagesWithoutAlt = [...document.images]
    .filter((img) => !img.hasAttribute('alt'))
    .map((img) => ({ src: img.getAttribute('src') || '', rect: [Math.round(img.getBoundingClientRect().width), Math.round(img.getBoundingClientRect().height)] }));

  const buttonsWithoutName = [];
  document.querySelectorAll('button, [role="button"], a[href]').forEach((element) => {
    if (element.closest('[aria-hidden="true"]')) return;
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') return;
    const labelledBy = element.getAttribute('aria-labelledby');
    const labelledText = labelledBy
      ? labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent || '')
          .join(' ')
      : '';
    const name = (
      element.getAttribute('aria-label') ||
      labelledText ||
      element.textContent ||
      element.getAttribute('title') ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (name) return;
    buttonsWithoutName.push({
      tag: element.tagName.toLowerCase(),
      className: typeof element.className === 'string' ? element.className.split(' ').slice(0, 2).join('.') : '',
    });
  });

  const controlsWithoutLabel = [];
  document.querySelectorAll('input:not([type="hidden"]), textarea, select').forEach((element) => {
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') return;
    const id = element.getAttribute('id');
    const hasLabelElement = id ? Boolean(document.querySelector(`label[for="${id}"]`)) : false;
    const wrapped = Boolean(element.closest('label'));
    const aria = element.getAttribute('aria-label') || element.getAttribute('aria-labelledby');
    if (hasLabelElement || wrapped || aria) return;
    controlsWithoutLabel.push({
      tag: element.tagName.toLowerCase(),
      type: element.getAttribute('type') || '',
      className: typeof element.className === 'string' ? element.className.split(' ').slice(0, 2).join('.') : '',
    });
  });

  return { imagesWithoutAlt, buttonsWithoutName, controlsWithoutLabel };
}

/** 四区 / 移动端布局尺寸 */
function collectLayout() {
  const rectOf = (selector) => {
    const element = document.querySelector(selector);
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      right: Math.round(rect.right),
      bottom: Math.round(rect.bottom),
    };
  };
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    shellClass: document.querySelector('.lm-shell')?.className || null,
    regions: {
      ladder: rectOf('.lm-desktop-grid__ladder'),
      sim: rectOf('.lm-desktop-grid__sim'),
      copilot: rectOf('.lm-desktop-grid__copilot'),
      vars: rectOf('.lm-desktop-grid__vars'),
    },
    mobileMain: rectOf('.lm-mobile-main'),
    tabbar: rectOf('.lm-tabbar'),
    tabbarItems: document.querySelectorAll('.lm-tabbar [role="tab"]').length,
    mobileTab: document.querySelector('.lm-mobile-main')?.getAttribute('data-tab') || null,
    desktopGrid: Boolean(document.querySelector('.lm-desktop-grid')),
  };
}

/** 项目在各面板的投影，用于验证「切换示例场景 → 四区刷新」 */
function collectProjectSnapshot() {
  const text = (selector, root = document) => {
    const element = root.querySelector(selector);
    return element ? element.textContent.replace(/\s+/g, ' ').trim() : null;
  };
  return {
    projectName: text('.lm-topbar__project-name'),
    ladderHint: text('.lm-panel--ladder .lm-panel__hint'),
    varsHint: text('.lm-panel--vars .lm-panel__hint'),
    ladderBadge: text('.lm-panel--ladder .lm-panel__actions .lm-badge'),
    rungs: document.querySelectorAll('.lm-rung').length,
    varRows: document.querySelectorAll('.lm-var-row').length,
    copilotFooter: text('.lm-panel--copilot .lm-panel__footer'),
    copilotMounted: Boolean(document.querySelector('.lm-panel--copilot .lm-copilot')),
    simBadge: text('.lm-panel--sim .lm-panel__header .lm-badge'),
    simFooter: text('.lm-panel--sim .lm-panel__footer'),
  };
}

/* ============================== 4. 浏览器辅助 ============================== */

async function clickByText(page, selector, text, mode = 'exact') {
  const handles = await page.$$(selector);
  for (const handle of handles) {
    const content = await handle.evaluate((element) => (element.textContent || '').replace(/\s+/g, ' ').trim());
    const matched = mode === 'exact' ? content === text : content.includes(text);
    if (matched) {
      await handle.click();
      return true;
    }
  }
  return false;
}

/** 通过顶栏「示例场景」菜单切换模板，按模板名精确匹配 */
async function selectTemplate(page, name) {
  if (!(await page.$('.lm-menu__panel'))) {
    await clickByText(page, '.lm-topbar__right button', '示例场景', 'contains');
    await sleep(200);
  }
  const items = await page.$$('.lm-menu__item');
  for (const item of items) {
    const itemName = await item
      .$eval('.lm-menu__item-name', (node) => node.textContent.trim())
      .catch(() => '');
    if (itemName === name) {
      await item.click();
      await sleep(350);
      return true;
    }
  }
  return false;
}

async function readVariableRow(page, address) {
  return page.evaluate((addr) => {
    const rows = [...document.querySelectorAll('.lm-var-row')];
    const row = rows.find((item) => item.querySelector('.lm-addr')?.textContent?.trim() === addr);
    if (!row) return null;
    return {
      value: row.querySelector('.lm-value')?.textContent?.trim() ?? null,
      trueState: Boolean(row.querySelector('.lm-value.is-true')),
      origin: row.querySelector('.lm-origin')?.textContent?.trim() ?? null,
    };
  }, address);
}

/** 按显示地址找仿真区输入点动按钮 */
async function findIoButton(page, displayAddress) {
  const handle = await page.evaluateHandle((addr) => {
    const buttons = [...document.querySelectorAll('.lm-sim__io-group button.lm-io')];
    return buttons.find((button) => button.querySelector('.lm-io__addr')?.textContent?.trim() === addr) || null;
  }, displayAddress);
  const exists = await handle.evaluate((node) => Boolean(node));
  return { handle, exists };
}

/** 关闭所有 toast，避免遮挡截图 */
async function dismissToasts(page) {
  const closes = await page.$$('.lm-toast__close');
  for (const close of closes) {
    await close.click().catch(() => {});
  }
  await sleep(150);
}


/* ============================== 5. 主流程 ============================== */

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  console.log(`${ANSI.bold}LadderMind AI · QA${ANSI.reset}  root=${ROOT}  out=${OUT_DIR}\n`);

  /* ---------- 构建 ---------- */
  console.log(`${ANSI.bold}[1/6] 构建与类型检查${ANSI.reset}`);
  const buildState = await runBuildChecks();
  const assetStats = measureAssets(buildState.bundleOk);
  console.log(`${ANSI.dim}      产物：${assetStats?.assets?.map((a) => `${a.file} ${(a.raw / 1024).toFixed(1)}KB/gzip ${(a.gzip / 1024).toFixed(1)}KB`).join(' | ') || '无'}${ANSI.reset}`);

  /* ---------- 服务 ---------- */
  const serverMode = buildState.bundleOk ? 'preview' : 'dev';
  console.log(`\n${ANSI.bold}[2/6] 启动服务${ANSI.reset}  vite ${serverMode} @ ${BASE_URL}`);
  const server = startServer(serverMode);
  const ready = await waitForHttp(BASE_URL, 40000);
  record({
    id: 'QA-S0',
    group: '运行时健康',
    title: `vite ${serverMode} 服务就绪（端口 ${PORT}）`,
    status: ready ? 'PASS' : 'FAIL',
    severity: 'blocking',
    detail: ready ? `${BASE_URL} 返回 200` : `等待 40s 仍未就绪`,
    evidence: ready ? undefined : { serverOutput: server.output.slice(-2500) },
  });
  if (!ready) {
    stopServer(server);
    summary();
    return;
  }

  /* ---------- 浏览器 ---------- */
  const chromePath = findChrome();
  if (!chromePath) {
    record({
      id: 'QA-S1',
      group: '运行时健康',
      title: '找到可执行 Chrome/Chromium',
      status: 'FAIL',
      severity: 'blocking',
      detail: '未找到可直接启动的 Chrome/Chromium 二进制；请设置 CHROME_PATH（注意 /usr/local/bin/google-chrome 之类的包装脚本不能用于启动）',
    });
    stopServer(server);
    summary();
    return;
  }
  record({ id: 'QA-S1', group: '运行时健康', title: '找到可执行 Chrome/Chromium', status: 'PASS', severity: 'info', detail: chromePath });

  let puppeteer;
  try {
    puppeteer = (await import('puppeteer-core')).default;
  } catch (error) {
    record({
      id: 'QA-S2',
      group: '运行时健康',
      title: '加载 puppeteer-core',
      status: 'FAIL',
      severity: 'blocking',
      detail: '未安装 puppeteer-core，请先执行 npm i -D puppeteer-core',
      evidence: { error: String(error) },
    });
    stopServer(server);
    summary();
    return;
  }

  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--hide-scrollbars'],
    defaultViewport: { width: 1366, height: 768 },
  });
  const page = await browser.newPage();
  page.on('console', (message) => {
    const type = message.type();
    if (type === 'debug' || type === 'verbose') return;
    logs.console.push({ type, text: message.text().slice(0, 500), url: message.location()?.url || '' });
  });
  page.on('pageerror', (error) => logs.pageErrors.push(String(error).slice(0, 800)));
  page.on('requestfailed', (request) => {
    const failure = request.failure();
    logs.requestFailures.push({ url: request.url(), error: failure?.errorText || 'unknown' });
  });
  page.on('response', (response) => {
    if (response.status() >= 400) logs.http404.push({ url: response.url(), status: response.status() });
  });

  console.log(`\n${ANSI.bold}[3/6] 打开页面${ANSI.reset}`);
  await page.goto(BASE_URL, { waitUntil: 'networkidle2', timeout: 45000 });
  await sleep(1200);

  const mounted = await page.evaluate(() => Boolean(document.querySelector('.lm-shell')));
  record({
    id: 'QA-R1',
    group: '运行时健康',
    title: 'React 应用挂载成功',
    status: mounted ? 'PASS' : 'FAIL',
    severity: 'blocking',
    detail: mounted ? '.lm-shell 已渲染' : `#root 内没有 .lm-shell（body 文本长度 ${'0'}）`,
    evidence: mounted ? undefined : { pageErrors: logs.pageErrors, console: logs.console.filter((c) => c.type === 'error').slice(0, 6) },
  });

  /* ---------- 运行时健康 ---------- */
  const consoleErrors = logs.console.filter((item) => item.type === 'error');
  const consoleWarnings = logs.console.filter((item) => item.type === 'warning');
  record({
    id: 'QA-R2',
    group: '运行时健康',
    title: '控制台无 error',
    status: consoleErrors.length === 0 ? 'PASS' : 'FAIL',
    severity: 'critical',
    detail: `${consoleErrors.length} 条 error`,
    evidence: consoleErrors.slice(0, 8),
  });
  record({
    id: 'QA-R3',
    group: '运行时健康',
    title: '控制台无 warning',
    status: consoleWarnings.length === 0 ? 'PASS' : 'WARN',
    severity: 'minor',
    detail: `${consoleWarnings.length} 条 warning`,
    evidence: consoleWarnings.slice(0, 8),
  });
  record({
    id: 'QA-R4',
    group: '运行时健康',
    title: '无未捕获异常',
    status: logs.pageErrors.length === 0 ? 'PASS' : 'FAIL',
    severity: 'blocking',
    detail: `${logs.pageErrors.length} 次 uncaught`,
    evidence: logs.pageErrors.slice(0, 5),
  });
  record({
    id: 'QA-R5',
    group: '运行时健康',
    title: '资源加载无 404 / 失败请求',
    status: logs.requestFailures.length === 0 && logs.http404.length === 0 ? 'PASS' : 'FAIL',
    severity: 'critical',
    detail: `${logs.requestFailures.length} 个失败请求 / ${logs.http404.length} 个 4xx-5xx 响应`,
    evidence: [...logs.requestFailures, ...logs.http404].slice(0, 10),
  });

  const skip = (id, group, title, reason) =>
    record({ id, group, title, status: 'SKIP', severity: 'info', detail: reason });

  if (!mounted) {
    console.log(`\n${ANSI.yellow}页面未挂载：布局 / 功能 / 可访问性检查全部跳过，仅归档截图。${ANSI.reset}`);
  }

  /* ---------- 布局：横向溢出 ---------- */
  console.log(`\n${ANSI.bold}[4/6] 布局检查${ANSI.reset}`);
  const widths = [1440, 1366, 1200, 900, 899, 768, 414, 375];
  const overflowByWidth = [];
  if (mounted) {
    for (const width of widths) {
      await page.setViewport({ width, height: width <= 899 ? 812 : 800, deviceScaleFactor: 1 });
      await sleep(200);
      const metrics = await page.evaluate(collectOverflow);
      overflowByWidth.push({ width, ...metrics });
    }
    const pageOverflow = overflowByWidth.filter((item) => item.page.delta > 1);
    record({
      id: 'QA-L1',
      group: '布局',
      title: '各断点无页面级横向滚动',
      status: pageOverflow.length === 0 ? 'PASS' : 'FAIL',
      severity: 'critical',
      detail:
        pageOverflow.length === 0
          ? `${widths.join(' / ')} 全部 scrollWidth ≤ clientWidth`
          : pageOverflow.map((item) => `${item.width}px 溢出 ${item.page.delta}px`).join('；'),
      evidence: pageOverflow.length ? pageOverflow.map((item) => ({ width: item.width, ...item.page })) : undefined,
    });

    const badContainers = [];
    overflowByWidth.forEach((item) => {
      item.containers
        .filter((container) => !container.intentional)
        .forEach((container) => badContainers.push({ width: item.width, ...container }));
    });
    record({
      id: 'QA-L2',
      group: '布局',
      title: '主要容器无横向溢出',
      status: badContainers.length === 0 ? 'PASS' : 'FAIL',
      severity: 'minor',
      detail:
        badContainers.length === 0
          ? '页面级与面板级容器 scrollWidth 均未超过 clientWidth（滚动表格/列表已按设计豁免）'
          : `${badContainers.length} 处容器溢出`,
      evidence: badContainers.slice(0, 12),
    });

    const offscreen = overflowByWidth.flatMap((item) => item.offscreen.map((entry) => ({ width: item.width, ...entry })));
    record({
      id: 'QA-L3',
      group: '布局',
      title: '文本元素未被推出视口',
      status: offscreen.length === 0 ? 'PASS' : 'FAIL',
      severity: 'minor',
      detail: offscreen.length === 0 ? '所有可见文本都在视口内' : `${offscreen.length} 个文本元素越界`,
      evidence: offscreen.slice(0, 10),
    });
  } else {
    ['QA-L1', 'QA-L2', 'QA-L3'].forEach((id) => skip(id, '布局', '横向溢出检查', '页面未挂载'));
  }

  /* ---------- 文字重叠与截断 ---------- */
  if (mounted) {
    const overlapReports = [];
    for (const width of [1366, 390]) {
      await page.setViewport({ width, height: width === 1366 ? 768 : 844, deviceScaleFactor: 1 });
      await sleep(200);
      const overlaps = await page.evaluate(collectTextOverlaps);
      const truncations = await page.evaluate(collectTruncations);
      overlapReports.push({ width, overlaps, truncations });
    }
    const allOverlaps = overlapReports.flatMap((item) => item.overlaps.map((entry) => ({ width: item.width, ...entry })));
    record({
      id: 'QA-L4',
      group: '文字重叠与截断',
      title: '可见文本无意外重叠',
      status: allOverlaps.length === 0 ? 'PASS' : 'FAIL',
      severity: 'minor',
      detail: allOverlaps.length === 0 ? '1366 / 390 宽度下未检出交叠（已排除父子关系与绝对定位叠层）' : `${allOverlaps.length} 处文本交叠`,
      evidence: allOverlaps.slice(0, 10),
    });
    const allTruncations = overlapReports.flatMap((item) => item.truncations.map((entry) => ({ width: item.width, ...entry })));
    record({
      id: 'QA-L5',
      group: '文字重叠与截断',
      title: '无缺少省略号的文本截断',
      status: allTruncations.length === 0 ? 'PASS' : 'FAIL',
      severity: 'minor',
      detail: allTruncations.length === 0 ? '未发现 scrollWidth > clientWidth 且无省略号/滚动容器的文本' : `${allTruncations.length} 处硬截断`,
      evidence: allTruncations.slice(0, 12),
    });
  } else {
    skip('QA-L4', '文字重叠与截断', '文本交叠检查', '页面未挂载');
    skip('QA-L5', '文字重叠与截断', '文本截断检查', '页面未挂载');
  }

  /* ---------- 触摸目标 ---------- */
  if (mounted) {
    const touchReports = [];
    for (const width of [899, 414, 375]) {
      await page.setViewport({ width, height: 812, deviceScaleFactor: 1 });
      await sleep(200);
      const small = await page.evaluate(collectTouchTargets);
      touchReports.push({ width, small });
    }
    const allSmall = touchReports.flatMap((item) => item.small.map((entry) => ({ viewportWidth: item.width, ...entry })));
    const uniqueSmall = [];
    const seenKeys = new Set();
    allSmall.forEach((entry) => {
      const key = `${entry.className}|${entry.tag}|${entry.name}|${entry.width}x${entry.height}`;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      uniqueSmall.push(entry);
    });
    record({
      id: 'QA-L6',
      group: '触摸目标',
      title: '<900px 可点击元素命中区 ≥44×44',
      status: uniqueSmall.length === 0 ? 'PASS' : 'FAIL',
      severity: 'critical',
      detail: uniqueSmall.length === 0 ? '899 / 414 / 375 宽度下全部达标' : `${uniqueSmall.length} 类元素小于 44×44（按 899/414/375 去重）`,
      evidence: uniqueSmall.slice(0, 15),
    });
  } else {
    skip('QA-L6', '触摸目标', '触摸目标检查', '页面未挂载');
  }

  /* ---------- 关键布局断言 ---------- */
  async function shot(name) {
    const file = path.join(OUT_DIR, name);
    await page.screenshot({ path: file });
    screenshots.push(file);
    return file;
  }

  if (mounted) {
    await page.setViewport({ width: 1366, height: 768, deviceScaleFactor: 1 });
    await sleep(250);
    const desktop = await page.evaluate(collectLayout);
    const problems = [];
    ['ladder', 'sim', 'copilot', 'vars'].forEach((key) => {
      const rect = desktop.regions[key];
      if (!rect) {
        problems.push(`${key}: 未渲染`);
        return;
      }
      if (rect.width <= 0 || rect.height <= 0) problems.push(`${key}: 尺寸为 0`);
      if (rect.x < 0 || rect.y < 0 || rect.right > 1366 + 1 || rect.bottom > 768 + 1) problems.push(`${key}: 超出视口 [${rect.x},${rect.y},${rect.right},${rect.bottom}]`);
    });
    record({
      id: 'QA-L7',
      group: '关键布局断言',
      title: '1366×768 四区齐全且在视口内',
      status: problems.length === 0 ? 'PASS' : 'FAIL',
      severity: 'critical',
      detail: problems.length === 0 ? '左编辑器 / 右上仿真 / 右下 Copilot / 底部变量表均可见且非零' : problems.join('；'),
      evidence: desktop,
    });

    const mobileReports = [];
    for (const width of [899, 768, 414, 375]) {
      await page.setViewport({ width, height: 812, deviceScaleFactor: 1 });
      await sleep(250);
      const layout = await page.evaluate(collectLayout);
      mobileReports.push({ width, ...layout });
    }
    const mobileProblems = [];
    mobileReports.forEach((item) => {
      if (item.shellClass && !item.shellClass.includes('lm-shell--mobile')) mobileProblems.push(`${item.width}px 未切换 lm-shell--mobile`);
      if (!item.mobileMain) mobileProblems.push(`${item.width}px 缺少 .lm-mobile-main`);
      if (!item.tabbar) mobileProblems.push(`${item.width}px 缺少 .lm-tabbar`);
      if (item.tabbarItems !== 5) mobileProblems.push(`${item.width}px Tab 数量 ${item.tabbarItems} ≠ 5`);
      if (item.desktopGrid) mobileProblems.push(`${item.width}px 仍渲染桌面四窗口`);
      if (item.mobileMain && item.tabbar) {
        if (item.mobileMain.bottom > item.tabbar.y + 1) mobileProblems.push(`${item.width}px 内容底部 ${item.mobileMain.bottom} 被底栏顶部 ${Math.round(item.tabbar.y)} 覆盖`);
        if (item.tabbar.bottom > item.viewport.height + 1) mobileProblems.push(`${item.width}px 底栏超出视口底部`);
      }
    });
    record({
      id: 'QA-L8',
      group: '关键布局断言',
      title: '<900px 切换移动 Tab 布局且底栏不遮挡内容',
      status: mobileProblems.length === 0 ? 'PASS' : 'FAIL',
      severity: 'critical',
      detail: mobileProblems.length === 0 ? '899 / 768 / 414 / 375 均为移动布局，底部 Tab 与内容不重叠' : mobileProblems.join('；'),
      evidence: mobileReports,
    });

    await page.setViewport({ width: 1200, height: 800, deviceScaleFactor: 1 });
    await sleep(250);
    const compact = await page.evaluate(collectLayout);
    const compactMissing = Object.entries(compact.regions).filter(([, rect]) => !rect || rect.height <= 0).map(([key]) => key);
    record({
      id: 'QA-L9',
      group: '关键布局断言',
      title: '1200px 紧凑布局四区仍存在',
      status: compactMissing.length === 0 ? 'PASS' : 'WARN',
      severity: 'minor',
      detail: compactMissing.length === 0 ? '四区 DOM 均渲染（紧凑布局允许纵向滚动）' : `缺失：${compactMissing.join(', ')}`,
      evidence: compact,
    });
  } else {
    ['QA-L7', 'QA-L8', 'QA-L9'].forEach((id) => skip(id, '关键布局断言', id === 'QA-L7' ? '桌面四区断言' : id === 'QA-L8' ? '移动 Tab 布局断言' : '紧凑布局断言', '页面未挂载'));
  }

  /* ---------- 功能冒烟 ---------- */
  console.log(`\n${ANSI.bold}[5/6] 功能冒烟${ANSI.reset}`);
  if (mounted) {
    await page.setViewport({ width: 1366, height: 768, deviceScaleFactor: 1 });
    await sleep(250);

    // F1：四个示例场景切换 → 四区刷新
    const templateResults = [];
    const menuButtonOk = await clickByText(page, '.lm-topbar__right button', '示例场景', 'contains');
    let templateNames = [];
    if (menuButtonOk) {
      templateNames = await page.$$eval('.lm-menu__item .lm-menu__item-name', (nodes) => nodes.map((node) => node.textContent.trim()));
    }
    for (let index = 0; index < templateNames.length; index += 1) {
      const opened = (await page.$('.lm-menu__panel')) !== null || (await clickByText(page, '.lm-topbar__right button', '示例场景', 'contains'));
      if (!opened) {
        templateResults.push({ name: templateNames[index], ok: false, reason: '示例场景菜单无法打开' });
        continue;
      }
      await sleep(150);
      const items = await page.$$('.lm-menu__item');
      if (!items[index]) {
        templateResults.push({ name: templateNames[index], ok: false, reason: '菜单项缺失' });
        continue;
      }
      await items[index].click();
      await sleep(350);
      const snapshot = await page.evaluate(collectProjectSnapshot);
      const toast = await page.$$eval('.lm-toast__text', (nodes) => nodes.map((node) => node.textContent.trim()));
      const rungHint = Number((snapshot.ladderHint || '').match(/\d+/)?.[0] ?? -1);
      const varHint = Number((snapshot.varsHint || '').match(/\d+/)?.[0] ?? -1);
      const ok =
        snapshot.rungs > 0 &&
        snapshot.varRows > 0 &&
        snapshot.rungs === rungHint &&
        snapshot.varRows === varHint &&
        snapshot.projectName === templateNames[index] &&
        snapshot.copilotMounted &&
        toast.some((text) => text.includes(templateNames[index]));
      templateResults.push({ name: templateNames[index], ok, snapshot, toast, rungHint, varHint });
    }
    const templateFailures = templateResults.filter((item) => !item.ok);
    record({
      id: 'QA-F1',
      group: '功能冒烟',
      title: '切换四个示例场景 → 梯形图/仿真/Copilot/变量表同步刷新',
      status: templateResults.length === 4 && templateFailures.length === 0 ? 'PASS' : 'FAIL',
      severity: 'critical',
      detail:
        templateResults.length === 0
          ? '未找到示例场景菜单'
          : `${templateResults.length} 个场景，${templateFailures.length} 个未通过（校验项：梯级数/变量数与标题一致、项目名、Copilot 面板挂载、Toast）`,
      evidence: templateResults,
    });

    // F2：运行 / 暂停 / 单步 / 复位
    const readSimState = () =>
      page.evaluate(() => {
        const badge = document.querySelector('.lm-panel--sim .lm-panel__header .lm-badge')?.textContent?.trim() ?? null;
        const footer = document.querySelector('.lm-panel--sim .lm-panel__footer')?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
        // 扫描号只取状态条第一个 span（"扫描 12"）；整段 textContent 会与耗时拼成 "扫描 120.10ms" 而误读
        const scanSpan = document.querySelector('.lm-panel--sim .lm-panel__footer .lm-sim__status > span:first-child')?.textContent ?? '';
        const scan = Number(scanSpan.match(/(\d+)/)?.[1] ?? -1);
        const topStatus = [...document.querySelectorAll('.lm-status')]
          .map((node) => node.textContent.replace(/\s+/g, ' ').trim())
          .find((text) => text.includes('运行状态')) ?? null;
        return { badge, scan, footer, topStatus };
      });
    const simTransitions = [];
    const clickSim = async (label) => clickByText(page, '.lm-sim__controls button', label, 'contains');
    await clickSim('复位');
    await sleep(150);
    const idle = await readSimState();
    await clickSim('运行');
    await sleep(250);
    const running = await readSimState();
    await clickSim('暂停');
    await sleep(250);
    const paused = await readSimState();
    await clickSim('单步');
    await sleep(250);
    const stepped = await readSimState();
    await clickSim('复位');
    await sleep(250);
    const reset = await readSimState();
    simTransitions.push({ step: 'idle', ...idle }, { step: 'run', ...running }, { step: 'pause', ...paused }, { step: 'step', ...stepped }, { step: 'reset', ...reset });
    const simOk =
      idle.badge === '待机' &&
      running.badge === '运行中' &&
      paused.badge === '已暂停' &&
      stepped.badge === '已暂停' &&
      stepped.scan > paused.scan &&
      reset.badge === '待机' &&
      reset.scan === 0;
    record({
      id: 'QA-F2',
      group: '功能冒烟',
      title: '运行 / 暂停 / 单步 / 复位 改变仿真状态',
      status: simOk ? 'PASS' : 'FAIL',
      severity: 'critical',
      detail: simOk ? '状态徽标与扫描计数按预期变化' : `实际序列：${simTransitions.map((item) => `${item.step}=${item.badge ?? 'null'}(scan ${item.scan})`).join(' → ')}`,
      evidence: simTransitions,
    });

    // F3：变量表搜索
    await clickByText(page, '.lm-vars__filters button', '全部');
    await sleep(100);
    const totalRows = await page.$$eval('.lm-var-row', (nodes) => nodes.length);
    const searchInput = await page.$('.lm-search__input');
    let searchResult = { skipped: true };
    if (searchInput) {
      await searchInput.click();
      await page.keyboard.type('I0.0');
      await sleep(300);
      const filtered = await page.$$eval('.lm-var-row', (nodes) =>
        nodes.map((node) => ({
          address: node.querySelector('.lm-addr')?.textContent?.trim() || '',
          name: node.querySelector('.lm-var-row__name')?.textContent?.trim() || '',
        })),
      );
      const footer = await page.$eval('.lm-panel--vars .lm-panel__footer', (node) => node.textContent.replace(/\s+/g, ' ').trim()).catch(() => '');
      const onlyMatches = filtered.every((row) => `${row.address} ${row.name}`.toLowerCase().includes('i0.0'));
      searchResult = { totalRows, filteredCount: filtered.length, onlyMatches, footer, filtered: filtered.slice(0, 5) };
      await page.evaluate(() => {
        const input = document.querySelector('.lm-search__input');
        if (input) {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
          setter?.call(input, '');
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
      await sleep(200);
    }
    record({
      id: 'QA-F3',
      group: '功能冒烟',
      title: '变量表搜索生效',
      status: searchResult.skipped ? 'FAIL' : searchResult.filteredCount > 0 && searchResult.filteredCount < searchResult.totalRows && searchResult.onlyMatches ? 'PASS' : 'FAIL',
      severity: 'minor',
      detail: searchResult.skipped ? '未找到 .lm-search__input' : `输入 I0.0：${searchResult.totalRows} → ${searchResult.filteredCount} 行；全部命中：${searchResult.onlyMatches}`,
      evidence: searchResult,
    });

    // F4：地址区筛选
    const beforeFilter = await page.$$eval('.lm-var-row', (nodes) => nodes.length);
    const filterClicked = await clickByText(page, '.lm-vars__filters button', 'I 输入', 'contains');
    await sleep(300);
    const filteredRows = await page.$$eval('.lm-var-row', (nodes) =>
      nodes.map((node) => ({
        address: node.querySelector('.lm-addr')?.textContent?.trim() || '',
        isX: Boolean(node.querySelector('.lm-addr--x')),
      })),
    );
    const filterOk = filterClicked && filteredRows.length > 0 && filteredRows.every((row) => row.isX);
    record({
      id: 'QA-F4',
      group: '功能冒烟',
      title: '变量表按地址区筛选生效',
      status: filterOk ? 'PASS' : 'FAIL',
      severity: 'minor',
      detail: filterOk ? `筛选 I 区：${beforeFilter} → ${filteredRows.length} 行，全部为 I 区（内部 X）` : `点击成功=${filterClicked}，行数 ${filteredRows.length}，非 X/I 行 ${filteredRows.filter((row) => !row.isX).length}`,
      evidence: { beforeFilter, filteredRows: filteredRows.slice(0, 8) },
    });
    await clickByText(page, '.lm-vars__filters button', '全部');
    await sleep(150);

    // F5：I0.0 点动 → Q0.0 自锁 → I0.2 停止（含变量表同步与并联自锁）
    // 默认场景 R1 用「I0.0 ∥ Q0.0」并联支路做自锁；不使用「错误示例」，
    // 因为它的 R3 双线圈会在同一扫描覆盖 Q0.0，属于故意埋的反例。
    await selectTemplate(page, '电机正反转互锁');
    await clickSim('复位');
    await sleep(150);
    await clickSim('运行');
    await sleep(300);
    const x0Io = await findIoButton(page, 'I0.0');
    const x2Io = await findIoButton(page, 'I0.2');
    let x0Before = null;
    let x0After = null;
    let y0After = null;
    let x0Released = null;
    let y0Held = null;
    let y0Stopped = null;
    if (x0Io.exists) {
      x0Before = (await readVariableRow(page, 'I0.0'))?.value ?? null;
      await x0Io.handle.click();
      await sleep(700);
      x0After = (await readVariableRow(page, 'I0.0'))?.value ?? null;
      y0After = await readVariableRow(page, 'Q0.0');
      await x0Io.handle.click();
      await sleep(700);
      x0Released = (await readVariableRow(page, 'I0.0'))?.value ?? null;
      y0Held = await readVariableRow(page, 'Q0.0');
      if (x2Io.exists) {
        await x2Io.handle.click();
        await sleep(700);
        y0Stopped = await readVariableRow(page, 'Q0.0');
        await x2Io.handle.click();
        await sleep(300);
      }
    }
    const xToggled = x0Before === '0' && x0After === '1' && x0Released === '0';
    const yFollows = Boolean(y0After?.trueState);
    const ySelfHold = Boolean(y0Held?.trueState);
    const yStops = y0Stopped !== null && !Boolean(y0Stopped.trueState);
    record({
      id: 'QA-F5',
      group: '功能冒烟',
      title: 'I0.0 点动 → Q0.0 自锁 → I0.2 停止（变量表同步）',
      status: xToggled && yFollows && ySelfHold && yStops ? 'PASS' : 'FAIL',
      severity: 'critical',
      detail: x0Io.exists
        ? `I0.0 ${x0Before}→${x0After}，Q0.0=${y0After?.value ?? 'null'}；松开 I0.0=${x0Released} 后 Q0.0=${y0Held?.value ?? 'null'}（自锁）；I0.2 停止后 Q0.0=${y0Stopped?.value ?? 'null'}`
        : '仿真区未找到 I0.0 点动按钮',
      evidence: { x0Exists: x0Io.exists, x2Exists: x2Io.exists, x0Before, x0After, y0After, x0Released, y0Held, y0Stopped },
    });
    // 收尾：停止并复位，避免影响后续检查
    await clickSim('暂停');
    await sleep(100);
    await clickSim('复位');
    await sleep(150);

    // F7：默认演示场景的启动链路（I0.0 按下 → Q0.0 吸合），三分钟演示与诊断剧本的前提
    const defaultSceneSelected = await selectTemplate(page, '电机正反转互锁');
    await clickSim('复位');
    await sleep(150);
    await clickSim('运行');
    await sleep(300);
    const defaultX0 = await findIoButton(page, 'I0.0');
    const defaultX0Exists = defaultX0.exists;
    let defaultResult = { x0Before: null, x0After: null, x2: null, y0: null, y2: null, t0: null };
    if (defaultX0Exists) {
      defaultResult.x0Before = (await readVariableRow(page, 'I0.0'))?.value ?? null;
      await defaultX0.handle.click();
      await sleep(900);
      defaultResult.x0After = (await readVariableRow(page, 'I0.0'))?.value ?? null;
      defaultResult.x2 = (await readVariableRow(page, 'I0.2'))?.value ?? null;
      defaultResult.y0 = await readVariableRow(page, 'Q0.0');
      defaultResult.t0 = (await readVariableRow(page, 'T0'))?.value ?? null;
      defaultResult.y2 = (await readVariableRow(page, 'Q0.2'))?.value ?? null;
    }
    const defaultSceneOk = defaultSceneSelected && defaultResult.x0After === '1' && Boolean(defaultResult.y0?.trueState);
    record({
      id: 'QA-F7',
      group: '功能冒烟',
      title: '默认场景：I0.0 按下 → Q0.0 吸合（启动/停止语义）',
      status: defaultSceneOk ? 'PASS' : 'FAIL',
      severity: 'critical',
      detail: defaultSceneOk
        ? `I0.0=${defaultResult.x0After}，Q0.0=${defaultResult.y0?.value}，T0=${defaultResult.t0}`
        : `切到默认场景=${defaultSceneSelected}；I0.0 ${defaultResult.x0Before}→${defaultResult.x0After}，Q0.0=${defaultResult.y0?.value ?? 'null'}（期望为真），I0.2=${defaultResult.x2}（停止按钮常闭初值）`,
      evidence: defaultResult,
    });
    await clickSim('暂停');
    await sleep(100);
    await clickSim('复位');
    await sleep(150);

    // F8：顶栏地址约定开关（I/Q/M ↔ X/Y/M）
    await selectTemplate(page, '电机正反转互锁');
    await sleep(250);
    const headerIec = await page.$eval('.lm-var-table thead th', (node) => node.textContent.trim()).catch(() => '');
    const iecRow = await readVariableRow(page, 'I0.0');
    const toggle = await page.$('.lm-topbar__right button[aria-label="切换地址显示约定"]');
    let legacyHeader = '';
    let legacyRow = null;
    let backHeader = '';
    let backRow = null;
    let legacyShot = null;
    if (toggle) {
      await toggle.click();
      await sleep(350);
      legacyHeader = await page.$eval('.lm-var-table thead th', (node) => node.textContent.trim()).catch(() => '');
      legacyRow = await page.evaluate(() => {
        const row = [...document.querySelectorAll('.lm-var-row')][0];
        return row?.querySelector('.lm-addr')?.textContent?.trim() ?? null;
      });
      legacyShot = await shot('address-legacy-xy.png');
      await toggle.click();
      await sleep(350);
      backHeader = await page.$eval('.lm-var-table thead th', (node) => node.textContent.trim()).catch(() => '');
      backRow = await page.evaluate(() => {
        const row = [...document.querySelectorAll('.lm-var-row')][0];
        return row?.querySelector('.lm-addr')?.textContent?.trim() ?? null;
      });
      await dismissToasts(page);
      await shot('address-iec-iq.png');
    }
    const conventionOk =
      Boolean(toggle) &&
      headerIec.includes('I/Q/M') &&
      Boolean(iecRow) &&
      legacyHeader.includes('X/Y/M') &&
      legacyRow === 'X0' &&
      backHeader.includes('I/Q/M') &&
      backRow === 'I0.0';
    record({
      id: 'QA-F8',
      group: '功能冒烟',
      title: '地址显示约定顶栏切换（I/Q/M ↔ X/Y，默认 I/Q）',
      status: conventionOk ? 'PASS' : 'FAIL',
      severity: 'critical',
      detail: toggle
        ? `默认表头「${headerIec}」首行 I0.0；切换到 X/Y 后表头「${legacyHeader}」首行 ${legacyRow}；切回后「${backHeader}」首行 ${backRow}`
        : '未找到地址约定开关',
      evidence: { headerIec, iecRow, legacyHeader, legacyRow, backHeader, backRow, legacyShot },
    });
    // F9：地址输入同时接受 X/Y 与 I/Q，实时归一化 + 非法提示
    await selectTemplate(page, '电机正反转互锁');
    await sleep(200);
    const firstElement = await page.$('.lm-rung .lm-el');
    let firstAddress = null;
    let normalizedValue = null;
    let normalizedElementText = null;
    let invalidError = '';
    let restoredValue = null;
    if (firstElement) {
      await firstElement.click();
      await sleep(250);
      const addressInput = await page.$('.lm-inspector .lm-field__control--mono');
      if (addressInput) {
        firstAddress = await page.evaluate((node) => node.value, addressInput);
        await addressInput.click({ clickCount: 3 });
        await page.keyboard.type('X1');
        await page.keyboard.press('Enter');
        await sleep(250);
        normalizedValue = await page.evaluate((node) => node.value, addressInput);
        normalizedElementText = await page.$eval('.lm-rung .lm-el .lm-el__addr', (node) => node.textContent.trim());
        await dismissToasts(page);
        await shot('address-input-normalized.png');
        await addressInput.click({ clickCount: 3 });
        await page.keyboard.type('I0.8');
        await page.keyboard.press('Enter');
        await sleep(250);
        invalidError = await page.$eval('.lm-inspector .lm-field__error', (node) => node.textContent.trim()).catch(() => '');
        await addressInput.click({ clickCount: 3 });
        await page.keyboard.type('X0');
        await page.keyboard.press('Enter');
        await sleep(250);
        restoredValue = await page.evaluate((node) => node.value, addressInput);
      }
    }
    const normalizeOk =
      firstAddress === 'I0.0' &&
      normalizedValue === 'I0.1' &&
      normalizedElementText === 'I0.1' &&
      restoredValue === 'I0.0' &&
      /[\u4e00-\u9fa5]/.test(invalidError);
    record({
      id: 'QA-F9',
      group: '功能冒烟',
      title: '地址输入归一化（X0 → I0.0）与非法中文提示',
      status: normalizeOk ? 'PASS' : 'FAIL',
      severity: 'critical',
      detail: normalizeOk
        ? `输入框初值 ${firstAddress}；输入 X1 → 显示 ${normalizedValue}（元件 ${normalizedElementText}）；非法 I0.8 → 「${invalidError}」；恢复 X0 → ${restoredValue}`
        : `初值=${firstAddress}，X1 后=${normalizedValue}，元件=${normalizedElementText}，非法提示=${invalidError || '空'}，恢复=${restoredValue}`,
      evidence: { firstAddress, normalizedValue, normalizedElementText, invalidError, restoredValue },
    });
    await page.keyboard.press('Escape').catch(() => {});

    // F10：容量 64 梯级（增梯级到上限 + 单梯级 16 元件 + 运行扫描）
    await selectTemplate(page, '电机正反转互锁');
    await clickSim('复位');
    await sleep(200);
    const rungBefore = await page.$$eval('.lm-rung', (nodes) => nodes.length);
    const addButton = await page.evaluateHandle(() =>
      [...document.querySelectorAll('.lm-ladder__toolbar-row button')].find((button) =>
        button.textContent.includes('＋ 梯级'),
      ) || null,
    );
    let addClicks = 0;
    for (let index = 0; index < 70; index += 1) {
      const state = await addButton.evaluate((node) => (node ? { disabled: node.disabled } : null));
      if (!state || state.disabled) break;
      await addButton.evaluate((node) => node.click());
      addClicks += 1;
      await sleep(18);
    }
    const rungAfter = await page.$$eval('.lm-rung', (nodes) => nodes.length);
    const addDisabled = await addButton.evaluate((node) => Boolean(node?.disabled));
    // 在选中梯级里插入 16 个常开触点，验证「每梯级 16 元件」容量
    const paletteNo = await page.evaluateHandle(() => {
      const buttons = [...document.querySelectorAll('.lm-palette__item')];
      return buttons.find((button) => button.getAttribute('aria-label')?.includes('常开')) || buttons[0] || null;
    });
    let paletteClicks = 0;
    for (let index = 0; index < 16; index += 1) {
      const exists = await paletteNo.evaluate((node) => Boolean(node));
      if (!exists) break;
      await paletteNo.evaluate((node) => node.click());
      paletteClicks += 1;
      await sleep(30);
    }
    const selectedRungElements = await page.$$eval('.lm-rung.is-selected .lm-el', (nodes) => nodes.length);
    await clickSim('运行');
    await sleep(900);
    const runningText = await page
      .$$eval('.lm-panel--sim .lm-badge', (nodes) => nodes.map((node) => node.textContent.trim()).join('|'))
      .catch(() => '');
    const scanText = await page
      .$eval('.lm-sim__status > span:first-child', (node) => node.textContent.trim())
      .catch(() => '');
    await clickSim('暂停');
    await sleep(200);
    // 截图前把选中梯级滚到列表上部并关闭 toast / 检查器，确保 64 与 16 元件可见
    await page.evaluate(() => {
      const close = document.querySelector('.lm-inspector__close');
      if (close instanceof HTMLElement) close.click();
      const list = document.querySelector('.lm-rung-list');
      const node = document.querySelector('.lm-rung.is-selected');
      if (list && node) {
        const listRect = list.getBoundingClientRect();
        const nodeRect = node.getBoundingClientRect();
        list.scrollTop += nodeRect.top - listRect.top - 70;
      }
    });
    await sleep(250);
    await dismissToasts(page);
    const capacityShot = await shot('capacity-64-rungs.png');
    const scanNumber = Number((scanText.match(/\d+/) || ['0'])[0]);
    const capacityOk =
      rungBefore > 1 &&
      rungAfter === 64 &&
      addDisabled &&
      paletteClicks === 16 &&
      selectedRungElements >= 16 &&
      runningText.includes('运行中') &&
      scanNumber > 0;
    record({
      id: 'QA-F10',
      group: '功能冒烟',
      title: '容量：64 梯级上限 + 单梯级多元件 + 运行扫描',
      status: capacityOk ? 'PASS' : 'FAIL',
      severity: 'critical',
      detail: `${rungBefore} 梯级 → 点击 ${addClicks} 次 → ${rungAfter} 梯级（${addDisabled ? '新增按钮已禁用' : '新增按钮未禁用'}）；选中梯级插入 ${paletteClicks} 个触点后共 ${selectedRungElements} 个元件；运行状态「${runningText}」，${scanText}`,
      evidence: { rungBefore, addClicks, rungAfter, addDisabled, paletteClicks, selectedRungElements, runningText, scanText, capacityShot },
    });
    await clickSim('复位');
    await sleep(200);

    // F11：并联支路渲染（默认 R1 自锁 = I0.0 ∥ Q0.0）
    await selectTemplate(page, '电机正反转互锁');
    await sleep(220);
    const branchView = await page.evaluate(() => {
      const stage = document.querySelector('.lm-rung .lm-stage');
      return {
        stages: document.querySelectorAll('.lm-rung:first-child .lm-stage').length,
        branches: stage ? stage.querySelectorAll('.lm-branch').length : 0,
        branchElements: stage ? stage.querySelectorAll('.lm-branch:first-child .lm-el').length : 0,
      };
    });
    await dismissToasts(page);
    const parallelShot = await shot('parallel-branches.png');
    record({
      id: 'QA-F11',
      group: '功能冒烟',
      title: '并联支路渲染（I0.0 ∥ Q0.0 自锁）',
      status: branchView.stages === 1 && branchView.branches === 2 ? 'PASS' : 'FAIL',
      severity: 'critical',
      detail: `默认 R1 并联组 ${branchView.stages} 个，支路 ${branchView.branches} 条，首支路元件 ${branchView.branchElements} 个`,
      evidence: { ...branchView, parallelShot },
    });

    // F12：手机端长梯级编辑（44px 触控、页面不横向溢出、梯级内部可横向滚动）
    await selectTemplate(page, '电机正反转互锁');
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await sleep(350);
    const ladderTabClicked = await clickByText(page, '.lm-tabbar [role="tab"]', '梯形图', 'contains');
    await sleep(350);
    const mobileFirstRung = await page.$('.lm-rung');
    if (mobileFirstRung) await mobileFirstRung.click();
    await sleep(200);
    const mobilePalette = await page.evaluateHandle(() => {
      const buttons = [...document.querySelectorAll('.lm-palette__item')];
      return buttons.find((button) => button.getAttribute('aria-label')?.includes('常开')) || buttons[0] || null;
    });
    let mobileAdds = 0;
    for (let index = 0; index < 10; index += 1) {
      const exists = await mobilePalette.evaluate((node) => Boolean(node));
      if (!exists) break;
      await mobilePalette.evaluate((node) => node.click());
      mobileAdds += 1;
      await sleep(35);
    }
    await sleep(250);
    const mobileLongRung = await page.evaluate(() => {
      const rung = document.querySelector('.lm-rung.is-selected') || document.querySelector('.lm-rung');
      const circuit = rung?.querySelector('.lm-rung__circuit');
      // 长梯级截图：关闭检查器、梯形图内部滚到支路末端，展示横向滚动能力
      const close = document.querySelector('.lm-inspector__close');
      if (close instanceof HTMLElement) close.click();
      const list = document.querySelector('.lm-rung-list');
      if (list && rung) {
        const listRect = list.getBoundingClientRect();
        const rungRect = rung.getBoundingClientRect();
        list.scrollTop += rungRect.top - listRect.top - 50;
      }
      if (circuit) circuit.scrollLeft = circuit.scrollWidth;
      const smallTargets = [...document.querySelectorAll('.lm-rung.is-selected button, .lm-ladder__toolbar-row button')]
        .filter((node) => {
          const rect = node.getBoundingClientRect();
          return rect.width > 0 && (rect.width < 44 || rect.height < 44);
        })
        .map((node) => node.getAttribute('aria-label') || node.textContent.trim().slice(0, 12));
      return {
        elements: rung ? rung.querySelectorAll('.lm-el').length : 0,
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        circuitScrollWidth: circuit ? circuit.scrollWidth : 0,
        circuitClientWidth: circuit ? circuit.clientWidth : 0,
        circuitOverflowX: circuit ? getComputedStyle(circuit).overflowX : 'none',
        smallTargets,
      };
    });
    await sleep(200);
    await dismissToasts(page);
    const mobileLongShot = await shot('mobile-long-rung.png');
    const mobileLongOk =
      ladderTabClicked &&
      mobileAdds === 10 &&
      mobileLongRung.elements >= 16 &&
      mobileLongRung.pageOverflow <= 1 &&
      (mobileLongRung.circuitScrollWidth > mobileLongRung.circuitClientWidth ||
        mobileLongRung.circuitOverflowX === 'auto' ||
        mobileLongRung.circuitOverflowX === 'scroll') &&
      mobileLongRung.smallTargets.length === 0;
    record({
      id: 'QA-F12',
      group: '功能冒烟',
      title: '手机端长梯级可编辑、44px 触控且无横向溢出',
      status: mobileLongOk ? 'PASS' : 'FAIL',
      severity: 'critical',
      detail: `梯形图 Tab=${ladderTabClicked}，追加 ${mobileAdds} 个触点后 ${mobileLongRung.elements} 个元件；页面横向溢出 ${mobileLongRung.pageOverflow}px；梯级内部 overflowX=${mobileLongRung.circuitOverflowX}（${mobileLongRung.circuitClientWidth}/${mobileLongRung.circuitScrollWidth}）；小于 44px 的触控目标 ${mobileLongRung.smallTargets.length} 个`,
      evidence: { ladderTabClicked, mobileAdds, ...mobileLongRung, mobileLongShot },
    });
    await page.setViewport({ width: 1366, height: 768, deviceScaleFactor: 1 });
    await sleep(300);
    await selectTemplate(page, '电机正反转互锁');
    await sleep(250);

    // F6：导入非法 JSON
    const invalidPath = path.join(tmpdir(), `laddermind-invalid-${Date.now()}.json`);
    writeFileSync(invalidPath, '{ "name": "坏文件", "rungs": [ }', 'utf8');
    const beforeImport = await page.evaluate(collectProjectSnapshot);
    let importEvidence = { fileInput: false, toast: [], afterImport: null, errors: 0 };
    const fileInput = await page.$('.lm-topbar__file');
    if (fileInput) {
      importEvidence.fileInput = true;
      const errorCountBefore = logs.pageErrors.length;
      await fileInput.uploadFile(invalidPath);
      await sleep(800);
      importEvidence.toast = await page.$$eval('.lm-toast__text', (nodes) => nodes.map((node) => node.textContent.trim()));
      importEvidence.afterImport = await page.evaluate(collectProjectSnapshot);
      importEvidence.errors = logs.pageErrors.length - errorCountBefore;
      importEvidence.mounted = await page.evaluate(() => Boolean(document.querySelector('.lm-shell')));
    }
    const importOk =
      importEvidence.fileInput &&
      importEvidence.toast.some((text) => text.includes('导入失败')) &&
      importEvidence.errors === 0 &&
      importEvidence.mounted === true &&
      importEvidence.afterImport?.projectName === beforeImport.projectName;
    record({
      id: 'QA-F6',
      group: '功能冒烟',
      title: '导入非法 JSON → 只提示不崩溃',
      status: importOk ? 'PASS' : 'FAIL',
      severity: 'critical',
      detail: importOk
        ? `提示「${importEvidence.toast.find((text) => text.includes('导入失败'))}」，项目未变、无异常`
        : `fileInput=${importEvidence.fileInput}，toast=${JSON.stringify(importEvidence.toast)}，新异常=${importEvidence.errors}，项目名是否保持=${importEvidence.afterImport?.projectName === beforeImport.projectName}`,
      evidence: { beforeImport, ...importEvidence },
    });

    // F13：导入改造前的旧 JSON（v2 信封 / X-Y 地址 / 4 梯级 / 9 变量）
    const legacyPath = path.join(tmpdir(), `laddermind-legacy-${Date.now()}.json`);
    const legacyRungs = [
      {
        id: 'rung-1',
        order: 1,
        comment: '正转启动：X0 启动，X2 停止（常闭），Y1 反转互锁',
        elements: [
          { id: 'r1-e1', kind: 'NO', address: 'X0' },
          { id: 'r1-e2', kind: 'NC', address: 'X2' },
          { id: 'r1-e3', kind: 'NC', address: 'Y1', group: 'forward-reverse' },
          { id: 'r1-e4', kind: 'COIL', address: 'Y0', group: 'forward-reverse' },
        ],
      },
      {
        id: 'rung-2',
        order: 2,
        comment: '反转启动',
        elements: [
          { id: 'r2-e1', kind: 'NO', address: 'X1' },
          { id: 'r2-e2', kind: 'NC', address: 'X2' },
          { id: 'r2-e3', kind: 'NC', address: 'Y0', group: 'forward-reverse' },
          { id: 'r2-e4', kind: 'COIL', address: 'Y1', group: 'forward-reverse' },
        ],
      },
      {
        id: 'rung-3',
        order: 3,
        comment: '正转延时',
        elements: [
          { id: 'r3-e1', kind: 'NO', address: 'Y0' },
          { id: 'r3-e2', kind: 'TON', address: 'T0', presetMs: 3000 },
        ],
      },
      {
        id: 'rung-4',
        order: 4,
        comment: '延时指示',
        elements: [
          { id: 'r4-e1', kind: 'NO', address: 'T0' },
          { id: 'r4-e2', kind: 'COIL', address: 'Y2' },
        ],
      },
    ];
    const legacyVars = [
      ['X0', '正转启动按钮'],
      ['X1', '反转启动按钮'],
      ['X2', '停止按钮'],
      ['Y0', '正转接触器'],
      ['Y1', '反转接触器'],
      ['Y2', '运行指示灯'],
      ['T0', '延时定时器'],
      ['M0', '中间继电器 M0'],
      ['M1', '中间继电器 M1'],
    ].map(([address, name], index) => ({
      id: `v-${index}`,
      address,
      name,
      type: address === 'T0' ? 'TIMER' : 'BOOL',
      initial: address === 'T0' ? 0 : false,
      presetMs: address === 'T0' ? 3000 : undefined,
      remoteState: 'writable',
    }));
    writeFileSync(
      legacyPath,
      JSON.stringify({
        kind: 'laddermind-project',
        schemaVersion: 2,
        project: {
          id: 'legacy-motor',
          schemaVersion: 1,
          name: '旧工程：电机正反转',
          description: '改造前导出',
          createdAt: '2025-01-01T00:00:00.000Z',
          updatedAt: '2025-01-01T00:00:00.000Z',
          rungs: legacyRungs,
          variables: legacyVars,
          meta: { tags: [], intentionalErrors: false },
        },
        variables: legacyVars,
        metadata: { exportedAt: '2025-01-01T00:00:00.000Z', app: 'LadderMind AI', appVersion: '0.1.0' },
      }),
      'utf8',
    );
    let legacyImport = { toast: [], snapshot: null, rows: [], elements: [], errors: 0 };
    if (fileInput) {
      const errorsBefore = logs.pageErrors.length;
      await fileInput.uploadFile(legacyPath);
      await sleep(900);
      legacyImport.toast = await page.$$eval('.lm-toast__text', (nodes) => nodes.map((node) => node.textContent.trim()));
      legacyImport.snapshot = await page.evaluate(collectProjectSnapshot);
      legacyImport.rows = await page.$$eval('.lm-var-row .lm-addr', (nodes) => nodes.map((node) => node.textContent.trim()));
      legacyImport.elements = await page.$$eval('.lm-rung .lm-el__addr', (nodes) => nodes.map((node) => node.textContent.trim()));
      legacyImport.errors = logs.pageErrors.length - errorsBefore;
    }
    const expectedRows = ['I0.0', 'I0.1', 'I0.2', 'Q0.0', 'Q0.1', 'Q0.2', 'T0', 'M0.0', 'M0.1'];
    const legacyOk =
      Boolean(fileInput) &&
      legacyImport.toast.some((text) => text.includes('已导入项目')) &&
      legacyImport.snapshot?.rungs === 4 &&
      legacyImport.snapshot?.varRows === 9 &&
      legacyImport.rows.join(',') === expectedRows.join(',') &&
      legacyImport.elements[0] === 'I0.0' &&
      legacyImport.elements[1] === 'I0.2' &&
      legacyImport.errors === 0;
    record({
      id: 'QA-F13',
      group: '功能冒烟',
      title: '导入改造前旧 JSON：梯级 / 变量完整且地址映射为 I/Q/M',
      status: legacyOk ? 'PASS' : 'FAIL',
      severity: 'critical',
      detail: legacyOk
        ? `旧文件 4 梯级 / 9 变量完整；变量地址 ${legacyImport.rows.join(' ')}；首梯级元件 ${legacyImport.elements.slice(0, 4).join(' ')}`
        : `toast=${JSON.stringify(legacyImport.toast)}；梯级=${legacyImport.snapshot?.rungs}，变量=${legacyImport.snapshot?.varRows}；地址=${legacyImport.rows.join(',')}；新异常=${legacyImport.errors}`,
      evidence: legacyImport,
    });

  } else {
    ['QA-F1', 'QA-F2', 'QA-F3', 'QA-F4', 'QA-F5', 'QA-F6', 'QA-F7', 'QA-F8', 'QA-F9', 'QA-F10', 'QA-F11', 'QA-F12', 'QA-F13'].forEach((id) =>
      skip(id, '功能冒烟', '功能冒烟检查', '页面未挂载'),
    );
  }

  /* ---------- 可访问性 ---------- */
  if (mounted) {
    await page.setViewport({ width: 1366, height: 768, deviceScaleFactor: 1 });
    await sleep(250);
    const basics = await page.evaluate(collectA11yBasics);
    record({
      id: 'QA-A1',
      group: '可访问性',
      title: '图片均有 alt',
      status: basics.imagesWithoutAlt.length === 0 ? 'PASS' : 'FAIL',
      severity: 'minor',
      detail: `${basics.imagesWithoutAlt.length} 个 <img> 缺少 alt`,
      evidence: basics.imagesWithoutAlt,
    });
    record({
      id: 'QA-A2',
      group: '可访问性',
      title: '按钮 / 链接均有可访问名称',
      status: basics.buttonsWithoutName.length === 0 ? 'PASS' : 'FAIL',
      severity: 'critical',
      detail: `${basics.buttonsWithoutName.length} 个可点元素无可访问名称`,
      evidence: basics.buttonsWithoutName,
    });
    record({
      id: 'QA-A3',
      group: '可访问性',
      title: '表单控件均有关联 label',
      status: basics.controlsWithoutLabel.length === 0 ? 'PASS' : 'FAIL',
      severity: 'critical',
      detail: `${basics.controlsWithoutLabel.length} 个控件缺少 label / aria-label`,
      evidence: basics.controlsWithoutLabel,
    });

    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      document.body.focus();
    });
    const focusTrace = [];
    for (let index = 0; index < 26; index += 1) {
      await page.keyboard.press('Tab');
      await sleep(40);
      const info = await page.evaluate(() => {
        const element = document.activeElement;
        if (!element || element === document.body) return null;
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        const outlineWidth = parseFloat(style.outlineWidth) || 0;
        // 焦点样式可能落在直接父级（如 .lm-search:focus-within 的 box-shadow）
        const parent = element.parentElement;
        const parentStyle = parent ? getComputedStyle(parent) : null;
        const parentOutline = parentStyle ? (parseFloat(parentStyle.outlineWidth) || 0) : 0;
        const parentIndicator = Boolean(
          parentStyle &&
            ((parentStyle.outlineStyle !== 'none' && parentOutline > 0) || parentStyle.boxShadow !== 'none'),
        );
        return {
          tag: element.tagName.toLowerCase(),
          className: typeof element.className === 'string' ? element.className.split(' ').slice(0, 2).join('.') : '',
          name: (element.getAttribute('aria-label') || element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 24),
          outline: `${style.outlineStyle} ${style.outlineWidth}`,
          boxShadow: style.boxShadow,
          parentIndicator,
          visible: (style.outlineStyle !== 'none' && outlineWidth > 0) || style.boxShadow !== 'none' || parentIndicator,
          rect: [Math.round(rect.width), Math.round(rect.height)],
        };
      });
      if (info) focusTrace.push(info);
    }
    const noFocusRing = focusTrace.filter((item) => !item.visible);
    record({
      id: 'QA-A4',
      group: '可访问性',
      title: '键盘焦点可见',
      status: noFocusRing.length === 0 && focusTrace.length > 0 ? 'PASS' : 'FAIL',
      severity: 'minor',
      detail:
        focusTrace.length === 0
          ? 'Tab 键未落到任何可聚焦元素'
          : `Tab ${focusTrace.length} 次，${noFocusRing.length} 个元素无可见焦点样式`,
      evidence: { samples: focusTrace.slice(0, 12), noFocusRing: noFocusRing.slice(0, 10) },
    });
  } else {
    ['QA-A1', 'QA-A2', 'QA-A3', 'QA-A4'].forEach((id) => skip(id, '可访问性', '可访问性检查', '页面未挂载'));
  }

  /* ---------- 截图归档 ---------- */
  console.log(`\n${ANSI.bold}[6/6] 截图归档${ANSI.reset}`);
  await page.setViewport({ width: 1366, height: 768, deviceScaleFactor: 1 });
  await sleep(300);
  await shot('desktop-1366x768.png');
  await page.setViewport({ width: 1200, height: 800, deviceScaleFactor: 1 });
  await sleep(300);
  await shot('compact-1200x800.png');

  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await sleep(350);
  const tabLabels = ['梯形图', '仿真', 'Copilot', '变量表', '远程控制'];
  const tabShots = [];
  for (let index = 0; index < tabLabels.length; index += 1) {
    const label = tabLabels[index];
    const clicked = await clickByText(page, '.lm-tabbar [role="tab"]', label, 'contains');
    await sleep(350);
    const state = await page.evaluate(() => ({
      tab: document.querySelector('.lm-mobile-main')?.getAttribute('data-tab') || null,
      title: document.querySelector('.lm-mobile-main .lm-panel__title')?.textContent?.trim() || null,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    const file = await shot(`mobile-390x844-${String(index + 1).padStart(2, '0')}-${state.tab || 'unknown'}.png`);
    tabShots.push({ label, clicked, ...state, file });
  }
  record({
    id: 'QA-S2',
    group: '截图归档',
    title: '桌面 / 移动截图已归档',
    status: 'PASS',
    severity: 'info',
    detail: `${screenshots.length} 张 → ${OUT_DIR}`,
    evidence: { screenshots, mobileTabs: tabShots },
  });
  const badTabs = tabShots.filter((item) => !item.clicked || !item.tab || item.overflow > 1);
  record({
    id: 'QA-L10',
    group: '关键布局断言',
    title: '移动端五个 Tab 可切换且无横向滚动',
    status: !mounted ? 'SKIP' : badTabs.length === 0 && tabShots.length === 5 ? 'PASS' : 'FAIL',
    severity: mounted ? 'critical' : 'info',
    detail: !mounted
      ? '页面未挂载，截图仅作证据'
      : tabShots.length !== 5
        ? `只走了 ${tabShots.length} 个 Tab`
        : badTabs.length === 0
          ? '梯形图 / 仿真 / Copilot / 变量表 / 远程控制均可切换'
          : `${badTabs.length} 个 Tab 异常：${badTabs.map((item) => `${item.label}(${item.tab || 'null'})`).join(', ')}`,
    evidence: tabShots,
  });

  await browser.close();
  stopServer(server);

  /* ---------- 汇总 ---------- */
  summary();
}

function summary() {
  const tally = { PASS: 0, FAIL: 0, WARN: 0, SKIP: 0 };
  results.forEach((item) => {
    tally[item.status] = (tally[item.status] || 0) + 1;
  });
  const failures = results.filter((item) => item.status === 'FAIL');
  const blockers = failures.filter((item) => item.severity === 'blocking' || item.severity === 'critical');

  console.log(`\n${ANSI.bold}===== QA 汇总 =====${ANSI.reset}`);
  console.log(`PASS ${tally.PASS}  FAIL ${tally.FAIL}  WARN ${tally.WARN}  SKIP ${tally.SKIP}`);
  if (failures.length) {
    console.log(`\n${ANSI.red}未通过：${ANSI.reset}`);
    failures.forEach((item) => console.log(` - [${item.severity}] ${item.id} ${item.title} — ${item.detail}`));
  }
  mkdirSync(OUT_DIR, { recursive: true });
  const output = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE_URL,
    outDir: OUT_DIR,
    tally,
    results,
    logs,
    screenshots,
  };
  const file = path.join(OUT_DIR, 'qa-result.json');
  writeFileSync(file, JSON.stringify(output, null, 2), 'utf8');
  console.log(`\n结果 JSON：${file}`);
  console.log(`截图目录：${OUT_DIR}`);
  process.exitCode = blockers.length > 0 ? 1 : 0;
}

main().catch((error) => {
  console.error(`${ANSI.red}QA 运行异常：${ANSI.reset}`, error);
  try {
    summary();
  } catch {
    process.exitCode = 1;
  }
});
