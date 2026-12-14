// Drives the open-world sandbox in a headless browser, as a person would:
// creates a new project, adds parts from the palette, wires them on the
// canvas, writes a sketch, runs it, turns a potentiometer, changes a sensor
// while running, edits part properties, checks the project was saved, copies
// an example and deletes the test projects again.
//
// Start the server first. To keep test projects out of your own backend/my-projects/ (PowerShell):
//   $env:REL_MY_PROJECTS = "$env:TEMP\rel-sandbox-check"; $env:PORT = 5176; node backend/server/server.mjs
//   $env:BASE_URL = 'http://127.0.0.1:5176'; npm run check:sandbox
// Screenshots go to SHOTS_DIR (default: docs/screenshots).

import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const base = process.env.BASE_URL ?? 'http://127.0.0.1:5175';
const shots = process.env.SHOTS_DIR ?? join(root, 'docs', 'screenshots');
await mkdir(shots, { recursive: true });

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') pageErrors.push(m.text()); });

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
const wait = (ms) => page.waitForTimeout(ms);
const until = (fn, arg, timeout = 10000) => page.waitForFunction(fn, arg, { timeout, polling: 25 });
const status = () => page.textContent('#status');
const serial = () => page.textContent('#serial');
const project = (slug) => page.evaluate((s) => fetch(`/api/my-projects/${s}`).then((r) => r.json()), slug);
const slug = () => page.evaluate(() => decodeURIComponent(location.hash.slice(1)).replace(/^my\//, ''));
// The problems listed under the circuit, as "level: text".
const problems = () => page.evaluate(() => [...document.querySelectorAll('#warnings li')].map((l) => `${l.className}: ${l.textContent}`));
const pinMark = (endpoint) => page.evaluate((ep) => document.querySelector(`#pins circle[data-endpoint="${ep}"]`)?.getAttribute('class') ?? '', endpoint);

// Replace the open file's text through CodeMirror's own view.
const setEditorText = (text) => page.evaluate((t) => {
  const view = document.querySelector('#editor .cm-content').cmTile.root.view;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: t } });
}, text);

async function addFromPalette(search, label) {
  await page.click('#add');
  await page.fill('#parts-search', search);
  await page.click(`#add-menu button:text-is("${label}")`);
}

async function wire(from, to) {
  await page.locator(`#pins circle[data-endpoint="${from}"]`).click();
  await page.locator(`#pins circle[data-endpoint="${to}"]`).click();
}

async function dragPart(id, dx, dy) {
  const box = await page.locator(`#parts [data-part-id="${id}"]`).boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + Math.min(12, box.height / 2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}

const SKETCH = `// Sandbox check: a potentiometer dims an LED; light and temperature on serial
const float GAMMA = 0.7, RL10 = 50;

void setup() {
  Serial.begin(115200);
  pinMode(9, OUTPUT);
}

void loop() {
  int pot = analogRead(A0);
  analogWrite(9, pot / 4);
  float v = analogRead(A1) / 1024. * 5;
  float lux = pow(RL10 * 1e3 * pow(10, GAMMA) / (2000 * v / (1 - v / 5)), 1 / GAMMA);
  Serial.print("pot=");
  Serial.print(pot);
  Serial.print(" lux=");
  Serial.println(lux, 0);
  delay(100);
}
`;

await page.goto(`${base}/`);
await until(() => document.getElementById('status').textContent.startsWith('Ready'));

let made;
await check('New project: dialog with name and board, opens an empty Uno project', async () => {
  await page.selectOption('#project-select', '@new');
  await until(() => document.getElementById('dialog').open);
  await page.fill('#dialog input.field', 'Sandbox check');
  await page.click('#dialog .board-choice label:has-text("Code (Arduino C++)")');
  await page.click('#dialog .board-choice label:has-text("Arduino Uno")');
  await page.click('#dialog button.primary');
  await until(() => location.hash.startsWith('#my/') && document.getElementById('status').textContent.startsWith('Ready'));
  made = await slug();
  const parts = await page.evaluate(() => [...document.querySelectorAll('#parts > *')].map((e) => e.tagName.toLowerCase()));
  if (parts.join() !== 'wokwi-arduino-uno') throw new Error(`parts: ${parts}`);
  const tabs = await page.evaluate(() => [...document.querySelectorAll('#file-tabs .tab')].map((t) => t.dataset.file));
  if (tabs.join() !== 'sketch.ino,diagram.json,@libraries') throw new Error(`tabs: ${tabs}`);
  return `#my/${made}, tabs ${tabs.join(', ')}`;
});

await check('Palette: search filters parts; click adds; parts are wired by clicking pins', async () => {
  await page.click('#add');
  const all = await page.locator('#parts-list button').count();
  const categories = await page.locator('#parts-list .menu-label').count();
  await page.fill('#parts-search', 'sensor');
  const filtered = await page.locator('#parts-list button').count();
  await page.keyboard.press('Escape');
  if (!(all > 35 && filtered > 0 && filtered < all)) throw new Error(`all ${all}, filtered ${filtered}`);
  await addFromPalette('pot', 'Potentiometer');
  await addFromPalette('led', 'LED');
  await addFromPalette('light', 'Light sensor (LDR)');
  await until(() => ['pot1', 'led1', 'ldr1'].every((id) => document.querySelector(`#parts [data-part-id="${id}"]`)));
  await dragPart('pot1', -260, 210);
  await dragPart('led1', 140, -190);
  await dragPart('ldr1', 260, 140);
  await wire('pot1:VCC', 'uno:5V');
  await wire('pot1:GND', 'uno:GND.2');
  // Checked while wiring: the pot still needs SIG, and that pin is marked.
  const missing = await problems();
  if (!missing.includes("warning: pot1: SIG isn't connected.")) throw new Error(`while wiring: ${missing.join(' | ')}`);
  if (await pinMark('pot1:SIG') !== 'issue-warning') throw new Error(`pot1:SIG marked "${await pinMark('pot1:SIG')}"`);
  await wire('pot1:SIG', 'uno:A0');
  await wire('led1:A', 'uno:9');
  await wire('led1:C', 'uno:GND.1');
  await wire('ldr1:VCC', 'uno:5V');
  await wire('ldr1:GND', 'uno:GND.3');
  await wire('ldr1:AO', 'uno:A1');
  // Only the tip that the LED has no resistor (fine in the simulator).
  const left = await problems();
  if (left.length !== 1 || !left[0].startsWith('tip: led1 has no resistor')) throw new Error(`problems: ${left.join(' | ')}`);
  if (await pinMark('pot1:SIG')) throw new Error('pot1:SIG still marked');
  return `${all} parts in ${categories} categories, "sensor" → ${filtered}; 3 parts placed, 8 wires; "SIG isn't connected" shown while wiring`;
});

await check('Wiring check: a short circuit is shown in red on its pins and Run refuses; deleting the wire clears it', async () => {
  await wire('uno:5V', 'uno:GND.1');
  await until(() => document.querySelector('#warnings li.error'));
  const shown = await problems();
  if (!shown[0]?.startsWith('error: Short circuit: 5V is wired straight to GND')) throw new Error(`problems: ${shown.join(' | ')}`);
  const marks = [await pinMark('uno:5V'), await pinMark('uno:GND.1')];
  if (marks.some((m) => m !== 'issue-error')) throw new Error(`pin marks: ${marks}`);
  const hover = await page.textContent('#pins circle[data-endpoint="uno:5V"] title');
  if (!hover.includes('Short circuit')) throw new Error(`pin title: ${hover}`);
  // For the screenshot: undo the canvas scroll Playwright makes to reach pins at the edge, and pan
  // up (dragging empty space, as a person would) so the marked power pins show above the list.
  await page.evaluate(() => { const c = document.getElementById('canvas'); c.scrollLeft = 0; c.scrollTop = 0; });
  const panBy = async (dy) => {
    await page.mouse.move(1150, 250);
    await page.mouse.down();
    await page.mouse.move(1150, 250 + dy / 2, { steps: 4 });
    await page.mouse.move(1150, 250 + dy, { steps: 4 });
    await page.mouse.up();
  };
  await panBy(-90);
  await page.screenshot({ path: join(shots, 'wiring-check.png') });
  await panBy(90);
  await page.click('#run');
  await until(() => document.getElementById('status').textContent.startsWith("Can't run until the wiring is fixed: Short circuit"));
  await wait(300);
  const started = await page.evaluate(() => document.getElementById('run').classList.contains('running') || !document.getElementById('overlay')?.hidden);
  if (started) throw new Error('Run started anyway');
  await page.evaluate(() => [...document.querySelectorAll('#wires path.hit')].at(-1).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
  await until(() => document.querySelector('#props .props-title')?.textContent === 'Wire');
  await page.keyboard.press('Delete');
  await until(() => !document.querySelector('#warnings li.error'));
  const after = await problems();
  if (after.length !== 1 || !after[0].startsWith('tip: ')) throw new Error(`after deleting: ${after.join(' | ')}`);
  if (await pinMark('uno:5V')) throw new Error('uno:5V still marked');
  const fixed = await status();
  if (fixed.startsWith("Can't run")) throw new Error(`status still says: ${fixed}`);
  return `"${shown[0].slice(7, 50)}…" on 5V and GND.1; Run refused; deleted → only the LED tip left, status "${fixed}"`;
});

await check('Properties: select the LED, change its colour; select a wire, change its colour', async () => {
  const box = await page.locator('#parts [data-part-id="led1"]').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + 10);
  await until(() => !document.getElementById('props').hidden);
  await page.selectOption('#props select', 'green');
  await until(() => document.querySelector('#parts [data-part-id="led1"]')?.getAttribute('color') === 'green');
  await page.evaluate(() => document.querySelector('#wires path.hit').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
  await until(() => document.querySelector('#props .props-title')?.textContent === 'Wire');
  await page.click('#props .swatch[title="red"]');
  await until(() => document.querySelector('#wires path[stroke="red"]'));
  await page.keyboard.press('Escape');
  return 'LED → green, first wire → red';
});

await check('Code is saved to my-projects automatically', async () => {
  await page.click('#file-tabs .tab[data-file="sketch.ino"]');
  await setEditorText(SKETCH);
  await until(() => !document.querySelector('#file-tabs .dot'));
  const saved = await project(made);
  const diagram = JSON.parse(saved.diagram);
  if (saved.files['sketch.ino'] !== SKETCH) throw new Error('sketch not saved');
  if (diagram.parts.find((p) => p.id === 'led1')?.attrs.color !== 'green') throw new Error('LED colour not saved');
  if (diagram.connections.length !== 8) throw new Error(`${diagram.connections.length} connections saved`);
  return `sketch + ${diagram.parts.length} parts + ${diagram.connections.length} wires on disk`;
});

await check('Run: compiles the sketch; the pot reads 0 and the LED is off', async () => {
  await page.click('#run');
  await until(() => document.getElementById('run').classList.contains('running'), undefined, 60000);
  await until(() => /pot=0 lux=\d+/.test(document.getElementById('serial').textContent));
  const led = await page.evaluate(() => document.querySelector('#parts [data-part-id="led1"]').value);
  if (led) throw new Error('LED should be off at pot=0');
  const lux = Number(/lux=(\d+)/.exec(await serial())[1]);
  if (Math.abs(lux - 500) > 25) throw new Error(`lux ${lux}`);
  return `serial: ${(await serial()).trim().split('\n').at(-1)}`;
});

await check('Turning the potentiometer changes analogRead() and the LED brightness', async () => {
  await page.evaluate(() => {
    const pot = document.querySelector('#parts [data-part-id="pot1"]');
    pot.value = 767;
    pot.dispatchEvent(new InputEvent('input'));
  });
  await until(() => /pot=767/.test(document.getElementById('serial').textContent));
  // The LED shows the PWM duty over the last 40 ms: wait for the window to fill.
  await until(() => document.querySelector('#parts [data-part-id="led1"]').brightness > 0.6);
  const brightness = await page.evaluate(() => document.querySelector('#parts [data-part-id="led1"]').brightness);
  if (!(brightness > 0.6 && brightness < 0.95)) throw new Error(`brightness ${brightness}`);
  return `pot=767 → LED brightness ${brightness}`;
});

await check('Clicking the light sensor while running opens its slider; moving it changes the reading', async () => {
  const box = await page.locator('#parts [data-part-id="ldr1"]').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await until(() => !document.getElementById('controls').hidden);
  await page.evaluate(() => {
    const slider = document.querySelector('#controls input[type="range"]');
    slider.value = '1';                       // log scale: 10 lux
    slider.dispatchEvent(new Event('input'));
  });
  // The last line's lux should settle near 10.
  await until(() => {
    const m = /lux=(\d+)/.exec(document.getElementById('serial').textContent.trim().split('\n').at(-1));
    return m && Number(m[1]) >= 8 && Number(m[1]) <= 12;
  });
  await page.screenshot({ path: join(shots, 'sandbox-running.png') });
  return `serial: ${(await serial()).trim().split('\n').at(-1)}`;
});

await check('Stop; Library Manager lists installed libraries', async () => {
  await page.click('#run');
  await until(() => !document.getElementById('run').classList.contains('running'));
  await page.click('#file-tabs .tab[data-file="@libraries"]');
  await until(() => document.querySelectorAll('#libraries .lib-list li .lib-name').length > 5);
  await page.fill('#libraries .lib-filter >> nth=0', 'liquidcrystal');
  const names = await page.evaluate(() => [...document.querySelectorAll('#libraries .lib-list')[0].querySelectorAll('.lib-name')].map((n) => n.textContent));
  if (!names.includes('LiquidCrystal I2C')) throw new Error(`names: ${names}`);
  await page.click('#file-tabs .tab[data-file="sketch.ino"]');
  return `filter "liquidcrystal": ${names.join(', ')}`;
});

await check('New file tab, then delete it', async () => {
  await page.click('#file-menu-button');
  await page.click('#file-menu [data-action="new-file"]');
  await page.fill('#dialog input.field', 'notes.h');
  await page.click('#dialog button.primary');
  await until(() => document.querySelector('#file-tabs .tab[data-file="notes.h"]'));
  await page.click('#file-tabs .tab[data-file="notes.h"] .tab-close');
  await page.click('#dialog button.primary');
  await until(() => !document.querySelector('#file-tabs .tab[data-file="notes.h"]'));
  const saved = await project(made);
  if ('notes.h' in saved.files) throw new Error('notes.h still on disk');
  return 'notes.h added and removed';
});

await check('Swap the board to a Mega: wires to pins it also has are kept', async () => {
  await addFromPalette('mega', 'Arduino Mega 2560');
  await until(() => document.querySelector('#parts wokwi-arduino-mega'));
  await until(() => document.getElementById('status').textContent.includes('Board is now'));
  const saved = await project(made);
  const diagram = JSON.parse(saved.diagram);
  if (saved.meta.board !== 'mega') throw new Error(`board ${saved.meta.board}`);
  await page.click('#run');
  await until(() => document.getElementById('run').classList.contains('running'), undefined, 90000);
  await until(() => /pot=\d+ lux=\d+/.test(document.getElementById('serial').textContent));
  await page.click('#run');
  return `${diagram.connections.length} wires kept, compiled and ran on the Mega`;
});

let copied;
await check('Save a copy of an example (Blink) into My projects', async () => {
  await page.goto(`${base}/#blink`);
  await until(() => document.getElementById('status').textContent.startsWith('Ready') && location.hash === '#blink');
  await page.click('#file-menu-button');
  await page.click('#file-menu [data-action="save-copy"]');
  await until(() => location.hash.startsWith('#my/') && document.getElementById('status').textContent.startsWith('Saved as'));
  copied = await slug();
  const saved = await project(copied);
  if (!saved.files['blink.ino'] || saved.meta.copiedFrom !== 'blink') throw new Error(JSON.stringify(saved.meta));
  const options = await page.evaluate(() => [...document.querySelectorAll('#project-select optgroup[label="My projects"] option')].map((o) => o.textContent));
  return `#my/${copied}; My projects: ${options.join(', ')}`;
});

// ---- drag-and-drop blocks

let blocksSlug;
const codePanel = () => page.evaluate(() => document.querySelector('.code-panel-code .cm-content').cmTile.root.view.state.doc.toString());
const mainSvg = 'svg.blocklySvg';

await check('Blocks project: Blocks tab with categories, starter blocks and their code in the Code Panel', async () => {
  await page.selectOption('#project-select', '@new');
  await until(() => document.getElementById('dialog').open);
  await page.fill('#dialog input.field', 'Blocks check');
  await page.click('#dialog .board-choice label:has-text("Blocks (drag and drop)")');
  await page.click('#dialog button.primary');
  await until(() => location.hash.startsWith('#my/') && document.getElementById('status').textContent.startsWith('Ready'), undefined, 20000);
  blocksSlug = await slug();
  const tabs = await page.evaluate(() => [...document.querySelectorAll('#file-tabs .tab')].map((t) => t.dataset.file));
  if (tabs.join() !== '@blocks,diagram.json,@libraries') throw new Error(`tabs: ${tabs}`);
  const categories = await page.locator('.blocklyToolboxCategoryLabel').allTextContents();
  const code = await codePanel();
  if (!code.includes('digitalWrite(13, HIGH);')) throw new Error(code);
  await until(() => !document.querySelector('#file-tabs .dot'));
  const saved = await project(blocksSlug);
  if (saved.meta.editor !== 'blocks' || !saved.files['blocks.json'] || saved.files['sketch.ino'] !== code) throw new Error('not saved');
  return `${categories.length} categories: ${categories.join(', ')}`;
});

await check('Drag "print" from Terminal into "when Arduino starts" with the mouse; edit a number', async () => {
  await page.click('.rel-cat-terminal .blocklyToolboxCategory');
  const source = await page.locator('svg.blocklyFlyout .blocklyDraggable').first().boundingBox();
  const label = await page.locator(`${mainSvg} text:text-is("when Arduino starts")`).boundingBox();
  const from = { x: source.x + 14, y: source.y + 14 };
  const to = { x: label.x + 9 + 14, y: label.y + label.height + 14 + 14 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 20, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
  await until(() => document.querySelector('.code-panel-code .cm-content').cmTile.root.view.state.doc.toString().includes('Serial.println("Hello!");'));
  const code = await codePanel();
  const setup = code.slice(code.indexOf('void setup()'), code.indexOf('void loop()'));
  if (!setup.includes('Serial.begin(9600);') || !setup.includes('Serial.println("Hello!");')) throw new Error(setup);
  await page.locator(`${mainSvg} text:text-is("500")`).first().click();
  await page.waitForSelector('.blocklyHtmlInput');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('200');
  await page.keyboard.press('Enter');
  await until(() => document.querySelector('.code-panel-code .cm-content').cmTile.root.view.state.doc.toString().includes('delay(200);'));
  return 'setup prints Hello!; first wait is now 200 ms';
});

await check('Zoom in, undo and redo from the bottom bar', async () => {
  const scale = () => page.evaluate(() => Number(/scale\(([\d.]+)/.exec(document.querySelector('svg.blocklySvg .blocklyBlockCanvas').getAttribute('transform'))[1]));
  const before = await scale();
  await page.click('.blocks-bar button[title="Zoom in"]');
  await until((b) => Number(/scale\(([\d.]+)/.exec(document.querySelector('svg.blocklySvg .blocklyBlockCanvas').getAttribute('transform'))[1]) > b, before);
  await page.click('.blocks-bar button[title="Undo (Ctrl+Z)"]');
  await until(() => document.querySelector('.code-panel-code .cm-content').cmTile.root.view.state.doc.toString().includes('delay(500);'));
  await page.click('.blocks-bar button[title="Redo (Ctrl+Y)"]');
  await until(() => document.querySelector('.code-panel-code .cm-content').cmTile.root.view.state.doc.toString().includes('delay(200);'));
  return `scale ${before} → ${await scale()}; undo → delay(500), redo → delay(200)`;
});

await check('Launch: the blocks run; Terminal shows Hello!; the board\'s L LED blinks', async () => {
  await page.click('.blocks-launch');
  await until(() => document.querySelector('.blocks-launch').classList.contains('running'), undefined, 60000);
  await until(() => document.getElementById('serial').textContent.includes('Hello!'));
  // Terminal shows and hides the Serial Monitor (it also opens by itself on the first print).
  const monitorOpen = () => page.evaluate(() => !document.getElementById('monitor').hidden);
  const wasOpen = await monitorOpen();
  await page.click('.blocks-terminal');
  if ((await monitorOpen()) === wasOpen) throw new Error('Terminal did not toggle the monitor');
  if (!(await monitorOpen())) await page.click('.blocks-terminal');
  if (!(await monitorOpen())) throw new Error('monitor not shown');
  const seen = await page.evaluate(() => new Promise((resolve) => {
    const board = document.querySelector('wokwi-arduino-uno');
    const values = new Set();
    const timer = setInterval(() => values.add(!!board.led13), 20);
    setTimeout(() => { clearInterval(timer); resolve([...values]); }, 1500);
  }));
  if (seen.length !== 2) throw new Error(`L LED values seen: ${seen}`);
  await page.screenshot({ path: join(shots, 'blocks.png') });
  await page.click('.blocks-launch');
  await until(() => !document.querySelector('.blocks-launch').classList.contains('running'));
  return `serial "${(await serial()).trim()}", L LED on and off`;
});

await check('Blocks are saved: after a reload the same blocks and code come back', async () => {
  await until(() => !document.querySelector('#file-tabs .dot'));
  const before = await codePanel();
  await page.reload();
  await until(() => document.getElementById('status').textContent.startsWith('Ready'), undefined, 20000);
  await until(() => document.querySelector('.code-panel-code .cm-content')?.cmTile.root.view.state.doc.toString().includes('Hello!'));
  const after = await codePanel();
  if (after !== before) throw new Error('code differs after reload');
  if (await page.locator('#file-tabs .dot').count()) throw new Error('reload left unsaved changes');
  return 'identical after reload, nothing to save';
});

await check('Convert to text code, then switch back to blocks', async () => {
  await page.click('#file-menu-button');
  await page.click('#file-menu [data-action="to-code"]');
  await page.click('#dialog button.primary');
  await until(() => document.querySelector('#file-tabs .tab.active')?.dataset.file === 'sketch.ino');
  const tabs = await page.evaluate(() => [...document.querySelectorAll('#file-tabs .tab')].map((t) => t.dataset.file));
  if (tabs.join() !== 'sketch.ino,diagram.json,@libraries') throw new Error(`tabs: ${tabs}`);
  if ((await project(blocksSlug)).meta.editor !== 'code') throw new Error('editor not saved as code');
  await page.click('#file-menu-button');
  await page.click('#file-menu [data-action="to-blocks"]');
  await page.click('#dialog button.primary');
  await until(() => document.querySelector('#file-tabs .tab.active')?.dataset.file === '@blocks');
  if ((await project(blocksSlug)).meta.editor !== 'blocks') throw new Error('editor not saved as blocks');
  return 'sketch.ino tab ↔ Blocks tab, saved both ways';
});

await check('Delete the test projects (moved to the trash folder)', async () => {
  for (const s of [copied, made, blocksSlug]) {
    await page.selectOption('#project-select', `my/${s}`);
    await until((x) => location.hash === `#my/${x}` && !document.getElementById('status').textContent.startsWith('Loading'), s);
    await page.click('#file-menu-button');
    await page.click('#file-menu [data-action="delete-project"]');
    await page.click('#dialog button.primary');
    await until(() => document.getElementById('status').textContent.startsWith('Deleted'));
  }
  const left = await page.evaluate(() => fetch('/api/my-projects').then((r) => r.json()));
  if (left.some((p) => [made, copied, blocksSlug].includes(p.slug))) throw new Error('still listed');
  return 'all three gone from the list';
});

record('no errors in the browser console', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
await browser.close();
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exitCode = failed ? 1 : 0;
