// The featured projects added from the Wokwi project zips: Mini Piano,
// 32x32 LED Matrix Tunnel (MAX7219), Pong (SSD1306 OLED) and Dino Game
// (SH1106-style OLED via U8glib, TM1637, KY-040). Sketches run unmodified
// unless a test says otherwise.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildProject, start, runUntil, near } from './helpers.mjs';

// ---------------------------------------------------------------- Mini Piano

test('Mini Piano: each of the 8 buttons plays its note; releasing stops the sound', async (t) => {
  const build = await buildProject(t, 'mini-piano');
  const { sim } = start(build);
  const buzzer = sim.part('buzzer');
  sim.runFor(50);
  assert.equal(buzzer.frequency(), 0, 'silent with no button pressed');
  // buttonPins {12, 11, 10, 9, 7, 6, 5, 4} -> C4 D4 E4 F4 G4 A4 B4 C5 (pitches.h values).
  const notes = [262, 294, 330, 349, 392, 440, 494, 523];
  const heard = [];
  for (let i = 0; i < 8; i++) {
    sim.input(`btn${i + 1}`, { type: 'press' });
    sim.runFor(80);
    const hz = buzzer.frequency();
    heard.push(hz.toFixed(0));
    // loop() calls tone() again on every pass, which restarts the timer: up to ~3% low, as on hardware.
    assert.ok(near(hz, notes[i], notes[i] * 0.03), `btn${i + 1} should play ~${notes[i]} Hz, got ${hz.toFixed(1)}`);
    sim.input(`btn${i + 1}`, { type: 'release' });
    sim.runFor(80);
    assert.equal(buzzer.frequency(), 0, `silent after releasing btn${i + 1}`);
  }
  t.diagnostic(`heard ${heard.join(' ')} Hz`);
});

// ---------------------------------------------------------------- LED Matrix Tunnel

// The 32x32 picture: four modules of 4 units stacked; modules 2 and 4 are rotated 180 degrees.
function tunnelScreen(sim) {
  const m = [1, 2, 3, 4].map((i) => sim.part(`matrix${i}`).pixels());
  const screen = [];
  for (let r = 0; r < 4; r++) {
    for (let y = 0; y < 8; y++) {
      let line = '';
      for (let x = 0; x < 32; x++) line += (r % 2 ? m[r][(7 - y) * 32 + (31 - x)] : m[r][y * 32 + x]) ? '#' : '.';
      screen.push(line);
    }
  }
  return screen;
}

test('LED Matrix Tunnel: one pixel set through the sketch\'s own show() lands at the same spot on the 32x32 screen', async (t) => {
  // Replace the animation with: clear, plot one pixel, show. Everything else (setup, shiftAll, show) is the sketch's.
  const spots = [[0, 0], [31, 0], [0, 31], [31, 31], [9, 17], [20, 6]];
  for (const [px, py] of spots) {
    const build = await buildProject(t, 'matrix-tunnel', (files) => ({
      'mega-7219-matrix-tunnel.ino': files['mega-7219-matrix-tunnel.ino']
        .replace('void loop() {', `void loop() {\n  clear(); set_pixel(${px}, ${py}, 1); show(); delay(5); return;`),
    }));
    const { sim } = start(build);
    sim.runFor(300);              // one show() sends all 8 rows to 16 units by bit-banging: tens of ms
    const screen = tunnelScreen(sim);
    const lit = [];
    screen.forEach((line, y) => [...line].forEach((c, x) => { if (c === '#') lit.push([x, y]); }));
    assert.deepEqual(lit, [[px, py]], `only (${px}, ${py}) should be lit:\n${screen.join('\n')}`);
  }
});

test('LED Matrix Tunnel: the unmodified sketch animates rings on all 16 matrices', async (t) => {
  const build = await buildProject(t, 'matrix-tunnel');
  const { sim } = start(build);
  sim.runFor(500);
  const a = tunnelScreen(sim);
  for (let i = 1; i <= 4; i++) assert.ok(sim.part(`matrix${i}`).pixels().some(Boolean), `matrix${i} shows something`);
  const lit = a.join('').split('').filter((c) => c === '#').length;
  assert.ok(lit > 200 && lit < 824, `rings, not a full or empty screen (${lit} of 1024 lit)`);
  sim.runFor(200);
  const b = tunnelScreen(sim);
  assert.notDeepEqual(a, b, 'the picture moves');
  t.diagnostic(`\n${a.join('\n')}`);
});

// ---------------------------------------------------------------- Pong

// Rows of the paddle at column x (lit pixels between the court's walls).
function paddleRows(oled, x) {
  const p = oled.pixels();
  const rows = [];
  for (let y = 1; y < 53; y++) if (p[y * 128 + x]) rows.push(y);
  return rows;
}

test('Pong: splash, court, both paddles, ball, score; the up/down buttons move the player paddle', async (t) => {
  const build = await buildProject(t, 'pong');
  const { sim } = start(build);
  const oled = sim.part('oled1');
  sim.runFor(500);
  assert.ok(oled.pixels().filter(Boolean).length > 300, 'the Adafruit splash screen is shown first');
  sim.runFor(2000);
  const p = oled.pixels();
  // drawRect(0, 0, 128, 54): top and bottom edges, left and right sides.
  for (let x = 0; x < 128; x++) assert.ok(p[x] && p[53 * 128 + x], `court edge at column ${x}`);
  for (let y = 0; y < 54; y++) assert.ok(p[y * 128] && p[y * 128 + 127], `court side at row ${y}`);
  assert.equal(paddleRows(oled, 12).length, 12, 'CPU paddle (x = 12) is 12 pixels tall');
  const before = paddleRows(oled, 115);
  assert.equal(before.length, 12, 'player paddle (x = 115) is 12 pixels tall');
  // Score digits "0" at (0, 56) and (122, 56).
  assert.ok(p.slice(56 * 128, 64 * 128).some(Boolean), 'scores are drawn below the court');

  sim.input('btn1', { type: 'press' });         // ArrowUp button
  sim.runFor(64 * 6);
  sim.input('btn1', { type: 'release' });
  sim.runFor(70);
  const up = paddleRows(oled, 115);
  assert.ok(up[0] < before[0], `player paddle moved up: top ${before[0]} -> ${up[0]}`);
  sim.input('btn2', { type: 'press' });         // ArrowDown button
  sim.runFor(64 * 10);
  sim.input('btn2', { type: 'release' });
  sim.runFor(70);
  const down = paddleRows(oled, 115);
  assert.ok(down[0] > up[0], `player paddle moved down: top ${up[0]} -> ${down[0]}`);
  t.diagnostic(`paddle top ${before[0]} -> up ${up[0]} -> down ${down[0]}`);
  t.diagnostic(`\n${oled.ascii(0, 0, 128, 64)}`);
});

// ---------------------------------------------------------------- Dino

test('Dino: start screen, knob press starts the game, score counts on the TM1637, jump, crash, back to start', async (t) => {
  const build = await buildProject(t, 'dino');
  const { sim } = start(build);
  const oled = sim.part('oled1');
  const score = sim.part('sevseg1');
  const press = () => {
    sim.input('encoder1', { type: 'press' });
    sim.runFor(60);
    sim.input('encoder1', { type: 'release' });
    sim.runFor(60);
  };
  // The dino (20x21 at x 0, drawn 2 columns in by the SH1106 driver) stands on rows 43-63.
  // Rows 20-40 next to it stay empty unless it jumps (the cloud flies at rows 5-16).
  const dinoHigh = () => { const p = oled.pixels(); for (let y = 20; y < 40; y++) for (let x = 6; x < 20; x++) if (p[y * 128 + x]) return true; return false; };

  sim.runFor(1500);
  const welcome = oled.pixels().filter(Boolean).length;
  assert.ok(welcome > 150, `"Welcome to Dino!!" text is drawn (${welcome} pixels)`);
  assert.equal(score.text(), '    ', 'score display is blank before the game');

  press();
  runUntil(sim, () => /\d/.test(score.text()), 1000, 'the score to appear');
  const s1 = Number(score.text());
  sim.runFor(400);
  const s2 = Number(score.text());
  assert.ok(s2 > s1, `score counts up (${s1} -> ${s2})`);

  // Jump: the dino leaves the ground.
  assert.equal(dinoHigh(), false, 'dino is on the ground');
  press();
  runUntil(sim, dinoHigh, 600, 'the dino to jump');

  // Sooner or later a cactus is hit: the score stops and the game-over picture stays.
  let last = Number(score.text());
  let still = 0;
  runUntil(sim, () => {
    sim.runFor(100);
    const now = Number(score.text());
    still = now === last ? still + 1 : 0;
    last = now;
    return still >= 10;
  }, 60000, 'game over (score stops)');
  t.diagnostic(`game over at score ${last}`);

  press();                                            // back to the start screen
  sim.runFor(500);
  const after = oled.pixels().filter(Boolean).length;
  assert.ok(Math.abs(after - welcome) < 30, `start screen again (${after} vs ${welcome} pixels)`);
});
