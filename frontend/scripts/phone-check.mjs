// Checks the phone layout of the online demo (site/, from npm run build:static)
// in a headless browser that emulates phones with touch screens: one pane at a
// time with Code | Run | Circuit at the bottom, pinch to zoom, wiring by taps,
// parts dragged with a finger, blocks projects, and no page overflow at phone,
// tablet and desktop sizes. Touches are real touch events (two fingers for the pinch).
//
//   npm run build:static && npm run check:phone

import { chromium, devices } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const site = fileURLToPath(new URL('../site', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.gif': 'image/gif', '.cur': 'image/x-icon', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
};
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = normalize(join(site, path === '/' ? 'index.html' : path.slice(1)));
  const body = req.method === 'GET' && file.startsWith(site + sep) ? await readFile(file).catch(() => null) : null;
  if (!body) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('Not found');
  }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
  res.end(body);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge', headless: true });

const results = [];
const pageErrors = [];
async function check(step, fn) {
  try {
    const detail = await fn();
    results.push(true);
    console.log(`PASS  ${step}${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    results.push(false);
    console.log(`FAIL  ${step} — ${err.message.split('\n')[0]}`);
  }
}

async function phonePage(device) {
  const context = await browser.newContext({ ...devices[device] });
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) pageErrors.push(m.text()); });
  const cdp = await context.newCDPSession(page);
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const until = (fn, arg, timeout = 20000) => page.waitForFunction(fn, arg, { timeout, polling: 25 });
  return {
    context, page, touch, until,
    tap: async (x, y) => { await touch('touchStart', [[x, y]]); await touch('touchEnd', []); },
    // The finger rests a moment before lifting, as when placing a part. Lifted at full speed it
    // would start a fling, and the browser swallows the next tap to stop it (on any button).
    drag: async (x, y, dx, dy) => {
      await touch('touchStart', [[x, y]]);
      for (let i = 1; i <= 6; i++) await touch('touchMove', [[x + (dx * i) / 6, y + (dy * i) / 6]]);
      await page.waitForTimeout(150);
      await touch('touchEnd', []);
    },
    status: () => page.textContent('#phone-status'),
    scale: () => page.evaluate(() => new DOMMatrix(getComputedStyle(document.getElementById('world')).transform).a),
    pinCentre: (endpoint) => page.evaluate((ep) => {
      const r = document.querySelector(`circle[data-endpoint="${ep}"]`).getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    }, endpoint),
    open: async (slug) => {
      await page.goto(`${base}/#${slug}`);
      await until((s) => location.hash === `#${s}` && document.getElementById('status').textContent.startsWith('Ready'), slug);
    },
  };
}

// ---- an example on a phone: Circuit and Code views, Run, pinch, pan
{
  const p = await phonePage('iPhone 13');
  const { page } = p;
  await p.open('simon-with-score');

  await check('Phone: the circuit fills the screen, no sideways scrolling, Code | Run | Circuit at the bottom', async () => {
    const m = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight, w: innerWidth, h: innerHeight,
      canvas: document.getElementById('canvas').clientWidth, code: document.getElementById('left').offsetWidth,
      bar: document.getElementById('phone-bar').getBoundingClientRect().bottom,
    }));
    if (m.scrollW > m.w || m.scrollH > m.h) throw new Error(`page overflows: ${JSON.stringify(m)}`);
    if (m.canvas !== m.w || m.code !== 0 || Math.round(m.bar) !== m.h) throw new Error(JSON.stringify(m));
    return `${m.w}x${m.h}, canvas ${m.canvas}px wide`;
  });

  await check('Code tab shows the editor full width; Run from there switches to the circuit and runs', async () => {
    await page.tap('.phone-tab[data-pane="code"]');
    const editor = await page.evaluate(() => [document.getElementById('editor').offsetWidth, document.getElementById('right').offsetWidth]);
    if (editor[0] !== 390 || editor[1] !== 0) throw new Error(`editor ${editor}`);
    await page.tap('#phone-run');
    await p.until(() => document.getElementById('phone-run').classList.contains('running'));
    const pane = await page.evaluate(() => document.body.dataset.pane);
    if (pane !== 'circuit') throw new Error(`pane ${pane}`);
    const label = await page.textContent('#phone-run');
    await page.tap('#phone-run');
    await p.until(() => !document.getElementById('phone-run').classList.contains('running'));
    return `${label.trim()} → ${await p.status()}`;
  });

  await check('While running, Pause and Reset sit in the circuit toolbar; taps pause, resume and reset', async () => {
    await page.tap('#phone-run');
    await p.until(() => document.getElementById('phone-run').classList.contains('running'));
    const rects = await page.evaluate(() => Object.fromEntries(['pause', 'reset', 'add', 'more', 'sim-info']
      .map((id) => [id, document.getElementById(id).getBoundingClientRect().toJSON()])));
    const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    if (rects.pause.width === 0 || rects.reset.width === 0) throw new Error('Pause / Reset not shown');
    if (overlaps(rects.more, rects['sim-info'])) throw new Error(`⋮ overlaps the time: ${JSON.stringify(rects)}`);
    await page.tap('#pause');
    await p.until(() => document.getElementById('sim-speed').textContent === 'Paused');
    const paused = await p.status();
    await page.tap('#pause');
    await p.until(() => document.getElementById('sim-speed').textContent !== 'Paused');
    await page.tap('#reset');
    await p.until(() => document.getElementById('phone-status').textContent.startsWith('Reset'));
    const reset = await p.status();
    await page.tap('#phone-run');
    await p.until(() => !document.getElementById('phone-run').classList.contains('running'));
    const hidden = await page.evaluate(() => document.getElementById('pause').hidden && document.getElementById('reset').hidden);
    if (!hidden) throw new Error('Pause / Reset still shown after Stop');
    return `"${paused}" → resumed → "${reset}" → stopped`;
  });

  await check('One finger on empty space pans; two fingers pinch to zoom around them', async () => {
    const box = await page.locator('#canvas').boundingBox();
    const transform = () => page.evaluate(() => getComputedStyle(document.getElementById('world')).transform);
    const start = await transform();
    await p.drag(box.x + 30, box.y + box.height - 40, 50, -30);   // below the circuit (fitted to the view)
    if (await transform() === start) throw new Error('one finger did not pan');
    const cx = box.x + box.width / 2;
    const cy = box.y + 90;
    const before = await p.scale();
    await p.touch('touchStart', [[cx - 30, cy]]);
    await p.touch('touchStart', [[cx - 30, cy], [cx + 30, cy]]);
    for (let i = 1; i <= 8; i++) await p.touch('touchMove', [[cx - 30 - i * 12, cy], [cx + 30 + i * 12, cy]]);
    await p.touch('touchEnd', []);
    const after = await p.scale();
    if (!(after > before * 2.5)) throw new Error(`scale ${before} → ${after}`);
    return `scale ${before.toFixed(2)} → ${after.toFixed(2)}`;
  });

  await check('Description tab fits the phone', async () => {
    await page.tap('.right .tab[data-view="description"]');
    const m = await page.evaluate(() => ({ w: document.getElementById('description').scrollWidth, c: document.getElementById('description').clientWidth }));
    await page.tap('.right .tab[data-view="simulation"]');
    if (m.w > m.c) throw new Error(JSON.stringify(m));
  });
  await p.context.close();
}

// ---- your own project on a phone: wiring with taps, dragging, properties sheet, blocks
{
  const p = await phonePage('Pixel 7');
  const { page } = p;
  await p.open('blink');
  await page.selectOption('#project-select', '@new');
  await page.waitForSelector('#dialog[open]');
  await page.tap('.board-choice input[value="code"]');
  await page.tap('#dialog button.primary');
  await p.until(() => document.body.dataset.pane === 'code' && location.hash.startsWith('#my/'));
  await page.tap('.phone-tab[data-pane="circuit"]');

  await check('＋ opens the parts list without the keyboard; an added part gets a properties sheet at the bottom', async () => {
    await page.tap('#add');
    const focused = await page.evaluate(() => document.activeElement?.id);
    if (focused === 'parts-search') throw new Error('the search field took focus');
    await page.fill('#parts-search', 'LED');
    await page.tap('#parts-list button[data-index]');
    await p.until(() => !document.getElementById('props').hidden);
    const sheet = await page.locator('#props').boundingBox();
    const w = await page.evaluate(() => innerWidth);
    if (sheet.width < w - 20) throw new Error(`sheet ${sheet.width}px of ${w}`);
    return p.status();
  });

  const anode = await page.evaluate(() => [...document.querySelectorAll('circle[data-endpoint]')].find((c) => c.dataset.endpoint.startsWith('led1:A')).dataset.endpoint);
  await check('A tap a few pixels beside a pin starts a wire; panning keeps it; a tap on pin 13 connects it', async () => {
    const [x, y] = await p.pinCentre(anode);
    await p.tap(x + 3, y + 2);
    if (!(await p.status()).startsWith(`Wiring from ${anode}`)) throw new Error(await p.status());
    const box = await page.locator('#canvas').boundingBox();
    await p.drag(box.x + 40, box.y + 120, 20, 12);
    if (!(await p.status()).startsWith('Wiring from')) throw new Error(`panning cancelled it: ${await p.status()}`);
    const [bx, by] = await p.pinCentre('uno:13');
    await p.tap(bx, by + 2);
    const s = await p.status();
    if (!s.startsWith(`Connected ${anode} → uno:13`)) throw new Error(s);
    return s;
  });

  await check('A tap on empty space cancels a wire', async () => {
    const [x, y] = await p.pinCentre(anode);
    await p.tap(x, y);
    const box = await page.locator('#canvas').boundingBox();
    await p.tap(box.x + box.width - 30, box.y + 90);
    const s = await p.status();
    if (s !== 'Wiring cancelled') throw new Error(s);
  });

  await check('A part is dragged with a finger', async () => {
    const part = '#parts > *[data-part-id="led1"]';
    const el = await page.locator(part).boundingBox();
    const left = await page.evaluate((s) => document.querySelector(s).style.left, part);
    await p.drag(el.x + el.width / 2, el.y + 4, -48, 30);
    const after = await page.evaluate((s) => document.querySelector(s).style.left, part);
    if (after === left) throw new Error(`still at ${left}`);
    return `left ${left} → ${after}`;
  });
  await check('Undo and redo with taps: the drag, then the wire; redo puts the wire back', async () => {
    const left = () => page.evaluate(() => document.querySelector('#parts > *[data-part-id="led1"]').style.left);
    const expect = async (want) => {
      await p.until((w) => document.getElementById('status').textContent === w, want, 5000).catch(() => {});
      const s = await p.status();
      if (s !== want) throw new Error(`status "${s}", wanted "${want}"`);
    };
    const dragged = await left();
    await page.tap('#undo');
    await expect('Undone: moved led1');
    if ((await left()) === dragged) throw new Error('the LED did not move back');
    await page.tap('#undo');
    await expect(`Undone: added the wire ${anode} → uno:13`);
    await page.tap('#redo');
    await expect(`Redone: added the wire ${anode} → uno:13`);
    return p.status();
  });
  await p.context.close();
}

{
  const p = await phonePage('iPhone 13');
  const { page } = p;
  await p.open('blink');
  await page.selectOption('#project-select', '@new');
  await page.waitForSelector('#dialog[open]');
  await page.tap('#dialog button.primary');
  await p.until(() => document.querySelector('.blocklyToolbox') && document.body.dataset.pane === 'code');

  await check('Blocks on a phone: compact categories, Code Panel closed, the tab says Blocks', async () => {
    const m = await page.evaluate(() => ({
      toolbox: document.querySelector('.blocklyToolbox').offsetWidth, panelHidden: document.querySelector('.code-panel').hidden,
      tab: document.querySelector('.phone-tab[data-pane="code"]').textContent.trim(),
    }));
    if (m.toolbox > 80 || !m.panelHidden || m.tab !== 'Blocks') throw new Error(JSON.stringify(m));
    await page.tap('.code-toggle');
    if (await page.evaluate(() => document.querySelector('.code-panel').hidden)) throw new Error('the Code Panel did not open');
    await page.tap('.code-toggle');
    return `categories ${m.toolbox}px wide`;
  });

  await check('Run starts the blocks on the circuit: the L LED blinks', async () => {
    await page.tap('#phone-run');
    await p.until(() => document.getElementById('phone-run').classList.contains('running'));
    const states = await page.evaluate(() => new Promise((resolve) => {
      const board = document.querySelector('#parts > [data-part-id="uno"]');
      const seen = new Set();
      const timer = setInterval(() => seen.add(!!board.led13), 20);
      setTimeout(() => { clearInterval(timer); resolve([...seen]); }, 1600);
    }));
    await page.tap('#phone-run');
    if (states.length !== 2) throw new Error(`L LED states ${states}`);
    return p.status();
  });
  await p.context.close();
}

// ---- sizes: the phone layout up to 760px wide, two panes above; never a sideways-scrolling page
for (const [name, viewport, phone] of [
  ['small phone', { width: 320, height: 568 }, true], ['tablet (iPad mini) portrait', { width: 744, height: 1133 }, true],
  ['phone landscape', { width: 844, height: 390 }, false], ['small tablet', { width: 800, height: 1000 }, false], ['laptop', { width: 1366, height: 768 }, false],
]) {
  const context = await browser.newContext({ viewport, hasTouch: name !== 'laptop', deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(`${base}/#simon-with-score`);
  await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Ready'), null, { timeout: 20000 });
  await check(`${name} ${viewport.width}x${viewport.height}: ${phone ? 'phone layout' : 'code and circuit side by side'}, nothing cut off`, async () => {
    const m = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight, w: innerWidth, h: innerHeight,
      bar: getComputedStyle(document.getElementById('phone-bar')).display !== 'none', select: document.getElementById('project-select').getBoundingClientRect().right,
    }));
    if (m.scrollW > m.w || m.scrollH > m.h) throw new Error(`page overflows: ${JSON.stringify(m)}`);
    if (m.bar !== phone) throw new Error(`phone bar ${m.bar}`);
    if (m.select > m.w) throw new Error(`project drop-down cut off at ${m.select}px`);
  });
  await check(`${name}: undo and redo sit at the top right of the circuit, clear of ＋ and ⋮`, async () => {
    const r = await page.evaluate(() => ['history', 'add', 'more', 'canvas'].map((id) => document.getElementById(id).getBoundingClientRect().toJSON()));
    const [h, add, more, canvas] = r;
    for (const b of [add, more]) if (b.left < h.right && h.left < b.right && b.top < h.bottom && h.top < b.bottom) throw new Error(JSON.stringify(r));
    if (h.right > canvas.right || h.top < canvas.top || h.width < 80) throw new Error(`undo/redo at ${JSON.stringify(h)} in ${JSON.stringify(canvas)}`);
    return `${Math.round(h.width)}px wide, ${Math.round(h.left - more.right)}px right of ⋮`;
  });
  if (viewport.width <= 380) {
    await check(`${name}: while running, the circuit buttons and the time don't overlap`, async () => {
      await page.tap('#phone-run');
      await page.waitForFunction(() => !document.getElementById('sim-info').hidden, null, { timeout: 20000 });
      const r = await page.evaluate(() => ['more', 'sim-info'].map((id) => document.getElementById(id).getBoundingClientRect().toJSON()));
      await page.tap('#phone-run');
      if (r[0].left < r[1].right && r[1].left < r[0].right && r[0].top < r[1].bottom && r[1].top < r[0].bottom) throw new Error(JSON.stringify(r));
      return `⋮ ends at ${Math.round(r[0].right)}px; the time is below, from ${Math.round(r[1].top)}px`;
    });
  }
  await context.close();
}

// ---- the features page (⋮ → Features & updates) on a small phone: one column, no sideways scrolling
{
  const context = await browser.newContext({ viewport: { width: 320, height: 568 }, hasTouch: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(`features page: ${e.message}`));
  await page.goto(`${base}/features.html`);
  await check('small phone 320x568: the features page fits the width, by date and by area', async () => {
    const fits = () => page.evaluate(() => ({ w: innerWidth, scrollW: document.documentElement.scrollWidth, items: document.querySelectorAll('#features .item').length, cols: getComputedStyle(document.querySelector('#features .group')).gridTemplateColumns }));
    const byDate = await fits();
    await page.tap('.views button[data-view="area"]');
    const byArea = await fits();
    for (const m of [byDate, byArea]) {
      if (m.scrollW > m.w) throw new Error(`page overflows: ${JSON.stringify(m)}`);
      if (!m.items || m.cols.split(' ').length !== 1) throw new Error(`layout: ${JSON.stringify(m)}`);
    }
    return `${byDate.items} features in one column`;
  });
  await context.close();
}

await check('no errors in the browser console', async () => {
  if (pageErrors.length) throw new Error(pageErrors.join(' | '));
});

await browser.close();
server.close();
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
