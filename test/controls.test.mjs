// Simulation controls (CTO-19.3): pause / resume in the real-time loop, and Reset,
// which starts the same firmware again the way the board's reset button does.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeLoop } from '../frontend/src/sim/realtime.mjs';
import { Simulation, resetSimulation } from '../frontend/src/sim/simulation.mjs';
import { buildProject, start, runUntil, click, near } from './helpers.mjs';

// ---------------------------------------------------------------- pause / resume

// A stand-in for Simulation: 1 cycle per millisecond, so cycles = simulated ms.
function fakeSim() {
  return {
    clockHz: 1000, stopped: false, cycles: 0,
    get timeMs() { return this.cycles; },
    runCycles(n) { this.cycles += n; return n; },
  };
}

// A fake clock and frame scheduler; `queue` holds the frames waiting to run.
function fakeLoop(sim) {
  const env = { clock: 0, queue: [] };
  env.loop = new RealtimeLoop(sim, { now: () => env.clock, schedule: (fn) => env.queue.push(fn), maxLagMs: 1e9, budgetMs: 1e9 });
  env.frames = (n, ms = 10) => {
    for (let i = 0; i < n; i++) {
      env.clock += ms;
      const due = env.queue.splice(0);
      for (const fn of due) fn();
    }
  };
  return env;
}

test('pause freezes simulated time; resume carries on without catching up', () => {
  const sim = fakeSim();
  const env = fakeLoop(sim);
  env.loop.start();
  env.frames(10);                          // 100 ms of wall time
  assert.equal(sim.cycles, 100);

  env.loop.pause();
  env.frames(50);                          // 500 ms while paused
  assert.equal(sim.cycles, 100, 'no cycles run while paused');
  assert.equal(env.queue.length, 0, 'no frames keep running while paused');
  env.clock += 5000;                       // a long pause

  env.loop.resume();
  env.frames(10);
  assert.equal(sim.cycles, 200, 'resume runs only the time since resuming, not the paused time');
});

test('stop then start, or pause then resume, before the next frame never runs two frame loops', () => {
  const sim = fakeSim();
  const env = fakeLoop(sim);
  env.loop.start();
  env.loop.stop();
  env.loop.start();
  assert.equal(env.queue.length, 1, 'one frame scheduled');
  env.loop.pause();
  env.loop.resume();
  assert.equal(env.queue.length, 1, 'still one frame scheduled');
  env.frames(10);
  assert.equal(sim.cycles, 100, 'time runs at 1x, not 2x');
});

test('pause and resume do nothing when not running; stop ends a paused run', () => {
  const sim = fakeSim();
  const env = fakeLoop(sim);
  env.loop.pause();
  env.loop.resume();
  assert.equal(env.queue.length, 0);
  env.loop.start();
  env.loop.pause();
  env.loop.stop();
  env.loop.resume();
  env.frames(10);
  assert.equal(sim.cycles, 0, 'a stopped loop does not resume');
  assert.equal(env.loop.paused, false);
});

// ---------------------------------------------------------------- reset

test('Reset: Blink starts again from setup() with the same firmware; the old run is stopped', async (t) => {
  const build = await buildProject(t, 'blink');
  const { sim, events } = start(build);
  sim.runFor(1200);
  assert.match(events.serial, /^Blink started\r\nLED on\r\nLED off\r\nLED on\r\n/);

  // Editing the circuit after Run doesn't change what a reset starts again.
  build.diagram.connections.length = 0;
  const next = resetSimulation(sim);
  assert.equal(sim.runFor(10), 0, 'the old simulation is stopped');
  assert.equal(next.timeMs, 0, 'simulated time starts again at 0');

  const after = events.serial.length;
  const ledTimes = [];
  const ledsBefore = events.leds.length;
  next.runFor(1100);
  assert.match(events.serial.slice(after), /^Blink started\r\nLED on\r\nLED off\r\nLED on\r\n/, 'setup() runs again, same output');
  for (const e of events.leds.slice(ledsBefore)) ledTimes.push(e.time);
  assert.ok(ledTimes.length >= 3, 'the LED blinks again: the circuit is the one from when Run was pressed');
  assert.ok(near(ledTimes[1] - ledTimes[0], 500, 5), `500 ms blink (${ledTimes[1] - ledTimes[0]} ms)`);
});

test('Reset keeps the EEPROM, like a real board: the Electronic Safe stays locked with its code', async (t) => {
  const build = await buildProject(t, 'electronic-safe');
  let current = start(build).sim;
  const lcd = () => current.part('lcd');
  const servoAngle = () => current.part('servo').angle;
  const key = (k) => click(current, 'keypad', 80, 80, { key: k });
  const type = (keys) => [...keys].forEach(key);

  runUntil(current, () => /# to lock/.test(lcd().text()[0]), 6000, 'unlocked screen');
  key('#');
  runUntil(current, () => lcd().text()[0].startsWith('Enter new code:'), 1000, 'new code prompt');
  type('4321');
  type('4321');
  runUntil(current, () => lcd().text()[0] === '{0} Safe Locked! {0}', 5000, 'locked screen');

  current = resetSimulation(current);
  runUntil(current, () => lcd().text()[1] === 'ArduinoSafe v1.0', 4000, 'startup message after reset');
  runUntil(current, () => lcd().text()[0] === '{0} Safe Locked! {0}', 4000, 'still locked after reset');
  assert.ok(near(servoAngle(), 20, 1), `servo in the lock position (${servoAngle()})`);

  current.runFor(300);
  type('4321');
  runUntil(current, () => lcd().text()[0].includes('Unlocked!'), 4000, 'the code set before the reset still opens it');
  runUntil(current, () => near(servoAngle(), 90, 1), 2000, 'servo to unlock position');

  // A fresh Run is a new board: erased EEPROM, so the safe starts unlocked.
  const fresh = start(build).sim;
  runUntil(fresh, () => /# to lock/.test(fresh.part('lcd').text()[0]), 6000, 'a fresh run starts unlocked');
});

test('Reset keeps the DS1307 running (own battery): same time to the second, same RAM', async (t) => {
  const build = await buildProject(t, 'alarm-clock');
  const { sim } = start(build, { rtcStartTime: new Date(2026, 11, 7, 12, 34, 40) });
  sim.part('ds1307').nvram(0, 1);
  sim.part('ds1307').nvram(1, 13);
  sim.runFor(5600);                                 // 12:34:45.6
  const before = sim.part('ds1307').nowMs();

  const next = resetSimulation(sim);
  const rtc = next.part('ds1307');
  assert.equal(rtc.nowMs(), before, 'the clock reads the same time just after the reset');
  assert.deepEqual([rtc.nvram(0), rtc.nvram(1)], [1, 13], 'battery-backed RAM kept');
  next.runFor(390);                                 // 12:34:45.99
  assert.equal(rtc.nowMs(), before, 'the next second has not ticked yet');
  next.runFor(20);                                  // 12:34:46.01
  assert.equal(rtc.nowMs(), before + 1000, 'and ticks on time, 0.4 s after the reset');
});

test('Reset keeps what was written to a microSD card', async (t) => {
  const build = await buildProject(t, 'blink');
  const diagram = structuredClone(build.diagram);
  diagram.parts.push({ type: 'wokwi-microsd-card', id: 'sd1', top: 0, left: 300, attrs: {} });
  const sdFiles = { files: [{ path: 'HELLO.TXT', data: new TextEncoder().encode('hi') }], dirs: [] };
  const sim = new Simulation({ hex: build.hex, diagram, sdFiles });
  const card = sim.part('sd1');
  const sector = new Uint8Array(512).fill(0x5a);
  card.image.write(1000, sector);                   // as if the sketch had written a block
  const next = resetSimulation(sim);
  assert.deepEqual([...next.part('sd1').image.read(1000)], [...sector], 'the written block is still on the card');
});
