// Drives the real web UI in a headless browser: checks the workspace layout,
// opens every project, runs it, plays it with the mouse and keyboard, and
// checks what the on-screen parts show (LEDs, score digits, LCD text and
// custom characters, servo, clock digits). Also edits code in the editor and
// the circuit on the canvas.
//
// Start the server first (npm start), then: npm run check:browser
// Uses the Microsoft Edge that ships with Windows; set BROWSER_CHANNEL=chrome to use Chrome.

import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const base = process.env.BASE_URL ?? 'http://127.0.0.1:5175';
const shots = join(root, 'docs', 'screenshots');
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
    const detail = await fn();
    record(step, true, detail);
  } catch (err) {
    record(step, false, err.message.split('\n')[0]);
  }
}

const wait = (ms) => page.waitForTimeout(ms);
const until = (fn, arg, timeout = 8000) => page.waitForFunction(fn, arg, { timeout, polling: 20 });
const status = () => page.textContent('#status');

async function open(slug) {
  if (await page.evaluate((s) => location.hash === `#${s}`, slug)) return;   // already open
  await page.selectOption('#project-select', slug);
  await until((s) => document.getElementById('status').textContent.startsWith('Ready') && location.hash === `#${s}`, slug);
}

async function run(how = 'click') {
  if (how === 'click') await page.click('#run');
  else await page.keyboard.press('Control+Enter');
  await until(() => {
    const s = document.getElementById('status');
    return s.textContent.startsWith('Running') || s.classList.contains('error');
  }, null, 180_000);
  const text = await status();
  if (!text.startsWith('Running')) throw new Error(`${text}\n${await page.textContent('#serial')}`);
  return text;
}

async function hold(key, ms = 90) {
  await page.keyboard.down(key);
  await wait(ms);
  await page.keyboard.up(key);
}

// The code editor's document, via CodeMirror's own view object.
const editorText = () => page.evaluate(() => document.querySelector('#editor .cm-content').cmTile.root.view.state.doc.toString());
const diagramText = () => page.evaluate(() => JSON.parse(localStorage.getItem(`rel-simulator:edits:${location.hash.slice(1)}`) ?? 'null')?.['diagram.json'] ?? null);

// LCD text as shown by the element; custom characters as {n}.
const lcdText = () => page.evaluate(() => {
  const chars = [...document.querySelector('#parts wokwi-lcd1602').characters];
  const text = chars.map((c) => (c < 8 ? `{${c}}` : String.fromCharCode(c)));
  return [text.slice(0, 16).join(''), text.slice(16).join('')];
});

// 7-segment digits as shown by the element.
const sevenSegText = () => page.evaluate(() => {
  const glyphs = {
    '0111111': '0', '0000110': '1', '1011011': '2', '1001111': '3', '1100110': '4', '1101101': '5',
    '1111101': '6', '0000111': '7', '1111111': '8', '1101111': '9', '0000000': ' ', '1010100': 'n',
    '1110001': 'F', '1100011': '°',
  };
  const values = document.querySelector('#parts wokwi-7segment').values;
  let text = '';
  for (let d = 0; d < 4; d++) text += glyphs[values.slice(d * 8, d * 8 + 7).reverse().map((v) => (v ? 1 : 0)).join('')] ?? '?';
  return text;
});

await page.goto(`${base}/#simon-with-score`);
await until(() => document.getElementById('status').textContent.startsWith('Ready'));

// ---------------------------------------------------------------- layout
await check('workspace looks like the reference: file tabs + dark editor | Simulation/Description + round buttons + dark canvas', async () => {
  const layout = await page.evaluate(() => {
    const css = (el, prop) => getComputedStyle(el)[prop];
    const left = document.getElementById('left').getBoundingClientRect();
    const right = document.getElementById('right').getBoundingClientRect();
    const tokenColor = (text) => {
      const span = [...document.querySelectorAll('#editor .cm-line span')].find((s) => s.textContent === text);
      return span ? css(span, 'color') : null;
    };
    return {
      header: document.querySelectorAll('header').length,
      fileTabs: [...document.querySelectorAll('#file-tabs .tab')].map((t) => t.textContent),
      activeFile: document.querySelector('#file-tabs .tab.active')?.textContent,
      viewTabs: [...document.querySelectorAll('.right .tabs .tab')].map((t) => `${t.textContent}${t.classList.contains('active') ? '*' : ''}`),
      fabs: ['run', 'add', 'more'].map((id) => css(document.getElementById(id), 'background-color')),
      fabShape: css(document.getElementById('run'), 'border-radius'),
      editorBg: css(document.querySelector('#editor .cm-editor'), 'background-color'),
      lineNumbers: document.querySelectorAll('#editor .cm-lineNumbers .cm-gutterElement').length,
      constColor: tokenColor('const'),
      serialColor: tokenColor('Serial'),
      canvasBg: css(document.getElementById('right'), 'background-color'),
      split: Math.round((left.width / (left.width + right.width)) * 100),
      monitorShown: !document.getElementById('monitor').hidden,
      timerShown: !document.getElementById('sim-info').hidden,
      tabbarTop: Math.round(document.querySelector('.left .tabbar').getBoundingClientRect().top),
    };
  });
  const expect = (cond, what) => { if (!cond) throw new Error(`${what}: ${JSON.stringify(layout)}`); };
  expect(layout.header === 0 && layout.tabbarTop === 0, 'tab bars should be at the very top (no header)');
  expect(layout.fileTabs.join('|') === 'simon-with-score.ino|README.md|pitches.h|diagram.json|Library Manager', 'file tabs');
  expect(layout.activeFile === 'simon-with-score.ino', 'main file active');
  expect(layout.viewTabs.join('|') === 'Simulation*|Description', 'view tabs');
  expect(layout.fabs.join('|') === 'rgb(63, 163, 77)|rgb(43, 125, 225)|rgb(119, 119, 119)' && layout.fabShape === '50%', 'green play, blue add, grey menu, round');
  expect(layout.editorBg === 'rgb(30, 30, 30)' && layout.lineNumbers > 20, 'dark editor with line numbers');
  expect(layout.constColor === 'rgb(86, 156, 214)' && layout.serialColor === 'rgb(242, 139, 130)', 'syntax colours');
  expect(layout.canvasBg === 'rgb(60, 60, 60)', 'dark canvas');
  expect(Math.abs(layout.split - 50) <= 2, 'panes split in half');
  expect(!layout.monitorShown && !layout.timerShown, 'serial monitor and timer hidden before running');
  await page.screenshot({ path: join(shots, 'workspace.png') });
  return `tabs ${layout.fileTabs.join(', ')} | ${layout.viewTabs.join(', ')}; split ${layout.split}%`;
});

await check('Description tab shows the project and its README; file tabs switch files', async () => {
  await page.click('.right .tab[data-view="description"]');
  const desc = await page.evaluate(() => ({
    visible: !document.getElementById('description').hidden && document.getElementById('sim-view').hidden,
    title: document.querySelector('#description h1')?.textContent,
    hasTable: document.querySelectorAll('#description table tr').length,
  }));
  if (!desc.visible || desc.title !== 'Simon Says Game' || desc.hasTable < 3) throw new Error(JSON.stringify(desc));
  await page.click('.right .tab[data-view="simulation"]');
  await page.click('#file-tabs .tab[data-file="pitches.h"]');
  if (!(await editorText()).includes('#define NOTE_B0')) throw new Error('pitches.h not shown');
  await page.click('#file-tabs .tab[data-file="@libraries"]');
  const libs = await page.textContent('#libraries');
  if (!libs.includes('built-in')) throw new Error(`Library Manager: ${libs}`);
  await page.click('#file-tabs .tab[data-file="simon-with-score.ino"]');
  if (!(await editorText()).startsWith('/**\n   Simon Game for Arduino with Score display')) throw new Error('main file not shown');
  return `"${desc.title}" with a ${desc.hasTable}-row connections table; pitches.h, Library Manager, back to the sketch`;
});

// ---------------------------------------------------------------- Simon
await check('Simon: sequence, mouse and keyboard answers, score digits 0→1→2, game over, "--", new game', async () => {
  await open('simon-with-score');
  await page.evaluate(() => {
    const glyphs = {
      '0111111': '0', '0000110': '1', '1011011': '2', '1001111': '3', '1100110': '4', '1101101': '5',
      '1111101': '6', '0000111': '7', '1111111': '8', '1101111': '9', '0000000': ' ', '1000000': '-',
    };
    const digit = (id) => glyphs[[...document.querySelector(`#parts [data-part-id="${id}"]`).values].slice(0, 7).reverse().map((v) => (v ? 1 : 0)).join('')] ?? '?';
    window.__leds = [];
    window.__scores = [];
    window.__tones = 0;
    const leds = [...document.querySelectorAll('#parts wokwi-led')];
    const buzzer = document.querySelector('#parts wokwi-buzzer');
    const last = new Map();
    let lastTone = false;
    window.__timer = setInterval(() => {
      for (const el of leds) {
        if (el.value !== (last.get(el) ?? false)) {
          last.set(el, el.value);
          if (el.value) window.__leds.push(el.getAttribute('color'));
        }
      }
      if (buzzer.hasSignal && !lastTone) window.__tones++;
      lastTone = buzzer.hasSignal;
      const score = digit('sevseg1') + digit('sevseg2');
      if (score !== window.__scores.at(-1)) window.__scores.push(score);
    }, 3);
  });
  await run();
  const allOff = () => page.evaluate(() => [...document.querySelectorAll('#parts wokwi-led')].every((el) => !el.value));
  const score = () => page.evaluate(() => window.__scores.at(-1));
  await until(() => window.__leds.length === 1, null, 4000);
  while (!(await allOff())) await wait(20);
  const [first] = await page.evaluate(() => window.__leds);
  if ((await score()) !== ' 0') throw new Error(`round 1 score shows "${await score()}"`);
  // Round 1: click the button of the colour shown.
  await page.locator(`#parts wokwi-pushbutton[color="${first}"]`).click({ delay: 90 });
  // Echo + level-up + round 2 (first colour again, then a new one).
  await until(() => window.__leds.length === 4, null, 6000);
  while (!(await allOff())) await wait(20);
  const seq = await page.evaluate(() => window.__leds.slice(2));
  if (seq[0] !== first) throw new Error(`round 2 should start with ${first}, got ${seq}`);
  if ((await score()) !== ' 1') throw new Error(`round 2 score shows "${await score()}"`);
  // Round 2: answer with the keyboard (1 red, 2 green, 3 blue, 4 yellow).
  const keyOf = { red: '1', green: '2', blue: '3', yellow: '4' };
  for (const color of seq) { await hold(keyOf[color]); await wait(450); }
  await until(() => window.__leds.length === 9, null, 6000);
  while (!(await allOff())) await wait(20);
  if ((await score()) !== ' 2') throw new Error(`round 3 score shows "${await score()}"`);
  // Round 3: make a mistake (only after the sequence has finished playing).
  const round3 = await page.evaluate(() => window.__leds.slice(6));
  const wrong = Object.keys(keyOf).find((c) => c !== round3[0]);
  await hold(keyOf[wrong]);
  await until(() => document.getElementById('serial').textContent.includes('Game over! your score: 2'), null, 4000);
  if (await page.isHidden('#monitor')) throw new Error('serial monitor did not open for the output');
  await until(() => window.__scores.at(-1) === '--', null, 6000);
  await page.screenshot({ path: join(shots, 'simon-with-score.png') });
  await until(() => window.__scores.at(-1) === ' 0', null, 3000);
  await until(() => window.__leds.length === 11, null, 3000);   // wrong answer's echo + the new game's first flash
  const tones = await page.evaluate(() => window.__tones);
  const scores = await page.evaluate(() => window.__scores.join('→'));
  await page.evaluate(() => clearInterval(window.__timer));
  if (tones < 8) throw new Error(`buzzer sounded only ${tones} times`);
  return `rounds ${first} | ${seq.join(' ')} | ${round3.join(' ')}; wrong ${wrong}; digits ${scores}; buzzer ${tones}x`;
});

// ---------------------------------------------------------------- Electronic Safe
await check('Electronic Safe: LCD, custom icons, keypad clicks and keys, servo lock and unlock', async () => {
  await open('electronic-safe');
  await run();
  await until(() => String.fromCharCode(...document.querySelector('#parts wokwi-lcd1602').characters.slice(16)) === 'ArduinoSafe v1.0', null, 6000);
  await until(() => String.fromCharCode(...document.querySelector('#parts wokwi-lcd1602').characters).includes('# to lock'), null, 4000);
  const icon = await page.evaluate(() => [...document.querySelector('#parts wokwi-lcd1602').font.slice(8, 15)]);
  // Unlocked icon rows 0b01110, 0b10000, ... mirrored for the element's font (bit 0 = left).
  if (icon.join() !== [0b01110, 0b00001, 0b00001, 0b11111, 0b11011, 0b11011, 0b11111].join()) throw new Error(`custom icon not shown: ${icon}`);
  const angle = () => page.evaluate(() => document.querySelector('#parts wokwi-servo').angle);
  if (Math.abs((await angle()) - 90) > 1) throw new Error(`servo should be open (90°), is ${await angle()}`);
  await hold('#');
  await until(() => String.fromCharCode(...document.querySelector('#parts wokwi-lcd1602').characters).startsWith('Enter new code:'), null, 3000);
  for (const k of '1234') {
    await page.locator(`#parts wokwi-membrane-keypad [data-key-name="${k}"]`).click({ delay: 90 });
    await wait(60);
  }
  await until(() => String.fromCharCode(...document.querySelector('#parts wokwi-lcd1602').characters).startsWith('Confirm new code'), null, 3000);
  for (const k of '1234') { await hold(k); await wait(60); }
  await until(() => Math.abs(document.querySelector('#parts wokwi-servo').angle - 20) <= 1, null, 3000);
  await until(() => String.fromCharCode(...document.querySelector('#parts wokwi-lcd1602').characters.slice(0, 16)) === '\x00 Safe Locked! \x00', null, 4000);
  const locked = await lcdText();
  await page.screenshot({ path: join(shots, 'electronic-safe.png') });
  await wait(300);
  for (const k of '1234') { await hold(k); await wait(60); }
  await until(() => String.fromCharCode(...document.querySelector('#parts wokwi-lcd1602').characters).includes('Unlocked!'), null, 5000);
  await until(() => Math.abs(document.querySelector('#parts wokwi-servo').angle - 90) <= 1, null, 3000);
  // Six files: the tab strip overflows, so reach the Library Manager through the ▾ menu.
  await page.click('#file-menu-button');
  await page.click('#file-menu [data-file="@libraries"]');
  await until(() => !document.getElementById('libraries').hidden && document.querySelector('#file-tabs .tab.active')?.dataset.file === '@libraries');
  const libs = await page.$$eval('#libraries .lib-used li', (els) => els.map((e) => e.textContent));
  if (libs.length !== 3) throw new Error(`Library Manager lists ${libs}`);
  return `locked screen "${locked[0]}" / "${locked[1]}", then unlocked; servo 90° → 20° → 90°; libraries ${libs.join(', ')}`;
});

// ---------------------------------------------------------------- 32 Servos Dancing (Mega)
await check('32 Servos Dancing: Mega + 32 rotated servos and 98 wires drawn; horns sweep together, then the compass', async () => {
  await open('servo-overdone');
  const drawn = await page.evaluate(() => ({
    servos: document.querySelectorAll('#parts wokwi-servo').length,
    mega: !!document.querySelector('#parts wokwi-arduino-mega'),
    wires: document.querySelectorAll('#wires path[data-index]:not(.hit)').length,
    turned: getComputedStyle(document.querySelector('#parts [data-part-id="servo1"]')).transform !== 'none',
    warnings: document.getElementById('warnings').textContent.trim(),
  }));
  if (drawn.servos !== 32 || !drawn.mega || drawn.wires !== 98 || !drawn.turned || drawn.warnings) {
    throw new Error(`circuit not drawn as expected: ${JSON.stringify(drawn)}`);
  }
  await run();
  const angles = () => page.evaluate(() => [...document.querySelectorAll('#parts wokwi-servo')].map((s) => s.angle));
  // Random angles first (all horns start at 0 before the sketch runs).
  await until(() => new Set([...document.querySelectorAll('#parts wokwi-servo')].map((s) => Math.round(s.angle / 10))).size > 8, null, 4000);
  // Sweep: every horn at 0, then every horn past 170 at the same time.
  await until(() => [...document.querySelectorAll('#parts wokwi-servo')].every((s) => s.angle <= 1), null, 8000);
  await until(() => [...document.querySelectorAll('#parts wokwi-servo')].every((s) => s.angle >= 170), null, 5000);
  // Compass pointing up: servo24 = 124, servo25 = 56 (sketch's showPointer(24)).
  await until(() => {
    const a = (i) => document.querySelector(`#parts [data-part-id="servo${i}"]`).angle;
    return Math.abs(a(24) - 124) <= 1.5 && Math.abs(a(25) - 56) <= 1.5 && Math.abs(a(8) - 95) <= 1.5 && Math.abs(a(0) - 2) <= 1.5;
  }, null, 30000);
  await page.screenshot({ path: join(shots, 'servo-overdone.png') });
  const speed = await page.textContent('#sim-speed');
  const spread = new Set((await angles()).map(Math.round)).size;
  return `32 servos, 98 wires; sweep and compass seen; speed ${speed}; ${spread} distinct angles in the compass`;
});

// ---------------------------------------------------------------- projects from the Wokwi zips
await check('Mini Piano, Pong, Dino, LED Matrix Tunnel: drawn without warnings, wires follow the diagram routes, displays and keys work', async () => {
  const notes = [];
  const lit = (sel) => page.evaluate((s) => [...document.querySelectorAll(`#parts ${s}`)].reduce((n, el) => n + (el.pixels ? el.pixels.filter(Boolean).length : 0), 0), sel);
  for (const slug of ['mini-piano', 'pong', 'dino', 'matrix-tunnel']) {
    await open(slug);
    const warnings = (await page.textContent('#warnings')).trim();
    if (warnings) throw new Error(`${slug}: ${warnings}`);
    // Connections with routing instructions are drawn through their waypoints (more than 2 corners).
    const bent = await page.evaluate(() => [...document.querySelectorAll('#wires path[data-index]:not(.hit)')].filter((p) => (p.getAttribute('d').match(/L/g) ?? []).length >= 2).length);
    if (!bent) throw new Error(`${slug}: no routed wires drawn`);
    await run();
    if (slug === 'mini-piano') {
      await wait(500);
      await page.keyboard.down('5');
      await until(() => document.querySelector('#parts [data-part-id="buzzer"]').hasSignal === true, null, 2000);
      await page.keyboard.up('5');
      await until(() => document.querySelector('#parts [data-part-id="buzzer"]').hasSignal === false, null, 2000);
      notes.push('piano key 5 sounds the buzzer');
    } else if (slug === 'pong') {
      await until(() => (document.querySelector('#parts rel-ssd1306').pixels ?? []).filter(Boolean).length > 300, null, 5000);
      notes.push(`pong OLED ${await lit('rel-ssd1306')} px`);
    } else if (slug === 'dino') {
      await until(() => (document.querySelector('#parts rel-ssd1306').pixels ?? []).filter(Boolean).length > 100, null, 5000);
      await wait(300);
      await hold(' ', 120);
      await until(() => document.querySelector('#parts rel-tm1637').segments.some(Boolean), null, 3000);
      notes.push('dino started with Space, score on the TM1637');
    } else {
      await until(() => [...document.querySelectorAll('#parts rel-max7219-matrix')].every((m) => (m.pixels ?? []).some(Boolean)), null, 5000);
      notes.push(`tunnel ${await lit('rel-max7219-matrix')} LEDs lit on 4 modules`);
    }
    await page.screenshot({ path: join(shots, `${slug}.png`) });
    await page.click('#run');
  }
  return notes.join('; ');
});

// ---------------------------------------------------------------- Alarm Clock
await check('Alarm Clock: shows the computer time, Hours button and alarm toggle work', async () => {
  await open('alarm-clock');
  await run();
  await until(() => document.querySelector('#parts wokwi-7segment').values.some(Boolean), null, 4000);
  await wait(200);
  const shown = await sevenSegText();
  const now = await page.evaluate(() => { const d = new Date(); return [d.getHours(), d.getMinutes()]; });
  const expected = `${String(now[0]).padStart(2, '0')}${String(now[1]).padStart(2, '0')}`;
  const prevMinute = `${String(now[0]).padStart(2, '0')}${String((now[1] + 59) % 60).padStart(2, '0')}`;
  if (shown !== expected && shown !== prevMinute) throw new Error(`display ${shown}, computer time ${expected}`);
  await page.locator('#parts wokwi-pushbutton[label="Hours"]').click({ delay: 150 });
  await wait(250);
  const afterHour = await sevenSegText();
  const hourUp = String((Number(shown.slice(0, 2)) + 1) % 24).padStart(2, '0');
  if (afterHour.slice(0, 2) !== hourUp) throw new Error(`after Hours: ${afterHour}, expected hour ${hourUp}`);
  await hold('a', 150);
  await wait(150);
  const alarm = await sevenSegText();
  if (alarm !== ' 0n ' && alarm !== ' 0FF') throw new Error(`alarm status shows "${alarm}"`);
  await page.screenshot({ path: join(shots, 'alarm-clock.png') });
  return `display ${shown} (computer ${expected}), Hours → ${afterHour}, alarm button → "${alarm}"`;
});

// ---------------------------------------------------------------- Calculator, Breakout & Icon editor
// The cap-touch display's canvas: screen pixel colours, and taps at screen coordinates.
const tftRgb = (x, y) => page.evaluate(([x, y]) => [...document.querySelector('#parts rel-ili9341-cap-touch').shadowRoot
  .querySelector('canvas').getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3), [x, y]);
async function tftTap(x, y) {
  const box = await page.locator('#parts rel-ili9341-cap-touch canvas').boundingBox();
  await page.mouse.move(box.x + ((x + 0.5) / 240) * box.width, box.y + ((y + 0.5) / 320) * box.height);
  await page.mouse.down();
  await wait(150);
  await page.mouse.up();
}
const tftRegion = () => page.evaluate(() => [...document.querySelector('#parts rel-ili9341-cap-touch').shadowRoot
  .querySelector('canvas').getContext('2d').getImageData(22, 25, 184, 21).data].join(','));

await check('Calculator, Breakout & Icon editor: SD card + touch screen on a Mega; home screen, tap the calculator, type a digit', async () => {
  await open('calculator-breakout');
  const warnings = (await page.textContent('#warnings')).trim();
  if (warnings) throw new Error(warnings);
  await run();
  // Home screen: three app icons on the dark bar at the bottom (bar colour 16,16,41 between them).
  const bar = '16,16,41';
  const t0 = Date.now();
  for (;;) {
    const at = await Promise.all([60, 90, 120, 150, 180].map((x) => tftRgb(x, 302).then((c) => c.join(','))));
    if (at[1] === bar && at[3] === bar && [at[0], at[2], at[4]].every((c) => c !== bar && c !== '0,0,0')) break;
    if (Date.now() - t0 > 30000) throw new Error(`home screen icons not drawn: ${at.join(' | ')}`);
    await wait(250);
  }
  const bootSec = ((Date.now() - t0) / 1000).toFixed(1);
  await wait(1000);
  await page.screenshot({ path: join(shots, 'calculator-home.png') });
  await tftTap(60, 302);
  await until(() => {
    const c = document.querySelector('#parts rel-ili9341-cap-touch').shadowRoot.querySelector('canvas').getContext('2d').getImageData(22, 25, 1, 1).data;
    return c[0] > 200 && c[1] < 40 && c[2] < 40;       // red frame of the calculator's display
  }, null, 15000);
  await wait(1500);
  const before = await tftRegion();
  await tftTap(89, 220);                                  // the "7" key
  await wait(800);
  if (await tftRegion() === before) throw new Error('tapping "7" did not change the calculator display');
  await page.screenshot({ path: join(shots, 'calculator-app.png') });
  return `home screen drawn ${bootSec} s after Run; calculator opened by touch; "7" typed`;
});

// ---------------------------------------------------------------- Pause, Resume, Reset (CTO-19.3)
// Simulated time from the readout (mm:ss.mmm), in seconds.
const simSeconds = () => page.evaluate(() => {
  const [m, s] = document.getElementById('sim-time').textContent.split(':');
  return Number(m) * 60 + Number(s);
});
// How often the LED changes within `ms` of real time.
const ledChanges = (ms) => page.evaluate(async (ms) => {
  const led = document.querySelector('#parts wokwi-led');
  let last = led.value;
  let n = 0;
  const t0 = performance.now();
  while (performance.now() - t0 < ms) {
    await new Promise((r) => setTimeout(r, 5));
    if (led.value !== last) { last = led.value; n++; }
  }
  return n;
}, ms);
const statusStarts = (text, timeout) => until((t) => document.getElementById('status').textContent.startsWith(t), text, timeout);
const serialStarts = async () => (await page.textContent('#serial')).split('Blink started').length - 1;

await check('Pause / Resume / Reset buttons, Ctrl+. and Ctrl+Shift+., and the board\'s own reset button', async () => {
  await open('blink');
  const idle = await page.evaluate(() => [document.getElementById('pause').hidden, document.getElementById('reset').hidden]);
  if (!idle.every(Boolean)) throw new Error('Pause and Reset should be hidden before Run');
  await run();
  await wait(1300);
  const shown = await page.evaluate(() => [document.getElementById('pause').hidden, document.getElementById('reset').hidden]);
  if (shown.some(Boolean)) throw new Error('Pause and Reset should show while running');
  // The ⋮ menu opens under its button, which Pause and Reset have moved along.
  await page.click('#more');
  const offset = await page.evaluate(() => document.getElementById('more-menu').offsetLeft - document.getElementById('more').offsetLeft);
  await page.keyboard.press('Escape');
  if (offset !== 0) throw new Error(`More menu is ${offset}px away from its button`);

  // Pause: simulated time and the LED stop; the button turns into ▶ Resume.
  await page.click('#pause');
  await statusStarts('Paused at');
  const pausedAt = await simSeconds();
  const look = await page.evaluate(() => ({
    speed: document.getElementById('sim-speed').textContent,
    resume: document.getElementById('pause').classList.contains('paused') && document.getElementById('pause').getAttribute('aria-label'),
  }));
  if (look.speed !== 'Paused' || look.resume !== 'Resume the simulation') throw new Error(JSON.stringify(look));
  await page.screenshot({ path: join(shots, 'controls-paused.png') });
  const changesPaused = await ledChanges(1200);
  if (changesPaused !== 0) throw new Error(`LED changed ${changesPaused} times while paused`);
  if (await simSeconds() !== pausedAt) throw new Error('time moved while paused');

  // Resume carries on from the same instant: no jump for the 1.2 s spent paused.
  await page.click('#pause');
  await statusStarts('Running · resumed');
  await wait(1000);
  const resumed = await simSeconds();
  if (!(resumed > pausedAt + 0.7 && resumed < pausedAt + 1.5)) throw new Error(`1 s after resuming, time went ${pausedAt} → ${resumed}`);
  if (await ledChanges(1100) < 1) throw new Error('LED does not blink after resuming');

  // Ctrl+. pauses and resumes.
  await page.keyboard.press('Control+.');
  await until(() => document.getElementById('sim-speed').textContent === 'Paused');
  await page.keyboard.press('Control+.');
  await until(() => document.getElementById('sim-speed').textContent !== 'Paused');

  // Reset: time starts again from 0, setup() prints again, nothing is compiled.
  const beforeReset = await simSeconds();
  await page.click('#reset');
  await statusStarts('Reset · the sketch starts again');
  await wait(400);
  const afterReset = await simSeconds();
  if (!(beforeReset > 2 && afterReset < 0.9)) throw new Error(`time ${beforeReset} → ${afterReset} after Reset`);
  if (await serialStarts() !== 2) throw new Error(`"Blink started" printed ${await serialStarts()} times`);
  if (await ledChanges(1100) < 1) throw new Error('LED does not blink after Reset');

  // Ctrl+Shift+. resets too.
  await wait(600);
  await page.keyboard.press('Control+Shift+.');
  await until(() => document.getElementById('serial').textContent.split('Blink started').length - 1 === 3);

  // The Uno's own reset button: the Arduino halts while it is held and starts again on release.
  await wait(800);
  const box = await page.locator('#parts wokwi-arduino-uno #reset-button').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await statusStarts('Reset button held');
  const held = await simSeconds();
  await wait(500);
  if (await simSeconds() !== held) throw new Error('time moved while the reset button was held');
  await page.mouse.up();
  await statusStarts('Reset · the sketch starts again');
  await wait(400);
  if (!(await simSeconds() < 0.9)) throw new Error('the board reset button did not start the sketch again');
  if (await serialStarts() !== 4) throw new Error(`"Blink started" printed ${await serialStarts()} times`);

  // Code edited since Run: Reset says it still runs the code from when Run was pressed.
  const editInsert = '// edited\n';
  await page.evaluate((text) => document.querySelector('#editor .cm-content').cmTile.root.view.dispatch({ changes: { from: 0, insert: text } }), editInsert);
  await page.click('#reset');
  await statusStarts('Reset · still the code and circuit from when you pressed Run');
  await page.evaluate((n) => document.querySelector('#editor .cm-content').cmTile.root.view.dispatch({ changes: { from: 0, to: n } }), editInsert.length);

  // Stop: Pause and Reset go away.
  await page.click('#run');
  await statusStarts('Stopped at');
  const gone = await page.evaluate(() => [document.getElementById('pause').hidden, document.getElementById('reset').hidden]);
  if (!gone.every(Boolean)) throw new Error('Pause and Reset should hide after Stop');
  return `paused at ${pausedAt.toFixed(3)} s (LED and time frozen for 1.2 s), resumed to ${resumed.toFixed(3)} s; Reset, Ctrl+Shift+. and the Uno's button each restarted setup()`;
});

// ---------------------------------------------------------------- Blink: code editing
const ledToggles = (ms) => page.evaluate(async (ms) => {
  const led = document.querySelector('#parts wokwi-led');
  let last = led.value;
  const times = [];
  const t0 = performance.now();
  await new Promise((resolve) => {
    const timer = setInterval(() => {
      if (led.value !== last) { last = led.value; times.push(performance.now() - t0); }
      if (performance.now() - t0 >= ms) { clearInterval(timer); resolve(); }
    }, 2);
  });
  const gaps = times.slice(1).map((t, i) => t - times[i]);
  return gaps.length ? gaps.reduce((a, b) => a + b) / gaps.length : 0;
}, ms);

await check('Blink: typing in the editor, Ctrl+Enter, compile errors, reset files', async () => {
  await open('blink');
  await run();
  const slow = await ledToggles(2500);
  if (Math.abs(slow - 500) > 60) throw new Error(`LED toggles every ${slow.toFixed(0)} ms, expected 500`);
  const original = await editorText();
  // Select "500" and type over it, like a person would.
  await page.click('#editor .cm-content');
  await page.evaluate(() => {
    const view = document.querySelector('#editor .cm-content').cmTile.root.view;
    const at = view.state.doc.toString().indexOf('DELAY_MS = 500') + 'DELAY_MS = '.length;
    view.dispatch({ selection: { anchor: at, head: at + 3 } });
    view.focus();
  });
  await page.keyboard.type('100');
  if (!(await editorText()).includes('DELAY_MS = 100')) throw new Error('typing did not change the sketch');
  if (!(await page.isVisible('#file-tabs .tab[data-file="blink.ino"] .dot'))) throw new Error('edited file not marked');
  await run('keyboard');
  const fast = await ledToggles(1500);
  if (Math.abs(fast - 100) > 25) throw new Error(`after edit LED toggles every ${fast.toFixed(0)} ms, expected 100`);
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('this is not C++');
  await page.keyboard.press('Control+Enter');   // stops the running simulation
  await page.keyboard.press('Control+Enter');   // compiles the broken sketch
  await until(() => document.getElementById('status').classList.contains('error'), null, 120_000);
  const log = await page.textContent('#serial');
  if (!/error/i.test(log) || (await page.getAttribute('#monitor', 'class')).split(' ').indexOf('error') < 0) throw new Error('compile error not shown');
  await page.click('#file-menu-button');
  await page.click('#file-menu [data-action="reset-files"]');
  await until(() => !document.querySelector('#file-tabs .dot'));
  if ((await editorText()) !== original) throw new Error('reset did not restore the sketch');
  return `500 ms → typed 100, Ctrl+Enter → ${fast.toFixed(0)} ms; compile error shown; reset restored the original`;
});

// ---------------------------------------------------------------- Blink: circuit editing
await check('Circuit editing: drag, add part, wire two pins, rotate, delete — written to diagram.json', async () => {
  await open('blink');
  const led = page.locator('#parts wokwi-led');
  const before = await led.boundingBox();
  const leftBefore = await page.evaluate(() => Number(document.querySelector('#parts wokwi-led').style.left.replace('px', '')));
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 3);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2 + 40, before.y + before.height / 3, { steps: 5 });
  await page.mouse.move(before.x + before.width / 2 + 80, before.y + before.height / 3, { steps: 5 });
  await page.mouse.up();
  const moved = JSON.parse(await diagramText()).parts.find((p) => p.type === 'wokwi-led');
  if (!(moved.left > leftBefore + 20)) throw new Error(`LED left ${leftBefore} → ${moved.left}`);

  await page.click('#add');
  await page.click('#add-menu button:text-is("Resistor")');
  await until(() => document.querySelector('#parts [data-part-id="r1"]'));
  await page.locator('#pins circle[data-endpoint="r1:1"]').click();
  await page.locator('#pins circle[data-endpoint="uno:GND.1"]').click();
  let d = JSON.parse(await diagramText());
  if (!d.connections.some((c) => c[0] === 'r1:1' && c[1] === 'uno:GND.1')) throw new Error('wire not added');
  if (!d.parts.some((p) => p.id === 'r1')) throw new Error('part not added');

  const box = await page.locator('#parts [data-part-id="r1"]').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.press('r');
  d = JSON.parse(await diagramText());
  if (d.parts.find((p) => p.id === 'r1').rotate !== 90) throw new Error('R did not rotate the part');
  await page.keyboard.press('Delete');
  d = JSON.parse(await diagramText());
  if (d.parts.some((p) => p.id === 'r1') || d.connections.some((c) => String(c[0]).startsWith('r1:'))) throw new Error('delete left the part or its wire');

  await run();   // the edited circuit still runs
  await page.click('#file-menu-button');
  await page.click('#file-menu [data-action="reset-files"]');
  await until(() => !document.querySelector('#file-tabs .dot'));
  return `LED dragged left ${leftBefore} → ${moved.left}; resistor added, wired, rotated, deleted; files reset`;
});

await check('Undo / redo on the circuit: buttons, Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z, one step per action, typed diagram.json edits, the code editor keeps its own undo, hidden while running', async () => {
  await open('blink');
  const state = () => page.evaluate(() => ({
    undo: !document.getElementById('undo').disabled, redo: !document.getElementById('redo').disabled,
    undoTitle: document.getElementById('undo').title, hidden: document.getElementById('history').hidden,
    status: document.getElementById('status').textContent,
  }));
  const led = async () => JSON.parse((await diagramText()) ?? 'null')?.parts.find((p) => p.id === 'led1') ?? null;
  const expect = async (want, what) => {
    await until((w) => document.getElementById('status').textContent === w, want).catch(() => {});
    const s = await state();
    if (s.status !== want) throw new Error(`${what}: status "${s.status}", wanted "${want}"`);
    return s;
  };
  let s = await state();
  if (s.undo || s.redo || s.hidden) throw new Error(`at the start: ${JSON.stringify(s)}`);

  // Drag the LED, rotate it with R: two steps.
  const box = await page.locator('#parts wokwi-led').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 3, { steps: 6 });
  await page.mouse.up();
  const movedLeft = (await led()).left;
  s = await state();
  if (s.undoTitle !== 'Undo: moved led1 (Ctrl+Z)') throw new Error(`undo title "${s.undoTitle}"`);
  await page.keyboard.press('r');
  if ((await led()).rotate !== 90) throw new Error('R did not rotate');

  await page.keyboard.press('Control+z');
  await expect('Undone: rotated led1', 'Ctrl+Z');
  let l = await led();
  if (l.rotate || l.left !== movedLeft) throw new Error(`after one undo: ${JSON.stringify(l)}`);
  if (await page.locator('#props').isHidden()) throw new Error('the LED lost its selection');
  await page.click('#undo');
  s = await expect('Undone: moved led1', 'the undo button');
  if ((await diagramText()) !== null) throw new Error('not back to the original diagram.json');
  if (s.undo || !s.redo) throw new Error(`buttons after undoing everything: ${JSON.stringify(s)}`);

  await page.keyboard.press('Control+y');
  await expect('Redone: moved led1', 'Ctrl+Y');
  await page.keyboard.press('Control+Shift+z');
  s = await expect('Redone: rotated led1', 'Ctrl+Shift+Z');
  l = await led();
  if (l.rotate !== 90 || l.left !== movedLeft || s.redo) throw new Error(`after redo: ${JSON.stringify(l)}, ${JSON.stringify(s)}`);

  // Delete the LED with its wires, undo brings all three back.
  await page.keyboard.press('Delete');
  if (await led()) throw new Error('LED not deleted');
  await page.keyboard.press('Control+z');
  await expect('Undone: deleted led1 and 2 wires', 'undoing a delete');
  if (!(await led()) || (await page.locator('#wires path.hit').count()) !== 2) throw new Error('LED or its wires not back');

  // A part added from ＋ is one step, though it is written twice (added, then moved to a free spot).
  await page.click('#add');
  await page.click('#add-menu button:text-is("Resistor")');
  await until(() => document.querySelector('#parts [data-part-id="r1"]'));
  await page.keyboard.press('Control+z');
  await expect('Undone: added r1', 'undoing an added part');
  s = await state();
  if (await page.locator('#parts [data-part-id="r1"]').count()) throw new Error('r1 still there');
  const redoTitle = await page.getAttribute('#redo', 'title');
  if (s.undoTitle !== 'Undo: rotated led1 (Ctrl+Z)' || redoTitle !== 'Redo: added r1 (Ctrl+Y)') throw new Error(`the part took two steps: "${s.undoTitle}" / "${redoTitle}"`);

  // An edit typed into diagram.json is a step too; Ctrl+Z on the circuit undoes it.
  await page.click('#file-tabs .tab[data-file="diagram.json"]');
  await page.evaluate(() => {
    const view = document.querySelector('#editor .cm-content').cmTile.root.view;
    const at = view.state.doc.toString().indexOf('"red"');
    view.dispatch({ changes: { from: at + 1, to: at + 4, insert: 'blue' } });
  });
  await until(() => document.querySelector('#parts wokwi-led').getAttribute('color') === 'blue');
  const canvas = await page.locator('#canvas').boundingBox();
  await page.mouse.click(canvas.x + canvas.width - 40, canvas.y + canvas.height / 2);
  await page.keyboard.press('Control+z');
  await expect('Undone: changed led1', 'undoing a typed edit');
  if ((await page.getAttribute('#parts wokwi-led', 'color')) !== 'red' || !(await editorText()).includes('"red"')) throw new Error('colour not back in the circuit and diagram.json');

  // In the code editor, Ctrl+Z is the editor's own undo, not the circuit's.
  await page.click('#file-tabs .tab[data-file="blink.ino"]');
  await page.click('#editor .cm-content');
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\n// undo me');
  const circuitBefore = await diagramText();
  const statusBefore = await status();
  await page.keyboard.press('Control+z');
  if ((await editorText()).includes('undo me')) throw new Error('Ctrl+Z in the editor did not undo the typing');
  if ((await diagramText()) !== circuitBefore || (await status()) !== statusBefore) throw new Error(`Ctrl+Z in the editor changed the circuit: ${await status()}`);

  // While it runs the buttons give way to the time, and Ctrl+Z leaves the circuit alone.
  await run();
  s = await state();
  if (!s.hidden) throw new Error('undo/redo shown while running');
  await page.mouse.click(canvas.x + canvas.width - 40, canvas.y + canvas.height / 2);
  await page.keyboard.press('Control+z');
  await expect('Stop the simulation to undo or redo circuit changes', 'Ctrl+Z while running');
  if ((await diagramText()) !== circuitBefore) throw new Error('the circuit changed while running');
  await page.click('#run');
  await until(() => !document.getElementById('history').hidden);

  await page.click('#file-menu-button');
  await page.click('#file-menu [data-action="reset-files"]');
  await until(() => !document.querySelector('#file-tabs .dot'));
  s = await state();
  if (s.undo || s.redo) throw new Error('history kept after resetting the files');
  return 'move, rotate, delete (with wires), add from ＋ (one step), a typed edit; buttons and all three shortcuts; editor undo separate; hidden while running; cleared on reset';
});

await check('switching projects stops the running one', async () => {
  await run();
  await open('simon-with-score');
  const state = await page.evaluate(() => ({
    running: document.getElementById('run').classList.contains('running'),
    timer: !document.getElementById('sim-info').hidden,
  }));
  if (state.running || state.timer) throw new Error(JSON.stringify(state));
  return 'Blink stopped when Simon was opened';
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
  await tab.setViewportSize({ width: 1100, height: 900 });
  await tab.screenshot({ path: join(shots, 'features.png') });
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
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} browser checks passed. Screenshots: ${shots}`);
process.exit(failed ? 1 : 0);
