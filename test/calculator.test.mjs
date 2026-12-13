// Calculator, Breakout & Icon editor (Left Coast lilOS on an Arduino Mega with a
// 2.8" ILI9341 + FT6206 cap-touch display and a microSD card). The sketch is a
// port to the current Left Coast libraries; see backend/projects/calculator-breakout/README.md.
// Coordinates below are screen pixels (240 x 320, portrait).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildProject, start, runUntil } from './helpers.mjs';
import { buildSdImage } from '../frontend/src/sim/fat.mjs';
import { loadSdCard } from '../backend/server/projects.mjs';

const ICON_Y = 302;                      // centre of the home screen's bottom icon bar
const APPS = { calc: 60, breakout: 120, iconEdit: 180 };

function tap(sim, x, y, holdMs = 100, afterMs = 600) {
  sim.input('lcd1', { type: 'touch', x, y });
  sim.runFor(holdMs);
  sim.input('lcd1', { type: 'release' });
  sim.runFor(afterMs);
}

// Opens an app from the home screen and waits for it to finish drawing.
function openApp(sim, x) {
  tap(sim, x, ICON_Y, 100, 500);
  settle(sim);
}

// Boots to the home screen: waits until the three app icons are drawn on the bar.
function boot(build) {
  const run = start(build);
  const lcd = run.sim.part('lcd1');
  const bar = [16, 16, 41];
  const isBar = (x) => lcd.rgb(x, ICON_Y).join() === bar.join();
  // Display on, bar drawn between the icons, and all three icons drawn on it.
  const iconsDrawn = () => lcd.state().on && isBar(90) && isBar(150) && Object.values(APPS).every((x) => !isBar(x));
  runUntil(run.sim, iconsDrawn, 30000, 'home screen icons');
  settle(run.sim);
  return run;
}

// Runs until neither the display nor the SD card has been used for 500 ms. The
// firmware polls the touch screen only between drawing and file operations, so a
// short tap while an app is still loading is missed, as on real hardware.
function settle(sim, quietMs = 500) {
  const lcd = sim.part('lcd1');
  const sd = sim.part('sd1');
  const activity = () => `${lcd.version}/${sd.reads}/${sd.writes}`;
  let last = '';
  for (let waited = 0; waited < 15000; waited += quietMs) {
    if (activity() === last) return;
    last = activity();
    sim.runFor(quietMs);
  }
  assert.fail('display and SD card did not settle');
}

const region = (lcd, x0, y0, x1, y1) => {
  const out = [];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) out.push(lcd.pixel(x, y));
  return out.join(',');
};

test('SD card: every project file reads back intact from the FAT16 image', async () => {
  const { files, dirs } = await loadSdCard('calculator-breakout');
  assert.ok(files.length > 20, `${files.length} files on the card`);
  const img = buildSdImage(files, dirs);
  for (const f of files) {
    const back = img.readFile(f.path);
    assert.ok(back, `${f.path} is on the card`);
    assert.ok(Buffer.from(back).equals(Buffer.from(f.data)), `${f.path} reads back byte for byte`);
  }
  for (const d of dirs) assert.ok(img.list(d), `empty folder ${d} exists`);
  assert.deepEqual(img.list('system/appFiles').map((e) => e.name).sort(), ['BREAKOUT', 'ICONEDIT', 'RPNCALC']);
});

let build;
async function getBuild(t) {
  build ??= await buildProject(t, 'calculator-breakout');
  return build;
}

test('Calculator, Breakout & Icon editor: boots lilOS from the SD card to the home screen', async (t) => {
  const { sim, events } = boot(await getBuild(t));
  const lcd = sim.part('lcd1');
  const sd = sim.part('sd1');
  assert.ok(lcd.state().on, 'display switched on');
  assert.ok(sd.reads > 100, `home screen and icons are read from the SD card (${sd.reads} block reads)`);
  // Calculator icon is grey, Icon editor icon is yellow.
  const [r, g, b] = lcd.rgb(APPS.calc, ICON_Y - 8);
  assert.ok(Math.abs(r - g) < 30 && Math.abs(g - b) < 30 && r > 60, `calculator icon is grey, got ${r},${g},${b}`);
  const [yr, yg, yb] = lcd.rgb(APPS.iconEdit - 8, ICON_Y - 8);
  assert.ok(yr > yb + 50 && yg > yb + 30, `icon editor icon is yellow, got ${yr},${yg},${yb}`);
  assert.doesNotMatch(events.serial, /NO SCREEN|NO SD CARD/);
  t.diagnostic(`home screen after ${sim.timeMs.toFixed(0)} ms simulated, ${sd.reads} SD block reads`);
});

test('Calculator: 2 Enter 3 + shows the same as 5 Enter (RPN)', async (t) => {
  const b = await getBuild(t);
  const keys = { 2: [139, 280], 3: [189, 280], 5: [139, 250], enter: [65, 190], plus: [39, 250] };
  const display = (sim) => region(sim.part('lcd1'), 22, 25, 206, 46);
  const open = () => { const run = boot(b); openApp(run.sim, APPS.calc); return run.sim; };

  // Values that are not being typed are shown with the "Fix 2" format: "5.00".
  const typed = open();
  const zero = display(typed);
  for (const k of ['5', 'enter']) tap(typed, ...keys[k]);
  const five = display(typed);
  assert.notEqual(five, zero, 'typing changes the display');

  const sum = open();
  for (const k of ['2', 'enter', '3', 'plus']) tap(sum, ...keys[k]);
  assert.equal(display(sum), five, '2 Enter 3 + displays the same as 5 Enter');
});

test('Breakout: the paddle follows the finger', async (t) => {
  const { sim } = boot(await getBuild(t));
  const lcd = sim.part('lcd1');
  openApp(sim, APPS.breakout);
  const PADDLE_ROW = 258;
  const paddle = () => {
    const xs = [];
    for (let x = 4; x < 236; x++) if (lcd.rgb(x, PADDLE_ROW).every((c) => c > 200)) xs.push(x);   // inside the white border
    return xs.length ? (xs[0] + xs[xs.length - 1]) / 2 : null;
  };
  const before = paddle();
  assert.ok(before !== null && Math.abs(before - 64) < 6, `paddle starts at x~64, got ${before}`);
  // The first touch starts the game, which pauses 500 ms first; after that the paddle tracks the finger.
  for (const x of [190, 40]) {
    sim.input('lcd1', { type: 'touch', x, y: 200 });
    sim.runFor(800);
    const at = paddle();
    assert.ok(at !== null && Math.abs(at - x) <= 3, `finger at x=${x}: paddle centre at ${at}`);
  }
  sim.input('lcd1', { type: 'release' });
});

test('Icon editor: opens with its toolbar icons and saves a scratch file to the SD card', async (t) => {
  const { sim, events } = boot(await getBuild(t));
  const lcd = sim.part('lcd1');
  const sd = sim.part('sd1');
  const writesBefore = sd.writes;
  openApp(sim, APPS.iconEdit);
  // Toolbar buttons (22 x 22 icons at x = 40, 80, 120): green, blue, orange on average.
  const mean = (x0) => {
    const sum = [0, 0, 0];
    for (let y = 1; y < 23; y++) for (let x = x0 + 1; x < x0 + 21; x++) lcd.rgb(x, y).forEach((c, i) => { sum[i] += c; });
    return sum.map((c) => Math.round(c / (22 * 20)));
  };
  const [gr, gg, gb] = mean(40);
  const [br, bg, bb] = mean(80);
  const [or, og, ob] = mean(120);
  assert.ok(gg > gr + 30 && gg > gb + 30, `green "new" button, got ${gr},${gg},${gb}`);
  assert.ok(bb > br + 30 && bb > bg + 30, `blue "save" button, got ${br},${bg},${bb}`);
  assert.ok(or > ob + 60 && or > og + 20, `orange "open" button, got ${or},${og},${ob}`);
  assert.ok(sd.writes > writesBefore, 'the editor writes its working file to the SD card');
  assert.doesNotMatch(events.serial, /MISSING|failed/);
});
