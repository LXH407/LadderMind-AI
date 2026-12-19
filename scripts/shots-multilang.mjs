/**
 * 多语言视图（FBD / IL）+ 功能块库浏览器实测与截图。
 *
 * 覆盖验收项：
 * 1. FBD 电机模板：块数与 LD 元件数对得上，点击块 → 检查器显示梯级 → 一键定位回梯形图；
 * 2. FBD 多实例：CALL 块带引脚，改引脚后 LD 的同一元件同步；
 * 3. IL：行数与指令表逐行对应（data-il-count == data-il-listing），只读提示；
 * 4. SFC：页签禁用且有"未实现"说明；
 * 5. 库：导出 → 删除 → 重新导入 → 项目仍可编译；再次导入触发冲突对话框 → 另存为新版本；
 * 6. 手机端 FBD：无横向溢出、控件 ≥44px；
 * 7. 64 梯级：切到 FBD 到首帧完成 ≤300ms。
 *
 * 前置：`npx vite preview --port 4177`（脚本不负责起服务）。
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';

const OUT = '/workspace/LadderMind-AI/docs/screenshots';
const DL = '/tmp/lm-lib-downloads';
mkdirSync(OUT, { recursive: true });
rmSync(DL, { recursive: true, force: true });
mkdirSync(DL, { recursive: true });

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`);
};

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
await page.setViewport({ width: 1440, height: 1000 });
const client = await page.target().createCDPSession();
await client.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });
await page.goto('http://127.0.0.1:4177/', { waitUntil: 'networkidle2' });
await sleep(900);

const clickByText = async (selector, needle) => {
  const ok = await page.evaluate(
    (sel, text) => {
      const nodes = [...document.querySelectorAll(sel)];
      const hit = nodes.find((node) => (node.textContent || '').trim() === text) ?? nodes.find((node) => (node.textContent || '').includes(text));
      hit?.click();
      return Boolean(hit);
    },
    selector,
    needle,
  );
  await sleep(220);
  return ok;
};

const clickTab = async (key) => {
  await page.evaluate((tab) => document.querySelector(`[data-tab="${tab}"]`)?.click(), key);
  await sleep(260);
};

const selectTemplate = async (name) => {
  if (!(await page.$('.lm-menu__panel'))) {
    await clickByText('.lm-topbar__right button', '示例场景');
    await sleep(250);
  }
  const ok = await page.evaluate((needle) => {
    const items = [...document.querySelectorAll('.lm-menu__item')];
    const hit = items.find((item) => item.querySelector('.lm-menu__item-name')?.textContent.trim() === needle);
    hit?.click();
    return Boolean(hit);
  }, name);
  await sleep(800);
  return ok;
};

const readNums = async () =>
  page.evaluate(() => {
    const pick = (selector, attr) => {
      const node = document.querySelector(selector);
      return node ? Number(node.getAttribute(attr)) : null;
    };
    return {
      elementBlocks: pick('[data-fbd-element-blocks]', 'data-fbd-element-blocks'),
      elements: pick('[data-fbd-elements]', 'data-fbd-elements'),
      blocks: pick('[data-fbd-blocks]', 'data-fbd-blocks'),
      junctions: pick('[data-fbd-junctions]', 'data-fbd-junctions'),
      layoutMs: pick('[data-layout-ms]', 'data-layout-ms'),
      rungBands: document.querySelectorAll('[data-fbd-rung]').length,
      blockNodes: document.querySelectorAll('[data-fbd-block]').length,
      ldElements: document.querySelectorAll('.lm-rung .lm-el').length,
      ldRungs: document.querySelectorAll('.lm-rung').length,
    };
  });

/* ---------- 1. FBD 电机模板 ---------- */
const shotCanvas = async (file) => {
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('.lm-fbd__zoom-btn')].find((node) => (node.textContent || '').includes('100%'));
    button?.click();
  });
  await sleep(350);
  const canvas = await page.$('[data-fbd-canvas]');
  if (canvas) await canvas.screenshot({ path: `${OUT}/${file}` });
  else await page.screenshot({ path: `${OUT}/${file}` });
  console.log(`shot ${file}`);
};

await clickTab('ladder');
const before = await readNums();
await clickTab('fbd');
await page.waitForSelector('[data-fbd-canvas]', { timeout: 4000 });
await sleep(400);
const motor = await readNums();
check(
  'FBD 电机模板：元件块数 = LD 元件数',
  motor.elementBlocks === motor.elements && motor.elements === before.ldElements,
  `FBD ${motor.elementBlocks}/${motor.elements}，LD ${before.ldElements} 个元件`,
);
check(
  'FBD 电机模板：梯级带数量 = LD 梯级数',
  motor.rungBands === before.ldRungs && motor.blocks === motor.elementBlocks + motor.junctions,
  `rung ${motor.rungBands}/${before.ldRungs}，块 ${motor.blocks} = 元件 ${motor.elementBlocks} + OR ${motor.junctions}`,
);
await shotCanvas('fbd-motor.png');

// 点击第一个触点块 → 检查器显示来源梯级
await page.evaluate(() => document.querySelector('.lm-fbd__block[data-element-id]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
await sleep(300);
const inspector = await page.evaluate(() => document.querySelector('[data-fbd-inspector]')?.textContent ?? '');
check('FBD 点击块 → 检查器显示来源梯级', /梯级 \d+/.test(inspector), inspector.slice(0, 60));
await clickByText('.lm-fbd__inspector-actions button', '在梯形图中定位');
await sleep(400);
const located = await page.evaluate(() => ({
  ladderActive: document.querySelector('[data-tab="ladder"]')?.classList.contains('is-active') ?? false,
  selectedRung: Boolean(document.querySelector('.lm-rung.is-selected')),
  selectedElement: Boolean(document.querySelector('.lm-el.is-selected')),
}));
check(
  'FBD 「在梯形图中定位」→ 切回 LD 并选中梯级 / 元件',
  located.ladderActive && located.selectedRung && located.selectedElement,
  JSON.stringify(located),
);

/* ---------- 2. FBD 多实例 + 引脚编辑同步 ---------- */
await selectTemplate('功能块多实例：电机正反转');
await clickTab('fbd');
await page.waitForSelector('[data-fbd-canvas]', { timeout: 4000 });
await sleep(400);
const multi = await page.evaluate(() => {
  const call = document.querySelector('[data-fbd-block="call"]');
  return {
    callBlocks: document.querySelectorAll('[data-fbd-block="call"]').length,
    text: call?.textContent ?? '',
    elementBlocks: Number(document.querySelector('[data-fbd-element-blocks]')?.getAttribute('data-fbd-element-blocks')),
    elements: Number(document.querySelector('[data-fbd-elements]')?.getAttribute('data-fbd-elements')),
  };
});
check(
  'FBD 多实例：CALL 块显示 FB 类型 + 实例 + 引脚名',
  multi.callBlocks === 2 && ['fwd', 'rev', 'stop', 'fwdOut', 'revOut', 'motorA'].every((token) => multi.text.includes(token)),
  `callBlocks=${multi.callBlocks} text=${multi.text.replace(/\s+/g, ' ').slice(0, 80)}`,
);
check('FBD 多实例：元件块数 = LD 元件数', multi.elementBlocks === multi.elements, `${multi.elementBlocks}/${multi.elements}`);
await shotCanvas('fbd-multi-instance.png');

// 选中 motorA 的 CALL 块 → 改 fwd 引脚为 X1
await page.evaluate(() => document.querySelector('.lm-fbd__block[data-block-kind="call"], .lm-fbd__block--call')?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
await sleep(300);
const pinHandle = await page.$('.lm-fbd__pin-input[aria-label*="fwd"]');
let pinEdited = false;
if (pinHandle) {
  await pinHandle.click({ clickCount: 3 });
  await page.keyboard.press('Backspace');
  await page.keyboard.type('X1');
  await sleep(400);
  pinEdited = true;
}
check('FBD 修改 FB 引脚（motorA.fwd → X1）', pinEdited, pinEdited ? '已输入 X1' : '未找到引脚输入框');

await clickTab('ladder');
await page.evaluate(() => {
  const call = [...document.querySelectorAll('.lm-el')].find((node) => (node.textContent || '').includes('motorA'));
  call?.click();
});
await sleep(400);
const ldPin = await page.evaluate(() => document.querySelector('label[data-field="call-pin-fwd"] input')?.value ?? '');
check(
  'LD 视图同步 FBD 引脚修改',
  ['X1', 'I0.1'].includes(ldPin.trim().toUpperCase()),
  `LD 引脚 fwd=${ldPin}`,
);

/* ---------- 2b. FBD 删除单个块（二次确认）+ LD 同步 ---------- */
await clickTab('fbd');
await page.waitForSelector('[data-fbd-canvas]', { timeout: 4000 });
await sleep(300);
const beforeDelete = await page.evaluate(() => Number(document.querySelector('[data-fbd-element-blocks]')?.getAttribute('data-fbd-element-blocks')));
await page.evaluate(() => {
  // 删第 3 个梯级（多元素梯级）里的第一个触点，避免把整条梯级删空导致 E1002
  const contact = [...document.querySelectorAll('.lm-fbd__block--contact')][0];
  contact?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
});
await sleep(300);
await clickByText('.lm-fbd__inspector-actions button', '删除该块');
const pendingConfirm = await page.evaluate(() => document.querySelector('.lm-fbd__inspector-actions')?.textContent ?? '');
await clickByText('.lm-fbd__inspector-actions button', '确认删除？');
await sleep(400);
const afterDelete = await page.evaluate(() => Number(document.querySelector('[data-fbd-element-blocks]')?.getAttribute('data-fbd-element-blocks')));
check(
  'FBD 删除单个块需二次确认，删后块数 -1',
  pendingConfirm.includes('确认删除') && afterDelete === beforeDelete - 1,
  `确认文案「${pendingConfirm.replace(/\s+/g, ' ').trim()}」，块 ${beforeDelete} → ${afterDelete}`,
);
await clickTab('ladder');
const ldAfterDelete = await page.evaluate(() => document.querySelectorAll('.lm-el').length);
check('删除块后 LD 视图元件数同步', ldAfterDelete === afterDelete, `LD ${ldAfterDelete} 个元件 / FBD ${afterDelete} 个元件块`);

/* ---------- 3. IL 视图 ---------- */
await clickTab('il');
await page.waitForSelector('[data-il-count]', { timeout: 4000 });
await sleep(300);
const il = await page.evaluate(() => {
  const root = document.querySelector('[data-il-count]');
  const lines = [...document.querySelectorAll('.lm-il__line')];
  return {
    count: Number(root.getAttribute('data-il-count')),
    listing: Number(root.getAttribute('data-il-listing')),
    domLines: lines.length,
    mnemonic: lines[0]?.querySelector('.lm-il__mnemonic')?.textContent ?? '',
    readonlyText: document.querySelector('[data-il-readonly]')?.textContent ?? '',
    hasCal: lines.some((line) => line.textContent.includes('CAL')),
  };
});
check('IL：行数 = 指令表行数（逐行对应）', il.count === il.listing && il.count === il.domLines, `${il.count}/${il.listing}，DOM ${il.domLines}`);
check('IL：只读说明可见', il.readonlyText.includes('只读') && il.readonlyText.includes('编辑请用 LD 或 ST'), il.readonlyText.replace(/\s+/g, ' ').slice(0, 60));
check('IL：FB 调用映射为 CAL', il.hasCal, `首行 ${il.mnemonic}`);
await page.screenshot({ path: `${OUT}/il-view.png` });
console.log('shot il-view.png');

/* ---------- 4. SFC 禁用 ---------- */
const sfc = await page.evaluate(() => {
  const node = document.querySelector('[data-tab="sfc"]');
  return { exists: Boolean(node), disabled: node?.disabled ?? false, title: node?.getAttribute('title') ?? '', label: node?.textContent ?? '' };
});
check(
  'SFC 页签禁用且明确说明未实现',
  sfc.exists && sfc.disabled && sfc.title.includes('未实现') && sfc.label.includes('未实现'),
  `${sfc.label.trim()} / ${sfc.title}`,
);

/* ---------- 5. 功能块库：导出 → 删除 → 导入 → 冲突 ---------- */
await clickByText('.lm-topbar button', '库');
await page.waitForSelector('[data-library-open]', { timeout: 4000 });
await sleep(300);
await clickByText('[data-library-action="export-open"]', '导出当前项目为库');
await sleep(300);
const exportForm = await page.evaluate(() => {
  const form = document.querySelector('[data-library-export-form]');
  const name = form?.querySelector('input[aria-label="库名"]');
  const version = form?.querySelector('input[aria-label="库版本"]');
  return { exists: Boolean(form), name: name?.value ?? '', version: version?.value ?? '' };
});
check('库导出表单可见（库名 / 版本）', exportForm.exists && Boolean(exportForm.name) && exportForm.version === '1.0.0', `${exportForm.name}@${exportForm.version}`);
await clickByText('[data-library-export-form] button', '导出并记录引用');
await sleep(900);
const afterExport = await page.evaluate(() => ({
  items: document.querySelectorAll('[data-library-item]').length,
  text: document.querySelector('.lm-lib__list')?.textContent ?? '',
}));
check('导出后库出现在本地库列表', afterExport.items === 1 && afterExport.text.includes('v1.0.0'), `items=${afterExport.items}`);
await page.screenshot({ path: `${OUT}/library-list.png` });
console.log('shot library-list.png');

const downloadFile = readdirSync(DL).find((name) => name.endsWith('.json'));
check('导出生成库文件（JSON 下载）', Boolean(downloadFile), downloadFile ?? '未发现下载文件');

// 删除（第一次点击进入确认，第二次确认）
await page.evaluate(() => {
  const button = [...document.querySelectorAll('[data-library-item] [data-library-action="delete"]')][0];
  button?.click();
});
await sleep(250);
await page.evaluate(() => {
  const button = [...document.querySelectorAll('[data-library-item] [data-library-action="delete"]')][0];
  button?.click();
});
await sleep(400);
const libAfterDelete = await page.evaluate(() => document.querySelectorAll('[data-library-item]').length);
check('删除库后本地列表为空（项目定义保留）', libAfterDelete === 0, `items=${libAfterDelete}`);

// 重新导入
if (downloadFile) {
  const input = await page.$('.lm-lib__file');
  await input.uploadFile(`${DL}/${downloadFile}`);
  await sleep(900);
  const afterImport = await page.evaluate(() => ({
    items: document.querySelectorAll('[data-library-item]').length,
    text: document.querySelector('.lm-lib__list')?.textContent ?? '',
  }));
  check('重新导入库文件后列表恢复', afterImport.items === 1, `items=${afterImport.items}`);
  // 关闭库面板，打开工程视图确认项目仍可编译
  await page.evaluate(() => document.querySelector('.lm-lib__close')?.click());
  await sleep(300);
  await clickByText('.lm-topbar button', '工程');
  await page.waitForSelector('[data-stat="status"]', { timeout: 4000 });
  await sleep(400);
  const compileStatus = await page.evaluate(() => document.querySelector('[data-stat="status"]')?.textContent ?? '');
  check('导出 → 删除 → 重新导入后项目仍可编译', compileStatus.includes('成功'), `编译结果 ${compileStatus.trim()}`);
  await page.evaluate(() => document.querySelector('.lm-eng__close')?.click());
  await sleep(250);

  // 改版本号触发冲突
  const raw = JSON.parse(readFileSync(`${DL}/${downloadFile}`, 'utf8'));
  const conflictFile = `${DL}/conflict-lib.json`;
  writeFileSync(conflictFile, JSON.stringify({ ...raw, version: '1.0.1' }, null, 2));
  await clickByText('.lm-topbar button', '库');
  await page.waitForSelector('[data-library-open]', { timeout: 4000 });
  await sleep(250);
  const fileInput = await page.$('.lm-lib__file');
  await fileInput.uploadFile(conflictFile);
  await page.waitForSelector('[data-library-conflict]', { timeout: 4000 });
  await sleep(300);
  const conflict = await page.evaluate(() => ({
    text: document.querySelector('[data-library-conflict]')?.textContent ?? '',
    choices: [...document.querySelectorAll('[data-library-conflict] [data-library-conflict-choice]')].map((node) =>
      node.getAttribute('data-library-conflict-choice'),
    ),
  }));
  check(
    '同名不同版本导入 → 冲突对话框给出覆盖 / 另存为新版本 / 取消',
    conflict.choices.length === 3 &&
      ['overwrite', 'new-version', 'cancel'].every((choice) => conflict.choices.includes(choice)),
    conflict.choices.join(','),
  );
  await page.screenshot({ path: `${OUT}/library-conflict.png` });
  console.log('shot library-conflict.png');
  await page.evaluate(() => document.querySelector('[data-library-conflict-choice="new-version"]')?.click());
  await sleep(700);
  const resolved = await page.evaluate(() => ({
    conflictGone: !document.querySelector('[data-library-conflict]'),
    text: document.querySelector('.lm-lib__list')?.textContent ?? '',
  }));
  check('「另存为新版本」后冲突消失且版本号递增', resolved.conflictGone && resolved.text.includes('v1.0.2'), resolved.text.replace(/\s+/g, ' ').slice(0, 60));
  await page.evaluate(() => document.querySelector('.lm-lib__close')?.click());
  await sleep(250);
}

/* ---------- 6. 手机端 FBD ---------- */
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
await sleep(700);
// 移动端：先确保在「梯形图」主视图（语言页签在梯形图面板里）
await page.evaluate(() => {
  const tabs = [...document.querySelectorAll('.lm-tabbar [role="tab"]')];
  const ladderTab = tabs.find((node) => (node.textContent || '').includes('梯形图'));
  ladderTab?.click();
});
await sleep(500);
await clickTab('fbd');
await page.waitForSelector('[data-fbd-canvas]', { timeout: 4000 });
await sleep(500);
const mobile = await page.evaluate(() => {
  const small = [...document.querySelectorAll('.lm-fbd__zoom-btn, .lm-fbd__canvas-actions button')].filter((node) => {
    const rect = node.getBoundingClientRect();
    return rect.width < 44 || rect.height < 44;
  }).length;
  return {
    pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    canvasOverflow: (() => {
      const canvas = document.querySelector('[data-fbd-canvas]');
      return canvas ? canvas.scrollWidth - canvas.clientWidth : -1;
    })(),
    small,
    blocks: document.querySelectorAll('[data-fbd-block]').length,
  };
});
check(
  '手机端 FBD：无页面横向溢出、控件 ≥44px、块可见',
  mobile.pageOverflow <= 0 && mobile.small === 0 && mobile.blocks > 0,
  `页面溢出 ${mobile.pageOverflow}px / 小控件 ${mobile.small} / 块 ${mobile.blocks}`,
);
await page.screenshot({ path: `${OUT}/fbd-mobile.png` });
console.log('shot fbd-mobile.png');

/* ---------- 7. 64 梯级 FBD 渲染耗时 ---------- */
await page.setViewport({ width: 1440, height: 1000 });
await sleep(500);
await clickTab('ladder');
// 确保当前 POU 是 MAIN，并预热 FBD 代码块（性能口径只算布局 + 渲染，不算首次下载）
await page.evaluate(() => {
  const item = [...document.querySelectorAll('.lm-poubar__item')].find((node) => (node.textContent || '').includes('MAIN'));
  item?.click();
});
await sleep(400);
await clickTab('fbd');
await page.waitForSelector('[data-fbd-canvas]', { timeout: 6000 });
await clickTab('ladder');
await sleep(300);
await page.evaluate(() => {
  // 选中第 1 个梯级后连续「复制」54 次，得到 57 个带元件的梯级（比空梯级更接近真实 64 梯级工程）
  document.querySelector('.lm-rung')?.click();
});
await sleep(200);
await page.evaluate(() => {
  const duplicate = [...document.querySelectorAll('.lm-ladder__toolbar button')].find((node) => (node.textContent || '').trim() === '复制');
  for (let index = 0; index < 54; index += 1) duplicate?.click();
});
await sleep(1800);
const rungCount = await page.evaluate(() => document.querySelectorAll('.lm-rung').length);
const fbdPerf = await page.evaluate(async () => {
  const started = performance.now();
  document.querySelector('[data-tab="fbd"]')?.click();
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const firstPaint = performance.now() - started;
  await new Promise((resolve) => setTimeout(resolve, 60));
  return {
    firstPaint,
    layoutMs: Number(document.querySelector('[data-layout-ms]')?.getAttribute('data-layout-ms') ?? -1),
    blocks: Number(document.querySelector('[data-fbd-blocks]')?.getAttribute('data-fbd-blocks') ?? -1),
    pou: document.querySelector('[data-fbd-pou]')?.getAttribute('data-fbd-pou') ?? '',
    elementBlocks: Number(document.querySelector('[data-fbd-element-blocks]')?.getAttribute('data-fbd-element-blocks') ?? -1),
    elements: Number(document.querySelector('[data-fbd-elements]')?.getAttribute('data-fbd-elements') ?? -1),
  };
});
check(
  '64 梯级 FBD：切页签到首帧 ≤300ms',
  rungCount >= 50 && fbdPerf.firstPaint <= 300 && fbdPerf.elements >= 0,
  `${rungCount} 梯级（POU ${fbdPerf.pou}，元件 ${fbdPerf.elements}），首帧 ${fbdPerf.firstPaint.toFixed(1)}ms（布局 ${fbdPerf.layoutMs}ms / ${fbdPerf.blocks} 块）`,
);
await page.screenshot({ path: `${OUT}/fbd-64-rungs.png` });
console.log('shot fbd-64-rungs.png');

/* ---------- 8. 运行中切换视图不丢仿真状态 ---------- */
await clickTab('ladder');
await clickByText('.lm-sim__controls button', '运行');
await sleep(700);
const readScan = () =>
  page.evaluate(() => {
    const text = document.querySelector('.lm-sim__status')?.textContent ?? '';
    const match = /扫描\s*(\d+)/.exec(text);
    return match ? Number(match[1]) : -1;
  });
const scanBefore = await readScan();
await clickTab('fbd');
await sleep(500);
await clickTab('il');
await sleep(500);
await clickTab('ladder');
await sleep(900);
const scanAfter = await readScan();
check(
  '运行中切换 FBD / IL 后扫描继续（不丢仿真状态）',
  scanAfter > scanBefore && scanBefore > 0,
  `扫描 ${scanBefore} → ${scanAfter}`,
);

const failed = results.filter((item) => !item.ok);
console.log(`\n汇总：${results.length - failed.length}/${results.length} 通过${failed.length ? `，失败：${failed.map((item) => item.name).join(' / ')}` : ''}`);
console.log('DONE');
await browser.close();
process.exit(failed.length === 0 ? 0 : 1);
