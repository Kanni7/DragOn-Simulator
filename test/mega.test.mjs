// Arduino Mega 2560: the ATmega2560 model (vectors, timers 0-5, ports A-L)
// and the "32 Servos Dancing" project played through all four sequences.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildProject, start, runUntil } from './helpers.mjs';

const NUM = 32;

test('Mega: Serial, millis(), pin 13 LED and pins 22-53 on ports A/B/C/D/G/L', async (t) => {
  const sketch = `
    void setup() {
      Serial.begin(115200);
      pinMode(13, OUTPUT);
      for (int p = 22; p <= 53; p++) pinMode(p, OUTPUT);
      Serial.println("mega ready");
    }
    void loop() {
      static unsigned long last = 0;
      static int n = 0;
      if (millis() - last >= 100) {
        last += 100;
        digitalWrite(13, n & 1);
        for (int p = 22; p <= 53; p++) digitalWrite(p, (p + n) & 1);
        if (++n == 5) Serial.println(millis());
      }
    }`;
  const build = await buildProject(t, 'servo-overdone', () => ({ 'ServoOverdone.ino': sketch }));
  const { sim, events } = start(build);
  runUntil(sim, () => events.serial.includes('mega ready\r\n'), 200, 'serial text (USART0 UDRE vector)');
  runUntil(sim, () => /mega ready\r\n\d+\r\n/.test(events.serial), 1000, 'millis() printout');
  const ms = Number(events.serial.split('\r\n')[1]);
  assert.ok(ms >= 500 && ms <= 502, `millis() after 5 ticks of 100 ms should be ~500, got ${ms} (timer0 overflow vector)`);
  // n is now 5: pin 13 shows bit 0 of n = 4 written on the previous tick.
  assert.equal(sim.pinLevel('13'), 'low');
  for (let p = 22; p <= 53; p++) {
    assert.equal(sim.pinLevel(String(p)), (p + 4) & 1 ? 'high' : 'low', `pin ${p}`);
  }
  sim.runFor(100);
  assert.equal(sim.pinLevel('13'), 'high');
  assert.ok(sim.partStates().mega.led13, 'the board LED follows pin 13');
});

// ---------------------------------------------------------------- 32 Servos Dancing

const within = (a, b, tol) => Math.abs(a - b) <= tol;

// Expected angles of the sketch's showPointer(s).
function compass(s) {
  const want = new Array(NUM);
  const mod = (x) => ((x % NUM) + NUM) % NUM;
  const a = mod(s); const b = mod(s + 1); const ta = mod(s + 16); const tb = mod(s + 17);
  for (let i = 0; i < NUM / 2 - 2; i++) want[mod(b + 1 + i)] = 2;
  for (let i = 0; i < NUM / 2 - 2; i++) want[mod(tb + 1 + i)] = 178;
  want[a] = 124; want[b] = 56; want[ta] = 95; want[tb] = 85;
  return want;
}

// Expected angles of the rotating wave with servo i active.
function wave(i) {
  return Array.from({ length: NUM }, (_, j) => {
    let d = Math.abs(j - i);
    if (d > NUM / 2) d = NUM - d;
    return Math.max(0, 90 - 10 * d);
  });
}

test('32 Servos Dancing: random, sweep, wave and compass on 32 servos (Mega pins 22-53)', async (t) => {
  const build = await buildProject(t, 'servo-overdone');
  const { sim } = start(build);
  const angles = () => Array.from({ length: NUM }, (_, i) => sim.part(`servo${i}`).angle);
  const matches = (want, tol = 1.5) => angles().every((a, i) => within(a, want[i], tol));

  // Every servo gets pulses (all three Servo-library timers run: 5, 1 and 3).
  sim.runFor(300);
  for (let i = 0; i < NUM; i++) assert.ok(sim.part(`servo${i}`).pulses > 0, `servo${i} (pin ${22 + i}) receives pulses`);

  // 1. Random angles: many different angles, changing every ~214 ms.
  const first = angles();
  sim.runFor(450);
  const second = angles();
  assert.ok(new Set(first.map(Math.round)).size > 15, `random angles are spread out: ${first.join(' ')}`);
  assert.ok(second.filter((a, i) => !within(a, first[i], 2)).length > 20, 'random angles change');

  // 2. Sweep: all at 0, then all move together to 180 and back.
  runUntil(sim, () => matches(new Array(NUM).fill(0)), 5000, 'all servos at 0 degrees');
  const zeroAt = sim.timeMs;
  t.diagnostic(`sweep starts at ${(zeroAt / 1000).toFixed(2)} s`);
  let maxSpread = 0;
  runUntil(sim, () => {
    const a = angles();
    maxSpread = Math.max(maxSpread, Math.max(...a) - Math.min(...a));
    return a.every((x) => x >= 179);
  }, 3500, 'all servos at 180 degrees');
  assert.ok(maxSpread <= 6, `servos sweep together (largest spread ${maxSpread.toFixed(1)} degrees)`);
  runUntil(sim, () => matches(new Array(NUM).fill(0)), 3500, 'back at 0 degrees');

  // 3. Wave: one servo at 90, neighbours 80, 70, ... (the bump moves around the ring).
  const seen = new Set();
  runUntil(sim, () => {
    for (let i = 0; i < NUM; i++) if (matches(wave(i))) seen.add(i);
    return seen.size >= 8;
  }, 15000, 'the rotating wave');
  t.diagnostic(`wave seen at servos ${[...seen].join(', ')}`);

  // 4. Compass: needle up (pointer = 24), then it swings 5 left: 19.
  runUntil(sim, () => matches(compass(24)), 15000, 'compass pointing up (showPointer(24))');
  runUntil(sim, () => matches(compass(19)), 2000, 'compass swung to showPointer(19)');
  runUntil(sim, () => matches(compass(28)), 3000, 'compass swung to showPointer(28)');
  t.diagnostic(`compass seen by ${(sim.timeMs / 1000).toFixed(2)} s`);
});
