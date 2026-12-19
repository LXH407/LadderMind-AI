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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await page.setViewport({ width: 1440, height: 900 });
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
    const hit = items.find((i) => i.querySelector('.lm-menu__item-name')?.textContent.trim() === needle);
    hit?.click();
    return Boolean(hit);
  }, name);
  await sleep(500);
  return ok;
};
const selectPou = async (name) => {
  const ok = await page.evaluate((needle) => {
    const item = [...document.querySelectorAll('.lm-poubar__item')].find((n) => n.getAttribute('data-pou-name') === needle);
    item?.click();
    return Boolean(item);
  }, name);
  await sleep(350);
  return ok;
};
const shot = async (name) => {
  await page.screenshot({ path: `${OUT}/${name}` });
  console.log('shot', name);
};

await selectTemplate('功能块多实例：电机正反转');
await sleep(300);
await shot('pou-list.png');

await selectPou('FB_MotorRev');
await sleep(300);
await page.evaluate(() => {
  const el = [...document.querySelectorAll('.lm-rung .lm-el')].find((n) => n.classList.contains('lm-el--call'));
  el?.click();
});
await sleep(350);
await shot('fb-editor-call.png');

await page.evaluate(() => {
  const tab = [...document.querySelectorAll('.lm-ladder__tab')].find((n) => n.textContent.includes('局部变量'));
  tab?.click();
});
await sleep(300);
await shot('pou-local-variables.png');
await page.evaluate(() => {
  const tab = [...document.querySelectorAll('.lm-ladder__tab')].find((n) => n.textContent.includes('梯形图'));
  tab?.click();
});
await sleep(200);

await selectPou('MAIN');
await sleep(200);
await page.setViewport({ width: 1440, height: 1180 });
await sleep(400);
await clickText('.lm-sim__controls button, .lm-sim button', '运行');
await sleep(600);
const press = async (label) => {
  const ok = await page.evaluate((needle) => {
    const buttons = [...document.querySelectorAll('.lm-sim__io-group button.lm-io')];
    const hit = buttons.find(
      (b) => (b.getAttribute('aria-label') || '').includes(needle) || (b.textContent || '').includes(needle),
    );
    hit?.click();
    return Boolean(hit);
  }, label);
  await sleep(400);
  return ok;
};
console.log('press', await press('I0.0'), await press('I0.3'));
await sleep(500);
// 变量表滚动到 Q 区，让两台电机的输出同屏
await page.evaluate(() => {
  const row = [...document.querySelectorAll('.lm-var-row')].find((r) => r.querySelector('.lm-addr')?.textContent?.trim() === 'Q0.0');
  row?.scrollIntoView({ block: 'start' });
});
await sleep(300);
await shot('fb-two-instances.png');
console.log(
  'outputs',
  await page.evaluate(() =>
    [...document.querySelectorAll('.lm-var-row')]
      .filter((r) => (r.querySelector('.lm-addr')?.textContent ?? '').startsWith('Q'))
      .map((r) => `${r.querySelector('.lm-addr')?.textContent?.trim()}=${r.querySelector('.lm-value')?.textContent?.trim()}`)
      .join(' '),
  ),
);

await clickText('.lm-sim__controls button, .lm-sim button', '暂停');
await sleep(250);
await clickText('.lm-sim__controls button, .lm-sim button', '单步');
await sleep(700);
await page.evaluate(() => document.querySelector('.lm-calltrace')?.scrollIntoView({ block: 'center' }));
await sleep(250);
await shot('fb-single-step-trace.png');

const openEng = async (tab) => {
  await page.evaluate((label) => {
    const button = [...document.querySelectorAll('.lm-topbar__left button')].find((item) => item.textContent.includes('工程'));
    button?.click();
    window.setTimeout(() => {
      [...document.querySelectorAll('.lm-eng__tab')].find((item) => item.textContent.includes(label))?.click();
    }, 80);
  }, tab);
  await sleep(600);
};
await page.setViewport({ width: 1440, height: 1000 });
await openEng('交叉引用');
await page.select('[data-field="xref-pou"]', 'FB_MotorRev').catch(() => {});
await sleep(400);
await shot('xref-cross-pou.png');
await openEng('指令表');
await page.select('[data-field="listing-pou"]', 'FB_MotorRev').catch(() => {});
await sleep(400);
await shot('listing-pou-filter.png');
await page.evaluate(() => document.querySelector('.lm-eng__close')?.click());
await sleep(300);

await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
await sleep(500);
await clickText('.lm-tabbar [role="tab"]', '梯形图');
await sleep(400);
await selectPou('FB_MotorRev');
await sleep(400);
await shot('mobile-pou-switch.png');
console.log(
  'mobile',
  await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    active: document.querySelector('.lm-poubar')?.getAttribute('data-active-pou'),
    small: [...document.querySelectorAll('.lm-poubar button, .lm-ladder__tab, .lm-topbar__pou-chip')]
      .map((n) => ({ cls: n.className, h: Math.round(n.getBoundingClientRect().height) }))
      .filter((n) => n.h > 0 && n.h < 44),
  })),
);
await browser.close();
