// End-to-end checks: real arduino-cli compile -> avr8js -> circuit -> LED.
// Each test changes one thing from the blink example.

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileSketch } from '../backend/server/compile.mjs';
import { Simulation } from '../frontend/src/sim/simulation.mjs';
import { RealtimeLoop } from '../frontend/src/sim/realtime.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const workDir = join(root, '.cache', 'test', 'blink.test');
let sketch;
let diagram;

before(async () => {
  sketch = await readFile(join(root, 'backend', 'projects', 'blink', 'blink.ino'), 'utf8');
  diagram = JSON.parse(await readFile(join(root, 'backend', 'projects', 'blink', 'diagram.json'), 'utf8'));
});

async function build(t, source) {
  const result = await compileSketch(source, { workDir });
  assert.ok(result.ok, result.log);
  t.diagnostic(`compile: ${result.ms} ms`);
  return result.hex;
}

function simulate(t, hex, circuit, ms) {
  const leds = [];
  const pins = {};
  let serial = '';
  const sim = new Simulation({
    hex,
    diagram: circuit,
    onLedChange: (id, on, time) => leds.push({ id, on, time }),
    onPinChange: (name, level, time) => (pins[name] ??= []).push({ level, time }),
    onSerial: (ch) => { serial += ch; },
  });
  const started = performance.now();
  sim.runFor(ms);
  const wall = performance.now() - started;
  t.diagnostic(`simulated ${ms} ms in ${wall.toFixed(0)} ms wall time (${((ms / wall) * 100).toFixed(0)}% of real time)`);
  return { sim, leds, pins, serial };
}

// Times (ms) at which the LED changed state, ignoring the initial "off".
function toggleTimes(leds) {
  return leds.filter((e, i) => i > 0 || e.on).map((e) => e.time);
}

function intervals(times) {
  return times.slice(1).map((time, i) => time - times[i]);
}

function assertBlinkInterval(times, expectedMs, minToggles) {
  assert.ok(times.length >= minToggles, `expected at least ${minToggles} LED changes, got ${times.length}`);
  for (const gap of intervals(times)) {
    assert.ok(Math.abs(gap - expectedMs) < expectedMs * 0.02, `LED changed after ${gap.toFixed(2)} ms, expected ~${expectedMs} ms`);
  }
}

function wireLedTo(pin) {
  const copy = structuredClone(diagram);
  copy.connections = copy.connections.map((c) => (c[1] === 'led1:A' ? [`uno:${pin}`, ...c.slice(1)] : c));
  return copy;
}

test('baseline: LED on pin 13 blinks every 500 ms and serial prints', async (t) => {
  const hex = await build(t, sketch);
  const { leds, serial } = simulate(t, hex, diagram, 3100);
  const times = toggleTimes(leds);
  assertBlinkInterval(times, 500, 6);
  t.diagnostic(`LED changed at ms: ${times.map((x) => x.toFixed(1)).join(', ')}`);
  assert.match(serial, /Blink started/);
  assert.ok(serial.split('LED on').length - 1 >= 3, `serial was: ${JSON.stringify(serial)}`);
});

test('change 1: delay 500 -> 100 ms makes the LED blink faster', async (t) => {
  const hex = await build(t, sketch.replace('DELAY_MS = 500', 'DELAY_MS = 100'));
  const { leds } = simulate(t, hex, diagram, 1100);
  assertBlinkInterval(toggleTimes(leds), 100, 10);
});

test('change 2: moving only the LED wire to pin 12 stops the LED; serial continues', async (t) => {
  const hex = await build(t, sketch);
  const { leds, pins, serial } = simulate(t, hex, wireLedTo(12), 2100);
  assert.ok(leds.every((e) => !e.on), 'external LED should never light');
  const pin13Changes = (pins['13'] ?? []).filter((e) => e.level !== 'input').length;
  assert.ok(pin13Changes >= 4, `firmware should still toggle pin 13 (saw ${pin13Changes} changes)`);
  assert.ok(serial.split('LED on').length - 1 >= 2, 'serial output should continue');
});

test('change 3: driving pin 12 in the sketch makes the rewired LED blink again', async (t) => {
  const hex = await build(t, sketch.replace('LED_PIN = 13', 'LED_PIN = 12'));
  const { leds } = simulate(t, hex, wireLedTo(12), 2100);
  assertBlinkInterval(toggleTimes(leds), 500, 4);
});

test('change 4: removing every Serial line keeps the LED blinking', async (t) => {
  const noSerial = sketch.split('\n').filter((line) => !line.includes('Serial.')).join('\n');
  assert.ok(!noSerial.includes('Serial.'), 'sketch still calls Serial');
  const hex = await build(t, noSerial);
  const { leds, serial } = simulate(t, hex, diagram, 2100);
  assert.equal(serial, '');
  assertBlinkInterval(toggleTimes(leds), 500, 4);
});

test('change 5: stopping halts the firmware and LED updates', async (t) => {
  const hex = await build(t, sketch);
  let clock = 0;
  let queued = null;
  const leds = [];
  const sim = new Simulation({ hex, diagram, onLedChange: (id, on) => leds.push(on) });
  const loop = new RealtimeLoop(sim, { now: () => clock, schedule: (fn) => { queued = fn; } });

  const advance = (frames) => {
    for (let i = 0; i < frames; i++) {
      clock += 16;
      const fn = queued;
      queued = null;
      fn?.();
    }
  };

  loop.start();
  advance(100); // ~1.6 s of simulated time
  assert.ok(leds.length >= 3, 'LED should blink while running');

  loop.stop();
  sim.stop();
  const cyclesAtStop = sim.cpu.cycles;
  const eventsAtStop = leds.length;
  advance(100);
  assert.equal(sim.cpu.cycles, cyclesAtStop, 'CPU must not advance after Stop');
  assert.equal(sim.runFor(100), 0, 'stopped simulation refuses to run');
  assert.equal(leds.length, eventsAtStop, 'no LED updates after Stop');
});
