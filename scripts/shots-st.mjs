/**
 * ST 前端浏览器实测与截图：
 * 1. ST 模板 + ST 编辑器；
 * 2. 故意写错语法 → 行号高亮 + 中文诊断；
 * 3. 写一段含 IF 与定时器调用的 ST → 编译 0 error → 运行看输出；
 * 4. LD → ST 转换 Diff 确认；
 * 5. 手机端 ST 视图（390×844，检查横向溢出 / 44px 控件）；
 * 6. 等价性对拍输出截图（渲染 compiler-check 的 PASS 行）。
 */
import puppeteer from 'puppeteer-core';
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const OUT = '/workspace/LadderMind-AI/docs/screenshots';
mkdirSync(OUT, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
await page.setViewport({ width: 1440, height: 1000 });
await page.goto('http://127.0.0.1:4177/', { waitUntil: 'networkidle2' });
await sleep(800);

const clickText = async (selector, text) =>
  page.evaluate(
    (sel, needle) => {
      const nodes = [...document.querySelectorAll(sel)];
      const hit = nodes.find((node) => (node.textContent || '').includes(needle));
      hit?.click();
      return Boolean(hit);
    },
    selector,
    text,
  );

const selectTemplate = async (name) => {
  if (!(await page.$('.lm-menu__panel'))) {
    await clickText('.lm-topbar__right button', '示例场景');
    await sleep(250);
  }
  const ok = await page.evaluate((needle) => {
    const items = [...document.querySelectorAll('.lm-menu__item')];
    const hit = items.find((item) => item.querySelector('.lm-menu__item-name')?.textContent.trim() === needle);
    hit?.click();
    return Boolean(hit);
  }, name);
  await sleep(700);
  return ok;
};

const selectPou = async (name) => {
  const ok = await page.evaluate((needle) => {
    const item = [...document.querySelectorAll('.lm-poubar__item')].find((node) => node.getAttribute('data-pou-name') === needle);
    item?.click();
    return Boolean(item);
  }, name);
  await sleep(500);
  return ok;
};

const openStTab = async () => {
  await page.evaluate(() => {
    [...document.querySelectorAll('.lm-ladder__tab')].find((node) => node.getAttribute('data-tab') === 'st')?.click();
  });
  await sleep(500);
};

const setStCode = async (code) => {
  await page.evaluate((text) => {
    const textarea = document.querySelector('[data-st-textarea]');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(textarea, text);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  }, code);
  await sleep(700);
};

const saveSt = async () => {
  await page.evaluate(() => document.querySelector('[data-st-save]')?.click());
  await sleep(800);
};

const shot = async (name) => {
  await page.screenshot({ path: `${OUT}/${name}` });
  console.log('shot', name);
};

const stStatus = () =>
  page.evaluate(() => {
    const error = document.querySelector('[data-st-status]')?.textContent?.trim() ?? '';
    const lines = [...document.querySelectorAll('.lm-st__line-no.is-error')].map((node) => node.textContent.trim());
    const diagnostics = [...document.querySelectorAll('.lm-st__diagnostic')].map((node) => node.textContent.trim()).slice(0, 5);
    return { error, errorLines: lines, diagnostics };
  });

/* 1. ST 模板与编辑器 */
console.log('template ST', await selectTemplate('ST 传送带：定时器 + 状态锁存'));
console.log('pou FB_Conveyor', await selectPou('FB_Conveyor'));
await openStTab();
console.log('status', await stStatus());
await shot('st-editor.png');

/* 2. 语法错误：IF 缺 THEN */
await setStCode(`(* 故意写错：IF 缺少 THEN *)\nstopTimer(IN := start, PT := T#2s);\nIF stopTimer.Q\n  runLamp := TRUE;\nEND_IF;\n`);
await saveSt();
console.log('syntax status', await stStatus());
await page.evaluate(() => document.querySelector('[data-st-diagnostics]')?.scrollIntoView({ block: 'center' }));
await sleep(400);
await shot('st-diagnostics.png');

/* 3. 写一段可用 ST（IF + 定时器）→ 0 error → 运行 */
await selectTemplate('ST 传送带：定时器 + 状态锁存');
await selectPou('FB_Conveyor');
await openStTab();
await setStCode(`(* 网页实测：定时器 + IF；启动 2s 后运行灯亮，故障灯跟随 jam *)\nstopTimer(IN := start, PT := T#2s, Q := motor);\nIF stopTimer.Q THEN\n  runLamp := TRUE;\nELSE\n  runLamp := FALSE;\nEND_IF;\njamLamp := jam;\n`);
console.log('edit status', await stStatus());
await saveSt();
console.log('saved status', await stStatus());
await shot('st-editor-valid.png');

await page.evaluate(() => {
  const button = [...document.querySelectorAll('.lm-sim__controls button, .lm-sim button')].find((node) => (node.textContent || '').includes('运行'));
  button?.click();
});
await sleep(600);
const pressInput = async (label) => {
  const ok = await page.evaluate((needle) => {
    const buttons = [...document.querySelectorAll('.lm-sim__io-group button.lm-io')];
    const hit = buttons.find((button) => (button.getAttribute('aria-label') || '').includes(needle) || (button.textContent || '').includes(needle));
    hit?.click();
    return Boolean(hit);
  }, label);
  await sleep(400);
  return ok;
};
console.log('press I0.0', await pressInput('I0.0'));
await sleep(2400);
console.log(
  'outputs after 2.4s',
  await page.evaluate(() =>
    [...document.querySelectorAll('.lm-var-row')]
      .filter((row) => (row.querySelector('.lm-addr')?.textContent ?? '').startsWith('Q'))
      .map((row) => `${row.querySelector('.lm-addr')?.textContent?.trim()}=${row.querySelector('.lm-value')?.textContent?.trim()}`)
      .join(' '),
  ),
);
await pressInput('I0.2');
await sleep(500);
await page.evaluate(() => {
  const row = [...document.querySelectorAll('.lm-var-row')].find((node) => node.querySelector('.lm-addr')?.textContent?.trim() === 'Q0.0');
  row?.scrollIntoView({ block: 'start' });
});
await sleep(300);
await shot('st-template-run.png');
console.log(
  'outputs after jam',
  await page.evaluate(() =>
    [...document.querySelectorAll('.lm-var-row')]
      .filter((row) => (row.querySelector('.lm-addr')?.textContent ?? '').startsWith('Q'))
      .map((row) => `${row.querySelector('.lm-addr')?.textContent?.trim()}=${row.querySelector('.lm-value')?.textContent?.trim()}`)
      .join(' '),
  ),
);
await clickText('.lm-sim__controls button, .lm-sim button', '暂停');
await sleep(200);

/* 4. LD → ST Diff 确认 */
console.log('template LD', await selectTemplate('LD 传送带：ST 等价对照'));
console.log('pou LD', await selectPou('FB_Conveyor_LD'));
await openStTab();
await page.evaluate(() => document.querySelector('[data-st-convert]')?.click());
await sleep(600);
const diffInfo = await page.evaluate(() => ({
  hasModal: Boolean(document.querySelector('[data-st-diff]')),
  adds: document.querySelectorAll('[data-st-diff] .lm-diff__line--add').length,
  removes: document.querySelectorAll('[data-st-diff] .lm-diff__line--remove').length,
}));
console.log('diff', diffInfo);
await shot('ld-to-st-diff.png');
await page.evaluate(() => document.querySelector('[data-st-diff-confirm]')?.click());
await sleep(900);
console.log(
  'after convert',
  await page.evaluate(() => ({
    hasEditor: Boolean(document.querySelector('[data-st-textarea]')),
    text: (document.querySelector('[data-st-textarea]')?.value ?? '').slice(0, 120),
    status: document.querySelector('[data-st-status]')?.textContent?.trim(),
  })),
);
await shot('ld-to-st-converted.png');

/* 5. 手机端 ST：先在桌面视口选中模板/POU，再切到手机视口 */
await page.setViewport({ width: 1440, height: 1000 });
await sleep(500);
console.log('mobile template', await selectTemplate('ST 传送带：定时器 + 状态锁存'));
await selectPou('FB_Conveyor');
await openStTab();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
await sleep(700);
await page.evaluate(() => {
  const tab = [...document.querySelectorAll('.lm-tabbar [role="tab"]')].find((node) => (node.textContent || '').includes('梯形图'));
  tab?.click();
});
await sleep(700);
await openStTab();
await sleep(600);
const mobile = await page.evaluate(() => {
  const small = [...document.querySelectorAll('.lm-st__actions .lm-btn, .lm-st__diagnostic, .lm-st-notice__actions .lm-btn')]
    .map((node) => ({ text: (node.textContent || '').trim().slice(0, 20), height: Math.round(node.getBoundingClientRect().height) }))
    .filter((item) => item.height > 0 && item.height < 44);
  const editor = document.querySelector('.lm-st');
  return {
    pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
    editorWidth: editor ? Math.round(editor.getBoundingClientRect().width) : 0,
    viewport: window.innerWidth,
    small,
  };
});
console.log('mobile', mobile);
await shot('st-mobile.png');

/* 6. 对拍输出（真实 compiler-check 输出） */
let output = '';
try {
  output = execSync('node scripts/compiler-check.mjs', { cwd: '/workspace/LadderMind-AI', encoding: 'utf8', timeout: 120000 });
} catch (error) {
  output = String(error.stdout ?? error.message);
}
const picked = output
  .split('\n')
  .filter((line) => /ST 前端|ST |200 行|结果：|FAIL/.test(line))
  .join('\n');
const escapeHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const rendered = picked
  .split('\n')
  .map((line) => (line.startsWith('PASS') ? `<span class="pass">${escapeHtml(line)}</span>` : escapeHtml(line)))
  .join('\n');
await page.setViewport({ width: 1280, height: 900 });
await page.setContent(
  `<html><head><meta charset="utf-8"><style>
  body{margin:0;padding:28px;background:#0f172a;color:#e2e8f0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;line-height:1.7}
  h1{font-size:18px;color:#7dd3fc;margin:0 0 12px}
  .meta{color:#94a3b8;margin-bottom:18px}
  pre{white-space:pre-wrap;word-break:break-word;background:#111c33;border:1px solid #1e3a5f;border-radius:10px;padding:18px}
  .pass{color:#4ade80}
  </style></head><body><h1>LadderMind AI · ST 等价性与编译检查</h1>
  <div class="meta">同一逻辑 ST / LD 双实现 · 逐扫描对拍 · 200 行 ST 性能 · compiler-check 实际输出</div>
  <pre>${rendered}</pre></body></html>`,
  { waitUntil: 'load' },
);
await sleep(300);
await page.screenshot({ path: `${OUT}/st-equivalence.png`, fullPage: true });
console.log('shot st-equivalence.png');

console.log('DONE');
await browser.close();
