/**
 * 数组 / UDT 浏览器实测与截图（v3.x）：
 * 1. 配方模板运行：X0/X1 切换 → QW0/QW1 输出不同配方；
 * 2. 变量表展开全局数组 MW20[0..3]；
 * 3. FB_Recipe 的 TYPE（UDT）声明编辑；
 * 4. ST 数组访问（buf[3] / recipes[sel].temp）；
 * 5. 越界诊断（buf[9] → E6026 中文提示）；
 * 6. 手机端展开数组 / UDT，检查无横向溢出与 44px 控件。
 */
import puppeteer from 'puppeteer-core';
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
await page.setViewport({ width: 1440, height: 1150 });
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

const click = async (selector) =>
  page.evaluate((sel) => {
    const node = document.querySelector(sel);
    node?.click();
    return Boolean(node);
  }, selector);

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
  await sleep(900);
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

const openTab = async (tab) => {
  await page.evaluate((value) => {
    [...document.querySelectorAll('.lm-ladder__tab')].find((node) => node.getAttribute('data-tab') === value)?.click();
  }, tab);
  await sleep(500);
};

const shot = async (name) => {
  await page.screenshot({ path: `${OUT}/${name}` });
  console.log('shot', name);
};

/** 展开变量表的数组行，并把第一个元素行滚到容器可视区中间 */
const expandArrayRow = async (rowSelector) => {
  await page.evaluate((sel) => {
    document.querySelector(sel)?.querySelector('.lm-var-row__expand')?.click();
  }, rowSelector);
  await sleep(450);
  await page.evaluate(() => {
    const scroll = document.querySelector('.lm-var-table__scroll');
    const element = document.querySelector('.lm-var-row--element');
    if (scroll && element) {
      scroll.scrollTop =
        element.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop - 90;
    }
  });
  await sleep(400);
};

const readTable = () =>
  page.evaluate(() => {
    const rows = [...document.querySelectorAll('.lm-var-row')].map((row) => row.textContent.replace(/\s+/g, ' ').trim());
    return rows;
  });

const clickInput = async (address) =>
  page.evaluate((addr) => {
    const button = [...document.querySelectorAll('.lm-io')].find((node) => node.textContent.includes(addr));
    button?.click();
    return Boolean(button);
  }, address);

/* 1. 配方模板：运行 + X0/X1 切换 */
console.log('template', await selectTemplate('配方存储与料仓位号（数组 + UDT）'));
await clickText('.lm-sim__controls button', '运行');
await sleep(600);
await clickInput('I0.0');
await sleep(500);
const afterX0 = await readTable();
await clickInput('I0.1');
await sleep(500);
const afterX0X1 = await readTable();
await shot('recipe-template.png');
console.log('afterX0', afterX0.filter((row) => row.includes('QW0') || row.includes('QW1')));
console.log('afterX0X1', afterX0X1.filter((row) => row.includes('QW0') || row.includes('QW1')));

/* 2. 变量表展开 MW20[0..3] */
await expandArrayRow('tr[data-address="MW20"]');
await shot('variables-array-expanded.png');
console.log(
  'array rows',
  await page.evaluate(() =>
    [...document.querySelectorAll('.lm-var-row--element')].map((row) => row.textContent.replace(/\s+/g, ' ').trim()),
  ),
);

/* 3. UDT 声明编辑 + 展开字段树 */
await selectPou('FB_Recipe');
await openTab('localvars');
await click('[data-testid="udt-editor"] summary');
await sleep(400);
await page.evaluate(() => {
  const row = document.querySelector('tr[data-var-name="recipes"]');
  row?.querySelector('.lm-localvars__expand')?.click();
  document.querySelector('[data-testid="udt-editor"]')?.scrollIntoView({ block: 'start' });
});
await sleep(700);
await shot('udt-declaration.png');
console.log(
  'udt field rows',
  await page.evaluate(() =>
    [...document.querySelectorAll('.lm-localvars__fieldrow')].slice(0, 10).map((row) => row.textContent.replace(/\s+/g, ' ').trim()),
  ),
);
await page.evaluate(() => document.querySelector('tr[data-var-name="recipes"]')?.scrollIntoView({ block: 'start' }));
await sleep(500);
await shot('udt-field-tree.png');

/* 4. ST 数组访问 */
await openTab('st');
await sleep(500);
const stText = await page.evaluate(() => document.querySelector('[data-st-textarea]')?.value ?? '');
console.log('st has buf[3]', stText.includes('buf[3]'), 'has recipes[sel]', stText.includes('recipes[sel]'));
await shot('st-array-access.png');

/* 5. 越界诊断 */
await page.evaluate(() => {
  const textarea = document.querySelector('[data-st-textarea]');
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(textarea, '(* 数组越界诊断：buf 声明范围 0..7 *)\nbuf[9] := 1;\n');
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
});
await sleep(500);
await click('[data-st-save]');
await sleep(800);
const diagnostics = await page.evaluate(() => ({
  status: document.querySelector('[data-st-status]')?.textContent?.trim() ?? '',
  lines: [...document.querySelectorAll('.lm-st__diagnostic')].map((node) => node.textContent.replace(/\s+/g, ' ').trim()).slice(0, 4),
}));
console.log('diagnostics', diagnostics);
await page.evaluate(() => document.querySelector('[data-st-diagnostics]')?.scrollIntoView({ block: 'center' }));
await sleep(300);
await shot('array-oob-diagnostic.png');

/* 6. 梯形图元件属性：buf[3] 常量下标 */
await page.setViewport({ width: 1440, height: 1150 });
await page.reload({ waitUntil: 'networkidle2' });
await sleep(900);
await selectTemplate('配方存储与料仓位号（数组 + UDT）');
await selectPou('MAIN');
await openTab('ladder');
await page.evaluate(() => {
  const element = document.querySelector('.lm-rung[data-rung-order="2"] .lm-el[data-element-kind="MATH"]');
  element?.click();
  element?.scrollIntoView({ block: 'center' });
});
await sleep(600);
const ldOperand = await page.evaluate(() => {
  const values = [...document.querySelectorAll('input')].map((input) => input.value);
  return { hasBuf3: values.includes('buf[3]'), inspectorError: document.querySelector('.lm-field__error')?.textContent?.trim() ?? '' };
});
console.log('ld operand', ldOperand);
await shot('ld-array-operand.png');

/* 7. 手机端：变量表展开 MW20，检查横向溢出与 44px */
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
await page.reload({ waitUntil: 'networkidle2' });
await sleep(900);
await selectTemplate('配方存储与料仓位号（数组 + UDT）');
const clickMobileTab = async (label) => {
  await page.evaluate((needle) => {
    [...document.querySelectorAll('.lm-tabbar__item')].find((node) => (node.textContent || '').includes(needle))?.click();
  }, label);
  await sleep(500);
};
await clickMobileTab('仿真');
await clickText('.lm-sim__controls button', '运行');
await sleep(600);
await clickMobileTab('变量表');
await sleep(500);
await expandArrayRow('tr[data-address="MW20"]');
const mobile = await page.evaluate(() => {
  const overflow = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
  const controls = [...document.querySelectorAll('button, input, select')]
    .filter((node) => {
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.height < 44;
    })
    .map((node) => `${node.tagName}:${(node.textContent || node.getAttribute('aria-label') || '').trim().slice(0, 16)}:${node.getBoundingClientRect().height}`);
  const elementRows = [...document.querySelectorAll('.lm-var-row--element')].map((row) => row.textContent.replace(/\s+/g, ' ').trim());
  return { overflow, smallControls: controls.length, samples: controls.slice(0, 5), elementRows };
});
console.log('mobile', mobile);
await shot('mobile-array-expanded.png');

await browser.close();
