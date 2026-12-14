// Checks the online demo (frontend/site/, from npm run build:static) in a headless
// browser, served as a static host such as Vercel serves it: examples run from
// firmware built in advance, new projects are kept in the browser and their
// starter code runs. Changed code says that compiling needs the local version,
// or, when the site was built with an online compiler (COMPILE_URL), is
// compiled by it and runs.
//
//   npm run build:static && npm run check:static
//
// With a local online compiler (PowerShell):
//   $env:ALLOWED_ORIGINS='http://127.0.0.1:5180'; $env:PORT=5181; node backend/server/compile-service.mjs
//   $env:COMPILE_URL='http://127.0.0.1:5181'; npm run build:static
//   $env:STATIC_PORT=5180; npm run check:static

import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const site = fileURLToPath(new URL('../site', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.gif': 'image/gif', '.cur': 'image/x-icon', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
};
const requests = [];
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  requests.push(`${req.method} ${path}`);
  const file = normalize(join(site, path === '/' ? 'index.html' : path.slice(1)));
  const body = req.method === 'GET' && file.startsWith(site + sep) ? await readFile(file).catch(() => null) : null;
  if (!body) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('Not found');
  }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
  res.end(body);
});
await new Promise((resolve) => server.listen(Number(process.env.STATIC_PORT) || 0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) pageErrors.push(m.text()); });

const results = [];
function record(step, pass, detail = '') {
  results.push({ step, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${step}${detail ? ` — ${detail}` : ''}`);
}
async function check(step, fn) {
  try {
    record(step, true, await fn());
  } catch (err) {
    record(step, false, err.message.split('\n')[0]);
  }
}
const until = (fn, arg, timeout = 15000) => page.waitForFunction(fn, arg, { timeout, polling: 25 });
const status = () => page.textContent('#status');
const setEditorText = (text) => page.evaluate((t) => {
  const view = document.querySelector('#editor .cm-content').cmTile.root.view;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: t } });
}, text);
// Values a part's property takes over a while (e.g. an LED turning on and off).
const sample = (selector, prop, ms = 1500) => page.evaluate(([s, p, t]) => new Promise((resolve) => {
  const node = document.querySelector(s);
  const seen = new Set();
  const timer = setInterval(() => seen.add(!!node[p]), 20);
  setTimeout(() => { clearInterval(timer); resolve([...seen]); }, t);
}), [selector, prop, ms]);
const stop = async () => {
  if (await page.evaluate(() => document.getElementById('run').classList.contains('running'))) await page.click('#run');
};
const openExample = async (slug) => {
  await page.goto(`${base}/#${slug}`);
  await until((s) => location.hash === `#${s}` && document.getElementById('status').textContent.startsWith('Ready'), slug);
};
const newProject = async (name, editor) => {
  await page.selectOption('#project-select', '@new');
  await until(() => document.getElementById('dialog').open);
  await page.fill('#dialog input.field', name);
  await page.click(`#dialog .board-choice label:has-text("${editor}")`);
  await page.click('#dialog button.primary');
  await until(() => location.hash.startsWith('#my/') && document.getElementById('status').textContent.startsWith('Ready'), undefined, 20000);
  return page.evaluate(() => decodeURIComponent(location.hash.slice(1)));
};

await page.goto(base);
await check('The page loads as the online demo, with the example projects', async () => {
  await until(() => document.querySelectorAll('#project-select option').length > 1);
  const marked = await page.evaluate(() => !!document.querySelector('meta[name="rel-static"]'));
  const examples = await page.locator('#project-select optgroup[label="Examples"] option').count();
  if (!marked || examples < 10) throw new Error(`marked ${marked}, ${examples} examples`);
  if (requests.some((r) => r.includes('/api/'))) throw new Error('the page asked for /api/');
  return `${examples} examples, no /api/ requests`;
});

await check('An example runs from firmware built in advance (Blink: the LED blinks)', async () => {
  await openExample('blink');
  await page.click('#run');
  await until(() => document.getElementById('status').textContent.includes('built in advance'));
  const seen = await sample('#parts [data-part-id="led1"]', 'value');
  if (seen.length !== 2) throw new Error(`LED values: ${seen}`);
  await stop();
  return await status();
});

await check('An example with a microSD card runs (Calculator Breakout)', async () => {
  await openExample('calculator-breakout');
  await page.click('#run');
  await until(() => document.getElementById('status').textContent.includes('built in advance'), undefined, 30000);
  await page.waitForTimeout(1500);
  await stop();
  if (!requests.some((r) => r.endsWith('/data/projects/calculator-breakout/sdcard.json'))) throw new Error('SD card files not loaded');
  return 'running, SD card files loaded';
});

const hasCompiler = await page.evaluate(() => !!document.querySelector('meta[name="rel-compile-url"]'));

if (hasCompiler) {
  await check('Changed example code is compiled by the online compiler and runs (Blink at 100 ms)', async () => {
    await openExample('blink');
    const code = await page.evaluate(() => document.querySelector('#editor .cm-content').cmTile.root.view.state.doc.toString());
    if (!/DELAY_MS = \d+/.test(code)) throw new Error('Blink has no DELAY_MS constant');
    await setEditorText(code.replace(/DELAY_MS = \d+/, 'DELAY_MS = 100'));
    await page.click('#run');
    await until(() => document.getElementById('status').textContent.includes('compiled online'), undefined, 180000);
    // At 100 ms the LED changes about 10 times a second.
    const changes = await page.evaluate(() => new Promise((resolve) => {
      const led = document.querySelector('#parts [data-part-id="led1"]');
      let last = led.value;
      let n = 0;
      const timer = setInterval(() => { if (led.value !== last) { n++; last = led.value; } }, 5);
      setTimeout(() => { clearInterval(timer); resolve(n); }, 1000);
    }));
    await stop();
    if (changes < 6) throw new Error(`only ${changes} LED changes in a second`);
    return `${await status()}; ${changes} LED changes in 1 s`;
  });

  await check('A compile error from the online compiler shows in the panel', async () => {
    await setEditorText('void setup() { nope(); }\nvoid loop() {}\n');
    await page.click('#run');
    await until(() => document.getElementById('status').textContent.startsWith('Compilation failed'), undefined, 180000);
    const text = await page.textContent('#serial');
    if (!/'nope' was not declared/.test(text)) throw new Error(text);
    return text.split('\n').find((l) => l.includes('error')).trim();
  });
}

if (!hasCompiler) await check('Changed example code explains that compiling needs the local version', async () => {
  await openExample('blink');
  await setEditorText('void setup() { pinMode(13, OUTPUT); }\nvoid loop() { digitalWrite(13, HIGH); }\n');
  await page.click('#run');
  await until(() => document.getElementById('monitor-title')?.textContent.includes('no compiler') || document.getElementById('status').textContent.includes('local version'));
  const text = await page.textContent('#serial');
  if (!text.includes('npm start') || !text.includes('Reset all files')) throw new Error(text);
  return await status();
});

let blocksKey;
await check('New blocks project: kept in this browser, the starter blocks Launch and blink the L LED', async () => {
  await page.goto(base);
  await until(() => document.querySelectorAll('#project-select option').length > 1);
  blocksKey = await newProject('Online blocks', 'Blocks (drag and drop)');
  await page.click('.blocks-launch');
  await until(() => document.querySelector('.blocks-launch').classList.contains('running'), undefined, 20000);
  const seen = await sample('wokwi-arduino-uno', 'led13');
  if (seen.length !== 2) throw new Error(`L LED values: ${seen}`);
  await page.click('.blocks-launch');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('rel-simulator:my-projects')));
  const p = stored[blocksKey.replace(/^my\//, '')];
  if (p?.meta.editor !== 'blocks' || !p.files['blocks.json']) throw new Error('not in localStorage');
  return `${blocksKey}: ${await status()}`;
});

await check('New code project: the starter sketch runs and prints to the Serial Monitor', async () => {
  await newProject('Online code', 'Code (Arduino C++)');
  await page.click('#run');
  await until(() => document.getElementById('serial').textContent.includes('Hello from the REL Simulator!'));
  await stop();
  return await status();
});

await check('After a reload, your projects are still there (blocks project opens with its blocks)', async () => {
  await page.goto(`${base}/#${blocksKey}`);
  await page.reload();
  await until((k) => location.hash === `#${k}` && document.getElementById('status').textContent.startsWith('Ready'), blocksKey);
  const mine = await page.locator('#project-select optgroup[label="My projects"] option').allTextContents();
  const blocks = await page.locator('svg.blocklySvg .blocklyDraggable').count();
  if (!mine.includes('Online blocks') || !mine.includes('Online code') || blocks < 3) throw new Error(`${mine} / ${blocks} blocks`);
  return `My projects: ${mine.join(', ')}; ${blocks} blocks`;
});

await check('Library Manager lists the libraries and says adding needs the local version', async () => {
  await page.click('#file-tabs .tab[data-file="@libraries"]');
  await until(() => document.querySelectorAll('#libraries .lib-list li .lib-name').length > 5);
  const text = await page.textContent('#libraries');
  if (!text.includes('needs the local version') || (await page.locator('#libraries input[type=search]').count()) !== 1) throw new Error('no demo note, or a search box');
  return `${await page.locator('#libraries .lib-list li .lib-name').count()} libraries`;
});

await check('Delete both projects', async () => {
  for (const name of ['Online blocks', 'Online code']) {
    const value = await page.locator(`#project-select optgroup[label="My projects"] option:text-is("${name}")`).getAttribute('value');
    await page.selectOption('#project-select', value);
    await until((v) => location.hash === `#${v}` && document.getElementById('status').textContent.startsWith('Ready'), value);
    await page.click('#file-menu-button');
    await page.click('#file-menu [data-action="delete-project"]');
    await page.click('#dialog button.primary');
    await until(() => document.getElementById('status').textContent.startsWith('Deleted'));
  }
  const left = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('rel-simulator:my-projects') || '{}')));
  if (left.length) throw new Error(`left: ${left}`);
  return 'none left in localStorage';
});

await check('⋮ → Features & updates opens the features page in a new tab: by date (newest first) and by area', async () => {
  await page.click('#more');
  const [tab] = await Promise.all([page.context().waitForEvent('page'), page.click('#more-menu [data-action="features"]')]);
  tab.on('pageerror', (e) => pageErrors.push(`features page: ${e.message}`));
  tab.on('console', (m) => { if (m.type() === 'error') pageErrors.push(`features page: ${m.text()}`); });
  await tab.waitForSelector('#features .group.day .item');
  const read = () => tab.evaluate(() => ({
    path: location.pathname, hash: location.hash,
    groups: [...document.querySelectorAll('#features .group .when strong')].map((s) => s.textContent),
    items: [...document.querySelectorAll('#features .item')].map((i) => i.dataset.date),
    titles: [...document.querySelectorAll('#features .item h3')].map((h) => h.firstChild.textContent),
  }));
  const byDate = await read();
  if (!byDate.path.endsWith('/features.html')) throw new Error(`opened ${byDate.path}`);
  if (byDate.items.join() !== [...byDate.items].sort().reverse().join()) throw new Error('not newest first');
  if (!byDate.titles.includes('Wiring check') || !byDate.titles.includes('Pause and Reset')) throw new Error(`titles: ${byDate.titles}`);
  if (byDate.groups[0] !== '14 Dec 2026' || byDate.groups.at(-1) !== '7 Dec 2026') throw new Error(`days: ${byDate.groups}`);
  await tab.click('.views button[data-view="area"]');
  const byArea = await read();
  if (byArea.hash !== '#by-area' || byArea.items.length !== byDate.items.length || byArea.groups[0] !== 'Simulation') throw new Error(JSON.stringify(byArea.groups));
  const back = await tab.getAttribute('.back', 'href');
  await tab.close();
  if (back !== './') throw new Error(`back link ${back}`);
  return `${byDate.items.length} features on ${byDate.groups.length} days; ${byArea.groups.length} areas`;
});

record('no errors in the browser console', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
await browser.close();
server.close();
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
